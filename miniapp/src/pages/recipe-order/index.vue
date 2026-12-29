<template>
  <view class="recipe-order-page">
    <!-- 页面级加载失败：给出可重试的失败态，避免误显示为"未建档" -->
    <view v-if="pageLoadError" class="page-load-error">
      <text class="page-load-error-title">页面加载失败</text>
      <text class="page-load-error-copy">{{ pageLoadError }}</text>
      <button class="page-load-error-btn button-reset" @tap="retryPageLoad">重新加载</button>
    </view>

    <block v-else>
      <!-- 体重管理热量协同轻提示条（第 8.6 条：正常下单 & 复购均支持一键撤回/恢复） -->
      <WeightSynergyBanner
        :visible="weightPlanBanner.visible"
        :recalled="recalledWeightPlan"
        :plan-mode="weightPlanBanner.planMode"
        :direction="weightPlanBanner.direction"
        :plan-kcal="weightPlanBanner.planKcal"
        :applied-daily-g="weightPlanBanner.appliedDailyG"
        :baseline-daily-g="weightPlanBanner.baselineDailyG"
        :undo-label="hasBuyAgainPreviousData ? '撤回上次' : '撤回'"
        :baseline-hint="hasBuyAgainPreviousData ? '上次订购克重' : '原档案热量'"
        :baseline-compare-label="hasBuyAgainPreviousData ? '上次订购' : '原参考'"
        :show-plan-on-recalled="hasBuyAgainPreviousData"
        restore-label="恢复计划"
        @undo="toggleOrderWeightPlan(true)"
        @restore="toggleOrderWeightPlan(false)"
      />

      <!-- 1. 顶部食谱卡片：横版封面（不裁切不弹窗）、标题 + 营养标准、同位生命阶段条、三大纯文字利益点 -->
      <view class="recipe-info-section card-surface">
        <view class="recipe-compact-head">
          <view class="recipe-cover-box">
            <image
              v-if="recipe.coverImageUrl"
              :src="normalizeImageUrl(recipe.coverImageUrl)"
              class="recipe-cover-image"
              mode="aspectFit"
            />
            <view v-else class="recipe-cover-placeholder">
              <text class="hero-placeholder-text">{{ (recipe.name && recipe.name.charAt(0)) || '鲜' }}</text>
            </view>
          </view>

          <view class="recipe-compact-meta">
            <text class="recipe-info-title">{{ recipe.name || '鲜食' }}</text>

            <view
              v-if="recipeNutritionStandardLabel"
              class="standard-pill"
              @tap="toggleStandardExplain"
            >
              <text class="standard-pill__badge">✓</text>
              <text class="standard-pill__title">{{ recipeNutritionStandardLabel }} 标准</text>
              <text class="standard-pill__toggle">{{ standardExplainVisible ? '▲' : '说明' }}</text>
            </view>
          </view>
        </view>

        <view
          v-if="standardExplainVisible && nutritionStandardExplain"
          class="standard-explain"
        >
          <text class="standard-explain-text">{{ nutritionStandardExplain }}</text>
        </view>

        <!-- 生命阶段条固定在封面图正下方同位置；匹配为紧凑单行，不匹配/异常就地展开柔和陶土提醒卡 -->
        <LifeStageVersionBar
          v-if="dogs.length > 0"
          variant="compact"
          :manual-selected="Boolean(manualLifeStage)"
          :state="lifeStageState"
          :dog-name="selectedDog?.name"
          :dog-age-text="selectedDogAgeText"
          :dog-stage="selectedDogRecipeLifeStage"
          :dog-stage-label="selectedDogRecipeLifeStageLabel"
          :current-label="selectedLifeStageLabel"
          :suggested-label="suggestedLifeStageVersion?.label"
          :suggested-stage="suggestedLifeStageVersion?.lifeStage"
          :version-count="lifeStageVersionOptions.length"
          @open-selector="versionSheetVisible = true"
          @select="switchLifeStageVersion"
          @see-suitable="goSuitableRecipes"
          @retry="retryPageLoad"
          @add-dog="goToCreateDog"
        />

        <!-- 三大利益点：无底色无边框纯文字承诺条 -->
        <view class="benefit-strip">
          <view class="benefit-item">
            <text class="benefit-check">✓</text>
            <text class="benefit-text">原料现买现做</text>
          </view>
          <text class="benefit-dot">·</text>
          <view class="benefit-item">
            <text class="benefit-check">✓</text>
            <text class="benefit-text">急冻24小时锁鲜</text>
          </view>
          <text class="benefit-dot">·</text>
          <view class="benefit-item">
            <text class="benefit-check">✓</text>
            <text class="benefit-text">顺丰冷链包邮</text>
          </view>
        </view>
      </view>

      <!-- 2. 狗狗信息板块 -->
      <view class="section card-surface dog-feeding-section">
        <!-- 读取中 -->
        <view v-if="dogPanelState === 'loading'" class="dog-state-box">
          <text class="dog-state-title">正在读取爱犬档案…</text>
          <text class="dog-state-sub">马上按体重核算今日推荐饭量</text>
        </view>

        <!-- 读取失败 -->
        <view v-else-if="dogPanelState === 'error'" class="dog-state-box">
          <text class="dog-state-title">狗狗档案加载失败</text>
          <text class="dog-state-sub">请检查网络后重新读取</text>
          <button class="dog-state-retry-btn button-reset" @tap="retryDogsLoad">重新加载</button>
        </view>

        <!-- 未建档新客状态：建档引导 + 按体型估价 + 试吃装承接 -->
        <view v-else-if="dogPanelState === 'empty'" class="guest-dog-box">
          <view class="guest-dog-header">
            <view class="guest-dog-header__copy">
              <text class="guest-dog-title">先看看你家狗狗大概怎么买</text>
              <text class="guest-dog-sub">建档只需 10 秒，按体重精准核算饭量与生命阶段。</text>
            </view>
            <button class="guest-dog-create-btn button-reset" @tap="goToCreateDog">去建档</button>
          </view>

          <view class="guest-size-panel">
            <view class="guest-size-panel__top">
              <text class="guest-size-panel__label">按体型先看参考价：</text>
              <text class="guest-size-panel__hint">仅供参考</text>
            </view>

            <view class="guest-size-tabs">
              <view
                v-for="sizeOpt in GUEST_SIZE_OPTIONS"
                :key="sizeOpt.key"
                class="guest-size-tab"
                :class="{ 'guest-size-tab--active': selectedGuestSize === sizeOpt.key }"
                @tap="selectGuestSize(sizeOpt.key)"
              >
                <text class="guest-size-tab__text">{{ sizeOpt.label }}</text>
              </view>
            </view>

            <view class="guest-size-metrics">
              <text class="guest-size-metric-text">
                估算每日约 <text class="guest-size-metric-strong">{{ activeGuestEstimate ? `${activeGuestEstimate.dailyIntakeG}g` : '--' }}</text>（2餐/天）
              </text>
              <text class="guest-size-metric-text">
                每袋约 <text class="guest-size-metric-strong">{{ activeGuestEstimate ? `${activeGuestEstimate.perMealG}g` : '--' }}</text>
              </text>
            </view>
          </view>

          <view
            v-if="tastingPackEntryVisible"
            class="guest-tasting-banner"
            @tap="goToTastingPack"
          >
            <text class="guest-tasting-banner__text">第一次买拿不准？先买试吃装尝鲜</text>
            <text class="guest-tasting-banner__action">去看看 ›</text>
          </view>
        </view>

        <!-- 已建档状态：横向狗狗胶囊 + 单行轻摘要 + 左右大字饭量卡 + 折叠解释 + 过敏原提醒 -->
        <block v-else>
          <view class="dog-panel-inner">
            <scroll-view class="dog-chips-scroll" scroll-x :show-scrollbar="false">
              <view class="dog-chips-row">
                <view
                  v-for="dog in dogs"
                  :key="dog.id"
                  class="dog-chip"
                  :class="{ 'dog-chip--active': dog.id === selectedDogId }"
                  @tap="selectDog(dog.id)"
                >
                  <image
                    v-if="dog.avatarUrl"
                    :src="normalizeImageUrl(dog.avatarUrl)"
                    class="dog-chip__avatar"
                    mode="aspectFill"
                  />
                  <view v-else class="dog-chip__avatar-fallback">
                    <text class="dog-chip__avatar-char">{{ (dog.name && dog.name.charAt(0)) || '犬' }}</text>
                  </view>
                  <text class="dog-chip__name">{{ dog.name }}</text>
                </view>

                <view class="dog-chip-add" @tap="goToCreateDog">
                  <text class="dog-chip-add__plus">+</text>
                  <text class="dog-chip-add__text">添加狗狗</text>
                </view>
              </view>
            </scroll-view>

            <view class="dog-metrics-area">
              <text class="dog-summary-line">{{ selectedDogSummaryLine }}</text>

              <view class="dog-intake-grid">
                <view class="dog-intake-card">
                  <text class="dog-intake-card__label">推荐每日饭量</text>
                  <text class="dog-intake-card__value">{{ displayDailyIntakeG > 0 ? `${Math.round(displayDailyIntakeG)}g` : '--' }}</text>
                </view>
                <view class="dog-intake-card">
                  <text class="dog-intake-card__label">每餐参考</text>
                  <text class="dog-intake-card__value">{{ perMealG > 0 ? `${Math.round(perMealG)}g` : '--' }}</text>
                </view>
              </view>

              <view v-if="dogCalcFailed" class="dog-calc-retry-bar" @tap="retryDogCalc">
                <text class="dog-calc-retry-text">饭量暂未算出，点击重试</text>
              </view>

              <view class="feeding-note-toggle" @tap="toggleFeedingNote">
                <text class="feeding-note-toggle-text">每日饭量是怎么算的？</text>
                <text class="feeding-note-toggle-action">{{ feedingNoteExpanded ? '收起' : '展开' }}</text>
              </view>

              <view v-if="feedingNoteExpanded" class="feeding-adjustment-note">
                <template v-if="weightPlanBanner.visible && !recalledWeightPlan">
                  <text class="feeding-adjustment-line">
                    {{
                      weightPlanBanner.planMode === 'PUPPY_BODY_CONDITION'
                        ? '当前已按幼犬体态管理（生长期正餐足量供应、零食清零），除以本食谱热量密度折算每日克数。'
                        : `当前已按${weightPlanBanner.direction === 'GAIN' ? '增重' : '减重'}计划（${weightPlanBanner.planKcal || ''} kcal/天）扣除每日零食预算后，除以本食谱热量密度折算，无需再次手动减量。`
                    }}
                  </text>
                </template>
                <template v-else>
                  <text class="feeding-adjustment-line">① 按它的体重、年龄和每天的活动量，算出一天大概需要多少热量；</text>
                  <text class="feeding-adjustment-line">② 结合体况与零食占比做增减，再除以食谱每 100g 含的热量得出克数；</text>
                  <text class="feeding-adjustment-line feeding-adjustment-line--tip">这是首次喂食的保守估算，可观察 2-4 周按体重和便便情况增减 5%-10%；如混合喂食，可将 1 天参考量分多天喂。</text>
                </template>
              </view>
            </view>
          </view>

          <view v-if="lifeStageHistoryNote" class="life-stage-history-note">
            <text class="life-stage-history-text">{{ lifeStageHistoryNote }}</text>
          </view>

          <!-- 过敏原提醒：统一柔和 1px 陶土细边框 + 圆形 ! + 避开该过敏食材跳首页 -->
          <view v-if="orderAllergyMatch.hasMatch" class="soft-allergy-alert">
            <view class="soft-allergy-alert__head">
              <view class="soft-allergy-alert__head-left">
                <text class="soft-alert-badge">!</text>
                <text class="soft-allergy-alert__title">过敏原提醒</text>
              </view>
              <text class="soft-allergy-alert__severity">
                {{ orderAllergyMatch.severity === 'confirmed' ? '已确诊过敏' : '疑似过敏' }}
              </text>
            </view>
            <text class="soft-allergy-alert__body">{{ orderAllergyAlertText }}</text>
            <view class="soft-allergy-alert__foot">
              <view class="soft-alert-outline-btn" @tap="goExcludeAllergenRecipes">
                <text class="soft-alert-outline-btn__text">查看不含{{ primaryAllergenIngredientLabel }}的食谱 ›</text>
              </view>
            </view>
          </view>
        </block>
      </view>

      <!-- 3. 选择备餐规格板块 -->
      <view
        v-if="dogPanelState === 'ready' || dogPanelState === 'empty'"
        class="section card-surface package-plan-section"
      >
        <view class="cycle-section-head">
          <text class="title-text">选择备餐规格</text>
        </view>

        <!-- 7天 / 15天 / 30天三档卡片（无日均价，15天展示「人气」、30天展示「划算」，<1000g 直接标注未满1000g） -->
        <view class="cycle-cards-grid">
          <view
            v-for="tier in activeDisplayCycleTiers"
            :key="tier.days"
            class="cycle-card"
            :class="{
              'cycle-card--active': isPresetCycleActive(tier.days, tier.minOrderMet),
              'cycle-card--unavail': !tier.minOrderMet,
            }"
            @tap="onCycleCardTap(tier)"
          >
            <text
              v-if="getCycleCardBadgeText(tier.days) && tier.minOrderMet"
              class="cycle-discount-badge"
              :class="{ 'cycle-discount-badge--active': isPresetCycleActive(tier.days, tier.minOrderMet) }"
            >{{ getCycleCardBadgeText(tier.days) }}</text>

            <text
              class="cycle-card__days"
              :class="{ 'cycle-card__days--active': isPresetCycleActive(tier.days, tier.minOrderMet) }"
            >{{ tier.days }}天装</text>

            <text class="cycle-card__spec">每袋 {{ tier.packageSpecG }}g</text>
            <text class="cycle-card__bags">共 {{ tier.packageCount }} 袋</text>

            <view class="cycle-card__price-area">
              <text v-if="!tier.minOrderMet" class="cycle-card__unavail">未满1000g</text>
              <block v-else>
                <text class="cycle-card__total">
                  {{ tier.amountTotal !== null ? `¥${formatCycleCardTotal(tier.amountTotal)}` : (cycleTiersLoading || guestEstimateLoading ? '--' : '--') }}
                </text>
                <text class="cycle-card__perbag">
                  {{ tier.perBagPrice !== null ? `¥${tier.perBagPrice.toFixed(1)}/袋` : '--' }}
                </text>
              </block>
            </view>
          </view>
        </view>

        <!-- 零文案三态切换：自定义分装（仅已建档态开放编辑，未建档展示参考规格摘要） -->
        <view
          v-if="dogPanelState === 'ready'"
          class="custom-spec-box"
          :class="{
            'custom-spec-box--editing': customState === 'editing',
            'custom-spec-box--confirmed': customState === 'confirmed',
            'custom-spec-box--settle': justConfirmedCustom,
          }"
        >
          <!-- idle 态 -->
          <view v-if="customState === 'idle'" class="custom-idle-row">
            <text class="custom-idle-summary">{{ readySummaryText }}</text>
            <view class="custom-idle-trigger" @tap="openCustomPackageEditor">
              <text class="custom-idle-trigger__text">自定义分装</text>
            </view>
          </view>

          <!-- confirmed 态 -->
          <view v-else-if="customState === 'confirmed'" class="custom-confirmed-row">
            <view class="custom-confirmed-left">
              <view class="custom-confirmed-title-line">
                <text class="custom-confirmed-check">✓</text>
                <text class="custom-confirmed-title">自定义分装</text>
                <text class="custom-confirmed-tag">已确认</text>
              </view>
              <text class="custom-confirmed-summary">{{ readySummaryText }}</text>
            </view>
            <view class="custom-confirmed-edit-btn" @tap="openCustomPackageEditor">
              <text class="custom-confirmed-edit-btn__text">修改</text>
            </view>
          </view>

          <!-- editing 态 -->
          <view v-else class="custom-editor-panel">
            <view class="custom-editor-head">
              <view class="custom-editor-head__left">
                <view class="custom-editor-head__dot"></view>
                <text class="custom-editor-head__title">正在编辑自定义分装</text>
              </view>
              <text class="custom-editor-cancel" @tap="cancelCustomPackageEdit">取消</text>
            </view>

            <view class="custom-editor-rows">
              <view
                v-for="(row, rowIdx) in customDraftRows"
                :key="rowIdx"
                class="custom-editor-row"
              >
                <view class="custom-editor-input-wrap">
                  <input
                    class="custom-editor-input"
                    type="number"
                    :value="row.specText"
                    @input="onCustomDraftInput(rowIdx, 'specText', $event)"
                  />
                  <text class="custom-editor-unit">g/袋</text>
                </view>
                <text class="custom-editor-times">×</text>
                <view class="custom-editor-input-wrap">
                  <input
                    class="custom-editor-input"
                    type="number"
                    :value="row.countText"
                    @input="onCustomDraftInput(rowIdx, 'countText', $event)"
                  />
                  <text class="custom-editor-unit">袋</text>
                </view>
                <view
                  v-if="customDraftRows.length > 1"
                  class="custom-editor-del-btn"
                  @tap="removeCustomDraftRow(rowIdx)"
                >
                  <text class="custom-editor-del-btn__text">删</text>
                </view>
              </view>
            </view>

            <text v-if="customEditorError" class="custom-editor-error">{{ customEditorError }}</text>

            <view class="custom-editor-actions">
              <button class="custom-editor-add-btn button-reset" @tap="addCustomDraftRow">+ 增加规格</button>
              <button class="custom-editor-confirm-btn button-reset" @tap="confirmCustomPackageSpec">确认规格</button>
            </view>
          </view>
        </view>

        <!-- 未建档新客时的参考规格摘要行 -->
        <view v-else class="guest-spec-summary-line">
          <text class="guest-spec-summary-text">{{ guestSummaryText }}</text>
        </view>

        <!-- 未满 1000g 引导 & 超小型犬一键补足 -->
        <view
          v-if="dogPanelState === 'ready' && !minimumOrderMet && displayDailyIntakeG > 0 && customState !== 'editing'"
          class="min-order-recovery-card"
        >
          <text class="min-order-recovery-text">
            鲜食现采现做 <text class="min-order-recovery-strong">1000g 起订</text>，当前 {{ Math.round(totalGrams) }}g，还差 <text class="min-order-recovery-strong">{{ shortfallToMinGrams }}g</text> 即可下单。
          </text>
          <view class="min-order-recovery-actions">
            <view
              v-if="boostPlan && !boostApplied"
              class="min-order-primary-btn"
              @tap="applyUltraSmallBoostPlan"
            >
              <text class="min-order-primary-btn__text">一键补足至 1000g（{{ boostPlan.packageSpecG }}g/袋 × {{ boostPlan.packageCount }}袋）</text>
            </view>
            <view
              v-else-if="shortestMinimumCycleDays && shortestMinimumCycleDays !== selectedCycleDays"
              class="min-order-primary-btn"
              @tap="switchToShortestMinimumCycle"
            >
              <text class="min-order-primary-btn__text">一键切到 {{ shortestMinimumCycleDays }} 天</text>
            </view>
            <view class="min-order-ghost-btn" @tap="openCustomPackageEditor">
              <text class="min-order-ghost-btn__text">自定义分装</text>
            </view>
          </view>
        </view>

        <view v-if="boostApplied && boostPlan" class="boost-applied-bar">
          <text class="boost-applied-text">
            ✓ 已按{{ selectedDog?.name || '狗狗' }}体型凑满 {{ boostPlan.totalGrams }}g（{{ boostPlan.packageSpecG }}g/袋 × {{ boostPlan.packageCount }}袋）
          </text>
          <text class="boost-undo-link" @tap="undoUltraSmallBoostPlan">撤销</text>
        </view>

        <!-- 时效与生制食品提醒一体卡（上行无图标、动态 06:00 上海时间；下行暖米底 + 圆形 !） -->
        <view class="eta-raw-card">
          <view class="eta-raw-card__top">
            <text class="eta-raw-card__eta">
              <text class="eta-raw-card__eta-bold">{{ orderEta.leadText }}</text>
              · 预计 <text class="eta-raw-card__eta-bold">{{ orderEta.deliveryRangeText }}</text> 顺丰冷链送达
            </text>
          </view>
          <view class="eta-raw-card__bottom">
            <text class="eta-raw-card__badge">!</text>
            <text class="eta-raw-card__notice">默认为生制食品，进食前需加热烹饪！</text>
          </view>
        </view>
      </view>

      <!-- 4. 原料明细板块 -->
      <view
        v-if="dogPanelState === 'ready' || dogPanelState === 'empty'"
        class="section card-surface ingredient-source-section"
      >
        <view class="ingredient-list-title">
          <text class="title-text">原料明细</text>
        </view>

        <view class="sourcing-standard-card">
          <view class="sourcing-standard-head">
            <text class="sourcing-standard-badge">原料来源</text>
          </view>
          <view class="sourcing-compare-list">
            <view class="sourcing-compare-row">
              <text class="sourcing-compare-label">食材渠道</text>
              <text class="sourcing-compare-val">山姆、盒马、沃尔玛、永辉等大型商超优先</text>
            </view>
            <view class="sourcing-compare-row">
              <text class="sourcing-compare-label">补剂渠道</text>
              <text class="sourcing-compare-val">iHerb 优先</text>
            </view>
          </view>
          <view class="sourcing-standard-commit">
            <text class="sourcing-standard-commit-text">✓ 采购完成后，订单详情展示实际采购来源</text>
          </view>
        </view>

        <!-- 未满 1000g（非新客）不再误报"生成中"，明确提示满 1000g 后自动核算 + 核心主料 -->
        <view v-if="dogPanelState === 'ready' && !minimumOrderMet" class="ingredient-unmet-card">
          <text class="ingredient-unmet-title">满 1000g 后自动核算本单精准原料用量</text>
          <text class="ingredient-unmet-copy">本食谱核心主料：{{ coreIngredientNamesSummary }}</text>
        </view>

        <view v-else-if="totalIngredientCount > 0" class="ingredients-content">
          <view
            v-for="ingredient in visibleIngredientRows"
            :key="ingredient.key"
            class="ingredient-row-compact"
          >
            <view class="ingredient-row-main">
              <view class="ingredient-name-cell">
                <text class="ingredient-type-tag" :class="ingredient.typeClass">
                  {{ ingredient.typeLabel }}
                </text>
                <text class="ingredient-name">{{ ingredient.nameText }}</text>
              </view>
              <text class="ingredient-amount">{{ ingredient.amountText }}</text>
            </view>
          </view>

          <view
            v-if="hiddenIngredientCount > 0"
            class="ingredient-toggle"
            @tap="toggleAllIngredients"
          >
            <text class="ingredient-toggle-text">
              {{ showAllIngredients ? '收起原料清单' : `展开其余 ${hiddenIngredientCount} 项原料（含配套补剂）` }}
            </text>
            <text class="ingredient-toggle-arrow">{{ showAllIngredients ? '▲' : '▼' }}</text>
          </view>
        </view>

        <view v-else class="ingredient-unmet-card">
          <text class="ingredient-unmet-copy">本食谱核心主料：{{ coreIngredientNamesSummary }}</text>
        </view>
      </view>

      <!-- 5. 交付与保障板块 -->
      <view class="section card-surface after-sale-section">
        <view class="section-title">
          <text class="title-text">交付与保障</text>
        </view>

        <!-- ① 预约现做 -->
        <view class="delivery-step-card">
          <image
            class="delivery-step-image"
            :src="DELIVERY_IMAGE_MAKING"
            mode="aspectFill"
          />
          <view class="delivery-step-body">
            <text class="delivery-step-title">① 预约现做</text>
            <text class="delivery-step-desc">预约制作日期 → 当天现采现做、按餐独立分装 → 急冻 24 小时锁鲜</text>
          </view>
        </view>

        <!-- ② 独立真空分装（直接复用全局配置 packageExampleImageUrl，图上与文案明确注明仅作包装示例） -->
        <view class="delivery-step-card">
          <view class="delivery-step-image-wrap">
            <image
              class="delivery-step-image"
              :src="normalizeImageUrl(productExplanationMediaConfig.packageImageUrl)"
              mode="aspectFill"
              @error="handleProductExplanationPackageImageError"
            />
            <text class="delivery-example-tag">包装示例 · 非本食谱实拍</text>
          </view>
          <view class="delivery-step-body">
            <view class="delivery-step-title-row">
              <text class="delivery-step-title">② 独立真空分装</text>
              <text class="delivery-step-sub">（图示为包装示例）</text>
            </view>
            <text class="delivery-step-desc">食品级真空袋按餐独立封装，贴有专属标签，方便冷冻收纳取用（图示仅为包装示例，非本食谱成品实拍）</text>
          </view>
        </view>

        <!-- ③ 冷链履约 -->
        <view class="delivery-step-card">
          <image
            class="delivery-step-image"
            :src="DELIVERY_IMAGE_COLD_CHAIN"
            mode="aspectFill"
          />
          <view class="delivery-step-body">
            <text class="delivery-step-title">③ 冷链履约</text>
            <text class="delivery-step-desc">顺丰生鲜 1–2 日达 · 泡沫箱 + 隔热袋 + 冰袋全程护航</text>
          </view>
        </view>

        <!-- 售后保障精简卡 -->
        <view class="guarantee-highlight">
          <view class="guarantee-highlight-head">
            <text class="guarantee-highlight-badge">✓</text>
            <text class="guarantee-highlight-title">破损、变质免寄回，全额退款</text>
          </view>
          <text class="guarantee-highlight-sub">收货后 7 天内在订单详情申请即可</text>
        </view>
      </view>

      <!-- 6. 保存与烹饪指南板块（统一米白大卡片，无嵌套卡/药丸/红绿大方块） -->
      <view class="section card-surface product-explanation-section">
        <view class="section-title">
          <text class="title-text">保存与烹饪指南</text>
        </view>

        <view class="guide-block">
          <text class="guide-sub-title">保存方式</text>
          <view class="storage-split-card">
            <view class="storage-split-col">
              <text class="storage-split-label">冷冻保存（-18℃）</text>
              <text class="storage-split-val">可存 6 个月</text>
            </view>
            <view class="storage-split-divider"></view>
            <view class="storage-split-col">
              <text class="storage-split-label">冷藏保存（0–4℃）</text>
              <text class="storage-split-val">可存 3 天</text>
            </view>
          </view>
        </view>

        <view class="guide-block guide-block--cooking">
          <text class="guide-sub-title">烹饪方法</text>
          <view class="cooking-list-card">
            <view class="cooking-list-row">
              <text class="cooking-list-label cooking-list-label--good">✓ 建议低温烹饪</text>
              <text class="cooking-list-items cooking-list-items--good">蒸 · 炖 · 低温慢煮</text>
            </view>
            <view class="cooking-list-divider"></view>
            <view class="cooking-list-row">
              <text class="cooking-list-label cooking-list-label--avoid">✕ 不建议高温烹饪</text>
              <text class="cooking-list-items cooking-list-items--avoid">微波 · 炸 · 炒 · 煎</text>
            </view>
          </view>
          <text class="cooking-footer-note">加热时长与份量相关，请参考餐包标签说明。</text>
        </view>
      </view>

      <LifeStageVersionSheet
        :visible="versionSheetVisible"
        :versions="lifeStageVersionOptions"
        :current-stage="selectedLifeStage"
        :matched-stage="selectedDogRecipeLifeStage"
        @close="versionSheetVisible = false"
        @select="switchLifeStageVersion"
      />

      <!-- 加购反馈轻提示条（带「去购物车 ›」直达入口） -->
      <view v-if="cartActionBannerVisible" class="cart-action-banner">
        <text class="cart-action-banner__text">{{ cartActionBannerText }}</text>
        <view class="cart-action-banner__cta" @tap="goToFreshCartFromOrder">
          <text class="cart-action-banner__cta-text">去购物车 ›</text>
        </view>
      </view>

      <!-- 7. 底部固定操作栏（左侧客服+轻盈无框加购图标；中间靠右价格与规格紧贴主按钮；主按钮确认订单/立即预定/建档后下单） -->
      <view class="bottom-bar">
        <view class="bottom-left-actions">
          <CustomerServiceInlineButton
            class="customer-service-bottom-action"
            bar-icon
            source-type="PRODUCT"
            :product-id="recipeId"
            :product-name="recipe.name"
            :image-url="getRecipeShareImageUrl(recipe.coverImageUrl || '')"
            :title="`【成品下单咨询】${recipe.name || '食谱'}${selectedCycleDays ? ` · ${selectedCycleDays}天周期` : ''}`"
          />

          <!-- 轻盈无圆框加购图标（与全站首页/收藏页加购图标统一） -->
          <button
            class="bottom-add-cart-icon button-reset"
            aria-label="加入鲜食购物车"
            @tap="handleAddCurrentToFreshCart"
          >
            <image
              class="bottom-add-cart-icon__img"
              :src="isCurrentRecipeInCart ? '/static/ui-icons/cart-checked.png' : '/static/ui-icons/cart-add.png'"
              mode="aspectFit"
            />
          </button>
        </view>

        <view class="bottom-price">
          <block v-if="dogPanelState === 'empty'">
            <view v-if="activeGuestCycleTier && activeGuestCycleTier.minOrderMet && activeGuestCycleTier.amountTotal !== null" class="bottom-price-top">
              <text class="bottom-total">
                <text class="bottom-estimate-prefix">约</text>¥{{ activeGuestCycleTier.amountTotal.toFixed(2) }}
              </text>
            </view>
            <text v-else class="bottom-total">--</text>
            <view class="bottom-price-subline">
              <text v-if="bottomGuestSpecBrief" class="bottom-spec-brief">{{ bottomGuestSpecBrief }}</text>
              <text v-if="bottomGuestSpecBrief && bottomGuestPerBagLine" class="bottom-subline-sep">·</text>
              <text class="bottom-price-per-package">{{ bottomGuestPerBagLine }}</text>
            </view>
          </block>

          <block v-else-if="dogPanelState === 'ready'">
            <block v-if="!minimumOrderMet && displayDailyIntakeG > 0">
              <text class="bottom-total">还差 {{ shortfallToMinGrams }}g</text>
              <view class="bottom-price-subline">
                <text v-if="bottomReadySpecBrief" class="bottom-spec-brief">{{ bottomReadySpecBrief }}</text>
                <text v-if="bottomReadySpecBrief" class="bottom-subline-sep">·</text>
                <text class="bottom-price-per-package">满 1000g 可下单</text>
              </view>
            </block>
            <block v-else>
              <view class="bottom-price-top">
                <text class="bottom-total">{{ bottomPriceTitle }}</text>
              </view>
              <view class="bottom-price-subline">
                <text v-if="bottomReadySpecBrief" class="bottom-spec-brief">{{ bottomReadySpecBrief }}</text>
                <text v-if="bottomReadySpecBrief && bottomReadySubline" class="bottom-subline-sep">·</text>
                <text class="bottom-price-per-package">{{ bottomReadySubline }}</text>
              </view>
            </block>
          </block>

          <block v-else>
            <text class="bottom-total">--</text>
            <text class="bottom-price-per-package">等待档案加载</text>
          </block>
        </view>

        <button
          v-if="dogPanelState === 'empty'"
          class="btn-buy-now button-reset"
          @tap="goToCreateDog"
        >
          建档后下单
        </button>
        <button
          v-else
          class="btn-buy-now button-reset"
          :class="{ 'btn-buy-now--disabled': !canBuyNow }"
          :disabled="!canBuyNow"
          @tap="buyNow"
        >
          {{ !minimumOrderMet && displayDailyIntakeG > 0 ? '未满 1000g' : '立即预定' }}
        </button>
      </view>
    </block>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { getToken, request } from '../../utils/api'
