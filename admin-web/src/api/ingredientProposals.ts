import api, { type RequestConfig } from './index'
import type { IngredientType } from '@/types/ingredient'

export type IngredientProposalAction = 'CREATE' | 'UPDATE'
export type IngredientProposalStatus =
  | 'DRAFT'
  | 'PENDING_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'DISCARDED'
export type IngredientProposalSource =
  | 'EXTERNAL_AGENT'
  | 'WEB_ADMIN'
  | 'HEALTH_AUDIT'

export interface SetOrDeltaOps<T = string> {
  add?: T[]
  remove?: T[]
  set?: T[]
}

export interface ProposalProcurementSkuUpsert {
  id?: string
  name?: string | null
  brand?: string | null
  productModel?: string | null
  purchaseChannel?: string | null
  purchaseUnit: string
  packCount?: number
  netContentPerPack?: number
  purchaseToBaseRatio?: number
  packaging?: Record<string, any> | null
  currentPurchasePrice: number
  notes?: string | null
  isDefault?: boolean
  isActive?: boolean
  sortOrder?: number
  sourceScreenshotUrl?: string | null
}

export interface ProposalRecommendedProductUpsert {
  id?: string
  name: string
  brand?: string | null
  productModel?: string | null
  purchaseChannel?: string | null
  purchaseLink?: Record<string, any> | string | null
  imageUrl?: string | null
  activeNutrients?: Record<string, any> | null
  displayUnit?: string | null
  isActive?: boolean
  sortOrder?: number
}

export interface ProposalNutritionProfileUpsert {
  nutritionFoodId?: string
  name?: string
  nameEn?: string | null
  displayNameZh?: string | null
  category?: string
  dataSource?: string
  externalId?: string | null
  sourceRecordId?: string | null
  preparationState?: string | null
  preparationStateLabel?: string | null
  ediblePortionLabel?: string | null
  processingLabel?: string | null
  isPrimary?: boolean
  yieldRate?: number
  notes?: string | null
  nutritionData?: Record<string, any>
  nutrientPatch?: Record<string, any>
  defaultSupplementTargets?: any
}

export interface IngredientProposalPayload {
  name?: string
  brand?: string | null
  productModel?: string | null
  purchaseChannel?: string | null
  notes?: string | null
  baseUnit?: string
  unitDisplayLabel?: string | null
  purchaseUnit?: string | null
  purchaseToBaseRatio?: number | null
  currentPricePerPurchaseUnit?: number | null
  procurementStrategy?: string
  diyEnabled?: boolean
  procurementEnabled?: boolean
  supplementRetailEnabled?: boolean
  inventoryTracked?: boolean
  weightG?: number | null
  maxCapacityG?: number | null
  safetyStock?: number | null

  physicalForm?: string | null
  isOilBased?: boolean
  shelfLifeMonths?: number | null
  storageCondition?: string | null
  openedShelfLifeDays?: number | null
  equivalenceGroupId?: string | null
  equivalencePriority?: number | null

  properties?: Record<string, any>

  tagOps?: SetOrDeltaOps<string>
  allergenTagOps?: SetOrDeltaOps<string>
  procurementSkuOps?: {
    upsert?: ProposalProcurementSkuUpsert[]
    deactivateIds?: string[]
  }
  recommendedProductOps?: {
    upsert?: ProposalRecommendedProductUpsert[]
    deactivateIds?: string[]
  }
  nutritionProfileOps?: {
    upsert?: ProposalNutritionProfileUpsert[]
    setPrimaryProfileId?: string
    removeMappingIds?: string[]
  }
}

export interface IngredientProposalEvidence {
  frontImageUrl?: string | null
  labelImageUrl?: string | null
  productUrl?: string | null
  productName?: string | null
  servingUnitsPerDose?: number | null
  labelText?: string | null
  selectionSnapshot?: Record<string, any> | null
  sourceRecordIds?: string[]
  notes?: string | null
  attachments?: Array<{ label: string; url: string }>
}

export interface ProposalDiffItem {
  field: string
  label: string
  before: unknown
  after: unknown
  kind: 'SCALAR' | 'PROPERTY' | 'COLLECTION' | 'NUTRITION'
}

export type ProposalCheckLevel = 'BLOCKER' | 'WARNING' | 'IMPACT'

export interface ProposalCheckItem {
  level: ProposalCheckLevel
  code: string
  field?: string
  message: string
  details?: Record<string, any>
}

export interface ProposalPreviewResult {
  blockers: ProposalCheckItem[]
  warnings: ProposalCheckItem[]
  impacts: ProposalCheckItem[]
  recipeImpactCount: number
  hasConcurrencyConflict: boolean
  conflictFields: string[]
  willForkSharedNutritionFood: boolean
  willDemoteEquivalenceGroup: {
    groupId: string
    groupName: string
    previousStatus: string
  } | null
  safeForBatchApprove: boolean
}

