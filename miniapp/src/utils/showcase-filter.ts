/**
 * 食谱橱窗筛选、双层避开、搜索转避开与挑食备注辅助纯逻辑（2026-12-30）
 */

export type ShowcaseSortKey =
  | 'newest'
  | 'views'
  | 'favs'
  | 'price_asc'
  | 'price_desc'

export interface ShowcaseSortOption {
  key: ShowcaseSortKey
  label: string
  short: string
  desc: string
}

export const SHOWCASE_SORT_OPTIONS: readonly ShowcaseSortOption[] = [
  { key: 'newest', label: '最新上新', short: '排序', desc: '' },
  { key: 'views', label: '最多人看', short: '热门', desc: '' },
  { key: 'favs', label: '最多收藏', short: '收藏', desc: '' },
  { key: 'price_asc', label: '参考价从低到高', short: '低价', desc: '' },
  { key: 'price_desc', label: '参考价从高到低', short: '高价', desc: '' },
]

export const SHOWCASE_NEED_DESCRIPTIONS: Record<string, string> = {
  易消化: '适合肠胃敏感',
  适口性优先: '香气更浓',
  低脂: '脂肪含量较低',
  挑食友好: '食材层次丰富',
  单一蛋白: '仅含一种动物蛋白',
}

export const SHOWCASE_HOT_SEARCH_TERMS: readonly string[] = [
  '三文鱼',
  '山药',
  '南瓜',
  '蓝莓',
  '鸭胸',
  '牛肝',
  '兔里脊',
]

export interface ProteinFilterOption {
  value: string
  label: string
  group: 'meat' | 'seafood'
  count: number
}

export interface AvoidFoodItemOption {
  name: string
  ingredientIds: string[]
  count: number
  tagIds: string[]
}

export interface AvoidSpeciesOption {
  tagId: string
  label: string
  rawLabel: string
  count: number
}

export interface AvoidGroupOption {
  tagId: string
  label: string
  rawLabel: string
  count: number
  disabled: boolean
  species: AvoidSpeciesOption[]
  items: AvoidFoodItemOption[]
}

export interface PersistedShowcaseAvoid {
  avoidTagIds: string[]
  excludedIngredientNames: string[]
}

