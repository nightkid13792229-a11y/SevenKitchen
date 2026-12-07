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
    (item) => String(item.certainty || '').toUpperCase() !== 'RULED_OUT',
  )
  const hasAnyAllergen = Boolean(
    data.hasAnyAllergen || activeAllergens.length > 0 || avoidedIngredientNames.length > 0,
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
    if (label && !displayAllergenNames.includes(label)) {
      displayAllergenNames.push(label)
    }
    const candidates = [entry.allergen, entry.standardName]
      .map((term) => normalizeAllergenText(term))
      .filter((term) => term.length >= 2)
    if (String(entry.certainty || '').toUpperCase() === 'CONFIRMED') {
      confirmedTerms.push(...candidates)
    } else {
      suspectedTerms.push(...candidates)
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
      confirmedTerms.some((term) => normalized.includes(term))
    const isAvoided =
      isConfirmed ||
      avoidedSet.has(normalized) ||
      suspectedTerms.some((term) => normalized.includes(term))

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
    return `注意：这道食谱含有${targetDog}已确诊过敏的食材（${ingredientsText}），建议更换其他食谱。`
  }
  return `提示：这道食谱含有${targetDog}健康档案记录的疑似过敏食材（${ingredientsText}），购买前请再次确认。`
}
