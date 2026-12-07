<template>
  <view class="recipe-order-page">
    <!-- 页面级加载失败：给出可重试的失败态，避免误显示为"未建档" -->
    <view v-if="pageLoadError" class="page-load-error">
      <text class="page-load-error-title">页面加载失败</text>
      <text class="page-load-error-copy">{{ pageLoadError }}</text>
      <button class="page-load-error-btn button-reset" @tap="retryPageLoad">重新加载</button>
    </view>

    <block v-else>
    <view class="recipe-info-section">
      <view class="recipe-info-body">
        <view class="recipe-compact-head">
          <image
            v-if="recipe.coverImageUrl"
            :src="normalizeImageUrl(recipe.coverImageUrl)"
            class="recipe-cover-image"
            mode="aspectFill"
          />
          <view v-else class="recipe-cover-placeholder">
            <text class="hero-placeholder-text">鲜食</text>
          </view>

          <view class="recipe-compact-meta">
            <text class="recipe-info-title">{{ recipe.name || '鲜食' }}</text>

            <!-- 一句话卖点：价值主张要和价格出现在同一个决策页上 -->
            <view v-if="recipe.sellingPoint" class="recipe-selling-point">
              <text class="recipe-selling-point-text">{{ recipe.sellingPoint }}</text>
            </view>

            <!-- 营养标准背书（紧凑胶囊版，点击可展开说明） -->
            <view
              v-if="recipeNutritionStandardLabel"
              class="standard-card"
              @tap="toggleStandardExplain"
            >
              <view class="standard-main">
                <text class="standard-badge">✓</text>
                <view class="standard-copy">
                  <text class="standard-title">符合 {{ recipeNutritionStandardLabel }} 犬营养标准</text>
                </view>
              </view>
              <text class="standard-toggle">{{ standardExplainVisible ? '收起' : '说明' }}</text>
            </view>
          </view>
        </view>
        <view
          v-if="standardExplainVisible && nutritionStandardExplain"
          class="standard-explain"
        >
          <text class="standard-explain-text">{{ nutritionStandardExplain }}</text>
        </view>
        <view class="fresh-food-notice-card">
          <text class="fresh-food-notice-title">生鲜急冻成品 · 已配齐全部补剂</text>
          <text class="fresh-food-notice-copy">
            食材与配方所需补剂已由厨房按份配齐并真空急冻发货，无需另购补剂；收到后必须蒸 / 炖 / 低温慢煮熟透后再喂食。已含顺丰冷链配送（不另收运费）。
          </text>
        </view>
      </view>
    </view>

    <view class="section dog-feeding-section">
      <view class="dog-feeding-content">
        <!-- 选狗 + 六项读数：三页共用一个组件（2026-11-07） -->
        <DogContextPanel
          :dogs="dogs"
          :selected-id="selectedDogId"
          :state="dogPanelState"
          :daily-intake-g="displayDailyIntakeG"
          :per-meal-g="perMealG"
          :facts-footer="true"
          :show-add-chip="true"
          :calc-failed="dogCalcFailed"
          @select="selectDog"
          @create-dog="goToCreateDog"
          @retry="retryDogsLoad"
          @retry-calc="retryDogCalc"
        >
          <!--
            饭量说明放六项读数正下方（2026-11-07）：顾客是看到「每日饭量 / 每餐约」
            这两个数字才冒出「怎么算的」这个疑问的，答案要贴着这两格。
            原位置夹在狗狗面板和生命阶段卡中间的缝里，看起来像漏在那的一行。
          -->
          <template #facts-footer>
            <view class="feeding-note-toggle" @tap="toggleFeedingNote">
              <text class="feeding-note-toggle-text">每日饭量是怎么算的？</text>
              <text class="feeding-note-toggle-action">{{ feedingNoteExpanded ? '收起' : '展开' }}</text>
            </view>
            <view v-if="feedingNoteExpanded" class="feeding-adjustment-note">
              <text class="feeding-adjustment-line">① 按它的体重、年龄和每天的活动量，算出它一天大概需要多少热量；</text>
              <text class="feeding-adjustment-line">② 再根据它是偏胖还是偏瘦、每天吃多少零食，做相应增减；</text>
              <text class="feeding-adjustment-line">③ 用这个热量除以食谱每 100g 含的热量，就是每天的克数。</text>
              <text class="feeding-adjustment-line feeding-adjustment-line--tip">这是首次喂食的保守估算。建议观察 2-4 周，按体重和便便情况增减 5%-10%。</text>
            </view>
          </template>
        </DogContextPanel>

        <!-- 生命阶段与饭量说明只在“有档案”时出现；空档案/失败由组件自己提示 -->
        <block v-if="dogPanelState === 'ready'">
          <!--
            生命阶段版本条（2026-11-02）：
            版本跟着狗走；只有幼犬/繁殖期选错才在下单前确认一次并留痕。
          -->
          <LifeStageVersionBar
            :state="lifeStageState"
            :dog-name="selectedDog?.name"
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

          <view v-if="lifeStageHistoryNote" class="life-stage-history-note">
            <text class="life-stage-history-text">{{ lifeStageHistoryNote }}</text>
          </view>

          <view
            v-if="orderAllergyMatch.hasMatch"
            class="allergy-alert-card"
            :class="{ 'allergy-alert-card--confirmed': orderAllergyMatch.severity === 'confirmed' }"
          >
            <text class="allergy-alert-title">过敏原提醒</text>
            <text class="allergy-alert-copy">{{ orderAllergyAlertText }}</text>
          </view>

          <LifeStageVersionSheet
            :visible="versionSheetVisible"
            :versions="lifeStageVersionOptions"
            :current-stage="selectedLifeStage"
            :matched-stage="selectedDogRecipeLifeStage"
            @close="versionSheetVisible = false"
            @select="switchLifeStageVersion"
          />
        </block>
      </view>
    </view>

    <view class="section package-plan-section" v-if="selectedDog">
      <view class="section-title">
        <text class="title-text">快速选择备餐天数</text>
      </view>

      <QuickCyclePackagePlan
        ref="packagePlanSection"
        :cycle-days="selectedCycleDays"
        :package-plan="packagePlan"
        :is-custom="isCustomPackagePlan"
        :editor-open="showPackageEditor"
        :summary-text="packagePlanInlineSummaryText"
        :warnings="packagePlanWarnings"
        @select-cycle="selectCycle"
        @toggle-custom="togglePackageEditor"
        @add-row="addPackagePlanRow"
        @update-row="updatePackagePlanRow"
        @remove-row="removePackagePlanRow"
      />

      <view v-if="autoAdjustedCycleNotice" class="auto-cycle-hint">
        <text class="auto-cycle-hint-text">{{ autoAdjustedCycleNotice }}</text>
      </view>

      <view
        v-if="!minimumOrderMet && displayDailyIntakeG > 0"
        class="min-weight-recovery"
      >
        <button
          v-if="shortestMinimumCycleDays && shortestMinimumCycleDays !== selectedCycleDays"
          class="min-weight-btn min-weight-btn--primary"
          @tap="switchToShortestMinimumCycle"
        >
          一键切到 {{ shortestMinimumCycleDays }} 天
        </button>
        <button
          v-if="!isCustomPackagePlan"
          class="min-weight-btn min-weight-btn--ghost"
          @tap="openCustomForMinimumWeight"
        >
          自己定分装凑满 1000g
        </button>
      </view>
    </view>

    <view class="section ingredient-source-section" v-if="selectedDog">
      <view v-if="totalIngredientCount === 0" class="ingredient-empty-state">
        <text class="ingredient-empty-text">原料清单生成中，请稍后查看</text>
      </view>

      <view v-if="totalIngredientCount > 0" class="ingredients-content">
        <view class="ingredient-list-title">
          <text class="ingredient-list-title-text">原料明细</text>
        </view>

        <!-- 采购与公开：讲清优先顺序和断货后的兜底，但不承诺单品级的渠道/品牌/规格 -->
        <view class="sourcing-standard-card">
          <view class="sourcing-standard-head">
            <text class="sourcing-standard-badge">采购与公开</text>
          </view>
          <text class="sourcing-standard-line">
            食材优先从山姆、盒马、沃尔玛、永辉等商超渠道采购，若遇无货或断货，再选择农贸市场、团购网站等渠道。
          </text>
          <text class="sourcing-standard-line">
            营养补充剂优先从iHerb采购，若遇无货或断货，再选择亚马逊国际、天猫/京东国际等渠道。
          </text>
          <text class="sourcing-standard-line sourcing-standard-line--commit">
            采购完成后，实际采购的原料将展示在订单详情中。
          </text>
        </view>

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
            <text class="ingredient-amount">
              {{ ingredient.amountText }}
            </text>
          </view>
        </view>

        <!-- 默认只展示用量最大的 5 项，其余按需展开 -->
        <view
          v-if="hiddenIngredientCount > 0"
          class="ingredient-toggle"
          @tap="toggleAllIngredients"
        >
          <text class="ingredient-toggle-text">
            {{ showAllIngredients ? '收起' : `展开其余 ${hiddenIngredientCount} 项原料` }}
          </text>
          <text :class="['ingredient-toggle-arrow', { open: showAllIngredients }]">▼</text>
        </view>
      </view>
    </view>

    <!-- 交付与保障：食物类目最大的下单阻力是"敢不敢买"，
         这一块集中回答"多久能到"和"出问题怎么办" -->
    <view class="section after-sale-section">
      <view class="section-title">
        <text class="title-text">交付与保障</text>
      </view>

      <!--
        按「制作 → 配送 → 售后」的时间顺序讲，读起来是一条完整的旅程：
        我们会怎么做 → 怎么送到你手上 → 万一出问题怎么办。
      -->

      <!-- ① 预约制作 -->
      <view class="delivery-step-card">
        <image
          class="delivery-step-image"
          :src="DELIVERY_IMAGE_MAKING"
          mode="aspectFill"
        />
        <view class="delivery-step-body">
          <text class="delivery-step-title">预约制作</text>
          <text class="delivery-step-desc">
            预约制作日期 → 当天采购、当天制作 → 急冻 24 小时
          </text>
        </view>
      </view>

      <!-- ② 冷链履约 -->
      <view class="delivery-step-card">
        <image
          class="delivery-step-image"
          :src="DELIVERY_IMAGE_COLD_CHAIN"
          mode="aspectFill"
        />
        <view class="delivery-step-body">
          <text class="delivery-step-title">冷链履约</text>
          <text class="delivery-step-desc">
            顺丰生鲜 1–2 日达 → 泡沫箱 + 隔热袋 + 冰袋包装
          </text>
        </view>
      </view>

      <!-- ③ 售后保障 -->
      <!--
        2026-09-21 精简：承诺提到第一行、条件压到第二行。
        用户此刻还没下单，他关心的是"赔什么"，不是"去哪儿申请"；
        「订单详情 → 售后服务」是下单之后才有意义的路径，过早出现只会占地方。
      -->
      <view class="guarantee-highlight">
        <view class="guarantee-highlight-head">
          <text class="guarantee-highlight-badge">✓</text>
          <text class="guarantee-highlight-title">破损、变质等品质问题</text>
        </view>
        <text class="guarantee-highlight-line guarantee-highlight-line--strong">
          全额退款 · 不用寄回 · 或免费重做
        </text>
        <text class="guarantee-highlight-line">
          收货后 7 天内在订单详情申请即可
        </text>
      </view>
    </view>

    <view class="section product-explanation-section">
      <view class="explanation-card-list">
        <view
          v-for="card in productExplanationCards"
          :key="card.title"
          class="product-explanation-card"
          :class="{
            'product-explanation-storage-card': card.mediaKind === 'storage',
            'product-explanation-cooking-card': card.mediaKind === 'cooking',
            'product-explanation-plain-card': card.mediaKind === 'plain',
          }"
        >
          <template v-if="card.mediaKind === 'storage'">
            <view class="product-explanation-title-row">
              <view class="product-explanation-title-accent"></view>
              <text class="product-explanation-title">{{ card.title }}</text>
            </view>
            <text
              v-for="point in card.points"
              :key="point"
              class="product-explanation-storage-note"
            >
              {{ point }}
            </text>
            <view class="product-explanation-storage-grid">
              <view
                v-for="item in card.storageItems"
                :key="item.title"
                class="product-explanation-storage-item"
              >
                <text class="product-explanation-storage-temp">{{ item.temperature }}</text>
                <text class="product-explanation-storage-title">{{ item.title }}</text>
                <text class="product-explanation-storage-copy">{{ item.copy }}</text>
              </view>
            </view>

            <!-- 最佳食用期：时间信息单独一行，不再和温度挤在同一个格子里 -->
            <view v-if="card.shelfLife" class="product-explanation-shelf-life">
              <text class="product-explanation-shelf-life-title">{{ card.shelfLife.title }}</text>
              <text class="product-explanation-shelf-life-copy">{{ card.shelfLife.copy }}</text>
            </view>
          </template>

          <template v-else-if="card.mediaKind === 'cooking'">
            <view class="product-explanation-title-row">
              <view class="product-explanation-title-accent"></view>
              <text class="product-explanation-title">{{ card.title }}</text>
            </view>
            <text
              v-for="point in card.points"
              :key="point"
              class="product-explanation-storage-note"
            >
              {{ point }}
            </text>
            <view class="product-explanation-cooking-list">
              <view
                v-for="method in card.cookingMethods"
                :key="method.title"
                class="product-explanation-cooking-item"
                :class="method.tone"
              >
                <view class="product-explanation-cooking-label">
                  {{ method.label }}
                </view>
                <view class="product-explanation-cooking-copy">
                  <text class="product-explanation-cooking-title">{{ method.title }}</text>
                  <view class="product-explanation-cooking-tags">
                    <text
                      v-for="tag in method.tags"
                      :key="tag"
                      class="product-explanation-cooking-tag"
                    >
                      {{ tag }}
                    </text>
                  </view>
                </view>
              </view>
            </view>

            <!-- 免责说明：从「建议」正文里挪出来，放卡片底部一行小字 -->
            <text v-if="card.cookingNote" class="product-explanation-cooking-note">
              {{ card.cookingNote }}
            </text>
          </template>

          <template v-else-if="card.mediaKind === 'plain'">
            <view class="product-explanation-copy">
              <text class="product-explanation-title">{{ card.title }}</text>
              <text
                v-for="point in card.points"
                :key="point"
                class="product-explanation-point"
              >
                {{ point }}
              </text>
            </view>
          </template>

          <template v-else>
            <view class="product-explanation-media" :class="card.mediaKind">
            <view
              v-if="card.packageImageUrl || card.shippingLogoUrl"
              class="product-explanation-media-stack"
            >
              <image
                v-if="card.packageImageUrl"
                :src="normalizeImageUrl(card.packageImageUrl)"
                class="product-explanation-package-image"
                mode="aspectFill"
                @error="handleProductExplanationPackageImageError"
              />
              <view v-if="card.shippingLogoUrl" class="product-explanation-shipping-company">
                <image
                  :src="normalizeImageUrl(card.shippingLogoUrl)"
                  class="product-explanation-shipping-logo"
                  mode="aspectFit"
                  @error="handleProductExplanationShippingLogoError"
                />
                <text class="product-explanation-shipping-text">冷链配送</text>
              </view>
            </view>
            <text v-else class="product-explanation-media-label">{{ card.mediaLabel }}</text>
            </view>
            <view class="product-explanation-copy">
              <text class="product-explanation-title">{{ card.title }}</text>
              <text
                v-for="point in card.points"
                :key="point"
                class="product-explanation-point"
              >
                {{ point }}
              </text>
            </view>
          </template>
        </view>
      </view>
    </view>

    <view class="bottom-bar">
      <CustomerServiceInlineButton
        class="customer-service-bottom-action"
        source-type="PRODUCT"
        :product-id="recipeId"
        :product-name="recipe.name"
        :image-url="normalizeImageUrl(recipe.coverImageUrl || '')"
        title="下单配置咨询"
      />
      <view class="bottom-price">
        <text class="bottom-total">{{ bottomPriceTitle }}</text>
        <view class="bottom-estimate">
          <text class="bottom-price-per-package">{{ bottomPricePerPackageText }}</text>
          <text class="bottom-shipping-note">已含顺丰冷链配送</text>
        </view>
      </view>
      <button
        class="btn-buy-now"
        :disabled="!canBuyNow"
        @tap="buyNow"
      >
        去结算
      </button>
    </view>
    </block>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { getNutritionStandardExplain, getNutritionStandardLabel } from '../../utils/label-mapping'
