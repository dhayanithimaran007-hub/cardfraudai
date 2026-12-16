"""Integration, validation, and Supabase persistence tests for SentinelAI."""

import base64
import copy
import io
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import joblib
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from backend.app.core.config import PROJECT_ROOT, Settings
from backend.app.main import create_app

MODEL_PATH = PROJECT_ROOT / "models" / "xgboost_tuned.joblib"
FEATURES_PATH = PROJECT_ROOT / "models" / "feature_columns.json"
X_TEST_PATH = PROJECT_ROOT / "data" / "processed" / "X_test.csv"
Y_TEST_PATH = PROJECT_ROOT / "data" / "processed" / "Y_test.csv"


@dataclass
class FakeResponse:
    data: list[dict[str, Any]] | None
    count: int | None = None


class FakeQueryBuilder:
    """In-memory PostgREST query simulator supporting filters, ordering, range, and cascades."""

    def __init__(self, client: "FakeSupabaseClient", table_name: str) -> None:
        self._client = client
        self._table_name = table_name
        self._op: str = "select"
        self._payload: Any = None
        self._count_mode: str | None = None
        self._head: bool = False
        self._filters: list[tuple[str, str, Any]] = []
        self._order_col: str | None = None
        self._order_desc: bool = False
        self._range_bounds: tuple[int, int] | None = None
        self._limit_val: int | None = None

    def select(
        self,
        *columns: str,
        count: str | None = None,
        head: bool | None = None,
    ) -> "FakeQueryBuilder":
        self._op = "select"
        self._count_mode = count
        self._head = bool(head)
        return self

    def insert(
        self,
        payload: dict[str, Any] | list[dict[str, Any]],
        *,
        returning: str = "representation",
    ) -> "FakeQueryBuilder":
        self._op = "insert"
        self._payload = payload
        return self

    def delete(self) -> "FakeQueryBuilder":
        self._op = "delete"
        return self

    def eq(self, col: str, val: Any) -> "FakeQueryBuilder":
        self._filters.append(("eq", col, val))
        return self

    def gte(self, col: str, val: Any) -> "FakeQueryBuilder":
        self._filters.append(("gte", col, val))
        return self

    def lte(self, col: str, val: Any) -> "FakeQueryBuilder":
        self._filters.append(("lte", col, val))
        return self

    def in_(self, col: str, vals: list[Any]) -> "FakeQueryBuilder":
        self._filters.append(("in", col, set(vals)))
        return self

    def order(self, col: str, *, desc: bool = False) -> "FakeQueryBuilder":
        self._order_col = col
        self._order_desc = desc
        return self

    def range(self, start: int, end: int) -> "FakeQueryBuilder":
        self._range_bounds = (start, end)
        return self

    def limit(self, count: int) -> "FakeQueryBuilder":
        self._limit_val = count
        return self

    def _matches(self, row: dict[str, Any]) -> bool:
        for op, col, val in self._filters:
            rv = row.get(col)
            if op == "eq" and rv != val:
                return False
            if op == "in" and rv not in val:
                return False
            if op == "gte" and _parse_dt(rv) < _parse_dt(val):
                return False
            if op == "lte" and _parse_dt(rv) > _parse_dt(val):
                return False
        return True

    def execute(self) -> FakeResponse:
        if self._client.fail_all or self._table_name in self._client.fail_on_tables:
            raise RuntimeError(f"Simulated Supabase failure on table '{self._table_name}'.")

        table_rows = self._client.tables[self._table_name]

        if self._op == "insert":
            rows = self._payload if isinstance(self._payload, list) else [self._payload]
            self._client.insert_calls.append((self._table_name, len(rows)))

            inserted: list[dict[str, Any]] = []
            for item in rows:
                row = copy.deepcopy(item)
                if self._table_name == "batch_predictions":
                    valid_batches = {b["id"] for b in self._client.tables["batch_uploads"]}
                    if row.get("batch_id") not in valid_batches:
                        raise RuntimeError("Foreign key violation on batch_id.")
                table_rows.append(row)
                inserted.append(copy.deepcopy(row))
            return FakeResponse(data=inserted, count=len(inserted))

        if self._op == "delete":
            kept: list[dict[str, Any]] = []
            deleted_ids: set[str] = set()
            for row in table_rows:
                if self._matches(row):
                    if "id" in row:
                        deleted_ids.add(str(row["id"]))
                else:
                    kept.append(row)
            self._client.tables[self._table_name] = kept
            if self._table_name == "batch_uploads" and deleted_ids:
                self._client.tables["batch_predictions"] = [
                    r
                    for r in self._client.tables["batch_predictions"]
                    if str(r.get("batch_id")) not in deleted_ids
                ]
            return FakeResponse(data=[], count=len(deleted_ids))

        matched = [copy.deepcopy(r) for r in table_rows if self._matches(r)]
        total_count = len(matched)

        if self._order_col:
            matched.sort(
                key=lambda r: _sort_key(r.get(self._order_col)),
                reverse=self._order_desc,
            )

        if self._range_bounds is not None:
            start, end = self._range_bounds
            matched = matched[start : end + 1]
        elif self._limit_val is not None:
            matched = matched[: self._limit_val]

        if self._head:
            return FakeResponse(data=[], count=total_count if self._count_mode == "exact" else None)

        return FakeResponse(
            data=matched,
            count=total_count if self._count_mode == "exact" else None,
        )


