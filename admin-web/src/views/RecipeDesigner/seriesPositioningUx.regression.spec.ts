// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElMessageBox } from 'element-plus'
import CatalogSeriesInsightPanel from '@/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue'
import PeerIngredientCompareDialog from '@/views/RecipeDesigner/components/PeerIngredientCompareDialog.vue'
import RecipeAgentDrawer from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue'
import TaxonomyClassifyDialog from '@/views/RecipeDesigner/components/TaxonomyClassifyDialog.vue'
import catalogPanoramaSource from '@/views/RecipeDesigner/components/CatalogPanoramaView.vue?raw'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import {
  analyzePeerProteinOverlap,
  buildStageCopyAiPrompt,
  countMissingReleaseItems,
  extractCurrentFoodNames,
  formatShortLifeStageLabel,
  groupCurrentItemsForCompare
} from '@/utils/recipeDesigner/catalogSeriesDisplay'

const mockGetCatalogSeriesInsight = vi.fn()
const mockGetAgentSession = vi.fn()
const mockCopySeriesStageIngredients = vi.fn()
const mockGetDogDesignInsight = vi.fn()
const mockStartAgentRun = vi.fn()
const mockInheritSeriesAgentPlan = vi.fn()

vi.mock('@/api/recipeDesigner', async () => {
  const actual = await vi.importActual<typeof import('@/api/recipeDesigner')>('@/api/recipeDesigner')
  return {
    ...actual,
    recipeDesignerApi: {
      ...actual.recipeDesignerApi,
      getCatalogSeriesInsight: (...args: unknown[]) => mockGetCatalogSeriesInsight(...args),
      getAgentSession: (...args: unknown[]) => mockGetAgentSession(...args),
      copySeriesStageIngredients: (...args: unknown[]) => mockCopySeriesStageIngredients(...args),
      getDogDesignInsight: (...args: unknown[]) => mockGetDogDesignInsight(...args),
      startAgentRun: (...args: unknown[]) => mockStartAgentRun(...args),
      inheritSeriesAgentPlan: (...args: unknown[]) => mockInheritSeriesAgentPlan(...args),
      getInheritablePlan: vi.fn(async () => null)
    }
  }
})

const mockGetPanorama = vi.fn()
const mockReplaceLinks = vi.fn(async (..._args: unknown[]) => ({ ok: true }))

vi.mock('@/api/recipeTaxonomy', () => ({
  recipeTaxonomyApi: {
    getTree: vi.fn(async () => ({ kinds: [] })),
    getSeriesLinks: vi.fn(async () => ({ links: [] })),
    getPanorama: (...args: unknown[]) => mockGetPanorama(...args),
    replaceLinks: (...args: unknown[]) => mockReplaceLinks(...args)
  }
}))

vi.mock('@/api/dogs', () => ({
  dogApi: {
    list: vi.fn(async () => ({ data: [] }))
  }
}))

const samplePeers = [
  { seriesId: 'p1', name: '八宝全肉滋补营养餐', lifeStages: [], status: 'PUBLIC', healthTags: [], mainProteins: ['鸭胸', '鸡胸'], mainCarbs: ['糙米'], topIngredients: [] },
  { seriesId: 'p2', name: '绝育专享火鸡大餐', lifeStages: [], status: 'PUBLIC', healthTags: [], mainProteins: ['火鸡胸'], mainCarbs: ['土豆'], topIngredients: [] },
  { seriesId: 'p3', name: '鹿肉低敏鲜粮', lifeStages: [], status: 'PUBLIC', healthTags: [], mainProteins: ['鹿肉'], mainCarbs: ['红薯'], topIngredients: [] },
  { seriesId: 'p4', name: '三文鱼美毛餐', lifeStages: [], status: 'PUBLIC', healthTags: [], mainProteins: ['三文鱼'], mainCarbs: ['燕麦'], topIngredients: [] },
  { seriesId: 'p5', name: '牛腱活力主食', lifeStages: [], status: 'PUBLIC', healthTags: [], mainProteins: ['牛腱'], mainCarbs: ['大米'], topIngredients: [] }
]

