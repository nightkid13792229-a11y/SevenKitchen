import type {
  CatalogSeriesInsight,
  CatalogSeriesShelfPeer,
  DesignerItem,
  PeerIngredientBrief,
  PeerIngredientGroups
} from '@/types/recipeDesigner'
import {
  isSupplementDesignerItem,
  itemIngredientName
} from '@/utils/recipeDesigner/itemIdentity'

export const SHORT_LIFE_STAGE_LABELS: Record<string, string> = {
  HIGH_ACTIVITY_ADULT: '普通成年犬',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能量 / 老年犬',
  PUPPY_14_WEEKS_PLUS: '14周+ 幼犬',
  PUPPY_UNDER_14_WEEKS: '14周- 幼犬',
  REPRODUCTION: '繁殖期'
}

export function formatShortLifeStageLabel(
  lifeStage: string | null | undefined,
  fallback?: string
): string {
  const key = String(lifeStage ?? '').trim()
  if (key && SHORT_LIFE_STAGE_LABELS[key]) {
    return SHORT_LIFE_STAGE_LABELS[key]
  }
  return fallback || key || '未指定阶段'
}

function normalizeIngredientToken(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^(冰鲜|冷冻|新鲜|去皮|去骨|去油|有机|散养|鲜|嫩)/g, '')
    .replace(/\s+/g, '')
}

export function ingredientNamesOverlap(a: string, b: string): boolean {
  const na = normalizeIngredientToken(a)
  const nb = normalizeIngredientToken(b)
  if (!na || !nb) return false
  if (na === nb) return true
  const stripMeat = (s: string) => s.replace(/肉$/, '')
  const sa = stripMeat(na)
  const sb = stripMeat(nb)
  if (sa === sb && sa.length >= 2) return true
  const shorter = sa.length <= sb.length ? sa : sb
  const longer = sa.length <= sb.length ? sb : sa
  if (shorter.length >= 2 && longer.startsWith(shorter)) {
    return true
  }
  return false
}

const COMPARE_ORGAN_KW = ['肝', '心', '胗', '肾', '肚', '肺', '脾', '脑', '胰', '腰', '肠']
const COMPARE_SHELLFISH_KW = ['生蚝', '牡蛎', '青口贝', '贻贝', '扇贝', '花蛤', '海虹', '蛤蜊', '蛏子']
const COMPARE_PROTEIN_KW = [
  '鸡', '鸭', '鹅', '火鸡', '牛', '猪', '羊', '兔', '鹿', '鸵鸟', '袋鼠', '马肉', '鹌鹑', '鸽',
  '三文鱼', '鳕鱼', '青花鱼', '鲅鱼', '秋刀鱼', '沙丁鱼', '龙利鱼', '巴沙鱼', '鲈鱼', '多春鱼', '比目鱼', '带鱼', '黄鱼', '鲫鱼', '鲤鱼', '金枪鱼', '鱼', '虾', '蟹', '蛋'
]
const COMPARE_CARB_KW = ['米', '麦', '藜麦', '燕麦', '糙米', '小米', '大米', '玉米', '荞麦', '薏米', '红薯', '紫薯', '土豆', '马铃薯', '山药', '芋头', '莲藕']

export function groupCurrentItemsForCompare(
  items: DesignerItem[] | undefined,
  fallbackTopFoods: string[] = []
): PeerIngredientGroups {
  const groups: PeerIngredientGroups = {
    proteins: [],
    organsAndSeafood: [],
    carbs: [],
    vegAndOthers: []
  }
  const foods = (items ?? [])
    .filter((item) => item.includeInAssessment !== false && !isSupplementDesignerItem(item))
    .map((item) => ({
      name: (itemIngredientName(item) || item.name || item.nutritionFood?.displayNameZh || '').trim(),
      weightG: Math.max(0, Number(item.weightG ?? 0)),
      category: String(item.nutritionFood?.category ?? '').trim().toUpperCase()
    }))
    .filter((item) => item.name.length > 0 && item.name !== '水' && !item.name.includes('盐'))
    .sort((a, b) => b.weightG - a.weightG)

  if (foods.length === 0) {
    for (const name of fallbackTopFoods) {
      const clean = String(name ?? '').trim()
      if (!clean) continue
      classifyBriefIntoGroups(groups, { name: clean, ratioPercent: null }, '')
    }
    return groups
  }

  const totalWeight = foods.reduce((sum, item) => sum + item.weightG, 0)
  const seen = new Set<string>()
  for (const item of foods) {
    if (seen.has(item.name)) continue
    seen.add(item.name)
    const ratioPercent = totalWeight > 0 ? Math.round((item.weightG / totalWeight) * 1000) / 10 : null
    classifyBriefIntoGroups(groups, { name: item.name, ratioPercent }, item.category)
  }
  return groups
}

