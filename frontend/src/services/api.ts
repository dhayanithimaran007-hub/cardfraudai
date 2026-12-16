import type {
  AnalyticsSummaryResponse,
  BatchDetailResponse,
  BatchPredictionResponse,
  CsvPredictionResponse,
  FeaturesResponse,
  HealthResponse,
  PaginatedBatchesResponse,
  PaginatedHistoryResponse,
  PredictionHistoryRecord,
  RiskLevel,
  SinglePredictionResponse,
} from "../types/api";

const PRODUCTION_FALLBACK_API_URL = "https://cardfraudai.onrender.com";
const LOCAL_FALLBACK_API_URL = "http://localhost:8000";
const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;

function resolveApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, "");
  }
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1")
  ) {
    return LOCAL_FALLBACK_API_URL;
  }
  return PRODUCTION_FALLBACK_API_URL;
}

export const API_BASE_URL = resolveApiBaseUrl();

export class ApiClientError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.detail = message;
  }
}

function logApiFailure(
  method: string,
  path: string,
  status: number,
  reason: string,
  rawError?: unknown
): void {
  console.error("[SentinelAI API]", {
    method,
    url: `${API_BASE_URL}${path}`,
    status,
    reason,
    origin: typeof window !== "undefined" ? window.location.origin : "ssr",
    error: rawError instanceof Error ? rawError.message : rawError,
  });
}

async function parseErrorResponse(
  res: Response,
  method: string,
  path: string
): Promise<ApiClientError> {
  let message = `Request failed with status ${res.status}`;
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      message = body.detail;
    }
  } catch {
    // Keep fallback status message when response body is not JSON
  }
  logApiFailure(method, path, res.status, message);
  return new ApiClientError(message, res.status);
}

async function requestJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const externalSignal = init?.signal;
  const timeoutController = externalSignal ? null : new AbortController();
  const timeoutId = timeoutController
    ? window.setTimeout(() => timeoutController.abort(), DEFAULT_REQUEST_TIMEOUT_MS)
    : null;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      signal: externalSignal ?? timeoutController?.signal,
      headers: {
        Accept: "application/json",
        ...(init?.body && !(init.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...init?.headers,
      },
    });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err;
    }
    const isTimeout =
      timeoutController?.signal.aborted ||
      (err instanceof DOMException && err.name === "AbortError");
    const reason = isTimeout
      ? `Request to ${API_BASE_URL}${path} timed out after ${DEFAULT_REQUEST_TIMEOUT_MS / 1000}s (backend may be waking from cold start).`
      : `Unable to reach SentinelAI backend at ${API_BASE_URL} (network or CORS failure from ${
          typeof window !== "undefined" ? window.location.origin : "client"
        }).`;
    logApiFailure(method, path, 0, reason, err);
    throw new ApiClientError(reason, 0);
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, method, path);
  }

  return (await response.json()) as T;
}

export async function fetchHealth(
  signal?: AbortSignal,
  probe = false
): Promise<{ health: HealthResponse; latencyMs: number }> {
  const started = performance.now();
  const path = probe ? "/api/health?probe=true" : "/api/health";
  const health = await requestJson<HealthResponse>(path, { signal });
  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  return { health, latencyMs };
}

export function fetchFeatures(signal?: AbortSignal): Promise<FeaturesResponse> {
  return requestJson<FeaturesResponse>("/api/features", { signal });
}

export function submitSinglePrediction(
  features: Record<string, number>
): Promise<SinglePredictionResponse> {
  return requestJson<SinglePredictionResponse>("/api/predict", {
    method: "POST",
    body: JSON.stringify({ features }),
  });
}

export function submitBatchPrediction(
  transactions: Record<string, number>[]
): Promise<BatchPredictionResponse> {
  return requestJson<BatchPredictionResponse>("/api/predict/batch", {
    method: "POST",
    body: JSON.stringify({ transactions }),
  });
}

