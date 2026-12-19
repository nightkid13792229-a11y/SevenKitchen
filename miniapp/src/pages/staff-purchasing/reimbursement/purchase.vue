<template>
  <view class="purchase-page">
    <template v-if="step !== 'SUCCESS'">
      <!-- 驳回原因置顶（重新提交时） -->
      <view v-if="resubmitId && rejectBanner" class="reject-banner">
        <text class="reject-banner-title">驳回原因</text>
        <text class="reject-banner-text">{{ rejectBanner }}</text>
      </view>

      <!-- 两步进度指示 -->
      <view class="step-indicator">
        <view
          class="step-dot"
          :class="{ active: step === 'LISTS', done: step === 'RECEIPTS' }"
        >
          <text class="dot-label">1 选清单</text>
        </view>
        <view class="step-dot" :class="{ active: step === 'RECEIPTS' }">
          <text class="dot-label">2 凭证提交</text>
        </view>
      </view>

      <!-- 第 1 步：选择采购清单 -->
      <view v-if="step === 'LISTS'" class="section">
        <view class="section-head">
          <text class="section-title">选择清单</text>
          <text class="section-total">已选 ¥{{ purchaseListsTotalText }}</text>
        </view>

        <view class="filter-tabs">
          <view
            v-for="filter in purchaseListFilters"
            :key="filter.value"
            class="filter-tab"
            :class="{ active: activeFilter === filter.value }"
            @tap="activeFilter = filter.value"
          >
            <text>{{ filter.label }}</text>
          </view>
        </view>

        <view v-if="filteredPurchaseLists.length === 0" class="empty-state">
          <text class="empty-title">暂无可报销的采购记录</text>
          <text class="empty-desc">补货、包材记录保存后会出现在这里</text>
        </view>

        <view v-else class="purchase-list">
          <view
            v-for="list in filteredPurchaseLists"
            :key="list.id"
            class="purchase-item"
            :class="{ selected: selectedListIds.includes(list.id) }"
            @tap="togglePurchaseList(list.id)"
          >
            <view class="purchase-main">
              <view class="purchase-title-row">
                <text class="purchase-kind">{{ getPurchaseListKindLabel(list) }}</text>
                <text class="purchase-date">{{ formatDate(list.orderPlacedAt || list.targetDate) }}</text>
              </view>
              <text v-if="list.kind === 'STOCK_REPLENISHMENT'" class="purchase-order">
                {{ list.channel || '渠道未填' }}<text v-if="list.orderNo"> · #{{ list.orderNo }}</text>
              </text>
              <text class="purchase-summary">{{ getPurchaseListSummary(list) }}</text>
              <text v-if="list.kind === 'STOCK_REPLENISHMENT'" class="purchase-meta">
                {{ list.itemCount || getPurchaseItems(list).length || 0 }} 项 · 实付 ¥{{ Number(list.paidAmount || 0).toFixed(2) }} · 本次报销 ¥{{ getPurchaseListAmount(list).toFixed(2) }}
              </text>
              <text v-else class="purchase-meta">
                {{ list.itemCount || getPurchaseItems(list).length || 0 }} 项 · ¥{{ getPurchaseListAmount(list).toFixed(2) }}
              </text>
            </view>
            <text class="select-state">{{ selectedListIds.includes(list.id) ? '已选' : '选择' }}</text>
          </view>
        </view>

        <!-- 仅在含有日采清单时展示运费/打包费输入 -->
        <view v-if="!selectedOnlyReplenishment && selectedListIds.length > 0" class="fee-grid">
          <view class="field">
            <text class="field-label">采购相关运费</text>
            <view class="money-input">
              <text>¥</text>
              <input
                v-model="platformShippingFee"
                type="digit"
                placeholder="0.00"
                @input="shippingTouched = true"
              />
            </view>
          </view>
          <view class="field">
            <text class="field-label">采购相关打包费</text>
            <view class="money-input">
              <text>¥</text>
              <input
                v-model="platformPackagingFee"
                type="digit"
                placeholder="0.00"
                @input="packagingTouched = true"
              />
            </view>
          </view>
        </view>

        <view class="shortcut-strip" @tap="goToReplenishmentImport">
          <text>网购订单还没录进系统？去 AI 识图补录 ›</text>
        </view>

        <view v-if="voucherEffective !== null" class="voucher-card">
          <view class="voucher-row">
            <text>凭证金额</text>
            <view class="voucher-input">
              <text>¥</text>
              <input
                v-model="voucherInput"
                type="digit"
                placeholder="0.00"
                @input="voucherTouched = true"
              />
            </view>
          </view>
          <view class="voucher-row">
            <text>称重退差退款</text>
            <view class="voucher-input">
              <text>-¥</text>
              <input
                v-model="weightRefundInput"
                type="digit"
                placeholder="0.00"
                @input="weightRefundTouched = true"
              />
            </view>
          </view>
          <view class="voucher-row">
            <text>报销金额</text>
            <text>¥{{ totalAmount.toFixed(2) }}</text>
          </view>
          <view class="voucher-row">
            <text>差额</text>
            <text class="warn">¥{{ differenceAmount.toFixed(2) }}</text>
          </view>
          <text v-if="weightRefundEffective > 0" class="voucher-note">
            已扣除称重退差 ¥{{ weightRefundEffective.toFixed(2) }}，按净实付核对
          </text>
          <text v-if="personalAmount > 0" class="voucher-note">
            含个人采购 ¥{{ personalAmount.toFixed(2) }}，不进报销
          </text>
        </view>
      </view>

      <!-- 第 2 步：核对汇总 + 上传凭证直接提交 -->
      <view v-else class="section">
        <view class="summary-block">
          <view
            v-for="list in selectedPurchaseLists"
            :key="list.id"
            class="summary-row"
          >
            <text class="label">{{ getPurchaseListKindLabel(list) }} · {{ formatDate(list.orderPlacedAt || list.targetDate) }}</text>
            <text class="value">¥{{ getPurchaseListAmount(list).toFixed(2) }}</text>
          </view>
          <view v-if="!selectedOnlyReplenishment && shippingFeeAmount > 0" class="summary-row">
            <text class="label">采购相关运费</text>
            <text class="value">¥{{ shippingFeeAmount.toFixed(2) }}</text>
          </view>
          <view v-if="!selectedOnlyReplenishment && packagingFeeAmount > 0" class="summary-row">
            <text class="label">采购相关打包费</text>
            <text class="value">¥{{ packagingFeeAmount.toFixed(2) }}</text>
          </view>
          <view class="summary-row total">
            <text class="label">报销合计</text>
            <text class="value">¥{{ totalText }}</text>
          </view>
        </view>

        <view class="section-head">
          <text class="section-title">支付凭证 *</text>
          <text class="section-sub">{{ receiptCount }}/10</text>
        </view>
        <view class="photo-grid">
          <view
            v-for="(photo, index) in orderShotPhotos"
            :key="`order-${index}-${photo.url}`"
            class="photo-item"
          >
            <image :src="photo.url" mode="aspectFill" @tap="previewOrderShot(index)" />
            <view class="photo-tag">
              <text>订单截图</text>
            </view>
          </view>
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
          <view v-if="receiptCount < 10" class="upload-tile" @tap="uploadPhoto">
            <text class="upload-plus">+</text>
            <text>添加凭证</text>
          </view>
        </view>
      </view>

      <!-- 底部操作栏 -->
      <view class="bottom-actions">
        <button v-if="step === 'RECEIPTS'" class="ghost-btn" @tap="step = 'LISTS'">
          上一步
        </button>
        <button
          v-if="step === 'LISTS'"
          class="primary-btn"
          @tap="goReceipts"
        >
          下一步 · ¥{{ totalText }}
        </button>
        <button
          v-else
          class="primary-btn"
          :loading="submitting"
          :disabled="submitting"
          @tap="submitClaim"
        >
          {{ resubmitId ? '确认重新提交' : '确认提交' }}
        </button>
      </view>
    </template>

    <!-- 提交成功 -->
    <view v-else class="success-card">
      <text class="success-title">提交成功</text>
      <text v-if="submittedClaim?.claimNumber" class="success-number">
        {{ submittedClaim.claimNumber }}
      </text>
      <text class="success-amount">¥{{ totalText }}</text>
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
import { computed, nextTick, ref, watch } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  deleteReceiptPhoto,
  getOrderImports,
  getPurchaseLists,
  getReimbursementDetail,
  resubmitReimbursement,
  submitReimbursement,
  uploadReceiptPhoto,
} from '../api/purchasing';
import { sumImportFees } from '../../../utils/order-import-fees';
import {
  calculateReimbursementTotal,
  getPurchaseListKindLabel,
  isPackagingPurchaseList,
  validateReimbursementStep,
} from './form-state';

