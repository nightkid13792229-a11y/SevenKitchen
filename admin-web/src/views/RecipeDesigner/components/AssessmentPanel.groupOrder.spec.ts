import { describe, expect, it } from 'vitest'
import { groupAssessmentEntriesForDisplay } from '@/utils/recipeDesigner/assessmentGroupOrder'
import type { GroupedAssessmentEntry } from '@/utils/recipeDesigner/assessmentTypes'
import assessmentSource from './AssessmentPanel.vue?raw'

function buildEntry(overrides: Partial<GroupedAssessmentEntry>): GroupedAssessmentEntry {
  return {
    nutrientKey: 'phosphorus',
    label: '磷',
    category: 'MINERAL',
    expressionBasis: 'PER_1000_KCAL_ME',
    unit: 'g',
    minValue: 1,
    maxValue: 4,
    currentValue: 2,
    status: 'COMPLIANT',
    details: [],
    detailCount: 1,
    ...overrides
  }
}

describe('营养评估分组排序 · 宏量营养始终置顶', () => {
  it('即使后端因蛋白/脂肪临床加严把宏量条目排在末尾，宏量营养子板块仍固定置顶且粗蛋白/粗脂肪居前', () => {
    const groups = groupAssessmentEntriesForDisplay([
      buildEntry({ nutrientKey: 'arginine', label: '精氨酸', category: 'AMINO_ACID' }),
      buildEntry({ nutrientKey: 'linoleicAcid', label: '亚油酸', category: 'FATTY_ACID' }),
      buildEntry({ nutrientKey: 'calcium', label: '钙', category: 'MINERAL' }),
      buildEntry({ nutrientKey: 'vitaminE', label: '维生素 E', category: 'VITAMIN' }),
      buildEntry({ nutrientKey: 'fiber', label: '膳食纤维', category: 'MACRO', minValue: null, maxValue: null, status: 'INFO' }),
      buildEntry({ nutrientKey: 'carbohydrate', label: '净碳水', category: 'MACRO', minValue: null, maxValue: null, status: 'INFO' }),
      buildEntry({ nutrientKey: 'crudeFat', label: '粗脂肪', category: 'MACRO', overriddenByPlan: true }),
      buildEntry({ nutrientKey: 'crudeProtein', label: '粗蛋白', category: 'MACRO', overriddenByPlan: true }),
      buildEntry({ nutrientKey: 'solubleFiber', label: '可溶性纤维', category: 'MACRO', minValue: null, maxValue: null, status: 'INFO' }),
      buildEntry({ nutrientKey: 'insolubleFiber', label: '不可溶性纤维', category: 'MACRO', minValue: null, maxValue: null, status: 'INFO' })
    ])

    expect(groups.map((g) => g.category)).toEqual([
      'MACRO',
      'AMINO_ACID',
      'FATTY_ACID',
      'MINERAL',
      'VITAMIN'
    ])
    expect(groups[0]?.entries.map((e) => e.nutrientKey)).toEqual([
      'crudeProtein',
      'crudeFat',
      'fiber',
      'carbohydrate',
      'solubleFiber',
      'insolubleFiber'
    ])
  })

  it('仅粗蛋白被加严时，宏量营养也不会掉到氨基酸下面', () => {
    const groups = groupAssessmentEntriesForDisplay([
      buildEntry({ nutrientKey: 'arginine', label: '精氨酸', category: 'AMINO_ACID' }),
      buildEntry({ nutrientKey: 'crudeFat', label: '粗脂肪', category: 'MACRO' }),
      buildEntry({ nutrientKey: 'calcium', label: '钙', category: 'MINERAL' }),
      buildEntry({ nutrientKey: 'crudeProtein', label: '粗蛋白', category: 'MACRO', overriddenByPlan: true })
    ])

    expect(groups.map((g) => g.category)).toEqual(['MACRO', 'AMINO_ACID', 'MINERAL'])
    expect(groups[0]?.entries.map((e) => e.nutrientKey)).toEqual(['crudeProtein', 'crudeFat'])
  })

  it('存在未列举的扩展分类时仍保留在标准五组之后', () => {
    const groups = groupAssessmentEntriesForDisplay([
      buildEntry({ nutrientKey: 'customRatio', label: '自定义比例', category: 'RATIO' }),
      buildEntry({ nutrientKey: 'vitaminA', label: '维生素 A', category: 'VITAMIN' }),
      buildEntry({ nutrientKey: 'crudeProtein', label: '粗蛋白', category: 'MACRO' })
    ])

    expect(groups.map((g) => g.category)).toEqual(['MACRO', 'VITAMIN', 'RATIO'])
  })

  it('AssessmentPanel.vue 接入统一分组排序 helper', () => {
    expect(assessmentSource).toContain("from '@/utils/recipeDesigner/assessmentGroupOrder'")
    expect(assessmentSource).toContain('groupAssessmentEntriesForDisplay(visibleGroupedEntries.value)')
  })
})
