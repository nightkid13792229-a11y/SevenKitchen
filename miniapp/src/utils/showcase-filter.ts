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
  { key: 'newest', label: '最新上新', short: '排序', desc: '按食谱上新先后排序（默认）' },
  { key: 'views', label: '最多人看', short: '热门', desc: '按全阶段汇总浏览热度从高到低' },
  { key: 'favs', label: '最多收藏', short: '收藏', desc: '按家长收藏人气从高到低' },
  { key: 'price_asc', label: '参考价从低到高', short: '低价', desc: '每 100g 成品参考价由低到高' },
  { key: 'price_desc', label: '参考价从高到低', short: '高价', desc: '每 100g 成品参考价由高到低' },
]

export const SHOWCASE_NEED_DESCRIPTIONS: Record<string, string> = {
  易消化: '温和好吸收，适合肠胃敏感日常轮换',
  适口性优先: '香气浓郁，更受爱挑嘴狗狗欢迎',
  低脂: '脂肪控制更温和，适合体态管理或清淡期',
  挑食友好: '丰富肉香与食材层次，提升干饭积极性',
  单一蛋白: '仅含一种动物蛋白来源，适合过敏排查期',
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

export interface SearchIntentIncludeOption {
  label: string
  query: string
  food: AvoidFoodItemOption | null
  isExactKeyword?: boolean
}

export type SearchIntentPlan =
  | { mode: 'empty'; trimmed: '' }
  | { mode: 'single_food'; trimmed: string; food: AvoidFoodItemOption }
  | {
      mode: 'multi_food'
      trimmed: string
      includeOptions: SearchIntentIncludeOption[]
      avoidCandidates: AvoidFoodItemOption[]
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

/**
 * 根据搜索输入生成「包含 / 避开」意图选择方案：
 * - 空输入：展示热词
 * - 命中单个食材（或精确命中某具体食材且只展示主食材二选一时）：对称展示「包含 / 避开」二选一
 * - 命中多个食材：分组展示「包含（想吃）」与「避开（不想吃）」
 * - 未命中可避开食材：仅展示搜索确认入口
 */
export function resolveSearchIntentPlan(
  keyword: string,
  avoidGroups: readonly AvoidGroupOption[],
  totalSeriesCount: number,
  limit = 4,
): SearchIntentPlan {
  const trimmed = String(keyword || '').trim()
  if (!trimmed) {
    return { mode: 'empty', trimmed: '' }
  }

  const candidates = resolveQuickAvoidSearchCandidates(
    trimmed,
    avoidGroups,
    totalSeriesCount,
    limit,
  )

  if (candidates.length === 0) {
    return { mode: 'keyword_only', trimmed }
  }

  const lower = trimmed.toLowerCase()
  const exactCandidate = candidates.find(
    (item) => item.name.toLowerCase() === lower,
  )

  if (candidates.length === 1) {
    return {
      mode: 'single_food',
      trimmed,
      food: candidates[0],
    }
  }

  // 若用户输入的正是某个具体食材的完整名称（如「三文鱼」），优先以该食材做清晰二选一，避免被衍生复合名干扰
  if (exactCandidate) {
    return {
      mode: 'single_food',
      trimmed,
      food: exactCandidate,
    }
  }

  const includeOptions: SearchIntentIncludeOption[] = [
    {
      label: `含「${trimmed}」的食谱`,
      query: trimmed,
      food: null,
      isExactKeyword: true,
    },
    ...candidates.map((cand) => ({
      label: `包含「${cand.name}」`,
      query: cand.name,
      food: cand,
    })),
  ]

  return {
    mode: 'multi_food',
    trimmed,
    includeOptions,
    avoidCandidates: candidates,
  }
}

/**
 * 判断生效中的搜索词是否精确对应某个可筛选食材名称（用于在已选条件条显示「含：xxx」或「搜：xxx」）。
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
