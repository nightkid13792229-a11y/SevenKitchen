/**
 * 补剂三口径 · 制作单展示映射（2026-11-15 v2）
 *
 * 顾客在制作单上选的是「他自己去买、自己做」的那瓶（自购推荐）；
 * 我们分装寄给他的那瓶由预分装池决定，两者互不影响。
 *
 *   · 名称列 = 目标营养素（碘/钙/EPA+DHA…），没有目标的回退原料名；
 *   · 产品列 = 自购池里选中的那一款（等价组 ∩ 允许 DIY 推荐，有没有链接都列）；
 *   · 用量   = 跟着选中的自购款算；
 *   · 预分装清单单独算，取预分装池（等价组 ∩ 已上架）的默认款。
 */

export interface SupplementRepackOption {
  ingredientId: string
  name: string
  brand: string | null
  productModel: string | null
  displayUnit: string
  unit: string
  amount: number | null
  available: boolean
  unavailableReason: string | null
  isDefault: boolean
  concentrations?: Array<{ fieldPath: string; value: number; unit: string }>
}

export interface SupplementDiyOption {
  ingredientId: string
  name: string
  brand: string | null
  productModel: string | null
  displayUnit: string
  unit: string
  amount: number | null
  available: boolean
  unavailableReason: string | null
  isDefault: boolean
  purchaseLink: any
  imageUrl: string | null
}

export interface SupplementRecommendedProduct {
  id: string
  name: string
  brand: string | null
  productModel: string | null
  purchaseChannel: string | null
  purchaseLink: any
  imageUrl: string | null
  displayUnit: string | null
}

export interface SupplementPlanReference {
  ingredientId: string
  name: string
  brand: string | null
  productModel: string | null
  displayUnit: string
  amount: number | null
  unit: string
  status: string
  targets: Array<{
    fieldPath: string
    label: string
    unit: string
    targetValuePerKg: number
  }>
}

export interface SupplementPlanItem {
  recipeItemId: string
  sourceIngredientId: string
  name: string
  preparationMethod: string | null
  addTimingLabel: string | null
  sortOrder: number
  reference: SupplementPlanReference
  recommendedProducts: SupplementRecommendedProduct[]
  diyPool: SupplementDiyOption[]
  repackPool: SupplementRepackOption[]
}

export interface SupplementPlanResponse {
  totalWeightG: number
  weightSource: 'DIY_SHEET' | 'QUERY'
  recipeVersion: number
  items: SupplementPlanItem[]
}

export interface SupplementNutrientDisplay {
  /** 页面表格主标题（如「复合B族」「钙 · 磷」「维生素 A/D」「EPA+DHA」） */
  main: string
  /** 页面表格副标签（如「B1 · B2」「含 6 项 ▾」「Omega-3」），无则为空字符串 */
  sub: string
  /** 导出长图第 1 列展示文案（允许 \n 显式换行，绝不截断） */
  printLabel: string
}

export interface SupplementPlanRow {
  recipeItemId: string
  sourceIngredientId: string
  /** 目标营养素（名称列） */
  name: string
  /** 页面第 1 列主显示名（智能归纳复合补剂，避免拥挤溢出） */
  displayMainName: string
  /** 页面第 1 列副标签（如 B1 · B2 / 含 6 项 ▾ / Omega-3） */
  displaySubName: string
  /** 导出长图第 1 列显示文本（可含换行） */
  printNutrientLabel: string
  /** 选中的自购产品 */
  ingredientId: string
  brand: string
  productModel?: string
  productText: string
  amount: number
  unit: string
  displayUnit: string
  targets: Array<{
    fieldPath: string
    label: string
    unit: string
    targetValuePerKg: number
  }>
  preparationMethod: string
  targetSummary: string
  diyPool: SupplementDiyOption[]
  selectedDiyIngredientId: string
  hasDiyOptions: boolean
}

export interface SupplementPurchaseLine {
  recipeItemId: string
  ingredientId: string
  name: string
  unit: string
  specText: string
}

function productText(product: {
  name?: string | null
  brand?: string | null
  productModel?: string | null
}): string {
  const parts = [product?.brand, product?.productModel]
    .map((value) => String(value ?? '').trim())
    .filter((value) => value && value !== '-')
  if (parts.length > 0) return parts.join(' / ')
  const name = String(product?.name ?? '').trim()
  return name && name !== '-' ? name : '-'
}