type PurchaseFilter = 'ALL' | 'ORDER_DEMAND' | 'STOCK_REPLENISHMENT' | 'PACKAGING';
interface ReceiptPhoto {
  url: string;
  key: string;
}

const step = ref<'LISTS' | 'RECEIPTS' | 'SUCCESS'>('LISTS');
const resubmitId = ref('');
const rejectBanner = ref('');
const completedPurchaseLists = ref<any[]>([]);
const selectedListIds = ref<string[]>([]);
const activeFilter = ref<PurchaseFilter>('ALL');

const orderImports = ref<any[]>([]);
const importsLoading = ref(false);
const platformShippingFee = ref('');
const platformPackagingFee = ref('');
const shippingTouched = ref(false);
const packagingTouched = ref(false);
const restoredFromDraft = ref(false);
const hydratingExisting = ref(false);
const voucherInput = ref('');
const voucherTouched = ref(false);
const weightRefundInput = ref('');
const weightRefundTouched = ref(false);

const receiptUrls = ref<ReceiptPhoto[]>([]);
const submitting = ref(false);
const submittedClaim = ref<any | null>(null);

const purchaseListFilters: Array<{ label: string; value: PurchaseFilter }> = [
  { label: '全部', value: 'ALL' },
  { label: '日采', value: 'ORDER_DEMAND' },
  { label: '补货', value: 'STOCK_REPLENISHMENT' },
  { label: '包材', value: 'PACKAGING' },
];

