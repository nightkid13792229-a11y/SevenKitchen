import type { DesignRecipeDraftDetail } from '@/types/recipeDesigner'

export type WrapupItemTone = 'ok' | 'warn' | 'muted'
export type WrapupCapsuleTone = 'readonly' | 'ready' | 'incomplete'

export interface EditorWrapupStatus {
  coverUrl: string
  summaryText: string
  stepCount: number
  coverReady: boolean
  summaryReady: boolean
  stepsReady: boolean
  requiredReady: boolean
  requiredMissingCount: number
  capsuleTone: WrapupCapsuleTone
  coverLabel: string
  coverTone: WrapupItemTone
  summaryLabel: string
  summaryTone: WrapupItemTone
  stepsLabel: string
  stepsTone: WrapupItemTone
  compactBadgeText: string
  compactBadgeTone: WrapupItemTone
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function resolveCatalogSeriesPresentation(
  series: DesignRecipeDraftDetail['series']
): { coverUrl: string; sellingPoint: string } {
  if (!series) {
    return { coverUrl: '', sellingPoint: '' }
  }
  const releaseDraft =
    series.releaseDraft && typeof series.releaseDraft === 'object'
      ? series.releaseDraft
      : null
  const touched = new Set(
    Array.isArray(releaseDraft?.touched)
      ? releaseDraft.touched.map((field) => String(field).trim())
      : []
  )

  const coverUrl =
    releaseDraft && touched.has('coverImageUrl')
      ? normalizeText(releaseDraft.coverImageUrl)
      : normalizeText(series.coverImageUrl)

  const sellingPoint =
    releaseDraft && touched.has('sellingPoint')
      ? normalizeText(releaseDraft.sellingPoint)
      : normalizeText(series.sellingPoint)

  return { coverUrl, sellingPoint }
}

/**
 * 统一解析编辑器顶部「收尾状态胶囊」与悬停速览卡的数据与展示状态：
 * - 订单定制（ORDER）：封面/思路取草稿字段；设计思路为选填，仅封面与步骤计入必填。
 * - 通用产品线（CATALOG）：封面/卖点严格按后端 `resolveEffectiveSeriesWorkbenchPresentation`
 *   口径取 `series.releaseDraft`（已改动字段优先）回退 `series` 已发布值；封面、卖点、步骤均计入必填。
 * - 只读归档（readOnly）：全部缺项以中性灰展示，避免给已锁定历史单发出编辑/交付警告。
 */
export function resolveEditorWrapupStatus(params: {
  draft: DesignRecipeDraftDetail | null | undefined
  isOrderDesign: boolean
  readOnly?: boolean
}): EditorWrapupStatus {
  const { draft, isOrderDesign, readOnly = false } = params

  const catalogPresentation = !isOrderDesign
    ? resolveCatalogSeriesPresentation(draft?.series)
    : null

  const coverUrl = isOrderDesign
    ? normalizeText(draft?.coverImageUrl)
    : (catalogPresentation?.coverUrl ?? '')

  const summaryText = isOrderDesign
    ? normalizeText(draft?.designRationale)
    : (catalogPresentation?.sellingPoint ?? '')

  const rawSteps =
    (draft as { productionSteps?: unknown; productionStepsJson?: unknown } | null | undefined)
      ?.productionSteps ??
    (draft as { productionStepsJson?: unknown } | null | undefined)?.productionStepsJson
  const stepCount = Array.isArray(rawSteps) ? rawSteps.length : 0

  const coverReady = Boolean(coverUrl)
  const summaryReady = Boolean(summaryText)
  const stepsReady = stepCount > 0

  const requiredMissingCount =
    (coverReady ? 0 : 1) +
    (!isOrderDesign && !summaryReady ? 1 : 0) +
    (stepsReady ? 0 : 1)
  const requiredReady = requiredMissingCount === 0

  const capsuleTone: WrapupCapsuleTone = readOnly
    ? 'readonly'
    : requiredReady
      ? 'ready'
      : 'incomplete'

  const coverLabel = coverReady ? '封面✓' : readOnly ? '无封面' : '缺封面'
  const coverTone: WrapupItemTone = coverReady ? 'ok' : readOnly ? 'muted' : 'warn'

  const summaryLabel = isOrderDesign
    ? summaryReady
      ? '思路✓'
      : '思路未填'
    : summaryReady
      ? '卖点✓'
      : readOnly
        ? '无卖点'
        : '缺卖点'
  const summaryTone: WrapupItemTone = summaryReady
    ? 'ok'
    : isOrderDesign || readOnly
      ? 'muted'
      : 'warn'

  const stepsLabel = stepsReady
    ? `步骤${stepCount}步`
    : readOnly
      ? '无步骤'
      : '缺步骤'
  const stepsTone: WrapupItemTone = stepsReady ? 'ok' : readOnly ? 'muted' : 'warn'

  const filledCount = (coverReady ? 1 : 0) + (summaryReady ? 1 : 0) + (stepsReady ? 1 : 0)
  const compactBadgeText = readOnly
    ? `${filledCount}/3`
    : requiredReady
      ? '资料齐'
      : `缺${requiredMissingCount}项`
  const compactBadgeTone: WrapupItemTone = readOnly
    ? 'muted'
    : requiredReady
      ? 'ok'
      : 'warn'

  return {
    coverUrl,
    summaryText,
    stepCount,
    coverReady,
    summaryReady,
    stepsReady,
    requiredReady,
    requiredMissingCount,
    capsuleTone,
    coverLabel,
    coverTone,
    summaryLabel,
    summaryTone,
    stepsLabel,
    stepsTone,
    compactBadgeText,
    compactBadgeTone,
  }
}
