<template>
  <view class="purchasing-page">
    <view class="planning-card">
      <view class="planning-head">
        <text class="section-title">日采</text>
        <text class="planning-hint">先选制作日期</text>
      </view>

      <view class="date-chip-group">
        <view
          v-for="option in quickDateOptions"
          :key="option.date"
          class="date-chip"
          :class="{
            active: selectedTargetDate === option.date,
            muted: getDateOverview(option.date).state === 'EMPTY',
          }"
          @tap="selectTargetDate(option.date)"
        >
          <text class="chip-label">{{ option.label }}</text>
          <text class="chip-date">{{ option.dayText }}</text>
          <text class="chip-meta">{{ getDateOverview(option.date).chipText }}</text>
        </view>

        <picker class="date-chip-picker" mode="date" :start="todayString" :value="selectedTargetDate" @change="onTargetDateChange">
          <view class="date-chip more-date-chip" :class="{ active: isCustomDateSelected }">
            <text class="chip-label">更多日期</text>
            <text class="chip-date">{{ customDateDisplay }}</text>
            <text class="chip-meta">{{ customDateMetaText }}</text>
          </view>
        </picker>
      </view>

      <view class="date-summary-card">
        <view class="summary-header">
          <view class="summary-date-block">
            <text class="summary-date">{{ formatSummaryDate(selectedTargetDate) }}</text>
            <text class="summary-status" :class="getSummaryStatusClass(selectedDateOverview.state)">
              {{ selectedDateOverview.statusText }}
            </text>
          </view>
          <text v-if="selectedTargetDate && selectedTargetDate !== todayString" class="summary-tag">
            非当天需确认
          </text>
        </view>

        <view v-if="selectedOverviewLoading" class="summary-loading">
          <text>正在加载该日期的日采信息...</text>
        </view>

        <view v-else class="summary-body">
          <text class="summary-line">{{ selectedDateOverview.summaryLine }}</text>
          <text v-if="selectedDateOverview.actionType === 'none'" class="summary-hint">
            {{ selectedDateOverview.hintText }}
          </text>
        </view>

        <view class="summary-actions" :class="{ 'single-action': !shouldShowPreviewButton }">
          <button
            v-if="shouldShowPreviewButton"
            class="summary-btn secondary"
            @tap="previewSelectedDate"
          >
            {{ previewActionText }}
          </button>
          <button
            class="summary-btn primary"
            :disabled="selectedOverviewLoading || selectedDateOverview.actionType === 'none'"
            :loading="generating && selectedDateOverview.actionType === 'generate'"
            @tap="handlePrimaryAction"
          >
            {{ primaryActionText }}
          </button>
        </view>
      </view>
    </view>

    <view class="quick-entry-card" @tap="goToStockCreate">
      <view class="quick-entry-copy">
        <view class="quick-entry-title-row">
          <text class="quick-entry-title">补货</text>
          <text
            v-if="replenishmentPending > 0"
            class="quick-entry-badge"
            :class="{ overdue: replenishmentOverdue }"
          >
            待收货 {{ replenishmentPending }}
          </text>
        </view>
        <text class="quick-entry-subtitle">提前备货，到货点一下入库</text>
      </view>
      <text class="quick-entry-arrow">›</text>
    </view>

    <view class="purchase-lists">
      <view class="list-heading">
        <text class="section-title">采购清单</text>
        <view class="status-filter-group compact">
          <view
            v-for="option in statusOptions"
            :key="option.value || 'ALL'"
            class="status-filter-chip"
            :class="{ active: selectedStatus === option.value }"
            @tap="selectStatus(option.value)"
          >
            <text>{{ option.label }}</text>
          </view>
        </view>
      </view>

      <view v-if="loading" class="loading-state">
        <text>加载中...</text>
      </view>

      <StaffEmptyState
        v-else-if="purchaseLists.length === 0"
        card
        icon="📋"
        title="暂无采购清单"
        hint="可以先在上方选择日期，生成第一张日采清单"
      />

      <view v-else class="list-items">
        <view
          v-for="list in purchaseLists"
          :key="list.id"
          class="list-item"
          @tap="goToDetail(list.id)"
        >
          <view class="item-top">
            <view class="target-line">
              <text class="target-date">{{ formatDate(list.targetDate) }}</text>
              <text class="kind-badge" :class="getListKindClass(list)">
                {{ getListKindText(list) }}
              </text>
            </view>
            <StaffStatusBadge
              :label="getStatusText(list.status)"
              :tone="getStatusTone(list.status)"
              size="sm"
            />
          </view>

          <view class="item-metrics">
            <text class="metric">{{ list.itemCount }} 种原料</text>
            <text v-if="list.recordsCount !== undefined" class="metric">
              {{ list.recordsCount }} 条记录
            </text>
            <text v-if="list.orderImportCount > 0" class="metric import-metric">
              含截图 {{ list.orderImportCount }} 笔
            </text>
            <text
              v-if="list.totalActualCost !== undefined && list.totalActualCost > 0"
              class="amount"
            >
              ¥{{ Number(list.totalActualCost).toFixed(2) }}
            </text>
          </view>

          <view class="item-meta">
            <text class="create-time">创建于 {{ formatDateTime(list.createdAt) }}</text>
            <view class="item-meta-right">
              <text v-if="list.completedAt" class="done-time">
                {{ formatDate(list.completedAt) }} 完成
              </text>
              <text
                v-if="list.status === 'PENDING' && !list.reimbursementId"
                class="delete-link"
                @tap.stop="confirmDeletePurchaseList(list.id)"
              >
                删除
              </text>
            </view>
          </view>
        </view>
      </view>

      <view v-if="hasMore && !loading && purchaseLists.length > 0" class="load-more" @tap="loadMore">
        <text>加载更多</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffStatusBadge from '../../components/staff/StaffStatusBadge.vue';
