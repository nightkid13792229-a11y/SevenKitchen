<template>
  <view class="offline-page">
    <template v-if="!submitted">
      <!-- 驳回原因置顶（重新提交时） -->
      <view v-if="resubmitId && rejectBanner" class="reject-banner">
        <text class="reject-banner-title">驳回原因</text>
        <text class="reject-banner-text">{{ rejectBanner }}</text>
      </view>

      <!-- 仅在存在暂存草稿时显示轻量提示条 -->
      <view v-if="!resubmitId && hasDraftContent" class="draft-bar">
        <text class="draft-text">已暂存草稿</text>
        <text class="draft-clear" @tap="onClearDraftTap">清空</text>
      </view>

      <!-- 渠道与日期 -->
      <view class="card">
        <view class="row" @tap="channelPicking = true">
          <text class="label">购买渠道</text>
          <view class="val">
            <text class="channel-tag">{{ channelLabel }}</text>
            <text class="chev">›</text>
          </view>
        </view>
        <picker mode="date" :value="purchaseDate" :end="todayKey" @change="onDateChange">
          <view class="row">
            <text class="label">购买日期</text>
            <view class="val">
              <text class="val-text">{{ dateLabel }}</text>
              <text class="chev">›</text>
            </view>
          </view>
        </picker>
      </view>

      <!-- 商品清单 -->
      <view class="card">
        <view class="card-head">
          <text class="card-title">购买商品</text>
          <text class="card-total">合计 ¥{{ totalText }}</text>
        </view>

        <view v-if="items.length > 0" class="item-list">
          <view
            v-for="(item, idx) in items"
            :key="item.localId"
            class="item-row"
            @tap="openItemEditor(idx)"
          >
            <view class="item-main">
              <view class="item-title-line">
                <text class="item-name">{{ item.ingredientName }}</text>
                <text class="item-chip">{{ itemChipLabel(item) }}</text>
              </view>
              <text class="item-meta">{{ formatItemMeta(item) }}</text>
            </view>
            <view class="item-right">
              <text class="item-cost">¥{{ Number(item.actualCost || 0).toFixed(2) }}</text>
              <text class="item-edit">修改 ›</text>
            </view>
          </view>
        </view>

        <button class="add-btn" @tap="openItemPickerForNew">＋ 添加商品</button>
      </view>

      <!-- 付款截图 -->
      <view class="card">
        <view class="card-head">
          <text class="card-title">付款截图 *</text>
          <text class="card-sub">{{ receipts.length }}/10</text>
        </view>
        <view class="photo-grid">
          <view
            v-for="(photo, index) in receipts"
            :key="`${photo.url}-${index}`"
            class="photo-item"
          >
            <image :src="photo.url" mode="aspectFill" @tap="previewPhoto(index)" />
            <view class="delete-photo" @tap.stop="removePhoto(index)">
              <text>删除</text>
            </view>
          </view>
          <view v-if="receipts.length < 10" class="upload-tile" @tap="uploadPhoto">
            <text class="upload-plus">+</text>
            <text>上传截图</text>
          </view>
        </view>
      </view>

      <!-- 备注 -->
      <view class="card note-row">
        <text class="label">备注</text>
        <input
          v-model="notes"
          class="note-input"
          placeholder="选填"
          maxlength="200"
        />
      </view>

      <!-- 底部提交按钮 -->
      <view class="footer">
        <button
          class="submit-btn"
          :disabled="!canSubmit || submitting"
          :loading="submitting"
          @tap="submitClaim"
        >
          {{ resubmitId ? `重新提交 · ¥${totalText}` : `提交报销 · ¥${totalText}` }}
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

    <!-- 渠道选择抽屉 -->
    <view v-if="channelPicking" class="sheet-mask" @tap="channelPicking = false">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">选择渠道</text>
        <scroll-view scroll-y class="picker-list">
          <view
            v-for="ch in channelOptions"
            :key="ch.code"
            class="picker-row"
            @tap="selectChannel(ch)"
          >
            <text class="picker-name">{{ ch.label }}</text>
            <text v-if="channelCode === ch.code" class="picker-cur">当前</text>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- 全屏顶置：选商品 / 填数量金额 -->
    <view v-if="overlayVisible" class="overlay-page">
      <!-- 子视图 A：全屏顶置搜索选商品（彻底避免键盘遮挡） -->
      <template v-if="overlayStep === 'PICK'">
        <view class="overlay-header">
          <text class="overlay-title">选择商品</text>
          <text class="overlay-cancel" @tap="closeOverlay">取消</text>
        </view>
        <view class="search-wrap">
          <input
            v-model="searchKeyword"
            class="search-input"
            placeholder="搜索食材、油类或包材"
            :adjust-position="false"
            :focus="searchFocused"
            confirm-type="search"
            @keyboardheightchange="onKeyboardHeightChange"
          />
          <text v-if="searchKeyword" class="search-clear" @tap="searchKeyword = ''">×</text>
        </view>
        <view v-if="catalogLoading" class="overlay-loading">加载中...</view>
        <scroll-view
          v-else
          scroll-y
          class="search-results"
          :style="{ paddingBottom: `${keyboardHeight + 24}px` }"
        >
          <view v-if="filteredCatalog.length === 0" class="search-empty">
            <text>没有找到相关商品</text>
          </view>
          <view
            v-for="ing in filteredCatalog"
            :key="ing.id"
            class="result-row"
            @tap="pickIngredient(ing)"
          >
            <text class="result-name">{{ ing.name }}</text>
            <text class="result-unit">{{ ingredientUnitLabel(ing) }}</text>
          </view>
        </scroll-view>
      </template>

      <!-- 子视图 B：填写数量与实付金额 -->
      <template v-else>
        <view class="overlay-header">
          <text class="overlay-title">{{ draft.ingredientName }}</text>
          <view class="overlay-head-actions">
            <text class="overlay-switch-ing" @tap="switchToPicker">换一个</text>
            <text v-if="editingIndex >= 0" class="overlay-del" @tap="deleteEditingItem">删除</text>
          </view>
        </view>

        <scroll-view scroll-y class="editor-body">
          <!-- 包装商品规格选择（非散称 & 非按净含量直填） -->
          <view v-if="draftMode === 'PACKAGED'" class="box">
            <view class="box-head">
              <text class="box-label">选择规格</text>
            </view>
            <view v-if="packagedSkus.length > 0" class="sku-list">
              <view
                v-for="sku in packagedSkus"
                :key="sku.id"
                class="sku-chip"
                :class="{ active: draft.procurementSkuId === sku.id }"
                @tap="pickSku(sku)"
              >
                <text>{{ sku.name }}（{{ formatOfflineSkuSpec(sku, draft.baseUnit) }}）</text>
              </view>
            </view>
            <text v-else class="sku-empty">暂无包装档案，按「{{ draft.unit || '件' }}」录入</text>
          </view>

          <!-- 模式切换 -->
          <view
            v-if="canToggleWeightVsPackaged"
            class="mode-switch"
            @tap="toggleWeightOrPackaged"
          >
            <text>
              {{ draftMode === 'WEIGHT' ? '买的是包装商品？切换规格 ⇄' : '买的是散称？改按克填 ⇄' }}
            </text>
          </view>
          <view
            v-if="canToggleDirectNetContent"
            class="mode-switch"
            @tap="toggleDirectNetContent"
          >
            <text>
              {{
                draftMode === 'DIRECT'
                  ? '切回选已有包装规格 ⇄'
                  : `临时容量？改按实际${directUnitLabel}填 ⇄`
              }}
            </text>
          </view>

          <!-- 数量 / 重量 -->
          <view class="box">
            <view class="box-head">
              <text class="box-label">{{ quantityLabel }}</text>
              <text class="unit-fixed">{{ displayUnitText }}</text>
            </view>
            <view class="input-row">
              <input
                v-model="draft.quantityText"
                type="digit"
                class="big-input"
                :placeholder="quantityPlaceholder"
              />
              <text class="input-unit">{{ displayUnitText }}</text>
            </view>
          </view>

          <!-- 仅保留实付金额 -->
          <view class="box">
            <view class="box-head">
              <text class="box-label">实付金额</text>
            </view>
            <view class="input-row">
              <text class="currency">¥</text>
              <input
                v-model="draft.actualCostText"
                type="digit"
                class="big-input amount"
                placeholder="输入实际花的钱"
              />
            </view>
          </view>

          <!-- 放大加粗防错预览 -->
          <view v-if="draftPreview" class="preview-box">
            <text class="preview-main">{{ draftPreview.main }}</text>
            <text class="preview-sub">{{ draftPreview.sub }}</text>
          </view>
        </scroll-view>

        <view class="editor-footer">
          <button class="ghost-btn" @tap="closeOverlay">取消</button>
          <button class="primary-btn" @tap="confirmDraftItem">
            {{ editingIndex >= 0 ? '保存修改' : '确认添加' }}
          </button>
        </view>
      </template>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  deleteReceiptPhoto,
  getIngredientProcurementSkus,
  getPurchaseChannelOptions,
  getReimbursementDetail,
  getStockPurchaseIngredients,
  resubmitOfflineReimbursement,
  submitOfflineReimbursement,
  uploadReceiptPhoto,
} from '../api/purchasing';
import {
  clearOfflineDraftStorage,
  formatOfflineSkuSpec,
  getLocalTodayKey,
  readOfflineDraft,
  writeOfflineDraft,
  type OfflineItemRow,
  type OfflineReceiptPhoto,
} from './offline-draft';

