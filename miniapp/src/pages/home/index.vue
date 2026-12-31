<template>
  <view class="home-container">
    <!-- 登录引导Banner（游客模式显示） -->
    <view v-if="showLoginBanner && !isLoggedIn" class="login-banner">
      <view class="banner-content">
        <view class="banner-accent" aria-hidden="true"></view>
        <view class="banner-text">
          <text class="banner-title">登录后按你家狗狗体重，一键算出饭量和价格</text>
        </view>
        <view class="banner-actions">
          <text class="banner-login-btn" @tap="goToLogin">立即登录</text>
          <text class="banner-close" @tap="closeBanner">×</text>
        </view>
      </view>
    </view>

    <!-- 顶部欢迎区 -->
    <view class="header-section" :style="headerSectionStyle" />

    <!-- 快捷功能入口 -->
    <view class="quick-actions">
      <view class="action-item" @tap="goToCalculatePortion">
        <image class="action-icon" src="/static/home-actions/calculate-portion.png" mode="aspectFit" />
        <text class="action-text">饭量计算</text>
      </view>
      <view class="action-divider" aria-hidden="true"></view>
      <view class="action-item" @tap="goToHealthRecords">
        <image class="action-icon" src="/static/home-actions/health-records.png" mode="aspectFit" />
        <text class="action-text">健康管理</text>
      </view>
    </view>

    <!-- 疫苗临期/逾期轻提醒条（仅在已登录且有狗7天内到期/可打/逾期时出现，不打扰日常逛食谱） -->
    <view
      v-if="isLoggedIn && urgentVaccineBanner"
      class="vaccine-home-banner"
      :class="{ 'vaccine-home-banner--overdue': urgentVaccineBanner.urgency === 'OVERDUE' }"
      @tap="goToVaccineFromBanner"
    >
      <text class="vaccine-home-banner__icon">💉</text>
      <view class="vaccine-home-banner__body">
        <text class="vaccine-home-banner__title">{{ urgentVaccineBanner.bannerTitle }}</text>
        <text v-if="urgentVaccineBanner.bannerDetail" class="vaccine-home-banner__desc">
          {{ urgentVaccineBanner.bannerDetail }}
        </text>
      </view>
      <text class="vaccine-home-banner__cta">去看看 ›</text>
    </view>

    <!-- 狗狗档案预览（紧凑单行） -->
    <view class="section dog-section" v-if="dogs.length > 0">
      <view class="section-header">
        <view class="section-heading">
          <view class="section-accent" aria-hidden="true"></view>
          <text class="section-title">我的狗狗</text>
        </view>
        <view class="section-more" @tap="goToDogList">
          <text>查看全部</text>
          <text class="arrow">›</text>
        </view>
      </view>
      <scroll-view scroll-x class="dog-scroll">
        <view class="dog-compact-item" v-for="dog in dogs" :key="dog.id" @tap="goToDogDetail(dog.id)">
          <image
            class="dog-compact-avatar"
            :src="resolveDogAvatarSrc(dog.avatarUrl)"
            mode="aspectFill"
          />
          <view class="dog-compact-copy">
            <text class="dog-compact-name">{{ dog.name }}</text>
            <text v-if="dog.currentWeightKg != null" class="dog-compact-weight">{{ dog.currentWeightKg }}kg</text>
          </view>
        </view>
        <view class="dog-compact-item dog-compact-add" @tap="goToDogCreate">
          <text class="add-icon">+</text>
          <text class="add-text">添加狗狗</text>
        </view>
      </scroll-view>
    </view>

    <!-- 无狗狗时的引导 -->
    <view class="empty-dog-section" v-else>
      <view class="empty-ornament" aria-hidden="true">
        <view class="empty-ornament-inner"></view>
      </view>
      <text class="empty-title">还没有狗狗档案</text>
      <text class="empty-desc">建档后可一键算出你家狗狗的饭量和订单价</text>
      <button v-if="!isLoggedIn" class="create-btn" @tap="goToLogin">立即登录</button>
      <button v-else class="create-btn" @tap="goToDogCreate">创建狗狗档案</button>
    </view>

    <!-- 首页双入口行：定制食谱（左）+ 试吃装（右）左右并排；
         试吃装未开启时，定制食谱自动恢复全宽展示。
         定制食谱常驻（含未登录游客），是独立产品线入口。 -->
    <view
      class="home-featured-entries"
      :class="{ 'home-featured-entries--split': tastingPackEntry.visible }"
    >
      <view class="custom-recipe-section" hover-class="card-hover" @tap="goToCustomRecipe">
        <view class="custom-recipe-body">
          <view class="custom-recipe-heading">
            <view class="section-accent" aria-hidden="true"></view>
            <text class="custom-recipe-title">定制食谱</text>
          </view>
          <text class="custom-recipe-desc">过敏、挑食、调理，专属配方</text>
        </view>
        <view class="custom-recipe-action">
          <view class="custom-recipe-action-copy">
            <text class="custom-recipe-action-text">去定制</text>
            <text v-if="customRecipeFeeText" class="custom-recipe-action-fee">
              {{ customRecipeFeeText }}/份
            </text>
          </view>
          <text class="custom-recipe-arrow">›</text>
        </view>
      </view>

      <!-- 试吃装入口：与定制食谱同排左右并列，暖香槟金明暗区分 -->
      <view
        v-if="tastingPackEntry.visible"
        class="tasting-pack-entry"
        hover-class="card-hover"
        @tap="goTastingPack"
      >
        <view class="tpe-body">
          <view class="tpe-heading">
            <view class="section-accent section-accent--tasting" aria-hidden="true"></view>
            <text class="tpe-title">{{ tastingPackEntry.name }}</text>
          </view>
          <text class="tpe-desc">{{ tastingPackEntry.desc }}</text>
        </view>
        <view class="tpe-action">
          <view class="tpe-action-copy">
            <text class="tpe-action-text">去看看</text>
            <text v-if="tastingPackEntry.priceText" class="tpe-action-fee">
              {{ tastingPackEntry.priceText }}
            </text>
          </view>
          <text class="tpe-arrow">›</text>
        </view>
      </view>
    </view>

    <!-- 食谱橱窗标题 -->
    <view class="recipe-showcase-header">
      <view class="section-heading">
        <view class="section-accent" aria-hidden="true"></view>
        <text class="section-title">食谱橱窗</text>
      </view>
      <text class="recipe-count">共 {{ totalCount }} 道食谱</text>
    </view>

    <!-- 吸顶单行筛选栏：肉类/水产 · 特性 · 避开 + 随栏吸顶 🔍 与 排序 ⇅ -->
    <view class="filter-bar">
      <view class="sf-bar">
        <scroll-view scroll-x class="sf-pills-scroll" :show-scrollbar="false">
          <view class="sf-pills-row">
            <view
              :class="['sf-pill', { 'is-active': shelfHasSelection('protein'), 'is-open': shelfOpenSheet === 'protein' }]"
              @tap="openShelfSheet('protein')"
            >
              <text class="sf-pill-text">{{ proteinPillText }}</text>
              <text class="sf-pill-car">▼</text>
            </view>
            <view
              :class="['sf-pill', { 'is-active': shelfHasSelection('needs'), 'is-open': shelfOpenSheet === 'needs' }]"
              @tap="openShelfSheet('needs')"
            >
              <text class="sf-pill-text">{{ needsPillText }}</text>
              <text class="sf-pill-car">▼</text>
            </view>
            <view
              :class="['sf-pill', { 'is-avoid-active': shelfHasSelection('avoid'), 'is-open': shelfOpenSheet === 'avoid' }]"
              @tap="openShelfSheet('avoid')"
            >
              <text class="sf-pill-text">避开</text>
              <text class="sf-pill-car">▼</text>
              <text v-if="shelfSelectionCount('avoid')" class="sf-pill-count sf-pill-count--avoid">{{ shelfSelectionCount('avoid') }}</text>
            </view>
          </view>
        </scroll-view>

        <!-- 右侧常驻工具：搜索图标 + 排序 ⇅ -->
        <view class="sf-tools">
          <view
            :class="['sf-tool-btn', 'sf-tool-btn--icon', { 'is-lit': searchExpanded || hasActiveSearchFilter }]"
            @tap="toggleSearchExpand"
          >
            <view class="sf-icon-search" aria-hidden="true"></view>
            <view v-if="hasActiveSearchFilter && !searchExpanded" class="sf-tool-dot"></view>
          </view>
          <view
            :class="['sf-tool-btn', 'sf-tool-btn--sort', { 'is-lit': sortBy !== 'newest' }]"
            @tap="openShelfSheet('sort')"
          >
            <text class="sf-tool-sort-text">{{ currentSortOption.short }}</text>
            <text class="sf-tool-sort-arrow">⇅</text>
          </view>
        </view>
      </view>

      <!-- 吸顶区内可展开搜索栏（平时收起 0 占位，滚到列表中间也能随手点开） -->
      <view v-if="searchExpanded" class="sf-search-wrap">
        <view class="sf-search-row">
          <view class="sf-search-box">
            <view class="sf-icon-search sf-icon-search--muted" aria-hidden="true"></view>
            <input
              class="sf-search-input"
              type="text"
              :value="searchInputText"
              placeholder="搜菜名、食材或肉类，如三文鱼、牛肉、内脏"
              placeholder-class="sf-search-placeholder"
              confirm-type="search"
              :cursor-spacing="180"
              :focus="searchExpanded"
              @input="onSearchInput"
              @confirm="onSearchConfirm"
            />
            <view v-if="searchInputText" class="sf-search-clear" @tap="clearHomeSearch">
              <text>×</text>
            </view>
          </view>
          <text class="sf-search-collapse" @tap="collapseHomeSearch">收起</text>
        </view>

        <!-- 智能搜索辅助区：空态给热词；加载食材清单时等待识别；输入后让用户明确选择「包含」或「避开」 -->
        <view v-if="searchIntentPlan.mode === 'empty'" class="sf-search-assist">
          <text class="sf-search-assist-tip">常用食材</text>
          <view class="sf-search-hot-row">
            <view
              v-for="term in hotSearchTerms"
              :key="term"
              class="sf-hot-chip"
              @tap="applyHotSearchTerm(term)"
            >
              <text>{{ term }}</text>
            </view>
          </view>
        </view>
        <view
          v-else-if="shelfOptionsLoading && shelfOptions.avoidGroups.length === 0"
          class="sf-search-assist"
        >
          <text class="sf-search-assist-tip">正在识别「{{ searchIntentPlan.trimmed }}」的筛选选项…</text>
        </view>
        <view v-else-if="searchIntentPlan.mode === 'exact_food'" class="sf-search-assist">
          <view class="sf-intent-pair">
            <view
              :class="[
                'sf-intent-btn',
                'sf-intent-btn--include',
                { 'is-active': isSearchFoodIncluded(searchIntentPlan.food) }
              ]"
              @tap="applySearchInclude(searchIntentPlan.food.name, searchIntentPlan.food)"
            >
              <text class="sf-intent-btn-text">{{
                isSearchFoodIncluded(searchIntentPlan.food)
                  ? `✓ 已包含「${searchIntentPlan.food.name}」`
                  : `包含「${searchIntentPlan.food.name}」`
              }}</text>
            </view>
            <view
              :class="[
                'sf-intent-btn',
                'sf-intent-btn--avoid',
                { 'is-done': isSearchFoodAvoided(searchIntentPlan.food) }
              ]"
              @tap="convertSearchFoodToAvoid(searchIntentPlan.food)"
            >
              <view
                v-if="!isSearchFoodAvoided(searchIntentPlan.food)"
                class="sf-icon-ban"
                aria-hidden="true"
              ></view>
              <text class="sf-intent-btn-text">{{
                isSearchFoodAvoided(searchIntentPlan.food)
                  ? `✓ 已避开「${searchIntentPlan.food.name}」`
                  : `避开「${searchIntentPlan.food.name}」`
              }}</text>
            </view>
          </view>
        </view>
        <view v-else-if="searchIntentPlan.mode === 'exact_tag'" class="sf-search-assist">
          <view class="sf-intent-pair">
            <view
              :class="[
                'sf-intent-btn',
                'sf-intent-btn--include',
                { 'is-active': isSearchTagIncluded(searchIntentPlan.tag) }
              ]"
              @tap="applySearchIncludeTag(searchIntentPlan.tag)"
            >
              <text class="sf-intent-btn-text">{{
                isSearchTagIncluded(searchIntentPlan.tag)
                  ? `✓ 已包含「${searchIntentPlan.tag.rawLabel}」`
                  : searchIntentPlan.tag.kind === 'group'
                    ? `包含整类「${searchIntentPlan.tag.rawLabel}」`
                    : `包含「${searchIntentPlan.tag.rawLabel}」`
              }}</text>
            </view>
            <view
              :class="[
                'sf-intent-btn',
                'sf-intent-btn--avoid',
                {
                  'is-done': !searchIntentPlan.tag.avoidDisabled && isSearchTagAvoided(searchIntentPlan.tag),
                  'is-disabled': searchIntentPlan.tag.avoidDisabled
                }
              ]"
              @tap="convertSearchTagToAvoid(searchIntentPlan.tag)"
            >
              <view
                v-if="!searchIntentPlan.tag.avoidDisabled && !isSearchTagAvoided(searchIntentPlan.tag)"
                class="sf-icon-ban"
                aria-hidden="true"
              ></view>
              <text class="sf-intent-btn-text">{{
                searchIntentPlan.tag.avoidDisabled
                  ? `整类「${searchIntentPlan.tag.rawLabel}」不可整避`
                  : isSearchTagAvoided(searchIntentPlan.tag)
                    ? `✓ 已避开「${searchIntentPlan.tag.rawLabel}」`
                    : searchIntentPlan.tag.kind === 'group'
                      ? `避开${searchIntentPlan.tag.avoidLabel}`
                      : `避开「${searchIntentPlan.tag.avoidLabel}」`
              }}</text>
            </view>
          </view>
        </view>
        <view v-else-if="searchIntentPlan.mode === 'ambiguous'" class="sf-search-assist">
          <view class="sf-intent-group">
            <text class="sf-intent-group-label sf-intent-group-label--include">包含</text>
            <view class="sf-search-hot-row">
              <view
                v-for="opt in searchIntentPlan.includeOptions"
                :key="opt.key"
                :class="[
                  'sf-quick-include-btn',
                  { 'is-active': isSearchIncludeOptionActive(opt) }
                ]"
                @tap="onSearchIncludeOptionTap(opt)"
              >
                <text>{{
                  isSearchIncludeOptionActive(opt)
                    ? `✓ ${opt.label}`
                    : opt.label
                }}</text>
              </view>
            </view>
          </view>
          <view v-if="searchIntentPlan.avoidOptions.length > 0" class="sf-intent-group">
            <text class="sf-intent-group-label sf-intent-group-label--avoid">避开</text>
            <view class="sf-search-hot-row">
              <view
                v-for="opt in searchIntentPlan.avoidOptions"
                :key="opt.key"
                :class="['sf-quick-avoid-btn', { 'is-done': isSearchAvoidOptionDone(opt) }]"
                @tap="onSearchAvoidOptionTap(opt)"
              >
                <view v-if="!isSearchAvoidOptionDone(opt)" class="sf-icon-ban" aria-hidden="true"></view>
                <text>{{
                  isSearchAvoidOptionDone(opt)
                    ? `✓ 已${opt.label}`
                    : opt.label
                }}</text>
              </view>
            </view>
          </view>
        </view>
        <view v-else class="sf-search-assist">
          <view
            :class="[
              'sf-intent-btn',
              'sf-intent-btn--include',
              'sf-intent-btn--full',
              { 'is-active': isSearchQueryActive(searchIntentPlan.trimmed) }
            ]"
            @tap="applySearchInclude(searchIntentPlan.trimmed)"
          >
            <text class="sf-intent-btn-text">{{
              isSearchQueryActive(searchIntentPlan.trimmed)
                ? `✓ 正在搜索「${searchIntentPlan.trimmed}」`
                : `搜索「${searchIntentPlan.trimmed}」相关食谱`
            }}</text>
          </view>
        </view>
      </view>

      <!-- 已选条件条（空时自动隐藏；完整兼容外部页带入的生命阶段/过敏原标签） -->
      <view v-if="activeFilterChips.length > 0" class="sf-active-strip">
        <view class="sf-active-tags">
          <view
            v-for="chip in activeFilterChips"
            :key="chip.key"
            :class="[
              'sf-active-tag',
              chip.kind === 'avoid' ? 'sf-active-tag--allergy' : '',
              chip.kind === 'stage' ? 'sf-active-tag--stage' : ''
            ]"
            @tap="removeActiveFilterChip(chip)"
          >
            <text class="sf-active-tag-text">{{ chip.label }}</text>
            <text class="sf-active-tag-close">×</text>
          </view>
        </view>
        <text class="sf-active-clear" @tap="resetShelfAll()">清空</text>
      </view>
    </view>

        <!-- 食谱列表信息流 -->
    <view class="recipe-list">
      <view
        v-for="recipe in renderedRecipes"
        :key="recipe.id"
        class="recipe-card"
        hover-class="card-hover"
        :hover-start-time="20"
        :hover-stay-time="70"
        @tap="viewRecipe(recipe.id)"
      >
        <!-- 封面图容器 - 使用固定高度容器避免布局问题 -->
        <view class="recipe-cover-wrapper">
          <image
            v-if="recipe.displayCoverUrl"
            class="recipe-cover"
            :src="recipe.displayCoverUrl"
            mode="aspectFill"
            lazy-load
            @error="handleRecipeCoverError(recipe)"
          />
          <view v-else class="recipe-cover placeholder">
            <text class="placeholder-text">{{ (recipe.name && recipe.name.charAt(0)) || '?' }}</text>
          </view>
          <view
            v-if="recipe.displayCoverUrl && resolveCoverBadgeText(recipe)"
            class="recipe-cover-badge-gradient"
          >
            <text class="recipe-cover-title-badge">{{ resolveCoverBadgeText(recipe) }}</text>
          </view>
          <view class="recipe-cover-view-badge" aria-hidden="true">
            <image class="recipe-cover-view-icon" src="/static/ui-icons/view-light.png" mode="aspectFit" />
            <text class="recipe-cover-view-text">{{ formatStatNum(recipe.viewCount) }}</text>
          </view>
        </view>

        <!-- 食谱信息：标题通栏 -> 主要原料 -> 分隔线 + 价格与收藏/加购操作区 -->
        <view class="recipe-info" :id="'info-' + recipe.id">
          <view class="recipe-name-row">
            <view class="recipe-name-wrap">
              <text class="recipe-name">{{ recipe.name || '未命名食谱' }}</text>
            </view>
            <text
              v-if="getHomeRecipeAllergyBadge(recipe)"
              class="recipe-allergy-pill recipe-allergy-pill--hit"
            >含过敏食材</text>
          </view>
          <text
            v-if="getHomeRecipeAllergyBadge(recipe)"
            class="recipe-allergy-sub"
          >{{ getHomeRecipeAllergyBadge(recipe) }}</text>

          <!-- 主要原料 (前6名，命中搜索/肉类水产时高亮并补展示前6外的命中食材) -->
          <view v-if="recipe.items && recipe.items.length > 0" class="ingredients">
            <text class="ingredients-label">主要原料：</text>
            <view class="ingredients-list">
              <template v-for="(seg, sIdx) in recipe.ingredientsView.topSegments" :key="seg.name + '-' + sIdx">
                <text v-if="sIdx > 0" class="ingredients-sep">、</text>
                <text :class="seg.hit ? 'ing-hit' : 'ingredients-item'">{{ seg.name }}</text>
              </template>
              <template v-if="recipe.ingredientsView.extraMatched.length > 0">
                <text class="ing-extra-sep"> · 含 </text>
                <template v-for="(extraName, eIdx) in recipe.ingredientsView.extraMatched" :key="extraName + '-' + eIdx">
                  <text v-if="eIdx > 0" class="ingredients-sep">、</text>
                  <text class="ing-hit">{{ extraName }}</text>
                </template>
              </template>
            </view>
          </view>

          <!-- 成品参考价与收藏合一胶囊/加购操作行（不随参考价异步加载闪烁隐藏） -->
          <view class="recipe-order-row">
            <view class="recipe-price-block">
              <template v-if="referencePriceMap[recipe.id]">
                <text class="recipe-price-label">参考价</text>
                <text class="recipe-price-text">约¥{{ formatReferencePrice(referencePriceMap[recipe.id].priceByRecipeId[recipe.id] ?? referencePriceMap[recipe.id].minPricePer100g) }}/100g</text>
              </template>
              <text v-else class="recipe-price-label">参考价计算中</text>
            </view>
            <view class="recipe-card-icon-actions" @tap.stop>
              <view
                class="card-fav-pill"
                :class="{ 'card-fav-pill--active': isRecipeFavorited(recipe.id) }"
                hover-class="tap-hover"
                @tap.stop="toggleHomeRecipeFavorite(recipe)"
              >
                <image
                  class="card-fav-icon"
                  :src="isRecipeFavorited(recipe.id) ? '/static/ui-icons/favorite-filled.png' : '/static/ui-icons/favorite-outline.png'"
                  mode="aspectFit"
                />
                <text class="card-fav-count">{{ formatStatNum(recipe.favoriteCount) }}</text>
              </view>
              <view
                class="card-icon-btn card-icon-btn--cart"
                :class="{ 'card-icon-btn--cart-added': isRecipeInFreshCart(recipe.id, (recipe as any).seriesId) }"
                hover-class="tap-hover"
                @tap.stop="handleHomeCardCartTap(recipe)"
              >
                <image
                  class="card-icon-img"
                  :src="isRecipeInFreshCart(recipe.id, (recipe as any).seriesId) ? '/static/ui-icons/cart-checked-light.png' : '/static/ui-icons/cart-add.png'"
                  mode="aspectFit"
                />
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- 加载状态 -->
      <view v-if="loading" class="loading-state">
        <text>加载中...</text>
      </view>

      <!-- 没有更多 -->
      <view v-if="!hasMore && recipes.length > 0" class="no-more">
        <text>没有更多了</text>
      </view>

      <!-- 空状态 -->
      <view v-if="recipes.length === 0 && !loading" class="empty-recipe-state">
        <view class="empty-ornament" aria-hidden="true">
          <view class="empty-ornament-inner"></view>
        </view>
        <view class="empty-title">当前组合下没有匹配的食谱</view>
        <view class="empty-subtitle">可删减部分条件，或清空后重选</view>
        <view class="empty-actions">
          <button class="btn-reset" @tap="resetFilters">一键清空筛选</button>
          <button class="btn-reset btn-reset--secondary" @tap="goToCustomRecipe">去定制专属食谱</button>
        </view>
      </view>
      <!-- 空车不占位；有菜时为底部悬浮配餐栏预留安全间距 -->
      <view v-if="freshCartItems.length > 0" class="home-cart-safe-spacer" />
    </view>

    <!-- 方案 A：首页底部导航栏正上方悬浮配餐胶囊（空车自动隐藏） -->
    <view
      v-if="freshCartItems.length > 0 && !showQuickCartSheet && !shelfOpenSheet"
      class="home-cart-capsule"
      @tap="openQuickCartSheet"
    >
      <view class="home-cart-capsule__left">
        <view class="home-cart-capsule__icon-wrap">
          <image class="home-cart-capsule__icon" src="/static/ui-icons/cart-white.png" mode="aspectFit" />
          <text class="home-cart-capsule__badge">{{ freshCartItems.length }}</text>
        </view>
        <view class="home-cart-capsule__copy">
          <text class="home-cart-capsule__title">已选 {{ freshCartItems.length }} 道鲜食</text>
          <text class="home-cart-capsule__sub">点击查看清单 · 每道满 1000g 起做</text>
        </view>
      </view>
      <view class="home-cart-capsule__cta" @tap.stop="goToFreshCartPage">
        <text class="home-cart-capsule__cta-text">去结算 ›</text>
      </view>
    </view>

    <!-- 底部购物车快速清单弹层（弹出时临时隐藏 custom-tab-bar 防止遮挡按钮） -->
    <view v-if="showQuickCartSheet" class="qc-mask" @tap="closeQuickCartSheet">
      <view class="qc-sheet" @tap.stop>
        <view class="qc-handle" />
        <view class="qc-head">
          <view class="qc-head-left">
            <text class="qc-title">鲜食购物车</text>
            <text class="qc-count">已选 {{ freshCartItems.length }} 道</text>
          </view>
          <view class="qc-head-right">
            <text class="qc-clear" @tap="confirmClearQuickCart">清空</text>
            <text class="qc-close" @tap="closeQuickCartSheet">×</text>
          </view>
        </view>
        <scroll-view scroll-y class="qc-list">
          <view
            v-for="cItem in freshCartItems"
            :key="cItem.recipeId"
            class="qc-item"
          >
            <image
              v-if="cItem.coverImageUrl"
              class="qc-item-thumb"
              :src="normalizeImageUrl(cItem.coverImageUrl)"
              mode="aspectFill"
            />
            <view v-else class="qc-item-thumb qc-item-thumb--placeholder">
              <text>{{ cItem.name.slice(0, 1) }}</text>
            </view>
            <view class="qc-item-info">
              <text class="qc-item-name">{{ cItem.name }}</text>
              <text class="qc-item-spec">
                {{ cItem.mode === 'custom' && cItem.packagePlan.length ? '自定义分装规格' : `${cItem.cycleDays}天标准周期` }}
              </text>
            </view>
            <text class="qc-item-remove" @tap="removeQuickCartItem(cItem.recipeId)">移除</text>
          </view>
        </scroll-view>
        <view class="qc-footer">
          <view class="qc-btn-primary" @tap="goToFreshCartPage">
            进入购物车选份量结算
          </view>
        </view>
      </view>
    </view>

    <!-- 食谱橱窗筛选/排序弹层（v-if 挂载，弹起时隐藏底部 tabBar 避免遮挡操作按钮） -->
    <view v-if="shelfOpenSheet" class="sf-mask" @tap="closeShelfSheet">
      <view :class="['sf-sheet', { 'sf-sheet--avoid': shelfOpenSheet === 'avoid' }]" @tap.stop>
        <view class="sf-handle"></view>
        <view class="sf-head">
          <view class="sf-head-copy">
            <text class="sf-title">{{ shelfSheetTitle }}</text>
            <text v-if="shelfSheetSubtitle" class="sf-subtitle">{{ shelfSheetSubtitle }}</text>
          </view>
          <text class="sf-close" @tap="closeShelfSheet">×</text>
        </view>

        <!-- 避开抽屉顶部固定区：抽屉内搜食材 + 已避开汇总 + 狗狗过敏一键避开 & 挑食备注参考 -->
        <view v-if="shelfOpenSheet === 'avoid'" class="sf-avoid-sticky">
          <view class="sf-drawer-search">
            <view class="sf-icon-search sf-icon-search--muted" aria-hidden="true"></view>
            <input
              class="sf-drawer-search-input"
              type="text"
              :value="avoidSheetSearch"
              placeholder="搜食材，如山药、牛肝"
              placeholder-class="sf-search-placeholder"
              @input="onAvoidSheetSearchInput"
            />
            <view v-if="avoidSheetSearch" class="sf-search-clear" @tap="clearAvoidSheetSearch">
              <text>×</text>
            </view>
          </view>

          <view v-if="draftSelectedAvoidChips.length > 0" class="sf-draft-selected">
            <text class="sf-draft-selected-label">已避开({{ draftSelectedAvoidChips.length }})：</text>
            <view
              v-for="chip in visibleDraftSelectedAvoidChips"
              :key="chip.key"
              class="sf-draft-chip"
              @tap="removeDraftAvoidChip(chip)"
            >
              <text>{{ chip.label }}</text>
              <text class="sf-draft-chip-x">×</text>
            </view>
            <view
              v-if="draftSelectedAvoidChips.length > DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT"
              class="sf-draft-toggle"
              @tap="toggleDraftAvoidChipsExpand"
            >
              <text>{{ avoidChipsExpanded ? '收起 ▴' : `展开全部(${draftSelectedAvoidChips.length}) ▾` }}</text>
            </view>
          </view>

          <view v-if="(dogAllergyCards.length > 0 || dogPickyOnlyCards.length > 0) && !avoidSheetSearch.trim()" class="sf-dog-box">
            <template v-if="dogAllergyCards.length > 0">
              <view class="sf-dog-box-head">
                <text class="sf-dog-box-title">按狗狗过敏档案一键避开</text>
                <text
                  v-if="dogAllergyCards.length > 1"
                  class="sf-dog-select-all"
                  @tap="toggleSelectAllAllergicDogs"
                >{{ isAllAllergicDogsSelected ? '取消全选' : '全选' }}</text>
              </view>
              <view class="sf-dog-pills">
                <view
                  v-for="dogCard in dogAllergyCards"
                  :key="dogCard.dogId"
                  :class="['sf-dog-pill', { 'is-on': shelfDraft.draftDogIds.includes(dogCard.dogId) }]"
                  @tap="toggleDraftDogAllergy(dogCard)"
                >
                  <image
                    class="sf-dog-pill-avatar"
                    :src="resolveDogAvatarSrc(dogCard.avatarUrl)"
                    mode="aspectFill"
                  />
                  <text class="sf-dog-pill-name">{{ dogCard.dogName }}</text>
                  <text v-if="dogCard.allergenCount > 0" class="sf-dog-pill-count">{{ dogCard.allergenCount }}项</text>
                  <text v-if="shelfDraft.draftDogIds.includes(dogCard.dogId)" class="sf-dog-pill-check">✓</text>
                </view>
              </view>
              <view
                v-for="dogCard in selectedDraftDogsWithPickyNote"
                :key="'picky-' + dogCard.dogId"
                class="sf-dog-picky"
              >
                <text class="sf-dog-picky-note">{{ dogCard.dogName }}挑食：“{{ dogCard.pickyNote }}”</text>
                <view v-if="dogCard.pickyMatchedFoods.length > 0" class="sf-dog-picky-chips">
                  <view
                    v-for="foodName in dogCard.pickyMatchedFoods"
                    :key="foodName"
                    :class="['sf-picky-quick', { 'is-on': isDraftFoodAvoided(foodName) }]"
                    @tap="toggleDraftPickyQuickFood(foodName)"
                  >
                    <text>{{ isDraftFoodAvoided(foodName) ? `✓ 已避开「${foodName}」` : `+ 避开「${foodName}」` }}</text>
                  </view>
                </view>
              </view>
            </template>

            <view
              v-for="pickyDog in dogPickyOnlyCards"
              :key="pickyDog.dogId"
              :class="['sf-dog-picky', { 'sf-dog-picky--solo': dogAllergyCards.length === 0 }]"
            >
              <text class="sf-dog-picky-note">{{ pickyDog.dogName }}挑食：“{{ pickyDog.pickyNote }}”</text>
              <view v-if="pickyDog.pickyMatchedFoods.length > 0" class="sf-dog-picky-chips">
                <view
                  v-for="foodName in pickyDog.pickyMatchedFoods"
                  :key="foodName"
                  :class="['sf-picky-quick', { 'is-on': isDraftFoodAvoided(foodName) }]"
                  @tap="toggleDraftPickyQuickFood(foodName)"
                >
                  <text>{{ isDraftFoodAvoided(foodName) ? `✓ 已避开「${foodName}」` : `+ 避开「${foodName}」` }}</text>
                </view>
              </view>
            </view>
          </view>
        </view>

        <!-- 排序抽屉：直接点选生效，不需要底部重置/确定栏 -->
        <view v-if="shelfOpenSheet === 'sort'" class="sf-body sf-body--auto sf-sort-body">
          <view
            v-for="opt in sortOptions"
            :key="opt.key"
            :class="['sf-row', 'sf-row--desc', { 'is-on': sortBy === opt.key }]"
            @tap="selectSortOption(opt.key)"
          >
            <view class="sf-row-copy">
              <text class="sf-row-label">{{ opt.label }}</text>
              <text v-if="opt.desc" class="sf-row-desc">{{ opt.desc }}</text>
            </view>
            <view class="sf-check">
              <text v-if="sortBy === opt.key">✓</text>
            </view>
          </view>
        </view>

        <scroll-view
          v-else
          scroll-y
          :class="['sf-body', shelfOpenSheet === 'avoid' ? 'sf-body--tall' : 'sf-body--auto']"
        >
          <!-- 肉类 / 水产：多选（含该肉/鱼贝即算） -->
          <view v-if="shelfOpenSheet === 'protein'" class="sf-protein-wrap">
            <view v-if="shelfOptionsLoading" class="sf-empty">加载中…</view>
            <view v-else-if="shelfOptionsError" class="sf-empty" @tap="loadShelfOptions">加载失败，点此重试</view>
            <template v-else-if="meatProteinOptions.length > 0 || seafoodProteinOptions.length > 0">
              <view v-if="meatProteinOptions.length > 0" class="sf-section-block">
                <text class="sf-section-label">畜禽肉类</text>
                <view class="sf-chips">
                  <view
                    v-for="opt in meatProteinOptions"
                    :key="opt.value"
                    :class="['sf-chip', { 'is-on': shelfDraft.proteinKeys.includes(opt.value) }]"
                    @tap="toggleShelfProtein(opt.value)"
                  >
                    <text>{{ opt.label }}</text>
                    <text class="sf-chip-n">{{ opt.count }}</text>
                  </view>
                </view>
              </view>
              <view v-if="seafoodProteinOptions.length > 0" class="sf-section-block sf-section-block--sep">
                <text class="sf-section-label">鱼贝水产</text>
                <view class="sf-chips">
                  <view
                    v-for="opt in seafoodProteinOptions"
                    :key="opt.value"
                    :class="['sf-chip', { 'is-on': shelfDraft.proteinKeys.includes(opt.value) }]"
                    @tap="toggleShelfProtein(opt.value)"
                  >
                    <text>{{ opt.label }}</text>
                    <text class="sf-chip-n">{{ opt.count }}</text>
                  </view>
                </view>
              </view>
            </template>
            <!-- 兜底：若后端尚未返回新版 proteinOptions，平滑退回 mainProtein -->
            <view v-else-if="shelfOptions.mainProtein.length > 0" class="sf-chips">
              <view
                v-for="opt in shelfOptions.mainProtein"
                :key="opt.value"
                :class="['sf-chip', { 'is-on': shelfDraft.mainProteinNodeIds.includes(opt.value) }]"
                @tap="toggleShelfMain(opt.value)"
              >
                <text>{{ opt.label }}</text>
                <text class="sf-chip-n">{{ opt.count }}</text>
              </view>
            </view>
            <view v-else class="sf-empty">暂无可选</view>
          </view>

          <!-- 特性：5 个合规标签（同时满足） -->
          <view v-else-if="shelfOpenSheet === 'needs'" class="sf-rows">
            <view
              v-for="opt in shelfOptions.needs"
              :key="opt.value"
              :class="['sf-row', 'sf-row--desc', { 'is-on': shelfDraft.needTagIds.includes(opt.value) }]"
              @tap="toggleShelfNeed(opt.value)"
            >
              <view class="sf-row-copy">
                <view class="sf-row-title-line">
                  <text class="sf-row-label">{{ opt.label }}</text>
                  <text class="sf-row-count">{{ opt.count }} 道</text>
                </view>
                <text v-if="getNeedDescription(opt.label)" class="sf-row-desc">{{ getNeedDescription(opt.label) }}</text>
              </view>
              <view class="sf-check">
                <text v-if="shelfDraft.needTagIds.includes(opt.value)">✓</text>
              </view>
            </view>
            <view v-if="shelfOptionsLoading" class="sf-empty">加载中…</view>
            <view v-else-if="shelfOptionsError" class="sf-empty" @tap="loadShelfOptions">加载失败，点此重试</view>
            <view v-else-if="!shelfOptions.needs.length" class="sf-empty">暂无可选</view>
          </view>

          <!-- 双层避开：大类/动物全源整避 + 具体食物精准单选 -->
          <view v-else class="sf-avoid">
            <view v-if="shelfOptionsLoading" class="sf-empty">加载中…</view>
            <view v-else-if="shelfOptionsError" class="sf-empty" @tap="loadShelfOptions">加载失败，点此重试</view>
            <view v-else-if="filteredAvoidGroups.length === 0" class="sf-empty">没找到包含该关键词的食材</view>
            <view v-for="group in filteredAvoidGroups" :key="group.tagId" class="sf-group">
              <view class="sf-group-bar">
                <view class="sf-group-toggle" @tap="toggleAvoidGroupExpand(group.tagId)">
                  <text class="sf-group-arrow">{{ isAvoidGroupExpanded(group.tagId) ? '▼' : '▶' }}</text>
                  <text class="sf-group-name">{{ group.label }}</text>
                  <text class="sf-group-count">{{ group.count }}道</text>
                  <text v-if="countDraftAvoidInGroup(group) > 0" class="sf-group-chosen">已避{{ countDraftAvoidInGroup(group) }}项</text>
                </view>
                <text v-if="group.disabled" class="sf-group-warn">请展开单选</text>
                <view
                  v-else
                  :class="['sf-group-all-btn', { 'is-on': shelfDraft.avoidTagIds.includes(group.tagId) }]"
                  @tap.stop="onShelfGroupTap(group)"
                >
                  <text>{{ shelfDraft.avoidTagIds.includes(group.tagId) ? '✓ 已避整类' : '避开整类' }}</text>
                </view>
              </view>

              <template v-if="isAvoidGroupExpanded(group.tagId)">
                <text v-if="group.rawLabel === '肉类'" class="sf-group-hint">勾选动物会同时避开对应内脏</text>

                <!-- 动物全源/鱼贝大类芯片 -->
                <view v-if="group.filteredSpecies.length > 0" class="sf-chips sf-chips--sub">
                  <view
                    v-for="sp in group.filteredSpecies"
                    :key="sp.tagId"
                    :class="[
                      'sf-chip',
                      'sf-chip--sm',
                      shelfDraft.avoidTagIds.includes(sp.tagId)
                        ? 'is-avoid'
                        : (shelfDraft.avoidTagIds.includes(group.tagId) ? 'is-covered' : '')
                    ]"
                    @tap="toggleShelfAvoidTag(sp.tagId, group.tagId)"
                  >
                    <text>{{ sp.label }}</text>
                    <text class="sf-chip-n">{{ sp.count }}</text>
                  </view>
                </view>

                <!-- 肉类下的具体肉块默认折叠，搜索时自动展开 -->
                <template v-if="group.rawLabel === '肉类' && !avoidSheetSearch.trim()">
                  <view class="sf-meat-cuts-toggle" @tap="toggleExpandedMeatCuts">
                    <text>{{ expandedMeatCuts ? '收起具体部位 ▴' : '按具体部位避开 ▾' }}</text>
                  </view>
                  <view v-if="expandedMeatCuts && group.filteredItems.length > 0" class="sf-chips sf-chips--sub">
                    <view
                      v-for="food in group.filteredItems"
                      :key="food.name"
                      :class="['sf-chip', 'sf-chip--sm', getFoodAvoidChipClass(food)]"
                      @tap="onAvoidFoodChipTap(food)"
                    >
                      <text>{{ food.name }}</text>
                      <text class="sf-chip-n">{{ shelfOptions.total > 0 && food.count >= shelfOptions.total ? '全含' : food.count }}</text>
                    </view>
                  </view>
                </template>
                <view v-else-if="group.filteredItems.length > 0" class="sf-chips sf-chips--sub">
                  <view
                    v-for="food in group.filteredItems"
                    :key="food.name"
                    :class="['sf-chip', 'sf-chip--sm', getFoodAvoidChipClass(food)]"
                    @tap="onAvoidFoodChipTap(food)"
                  >
                    <text>{{ food.name }}</text>
                    <text class="sf-chip-n">{{ shelfOptions.total > 0 && food.count >= shelfOptions.total ? '全含' : food.count }}</text>
                  </view>
                </view>
              </template>
              <text v-else-if="group.items.length > 0" class="sf-group-examples">
                含：{{ group.items.slice(0, 6).map((i) => i.name).join('、') }}{{ group.items.length > 6 ? ` 等 ${group.items.length} 种` : '' }}
              </text>
            </view>
          </view>
        </scroll-view>

        <view v-if="shelfOpenSheet !== 'sort'" class="sf-actions">
          <view class="sf-btn sf-btn--ghost" @tap="resetShelfDraft">{{ shelfResetBtnText }}</view>
          <view :class="['sf-btn', 'sf-btn--primary', { 'sf-btn--warn': shelfPreviewEmpty }]" @tap="applyShelfDraft">{{ shelfPrimaryText }}</view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, computed } from 'vue'