import StaffEmptyState from '../../components/staff/StaffEmptyState.vue';
import {
  deletePurchaseList,
  generatePurchaseList,
  getPurchaseLists,
  listReplenishmentRecords,
  previewPurchaseList,
} from './api/purchasing';

interface DateOption {
  label: string;
  date: string;
  shortDate: string;
  dayText: string;
}

interface DateOverview {
  date: string;
  state: 'GENERATE' | 'SUPPLEMENT' | 'EXISTING' | 'EMPTY' | 'PAST';
  actionType: 'generate' | 'view' | 'none';
  generateMode: 'initial' | 'supplement' | 'none';
  statusText: string;
  chipText: string;
  summaryLine: string;
  hintText: string;
  orderCount: number;
  itemCount: number;
  estimatedCost: number;
  pendingAppendOrderCount: number;
  pendingAppendEstimatedCost: number;
  listCount: number;
  completedListCount: number;
  pendingListCount: number;
  existingList: any | null;
}

const statusOptions = [
  { label: '全部', value: '' },
  { label: '待采购', value: 'PENDING' },
  { label: '已完成', value: 'COMPLETED' },
];

const selectedStatus = ref('');
const purchaseLists = ref<any[]>([]);
const loading = ref(false);
const replenishmentPending = ref(0);
const replenishmentOverdue = ref(false);
const generating = ref(false);
const currentPage = ref(1);
const pageSize = 20;
const total = ref(0);
const hasMore = computed(() => purchaseLists.value.length < total.value);
const isMounted = ref(false);

const todayString = ref('');
const selectedTargetDate = ref('');
const dateOverviewMap = ref<Record<string, DateOverview>>({});
const overviewLoadingMap = ref<Record<string, boolean>>({});

const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const createDateByOffset = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date;
};

const compareDateStrings = (left: string, right: string) => left.localeCompare(right);