const resubmitId = ref('');
const rejectBanner = ref('');
const submitted = ref(false);
const submittedClaim = ref<any | null>(null);
const submitting = ref(false);

const todayKey = ref(getLocalTodayKey());
const purchaseDate = ref(getLocalTodayKey());
const channelCode = ref('农贸市场');
const channelOptions = ref<Array<{ code: string; label: string }>>([
  { code: '农贸市场', label: '农贸市场 / 线下散买' },
]);
const channelPicking = ref(false);

const items = ref<OfflineItemRow[]>([]);
const receipts = ref<OfflineReceiptPhoto[]>([]);
const notes = ref('');
const clientRequestId = ref(`off-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

const channelLabel = computed(() => {
  const hit = channelOptions.value.find((c) => c.code === channelCode.value);
  return hit?.label || channelCode.value || '农贸市场';
});

const dateLabel = computed(() => {
  const v = purchaseDate.value;
  if (!v) return '今天';
  const parts = v.split('-');
  const short = parts.length === 3 ? `${Number(parts[1])}月${Number(parts[2])}日` : v;
  return v === todayKey.value ? `今天 · ${short}` : short;
});

const totalAmount = computed(() =>
  Number(items.value.reduce((sum, it) => sum + (Number(it.actualCost) || 0), 0).toFixed(2)),
);
const totalText = computed(() => totalAmount.value.toFixed(2));

const canSubmit = computed(
  () => items.value.length > 0 && totalAmount.value > 0 && receipts.value.length > 0,
);

const hasDraftContent = computed(
  () => items.value.length > 0 || receipts.value.length > 0 || notes.value.trim().length > 0,
);

let draftTimer: any = null;
const draftReady = ref(false);
const persistDraft = () => {
  if (!draftReady.value || resubmitId.value || submitted.value) return;
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (!hasDraftContent.value) {
      clearOfflineDraftStorage();
      return;
    }
    writeOfflineDraft({
      channelCode: channelCode.value,
      date: purchaseDate.value,
      savedDate: todayKey.value,
      items: items.value,
      receipts: receipts.value,
      notes: notes.value,
    });
  }, 250);
};

watch([channelCode, purchaseDate, items, receipts, notes], persistDraft, { deep: true });

const clearDraft = () => {
  items.value = [];
  receipts.value = [];
  notes.value = '';
  purchaseDate.value = todayKey.value;
  clearOfflineDraftStorage();
};

const onClearDraftTap = () => {
  uni.showModal({
    title: '清空草稿',
    content: '确认清空当前已填写的内容？',
    confirmText: '清空',
    success: (res) => {
      if (res.confirm) clearDraft();
    },
  });
};

const restoreDraftIfNeeded = () => {
  const saved = readOfflineDraft();
  if (!saved) {
    draftReady.value = true;
    return;
  }
  const hasSavedContent =
    saved.items.length > 0 || saved.receipts.length > 0 || saved.notes.trim().length > 0;
  if (!hasSavedContent) {
    draftReady.value = true;
    return;
  }

  const applySaved = () => {
    if (saved.channelCode) channelCode.value = saved.channelCode;
    if (saved.date && saved.date <= todayKey.value) purchaseDate.value = saved.date;
    items.value = saved.items;
    receipts.value = saved.receipts;
    notes.value = saved.notes;
    draftReady.value = true;
  };

  if (saved.savedDate && saved.savedDate !== todayKey.value) {
    uni.showModal({
      title: '发现之前的草稿',
      content: `这是 ${saved.savedDate} 暂存的内容（${saved.items.length} 项商品），是否继续填写？`,
      confirmText: '继续填写',
      cancelText: '清空重填',
      success: (res) => {
        if (res.confirm) {
          applySaved();
        } else {
          clearDraft();
          draftReady.value = true;
        }
      },
    });
    return;
  }

  applySaved();
};

/* ---------- 商品目录与全屏顶置选择 ---------- */
const catalog = ref<any[]>([]);
const catalogLoading = ref(false);
const overlayVisible = ref(false);
const overlayStep = ref<'PICK' | 'EDIT'>('PICK');
const editingIndex = ref(-1);
const searchKeyword = ref('');
const searchFocused = ref(false);
const keyboardHeight = ref(0);

const draftSkus = ref<any[]>([]);
/** WEIGHT = 按克散称食物；PACKAGED = 包装 SKU；DIRECT = 临时规格按克/毫升直填 */
const draftMode = ref<'WEIGHT' | 'PACKAGED' | 'DIRECT'>('WEIGHT');

const draft = ref({
  ingredientId: '',
  ingredientName: '',
  ingredientType: 'FOOD',
  baseUnit: 'G',
  procurementSkuId: null as string | null,
  procurementSkuName: null as string | null,
  unit: 'g',
  quantityText: '',
  actualCostText: '',
});

const onKeyboardHeightChange = (e: any) => {
  keyboardHeight.value = Math.max(0, Number(e?.detail?.height || 0));
};

const filteredCatalog = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  if (!kw) return catalog.value.slice(0, 60);
  return catalog.value
    .filter((it) => String(it.name || '').toLowerCase().includes(kw))
    .slice(0, 60);
});

const ingredientUnitLabel = (ing: any) => {
  const u = String(ing.baseUnit || 'G').toUpperCase();
  if (u === 'ML') return '毫升';
  if (u === 'G') return '克';
  return ing.purchaseUnit || '件';
};

const nonLooseSkus = computed(() =>
  draftSkus.value.filter((s: any) => String(s.purchaseUnit || '').toLowerCase() !== 'kg'),
);

const packagedSkus = computed(() =>
  draft.value.ingredientType === 'FOOD' &&
  String(draft.value.baseUnit).toUpperCase() === 'G'
    ? nonLooseSkus.value
    : draftSkus.value,
);

const canToggleWeightVsPackaged = computed(
  () =>
    draft.value.ingredientType === 'FOOD' &&
    String(draft.value.baseUnit).toUpperCase() === 'G' &&
    nonLooseSkus.value.length > 0 &&
    draftMode.value !== 'DIRECT',
);

const canToggleDirectNetContent = computed(() => {
  const base = String(draft.value.baseUnit).toUpperCase();
  if (base !== 'G' && base !== 'ML') return false;
  if (draftMode.value === 'WEIGHT') return false;
  if (packagedSkus.value.length === 0) return false;
  return true;
});

const directUnitLabel = computed(() =>
  String(draft.value.baseUnit).toUpperCase() === 'ML' ? '毫升' : '克',
);

const quantityLabel = computed(() => {
  if (draftMode.value === 'WEIGHT') return '实称重量';
  if (draftMode.value === 'DIRECT') return `实际净含量`;
  return '购买数量';
});

const displayUnitText = computed(() => {
  if (draftMode.value === 'WEIGHT') return '克';
  if (draftMode.value === 'DIRECT') return directUnitLabel.value;
  return draft.value.unit || '件';
});

const quantityPlaceholder = computed(() => {
  if (draftMode.value === 'WEIGHT') return '例如：1500';
  if (draftMode.value === 'DIRECT') return `输入总${directUnitLabel.value}数`;
  return '输入数量';
});

const loadMetadata = async () => {
  try {
    const chRes: any = await getPurchaseChannelOptions();
    if (chRes?.code === 0 && Array.isArray(chRes.data) && chRes.data.length > 0) {
      channelOptions.value = chRes.data.map((c: any) => ({
        code: c.code,
        label: c.label || c.code,
      }));
    }
  } catch {
    // keep default
  }
  if (catalog.value.length === 0) {
    catalogLoading.value = true;
    try {
      const res: any = await getStockPurchaseIngredients({ pageSize: 500 } as any);
      const rows = Array.isArray(res?.data?.list)
        ? res.data.list
        : Array.isArray(res?.data)
          ? res.data
          : [];
      catalog.value = rows.map((row: any) => ({
        id: row.ingredientId || row.id,
        name: row.ingredientName || row.name,
        type: row.type || 'FOOD',
        baseUnit: String(row.baseUnit || 'G').toUpperCase(),
        purchaseUnit: row.purchaseUnit || '',
        purchaseToBaseRatio: Number(row.purchaseToBaseRatio || 1),
      }));
    } catch {
      uni.showToast({ title: '原料列表加载失败', icon: 'none' });
    } finally {
      catalogLoading.value = false;
    }
  }
};

const loadSkus = async (ingredientId: string) => {
  draftSkus.value = [];
  try {
    const res: any = await getIngredientProcurementSkus(ingredientId);
    const list = Array.isArray(res?.data)
      ? res.data
      : Array.isArray(res?.data?.list)
        ? res.data.list
        : [];
    draftSkus.value = list.filter((s: any) => s.isActive !== false);
  } catch {
    draftSkus.value = [];
  }
};

const openItemPickerForNew = async () => {
  await loadMetadata();
  editingIndex.value = -1;
  searchKeyword.value = '';
  keyboardHeight.value = 0;
  draftSkus.value = [];
  draftMode.value = 'WEIGHT';
  draft.value = {
    ingredientId: '',
    ingredientName: '',
    ingredientType: 'FOOD',
    baseUnit: 'G',
    procurementSkuId: null,
    procurementSkuName: null,
    unit: 'g',
    quantityText: '',
    actualCostText: '',
  };
  overlayStep.value = 'PICK';
  overlayVisible.value = true;
  setTimeout(() => {
    searchFocused.value = true;
  }, 80);
};

const openItemEditor = async (index: number) => {
  await loadMetadata();
  const row = items.value[index];
  if (!row) return;
  editingIndex.value = index;
  keyboardHeight.value = 0;
  const catalogIng = catalog.value.find((c) => c.id === row.ingredientId);
  draft.value = {
    ingredientId: row.ingredientId,
    ingredientName: row.ingredientName,
    ingredientType: catalogIng?.type || row.ingredientType || 'FOOD',
    baseUnit: row.baseUnit,
    procurementSkuId: row.procurementSkuId,
    procurementSkuName: row.procurementSkuName,
    unit: row.unit,
    quantityText: String(row.quantity),
    actualCostText: String(row.actualCost),
  };
  await loadSkus(row.ingredientId);
  if (row.directNetContent) {
    draftMode.value = 'DIRECT';
  } else if (row.isWeight) {
    draftMode.value = 'WEIGHT';
    draft.value.unit = 'g';
  } else {
    draftMode.value = 'PACKAGED';
  }
  overlayStep.value = 'EDIT';
  overlayVisible.value = true;
};

const switchToPicker = () => {
  searchKeyword.value = '';
  overlayStep.value = 'PICK';
  setTimeout(() => {
    searchFocused.value = true;
  }, 80);
};

const closeOverlay = () => {
  searchFocused.value = false;
  keyboardHeight.value = 0;
  uni.hideKeyboard();
  overlayVisible.value = false;
};

const pickIngredient = async (ing: any) => {
  searchFocused.value = false;
  keyboardHeight.value = 0;
  uni.hideKeyboard();

  draft.value.ingredientId = ing.id;
  draft.value.ingredientName = ing.name;
  draft.value.ingredientType = ing.type || 'FOOD';
  draft.value.baseUnit = String(ing.baseUnit || 'G').toUpperCase();
  draft.value.procurementSkuId = null;
  draft.value.procurementSkuName = null;
  draft.value.quantityText = '';

  await loadSkus(ing.id);

  const isWeightFood =
    draft.value.ingredientType === 'FOOD' && draft.value.baseUnit === 'G';

  if (isWeightFood) {
    draftMode.value = 'WEIGHT';
    draft.value.unit = 'g';
    const marketSku = draftSkus.value.find(
      (s: any) =>
        s.purchaseChannel === channelCode.value &&
        String(s.purchaseUnit || '').toLowerCase() === 'kg',
    );
    if (marketSku) {
      draft.value.procurementSkuId = marketSku.id;
      draft.value.procurementSkuName = marketSku.name;
    }
  } else {
    const firstSku =
      draftSkus.value.find((s: any) => s.isDefault) || draftSkus.value[0];
    if (firstSku) {
      draftMode.value = 'PACKAGED';
      pickSku(firstSku);
      draft.value.quantityText = '1';
    } else if (draft.value.baseUnit === 'G' || draft.value.baseUnit === 'ML') {
      // 无包装商品档案且按克/毫升计量 → 默认直接按实际净含量录入
      draftMode.value = 'DIRECT';
      draft.value.unit = draft.value.baseUnit === 'ML' ? 'ml' : 'g';
    } else {
      draftMode.value = 'PACKAGED';
      draft.value.unit = ing.purchaseUnit || '件';
      draft.value.quantityText = '1';
    }
  }

  overlayStep.value = 'EDIT';
};

const pickSku = (sku: any) => {
  draft.value.procurementSkuId = sku.id;
  draft.value.procurementSkuName = sku.name;
  draft.value.unit = sku.purchaseUnit || '件';
};

const toggleWeightOrPackaged = () => {
  if (draftMode.value === 'WEIGHT') {
    draftMode.value = 'PACKAGED';
    const target = nonLooseSkus.value[0] || draftSkus.value[0];
    if (target) pickSku(target);
    draft.value.quantityText = '1';
  } else {
    draftMode.value = 'WEIGHT';
    draft.value.unit = 'g';
    draft.value.procurementSkuId = null;
    draft.value.procurementSkuName = null;
    const loose = draftSkus.value.find(
      (s: any) =>
        s.purchaseChannel === channelCode.value &&
        String(s.purchaseUnit || '').toLowerCase() === 'kg',
    );
    if (loose) {
      draft.value.procurementSkuId = loose.id;
      draft.value.procurementSkuName = loose.name;
    }
    draft.value.quantityText = '';
  }
};

const toggleDirectNetContent = () => {
  if (draftMode.value === 'DIRECT') {
    draftMode.value = 'PACKAGED';
    const firstSku =
      packagedSkus.value.find((s: any) => s.isDefault) || packagedSkus.value[0];
    if (firstSku) pickSku(firstSku);
    draft.value.quantityText = '1';
  } else {
    draftMode.value = 'DIRECT';
    draft.value.procurementSkuId = null;
    draft.value.procurementSkuName = null;
    draft.value.unit = draft.value.baseUnit === 'ML' ? 'ml' : 'g';
    draft.value.quantityText = '';
  }
};

const computeDraft = () => {
  const qty = Number(draft.value.quantityText || 0);
  const cost = Number(draft.value.actualCostText || 0);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost <= 0) {
    return null;
  }
  const actualCost = Number(cost.toFixed(2));
  if (draftMode.value === 'WEIGHT') {
    return {
      qty: Math.round(qty * 100) / 100,
      baseQty: Math.round(qty * 100) / 100,
      actualCost,
      ratio: 1,
    };
  }
  if (draftMode.value === 'DIRECT') {
    return {
      qty: Math.round(qty * 100) / 100,
      baseQty: Math.round(qty * 100) / 100,
      actualCost,
      ratio: 1,
    };
  }
  const sku = packagedSkus.value.find((s: any) => s.id === draft.value.procurementSkuId);
  const catalogIng = catalog.value.find((c) => c.id === draft.value.ingredientId);
  const skuRatio = Number(sku?.purchaseToBaseRatio || 0);
  const fallbackRatio = Number(catalogIng?.purchaseToBaseRatio || 0);
  const ratio = skuRatio > 0 ? skuRatio : fallbackRatio > 0 ? fallbackRatio : 1;
  return {
    qty: Math.round(qty * 1000) / 1000,
    baseQty: Math.round(qty * ratio * 100) / 100,
    actualCost,
    ratio,
  };
};

const draftPreview = computed(() => {
  const calc = computeDraft();
  if (!calc) return null;
  if (draftMode.value === 'WEIGHT') {
    const jin = calc.baseQty / 500;
    const perJin = jin > 0 ? calc.actualCost / jin : 0;
    return {
      main: `入库 ${calc.baseQty} 克（${jin.toFixed(2)} 斤）`,
      sub: `折合 ¥${perJin.toFixed(2)} / 斤`,
    };
  }
  if (draftMode.value === 'DIRECT') {
    const isMl = draft.value.baseUnit === 'ML';
    const unitName = isMl ? '毫升' : '克';
    const per500 = calc.baseQty > 0 ? (calc.actualCost / calc.baseQty) * 500 : 0;
    return {
      main: `预计入库 +${calc.baseQty} ${unitName}`,
      sub: `折合 ¥${per500.toFixed(2)} / 500${isMl ? 'ml' : 'g'}（临时规格不改网购价）`,
    };
  }
  const baseUnit =
    draft.value.baseUnit === 'ML' ? '毫升' : draft.value.baseUnit === 'G' ? '克' : '件';
  const perUnit = calc.qty > 0 ? calc.actualCost / calc.qty : 0;
  return {
    main: `预计入库 +${calc.baseQty} ${baseUnit}`,
    sub: `${calc.qty} ${draft.value.unit} · ¥${perUnit.toFixed(2)} / ${draft.value.unit}`,
  };
});

const confirmDraftItem = () => {
  if (!draft.value.ingredientId) {
    uni.showToast({ title: '请先选择商品', icon: 'none' });
    return;
  }
  const calc = computeDraft();
  if (!calc) {
    uni.showToast({ title: '请填写正确的数量和金额', icon: 'none' });
    return;
  }
  const row: OfflineItemRow = {
    localId:
      editingIndex.value >= 0
        ? items.value[editingIndex.value].localId
        : `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ingredientId: draft.value.ingredientId,
    ingredientName: draft.value.ingredientName,
    ingredientType: draft.value.ingredientType,
    baseUnit: draft.value.baseUnit,
    procurementSkuId:
      draftMode.value === 'DIRECT' ? null : draft.value.procurementSkuId,
    procurementSkuName:
      draftMode.value === 'DIRECT' ? null : draft.value.procurementSkuName,
    isWeight: draftMode.value === 'WEIGHT',
    directNetContent: draftMode.value === 'DIRECT',
    quantity: calc.qty,
    unit:
      draftMode.value === 'WEIGHT'
        ? 'g'
        : draftMode.value === 'DIRECT'
          ? draft.value.baseUnit === 'ML'
            ? 'ml'
            : 'g'
          : draft.value.unit,
    actualCost: calc.actualCost,
    baseQuantity: calc.baseQty,
  };
  if (editingIndex.value >= 0) {
    items.value.splice(editingIndex.value, 1, row);
  } else {
    items.value.push(row);
  }
  closeOverlay();
};

