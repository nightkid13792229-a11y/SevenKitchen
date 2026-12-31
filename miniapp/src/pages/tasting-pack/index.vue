<template>
  <view class="page">
    <view v-if="loading" class="state">加载中…</view>

    <view v-else-if="!pack" class="state">
      <text class="state-title">{{ errorMessage || '试吃装不存在或已下架' }}</text>
      <view class="state-action" @tap="goList">看看其它试吃装</view>
    </view>

    <template v-else>
      <view v-if="pack.coverImageUrl" class="hero-wrap">
        <image
          class="hero"
          :src="pack.coverImageUrl"
          mode="aspectFill"
        />
      </view>

      <view class="section">
        <text class="name">{{ pack.name }}</text>
        <text v-if="pack.subtitle" class="subtitle">{{ pack.subtitle }}</text>

        <view class="price-row">
          <text class="price">¥{{ unitPrice }}</text>
          <text class="price-unit">/ 套（含 {{ singleSetTotalPacks }} 袋 × {{ packSpecG }}g）</text>
          <text class="free-ship-tag">顺丰冷链包邮</text>
        </view>

        <view class="eta-bar">
          <text class="eta-label">发货时间</text>
          <text class="eta-value">{{ estimatedShippingText }}</text>
        </view>

        <view class="badges">
          <text class="badge">每道食谱 {{ bagsPerRecipe }} 袋 × {{ packSpecG }}g</text>
          <text class="badge badge--gold">顺丰冷链包邮</text>
          <text class="badge">冷链合箱一次发出</text>
        </view>
      </view>

      <!-- 按狗狗核对过敏提醒（复用全站统一 DogContextPanel 狗狗选择器） -->
      <view v-if="dogsWithAllergens.length > 0" class="section allergy-check-section">
        <view class="allergy-dog-panel">
          <text class="allergy-dog-label">按狗狗核对</text>
          <DogContextPanel
            :dogs="allUserDogs"
            :selected-id="selectedAllergyDogId"
            state="ready"
            facts="none"
            :panel="false"
            :show-all-option="allUserDogs.length > 1"
            :show-add-chip="false"
            @select="onSelectAllergyDog"
          />
        </view>

        <view v-if="visibleConflictDishCount > 0" class="soft-allergy-alert">
          <view class="soft-allergy-alert__head">
            <text class="soft-alert-badge">!</text>
            <text class="soft-allergy-alert__title">
              本试吃装有 {{ visibleConflictDishCount }} 道含过敏食材
            </text>
          </view>
          <text class="soft-allergy-alert__body">
            已在下方标出涉及的菜品。如果是给家里其他狗狗选购，可以切换狗狗或确认后继续下单。
          </text>
          <view class="soft-allergy-alert__foot">
            <view class="soft-alert-outline-btn" @tap="goExcludeAllergenRecipes">
              <text class="soft-alert-outline-btn__text">查看不含{{ primaryAllergenLabel }}的单品食谱 ›</text>
            </view>
          </view>
        </view>

        <view v-else class="safe-allergy-bar">
          <text class="safe-allergy-bar__text">
            ✓ 本试吃装的菜品都不含所选狗狗过敏的食材，可安心选购
          </text>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">包含 {{ pack.items.length }} 道食谱</text>
          <text class="section-hint">点击食谱查看主要原料</text>
        </view>
        <view
          v-for="dish in pack.items"
          :key="dish.id"
          class="dish"
          :class="{ 'dish--allergy-hit': getDishAllergyHits(dish).length > 0 }"
          @tap="openDishDrawer(dish)"
        >
          <view class="dish-cover-wrap">
            <image
              v-if="dish.coverImageUrl"
              class="dish-cover"
              :src="dish.coverImageUrl"
              mode="aspectFill"
            />
          </view>
          <view class="dish-body">
            <view class="dish-title-row">
              <text class="dish-name">{{ dish.name }}</text>
              <text
                v-if="getDishAllergyHits(dish).length > 0"
                class="dish-allergy-tag dish-allergy-tag--hit"
              >含过敏原</text>
              <text
                v-else-if="dogsWithAllergens.length > 0"
                class="dish-allergy-tag dish-allergy-tag--safe"
              >可安心吃</text>
            </view>
            <text
              v-if="getDishAllergyHits(dish).length > 0"
              class="dish-allergy-detail"
            >{{ formatDishAllergyHitText(dish) }}</text>
            <text v-if="dish.mainIngredientsSummary" class="dish-point">{{
              dish.mainIngredientsSummary
            }}</text>
            <text v-else-if="dish.sellingPoint" class="dish-point">{{
              dish.sellingPoint
            }}</text>
          </view>
          <text class="dish-spec">{{ bagsPerRecipe }} 袋 × {{ packSpecG }}g ›</text>
        </view>
      </view>

      <view class="section">
        <view class="section-title">规格与保存</view>
        <view class="spec-row">
          <text class="spec-label">单套规格</text>
          <text class="spec-value"
            >每道 {{ bagsPerRecipe }} 袋 × {{ packSpecG }}g（共 {{ singleSetTotalPacks }} 袋 / {{ pack.totalNetWeightG }}g）</text
          >
        </view>
        <view class="spec-row">
          <text class="spec-label">保存方式</text>
          <text class="spec-value">-18℃ 冷冻，保质期 {{ pack.shelfLifeMonths || 6 }} 个月</text>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">选择套数</text>
          <text class="section-hint">默认 1 套（每道 {{ bagsPerRecipe }} 袋 × {{ packSpecG }}g）</text>
        </view>
        <view class="quick-sets-grid">
          <view
            v-for="opt in QUICK_SET_OPTIONS"
            :key="opt"
            class="quick-set-card"
            :class="{ 'is-active': sets === opt }"
            @tap="selectSets(opt)"
          >
            <text class="quick-set-title">{{ opt }} 套</text>
            <text class="quick-set-sub">每道 {{ bagsPerRecipe * opt }} 袋</text>
            <text class="quick-set-meta">共 {{ singleSetTotalPacks * opt }} 袋</text>
          </view>
        </view>
      </view>

      <view class="section total-section">
        <view class="spec-row">
          <text class="spec-label">配送方式</text>
          <text class="free-ship-value">顺丰冷链包邮</text>
        </view>
        <view class="spec-row total">
          <text class="spec-label">合计（{{ sets }} 套 · 共 {{ singleSetTotalPacks * sets }} 袋）</text>
          <text class="total-value">¥{{ amountTotal }}</text>
        </view>
        <text class="total-tip">价格已含保温箱与顺丰冷链邮费，无需另付运费</text>
      </view>

      <view class="footer-space" />

      <view class="footer">
        <CustomerServiceInlineButton
          class="customer-service-bottom-action"
          bar-icon
          source-type="GENERAL"
          :title="`【试吃装咨询】${pack.name}（¥${unitPrice}）`"
          :path="tastingPackServicePath"
          :staff-target="tastingPackStaffTarget"
          :image-url="getRecipeShareImageUrl(pack.coverImageUrl || '')"
        />
        <view class="footer-price">
          <text class="footer-amount">¥{{ amountTotal }}</text>
          <text class="footer-sub">{{ sets }} 套（共 {{ singleSetTotalPacks * sets }} 袋）· 顺丰冷链包邮</text>
        </view>
        <view
          class="buy-btn"
          :class="{ disabled: submitting }"
          @tap="buyNow"
        >
          {{ submitting ? '处理中…' : '立即购买' }}
        </view>
      </view>
    </template>

    <!-- 食谱原料预览抽屉 -->
    <view v-if="drawerDish" class="drawer-mask" @tap="drawerDish = null">
      <view class="drawer-panel" @tap.stop>
        <view class="drawer-header">
          <text class="drawer-title">{{ drawerDish.name }}</text>
          <text class="drawer-close" @tap="drawerDish = null">✕</text>
        </view>
        <view v-if="drawerDish.coverImageUrl" class="drawer-cover-wrap">
          <image
            class="drawer-cover"
            :src="drawerDish.coverImageUrl"
            mode="aspectFill"
          />
        </view>
        <view class="drawer-meta">
          <text v-if="drawerDish.energyDensityKcalPerKg" class="drawer-pill">
            能量密度 {{ Math.round(drawerDish.energyDensityKcalPerKg) }} kcal/kg
          </text>
          <text v-if="drawerDish.nutritionStandard" class="drawer-pill">
            {{ drawerDish.nutritionStandard }}
          </text>
          <text class="drawer-pill">试吃装 100g / 袋</text>
        </view>
        <view
          v-if="getDishAllergyHits(drawerDish).length > 0"
          class="drawer-allergy-notice"
        >
          <text class="drawer-allergy-notice__title">过敏原提醒</text>
          <text class="drawer-allergy-notice__text">
            {{ formatDishAllergyHitText(drawerDish) }}
          </text>
        </view>
        <view class="drawer-block">
          <text class="drawer-block-label">全部配料（含营养补剂）</text>
          <text class="drawer-block-text">
            {{
              drawerDish.ingredientNames && drawerDish.ingredientNames.length > 0
                ? drawerDish.ingredientNames.join('、')
                : drawerDish.mainIngredientsSummary ||
                  drawerDish.sellingPoint ||
                  '精选天然鲜肉与当季蔬果，搭配精准营养补剂'
            }}
          </text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShareAppMessage, onShow } from '@dcloudio/uni-app';