def _parse_dt(val: Any) -> datetime:
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=UTC)
    parsed = datetime.fromisoformat(str(val))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _sort_key(val: Any) -> Any:
    if isinstance(val, str) and ("T" in val or val.endswith("Z")):
        try:
            return _parse_dt(val)
        except ValueError:
            return val
    return val


class FakeSupabaseClient:
    """Persistent in-memory Supabase table store for deterministic backend tests."""

    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "predictions": [],
            "batch_uploads": [],
            "batch_predictions": [],
        }
        self.insert_calls: list[tuple[str, int]] = []
        self.fail_all: bool = False
        self.fail_on_tables: set[str] = set()

    def table(self, table_name: str) -> FakeQueryBuilder:
        return FakeQueryBuilder(self, table_name)


@pytest.fixture(scope="module")
def expected_columns() -> list[str]:
    with FEATURES_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@pytest.fixture(scope="module")
def direct_model():
    model = joblib.load(MODEL_PATH)
    model.set_params(device="cpu")
    return model


@pytest.fixture(scope="module")
def sample_rows(expected_columns: list[str]) -> tuple[dict[str, float], dict[str, float], pd.DataFrame]:
    """Return one real legitimate row, one real fraud row, and a mixed 10-row slice from X_test."""
    x_test = pd.read_csv(X_TEST_PATH)[expected_columns]
    y_test = pd.read_csv(Y_TEST_PATH).squeeze()

    legit_idx = int(y_test[y_test == 0].index[0])
    fraud_idx = int(y_test[y_test == 1].index[0])

    legit_row = {col: float(x_test.loc[legit_idx, col]) for col in expected_columns}
    fraud_row = {col: float(x_test.loc[fraud_idx, col]) for col in expected_columns}

    fraud_indices = list(y_test[y_test == 1].index[:3])
    legit_indices = list(y_test[y_test == 0].index[:7])
    mixed_df = x_test.loc[fraud_indices + legit_indices].reset_index(drop=True)

    return legit_row, fraud_row, mixed_df


@pytest.fixture()
def fake_supabase() -> FakeSupabaseClient:
    return FakeSupabaseClient()


@pytest.fixture()
def client(fake_supabase: FakeSupabaseClient):
    test_settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )
    app = create_app(custom_settings=test_settings, supabase_client=fake_supabase)
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_features_and_secret_masking(client: TestClient, expected_columns: list[str]) -> None:
    health_res = client.get("/api/health")
    assert health_res.status_code == 200
    health_data = health_res.json()
    assert health_data["status"] == "healthy"
    assert health_data["model_loaded"] is True
    assert health_data["model_type"] == "XGBClassifier"
    assert health_data["feature_count"] == 30
    assert health_data["decision_threshold"] == 0.5
    assert health_data["database_configured"] is True
    assert health_data["database_connected"] is True
    assert health_data["database_status"] == "connected"
    assert health_data["database_latency_ms"] is not None
    assert health_data["database_last_connected_at"] is not None
    # Never expose database credentials in API responses
    raw_health = json.dumps(health_data)
    assert "test-service-role-secret-key" not in raw_health
    assert "example-project.supabase.co" not in raw_health

    features_res = client.get("/api/features")
    assert features_res.status_code == 200
    features_data = features_res.json()
    assert features_data["count"] == 30
    assert features_data["features"] == expected_columns