import { fetchTastingPacks } from '../../api/tastingPack'
import { onLoad, onShow, onHide, onPullDownRefresh, onReachBottom } from '@dcloudio/uni-app'
import { AUTH_EXPIRED_EVENT, request, getToken, getFavoriteIds, addFavorite as apiAddFavorite, removeFavorite as apiRemoveFavorite } from '../../utils/api'
import {
  addFreshCartItem,
  clearFreshCart,
  getFreshCart,
  removeFreshCartItem,
  type FreshCartItem,
} from '../../utils/fresh-cart'
import { fetchUnreadMessageCount } from '@/api/messages'
import { fetchPublicConfig } from '@/api/custom-recipe'
import { formatAmount } from '@/utils/custom-recipe-order'
import { storeUnreadMessageCount } from '@/utils/unread-message-badge'
import { getRecipeCoverImageUrl, isKnownStaleRecipeCoverUrl, normalizeImageUrl } from '../../utils/config'
import { resolveDogProfileEntryRoute } from '../../utils/dog-profile-form'
import { resolveDogAvatarSrc } from '../../utils/dog-avatar'
import { refreshCurrentTabBar } from '../../utils/tabbar'
import { setCurrentTabBarHidden } from '../../utils/tabbar'
import { trackFunnelEvent } from '../../utils/funnel'
import { trackShareAction, trackTelemetryEvent } from '../../utils/telemetry'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { resolveCoverBadgeText } from '../../utils/cover-badge'
import { dogApi } from '../../api/dogs'
import { fetchVaccineReminderSummaryWithFeatureCheck } from '../../utils/vaccine-reminder'
import type { DogVaccineReminderSummary } from '../../domain/vaccine/types'
import { getLifeStageLabel } from '../../utils/label-mapping'
import {
  confirmAllergyModal,
  matchAllergenAvoidTagIds,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match'
import {
  SHOWCASE_HOT_SEARCH_TERMS,
  SHOWCASE_NEED_DESCRIPTIONS,
  SHOWCASE_SORT_OPTIONS,
  applyShowcaseSearchAvoidFood,
  applyShowcaseSearchAvoidTag,
  applyShowcaseSearchIncludeFood,
  applyShowcaseSearchIncludeTag,
  buildCardIngredientSegments,
  extractPickyMatchedFoods,
  findCoveringAvoidReason,
  normalizePersistedShowcaseAvoid,
  pruneCoveredFoodNames,
  reconcileShowcaseIncludesWithShelfFilters,
  resolveEffectiveDogExcludeNames,
  resolveSearchIntentPlan,
  type AvoidFoodItemOption,
  type AvoidGroupOption,
  type ProteinFilterOption,
  type SearchIntentAvoidOption,
  type SearchIntentIncludeOption,
  type SearchIntentTagCandidate,
  type ShowcaseSearchFilterSnapshot,
  type ShowcaseSortKey,
} from '../../utils/showcase-filter'
import { CURRENT_SHARE_CONFIG } from '@/config/share.config'

interface RecipeItem {
  ingredientId: string
  name: string
  ratio: number
}

interface Recipe {
  id: string
  name: string
  version: number
  status: string
  energyDensityKcalPerKg: number
  coverImageUrl?: string
  displayCoverUrl?: string
  coverTitle?: string
  /** 系列级封面角标（合规词表，最多 2 个） */
  coverBadges?: string[]
  targetHealthTags: string[]
  applicableLifeStages: string[]
  items: RecipeItem[]
  /** 全部原料名称（含食材与补剂），用于卡片过敏提示与加购核查 */
  ingredientNames?: string[]
  /** 防空白保护生效时，制作环节将自动替换为安全替代品的补剂名称 */
  autoSwitchedSupplementNames?: string[]
  /** 命中搜索词或肉类/水产筛选的具体食物原料名 */
  matchedIngredients?: string[]
  /** 参考价缓存值（按价格排序或命中缓存时直出） */
  referencePricePer100g?: number
  viewCount?: number
  favoriteCount?: number
  diyGenCount?: number
  matchScore?: number
  matchStars?: number
  matchReasons?: string[]
  dailyIntakeG?: number | null
  section?: string
}

// 筛选选项类型
interface FilterOption {
  value: string
  label: string
  count: number
}

interface IngredientGroup {
  category: string
  ingredients: Array<{ ids: string[]; name: string }>
}

interface FilterOptions {
  lifeStages: FilterOption[]
  healthTags: FilterOption[]
  ingredientTags: FilterOption[]
  ingredientGroups: IngredientGroup[]
}

// 筛选状态
interface FilterState {
  selectedLifeStages: string[]
  selectedHealthTags: string[]
  excludedIngredientTags: string[]
  excludedIngredients: string[]
}

// 登录状态
const isLoggedIn = ref(false)
const showLoginBanner = ref(true)
const homeHeaderBgImageUrl = ref('')
const HOME_RECIPE_STATS_DIRTY_KEY = 'home_recipe_stats_dirty'
const RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY = 'home_recipe_cover_original_only_urls_v2'

// 狗狗列表
const dogs = ref<any[]>([])

// 鲜食购物车与收藏状态
const freshCartItems = ref<FreshCartItem[]>([])
const showQuickCartSheet = ref(false)
const favoriteRecipeIds = ref<Set<string>>(new Set())
const favoriteBusyMap = ref<Record<string, boolean>>({})

function syncHomeFreshCart() {
  freshCartItems.value = getFreshCart()
}

function isRecipeInFreshCart(recipeId: string, seriesId?: string | null): boolean {
  return freshCartItems.value.some(
    (it) =>
      it.recipeId === recipeId ||
      it.baseRecipeId === recipeId ||
      (Boolean(seriesId) && it.seriesId === seriesId),
  )
}

function isRecipeFavorited(recipeId: string): boolean {
  return favoriteRecipeIds.value.has(recipeId)
}

async function syncHomeFavoriteIds() {
  if (!getToken()) {
    favoriteRecipeIds.value = new Set()
    return
  }
  const { recipeIds, businessRecipeIds } = await getFavoriteIds()
  favoriteRecipeIds.value = new Set([...recipeIds, ...businessRecipeIds])
}

async function toggleHomeRecipeFavorite(recipe: Recipe) {
  if (!getToken()) {
    uni.showModal({
      title: '请先登录',
      content: '登录后即可收藏心仪食谱，随时在「我的」中查看',
      confirmText: '去登录',
      success: (res) => {
        if (res.confirm) {
          uni.navigateTo({ url: '/pages/login/index' })
        }
      },
    })
    return
  }
  if (favoriteBusyMap.value[recipe.id]) return
  favoriteBusyMap.value = { ...favoriteBusyMap.value, [recipe.id]: true }
  const currentlyFav = isRecipeFavorited(recipe.id)
  const nextSet = new Set(favoriteRecipeIds.value)
  if (currentlyFav) {
    nextSet.delete(recipe.id)
  } else {
    nextSet.add(recipe.id)
  }
  favoriteRecipeIds.value = nextSet

  try {
    if (currentlyFav) {
      await apiRemoveFavorite(recipe.id)
      recipe.favoriteCount = Math.max(0, Number(recipe.favoriteCount || 0) - 1)
      uni.showToast({ title: '已取消收藏', icon: 'none' })
    } else {
      await apiAddFavorite(recipe.id)
      recipe.favoriteCount = Number(recipe.favoriteCount || 0) + 1
      uni.showToast({ title: '已收藏食谱', icon: 'none' })
    }
  } catch (err: any) {
    // 回滚状态
    void syncHomeFavoriteIds()
    uni.showToast({ title: err?.message || '操作失败', icon: 'none' })
  } finally {
    const copy = { ...favoriteBusyMap.value }
    delete copy[recipe.id]
    favoriteBusyMap.value = copy
  }
}

function openQuickCartSheet() {
  syncHomeFreshCart()
  showQuickCartSheet.value = true
  setCurrentTabBarHidden(true)
}

function closeQuickCartSheet() {
  showQuickCartSheet.value = false
  setCurrentTabBarHidden(false)
}

function getHomeRecipeAllergyConflicts(recipe: Recipe): Array<{ dogName: string; ingredients: string[] }> {
  if (!dogAllergyCards.value.length) return []
  const names =
    Array.isArray(recipe.ingredientNames) && recipe.ingredientNames.length > 0
      ? recipe.ingredientNames
      : (recipe.items || []).map((item) => item.name).filter(Boolean)
  if (!names.length) return []
  const autoSwitchedSet = new Set(
    (recipe.autoSwitchedSupplementNames || []).map((s) => String(s || '').trim()).filter(Boolean),
  )
  const conflicts: Array<{ dogName: string; ingredients: string[] }> = []
  for (const card of dogAllergyCards.value) {
    const res = matchRecipeAllergens(names, card.profile)
    const remaining = res.matchedIngredients.filter((ing) => !autoSwitchedSet.has(ing))
    if (remaining.length > 0) {
      conflicts.push({
        dogName: card.dogName,
        ingredients: remaining,
      })
    }
  }
  return conflicts
}

function getHomeRecipeAllergyBadge(recipe: Recipe): string {
  const conflicts = getHomeRecipeAllergyConflicts(recipe)
  if (!conflicts.length) return ''
  const dogNames = conflicts.map((c) => c.dogName).slice(0, 2).join('、')
  const suffix = conflicts.length > 2 ? '等' : ''
  const allIngs = Array.from(new Set(conflicts.flatMap((c) => c.ingredients))).slice(0, 3)
  return `可能不适合${dogNames}${suffix}（含${allIngs.join('、')}）`
}

async function handleHomeCardCartTap(recipe: Recipe) {
  // 已加购时再次点击唤起底部购物车快速清单，不做静默删菜，防手滑误删
  if (isRecipeInFreshCart(recipe.id, (recipe as any).seriesId)) {
    openQuickCartSheet()
    return
  }
  const conflicts = getHomeRecipeAllergyConflicts(recipe)
  if (conflicts.length > 0) {
    const summary = conflicts
      .slice(0, 2)
      .map((c) => `${c.dogName}对${c.ingredients.slice(0, 3).join('、')}过敏`)
      .join('；')
    const confirmed = await confirmAllergyModal({
      title: '含过敏食材提醒',
      content: `含档案过敏食材（${summary}），确认仍要加购吗？`,
      confirmText: '确认加购',
      cancelText: '先不加',
    })
    if (!confirmed) return
  }
  const result = addFreshCartItem({
    recipeId: recipe.id,
    baseRecipeId: String((recipe as any).recipeId || recipe.id),
    seriesId: (recipe as any).seriesId || null,
    name: recipe.name,
    coverImageUrl: recipe.coverImageUrl || recipe.displayCoverUrl || null,
    energyDensityKcalPerKg: recipe.energyDensityKcalPerKg,
    mode: 'cycle',
    cycleDays: 7,
    packagePlan: [],
  })
  if (result.reachedLimit) {
    uni.showToast({ title: '购物车最多添加 12 道食谱', icon: 'none' })
    return
  }
  freshCartItems.value = result.items
  uni.showToast({ title: '已加入鲜食购物车', icon: 'none' })
}

function removeQuickCartItem(recipeId: string) {
  freshCartItems.value = removeFreshCartItem(recipeId)
  if (freshCartItems.value.length === 0) {
    closeQuickCartSheet()
  }
}

function confirmClearQuickCart() {
  uni.showModal({
    title: '清空购物车',
    content: '确认清空鲜食购物车里的全部食谱吗？',
    confirmColor: '#1e3a2f',
    success: (res) => {
      if (res.confirm) {
        clearFreshCart()
        freshCartItems.value = []
        closeQuickCartSheet()
      }
    },
  })
}

function goToFreshCartPage() {
  closeQuickCartSheet()
  uni.navigateTo({ url: '/pages/fresh-cart/index' })
}

// 食谱数据
const customRecipeFee = ref<number | null>(null)
const customRecipeFeeText = computed(() =>
  customRecipeFee.value !== null
    ? `¥${formatAmount(customRecipeFee.value)}`
    : '',
)

async function loadCustomRecipeFee() {
  try {
    const config = await fetchPublicConfig()
    const fee = Number(config?.feeAmount)
    if (Number.isFinite(fee) && fee > 0) customRecipeFee.value = fee
  } catch {
    // 首页价格拿不到不阻塞其它内容；不显示即可
  }
}

const recipes = ref<Recipe[]>([])
const loading = ref(false)
const hasMore = ref(true)
const totalCount = ref(0)
const currentPage = ref(1)
const pageSize = 10
// 参考价（每100g、已含运费）：由后端参考价接口自动计算，接口未就绪时留空不展示。
// 卡片优先显示"这张卡自己那个生命阶段"的价（priceByRecipeId），拿不到再退回全阶段最低价。
const referencePriceMap = ref<
  Record<string, { minPricePer100g: number; priceByRecipeId: Record<string, number> }>
>({})
// 参考价请求代次：刷新时自增，用来丢弃「刷新前发出、刷新后才回来」的旧响应
let referencePriceRequestSeq = 0
const INITIAL_RECIPE_RENDER_COUNT = 3
const INITIAL_RECIPE_RENDER_DELAY_MS = 300
const STALE_RECIPE_COVER_REVEAL_DELAY_MS = 1500
const recipeCoverOriginalOnlyMap = ref<Record<string, boolean>>({})
const hasMountedHome = ref(false)
const visibleRecipesCount = ref(pageSize)


let recipeRenderRevealTimer: ReturnType<typeof setTimeout> | null = null
let recipeLoadTimeout: ReturnType<typeof setTimeout> | null = null
let staleRecipeCoverRevealTimer: ReturnType<typeof setTimeout> | null = null
let customerServiceRouteHandled = false

// 筛选相关
const filterOptions = ref<FilterOptions>({
  lifeStages: [],
  healthTags: [],
  ingredientTags: [],
  ingredientGroups: []
})
const filterState = ref<FilterState>({
  selectedLifeStages: [],
  selectedHealthTags: [],
  excludedIngredientTags: [],
  excludedIngredients: []
})
// 2026-12-30：重进小程序只持久化「避开」清单，临时搜索/排序/肉类/特性每次重进自动复位
const LEGACY_SHELF_FILTER_STORAGE_KEY = 'home_shelf_filters_v1'
const SHELF_AVOID_STORAGE_KEY = 'home_shelf_avoid_v2'
const HOME_PENDING_LIFE_STAGE_FILTER_KEY = 'home_pending_life_stage_filter'
const HOME_PENDING_AVOID_ALLERGEN_KEY = 'home_pending_avoid_allergen_filter'

interface ShelfFilters {
  proteinKeys: string[]
  mainProteinNodeIds: string[]
  needTagIds: string[]
  avoidTagIds: string[]
  includeIngredientNames: string[]
  includeTagIds: string[]
}

const persistedExcludedIngredientNames = ref<string[]>([])

function readPersistedAvoid(): { avoidTagIds: string[]; excludedIngredientNames: string[] } {
  try {
    const savedV2 = uni.getStorageSync(SHELF_AVOID_STORAGE_KEY)
    if (savedV2 && typeof savedV2 === 'object') {
      return normalizePersistedShowcaseAvoid(savedV2)
    }
    // 兼容迁移旧版：仅迁移 avoidTagIds，丢弃旧版残留的正向筛选，避免误伤老用户
    const legacy = uni.getStorageSync(LEGACY_SHELF_FILTER_STORAGE_KEY)
    if (legacy && typeof legacy === 'object') {
      return normalizePersistedShowcaseAvoid({ avoidTagIds: legacy.avoidTagIds })
    }
    return { avoidTagIds: [], excludedIngredientNames: [] }
  } catch {
    return { avoidTagIds: [], excludedIngredientNames: [] }
  }
}

const initialAvoid = readPersistedAvoid()
persistedExcludedIngredientNames.value = initialAvoid.excludedIngredientNames

const newFilters = ref<ShelfFilters>({
  proteinKeys: [],
  mainProteinNodeIds: [],
  needTagIds: [],
  avoidTagIds: [...initialAvoid.avoidTagIds],
  includeIngredientNames: [],
  includeTagIds: [],
})
const searchExpanded = ref(false)
const searchInputText = ref('')
const searchQuery = ref('')
const sortBy = ref<ShowcaseSortKey>('newest')
const sortOptions = SHOWCASE_SORT_OPTIONS
const hotSearchTerms = SHOWCASE_HOT_SEARCH_TERMS

const pendingLifeStageLabel = ref('')
const pendingAvoidAllergenLabel = ref('')
const pendingAvoidAllergenTerms = ref<string[]>([])
const pendingAvoidAddedTagIds = ref<string[]>([])

const activeLifeStageFilterLabel = computed(() => {
  const stage = filterState.value.selectedLifeStages[0]
  if (!stage) return ''
  return pendingLifeStageLabel.value || getLifeStageLabel(stage)
})

const currentSortOption = computed(
  () => sortOptions.find((o) => o.key === sortBy.value) || sortOptions[0],
)

let pendingShelfRefresh = false
let recipeRequestSeq = 0
let allergenSuggestionSeq = 0

type ShelfSheetKey = 'protein' | 'needs' | 'avoid' | 'sort'

interface ShelfFilterOption {
  value: string
  label: string
  count: number
  parentId?: string | null
}

interface ShelfFilterOptions {
  mainProtein: ShelfFilterOption[]
  proteinOptions: ProteinFilterOption[]
  needs: ShelfFilterOption[]
  avoid: ShelfFilterOption[]
  avoidGroups: AvoidGroupOption[]
  total: number
}

interface ShelfDrawerState {
  proteinKeys: string[]
  mainProteinNodeIds: string[]
  needTagIds: string[]
  avoidTagIds: string[]
  draftDogIds: string[]
  draftAvoidSources: Record<string, string[]>
}

interface ShelfFilterState extends ShelfDrawerState {
  includeIngredientNames: string[]
  includeTagIds: string[]
}

interface DogAllergyCard {
  dogId: string
  dogName: string
  avatarUrl?: string
  allergenCount: number
  allergenLabels: string[]
  matchedTagIds: string[]
  matchedIngredientNames: string[]
  pickyNote: string
  pickyMatchedFoods: string[]
  profile: DogAllergenProfile
}

interface ActiveFilterChip {
  key: string
  label: string
  kind: 'pos' | 'avoid' | 'stage'
  type:
    | 'stage'
    | 'search'
    | 'includeFood'
    | 'includeTag'
    | 'protein'
    | 'mainProtein'
    | 'need'
    | 'avoidTag'
    | 'avoidFood'
    | 'pendingAllergen'
  value: string
}

interface DraftAvoidChip {
  key: string
  label: string
  type: 'tag' | 'food'
  value: string
}

const shelfOptions = reactive<ShelfFilterOptions>({
  mainProtein: [],
  proteinOptions: [],
  needs: [],
  avoid: [],
  avoidGroups: [],
  total: 0
})

const shelfSelected = reactive<ShelfFilterState>({
  proteinKeys: [],
  mainProteinNodeIds: [],
  needTagIds: [],
  avoidTagIds: [...initialAvoid.avoidTagIds],
  includeIngredientNames: [],
  includeTagIds: [],
  draftDogIds: [],
  draftAvoidSources: {},
})

const shelfDraft = reactive<ShelfDrawerState>({
  proteinKeys: [],
  mainProteinNodeIds: [],
  needTagIds: [],
  avoidTagIds: [],
  draftDogIds: [],
  draftAvoidSources: {},
})

const shelfOpenSheet = ref<ShelfSheetKey | null>(null)
const shelfPreviewTotal = ref<number | null>(null)
const shelfOptionsLoading = ref(false)
const shelfOptionsError = ref(false)
const avoidSheetSearch = ref('')
const avoidChipsExpanded = ref(false)
const DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT = 4
const expandedAvoidGroupIds = ref<Set<string>>(new Set())
const expandedMeatCuts = ref(false)
const dogAllergyCards = ref<DogAllergyCard[]>([])
const dogPickyOnlyCards = ref<
  Array<{
    dogId: string
    dogName: string
    pickyNote: string
    pickyMatchedFoods: string[]
  }>
>([])
let shelfPreviewTimer: ReturnType<typeof setTimeout> | null = null
let shelfPreviewSeq = 0

const meatProteinOptions = computed(() =>
  shelfOptions.proteinOptions.filter((o) => o.group === 'meat'),
)
const seafoodProteinOptions = computed(() =>
  shelfOptions.proteinOptions.filter((o) => o.group === 'seafood'),
)

const allFoodNames = computed(() => {
  const names = new Set<string>()
  for (const g of shelfOptions.avoidGroups) {
    for (const item of g.items) names.add(item.name)
  }
  for (const name of Object.keys(ingredientNameToIds.value)) {
    names.add(name)
  }
  return Array.from(names)
})

const shelfSheetTitle = computed(() => {
  if (shelfOpenSheet.value === 'protein') return '肉类 / 水产'
  if (shelfOpenSheet.value === 'needs') return '食谱特性'
  if (shelfOpenSheet.value === 'sort') return '食谱排序'
  return '要避开什么食材？'
})

const shelfSheetSubtitle = computed(() => {
  if (shelfOpenSheet.value === 'protein') {
    return '可多选，含任一所选即展示'
  }
  if (shelfOpenSheet.value === 'needs') {
    return '可多选，同时满足所选特性'
  }
  return ''
})

const shelfResetBtnText = computed(() =>
  shelfOpenSheet.value === 'avoid' ? '重置避开' : '重置',
)

const shelfPreviewEmpty = computed(
  () => shelfPreviewTotal.value !== null && shelfPreviewTotal.value === 0,
)

const shelfPrimaryText = computed(() => {
  const total = shelfPreviewTotal.value
  if (total === null) return shelfOpenSheet.value === 'avoid' ? '确认避开' : '查看结果'
  if (shelfOpenSheet.value === 'avoid') {
    return total > 0 ? `确认避开（还剩 ${total} 道）` : '暂无匹配（0 道）'
  }
  return `查看 ${total} 道食谱`
})

function getNeedDescription(label: string): string {
  return SHOWCASE_NEED_DESCRIPTIONS[label] || ''
}

function getProteinLabelByKey(key: string): string {
  const opt = shelfOptions.proteinOptions.find((o) => o.value === key)
  if (opt) return opt.label
  return key.replace(/^(meat|seafood):/, '')
}

function getAvoidTagDisplayLabel(tagId: string): { label: string; isGroup: boolean } {
  for (const g of shelfOptions.avoidGroups) {
    if (g.tagId === tagId) return { label: g.label, isGroup: true }
    const sp = g.species.find((s) => s.tagId === tagId)
    if (sp) return { label: sp.rawLabel, isGroup: false }
  }
  const opt = shelfOptions.avoid.find((o) => o.value === tagId)
  return { label: opt?.label || tagId, isGroup: Boolean(opt && !opt.parentId) }
}

const proteinPillText = computed(() => {
  if (shelfSelected.proteinKeys.length > 0) {
    const first = getProteinLabelByKey(shelfSelected.proteinKeys[0])
    return shelfSelected.proteinKeys.length === 1
      ? first
      : `${first}+${shelfSelected.proteinKeys.length - 1}`
  }
  if (shelfSelected.mainProteinNodeIds.length > 0) {
    const first =
      shelfOptions.mainProtein.find(
        (o) => o.value === shelfSelected.mainProteinNodeIds[0],
      )?.label || '已选'
    return shelfSelected.mainProteinNodeIds.length === 1
      ? first
      : `${first}+${shelfSelected.mainProteinNodeIds.length - 1}`
  }
  return '肉类/水产'
})

const needsPillText = computed(() => {
  const ids = shelfSelected.needTagIds
  if (!ids.length) return '特性'
  if (ids.length === 1) {
    return shelfOptions.needs.find((o) => o.value === ids[0])?.label || '特性 1'
  }
  return `特性 ${ids.length}`
})

const hasActiveSearchFilter = computed(
  () =>
    Boolean(searchQuery.value.trim()) ||
    shelfSelected.includeIngredientNames.length > 0 ||
    shelfSelected.includeTagIds.length > 0,
)

const searchIntentPlan = computed(() =>
  resolveSearchIntentPlan(
    searchInputText.value,
    shelfOptions.avoidGroups,
    shelfOptions.total,
    4,
    shelfOptions.proteinOptions,
  ),
)

const activeDraftDogAllergies = computed(() =>
  dogAllergyCards.value.filter((d) => shelfDraft.draftDogIds.includes(d.dogId)),
)

const selectedDraftDogsWithPickyNote = computed(() =>
  activeDraftDogAllergies.value.filter((d) => Boolean(d.pickyNote)),
)

const isAllAllergicDogsSelected = computed(
  () =>
    dogAllergyCards.value.length > 0 &&
    dogAllergyCards.value.every((d) => shelfDraft.draftDogIds.includes(d.dogId)),
)

const visibleDraftSelectedAvoidChips = computed<DraftAvoidChip[]>(() => {
  if (
    avoidChipsExpanded.value ||
    draftSelectedAvoidChips.value.length <= DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT
  ) {
    return draftSelectedAvoidChips.value
  }
  return draftSelectedAvoidChips.value.slice(0, DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT)
})

function toggleDraftAvoidChipsExpand(): void {
  avoidChipsExpanded.value = !avoidChipsExpanded.value
}

function cloneAvoidSources(
  sources: Record<string, string[]>,
): Record<string, string[]> {
  const next: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(sources)) {
    if (Array.isArray(list) && list.length > 0) {
      next[k] = [...list]
    }
  }
  return next
}

