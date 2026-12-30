<template>
  <view class="cart-page">
    <!-- 顶部狗狗选择 / 新客与未建档引导 -->
    <view class="section dog-section">
      <view v-if="!isLoggedIn" class="onboarding-banner">
        <view class="onboarding-copy">
          <text class="onboarding-title">登录后解锁爱犬专属配餐与精准报价</text>
          <text class="onboarding-desc">已加购的 {{ recipeRows.length }} 道食谱已为您暂存，登录后自动同步</text>
        </view>
        <view class="onboarding-btn" @tap="goLogin">去登录</view>
      </view>

      <view v-else-if="dogPanelState === 'empty'" class="onboarding-banner">
        <view class="onboarding-copy">
          <text class="onboarding-title">10 秒创建狗狗档案，自动算每袋克重与报价</text>
          <text class="onboarding-desc">系统将按爱犬体重与热量需求自动匹配每道食谱的专属分装</text>
        </view>
        <view class="onboarding-btn" @tap="goCreateDog">去建档</view>
      </view>

      <template v-else>
        <DogContextPanel
          :dogs="dogs"
          :selected-id="selectedDogId"
          :state="dogPanelState"
          :unauthenticated="false"
          facts="none"
          :panel="true"
          :show-add-chip="true"
          @select="onSelectDog"
          @retry="loadDogs"
          @login="goLogin"
          @create-dog="goCreateDog"
        />
        <view v-if="selectedDog" class="dog-kcal-bar">
          <view class="kcal-left">
            <text class="kcal-label">每日推荐热量</text>
            <text class="kcal-value">
              {{ dailyEnergyKcal }} kcal/天 · 每日 {{ mealsPerDay }} 餐
            </text>
          </view>
          <view
            v-if="hasWeightPlan"
            class="baseline-toggle"
            @tap="toggleUseBaselineEnergy"
          >
            <text class="baseline-toggle-text">
              {{ useBaselineEnergy ? '已按原维持热量（点此恢复计划）' : '按体重计划算量 · 暂按维持量' }}
            </text>
          </view>
        </view>
      </template>
    </view>

    <!-- 已下架食谱温和提示条（不整单崩溃，一键清理） -->
    <view v-if="unavailableItems.length > 0" class="section warn-section">
      <view class="warn-head">
        <text class="warn-title">
          有 {{ unavailableItems.length }} 道食谱已下架或暂不可售
        </text>
        <text class="warn-action" @tap="clearUnavailableItems">一键移除</text>
      </view>
      <text class="warn-desc">
        {{ unavailableItems.map((u) => u.recipeName || u.recipeId).join('、') }}
      </text>
    </view>

    <!-- 空购物车状态 -->
    <view v-if="!loadingRecipes && recipeRows.length === 0" class="section empty-cart-card">
      <image class="empty-cart-icon" src="/static/me-icons/menu-cart.png" mode="aspectFit" />
      <text class="empty-cart-title">鲜食购物车还是空的</text>
      <text class="empty-cart-desc">在首页食谱橱窗或预定页点击购物车图标，即可多道鲜食合箱一起买</text>
      <view class="empty-cart-btn" @tap="goBrowseRecipes">去逛逛食谱</view>
    </view>

    <!-- 已选食谱列表 -->
    <view v-else class="section list-section">
      <view class="section-head">
        <view class="section-head-left">
          <text class="section-title">已选 {{ recipeRows.length }} 道鲜食</text>
          <text class="section-sub">每道独立满 1000g 起做 · 各自按周期享折</text>
        </view>
        <text class="add-more-link" @tap="goBrowseRecipes">+ 继续加菜</text>
      </view>

      <view v-if="loadingRecipes" class="loading-tip">正在同步食谱与爱犬专属分量…</view>

      <view
        v-for="(row, idx) in recipeRows"
        :key="row.baseRecipeId"
        class="recipe-card"
      >
        <view class="recipe-top">
          <view class="recipe-thumb-wrap" @tap="goToRecipeDetail(row.recipeId)">
            <image
              v-if="row.coverImageUrl"
              class="recipe-thumb"
              :src="normalizeImageUrl(row.coverImageUrl)"
              mode="aspectFill"
            />
            <view v-else class="recipe-thumb-placeholder">
              <text>{{ row.name.slice(0, 1) }}</text>
            </view>
          </view>

          <view class="recipe-info">
            <view class="recipe-name-row">
              <view class="recipe-title-group">
                <text class="recipe-name">{{ row.name }}</text>
                <text v-if="row.selectedLifeStageLabel" class="stage-tag">
                  {{ row.selectedLifeStageLabel }}
                </text>
              </view>
              <text class="remove-btn" @tap="removeRecipe(idx)">移除</text>
            </view>

            <text v-if="selectedDog" class="recipe-meta">
              约 {{ row.dailyIntakeG }}g/天 · 建议每袋 {{ recommendedSpecG(row) }}g
            </text>
            <text v-else class="recipe-meta">
              能量密度 {{ row.energyDensityKcalPerKg }} kcal/kg · 建档后自动算量
            </text>
          </view>
        </view>

        <!-- 过敏原提醒 -->
        <view v-if="row.allergyHits && row.allergyHits.length > 0" class="risk-banner risk-banner--danger">
          <text class="risk-text">
            过敏提醒：包含「{{ selectedDog?.name }}」档案中标注的 {{ row.allergyHits.join('、') }}，结算前将再次确认
          </text>
        </view>

        <!-- 生命阶段高风险提醒 -->
        <view v-if="row.lifeStageMatch?.riskLevel === 'HIGH'" class="risk-banner">
          <text class="risk-text">
            当前版本为「{{ row.selectedLifeStageLabel || '当前生命阶段' }}」，与所选爱犬年龄阶段差异较大，结算前将再次确认
          </text>
        </view>

        <!-- 已建档时展示完整周期/多行自定义分装控件 -->
        <template v-if="selectedDog">
          <view class="mode-switch">
            <view
              class="mode-chip"
              :class="{ active: row.mode === 'cycle' }"
              @tap="setRowMode(idx, 'cycle')"
            >
              按天数
            </view>
            <view
              class="mode-chip"
              :class="{ active: row.mode === 'custom' }"
              @tap="setRowMode(idx, 'custom')"
            >
              自定义分装
            </view>
          </view>

          <!-- 按天数：单道独立 7 / 15(98折) / 30(95折) -->
          <view v-if="row.mode === 'cycle'" class="cycle-row">
            <view
              v-for="opt in CYCLE_OPTIONS"
              :key="opt.days"
              class="cycle-pill"
              :class="{ active: row.cycleDays === opt.days }"
              @tap="selectCycle(idx, opt.days)"
            >
              <text class="cycle-days">{{ opt.label }}</text>
              <text v-if="opt.tag" class="cycle-tag">{{ opt.tag }}</text>
            </view>
          </view>

          <!-- 多行自定义分装 -->
          <view v-else class="custom-plan-box">
            <view
              v-for="(pRow, pIdx) in row.packagePlan"
              :key="pIdx"
              class="custom-plan-row"
            >
              <view class="custom-input-wrap">
                <input
                  type="number"
                  class="custom-input"
                  :value="String(pRow.packageSpecG)"
                  @input="onPlanSpecInput(idx, pIdx, $event)"
                  @blur="onPlanSpecBlur(idx, pIdx, $event)"
                />
                <text class="custom-unit">g/袋</text>
              </view>
              <text class="custom-times">×</text>
              <view class="custom-input-wrap">
                <input
                  type="number"
                  class="custom-input"
                  :value="String(pRow.packageCount)"
                  @input="onPlanCountInput(idx, pIdx, $event)"
                  @blur="onPlanCountBlur(idx, pIdx, $event)"
                />
                <text class="custom-unit">袋</text>
              </view>
              <text
                v-if="row.packagePlan.length > 1"
                class="custom-row-del"
                @tap="removeCustomPlanRow(idx, pIdx)"
              >
                删
              </text>
            </view>
            <view class="custom-plan-footer">
              <text class="custom-add-row" @tap="addCustomPlanRow(idx)">+ 增加规格</text>
              <text class="custom-plan-hint">自定义分装不参与标准周期折扣</text>
            </view>
          </view>

          <!-- 单道未满 1000g 校验 + 一键补足 -->
          <view v-if="row.quantityG < minOrderWeightG" class="underweight-bar">
            <text class="underweight-text">
              本道当前 {{ row.quantityG }}g，还差 {{ minOrderWeightG - row.quantityG }}g 满 {{ minOrderWeightG }}g 起做
            </text>
            <view class="underweight-btn" @tap="boostRowToMinWeight(idx)">
              一键补足至 {{ minOrderWeightG }}g
            </view>
          </view>

          <!-- 单道汇总与实付成交价 -->
          <view class="recipe-summary">
            <text class="summary-left">
              {{ formatRowSpecSummary(row) }}（共 {{ row.quantityG }}g）
            </text>
            <view v-if="quoteItemByRecipeId[row.recipeId]" class="summary-price-wrap">
              <text
                v-if="quoteItemByRecipeId[row.recipeId].discountTag"
                class="dish-discount-badge"
              >
                已享{{ quoteItemByRecipeId[row.recipeId].discountTag }}
              </text>
              <text
                v-if="hasDishDiscount(quoteItemByRecipeId[row.recipeId])"
                class="dish-original-price"
              >
                ¥{{ Number(quoteItemByRecipeId[row.recipeId].itemOriginalTotal || 0).toFixed(2) }}
              </text>
              <text class="summary-price">
                ¥{{ getItemDisplayTotal(quoteItemByRecipeId[row.recipeId]).toFixed(2) }}
              </text>
            </view>
          </view>
        </template>
      </view>
    </view>

    <!-- 超过 6 个冷链箱温和提醒 -->
    <view v-if="quoteResult?.parcelLimitExceeded" class="section warn-section">
      <text class="warn-title">
        当前菜品共需 {{ quoteResult.parcelCount }} 个冷链箱，单笔最多支持 {{ quoteResult.maxParcelCount || 6 }} 箱
      </text>
      <text class="warn-desc">建议移除部分食谱或调小天数，分成两笔下单以保障冷链时效。</text>
    </view>

    <!-- 费用明细卡（仅展示每道成交价、周期阶梯优惠明细行、总计；不做省首重促销说明） -->
    <view v-if="quoteResult && recipeRows.length > 0" class="section bill-section">
      <view class="bill-head">
        <text class="section-title">费用明细</text>
        <text class="packaging-pill">按口味封袋分装</text>
      </view>

      <view
        v-for="item in quoteResult.items"
        :key="item.recipeId"
        class="fee-row"
      >
        <view class="fee-label-group">
          <text class="fee-label">{{ item.recipeName }}</text>
          <text v-if="item.discountTag" class="mini-discount-tag">
            已享{{ item.discountTag }}
          </text>
        </view>
        <text class="fee-val">¥{{ getItemDisplayTotal(item).toFixed(2) }}</text>
      </view>

      <view v-if="quoteResult.totalDiscountAmount > 0" class="fee-row fee-row--discount">
        <text class="fee-label">周期阶梯优惠</text>
        <text class="fee-val fee-val--discount">
          -¥{{ quoteResult.totalDiscountAmount.toFixed(2) }}
        </text>
      </view>

      <view class="fee-row fee-row--shipping">
        <text class="fee-label">
          顺丰冷链{{ quoteResult.parcelCount ? `（共 ${quoteResult.parcelCount} 箱）` : '' }}
        </text>
        <text class="fee-val fee-val--primary">已含在售价内（包邮）</text>
      </view>

      <view class="fee-total-row">
        <text class="fee-total-label">合计应付</text>
        <text class="fee-total-val">¥{{ quoteResult.amountTotal.toFixed(2) }}</text>
      </view>
    </view>

    <view class="footer-space" />

    <!-- 底部固定结算栏 -->
    <view v-if="recipeRows.length > 0" class="footer">
      <view class="footer-left">
        <view class="footer-price-line">
          <text class="footer-total">
            {{ quoteResult ? `¥${quoteResult.amountTotal.toFixed(2)}` : selectedDog ? '计算中…' : '待建档报价' }}
          </text>
          <text v-if="quoteResult && quoteResult.totalDiscountAmount > 0" class="footer-saved">
            已享优惠 ¥{{ quoteResult.totalDiscountAmount.toFixed(2) }}
          </text>
        </view>
        <text class="footer-sub">
          {{ recipeRows.length }} 道 · {{ totalPacks }} 袋 · 共 {{ totalWeightG }}g · 按口味封袋分装
        </text>
      </view>

      <view
        v-if="!isLoggedIn"
        class="submit-btn"
        @tap="goLogin"
      >
        登录后结算
      </view>
      <view
        v-else-if="dogPanelState === 'empty'"
        class="submit-btn"
        @tap="goCreateDog"
      >
        建档并结算
      </view>
      <view
        v-else
        class="submit-btn"
        :class="{ disabled: !canProceed }"
        @tap="goCheckout"
      >
        {{ loadingRecipes ? '匹配中…' : quoting ? '算价中…' : proceedingCheckout ? '处理中…' : '去结算' }}
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import DogContextPanel from '../../components/dog/DogContextPanel.vue';
import { getToken, request } from '../../utils/api';
import { normalizeImageUrl } from '../../utils/config';
import {
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match';
import {
  quoteMultiRecipeFreshFood,
  type MultiRecipeQuoteItemInput,
  type MultiRecipeQuoteResponse,
} from '../../api/tastingPack';
import {
  confirmLifeStageMismatch,
  type LifeStageMatchVerdict,
} from '../../utils/life-stage-match';
import {
  getFreshCart,
  getSelectedCartDogId,
  importRecipesIntoFreshCart,
  removeFreshCartItem,
  removeFreshCartItems,
  saveFreshCart,
  setSelectedCartDogId,
  type FreshCartItem,
  type FreshCartPackageRow,
} from '../../utils/fresh-cart';
import {
  isQuoteResponseCurrent,
  parseCustomInputNumber,
  parseUniqueRecipeIds,
} from '../../utils/multi-order-state';

interface CartRecipeRow {
  baseRecipeId: string;
  recipeId: string;
  seriesId?: string | null;
  name: string;
  coverImageUrl: string | null;
  energyDensityKcalPerKg: number;
  mode: 'cycle' | 'custom';
  cycleDays: 7 | 15 | 30;
  packagePlan: FreshCartPackageRow[];
  dailyIntakeG: number;
  packageSpecG: number;
  packageCount: number;
  quantityG: number;
  selectedLifeStage?: string | null;
  selectedLifeStageLabel?: string | null;
  lifeStageMatch?: LifeStageMatchVerdict | null;
  allergyHits?: string[];
  ingredientNames?: string[];
}

const CYCLE_OPTIONS: Array<{ days: 7 | 15 | 30; label: string; tag: string }> = [
  { days: 7, label: '7天', tag: '' },
  { days: 15, label: '15天', tag: '98折' },
  { days: 30, label: '30天', tag: '95折' },
];

const MAX_CUSTOM_PACKAGE_SPEC_G = 5000;
const isLoggedIn = ref(false);
const dogs = ref<any[]>([]);
const selectedDogId = ref('');
const dogPanelState = ref<'loading' | 'ready' | 'empty' | 'error'>('loading');
const useBaselineEnergy = ref(false);
const hasWeightPlan = ref(false);
const activeWeightPlanKcal = ref(0);
const selectedDogAllergenProfile = ref<DogAllergenProfile | null>(null);
const pendingCustomDrafts = reactive<
  Record<string, { spec?: string; count?: string }>
>({});
const repurchaseOrderId = ref<string | undefined>(undefined);

const loadingRecipes = ref(true);
const quoting = ref(false);
const proceedingCheckout = ref(false);
const recipeRows = ref<CartRecipeRow[]>([]);
const quoteResult = ref<MultiRecipeQuoteResponse | null>(null);
const recipesMatchedDogId = ref('');
const initialLoadDone = ref(false);

let recipeLoadToken = 0;
let quoteToken = 0;
let allergenLoadToken = 0;

const selectedDog = computed(
  () => dogs.value.find((d) => d.id === selectedDogId.value) || null,
);
const mealsPerDay = computed(() =>
  Math.max(1, Number(selectedDog.value?.mealsPerDay || 2)),
);
const dailyEnergyKcal = computed(() => {
  const dog = selectedDog.value;
  if (!dog) return 600;
  if (!useBaselineEnergy.value && hasWeightPlan.value && activeWeightPlanKcal.value > 0) {
    return Math.round(activeWeightPlanKcal.value);
  }
  const cached = Number(
    dog.cachedTargetFoodKcal || dog.dailyEnergyKcal || dog.recommendedDailyKcal || 0,
  );
  if (cached > 0) return Math.round(cached);
  const weightKg = Number(dog.currentWeightKg || 10);
  const rer = 70 * Math.pow(Math.max(0.5, weightKg), 0.75);
  return Math.round(rer * 1.6);
});

const minOrderWeightG = computed(
  () => Number(quoteResult.value?.minOrderWeightG || 1000),
);
const totalWeightG = computed(() =>
  recipeRows.value.reduce((sum, r) => sum + r.quantityG, 0),
);
const totalPacks = computed(() =>
  recipeRows.value.reduce((sum, r) => sum + r.packageCount, 0),
);
const unavailableItems = computed(
  () => quoteResult.value?.unavailableItems || [],
);

const quoteItemByRecipeId = computed(() => {
  const map: Record<string, MultiRecipeQuoteResponse['items'][number]> = {};
  for (const item of quoteResult.value?.items || []) {
    map[item.recipeId] = item;
  }
  return map;
});

const allRowsMeetMinWeight = computed(
  () =>
    recipeRows.value.length > 0 &&
    recipeRows.value.every((r) => r.quantityG >= minOrderWeightG.value),
);

const canProceed = computed(() => {
  return (
    !loadingRecipes.value &&
    !quoting.value &&
    !proceedingCheckout.value &&
    Boolean(selectedDogId.value) &&
    recipesMatchedDogId.value === selectedDogId.value &&
    allRowsMeetMinWeight.value &&
    unavailableItems.value.length === 0 &&
    !quoteResult.value?.parcelLimitExceeded &&
    Boolean(quoteResult.value?.minOrderMet) &&
    Boolean(quoteResult.value?.snapshotId)
  );
});

function getItemDisplayTotal(
  item: MultiRecipeQuoteResponse['items'][number],
): number {
  return Number(item.itemDisplayTotal ?? item.itemSubtotal ?? 0);
}

function hasDishDiscount(
  item: MultiRecipeQuoteResponse['items'][number],
): boolean {
  const orig = Number(item.itemOriginalTotal ?? 0);
  const paid = getItemDisplayTotal(item);
  return orig > paid + 0.005;
}

function recommendedSpecG(row: CartRecipeRow): number {
  return Math.max(30, Math.round(row.dailyIntakeG / mealsPerDay.value));
}

function formatRowSpecSummary(row: CartRecipeRow): string {
  if (row.mode === 'custom' && row.packagePlan.length > 1) {
    return row.packagePlan
      .map((p) => `${p.packageSpecG}g×${p.packageCount}袋`)
      .join(' + ');
  }
  return `${row.packageSpecG}g × ${row.packageCount}袋`;
}

function syncRowsBackToStorage() {
  const toSave: FreshCartItem[] = recipeRows.value.map((r) => ({
    recipeId: r.recipeId,
    baseRecipeId: r.baseRecipeId,
    seriesId: r.seriesId || null,
    name: r.name,
    coverImageUrl: r.coverImageUrl,
    energyDensityKcalPerKg: r.energyDensityKcalPerKg,
    mode: r.mode,
    cycleDays: r.cycleDays,
    packagePlan: r.packagePlan,
    useBaselineEnergy: useBaselineEnergy.value,
    addedAt: Date.now(),
  }));
  saveFreshCart(toSave);
}

function recomputeRow(row: CartRecipeRow): CartRecipeRow {
  const safeMeals = mealsPerDay.value;
  const density = Math.max(400, Number(row.energyDensityKcalPerKg) || 1200);
  const dailyIntakeG = selectedDog.value
    ? Math.max(60, Math.round((dailyEnergyKcal.value / density) * 1000))
    : row.dailyIntakeG || 200;

  if (row.mode === 'custom') {
    const plan =
      row.packagePlan.length > 0
        ? row.packagePlan.map((p) => ({
            packageSpecG: parseCustomInputNumber(
              p.packageSpecG,
              100,
              30,
              MAX_CUSTOM_PACKAGE_SPEC_G,
            ),
            packageCount: parseCustomInputNumber(p.packageCount, 10, 1, 200),
          }))
        : [{ packageSpecG: 100, packageCount: 10 }];
    const quantityG = plan.reduce((s, p) => s + p.packageSpecG * p.packageCount, 0);
    const packageCount = plan.reduce((s, p) => s + p.packageCount, 0);
    return {
      ...row,
      dailyIntakeG,
      packagePlan: plan,
      packageSpecG: plan[0]!.packageSpecG,
      packageCount,
      quantityG,
    };
  }

  const packageSpecG = Math.max(30, Math.round(dailyIntakeG / safeMeals));
  const packageCount = safeMeals * row.cycleDays;
  return {
    ...row,
    dailyIntakeG,
    packageSpecG,
    packageCount,
    packagePlan: [{ packageSpecG, packageCount }],
    quantityG: packageSpecG * packageCount,
  };
}

function recomputeAllRowWeights() {
  recipeRows.value = recipeRows.value.map((r) => recomputeRow(r));
}

function buildEffectiveAllergenProfile(
  dog: any,
  apiProfile: DogAllergenProfile | null,
): DogAllergenProfile | null {
  const legacyFoodsText =
    typeof dog?.allergyFoods === 'string' ? dog.allergyFoods.trim() : '';
  const legacyTerms = legacyFoodsText
    ? legacyFoodsText
        .split(/[,，、;；\s]+/)
        .map((s: string) => s.trim())
        .filter((s: string) => s.length >= 2)
    : [];

  if (!apiProfile && legacyTerms.length === 0) return null;
  const base = apiProfile ?? {
    allergens: [],
    avoidedIngredientNames: [],
    confirmedIngredientNames: [],
    hasAnyAllergen: false,
  };
  const existingTerms = new Set(
    base.allergens.map((a) => a.allergen.trim().toLowerCase()),
  );
  const mergedAllergens = [...base.allergens];
  for (const term of legacyTerms) {
    if (!existingTerms.has(term.toLowerCase())) {
      mergedAllergens.push({
        allergen: term,
        certainty: 'CONFIRMED',
        source: 'DOG_PROFILE',
      });
      existingTerms.add(term.toLowerCase());
    }
  }
  return {
    allergens: mergedAllergens,
    avoidedIngredientNames: base.avoidedIngredientNames,
    confirmedIngredientNames: base.confirmedIngredientNames,
    hasAnyAllergen:
      base.hasAnyAllergen ||
      mergedAllergens.length > 0 ||
      base.avoidedIngredientNames.length > 0,
  };
}

function detectAllergyHits(
  dog: any,
  ingredientNames: string[],
  profile: DogAllergenProfile | null = selectedDogAllergenProfile.value,
): string[] {
  if (!dog || ingredientNames.length === 0) return [];
  const effectiveProfile = buildEffectiveAllergenProfile(dog, profile);
  if (!effectiveProfile || !effectiveProfile.hasAnyAllergen) return [];
  const match = matchRecipeAllergens(ingredientNames, effectiveProfile);
  if (!match.hasMatch) return [];
  return match.matchedIngredients.length > 0
    ? match.matchedIngredients
    : match.allergenNames;
}

function refreshAllRowAllergyHits() {
  recipeRows.value = recipeRows.value.map((row) => ({
    ...row,
    allergyHits: detectAllergyHits(
      selectedDog.value,
      row.ingredientNames || [],
      selectedDogAllergenProfile.value,
    ),
  }));
}

let allergenProfileLoadPromise: Promise<void> | null = null;

async function loadDogAllergenProfile(dogId: string) {
  const seq = ++allergenLoadToken;
  if (!dogId || !isLoggedIn.value) {
    selectedDogAllergenProfile.value = null;
    allergenProfileLoadPromise = null;
    refreshAllRowAllergyHits();
    return;
  }
  const task = (async () => {
    try {
      const res = await request<any>({
        url: `/dogs/${encodeURIComponent(dogId)}/allergen-profile`,
        method: 'GET',
        quiet: true,
        suppressErrorToast: true,
      });
      if (seq !== allergenLoadToken || selectedDogId.value !== dogId) return;
      selectedDogAllergenProfile.value =
        res?.code === 0 ? normalizeDogAllergenProfile(res.data) : null;
    } catch {
      if (seq !== allergenLoadToken) return;
      selectedDogAllergenProfile.value = null;
    }
    refreshAllRowAllergyHits();
  })();
  allergenProfileLoadPromise = task;
  await task;
  if (allergenProfileLoadPromise === task) {
    allergenProfileLoadPromise = null;
  }
}

function buildQuoteItemsPayload(): MultiRecipeQuoteItemInput[] {
  return recipeRows.value.map((r) => ({
    recipeId: r.recipeId,
    cycleDays: r.mode === 'custom' ? null : r.cycleDays,
    quantityG: r.quantityG,
    packageCount: r.packageCount,
    packageSpecG: r.packageSpecG,
    packagePlan: r.packagePlan.map((p) => ({
      packageSpecG: p.packageSpecG,
      packageCount: p.packageCount,
    })),
    useBaselineEnergy: useBaselineEnergy.value,
  }));
}

async function refreshQuote(allowResync = true) {
  const token = ++quoteToken;
  const requestDogId = selectedDogId.value;
  if (!requestDogId || recipeRows.value.length === 0) {
    quoteResult.value = null;
    quoting.value = false;
    return;
  }
  quoting.value = true;
  try {
    const res = await quoteMultiRecipeFreshFood({
      dogId: requestDogId,
      useBaselineEnergy: useBaselineEnergy.value,
      repurchaseOrderId: repurchaseOrderId.value,
      items: buildQuoteItemsPayload(),
    });
    if (
      !isQuoteResponseCurrent({
        responseToken: token,
        latestToken: quoteToken,
        requestDogId,
        currentDogId: selectedDogId.value,
      })
    ) {
      return;
    }
    if (res.code === 0 && res.data) {
      if (allowResync && Array.isArray(res.data.items)) {
        let needsResync = false;
        const safeMeals = mealsPerDay.value;
        for (const quoted of res.data.items) {
          const row = recipeRows.value.find((r) => r.recipeId === quoted.recipeId);
          if (!row || !quoted.dailyIntakeG || quoted.dailyIntakeG <= 0) continue;
          row.dailyIntakeG = Math.round(quoted.dailyIntakeG);
          if (row.mode === 'custom') continue;
          const authoritativeSpecG = Math.max(
            30,
            Math.round(quoted.dailyIntakeG / safeMeals),
          );
          if (Math.abs(authoritativeSpecG - row.packageSpecG) > 2) {
            row.packageSpecG = authoritativeSpecG;
            row.packageCount = row.cycleDays * safeMeals;
            row.packagePlan = [
              { packageSpecG: row.packageSpecG, packageCount: row.packageCount },
            ];
            row.quantityG = row.packageSpecG * row.packageCount;
            needsResync = true;
          }
        }
        if (needsResync) {
          syncRowsBackToStorage();
          await refreshQuote(false);
          return;
        }
      }
      quoteResult.value = res.data;
    } else {
      quoteResult.value = null;
    }
  } catch (error) {
    if (token === quoteToken) {
      console.error('[FreshCart] 报价失败:', error);
      quoteResult.value = null;
    }
  } finally {
    if (token === quoteToken) {
      quoting.value = false;
    }
  }
}

async function checkDogWeightPlan(dogId: string) {
  if (!dogId || !isLoggedIn.value) {
    hasWeightPlan.value = false;
    activeWeightPlanKcal.value = 0;
    return;
  }
  try {
    const res = await request<any>({
      url: `/dogs/${encodeURIComponent(dogId)}/weight-goal-plan`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    });
    const plan = res?.code === 0 ? res.data : null;
    const isActiveOrMaintenance = Boolean(
      plan &&
        plan.isApplied !== false &&
        (plan.status === 'ACTIVE' || plan.status === 'MAINTENANCE'),
    );
    hasWeightPlan.value = isActiveOrMaintenance;
    activeWeightPlanKcal.value = isActiveOrMaintenance
      ? Number(plan?.currentKcal || plan?.targetKcal || 0)
      : 0;
    if (isActiveOrMaintenance && recipeRows.value.length > 0 && !useBaselineEnergy.value) {
      recomputeAllRowWeights();
    }
  } catch {
    hasWeightPlan.value = false;
    activeWeightPlanKcal.value = 0;
  }
}

async function loadDogs(options: { silent?: boolean; preferredDogId?: string } = {}) {
  isLoggedIn.value = Boolean(getToken());
  if (!isLoggedIn.value) {
    dogs.value = [];
    selectedDogId.value = '';
    selectedDogAllergenProfile.value = null;
    dogPanelState.value = 'empty';
    return;
  }
  if (!options.silent) {
    dogPanelState.value = 'loading';
  }
  try {
    const res = await request<any[]>({
      url: '/dogs',
      method: 'GET',
      suppressErrorToast: true,
    });
    const list = Array.isArray(res.data) ? res.data : [];
    dogs.value = list;
    if (list.length === 0) {
      selectedDogId.value = '';
      selectedDogAllergenProfile.value = null;
      dogPanelState.value = 'empty';
      return;
    }
    const storedDogId = getSelectedCartDogId();
    const preferred = options.preferredDogId || storedDogId;
    if (preferred && list.some((d) => d.id === preferred)) {
      selectedDogId.value = preferred;
    } else if (!selectedDogId.value || !list.some((d) => d.id === selectedDogId.value)) {
      selectedDogId.value = list[0].id;
    }
    setSelectedCartDogId(selectedDogId.value);
    dogPanelState.value = 'ready';
    void checkDogWeightPlan(selectedDogId.value);
    void loadDogAllergenProfile(selectedDogId.value);
  } catch {
    if (!options.silent) {
      dogPanelState.value = 'error';
    }
  }
}

async function loadRecipesFromCart(preserveCurrentSpecs = false) {
  const token = ++recipeLoadToken;
  const targetDogId = selectedDogId.value;
  quoteToken += 1;
  quoteResult.value = null;
  quoting.value = false;
  loadingRecipes.value = true;

  try {
    const cartItems = getFreshCart();
    if (cartItems.length === 0) {
      recipeRows.value = [];
      recipesMatchedDogId.value = targetDogId;
      return;
    }
    if (!preserveCurrentSpecs && cartItems.some((it) => it.useBaselineEnergy === true)) {
      useBaselineEnergy.value = true;
    }

    const previousByBase = new Map(
      recipeRows.value.map((r) => [r.baseRecipeId, r]),
    );
    const rows: CartRecipeRow[] = [];

    for (const cItem of cartItems) {
      const baseId = cItem.baseRecipeId || cItem.recipeId;
      const prev = preserveCurrentSpecs ? previousByBase.get(baseId) : undefined;
      try {
        const queryData = targetDogId
          ? { dogId: targetDogId, manual: 'false' }
          : undefined;
        const res = await request<any>({
          url: `/recipes/${encodeURIComponent(baseId)}`,
          method: 'GET',
          data: queryData,
          quiet: true,
          suppressErrorToast: true,
        });
        if (token !== recipeLoadToken) return;
        if (res.code === 0 && res.data) {
          const ingredientNames = Array.isArray(res.data.items)
            ? res.data.items
                .map((it: any) => String(it?.name || it?.ingredient?.name || '').trim())
                .filter(Boolean)
            : [];
          const rowMode = prev?.mode || cItem.mode || 'cycle';
          const rowCycleDays = prev?.cycleDays || cItem.cycleDays || 7;
          const rowPlan =
            prev?.packagePlan && prev.packagePlan.length > 0
              ? prev.packagePlan
              : cItem.packagePlan && cItem.packagePlan.length > 0
                ? cItem.packagePlan
                : [{ packageSpecG: 100, packageCount: 10 }];
          const candidateRow = recomputeRow({
            baseRecipeId: String(res.data.recipeId || baseId),
            recipeId:
              res.data.selectedRecipeId ||
              res.data.recipeId ||
              res.data.id ||
              baseId,
            seriesId: res.data.seriesId || cItem.seriesId || null,
            name: res.data.name || cItem.name || baseId,
            coverImageUrl: res.data.coverImageUrl || cItem.coverImageUrl || null,
            energyDensityKcalPerKg:
              Number(res.data.energyDensityKcalPerKg) ||
              cItem.energyDensityKcalPerKg ||
              1200,
            mode: rowMode,
            cycleDays: rowCycleDays,
            packagePlan: rowPlan,
            dailyIntakeG: prev?.dailyIntakeG || 200,
            packageSpecG: rowPlan[0]!.packageSpecG,
            packageCount: rowPlan.reduce((s, p) => s + p.packageCount, 0),
            quantityG: rowPlan.reduce(
              (s, p) => s + p.packageSpecG * p.packageCount,
              0,
            ),
            selectedLifeStage: res.data.selectedLifeStage ?? null,
            selectedLifeStageLabel: res.data.selectedLifeStageLabel ?? null,
            lifeStageMatch: res.data.lifeStageMatch ?? null,
            ingredientNames,
            allergyHits: detectAllergyHits(selectedDog.value, ingredientNames),
          });
          const dupIdx = rows.findIndex(
            (existing) =>
              existing.recipeId === candidateRow.recipeId ||
              existing.baseRecipeId === candidateRow.baseRecipeId ||
              (Boolean(existing.seriesId) &&
                existing.seriesId === candidateRow.seriesId),
          );
          if (dupIdx >= 0) {
            if (candidateRow.mode === 'custom' || rows[dupIdx]!.mode !== 'custom') {
              rows[dupIdx] = candidateRow;
            }
          } else {
            rows.push(candidateRow);
          }
          continue;
        }
      } catch {
        // Fallback: keep row so backend quote flags unavailableItems gracefully
      }

      // 即使详情拉取失败也保留条目，让后端报价统一识别为已下架并引导清理
      const fallbackPlan =
        cItem.packagePlan && cItem.packagePlan.length > 0
          ? cItem.packagePlan
          : [{ packageSpecG: 100, packageCount: 10 }];
      rows.push(
        recomputeRow({
          baseRecipeId: baseId,
          recipeId: cItem.recipeId,
          name: cItem.name || baseId,
          coverImageUrl: cItem.coverImageUrl || null,
          energyDensityKcalPerKg: cItem.energyDensityKcalPerKg || 1200,
          mode: cItem.mode || 'cycle',
          cycleDays: cItem.cycleDays || 7,
          packagePlan: fallbackPlan,
          dailyIntakeG: 200,
          packageSpecG: fallbackPlan[0]!.packageSpecG,
          packageCount: fallbackPlan.reduce((s, p) => s + p.packageCount, 0),
          quantityG: fallbackPlan.reduce(
            (s, p) => s + p.packageSpecG * p.packageCount,
            0,
          ),
        }),
      );
    }

    if (token !== recipeLoadToken) return;
    recipeRows.value = rows;
    recipesMatchedDogId.value = targetDogId;
    syncRowsBackToStorage();
    if (targetDogId) {
      await refreshQuote();
    }
  } finally {
    if (token === recipeLoadToken) {
      loadingRecipes.value = false;
    }
  }
}

async function onSelectDog(dogId: string) {
  if (dogId === selectedDogId.value && recipesMatchedDogId.value === dogId) return;
  selectedDogId.value = dogId;
  setSelectedCartDogId(dogId);
  useBaselineEnergy.value = false;
  void checkDogWeightPlan(dogId);
  void loadDogAllergenProfile(dogId);
  await loadRecipesFromCart(true);
}

function toggleUseBaselineEnergy() {
  useBaselineEnergy.value = !useBaselineEnergy.value;
  recomputeAllRowWeights();
  syncRowsBackToStorage();
  void refreshQuote();
}

function setRowMode(index: number, mode: 'cycle' | 'custom') {
  const row = recipeRows.value[index];
  if (!row || row.mode === mode) return;
  row.mode = mode;
  if (mode === 'custom' && row.packagePlan.length === 0) {
    row.packagePlan = [
      {
        packageSpecG: Math.max(50, row.packageSpecG || 100),
        packageCount: Math.max(1, row.packageCount || 10),
      },
    ];
  }
  recipeRows.value[index] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function selectCycle(index: number, days: 7 | 15 | 30) {
  const row = recipeRows.value[index];
  if (!row || row.cycleDays === days) return;
  row.cycleDays = days;
  recipeRows.value[index] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function draftKey(rowIdx: number, planIdx: number): string {
  return `${rowIdx}:${planIdx}`;
}

function onPlanSpecInput(rowIdx: number, planIdx: number, event: any) {
  const key = draftKey(rowIdx, planIdx);
  pendingCustomDrafts[key] = {
    ...(pendingCustomDrafts[key] || {}),
    spec: String(event?.detail?.value ?? ''),
  };
}

function onPlanCountInput(rowIdx: number, planIdx: number, event: any) {
  const key = draftKey(rowIdx, planIdx);
  pendingCustomDrafts[key] = {
    ...(pendingCustomDrafts[key] || {}),
    count: String(event?.detail?.value ?? ''),
  };
}

function flushPendingCustomInputs(): boolean {
  const keys = Object.keys(pendingCustomDrafts);
  if (keys.length === 0) return false;
  let changed = false;
  for (const key of keys) {
    const draft = pendingCustomDrafts[key];
    delete pendingCustomDrafts[key];
    if (!draft) continue;
    const [rStr, pStr] = key.split(':');
    const rIdx = Number(rStr);
    const pIdx = Number(pStr);
    const row = recipeRows.value[rIdx];
    const pRow = row?.packagePlan?.[pIdx];
    if (!row || !pRow) continue;
    if (draft.spec !== undefined) {
      const nextSpec = parseCustomInputNumber(
        draft.spec,
        pRow.packageSpecG,
        30,
        MAX_CUSTOM_PACKAGE_SPEC_G,
      );
      if (nextSpec !== pRow.packageSpecG) {
        pRow.packageSpecG = nextSpec;
        changed = true;
      }
    }
    if (draft.count !== undefined) {
      const nextCount = parseCustomInputNumber(
        draft.count,
        pRow.packageCount,
        1,
        200,
      );
      if (nextCount !== pRow.packageCount) {
        pRow.packageCount = nextCount;
        changed = true;
      }
    }
    if (changed) {
      recipeRows.value[rIdx] = recomputeRow(row);
    }
  }
  if (changed) {
    syncRowsBackToStorage();
  }
  return changed;
}

function onPlanSpecBlur(rowIdx: number, planIdx: number, event: any) {
  delete pendingCustomDrafts[draftKey(rowIdx, planIdx)];
  const row = recipeRows.value[rowIdx];
  const pRow = row?.packagePlan?.[planIdx];
  if (!row || !pRow) return;
  pRow.packageSpecG = parseCustomInputNumber(
    event?.detail?.value,
    pRow.packageSpecG,
    30,
    MAX_CUSTOM_PACKAGE_SPEC_G,
  );
  recipeRows.value[rowIdx] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function onPlanCountBlur(rowIdx: number, planIdx: number, event: any) {
  delete pendingCustomDrafts[draftKey(rowIdx, planIdx)];
  const row = recipeRows.value[rowIdx];
  const pRow = row?.packagePlan?.[planIdx];
  if (!row || !pRow) return;
  pRow.packageCount = parseCustomInputNumber(
    event?.detail?.value,
    pRow.packageCount,
    1,
    200,
  );
  recipeRows.value[rowIdx] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function addCustomPlanRow(rowIdx: number) {
  const row = recipeRows.value[rowIdx];
  if (!row || row.packagePlan.length >= 6) return;
  row.packagePlan.push({
    packageSpecG: recommendedSpecG(row),
    packageCount: 5,
  });
  recipeRows.value[rowIdx] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function removeCustomPlanRow(rowIdx: number, planIdx: number) {
  const row = recipeRows.value[rowIdx];
  if (!row || row.packagePlan.length <= 1) return;
  row.packagePlan.splice(planIdx, 1);
  recipeRows.value[rowIdx] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function boostRowToMinWeight(rowIdx: number) {
  const row = recipeRows.value[rowIdx];
  if (!row) return;
  const minW = minOrderWeightG.value;
  // 优先看是否可以通过切换到 15 天或 30 天标准周期达标（还能享折扣！）
  if (row.mode === 'cycle') {
    const specG = recommendedSpecG(row);
    for (const days of [15, 30] as const) {
      if (specG * mealsPerDay.value * days >= minW) {
        row.cycleDays = days;
        recipeRows.value[rowIdx] = recomputeRow(row);
        syncRowsBackToStorage();
        void refreshQuote();
        return;
      }
    }
  }
  // 否则切自定义分装直接凑满 1000g
  const specG = Math.max(50, row.packageSpecG || recommendedSpecG(row));
  const neededCount = Math.ceil(minW / specG);
  row.mode = 'custom';
  row.packagePlan = [{ packageSpecG: specG, packageCount: neededCount }];
  recipeRows.value[rowIdx] = recomputeRow(row);
  syncRowsBackToStorage();
  void refreshQuote();
}

function removeRecipe(index: number) {
  const row = recipeRows.value[index];
  if (!row) return;
  const targetBaseRecipeId = row.baseRecipeId;
  const targetSeriesId = row.seriesId;
  const targetName = row.name || '该食谱';
  uni.showModal({
    title: '移除食谱',
    content: `确认从鲜食购物车中移除「${targetName}」吗？`,
    confirmText: '确认移除',
    confirmColor: '#c55a36',
    cancelText: '取消',
    success: (res) => {
      if (!res.confirm) return;
      const currentIndex = recipeRows.value.findIndex(
        (item) =>
          item.baseRecipeId === targetBaseRecipeId &&
          item.seriesId === targetSeriesId,
      );
      if (currentIndex === -1) return;
      const [removed] = recipeRows.value.splice(currentIndex, 1);
      if (!removed) return;
      removeFreshCartItem(removed.baseRecipeId, removed.seriesId);
      if (recipeRows.value.length > 0 && selectedDogId.value) {
        void refreshQuote();
      } else {
        quoteResult.value = null;
      }
    },
  });
}

function clearUnavailableItems() {
  const ids = unavailableItems.value.map((u) => u.recipeId);
  if (ids.length === 0) return;
  removeFreshCartItems(ids);
  recipeRows.value = recipeRows.value.filter(
    (r) => !ids.includes(r.recipeId) && !ids.includes(r.baseRecipeId),
  );
  if (recipeRows.value.length > 0 && selectedDogId.value) {
    void refreshQuote();
  } else {
    quoteResult.value = null;
  }
}

function goBrowseRecipes() {
  uni.switchTab({ url: '/pages/home/index' });
}

function goToRecipeDetail(recipeId: string) {
  uni.navigateTo({
    url: `/pages/recipe-detail/index?id=${encodeURIComponent(recipeId)}`,
  });
}

function goLogin() {
  uni.navigateTo({ url: '/pages/login/index' });
}

function goCreateDog() {
  uni.navigateTo({ url: '/pages/dog-profile/create' });
}

async function goCheckout() {
  if (proceedingCheckout.value) return;
  proceedingCheckout.value = true;
  try {
    const hadPendingEdits = flushPendingCustomInputs();
    if (hadPendingEdits || quoting.value) {
      await refreshQuote();
    }
    if (
      loadingRecipes.value ||
      quoting.value ||
      !selectedDogId.value ||
      recipesMatchedDogId.value !== selectedDogId.value ||
      !allRowsMeetMinWeight.value ||
      unavailableItems.value.length > 0 ||
      quoteResult.value?.parcelLimitExceeded ||
      !quoteResult.value?.minOrderMet ||
      !quoteResult.value?.snapshotId
    ) {
      return;
    }
    const dog = selectedDog.value;

    // 等待在途过敏档案加载完毕，防止弱网抢点跳过核查
    if (allergenProfileLoadPromise) {
      await allergenProfileLoadPromise;
    }

    // 1. 过敏原结算前二次确认
    const allergyRows = recipeRows.value.filter(
      (r) => r.allergyHits && r.allergyHits.length > 0,
    );
    if (allergyRows.length > 0) {
      const detailText = allergyRows
        .map((r) => `「${r.name}」含 ${r.allergyHits!.join('、')}`)
        .join('；');
      const okAllergy = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '过敏原确认',
          content: `购物车中有食谱含有「${dog?.name || '当前狗狗'}」过敏的食材：${detailText}。确认还要继续结算吗？`,
          confirmText: '确认继续',
          cancelText: '返回调整',
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!okAllergy) return;
    }

    // 2. 高风险生命阶段结算前二次确认
    const highRiskRows = recipeRows.value.filter(
      (r) => r.lifeStageMatch?.riskLevel === 'HIGH',
    );
    if (highRiskRows.length > 0) {
      const dishNames = highRiskRows.map((r) => r.name).join('、');
      const proceedNotice = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '生命阶段差异提醒',
          content: `以下食谱版本与「${dog?.name || '当前狗狗'}」年龄阶段差异较大：${dishNames}。接下来将逐道确认后继续结算。`,
          confirmText: '继续确认',
          cancelText: '返回调整',
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!proceedNotice) return;

      for (const row of highRiskRows) {
        const ok = await confirmLifeStageMismatch({
          recipeId: row.recipeId,
          dogId: selectedDogId.value,
          verdict: row.lifeStageMatch ?? null,
          source: 'order',
          dogName: dog?.name,
          currentVersionLabel: row.selectedLifeStageLabel || undefined,
        });
        if (!ok) return;
      }
    }

    if (!quoteResult.value?.snapshotId || recipesMatchedDogId.value !== selectedDogId.value) {
      return;
    }

    const first = recipeRows.value[0];
    const estimatedFeedDays = String(
      recipeRows.value.reduce((sum, r) => {
        if (r.mode === 'custom') {
          return sum + Math.max(1, Math.round(r.quantityG / Math.max(1, r.dailyIntakeG)));
        }
        return sum + r.cycleDays;
      }, 0),
    );
    const multiQuoteItems = buildQuoteItemsPayload();
    const cartRecipeIdByQuoteId: Record<string, string> = {};
    for (const r of recipeRows.value) {
      cartRecipeIdByQuoteId[r.recipeId] = r.baseRecipeId;
    }
    uni.setStorageSync('direct_buy_order_config', {
      orderKind: 'FRESH_FOOD',
      isMultiFresh: true,
      fromFreshCart: true,
      cartRecipeIds: recipeRows.value.map((r) => r.baseRecipeId),
      cartRecipeIdByQuoteId,
      snapshotId: quoteResult.value.snapshotId,
      dogId: selectedDogId.value,
      dogName: dog?.name || '',
      breedName: dog?.breedName || dog?.customBreedName || '',
      weightKg: dog?.currentWeightKg || undefined,
      mealsPerDay: mealsPerDay.value,
      useBaselineEnergy: useBaselineEnergy.value,
      repurchaseOrderId: repurchaseOrderId.value,
      recipeId: first?.recipeId || '',
      recipeName:
        recipeRows.value.length > 1
          ? `${first?.name || '鲜食'} 等${recipeRows.value.length}道`
          : first?.name || '',
      recipeCoverImage: first?.coverImageUrl || '',
      totalGrams: quoteResult.value.totalNetFoodWeightG,
      totalPackages: totalPacks.value,
      estimatedFeedDays,
      parcelCount: quoteResult.value.parcelCount || 1,
      multiItems: quoteResult.value.items,
      multiQuoteItems,
      originalAmountTotal: quoteResult.value.originalAmountTotal,
      amountProduct: quoteResult.value.amountProduct,
      amountShipping: quoteResult.value.amountShipping,
      amountTotal: quoteResult.value.amountTotal,
      discountAmount: quoteResult.value.totalDiscountAmount,
      allergyWarning:
        allergyRows.length > 0
          ? {
              dogName: dog?.name || '',
              summaryText: `本单部分食谱含有「${dog?.name || '当前狗狗'}」过敏的食材：${allergyRows
                .map((r) => `「${r.name}」（${r.allergyHits!.join('、')}）`)
                .join('；')}。`,
              items: allergyRows.map(
                (r) => `「${r.name}」含 ${r.allergyHits!.join('、')}`,
              ),
              confirmed: true,
            }
          : undefined,
    });

    uni.navigateTo({
      url: `/pages/checkout/index?mode=multiFreshBuy&snapshotId=${encodeURIComponent(
        quoteResult.value.snapshotId,
      )}`,
    });
  } finally {
    proceedingCheckout.value = false;
  }
}

onLoad(async (options: any) => {
  const preferredDogId = String(options?.dogId || '').trim() || undefined;
  if (options?.repurchaseOrderId) {
    repurchaseOrderId.value = String(options.repurchaseOrderId);
  }
  // 兼容试吃装转正购或外部链接传入 recipeIds，自动并入统一购物车
  const incomingIds = parseUniqueRecipeIds(String(options?.recipeIds || ''));
  if (incomingIds.length > 0) {
    importRecipesIntoFreshCart(
      incomingIds.map((id) => ({
        recipeId: id,
        baseRecipeId: id,
        name: '鲜食食谱',
        mode: 'cycle',
        cycleDays: 7,
        packagePlan: [],
      })),
    );
  }
  await loadDogs({ preferredDogId });
  await loadRecipesFromCart(false);
  initialLoadDone.value = true;
});

onShow(async () => {
  if (!initialLoadDone.value) return;
  const prevDogId = selectedDogId.value;
  await loadDogs({ silent: dogs.value.length > 0 });
  const currentCartIds = getFreshCart().map((c) => c.baseRecipeId || c.recipeId).join(',');
  const loadedIds = recipeRows.value.map((r) => r.baseRecipeId).join(',');
  if (
    prevDogId !== selectedDogId.value ||
    currentCartIds !== loadedIds ||
    (selectedDogId.value && !quoteResult.value && recipeRows.value.length > 0)
  ) {
    await loadRecipesFromCart(true);
  }
});
</script>

<style scoped>
.cart-page {
  min-height: 100vh;
  background: #f4f6f0;
  padding: 20rpx 24rpx 40rpx;
  box-sizing: border-box;
}

.section {
  background: #ffffff;
  border-radius: 22rpx;
  padding: 24rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 4rpx 16rpx rgba(26, 60, 47, 0.04);
}

.onboarding-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  background: #f2f7f4;
  border: 2rpx solid #d4e8dc;
  border-radius: 16rpx;
  padding: 20rpx 22rpx;
}

.onboarding-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.onboarding-title {
  font-size: 27rpx;
  font-weight: 600;
  color: #1a3c2f;
}

.onboarding-desc {
  font-size: 22rpx;
  color: #5b7267;
  line-height: 1.4;
}

.onboarding-btn {
  flex-shrink: 0;
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  background: #1a3c2f;
  color: #ffffff;
  font-size: 24rpx;
  font-weight: 600;
}

.dog-kcal-bar {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  background: #f5f7f1;
  border-radius: 14rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.kcal-left {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.kcal-label {
  font-size: 24rpx;
  color: #6b7280;
}

.kcal-value {
  font-size: 24rpx;
  font-weight: 600;
  color: #1a3c2f;
}

.baseline-toggle {
  align-self: flex-end;
}

.baseline-toggle-text {
  font-size: 22rpx;
  color: #2d6a4f;
  text-decoration: underline;
}

.warn-section {
  background: #fff7ed;
  border: 2rpx solid #fed7aa;
}

.warn-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8rpx;
}

.warn-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #9a3412;
}

.warn-action {
  font-size: 24rpx;
  font-weight: 600;
  color: #c2410c;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #ffedd5;
}

.warn-desc {
  font-size: 23rpx;
  color: #9a3412;
  line-height: 1.45;
}

.empty-cart-card {
  padding: 72rpx 36rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.empty-cart-icon {
  width: 96rpx;
  height: 96rpx;
  opacity: 0.7;
  margin-bottom: 20rpx;
}

.empty-cart-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #1f2937;
  margin-bottom: 10rpx;
}

.empty-cart-desc {
  font-size: 24rpx;
  color: #6b7280;
  line-height: 1.5;
  margin-bottom: 32rpx;
}

.empty-cart-btn {
  padding: 18rpx 52rpx;
  border-radius: 999rpx;
  background: #1a3c2f;
  color: #ffffff;
  font-size: 28rpx;
  font-weight: 600;
}

.section-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 20rpx;
}

.section-head-left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1f2937;
}

.section-sub {
  font-size: 22rpx;
  color: #6b7280;
}

.add-more-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #2d6a4f;
  padding: 8rpx 18rpx;
  background: #eef6f1;
  border-radius: 999rpx;
}

.loading-tip {
  padding: 36rpx 0;
  text-align: center;
  font-size: 25rpx;
  color: #6b7280;
}

.recipe-card {
  border: 2rpx solid #edf0e7;
  border-radius: 18rpx;
  padding: 20rpx;
  margin-bottom: 18rpx;
  background: #fcfdf9;
}

.recipe-card:last-child {
  margin-bottom: 0;
}

.recipe-top {
  display: flex;
  gap: 18rpx;
}

.recipe-thumb-wrap {
  width: 176rpx;
  height: 99rpx;
  aspect-ratio: 16 / 9;
  border-radius: 14rpx;
  overflow: hidden;
  background: #eef2e8;
  flex-shrink: 0;
}

.recipe-thumb {
  display: block;
  width: 100%;
  height: 100%;
}

.recipe-thumb-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 36rpx;
  font-weight: 700;
  color: #2d6a4f;
}

