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
              <view class="recipe-title-group">
                <text class="recipe-name">{{ row.name }}</text>
                <text v-if="row.selectedLifeStageLabel" class="stage-tag">{{ row.selectedLifeStageLabel }}</text>
              </view>
              <text
                v-if="recipeRows.length > 1"
                class="remove-btn"
                @tap="removeRecipe(idx)"
              >移除</text>
            </view>
            <text class="recipe-meta">
              约 {{ row.dailyIntakeG }}g/天 · 每袋 {{ row.packageSpecG }}g（{{ row.energyDensityKcalPerKg }} kcal/kg）
            </text>
          </view>
        </view>

        <view
          v-if="row.lifeStageMatch?.riskLevel === 'HIGH'"
          class="stage-risk-banner"
        >
          <text class="stage-risk-text">
            当前版本为「{{ row.selectedLifeStageLabel || '当前生命阶段' }}」，与所选爱犬年龄阶段差异较大，提交结算前将再次确认。
          </text>
        </view>

        <!-- 分装模式切换：按天数 / 自定义分装 -->
        <view class="mode-switch">
          <view
            class="mode-chip"
            :class="{ active: row.mode === 'cycle' }"
            @tap="setRowMode(idx, 'cycle')"
          >按天数</view>
          <view
            class="mode-chip"
            :class="{ active: row.mode === 'custom' }"
            @tap="setRowMode(idx, 'custom')"
          >自定义分装</view>
        </view>

        <!-- 单道独立周期档位（15天 98折 / 30天 95折 仅作用于该道自身） -->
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

        <!-- 自定义分装：每袋 50~600g × 袋数 -->
        <view v-else class="custom-spec-row">
          <view class="custom-input-group">
            <text class="custom-label">每袋克重</text>
            <input
              type="number"
              class="custom-input"
              :value="row.customSpecDraft ?? String(row.customPackageSpecG)"
              @input="onCustomSpecInput(idx, $event)"
              @blur="onCustomSpecChange(idx, $event)"
            />
            <text class="custom-unit">g</text>
          </view>
          <view class="custom-input-group">
            <text class="custom-label">袋数</text>
            <input
              type="number"
              class="custom-input"
              :value="row.customCountDraft ?? String(row.customPackageCount)"
              @input="onCustomCountInput(idx, $event)"
              @blur="onCustomCountChange(idx, $event)"
            />
            <text class="custom-unit">袋</text>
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
        {{ loadingRecipes ? '匹配中…' : quoting ? '算价中…' : proceedingCheckout ? '处理中…' : '合并结算' }}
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
  type MultiRecipeQuoteItemInput,
  type MultiRecipeQuoteResponse,
} from '../../api/tastingPack';
import {
  confirmLifeStageMismatch,
  type LifeStageMatchVerdict,
} from '../../utils/life-stage-match';
import {
  applyServerResyncToRows,
  canProceedMultiOrder,
  isQuoteResponseCurrent,
  parseCustomInputNumber,
  parseUniqueRecipeIds,
  recomputeMultiOrderRow,
} from '../../utils/multi-order-state';