function formatAvoidSourcePrefix(key: string): string {
  const dogIds = shelfSelected.draftAvoidSources[key]
  if (!Array.isArray(dogIds) || dogIds.length === 0) return '避开：'
  const names = Array.from(
    new Set(
      dogIds
        .map((id) => dogAllergyCards.value.find((d) => d.dogId === id)?.dogName || '')
        .filter(Boolean),
    ),
  )
  if (names.length === 0) return '避开：'
  if (names.length === 1) return `${names[0]}过敏：`
  if (names.length === 2) return `${names[0]}、${names[1]}过敏：`
  return `${names[0]}等${names.length}只过敏：`
}

function addSourceDog(
  sources: Record<string, string[]>,
  key: string,
  dogId: string,
): void {
  const current = sources[key] || []
  if (!current.includes(dogId)) {
    sources[key] = [...current, dogId]
  }
}

const filteredAvoidGroups = computed(() => {
  const sq = avoidSheetSearch.value.trim().toLowerCase()
  return shelfOptions.avoidGroups
    .map((group) => {
      if (!sq) {
        return {
          ...group,
          filteredSpecies: group.species,
          filteredItems: group.items,
        }
      }
      const groupHit =
        group.label.toLowerCase().includes(sq) ||
        group.rawLabel.toLowerCase().includes(sq)
      const filteredSpecies = groupHit
        ? group.species
        : group.species.filter(
            (sp) =>
              sp.label.toLowerCase().includes(sq) ||
              sp.rawLabel.toLowerCase().includes(sq),
          )
      const filteredItems = groupHit
        ? group.items
        : group.items.filter((item) => item.name.toLowerCase().includes(sq))
      return {
        ...group,
        filteredSpecies,
        filteredItems,
      }
    })
    .filter(
      (g) =>
        !sq ||
        g.label.toLowerCase().includes(sq) ||
        g.rawLabel.toLowerCase().includes(sq) ||
        g.filteredSpecies.length > 0 ||
        g.filteredItems.length > 0,
    )
})

const draftSelectedAvoidChips = computed<DraftAvoidChip[]>(() => {
  const chips: DraftAvoidChip[] = []
  for (const tagId of shelfDraft.avoidTagIds) {
    const info = getAvoidTagDisplayLabel(tagId)
    chips.push({
      key: `tag:${tagId}`,
      label: info.label,
      type: 'tag',
      value: tagId,
    })
  }
  for (const name of getDraftExcludedIngredientNames()) {
    chips.push({
      key: `food:${name}`,
      label: name,
      type: 'food',
      value: name,
    })
  }
  return chips
})

const activeFilterChips = computed<ActiveFilterChip[]>(() => {
  const chips: ActiveFilterChip[] = []
  if (activeLifeStageFilterLabel.value) {
    chips.push({
      key: 'stage',
      label: `适用：${activeLifeStageFilterLabel.value}`,
      kind: 'stage',
      type: 'stage',
      value: filterState.value.selectedLifeStages[0] || '',
    })
  }
  if (searchQuery.value.trim()) {
    const trimmedSearch = searchQuery.value.trim()
    chips.push({
      key: 'search',
      label: `搜：${trimmedSearch}`,
      kind: 'pos',
      type: 'search',
      value: trimmedSearch,
    })
  }
  for (const foodName of shelfSelected.includeIngredientNames) {
    chips.push({
      key: `include-food:${foodName}`,
      label: `含食材：${foodName}`,
      kind: 'pos',
      type: 'includeFood',
      value: foodName,
    })
  }
  for (const tagId of shelfSelected.includeTagIds) {
    const info = getAvoidTagDisplayLabel(tagId)
    chips.push({
      key: `include-tag:${tagId}`,
      label: info.isGroup ? `含整类：${info.label}` : `含：${info.label}`,
      kind: 'pos',
      type: 'includeTag',
      value: tagId,
    })
  }
  for (const pKey of shelfSelected.proteinKeys) {
    chips.push({
      key: `protein:${pKey}`,
      label: `含：${getProteinLabelByKey(pKey)}`,
      kind: 'pos',
      type: 'protein',
      value: pKey,
    })
  }
  for (const nodeId of shelfSelected.mainProteinNodeIds) {
    const label =
      shelfOptions.mainProtein.find((o) => o.value === nodeId)?.label || nodeId
    chips.push({
      key: `main:${nodeId}`,
      label: `含：${label}`,
      kind: 'pos',
      type: 'mainProtein',
      value: nodeId,
    })
  }
  for (const needId of shelfSelected.needTagIds) {
    const label =
      shelfOptions.needs.find((o) => o.value === needId)?.label || needId
    chips.push({
      key: `need:${needId}`,
      label,
      kind: 'pos',
      type: 'need',
      value: needId,
    })
  }
  if (
    pendingAvoidAllergenLabel.value &&
    (filterState.value.excludedIngredients.length > 0 ||
      shelfSelected.avoidTagIds.length > 0)
  ) {
    chips.push({
      key: 'pending-allergen',
      label: `避开过敏：${pendingAvoidAllergenLabel.value}`,
      kind: 'avoid',
      type: 'pendingAllergen',
      value: pendingAvoidAllergenLabel.value,
    })
  } else {
    for (const tagId of shelfSelected.avoidTagIds) {
      const info = getAvoidTagDisplayLabel(tagId)
      const prefix = formatAvoidSourcePrefix(`tag:${tagId}`)
      chips.push({
        key: `avoid-tag:${tagId}`,
        label: `${prefix}${info.label}`,
        kind: 'avoid',
        type: 'avoidTag',
        value: tagId,
      })
    }
    for (const name of getExcludedIngredientNames()) {
      const prefix = formatAvoidSourcePrefix(`food:${name}`)
      chips.push({
        key: `avoid-food:${name}`,
        label: `${prefix}${name}`,
        kind: 'avoid',
        type: 'avoidFood',
        value: name,
      })
    }
    if (
      shelfSelected.draftDogIds.length > 0 &&
      Object.keys(shelfSelected.draftAvoidSources).length === 0 &&
      resolveDogExcludeIngredientNames(shelfSelected.draftDogIds).length > 0
    ) {
      const selectedNames = shelfSelected.draftDogIds
        .map((id) => dogAllergyCards.value.find((d) => d.dogId === id)?.dogName || '')
        .filter(Boolean)
      const targetName =
        selectedNames.length > 1
          ? `${selectedNames[0]}等${selectedNames.length}只`
          : selectedNames[0] || '狗狗'
      chips.push({
        key: 'dog-allergen-only',
        label: `避开${targetName}过敏项`,
        kind: 'avoid',
        type: 'pendingAllergen',
        value: shelfSelected.draftDogIds.join(','),
      })
    }
  }
  return chips
})

function shelfSelectionCount(key: ShelfSheetKey): number {
  if (key === 'protein') {
    return (
      shelfSelected.proteinKeys.length + shelfSelected.mainProteinNodeIds.length
    )
  }
  if (key === 'needs') return shelfSelected.needTagIds.length
  if (key === 'avoid') {
    const baseCount =
      shelfSelected.avoidTagIds.length + getExcludedIngredientNames().length
    if (
      baseCount === 0 &&
      shelfSelected.draftDogIds.length > 0 &&
      resolveDogExcludeIngredientNames(shelfSelected.draftDogIds).length > 0
    ) {
      return 1
    }
    return baseCount
  }
  return sortBy.value !== 'newest' ? 1 : 0
}

function shelfHasSelection(key: ShelfSheetKey): boolean {
  return shelfSelectionCount(key) > 0
}

function resolveDogExcludeIngredientNames(targetDogIds: string[]): string[] {
  if (!targetDogIds.length) return []
  const targetSet = new Set(targetDogIds)
  const rawNames = dogAllergyCards.value
    .filter((card) => targetSet.has(card.dogId))
    .flatMap((card) => card.matchedIngredientNames || [])
  return resolveEffectiveDogExcludeNames(rawNames, {
    includeIngredientNames: shelfSelected.includeIngredientNames,
    includeTagIds: shelfSelected.includeTagIds,
    proteinKeys: shelfSelected.proteinKeys,
    avoidGroups: shelfOptions.avoidGroups,
    proteinOptions: shelfOptions.proteinOptions,
  })
}

function buildShelfParams(
  filters: Pick<
    ShelfFilterState,
    'proteinKeys' | 'mainProteinNodeIds' | 'needTagIds' | 'avoidTagIds'
  >,
  excludedIngredientIds: string[] = filterState.value.excludedIngredients,
  targetDogIds: string[] = shelfSelected.draftDogIds,
): Record<string, string> {
  const params: Record<string, string> = {}
  if (filters.proteinKeys.length) {
    params.proteinKeys = filters.proteinKeys.join(',')
  }
  if (filters.mainProteinNodeIds.length) {
    params.mainProteinNodeIds = filters.mainProteinNodeIds.join(',')
  }
  if (filters.needTagIds.length) {
    params.needTagIds = filters.needTagIds.join(',')
  }
  if (filters.avoidTagIds.length) {
    params.avoidTagIds = filters.avoidTagIds.join(',')
  }
  const previewIncludes = reconcileShowcaseIncludesWithShelfFilters(
    {
      proteinKeys: filters.proteinKeys,
      includeIngredientNames: shelfSelected.includeIngredientNames,
      includeTagIds: shelfSelected.includeTagIds,
      avoidTagIds: filters.avoidTagIds,
      excludedIngredients: excludedIngredientIds,
    },
    {
      avoidGroups: shelfOptions.avoidGroups,
      proteinOptions: shelfOptions.proteinOptions,
      ingredientNameToIds: ingredientNameToIds.value,
      ingredientIdToName: ingredientNameMap.value,
    },
  )
  if (previewIncludes.includeIngredientNames.length) {
    params.includeIngredientNames = previewIncludes.includeIngredientNames.join(',')
  }
  if (previewIncludes.includeTagIds.length) {
    params.includeTagIds = previewIncludes.includeTagIds.join(',')
  }
  if (excludedIngredientIds.length) {
    params.excludeIngredients = excludedIngredientIds.join(',')
  }
  const dogExcludeNames = resolveDogExcludeIngredientNames(targetDogIds)
  if (dogExcludeNames.length > 0) {
    params.excludeIngredientNames = dogExcludeNames.join(',')
    params.autoAvoidFallback = '1'
  }
  if (filterState.value.selectedLifeStages.length) {
    params.lifeStages = filterState.value.selectedLifeStages.join(',')
  }
  if (searchQuery.value.trim()) {
    params.search = searchQuery.value.trim()
  }
  if (sortBy.value !== 'newest') {
    params.sortBy = sortBy.value
  }
  return params
}

