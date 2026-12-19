<template>
  <view class="operating-page">
    <template v-if="!submitted">
      <view v-if="resubmitId && rejectBanner" class="reject-banner">
        <text class="reject-banner-title">驳回原因</text>
        <text class="reject-banner-text">{{ rejectBanner }}</text>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">费用明细</text>
          <text class="section-total">合计 ¥{{ operatingTotalText }}</text>
        </view>

        <text class="short-hint">房租、水电、工资等固定费用不在此报销</text>

        <view class="expense-list">
          <view
            v-for="(fee, index) in customFees"
            :key="index"
            class="expense-item"
          >
            <view class="expense-head">
              <text class="expense-title">费用 {{ index + 1 }}</text>
              <text
                v-if="index > 0"
                class="remove-link"
                @tap="deleteCustomFee(index)"
              >
                删除
              </text>
            </view>

            <view class="category-row">
              <view
                v-for="option in reimbursementCustomFeeCategoryOptions"
                :key="option.value"
                class="category-chip"
                :class="{ active: fee.category === option.value }"
                @tap="selectCategory(index, option.value)"
              >
                <text>{{ option.label }}</text>
              </view>
            </view>

            <text
              v-if="isLegacyReimbursementCustomFeeCategory(fee.category)"
              class="legacy-fee-note"
            >
              历史类别「{{ getReimbursementCustomFeeCategoryLabel(fee.category) }}」只读保留
            </text>

            <input
              v-model="fee.description"
              class="text-input"
              placeholder="说明（如：剪刀、清洁耗材）"
            />
            <view class="money-input">
              <text>¥</text>
              <input v-model="fee.amount" type="digit" placeholder="0.00" />
            </view>
          </view>
        </view>

        <button class="add-btn" @tap="addCustomFee">＋ 添加一项费用</button>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">支付凭证 *</text>
          <text class="section-sub">{{ receiptUrls.length }}/10</text>
        </view>
        <view class="photo-grid">
          <view
            v-for="(photo, index) in receiptUrls"
            :key="`${photo.url}-${index}`"
            class="photo-item"
          >
            <image :src="photo.url" mode="aspectFill" @tap="previewPhoto(index)" />
            <view class="delete-photo" @tap.stop="deletePhoto(index)">
              <text>删除</text>
            </view>
          </view>
          <view v-if="receiptUrls.length < 10" class="upload-tile" @tap="uploadPhoto">
            <text class="upload-plus">+</text>
            <text>添加凭证</text>
          </view>
        </view>
      </view>

      <view class="footer">
        <button
          class="submit-btn"
          :disabled="submitting"
          :loading="submitting"
          @tap="submitClaim"
        >
          {{ resubmitId ? `重新提交 · ¥${operatingTotalText}` : `提交报销 · ¥${operatingTotalText}` }}
        </button>
      </view>
    </template>

    <view v-else class="success-card">
      <text class="success-title">提交成功</text>
      <text v-if="submittedClaim?.claimNumber" class="success-number">
        {{ submittedClaim.claimNumber }}
      </text>
      <text class="success-amount">¥{{ operatingTotalText }}</text>
      <text class="success-desc">待管理员审核</text>
      <view class="success-actions">
        <button v-if="submittedClaim?.id" class="primary-btn" @tap="goDetail">
          查看详情
        </button>
        <button class="ghost-btn" @tap="goList">返回列表</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  deleteReceiptPhoto,
  getReimbursementDetail,
  resubmitReimbursement,
  submitReimbursement,
  uploadReceiptPhoto,
} from '../api/purchasing';
import {
  getReimbursementCustomFeeCategoryLabel,
  isLegacyReimbursementCustomFeeCategory,
  reimbursementCustomFeeCategoryOptions,
  resolveReimbursementCustomFeeCategoryForEdit,
  type ReimbursementCustomFeeCategory,
  type ReimbursementCustomFeeCategoryForDisplay,
} from '../constants/reimbursement';
import { normalizeOperatingExpenseFees } from './form-state';

interface CustomFee {
  category?: ReimbursementCustomFeeCategoryForDisplay;
  description: string;
  amount: string;
}

interface ReceiptPhoto {
  url: string;
  key: string;
}

const resubmitId = ref('');
const rejectBanner = ref('');
const customFees = ref<CustomFee[]>([
  { category: 'TOOLS', description: '', amount: '' },
]);
const receiptUrls = ref<ReceiptPhoto[]>([]);
const submitting = ref(false);
const submitted = ref(false);
const submittedClaim = ref<any | null>(null);

