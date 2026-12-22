<template>
  <view class="page">
    <view class="date-row">
      <text class="date">{{ dateText }} · 截至 {{ asOf }}</text>
      <view class="records-entry" @tap="goRecords">
        <text>上次盘点 {{ lastStocktakeText }}</text>
        <text class="entry-arrow">记录 ›</text>
      </view>
    </view>

    <view
      v-if="summary.needsReplenishment + summary.lowStock > 0"
      class="warning"
      @tap="goReplenishPage"
    >
      <text class="warning-text">
        备货提醒：{{ summary.needsReplenishment + summary.lowStock }} 项低于安全库存
      </text>
      <text class="arrow">›</text>
    </view>

    <view class="search">
      <input
        v-model="keyword"
        class="search-input"
        placeholder="搜原料 / 渠道 / 规格"
        confirm-type="search"
      />
    </view>

    <view class="type-tabs">
      <view
        v-for="item in typeFilters"
        :key="item.value"
        class="type-tab"
        :class="{ active: typeFilter === item.value }"
        @tap="typeFilter = item.value"
      >
        <text class="type-tab-text">{{ item.label }}</text>
        <text v-if="item.count > 0" class="type-tab-count">{{ item.count }}</text>
      </view>
    </view>

    <view class="filters">
      <view
        v-for="item in filters"
        :key="item.value"
        class="chip"
        :class="{
          active: filter === item.value,
          warm: item.value === 'UNTRACKED' && filter === item.value,
        }"
        @tap="filter = item.value"
      >
        {{ item.label }}
        <text v-if="item.count > 0" class="chip-count">{{ item.count }}</text>
      </view>
    </view>

    <view v-if="loading" class="state">正在加载库存…</view>
    <view v-else-if="error" class="state">
      <text class="state-title">加载失败</text>
      <text class="state-hint">{{ error }}</text>
      <button class="retry" @tap="load">重试</button>
    </view>
    <view v-else-if="filteredItems.length === 0" class="state">
      <text class="state-title">{{ keyword ? '没搜到' : '这个筛选下没有原料' }}</text>
      <text class="state-hint">
        {{ keyword ? '换个关键词试试。' : '换个筛选，或者看全部。' }}
      </text>
    </view>

    <view v-else class="list">
      <view
        v-for="item in filteredItems"
        :key="item.id"
        class="card"
        :class="{
          negative: isTracked(item) && item.currentStock < 0,
          untracked: !isTracked(item),
        }"
      >
        <view class="card-head">
          <text class="name">{{ item.name }}</text>
          <text class="badge" :class="badgeClass(item)">{{ badgeText(item) }}</text>
        </view>

        <view v-if="isTracked(item)" class="card-main">
          <text class="big">{{ fmt(item.currentStock) }}</text>
          <text class="unit">{{ item.stockUnitLabel }}</text>
          <view
            v-if="hasStockHint(item) || hasSafetyStock(item) || isAdmin"
            class="suggest"
          >
            <text
              v-if="hasSafetyStock(item)"
              class="safety-line"
              :class="{ editable: isAdmin }"
              @tap="isAdmin && openSetting(item)"
            >
              安全库存 {{ fmt(item.safetyStock) }}{{ item.stockUnitLabel }}{{ isAdmin ? ' ›' : '' }}
            </text>
            <text
              v-else-if="isAdmin"
              class="safety-line editable muted"
              @tap="openSetting(item)"
            >
              安全库存 未设 · 去设置 ›
            </text>
            <text v-if="totalInTransit(item) > 0">
              在途 {{ fmt(totalInTransit(item)) }}{{ item.stockUnitLabel }}
            </text>
            <text v-if="shortageBase(item) > 0">
              还差 {{ fmt(shortageBase(item)) }}{{ item.stockUnitLabel }}
            </text>
            <text
              v-if="shortageBase(item) > 0 && shortageCost(item) > 0 && item.procurementSkuId"
              class="suggest-cost"
            >
              约 ¥{{ fmt(shortageCost(item)) }}
            </text>
            <text
              v-if="shortageBase(item) <= 0 && totalInTransit(item) > 0"
              class="suggest-cost"
            >
              已覆盖
            </text>
          </view>
        </view>
        <view v-else class="untracked-note">
          <text>当日采买用不完即弃，不计入库存与补货提醒</text>
        </view>

        <view v-if="item.lastMovement" class="last">
          <text class="last-text">
            {{ formatTime(item.lastMovement.at) }} {{ item.lastMovement.sourceLabel }}
          </text>
          <text
            class="last-delta"
            :class="item.lastMovement.deltaBaseQuantity >= 0 ? 'up' : 'down'"
          >
            {{ signed(item.lastMovement.deltaBaseQuantity) }}{{ item.stockUnitLabel }}
          </text>
        </view>

        <view class="actions">
          <view class="action-links">
            <text class="link" @tap="openDrawer('ledger', item)">看流水</text>
            <text
              v-if="isAdmin && isTracked(item)"
              class="link"
              @tap="openSetting(item)"
            >
              库存设置
            </text>
            <text
              v-if="isTracked(item) && isNeeds(item)"
              class="link"
              @tap="openAdjust(item)"
            >
              领用/报废
            </text>
          </view>
          <button
            v-if="isTracked(item) && isNeeds(item)"
            class="btn primary"
            @tap="goReplenish(item)"
          >
            去补货
          </button>
          <button
            v-else-if="isTracked(item)"
            class="btn ghost"
            @tap="openAdjust(item)"
          >
            领用/报废
          </button>
          <button
            v-else-if="isAdmin"
            class="btn ghost"
            @tap="openSetting(item)"
          >
            库存设置
          </button>
        </view>
      </view>
    </view>

    <view class="bottom">
      <button class="btn ghost" @tap="goStocktake">盘点</button>
      <button class="btn primary" @tap="goReplenishPage">
        去补货 {{ summary.needsReplenishment + summary.lowStock || '' }}
      </button>
    </view>

    <AdjustmentSheet
      :visible="adjustVisible"
      :ingredient="adjustIngredient"
      @close="adjustVisible = false"
      @submitted="onAdjustSubmitted"
    />

    <IngredientStockSettingSheet
      :visible="settingVisible"
      :ingredient="settingIngredient"
      @close="settingVisible = false"
      @saved="onSettingSaved"
    />

    <InventoryDrawer
      :visible="drawerVisible"
      :tab="drawerTab"
      :ingredient-id="drawerIngredientId"
      :ingredient-name="drawerIngredientName"
      @close="drawerVisible = false"
      @update:tab="drawerTab = $event"
      @go-replenish="goReplenish"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onPullDownRefresh, onShow } from '@dcloudio/uni-app';
