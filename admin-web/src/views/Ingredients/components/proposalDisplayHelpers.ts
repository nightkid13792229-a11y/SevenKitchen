import type {
  ApproveProposalOptions,
  IngredientProposalAction,
  IngredientProposalRecord,
  IngredientProposalSource,
  IngredientProposalStatus,
  ProposalCheckItem,
  ProposalDiffItem,
  ProposalPreviewResult,
} from '@/api/ingredientProposals'

export const PROPOSAL_STATUS_LABELS: Record<IngredientProposalStatus, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  REJECTED: '已退回',
  DISCARDED: '已作废',
}

export const PROPOSAL_STATUS_TAG_TYPES: Record<
  IngredientProposalStatus,
  'info' | 'warning' | 'success' | 'danger'
> = {
  DRAFT: 'info',
  PENDING_REVIEW: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  DISCARDED: 'info',
}

export const PROPOSAL_ACTION_LABELS: Record<IngredientProposalAction, string> = {
  CREATE: '新增',
  UPDATE: '修改',
}

export const PROPOSAL_SOURCE_LABELS: Record<IngredientProposalSource, string> = {
  EXTERNAL_AGENT: '外部助手',
  WEB_ADMIN: '后台录入',
  HEALTH_AUDIT: '健康巡检',
}

export const PROPOSAL_TYPE_LABELS: Record<string, string> = {
  FOOD: '食材',
  SUPPLEMENT: '补剂',
  PACKAGING: '包材',
}

export const PROPOSAL_TYPE_TAG_TYPES: Record<string, 'success' | 'warning' | 'info'> = {
  FOOD: 'success',
  SUPPLEMENT: 'warning',
  PACKAGING: 'info',
}

export const DIFF_KIND_LABELS: Record<ProposalDiffItem['kind'], string> = {
  SCALAR: '档案字段',
  PROPERTY: '属性配置',
  COLLECTION: '关联集合',
  NUTRITION: '营养档案',
}

export const READINESS_LEVEL_LABELS: Record<string, string> = {
  READY_FULL: '完全就绪',
  READY_BASIC: '基础就绪',
  PARTIAL: '部分就绪',
  NOT_READY: '未就绪',
}

export const READINESS_LEVEL_TAG_TYPES: Record<
  string,
  'success' | 'primary' | 'warning' | 'danger'
> = {
  READY_FULL: 'success',
  READY_BASIC: 'primary',
  PARTIAL: 'warning',
  NOT_READY: 'danger',
}

/** 与后端 IngredientHealthAuditService 输出的问题码严格 1:1 对齐 */
export const HEALTH_AUDIT_ISSUE_LABELS: Record<string, string> = {
  // COMMON
  DUPLICATE_NAME: '疑似重名',
  UNIT_INVALID: '基准单位无效',
  SAFETY_STOCK_MISSING: '缺安全库存',
  COMPLIANCE_NAME_NOT_IN_CATALOG: '标签名未命中目录',
  // NUTRITION
  PRIMARY_NUTRITION_MISSING: '缺少主营养档案',
  PRIMARY_NUTRITION_PENDING: '主营养档案待验证',
  PRIMARY_NUTRITION_DEPRECATED: '主营养档案已废弃',
  NUTRITION_SYNC_DRIFT: '主营养档案未同步',
  ENERGY_ATWATER_DEVIATION: '能量反算偏差大',
  PREP_STATE_PAIR_INCOMPLETE: '生熟档案缺一',
  FEDIAF_NOT_READY: 'FEDIAF 未就绪',
  SUPPLEMENT_DEFAULT_TARGETS_MISSING: '补剂缺默认目标营养素',
  // FOOD
  FOOD_SKU_MISSING: '缺有效采购商品',
  FOOD_ZERO_COST: '食材成本为 0',
  ALLERGEN_SUSPECTED_MISSING: '疑似漏标过敏原',
  // SUPPLEMENT
  SUPPLEMENT_NO_PRICE: '补剂进货价为 0',
  SUPPLEMENT_FORM_MISSING: '补剂缺物理形态',
  SUPPLEMENT_LIQUID_UNSUPPORTED: '液体不支持商城上架',
  SUPPLEMENT_SHELF_LIFE_MISSING: '补剂缺原厂保质期',
  SUPPLEMENT_STORAGE_MISSING: '补剂缺储存条件',
  SUPPLEMENT_UNIT_INCONSISTENT: '补剂展示单位不一致',
  SUPPLEMENT_UNIT_INCOMPATIBLE: '补剂单位与形态不匹配',
  SUPPLEMENT_EQUIVALENCE_UNGROUPED: '补剂未归等价组',
  SUPPLEMENT_EQUIVALENCE_GROUP_NOT_APPROVED: '等价组未审核通过',
  SUPPLEMENT_EQUIVALENCE_GROUP_SINGLETON: '等价组仅 1 个成员',
  SUPPLEMENT_EQUIVALENCE_NUTRIENT_MISSING: '缺等价组目标营养素含量',
  SUPPLEMENT_EQUIVALENCE_UNIT_MISMATCH: '目标营养素单位与等价组不匹配',
  SUPPLEMENT_EQUIV_PROCUREMENT_OVER_LIMIT: '等价组在采超限',
  SUPPLEMENT_DIY_ASSET_INCOMPLETE: 'DIY 推荐资产不全',
  SUPPLEMENT_EVIDENCE_IMAGE_MISSING: '补剂缺标签证据图',
  // PACKAGING
  PACKAGING_WEIGHT_MISSING: '包材缺单重',
  PACKAGING_CAPACITY_MISSING: '包材缺最大容量',
  PACKAGING_ZERO_PRICE: '包材进货价为 0',
  PACKAGING_UNMOUNTED: '包材未关联配置规则',
}

