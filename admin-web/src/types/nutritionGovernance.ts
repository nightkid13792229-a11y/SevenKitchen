import type { NutritionProfile } from "./ingredient";

export type NutritionGovernanceSourceType =
  | "USDA"
  | "NZFCD"
  | "CFCT"
  | "SUPPLEMENT_LABEL"
  | "MANUAL";

export type NutritionGovernanceRecordStatus = "ACTIVE" | "DEPRECATED";

export interface AgentProviderSettings {
  purpose?: string;
  provider: "DEEPSEEK";
  enabled: boolean;
  baseUrl: string;
  model: string;
  reviewModel: string;
  apiKeyConfigured: boolean;
  apiKeyLast4?: string | null;
  maxConcurrency: number;
  requestTimeoutMs: number;
  retryCount: number;
}

/** 智谱封面图配置（2026-10-27）：只回末四位 Key，永不回明文 */
export interface ZhipuImageSettings {
  purpose: string;
  provider: "ZHIPU";
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyConfigured: boolean;
  apiKeyLast4: string | null;
  requestTimeoutMs: number;
  updatedAt: string | null;
}

export interface UpdateZhipuImageSettingsPayload {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  requestTimeoutMs?: number;
}

export interface ZhipuImageTestResult {
  ok: boolean;
  provider: string;
  model: string;
  message: string;
}

export interface UpdateAgentProviderSettingsPayload {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  reviewModel?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  maxConcurrency?: number;
  requestTimeoutMs?: number;
  retryCount?: number;
}

export interface AgentSettingsTestResult {
  ok: boolean;
  provider?: string;
  model?: string;
  recommendedAction?: string;
}

export interface NutritionSourceRecord {
  id: string;
  sourceType: NutritionGovernanceSourceType;
  sourceKey: string;
  sourceTitle: string;
  sourceDetail?: Record<string, unknown> | null;
  foodName: string;
  foodNameEn?: string | null;
  dataType?: string | null;
  category?: string | null;
  rawData?: Record<string, unknown>;
  normalizedNutrition?: NutritionProfile | null;
  status?: NutritionGovernanceRecordStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface CfctReviewedSourceSegment {
  kind: "PRIMARY" | "CONTINUATION";
  page: string | number;
  row: string | number;
  rawOcrText: string;
  ocrConfidence?: number | null;
  nutrientKeys?: string[];
}

export interface CfctReviewedSourceRow {
  volume: string;
  page: string | number;
  row: string | number;
  foodName: string;
  category?: string | null;
  foodCode?: string | null;
  ediblePortionPercent?: number | null;
  energyKj?: number | null;
  nutrients: Record<string, number | null | undefined>;
  sourcePdf?: string;
  ocrPage?: string | number;
  ocrLine?: string | number;
  rawOcrText?: string;
  ocrConfidence?: number;
  qualityFlags?: string[];
  reviewStatus?: string;
  sourceSegments?: CfctReviewedSourceSegment[];
  unmappedNutrients?: Record<string, number | null | undefined>;
}

export interface ImportCfctReviewedSourceRowsPayload {
  rows: CfctReviewedSourceRow[];
}

export interface ImportCfctReviewedSourceRowsResult {
  importedCount: number;
  records: NutritionSourceRecord[];
}

export type CfctLocalStructuredLibraryQueue =
  | "full"
  | "auto-ready"
  | "needs-review";

export interface CfctLocalStructuredLibrarySummary {
  generatedAt?: string;
  totalRows?: number;
  autoReadyRows?: number;
  needsReviewRows?: number;
  byVolume?: Record<
    string,
    {
      totalRows: number;
      autoReadyRows: number;
      needsReviewRows: number;
    }
  >;
  qualityFlagCounts?: Record<string, number>;
}

export interface CfctLocalStructuredLibrary {
  queue: CfctLocalStructuredLibraryQueue;
  generatedAt: string | null;
  sourceFile: string;
  summaryFile: string;
  rowCount: number;
  summary: CfctLocalStructuredLibrarySummary;
  rows: CfctReviewedSourceRow[];
}
