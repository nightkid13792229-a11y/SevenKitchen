import type {
  ApproveProposalOptions,
  IngredientProposalAction,
  IngredientProposalRecord,
  IngredientProposalSource,
  IngredientProposalStatus,
  ProposalCheckItem,
  ProposalDiffItem,
  ProposalNutritionProfileUpsert,
  ProposalPreviewResult,
  ProposalProcurementSkuUpsert,
  ProposalRecommendedProductUpsert,
} from '@/api/ingredientProposals'
import {
  INGREDIENT_NUTRITION_TAB_DEFINITIONS,
  type IngredientNutritionTabKey,
} from '@/constants/ingredientNutrition'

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
  SUPPLEMENT_DIY_LINK_OFF_SHELF: '京东推广商品已下架',
  SUPPLEMENT_DIY_LINK_LEGACY_JKL: '旧版京口令待升级',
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

/** 提案审核体检项 / 影响面代码汉化（优先于英文 code 展示） */
export const PROPOSAL_CHECK_CODE_LABELS: Record<string, string> = {
  ...HEALTH_AUDIT_ISSUE_LABELS,
  AFFECTED_RECIPES: '关联食谱',
  CONCURRENCY_CONFLICT: '并发冲突',
  PRICE_JUMP_TOO_LARGE: '价格大幅波动',
  CONFIRM_FORCE_REQUIRED: '高风险操作确认',
  FOOD_MANUAL_PRICE_FORBIDDEN: '食材定价规则',
  ALLERGEN_TAG_INVALID: '过敏原标签无效',
  TAG_INVALID: '原料标签无效',
  NUTRITION_FORK: '共享营养档案拆分',
  EQUIVALENCE_GROUP_DEMOTE: '等价组状态联动',
  DUPLICATE_SKU: '采购商品重复',
  SKU_INVALID: '采购商品信息不完整',
  NUTRITION_PROFILE_INVALID: '营养档案校验',
}

export function getProposalCheckCodeLabel(code?: string | null): string {
  if (!code) return '提示'
  return PROPOSAL_CHECK_CODE_LABELS[code] || HEALTH_AUDIT_ISSUE_LABELS[code] || code
}

/** 原料 properties 扩展属性中文名映射 */
export const PROPERTY_FIELD_LABELS: Record<string, string> = {
  main_nutrients_desc: '核心营养简介',
  edible_yield_rate: '可食部出成率',
  label_names: '包装配料表名',
  label_category: '合规目录类型',
  label_name_source: '标签名来源',
  cfct_class: '食材分类',
  coverage_category: '营养覆盖分类',
  density_g_per_ml: '密度（g/ml）',
  is_consumable: '是否随单消耗品',
  name_en: '英文名称',
  ingredientCreationDraftId: '关联建档草稿',
  purchase_link: 'DIY 购买链接',
  image_url: '补剂产品图片',
  add_timing: '建议添加时机',
}

const PURCHASE_PLATFORM_LABELS: Record<string, string> = {
  JD: '京东',
  TAOBAO: '淘宝/天猫',
  PINDUODUO: '拼多多',
  IHERB: 'iHerb',
  WEBVIEW: '网页链接',
  OTHER: '其他链接',
}

const PROPERTY_ENUM_VALUE_LABELS: Record<string, Record<string, string>> = {
  'properties.label_category': {
    FEED_MATERIAL: '饲料原料目录',
    FEED_ADDITIVE: '饲料添加剂目录',
  },
  'properties.coverage_category': {
    MEAT_ORGAN: '肉类与内脏',
    VEG_FRUIT: '蔬果菌藻',
    GRAIN_LEGUME: '谷物与豆类',
    OIL_FAT: '油脂',
    SUPPLEMENT: '营养补剂',
  },
  physicalForm: {
    POWDER: '粉剂',
    TABLET: '片剂',
    CAPSULE: '胶囊',
    LIQUID: '液体 / 滴剂',
  },
  procurementStrategy: {
    DAILY_PURCHASE: '每日鲜采',
    SAFETY_STOCK: '安全库存备货',
    ON_DEMAND: '按需采购',
  },
  baseUnit: {
    G: '克（g）',
    ML: '毫升（ml）',
    PCS: '粒 / 片 / 滴 / 个',
  },
}