import { trackShareAction, trackTelemetryEvent } from '../../utils/telemetry';
import {
  fetchTastingPackDetail,
  formatEstimatedShippingText,
  previewTastingPack,
  quoteTastingPack,
  type TastingPack,
  type TastingPackDish,
} from '../../api/tastingPack';
import { resolveTastingPackShippingDisplay } from '../../utils/tasting-pack-helpers';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue';
import DogContextPanel from '../../components/dog/DogContextPanel.vue';
import { getRecipeShareImageUrl } from '../../utils/config';
import { dogApi } from '../../api/dogs';
import {
  confirmAllergyModal,
  isPlaceholderAllergen,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type CheckoutAllergyWarningPayload,
  type DogAllergenProfile,
} from '../../utils/dog-allergy-match';

interface DogWithAllergenProfile {
  id: string;
  name: string;
  avatarUrl?: string;
  profile: DogAllergenProfile;
}

interface DishDogAllergyHit {
  dogId: string;
  dogName: string;
  matchedIngredients: string[];
  allergenNames: string[];
}

const QUICK_SET_OPTIONS = [1, 2, 3] as const;

const loading = ref(true);
const submitting = ref(false);
const errorMessage = ref('');
const pack = ref<TastingPack | null>(null);
const sets = ref<number>(1);
let quoteReqToken = 0;
const drawerDish = ref<TastingPackDish | null>(null);
const allUserDogs = ref<DogWithAllergenProfile[]>([]);
const dogsWithAllergens = computed(() =>
  allUserDogs.value.filter((d) => d.profile.hasAnyAllergen),
);
const selectedAllergyDogId = ref<string>('all');
let dogProfilesLoadPromise: Promise<void> | null = null;

