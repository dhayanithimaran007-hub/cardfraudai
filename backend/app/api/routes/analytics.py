"""Persistent Supabase analytics summary routes."""

from fastapi import APIRouter, HTTPException, Request

from ...schemas.prediction import AnalyticsSummaryResponse
from ...services.database_service import DatabaseUnavailableError

router = APIRouter(tags=["Analytics"])


@router.get("/analytics/summary", response_model=AnalyticsSummaryResponse)
async def get_analytics_summary(request: Request) -> AnalyticsSummaryResponse:
    """Return persistent transaction totals, fraud rate, and recent activity from Supabase."""
    settings = request.app.state.settings
    database_service = request.app.state.database_service

    try:
        summary = database_service.get_analytics_summary(
            decision_threshold=settings.prediction_threshold
        )
        return AnalyticsSummaryResponse(**summary)
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
