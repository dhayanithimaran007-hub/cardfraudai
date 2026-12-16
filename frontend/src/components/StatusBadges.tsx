import {
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { PredictionLabel, RiskLevel } from "../types/api";

export function ClassificationBadge({ label }: { label: PredictionLabel }) {
  const isFraud = label === "Fraudulent";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-wide ${
        isFraud
          ? "border-red-500/30 bg-red-500/10 text-red-300"
          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
      }`}
    >
      {isFraud ? (
        <ShieldAlert className="h-3 w-3 text-red-400" />
      ) : (
        <ShieldCheck className="h-3 w-3 text-emerald-400" />
      )}
      {label}
    </span>
  );
}

export function RiskLevelBadge({ level }: { level: RiskLevel }) {
  const styles =
    level === "High Risk"
      ? "border-red-500/30 bg-red-500/10 text-red-300"
      : level === "Elevated Risk"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";

  const Icon =
    level === "High Risk"
      ? ShieldAlert
      : level === "Elevated Risk"
        ? AlertTriangle
        : CheckCircle2;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${styles}`}
    >
      <Icon className="h-3 w-3" />
      {level}
    </span>
  );
}

export function ConnectionStatusBadge({
  connected,
  checking,
  modelLoaded,
  latencyMs,
}: {
  connected: boolean;
  checking: boolean;
  modelLoaded: boolean;
  latencyMs: number | null;
}) {
  if (checking && !connected) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#15171C] px-3 py-1 text-[11px] font-medium text-[#9096A2]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
        Syncing...
      </span>
    );
  }

  if (!connected) {
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[11px] font-medium text-red-300">
        <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
        Backend Offline
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#15171C] px-3 py-1 text-[11px] font-medium text-[#E4E7EC]">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          modelLoaded ? "bg-emerald-400" : "bg-amber-400"
        }`}
      />
      <span>{modelLoaded ? "Model Online" : "API Degraded"}</span>
      {latencyMs !== null && (
        <span className="font-mono text-[10px] text-[#6E7585] tabular-nums">
          {latencyMs}ms
        </span>
      )}
    </span>
  );
}