.recipe-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.recipe-name-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12rpx;
}

.recipe-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8rpx;
  flex: 1;
}

.recipe-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1f2937;
}

.stage-tag {
  font-size: 20rpx;
  color: #2d6a4f;
  background: #e7f4ec;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
}

.remove-btn {
  font-size: 23rpx;
  color: #9ca3af;
  padding: 4rpx 8rpx;
  flex-shrink: 0;
}

.recipe-meta {
  font-size: 23rpx;
  color: #6b7280;
  margin-top: 8rpx;
}

.risk-banner {
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
  background: #fff7ed;
  border: 2rpx solid #fed7aa;
}

.risk-banner--danger {
  background: #fef2f2;
  border-color: #fecaca;
}

.risk-text {
  font-size: 22rpx;
  color: #9a3412;
  line-height: 1.45;
}

.risk-banner--danger .risk-text {
  color: #b91c1c;
}

.mode-switch {
  display: flex;
  gap: 12rpx;
  margin-top: 16rpx;
}

.mode-chip {
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
  font-size: 23rpx;
  color: #4b5563;
  background: #eef1e8;
}

.mode-chip.active {
  background: #1a3c2f;
  color: #ffffff;
  font-weight: 600;
}

.cycle-row {
  display: flex;
  gap: 12rpx;
  margin-top: 14rpx;
}