const baseInsight = {
  series: {
    id: 'series-1',
    name: '温和配方 | 南瓜燕麦兔里脊',
    businessStatus: 'PUBLIC',
    businessStatusLabel: '在售中',
    referenceDogId: 'dog-1',
    targetHealthTags: [],
    healthTagNames: [],
    hasCover: false,
    hasSellingPoint: true
  },
  currentStage: {
    lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    label: '低能量成年犬 / 老年犬',
    recommendedTemplateStage: 'HIGH_ACTIVITY_ADULT',
    recommendedTemplateLabel: '普通成年犬',
    templateHint: '推荐以「普通成年犬」为样板复制原料'
  },
  stages: [
    {
      lifeStage: 'HIGH_ACTIVITY_ADULT',
      label: '普通成年犬',
      status: 'STAGED',
      statusLabel: '已入仓待发',
      draftId: 'd-adult',
      publishedRecipeId: 'r-adult',
      itemCount: 15,
      foodCount: 10,
      supplementCount: 5,
      isCompliant: true,
      updatedAt: null,
      topFoods: ['兔里脊', '大米', '南瓜'],
      isRecommendedTemplate: true,
      hasConfirmedPlan: true,
      confirmedPlan: null
    },
    {
      lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
      label: '低能量成年犬 / 老年犬',
      status: 'NEEDS_REPUBLISH',
      statusLabel: '有改动待重发',
      draftId: 'd-senior',
      publishedRecipeId: 'r-senior',
      itemCount: 15,
      foodCount: 10,
      supplementCount: 5,
      isCompliant: true,
      updatedAt: null,
      topFoods: ['兔里脊', '大米', '鸡肝', '南瓜'],
      isRecommendedTemplate: false,
      hasConfirmedPlan: false,
      confirmedPlan: null
    },
    {
      lifeStage: 'PUPPY_14_WEEKS_PLUS',
      label: '14 周以上幼犬',
      status: 'EMPTY',
      statusLabel: '空白',
      draftId: null,
      publishedRecipeId: null,
      itemCount: 0,
      foodCount: 0,
      supplementCount: 0,
      isCompliant: null,
      updatedAt: null,
      topFoods: [],
      isRecommendedTemplate: false,
      hasConfirmedPlan: false,
      confirmedPlan: null
    }
  ],
  activeNutritionPlan: null,
  taxonomy: {
    hasHealthNeed: false,
    links: [
      {
        kindId: 'k-main',
        kindCode: 'MAIN_PROTEIN',
        kindName: '主蛋白',
        nodeId: 'n-meat',
        nodePath: '食肉 / 鱼'
      }
    ],
    peersByNode: [
      {
        nodeId: 'n-meat',
        nodePath: '食肉 / 鱼',
        kindCode: 'MAIN_PROTEIN',
        kindName: '主蛋白',
        total: 5,
        peers: samplePeers
      }
    ]
  }
}

