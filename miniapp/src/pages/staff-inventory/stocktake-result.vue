<template>
  <view class="page">
    <view v-if="loading" class="state">正在加载盘点结果…</view>
    <view v-else-if="error" class="state">
      <text>{{ error }}</text>
      <text class="retry" @tap="load">重试</text>
    </view>

    <template v-else>
      <view class="summary">
        <text class="big">{{ countedCount }} 项已盘</text>
        <text class="sub">
          {{ skippedCount }} 项未盘 · 差异 {{ varianceCount }} 项
        </text>
        <text v-if="mode === 'preview'" class="sub">
          {{ isOpening
            ? '期初盘点：提交后全部按实称入账。'
            : '提交后：容差内的差异立即入账，超出的等管理员复核。' }}
        </text>
        <text v-else-if="resultStatusSummary" class="sub">
          {{ resultStatusSummary }}
        </text>
        <text v-if="mode === 'result' && (pendingFactorLines.length > 0 || calibratedFactorLines.length > 0)" class="sub">
          实耗系数：自动校准 {{ calibratedFactorLines.length }} 项
          <text v-if="pendingFactorLines.length > 0"> · {{ pendingFactorLines.length }} 项大幅变动待确认</text>
        </text>
      </view>

      <!-- 大幅变动的实耗系数提醒（超 ±30%）：盘点结果页提示老板确认 -->
      <view v-if="mode === 'result' && pendingFactorLines.length > 0" class="factor-section warn">
        <view class="factor-section-head">
          <text class="factor-section-title">实耗系数大幅变动（超 ±30%），请确认</text>
          <text class="factor-section-count">{{ pendingFactorLines.length }}</text>
        </view>
        <text class="factor-section-hint">
          确认采纳后会同步用于后续扣料和采购计算；如怀疑本次盘点或入库漏记，可先忽略。
        </text>

        <view
          v-for="line in pendingFactorLines"
          :key="'pf-' + line.id"
          class="factor-card"
        >
          <view class="factor-card-top">
            <text class="factor-name">{{ line.ingredientName }}</text>
            <text class="factor-change-pill">
              ×{{ fmtFactor(line.previousConsumptionFactor) }} → ×{{ fmtFactor(line.suggestedConsumptionFactor) }}
            </text>
          </view>
          <view class="factor-meta-line">
            <text>周期配方用量 {{ fmt(line.periodRecipeUsageG) }}{{ line.stockUnitLabel }}</text>
            <text>推算真实消耗 {{ fmt(line.periodActualUsageG) }}{{ line.stockUnitLabel }}</text>
          </view>
          <text v-if="line.factorChangeNote" class="factor-note">{{ line.factorChangeNote }}</text>
          <view v-if="isAdmin" class="factor-actions">
            <button
              class="factor-btn dismiss"
              :disabled="confirmingLineId === line.id"
              @tap="handleConfirmFactor(line, 'DISMISS')"
            >
              忽略本次
            </button>
            <button
              class="factor-btn apply"
              :disabled="confirmingLineId === line.id"
              @tap="handleConfirmFactor(line, 'APPLY')"
            >
              {{ confirmingLineId === line.id ? '处理中...' : `采纳 ×${fmtFactor(line.suggestedConsumptionFactor)}` }}
            </button>
          </view>
          <text v-else class="factor-wait-admin">等管理员确认后生效</text>
        </view>
      </view>

      <!-- 本次已自动校准/已确认生效的实耗系数摘要 -->
      <view v-if="mode === 'result' && calibratedFactorLines.length > 0" class="factor-section ok">
        <view class="factor-section-head">
          <text class="factor-section-title">本次已校准实耗系数</text>
          <text class="factor-section-count ok">{{ calibratedFactorLines.length }}</text>
        </view>
        <view
          v-for="line in calibratedFactorLines"
          :key="'cf-' + line.id"
          class="factor-ok-row"
        >
          <view class="factor-ok-left">
            <text class="factor-ok-name">{{ line.ingredientName }}</text>
            <text v-if="Number(line.calibrationCount || 0) > 0" class="factor-net-tag">
              已校准 {{ line.calibrationCount }} 次
            </text>
          </view>
          <text class="factor-ok-val">
            ×{{ fmtFactor(line.previousConsumptionFactor) }} → ×{{ fmtFactor(line.appliedConsumptionFactor) }}
          </text>
        </view>
      </view>

      <view v-for="group in groups" :key="group.key" class="group">
        <view class="group-title">
          {{ group.title }}
          <text class="count">{{ group.lines.length }}</text>
        </view>

        <view
          v-for="line in group.lines"
          :key="line.ingredientId"
          class="row"
        >
          <view class="row-top">
            <text class="name">{{ line.ingredientName }}</text>
            <text class="badge" :class="badgeClass(line)">{{ badgeText(line) }}</text>
          </view>
          <view class="row-nums">
            <text>账面 {{ fmt(line.expectedQuantityG) }}{{ line.stockUnitLabel }}</text>
            <text>
              实盘 {{ line.countedQuantityG === null ? '未盘' : fmt(line.countedQuantityG) }}{{ line.stockUnitLabel }}
            </text>
            <text :class="deltaClass(line)">
              差 {{ signed(line.deltaG) }}{{ line.stockUnitLabel }}
            </text>
          </view>

          <view v-if="line.portions && line.portions.length > 1" class="portions">
            <text
              v-for="(portion, pIdx) in line.portions"
              :key="portion.id"
              class="portion"
            >
              {{ portionLabel(portion, pIdx) }} {{ fmt(portion.countedQuantityG) }}{{ line.stockUnitLabel }}
            </text>
          </view>

          <view v-if="mode === 'preview'" class="row-actions">
            <text class="exclude" @tap="excludeLine(line)">不调此项</text>
          </view>
        </view>
      </view>

      <view v-if="zeroCount > 0" class="fold-row">
        {{ zeroCount }} 项盘得正好（无差异），不会产生调整
      </view>

      <view v-if="mode === 'preview'" class="note">
        <textarea
          v-model="note"
          class="note-input"
          maxlength="120"
          auto-height
          placeholder="备注（可选）：这次盘点的范围或异常"
        />
      </view>

      <view class="bottom">
        <button
          v-if="mode === 'preview'"
          class="btn primary"
          :loading="submitting"
          :disabled="submitting"
          @tap="onSubmit"
        >
          {{ isOpening ? '提交并入账' : overCount > 0 ? '提交（等复核）' : '提交盘点' }}
        </button>
        <button v-else class="btn primary" @tap="goRecords">返回记录</button>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  confirmStocktakeLineFactor,
  getStocktake,
  previewStocktake,
  saveStocktakeLines,
  submitStocktake,
  type InventoryStocktakePortion,
} from './api/inventory';
import { getStoredUser } from '../../utils/account';
import {
  buildStocktakeResultGroups,
  getStocktakeLineBadge,
  getStocktakeResultStatusSummary,
} from './utils/stocktake-result-display';