const formatShortMonthDay = (dateStr: string) => {
  if (!dateStr) {
    return '--';
  }
  const date = new Date(dateStr);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

const formatWeekday = (dateStr: string) => {
  if (!dateStr) {
    return '';
  }
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return weekdays[new Date(dateStr).getDay()];
};

const formatSummaryDate = (dateStr: string) => {
  if (!dateStr) {
    return '请选择生产日期';
  }
  return `${dateStr} ${formatWeekday(dateStr)}`;
};

const formatCurrency = (amount: number) => `¥${amount.toFixed(2)}`;

const normalizeAmount = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

const sortPurchaseListsByCreatedAtDesc = (lists: any[]) =>
  [...lists].sort(
    (left, right) =>
      new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime(),
  );

const quickDateOptions = computed<DateOption[]>(() => {
  const labels = ['今天', '明天', '后天'];
  return labels.map((label, index) => {
    const date = createDateByOffset(index);
    const dateStr = getLocalDateString(date);
    return {
      label,
      date: dateStr,
      shortDate: `${formatShortMonthDay(dateStr)} ${formatWeekday(dateStr)}`,
      dayText: formatShortMonthDay(dateStr),
    };
  });
});

const isCustomDateSelected = computed(
  () =>
    !!selectedTargetDate.value &&
    !quickDateOptions.value.some((option) => option.date === selectedTargetDate.value),
);

const customDateDisplay = computed(() => {
  if (!selectedTargetDate.value) {
    return '选择';
  }

  return isCustomDateSelected.value
    ? formatShortMonthDay(selectedTargetDate.value)
    : '选择';
});

const createFallbackOverview = (date: string): DateOverview => {
  const isPast = !!date && compareDateStrings(date, todayString.value) < 0;

  if (isPast) {
    return {
      date,
      state: 'PAST',
      actionType: 'none',
      generateMode: 'none',
      statusText: '过去日期不可生成',
      chipText: '不可生成',
      summaryLine: '过去日期不支持生成日采清单',
      hintText: '请选择今天或未来日期进行采购安排',
      orderCount: 0,
      itemCount: 0,
      estimatedCost: 0,
      pendingAppendOrderCount: 0,
      pendingAppendEstimatedCost: 0,
      listCount: 0,
      completedListCount: 0,
      pendingListCount: 0,
      existingList: null,
    };
  }

  return {
    date,
    state: 'EMPTY',
    actionType: 'none',
    generateMode: 'none',
    statusText: '暂无待采购订单',
    chipText: '无订单',
    summaryLine: '暂无待采购订单',
    hintText: '可以切换其他日期，或先确认该日期是否已有付款订单',
    orderCount: 0,
    itemCount: 0,
    estimatedCost: 0,
    pendingAppendOrderCount: 0,
    pendingAppendEstimatedCost: 0,
    listCount: 0,
    completedListCount: 0,
    pendingListCount: 0,
    existingList: null,
  };
};

const buildSummaryLine = (orderCount: number, itemCount: number) => {
  // 采购管理页不展示预估金额，只展示订单/原料数
  return [`${orderCount}个待采购订单`, `${itemCount}种原料`].join(' · ');
};

const buildExistingSummaryLine = (
  orderCount: number,
  itemCount: number,
  amount: number,
  amountLabel: string,
) => {
  const parts = [`${orderCount}个关联订单`, `${itemCount}种原料`];
  if (amount > 0) {
    parts.push(`${amountLabel} ${formatCurrency(amount)}`);
  }
  return parts.join(' · ');
};

const buildExistingSummaryWithPendingAppend = (
  orderCount: number,
  itemCount: number,
  amount: number,
  amountLabel: string,
  pendingAppendOrderCount: number,
) => {
  const parts = [buildExistingSummaryLine(orderCount, itemCount, amount, amountLabel)];
  if (pendingAppendOrderCount > 0) {
    parts.push(`新增${pendingAppendOrderCount}单待合并`);
  }
  return parts.join(' · ');
};

const buildCompletedSummaryLine = (
  completedListCount: number,
  orderCount: number,
  amount: number,
  amountLabel: string,
) => {
  const parts = [
    completedListCount > 1 ? `${completedListCount}张已完成日采清单` : '已完成日采清单',
    `${orderCount}个关联订单`,
  ];
  if (amount > 0) {
    parts.push(`${amountLabel} ${formatCurrency(amount)}`);
  }
  return parts.join(' · ');
};

const buildSupplementSummaryLine = (
  completedListCount: number,
  pendingOrderCount: number,
  itemCount: number,
) => {
  return [
    completedListCount > 1 ? `已有${completedListCount}张已完成日采清单` : '已有已完成日采清单',
    `新增${pendingOrderCount}个订单`,
    `${itemCount}种原料`,
  ].join(' · ');
};

const buildDateOverview = (date: string, existingLists: any[], preview: any | null): DateOverview => {
  if (compareDateStrings(date, todayString.value) < 0) {
    return createFallbackOverview(date);
  }

  const sortedLists = sortPurchaseListsByCreatedAtDesc(existingLists || []);
  const pendingList = sortedLists.find((list) => list.status === 'PENDING') || null;
  const completedLists = sortedLists.filter((list) => list.status === 'COMPLETED');
  const latestCompletedList = completedLists[0] || null;
  const listCount = sortedLists.length;
  const completedListCount = completedLists.length;
  const pendingListCount = pendingList ? 1 : 0;

  if (pendingList) {
    const orderCount = Array.isArray(pendingList.sourceOrderIds)
      ? pendingList.sourceOrderIds.length
      : 0;
    const itemCount = Number(pendingList.itemCount || 0);
    const actualAmount = normalizeAmount(pendingList.totalActualCost);
    const displayAmount = actualAmount;
    const displayAmountLabel = '采购';
    const pendingAppendOrderCount = Array.isArray(preview?.affectedOrders)
      ? preview.affectedOrders.length
      : 0;
    const pendingAppendEstimatedCost = normalizeAmount(preview?.totalEstimatedCost);
    const hasPendingAppendOrders = pendingAppendOrderCount > 0;

    return {
      date,
      state: 'EXISTING',
      actionType: 'view',
      generateMode: 'none',
      statusText: hasPendingAppendOrders ? '有新增订单待合并' : '已有日采清单',
      chipText: hasPendingAppendOrders ? `${pendingAppendOrderCount}单待合并` : '已有清单',
      summaryLine: hasPendingAppendOrders
        ? buildExistingSummaryWithPendingAppend(
            orderCount,
            itemCount,
            displayAmount,
            displayAmountLabel,
            pendingAppendOrderCount,
          )
        : buildExistingSummaryLine(orderCount, itemCount, displayAmount, displayAmountLabel),
      hintText: hasPendingAppendOrders
        ? '该日期已有待采购日采清单，但新增了已付款订单。进入详情后可一键合并，无需新建第二张清单。'
        : '该日期已有待采购日采清单，可直接进入详情继续采购。',
      orderCount,
      itemCount,
      estimatedCost: displayAmount,
      pendingAppendOrderCount,
      pendingAppendEstimatedCost,
      listCount,
      completedListCount,
      pendingListCount,
      existingList: pendingList,
    };
  }

  const orderCount = Array.isArray(preview?.affectedOrders) ? preview.affectedOrders.length : 0;
  const itemCount = Number(preview?.itemCount || 0);
  const estimatedCost = normalizeAmount(preview?.totalEstimatedCost);

  if (completedListCount > 0) {
    const totalCompletedOrders = completedLists.reduce((sum, list) => {
      return sum + (Array.isArray(list.sourceOrderIds) ? list.sourceOrderIds.length : 0);
    }, 0);
    const totalCompletedAmount = completedLists.reduce((sum, list) => {
      return sum + normalizeAmount(list.totalActualCost);
    }, 0);

    if (orderCount > 0) {
      return {
        date,
        state: 'SUPPLEMENT',
        actionType: 'generate',
        generateMode: 'supplement',
        statusText: '可生成增量清单',
        chipText: `${orderCount}单待补采`,
        summaryLine: buildSupplementSummaryLine(
          completedListCount,
          orderCount,
          itemCount,
        ),
        hintText:
          '该日期已有已完成日采清单。本次会新建一张独立的增量日采清单，只处理新增订单，不影响原已完成清单。',
        orderCount,
        itemCount,
        estimatedCost,
        pendingAppendOrderCount: 0,
        pendingAppendEstimatedCost: 0,
        listCount,
        completedListCount,
        pendingListCount,
        existingList: latestCompletedList,
      };
    }

    return {
      date,
      state: 'EXISTING',
      actionType: 'view',
      generateMode: 'none',
      statusText: completedListCount > 1 ? `已有${completedListCount}张日采清单` : '已有日采清单',
      chipText: completedListCount > 1 ? `${completedListCount}张已完成` : '已完成',
      summaryLine: buildCompletedSummaryLine(
        completedListCount,
        totalCompletedOrders,
        totalCompletedAmount,
        '累计采购',
      ),
      hintText:
        completedListCount > 1
          ? '该日期采购已完成，下方列表可查看当天全部日采清单。'
          : '该日期采购已完成，可进入清单查看记录或继续报销流程。',
      orderCount: totalCompletedOrders,
      itemCount: completedLists.reduce((sum, list) => sum + Number(list.itemCount || 0), 0),
      estimatedCost: totalCompletedAmount,
      pendingAppendOrderCount: 0,
      pendingAppendEstimatedCost: 0,
      listCount,
      completedListCount,
      pendingListCount,
      existingList: latestCompletedList,
    };
  }

  if (orderCount > 0) {
    return {
      date,
      state: 'GENERATE',
      actionType: 'generate',
      generateMode: 'initial',
      statusText: '可生成日采清单',
      chipText: `${orderCount}单待采购`,
      summaryLine: buildSummaryLine(orderCount, itemCount),
      hintText:
        date === todayString.value
          ? '当天清单可直接生成，便于员工马上开始采购'
          : '这不是当天生产清单，生成前会再次确认，避免误选日期',
      orderCount,
      itemCount,
      estimatedCost,
      pendingAppendOrderCount: 0,
      pendingAppendEstimatedCost: 0,
      listCount,
      completedListCount,
      pendingListCount,
      existingList: null,
    };
  }

  return createFallbackOverview(date);
};

const getDateOverview = (date: string) => {
  if (!date) {
    return createFallbackOverview(todayString.value);
  }
  return dateOverviewMap.value[date] || createFallbackOverview(date);
};

const selectedDateOverview = computed(() => getDateOverview(selectedTargetDate.value));
const selectedOverviewLoading = computed(() => !!overviewLoadingMap.value[selectedTargetDate.value]);

const customDateMetaText = computed(() => {
  if (!selectedTargetDate.value || !isCustomDateSelected.value) {
    return '手动选择';
  }
  return getDateOverview(selectedTargetDate.value).chipText;
});

const shouldShowPreviewButton = computed(() => selectedDateOverview.value.actionType === 'generate');

const previewActionText = computed(() =>
  selectedDateOverview.value.generateMode === 'supplement' ? '预览新增日采需求' : '预览日采需求',
);

const primaryActionText = computed(() => {
  if (selectedOverviewLoading.value) {
    return '加载中...';
  }

  switch (selectedDateOverview.value.actionType) {
    case 'view':
      if (
        selectedDateOverview.value.pendingAppendOrderCount === 0 &&
        selectedDateOverview.value.completedListCount > 1 &&
        selectedDateOverview.value.pendingListCount === 0
      ) {
        return '查看最新日采清单';
      }
      return selectedDateOverview.value.pendingAppendOrderCount > 0
        ? '查看并合并订单'
        : '查看日采清单';
    case 'generate':
      return selectedDateOverview.value.generateMode === 'supplement'
        ? '生成增量日采清单'
        : '生成日采清单';
    default:
      return '暂无待采购订单';
  }
});

const fetchDateOverview = async (date: string) => {
  if (!date) {
    return;
  }

  overviewLoadingMap.value = {
    ...overviewLoadingMap.value,
    [date]: true,
  };

  try {
    const [listRes, previewRes]: any = await Promise.all([
      getPurchaseLists({
        kind: 'ORDER_DEMAND',
        startDate: date,
        endDate: date,
        page: 1,
        pageSize: 20,
      }),
      previewPurchaseList({
        startDate: date,
      }),
    ]);

    const existingLists =
      listRes?.code === 0 && Array.isArray(listRes.data?.list) ? listRes.data.list : [];
    const preview = previewRes?.code === 0 ? previewRes.data : null;

    dateOverviewMap.value = {
      ...dateOverviewMap.value,
      [date]: buildDateOverview(date, existingLists, preview),
    };
  } catch (error) {
    console.error('加载日期采购概览失败', date, error);
    dateOverviewMap.value = {
      ...dateOverviewMap.value,
      [date]: createFallbackOverview(date),
    };
  } finally {
    overviewLoadingMap.value = {
      ...overviewLoadingMap.value,
      [date]: false,
    };
  }
};

const refreshDateOverviews = async () => {
  const dates = new Set<string>(quickDateOptions.value.map((option) => option.date));
  if (selectedTargetDate.value) {
    dates.add(selectedTargetDate.value);
  }

  await Promise.all(Array.from(dates).map((date) => fetchDateOverview(date)));

  if (selectedTargetDate.value && !dateOverviewMap.value[selectedTargetDate.value]) {
    await fetchDateOverview(selectedTargetDate.value);
  }
};

const loadPurchaseLists = async (refresh = false) => {
  if (refresh) {
    currentPage.value = 1;
    purchaseLists.value = [];
  }

  loading.value = true;

  try {
    const params: any = {
      kind: 'ORDER_DEMAND',
      page: currentPage.value,
      pageSize,
    };

    if (selectedStatus.value) {
      params.status = selectedStatus.value;
    }

    const res: any = await getPurchaseLists(params);

    if (res.code === 0) {
      if (refresh) {
        purchaseLists.value = res.data.list;
      } else {
        purchaseLists.value.push(...res.data.list);
      }
      total.value = res.data.total;
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' });
    }
  } catch (error) {
    console.error('加载采购清单失败', error);
    uni.showToast({ title: '加载失败', icon: 'none' });
  } finally {
    loading.value = false;
  }
};

const loadMore = () => {
  if (!loading.value && hasMore.value) {
    currentPage.value++;
    loadPurchaseLists();
  }
};

const selectStatus = (status: string) => {
  if (selectedStatus.value === status) {
    return;
  }

  selectedStatus.value = status;
  loadPurchaseLists(true);
};

const selectTargetDate = async (date: string) => {
  if (selectedTargetDate.value === date) {
    return;
  }

  selectedTargetDate.value = date;
  if (!dateOverviewMap.value[date]) {
    await fetchDateOverview(date);
  }
};

const onTargetDateChange = async (e: any) => {
  const nextDate = e.detail.value;
  if (!nextDate) {
    return;
  }

  selectedTargetDate.value = nextDate;
  await fetchDateOverview(nextDate);
};

const previewSelectedDate = () => {
  if (!selectedTargetDate.value) {
    uni.showToast({ title: '请先选择制作日期', icon: 'none' });
    return;
  }

  uni.navigateTo({
    url: `/pages/staff-purchasing/preview?startDate=${selectedTargetDate.value}`,
  });
};

const generateList = async () => {
  if (!selectedTargetDate.value) {
    uni.showToast({ title: '请选择制作日期', icon: 'none' });
    return;
  }

  const today = todayString.value;
  const isSupplemental = selectedDateOverview.value.generateMode === 'supplement';

  if (compareDateStrings(selectedTargetDate.value, today) < 0) {
    uni.showToast({ title: '不能生成过去日期的日采清单', icon: 'none' });
    return;
  }

  const submitGenerateRequest = async () => {
    generating.value = true;

    try {
      const response: any = await generatePurchaseList({
        startDate: selectedTargetDate.value,
      });

      if (response.code === 0) {
        const result = response.data || {};
        const fullyCoveredByInventory = result.fullyCoveredByInventory === true;
        uni.showToast({
          title: fullyCoveredByInventory
            ? '库存已分配'
            : isSupplemental
              ? '增量清单已生成'
              : '生成成功',
          icon: 'success',
        });
        await Promise.all([
          loadPurchaseLists(true),
          refreshDateOverviews(),
        ]);
      } else {
        uni.showToast({ title: response.message || '生成失败', icon: 'none' });
      }
    } catch (error: any) {
      console.error('生成日采清单失败', error);
      uni.showToast({ title: error.message || '生成失败', icon: 'none' });
    } finally {
      generating.value = false;
    }
  };

  const showFinalConfirm = (title: string, content: string) => {
    uni.showModal({
      title,
      content,
      confirmText: '确认生成',
      success: async (res) => {
        if (res.confirm) {
          await submitGenerateRequest();
        }
      },
    });
  };

  if (selectedTargetDate.value !== today) {
    showFinalConfirm(
      '非当天采购提醒',
      isSupplemental
        ? `当前日期是 ${today}，你选择为 ${selectedTargetDate.value} 生成增量日采清单。系统只会处理这一天新增的已付款订单，不会影响已完成清单，请确认是否继续。`
        : `当前日期是 ${today}，你选择生成的是 ${selectedTargetDate.value} 的日采清单。这不是当天生产清单，请确认是否继续。`,
    );
    return;
  }

  showFinalConfirm(
    isSupplemental ? '生成增量日采清单' : '生成日采清单',
    isSupplemental
      ? `该日期已有已完成日采清单。本次只会把 ${selectedTargetDate.value} 新增的已付款订单生成一张独立的增量日采清单，不会影响原已完成清单，确认继续？`
      : `将根据 ${selectedTargetDate.value} 制作日期的已付款订单生成日采清单，确认继续？`,
  );
};

const handlePrimaryAction = () => {
  const overview = selectedDateOverview.value;

  if (overview.actionType === 'view' && overview.existingList?.id) {
    goToDetail(overview.existingList.id);
    return;
  }

  if (overview.actionType === 'generate') {
    generateList();
  }
};

const goToDetail = (id: string) => {
  uni.navigateTo({
    url: `/pages/staff-purchasing/detail?id=${id}`,
  });
};

const loadReplenishmentBadge = async () => {
  try {
    const res: any = await listReplenishmentRecords({
      arrival: 'IN_TRANSIT',
      page: 1,
      pageSize: 50,
    });
    if (res?.code === 0) {
      const list = Array.isArray(res.data?.list) ? res.data.list : [];
      replenishmentPending.value = Number(res.data?.total || 0);
      replenishmentOverdue.value = list.some((record: any) => {
        if (!record.expectedDeliveryAt) return false;
        const expected = new Date(record.expectedDeliveryAt);
        if (Number.isNaN(expected.getTime())) return false;
        const endOfDay = new Date(
          expected.getFullYear(),
          expected.getMonth(),
          expected.getDate() + 1,
          0,
          0,
          0,
          0,
        ).getTime();
        return Date.now() >= endOfDay;
      });
    }
  } catch {
    // 角标失败不影响主列表
  }
};

const goToStockCreate = () => {
  uni.navigateTo({
    url: '/pages/staff-purchasing/replenishment/index',
  });
};

const isTastingPurchaseList = (list?: any) => {
  return Boolean(list?.isTastingPack || list?.sourceTastingPackPlanId);
};

const getListKindText = (listOrKind?: any) => {
  if (typeof listOrKind === 'object' && listOrKind !== null) {
    if (isTastingPurchaseList(listOrKind)) {
      return listOrKind.purchaseTagLabel || '试吃装采购';
    }
    const kind = listOrKind.kind || 'ORDER_DEMAND';
    return kind === 'STOCK_REPLENISHMENT' ? '补货' : '鲜食日采';
  }
  const kindMap: Record<string, string> = {
    ORDER_DEMAND: '鲜食日采',
    STOCK_REPLENISHMENT: '补货',
  };
  return kindMap[listOrKind || 'ORDER_DEMAND'] || '鲜食日采';
};

const getListKindClass = (listOrKind?: any) => {
  if (typeof listOrKind === 'object' && listOrKind !== null) {
    if (isTastingPurchaseList(listOrKind)) return 'tasting';
    return listOrKind.kind === 'STOCK_REPLENISHMENT' ? 'stock' : 'order';
  }
  return listOrKind === 'STOCK_REPLENISHMENT' ? 'stock' : 'order';
};

const getStatusText = (status: string) => {
  const statusMap: Record<string, string> = {
    PENDING: '待采购',
    COMPLETED: '已完成',
  };
  return statusMap[status] || status;
};

const getStatusClass = (status: string) => {
  const classMap: Record<string, string> = {
    DRAFT: 'draft',
    PENDING: 'pending',
    COMPLETED: 'completed',
  };
  return classMap[status] || '';
};

const getStatusTone = (status: string): 'pending' | 'done' | 'danger' | 'neutral' => {
  if (status === 'PENDING') return 'pending';
  if (status === 'COMPLETED') return 'done';
  return 'neutral';
};

const getSummaryStatusClass = (state: DateOverview['state']) => {
  const classMap: Record<DateOverview['state'], string> = {
    GENERATE: 'generate',
    SUPPLEMENT: 'supplement',
    EXISTING: 'existing',
    EMPTY: 'empty',
    PAST: 'past',
  };
  return classMap[state];
};

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month}月${day}日`;
};

const formatDateTime = (dateStr: string) => {
  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  return `${month}/${day} ${hours}:${minutes}`;
};

const confirmDeletePurchaseList = (id: string) => {
  uni.showModal({
    title: '删除采购清单',
    content: '确认删除该采购清单？删除后所有关联订单将回退到"已付款"状态',
    confirmColor: '#ff4d4f',
    success: async (res) => {
      if (res.confirm) {
        try {
          const response: any = await deletePurchaseList(id);

          if (response.code === 0) {
            uni.showToast({ title: '删除成功', icon: 'success' });
            await Promise.all([
              loadPurchaseLists(true),
              refreshDateOverviews(),
            ]);
          } else {
            uni.showToast({ title: response.message || '删除失败', icon: 'none' });
          }
        } catch (error: any) {
          console.error('删除采购清单失败', error);
          uni.showToast({ title: error.message || '删除失败', icon: 'none' });
        }
      }
    },
  });
};

onMounted(() => {
  // 进入页面固定落在「今天」，不再自动跳到其他有订单的日期
  todayString.value = getLocalDateString();
  selectedTargetDate.value = todayString.value;
  loadPurchaseLists();
  refreshDateOverviews();
  isMounted.value = true;
});

onShow(() => {
  void loadReplenishmentBadge();
  if (isMounted.value) {
    todayString.value = getLocalDateString();
    loadPurchaseLists(true);
    refreshDateOverviews();
  }
});
</script>

<style scoped lang="scss">
.purchasing-page {
  min-height: 100vh;
  background-color: #fbfcf7;
  padding-top: 24rpx;
  padding-bottom: 48rpx;
}

.planning-card,
.filters,
.purchase-lists {
  margin: 0 32rpx 24rpx;
}

.quick-entry-card {
  margin: 0 32rpx 24rpx;
  padding: 28rpx;
  border-radius: 24rpx;
  background: linear-gradient(135deg, #1e3a2f 0%, #173026 100%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.12);
}

.quick-entry-copy {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.quick-entry-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #f3eddd;
}

.quick-entry-subtitle {
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.78);
  line-height: 1.5;
}

.quick-entry-arrow {
  font-size: 40rpx;
  color: rgba(243, 237, 221, 0.6);
}

.planning-card,
.filters {
  background-color: #fbfcf7;
  border-radius: 24rpx;
  padding: 28rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.04);
}

.section-heading {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  margin-bottom: 24rpx;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.section-subtitle {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.planning-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 12rpx;
}

.planning-hint {
  font-size: 22rpx;
  color: #6b6653;
}

.date-chip-group {
  display: flex;
  gap: 10rpx;
  overflow-x: auto;
}

.date-chip-picker {
  flex: 0 0 148rpx;
}

.date-chip {
  width: 148rpx;
  flex: 0 0 148rpx;
  border-radius: 16rpx;
  padding: 14rpx 16rpx;
  background: #f6efe0;
  border: 2rpx solid #eadfc6;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6rpx;
  box-sizing: border-box;

  &.active {
    border-color: #1e3a2f;
    background: #1e3a2f;
    box-shadow: 0 10rpx 24rpx rgba(30, 46, 36, 0.18);

    .chip-label,
    .chip-date {
      color: #f3eddd;
    }

    .chip-meta {
      color: rgba(243, 237, 221, 0.8);
    }
  }

  &.muted:not(.active) {
    background: #ffffff;
    border-color: #eef1e2;
  }
}

.more-date-chip {
  background: linear-gradient(135deg, #eef2e4 0%, #e2e8d4 100%);
}

.chip-label {
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
}

.chip-date {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.chip-meta {
  font-size: 20rpx;
  color: #6b6653;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.date-summary-card {
  margin-top: 24rpx;
  border-radius: 24rpx;
  background: linear-gradient(180deg, #f6efe0 0%, #ecdfc6 100%);
  padding: 24rpx;
}

.summary-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16rpx;
  margin-bottom: 20rpx;
}

.summary-date-block {
  display: flex;
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: 16rpx;
}

.summary-date {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.summary-status {
  align-self: center;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;

  &.generate {
    background: rgba(176, 141, 79, 0.14);
    color: #7a5c28;
  }

  &.supplement {
    background: rgba(176, 141, 79, 0.14);
    color: #7a5c28;
  }

  &.existing {
    background: rgba(30, 58, 47, 0.12);
    color: #7a5c28;
  }

  &.empty {
    background: rgba(0, 0, 0, 0.06);
    color: #26261f;
  }

  &.past {
    background: rgba(180, 85, 63, 0.12);
    color: #b4553f;
  }
}

.summary-tag {
  font-size: 22rpx;
  color: #7a5c28;
  background: rgba(176, 141, 79, 0.16);
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
}

.summary-loading {
  padding: 24rpx 0;

  text {
    font-size: 26rpx;
    color: #6b6653;
  }
}

.summary-body {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.summary-line {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 600;
  line-height: 1.5;
}

.summary-hint {
  font-size: 24rpx;
  color: #7a5c28;
  line-height: 1.6;
}

.summary-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;

  &.single-action {
    .summary-btn {
      width: 100%;
    }
  }
}

.summary-btn {
  flex: 1;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  border: none;
  font-size: 28rpx;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;

  &.secondary {
    background: #fbfcf7;
    color: #7a5c28;
    border: 1rpx solid rgba(176, 141, 79, 0.35);
  }

  &.primary {
    background: linear-gradient(135deg, #1e3a2f 0%, #173026 100%);
    color: #f3eddd;
    box-shadow: 0 10rpx 24rpx rgba(30, 46, 36, 0.24);
  }

  &[disabled] {
    background: #f0f3e9;
    color: #6b6653;
    box-shadow: none;
  }
}

.filter-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24rpx;
}

.filter-item-stack {
  flex-direction: column;
  align-items: flex-start;
}

.filter-label {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 600;
}

.status-filter-group {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  width: 100%;
}

.status-filter-group.compact {
  width: auto;
  flex: 0 1 auto;
  flex-wrap: nowrap;
  gap: 8rpx;
}

.status-filter-chip {
  min-width: 132rpx;
  height: 64rpx;
  padding: 0 24rpx;
  flex-shrink: 0;
  border-radius: 999rpx;
  background-color: #fbfcf7;
  color: #26261f;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;

  text {
    font-size: 26rpx;
    font-weight: 500;
  }

  .status-filter-group.compact & {
    min-width: 0;
    height: 54rpx;
    padding: 0 16rpx;

    text {
      font-size: 22rpx;
    }
  }

  &.active {
    background: #1e3a2f;
    color: #f3eddd;
    box-shadow: 0 8rpx 18rpx rgba(30, 46, 36, 0.25);
  }
}

.purchase-lists {
  padding: 0;
}

.list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin: 0 0 18rpx;

  .section-title {
    font-size: 30rpx;
    white-space: nowrap;
  }
}

.loading-state,
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 80rpx 32rpx;
  background: #fbfcf7;
  border-radius: 24rpx;

  text {
    font-size: 28rpx;
    color: #6b6653;
  }

  .empty-icon {
    font-size: 120rpx;
    margin-bottom: 24rpx;
  }

  .empty-text {
    font-size: 28rpx;
    color: #26261f;
    margin-bottom: 12rpx;
  }

  .empty-hint {
    font-size: 24rpx;
    color: #6b6653;
    text-align: center;
    line-height: 1.6;
  }
}

.list-items {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.list-item {
  background-color: #fbfcf7;
  border-radius: 20rpx;
  padding: 22rpx 24rpx;
  box-shadow: 0 6rpx 18rpx rgba(30, 46, 36, 0.04);

  .item-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12rpx;

    .target-line {
      display: flex;
      align-items: center;
      gap: 12rpx;
      flex-wrap: wrap;
    }

    .target-date {
      font-size: 30rpx;
      font-weight: bold;
      color: #26261f;
    }

    .kind-badge {
      padding: 4rpx 12rpx;
      border-radius: 999rpx;
      font-size: 22rpx;
      font-weight: 600;

      &.order {
        background: #eef2e4;
        color: #1e3a2f;
      }

      &.stock {
        background: rgba(30, 58, 47, 0.14);
        color: #1e3a2f;
      }

      &.tasting {
        background: #f6efe0;
        color: #7a5c28;
        border: 1rpx solid #e8d5b0;
      }
    }

    .status-badge {
      flex-shrink: 0;
      padding: 6rpx 14rpx;
      border-radius: 8rpx;
      font-size: 22rpx;
      font-weight: bold;

      &.draft {
        background-color: #f0f3e9;
        color: #26261f;
      }

      &.pending {
        background-color: #f6efe0;
        color: #7a5c28;
      }

      &.completed {
        background-color: #eef2e4;
        color: #1e3a2f;
      }
    }
  }

  .item-metrics {
    display: flex;
    align-items: baseline;
    gap: 16rpx;
    margin-top: 10rpx;

    .metric {
      font-size: 24rpx;
      color: #6b6653;
    }

    .amount {
      margin-left: auto;
      font-size: 30rpx;
      font-weight: 800;
      color: #26261f;
      font-variant-numeric: tabular-nums;

      &.estimated {
        font-size: 26rpx;
        font-weight: 700;
        color: #6b6653;
      }
    }
  }

  .item-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12rpx;
    margin-top: 6rpx;

    .create-time {
      font-size: 22rpx;
      color: #6b6653;
    }

    .item-meta-right {
      display: flex;
      align-items: center;
      gap: 16rpx;
    }

    .done-time {
      font-size: 22rpx;
      color: #6b6653;
    }

    .delete-link {
      font-size: 22rpx;
      color: #b4453a;
      padding: 10rpx 0 10rpx 8rpx;
    }
  }
}

.load-more {
  text-align: center;
  padding: 32rpx;

  text {
    font-size: 26rpx;
    color: #7a5c28;
  }
}

.import-metric {
  color: #2f6b4f;
}

.quick-entry-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.quick-entry-badge {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #eef3e8;
  color: #2f6b4f;
  font-size: 20rpx;
}

.quick-entry-badge.overdue {
  background: #fdecea;
  color: #a12a26;
}
</style>
