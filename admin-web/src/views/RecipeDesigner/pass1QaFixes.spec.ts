// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { resizeAdjacentSlots, createDefaultTierLayout } from '@/utils/recipeDesigner/editorLayout'

const mockSolveDraftSupplements = vi.fn()
const mockUpdateDraftPresentation = vi.fn()
const mockGetDraft = vi.fn()
const mockListIngredientOptions = vi.fn()

vi.mock('@/api/recipeDesigner', () => ({
  recipeDesignerApi: {
    solveDraftSupplements: (...args: unknown[]) => mockSolveDraftSupplements(...args),
    updateDraftPresentation: (...args: unknown[]) => mockUpdateDraftPresentation(...args),
    getDraft: (...args: unknown[]) => mockGetDraft(...args),
    listIngredientOptions: (...args: unknown[]) => mockListIngredientOptions(...args),
  },
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

import SupplementSolverDialog from './components/SupplementSolverDialog.vue'
import PresentationPanel from './components/PresentationPanel.vue'
import IngredientLibrary from './components/IngredientLibrary.vue'

describe('RecipeDesigner Pass 1 QA Fixes (Frontend)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('I2: items-assessment splitter resizes smoothly both left and right without freezing', () => {
    const start = { ...createDefaultTierLayout('wide').widths, assessment: 360 }
    // 往右拖 40px → 评估栏缩窄至 320px
    const narrower = resizeAdjacentSlots('items', 'assessment', start, 40, 500)
    expect(narrower.assessment).toBe(320)
    // 往左拖 100px → 评估栏扩宽至 460px（配方明细 500 - 100 = 400 >= 320）
    const wider = resizeAdjacentSlots('items', 'assessment', start, -100, 500)
    expect(wider.assessment).toBe(460)
  })

  it('C1: SupplementSolverDialog reads real backend SolverRecommendationAction fields and filters keep rows', async () => {
    mockSolveDraftSupplements.mockResolvedValue({
      draftId: 'd-1',
      contentRevision: 3,
      feasible: true,
      overallStatusBefore: 'NON_COMPLIANT',
      overallStatusAfter: 'COMPLIANT',
      actions: [
        {
          op: 'add',
          ingredientId: 'ing-ca',
          nutritionFoodId: 'nf-ca',
          name: '碳酸钙粉',
          ingredientType: 'SUPPLEMENT',
          previousWeightG: 0,
          targetWeightG: 4.5,
          amountUnit: 'g',
          supplementTargets: ['minerals.calciumMg'],
          reason: '补足钙磷比',
        },
        {
          op: 'keep',
          itemId: 'item-ve',
          ingredientId: 'ing-ve',
          name: '维生素E',
          ingredientType: 'SUPPLEMENT',
          previousWeightG: 1,
          targetWeightG: 1,
          amountUnit: '粒',
          supplementTargets: ['vitamins.vitaminEIu'],
          reason: '维持现状',
        },
      ],
      unsolvableGaps: [
        {
          key: 'crudeFat',
          label: '粗脂肪',
          status: 'DEFICIENT',
          value: 4,
          min: 5.5,
          max: null,
          unit: '% DM',
          reason: '需增加天然油脂',
        },
      ],
      notes: [],
    })

    const wrapper = mount(SupplementSolverDialog, {
      props: { modelValue: false, draftId: 'd-1' },
      global: {
        stubs: {
          'el-dialog': {
            template: '<div><slot /><slot name="footer" /></div>',
          },
          'el-checkbox': { template: '<input type="checkbox" />' },
          'el-button': {
            emits: ['click'],
            template: '<button @click="$emit(\'click\')"><slot /></button>',
          },
          'el-tag': { template: '<span><slot /></span>' },
          'el-alert': { template: '<div><slot /></div>' },
          'el-empty': { template: '<div />' },
          'el-table': {
            props: ['data'],
            template: '<div class="stub-table" :data-rows="JSON.stringify(data)"><slot /></div>',
          },
          'el-table-column': { template: '<div />' },
        },
      },
    })

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const table = wrapper.find('.stub-table')
    expect(table.exists()).toBe(true)
    const rows = JSON.parse(table.attributes('data-rows') || '[]')
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('碳酸钙粉')
    expect(rows[0].op).toBe('add')
    expect(rows[0].targetWeightG).toBe(4.5)
    expect(wrapper.text()).toContain('另有 1 项补剂保持原用量不变')
    expect(wrapper.text()).toContain('粗脂肪')

    const applyBtn = wrapper.findAll('button').find((b) => b.text().includes('一键应用'))
    expect(applyBtn).toBeTruthy()
    await applyBtn!.trigger('click')
    const emitted = wrapper.emitted('apply')
    expect(emitted?.[0]?.[0]).toHaveLength(1)
  })

  it('C2: IngredientLibrary uses stockUnit (g) instead of purchaseUnit (袋) when rendering stock badge', async () => {
    mockListIngredientOptions.mockResolvedValue({
      data: [
        {
          id: 'ing-1',
          name: '鸡胸肉',
          type: 'FOOD',
          procurementEnabled: true,
          inventoryTracked: true,
          hasCost: true,
          currentStock: 500,
          stockUnit: 'g',
          purchaseUnit: '袋',
          nutritionProfiles: [
            {
              mappingId: 'm-1',
              nutritionFoodId: 'nf-1',
              name: '鸡胸肉（生）',
              isPrimary: true,
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 30,
      hasMore: false,
      foodCategories: ['禽肉'],
      supplementCategories: [],
    })

    const wrapper = mount(IngredientLibrary, {
      props: { scenario: 'ADULT_MER_110', allergenKeywords: ['鸡胸'] },
      global: {
        stubs: {
          'el-input': { template: '<input />' },
          'el-tabs': { template: '<div><slot /></div>' },
          'el-tab-pane': { template: '<div><slot /></div>' },
          'el-select': { template: '<select><slot /></select>' },
          'el-option': { template: '<option />' },
          'el-checkbox': { template: '<input type="checkbox" />' },
          'el-tag': { template: '<span class="tag"><slot /></span>' },
          'el-button': { template: '<button><slot /></button>' },
          'el-icon': { template: '<i />' },
          'el-empty': { template: '<div />' },
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('库存 500g')
    expect(wrapper.text()).not.toContain('500袋')
    expect(wrapper.text()).toContain('过敏红线')
  })

  it('C3: PresentationPanel does NOT enter infinite 800ms retry loop when save fails (409/400)', async () => {
    vi.useFakeTimers()
    mockGetDraft.mockResolvedValue({
      id: 'draft-1',
      contentRevision: 2,
      coverImageUrl: null,
      description: null,
      sellingPoint: null,
      designRationale: '旧设计思路',
    })
    mockUpdateDraftPresentation.mockRejectedValue(new Error('409 Conflict'))

    const wrapper = mount(PresentationPanel, {
      props: { draftId: 'draft-1', designMode: 'ORDER', contentRevision: 2 },
      global: {
        stubs: {
          'el-alert': { template: '<div />' },
          'el-button': { template: '<button />' },
          'el-input': {
            props: ['modelValue'],
            emits: ['update:modelValue', 'blur'],
            template: '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
          },
          'el-dialog': { template: '<div />' },
          AICoverField: { template: '<div />' },
        },
      },
    })
    await flushPromises()

    const textarea = wrapper.find('textarea')
    await textarea.setValue('新的设计思路改动')
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(mockUpdateDraftPresentation).toHaveBeenCalledTimes(1)

    // 再推进 5 秒，失败后绝不能死循环重试
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(mockUpdateDraftPresentation).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
