<template>
  <view class="submit-hub-page">
    <view class="hub-card">
      <text class="hub-title">选择报销类型</text>

      <view class="type-list">
        <view class="type-item featured" @tap="goOffline">
          <view class="type-copy">
            <text class="type-title featured-title">线下现买报销</text>
            <text class="type-desc">菜场、商超现场采买，填明细直接报</text>
          </view>
          <text class="type-arrow featured-arrow">›</text>
        </view>

        <view class="type-item" @tap="goPurchase">
          <view class="type-copy">
            <text class="type-title">采购报销</text>
            <text class="type-desc">网购订单、补货与日采清单</text>
          </view>
          <view class="type-right">
            <text v-if="pendingPurchaseCount > 0" class="pending-badge">
              待报 {{ pendingPurchaseCount }} 笔
            </text>
            <text class="type-arrow">›</text>
          </view>
        </view>

        <view class="type-item" @tap="goOperating">
          <view class="type-copy">
            <text class="type-title">经营费用报销</text>
            <text class="type-desc">工具、杂物等日常零星支出</text>
          </view>
          <text class="type-arrow">›</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import { getPurchaseLists, getReimbursementDetail } from '../api/purchasing';

const pendingPurchaseCount = ref(0);
const redirecting = ref(false);

const loadPendingCount = async () => {
  try {
    const res: any = await getPurchaseLists({
      status: 'COMPLETED',
      excludeReimbursed: true,
      pageSize: 100,
    });
    if (res?.code === 0 && Array.isArray(res.data?.list)) {
      pendingPurchaseCount.value = res.data.list.filter((l: any) => !l.voidedAt).length;
    }
  } catch {
    // 静默失败，不影响跳转
  }
};

const handleDeepLink = async (options: Record<string, any>) => {
  const purchaseListId = options.purchaseListId ? `${options.purchaseListId}` : '';
  const resubmitId = options.resubmitId ? `${options.resubmitId}` : '';
  const mode = options.mode ? `${options.mode}` : '';

  if (resubmitId) {
    redirecting.value = true;
    if (mode === 'offline') {
      uni.redirectTo({
        url: `/pages/staff-purchasing/reimbursement/offline?resubmitId=${resubmitId}`,
      });
      return;
    }
    try {
      const res: any = await getReimbursementDetail(resubmitId);
      const data = res?.data || {};
      const isOffline = Boolean(data.offlineInboundSummary?.isOfflineDirect);
      const hasLists = Array.isArray(data.purchaseLists) && data.purchaseLists.length > 0;
      const target = isOffline ? 'offline' : hasLists ? 'purchase' : 'operating';
      uni.redirectTo({
        url: `/pages/staff-purchasing/reimbursement/${target}?resubmitId=${resubmitId}`,
      });
    } catch {
      uni.redirectTo({
        url: `/pages/staff-purchasing/reimbursement/purchase?resubmitId=${resubmitId}`,
      });
    }
    return;
  }

  if (purchaseListId) {
    redirecting.value = true;
    uni.redirectTo({
      url: `/pages/staff-purchasing/reimbursement/purchase?purchaseListId=${purchaseListId}`,
    });
  }
};

const goOffline = () => {
  uni.navigateTo({ url: '/pages/staff-purchasing/reimbursement/offline' });
};

const goPurchase = () => {
  uni.navigateTo({ url: '/pages/staff-purchasing/reimbursement/purchase' });
};

const goOperating = () => {
  uni.navigateTo({ url: '/pages/staff-purchasing/reimbursement/operating' });
};

onLoad((options: any) => {
  void handleDeepLink(options || {});
});

onShow(() => {
  if (!redirecting.value) {
    void loadPendingCount();
  }
});
</script>

<style scoped lang="scss">
.submit-hub-page {
  min-height: 100vh;
  padding: 24rpx;
  background-color: #fbfcf7;
  box-sizing: border-box;
}

.hub-card {
  padding: 28rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
}

.hub-title {
  display: block;
  margin-bottom: 24rpx;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.type-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.type-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 30rpx 26rpx;
  border-radius: 14rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;

  &:active {
    background-color: #f6f3eb;
  }

  &.featured {
    background-color: #eef2e4;
    border: 2rpx solid #1e3a2f;

    &:active {
      background-color: #e3e9d5;
    }
  }
}

.type-copy {
  flex: 1;
  min-width: 0;
}

.type-title {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.featured-title {
  color: #1e3a2f;
}

.type-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
}

.type-right {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-shrink: 0;
}

.pending-badge {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 700;
  white-space: nowrap;
}

.type-arrow {
  flex-shrink: 0;
  font-size: 36rpx;
  color: #6b6653;
  line-height: 1;
}

.featured-arrow {
  color: #1e3a2f;
}
</style>