import { getStoredUser } from '../../utils/account';
import InventoryDrawer from './components/InventoryDrawer.vue';
import AdjustmentSheet from './components/AdjustmentSheet.vue';
import IngredientStockSettingSheet from './components/IngredientStockSettingSheet.vue';
import {
  getInventoryHome,
  type InventoryHome,
  type InventoryHomeItem,
  type InventoryIngredientType,
} from './api/inventory';

type TypeFilterValue = 'ALL' | InventoryIngredientType;
type StatusFilterValue = 'ALL' | 'NEEDS' | 'NO_POLICY' | 'UNTRACKED';

const home = ref<InventoryHome | null>(null);
const loading = ref(true);
const error = ref('');
const keyword = ref('');
const typeFilter = ref<TypeFilterValue>('ALL');
const filter = ref<StatusFilterValue>('ALL');
const asOf = ref('');
const isAdmin = ref(getStoredUser()?.role === 'ADMIN');
const drawerVisible = ref(false);
const drawerTab = ref<'needs' | 'ledger'>('needs');
const drawerIngredientId = ref<string | undefined>(undefined);
const drawerIngredientName = ref<string | undefined>(undefined);
const adjustVisible = ref(false);
const adjustIngredient = ref<InventoryHomeItem | null>(null);
const settingVisible = ref(false);
const settingIngredient = ref<InventoryHomeItem | null>(null);