export interface ProposalVerificationCheck {
  code: string
  label: string
  ok: boolean
  severity: 'ERROR' | 'WARN' | 'INFO'
  detail: string
}

export interface ProposalVerificationReport {
  ok: boolean
  checkedAt: string
  checks: ProposalVerificationCheck[]
}

export interface ProposalResultSummary {
  ingredientId: string
  nutritionAction: string | null
  equivalenceAction: string | null
  verification: ProposalVerificationReport
}

export interface ApproveProposalOptions {
  reviewNote?: string | null
  forcePriceChange?: boolean
  confirmForce?: boolean
  reapproveGroup?: boolean
  overrideConflict?: boolean
  requireSafeForBatchApprove?: boolean
}

export interface CreateIngredientProposalDto {
  action: IngredientProposalAction
  ingredientType: IngredientType
  targetIngredientId?: string | null
  title: string
  source?: IngredientProposalSource
  batchKey?: string | null
  batchTitle?: string | null
  payload: IngredientProposalPayload
  rationale?: string | null
  evidence?: IngredientProposalEvidence | null
  submitForReview?: boolean
}

export interface UpdateIngredientProposalDto {
  title?: string
  batchKey?: string | null
  batchTitle?: string | null
  payload?: IngredientProposalPayload
  rationale?: string | null
  evidence?: IngredientProposalEvidence | null
  expectedUpdatedAt?: string
  submitForReview?: boolean
}

export interface ListIngredientProposalsQuery {
  status?: IngredientProposalStatus | string
  action?: IngredientProposalAction | string
  ingredientType?: IngredientType | string
  source?: IngredientProposalSource | string
  batchKey?: string
  targetIngredientId?: string
  keyword?: string
  page?: number
  pageSize?: number
}

export interface IngredientProposalRecord {
  id: string
  action: IngredientProposalAction
  ingredientType: IngredientType
  targetIngredientId: string | null
  title: string
  status: IngredientProposalStatus
  source: IngredientProposalSource
  batchKey: string | null
  batchTitle: string | null
  schemaVersion: number
  payload: IngredientProposalPayload
  rationale: string | null
  evidence: IngredientProposalEvidence | null
  baseSnapshot: Record<string, any> | null
  baseUpdatedAt: string | null
  reviewNote: string | null
  resultIngredientId: string | null
  resultSummary: ProposalResultSummary | null
  createdBy: string
  submittedBy: string | null
  submittedAt: string | null
  reviewedBy: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface IngredientProposalDetail extends IngredientProposalRecord {
  diff: ProposalDiffItem[]
  preview: ProposalPreviewResult | null
}

export interface IngredientProposalListResponse {
  items: IngredientProposalRecord[]
  total: number
  page: number
  pageSize: number
  pendingCount: number
}

export interface BatchApproveProposalResponse {
  approved: Array<{ id: string; resultIngredientId?: string | null }>
  skipped: Array<{ id: string; reason: string }>
}

export const ingredientProposalApi = {
  list: (
    params?: ListIngredientProposalsQuery,
    config?: RequestConfig,
  ): Promise<IngredientProposalListResponse> =>
    api.get('/admin/ingredient-proposals', { ...config, params }),

  getById: (id: string): Promise<IngredientProposalDetail> =>
    api.get(`/admin/ingredient-proposals/${id}`),

  create: (dto: CreateIngredientProposalDto): Promise<IngredientProposalRecord> =>
    api.post('/admin/ingredient-proposals', dto),

  update: (id: string, dto: UpdateIngredientProposalDto): Promise<IngredientProposalRecord> =>
    api.patch(`/admin/ingredient-proposals/${id}`, dto),

  preview: (id: string, options?: ApproveProposalOptions): Promise<ProposalPreviewResult> =>
    api.post(`/admin/ingredient-proposals/${id}/preview`, options ?? {}),

  submit: (id: string): Promise<IngredientProposalRecord> =>
    api.post(`/admin/ingredient-proposals/${id}/submit`),

  uploadImage: async (file: File): Promise<{ url: string; key: string }> => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post('/admin/ingredient-proposals/upload-image', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    })
  },

  approve: (
    id: string,
    options?: ApproveProposalOptions,
  ): Promise<{
    proposal: IngredientProposalRecord
    resultSummary: ProposalResultSummary
  }> => api.post(`/admin/ingredient-proposals/${id}/approve`, options ?? {}),

  batchApprove: (ids: string[]): Promise<BatchApproveProposalResponse> =>
    api.post('/admin/ingredient-proposals/batch-approve', { ids }),

  reject: (id: string, reviewNote: string): Promise<IngredientProposalRecord> =>
    api.post(`/admin/ingredient-proposals/${id}/reject`, { reviewNote }),

  discard: (id: string): Promise<IngredientProposalRecord> =>
    api.delete(`/admin/ingredient-proposals/${id}`),

  reverify: (id: string): Promise<IngredientProposalRecord> =>
    api.post(`/admin/ingredient-proposals/${id}/reverify`),
}

export default ingredientProposalApi
