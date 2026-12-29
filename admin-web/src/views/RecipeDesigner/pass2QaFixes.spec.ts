// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import {
  buildCrossMatrix,
  MULTI_OR_NO_PROTEIN_COL_ID
} from '@/utils/recipeDesigner/panoramaMatrix'
import type { CatalogTaxonomyPanoramaResult } from '@/types/recipeDesigner'

const mockGetDraft = vi.fn()
const mockAssessItems = vi.fn()

vi.mock('@/api/recipeDesigner', () => ({
  recipeDesignerApi: {
    getDraft: (...args: unknown[]) => mockGetDraft(...args),
    assessItems: (...args: unknown[]) => mockAssessItems(...args),
  },
}))

import CatalogStageCompareDialog from './components/CatalogStageCompareDialog.vue'
import EditorWrapupPreviewCard from './components/EditorWrapupPreviewCard.vue'
import editorSource from './Editor.vue?raw'
import releaseDrawerSource from './components/SeriesReleaseDrawer.vue?raw'

describe('RecipeDesigner Pass 2 QA Completions', () => {
  it('Phase 3.4: buildCrossMatrix filters DISABLED nodes and appends 双拼/无主蛋白 column for unassigned series', () => {
    const panorama: CatalogTaxonomyPanoramaResult = {
      summary: {
        publishedSeriesTotal: 2,
        draftSeriesTotal: 0,
        unclassifiedPublishedCount: 0,
        unclassifiedDraftCount: 0,
      },
      kinds: [
        {
          id: 'k-protein',
          code: 'MAIN_PROTEIN',
          name: '主蛋白',
          sort: 1,
          totalLeafCount: 2,
          coveredLeafCount: 1,
          nodes: [
            {
              id: 'p-duck',
              name: '鸭肉',
              parentId: null,
              isLeaf: true,
              sort: 1,
              publishedCount: 1,
              draftCount: 0,
              status: 'ACTIVE',
            } as any,
            {
              id: 'p-disabled',
              name: '已停用蛋白',
              parentId: null,
              isLeaf: true,
              sort: 2,
              publishedCount: 0,
              draftCount: 0,
              status: 'DISABLED',
            } as any,
          ],
        },
        {
          id: 'k-health',
          code: 'HEALTH_NEED',
          name: '健康需求',
          sort: 2,
          totalLeafCount: 1,
          coveredLeafCount: 1,
          nodes: [
            {
              id: 'h-lowfat',
              name: '低脂',
              parentId: null,
              isLeaf: true,
              sort: 1,
              publishedCount: 2,
              draftCount: 0,
              status: 'ACTIVE',
            } as any,
          ],
        },
      ],
      series: [
        {
          seriesId: 's-1',
          name: '南瓜鸭肉',
          businessStatus: 'PUBLIC',
          mainProteins: ['鸭肉'],
          mainCarbs: ['南瓜'],
          hasDraftTaxonomy: false,
          nodeIdsByKind: { MAIN_PROTEIN: 'p-duck', HEALTH_NEED: 'h-lowfat' },
        },
        {
          seriesId: 's-2',
          name: '鸭肉鱼肉双拼',
          businessStatus: 'PUBLIC',
          mainProteins: ['鸭肉', '三文鱼'],
          mainCarbs: ['红薯'],
          hasDraftTaxonomy: false,
          nodeIdsByKind: { HEALTH_NEED: 'h-lowfat' },
        },
      ],
    }

    const matrix = buildCrossMatrix(panorama, {
      rowKindCode: 'HEALTH_NEED',
      includeDailyRow: false,
    })

    expect(matrix.columns.map((c) => c.name)).toEqual(['鸭肉', '双拼 / 无主蛋白'])
    const lowfatRow = matrix.rows.find((r) => r.id === 'h-lowfat')!
    expect(lowfatRow.cells[MULTI_OR_NO_PROTEIN_COL_ID]?.publishedCount).toBe(1)
    expect(lowfatRow.cells[MULTI_OR_NO_PROTEIN_COL_ID]?.publishedSeries[0]?.name).toBe('鸭肉鱼肉双拼')
  })

  it('Phase 3.2: CatalogStageCompareDialog shows concrete core supplement dosages and SeriesReleaseDrawer exposes 5-stage compare', async () => {
    mockGetDraft.mockResolvedValue({
      id: 'd-adult',
      fediafDogScenario: 'ADULT_MER_110',
      items: [
        {
          id: 'i-food',
          name: '鸡胸肉',
          ingredientType: 'FOOD',
          weightG: 500,
          includeInAssessment: true,
          nutritionFood: { nutritionData: null },
        },
        {
          id: 'i-supp',
          name: '碳酸钙粉',
          ingredientType: 'SUPPLEMENT',
          ingredient: { name: '碳酸钙粉', type: 'SUPPLEMENT', unitDisplayLabel: 'g' },
          weightG: 4.5,
          includeInAssessment: true,
          nutritionFood: { nutritionData: null },
        },
      ],
    })
    mockAssessItems.mockResolvedValue({
      overallStatus: 'COMPLIANT',
      energyDensityKcalPerKg: 1200,
      macroMetrics: {
        crudeProtein: { dryMatterPercent: 32.5 },
        crudeFat: { dryMatterPercent: 14.2 },
        carbohydrate: { dryMatterPercent: 28.1 },
      },
      groupedEntries: [{ nutrientKey: 'calciumPhosphorusRatio', currentValue: 1.25 }],
    })

    const wrapper = mount(CatalogStageCompareDialog, {
      props: {
        modelValue: false,
        stages: [
          { lifeStage: 'HIGH_ACTIVITY_ADULT', label: '高活成犬', draftId: 'd-adult', statusText: '草稿中' },
        ],
      },
      global: {
        stubs: {
          'el-dialog': { template: '<div><slot /><slot name="footer" /></div>' },
          'el-table': {
            props: ['data'],
            template: '<div class="cmp-table" :data-rows="JSON.stringify(data)"><slot /></div>',
          },
          'el-table-column': { template: '<div />' },
          'el-tag': { template: '<span><slot /></span>' },
          'el-button': { template: '<button><slot /></button>' },
        },
      },
    })

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const rows = JSON.parse(wrapper.find('.cmp-table').attributes('data-rows') || '[]')
    expect(rows[0].supplementSummaryText).toContain('碳酸钙粉 4.5g')
    expect(releaseDrawerSource).toContain('release-open-stage-compare')
    expect(releaseDrawerSource).toContain('CatalogStageCompareDialog')
  })

  it('Phase 4.2: EditorWrapupPreviewCard renders ORDER, CATALOG, readOnly, and empty states cleanly and emits open', async () => {
    const stubs = {
      'el-button': { template: '<button class="stub-btn" @click="$emit(\'click\')"><slot /></button>' },
      'el-tag': { props: ['type'], template: '<span class="stub-tag" :data-type="type"><slot /></span>' },
    }

    // 1. ORDER mode with complete data
    const orderWrapper = mount(EditorWrapupPreviewCard, {
      props: {
        isOrderDesign: true,
        coverUrl: 'https://example.com/cover.jpg',
        summaryText: '适合低脂维持',
        stepCount: 4,
      },
      global: { stubs },
    })
    expect(orderWrapper.text()).toContain('设计思路')
    expect(orderWrapper.text()).toContain('适合低脂维持')
    expect(orderWrapper.text()).toContain('已写 4 步')
    expect(orderWrapper.text()).toContain('去核对与交付 →')
    await orderWrapper.find('.wrapup-preview-thumb').trigger('click')
    expect(orderWrapper.emitted('open')?.length).toBe(1)
    await orderWrapper.find('.wrapup-preview-thumb').trigger('keydown.enter')
    expect(orderWrapper.emitted('open')?.length).toBe(2)
    await orderWrapper.find('.wrapup-preview-thumb').trigger('keydown.space')
    expect(orderWrapper.emitted('open')?.length).toBe(3)

    // 2. CATALOG mode with empty data
    const catalogWrapper = mount(EditorWrapupPreviewCard, {
      props: {
        isOrderDesign: false,
        coverUrl: '',
        summaryText: '',
        stepCount: 0,
      },
      global: { stubs },
    })
    expect(catalogWrapper.text()).toContain('一句话卖点')
    expect(catalogWrapper.text()).toContain('未上传封面')
    expect(catalogWrapper.text()).toContain('暂未填写')
    expect(catalogWrapper.text()).toContain('待填写')
    expect(catalogWrapper.text()).toContain('去核对与发布 →')
    expect(catalogWrapper.find('.stub-tag').attributes('data-type')).toBe('warning')

    // 3. Read-only archive mode uses neutral step tag & archive CTA
    const readonlyWrapper = mount(EditorWrapupPreviewCard, {
      props: {
        isOrderDesign: true,
        readOnly: true,
        coverUrl: '',
        summaryText: '',
        stepCount: 0,
      },
      global: { stubs },
    })
    expect(readonlyWrapper.text()).toContain('查看收尾档案 →')
    expect(readonlyWrapper.text()).toContain('未填写')
    expect(readonlyWrapper.find('.stub-tag').attributes('data-type')).toBe('info')

    // 4. Confirm Editor.vue hosts the wrapup preview in the top status capsule popover, not inside pane-items
    expect(editorSource).toContain('data-testid="wrapup-status-capsule"')
    const paneItemsStart = editorSource.indexOf('data-testid="pane-items"')
    const nextPaneAfterItems = editorSource.indexOf('data-testid="pane-assessment"', paneItemsStart)
    expect(paneItemsStart).toBeGreaterThan(-1)
    expect(nextPaneAfterItems).toBeGreaterThan(paneItemsStart)
    expect(editorSource.slice(paneItemsStart, nextPaneAfterItems)).not.toContain('EditorWrapupPreviewCard')
  })
})
