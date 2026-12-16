import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { motion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  Search,
  Trash2,
  UploadCloud,
} from "lucide-react";
import {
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
import { ClassificationBadge, RiskLevelBadge } from "../components/StatusBadges";
import {
  ApiClientError,
  downloadCsvFromBackend,
  submitCsvPrediction,
} from "../services/api";
import type {
  CsvPredictionResponse,
  PredictionLabel,
  RiskLevel,
} from "../types/api";
import {
  exportPredictionRowsToCsv,
  formatFileSize,
  formatPercentValue,
  formatProbabilityPercent,
  triggerBlobDownload,
} from "../utils/formatters";

interface BulkCsvPageProps {
  onPredictionCompleted: () => void;
}

const MAX_CLIENT_FILE_BYTES = 50 * 1024 * 1024;
const PAGE_SIZE = 25;

export function BulkCsvPage({ onPredictionCompleted }: BulkCsvPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isDownloadingFull, setIsDownloadingFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CsvPredictionResponse | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [labelFilter, setLabelFilter] = useState<"ALL" | PredictionLabel>("ALL");
  const [riskFilter, setRiskFilter] = useState<"ALL" | RiskLevel>("ALL");
  const [sortBy, setSortBy] = useState<"row_asc" | "prob_desc" | "prob_asc">(
    "row_asc"
  );
  const [currentPage, setCurrentPage] = useState(1);

  const acceptFile = (file: File | null) => {
    setError(null);
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Invalid file type. Please select a .csv file.");
      return;
    }
    if (file.size === 0) {
      setError("The selected CSV file is empty.");
      return;
    }
    if (file.size > MAX_CLIENT_FILE_BYTES) {
      setError("Selected file exceeds the 50 MB upload limit.");
      return;
    }

    setSelectedFile(file);
    setResult(null);
    setUploadProgress(0);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    acceptFile(file);
    event.target.value = "";
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    acceptFile(file);
  };

  const handleClearFile = () => {
    setSelectedFile(null);
    setResult(null);
    setError(null);
    setUploadProgress(0);
  };

  const handleAnalyze = async () => {
    if (!selectedFile) return;

    setIsAnalyzing(true);
    setError(null);
    setUploadProgress(0);

    try {
      const response = await submitCsvPrediction(selectedFile, (pct) => {
        setUploadProgress(pct);
      });
      setResult(response);
      setCurrentPage(1);
      setSearchQuery("");
      setLabelFilter("ALL");
      setRiskFilter("ALL");
      onPredictionCompleted();
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "CSV analysis failed.";
      setError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleDownloadFullCsv = async () => {
    if (!selectedFile) return;
    setIsDownloadingFull(true);
    setError(null);
    try {
      const { blob, filename } = await downloadCsvFromBackend(selectedFile);
      triggerBlobDownload(blob, filename);
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Unable to download CSV results.";
      setError(msg);
    } finally {
      setIsDownloadingFull(false);
    }
  };

  const filteredRows = useMemo(() => {
    if (!result) return [];
    const needle = searchQuery.trim().toLowerCase();

    const filtered = result.predictions.filter((row) => {
      if (labelFilter !== "ALL" && row.prediction_label !== labelFilter) {
        return false;
      }
      if (riskFilter !== "ALL" && row.risk_level !== riskFilter) {
        return false;
      }
      if (needle) {
        const rowStr = `#${row.row_index} ${row.row_index}`;
        const matches =
          rowStr.includes(needle) ||
          row.prediction_label.toLowerCase().includes(needle) ||
          row.risk_level.toLowerCase().includes(needle) ||
          row.fraud_percentage.toFixed(2).includes(needle);
        if (!matches) return false;
      }
      return true;
    });

    if (sortBy === "prob_desc") {
      return [...filtered].sort((a, b) => b.fraud_probability - a.fraud_probability);
    }
    if (sortBy === "prob_asc") {
      return [...filtered].sort((a, b) => a.fraud_probability - b.fraud_probability);
    }
    return filtered;
  }, [result, searchQuery, labelFilter, riskFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  const chartBreakdown = useMemo(() => {
    if (!result) return [];
    const lowCount = Math.max(
      0,
      result.legitimate_count - result.elevated_risk_count
    );
    return [
      { name: "Legitimate (Low)", value: lowCount, color: "#10B981" },
      { name: "Elevated Risk", value: result.elevated_risk_count, color: "#F59E0B" },
      { name: "Fraudulent", value: result.fraud_count, color: "#EF4444" },
    ].filter((item) => item.value > 0);
  }, [result]);

  const probabilityHistogram = useMemo(() => {
    if (!result) return [];
    const buckets = [
      { bucket: "0–10%", count: 0, color: "#10B981" },
      { bucket: "10–20%", count: 0, color: "#34D399" },
      { bucket: "20–50%", count: 0, color: "#F59E0B" },
      { bucket: "50–80%", count: 0, color: "#F97316" },
      { bucket: "80–100%", count: 0, color: "#EF4444" },
    ];
    for (const row of result.predictions) {
      const pct = row.fraud_probability * 100;
      if (pct < 10) buckets[0].count += 1;
      else if (pct < 20) buckets[1].count += 1;
      else if (pct < 50) buckets[2].count += 1;
      else if (pct < 80) buckets[3].count += 1;
      else buckets[4].count += 1;
    }
    return buckets;
  }, [result]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="space-y-5"
    >
      <div>
        <h1 className="text-lg font-semibold text-[#F4F5F7]">
          Bulk CSV Screening
        </h1>
        <p className="text-xs text-[#6E7585]">
          Upload processed transaction CSV files for batch XGBoost scoring and export.
        </p>
      </div>

      {/* Upload Workspace */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[#F4F5F7]">
              CSV File Upload &amp; Validation
            </h2>
            <p className="text-[11px] text-[#6E7585]">
              Requires exact 30 features (<code>Time, V1–V28, Amount</code>)
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#5A606D]">
            Max 50 MB · .csv only
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          onChange={handleFileChange}
          className="hidden"
        />

        <div
          role="button"
          tabIndex={0}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`cursor-pointer rounded-2xl border border-dashed p-8 text-center transition ${
            isDragging
              ? "border-cyan-400/70 bg-cyan-500/[0.06]"
              : "border-white/[0.1] bg-[#0D0F12]/80 hover:border-white/[0.2] hover:bg-[#101318]"
          }`}
        >
          <UploadCloud
            className={`mx-auto h-8 w-8 ${
              isDragging ? "text-cyan-400" : "text-[#6E7585]"
            }`}
          />
          <div className="mt-3 text-xs font-medium text-[#E4E7EC]">
            Drop your CSV file here, or{" "}
            <span className="text-cyan-400 underline underline-offset-4">
              browse files
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[#5A606D]">
            Columns are validated and reordered automatically to match{" "}
            <code>feature_columns.json</code>.
          </p>
        </div>

        {selectedFile && (
          <div className="rounded-xl border border-white/[0.07] bg-[#0D0F12] p-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#15171C]">
                <FileSpreadsheet className="h-4 w-4 text-cyan-400" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[#F4F5F7]">
                  {selectedFile.name}
                </div>
                <div className="font-mono text-[11px] text-[#6E7585] tabular-nums">
                  {formatFileSize(selectedFile.size)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={handleClearFile}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#15171C] px-3 py-1.5 text-xs font-medium text-[#9096A2] hover:border-white/[0.16] hover:text-white disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={handleAnalyze}
                className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-[#1B2230] px-4 py-1.5 text-xs font-semibold text-[#F4F5F7] transition hover:border-cyan-400/60 hover:bg-[#222B3C] disabled:opacity-60"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    Analyzing...
                  </>
                ) : (
                  "Analyze Transactions"
                )}
              </button>
            </div>
          </div>
        )}

        {isAnalyzing && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] text-[#9096A2]">
              <span>
                {uploadProgress < 100
                  ? "Uploading CSV file..."
                  : "Running XGBoost batch inference..."}
              </span>
              <span className="font-mono tabular-nums">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D0F12]">
              <div
                className="h-full bg-cyan-400 transition-all duration-200"
                style={{ width: `${Math.max(8, uploadProgress)}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-xs text-red-200 flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {!result && !isAnalyzing && (
        <section className="rounded-2xl border border-dashed border-white/[0.07] bg-[#15171C]/50 p-10 text-center">
          <FileSpreadsheet className="mx-auto h-8 w-8 text-[#454A57] mb-3" />
          <div className="text-xs font-medium text-[#D1D5DF]">
            No Batch Results Loaded
          </div>
          <p className="mt-1 max-w-md mx-auto text-[11px] text-[#6E7585]">
            Upload a processed transaction CSV above to inspect summary detection
            statistics, probability histograms, and downloadable results.
          </p>
        </section>
      )}

      {result && (
        <>
          {result.persisted ? (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-2.5 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-medium">
                <Database className="h-3.5 w-3.5" />
                Batch summary and {result.total_transactions.toLocaleString()} transaction
                rows saved to Supabase
              </span>
              <span className="font-mono text-[11px] text-emerald-300/80">
                Batch ID: {result.batch_id}
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
              <div>
                <span className="font-semibold text-amber-300">
                  CSV Scored, Not Persisted to Supabase:
                </span>{" "}
                {result.persistence_error ||
                  "Database write failed. Predictions remain available for CSV export."}
              </div>
            </div>
          )}

          {/* Summary KPI Strip */}
          <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-4">
              <div className="text-[10px] uppercase tracking-wider text-[#6E7585]">
                Total Screened
              </div>
              <div className="mt-1.5 font-digital text-2xl font-bold text-[#F4F5F7]">
                {result.total_transactions.toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-4">
              <div className="text-[10px] uppercase tracking-wider text-red-300/80">
                Fraudulent
              </div>
              <div className="mt-1.5 font-digital text-2xl font-bold text-red-400">
                {result.fraud_count.toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-4">
              <div className="text-[10px] uppercase tracking-wider text-emerald-300/80">
                Legitimate
              </div>
              <div className="mt-1.5 font-digital text-2xl font-bold text-emerald-400">
                {result.legitimate_count.toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-4">
              <div className="text-[10px] uppercase tracking-wider text-amber-300/80">
                Elevated Risk
              </div>
              <div className="mt-1.5 font-digital text-2xl font-bold text-amber-400">
                {result.elevated_risk_count.toLocaleString()}
              </div>
            </div>
            <div className="col-span-2 lg:col-span-1 rounded-2xl border border-white/[0.06] bg-[#15171C] p-4">
              <div className="text-[10px] uppercase tracking-wider text-[#6E7585]">
                Fraud Rate / Time
              </div>
              <div className="mt-1.5 font-digital text-2xl font-bold text-cyan-300">
                {formatPercentValue(result.fraud_percentage, 2)}
              </div>
              <div className="text-[10px] font-mono text-[#5A606D] tabular-nums">
                {result.processing_time_ms.toFixed(1)} ms
              </div>
            </div>
          </section>

          {/* Charts */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5">
              <h3 className="text-xs font-semibold text-[#F4F5F7]">
                Classification Distribution
              </h3>
              <p className="text-[11px] text-[#6E7585] mb-3">
                Breakdown across risk tiers
              </p>
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {chartBreakdown.map((entry) => (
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
              </div>
              <div className="flex flex-wrap justify-center gap-4 text-[11px] mt-2">
                {chartBreakdown.map((item) => (
                  <span key={item.name} className="flex items-center gap-1.5 text-[#B8BECB]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    {item.name}:{" "}
                    <strong className="font-mono text-[#F4F5F7] tabular-nums">
                      {item.value.toLocaleString()}
                    </strong>
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5">
              <h3 className="text-xs font-semibold text-[#F4F5F7]">
                Fraud Probability Histogram
              </h3>
              <p className="text-[11px] text-[#6E7585] mb-3">
                Distribution of XGBoost predicted probabilities
              </p>
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={probabilityHistogram}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(255,255,255,0.05)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="bucket"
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
                    <Bar dataKey="count" name="Transactions" radius={[5, 5, 0, 0]}>
                      {probabilityHistogram.map((entry) => (
                        <Cell key={entry.bucket} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Transaction Results Table */}
          <section className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-[#F4F5F7]">
                  Transaction-Level Predictions
                </h3>
                <p className="text-[11px] text-[#6E7585] tabular-nums">
                  Showing {filteredRows.length.toLocaleString()} of{" "}
                  {result.total_transactions.toLocaleString()} rows
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedFile && (
                  <button
                    type="button"
                    disabled={isDownloadingFull}
                    onClick={handleDownloadFullCsv}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/30 bg-[#1B2230] px-3.5 py-1.5 text-xs font-medium text-[#E4E7EC] transition hover:border-cyan-400/50 hover:text-white disabled:opacity-50"
                  >
                    {isDownloadingFull ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                    ) : (
                      <Download className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                    Download Full CSV
                  </button>
                )}
                <button
                  type="button"
                  disabled={filteredRows.length === 0}
                  onClick={() =>
                    exportPredictionRowsToCsv(
                      filteredRows,
                      `${result.filename.replace(/\.csv$/i, "")}_filtered_predictions.csv`,
                      result.threshold
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0D0F12] px-3.5 py-1.5 text-xs font-medium text-[#C8CDD8] transition hover:border-white/[0.16] hover:text-white disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export View
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5A606D]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search row #, label, risk..."
                  className="w-full rounded-xl border border-white/[0.07] bg-[#0D0F12] pl-8 pr-3 py-2 text-xs text-[#F4F5F7] placeholder:text-[#5A606D] focus:border-cyan-500/50 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2">
                <Filter className="h-3.5 w-3.5 text-[#5A606D] shrink-0" />
                <select
                  aria-label="Filter by classification"
                  value={labelFilter}
                  onChange={(e) => {
                    setLabelFilter(e.target.value as "ALL" | PredictionLabel);
                    setCurrentPage(1);
                  }}
                  className="w-full bg-transparent text-xs text-[#E4E7EC] focus:outline-none"
                >
                  <option value="ALL" className="bg-[#101215]">
                    All Classifications
                  </option>
                  <option value="Fraudulent" className="bg-[#101215]">
                    Fraudulent Only
                  </option>
                  <option value="Legitimate" className="bg-[#101215]">
                    Legitimate Only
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
                    setCurrentPage(1);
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

              <select
                aria-label="Sort rows"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(
                    e.target.value as "row_asc" | "prob_desc" | "prob_asc"
                  );
                  setCurrentPage(1);
                }}
                className="rounded-xl border border-white/[0.07] bg-[#0D0F12] px-3 py-2 text-xs text-[#E4E7EC] focus:border-cyan-500/50 focus:outline-none"
              >
                <option value="row_asc" className="bg-[#101215]">
                  Sort: Row Order
                </option>
                <option value="prob_desc" className="bg-[#101215]">
                  Sort: Highest Probability
                </option>
                <option value="prob_asc" className="bg-[#101215]">
                  Sort: Lowest Probability
                </option>
              </select>
            </div>

            {filteredRows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.07] bg-[#0D0F12]/70 p-8 text-center text-xs text-[#6E7585]">
                No transactions match the current search and filter criteria.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[#6E7585]">
                        <th className="py-2.5 pr-4 font-medium">Row #</th>
                        <th className="py-2.5 pr-4 font-medium">Classification</th>
                        <th className="py-2.5 pr-4 font-medium">Risk Tier</th>
                        <th className="py-2.5 pr-4 font-medium">Fraud Probability</th>
                        <th className="py-2.5 font-medium w-44">Score Meter</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {paginatedRows.map((row) => {
                        const pct = Math.min(100, row.fraud_probability * 100);
                        return (
                          <tr
                            key={row.row_index}
                            className="hover:bg-white/[0.02] transition-colors"
                          >
                            <td className="py-2.5 pr-4 font-mono text-[#9096A2] tabular-nums">
                              #{row.row_index}
                            </td>
                            <td className="py-2.5 pr-4">
                              <ClassificationBadge label={row.prediction_label} />
                            </td>
                            <td className="py-2.5 pr-4">
                              <RiskLevelBadge level={row.risk_level} />
                            </td>
                            <td className="py-2.5 pr-4 font-mono font-medium text-[#F4F5F7] tabular-nums">
                              {formatProbabilityPercent(row.fraud_probability, 2)}
                            </td>
                            <td className="py-2.5">
                              <div className="h-1.5 w-full rounded-full bg-[#0D0F12] overflow-hidden">
                                <div
                                  className={`h-full ${
                                    row.prediction === 1
                                      ? "bg-red-500"
                                      : row.risk_level === "Elevated Risk"
                                        ? "bg-amber-400"
                                        : "bg-emerald-500"
                                  }`}
                                  style={{ width: `${Math.max(2, pct)}%` }}
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06] text-xs text-[#6E7585]">
                  <span className="font-mono tabular-nums">
                    Page {safePage} of {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setCurrentPage((p) => Math.min(totalPages, p + 1))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0D0F12] px-2.5 py-1 text-[#C8CDD8] hover:border-white/[0.14] disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}
    </motion.div>
  );
}