const PREP_STATE_LABELS: Record<string, string> = {
  RAW: '生',
  COOKED: '熟',
  FREEZE_DRIED: '冻干',
  AIR_DRIED: '风干',
  POWDER: '粉末',
  OIL: '油脂',
  CONCENTRATE: '浓缩',
}

export function formatDiffFieldLabel(item: Pick<ProposalDiffItem, 'field' | 'label'>): string {
  if (item.field.startsWith('properties.')) {
    const key = item.field.slice('properties.'.length)
    if (PROPERTY_FIELD_LABELS[key]) return PROPERTY_FIELD_LABELS[key]
  }
  return item.label
}

export function formatScalarOrPropertyValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '（空）'
  if (field === 'properties.purchase_link') {
    if (typeof value === 'string') return value.trim() || '（空）'
    if (typeof value === 'object' && !Array.isArray(value)) {
      const obj = value as Record<string, unknown>
      const platformRaw = String(obj.platform || '').trim().toUpperCase()
      const url = String(obj.url || '').trim()
      const platformLabel = platformRaw ? (PURCHASE_PLATFORM_LABELS[platformRaw] || platformRaw) : ''
      if (platformLabel && url) return `平台：${platformLabel}｜口令/链接：${url}`
      if (platformLabel) return `平台：${platformLabel}（未填链接）`
      if (url) return `口令/链接：${url}`
      return '（空）'
    }
  }
  if (field === 'properties.edible_yield_rate' && typeof value === 'number' && Number.isFinite(value)) {
    const pct = Math.round(value * 1000) / 10
    return `${pct}%`
  }
  const enumMap = PROPERTY_ENUM_VALUE_LABELS[field]
  if (enumMap && typeof value === 'string' && enumMap[value]) {
    return enumMap[value]
  }
  return formatDiffValue(value)
}

export interface TagOpsSummary {
  beforeLabels: string[]
  addedLabels: string[]
  removedLabels: string[]
  finalLabels: string[]
  mode: 'DELTA' | 'SET'
}

export function buildTagOpsSummary(
  before: unknown,
  after: unknown,
  idToNameMap: Record<string, string> = {},
): TagOpsSummary {
  const resolveLabel = (raw: string): string => {
    const key = String(raw || '').trim()
    if (!key) return ''
    return idToNameMap[key] || key
  }

  const beforeIds = Array.isArray(before)
    ? before.map((item) => (typeof item === 'string' ? item : String((item as any)?.id || (item as any)?.name || ''))).filter(Boolean)
    : []
  const beforeLabels = beforeIds.map(resolveLabel).filter(Boolean)

  if (!after || typeof after !== 'object' || Array.isArray(after)) {
    return { beforeLabels, addedLabels: [], removedLabels: [], finalLabels: beforeLabels, mode: 'DELTA' }
  }

  const ops = after as { add?: string[]; remove?: string[]; set?: string[] }
  if (Array.isArray(ops.set)) {
    const setIds = ops.set.map(String).filter(Boolean)
    const beforeSet = new Set(beforeIds)
    const nextSet = new Set(setIds)
    const addedLabels = setIds.filter((id) => !beforeSet.has(id)).map(resolveLabel)
    const removedLabels = beforeIds.filter((id) => !nextSet.has(id)).map(resolveLabel)
    return {
      beforeLabels,
      addedLabels,
      removedLabels,
      finalLabels: setIds.map(resolveLabel),
      mode: 'SET',
    }
  }

  const addIds = Array.isArray(ops.add) ? ops.add.map(String).filter(Boolean) : []
  const removeIds = Array.isArray(ops.remove) ? ops.remove.map(String).filter(Boolean) : []
  const finalSet = new Set(beforeIds)
  for (const id of addIds) finalSet.add(id)
  for (const id of removeIds) finalSet.delete(id)

  return {
    beforeLabels,
    addedLabels: addIds.map(resolveLabel),
    removedLabels: removeIds.map(resolveLabel),
    finalLabels: [...finalSet].map(resolveLabel),
    mode: 'DELTA',
  }
}

export interface NutritionDiffRow {
  tabKey: IngredientNutritionTabKey
  key: string
  label: string
  unit: string
  beforeVal: number | null
  afterVal: number | null
  delta: number | null
  deltaPercent: number | null
  changed: boolean
  direction: 'up' | 'down' | 'added' | 'removed' | 'same'
  isMajorChange: boolean
  deltaLabel: string
  deltaText: string
}

