export type RiskLevel = "Low Risk" | "Elevated Risk" | "High Risk";
export type PredictionLabel = "Legitimate" | "Fraudulent";
export type DatabaseStatus = "connected" | "unconfigured" | "unavailable";

export interface ModelBenchmarkMetrics {
  precision: number;
  recall: number;
  f1_score: number;
  accuracy: number;
  average_precision: number;
  dataset: string;
}

export interface HealthResponse {
  status: "healthy" | "degraded";
  service: string;
  version: string;
  model_loaded: boolean;
  model_type: string | null;
  model_version: string;
  feature_count: number;
  decision_threshold: number;
  elevated_risk_threshold: number;
  uptime_seconds: number;
  database_configured: boolean;
  database_connected: boolean;
  database_status: DatabaseStatus;
  database_latency_ms?: number | null;
  database_last_connected_at?: string | null;
  database_error: string | null;
  model_metrics: ModelBenchmarkMetrics;
}

export interface FeatureDescriptor {
  name: string;
  index: number;
  kind: "scaled_numeric" | "pca_component";
}

export interface FeaturesResponse {
  features: string[];
  count: number;
  details: FeatureDescriptor[];
}

export interface SinglePredictionResponse {
  request_id: string;
  fraud_probability: number;
  fraud_percentage: number;
  prediction: 0 | 1;
  prediction_label: PredictionLabel;
  risk_level: RiskLevel;
  threshold: number;
  elevated_threshold: number;
  processing_time_ms: number;
  model_version: string;
  persisted: boolean;
  persistence_error: string | null;
  timestamp: string;
}

export interface TransactionPredictionRow {
  row_index: number;
  fraud_probability: number;
  fraud_percentage: number;
  prediction: 0 | 1;
  prediction_label: PredictionLabel;
  risk_level: RiskLevel;
}

export interface BatchPredictionResponse {
  request_id: string;
  total_transactions: number;
  fraud_count: number;
  legitimate_count: number;
  elevated_risk_count: number;
  fraud_percentage: number;
  threshold: number;
  elevated_threshold: number;
  processing_time_ms: number;
  persisted: boolean;
  persistence_error: string | null;
  timestamp: string;
  predictions: TransactionPredictionRow[];
}

export interface CsvPredictionResponse extends BatchPredictionResponse {
  batch_id: string;
  filename: string;
}

export interface ActivityRecord {
  id: string;
  timestamp: string;
  source: "single" | "batch" | "csv";
  transaction_count: number;
  fraud_count: number;
  legitimate_count: number;
  elevated_risk_count: number;
  fraud_percentage: number;
  max_fraud_probability: number;
  avg_fraud_probability: number;
  prediction_label: string;
  risk_level: RiskLevel;
  threshold: number;
  filename: string | null;
}

export interface AnalyticsSummaryResponse {
  total_transactions: number;
  fraudulent_transactions: number;
  legitimate_transactions: number;
  elevated_risk_transactions: number;
  fraud_percentage: number;
  decision_threshold: number;
  total_single_predictions: number;
  total_batch_uploads: number;
  session_started_at: string;
  recent_activity: ActivityRecord[];
}

export interface PredictionHistoryRecord {
  id: string;
  created_at: string;
  prediction: 0 | 1;
  result: PredictionLabel;
  fraud_probability: number;
  risk_level: RiskLevel;
  threshold: number;
  model_version: string;
  processing_time_ms: number;
  source: "single" | "batch";
}

export interface PaginatedHistoryResponse {
  items: PredictionHistoryRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface BatchUploadRecord {
  id: string;
  filename: string;
  uploaded_at: string;
  total_transactions: number;
  fraud_detected: number;
  legitimate: number;
  fraud_rate: number;
  processing_time_ms: number;
}

export interface PaginatedBatchesResponse {
  items: BatchUploadRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface BatchPredictionRecord {
  id: string;
  batch_id: string;
  transaction_number: number;
  prediction: 0 | 1;
  result: PredictionLabel;
  fraud_probability: number;
  risk_level: RiskLevel;
}

export interface BatchDetailResponse {
  batch: BatchUploadRecord;
  predictions: BatchPredictionRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}