const summary = computed(
  () =>
    home.value?.summary ?? {
      needsReplenishment: 0,
      lowStock: 0,
      noPolicy: 0,
      untracked: 0,
      lastStocktakeAt: null,
    },
);

const items = computed(() => home.value?.items ?? []);

const isTracked = (item: InventoryHomeItem) => item.inventoryTracked !== false;

const isNeeds = (item: InventoryHomeItem) =>
  isTracked(item) &&
  (item.stockStatus === 'NEEDS_REPLENISHMENT' ||
    item.stockStatus === 'LOW_STOCK');

const isNoPolicy = (item: InventoryHomeItem) =>
  isTracked(item) && item.stockStatus === 'NO_POLICY';

const keywordItems = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  if (!term) return items.value;
  return items.value.filter((item) =>
    [item.name, item.purchaseChannel, item.productModel]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(term)),
  );
});

const typeFilters = computed(() => [
  { value: 'ALL' as const, label: '全部', count: keywordItems.value.length },
  {
    value: 'FOOD' as const,
    label: '食材',
    count: keywordItems.value.filter((item) => item.type === 'FOOD').length,
  },
  {
    value: 'SUPPLEMENT' as const,
    label: '补剂',
    count: keywordItems.value.filter((item) => item.type === 'SUPPLEMENT')
      .length,
  },
  {
    value: 'PACKAGING' as const,
    label: '包材',
    count: keywordItems.value.filter((item) => item.type === 'PACKAGING')
      .length,
  },
]);

const typeItems = computed(() => {
  if (typeFilter.value === 'ALL') return keywordItems.value;
  return keywordItems.value.filter((item) => item.type === typeFilter.value);
});

const filters = computed(() => [
  { value: 'ALL' as const, label: '全部', count: typeItems.value.length },
  {
    value: 'NEEDS' as const,
    label: '该补货',
    count: typeItems.value.filter((item) => isNeeds(item)).length,
  },
  {
    value: 'NO_POLICY' as const,
    label: '无安全线',
    count: typeItems.value.filter((item) => isNoPolicy(item)).length,
  },
  {
    value: 'UNTRACKED' as const,
    label: '无需入库',
    count: typeItems.value.filter((item) => !isTracked(item)).length,
  },
]);

const filteredItems = computed(() =>
  typeItems.value.filter((item) => {
    if (filter.value === 'NEEDS') return isNeeds(item);
    if (filter.value === 'NO_POLICY') return isNoPolicy(item);
    if (filter.value === 'UNTRACKED') return !isTracked(item);
    return true;
  }),
);

const dateText = computed(() => {
  const now = new Date();
  const week = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  return `${now.getMonth() + 1}月${now.getDate()}日 周${week}`;
});

const lastStocktakeText = computed(() => {
  const value = summary.value.lastStocktakeAt;
  if (!value) return '还没盘过';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '还没盘过';
  return `${date.getMonth() + 1}/${date.getDate()}`;
});

const totalInTransit = (item: InventoryHomeItem) =>
  (item.inTransitBaseQuantity || 0) +
  (item.replenishmentInTransitBaseQuantity || 0);

const shortageBase = (item: InventoryHomeItem) =>
  item.netShortageBaseQuantity ?? item.suggestedBaseQuantity ?? 0;

const shortageCost = (item: InventoryHomeItem) =>
  item.netShortageEstimatedCost ?? item.suggestedEstimatedCost ?? 0;

const hasStockHint = (item: InventoryHomeItem) =>
  totalInTransit(item) > 0 || shortageBase(item) > 0;

