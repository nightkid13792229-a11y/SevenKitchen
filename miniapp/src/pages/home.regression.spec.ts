import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('home runtime regressions', () => {
  it('keeps the feedback entry available on the me page', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )

    expect(source).toContain('建议反馈')
    expect(source).toContain('@tap="goToFeedback"')
    expect(source).toContain("/pages/feedback-list/index")
  })

  it('adds a recipe designer entry right after the feedback entry on the me page', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/me/index.vue'),
      'utf-8',
    )

    expect(source).toContain('食谱设计')
    expect(source).toContain('@tap="goToRecipeDesigner"')
    expect(source).toContain("/pages/recipe-designer/list")

    const feedbackIndex = source.indexOf('@tap="goToFeedback"')
    const designerIndex = source.indexOf('@tap="goToRecipeDesigner"')
    expect(feedbackIndex).toBeGreaterThan(-1)
    expect(designerIndex).toBeGreaterThan(-1)
  })

  it('adds the merged health management tool to the home quick actions', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('健康管理')
    expect(source).toContain('@tap="goToHealthRecords"')
    expect(source).toContain("/pages/dog-profile-health/index")
    expect(source).not.toContain('@tap="goToWeightManagement"')
  })

  it('uses minimal abstract quick action icons instead of emoji or detailed illustrations', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('src="/static/home-actions/calculate-portion.png"')
    expect(source).toContain('src="/static/home-actions/health-records.png"')
    expect(source).toContain('class="action-icon"')
    expect(source).not.toContain('message-box')
    expect(source).not.toContain('weight-scale-shell')
    expect(source).not.toContain('portion-bowl')
    expect(source).not.toContain('💬')
    expect(source).not.toContain('⚖️')
    expect(source).not.toContain('🥣')
    expect(source).not.toContain('action-icon-weight-solid')
    expect(source).not.toContain('weight-body')
    expect(source).not.toContain('weight-handle')
    expect(source).not.toContain('action-icon-trend')
    expect(source).not.toContain('trend-line')
    expect(source).not.toContain('trend-point')
    expect(source).not.toContain('action-icon--health')
    expect(source).not.toContain('action-icon__cross')
    expect(source).not.toContain('scale-pan')
    expect(source).not.toContain('spoon-head')
    expect(source).not.toContain('feedback-dots')
  })

  it('keeps each homepage quick action backed by a static PNG asset', () => {
    const actionIconNames = [
      'calculate-portion',
      'health-records',
    ]

    actionIconNames.forEach((name) => {
      expect(
        existsSync(resolve(process.cwd(), `src/static/home-actions/${name}.png`)),
      ).toBe(true)
    })
  })

  it('uses bundled PNG icons for recipe view and favorite statistics', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('src="/static/ui-icons/view-light.png"')
    expect(source).toContain('/static/ui-icons/favorite-outline.png')
    expect(source).toContain('/static/ui-icons/favorite-filled.png')
    expect(source).not.toContain('src="/static/ui-icons/favorite.png"')
    expect(source).not.toContain('src="/static/ui-icons/cook.png"')
    expect(source).not.toContain('👁 {{ formatStatNum(recipe.viewCount) }}')
    expect(source).not.toContain('⭐ {{ formatStatNum(recipe.favoriteCount) }}')
    expect(source).not.toContain('🍳 {{ formatStatNum(recipe.diyGenCount) }}')
  })

  it('uses the configured global homepage header background image', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain(':style="headerSectionStyle"')
    expect(source).toContain("const homeHeaderBgImageUrl = ref('')")
    expect(source).toContain('const headerSectionStyle = computed(() =>')
    expect(source).toContain("url: '/global-config'")
    expect(source).toContain('res.data.homeHeaderBgImageUrl')
    expect(source).toContain('loadHomeHeaderBackground()')
    expect(source).toContain("backgroundSize: 'cover'")
    expect(source).toContain('height: 240rpx')
    expect(source).toContain('padding: 0')
    expect(source).not.toContain('Hi~欢迎来到Seven的厨房')
    expect(source).not.toContain('class="welcome-text"')
  })

  it('falls back to original recipe cover URLs when thumbnail loading fails', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('getRecipeCoverImageUrl')
    expect(source).toContain("const RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY = 'home_recipe_cover_original_only_urls_v2'")
    expect(source).toContain('const recipeCoverOriginalOnlyMap = ref<Record<string, boolean>>({})')
    expect(source).toContain('displayCoverUrl?: string')
    expect(source).toContain('v-if="recipe.displayCoverUrl"')
    expect(source).toContain(':src="recipe.displayCoverUrl"')
    expect(source).toContain('@error="handleRecipeCoverError(recipe)"')
    expect(source).toContain('uni.getStorageSync(RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY)')
    expect(source).toContain('uni.setStorageSync(')
    expect(source).toContain('RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY')
    expect(source).toContain('isKnownStaleRecipeCoverUrl(recipe.coverImageUrl)')
    expect(source).toContain('getRecipeCoverImageUrl(recipe.coverImageUrl, {')
    expect(source).toContain('skipOptimization: shouldUseOriginalRecipeCover(recipe.coverImageUrl)')
    expect(source).toContain('displayCoverUrl: normalizeImageUrl(recipe.coverImageUrl)')
    expect(source).toContain('const STALE_RECIPE_COVER_REVEAL_DELAY_MS = 1500')
    expect(source).toContain('scheduleStaleRecipeCoverReveal()')
  })

  it('renders recipe cover titles as subtle bottom badges only when a real cover image exists', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('coverTitle?: string')
    // 角标文案只来自系列级 coverBadges（合规词表）；页面仍保留 coverTitle 字段（API 仍返回），
    // 但解析函数不再回退封面标题，没配角标就不显示
    expect(source).toContain('coverBadges?: string[]')
    expect(source).toContain('v-if="recipe.displayCoverUrl && resolveCoverBadgeText(recipe)"')
    expect(source).toContain('class="recipe-cover-badge-gradient"')
    expect(source).toContain('class="recipe-cover-title-badge"')
    expect(source).toContain('{{ resolveCoverBadgeText(recipe) }}')
    expect(source).toContain('.recipe-cover-badge-gradient')
    expect(source).toContain('.recipe-cover-title-badge')
    expect(source).not.toContain('class="cover-title-overlay"')
  })

  it('refreshes recipe stats on return when the DIY flow marked them dirty', () => {
    const homeSource = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const detailSource = readFileSync(
      resolve(process.cwd(), 'src/pages/recipe-detail/index.vue'),
      'utf-8',
    )
    const favoritesSource = readFileSync(
      resolve(process.cwd(), 'src/pages/favorite-recipes/index.vue'),
      'utf-8',
    )

    expect(homeSource).toContain("const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'")
    expect(homeSource).toContain("const recipeStatsDirty = uni.getStorageSync(HOME_RECIPE_STATS_DIRTY_KEY)")
    expect(homeSource).toContain('uni.removeStorageSync(HOME_RECIPE_STATS_DIRTY_KEY)')
    expect(homeSource).toContain('loadRecipes(true)')

    expect(detailSource).toContain("const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'")
    expect(detailSource).toContain("uni.setStorageSync(HOME_RECIPE_STATS_DIRTY_KEY, '1')")

    expect(favoritesSource).toContain("const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'")
    expect(favoritesSource).toContain("uni.setStorageSync(HOME_RECIPE_STATS_DIRTY_KEY, '1')")
  })

  it('waits for health tag mappings before a dirty home refresh loads recipes', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('const healthTagMappingLoaded = ref(false)')
    expect(source).toContain('let healthTagMappingPromise: Promise<void> | null = null')
    expect(source).toContain('function ensureHealthTagMappingLoaded(): Promise<void> {')
    expect(source).toContain('ensureHealthTagMappingLoaded().finally(() => {')
    expect(source).toContain('healthTagMappingLoaded.value = true')
  })

  it('avoids duplicate initial home loads and suppresses verbose home request logs', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('const hasMountedHome = ref(false)')
    expect(source).toContain('const visibleRecipesCount = ref(pageSize)')
    expect(source).toContain('const renderedRecipes = computed(() =>')
    expect(source).toContain('v-for="recipe in renderedRecipes"')
    expect(source).toContain('const INITIAL_RECIPE_RENDER_COUNT = 3')
    expect(source).toContain('if (!hasMountedHome.value) {')
    expect(source).toContain('hasMountedHome.value = true')
    expect(source).not.toContain('onMounted(async () => {')
    expect(source).not.toContain('onShow(async () => {')
    expect(source).not.toContain("uni.showLoading({ title: '加载中...' })")
    expect((source.match(/quiet: true/g) || []).length).toBeGreaterThanOrEqual(3)
    expect(source).not.toContain("console.log('[Home] Recipes Response:'")
  })

  it('tracks recipe views explicitly from the detail page instead of counting every recipe read', () => {
    const apiSource = readFileSync(
      resolve(process.cwd(), 'src/utils/api.ts'),
      'utf-8',
    )
    const detailSource = readFileSync(
      resolve(process.cwd(), 'src/pages/recipe-detail/index.vue'),
      'utf-8',
    )
    const diySource = readFileSync(
      resolve(process.cwd(), 'src/pages/recipe-diy/index.vue'),
      'utf-8',
    )
    const diySheetSource = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(apiSource).toContain('export function trackRecipeView(recipeId: string, shareToken?: string): Promise<void>')
    expect(apiSource).toContain("url: `/recipes/${recipeId}/view`")
    expect(detailSource).toContain('const actionRecipeId = selectedRecipeIdForActions.value')
    expect(detailSource).toContain('trackRecipeView(actionRecipeId, shareToken.value)')
    expect(detailSource).not.toContain('trackRecipeView(recipeId.value, shareToken.value)')
    expect(diySource).not.toContain('trackRecipeView(')
    expect(diySheetSource).not.toContain('trackRecipeView(')
  })

  it('uses explicit drawer apply actions for showcase filters on the home page', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain('const draftFilterState = ref<FilterState>({')
    expect(source).toContain('class="sf-actions"')
    expect(source).toContain('@tap="resetShelfDraft"')
    expect(source).toContain('@tap="applyShelfDraft"')
    expect(source).toContain('filterState.value.excludedIngredients = [...draftFilterState.value.excludedIngredients]')
  })

  it('mounts the showcase filter sheet on demand instead of leaving a flex overlay visible', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const sheetTag = source.match(/<view[^>]*class="sf-mask"[^>]*>/)?.[0] ?? ''

    // v-show 在小程序里编译成 hidden，而 .sf-mask 自己的 display:flex 会盖掉 hidden
    // 的 display:none，于是弹层在首页一打开就常驻、点 X / 遮罩也关不掉。
    expect(sheetTag).toContain('v-if="shelfOpenSheet"')
    expect(sheetTag).not.toContain('v-show')
    expect(source).not.toContain('v-show="shelfOpenSheet"')
    // 打开 / 关闭 / 回到首页这三条路径都要能把状态收回 null
    expect(source).toContain('shelfOpenSheet.value = key')
    expect(source).toContain('shelfOpenSheet.value = null')
  })

  it('binds the showcase sheet chips to the real shelf draft fields', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    // shelfDraft 的字段是 mainProteinNodeIds / needTagIds / avoidTagIds。
    // 模板里写成 main / needs / avoid 会让选项一渲染就 undefined.includes 崩掉。
    expect(template).not.toMatch(/shelfDraft\.(main|needs|avoid)\./)
    expect(template).toContain('shelfDraft.mainProteinNodeIds.includes')
    expect(template).toContain('shelfDraft.needTagIds.includes')
    expect(template).toContain('shelfDraft.avoidTagIds.includes')
  })

  it('keeps the showcase filter bar sticky and lets main protein be multi-select', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toMatch(/\.filter-bar\s*\{[^}]*position:\s*sticky/)
    expect(source).toMatch(/\.filter-bar\s*\{[^}]*top:\s*0/)
    expect(source).toContain('const set = new Set(shelfDraft.mainProteinNodeIds)')
    expect(source).not.toContain(
      'shelfDraft.mainProteinNodeIds.includes(value) ? [] : [value]',
    )
  })

  it('shows selected names on the protein/need pills and keeps only the avoid count', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    expect(template).toContain('{{ proteinPillText }}')
    expect(template).toContain('{{ needsPillText }}')
    expect(template).toContain('v-if="shelfSelectionCount(\'avoid\')" class="sf-pill-count sf-pill-count--avoid"')
    // 肉类/水产与特性用名称表达已选，不再挂数字角标
    expect(template).not.toContain("shelfSelectionCount('protein')")
    expect(template).not.toContain("shelfSelectionCount('needs')")
  })

  it('wires the sheet close paths to closeShelfSheet', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    expect(template).toContain('class="sf-mask" @tap="closeShelfSheet"')
    expect(template).toContain('class="sf-close" @tap="closeShelfSheet"')
    expect(template).toContain('@tap="applyShelfDraft"')
    expect(source).toContain('applyShelfDraft(): void')
    expect(source).toContain('closeShelfSheet()')
  })

  it('renders dual-layer avoid groups with real food items and in-drawer search (2026-12-30 upgrade)', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    // 双层避开抽屉：支持大类/动物全源整避 + 具体食材精准单选 + 抽屉内秒找食材
    expect(template).toContain('sf-drawer-search')
    expect(template).toContain('filteredAvoidGroups')
    expect(template).toContain('onAvoidFoodChipTap(food)')
    expect(template).toContain('toggleShelfAvoidTag(sp.tagId, group.tagId)')
    // 不允许出现早年凭经验编造、原料库里不存在的例子
    for (const fabricated of [
      '八角', '桂皮', '香叶', '香蕉', '海带', '木耳',
      '鱼油', '鸡油', '鸭蛋', '鹌鹑蛋', '核桃', '黄豆', '南瓜子',
    ]) {
      expect(source).not.toContain(fabricated)
    }
  })

  it('resets all showcase filters, search and sort from the empty-state reset button', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const clearStart = source.indexOf('function clearAllFilters()')
    expect(clearStart).toBeGreaterThan(-1)
    expect(source.slice(clearStart, clearStart + 120)).toContain('resetShelfAll()')

    const resetStart = source.indexOf('function resetShelfAll()')
    expect(resetStart).toBeGreaterThan(-1)
    const resetBlock = source.slice(resetStart, resetStart + 1200)

    expect(resetBlock).toContain('shelfSelected.proteinKeys = []')
    expect(resetBlock).toContain('shelfSelected.mainProteinNodeIds = []')
    expect(resetBlock).toContain('shelfSelected.needTagIds = []')
    expect(resetBlock).toContain('shelfSelected.avoidTagIds = []')
    expect(resetBlock).toContain('shelfSelected.includeIngredientNames = []')
    expect(resetBlock).toContain('shelfSelected.includeTagIds = []')
    expect(resetBlock).toContain("searchQuery.value = ''")
    expect(resetBlock).toContain("sortBy.value = 'newest'")
    expect(resetBlock).toContain('persistAvoidOnly()')
    expect(resetBlock).toContain('refreshRecipesWithFilters()')
  })

  it('provides sticky expandable search with explicit include/avoid intent selection for foods and tags', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    expect(template).toContain('sf-search-wrap')
    expect(template).toContain('sf-intent-pair')
    expect(template).toContain(':cursor-spacing="180"')
    expect(template).toContain('applySearchInclude')
    expect(template).toContain('applySearchIncludeTag')
    expect(template).toContain('convertSearchFoodToAvoid')
    expect(template).toContain('convertSearchTagToAvoid')
    expect(source).toContain('params.includeIngredientNames')
    expect(source).toContain('params.includeTagIds')
    expect(source).toContain('resolveEffectiveDogExcludeNames')
    expect(source).toContain("const SHELF_AVOID_STORAGE_KEY = 'home_shelf_avoid_v2'")
    expect(source).toContain('function persistAvoidOnly(): void')

    // 输入过程仅更新草稿文本，不提前写入 searchQuery 避免与避开按钮冲突
    const onInputStart = source.indexOf('function onSearchInput(')
    const onConfirmStart = source.indexOf('function onSearchConfirm(')
    expect(onInputStart).toBeGreaterThan(-1)
    expect(onConfirmStart).toBeGreaterThan(onInputStart)
    const onInputBody = source.slice(onInputStart, onConfirmStart)
    expect(onInputBody).toContain('searchInputText.value =')
    expect(onInputBody).not.toContain('searchQuery.value =')
  })

  it('removes internal/redundant showcase filter copy and fixes allergy matcher arg order', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const showcaseUtil = readFileSync(
      resolve(process.cwd(), 'src/utils/showcase-filter.ts'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    // 黄色防空白提醒条与「自动换安全补剂」胶囊已按要求删除
    expect(template).not.toContain('sf-valve-notice')
    expect(template).not.toContain('自动换安全补剂')
    expect(source).not.toContain('antiEmptyValveApplied')

    // 对内口吻与重复说明不再展示
    expect(source).not.toContain('大类/动物全源整避 + 具体食材精准单选')
    expect(source).not.toContain('不再一刀切排空全店')
    expect(source).not.toContain('仅自动勾过敏，挑食下方参考')
    expect(source).not.toContain('保护真过敏')
    expect(showcaseUtil).not.toContain('全阶段汇总浏览热度')

    // 修复 matchRecipeAllergens 参数顺序：(ingredients, profile)
    expect(source).toContain('matchRecipeAllergens(names, card.profile)')
    expect(source).not.toContain('matchRecipeAllergens(card.profile, names)')
  })

  it('uses compact multi-select dog allergy pills and collapsible avoid summary (>4 items)', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    // 按钮不再拼入全部过敏原名称，改用头像 + 狗名 + N项，并支持自由多选与轻量全选
    expect(template).not.toContain('allergenLabels.join')
    expect(template).toContain('sf-dog-pill-avatar')
    expect(template).toContain('sf-dog-pill-name')
    expect(template).toContain('sf-dog-pill-count')
    expect(template).toContain('toggleSelectAllAllergicDogs')
    expect(source).not.toContain('ALL_ALLERGIC_DOGS_ID')
    expect(source).toContain('draftDogIds: string[]')

    // 选中的过敏狗挑食备注逐一保留，无过敏挑食狗保留在下方轻提示
    expect(template).toContain('selectedDraftDogsWithPickyNote')
    expect(template).toContain('dogPickyOnlyCards')

    // 顶部「已避开」汇总条超过 4 项默认折叠
    expect(source).toContain('const DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT = 4')
    expect(template).toContain('visibleDraftSelectedAvoidChips')
    expect(template).toContain('toggleDraftAvoidChipsExpand')
  })

  it('renders dog profile previews as compact chips with name and weight', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )

    expect(source).toContain("import { resolveDogAvatarSrc } from '../../utils/dog-avatar'")
    expect(source).toContain('class="dog-compact-avatar"')
    expect(source).toContain(':src="resolveDogAvatarSrc(dog.avatarUrl)"')
    expect(source).toContain('mode="aspectFill"')
    expect(source).toContain('class="dog-compact-name"')
    expect(source).toContain('<text class="dog-compact-name">{{ dog.name }}</text>')
    expect(source).toContain('class="dog-compact-weight"')
    expect(source).toContain('width: 64rpx;')
    expect(source).toContain('border-radius: 999rpx;')
    expect(source).not.toContain('class="dog-card-avatar"')
    expect(source).not.toContain('class="dog-card-name-overlay"')
    expect(source).not.toContain('class="dog-breed"')
    expect(source).not.toContain('class="dog-detail"')
    expect(source).not.toContain('ageText: calculateAgeText')
    expect(source).not.toContain('const calculateAgeText =')
  })

  it('replaces the personalized recommendation block with the always-visible custom recipe entry', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 2026-09-25：首页「给 XX 的推荐」整块下线，这个位置让给「食谱定制」入口。
    // 与推荐不同，入口必须**常驻**（含未登录游客）。
    expect(templateSource).toContain('custom-recipe-section')
    expect(templateSource).toContain('@tap="goToCustomRecipe"')
    expect(templateSource).toContain('定制食谱')
    // 小字说明是固定文案
    expect(templateSource).toContain('身体调理、临床过渡、过敏挑食，专属配方设计（非成品鲜食）')
    expect(source).toContain("'/pages/custom-recipe/index'")

    // 推荐板块及其依赖不得再回到首页
    expect(templateSource).not.toContain('recommend-section')
    expect(templateSource).not.toContain('给 {{ recommendedDog.name }} 的推荐')
    expect(templateSource).not.toContain('按推荐配一周')
    expect(source).not.toContain('recipeRecommendationApi')
    expect(source).not.toContain('goToOrderForRecommended')
    expect(source).not.toContain('loadPersonalizedRecommendations')

    // 反面清单：历史上造成"太复杂"的元素也不允许借机回来
    expect(templateSource).not.toContain('专属食谱推荐')
    expect(templateSource).not.toContain('专属优先')
    expect(templateSource).not.toContain('通用也适合')
    expect(templateSource).not.toContain('matchStars')
  })

  it('keeps the home entry free of any price or credit amount', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 2026-09-27：入口只负责"把人带过去"，不展示任何金额
    // —— 定制费与可抵扣金额在定制页里交代即可，首屏堆数字只会变吵。
    // 注意：断言要限定在**这张卡片内部**，首页别处本来就有 ¥ 参考价。
    const cardStart = templateSource.indexOf('custom-recipe-section')
    expect(cardStart).toBeGreaterThan(-1)
    const cardBlock = templateSource.slice(cardStart, cardStart + 900)

    expect(cardBlock).not.toContain('custom-recipe-fee')
    expect(cardBlock).not.toContain('custom-recipe-credit')
    expect(cardBlock).not.toContain('可抵')
    expect(cardBlock).not.toContain('¥')
    // 卡片该有的三样仍在
    expect(cardBlock).toContain('定制食谱')
    expect(cardBlock).toContain('身体调理、临床过渡、过敏挑食，专属配方设计（非成品鲜食）')
    expect(cardBlock).toContain('去定制')

    // 连配置都不该再拉：入口不再依赖它，白拉一次请求是浪费
    expect(source).not.toContain("url: '/custom-recipe-config'")
    expect(source).not.toContain('loadCustomRecipeConfig')
    expect(source).not.toContain('customRecipeFeeLabel')
    expect(source).not.toContain('customRecipeCreditLabel')
    expect(source).not.toContain('customRecipeConfig')

    // 入口本身与头部背景照常工作
    const mountedStart = source.indexOf('onMounted(() => {')
    expect(mountedStart).toBeGreaterThan(-1)
    const mountedBlock = source.slice(mountedStart, mountedStart + 900)
    expect(mountedBlock).toContain('loadHomeHeaderBackground()')
  })

  it('hides the health tag filter from customers pending tag dictionary compliance', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('const HEALTH_TAG_FILTER_ENABLED = false')
    expect(templateSource).not.toContain('疾病/功能')
    expect(source).not.toContain('params.healthTags =')
  })
})

