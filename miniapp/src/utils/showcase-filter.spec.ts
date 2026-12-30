import { describe, expect, it } from 'vitest'
import {
  applyShowcaseSearchAvoidFood,
  applyShowcaseSearchAvoidTag,
  applyShowcaseSearchIncludeFood,
  applyShowcaseSearchIncludeTag,
  buildCardIngredientSegments,
  extractPickyMatchedFoods,
  findCoveringAvoidReason,
  isExactFoodSearchTerm,
  normalizePersistedShowcaseAvoid,
  pruneCoveredFoodNames,
  reconcileShowcaseIncludesWithShelfFilters,
  resolveEffectiveDogExcludeNames,
  resolveQuickAvoidSearchCandidates,
  resolveSearchIntentPlan,
  type AvoidGroupOption,
  type ProteinFilterOption,
  type ShowcaseSearchFilterSnapshot,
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
    tagId: 'tag-seafood',
    label: '水产鱼贝',
    rawLabel: '水产',
    count: 9,
    disabled: false,
    species: [
      { tagId: 'tag-fish', label: '全部鱼类', rawLabel: '鱼', count: 7 },
      { tagId: 'tag-shellfish', label: '全部贝类', rawLabel: '贝甲', count: 3 },
    ],
    items: [
      { name: '三文鱼', ingredientIds: ['ing-salmon'], count: 5, tagIds: ['tag-seafood', 'tag-fish'] },
      { name: '多春鱼', ingredientIds: ['ing-capelin'], count: 2, tagIds: ['tag-seafood', 'tag-fish'] },
      { name: '生蚝', ingredientIds: ['ing-oyster'], count: 3, tagIds: ['tag-seafood', 'tag-shellfish'] },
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

  it('resolveSearchIntentPlan 覆盖 empty / exact_food / exact_tag / ambiguous / keyword_only 且简称不强行改写原词', () => {
    const proteinOptions: ProteinFilterOption[] = [
      { value: 'meat:牛肉', label: '牛肉', group: 'meat', count: 5 },
      { value: 'meat:鸭肉', label: '鸭肉', group: 'meat', count: 4 },
      { value: 'seafood:三文鱼', label: '三文鱼', group: 'seafood', count: 3 },
    ]

    expect(resolveSearchIntentPlan('   ', MOCK_GROUPS, 17, 4, proteinOptions)).toEqual({
      mode: 'empty',
      trimmed: '',
    })

    // 精确食材名 → exact_food
    const exactFood = resolveSearchIntentPlan('山药', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(exactFood.mode).toBe('exact_food')
    if (exactFood.mode === 'exact_food') {
      expect(exactFood.food.name).toBe('山药')
    }

    // 精确物种名「牛肉」→ exact_tag 且绑定 proteinKey=meat:牛肉
    const exactSpecies = resolveSearchIntentPlan('牛肉', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(exactSpecies.mode).toBe('exact_tag')
    if (exactSpecies.mode === 'exact_tag') {
      expect(exactSpecies.tag.tagId).toBe('tag-beef')
      expect(exactSpecies.tag.proteinKey).toBe('meat:牛肉')
      expect(exactSpecies.tag.avoidDisabled).toBe(false)
    }

    // 精确大类名「内脏」→ exact_tag 可整避；「肉类」→ exact_tag 且 avoidDisabled=true
    const exactOrgan = resolveSearchIntentPlan('内脏', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(exactOrgan.mode).toBe('exact_tag')
    if (exactOrgan.mode === 'exact_tag') {
      expect(exactOrgan.tag.tagId).toBe('tag-organ')
      expect(exactOrgan.tag.avoidDisabled).toBe(false)
    }
    const exactMeat = resolveSearchIntentPlan('肉类', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(exactMeat.mode).toBe('exact_tag')
    if (exactMeat.mode === 'exact_tag') {
      expect(exactMeat.tag.avoidDisabled).toBe(true)
    }

    // 简称仅命中 1 个单品（「山」→「山药」）必须走 ambiguous，保留原词搜索入口不强行改写
    const partialSingle = resolveSearchIntentPlan('山', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(partialSingle.mode).toBe('ambiguous')
    if (partialSingle.mode === 'ambiguous') {
      expect(partialSingle.includeOptions[0]).toEqual({
        kind: 'keyword',
        key: 'kw:山',
        label: '搜「山」相关食谱',
        query: '山',
      })
      expect(partialSingle.includeOptions.some((o) => o.kind === 'food' && o.food.name === '山药')).toBe(true)
      expect(partialSingle.avoidOptions.some((o) => o.kind === 'food' && o.food.name === '山药')).toBe(true)
    }

    // 泛词「牛」命中物种「牛肉」及多个具体部位
    const multiPlan = resolveSearchIntentPlan('牛', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(multiPlan.mode).toBe('ambiguous')
    if (multiPlan.mode === 'ambiguous') {
      expect(multiPlan.includeOptions[0].kind).toBe('keyword')
      expect(multiPlan.includeOptions.some((o) => o.kind === 'tag' && o.tag.tagId === 'tag-beef')).toBe(true)
      expect(multiPlan.avoidOptions.some((o) => o.kind === 'tag' && o.tag.tagId === 'tag-beef')).toBe(true)
      expect(multiPlan.avoidOptions.filter((o) => o.kind === 'food').map((o) => o.food.name)).toEqual([
        '牛肝',
        '牛霖',
        '牛心',
      ])
    }

    expect(resolveSearchIntentPlan('南瓜燕麦兔里脊', MOCK_GROUPS, 17, 4, proteinOptions)).toEqual({
      mode: 'keyword_only',
      trimmed: '南瓜燕麦兔里脊',
    })
    // avoidGroups 未加载时安全降级为 keyword_only
    expect(resolveSearchIntentPlan('山药', [], 0, 4, [])).toEqual({
      mode: 'keyword_only',
      trimmed: '山药',
    })
  })

  it('状态机回归：包含食材移出狗狗过敏避开时同步清理 draftAvoidSources/draftDogId，且大类覆盖时阻断矛盾写入', () => {
    const baseCtx = {
      avoidGroups: MOCK_GROUPS,
      proteinOptions: [
        { value: 'meat:牛肉', label: '牛肉', group: 'meat' as const, count: 5 },
        { value: 'seafood:山药', label: '山药', group: 'seafood' as const, count: 2 },
      ],
      ingredientNameToIds: {
        山药: ['ing-yam'],
        牛肝: ['ing-beef-liver'],
        牛霖: ['ing-beef'],
      },
      ingredientIdToName: {
        'ing-yam': '山药',
        'ing-beef-liver': '牛肝',
        'ing-beef': '牛霖',
      },
    }

    const yamFood = MOCK_GROUPS[2].items[0]
    const beefLiver = MOCK_GROUPS[1].items[0]

    // 1) 狗狗过敏单品避开「山药」后点击「包含山药」：移出 excludedIngredients 并同步清空 draftAvoidSources/draftDogId/pendingAvoidAllergenLabel
    const s1: ShowcaseSearchFilterSnapshot = {
      proteinKeys: [],
      includeIngredientNames: [],
      includeTagIds: [],
      searchQuery: '',
      avoidTagIds: [],
      excludedIngredients: ['ing-yam'],
      draftDogIds: ['dog-1'],
      draftAvoidSources: { 'food:山药': ['dog-1'] },
      pendingAvoidAllergenLabel: '山药',
    }
    const r1 = applyShowcaseSearchIncludeFood(s1, yamFood, {
      ...baseCtx,
      proteinOptions: [{ value: 'meat:牛肉', label: '牛肉', group: 'meat', count: 5 }],
    })
    expect(r1.changed).toBe(true)
    expect(r1.avoidChanged).toBe(true)
    expect(r1.nextState.excludedIngredients).toEqual([])
    expect(r1.nextState.draftAvoidSources).toEqual({})
    expect(r1.nextState.draftDogIds).toEqual([])
    expect(r1.nextState.pendingAvoidAllergenLabel).toBe('')
    expect(r1.nextState.includeIngredientNames).toEqual(['山药'])

    // 2) 多过敏原狗狗只移出山药时，resolveEffectiveDogExcludeNames 过滤掉山药保留其余过敏原
    expect(resolveEffectiveDogExcludeNames(['山药', '牛肉'], ['山药'])).toEqual(['牛肉'])

    // 3) 牛肝同时在单品避开和大类避开(tag-beef)中：单品移出后仍独立检出大类覆盖并阻断写入矛盾 includeIngredientNames
    const s2: ShowcaseSearchFilterSnapshot = {
      proteinKeys: [],
      includeIngredientNames: [],
      includeTagIds: [],
      searchQuery: '',
      avoidTagIds: ['tag-beef'],
      excludedIngredients: ['ing-beef-liver'],
      draftDogIds: [],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '',
    }
    const r2 = applyShowcaseSearchIncludeFood(s2, beefLiver, baseCtx)
    expect(r2.nextState.includeIngredientNames).toEqual([])
    expect(r2.toast).toContain('牛肉(含内脏)')

    // 4) 与已选 proteinKeys 同名去重，不出现双标签
    const s3: ShowcaseSearchFilterSnapshot = {
      proteinKeys: ['seafood:山药'],
      includeIngredientNames: [],
      includeTagIds: [],
      searchQuery: '',
      avoidTagIds: [],
      excludedIngredients: [],
      draftDogIds: [],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '',
    }
    const r3 = applyShowcaseSearchIncludeFood(s3, yamFood, baseCtx)
    expect(r3.nextState.includeIngredientNames).toEqual([])
    expect(r3.toast).toContain('已包含')
  })

  it('状态机回归：搜索避开食材/大类保留无关搜索、清理冲突条件、清外部过敏标签并拦截空 ID', () => {
    const ctx = {
      avoidGroups: MOCK_GROUPS,
      proteinOptions: [
        { value: 'meat:牛肉', label: '牛肉', group: 'meat' as const, count: 5 },
      ],
      ingredientNameToIds: {
        山药: ['ing-yam'],
        红薯: ['ing-sweet-potato'],
        牛肝: ['ing-beef-liver'],
      },
      ingredientIdToName: {
        'ing-yam': '山药',
        'ing-sweet-potato': '红薯',
        'ing-beef-liver': '牛肝',
      },
    }
    const yamFood = MOCK_GROUPS[2].items[0]

    // 1) 已有无关搜索「南瓜燕麦」和精确包含「红薯」时避开「山药」：完好保留无关条件，清掉 pendingAvoidAllergenLabel
    const s1: ShowcaseSearchFilterSnapshot = {
      proteinKeys: ['meat:牛肉'],
      includeIngredientNames: ['红薯', '山药'],
      includeTagIds: [],
      searchQuery: '南瓜燕麦',
      avoidTagIds: [],
      excludedIngredients: [],
      draftDogIds: [],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '旧过敏汇总',
    }
    const r1 = applyShowcaseSearchAvoidFood(s1, yamFood, ctx)
    expect(r1.avoidChanged).toBe(true)
    expect(r1.nextState.excludedIngredients).toEqual(['ing-yam'])
    expect(r1.nextState.includeIngredientNames).toEqual(['红薯'])
    expect(r1.nextState.searchQuery).toBe('南瓜燕麦')
    expect(r1.nextState.pendingAvoidAllergenLabel).toBe('')

    // 2) 空 IDs 时不报假成功
    const rEmpty = applyShowcaseSearchAvoidFood(
      s1,
      { name: '未知食材', ingredientIds: [], count: 1, tagIds: [] },
      ctx,
    )
    expect(rEmpty.changed).toBe(false)
    expect(rEmpty.avoidChanged).toBe(false)
    expect(rEmpty.toast).toContain('暂无法直接避开')

    // 3) 物种/大类包含与避开：包含「牛肉」复用 proteinKeys、包含「内脏」写 includeTagIds；避开「牛肉(含内脏)」清理 meat:牛肉、去重牛肝单品、保留无关搜索
    const beefTag = {
      kind: 'species' as const,
      tagId: 'tag-beef',
      rawLabel: '牛肉',
      matchAliases: ['牛肉', '牛肉(含内脏)'],
      avoidLabel: '牛肉(含内脏)',
      groupTagId: 'tag-meat',
      avoidDisabled: false,
      proteinKey: 'meat:牛肉',
      count: 7,
    }
    const organTag = {
      kind: 'group' as const,
      tagId: 'tag-organ',
      rawLabel: '内脏',
      matchAliases: ['内脏'],
      avoidLabel: '整类「内脏」',
      groupTagId: 'tag-organ',
      avoidDisabled: false,
      proteinKey: null,
      count: 14,
    }
    const rIncOrgan = applyShowcaseSearchIncludeTag(s1, organTag, ctx)
    expect(rIncOrgan.nextState.includeTagIds).toEqual(['tag-organ'])

    const sAvoidBeef: ShowcaseSearchFilterSnapshot = {
      proteinKeys: ['meat:牛肉'],
      includeIngredientNames: ['牛肝', '红薯'],
      includeTagIds: [],
      searchQuery: '南瓜燕麦',
      avoidTagIds: [],
      excludedIngredients: ['ing-beef-liver'],
      draftDogIds: [],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '旧过敏汇总',
    }
    const rAvoidBeef = applyShowcaseSearchAvoidTag(sAvoidBeef, beefTag, ctx)
    expect(rAvoidBeef.nextState.avoidTagIds).toEqual(['tag-beef'])
    expect(rAvoidBeef.nextState.proteinKeys).toEqual([])
    expect(rAvoidBeef.nextState.includeIngredientNames).toEqual(['红薯'])
    expect(rAvoidBeef.nextState.excludedIngredients).toEqual([])
    expect(rAvoidBeef.nextState.searchQuery).toBe('南瓜燕麦')
    expect(rAvoidBeef.nextState.pendingAvoidAllergenLabel).toBe('')

    // 再次点「包含牛肉」自动移出避开并复用 proteinKeys
    const rReIncludeBeef = applyShowcaseSearchIncludeTag(rAvoidBeef.nextState, beefTag, ctx)
    expect(rReIncludeBeef.nextState.avoidTagIds).toEqual([])
    expect(rReIncludeBeef.nextState.proteinKeys).toEqual(['meat:牛肉'])
    expect(rReIncludeBeef.avoidChanged).toBe(true)
  })

  it('isExactFoodSearchTerm 仅在精确命中具体食材名时返回 true', () => {
    expect(isExactFoodSearchTerm('山药', MOCK_GROUPS)).toBe(true)
    expect(isExactFoodSearchTerm('南瓜燕麦兔里脊', MOCK_GROUPS)).toBe(false)
    expect(isExactFoodSearchTerm('', MOCK_GROUPS)).toBe(false)
  })

  it('独立复核回归：真实水产/调味字典、多过敏原包含物种大类、去重清理 draftAvoidSources 与抽屉反向对账', () => {
    const proteinOptions: ProteinFilterOption[] = [
      { value: 'meat:牛肉', label: '牛肉', group: 'meat', count: 5 },
      { value: 'seafood:三文鱼', label: '三文鱼', group: 'seafood', count: 5 },
      { value: 'seafood:shellfish', label: '贝甲', group: 'seafood', count: 3 },
    ]
    const ctx = {
      avoidGroups: MOCK_GROUPS,
      proteinOptions,
      ingredientNameToIds: {
        牛肝: ['ing-beef-liver'],
        牛霖: ['ing-beef'],
        三文鱼: ['ing-salmon'],
        多春鱼: ['ing-capelin'],
        生蚝: ['ing-oyster'],
      },
      ingredientIdToName: {
        'ing-beef-liver': '牛肝',
        'ing-beef': '牛霖',
        'ing-salmon': '三文鱼',
        'ing-capelin': '多春鱼',
        'ing-oyster': '生蚝',
      },
    }

    // 1) 输入单字「鱼」：即使物种 rawLabel==='鱼'，因同时命中三文鱼/多春鱼，必须保持 ambiguous 展示单品与物种
    const fishPlan = resolveSearchIntentPlan('鱼', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(fishPlan.mode).toBe('ambiguous')
    if (fishPlan.mode === 'ambiguous') {
      expect(fishPlan.includeOptions.some((o) => o.kind === 'keyword' && o.query === '鱼')).toBe(true)
      expect(fishPlan.includeOptions.some((o) => o.kind === 'tag' && o.tag.tagId === 'tag-fish')).toBe(true)
      expect(fishPlan.includeOptions.some((o) => o.kind === 'food' && o.food.name === '三文鱼')).toBe(true)
    }

    // 2) 输入「水产」与「调味」（group.rawLabel）均命中 exact_tag
    const seafoodPlan = resolveSearchIntentPlan('水产', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(seafoodPlan.mode).toBe('exact_tag')
    if (seafoodPlan.mode === 'exact_tag') {
      expect(seafoodPlan.tag.tagId).toBe('tag-seafood')
    }
    const spicePlan = resolveSearchIntentPlan('调味', MOCK_GROUPS, 17, 4, proteinOptions)
    expect(spicePlan.mode).toBe('exact_tag')
    if (spicePlan.mode === 'exact_tag') {
      expect(spicePlan.tag.tagId).toBe('tag-spice')
      expect(spicePlan.tag.avoidDisabled).toBe(true)
    }

    // 3) 多过敏原狗狗：点「包含牛肉」(proteinKeys) / 「包含整类内脏」(includeTagIds) / 「包含三文鱼」(seafood:三文鱼) 均能从 excludeIngredientNames 豁免
    expect(
      resolveEffectiveDogExcludeNames(['牛霖', '牛肝', '鸭胸', '三文鱼'], {
        includeIngredientNames: [],
        includeTagIds: ['tag-organ'],
        proteinKeys: ['meat:牛肉', 'seafood:三文鱼'],
        avoidGroups: MOCK_GROUPS,
        proteinOptions,
      }),
    ).toEqual(['鸭胸'])

    // 4) 狗狗仅单品牛肝过敏 -> 避开牛肉(含内脏)去重牛肝时，同步清理 draftAvoidSources['food:牛肝'] 与 draftDogIds
    const sDogLiver: ShowcaseSearchFilterSnapshot = {
      proteinKeys: [],
      includeIngredientNames: [],
      includeTagIds: [],
      searchQuery: '',
      avoidTagIds: [],
      excludedIngredients: ['ing-beef-liver'],
      draftDogIds: ['dog-1'],
      draftAvoidSources: { 'food:牛肝': ['dog-1'] },
      pendingAvoidAllergenLabel: '',
    }
    const beefTag = {
      kind: 'species' as const,
      tagId: 'tag-beef',
      rawLabel: '牛肉',
      matchAliases: ['牛肉', '牛肉(含内脏)'],
      avoidLabel: '牛肉(含内脏)',
      groupTagId: 'tag-meat',
      avoidDisabled: false,
      proteinKey: 'meat:牛肉',
      count: 7,
    }
    const rAvoidBeef = applyShowcaseSearchAvoidTag(sDogLiver, beefTag, ctx)
    expect(rAvoidBeef.nextState.excludedIngredients).toEqual([])
    expect(rAvoidBeef.nextState.draftAvoidSources).toEqual({})
    expect(rAvoidBeef.nextState.draftDogIds).toEqual([])

    // 5) 避开「水产鱼贝」同步清理 seafood:三文鱼、seafood:shellfish 以及子标签 includeTagIds:['tag-fish']
    const sSeafood: ShowcaseSearchFilterSnapshot = {
      proteinKeys: ['meat:牛肉', 'seafood:三文鱼', 'seafood:shellfish'],
      includeIngredientNames: ['三文鱼', '生蚝'],
      includeTagIds: ['tag-fish', 'tag-organ'],
      searchQuery: '南瓜',
      avoidTagIds: [],
      excludedIngredients: [],
      draftDogIds: [],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '',
    }
    if (seafoodPlan.mode === 'exact_tag') {
      const rAvoidSeafood = applyShowcaseSearchAvoidTag(sSeafood, seafoodPlan.tag, ctx)
      expect(rAvoidSeafood.nextState.proteinKeys).toEqual(['meat:牛肉'])
      expect(rAvoidSeafood.nextState.includeIngredientNames).toEqual([])
      expect(rAvoidSeafood.nextState.includeTagIds).toEqual(['tag-organ'])
      expect(rAvoidSeafood.nextState.searchQuery).toBe('南瓜')
    }

    // 6) 抽屉确认后反向清理：同时在肉类/水产勾了三文鱼或在避开抽屉勾了牛肝/水产，自动清理重复或冲突的搜索精确包含项
    const reconciled = reconcileShowcaseIncludesWithShelfFilters(
      {
        proteinKeys: ['seafood:三文鱼'],
        includeIngredientNames: ['三文鱼', '牛肝', '山药'],
        includeTagIds: ['tag-fish', 'tag-tuber'],
        avoidTagIds: ['tag-seafood'],
        excludedIngredients: ['ing-beef-liver'],
      },
      ctx,
    )
    expect(reconciled.changed).toBe(true)
    expect(reconciled.includeIngredientNames).toEqual(['山药'])
    expect(reconciled.includeTagIds).toEqual(['tag-tuber'])

    // 7) 纯补剂过敏狗狗（draftDogIds 非空但 draftAvoidSources 为空）执行任意避开或包含手动避开项时，不得误清 draftDogIds
    const sSuppOnlyDog: ShowcaseSearchFilterSnapshot = {
      proteinKeys: [],
      includeIngredientNames: [],
      includeTagIds: [],
      searchQuery: '水产',
      avoidTagIds: [],
      excludedIngredients: ['ing-salmon'],
      draftDogIds: ['dog-supp-only'],
      draftAvoidSources: {},
      pendingAvoidAllergenLabel: '',
    }
    const rKeepDogAfterInclude = applyShowcaseSearchIncludeFood(
      sSuppOnlyDog,
      MOCK_GROUPS[3].items[0],
      { ...ctx, proteinOptions: [{ value: 'meat:牛肉', label: '牛肉', group: 'meat', count: 5 }] },
    )
    expect(rKeepDogAfterInclude.nextState.draftDogIds).toEqual(['dog-supp-only'])

    if (seafoodPlan.mode === 'exact_tag') {
      const rIncSeafood = applyShowcaseSearchIncludeTag(sSuppOnlyDog, seafoodPlan.tag, ctx)
      expect(rIncSeafood.nextState.draftDogIds).toEqual(['dog-supp-only'])
      // 按 matchAliases 清掉旧的「搜：水产」
      expect(rIncSeafood.nextState.searchQuery).toBe('')

      const rKeepDogAfterAvoidTag = applyShowcaseSearchAvoidTag(sSuppOnlyDog, seafoodPlan.tag, ctx)
      expect(rKeepDogAfterAvoidTag.nextState.draftDogIds).toEqual(['dog-supp-only'])
    }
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