export function getHealthAuditIssueLabel(code: string): string {
  return HEALTH_AUDIT_ISSUE_LABELS[code] || code
}

export function formatProposalTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatProposalDateTime(value?: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '（空）'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—'
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    if (value.length === 0) return '（空列表）'
    const primitives = value.every(
      (item) => typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean',
    )
    if (primitives) return value.join('、')
    return JSON.stringify(value, null, 2)
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function isLongDiffValue(formatted: string): boolean {
  return formatted.includes('\n') || formatted.length > 80
}

export function isAdminRole(role?: string | null): boolean {
  return String(role || '').toUpperCase() === 'ADMIN'
}

export function canApproveProposal(role?: string | null, status?: string | null): boolean {
  return isAdminRole(role) && status === 'PENDING_REVIEW'
}

export function canRejectProposal(role?: string | null, status?: string | null): boolean {
  return isAdminRole(role) && status === 'PENDING_REVIEW'
}

export function canSubmitProposal(
  proposal: Pick<IngredientProposalRecord, 'status' | 'createdBy'> | null | undefined,
  role?: string | null,
  currentUserId?: string | null,
): boolean {
  if (!proposal) return false
  if (proposal.status !== 'DRAFT' && proposal.status !== 'REJECTED') return false
  if (isAdminRole(role)) return true
  return Boolean(currentUserId && proposal.createdBy === currentUserId)
}

export function canDiscardProposal(
  proposal: Pick<IngredientProposalRecord, 'status' | 'createdBy'> | null | undefined,
  role?: string | null,
  currentUserId?: string | null,
): boolean {
  if (!proposal) return false
  if (proposal.status === 'APPROVED' || proposal.status === 'DISCARDED') return false
  if (isAdminRole(role)) return true
  return Boolean(currentUserId && proposal.createdBy === currentUserId)
}

export function canInlineEditProposal(
  proposal: Pick<IngredientProposalRecord, 'status' | 'createdBy'> | null | undefined,
  role?: string | null,
  currentUserId?: string | null,
): boolean {
  if (!proposal) return false
  if (proposal.status === 'PENDING_REVIEW') {
    return isAdminRole(role)
  }
  if (proposal.status === 'DRAFT' || proposal.status === 'REJECTED') {
    if (isAdminRole(role)) return true
    return Boolean(currentUserId && proposal.createdBy === currentUserId)
  }
  return false
}

export function needsPriceForceOption(preview: ProposalPreviewResult | null | undefined): boolean {
  if (!preview) return false
  return preview.blockers.some((item) => item.code === 'PRICE_JUMP_TOO_LARGE')
}

export function needsConfirmForceOption(preview: ProposalPreviewResult | null | undefined): boolean {
  if (!preview) return false
  return preview.blockers.some((item) => item.code === 'CONFIRM_FORCE_REQUIRED')
}

export function getUnresolvedBlockers(
  preview: ProposalPreviewResult | null | undefined,
  options: ApproveProposalOptions = {},
): ProposalCheckItem[] {
  if (!preview) return []
  return preview.blockers.filter((item) => {
    if (item.code === 'CONCURRENCY_CONFLICT' && options.overrideConflict) return false
    if (item.code === 'PRICE_JUMP_TOO_LARGE' && options.forcePriceChange) return false
    if (item.code === 'CONFIRM_FORCE_REQUIRED' && options.confirmForce) return false
    return true
  })
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false
  return /^https?:\/\//i.test(url.trim())
}
