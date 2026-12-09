import type {
  CatalogSeriesInsight,
  CatalogSeriesShelfPeer,
  DesignerItem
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

function tokensOverlap(a: string, b: string): boolean {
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
          if (tokensOverlap(food, protein)) {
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
