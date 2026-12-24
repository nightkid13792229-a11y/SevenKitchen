/**
 * 补剂目标营养素工具（2026-10-22，2026-12-20 开放求和类派生字段）。
 *
 * 选择器提供直接营养字段与求和类派生字段（如 `derived.epaDha`：EPA + DHA 合并总量），
 * 排除比例类派生字段（如 `derived.caP`）。
 *
 * 添加浓度 = 补剂提供的目标营养素总量 ÷ 配方总重量（g）× 1000。
 *
 * 这里不做任何「移除补剂后是否出现缺口」的推断：纤维素粉这类功能性补剂
 * 不会造成营养缺口，目标必须由营养师显式选择。
 */
import {
  DERIVED_NUTRITION_FIELD_CATALOG,
  NUTRITION_FIELD_CATALOG,
  findNutritionField,
} from './nutritionFieldCatalog'
import {
  buildIngredientNutritionPayload,
  normalizeIngredientNutritionProfileToForm,
} from '@/utils/ingredientNutrition'
import { normalizeNutritionProfile } from './nutritionProfileUtils'
import { readProfileFieldAmount } from './nutritionProfileReader'
import type { NutritionProfile, NutritionProfileV2 } from './nutritionProfileTypes'

/** 可保存的补剂目标定义（label/unit 以营养字段目录为准） */
export interface SupplementTargetDefinition {
  fieldPath: string
  label: string
  unit: string
}

/** 营养档案里可作为补剂目标的非空直接字段 */
export interface SupplementTargetFieldCandidate extends SupplementTargetDefinition {
  /** 档案中的当前数值 */
  value: number
  /** 供选择器展示的提示文案 */
  valueText: string
}

function hasAnyCatalogValue(profile: NutritionProfileV2 | null): boolean {
  if (!profile) {
    return false
  }
  return NUTRITION_FIELD_CATALOG.some((field) => {
    const tabValues = profile[field.tabKey] as
      | Record<string, number | null | undefined>
      | undefined
    const value = tabValues?.[field.fieldKey]
    return typeof value === 'number' && Number.isFinite(value) && value !== 0
  })
}

/**
 * 统一成 v2 档案后再读取。
 *
 * 历史营养档案可能是 legacy items[] 或扁平字段表；设计器侧
 * 只做展示 / 校验，沿用原料营养成分编辑器那套归一化，避免
 * 「档案里明明有值，补剂目标选择器却是空的」。
 */
function toReadableProfile(profile: unknown): NutritionProfileV2 | null {
  const normalized = normalizeNutritionProfile(
    (profile ?? null) as NutritionProfile | null,
  )
  if (hasAnyCatalogValue(normalized)) {
    return normalized
  }

  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    return normalized
  }

  try {
    const rebuilt = buildIngredientNutritionPayload(
      normalizeIngredientNutritionProfileToForm(
        profile as Parameters<typeof normalizeIngredientNutritionProfileToForm>[0],
      ),
    )
    return (rebuilt as unknown as NutritionProfileV2 | null) ?? normalized
  } catch {
    return normalized
  }
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '-'
  }
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)
}

