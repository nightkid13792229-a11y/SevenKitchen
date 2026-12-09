// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import RecipeAgentDrawer from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue'
import type { AgentMessage, AgentSession } from '@/api/recipeDesigner'

const { mockGetAgentSession, mockGetInheritablePlan } = vi.hoisted(() => ({
  mockGetAgentSession: vi.fn(),
  mockGetInheritablePlan: vi.fn()
}))

vi.mock('@/api/recipeDesigner', async () => {
  const actual = await vi.importActual<typeof import('@/api/recipeDesigner')>(
    '@/api/recipeDesigner'
  )
  return {
    ...actual,
    recipeDesignerApi: {
      ...actual.recipeDesignerApi,
      getAgentSession: mockGetAgentSession,
      getInheritablePlan: mockGetInheritablePlan
    }
  }
})

describe('已确认的营养方案卡与选材卡 · 对话历史完整保留', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetInheritablePlan.mockResolvedValue(null)
  })

  it('并排停靠（docked=true）下：确认后的营养方案卡保留在原对话时间线位置（默认折叠摘要、可展开详情），且顶部保留快捷查看与定位入口', async () => {
    const confirmedSession: AgentSession = {
      id: 'sess-curry',
      designRecipeId: 'draft-curry',
      status: 'COMPLETED',
      phase: 'DESIGN',
      plan: {
        summary: '成犬维持期 · 易消化肠胃友好型日用主食方案',
        rationale: '围绕近一次呕吐与红胡子问题控制脂肪与粗纤维上限，并与上次食谱轮换。',
        constraints: [
          {
            key: 'fat',
            label: '脂肪（干物质基础）上限',
            min: null,
            max: 15,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
            source: 'SACN5',
            basis: 'Table 56-2',
            hard: true
          }
        ],
        nonNutrient: [
          {
            key: 'history_rotation',
            label: '食材轮换',
            value: '避开最近一次猪里脊与糙米',
            hard: true
          }
        ]
      },
      planConfirmedAt: '2026-12-09T04:09:51.125Z',
      selection: null,
      selectionConfirmedAt: null,
      stepCount: 64,
      promptTokens: 1000,
      completionTokens: 500,
      startedAt: '2026-12-09T04:07:59.268Z'
    }

    const messages: AgentMessage[] = [
      {
        id: 'm-1',
        seq: 1,
        role: 'USER',
        content: '给出营养管理方案。',
        createdAt: '2026-12-09T04:07:59.285Z'
      },
      {
        id: 'm-10',
        seq: 10,
        role: 'TOOL',
        toolName: 'propose_plan',
        content: '{"ok":true}',
        createdAt: '2026-12-09T04:08:36.556Z'
      },
      {
        id: 'm-11',
        seq: 11,
        role: 'ASSISTANT',
        content: '营养方案已提交：1 条数值约束、1 条非数值约束。',
        createdAt: '2026-12-09T04:08:36.573Z'
      },
      {
        id: 'm-12',
        seq: 12,
        role: 'USER',
        content: '已确认营养方案，开始配比。',
        createdAt: '2026-12-09T04:09:51.125Z'
      },
      {
        id: 'm-72',
        seq: 72,
        role: 'ASSISTANT',
        content: '配方设计已完成。',
        createdAt: '2026-12-09T04:16:23.268Z'
      }
    ]

    mockGetAgentSession.mockResolvedValue({
      session: confirmedSession,
      messages,
      designStage: 'SUPPLEMENT',
      runActive: false
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-curry',
        docked: true,
        designMode: 'ORDER'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    // 1. 顶部快捷查看栏在 docked=true 模式下依然可见
    const topPin = wrapper.find('[data-agent-confirmed-plan]')
    expect(topPin.exists()).toBe(true)
    expect(topPin.text()).toContain('已确认方案')

    // 2. 对话时间线原位置保留已确认的营养方案卡（默认折叠，不吞历史，也不再显示“确认方案”操作按钮）
    const planCard = wrapper.find('[data-agent-card="plan"]')
    expect(planCard.exists()).toBe(true)
    expect(planCard.text()).toContain('营养方案（已确认）')
    expect(planCard.text()).toContain('易消化肠胃友好型日用主食方案')
    expect(planCard.text()).toContain('脂肪（干物质基础）上限')
    expect(planCard.text()).not.toContain('确认方案，开始配比')
    expect(planCard.find('table.agent-plan__table').exists()).toBe(false)

    // 3. 点击时间线方案卡上的「展开详情」或顶部「定位到对话」，可直接在原位置展开完整约束表格与理由
    const locateBtn = wrapper.find('[data-testid="locate-confirmed-plan-btn"]')
    expect(locateBtn.exists()).toBe(true)
    await locateBtn.trigger('click')
    await flushPromises()

    expect(planCard.find('table.agent-plan__table').exists()).toBe(true)
    expect(planCard.text()).toContain('避开最近一次猪里脊与糙米')
    expect(planCard.text()).toContain('围绕近一次呕吐与红胡子问题')

    // 4. 用户点击确认留下的动作气泡也在时间线中正常展示
    expect(wrapper.text()).toContain('已确认营养方案，开始配比。')

    wrapper.unmount()
  })

  it('确认后的选材卡片同样保留在对话时间线原位置（默认折叠摘要，点击可展开明细）', async () => {
    const confirmedSelectSession: AgentSession = {
      id: 'sess-select',
      designRecipeId: 'draft-select',
      status: 'COMPLETED',
      phase: 'DESIGN',
      plan: null,
      planConfirmedAt: null,
      selection: {
        catalogMode: 'ROUTINE',
        summary: '常规成犬鸭肉首发组合',
        items: [
          {
            kind: 'FOOD',
            name: '鸭胸肉',
            category11: '高蛋白低脂肉类',
            reason: '主蛋白',
            dataStatus: 'AVAILABLE'
          },
          {
            kind: 'FOOD',
            name: '南瓜',
            category11: '根茎/瓜果蔬菜',
            reason: '温和碳水',
            dataStatus: 'AVAILABLE'
          }
        ]
      },
      selectionConfirmedAt: '2026-12-09T05:00:00.000Z',
      stepCount: 15,
      promptTokens: 300,
      completionTokens: 120,
      startedAt: '2026-12-09T04:55:00.000Z'
    }

    mockGetAgentSession.mockResolvedValue({
      session: confirmedSelectSession,
      messages: [
        {
          id: 'm-1',
          seq: 1,
          role: 'TOOL',
          toolName: 'propose_catalog_starter',
          content: '{"ok":true}',
          createdAt: '2026-12-09T04:56:00.000Z'
        },
        {
          id: 'm-2',
          seq: 2,
          role: 'USER',
          content: '已确认按首发食材开配（鸭胸肉、南瓜）。',
          createdAt: '2026-12-09T05:00:00.000Z'
        }
      ],
      catalogMode: 'ROUTINE',
      workingTargets: [],
      effectiveTaxonomyLinks: []
    })

    const wrapper = mount(RecipeAgentDrawer, {
      props: {
        modelValue: true,
        draftId: 'draft-select',
        docked: true,
        designMode: 'CATALOG'
      },
      global: { plugins: [ElementPlus] }
    })
    await flushPromises()

    const selectionCard = wrapper.find('[data-agent-card="selection"]')
    expect(selectionCard.exists()).toBe(true)
    expect(selectionCard.text()).toContain('已确认')
    expect(selectionCard.text()).toContain('鸭胸肉')
    expect(selectionCard.text()).toContain('南瓜')
    expect(
      selectionCard.find('[data-testid="confirm-catalog-starter-btn"]').exists()
    ).toBe(false)

    const toggleBtn = selectionCard.find(
      '[data-testid="toggle-confirmed-selection-btn"]'
    )
    expect(toggleBtn.exists()).toBe(true)
    await toggleBtn.trigger('click')
    await flushPromises()
    expect(selectionCard.text()).toContain('高蛋白低脂肉类')

    wrapper.unmount()
  })
})