export interface NutritionDiffGroup {
  tabKey: IngredientNutritionTabKey
  tabLabel: string
  rows: NutritionDiffRow[]
  changedCount: number
}

export interface NutritionProfileDiffCard {
  key: string
  hasBefore: boolean
  beforeName: string | null
  afterName: string
  stateLabel: string
  isPrimary: boolean
  dataSource: string | null
  notes: string | null
  calibrationNote: string | null
  groups: NutritionDiffGroup[]
  highlights: NutritionDiffRow[]
  changedCount: number
  majorChangedCount: number
  populatedCount: number
}

export interface NutritionProfileDiffResult {
  cards: NutritionProfileDiffCard[]
  removedCount: number
}

const TAB_DISPLAY_NAMES: Record<IngredientNutritionTabKey, string> = {
  macros: '宏量营养素',
  minerals: '矿物质',
  vitamins: '维生素',
  fattyAcids: '脂肪酸',
  aminoAcids: '氨基酸',
}

const PRIORITY_HIGHLIGHT_KEYS = new Set([
  'calcium',
  'phosphorus',
  'crudeProtein',
  'crudeFat',
  'energyKcal',
  'epa',
  'dha',
  'vitaminD',
  'vitaminA',
  'vitaminE',
  'sodium',
  'iron',
  'zinc',
  'copper',
])

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null
  const num = Number(val)
  return Number.isFinite(num) ? num : null
}

export function formatNutrientNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—'
  if (Math.abs(val) >= 100) return String(Math.round(val * 10) / 10)
  if (Math.abs(val) >= 10) return String(Math.round(val * 100) / 100)
  if (Math.abs(val) >= 1) return String(Math.round(val * 100) / 100)
  return String(Math.round(val * 1000) / 1000)
}

export function formatNutrientWithUnit(val: number | null | undefined, unit: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—'
  return `${formatNutrientNumber(val)} ${unit}`
}

function mergeNutritionPatchForPreview(
  base: Record<string, any> | null,
  upsert: ProposalNutritionProfileUpsert,
): Record<string, any> {
  if (upsert.nutritionData && typeof upsert.nutritionData === 'object') {
    return upsert.nutritionData
  }
  const merged: Record<string, any> = base ? JSON.parse(JSON.stringify(base)) : {}
  if (upsert.nutrientPatch && typeof upsert.nutrientPatch === 'object') {
    for (const [k, v] of Object.entries(upsert.nutrientPatch)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        merged[k] = { ...(merged[k] || {}), ...v }
      } else {
        merged[k] = v
      }
    }
  }
  return merged
}

