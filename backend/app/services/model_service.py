"""Service responsible for loading and running the trained XGBoost model."""

import json
import logging
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)


class ModelNotReadyError(RuntimeError):
    """Raised when inference is requested before the ML model is loaded."""


class ModelService:
    """Loads the persisted XGBoost classifier and feature schema once at startup."""

    def __init__(
        self,
        model_path: Path,
        feature_columns_path: Path,
        model_device: str = "cpu",
    ) -> None:
        self._model_path = model_path
        self._feature_columns_path = feature_columns_path
        self._model_device = model_device
        self._model: Any = None
        self._feature_columns: list[str] = []
        self._model_type: str | None = None

    def load(self) -> None:
        """Load feature columns JSON and serialized XGBoost model from disk."""
        if not self._feature_columns_path.exists():
            raise FileNotFoundError(
                f"Feature columns file not found: {self._feature_columns_path}"
            )
        if not self._model_path.exists():
            raise FileNotFoundError(f"Model file not found: {self._model_path}")

        with self._feature_columns_path.open("r", encoding="utf-8") as fh:
            loaded_columns = json.load(fh)

        if (
            not isinstance(loaded_columns, list)
            or not loaded_columns
            or not all(isinstance(col, str) and col.strip() for col in loaded_columns)
        ):
            raise ValueError("feature_columns.json must contain a non-empty list of column names.")

        if len(set(loaded_columns)) != len(loaded_columns):
            raise ValueError("feature_columns.json contains duplicate feature names.")

        model = joblib.load(self._model_path)
        if not hasattr(model, "predict_proba") or not callable(model.predict_proba):
            raise TypeError("Loaded model artifact does not expose predict_proba().")

        expected_n = getattr(model, "n_features_in_", None)
        if expected_n is not None and int(expected_n) != len(loaded_columns):
            raise ValueError(
                f"Model expects {expected_n} features, but feature_columns.json defines {len(loaded_columns)}."
            )

        if self._model_device != "inherit" and hasattr(model, "set_params"):
            try:
                model.set_params(device=self._model_device)
            except (ValueError, TypeError, AttributeError) as exc:
                logger.warning(
                    "Unable to override XGBoost device setting; keeping artifact device.",
                    extra={"extra_fields": {"device": self._model_device, "error": str(exc)}},
                )

        self._feature_columns = list(loaded_columns)
        self._model = model
        self._model_type = type(model).__name__

        logger.info(
            "Loaded XGBoost fraud detection model and feature schema.",
            extra={
                "extra_fields": {
                    "model_type": self._model_type,
                    "feature_count": len(self._feature_columns),
                    "device": self._model_device,
                }
            },
        )

    @property
    def is_loaded(self) -> bool:
        """Whether the model and feature column list are ready for inference."""
        return self._model is not None and len(self._feature_columns) > 0

    @property
    def model_type(self) -> str | None:
        """Return the loaded classifier class name."""
        return self._model_type

    @property
    def feature_columns(self) -> list[str]:
        """Return a defensive copy of the ordered feature column names."""
        return list(self._feature_columns)

    def predict_probabilities(self, ordered_df: pd.DataFrame) -> np.ndarray:
        """Run model.predict_proba() on an ordered feature DataFrame and return fraud probabilities."""
        if not self.is_loaded:
            raise ModelNotReadyError("Fraud detection model is not loaded.")

        if list(ordered_df.columns) != self._feature_columns:
            ordered_df = ordered_df[self._feature_columns]

        raw_probs = self._model.predict_proba(ordered_df)
        probs = np.asarray(raw_probs, dtype=np.float64)
        if probs.ndim != 2 or probs.shape[1] < 2:
            raise RuntimeError("Unexpected probability matrix returned by model.predict_proba().")

        fraud_probs = probs[:, 1]
        if not np.isfinite(fraud_probs).all():
            raise RuntimeError("Model returned non-finite probabilities.")

        return np.clip(fraud_probs, 0.0, 1.0)