import {
  addFreshCartItem,
  getFreshCartCount,
  isInFreshCart,
  setSelectedCartDogId,
} from '../../utils/fresh-cart'
import {
  getNutritionStandardExplain,
  getNutritionStandardLabel,
} from '../../utils/label-mapping'
import { normalizeImageUrl, getRecipeShareImageUrl } from '../../utils/config'
import {
  confirmLifeStageMismatch,
  getLifeStageLabel,
} from '../../utils/life-stage-match'
import LifeStageVersionBar from '@/components/recipe/LifeStageVersionBar.vue'
import LifeStageVersionSheet from '@/components/recipe/LifeStageVersionSheet.vue'
import { useDogSelection } from '@/composables/useDogSelection'
import { usePackagePlan } from '@/composables/usePackagePlan'
import { useLifeStageVersion } from '@/composables/useLifeStageVersion'
import {
  DEFAULT_ORDER_CYCLE_DAYS,
  MIN_PACKAGE_SPEC_G,
  estimateFeedDays,
  findShortestMinimumCycleDays,
  isMinimumOrderMet,
  pickRecommendedCycleDays,
  type PackagePlanItem,
} from '../../utils/order-package-plan'
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue'
import { trackFunnelEvent } from '../../utils/funnel'
import { getWeightSyncSignalKey } from '../../utils/weight-management'
import {
  buildDogCreateRoute,
  navigateToDogCreate,
} from '../../utils/dog-profile-entry'
import { setPendingLoginRedirect } from '../../utils/login-intent'
import { dogApi } from '../../api/dogs'
import {
  buildAllergyAlertMessage,
  confirmAllergyModal,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type CheckoutAllergyWarningPayload,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match'
import {
  parsePackagePlanQuery,
  resolveRecallBuyAgainState,
  resolveRepurchasePackagePlan,
} from '../../utils/repurchase-config'
import {
  previewGuestEstimate,
  previewStandardCycleTiers,
  type CycleTierPreviewItem,
  type GuestPricingEstimateResponse,
  type GuestSizeEstimateItem,
  type UltraSmallDogBoostPlan,
} from '../../api/orders'
import { fetchTastingPacks } from '../../api/tastingPack'
import { computeOrderEtaInfo } from '../../utils/recipe-order-eta'
import WeightSynergyBanner from '../../components/common/WeightSynergyBanner.vue'

interface Dog {
  id: string
  name: string
  breedName?: string
  breedId?: string
  currentWeightKg: number
  mealsPerDay: number
  birthday?: string
  ageText?: string
  gender?: string
  activityLevel?: string
  lifeStageOverride?: string
  avatarUrl?: string
}

interface RecipeLifeStageVersion {
  recipeId?: string
  lifeStage: string
  label?: string
  isSelected?: boolean
  selected?: boolean
}

interface Recipe {
  id: string
  name: string
  selectedLifeStage?: string
  selectedLifeStageLabel?: string
  selectedRecipeId?: string
  availableLifeStageVersions?: RecipeLifeStageVersion[]
  description?: string
  coverImageUrl?: string
  energyDensityKcalPerKg: number
  nutritionStandard?: string
  designSource?: string
  applicableLifeStages?: string[]
  targetHealthTags?: string[]
  lifeStageMatch?: any
  items?: Array<{
    name?: string
    ingredientName?: string
    type?: string
    ingredient?: { name?: string; type?: string }
  }>
}

interface PricePreview {
  amountProduct: number
  originalAmountProduct?: number
  amountShipping: number
  amountTotal: number
  originalAmountTotal?: number
  discountRate?: number
  discountAmount?: number
  discountTag?: string
  pricingBreakdown?: {
    costIngredients: number
    costPackaging: number
    costLabor: number
    costOverhead: number
    totalProductCost: number
    productPrice: number
    originalProductPrice?: number
    discountRate?: number
    discountAmount?: number
    weightPackagingG?: number
    ingredientDetails?: IngredientCostItem[]
    packagingDetails?: any
    laborDetails?: any
    overheadDetails?: any
  }
}

interface IngredientCostItem {
  name: string
  type: string
  amount: number
  unit: string
  displayUnit?: string
  netAmount?: number
}

interface IngredientDisplayRow {
  key: string
  rawType: string
  sortAmount: number
  typeLabel: string
  typeClass: string
  nameText: string
  amountText: string
}

type CookingMethod = 'RAW' | 'COOKED'
type CustomUiState = 'idle' | 'editing' | 'confirmed'
type GuestSizeKey = 'SMALL' | 'MEDIUM' | 'LARGE'

const GUEST_SIZE_OPTIONS: Array<{ key: GuestSizeKey; label: string }> = [
  { key: 'SMALL', label: '小型犬 ~5kg' },
  { key: 'MEDIUM', label: '中型犬 ~12kg' },
  { key: 'LARGE', label: '大型犬 ~25kg' },
]

const MIN_ORDER_WEIGHT_G = 1000
const INGREDIENT_VISIBLE_COUNT = 5
const DELIVERY_IMAGE_MAKING =
  'https://img.sevenkitchen.cloud/app-assets/delivery-making-20261210.jpg'
const DELIVERY_IMAGE_COLD_CHAIN =
  'https://img.sevenkitchen.cloud/app-assets/delivery-cold-chain-20261210.jpg'
const DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL =
  'https://img.sevenkitchen.cloud/app-assets/delivery-vacuum-pack-20261210.jpg'
const STALE_PRODUCT_EXPLANATION_MEDIA_URLS = new Set(
  [
    normalizeImageUrl('http://img.sevenkitchen.cloud/package-images/1767527958742-149215e3.jpg'),
    normalizeImageUrl('https://img.sevenkitchen.cloud/package-images/1767527958742-149215e3.jpg'),
    normalizeImageUrl('http://img.sevenkitchen.cloud/package-images/1769932497277-7bf4f880.jpg'),
    normalizeImageUrl('https://img.sevenkitchen.cloud/package-images/1769932497277-7bf4f880.jpg'),
  ].filter(Boolean),
)

const productExplanationMediaConfig = ref({
  packageImageUrl: DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
})

const recipeId = ref<string>('')
const shareToken = ref('')
const selectedLifeStage = ref<string>('')
const manualLifeStage = ref<string>('')
const previousLifeStage = ref<string>('')
const versionSheetVisible = ref(false)
const acknowledgedForOrder = ref(false)
const pageLoadError = ref('')

const {
  dogs,
  selectedDogId,
  selectedDog,
  setDogs,
} = useDogSelection<Dog>()

const dogsLoading = ref(false)
const dogsLoadFailed = ref(false)
const dogPanelState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (dogsLoadFailed.value) return 'error'
  if (dogsLoading.value) return 'loading'
  if (dogs.value.length === 0) return 'empty'
  return 'ready'
})