export function buildNutritionProfileDiffResult(
  before: unknown,
  after: unknown,
  action: IngredientProposalAction,
  baseSnapshot?: Record<string, any> | null,
): NutritionProfileDiffResult | null {
  if (!after || typeof after !== 'object') return null
  const ops = after as {
    upsert?: ProposalNutritionProfileUpsert[]
    removeMappingIds?: string[]
  }
  const upserts = Array.isArray(ops.upsert) ? ops.upsert : []
  const beforeMappings = Array.isArray(before) ? before : []
  const removedCount = Array.isArray(ops.removeMappingIds) ? ops.removeMappingIds.length : 0
  const snapshotPrimaryProfile =
    baseSnapshot?.ingredient?.nutritionProfile &&
    typeof baseSnapshot.ingredient.nutritionProfile === 'object'
      ? (baseSnapshot.ingredient.nutritionProfile as Record<string, any>)
      : null

  if (upserts.length === 0 && removedCount === 0) return null

  const cards: NutritionProfileDiffCard[] = upserts.map((upsert, idx) => {
    const matchedMapping =
      action === 'UPDATE'
        ? beforeMappings.find(
            (m: any) =>
              (upsert.nutritionFoodId &&
                (m?.nutritionFoodId === upsert.nutritionFoodId ||
                  m?.nutritionFood?.id === upsert.nutritionFoodId)) ||
              (upsert.preparationState &&
                m?.nutritionFood?.preparationState === upsert.preparationState),
          ) || beforeMappings[idx] || null
        : null

    const beforeFood = matchedMapping?.nutritionFood || null
    const isMatchedPrimary = Boolean(
      upsert.isPrimary ?? matchedMapping?.isPrimary ?? upserts.length === 1,
    )
    const beforeData: Record<string, any> | null =
      beforeFood?.nutritionData ||
      (action === 'UPDATE' && isMatchedPrimary ? snapshotPrimaryProfile : null)
    const afterData = mergeNutritionPatchForPreview(beforeData, upsert)
    const hasBefore = Boolean(beforeData)

    const groups: NutritionDiffGroup[] = []
    const allChangedRows: NutritionDiffRow[] = []
    const allPopulatedRows: NutritionDiffRow[] = []

    for (const tabDef of INGREDIENT_NUTRITION_TAB_DEFINITIONS) {
      const tabKey = tabDef.key
      const beforeGroup = (beforeData?.[tabKey] || {}) as Record<string, unknown>
      const afterGroup = (afterData?.[tabKey] || {}) as Record<string, unknown>
      const rows: NutritionDiffRow[] = []

      for (const fieldDef of tabDef.fields) {
        const bVal = hasBefore ? toFiniteNumber(beforeGroup[fieldDef.key]) : null
        const aVal = toFiniteNumber(afterGroup[fieldDef.key])
        if (bVal === null && aVal === null) continue

        let changed = false
        let direction: NutritionDiffRow['direction'] = 'same'
        let delta: number | null = null
        let deltaPercent: number | null = null
        let isMajorChange = false
        let deltaLabel = ''
        let deltaText = ''

        if (!hasBefore) {
          changed = false
          direction = 'same'
        } else if (bVal === null && aVal !== null) {
          changed = true
          direction = 'added'
          isMajorChange = true
          deltaLabel = '新增'
          deltaText = `新增 ${formatNutrientWithUnit(aVal, fieldDef.unit)}`
        } else if (bVal !== null && aVal === null) {
          changed = true
          direction = 'removed'
          isMajorChange = true
          deltaLabel = '清空'
          deltaText = '原值已清空'
        } else if (bVal !== null && aVal !== null) {
          delta = aVal - bVal
          if (Math.abs(delta) > 1e-6) {
            changed = true
            direction = delta > 0 ? 'up' : 'down'
            if (Math.abs(bVal) > 1e-6) {
              deltaPercent = (delta / Math.abs(bVal)) * 100
              isMajorChange = Math.abs(deltaPercent) >= 30
            } else {
              isMajorChange = true
            }
            const arrow = delta > 0 ? '↑' : '↓'
            const sign = delta > 0 ? '+' : ''
            const pctStr =
              deltaPercent !== null ? ` (${sign}${Math.round(deltaPercent)}%)` : ''
            deltaLabel =
              deltaPercent !== null
                ? `${arrow} ${sign}${Math.round(deltaPercent)}%`
                : `${arrow} ${sign}${formatNutrientNumber(delta)}`
            deltaText = `${arrow} ${sign}${formatNutrientNumber(delta)} ${fieldDef.unit}${pctStr}`
          }
        }

        const row: NutritionDiffRow = {
          tabKey,
          key: fieldDef.key,
          label: fieldDef.label,
          unit: fieldDef.unit,
          beforeVal: bVal,
          afterVal: aVal,
          delta,
          deltaPercent,
          changed,
          direction,
          isMajorChange,
          deltaLabel,
          deltaText,
        }
        rows.push(row)
        allPopulatedRows.push(row)
        if (changed) allChangedRows.push(row)
      }

      if (rows.length > 0) {
        groups.push({
          tabKey,
          tabLabel: TAB_DISPLAY_NAMES[tabKey] || tabDef.label,
          rows,
          changedCount: rows.filter((r) => r.changed).length,
        })
      }
    }

    // 挑选最多 6 个最值得审核人第一眼关注的重点指标
    const highlights = hasBefore
      ? [...allChangedRows]
          .sort((a, b) => {
            const aScore =
              (a.isMajorChange ? 1000 : 0) +
              (PRIORITY_HIGHLIGHT_KEYS.has(a.key) ? 100 : 0) +
              Math.min(Math.abs(a.deltaPercent ?? 50), 500) / 10
            const bScore =
              (b.isMajorChange ? 1000 : 0) +
              (PRIORITY_HIGHLIGHT_KEYS.has(b.key) ? 100 : 0) +
              Math.min(Math.abs(b.deltaPercent ?? 50), 500) / 10
            return bScore - aScore
          })
          .slice(0, 6)
      : allPopulatedRows.filter((r) => PRIORITY_HIGHLIGHT_KEYS.has(r.key)).slice(0, 6)

    const rawState = upsert.preparationState || beforeFood?.preparationState || ''
    const stateLabel =
      upsert.preparationStateLabel ||
      PREP_STATE_LABELS[rawState] ||
      beforeFood?.preparationStateLabel ||
      '通用'

    return {
      key: upsert.nutritionFoodId || `${rawState}-${idx}`,
      hasBefore,
      beforeName: beforeFood?.name || beforeFood?.displayNameZh || null,
      afterName:
        upsert.displayNameZh ||
        upsert.name ||
        beforeFood?.displayNameZh ||
        beforeFood?.name ||
        '营养档案',
      stateLabel,
      isPrimary: Boolean(upsert.isPrimary ?? matchedMapping?.isPrimary),
      dataSource:
        upsert.dataSource ||
        afterData?.meta?.sourceType ||
        beforeFood?.dataSource ||
        null,
      notes: upsert.notes || null,
      calibrationNote: afterData?.meta?.calibrationNote || null,
      groups,
      highlights,
      changedCount: allChangedRows.length,
      majorChangedCount: allChangedRows.filter((r) => r.isMajorChange).length,
      populatedCount: allPopulatedRows.length,
    }
  })

  return { cards, removedCount }
}