type Line = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  stockUnitLabel: string;
  expectedQuantityG: number | null;
  countedQuantityG: number | null;
  deltaG: number | null;
  isCounted: boolean;
  withinTolerance: boolean | null;
  periodRecipeUsageG?: number | null;
  periodActualUsageG?: number | null;
  previousConsumptionFactor?: number | null;
  observedConsumptionFactor?: number | null;
  suggestedConsumptionFactor?: number | null;
  appliedConsumptionFactor?: number | null;
  factorChangeStatus?: string | null;
  factorChangeNote?: string | null;
  calibrationCount?: number | null;
  netOrderingEnabled?: boolean;
  portions: InventoryStocktakePortion[];
};

const loading = ref(true);
const submitting = ref(false);
const confirmingLineId = ref('');
const error = ref('');
const mode = ref<'preview' | 'result'>('result');
const stocktakeStatus = ref('');
const isOpening = ref(false);
const stocktakeId = ref('');
const note = ref('');
const reviewNote = ref('');
const lines = ref<Line[]>([]);
const isAdmin = computed(() => getStoredUser()?.role === 'ADMIN');

const pendingFactorLines = computed(() =>
  stocktakeStatus.value === 'REJECTED'
    ? []
    : lines.value.filter((line) => line.factorChangeStatus === 'PENDING_CONFIRM'),
);

