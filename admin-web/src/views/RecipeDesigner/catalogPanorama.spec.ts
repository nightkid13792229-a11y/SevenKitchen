// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import type { CatalogTaxonomyPanoramaResult } from '@/types/recipeDesigner'
import {
  buildCrossMatrix,
  buildInitialCatalogTempName,
  toggleSelectionByKind
} from '@/utils/recipeDesigner/panoramaMatrix'
import CatalogPanoramaView from '@/views/RecipeDesigner/components/CatalogPanoramaView.vue'
import indexSource from '@/views/RecipeDesigner/index.vue?raw'

const mockPanoramaData: CatalogTaxonomyPanoramaResult = {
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
          id: 'p-poultry',
          parentId: null,
          name: '禽类',
          definition: '禽肉来源',
          sort: 1,
          isLeaf: false,
          publishedCount: 1,
          draftCount: 1
        },
        {
          id: 'n-duck',
          parentId: 'p-poultry',
          name: '鸭肉',
          definition: '单一禽类低敏蛋白',
          sort: 2,
          isLeaf: true,
          publishedCount: 1,
          draftCount: 0
        },
        {
          id: 'n-turkey',
          parentId: 'p-poultry',
          name: '火鸡',
          definition: '高蛋白低脂白肉',
          sort: 3,
          isLeaf: true,
          publishedCount: 0,
          draftCount: 1
        }
      ]
    },
    {
      id: 'k-health',
      code: 'HEALTH_NEED',
      name: '健康需求',
      sort: 2,
      totalLeafCount: 2,
      coveredLeafCount: 1,
      nodes: [
        {
          id: 'h-meta',
          parentId: null,
          name: '代谢与减重',
          definition: '体重与代谢调控',
          sort: 1,
          isLeaf: false,
          publishedCount: 1,
          draftCount: 1
        },
        {
          id: 'n-weight',
          parentId: 'h-meta',
          name: '超重/减重',
          definition: '高蛋白低脂控制热量',
          sort: 2,
          isLeaf: true,
          publishedCount: 1,
          draftCount: 0
        },
        {
          id: 'n-ckd',
          parentId: 'h-meta',
          name: '慢性肾病',
          definition: '限磷控蛋白',
          sort: 3,
          isLeaf: true,
          publishedCount: 0,
          draftCount: 1
        }
      ]
    },
    {
      id: 'k-scenario',
      code: 'SCENARIO',
      name: '场景',
      sort: 3,
      totalLeafCount: 1,
      coveredLeafCount: 1,
      nodes: [
        {
          id: 'n-daily',
          parentId: null,
          name: '日常主食',
          definition: '常规全价主食',
          sort: 1,
          isLeaf: true,
          publishedCount: 1,
          draftCount: 0
        }
      ]
    },
    {
      id: 'k-season',
      code: 'SEASON',
      name: '季节',
      sort: 4,
      totalLeafCount: 1,
      coveredLeafCount: 0,
      nodes: [
        {
          id: 'n-spring',
          parentId: null,
          name: '换季敏感期',
          definition: '温和防敏',
          sort: 1,
          isLeaf: true,
          publishedCount: 0,
          draftCount: 0
        }
      ]
    }
  ],
  summary: {
    publishedSeriesTotal: 2,
    draftSeriesTotal: 1,
    unclassifiedPublishedCount: 1,
    unclassifiedDraftCount: 0
  },
  series: [
    {
      seriesId: 's-pub-duck',
      name: '低脂鲜鸭肉减重配方',
      businessStatus: 'PUBLIC',
      nodeIdsByKind: {
        MAIN_PROTEIN: 'n-duck',
        HEALTH_NEED: 'n-weight',
        SCENARIO: 'n-daily'
      },
      mainProteins: ['鸭胸肉'],
      mainCarbs: ['藜麦'],
      hasDraftTaxonomy: false
    },
    {
      seriesId: 's-draft-turkey',
      name: '低磷火鸡肾护草稿',
      businessStatus: 'DRAFT',
      nodeIdsByKind: {
        MAIN_PROTEIN: 'n-turkey',
        HEALTH_NEED: 'n-ckd'
      },
      mainProteins: ['火鸡胸'],
      mainCarbs: ['大米'],
      hasDraftTaxonomy: false
    }
  ]
}

const mockGetPanorama = vi.fn(async () => mockPanoramaData)
const mockCreateSeries = vi.fn(async (_payload?: any) => ({
  id: 'new-series-1',
  name: '新食谱·鸭肉',
  initialDraftId: 'new-draft-1',
  stages: [{ lifeStage: 'HIGH_ACTIVITY_ADULT', draftId: 'new-draft-1' }]
}))
const mockGetReadiness = vi.fn(async () => ({
  stages: [{ stageCode: 'HIGH_ACTIVITY_ADULT', designDraftId: 'draft-duck-1' }]
}))
const mockPush = vi.fn()

