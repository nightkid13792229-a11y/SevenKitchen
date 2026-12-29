export interface DogAllergenEntry {
  allergen: string
  certainty?: string | null
  source?: string | null
  standardName?: string | null
  inVocabulary?: boolean
}

export interface DogAllergenProfile {
  allergens: DogAllergenEntry[]
  avoidedIngredientNames: string[]
  confirmedIngredientNames: string[]
  hasAnyAllergen: boolean
}

export interface RecipeAllergyMatchResult {
  hasMatch: boolean
  matchedIngredients: string[]
  confirmedIngredients: string[]
  suspectedIngredients: string[]
  allergenNames: string[]
  severity: 'confirmed' | 'suspected' | 'none'
}

export interface AvoidFilterTagLike {
  value: string
  label: string
  parentId?: string | null
  count?: number
}

export interface CheckoutAllergyWarningPayload {
  dogName?: string
  summaryText: string
  items: string[]
  confirmed: boolean
}

export const ALLERGY_PLACEHOLDERS = new Set([
  '无',
  '没有',
  '不过敏',
  '无过敏',
  '没有过敏',
  '暂无过敏',
  '无过敏原',
  '没有过敏原',
  '暂无过敏原',
  '无食物过敏',
  '暂无',
  '不确定',
  '不清楚',
  '未发现',
  '没发现',
  '没有发现',
  '暂未发现',
  '暂时没有发现',
  '未知',
  '不详',
  '无异常',
  '没有异常',
  '无特殊',
  '正常',
  '正常吃',
  '正常饮食',
  '正常喂食',
  'none',
  'null',
  'n/a',
  'na',
  '-',
  '/',
])

const TEXT_FALLBACK_FALSE_POSITIVE_TERMS = [
  '蛋氨酸',
  '牛磺酸',
  '鱼腥草',
  '牛油果',
  '鸡蛋果',
  '鸡毛菜',
  '羊角蜜',
  '蛋白质',
  '粗蛋白',
  '高蛋白',
  '低蛋白',
  '蛋白粉',
  '动物蛋白',
  '植物蛋白',
  '优质蛋白',
  '乳化剂',
]

/** 方案 B 前端本地兜底：鸡肉/禽肉类过敏原触发词（单向连带蛋类与蛋壳粉，不反向连带鸡肉） */
const CHICKEN_SCHEME_B_TRIGGERS = new Set([
  '鸡',
  '鸡肉',
  '鸡胸',
  '鸡胸肉',
  '鸡腿',
  '鸡腿肉',
  '鸡心',
  '鸡肝',
  '鸡胗',
  '鸡翅',
  '鸡架',
  '禽肉',
  '禽类',
  '家禽',
  'chicken',
  'poultry',
])

const EGG_SCHEME_B_TARGETS = [
  '鸡蛋壳粉',
  '蛋壳粉',
  '鸡蛋',
  '鸭蛋',
  '鹌鹑蛋',
  '鹅蛋',
  '蛋黄',
  '蛋清',
]

export function isPlaceholderAllergen(term: string): boolean {
  const normalized = normalizeAllergenText(term)
  return !normalized || ALLERGY_PLACEHOLDERS.has(normalized)
}

/**
 * 与后端保持一致：剥离“吃了XX会拉稀 / 不吃XX / 疑似XX(红疹)”等口语前后缀，保留核心食材词。
 */
export function extractCleanAllergenTerm(value: unknown): string {
  let text = String(value ?? '')
    .replace(/[\u3000\s]+/g, '')
    .trim()
  if (!text || isPlaceholderAllergen(text)) return ''
  text = text.replace(/[（(][^）)]*[）)]/g, '').trim()
  if (!text || isPlaceholderAllergen(text)) return ''
  text = text
    .replace(/^(疑似|可能|好像|有点|轻微|严重|高度|确定|确诊|已知)+/, '')
    .replace(
      /^(每次吃了|每次吃|一吃了|一吃|不能吃|不要吃|不该吃|吃了|喝了|喂了|不吃|不喝|不喂|忌口[:：]?|禁食[:：]?|停喂|禁喂|过敏[:：]?|对(?!虾)|吃|喝|喂)+/,
      '',
    )
    .trim()
  text = text
    .replace(
      /^(.+?)(?:(?:会|容易|就|都|老|一直|有点|轻微|严重)?(?:过敏|不耐受|拉稀|腹泻|软便|拉肚子|呕吐|发吐|抓痒|瘙痒|发痒|红疹|起疹|泪痕|耳炎|掉毛|皮肤红|皮肤痒|不行|不能吃|不吃|忌口)|(?:会|容易|就|都|老|一直)(?:吐|痒)).*$/,
      '$1',
    )
    .trim()
  if (!text || isPlaceholderAllergen(text)) return ''
  return text
}

