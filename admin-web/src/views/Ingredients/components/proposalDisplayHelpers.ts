import type {
  IngredientProposalAction,
  IngredientProposalRecord,
  IngredientProposalSource,
  IngredientProposalStatus,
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

export const HEALTH_AUDIT_ISSUE_LABELS: Record<string, string> = {
  COMPLIANCE_NAME_NOT_IN_CATALOG: '标签名未命中目录',
  COMPLIANCE_MISSING: '缺少标签合规信息',
  NUTRITION_SYNC_DRIFT: '主营养档案未同步',
  NUTRITION_PROFILE_MISSING: '缺少营养档案',
  FEDIAF_NOT_READY: 'FEDIAF 未就绪',
  PREP_STATE_PAIR_INCOMPLETE: '生熟档案缺一',
  DUPLICATE_NAME: '疑似重名',
  SUPPLEMENT_EVIDENCE_IMAGE_MISSING: '补剂缺标签证据图',
  SUPPLEMENT_DIY_ASSET_INCOMPLETE: 'DIY 推荐资产不全',
  ALLERGEN_SUSPECTED_MISSING: '疑似漏标过敏原',
  SAFETY_STOCK_MISSING: '缺安全库存',
  SUPPLEMENT_STORAGE_MISSING: '缺储存条件',
  SUPPLEMENT_EQUIV_PROCUREMENT_OVER_LIMIT: '等价组在采超限',
  ENERGY_ATWATER_DEVIATION: '能量反算偏差大',
  FOOD_SKU_MISSING: '缺有效采购商品',
  SUPPLEMENT_RETAIL_BLOCKED: '补剂商城上架受阻',
  UNIT_PRICE_MISSING: '缺有效单价',
  PACKAGING_WEIGHT_MISSING: '包材缺单重',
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
  return preview.blockers.some((item) => /PRICE/i.test(item.code))
}

export function needsConfirmForceOption(preview: ProposalPreviewResult | null | undefined): boolean {
  if (!preview) return false
  return [...preview.blockers, ...preview.impacts].some(
    (item) =>
      item.code === 'CONFIRM_FORCE_REQUIRED' ||
      /DISABLE_RETAIL|DISABLE_PROCUREMENT|CONFIRM_FORCE/i.test(item.code),
  )
}

export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false
  return /^https?:\/\//i.test(url.trim())
}
