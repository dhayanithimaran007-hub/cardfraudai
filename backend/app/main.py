"""FastAPI application factory and lifecycle management for SentinelAI."""

import logging
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api.routes import analytics, health, history, prediction
from .core.config import Settings, get_settings
from .core.logging_config import configure_logging
from .core.rate_limit import RateLimitMiddleware
from .services.database_service import SupabaseDatabaseService
from .services.model_service import ModelNotReadyError, ModelService
from .services.prediction_service import PredictionService

logger = logging.getLogger(__name__)


def create_app(
    custom_settings: Settings | None = None,
    supabase_client: Any | None = None,
) -> FastAPI:
    """Create and configure the SentinelAI FastAPI application."""
    settings = custom_settings or get_settings()
    configure_logging(settings.log_level)

    model_service = ModelService(
        model_path=settings.model_path,
        feature_columns_path=settings.feature_columns_path,
        model_device=settings.model_device,
    )
    database_service = SupabaseDatabaseService(
        settings=settings,
        client=supabase_client,
    )
    prediction_service = PredictionService(
        model_service=model_service,
        database_service=database_service,
        settings=settings,
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        application.state.started_at = time.monotonic()
        model_service.load()
        database_service.initialize()
        logger.info("SentinelAI backend startup complete.")
        yield
        logger.info("SentinelAI backend shutting down.")

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Real-time credit card fraud detection API powered by a trained XGBoost classifier and Supabase PostgreSQL.",
        docs_url="/docs" if settings.environment != "production" else None,
        redoc_url="/redoc" if settings.environment != "production" else None,
        lifespan=lifespan,
    )

    app.state.settings = settings
    app.state.model_service = model_service
    app.state.database_service = database_service
    app.state.prediction_service = prediction_service
    app.state.started_at = time.monotonic()

    # Register RateLimitMiddleware before CORSMiddleware so CORSMiddleware is outermost
    # and attaches CORS headers even on preflight and 429 rate-limited responses.
    app.add_middleware(
        RateLimitMiddleware,
        enabled=settings.rate_limit_enabled,
        max_requests=settings.rate_limit_requests,
        window_seconds=settings.rate_limit_window_seconds,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_origin_regex=r"^https://(sentinelaix|cardfraudai)(-[a-z0-9-]+)?\.vercel\.app$",
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "Authorization",
            "Accept",
            "Origin",
            "X-Requested-With",
        ],
        expose_headers=[
            "Content-Disposition",
            "X-SentinelAI-Persisted",
            "X-RateLimit-Limit",
            "X-RateLimit-Remaining",
            "Retry-After",
        ],
    )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {
                "loc": list(err.get("loc", ())),
                "msg": err.get("msg", "Invalid value"),
                "type": err.get("type", "value_error"),
            }
            for err in exc.errors()
        ]
        detail_msg = errors[0]["msg"] if errors else "Request validation failed."
        return JSONResponse(
            status_code=422,
            content={"detail": detail_msg, "errors": errors},
        )

    @app.exception_handler(ModelNotReadyError)
    async def model_not_ready_handler(
        request: Request, exc: ModelNotReadyError
    ) -> JSONResponse:
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.exception("Unhandled exception while processing API request.")
        return JSONResponse(
            status_code=500,
            content={"detail": "An internal server error occurred."},
        )

    app.include_router(health.router, prefix="/api")
    app.include_router(prediction.router, prefix="/api")
    app.include_router(analytics.router, prefix="/api")
    app.include_router(history.router, prefix="/api")

    return app


app = create_app()