export interface EntityOpCard {
  op: 'CREATE' | 'UPDATE' | 'DEACTIVATE'
  title: string
  brand?: string | null
  channel?: string | null
  spec?: string | null
  priceText?: string | null
  conversionText?: string | null
  notes?: string | null
  isDefault?: boolean
}

export function buildSkuDiffCards(before: unknown, after: unknown): EntityOpCard[] {
  if (!after || typeof after !== 'object') return []
  const ops = after as {
    upsert?: ProposalProcurementSkuUpsert[]
    deactivateIds?: string[]
  }
  const beforeList = Array.isArray(before) ? before : []
  const cards: EntityOpCard[] = []

  for (const sku of ops.upsert || []) {
    const isUpdate = Boolean(sku.id)
    const price = toFiniteNumber(sku.currentPurchasePrice)
    const ratio = toFiniteNumber(sku.purchaseToBaseRatio)
    cards.push({
      op: isUpdate ? 'UPDATE' : 'CREATE',
      title: sku.name || sku.brand || '采购商品',
      brand: sku.brand,
      channel: sku.purchaseChannel,
      spec: sku.productModel || (sku.packaging as any)?.printedText || null,
      priceText:
        price !== null
          ? `¥${price}${sku.purchaseUnit ? ` / ${sku.purchaseUnit}` : ''}`
          : null,
      conversionText:
        ratio !== null && sku.purchaseUnit ? `1 ${sku.purchaseUnit} = ${ratio}` : null,
      notes: sku.notes,
      isDefault: Boolean(sku.isDefault),
    })
  }

  for (const id of ops.deactivateIds || []) {
    const matched = beforeList.find((item: any) => item?.id === id)
    cards.push({
      op: 'DEACTIVATE',
      title: matched?.name || `采购商品（${String(id).slice(0, 8)}）`,
      brand: matched?.brand,
      channel: matched?.purchaseChannel,
      spec: matched?.productModel,
    })
  }

  return cards
}

export function buildRecommendedProductDiffCards(before: unknown, after: unknown): EntityOpCard[] {
  if (!after || typeof after !== 'object') return []
  const ops = after as {
    upsert?: ProposalRecommendedProductUpsert[]
    deactivateIds?: string[]
  }
  const beforeList = Array.isArray(before) ? before : []
  const cards: EntityOpCard[] = []

  for (const prod of ops.upsert || []) {
    cards.push({
      op: prod.id ? 'UPDATE' : 'CREATE',
      title: prod.name || 'DIY 推荐商品',
      brand: prod.brand,
      channel: prod.purchaseChannel,
      spec: prod.productModel,
    })
  }

  for (const id of ops.deactivateIds || []) {
    const matched = beforeList.find((item: any) => item?.id === id)
    cards.push({
      op: 'DEACTIVATE',
      title: matched?.name || `推荐商品（${String(id).slice(0, 8)}）`,
      brand: matched?.brand,
      channel: matched?.purchaseChannel,
    })
  }

  return cards
}

