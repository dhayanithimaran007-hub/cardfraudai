"""Fraud prediction routes for single transaction, batch JSON, and CSV uploads."""

import logging
from typing import Annotated

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile

from ...schemas.prediction import (
    BatchPredictionRequest,
    BatchPredictionResponse,
    CsvPredictionResponse,
    SinglePredictionRequest,
    SinglePredictionResponse,
)
from ...services.model_service import ModelNotReadyError
from ...utils.validators import (
    InputValidationError,
    validate_csv_upload_metadata,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Predictions"])


async def _read_upload_with_limit(file: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded bytes incrementally while enforcing the configured size cap."""
    chunks: list[bytes] = []
    total_read = 0
    chunk_size = 1024 * 1024

    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        total_read += len(chunk)
        if total_read > max_bytes:
            max_mb = max_bytes // (1024 * 1024)
            raise HTTPException(
                status_code=413,
                detail=f"Uploaded CSV exceeds maximum allowed size of {max_mb} MB.",
            )
        chunks.append(chunk)

    return b"".join(chunks)


@router.post("/predict", response_model=SinglePredictionResponse)
async def predict_single(
    payload: SinglePredictionRequest, request: Request, response: Response
) -> SinglePredictionResponse:
    """Predict fraud probability and classification for a single 30-feature transaction."""
    prediction_service = request.app.state.prediction_service
    try:
        result = prediction_service.predict_single(payload.features)
        response.headers["X-SentinelAI-Persisted"] = str(result.persisted).lower()
        return result
    except InputValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/predict/batch", response_model=BatchPredictionResponse)
async def predict_batch(
    payload: BatchPredictionRequest, request: Request, response: Response
) -> BatchPredictionResponse:
    """Predict fraud probabilities and classifications for a batch of JSON transactions."""
    prediction_service = request.app.state.prediction_service
    try:
        result = prediction_service.predict_batch(payload.transactions)
        response.headers["X-SentinelAI-Persisted"] = str(result.persisted).lower()
        return result
    except InputValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/predict/csv", response_model=CsvPredictionResponse)
async def predict_csv(
    request: Request,
    response: Response,
    file: Annotated[UploadFile, File()],
) -> CsvPredictionResponse:
    """Validate an uploaded CSV file and return transaction-level fraud predictions."""
    settings = request.app.state.settings
    prediction_service = request.app.state.prediction_service

    try:
        safe_name = validate_csv_upload_metadata(file.filename, file.content_type)
        raw_bytes = await _read_upload_with_limit(file, settings.max_csv_upload_bytes)
        result = prediction_service.predict_csv(raw_bytes, safe_name)
        response.headers["X-SentinelAI-Persisted"] = str(result.persisted).lower()
        return result
    except InputValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        await file.close()


@router.post("/predict/csv/download")
async def predict_csv_download(
    request: Request, file: Annotated[UploadFile, File()]
) -> Response:
    """Score an uploaded CSV file and return downloadable prediction results as CSV."""
    settings = request.app.state.settings
    prediction_service = request.app.state.prediction_service

    try:
        safe_name = validate_csv_upload_metadata(file.filename, file.content_type)
        raw_bytes = await _read_upload_with_limit(file, settings.max_csv_upload_bytes)
        csv_text, download_name = prediction_service.build_csv_download(
            raw_bytes, safe_name
        )
        return Response(
            content=csv_text,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{download_name}"',
                "Cache-Control": "no-store",
            },
        )
    except InputValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ModelNotReadyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        await file.close()
