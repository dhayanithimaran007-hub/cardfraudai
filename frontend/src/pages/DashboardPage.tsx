import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Database,
  FileSpreadsheet,
  History,
  Percent,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AppPage } from "../components/AppShell";
import { RiskLevelBadge } from "../components/StatusBadges";
import type { AnalyticsSummaryResponse, HealthResponse } from "../types/api";
import {
  formatPercentValue,
  formatProbabilityPercent,
  formatTimestamp,
} from "../utils/formatters";

interface DashboardPageProps {
  health: HealthResponse | null;
  analytics: AnalyticsSummaryResponse | null;
  analyticsError: string | null;
  connected: boolean;
  checkingHealth: boolean;
  latencyMs: number | null;
  lastSyncAt: Date | null;
  loadingAnalytics: boolean;
  onNavigate: (page: AppPage) => void;
}

export function DashboardPage({
  health,
  analytics,
  analyticsError,
  connected,
  checkingHealth,
  latencyMs,
  lastSyncAt,
  loadingAnalytics,
  onNavigate,
}: DashboardPageProps) {
  const [activityMetric, setActivityMetric] = useState<"volume" | "risk">("volume");

  const dbConnected = Boolean(
    health?.database_connected ||
      health?.database_status === "connected" ||
      (analytics !== null && !analyticsError)
  );

  const total = analytics?.total_transactions ?? 0;
  const fraudCount = analytics?.fraudulent_transactions ?? 0;
  const legitCount = analytics?.legitimate_transactions ?? 0;
  const elevatedCount = analytics?.elevated_risk_transactions ?? 0;
  const lowRiskCount = Math.max(0, legitCount - elevatedCount);
  const fraudRate = analytics?.fraud_percentage ?? 0;

  const recentEvents = analytics?.recent_activity ?? [];

  // Chronological chart data computed strictly from real backend session activity
  const activitySeries = useMemo(() => {
    if (recentEvents.length === 0) return [];
    return [...recentEvents]
      .slice(0, 14)
      .reverse()
      .map((item, idx) => ({
        step: `#${idx + 1}`,
        transactions: item.transaction_count,
        fraudCount: item.fraud_count,
        peakProbPct: Number((item.max_fraud_probability * 100).toFixed(2)),
        avgProbPct: Number((item.avg_fraud_probability * 100).toFixed(2)),
        source: item.source.toUpperCase(),
      }));
  }, [recentEvents]);

  const latestEvent = recentEvents[0] ?? null;
  const previousEvent = recentEvents[1] ?? null;

  const riskBreakdownData = useMemo(() => {
    if (total === 0) return [];
    return [
      { name: "Legitimate (Low)", value: lowRiskCount, color: "#10B981" },
      { name: "Elevated Risk", value: elevatedCount, color: "#F59E0B" },
      { name: "Fraudulent", value: fraudCount, color: "#EF4444" },
    ].filter((item) => item.value > 0);
  }, [total, lowRiskCount, elevatedCount, fraudCount]);

  // Probability distribution across real session events (peak probabilities)
  const probabilityDistribution = useMemo(() => {
    if (recentEvents.length === 0) return [];
    const decThreshold = (health?.decision_threshold ?? 0.5) * 100;
    const elevThreshold = (health?.elevated_risk_threshold ?? 0.2) * 100;
    const buckets = [
      { tier: `0–${elevThreshold.toFixed(0)}%`, count: 0, color: "#10B981" },
      {
        tier: `${elevThreshold.toFixed(0)}–${decThreshold.toFixed(0)}%`,
        count: 0,
        color: "#F59E0B",
      },
      { tier: `${decThreshold.toFixed(0)}–100%`, count: 0, color: "#EF4444" },
    ];
    for (const ev of recentEvents) {
      const pct = ev.max_fraud_probability * 100;
      if (pct >= decThreshold) buckets[2].count += 1;
      else if (pct >= elevThreshold) buckets[1].count += 1;
      else buckets[0].count += 1;
    }
    return buckets;
  }, [recentEvents, health]);

  const metricCards = [
    {
      label: "Total Transactions Analyzed",
      value: total.toLocaleString(),
      subtext:
        analytics && (analytics.total_single_predictions > 0 || analytics.total_batch_uploads > 0)
          ? `${analytics.total_single_predictions} single · ${analytics.total_batch_uploads} CSV batch(es)`
          : "Persisted in Supabase",
      icon: Activity,
      dotColor: "bg-cyan-400",
      targetPage: "history" as AppPage,
    },
    {
      label: "Fraudulent Transactions",
      value: fraudCount.toLocaleString(),
      subtext: `Score ≥ ${health ? (health.decision_threshold * 100).toFixed(0) : "50"}% threshold`,
      icon: ShieldAlert,
      dotColor: "bg-red-400",
      targetPage: "history" as AppPage,
    },
    {
      label: "Legitimate Transactions",
      value: legitCount.toLocaleString(),
      subtext:
        elevatedCount > 0
          ? `${elevatedCount.toLocaleString()} in elevated risk band`
          : "Cleared below threshold",
      icon: ShieldCheck,
      dotColor: "bg-emerald-400",
      targetPage: "single" as AppPage,
    },
    {
      label: "Fraud Detection Rate",
      value: formatPercentValue(fraudRate, 2),
      subtext: total > 0 ? `${fraudCount} flagged of ${total}` : "Awaiting scoring",
      icon: Percent,
      dotColor: "bg-amber-400",
      targetPage: "bulk" as AppPage,
    },
  ];

  const syncLabel = lastSyncAt
    ? lastSyncAt.toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "Connecting";

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      {/* Database Persistence Warning if Supabase is unconfigured or unavailable */}
      {connected && analyticsError && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
            <div>
              <span className="font-semibold text-amber-300">
                Supabase Database Unavailable:
              </span>{" "}
              {analyticsError}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("settings")}
            className="rounded-lg border border-amber-400/30 bg-amber-500/15 px-3 py-1 font-medium text-amber-100 hover:bg-amber-500/25"
          >
            Check Settings
          </button>
        </div>
      )}

      {/* Hero Section (mirrors reference top balance & notification row) */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6E7585]">
            <span>Last sync · {syncLabel}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1.5 text-[#9096A2]">
              <Cpu className="h-3 w-3 text-cyan-400" />
              {health?.model_loaded
                ? `${health.model_type || "XGBClassifier"} Ready`
                : connected
                  ? "Model Unavailable"
                  : "Engine Offline"}
            </span>
          </div>

          <h1 className="mt-1.5 text-sm font-medium text-[#9096A2]">
            Fraud Intelligence Overview
          </h1>

          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <span className="font-digital text-4xl sm:text-5xl font-bold tracking-tight text-[#F4F5F7]">
              {loadingAnalytics && !analytics ? "0" : total.toLocaleString()}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#15171C] px-2.5 py-1 text-[11px] font-medium text-[#D1D5DF]">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
              Transactions Screened
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#6E7585] tabular-nums">
            <span>
              Legitimate:{" "}
              <strong className="text-[#D1D5DF] font-medium">
                {legitCount.toLocaleString()}
              </strong>
            </span>
            <span>·</span>
            <span>
              Fraudulent:{" "}
              <strong className="text-[#D1D5DF] font-medium">
                {fraudCount.toLocaleString()}
              </strong>
            </span>
            <span>·</span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  analyticsError
                    ? "text-amber-400"
                    : fraudCount > 0
                      ? "text-red-400"
                      : "text-emerald-400"
                }`}
              >
                {analyticsError
                  ? "Database offline"
                  : `${formatPercentValue(fraudRate, 2)} detection rate`}
              </span>
          </div>
        </div>

        {/* Right Hero Status / Alert Card */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate(fraudCount > 0 ? "history" : "single")}
            className="w-full sm:w-auto min-w-[260px] text-left rounded-2xl border border-white/[0.07] bg-[#15171C] px-4 py-3 transition hover:border-white/[0.14]"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-[#E4E7EC]">
                {fraudCount > 0 ? (
                  <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
                ) : (
                  <Database className="h-3.5 w-3.5 text-emerald-400" />
                )}
                {fraudCount > 0 ? "Fraud Alert Telemetry" : "Database Persistence"}
              </span>
              <span className="font-mono text-[10px] text-[#6E7585]">
                {latencyMs !== null ? `${latencyMs}ms` : "standby"}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-[#8A909E]">
              {!connected && checkingHealth
                ? "Synchronizing with backend & Supabase..."
                : analyticsError && !dbConnected
                  ? "Supabase unreachable — persistent history offline"
                  : fraudCount > 0
                    ? `${fraudCount.toLocaleString()} fraudulent transaction(s) flagged — view audit`
                    : dbConnected
                      ? "Supabase PostgreSQL connected · zero fraud flagged"
                      : "No fraudulent activity recorded yet"}
            </div>
          </button>
        </div>
      </section>

      {/* Row 1: Modular Metric Cards (8 cols) + Engine Action Card (4 cols) */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {metricCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="group rounded-2xl border border-white/[0.06] bg-[#15171C] p-4 sm:p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] transition hover:border-white/[0.12]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-[#0D0F12]">
                        <Icon className="h-3.5 w-3.5 text-[#D1D5DF]" />
                      </span>
                      <span className="truncate text-xs font-medium text-[#B8BECB]">
                        {card.label}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate(card.targetPage)}
                      aria-label={`Open ${card.label}`}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-[#6E7585] transition hover:bg-white/[0.05] hover:text-white"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-3 flex items-baseline gap-2.5">
                    <span className="font-digital text-2xl sm:text-3xl font-semibold text-[#F4F5F7]">
                      {loadingAnalytics && !analytics ? "—" : card.value}
                    </span>
                    <span className={`h-1.5 w-1.5 rounded-full ${card.dotColor}`} />
                  </div>

                  <div className="mt-1.5 text-[11px] text-[#6E7585]">
                    {card.subtext}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quick Action Pills Strip */}
          <div className="rounded-2xl border border-white/[0.06] bg-[#121418] p-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate("single")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1A1D24] px-3 py-1.5 text-xs font-medium text-[#E4E7EC] transition hover:border-cyan-500/40 hover:text-white"
              >
                <ScanLine className="h-3.5 w-3.5 text-cyan-400" />
                Single Transaction
              </button>
              <button
                type="button"
                onClick={() => onNavigate("bulk")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1A1D24] px-3 py-1.5 text-xs font-medium text-[#E4E7EC] transition hover:border-white/[0.18] hover:text-white"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#9096A2]" />
                Bulk CSV Upload
              </button>
              <button
                type="button"
                onClick={() => onNavigate("history")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.06] bg-[#15171C] px-3 py-1.5 text-xs font-medium text-[#9096A2] transition hover:border-white/[0.14] hover:text-white"
              >
                <History className="h-3.5 w-3.5" />
                History
              </button>
            </div>

            <span className="inline-flex items-center gap-1.5 px-2.5 text-[11px] text-[#6E7585]">
              <CheckCircle2
                className={`h-3 w-3 ${
                  dbConnected ? "text-emerald-400" : "text-[#5A606D]"
                }`}
              />
              {!connected && checkingHealth
                ? "Checking PostgreSQL..."
                : dbConnected
                  ? "PostgreSQL Synced"
                  : "PostgreSQL Offline"}
            </span>
          </div>
        </div>

        {/* Right Card: Model Intelligence & Screening CTA (inspired by right card in reference) */}
        <div className="xl:col-span-4 rounded-2xl border border-white/[0.07] bg-gradient-to-b from-[#171923] to-[#13151B] p-5 flex flex-col justify-between gap-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F4F5F7]">
                <Cpu className="h-4 w-4 text-cyan-400" />
                XGBoost Fraud Engine
              </div>
              <span className="rounded-md border border-white/[0.08] bg-[#0D0F12] px-2 py-0.5 font-mono text-[10px] text-[#9096A2]">
                30 Features
              </span>
            </div>

            <p className="text-xs leading-relaxed text-[#8A909E]">
              Live scoring using persisted{" "}
              <code className="text-[#C8CDD8]">xgboost_tuned.joblib</code> with
              configurable decision cutoff (
              {health ? `${(health.decision_threshold * 100).toFixed(0)}%` : "50%"}).
            </p>

            {/* Verified Offline Test Metrics */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="rounded-xl border border-white/[0.05] bg-[#0D0F12]/90 px-3 py-2">
                <div className="text-[10px] text-[#6E7585]">Precision</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#E4E7EC] tabular-nums">
                  {health
                    ? `${(health.model_metrics.precision * 100).toFixed(2)}%`
                    : "92.59%"}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.05] bg-[#0D0F12]/90 px-3 py-2">
                <div className="text-[10px] text-[#6E7585]">Recall</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#E4E7EC] tabular-nums">
                  {health
                    ? `${(health.model_metrics.recall * 100).toFixed(2)}%`
                    : "78.95%"}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.05] bg-[#0D0F12]/90 px-3 py-2">
                <div className="text-[10px] text-[#6E7585]">F1-Score</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#E4E7EC] tabular-nums">
                  {health
                    ? `${(health.model_metrics.f1_score * 100).toFixed(2)}%`
                    : "85.23%"}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.05] bg-[#0D0F12]/90 px-3 py-2">
                <div className="text-[10px] text-[#6E7585]">PR-AUC</div>
                <div className="mt-0.5 font-mono text-xs font-semibold text-[#E4E7EC] tabular-nums">
                  {health
                    ? `${(health.model_metrics.average_precision * 100).toFixed(2)}%`
                    : "82.18%"}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate("single")}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#272B3A] border border-white/[0.1] px-4 py-2.5 text-xs font-semibold text-[#F4F5F7] transition hover:bg-[#303548]"
            >
              Score Single Transaction
              <ArrowUpRight className="h-3.5 w-3.5 text-cyan-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate("bulk")}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-4 py-2 text-xs font-medium text-[#B8BECB] transition hover:border-white/[0.15] hover:text-white"
            >
              Screen CSV Dataset
            </button>
          </div>
        </div>
      </section>

      {/* Row 2: 3-Column Analytics Grid (mirrors bottom 3 panels of reference) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Card 1: Transaction Activity Chart (5 cols) */}
        <div className="lg:col-span-5 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-xs font-semibold text-[#F4F5F7]">
                Transaction Activity
              </h2>
              <p className="text-[11px] text-[#6E7585]">
                Session scoring runs over time
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-white/[0.07] bg-[#0D0F12] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setActivityMetric("volume")}
                className={`rounded-md px-2.5 py-1 transition ${
                  activityMetric === "volume"
                    ? "bg-[#1C1F26] text-white font-medium"
                    : "text-[#6E7585] hover:text-[#C8CDD8]"
                }`}
              >
                Volume
              </button>
              <button
                type="button"
                onClick={() => setActivityMetric("risk")}
                className={`rounded-md px-2.5 py-1 transition ${
                  activityMetric === "risk"
                    ? "bg-[#1C1F26] text-white font-medium"
                    : "text-[#6E7585] hover:text-[#C8CDD8]"
                }`}
              >
                Peak Risk %
              </button>
            </div>
          </div>

          {activitySeries.length === 0 ? (
            <div className="flex-1 min-h-[190px] flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.07] bg-[#0D0F12]/70 p-6 text-center">
              <Activity className="h-7 w-7 text-[#454A57] mb-2" />
              <div className="text-xs font-medium text-[#C8CDD8]">
                No Session Activity Yet
              </div>
              <p className="mt-1 max-w-xs text-[11px] text-[#6E7585]">
                Execute a single score or CSV batch to plot live transaction activity.
              </p>
            </div>
          ) : (
            <div className="h-44 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activitySeries}>
                  <defs>
                    <linearGradient id="txGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor={activityMetric === "volume" ? "#10B981" : "#22D3EE"}
                        stopOpacity={0.28}
                      />
                      <stop
                        offset="95%"
                        stopColor={activityMetric === "volume" ? "#10B981" : "#22D3EE"}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(255,255,255,0.05)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="step"
                    stroke="#5A606D"
                    fontSize={10}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#5A606D"
                    fontSize={10}
                    tickLine={false}
                    axisLine={false}
                    allowDecimals={activityMetric === "risk"}
                    width={34}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#101215",
                      borderColor: "rgba(255,255,255,0.1)",
                      borderRadius: "0.75rem",
                      color: "#F4F5F7",
                      fontSize: "11px",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey={
                      activityMetric === "volume" ? "transactions" : "peakProbPct"
                    }
                    name={
                      activityMetric === "volume"
                        ? "Transactions"
                        : "Peak Fraud %"
                    }
                    stroke={activityMetric === "volume" ? "#34D399" : "#22D3EE"}
                    strokeWidth={2}
                    fill="url(#txGradient)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Previous vs Current Footer */}
          <div className="mt-3 pt-3 border-t border-white/[0.06] grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[10px] text-[#6E7585]">Previous Run</div>
              <div className="mt-0.5 font-mono font-semibold text-[#C8CDD8] tabular-nums">
                {previousEvent
                  ? `${previousEvent.transaction_count} tx · ${formatProbabilityPercent(
                      previousEvent.max_fraud_probability,
                      1
                    )}`
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6E7585]">Latest Run</div>
              <div className="mt-0.5 font-mono font-semibold text-[#F4F5F7] tabular-nums">
                {latestEvent
                  ? `${latestEvent.transaction_count} tx · ${formatProbabilityPercent(
                      latestEvent.max_fraud_probability,
                      1
                    )}`
                  : "—"}
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Risk Classification Breakdown & Fraud vs Legit Gauge (3 cols) */}
        <div className="lg:col-span-3 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-xs font-semibold text-[#F4F5F7]">
              Risk Classification
            </h2>
            <p className="text-[11px] text-[#6E7585]">
              Fraud vs legitimate breakdown
            </p>
          </div>

          {total === 0 ? (
            <div className="my-4 flex-1 min-h-[160px] flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.07] bg-[#0D0F12]/70 p-5 text-center">
              <ShieldCheck className="h-7 w-7 text-[#454A57] mb-2" />
              <div className="text-xs font-medium text-[#C8CDD8]">
                No Risk Breakdown
              </div>
              <p className="mt-1 text-[11px] text-[#6E7585]">
                Distribution updates live after predictions.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="relative h-40 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={riskBreakdownData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="74%"
                      startAngle={180}
                      endAngle={0}
                      innerRadius={56}
                      outerRadius={76}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {riskBreakdownData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#101215",
                        borderColor: "rgba(255,255,255,0.1)",
                        borderRadius: "0.75rem",
                        color: "#F4F5F7",
                        fontSize: "11px",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center">
                  <div className="font-digital text-xl font-bold text-[#F4F5F7]">
                    {formatPercentValue(fraudRate, 1)}
                  </div>
                  <div className="text-[10px] text-[#6E7585]">Fraud Ratio</div>
                </div>
              </div>

              <div className="w-full space-y-1.5 border-t border-white/[0.06] pt-3 text-[11px]">
                {riskBreakdownData.map((item) => (
                  <div
                    key={item.name}
                    className="flex items-center justify-between text-[#B8BECB]"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      {item.name}
                    </span>
                    <span className="font-mono tabular-nums text-[#F4F5F7]">
                      {item.value.toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Card 3: Fraud Probability Distribution + Recent Activity Feed (4 cols) */}
        <div className="lg:col-span-4 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold text-[#F4F5F7]">
                Probability Distribution &amp; Activity
              </h2>
              <p className="text-[11px] text-[#6E7585]">
                Peak risk bands &amp; recent session events
              </p>
            </div>
            {recentEvents.length > 0 && (
              <button
                type="button"
                onClick={() => onNavigate("history")}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
              >
                View All
              </button>
            )}
          </div>

          {recentEvents.length === 0 ? (
            <div className="flex-1 min-h-[190px] flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.07] bg-[#0D0F12]/70 p-6 text-center">
              <History className="h-7 w-7 text-[#454A57] mb-2" />
              <div className="text-xs font-medium text-[#C8CDD8]">
                Activity Feed Empty
              </div>
              <p className="mt-1 max-w-xs text-[11px] text-[#6E7585]">
                Recent single, batch, and CSV predictions appear here in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="h-28 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={probabilityDistribution}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(255,255,255,0.05)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="tier"
                      stroke="#5A606D"
                      fontSize={10}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke="#5A606D"
                      fontSize={10}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                      width={26}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#101215",
                        borderColor: "rgba(255,255,255,0.1)",
                        borderRadius: "0.75rem",
                        color: "#F4F5F7",
                        fontSize: "11px",
                      }}
                    />
                    <Bar dataKey="count" name="Events" radius={[5, 5, 0, 0]}>
                      {probabilityDistribution.map((entry) => (
                        <Cell key={entry.tier} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.05] bg-[#0D0F12] px-3">
                {recentEvents.slice(0, 3).map((item) => (
                  <div
                    key={item.id}
                    className="py-2 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-[#1A1D24] px-1.5 py-0.5 font-mono text-[9px] uppercase text-cyan-300">
                          {item.source}
                        </span>
                        <span className="truncate font-medium text-[#E4E7EC]">
                          {item.prediction_label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#5A606D] truncate">
                        {item.transaction_count.toLocaleString()} tx ·{" "}
                        {formatTimestamp(item.timestamp)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-[#D1D5DF] tabular-nums">
                        {formatProbabilityPercent(item.max_fraud_probability, 1)}
                      </span>
                      <RiskLevelBadge level={item.risk_level} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}