function extractVitaminBCode(label: string): string | null {
  const cleaned = String(label ?? '').replace(/\s+/g, '')
  const match = cleaned.match(/^(?:维生素)?(B(?:12|1|2|3|5|6|7|9))$/i)
  return match ? match[1].toUpperCase() : null
}

function extractVitaminSuffix(label: string): string | null {
  const cleaned = String(label ?? '').replace(/\s+/g, '')
  const match = cleaned.match(/^维生素([A-Za-z0-9]+)$/)
  return match ? match[1].toUpperCase() : null
}

export function formatSupplementTargetNumber(raw: number): string {
  if (!Number.isFinite(raw)) return String(raw ?? '')
  if (raw >= 10) return String(Math.round(raw))
  if (raw >= 1) {
    const rounded = Math.round(raw * 10) / 10
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  }
  const rounded2 = Math.round(raw * 100) / 100
  return String(rounded2)
}

/** 按「个数」计量的单位（与服务端 supplement-pricing.service.ts 保持一致） */
const COUNTABLE_UNIT_KEYWORDS = ['片', '粒', '平勺', '勺', '颗', '袋', '包', '支', '滴', '胶囊']

export function isCountableSupplementUnit(unit: string | null | undefined): boolean {
  const label = String(unit ?? '').trim()
  if (!label) return false
  return COUNTABLE_UNIT_KEYWORDS.some((keyword) => label.includes(keyword))
}

export interface SupplementUsageDisplay {
  /** 是否需要向顾客提示「约用 X（其余为整装余量）」；false 表示直接「整袋加入」 */
  showApproxUsage: boolean
  /** 面向厨房实操的约用量数值（最多 1 位小数） */
  approxAmount: number
  /** 格式化后的约用量文本（不含多余尾零，如「1.5」「0.4」） */
  approxAmountText: string
}

/**
 * 面向顾客实操的预分装用量展示口径（2026-12-24，与服务端严格同源）：
 *   1. 粉剂/液体（克、毫升等非计数单位）：一律直接「整袋加入」，不展示 0.0Xg 差异；
 *   2. 胶囊/片剂等计数单位：多出 ≤ 0.25 粒 且 占比 ≤ 20% 时直接「整袋加入」；
 *      仅明显多备余量时按最多 1 位小数提示「约用 X」。
 */
export function resolveSupplementUsageDisplay(
  requestedAmount: number,
  packedAmount: number,
  unit: string | null | undefined,
): SupplementUsageDisplay {
  const requested = Number(requestedAmount)
  const packed = Number(packedAmount)
  const formatCompact = (value: number): string => {
    const rounded = Math.round(value * 10) / 10
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  }

  if (!Number.isFinite(requested) || requested <= 0 || !Number.isFinite(packed) || packed <= 0) {
    return {
      showApproxUsage: false,
      approxAmount: Number.isFinite(packed) && packed > 0 ? packed : 0,
      approxAmountText: Number.isFinite(packed) && packed > 0 ? formatCompact(packed) : '0',
    }
  }

  if (!isCountableSupplementUnit(unit)) {
    return {
      showApproxUsage: false,
      approxAmount: packed,
      approxAmountText: formatCompact(packed),
    }
  }

  const extra = Number((packed - requested).toFixed(6))
  if (extra <= 0.001) {
    return {
      showApproxUsage: false,
      approxAmount: packed,
      approxAmountText: formatCompact(packed),
    }
  }

  const extraRatio = extra / requested
  if (
    (extra <= 0.25 + 1e-6 && extraRatio <= 0.2 + 1e-6) ||
    extraRatio <= 0.1 + 1e-6
  ) {
    return {
      showApproxUsage: false,
      approxAmount: packed,
      approxAmountText: formatCompact(packed),
    }
  }

  const approxAmount = Math.max(0.1, Math.round(requested * 10) / 10)
  if (approxAmount >= packed - 1e-6) {
    return {
      showApproxUsage: false,
      approxAmount: packed,
      approxAmountText: formatCompact(packed),
    }
  }

  return {
    showApproxUsage: true,
    approxAmount,
    approxAmountText: formatCompact(approxAmount),
  }
}

