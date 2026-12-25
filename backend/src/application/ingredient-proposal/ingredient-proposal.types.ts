import type {
  IngredientProposalAction,
  IngredientProposalSource,
  IngredientProposalStatus,
  IngredientType,
} from '@prisma/client';

export interface SetOrDeltaOps<T = string> {
  add?: T[];
  remove?: T[];
  set?: T[];
}

export interface ProposalProcurementSkuUpsert {
  id?: string;
  name?: string | null;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  purchaseUnit: string;
  packCount?: number;
  netContentPerPack?: number;
  purchaseToBaseRatio?: number;
  packaging?: Record<string, any> | null;
  currentPurchasePrice: number;
  notes?: string | null;
  isDefault?: boolean;
  isActive?: boolean;
  sortOrder?: number;
  sourceScreenshotUrl?: string | null;
}

export interface ProposalRecommendedProductUpsert {
  id?: string;
  name: string;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  purchaseLink?: Record<string, any> | string | null;
  imageUrl?: string | null;
  activeNutrients?: Record<string, any> | null;
  displayUnit?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export interface ProposalNutritionProfileUpsert {
  nutritionFoodId?: string;
  name?: string;
  nameEn?: string | null;
  displayNameZh?: string | null;
  category?: string;
  dataSource?: string;
  externalId?: string | null;
  sourceRecordId?: string | null;
  preparationState?: string | null;
  preparationStateLabel?: string | null;
  ediblePortionLabel?: string | null;
  processingLabel?: string | null;
  isPrimary?: boolean;
  yieldRate?: number;
  notes?: string | null;
  nutritionData?: Record<string, any>;
  /** 局部 patch 营养字段（按顶级对象合并，例如 { macros: { crudeProtein: 23 } }） */
  nutrientPatch?: Record<string, any>;
  defaultSupplementTargets?: any;
}

export interface IngredientProposalPayload {
  // ---- 标量档案字段 ----
  name?: string;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  notes?: string | null;
  baseUnit?: string;
  unitDisplayLabel?: string | null;
  purchaseUnit?: string | null;
  purchaseToBaseRatio?: number | null;
  currentPricePerPurchaseUnit?: number | null;
  procurementStrategy?: string;
  diyEnabled?: boolean;
  procurementEnabled?: boolean;
  supplementRetailEnabled?: boolean;
  inventoryTracked?: boolean;
  weightG?: number | null;
  maxCapacityG?: number | null;
  safetyStock?: number | null;

  // ---- 补剂扩展字段 ----
  physicalForm?: string | null;
  isOilBased?: boolean;
  shelfLifeMonths?: number | null;
  storageCondition?: string | null;
  openedShelfLifeDays?: number | null;
  /** 留空或 null 代表暂不归组（彻底废弃 '__SKIP__' 哨兵） */
  equivalenceGroupId?: string | null;
  equivalencePriority?: number | null;

  // ---- 类型扩展属性 JSON（UPDATE 时浅合并或局部覆盖） ----
  properties?: Record<string, any>;

  // ---- 集合增量 Ops（UPDATE 不丢未提及子项） ----
  tagOps?: SetOrDeltaOps<string>;
  allergenTagOps?: SetOrDeltaOps<string>;
  procurementSkuOps?: {
    upsert?: ProposalProcurementSkuUpsert[];
    deactivateIds?: string[];
  };
  recommendedProductOps?: {
    upsert?: ProposalRecommendedProductUpsert[];
    deactivateIds?: string[];
  };
  nutritionProfileOps?: {
    upsert?: ProposalNutritionProfileUpsert[];
    setPrimaryProfileId?: string;
    removeMappingIds?: string[];
  };
}

export interface IngredientProposalEvidence {
  frontImageUrl?: string | null;
  labelImageUrl?: string | null;
  productUrl?: string | null;
  productName?: string | null;
  servingUnitsPerDose?: number | null;
  labelText?: string | null;
  selectionSnapshot?: Record<string, any> | null;
  sourceRecordIds?: string[];
  notes?: string | null;
  attachments?: Array<{ label: string; url: string }>;
}

export interface IngredientBaseSnapshot {
  ingredient: Record<string, any>;
  tagIds: string[];
  allergenTagIds: string[];
  nutritionFoodMappings: Array<{
    id: string;
    nutritionFoodId: string;
    isPrimary: boolean;
    yieldRate: number;
    preparationState: string | null;
    sharedMappingCount: number;
    updatedAt?: string;
  }>;
  procurementSkuIds: string[];
  recommendedProductIds: string[];
  procurementSkus?: Array<{
    id: string;
    updatedAt: string;
    currentPurchasePrice: number;
    isActive: boolean;
    isDefault: boolean;
  }>;
  recommendedProducts?: Array<{
    id: string;
    updatedAt: string;
    isActive: boolean;
  }>;
  updatedAt: string;
}

export interface ProposalDiffItem {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
  kind: 'SCALAR' | 'PROPERTY' | 'COLLECTION' | 'NUTRITION';
}

export type ProposalCheckLevel = 'BLOCKER' | 'WARNING' | 'IMPACT';

export interface ProposalCheckItem {
  level: ProposalCheckLevel;
  code: string;
  field?: string;
  message: string;
  details?: Record<string, any>;
}

export interface ProposalPreviewResult {
  blockers: ProposalCheckItem[];
  warnings: ProposalCheckItem[];
  impacts: ProposalCheckItem[];
  recipeImpactCount: number;
  hasConcurrencyConflict: boolean;
  conflictFields: string[];
  willForkSharedNutritionFood: boolean;
  willDemoteEquivalenceGroup: {
    groupId: string;
    groupName: string;
    previousStatus: string;
  } | null;
  safeForBatchApprove: boolean;
}

export interface ProposalVerificationCheck {
  code: string;
  label: string;
  ok: boolean;
  severity: 'ERROR' | 'WARN' | 'INFO';
  detail: string;
}

export interface ProposalVerificationReport {
  ok: boolean;
  checkedAt: string;
  checks: ProposalVerificationCheck[];
}

export interface ApproveProposalOptions {
  reviewNote?: string | null;
  forcePriceChange?: boolean;
  confirmForce?: boolean;
  reapproveGroup?: boolean;
  overrideConflict?: boolean;
  requireSafeForBatchApprove?: boolean;
}

export interface CreateIngredientProposalDto {
  action: IngredientProposalAction;
  ingredientType: IngredientType;
  targetIngredientId?: string | null;
  title: string;
  source?: IngredientProposalSource;
  batchKey?: string | null;
  batchTitle?: string | null;
  payload: IngredientProposalPayload;
  rationale?: string | null;
  evidence?: IngredientProposalEvidence | null;
  submitForReview?: boolean;
}

export interface UpdateIngredientProposalDto {
  title?: string;
  batchKey?: string | null;
  batchTitle?: string | null;
  payload?: IngredientProposalPayload;
  rationale?: string | null;
  evidence?: IngredientProposalEvidence | null;
  expectedUpdatedAt?: string;
  submitForReview?: boolean;
}

export interface ListIngredientProposalsQuery {
  status?: IngredientProposalStatus | string;
  action?: IngredientProposalAction | string;
  ingredientType?: IngredientType | string;
  source?: IngredientProposalSource | string;
  batchKey?: string;
  targetIngredientId?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}