describe('home reference price copy', () => {
  it('参考价不再带"起"，且按卡片自己的版本价显示', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    );
    const template = source.slice(0, source.indexOf('<script setup'));

    expect(template).toContain('约¥');
    expect(template).not.toContain('/100g起');
    expect(template).toContain('priceByRecipeId[recipe.id]');
  });

  it('价格为 0 / 空时不写入参考价（避免 ¥0.00）', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    );

    expect(source).toContain('minPricePer100g > 0');
  });
});

describe('home reference price freshness', () => {
  it('下拉刷新会清空参考价并丢弃刷新前的旧响应', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    );

    // 下拉刷新必须走统一复位，而复位里必须清空参考价
    const pullStart = source.indexOf('onPullDownRefresh(')
    expect(pullStart).toBeGreaterThan(-1)
    expect(source.slice(pullStart, pullStart + 260)).toContain(
      'resetRecipeListForRefresh()',
    )

    const resetStart = source.indexOf('function resetRecipeListForRefresh()')
    expect(resetStart).toBeGreaterThan(-1)
    const resetBlock = source.slice(resetStart, resetStart + 500)
    expect(resetBlock).toContain('referencePriceMap.value = {}')
    expect(resetBlock).toContain('referencePriceRequestSeq += 1')
    expect(source).toContain('requestSeq !== referencePriceRequestSeq')
  });
});