function shelfSnapshot(): ShelfFilters {
  return {
    proteinKeys: [...shelfSelected.proteinKeys],
    mainProteinNodeIds: [...shelfSelected.mainProteinNodeIds],
    needTagIds: [...shelfSelected.needTagIds],
    avoidTagIds: [...shelfSelected.avoidTagIds],
    includeIngredientNames: [...shelfSelected.includeIngredientNames],
    includeTagIds: [...shelfSelected.includeTagIds],
  }
}

function persistAvoidOnly(): void {
  try {
    // 仅持久化用户手动选择的避开项，不把狗狗过敏档案动态带入的避开项固化到本地缓存，
    // 防止用户删除狗狗过敏后残留旧筛选条件。
    const manualTagIds = shelfSelected.avoidTagIds.filter(
      (id) => !shelfSelected.draftAvoidSources[`tag:${id}`],
    )
    const manualNames = getExcludedIngredientNames().filter(
      (name) => !shelfSelected.draftAvoidSources[`food:${name}`],
    )
    persistedExcludedIngredientNames.value = manualNames
    uni.setStorageSync(SHELF_AVOID_STORAGE_KEY, {
      avoidTagIds: manualTagIds,
      excludedIngredientNames: manualNames,
    })
  } catch {
    // 存储失败不影响筛选
  }
}

function resolvePersistedExcludedIngredientNames(): boolean {
  if (persistedExcludedIngredientNames.value.length === 0) return false
  const ids: string[] = []
  for (const name of persistedExcludedIngredientNames.value) {
    const matched = ingredientNameToIds.value[name]
    if (Array.isArray(matched)) ids.push(...matched)
  }
  if (ids.length === 0) return false
  const merged = Array.from(
    new Set([...filterState.value.excludedIngredients, ...ids]),
  )
  const changed = merged.length !== filterState.value.excludedIngredients.length
  filterState.value.excludedIngredients = merged
  draftFilterState.value.excludedIngredients = [...merged]
  return changed
}

function syncShelfDraft(): void {
  shelfDraft.proteinKeys = [...shelfSelected.proteinKeys]
  shelfDraft.mainProteinNodeIds = [...shelfSelected.mainProteinNodeIds]
  shelfDraft.needTagIds = [...shelfSelected.needTagIds]
  shelfDraft.avoidTagIds = [...shelfSelected.avoidTagIds]
  shelfDraft.draftDogIds = [...shelfSelected.draftDogIds]
  shelfDraft.draftAvoidSources = cloneAvoidSources(shelfSelected.draftAvoidSources)
  draftFilterState.value.excludedIngredients = [...filterState.value.excludedIngredients]
}

function openShelfSheet(key: ShelfSheetKey): void {
  if (searchExpanded.value) {
    collapseHomeSearch()
  }
  shelfOpenSheet.value = key
  setCurrentTabBarHidden(true)
  avoidSheetSearch.value = ''
  avoidChipsExpanded.value = false
  if (
    !shelfOptions.avoidGroups.length &&
    !shelfOptions.proteinOptions.length &&
    !shelfOptions.needs.length
  ) {
    void loadShelfOptions()
  }
  if (key === 'avoid' && expandedAvoidGroupIds.value.size === 0) {
    initDefaultExpandedAvoidGroups()
  }
  syncShelfDraft()
  if (key !== 'sort') {
    shelfPreviewTotal.value = null
    scheduleShelfPreview()
  }
}

function closeShelfSheet(): void {
  shelfOpenSheet.value = null
  if (!showQuickCartSheet.value) {
    setCurrentTabBarHidden(false)
  }
  if (shelfPreviewTimer) {
    clearTimeout(shelfPreviewTimer)
    shelfPreviewTimer = null
  }
}

function initDefaultExpandedAvoidGroups(): void {
  const defaults = new Set<string>()
  const defaultNames = new Set(['肉类', '内脏', '水产', '薯类'])
  for (const g of shelfOptions.avoidGroups) {
    if (defaultNames.has(g.rawLabel)) {
      defaults.add(g.tagId)
    }
  }
  expandedAvoidGroupIds.value = defaults
}

function isAvoidGroupExpanded(tagId: string): boolean {
  if (avoidSheetSearch.value.trim()) return true
  return expandedAvoidGroupIds.value.has(tagId)
}

function toggleAvoidGroupExpand(tagId: string): void {
  const next = new Set(expandedAvoidGroupIds.value)
  if (next.has(tagId)) next.delete(tagId)
  else next.add(tagId)
  expandedAvoidGroupIds.value = next
}

function toggleExpandedMeatCuts(): void {
  expandedMeatCuts.value = !expandedMeatCuts.value
}

function countDraftAvoidInGroup(group: AvoidGroupOption): number {
  const draftNames = new Set(getDraftExcludedIngredientNames())
  let count = 0
  for (const sp of group.species) {
    if (shelfDraft.avoidTagIds.includes(sp.tagId)) count += 1
  }
  for (const item of group.items) {
    if (draftNames.has(item.name)) count += 1
  }
  return count
}

function toggleShelfProtein(value: string): void {
  const set = new Set(shelfDraft.proteinKeys)
  if (set.has(value)) set.delete(value)
  else set.add(value)
  shelfDraft.proteinKeys = Array.from(set)
  scheduleShelfPreview()
}

function toggleShelfMain(value: string): void {
  const set = new Set(shelfDraft.mainProteinNodeIds)
  if (set.has(value)) set.delete(value)
  else set.add(value)
  shelfDraft.mainProteinNodeIds = Array.from(set)
  scheduleShelfPreview()
}

function toggleShelfNeed(value: string): void {
  const set = new Set(shelfDraft.needTagIds)
  if (set.has(value)) set.delete(value)
  else set.add(value)
  shelfDraft.needTagIds = Array.from(set)
  scheduleShelfPreview()
}

function pruneCoveredDraftExcludedIngredients(): void {
  const currentNames = getDraftExcludedIngredientNames()
  if (currentNames.length === 0 || shelfDraft.avoidTagIds.length === 0) return
  const kept = new Set(
    pruneCoveredFoodNames(currentNames, shelfDraft.avoidTagIds, shelfOptions.avoidGroups),
  )
  for (const name of currentNames) {
    if (!kept.has(name)) {
      removeDraftExcludedIngredient(name)
      delete shelfDraft.draftAvoidSources[`food:${name}`]
    }
  }
}

function pruneCoveredActiveExcludedIngredients(): void {
  const currentNames = getExcludedIngredientNames()
  if (currentNames.length === 0 || shelfSelected.avoidTagIds.length === 0) return
  const kept = new Set(
    pruneCoveredFoodNames(currentNames, shelfSelected.avoidTagIds, shelfOptions.avoidGroups),
  )
  for (const name of currentNames) {
    if (!kept.has(name)) {
      removeExcludedIngredient(name)
      delete shelfSelected.draftAvoidSources[`food:${name}`]
    }
  }
  draftFilterState.value.excludedIngredients = [...filterState.value.excludedIngredients]
}

function toggleShelfAvoidTag(tagId: string, parentGroupTagId?: string): void {
  if (parentGroupTagId && shelfDraft.avoidTagIds.includes(parentGroupTagId)) {
    const parentInfo = getAvoidTagDisplayLabel(parentGroupTagId)
    uni.showToast({
      title: `已在「${parentInfo.label}」避开范围`,
      icon: 'none',
    })
    return
  }
  const set = new Set(shelfDraft.avoidTagIds)
  if (set.has(tagId)) {
    set.delete(tagId)
    delete shelfDraft.draftAvoidSources[`tag:${tagId}`]
  } else {
    set.add(tagId)
  }
  shelfDraft.avoidTagIds = Array.from(set)
  pruneCoveredDraftExcludedIngredients()
  reconcileDraftDogSelection()
  scheduleShelfPreview()
}

function onShelfGroupTap(group: AvoidGroupOption): void {
  if (group.disabled) {
    uni.showToast({ title: '该类无法全避，请展开单选', icon: 'none' })
    return
  }
  toggleShelfAvoidTag(group.tagId)
}

function isFoodAlreadyAvoided(foodNameOrItem: string | AvoidFoodItemOption): boolean {
  const ids =
    typeof foodNameOrItem === 'string'
      ? ingredientNameToIds.value[foodNameOrItem] || []
      : foodNameOrItem.ingredientIds.length > 0
        ? foodNameOrItem.ingredientIds
        : ingredientNameToIds.value[foodNameOrItem.name] || []
  return ids.some((id) => filterState.value.excludedIngredients.includes(id))
}

function isDraftFoodAvoided(foodName: string): boolean {
  const ids = ingredientNameToIds.value[foodName] || []
  return ids.some((id) => draftFilterState.value.excludedIngredients.includes(id))
}

function getFoodAvoidChipClass(food: AvoidFoodItemOption): string {
  if (shelfOptions.total > 0 && food.count >= shelfOptions.total) {
    return 'is-disabled'
  }
  if (isDraftFoodAvoided(food.name)) return 'is-avoid'
  const reason = findCoveringAvoidReason(
    food,
    shelfDraft.avoidTagIds,
    shelfOptions.avoidGroups,
  )
  if (reason) return 'is-covered'
  return ''
}

function onAvoidFoodChipTap(food: AvoidFoodItemOption): void {
  if (shelfOptions.total > 0 && food.count >= shelfOptions.total) {
    uni.showToast({
      title: '所有食谱均含此食材，无法避开',
      icon: 'none',
    })
    return
  }
  if (!isDraftFoodAvoided(food.name)) {
    const reason = findCoveringAvoidReason(
      food,
      shelfDraft.avoidTagIds,
      shelfOptions.avoidGroups,
    )
    if (reason) {
      uni.showToast({
        title: `已包含在${reason}中`,
        icon: 'none',
      })
      return
    }
  }
  toggleExcludedIngredient(food.name)
  if (!isDraftFoodAvoided(food.name)) {
    delete shelfDraft.draftAvoidSources[`food:${food.name}`]
  }
  reconcileDraftDogSelection()
  scheduleShelfPreview()
}

function toggleDraftPickyQuickFood(foodName: string): void {
  const already = isDraftFoodAvoided(foodName)
  toggleExcludedIngredient(foodName)
  if (!already) {
    uni.showToast({ title: `已避开「${foodName}」`, icon: 'none' })
  }
  scheduleShelfPreview()
}

function removeDraftAvoidChip(chip: DraftAvoidChip): void {
  if (chip.type === 'tag') {
    shelfDraft.avoidTagIds = shelfDraft.avoidTagIds.filter((id) => id !== chip.value)
    delete shelfDraft.draftAvoidSources[`tag:${chip.value}`]
  } else {
    removeDraftExcludedIngredient(chip.value)
    delete shelfDraft.draftAvoidSources[`food:${chip.value}`]
  }
  if (draftSelectedAvoidChips.value.length <= DRAFT_AVOID_CHIPS_COLLAPSE_LIMIT) {
    avoidChipsExpanded.value = false
  }
  reconcileDraftDogSelection()
  scheduleShelfPreview()
}

function isDogCardFullyAppliedInDraft(dogCard: DogAllergyCard): boolean {
  if (!dogCard.matchedTagIds.length && !dogCard.matchedIngredientNames.length) {
    return true
  }
  for (const tagId of dogCard.matchedTagIds) {
    if (!shelfDraft.avoidTagIds.includes(tagId)) return false
  }
  for (const foodName of dogCard.matchedIngredientNames) {
    const ids = ingredientNameToIds.value[foodName] || []
    if (ids.length === 0) continue
    const foodObj = findAvoidFoodByName(foodName)
    if (
      foodObj &&
      findCoveringAvoidReason(foodObj, shelfDraft.avoidTagIds, shelfOptions.avoidGroups)
    ) {
      continue
    }
    if (!ids.some((id) => draftFilterState.value.excludedIngredients.includes(id))) {
      return false
    }
  }
  return true
}

function reconcileDraftDogSelection(): void {
  if (!shelfDraft.draftDogIds.length) return
  const kept: string[] = []
  for (const dogId of shelfDraft.draftDogIds) {
    const card = dogAllergyCards.value.find((d) => d.dogId === dogId)
    if (card && isDogCardFullyAppliedInDraft(card)) {
      kept.push(dogId)
    } else {
      for (const [key, list] of Object.entries(shelfDraft.draftAvoidSources)) {
        const nextList = list.filter((id) => id !== dogId)
        if (nextList.length > 0) {
          shelfDraft.draftAvoidSources[key] = nextList
        } else {
          delete shelfDraft.draftAvoidSources[key]
        }
      }
    }
  }
  shelfDraft.draftDogIds = kept
}

function reconcileSelectedDogSelection(): void {
  if (!shelfSelected.draftDogIds.length) return
  const kept: string[] = []
  for (const dogId of shelfSelected.draftDogIds) {
    const card = dogAllergyCards.value.find((d) => d.dogId === dogId)
    if (!card) continue
    if (!card.matchedTagIds.length && !card.matchedIngredientNames.length) {
      kept.push(dogId)
      continue
    }
    let complete = true
    for (const tagId of card.matchedTagIds) {
      if (!shelfSelected.avoidTagIds.includes(tagId)) {
        complete = false
        break
      }
    }
    if (complete) {
      for (const foodName of card.matchedIngredientNames) {
        const ids = ingredientNameToIds.value[foodName] || []
        if (ids.length === 0) continue
        const foodObj = findAvoidFoodByName(foodName)
        if (
          foodObj &&
          findCoveringAvoidReason(foodObj, shelfSelected.avoidTagIds, shelfOptions.avoidGroups)
        ) {
          continue
        }
        if (!ids.some((id) => filterState.value.excludedIngredients.includes(id))) {
          complete = false
          break
        }
      }
    }
    if (complete) {
      kept.push(dogId)
    } else {
      for (const [key, list] of Object.entries(shelfSelected.draftAvoidSources)) {
        const nextList = list.filter((id) => id !== dogId)
        if (nextList.length > 0) {
          shelfSelected.draftAvoidSources[key] = nextList
        } else {
          delete shelfSelected.draftAvoidSources[key]
        }
      }
    }
  }
  shelfSelected.draftDogIds = kept
  shelfDraft.draftDogIds = [...kept]
}

function applyDogCardToDraft(dogCard: DogAllergyCard): void {
  for (const tagId of dogCard.matchedTagIds) {
    if (!shelfDraft.avoidTagIds.includes(tagId)) {
      shelfDraft.avoidTagIds.push(tagId)
    }
    addSourceDog(shelfDraft.draftAvoidSources, `tag:${tagId}`, dogCard.dogId)
  }
  for (const foodName of dogCard.matchedIngredientNames) {
    const ids = ingredientNameToIds.value[foodName] || []
    if (ids.length === 0) continue
    const foodObj = findAvoidFoodByName(foodName)
    if (
      foodObj &&
      findCoveringAvoidReason(foodObj, shelfDraft.avoidTagIds, shelfOptions.avoidGroups)
    ) {
      continue
    }
    draftFilterState.value.excludedIngredients = Array.from(
      new Set([...draftFilterState.value.excludedIngredients, ...ids]),
    )
    addSourceDog(shelfDraft.draftAvoidSources, `food:${foodName}`, dogCard.dogId)
  }
}

function removeDogsFromDraft(removedDogIds: string[]): void {
  const removeSet = new Set(removedDogIds)
  const nextSources: Record<string, string[]> = {}
  const removedKeys: string[] = []

  for (const [key, list] of Object.entries(shelfDraft.draftAvoidSources)) {
    const remaining = list.filter((id) => !removeSet.has(id))
    if (remaining.length > 0) {
      nextSources[key] = remaining
    } else {
      removedKeys.push(key)
    }
  }

  for (const key of removedKeys) {
    if (key.startsWith('tag:')) {
      const tagId = key.slice(4)
      shelfDraft.avoidTagIds = shelfDraft.avoidTagIds.filter((id) => id !== tagId)
    } else if (key.startsWith('food:')) {
      removeDraftExcludedIngredient(key.slice(5))
    }
  }

  shelfDraft.draftAvoidSources = nextSources
  shelfDraft.draftDogIds = shelfDraft.draftDogIds.filter((id) => !removeSet.has(id))

  // 重新同步剩余已选中狗狗的避开项，避免先前被已取消狗的整类标签覆盖掉的细分食材丢失
  for (const dogId of shelfDraft.draftDogIds) {
    const card = dogAllergyCards.value.find((d) => d.dogId === dogId)
    if (card) {
      applyDogCardToDraft(card)
    }
  }
  pruneCoveredDraftExcludedIngredients()
}

function toggleSelectAllAllergicDogs(): void {
  if (!dogAllergyCards.value.length) return
  if (isAllAllergicDogsSelected.value) {
    removeDogsFromDraft(dogAllergyCards.value.map((d) => d.dogId))
    scheduleShelfPreview()
    uni.showToast({ title: '已取消全选', icon: 'none' })
    return
  }
  for (const dogCard of dogAllergyCards.value) {
    if (!shelfDraft.draftDogIds.includes(dogCard.dogId)) {
      shelfDraft.draftDogIds.push(dogCard.dogId)
    }
    applyDogCardToDraft(dogCard)
  }
  excludedFilterTouchedByUser.value = true
  pruneCoveredDraftExcludedIngredients()
  scheduleShelfPreview()
  uni.showToast({ title: '已勾选全部狗狗过敏项', icon: 'none' })
}

function toggleDraftDogAllergy(dogCard: DogAllergyCard): void {
  if (shelfDraft.draftDogIds.includes(dogCard.dogId)) {
    removeDogsFromDraft([dogCard.dogId])
    scheduleShelfPreview()
    uni.showToast({ title: `已取消「${dogCard.dogName}」过敏避开`, icon: 'none' })
    return
  }

  shelfDraft.draftDogIds.push(dogCard.dogId)
  applyDogCardToDraft(dogCard)
  excludedFilterTouchedByUser.value = true
  pruneCoveredDraftExcludedIngredients()
  scheduleShelfPreview()
  uni.showToast({
    title: `已勾选「${dogCard.dogName}」过敏项`,
    icon: 'none',
  })
}

function findAvoidFoodByName(name: string): AvoidFoodItemOption | null {
  for (const g of shelfOptions.avoidGroups) {
    const hit = g.items.find((i) => i.name === name)
    if (hit) return hit
  }
  return null
}

function onAvoidSheetSearchInput(e: any): void {
  avoidSheetSearch.value = String(e?.detail?.value ?? '')
}

function clearAvoidSheetSearch(): void {
  avoidSheetSearch.value = ''
}

function isSearchFoodAvoided(cand: AvoidFoodItemOption): boolean {
  if (isFoodAlreadyAvoided(cand)) return true
  return Boolean(
    findCoveringAvoidReason(cand, shelfSelected.avoidTagIds, shelfOptions.avoidGroups),
  )
}

function isSearchFoodIncluded(cand: AvoidFoodItemOption): boolean {
  if (
    shelfSelected.includeIngredientNames.some(
      (n) => n.toLowerCase() === cand.name.toLowerCase(),
    )
  ) {
    return true
  }
  const proteinHit = shelfOptions.proteinOptions.find(
    (opt) => opt.label.trim().toLowerCase() === cand.name.toLowerCase(),
  )
  return Boolean(proteinHit && shelfSelected.proteinKeys.includes(proteinHit.value))
}

function isSearchTagIncluded(tag: SearchIntentTagCandidate): boolean {
  if (tag.proteinKey) {
    return shelfSelected.proteinKeys.includes(tag.proteinKey)
  }
  return shelfSelected.includeTagIds.includes(tag.tagId)
}

function isSearchTagAvoided(tag: SearchIntentTagCandidate): boolean {
  if (shelfSelected.avoidTagIds.includes(tag.tagId)) return true
  if (tag.kind === 'species' && tag.groupTagId && shelfSelected.avoidTagIds.includes(tag.groupTagId)) {
    return true
  }
  return false
}

function isSearchQueryActive(term: string): boolean {
  const current = searchQuery.value.trim().toLowerCase()
  const target = String(term || '').trim().toLowerCase()
  return Boolean(current && target && current === target)
}

function isSearchIncludeOptionActive(opt: SearchIntentIncludeOption): boolean {
  if (opt.kind === 'food') return isSearchFoodIncluded(opt.food)
  if (opt.kind === 'tag') return isSearchTagIncluded(opt.tag)
  return isSearchQueryActive(opt.query)
}

function isSearchAvoidOptionDone(opt: SearchIntentAvoidOption): boolean {
  if (opt.kind === 'food') return isSearchFoodAvoided(opt.food)
  return isSearchTagAvoided(opt.tag)
}

function readSearchFilterSnapshot(): ShowcaseSearchFilterSnapshot {
  const clonedSources: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(shelfSelected.draftAvoidSources)) {
    clonedSources[k] = Array.isArray(list) ? [...list] : []
  }
  return {
    proteinKeys: [...shelfSelected.proteinKeys],
    includeIngredientNames: [...shelfSelected.includeIngredientNames],
    includeTagIds: [...shelfSelected.includeTagIds],
    searchQuery: searchQuery.value,
    avoidTagIds: [...shelfSelected.avoidTagIds],
    excludedIngredients: [...filterState.value.excludedIngredients],
    draftDogIds: [...shelfSelected.draftDogIds],
    draftAvoidSources: clonedSources,
    pendingAvoidAllergenLabel: pendingAvoidAllergenLabel.value,
  }
}

function commitSearchFilterSnapshot(
  next: ShowcaseSearchFilterSnapshot,
  avoidChanged: boolean,
): void {
  shelfSelected.proteinKeys = [...next.proteinKeys]
  shelfSelected.includeIngredientNames = [...next.includeIngredientNames]
  shelfSelected.includeTagIds = [...next.includeTagIds]
  searchQuery.value = next.searchQuery
  shelfSelected.avoidTagIds = [...next.avoidTagIds]
  filterState.value.excludedIngredients = [...next.excludedIngredients]
  draftFilterState.value.excludedIngredients = [...next.excludedIngredients]
  shelfSelected.draftDogIds = [...next.draftDogIds]
  shelfDraft.draftDogIds = [...next.draftDogIds]
  const nextSelectedSources: Record<string, string[]> = {}
  const nextDraftSources: Record<string, string[]> = {}
  for (const [k, list] of Object.entries(next.draftAvoidSources)) {
    nextSelectedSources[k] = [...list]
    nextDraftSources[k] = [...list]
  }
  shelfSelected.draftAvoidSources = nextSelectedSources
  shelfDraft.draftAvoidSources = nextDraftSources
  if (!next.pendingAvoidAllergenLabel && pendingAvoidAllergenLabel.value) {
    pendingAvoidAllergenLabel.value = ''
    pendingAvoidAllergenTerms.value = []
    pendingAvoidAddedTagIds.value = []
  }
  if (avoidChanged) {
    excludedFilterTouchedByUser.value = true
    persistAvoidOnly()
  }
  newFilters.value = shelfSnapshot()
}

function toggleSearchExpand(): void {
  searchExpanded.value = !searchExpanded.value
  if (searchExpanded.value) {
    searchInputText.value = searchQuery.value
    if (shelfOptions.avoidGroups.length === 0 && !shelfOptionsLoading.value) {
      void loadShelfOptions()
    }
  }
}

function collapseHomeSearch(): void {
  searchExpanded.value = false
  searchInputText.value = searchQuery.value
}

function onSearchInput(e: any): void {
  searchInputText.value = String(e?.detail?.value ?? '')
}

function onSearchConfirm(): void {
  if (shelfOptionsLoading.value && shelfOptions.avoidGroups.length === 0) {
    uni.showToast({ title: '正在识别食材选项，请稍候', icon: 'none' })
    return
  }
  const plan = searchIntentPlan.value
  if (plan.mode === 'empty') {
    clearHomeSearch()
    searchExpanded.value = false
    return
  }
  if (plan.mode === 'exact_food') {
    applySearchInclude(plan.food.name, plan.food)
    return
  }
  if (plan.mode === 'exact_tag') {
    applySearchIncludeTag(plan.tag)
    return
  }
  // ambiguous 或 keyword_only 始终尊重用户原始输入词，绝不擅自改写为单个候选
  applySearchInclude(plan.trimmed)
}

function clearHomeSearch(): void {
  searchInputText.value = ''
  if (searchQuery.value) {
    searchQuery.value = ''
    refreshRecipesWithFilters()
  }
}

function applyHotSearchTerm(term: string): void {
  searchInputText.value = term
  searchExpanded.value = true
  if (shelfOptions.avoidGroups.length === 0 && !shelfOptionsLoading.value) {
    void loadShelfOptions()
  }
}

function onSearchIncludeOptionTap(opt: SearchIntentIncludeOption): void {
  if (opt.kind === 'food') {
    applySearchInclude(opt.food.name, opt.food)
    return
  }
  if (opt.kind === 'tag') {
    applySearchIncludeTag(opt.tag)
    return
  }
  applySearchInclude(opt.query)
}

function onSearchAvoidOptionTap(opt: SearchIntentAvoidOption): void {
  if (opt.kind === 'food') {
    convertSearchFoodToAvoid(opt.food)
    return
  }
  convertSearchTagToAvoid(opt.tag)
}

