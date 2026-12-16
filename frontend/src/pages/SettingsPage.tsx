import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { API_BASE_URL, fetchFeatures } from "../services/api";
import type { FeatureDescriptor, HealthResponse } from "../types/api";
import { formatTimestamp } from "../utils/formatters";

interface SettingsPageProps {
  health: HealthResponse | null;
  connected: boolean;
  checkingHealth: boolean;
  healthError: string | null;
  latencyMs: number | null;
  onRefreshAll: () => void;
}

export function SettingsPage({
  health,
  connected,
  checkingHealth,
  healthError,
  latencyMs,
  onRefreshAll,
}: SettingsPageProps) {
  const dbConnected = Boolean(
    health?.database_connected || health?.database_status === "connected"
  );
  const [features, setFeatures] = useState<FeatureDescriptor[]>([]);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchFeatures(controller.signal)
      .then((res) => {
        setFeatures(res.details);
        setSchemaError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSchemaError(
          err instanceof Error ? err.message : "Unable to load feature schema."
        );
      });
    return () => controller.abort();
  }, [connected]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[#F4F5F7]">
            System Settings &amp; Model Schema
          </h1>
          <p className="text-xs text-[#6E7585]">
            Live configuration telemetry reported by the SentinelAI FastAPI backend.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefreshAll}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#15171C] px-3.5 py-2 text-xs font-medium text-[#E4E7EC] transition hover:border-cyan-500/40 hover:text-white"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${checkingHealth ? "animate-spin text-cyan-400" : ""}`}
          />
          Test Connection
        </button>
      </div>

      {/* Backend & Threshold Policy Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
            <Server className="h-4 w-4 text-cyan-400" />
            Backend API Connectivity
          </div>

          <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.05] bg-[#0D0F12] px-4 text-xs">
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Configured API URL (VITE_API_URL)</dt>
              <dd className="font-mono text-[#E4E7EC] truncate">{API_BASE_URL}</dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Connection State</dt>
              <dd
                className={`font-medium ${
                  connected ? "text-emerald-400" : "text-red-400"
                }`}
              >
                {connected ? "Connected" : "Offline"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Round-Trip Latency</dt>
              <dd className="font-mono text-[#C8CDD8] tabular-nums">
                {latencyMs !== null ? `${latencyMs} ms` : "—"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Service Version</dt>
              <dd className="font-mono text-[#C8CDD8]">
                {health ? `${health.service} v${health.version}` : "—"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Server Uptime</dt>
              <dd className="font-mono text-[#C8CDD8] tabular-nums">
                {health ? `${health.uptime_seconds.toFixed(1)} s` : "—"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Supabase PostgreSQL</dt>
              <dd
                className={`font-medium ${
                  dbConnected
                    ? "text-emerald-400"
                    : health?.database_status === "unconfigured"
                      ? "text-amber-300"
                      : checkingHealth && !connected
                        ? "text-[#9096A2]"
                        : "text-red-400"
                }`}
              >
                {health
                  ? dbConnected
                    ? "Connected"
                    : health.database_status === "unconfigured"
                      ? "Not Configured"
                      : "Unavailable"
                  : checkingHealth
                    ? "Checking..."
                    : "Unreachable"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Database Response Time</dt>
              <dd className="font-mono text-[#C8CDD8] tabular-nums">
                {health?.database_latency_ms !== null &&
                health?.database_latency_ms !== undefined
                  ? `${health.database_latency_ms.toFixed(1)} ms`
                  : "—"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Last Successful Connection</dt>
              <dd className="font-mono text-[#C8CDD8] tabular-nums">
                {health?.database_last_connected_at
                  ? formatTimestamp(health.database_last_connected_at)
                  : "Never"}
              </dd>
            </div>
          </dl>
          {(health?.database_error || (!connected && healthError)) && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-2.5 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400 mt-0.5" />
              <span>{health?.database_error || healthError}</span>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
            <Cpu className="h-4 w-4 text-cyan-400" />
            Model &amp; Decision Threshold Policy
          </div>

          <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.05] bg-[#0D0F12] px-4 text-xs">
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Model Artifact Status</dt>
              <dd className="inline-flex items-center gap-1.5 font-medium text-[#E4E7EC]">
                <CheckCircle2
                  className={`h-3.5 w-3.5 ${
                    health?.model_loaded ? "text-emerald-400" : "text-[#5A606D]"
                  }`}
                />
                {health?.model_loaded ? "Loaded at Startup" : "Unavailable"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Classifier Class</dt>
              <dd className="font-mono text-[#E4E7EC]">
                {health?.model_type || "XGBClassifier"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Decision Threshold (Fraudulent)</dt>
              <dd className="font-mono text-cyan-300 tabular-nums">
                {health
                  ? `${health.decision_threshold.toFixed(2)} (${(health.decision_threshold * 100).toFixed(0)}%)`
                  : "0.50 (50%)"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Elevated Risk Threshold</dt>
              <dd className="font-mono text-amber-300 tabular-nums">
                {health
                  ? `${health.elevated_risk_threshold.toFixed(2)} (${(health.elevated_risk_threshold * 100).toFixed(0)}%)`
                  : "0.20 (20%)"}
              </dd>
            </div>
            <div className="flex justify-between py-3 gap-3">
              <dt className="text-[#6E7585]">Expected Feature Count</dt>
              <dd className="font-mono text-[#C8CDD8] tabular-nums">
                {health?.feature_count ?? 30}
              </dd>
            </div>
          </dl>

          <p className="text-[11px] text-[#6E7585]">
            Thresholds are configured server-side via{" "}
            <code>PREDICTION_THRESHOLD</code> and{" "}
            <code>ELEVATED_RISK_THRESHOLD</code> in <code>.env</code> so all API
            clients share a consistent classification policy.
          </p>
        </div>
      </section>

      {/* Evaluated Model Benchmark + Feature Schema */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Verified Test Performance
          </div>
          <p className="text-[11px] text-[#6E7585]">
            Evaluated offline on <code>data/processed/X_test.csv</code>
          </p>

          <div className="space-y-2 pt-1 text-xs">
            {[
              {
                label: "Precision",
                val: health
                  ? `${(health.model_metrics.precision * 100).toFixed(2)}%`
                  : "92.59%",
              },
              {
                label: "Recall",
                val: health
                  ? `${(health.model_metrics.recall * 100).toFixed(2)}%`
                  : "78.95%",
              },
              {
                label: "F1-Score",
                val: health
                  ? `${(health.model_metrics.f1_score * 100).toFixed(2)}%`
                  : "85.23%",
              },
              {
                label: "Accuracy",
                val: health
                  ? `${(health.model_metrics.accuracy * 100).toFixed(2)}%`
                  : "99.95%",
              },
              {
                label: "Average Precision (PR-AUC)",
                val: health
                  ? `${(health.model_metrics.average_precision * 100).toFixed(2)}%`
                  : "82.18%",
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between rounded-xl border border-white/[0.05] bg-[#0D0F12] px-3.5 py-2.5"
              >
                <span className="text-[#9096A2]">{row.label}</span>
                <span className="font-mono font-semibold text-[#F4F5F7] tabular-nums">
                  {row.val}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
              <Database className="h-4 w-4 text-cyan-400" />
              Ordered Model Input Schema
            </div>
            <span className="font-mono text-[11px] text-[#6E7585]">
              {features.length || 30} columns
            </span>
          </div>

          {schemaError ? (
            <div className="rounded-xl border border-red-500/25 bg-red-500/[0.07] p-4 text-xs text-red-200">
              {schemaError}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
              {features.map((feat) => (
                <div
                  key={feat.name}
                  className="rounded-xl border border-white/[0.05] bg-[#0D0F12] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-xs text-[#E4E7EC]">
                    {feat.name}
                  </span>
                  <span className="font-mono text-[10px] text-[#5A606D] tabular-nums">
                    #{feat.index + 1}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}
