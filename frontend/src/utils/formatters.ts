import type { TransactionPredictionRow } from "../types/api";

export function formatProbabilityPercent(prob: number, decimals = 2): string {
  return `${(prob * 100).toFixed(decimals)}%`;
}

export function formatPercentValue(pct: number, decimals = 2): string {
  return `${pct.toFixed(decimals)}%`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function exportPredictionRowsToCsv(
  rows: TransactionPredictionRow[],
  filename: string,
  threshold: number
): void {
  const headers = [
    "row_index",
    "fraud_probability",
    "fraud_percentage",
    "prediction",
    "prediction_label",
    "risk_level",
    "decision_threshold",
  ];

  const lines = [
    headers.join(","),
    ...rows.map((row) =>
      [
        row.row_index,
        row.fraud_probability,
        row.fraud_percentage,
        row.prediction,
        `"${row.prediction_label}"`,
        `"${row.risk_level}"`,
        threshold,
      ].join(",")
    ),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  triggerBlobDownload(blob, filename);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function parseFeatureImportText(
  rawText: string,
  expectedFeatures: string[]
): { values: Record<string, string> } | { error: string } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { error: "Paste a JSON object or CSV row of 30 numeric values." };
  }

  // Try JSON object first
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const source =
        parsed &&
        typeof parsed === "object" &&
        "features" in parsed &&
        parsed.features &&
        typeof parsed.features === "object"
          ? (parsed.features as Record<string, unknown>)
          : parsed;

      if (!source || typeof source !== "object" || Array.isArray(source)) {
        return { error: "JSON must be an object mapping feature names to numbers." };
      }

      const values: Record<string, string> = {};
      const missing: string[] = [];
      for (const feature of expectedFeatures) {
        const rawVal = source[feature];
        if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
          values[feature] = String(rawVal);
        } else if (typeof rawVal === "string" && rawVal.trim() !== "" && Number.isFinite(Number(rawVal))) {
          values[feature] = rawVal.trim();
        } else {
          missing.push(feature);
        }
      }

      if (missing.length > 0) {
        return {
          error: `JSON is missing or has invalid numbers for: ${missing.slice(0, 6).join(", ")}${missing.length > 6 ? "..." : ""}`,
        };
      }
      return { values };
    } catch {
      return { error: "Invalid JSON syntax." };
    }
  }

  // Try 1 or 2 line CSV/whitespace separated values
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let dataTokens: string[] = [];
  let headerTokens: string[] | null = null;

  const splitLine = (line: string) =>
    line.includes(",")
      ? line.split(",").map((s) => s.trim())
      : line.split(/[\t\s]+/).map((s) => s.trim());

  if (lines.length === 1) {
    dataTokens = splitLine(lines[0]);
  } else if (lines.length === 2) {
    headerTokens = splitLine(lines[0]);
    dataTokens = splitLine(lines[1]);
  } else {
    return {
      error: "Paste either a single data row (30 values) or a 2-line header + row snippet.",
    };
  }

  if (dataTokens.length !== expectedFeatures.length) {
    return {
      error: `Expected ${expectedFeatures.length} values, found ${dataTokens.length}.`,
    };
  }

  const values: Record<string, string> = {};
  if (headerTokens) {
    if (headerTokens.length !== expectedFeatures.length) {
      return {
        error: `Header row has ${headerTokens.length} columns; expected ${expectedFeatures.length}.`,
      };
    }
    const headerIndex = new Map<string, number>();
    headerTokens.forEach((h, i) => headerIndex.set(h, i));
    for (const feature of expectedFeatures) {
      const idx = headerIndex.get(feature);
      if (idx === undefined) {
        return { error: `Header row is missing feature '${feature}'.` };
      }
      const token = dataTokens[idx];
      if (!token || !Number.isFinite(Number(token))) {
        return { error: `Feature '${feature}' has non-numeric value '${token}'.` };
      }
      values[feature] = token;
    }
    return { values };
  }

  for (let i = 0; i < expectedFeatures.length; i += 1) {
    const token = dataTokens[i];
    if (!token || !Number.isFinite(Number(token))) {
      return {
        error: `Value #${i + 1} (${expectedFeatures[i]}) is not a finite number: '${token}'.`,
      };
    }
    values[expectedFeatures[i]] = token;
  }

  return { values };
}