const selectedPurchaseLists = computed(() => {
  const set = new Set(selectedListIds.value);
  return completedPurchaseLists.value.filter((list) => set.has(list.id));
});

const selectedOnlyReplenishment = computed(
  () =>
    selectedPurchaseLists.value.length > 0 &&
    selectedPurchaseLists.value.every((list: any) => list.kind !== 'ORDER_DEMAND'),
);

const filteredPurchaseLists = computed(() => {
  return completedPurchaseLists.value.filter((list) => {
    if (activeFilter.value === 'ALL') return true;
    if (activeFilter.value === 'PACKAGING') return isPackagingPurchaseList(list);
    if (activeFilter.value === 'STOCK_REPLENISHMENT') {
      return list.kind === 'STOCK_REPLENISHMENT' && !isPackagingPurchaseList(list);
    }
    return list.kind === activeFilter.value;
  });
});

const shippingFeeAmount = computed(() => {
  const parsed = Number(platformShippingFee.value);
  return Number.isFinite(parsed) ? parsed : 0;
});
const packagingFeeAmount = computed(() => {
  const parsed = Number(platformPackagingFee.value);
  return Number.isFinite(parsed) ? parsed : 0;
});

const getPurchaseItems = (list: any) => (Array.isArray(list?.items) ? list.items : []);
const getPurchaseListAmount = (list: any) => {
  const amount = Number(
    list?.kind === 'STOCK_REPLENISHMENT' &&
      list?.reimbursementAmount !== null &&
      list?.reimbursementAmount !== undefined
      ? list.reimbursementAmount
      : list?.totalActualCost ?? list?.totalEstimatedCost ?? 0,
  );
  return Number.isFinite(amount) ? amount : 0;
};
const getPurchaseListSummary = (list: any) => {
  const items = getPurchaseItems(list);
  if (items.length === 0) {
    return getPurchaseListKindLabel(list) === '包材' ? '包材清单' : '采购清单';
  }
  return items
    .slice(0, 3)
    .map((item: any) => item.ingredientName || item.name || '采购项')
    .join('、');
};

