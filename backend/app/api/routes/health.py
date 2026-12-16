"""Health check and feature schema routes."""

import time

from fastapi import APIRouter, Request

from ...schemas.prediction import (
    FeaturesResponse,
    HealthResponse,
    ModelBenchmarkMetrics,
)

router = APIRouter(tags=["System & Schema"])


@router.get("/health", response_model=HealthResponse)
async def get_health(request: Request, probe: bool = False) -> HealthResponse:
    """Return service health, model readiness, database connectivity, and thresholds."""
    settings = request.app.state.settings
    model_service = request.app.state.model_service
    database_service = request.app.state.database_service
    started_at: float = request.app.state.started_at

    if database_service.is_configured:
        database_service.check_connection(force=probe)

    model_ready = model_service.is_loaded
    db_status = database_service.status
    overall_status = (
        "healthy"
        if model_ready and db_status != "unavailable"
        else "degraded"
    )

    return HealthResponse(
        status=overall_status,
        service=settings.app_name,
        version=settings.app_version,
        model_loaded=model_ready,
        model_type=model_service.model_type,
        model_version=settings.model_version,
        feature_count=len(model_service.feature_columns),
        decision_threshold=settings.prediction_threshold,
        elevated_risk_threshold=settings.elevated_risk_threshold,
        uptime_seconds=round(max(0.0, time.monotonic() - started_at), 2),
        database_configured=database_service.is_configured,
        database_connected=database_service.is_connected,
        database_status=db_status,
        database_latency_ms=database_service.last_latency_ms,
        database_last_connected_at=database_service.last_connected_at,
        database_error=database_service.last_error,
        model_metrics=ModelBenchmarkMetrics(),
    )


@router.get("/features", response_model=FeaturesResponse)
async def get_features(request: Request) -> FeaturesResponse:
    """Return the exact ordered feature list loaded from feature_columns.json."""
    prediction_service = request.app.state.prediction_service
    return prediction_service.get_features_metadata()
