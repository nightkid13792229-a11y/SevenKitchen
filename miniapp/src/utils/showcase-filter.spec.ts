import { describe, expect, it } from 'vitest'
import {
  buildCardIngredientSegments,
  extractPickyMatchedFoods,
  findCoveringAvoidReason,
  isExactFoodSearchTerm,
  normalizePersistedShowcaseAvoid,
  pruneCoveredFoodNames,
  resolveQuickAvoidSearchCandidates,
  resolveSearchIntentPlan,
  type AvoidGroupOption,
} from './showcase-filter'

const MOCK_GROUPS: AvoidGroupOption[] = [
  {
    tagId: 'tag-meat',
    label: '肉类',
    rawLabel: '肉类',
    count: 17,
    disabled: true,
    species: [
      { tagId: 'tag-beef', label: '牛肉(含内脏)', rawLabel: '牛肉', count: 7 },
      { tagId: 'tag-duck', label: '鸭肉(含内脏)', rawLabel: '鸭肉', count: 6 },
    ],
    items: [
      { name: '牛霖', ingredientIds: ['ing-beef'], count: 4, tagIds: ['tag-meat', 'tag-beef'] },
      { name: '鸭胸', ingredientIds: ['ing-duck'], count: 3, tagIds: ['tag-meat', 'tag-duck'] },
    ],
  },
  {
    tagId: 'tag-organ',
    label: '内脏',
    rawLabel: '内脏',
    count: 14,
    disabled: false,
    species: [],
    items: [
      { name: '牛肝', ingredientIds: ['ing-beef-liver'], count: 6, tagIds: ['tag-organ', 'tag-beef', 'tag-meat'] },
      { name: '牛心', ingredientIds: ['ing-beef-heart'], count: 2, tagIds: ['tag-organ', 'tag-beef', 'tag-meat'] },
    ],
  },
  {
    tagId: 'tag-tuber',
    label: '薯类',
    rawLabel: '薯类',
    count: 11,
    disabled: false,
    species: [],
    items: [
      { name: '山药', ingredientIds: ['ing-yam'], count: 2, tagIds: ['tag-tuber'] },
      { name: '红薯', ingredientIds: ['ing-sweet-potato'], count: 7, tagIds: ['tag-tuber'] },
    ],
  },
  {
    tagId: 'tag-spice',
    label: '香料与调味',
    rawLabel: '调味',
    count: 17,
    disabled: true,
    species: [],
    items: [
      { name: '食用盐', ingredientIds: ['ing-salt'], count: 17, tagIds: ['tag-spice'] },
      { name: '丁香粉', ingredientIds: ['ing-clove'], count: 1, tagIds: ['tag-spice'] },
    ],
  },
]

