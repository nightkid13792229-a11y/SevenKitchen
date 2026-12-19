<template>
  <view class="reimbursement-list-page">
    <!-- 管理员视角切换：待我审核 / 全部报销 / 我的报销 -->
    <view v-if="isAdmin" class="scope-tabs">
      <view
        v-for="tab in adminScopeTabs"
        :key="tab.value"
        class="scope-tab"
        :class="{ active: currentScope === tab.value }"
        @tap="onScopeChange(tab.value)"
      >
        <text class="scope-tab-text">{{ tab.label }}</text>
        <text
          v-if="tab.value === 'PENDING_ALL' && pendingCount > 0"
          class="scope-badge"
        >
          {{ pendingCount > 99 ? '99+' : pendingCount }}
        </text>
      </view>
    </view>

    <!-- 状态筛选 -->
    <view v-if="!isAdmin || currentScope !== 'PENDING_ALL'" class="status-tabs">
      <view
        v-for="tab in statusTabs"
        :key="tab.value"
        class="tab-item"
        :class="{ active: currentStatus === tab.value }"
        @tap="onStatusChange(tab.value)"
      >
        <text class="tab-text">{{ tab.label }}</text>
      </view>
    </view>

    <!-- 搜索与类型筛选 -->
    <view class="filter-bar">
      <view class="search-row">
        <view class="search-box">
          <input
            v-model="searchKeyword"
            class="search-input"
            placeholder="搜单号 / 提交人 / 商品"
            confirm-type="search"
            @input="onSearchInput"
            @confirm="onSearchConfirm"
          />
          <text v-if="searchKeyword" class="search-clear" @tap="clearSearch">×</text>
        </view>
        <view class="search-btn" @tap="onSearchConfirm">
          <text>搜索</text>
        </view>
      </view>
      <view class="scene-tabs">
        <view
          v-for="tab in sceneTabs"
          :key="tab.value"
          class="scene-tab"
          :class="{ active: currentSceneType === tab.value }"
          @tap="onSceneTypeChange(tab.value)"
        >
          <text>{{ tab.label }}</text>
        </view>
      </view>
    </view>

    <!-- 报销单列表 -->
    <view class="reimbursement-list">
      <view v-if="loading" class="loading-state">
        <text>加载中...</text>
      </view>

      <StaffEmptyState
        v-else-if="reimbursements.length === 0"
        icon="📄"
        title="暂无报销申请"
      />

      <view v-else class="list-items">
        <view
          v-for="item in reimbursements"
          :key="item.id"
          class="list-item"
          @tap="goToDetail(item.id)"
        >
          <!-- 报销单头部 -->
          <view class="item-header">
            <view class="header-left">
              <view class="header-title-row">
                <text class="scene-chip" :class="getSceneClass(item.sceneType)">
                  {{ getSceneLabel(item.sceneType) }}
                </text>
                <text v-if="isAdmin && currentScope !== 'MINE'" class="submitter-name">
                  {{ item.submitterName || item.submittedBy?.nickname || '同事' }}
                </text>
                <text class="claim-number">{{ item.claimNumber }}</text>
              </view>
              <text class="submit-date">{{ formatDateTime(item.submittedAt) }}</text>
            </view>
            <view class="header-right">
              <StaffStatusBadge
                :label="getStatusText(item.status)"
                :tone="getStatusTone(item.status)"
              />
            </view>
          </view>

          <!-- 金额信息 -->
          <view class="item-amount">
            <view class="amount-row">
              <text class="label">报销金额:</text>
              <text class="value actual">¥{{ item.totalActualCost.toFixed(2) }}</text>
            </view>
          </view>

          <view v-if="item.itemsSummary || getExpenseSummary(item)" class="item-summary">
            <text class="summary-text">{{ item.itemsSummary || getExpenseSummary(item) }}</text>
          </view>
          <view v-if="item.notes" class="item-summary">
            <text class="summary-text">备注: {{ item.notes }}</text>
          </view>
          <view v-if="getInboundText(item)" class="item-inbound-row">
            <text class="inbound-chip" :class="getInboundTone(item)">
              {{ getInboundText(item) }}
            </text>
          </view>

          <!-- 报销处理信息 -->
          <view v-if="item.status !== 'PENDING_REVIEW'" class="item-review">
            <text class="review-info">
              报销处理人: {{ item.reviewedBy?.nickname || '-' }}
            </text>
            <text v-if="item.reviewComment" class="review-comment">
              备注: {{ item.reviewComment }}
            </text>
          </view>
        </view>
      </view>

    <!-- 加载更多 -->
    <view v-if="hasMore && !loading && reimbursements.length > 0" class="load-more" @tap="loadMore">
      <text>加载更多</text>
    </view>
  </view>
  </view>

  <!-- 底部申请按钮 -->
  <StaffBottomBar>
    <button class="submit-btn" @tap="goToSubmit">
      <text>申请报销</text>
    </button>
  </StaffBottomBar>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import StaffStatusBadge from '../../../components/staff/StaffStatusBadge.vue';
