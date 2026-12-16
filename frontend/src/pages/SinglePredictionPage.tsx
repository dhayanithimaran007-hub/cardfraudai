import { useEffect, useMemo, useState, type FormEvent } from "react";
import { motion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  ClipboardPaste,
  Database,
  Loader2,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ClassificationBadge, RiskLevelBadge } from "../components/StatusBadges";
import {
  ApiClientError,
  fetchFeatures,
  submitSinglePrediction,
} from "../services/api";
import type {
  FeatureDescriptor,
  SinglePredictionResponse,
} from "../types/api";
import {
  formatProbabilityPercent,
  formatTimestamp,
  parseFeatureImportText,
} from "../utils/formatters";

interface SinglePredictionPageProps {
  onPredictionCompleted: () => void;
}

export function SinglePredictionPage({
  onPredictionCompleted,
}: SinglePredictionPageProps) {
  const [features, setFeatures] = useState<string[]>([]);
  const [descriptors, setDescriptors] = useState<FeatureDescriptor[]>([]);
  const [loadingFeatures, setLoadingFeatures] = useState(true);
  const [featureError, setFeatureError] = useState<string | null>(null);

  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SinglePredictionResponse | null>(null);

  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);

  const loadFeatureSchema = async (signal?: AbortSignal) => {
    setLoadingFeatures(true);
    setFeatureError(null);
    try {
      const response = await fetchFeatures(signal);
      setFeatures(response.features);
      setDescriptors(response.details);
      setValues((prev) => {
        const next: Record<string, string> = {};
        for (const name of response.features) {
          next[name] = prev[name] ?? "";
        }
        return next;
      });
    } catch (err) {
      if (signal?.aborted) return;
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to load feature schema from backend.";
      setFeatureError(msg);
    } finally {
      if (!signal?.aborted) {
        setLoadingFeatures(false);
      }
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void loadFeatureSchema(controller.signal);
    return () => controller.abort();
  }, []);

  const descriptorByName = useMemo(() => {
    const map = new Map<string, FeatureDescriptor>();
    descriptors.forEach((d) => map.set(d.name, d));
    return map;
  }, [descriptors]);

  const scalarFeatures = useMemo(
    () =>
      features.filter(
        (name) => descriptorByName.get(name)?.kind === "scaled_numeric"
      ),
    [features, descriptorByName]
  );

  const pcaFeatures = useMemo(
    () =>
      features.filter(
        (name) => descriptorByName.get(name)?.kind !== "scaled_numeric"
      ),
    [features, descriptorByName]
  );

  const handleFieldChange = (name: string, nextValue: string) => {
    setValues((prev) => ({ ...prev, [name]: nextValue }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      });
    }
    if (submitError) setSubmitError(null);
  };

  const handleReset = () => {
    const cleared: Record<string, string> = {};
    for (const name of features) {
      cleared[name] = "";
    }
    setValues(cleared);
    setFieldErrors({});
    setSubmitError(null);
    setResult(null);
    setPasteInput("");
    setPasteError(null);
  };

  const handleFillEmptyZeros = () => {
    setValues((prev) => {
      const next = { ...prev };
      for (const name of features) {
        if (!next[name] || next[name].trim() === "") {
          next[name] = "0";
        }
      }
      return next;
    });
    setFieldErrors({});
    setSubmitError(null);
  };

  const handleApplyPastedRow = () => {
    const parsed = parseFeatureImportText(pasteInput, features);
    if ("error" in parsed) {
      setPasteError(parsed.error);
      return;
    }
    setValues(parsed.values);
    setFieldErrors({});
    setSubmitError(null);
    setPasteError(null);
    setShowPasteBox(false);
    setPasteInput("");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (features.length === 0) return;

    const nextErrors: Record<string, string> = {};
    const numericPayload: Record<string, number> = {};

    for (const name of features) {
      const raw = (values[name] ?? "").trim();
      if (!raw) {
        nextErrors[name] = "Required";
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        nextErrors[name] = "Invalid";
        continue;
      }
      numericPayload[name] = num;
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError(
        `Please provide finite numeric values for all ${Object.keys(nextErrors).length} highlighted feature(s).`
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const prediction = await submitSinglePrediction(numericPayload);
      setResult(prediction);
      onPredictionCompleted();
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
            ? err.message
            : "Prediction request failed.";
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const renderFeatureInput = (name: string) => {
    const hasError = Boolean(fieldErrors[name]);
    const isScalar = descriptorByName.get(name)?.kind === "scaled_numeric";
    return (
      <div key={name} className="space-y-1">
        <label
          htmlFor={`feature-${name}`}
          className="flex items-center justify-between text-[11px] font-medium text-[#9096A2]"
        >
          <span className="font-mono text-[#D1D5DF]">{name}</span>
          {hasError && (
            <span className="text-[10px] text-red-400">{fieldErrors[name]}</span>
          )}
        </label>
        <input
          id={`feature-${name}`}
          type="text"
          inputMode="decimal"
          value={values[name] ?? ""}
          onChange={(e) => handleFieldChange(name, e.target.value)}
          placeholder={isScalar ? "0.0000" : "0.0"}
          className={`w-full rounded-xl border bg-[#0D0F12] px-2.5 py-2 font-mono text-xs text-[#F4F5F7] placeholder:text-[#454A57] transition focus:outline-none focus:ring-1 tabular-nums ${
            hasError
              ? "border-red-500/60 focus:border-red-400 focus:ring-red-500/30"
              : "border-white/[0.07] focus:border-cyan-500/60 focus:ring-cyan-500/20"
          }`}
        />
      </div>
    );
  };

  if (loadingFeatures) {
    return (
      <div className="rounded-2xl border border-white/[0.06] bg-[#15171C] p-10 text-center">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-cyan-400" />
        <p className="mt-3 text-xs text-[#9096A2]">
          Loading 30-feature schema from <code>/api/features</code>...
        </p>
      </div>
    );
  }

  if (featureError) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/[0.07] p-6 text-center">
        <AlertCircle className="mx-auto h-7 w-7 text-red-400" />
        <h2 className="mt-3 text-sm font-semibold text-red-100">
          Unable to Load Feature Schema
        </h2>
        <p className="mt-1 text-xs text-red-200/80">{featureError}</p>
        <button
          type="button"
          onClick={() => void loadFeatureSchema()}
          className="mt-4 rounded-xl border border-red-400/35 bg-red-500/15 px-4 py-2 text-xs font-medium text-red-100 hover:bg-red-500/25"
        >
          Retry
        </button>
      </div>
    );
  }

  const probabilityPct = result ? result.fraud_probability * 100 : 0;
  const thresholdPct = result ? result.threshold * 100 : 50;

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
            Single Transaction Scoring
          </h1>
          <p className="text-xs text-[#6E7585]">
            Evaluate one 30-feature vector against the live XGBoost model.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Form Card */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-8 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
            <div>
              <h2 className="text-xs font-semibold text-[#F4F5F7]">
                Input Feature Vector ({features.length} Features)
              </h2>
              <p className="text-[11px] text-[#6E7585]">
                Dynamically generated from <code>/api/features</code>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPasteBox((prev) => !prev);
                  setPasteError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0D0F12] px-3 py-1.5 text-xs font-medium text-[#C8CDD8] transition hover:border-cyan-500/40 hover:text-white"
              >
                <ClipboardPaste className="h-3.5 w-3.5 text-cyan-400" />
                Paste CSV / JSON Row
              </button>
              <button
                type="button"
                onClick={handleFillEmptyZeros}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0D0F12] px-3 py-1.5 text-xs font-medium text-[#C8CDD8] transition hover:border-white/[0.16] hover:text-white"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#9096A2]" />
                Zero-Fill Empty
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0D0F12] px-3 py-1.5 text-xs font-medium text-[#9096A2] transition hover:border-white/[0.16] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>
          </div>

          {showPasteBox && (
            <div className="rounded-xl border border-cyan-500/25 bg-[#0D0F12] p-4 space-y-3">
              <div className="text-xs font-medium text-[#E4E7EC]">
                Paste a 30-feature JSON object or comma-separated CSV row
              </div>
              <textarea
                rows={3}
                value={pasteInput}
                onChange={(e) => setPasteInput(e.target.value)}
                placeholder='{"Time": 0.12, "V1": -1.35, ...} or 30 comma-separated numbers'
                className="w-full rounded-xl border border-white/[0.08] bg-[#090A0C] p-2.5 font-mono text-xs text-[#F4F5F7] placeholder:text-[#454A57] focus:border-cyan-500/50 focus:outline-none"
              />
              {pasteError && (
                <div className="text-xs text-red-400">{pasteError}</div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasteBox(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-[#8A909E] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyPastedRow}
                  className="rounded-xl bg-[#242834] border border-white/[0.1] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#2E3342]"
                >
                  Populate Fields
                </button>
              </div>
            </div>
          )}

          {scalarFeatures.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#9096A2]">
                  Scaled Transaction Fields
                </h3>
                <span className="text-[11px] text-[#5A606D]">
                  Standardized dataset features
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {scalarFeatures.map(renderFeatureInput)}
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#9096A2]">
                Anonymized PCA Components (V1–V28)
              </h3>
              <span className="text-[11px] text-[#5A606D]">
                Principal component columns
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 gap-2.5">
              {pcaFeatures.map(renderFeatureInput)}
            </div>
          </div>

          {submitError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/[0.08] px-4 py-3 text-xs text-red-200 flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
            <span className="text-[11px] text-[#6E7585]">
              Features are ordered automatically to match{" "}
              <code>feature_columns.json</code>.
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-[#1B2230] px-5 py-2.5 text-xs font-semibold text-[#F4F5F7] transition hover:border-cyan-400/60 hover:bg-[#222B3C] disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
                  Scoring Transaction...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5 text-cyan-400" />
                  Run Fraud Prediction
                </>
              )}
            </button>
          </div>
        </form>

        {/* Verdict Column */}
        <aside className="xl:col-span-4 rounded-2xl border border-white/[0.06] bg-[#15171C] p-5 sm:p-6 space-y-5 sticky top-20">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold text-[#F4F5F7]">
                Risk Evaluation Verdict
              </h2>
              <p className="text-[11px] text-[#6E7585]">
                Output from <code>POST /api/predict</code>
              </p>
            </div>
          </div>

          {!result ? (
            <div className="rounded-xl border border-dashed border-white/[0.08] bg-[#0D0F12]/70 p-8 text-center">
              <ShieldCheck className="mx-auto h-8 w-8 text-[#454A57] mb-3" />
              <div className="text-xs font-medium text-[#D1D5DF]">
                Awaiting Transaction Vector
              </div>
              <p className="mt-1 text-[11px] text-[#6E7585]">
                Enter all 30 numeric inputs and submit to compute fraud probability and
                risk classification.
              </p>
            </div>
          ) : (
            <motion.div
              key={result.request_id}
              initial={{ opacity: 0, scale: 0.99 }}
              animate={{ opacity: 1, scale: 1 }}
              className="space-y-4"
            >
              <div
                className={`rounded-2xl border p-4 ${
                  result.prediction === 1
                    ? "border-red-500/35 bg-red-500/[0.07]"
                    : result.risk_level === "Elevated Risk"
                      ? "border-amber-500/35 bg-amber-500/[0.07]"
                      : "border-emerald-500/35 bg-emerald-500/[0.07]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-[#B8BECB]">
                    Fraud Probability
                  </span>
                  {result.prediction === 1 ? (
                    <ShieldAlert className="h-4 w-4 text-red-400" />
                  ) : (
                    <ShieldCheck
                      className={`h-4 w-4 ${
                        result.risk_level === "Elevated Risk"
                          ? "text-amber-400"
                          : "text-emerald-400"
                      }`}
                    />
                  )}
                </div>

                <div className="mt-2 font-digital text-3xl sm:text-4xl font-bold text-white">
                  {formatProbabilityPercent(result.fraud_probability, 2)}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <ClassificationBadge label={result.prediction_label} />
                  <RiskLevelBadge level={result.risk_level} />
                </div>
              </div>

              {/* Persistence Status */}
              {result.persisted ? (
                <div className="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2 text-[11px] text-emerald-300">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Database className="h-3.5 w-3.5" />
                    Persisted to Supabase
                  </span>
                  <span className="font-mono text-[10px] text-emerald-300/80">
                    {result.processing_time_ms.toFixed(1)} ms
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] px-3.5 py-2.5 text-[11px] text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400 mt-0.5" />
                  <div>
                    <div className="font-semibold text-amber-300">
                      Not Saved to Supabase
                    </div>
                    <div className="text-amber-200/80 mt-0.5">
                      {result.persistence_error ||
                        "Database persistence is unavailable."}
                    </div>
                  </div>
                </div>
              )}

              {/* Risk Meter */}
              <div className="rounded-xl border border-white/[0.05] bg-[#0D0F12] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-[#9096A2]">
                  <span>Probability vs Threshold</span>
                  <span className="font-mono tabular-nums">
                    Cutoff {thresholdPct.toFixed(0)}%
                  </span>
                </div>
                <div className="relative h-2.5 w-full rounded-full bg-[#1C1F26] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      result.prediction === 1
                        ? "bg-red-500"
                        : result.risk_level === "Elevated Risk"
                          ? "bg-amber-400"
                          : "bg-emerald-500"
                    }`}
                    style={{ width: `${Math.min(100, Math.max(2, probabilityPct))}%` }}
                  />
                  <div
                    title={`Decision Threshold (${thresholdPct.toFixed(0)}%)`}
                    className="absolute top-0 bottom-0 w-0.5 bg-white/80"
                    style={{ left: `${thresholdPct}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[10px] text-[#5A606D] tabular-nums">
                  <span>0%</span>
                  <span>Elevated {(result.elevated_threshold * 100).toFixed(0)}%</span>
                  <span>100%</span>
                </div>
              </div>

              <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.05] bg-[#0D0F12] px-3.5 text-xs">
                <div className="flex justify-between py-2.5">
                  <dt className="text-[#6E7585]">Predicted Class</dt>
                  <dd className="font-mono font-medium text-[#E4E7EC]">
                    {result.prediction} ({result.prediction_label})
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[#6E7585]">Decision Threshold</dt>
                  <dd className="font-mono text-[#D1D5DF] tabular-nums">
                    {(result.threshold * 100).toFixed(2)}%
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[#6E7585]">Request ID</dt>
                  <dd className="font-mono text-[#9096A2]">{result.request_id}</dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-[#6E7585]">Scored At</dt>
                  <dd className="font-mono text-[#9096A2]">
                    {formatTimestamp(result.timestamp)}
                  </dd>
                </div>
              </dl>
            </motion.div>
          )}
        </aside>
      </div>
    </motion.div>
  );
}