function scrubIngredientNameForFallback(
  normalizedName: string,
  keyword?: string,
): string {
  let scrubbed = normalizedName
  const kw = keyword ? normalizeAllergenText(keyword) : ''
  for (const fp of TEXT_FALLBACK_FALSE_POSITIVE_TERMS) {
    if (kw && kw.includes(fp)) continue
    if (scrubbed.includes(fp)) {
      scrubbed = scrubbed.split(fp).join('/')
    }
  }
  return scrubbed
}

export function normalizeAllergenText(value: unknown): string {
  return String(value || '')
    .trim()
    .toLowerCase()
}

export function normalizeDogAllergenProfile(raw: unknown): DogAllergenProfile | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, any>
  const allergens: DogAllergenEntry[] = Array.isArray(data.allergens)
    ? data.allergens
        .filter((item: any) => item && typeof item.allergen === 'string' && item.allergen.trim())
        .map((item: any) => ({
          allergen: String(item.allergen).trim(),
          certainty: item.certainty ? String(item.certainty).toUpperCase() : 'SUSPECTED',
          source: item.source ? String(item.source) : null,
          standardName: item.standardName ? String(item.standardName).trim() : null,
          inVocabulary: Boolean(item.inVocabulary),
        }))
    : []

  const avoidedIngredientNames = Array.isArray(data.avoidedIngredientNames)
    ? Array.from(
        new Set(
          data.avoidedIngredientNames
            .map((item: unknown) => String(item || '').trim())
            .filter(Boolean),
        ),
      )
    : []

  const confirmedIngredientNames = Array.isArray(data.confirmedIngredientNames)
    ? Array.from(
        new Set(
          data.confirmedIngredientNames
            .map((item: unknown) => String(item || '').trim())
            .filter(Boolean),
        ),
      )
    : []

  const activeAllergens = allergens.filter(
    (item) =>
      String(item.certainty || '').toUpperCase() !== 'RULED_OUT' &&
      !isPlaceholderAllergen(item.standardName || item.allergen),
  )
  const hasAnyAllergen = Boolean(
    activeAllergens.length > 0 || avoidedIngredientNames.length > 0,
  )

  return {
    allergens,
    avoidedIngredientNames,
    confirmedIngredientNames,
    hasAnyAllergen,
  }
}

/**
 * 扫描当前食谱原料清单是否命中狗狗档案中的过敏原。
 *
 * 匹配策略（双层兜底）：
 * 1. 优先精确命中后端词表展开的 `avoidedIngredientNames` / `confirmedIngredientNames`；
 * 2. 若某食材尚未挂载词表关联，则对非 RULED_OUT 的过敏原词（>=2 字）做名称包含兜底，
 *    避免已写明“鸡肉过敏”却放行未挂词表的鸡肉原料。
 */
export function matchRecipeAllergens(
  recipeIngredientNames: Array<string | null | undefined>,
  profile: DogAllergenProfile | null | undefined,
): RecipeAllergyMatchResult {
  const empty: RecipeAllergyMatchResult = {
    hasMatch: false,
    matchedIngredients: [],
    confirmedIngredients: [],
    suspectedIngredients: [],
    allergenNames: [],
    severity: 'none',
  }

  if (!profile || !profile.hasAnyAllergen) return empty

  const avoidedSet = new Set(
    profile.avoidedIngredientNames.map((name) => normalizeAllergenText(name)).filter(Boolean),
  )
  const confirmedSet = new Set(
    profile.confirmedIngredientNames.map((name) => normalizeAllergenText(name)).filter(Boolean),
  )

  const activeAllergens = profile.allergens.filter(
    (entry) => String(entry.certainty || '').toUpperCase() !== 'RULED_OUT',
  )
  const confirmedTerms: string[] = []
  const suspectedTerms: string[] = []
  const displayAllergenNames: string[] = []

  for (const entry of activeAllergens) {
    const label = entry.standardName || entry.allergen
    if (label && !isPlaceholderAllergen(label) && !displayAllergenNames.includes(label)) {
      displayAllergenNames.push(label)
    }
    const rawCandidates = [
      entry.allergen,
      entry.standardName,
      extractCleanAllergenTerm(entry.allergen),
      extractCleanAllergenTerm(entry.standardName),
    ]
      .map((term) => normalizeAllergenText(term))
      .filter((term) => Boolean(term) && !isPlaceholderAllergen(term))

    const expandedCandidates = new Set<string>(
      rawCandidates.filter((term) => term.length >= 2),
    )
    // H-3 修复：方案 B 本地兜底（鸡肉/禽肉过敏单向连带蛋类与鸡蛋壳粉）
    if (rawCandidates.some((term) => CHICKEN_SCHEME_B_TRIGGERS.has(term))) {
      for (const eggTarget of EGG_SCHEME_B_TARGETS) {
        expandedCandidates.add(eggTarget)
      }
    }

    if (String(entry.certainty || '').toUpperCase() === 'CONFIRMED') {
      confirmedTerms.push(...expandedCandidates)
    } else {
      suspectedTerms.push(...expandedCandidates)
    }
  }

  const matchedIngredients: string[] = []
  const confirmedIngredients: string[] = []
  const suspectedIngredients: string[] = []
  const seen = new Set<string>()

  for (const rawName of recipeIngredientNames) {
    const displayName = String(rawName || '').trim()
    const normalized = normalizeAllergenText(displayName)
    if (!displayName || !normalized || seen.has(normalized)) continue

    const isConfirmed =
      confirmedSet.has(normalized) ||
      confirmedTerms.some((term) =>
        scrubIngredientNameForFallback(normalized, term).includes(term),
      )
    const isAvoided =
      isConfirmed ||
      avoidedSet.has(normalized) ||
      suspectedTerms.some((term) =>
        scrubIngredientNameForFallback(normalized, term).includes(term),
      )

    if (!isAvoided) continue
    seen.add(normalized)
    matchedIngredients.push(displayName)
    if (isConfirmed) {
      confirmedIngredients.push(displayName)
    } else {
      suspectedIngredients.push(displayName)
    }
  }

  if (matchedIngredients.length === 0) return empty

  return {
    hasMatch: true,
    matchedIngredients,
    confirmedIngredients,
    suspectedIngredients,
    allergenNames: displayAllergenNames,
    severity: confirmedIngredients.length > 0 ? 'confirmed' : 'suspected',
  }
}

