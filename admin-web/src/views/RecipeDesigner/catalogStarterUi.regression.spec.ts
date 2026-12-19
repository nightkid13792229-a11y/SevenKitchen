// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElMessage } from 'element-plus'
import type { AgentMessage, AgentSession } from '@/api/recipeDesigner'
import { buildAgentTimeline } from '@/views/RecipeDesigner/agentTimeline'
import { buildAssessmentBar } from '@/utils/recipeDesigner/assessmentBar'
import CatalogSeriesInsightPanel from '@/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue'
import AssessmentPanel from '@/views/RecipeDesigner/components/AssessmentPanel.vue'
import RecipeAgentDrawer from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue'
import editorSource from '@/views/RecipeDesigner/Editor.vue?raw'
import drawerSource from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'

const mockGetCatalogSeriesInsight = vi.fn()
const mockGetAgentSession = vi.fn()
const mockConfirmCatalogStarter = vi.fn()
const mockStartAgentRun = vi.fn()
const mockGetInheritablePlan = vi.fn(async () => null)
const mockGetTree = vi.fn()
const mockGetSeriesLinks = vi.fn()
const mockReplaceLinks = vi.fn()

const mockConfirmAgentSelection = vi.fn(
  async (_draftId: string, _decision: unknown, _itemNames?: unknown) => ({ phase: 'DESIGN' })
)
const mockInheritSeriesAgentPlan = vi.fn(async (_draftId: string, _payload?: unknown) => ({
  phase: 'PLAN',
  designStage: 'FOOD',
  plan: { summary: 'test', constraints: [], nonNutrient: [] },
  sessionId: 'sess-1',
  planSourceDraftId: 'adult-draft-1'
}))

vi.mock('@/api/recipeDesigner', async () => {
  const actual = await vi.importActual<typeof import('@/api/recipeDesigner')>('@/api/recipeDesigner')
  return {
    ...actual,
    recipeDesignerApi: {
      ...actual.recipeDesignerApi,
      getCatalogSeriesInsight: (...args: unknown[]) => mockGetCatalogSeriesInsight(...args),
      getAgentSession: (...args: unknown[]) => mockGetAgentSession(...args),
      confirmCatalogStarter: (...args: unknown[]) => mockConfirmCatalogStarter(...args),
      startAgentRun: (...args: unknown[]) => mockStartAgentRun(...args),
      getInheritablePlan: () => mockGetInheritablePlan(),
      assessContributors: vi.fn(async () => []),
      confirmAgentPlan: vi.fn(async () => ({ phase: 'SELECT' })),
      confirmAgentSelection: (draftId: string, decision: unknown, itemNames?: unknown) =>
        mockConfirmAgentSelection(draftId, decision, itemNames),
      inheritSeriesAgentPlan: (draftId: string, payload?: unknown) =>
        mockInheritSeriesAgentPlan(draftId, payload)
    }
  }
})

vi.mock('@/api/recipeTaxonomy', () => ({
  recipeTaxonomyApi: {
    getTree: (...args: unknown[]) => mockGetTree(...args),
    getSeriesLinks: (...args: unknown[]) => mockGetSeriesLinks(...args),
    replaceLinks: (...args: unknown[]) => mockReplaceLinks(...args),
    batchLinks: vi.fn(async () => undefined)
  }
}))

vi.mock('@/api/dogs', () => ({
  dogApi: {
    list: vi.fn(async () => ({ data: [] }))
  }
}))

const baseInsight = {
  series: {
    id: 'series-1',
    name: '新食谱·鸭肉',
    businessStatus: 'DRAFT',
    businessStatusLabel: '未上架草稿',
    referenceDogId: null,
    targetHealthTags: [],
    healthTagNames: [],
    hasCover: false,
    hasSellingPoint: false
  },
  currentStage: {
    lifeStage: 'HIGH_ACTIVITY_ADULT',
    label: '普通成年犬',
    recommendedTemplateStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    recommendedTemplateLabel: '低能量成年犬 / 老年犬',
    templateHint: '建议作为成年犬主样板'
  },
  stages: [],
  activeNutritionPlan: null,
  taxonomy: {
    hasHealthNeed: false,
    links: [
      {
        kindId: 'k-protein',
        kindCode: 'MAIN_PROTEIN',
        kindName: '主蛋白',
        nodeId: 'n-duck',
        nodePath: '禽类 › 鸭肉'
      }
    ],
    peersByNode: []
  }
}

const workingTargetFixture = {
  key: 'crudeFat',
  label: '粗脂肪',
  min: null,
  max: 14,
  unit: 'PERCENT_DM',
  nutrientUnit: '%',
  basis: '低脂优化控能',
  source: '研发内部微调目标',
  establishmentBasis: '仅作为本次配方低脂倾向的内部配比目标',
  conclusionBasis: '将粗脂肪上限定为 ≤ 14% 干物质，用于研发对比试配',
  sourceReference: '研发内部试验记录 #1',
  hard: false
}

const baseSpecialPlan = {
  summary: '低磷护肾特殊营养定位',
  rationale: '针对慢性肾病轻中度支持限制磷含量。',
  constraints: [
    {
      key: 'phosphorus',
      label: '磷',
      min: 0.2,
      max: 0.5,
      unit: 'PERCENT_DM',
      nutrientUnit: 'g',
      basis: 'IRIS Stage 2 限磷区间',
      source: 'IRIS CKD Guideline 2023',
      establishmentBasis: '慢性肾病犬肾小球滤过率下降时需限制膳食磷负荷。',
      conclusionBasis: '参考 IRIS 指南将膳食磷控制于 0.2–0.5% 干物质。',
      sourceReference: 'IRIS 2023 CKD Recommendations',
      sourceQuote: 'Dietary phosphorus restriction is recommended in dogs with CKD.',
      sourceQuoteZh: '建议对慢性肾病犬实施膳食磷限制。',
      hard: true
    }
  ],
  nonNutrient: [],
  notes: ''
}