function applySearchInclude(
  query: string,
  matchedFood?: AvoidFoodItemOption | null,
): void {
  const next = String(query || '').trim()
  if (!next) {
    clearHomeSearch()
    searchExpanded.value = false
    return
  }

  // 精确包含具体食材：走后端 includeIngredientNames 精确等值匹配
  if (matchedFood) {
    trackTelemetryEvent({
      eventType: 'SEARCH_ACTION',
      eventName: 'home_search_executed',
      funnelKey: 'fresh_food',
      properties: { mode: 'exact_food', keyword: next.slice(0, 32) },
    })
    const res = applyShowcaseSearchIncludeFood(
      readSearchFilterSnapshot(),
      matchedFood,
      {
        avoidGroups: shelfOptions.avoidGroups,
        proteinOptions: shelfOptions.proteinOptions,
        ingredientNameToIds: ingredientNameToIds.value,
        ingredientIdToName: ingredientNameMap.value,
      },
    )
    commitSearchFilterSnapshot(res.nextState, res.avoidChanged)
    searchInputText.value = res.nextState.searchQuery
    searchExpanded.value = false
    if (res.toast) {
      uni.showToast({ title: res.toast, icon: 'none' })
    }
    if (res.changed) {
      refreshRecipesWithFilters()
    }
    return
  }

  // 纯菜名/关键词模糊搜索
  const queryChanged = next !== searchQuery.value
  trackTelemetryEvent({
    eventType: 'SEARCH_ACTION',
    eventName: 'home_search_executed',
    funnelKey: 'fresh_food',
    properties: { mode: 'keyword', keyword: next.slice(0, 32) },
  })
  searchInputText.value = next
  searchQuery.value = next
  searchExpanded.value = false
  if (queryChanged) {
    refreshRecipesWithFilters()
  }
}

function applySearchIncludeTag(tag: SearchIntentTagCandidate): void {
  trackTelemetryEvent({
    eventType: 'SEARCH_ACTION',
    eventName: 'home_search_executed',
    funnelKey: 'fresh_food',
    properties: { mode: 'exact_tag', keyword: String(tag.label || '').slice(0, 32) },
  })
  const res = applyShowcaseSearchIncludeTag(readSearchFilterSnapshot(), tag, {
    avoidGroups: shelfOptions.avoidGroups,
    proteinOptions: shelfOptions.proteinOptions,
    ingredientNameToIds: ingredientNameToIds.value,
    ingredientIdToName: ingredientNameMap.value,
  })
  commitSearchFilterSnapshot(res.nextState, res.avoidChanged)
  searchInputText.value = res.nextState.searchQuery
  searchExpanded.value = false
  if (res.toast) {
    uni.showToast({ title: res.toast, icon: 'none' })
  }
  if (res.changed) {
    refreshRecipesWithFilters()
  }
}

function convertSearchFoodToAvoid(cand: AvoidFoodItemOption): void {
  const res = applyShowcaseSearchAvoidFood(readSearchFilterSnapshot(), cand, {
    avoidGroups: shelfOptions.avoidGroups,
    proteinOptions: shelfOptions.proteinOptions,
    ingredientNameToIds: ingredientNameToIds.value,
    ingredientIdToName: ingredientNameMap.value,
  })
  commitSearchFilterSnapshot(res.nextState, res.avoidChanged)
  searchInputText.value = res.nextState.searchQuery
  searchExpanded.value = false
  if (res.toast) {
    uni.showToast({ title: res.toast, icon: 'none' })
  }
  if (res.changed) {
    refreshRecipesWithFilters()
  }
}

function convertSearchTagToAvoid(tag: SearchIntentTagCandidate): void {
  const res = applyShowcaseSearchAvoidTag(readSearchFilterSnapshot(), tag, {
    avoidGroups: shelfOptions.avoidGroups,
    proteinOptions: shelfOptions.proteinOptions,
    ingredientNameToIds: ingredientNameToIds.value,
    ingredientIdToName: ingredientNameMap.value,
  })
  commitSearchFilterSnapshot(res.nextState, res.avoidChanged)
  searchInputText.value = res.nextState.searchQuery
  searchExpanded.value = false
  if (res.toast) {
    uni.showToast({ title: res.toast, icon: 'none' })
  }
  if (res.changed) {
    refreshRecipesWithFilters()
  }
}

function selectSortOption(key: ShowcaseSortKey): void {
  const changed = sortBy.value !== key
  sortBy.value = key
  closeShelfSheet()
  if (changed) {
    refreshRecipesWithFilters()
  }
}

function removeActiveFilterChip(chip: ActiveFilterChip): void {
  if (chip.type === 'stage') {
    clearLifeStageFilter()
    return
  }
  if (chip.type === 'search') {
    clearHomeSearch()
    return
  }
  if (chip.type === 'includeFood') {
    shelfSelected.includeIngredientNames = shelfSelected.includeIngredientNames.filter(
      (n) => n !== chip.value,
    )
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'includeTag') {
    shelfSelected.includeTagIds = shelfSelected.includeTagIds.filter(
      (id) => id !== chip.value,
    )
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'protein') {
    shelfSelected.proteinKeys = shelfSelected.proteinKeys.filter((k) => k !== chip.value)
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'mainProtein') {
    shelfSelected.mainProteinNodeIds = shelfSelected.mainProteinNodeIds.filter(
      (id) => id !== chip.value,
    )
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'need') {
    shelfSelected.needTagIds = shelfSelected.needTagIds.filter((id) => id !== chip.value)
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'pendingAllergen') {
    clearAllergenExclusion()
    return
  }
  if (chip.type === 'avoidTag') {
    excludedFilterTouchedByUser.value = true
    shelfSelected.avoidTagIds = shelfSelected.avoidTagIds.filter((id) => id !== chip.value)
    delete shelfSelected.draftAvoidSources[`tag:${chip.value}`]
    reconcileSelectedDogSelection()
    persistAvoidOnly()
    newFilters.value = shelfSnapshot()
    refreshRecipesWithFilters()
    return
  }
  if (chip.type === 'avoidFood') {
    excludedFilterTouchedByUser.value = true
    removeExcludedIngredient(chip.value)
    draftFilterState.value.excludedIngredients = [...filterState.value.excludedIngredients]
    delete shelfSelected.draftAvoidSources[`food:${chip.value}`]
    reconcileSelectedDogSelection()
    persistAvoidOnly()
    refreshRecipesWithFilters()
  }
}

function resetShelfDraft(): void {
  if (shelfOpenSheet.value === 'protein') {
    shelfDraft.proteinKeys = []
    shelfDraft.mainProteinNodeIds = []
  } else if (shelfOpenSheet.value === 'needs') {
    shelfDraft.needTagIds = []
  } else if (shelfOpenSheet.value === 'avoid') {
    shelfDraft.avoidTagIds = []
    shelfDraft.draftDogIds = []
    shelfDraft.draftAvoidSources = {}
    draftFilterState.value.excludedIngredients = []
    avoidChipsExpanded.value = false
    excludedFilterTouchedByUser.value = true
  } else {
    shelfDraft.proteinKeys = []
    shelfDraft.mainProteinNodeIds = []
    shelfDraft.needTagIds = []
    shelfDraft.avoidTagIds = []
    shelfDraft.draftDogIds = []
    shelfDraft.draftAvoidSources = {}
    draftFilterState.value.excludedIngredients = []
    avoidChipsExpanded.value = false
  }
  scheduleShelfPreview()
}

function scheduleShelfPreview(): void {
  if (shelfPreviewTimer) clearTimeout(shelfPreviewTimer)
  shelfPreviewTimer = setTimeout(() => {
    void fetchShelfPreview()
  }, 200)
}

async function fetchShelfPreview(): Promise<void> {
  const seq = ++shelfPreviewSeq
  try {
    // 筛选抽屉预览仅需要命中总数 total，剥离 sortBy 避免在「按参考价排序」下每点一次筛选都触发全量算价
    const previewParams = {
      ...buildShelfParams(
        shelfDraft,
        draftFilterState.value.excludedIngredients,
        shelfDraft.draftDogIds,
      ),
    }
    delete previewParams.sortBy
    const res: any = await request({
      url: '/recipes',
      method: 'GET',
      data: {
        ...previewParams,
        page: 1,
        pageSize: 1
      },
      quiet: true
    })
    if (seq !== shelfPreviewSeq) return
    shelfPreviewTotal.value = res?.code === 0 ? Number(res.data?.total || 0) : null
  } catch {
    if (seq !== shelfPreviewSeq) return
    shelfPreviewTotal.value = null
  }
}

function applyShelfDraft(): void {
  const prevDogIdsKey = [...shelfSelected.draftDogIds].sort().join(',')
  const prevExcluded = filterState.value.excludedIngredients.join(',')
  const nextExcluded = draftFilterState.value.excludedIngredients.join(',')
  if (shelfOpenSheet.value === 'avoid') {
    excludedFilterTouchedByUser.value = true
    pendingAvoidAllergenLabel.value = ''
    pendingAvoidAllergenTerms.value = []
    pendingAvoidAddedTagIds.value = []
  }
  shelfSelected.proteinKeys = [...shelfDraft.proteinKeys]
  shelfSelected.mainProteinNodeIds = [...shelfDraft.mainProteinNodeIds]
  shelfSelected.needTagIds = [...shelfDraft.needTagIds]
  shelfSelected.avoidTagIds = [...shelfDraft.avoidTagIds]
  shelfSelected.draftDogIds = [...shelfDraft.draftDogIds]
  shelfSelected.draftAvoidSources = cloneAvoidSources(shelfDraft.draftAvoidSources)
  filterState.value.excludedIngredients = [...draftFilterState.value.excludedIngredients]
  const reconciled = reconcileShowcaseIncludesWithShelfFilters(
    {
      proteinKeys: shelfSelected.proteinKeys,
      includeIngredientNames: shelfSelected.includeIngredientNames,
      includeTagIds: shelfSelected.includeTagIds,
      avoidTagIds: shelfSelected.avoidTagIds,
      excludedIngredients: filterState.value.excludedIngredients,
    },
    {
      avoidGroups: shelfOptions.avoidGroups,
      proteinOptions: shelfOptions.proteinOptions,
      ingredientNameToIds: ingredientNameToIds.value,
      ingredientIdToName: ingredientNameMap.value,
    },
  )
  if (reconciled.changed) {
    shelfSelected.includeIngredientNames = reconciled.includeIngredientNames
    shelfSelected.includeTagIds = reconciled.includeTagIds
  }
  persistAvoidOnly()
  const nextFilters = shelfSnapshot()
  const nextDogIdsKey = [...shelfSelected.draftDogIds].sort().join(',')
  const shelfChanged = JSON.stringify(nextFilters) !== JSON.stringify(newFilters.value)
  if (shelfChanged) {
    onShelfApply(nextFilters)
  } else if (prevExcluded !== nextExcluded || prevDogIdsKey !== nextDogIdsKey) {
    refreshRecipesWithFilters()
  }
  closeShelfSheet()
}

function resetShelfAll(): void {
  excludedFilterTouchedByUser.value = true
  pendingLifeStageLabel.value = ''
  pendingAvoidAllergenLabel.value = ''
  pendingAvoidAllergenTerms.value = []
  pendingAvoidAddedTagIds.value = []
  searchInputText.value = ''
  searchQuery.value = ''
  searchExpanded.value = false
  sortBy.value = 'newest'
  filterState.value.selectedLifeStages = []
  filterState.value.excludedIngredients = []
  draftFilterState.value.selectedLifeStages = []
  draftFilterState.value.excludedIngredients = []
  shelfSelected.proteinKeys = []
  shelfSelected.mainProteinNodeIds = []
  shelfSelected.needTagIds = []
  shelfSelected.avoidTagIds = []
  shelfSelected.includeIngredientNames = []
  shelfSelected.includeTagIds = []
  shelfSelected.draftDogIds = []
  shelfSelected.draftAvoidSources = {}
  persistAvoidOnly()
  newFilters.value = shelfSnapshot()
  closeShelfSheet()
  refreshRecipesWithFilters()
}

function clearLifeStageFilter(): void {
  pendingLifeStageLabel.value = ''
  filterState.value.selectedLifeStages = []
  draftFilterState.value.selectedLifeStages = []
  refreshRecipesWithFilters()
}

function clearAllergenExclusion(): void {
  excludedFilterTouchedByUser.value = true
  pendingAvoidAllergenLabel.value = ''
  pendingAvoidAllergenTerms.value = []
  filterState.value.excludedIngredients = []
  draftFilterState.value.excludedIngredients = []
  const removeTagSet = new Set<string>(pendingAvoidAddedTagIds.value)
  if (allergenSuggestion.value) {
    const { matchedTagIds } = matchAllergenAvoidTagIds(
      allergenSuggestion.value.profile,
      shelfOptions.avoid,
      shelfOptions.total,
    )
    matchedTagIds.forEach((id) => removeTagSet.add(id))
  }
  pendingAvoidAddedTagIds.value = []
  if (removeTagSet.size > 0) {
    shelfSelected.avoidTagIds = shelfSelected.avoidTagIds.filter(
      (id) => !removeTagSet.has(id),
    )
    shelfDraft.avoidTagIds = [...shelfSelected.avoidTagIds]
  }
  shelfSelected.draftDogIds = []
  shelfSelected.draftAvoidSources = {}
  persistAvoidOnly()
  newFilters.value = shelfSnapshot()
  refreshRecipesWithFilters()
}

function consumePendingLifeStageFilter(): boolean {
  try {
    const pending = uni.getStorageSync(HOME_PENDING_LIFE_STAGE_FILTER_KEY)
    if (!pending || typeof pending !== 'object' || !pending.lifeStage) {
      return false
    }
    uni.removeStorageSync(HOME_PENDING_LIFE_STAGE_FILTER_KEY)
    const stage = String(pending.lifeStage).trim()
    if (!stage) return false
    filterState.value.selectedLifeStages = [stage]
    draftFilterState.value.selectedLifeStages = [stage]
    pendingLifeStageLabel.value = String(pending.label || '').trim() || getLifeStageLabel(stage)
    return true
  } catch {
    return false
  }
}

function consumePendingAvoidAllergenFilter(): boolean {
  try {
    const pending = uni.getStorageSync(HOME_PENDING_AVOID_ALLERGEN_KEY)
    if (!pending || typeof pending !== 'object') {
      return false
    }
    uni.removeStorageSync(HOME_PENDING_AVOID_ALLERGEN_KEY)
    const terms = Array.isArray(pending.terms)
      ? pending.terms
          .map((t: unknown) => String(t || '').trim())
          .filter(Boolean)
      : []
    if (terms.length === 0) return false
    pendingAvoidAllergenTerms.value = terms
    pendingAvoidAllergenLabel.value =
      String(pending.label || '').trim() || terms[0]
    excludedFilterTouchedByUser.value = true
    return applyPendingAvoidAllergenTerms()
  } catch {
    return false
  }
}

function applyPendingAvoidAllergenTerms(): boolean {
  const terms = pendingAvoidAllergenTerms.value
  if (!terms.length) return false

  let changed = false
  const normalizedTerms = terms.map((t) => t.toLowerCase())
  const matchedIngIds: string[] = []
  for (const [name, ids] of Object.entries(ingredientNameToIds.value)) {
    const lowerName = name.toLowerCase()
    if (
      normalizedTerms.some(
        (term) =>
          lowerName === term ||
          (term.length >= 2 && lowerName.includes(term)) ||
          (lowerName.length >= 2 && term.includes(lowerName)),
      )
    ) {
      matchedIngIds.push(...ids)
    }
  }
  if (matchedIngIds.length > 0) {
    const mergedIds = Array.from(
      new Set([...filterState.value.excludedIngredients, ...matchedIngIds]),
    )
    if (mergedIds.length !== filterState.value.excludedIngredients.length) {
      changed = true
    }
    filterState.value.excludedIngredients = mergedIds
    draftFilterState.value.excludedIngredients = [...mergedIds]
  }

  if (shelfOptions.avoid.length > 0) {
    const matchedTagIds: string[] = []
    for (const opt of shelfOptions.avoid) {
      if (shelfOptions.total > 0 && opt.count >= shelfOptions.total) continue
      const labelLower = String(opt.label || '').trim().toLowerCase()
      if (!labelLower) continue
      const hit = normalizedTerms.some(
        (term) =>
          labelLower === term ||
          (labelLower.length >= 2 && term.includes(labelLower)) ||
          (term.length >= 2 && labelLower.includes(term)) ||
          (opt.parentId && labelLower.length === 1 && term.startsWith(labelLower)),
      )
      if (hit && !matchedTagIds.includes(opt.value)) {
        matchedTagIds.push(opt.value)
      }
    }
    if (matchedTagIds.length > 0) {
      pendingAvoidAddedTagIds.value = Array.from(
        new Set([...pendingAvoidAddedTagIds.value, ...matchedTagIds]),
      )
      const mergedTags = Array.from(
        new Set([...shelfSelected.avoidTagIds, ...matchedTagIds]),
      )
      if (mergedTags.length !== shelfSelected.avoidTagIds.length) {
        changed = true
      }
      shelfSelected.avoidTagIds = mergedTags
      shelfDraft.avoidTagIds = [...mergedTags]
      persistAvoidOnly()
    }
  }

  if (changed) {
    const reconciled = reconcileShowcaseIncludesWithShelfFilters(
      {
        proteinKeys: shelfSelected.proteinKeys,
        includeIngredientNames: shelfSelected.includeIngredientNames,
        includeTagIds: shelfSelected.includeTagIds,
        avoidTagIds: shelfSelected.avoidTagIds,
        excludedIngredients: filterState.value.excludedIngredients,
      },
      {
        avoidGroups: shelfOptions.avoidGroups,
        proteinOptions: shelfOptions.proteinOptions,
        ingredientNameToIds: ingredientNameToIds.value,
        ingredientIdToName: ingredientNameMap.value,
      },
    )
    if (reconciled.changed) {
      shelfSelected.includeIngredientNames = reconciled.includeIngredientNames
      shelfSelected.includeTagIds = reconciled.includeTagIds
    }
    newFilters.value = shelfSnapshot()
  }

  return changed
}

async function loadShelfOptions(): Promise<void> {
  await loadFilterOptions()
}

function onShelfApply(filters: ShelfFilters): void {
  const same = JSON.stringify(filters) === JSON.stringify(newFilters.value)
  if (same) return
  newFilters.value = filters
  if (loading.value) {
    pendingShelfRefresh = true
    return
  }
  refreshRecipesWithFilters()
}
const draftFilterState = ref<FilterState>({
  selectedLifeStages: [],
  selectedHealthTags: [],
  excludedIngredientTags: [],
  excludedIngredients: []
})

// 食材ID→名称映射（用于显示）
const ingredientNameMap = ref<Record<string, string>>({})
// 食材名称→所有IDs映射（用于排除）
const ingredientNameToIds = ref<Record<string, string[]>>({})

const allergenSuggestion = ref<{
  dogId: string
  dogName: string
  allergenNames: string[]
  ingredientNames: string[]
  profile: DogAllergenProfile
} | null>(null)
/** 顾客自己动过排除项之后就不再自动套用，免得把他的选择冲掉 */
const excludedFilterTouchedByUser = ref(false)

// 健康类型筛选开关：标签字典尚未完成合规化（生产库存在疾病名/功效类标签），
// 因此暂不对顾客展示该筛选项。字典清理完成后改回 true 即可恢复。
const HEALTH_TAG_FILTER_ENABLED = false

// 健康标签UUID到名称的映射（动态加载）
const healthTagUuidLabelMap = ref<Record<string, string>>({})
const healthTagMappingLoaded = ref(false)
let healthTagMappingPromise: Promise<void> | null = null

const renderedRecipes = computed(() => {
  return recipes.value.slice(0, visibleRecipesCount.value).map((recipe) => ({
    ...recipe,
    ingredientsView: buildCardIngredientSegments(
      recipe.items || [],
      recipe.matchedIngredients,
      searchQuery.value,
    ),
  }))
})

const headerSectionStyle = computed(() => {
  if (!homeHeaderBgImageUrl.value) {
    return {}
  }

  return {
    backgroundImage: `url("${homeHeaderBgImageUrl.value}")`,
    backgroundSize: 'cover',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat'
  }
})

/**
 * 未读消息数（2026-10-18）。
 * 失败静默给 0 —— 红点拿不到不该打扰顾客。
 */
const urgentVaccineBanner = ref<DogVaccineReminderSummary | null>(null)

async function refreshVaccineReminderBanner() {
  if (!getToken()) {
    urgentVaccineBanner.value = null
    return
  }
  const summary = await fetchVaccineReminderSummaryWithFeatureCheck()
  const firstUrgent = (summary?.dogs || []).find((dog) => dog.needsAttention) || null
  urgentVaccineBanner.value = firstUrgent
}

function goToVaccineFromBanner() {
  const dogId = urgentVaccineBanner.value?.dogId
  if (!dogId) {
    goToHealthRecords()
    return
  }
  uni.navigateTo({
    url: `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId)}&tab=vaccine&from=home`,
  })
}

async function refreshUnreadMessages() {
  if (!getToken()) {
    storeUnreadMessageCount(0)
    refreshCurrentTabBar()
    return
  }
  try {
    storeUnreadMessageCount(await fetchUnreadMessageCount())
  } catch {
    storeUnreadMessageCount(0)
  }
  // 首页是打开 App 的第一站；拿到未读数后要让自定义 tabBar 立刻显示/隐藏红点
  refreshCurrentTabBar()
}

// 检查登录状态
const checkLoginStatus = () => {
  const token = getToken()
  isLoggedIn.value = !!token
}

/**
 * 401 时 API 层已经清掉 token；首页不能等下一次 onShow 才更新。
 * 立刻切到未登录，让顶部的「立即登录」Banner 当场出现。
 */
function handleAuthExpired() {
  isLoggedIn.value = false
  if (dogs.value.length > 0) {
    dogs.value = []
  }
  allergenSuggestionSeq += 1
  allergenSuggestion.value = null
  dogAllergyCards.value = []
  dogPickyOnlyCards.value = []
  urgentVaccineBanner.value = null
  refreshCurrentTabBar()
}

// 页面加载
function getQueryStringValue(value: unknown) {
  if (Array.isArray(value)) return String(value[0] || '')
  return String(value || '')
}

function handleCustomerServiceEntry(options: Record<string, unknown> = {}) {
  if (customerServiceRouteHandled) return

  const csType = getQueryStringValue(options.csType)
  const csProductId = getQueryStringValue(options.csProductId)
  const csOrderId = getQueryStringValue(options.csOrderId)

  let targetUrl = ''
  if (csType === 'PRODUCT' && csProductId) {
    targetUrl = `/pages/recipe-detail/index?recipeId=${encodeURIComponent(csProductId)}`
  } else if ((csType === 'ORDER' || csType === 'AFTERSALE' || csType === 'REFUND') && csOrderId) {
    targetUrl = String(csOrderId).startsWith('CR')
      ? `/pages/custom-recipe/order-detail?orderId=${encodeURIComponent(csOrderId)}`
      : `/pages/order-detail/index?id=${encodeURIComponent(csOrderId)}`
  }

  if (!targetUrl) return

  customerServiceRouteHandled = true
  setTimeout(() => {
    uni.navigateTo({
      url: targetUrl,
      fail: (error) => {
        console.warn('[Home] customer service card navigation failed:', error)
      },
    })
  }, 200)
}

onLoad((options = {}) => {
  const opts = options as Record<string, unknown>
  const rawScene = opts.scene ? decodeURIComponent(String(opts.scene)).trim() : ''
  if (rawScene.startsWith('ws_') && rawScene.length > 3) {
    const shareToken = rawScene.slice(3)
    setTimeout(() => {
      uni.navigateTo({
        url: `/pages/weight-goal-plan/share-landing?token=${encodeURIComponent(shareToken)}`,
      })
    }, 80)
    return
  }
  handleCustomerServiceEntry(opts)
})

onMounted(() => {
  uni.$on(AUTH_EXPIRED_EVENT, handleAuthExpired)
  hasMountedHome.value = true
  checkLoginStatus()
  loadRecipeCoverOriginalOnlyMap()
  loadHomeHeaderBackground()
  void loadCustomRecipeFee()
  // 检查是否已关闭过Banner（当天有效）
  const bannerClosed = uni.getStorageSync('loginBannerClosed')
  const bannerClosedDate = uni.getStorageSync('loginBannerClosedDate')
  const today = new Date().toDateString()

  if (bannerClosed && bannerClosedDate === today) {
    showLoginBanner.value = false
  }

  // 加载数据（只在已登录时）
  if (isLoggedIn.value) {
    loadDogList()
  } else {
    // 未登录时确保清空狗狗数据
    if (dogs.value.length > 0) {
      dogs.value = []
    }
  }

  consumePendingLifeStageFilter()
  consumePendingAvoidAllergenFilter()

  // 【修复】先加载筛选项（包含健康标签映射），再加载食谱
  // 这样可以确保在渲染食谱标签时，映射表已经准备好了
  ensureHealthTagMappingLoaded().finally(() => {
    loadRecipes()
  })

  // 试吃装入口：失败静默，不影响首页其它内容
  loadTastingPackEntry()
})

onUnmounted(() => {
  uni.$off(AUTH_EXPIRED_EVENT, handleAuthExpired)
  if (recipeRenderRevealTimer) {
    clearTimeout(recipeRenderRevealTimer)
    recipeRenderRevealTimer = null
  }

  if (staleRecipeCoverRevealTimer) {
    clearTimeout(staleRecipeCoverRevealTimer)
    staleRecipeCoverRevealTimer = null
  }
})

