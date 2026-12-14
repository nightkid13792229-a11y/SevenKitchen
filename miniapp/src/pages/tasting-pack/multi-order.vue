<template>
  <view class="page">
    <!-- 顶部选狗 -->
    <view class="section">
      <DogContextPanel
        :dogs="dogs"
        :selected-id="selectedDogId"
        :state="dogPanelState"
        :unauthenticated="!isLoggedIn"
        facts="none"
        :panel="true"
        :show-add-chip="true"
        @select="onSelectDog"
        @retry="loadDogs"
        @login="goLogin"
        @create-dog="goCreateDog"
      />
      <view v-if="selectedDog" class="dog-kcal-bar">
        <text class="kcal-label">每日推荐总热量</text>
        <text class="kcal-value">
          {{ dailyEnergyKcal }} kcal/天 · 每日 {{ mealsPerDay }} 餐
        </text>
      </view>
    </view>

    <!-- 选中的多道食谱列表 -->
    <view class="section">
      <view class="section-head">
        <text class="section-title">已选 {{ recipeRows.length }} 道食谱（轮换吃）</text>
        <text class="section-sub">每道按各自能量密度独立算每袋克重</text>
      </view>

      <view v-if="loadingRecipes" class="empty-tip">正在加载食谱信息…</view>
      <view v-else-if="recipeRows.length === 0" class="empty-tip">
        暂未选择可预定的食谱，请返回重新勾选
      </view>

      <view
        v-for="(row, idx) in recipeRows"
        :key="row.recipeId"
        class="recipe-card"
      >
        <view class="recipe-top">
          <view class="recipe-thumb-wrap">
            <image
              v-if="row.coverImageUrl"
              class="recipe-thumb"
              :src="row.coverImageUrl"
              mode="aspectFill"
            />
          </view>
          <view class="recipe-info">
            <view class="recipe-name-row">
              <text class="recipe-name">{{ row.name }}</text>
              <text
                v-if="recipeRows.length > 1"
                class="remove-btn"
                @tap="removeRecipe(idx)"
              >移除</text>
            </view>
            <text class="recipe-meta">
              约 {{ row.dailyIntakeG }}g/天 · 每餐 {{ row.packageSpecG }}g（{{ row.energyDensityKcalPerKg }} kcal/kg）
            </text>
          </view>
        </view>

        <!-- 单道独立周期档位（15天 98折 / 30天 95折 仅作用于该道自身） -->
        <view class="cycle-row">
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

        <view class="recipe-summary">
          <text class="summary-left">
            共 {{ row.packageCount }} 袋 × {{ row.packageSpecG }}g = {{ row.quantityG }}g
          </text>
          <text v-if="quoteItemByRecipeId[row.recipeId]" class="summary-price">
            ¥{{ quoteItemByRecipeId[row.recipeId].itemSubtotal.toFixed(2) }}
          </text>
        </view>
      </view>
    </view>

    <!-- 整单合并明细 -->
    <view v-if="quoteResult" class="section">
      <view class="section-title">合并结算明细（共用冷链箱 · 运费按总重算 1 次）</view>
      <view class="fee-row">
        <text class="fee-label">整单总净重</text>
        <text class="fee-val">{{ quoteResult.totalNetFoodWeightG }}g</text>
      </view>
      <view class="fee-row">
        <text class="fee-label">商品金额</text>
        <text class="fee-val">¥{{ quoteResult.amountProduct.toFixed(2) }}</text>
      </view>
      <view v-if="quoteResult.totalDiscountAmount > 0" class="fee-row">
        <text class="fee-label">单菜周期折扣已省</text>
        <text class="fee-val discount">-¥{{ quoteResult.totalDiscountAmount.toFixed(2) }}</text>
      </view>
      <view class="fee-row">
        <text class="fee-label">冷链合箱运费</text>
        <text class="fee-val">¥{{ quoteResult.amountShipping.toFixed(2) }}</text>
      </view>
      <view v-if="!quoteResult.minOrderMet" class="min-order-warn">
        整单合计净重需满 {{ quoteResult.minOrderWeightG }}g 起订，当前还差
        {{ Math.max(0, quoteResult.minOrderWeightG - quoteResult.totalNetFoodWeightG) }}g，可调大任一道食谱的天数。
      </view>
    </view>

    <view class="footer-space" />

    <view class="footer">
      <view class="footer-left">
        <text class="footer-total">
          ¥{{ quoteResult ? quoteResult.amountTotal.toFixed(2) : '—' }}
        </text>
        <text class="footer-sub">
          {{ totalPacks }} 袋 · 共 {{ totalWeightG }}g · 全部做完合箱一票发出
        </text>
      </view>
      <view
        class="submit-btn"
        :class="{ disabled: !canProceed }"
        @tap="goCheckout"
      >
        {{ quoting ? '算价中…' : '合并结算' }}
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import DogContextPanel from '../../components/dog/DogContextPanel.vue';
import { request } from '../../utils/api';
import {
  quoteMultiRecipeFreshFood,
  type MultiRecipeQuoteResponse,
} from '../../api/tastingPack';