describe('Task 7: Catalog Starter, Working Targets & Inline Taxonomy UI', () => {
  beforeEach(() => {
    mockGetCatalogSeriesInsight.mockReset()
    mockGetAgentSession.mockReset()
    mockConfirmCatalogStarter.mockReset()
    mockConfirmAgentSelection.mockReset()
    mockInheritSeriesAgentPlan.mockReset()
    mockStartAgentRun.mockReset()
    mockGetInheritablePlan.mockReset()
    mockGetTree.mockReset()
    mockGetSeriesLinks.mockReset()
    mockReplaceLinks.mockReset()

    mockGetCatalogSeriesInsight.mockResolvedValue(baseInsight)
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      workingTargets: [],
      catalogMode: 'ROUTINE',
      effectiveTaxonomyLinks: [],
      crossFamilyPlanNotice: null
    })
    mockGetInheritablePlan.mockResolvedValue(null)
    mockConfirmCatalogStarter.mockResolvedValue({ phase: 'DESIGN' })
    mockConfirmAgentSelection.mockResolvedValue({ phase: 'DESIGN' })
    mockInheritSeriesAgentPlan.mockResolvedValue({
      phase: 'PLAN',
      designStage: 'FOOD',
      plan: { summary: 'test', constraints: [], nonNutrient: [] },
      sessionId: 'sess-1',
      planSourceDraftId: 'adult-draft-1'
    })
    mockStartAgentRun.mockResolvedValue({ sessionId: 'sess-1' })
    mockGetTree.mockResolvedValue({
      kinds: [
        {
          id: 'k-protein',
          code: 'MAIN_PROTEIN',
          name: '主蛋白',
          nodes: [
            {
              id: 'p-poultry',
              name: '禽类',
              definition: '禽肉',
              children: [
                { id: 'n-duck', name: '鸭肉', definition: '鸭肉蛋白', children: [] },
                { id: 'n-turkey', name: '火鸡', definition: '火鸡蛋白', children: [] }
              ]
            }
          ]
        }
      ]
    })
    mockGetSeriesLinks.mockResolvedValue({
      links: [{ nodeId: 'n-duck' }]
    })
    mockReplaceLinks.mockResolvedValue({ ok: true })
  })

  it('CatalogSeriesInsightPanel displays mode badges, isolates workingTargets from formal plan, and edits taxonomy inline', async () => {
    mockGetCatalogSeriesInsight.mockResolvedValueOnce({
      ...baseInsight,
      activeNutritionPlan: {
        summary: baseSpecialPlan.summary,
        rationale: baseSpecialPlan.rationale,
        constraints: baseSpecialPlan.constraints,
        nonNutrient: [],
        confirmedAt: '2026-12-09T01:00:00.000Z',
        inheritedFrom: null
      },
      taxonomy: {
        ...baseInsight.taxonomy,
        hasHealthNeed: true
      }
    })
    mockGetAgentSession.mockResolvedValueOnce({
      session: null,
      messages: [],
      workingTargets: [workingTargetFixture],
      catalogMode: 'SPECIAL',
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    const wrapper = mount(CatalogSeriesInsightPanel, {
      props: {
        seriesId: 'series-1',
        draftId: 'draft-1',
        agentDrawerOpen: true
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    // Mode pill shows SPECIAL
    expect(wrapper.text()).toContain('特殊健康需求 · 含加严约束')

    // Separate formal plan & working targets sections
    expect(wrapper.find('.active-plan-pin').exists()).toBe(true)
    expect(wrapper.find('.active-plan-pin').text()).toContain('当前营养方案')
    const workingCard = wrapper.find('[data-testid="working-targets-card"]')
    expect(workingCard.exists()).toBe(true)
    expect(workingCard.text()).toContain('本次调整目标（仅内部配比）')
    expect(workingCard.text()).toContain('绝不写入 C 端营养报告')
    expect(workingCard.text()).toContain('粗脂肪')
    // Must stay outside active-plan-pin
    expect(wrapper.find('.active-plan-pin [data-testid="working-targets-card"]').exists()).toBe(false)

    // Inline taxonomy editing button lazy-loads tree + links and saves directly via replaceLinks
    const editBtn = wrapper.find('[data-testid="edit-taxonomy-btn"]')
    expect(editBtn.exists()).toBe(true)
    await editBtn.trigger('click')
    await flushPromises()

    expect(mockGetTree).toHaveBeenCalledWith({ designMode: 'CATALOG' })
    expect(mockGetSeriesLinks).toHaveBeenCalledWith('series-1')

    // Select 火鸡 in dialog and save -> emits taxonomy-updated and reloads insight
    const dialogBody = document.body.querySelector('.classify-body')
    expect(dialogBody).not.toBeNull()
    const turkeyOption = Array.from(document.body.querySelectorAll('.classify-body .option')).find(
      (el) => el.textContent?.includes('火鸡')
    )
    expect(turkeyOption).toBeTruthy()
    const turkeyRadio = turkeyOption?.querySelector('input[type="radio"]') as HTMLInputElement | null
    turkeyRadio?.click()
    await flushPromises()

    mockGetCatalogSeriesInsight.mockResolvedValueOnce({
      ...baseInsight,
      taxonomy: {
        hasHealthNeed: false,
        links: [
          {
            kindId: 'k-protein',
            kindCode: 'MAIN_PROTEIN',
            kindName: '主蛋白',
            nodeId: 'n-turkey',
            nodePath: '禽类 › 火鸡'
          }
        ],
        peersByNode: []
      }
    })
    const saveBtn = Array.from(document.body.querySelectorAll('.el-dialog__footer button')).find(
      (btn) => btn.textContent?.includes('保存归类')
    ) as HTMLButtonElement | undefined
    saveBtn?.click()
    await flushPromises()

    expect(mockReplaceLinks).toHaveBeenCalledWith('series-1', ['n-turkey'])
    expect(wrapper.emitted('taxonomy-updated')).toHaveLength(1)
    expect(mockGetCatalogSeriesInsight).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('常规通用 · FEDIAF')
    wrapper.unmount()
  })

  it('AssessmentPanel differentiates WORKING_TARGET ("调整目标") vs PLAN ("临床加严") in rows and detail modal', async () => {
    const assessment = {
      scenario: 'ADULT_MER_110',
      totalWeightG: 1000,
      totalEnergyKcal: 1300,
      dryMatterG: 250,
      dryMatterEnergyKcalPer100g: 520,
      energyDensityKcalPerKg: 1300,
      normalizedToKg: false,
      items: [],
      nutrients: {},
      macroMetrics: {
        crudeProtein: { total: 0, per1000Kcal: 0, dryMatterPercent: 30 },
        crudeFat: { total: 0, per1000Kcal: 0, dryMatterPercent: 12 },
        carbohydrate: { total: 0, per1000Kcal: 0, dryMatterPercent: 20 },
        fiber: { total: 0, per1000Kcal: 0, dryMatterPercent: 4 },
        solubleFiber: { total: 0, per1000Kcal: 0, dryMatterPercent: 1 },
        insolubleFiber: { total: 0, per1000Kcal: 0, dryMatterPercent: 3 },
        ash: { total: 0, per1000Kcal: 0, dryMatterPercent: 5 },
        moisture: { total: 0, per1000Kcal: 0, dryMatterPercent: 75 },
        energyDensity: { total: 0, per1000Kcal: 0, dryMatterPercent: null }
      },
      dataGaps: [],
      overallStatus: 'COMPLIANT',
      summary: { compliant: 2, deficient: 0, excess: 0, missingData: 0 },
      rawSummary: { compliant: 2, deficient: 0, excess: 0, missingData: 0 },
      groupedEntries: [
        {
          nutrientKey: 'crudeFat',
          label: '粗脂肪',
          category: 'MACRO',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: '%',
          minValue: 5.5,
          maxValue: 14,
          currentValue: 12,
          status: 'COMPLIANT',
          overriddenByPlan: true,
          overrideSource: 'WORKING_TARGET',
          baseMinValue: 5.5,
          baseMaxValue: 33,
          planSource: '研发内部微调目标',
          planBasis: '仅微调减脂',
          details: [],
          detailCount: 1
        },
        {
          nutrientKey: 'phosphorus',
          label: '磷',
          category: 'MINERAL',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'g',
          minValue: 0.2,
          maxValue: 0.5,
          currentValue: 0.4,
          status: 'COMPLIANT',
          overriddenByPlan: true,
          overrideSource: 'PLAN',
          baseMinValue: 0.4,
          baseMaxValue: 1.6,
          planSource: 'IRIS 2023',
          planBasis: '临床限磷',
          details: [],
          detailCount: 1
        }
      ]
    } as any

    const wrapper = mount(AssessmentPanel, {
      props: { assessment },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const rows = wrapper.findAll('.entry-row')
    expect(rows.length).toBe(2)

    const fatRow = rows.find((r) => r.text().includes('粗脂肪'))!
    expect(fatRow.find('.working-target-tag').text()).toBe('调整目标')
    expect(fatRow.find('.clinical-override-tag').exists()).toBe(false)

    const pRow = rows.find((r) => r.text().includes('磷'))!
    expect(pRow.find('.clinical-override-tag').text()).toBe('临床加严')
    expect(pRow.find('.working-target-tag').exists()).toBe(false)

    // Open detail dialog for crudeFat -> should also show 调整目标
    await fatRow.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('调整目标')
    expect(document.body.textContent).toContain('FEDIAF 原标准')

    wrapper.unmount()
  })

  it('buildAgentTimeline anchors propose_catalog_starter messages in timeline', () => {
    const messages: AgentMessage[] = [
      {
        id: 'm1',
        seq: 1,
        role: 'TOOL',
        toolName: 'propose_catalog_starter',
        content: '{"ok":true}',
        createdAt: '2026-12-09T01:00:00.000Z'
      },
      {
        id: 'm2',
        seq: 2,
        role: 'ASSISTANT',
        content: '已为你准备好首发食材组合。',
        createdAt: '2026-12-09T01:00:01.000Z'
      }
    ]
    const timeline = buildAgentTimeline({
      messages,
      planCardVisible: false,
      selectionCardVisible: true
    })
    expect(timeline.map((i) => i.kind)).toEqual(['selection', 'message'])
  })

  it('RecipeAgentDrawer renders ROUTINE starter card (FEDIAF skip banner, overused alert, missingPurchasePrice badge, single CTA)', async () => {
    const routineSession: AgentSession = {
      id: 'sess-routine',
      designRecipeId: 'draft-1',
      status: 'WAITING_USER',
      phase: 'SELECT',
      plan: null,
      planConfirmedAt: null,
      selection: {
        catalogMode: 'ROUTINE',
        summary: '常规成年犬鸭肉日常主食首发组合',
        taxonomySummary: ['主蛋白：鸭肉', '场景：日常主食'],
        overusedAvoided: [{ name: '鸡胸肉', category: '禽肉', usedCount: 9 }],
        items: [
          {
            kind: 'FOOD',
            name: '鸭胸肉',
            category11: '高蛋白低脂肉类',
            reason: '主蛋白差异化选择',
            dataStatus: 'AVAILABLE',
            usedCount: 2,
            missingPurchasePrice: true
          },
          {
            kind: 'FOOD',
            name: '南瓜',
            category11: '根茎/瓜果蔬菜',
            reason: '温和膳食纤维与碳水',
            dataStatus: 'AVAILABLE',
            usedCount: 3,
            missingPurchasePrice: false
          }
        ]
      },
      selectionConfirmedAt: null,
      stepCount: 2,
      promptTokens: 100,
      completionTokens: 50,
      startedAt: '2026-12-09T01:00:00.000Z'
    }

    mockGetAgentSession.mockResolvedValue({
      session: routineSession,
      messages: [
        {
          id: 'm1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T01:00:00.000Z'
        }
      ],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links,
      crossFamilyPlanNotice: null
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-1',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const starterCard = wrapper.find('[data-catalog-starter-card]')
    expect(starterCard.exists()).toBe(true)
    expect(starterCard.text()).toContain('FEDIAF 通用标准 · 跳过营养方案')
    expect(starterCard.text()).toContain('鸡胸肉')
    expect(starterCard.text()).toContain('待补采购价')
    expect(starterCard.text()).toContain('高蛋白低脂肉类')
    expect(starterCard.text()).toContain('按这组食材开配')
    expect(starterCard.text()).not.toContain('确认约束并按这组开配')

    const confirmBtn = wrapper.find('[data-testid="confirm-catalog-starter-btn"]')
    await confirmBtn.trigger('click')
    await flushPromises()

    expect(mockConfirmCatalogStarter).toHaveBeenCalledWith('draft-1', 'APPROVE', [
      '鸭胸肉',
      '南瓜'
    ])
    wrapper.unmount()
  })

  it('RecipeAgentDrawer merges SPECIAL plan + selection into one starter card with clickable dual-section basis modal', async () => {
    const specialSession: AgentSession = {
      id: 'sess-special',
      designRecipeId: 'draft-2',
      status: 'WAITING_USER',
      phase: 'SELECT',
      plan: baseSpecialPlan,
      planConfirmedAt: null,
      selection: {
        catalogMode: 'SPECIAL',
        summary: '肾病低磷火鸡首发食材组合',
        items: [
          {
            kind: 'FOOD',
            name: '火鸡胸',
            category11: '高蛋白低脂肉类',
            reason: '低磷白肉主蛋白',
            dataStatus: 'AVAILABLE'
          }
        ]
      },
      selectionConfirmedAt: null,
      stepCount: 3,
      promptTokens: 200,
      completionTokens: 80,
      startedAt: '2026-12-09T01:00:00.000Z'
    }

    mockGetAgentSession.mockResolvedValue({
      session: specialSession,
      messages: [
        {
          id: 'm1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T01:00:00.000Z'
        }
      ],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: [
        {
          kindId: 'k-health',
          kindCode: 'HEALTH_NEED',
          kindName: '健康需求',
          nodeId: 'n-ckd',
          nodePath: '器官养护 › 慢性肾病'
        }
      ],
      crossFamilyPlanNotice: null
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-2',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    // Merged starter renders ONE starter card instead of separate plan + selection cards
    expect(wrapper.findAll('[data-agent-card="plan"]').length).toBe(0)
    const starterCard = wrapper.find('[data-catalog-starter-card]')
    expect(starterCard.exists()).toBe(true)
    expect(starterCard.text()).toContain('特殊健康需求')
    expect(starterCard.text()).toContain('磷')
    expect(starterCard.text()).toContain('火鸡胸')
    expect(starterCard.text()).toContain('确认约束并按这组开配')

    // Click constraint basis trigger -> dual-section basis modal opens
    const basisBtn = starterCard.find('[data-testid="starter-constraint-basis-btn"]')
    expect(basisBtn.exists()).toBe(true)
    await basisBtn.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('一、设立依据')
    expect(document.body.textContent).toContain('二、结论依据')
    expect(document.body.textContent).toContain('Dietary phosphorus restriction is recommended')

    await wrapper.find('[data-testid="confirm-catalog-starter-btn"]').trigger('click')
    await flushPromises()
    expect(mockConfirmCatalogStarter).toHaveBeenCalledWith('draft-2', 'APPROVE', ['火鸡胸'])
    wrapper.unmount()
  })

  it('RecipeAgentDrawer empty state offers one-click starter button, shows crossFamilyPlanNotice, and removes legacy copy', async () => {
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: [
        {
          kindId: 'k-protein',
          kindCode: 'MAIN_PROTEIN',
          kindName: '主蛋白',
          nodeId: 'n-duck',
          nodePath: '禽类 › 鸭肉'
        }
      ],
      crossFamilyPlanNotice: {
        sourceDraftId: 'adult-draft-1',
        sourceStage: 'HIGH_ACTIVITY_ADULT',
        sourceStageLabel: '普通成年犬',
        summary: '低磷护肾特殊定位',
        constraintCount: 2,
        message: '跨成犬与幼犬/繁殖期不可自动沿用特殊健康需求约束，请按当前阶段重新确认。'
      }
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-empty',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const crossNotice = wrapper.find('[data-testid="cross-family-notice"]')
    expect(crossNotice.exists()).toBe(true)
    expect(crossNotice.text()).toContain('普通成年犬')

    const quickBtn = wrapper.find('[data-testid="catalog-quick-start-btn"]')
    expect(quickBtn.exists()).toBe(true)
    expect(quickBtn.text()).toContain('体检定位并按 FEDIAF 标准开配')
    expect(quickBtn.text()).not.toContain('规划差异化食材')

    await quickBtn.trigger('click')
    await flushPromises()
    expect(mockStartAgentRun).toHaveBeenCalledTimes(1)

    expect(drawerSource).not.toContain('继续核对现有配方')
    wrapper.unmount()
  })

  it('Editor.vue wires ?autoOpenAgent=1 auto-open and @taxonomy-updated synchronization', () => {
    expect(editorSource).toContain("route.query.autoOpenAgent")
    expect(editorSource).toContain("@taxonomy-updated")
    expect(editorSource).toContain("handleCatalogTaxonomyUpdated")

    // Important #4: autoOpenAgent only runs on mount / query watch, NOT inside loadDraft()
    const loadDraftStart = editorSource.indexOf('async function loadDraft(')
    const loadDraftEnd = editorSource.indexOf('async function handleSwitchStage(', loadDraftStart)
    const loadDraftBody = editorSource.slice(loadDraftStart, loadDraftEnd)
    expect(loadDraftBody).not.toContain('autoOpenAgent')
    expect(editorSource).not.toContain('=== undefined')
  })

  it('Critical #1: legacy CATALOG propose_selection session without selection.catalogMode stays on legacy 确认选材 button (no confirmCatalogStarter 400)', async () => {
    const legacySession: AgentSession = {
      id: 'sess-legacy',
      designRecipeId: 'draft-legacy',
      status: 'WAITING_USER',
      phase: 'SELECT',
      plan: baseSpecialPlan,
      planConfirmedAt: '2026-12-09T00:30:00.000Z',
      selection: {
        summary: '老版选材卡片（无 catalogMode）',
        items: [
          {
            kind: 'FOOD',
            name: '鸡胸肉',
            reason: '低脂白肉',
            dataStatus: 'AVAILABLE'
          }
        ]
      },
      selectionConfirmedAt: null,
      stepCount: 2,
      promptTokens: 50,
      completionTokens: 20,
      startedAt: '2026-12-09T00:00:00.000Z'
    }

    mockGetAgentSession.mockResolvedValue({
      session: legacySession,
      messages: [
        {
          id: 'm-leg',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_selection',
          content: '{"ok":true}',
          createdAt: '2026-12-09T00:35:00.000Z'
        }
      ],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-legacy',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    expect(wrapper.find('[data-catalog-starter-card]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="confirm-catalog-starter-btn"]').exists()).toBe(false)
    const legacyBtn = wrapper.findAll('button').find((b) => b.text().includes('确认选材，开始设计'))
    expect(legacyBtn).toBeDefined()
    await legacyBtn!.trigger('click')
    await flushPromises()

    expect(mockConfirmAgentSelection).toHaveBeenCalledWith('draft-legacy', 'APPROVE', ['鸡胸肉'])
    expect(mockConfirmCatalogStarter).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('Important #2: Scenario 2 (currentItemCount > 0) and untagged blank drafts do NOT render one-click starter CTA', async () => {
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    // Case A: Existing recipe with 16 items
    const existingWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-existing',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 16
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    expect(existingWrapper.find('[data-testid="catalog-quick-start-btn"]').exists()).toBe(false)
    expect(existingWrapper.text()).toContain('16 项原料')
    existingWrapper.unmount()

    // Case B: Blank draft without taxonomy links
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: []
    })
    const untaggedWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-untagged',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    expect(untaggedWrapper.find('[data-testid="catalog-quick-start-btn"]').exists()).toBe(false)
    expect(untaggedWrapper.text()).toContain('需求分类')
    untaggedWrapper.unmount()
  })

  it('Important #3: Scenario 5 requiresReconfirmation suppresses auto-start claim and honors PLAN return phase on click', async () => {
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links,
      crossFamilyPlanNotice: {
        sourceDraftId: 'adult-draft-1',
        sourceStage: 'HIGH_ACTIVITY_ADULT',
        sourceStageLabel: '普通成年犬',
        summary: '低磷护肾特殊定位',
        constraintCount: 2,
        message: '跨生命阶段安全门禁：请重新确认。'
      },
      inheritableSeriesPlan: {
        sourceDraftId: 'adult-draft-1',
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        lifeStageLabel: '普通成年犬',
        recipeName: '低磷护肾犬餐',
        isRecommendedTemplate: false,
        confirmedAt: '2026-12-09T00:00:00.000Z',
        constraintCount: 2,
        nonNutrientCount: 0,
        summary: '低磷护肾',
        requiresReconfirmation: true
      }
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-puppy',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const seriesBanner = wrapper.find('[data-agent-series-inherit]')
    expect(seriesBanner.exists()).toBe(true)
    expect(seriesBanner.text()).not.toContain('可直接沿用定位并进入配比')
    expect(seriesBanner.text()).toContain('核查')
    await seriesBanner.find('button').trigger('click')
    await flushPromises()
    expect(mockInheritSeriesAgentPlan).toHaveBeenCalledWith('draft-puppy', {
      sourceDraftId: 'adult-draft-1',
      confirm: false
    })
    wrapper.unmount()
  })

  it('Minor #5 & #6: assessmentBar uses WORKING_TARGET labels and SPECIAL starter non-nutrient rows open basis modal', async () => {
    const geom = buildAssessmentBar({
      minValue: 5.5,
      maxValue: 14,
      currentValue: 12,
      unit: '%',
      expressionBasis: 'PER_100G_DRY_MATTER',
      basisLabel: '100克干物质',
      overriddenByPlan: true,
      overrideSource: 'WORKING_TARGET',
      baseMinValue: 5.5,
      baseMaxValue: 33,
      planSource: '研发内部微调',
      planBasis: '适口性减脂'
    })
    expect(geom.tooltipText).toContain('调整目标下限')
    expect(geom.tooltipText).toContain('调整目标上限')
    expect(geom.tooltipText).toContain('调整依据')
    expect(geom.tooltipText).not.toContain('临床加严')

    // Minor #6: non-nutrient clickable in SPECIAL starter card
    const specialWithNonNutrient: AgentSession = {
      id: 'sess-special-nn',
      designRecipeId: 'draft-nn',
      status: 'WAITING_USER',
      phase: 'SELECT',
      plan: {
        ...baseSpecialPlan,
        nonNutrient: [
          {
            key: 'waterRatio',
            label: '含水量目标',
            value: '≥75',
            unit: '%',
            note: '保持湿润利尿',
            establishmentBasis: '肾病犬需增加每日饮水摄入。',
            conclusionBasis: '保持熟重含水 ≥75%。',
            hard: false
          }
        ]
      },
      planConfirmedAt: null,
      selection: {
        catalogMode: 'SPECIAL',
        summary: '肾护首发组合',
        items: [
          {
            kind: 'FOOD',
            name: '鸭肉',
            category11: '肉类',
            reason: '主力蛋白',
            dataStatus: 'AVAILABLE'
          }
        ]
      },
      selectionConfirmedAt: null,
      stepCount: 2,
      promptTokens: 50,
      completionTokens: 20,
      startedAt: '2026-12-09T00:00:00.000Z'
    }
    mockGetAgentSession.mockResolvedValue({
      session: specialWithNonNutrient,
      messages: [
        {
          id: 'm1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T01:00:00.000Z'
        }
      ],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })
    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-nn',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    const nonNutrientBtn = wrapper.find('[data-testid="starter-nonnutrient-basis-btn"]')
    expect(nonNutrientBtn.exists()).toBe(true)
    await nonNutrientBtn.trigger('click')
    await flushPromises()
    expect(document.body.textContent).toContain('肾病犬需增加每日饮水摄入')
    wrapper.unmount()
  })

  it('Step 1: collapsing AI drawer (agentDrawerOpen -> false) stops silent getAgentSession polling while keeping fetch when drawer is open', async () => {
    mockGetCatalogSeriesInsight.mockResolvedValue({
      ...baseInsight,
      taxonomy: { ...baseInsight.taxonomy, hasHealthNeed: false }
    })
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      workingTargets: [workingTargetFixture],
      catalogMode: 'ROUTINE',
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    const wrapper = mount(CatalogSeriesInsightPanel, {
      props: {
        seriesId: 'series-1',
        draftId: 'draft-1',
        workingTargets: [workingTargetFixture],
        catalogMode: 'ROUTINE',
        agentDrawerOpen: true
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="working-targets-card"]').exists()).toBe(true)

    // AI drawer closed -> must NOT silently fetch getAgentSession
    await wrapper.setProps({
      workingTargets: null,
      catalogMode: null,
      agentDrawerOpen: false
    })
    await flushPromises()
    expect(mockGetAgentSession).not.toHaveBeenCalled()

    // AI drawer open without workingTargets prop -> fetches getAgentSession
    await wrapper.setProps({
      agentDrawerOpen: true
    })
    await flushPromises()
    expect(mockGetAgentSession).toHaveBeenCalledWith('draft-1')
    expect(wrapper.find('[data-testid="working-targets-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="working-targets-card"]').text()).toContain('粗脂肪')
    wrapper.unmount()
  })

  it('Fix Reviewer Important #2 & Minor #2: phase !== SELECT renders planCard instead of stranding starter, pendingAsk disables starter CTA, and reuseSeriesPlan branches toast by return phase', async () => {
    // Part A: unconfirmed starter selection left over while phase transitioned to PLAN -> plan card MUST remain visible
    const strandedPlanSession: AgentSession = {
      id: 'sess-stranded',
      designRecipeId: 'draft-stranded',
      status: 'WAITING_USER',
      phase: 'PLAN',
      plan: baseSpecialPlan,
      planConfirmedAt: null,
      selection: {
        catalogMode: 'SPECIAL',
        summary: '旧首发食材',
        items: [
          {
            kind: 'FOOD',
            name: '鸭肉',
            category11: '肉类',
            reason: '主力',
            dataStatus: 'AVAILABLE'
          }
        ]
      },
      selectionConfirmedAt: null,
      stepCount: 2,
      promptTokens: 50,
      completionTokens: 20,
      startedAt: '2026-12-09T01:00:00.000Z'
    }
    mockGetAgentSession.mockResolvedValueOnce({
      session: strandedPlanSession,
      messages: [
        {
          id: 'm1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T01:00:00.000Z'
        }
      ],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    const planWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-stranded',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    expect(planWrapper.find('[data-catalog-starter-card]').exists()).toBe(false)
    const planCard = planWrapper.find('[data-agent-card="plan"]')
    expect(planCard.exists()).toBe(true)
    expect(planCard.text()).toContain('确认方案，开始配比')
    planWrapper.unmount()

    // Part B: pendingAsk active on starter SELECT card disables confirm-catalog-starter-btn
    const askStarterSession: AgentSession = {
      ...strandedPlanSession,
      id: 'sess-ask-starter',
      phase: 'SELECT',
      plan: null
    }
    mockGetAgentSession.mockResolvedValueOnce({
      session: askStarterSession,
      messages: [
        {
          id: 'm1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T01:00:00.000Z'
        },
        {
          id: 'm2',
          seq: 2,
          role: 'TOOL',
          toolName: 'ask',
          content: JSON.stringify({
            ok: true,
            data: {
              questions: [
                {
                  id: 'q1',
                  question: '偏好做法？',
                  options: ['鲜食蒸煮', '低温烘焙']
                }
              ]
            }
          }),
          createdAt: '2026-12-09T01:01:00.000Z'
        }
      ],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })
    const askWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-ask',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    const starterBtn = askWrapper.find('[data-testid="confirm-catalog-starter-btn"]')
    expect(starterBtn.exists()).toBe(true)
    expect((starterBtn.element as HTMLButtonElement).disabled).toBe(true)
    askWrapper.unmount()

    // Part C: reuseSeriesPlan toast respects res.phase ('PLAN' vs 'DESIGN')
    const successSpy = vi.spyOn(ElMessage, 'success').mockImplementation((() => undefined) as any)
    mockGetAgentSession.mockResolvedValue({
      session: null,
      messages: [],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links,
      inheritableSeriesPlan: {
        sourceDraftId: 'adult-draft-1',
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        lifeStageLabel: '普通成年犬',
        recipeName: '低磷护肾犬餐',
        isRecommendedTemplate: false,
        confirmedAt: '2026-12-09T00:00:00.000Z',
        constraintCount: 2,
        nonNutrientCount: 0,
        summary: '低磷护肾',
        requiresReconfirmation: true
      }
    })
    mockInheritSeriesAgentPlan.mockResolvedValueOnce({
      phase: 'PLAN',
      designStage: 'FOOD',
      plan: { summary: 'test', constraints: [], nonNutrient: [] },
      sessionId: 'sess-1',
      planSourceDraftId: 'adult-draft-1'
    })
    const reuseWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-reuse',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    await reuseWrapper.find('[data-agent-series-inherit] button').trigger('click')
    await flushPromises()
    expect(successSpy).toHaveBeenCalledWith(expect.stringContaining('请核查安全界限后手动确认'))
    successSpy.mockRestore()
    reuseWrapper.unmount()
  })

  it('Task 8: untagged blank series renders AI gap-analysis button, updated classified CTA copy, standard plan clickable academic URL modal, and taxonomy-changed emission', async () => {
    // 1) Untagged blank series shows "✦ 让 AI 分析产品线空白并推荐定位" + secondary "手动设置分类"
    mockGetAgentSession.mockResolvedValueOnce({
      session: null,
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: [],
      crossFamilyPlanNotice: null
    })
    mockStartAgentRun.mockResolvedValueOnce({ sessionId: 'sess-gap' })
    const blankWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-gap',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    const gapBtn = blankWrapper.find('[data-testid="catalog-ai-gap-btn"]')
    expect(gapBtn.exists()).toBe(true)
    expect(gapBtn.text()).toContain('让 AI 分析产品线空白并推荐定位')
    expect(blankWrapper.find('[data-testid="agent-open-taxonomy-btn"]').text()).toContain('手动设置分类')
    blankWrapper.unmount()

    // 2) Tagged blank series uses new routine / special flow copy
    mockGetAgentSession.mockResolvedValueOnce({
      session: null,
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links,
      crossFamilyPlanNotice: null
    })
    const taggedRoutineWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-tagged-routine',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()
    const quickBtn = taggedRoutineWrapper.find('[data-testid="catalog-quick-start-btn"]')
    expect(quickBtn.exists()).toBe(true)
    expect(quickBtn.text()).toContain('体检定位并按 FEDIAF 标准开配')
    expect(quickBtn.text()).not.toContain('规划差异化食材')
    taggedRoutineWrapper.unmount()

    // 3) Standard plan card supports clickable basis modal + ACADEMIC_WEB sourceUrl + safetyWarning + taxonomy-changed event + tool summary
    mockGetAgentSession.mockResolvedValueOnce({
      session: {
        id: 'sess-academic-plan',
        designRecipeId: 'draft-tear',
        status: 'WAITING_USER',
        phase: 'PLAN',
        plan: {
          summary: '泪痕护理营养方案',
          rationale: '核心判断：减少外源致染色成分。\n\n关键取舍：维持全价标准。',
          constraints: [
            {
              key: 'zinc',
              label: '锌',
              min: 100,
              max: 200,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
              basis: '维持皮肤毛囊屏障',
              source: 'FEDIAF / PubMed',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
              establishmentBasis: '定位为浅色毛发泪痕护理系列',
              conclusionBasis: '设定 100–200 mg/kg 干物质支持皮肤修复且低于 EU 法定上限',
              sourceReference: 'PubMed PMID:12345678',
              sourceQuote: 'Dietary zinc supports cutaneous barrier integrity.',
              sourceQuoteZh: '膳食锌有助于维持皮肤屏障完整性。',
              safetyWarning: '下限低于常规维持基准，请确认临床适应症',
              hard: true
            }
          ],
          nonNutrient: [
            {
              key: 'stainAvoid',
              label: '减少外源染色',
              value: '避开姜黄粉与强色素香料',
              note: '减少浅色毛发外部染色',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/87654321/',
              establishmentBasis: '针对红胡子/泪痕外观诉求',
              conclusionBasis: '选材中剔除姜黄粉与甜菜红素',
              sourceReference: 'Merck Veterinary Manual - Epiphora',
              hard: true
            }
          ]
        },
        planConfirmedAt: null,
        selection: null,
        selectionConfirmedAt: null,
        stepCount: 3,
        promptTokens: 100,
        completionTokens: 50,
        startedAt: '2026-12-10T01:00:00.000Z'
      },
      messages: [
        {
          id: 'm-tool-1',
          seq: 1,
          role: 'TOOL',
          toolName: 'academic_web_search',
          content: JSON.stringify({
            ok: true,
            summary: '学术检索命中 2 条可信文献（PubMed）',
            data: { results: [{ title: 'Tear staining', url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }] }
          }),
          createdAt: '2026-12-10T01:00:00.000Z'
        },
        {
          id: 'm-old-tax',
          seq: 2,
          role: 'TOOL',
          toolName: 'set_series_taxonomy',
          content: '{"ok":true,"summary":"历史挂接分类"}',
          createdAt: '2026-12-10T00:59:00.000Z'
        },
        {
          id: 'm-tool-2',
          seq: 3,
          role: 'TOOL',
          toolName: 'propose_plan',
          content: '{"ok":true}',
          createdAt: '2026-12-10T01:00:01.000Z'
        }
      ],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: baseInsight.taxonomy.links
    })

    const planWrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-tear',
        docked: true,
        designMode: 'CATALOG',
        currentItemCount: 0
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const planCard = planWrapper.find('[data-agent-card="plan"]')
    expect(planCard.exists()).toBe(true)
    expect(planCard.text()).toContain('每千克干物质')
    expect(planCard.text()).toContain('100–200 mg')
    expect(planCard.text()).toContain('学术联网')
    expect(planCard.text()).toContain('下限低于常规维持基准，请确认临床适应症')
    expect(planWrapper.find('.agent-tool-log').text()).toContain('学术联网检索')

    // Opening a historical session with an old set_series_taxonomy record must NOT spuriously emit taxonomy-changed
    expect(planWrapper.emitted('taxonomy-changed')).toBeUndefined()

    // Click non-nutrient basis button -> opens dialog with clickable sourceUrl
    const nonNutBtn = planWrapper.find('[data-testid="plan-non-nutrient-basis-btn"]')
    expect(nonNutBtn.exists()).toBe(true)
    await nonNutBtn.trigger('click')
    await flushPromises()
    const linkEl = document.body.querySelector('a[data-testid="constraint-source-url"]') as HTMLAnchorElement | null
    expect(linkEl).not.toBeNull()
    expect(linkEl?.getAttribute('href')).toBe('https://pubmed.ncbi.nlm.nih.gov/87654321/')
    expect(linkEl?.getAttribute('target')).toBe('_blank')
    expect(linkEl?.getAttribute('rel')).toContain('noopener')

    // Simulate set_series_taxonomy returning updated effectiveTaxonomyLinks on next poll/refresh
    mockGetAgentSession.mockResolvedValueOnce({
      session: null,
      messages: [
        {
          id: 'm-set-tax',
          seq: 3,
          role: 'TOOL',
          toolName: 'set_series_taxonomy',
          content: '{"ok":true,"summary":"已自动挂接 2 个需求分类"}',
          createdAt: '2026-12-10T01:01:00.000Z'
        }
      ],
      catalogMode: 'SPECIAL',
      workingTargets: [],
      effectiveTaxonomyLinks: [
        ...baseInsight.taxonomy.links,
        {
          kindId: 'k-health',
          kindCode: 'HEALTH_NEED',
          kindName: '健康需求',
          nodeId: 'n-tear',
          nodePath: '皮肤毛发 / 泪痕/红胡子'
        }
      ]
    })
    await (planWrapper.vm as any).refresh()
    await flushPromises()
    expect(planWrapper.emitted('taxonomy-changed')).toBeTruthy()
    expect(editorSource).toContain('@taxonomy-changed="handleAgentTaxonomyChanged"')
    planWrapper.unmount()
  })

  it('Audit Minor #3: does not label legacy ORDER clauses without sourceType or KB references as 本地知识库', async () => {
    mockGetAgentSession.mockResolvedValueOnce({
      session: {
        id: 'sess-legacy-order',
        status: 'WAITING',
        phase: 'PLAN',
        planConfirmedAt: null,
        selectionConfirmedAt: null,
        plan: {
          summary: '历史定制单：避开牛肉',
          constraints: [
            {
              key: 'phosphorus',
              label: '磷',
              min: 0.25,
              max: 0.5,
              unit: 'PERCENT_DM',
              nutrientUnit: 'g',
              source: 'SACN5-37 p12',
              sourceReference: 'SACN5-37 p12',
              basis: '肾病限磷',
              hard: true
            }
          ],
          nonNutrient: [
            {
              key: 'avoid_beef',
              label: '禁用食材',
              value: '牛肉',
              note: '顾客档案标明对牛肉过敏'
            }
          ]
        }
      },
      messages: [],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: []
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-order-legacy',
        docked: true,
        designMode: 'ORDER',
        currentItemCount: 0
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const constraintBtn = wrapper.find('[data-testid="plan-constraint-basis-btn"]')
    expect(constraintBtn.text()).toContain('本地知识库')

    const nonNutBtn = wrapper.find('[data-testid="plan-non-nutrient-basis-btn"]')
    expect(nonNutBtn.exists()).toBe(true)
    expect(nonNutBtn.text()).not.toContain('本地知识库')

    await nonNutBtn.trigger('click')
    await flushPromises()
    const dialogTag = document.body.querySelector('.constraint-detail-row .el-tag')
    expect(dialogTag).toBeNull()

    wrapper.unmount()
  })
})