def test_analytics_starts_empty_when_db_empty(client: TestClient) -> None:
    res = client.get("/api/analytics/summary")
    assert res.status_code == 200
    data = res.json()
    assert data["total_transactions"] == 0
    assert data["fraudulent_transactions"] == 0
    assert data["legitimate_transactions"] == 0
    assert data["fraud_percentage"] == 0.0
    assert data["recent_activity"] == []


def test_single_prediction_uses_xgboost_and_persists_to_supabase(
    client: TestClient,
    fake_supabase: FakeSupabaseClient,
    direct_model,
    expected_columns: list[str],
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    legit_row, fraud_row, _ = sample_rows
    ref_df = pd.DataFrame([legit_row, fraud_row], columns=expected_columns)
    ref_probs = direct_model.predict_proba(ref_df)[:, 1]

    # 1) Legitimate transaction via {"features": ...}
    legit_res = client.post("/api/predict", json={"features": legit_row})
    assert legit_res.status_code == 200
    assert legit_res.headers["x-sentinelai-persisted"] == "true"
    legit_body = legit_res.json()
    assert legit_body["prediction"] == 0
    assert legit_body["prediction_label"] == "Legitimate"
    assert legit_body["persisted"] is True
    assert legit_body["persistence_error"] is None
    assert legit_body["fraud_probability"] == pytest.approx(float(ref_probs[0]), abs=1e-5)

    # 2) Fraudulent transaction with reversed key order via flat JSON
    reversed_fraud = dict(reversed(list(fraud_row.items())))
    fraud_res = client.post("/api/predict", json=reversed_fraud)
    assert fraud_res.status_code == 200
    fraud_body = fraud_res.json()
    assert fraud_body["prediction"] == 1
    assert fraud_body["prediction_label"] == "Fraudulent"
    assert fraud_body["risk_level"] == "High Risk"
    assert fraud_body["persisted"] is True
    assert fraud_body["fraud_probability"] == pytest.approx(float(ref_probs[1]), abs=1e-5)

    # Verify rows stored in `predictions` table without raw PCA features
    assert len(fake_supabase.tables["predictions"]) == 2
    assert "V1" not in json.dumps(fake_supabase.tables["predictions"])

    # Verify GET /api/history and GET /api/history/{id}
    hist_res = client.get("/api/history?page=1&page_size=10")
    assert hist_res.status_code == 200
    hist_data = hist_res.json()
    assert hist_data["total"] == 2
    assert len(hist_data["items"]) == 2

    detail_res = client.get(f"/api/history/{fraud_body['request_id']}")
    assert detail_res.status_code == 200
    assert detail_res.json()["id"] == fraud_body["request_id"]
    assert detail_res.json()["result"] == "Fraudulent"

    # Verify persistent analytics
    analytics = client.get("/api/analytics/summary").json()
    assert analytics["total_transactions"] == 2
    assert analytics["fraudulent_transactions"] == 1
    assert analytics["legitimate_transactions"] == 1
    assert analytics["fraud_percentage"] == pytest.approx(50.0, abs=1e-4)


def test_csv_prediction_persists_summary_and_bulk_rows_and_survives_restart(
    fake_supabase: FakeSupabaseClient,
    direct_model,
    expected_columns: list[str],
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    _, _, mixed_df = sample_rows
    ref_probs = direct_model.predict_proba(mixed_df[expected_columns])[:, 1]

    reordered_cols = list(reversed(expected_columns))
    csv_buffer = io.StringIO()
    mixed_df[reordered_cols].to_csv(csv_buffer, index=False)
    csv_bytes = csv_buffer.getvalue().encode("utf-8")

    app_settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
        supabase_batch_chunk_size=50,
    )

    # First backend instance runs CSV upload + download
    app1 = create_app(custom_settings=app_settings, supabase_client=fake_supabase)
    with TestClient(app1) as c1:
        res = c1.post(
            "/api/predict/csv",
            files={"file": ("sample_transactions.csv", csv_bytes, "text/csv")},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["persisted"] is True
        batch_id = body["batch_id"]
        assert body["total_transactions"] == len(mixed_df)
        for idx, item in enumerate(body["predictions"]):
            assert item["row_index"] == idx + 1
            assert item["fraud_probability"] == pytest.approx(float(ref_probs[idx]), abs=1e-5)

        # Verify efficient bulk insert: 1 insert into batch_uploads + 1 bulk insert into batch_predictions
        assert fake_supabase.insert_calls == [
            ("batch_uploads", 1),
            ("batch_predictions", len(mixed_df)),
        ]

        # Download endpoint preserved
        dl_res = c1.post(
            "/api/predict/csv/download",
            files={"file": ("sample_transactions.csv", csv_bytes, "text/csv")},
        )
        assert dl_res.status_code == 200
        parsed_dl = pd.read_csv(io.StringIO(dl_res.text))
        assert len(parsed_dl) == len(mixed_df)

    # Simulate complete backend restart with a brand new FastAPI app instance
    app2 = create_app(custom_settings=app_settings, supabase_client=fake_supabase)
    with TestClient(app2) as c2:
        summary = c2.get("/api/analytics/summary").json()
        assert summary["total_transactions"] == len(mixed_df)
        assert summary["fraudulent_transactions"] == body["fraud_count"]
        assert summary["legitimate_transactions"] == body["legitimate_count"]
        assert summary["total_batch_uploads"] == 1

        batches_res = c2.get("/api/batches?page=1&page_size=10")
        assert batches_res.status_code == 200
        assert batches_res.json()["total"] == 1
        assert batches_res.json()["items"][0]["id"] == batch_id

        detail_res = c2.get(f"/api/batches/{batch_id}?page=1&page_size=5")
        assert detail_res.status_code == 200
        detail_body = detail_res.json()
        assert detail_body["total"] == len(mixed_df)
        assert detail_body["total_pages"] == 2
        assert len(detail_body["predictions"]) == 5
        assert detail_body["predictions"][0]["transaction_number"] == 1


def test_history_pagination_date_filtering_and_not_found(
    client: TestClient,
    fake_supabase: FakeSupabaseClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    legit_row, fraud_row, _ = sample_rows
    assert client.post("/api/predict", json={"features": legit_row}).status_code == 200
    assert client.post("/api/predict", json={"features": fraud_row}).status_code == 200

    # Backdate first record to verify date filtering
    old_ts = (datetime.now(UTC) - timedelta(days=5)).isoformat()
    fake_supabase.tables["predictions"][0]["created_at"] = old_ts

    recent_only = client.get(
        f"/api/history?start_date={(datetime.now(UTC) - timedelta(days=1)).date().isoformat()}T00:00:00Z"
    )
    assert recent_only.status_code == 200
    assert recent_only.json()["total"] == 1
    assert recent_only.json()["items"][0]["result"] == "Fraudulent"

    # Invalid date range -> 422
    assert (
        client.get(
            "/api/history?start_date=2026-12-20T00:00:00Z&end_date=2026-12-10T00:00:00Z"
        ).status_code
        == 422
    )

    # Non-existent UUID -> 404, invalid UUID -> 422
    assert (
        client.get("/api/history/00000000-0000-0000-0000-000000000000").status_code
        == 404
    )
    assert client.get("/api/history/not-a-uuid").status_code == 422
    assert (
        client.get("/api/batches/00000000-0000-0000-0000-000000000000").status_code
        == 404
    )


def test_database_error_handling_never_fakes_persistence(
    fake_supabase: FakeSupabaseClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    legit_row, _, mixed_df = sample_rows
    csv_buf = io.StringIO()
    mixed_df.to_csv(csv_buf, index=False)
    csv_bytes = csv_buf.getvalue().encode("utf-8")

    settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )

    # 1) Simulate partial failure: batch_uploads works, batch_predictions fails -> rollback!
    fake_supabase.fail_on_tables = {"batch_predictions"}
    app = create_app(custom_settings=settings, supabase_client=fake_supabase)
    with TestClient(app) as c:
        csv_res = c.post(
            "/api/predict/csv",
            files={"file": ("rollback_test.csv", csv_bytes, "text/csv")},
        )
        assert csv_res.status_code == 200
        assert csv_res.headers["x-sentinelai-persisted"] == "false"
        csv_body = csv_res.json()
        assert csv_body["persisted"] is False
        assert csv_body["persistence_error"] is not None
        # Compensating rollback deleted the partial parent row
        assert fake_supabase.tables["batch_uploads"] == []

        # 2) Simulate complete Supabase outage
        fake_supabase.fail_all = True
        single_res = c.post("/api/predict", json={"features": legit_row})
        assert single_res.status_code == 200
        assert single_res.headers["x-sentinelai-persisted"] == "false"
        single_body = single_res.json()
        assert single_body["persisted"] is False
        assert "failed" in (single_body["persistence_error"] or "").lower()

        # History and analytics report 503 when DB is unavailable
        assert c.get("/api/analytics/summary").status_code == 503
        assert c.get("/api/history").status_code == 503
        assert c.get("/api/batches").status_code == 503

        health = c.get("/api/health").json()
        assert health["model_loaded"] is True
        assert health["database_connected"] is False
        assert health["status"] == "degraded"


def test_unconfigured_supabase_gracefully_reports_unpersisted() -> None:
    unconfigured = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="",
        supabase_service_role_key="",  # type: ignore[arg-type]
    )
    app = create_app(custom_settings=unconfigured)
    with TestClient(app) as c:
        health = c.get("/api/health").json()
        assert health["model_loaded"] is True
        assert health["database_configured"] is False
        assert health["database_connected"] is False
        assert health["database_status"] == "unconfigured"
        assert c.get("/api/analytics/summary").status_code == 503
        assert c.get("/api/history").status_code == 503


def test_rejects_anon_or_publishable_supabase_keys_without_leaking_secret() -> None:
    def _make_jwt(role: str) -> str:
        header = base64.urlsafe_b64encode(b'{"alg":"HS256","typ":"JWT"}').decode().rstrip("=")
        payload = (
            base64.urlsafe_b64encode(json.dumps({"role": role, "iss": "supabase"}).encode())
            .decode()
            .rstrip("=")
        )
        return f"{header}.{payload}.signature_marker_secret"

    anon_jwt = _make_jwt("anon")
    anon_settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key=anon_jwt,  # type: ignore[arg-type]
    )
    app_anon = create_app(custom_settings=anon_settings)
    with TestClient(app_anon) as c_anon:
        h = c_anon.get("/api/health").json()
        assert h["database_connected"] is False
        assert h["database_status"] == "unavailable"
        assert "anon" in (h["database_error"] or "")
        assert "service_role" in (h["database_error"] or "")
        assert "signature_marker_secret" not in json.dumps(h)

    pub_settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="sb_publishable_fake_client_token",  # type: ignore[arg-type]
    )
    app_pub = create_app(custom_settings=pub_settings)
    with TestClient(app_pub) as c_pub:
        h_pub = c_pub.get("/api/health").json()
        assert h_pub["database_status"] == "unavailable"
        assert "publishable" in (h_pub["database_error"] or "")
        assert "sb_publishable_fake_client_token" not in json.dumps(h_pub)