const deleteEditingItem = () => {
  if (editingIndex.value >= 0) {
    items.value.splice(editingIndex.value, 1);
  }
  closeOverlay();
};

const itemChipLabel = (item: OfflineItemRow) => {
  if (item.directNetContent) return '临时规格';
  return item.isWeight ? '散称' : '包装';
};

const formatItemMeta = (item: OfflineItemRow) => {
  if (item.isWeight) {
    const jin = item.baseQuantity / 500;
    const perJin = jin > 0 ? item.actualCost / jin : 0;
    return `${item.baseQuantity}g（${jin.toFixed(2)}斤）· ¥${perJin.toFixed(2)}/斤`;
  }
  if (item.directNetContent) {
    const unitLabel = item.baseUnit === 'ML' ? 'ml' : 'g';
    const per500 = item.baseQuantity > 0 ? (item.actualCost / item.baseQuantity) * 500 : 0;
    return `净含量 ${item.baseQuantity}${unitLabel} · ¥${per500.toFixed(2)}/500${unitLabel}`;
  }
  const baseShort = item.baseUnit === 'ML' ? 'ml' : item.baseUnit === 'G' ? 'g' : '件';
  return `${item.quantity}${item.unit}（入库 +${item.baseQuantity}${baseShort}）`;
};

const selectChannel = (ch: { code: string; label: string }) => {
  channelCode.value = ch.code;
  channelPicking.value = false;
};

