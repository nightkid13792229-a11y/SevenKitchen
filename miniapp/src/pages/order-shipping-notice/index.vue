<template>
  <view class="shipping-notice-page">
    <view v-if="loading" class="state-card">加载中...</view>
    <view v-else-if="notice" class="notice-content">
      <image
        v-if="notice.imageUrl"
        class="notice-image"
        :src="notice.imageUrl"
        mode="aspectFill"
      />
      <view class="section">
        <view class="section-header">
          <text class="section-title">物流信息</text>
          <text v-if="notice.orderNo && !notice.isMergedShipment" class="order-badge">
            订单 {{ notice.orderNo }}
          </text>
          <text v-else-if="notice.isMergedShipment" class="order-badge order-badge--merge">
            合包发出（{{ (notice.mergedOrderNos || []).length }}笔订单）
          </text>
        </view>

        <view
          v-if="notice.isMergedShipment && (notice.mergedOrderNos || []).length > 1"
          class="shipment-tip"
        >
          <text class="shipment-tip-text">
            {{ notice.isSplitPackage ? '本次发货' : '本包裹' }}合并包含您的 {{ (notice.mergedOrderNos || []).length }} 笔订单：{{
              (notice.mergedOrderNos || []).join('、')
            }}，签收时请一并核对袋数。
          </text>
        </view>

        <view v-if="notice.isSplitPackage" class="shipment-tip">
          <text class="shipment-tip-text">
            本次发货已拆分为 {{ displayPackages.length }} 个包裹发出，可能分批送达，请留意全部运单号。
          </text>
        </view>

        <view
          v-for="(pkg, idx) in displayPackages"
          :key="pkg.trackingNumber || idx"
          class="package-card"
        >
          <view v-if="displayPackages.length > 1" class="package-header">
            <text class="package-index">包裹 {{ idx + 1 }}/{{ displayPackages.length }}</text>
            <text v-if="pkg.totalBags > 0" class="package-meta">共 {{ pkg.totalBags }} 袋</text>
          </view>
          <view class="info-row">
            <text class="info-label">快递公司</text>
            <text class="info-value">{{ pkg.carrierName || '暂未更新' }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">运单号</text>
            <text class="info-value tracking">{{ pkg.trackingNumber || '暂未生成' }}</text>
          </view>
          <view v-if="pkg.trackingNumber" class="package-actions">
            <button
              v-if="pkg.canUseWechatLogistics"
              class="track-btn"
              @tap="openWechatLogistics(pkg.trackingNumber, pkg.orderId)"
            >
              查看物流
            </button>
            <button
              class="copy-btn copy-btn--secondary"
              @tap="copyTrackingNumber(pkg.trackingNumber)"
            >
              复制运单号
            </button>
          </view>
        </view>
      </view>
      <view class="section">
        <text class="section-title">烹饪注意事项</text>
        <text class="paragraph">{{ notice.cookingTips }}</text>
      </view>
      <view class="section">
        <text class="section-title">保存方式和保质期</text>
        <text class="paragraph">{{ notice.storageTips }}</text>
      </view>
      <view class="section">
        <text class="section-title">货损提醒</text>
        <text class="paragraph">{{ notice.damageReminder }}</text>
      </view>
    </view>
    <view v-else class="state-card">
      <text>{{ errorText || '暂时无法查看物流提醒' }}</text>
      <button class="retry-btn" @tap="loadNotice">重试</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  getCustomerShippingNotice,
  type CustomerShippingNotice,
  type CustomerShippingNoticePackage,
} from '../../api/orders';
import { navigateToWechatLogistics } from '../../utils/wechat-logistics';

const orderId = ref('');
const loading = ref(false);
const errorText = ref('');
const notice = ref<CustomerShippingNotice | null>(null);