const recipe = ref<Recipe>({
  id: '',
  name: '',
  description: '',
  coverImageUrl: '',
  energyDensityKcalPerKg: 0,
})

const displayDailyIntakeG = ref(0)
const cookingMethod = ref<CookingMethod>('RAW')
const dogCalcFailed = ref(false)
const feedingNoteExpanded = ref(false)
const standardExplainVisible = ref(false)
const showAllIngredients = ref(false)
const selectedDogAllergenProfile = ref<DogAllergenProfile | null>(null)
const orderEta = ref(computeOrderEtaInfo())

// 三档标准周期报价 & 超小型犬凑单方案
const cycleTiers = ref<CycleTierPreviewItem[]>([])
const cycleTiersLoading = ref(false)
const recalledWeightPlan = ref(false)
const weightPlanBanner = ref<{
  visible: boolean
  planMode: string | null
  direction: string | null
  planKcal: number | null
  appliedDailyG: number | null
  baselineDailyG: number | null
}>({
  visible: false,
  planMode: null,
  direction: null,
  planKcal: null,
  appliedDailyG: null,
  baselineDailyG: null,
})
const boostPlan = ref<UltraSmallDogBoostPlan | null>(null)
const boostApplied = ref(false)
const boostUndoSnapshot = ref<{
  cycleDays: number | null
  packagePlan: PackagePlanItem[]
} | null>(null)

// 未建档新客估价 & 试吃装入口
const guestEstimate = ref<GuestPricingEstimateResponse | null>(null)
const guestEstimateLoading = ref(false)
const selectedGuestSize = ref<GuestSizeKey>('MEDIUM')
const tastingPackEntryVisible = ref(false)
const tastingPackTargetCode = ref('')

// 自定义分装三态状态机
const customState = ref<CustomUiState>('idle')
const previousCustomStateBeforeEdit = ref<CustomUiState>('idle')
const previousBoostAppliedBeforeEdit = ref(false)
const justConfirmedCustom = ref(false)
const customDraftRows = ref<Array<{ specText: string; countText: string }>>([])
const savedCustomPackagePlan = ref<PackagePlanItem[]>([])
const customEditorError = ref('')
let confirmSettleTimer: ReturnType<typeof setTimeout> | null = null

const pricePreview = ref<PricePreview | null>(null)
const pricingSnapshotId = ref<string | null>(null)
const isPricePreviewLoading = ref(false)
const pricePreviewError = ref('')
let pricingPreviewRequestSeq = 0
let dogCalcRequestSeq = 0
let cycleTiersRequestSeq = 0
let allergenProfileRequestSeq = 0
let recipeDetailRequestSeq = 0
let dogListLoadedOnce = false
let pendingDogRefreshOnShow = false
let pricePreviewDebounceTimer: ReturnType<typeof setTimeout> | null = null

const perMealG = computed(() => {
  if (!displayDailyIntakeG.value || !selectedDog.value) return 0
  const meals = Math.max(1, selectedDog.value.mealsPerDay || 2)
  return Math.max(MIN_PACKAGE_SPEC_G, Math.round(displayDailyIntakeG.value / meals))
})

const {
  selectedCycleDays,
  lastSelectedCycleDays,
  isCustomPackagePlan,
  showPackageEditor,
  packagePlan,
  packagePlanDogId,
  normalizedPackagePlan,
  totalPackages,
  totalGrams,
  rebuildPackagePlan,
  getPrimaryPackageSpecG,
} = usePackagePlan({
  dailyIntakeG: () => displayDailyIntakeG.value,
  mealsPerDay: () => selectedDog.value?.mealsPerDay,
  dogId: () => selectedDogId.value,
  perMealG: () => perMealG.value,
  onPlanChanged: () => {
    invalidatePackagePlanPricingPreview()
    schedulePricePreview()
  },
})

const {
  state: lifeStageState,
  riskLevel: lifeStageRisk,
  dogLifeStage: selectedDogRecipeLifeStage0,
  selectedLabel: lifeStageSelectedLabel,
} = useLifeStageVersion({
  verdict: () => recipe.value?.lifeStageMatch,
  dogId: () => selectedDogId.value,
  applicableStages: () => recipe.value?.applicableLifeStages,
  dogName: () => selectedDog.value?.name,
})
const selectedDogRecipeLifeStage = selectedDogRecipeLifeStage0
const selectedDogRecipeLifeStageLabel = computed(
  () =>
    recipe.value?.lifeStageMatch?.dogLifeStageLabel ||
    getLifeStageLabel(selectedDogRecipeLifeStage.value),
)

const recipeNutritionStandardLabel = computed(() =>
  getNutritionStandardLabel(recipe.value.nutritionStandard),
)

const nutritionStandardExplain = computed(() =>
  getNutritionStandardExplain(recipe.value.nutritionStandard),
)

function computeDogAgeText(dog: Dog | null | undefined): string {
  if (!dog) return ''
  if (dog.ageText) return dog.ageText
  if (!dog.birthday) return ''
  const birth = new Date(dog.birthday)
  if (Number.isNaN(birth.getTime())) return ''
  const now = new Date()
  let months =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth())
  if (now.getDate() < birth.getDate()) months -= 1
  if (months < 0) months = 0
  return months >= 12 ? `${Math.floor(months / 12)}岁` : `${months}个月`
}

const selectedDogAgeText = computed(() => computeDogAgeText(selectedDog.value))

const selectedDogSummaryLine = computed(() => {
  const dog = selectedDog.value
  if (!dog) return ''
  const parts: string[] = []
  const age = computeDogAgeText(dog)
  if (age) parts.push(age)
  if (dog.gender === 'MALE') parts.push('弟弟')
  else if (dog.gender === 'FEMALE') parts.push('妹妹')
  if (dog.currentWeightKg) parts.push(`${dog.currentWeightKg}kg`)
  parts.push(`每日 ${Math.max(1, dog.mealsPerDay || 2)} 餐`)
  return parts.join(' · ')
})

const selectedLifeStageLabel = computed(() => {
  const stage = selectedLifeStage.value || recipe.value.selectedLifeStage || ''
  if (!stage) return recipe.value.selectedLifeStageLabel || ''
  return getLifeStageLabel(stage)
})

const lifeStageVersionOptions = computed(() => {
  const versions = recipe.value.availableLifeStageVersions || []
  return versions.map((version) => ({
    recipeId: version.recipeId,
    lifeStage: version.lifeStage,
    label: getLifeStageLabel(version.lifeStage),
  }))
})

const suggestedLifeStageVersion = computed(() => {
  const targetLifeStage = selectedDogRecipeLifeStage.value
  if (!targetLifeStage) return null
  const currentLifeStage =
    selectedLifeStage.value ||
    recipe.value.selectedLifeStage ||
    manualLifeStage.value ||
    ''
  const version = recipe.value.availableLifeStageVersions?.find(
    (v) => v.lifeStage === targetLifeStage,
  )
  if (!version || version.lifeStage === currentLifeStage) return null
  return {
    recipeId: version.recipeId,
    lifeStage: version.lifeStage,
    label: getLifeStageLabel(version.lifeStage),
  }
})

const lifeStageHistoryNote = computed(() => {
  const previous = previousLifeStage.value
  const current = selectedLifeStage.value
  if (!previous || !current || previous === current) return ''
  return `上次买的是${getLifeStageLabel(previous)}；按${selectedDog.value?.name || '它'}现在的档案，已换成${getLifeStageLabel(current)}`
})

// 过敏匹配与跳转首页排除词
const orderAllergyMatch = computed(() => {
  const namesFromRecipe = Array.isArray(recipe.value?.items)
    ? recipe.value.items.map(
        (item) =>
          item?.name || item?.ingredientName || item?.ingredient?.name || '',
      )
    : []
  const namesFromPreview = displayIngredients.value.map((item) => item?.name || '')
  return matchRecipeAllergens(
    [...namesFromRecipe, ...namesFromPreview],
    selectedDogAllergenProfile.value,
  )
})

const orderAllergyAlertText = computed(() =>
  buildAllergyAlertMessage(selectedDog.value?.name || '', orderAllergyMatch.value),
)

const primaryAllergenIngredientLabel = computed(() => {
  return (
    orderAllergyMatch.value.matchedIngredients[0] ||
    orderAllergyMatch.value.allergenNames[0] ||
    '该过敏食材'
  )
})

// 备餐周期展示数据
const activeGuestEstimate = computed<GuestSizeEstimateItem | null>(() => {
  if (!guestEstimate.value?.sizes?.length) return null
  return (
    guestEstimate.value.sizes.find(
      (s) => s.sizeCategory === selectedGuestSize.value,
    ) || guestEstimate.value.sizes[0]
  )
})

const fallbackReadyCycleTiers = computed<CycleTierPreviewItem[]>(() => {
  const meals = Math.max(1, selectedDog.value?.mealsPerDay || 2)
  const specG = perMealG.value || MIN_PACKAGE_SPEC_G
  return [7, 15, 30].map((days) => {
    const packageCount = meals * days
    const grams = specG * packageCount
    return {
      days,
      packageSpecG: specG,
      packageCount,
      totalGrams: grams,
      minOrderMet: grams >= MIN_ORDER_WEIGHT_G,
      shortfallG: Math.max(0, MIN_ORDER_WEIGHT_G - grams),
      discountRate: 1,
      discountTag: '',
      originalAmountProduct: null,
      amountProduct: null,
      amountShipping: null,
      amountTotal: null,
      originalAmountTotal: null,
      discountAmount: 0,
      perBagPrice: null,
    }
  })
})