const hasSafetyStock = (item: InventoryHomeItem) =>
  isTracked(item) &&
  item.safetyStock !== null &&
  item.safetyStock !== undefined;

const fmt = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '0';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const signed = (value: number) => `${value > 0 ? '+' : ''}${fmt(value)}`;

const formatTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const badgeText = (item: InventoryHomeItem) => {
  if (!isTracked(item)) return '无需入库';
  if (item.currentStock < 0) return '数量为负';
  if (isNeeds(item)) return '该补货';
  if (item.stockStatus === 'NO_POLICY') return '无安全线';
  return '够用';
};

const badgeClass = (item: InventoryHomeItem) => {
  if (!isTracked(item)) return 'warm';
  if (item.currentStock < 0) return 'danger';
  if (item.stockStatus === 'NEEDS_REPLENISHMENT') return 'danger';
  if (item.stockStatus === 'LOW_STOCK') return 'warn';
  if (item.stockStatus === 'NO_POLICY') return 'muted';
  return 'ok';
};

const load = async () => {
  if (!home.value) loading.value = true;
  try {
    home.value = await getInventoryHome();
    error.value = '';
    const now = new Date();
    asOf.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  } catch (err: any) {
    // 刷新失败不清空已有数据，只提示“显示的是哪一刻的”。
    error.value = home.value ? '' : err?.message || '请稍后重试';
    if (home.value) {
      uni.showToast({ title: '没连上，显示的是上次数据', icon: 'none' });
    }
  } finally {
    loading.value = false;
  }
};

onShow(() => {
  isAdmin.value = getStoredUser()?.role === 'ADMIN';
  load();
});

onPullDownRefresh(async () => {
  await load();
  uni.stopPullDownRefresh();
});

const openDrawer = (tab: 'needs' | 'ledger', item?: InventoryHomeItem) => {
  drawerTab.value = tab;
  drawerIngredientId.value = item?.id;
  drawerIngredientName.value = item?.name;
  drawerVisible.value = true;
};

const goReplenishPage = () => {
  drawerVisible.value = false;
  uni.navigateTo({
    url: '/pages/staff-purchasing/replenishment/index',
  });
};

const goReplenish = (_item: InventoryHomeItem) => {
  // 2026-11-11：不再单独弹清单，统一进「补货」页（页头会列出缺什么）。
  goReplenishPage();
};

const openAdjust = (item?: InventoryHomeItem) => {
  adjustIngredient.value = item ?? null;
  adjustVisible.value = true;
};

const onAdjustSubmitted = async () => {
  adjustVisible.value = false;
  await load();
};

const openSetting = (item: InventoryHomeItem) => {
  if (!isAdmin.value) return;
  settingIngredient.value = item;
  settingVisible.value = true;
};

const onSettingSaved = async () => {
  await load();
};

const goRecords = () => {
  uni.navigateTo({ url: '/pages/staff-inventory/stocktake-records' });
};

const goStocktake = () => {
  uni.navigateTo({ url: '/pages/staff-inventory/stocktake-create' });
};
</script>