const onDateChange = (e: any) => {
  const val = String(e?.detail?.value || '');
  if (val) purchaseDate.value = val;
};

const uploadPhoto = () => {
  const remain = Math.max(1, 10 - receipts.value.length);
  uni.chooseImage({
    count: remain,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success: async (res) => {
      const paths = res.tempFilePaths || [];
      uni.showLoading({ title: '上传中...' });
      try {
        const results = await Promise.all(paths.map((p) => uploadReceiptPhoto(p)));
        const added = results.map((r: any) => ({
          url: r.data.url,
          key: r.data.key,
          hash: r.data.hash || undefined,
        }));
        receipts.value.push(...added);
        uni.showToast({ title: '上传成功', icon: 'success' });
      } catch (e: any) {
        uni.showToast({ title: e?.message || '上传失败', icon: 'none' });
      } finally {
        uni.hideLoading();
      }
    },
  });
};

const previewPhoto = (index: number) => {
  uni.previewImage({
    current: index,
    urls: receipts.value.map((p) => p.url),
  });
};

const removePhoto = (index: number) => {
  const photo = receipts.value[index];
  receipts.value.splice(index, 1);
  if (photo?.key && !resubmitId.value) {
    void deleteReceiptPhoto(photo.key).catch(() => {});
  }
};