const activeDisplayCycleTiers = computed<CycleTierPreviewItem[]>(() => {
  if (dogPanelState.value === 'empty') {
    if (activeGuestEstimate.value?.cycles?.length) {
      return activeGuestEstimate.value.cycles
    }
    return [7, 15, 30].map((days) => ({
      days,
      packageSpecG: 0,
      packageCount: days * 2,
      totalGrams: 0,
      minOrderMet: true,
      shortfallG: 0,
      discountRate: 1,
      discountTag: '',
      originalAmountProduct: null,
      amountProduct: null,
      amountShipping: null,
      amountTotal: null,
      originalAmountTotal: null,
      discountAmount: 0,
      perBagPrice: null,
    }))
  }
  return cycleTiers.value.length > 0
    ? cycleTiers.value
    : fallbackReadyCycleTiers.value
})

const activeGuestCycleTier = computed<CycleTierPreviewItem | null>(() => {
  const tiers = activeGuestEstimate.value?.cycles || []
  const targetDays = selectedCycleDays.value || 15
  return (
    tiers.find((t) => t.days === targetDays && t.minOrderMet) ||
    tiers.find((t) => t.minOrderMet) ||
    tiers[0] ||
    null
  )
})

const isPackagePlanReadyForDog = computed(() =>
  Boolean(
    selectedDogId.value &&
      packagePlanDogId.value === selectedDogId.value &&
      normalizedPackagePlan.value.length > 0 &&
      displayDailyIntakeG.value > 0,
  ),
)

const minimumOrderMet = computed(() => isMinimumOrderMet(totalGrams.value))
const shortfallToMinGrams = computed(() =>
  Math.max(0, MIN_ORDER_WEIGHT_G - Math.round(totalGrams.value)),
)
const estimatedFeedDays = computed(() =>
  estimateFeedDays(totalGrams.value, displayDailyIntakeG.value),
)
const shortestMinimumCycleDays = computed(() =>
  findShortestMinimumCycleDays({
    dailyIntakeG: displayDailyIntakeG.value,
    mealsPerDay: selectedDog.value?.mealsPerDay || 2,
  }),
)

const hasSelectedCycleOrCustomPackagePlan = computed(() =>
  Boolean(selectedCycleDays.value || isCustomPackagePlan.value),
)

const selectedReadyCycleTier = computed<CycleTierPreviewItem | null>(() => {
  if (customState.value === 'confirmed' || isCustomPackagePlan.value || boostApplied.value) {
    return null
  }
  const tier =
    activeDisplayCycleTiers.value.find(
      (t) => t.days === selectedCycleDays.value,
    ) || null
  if (!tier) return null
  if (
    recalledWeightPlan.value &&
    hasBuyAgainPreviousData.value &&
    normalizedPackagePlan.value.length > 0 &&
    (tier.packageSpecG !== normalizedPackagePlan.value[0]?.packageSpecG ||
      tier.packageCount !== totalPackages.value)
  ) {
    return null
  }
  return tier
})

const readySummaryText = computed(() => {
  if (boostApplied.value && boostPlan.value) {
    return `已凑满起订：每袋 ${boostPlan.value.packageSpecG}g · 共 ${boostPlan.value.packageCount} 袋 · 总净重 ${boostPlan.value.totalGrams}g`
  }
  if (normalizedPackagePlan.value.length > 1) {
    return `多规格组合 · 共 ${totalPackages.value} 袋 · 总净重 ${Math.round(totalGrams.value)}g`
  }
  const primarySpec = normalizedPackagePlan.value[0]?.packageSpecG || perMealG.value
  return `每袋 ${primarySpec}g · 共 ${totalPackages.value} 袋 · 总净重 ${Math.round(totalGrams.value)}g`
})

const guestSummaryText = computed(() => {
  const tier = activeGuestCycleTier.value
  if (!tier) return '按体型估算每日饭量与备餐规格'
  return `参考：每袋 ${tier.packageSpecG}g · 共 ${tier.packageCount} 袋 · 总重 ${tier.totalGrams}g`
})

// 底部栏价格汇总（优先实时快照价，切档瞬时用 cycles-preview 填位消除闪烁）
const activeReadyTotalPrice = computed<number | null>(() => {
  if (pricePreviewError.value) return null
  if (pricePreview.value) return pricePreview.value.amountTotal
  if (
    selectedReadyCycleTier.value?.minOrderMet &&
    selectedReadyCycleTier.value.amountTotal !== null
  ) {
    return selectedReadyCycleTier.value.amountTotal
  }
  return null
})

const activeReadyPerBagPrice = computed<number | null>(() => {
  if (activeReadyTotalPrice.value === null || totalPackages.value <= 0) {
    return selectedReadyCycleTier.value?.perBagPrice ?? null
  }
  return activeReadyTotalPrice.value / totalPackages.value
})

const bottomPriceTitle = computed(() => {
  if (activeReadyTotalPrice.value !== null) {
    return `¥${activeReadyTotalPrice.value.toFixed(2)}`
  }
  if (isPricePreviewLoading.value) return '计算中'
  if (pricePreviewError.value) return '价格暂未生成'
  return '--'
})

function formatCompactPackageSpec(items: PackagePlanItem[]): string {
  const valid = items.filter(
    (row) => Number(row.packageSpecG) > 0 && Number(row.packageCount) > 0,
  )
  if (valid.length === 0) return ''
  if (valid.length === 1) {
    return `${Math.round(valid[0].packageSpecG)}g*${Math.round(valid[0].packageCount)}袋`
  }
  const totalBags = valid.reduce((sum, row) => sum + Math.round(row.packageCount), 0)
  return `${valid.length}种规格 共${totalBags}袋`
}

const bottomReadySpecBrief = computed(() => {
  if (boostApplied.value && boostPlan.value) {
    return formatCompactPackageSpec([
      {
        packageSpecG: boostPlan.value.packageSpecG,
        packageCount: boostPlan.value.packageCount,
      },
    ])
  }
  if (normalizedPackagePlan.value.length > 0) {
    return formatCompactPackageSpec(normalizedPackagePlan.value)
  }
  const tier = selectedReadyCycleTier.value
  if (tier && tier.packageSpecG > 0 && tier.packageCount > 0) {
    return formatCompactPackageSpec([
      {
        packageSpecG: tier.packageSpecG,
        packageCount: tier.packageCount,
      },
    ])
  }
  return ''
})

const bottomGuestSpecBrief = computed(() => {
  const tier = activeGuestCycleTier.value
  if (!tier || tier.packageSpecG <= 0 || tier.packageCount <= 0) return ''
  return formatCompactPackageSpec([
    {
      packageSpecG: tier.packageSpecG,
      packageCount: tier.packageCount,
    },
  ])
})

const bottomReadySubline = computed(() => {
  if (activeReadyPerBagPrice.value !== null) {
    return `¥${activeReadyPerBagPrice.value.toFixed(1)}/袋 · 包邮`
  }
  if (isPricePreviewLoading.value) return '价格核算中'
  return '选择备餐规格后生成报价'
})

const bottomGuestPerBagLine = computed(() => {
  const tier = activeGuestCycleTier.value
  if (!tier || tier.perBagPrice === null) return '建档后按爱犬实际体重精确核算'
  return `¥${tier.perBagPrice.toFixed(1)}/袋 · 包邮`
})

const canBuyNow = computed(() =>
  Boolean(
    selectedDogId.value &&
      hasSelectedCycleOrCustomPackagePlan.value &&
      isPackagePlanReadyForDog.value &&
      minimumOrderMet.value &&
      pricePreview.value !== null &&
      pricingSnapshotId.value !== null &&
      displayDailyIntakeG.value > 0 &&
      !isPricePreviewLoading.value &&
      !pricePreviewError.value &&
      customState.value !== 'editing',
  ),
)

// 原料明细展示
const displayIngredients = computed<IngredientCostItem[]>(() => {
  if (dogPanelState.value === 'empty') {
    return (activeGuestCycleTier.value?.ingredientDetails || []) as IngredientCostItem[]
  }
  return pricePreview.value?.pricingBreakdown?.ingredientDetails || []
})

const displayIngredientRows = computed<IngredientDisplayRow[]>(() =>
  displayIngredients.value.map((ingredient, index) => ({
    key: `ingredient-${index}`,
    rawType: ingredient.type,
    sortAmount: ingredient.netAmount ?? ingredient.amount ?? 0,
    typeLabel: ingredient.type === 'SUPPLEMENT' ? '补剂' : '食材',
    typeClass: ingredient.type === 'SUPPLEMENT' ? 'supplement' : 'food',
    nameText: ingredient.name || '-',
    amountText:
      dogPanelState.value === 'empty'
        ? '按档核算'
        : formatIngredientAmount(ingredient),
  })),
)

const sortedIngredientRows = computed<IngredientDisplayRow[]>(() => {
  const rows = displayIngredientRows.value
  const byAmountDesc = (a: IngredientDisplayRow, b: IngredientDisplayRow) =>
    b.sortAmount - a.sortAmount
  return [
    ...rows.filter((row) => row.rawType === 'FOOD').sort(byAmountDesc),
    ...rows.filter((row) => row.rawType !== 'FOOD').sort(byAmountDesc),
  ]
})

const totalIngredientCount = computed(() => sortedIngredientRows.value.length)

const visibleIngredientRows = computed<IngredientDisplayRow[]>(() =>
  showAllIngredients.value
    ? sortedIngredientRows.value
    : sortedIngredientRows.value.slice(0, INGREDIENT_VISIBLE_COUNT),
)

const hiddenIngredientCount = computed(() =>
  Math.max(0, sortedIngredientRows.value.length - INGREDIENT_VISIBLE_COUNT),
)

const coreIngredientNamesSummary = computed(() => {
  const items = Array.isArray(recipe.value?.items) ? recipe.value.items : []
  const foodNames = Array.from(
    new Set(
      items
        .filter((item) => (item?.type || item?.ingredient?.type || 'FOOD') === 'FOOD')
        .map(
          (item) =>
            String(
              item?.ingredientName || item?.name || item?.ingredient?.name || '',
            ).trim(),
        )
        .filter(Boolean),
    ),
  )
  if (foodNames.length > 0) {
    return `${foodNames.slice(0, 6).join('、')}及配套营养补剂。`
  }
  return '精选优质肉类、蔬菜及全价配套营养补剂。'
})

function formatIngredientAmount(ingredient: IngredientCostItem): string {
  const amount = ingredient.netAmount ?? ingredient.amount
  const displayUnit = ingredient.displayUnit || ingredient.unit
  if (ingredient.type === 'FOOD') {
    return `${Math.round(amount * 1000)}${displayUnit === 'kg' ? 'g' : displayUnit}`
  }
  return `${amount.toFixed(1)}${displayUnit}`
}

function getCycleCardBadgeText(days: number): string {
  if (days === 15) return '人气'
  if (days === 30) return '划算'
  return ''
}

function formatCycleCardTotal(amount: number): string {
  if (!Number.isFinite(amount)) return '--'
  const rounded2 = Math.round(amount * 100) / 100
  if (Math.abs(rounded2 - Math.round(rounded2)) < 0.005) {
    return rounded2.toFixed(0)
  }
  const rounded1 = Math.round(rounded2 * 10) / 10
  if (Math.abs(rounded2 - rounded1) < 0.005) {
    return rounded2.toFixed(1)
  }
  return rounded2.toFixed(2)
}

function isPresetCycleActive(days: number, minOrderMet: boolean): boolean {
  if (!minOrderMet) return false
  if (dogPanelState.value === 'empty') {
    return (selectedCycleDays.value || 15) === days
  }
  return (
    customState.value === 'idle' &&
    !boostApplied.value &&
    selectedCycleDays.value === days
  )
}

function toggleStandardExplain() {
  standardExplainVisible.value = !standardExplainVisible.value
}

function toggleFeedingNote() {
  feedingNoteExpanded.value = !feedingNoteExpanded.value
}

function toggleAllIngredients() {
  showAllIngredients.value = !showAllIngredients.value
}

function alignGuestSelectedCycleDays() {
  const tiers = activeGuestEstimate.value?.cycles || []
  if (tiers.length === 0) {
    selectedCycleDays.value = 15
    return
  }
  const currentDays = selectedCycleDays.value
  const currentValid = tiers.find((t) => t.days === currentDays && t.minOrderMet)
  if (currentValid) {
    selectedCycleDays.value = currentValid.days
    return
  }
  const preferred15 = tiers.find((t) => t.days === 15 && t.minOrderMet)
  const firstValid = tiers.find((t) => t.minOrderMet)
  const target = preferred15 || firstValid || tiers[0]
  selectedCycleDays.value = target?.days || 15
}

function selectGuestSize(size: GuestSizeKey) {
  selectedGuestSize.value = size
  alignGuestSelectedCycleDays()
}

function onCycleCardTap(tier: CycleTierPreviewItem) {
  if (!tier.minOrderMet) {
    uni.showToast({
      title: '该档未满 1000g，请选择更大周期或补足克重',
      icon: 'none',
    })
    return
  }

  if (dogPanelState.value === 'empty') {
    selectedCycleDays.value = tier.days
    lastSelectedCycleDays.value = tier.days
    return
  }

  // 点击任意天数卡片直接切回自动分装模式，不阻断不置灰（保留 savedCustomPackagePlan，切回自定义时可自动回填）
  customState.value = 'idle'
  isCustomPackagePlan.value = false
  showPackageEditor.value = false
  customEditorError.value = ''
  boostApplied.value = false
  boostUndoSnapshot.value = null
  selectedCycleDays.value = tier.days
  lastSelectedCycleDays.value = tier.days
  rebuildPackagePlan()
  pricePreviewError.value = ''
  void loadPricePreview()
}

function openCustomPackageEditor() {
  previousCustomStateBeforeEdit.value = customState.value
  previousBoostAppliedBeforeEdit.value = boostApplied.value
  customEditorError.value = ''
  const sourcePlan =
    customState.value === 'confirmed' && normalizedPackagePlan.value.length > 0
      ? normalizedPackagePlan.value
      : savedCustomPackagePlan.value.length > 0
        ? savedCustomPackagePlan.value
        : normalizedPackagePlan.value.length > 0
          ? normalizedPackagePlan.value
          : [
              {
                packageSpecG: perMealG.value || 100,
                packageCount:
                  Math.max(1, selectedDog.value?.mealsPerDay || 2) *
                  (selectedCycleDays.value || DEFAULT_ORDER_CYCLE_DAYS),
              },
            ]
  customDraftRows.value = sourcePlan.map((row) => ({
    specText: String(row.packageSpecG),
    countText: String(row.packageCount),
  }))
  customState.value = 'editing'
}

function cancelCustomPackageEdit() {
  customEditorError.value = ''
  if (previousCustomStateBeforeEdit.value === 'confirmed') {
    customState.value = 'confirmed'
    return
  }
  if (previousBoostAppliedBeforeEdit.value && boostPlan.value) {
    customState.value = 'idle'
    boostApplied.value = true
    isCustomPackagePlan.value = true
    showPackageEditor.value = false
    selectedCycleDays.value = null
    packagePlan.value = [
      {
        packageSpecG: boostPlan.value.packageSpecG,
        packageCount: boostPlan.value.packageCount,
      },
    ]
    return
  }
  customState.value = 'idle'
  isCustomPackagePlan.value = false
  showPackageEditor.value = false
  boostApplied.value = false
  boostUndoSnapshot.value = null
  if (!selectedCycleDays.value) {
    selectedCycleDays.value = lastSelectedCycleDays.value || 15
  }
  rebuildPackagePlan()
}

