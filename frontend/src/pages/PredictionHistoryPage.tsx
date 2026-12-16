import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  FileSpreadsheet,
  Filter,
  History,
  Loader2,
  RefreshCw,
  ScanLine,
  X,
} from "lucide-react";
import type { AppPage } from "../components/AppShell";
import { ClassificationBadge, RiskLevelBadge } from "../components/StatusBadges";
import {
  ApiClientError,
  fetchBatchDetails,
  fetchBatches,
  fetchHistory,
} from "../services/api";
import type {
  BatchDetailResponse,
  BatchUploadRecord,
  PredictionHistoryRecord,
  RiskLevel,
} from "../types/api";
import {
  formatPercentValue,
  formatProbabilityPercent,
  formatTimestamp,
} from "../utils/formatters";

interface PredictionHistoryPageProps {
  refreshSignal: number;
  onNavigate: (page: AppPage) => void;
}

const HISTORY_PAGE_SIZE = 15;
const BATCH_PAGE_SIZE = 10;

export function PredictionHistoryPage({
  refreshSignal,
  onNavigate,
}: PredictionHistoryPageProps) {
  const [activeTab, setActiveTab] = useState<"predictions" | "batches">(
    "predictions"
  );

  // Filters & pagination
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"ALL" | "single" | "batch">(
    "ALL"
  );
  const [riskFilter, setRiskFilter] = useState<"ALL" | RiskLevel>("ALL");

  const [predPage, setPredPage] = useState(1);
  const [predItems, setPredItems] = useState<PredictionHistoryRecord[]>([]);
  const [predTotal, setPredTotal] = useState(0);
  const [predTotalPages, setPredTotalPages] = useState(1);

  const [batchPage, setBatchPage] = useState(1);
  const [batchItems, setBatchItems] = useState<BatchUploadRecord[]>([]);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchTotalPages, setBatchTotalPages] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected batch drill-down modal
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [batchDetail, setBatchDetail] = useState<BatchDetailResponse | null>(null);
  const [batchDetailPage, setBatchDetailPage] = useState(1);
  const [loadingBatchDetail, setLoadingBatchDetail] = useState(false);

  const buildIsoBoundary = (dateStr: string, endOfDay: boolean): string | undefined => {
    if (!dateStr) return undefined;
    const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
    return `${dateStr}${suffix}`;
  };

  const loadHistoryData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const startIso = buildIsoBoundary(startDate, false);
        const endIso = buildIsoBoundary(endDate, true);

        if (activeTab === "predictions") {
          const res = await fetchHistory(
            {
              page: predPage,
              page_size: HISTORY_PAGE_SIZE,
              start_date: startIso,
              end_date: endIso,
              source: sourceFilter === "ALL" ? undefined : sourceFilter,
              risk_level: riskFilter === "ALL" ? undefined : riskFilter,
            },
            signal
          );
          if (signal?.aborted) return;
          setPredItems(res.items);
          setPredTotal(res.total);
          setPredTotalPages(res.total_pages);
        } else {
          const res = await fetchBatches(
            {
              page: batchPage,
              page_size: BATCH_PAGE_SIZE,
              start_date: startIso,
              end_date: endIso,
            },
            signal
          );
          if (signal?.aborted) return;
          setBatchItems(res.items);
          setBatchTotal(res.total);
          setBatchTotalPages(res.total_pages);
        }
      } catch (err) {
        if (signal?.aborted) return;
        const msg =
          err instanceof ApiClientError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "Failed to load persistent history from Supabase.";
        setError(msg);
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      activeTab,
      predPage,
      batchPage,
      startDate,
      endDate,
      sourceFilter,
      riskFilter,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadHistoryData(controller.signal);
    return () => controller.abort();
  }, [loadHistoryData, refreshSignal]);

  const loadBatchDrilldown = useCallback(
    async (batchId: string, pageNum: number) => {
      setLoadingBatchDetail(true);
      try {
        const detail = await fetchBatchDetails(batchId, {
          page: pageNum,
          page_size: 25,
        });
        setBatchDetail(detail);
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "Unable to load batch transactions.";
        setError(msg);
        setSelectedBatchId(null);
      } finally {
        setLoadingBatchDetail(false);
      }
    },
    []
  );

  const openBatchModal = (batchId: string) => {
    setSelectedBatchId(batchId);
    setBatchDetailPage(1);
    void loadBatchDrilldown(batchId, 1);
  };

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
            Prediction History
          </h1>
          <p className="text-xs text-[#6E7585]">
            Persistent records stored in Supabase PostgreSQL (no raw transaction
            vectors retained).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#15171C] p-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("predictions")}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                activeTab === "predictions"
                  ? "bg-[#222631] text-white"
                  : "text-[#8A909E] hover:text-white"
              }`}
            >
              Predictions
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("batches")}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                activeTab === "batches"
                  ? "bg-[#222631] text-white"
                  : "text-[#8A909E] hover:text-white"
              }`}
            >
              CSV Batch Uploads
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadHistoryData()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#15171C] px-3 py-2 text-xs font-medium text-[#C8CDD8] transition hover:border-white/[0.16] hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-cyan-400" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <label className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2 text-xs text-[#9096A2]">
          <Calendar className="h-3.5 w-3.5 text-[#5A606D] shrink-0" />
          <span className="text-[11px] text-[#6E7585] shrink-0">From</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPredPage(1);
              setBatchPage(1);
            }}
            className="w-full bg-transparent text-xs text-[#E4E7EC] focus:outline-none"
          />
        </label>

        <label className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2 text-xs text-[#9096A2]">
          <Calendar className="h-3.5 w-3.5 text-[#5A606D] shrink-0" />
          <span className="text-[11px] text-[#6E7585] shrink-0">To</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPredPage(1);
              setBatchPage(1);
            }}
            className="w-full bg-transparent text-xs text-[#E4E7EC] focus:outline-none"
          />
        </label>

        {activeTab === "predictions" ? (
          <>
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2">
              <Filter className="h-3.5 w-3.5 text-[#5A606D] shrink-0" />
              <select
                aria-label="Filter by source"
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value as "ALL" | "single" | "batch");
                  setPredPage(1);
                }}
                className="w-full bg-transparent text-xs text-[#E4E7EC] focus:outline-none"
              >
                <option value="ALL" className="bg-[#101215]">
                  All Sources
                </option>
                <option value="single" className="bg-[#101215]">
                  Single Transaction
                </option>
                <option value="batch" className="bg-[#101215]">
                  JSON Batch
                </option>
              </select>
            </div>

            <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2">
              <Filter className="h-3.5 w-3.5 text-[#5A606D] shrink-0" />
              <select
                aria-label="Filter by risk level"
                value={riskFilter}
                onChange={(e) => {
                  setRiskFilter(e.target.value as "ALL" | RiskLevel);
                  setPredPage(1);
                }}
                className="w-full bg-transparent text-xs text-[#E4E7EC] focus:outline-none"
              >
                <option value="ALL" className="bg-[#101215]">
                  All Risk Levels
                </option>
                <option value="High Risk" className="bg-[#101215]">
                  High Risk
                </option>
                <option value="Elevated Risk" className="bg-[#101215]">
                  Elevated Risk
                </option>
                <option value="Low Risk" className="bg-[#101215]">
                  Low Risk
                </option>
              </select>
            </div>
          </>
        ) : (
          <div className="sm:col-span-2 flex items-center justify-end gap-2 text-xs text-[#6E7585]">
            <Database className="h-3.5 w-3.5 text-cyan-400" />
            <span>Showing persisted CSV batch summaries ({batchTotal})</span>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-xs text-red-200 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-10 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-cyan-400" />
          <p className="mt-3 text-xs text-[#9096A2]">
            Querying persistent records from Supabase...
          </p>
        </div>
      ) : activeTab === "predictions" ? (
        predItems.length === 0 ? (
          <section className="rounded-2xl border border-dashed border-white/[0.08] bg-[#15171C]/60 p-10 text-center space-y-4">
            <History className="mx-auto h-8 w-8 text-[#454A57]" />
            <div>
              <div className="text-sm font-medium text-[#E4E7EC]">
                No Saved Predictions Found
              </div>
              <p className="mt-1 max-w-md mx-auto text-xs text-[#6E7585]">
                Run a single transaction prediction or adjust your date/risk filters.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate("single")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1C1F26] px-4 py-2 text-xs font-medium text-white hover:border-cyan-500/40"
              >
                <ScanLine className="h-3.5 w-3.5 text-cyan-400" />
                Score Single Transaction
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-[#6E7585]">
              <span>
                Showing <strong className="text-[#E4E7EC]">{predItems.length}</strong>{" "}
                of <strong className="text-[#E4E7EC]">{predTotal}</strong> saved
                predictions
              </span>
              <span className="font-mono text-[11px]">
                Table: <code>public.predictions</code>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#6E7585]">
                    <th className="py-2.5 pr-4 font-medium">ID</th>
                    <th className="py-2.5 pr-4 font-medium">Source</th>
                    <th className="py-2.5 pr-4 font-medium">Classification</th>
                    <th className="py-2.5 pr-4 font-medium">Risk Tier</th>
                    <th className="py-2.5 pr-4 font-medium">Probability</th>
                    <th className="py-2.5 pr-4 font-medium">Threshold</th>
                    <th className="py-2.5 pr-4 font-medium">Latency</th>
                    <th className="py-2.5 font-medium text-right">Created At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {predItems.map((row) => (
                    <tr key={row.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-[#9096A2]">
                        {row.id.slice(0, 8)}...
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="rounded-md border border-white/[0.07] bg-[#0D0F12] px-2 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                          {row.source}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">
                        <ClassificationBadge label={row.result} />
                      </td>
                      <td className="py-2.5 pr-4">
                        <RiskLevelBadge level={row.risk_level} />
                      </td>
                      <td className="py-2.5 pr-4 font-mono font-medium text-[#F4F5F7] tabular-nums">
                        {formatProbabilityPercent(row.fraud_probability, 2)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[#9096A2] tabular-nums">
                        {(row.threshold * 100).toFixed(0)}%
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[#9096A2] tabular-nums">
                        {row.processing_time_ms.toFixed(1)} ms
                      </td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-[#6E7585] whitespace-nowrap">
                        {formatTimestamp(row.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-xs text-[#6E7585]">
              <span className="font-mono tabular-nums">
                Page {predPage} of {predTotalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={predPage <= 1}
                  onClick={() => setPredPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={predPage >= predTotalPages}
                  onClick={() =>
                    setPredPage((p) => Math.min(predTotalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </section>
        )
      ) : batchItems.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-white/[0.08] bg-[#15171C]/60 p-10 text-center space-y-4">
          <FileSpreadsheet className="mx-auto h-8 w-8 text-[#454A57]" />
          <div>
            <div className="text-sm font-medium text-[#E4E7EC]">
              No CSV Batch Uploads Found
            </div>
            <p className="mt-1 max-w-md mx-auto text-xs text-[#6E7585]">
              Upload a CSV file on Bulk CSV Analysis to save batch summaries and
              per-transaction predictions.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("bulk")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1C1F26] px-4 py-2 text-xs font-medium text-white hover:border-cyan-500/40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-cyan-400" />
            Open Bulk CSV Analysis
          </button>
        </section>
      ) : (
        <section className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-4">
          <div className="flex items-center justify-between text-xs text-[#6E7585]">
            <span>
              Showing <strong className="text-[#E4E7EC]">{batchItems.length}</strong>{" "}
              of <strong className="text-[#E4E7EC]">{batchTotal}</strong> CSV batches
            </span>
            <span className="font-mono text-[11px]">
              Table: <code>public.batch_uploads</code>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#6E7585]">
                  <th className="py-2.5 pr-4 font-medium">Filename</th>
                  <th className="py-2.5 pr-4 font-medium">Total Rows</th>
                  <th className="py-2.5 pr-4 font-medium">Fraudulent</th>
                  <th className="py-2.5 pr-4 font-medium">Legitimate</th>
                  <th className="py-2.5 pr-4 font-medium">Fraud Rate</th>
                  <th className="py-2.5 pr-4 font-medium">Uploaded At</th>
                  <th className="py-2.5 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {batchItems.map((batch) => (
                  <tr key={batch.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-4 font-medium text-[#E4E7EC]">
                      {batch.filename}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-[#D1D5DF] tabular-nums">
                      {batch.total_transactions.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-red-400 tabular-nums">
                      {batch.fraud_detected.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-emerald-400 tabular-nums">
                      {batch.legitimate.toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-cyan-300 tabular-nums">
                      {formatPercentValue(batch.fraud_rate, 2)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-[#6E7585] whitespace-nowrap">
                      {formatTimestamp(batch.uploaded_at)}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openBatchModal(batch.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0D0F12] px-2.5 py-1 text-[11px] font-medium text-[#C8CDD8] hover:border-cyan-500/40 hover:text-white"
                      >
                        <Eye className="h-3 w-3 text-cyan-400" />
                        Rows
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-xs text-[#6E7585]">
            <span className="font-mono tabular-nums">
              Page {batchPage} of {batchTotalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchPage <= 1}
                onClick={() => setBatchPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={batchPage >= batchTotalPages}
                onClick={() =>
                  setBatchPage((p) => Math.min(batchTotalPages, p + 1))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Batch Detail Modal */}
      {selectedBatchId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border border-white/[0.1] bg-[#121418] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-[#F4F5F7]">
                  {batchDetail?.batch.filename || "Batch Transaction Predictions"}
                </h2>
                <p className="font-mono text-[11px] text-[#6E7585]">
                  Batch ID: {selectedBatchId}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close batch detail modal"
                onClick={() => {
                  setSelectedBatchId(null);
                  setBatchDetail(null);
                }}
                className="rounded-lg p-1.5 text-[#8A909E] hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loadingBatchDetail || !batchDetail ? (
                <div className="py-12 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin text-cyan-400" />
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#6E7585]">
                      <th className="py-2 pr-4 font-medium">Tx #</th>
                      <th className="py-2 pr-4 font-medium">Classification</th>
                      <th className="py-2 pr-4 font-medium">Risk Tier</th>
                      <th className="py-2 font-medium text-right">
                        Fraud Probability
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {batchDetail.predictions.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-4 font-mono text-[#9096A2]">
                          #{row.transaction_number}
                        </td>
                        <td className="py-2 pr-4">
                          <ClassificationBadge label={row.result} />
                        </td>
                        <td className="py-2 pr-4">
                          <RiskLevelBadge level={row.risk_level} />
                        </td>
                        <td className="py-2 font-mono text-right text-[#F4F5F7] tabular-nums">
                          {formatProbabilityPercent(row.fraud_probability, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {batchDetail && (
              <div className="flex items-center justify-between border-t border-white/[0.06] px-5 py-3 text-xs text-[#6E7585]">
                <span className="font-mono tabular-nums">
                  Page {batchDetailPage} of {batchDetail.total_pages} (
                  {batchDetail.total} rows)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={batchDetailPage <= 1 || loadingBatchDetail}
                    onClick={() => {
                      const next = Math.max(1, batchDetailPage - 1);
                      setBatchDetailPage(next);
                      void loadBatchDrilldown(selectedBatchId, next);
                    }}
                    className="rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={
                      batchDetailPage >= batchDetail.total_pages ||
                      loadingBatchDetail
                    }
                    onClick={() => {
                      const next = Math.min(
                        batchDetail.total_pages,
                        batchDetailPage + 1
                      );
                      setBatchDetailPage(next);
                      void loadBatchDrilldown(selectedBatchId, next);
                    }}
                    className="rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