const loadForResubmit = async (id: string) => {
  uni.setNavigationBarTitle({ title: '修改线下现买报销' });
  await loadMetadata();
  try {
    const res: any = await getReimbursementDetail(id);
    if (res?.code !== 0 || !res.data) {
      throw new Error(res?.message || '加载失败');
    }
    const detail = res.data;
    rejectBanner.value = String(detail.reviewComment || '').trim();
    const summary = detail.offlineInboundSummary;
    if (summary?.channelCode) channelCode.value = summary.channelCode;
    if (summary?.purchaseDate) purchaseDate.value = summary.purchaseDate;
    notes.value = detail.notes || '';
    receipts.value = (detail.receiptUrls || []).map((url: string, idx: number) => ({
      url,
      key: '',
      hash: Array.isArray(detail.receiptHashes) ? detail.receiptHashes[idx] : undefined,
    }));
    const catalogMap = new Map(catalog.value.map((c) => [c.id, c]));
    items.value = (summary?.items || []).map((it: any, idx: number) => {
      const baseUnit = String(it.baseUnit || 'G').toUpperCase();
      const purchaseUnitLower = String(it.purchaseUnit || '').toLowerCase();
      const isDirect =
        !it.procurementSkuId &&
        (baseUnit === 'ML' || baseUnit === 'G') &&
        (purchaseUnitLower === 'ml' || purchaseUnitLower === 'g');
      const isWeight =
        !isDirect && baseUnit === 'G' && purchaseUnitLower === 'kg';
      return {
        localId: `resub-${idx}-${it.recordId}`,
        ingredientId: it.ingredientId,
        ingredientName: it.ingredientName,
        ingredientType: catalogMap.get(it.ingredientId)?.type || 'FOOD',
        baseUnit,
        procurementSkuId: it.procurementSkuId || null,
        procurementSkuName: it.procurementSkuName || null,
        isWeight,
        directNetContent: isDirect,
        quantity:
          isWeight || isDirect ? Number(it.baseQuantity) : Number(it.quantity),
        unit: isWeight
          ? 'g'
          : isDirect
            ? baseUnit === 'ML'
              ? 'ml'
              : 'g'
            : it.purchaseUnit || '件',
        actualCost: Number(it.actualCost),
        baseQuantity: Number(it.baseQuantity),
      };
    });
  } catch (e: any) {
    uni.showToast({ title: e?.message || '回填失败', icon: 'none' });
  }
};