interface MultiRecipeRow {
  recipeId: string;
  name: string;
  coverImageUrl: string | null;
  energyDensityKcalPerKg: number;
  cycleDays: number;
  dailyIntakeG: number;
  packageSpecG: number;
  packageCount: number;
  quantityG: number;
}

const CYCLE_OPTIONS = [
  { days: 7, label: '7天', tag: '' },
  { days: 15, label: '15天', tag: '98折' },
  { days: 30, label: '30天', tag: '95折' },
];

const isLoggedIn = ref(false);
const dogs = ref<any[]>([]);
const selectedDogId = ref('');
const dogPanelState = ref<'loading' | 'ready' | 'empty' | 'error'>('loading');

const loadingRecipes = ref(true);
const quoting = ref(false);
const recipeRows = ref<MultiRecipeRow[]>([]);
const quoteResult = ref<MultiRecipeQuoteResponse | null>(null);
const initialRecipeIds = ref<string[]>([]);

const selectedDog = computed(
  () => dogs.value.find((d) => d.id === selectedDogId.value) || null,
);
const mealsPerDay = computed(() =>
  Math.max(1, Number(selectedDog.value?.mealsPerDay || 2)),
);
const dailyEnergyKcal = computed(() => {
  const dog = selectedDog.value;
  if (!dog) return 600;
  const cached = Number(
    dog.cachedTargetFoodKcal || dog.dailyEnergyKcal || dog.recommendedDailyKcal || 0,
  );
  if (cached > 0) return Math.round(cached);
  const weightKg = Number(dog.currentWeightKg || 10);
  const rer = 70 * Math.pow(Math.max(0.5, weightKg), 0.75);
  return Math.round(rer * 1.6);
});

const totalWeightG = computed(() =>
  recipeRows.value.reduce((sum, r) => sum + r.quantityG, 0),
);
const totalPacks = computed(() =>
  recipeRows.value.reduce((sum, r) => sum + r.packageCount, 0),
);

const quoteItemByRecipeId = computed(() => {
  const map: Record<string, MultiRecipeQuoteResponse['items'][number]> = {};
  for (const item of quoteResult.value?.items || []) {
    map[item.recipeId] = item;
  }
  return map;
});

const canProceed = computed(
  () =>
    !quoting.value &&
    Boolean(selectedDogId.value) &&
    Boolean(quoteResult.value?.minOrderMet) &&
    Boolean(quoteResult.value?.snapshotId),
);

function recomputeAllRowWeights() {
  const kcal = dailyEnergyKcal.value;
  const meals = mealsPerDay.value;
  recipeRows.value = recipeRows.value.map((row) => {
    const density = Math.max(400, Number(row.energyDensityKcalPerKg) || 1200);
    const dailyIntakeG = Math.max(60, Math.round((kcal / density) * 1000));
    const packageSpecG = Math.max(30, Math.round(dailyIntakeG / meals));
    const packageCount = meals * row.cycleDays;
    return {
      ...row,
      dailyIntakeG,
      packageSpecG,
      packageCount,
      quantityG: packageSpecG * packageCount,
    };
  });
}