export function normalizePersistedShowcaseAvoid(raw: unknown): PersistedShowcaseAvoid {
  if (!raw || typeof raw !== 'object') {
    return { avoidTagIds: [], excludedIngredientNames: [] }
  }
  const obj = raw as Record<string, unknown>
  const avoidTagIds = Array.isArray(obj.avoidTagIds)
    ? Array.from(
        new Set(
          obj.avoidTagIds
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      )
    : []
  const excludedIngredientNames = Array.isArray(obj.excludedIngredientNames)
    ? Array.from(
        new Set(
          obj.excludedIngredientNames
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      )
    : []
  return { avoidTagIds, excludedIngredientNames }
}

/**
 * 从自由填写的「挑食备注」原文中找出精确命中的具体食物名，
 * 仅用于展示可选的「+ 顺手避开」快捷按钮，绝不静默自动排除。
 */
export function extractPickyMatchedFoods(
  pickyNote: string | null | undefined,
  allFoodNames: readonly string[],
): string[] {
  const note = String(pickyNote || '').trim()
  if (!note) return []
  const noteLower = note.toLowerCase()

  const candidates = Array.from(new Set(allFoodNames))
    .map((n) => String(n || '').trim())
    .filter((n) => n.length >= 2 && n !== '食用盐')
    .sort((a, b) => b.length - a.length)

  const hits: string[] = []
  for (const name of candidates) {
    if (noteLower.includes(name.toLowerCase())) {
      hits.push(name)
    }
  }
  return hits.slice(0, 6)
}

/**
 * 判断某个具体食材是否已被当前勾选的「大类整避」或「动物全源整避」覆盖；
 * 命中时返回人类可读原因（用于置灰划线 + 点击友好提示）。
 */
export function findCoveringAvoidReason(
  food: Pick<AvoidFoodItemOption, 'tagIds'>,
  selectedAvoidTagIds: readonly string[],
  avoidGroups: readonly AvoidGroupOption[],
): string {
  if (!selectedAvoidTagIds.length || !food.tagIds?.length) return ''
  const selectedSet = new Set(selectedAvoidTagIds)
  const foodTagSet = new Set(food.tagIds)

  // 优先给出更具体的动物全源/物种标签（如「牛肉(含内脏)」）
  for (const group of avoidGroups) {
    for (const sp of group.species) {
      if (selectedSet.has(sp.tagId) && foodTagSet.has(sp.tagId)) {
        return `「${sp.label}」`
      }
    }
  }

  for (const group of avoidGroups) {
    if (selectedSet.has(group.tagId) && foodTagSet.has(group.tagId)) {
      return `整类「${group.label}」`
    }
  }

  return ''
}

/**
 * 当用户选择了「大类整避」或「动物全源整避」后，剔除已经被该标签覆盖的具体单品名，
 * 避免顶部已避开条和角标出现「牛肉(全源) + 牛肝」重复计数。
 */
export function pruneCoveredFoodNames(
  foodNames: readonly string[],
  selectedAvoidTagIds: readonly string[],
  avoidGroups: readonly AvoidGroupOption[],
): string[] {
  if (!foodNames.length || !selectedAvoidTagIds.length || !avoidGroups.length) {
    return Array.from(new Set(foodNames))
  }
  const foodByName = new Map<string, AvoidFoodItemOption>()
  for (const group of avoidGroups) {
    for (const item of group.items) {
      if (!foodByName.has(item.name)) {
        foodByName.set(item.name, item)
      }
    }
  }
  const kept: string[] = []
  const seen = new Set<string>()
  for (const name of foodNames) {
    if (!name || seen.has(name)) continue
    seen.add(name)
    const food = foodByName.get(name)
    if (food && findCoveringAvoidReason(food, selectedAvoidTagIds, avoidGroups)) {
      continue
    }
    kept.push(name)
  }
  return kept
}

export interface SearchIntentTagCandidate {
  kind: 'species' | 'group'
  tagId: string
  rawLabel: string
  /** 用于精确/模糊匹配的全部别名（兼容 group.rawLabel 如「水产」「调味」与 group.label 如「水产鱼贝」「香料与调味」） */
  matchAliases: string[]
  avoidLabel: string
  groupTagId: string
  avoidDisabled: boolean
  proteinKey: string | null
  count: number
}

export type SearchIntentIncludeOption =
  | {
      kind: 'keyword'
      key: string
      label: string
      query: string
    }
  | {
      kind: 'food'
      key: string
      label: string
      food: AvoidFoodItemOption
    }
  | {
      kind: 'tag'
      key: string
      label: string
      tag: SearchIntentTagCandidate
    }

export type SearchIntentAvoidOption =
  | {
      kind: 'food'
      key: string
      label: string
      food: AvoidFoodItemOption
    }
  | {
      kind: 'tag'
      key: string
      label: string
      tag: SearchIntentTagCandidate
    }

export type SearchIntentPlan =
  | { mode: 'empty'; trimmed: '' }
  | { mode: 'exact_food'; trimmed: string; food: AvoidFoodItemOption }
  | { mode: 'exact_tag'; trimmed: string; tag: SearchIntentTagCandidate }
  | {
      mode: 'ambiguous'
      trimmed: string
      includeOptions: SearchIntentIncludeOption[]
      avoidOptions: SearchIntentAvoidOption[]
    }
  | { mode: 'keyword_only'; trimmed: string }

/**
 * 搜菜名或食材时，找出可一键「转为避开」的具体食物单品候选。
 */
export function resolveQuickAvoidSearchCandidates(
  keyword: string,
  avoidGroups: readonly AvoidGroupOption[],
  totalSeriesCount: number,
  limit = 4,
): AvoidFoodItemOption[] {
  const q = String(keyword || '').trim().toLowerCase()
  if (!q) return []

  const seen = new Set<string>()
  const hits: AvoidFoodItemOption[] = []

  for (const group of avoidGroups) {
    for (const item of group.items) {
      if (seen.has(item.name)) continue
      if (item.name === '食用盐') continue
      if (totalSeriesCount > 0 && item.count >= totalSeriesCount) continue
      if (item.name.toLowerCase().includes(q)) {
        seen.add(item.name)
        hits.push(item)
      }
    }
  }

  return hits
    .sort((a, b) => {
      const aExact = a.name.toLowerCase() === q ? 0 : 1
      const bExact = b.name.toLowerCase() === q ? 0 : 1
      if (aExact !== bExact) return aExact - bExact
      return b.count - a.count || a.name.localeCompare(b.name)
    })
    .slice(0, limit)
}

function findMatchingProteinKeyForSpecies(
  rawLabel: string,
  proteinOptions: readonly ProteinFilterOption[],
): string | null {
  const lower = String(rawLabel || '').trim().toLowerCase()
  if (!lower) return null
  const exactMeat = proteinOptions.find(
    (opt) =>
      opt.value.toLowerCase() === `meat:${lower}` ||
      opt.label.trim().toLowerCase() === lower,
  )
  return exactMeat ? exactMeat.value : null
}

/**
 * 搜关键词时匹配物种（如牛肉/鸭肉）与大类（如内脏/薯类/菌藻）候选。
 */
export function resolveQuickTagSearchCandidates(
  keyword: string,
  avoidGroups: readonly AvoidGroupOption[],
  proteinOptions: readonly ProteinFilterOption[] = [],
  limit = 3,
): SearchIntentTagCandidate[] {
  const q = String(keyword || '').trim().toLowerCase()
  if (!q) return []

  const seen = new Set<string>()
  const hits: SearchIntentTagCandidate[] = []

  for (const group of avoidGroups) {
    for (const sp of group.species) {
      if (seen.has(sp.tagId)) continue
      const aliases = Array.from(
        new Set(
          [sp.rawLabel, sp.label]
            .map((s) => String(s || '').trim())
            .filter(Boolean),
        ),
      )
      if (aliases.some((a) => a.toLowerCase().includes(q))) {
        seen.add(sp.tagId)
        hits.push({
          kind: 'species',
          tagId: sp.tagId,
          rawLabel: sp.rawLabel,
          matchAliases: aliases,
          avoidLabel: sp.label,
          groupTagId: group.tagId,
          avoidDisabled: false,
          proteinKey: findMatchingProteinKeyForSpecies(
            sp.rawLabel,
            proteinOptions,
          ),
          count: sp.count,
        })
      }
    }

    if (!seen.has(group.tagId)) {
      const aliases = Array.from(
        new Set(
          [group.rawLabel, group.label]
            .map((s) => String(s || '').trim())
            .filter(Boolean),
        ),
      )
      if (aliases.some((a) => a.toLowerCase().includes(q))) {
        seen.add(group.tagId)
        hits.push({
          kind: 'group',
          tagId: group.tagId,
          rawLabel: group.label,
          matchAliases: aliases,
          avoidLabel: `整类「${group.label}」`,
          groupTagId: group.tagId,
          avoidDisabled: Boolean(group.disabled),
          proteinKey: null,
          count: group.count,
        })
      }
    }
  }

  return hits
    .sort((a, b) => {
      const aExact = a.matchAliases.some((m) => m.toLowerCase() === q) ? 0 : 1
      const bExact = b.matchAliases.some((m) => m.toLowerCase() === q) ? 0 : 1
      if (aExact !== bExact) return aExact - bExact
      const aKind = a.kind === 'species' ? 0 : 1
      const bKind = b.kind === 'species' ? 0 : 1
      if (aKind !== bKind) return aKind - bKind
      return b.count - a.count || a.rawLabel.localeCompare(b.rawLabel)
    })
    .slice(0, limit)
}

/**
 * 根据搜索输入生成「包含 / 避开」意图选择方案：
 * - empty：空输入展示热词
 * - exact_food：精确命中具体食材名（如「三文鱼」「山药」），对称二选一
 * - exact_tag：精确命中物种/大类名（如「牛肉」「鸭肉」「内脏」「薯类」），对称二选一
 * - ambiguous：非精确简称命中 1 个或多个食材/大类（如「山」「牛」「鱼」），始终保留「搜原词」退路，不强行改写用户输入
 * - keyword_only：未命中食材/大类（如菜名、卖点），提供关键词搜索确认
 */
export function resolveSearchIntentPlan(
  keyword: string,
  avoidGroups: readonly AvoidGroupOption[],
  totalSeriesCount: number,
  limit = 4,
  proteinOptions: readonly ProteinFilterOption[] = [],
): SearchIntentPlan {
  const trimmed = String(keyword || '').trim()
  if (!trimmed) {
    return { mode: 'empty', trimmed: '' }
  }

  const foodCandidates = resolveQuickAvoidSearchCandidates(
    trimmed,
    avoidGroups,
    totalSeriesCount,
    limit,
  )
  const tagCandidates = resolveQuickTagSearchCandidates(
    trimmed,
    avoidGroups,
    proteinOptions,
    3,
  )

  if (foodCandidates.length === 0 && tagCandidates.length === 0) {
    return { mode: 'keyword_only', trimmed }
  }

  const lower = trimmed.toLowerCase()
  const exactFood = foodCandidates.find(
    (item) => item.name.toLowerCase() === lower,
  )
  if (exactFood) {
    return {
      mode: 'exact_food',
      trimmed,
      food: exactFood,
    }
  }

  const exactTag = tagCandidates.find(
    (tag) =>
      tag.matchAliases.some((a) => a.toLowerCase() === lower) ||
      tag.avoidLabel.toLowerCase() === lower,
  )
  // 单字输入（如「鱼」）若同时命中了具体食材（如「三文鱼」「多春鱼」），保持 ambiguous 展开具体单品与物种选项，不把单品隐藏
  if (exactTag && !(trimmed.length === 1 && foodCandidates.length > 0)) {
    return {
      mode: 'exact_tag',
      trimmed,
      tag: exactTag,
    }
  }

  const includeOptions: SearchIntentIncludeOption[] = [
    {
      kind: 'keyword',
      key: `kw:${trimmed}`,
      label: `搜「${trimmed}」相关食谱`,
      query: trimmed,
    },
    ...tagCandidates.map<SearchIntentIncludeOption>((tag) => ({
      kind: 'tag',
      key: `inc-tag:${tag.tagId}`,
      label:
        tag.kind === 'group' ? `含整类「${tag.rawLabel}」` : `含「${tag.rawLabel}」`,
      tag,
    })),
    ...foodCandidates.map<SearchIntentIncludeOption>((food) => ({
      kind: 'food',
      key: `inc-food:${food.name}`,
      label: `含「${food.name}」`,
      food,
    })),
  ]

  const avoidOptions: SearchIntentAvoidOption[] = [
    ...tagCandidates
      .filter((tag) => !tag.avoidDisabled)
      .map<SearchIntentAvoidOption>((tag) => ({
        kind: 'tag',
        key: `avoid-tag:${tag.tagId}`,
        label:
          tag.kind === 'group'
            ? `避开${tag.avoidLabel}`
            : `避开「${tag.avoidLabel}」`,
        tag,
      })),
    ...foodCandidates.map<SearchIntentAvoidOption>((food) => ({
      kind: 'food',
      key: `avoid-food:${food.name}`,
      label: `避开「${food.name}」`,
      food,
    })),
  ]

  return {
    mode: 'ambiguous',
    trimmed,
    includeOptions,
    avoidOptions,
  }
}

/**
 * 判断生效中的搜索词是否精确对应某个可筛选食材名称。
 */
export function isExactFoodSearchTerm(
  term: string,
  avoidGroups: readonly AvoidGroupOption[],
): boolean {
  const lower = String(term || '').trim().toLowerCase()
  if (!lower) return false
  for (const group of avoidGroups) {
    for (const item of group.items) {
      if (item.name.toLowerCase() === lower) return true
    }
  }
  return false
}

export interface ShowcaseSearchFilterSnapshot {
  proteinKeys: string[]
  includeIngredientNames: string[]
  includeTagIds: string[]
  searchQuery: string
  avoidTagIds: string[]
  excludedIngredients: string[]
  draftDogIds: string[]
  draftAvoidSources: Record<string, string[]>
  pendingAvoidAllergenLabel: string
}

export interface ShowcaseSearchActionContext {
  avoidGroups: readonly AvoidGroupOption[]
  proteinOptions: readonly ProteinFilterOption[]
  ingredientNameToIds: Readonly<Record<string, string[]>>
  ingredientIdToName: Readonly<Record<string, string>>
}

export interface ShowcaseSearchActionResult {
  nextState: ShowcaseSearchFilterSnapshot
  changed: boolean
  avoidChanged: boolean
  toast?: string
}

function cloneAvoidSources(
  sources: Record<string, string[]>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(sources || {})) {
    out[k] = Array.isArray(list) ? [...list] : []
  }
  return out
}

function cloneSnapshot(
  state: ShowcaseSearchFilterSnapshot,
): ShowcaseSearchFilterSnapshot {
  return {
    proteinKeys: [...state.proteinKeys],
    includeIngredientNames: [...state.includeIngredientNames],
    includeTagIds: [...state.includeTagIds],
    searchQuery: state.searchQuery,
    avoidTagIds: [...state.avoidTagIds],
    excludedIngredients: [...state.excludedIngredients],
    draftDogIds: [...state.draftDogIds],
    draftAvoidSources: cloneAvoidSources(state.draftAvoidSources),
    pendingAvoidAllergenLabel: state.pendingAvoidAllergenLabel,
  }
}

function resolveFoodIngredientIds(
  food: Pick<AvoidFoodItemOption, 'name' | 'ingredientIds'>,
  ingredientNameToIds: Readonly<Record<string, string[]>>,
): string[] {
  if (food.ingredientIds.length > 0) return [...food.ingredientIds]
  return [...(ingredientNameToIds[food.name] || [])]
}

function findMatchingProteinKeyByLabel(
  label: string,
  proteinOptions: readonly ProteinFilterOption[],
): string | null {
  const lower = String(label || '').trim().toLowerCase()
  if (!lower) return null
  const hit = proteinOptions.find(
    (opt) => opt.label.trim().toLowerCase() === lower,
  )
  return hit ? hit.value : null
}

function isKeywordConflictingWithTerm(
  searchQuery: string,
  term: string,
): boolean {
  const q = String(searchQuery || '').trim().toLowerCase()
  const t = String(term || '').trim().toLowerCase()
  if (!q || !t) return false
  return q === t || q.includes(t) || t.includes(q)
}

function cleanupDogAvoidStateIfEmpty(next: ShowcaseSearchFilterSnapshot): void {
  if (Object.keys(next.draftAvoidSources).length === 0) {
    next.draftDogIds = []
  }
}

function normalizeFoodNameKey(name: string): string {
  return String(name || '')
    .replace(/[\u3000\s]+/g, '')
    .trim()
    .toLowerCase()
}

function expandAvoidTagIdsWithChildren(
  tagIds: readonly string[],
  avoidGroups: readonly AvoidGroupOption[],
): Set<string> {
  const expanded = new Set<string>(tagIds)
  for (const group of avoidGroups) {
    if (expanded.has(group.tagId)) {
      for (const sp of group.species) {
        expanded.add(sp.tagId)
      }
    }
  }
  return expanded
}

function collectFoodNamesCoveredByTagIds(
  tagIds: readonly string[],
  avoidGroups: readonly AvoidGroupOption[],
): Set<string> {
  const covered = new Set<string>()
  if (!tagIds.length) return covered
  for (const group of avoidGroups) {
    for (const item of group.items) {
      if (findCoveringAvoidReason(item, tagIds, avoidGroups)) {
        covered.add(normalizeFoodNameKey(item.name))
      }
    }
  }
  return covered
}

function isProteinKeyCoveredByAvoidTag(
  proteinKey: string,
  avoidTagId: string,
  coveredTagIds: ReadonlySet<string>,
  coveredFoodNames: ReadonlySet<string>,
  avoidGroups: readonly AvoidGroupOption[],
  proteinOptions: readonly ProteinFilterOption[],
): boolean {
  const opt = proteinOptions.find((p) => p.value === proteinKey)
  const labelNorm = normalizeFoodNameKey(opt?.label || proteinKey.split(':')[1] || '')

  if (proteinKey.startsWith('meat:')) {
    const speciesLabel = proteinKey.slice('meat:'.length).trim().toLowerCase()
    for (const group of avoidGroups) {
      for (const sp of group.species) {
        if (
          sp.rawLabel.trim().toLowerCase() === speciesLabel &&
          coveredTagIds.has(sp.tagId)
        ) {
          return true
        }
      }
    }
    return false
  }

  if (proteinKey.startsWith('seafood:')) {
    // 若避开了「水产」大类，所有 seafood:* 均冲突
    const seafoodGroup = avoidGroups.find(
      (g) => g.rawLabel === '水产' || g.label.includes('水产'),
    )
    if (seafoodGroup && coveredTagIds.has(seafoodGroup.tagId)) {
      return true
    }
    const seaKey = proteinKey.slice('seafood:'.length).trim().toLowerCase()
    // 若避开了「贝甲」/「全部贝类」，命中贝甲类 proteinKey
    if (
      seaKey === 'shellfish' ||
      labelNorm.includes('贝') ||
      labelNorm.includes('蚝') ||
      labelNorm.includes('虾') ||
      labelNorm.includes('蟹')
    ) {
      for (const group of avoidGroups) {
        for (const sp of group.species) {
          if (
            (sp.rawLabel === '贝甲' || sp.label.includes('贝')) &&
            coveredTagIds.has(sp.tagId)
          ) {
            return true
          }
        }
      }
    }
    // 单品级水产（如 seafood:三文鱼）直接按归属该标签的食材集合判断
    if (labelNorm && coveredFoodNames.has(labelNorm)) {
      return true
    }
    if (seaKey && coveredFoodNames.has(seaKey)) {
      return true
    }
    // 兜底：若直接按 avoidTagId 命中
    if (avoidTagId && opt && coveredFoodNames.has(normalizeFoodNameKey(opt.label))) {
      return true
    }
  }

  return false
}

export interface EffectiveDogExcludeContext {
  includeIngredientNames: readonly string[]
  includeTagIds?: readonly string[]
  proteinKeys?: readonly string[]
  avoidGroups?: readonly AvoidGroupOption[]
  proteinOptions?: readonly ProteinFilterOption[]
}

/**
 * 过滤掉已被用户显式选择「精确包含」（具体食材 / 物种 / 大类 / 肉类水产）的食材，
 * 避免多过敏原狗狗档案继续通过 excludeIngredientNames 偷偷排空用户明确想包含的食谱。
 */
export function resolveEffectiveDogExcludeNames(
  rawDogExcludeNames: readonly string[],
  includeOrCtx: readonly string[] | EffectiveDogExcludeContext,
): string[] {
  if (!rawDogExcludeNames.length) return []
  const ctx: EffectiveDogExcludeContext = Array.isArray(includeOrCtx)
    ? { includeIngredientNames: includeOrCtx }
    : (includeOrCtx as EffectiveDogExcludeContext)

  const includedSet = new Set<string>()
  for (const name of ctx.includeIngredientNames || []) {
    const norm = normalizeFoodNameKey(name)
    if (norm) includedSet.add(norm)
  }

  const avoidGroups = ctx.avoidGroups || []
  const proteinOptions = ctx.proteinOptions || []

  if (ctx.includeTagIds && ctx.includeTagIds.length > 0 && avoidGroups.length > 0) {
    for (const foodNorm of collectFoodNamesCoveredByTagIds(
      ctx.includeTagIds,
      avoidGroups,
    )) {
      includedSet.add(foodNorm)
    }
  }

  if (ctx.proteinKeys && ctx.proteinKeys.length > 0) {
    const proteinTagIds: string[] = []
    for (const pKey of ctx.proteinKeys) {
      const opt = proteinOptions.find((p) => p.value === pKey)
      const labelNorm = normalizeFoodNameKey(opt?.label || pKey.split(':')[1] || '')
      if (labelNorm) includedSet.add(labelNorm)

      if (pKey.startsWith('meat:')) {
        const spName = pKey.slice('meat:'.length).trim().toLowerCase()
        for (const group of avoidGroups) {
          for (const sp of group.species) {
            if (sp.rawLabel.trim().toLowerCase() === spName) {
              proteinTagIds.push(sp.tagId)
            }
          }
        }
      } else if (pKey.startsWith('seafood:')) {
        const seaKey = pKey.slice('seafood:'.length).trim().toLowerCase()
        if (seaKey) includedSet.add(seaKey)
        if (seaKey === 'shellfish') {
          for (const group of avoidGroups) {
            for (const sp of group.species) {
              if (sp.rawLabel === '贝甲' || sp.label.includes('贝')) {
                proteinTagIds.push(sp.tagId)
              }
            }
          }
        }
      }
    }
    if (proteinTagIds.length > 0 && avoidGroups.length > 0) {
      for (const foodNorm of collectFoodNamesCoveredByTagIds(
        proteinTagIds,
        avoidGroups,
      )) {
        includedSet.add(foodNorm)
      }
    }
  }

  if (includedSet.size === 0) return Array.from(new Set(rawDogExcludeNames))

  const result: string[] = []
  const seen = new Set<string>()
  for (const name of rawDogExcludeNames) {
    const norm = normalizeFoodNameKey(name)
    if (!norm || seen.has(norm) || includedSet.has(norm)) continue
    seen.add(norm)
    result.push(name)
  }
  return result
}

/**
 * 搜索栏选「包含「具体食材」」状态转移：
 * - 若在单品避开中：移出单品避开并同步清理狗狗过敏来源/外部过敏标签
 * - 独立校验是否仍被大类/动物全源避开覆盖：若被覆盖则阻断写入矛盾标签，避免刷成 0 道
 * - 若与已选「肉类/水产」完全同名去重，不挂双标签
 * - 写入 includeIngredientNames（后端精确等值匹配），不污染其他无关筛选
 */
export function applyShowcaseSearchIncludeFood(
  state: ShowcaseSearchFilterSnapshot,
  food: AvoidFoodItemOption,
  ctx: ShowcaseSearchActionContext,
): ShowcaseSearchActionResult {
  const next = cloneSnapshot(state)
  const ids = resolveFoodIngredientIds(food, ctx.ingredientNameToIds)
  let removedFromAvoid = false

  if (
    ids.length > 0 &&
    ids.some((id) => next.excludedIngredients.includes(id))
  ) {
    const idSet = new Set(ids)
    next.excludedIngredients = next.excludedIngredients.filter(
      (id) => !idSet.has(id),
    )
    const foodSourceKey = `food:${food.name}`
    if (foodSourceKey in next.draftAvoidSources) {
      delete next.draftAvoidSources[foodSourceKey]
      cleanupDogAvoidStateIfEmpty(next)
    }
    next.pendingAvoidAllergenLabel = ''
    removedFromAvoid = true
  }

  // 独立检查大类/动物全源覆盖，避免单品移出后仍被 avoidTagIds 排空
  const coveringReason = findCoveringAvoidReason(
    food,
    next.avoidTagIds,
    ctx.avoidGroups,
  )
  if (coveringReason) {
    return {
      nextState: next,
      changed: removedFromAvoid,
      avoidChanged: removedFromAvoid,
      toast: `当前已避开${coveringReason}，请先在「避开」中取消`,
    }
  }

  // 与「肉类/水产」同名已选项去重（如已勾 seafood:三文鱼）
  const matchedProteinKey = findMatchingProteinKeyByLabel(
    food.name,
    ctx.proteinOptions,
  )
  if (matchedProteinKey && next.proteinKeys.includes(matchedProteinKey)) {
    const clearedRedundantSearch =
      next.searchQuery.trim().toLowerCase() === food.name.toLowerCase()
    if (clearedRedundantSearch) next.searchQuery = ''
    return {
      nextState: next,
      changed: removedFromAvoid || clearedRedundantSearch,
      avoidChanged: removedFromAvoid,
      toast: removedFromAvoid
        ? `已移出避开，保留包含「${food.name}」`
        : `已包含「${food.name}」`,
    }
  }

  const alreadyIncluded = next.includeIngredientNames.some(
    (n) => n.toLowerCase() === food.name.toLowerCase(),
  )
  if (!alreadyIncluded) {
    next.includeIngredientNames.push(food.name)
  }

  const clearedRedundantSearch =
    next.searchQuery.trim().toLowerCase() === food.name.toLowerCase()
  if (clearedRedundantSearch) {
    next.searchQuery = ''
  }

  return {
    nextState: next,
    changed: !alreadyIncluded || removedFromAvoid || clearedRedundantSearch,
    avoidChanged: removedFromAvoid,
    toast: removedFromAvoid
      ? `已移出避开，改为包含「${food.name}」`
      : undefined,
  }
}

/**
 * 搜索栏选「包含「物种/大类」」状态转移：
 * - 若该物种/大类在避开标签中，直接移出并清理关联来源；若被更上层父大类覆盖则提示先去避开取消
 * - 若可映射到「肉类/水产」的 proteinKey（如 meat:牛肉），直接复用并去重，不出现双标签
 * - 否则写入 includeTagIds（后端精确大类包含）
 */
export function applyShowcaseSearchIncludeTag(
  state: ShowcaseSearchFilterSnapshot,
  tag: SearchIntentTagCandidate,
  ctx: ShowcaseSearchActionContext,
): ShowcaseSearchActionResult {
  const next = cloneSnapshot(state)
  let removedFromAvoid = false

  if (next.avoidTagIds.includes(tag.tagId)) {
    next.avoidTagIds = next.avoidTagIds.filter((id) => id !== tag.tagId)
    const tagSourceKey = `tag:${tag.tagId}`
    if (tagSourceKey in next.draftAvoidSources) {
      delete next.draftAvoidSources[tagSourceKey]
      cleanupDogAvoidStateIfEmpty(next)
    }
    next.pendingAvoidAllergenLabel = ''
    removedFromAvoid = true
  }

  // 若物种的父大类仍在避开清单中（例如避开了整类肉类/水产），提示先在避开中取消
  if (
    tag.kind === 'species' &&
    tag.groupTagId &&
    tag.groupTagId !== tag.tagId &&
    next.avoidTagIds.includes(tag.groupTagId)
  ) {
    const parentGroup = ctx.avoidGroups.find((g) => g.tagId === tag.groupTagId)
    const parentLabel = parentGroup ? `整类「${parentGroup.label}」` : '所属大类'
    return {
      nextState: next,
      changed: removedFromAvoid,
      avoidChanged: removedFromAvoid,
      toast: `当前已避开${parentLabel}，请先在「避开」中取消`,
    }
  }

  let added = false
  if (tag.proteinKey) {
    if (!next.proteinKeys.includes(tag.proteinKey)) {
      next.proteinKeys.push(tag.proteinKey)
      added = true
    }
  } else {
    if (!next.includeTagIds.includes(tag.tagId)) {
      next.includeTagIds.push(tag.tagId)
      added = true
    }
  }

  const clearedRedundantSearch = tag.matchAliases.some(
    (alias) =>
      next.searchQuery.trim().toLowerCase() === alias.trim().toLowerCase(),
  )
  if (clearedRedundantSearch) {
    next.searchQuery = ''
  }

  return {
    nextState: next,
    changed: added || removedFromAvoid || clearedRedundantSearch,
    avoidChanged: removedFromAvoid,
    toast: removedFromAvoid
      ? `已移出避开，改为包含「${tag.rawLabel}」`
      : !added
        ? `已包含「${tag.rawLabel}」`
        : undefined,
  }
}

/**
 * 搜索栏选「避开「具体食材」」状态转移：
 * - 校验整类覆盖与空 ID 安全边界
 * - 加入单品避开并清掉过期外部过敏汇总标签，确保新避开标签可见
 * - 仅清理与新避开食材冲突的正向条件（同名 includeIngredientNames / 同名 proteinKeys / 冲突 searchQuery），保留无关搜索条件
 */
export function applyShowcaseSearchAvoidFood(
  state: ShowcaseSearchFilterSnapshot,
  food: AvoidFoodItemOption,
  ctx: ShowcaseSearchActionContext,
): ShowcaseSearchActionResult {
  const next = cloneSnapshot(state)
  const coveringReason = findCoveringAvoidReason(
    food,
    next.avoidTagIds,
    ctx.avoidGroups,
  )

  const clearConflictingPositives = (): boolean => {
    let posChanged = false
    const beforeIncLen = next.includeIngredientNames.length
    next.includeIngredientNames = next.includeIngredientNames.filter(
      (n) => n.toLowerCase() !== food.name.toLowerCase(),
    )
    if (next.includeIngredientNames.length !== beforeIncLen) posChanged = true

    const matchedProteinKey = findMatchingProteinKeyByLabel(
      food.name,
      ctx.proteinOptions,
    )
    if (matchedProteinKey && next.proteinKeys.includes(matchedProteinKey)) {
      next.proteinKeys = next.proteinKeys.filter((k) => k !== matchedProteinKey)
      posChanged = true
    }

    if (isKeywordConflictingWithTerm(next.searchQuery, food.name)) {
      next.searchQuery = ''
      posChanged = true
    }
    return posChanged
  }

  if (coveringReason) {
    const posChanged = clearConflictingPositives()
    return {
      nextState: next,
      changed: posChanged,
      avoidChanged: false,
      toast: `「${food.name}」已在${coveringReason}避开范围内`,
    }
  }

  const ids = resolveFoodIngredientIds(food, ctx.ingredientNameToIds)
  if (ids.length === 0) {
    return {
      nextState: next,
      changed: false,
      avoidChanged: false,
      toast: `暂无法直接避开「${food.name}」，请到「避开」中筛选`,
    }
  }

  const alreadyAvoided = ids.some((id) =>
    next.excludedIngredients.includes(id),
  )
  if (!alreadyAvoided) {
    next.excludedIngredients = Array.from(
      new Set([...next.excludedIngredients, ...ids]),
    )
    next.pendingAvoidAllergenLabel = ''
  }

  const posChanged = clearConflictingPositives()

  return {
    nextState: next,
    changed: !alreadyAvoided || posChanged,
    avoidChanged: !alreadyAvoided,
    toast: alreadyAvoided
      ? `「${food.name}」已在避开清单中`
      : `已将「${food.name}」加入避开清单`,
  }
}

/**
 * 搜索栏选「避开「物种/大类」」状态转移：
 * - 整类禁用时阻止并提示
 * - 加入 avoidTagIds，自动去重已被覆盖的单品避开，清理冲突正向条件，保留无关搜索条件
 */
export function applyShowcaseSearchAvoidTag(
  state: ShowcaseSearchFilterSnapshot,
  tag: SearchIntentTagCandidate,
  ctx: ShowcaseSearchActionContext,
): ShowcaseSearchActionResult {
  const next = cloneSnapshot(state)
  if (tag.avoidDisabled) {
    return {
      nextState: next,
      changed: false,
      avoidChanged: false,
      toast: `整类「${tag.rawLabel}」会排空全店，请选择具体食材`,
    }
  }

  const alreadyAvoided = next.avoidTagIds.includes(tag.tagId)
  if (!alreadyAvoided) {
    next.avoidTagIds.push(tag.tagId)
    next.pendingAvoidAllergenLabel = ''

    // 自动去重已被新避开大类/物种覆盖的单品避开，并同步清理对应 draftAvoidSources 避免后续残留隐形过滤
    const currentNames = Array.from(
      new Set(
        next.excludedIngredients
          .map((id) => ctx.ingredientIdToName[id])
          .filter((name): name is string => Boolean(name)),
      ),
    )
    const keptNames = new Set(
      pruneCoveredFoodNames(currentNames, next.avoidTagIds, ctx.avoidGroups),
    )
    let removedDogSource = false
    for (const name of currentNames) {
      if (!keptNames.has(name)) {
        const foodSourceKey = `food:${name}`
        if (foodSourceKey in next.draftAvoidSources) {
          delete next.draftAvoidSources[foodSourceKey]
          removedDogSource = true
        }
      }
    }
    if (removedDogSource) {
      cleanupDogAvoidStateIfEmpty(next)
    }
    next.excludedIngredients = next.excludedIngredients.filter((id) => {
      const name = ctx.ingredientIdToName[id]
      return !name || keptNames.has(name)
    })
  }

  let posChanged = false
  const coveredTagIds = expandAvoidTagIdsWithChildren([tag.tagId], ctx.avoidGroups)
  const coveredFoodNames = collectFoodNamesCoveredByTagIds(
    [tag.tagId],
    ctx.avoidGroups,
  )

  const beforeIncludeTagLen = next.includeTagIds.length
  next.includeTagIds = next.includeTagIds.filter((id) => !coveredTagIds.has(id))
  if (next.includeTagIds.length !== beforeIncludeTagLen) posChanged = true

  const beforeProteinLen = next.proteinKeys.length
  next.proteinKeys = next.proteinKeys.filter(
    (pKey) =>
      pKey !== tag.proteinKey &&
      !isProteinKeyCoveredByAvoidTag(
        pKey,
        tag.tagId,
        coveredTagIds,
        coveredFoodNames,
        ctx.avoidGroups,
        ctx.proteinOptions,
      ),
  )
  if (next.proteinKeys.length !== beforeProteinLen) posChanged = true

  const beforeIncLen = next.includeIngredientNames.length
  next.includeIngredientNames = next.includeIngredientNames.filter(
    (n) => !coveredFoodNames.has(normalizeFoodNameKey(n)),
  )
  if (next.includeIngredientNames.length !== beforeIncLen) posChanged = true

  if (
    tag.matchAliases.some((alias) =>
      isKeywordConflictingWithTerm(next.searchQuery, alias),
    )
  ) {
    next.searchQuery = ''
    posChanged = true
  }

  return {
    nextState: next,
    changed: !alreadyAvoided || posChanged,
    avoidChanged: !alreadyAvoided,
    toast: alreadyAvoided
      ? `「${tag.avoidLabel}」已在避开清单中`
      : `已将「${tag.avoidLabel}」加入避开清单`,
  }
}

/**
 * 抽屉确认或外部过敏带入后，反向清理与新避开项冲突或与「肉类/水产」重复的搜索精确包含条件。
 */
export function reconcileShowcaseIncludesWithShelfFilters(
  state: Pick<
    ShowcaseSearchFilterSnapshot,
    | 'proteinKeys'
    | 'includeIngredientNames'
    | 'includeTagIds'
    | 'avoidTagIds'
    | 'excludedIngredients'
  >,
  ctx: ShowcaseSearchActionContext,
): {
  includeIngredientNames: string[]
  includeTagIds: string[]
  changed: boolean
} {
  const excludedFoodNames = new Set(
    state.excludedIngredients
      .map((id) => ctx.ingredientIdToName[id])
      .filter((name): name is string => Boolean(name))
      .map((n) => normalizeFoodNameKey(n)),
  )
  const coveredByAvoidTags = collectFoodNamesCoveredByTagIds(
    state.avoidTagIds,
    ctx.avoidGroups,
  )
  const coveredAvoidTagIds = expandAvoidTagIdsWithChildren(
    state.avoidTagIds,
    ctx.avoidGroups,
  )
  const selectedProteinLabels = new Set(
    state.proteinKeys
      .map((pKey) => {
        const opt = ctx.proteinOptions.find((p) => p.value === pKey)
        return normalizeFoodNameKey(opt?.label || pKey.split(':')[1] || '')
      })
      .filter(Boolean),
  )

  const nextIncludeNames = state.includeIngredientNames.filter((name) => {
    const norm = normalizeFoodNameKey(name)
    if (!norm) return false
    if (excludedFoodNames.has(norm)) return false
    if (coveredByAvoidTags.has(norm)) return false
    if (selectedProteinLabels.has(norm)) return false
    return true
  })

  const nextIncludeTagIds = state.includeTagIds.filter(
    (tagId) => !coveredAvoidTagIds.has(tagId),
  )

  const changed =
    nextIncludeNames.length !== state.includeIngredientNames.length ||
    nextIncludeTagIds.length !== state.includeTagIds.length

  return {
    includeIngredientNames: nextIncludeNames,
    includeTagIds: nextIncludeTagIds,
    changed,
  }
}

export function buildCardIngredientSegments(
  items: ReadonlyArray<{ name: string }>,
  matchedIngredients: readonly string[] | undefined,
  searchKeyword: string,
): {
  topSegments: Array<{ name: string; hit: boolean }>
  extraMatched: string[]
} {
  const matchedSet = new Set(
    (matchedIngredients || []).map((n) => String(n || '').trim()).filter(Boolean),
  )
  const q = String(searchKeyword || '').trim().toLowerCase()
  const topNames = new Set<string>()

  const topSegments = (items || []).map((item) => {
    const name = String(item?.name || '').trim()
    topNames.add(name)
    const hit =
      matchedSet.has(name) ||
      (q.length > 0 && name.toLowerCase().includes(q))
    return { name, hit }
  })

  const extraMatched = Array.from(matchedSet).filter((name) => !topNames.has(name))
  return { topSegments, extraMatched }
}