const purchaseListsTotalText = computed(() =>
  selectedPurchaseLists.value.reduce((sum, list) => sum + getPurchaseListAmount(list), 0).toFixed(2),
);

const totalAmount = computed(() =>
  calculateReimbursementTotal({
    purchaseLists: completedPurchaseLists.value,
    selectedListIds: selectedListIds.value,
    platformShippingFee: selectedOnlyReplenishment.value ? 0 : platformShippingFee.value,
    platformPackagingFee: selectedOnlyReplenishment.value ? 0 : platformPackagingFee.value,
    customFees: [],
  }),
);
const totalText = computed(() => totalAmount.value.toFixed(2));

const voucherFromImports = computed<number | null>(() => {
  const confirmed = orderImports.value.filter((item) => item.status === 'CONFIRMED');
  if (confirmed.length === 0) return null;
  return confirmed.reduce((sum, item) => sum + Number(item.paid ?? item.subtotal ?? 0), 0);
});

const voucherEffective = computed<number | null>(() => {
  if (voucherTouched.value) {
    const parsed = Number(voucherInput.value);
    return Number.isFinite(parsed) && voucherInput.value.trim() !== ''
      ? Math.round(parsed * 100) / 100
      : null;
  }
  return voucherFromImports.value;
});

const weightRefundFromImports = computed<number>(() => {
  const confirmed = orderImports.value.filter((item) => item.status === 'CONFIRMED');
  const sum = confirmed.reduce((acc, item) => acc + Number(item.weightRefundAmount ?? 0), 0);
  return Math.round(sum * 100) / 100;
});

const weightRefundEffective = computed<number>(() => {
  if (weightRefundTouched.value) {
    const parsed = Number(weightRefundInput.value);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.round(parsed * 100) / 100
      : 0;
  }
  return weightRefundFromImports.value;
});

const personalAmount = computed(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .reduce((sum, item) => sum + Number(item.summary?.personalAmount ?? 0), 0),
);

const differenceAmount = computed(() => {
  if (voucherEffective.value === null) return 0;
  return Math.round((voucherEffective.value - weightRefundEffective.value - totalAmount.value) * 100) / 100;
});

const privateReceiptKeys = computed<string[]>(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .flatMap((item) => (item.imageKeys || []) as string[]),
);

const orderShotPhotos = computed<Array<{ url: string }>>(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .flatMap((item) =>
      ((item.imageUrls || []) as string[]).filter(Boolean).map((url) => ({ url })),
    ),
);

const receiptCount = computed(
  () => receiptUrls.value.length + privateReceiptKeys.value.length,
);

const receiptPreviewUrls = computed<string[]>(() => [
  ...orderShotPhotos.value.map((p) => p.url),
  ...receiptUrls.value.map((p) => p.url),
]);

let importsSeq = 0;
const loadOrderImports = async () => {
  if (selectedListIds.value.length === 0) {
    orderImports.value = [];
    importsLoading.value = false;
    return;
  }
  const snapshot = selectedListIds.value.join(',');
  const seq = ++importsSeq;
  importsLoading.value = true;
  try {
    const results = await Promise.all(selectedListIds.value.map((id) => getOrderImports(id)));
    if (seq !== importsSeq || snapshot !== selectedListIds.value.join(',')) return;
    orderImports.value = results.flatMap((res: any) => (res.code === 0 ? res.data || [] : []));
  } catch {
    if (seq === importsSeq) orderImports.value = [];
  } finally {
    if (seq === importsSeq) importsLoading.value = false;
  }
};

watch(
  () => selectedListIds.value.join(','),
  () => {
    if (!hydratingExisting.value) {
      voucherTouched.value = false;
      voucherInput.value = '';
      weightRefundTouched.value = false;
      weightRefundInput.value = '';
      shippingTouched.value = false;
      packagingTouched.value = false;
    }
    void loadOrderImports();
  },
);

watch(voucherFromImports, (value) => {
  if (!voucherTouched.value) {
    voucherInput.value = value === null ? '' : value.toFixed(2);
  }
});