.cycle-pill {
  flex: 1;
  padding: 14rpx 10rpx;
  border-radius: 14rpx;
  border: 2rpx solid #e5e7eb;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.cycle-pill.active {
  border-color: #2d6a4f;
  background: #eef7f2;
}

.cycle-days {
  font-size: 26rpx;
  font-weight: 600;
  color: #1f2937;
}

.cycle-pill.active .cycle-days {
  color: #1a3c2f;
}

.cycle-tag {
  font-size: 20rpx;
  color: #b45309;
  background: #fef3c7;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
}

.custom-plan-box {
  margin-top: 14rpx;
  background: #f5f7f1;
  border-radius: 14rpx;
  padding: 16rpx;
}

.custom-plan-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.custom-input-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  background: #ffffff;
  border: 2rpx solid #dde3d5;
  border-radius: 10rpx;
  padding: 8rpx 14rpx;
}

.custom-input {
  flex: 1;
  font-size: 26rpx;
  color: #1f2937;
  min-width: 60rpx;
}

.custom-unit {
  font-size: 22rpx;
  color: #6b7280;
  margin-left: 6rpx;
}

.custom-times {
  font-size: 26rpx;
  color: #6b7280;
}

.custom-row-del {
  font-size: 23rpx;
  color: #dc2626;
  padding: 8rpx 12rpx;
}