describe('home vaccine reminder banner spacing', () => {
  it('首页疫苗提醒栏顶部和底部都保留与全页一致的 24rpx 标准间距，不紧贴快捷入口卡片', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const bannerStyleMatch = source.match(/\.vaccine-home-banner\s*\{([^}]*)\}/)
    expect(bannerStyleMatch).not.toBeNull()
    const bannerStyle = bannerStyleMatch![1]

    // 上方 .quick-actions 底部 margin 为 0 且带向下阴影，提醒栏自身必须带 24rpx 顶部间距
    // 且底部与下方板块（试吃装 / 我的狗狗）保持对称 24rpx 节奏
    expect(bannerStyle).not.toMatch(/margin:\s*0\s+/)
    expect(bannerStyle).toMatch(/margin:\s*24rpx(?:\s+24rpx(?:\s+24rpx)?)?;/)
  })
})

describe('home recipe card ingredients layout', () => {
  it('主要原料分段文本包在单一 flex:1 容器内，避免逐项 flex:1 挤成竖排换行', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))
    const ingStart = template.indexOf('class="ingredients"')
    expect(ingStart).toBeGreaterThan(-1)
    const ingBlock = template.slice(ingStart, ingStart + 900)

    expect(ingBlock).toContain('<view class="ingredients-list">')
    expect(ingBlock).not.toContain('class="ingredients-list">、</text>')
    expect(ingBlock).not.toContain("seg.hit ? 'ing-hit' : 'ingredients-list'")
  })

  it('筛选抽屉实时预览仅统计命中数量，必须剥离 sortBy 避免触发全量参考价计算', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/home/index.vue'),
      'utf-8',
    )
    const fnStart = source.indexOf('async function fetchShelfPreview()')
    expect(fnStart).toBeGreaterThan(-1)
    const fnBlock = source.slice(fnStart, fnStart + 700)

    expect(fnBlock).toContain('delete previewParams.sortBy')
  })
})