const quote = ref<{
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  unitPrice: number;
  estimatedShippingDate: string;
  isShipsToday: boolean;
} | null>(null);

const unitPrice = computed(() => quote.value?.unitPrice ?? pack.value?.unitPrice ?? 0);
const bagsPerRecipe = computed(() =>
  Math.max(1, Number(pack.value?.bagsPerRecipe) || 2),
);
const packSpecG = computed(() =>
  Math.max(1, Number(pack.value?.packSpecG) || 100),
);
const singleSetTotalPacks = computed(() =>
  Math.max(
    1,
    Number(pack.value?.totalPacks) ||
      (pack.value?.items?.length || 0) * bagsPerRecipe.value,
  ),
);
const amountTotal = computed(
  () =>
    quote.value?.amountTotal ??
    (pack.value ? round2(pack.value.unitPrice * sets.value) : 0),
);
const estimatedShippingDate = computed(
  () => quote.value?.estimatedShippingDate ?? pack.value?.estimatedShippingDate ?? '',
);
const isShipsToday = computed(
  () => quote.value?.isShipsToday ?? pack.value?.isShipsToday ?? false,
);
const estimatedShippingText = computed(() =>
  resolveTastingPackShippingDisplay({
    sets: sets.value,
    hasQuote: Boolean(quote.value),
    quoteShippingDate: quote.value?.estimatedShippingDate,
    quoteIsShipsToday: quote.value?.isShipsToday,
    packShippingDate: pack.value?.estimatedShippingDate,
    packIsShipsToday: pack.value?.isShipsToday,
    formatText: formatEstimatedShippingText,
  }),
);
const tastingPackServicePath = computed(() =>
  pack.value?.code
    ? `/pages/tasting-pack/index?packId=${encodeURIComponent(pack.value.code)}`
    : '/pages/tasting-pack/list',
);
const tastingPackStaffTarget = computed(() =>
  pack.value?.code
    ? `pages/tasting-pack/index?packId=${encodeURIComponent(pack.value.code)}`
    : 'pages/tasting-pack/list',
);

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function hasAuthSession(): boolean {
  return Boolean(uni.getStorageSync('customer_id') || uni.getStorageSync('token'));
}

