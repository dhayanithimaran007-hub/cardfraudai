"""Persistent prediction history and CSV batch lookup routes backed by Supabase."""

import math
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request

from ...schemas.prediction import (
    BatchDetailResponse,
    BatchPredictionRecord,
    BatchUploadRecord,
    PaginatedBatchesResponse,
    PaginatedHistoryResponse,
    PredictionHistoryRecord,
    RiskLevel,
)
from ...services.database_service import (
    DatabaseRecordNotFoundError,
    DatabaseUnavailableError,
)

router = APIRouter(tags=["History & Batches"])


@router.get("/history", response_model=PaginatedHistoryResponse)
async def list_prediction_history(
    request: Request,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    start_date: datetime | None = None,
    end_date: datetime | None = None,
    source: Literal["single", "batch"] | None = None,
    risk_level: RiskLevel | None = None,
    prediction: Literal[0, 1] | None = None,
) -> PaginatedHistoryResponse:
    """Return paginated prediction history from Supabase with optional date and risk filters."""
    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=422, detail="'start_date' must be earlier than or equal to 'end_date'."
        )

    database_service = request.app.state.database_service
    try:
        rows, total = database_service.list_predictions(
            page=page,
            page_size=page_size,
            start_date=start_date,
            end_date=end_date,
            source=source,
            risk_level=risk_level,
            prediction_class=prediction,
        )
        total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1
        return PaginatedHistoryResponse(
            items=[PredictionHistoryRecord(**row) for row in rows],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/history/{prediction_id}", response_model=PredictionHistoryRecord)
async def get_prediction_detail(
    prediction_id: str, request: Request
) -> PredictionHistoryRecord:
    """Return a single persisted prediction record by UUID."""
    database_service = request.app.state.database_service
    try:
        row = database_service.get_prediction_by_id(prediction_id)
        return PredictionHistoryRecord(**row)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except DatabaseRecordNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/batches", response_model=PaginatedBatchesResponse)
async def list_batches(
    request: Request,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    start_date: datetime | None = None,
    end_date: datetime | None = None,
) -> PaginatedBatchesResponse:
    """Return paginated CSV batch upload summaries from Supabase."""
    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=422, detail="'start_date' must be earlier than or equal to 'end_date'."
        )

    database_service = request.app.state.database_service
    try:
        rows, total = database_service.list_batches(
            page=page,
            page_size=page_size,
            start_date=start_date,
            end_date=end_date,
        )
        total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1
        return PaginatedBatchesResponse(
            items=[BatchUploadRecord(**row) for row in rows],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/batches/{batch_id}", response_model=BatchDetailResponse)
async def get_batch_detail(
    batch_id: str,
    request: Request,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 50,
    risk_level: RiskLevel | None = None,
    prediction: Literal[0, 1] | None = None,
) -> BatchDetailResponse:
    """Return one CSV batch summary and its paginated per-transaction predictions."""
    database_service = request.app.state.database_service
    try:
        batch_row, pred_rows, total = database_service.get_batch_details(
            batch_id,
            page=page,
            page_size=page_size,
            risk_level=risk_level,
            prediction_class=prediction,
        )
        total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1
        return BatchDetailResponse(
            batch=BatchUploadRecord(**batch_row),
            predictions=[BatchPredictionRecord(**row) for row in pred_rows],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except DatabaseRecordNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except DatabaseUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
