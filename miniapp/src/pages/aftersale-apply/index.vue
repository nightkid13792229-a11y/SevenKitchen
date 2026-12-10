<template>
  <view class="aftersale-apply-page">
    <view class="header">
      <text class="page-title">{{ pageTitle }}</text>
    </view>

    <!-- 订单信息加载失败错误态 -->
    <view v-if="loadFailed" class="section load-failed">
      <view class="load-failed-badge">!</view>
      <text class="load-failed-title">订单信息加载失败</text>
      <text class="load-failed-desc">暂时无法确认订单信息，为避免提交到错误订单，请重试或联系客服。</text>
      <button class="btn-retry" @tap="loadOrderInfo">重新加载</button>
    </view>

    <block v-if="!loadFailed">
    <!-- 订单信息 -->
    <view class="section order-info" v-if="orderInfo">
      <text class="section-title">订单信息</text>
      <view class="info-item">
        <text class="label">订单编号:</text>
        <text class="value">{{ orderInfo?.orderNo || formatOrderId(orderId) }}</text>
      </view>
      <view class="info-item">
        <text class="label">订单状态:</text>
        <text class="value">{{ getStatusText(orderInfo.status) }}</text>
      </view>
      <view v-if="orderInfo.status === 'AFTERSALE'" class="aftersale-notice">
        售后申请已提交，请耐心等待管理员审核。
      </view>
    </view>

    <!-- 售后类型 -->
    <view class="section">
      <text class="section-title">售后类型</text>
      <view class="type-selector">
        <view
          v-for="type in aftersaleTypes"
          :key="type.value"
          class="type-option"
          :class="{ active: selectedType === type.value }"
          @tap="selectType(type.value)"
        >
          <view class="type-badge" :class="{ active: selectedType === type.value }">{{ type.badge }}</view>
          <text class="type-label">{{ type.label }}</text>
          <text v-if="selectedType === type.value" class="check-icon">✓</text>
        </view>
      </view>
    </view>

    <!-- 详细说明 -->
    <view class="section">
      <text class="section-title">{{ reasonTitle }}</text>
      <textarea
        class="reason-input"
        v-model="reason"
        :placeholder="reasonPlaceholder"
        maxlength="500"
      />
      <view class="char-count">{{ reason.length }}/500</view>
    </view>

    <!-- 上传图片 -->
    <view class="section">
      <text class="section-title">上传图片(可选)</text>
      <view class="image-upload">
        <view v-for="(img, idx) in photos" :key="idx" class="image-item">
          <image :src="img" mode="aspectFill" class="uploaded-image" />
          <view class="btn-remove" @tap="removePhoto(idx)">×</view>
        </view>
        <view v-if="photos.length < 6" class="btn-add" @tap="chooseImage">
          <text class="add-icon">+</text>
          <text class="add-text">添加图片</text>
        </view>
      </view>
      <text class="image-hint">最多可上传6张图片</text>
    </view>

    <!-- 提交按钮 -->
    <view class="submit-section">
      <CustomerServiceInlineButton
        class="customer-service-bottom-action"
        compact
        label="找Seven爸"
        source-type="AFTERSALE"
        :order-id="orderId"
        :order-no="orderInfo?.orderNo || formatOrderId(orderId)"
        :title="`【鲜食售后咨询】订单 #${orderInfo?.orderNo || formatOrderId(orderId)}`"
      />
      <button
        class="btn-submit"
        :disabled="submitting"
        :class="{ disabled: submitting }"
        @tap="submitAftersale"
      >
        {{ submitting ? '提交中...' : '提交申请' }}
      </button>
    </view>
    </block>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { getToken, request } from '../../utils/api';
import { getBaseUrl } from '../../utils/config';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue';
import {
  canApplyRefund,
  canApplyRemake,
  canCancelOrder,
} from '../../utils/order-aftersale';

const orderId = ref('');
const selectedType = ref<'REFUND' | 'REMAKE'>('REFUND');
const reason = ref('');
const photos = ref<string[]>([]);
const orderInfo = ref<any>(null);
const submitting = ref(false);
const loadFailed = ref(false);

const ALL_AFTERSALE_TYPES = [
  { value: 'REFUND' as const, label: '申请退款', badge: '退', cancelLabel: '取消订单' },
  { value: 'REMAKE' as const, label: '申请重做', badge: '重' },
];