function getDishIngredientsForMatch(dish: TastingPackDish): string[] {
  if (Array.isArray(dish.ingredientNames) && dish.ingredientNames.length > 0) {
    return dish.ingredientNames;
  }
  return String(dish.mainIngredientsSummary || '')
    .split(/[、,，/]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

const activeDogsForDisplay = computed(() => {
  if (selectedAllergyDogId.value === 'all') return allUserDogs.value;
  return allUserDogs.value.filter((d) => d.id === selectedAllergyDogId.value);
});

function computeDishHitsForDogs(
  dish: TastingPackDish,
  dogs: DogWithAllergenProfile[],
): DishDogAllergyHit[] {
  const names = getDishIngredientsForMatch(dish);
  if (names.length === 0 || dogs.length === 0) return [];
  const hits: DishDogAllergyHit[] = [];
  for (const dog of dogs) {
    const res = matchRecipeAllergens(names, dog.profile);
    if (res.hasMatch) {
      hits.push({
        dogId: dog.id,
        dogName: dog.name,
        matchedIngredients: res.matchedIngredients,
        allergenNames: res.allergenNames,
      });
    }
  }
  return hits;
}

function getDishAllergyHits(dish: TastingPackDish): DishDogAllergyHit[] {
  return computeDishHitsForDogs(dish, activeDogsForDisplay.value);
}

function formatDishAllergyHitText(dish: TastingPackDish): string {
  const hits = getDishAllergyHits(dish);
  return hits
    .map((h) => `${h.dogName}：含 ${h.matchedIngredients.join('、')}`)
    .join('；');
}

const visibleConflictDishCount = computed(() => {
  if (!pack.value) return 0;
  return pack.value.items.filter((d) => getDishAllergyHits(d).length > 0).length;
});

const primaryAllergenLabel = computed(() => {
  // U-3 修复：优先取本试吃装实际撞上的过敏食材/过敏原名，不再盲取档案前两个无关词
  const conflictNames: string[] = [];
  if (pack.value) {
    for (const dish of pack.value.items) {
      const hits = getDishAllergyHits(dish);
      for (const hit of hits) {
        for (const name of hit.allergenNames.length > 0
          ? hit.allergenNames
          : hit.matchedIngredients) {
          if (name && !isPlaceholderAllergen(name) && !conflictNames.includes(name)) {
            conflictNames.push(name);
          }
        }
      }
    }
  }
  if (conflictNames.length > 0) {
    return conflictNames.slice(0, 2).join('、');
  }
  const names: string[] = [];
  for (const dog of activeDogsForDisplay.value) {
    for (const entry of dog.profile.allergens) {
      if (String(entry.certainty || '').toUpperCase() === 'RULED_OUT') continue;
      const label = entry.standardName || entry.allergen;
      if (label && !isPlaceholderAllergen(label) && !names.includes(label)) {
        names.push(label);
      }
    }
  }
  return names.slice(0, 2).join('、') || '过敏食材';
});

function onSelectAllergyDog(dogId: string) {
  selectedAllergyDogId.value = dogId;
}

async function loadDogAllergenProfiles() {
  if (!hasAuthSession()) {
    allUserDogs.value = [];
    return;
  }
  const task = (async () => {
    try {
      const res: any = await dogApi.list();
      const list: any[] = res?.code === 0 && Array.isArray(res?.data) ? res.data : [];
      if (list.length === 0) {
        allUserDogs.value = [];
        return;
      }
      const profiles = await Promise.all(
        list.map(async (dog) => {
          const emptyProfile: DogAllergenProfile = {
            allergens: [],
            avoidedIngredientNames: [],
            confirmedIngredientNames: [],
            hasAnyAllergen: false,
          };
          try {
            const pRes: any = await dogApi.allergenProfile(dog.id);
            const normalized =
              pRes?.code === 0 ? normalizeDogAllergenProfile(pRes.data) : null;
            return {
              id: String(dog.id),
              name: String(dog.name || '狗狗'),
              avatarUrl: dog.avatarUrl || undefined,
              profile: normalized ?? emptyProfile,
            };
          } catch {
            return {
              id: String(dog.id),
              name: String(dog.name || '狗狗'),
              avatarUrl: dog.avatarUrl || undefined,
              profile: emptyProfile,
            };
          }
        }),
      );
      allUserDogs.value = profiles;
      if (allUserDogs.value.length === 1) {
        selectedAllergyDogId.value = allUserDogs.value[0].id;
      } else if (
        selectedAllergyDogId.value !== 'all' &&
        !allUserDogs.value.some((d) => d.id === selectedAllergyDogId.value)
      ) {
        selectedAllergyDogId.value = 'all';
      }
    } catch {
      // 过敏读取失败不阻塞试吃装浏览
    }
  })();
  dogProfilesLoadPromise = task;
  await task;
  if (dogProfilesLoadPromise === task) {
    dogProfilesLoadPromise = null;
  }
}

function goExcludeAllergenRecipes() {
  trackTelemetryEvent({
    eventType: 'FRICTION',
    eventName: 'tasting_allergy_exclude_tap',
    funnelKey: 'tasting_pack',
    properties: { conflictDishCount: visibleConflictDishCount.value },
  });
  const terms = Array.from(
    new Set(
      activeDogsForDisplay.value.flatMap((d) => [
        ...d.profile.avoidedIngredientNames,
        ...d.profile.allergens
          .filter((e) => String(e.certainty || '').toUpperCase() !== 'RULED_OUT')
          .map((e) => e.standardName || e.allergen),
      ]),
    ),
  ).filter(Boolean);
  if (terms.length > 0) {
    try {
      uni.setStorageSync('home_pending_avoid_allergen_filter', {
        terms,
        label: primaryAllergenLabel.value,
      });
    } catch {
      // ignore storage error
    }
  }
  uni.switchTab({
    url: '/pages/home/index',
    fail: () => uni.reLaunch({ url: '/pages/home/index' }),
  });
}

function openDishDrawer(dish: TastingPackDish) {
  drawerDish.value = dish;
}

let packCode = '';

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await fetchTastingPackDetail(packCode);
    if (res.code === 0 && res.data?.pack) {
      pack.value = res.data.pack;
      if (hasAuthSession()) {
        void loadDogAllergenProfiles();
      }
      if (sets.value > 1) {
        try {
          await refreshQuote();
        } catch {
          quote.value = null;
        }
      } else {
        quote.value = {
          amountProduct: res.data.pack.unitPrice,
          amountShipping: 0,
          amountTotal: res.data.pack.unitPrice,
          unitPrice: res.data.pack.unitPrice,
          estimatedShippingDate: res.data.pack.estimatedShippingDate,
          isShipsToday: res.data.pack.isShipsToday,
        };
      }
    } else {
      pack.value = null;
      errorMessage.value = res.message || '试吃装不存在或已下架';
    }
  } catch (error: any) {
    console.error('[TastingPackDetail] 加载失败:', error);
    pack.value = null;
    errorMessage.value = error?.message || '加载失败，请稍后再试';
  } finally {
    loading.value = false;
  }
}