import StaffEmptyState from '../../../components/staff/StaffEmptyState.vue';
import StaffBottomBar from '../../../components/staff/StaffBottomBar.vue';
import { getMyReimbursements } from '../api/purchasing';
import { summarizeReimbursementCustomFees } from '../constants/reimbursement';
import { getStoredUser } from '../../../utils/account';

const storedUser = getStoredUser();
const currentRole = String(
  storedUser?.role || storedUser?.user?.role || '',
).toUpperCase();
const isAdmin = computed(() => currentRole === 'ADMIN');

type AdminScope = 'PENDING_ALL' | 'ALL' | 'MINE';
const adminScopeTabs: Array<{ label: string; value: AdminScope }> = [
  { label: '待我审核', value: 'PENDING_ALL' },
  { label: '全部报销', value: 'ALL' },
  { label: '我的报销', value: 'MINE' },
];
const currentScope = ref<AdminScope>(isAdmin.value ? 'PENDING_ALL' : 'MINE');
const pendingCount = ref(0);

// 状态筛选标签（合并已驳回与需重提，与电脑端保持一致）
const statusTabs = [
  { label: '全部', value: '' },
  { label: '待审核', value: 'PENDING_REVIEW' },
  { label: '已报销', value: 'REIMBURSED' },
  { label: '已驳回', value: 'REJECTED_ALL' },
];

type SceneFilter = '' | 'OFFLINE' | 'PURCHASE' | 'OPERATING';
const sceneTabs: Array<{ label: string; value: SceneFilter }> = [
  { label: '全部类型', value: '' },
  { label: '线下现买', value: 'OFFLINE' },
  { label: '网购采购', value: 'PURCHASE' },
  { label: '经营费用', value: 'OPERATING' },
];

// 状态管理
const currentStatus = ref('');
const currentSceneType = ref<SceneFilter>('');
const searchKeyword = ref('');
const reimbursements = ref<any[]>([]);
const loading = ref(false);
const currentPage = ref(1);
const pageSize = 20;
const total = ref(0);
const isMounted = ref(false);
const hasMore = computed(() => reimbursements.value.length < total.value);

// 页面加载
onMounted(() => {
  if (isAdmin.value) {
    uni.setNavigationBarTitle({ title: '报销管理' });
  }
  loadReimbursements();
  isMounted.value = true;
});

onShow(() => {
  if (isMounted.value) {
    loadReimbursements(true);
  }
});

