import { useCallback, useEffect, useState } from "react";
import { AppShell, type AppPage } from "./components/AppShell";
import { BulkCsvPage } from "./pages/BulkCsvPage";
import { DashboardPage } from "./pages/DashboardPage";
import { PredictionHistoryPage } from "./pages/PredictionHistoryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SinglePredictionPage } from "./pages/SinglePredictionPage";
import {
  ApiClientError,
  fetchAnalyticsSummary,
  fetchHealth,
} from "./services/api";
import type { AnalyticsSummaryResponse, HealthResponse } from "./types/api";

export function App() {
  const [activePage, setActivePage] = useState<AppPage>("dashboard");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [connected, setConnected] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);

  const [analytics, setAnalytics] = useState<AnalyticsSummaryResponse | null>(
    null
  );
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);
  const [historyVersion, setHistoryVersion] = useState(0);

  const loadHealth = useCallback(async (signal?: AbortSignal, probe = false) => {
    setCheckingHealth(true);
    try {
      const { health: nextHealth, latencyMs: nextLatency } =
        await fetchHealth(signal, probe);
      if (signal?.aborted) return;
      setHealth(nextHealth);
      setLatencyMs(nextLatency);
      setConnected(true);
      setHealthError(null);
      setLastSyncAt(new Date());
    } catch (err) {
      if (signal?.aborted) return;
      setConnected(false);
      setLatencyMs(null);
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "FastAPI inference service could not be reached.";
      setHealthError(msg);
      console.error("[SentinelAI] Health synchronization failed:", msg);
    } finally {
      if (!signal?.aborted) {
        setCheckingHealth(false);
      }
    }
  }, []);

  const loadAnalytics = useCallback(async (signal?: AbortSignal) => {
    setLoadingAnalytics(true);
    try {
      const nextAnalytics = await fetchAnalyticsSummary(signal);
      if (signal?.aborted) return;
      setAnalytics(nextAnalytics);
      setAnalyticsError(null);
      setConnected(true);
      setHealthError(null);
      setLastSyncAt(new Date());
    } catch (err) {
      if (signal?.aborted) return;
      setAnalytics(null);
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Unable to load persistent analytics from Supabase.";
      setAnalyticsError(msg);
      console.error("[SentinelAI] Analytics load failed:", msg);
    } finally {
      if (!signal?.aborted) {
        setLoadingAnalytics(false);
      }
    }
  }, []);

  const refreshAll = useCallback(() => {
    void loadHealth(undefined, true);
    void loadAnalytics();
    setHistoryVersion((v) => v + 1);
  }, [loadHealth, loadAnalytics]);

  const handlePredictionCompleted = useCallback(() => {
    void loadHealth();
    void loadAnalytics();
    setHistoryVersion((v) => v + 1);
  }, [loadHealth, loadAnalytics]);

  useEffect(() => {
    const controller = new AbortController();
    void loadHealth(controller.signal);
    void loadAnalytics(controller.signal);

    const intervalId = window.setInterval(() => {
      void loadHealth();
    }, 30000);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [loadHealth, loadAnalytics]);

  return (
    <AppShell
      activePage={activePage}
      onNavigate={setActivePage}
      health={health}
      analytics={analytics}
      connected={connected}
      checkingHealth={checkingHealth}
      healthError={healthError}
      latencyMs={latencyMs}
      onRefreshAll={refreshAll}
    >
      {activePage === "dashboard" && (
        <DashboardPage
          health={health}
          analytics={analytics}
          analyticsError={analyticsError}
          connected={connected}
          checkingHealth={checkingHealth}
          latencyMs={latencyMs}
          lastSyncAt={lastSyncAt}
          loadingAnalytics={loadingAnalytics}
          onNavigate={setActivePage}
        />
      )}

      {activePage === "single" && (
        <SinglePredictionPage
          onPredictionCompleted={handlePredictionCompleted}
        />
      )}

      {activePage === "bulk" && (
        <BulkCsvPage onPredictionCompleted={handlePredictionCompleted} />
      )}

      {activePage === "history" && (
        <PredictionHistoryPage
          refreshSignal={historyVersion}
          onNavigate={setActivePage}
        />
      )}

      {activePage === "settings" && (
        <SettingsPage
          health={health}
          connected={connected}
          checkingHealth={checkingHealth}
          healthError={healthError}
          latencyMs={latencyMs}
          onRefreshAll={refreshAll}
        />
      )}
    </AppShell>
  );
}

export default App;