function onCustomDraftInput(
  idx: number,
  field: 'specText' | 'countText',
  event: any,
) {
  const val = String(event?.detail?.value ?? event?.target?.value ?? '')
  if (customDraftRows.value[idx]) {
    customDraftRows.value[idx][field] = val
    customEditorError.value = ''
  }
}

function addCustomDraftRow() {
  customDraftRows.value.push({ specText: '100', countText: '5' })
  customEditorError.value = ''
}

function removeCustomDraftRow(idx: number) {
  if (customDraftRows.value.length <= 1) return
  customDraftRows.value.splice(idx, 1)
  customEditorError.value = ''
}

function confirmCustomPackageSpec() {
  const parsed: PackagePlanItem[] = []
  for (const row of customDraftRows.value) {
    const specG = Math.floor(Number(row.specText))
    const count = Math.floor(Number(row.countText))
    if (!Number.isFinite(specG) || specG < MIN_PACKAGE_SPEC_G) {
      customEditorError.value = `每袋重量不能少于 ${MIN_PACKAGE_SPEC_G}g`
      return
    }
    if (!Number.isFinite(count) || count < 1) {
      customEditorError.value = '每行袋数不能少于 1 袋'
      return
    }
    parsed.push({ packageSpecG: specG, packageCount: count })
  }

  customEditorError.value = ''
  boostApplied.value = false
  boostUndoSnapshot.value = null
  previousBoostAppliedBeforeEdit.value = false
  isCustomPackagePlan.value = true
  selectedCycleDays.value = null
  showPackageEditor.value = false
  packagePlan.value = parsed
  savedCustomPackagePlan.value = parsed.map((row) => ({ ...row }))
  packagePlanDogId.value = selectedDogId.value || null
  customState.value = 'confirmed'
  previousCustomStateBeforeEdit.value = 'confirmed'

  justConfirmedCustom.value = true
  if (confirmSettleTimer) clearTimeout(confirmSettleTimer)
  confirmSettleTimer = setTimeout(() => {
    justConfirmedCustom.value = false
    confirmSettleTimer = null
  }, 560)

  // 点击确认规格后平滑收起并静默核算最新报价（不弹一闪而过的 toast）
  invalidatePackagePlanPricingPreview()
  void loadPricePreview()
}

function switchToShortestMinimumCycle() {
  const shortest = shortestMinimumCycleDays.value
  if (!shortest) return
  customState.value = 'idle'
  isCustomPackagePlan.value = false
  boostApplied.value = false
  selectedCycleDays.value = shortest
  lastSelectedCycleDays.value = shortest
  rebuildPackagePlan()
  void loadPricePreview()
}

function applyUltraSmallBoostPlan() {
  if (!boostPlan.value) return
  boostUndoSnapshot.value = {
    cycleDays: selectedCycleDays.value,
    packagePlan: packagePlan.value.map((r) => ({ ...r })),
  }
  boostApplied.value = true
  customState.value = 'idle'
  isCustomPackagePlan.value = true
  selectedCycleDays.value = null
  packagePlan.value = [
    {
      packageSpecG: boostPlan.value.packageSpecG,
      packageCount: boostPlan.value.packageCount,
    },
  ]
  packagePlanDogId.value = selectedDogId.value || null
  invalidatePackagePlanPricingPreview()
  void loadPricePreview()
}

function undoUltraSmallBoostPlan() {
  const prev = boostUndoSnapshot.value
  boostApplied.value = false
  boostUndoSnapshot.value = null
  isCustomPackagePlan.value = false
  selectedCycleDays.value = prev?.cycleDays || lastSelectedCycleDays.value || 30
  rebuildPackagePlan()
  invalidatePackagePlanPricingPreview()
}

// 打包示例图配置与兜底
async function loadProductExplanationMediaConfig() {
  try {
    const res = await request<{
      packageExampleImageUrl?: string | null
    }>({
      url: '/global-config',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })

    if (res.code === 0 && res.data) {
      const configured = normalizeImageUrl(res.data.packageExampleImageUrl)
      productExplanationMediaConfig.value = {
        packageImageUrl:
          configured && !STALE_PRODUCT_EXPLANATION_MEDIA_URLS.has(configured)
            ? configured
            : DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
      }
    }
  } catch {
    // 全局图片读取失败回落到默认示例图
  }
}

function handleProductExplanationPackageImageError() {
  if (
    productExplanationMediaConfig.value.packageImageUrl !==
    DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL
  ) {
    productExplanationMediaConfig.value = {
      packageImageUrl: DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
    }
  }
}

async function loadTastingPackEntry() {
  try {
    const res = await fetchTastingPacks()
    if (res.code !== 0 || !res.data?.enabled) {
      tastingPackEntryVisible.value = false
      return
    }
    const items = res.data.items || []
    if (items.length === 0) {
      tastingPackEntryVisible.value = false
      return
    }
    tastingPackTargetCode.value = items.length === 1 ? items[0].code : ''
    tastingPackEntryVisible.value = true
  } catch {
    tastingPackEntryVisible.value = false
  }
}

function goToTastingPack() {
  const code = tastingPackTargetCode.value
  uni.navigateTo({
    url: code
      ? `/pages/tasting-pack/index?packId=${encodeURIComponent(code)}`
      : '/pages/tasting-pack/list',
  })
}

async function loadRecipeDetail() {
  const requestSeq = ++recipeDetailRequestSeq
  const requestDogId = selectedDogId.value
  try {
    const data: Record<string, string> = {}
    if (manualLifeStage.value) {
      data.lifeStage = manualLifeStage.value
    }
    data.manual = manualLifeStage.value ? 'true' : 'false'
    if (selectedDogId.value) {
      data.dogId = selectedDogId.value
    }
    if (shareToken.value) {
      data.shareToken = shareToken.value
    }
    const res = await request({
      url: `/recipes/${recipeId.value}`,
      method: 'GET',
      data,
    })
    if (
      requestSeq !== recipeDetailRequestSeq ||
      requestDogId !== selectedDogId.value
    ) {
      return
    }
    if (res.code === 0 && res.data) {
      pageLoadError.value = ''
      recipe.value = res.data
      if (!manualLifeStage.value && res.data.selectedLifeStage) {
        selectedLifeStage.value = res.data.selectedLifeStage
      }
      if (res.data.selectedRecipeId || res.data.id) {
        recipeId.value = res.data.selectedRecipeId || res.data.id
      }
      refreshOrderCartCount()
      trackFunnelEvent({
        eventName: 'life_stage_bar_shown',
        step: 'order_page',
        recipeId: recipeId.value,
        dogId: selectedDogId.value,
        properties: {
          state: lifeStageState.value,
          matchType: res.data.lifeStageMatch?.matchType || null,
          riskLevel: res.data.lifeStageMatch?.riskLevel || 'NONE',
        },
      })
    }
  } catch (error) {
    console.error('Load recipe error:', error)
    pageLoadError.value = '食谱信息加载失败，请检查网络后重试'
  }
}

async function loadGuestEstimateData() {
  if (!recipeId.value) return
  guestEstimateLoading.value = true
  try {
    const res = await previewGuestEstimate({
      recipeId: recipeId.value,
      sizeCategory: selectedGuestSize.value,
      shareToken: shareToken.value || undefined,
    })
    if (res.code === 0 && res.data) {
      guestEstimate.value = res.data
      alignGuestSelectedCycleDays()
    }
  } catch (error) {
    console.warn('[RecipeOrder] Guest estimate failed:', error)
  } finally {
    guestEstimateLoading.value = false
  }
}

let allergenProfilePromise: Promise<void> | null = null

async function loadSelectedDogAllergenProfile(dogId: string) {
  const requestSeq = ++allergenProfileRequestSeq
  selectedDogAllergenProfile.value = null
  if (!dogId || !getToken()) {
    allergenProfilePromise = null
    return
  }

  const task = (async () => {
    try {
      const res: any = await dogApi.allergenProfile(dogId)
      if (requestSeq !== allergenProfileRequestSeq || dogId !== selectedDogId.value) {
        return
      }
      selectedDogAllergenProfile.value =
        res?.code === 0 ? normalizeDogAllergenProfile(res.data) : null
    } catch {
      if (requestSeq === allergenProfileRequestSeq) {
        selectedDogAllergenProfile.value = null
      }
    }
  })()
  allergenProfilePromise = task
  await task
  if (allergenProfilePromise === task) {
    allergenProfilePromise = null
  }
}