function readDirectFieldValue(
  profile: NutritionProfileV2,
  fieldPath: string,
): number | null {
  const field = findNutritionField(fieldPath)
  if (!field) {
    return null
  }
  const tabValues = profile[field.tabKey] as
    | Record<string, number | null | undefined>
    | undefined
  const value = tabValues?.[field.fieldKey]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const CUSTOM_TARGET_PREFIX = 'custom:'

export function isCustomSupplementTargetPath(
  fieldPath: string | null | undefined,
): boolean {
  return (
    typeof fieldPath === 'string' &&
    fieldPath.trim().startsWith(CUSTOM_TARGET_PREFIX) &&
    fieldPath.trim().slice(CUSTOM_TARGET_PREFIX.length).trim().length > 0
  )
}

/**
 * 解析目标字段定义。
 *
 * 支持标准直接字段、历史派生字段与自定义功能营养素（`custom:...`）。
 */
export function resolveSupplementTargetDefinition(
  fieldPath: string | null | undefined,
  fallback?: { label?: string | null; unit?: string | null },
): SupplementTargetDefinition | null {
  const path = typeof fieldPath === 'string' ? fieldPath.trim() : ''
  if (!path) {
    return null
  }

  if (isCustomSupplementTargetPath(path)) {
    const rawName = path.slice(CUSTOM_TARGET_PREFIX.length).trim()
    const normalizedName = normalizeCustomName(rawName)
    if (!normalizedName) {
      return null
    }
    const label =
      typeof fallback?.label === 'string' && fallback.label.trim()
        ? fallback.label.trim()
        : rawName
    const unit =
      typeof fallback?.unit === 'string' ? fallback.unit.trim() : ''
    return {
      fieldPath: `${CUSTOM_TARGET_PREFIX}${normalizedName}`,
      label,
      unit,
    }
  }

  const directField = NUTRITION_FIELD_CATALOG.find(
    (field) => field.fieldPath === path,
  )
  if (directField) {
    return {
      fieldPath: directField.fieldPath,
      label: directField.label,
      unit: directField.unit,
    }
  }

  const derivedField = DERIVED_NUTRITION_FIELD_CATALOG.find(
    (field) => field.fieldPath === path,
  )
  if (derivedField) {
    return {
      fieldPath: derivedField.fieldPath,
      label: derivedField.label,
      unit: derivedField.unit,
    }
  }

  return null
}

/**
 * 把存档 / 接口返回的目标定义归一化为字段目录定义（含 `custom:...`）。
 *
 * 未知字段直接忽略（不静默显示 `-`，由调用方给出明确提示）；
 * 重复 fieldPath 只保留第一次，保证「一个目标对应一个 fieldPath」。
 */
export function normalizeSupplementTargetDefinitions(
  targets: unknown,
): SupplementTargetDefinition[] {
  if (!Array.isArray(targets)) {
    return []
  }

  const definitions: SupplementTargetDefinition[] = []
  const seenFieldPaths = new Set<string>()

  for (const target of targets) {
    const rawPath =
      typeof target === 'string'
        ? target
        : target && typeof target === 'object'
          ? (target as { fieldPath?: unknown }).fieldPath
          : null
    const fallback =
      target && typeof target === 'object'
        ? {
            label:
              typeof (target as { label?: unknown }).label === 'string'
                ? ((target as { label?: string }).label ?? null)
                : null,
            unit:
              typeof (target as { unit?: unknown }).unit === 'string'
                ? ((target as { unit?: string }).unit ?? null)
                : null,
          }
        : undefined
    const definition = resolveSupplementTargetDefinition(
      typeof rawPath === 'string' ? rawPath : null,
      fallback,
    )
    if (!definition || seenFieldPaths.has(definition.fieldPath)) {
      continue
    }
    seenFieldPaths.add(definition.fieldPath)
    definitions.push(definition)
  }

  return definitions
}

/**
 * 读取营养档案详情里配置的默认目标。
 *
 * 只做字段目录归一化；字段在当前档案里是否为空由编辑器和后端保存时校验。
 */
export function readDefaultSupplementTargets(
  detail: { defaultSupplementTargets?: unknown } | null | undefined,
): SupplementTargetDefinition[] {
  return normalizeSupplementTargetDefinitions(
    detail?.defaultSupplementTargets,
  )
}

/**
 * 列出营养档案中「已填写且大于 0」的直接字段及求和类派生字段（如 EPA + DHA），
 * 供默认目标 / 添加补剂时选择。比例类派生字段（如钙磷比）仍然排除。
 */
export function listSupplementTargetFieldCandidates(
  profile: unknown,
): SupplementTargetFieldCandidate[] {
  const normalized = toReadableProfile(profile)
  if (!normalized) {
    return []
  }

  const candidates: SupplementTargetFieldCandidate[] = []

  for (const field of NUTRITION_FIELD_CATALOG) {
    const value = readDirectFieldValue(normalized, field.fieldPath)
    if (value === null || !isPositiveFiniteNumber(value)) {
      continue
    }
    candidates.push({
      fieldPath: field.fieldPath,
      label: field.label,
      unit: field.unit,
      value,
      valueText: `档案值 ${formatNumber(value)} ${field.unit}`,
    })
  }

  for (const derived of DERIVED_NUTRITION_FIELD_CATALOG) {
    if (derived.formula !== 'SUM') {
      continue
    }
    const sourceValues = derived.sourceFieldPaths.map((sourcePath) =>
      readDirectFieldValue(normalized, sourcePath),
    )
    if (!sourceValues.every((value) => isPositiveFiniteNumber(value))) {
      continue
    }
    const sum = (sourceValues as number[]).reduce((acc, value) => acc + value, 0)
    candidates.push({
      fieldPath: derived.fieldPath,
      label: derived.label,
      unit: derived.unit,
      value: sum,
      valueText: `档案值 ${formatNumber(sum)} ${derived.unit}（合并总量）`,
    })
  }

  for (const item of normalized.customItems ?? []) {
    if (item.canonicalFieldPath) {
      // 已映射到标准字段的条目会在上面的目录循环里出现，避免重复
      continue
    }
    const name = String(item.name ?? '').trim()
    const unit = String(item.unit ?? '').trim()
    const value = Number(item.value)
    if (!name || !unit || !isPositiveFiniteNumber(value)) {
      continue
    }
    candidates.push({
      fieldPath: `custom:${normalizeCustomName(name)}`,
      label: name,
      unit,
      value,
      valueText: `档案值 ${formatNumber(value)} ${unit}`,
    })
  }

  return candidates
}

function normalizeCustomName(value: string): string {
  return value.trim().replace(/\s+/g, '').toLowerCase()
}

function normalizeLookupKey(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/[\s_-]+/g, '')
    .toLowerCase()
}