import { normalizeImageUrl } from '../../utils/config'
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
  ORDER_CYCLE_OPTIONS,
  buildDefaultPackagePlan,
  estimateFeedDays,
  findShortestMinimumCycleDays,
  isMinimumOrderMet,
  pickRecommendedCycleDays,
  type PackagePlanItem,
} from '../../utils/order-package-plan'
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue'
import QuickCyclePackagePlan from '@/components/package-plan/QuickCyclePackagePlan.vue'
import DogContextPanel from '@/components/dog/DogContextPanel.vue'
import { trackFunnelEvent } from '../../utils/funnel'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { dogApi } from '../../api/dogs'
import {
  buildAllergyAlertMessage,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match'
import {
  parsePackagePlanQuery,
  resolveRepurchasePackagePlan,
} from '../../utils/repurchase-config'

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

interface Recipe {
  id: string
  name: string
  /** 一句话卖点（AI 生成 + 人工确认的合规文案） */
  sellingPoint?: string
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
  items?: Array<{ name?: string; ingredientName?: string }>
}

interface RecipeLifeStageVersion {
  recipeId?: string
  lifeStage: string
  label?: string
  isSelected?: boolean
  selected?: boolean
}


interface CalcResult {
  rer?: number
  totalDer?: number
  finalFoodKcal?: number
  treatDeduction?: number
  isTreatCapped?: boolean
  dailyIntakeG?: number
  calcDetails?: {
    weightKg: number
    ageMonths: number
    sizeClass: string
    lifeStage: string
    stageFactor: number
    bcsMultiplier: number
    isNeutered: boolean
    activityLevel: string
    treatMode: string
    treatLevel?: string
    treatPercentage?: number
  }
}

interface PricePreview {
  amountProduct: number
  amountShipping: number
  amountTotal: number
  pricingBreakdown?: {
    costIngredients: number
    costPackaging: number
    costLabor: number
    costOverhead: number
    totalProductCost: number
    productPrice: number
    weightPackagingG?: number
    ingredientDetails?: IngredientCostItem[]
    packagingDetails?: PackagingCostDetail
    laborDetails?: LaborCostDetail
    overheadDetails?: OverheadCostDetail
  }
}

interface ProductExplanationCard {
  title: string
  mediaKind: 'plain' | 'image' | 'video' | 'storage' | 'cooking'
  mediaLabel?: string
  packageImageUrl?: string
  shippingLogoUrl?: string
  storageItems?: Array<{
    temperature: string
    title: string
    copy: string
  }>
  /**
   * 最佳食用期。
   * 2026-09-21：从 storageItems 里拆出来单独成行 —— 它是「时间」，与上面两张
   * 卡片的「温度」不是同一类信息，混在同一视觉位置会被误读成存储条件。
   */
  shelfLife?: {
    title: string
    copy: string
  }
  cookingMethods?: Array<{
    label: string
    title: string
    tags: string[]
    tone: 'recommend' | 'avoid'
  }>
  /** 免责说明：放在烹饪卡片底部一行小字，不再混进「建议」的正文里 */
  cookingNote?: string
  points: string[]
}

interface IngredientCostItem {
  name: string
  type: string
  amount: number
  unit: string
  displayUnit?: string
  unitCost: number
  cost: number
  calculation: string
  netAmount?: number  // 净需求（不含生产损耗和出肉率）
}

interface IngredientDisplayRow {
  key: string
  typeLabel: string
  typeClass: string
  nameText: string
  amountText: string
  /** 原料类型，用于排序时把食材与补剂分开（两者单位不同，不混排） */
  rawType: string
  /** 排序用的数值：食材是克重，补剂是粒/片/平勺数量 */
  sortAmount: number
}

interface PackagingPerPackConsumables {
  vacuumBagName: string
  vacuumBagSpec: string  // 真空袋规格
  labelName: string
  labelSpec: string      // 标签规格
  vacuumBagCost: number
  labelCost: number
  totalCost: number
  weightPerPack: number  // 每袋包装重量
  calculation: string
  vacuumBagsCount: number  // 真空袋总数量
  labelsCount: number      // 标签总数量
}

interface PackagingShippingContainers {
  boxName: string
  boxSpec: string         // 泡沫箱规格
  thermalBagName: string
  thermalBagSpec: string  // 保温袋规格
  icePacks: number
  boxCost: number
  thermalBagCost: number
  icePackCost: number
  labelCost: number
  totalCost: number
  weight: number          // 该包装重量
  calculation: string
  boxesCount: number       // 泡沫箱数量
  thermalBagsCount: number // 保温袋数量
}

interface PackagingCostDetail {
  perPackConsumables: PackagingPerPackConsumables
  shippingContainers: PackagingShippingContainers[]
}

interface LaborCostDetail {
  standardBatchOutputKg: number
  standardLaborCostPerKg: number
  rawInputWeightKg: number
  totalCost: number
  calculation: string
}

interface OverheadCostDetail {
  overheadCostPerKg: number
  rawInputWeightKg: number
  totalCost: number
  calculation: string
}

// 烹饪方式枚举
type CookingMethod = 'RAW' | 'COOKED'

const recipeId = ref('')
/**
 * 2026-11-17：私密/定制食谱的分享凭证。
 *
 * 凭证只从 URL 传入，不落本地存储 —— 它代表"这一次分享的访问权"，
 * 混进全局缓存会让后续打开别的私密食谱也误带旧凭证。
 * 本页的 GET /recipes/:id 必须原样带回后端，否则私密食谱一律是
 * 「Recipe not found」，顾客看到的是"页面加载失败"。
 */
const shareToken = ref('')
const selectedLifeStage = ref('')
const manualLifeStage = ref('')
const versionSheetVisible = ref(false)
const acknowledgedForOrder = ref(false)
const previousLifeStage = ref('')
const recipe = ref<Recipe>({
  id: '',
  name: '',
  energyDensityKcalPerKg: 0
})

/**
 * 选狗状态（2026-10-18 收进 composable，泛型绑定 `Dog`）。
 *
 * ⚠️ `setDogs` **不会自动选中** —— 这一页的 `selectDog()` 里除了选中，
 * 还有价格预览重置、饭量计算、生命阶段检查；
 * 而且它开头是 `if (dogId === selectedDogId.value) return` ——
 * 一旦提前把 `selectedDogId` 填上，那些副作用就**全部不跑**。
 * 所以这里的守卫 `if (!selectedDogId.value) selectDog(...)` 必须保持有效。
 */
const {
  dogs,
  selectedDogId,
  selectedDog,
  setDogs,
} = useDogSelection<Dog>()

/**
 * 分装计划（2026-10-18 收进 composable）。
 *
 * 这 6 个 ref + 9 个函数原来跟 DIY 配置页各写一遍、一字不差。
 * 注意 `packagePlanDogId` 在这里**同时**被 `selectDog` 用来判断"分装是不是这只狗的"。
 */
const {
  selectedCycleDays,
  lastSelectedCycleDays,
  packagePlan,
  packagePlanDogId,
  showPackageEditor,
  isCustomPackagePlan,
  normalizedPackagePlan,
  totalGrams,
  totalPackages,
  inlineSummaryText: packagePlanInlineSummaryText,
  validationMessage: packagePlanValidationMessage,
  normalizePackageSpecValue,
  normalizePackagePlanRow,
  rebuildPackagePlan,
  resetPackagePlan,
  togglePackageEditor,
  cancelCustomPackagePlan,
  addPackagePlanRow,
  updatePackagePlanRow,
  removePackagePlanRow,
  getPrimaryPackageSpecG,
} = usePackagePlan({
  dailyIntakeG: () => displayDailyIntakeG.value,
  mealsPerDay: () => selectedDog.value?.mealsPerDay,
  dogId: () => selectedDogId.value,
  perMealG: () => perMealG.value,
  /**
   * 分装一改就要**重新算价**（2026-10-18）。
   *
   * 本页原来的三个变更函数末尾都有这两句，DIY 配置页没有（那页不算价）。
   * 抽进 composable 时如果只保留 DIY 版，就会出现
   * 「顾客改完每袋克数，价格还是旧的」—— **会按错价格下单**。
   */
  onPlanChanged: () => {
    invalidatePackagePlanPricingPreview()
    schedulePricePreview()
  },
})
/** 分装区组件实例：提交订单前调 commitAll()，不丢没失焦的输入 */
const packagePlanSection = ref<{ commitAll: () => void } | null>(null)
const dogCalcResult = ref<CalcResult | null>(null)

// 生命阶段校验
/**
 * 生命阶段状态（2026-10-18 收进 composable）。
 *
 * 本页与 DIY 配置页的实现**一字不差**（都带 lifeStage、都要重新亮警示、
 * 缺输入都要重置）—— 所以 composable 上一轮扩展出来的参数正好够用。
 */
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

/** 别名（守卫不解析解构别名，所以单独声明一行） */
const selectedDogRecipeLifeStage = selectedDogRecipeLifeStage0
const selectedDogRecipeLifeStageLabel = computed(
  () => recipe.value?.lifeStageMatch?.dogLifeStageLabel || getLifeStageLabel(selectedDogRecipeLifeStage.value),
)
const pricePreview = ref<PricePreview | null>(null)
const pricingSnapshotId = ref<string | null>(null)  // ✅ 新增：快照ID
const isPricePreviewLoading = ref(false)
const pricePreviewError = ref('')
let pricingPreviewRequestSeq = 0
let dogCalcRequestSeq = 0
let pricePreviewDebounceTimer: ReturnType<typeof setTimeout> | null = null

// 显示的每日饭量
const displayDailyIntakeG = ref(0)

// 烹饪方式（默认值：生）
const cookingMethod = ref<CookingMethod | null>('RAW')

// 价格明细展开状态

// 计算说明展开状态
const showCalculationDetails = ref(false)

const DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL = 'https://img.sevenkitchen.cloud/package-images/1769932497277-7bf4f880.jpg'
const DEFAULT_SHIPPING_COMPANY_LOGO_URL = 'https://img.sevenkitchen.cloud/shipping-logos/1769932504418-14b5188c.png'
const STALE_PRODUCT_EXPLANATION_MEDIA_URLS = new Set([
  normalizeImageUrl('http://img.sevenkitchen.cloud/package-images/1767527958742-149215e3.jpg'),
  normalizeImageUrl('https://img.sevenkitchen.cloud/package-images/1767527958742-149215e3.jpg'),
  normalizeImageUrl('http://img.sevenkitchen.cloud/shipping-logos/1767529001420-55fde8f2.png'),
  normalizeImageUrl('https://img.sevenkitchen.cloud/shipping-logos/1767529001420-55fde8f2.png'),
].filter(Boolean))

const productExplanationMediaConfig = ref({
  packageImageUrl: DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
  shippingLogoUrl: DEFAULT_SHIPPING_COMPANY_LOGO_URL,
})

const productExplanationCards = computed<ProductExplanationCard[]>(() => [
  {
    title: '保质期与存储方式',
    mediaKind: 'storage',
    mediaLabel: '保质期',
    points: [
      '收到后请尽快放入冷冻或冷藏环境，按实际喂食节奏取用。',
    ],
    storageItems: [
      {
        temperature: '-18℃',
        title: '冷冻保存',
        copy: '可保存 6 个月。',
      },
      {
        temperature: '0-4℃',
        title: '冷藏保存',
        copy: '可保存 3 天。',
      },
    ],
    // 2026-09-21：删掉「不建议囤货」—— 本页正在卖 30 天装，
    // 这句等于在最贵的一档旁边劝用户别买，且与「冷冻可存 6 个月」自相矛盾。
    shelfLife: {
      title: '最佳营养保存期',
      copy: '建议 1 个月内吃完。',
    },
  },
  {
    title: '烹饪方法',
    mediaKind: 'cooking',
    mediaLabel: '烹饪',
    points: [
      '生鲜急冻成品，必须蒸 / 炖 / 低温慢煮熟透后喂食；全部补剂已配齐，无需另购。',
    ],
    cookingNote: '烹饪时间与重量、体积相关，请参考产品标签。',
    // 2026-09-21：删掉与标签完全重复的正文句（"建议蒸、炖、低温慢煮。"
    // /"不建议微波、炸、炒、煎"），标签本身已经把答案说完了。
    cookingMethods: [
      {
        label: '建议',
        title: '生鲜急冻成品，必须蒸/炖/低温慢煮熟透后喂食',
        tags: ['蒸', '炖', '低温慢煮'],
        tone: 'recommend',
      },
      {
        label: '不建议',
        title: '高温快速烹饪',
        tags: ['微波', '炸', '炒', '煎'],
        tone: 'avoid',
      },
    ],
  },
])

// 权限检查：只有管理员才能查看价格计算明细
const isAdminUser = computed(() => {
  const user = uni.getStorageSync('user')
  return user && user.role === 'ADMIN'
})

// 健康标签UUID到名称的映射（动态加载）
const healthTagUuidLabelMap = ref<Record<string, string>>({})

/**
 * 生命阶段匹配结论 —— **由后端给出**。
 *
 * 2026-09-19：此前这里用 resolveDogRecipeLifeStage 在前端自己算，
 * 与后端口径不一致（认不出混血犬的体型），算不出时还会被当成"匹配"静默放行。
 * 现在改为向后端索取结论，前端只负责展示。
 */

/**
 * 是否"没能拿到后端结论"（网络/服务异常）。
 * 这种情况**绝不能静默放行** —— 那正是本次重构要消灭的问题；
 * 但也不该误报成"不匹配"，所以单独用一个中性提示。
 */

/** 狗狗需要的食谱生命阶段（后端算出来的），用于推荐"切换到 XX" */


const isPackagePlanReadyForDog = computed(() =>
  Boolean(
    selectedDogId.value
    && packagePlanDogId.value === selectedDogId.value
    && normalizedPackagePlan.value.length > 0
    && displayDailyIntakeG.value > 0,
  )
)
const estimatedFeedDays = computed(() =>
  estimateFeedDays(totalGrams.value, displayDailyIntakeG.value),
)
const minimumOrderMet = computed(() => isMinimumOrderMet(totalGrams.value))

/**
 * 分装区当前的问题清单：有几个列几个。
 * 以前"每袋不足 30g"和"总重不足 1000g"是二选一显示，改完一个又冒一个。
 */
const autoAdjustedCycleNotice = ref('')
const dogCalcFailed = ref(false)
const selectedDogAllergenProfile = ref<DogAllergenProfile | null>(null)
let allergenProfileRequestSeq = 0
let pendingDogRefreshOnShow = false

const shortestMinimumCycleDays = computed(() =>
  findShortestMinimumCycleDays({
    dailyIntakeG: displayDailyIntakeG.value,
    mealsPerDay: selectedDog.value?.mealsPerDay || 2,
  }),
)

const orderAllergyMatch = computed(() => {
  const namesFromRecipe = Array.isArray(recipe.value?.items)
    ? recipe.value.items.map((item) => item?.name || item?.ingredientName || '')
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

async function loadSelectedDogAllergenProfile(targetDogId: string) {
  const seq = ++allergenProfileRequestSeq
  if (!targetDogId) {
    selectedDogAllergenProfile.value = null
    return
  }
  try {
    const res: any = await dogApi.allergenProfile(targetDogId)
    if (seq !== allergenProfileRequestSeq || targetDogId !== selectedDogId.value) {
      return
    }
    selectedDogAllergenProfile.value =
      res?.code === 0 ? normalizeDogAllergenProfile(res.data) : null
  } catch {
    if (seq === allergenProfileRequestSeq) {
      selectedDogAllergenProfile.value = null
    }
  }
}

function switchToShortestMinimumCycle() {
  const targetDays = shortestMinimumCycleDays.value
  if (!targetDays) return
  if (isCustomPackagePlan.value) {
    isCustomPackagePlan.value = false
    showPackageEditor.value = false
  }
  selectCycle(targetDays)
}

function openCustomForMinimumWeight() {
  if (!isCustomPackagePlan.value) {
    autoAdjustedCycleNotice.value = ''
    togglePackageEditor()
  }
}

function retryDogCalc() {
  if (!selectedDogId.value) return
  loadDogCalcResult(selectedDogId.value)
}

const packagePlanWarnings = computed(() => {
  const list: string[] = []
  if (packagePlanValidationMessage.value) list.push(packagePlanValidationMessage.value)
  if (!minimumOrderMet.value) {
    list.push('1000g为最小制作重量，请确保订单总重大于1000g。')
  }
  return list
})
const hasSelectedCycleOrCustomPackagePlan = computed(() => Boolean(
  selectedCycleDays.value || isCustomPackagePlan.value,
))
const perMealG = computed(() => {
  if (!displayDailyIntakeG.value || !selectedDog.value?.mealsPerDay) return 0
  return displayDailyIntakeG.value / selectedDog.value.mealsPerDay
})
const recipeNutritionStandardLabel = computed(() =>
  getNutritionStandardLabel(recipe.value.nutritionStandard || '')
)
const standardExplainVisible = ref(false)
const nutritionStandardExplain = computed(() =>
  getNutritionStandardExplain(recipe.value.nutritionStandard || '')
)

function toggleStandardExplain() {
  standardExplainVisible.value = !standardExplainVisible.value
}

// 页面级加载状态：食谱加载失败时给可重试失败态，而不是误显示成"未建档"
const pageLoadError = ref('')
const dogsLoadFailed = ref(false)
// 首次拉列表期间给骨架：原来这一段是“先闪一下空档案，再出现胶囊”
const dogsLoading = ref(false)

async function retryPageLoad() {
  pageLoadError.value = ''
  dogsLoadFailed.value = false
  await loadDogs({ silentSelection: true })
  await loadRecipeDetail()
  if (selectedDogId.value) loadDogCalcResult(selectedDogId.value)
}

async function retryDogsLoad() {
  dogsLoadFailed.value = false
  await loadDogs()
}

/**
 * 狗狗面板的四种状态（组件只管好看，判断留在页面）。
 * 失败优先于空 —— 否则“加载失败”会被说成“还没建档”，顾客会去重复建档。
 */
const dogPanelState = computed<'loading' | 'error' | 'empty' | 'ready'>(() => {
  if (dogsLoadFailed.value) return 'error'
  if (dogsLoading.value) return 'loading'
  if (dogs.value.length === 0) return 'empty'
  return 'ready'
})
const selectedLifeStageLabel = computed(() => {
  // 2026-11-02：版本名以前端映射为准 —— 后端旧标签（如"低活动 / 老年版"）不再直出
  const stage = selectedLifeStage.value || recipe.value.selectedLifeStage || ''
  if (!stage) return recipe.value.selectedLifeStageLabel || ''
  return getLifeStageLabel(stage)
})
const lifeStageVersionOptions = computed(() => {
  const versions = recipe.value.availableLifeStageVersions || []
  return versions.map(version => ({
    recipeId: version.recipeId,
    lifeStage: version.lifeStage,
    label: getLifeStageLabel(version.lifeStage),
  }))
})
const suggestedLifeStageVersion = computed(() => {
  const targetLifeStage = selectedDogRecipeLifeStage.value
  if (!targetLifeStage) return null
  const currentLifeStage = selectedLifeStage.value || recipe.value.selectedLifeStage || manualLifeStage.value || ''
  const version = recipe.value.availableLifeStageVersions?.find(
    version => version.lifeStage === targetLifeStage,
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
      // 存储失败不阻断回首页
    }
  }
  uni.switchTab({
    url: '/pages/home/index',
    fail: () => uni.reLaunch({ url: '/pages/home/index' }),
  })
}
const averagePricePerPackage = computed(() => {
  if (!pricePreview.value || totalPackages.value <= 0) return 0
  return pricePreview.value.amountTotal / totalPackages.value
})
const isSinglePackageSpec = computed(() => normalizedPackagePlan.value.length === 1)

const bottomPriceTitle = computed(() => {
  if (!selectedDogId.value) return '请选择狗狗'
  if (packagePlanValidationMessage.value) return '分装需调整'
  if (isPricePreviewLoading.value) return '计算中'
  if (!minimumOrderMet.value) return '未满 1000g'
  if (pricePreviewError.value) return '价格暂未生成'
  if (!pricePreview.value) return '--'
  return `¥${pricePreview.value.amountTotal.toFixed(2)}`
})
const bottomPricePerPackageText = computed(() => {
  if (!selectedDogId.value) return '选择狗狗后查看饭量和价格'
  if (packagePlanValidationMessage.value) return packagePlanValidationMessage.value
  if (isPricePreviewLoading.value) return '价格生成后可下单'
  if (!minimumOrderMet.value) return `当前 ${Math.round(totalGrams.value)}g，暂不可下单`
  if (pricePreviewError.value) return '请稍后重试或切换分装/采购方案'
  if (!pricePreview.value || totalPackages.value <= 0) return '等待价格生成'

  if (isSinglePackageSpec.value) {
    return `¥${averagePricePerPackage.value.toFixed(2)}/袋`
  }
  return `均价 ¥${averagePricePerPackage.value.toFixed(2)}/袋`
})
const dogSummaryText = computed(() => {
  if (!selectedDog.value) return '请选择狗狗后查看饭量和价格'
  return `${selectedDog.value.name} · ${selectedDog.value.currentWeightKg}kg · ${selectedDog.value.mealsPerDay}餐/天`
})
const feedingHintText = computed(() => {
  if (!selectedDog.value) return '请选择狗狗后查看饭量和价格'
  if (!displayDailyIntakeG.value || !perMealG.value) return '饭量和价格计算中'
  return `系统建议每日 ${Math.round(displayDailyIntakeG.value)}g，每餐约 ${Math.round(perMealG.value)}g`
})

// 是否可以立即购买
const canBuyNow = computed(() => {
  return Boolean(
    selectedDogId.value
    && hasSelectedCycleOrCustomPackagePlan.value
    && isPackagePlanReadyForDog.value
    && minimumOrderMet.value
    && pricePreview.value !== null
    && pricingSnapshotId.value !== null
    && displayDailyIntakeG.value > 0
    && !packagePlanValidationMessage.value
    && !isPricePreviewLoading.value
    && !pricePreviewError.value
  )
})

function resetPricePreviewState() {
  pricePreview.value = null
  pricingSnapshotId.value = null
}

const displayIngredients = computed(() => {
  if (!pricePreview.value?.pricingBreakdown?.ingredientDetails) return []
  return pricePreview.value.pricingBreakdown.ingredientDetails
})

const displayIngredientRows = computed<IngredientDisplayRow[]>(() => {
  return displayIngredients.value.map((ingredient, index) => ({
    key: `ingredient-${index}`,
    rawType: ingredient.type,
    sortAmount: ingredient.netAmount ?? ingredient.amount ?? 0,
    typeLabel: getIngredientTypeLabel(ingredient.type),
    typeClass: getIngredientTypeClass(ingredient.type),
    nameText: ingredient.name || '-',
    amountText: formatIngredientAmount(ingredient),
  }))
})

const totalIngredientCount = computed(() => displayIngredientRows.value.length)

function getIngredientTypeLabel(type: string): string {
  return type === 'SUPPLEMENT' ? '补剂' : '食材'
}

function getIngredientTypeClass(type: string): string {
  return type === 'SUPPLEMENT' ? 'supplement' : 'food'
}

/**
 * 原料明细默认折叠到前几项：完整清单可能有 15-20 项（含 10 种以上补剂），
 * 一次性铺开会把"这一单里有什么"这个主线淹没。默认只看主料，其余按需展开。
 */
/**
 * 「交付与保障」配图。
 * 当前为 AI 生成的占位图，后续可替换为现场实拍（改这里一处即可）。
 */
const DELIVERY_IMAGE_MAKING = '/static/delivery/making.jpg'
const DELIVERY_IMAGE_COLD_CHAIN = '/static/delivery/cold-chain.jpg'

const INGREDIENT_VISIBLE_COUNT = 5
const showAllIngredients = ref(false)

/**
 * 排序：食材在前、按克重从大到小；补剂在后、按数量从大到小。
 *
 * 为什么不混在一起排：食材的单位是克、补剂是粒/片/平勺，
 * 数值直接比较没有意义（2g 的盐不该排在 5 粒胶囊前面）。
 * 分组后"用量最大"在每个组内都是成立的。
 */
const sortedIngredientRows = computed<IngredientDisplayRow[]>(() => {
  const rows = displayIngredientRows.value
  const byAmountDesc = (a: IngredientDisplayRow, b: IngredientDisplayRow) =>
    b.sortAmount - a.sortAmount
  return [
    ...rows.filter((row) => row.rawType === 'FOOD').sort(byAmountDesc),
    ...rows.filter((row) => row.rawType !== 'FOOD').sort(byAmountDesc),
  ]
})

const visibleIngredientRows = computed<IngredientDisplayRow[]>(() =>
  showAllIngredients.value
    ? sortedIngredientRows.value
    : sortedIngredientRows.value.slice(0, INGREDIENT_VISIBLE_COUNT),
)

/** 被折叠起来的项数；为 0 时不显示展开按钮 */
const hiddenIngredientCount = computed(() =>
  Math.max(0, sortedIngredientRows.value.length - INGREDIENT_VISIBLE_COUNT),
)

function toggleAllIngredients() {
  showAllIngredients.value = !showAllIngredients.value
}

function formatIngredientAmount(ingredient: IngredientCostItem): string {
  const amount = ingredient.netAmount ?? ingredient.amount
  const displayUnit = ingredient.displayUnit || ingredient.unit

  if (ingredient.type === 'FOOD') {
    return `${Math.round(amount * 1000)}${displayUnit === 'kg' ? 'g' : displayUnit}`
  }

  return `${amount.toFixed(1)}${displayUnit}`
}

// 自动配置参数（从订单列表/订单详情页"再次购买"传递）
const autoConfigParams = ref<{
  dogId?: string
  packageCount?: number
  packageSpecG?: number
  packagePlan?: PackagePlanItem[]
  previousDailyIntakeG?: number
}>({})
const detailHandoffDogId = ref('')
// 是否从「订单 → 再次购买」进入。
// 注意不能用 autoConfigParams 本身判断：它初始化成 {} 恒为真，
// 导致 entrySource 一直被记成 'buy_again'，从详情页正常进来的流量全被误标。
const isBuyAgainEntry = ref(false)
const hasAppliedAutoConfig = ref(false)

onMounted(async () => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any

  loadProductExplanationMediaConfig()

  recipeId.value = currentPage.options?.recipeId || ''
  shareToken.value = currentPage.options?.shareToken || ''
  selectedLifeStage.value = currentPage.options?.lifeStage || ''
  manualLifeStage.value = currentPage.options?.lifeStage || ''
  previousLifeStage.value = currentPage.options?.previousLifeStage || ''
  detailHandoffDogId.value = currentPage.options?.dogId || ''

  // 解析自动配置参数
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
      packageCount: currentPage.options?.packageCount ? Number(currentPage.options.packageCount) : undefined,
      packageSpecG: fallbackSpecG,
      packagePlan: parsedPlan.length > 0 ? parsedPlan : undefined,
      previousDailyIntakeG: currentPage.options?.previousDailyIntakeG
        ? Number(currentPage.options.previousDailyIntakeG)
        : undefined,
    }
  }

  if (recipeId.value) {
    /*
     * 2026-11-07 复审修：从第一个 await 之前就进「读取中」。
     * 原来 dogsLoading 要等 loadDogs 开始才置位，而它排在健康标签之后，
     * 弱网下这中间几秒显示的是「请先创建狗狗档案」+ 可点的建档按钮。
     */
    dogsLoading.value = true
    try {
      // 必须先加载品种数据，因为狗狗生命阶段计算需要品种信息
      await loadHealthTagMapping()  // 加载健康标签映射
      // 2026-11-02：先定狗再取菜谱 —— 版本由后端按狗一次选好，避免"先成犬版再跳幼犬版"
      await loadDogs({ silentSelection: true })
      await loadRecipeDetail()
      if (selectedDogId.value) {
        void loadSelectedDogAllergenProfile(selectedDogId.value)
        loadDogCalcResult(selectedDogId.value)
      }
    } finally {
      dogsLoading.value = false
    }
  }

  // 漏斗：订购页到达（漏斗第 5 步）
  // 同时记录"是否已有狗狗档案"——这是进入本页后最大的分流点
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

onUnmounted(() => {
  clearPricePreviewDebounce()
})

async function loadProductExplanationMediaConfig() {
  try {
    const res = await request<{
      packageExampleImageUrl?: string | null
      shippingCompanyLogoUrl?: string | null
    }>({
      url: '/global-config',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })

    if (res.code === 0 && res.data) {
      const configuredPackageImageUrl = normalizeImageUrl(res.data.packageExampleImageUrl)
      const configuredShippingLogoUrl = normalizeImageUrl(res.data.shippingCompanyLogoUrl)
      productExplanationMediaConfig.value = {
        packageImageUrl: isUsableProductExplanationMediaUrl(configuredPackageImageUrl)
          ? configuredPackageImageUrl
          : DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
        shippingLogoUrl: isUsableProductExplanationMediaUrl(configuredShippingLogoUrl)
          ? configuredShippingLogoUrl
          : DEFAULT_SHIPPING_COMPANY_LOGO_URL,
      }
    }
  } catch (error) {
    console.warn('[RecipeOrder] Load product explanation media config failed:', error)
  }
}

function isUsableProductExplanationMediaUrl(url: string | null | undefined): url is string {
  return Boolean(url && !STALE_PRODUCT_EXPLANATION_MEDIA_URLS.has(url))
}

function handleProductExplanationPackageImageError() {
  if (productExplanationMediaConfig.value.packageImageUrl !== DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL) {
    productExplanationMediaConfig.value = {
      ...productExplanationMediaConfig.value,
      packageImageUrl: DEFAULT_PACKAGE_EXAMPLE_IMAGE_URL,
    }
  }
}

function handleProductExplanationShippingLogoError() {
  if (productExplanationMediaConfig.value.shippingLogoUrl !== DEFAULT_SHIPPING_COMPANY_LOGO_URL) {
    productExplanationMediaConfig.value = {
      ...productExplanationMediaConfig.value,
      shippingLogoUrl: DEFAULT_SHIPPING_COMPANY_LOGO_URL,
    }
  }
}


async function loadHealthTagMapping() {
  try {
    const res = await request({
      url: '/recipes/filter-options',
      method: 'GET'
    })
    if (res.code === 0 && res.data) {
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
    }
  } catch (error) {
    console.error('[RecipeOrder] Load health tag mapping error:', error)
  }
}

let recipeDetailRequestSeq = 0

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
    // 私密/定制食谱：分享凭证跟着每一次详情请求走，后端据此放行
    if (shareToken.value) {
      data.shareToken = shareToken.value
    }
    const res = await request({
      url: `/recipes/${recipeId.value}`,
      method: 'GET',
      data,
    })
    // 连点换狗：旧请求的回包直接丢弃，避免"版本是 A 的、价格是 B 的"
    if (requestSeq !== recipeDetailRequestSeq || requestDogId !== selectedDogId.value) {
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

async function switchLifeStageVersion(lifeStage: string) {
  if (!lifeStage || lifeStage === selectedLifeStage.value) return

  trackFunnelEvent({
    eventName: 'life_stage_version_switched',
    step: 'order_page',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    properties: { from: selectedLifeStage.value, to: lifeStage, manual: true },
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
  dogCalcResult.value = null
  packagePlan.value = []
  packagePlanDogId.value = null

  await loadRecipeDetail()
  if (selectedDogId.value) {
    loadDogCalcResult(selectedDogId.value)
  }
}


async function loadDogs(options: { silentSelection?: boolean } = {}) {
  dogsLoading.value = true
  try {
    const res = await request({
      url: '/dogs',
      method: 'GET'
    })
    if (res.code === 0 && res.data) {
      dogsLoadFailed.value = false
      setDogs(res.data)

      // 自动选中狗狗（再次购买优先，其次详情页传入，再其次本地缓存）
      if (dogs.value.length > 0 && !selectedDogId.value) {
        const preferredDogId = autoConfigParams.value.dogId || detailHandoffDogId.value || uni.getStorageSync('dogId') || ''
        const preferredDog = dogs.value.find(d => d.id === preferredDogId) || dogs.value[0]
        if (options.silentSelection) {
          selectedDogId.value = preferredDog.id
          uni.setStorageSync('dogId', preferredDog.id)
        } else {
          selectDog(preferredDog.id)
        }
      }

      dogListLoadedOnce = true
    }
  } catch (error) {
    console.error('Load dogs error:', error)
    setDogs([])
    dogsLoadFailed.value = true
    dogListLoadedOnce = true
  } finally {
    dogsLoading.value = false
  }
}

// ========== 生命阶段校验逻辑 ==========

/**
 * 生命阶段校验 —— 向后端索取结论，前端不再自己算。
 *
 * 请求失败时**不静默放行**：把 isLifeStageMatch 置为 false 会让顾客看到提醒，
 * 但提示文案会说明是"无法确认"，避免"该提醒时不提醒"。
 */

function getHealthTagLabel(tagOrUuid: string): string {
  // 优先使用动态映射（UUID -> label）
  if (healthTagUuidLabelMap.value[tagOrUuid]) {
    return healthTagUuidLabelMap.value[tagOrUuid]
  }

  // 兼容旧的枚举值（用于向后兼容）
  const enumMap: Record<string, string> = {
    'HEALTHY': '健康',
    'PICKY_EATER': '挑食',
    'SENSITIVE_STOMACH': '敏感胃',
    'PANCREATITIS_SUPPORT': '胰腺炎友好',
    'LOW_FAT': '低脂',
    'SKIN_COAT_CARE': '护肤',
  }

  if (enumMap[tagOrUuid]) {
    return enumMap[tagOrUuid]
  }

  return tagOrUuid
}


const feedingNoteExpanded = ref(false)

function toggleFeedingNote() {
  feedingNoteExpanded.value = !feedingNoteExpanded.value
}

// ========== 结束：生命阶段校验逻辑 ==========

async function selectDog(dogId: string) {
  if (!dogId || dogId === selectedDogId.value) return

  clearPricePreviewDebounce()
  pricingPreviewRequestSeq += 1
  manualLifeStage.value = ''
  acknowledgedForOrder.value = false
  selectedDogId.value = dogId
  isCustomPackagePlan.value = false
  showPackageEditor.value = false
  selectedCycleDays.value = selectedCycleDays.value || lastSelectedCycleDays.value
  packagePlan.value = []
  displayDailyIntakeG.value = 0
  dogCalcResult.value = null
  dogCalcFailed.value = false
  autoAdjustedCycleNotice.value = ''
  packagePlanDogId.value = null
  pricePreviewError.value = ''
  resetPricePreviewState()
  void loadSelectedDogAllergenProfile(dogId)
  await loadRecipeDetail()
  loadDogCalcResult(dogId)
  if (selectedLifeStageLabel.value) {
    uni.showToast({
      title: `已按${selectedDog.value?.name || '它'}切到${selectedLifeStageLabel.value}`,
      icon: 'none',
      duration: 1800,
    })
  }
}

async function loadDogCalcResult(dogId: string) {
  const requestSeq = ++dogCalcRequestSeq
  dogCalcFailed.value = false
  console.log('========== [RecipeOrder] loadDogCalcResult 开始 ==========')
  console.log('[调用参数]', {
    dogId,
    recipeId: recipeId.value
  })
  console.log('[更新前]', {
    perMealG: perMealG.value,
    displayDailyIntakeG: displayDailyIntakeG.value
  })

  try {
    // 调用新的API：POST /dogs/:id/calc-for-recipe
    const res = await request({
      url: `/dogs/${dogId}/calc-for-recipe`,
      method: 'POST',
      data: {
        recipeId: recipeId.value
      }
    })

    if (res.code === 0 && res.data) {
      if (requestSeq !== dogCalcRequestSeq || dogId !== selectedDogId.value) {
        return
      }

      const result = res.data

      console.log('[API返回]', {
        perMealIntakeG: result.perMealIntakeG,
        dailyIntakeG: result.dailyIntakeG
      })

      // 保存计算结果 - 完整映射所有字段
      dogCalcResult.value = {
        rer: result.rer,
        totalDer: result.totalDer,
        finalFoodKcal: result.finalFoodKcal,
        treatDeduction: result.treatDeduction,
        isTreatCapped: result.isTreatCapped,
        dailyIntakeG: result.dailyIntakeG,
        calcDetails: result.calcDetails
      }

      // 重新计算每日饭量：始终以狗狗当前最新体重档案为准，不被再次购买的历史克重覆盖
      displayDailyIntakeG.value = result.perMealIntakeG * (selectedDog.value?.mealsPerDay || 2)
      dogCalcFailed.value = false

      // 首次由「再次购买」进入时，按规则恢复上次的周期或自定义分装
      const appliedRepurchase = applyAutoConfig()

      if (!appliedRepurchase) {
        // 小型犬自动选满 1000g 的最短周期（7 / 15 / 30 天），避免一进页就被起订量卡死
        if (!isCustomPackagePlan.value) {
          const recommended = pickRecommendedCycleDays({
            dailyIntakeG: displayDailyIntakeG.value,
            mealsPerDay: selectedDog.value?.mealsPerDay || 2,
            preferredDays: selectedCycleDays.value || DEFAULT_ORDER_CYCLE_DAYS,
          })
          if (recommended.autoAdjusted) {
            selectedCycleDays.value = recommended.days
            lastSelectedCycleDays.value = recommended.days
            autoAdjustedCycleNotice.value = recommended.meetsMinimum
              ? `已按${selectedDog.value?.name || '狗狗'}的饭量自动选择 ${recommended.days} 天（满足 1000g 最小制作重量）`
              : ''
          } else {
            autoAdjustedCycleNotice.value = ''
          }
        }

        rebuildPackagePlan()
      }

      console.log('[更新后]', {
        perMealG: perMealG.value,
        displayDailyIntakeG: displayDailyIntakeG.value,
        packagePlan: packagePlan.value
      })
      console.log('========== [RecipeOrder] loadDogCalcResult 结束 ==========')

      // 加载价格预览
      loadPricePreview()
    } else if (requestSeq === dogCalcRequestSeq && dogId === selectedDogId.value) {
      dogCalcFailed.value = true
    }
  } catch (error) {
    if (requestSeq !== dogCalcRequestSeq) {
      return
    }

    dogCalcFailed.value = true
    console.error('Load dog calc error:', error)

    // 显示错误提示
    uni.showToast({
      title: '饭量计算失败',
      icon: 'none'
    })
  }
}

// 应用「再次购买」自动配置参数（仅首次生效，切狗或切版本后不重复覆盖）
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
    showPackageEditor.value = false
    selectedCycleDays.value = resolved.cycleDays
    lastSelectedCycleDays.value = resolved.cycleDays
    autoAdjustedCycleNotice.value = resolved.notice
    rebuildPackagePlan()
    return true
  }

  if (resolved.mode === 'custom_plan') {
    isCustomPackagePlan.value = true
    showPackageEditor.value = true
    selectedCycleDays.value = null
    packagePlan.value = resolved.packagePlan.map((row) => ({ ...row }))
    packagePlanDogId.value = selectedDogId.value || null
    autoAdjustedCycleNotice.value = resolved.notice
    return true
  }

  return false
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
    loadPricePreview()
  }, 300)
}

function invalidatePackagePlanPricingPreview() {
  clearPricePreviewDebounce()
  pricingPreviewRequestSeq += 1
  pricePreviewError.value = ''
  resetPricePreviewState()
}

// 选择烹饪工艺
function selectCookingMethod(method: CookingMethod) {
  cookingMethod.value = method
  loadPricePreview()
}

// 切换价格明细显示
// 切换计算说明
function toggleCalculationDetails() {
  showCalculationDetails.value = !showCalculationDetails.value
}

function selectCycle(days: number) {
  if (isCustomPackagePlan.value) {
    uni.showToast({
      title: '请先取消自定义分装后再选择天数',
      icon: 'none',
    })
    return
  }

  selectedCycleDays.value = days
  lastSelectedCycleDays.value = days
  autoAdjustedCycleNotice.value = ''
  showPackageEditor.value = false
  rebuildPackagePlan()
  pricePreviewError.value = ''
  loadPricePreview()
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
    cookingMethod: cookingMethod.value || undefined,
  }
}

