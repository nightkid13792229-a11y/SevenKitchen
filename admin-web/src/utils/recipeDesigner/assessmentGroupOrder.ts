import type { GroupedAssessmentEntry } from './assessmentTypes'

/**
 * 营养评估面板的固定分组顺序：宏量营养始终置顶。
 *
 * 背景：当食谱启用临床加严或调整目标覆盖粗蛋白/粗脂肪时，后端会把被覆盖的
 * target 追加到评估列表末尾。若按 Map 插入顺序渲染，宏量营养分组会掉到
 * 氨基酸之后甚至维生素之后的最底部，组内粗蛋白/粗脂肪也会沉到纤维与碳水下方。
 */
export const ASSESSMENT_CATEGORY_ORDER = [
  'MACRO',
  'AMINO_ACID',
  'FATTY_ACID',
  'MINERAL',
  'VITAMIN'
] as const

export const ASSESSMENT_MACRO_ROW_ORDER = [
  'crudeProtein',
  'crudeFat',
  'fiber',
  'carbohydrate',
  'solubleFiber',
  'insolubleFiber'
] as const

export interface OrderedAssessmentCategoryGroup {
  category: string
  entries: GroupedAssessmentEntry[]
}

export function groupAssessmentEntriesForDisplay(
  entries: readonly GroupedAssessmentEntry[]
): OrderedAssessmentCategoryGroup[] {
  const byCategory = new Map<string, GroupedAssessmentEntry[]>()
  for (const entry of entries) {
    const category = entry.category || 'MACRO'
    const list = byCategory.get(category) ?? []
    list.push(entry)
    byCategory.set(category, list)
  }

  const orderedCategories = [
    ...ASSESSMENT_CATEGORY_ORDER.filter((category) => byCategory.has(category)),
    ...[...byCategory.keys()].filter(
      (category) => !(ASSESSMENT_CATEGORY_ORDER as readonly string[]).includes(category)
    )
  ]

  return orderedCategories.map((category) => {
    const rawEntries = byCategory.get(category) ?? []
    const orderedEntries =
      category === 'MACRO'
        ? [...rawEntries].sort((a, b) => {
            const idxA = (ASSESSMENT_MACRO_ROW_ORDER as readonly string[]).indexOf(a.nutrientKey)
            const idxB = (ASSESSMENT_MACRO_ROW_ORDER as readonly string[]).indexOf(b.nutrientKey)
            const rankA = idxA === -1 ? ASSESSMENT_MACRO_ROW_ORDER.length : idxA
            const rankB = idxB === -1 ? ASSESSMENT_MACRO_ROW_ORDER.length : idxB
            return rankA - rankB
          })
        : rawEntries
    return { category, entries: orderedEntries }
  })
}