// 加载报销单列表
const loadReimbursements = async (refresh = false) => {
  if (refresh) {
    currentPage.value = 1;
    reimbursements.value = [];
  }

  loading.value = true;

  try {
    const params: any = {
      page: currentPage.value,
      pageSize,
    };

    if (isAdmin.value) {
      params.scope = currentScope.value;
    }

    // 只有在选择了具体状态且不是「待我审核」时才传递 status 参数
    if (currentStatus.value && (!isAdmin.value || currentScope.value !== 'PENDING_ALL')) {
      params.status = currentStatus.value;
    }

    if (currentSceneType.value) {
      params.sceneType = currentSceneType.value;
    }

    if (searchKeyword.value.trim()) {
      params.keyword = searchKeyword.value.trim();
    }

    const res: any = await getMyReimbursements(params);

    if (res.code === 0) {
      if (refresh) {
        reimbursements.value = res.data.list;
      } else {
        reimbursements.value.push(...res.data.list);
      }
      total.value = res.data.total;
      if (typeof res.data.pendingCount === 'number') {
        pendingCount.value = res.data.pendingCount;
      }
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' });
    }
  } catch (error: any) {
    console.error('加载报销单失败', error);
    uni.showToast({ title: '加载失败', icon: 'none' });
  } finally {
    loading.value = false;
  }
};

// 加载更多
const loadMore = () => {
  if (!loading.value && hasMore.value) {
    currentPage.value++;
    loadReimbursements();
  }
};

// 状态变更
const onStatusChange = (status: string) => {
  currentStatus.value = status;
  loadReimbursements(true);
};

// 管理员视角切换
const onScopeChange = (scope: AdminScope) => {
  currentScope.value = scope;
  currentStatus.value = '';
  loadReimbursements(true);
};

const onSceneTypeChange = (sceneType: SceneFilter) => {
  currentSceneType.value = sceneType;
  loadReimbursements(true);
};

let searchTimer: any = null;
const onSearchInput = () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    loadReimbursements(true);
  }, 350);
};

const onSearchConfirm = () => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  loadReimbursements(true);
};

const clearSearch = () => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  searchKeyword.value = '';
  loadReimbursements(true);
};

const getSceneLabel = (sceneType?: string) => {
  if (sceneType === 'OFFLINE') return '线下现买';
  if (sceneType === 'PURCHASE') return '网购采购';
  if (sceneType === 'OPERATING') return '经营费用';
  return '报销';
};

const getSceneClass = (sceneType?: string) => {
  if (sceneType === 'OFFLINE') return 'offline';
  if (sceneType === 'PURCHASE') return 'purchase';
  return 'operating';
};

const getInboundText = (item: any) => {
  if (item.sceneType !== 'OFFLINE') return '';
  if (item.inboundStatus === 'INBOUNDED') return '已同步入库';
  if (item.inboundStatus === 'SKIPPED') return '仅打款未入库';
  return '待审核入库';
};

const getInboundTone = (item: any) => {
  if (item.inboundStatus === 'INBOUNDED') return 'done';
  if (item.inboundStatus === 'SKIPPED') return 'muted';
  return 'pending';
};

// 跳转详情
const goToDetail = (id: string) => {
  uni.navigateTo({
    url: `/pages/staff-purchasing/reimbursement/detail?id=${id}`,
  });
};

// 跳转申请报销页面
const goToSubmit = () => {
  uni.navigateTo({
    url: '/pages/staff-purchasing/reimbursement/submit',
  });
};

// 获取状态文本
const getStatusText = (status: string) => {
  const statusMap: Record<string, string> = {
    'PENDING_REVIEW': '待审核',
    'REIMBURSED': '已报销',
    'REJECTED': '已驳回',
    'REQUIRES_RESUBMIT': '需重新提交',
  };
  return statusMap[status] || status;
};

// 获取状态样式类
const getStatusClass = (status: string) => {
  const classMap: Record<string, string> = {
    'PENDING_REVIEW': 'pending',
    'REIMBURSED': 'reimbursed',
    'REJECTED': 'rejected',
    'REQUIRES_RESUBMIT': 'resubmit',
  };
  return classMap[status] || '';
};

const getStatusTone = (status: string): 'pending' | 'done' | 'danger' | 'neutral' => {
  if (status === 'REIMBURSED') return 'done';
  if (status === 'REJECTED') return 'danger';
  if (status === 'PENDING_REVIEW' || status === 'REQUIRES_RESUBMIT') return 'pending';
  return 'neutral';
};

// 格式化日期时间
const formatDateTime = (dateStr: string) => {
  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  return `${month}月${day}日 ${hours}:${minutes}`;
};