/**
 * 只展示"当前订单状态下真正允许"的售后类型。
 *
 * 原先三个选项永远都在，但订单完成后超过 7 天时退款/重做已不被允许，
 * 顾客仍能选中并提交，最后被后端拒绝——白填一遍表单。
 * 订单信息未加载完时先展示全部，避免闪烁。
 */
const aftersaleTypes = computed(() => {
  const order = orderInfo.value;
  if (!order) return ALL_AFTERSALE_TYPES;

  const status = String(order.status || '');
  const completedAt = order.completedAt;

  const cancelStage = canCancelOrder(status);

  return ALL_AFTERSALE_TYPES.filter((type) => {
    if (type.value === 'REFUND') {
      // 取消阶段（已付款、未采购）走的也是 REFUND 这条链路，只是叫"取消订单"
      return cancelStage || canApplyRefund(status, completedAt);
    }
    return canApplyRemake(status, completedAt);
  }).map((type) => ({
    ...type,
    label: cancelStage && type.value === 'REFUND' ? type.cancelLabel : type.label,
  }));
});

/**
 * 是否处于"取消订单"阶段（已付款、尚未进入采购）。
 * 这一阶段的语义是"我要取消这一单"，不该显示成"申请退款/售后"。
 */
const isCancelStage = computed(() =>
  canCancelOrder(String(orderInfo.value?.status || '')),
);

const pageTitle = computed(() => {
  if (isCancelStage.value) return '取消订单';
  return selectedType.value === 'REFUND' ? '申请退款' : '申请售后';
});
const reasonTitle = computed(() => {
  if (isCancelStage.value) return '取消原因';
  return selectedType.value === 'REFUND' ? '退款理由' : '详细说明';
});
const reasonPlaceholder = computed(() => {
  if (isCancelStage.value) {
    return '请填写取消原因（例如：下错了 / 狗狗情况有变化），将全额原路退回。';
  }
  return selectedType.value === 'REFUND'
    ? '请填写退款理由，客服/管理员审核后处理。'
    : '请详细描述您遇到的问题...';
});

onMounted(async () => {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1] as any;
  orderId.value = currentPage.options?.orderId || '';
  const type = currentPage.options?.type || 'REFUND';

  if (type) {
    selectedType.value = type === 'REMAKE' ? 'REMAKE' : 'REFUND';
  }

  if (orderId.value) {
    loadOrderInfo();
  }
});

async function loadOrderInfo() {
  try {
    loadFailed.value = false;
    uni.showLoading({ title: '加载中...' });
    const res = await request({
      url: `/orders/${orderId.value}`,
      method: 'GET',
    });
    if (res.code === 0 && res.data) {
      orderInfo.value = res.data;
      syncSelectedTypeWithAllowed();
    } else {
      loadFailed.value = true;
    }
  } catch (error) {
    console.error('Load order info error:', error);
    loadFailed.value = true;
  } finally {
    uni.hideLoading();
  }
}

/** 选中的类型若在当前状态下不被允许，自动切到第一个允许的类型 */
function syncSelectedTypeWithAllowed() {
  const allowed = aftersaleTypes.value;
  if (allowed.length === 0) return;
  if (!allowed.some((type) => type.value === selectedType.value)) {
    selectedType.value = allowed[0].value;
  }
}

function selectType(type: 'REFUND' | 'REMAKE') {
  selectedType.value = type;
}

function chooseImage() {
  uni.chooseImage({
    count: 6 - photos.value.length,
    success: (res) => {
      photos.value.push(...res.tempFilePaths);
    },
  });
}

function removePhoto(index: number) {
  photos.value.splice(index, 1);
}

function getErrorMessage(error: any): string {
  if (!error) return '';
  if (typeof error === 'string') return error;
  if (error.message) return String(error.message);
  if (error.errMsg) return String(error.errMsg);
  return String(error);
}

function isAlreadySubmittedAftersaleError(message: string): boolean {
  const normalized = message || '';
  return (
    normalized.includes('Cannot apply for') &&
    normalized.includes('aftersale from status') &&
    normalized.includes('AFTERSALE')
  );
}

function goOrderDetail() {
  const url = `/pages/order-detail/index?id=${encodeURIComponent(orderId.value)}`;
  uni.redirectTo({
    url,
    fail: () => {
      uni.navigateBack();
    },
  });
}