export function submitCsvPrediction(
  file: File,
  onProgress?: (percent: number) => void
): Promise<CsvPredictionResponse> {
  return new Promise((resolve, reject) => {
    const path = "/api/predict/csv";
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}${path}`);
    xhr.timeout = DEFAULT_REQUEST_TIMEOUT_MS * 2;
    xhr.setRequestHeader("Accept", "application/json");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as CsvPredictionResponse);
        } catch (err) {
          logApiFailure("POST", path, xhr.status, "Invalid JSON response", err);
          reject(new ApiClientError("Invalid JSON response from server.", xhr.status));
        }
        return;
      }

      let message = `CSV prediction failed with status ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { detail?: unknown };
        if (typeof parsed.detail === "string" && parsed.detail.trim()) {
          message = parsed.detail;
        }
      } catch {
        // Keep fallback
      }
      logApiFailure("POST", path, xhr.status, message);
      reject(new ApiClientError(message, xhr.status));
    };

    xhr.onerror = () => {
      const reason = `Network or CORS error while uploading CSV to ${API_BASE_URL}.`;
      logApiFailure("POST", path, 0, reason);
      reject(new ApiClientError(reason, 0));
    };

    xhr.ontimeout = () => {
      const reason = `CSV upload to ${API_BASE_URL} timed out.`;
      logApiFailure("POST", path, 0, reason);
      reject(new ApiClientError(reason, 0));
    };

    const formData = new FormData();
    formData.append("file", file);
    xhr.send(formData);
  });
}

export async function downloadCsvFromBackend(file: File): Promise<{
  blob: Blob;
  filename: string;
}> {
  const path = "/api/predict/csv/download";
  const formData = new FormData();
  formData.append("file", file);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      body: formData,
    });
  } catch (err) {
    const reason = `Unable to reach SentinelAI backend at ${API_BASE_URL} (network or CORS failure).`;
    logApiFailure("POST", path, 0, reason, err);
    throw new ApiClientError(reason, 0);
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, "POST", path);
  }

  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || "sentinelai_predictions.csv";
  const blob = await response.blob();
  return { blob, filename };
}

export function fetchAnalyticsSummary(
  signal?: AbortSignal
): Promise<AnalyticsSummaryResponse> {
  return requestJson<AnalyticsSummaryResponse>("/api/analytics/summary", {
    signal,
  });
}

export interface HistoryQueryParams {
  page?: number;
  page_size?: number;
  start_date?: string;
  end_date?: string;
  source?: "single" | "batch";
  risk_level?: RiskLevel;
  prediction?: 0 | 1;
}

export function fetchHistory(
  params: HistoryQueryParams = {},
  signal?: AbortSignal
): Promise<PaginatedHistoryResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  if (params.start_date) qs.set("start_date", params.start_date);
  if (params.end_date) qs.set("end_date", params.end_date);
  if (params.source) qs.set("source", params.source);
  if (params.risk_level) qs.set("risk_level", params.risk_level);
  if (params.prediction !== undefined) qs.set("prediction", String(params.prediction));

  const query = qs.toString();
  return requestJson<PaginatedHistoryResponse>(
    `/api/history${query ? `?${query}` : ""}`,
    { signal }
  );
}

export function fetchPredictionById(
  predictionId: string,
  signal?: AbortSignal
): Promise<PredictionHistoryRecord> {
  return requestJson<PredictionHistoryRecord>(
    `/api/history/${encodeURIComponent(predictionId)}`,
    { signal }
  );
}

export interface BatchesQueryParams {
  page?: number;
  page_size?: number;
  start_date?: string;
  end_date?: string;
}

export function fetchBatches(
  params: BatchesQueryParams = {},
  signal?: AbortSignal
): Promise<PaginatedBatchesResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  if (params.start_date) qs.set("start_date", params.start_date);
  if (params.end_date) qs.set("end_date", params.end_date);

  const query = qs.toString();
  return requestJson<PaginatedBatchesResponse>(
    `/api/batches${query ? `?${query}` : ""}`,
    { signal }
  );
}

export function fetchBatchDetails(
  batchId: string,
  params: {
    page?: number;
    page_size?: number;
    risk_level?: RiskLevel;
    prediction?: 0 | 1;
  } = {},
  signal?: AbortSignal
): Promise<BatchDetailResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  if (params.risk_level) qs.set("risk_level", params.risk_level);
  if (params.prediction !== undefined) qs.set("prediction", String(params.prediction));

  const query = qs.toString();
  return requestJson<BatchDetailResponse>(
    `/api/batches/${encodeURIComponent(batchId)}${query ? `?${query}` : ""}`,
    { signal }
  );
}
