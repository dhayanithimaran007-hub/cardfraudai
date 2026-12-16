-- SentinelAI Supabase PostgreSQL Schema
-- Execute this script in the Supabase SQL Editor (Dashboard -> SQL Editor -> New query).
-- Note: Raw transaction feature vectors (Time, V1..V28, Amount) and cardholder PII
-- are intentionally excluded from persistence.

create extension if not exists pgcrypto;

-- 1. Individual & JSON-Batch Predictions
create table if not exists public.predictions (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    prediction integer not null check (prediction in (0, 1)),
    result text not null check (result in ('Legitimate', 'Fraudulent')),
    fraud_probability double precision not null check (fraud_probability >= 0.0 and fraud_probability <= 1.0),
    risk_level text not null check (risk_level in ('Low Risk', 'Elevated Risk', 'High Risk')),
    threshold double precision not null check (threshold > 0.0 and threshold < 1.0),
    model_version text not null check (char_length(model_version) > 0),
    processing_time_ms double precision not null check (processing_time_ms >= 0.0),
    source text not null check (source in ('single', 'batch'))
);

create index if not exists idx_predictions_created_at
    on public.predictions (created_at desc);

create index if not exists idx_predictions_source_created_at
    on public.predictions (source, created_at desc);

create index if not exists idx_predictions_risk_level
    on public.predictions (risk_level);

create index if not exists idx_predictions_prediction
    on public.predictions (prediction);

-- 2. CSV Batch Upload Summaries
create table if not exists public.batch_uploads (
    id uuid primary key default gen_random_uuid(),
    filename text not null check (char_length(filename) > 0),
    uploaded_at timestamptz not null default now(),
    total_transactions integer not null check (total_transactions >= 0),
    fraud_detected integer not null check (fraud_detected >= 0),
    legitimate integer not null check (legitimate >= 0),
    fraud_rate double precision not null check (fraud_rate >= 0.0 and fraud_rate <= 100.0),
    processing_time_ms double precision not null check (processing_time_ms >= 0.0),
    constraint chk_batch_uploads_counts check (fraud_detected + legitimate = total_transactions)
);

create index if not exists idx_batch_uploads_uploaded_at
    on public.batch_uploads (uploaded_at desc);

-- 3. Per-Transaction CSV Prediction Results
create table if not exists public.batch_predictions (
    id uuid primary key default gen_random_uuid(),
    batch_id uuid not null references public.batch_uploads (id) on delete cascade,
    transaction_number integer not null check (transaction_number >= 1),
    prediction integer not null check (prediction in (0, 1)),
    result text not null check (result in ('Legitimate', 'Fraudulent')),
    fraud_probability double precision not null check (fraud_probability >= 0.0 and fraud_probability <= 1.0),
    risk_level text not null check (risk_level in ('Low Risk', 'Elevated Risk', 'High Risk')),
    constraint uq_batch_predictions_batch_tx unique (batch_id, transaction_number)
);

create index if not exists idx_batch_predictions_batch_tx
    on public.batch_predictions (batch_id, transaction_number asc);

create index if not exists idx_batch_predictions_batch_pred
    on public.batch_predictions (batch_id, prediction);

create index if not exists idx_batch_predictions_risk_level
    on public.batch_predictions (risk_level);

-- 4. Row Level Security (RLS) & Access Policies
-- All reads and writes for the local application route through FastAPI using
-- SUPABASE_SERVICE_ROLE_KEY. Anonymous and public client access is strictly denied.
alter table public.predictions enable row level security;
alter table public.batch_uploads enable row level security;
alter table public.batch_predictions enable row level security;

revoke all on table public.predictions from anon, authenticated;
revoke all on table public.batch_uploads from anon, authenticated;
revoke all on table public.batch_predictions from anon, authenticated;

grant usage on schema public to service_role;
grant all privileges on table public.predictions, public.batch_uploads, public.batch_predictions to service_role;

drop policy if exists "service_role_full_access_predictions" on public.predictions;
create policy "service_role_full_access_predictions"
    on public.predictions
    for all
    to service_role
    using (true)
    with check (true);

drop policy if exists "service_role_full_access_batch_uploads" on public.batch_uploads;
create policy "service_role_full_access_batch_uploads"
    on public.batch_uploads
    for all
    to service_role
    using (true)
    with check (true);

drop policy if exists "service_role_full_access_batch_predictions" on public.batch_predictions;
create policy "service_role_full_access_batch_predictions"
    on public.batch_predictions
    for all
    to service_role
    using (true)
    with check (true);

-- Before multi-tenant public deployment:
-- 1. Add `user_id uuid references auth.users(id)` to `predictions` and `batch_uploads`.
-- 2. Validate Supabase JWTs in FastAPI and scope RLS policies to `auth.uid() = user_id`.