const submitClaim = async () => {
  if (!canSubmit.value || submitting.value) return;
  submitting.value = true;
  try {
    const payload = {
      channel: channelCode.value,
      purchaseDate: purchaseDate.value,
      items: items.value.map((it) => ({
        ingredientId: it.ingredientId,
        procurementSkuId: it.directNetContent ? null : it.procurementSkuId,
        quantity: it.quantity,
        unit: it.unit,
        actualCost: it.actualCost,
        ...(it.directNetContent ? { directNetContent: true } : {}),
      })),
      receiptUrls: receipts.value.map((r) => r.url),
      receiptHashes: receipts.value
        .map((r) => r.hash)
        .filter((h): h is string => Boolean(h)),
      notes: notes.value.trim() || undefined,
      clientRequestId: resubmitId.value ? undefined : clientRequestId.value,
    };
    const res: any = resubmitId.value
      ? await resubmitOfflineReimbursement(resubmitId.value, payload)
      : await submitOfflineReimbursement(payload);
    if (res?.code !== 0) {
      throw new Error(res?.message || '提交失败');
    }
    submittedClaim.value = res.data;
    if (!resubmitId.value) clearOfflineDraftStorage();
    submitted.value = true;
    uni.showToast({ title: '已提交', icon: 'success' });
  } catch (e: any) {
    uni.showToast({ title: e?.message || '提交失败', icon: 'none' });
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
    void loadForResubmit(id);
    return;
  }
  restoreDraftIfNeeded();
  void loadMetadata();
});
</script>

