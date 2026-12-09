import type {
  FediafDogScenario,
  RecipeDesignerSeriesCard,
  RecipeDesignerSeriesStage,
  TaxonomyKindView,
  TaxonomyNodeView,
} from '@/types/recipeDesigner'
import { isTemporarySeriesName } from './seriesName'

export const STAGE_SHORT_LABELS: Record<string, string> = {
  PUPPY_UNDER_14_WEEKS: '幼犬<14周',
  PUPPY_14_WEEKS_PLUS: '幼犬≥14周',
  REPRODUCTION: '繁殖期',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能成犬',
  HIGH_ACTIVITY_ADULT: '普通成犬',
}

export const STAGE_TABLE_LABELS: Record<string, string> = {
  PUPPY_UNDER_14_WEEKS: '幼<14',
  PUPPY_14_WEEKS_PLUS: '幼≥14',
  REPRODUCTION: '繁殖',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能',
  HIGH_ACTIVITY_ADULT: '普成',
}

export const LIFE_STAGE_TO_SCENARIO: Record<string, FediafDogScenario> = {
  PUPPY_UNDER_14_WEEKS: 'EARLY_GROWTH_REPRODUCTION',
  REPRODUCTION: 'REPRODUCTION',
  PUPPY_14_WEEKS_PLUS: 'LATE_GROWTH',
  LOW_ACTIVITY_ADULT_OR_SENIOR: 'ADULT_MER_95',
  HIGH_ACTIVITY_ADULT: 'ADULT_MER_110',
}

export type StageVisualState = 'PENDING_UPDATE' | 'PUBLISHED' | 'DRAFT' | 'BLANK'

export function getStageShortLabel(stage: Pick<RecipeDesignerSeriesStage, 'lifeStage' | 'label'>): string {
  return STAGE_SHORT_LABELS[stage.lifeStage] ?? stage.label
}

export function getStageTableLabel(stage: Pick<RecipeDesignerSeriesStage, 'lifeStage' | 'label'>): string {
  return STAGE_TABLE_LABELS[stage.lifeStage] ?? getStageShortLabel(stage)
}

export function resolveStageVisualState(stage: RecipeDesignerSeriesStage): {
  state: StageVisualState
  statusText: string
} {
  const hasPending =
    Boolean(stage.hasPendingUpdate) ||
    (Boolean(stage.recipeId) && (stage.status === 'MODIFIED' || stage.status === 'SUBMITTED'))
  if (hasPending) {
    return { state: 'PENDING_UPDATE', statusText: '待重发' }
  }
  if (stage.recipeId) {
    return { state: 'PUBLISHED', statusText: '已发布' }
  }
  if (stage.draftId) {
    return { state: 'DRAFT', statusText: '草稿中' }
  }
  return { state: 'BLANK', statusText: '空白' }
}

export type SeriesTabKey = 'CATALOG' | 'PRIVATE' | 'ORDER'

export function resolveSeriesPrimaryAction(
  card: RecipeDesignerSeriesCard,
  tab: SeriesTabKey
): { label: string; buttonType: 'primary' | 'default'; plain: boolean } {
  if (tab === 'PRIVATE' || card.businessStatus === 'PRIVATE_CUSTOM') {
    return { label: '查看详情', buttonType: 'default', plain: true }
  }
  if (tab === 'ORDER') {
    return { label: '继续设计', buttonType: 'primary', plain: false }
  }
  const hasPending =
    Boolean(card.hasReleaseDraft) ||
    Boolean(card.hasPendingUpdates) ||
    (card.pendingStageCount ?? 0) > 0
  if (card.businessStatus === 'PUBLIC' && hasPending) {
    return { label: '发布更新', buttonType: 'primary', plain: false }
  }
  if (card.businessStatus === 'PUBLIC') {
    return { label: '发布管理', buttonType: 'default', plain: true }
  }
  return { label: '检查并上线', buttonType: 'primary', plain: false }
}

export function buildSeriesStatusNote(
  card: RecipeDesignerSeriesCard,
  tab: SeriesTabKey
): { text: string; tone: 'warning' | 'primary' | 'muted' } {
  if (tab === 'PRIVATE' || card.businessStatus === 'PRIVATE_CUSTOM') {
    return {
      text: '历史单犬私人定制 · 不会在商城公开展示，可复制为通用产品线',
      tone: 'muted',
    }
  }
  if (tab === 'ORDER') {
    return {
      text: card.orderNo ? `绑定订单 ${card.orderNo} · 完成后在订单页交付` : '订单定制配方',
      tone: 'muted',
    }
  }

  const pendingStages = Number(card.pendingStageCount ?? 0)
  if (pendingStages > 0 && card.hasReleaseDraft) {
    return {
      text: `${pendingStages} 个阶段有新修改待重发，展示资料也有草稿`,
      tone: 'primary',
    }
  }
  if (pendingStages > 0) {
    return {
      text: `${pendingStages} 个阶段有新修改待重新发布`,
      tone: 'primary',
    }
  }
  if (card.businessStatus === 'PUBLIC' && card.hasReleaseDraft) {
    return {
      text: '展示资料或归类有新草稿待发布',
      tone: 'primary',
    }
  }

  const missing = Array.isArray(card.missingFields) ? card.missingFields : []
  if (missing.length > 0) {
    return {
      text: `缺${missing.join('、')}`,
      tone: 'warning',
    }
  }
  if (isTemporarySeriesName(card.name)) {
    return {
      text: '仍为临时名称，发布前请先改名',
      tone: 'warning',
    }
  }

  const totalStages = Array.isArray(card.stages) ? card.stages.length : 5
  const publishedStages = Math.min(Number(card.publishedStageCount ?? 0), totalStages)
  if (card.businessStatus === 'PUBLIC') {
    return {
      text:
        publishedStages >= totalStages
          ? `${totalStages}/${totalStages} 阶段齐备 · 线上运行中`
          : `线上运行中（已发布 ${publishedStages}/${totalStages} 阶段）`,
      tone: 'muted',
    }
  }

  const draftedStages = (card.stages ?? []).filter((stage) => Boolean(stage.draftId)).length
  if (draftedStages === 0) {
    return {
      text: '空草稿，点上方任意生命阶段开始配比',
      tone: 'muted',
    }
  }
  return {
    text: `资料齐备，已设计 ${draftedStages} 个阶段，可检查上线`,
    tone: 'primary',
  }
}

export interface TaxonomyFilterGroup {
  kindId: string
  kindName: string
  options: Array<{ id: string; label: string }>
}

function collectLeafNodes(nodes: TaxonomyNodeView[], prefix: string[] = []): Array<{ id: string; label: string }> {
  return nodes.flatMap((node) => {
    const path = [...prefix, node.name]
    if (node.children && node.children.length > 0) {
      return collectLeafNodes(node.children, path)
    }
    return [{ id: node.id, label: path.join(' › ') }]
  })
}

export function buildTaxonomyFilterGroups(kinds: TaxonomyKindView[]): TaxonomyFilterGroup[] {
  return kinds
    .map((kind) => ({
      kindId: kind.id,
      kindName: kind.name,
      options: collectLeafNodes(kind.nodes ?? []),
    }))
    .filter((group) => group.options.length > 0)
}