onHide(() => {
  if (searchExpanded.value) {
    collapseHomeSearch()
  }
  if (showQuickCartSheet.value) {
    closeQuickCartSheet()
  }
  if (shelfOpenSheet.value) {
    closeShelfSheet()
  }
})

// 页面显示时重新检查登录状态（解决switchTab后不更新的问题）
onShow(() => {
  // 从后台/其它页面回到首页时，搜索栏、筛选弹层与购物车弹层不应保持打开
  if (searchExpanded.value) {
    collapseHomeSearch()
  }
  if (shelfOpenSheet.value) {
    closeShelfSheet()
  }
  if (showQuickCartSheet.value) {
    closeQuickCartSheet()
  } else {
    setCurrentTabBarHidden(false)
  }
  syncHomeFreshCart()
  void syncHomeFavoriteIds()
  // 从未读页返回时铃铛红点要立刻变（失败静默给 0）
  void refreshUnreadMessages();
  void refreshVaccineReminderBanner();
  refreshCurrentTabBar()
  checkLoginStatus()

  // 漏斗：首页曝光（漏斗第 1 步）
  trackFunnelEvent({
    eventName: 'home_view',
    step: 'home',
    entrySource: 'tabbar',
  })

  if (!hasMountedHome.value) {
    return
  }

  // 根据登录状态处理狗狗数据
  if (isLoggedIn.value) {
    // 已登录：每次都重新加载狗狗数据（确保显示最新数据）
    loadDogList()
  } else {
    // 未登录：清空狗狗数据（避免显示前一个用户的数据）
    if (dogs.value.length > 0) {
      dogs.value = []
    }
    allergenSuggestionSeq += 1
    allergenSuggestion.value = null
    dogAllergyCards.value = []
    dogPickyOnlyCards.value = []
  }

  loadHomeHeaderBackground()

  const hasPendingLifeStage = consumePendingLifeStageFilter()
  const hasPendingAvoid = consumePendingAvoidAllergenFilter()
  const recipeStatsDirty = uni.getStorageSync(HOME_RECIPE_STATS_DIRTY_KEY)
  if (recipeStatsDirty) {
    uni.removeStorageSync(HOME_RECIPE_STATS_DIRTY_KEY)
    ensureHealthTagMappingLoaded().finally(() => {
      loadRecipes(true)
    })
  } else if (hasPendingLifeStage || hasPendingAvoid) {
    refreshRecipesWithFilters()
  }
})

function loadHomeHeaderBackground(): Promise<void> {
  return request({
    url: '/global-config',
    method: 'GET',
    quiet: true,
    suppressErrorToast: true
  }).then((res: any) => {
    if (res.code === 0 && res.data) {
      homeHeaderBgImageUrl.value = normalizeImageUrl(res.data.homeHeaderBgImageUrl)
    }
  }).catch((err: any) => {
    console.warn('[Home] Load homepage header background error:', err)
  })
}

// 加载狗狗列表
const loadDogList = async () => {
  try {
    const res = await request({
      url: '/dogs',
      method: 'GET',
      quiet: true,
      // 登录态校验失败由 Banner/未登录界面表达，不再弹一条“请先登录”
      suppressErrorToast: true,
    })
    if (res.code === 0 && res.data) {
      dogs.value = Array.isArray(res.data) ? res.data : []
      void loadAllergenSuggestion()
    }
  } catch (err) {
    console.error('加载狗狗列表失败:', err)
  }
}

// ==================== 食谱定制入口 ====================

/**
 * 首页入口只负责"把人带过去"，**刻意不展示任何金额**。
 *
 * 定制费在定制页与订单确认页里已经有完整交代，
 * 入口上再堆一遍数字只会让首屏变吵。
 * 因此这里既不读配置、也不落任何价格文案。
 */

/** 首页定制入口：未登录先登录，登录后进定制页（页面自己再引导建档） */
function goToCustomRecipe() {
  trackFunnelEvent({
    eventName: 'tap_custom_recipe',
    step: 'tap_custom_recipe',
    entrySource: 'home_custom_recipe_card',
  })

  if (!isLoggedIn.value) {
    checkLoginAndNavigate('/pages/custom-recipe/index')
    return
  }

  uni.navigateTo({ url: '/pages/custom-recipe/index' })
}


// ==================== 食谱相关方法 ====================

function getRecipeCoverStorageKey(imageUrl: string | undefined | null): string {
  return normalizeImageUrl(imageUrl)
}

function scheduleInitialRecipeRender(requestPage: number) {
  if (recipeRenderRevealTimer) {
    clearTimeout(recipeRenderRevealTimer)
    recipeRenderRevealTimer = null
  }

  if (requestPage !== 1) {
    visibleRecipesCount.value = recipes.value.length
    return
  }

  const initialVisibleCount = Math.min(INITIAL_RECIPE_RENDER_COUNT, recipes.value.length)
  visibleRecipesCount.value = initialVisibleCount

  if (recipes.value.length <= initialVisibleCount) {
    return
  }

  recipeRenderRevealTimer = setTimeout(() => {
    visibleRecipesCount.value = recipes.value.length
    recipeRenderRevealTimer = null
  }, INITIAL_RECIPE_RENDER_DELAY_MS)
}

function scheduleStaleRecipeCoverReveal() {
  if (staleRecipeCoverRevealTimer) {
    clearTimeout(staleRecipeCoverRevealTimer)
    staleRecipeCoverRevealTimer = null
  }

  const hasStaleRecipeCover = recipes.value.some((recipe) => {
    return !recipe.displayCoverUrl && isKnownStaleRecipeCoverUrl(recipe.coverImageUrl)
  })

  if (!hasStaleRecipeCover) {
    return
  }

  staleRecipeCoverRevealTimer = setTimeout(() => {
    recipes.value = recipes.value.map((recipe) => {
      if (recipe.displayCoverUrl || !isKnownStaleRecipeCoverUrl(recipe.coverImageUrl)) {
        return recipe
      }

      return {
        ...recipe,
        displayCoverUrl: normalizeImageUrl(recipe.coverImageUrl)
      }
    })
    staleRecipeCoverRevealTimer = null
  }, STALE_RECIPE_COVER_REVEAL_DELAY_MS)
}

function loadRecipeCoverOriginalOnlyMap() {
  try {
    const stored = uni.getStorageSync(RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY)
    if (stored && typeof stored === 'object') {
      recipeCoverOriginalOnlyMap.value = stored as Record<string, boolean>
    }
  } catch (err) {
    console.warn('[Home] Failed to load recipe cover fallback cache:', err)
  }
}

function persistRecipeCoverOriginalOnlyMap() {
  try {
    uni.setStorageSync(
      RECIPE_COVER_ORIGINAL_ONLY_STORAGE_KEY,
      recipeCoverOriginalOnlyMap.value,
    )
  } catch (err) {
    console.warn('[Home] Failed to persist recipe cover fallback cache:', err)
  }
}

function shouldUseOriginalRecipeCover(imageUrl: string | undefined | null): boolean {
  const storageKey = getRecipeCoverStorageKey(imageUrl)
  return !!(storageKey && recipeCoverOriginalOnlyMap.value[storageKey])
}

function handleRecipeCoverError(recipe: Recipe) {
  const storageKey = getRecipeCoverStorageKey(recipe.coverImageUrl)
  if (!storageKey) {
    return
  }

  if (!recipeCoverOriginalOnlyMap.value[storageKey]) {
    recipeCoverOriginalOnlyMap.value = {
      ...recipeCoverOriginalOnlyMap.value,
      [storageKey]: true
    }
    persistRecipeCoverOriginalOnlyMap()
    recipes.value = recipes.value.map((currentRecipe) => {
      if (currentRecipe.id !== recipe.id) {
        return currentRecipe
      }

      return {
        ...currentRecipe,
        displayCoverUrl: normalizeImageUrl(recipe.coverImageUrl)
      }
    })
    console.warn('[Home] Recipe cover thumbnail failed, falling back to original image:', storageKey)
    return
  }

  console.error('[Home] Recipe cover failed even after fallback:', storageKey)
}

function ensureHealthTagMappingLoaded(): Promise<void> {
  if (healthTagMappingLoaded.value) {
    return Promise.resolve()
  }

  if (!healthTagMappingPromise) {
    healthTagMappingPromise = loadFilterOptions().finally(() => {
      healthTagMappingPromise = null
    })
  }

  return healthTagMappingPromise
}

// 加载筛选项（统一一次拉取，同时填满 filterOptions、shelfOptions 与食材映射表）
function loadFilterOptions(): Promise<void> {
  shelfOptionsLoading.value = true
  shelfOptionsError.value = false
  return Promise.race([
    request({
      url: '/recipes/filter-options',
      method: 'GET',
      quiet: true
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('filter-options timeout')), 8000)
    )
  ]).then((res: any) => {
    if (res?.code === 0 && res.data) {
      // 建立健康标签UUID到label的映射
      const uuidMap: Record<string, string> = {}
      if (res.data.healthTags && Array.isArray(res.data.healthTags)) {
        res.data.healthTags.forEach((tag: any) => {
          if (tag.value && tag.label) {
            uuidMap[tag.value] = tag.label
          }
        })
      }
      healthTagUuidLabelMap.value = uuidMap
      healthTagMappingLoaded.value = true

      // 填充新版橱窗筛选项
      shelfOptions.mainProtein = Array.isArray(res.data.mainProtein) ? res.data.mainProtein : []
      shelfOptions.proteinOptions = Array.isArray(res.data.proteinOptions) ? res.data.proteinOptions : []
      shelfOptions.needs = Array.isArray(res.data.needs) ? res.data.needs : []
      shelfOptions.avoid = Array.isArray(res.data.avoid) ? res.data.avoid : []
      shelfOptions.avoidGroups = Array.isArray(res.data.avoidGroups) ? res.data.avoidGroups : []
      shelfOptions.total = Number(res.data.total || 0)

      if (expandedAvoidGroupIds.value.size === 0 && shelfOptions.avoidGroups.length > 0) {
        initDefaultExpandedAvoidGroups()
      }

      filterOptions.value = {
        lifeStages: [
          { value: '', label: '全部', count: res.data.total || 0 },
          ...res.data.lifeStages || []
        ],
        healthTags: [
          { value: '', label: '全部', count: res.data.total || 0 },
          ...res.data.healthTags || []
        ],
        ingredientTags: res.data.ingredientTags || [],
        ingredientGroups: res.data.ingredientGroups || []
      }

      // Build ingredient name maps（合并 ingredientGroups 与 avoidGroups，保证全覆盖）
      const nameMap: Record<string, string> = {}
      const nameToIds: Record<string, string[]> = {}
      for (const group of filterOptions.value.ingredientGroups) {
        for (const ing of group.ingredients) {
          nameToIds[ing.name] = Array.from(new Set([...(nameToIds[ing.name] || []), ...ing.ids]))
          for (const id of ing.ids) {
            nameMap[id] = ing.name
          }
        }
      }
      for (const group of shelfOptions.avoidGroups) {
        for (const ing of group.items) {
          nameToIds[ing.name] = Array.from(
            new Set([...(nameToIds[ing.name] || []), ...ing.ingredientIds]),
          )
          for (const id of ing.ingredientIds) {
            nameMap[id] = ing.name
          }
        }
      }
      ingredientNameMap.value = nameMap
      ingredientNameToIds.value = nameToIds

      // 把本地持久化的「单品避开食材名」还原成 ID（在首次拉食谱前即可生效）
      const restoredChanged = resolvePersistedExcludedIngredientNames()
      const pendingChanged = applyPendingAvoidAllergenTerms()
      if ((restoredChanged || pendingChanged) && hasMountedHome.value && recipes.value.length > 0) {
        refreshRecipesWithFilters()
      }

      // 筛选项（含食材名→ID 映射）就绪后加载所有狗狗的过敏与挑食备注
      void loadAllergenSuggestion()
    }
  }).catch((err: any) => {
    healthTagMappingLoaded.value = false
    shelfOptionsError.value = true
    console.error('[Home] Load filter options error:', err)
  }).finally(() => {
    shelfOptionsLoading.value = false
  })
}

/**
 * 读取已登录家庭所有狗狗的过敏档案 + 挑食备注（2026-12-30 升级）：
 *   · 只自动勾选结构化过敏档案，绝不自动排除自由文本挑食备注；
 *   · 挑食备注原样展示在抽屉内，命中具体食物名时给可选的「+ 顺手避开」按钮；
 *   · 单狗家庭且用户未手动改过避开时自动带入过敏；多狗家庭不自动套用，在抽屉里按狗一键勾选。
 */
async function loadAllergenSuggestion(): Promise<void> {
  const requestSeq = ++allergenSuggestionSeq
  if (!isLoggedIn.value || dogs.value.length === 0) {
    allergenSuggestion.value = null
    dogAllergyCards.value = []
    dogPickyOnlyCards.value = []
    return
  }

  const targetDogs = dogs.value.slice(0, 6)
  const cards: DogAllergyCard[] = []
  const pickyOnly: Array<{
    dogId: string
    dogName: string
    pickyNote: string
    pickyMatchedFoods: string[]
  }> = []

  await Promise.all(
    targetDogs.map(async (dog) => {
      const dogId = String(dog?.id || '')
      if (!dogId) return
      const dogName = String(dog?.name || '这只狗')
      const pickyNote = String(dog?.pickyFoods || '').trim()
      const pickyMatchedFoods = extractPickyMatchedFoods(pickyNote, allFoodNames.value)

      let profile: any = null
      try {
        const res: any = await dogApi.allergenProfile(dogId)
        if (requestSeq !== allergenSuggestionSeq) return
        if (res?.code === 0) {
          profile = res?.data || null
        }
      } catch {
        profile = null
      }
      if (requestSeq !== allergenSuggestionSeq) return
      const normalizedProfile = normalizeDogAllergenProfile(profile)
      if (!normalizedProfile || !normalizedProfile.hasAnyAllergen) {
        if (pickyNote) {
          pickyOnly.push({ dogId, dogName, pickyNote, pickyMatchedFoods })
        }
        return
      }

      const allergenLabels = Array.from(
        new Set<string>(
          normalizedProfile.allergens
            .filter((item) => String(item.certainty || '').toUpperCase() !== 'RULED_OUT')
            .map((item) => String(item.standardName || item.allergen || '').trim())
            .filter(Boolean),
        ),
      )
      const matchedIngredientNames = normalizedProfile.avoidedIngredientNames
      if (allergenLabels.length === 0 && matchedIngredientNames.length === 0) {
        if (pickyNote) {
          pickyOnly.push({ dogId, dogName, pickyNote, pickyMatchedFoods })
        }
        return
      }

      const { matchedTagIds } = matchAllergenAvoidTagIds(
        normalizedProfile,
        shelfOptions.avoid,
        shelfOptions.total,
      )

      cards.push({
        dogId,
        dogName,
        avatarUrl: dog?.avatarUrl || '',
        allergenCount:
          allergenLabels.length ||
          matchedIngredientNames.length ||
          matchedTagIds.length,
        allergenLabels,
        matchedTagIds,
        matchedIngredientNames,
        pickyNote,
        pickyMatchedFoods,
        profile: normalizedProfile,
      })
    }),
  )

  if (requestSeq !== allergenSuggestionSeq) return

  // 保持与狗狗列表一致的顺序
  const orderMap = new Map(targetDogs.map((d, idx) => [String(d?.id || ''), idx]))
  cards.sort((a, b) => (orderMap.get(a.dogId) ?? 99) - (orderMap.get(b.dogId) ?? 99))
  pickyOnly.sort((a, b) => (orderMap.get(a.dogId) ?? 99) - (orderMap.get(b.dogId) ?? 99))
  dogAllergyCards.value = cards
  dogPickyOnlyCards.value = pickyOnly

  const first = cards[0] || null
  allergenSuggestion.value = first
    ? {
        dogId: first.dogId,
        dogName: first.dogName,
        allergenNames: first.allergenLabels,
        ingredientNames: first.matchedIngredientNames,
        profile: first.profile,
      }
    : null

  // 若先前套用了狗狗过敏筛选，但用户已删掉该狗过敏或修改了档案，自动同步清理残留避开项
  if (shelfSelected.draftDogIds.length > 0) {
    const validCardIdSet = new Set(cards.map((c) => c.dogId))
    const removedDogIds = shelfSelected.draftDogIds.filter((id) => !validCardIdSet.has(id))
    if (removedDogIds.length > 0) {
      const removeSet = new Set(removedDogIds)
      const nextSources: Record<string, string[]> = {}
      const removedKeys: string[] = []
      for (const [key, list] of Object.entries(shelfSelected.draftAvoidSources)) {
        const remaining = list.filter((id) => !removeSet.has(id))
        if (remaining.length > 0) {
          nextSources[key] = remaining
        } else {
          removedKeys.push(key)
        }
      }
      for (const key of removedKeys) {
        if (key.startsWith('tag:')) {
          const tagId = key.slice(4)
          shelfSelected.avoidTagIds = shelfSelected.avoidTagIds.filter((id) => id !== tagId)
        } else if (key.startsWith('food:')) {
          removeExcludedIngredient(key.slice(5))
        }
      }
      shelfSelected.draftDogIds = shelfSelected.draftDogIds.filter((id) => validCardIdSet.has(id))
      shelfSelected.draftAvoidSources = nextSources
      shelfDraft.avoidTagIds = [...shelfSelected.avoidTagIds]
      shelfDraft.draftDogIds = [...shelfSelected.draftDogIds]
      shelfDraft.draftAvoidSources = cloneAvoidSources(nextSources)
      draftFilterState.value.excludedIngredients = [...filterState.value.excludedIngredients]
      newFilters.value = shelfSnapshot()
      if (removedKeys.length > 0 || hasMountedHome.value) {
        refreshRecipesWithFilters()
      }
      if (shelfSelected.draftDogIds.length === 0) return
    }
  }

  // 只有一只狗、有过敏档案且顾客未手动改过避开时，自动套用结构化过敏（不套挑食）
  if (dogs.value.length === 1 && first && !excludedFilterTouchedByUser.value) {
    applyDogAllergyCardAutomatically(first, hasMountedHome.value)
  }
}

function applyDogAllergyCardAutomatically(card: DogAllergyCard, refresh = true) {
  let changed = false
  if (card.matchedTagIds.length > 0) {
    const mergedTags = Array.from(
      new Set([...shelfSelected.avoidTagIds, ...card.matchedTagIds]),
    )
    if (mergedTags.length !== shelfSelected.avoidTagIds.length) {
      changed = true
    }
    shelfSelected.avoidTagIds = mergedTags
    shelfDraft.avoidTagIds = [...mergedTags]
    for (const tagId of card.matchedTagIds) {
      addSourceDog(shelfSelected.draftAvoidSources, `tag:${tagId}`, card.dogId)
    }
  }

  const extraIds: string[] = []
  for (const name of card.matchedIngredientNames) {
    const ids = ingredientNameToIds.value[name]
    if (!Array.isArray(ids) || ids.length === 0) continue
    const foodObj = findAvoidFoodByName(name)
    if (
      foodObj &&
      findCoveringAvoidReason(foodObj, shelfSelected.avoidTagIds, shelfOptions.avoidGroups)
    ) {
      continue
    }
    extraIds.push(...ids)
    addSourceDog(shelfSelected.draftAvoidSources, `food:${name}`, card.dogId)
  }
  if (extraIds.length > 0) {
    const mergedIds = Array.from(
      new Set([...filterState.value.excludedIngredients, ...extraIds]),
    )
    if (mergedIds.length !== filterState.value.excludedIngredients.length) {
      changed = true
    }
    filterState.value.excludedIngredients = mergedIds
    draftFilterState.value.excludedIngredients = [...mergedIds]
  }

  const hadDog = shelfSelected.draftDogIds.includes(card.dogId)
  if (!hadDog) {
    shelfSelected.draftDogIds = [...shelfSelected.draftDogIds, card.dogId]
  }
  pruneCoveredActiveExcludedIngredients()
  if (changed || !hadDog) {
    persistAvoidOnly()
    newFilters.value = shelfSnapshot()
    if (refresh) {
      refreshRecipesWithFilters()
    }
  }
}

// 加载食谱
function loadRecipes(isRefresh = false) {
  if (loading.value) return

  // 如果没有更多数据且不是刷新，直接返回
  if (!hasMore.value && !isRefresh) {
    return
  }

  loading.value = true
  const requestSeq = ++recipeRequestSeq
  if (recipeLoadTimeout) clearTimeout(recipeLoadTimeout)
  recipeLoadTimeout = setTimeout(() => {
    if (loading.value && requestSeq === recipeRequestSeq) {
      loading.value = false
      uni.showToast({ title: '加载超时，请下拉刷新', icon: 'none' })
    }
  }, 12000)

  // 如果是刷新，重置页码
  if (isRefresh) {
    currentPage.value = 1
  }

  // 构建筛选参数、搜索、排序和分页参数
  const params: any = {
    page: currentPage.value,
    pageSize: pageSize
  }
  const requestPage = currentPage.value
  if (newFilters.value.proteinKeys.length > 0) {
    params.proteinKeys = newFilters.value.proteinKeys.join(',')
  }
  if (newFilters.value.mainProteinNodeIds.length > 0) {
    params.mainProteinNodeIds = newFilters.value.mainProteinNodeIds.join(',')
  }
  if (newFilters.value.needTagIds.length > 0) {
    params.needTagIds = newFilters.value.needTagIds.join(',')
  }
  if (newFilters.value.avoidTagIds.length > 0) {
    params.avoidTagIds = newFilters.value.avoidTagIds.join(',')
  }
  if (newFilters.value.includeIngredientNames.length > 0) {
    params.includeIngredientNames = newFilters.value.includeIngredientNames.join(',')
  }
  if (newFilters.value.includeTagIds.length > 0) {
    params.includeTagIds = newFilters.value.includeTagIds.join(',')
  }
  if (filterState.value.excludedIngredients.length > 0) {
    params.excludeIngredients = filterState.value.excludedIngredients.join(',')
  }
  const dogExcludeNames = resolveDogExcludeIngredientNames(shelfSelected.draftDogIds)
  if (dogExcludeNames.length > 0) {
    params.excludeIngredientNames = dogExcludeNames.join(',')
    params.autoAvoidFallback = '1'
  }
  if (filterState.value.selectedLifeStages.length > 0) {
    params.lifeStages = filterState.value.selectedLifeStages.join(',')
  }
  if (searchQuery.value.trim()) {
    params.search = searchQuery.value.trim()
  }
  if (sortBy.value !== 'newest') {
    params.sortBy = sortBy.value
  }

  request({
    url: '/recipes',
    method: 'GET',
    data: params,
    quiet: true
  }).then((res: any) => {
    if (requestSeq !== recipeRequestSeq) return
    if (res.code === 0 && res.data) {
      const newRecipes = (res.data.data || []).map((recipe: Recipe) => {
        // 如果后端已随列表返回缓存参考价，直接写入 referencePriceMap 避免闪烁
        const inlinePrice = Number(recipe.referencePricePer100g)
        if (Number.isFinite(inlinePrice) && inlinePrice > 0) {
          referencePriceMap.value[recipe.id] = {
            minPricePer100g: inlinePrice,
            priceByRecipeId: { [recipe.id]: inlinePrice },
          }
        }
        return {
          ...recipe,
          displayCoverUrl: isKnownStaleRecipeCoverUrl(recipe.coverImageUrl)
            ? ''
            : getRecipeCoverImageUrl(recipe.coverImageUrl, {
              skipOptimization: shouldUseOriginalRecipeCover(recipe.coverImageUrl)
            })
        }
      })

      if (isRefresh) {
        recipes.value = newRecipes
        if (newRecipes.length === 0 && (searchQuery.value || hasActiveSearchFilter.value)) {
          trackTelemetryEvent({
            eventType: 'SEARCH_ACTION',
            eventName: 'home_search_zero_result',
            funnelKey: 'fresh_food',
            properties: {
              keyword: String(searchQuery.value || searchInputText.value || '').trim().slice(0, 40) || 'filter_combo',
            },
          })
        }
      } else {
        recipes.value = [...recipes.value, ...newRecipes]
      }

      scheduleInitialRecipeRender(requestPage)
      scheduleStaleRecipeCoverReveal()

      // 拉取尚未有参考价的食谱（已有缓存价的会被 loadReferencePrices 自动跳过）
      loadReferencePrices(newRecipes.map((recipe: Recipe) => recipe.id))

      // 更新分页状态
      totalCount.value = res.data.total || 0
      hasMore.value = res.data.hasMore !== undefined ? res.data.hasMore : false

      if (hasMore.value) {
        currentPage.value++
      }
    } else {
      console.warn('[Home] Unexpected response:', res)
      hasMore.value = false
    }
  }).catch((err: any) => {
    console.error('[Home] Load recipes error:', err)
    hasMore.value = false
    uni.showToast({
      title: '加载失败',
      icon: 'none'
    })
  }).finally(() => {
    if (requestSeq === recipeRequestSeq) {
      if (recipeLoadTimeout) {
        clearTimeout(recipeLoadTimeout)
        recipeLoadTimeout = null
      }
      loading.value = false
      if (isRefresh) {
        uni.stopPullDownRefresh()
      }
    }
    if (pendingShelfRefresh && !loading.value) {
      pendingShelfRefresh = false
      refreshRecipesWithFilters()
    }
  })
}

// ==================== 筛选相关方法 ====================

