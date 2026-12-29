import { describe, expect, it } from 'vitest'
import type { DesignRecipeDraftDetail } from '@/types/recipeDesigner'
import { resolveEditorWrapupStatus } from './wrapupStatus'

function makeDraft(overrides: Record<string, unknown> = {}): DesignRecipeDraftDetail {
  return {
    id: 'draft-1',
    name: '测试食谱',
    version: 1,
    status: 'DRAFT',
    reviewStatus: 'PENDING',
    fediafDogScenario: 'ADULT_LOW_ENERGY',
    totalWeightG: 500,
    targetHealthTags: [],
    applicableLifeStages: ['ADULT'],
    items: [],
    ...overrides,
  } as DesignRecipeDraftDetail
}

describe('resolveEditorWrapupStatus', () => {
  it('ORDER mode: treats designRationale as optional (muted when missing, still ready when cover + steps exist)', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        coverImageUrl: 'https://cdn.example.com/order-cover.jpg',
        designRationale: '',
        productionSteps: [{ step: 1, text: '蒸熟拌匀' }],
      }),
      isOrderDesign: true,
    })

    expect(status.coverUrl).toBe('https://cdn.example.com/order-cover.jpg')
    expect(status.requiredReady).toBe(true)
    expect(status.requiredMissingCount).toBe(0)
    expect(status.capsuleTone).toBe('ready')
    expect(status.summaryLabel).toBe('思路未填')
    expect(status.summaryTone).toBe('muted')
    expect(status.stepsLabel).toBe('步骤1步')
    expect(status.compactBadgeText).toBe('资料齐')
  })

  it('ORDER mode: marks incomplete when cover or steps are missing', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        coverImageUrl: null,
        designRationale: '低脂高蛋白思路',
        productionSteps: [],
      }),
      isOrderDesign: true,
    })

    expect(status.requiredReady).toBe(false)
    expect(status.requiredMissingCount).toBe(2)
    expect(status.capsuleTone).toBe('incomplete')
    expect(status.coverLabel).toBe('缺封面')
    expect(status.coverTone).toBe('warn')
    expect(status.summaryLabel).toBe('思路✓')
    expect(status.stepsLabel).toBe('缺步骤')
    expect(status.compactBadgeText).toBe('缺2项')
  })

  it('CATALOG mode: reads series.releaseDraft overrides when touched, falling back to published series fields (not legacy draft fields)', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        coverImageUrl: 'https://stale.example.com/legacy.jpg',
        sellingPoint: '旧草稿文案',
        productionSteps: [{ step: 1, text: '备料' }, { step: 2, text: '拌匀' }],
        series: {
          id: 's-1',
          name: '鸭肉小米',
          designMode: 'CATALOG',
          coverImageUrl: 'https://cdn.example.com/published-cover.jpg',
          sellingPoint: '已发布卖点',
          releaseDraft: {
            coverImageUrl: 'https://cdn.example.com/draft-cover.jpg',
            sellingPoint: null,
            touched: ['coverImageUrl'],
          },
        },
      }),
      isOrderDesign: false,
    })

    expect(status.coverUrl).toBe('https://cdn.example.com/draft-cover.jpg')
    expect(status.summaryText).toBe('已发布卖点')
    expect(status.requiredReady).toBe(true)
    expect(status.capsuleTone).toBe('ready')
    expect(status.coverLabel).toBe('封面✓')
    expect(status.summaryLabel).toBe('卖点✓')
    expect(status.stepsLabel).toBe('步骤2步')
  })

  it('CATALOG mode: respects explicit clear in releaseDraft when touched', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        productionSteps: [{ step: 1, text: '备料' }],
        series: {
          id: 's-1',
          name: '鸭肉小米',
          designMode: 'CATALOG',
          coverImageUrl: 'https://cdn.example.com/published-cover.jpg',
          sellingPoint: '已发布卖点',
          releaseDraft: {
            coverImageUrl: '',
            sellingPoint: '',
            touched: ['coverImageUrl', 'sellingPoint'],
          },
        },
      }),
      isOrderDesign: false,
    })

    expect(status.coverReady).toBe(false)
    expect(status.summaryReady).toBe(false)
    expect(status.requiredReady).toBe(false)
    expect(status.requiredMissingCount).toBe(2)
    expect(status.coverLabel).toBe('缺封面')
    expect(status.summaryLabel).toBe('缺卖点')
    expect(status.summaryTone).toBe('warn')
    expect(status.compactBadgeText).toBe('缺2项')
  })

  it('readOnly archive mode: uses neutral readonly tone and non-warning labels even when legacy items are missing', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        coverImageUrl: null,
        designRationale: '历史思路',
        productionSteps: [],
      }),
      isOrderDesign: true,
      readOnly: true,
    })

    expect(status.capsuleTone).toBe('readonly')
    expect(status.coverLabel).toBe('无封面')
    expect(status.coverTone).toBe('muted')
    expect(status.stepsLabel).toBe('无步骤')
    expect(status.stepsTone).toBe('muted')
    expect(status.compactBadgeText).toBe('1/3')
    expect(status.compactBadgeTone).toBe('muted')
  })

  it('reads backend productionStepsJson fallback when productionSteps is absent', () => {
    const status = resolveEditorWrapupStatus({
      draft: makeDraft({
        coverImageUrl: 'https://cdn.example.com/c.jpg',
        productionStepsJson: [{ step: 1, text: '蒸熟' }, { step: 2, text: '拌匀' }],
      }),
      isOrderDesign: true,
    })
    expect(status.stepCount).toBe(2)
    expect(status.stepsReady).toBe(true)
    expect(status.stepsLabel).toBe('步骤2步')
    expect(status.requiredReady).toBe(true)
  })

  it('CATALOG + readOnly mode: uses neutral 无卖点 and handles null/whitespace/untouched releaseDraft safely', () => {
    const readonlyCatalog = resolveEditorWrapupStatus({
      draft: makeDraft({
        productionStepsJson: [],
        series: {
          id: 's-ro',
          name: '归档系列',
          designMode: 'CATALOG',
          coverImageUrl: '   ',
          sellingPoint: null,
          releaseDraft: {
            coverImageUrl: 'https://ignored-because-untouched.example.com/x.jpg',
            sellingPoint: '未标记 touched 不应生效',
            touched: [],
          },
        },
      }),
      isOrderDesign: false,
      readOnly: true,
    })
    expect(readonlyCatalog.capsuleTone).toBe('readonly')
    expect(readonlyCatalog.coverUrl).toBe('')
    expect(readonlyCatalog.summaryText).toBe('')
    expect(readonlyCatalog.summaryLabel).toBe('无卖点')
    expect(readonlyCatalog.summaryTone).toBe('muted')
    expect(readonlyCatalog.compactBadgeText).toBe('0/3')

    const nullDraftStatus = resolveEditorWrapupStatus({
      draft: null,
      isOrderDesign: false,
    })
    expect(nullDraftStatus.requiredReady).toBe(false)
    expect(nullDraftStatus.requiredMissingCount).toBe(3)
    expect(nullDraftStatus.stepCount).toBe(0)
  })
})