async function refreshQuote(allowResync = true) {
  if (!selectedDogId.value || recipeRows.value.length === 0) {
    quoteResult.value = null;
    return;
  }
  quoting.value = true;
  try {
    const res = await quoteMultiRecipeFreshFood({
      dogId: selectedDogId.value,
      items: recipeRows.value.map((r) => ({
        recipeId: r.recipeId,
        cycleDays: r.cycleDays,
        quantityG: r.quantityG,
        packageCount: r.packageCount,
        packageSpecG: r.packageSpecG,
        packagePlan: [
          { packageSpecG: r.packageSpecG, packageCount: r.packageCount },
        ],
      })),
    });
    if (res.code === 0 && res.data) {
      if (allowResync && Array.isArray(res.data.items)) {
        let needsResync = false;
        const meals = mealsPerDay.value;
        for (const quoted of res.data.items) {
          const row = recipeRows.value.find((r) => r.recipeId === quoted.recipeId);
          if (!row || !quoted.dailyIntakeG || quoted.dailyIntakeG <= 0) continue;
          const authoritativeSpecG = Math.max(
            50,
            Math.round(quoted.dailyIntakeG / meals),
          );
          if (Math.abs(authoritativeSpecG - row.packageSpecG) > 2) {
            row.dailyIntakeG = Math.round(quoted.dailyIntakeG);
            row.packageSpecG = authoritativeSpecG;
            row.packageCount = row.cycleDays * meals;
            row.quantityG = row.packageSpecG * row.packageCount;
            needsResync = true;
          }
        }
        if (needsResync) {
          quoting.value = false;
          await refreshQuote(false);
          return;
        }
      }
      quoteResult.value = res.data;
    } else {
      quoteResult.value = null;
    }
  } catch (error) {
    console.error('[MultiOrder] 合并报价失败:', error);
    quoteResult.value = null;
  } finally {
    quoting.value = false;
  }
}

async function loadDogs() {
  isLoggedIn.value = Boolean(
    uni.getStorageSync('customer_id') || uni.getStorageSync('token'),
  );
  if (!isLoggedIn.value) {
    dogPanelState.value = 'empty';
    return;
  }
  dogPanelState.value = 'loading';
  try {
    const res = await request<any[]>({ url: '/dogs', method: 'GET' });
    const list = Array.isArray(res.data) ? res.data : [];
    dogs.value = list;
    if (list.length === 0) {
      dogPanelState.value = 'empty';
      return;
    }
    if (!selectedDogId.value || !list.some((d) => d.id === selectedDogId.value)) {
      selectedDogId.value = list[0].id;
    }
    dogPanelState.value = 'ready';
    recomputeAllRowWeights();
    await refreshQuote();
  } catch {
    dogPanelState.value = 'error';
  }
}

async function loadRecipes(ids: string[]) {
  loadingRecipes.value = true;
  try {
    const rows: MultiRecipeRow[] = [];
    for (const recipeId of ids) {
      try {
        const res = await request<any>({
          url: `/recipes/${encodeURIComponent(recipeId)}`,
          method: 'GET',
          suppressErrorToast: true,
        });
        if (res.code === 0 && res.data) {
          rows.push({
            recipeId: res.data.recipeId || res.data.id || recipeId,
            name: res.data.name || recipeId,
            coverImageUrl: res.data.coverImageUrl || null,
            energyDensityKcalPerKg:
              Number(res.data.energyDensityKcalPerKg) || 1200,
            cycleDays: 7,
            dailyIntakeG: 200,
            packageSpecG: 100,
            packageCount: 14,
            quantityG: 1400,
          });
        }
      } catch {
        // 单个已下架食谱自动跳过
      }
    }
    recipeRows.value = rows;
    recomputeAllRowWeights();
    await refreshQuote();
  } finally {
    loadingRecipes.value = false;
  }
}

function onSelectDog(dogId: string) {
  selectedDogId.value = dogId;
  recomputeAllRowWeights();
  void refreshQuote();
}

function selectCycle(index: number, days: number) {
  const row = recipeRows.value[index];
  if (!row || row.cycleDays === days) return;
  row.cycleDays = days;
  recomputeAllRowWeights();
  void refreshQuote();
}

function removeRecipe(index: number) {
  if (recipeRows.value.length <= 1) return;
  recipeRows.value.splice(index, 1);
  void refreshQuote();
}

function goLogin() {
  uni.navigateTo({ url: '/pages/login/index' });
}

function goCreateDog() {
  uni.navigateTo({ url: '/pages/dog-profile/create' });
}