describe('showcase-filter helpers', () => {
  it('normalizePersistedShowcaseAvoid 只保留去重后的避开标签与避开食材名', () => {
    expect(normalizePersistedShowcaseAvoid(null)).toEqual({
      avoidTagIds: [],
      excludedIngredientNames: [],
    })
    expect(
      normalizePersistedShowcaseAvoid({
        avoidTagIds: ['tag-beef', 'tag-beef', '  ', 123],
        excludedIngredientNames: ['山药', '牛肝', '山药'],
        proteinKeys: ['meat:鸭肉'], // 不持久化临时筛选
      }),
    ).toEqual({
      avoidTagIds: ['tag-beef'],
      excludedIngredientNames: ['山药', '牛肝'],
    })
  })

  it('extractPickyMatchedFoods 只精确提取备注中命中的具体食物，不命中食用盐', () => {
    const allFoods = ['胡萝卜', '山药', '食用盐', '西兰花', '牛肝']
    expect(
      extractPickyMatchedFoods('不太爱吃胡萝卜和青菜，也不喜欢山药黏黏的', allFoods),
    ).toEqual(['胡萝卜', '山药'])
    expect(extractPickyMatchedFoods('食用盐少放', allFoods)).toEqual([])
  })

  it('findCoveringAvoidReason 优先提示动物全源覆盖，其次提示大类整避覆盖', () => {
    const beefLiver = MOCK_GROUPS[1].items[0]
    expect(findCoveringAvoidReason(beefLiver, ['tag-beef'], MOCK_GROUPS)).toBe('「牛肉(含内脏)」')
    expect(findCoveringAvoidReason(beefLiver, ['tag-organ'], MOCK_GROUPS)).toBe('整类「内脏」')
    expect(findCoveringAvoidReason(beefLiver, ['tag-duck'], MOCK_GROUPS)).toBe('')
  })

  it('resolveQuickAvoidSearchCandidates 搜「山药」命中单品，过滤全店必含的食用盐', () => {
    const yamHits = resolveQuickAvoidSearchCandidates('山药', MOCK_GROUPS, 17)
    expect(yamHits.map((i) => i.name)).toEqual(['山药'])

    const saltHits = resolveQuickAvoidSearchCandidates('盐', MOCK_GROUPS, 17)
    expect(saltHits).toEqual([])
  })

  it('resolveSearchIntentPlan 根据输入返回 empty / single_food / multi_food / keyword_only 四种意图方案', () => {
    expect(resolveSearchIntentPlan('   ', MOCK_GROUPS, 17)).toEqual({
      mode: 'empty',
      trimmed: '',
    })

    const singlePlan = resolveSearchIntentPlan('山药', MOCK_GROUPS, 17)
    expect(singlePlan.mode).toBe('single_food')
    if (singlePlan.mode === 'single_food') {
      expect(singlePlan.food.name).toBe('山药')
    }

    const multiPlan = resolveSearchIntentPlan('牛', MOCK_GROUPS, 17)
    expect(multiPlan.mode).toBe('multi_food')
    if (multiPlan.mode === 'multi_food') {
      expect(multiPlan.includeOptions[0]).toMatchObject({
        query: '牛',
        food: null,
        isExactKeyword: true,
      })
      expect(multiPlan.avoidCandidates.map((c) => c.name)).toEqual([
        '牛肝',
        '牛霖',
        '牛心',
      ])
    }

    expect(resolveSearchIntentPlan('南瓜燕麦兔里脊', MOCK_GROUPS, 17)).toEqual({
      mode: 'keyword_only',
      trimmed: '南瓜燕麦兔里脊',
    })
  })

  it('isExactFoodSearchTerm 仅在精确命中具体食材名时返回 true', () => {
    expect(isExactFoodSearchTerm('山药', MOCK_GROUPS)).toBe(true)
    expect(isExactFoodSearchTerm('南瓜燕麦兔里脊', MOCK_GROUPS)).toBe(false)
    expect(isExactFoodSearchTerm('', MOCK_GROUPS)).toBe(false)
  })

  it('buildCardIngredientSegments 高亮前 6 命中原料，并把前 6 之外的命中原料放入 extraMatched', () => {
    const view = buildCardIngredientSegments(
      [{ name: '牛霖' }, { name: '糙米' }, { name: '南瓜' }],
      ['牛霖', '蓝莓'],
      '南瓜',
    )
    expect(view.topSegments).toEqual([
      { name: '牛霖', hit: true },
      { name: '糙米', hit: false },
      { name: '南瓜', hit: true },
    ])
    expect(view.extraMatched).toEqual(['蓝莓'])
  })

  it('pruneCoveredFoodNames 在勾选动物全源或大类后自动去重已被覆盖的单品，保留未覆盖项', () => {
    expect(
      pruneCoveredFoodNames(['牛肝', '牛心', '山药'], ['tag-beef'], MOCK_GROUPS),
    ).toEqual(['山药'])
    expect(
      pruneCoveredFoodNames(['牛肝', '山药'], ['tag-organ'], MOCK_GROUPS),
    ).toEqual(['山药'])
  })
})