/**
 * 复合营养补剂统一归纳规则（2026-12-23）：
 *   1. 全为 B 族（≥2 项）：主词「复合B族」，≤3 项副标写「B1 · B2」，≥4 项写「含 N 项 ▾」；
 *   2. 恰好 2 项且均为「维生素 X」（如维A + 维D）：合并重复前缀为「维生素 A/D」；
 *   3. 单项 EPA+DHA：主词「EPA+DHA」、副标「Omega-3」；
 *   4. 其他 2 项（如钙+磷、碘+钾、锌+铜）：中点连接「钙 · 磷」；
 *   5. 其他 ≥3 项：主词取前 2 项，副标「共 N 项 ▾」。
 */
export function formatSupplementNutrientDisplay(
  targets: Array<{ label?: string | null }> | null | undefined,
  fallbackName: string,
): SupplementNutrientDisplay {
  const labels = Array.from(
    new Set(
      (targets || [])
        .map((target) => String(target?.label ?? '').trim())
        .filter(Boolean),
    ),
  )

  if (labels.length === 0) {
    const safeFallback = String(fallbackName ?? '').trim() || '-'
    return { main: safeFallback, sub: '', printLabel: safeFallback }
  }

  if (labels.length === 1) {
    const single = labels[0]
    if (/^epa\s*\+\s*dha$/i.test(single)) {
      return { main: 'EPA+DHA', sub: 'Omega-3', printLabel: 'EPA+DHA\n(Omega-3)' }
    }
    return { main: single, sub: '', printLabel: single }
  }

  const bCodes = labels.map(extractVitaminBCode)
  if (bCodes.every((code): code is string => Boolean(code))) {
    const order = ['B1', 'B2', 'B3', 'B5', 'B6', 'B7', 'B9', 'B12']
    const sorted = [...bCodes].sort((a, b) => {
      const ia = order.indexOf(a)
      const ib = order.indexOf(b)
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
    })
    return {
      main: '复合B族',
      sub: sorted.length <= 3 ? sorted.join(' · ') : `含 ${sorted.length} 项 ▾`,
      printLabel: `复合B族\n(${sorted.join('/')})`,
    }
  }

  if (labels.length === 2) {
    const vitSuffixes = labels.map(extractVitaminSuffix)
    if (vitSuffixes[0] && vitSuffixes[1]) {
      const merged = `维生素 ${vitSuffixes[0]}/${vitSuffixes[1]}`
      return { main: merged, sub: '', printLabel: merged }
    }
    const joined = `${labels[0]} · ${labels[1]}`
    return { main: joined, sub: '', printLabel: joined }
  }

  const head = `${labels[0]} · ${labels[1]}`
  return {
    main: head,
    sub: `共 ${labels.length} 项 ▾`,
    printLabel: labels.join('\n'),
  }
}

/**
 * 制作单导出长图「目标补充量（每kg食材）」列格式化（2026-12-23）：
 *   · 去掉每项重复的「每公斤食材添加」（已放入表头），每项独立成行防溢出；
 *   · 4 项及以上（如 6 项营养酵母粉）自动改用简名并两项一行紧凑排版。
 */
export function formatSupplementTargetsForPrint(
  targets:
    | Array<{
        label?: string | null
        unit?: string | null
        targetValuePerKg?: number | null
      }>
    | null
    | undefined,
): string {
  const valid = (targets || []).filter(
    (target) =>
      String(target?.label ?? '').trim() &&
      Number.isFinite(Number(target?.targetValuePerKg)) &&
      Number(target?.targetValuePerKg) > 0,
  )
  if (valid.length === 0) return '-'

  if (valid.length >= 4) {
    const compact = valid.map((target) => {
      const rawLabel = String(target.label ?? '').trim()
      const shortLabel = extractVitaminBCode(rawLabel) || rawLabel
      const val = formatSupplementTargetNumber(Number(target.targetValuePerKg))
      const unit = String(target.unit ?? '').trim()
      return `${shortLabel}：${val}${unit}`
    })
    const rows: string[] = []
    for (let i = 0; i < compact.length; i += 2) {
      rows.push(
        compact[i + 1] ? `${compact[i]}  ${compact[i + 1]}` : compact[i],
      )
    }
    return rows.join('\n')
  }

  return valid
    .map((target) => {
      const label = String(target.label ?? '').trim()
      const val = formatSupplementTargetNumber(Number(target.targetValuePerKg))
      const unit = String(target.unit ?? '').trim()
      return `${label}：${val}${unit}`
    })
    .join('\n')
}

