import { useState, type ReactNode } from "react";
import {
  Activity,
  Bell,
  FileSpreadsheet,
  HelpCircle,
  History,
  LayoutGrid,
  Menu,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { AnalyticsSummaryResponse, HealthResponse } from "../types/api";
import { API_BASE_URL } from "../services/api";
import { ConnectionStatusBadge } from "./StatusBadges";

export type AppPage = "dashboard" | "single" | "bulk" | "history" | "settings";

interface AppShellProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
  health: HealthResponse | null;
  analytics: AnalyticsSummaryResponse | null;
  connected: boolean;
  checkingHealth: boolean;
  healthError: string | null;
  latencyMs: number | null;
  onRefreshAll: () => void;
  children: ReactNode;
}

const NAV_ITEMS: {
  id: AppPage;
  label: string;
  icon: typeof LayoutGrid;
}[] = [
  { id: "dashboard", label: "Command Dashboard", icon: LayoutGrid },
  { id: "single", label: "Single Transaction", icon: ScanLine },
  { id: "bulk", label: "Bulk CSV Analysis", icon: FileSpreadsheet },
  { id: "history", label: "Prediction History", icon: History },
  { id: "settings", label: "Settings", icon: SlidersHorizontal },
];

const PAGE_LABELS: Record<AppPage, string> = {
  dashboard: "Command Dashboard",
  single: "Single Transaction",
  bulk: "Bulk CSV Analysis",
  history: "Prediction History",
  settings: "Settings",
};