async function refreshQuote() {
  if (!pack.value) return;
  const token = ++quoteReqToken;
  const targetSets = sets.value;
  // 使用免快照轻量预览接口：游客与已登录顾客切换套数都能实时看到准确预计发货日，不写废快照
  const res = await previewTastingPack({
    idOrCode: pack.value.code,
    sets: targetSets,
  });
  if (token !== quoteReqToken || sets.value !== targetSets) return;
  if (res.code !== 0 || !res.data) {
    quote.value = null;
    errorMessage.value = res.message || '暂时无法报价，请稍后再试';
    return;
  }
  errorMessage.value = '';
  quote.value = {
    amountProduct: res.data.amountProduct,
    amountShipping: res.data.amountShipping,
    amountTotal: res.data.amountTotal,
    unitPrice: res.data.unitPrice,
    estimatedShippingDate: res.data.estimatedShippingDate,
    isShipsToday: res.data.isShipsToday,
  };
}

async function selectSets(nextSets: number) {
  if (!QUICK_SET_OPTIONS.includes(nextSets as (typeof QUICK_SET_OPTIONS)[number])) {
    return;
  }
  if (sets.value === nextSets) return;
  sets.value = nextSets;
  try {
    await refreshQuote();
  } catch {
    quote.value = null;
  }
}

