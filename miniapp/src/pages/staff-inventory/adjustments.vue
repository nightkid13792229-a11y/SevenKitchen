<template>
  <view class="page">
    <view class="top">
      <text class="total">共 {{ visibleItems.length }} 条</text>
      <view class="tabs">
        <text
          v-for="tab in filterTabs"
          :key="tab.value"
          class="tab"
          :class="{ active: filter === tab.value }"
          @tap="filter = tab.value"
        >{{ tab.label }}</text>
      </view>
    </view>

    <view class="hint">
      所有领用登记直接扣减对应基准单位库存、免审批，且不计入生产实耗率与顾客成本。
    </view>

    <view v-if="loading && items.length === 0" class="state">加载中…</view>
    <view v-else-if="error" class="state">
      <text>{{ error }}</text>
      <text class="retry" @tap="load">重试</text>
    </view>
    <view v-else-if="visibleItems.length === 0" class="state">
      <text class="state-title">暂无符合条件的登记记录</text>
      <text class="state-hint">在工作台的「领用登记」里记一笔就会出现在这里。</text>
    </view>

    <view v-else class="list">
      <view
        v-for="item in visibleItems"
        :key="item.id"
        class="card"
        :class="{ pending: item.reviewStatus === 'PENDING' }"
      >
        <view class="card-top">
          <text class="name">{{ item.ingredientName }}</text>
          <text class="status" :class="statusClass(item.reviewStatus)">
            {{ statusText(item.reviewStatus) }}
          </text>
        </view>

        <view class="nums">
          <text class="delta">{{ signed(item.deltaG) }}{{ item.stockUnitLabel }}</text>
          <text class="purpose-tag" :class="purposeClass(item)">
            {{ purposeLabel(item) }}
          </text>
          <text v-if="item.costAmount" class="meta">约 ¥{{ money(item.costAmount) }}</text>
        </view>

        <view class="meta-line">
          <text v-if="item.createdByName" class="operator">操作人：{{ item.createdByName }} · </text>
          <text>{{ formatTime(item.createdAt) }}</text>
          <text v-if="item.note"> · 备注：{{ item.note }}</text>
        </view>

        <text v-if="item.reviewNote" class="review-note">
          驳回原因：{{ item.reviewNote }}
        </text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import {
  getInventoryAdjustments,
  type InventoryAdjustmentItem,
} from './api/inventory';
import { formatUsePurposeLabel } from '../../utils/staff-internal-use';

type RecordFilter = 'ALL' | 'INTERNAL_USE' | 'DAMAGED' | 'EXPIRED' | 'OTHER';

const items = ref<InventoryAdjustmentItem[]>([]);
const loading = ref(true);
const error = ref('');
const filter = ref<RecordFilter>('ALL');

const filterTabs: Array<{ value: RecordFilter; label: string }> = [
  { value: 'ALL', label: '全部' },
  { value: 'INTERNAL_USE', label: '自用' },
  { value: 'DAMAGED', label: '废料' },
  { value: 'EXPIRED', label: '过期' },
  { value: 'OTHER', label: '其它' },
];

const visibleItems = computed(() => {
  if (filter.value === 'ALL') return items.value;
  return items.value.filter((item) => item.category === filter.value);
});

const signed = (value: number) => `${value > 0 ? '+' : ''}${value}`;

const money = (value: number) => Number(value).toFixed(2);

const purposeLabel = (item: InventoryAdjustmentItem) =>
  formatUsePurposeLabel(item.category, item.reason);

const purposeClass = (item: InventoryAdjustmentItem) =>
  ({
    INTERNAL_USE: 'self',
    DAMAGED: 'waste',
    EXPIRED: 'expired',
    OTHER: 'other',
  })[item.category] || 'other';

const statusText = (status: string) =>
  ({
    NONE: '已登记',
    PENDING: '待确认',
    APPROVED: '已通过',
    REJECTED: '已驳回',
  })[status] || '已登记';

const statusClass = (status: string) =>
  ({
    NONE: 'ok',
    PENDING: 'warn',
    APPROVED: 'ok',
    REJECTED: 'danger',
  })[status] || 'ok';

const formatTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const load = async () => {
  if (items.value.length === 0) loading.value = true;
  error.value = '';
  try {
    items.value = await getInventoryAdjustments({ limit: 50 });
  } catch (err: any) {
    error.value = err?.message || '加载失败，请重试';
  } finally {
    loading.value = false;
  }
};

onShow(() => {
  load();
});
</script>

<style scoped>
.page {
  min-height: 100vh;
  padding: 20rpx 24rpx calc(40rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background: #fbfcf7;
}
.top { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; flex-wrap: wrap; }
.total { font-size: 24rpx; color: #7a8a80; flex-shrink: 0; }
.tabs { display: flex; gap: 8rpx; flex-wrap: wrap; }
.tab {
  height: 50rpx;
  padding: 0 18rpx;
  display: flex;
  align-items: center;
  border-radius: 26rpx;
  background: #eef2ec;
  color: #4b5b51;
  font-size: 23rpx;
}
.tab.active { background: #1e3a2f; color: #fbfcf7; }
.hint {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background: #eef4ea;
  color: #4b5b51;
  font-size: 24rpx;
  line-height: 1.55;
}
.state {
  padding: 80rpx 0;
  text-align: center;
  color: #7a8a80;
  font-size: 26rpx;
}
.state-title { display: block; font-size: 30rpx; color: #1e3a2f; margin-bottom: 8rpx; }
.state-hint { display: block; line-height: 1.6; }
.retry { display: block; margin-top: 12rpx; color: #1e3a2f; font-size: 24rpx; }
.list { margin-top: 16rpx; }
.card {
  padding: 18rpx 20rpx;
  margin-bottom: 12rpx;
  border-radius: 20rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
}
.card.pending { border-color: #e8d3b3; }
.card-top { display: flex; align-items: center; justify-content: space-between; }
.name { font-size: 28rpx; font-weight: 500; color: #1e3a2f; }
.status { font-size: 24rpx; padding: 3rpx 12rpx; border-radius: 10rpx; }
.status.ok { background: #e4f0e6; color: #1f6b3a; }
.status.warn { background: #f6ead9; color: #8a5a1e; }
.status.danger { background: #f6e3df; color: #a33a2a; }
.nums { display: flex; align-items: center; flex-wrap: wrap; gap: 14rpx; margin-top: 8rpx; }
.delta { font-size: 30rpx; font-weight: 600; color: #a33a2a; }
.purpose-tag {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 500;
}
.purpose-tag.self { background: #e8f2ea; color: #1e5c35; }
.purpose-tag.waste { background: #fdf0dc; color: #8e5a1d; }
.purpose-tag.expired { background: #fbe9e6; color: #a33a2a; }
.purpose-tag.other { background: #eef2ec; color: #4b5b51; }
.meta { font-size: 24rpx; color: #5f6f64; }
.meta-line { margin-top: 8rpx; font-size: 23rpx; color: #7a8a80; line-height: 1.5; }
.operator { font-weight: 500; color: #4b5b51; }
.review-note { display: block; margin-top: 8rpx; font-size: 24rpx; color: #a33a2a; }
</style>