function showAftersaleSubmittedModal(title = '申请已提交') {
  uni.showModal({
    title,
    content: '您的售后申请已提交，请耐心等待管理员审核。处理结果会在订单详情中更新。',
    showCancel: false,
    confirmText: '我知道了',
    success: () => {
      goOrderDetail();
    },
  });
}

async function submitAftersale() {
  if (submitting.value) {
    return;
  }

  // 订单信息未加载成功时阻断提交，避免把售后提交到错误订单
  if (loadFailed.value || !orderInfo.value) {
    uni.showToast({ title: '订单信息加载失败，请先重试', icon: 'none' });
    return;
  }

  if (!reason.value.trim()) {
    uni.showToast({ title: '请填写售后原因', icon: 'none' });
    return;
  }

  try {
    submitting.value = true;
    uni.showLoading({ title: '提交中...' });

    // 上传图片到服务器
    const uploadedPhotos: string[] = [];
    for (const photo of photos.value) {
      try {
        // 使用后端API上传图片
        const uploadRes = await uploadImage(photo, orderId.value);
        if (uploadRes && uploadRes.url) {
          uploadedPhotos.push(uploadRes.url);
        }
      } catch (error) {
        console.error('Upload photo error:', error);
        uni.showToast({
          title: '图片上传失败',
          icon: 'none',
        });
        return; // 如果图片上传失败，停止提交
      }
    }

    const res = await request({
      url: `/orders/${orderId.value}/aftersale`,
      method: 'POST',
      suppressErrorToast: true,
      data: {
        type: selectedType.value,
        reason: reason.value,
        photos: uploadedPhotos,
      },
    });

    if (res.code === 0) {
      uni.hideLoading();
      showAftersaleSubmittedModal();
    } else {
      throw new Error(res.message || '提交失败');
    }
  } catch (error: any) {
    console.error('Submit aftersale error:', error);
    const message = getErrorMessage(error);
    if (isAlreadySubmittedAftersaleError(message)) {
      uni.hideLoading();
      showAftersaleSubmittedModal('申请处理中');
      return;
    }

    uni.showToast({
      title: message || '提交失败',
      icon: 'none',
    });
  } finally {
    submitting.value = false;
    uni.hideLoading();
  }
}

/**
 * 上传图片到后端API
 * @param filePath 本地文件路径
 * @param orderId 订单ID
 * @param category 图片分类
 */
async function uploadImage(filePath: string, orderId: string) {
  return new Promise((resolve, reject) => {
    const token = getToken();

    uni.uploadFile({
      url: `${getBaseUrl()}/orders/${orderId}/aftersale-photos`,
      filePath: filePath,
      name: 'files',
      header: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      success: (res) => {
        if (res.statusCode === 200) {
          try {
            const data = JSON.parse(res.data);
            if (
              data.code === 0 &&
              data.data &&
              data.data.photos &&
              data.data.photos.length > 0
            ) {
              resolve(data.data.photos[0]);
            } else {
              reject(new Error(data.message || '上传失败'));
            }
          } catch (e) {
            reject(new Error('解析响应失败'));
          }
        } else {
          reject(new Error(`上传失败: ${res.statusCode}`));
        }
      },
      fail: (err) => {
        reject(err);
      },
    });
  });
}

function formatOrderId(id: string): string {
  if (!id) return '';
  return id.substring(0, 8) + '...';
}

function getStatusText(status: string): string {
  const statusMap: Record<string, string> = {
    FREEZING: '急冻中',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    AFTERSALE: '售后处理中',
    PAID: '已支付',
    PENDING_PAYMENT: '待支付',
    REFUNDED: '已退款',
    CANCELLED: '已取消',
  };
  return statusMap[status] || status;
}
</script>

