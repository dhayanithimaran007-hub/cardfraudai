"""Modular Supabase PostgreSQL persistence service for SentinelAI."""

import base64
import json
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any, Literal

import httpx
from postgrest.exceptions import APIError

from supabase import Client, ClientOptions, create_client

from ..core.config import Settings

logger = logging.getLogger(__name__)

DatabaseStatus = Literal["connected", "unconfigured", "unavailable"]


class DatabaseError(RuntimeError):
    """Base exception for Supabase persistence operations."""


class DatabaseUnavailableError(DatabaseError):
    """Raised when Supabase is unconfigured, unreachable, or returns a storage error."""


class DatabaseRecordNotFoundError(DatabaseError):
    """Raised when a requested record UUID does not exist in Supabase."""


def _to_utc_iso(dt: datetime) -> str:
    """Convert aware or naive datetime to UTC ISO-8601 string."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC).isoformat()
    return dt.astimezone(UTC).isoformat()


def _detect_supabase_key_role(key: str) -> str | None:
    """Inspect a Supabase key's role claim/prefix safely without logging or storing the key."""
    stripped = key.strip()
    if not stripped:
        return None
    if stripped.startswith("sb_publishable_"):
        return "publishable"
    if stripped.startswith("sb_secret_"):
        return "secret"
    if stripped.count(".") == 2:
        try:
            payload_b64 = stripped.split(".")[1]
            payload_b64 += "=" * (-len(payload_b64) % 4)
            decoded = base64.urlsafe_b64decode(payload_b64).decode("utf-8")
            claims = json.loads(decoded)
            if isinstance(claims, dict):
                role = claims.get("role")
                return str(role) if role is not None else None
        except (ValueError, UnicodeDecodeError, TypeError):
            return None
    return None


def _safe_error_message(exc: Exception) -> str:
    """Extract a sanitized diagnostic message without leaking secrets or URLs."""
    if isinstance(exc, APIError):
        msg = getattr(exc, "message", None) or str(exc)
        code = str(getattr(exc, "code", "") or "")
        if code == "42501":
            return (
                "Supabase permission denied (42501): verify SUPABASE_SERVICE_ROLE_KEY "
                "is the server-side service_role key (not anon) and run "
                "supabase/migrations/001_init_sentinelai_tables.sql."
            )
        if code in {"PGRST205", "42P01"}:
            return (
                f"Supabase table missing ({code}): run "
                "supabase/migrations/001_init_sentinelai_tables.sql in the Supabase SQL Editor."
            )
        return f"Supabase API error ({code}): {msg}" if code else f"Supabase API error: {msg}"
    if isinstance(exc, httpx.TimeoutException):
        return "Supabase request timed out."
    if isinstance(exc, httpx.HTTPError):
        return f"Unable to connect to Supabase ({type(exc).__name__})."
    return str(exc) or type(exc).__name__


def _validate_uuid(value: str, label: str = "id") -> str:
    """Validate UUID syntax strictly."""
    try:
        return str(uuid.UUID(value))
    except ValueError as exc:
        raise ValueError(f"Invalid {label} format; expected UUID.") from exc


def _parse_ts(value: Any) -> datetime:
    """Parse ISO-8601 string or datetime into timezone-aware UTC datetime for sorting."""
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    parsed = datetime.fromisoformat(str(value))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