const calibratedFactorLines = computed(() =>
  lines.value.filter(
    (line) =>
      line.factorChangeStatus === 'AUTO_APPLIED' ||
      line.factorChangeStatus === 'CONFIRMED',
  ),
);

const fmtFactor = (value: number | null | undefined) => {
  const num = Number(value ?? 1);
  if (!Number.isFinite(num)) return '1.00';
  return num.toFixed(2);
};

const countedCount = computed(() => lines.value.filter((line) => line.isCounted).length);
const skippedCount = computed(() => lines.value.length - countedCount.value);
const varianceCount = computed(
  () => lines.value.filter((line) => line.isCounted && Number(line.deltaG || 0) !== 0).length,
);
const zeroCount = computed(
  () =>
    lines.value.filter(
      (line) => line.isCounted && Math.abs(Number(line.deltaG || 0)) === 0,
    ).length,
);

const overCount = computed(
  () => lines.value.filter((line) => line.isCounted && line.withinTolerance === false).length,
);

const displayContext = computed(() => ({
  mode: mode.value,
  status: stocktakeStatus.value,
  isOpening: isOpening.value,
}));

const resultStatusSummary = computed(() =>
  getStocktakeResultStatusSummary({
    ...displayContext.value,
    overCount: overCount.value,
    reviewNote: reviewNote.value,
  }),
);

const groups = computed(() =>
  buildStocktakeResultGroups(lines.value, displayContext.value),
);