async function loadDogs(options: { silentSelection?: boolean } = {}) {
  if (!getToken()) {
    setDogs([])
    dogsLoadFailed.value = false
    dogsLoading.value = false
    dogListLoadedOnce = true
    return
  }

  dogsLoading.value = true
  try {
    const res = await request({
      url: '/dogs',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    if (res.code === 0 && res.data) {
      dogsLoadFailed.value = false
      setDogs(res.data)

      if (dogs.value.length > 0 && !selectedDogId.value) {
        const preferredDogId =
          autoConfigParams.value.dogId ||
          detailHandoffDogId.value ||
          uni.getStorageSync('dogId') ||
          ''
        const preferredDog =
          dogs.value.find((d) => d.id === preferredDogId) || dogs.value[0]
        if (options.silentSelection) {
          selectedDogId.value = preferredDog.id
          uni.setStorageSync('dogId', preferredDog.id)
        } else {
          void selectDog(preferredDog.id)
        }
      }

      dogListLoadedOnce = true
    }
  } catch (error: any) {
    if (String(error?.message || '').includes('Authentication required')) {
      setDogs([])
      dogsLoadFailed.value = false
    } else {
      console.error('Load dogs error:', error)
      setDogs([])
      dogsLoadFailed.value = true
    }
    dogListLoadedOnce = true
  } finally {
    dogsLoading.value = false
  }
}

// 自动配置参数（从订单列表/订单详情页"再次购买"传递）
const autoConfigParams = ref<{
  dogId?: string
  sourceOrderId?: string
  packageCount?: number
  packageSpecG?: number
  packagePlan?: PackagePlanItem[]
  previousDailyIntakeG?: number
}>({})
const detailHandoffDogId = ref('')
const isBuyAgainEntry = ref(false)
const hasAppliedAutoConfig = ref(false)

const isBuyAgainForSelectedDog = computed(
  () =>
    isBuyAgainEntry.value &&
    (!autoConfigParams.value.dogId ||
      autoConfigParams.value.dogId === selectedDogId.value),
)

const buyAgainPreviousState = computed(() => {
  if (!isBuyAgainForSelectedDog.value) return null
  return resolveRecallBuyAgainState({
    mealsPerDay: selectedDog.value?.mealsPerDay || 2,
    previousPackagePlan: autoConfigParams.value.packagePlan,
    previousPackageCount: autoConfigParams.value.packageCount,
    previousPackageSpecG: autoConfigParams.value.packageSpecG,
    previousDailyIntakeG: autoConfigParams.value.previousDailyIntakeG,
  })
})

const hasBuyAgainPreviousData = computed(() => Boolean(buyAgainPreviousState.value))

function applyAutoConfig(): boolean {
  if (!isBuyAgainEntry.value || hasAppliedAutoConfig.value) {
    return false
  }
  hasAppliedAutoConfig.value = true

  const params = autoConfigParams.value
  const resolved = resolveRepurchasePackagePlan({
    latestDailyIntakeG: displayDailyIntakeG.value,
    mealsPerDay: selectedDog.value?.mealsPerDay || 2,
    dogName: selectedDog.value?.name,
    previousPackagePlan: params.packagePlan,
    previousPackageCount: params.packageCount,
    previousPackageSpecG: params.packageSpecG,
    previousDailyIntakeG: params.previousDailyIntakeG,
  })

  if (resolved.mode === 'standard_cycle') {
    isCustomPackagePlan.value = false
    customState.value = 'idle'
    showPackageEditor.value = false
    selectedCycleDays.value = resolved.cycleDays
    lastSelectedCycleDays.value = resolved.cycleDays
    rebuildPackagePlan()
    return true
  }

  if (resolved.mode === 'custom_plan') {
    isCustomPackagePlan.value = true
    customState.value = 'confirmed'
    showPackageEditor.value = false
    selectedCycleDays.value = null
    packagePlan.value = resolved.packagePlan.map((row) => ({ ...row }))
    savedCustomPackagePlan.value = resolved.packagePlan.map((row) => ({ ...row }))
    packagePlanDogId.value = selectedDogId.value || null
    return true
  }

  return false
}

async function selectDog(dogId: string) {
  if (!dogId || dogId === selectedDogId.value) return

  clearPricePreviewDebounce()
  pricingPreviewRequestSeq += 1
  manualLifeStage.value = ''
  acknowledgedForOrder.value = false
  selectedDogId.value = dogId
  uni.setStorageSync('dogId', dogId)
  customState.value = 'idle'
  savedCustomPackagePlan.value = []
  isCustomPackagePlan.value = false
  showPackageEditor.value = false
  boostApplied.value = false
  boostUndoSnapshot.value = null
  recalledWeightPlan.value = false
  weightPlanBanner.value = {
    visible: false,
    direction: null,
    planKcal: null,
    appliedDailyG: null,
    baselineDailyG: null,
  }
  selectedCycleDays.value = selectedCycleDays.value || 15
  packagePlan.value = []
  displayDailyIntakeG.value = 0
  dogCalcFailed.value = false
  cycleTiers.value = []
  boostPlan.value = null
  packagePlanDogId.value = null
  pricePreviewError.value = ''
  resetPricePreviewState()

  void loadSelectedDogAllergenProfile(dogId)
  await loadRecipeDetail()
  await loadDogCalcAndCycles(dogId)
}

async function switchLifeStageVersion(lifeStage: string) {
  if (!lifeStage || lifeStage === selectedLifeStage.value) return

  trackFunnelEvent({
    eventName: 'life_stage_version_switched',
    step: 'order_page',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    properties: {
      from: selectedLifeStage.value,
      to: lifeStage,
      manual: true,
    },
  })
  acknowledgedForOrder.value = false
  manualLifeStage.value = lifeStage
  selectedLifeStage.value = lifeStage
  versionSheetVisible.value = false

  clearPricePreviewDebounce()
  pricingPreviewRequestSeq += 1
  dogCalcRequestSeq += 1
  pricePreviewError.value = ''
  resetPricePreviewState()
  displayDailyIntakeG.value = 0
  customState.value = 'idle'
  savedCustomPackagePlan.value = []
  previousCustomStateBeforeEdit.value = 'idle'
  previousBoostAppliedBeforeEdit.value = false
  isCustomPackagePlan.value = false
  showPackageEditor.value = false
  customEditorError.value = ''
  boostApplied.value = false
  boostUndoSnapshot.value = null
  selectedCycleDays.value = selectedCycleDays.value || lastSelectedCycleDays.value || 15
  packagePlan.value = []
  packagePlanDogId.value = null

  await loadRecipeDetail()
  if (selectedDogId.value) {
    await loadDogCalcAndCycles(selectedDogId.value)
  } else {
    void loadGuestEstimateData()
  }
}

let lastSeenWeightSyncSignal: any = null

async function loadDogCalcAndCycles(dogId: string) {
  try {
    lastSeenWeightSyncSignal = uni.getStorageSync(getWeightSyncSignalKey(dogId)) || null
  } catch {
    // ignore storage errors
  }
  const calcSeq = ++dogCalcRequestSeq
  const tiersSeq = ++cycleTiersRequestSeq
  dogCalcFailed.value = false
  cycleTiersLoading.value = true

  try {
    const res = await previewStandardCycleTiers({
      dogId,
      recipeId: recipeId.value,
      useBaselineEnergy: recalledWeightPlan.value,
    })

    if (
      calcSeq !== dogCalcRequestSeq ||
      tiersSeq !== cycleTiersRequestSeq ||
      dogId !== selectedDogId.value
    ) {
      return
    }

    if (res.code === 0 && res.data) {
      displayDailyIntakeG.value = res.data.dailyIntakeG
      cycleTiers.value = res.data.cycles || []
      boostPlan.value = res.data.boostPlan || null
      dogCalcFailed.value = false

      if (res.data.energySource === 'PLAN') {
        const baselineDailyG =
          hasBuyAgainPreviousData.value && buyAgainPreviousState.value?.dailyIntakeG
            ? buyAgainPreviousState.value.dailyIntakeG
            : res.data.baselineDailyIntakeG ?? res.data.dailyIntakeG
        weightPlanBanner.value = {
          visible: true,
          planMode: res.data.planMode ?? null,
          direction: res.data.planDirection ?? null,
          planKcal: res.data.planKcal ?? null,
          appliedDailyG: recalledWeightPlan.value
            ? weightPlanBanner.value.appliedDailyG ?? res.data.dailyIntakeG
            : res.data.dailyIntakeG,
          baselineDailyG,
        }
      } else {
        weightPlanBanner.value.visible = false
      }

      const appliedRepurchase = applyAutoConfig()
      if (!appliedRepurchase && !isCustomPackagePlan.value) {
        const preferred =
          selectedCycleDays.value === 7 ||
          selectedCycleDays.value === 15 ||
          selectedCycleDays.value === 30
            ? selectedCycleDays.value
            : 15
        const recommended = pickRecommendedCycleDays({
          dailyIntakeG: displayDailyIntakeG.value,
          mealsPerDay: selectedDog.value?.mealsPerDay || 2,
          preferredDays: preferred,
        })
        selectedCycleDays.value = recommended.days
        lastSelectedCycleDays.value = recommended.days
        rebuildPackagePlan()
      } else if (!appliedRepurchase && isCustomPackagePlan.value) {
        rebuildPackagePlan()
      }

      if (minimumOrderMet.value) {
        void loadPricePreview()
      }
    } else {
      dogCalcFailed.value = true
    }
  } catch (error) {
    if (calcSeq === dogCalcRequestSeq && dogId === selectedDogId.value) {
      dogCalcFailed.value = true
    }
    console.warn('[RecipeOrder] loadDogCalcAndCycles error:', error)
  } finally {
    if (tiersSeq === cycleTiersRequestSeq) {
      cycleTiersLoading.value = false
    }
  }
}

function retryDogCalc() {
  if (!selectedDogId.value) return
  void loadDogCalcAndCycles(selectedDogId.value)
}

function toggleOrderWeightPlan(recalled: boolean) {
  if (!selectedDogId.value) return
  recalledWeightPlan.value = recalled
  if (recalled && hasBuyAgainPreviousData.value && buyAgainPreviousState.value) {
    const prev = buyAgainPreviousState.value
    if (prev.dailyIntakeG > 0) {
      displayDailyIntakeG.value = prev.dailyIntakeG
      weightPlanBanner.value = {
        ...weightPlanBanner.value,
        baselineDailyG: prev.dailyIntakeG,
      }
    }
    if (prev.mode === 'standard_cycle') {
      isCustomPackagePlan.value = false
      customState.value = 'idle'
      showPackageEditor.value = false
      customEditorError.value = ''
      boostApplied.value = false
      boostUndoSnapshot.value = null
      selectedCycleDays.value = prev.cycleDays
      lastSelectedCycleDays.value = prev.cycleDays
      packagePlan.value = prev.packagePlan.map((row) => ({ ...row }))
      packagePlanDogId.value = selectedDogId.value || null
    } else if (prev.mode === 'custom_plan') {
      isCustomPackagePlan.value = true
      customState.value = 'confirmed'
      showPackageEditor.value = false
      customEditorError.value = ''
      boostApplied.value = false
      boostUndoSnapshot.value = null
      selectedCycleDays.value = null
      packagePlan.value = prev.packagePlan.map((row) => ({ ...row }))
      packagePlanDogId.value = selectedDogId.value || null
    } else {
      isCustomPackagePlan.value = false
      customState.value = 'idle'
      showPackageEditor.value = false
      customEditorError.value = ''
      boostApplied.value = false
      boostUndoSnapshot.value = null
      rebuildPackagePlan()
    }
    invalidatePackagePlanPricingPreview()
    void loadPricePreview()
    return
  }
  if (!recalled && hasBuyAgainPreviousData.value) {
    hasAppliedAutoConfig.value = false
  }
  void loadDogCalcAndCycles(selectedDogId.value)
}

async function retryDogsLoad() {
  if (!recipeId.value) return
  await loadDogs({ silentSelection: true })
  if (selectedDogId.value) {
    void loadSelectedDogAllergenProfile(selectedDogId.value)
    await loadRecipeDetail()
    await loadDogCalcAndCycles(selectedDogId.value)
  } else if (dogs.value.length === 0 && !dogsLoadFailed.value) {
    void loadGuestEstimateData()
    void loadTastingPackEntry()
  }
}

async function retryPageLoad() {
  pageLoadError.value = ''
  if (!recipeId.value) return
  await loadDogs({ silentSelection: true })
  await loadRecipeDetail()
  if (selectedDogId.value) {
    void loadSelectedDogAllergenProfile(selectedDogId.value)
    void loadDogCalcAndCycles(selectedDogId.value)
  } else if (dogs.value.length === 0 && !dogsLoadFailed.value) {
    void loadGuestEstimateData()
    void loadTastingPackEntry()
  }
}

function clearPricePreviewDebounce() {
  if (pricePreviewDebounceTimer !== null) {
    clearTimeout(pricePreviewDebounceTimer)
    pricePreviewDebounceTimer = null
  }
}

function schedulePricePreview() {
  clearPricePreviewDebounce()
  pricePreviewDebounceTimer = setTimeout(() => {
    pricePreviewDebounceTimer = null
    void loadPricePreview()
  }, 260)
}

function invalidatePackagePlanPricingPreview() {
  clearPricePreviewDebounce()
  pricingPreviewRequestSeq += 1
  pricePreviewError.value = ''
  resetPricePreviewState()
}

function resetPricePreviewState() {
  pricePreview.value = null
  pricingSnapshotId.value = null
}

function buildPricingPreviewItem() {
  return {
    recipeId: recipeId.value,
    lifeStage: selectedLifeStage.value || undefined,
    quantityG: Math.round(totalGrams.value),
    packageCount: totalPackages.value,
    packageSpecG: getPrimaryPackageSpecG(normalizedPackagePlan.value),
    packagePlan: normalizedPackagePlan.value,
    cycleDays: selectedCycleDays.value || undefined,
    dailyIntakeG: displayDailyIntakeG.value,
    cookingMethod: cookingMethod.value || 'RAW',
  }
}

async function requestPricingPreview() {
  return request({
    url: '/orders/pricing/preview',
    method: 'POST',
    data: {
      dogId: selectedDogId.value,
      type: 'FRESH_FOOD',
      useBaselineEnergy: recalledWeightPlan.value,
      ...(recalledWeightPlan.value &&
      isBuyAgainForSelectedDog.value &&
      autoConfigParams.value.sourceOrderId
        ? { repurchaseOrderId: autoConfigParams.value.sourceOrderId }
        : {}),
      items: [buildPricingPreviewItem()],
    },
  })
}

async function loadPricePreview() {
  const requestSeq = ++pricingPreviewRequestSeq
  resetPricePreviewState()
  pricePreviewError.value = ''

  if (!selectedDog.value || !isPackagePlanReadyForDog.value) return
  if (!minimumOrderMet.value) return

  isPricePreviewLoading.value = true

  try {
    const res = await requestPricingPreview()
    if (requestSeq !== pricingPreviewRequestSeq) {
      return
    }
    if (res.code === 0 && res.data) {
      pricePreview.value = {
        amountProduct: res.data.amountProduct || 0,
        originalAmountProduct: res.data.originalAmountProduct,
        amountShipping: res.data.amountShipping || 0,
        amountTotal: res.data.amountTotal || 0,
        originalAmountTotal: res.data.originalAmountTotal,
        discountRate: res.data.discountRate,
        discountAmount: res.data.discountAmount,
        discountTag: res.data.discountTag,
        pricingBreakdown: res.data.pricingBreakdown || undefined,
      }
      pricingSnapshotId.value = res.data.snapshotId || null

      trackFunnelEvent({
        eventName: 'price_ready',
        step: 'price_ready',
        recipeId: recipeId.value,
        dogId: selectedDogId.value,
        properties: {
          amountTotal: pricePreview.value.amountTotal,
          totalGrams: Math.round(totalGrams.value),
          totalPackages: totalPackages.value,
          cycleDays: selectedCycleDays.value,
          customPackage: isCustomPackagePlan.value,
        },
      })
    } else if (requestSeq === pricingPreviewRequestSeq) {
      pricePreviewError.value = '价格暂未生成'
    }
  } catch (error: any) {
    if (requestSeq !== pricingPreviewRequestSeq) {
      return
    }
    if (!error?.message?.includes('订单净重不足')) {
      console.error('Load price preview error:', error)
    }
    pricePreviewError.value = '价格暂未生成'
    resetPricePreviewState()
  } finally {
    if (requestSeq === pricingPreviewRequestSeq) {
      isPricePreviewLoading.value = false
    }
  }
}

function goSuitableRecipes() {
  if (selectedDogRecipeLifeStage.value) {
    try {
      uni.setStorageSync('home_pending_life_stage_filter', {
        lifeStage: selectedDogRecipeLifeStage.value,
        label:
          selectedDogRecipeLifeStageLabel.value ||
          getLifeStageLabel(selectedDogRecipeLifeStage.value),
      })
    } catch {
      // 存储失败不阻断跳回首页
    }
  }
  uni.switchTab({
    url: '/pages/home/index',
    fail: () => uni.reLaunch({ url: '/pages/home/index' }),
  })
}

function goExcludeAllergenRecipes() {
  const terms = Array.from(
    new Set(
      [
        ...orderAllergyMatch.value.matchedIngredients,
        ...orderAllergyMatch.value.allergenNames,
      ]
        .map((s) => String(s || '').trim())
        .filter(Boolean),
    ),
  )
  if (terms.length > 0) {
    try {
      uni.setStorageSync('home_pending_avoid_allergen_filter', {
        terms,
        label: primaryAllergenIngredientLabel.value,
      })
    } catch {
      // 存储失败不阻断回首页
    }
  }
  uni.switchTab({
    url: '/pages/home/index',
    fail: () => uni.reLaunch({ url: '/pages/home/index' }),
  })
}

async function buyNow() {
  if (!canBuyNow.value) return

  if (allergenProfilePromise) {
    await allergenProfilePromise
  }

  // 1. 过敏原下单前二次确认（决议 1：柔和弹窗确认，不做死拦截；确认后带标记进结算页避免重复弹窗）
  if (orderAllergyMatch.value.hasMatch) {
    const dogLabel = selectedDog.value?.name ? `「${selectedDog.value.name}」` : '当前狗狗'
    const hitsText = orderAllergyMatch.value.matchedIngredients.join('、')
    const okAllergy = await confirmAllergyModal({
      title: '过敏原提醒',
      content: `这道食谱含有${dogLabel}过敏的食材：${hitsText}。确认还要继续下单吗？`,
      confirmText: '确认继续',
      cancelText: '返回调整',
    })
    if (!okAllergy) return
  }

  if (lifeStageRisk.value === 'HIGH' && !acknowledgedForOrder.value) {
    const confirmed = await confirmLifeStageMismatch({
      recipeId: recipeId.value,
      dogId: selectedDog.value?.id || selectedDogId.value || '',
      verdict: recipe.value.lifeStageMatch || null,
      source: 'order',
      dogName: selectedDog.value?.name,
      dogAgeText: selectedDogAgeText.value,
      dogStage: selectedDogRecipeLifeStage.value,
      currentVersionLabel: selectedLifeStageLabel.value,
    })
    trackFunnelEvent({
      eventName: 'life_stage_confirm_result',
      step: 'order_page',
      recipeId: recipeId.value,
      dogId: selectedDogId.value,
      properties: { accepted: confirmed, riskLevel: lifeStageRisk.value },
    })
    if (!confirmed) {
      goSuitableRecipes()
      return
    }
    acknowledgedForOrder.value = true
  }

  void continueBuyNow()
}

async function continueBuyNow() {
  if (!pricingSnapshotId.value) {
    uni.showToast({
      title: '价格预览未完成，请稍候',
      icon: 'none',
    })
    return
  }

  const orderConfig = {
    snapshotId: pricingSnapshotId.value,
    dogId: selectedDog.value?.id || selectedDogId.value,
    recipeId: recipeId.value,
    lifeStage: selectedLifeStage.value,
    lifeStageLabel: lifeStageSelectedLabel.value || selectedLifeStageLabel.value,
    dogName: selectedDog.value?.name || '',
    breedName: selectedDog.value?.breedName || '',
    weightKg: selectedDog.value?.currentWeightKg || 0,
    mealsPerDay: selectedDog.value?.mealsPerDay || 2,
    dailyIntakeG: displayDailyIntakeG.value,
    perMealG: perMealG.value,
    cycleDays: selectedCycleDays.value || undefined,
    estimatedFeedDays: estimatedFeedDays.value,
    recipeName: recipe.value.name,
    recipeCoverImage: recipe.value.coverImageUrl || '',
    packagePlan: normalizedPackagePlan.value,
    totalPackages: totalPackages.value,
    totalGrams: totalGrams.value,
    cookingMethod: cookingMethod.value || 'RAW',
    amountProduct: pricePreview.value?.amountProduct || 0,
    originalAmountProduct: pricePreview.value?.originalAmountProduct,
    amountShipping: pricePreview.value?.amountShipping || 0,
    amountTotal: pricePreview.value?.amountTotal || 0,
    originalAmountTotal: pricePreview.value?.originalAmountTotal,
    discountRate: pricePreview.value?.discountRate,
    discountAmount: pricePreview.value?.discountAmount,
    useBaselineEnergy: recalledWeightPlan.value,
    repurchaseOrderId:
      recalledWeightPlan.value && isBuyAgainForSelectedDog.value
        ? autoConfigParams.value.sourceOrderId || undefined
        : undefined,
    allergyWarning: orderAllergyMatch.value.hasMatch
      ? ({
          dogName: selectedDog.value?.name || '',
          summaryText: buildAllergyAlertMessage(
            selectedDog.value?.name || '',
            orderAllergyMatch.value,
          ),
          items: [
            `「${recipe.value.name}」含 ${orderAllergyMatch.value.matchedIngredients.join('、')}`,
          ],
          confirmed: true,
        } satisfies CheckoutAllergyWarningPayload)
      : undefined,
  }

  acknowledgedForOrder.value = false
  uni.setStorageSync('direct_buy_order_config', orderConfig)

  uni.navigateTo({
    url: `/pages/checkout/index?mode=directBuy&snapshotId=${encodeURIComponent(pricingSnapshotId.value)}`,
  })
}

function goToCreateDog() {
  pendingDogRefreshOnShow = true
  const createUrl = buildDogCreateRoute({
    source: 'recipe_order',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    redirectToOrder: true,
  })
  if (!getToken()) {
    setPendingLoginRedirect(createUrl)
    uni.navigateTo({
      url: `/pages/login/index?redirect=${encodeURIComponent(createUrl)}`,
    })
    return
  }
  navigateToDogCreate({
    source: 'recipe_order',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    redirectToOrder: true,
  })
}

onMounted(async () => {
  orderEta.value = computeOrderEtaInfo()
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any

  void loadProductExplanationMediaConfig()

  recipeId.value = currentPage.options?.recipeId || ''
  if (recipeId.value) {
    refreshOrderCartCount()
  }
  shareToken.value = currentPage.options?.shareToken || ''
  selectedLifeStage.value = currentPage.options?.lifeStage || ''
  manualLifeStage.value = currentPage.options?.lifeStage || ''
  previousLifeStage.value = currentPage.options?.previousLifeStage || ''
  detailHandoffDogId.value = currentPage.options?.dogId || ''

  if (currentPage.options?.autoConfig === 'true') {
    isBuyAgainEntry.value = true
    const parsedPlan = parsePackagePlanQuery(currentPage.options?.packagePlan)
    const fallbackSpecG = currentPage.options?.packageSpecG
      ? Number(currentPage.options.packageSpecG)
      : currentPage.options?.perMealG
        ? Number(currentPage.options.perMealG)
        : undefined
    autoConfigParams.value = {
      dogId: currentPage.options?.dogId,
      sourceOrderId: currentPage.options?.sourceOrderId || undefined,
      packageCount: currentPage.options?.packageCount
        ? Number(currentPage.options.packageCount)
        : undefined,
      packageSpecG: fallbackSpecG,
      packagePlan: parsedPlan.length > 0 ? parsedPlan : undefined,
      previousDailyIntakeG: currentPage.options?.previousDailyIntakeG
        ? Number(currentPage.options.previousDailyIntakeG)
        : undefined,
    }
  }

  if (recipeId.value) {
    dogsLoading.value = true
    try {
      await loadDogs({ silentSelection: true })
      await loadRecipeDetail()
      if (selectedDogId.value) {
        void loadSelectedDogAllergenProfile(selectedDogId.value)
        void loadDogCalcAndCycles(selectedDogId.value)
      } else if (dogs.value.length === 0 && !dogsLoadFailed.value) {
        void loadGuestEstimateData()
        void loadTastingPackEntry()
      }
    } finally {
      dogsLoading.value = false
    }
  }

  trackFunnelEvent({
    eventName: 'order_page_view',
    step: 'order_page',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    entrySource: isBuyAgainEntry.value ? 'buy_again' : 'detail',
    properties: {
      dogCount: dogs.value.length,
      hasDogProfile: dogs.value.length > 0,
      dogsLoadFailed: dogsLoadFailed.value,
    },
  })
})

const freshCartCount = ref(0)
const isCurrentRecipeInCart = ref(false)
const cartActionBannerVisible = ref(false)
const cartActionBannerText = ref('')
let cartActionBannerTimer: ReturnType<typeof setTimeout> | null = null

function clearCartActionBannerTimer() {
  if (cartActionBannerTimer) {
    clearTimeout(cartActionBannerTimer)
    cartActionBannerTimer = null
  }
}

function showCartActionBanner(text: string) {
  clearCartActionBannerTimer()
  cartActionBannerText.value = text
  cartActionBannerVisible.value = true
  cartActionBannerTimer = setTimeout(() => {
    cartActionBannerVisible.value = false
    cartActionBannerTimer = null
  }, 3800)
}

function refreshOrderCartCount() {
  freshCartCount.value = getFreshCartCount()
  isCurrentRecipeInCart.value = isInFreshCart(
    recipeId.value,
    String((recipe.value as any)?.recipeId || recipeId.value),
    (recipe.value as any)?.seriesId || null,
  )
}

function goToFreshCartFromOrder() {
  clearCartActionBannerTimer()
  cartActionBannerVisible.value = false
  if (selectedDogId.value) {
    setSelectedCartDogId(selectedDogId.value)
  }
  uni.navigateTo({ url: '/pages/fresh-cart/index' })
}

async function handleAddCurrentToFreshCart() {
  if (!recipeId.value || !recipe.value?.id) {
    uni.showToast({ title: '食谱信息加载中，请稍候', icon: 'none' })
    return
  }
  if (customState.value === 'editing') {
    uni.showToast({ title: '请先点击「确认规格」保存自定义分装', icon: 'none' })
    return
  }
  if (allergenProfilePromise) {
    await allergenProfilePromise
  }
  if (orderAllergyMatch.value.hasMatch) {
    const dogLabel = selectedDog.value?.name ? `「${selectedDog.value.name}」` : '当前狗狗'
    const hitsText = orderAllergyMatch.value.matchedIngredients.join('、')
    const okAllergy = await confirmAllergyModal({
      title: '过敏原提醒',
      content: `这道食谱含有${dogLabel}过敏的食材：${hitsText}。确认还要加入购物车吗？`,
      confirmText: '确认加购',
      cancelText: '先不加',
    })
    if (!okAllergy) return
  }
  const rawEffectiveDays =
    dogPanelState.value === 'empty' &&
    activeGuestCycleTier.value &&
    [7, 15, 30].includes(Number(activeGuestCycleTier.value.days))
      ? Number(activeGuestCycleTier.value.days)
      : Number(selectedCycleDays.value)
  const isCustom =
    customState.value === 'confirmed' ||
    (Array.isArray(normalizedPackagePlan.value) &&
      normalizedPackagePlan.value.length > 1) ||
    ![7, 15, 30].includes(rawEffectiveDays)
  const cycleDays: 7 | 15 | 30 =
    rawEffectiveDays === 15
      ? 15
      : rawEffectiveDays === 30
        ? 30
        : 7
  const planRows =
    Array.isArray(normalizedPackagePlan.value) &&
    normalizedPackagePlan.value.length > 0
      ? normalizedPackagePlan.value.map((row) => ({
          packageSpecG: Number(row.packageSpecG) || 100,
          packageCount: Number(row.packageCount) || 10,
        }))
      : []

  const res = addFreshCartItem(
    {
      recipeId: recipeId.value,
      baseRecipeId: String((recipe.value as any)?.recipeId || recipeId.value),
      seriesId: (recipe.value as any)?.seriesId || null,
      name: recipe.value?.name || '鲜食食谱',
      coverImageUrl: recipe.value?.coverImageUrl || null,
      energyDensityKcalPerKg: Number(recipe.value?.energyDensityKcalPerKg) || 1200,
      mode: isCustom ? 'custom' : 'cycle',
      cycleDays,
      packagePlan: planRows,
      useBaselineEnergy: Boolean(recalledWeightPlan.value),
    },
    { overwriteIfExists: true },
  )
  if (res.reachedLimit) {
    uni.showToast({ title: '购物车最多添加 12 道食谱', icon: 'none' })
    return
  }
  if (selectedDogId.value) {
    setSelectedCartDogId(selectedDogId.value)
  }
  refreshOrderCartCount()
  const countSuffix = freshCartCount.value > 0 ? `（共 ${freshCartCount.value} 道）` : ''
  showCartActionBanner(
    res.updated
      ? `已更新购物车规格${countSuffix}`
      : `已加入鲜食购物车${countSuffix}`,
  )
}

onShow(() => {
  refreshOrderCartCount()
  orderEta.value = computeOrderEtaInfo()
  if (!recipeId.value || !dogListLoadedOnce) return
  if (dogs.value.length === 0 || pendingDogRefreshOnShow) {
    const shouldAutoSelectNewDog = pendingDogRefreshOnShow
    const previousDogIds = new Set(dogs.value.map((dog) => dog.id))
    pendingDogRefreshOnShow = false
    void loadDogs({
      silentSelection: shouldAutoSelectNewDog && previousDogIds.size > 0,
    }).then(() => {
      if (shouldAutoSelectNewDog) {
        const addedDog = dogs.value.find((dog) => !previousDogIds.has(dog.id))
        if (addedDog) {
          void selectDog(addedDog.id)
          return
        }
      }
      if (dogs.value.length === 0 && !dogsLoadFailed.value) {
        void loadGuestEstimateData()
        void loadTastingPackEntry()
      }
    })
  } else if (selectedDogId.value) {
    let latestSyncSignal: any = null
    try {
      latestSyncSignal = uni.getStorageSync(getWeightSyncSignalKey(selectedDogId.value)) || null
    } catch {
      latestSyncSignal = null
    }
    if (latestSyncSignal && latestSyncSignal !== lastSeenWeightSyncSignal) {
      lastSeenWeightSyncSignal = latestSyncSignal
      const activeDogId = selectedDogId.value
      void loadDogs({ silentSelection: true }).then(() => {
        if (selectedDogId.value === activeDogId) {
          void loadDogCalcAndCycles(activeDogId)
        }
      })
    }
    void loadSelectedDogAllergenProfile(selectedDogId.value)
  }
})

onHide(() => {
  clearCartActionBannerTimer()
  cartActionBannerVisible.value = false
})

onUnmounted(() => {
  clearPricePreviewDebounce()
  clearCartActionBannerTimer()
  if (confirmSettleTimer) {
    clearTimeout(confirmSettleTimer)
    confirmSettleTimer = null
  }
})
</script>

<style scoped>
.recipe-order-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 20rpx calc(180rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.button-reset {
  margin: 0;
  padding: 0;
  background: transparent;
  line-height: inherit;
}

.button-reset::after {
  border: none;
}

.card-surface {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 28rpx;
  padding: 26rpx;
  margin-bottom: 22rpx;
  box-shadow: 0 6rpx 18rpx rgba(30, 46, 36, 0.04);
}

/* 页面级加载失败 */
.page-load-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 200rpx 48rpx 0;
}

.page-load-error-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.page-load-error-copy {
  margin-top: 12rpx;
  font-size: 26rpx;
  color: #968f6d;
  text-align: center;
}

.page-load-error-btn {
  width: 320rpx;
  height: 80rpx;
  line-height: 80rpx;
  margin-top: 40rpx;
  border-radius: 999rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  font-size: 28rpx;
}

/* 1. 顶部食谱卡片 */
.recipe-info-section {
  padding: 24rpx;
}

.recipe-compact-head {
  display: flex;
  align-items: center;
  gap: 22rpx;
}

.recipe-cover-box {
  width: 208rpx;
  height: 117rpx;
  border-radius: 20rpx;
  overflow: hidden;
  border: 1rpx solid #d9e0c9;
  background: #eef2e4;
  flex-shrink: 0;
}

.recipe-cover-image {
  width: 208rpx;
  height: 117rpx;
  display: block;
}

.recipe-cover-placeholder {
  width: 208rpx;
  height: 117rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(145deg, #e2e8d4 0%, #d3ddc0 100%);
}

.hero-placeholder-text {
  font-size: 34rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.recipe-compact-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.recipe-info-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
}

.standard-pill {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 6rpx 14rpx;
  border-radius: 12rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.35);
}

.standard-pill__badge {
  width: 24rpx;
  height: 24rpx;
  border-radius: 50%;
  background: #1e3a2f;
  color: #d8bc85;
  font-size: 16rpx;
  font-weight: 700;
  line-height: 24rpx;
  text-align: center;
}

.standard-pill__title {
  font-size: 20rpx;
  font-weight: 700;
  color: #26261f;
}

.standard-pill__toggle {
  font-size: 20rpx;
  color: #b08d4f;
}

.standard-explain {
  margin-top: 16rpx;
  padding: 18rpx 20rpx;
  background-color: #f2f4ea;
  border-radius: 16rpx;
}

.standard-explain-text {
  font-size: 22rpx;
  line-height: 1.65;
  color: #6b6653;
}

.benefit-strip {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #eef1e2;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8rpx 12rpx;
}

.benefit-item {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
}

.benefit-check {
  font-size: 21rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.benefit-text {
  font-size: 21rpx;
  color: #6b6653;
}

.benefit-dot {
  font-size: 21rpx;
  color: #d4dcc0;
}

/* 2. 狗狗信息板块 */
.dog-state-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 28rpx 16rpx;
  gap: 10rpx;
}

.dog-state-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.dog-state-sub {
  font-size: 22rpx;
  color: #8b8574;
}

.dog-state-retry-btn {
  margin-top: 10rpx;
  padding: 10rpx 28rpx;
  border-radius: 999rpx;
  border: 1rpx solid #1e3a2f;
  color: #1e3a2f;
  font-size: 23rpx;
  font-weight: 600;
}

/* 未建档新客 */
.guest-dog-box {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.guest-dog-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
}

.guest-dog-header__copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.guest-dog-title {
  font-size: 28rpx;
  font-weight: 800;
  color: #26261f;
}

.guest-dog-sub {
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.5;
}

.guest-dog-create-btn {
  flex-shrink: 0;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 23rpx;
  font-weight: 700;
}

.guest-size-panel {
  padding: 20rpx;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.guest-size-panel__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.guest-size-panel__label {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.guest-size-panel__hint {
  font-size: 20rpx;
  color: #8b8574;
}

.guest-size-tabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12rpx;
}

.guest-size-tab {
  padding: 12rpx 6rpx;
  border-radius: 14rpx;
  border: 1rpx solid #dde3cd;
  background: #fbfcf7;
  text-align: center;
}

.guest-size-tab--active {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.guest-size-tab__text {
  font-size: 22rpx;
  font-weight: 700;
  color: #26261f;
}

.guest-size-tab--active .guest-size-tab__text {
  color: #f3eddd;
}

.guest-size-metrics {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding-top: 4rpx;
}

.guest-size-metric-text {
  font-size: 22rpx;
  color: #6b6653;
}

.guest-size-metric-strong {
  font-weight: 700;
  color: #1e3a2f;
}

.guest-tasting-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 18rpx 22rpx;
  border-radius: 20rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.4);
}

.guest-tasting-banner__text {
  font-size: 22rpx;
  font-weight: 700;
  color: #8a6b33;
}

.guest-tasting-banner__action {
  font-size: 22rpx;
  font-weight: 700;
  color: #b08d4f;
  flex-shrink: 0;
}

/* 已建档狗狗面板 */
.dog-panel-inner {
  padding: 20rpx;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
}

.dog-chips-scroll {
  width: 100%;
  white-space: nowrap;
}

.dog-chips-row {
  display: inline-flex;
  align-items: center;
  gap: 14rpx;
  padding-bottom: 4rpx;
}

.dog-chip {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  padding: 10rpx 18rpx;
  border-radius: 16rpx;
  border: 2rpx solid #eef1e2;
  background: #fbfcf7;
}

.dog-chip--active {
  border-color: #1e3a2f;
  background: #eef2e4;
}

.dog-chip__avatar {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
}

.dog-chip__avatar-fallback {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #d8e3cd;
  display: flex;
  align-items: center;
  justify-content: center;
}

.dog-chip__avatar-char {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.dog-chip__name {
  font-size: 24rpx;
  font-weight: 800;
  color: #26261f;
}

.dog-chip-add {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 10rpx 18rpx;
  border-radius: 16rpx;
  border: 1rpx dashed #b08d4f;
  background: #fdfbf4;
}

.dog-chip-add__plus {
  font-size: 26rpx;
  font-weight: 700;
  color: #8a6b33;
  line-height: 1;
}

.dog-chip-add__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #8a6b33;
}

.dog-metrics-area {
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #e5e8d4;
}

.dog-summary-line {
  display: block;
  font-size: 22rpx;
  color: #6b6653;
  font-weight: 500;
  margin-bottom: 14rpx;
}

.dog-intake-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14rpx;
}

.dog-intake-card {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #fbfcf7;
  border: 1rpx solid #dfe5cf;
}

.dog-intake-card__label {
  font-size: 22rpx;
  color: #8b8574;
}

.dog-intake-card__value {
  font-size: 32rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.dog-calc-retry-bar {
  margin-top: 12rpx;
  padding: 10rpx 16rpx;
  border-radius: 12rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
  text-align: center;
}

.dog-calc-retry-text {
  font-size: 22rpx;
  color: #9c4531;
  font-weight: 600;
}

.feeding-note-toggle {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid #e5e8d4;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.feeding-note-toggle-text {
  font-size: 22rpx;
  color: #6b6653;
}

.feeding-note-toggle-action {
  font-size: 22rpx;
  font-weight: 600;
  color: #b08d4f;
}

.feeding-adjustment-note {
  margin-top: 12rpx;
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: #ffffff;
  border: 1rpx solid #e5e8d4;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.feeding-adjustment-line {
  font-size: 22rpx;
  color: #26261f;
  line-height: 1.55;
}

.feeding-adjustment-line--tip {
  color: #6b6653;
}

.life-stage-history-note {
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: #eef2e4;
}

.life-stage-history-text {
  font-size: 21rpx;
  color: #55695b;
}

/* 过敏原提醒（统一柔和圆角细框风格） */
.soft-allergy-alert {
  margin-top: 18rpx;
  padding: 20rpx 22rpx;
  border-radius: 22rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.soft-allergy-alert__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.soft-allergy-alert__head-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.soft-alert-badge {
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: #b4553f;
  color: #fbfcf7;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
}

.soft-allergy-alert__title {
  font-size: 24rpx;
  font-weight: 700;
  color: #9c4531;
}

.soft-allergy-alert__severity {
  font-size: 20rpx;
  color: #9c4531;
  font-weight: 600;
}

.soft-allergy-alert__body {
  padding-left: 42rpx;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
}

.soft-allergy-alert__foot {
  padding-left: 42rpx;
  display: flex;
  justify-content: flex-start;
  margin-top: 4rpx;
}

.soft-alert-outline-btn {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #d9a99a;
}

.soft-alert-outline-btn__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #9c4531;
}

/* 3. 选择备餐规格板块 */
.title-text {
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
}

.cycle-section-head {
  margin-bottom: 20rpx;
}

.cycle-cards-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14rpx;
}

.cycle-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 26rpx 10rpx 20rpx;
  border-radius: 22rpx;
  border: 3rpx solid #e5e8d4;
  background: #fbfcf7;
  text-align: center;
  box-sizing: border-box;
}