vi.mock('@/api/recipeTaxonomy', () => ({
  recipeTaxonomyApi: {
    getPanorama: () => mockGetPanorama(),
    getTree: vi.fn(async () => ({ kinds: [] })),
    listSeries: vi.fn(async () => ({ items: [], total: 0 }))
  }
}))

vi.mock('@/api/recipeDesigner', () => ({
  recipeDesignerApi: {
    createSeries: (payload: any) => mockCreateSeries(payload),
    getSeriesReleaseReadiness: () => mockGetReadiness(),
    createSeriesStageDraft: vi.fn(async () => ({ id: 'd1' }))
  }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useRoute: () => ({ query: {} })
}))

describe('Task 6: Panorama Matrix, Selection Basket & Dual-View UI', () => {
  beforeEach(() => {
    mockGetPanorama.mockClear()
    mockCreateSeries.mockClear()
    mockPush.mockClear()
  })

  it('buildCrossMatrix obeys Rule 3A (PUBLIC counts only in publishedCount, DRAFT kept in draftCount with isBlank=true)', () => {
    const matrix = buildCrossMatrix(mockPanoramaData, {
      rowKindCode: 'HEALTH_NEED',
      includeDailyRow: true
    })

    // Daily row pinned at top + 2 HEALTH_NEED rows
    expect(matrix.rows.map((r) => r.name)).toEqual(['日常主食', '超重/减重', '慢性肾病'])
    expect(matrix.columns.map((c) => c.name)).toEqual(['鸭肉', '火鸡'])

    // Row "超重/减重" x Col "鸭肉": 1 PUBLIC series
    const weightRow = matrix.rows.find((r) => r.id === 'n-weight')!
    const weightDuckCell = weightRow.cells['n-duck']!
    expect(weightDuckCell).toBeDefined()
    expect(weightDuckCell.publishedCount).toBe(1)
    expect(weightDuckCell.draftCount).toBe(0)
    expect(weightDuckCell.isBlank).toBe(false)
    expect(weightDuckCell.publishedSeries).toHaveLength(1)

    // Row "慢性肾病" x Col "火鸡": 1 DRAFT series, 0 PUBLIC -> isBlank MUST remain true!
    const ckdRow = matrix.rows.find((r) => r.id === 'n-ckd')!
    const ckdTurkeyCell = ckdRow.cells['n-turkey']!
    expect(ckdTurkeyCell).toBeDefined()
    expect(ckdTurkeyCell.publishedCount).toBe(0)
    expect(ckdTurkeyCell.draftCount).toBe(1)
    expect(ckdTurkeyCell.isBlank).toBe(true)
    expect(ckdTurkeyCell.draftSeries[0]?.name).toBe('低磷火鸡肾护草稿')
  })

  it('toggleSelectionByKind replaces same-kind selection, preserves cross-kind selections, and toggles off on repeat click', () => {
    let selected = toggleSelectionByKind({}, 'MAIN_PROTEIN', 'n-turkey')
    expect(selected).toEqual({ MAIN_PROTEIN: 'n-turkey' })

    selected = toggleSelectionByKind(selected, 'MAIN_PROTEIN', 'n-duck')
    expect(selected).toEqual({ MAIN_PROTEIN: 'n-duck' })

    selected = toggleSelectionByKind(selected, 'HEALTH_NEED', 'n-weight')
    expect(selected).toEqual({
      MAIN_PROTEIN: 'n-duck',
      HEALTH_NEED: 'n-weight'
    })

    // Click already selected node -> deselected
    selected = toggleSelectionByKind(selected, 'MAIN_PROTEIN', 'n-duck')
    expect(selected).toEqual({ HEALTH_NEED: 'n-weight' })
  })

  it('buildInitialCatalogTempName enforces <= 12 characters even on long multi-dimension selections (Review Focus #4)', () => {
    const names = [
      buildInitialCatalogTempName(['慢性肾病', '火鸡', '换季敏感期']),
      buildInitialCatalogTempName(['胰腺炎急性恢复期高蛋白控制', '阿拉斯加鳕鱼干']),
      buildInitialCatalogTempName([])
    ]
    for (const name of names) {
      expect(Array.from(name).length).toBeLessThanOrEqual(12)
      expect(name.length).toBeGreaterThan(0)
      expect(name.endsWith('·')).toBe(false)
    }
    expect(buildInitialCatalogTempName(['鳕鱼', '日常主食'])).toContain('鳕鱼')
  })

  it('CatalogPanoramaView defaults to BOARD, emits sub-view-change, shows PUBLIC coverage pills, and creates series with ?autoOpenAgent=1', async () => {
    const wrapper = mount(CatalogPanoramaView, {
      props: {
        designMode: 'CATALOG',
        status: undefined
      },
      global: {
        plugins: [ElementPlus],
        stubs: {
          ElDrawer: {
            props: ['modelValue', 'title'],
            template: '<div v-if="modelValue" class="stub-el-drawer"><slot /><slot name="footer" /></div>'
          },
          TaxonomyView: { template: '<div class="stub-taxonomy-view" />' }
        }
      }
    })

    await flushPromises()

    // Defaults to BOARD and notifies index.vue to hide status filter
    expect(wrapper.emitted('sub-view-change')?.[0]).toEqual(['BOARD'])
    expect(wrapper.text()).toContain('主蛋白 1/2')
    expect(wrapper.text()).toContain('健康需求 1/2')
    expect(wrapper.text()).toContain('未归类已上架 1')
    expect(wrapper.text()).toContain('设计中 1')

    // Select a tile (火鸡) and a HEALTH_NEED tile (慢性肾病) -> special plan warning badge illuminates
    const turkeyTile = wrapper.find('[data-node-id="n-turkey"]')
    expect(turkeyTile.exists()).toBe(true)
    await turkeyTile.trigger('click')

    const ckdTile = wrapper.find('[data-node-id="n-ckd"]')
    await ckdTile.trigger('click')
    expect(wrapper.text()).toContain('将启用特殊营养约束')

    // Click primary CTA "按这个定位新建通用食谱" -> calls createSeries with taxonomyNodeIds and routes to ?autoOpenAgent=1
    const createBtn = wrapper.find('[data-testid="create-with-taxonomy-btn"]')
    await createBtn.trigger('click')
    await flushPromises()

    expect(mockCreateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        taxonomyNodeIds: expect.arrayContaining(['n-turkey', 'n-ckd'])
      })
    )
    const firstCreateArg = (mockCreateSeries.mock.calls as any[][])[0]?.[0]
    expect(Array.from(String(firstCreateArg?.name ?? '')).length).toBeLessThanOrEqual(12)
    expect(mockPush).toHaveBeenCalledWith(
      '/recipe-designer/series/new-series-1/drafts/new-draft-1?autoOpenAgent=1'
    )

    // "只看空白（无已上架）" keeps DRAFT-only tile (火鸡, publishedCount=0, draftCount=1) and hides PUBLIC tile (鸭肉)
    const blankToggle = wrapper.findAll('.el-radio-button').find((el) => el.text().includes('只看空白'))
    await blankToggle?.find('input').setValue(true)
    await flushPromises()
    expect(wrapper.find('[data-node-id="n-duck"]').exists()).toBe(false)
    expect(wrapper.find('[data-node-id="n-turkey"]').exists()).toBe(true)

    // Switch to MATRIX -> emits MATRIX and opens drawer on non-empty cell / prompt on blank cell
    const matrixTab = wrapper.findAll('.el-radio-button').find((el) => el.text().includes('交叉矩阵'))
    await matrixTab?.find('input').setValue(true)
    await flushPromises()
    expect(wrapper.emitted('sub-view-change')?.slice(-1)[0]).toEqual(['MATRIX'])

    const blankCell = wrapper.find('[data-matrix-cell="n-weight:n-turkey"]')
    expect(blankCell.exists()).toBe(true)
    await blankCell.trigger('click')
    expect(wrapper.text()).toContain('立即按此组合新建')

    const pubCell = wrapper.find('[data-matrix-cell="n-weight:n-duck"]')
    await pubCell.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('低脂鲜鸭肉减重配方')

    const drawerCard = wrapper.find('.drawer-series-card')
    await drawerCard.trigger('click')
    await flushPromises()
    expect(mockPush).toHaveBeenCalledWith(
      '/recipe-designer/series/s-pub-duck/drafts/draft-duck-1'
    )

    wrapper.unmount()
  })

  it('index.vue integrates CatalogPanoramaView cleanly and hides status filter bar in BOARD / MATRIX while preserving TREE TaxonomyView contract', () => {
    expect(indexSource).toContain('CatalogPanoramaView')
    expect(indexSource).toContain('panoramaSubView')
    expect(indexSource).toContain('TaxonomyView')
    expect(indexSource).toContain(':design-mode="filters.mode"')
    expect(indexSource).toContain(':status="filters.status"')
  })
})