class SupabaseDatabaseService:
    """Manages connections, writes, and paginated queries against Supabase PostgreSQL."""

    def __init__(
        self,
        settings: Settings,
        client: Client | Any | None = None,
    ) -> None:
        self._settings = settings
        self._client: Any = client
        self._injected_client = client is not None
        self._status: DatabaseStatus = "connected" if client is not None else "unconfigured"
        self._last_error: str | None = None
        self._last_latency_ms: float | None = None
        self._last_connected_at: datetime | None = None
        self._last_probe_monotonic: float = 0.0

    @property
    def is_configured(self) -> bool:
        """Whether backend Supabase credentials exist or an injected client is present."""
        return self._injected_client or self._settings.supabase_configured

    @property
    def is_connected(self) -> bool:
        """Whether the most recent initialization or health probe succeeded."""
        return self._status == "connected" and self._client is not None

    @property
    def status(self) -> DatabaseStatus:
        """Current database connectivity status."""
        return self._status

    @property
    def last_error(self) -> str | None:
        """Sanitized description of the latest connectivity or query failure."""
        return self._last_error

    @property
    def last_latency_ms(self) -> float | None:
        """Measured response time in milliseconds of the latest database check."""
        return self._last_latency_ms

    @property
    def last_connected_at(self) -> datetime | None:
        """UTC timestamp of the most recent successful database connection/query."""
        return self._last_connected_at

    def initialize(self) -> None:
        """Initialize the Supabase client and verify database table reachability."""
        if self._injected_client:
            self.check_connection()
            return

        if not self._settings.supabase_configured:
            self._status = "unconfigured"
            self._last_error = (
                "Supabase credentials (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) are not configured."
            )
            logger.warning(
                "Supabase persistence disabled: backend credentials are not configured."
            )
            return

        secret_key = self._settings.supabase_service_role_key.get_secret_value()
        key_role = _detect_supabase_key_role(secret_key)
        if key_role in {"anon", "authenticated", "publishable"}:
            self._client = None
            self._status = "unavailable"
            self._last_latency_ms = None
            self._last_error = (
                f"Configured SUPABASE_SERVICE_ROLE_KEY has role '{key_role}' (public/client key). "
                "Replace it in .env with your backend 'service_role' (or 'sb_secret_...') key "
                "from Supabase Project Settings -> API."
            )
            logger.error(
                "Supabase initialization rejected non-privileged API key.",
                extra={"extra_fields": {"detected_key_role": key_role}},
            )
            return

        try:
            options = ClientOptions(
                auto_refresh_token=False,
                persist_session=False,
                postgrest_client_timeout=self._settings.supabase_timeout_seconds,
            )
            self._client = create_client(
                self._settings.supabase_url,
                secret_key,
                options=options,
            )
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            self._client = None
            self._status = "unavailable"
            self._last_error = _safe_error_message(exc)
            logger.error(
                "Failed to initialize Supabase client.",
                extra={"extra_fields": {"error": self._last_error}},
            )
            return

        self.check_connection()

    def check_connection(
        self, *, force: bool = False, cache_ttl_seconds: float = 15.0
    ) -> bool:
        """Probe Supabase connectivity against the predictions table and measure latency."""
        if not self._injected_client and self._settings.supabase_configured:
            key_role = _detect_supabase_key_role(
                self._settings.supabase_service_role_key.get_secret_value()
            )
            if key_role in {"anon", "authenticated", "publishable"}:
                self._client = None
                self._status = "unavailable"
                self._last_latency_ms = None
                self._last_error = (
                    f"Configured SUPABASE_SERVICE_ROLE_KEY has role '{key_role}' (public/client key). "
                    "Replace it in .env with your backend 'service_role' (or 'sb_secret_...') key "
                    "from Supabase Project Settings -> API."
                )
                return False

        if self._client is None:
            self._status = (
                "unconfigured" if not self._settings.supabase_configured else "unavailable"
            )
            self._last_latency_ms = None
            return False

        if (
            not force
            and not self._injected_client
            and self._status == "connected"
            and self._last_probe_monotonic > 0
            and (time.monotonic() - self._last_probe_monotonic) < cache_ttl_seconds
        ):
            return True

        started = time.perf_counter()
        try:
            self._client.table("predictions").select(
                "id", count="exact", head=True
            ).execute()
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            self._last_latency_ms = elapsed_ms
            self._last_probe_monotonic = time.monotonic()
            self._mark_connected()
            logger.info(
                "Verified Supabase PostgreSQL connectivity.",
                extra={"extra_fields": {"latency_ms": elapsed_ms}},
            )
            return True
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            self._last_latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
            self._last_probe_monotonic = 0.0
            self._status = "unavailable"
            self._last_error = _safe_error_message(exc)
            logger.warning(
                "Supabase connectivity check failed.",
                extra={"extra_fields": {"error": self._last_error}},
            )
            return False

    def _require_client(self) -> Any:
        if self._client is None:
            if not self._settings.supabase_configured:
                raise DatabaseUnavailableError(
                    "Supabase database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
                )
            raise DatabaseUnavailableError(
                self._last_error or "Supabase client is unavailable."
            )
        return self._client

    def _mark_connected(self) -> None:
        self._status = "connected"
        self._last_error = None
        self._last_connected_at = datetime.now(UTC)

    def _handle_storage_error(self, action: str, exc: Exception) -> DatabaseUnavailableError:
        safe_msg = _safe_error_message(exc)
        self._status = "unavailable"
        self._last_error = safe_msg
        logger.error(
            "Supabase operation failed.",
            extra={"extra_fields": {"action": action, "error": safe_msg}},
        )
        return DatabaseUnavailableError(f"{action} failed: {safe_msg}")

    # ------------------------------------------------------------------
    # Write Operations
    # ------------------------------------------------------------------

    def insert_prediction(self, record: dict[str, Any]) -> dict[str, Any]:
        """Persist a single prediction metadata record into `predictions`."""
        client = self._require_client()
        try:
            response = client.table("predictions").insert(record).execute()
            rows = response.data or []
            if not rows:
                raise RuntimeError("Supabase insert returned no record.")
            self._mark_connected()
            return rows[0]
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Insert prediction", exc) from exc

    def insert_predictions_bulk(self, records: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Bulk-insert prediction records into `predictions` in configurable chunks."""
        if not records:
            return []
        client = self._require_client()
        chunk_size = self._settings.supabase_batch_chunk_size
        inserted: list[dict[str, Any]] = []
        inserted_ids: list[str] = []

        try:
            for start in range(0, len(records), chunk_size):
                chunk = records[start : start + chunk_size]
                response = client.table("predictions").insert(chunk).execute()
                rows = response.data or []
                if len(rows) != len(chunk):
                    raise RuntimeError(
                        f"Expected {len(chunk)} inserted rows, got {len(rows)}."
                    )
                inserted.extend(rows)
                inserted_ids.extend(str(row["id"]) for row in rows if "id" in row)
            self._mark_connected()
            return inserted
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            if inserted_ids:
                self._rollback_rows("predictions", "id", inserted_ids)
            raise self._handle_storage_error("Bulk insert predictions", exc) from exc

    def insert_batch_upload_with_predictions(
        self,
        batch_summary: dict[str, Any],
        prediction_rows: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Persist a CSV batch summary and bulk-insert its rows into `batch_predictions`."""
        client = self._require_client()
        batch_id = str(batch_summary["id"])

        try:
            summary_res = client.table("batch_uploads").insert(batch_summary).execute()
            summary_rows = summary_res.data or []
            if not summary_rows:
                raise RuntimeError("Supabase batch_uploads insert returned no record.")
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Insert batch summary", exc) from exc

        chunk_size = self._settings.supabase_batch_chunk_size
        try:
            for start in range(0, len(prediction_rows), chunk_size):
                chunk = prediction_rows[start : start + chunk_size]
                client.table("batch_predictions").insert(
                    chunk, returning="minimal"
                ).execute()
            self._mark_connected()
            return summary_rows[0]
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            self._rollback_rows("batch_uploads", "id", [batch_id])
            raise self._handle_storage_error(
                "Bulk insert batch predictions", exc
            ) from exc

    def _rollback_rows(self, table_name: str, column: str, ids: list[str]) -> None:
        """Best-effort cleanup after partial multi-chunk write failures."""
        if not ids or self._client is None:
            return
        try:
            self._client.table(table_name).delete().in_(column, ids).execute()
        except Exception as rollback_exc:  # noqa: BLE001 — cleanup must not mask original error
            logger.warning(
                "Compensating rollback failed.",
                extra={
                    "extra_fields": {
                        "table": table_name,
                        "error": _safe_error_message(rollback_exc),
                    }
                },
            )

    # ------------------------------------------------------------------
    # Read Operations
    # ------------------------------------------------------------------

    def list_predictions(
        self,
        *,
        page: int = 1,
        page_size: int = 20,
        start_date: datetime | None = None,
        end_date: datetime | None = None,
        source: Literal["single", "batch"] | None = None,
        risk_level: str | None = None,
        prediction_class: int | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        """Fetch paginated prediction records ordered newest-first."""
        client = self._require_client()
        offset = (page - 1) * page_size
        end_idx = offset + page_size - 1

        try:
            query = client.table("predictions").select("*", count="exact")
            if start_date is not None:
                query = query.gte("created_at", _to_utc_iso(start_date))
            if end_date is not None:
                query = query.lte("created_at", _to_utc_iso(end_date))
            if source is not None:
                query = query.eq("source", source)
            if risk_level is not None:
                query = query.eq("risk_level", risk_level)
            if prediction_class is not None:
                query = query.eq("prediction", prediction_class)

            res = (
                query.order("created_at", desc=True)
                .range(offset, end_idx)
                .execute()
            )
            self._mark_connected()
            rows = res.data or []
            total = int(res.count) if res.count is not None else len(rows)
            return rows, total
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Query prediction history", exc) from exc

    def get_prediction_by_id(self, prediction_id: str) -> dict[str, Any]:
        """Fetch a single prediction record by UUID."""
        valid_id = _validate_uuid(prediction_id, label="prediction_id")
        client = self._require_client()
        try:
            res = (
                client.table("predictions")
                .select("*")
                .eq("id", valid_id)
                .limit(1)
                .execute()
            )
            self._mark_connected()
            rows = res.data or []
            if not rows:
                raise DatabaseRecordNotFoundError(
                    f"Prediction '{valid_id}' was not found."
                )
            return rows[0]
        except DatabaseRecordNotFoundError:
            raise
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Fetch prediction record", exc) from exc

    def list_batches(
        self,
        *,
        page: int = 1,
        page_size: int = 20,
        start_date: datetime | None = None,
        end_date: datetime | None = None,
    ) -> tuple[list[dict[str, Any]], int]:
        """Fetch paginated CSV batch upload summaries ordered newest-first."""
        client = self._require_client()
        offset = (page - 1) * page_size
        end_idx = offset + page_size - 1

        try:
            query = client.table("batch_uploads").select("*", count="exact")
            if start_date is not None:
                query = query.gte("uploaded_at", _to_utc_iso(start_date))
            if end_date is not None:
                query = query.lte("uploaded_at", _to_utc_iso(end_date))

            res = (
                query.order("uploaded_at", desc=True)
                .range(offset, end_idx)
                .execute()
            )
            self._mark_connected()
            rows = res.data or []
            total = int(res.count) if res.count is not None else len(rows)
            return rows, total
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Query batch uploads", exc) from exc

    def get_batch_details(
        self,
        batch_id: str,
        *,
        page: int = 1,
        page_size: int = 50,
        risk_level: str | None = None,
        prediction_class: int | None = None,
    ) -> tuple[dict[str, Any], list[dict[str, Any]], int]:
        """Fetch one batch summary and its paginated per-transaction predictions."""
        valid_id = _validate_uuid(batch_id, label="batch_id")
        client = self._require_client()

        try:
            batch_res = (
                client.table("batch_uploads")
                .select("*")
                .eq("id", valid_id)
                .limit(1)
                .execute()
            )
            batch_rows = batch_res.data or []
            if not batch_rows:
                raise DatabaseRecordNotFoundError(f"Batch '{valid_id}' was not found.")

            offset = (page - 1) * page_size
            end_idx = offset + page_size - 1
            pred_query = (
                client.table("batch_predictions")
                .select("*", count="exact")
                .eq("batch_id", valid_id)
            )
            if risk_level is not None:
                pred_query = pred_query.eq("risk_level", risk_level)
            if prediction_class is not None:
                pred_query = pred_query.eq("prediction", prediction_class)

            pred_res = (
                pred_query.order("transaction_number", desc=False)
                .range(offset, end_idx)
                .execute()
            )
            self._mark_connected()
            pred_rows = pred_res.data or []
            total_preds = (
                int(pred_res.count) if pred_res.count is not None else len(pred_rows)
            )
            return batch_rows[0], pred_rows, total_preds
        except DatabaseRecordNotFoundError:
            raise
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Fetch batch details", exc) from exc

    def get_analytics_summary(
        self,
        *,
        decision_threshold: float,
        recent_limit: int = 20,
    ) -> dict[str, Any]:
        """Compute persistent analytics totals and merged recent activity concurrently."""
        client = self._require_client()
        try:
            def _count_preds(col: str, val: Any) -> int:
                res = (
                    client.table("predictions")
                    .select("id", count="exact", head=True)
                    .eq(col, val)
                    .execute()
                )
                return int(res.count or 0)

            def _count_batch_elevated() -> int:
                res = (
                    client.table("batch_predictions")
                    .select("id", count="exact", head=True)
                    .eq("risk_level", "Elevated Risk")
                    .execute()
                )
                return int(res.count or 0)

            def _fetch_all_batches() -> list[dict[str, Any]]:
                rows: list[dict[str, Any]] = []
                page_step = 1000
                offset = 0
                while True:
                    batch_page = (
                        client.table("batch_uploads")
                        .select(
                            "id, filename, uploaded_at, total_transactions, fraud_detected, legitimate, fraud_rate, processing_time_ms"
                        )
                        .order("uploaded_at", desc=True)
                        .range(offset, offset + page_step - 1)
                        .execute()
                    )
                    chunk = batch_page.data or []
                    rows.extend(chunk)
                    if len(chunk) < page_step:
                        break
                    offset += page_step
                return rows

            def _fetch_recent_preds() -> list[dict[str, Any]]:
                res = (
                    client.table("predictions")
                    .select("*")
                    .order("created_at", desc=True)
                    .limit(recent_limit)
                    .execute()
                )
                return res.data or []

            with ThreadPoolExecutor(max_workers=6) as pool:
                fut_fraud = pool.submit(_count_preds, "prediction", 1)
                fut_legit = pool.submit(_count_preds, "prediction", 0)
                fut_elevated = pool.submit(_count_preds, "risk_level", "Elevated Risk")
                fut_batch_elev = pool.submit(_count_batch_elevated)
                fut_batches = pool.submit(_fetch_all_batches)
                fut_recent_preds = pool.submit(_fetch_recent_preds)

                single_fraud = fut_fraud.result()
                single_legit = fut_legit.result()
                single_elevated = fut_elevated.result()
                csv_elevated = fut_batch_elev.result()
                batch_rows = fut_batches.result()
                recent_preds = fut_recent_preds.result()

            single_total = single_fraud + single_legit
            csv_total = sum(int(row.get("total_transactions", 0)) for row in batch_rows)
            csv_fraud = sum(int(row.get("fraud_detected", 0)) for row in batch_rows)
            csv_legit = sum(int(row.get("legitimate", 0)) for row in batch_rows)

            recent_batches = batch_rows[:recent_limit]
            batch_peak_prob_map: dict[str, float] = {}
            if recent_batches:
                def _fetch_peak(batch_id: str) -> tuple[str, float | None]:
                    peak_res = (
                        client.table("batch_predictions")
                        .select("fraud_probability")
                        .eq("batch_id", batch_id)
                        .order("fraud_probability", desc=True)
                        .limit(1)
                        .execute()
                    )
                    peak_rows = peak_res.data or []
                    return (
                        batch_id,
                        float(peak_rows[0]["fraud_probability"]) if peak_rows else None,
                    )

                with ThreadPoolExecutor(max_workers=min(6, len(recent_batches))) as pool:
                    for bid, peak in pool.map(
                        _fetch_peak, [str(b["id"]) for b in recent_batches]
                    ):
                        if peak is not None:
                            batch_peak_prob_map[bid] = peak

            activity: list[dict[str, Any]] = []
            for row in recent_preds:
                prob = float(row["fraud_probability"])
                pred_val = int(row["prediction"])
                risk = str(row["risk_level"])
                activity.append(
                    {
                        "id": str(row["id"]),
                        "timestamp": row["created_at"],
                        "source": str(row.get("source", "single")),
                        "transaction_count": 1,
                        "fraud_count": 1 if pred_val == 1 else 0,
                        "legitimate_count": 1 if pred_val == 0 else 0,
                        "elevated_risk_count": 1 if risk == "Elevated Risk" else 0,
                        "fraud_percentage": 100.0 if pred_val == 1 else 0.0,
                        "max_fraud_probability": round(prob, 6),
                        "avg_fraud_probability": round(prob, 6),
                        "prediction_label": str(row["result"]),
                        "risk_level": risk,
                        "threshold": float(row["threshold"]),
                        "filename": None,
                    }
                )

            for batch in recent_batches:
                bid = str(batch["id"])
                tx_count = int(batch["total_transactions"])
                fraud_cnt = int(batch["fraud_detected"])
                legit_cnt = int(batch["legitimate"])
                fraud_rate = float(batch["fraud_rate"])
                peak_prob = batch_peak_prob_map.get(bid, 0.0)
                risk_level = (
                    "High Risk"
                    if fraud_cnt > 0
                    else (
                        "Elevated Risk"
                        if peak_prob >= self._settings.elevated_risk_threshold
                        else "Low Risk"
                    )
                )
                activity.append(
                    {
                        "id": bid,
                        "timestamp": batch["uploaded_at"],
                        "source": "csv",
                        "transaction_count": tx_count,
                        "fraud_count": fraud_cnt,
                        "legitimate_count": legit_cnt,
                        "elevated_risk_count": 0,
                        "fraud_percentage": round(fraud_rate, 4),
                        "max_fraud_probability": round(peak_prob, 6),
                        "avg_fraud_probability": round(fraud_rate / 100.0, 6),
                        "prediction_label": f"{fraud_cnt} Fraud / {legit_cnt} Legit",
                        "risk_level": risk_level,
                        "threshold": decision_threshold,
                        "filename": batch["filename"],
                    }
                )

            activity.sort(
                key=lambda item: _parse_ts(item["timestamp"]),
                reverse=True,
            )

            total_transactions = single_total + csv_total
            fraudulent_transactions = single_fraud + csv_fraud
            legitimate_transactions = single_legit + csv_legit
            elevated_risk_transactions = single_elevated + csv_elevated
            fraud_percentage = (
                round((fraudulent_transactions / total_transactions) * 100.0, 4)
                if total_transactions > 0
                else 0.0
            )

            self._mark_connected()
            return {
                "total_transactions": total_transactions,
                "fraudulent_transactions": fraudulent_transactions,
                "legitimate_transactions": legitimate_transactions,
                "elevated_risk_transactions": elevated_risk_transactions,
                "fraud_percentage": fraud_percentage,
                "decision_threshold": decision_threshold,
                "total_single_predictions": single_total,
                "total_batch_uploads": len(batch_rows),
                "session_started_at": datetime.now(UTC),
                "recent_activity": activity[:recent_limit],
            }
        except (APIError, httpx.HTTPError, ValueError, RuntimeError, OSError) as exc:
            raise self._handle_storage_error("Compute analytics summary", exc) from exc