const fmt = (value: number | null) => {
  if (value === null || value === undefined) return '-';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const signed = (value: number | null) => {
  if (value === null || value === undefined) return '-';
  const number = Number(value);
  return `${number > 0 ? '+' : ''}${fmt(number)}`;
};

const badgeText = (line: Line) =>
  getStocktakeLineBadge(line, displayContext.value).text;

const badgeClass = (line: Line) =>
  getStocktakeLineBadge(line, displayContext.value).tone;

const deltaClass = (line: Line) => {
  if (line.deltaG === null) return 'muted';
  return line.deltaG > 0 ? 'positive' : line.deltaG < 0 ? 'negative' : 'muted';
};

const load = async () => {
  loading.value = true;
  error.value = '';
  try {
    if (mode.value === 'preview') {
      const preview: any = await previewStocktake(stocktakeId.value, true);
      stocktakeStatus.value = String(preview.status || 'DRAFT');
      isOpening.value = preview.type === 'OPENING';
      reviewNote.value = '';
      lines.value = preview.lines.map((line: any) => ({
        id: line.id || line.ingredientId,
        ingredientId: line.ingredientId,
        ingredientName: line.ingredientName,
        stockUnitLabel: line.stockUnitLabel,
        expectedQuantityG: line.expectedQuantityG,
        countedQuantityG: line.countedQuantityG,
        deltaG: line.deltaG,
        isCounted: line.isCounted,
        withinTolerance: line.withinTolerance,
        portions: line.portions || [],
      }));
    } else {
      const detail: any = await getStocktake(stocktakeId.value);
      stocktakeStatus.value = String(detail.status || '');
      isOpening.value = detail.type === 'OPENING';
      reviewNote.value = String(detail.reviewNote || '');
      lines.value = (detail.lines || []).map((line: any) => ({
        id: line.id || line.ingredientId,
        ingredientId: line.ingredientId,
        ingredientName: line.ingredientName,
        stockUnitLabel: line.stockUnitLabel,
        expectedQuantityG: line.expectedQuantityG,
        countedQuantityG: line.countedQuantityG,
        deltaG: line.deltaG,
        isCounted: line.isCounted,
        withinTolerance: line.withinTolerance,
        periodRecipeUsageG: line.periodRecipeUsageG ?? null,
        periodActualUsageG: line.periodActualUsageG ?? null,
        previousConsumptionFactor: line.previousConsumptionFactor ?? null,
        observedConsumptionFactor: line.observedConsumptionFactor ?? null,
        suggestedConsumptionFactor: line.suggestedConsumptionFactor ?? null,
        appliedConsumptionFactor: line.appliedConsumptionFactor ?? null,
        factorChangeStatus: line.factorChangeStatus ?? null,
        factorChangeNote: line.factorChangeNote ?? null,
        calibrationCount: line.calibrationCount ?? 0,
        netOrderingEnabled: Boolean(line.netOrderingEnabled),
        portions: line.portions || [],
      }));
    }
  } catch (err: any) {
    error.value = err?.message || '加载失败，请重试';
  } finally {
    loading.value = false;
  }
};

onLoad((options: any) => {
  stocktakeId.value = options?.id || '';
  mode.value = options?.mode === 'preview' ? 'preview' : 'result';
  if (!stocktakeId.value) {
    loading.value = false;
    error.value = '缺少盘点单号';
    return;
  }
  load();
});

const backToRecords = () => {
  uni.redirectTo({ url: '/pages/staff-inventory/stocktake-records' });
};

const portionLabel = (portion: InventoryStocktakePortion, index = 0) => {
  if (portion.procurementSkuName) {
    return portion.locationLabel
      ? `${portion.procurementSkuName} · ${portion.locationLabel}`
      : portion.procurementSkuName;
  }
  return portion.locationLabel || `第 ${index + 1} 处`;
};

/** 不调此项 = 丢弃这一项的实盘（按未盘处理，不改库存）。 */
const excludeLine = async (line: Line) => {
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '不调此项',
      content: `「${line.ingredientName}」这次不调整库存，实盘数会丢弃。继续吗？`,
      confirmText: '不调',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;

  try {
    if (line.portions && line.portions.length > 0) {
      await saveStocktakeLines(stocktakeId.value, {
        portions: line.portions.map((portion) => ({
          id: portion.id,
          countedQuantityG: null,
        })),
      });
    } else {
      await saveStocktakeLines(stocktakeId.value, {
        lines: [{ ingredientId: line.ingredientId, countedQuantityG: null }],
      });
    }
    await load();
  } catch (err: any) {
    uni.showToast({ title: err?.message || '操作失败', icon: 'none' });
  }
};

const onSubmit = async () => {
  if (submitting.value) return;
  submitting.value = true;
  try {
    const result: any = await submitStocktake(stocktakeId.value, note.value.trim() || undefined);
    const hasFactorUpdates =
      Number(result?.pendingFactorConfirmCount || 0) > 0 ||
      Number(result?.autoCalibratedCount || 0) > 0;
    uni.showToast({
      title:
        result.status === 'APPLIED'
          ? isOpening.value
            ? '期初已入账'
            : hasFactorUpdates
              ? '已入账并更新系数'
              : '已自动入账'
          : '已提交复核',
      icon: 'success',
    });
    if (hasFactorUpdates) {
      mode.value = 'result';
      submitting.value = false;
      await load();
      return;
    }
    setTimeout(backToRecords, 600);
  } catch (err: any) {
    uni.showToast({ title: err?.message || '提交失败', icon: 'none' });
    submitting.value = false;
  }
};

const handleConfirmFactor = async (line: Line, action: 'APPLY' | 'DISMISS') => {
  if (confirmingLineId.value) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: action === 'APPLY' ? '采纳新实耗系数' : '忽略本次变动',
      content:
        action === 'APPLY'
          ? `确认将「${line.ingredientName}」实耗系数校准为 ×${fmtFactor(line.suggestedConsumptionFactor)}？`
          : `确认忽略「${line.ingredientName}」本次大幅变动并保持原系数？`,
      confirmText: action === 'APPLY' ? '采纳' : '忽略',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;

  confirmingLineId.value = line.id;
  try {
    await confirmStocktakeLineFactor(stocktakeId.value, line.id, { action });
    uni.showToast({
      title: action === 'APPLY' ? '已采纳新系数' : '已忽略本次变动',
      icon: 'success',
    });
    await load();
  } catch (err: any) {
    uni.showToast({ title: err?.message || '操作失败', icon: 'none' });
  } finally {
    confirmingLineId.value = '';
  }
};

const goRecords = () => {
  backToRecords();
};
</script>

<style scoped>
.page {
  min-height: 100vh;
  padding: 24rpx 24rpx calc(140rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  background: #fbfcf7;
}
.retry {
  display: block;
  margin-top: 12rpx;
  color: #1e3a2f;
  font-size: 24rpx;
}
.state {
  padding: 80rpx 0;
  text-align: center;
  color: #7a8a80;
  font-size: 26rpx;
}
.summary {
  padding: 28rpx;
  border-radius: 24rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.big {
  font-size: 40rpx;
  font-weight: 600;
}
.sub {
  font-size: 24rpx;
  color: #d8e4da;
}
.group {
  margin-top: 24rpx;
}
.group-title {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 0 8rpx 12rpx;
  font-size: 26rpx;
  color: #4b5b51;
}
.count {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: #e8ede7;
  font-size: 24rpx;
}
.row {
  padding: 18rpx 20rpx;
  margin-bottom: 10rpx;
  border-radius: 20rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
}
.row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.name {
  flex: 1;
  font-size: 28rpx;
  color: #1e3a2f;
}
.badge {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}
.badge.ok {
  background: #e4f0e6;
  color: #1e3a2f;
}
.badge.warn {
  background: #f6ead9;
  color: #8a5a1e;
}
.badge.danger {
  background: #fbeae7;
  color: #a33a2a;
}
.badge.muted {
  background: #eef1ec;
  color: #5b6b60;
}
.row-nums {
  display: flex;
  gap: 20rpx;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #4b5b51;
}
.portions {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx 16rpx;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.portion {
  background: #f4f7f1;
  border-radius: 8rpx;
  padding: 2rpx 10rpx;
}
.row-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 6rpx;
}
.exclude {
  font-size: 24rpx;
  color: #8a5a44;
  padding: 6rpx 0 0 12rpx;
}
.positive {
  color: #1f6b3a;
}
.negative {
  color: #a33a2a;
}
.muted {
  color: #7a8a80;
}
.fold-row {
  margin-top: 16rpx;
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: #f4f7f1;
  font-size: 24rpx;
  /* 2026-11-14：原来的 #7a8a80 在这块浅底上对比度只有 3.36（标准 4.5），调深一档 */
  color: #66735c;
}
.note {
  margin-top: 24rpx;
}
.note-input {
  width: 100%;
  min-height: 100rpx;
  padding: 16rpx 20rpx;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
  font-size: 26rpx;
}
.bottom {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1rpx solid #e8ede7;
}
.btn {
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
}
.btn.primary {
  background: #1e3a2f;
  color: #fbfcf7;
}
.factor-section {
  margin-top: 22rpx;
  padding: 20rpx;
  border-radius: 20rpx;
}
.factor-section.warn {
  background: #fff9ee;
  border: 1rpx solid #eccb8d;
}
.factor-section.ok {
  background: #f2f7f1;
  border: 1rpx solid #d4e3d2;
}
.factor-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8rpx;
}
.factor-section-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.factor-section-count {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #7c4a12;
  background: #f8e5c0;
}
.factor-section-count.ok {
  color: #1f6b3a;
  background: #dfeee1;
}
.factor-section-hint {
  display: block;
  margin-bottom: 14rpx;
  font-size: 24rpx;
  color: #6b4b22;
  line-height: 1.5;
}
.factor-card {
  padding: 16rpx 18rpx;
  margin-top: 10rpx;
  border-radius: 16rpx;
  background: #ffffff;
  border: 1rpx solid #f0dcba;
}
.factor-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
}
.factor-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.factor-change-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #7c4a12;
  background: #fdf1dc;
}
.factor-meta-line {
  display: flex;
  gap: 20rpx;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #4b5b51;
}
.factor-note {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #7c4a12;
}
.factor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 14rpx;
  margin-top: 14rpx;
}
.factor-btn {
  margin: 0;
  height: 60rpx;
  line-height: 60rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
}
.factor-btn.dismiss {
  background: #f1f4ee;
  color: #3c4b42;
}
.factor-btn.apply {
  background: #1e3a2f;
  color: #fbfcf7;
}
.factor-wait-admin {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #7c4a12;
}
.factor-ok-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10rpx 0;
  border-top: 1rpx solid #e1ece0;
}
.factor-ok-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.factor-ok-name {
  font-size: 24rpx;
  color: #1e3a2f;
}
.factor-net-tag {
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #1f6b3a;
  background: #dfeee1;
}
.factor-ok-val {
  font-size: 24rpx;
  font-weight: 600;
  color: #1f6b3a;
}
</style>