describe('系列与定位板块及 AI 协同体验优化回归验证', () => {
  beforeEach(() => {
    mockGetCatalogSeriesInsight.mockReset()
    mockGetAgentSession.mockReset()
    mockCopySeriesStageIngredients.mockReset()
    mockGetDogDesignInsight.mockReset()
    mockStartAgentRun.mockReset()
    mockInheritSeriesAgentPlan.mockReset()

    mockGetCatalogSeriesInsight.mockResolvedValue(baseInsight)
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      workingTargets: [],
      catalogMode: 'ROUTINE',
      effectiveTaxonomyLinks: [],
      crossFamilyPlanNotice: null
    })
    mockCopySeriesStageIngredients.mockResolvedValue({ ok: true })
    mockGetDogDesignInsight.mockResolvedValue({
      dog: {
        id: 'dog-1',
        name: '豆豆',
        breedName: '柯基',
        lifeStageLabel: '成年',
        currentWeightKg: 11.2,
        targetFoodKcal: 610
      }
    })
    mockStartAgentRun.mockResolvedValue({ sessionId: 'sess-1' })
  })

  it('catalogSeriesDisplay 纯函数正确处理短阶段名、主蛋白撞车判断、缺项统计与 AI 微调文案', () => {
    expect(formatShortLifeStageLabel('LOW_ACTIVITY_ADULT_OR_SENIOR')).toBe('低能量 / 老年犬')
    expect(formatShortLifeStageLabel('PUPPY_14_WEEKS_PLUS')).toBe('14周+ 幼犬')
    expect(formatShortLifeStageLabel('PUPPY_UNDER_14_WEEKS')).toBe('14周- 幼犬')

    const foods = extractCurrentFoodNames([
      { id: '1', name: '碳酸钙粉', ingredientType: 'SUPPLEMENT', weightG: 50 },
      { id: '2', name: '鸡胸肉（生）', ingredientType: 'FOOD', weightG: 40 },
      { id: '3', name: '南瓜', ingredientType: 'FOOD', weightG: 10 }
    ])
    expect(foods).toEqual(['鸡胸肉（生）', '南瓜'])

    const clash = analyzePeerProteinOverlap(foods, baseInsight.taxonomy.peersByNode)
    expect(clash.totalUniquePeers).toBe(5)
    expect(clash.clashes).toHaveLength(1)
    expect(clash.clashes[0]?.peerName).toBe('八宝全肉滋补营养餐')
    expect(clash.clashes[0]?.matchedProtein).toBe('鸡胸')

    const clear = analyzePeerProteinOverlap(['兔里脊', '大米'], baseInsight.taxonomy.peersByNode)
    expect(clear.clashes).toHaveLength(0)
    expect(clear.primaryFoodLabel).toBe('兔里脊')

    const missing = countMissingReleaseItems(baseInsight.series, true)
    expect(missing.count).toBe(2)
    expect(missing.labels).toEqual(['封面', '健康标签'])

    expect(buildStageCopyAiPrompt('普通成年犬', '低能量成年犬 / 老年犬')).toContain('普通成年犬')
    expect(buildStageCopyAiPrompt('普通成年犬', '低能量成年犬 / 老年犬')).toContain('低能量成年犬 / 老年犬')
  })

  it('已配好阶段隐藏啰嗦样板劝退提示、默认折叠防撞车结论并支持展开全部、展示达标/含方案小标与参考犬克数', async () => {
    const wrapper = mount(CatalogSeriesInsightPanel, {
      props: {
        seriesId: 'series-1',
        draftId: 'd-senior',
        currentItemCount: 15,
        currentItems: [
          { id: 'i1', ingredientName: '兔里脊', ingredientType: 'FOOD', weightG: 40 },
          { id: 'i2', ingredientName: '大米', ingredientType: 'FOOD', weightG: 20 }
        ],
        energyDensityKcalPerKg: 1450
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    // 定位与防撞车置顶，且默认折叠为 1 行不撞车绿标
    const peerBox = wrapper.find('[data-testid="peer-clash-summary"]')
    expect(peerBox.exists()).toBe(true)
    expect(peerBox.text()).toContain('主蛋白「兔里脊」与同分类 5 款不撞车')
    expect(wrapper.find('[data-testid="peer-clash-list"]').exists()).toBe(false)

    // 展开同类对照 + 展开全部（超过 4 款不再截断）
    await peerBox.find('.peer-clash-summary').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="peer-clash-list"]').exists()).toBe(true)
    expect(wrapper.findAll('.peer-row')).toHaveLength(4)
    await wrapper.find('[data-testid="peer-expand-all-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.peer-row')).toHaveLength(5)

    // 已配好阶段隐藏“去先做样板再复制”提示，展示精简正向提示
    expect(wrapper.find('[data-testid="stage-filled-note"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="copy-and-ai-adjust-btn"]').exists()).toBe(false)

    // 5 阶段使用短名、透出 ✓达标 与 含方案 小标
    expect(wrapper.text()).toContain('低能量 / 老年犬')
    expect(wrapper.text()).toContain('14周+ 幼犬')
    expect(wrapper.findAll('[data-testid="stage-compliant-badge"]').length).toBeGreaterThanOrEqual(1)
    expect(wrapper.findAll('[data-testid="stage-plan-badge"]').length).toBe(1)

    // 健康标签已从「系列与定位」移除（收口至「产品线发布」弹窗），底部发布资料仍展示缺项数
    expect(wrapper.find('[data-testid="edit-health-tags-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="peer-compare-dialog-btn"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="open-series-release-btn"]').text()).toContain('缺 2 项')

    // 参考爱犬折叠态标题直接显示喂食克数（610/1450*1000 ≈ 421）
    expect(wrapper.text()).toContain('参考爱犬 · 豆豆（约 421 g/天）')

    // 默认未打开 AI 抽屉时，不静默拉取 getAgentSession
    expect(mockGetAgentSession).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('空白阶段且推荐样板就绪时以「仅一键复制」为主按钮，点击「复制并让 AI 按本阶段微调」需二次确认才触发', async () => {
    const confirmSpy = vi.spyOn(ElMessageBox, 'confirm')
    const wrapper = mount(CatalogSeriesInsightPanel, {
      props: {
        seriesId: 'series-1',
        draftId: 'd-senior-empty',
        currentItemCount: 0,
        currentItems: []
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    expect(mockGetAgentSession).not.toHaveBeenCalled()

    const copyOnlyBtn = wrapper.find('[data-testid="copy-only-btn"]')
    const aiCopyBtn = wrapper.find('[data-testid="copy-and-ai-adjust-btn"]')
    expect(copyOnlyBtn.exists()).toBe(true)
    expect(copyOnlyBtn.classes()).toContain('el-button--primary')
    expect(copyOnlyBtn.text()).toContain('仅一键复制「普通成年犬」原料')
    expect(aiCopyBtn.exists()).toBe(true)
    expect(aiCopyBtn.classes()).toContain('is-plain')
    expect(aiCopyBtn.text()).toContain('复制并让 AI 按本阶段微调')

    // 取消二次确认时绝不复制、不唤醒 AI
    confirmSpy.mockRejectedValueOnce('cancel')
    await aiCopyBtn.trigger('click')
    await flushPromises()
    expect(mockCopySeriesStageIngredients).not.toHaveBeenCalled()
    expect(wrapper.emitted('copy-and-ai-adjust')).toBeUndefined()

    // 确认后才执行复制并触发 copy-and-ai-adjust
    confirmSpy.mockResolvedValueOnce('confirm' as any)
    await aiCopyBtn.trigger('click')
    await flushPromises()

    expect(mockCopySeriesStageIngredients).toHaveBeenCalledWith(
      'series-1',
      'LOW_ACTIVITY_ADULT_OR_SENIOR',
      { sourceLifeStage: 'HIGH_ACTIVITY_ADULT' }
    )
    expect(wrapper.emitted('copy-and-ai-adjust')).toEqual([
      [
        {
          sourceStageLabel: '普通成年犬',
          targetStageLabel: '低能量成年犬 / 老年犬'
        }
      ]
    ])
    confirmSpy.mockRestore()
    wrapper.unmount()
  })

  it('RecipeAgentDrawer 在 compactContext 下用单行摘要条替代重复卡片，并在未归类空态提供原地设置分类按钮', async () => {
    mockGetAgentSession.mockResolvedValueOnce({
      session: {
        id: 'sess-1',
        designRecipeId: 'd-1',
        status: 'IDLE',
        phase: 'DESIGN',
        plan: {
          summary: '低脂护胰',
          constraints: [{ key: 'fat', label: '粗脂肪', min: null, max: 22, unit: 'PER_1000_KCAL_ME' }],
          nonNutrient: []
        },
        planConfirmedAt: '2026-12-09T00:00:00.000Z',
        selection: null,
        selectionConfirmedAt: null,
        stepCount: 1,
        promptTokens: 10,
        completionTokens: 10,
        startedAt: '2026-12-09T00:00:00.000Z'
      },
      messages: [],
      workingTargets: [
        { key: 'fiber', label: '粗纤维', min: 8, max: 12, unit: 'PER_1000_KCAL_ME', basis: '微调', source: '内部' }
      ],
      catalogMode: 'SPECIAL',
      effectiveTaxonomyLinks: [],
      crossFamilyPlanNotice: null
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'd-1',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0,
        compactContext: true,
        showPositioningLink: true
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    // 紧凑摘要条出现，且不再重复渲染大块的调整目标卡与已确认方案条
    const compactBar = wrapper.find('[data-testid="agent-compact-context-bar"]')
    expect(compactBar.exists()).toBe(true)
    expect(compactBar.text()).toContain('特殊需求')
    expect(compactBar.text()).toContain('2 条目标生效中')
    expect(wrapper.find('[data-testid="drawer-working-targets"]').exists()).toBe(false)
    expect(wrapper.find('[data-agent-confirmed-plan]').exists()).toBe(false)

    // 点击「定位详情」触发 open-positioning
    await wrapper.find('[data-testid="agent-open-positioning-btn"]').trigger('click')
    expect(wrapper.emitted('open-positioning')).toHaveLength(1)
    wrapper.unmount()

    // 未归类空态直接提供「立即设置需求分类」按钮，不再误导“去右侧找”
    mockGetAgentSession.mockResolvedValueOnce({
      session: null,
      messages: [],
      workingTargets: [],
      catalogMode: 'ROUTINE',
      effectiveTaxonomyLinks: [],
      crossFamilyPlanNotice: null
    })
    const emptyWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'd-untagged',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0,
        compactContext: true,
        showPositioningLink: true
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    const openTaxBtn = emptyWrapper.find('[data-testid="agent-open-taxonomy-btn"]')
    expect(openTaxBtn.exists()).toBe(true)
    expect(emptyWrapper.text()).not.toContain('请在右侧「系列与定位')
    await openTaxBtn.trigger('click')
    expect(emptyWrapper.emitted('open-taxonomy')).toHaveLength(1)
    emptyWrapper.unmount()
  })

  it('Editor.vue 默认收起内置 AI 抽屉、优先展示洞察面板，并保留手动展开、页签切换与 AI 复制微调联动', () => {
    expect(editorSource).toContain('const agentDrawerVisible = ref(false)')
    expect(editorSource).toContain("const rightActiveTab = ref<'insight' | 'ai'>('insight')")
    expect(editorSource).toContain("const rightPaneLayout = ref<'tabs' | 'split'>('split')")
    expect(editorSource).toContain('hasAppliedInitialCatalogOpen')
    expect(editorSource).toContain(':agent-drawer-open="agentDrawerVisible"')
    expect(editorSource).toContain('right-workspace-tabs')
    expect(editorSource).toContain('right-layout-split-btn')
    expect(editorSource).toContain('collapse-insight-btn')
    expect(editorSource).toContain('expand-insight-btn')
    expect(editorSource).toContain('handleCatalogCopyAndAiAdjust')
    expect(editorSource).toContain('handleOpenTaxonomyFromAgent')
    expect(editorSource).toContain(':compact-context="!isOrderDesign"')

    // loadDraft 与首次加载通用草稿不得自动打开内置 AI 抽屉
    const loadDraftStart = editorSource.indexOf('async function loadDraft(')
    const loadDraftEnd = editorSource.indexOf('async function handleSwitchStage(', loadDraftStart)
    const loadDraftBody = editorSource.slice(loadDraftStart, loadDraftEnd)
    expect(loadDraftBody).not.toContain('agentDrawerVisible.value = true')

    const catalogWatchStart = editorSource.indexOf('if (!loaded || hasAppliedInitialCatalogOpen) return')
    const catalogWatchEnd = editorSource.indexOf('watch(agentDrawerVisible', catalogWatchStart)
    const catalogWatchBody = editorSource.slice(catalogWatchStart, catalogWatchEnd)
    expect(catalogWatchBody).not.toContain('agentDrawerVisible.value = true')
  })

  it('CatalogPanoramaView 与 TaxonomyClassifyDialog 共用同一份 TaxonomyCrossMatrix 组件，归类弹窗支持矩阵点选保存', async () => {
    expect(catalogPanoramaSource).toContain('<TaxonomyCrossMatrix')
    mockReplaceLinks.mockClear()
    mockGetPanorama.mockResolvedValueOnce({
      kinds: [
        {
          id: 'k-protein',
          code: 'MAIN_PROTEIN',
          name: '主蛋白',
          sort: 1,
          totalLeafCount: 1,
          coveredLeafCount: 1,
          nodes: [
            { id: 'n-rabbit', parentId: null, name: '兔肉', definition: '', sort: 1, isLeaf: true, publishedCount: 2, draftCount: 0 }
          ]
        },
        {
          id: 'k-health',
          code: 'HEALTH_NEED',
          name: '健康需求',
          sort: 2,
          totalLeafCount: 1,
          coveredLeafCount: 0,
          nodes: [
            { id: 'n-lowfat', parentId: null, name: '低脂护胰', definition: '', sort: 1, isLeaf: true, publishedCount: 0, draftCount: 0 }
          ]
        }
      ],
      summary: { publishedSeriesTotal: 2, draftSeriesTotal: 0, unclassifiedPublishedCount: 0, unclassifiedDraftCount: 0 },
      series: []
    })

    const wrapper = mount(TaxonomyClassifyDialog, {
      props: {
        modelValue: true,
        seriesIds: ['series-1'],
        seriesName: '测试兔肉食谱',
        kinds: [
          { id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白', nodes: [{ id: 'n-rabbit', name: '兔肉', definition: '', children: [] }] },
          { id: 'k-health', code: 'HEALTH_NEED', name: '健康需求', nodes: [{ id: 'n-lowfat', name: '低脂护胰', definition: '', children: [] }] }
        ] as any,
        initialNodeIds: []
      },
      global: {
        plugins: [ElementPlus],
        stubs: {
          ElDialog: {
            props: ['modelValue'],
            template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>'
          }
        }
      }
    })
    await flushPromises()

    const cell = wrapper.find('[data-matrix-cell="n-lowfat:n-rabbit"]')
    expect(cell.exists()).toBe(true)
    await cell.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="classify-selected-bar"]').text()).toContain('兔肉')
    expect(wrapper.find('[data-testid="classify-selected-bar"]').text()).toContain('低脂护胰')

    const saveBtn = wrapper.findAll('button').find((b) => b.text().includes('保存归类'))
    expect(saveBtn).toBeDefined()
    await saveBtn!.trigger('click')
    await flushPromises()

    expect(mockReplaceLinks).toHaveBeenCalledWith(
      'series-1',
      expect.arrayContaining(['n-rabbit', 'n-lowfat'])
    )
    wrapper.unmount()
  })

  it('PeerIngredientCompareDialog 展示当前设计与同分类参照食谱的 4 组原料占比，并高亮重复原料', async () => {
    const curGroups = groupCurrentItemsForCompare([
      { id: '1', ingredientName: '兔里脊', ingredientType: 'FOOD', weightG: 50 },
      { id: '2', ingredientName: '鸡肝', ingredientType: 'FOOD', weightG: 5 },
      { id: '3', ingredientName: '大米', ingredientType: 'FOOD', weightG: 25 },
      { id: '4', ingredientName: '南瓜', ingredientType: 'FOOD', weightG: 20 }
    ])
    expect(curGroups.proteins.map((i) => i.name)).toEqual(['兔里脊'])
    expect(curGroups.organsAndSeafood.map((i) => i.name)).toEqual(['鸡肝'])
    expect(curGroups.carbs.map((i) => i.name)).toEqual(['大米'])
    expect(curGroups.vegAndOthers.map((i) => i.name)).toEqual(['南瓜'])

    const wrapper = mount(PeerIngredientCompareDialog, {
      props: {
        modelValue: true,
        currentSeriesName: '温和兔肉餐',
        currentStageLabel: '普通成年犬',
        currentItems: [
          { id: '1', ingredientName: '兔里脊', ingredientType: 'FOOD', weightG: 50 },
          { id: '2', ingredientName: '大米', ingredientType: 'FOOD', weightG: 30 }
        ],
        peerGroups: [
          {
            nodeId: 'n-rabbit',
            nodePath: '畜类 / 兔',
            kindCode: 'MAIN_PROTEIN',
            kindName: '主蛋白',
            total: 1,
            peers: [
              {
                seriesId: 'p-rabbit-1',
                name: '兔里脊大米土豆',
                lifeStages: [],
                status: 'PUBLIC',
                healthTags: [],
                mainProteins: ['兔肉'],
                mainCarbs: ['大米', '土豆'],
                topIngredients: ['兔肉', '大米', '土豆'],
                ingredientGroups: {
                  proteins: [{ name: '兔里脊', ratioPercent: 48 }],
                  organsAndSeafood: [{ name: '鸭肝', ratioPercent: 5 }],
                  carbs: [{ name: '大米', ratioPercent: 25 }, { name: '土豆', ratioPercent: 15 }],
                  vegAndOthers: [{ name: '西兰花', ratioPercent: 7 }]
                }
              }
            ]
          }
        ],
        clashedSeriesIds: new Set(['p-rabbit-1'])
      },
      global: {
        plugins: [ElementPlus],
        stubs: {
          ElDialog: {
            props: ['modelValue'],
            template: '<div v-if="modelValue"><slot /><slot name="footer" /></div>'
          }
        }
      }
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="peer-compare-current-row"]').text()).toContain('兔里脊')
    const peerRows = wrapper.findAll('[data-testid="peer-compare-row"]')
    expect(peerRows).toHaveLength(1)
    expect(peerRows[0]!.text()).toContain('兔里脊 48%')
    expect(peerRows[0]!.text()).toContain('鸭肝 5%')
    const overlaps = peerRows[0]!.findAll('.ing-chip.is-overlap').map((el) => el.text())
    expect(overlaps.some((t) => t.includes('兔里脊'))).toBe(true)
    expect(overlaps.some((t) => t.includes('大米'))).toBe(true)
    wrapper.unmount()
  })
})