const normalizedResult = computed(() => normalizeOperatingExpenseFees(customFees.value));
const operatingTotal = computed(() => {
  if (!normalizedResult.value.ok) return 0;
  return Number(
    normalizedResult.value.fees.reduce((sum, f) => sum + f.amount, 0).toFixed(2),
  );
});
const operatingTotalText = computed(() => operatingTotal.value.toFixed(2));

const selectCategory = (index: number, category: ReimbursementCustomFeeCategory) => {
  const fee = customFees.value[index];
  if (fee) fee.category = category;
};

const addCustomFee = () => {
  customFees.value.push({ category: 'OTHER', description: '', amount: '' });
};

const deleteCustomFee = (index: number) => {
  if (index === 0 || customFees.value.length <= 1) return;
  customFees.value.splice(index, 1);
};

const uploadPhoto = () => {
  const remain = Math.max(1, 10 - receiptUrls.value.length);
  uni.chooseImage({
    count: remain,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success: async (res) => {
      const paths = res.tempFilePaths || [];
      uni.showLoading({ title: '上传中...' });
      try {
        const results = await Promise.all(paths.map((p) => uploadReceiptPhoto(p)));
        receiptUrls.value.push(
          ...results.map((r: any) => ({ url: r.data.url, key: r.data.key })),
        );
        uni.showToast({ title: '上传成功', icon: 'success' });
      } catch (e: any) {
        uni.showToast({ title: e?.message || '上传失败', icon: 'none' });
      } finally {
        uni.hideLoading();
      }
    },
  });
};

const deletePhoto = async (index: number) => {
  const photo = receiptUrls.value[index];
  if (!photo) return;
  if (photo.key && !photo.key.startsWith('existing_')) {
    await deleteReceiptPhoto(photo.key).catch(() => {});
  }
  receiptUrls.value.splice(index, 1);
};

const previewPhoto = (index: number) => {
  uni.previewImage({
    current: index,
    urls: receiptUrls.value.map((p) => p.url),
  });
};

const loadExisting = async (id: string) => {
  uni.setNavigationBarTitle({ title: '修改经营费用报销' });
  try {
    uni.showLoading({ title: '加载中...' });
    const res: any = await getReimbursementDetail(id);
    if (res?.code !== 0) {
      throw new Error(res?.message || '加载失败');
    }
    const data = res.data || {};
    rejectBanner.value = String(data.reviewComment || '').trim();
    customFees.value =
      Array.isArray(data.customFees) && data.customFees.length > 0
        ? data.customFees.map((fee: any) => ({
            category: resolveReimbursementCustomFeeCategoryForEdit(
              fee.category,
              fee.description,
            ),
            description: fee.description || '',
            amount: fee.amount?.toString() || '',
          }))
        : [{ category: 'TOOLS', description: '', amount: '' }];
    receiptUrls.value = Array.isArray(data.receiptUrls)
      ? data.receiptUrls.map((url: string, idx: number) => ({
          url,
          key: `existing_${idx}`,
        }))
      : [];
  } catch (e: any) {
    uni.showToast({ title: e?.message || '加载失败', icon: 'none' });
  } finally {
    uni.hideLoading();
  }
};

const submitClaim = async () => {
  if (submitting.value) return;

  if (!normalizedResult.value.ok) {
    uni.showToast({ title: normalizedResult.value.message || '请检查费用信息', icon: 'none' });
    return;
  }
  if (normalizedResult.value.fees.length === 0) {
    uni.showToast({ title: '请至少填写一项经营费用', icon: 'none' });
    return;
  }
  if (operatingTotal.value <= 0) {
    uni.showToast({ title: '报销金额需大于0', icon: 'none' });
    return;
  }
  if (receiptUrls.value.length === 0) {
    uni.showToast({ title: '请上传支付凭证', icon: 'none' });
    return;
  }

  submitting.value = true;
  try {
    const payload = {
      purchaseListIds: [],
      receiptUrls: receiptUrls.value.map((p) => p.url),
      totalActualCost: operatingTotal.value,
      platformShippingFee: 0,
      platformPackagingFee: 0,
      customFees: normalizedResult.value.fees,
    };
    const res: any = resubmitId.value
      ? await resubmitReimbursement(resubmitId.value, payload)
      : await submitReimbursement(payload);
    if (res?.code !== 0) {
      uni.showModal({
        title: '提交失败',
        content: res?.message || '提交失败，请稍后重试',
        showCancel: false,
      });
      return;
    }
    submittedClaim.value = res.data || null;
    submitted.value = true;
  } catch (e: any) {
    uni.showModal({
      title: '提交失败',
      content: e?.message || '提交失败，请稍后重试',
      showCancel: false,
    });
  } finally {
    submitting.value = false;
  }
};

