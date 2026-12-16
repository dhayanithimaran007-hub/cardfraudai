"""Application configuration loaded from environment variables and defaults."""

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]

# Load local .env files into process environment without overriding existing shell vars.
load_dotenv(PROJECT_ROOT / ".env", override=False)
load_dotenv(PROJECT_ROOT / "backend" / ".env", override=False)


class Settings(BaseSettings):
    """Typed configuration settings for the SentinelAI backend."""

    model_config = SettingsConfigDict(
        env_file=(
            str(PROJECT_ROOT / ".env"),
            str(PROJECT_ROOT / "backend" / ".env"),
            ".env",
        ),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "SentinelAI Fraud Detection API"
    app_version: str = "1.0.0"
    environment: Literal["development", "staging", "production", "test"] = "development"
    log_level: str = "INFO"

    model_path: Path = Field(
        default=PROJECT_ROOT / "models" / "xgboost_tuned.joblib"
    )
    feature_columns_path: Path = Field(
        default=PROJECT_ROOT / "models" / "feature_columns.json"
    )
    model_version: str = "xgboost_tuned"
    model_device: Literal["cpu", "cuda", "inherit"] = "cpu"

    prediction_threshold: float = Field(default=0.5, gt=0.0, lt=1.0)
    elevated_risk_threshold: float = Field(default=0.2, ge=0.0, lt=1.0)

    cors_origins: str = (
        "https://sentinelaix.vercel.app,"
        "https://cardfraudai.vercel.app,"
        "http://localhost:5173,"
        "http://127.0.0.1:5173"
    )

    max_csv_upload_mb: int = Field(default=50, ge=1, le=200)
    max_csv_rows: int = Field(default=100000, ge=1, le=500000)
    max_batch_rows: int = Field(default=10000, ge=1, le=100000)
    analytics_history_limit: int = Field(default=200, ge=10, le=5000)

    rate_limit_enabled: bool = True
    rate_limit_requests: int = Field(default=120, ge=1, le=100000)
    rate_limit_window_seconds: int = Field(default=60, ge=1, le=3600)

    # Supabase PostgreSQL (backend-only credentials)
    supabase_url: str = Field(default="", repr=False)
    supabase_service_role_key: SecretStr = Field(
        default=SecretStr(""), repr=False
    )
    supabase_batch_chunk_size: int = Field(default=500, ge=50, le=5000)
    supabase_timeout_seconds: float = Field(default=15.0, ge=1.0, le=120.0)

    @field_validator("model_path", "feature_columns_path", mode="before")
    @classmethod
    def _resolve_relative_path(cls, value: str | Path) -> Path:
        path = Path(value)
        if not path.is_absolute():
            return (PROJECT_ROOT / path).resolve()
        return path

    @field_validator("log_level")
    @classmethod
    def _normalize_log_level(cls, value: str) -> str:
        normalized = value.strip().upper()
        if normalized not in {"CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"}:
            raise ValueError(f"Unsupported log level: {value}")
        return normalized

    @field_validator("supabase_url")
    @classmethod
    def _validate_supabase_url(cls, value: str) -> str:
        cleaned = value.strip().rstrip("/")
        if cleaned and not cleaned.startswith(("https://", "http://")):
            raise ValueError("SUPABASE_URL must start with https:// or http://.")
        return cleaned

    @model_validator(mode="after")
    def _validate_thresholds(self) -> "Settings":
        if self.elevated_risk_threshold >= self.prediction_threshold:
            raise ValueError(
                "ELEVATED_RISK_THRESHOLD must be strictly less than PREDICTION_THRESHOLD."
            )
        return self

    @property
    def supabase_configured(self) -> bool:
        """Whether both Supabase URL and service role key are present."""
        return bool(
            self.supabase_url.strip()
            and self.supabase_service_role_key.get_secret_value().strip()
        )

    @property
    def cors_origins_list(self) -> list[str]:
        """Return deduplicated explicit CORS origins (never wildcard '*')."""
        raw = self.cors_origins.strip()
        if not raw:
            return []
        if raw.startswith("["):
            parsed = json.loads(raw)
            items = [str(item) for item in parsed] if isinstance(parsed, list) else []
        else:
            items = raw.split(",")

        cleaned: list[str] = []
        seen: set[str] = set()
        for item in items:
            origin = item.strip().rstrip("/")
            if not origin or origin == "*" or origin in seen:
                continue
            seen.add(origin)
            cleaned.append(origin)
        return cleaned

    @property
    def max_csv_upload_bytes(self) -> int:
        """Maximum allowed CSV payload size in bytes."""
        return self.max_csv_upload_mb * 1024 * 1024


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