const displayPackages = computed<CustomerShippingNoticePackage[]>(() => {
  const n = notice.value;
  if (!n) return [];
  if (Array.isArray(n.packages) && n.packages.length > 0) {
    return n.packages;
  }
  return [
    {
      carrierCode: n.carrierCode || '',
      carrierName: n.carrierName || '',
      trackingNumber: n.trackingNumber || '',
      totalBags: 0,
      weightG: 0,
    },
  ];
});

onMounted(() => {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1] as any;
  orderId.value = currentPage?.options?.orderId || '';
  loadNotice();
});

async function loadNotice() {
  if (!orderId.value) {
    errorText.value = '缺少订单号';
    return;
  }

  loading.value = true;
  errorText.value = '';
  try {
    const response = await getCustomerShippingNotice(orderId.value);
    if (response.code !== 0 || !response.data) {
      throw new Error(response.message || '加载失败');
    }
    notice.value = response.data;
  } catch (error: any) {
    errorText.value = error?.message || '加载失败';
  } finally {
    loading.value = false;
  }
}

function copyTrackingNumber(trackingNumber?: string) {
  const value = trackingNumber || notice.value?.trackingNumber;
  if (!value) return;
  uni.setClipboardData({
    data: value,
    success: () => {
      uni.showToast({ title: '运单号已复制', icon: 'success' });
    },
  });
}

function openWechatLogistics(trackingNumber?: string, packageOrderId?: string) {
  const targetOrderId = packageOrderId || orderId.value;
  if (!targetOrderId) return;
  navigateToWechatLogistics({
    kind: 'fresh',
    orderId: targetOrderId,
    trackingNumber,
  });
}
</script>

<style scoped>
.shipping-notice-page {
  min-height: 100vh;
  padding: 24rpx;
  background: #fbfcf7;
  box-sizing: border-box;
}

.notice-content {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.notice-image {
  width: 100%;
  height: 360rpx;
  border-radius: 16rpx;
  background: #f0f3e9;
}

.section,
.state-card {
  padding: 28rpx;
  border-radius: 16rpx;
  background: #ffffff;
  box-shadow: 0 4rpx 16rpx rgba(30, 46, 36, 0.06);
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 18rpx;
}

.section-title {
  display: block;
  margin-bottom: 18rpx;
  color: #26261f;
  font-size: 30rpx;
  font-weight: 700;
}

.section-header .section-title {
  margin-bottom: 0;
}

.order-badge {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #eef4f0;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 600;
}

.order-badge--merge {
  background: #fff4e6;
  color: #b45309;
}

.shipment-tip {
  margin-bottom: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  background: #f3f7f4;
}

.shipment-tip-text {
  color: #1e3a2f;
  font-size: 24rpx;
  line-height: 1.6;
}

.package-card {
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  border: 1rpx solid #edf0ea;
  background: #fcfdf9;
  margin-bottom: 14rpx;
}

.package-card:last-child {
  margin-bottom: 0;
}

.package-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
  padding-bottom: 8rpx;
  border-bottom: 1rpx solid #edf0ea;
}

.package-index {
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.package-meta {
  color: #6b6653;
  font-size: 22rpx;
}

.info-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  min-height: 56rpx;
}

.info-label {
  width: 132rpx;
  color: #6b6653;
  font-size: 26rpx;
}

.info-value {
  flex: 1;
  color: #26261f;
  font-size: 28rpx;
}

.tracking {
  font-weight: 700;
  word-break: break-all;
}

.package-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14rpx;
  margin-top: 12rpx;
}

.track-btn,
.copy-btn,
.retry-btn {
  margin: 0;
  height: 56rpx;
  line-height: 56rpx;
  padding: 0 22rpx;
  border-radius: 28rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #ffffff;
  font-size: 24rpx;
}

.copy-btn--secondary {
  background: #ffffff;
  color: #1e3a2f;
  border: 1rpx solid #d4ddd7;
}

.track-btn::after,
.copy-btn::after,
.retry-btn::after {
  border: none;
}

.paragraph {
  display: block;
  color: #26261f;
  font-size: 27rpx;
  line-height: 1.7;
  white-space: pre-line;
}
</style>