onShow(() => {
  if (hasAuthSession()) {
    void loadDogAllergenProfiles();
  }
  if (pack.value && !quote.value) {
    void refreshQuote().catch(() => {
      // 静默失败，用户点立即购买时仍会重试
    });
  }
});

async function buyNow() {
  if (!pack.value || submitting.value) return;

  if (!uni.getStorageSync('customer_id') && !uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login/index' });
    return;
  }

  // 等待在途过敏档案加载完毕，避免弱网下抢点跳过核查
  if (dogProfilesLoadPromise) {
    await dogProfilesLoadPromise;
  } else if (hasAuthSession() && allUserDogs.value.length === 0) {
    await loadDogAllergenProfiles();
  }

  // P0-2 + 决议 1 + H-2 修复：严格按顾客当前选中的核对范围（全部狗狗 / 指定某只狗）核对过敏原
  const targetDogs = activeDogsForDisplay.value;
  const conflictLines: string[] = [];
  for (const dish of pack.value.items) {
    const hits = computeDishHitsForDogs(dish, targetDogs);
    if (hits.length > 0) {
      const detail = hits
        .map((h) => `${h.dogName}（含 ${h.matchedIngredients.join('、')}）`)
        .join('、');
      conflictLines.push(`「${dish.name}」：${detail}`);
    }
  }

  if (conflictLines.length > 0) {
    const okAllergy = await confirmAllergyModal({
      title: '试吃装过敏提醒',
      content: `本试吃装中部分菜品含有狗狗过敏的食材：${conflictLines.join('；')}。确认还要继续购买吗？`,
      confirmText: '确认继续',
      cancelText: '返回调整',
    });
    trackTelemetryEvent({
      eventType: okAllergy ? 'FUNNEL_STEP' : 'FRICTION',
      eventName: 'tasting_allergy_alert_shown',
      funnelKey: 'tasting_pack',
      properties: {
        conflictCount: conflictLines.length,
        decision: okAllergy ? 'continue' : 'cancel',
      },
    });
    if (!okAllergy) return;
  }

  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'tasting_pack_tap_buy',
    funnelKey: 'tasting_pack',
    properties: {
      packCode: pack.value.code,
      sets: sets.value,
      hadAllergyConflict: conflictLines.length > 0,
    },
  });

  submitting.value = true;
  try {
    const res = await quoteTastingPack({
      idOrCode: pack.value.code,
      sets: sets.value,
    });
    if (res.code !== 0 || !res.data?.snapshotId) {
      uni.showToast({
        title: res.message || '暂时无法下单，请稍后再试',
        icon: 'none',
      });
      return;
    }

    const allergyWarning: CheckoutAllergyWarningPayload | undefined =
      conflictLines.length > 0
        ? {
            summaryText: `本试吃装含过敏食材：${conflictLines.join('；')}。`,
            items: conflictLines,
            confirmed: true,
          }
        : undefined;

    uni.setStorageSync('direct_buy_order_config', {
      orderKind: 'TASTING_PACK',
      snapshotId: res.data.snapshotId,
      tastingPackId: pack.value.id,
      tastingPackCode: pack.value.code,
      recipeName: pack.value.name,
      recipeCoverImage: pack.value.coverImageUrl || '',
      totalGrams: pack.value.totalNetWeightG * res.data.sets,
      totalPackages: pack.value.totalPacks * res.data.sets,
      sets: res.data.sets,
      maxSetsPerOrder:
        res.data.maxSetsPerOrder || pack.value.maxSetsPerOrder || 10,
      packSpecG: pack.value.packSpecG || 100,
      estimatedShippingDate: res.data.estimatedShippingDate,
      isShipsToday: res.data.isShipsToday,
      allergyChecked: true,
      selectedAllergyDogId: selectedAllergyDogId.value || 'all',
      allergyWarning: allergyWarning ?? null,
      packagePlan: [
        {
          packageSpecG: pack.value.packSpecG || 100,
          packageCount: pack.value.totalPacks * res.data.sets,
        },
      ],
      amountProduct: res.data.amountProduct,
      amountShipping: res.data.amountShipping,
      amountTotal: res.data.amountTotal,
    });

    uni.navigateTo({
      url: `/pages/checkout/index?mode=stockBuy&snapshotId=${encodeURIComponent(
        res.data.snapshotId,
      )}`,
    });
  } finally {
    submitting.value = false;
  }
}

