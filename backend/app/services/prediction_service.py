"""Prediction orchestration service for single, batch, and CSV scoring."""

import io
import logging
import time
import uuid
from datetime import UTC, datetime
from typing import Literal

import numpy as np
import pandas as pd

from ..core.config import Settings
from ..schemas.prediction import (
    BatchPredictionResponse,
    CsvPredictionResponse,
    FeatureDescriptor,
    FeaturesResponse,
    PredictionLabel,
    RiskLevel,
    SinglePredictionResponse,
    TransactionPredictionRow,
)
from ..utils.validators import (
    validate_and_parse_csv,
    validate_batch_transactions,
    validate_single_features,
)
from .database_service import DatabaseUnavailableError, SupabaseDatabaseService
from .model_service import ModelService

logger = logging.getLogger(__name__)


class PredictionService:
    """Coordinates validation, XGBoost scoring, risk tiering, and Supabase persistence."""

    def __init__(
        self,
        model_service: ModelService,
        database_service: SupabaseDatabaseService,
        settings: Settings,
    ) -> None:
        self._model_service = model_service
        self._database_service = database_service
        self._settings = settings

    def get_features_metadata(self) -> FeaturesResponse:
        """Return ordered feature columns without inventing PCA feature semantics."""
        columns = self._model_service.feature_columns
        details = [
            FeatureDescriptor(
                name=col,
                index=idx,
                kind="scaled_numeric" if col in {"Time", "Amount"} else "pca_component",
            )
            for idx, col in enumerate(columns)
        ]
        return FeaturesResponse(features=columns, count=len(columns), details=details)

    def _classify_probability(
        self, prob: float
    ) -> tuple[Literal[0, 1], PredictionLabel, RiskLevel]:
        threshold = self._settings.prediction_threshold
        elevated_threshold = self._settings.elevated_risk_threshold

        if prob >= threshold:
            return 1, "Fraudulent", "High Risk"
        if prob >= elevated_threshold:
            return 0, "Legitimate", "Elevated Risk"
        return 0, "Legitimate", "Low Risk"

    def _score_dataframe(
        self,
        df: pd.DataFrame,
    ) -> tuple[list[TransactionPredictionRow], int, int, int, float, float]:
        probs = self._model_service.predict_probabilities(df)
        rows: list[TransactionPredictionRow] = []
        fraud_count = 0
        legitimate_count = 0
        elevated_risk_count = 0

        for idx, raw_prob in enumerate(probs, start=1):
            prob = float(raw_prob)
            pred_class, pred_label, risk_level = self._classify_probability(prob)
            if pred_class == 1:
                fraud_count += 1
            else:
                legitimate_count += 1
                if risk_level == "Elevated Risk":
                    elevated_risk_count += 1

            rows.append(
                TransactionPredictionRow(
                    row_index=idx,
                    fraud_probability=round(prob, 6),
                    fraud_percentage=round(prob * 100.0, 4),
                    prediction=pred_class,
                    prediction_label=pred_label,
                    risk_level=risk_level,
                )
            )

        max_prob = float(np.max(probs)) if len(probs) else 0.0
        avg_prob = float(np.mean(probs)) if len(probs) else 0.0
        return rows, fraud_count, legitimate_count, elevated_risk_count, max_prob, avg_prob

    def predict_single(self, raw_features: dict[str, float]) -> SinglePredictionResponse:
        """Score a single validated transaction and persist metadata to Supabase."""
        start = time.perf_counter()
        ordered_df = validate_single_features(
            raw_features, self._model_service.feature_columns
        )
        probs = self._model_service.predict_probabilities(ordered_df)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        prob = float(probs[0])
        rounded_prob = round(prob, 6)
        pred_class, pred_label, risk_level = self._classify_probability(prob)

        record_id = str(uuid.uuid4())
        now = datetime.now(UTC)
        threshold = self._settings.prediction_threshold
        elevated = self._settings.elevated_risk_threshold

        db_record = {
            "id": record_id,
            "created_at": now.isoformat(),
            "prediction": pred_class,
            "result": pred_label,
            "fraud_probability": rounded_prob,
            "risk_level": risk_level,
            "threshold": threshold,
            "model_version": self._settings.model_version,
            "processing_time_ms": elapsed_ms,
            "source": "single",
        }

        persisted = False
        persistence_error: str | None = None
        try:
            self._database_service.insert_prediction(db_record)
            persisted = True
        except DatabaseUnavailableError as exc:
            persistence_error = str(exc)
            logger.error(
                "Single prediction scored, but Supabase persistence failed.",
                extra={
                    "extra_fields": {
                        "request_id": record_id,
                        "persisted": False,
                        "error": persistence_error,
                    }
                },
            )

        logger.info(
            "Completed single transaction prediction.",
            extra={
                "extra_fields": {
                    "request_id": record_id,
                    "prediction": pred_label,
                    "risk_level": risk_level,
                    "fraud_probability": rounded_prob,
                    "persisted": persisted,
                }
            },
        )

        return SinglePredictionResponse(
            request_id=record_id,
            fraud_probability=rounded_prob,
            fraud_percentage=round(prob * 100.0, 4),
            prediction=pred_class,
            prediction_label=pred_label,
            risk_level=risk_level,
            threshold=threshold,
            elevated_threshold=elevated,
            processing_time_ms=elapsed_ms,
            model_version=self._settings.model_version,
            persisted=persisted,
            persistence_error=persistence_error,
            timestamp=now,
        )

    def predict_batch(
        self, transactions: list[dict[str, float]]
    ) -> BatchPredictionResponse:
        """Score a batch of validated JSON transactions and bulk-insert metadata."""
        start = time.perf_counter()
        ordered_df = validate_batch_transactions(
            transactions,
            self._model_service.feature_columns,
            self._settings.max_batch_rows,
        )
        (
            rows,
            fraud_count,
            legitimate_count,
            elevated_risk_count,
            _max_prob,
            _avg_prob,
        ) = self._score_dataframe(ordered_df)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        total = len(rows)
        fraud_pct = round((fraud_count / total) * 100.0, 4) if total else 0.0
        request_id = str(uuid.uuid4())
        now = datetime.now(UTC)
        per_row_ms = round(elapsed_ms / total, 4) if total else 0.0

        db_records = [
            {
                "id": str(uuid.uuid4()),
                "created_at": now.isoformat(),
                "prediction": row.prediction,
                "result": row.prediction_label,
                "fraud_probability": row.fraud_probability,
                "risk_level": row.risk_level,
                "threshold": self._settings.prediction_threshold,
                "model_version": self._settings.model_version,
                "processing_time_ms": per_row_ms,
                "source": "batch",
            }
            for row in rows
        ]

        persisted = False
        persistence_error: str | None = None
        try:
            self._database_service.insert_predictions_bulk(db_records)
            persisted = True
        except DatabaseUnavailableError as exc:
            persistence_error = str(exc)
            logger.error(
                "Batch prediction scored, but Supabase persistence failed.",
                extra={
                    "extra_fields": {
                        "request_id": request_id,
                        "total_transactions": total,
                        "persisted": False,
                        "error": persistence_error,
                    }
                },
            )

        logger.info(
            "Completed batch transaction prediction.",
            extra={
                "extra_fields": {
                    "request_id": request_id,
                    "total_transactions": total,
                    "fraud_count": fraud_count,
                    "processing_time_ms": elapsed_ms,
                    "persisted": persisted,
                }
            },
        )

        return BatchPredictionResponse(
            request_id=request_id,
            total_transactions=total,
            fraud_count=fraud_count,
            legitimate_count=legitimate_count,
            elevated_risk_count=elevated_risk_count,
            fraud_percentage=fraud_pct,
            threshold=self._settings.prediction_threshold,
            elevated_threshold=self._settings.elevated_risk_threshold,
            processing_time_ms=elapsed_ms,
            persisted=persisted,
            persistence_error=persistence_error,
            timestamp=now,
            predictions=rows,
        )

    def predict_csv(
        self, file_bytes: bytes, sanitized_filename: str
    ) -> CsvPredictionResponse:
        """Validate CSV bytes, score all rows, and persist batch summary + bulk rows."""
        start = time.perf_counter()
        ordered_df = validate_and_parse_csv(
            file_bytes,
            self._model_service.feature_columns,
            self._settings.max_csv_rows,
        )
        (
            rows,
            fraud_count,
            legitimate_count,
            elevated_risk_count,
            _max_prob,
            _avg_prob,
        ) = self._score_dataframe(ordered_df)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)

        total = len(rows)
        fraud_pct = round((fraud_count / total) * 100.0, 4) if total else 0.0
        batch_id = str(uuid.uuid4())
        now = datetime.now(UTC)

        batch_summary = {
            "id": batch_id,
            "filename": sanitized_filename,
            "uploaded_at": now.isoformat(),
            "total_transactions": total,
            "fraud_detected": fraud_count,
            "legitimate": legitimate_count,
            "fraud_rate": fraud_pct,
            "processing_time_ms": elapsed_ms,
        }

        batch_rows = [
            {
                "id": str(uuid.uuid4()),
                "batch_id": batch_id,
                "transaction_number": row.row_index,
                "prediction": row.prediction,
                "result": row.prediction_label,
                "fraud_probability": row.fraud_probability,
                "risk_level": row.risk_level,
            }
            for row in rows
        ]

        persisted = False
        persistence_error: str | None = None
        try:
            self._database_service.insert_batch_upload_with_predictions(
                batch_summary, batch_rows
            )
            persisted = True
        except DatabaseUnavailableError as exc:
            persistence_error = str(exc)
            logger.error(
                "CSV prediction scored, but Supabase persistence failed.",
                extra={
                    "extra_fields": {
                        "batch_id": batch_id,
                        "filename": sanitized_filename,
                        "total_transactions": total,
                        "persisted": False,
                        "error": persistence_error,
                    }
                },
            )

        logger.info(
            "Completed CSV transaction prediction.",
            extra={
                "extra_fields": {
                    "batch_id": batch_id,
                    "filename": sanitized_filename,
                    "total_transactions": total,
                    "fraud_count": fraud_count,
                    "processing_time_ms": elapsed_ms,
                    "persisted": persisted,
                }
            },
        )

        return CsvPredictionResponse(
            request_id=batch_id,
            batch_id=batch_id,
            filename=sanitized_filename,
            total_transactions=total,
            fraud_count=fraud_count,
            legitimate_count=legitimate_count,
            elevated_risk_count=elevated_risk_count,
            fraud_percentage=fraud_pct,
            threshold=self._settings.prediction_threshold,
            elevated_threshold=self._settings.elevated_risk_threshold,
            processing_time_ms=elapsed_ms,
            persisted=persisted,
            persistence_error=persistence_error,
            timestamp=now,
            predictions=rows,
        )

    def build_csv_download(
        self, file_bytes: bytes, sanitized_filename: str
    ) -> tuple[str, str]:
        """Generate a downloadable CSV string containing input columns and predictions."""
        ordered_df = validate_and_parse_csv(
            file_bytes,
            self._model_service.feature_columns,
            self._settings.max_csv_rows,
        )
        probs = self._model_service.predict_probabilities(ordered_df)
        threshold = self._settings.prediction_threshold

        result_df = ordered_df.copy()
        result_df.insert(0, "row_index", range(1, len(result_df) + 1))

        pred_classes: list[int] = []
        pred_labels: list[str] = []
        risk_levels: list[str] = []
        rounded_probs: list[float] = []
        pct_probs: list[float] = []

        for raw_prob in probs:
            prob = float(raw_prob)
            pred_class, pred_label, risk_level = self._classify_probability(prob)
            rounded_probs.append(round(prob, 6))
            pct_probs.append(round(prob * 100.0, 4))
            pred_classes.append(pred_class)
            pred_labels.append(pred_label)
            risk_levels.append(risk_level)

        result_df["fraud_probability"] = rounded_probs
        result_df["fraud_percentage"] = pct_probs
        result_df["prediction"] = pred_classes
        result_df["prediction_label"] = pred_labels
        result_df["risk_level"] = risk_levels
        result_df["decision_threshold"] = threshold

        buf = io.StringIO()
        result_df.to_csv(buf, index=False)
        stem = (
            sanitized_filename[:-4]
            if sanitized_filename.lower().endswith(".csv")
            else sanitized_filename
        )
        download_name = f"{stem}_predictions.csv"
        return buf.getvalue(), download_name