const goDetail = () => {
  if (!submittedClaim.value?.id) return;
  uni.redirectTo({
    url: `/pages/staff-purchasing/reimbursement/detail?id=${submittedClaim.value.id}`,
  });
};

const goList = () => {
  uni.redirectTo({ url: '/pages/staff-purchasing/reimbursement/list' });
};

onLoad((options: any) => {
  const id = options?.resubmitId ? `${options.resubmitId}` : '';
  if (id) {
    resubmitId.value = id;
    void loadExisting(id);
  }
});
</script>

<style scoped lang="scss">
.operating-page {
  min-height: 100vh;
  padding: 20rpx 24rpx calc(160rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  box-sizing: border-box;
}

.reject-banner {
  padding: 20rpx 24rpx;
  border-radius: 12rpx;
  background-color: #f8eeea;
  border-left: 6rpx solid #7d2d22;
}

.reject-banner-title {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #7d2d22;
}

.reject-banner-text {
  display: block;
  margin-top: 6rpx;
  font-size: 26rpx;
  color: #7d2d22;
  line-height: 1.5;
}

.section {
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
  border-radius: 14rpx;
  padding: 24rpx;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.section-total {
  font-size: 28rpx;
  font-weight: 800;
  color: #7a5c28;
}

.section-sub {
  font-size: 24rpx;
  color: #6b6653;
}

.short-hint {
  display: block;
  margin-bottom: 18rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.expense-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-bottom: 18rpx;
}

.expense-item {
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #faf7f0;
  border: 1rpx solid #e5e8d4;
}

.expense-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.expense-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.remove-link {
  font-size: 24rpx;
  color: #7d2d22;
  font-weight: 600;
}

.category-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.category-chip {
  min-height: 58rpx;
  padding: 0 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8rpx;
  background-color: #eef2e4;
  color: #26261f;
  font-size: 24rpx;

  &.active {
    background-color: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }
}

.legacy-fee-note {
  display: block;
  margin-bottom: 14rpx;
  padding: 10rpx 14rpx;
  border-radius: 8rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
}

.text-input,
.money-input {
  min-height: 78rpx;
  box-sizing: border-box;
  border-radius: 10rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
}

.text-input {
  width: 100%;
  margin-bottom: 14rpx;
  padding: 0 20rpx;
  font-size: 26rpx;
  color: #26261f;
}

.money-input {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 0 20rpx;

  text {
    color: #6b6653;
    font-size: 28rpx;
    font-weight: 700;
  }

  input {
    flex: 1;
    min-width: 0;
    font-size: 30rpx;
    font-weight: 700;
    color: #26261f;
  }
}

.add-btn {
  width: 100%;
  height: 78rpx;
  line-height: 78rpx;
  border-radius: 10rpx;
  border: 2rpx dashed #1e3a2f;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 700;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14rpx;
}

.photo-item,
.upload-tile {
  aspect-ratio: 1;
  border-radius: 10rpx;
  overflow: hidden;
  background-color: #eef2e4;
}

.photo-item {
  position: relative;

  image {
    width: 100%;
    height: 100%;
  }
}

.delete-photo {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  background-color: #26261f;
  opacity: 0.82;
  font-size: 22rpx;
}

.upload-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #1e3a2f;
  font-size: 24rpx;
  border: 2rpx dashed #c7cfba;
}

.upload-plus {
  margin-bottom: 6rpx;
  font-size: 44rpx;
  line-height: 1;
}

.footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  padding: 18rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  background-color: #ffffff;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.08);
}

.submit-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 12rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 30rpx;
  font-weight: 700;

  &[disabled] {
    opacity: 0.45;
  }
}

.success-card {
  margin-top: 60rpx;
  padding: 48rpx 32rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
  text-align: center;
}

.success-title {
  display: block;
  font-size: 38rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.success-number {
  display: block;
  margin-top: 16rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.success-amount {
  display: block;
  margin-top: 18rpx;
  font-size: 46rpx;
  font-weight: 800;
  color: #7a5c28;
}

.success-desc {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #6b6653;
}

.success-actions {
  display: flex;
  gap: 18rpx;
  margin-top: 36rpx;

  button {
    flex: 1;
  }
}

.ghost-btn,
.primary-btn {
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 10rpx;
  font-size: 28rpx;
  font-weight: 700;
}

.ghost-btn {
  color: #26261f;
  background-color: #eef2e4;
}

.primary-btn {
  color: #f3eddd;
  background-color: #1e3a2f;
}
</style>