<style scoped>
.page {
  min-height: 100vh;
  padding: 20rpx 24rpx calc(150rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background: #fbfcf7;
}
.date-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12rpx;
}
.date {
  font-size: 24rpx;
  color: #7a8a80;
}
.records-entry {
  display: flex;
  align-items: center;
  gap: 8rpx;
  min-height: 44rpx;
  font-size: 24rpx;
  color: #4b5b51;
}
.entry-arrow { color: #1e3a2f; font-weight: 500; }
.warning {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: #f8e9e4;
  color: #8a3a28;
}
.warning-text {
  font-size: 26rpx;
}
.arrow {
  font-size: 30rpx;
}
.search {
  margin-top: 16rpx;
}
.search-input {
  height: 72rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
  font-size: 26rpx;
}
.type-tabs {
  display: flex;
  margin-top: 16rpx;
  border-bottom: 1rpx solid #e8ede7;
}
.type-tab {
  position: relative;
  flex: 1;
  height: 68rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
}
.type-tab-text {
  font-size: 26rpx;
  color: #6b7a70;
  font-weight: 500;
}
.type-tab-count {
  font-size: 22rpx;
  color: #8b9990;
}
.type-tab.active .type-tab-text {
  color: #1e3a2f;
  font-weight: 600;
}
.type-tab.active .type-tab-count {
  color: #1e3a2f;
}
.type-tab.active::after {
  content: '';
  position: absolute;
  left: 24%;
  right: 24%;
  bottom: 0;
  height: 4rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}
.chip {
  flex-shrink: 0;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #f1f4ee;
  color: #4b5b51;
  font-size: 24rpx;
}
.chip.active {
  background: #1e3a2f;
  color: #fbfcf7;
}
.chip.active.warm {
  background: #8a5a44;
  color: #fbfcf7;
}
.chip-count {
  margin-left: 6rpx;
  opacity: 0.8;
}
.state {
  padding: 80rpx 24rpx;
  text-align: center;
  color: #7a8a80;
  font-size: 26rpx;
}
.state-title {
  display: block;
  font-size: 30rpx;
  color: #1e3a2f;
  margin-bottom: 8rpx;
}
.state-hint {
  display: block;
  line-height: 1.6;
}
.retry {
  margin-top: 20rpx;
  padding: 0 40rpx;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 26rpx;
}
.list {
  margin-top: 16rpx;
}
.card {
  padding: 22rpx;
  margin-bottom: 14rpx;
  border-radius: 22rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
}
.card.negative {
  border-color: #e6b8ae;
  background: #fffaf8;
}
.card.untracked {
  background: #fafbf8;
  border-color: #e6e2dc;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.name {
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.badge {
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}
.badge.ok {
  background: #e4f0e6;
  color: #1f6b3a;
}
.badge.warn {
  background: #f6ead9;
  color: #8a5a1e;
}
.badge.danger {
  background: #f6e3df;
  color: #a33a2a;
}
.badge.muted {
  background: #eef1ec;
  color: #5b6b60;
}
.badge.warm {
  background: #f3ece6;
  color: #7c513c;
}
.card-main {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  margin-top: 12rpx;
}
.big {
  font-size: 48rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.unit {
  font-size: 24rpx;
  color: #7a8a80;
}
.suggest {
  margin-left: auto;
  max-width: 58%;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  font-size: 24rpx;
  color: #4b5b51;
  text-align: right;
}
.suggest-cost {
  color: #7a8a80;
}
.safety-line {
  color: #5f6f64;
}
.safety-line.editable {
  color: #1e3a2f;
}
.safety-line.editable.muted {
  color: #6b7a70;
}
.untracked-note {
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.last {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.up {
  color: #1f6b3a;
}
.down {
  color: #a33a2a;
}
.actions {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 18rpx;
}
.action-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 20rpx;
  margin-right: auto;
}
.actions .btn {
  flex: 0 0 auto;
  min-width: 190rpx;
  padding: 0 24rpx;
  font-size: 24rpx;
}
.link {
  font-size: 24rpx;
  color: #5f6f64;
  padding: 12rpx 0;
}
.btn {
  flex: 1;
  height: 72rpx;
  line-height: 72rpx;
  border-radius: 999rpx;
  font-size: 26rpx;
}
.btn.ghost {
  background: #f1f4ee;
  color: #1e3a2f;
}
.btn.primary {
  background: #1e3a2f;
  color: #fbfcf7;
}
.bottom {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  gap: 14rpx;
  padding: 14rpx 24rpx calc(14rpx + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1rpx solid #e8ede7;
}
.bottom .btn {
  height: 84rpx;
  line-height: 84rpx;
}
</style>