.cycle-card--active {
  border-color: #1e3a2f;
  background: #eef2e4;
  box-shadow: 0 6rpx 18rpx rgba(30, 58, 47, 0.12);
}

.cycle-card--unavail {
  border-color: #e8eadb;
  background: #f6f7f1;
  opacity: 0.68;
}

.cycle-discount-badge {
  position: absolute;
  top: -14rpx;
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 18rpx;
  font-weight: 700;
  background: #fdf3f0;
  color: #b4553f;
  border: 1rpx solid rgba(180, 85, 63, 0.35);
}

.cycle-discount-badge--active {
  background: #b4553f;
  color: #ffffff;
  border-color: #b4553f;
}

.cycle-card__days {
  font-size: 28rpx;
  font-weight: 800;
  color: #26261f;
}

.cycle-card__days--active {
  color: #1e3a2f;
}

.cycle-card__spec {
  margin-top: 8rpx;
  font-size: 22rpx;
  font-weight: 700;
  color: #26261f;
}

.cycle-card__bags {
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #6b6653;
}

.cycle-card__price-area {
  width: 100%;
  margin-top: 16rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid #dde3cd;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.cycle-card__total {
  font-size: 26rpx;
  font-weight: 800;
  color: #b4553f;
  line-height: 1.1;
}