/**
 * 把评估指标 key（如 epaDha / calcium）解析成补剂目标 fieldPath。
 *
 * 用于「从营养评估面板智能添加补剂」时预选当前营养素，以及兼容历史
 * `nutrientTargetKey`。派生字段只用于兼容历史数据，新增选择时调用方
 * 仍需用候选列表过滤。
 * 解析不出来时返回 null，调用方要求用户手动选择，不猜。
 */
export function resolveSupplementTargetFieldPath(
  nutrientKey: string | null | undefined,
): string | null {
  const raw = typeof nutrientKey === 'string' ? nutrientKey.trim() : ''
  if (isCustomSupplementTargetPath(raw)) {
    const normalizedName = normalizeCustomName(
      raw.slice(CUSTOM_TARGET_PREFIX.length),
    )
    return normalizedName ? `${CUSTOM_TARGET_PREFIX}${normalizedName}` : null
  }

  const key = normalizeLookupKey(nutrientKey)
  if (!key) {
    return null
  }

  for (const field of NUTRITION_FIELD_CATALOG) {
    if (
      normalizeLookupKey(field.fieldKey) === key ||
      normalizeLookupKey(field.fieldPath) === key
    ) {
      return field.fieldPath
    }
  }

  for (const derived of DERIVED_NUTRITION_FIELD_CATALOG) {
    const derivedKey = derived.fieldPath.slice(
      derived.fieldPath.lastIndexOf('.') + 1,
    )
    if (
      normalizeLookupKey(derived.fieldPath) === key ||
      normalizeLookupKey(derivedKey) === key
    ) {
      return derived.fieldPath
    }
  }

  return null
}

/**
 * 读取补剂在 `weightG` 用量下提供的目标营养素总量。
 *
 * 直接字段按字段读取；历史派生字段（如 derived.epaDha）按来源字段
 * 逐个读取后求和，任一来源字段缺失即视为缺数据，不按 0 静默处理。
 */