<style scoped lang="scss">
.aftersale-apply-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding-bottom: calc(140rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.header {
  background-color: #f0f3e9;
  padding: 28rpx 24rpx 8rpx;
  text-align: left;
}

.page-title {
  font-size: 36rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  margin: 20rpx;
  padding: 28rpx;
  border-radius: 24rpx;
}

.load-failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 60rpx 40rpx;
  text-align: center;

  .load-failed-badge {
    width: 84rpx;
    height: 84rpx;
    border-radius: 50%;
    background-color: #f7e9e3;
    border: 2rpx solid rgba(180, 85, 63, 0.35);
    color: #b4553f;
    font-size: 44rpx;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 24rpx;
  }

  .load-failed-title {
    font-size: 32rpx;
    font-weight: bold;
    color: #26261f;
    margin-bottom: 12rpx;
  }

  .load-failed-desc {
    font-size: 26rpx;
    color: #6b6653;
    line-height: 1.5;
    margin-bottom: 40rpx;
  }

  .btn-retry {
    min-width: 240rpx;
    height: 80rpx;
    line-height: 80rpx;
    background-color: #1e3a2f;
    color: #f3eddd;
    font-size: 28rpx;
    border-radius: 40rpx;
    border: none;

    &::after {
      border: none;
    }
  }
}

.section-title {
  display: block;
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 20rpx;
}

.order-info {
  .info-item {
    display: flex;
    justify-content: space-between;
    margin-bottom: 20rpx;

    &:last-child {
      margin-bottom: 0;
    }
  }

  .label {
    font-size: 28rpx;
    color: #26261f;
  }

  .value {
    font-size: 28rpx;
    color: #26261f;
    font-weight: 500;
  }
}

.aftersale-notice {
  margin-top: 20rpx;
  padding: 18rpx 20rpx;
  border-radius: 12rpx;
  background: #f6efe0;
  color: #8a6b33;
  font-size: 26rpx;
  line-height: 1.5;
}

.type-selector {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.type-option {
  display: flex;
  align-items: center;
  padding: 24rpx 26rpx;
  background-color: #f2f4ea;
  border: 2rpx solid #e5e8d4;
  border-radius: 16rpx;
  position: relative;

  &.active {
    border-color: #1e3a2f;
    background-color: #eef3ea;
  }
}

.type-badge {
  width: 56rpx;
  height: 56rpx;
  border-radius: 16rpx;
  background-color: #e5ebd8;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-right: 20rpx;
  flex-shrink: 0;

  &.active {
    background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
    color: #d8bc85;
  }
}

.type-label {
  flex: 1;
  font-size: 30rpx;
  font-weight: 600;
  color: #26261f;
}

.check-icon {
  font-size: 34rpx;
  color: #1e3a2f;
  font-weight: bold;
}

.reason-input {
  width: 100%;
  min-height: 280rpx;
  padding: 20rpx;
  box-sizing: border-box;
  border: 1rpx solid #dde3cd;
  border-radius: 14rpx;
  font-size: 28rpx;
  color: #26261f;
  background-color: #f2f4ea;
}

.char-count {
  text-align: right;
  font-size: 24rpx;
  color: #6b6653;
  margin-top: 10rpx;
}

.image-upload {
  display: flex;
  flex-wrap: wrap;
  gap: 20rpx;
}

.image-item {
  position: relative;
  width: 160rpx;
  height: 160rpx;
}

.uploaded-image {
  width: 100%;
  height: 100%;
  border-radius: 8rpx;
}

.btn-remove {
  position: absolute;
  top: -10rpx;
  right: -10rpx;
  width: 40rpx;
  height: 40rpx;
  background-color: rgba(0, 0, 0, 0.6);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f3eddd;
  font-size: 32rpx;
  line-height: 1;
}

.btn-add {
  width: 160rpx;
  height: 160rpx;
  background-color: #fbfcf7;
  border: 2rpx dashed #e5e8d4;
  border-radius: 8rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.add-icon {
  font-size: 60rpx;
  color: #6b6653;
  line-height: 1;
}

.add-text {
  font-size: 22rpx;
  color: #6b6653;
  margin-top: 8rpx;
}

.image-hint {
  display: block;
  font-size: 24rpx;
  color: #6b6653;
  margin-top: 10rpx;
}

.submit-section {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  border-top: 1rpx solid #e5e8d4;
  padding: 20rpx 30rpx calc(20rpx + env(safe-area-inset-bottom));
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.06);
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.btn-submit {
  flex: 1;
  min-width: 0;
  width: auto;
  height: 88rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 44rpx;
  font-size: 32rpx;
  border: none;
  font-weight: bold;

  &.disabled,
  &[disabled] {
    background-color: #1e3a2f;
    color: #968f6d;
  }
}

.customer-service-bottom-action {
  flex: 0 0 auto;
}
</style>