// 格式化日期
const formatDate = (dateStr: string) => {
  const date = new Date(dateStr);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

const getExpenseSummary = (item: any) => {
  const parts: string[] = [];
  const customFeeSummary = summarizeReimbursementCustomFees(item.customFees);

  if (item.purchaseLists?.length) {
    parts.push(`${item.purchaseLists.length}张采购清单`);
  }

  if (customFeeSummary) {
    parts.push(customFeeSummary);
  }

  if (item.platformShippingFee > 0) {
    parts.push('平台运费');
  }

  if (item.platformPackagingFee > 0) {
    parts.push('平台打包费');
  }

  return parts.join('、');
};
</script>

<style scoped lang="scss">
.reimbursement-list-page {
  min-height: 100vh;
  background-color: #fbfcf7;
  padding-top: 24rpx;
  padding-bottom: calc(180rpx + env(safe-area-inset-bottom)); // 为底部按钮留出空间
}

.bottom-action {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 24rpx 32rpx calc(24rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  box-shadow: 0 -2rpx 12rpx rgba(30, 46, 36, 0.08);
  z-index: 100;
}

.submit-btn {
  width: 100%;
  height: 96rpx;
  background: linear-gradient(135deg, #1e3a2f 0%, #173026 100%);
  border-radius: 48rpx;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4rpx 12rpx rgba(30, 46, 36, 0.35);

  text {
    font-size: 32rpx;
    font-weight: bold;
    color: #f3eddd;
  }

  &:active {
    opacity: 0.8;
    transform: scale(0.98);
  }
}

.status-tabs {
  display: flex;
  background-color: #fbfcf7;
  margin: 0 32rpx 16rpx;
  border-radius: 16rpx;
  overflow: hidden;
  padding: 8rpx;
}

.filter-bar {
  margin: 0 32rpx 20rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.search-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.search-box {
  flex: 1;
  min-width: 0;
  position: relative;
  display: flex;
  align-items: center;
  background-color: #eef2e4;
  border-radius: 12rpx;
  padding: 0 20rpx;
  height: 70rpx;
}

.search-btn {
  flex-shrink: 0;
  height: 70rpx;
  padding: 0 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 24rpx;
  font-weight: 700;
}

.search-input {
  flex: 1;
  min-width: 0;
  font-size: 25rpx;
  color: #26261f;
}

.search-clear {
  font-size: 32rpx;
  color: #6b6653;
  padding: 4rpx 8rpx;
}

.scene-tabs {
  display: flex;
  gap: 10rpx;
}

.scene-tab {
  flex: 1;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10rpx;
  background-color: #eef2e4;
  color: #26261f;
  font-size: 22rpx;
  font-weight: 600;

  &.active {
    background-color: #1e3a2f;
    color: #f3eddd;
  }
}

.scope-tabs {
  display: flex;
  gap: 8rpx;
  background-color: #eef2e4;
  margin: 0 32rpx 16rpx;
  padding: 8rpx;
  border-radius: 14rpx;
}

.scope-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  padding: 14rpx 8rpx;
  border-radius: 10rpx;

  .scope-tab-text {
    font-size: 26rpx;
    color: #26261f;
    font-weight: 600;
  }

  &.active {
    background-color: #1e3a2f;

    .scope-tab-text {
      color: #f3eddd;
    }
  }
}

.scope-badge {
  min-width: 32rpx;
  height: 32rpx;
  padding: 0 8rpx;
  border-radius: 16rpx;
  background-color: #b4553f;
  color: #ffffff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
}

.header-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.scene-chip {
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  font-size: 20rpx;
  font-weight: 700;

  &.offline {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  &.purchase {
    background-color: #eef2e4;
    color: #1e3a2f;
  }

  &.operating {
    background-color: #f6efe0;
    color: #7a5c28;
  }
}

.submitter-name {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.item-inbound-row {
  margin-top: 10rpx;
}

.inbound-chip {
  display: inline-block;
  padding: 2rpx 12rpx;
  border-radius: 6rpx;
  font-size: 20rpx;
  font-weight: 600;

  &.done {
    background-color: #eef2e4;
    color: #1e3a2f;
  }

  &.pending {
    background-color: #f6efe0;
    color: #7a5c28;
  }

  &.muted {
    background-color: #f0efe6;
    color: #6b6653;
  }
}

.tab-item {
  flex: 1;
  text-align: center;
  padding: 16rpx 0;

  .tab-text {
    font-size: 26rpx;
    color: #26261f;
  }

  &.active {
    background-color: #f6efe0;
    border-radius: 10rpx;

    .tab-text {
      color: #7a5c28;
      font-weight: bold;
    }
  }
}

.reimbursement-list {
  padding: 0 32rpx;
}

.loading-state, .empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 80rpx 32rpx;

  text {
    font-size: 28rpx;
    color: #6b6653;
  }

  .empty-icon {
    font-size: 120rpx;
    margin-bottom: 16rpx;
  }
}

.list-items {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.list-item {
  background-color: #fbfcf7;
  border-radius: 16rpx;
  padding: 24rpx;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.05);

  .item-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16rpx;
    padding-bottom: 16rpx;
    border-bottom: 1rpx solid #eef1e2;

    .header-left {
      display: flex;
      flex-direction: column;
      gap: 8rpx;

      .claim-number {
        font-size: 28rpx;
        font-weight: bold;
        color: #26261f;
      }

      .submit-date {
        font-size: 22rpx;
        color: #6b6653;
      }
    }

    .status-badge {
      padding: 8rpx 16rpx;
      border-radius: 8rpx;
      font-size: 22rpx;

      &.pending {
        background-color: #f6efe0;
        color: #7a5c28;
      }

      &.reimbursed {
        background-color: #eef2e4;
        color: #1e3a2f;
      }

      &.rejected {
        background-color: #f8e8e2;
        color: #b4453a;
      }

      &.resubmit {
        background-color: #f6efe0;
        color: #7a5c28;
      }
    }

    .header-right {
      display: flex;
      align-items: center;
      gap: 12rpx;
    }
  }

  .delete-btn {
    padding: 8rpx;
    display: flex;
    align-items: center;
    justify-content: center;

    .delete-icon {
      font-size: 32rpx;
      opacity: 0.6;
    }

    &:active {
      opacity: 1;
      transform: scale(0.9);
    }
  }

  .item-amount {
    margin-bottom: 16rpx;

    .amount-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8rpx;

      &:last-child {
        margin-bottom: 0;
      }

      .label {
        font-size: 24rpx;
        color: #6b6653;
      }

      .value {
        font-size: 28rpx;
        font-weight: 800;
        color: #26261f;
        font-variant-numeric: tabular-nums;
      }
    }
  }

  .item-summary {
    margin-bottom: 16rpx;
    padding: 14rpx 18rpx;
    background-color: #f6efe0;
    border-radius: 12rpx;

    .summary-text {
      font-size: 24rpx;
      color: #7a5c28;
      line-height: 1.5;
    }
  }

  .item-purchases {
    display: flex;
    flex-direction: column;
    gap: 12rpx;
    margin-bottom: 16rpx;
    padding: 16rpx;
    background-color: #fbfcf7;
    border-radius: 12rpx;

    .purchases-title {
      font-size: 24rpx;
      color: #26261f;
      margin-bottom: 8rpx;
    }

    .purchases-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8rpx;

      .purchase-tag {
        padding: 6rpx 12rpx;
        background-color: #fbfcf7;
        border-radius: 6rpx;
        font-size: 22rpx;
        color: #7a5c28;
      }
    }
  }

  .item-review {
    padding-top: 16rpx;
    border-top: 1rpx solid #eef1e2;

    .review-info {
      display: block;
      font-size: 24rpx;
      color: #26261f;
      margin-bottom: 8rpx;
    }

    .review-comment {
      display: block;
      font-size: 24rpx;
      color: #6b6653;
    }
  }
}

.load-more {
  text-align: center;
  padding: 32rpx;
  margin: 0 32rpx;

  text {
    font-size: 26rpx;
    color: #7a5c28;
  }
}
</style>