def test_42501_api_error_formats_clear_diagnostic(
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    class DeniedQuery:
        def select(self, *args: Any, **kwargs: Any) -> "DeniedQuery":
            return self

        def execute(self) -> Any:
            raise APIError({"message": "Unauthorized", "code": "42501"})

    class DeniedClient:
        def table(self, _name: str) -> DeniedQuery:
            return DeniedQuery()

    settings = Settings(
        environment="test",
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )
    app = create_app(custom_settings=settings, supabase_client=DeniedClient())
    with TestClient(app) as c:
        h = c.get("/api/health").json()
        assert h["database_connected"] is False
        assert h["database_status"] == "unavailable"
        assert "42501" in (h["database_error"] or "")
        assert "service_role" in (h["database_error"] or "")


def test_single_prediction_validation_errors(
    client: TestClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    legit_row, _, _ = sample_rows

    missing = dict(legit_row)
    del missing["V28"]
    assert client.post("/api/predict", json={"features": missing}).status_code == 422

    extra = dict(legit_row)
    extra["UnexpectedFeature"] = 1.0
    assert client.post("/api/predict", json={"features": extra}).status_code == 422

    assert (
        client.post(
            "/api/predict", json={"features": legit_row, "extra_field": 123}
        ).status_code
        == 422
    )

    bad_bool = dict(legit_row)
    bad_bool["Amount"] = True  # type: ignore[assignment]
    assert client.post("/api/predict", json={"features": bad_bool}).status_code == 422

    bad_str = dict(legit_row)
    bad_str["Time"] = "not-a-number"  # type: ignore[assignment]
    assert client.post("/api/predict", json={"features": bad_str}).status_code == 422


def test_configurable_decision_threshold(
    fake_supabase: FakeSupabaseClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    _, fraud_row, _ = sample_rows

    custom_settings = Settings(
        environment="test",
        prediction_threshold=0.999999,
        elevated_risk_threshold=0.2,
        rate_limit_enabled=False,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )
    app = create_app(custom_settings=custom_settings, supabase_client=fake_supabase)
    with TestClient(app) as custom_client:
        res = custom_client.post("/api/predict", json={"features": fraud_row})
        assert res.status_code == 200
        data = res.json()
        assert data["threshold"] == 0.999999
        if data["fraud_probability"] < 0.999999:
            assert data["prediction"] == 0
            assert data["prediction_label"] == "Legitimate"
            assert data["risk_level"] == "Elevated Risk"


def test_batch_prediction_endpoint(
    client: TestClient,
    fake_supabase: FakeSupabaseClient,
    direct_model,
    expected_columns: list[str],
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    legit_row, fraud_row, _ = sample_rows
    ref_probs = direct_model.predict_proba(
        pd.DataFrame([legit_row, fraud_row], columns=expected_columns)
    )[:, 1]

    res = client.post(
        "/api/predict/batch",
        json={"transactions": [legit_row, fraud_row]},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["persisted"] is True
    assert data["total_transactions"] == 2
    assert data["fraud_count"] == 1
    assert data["legitimate_count"] == 1
    assert data["predictions"][0]["fraud_probability"] == pytest.approx(float(ref_probs[0]), abs=1e-5)
    assert data["predictions"][1]["fraud_probability"] == pytest.approx(float(ref_probs[1]), abs=1e-5)
    assert len(fake_supabase.tables["predictions"]) == 2
    assert fake_supabase.tables["predictions"][0]["source"] == "batch"


def test_csv_validation_rejects_malformed_uploads(
    client: TestClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    _, _, mixed_df = sample_rows

    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("bad.txt", b"Time,Amount\n1,2", "text/plain")},
        ).status_code
        == 400
    )

    missing_buf = io.StringIO()
    mixed_df.drop(columns=["Amount"]).to_csv(missing_buf, index=False)
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("missing.csv", missing_buf.getvalue().encode(), "text/csv")},
        ).status_code
        == 400
    )

    extra_df = mixed_df.copy()
    extra_df["Class"] = 0
    extra_buf = io.StringIO()
    extra_df.to_csv(extra_buf, index=False)
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("extra.csv", extra_buf.getvalue().encode(), "text/csv")},
        ).status_code
        == 400
    )

    nan_df = mixed_df.copy()
    nan_df.loc[0, "V1"] = np.nan
    nan_buf = io.StringIO()
    nan_df.to_csv(nan_buf, index=False)
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("nan.csv", nan_buf.getvalue().encode(), "text/csv")},
        ).status_code
        == 400
    )

    dup_csv = "Time," + ",".join(mixed_df.columns[:29]) + "\n" + ",".join(["0.0"] * 30) + "\n"
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("dup.csv", dup_csv.encode(), "text/csv")},
        ).status_code
        == 400
    )

    bool_df = mixed_df.copy().astype(object)
    bool_df.loc[0, "V2"] = "true"
    bool_buf = io.StringIO()
    bool_df.to_csv(bool_buf, index=False)
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("bool.csv", bool_buf.getvalue().encode(), "text/csv")},
        ).status_code
        == 400
    )

    header_only = ",".join(mixed_df.columns) + "\n"
    assert (
        client.post(
            "/api/predict/csv",
            files={"file": ("empty_rows.csv", header_only.encode(), "text/csv")},
        ).status_code
        == 400
    )


