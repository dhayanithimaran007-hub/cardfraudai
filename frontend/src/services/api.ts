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

const RAW_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.trim() ||
  "http://localhost:8000";

export const API_BASE_URL = RAW_BASE_URL.replace(/\/+$/, "");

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

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
  let message = `Request failed with status ${res.status}`;
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      message = body.detail;
    }
  } catch {
    // Keep fallback status message when response body is not JSON
  }
  return new ApiClientError(message, res.status);
}

async function requestJson<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body && !(init.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiClientError(
      `Unable to reach SentinelAI backend at ${API_BASE_URL}. Verify the FastAPI server is running.`,
      0
    );
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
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
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}/api/predict/csv`);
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
        } catch {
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
      reject(new ApiClientError(message, xhr.status));
    };

    xhr.onerror = () => {
      reject(
        new ApiClientError(
          `Network error while uploading CSV to ${API_BASE_URL}. Verify the FastAPI server is running.`,
          0
        )
      );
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
  const formData = new FormData();
  formData.append("file", file);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/predict/csv/download`, {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new ApiClientError(
      `Unable to reach SentinelAI backend at ${API_BASE_URL}.`,
      0
    );
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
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