/**
 * 列表刷新前的统一复位。
 *
 * 参考价必须一起清空：loadReferencePrices 会跳过"已经在 map 里"的 id，
 * 不清的话刷新后永远显示上一次的价格；同时把请求代次 +1，
 * 让刷新前发出的旧请求回来时不再写进 map。
 */
function resetRecipeListForRefresh() {
  recipes.value = []
  visibleRecipesCount.value = 0
  hasMore.value = true
  currentPage.value = 1
  referencePriceMap.value = {}
  referencePriceRequestSeq += 1
}

function refreshRecipesWithFilters() {
  if (loading.value) {
    pendingShelfRefresh = true
    return
  }
  resetRecipeListForRefresh()
  loadRecipes(true)
}

// 切换排除食材（按名称，一次性排除所有同名ID）
function toggleExcludedIngredient(ingredientName: string) {
  // 顾客自己动过之后就不再自动套用档案里的过敏，免得把他的选择冲掉
  excludedFilterTouchedByUser.value = true
  const allIds = ingredientNameToIds.value[ingredientName] || []
  const isExcluded = allIds.some(id => draftFilterState.value.excludedIngredients.includes(id))
  if (isExcluded) {
    for (const id of allIds) {
      const idx = draftFilterState.value.excludedIngredients.indexOf(id)
      if (idx > -1) draftFilterState.value.excludedIngredients.splice(idx, 1)
    }
  } else {
    draftFilterState.value.excludedIngredients.push(...allIds)
  }
}

// 获取已排除食材的去重名称列表
function getExcludedIngredientNames(): string[] {
  const names = new Set<string>()
  for (const id of filterState.value.excludedIngredients) {
    const name = ingredientNameMap.value[id]
    if (name) names.add(name)
  }
  return Array.from(names)
}

function getDraftExcludedIngredientNames(): string[] {
  const names = new Set<string>()
  for (const id of draftFilterState.value.excludedIngredients) {
    const name = ingredientNameMap.value[id]
    if (name) names.add(name)
  }
  return Array.from(names)
}

// 移除已选排除食材（按名称，移除所有同名ID）
function removeExcludedIngredient(ingredientName: string) {
  const allIds = ingredientNameToIds.value[ingredientName] || []
  for (const id of allIds) {
    const idx = filterState.value.excludedIngredients.indexOf(id)
    if (idx > -1) {
      filterState.value.excludedIngredients.splice(idx, 1)
    }
  }
}

function removeDraftExcludedIngredient(ingredientName: string) {
  const allIds = ingredientNameToIds.value[ingredientName] || []
  for (const id of allIds) {
    const idx = draftFilterState.value.excludedIngredients.indexOf(id)
    if (idx > -1) {
      draftFilterState.value.excludedIngredients.splice(idx, 1)
    }
  }
}

// 清除所有筛选（含橱窗三筛选、搜索与排序）
function clearAllFilters() {
  resetShelfAll()
}

// 重置筛选
function resetFilters() {
  clearAllFilters()
}

// 查看食谱详情
function viewRecipe(recipeId: string, dogId?: string | null) {
  const query = [`recipeId=${encodeURIComponent(recipeId)}`]
  if (dogId) {
    query.push(`dogId=${encodeURIComponent(dogId)}`)
  }

  uni.navigateTo({
    url: `/pages/recipe-detail/index?${query.join('&')}`
  })
}

// 获取生命阶段标签
// 拉取食谱参考价（每100g、已含运费）。接口未就绪或失败时静默降级：不展示价格。
const tastingPackEntry = ref({
  visible: false,
  name: '试吃装',
  desc: '多味尝鲜 · 顺丰包邮',
  priceText: '',
  code: '',
})

/**
 * 试吃装入口。
 *
 * 只在"开放且确实有货"时展示 —— 首页摆一个点进去是空的入口，
 * 比不摆更伤信任。整段逻辑失败一律静默：首页不该因为一个次要入口而报错。
 */
async function loadTastingPackEntry() {
  try {
    const res = await fetchTastingPacks()
    if (res.code !== 0 || !res.data?.enabled) {
      tastingPackEntry.value.visible = false
      return
    }
    const items = res.data.items || []
    if (items.length === 0) {
      tastingPackEntry.value.visible = false
      return
    }

    const first = items[0]
    const bagsPerRecipe = Math.max(1, Number(first.bagsPerRecipe) || 2)
    const totalBags = first.items.length * bagsPerRecipe
    const validPrices = items
      .map((item) => Number(item.unitPrice))
      .filter((p) => Number.isFinite(p) && p > 0)
    const minPrice = validPrices.length > 0 ? Math.min(...validPrices) : first.unitPrice
    tastingPackEntry.value = {
      visible: true,
      name: '试吃装',
      desc: `${first.items.length}味共${totalBags}袋 · 顺丰包邮`,
      priceText: items.length === 1 ? `¥${first.unitPrice}/套` : `¥${minPrice}起`,
      code: items.length === 1 ? first.code : '',
    }
  } catch (error) {
    // 入口失败不影响首页其它内容
  }
}

function goTastingPack() {
  const code = tastingPackEntry.value.code
  uni.navigateTo({
    url: code
      ? `/pages/tasting-pack/index?packId=${encodeURIComponent(code)}`
      : '/pages/tasting-pack/list',
  })
}

async function loadReferencePrices(recipeIds: string[]) {
  const targetIds = recipeIds.filter((id) => Boolean(id) && !referencePriceMap.value[id])
  if (targetIds.length === 0) return

  const requestSeq = referencePriceRequestSeq

  try {
    const res: any = await request({
      url: '/recipes/reference-prices',
      method: 'GET',
      data: { ids: targetIds.join(',') },
      quiet: true,
      suppressErrorToast: true,
    })

    if (res?.code !== 0) return
    // 刷新已经发生：这份响应属于上一轮，丢弃，等新请求的结果
    if (requestSeq !== referencePriceRequestSeq) return

    const items = Array.isArray(res?.data?.items) ? res.data.items : []
    items.forEach((item: any) => {
      const recipeId = item?.recipeId
      const minPricePer100g = Number(item?.minPricePer100g)
      // 只收有限正数：挡住 Number(null) === 0 → 首页显示 ¥0.00/100g
      if (!recipeId || !Number.isFinite(minPricePer100g) || !(minPricePer100g > 0)) return

      const priceByRecipeId: Record<string, number> = {}
      const lifeStagePrices = Array.isArray(item?.lifeStagePrices)
        ? item.lifeStagePrices
        : []
      lifeStagePrices.forEach((entry: any) => {
        const versionRecipeId = String(entry?.recipeId || '')
        const price = Number(entry?.pricePer100g)
        if (versionRecipeId && Number.isFinite(price) && price > 0) {
          priceByRecipeId[versionRecipeId] = price
        }
      })

      referencePriceMap.value[recipeId] = { minPricePer100g, priceByRecipeId }
    })
  } catch (error) {
    console.warn('[Home] Load reference prices failed:', error)
  }
}

function formatReferencePrice(amount: number): string {
  return Number(amount).toFixed(2)
}

function formatStatNum(num: number | undefined): string {
  if (!num || num < 1) return '0'
  if (num >= 10000) return (num / 10000).toFixed(1).replace(/\.0$/, '') + 'w'
  if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(num)
}


// 下拉刷新
onPullDownRefresh(() => {
  resetRecipeListForRefresh()
  loadRecipes(true)
  loadTastingPackEntry()
})

// 上拉加载更多
onReachBottom(() => {
  if (!loading.value && hasMore.value) {
    loadRecipes()
  }
})

// ==================== 跳转方法 ====================

// 跳转到狗狗列表
const goToDogList = () => {
  uni.navigateTo({ url: '/pages/dog-profile-list/index' })
}

// 跳转到创建狗狗（统一入口：带来源埋点，建档成功后回到首页）
const goToDogCreate = () => {
  navigateToDogCreate({ source: 'home' })
}

// 跳转到狗狗详情
const goToDogDetail = (dogId: string) => {
  uni.navigateTo({ url: resolveDogProfileEntryRoute(dogId) })
}

// 跳转到订单列表
const goToOrderList = () => {
  uni.navigateTo({ url: '/pages/orders-list/index' })
}

// 跳转到健康管理
const goToHealthRecords = () => {
  if (!isLoggedIn.value) {
    checkLoginAndNavigate('/pages/dog-profile-health/index?from=home')
    return
  }

  if (dogs.value.length === 0) {
    uni.showToast({ title: '请先创建狗狗档案', icon: 'none' })
    goToDogCreate()
    return
  }

  uni.navigateTo({ url: '/pages/dog-profile-health/index?from=home' })
}

// 跳转到饭量计算
const goToCalculatePortion = () => {
  uni.navigateTo({ url: '/pages/calculate-portion/index' })
}

// 关闭登录Banner
const closeBanner = () => {
  showLoginBanner.value = false
  const today = new Date().toDateString()
  uni.setStorageSync('loginBannerClosed', true)
  uni.setStorageSync('loginBannerClosedDate', today)
}

/**
 * 跳转登录页。
 *
 * redirect 由调用方给（例如首页的定制卡）：游客点"食谱定制"，如果登录完落回首页，
 * 他刚点的那件事就丢了，还得自己再找一遍入口。
 * 参数只认字符串 —— 模板里 `@tap="goToLogin"` 会把事件对象当第一个参数传进来。
 */
const goToLogin = (redirect?: unknown) => {
  const target = typeof redirect === 'string' ? redirect.trim() : ''
  uni.navigateTo({
    url: target
      ? `/pages/login/index?redirect=${encodeURIComponent(target)}`
      : '/pages/login/index'
  })
}

// 检查登录状态并跳转
const checkLoginAndNavigate = (url: string) => {
  if (!isLoggedIn.value) {
    uni.showModal({
      title: '提示',
      content: '该功能需要登录后使用，是否立即登录？',
      success: (res) => {
        if (res.confirm) {
          // 带上目标页：登录后直接回到顾客刚点的地方（与定制页同一套 redirect 约定）
          goToLogin(url)
        }
      }
    })
    return
  }
  uni.navigateTo({ url })
}

// 配置分享功能
defineOptions({
  onShareAppMessage() {
    trackShareAction('app_message', 'pages/home/index')
    console.log('[Home Share] ========== 转发给朋友分享函数被调用 ==========')
    const config = {
      title: 'Setar赛文的食堂 - 鲜食制作&健康管理',
      imageUrl: CURRENT_SHARE_CONFIG.homeImageUrl,
      path: '/pages/home/index'
    }
    console.log('[Home Share] 分享配置:', JSON.stringify(config, null, 2))
    console.log('[Home Share] 图片URL:', config.imageUrl)
    return config
  },
  onShareTimeline() {
    trackShareAction('timeline', 'pages/home/index')
    console.log('[Home Share] ========== 分享到朋友圈函数被调用 ==========')
    const config = {
      title: 'Setar赛文的食堂 - 鲜食制作&健康管理',
      imageUrl: CURRENT_SHARE_CONFIG.homeImageUrl
    }
    console.log('[Home Share] 朋友圈配置:', JSON.stringify(config, null, 2))
    console.log('[Home Share] 图片URL:', config.imageUrl)
    return config
  }
})
</script>

<style scoped>
/* ==========================================================
   Setar赛文的食堂 首页 · 高级质感风（深墨绿 + 金色）
   全局设计规范见 App.vue 中 page 级别的 CSS 变量
   ========================================================== */

.home-container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding-bottom: calc(48rpx + env(safe-area-inset-bottom));
}