.custom-plan-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 4rpx;
}

.custom-add-row {
  font-size: 24rpx;
  font-weight: 600;
  color: #2d6a4f;
}

.custom-plan-hint {
  font-size: 20rpx;
  color: #9ca3af;
}

.underweight-bar {
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 12rpx;
  background: #fffbeb;
  border: 2rpx solid #fde68a;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12rpx;
}

.underweight-text {
  flex: 1;
  font-size: 22rpx;
  color: #92400e;
  line-height: 1.4;
}

.underweight-btn {
  flex-shrink: 0;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #d97706;
  color: #ffffff;
  font-size: 22rpx;
  font-weight: 600;
}

.recipe-summary {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 2rpx solid #edf0e7;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12rpx;
}

.summary-left {
  font-size: 23rpx;
  color: #4b5563;
}

.summary-price-wrap {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  flex-shrink: 0;
}

.dish-discount-badge {
  font-size: 20rpx;
  color: #b45309;
  background: #fef3c7;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
}

.dish-original-price {
  font-size: 22rpx;
  color: #9ca3af;
  text-decoration: line-through;
}

.summary-price {
  font-size: 30rpx;
  font-weight: 700;
  color: #1a3c2f;
}

.bill-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16rpx;
}

.packaging-pill {
  font-size: 21rpx;
  color: #2d6a4f;
  background: #eef6f1;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
}