async function requestPricingPreview() {
  return request({
    url: '/orders/pricing/preview',
    method: 'POST',
    data: {
      dogId: selectedDogId.value,
      type: 'FRESH_FOOD',
      items: [buildPricingPreviewItem()]
    }
  })
}

async function loadPricePreview() {
  const requestSeq = ++pricingPreviewRequestSeq
  resetPricePreviewState()
  pricePreviewError.value = ''

  if (!selectedDog.value || !isPackagePlanReadyForDog.value) return
  if (packagePlanValidationMessage.value) return
  if (!minimumOrderMet.value) return

  isPricePreviewLoading.value = true

  try {
    const res = await requestPricingPreview()
    if (res.code === 0 && res.data) {
      if (requestSeq !== pricingPreviewRequestSeq) {
        return
      }

      pricePreview.value = {
        amountProduct: res.data.amountProduct || 0,
        amountShipping: res.data.amountShipping || 0,
        amountTotal: res.data.amountTotal || 0,
        pricingBreakdown: res.data.pricingBreakdown || undefined
      }
      // ✅ 保存快照ID
      pricingSnapshotId.value = res.data.snapshotId || null
      console.log('[Price Preview] Snapshot ID:', pricingSnapshotId.value)

      // 漏斗：出价成功（漏斗第 6 步，也是本页真正产生说服力的时刻）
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

    // 如果是订单净重不足的错误，不打印到控制台（避免大量红色日志）
    // 这是预期的业务逻辑验证，界面上已有警告提示
    if (!error?.message?.includes('订单净重不足')) {
      console.error('Load price preview error:', error)
    }

    // 订单净重不足时，清空价格预览
    pricePreviewError.value = '价格暂未生成'
    resetPricePreviewState()
  } finally {
    if (requestSeq === pricingPreviewRequestSeq) {
      isPricePreviewLoading.value = false
    }
  }
}

async function buyNow() {
  // 顾客可能打完数字直接点按钮（没失焦），先提交，别把这次输入丢掉
  packagePlanSection.value?.commitAll()
  if (!canBuyNow.value) return

  // 高风险（幼犬/繁殖期选错）：每一次下单确认一次，并留痕作为"已明确告知"的凭证。
  // 同一单确认过就不再问；换狗/换版会让它作废。
  if (lifeStageRisk.value === 'HIGH' && !acknowledgedForOrder.value) {
    const confirmed = await confirmLifeStageMismatch({
      recipeId: recipeId.value,
      dogId: selectedDog.value?.id || selectedDogId.value || '',
      verdict: recipe.value.lifeStageMatch || null,
      source: 'order',
      dogName: selectedDog.value?.name,
      dogAgeText: (selectedDog.value as any)?.ageText || '',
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
  // ✅ 安全改进：使用快照ID而不是传递所有参数（防止价格篡改）
  if (!pricingSnapshotId.value) {
    uni.showToast({
      title: '价格预览未完成，请稍候',
      icon: 'none'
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
    estimatedFeedDays: estimatedFeedDays.value,
    recipeName: recipe.value.name,
    recipeCoverImage: recipe.value.coverImageUrl || '',
    packagePlan: normalizedPackagePlan.value,
    totalPackages: totalPackages.value,
    totalGrams: totalGrams.value,
    cookingMethod: cookingMethod.value || 'RAW',
    amountProduct: pricePreview.value?.amountProduct || 0,
    amountShipping: pricePreview.value?.amountShipping || 0,
    amountTotal: pricePreview.value?.amountTotal || 0,
  }

  // 交棒给结算页后，本次确认作废：从结算页返回再买，属于新的一次下单
  acknowledgedForOrder.value = false
  uni.setStorageSync('direct_buy_order_config', orderConfig)

  uni.navigateTo({
    url: `/pages/checkout/index?mode=directBuy&snapshotId=${encodeURIComponent(pricingSnapshotId.value)}`
  })
}

function goToCreateDog() {
  pendingDogRefreshOnShow = true
  // 从订购流程建档：带回跳信息，建档成功后自动回到本页继续下单
  navigateToDogCreate({
    source: 'recipe_order',
    recipeId: recipeId.value,
    dogId: selectedDogId.value,
    redirectToOrder: true,
  })
}

// 首次进入时：建档成功后回跳本页，自动加载新狗狗
let dogListLoadedOnce = false

onShow(() => {
  if (!recipeId.value || !dogListLoadedOnce) return
  // 从建档页返回（包括首次建档或点击「+ 添加狗狗」新增二狗）时刷新列表并自动选中新狗狗
  if (dogs.value.length === 0 || pendingDogRefreshOnShow) {
    const shouldAutoSelectNewDog = pendingDogRefreshOnShow
    const previousDogIds = new Set(dogs.value.map((dog) => dog.id))
    pendingDogRefreshOnShow = false
    void loadDogs({ silentSelection: shouldAutoSelectNewDog && previousDogIds.size > 0 }).then(() => {
      if (shouldAutoSelectNewDog) {
        const addedDog = dogs.value.find((dog) => !previousDogIds.has(dog.id))
        if (addedDog) {
          void selectDog(addedDog.id)
        }
      }
    })
  } else if (selectedDogId.value) {
    void loadSelectedDogAllergenProfile(selectedDogId.value)
  }
})
</script>

<style scoped>

/* 营养标准背书卡（紧凑胶囊版） */
.standard-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10rpx;
  padding: 10rpx 16rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  border-radius: 12rpx;
}

.standard-main {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}

.standard-badge {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #d8bc85;
  font-size: 20rpx;
  font-weight: 700;
  text-align: center;
  line-height: 30rpx;
  flex-shrink: 0;
}

.standard-copy {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.standard-title {
  font-size: 22rpx;
  font-weight: 700;
  color: #26261f;
}

.standard-sub {
  font-size: 20rpx;
  color: #968f6d;
}

.standard-toggle {
  font-size: 22rpx;
  color: #b08d4f;
  flex-shrink: 0;
  margin-left: 8rpx;
}

.standard-explain {
  margin-top: 10rpx;
  padding: 20rpx 24rpx;
  background-color: #f2f4ea;
  border-radius: 12rpx;
}

.standard-explain-text {
  font-size: 24rpx;
  line-height: 1.7;
  color: #6b6653;
}

/* 页面级加载失败态 */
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

.recipe-order-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 20rpx calc(190rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

/* 通用区块 */
.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.section-title {
  display: flex;
  align-items: center;
  margin-bottom: 20rpx;
}

.title-text {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  flex: 1;
}

.title-text {
  font-size: 26rpx;
  font-weight: bold;
  color: #b08d4f;
}

/* 底部操作栏 */
.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 16rpx 20rpx calc(16rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  border-top: 1rpx solid #e5e8d4;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.06);
  z-index: 999;
}

.bottom-price {
  min-width: 0;
  max-width: calc(100% - 470rpx);
  margin-left: auto;
  margin-right: 0;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  text-align: right;
}

.bottom-total {
  max-width: 100%;
  font-size: 36rpx;
  font-weight: bold;
  color: #b4553f;
  text-align: right;
}

.bottom-estimate {
  max-width: 100%;
  font-size: 22rpx;
  color: #26261f;
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
}

.bottom-price-per-package {
  max-width: 100%;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}

.btn-buy-now {
  flex-shrink: 0;
  width: 240rpx;
  margin: 0;
  height: 80rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 40rpx;
  box-sizing: border-box;
  padding: 0 18rpx;
  font-size: 26rpx;
  line-height: 1;
  white-space: nowrap;
  border: none;
  background-color: #1e3a2f;
  color: #f3eddd;
}

.btn-buy-now[disabled] {
  background-color: #f2f4ea;
  color: #6b6653;
}

.customer-service-bottom-action {
  flex: 0 0 auto;
}

/* Redesigned recipe order page */
.recipe-order-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 20rpx calc(190rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.recipe-info-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  margin-bottom: 20rpx;
}

.recipe-compact-head {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
}

.recipe-cover-image,
.recipe-cover-placeholder {
  width: 132rpx;
  height: 132rpx;
  border-radius: 14rpx;
  flex-shrink: 0;
}

.recipe-cover-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #eef2e4;
}

.hero-placeholder-text {
  font-size: 26rpx;
  color: #6b6653;
}

.recipe-compact-meta {
  flex: 1;
  min-width: 0;
}

.recipe-info-body {
  padding: 20rpx 24rpx 22rpx;
}

.recipe-info-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.3;
  text-align: left;
}

/* 一句话卖点：紧凑单行展示 */
.recipe-selling-point {
  margin-top: 8rpx;
  padding: 6rpx 12rpx;
  background: rgba(176, 141, 79, 0.08);
  border-left: 4rpx solid #b08d4f;
  border-radius: 8rpx;
}

.recipe-selling-point-text {
  font-size: 22rpx;
  line-height: 1.45;
  color: #6b6653;
}

.allergy-alert-card {
  margin-top: 14rpx;
  padding: 16rpx 20rpx;
  background-color: #fdf6ec;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  border-left: 6rpx solid #b08d4f;
  border-radius: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.allergy-alert-card--confirmed {
  background-color: #fdf3f0;
  border-color: rgba(180, 85, 63, 0.4);
  border-left-color: #b4553f;
}

.allergy-alert-title {
  font-size: 25rpx;
  font-weight: 700;
  color: #b4553f;
}

.allergy-alert-copy {
  font-size: 23rpx;
  line-height: 1.55;
  color: #26261f;
}

.auto-cycle-hint {
  margin-top: 14rpx;
  padding: 12rpx 18rpx;
  background-color: #eef2e4;
  border: 1rpx solid #d4dcc0;
  border-radius: 10rpx;
}

.auto-cycle-hint-text {
  font-size: 22rpx;
  line-height: 1.5;
  color: #1e3a2f;
}

.min-weight-recovery {
  margin-top: 14rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.min-weight-btn {
  margin: 0;
  height: 64rpx;
  line-height: 64rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  border: none;
}

.min-weight-btn::after {
  border: none;
}

.min-weight-btn--primary {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.min-weight-btn--ghost {
  background-color: #f6efe0;
  color: #8a6b33;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
}

/* ===== 交付与保障 ===== */

/* 保障：本板块的核心价值，做视觉突出（与"采购标准""营养标准"同一套金色语言） */
.guarantee-highlight {
  display: flex;
  flex-direction: column;
  margin-top: 4rpx;
  padding: 22rpx 24rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  border-radius: 14rpx;
}

.guarantee-highlight-head {
  display: flex;
  align-items: center;
  margin-bottom: 10rpx;
}

.guarantee-highlight-badge {
  flex: none;
  width: 34rpx;
  height: 34rpx;
  margin-right: 14rpx;
  border-radius: 50%;
  background: #b08d4f;
  color: #fdf8ee;
  font-size: 20rpx;
  font-weight: 700;
  text-align: center;
  line-height: 34rpx;
}

.guarantee-highlight-title {
  flex: 1;
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.guarantee-highlight-line {
  padding-left: 48rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.guarantee-highlight-line--strong {
  margin-top: 4rpx;
  font-weight: 700;
  color: #a9843e;
}

/* 交付流程卡（预约制作 / 冷链履约）：通栏配图 + 图下标题与说明 */
.delivery-step-card {
  display: flex;
  flex-direction: column;
  margin-bottom: 16rpx;
  padding: 22rpx;
  border-radius: 14rpx;
  background-color: #eef2e4;
  border: 1rpx solid #e5e8d4;
}

.delivery-step-image {
  width: 100%;
  height: 320rpx;
  border-radius: 10rpx;
  background-color: #dfe5d0;
}

.delivery-step-body {
  display: flex;
  flex-direction: column;
  margin-top: 18rpx;
}

.delivery-step-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.delivery-step-desc {
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.55;
  color: #6b6653;
}.product-explanation-point {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}.product-explanation-title {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 700;
  line-height: 1.4;
}

/*
 * 2026-11-07 复审修：这四条（button-reset / section / section-title / title-text）
 * 在文件后面还有一份生效定义，删重复 CSS 时被连带删掉了，页面内边距和标题字重
 * 因此变了（28rpx→24rpx、800→bold、space-between→center）。
 * 按重构前的值恢复，保持整页视觉不动。
 */
.button-reset {
  padding: 0;
}

.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 28rpx;
  margin-bottom: 20rpx;
}

.section-title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18rpx;
  margin-bottom: 22rpx;
}

.title-text {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
}

.dog-feeding-content {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

/* 现在这条在狗狗面板内部、六项读数正下方：上下留白由面板的脚注位给，自己不占外间距 */
.feeding-note-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 0 10rpx;
}

.feeding-note-toggle-text {
  font-size: 24rpx;
  color: #6b6653;
}

.feeding-note-toggle-action {
  font-size: 24rpx;
  color: #b08d4f;
}

.feeding-adjustment-note {
  display: flex;
  flex-direction: column;
  margin-top: 8rpx;
  padding: 16rpx 18rpx;
  border-radius: 8rpx;
  /* 面板本身是灰绿底，展开的说明改成白底 + 同色描边，读起来是嵌在卡片里的一小块 */
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
  font-size: 24rpx;
  line-height: 1.6;
  color: #26261f;
}

.feeding-adjustment-line {
  font-size: 24rpx;
  line-height: 1.6;
  color: #26261f;
}

/* 最后一行是建议，和上面三步的计算说明分开一点 */
.feeding-adjustment-line--tip {
  margin-top: 10rpx;
  color: #6b6653;
}

.ingredient-empty-state {
  margin-top: 16rpx;
  padding: 20rpx;
  border-radius: 8rpx;
  background-color: #eef2e4;
  border: 1rpx solid #e5e8d4;
}

.ingredient-empty-text {
  font-size: 25rpx;
  color: #6b6653;
}

.ingredients-content {
  margin-top: 20rpx;
}

.ingredient-list-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8rpx;
}

.ingredient-list-title-text {
  font-size: 28rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
}

.ingredient-row-compact {
  padding: 22rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.ingredient-row-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 18rpx;
  align-items: flex-start;
}

.ingredient-name-cell,
.ingredient-name,
.ingredient-amount {
  min-width: 0;
}

.ingredient-name-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6rpx;
  line-height: 1.35;
}

.ingredient-type-tag {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  padding: 4rpx 7rpx;
  border-radius: 6rpx;
  font-size: 19rpx;
  font-weight: 700;
  line-height: 1.2;
}

.ingredient-type-tag.food {
  color: #26261f;
  background-color: #eef2e4;
}

.ingredient-type-tag.supplement {
  color: #b08d4f;
  background-color: #eef2e4;
}

.ingredient-name {
  flex: 1 1 180rpx;
  overflow: visible;
  white-space: normal;
  text-overflow: clip;
  font-size: 26rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
  word-break: break-all;
}

/* ===== 采购标准 Banner ===== */
.sourcing-standard-card {
  display: flex;
  flex-direction: column;
  margin-bottom: 18rpx;
  padding: 20rpx 22rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  border-radius: 14rpx;
}

.sourcing-standard-head {
  display: flex;
  align-items: center;
  margin-bottom: 8rpx;
}

.sourcing-standard-badge {
  padding: 3rpx 12rpx;
  border-radius: 6rpx;
  background: #b08d4f;
  color: #fdf8ee;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 1.5;
}

.sourcing-standard-line {
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.sourcing-standard-line--commit {
  margin-top: 4rpx;
  color: #1e3a2f;
  font-weight: 700;
}

/* ===== 原料明细：展开 / 收起 ===== */
.ingredient-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin-top: 20rpx;
  padding: 16rpx 0;
  border-top: 1rpx solid #eef1e2;
}

.ingredient-toggle-text {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.ingredient-toggle-arrow {
  font-size: 20rpx;
  color: #1e3a2f;
  transition: transform 0.2s ease;
}

.ingredient-toggle-arrow.open {
  transform: rotate(180deg);
}

.ingredient-amount {
  min-width: 0;
}

.ingredient-name-cell {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6rpx;
  line-height: 1.35;
}

.ingredient-type-tag {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  padding: 4rpx 7rpx;
  border-radius: 6rpx;
  font-size: 19rpx;
  font-weight: 700;
  line-height: 1.2;
}

.ingredient-type-tag.food {
  color: #26261f;
  background-color: #eef2e4;
}

.ingredient-type-tag.supplement {
  color: #b08d4f;
  background-color: #eef2e4;
}

.ingredient-name {
  flex: 1 1 180rpx;
  overflow: visible;
  white-space: normal;
  text-overflow: clip;
  font-size: 26rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
  word-break: break-all;
}

/* ===== 采购标准 Banner ===== */
.sourcing-standard-card {
  display: flex;
  flex-direction: column;
  margin-bottom: 18rpx;
  padding: 20rpx 22rpx;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  border-radius: 14rpx;
}

.sourcing-standard-head {
  display: flex;
  align-items: center;
  margin-bottom: 8rpx;
}

.sourcing-standard-badge {
  padding: 3rpx 12rpx;
  border-radius: 6rpx;
  background: #b08d4f;
  color: #fdf8ee;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 1.5;
}

.sourcing-standard-line {
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.sourcing-standard-line--commit {
  margin-top: 4rpx;
  color: #1e3a2f;
  font-weight: 700;
}

/* ===== 原料明细：展开 / 收起 ===== */
.ingredient-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin-top: 20rpx;
  padding: 16rpx 0;
  border-top: 1rpx solid #eef1e2;
}

.ingredient-toggle-text {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.ingredient-toggle-arrow {
  font-size: 20rpx;
  color: #1e3a2f;
  transition: transform 0.2s ease;
}

.ingredient-toggle-arrow.open {
  transform: rotate(180deg);
}

.ingredient-amount {
  min-width: 92rpx;
  text-align: right;
  font-size: 26rpx;
  color: #26261f;
  font-weight: 800;
  line-height: 1.35;
  white-space: nowrap;
}

.explanation-card-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

/*
  说明卡：2026-09-21 视觉重构。
  原先「外层卡 / 烹饪行 / 标签」三层用的是同一个 #eef2e4，彼此完全糊在一起
  （标签甚至看不出是标签，烹饪的两行也分不开）。
  现在建立三层：白卡容器 → 浅绿数据块 → 白底标签。
*/
.product-explanation-card {
  display: flex;
  gap: 18rpx;
  padding: 26rpx 24rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
  border: 1rpx solid rgba(30, 58, 47, 0.08);
  box-shadow: 0 6rpx 20rpx rgba(30, 46, 36, 0.05);
}

.product-explanation-storage-card,
.product-explanation-cooking-card,
.product-explanation-plain-card {
  flex-direction: column;
  gap: 18rpx;
}

/* 卡片标题：竖条 + 标题，给每张卡一个明确的起点 */
.product-explanation-title-row {
  display: flex;
  align-items: center;
}

.product-explanation-title-accent {
  flex: none;
  width: 8rpx;
  height: 30rpx;
  margin-right: 14rpx;
  border-radius: 999rpx;
  background: linear-gradient(180deg, #d8bc85 0%, #b08d4f 100%);
}

.product-explanation-title-row .product-explanation-title {
  flex: 1;
  font-size: 30rpx;
  font-weight: 800;
  line-height: 1.35;
}

.product-explanation-storage-note {
  display: block;
  margin-top: -6rpx;
  font-size: 23rpx;
  color: #8b8574;
  line-height: 1.55;
}

.product-explanation-storage-grid {
  display: grid;
  /* 2026-09-21：由 3 列改 2 列 —— 第三格原本放的是「时间」，已拆成下方的食用期提示行 */
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14rpx;
}

.product-explanation-storage-item {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 26rpx 12rpx 22rpx;
  border-radius: 14rpx;
  border: 1rpx solid #e2e8d5;
  background-color: #eef2e4;
  text-align: center;
}

.product-explanation-storage-temp {
  display: block;
  margin-bottom: 12rpx;
  font-size: 38rpx;
  font-weight: 800;
  color: #1e3a2f;
  line-height: 1.05;
  letter-spacing: 1rpx;
}

/* ── 最佳食用期：时间信息单独成行（原先是塞在温度格子里的第三格）── */
.product-explanation-shelf-life {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10rpx;
  padding: 20rpx 22rpx;
  border-radius: 14rpx;
  border-left: 8rpx solid #b08d4f;
  background: linear-gradient(150deg, #fdf8ee 0%, #f6efe0 100%);
}

.product-explanation-shelf-life-title {
  font-size: 26rpx;
  font-weight: 800;
  color: #8a6b33;
  line-height: 1.3;
}

.product-explanation-shelf-life-copy {
  font-size: 25rpx;
  color: #6b6653;
  line-height: 1.3;
}

.product-explanation-storage-title {
  display: block;
  margin-bottom: 16rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6b6653;
  line-height: 1.3;
}

/* 可保存多久：做成白色胶囊，从"一句话"变成"可扫读的数据" */
.product-explanation-storage-copy {
  display: inline-block;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background-color: #ffffff;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 700;
  line-height: 1.3;
}

/* ── 烹饪：两行对照 ─────────────────────────────── */
.product-explanation-cooking-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.product-explanation-cooking-item {
  display: grid;
  grid-template-columns: 108rpx minmax(0, 1fr);
  gap: 20rpx;
  align-items: center;
  padding: 20rpx;
  border-radius: 14rpx;
  border: 1rpx solid #e2e8d5;
  background-color: #f6f8f0;
}

.product-explanation-cooking-label {
  align-self: stretch;
  min-height: 96rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10rpx;
  font-size: 25rpx;
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
}

/* 实心色块：把"建议 / 不建议"从浅底浅字改成满对比，一眼分得清 */
.product-explanation-cooking-item.recommend .product-explanation-cooking-label {
  background-color: #1e3a2f;
  color: #ffffff;
}

.product-explanation-cooking-item.avoid .product-explanation-cooking-label {
  background-color: #b4553f;
  color: #ffffff;
}

.product-explanation-cooking-copy {
  min-width: 0;
}

.product-explanation-cooking-title {
  display: block;
  margin-bottom: 14rpx;
  font-size: 28rpx;
  font-weight: 800;
  color: #26261f;
  line-height: 1.35;
}

.product-explanation-cooking-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

/* 标签改白底描边：原先与行底色同为 #eef2e4，等于没有形状 */
.product-explanation-cooking-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 8rpx 16rpx;
  border-radius: 8rpx;
  background-color: #ffffff;
  border: 1rpx solid rgba(30, 58, 47, 0.16);
  color: #1e3a2f;
  font-size: 23rpx;
  font-weight: 700;
  line-height: 1.2;
}

.product-explanation-cooking-item.avoid .product-explanation-cooking-tag {
  border-color: rgba(180, 85, 63, 0.32);
  color: #b4553f;
}

/* 烹饪免责说明：从「建议」正文里挪出来，单独一行小字 */
.product-explanation-cooking-note {
  display: block;
  padding-top: 16rpx;
  border-top: 1rpx dashed #e2e8d5;
  font-size: 22rpx;
  color: #8b8574;
  line-height: 1.55;
}

.product-explanation-media {
  flex: 0 0 148rpx;
  height: 116rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8rpx;
  background-color: #eef2e4;
  color: #b08d4f;
}

.product-explanation-media.video {
  background-color: #f6efe0;
  color: #8a6b33;
}

.product-explanation-media-label {
  padding: 0 12rpx;
  font-size: 22rpx;
  font-weight: 700;
  line-height: 1.35;
  text-align: center;
}

.product-explanation-media-stack {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.product-explanation-package-image {
  width: 100%;
  height: 72rpx;
  border-radius: 8rpx;
  background-color: #eef2e4;
}

.product-explanation-shipping-company {
  display: flex;
  align-items: center;
  gap: 8rpx;
  min-width: 0;
}

.product-explanation-shipping-logo {
  width: 42rpx;
  height: 28rpx;
  flex: 0 0 42rpx;
}

.product-explanation-shipping-text {
  flex: 1;
  min-width: 0;
  font-size: 20rpx;
  font-weight: 700;
  color: #b08d4f;
}

.product-explanation-copy {
  flex: 1;
  min-width: 0;
}

.product-explanation-title,
.product-explanation-point {
  display: block;
}

.product-explanation-point {
  margin-top: 10rpx;
}

.bottom-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  box-shadow: 0 -8rpx 28rpx rgba(30, 46, 36, 0.08);
}

.bottom-price {
  min-width: 0;
  max-width: calc(100% - 470rpx);
  margin-left: auto;
  margin-right: 0;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
  text-align: right;
}

.bottom-total {
  max-width: 100%;
  font-size: 36rpx;
  color: #b4553f;
  font-weight: 800;
  line-height: 1.15;
  text-align: right;
}

.bottom-estimate {
  max-width: 100%;
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.3;
  text-align: right;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
}

.bottom-price-per-package {
  max-width: 100%;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}

.bottom-shipping-note {
  max-width: 100%;
  font-size: 20rpx;
  line-height: 1.3;
  color: #1e3a2f;
  white-space: nowrap;
  text-align: right;
}

.fresh-food-notice-card {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  background-color: #f2f4ea;
  border: 1rpx solid #e5e8d4;
  border-radius: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.fresh-food-notice-title {
  font-size: 25rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.fresh-food-notice-copy {
  font-size: 23rpx;
  line-height: 1.55;
  color: #26261f;
}

.btn-buy-now {
  width: 240rpx;
  flex-shrink: 0;
  margin: 0;
  height: 80rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 40rpx;
  box-sizing: border-box;
  padding: 0 18rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 26rpx;
  line-height: 1;
  white-space: nowrap;
  font-weight: 700;
  border: none;
}

.btn-buy-now[disabled] {
  background-color: #eef2e4;
  color: #968f6d;
}

</style>
