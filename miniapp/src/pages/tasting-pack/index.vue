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
          <text class="price-unit">/ 套（含 {{ pack.items.length }} 袋 × 100g）</text>
        </view>

        <view class="eta-bar">
          <text class="eta-label">发货时间</text>
          <text class="eta-value">{{ estimatedShippingText }}</text>
        </view>

        <view class="badges">
          <text class="badge">每道食谱 1 袋 × 100g</text>
          <text class="badge">免凑 1000g 起订量</text>
          <text class="badge">冷链合箱一次运费</text>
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
            <text class="dish-name">{{ dish.name }}</text>
            <text v-if="dish.mainIngredientsSummary" class="dish-point">{{
              dish.mainIngredientsSummary
            }}</text>
            <text v-else-if="dish.sellingPoint" class="dish-point">{{
              dish.sellingPoint
            }}</text>
          </view>
          <text class="dish-spec">100g ›</text>
        </view>
      </view>

      <view class="section">
        <view class="section-title">规格与保存</view>
        <view class="spec-row">
          <text class="spec-label">单套规格</text>
          <text class="spec-value"
            >{{ pack.items.length }} 袋 × 100g（共 {{ pack.totalNetWeightG }}g）</text
          >
        </view>
        <view class="spec-row">
          <text class="spec-label">保存方式</text>
          <text class="spec-value">-18℃ 冷冻，保质期 {{ pack.shelfLifeMonths || 6 }} 个月</text>
        </view>
      </view>

      <view class="section">
        <view class="section-title">购买套数</view>
        <view class="stepper">
          <view
            class="step-btn"
            :class="{ disabled: sets <= 1 }"
            @tap="changeSets(-1)"
            >−</view
          >
          <text class="step-value">{{ sets }}</text>
          <view
            class="step-btn"
            :class="{ disabled: sets >= maxSets }"
            @tap="changeSets(1)"
            >＋</view
          >
          <text class="step-hint">单笔最多 {{ maxSets }} 套</text>
        </view>
      </view>

      <view class="section total-section">
        <view class="spec-row">
          <text class="spec-label">商品金额</text>
          <text class="spec-value">¥{{ amountProduct }}</text>
        </view>
        <view class="spec-row">
          <text class="spec-label">冷链运费</text>
          <text class="spec-value">{{ shippingText }}</text>
        </view>
        <view class="spec-row total">
          <text class="spec-label">合计</text>
          <text class="total-value">¥{{ amountTotal }}</text>
        </view>
        <text class="total-tip">结算页确认收货地址后以实付金额为准</text>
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
          <text class="footer-sub">{{ sets }} 套 · {{ quote ? '含运费' : '运费结算时计算' }}</text>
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
        <view class="drawer-block">
          <text class="drawer-block-label">主要原料组成</text>
          <text class="drawer-block-text">
            {{ drawerDish.mainIngredientsSummary || drawerDish.sellingPoint || '精选天然鲜肉与当季蔬果，搭配精准营养补剂' }}
          </text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShareAppMessage, onShow } from '@dcloudio/uni-app';
import {
  fetchTastingPackDetail,
  formatEstimatedShippingText,
  quoteTastingPack,
  type TastingPack,
  type TastingPackDish,
} from '../../api/tastingPack';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue';
import { getRecipeShareImageUrl } from '../../utils/config';

const loading = ref(true);
const submitting = ref(false);
const errorMessage = ref('');
const pack = ref<TastingPack | null>(null);
const sets = ref(1);
const drawerDish = ref<TastingPackDish | null>(null);

const quote = ref<{
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  unitPrice: number;
  estimatedShippingDate: string;
  isShipsToday: boolean;
} | null>(null);

const unitPrice = computed(() => quote.value?.unitPrice ?? pack.value?.unitPrice ?? 0);
const maxSets = computed(() => pack.value?.maxSetsPerOrder || 10);
const amountProduct = computed(
  () =>
    quote.value?.amountProduct ??
    (pack.value ? round2(pack.value.unitPrice * sets.value) : 0),
);
const amountTotal = computed(
  () =>
    quote.value?.amountTotal ??
    (pack.value ? round2(pack.value.unitPrice * sets.value) : 0),
);
const shippingText = computed(() => {
  if (!quote.value) return '结算时计算';
  return quote.value.amountShipping > 0
    ? `¥${quote.value.amountShipping}`
    : '包邮';
});
const estimatedShippingDate = computed(
  () => quote.value?.estimatedShippingDate ?? pack.value?.estimatedShippingDate ?? '',
);
const isShipsToday = computed(
  () => quote.value?.isShipsToday ?? pack.value?.isShipsToday ?? false,
);
const estimatedShippingText = computed(() =>
  formatEstimatedShippingText(estimatedShippingDate.value, isShipsToday.value),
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
        try {
          await refreshQuote();
        } catch {
          quote.value = null;
        }
      } else {
        quote.value = null;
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
  const res = await quoteTastingPack({
    idOrCode: pack.value.code,
    sets: sets.value,
  });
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

async function changeSets(delta: number) {
  const next = sets.value + delta;
  if (next < 1 || next > maxSets.value) return;
  sets.value = next;
  if (hasAuthSession()) {
    try {
      await refreshQuote();
    } catch {
      quote.value = null;
    }
  }
}

onShow(() => {
  if (pack.value && hasAuthSession() && !quote.value) {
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

onShareAppMessage(() => ({
  title: pack.value
    ? `${pack.value.name} · 一单尝 ${pack.value.items.length} 种`
    : '鲜食试吃装',
  path: `/pages/tasting-pack/index?packId=${packCode}`,
}));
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

.stepper {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.step-btn {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #eef3e8;
  color: #1e3a2f;
  font-size: 36rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.step-btn.disabled {
  opacity: 0.35;
}

.step-value {
  font-size: 34rpx;
  min-width: 48rpx;
  text-align: center;
  color: #1e3a2f;
}

.step-hint {
  font-size: 22rpx;
  color: #8a8f86;
  margin-left: 8rpx;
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
  gap: 16rpx;
  box-shadow: 0 -4rpx 16rpx rgba(30, 58, 47, 0.06);
}

.footer-price {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.footer-amount {
  font-size: 38rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.footer-sub {
  font-size: 22rpx;
  color: #8a8f86;
}

.buy-btn {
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
</style>