def test_csv_size_limit_and_security_controls(
    fake_supabase: FakeSupabaseClient,
    sample_rows: tuple[dict[str, float], dict[str, float], pd.DataFrame],
) -> None:
    _, _, mixed_df = sample_rows
    csv_buf = io.StringIO()
    pd.concat([mixed_df] * 2500, ignore_index=True).to_csv(csv_buf, index=False)
    large_bytes = csv_buf.getvalue().encode("utf-8")
    assert len(large_bytes) > 1024 * 1024

    strict_settings = Settings(
        environment="test",
        max_csv_upload_mb=1,
        rate_limit_enabled=True,
        rate_limit_requests=4,
        rate_limit_window_seconds=60,
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )
    app = create_app(custom_settings=strict_settings, supabase_client=fake_supabase)
    with TestClient(app) as strict_client:
        assert strict_client.get("/models/xgboost_tuned.joblib").status_code == 404
        assert strict_client.get("/models/feature_columns.json").status_code == 404

        res_413 = strict_client.post(
            "/api/predict/csv",
            files={"file": ("too_big.csv", large_bytes, "text/csv")},
        )
        assert res_413.status_code == 413

        assert strict_client.get("/api/health").status_code == 200
        assert strict_client.get("/api/analytics/summary").status_code == 200

        res_429 = strict_client.get("/api/analytics/summary")
        assert res_429.status_code == 429
        assert "Retry-After" in res_429.headers


