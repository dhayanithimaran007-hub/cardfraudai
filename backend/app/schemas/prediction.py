"""Pydantic request and response schemas for SentinelAI endpoints."""

import math
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

RiskLevel = Literal["Low Risk", "Elevated Risk", "High Risk"]
PredictionLabel = Literal["Legitimate", "Fraudulent"]
DatabaseStatus = Literal["connected", "unconfigured", "unavailable"]


def _coerce_strict_finite_number(value: Any, field_name: str) -> float:
    """Validate that value is a finite int/float (excluding bool, str, NaN, Inf)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(  # noqa: TRY004 — Pydantic validators require ValueError for 422
            f"Feature '{field_name}' must be a numeric value, got {type(value).__name__}."
        )
    numeric = float(value)
    if not math.isfinite(numeric):
        raise ValueError(f"Feature '{field_name}' must be finite (no NaN or Infinity).")
    return numeric


class ModelBenchmarkMetrics(BaseModel):
    """Offline evaluation metrics verified for the loaded XGBoost model."""

    precision: float = 0.9259
    recall: float = 0.7895
    f1_score: float = 0.8523
    accuracy: float = 0.9995
    average_precision: float = 0.8218
    dataset: str = "data/processed/X_test.csv"


class HealthResponse(BaseModel):
    """Response payload for GET /api/health."""

    status: Literal["healthy", "degraded"]
    service: str
    version: str
    model_loaded: bool
    model_type: str | None = None
    model_version: str
    feature_count: int
    decision_threshold: float
    elevated_risk_threshold: float
    uptime_seconds: float
    database_configured: bool
    database_connected: bool
    database_status: DatabaseStatus
    database_latency_ms: float | None = None
    database_last_connected_at: datetime | None = None
    database_error: str | None = None
    model_metrics: ModelBenchmarkMetrics


class FeatureDescriptor(BaseModel):
    """Metadata describing an expected model input feature."""

    name: str
    index: int
    kind: Literal["scaled_numeric", "pca_component"]


class FeaturesResponse(BaseModel):
    """Response payload for GET /api/features."""

    features: list[str]
    count: int
    details: list[FeatureDescriptor]


class SinglePredictionRequest(BaseModel):
    """Request schema for POST /api/predict.

    Accepts either `{"features": { ... }}` or a flat JSON object containing the
    exact 30 model features. Exact feature names and order are validated against
    `models/feature_columns.json`.
    """

    model_config = ConfigDict(extra="forbid")

    features: dict[str, float]

    @model_validator(mode="before")
    @classmethod
    def _normalize_payload(cls, data: Any) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Request body must be a JSON object.")  # noqa: TRY004

        if "features" in data:
            extra_top = set(data.keys()) - {"features"}
            if extra_top:
                raise ValueError(
                    f"Unexpected top-level fields: {sorted(extra_top)}"
                )
            raw_features = data["features"]
        else:
            raw_features = data

        if not isinstance(raw_features, dict) or not raw_features:
            raise ValueError("'features' must be a non-empty object mapping feature names to numbers.")

        validated: dict[str, float] = {}
        for key, value in raw_features.items():
            if not isinstance(key, str) or not key.strip():
                raise ValueError("All feature keys must be non-empty strings.")
            validated[key] = _coerce_strict_finite_number(value, key)

        return {"features": validated}


class SinglePredictionResponse(BaseModel):
    """Response schema for POST /api/predict."""

    request_id: str
    fraud_probability: float = Field(..., ge=0.0, le=1.0)
    fraud_percentage: float = Field(..., ge=0.0, le=100.0)
    prediction: Literal[0, 1]
    prediction_label: PredictionLabel
    risk_level: RiskLevel
    threshold: float
    elevated_threshold: float
    processing_time_ms: float
    model_version: str
    persisted: bool
    persistence_error: str | None = None
    timestamp: datetime


class BatchPredictionRequest(BaseModel):
    """Request schema for POST /api/predict/batch."""

    model_config = ConfigDict(extra="forbid")

    transactions: list[dict[str, float]] = Field(..., min_length=1)

    @model_validator(mode="before")
    @classmethod
    def _validate_transactions_shape(cls, data: Any) -> dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("Request body must be a JSON object.")  # noqa: TRY004

        extra_top = set(data.keys()) - {"transactions"}
        if extra_top:
            raise ValueError(f"Unexpected top-level fields: {sorted(extra_top)}")

        rows = data.get("transactions")
        if not isinstance(rows, list) or len(rows) == 0:
            raise ValueError("'transactions' must be a non-empty array of transaction objects.")

        normalized_rows: list[dict[str, float]] = []
        for idx, row in enumerate(rows, start=1):
            if not isinstance(row, dict) or not row:
                raise ValueError(f"Transaction at index {idx} must be a non-empty object.")
            normalized_row: dict[str, float] = {}
            for key, value in row.items():
                if not isinstance(key, str) or not key.strip():
                    raise ValueError(
                        f"Transaction at index {idx} contains an invalid feature key."
                    )
                normalized_row[key] = _coerce_strict_finite_number(
                    value, f"row[{idx}].{key}"
                )
            normalized_rows.append(normalized_row)

        return {"transactions": normalized_rows}


class TransactionPredictionRow(BaseModel):
    """Per-transaction prediction entry returned by batch and CSV endpoints."""

    row_index: int = Field(..., ge=1)
    fraud_probability: float = Field(..., ge=0.0, le=1.0)
    fraud_percentage: float = Field(..., ge=0.0, le=100.0)
    prediction: Literal[0, 1]
    prediction_label: PredictionLabel
    risk_level: RiskLevel


class BatchPredictionResponse(BaseModel):
    """Response schema for POST /api/predict/batch."""

    request_id: str
    total_transactions: int
    fraud_count: int
    legitimate_count: int
    elevated_risk_count: int
    fraud_percentage: float
    threshold: float
    elevated_threshold: float
    processing_time_ms: float
    persisted: bool
    persistence_error: str | None = None
    timestamp: datetime
    predictions: list[TransactionPredictionRow]


class CsvPredictionResponse(BatchPredictionResponse):
    """Response schema for POST /api/predict/csv."""

    batch_id: str
    filename: str


class ActivityRecord(BaseModel):
    """Sanitized activity record loaded from Supabase."""

    id: str
    timestamp: datetime
    source: Literal["single", "batch", "csv"]
    transaction_count: int
    fraud_count: int
    legitimate_count: int
    elevated_risk_count: int
    fraud_percentage: float
    max_fraud_probability: float
    avg_fraud_probability: float
    prediction_label: str
    risk_level: RiskLevel
    threshold: float
    filename: str | None = None


class AnalyticsSummaryResponse(BaseModel):
    """Response schema for GET /api/analytics/summary."""

    total_transactions: int
    fraudulent_transactions: int
    legitimate_transactions: int
    elevated_risk_transactions: int
    fraud_percentage: float
    decision_threshold: float
    total_single_predictions: int = 0
    total_batch_uploads: int = 0
    session_started_at: datetime
    recent_activity: list[ActivityRecord]


class PredictionHistoryRecord(BaseModel):
    """Persisted record from the `predictions` Supabase table."""

    id: str
    created_at: datetime
    prediction: Literal[0, 1]
    result: PredictionLabel
    fraud_probability: float
    risk_level: RiskLevel
    threshold: float
    model_version: str
    processing_time_ms: float
    source: Literal["single", "batch"]


class PaginatedHistoryResponse(BaseModel):
    """Paginated response for GET /api/history."""

    items: list[PredictionHistoryRecord]
    total: int
    page: int
    page_size: int
    total_pages: int


class BatchUploadRecord(BaseModel):
    """Persisted record from the `batch_uploads` Supabase table."""

    id: str
    filename: str
    uploaded_at: datetime
    total_transactions: int
    fraud_detected: int
    legitimate: int
    fraud_rate: float
    processing_time_ms: float


class PaginatedBatchesResponse(BaseModel):
    """Paginated response for GET /api/batches."""

    items: list[BatchUploadRecord]
    total: int
    page: int
    page_size: int
    total_pages: int


class BatchPredictionRecord(BaseModel):
    """Persisted row from the `batch_predictions` Supabase table."""

    id: str
    batch_id: str
    transaction_number: int
    prediction: Literal[0, 1]
    result: PredictionLabel
    fraud_probability: float
    risk_level: RiskLevel


class BatchDetailResponse(BaseModel):
    """Response payload for GET /api/batches/{batch_id}."""

    batch: BatchUploadRecord
    predictions: list[BatchPredictionRecord]
    total: int
    page: int
    page_size: int
    total_pages: int