watch(weightRefundFromImports, (value) => {
  if (!weightRefundTouched.value) {
    weightRefundInput.value = value > 0 ? value.toFixed(2) : '';
  }
});

const feesFromImports = computed(() => {
  const dailyIds = new Set(
    selectedPurchaseLists.value
      .filter((list) => list.kind === 'ORDER_DEMAND' && !isPackagingPurchaseList(list))
      .map((list) => list.id as string),
  );
  const confirmed = orderImports.value.filter(
    (item: any) => item.status === 'CONFIRMED' && dailyIds.has(String(item.purchaseListId)),
  );
  return sumImportFees(confirmed);
});

watch(feesFromImports, (value) => {
  if (restoredFromDraft.value) return;
  if (!shippingTouched.value) {
    platformShippingFee.value = value.shipping > 0 ? value.shipping.toFixed(2) : '';
  }
  if (!packagingTouched.value) {
    platformPackagingFee.value = value.packaging > 0 ? value.packaging.toFixed(2) : '';
  }
});

const mergePurchaseLists = (lists: any[]) => {
  const map = new Map<string, any>();
  [...completedPurchaseLists.value, ...lists].forEach((list) => {
    if (list?.id && !list.voidedAt) map.set(list.id, list);
  });
  completedPurchaseLists.value = Array.from(map.values());
};

const loadCompletedPurchaseLists = async (extraLists: any[] = []) => {
  try {
    const res: any = await getPurchaseLists({
      status: 'COMPLETED',
      excludeReimbursed: true,
      pageSize: 100,
    });
    if (res.code === 0) {
      completedPurchaseLists.value = Array.isArray(res.data?.list)
        ? res.data.list.filter((list: any) => !list.voidedAt)
        : [];
      mergePurchaseLists(extraLists);
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' });
    }
  } catch {
    uni.showToast({ title: '加载失败', icon: 'none' });
    mergePurchaseLists(extraLists);
  }
};

const togglePurchaseList = (id: string) => {
  if (selectedListIds.value.includes(id)) {
    selectedListIds.value = selectedListIds.value.filter((item) => item !== id);
    return;
  }
  selectedListIds.value = [...selectedListIds.value, id];
};

const goToReplenishmentImport = () => {
  uni.navigateTo({ url: '/pages/staff-purchasing/replenishment/index' });
};

const goReceipts = () => {
  const validation = validateReimbursementStep({
    currentStep: 'PURCHASE_DETAILS',
    flowType: 'PURCHASE',
    selectedListIds: selectedListIds.value,
    purchaseLists: completedPurchaseLists.value,
  });
  if (!validation.ok) {
    uni.showToast({ title: validation.message || '请选择采购清单', icon: 'none' });
    return;
  }
  if (importsLoading.value) {
    uni.showToast({ title: '正在读取凭证金额，请稍等', icon: 'none' });
    return;
  }
  step.value = 'RECEIPTS';
};