function goCheckout() {
  if (!canProceed.value || !quoteResult.value?.snapshotId) return;
  const dog = selectedDog.value;
  const first = recipeRows.value[0];
  uni.setStorageSync('direct_buy_order_config', {
    orderKind: 'FRESH_FOOD',
    isMultiFresh: true,
    snapshotId: quoteResult.value.snapshotId,
    dogId: selectedDogId.value,
    dogName: dog?.name || '',
    breedName: dog?.breedName || dog?.customBreedName || '',
    weightKg: dog?.currentWeightKg || undefined,
    mealsPerDay: mealsPerDay.value,
    recipeId: first?.recipeId || '',
    recipeName:
      recipeRows.value.length > 1
        ? `${first?.name || '鲜食'} 等${recipeRows.value.length}道`
        : first?.name || '',
    recipeCoverImage: first?.coverImageUrl || '',
    totalGrams: quoteResult.value.totalNetFoodWeightG,
    totalPackages: totalPacks.value,
    estimatedFeedDays: String(
      recipeRows.value.reduce((sum, r) => sum + r.cycleDays, 0),
    ),
    multiItems: quoteResult.value.items,
    amountProduct: quoteResult.value.amountProduct,
    amountShipping: quoteResult.value.amountShipping,
    amountTotal: quoteResult.value.amountTotal,
    discountAmount: quoteResult.value.totalDiscountAmount,
  });

  uni.navigateTo({
    url: `/pages/checkout/index?mode=multiFreshBuy&snapshotId=${encodeURIComponent(
      quoteResult.value.snapshotId,
    )}`,
  });
}

onLoad((options: any) => {
  const rawIds = String(options?.recipeIds || '').trim();
  const ids = rawIds
    ? rawIds
        .split(',')
        .map((s) => decodeURIComponent(s).trim())
        .filter(Boolean)
    : [];
  initialRecipeIds.value = ids;
  void loadDogs();
  void loadRecipes(ids);
});

onShow(() => {
  if (dogs.value.length === 0) {
    void loadDogs();
  }
});
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 20rpx 24rpx 40rpx;
  box-sizing: border-box;
}

.section {
  background: #ffffff;
  border-radius: 20rpx;
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.dog-kcal-bar {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  background: #f6f8f2;
  border-radius: 12rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.kcal-label {
  font-size: 24rpx;
  color: #6b7269;
}

.kcal-value {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.section-head {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  margin-bottom: 16rpx;
}

.section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.section-sub {
  font-size: 22rpx;
  color: #8a8f86;
}

.empty-tip {
  padding: 40rpx 0;
  text-align: center;
  font-size: 26rpx;
  color: #8a8f86;
}

.recipe-card {
  padding: 20rpx 0;
  border-top: 1rpx solid #f0f2ec;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.recipe-top {
  display: flex;
  gap: 16rpx;
  align-items: center;
}

.recipe-thumb-wrap {
  width: 144rpx;
  aspect-ratio: 16 / 9;
  border-radius: 10rpx;
  overflow: hidden;
  background: #e8ece2;
  flex-shrink: 0;
}

.recipe-thumb {
  width: 100%;
  height: 100%;
  display: block;
}

.recipe-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.recipe-name-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8rpx;
}

.recipe-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.remove-btn {
  font-size: 22rpx;
  color: #9b4b3c;
  flex-shrink: 0;
}

.recipe-meta {
  font-size: 22rpx;
  color: #6b7269;
}

.cycle-row {
  display: flex;
  gap: 12rpx;
}

.cycle-pill {
  flex: 1;
  padding: 12rpx 8rpx;
  border-radius: 12rpx;
  border: 2rpx solid #e4e8dc;
  background: #fafbf7;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}

.cycle-pill.active {
  border-color: #1e3a2f;
  background: #eef3e8;
}

.cycle-days {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.cycle-tag {
  font-size: 20rpx;
  color: #7a5c28;
  background: #f6efe0;
  padding: 2rpx 8rpx;
  border-radius: 6rpx;
}

.recipe-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.summary-left {
  font-size: 22rpx;
  color: #6b7269;
}

.summary-price {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.fee-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12rpx;
}

.fee-label {
  font-size: 26rpx;
  color: #6b7269;
}

.fee-val {
  font-size: 26rpx;
  color: #1e3a2f;
  font-weight: 500;
}

.fee-val.discount {
  color: #2f7a4d;
}

.min-order-warn {
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  background: #fdf6ec;
  color: #8c5a1a;
  font-size: 24rpx;
  border-radius: 12rpx;
  line-height: 1.5;
}

.footer-space {
  height: 150rpx;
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
  justify-content: space-between;
  gap: 16rpx;
  box-shadow: 0 -4rpx 16rpx rgba(30, 58, 47, 0.06);
}

.footer-left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.footer-total {
  font-size: 38rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.footer-sub {
  font-size: 22rpx;
  color: #8a8f86;
}

.submit-btn {
  background: #1e3a2f;
  color: #ffffff;
  font-size: 30rpx;
  font-weight: 600;
  padding: 20rpx 48rpx;
  border-radius: 44rpx;
}

.submit-btn.disabled {
  opacity: 0.45;
}
</style>