.cycle-card__perbag {
  font-size: 20rpx;
  color: #6b6653;
}

.cycle-card__unavail {
  font-size: 20rpx;
  font-weight: 600;
  color: #b4553f;
}

/* 自定义分装三态 */
.custom-spec-box {
  margin-top: 20rpx;
  border-radius: 22rpx;
  border: 1rpx solid #e5e8d4;
  background: #fbfcf7;
  padding: 18rpx 22rpx;
  transition: all 0.2s ease;
}

.custom-spec-box--editing {
  border: 3rpx dashed #b08d4f;
  background: #fdfaf2;
  padding: 20rpx;
}

.custom-spec-box--confirmed {
  border: 3rpx solid #1e3a2f;
  background: #eef2e4;
  padding: 20rpx 22rpx;
  box-shadow: 0 6rpx 18rpx rgba(30, 58, 47, 0.1);
}

.custom-spec-box--settle {
  animation: confirmPop 0.48s cubic-bezier(0.22, 1, 0.36, 1);
}

@keyframes confirmPop {
  0% {
    transform: scale(0.975);
  }
  50% {
    transform: scale(1.012);
  }
  100% {
    transform: scale(1);
  }
}

.custom-idle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.custom-idle-summary {
  flex: 1;
  min-width: 0;
  font-size: 23rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.4;
}

.custom-idle-trigger {
  flex-shrink: 0;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  border: 1rpx solid #d4dcc0;
  background: #f7f9f2;
}

.custom-idle-trigger__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.custom-confirmed-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.custom-confirmed-left {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.custom-confirmed-title-line {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.custom-confirmed-check {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 18rpx;
  font-weight: 700;
  line-height: 30rpx;
  text-align: center;
}

.custom-confirmed-title {
  font-size: 24rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.custom-confirmed-tag {
  font-size: 19rpx;
  font-weight: 700;
  color: #1e3a2f;
  background: rgba(30, 58, 47, 0.1);
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
}

.custom-confirmed-summary {
  padding-left: 40rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #26261f;
}

.custom-confirmed-edit-btn {
  flex-shrink: 0;
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 58, 47, 0.25);
}

.custom-confirmed-edit-btn__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.custom-editor-panel {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.custom-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.custom-editor-head__left {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.custom-editor-head__dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background: #b08d4f;
}

.custom-editor-head__title {
  font-size: 24rpx;
  font-weight: 800;
  color: #8a6b33;
}

.custom-editor-cancel {
  font-size: 22rpx;
  color: #8b8574;
}

.custom-editor-rows {
  padding-top: 12rpx;
  border-top: 1rpx solid #e8dec5;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.custom-editor-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.custom-editor-input-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 0 16rpx;
  height: 68rpx;
  border-radius: 14rpx;
  background: #fbfcf7;
  border: 1rpx solid #dfd5bc;
}

.custom-editor-input {
  flex: 1;
  min-width: 0;
  height: 68rpx;
  text-align: center;
  font-size: 26rpx;
  font-weight: 800;
  color: #26261f;
}

.custom-editor-unit {
  font-size: 22rpx;
  color: #6b6653;
  flex-shrink: 0;
}

.custom-editor-times {
  font-size: 24rpx;
  font-weight: 700;
  color: #8b8574;
}

.custom-editor-del-btn {
  height: 68rpx;
  padding: 0 18rpx;
  border-radius: 14rpx;
  border: 1rpx solid #d9a99a;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.custom-editor-del-btn__text {
  font-size: 22rpx;
  color: #9c4531;
}

.custom-editor-error {
  font-size: 22rpx;
  color: #b4553f;
  font-weight: 600;
}

.custom-editor-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14rpx;
}

.custom-editor-add-btn {
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 14rpx;
  border: 1rpx dashed rgba(138, 107, 51, 0.6);
  background: #fbfcf7;
  color: #8a6b33;
  font-size: 22rpx;
  font-weight: 600;
}

.custom-editor-confirm-btn {
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 14rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 23rpx;
  font-weight: 700;
}

.guest-spec-summary-line {
  margin-top: 18rpx;
}

.guest-spec-summary-text {
  font-size: 23rpx;
  font-weight: 700;
  color: #26261f;
}

/* 未满1000g 与超小型犬补足 */
.min-order-recovery-card {
  margin-top: 18rpx;
  padding: 20rpx 22rpx;
  border-radius: 22rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.min-order-recovery-text {
  font-size: 22rpx;
  color: #9c4531;
  line-height: 1.55;
}

.min-order-recovery-strong {
  font-weight: 800;
}

.min-order-recovery-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.min-order-primary-btn {
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
}

.min-order-primary-btn__text {
  font-size: 22rpx;
  font-weight: 700;
  color: #f3eddd;
}

.min-order-ghost-btn {
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #d9c89f;
}

.min-order-ghost-btn__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #8a6b33;
}

.boost-applied-bar {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #eef2e4;
  border: 1rpx solid #d4dcc0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.boost-applied-text {
  font-size: 22rpx;
  color: #1e3a2f;
  flex: 1;
}

.boost-undo-link {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
  text-decoration: underline;
  flex-shrink: 0;
}

/* 时效与生制食品提醒一体卡 */
.eta-raw-card {
  margin-top: 20rpx;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  overflow: hidden;
}

.eta-raw-card__top {
  padding: 18rpx 22rpx;
}

.eta-raw-card__eta {
  font-size: 22rpx;
  color: #1e3a2f;
  line-height: 1.45;
}

.eta-raw-card__eta-bold {
  font-weight: 700;
}

.eta-raw-card__bottom {
  padding: 18rpx 22rpx;
  border-top: 1rpx solid #e2e7d3;
  background: #faf6eb;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.eta-raw-card__badge {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  background: #b08d4f;
  color: #fbfcf7;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 30rpx;
  text-align: center;
  flex-shrink: 0;
}

.eta-raw-card__notice {
  font-size: 22rpx;
  font-weight: 600;
  color: #7a5c28;
}

/* 4. 原料明细板块 */
.ingredient-list-title {
  margin-bottom: 18rpx;
}

.sourcing-standard-card {
  padding: 22rpx;
  border-radius: 22rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  margin-bottom: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.sourcing-standard-head {
  display: flex;
}

.sourcing-standard-badge {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background: #b08d4f;
  color: #fdf8ee;
  font-size: 20rpx;
  font-weight: 700;
}

.sourcing-compare-list {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.sourcing-compare-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
}

.sourcing-compare-label {
  font-size: 22rpx;
  font-weight: 700;
  color: #26261f;
  flex-shrink: 0;
}

.sourcing-compare-val {
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.5;
}

.sourcing-standard-commit {
  padding-top: 10rpx;
  border-top: 1rpx solid rgba(176, 141, 79, 0.22);
}

.sourcing-standard-commit-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.ingredient-unmet-card {
  padding: 22rpx;
  border-radius: 20rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.ingredient-unmet-title {
  font-size: 24rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.ingredient-unmet-copy {
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
}

.ingredient-row-compact {
  padding: 16rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.ingredient-row-compact:last-child {
  border-bottom: none;
}

.ingredient-row-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.ingredient-name-cell {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.ingredient-type-tag {
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.ingredient-type-tag.food {
  background: #eef2e4;
  color: #26261f;
}

.ingredient-type-tag.supplement {
  background: #fdf8ee;
  color: #b08d4f;
}

.ingredient-name {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
  white-space: normal;
  word-break: break-word;
}

.ingredient-amount {
  font-size: 24rpx;
  font-weight: 800;
  color: #26261f;
  flex-shrink: 0;
}

.ingredient-toggle {
  padding-top: 18rpx;
  border-top: 1rpx solid #eef1e2;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.ingredient-toggle-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.ingredient-toggle-arrow {
  font-size: 18rpx;
  color: #1e3a2f;
}

/* 5. 交付与保障板块 */
.section-title {
  margin-bottom: 18rpx;
}

.delivery-step-card {
  padding: 20rpx;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  margin-bottom: 16rpx;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.delivery-step-image-wrap {
  position: relative;
  border-radius: 16rpx;
  overflow: hidden;
}

.delivery-step-image {
  width: 100%;
  height: 346rpx;
  border-radius: 16rpx;
  background-color: #e9ece0;
  display: block;
}

.delivery-example-tag {
  position: absolute;
  top: 14rpx;
  left: 14rpx;
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background: rgba(38, 38, 31, 0.78);
  color: #ffffff;
  font-size: 19rpx;
  font-weight: 600;
}

.delivery-step-body {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.delivery-step-title-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.delivery-step-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.delivery-step-sub {
  font-size: 20rpx;
  color: #8b8574;
}

.delivery-step-desc {
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.55;
}

.guarantee-highlight {
  padding: 22rpx;
  border-radius: 22rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.4);
}

.guarantee-highlight-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.guarantee-highlight-badge {
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: #b08d4f;
  color: #fdf8ee;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
}

.guarantee-highlight-title {
  font-size: 26rpx;
  font-weight: 800;
  color: #8a6b33;
}

.guarantee-highlight-sub {
  display: block;
  padding-left: 44rpx;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}

/* 6. 保存与烹饪指南 */
.guide-block {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.guide-block--cooking {
  margin-top: 22rpx;
  padding-top: 22rpx;
  border-top: 1rpx solid #eef1e2;
}

.guide-sub-title {
  font-size: 24rpx;
  font-weight: 700;
  color: #6b6653;
}

.storage-split-card {
  display: flex;
  align-items: stretch;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  padding: 20rpx 0;
}

.storage-split-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}

.storage-split-divider {
  width: 1rpx;
  background: #dde3cd;
}

.storage-split-label {
  font-size: 22rpx;
  color: #6b6653;
}

.storage-split-val {
  font-size: 30rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.cooking-list-card {
  padding: 20rpx 22rpx;
  border-radius: 22rpx;
  background: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.cooking-list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.cooking-list-divider {
  height: 1rpx;
  background: #e5e8d4;
}

.cooking-list-label {
  font-size: 23rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.cooking-list-label--good {
  color: #1e3a2f;
}

.cooking-list-label--avoid {
  color: #b4553f;
}

.cooking-list-items {
  font-size: 23rpx;
}

.cooking-list-items--good {
  font-weight: 600;
  color: #26261f;
}

.cooking-list-items--avoid {
  color: #6b6653;
}

.cooking-footer-note {
  font-size: 21rpx;
  color: #8b8574;
  padding: 0 4rpx;
}

/* 7. 底部固定操作栏（单行：左侧客服+轻盈无框加购图标；中间靠右价格规格紧贴主按钮；右侧紧凑 176rpx 立即预定） */
.cart-action-banner {
  position: fixed;
  left: 24rpx;
  right: 24rpx;
  bottom: calc(134rpx + constant(safe-area-inset-bottom));
  bottom: calc(134rpx + env(safe-area-inset-bottom));
  z-index: 45;
  background: rgba(24, 42, 34, 0.94);
  border-radius: 999rpx;
  padding: 16rpx 18rpx 16rpx 28rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  box-shadow: 0 12rpx 28rpx rgba(22, 51, 40, 0.24);
}

.cart-action-banner__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #fbfcf7;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cart-action-banner__cta {
  flex-shrink: 0;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #f3eddd;
}

.cart-action-banner__cta-text {
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
  white-space: nowrap;
}

.bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  background: #fbfcf7;
  border-top: 1rpx solid #e5e8d4;
  box-shadow: 0 -8rpx 28rpx rgba(30, 46, 36, 0.08);
  padding: 18rpx 24rpx calc(18rpx + constant(safe-area-inset-bottom));
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  box-sizing: border-box;
}

.bottom-left-actions {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
}

.customer-service-bottom-action {
  flex: 0 0 auto;
}

.bottom-add-cart-icon {
  width: 76rpx;
  height: 84rpx;
  flex: 0 0 76rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: 16rpx;
  padding: 0 0 16rpx;
  box-sizing: border-box;
  margin: 0;
}

.bottom-add-cart-icon:active {
  background: rgba(30, 58, 47, 0.06);
}

.bottom-add-cart-icon__img {
  width: 44rpx;
  height: 44rpx;
  display: block;
}

.bottom-price {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  margin-left: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
  gap: 4rpx;
}

.bottom-price-top {
  max-width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 8rpx;
}

.bottom-total {
  font-size: 36rpx;
  font-weight: 800;
  color: #b4553f;
  line-height: 1.1;
  white-space: nowrap;
}

.bottom-estimate-prefix {
  font-size: 22rpx;
  font-weight: 600;
  color: #8b8574;
  margin-right: 4rpx;
}

.bottom-price-subline {
  max-width: 100%;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6rpx;
  line-height: 1.3;
  overflow: hidden;
}

.bottom-spec-brief {
  font-size: 21rpx;
  font-weight: 600;
  color: #3f4738;
  white-space: nowrap;
  flex-shrink: 0;
}

.bottom-subline-sep {
  font-size: 20rpx;
  color: #a6a08c;
  flex-shrink: 0;
}

.bottom-price-per-package {
  min-width: 0;
  font-size: 21rpx;
  color: #6b6653;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.btn-buy-now {
  width: 176rpx;
  height: 80rpx;
  padding: 0 12rpx;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 40rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 26rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  box-shadow: 0 6rpx 18rpx rgba(30, 58, 47, 0.22);
}

.btn-buy-now--disabled {
  background: #eef2e4;
  color: #968f6d;
  box-shadow: none;
}
</style>