export interface ImpactRecipeEntry {
  key: string
  name: string
  stageLabel: string
  hasPublished: boolean
  hasDraft: boolean
}

export interface SplitImpactRecipesResult {
  hasRecipeDetails: boolean
  productLine: ImpactRecipeEntry[]
  custom: ImpactRecipeEntry[]
}

export function splitImpactRecipes(item: ProposalCheckItem): SplitImpactRecipesResult {
  const details = (item.details || null) as Record<string, any> | null
  if (!details) {
    return { hasRecipeDetails: false, productLine: [], custom: [] }
  }

  const rawPublished: any[] = Array.isArray(details.publishedRecipes)
    ? details.publishedRecipes.filter(Boolean)
    : []
  const rawDrafts: any[] = Array.isArray(details.draftRecipes)
    ? details.draftRecipes.filter(Boolean)
    : []

  const hasExplicitSplit =
    Array.isArray(details.productLineRecipes) ||
    Array.isArray(details.customRecipes) ||
    Array.isArray(details.productLineDrafts) ||
    Array.isArray(details.customDrafts)

  if (!hasExplicitSplit && rawPublished.length === 0 && rawDrafts.length === 0) {
    return { hasRecipeDetails: false, productLine: [], custom: [] }
  }

  let productLinePublished: any[] = []
  let customPublished: any[] = []
  let productLineDrafts: any[] = []
  let customDrafts: any[] = []

  if (hasExplicitSplit) {
    productLinePublished = Array.isArray(details.productLineRecipes) ? details.productLineRecipes : []
    customPublished = Array.isArray(details.customRecipes) ? details.customRecipes : []
    productLineDrafts = Array.isArray(details.productLineDrafts) ? details.productLineDrafts : []
    customDrafts = Array.isArray(details.customDrafts) ? details.customDrafts : []
  } else {
    const isCustomPub = (r: any) =>
      Boolean(r?.isCustomRecipe || r?.status === 'PRIVATE_CUSTOM' || r?.customOrderId)
    productLinePublished = rawPublished.filter((r) => !isCustomPub(r))
    customPublished = rawPublished.filter((r) => isCustomPub(r))

    const customIds = new Set(
      customPublished.map((r) => String(r?.recipeId || '')).filter(Boolean),
    )
    const customNames = new Set(
      customPublished.map((r) => String(r?.name || '')).filter(Boolean),
    )
    const isCustomDrf = (d: any) =>
      Boolean(
        d?.customerDogId ||
          d?.orderDesign ||
          customIds.has(String(d?.id || '')) ||
          (d?.publishedRecipeId && customIds.has(String(d.publishedRecipeId))) ||
          (!d?.seriesId && customNames.has(String(d?.name || ''))),
      )
    productLineDrafts = rawDrafts.filter((d) => !isCustomDrf(d))
    customDrafts = rawDrafts.filter((d) => isCustomDrf(d))
  }

  const mergeGroup = (
    pubList: any[],
    drfList: any[],
    publishedWord: string,
  ): ImpactRecipeEntry[] => {
    const map = new Map<string, ImpactRecipeEntry>()
    for (const r of pubList) {
      const name = String(r?.name || '').trim()
      if (!name) continue
      const key = String(r?.recipeId || name)
      const prev = map.get(key)
      if (prev) {
        prev.hasPublished = true
      } else {
        map.set(key, { key, name, stageLabel: publishedWord, hasPublished: true, hasDraft: false })
      }
    }
    for (const d of drfList) {
      const name = String(d?.name || '').trim()
      if (!name) continue
      const key = String(d?.publishedRecipeId || d?.id || name)
      const matchedById = map.get(key)
      const matchedByName =
        matchedById || [...map.values()].find((entry) => entry.name === name)
      if (matchedByName) {
        matchedByName.hasDraft = true
      } else {
        map.set(key, { key, name, stageLabel: '草稿', hasPublished: false, hasDraft: true })
      }
    }
    return [...map.values()].map((entry) => ({
      ...entry,
      stageLabel:
        entry.hasPublished && entry.hasDraft
          ? `${publishedWord}+草稿`
          : entry.hasPublished
            ? publishedWord
            : '草稿',
    }))
  }

  return {
    hasRecipeDetails: true,
    productLine: mergeGroup(productLinePublished, productLineDrafts, '已上架'),
    custom: mergeGroup(customPublished, customDrafts, '正式'),
  }
}