interface MultiRecipeRow {
  baseRecipeId: string;
  recipeId: string;
  name: string;
  coverImageUrl: string | null;
  energyDensityKcalPerKg: number;
  mode: 'cycle' | 'custom';
  cycleDays: number;
  customPackageSpecG: number;
  customPackageCount: number;
  customSpecDraft?: string;
  customCountDraft?: string;
  dailyIntakeG: number;
  packageSpecG: number;
  packageCount: number;
  quantityG: number;
  selectedLifeStage?: string | null;
  selectedLifeStageLabel?: string | null;
  lifeStageMatch?: LifeStageMatchVerdict | null;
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
const proceedingCheckout = ref(false);
const recipeRows = ref<MultiRecipeRow[]>([]);
const quoteResult = ref<MultiRecipeQuoteResponse | null>(null);
const initialRecipeIds = ref<string[]>([]);
const recipesMatchedDogId = ref('');
const initialLoadDone = ref(false);
let recipeLoadToken = 0;
let quoteToken = 0;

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

const canProceed = computed(() =>
  canProceedMultiOrder({
    loadingRecipes: loadingRecipes.value,
    quoting: quoting.value,
    proceedingCheckout: proceedingCheckout.value,
    selectedDogId: selectedDogId.value,
    recipesMatchedDogId: recipesMatchedDogId.value,
    snapshotId: quoteResult.value?.snapshotId,
    minOrderMet: quoteResult.value?.minOrderMet,
  }),
);

function recomputeAllRowWeights() {
  const kcal = dailyEnergyKcal.value;
  const meals = mealsPerDay.value;
  recipeRows.value = recipeRows.value.map((row) =>
    recomputeMultiOrderRow(row, kcal, meals),
  );
}

function buildQuoteItemsPayload(): MultiRecipeQuoteItemInput[] {
  return recipeRows.value.map((r) => ({
    recipeId: r.recipeId,
    cycleDays: r.mode === 'custom' ? null : r.cycleDays,
    quantityG: r.quantityG,
    packageCount: r.packageCount,
    packageSpecG: r.packageSpecG,
    packagePlan: [
      { packageSpecG: r.packageSpecG, packageCount: r.packageCount },
    ],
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
        const { needsResync } = applyServerResyncToRows(
          recipeRows.value,
          res.data.items,
          mealsPerDay.value,
        );
        if (needsResync) {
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
      console.error('[MultiOrder] 合并报价失败:', error);
      quoteResult.value = null;
    }
  } finally {
    if (token === quoteToken) {
      quoting.value = false;
    }
  }
}

async function loadDogs(options: { silent?: boolean; preferredDogId?: string } = {}) {
  isLoggedIn.value = Boolean(
    uni.getStorageSync('customer_id') || uni.getStorageSync('token'),
  );
  if (!isLoggedIn.value) {
    dogPanelState.value = 'empty';
    return;
  }
  if (!options.silent) {
    dogPanelState.value = 'loading';
  }
  try {
    const res = await request<any[]>({ url: '/dogs', method: 'GET' });
    const list = Array.isArray(res.data) ? res.data : [];
    dogs.value = list;
    if (list.length === 0) {
      dogPanelState.value = 'empty';
      return;
    }
    const preferred = options.preferredDogId;
    if (preferred && list.some((d) => d.id === preferred)) {
      selectedDogId.value = preferred;
    } else if (!selectedDogId.value || !list.some((d) => d.id === selectedDogId.value)) {
      selectedDogId.value = list[0].id;
    }
    dogPanelState.value = 'ready';
    if (!options.silent && recipeRows.value.length > 0) {
      if (selectedDogId.value && recipesMatchedDogId.value !== selectedDogId.value) {
        await loadRecipes(
          recipeRows.value.map((r) => r.baseRecipeId),
          true,
        );
      } else {
        recomputeAllRowWeights();
        await refreshQuote();
      }
    }
  } catch {
    if (!options.silent) {
      dogPanelState.value = 'error';
    }
  }
}

async function loadRecipes(ids: string[], preserveUserChoice = false) {
  const token = ++recipeLoadToken;
  const targetDogId = selectedDogId.value;
  // 清空旧报价并作废在途报价请求，避免加载新狗期间误提交旧狗快照
  quoteToken += 1;
  quoteResult.value = null;
  quoting.value = false;
  loadingRecipes.value = true;
  try {
    const previousByBaseId = new Map(
      recipeRows.value.map((r) => [r.baseRecipeId, r]),
    );
    const rows: MultiRecipeRow[] = [];
    for (const baseRecipeId of ids) {
      try {
        const queryData = targetDogId
          ? { dogId: targetDogId, manual: 'false' }
          : undefined;
        const res = await request<any>({
          url: `/recipes/${encodeURIComponent(baseRecipeId)}`,
          method: 'GET',
          data: queryData,
          suppressErrorToast: true,
        });
        if (token !== recipeLoadToken) return;
        if (res.code === 0 && res.data) {
          const prev = preserveUserChoice ? previousByBaseId.get(baseRecipeId) : undefined;
          rows.push({
            baseRecipeId,
            recipeId: res.data.selectedRecipeId || res.data.recipeId || res.data.id || baseRecipeId,
            name: res.data.name || baseRecipeId,
            coverImageUrl: res.data.coverImageUrl || null,
            energyDensityKcalPerKg:
              Number(res.data.energyDensityKcalPerKg) || 1200,
            mode: prev?.mode || 'cycle',
            cycleDays: prev?.cycleDays || 7,
            customPackageSpecG: prev?.customPackageSpecG || 150,
            customPackageCount: prev?.customPackageCount || 10,
            dailyIntakeG: prev?.dailyIntakeG || 200,
            packageSpecG: prev?.packageSpecG || 100,
            packageCount: prev?.packageCount || 14,
            quantityG: prev?.quantityG || 1400,
            selectedLifeStage: res.data.selectedLifeStage ?? null,
            selectedLifeStageLabel: res.data.selectedLifeStageLabel ?? null,
            lifeStageMatch: res.data.lifeStageMatch ?? null,
          });
        }
      } catch {
        // 单个已下架食谱自动跳过
      }
    }
    if (token !== recipeLoadToken) return;
    recipeRows.value = rows;
    recipesMatchedDogId.value = targetDogId;
    recomputeAllRowWeights();
    await refreshQuote();
  } finally {
    if (token === recipeLoadToken) {
      loadingRecipes.value = false;
    }
  }
}

async function onSelectDog(dogId: string) {
  if (dogId === selectedDogId.value && recipesMatchedDogId.value === dogId) return;
  quoteToken += 1;
  quoteResult.value = null;
  quoting.value = false;
  selectedDogId.value = dogId;
  const activeBaseIds = recipeRows.value.map((r) => r.baseRecipeId);
  if (activeBaseIds.length > 0) {
    await loadRecipes(activeBaseIds, true);
  }
}

function setRowMode(index: number, mode: 'cycle' | 'custom') {
  const row = recipeRows.value[index];
  if (!row || row.mode === mode) return;
  row.mode = mode;
  row.customSpecDraft = undefined;
  row.customCountDraft = undefined;
  if (mode === 'custom') {
    row.customPackageSpecG = parseCustomInputNumber(row.packageSpecG || 150, 150, 50, 600);
    row.customPackageCount = parseCustomInputNumber(row.packageCount || 10, 10, 1, 200);
  }
  recomputeAllRowWeights();
  void refreshQuote();
}

function onCustomSpecInput(index: number, event: any) {
  const row = recipeRows.value[index];
  if (!row) return;
  row.customSpecDraft = String(event?.detail?.value ?? '');
}

function onCustomCountInput(index: number, event: any) {
  const row = recipeRows.value[index];
  if (!row) return;
  row.customCountDraft = String(event?.detail?.value ?? '');
}

function onCustomSpecChange(index: number, event: any) {
  const row = recipeRows.value[index];
  if (!row) return;
  const rawValue = event?.detail?.value ?? row.customSpecDraft;
  row.customPackageSpecG = parseCustomInputNumber(rawValue, row.customPackageSpecG, 50, 600);
  row.customSpecDraft = undefined;
  recomputeAllRowWeights();
  void refreshQuote();
}

function onCustomCountChange(index: number, event: any) {
  const row = recipeRows.value[index];
  if (!row) return;
  const rawValue = event?.detail?.value ?? row.customCountDraft;
  row.customPackageCount = parseCustomInputNumber(rawValue, row.customPackageCount, 1, 200);
  row.customCountDraft = undefined;
  recomputeAllRowWeights();
  void refreshQuote();
}

function flushPendingCustomInputs(): boolean {
  let changed = false;
  for (const row of recipeRows.value) {
    if (row.mode !== 'custom') continue;
    if (row.customSpecDraft !== undefined) {
      const nextSpec = parseCustomInputNumber(row.customSpecDraft, row.customPackageSpecG, 50, 600);
      if (nextSpec !== row.customPackageSpecG) {
        row.customPackageSpecG = nextSpec;
        changed = true;
      }
      row.customSpecDraft = undefined;
    }
    if (row.customCountDraft !== undefined) {
      const nextCount = parseCustomInputNumber(row.customCountDraft, row.customPackageCount, 1, 200);
      if (nextCount !== row.customPackageCount) {
        row.customPackageCount = nextCount;
        changed = true;
      }
      row.customCountDraft = undefined;
    }
  }
  if (changed) {
    recomputeAllRowWeights();
  }
  return changed;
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

async function goCheckout() {
  if (proceedingCheckout.value) return;
  proceedingCheckout.value = true;
  try {
    const customInputsChanged = flushPendingCustomInputs();
    if (customInputsChanged) {
      await refreshQuote();
    }
    const readyToProceed = canProceedMultiOrder({
      loadingRecipes: loadingRecipes.value,
      quoting: quoting.value,
      proceedingCheckout: false,
      selectedDogId: selectedDogId.value,
      recipesMatchedDogId: recipesMatchedDogId.value,
      snapshotId: quoteResult.value?.snapshotId,
      minOrderMet: quoteResult.value?.minOrderMet,
    });
    if (!readyToProceed || !quoteResult.value?.snapshotId) return;

    const highRiskRows = recipeRows.value.filter(
      (r) => r.lifeStageMatch?.riskLevel === 'HIGH',
    );
    if (highRiskRows.length > 0) {
      const dog = selectedDog.value;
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

    const dog = selectedDog.value;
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
      estimatedFeedDays,
      multiItems: quoteResult.value.items,
      multiQuoteItems,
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
  } finally {
    proceedingCheckout.value = false;
  }
}

onLoad(async (options: any) => {
  const ids = parseUniqueRecipeIds(String(options?.recipeIds || ''));
  const preferredDogId = String(options?.dogId || '').trim() || undefined;
  initialRecipeIds.value = ids;
  await loadDogs({ preferredDogId });
  await loadRecipes(ids);
  initialLoadDone.value = true;
});

onShow(() => {
  if (!initialLoadDone.value) return;
  const loggedIn = Boolean(
    uni.getStorageSync('customer_id') || uni.getStorageSync('token'),
  );
  if (loggedIn) {
    void loadDogs({ silent: dogs.value.length > 0 && Boolean(recipesMatchedDogId.value) });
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

.recipe-title-group {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
  min-width: 0;
}

.stage-tag {
  font-size: 20rpx;
  color: #2f5c48;
  background: #eaf2ec;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
}

.stage-risk-banner {
  padding: 10rpx 14rpx;
  border-radius: 10rpx;
  background: #fdf6ec;
  border: 1rpx solid #e7cfa1;
}

.stage-risk-text {
  font-size: 22rpx;
  color: #8c5a1a;
  line-height: 1.4;
}

.mode-switch {
  display: flex;
  gap: 12rpx;
}

.mode-chip {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  color: #5e675c;
  background: #f3f5ee;
  border: 1rpx solid transparent;
}

.mode-chip.active {
  color: #1e3a2f;
  font-weight: 600;
  background: #e9f1e4;
  border-color: #1e3a2f;
}

.custom-spec-row {
  display: flex;
  gap: 16rpx;
}

.custom-input-group {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 14rpx;
  border-radius: 12rpx;
  background: #fafbf7;
  border: 2rpx solid #e4e8dc;
}

.custom-label {
  font-size: 22rpx;
  color: #6b7269;
  flex-shrink: 0;
}

.custom-input {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: right;
}

.custom-unit {
  font-size: 22rpx;
  color: #6b7269;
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