function readCustomTargetAmount(
  normalized: NutritionProfileV2,
  fieldPath: string,
  amount: number,
): number | null {
  const wanted = normalizeCustomName(
    fieldPath.slice(CUSTOM_TARGET_PREFIX.length),
  )
  if (!wanted) {
    return null
  }
  const item = (normalized.customItems ?? []).find(
    (candidate) =>
      normalizeCustomName(String(candidate.name ?? '')) === wanted ||
      candidate.canonicalFieldPath === fieldPath,
  )
  const value = Number(item?.value)
  if (!item || !Number.isFinite(value) || value <= 0) {
    return null
  }

  const meta = (normalized.meta ?? {}) as Record<string, any>
  const normalizedDirectUnitLabel = String(
    meta.servingUnitLabel || meta.amountUnitLabel || meta.usageUnit || '',
  )
    .trim()
    .toLowerCase()
  const usesDirectMl =
    String(meta.amountUnitLabel ?? '').trim().toLowerCase() === 'ml' ||
    String(meta.usageUnit ?? '').trim().toLowerCase() === 'ml'
  const isExplicitGramOrMlUnit =
    normalizedDirectUnitLabel === 'g' || normalizedDirectUnitLabel === 'ml'
  const usesDirectServing = Boolean(
    normalizedDirectUnitLabel && !isExplicitGramOrMlUnit,
  )
  const servingWeightG = Number(meta.servingWeightG)
  const densityGPerMl = Number(meta.densityGPerMl)

  const basis = String(
    item.rawBasisType ?? normalized.meta?.rawBasisType ?? 'PER_100_G',
  )
    .trim()
    .toUpperCase()
  switch (basis) {
    case 'PER_1_G':
      return value * amount
    case 'PER_100_G':
      return (value * amount) / 100
    case 'PER_1_ML':
      if (usesDirectMl) return value * amount
      if (!Number.isFinite(densityGPerMl) || densityGPerMl <= 0) return null
      return (value / densityGPerMl) * amount
    case 'PER_100_ML':
      if (usesDirectMl) return (value * amount) / 100
      if (!Number.isFinite(densityGPerMl) || densityGPerMl <= 0) return null
      return (value / (100 * densityGPerMl)) * amount
    case 'PER_SERVING':
    case 'PER_1_PCS':
      if (usesDirectServing) return value * amount
      if (Number.isFinite(servingWeightG) && servingWeightG > 0) {
        return (value / servingWeightG) * amount
      }
      if (isExplicitGramOrMlUnit) return null
      return value * amount
    default:
      return null
  }
}

export function readSupplementTargetAmount(
  profile: unknown,
  fieldPath: string,
  weightG: number,
): number | null {
  const normalized = toReadableProfile(profile)
  if (!normalized || !Number.isFinite(weightG) || weightG <= 0) {
    return null
  }

  if (isCustomSupplementTargetPath(fieldPath)) {
    const customAmount = readCustomTargetAmount(normalized, fieldPath, weightG)
    return customAmount !== null && Number.isFinite(customAmount)
      ? customAmount
      : null
  }

  const derived = DERIVED_NUTRITION_FIELD_CATALOG.find(
    (candidate) => candidate.fieldPath === fieldPath,
  )
  if (derived) {
    if (derived.formula !== 'SUM') {
      return null
    }
    let total = 0
    for (const sourceFieldPath of derived.sourceFieldPaths) {
      const read = readProfileFieldAmount(normalized, sourceFieldPath, weightG)
      if (read.missing || read.amount === null || !Number.isFinite(read.amount)) {
        return null
      }
      total += read.amount
    }
    return total
  }

  const read = readProfileFieldAmount(normalized, fieldPath, weightG)
  if (read.missing || read.amount === null || !Number.isFinite(read.amount)) {
    return null
  }
  return read.amount
}

/**
 * 计算每 kg 配方的实际添加浓度。
 *
 * 分母固定使用当前评估的有效原料总重量；总重量未知 / 无效时返回 null，
 * 界面显示「缺数据」并保留硬阻断，不按 0 处理。
 */
export function computeSupplementTargetConcentration(
  profile: unknown,
  fieldPath: string,
  weightG: number,
  totalWeightG: number | null | undefined,
): number | null {
  if (
    typeof totalWeightG !== 'number' ||
    !Number.isFinite(totalWeightG) ||
    totalWeightG <= 0
  ) {
    return null
  }

  const amount = readSupplementTargetAmount(profile, fieldPath, weightG)
  if (amount === null || amount <= 0) {
    return null
  }

  const valuePerKg = (amount / totalWeightG) * 1000
  if (!Number.isFinite(valuePerKg) || valuePerKg <= 0) {
    return null
  }

  return Math.round((valuePerKg + Number.EPSILON) * 100) / 100
}

/** 添加浓度展示文案，如「EPA + DHA 1234.56 mg/kg」 */
export function formatSupplementTargetConcentration(
  definition: SupplementTargetDefinition,
  valuePerKg: number | null,
): string {
  if (valuePerKg === null || !Number.isFinite(valuePerKg)) {
    return `${definition.label} 缺数据`
  }
  return `${definition.label} ${formatNumber(valuePerKg)} ${definition.unit}/kg`
}
