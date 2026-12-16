# SENTINELAI — Intelligent Fraud Detection & Transaction Security

SentinelAI is a full-stack credit card fraud detection web application powered by a pre-trained **XGBoost (`XGBClassifier`)** machine learning model (`models/xgboost_tuned.joblib`), a modular **FastAPI** inference backend, **Supabase PostgreSQL** persistent storage, and a **React + TypeScript + Tailwind CSS** enterprise frontend.

---

## Model & Feature Overview

- **Model Artifact:** `models/xgboost_tuned.joblib` (`xgboost==3.0.4`, loaded once at backend startup via `joblib.load`)
- **Feature Schema:** `models/feature_columns.json` (30 ordered processed features: `Time`, `V1`–`V28`, `Amount`)
- **Inference Method:** Uses the trained model's `predict_proba()` method directly with configurable decision threshold (default `0.50`) and elevated risk threshold (`0.20`).
- **Verified Offline Test Performance (`data/processed/X_test.csv`):**
  - Precision: **92.59%**
  - Recall: **78.95%**
  - F1-Score: **85.23%**
  - Accuracy: **99.95%**
  - Average Precision (PR-AUC): **82.18%**

---

## Project Structure

```text
SentinelAI/
├── backend/
│   ├── requirements.txt             # Backend Python dependencies (incl. fastapi, supabase, xgboost)
│   └── app/
│       ├── main.py                  # FastAPI app factory, lifespan startup, CORS, rate limit
│       ├── core/
│       │   ├── config.py            # Environment-driven settings (thresholds, Supabase, CORS)
│       │   ├── logging_config.py    # Structured JSON logging
│       │   └── rate_limit.py        # Sliding-window rate limiter middleware
│       ├── api/routes/
│       │   ├── health.py            # GET /api/health, GET /api/features
│       │   ├── prediction.py        # POST /api/predict, /batch, /csv, /csv/download
│       │   ├── analytics.py         # GET /api/analytics/summary (Supabase-backed)
│       │   └── history.py           # GET /api/history, /history/{id}, /batches, /batches/{id}
│       ├── services/
│       │   ├── model_service.py     # Joblib model + feature_columns.json loader & predict_proba()
│       │   ├── database_service.py  # Supabase client, bulk inserts, queries, error handling
│       │   └── prediction_service.py# Scoring, risk classification, Supabase persistence, CSV export
│       ├── schemas/prediction.py    # Strict Pydantic v2 validation schemas
│       └── utils/validators.py      # Feature order, numeric finiteness, and CSV validation
├── frontend/                        # React + Vite + TypeScript + Tailwind CSS + Recharts
├── models/
│   ├── xgboost_tuned.joblib
│   └── feature_columns.json
├── supabase/
│   └── migrations/
│       └── 001_init_sentinelai_tables.sql  # Tables, indexes, cascade FK, RLS policies
├── tests/test_backend_api.py        # Automated FastAPI + XGBoost + Supabase verification suite
├── .env.example
└── .gitignore
```

---

## Supabase Database Setup

### 1. Create the Database Tables & RLS Policies

1. Open your Supabase project dashboard and navigate to **SQL Editor -> New query**.
2. Copy and execute the full contents of `supabase/migrations/001_init_sentinelai_tables.sql`.
3. Verify in **Database -> Tables** that all three tables exist with Row Level Security (RLS) enabled:
   - `public.predictions`
   - `public.batch_uploads`
   - `public.batch_predictions` (foreign key `batch_id -> batch_uploads(id)` with `ON DELETE CASCADE`)

### 2. Configure Backend Environment Credentials

Copy `.env.example` to `.env` (in `F:\SentinelAI\.env` or `F:\SentinelAI\backend\.env`) and fill in your Supabase project credentials from **Project Settings -> API**:

```powershell
Copy-Item .env.example .env
```

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-secret-key
```

> **Security Warning:** Never place `SUPABASE_SERVICE_ROLE_KEY` in `frontend/.env` or any `VITE_*` variable. All database reads and writes route exclusively through FastAPI.

---

## Running Locally (Windows PowerShell)

### 1. Install Dependencies

```powershell
# Backend
F:\SentinelAI\backend\.venv\Scripts\python.exe -m pip install -r F:\SentinelAI\backend\requirements.txt

# Frontend
Set-Location F:\SentinelAI\frontend
npm install
Set-Location F:\SentinelAI
```

### 2. Start the FastAPI Backend

```powershell
Set-Location F:\SentinelAI
F:\SentinelAI\backend\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir backend/app
```

(Alternatively, from `F:\SentinelAI\backend`: `F:\SentinelAI\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir app`.)

### 3. Start the React Frontend

```powershell
Set-Location F:\SentinelAI\frontend
npm run dev
```

Open `http://localhost:5173`.

---

## Running Tests & Production Build

```powershell
# Backend linting & test suite
F:\SentinelAI\backend\.venv\Scripts\ruff.exe check backend tests/test_backend_api.py
F:\SentinelAI\backend\.venv\Scripts\python.exe -m pytest -v tests/test_backend_api.py

# Frontend typecheck & production build
Set-Location F:\SentinelAI\frontend
npm run typecheck
npm run build
```

---

## API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Backend health, model load status, Supabase connectivity, thresholds |
| `GET` | `/api/features` | Exact ordered 30 feature names from `models/feature_columns.json` |
| `POST` | `/api/predict` | Score a single 30-feature transaction and save metadata to `predictions` |
| `POST` | `/api/predict/batch` | Score JSON transactions and bulk-insert metadata to `predictions` |
| `POST` | `/api/predict/csv` | Validate & score CSV; save `batch_uploads` summary + bulk `batch_predictions` |
| `POST` | `/api/predict/csv/download` | Validate & score CSV; return downloadable `text/csv` attachment |
| `GET` | `/api/analytics/summary` | Persistent totals, fraud rate, and recent activity from Supabase |
| `GET` | `/api/history` | Paginated `predictions` records with date, source, and risk filters |
| `GET` | `/api/history/{prediction_id}` | Retrieve a single saved prediction record by UUID |
| `GET` | `/api/batches` | Paginated `batch_uploads` records with date filters |
| `GET` | `/api/batches/{batch_id}` | Batch upload summary and paginated `batch_predictions` rows |

---

## Security & Public Deployment Guidance

- **Credential Isolation:** Supabase service role keys are read strictly in FastAPI (`backend/app/core/config.py`) via `SecretStr` (`repr=False`) and are excluded from logs, API responses, and frontend bundles.
- **Row Level Security & Auth Roadmap:** RLS is enabled on all three tables with `anon` and `authenticated` privileges revoked so anonymous clients cannot read or write directly. Before deploying to a public multi-user environment:
  1. Add `user_id uuid references auth.users(id)` columns to `predictions` and `batch_uploads`.
  2. Enforce JWT/OAuth2 user authentication in FastAPI middleware on all prediction, history, batch, and analytics endpoints.
  3. Scope Supabase RLS policies to `auth.uid() = user_id` and add per-user rate limiting backed by Redis or an API gateway.
  4. Set `ENVIRONMENT=production` (disables `/docs` and `/redoc`) and restrict `CORS_ORIGINS` to your production frontend origin(s).