/**
 * 将狗狗过敏档案映射到首页橱窗「避开」标签树中可勾选的标签 ID。
 * 只勾选不会导致整库归零的安全子/父标签（`count < total`）。
 */
export function matchAllergenAvoidTagIds(
  profile: DogAllergenProfile | null | undefined,
  avoidOptions: AvoidFilterTagLike[],
  totalRecipeCount: number,
): { matchedTagIds: string[]; matchedLabels: string[] } {
  if (!profile || !profile.hasAnyAllergen || !Array.isArray(avoidOptions) || avoidOptions.length === 0) {
    return { matchedTagIds: [], matchedLabels: [] }
  }

  const activeAllergens = profile.allergens.filter(
    (entry) => String(entry.certainty || '').toUpperCase() !== 'RULED_OUT',
  )
  const keywords = Array.from(
    new Set(
      [
        ...activeAllergens.flatMap((entry) => [entry.allergen, entry.standardName]),
        ...profile.avoidedIngredientNames,
      ]
        .map((term) => normalizeAllergenText(term))
        .filter((term) => term.length >= 2),
    ),
  )

  if (keywords.length === 0) {
    return { matchedTagIds: [], matchedLabels: [] }
  }

  const matchedTagIds: string[] = []
  const matchedLabels: string[] = []

  // 优先匹配子标签（更精确，例如「禽类」下的「鸡」「鸭」），避免盲目整类排除
  const sortedOptions = [...avoidOptions].sort((a, b) => {
    const aIsChild = a.parentId ? 0 : 1
    const bIsChild = b.parentId ? 0 : 1
    return aIsChild - bIsChild
  })

  for (const opt of sortedOptions) {
    if (!opt.value || !opt.label) continue
    if (totalRecipeCount > 0 && Number(opt.count || 0) >= totalRecipeCount) {
      continue
    }
    const labelNorm = normalizeAllergenText(opt.label)
    if (!labelNorm) continue

    const hit = keywords.some((kw) => {
      if (labelNorm === kw) return true
      if (labelNorm.length >= 2 && kw.includes(labelNorm)) return true
      if (kw.length >= 2 && labelNorm.includes(kw)) return true
      // 单字精确子标签（如「鸡」「鸭」「牛」「羊」「猪」「鱼」「蛋」）匹配「鸡肉」「鸡胸肉」等词首
      if (opt.parentId && labelNorm.length === 1 && kw.startsWith(labelNorm)) {
        return true
      }
      return false
    })

    if (hit && !matchedTagIds.includes(opt.value)) {
      matchedTagIds.push(opt.value)
      matchedLabels.push(opt.label)
    }
  }

  return { matchedTagIds, matchedLabels }
}

export function buildAllergyAlertMessage(
  dogName: string,
  match: RecipeAllergyMatchResult,
): string {
  if (!match.hasMatch) return ''
  const targetDog = dogName ? `「${dogName}」` : '当前狗狗'
  const ingredientsText = match.matchedIngredients.join('、')
  if (match.severity === 'confirmed') {
    return `注意：这道食谱含有${targetDog}过敏的食材（${ingredientsText}），建议更换其他食谱。`
  }
  return `提示：这道食谱含有${targetDog}可能过敏的食材（${ingredientsText}），购买前请再次确认。`
}

export function confirmAllergyModal(params: {
  title?: string
  content: string
  confirmText?: string
  cancelText?: string
}): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    uni.showModal({
      title: params.title || '过敏原提醒',
      content: params.content,
      confirmText: params.confirmText || '确认继续',
      cancelText: params.cancelText || '返回调整',
      success: (res) => resolve(Boolean(res?.confirm)),
      fail: () => resolve(false),
    })
  })
}