/* ---------- 首页疫苗临期轻提醒条 ---------- */
.vaccine-home-banner {
  margin: 24rpx;
  padding: 18rpx 22rpx;
  border-radius: 22rpx;
  background: #edf7f1;
  border: 1rpx solid #cbe4d5;
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.vaccine-home-banner--overdue {
  background: #fff6f2;
  border-color: #f3d2c6;
}

.vaccine-home-banner__icon {
  font-size: 32rpx;
  flex-shrink: 0;
}

.vaccine-home-banner__body {
  flex: 1;
  min-width: 0;
}

.vaccine-home-banner__title {
  display: block;
  font-size: 25rpx;
  font-weight: 700;
  color: #164f38;
}

.vaccine-home-banner--overdue .vaccine-home-banner__title {
  color: #9e392b;
}

.vaccine-home-banner__desc {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #5b7265;
  line-height: 1.4;
}

.vaccine-home-banner--overdue .vaccine-home-banner__desc {
  color: #8f5c52;
}

.vaccine-home-banner__cta {
  flex-shrink: 0;
  font-size: 23rpx;
  font-weight: 700;
  color: #0f7b49;
}

.vaccine-home-banner--overdue .vaccine-home-banner__cta {
  color: #b4453a;
}

/* ---------- 登录引导Banner ---------- */
.login-banner {
  background: linear-gradient(135deg, #14291f 0%, #1e3a2f 60%, #2b5040 100%);
  padding: 20rpx 28rpx;
}

.banner-content {
  display: flex;
  align-items: center;
}

.banner-accent {
  width: 6rpx;
  height: 56rpx;
  border-radius: 999rpx;
  background: linear-gradient(180deg, #d8bc85 0%, #b08d4f 100%);
  margin-right: 20rpx;
  flex-shrink: 0;
}

.banner-text {
  flex: 1;
  margin-right: 16rpx;
}

.banner-title {
  font-size: 26rpx;
  color: #f3eddd;
  line-height: 38rpx;
  letter-spacing: 1rpx;
}

.banner-actions {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.banner-login-btn {
  background: linear-gradient(135deg, #d8bc85 0%, #b08d4f 100%);
  color: #1e3a2f;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: bold;
  letter-spacing: 1rpx;
  box-shadow: 0 6rpx 16rpx rgba(0, 0, 0, 0.18);
}

.banner-close {
  font-size: 44rpx;
  color: rgba(243, 237, 221, 0.7);
  line-height: 1;
  padding: 0 4rpx;
}

/* ---------- 顶部品牌区 ---------- */
.header-section {
  background: linear-gradient(150deg, #14291f 0%, #1e3a2f 55%, #2b5040 100%);
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
  height: 240rpx;
  padding: 0;
  position: relative;
  overflow: hidden;
}

.header-section::before {
  content: '';
  position: absolute;
  right: -80rpx;
  top: -60rpx;
  width: 320rpx;
  height: 320rpx;
  border-radius: 50%;
  background: rgba(216, 188, 133, 0.12);
}

.header-section::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 4rpx;
  background: linear-gradient(90deg, rgba(216, 188, 133, 0) 0%, #b08d4f 50%, rgba(216, 188, 133, 0) 100%);
}

/* ---------- 快捷功能入口 ---------- */
.quick-actions {
  display: flex;
  align-items: stretch;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  margin: -36rpx 24rpx 0;
  border-radius: 28rpx;
  padding: 34rpx 12rpx;
  box-shadow: 0 16rpx 44rpx rgba(20, 41, 31, 0.32);
  position: relative;
  z-index: 2;
}

.action-item {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}

.action-icon {
  width: 60rpx;
  height: 60rpx;
  display: block;
  flex-shrink: 0;
  margin-bottom: 8rpx;
}

.action-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #f3eddd;
  letter-spacing: 1rpx;
}

.action-divider {
  width: 1rpx;
  background: rgba(216, 188, 133, 0.35);
  margin: 10rpx 0;
}

/* ---------- 通用区块 ---------- */
.section {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  margin: 24rpx;
  border-radius: 28rpx;
  padding: 28rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 22rpx;
}

.section-heading {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.section-accent {
  width: 8rpx;
  height: 34rpx;
  border-radius: 999rpx;
  background: linear-gradient(180deg, #d8bc85 0%, #b08d4f 100%);
  flex-shrink: 0;
}

.section-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  letter-spacing: 2rpx;
}

.section-more {
  display: flex;
  align-items: center;
  color: #968f6d;
  font-size: 24rpx;
}

.arrow {
  margin-left: 6rpx;
  font-size: 28rpx;
  color: #b08d4f;
}

/* ---------- 狗狗卡片（紧凑单行） ---------- */
.dog-scroll {
  white-space: nowrap;
  padding-right: 20rpx;
  overflow-x: scroll;
  -webkit-overflow-scrolling: touch;
}

.dog-scroll::-webkit-scrollbar {
  display: none;
}

.dog-compact-item {
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  background: #eef2e4;
  border: 1rpx solid #dbe2c6;
  border-radius: 999rpx;
  padding: 10rpx 24rpx 10rpx 10rpx;
  margin-right: 16rpx;
  vertical-align: top;
}

.dog-compact-avatar {
  width: 64rpx;
  height: 64rpx;
  border-radius: 999rpx;
  display: block;
  flex-shrink: 0;
  background: #e6e6e6;
  border: 2rpx solid #d8c9a8;
  box-sizing: border-box;
}

.dog-compact-copy {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.dog-compact-name {
  font-size: 26rpx;
  font-weight: bold;
  color: #26261f;
}

.dog-compact-weight {
  font-size: 20rpx;
  color: #968f6d;
}

.dog-compact-add {
  border: 1rpx dashed #c2c9a4;
  background: #fbfcf7;
  color: #968f6d;
}

.dog-compact-add .add-icon {
  font-size: 36rpx;
  line-height: 1;
  color: #b08d4f;
}

.dog-compact-add .add-text {
  font-size: 24rpx;
}

/* ---------- 空状态 ---------- */
.empty-dog-section {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  margin: 24rpx;
  border-radius: 28rpx;
  padding: 56rpx 40rpx;
  text-align: center;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.empty-ornament {
  width: 120rpx;
  height: 120rpx;
  margin: 0 auto 30rpx;
  border-radius: 50%;
  background: #f2ede0;
  border: 2rpx solid #ddcfa8;
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-ornament-inner {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  background: linear-gradient(160deg, #2b5040 0%, #1e3a2f 100%);
}

.empty-title {
  display: block;
  font-size: 16px;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 8px;
}

.empty-desc {
  display: block;
  font-size: 14px;
  color: #968f6d;
  margin-bottom: 20px;
}

.create-btn {
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  color: #f3eddd;
  border: none;
  border-radius: 999rpx;
  padding: 10px 30px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 1px;
  box-shadow: 0 10rpx 24rpx rgba(30, 58, 47, 0.28);
}

/* ---------- 食谱橱窗 ---------- */
/* ===== 首页特色入口行（定制食谱 + 试吃装左右并排；单卡时自动全宽） ===== */
.home-featured-entries {
  margin: 28rpx 28rpx 0;
}

.home-featured-entries--split {
  display: flex;
  align-items: stretch;
  gap: 18rpx;
}

/* ===== 食谱定制入口卡：常驻，任何登录状态都展示 ===== */
.custom-recipe-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  margin: 0;
  padding: 28rpx 24rpx;
  background: linear-gradient(155deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  border-radius: 28rpx;
  box-shadow: 0 14rpx 34rpx rgba(20, 41, 31, 0.24);
  box-sizing: border-box;
}

.custom-recipe-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.custom-recipe-heading {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.custom-recipe-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #f6efe0;
  letter-spacing: 2rpx;
}


.custom-recipe-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  line-height: 1.45;
  color: #cfe0d5;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}


.custom-recipe-action {
  display: flex;
  align-items: center;
  gap: 4rpx;
  flex-shrink: 0;
  padding: 12rpx 24rpx;
  border: 1rpx solid rgba(216, 188, 133, 0.7);
  border-radius: 999rpx;
}

.custom-recipe-action-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rpx;
}

.custom-recipe-action-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #f3eddd;
}

.custom-recipe-action-fee {
  font-size: 18rpx;
  line-height: 1.3;
  color: rgba(246, 239, 224, 0.78);
  white-space: nowrap;
}

.custom-recipe-arrow {
  font-size: 30rpx;
  color: #d8bc85;
  line-height: 1;
}

.recipe-showcase-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 40rpx 28rpx 20rpx;
  gap: 16rpx;
}

.recipe-showcase-header .section-title {
  font-size: 36rpx;
  font-weight: 700;
  color: #26261f;
  flex-shrink: 0;
}

.recipe-count {
  font-size: 24rpx;
  color: #968f6d;
  margin-left: auto;
}

.clear-all {
  font-size: 24rpx;
  color: #b08d4f;
  font-weight: 600;
  flex-shrink: 0;
}

/* ---------- 固定筛选栏 ---------- */
.filter-bar {
  position: -webkit-sticky;
  position: sticky;
  top: 0;
  z-index: 20;
  background: #f0f3e9;
  padding: 16rpx 28rpx;
  border-bottom: 1rpx solid #e3e6d4;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12rpx;
}

/* ---------- 食谱列表 ---------- */
.recipe-list {
  padding: 8rpx 24rpx 24rpx;
}

.recipe-card {
  background-color: #fbfcf7;
  border-radius: 28rpx;
  overflow: hidden;
  margin-bottom: 28rpx;
  box-shadow: 0 10rpx 32rpx rgba(30, 46, 36, 0.08);
  border: 1rpx solid #e5e8d4;
  contain: layout style;
}

.card-hover {
  opacity: 0.94;
}

.recipe-cover-wrapper {
  width: 100%;
  height: 380rpx;
  position: relative;
  overflow: hidden;
  contain: layout;
}

.recipe-cover {
  width: 100%;
  height: 100%;
  display: block;
}

.recipe-cover.placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(150deg, #24493a 0%, #1e3a2f 60%, #14291f 100%);
}

.placeholder-text {
  font-size: 120rpx;
  font-weight: bold;
  color: rgba(216, 188, 133, 0.9);
  font-family: Georgia, 'Times New Roman', serif;
}

.recipe-cover-badge-gradient {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: flex-end;
  padding: 56rpx 24rpx 20rpx;
  box-sizing: border-box;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(20, 26, 21, 0) 0%, rgba(20, 26, 21, 0.55) 100%);
}

.recipe-cover-title-badge {
  max-width: 340rpx;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(22, 34, 27, 0.62);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  color: #f0e6cd;
  font-size: 22rpx;
  font-weight: 500;
  line-height: 32rpx;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recipe-cover-view-badge {
  position: absolute;
  top: 20rpx;
  right: 20rpx;
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(22, 34, 27, 0.58);
  border: 1rpx solid rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  pointer-events: none;
}

.recipe-cover-view-icon {
  width: 26rpx;
  height: 26rpx;
  flex-shrink: 0;
}

.recipe-cover-view-text {
  font-size: 22rpx;
  font-weight: 500;
  color: #f6efe0;
  line-height: 1;
}

.recipe-info {
  padding: 26rpx 28rpx 28rpx;
  position: relative;
  z-index: 1;
  background-color: #fbfcf7;
  transform: translateZ(0);
  will-change: transform;
}

.recipe-name-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 12rpx;
}

.recipe-name-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex: 1;
  min-width: 0;
  flex-wrap: wrap;
}

.recipe-orderable-badge {
  flex-shrink: 0;
  font-size: 20rpx;
  color: #1e3a2f;
  background: linear-gradient(160deg, #f0e6cd 0%, #e8d9b6 100%);
  border: 1rpx solid #d8c49a;
  border-radius: 12rpx;
  padding: 4rpx 14rpx;
  letter-spacing: 1rpx;
}

.recipe-price-label {
  font-size: 22rpx;
  color: #968f6d;
  letter-spacing: 1rpx;
  flex-shrink: 0;
}

.recipe-price-text {
  font-size: 30rpx;
  font-weight: bold;
  color: #a9843e;
  font-family: Georgia, 'Times New Roman', serif;
  white-space: nowrap;
}

.recipe-name {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.4;
  word-break: break-all;
  overflow-wrap: break-word;
  min-height: 45rpx;
  min-width: 0;
}

.ingredients {
  font-size: 25rpx;
  color: #6b6653;
  line-height: 1.65;
  display: flex;
  align-items: flex-start;
}

.ingredients-label {
  color: #968f6d;
  flex-shrink: 0;
}

.ingredients-list {
  flex: 1;
  min-width: 0;
  word-break: break-word;
  overflow-wrap: break-word;
}

.ingredients-item,
.ingredients-sep {
  display: inline;
}

/* ---------- 状态 ---------- */
.loading-state,
.no-more {
  text-align: center;
  padding: 40rpx 0;
  color: #968f6d;
  font-size: 26rpx;
  letter-spacing: 2rpx;
}

.empty-recipe-state {
  text-align: center;
  padding: 100rpx 40rpx;
}

.empty-recipe-state .empty-ornament {
  margin-bottom: 32rpx;
}

.empty-recipe-state .empty-title {
  font-size: 34rpx;
  font-weight: bold;
  margin-bottom: 16rpx;
  color: #26261f;
}

.empty-recipe-state .empty-subtitle {
  font-size: 26rpx;
  line-height: 1.6;
  margin-bottom: 44rpx;
  color: #968f6d;
}

.btn-reset {
  width: 260rpx;
  height: 76rpx;
  line-height: 76rpx;
  margin: 0 auto;
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  letter-spacing: 2rpx;
  box-shadow: 0 10rpx 24rpx rgba(30, 58, 47, 0.25);
}

/* 试吃装入口：与定制食谱同排左右并列，采用暖香槟米金色做明暗区分 */
.tasting-pack-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  margin: 0;
  padding: 28rpx 24rpx;
  background: linear-gradient(155deg, #fbf7ee 0%, #f3e9d2 100%);
  border: 1rpx solid rgba(185, 141, 68, 0.45);
  border-radius: 28rpx;
  box-shadow: 0 12rpx 28rpx rgba(122, 92, 40, 0.12);
  box-sizing: border-box;
}

/* 并排双卡布局：两张卡片等宽等高、单行小字、底部按钮基线齐平 */
.home-featured-entries--split .custom-recipe-section,
.home-featured-entries--split .tasting-pack-entry {
  flex: 1;
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx 20rpx 20rpx;
  border-radius: 24rpx;
}

.home-featured-entries--split .custom-recipe-body,
.home-featured-entries--split .tpe-body {
  flex: 0 0 auto;
}

.home-featured-entries--split .custom-recipe-heading,
.home-featured-entries--split .tpe-heading {
  gap: 10rpx;
}

.home-featured-entries--split .section-accent {
  height: 28rpx;
}

.home-featured-entries--split .custom-recipe-title,
.home-featured-entries--split .tpe-title {
  font-size: 30rpx;
  letter-spacing: 1rpx;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.home-featured-entries--split .custom-recipe-desc,
.home-featured-entries--split .tpe-desc {
  margin-top: 8rpx;
  font-size: 21rpx;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.home-featured-entries--split .custom-recipe-action,
.home-featured-entries--split .tpe-action {
  width: 100%;
  box-sizing: border-box;
  justify-content: space-between;
  padding: 10rpx 16rpx 10rpx 18rpx;
}

.home-featured-entries--split .custom-recipe-action-copy,
.home-featured-entries--split .tpe-action-copy {
  flex-direction: row;
  align-items: baseline;
  justify-content: flex-start;
  gap: 8rpx;
  flex: 1;
  min-width: 0;
}

.home-featured-entries--split .custom-recipe-action-text,
.home-featured-entries--split .tpe-action-text {
  font-size: 24rpx;
  white-space: nowrap;
}

.home-featured-entries--split .custom-recipe-action-fee,
.home-featured-entries--split .tpe-action-fee {
  font-size: 20rpx;
  font-weight: 600;
}

.home-featured-entries--split .custom-recipe-arrow,
.home-featured-entries--split .tpe-arrow {
  font-size: 26rpx;
}

.tpe-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.tpe-heading {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.section-accent--tasting {
  background: linear-gradient(180deg, #c99a4d 0%, #9c6f2b 100%);
}

.tpe-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #1e3a2f;
  letter-spacing: 2rpx;
}

.tpe-desc {
  margin-top: 12rpx;
  font-size: 24rpx;
  line-height: 1.45;
  color: #6d5d43;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tpe-action {
  display: flex;
  align-items: center;
  gap: 4rpx;
  flex-shrink: 0;
  padding: 12rpx 24rpx;
  background: rgba(255, 255, 255, 0.68);
  border: 1rpx solid rgba(158, 116, 50, 0.45);
  border-radius: 999rpx;
}

.tpe-action-copy {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rpx;
}

.tpe-action-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.tpe-action-fee {
  font-size: 18rpx;
  line-height: 1.3;
  color: #7a5c28;
  white-space: nowrap;
}

.tpe-arrow {
  font-size: 30rpx;
  color: #9e7432;
  line-height: 1;
}


.shelf-filter {
  width: 100%;
}

.sf-bar {
  width: 100%;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.sf-pills-scroll {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}

.sf-pills-row {
  display: inline-flex;
  align-items: center;
  gap: 12rpx;
  padding-right: 4rpx;
}

.sf-tools {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
  padding-left: 12rpx;
  border-left: 1rpx solid #dfe3ce;
}

.sf-tool-btn {
  position: relative;
  height: 64rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #dce1ca;
  color: #5c5746;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex-shrink: 0;
}

.sf-tool-btn--icon {
  width: 64rpx;
}

.sf-tool-btn--sort {
  padding: 0 18rpx;
  gap: 6rpx;
}

.sf-tool-btn.is-lit {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #f3eddd;
}

.sf-icon-search {
  position: relative;
  width: 24rpx;
  height: 24rpx;
  border: 3rpx solid currentColor;
  border-radius: 50%;
  box-sizing: border-box;
  flex-shrink: 0;
  transform: translate(-2rpx, -2rpx);
}

.sf-icon-search::after {
  content: '';
  position: absolute;
  width: 10rpx;
  height: 3rpx;
  border-radius: 999rpx;
  background: currentColor;
  right: -7rpx;
  bottom: -4rpx;
  transform: rotate(45deg);
}

.sf-icon-search--muted {
  color: #7a745b;
}

.sf-icon-ban {
  position: relative;
  width: 22rpx;
  height: 22rpx;
  border: 2.5rpx solid currentColor;
  border-radius: 50%;
  box-sizing: border-box;
  flex-shrink: 0;
}

.sf-icon-ban::after {
  content: '';
  position: absolute;
  left: 2rpx;
  right: 2rpx;
  top: 50%;
  height: 2.5rpx;
  background: currentColor;
  transform: translateY(-50%) rotate(-45deg);
}

.sf-tool-dot {
  position: absolute;
  top: 4rpx;
  right: 4rpx;
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background: #c45a36;
  border: 2rpx solid #fbfcf7;
}

.sf-tool-sort-text {
  font-size: 23rpx;
  font-weight: 500;
}

.sf-tool-sort-arrow {
  font-size: 22rpx;
  opacity: 0.78;
}

.sf-search-wrap {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.sf-search-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.sf-search-box {
  flex: 1;
  min-width: 0;
  height: 68rpx;
  padding: 0 20rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #1e3a2f;
  display: flex;
  align-items: center;
  gap: 12rpx;
  box-sizing: border-box;
}

.sf-search-input {
  flex: 1;
  min-width: 0;
  font-size: 25rpx;
  color: #26261f;
  height: 64rpx;
  line-height: 64rpx;
}

.sf-search-placeholder {
  color: #9c9680;
  font-size: 24rpx;
}

.sf-search-clear {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: #e6e8dc;
  color: #6b6653;
  font-size: 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sf-search-collapse {
  font-size: 24rpx;
  font-weight: 600;
  color: #5e5947;
  padding: 8rpx 6rpx;
  flex-shrink: 0;
}

.sf-search-assist {
  background: #fbfcf7;
  border: 1rpx solid #e0e4cf;
  border-radius: 20rpx;
  padding: 16rpx 18rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.sf-search-assist-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sf-search-assist-tip {
  font-size: 22rpx;
  color: #8a8468;
}

.sf-search-hot-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.sf-hot-chip {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #f0f3e9;
  border: 1rpx solid #dce2cb;
  font-size: 23rpx;
  color: #3d4537;
}

.sf-intent-pair {
  display: flex;
  align-items: stretch;
  gap: 14rpx;
}

.sf-intent-btn {
  flex: 1;
  min-width: 0;
  min-height: 70rpx;
  padding: 10rpx 18rpx;
  border-radius: 16rpx;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  font-size: 24rpx;
  font-weight: 600;
  box-sizing: border-box;
}

.sf-intent-btn--full {
  width: 100%;
}

.sf-intent-btn-text {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-intent-btn--include {
  background: #edf5ee;
  border: 1rpx solid #a5c7ae;
  color: #1e3a2f;
}

.sf-intent-btn--include.is-active {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #ffffff;
}

.sf-intent-btn--avoid {
  background: #fdf2ec;
  border: 1rpx solid #dfa78d;
  color: #a64627;
}

.sf-intent-btn--avoid.is-done {
  background: #f4eee9;
  border-color: #e2c2b2;
  color: #a5664c;
  font-weight: 500;
}

.sf-intent-btn--avoid.is-disabled {
  background: #f2f1eb;
  border-color: #dddad0;
  color: #9e9a8c;
  font-weight: 500;
}

.sf-intent-group {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.sf-intent-group-label {
  font-size: 21rpx;
  font-weight: 600;
}

.sf-intent-group-label--include {
  color: #2b5944;
}

.sf-intent-group-label--avoid {
  color: #a64627;
}

.sf-quick-include-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #edf5ee;
  border: 1rpx solid #a5c7ae;
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.sf-quick-include-btn.is-active {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #ffffff;
}

.sf-quick-avoid-btn {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #fdf2ec;
  border: 1rpx solid #dfa78d;
  font-size: 23rpx;
  font-weight: 600;
  color: #a64627;
}

.sf-quick-avoid-btn.is-done {
  background: #f4eee9;
  border-color: #e2c2b2;
  color: #a5664c;
  font-weight: 500;
}

.sf-active-strip {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12rpx;
  padding-top: 10rpx;
  border-top: 1rpx solid #e5e8d6;
}

.sf-active-tags {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.sf-active-tag {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  max-width: 100%;
  box-sizing: border-box;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #e7efe7;
  border: 1rpx solid #c4d9c9;
  font-size: 22rpx;
  color: #1e3a2f;
}

.sf-active-tag--allergy {
  background: #fdf2ec;
  border-color: #e2b29c;
  color: #9b3d1e;
}

.sf-active-tag--stage {
  background: #edf2fa;
  border-color: #bdd0ea;
  color: #284f7b;
}

.sf-active-tag-text {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-active-tag-close {
  flex-shrink: 0;
  font-size: 24rpx;
  line-height: 1;
  opacity: 0.75;
}

.sf-active-clear {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 24rpx;
  color: #8f6c2e;
  font-weight: 600;
  padding: 6rpx 8rpx;
}

.sf-pill {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  height: 64rpx;
  padding: 0 20rpx;
  background: #fbfcf7;
  border: 1rpx solid #dce1ca;
  border-radius: 999rpx;
  font-size: 25rpx;
  font-weight: 500;
  color: #545040;
  white-space: nowrap;
  max-width: 236rpx;
  box-sizing: border-box;
  flex-shrink: 0;
}

.sf-pill-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-pill.is-active {
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  border-color: #1e3a2f;
  color: #f3eddd;
  box-shadow: 0 6rpx 16rpx rgba(30, 58, 47, 0.2);
}

.sf-pill.is-avoid-active {
  background: #fdf2ec;
  border-color: #d69d83;
  color: #a64627;
  font-weight: 600;
}

.sf-pill-car {
  font-size: 18rpx;
  opacity: 0.65;
  flex-shrink: 0;
}

.sf-pill-count {
  min-width: 30rpx;
  height: 30rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #e5b96a;
  color: #2b2414;
  font-size: 19rpx;
  font-weight: 700;
  line-height: 30rpx;
  text-align: center;
  flex-shrink: 0;
}

.sf-pill-count--avoid {
  background: #c45a36;
  color: #ffffff;
}

.ing-hit {
  display: inline-block;
  background: #e2efe6;
  color: #174632;
  font-weight: 700;
  padding: 2rpx 8rpx;
  border-radius: 8rpx;
  border: 1rpx solid #bad8c6;
  font-size: 24rpx;
  line-height: 1.35;
}

.ing-extra-sep {
  font-size: 24rpx;
  font-weight: 600;
  color: #22583f;
}

.empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18rpx;
  margin-top: 24rpx;
}

.btn-reset--secondary {
  background: #eef2e4 !important;
  color: #1e3a2f !important;
  border: 1rpx solid #d6dfc2 !important;
  box-shadow: none !important;
}

.sf-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  height: 100%;
  z-index: 9999;
  background: rgba(16, 26, 21, 0.52);
  display: flex;
  align-items: flex-end;
}

.sf-sheet {
  width: 100%;
  max-height: 85vh;
  background: #fbfaf4;
  border-radius: 36rpx 36rpx 0 0;
  box-shadow: 0 -18rpx 48rpx rgba(25, 34, 28, 0.22);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.sf-sheet--avoid {
  height: 84vh;
}

.sf-handle {
  width: 68rpx;
  height: 8rpx;
  margin: 16rpx auto 0;
  border-radius: 999rpx;
  background: #d8d3c0;
  flex-shrink: 0;
}

.sf-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx 32rpx 14rpx;
  border-bottom: 1rpx solid #eee9d9;
  flex-shrink: 0;
}

.sf-head-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.sf-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1f2a24;
}

.sf-subtitle {
  font-size: 22rpx;
  line-height: 1.4;
  color: #8a8468;
}

.sf-close {
  font-size: 42rpx;
  line-height: 1;
  color: #a19b88;
  padding: 0 4rpx;
  flex-shrink: 0;
}

.sf-avoid-sticky {
  padding: 16rpx 32rpx 18rpx;
  border-bottom: 1rpx solid #eee9d9;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  flex-shrink: 0;
}

.sf-drawer-search {
  height: 68rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #f2f4ea;
  border: 1rpx solid #dce1cb;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.sf-drawer-search-input {
  flex: 1;
  min-width: 0;
  font-size: 25rpx;
  color: #26261f;
  height: 64rpx;
  line-height: 64rpx;
}

.sf-draft-selected {
  padding: 14rpx 18rpx;
  border-radius: 20rpx;
  background: #fdf3ec;
  border: 1rpx solid #e6bfb0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10rpx;
}

.sf-draft-selected-label {
  font-size: 22rpx;
  font-weight: 600;
  color: #8c4120;
}

.sf-draft-chip {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #dfa992;
  font-size: 22rpx;
  color: #9b3d1e;
}

.sf-draft-chip-x {
  font-weight: 700;
  opacity: 0.75;
}

.sf-draft-toggle {
  display: inline-flex;
  align-items: center;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #f9e6db;
  border: 1rpx solid #e3b7a3;
  font-size: 21rpx;
  font-weight: 600;
  color: #9b3d1e;
}

.sf-dog-box {
  padding: 16rpx 18rpx;
  border-radius: 20rpx;
  background: #fdf6ee;
  border: 1rpx solid #e7c9a8;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.sf-dog-box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
}

.sf-dog-box-title {
  font-size: 24rpx;
  font-weight: 700;
  color: #8a4520;
}

.sf-dog-select-all {
  font-size: 22rpx;
  font-weight: 600;
  color: #ad5b2a;
  padding: 2rpx 6rpx;
}

.sf-dog-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.sf-dog-pill {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  max-width: 100%;
  padding: 6rpx 18rpx 6rpx 8rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #e2bfa2;
  font-size: 23rpx;
  color: #8a4520;
  box-sizing: border-box;
}

.sf-dog-pill-avatar {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: #f4ebe1;
  flex-shrink: 0;
}

.sf-dog-pill-name {
  max-width: 200rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.sf-dog-pill-count {
  font-size: 20rpx;
  color: #a9734f;
  flex-shrink: 0;
}

.sf-dog-pill-check {
  font-size: 21rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.sf-dog-pill.is-on {
  background: #ad5b2a;
  border-color: #ad5b2a;
  color: #ffffff;
}

.sf-dog-pill.is-on .sf-dog-pill-count {
  color: rgba(255, 255, 255, 0.85);
}

.sf-dog-picky {
  padding-top: 12rpx;
  border-top: 1rpx solid #ebd5bc;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.sf-dog-picky--solo {
  padding-top: 0;
  border-top: 0;
}

.sf-dog-picky-note {
  font-size: 22rpx;
  color: #8d6136;
  line-height: 1.4;
}

.sf-dog-picky-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.sf-picky-quick {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #d9b892;
  font-size: 21rpx;
  color: #8a5e18;
}

.sf-picky-quick.is-on {
  background: #fbeae2;
  border-color: #cc7b59;
  color: #9f3e1f;
  font-weight: 600;
}

.sf-body {
  padding: 12rpx 32rpx 16rpx;
  box-sizing: border-box;
}

.sf-body--auto {
  max-height: 52vh;
}

.sf-body--tall {
  flex: 1;
  height: 0;
  min-height: 220rpx;
}

.sf-sort-body {
  padding-bottom: calc(28rpx + env(safe-area-inset-bottom));
}

.sf-protein-wrap {
  padding: 8rpx 0 12rpx;
}

.sf-section-block {
  padding-bottom: 12rpx;
}

.sf-section-block--sep {
  padding-top: 16rpx;
  border-top: 1rpx solid #eee9d9;
}

.sf-section-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #5e5947;
  margin-bottom: 10rpx;
}

.sf-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  padding: 6rpx 0 12rpx;
}

.sf-chip {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 13rpx 22rpx;
  border-radius: 16rpx;
  border: 1rpx solid #dfe3ca;
  background: #f4f6ea;
  font-size: 25rpx;
  color: #464e40;
}

.sf-chip.is-on {
  background: #224637;
  border-color: #1e3a2f;
  color: #f3eddd;
  font-weight: 600;
}

.sf-chip.is-avoid {
  background: #fbeae2;
  border-color: #cc7b59;
  color: #9f3e1f;
  font-weight: 600;
}

.sf-chip.is-covered {
  background: #f6ebe5;
  border-color: #e4bfb0;
  color: #a7664e;
  text-decoration: line-through;
  opacity: 0.85;
}

.sf-chip.is-disabled {
  background: #f0efe8;
  border-color: #e4e2d8;
  color: #aba799;
}

.sf-chip--sm {
  padding: 10rpx 16rpx;
  font-size: 23rpx;
}

.sf-chip-n {
  font-size: 20rpx;
  color: #8c8a72;
  font-weight: 600;
}

.sf-chip.is-on .sf-chip-n {
  color: #d8e1c8;
}

.sf-chip.is-avoid .sf-chip-n {
  color: #b55436;
}

.sf-chips--sub {
  padding: 4rpx 0 12rpx 28rpx;
}

.sf-rows {
  padding: 4rpx 0 12rpx;
}

.sf-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx 0;
  border-bottom: 1rpx solid #eee9d9;
}

.sf-row--desc {
  align-items: center;
}

.sf-row-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.sf-row-title-line {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.sf-row-label,
.sf-group-name {
  font-size: 27rpx;
  color: #1f2a24;
  font-weight: 600;
}

.sf-row-desc {
  font-size: 22rpx;
  color: #8c8a72;
  line-height: 1.4;
}

.sf-row-count,
.sf-group-count {
  font-size: 22rpx;
  color: #8c8a72;
}

.sf-row.is-on .sf-row-label {
  color: #1e3a2f;
}

.sf-check {
  width: 38rpx;
  height: 38rpx;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1rpx solid #d6d2c1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22rpx;
  color: #f3eddd;
}

.sf-row.is-on .sf-check {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.sf-avoid {
  padding-bottom: 12rpx;
}

.sf-group {
  border-bottom: 1rpx solid #eee9d9;
  padding-bottom: 12rpx;
}

.sf-group-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 20rpx 0 10rpx;
}

.sf-group-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.sf-group-arrow {
  font-size: 20rpx;
  color: #b08d4f;
  width: 24rpx;
}

.sf-group-chosen {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #fbeae2;
  color: #a64627;
  font-size: 20rpx;
  font-weight: 700;
}

.sf-group-all-btn {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #f4f6ea;
  border: 1rpx solid #d9dec7;
  font-size: 22rpx;
  color: #5e5947;
  flex-shrink: 0;
}

.sf-group-all-btn.is-on {
  background: #a64627;
  border-color: #a64627;
  color: #ffffff;
  font-weight: 600;
}

.sf-group-hint {
  display: block;
  padding: 0 0 10rpx 28rpx;
  font-size: 21rpx;
  line-height: 1.45;
  color: #8d8768;
}

.sf-meat-cuts-toggle {
  padding: 4rpx 0 10rpx 28rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #8a6b33;
}

.sf-group-examples {
  display: block;
  padding: 0 0 8rpx 28rpx;
  font-size: 22rpx;
  line-height: 1.45;
  color: #969076;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-group-warn {
  font-size: 21rpx;
  color: #b4553f;
  font-weight: 600;
  flex-shrink: 0;
}

.sf-empty {
  padding: 48rpx 0;
  text-align: center;
  font-size: 24rpx;
  color: #9b9783;
}

.sf-actions {
  display: flex;
  gap: 20rpx;
  padding: 20rpx 32rpx calc(28rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eee9d9;
  background: #fbfaf4;
  flex-shrink: 0;
}

.sf-btn {
  flex: 1;
  height: 84rpx;
  border-radius: 18rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 27rpx;
  font-weight: 700;
}

.sf-btn--ghost {
  background: #f1eee2;
  color: #5d5a4a;
}

.sf-btn--primary {
  flex: 1.75;
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  color: #f3eddd;
  box-shadow: 0 10rpx 24rpx rgba(30, 58, 47, 0.22);
}

.sf-btn--warn {
  background: #c55a36;
  color: #ffffff;
  box-shadow: 0 8rpx 20rpx rgba(197, 90, 54, 0.22);
}

/* 首页卡片底部价格行 + 收藏合一胶囊 / 加购按钮 */
.recipe-order-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #ecefd9;
}

.recipe-price-block {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  min-width: 0;
  flex: 1;
}

.recipe-card-icon-actions {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}

.card-fav-pill {
  height: 68rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #f5f6ef;
  border: 2rpx solid #e1e5d3;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  box-sizing: border-box;
  flex-shrink: 0;
}

.card-fav-pill--active {
  background: #f8f0dc;
  border-color: #dec28a;
}

.card-fav-icon {
  width: 30rpx;
  height: 30rpx;
  flex-shrink: 0;
}

.card-fav-count {
  font-size: 24rpx;
  font-weight: 600;
  color: #5c5848;
  line-height: 1;
}

.card-fav-pill--active .card-fav-count {
  color: #8f6722;
}

.card-icon-btn {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background: #f5f7f1;
  border: 2rpx solid #e4e9dc;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex-shrink: 0;
}

.card-icon-btn--cart {
  background: #eaf3ed;
  border-color: #c6ded0;
}

.card-icon-btn--cart-added {
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  border-color: #1e3a2f;
  box-shadow: 0 8rpx 20rpx rgba(30, 58, 47, 0.22);
}

.card-icon-img {
  width: 34rpx;
  height: 34rpx;
}

.home-cart-safe-spacer {
  height: 150rpx;
}

/* 方案 A：首页底部 TabBar 正上方悬浮配餐胶囊 */
.home-cart-capsule {
  position: fixed;
  left: 28rpx;
  right: 28rpx;
  bottom: calc(116rpx + env(safe-area-inset-bottom));
  z-index: 950;
  background: linear-gradient(135deg, #1f4536 0%, #163328 100%);
  border-radius: 999rpx;
  padding: 14rpx 16rpx 14rpx 22rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  box-shadow: 0 12rpx 32rpx rgba(22, 51, 40, 0.28);
}

.home-cart-capsule__left {
  display: flex;
  align-items: center;
  gap: 16rpx;
  min-width: 0;
  flex: 1;
}

.home-cart-capsule__icon-wrap {
  position: relative;
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.home-cart-capsule__icon {
  width: 36rpx;
  height: 36rpx;
}

.home-cart-capsule__badge {
  position: absolute;
  top: -6rpx;
  right: -6rpx;
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  border-radius: 999rpx;
  background: #d97706;
  color: #ffffff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
  box-sizing: border-box;
}

.home-cart-capsule__copy {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.home-cart-capsule__title {
  font-size: 27rpx;
  font-weight: 700;
  color: #ffffff;
}

.home-cart-capsule__sub {
  font-size: 21rpx;
  color: rgba(243, 237, 221, 0.8);
}

.home-cart-capsule__cta {
  flex-shrink: 0;
  padding: 16rpx 28rpx;
  border-radius: 999rpx;
  background: #f3eddd;
}

.home-cart-capsule__cta-text {
  font-size: 25rpx;
  font-weight: 700;
  color: #163328;
}

/* 快速清单半屏抽屉 */
.qc-mask {
  position: fixed;
  inset: 0;
  background: rgba(15, 28, 22, 0.48);
  z-index: 1200;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.qc-sheet {
  background: #ffffff;
  border-radius: 32rpx 32rpx 0 0;
  padding: 18rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  max-height: 75vh;
  display: flex;
  flex-direction: column;
}

.qc-handle {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: #dce1d4;
  margin: 0 auto 18rpx;
}

.qc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 16rpx;
  border-bottom: 2rpx solid #f0f2ea;
}

.qc-head-left {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}

.qc-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1a3c2f;
}

.qc-count {
  font-size: 23rpx;
  color: #6b7280;
}

.qc-head-right {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.qc-clear {
  font-size: 24rpx;
  color: #9ca3af;
}

.qc-close {
  font-size: 40rpx;
  color: #6b7280;
  line-height: 1;
}

.qc-list {
  max-height: 46vh;
  margin: 12rpx 0 20rpx;
}

.qc-item {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 16rpx 0;
  border-bottom: 2rpx solid #f5f7f1;
}

.qc-item-thumb {
  display: block;
  width: 128rpx;
  height: 72rpx;
  aspect-ratio: 16 / 9;
  border-radius: 14rpx;
  flex-shrink: 0;
  background: #eef2e8;
}

.qc-item-thumb--placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30rpx;
  font-weight: 700;
  color: #2d6a4f;
}

.qc-item-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.qc-item-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1f2937;
}

.qc-item-spec {
  font-size: 22rpx;
  color: #6b7280;
}

.qc-item-remove {
  font-size: 24rpx;
  color: #dc2626;
  padding: 8rpx 14rpx;
}

.qc-footer {
  padding-top: 8rpx;
}

.qc-btn-primary {
  width: 100%;
  height: 88rpx;
  border-radius: 999rpx;
  background: linear-gradient(135deg, #24493a 0%, #1e3a2f 100%);
  color: #ffffff;
  font-size: 28rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.recipe-allergy-pill {
  flex-shrink: 0;
  font-size: 20rpx;
  font-weight: 600;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  margin-left: 10rpx;
}

.recipe-allergy-pill--hit {
  background: #fbeceb;
  color: #a63d33;
  border: 1rpx solid #e6b7b0;
}

.recipe-allergy-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 21rpx;
  color: #9c4531;
  line-height: 1.4;
}

</style>