function nutrientName(item: SupplementPlanItem): string {
  const labels = Array.from(
    new Set(
      (item.reference?.targets || [])
        .map((target) => String(target.label ?? '').trim())
        .filter(Boolean),
    ),
  )
  return labels.length > 0 ? labels.join(' + ') : item.name
}

function pickDiyOption(
  item: SupplementPlanItem,
  selections: Record<string, string | undefined>,
): SupplementDiyOption | null {
  const pool = item.diyPool || []
  const wanted = selections[item.recipeItemId]
  if (wanted) {
    const selected = pool.find(
      (option) => option.ingredientId === wanted && option.available,
    )
    if (selected) return selected
  }
  return (
    pool.find((option) => option.isDefault && option.available) ??
    pool.find((option) => option.available) ??
    pool[0] ??
    null
  )
}

export function buildSupplementPlanRows(
  plan: Pick<SupplementPlanResponse, 'items'> | null | undefined,
  selections: Record<string, string | undefined> = {},
): SupplementPlanRow[] {
  return [...(plan?.items || [])]
    .sort((left, right) => Number(left.sortOrder ?? 0) - Number(right.sortOrder ?? 0))
    .map((item) => {
      const selected = pickDiyOption(item, selections)
      const amount = selected?.amount ?? item.reference.amount ?? 0
      const unit = selected?.unit || item.reference.unit
      const display = formatSupplementNutrientDisplay(
        item.reference.targets,
        item.name,
      )
      return {
        recipeItemId: item.recipeItemId,
        sourceIngredientId: item.sourceIngredientId,
        name: nutrientName(item),
        displayMainName: display.main,
        displaySubName: display.sub,
        printNutrientLabel: display.printLabel,
        ingredientId: selected?.ingredientId ?? item.reference.ingredientId,
        brand: selected?.brand || '-',
        productModel: selected?.productModel || undefined,
        productText: selected ? productText(selected) : productText(item.reference),
        amount,
        unit,
        displayUnit: selected?.displayUnit || item.reference.displayUnit,
        targets: item.reference.targets || [],
        // 2026-11-28：这一列是「建议添加时机」，以 addTimingLabel（中文）为准；
        // preparationMethod 是食谱行的历史字段，只在没有时机标签时兜底。
        preparationMethod: item.addTimingLabel || item.preparationMethod || '',
        targetSummary: (item.reference.targets || [])
          .map(
            (target) => `${target.label} ${target.targetValuePerKg}${target.unit}/kg`,
          )
          .join('、'),
        diyPool: item.diyPool || [],
        selectedDiyIngredientId: selected?.ingredientId || '',
        hasDiyOptions: (item.diyPool || []).length > 0,
      }
    })
}

/**
 * 预分装购买行：**与制作单的选择无关**，取预分装池（等价组 ∩ 已上架）
 * 的默认款，由服务端在下单时再算一次量。
 */
export function buildSupplementPurchaseLines(
  plan: Pick<SupplementPlanResponse, 'items'> | null | undefined,
): SupplementPurchaseLine[] {
  return [...(plan?.items || [])]
    .map((item) => {
      const pool = item.repackPool || []
      const selected =
        pool.find((option) => option.isDefault && option.available) ??
        pool.find((option) => option.available)
      if (!selected || !selected.amount || selected.amount <= 0) return null
      const name = nutrientName(item)
      const specText = productText(selected)
      return {
        recipeItemId: item.recipeItemId,
        ingredientId: selected.ingredientId,
        name,
        unit: selected.displayUnit,
        specText: specText && specText !== name ? specText : '',
      }
    })
    .filter((line): line is SupplementPurchaseLine => line !== null)
}

/** 从制作单存档恢复「每行选了哪个自购产品」 */
export function selectionsFromSaved(saved: unknown): Record<string, string> {
  if (!Array.isArray(saved)) return {}
  const result: Record<string, string> = {}
  for (const item of saved) {
    const recipeItemId = String((item as any)?.recipeItemId ?? '').trim()
    const ingredientId = String((item as any)?.ingredientId ?? '').trim()
    if (recipeItemId && ingredientId) result[recipeItemId] = ingredientId
  }
  return result
}