export function AppShell({
  activePage,
  onNavigate,
  health,
  analytics,
  connected,
  checkingHealth,
  healthError,
  latencyMs,
  onRefreshAll,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const historyCount = analytics?.recent_activity.length ?? 0;
  const fraudAlerts = analytics?.fraudulent_transactions ?? 0;
  const thresholdPct = health
    ? `${(health.decision_threshold * 100).toFixed(0)}%`
    : "50%";

  const handleSelectPage = (page: AppPage) => {
    onNavigate(page);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#101215] px-3.5 py-4 border-r border-white/[0.06]">
      <div className="space-y-5">
        {/* Brand */}
        <div className="group flex items-center gap-3 px-2 pt-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#171A20] transition-all duration-200 group-hover:border-cyan-400/45 group-hover:shadow-[0_0_16px_rgba(34,211,238,0.28)]">
            <img
              src="/favicon.svg"
              alt="SentinelAI logo"
              className="h-6 w-6 object-contain transition-transform duration-200 group-hover:scale-105"
            />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-[0.14em] text-[#F4F5F7]">
              SENTINELAI
            </div>
            <p className="truncate text-[11px] text-[#6E7585]">
              Intelligent Transaction Security.
            </p>
          </div>
        </div>

        {/* Mode Switcher Pill (inspired by reference top segmented control) */}
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.05] bg-[#0B0C0F] p-1 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => handleSelectPage("single")}
            className={`rounded-lg py-1.5 transition ${
              activePage === "single"
                ? "bg-[#1C1F26] text-[#F4F5F7] shadow-xs"
                : "text-[#6E7585] hover:text-[#B8BECB]"
            }`}
          >
            Realtime
          </button>
          <button
            type="button"
            onClick={() => handleSelectPage("bulk")}
            className={`rounded-lg py-1.5 transition ${
              activePage === "bulk"
                ? "bg-[#1C1F26] text-[#F4F5F7] shadow-xs"
                : "text-[#6E7585] hover:text-[#B8BECB]"
            }`}
          >
            Batch CSV
          </button>
        </div>

        {/* Navigation */}
        <div>
          <div className="px-2.5 pb-2 text-[10px] font-medium uppercase tracking-[0.12em] text-[#5A606D]">
            Navigation
          </div>
          <nav className="space-y-1" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectPage(item.id)}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition-all ${
                    isActive
                      ? "border border-white/[0.08] bg-[#1A1D24] font-medium text-[#F4F5F7]"
                      : "border border-transparent text-[#8A909E] hover:bg-white/[0.03] hover:text-[#E4E7EC]"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? "text-cyan-400" : "text-[#5A606D]"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === "history" && historyCount > 0 && (
                    <span className="rounded-full bg-[#242833] px-1.5 py-0.5 font-mono text-[10px] text-[#C8CDD8] tabular-nums">
                      {historyCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Bottom Model & Connectivity Card */}
      <div className="space-y-3 pt-4">
        <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-[#9096A2]">Engine Status</span>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                connected && health?.model_loaded
                  ? "text-emerald-400"
                  : connected
                    ? "text-amber-400"
                    : "text-red-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connected && health?.model_loaded
                    ? "bg-emerald-400"
                    : connected
                      ? "bg-amber-400"
                      : "bg-red-400"
                }`}
              />
              {connected && health?.model_loaded
                ? "Active"
                : connected
                  ? "Degraded"
                  : "Offline"}
            </span>
          </div>

          <div>
            <div className="text-xs font-semibold text-[#F4F5F7]">
              {health?.model_type || "XGBClassifier"}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-[#6E7585] tabular-nums">
              {health?.feature_count ?? 30} features · Cutoff {thresholdPct}
            </div>
          </div>

          <div className="h-1 w-full overflow-hidden rounded-full bg-[#0B0C0F]">
            <div
              className={`h-full transition-all duration-300 ${
                connected && health?.model_loaded
                  ? "w-full bg-gradient-to-r from-cyan-400/80 to-emerald-400/80"
                  : "w-1/4 bg-red-400/70"
              }`}
            />
          </div>

          <div className="flex items-center justify-between pt-0.5 text-[10px] text-[#6E7585] font-mono tabular-nums">
            <span>API {connected ? "Connected" : "Unreachable"}</span>
            <span>{latencyMs !== null ? `${latencyMs}ms` : "—"}</span>
          </div>
        </div>

        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => handleSelectPage("settings")}
            title="View system configuration & schema"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.06] bg-[#15171C] text-[#8A909E] transition hover:border-white/[0.12] hover:text-[#F4F5F7]"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefreshAll}
            title="Sync telemetry"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-[#15171C] px-3 py-1.5 text-[11px] font-medium text-[#B8BECB] transition hover:border-white/[0.12] hover:text-white"
          >
            <RefreshCw
              className={`h-3 w-3 ${checkingHealth ? "animate-spin text-cyan-400" : ""}`}
            />
            Sync
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#090A0C] text-[#F4F5F7] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[85vw] h-full z-10">
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 right-3 rounded-lg p-1.5 text-[#8A909E] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#0B0C0F]">
        {/* Top Utility Bar */}
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#0B0C0F]/90 backdrop-blur-md">
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden rounded-lg border border-white/[0.08] bg-[#15171C] p-1.5 text-[#B8BECB] hover:text-white"
              >
                <Menu className="h-4 w-4" />
              </button>

              {/* Subtle dot-grid motif + route name */}
              <div className="hidden sm:grid grid-cols-6 gap-1 opacity-30 mr-1" aria-hidden="true">
                {Array.from({ length: 12 }).map((_, i) => (
                  <span key={i} className="h-0.5 w-0.5 rounded-full bg-slate-400" />
                ))}
              </div>
              <span className="truncate text-xs font-medium text-[#9096A2]">
                SentinelAI /{" "}
                <span className="text-[#F4F5F7]">{PAGE_LABELS[activePage]}</span>
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <ConnectionStatusBadge
                connected={connected}
                checking={checkingHealth}
                modelLoaded={Boolean(health?.model_loaded)}
                latencyMs={latencyMs}
              />

              <button
                type="button"
                onClick={() => handleSelectPage("history")}
                title="View prediction activity & alerts"
                className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.08] bg-[#15171C] text-[#9096A2] transition hover:border-white/[0.15] hover:text-white"
              >
                <Bell className="h-3.5 w-3.5" />
                {fraudAlerts > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-[#0B0C0F]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleSelectPage(activePage === "single" ? "bulk" : "single")}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#171A20] px-3.5 py-1.5 text-xs font-medium text-[#F4F5F7] transition hover:border-cyan-500/40 hover:bg-[#1D2129]"
              >
                <Activity className="h-3.5 w-3.5 text-cyan-400" />
                {activePage === "single" ? "Bulk Scan" : "New Scan"}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-[1400px] px-4 sm:px-6 lg:px-8 py-6">
          {!connected && !checkingHealth && (
            <div className="mb-5 rounded-2xl border border-red-500/25 bg-red-500/[0.07] px-4 py-3 text-xs text-red-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-red-300">
                  Backend Connection Unavailable:
                </span>{" "}
                {healthError ||
                  `FastAPI inference service at ${API_BASE_URL} could not be reached. Verify the backend server and retry synchronization.`}
              </div>
              <button
                type="button"
                onClick={onRefreshAll}
                className="rounded-lg border border-red-400/30 bg-red-500/15 px-3 py-1 font-medium text-red-100 hover:bg-red-500/25"
              >
                Retry Sync
              </button>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