function classifyBriefIntoGroups(
  groups: PeerIngredientGroups,
  brief: PeerIngredientBrief,
  category: string
): void {
  const name = brief.name
  const isOrgan =
    category === 'ORGAN' ||
    (!name.includes('羊肚菌') && !name.includes('香肠') && COMPARE_ORGAN_KW.some((kw) => name.includes(kw)))
  if (isOrgan) {
    groups.organsAndSeafood.push(brief)
    return
  }
  if (COMPARE_SHELLFISH_KW.some((kw) => name.includes(kw))) {
    groups.organsAndSeafood.push(brief)
    return
  }
  if (
    category === 'PROTEIN' ||
    category === 'AQUATIC' ||
    category === 'EGG' ||
    (!name.includes('羊肚菌') && !name.includes('牛油果') && !name.includes('油') && COMPARE_PROTEIN_KW.some((kw) => name.includes(kw)))
  ) {
    groups.proteins.push(brief)
    return
  }
  if (category === 'CARB' || COMPARE_CARB_KW.some((kw) => name.includes(kw))) {
    groups.carbs.push(brief)
    return
  }
  groups.vegAndOthers.push(brief)
}

export function extractCurrentFoodNames(items: DesignerItem[] | undefined): string[] {
  if (!Array.isArray(items) || items.length === 0) return []
  return [...items]
    .filter((item) => item.includeInAssessment !== false && !isSupplementDesignerItem(item))
    .sort((a, b) => Number(b.weightG ?? 0) - Number(a.weightG ?? 0))
    .map(
      (item) =>
        itemIngredientName(item) ||
        item.name ||
        item.nutritionFood?.displayNameZh ||
        ''
    )
    .filter(Boolean)
}

export interface PeerProteinClash {
  seriesId: string
  peerName: string
  matchedProtein: string
  matchedCurrentFood: string
}

export interface PeerProteinOverlapSummary {
  totalUniquePeers: number
  primaryFoodLabel: string | null
  clashes: PeerProteinClash[]
  clashedSeriesIds: string[]
}

export function analyzePeerProteinOverlap(
  currentFoodNames: string[],
  peersByNode: CatalogSeriesInsight['taxonomy']['peersByNode'] | undefined
): PeerProteinOverlapSummary {
  const uniquePeers = new Map<string, CatalogSeriesShelfPeer>()
  for (const group of peersByNode ?? []) {
    for (const peer of group.peers ?? []) {
      if (peer?.seriesId && !uniquePeers.has(peer.seriesId)) {
        uniquePeers.set(peer.seriesId, peer)
      }
    }
  }

  const candidateFoods = currentFoodNames.slice(0, 4)
  const primaryFoodLabel = candidateFoods[0] ?? null
  const clashes: PeerProteinClash[] = []

  if (candidateFoods.length > 0) {
    for (const peer of uniquePeers.values()) {
      const peerProteins = Array.isArray(peer.mainProteins) ? peer.mainProteins : []
      let found: PeerProteinClash | null = null
      for (const food of candidateFoods) {
        for (const protein of peerProteins) {
          if (ingredientNamesOverlap(food, protein)) {
            found = {
              seriesId: peer.seriesId,
              peerName: peer.name,
              matchedProtein: protein,
              matchedCurrentFood: food
            }
            break
          }
        }
        if (found) break
      }
      if (found) clashes.push(found)
    }
  }

  return {
    totalUniquePeers: uniquePeers.size,
    primaryFoodLabel,
    clashes,
    clashedSeriesIds: clashes.map((c) => c.seriesId)
  }
}

export interface MissingReleaseSummary {
  count: number
  labels: string[]
}

export function countMissingReleaseItems(
  series: CatalogSeriesInsight['series'] | null | undefined,
  hasTaxonomyLinks: boolean
): MissingReleaseSummary {
  if (!series) return { count: 0, labels: [] }
  const labels: string[] = []
  if (!series.hasCover) labels.push('封面')
  if (!series.hasSellingPoint) labels.push('卖点')
  if (!hasTaxonomyLinks) labels.push('需求分类')
  if (!series.healthTagNames?.length) labels.push('健康标签')
  return { count: labels.length, labels }
}

export function buildStageCopyAiPrompt(
  sourceStageLabel: string,
  targetStageLabel: string
): string {
  return `已从「${sourceStageLabel}」复制主食材骨架到本阶段，请保持核心肉类与主食骨架尽量一致，按「${targetStageLabel}」营养标准微调配比并复核钙磷与补剂。`
}