def test_production_and_local_cors_configuration(
    fake_supabase: FakeSupabaseClient,
) -> None:
    cors_settings = Settings(
        environment="production",
        rate_limit_enabled=True,
        rate_limit_requests=1,
        rate_limit_window_seconds=60,
        cors_origins=(
            "https://sentinelaix.vercel.app/, "
            "https://cardfraudai.vercel.app/, "
            "http://localhost:5173, "
            "http://127.0.0.1:5173, *"
        ),
        supabase_url="https://example-project.supabase.co",
        supabase_service_role_key="test-service-role-secret-key",
    )
    assert cors_settings.cors_origins_list == [
        "https://sentinelaix.vercel.app",
        "https://cardfraudai.vercel.app",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    app = create_app(custom_settings=cors_settings, supabase_client=fake_supabase)
    with TestClient(app) as c:
        allowed_origins = [
            "https://sentinelaix.vercel.app",
            "https://cardfraudai.vercel.app",
            "https://sentinelaix-git-main-preview.vercel.app",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
        for origin in allowed_origins:
            preflight = c.options(
                "/api/predict",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Content-Type, Authorization",
                },
            )
            assert preflight.status_code == 200
            assert preflight.headers.get("access-control-allow-origin") == origin
            assert preflight.headers.get("access-control-allow-credentials") == "true"
            allow_methods = preflight.headers.get("access-control-allow-methods", "")
            for method in ("GET", "POST", "PUT", "DELETE", "OPTIONS"):
                assert method in allow_methods
            allow_headers = preflight.headers.get("access-control-allow-headers", "").lower()
            assert "content-type" in allow_headers
            assert "authorization" in allow_headers

        # Untrusted origins (including unrelated *.vercel.app) must be rejected
        for blocked_origin in ("https://untrusted.example.com", "https://evil.vercel.app"):
            blocked = c.options(
                "/api/predict",
                headers={
                    "Origin": blocked_origin,
                    "Access-Control-Request-Method": "POST",
                },
            )
            assert "access-control-allow-origin" not in blocked.headers

        # Verify outermost CORSMiddleware still adds CORS headers on 429 rate-limit responses
        first = c.get(
            "/api/analytics/summary",
            headers={"Origin": "https://sentinelaix.vercel.app"},
        )
        assert first.status_code == 200
        assert (
            first.headers.get("access-control-allow-origin")
            == "https://sentinelaix.vercel.app"
        )

        rate_limited = c.get(
            "/api/analytics/summary",
            headers={"Origin": "https://sentinelaix.vercel.app"},
        )
        assert rate_limited.status_code == 429
        assert (
            rate_limited.headers.get("access-control-allow-origin")
            == "https://sentinelaix.vercel.app"
        )
        assert rate_limited.headers.get("access-control-allow-credentials") == "true"