.fee-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10rpx 0;
}

.fee-label-group {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.fee-label {
  font-size: 25rpx;
  color: #4b5563;
}

.mini-discount-tag {
  font-size: 19rpx;
  color: #b45309;
  background: #fef3c7;
  padding: 2rpx 8rpx;
  border-radius: 999rpx;
}

.fee-val {
  font-size: 26rpx;
  font-weight: 600;
  color: #1f2937;
}

.fee-val--discount {
  color: #d97706;
}

.fee-val--primary {
  color: #2d6a4f;
  font-weight: 500;
}

.fee-total-row {
  margin-top: 12rpx;
  padding-top: 16rpx;
  border-top: 2rpx solid #edf0e7;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.fee-total-label {
  font-size: 28rpx;
  font-weight: 600;
  color: #1f2937;
}

.fee-total-val {
  font-size: 36rpx;
  font-weight: 700;
  color: #1a3c2f;
}

.footer-space {
  height: 160rpx;
}

.footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  background: #ffffff;
  border-top: 2rpx solid #eaece4;
  padding: 18rpx 28rpx calc(18rpx + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  z-index: 90;
  box-shadow: 0 -6rpx 20rpx rgba(26, 60, 47, 0.06);
}

.footer-left {
  flex: 1;
  min-width: 0;
}

.footer-price-line {
  display: flex;
  align-items: baseline;
  gap: 10rpx;
}

.footer-total {
  font-size: 36rpx;
  font-weight: 700;
  color: #1a3c2f;
}

.footer-saved {
  font-size: 21rpx;
  color: #d97706;
}

.footer-sub {
  display: block;
  font-size: 21rpx;
  color: #6b7280;
  margin-top: 4rpx;
}

.submit-btn {
  flex-shrink: 0;
  min-width: 210rpx;
  text-align: center;
  padding: 22rpx 32rpx;
  border-radius: 999rpx;
  background: #1a3c2f;
  color: #ffffff;
  font-size: 28rpx;
  font-weight: 600;
}

.submit-btn.disabled {
  background: #cbd5cb;
  color: #ffffff;
}
</style>