const uploadPhoto = () => {
  const remain = Math.max(1, 10 - receiptCount.value);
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

const previewOrderShot = (index: number) => {
  uni.previewImage({ urls: receiptPreviewUrls.value, current: receiptPreviewUrls.value[index] });
};

const previewPhoto = (index: number) => {
  const offset = orderShotPhotos.value.length;
  uni.previewImage({
    urls: receiptPreviewUrls.value,
    current: receiptPreviewUrls.value[offset + index],
  });
};

const submitClaim = async () => {
  if (submitting.value) return;
  const validation = validateReimbursementStep({
    currentStep: 'RECEIPTS',
    flowType: 'PURCHASE',
    selectedListIds: selectedListIds.value,
    receiptUrls: receiptUrls.value,
    privateReceiptCount: privateReceiptKeys.value.length,
    purchaseLists: completedPurchaseLists.value,
  });
  if (!validation.ok) {
    uni.showToast({ title: validation.message || '请上传支付凭证', icon: 'none' });
    return;
  }
  if (totalAmount.value <= 0) {
    uni.showToast({ title: '报销金额需大于0', icon: 'none' });
    return;
  }
  if (importsLoading.value) {
    uni.showToast({ title: '正在读取订单凭证金额，请稍等', icon: 'none' });
    return;
  }
  if (
    voucherEffective.value !== null &&
    Math.round((voucherEffective.value - weightRefundEffective.value) * 100) / 100 < totalAmount.value
  ) {
    uni.showToast({
      title: weightRefundEffective.value > 0 ? '报销金额不能超过扣除退差后的凭证净额' : '报销金额不能超过凭证金额',
      icon: 'none',
    });
    return;
  }

  submitting.value = true;
  try {
    const noteParts: string[] = [];
    if (weightRefundEffective.value > 0) {
      noteParts.push(`称重退差退款 ¥${weightRefundEffective.value.toFixed(2)}`);
    }
    if (personalAmount.value > 0) {
      noteParts.push(`含个人采购 ¥${personalAmount.value.toFixed(2)}`);
    }
    const payload = {
      purchaseListIds: selectedListIds.value,
      receiptUrls: receiptUrls.value.map((p) => p.url),
      receiptKeys: privateReceiptKeys.value,
      voucherAmount: voucherEffective.value ?? undefined,
      weightRefundAmount: weightRefundEffective.value > 0 ? weightRefundEffective.value : undefined,
      differenceNote: noteParts.length > 0 ? noteParts.join('；') : undefined,
      totalActualCost: totalAmount.value,
      platformShippingFee: selectedOnlyReplenishment.value ? 0 : shippingFeeAmount.value,
      platformPackagingFee: selectedOnlyReplenishment.value ? 0 : packagingFeeAmount.value,
      customFees: [],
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
    step.value = 'SUCCESS';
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

const loadExisting = async (id: string) => {
  uni.setNavigationBarTitle({ title: '修改采购报销' });
  hydratingExisting.value = true;
  try {
    uni.showLoading({ title: '加载中...' });
    const res: any = await getReimbursementDetail(id);
    if (res?.code !== 0) throw new Error(res?.message || '加载失败');
    const data = res.data || {};
    rejectBanner.value = String(data.reviewComment || '').trim();
    const existingLists = Array.isArray(data.purchaseLists) ? data.purchaseLists : [];
    restoredFromDraft.value = true;
    selectedListIds.value = existingLists.map((list: any) => list.id);
    platformShippingFee.value = data.platformShippingFee?.toString() || '';
    platformPackagingFee.value = data.platformPackagingFee?.toString() || '';
    if (
      data.voucherAmount !== null &&
      data.voucherAmount !== undefined &&
      Number.isFinite(Number(data.voucherAmount))
    ) {
      voucherTouched.value = true;
      voucherInput.value = Number(data.voucherAmount).toFixed(2);
    }
    if (
      data.weightRefundAmount !== null &&
      data.weightRefundAmount !== undefined &&
      Number(data.weightRefundAmount) > 0
    ) {
      weightRefundTouched.value = true;
      weightRefundInput.value = Number(data.weightRefundAmount).toFixed(2);
    }
    receiptUrls.value = Array.isArray(data.receiptUrls)
      ? data.receiptUrls.map((url: string, idx: number) => ({ url, key: `existing_${idx}` }))
      : [];
    await loadCompletedPurchaseLists(existingLists);
    await nextTick();
  } catch (e: any) {
    uni.showToast({ title: e?.message || '加载失败', icon: 'none' });
  } finally {
    hydratingExisting.value = false;
    uni.hideLoading();
  }
};

const formatDate = (dateStr: string) => {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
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

onLoad(async (options: any) => {
  const id = options?.resubmitId ? `${options.resubmitId}` : '';
  const purchaseListId = options?.purchaseListId ? `${options.purchaseListId}` : '';
  if (id) {
    resubmitId.value = id;
    await loadExisting(id);
    return;
  }
  await loadCompletedPurchaseLists();
  if (purchaseListId) {
    const exists = completedPurchaseLists.value.some((l) => l.id === purchaseListId);
    if (exists) {
      selectedListIds.value = [purchaseListId];
    } else {
      uni.showToast({
        title: '这条记录现在不能报销，请回列表查看',
        icon: 'none',
      });
    }
  }
});
</script>

<style scoped lang="scss">
.purchase-page {
  min-height: 100vh;
  padding: 20rpx 24rpx calc(160rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  box-sizing: border-box;
}

.reject-banner {
  margin-bottom: 18rpx;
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

.step-indicator {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12rpx;
  margin-bottom: 20rpx;
  padding: 12rpx;
  border-radius: 12rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
}

.step-dot {
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8rpx;
  background-color: #eef2e4;
  color: #6b6653;

  &.active {
    background-color: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }

  &.done {
    color: #1e3a2f;
    font-weight: 600;
  }
}

.dot-label {
  font-size: 24rpx;
}

.section {
  padding: 24rpx;
  border-radius: 14rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18rpx;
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

.filter-tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 18rpx;
}

.filter-tab {
  min-height: 58rpx;
  padding: 0 22rpx;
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

.empty-state {
  padding: 52rpx 24rpx;
  text-align: center;
  border-radius: 10rpx;
  background-color: #eef2e4;
}

.empty-title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.empty-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #6b6653;
}

.purchase-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.purchase-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;

  &.selected {
    border-color: #1e3a2f;
    background-color: #eef2e4;
  }
}

.purchase-main {
  flex: 1;
  min-width: 0;
}

.purchase-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.purchase-kind {
  padding: 4rpx 12rpx;
  border-radius: 6rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 22rpx;
  font-weight: 700;
}

.purchase-date {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.purchase-order,
.purchase-summary,
.purchase-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
}

.select-state {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.fee-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16rpx;
  margin-top: 20rpx;
}

.field-label {
  display: block;
  margin-bottom: 8rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
}

.money-input {
  min-height: 76rpx;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 0 18rpx;
  border-radius: 10rpx;
  background-color: #eef2e4;

  text {
    color: #6b6653;
    font-size: 26rpx;
  }

  input {
    flex: 1;
    min-width: 0;
    font-size: 28rpx;
    color: #26261f;
  }
}

.shortcut-strip {
  margin-top: 20rpx;
  padding: 18rpx 20rpx;
  border-radius: 10rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.voucher-card {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 12rpx;
  background-color: #fbf1dd;
  border: 1rpx solid #efdcb8;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.voucher-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 24rpx;
  color: #6b6653;

  .warn {
    color: #7a5c28;
    font-weight: 700;
  }
}

.voucher-input {
  display: flex;
  align-items: center;
  gap: 4rpx;

  input {
    width: 140rpx;
    text-align: right;
    font-size: 24rpx;
    color: #26261f;
  }
}

.voucher-note {
  font-size: 22rpx;
  color: #7a5c28;
}

.summary-block {
  margin-bottom: 24rpx;
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #faf7f0;
  border: 1rpx solid #e5e8d4;
}

.summary-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8rpx 0;

  .label {
    font-size: 24rpx;
    color: #6b6653;
  }

  .value {
    font-size: 26rpx;
    font-weight: 700;
    color: #26261f;
  }

  &.total {
    margin-top: 8rpx;
    padding-top: 14rpx;
    border-top: 1rpx solid #e5e8d4;

    .label {
      font-weight: 700;
      color: #26261f;
    }

    .value {
      font-size: 34rpx;
      color: #7a5c28;
    }
  }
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

.photo-tag {
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 0 10rpx;
  height: 38rpx;
  display: flex;
  align-items: center;
  color: #ffffff;
  background-color: #26261f;
  opacity: 0.82;
  font-size: 20rpx;
  border-top-right-radius: 8rpx;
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

.bottom-actions {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  gap: 16rpx;
  padding: 18rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  background-color: #ffffff;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.08);

  button {
    flex: 1;
  }
}

.ghost-btn,
.primary-btn {
  height: 86rpx;
  line-height: 86rpx;
  border-radius: 12rpx;
  font-size: 28rpx;
  font-weight: 700;

  &[disabled] {
    opacity: 0.45;
  }
}

.ghost-btn {
  color: #26261f;
  background-color: #eef2e4;
}

.primary-btn {
  color: #f3eddd;
  background-color: #1e3a2f;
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
</style>