<style scoped lang="scss">
.offline-page {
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

.draft-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8rpx;
}

.draft-text {
  font-size: 24rpx;
  color: #6b6653;
}

.draft-clear {
  font-size: 24rpx;
  font-weight: 700;
  color: #7d2d22;
}

.card {
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
  border-radius: 14rpx;
  padding: 22rpx;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 0;

  & + & {
    border-top: 1rpx solid #f0efe6;
  }
}

.label {
  font-size: 26rpx;
  color: #6b6653;
}

.val {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.channel-tag {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.val-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.chev {
  font-size: 28rpx;
  color: #6b6653;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.card-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.card-total {
  font-size: 28rpx;
  font-weight: 800;
  color: #7a5c28;
}

.card-sub {
  font-size: 24rpx;
  color: #6b6653;
}

.item-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-bottom: 18rpx;
}

.item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx;
  border-radius: 10rpx;
  background-color: #faf7f0;
  border: 1rpx solid #ebe6d8;
}

.item-main {
  flex: 1;
  min-width: 0;
}

.item-title-line {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.item-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.item-chip {
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 20rpx;
  font-weight: 600;
}

.item-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.item-right {
  text-align: right;
  flex-shrink: 0;
}

.item-cost {
  display: block;
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
}

.item-edit {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.add-btn {
  width: 100%;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 10rpx;
  border: 2rpx dashed #1e3a2f;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 28rpx;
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

.note-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.note-input {
  flex: 1;
  text-align: right;
  font-size: 26rpx;
  color: #26261f;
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

/* 渠道抽屉 */
.sheet-mask {
  position: fixed;
  inset: 0;
  background-color: rgba(18, 28, 23, 0.55);
  z-index: 120;
  display: flex;
  align-items: flex-end;
}

.sheet {
  width: 100%;
  max-height: 70vh;
  background-color: #fbfcf7;
  border-radius: 24rpx 24rpx 0 0;
  padding: 26rpx 24rpx calc(28rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.sheet-title {
  display: block;
  margin-bottom: 14rpx;
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
}

.picker-list {
  max-height: 50vh;
}

.picker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 12rpx;
  border-bottom: 1rpx solid #ebe6d8;
}

.picker-name {
  font-size: 28rpx;
  color: #26261f;
}

.picker-cur {
  font-size: 22rpx;
  color: #1e3a2f;
  font-weight: 700;
}

/* 全屏顶置覆盖层：避免键盘遮挡搜索结果 */
.overlay-page {
  position: fixed;
  inset: 0;
  z-index: 150;
  background-color: #fbfcf7;
  display: flex;
  flex-direction: column;
}

.overlay-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 24rpx 18rpx;
  background-color: #ffffff;
  border-bottom: 1rpx solid #e5e8d4;
}

.overlay-title {
  font-size: 32rpx;
  font-weight: 800;
  color: #26261f;
}

.overlay-head-actions {
  display: flex;
  align-items: center;
  gap: 24rpx;
}

.overlay-cancel,
.overlay-switch-ing {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.overlay-del {
  font-size: 26rpx;
  font-weight: 600;
  color: #7d2d22;
}

.search-wrap {
  position: relative;
  padding: 18rpx 24rpx;
  background-color: #ffffff;
  border-bottom: 1rpx solid #e5e8d4;
}

.search-input {
  width: 100%;
  height: 78rpx;
  padding: 0 68rpx 0 22rpx;
  box-sizing: border-box;
  border-radius: 10rpx;
  background-color: #eef2e4;
  font-size: 28rpx;
  color: #26261f;
}

.search-clear {
  position: absolute;
  right: 40rpx;
  top: 50%;
  transform: translateY(-50%);
  font-size: 36rpx;
  color: #6b6653;
  padding: 8rpx;
}

.overlay-loading,
.search-empty {
  padding: 60rpx 24rpx;
  text-align: center;
  font-size: 26rpx;
  color: #6b6653;
}

.search-results {
  flex: 1;
  height: 0;
  background-color: #ffffff;
}

.result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 28rpx;
  border-bottom: 1rpx solid #f0efe6;

  &:active {
    background-color: #eef2e4;
  }
}

.result-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
}

.result-unit {
  font-size: 22rpx;
  color: #1e3a2f;
  background-color: #eef2e4;
  padding: 4rpx 12rpx;
  border-radius: 6rpx;
}

.editor-body {
  flex: 1;
  height: 0;
  padding: 24rpx;
  box-sizing: border-box;
}

.box {
  background-color: #ffffff;
  border: 1rpx solid #e5e8d4;
  border-radius: 12rpx;
  padding: 22rpx;
  margin-bottom: 18rpx;
}

.box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.box-label {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.unit-fixed {
  font-size: 24rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.sku-list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.sku-chip {
  padding: 18rpx 20rpx;
  border-radius: 10rpx;
  background-color: #f6f3eb;
  color: #26261f;
  font-size: 26rpx;
  border: 1rpx solid #e5e8d4;

  &.active {
    background-color: #1e3a2f;
    border-color: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }
}

.sku-empty {
  font-size: 24rpx;
  color: #6b6653;
}

.mode-switch {
  margin-bottom: 18rpx;
  padding: 16rpx 20rpx;
  text-align: center;
  border-radius: 10rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 20rpx;
  border-radius: 10rpx;
  background-color: #f6f3eb;
}

.currency {
  font-size: 32rpx;
  font-weight: 700;
  color: #6b6653;
}

.big-input {
  flex: 1;
  font-size: 38rpx;
  font-weight: 800;
  color: #26261f;

  &.amount {
    color: #7a5c28;
  }
}

.input-unit {
  font-size: 26rpx;
  font-weight: 600;
  color: #6b6653;
}

.preview-box {
  padding: 24rpx;
  border-radius: 12rpx;
  background-color: #f6efe0;
  border: 1rpx solid #e3d8bf;
  text-align: center;
}

.preview-main {
  display: block;
  font-size: 34rpx;
  font-weight: 800;
  color: #26261f;
}

.preview-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #7a5c28;
}

.editor-footer {
  display: flex;
  gap: 18rpx;
  padding: 18rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  background-color: #ffffff;
  border-top: 1rpx solid #e5e8d4;

  button {
    flex: 1;
  }
}
</style>