function goList() {
  uni.redirectTo({ url: '/pages/tasting-pack/list' });
}

onLoad((options: any) => {
  packCode = String(options?.packId || options?.code || '');
  if (!packCode) {
    loading.value = false;
    errorMessage.value = '缺少试吃装信息';
    return;
  }
  load();
});

onShareAppMessage(() => {
  trackShareAction('app_message', 'pages/tasting-pack/index', {
    packCode: packCode || undefined,
  });
  return {
    title: pack.value
      ? `${pack.value.name} · 一单尝 ${pack.value.items.length} 种`
      : '鲜食试吃装',
    path: `/pages/tasting-pack/index?packId=${packCode}`,
  };
});
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f0f3e9;
  padding-bottom: 40rpx;
  box-sizing: border-box;
}

.state {
  padding: 200rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24rpx;
}

.state-title {
  font-size: 30rpx;
  color: #6b7269;
}

.state-action {
  font-size: 28rpx;
  color: #1e3a2f;
  border: 2rpx solid #1e3a2f;
  border-radius: 40rpx;
  padding: 14rpx 40rpx;
}

.hero-wrap {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #e8ece2;
  overflow: hidden;
}

.hero {
  width: 100%;
  height: 100%;
  display: block;
}

.section {
  background: #ffffff;
  margin: 20rpx 24rpx;
  border-radius: 20rpx;
  padding: 28rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.name {
  font-size: 38rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.subtitle {
  font-size: 26rpx;
  color: #6b7269;
}

.price-row {
  display: flex;
  align-items: baseline;
  gap: 10rpx;
}

.price {
  font-size: 48rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.price-unit {
  font-size: 24rpx;
  color: #8a8f86;
}

.free-ship-tag {
  margin-left: auto;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 600;
}

.free-ship-value {
  font-size: 26rpx;
  font-weight: 600;
  color: #2f6f4e;
}

.badge--gold {
  background: #f6efe0;
  color: #7a5c28;
}

.allergy-dog-panel {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.eta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 20rpx;
  background: #f6f8f2;
  border-radius: 12rpx;
}

.eta-label {
  font-size: 24rpx;
  color: #6b7269;
}

.eta-value {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.badge {
  font-size: 22rpx;
  color: #1e3a2f;
  background: #eef3e8;
  border-radius: 8rpx;
  padding: 6rpx 14rpx;
}

.section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.section-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.section-hint {
  font-size: 22rpx;
  color: #8a8f86;
}

.dish {
  display: flex;
  gap: 18rpx;
  align-items: center;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #f0f2ec;
}

.dish:last-child {
  border-bottom: none;
}

.dish-cover-wrap {
  width: 144rpx;
  aspect-ratio: 16 / 9;
  border-radius: 10rpx;
  background: #e8ece2;
  overflow: hidden;
  flex-shrink: 0;
}

.dish-cover {
  width: 100%;
  height: 100%;
  display: block;
}

.dish-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.dish-name {
  font-size: 28rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.dish-point {
  font-size: 22rpx;
  color: #8a8f86;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dish-spec {
  font-size: 24rpx;
  color: #6b7269;
  flex-shrink: 0;
}

.spec-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.spec-label {
  font-size: 26rpx;
  color: #8a8f86;
}

.spec-value {
  font-size: 26rpx;
  color: #1e3a2f;
}

.quick-sets-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16rpx;
}

.quick-set-card {
  border: 2rpx solid #e3e8e0;
  border-radius: 16rpx;
  background: #ffffff;
  padding: 20rpx 12rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
  box-sizing: border-box;
}

.quick-set-card.is-active {
  border-color: #1e3a2f;
  background: #f2f6f3;
}

.quick-set-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.quick-set-sub {
  font-size: 22rpx;
  color: #4f6359;
  font-weight: 500;
}

.quick-set-meta {
  font-size: 20rpx;
  color: #8a8f86;
}

.quick-set-card.is-active .quick-set-sub,
.quick-set-card.is-active .quick-set-meta {
  color: #1e3a2f;
}

.total-section .total {
  border-top: 1rpx solid #f0f2ec;
  padding-top: 16rpx;
}

.total-value {
  font-size: 36rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.total-tip {
  font-size: 22rpx;
  color: #a8ada4;
}

.footer-space {
  height: 140rpx;
}

.footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  background: #ffffff;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 20rpx;
  box-shadow: 0 -4rpx 16rpx rgba(30, 58, 47, 0.06);
}

.footer-price {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
}

.footer-amount {
  font-size: 38rpx;
  font-weight: 700;
  line-height: 1.15;
  color: #1e3a2f;
}

.footer-sub {
  max-width: 100%;
  margin-top: 4rpx;
  font-size: 22rpx;
  line-height: 1.25;
  color: #8a8f86;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.buy-btn {
  flex-shrink: 0;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 30rpx;
  border-radius: 44rpx;
  padding: 20rpx 64rpx;
}

.buy-btn.disabled {
  opacity: 0.45;
}

.drawer-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 999;
  display: flex;
  align-items: flex-end;
}

.drawer-panel {
  width: 100%;
  background: #ffffff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 28rpx 28rpx calc(36rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.drawer-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.drawer-close {
  font-size: 34rpx;
  color: #8a8f86;
  padding: 4rpx 12rpx;
}

.drawer-cover-wrap {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 16rpx;
  overflow: hidden;
  background: #e8ece2;
}

.drawer-cover {
  width: 100%;
  height: 100%;
  display: block;
}

.drawer-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.drawer-pill {
  font-size: 22rpx;
  color: #1e3a2f;
  background: #eef3e8;
  padding: 6rpx 14rpx;
  border-radius: 8rpx;
}

.drawer-block {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.drawer-block-label {
  font-size: 24rpx;
  color: #8a8f86;
}

.drawer-block-text {
  font-size: 26rpx;
  color: #26261f;
  line-height: 1.6;
}

/* 过敏原提醒与逐道标红样式 */
.allergy-check-section {
  gap: 16rpx;
}

.allergy-dog-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
  flex-wrap: wrap;
}

.allergy-dog-label {
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
}

.allergy-dog-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.allergy-dog-pill {
  font-size: 22rpx;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: #f6f7f1;
  color: #6b6653;
  border: 1rpx solid #e5e8d4;
}

.allergy-dog-pill.is-active {
  background: #1e3a2f;
  color: #fbfcf7;
  border-color: #1e3a2f;
  font-weight: 600;
}

.soft-allergy-alert {
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.soft-allergy-alert__head {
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
  flex-shrink: 0;
}

.soft-allergy-alert__title {
  font-size: 26rpx;
  font-weight: 700;
  color: #9c4531;
}

.soft-allergy-alert__body {
  padding-left: 42rpx;
  font-size: 23rpx;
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

.safe-allergy-bar {
  padding: 16rpx 20rpx;
  border-radius: 14rpx;
  background: #e9f5ee;
  border: 1rpx solid #c4e3d0;
}

.safe-allergy-bar__text {
  font-size: 23rpx;
  color: #0f6b43;
  font-weight: 600;
}

.dish--allergy-hit {
  background: #fdf8f6;
  border-radius: 14rpx;
  padding: 14rpx 12rpx;
  border: 1rpx solid #e7cfc6;
}

.dish-title-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.dish-allergy-tag {
  font-size: 20rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-weight: 600;
}

.dish-allergy-tag--hit {
  background: #fbeceb;
  color: #a63d33;
  border: 1rpx solid #e6b7b0;
}

.dish-allergy-tag--safe {
  background: #e9f5ee;
  color: #0f6b43;
  border: 1rpx solid #c4e3d0;
}

.dish-allergy-detail {
  font-size: 22rpx;
  color: #9c4531;
  font-weight: 600;
  line-height: 1.45;
}

.drawer-allergy-notice {
  margin-bottom: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background: #fbf4f1;
  border: 1rpx solid #e7cfc6;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.drawer-allergy-notice__title {
  font-size: 24rpx;
  font-weight: 700;
  color: #9c4531;
}

.drawer-allergy-notice__text {
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.5;
}
</style>
