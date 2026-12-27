<template>
  <view class="print-page">
    <view class="action-bar" :style="{ paddingTop: statusBarHeight + 'px' }">
      <button class="action-btn back" @tap="goBack">
        <text>← 返回</text>
      </button>
      <view class="action-title">制作单打印预览</view>
      <button class="action-btn ghost" aria-hidden="true">
        <text>← 返回</text>
      </button>
    </view>

    <scroll-view
      scroll-y
      class="print-container"
      enable-flex
      :style="{ paddingTop: navBarHeight + 20 + 'px' }"
    >
      <view class="a4-paper">
        <view class="print-paper-inner">
          <!-- 顶部极简抬头：食谱名（无版本号）+ 单单时显示狗狗名 ｜ 右侧「本锅分装·总净重」与「锅次」框 -->
          <view class="header-section">
            <view class="header-top-row">
              <view class="header-left">
                <view class="recipe-title">{{ printData.recipeName }}</view>
                <view v-if="isSingleOrder && singleOrder" class="single-dog-line">
                  <text class="dog-label">狗狗：</text>
                  <text class="dog-name">{{ singleOrder.dogName }}</text>
                </view>
                <view v-else-if="printData.isTastingPackTask || validStockPortionPlan" class="single-dog-line">
                  <text class="dog-name">试吃装备货</text>
                </view>
              </view>

              <view class="header-boxes">
                <view class="info-box spec-box">
                  <view class="box-caption">{{ topSpecLabel }}</view>
                  <view class="box-value">{{ topSpecValue }}</view>
                </view>
                <view class="info-box pot-box">
                  <view class="box-caption">锅次</view>
                  <view class="box-value">第{{ printData.currentPotNumber }}/{{ printData.totalPots }}锅</view>
                </view>
              </view>
            </view>

            <!-- 低温慢煮醒目双线框（单行，无说明小字） -->
            <view v-if="sousVideCount > 0" class="sous-vide-banner">
              <text class="sous-vide-title">
                {{ isSingleOrder ? '★ 本单需要【低温慢煮】' : `★ 本锅含 ${sousVideCount} 笔【低温慢煮】订单（见下方标注）` }}
              </text>
              <text class="sous-vide-badge">顾客指定</text>
            </view>

            <!-- 单单：只印人工备注（管理员备注 + 顾客备注），不重复规格 -->
            <view v-if="isSingleOrder && singleOrder && (adminRemarkOf(singleOrder) || singleOrder.customerNote)" class="remarks-area">
              <view v-if="adminRemarkOf(singleOrder)" class="order-remark">
                <text class="remark-label">管理员备注：</text>
                <text class="remark-text">{{ adminRemarkOf(singleOrder) }}</text>
              </view>
              <view v-if="singleOrder.customerNote" class="order-remark customer-note-box">
                <text class="remark-label">顾客备注：</text>
                <text class="remark-text customer-note-text">{{ singleOrder.customerNote }}</text>
              </view>
            </view>

            <!-- 多单合锅：按狗狗逐行显示分装规格 + 低温慢煮标 + 备注 -->
            <view v-if="!isSingleOrder && printData.orderItems.length > 1" class="multi-order-list">
              <view
                v-for="(order, index) in printData.orderItems"
                :key="index"
                class="multi-order-card"
              >
                <view class="multi-order-row">
                  <view class="multi-order-left">
                    <text class="dog-label">狗狗：</text>
                    <text class="dog-name">{{ order.dogName }}</text>
                    <text v-if="order.requiresSousVide" class="inline-sous-vide">★ 低温慢煮</text>
                  </view>
                  <text class="multi-order-pack">{{ formatPackagePlan(order) }}（{{ formatThousands(getOrderTotalNetWeight(order)) }}g）</text>
                </view>
                <view v-if="adminRemarkOf(order)" class="order-remark">
                  <text class="remark-label">管理员备注：</text>
                  <text class="remark-text">{{ adminRemarkOf(order) }}</text>
                </view>
                <view v-if="order.customerNote" class="order-remark customer-note-box">
                  <text class="remark-label">顾客备注：</text>
                  <text class="remark-text customer-note-text">{{ order.customerNote }}</text>
                </view>
              </view>
            </view>
          </view>

          <!-- 全页统一三列原料表（投用量严格对齐在同一竖列） -->
          <view class="ingredients-section">
            <view class="compact-print-table">
              <view class="compact-table-row compact-table-header">
                <view class="table-cell col-name">原料（名称 / 品牌 / 浓度 / 形态）</view>
                <view class="table-cell col-amount">投用量</view>
                <view class="table-cell col-method">处理 / 备料参考</view>
              </view>
              <template v-for="(group, gIdx) in groupedIngredientRows" :key="group.key">
                <view class="group-row" :class="{ 'not-first': gIdx > 0 }">
                  {{ group.title }}（{{ group.rows.length }} 项）
                </view>
                <view
                  v-for="(row, rIdx) in group.rows"
                  :key="`${group.key}-${rIdx}`"
                  class="compact-table-row"
                >
                  <view class="table-cell col-name">
                    <view class="name-line-main">
                      <text class="source-name">{{ row.displayName }}</text>
                      <text v-if="row.noteSuffix" class="source-note"> ({{ row.noteSuffix }})</text>
                      <text v-if="row.brand" class="source-brand"> {{ row.brand }}</text>
                      <text v-if="row.formLabel" class="form-pill">{{ row.formLabel }}</text>
                    </view>
                    <view v-if="row.unitConcentration || row.autoSwitchedFromName" class="name-line-sub">
                      <text v-if="row.unitConcentration" class="source-conc">浓度 {{ row.unitConcentration }}</text>
                      <text v-if="row.unitConcentration && row.autoSwitchedFromName" class="source-conc"> · </text>
                      <text v-if="row.autoSwitchedFromName" class="source-switched">原：{{ row.autoSwitchedFromName }}→已切</text>
                    </view>
                  </view>
                  <view class="table-cell col-amount">
                    <text v-if="row.originalAmountHint" class="orig-hint">({{ row.originalAmountHint }}) </text>
                    <text class="amount-val">{{ row.displayAmount }}</text>
                  </view>
                  <view class="table-cell col-method">
                    <text class="method-text">{{ row.methodText }}</text>
                  </view>
                </view>
              </template>
            </view>
          </view>

          <!-- 极简页脚 -->
          <view class="paper-footer">
            <text>食材总重（含生产损耗）：{{ formatThousands(totalFoodWeightG) }}g</text>
            <text>A4 黑白打印</text>
          </view>
        </view>
      </view>
      <view class="paper-hint">A4 · 纯黑白大字版 · 多页自动编号</view>
    </scroll-view>

    <view class="bottom-action-bar">
      <button class="bottom-print-btn" @tap="handlePrint">
        <text>生成PDF打印</text>
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { getBaseUrl } from '../../utils/config';
import { calculateSupplementAmountForProduction } from '../../utils/supplement-nutrients';
import { getPackagePlanTotal } from '../../utils/order-package-plan';
import { groupProductionSheetRows } from '../../utils/production-sheet-format';

interface PrintOrderItem {
  orderNo?: string;
  packageSpecG: number;
  packageCount: number;
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  dogName: string;
  recipientName?: string;
  recipientCity?: string;
  adminRemark?: string;
  customerNote?: string | null;
  requiresSousVide?: boolean;
}

interface PrintData {
  recipeName: string;
  recipeVersion: string;
  currentPotNumber: number;
  totalPots: number;
  status: string;
  totalProductionG: number;
  createdAt: string;
  completedAt?: string;
  orderItems: PrintOrderItem[];
  isTastingPackTask?: boolean;
  stockPortionPlan?: { packageSpecG: number; packageCount: number } | null;
  recipeSnapshot: any;
  createdBy?: string;
}

const printData = ref<PrintData>({
  recipeName: '',
  recipeVersion: '',
  currentPotNumber: 0,
  totalPots: 0,
  status: '',
  totalProductionG: 0,
  createdAt: '',
  orderItems: [],
  recipeSnapshot: null,
  createdBy: '厨房管理员',
});

const statusBarHeight = ref(0);
const navBarHeight = ref(44);

const isSingleOrder = computed(() => (printData.value.orderItems || []).length === 1);
const singleOrder = computed(() => (isSingleOrder.value ? printData.value.orderItems[0] : null));
const validStockPortionPlan = computed(() => {
  const plan = printData.value.stockPortionPlan;
  if (
    (printData.value.orderItems || []).length === 0 &&
    plan &&
    Number(plan.packageSpecG) > 0 &&
    Number(plan.packageCount) > 0
  ) {
    return plan;
  }
  return null;
});
const sousVideCount = computed(
  () => (printData.value.orderItems || []).filter((o) => Boolean(o.requiresSousVide)).length,
);

const totalPotNetWeight = computed(() => {
  const fromOrders = (printData.value.orderItems || []).reduce(
    (sum, o) => sum + getOrderTotalNetWeight(o),
    0,
  );
  if (fromOrders > 0) return Math.round(fromOrders);
  if (validStockPortionPlan.value) {
    return Math.round(
      Number(validStockPortionPlan.value.packageSpecG) *
        Number(validStockPortionPlan.value.packageCount),
    );
  }
  return Math.round(Number(printData.value.totalProductionG || 0));
});

const topSpecLabel = computed(() =>
  isSingleOrder.value || validStockPortionPlan.value
    ? `本锅分装 · 总净重 ${formatThousands(totalPotNetWeight.value)}g`
    : '本锅总净重',
);

const topSpecValue = computed(() =>
  isSingleOrder.value && singleOrder.value
    ? formatPackagePlan(singleOrder.value)
    : validStockPortionPlan.value
      ? `${validStockPortionPlan.value.packageSpecG}g×${validStockPortionPlan.value.packageCount}袋`
      : `${formatThousands(totalPotNetWeight.value)}g`,
);

const parsedIngredients = computed(() => {
  if (!printData.value.recipeSnapshot?.items) return [];

  const recipeSnapshot = printData.value.recipeSnapshot;
  const totalProductionG = Number(printData.value.totalProductionG || 0);
  const productionLossRate = Number(recipeSnapshot.production_loss_rate || 1.1);
  const theoreticalWeight = totalProductionG * productionLossRate;

  const plannedUsage = (printData.value as any)?.plannedIngredientsUsage as
    | Array<{
        ingredientId: string;
        requiredAmount: number;
        unit?: string;
        rawPrepHint?: string;
      }>
    | undefined;
  const plannedById = new Map(
    (plannedUsage || []).map((entry) => [entry.ingredientId, entry]),
  );

  const ingredients = recipeSnapshot.items.map((item: any) => {
    let amount = 0;
    let unit = 'g';
    const planned = plannedById.get(item.ingredient_id || item.ingredientId);

    const typeMap: Record<string, { label: string; class: string }> = {
      FOOD: { label: '食材', class: 'type-food' },
      SUPPLEMENT: { label: '补剂', class: 'type-supplement' },
      PACKAGING: { label: '包装', class: 'type-packaging' },
    };
    const typeInfo = item.ingredient_type ? typeMap[item.ingredient_type] : null;

    const preparationMethods =
      getFirstString(item.preparation_method, item.preparationMethod) ||
      (Array.isArray(item.preparation_methods) && item.preparation_methods.length > 0
        ? item.preparation_methods.join('、')
        : '');

    if (planned && Number.isFinite(planned.requiredAmount)) {
      amount = planned.requiredAmount;
      unit = planned.unit || 'g';
    } else if (item.ingredient_type === 'SUPPLEMENT') {
      const supplementAmount = calculateSupplementAmountForProduction(item, theoreticalWeight);
      amount = supplementAmount.amount;
      unit = supplementAmount.unit;
    } else {
      amount = theoreticalWeight * (Number(item.ratio || 0) / 100);
      unit = 'g';
    }

    const standardIngredientName = getFirstString(
      item.standardIngredientName,
      item.standard_ingredient_name,
      item.name,
    );
    const procurementSkuName = getFirstString(
      item.procurementSkuName,
      item.procurement_sku_name,
      item.properties?.procurement_sku_name,
    );

    return {
      name: procurementSkuName || standardIngredientName || item.name || '',
      standardIngredientName,
      procurementSkuName,
      procurementSkuBrand: getFirstString(
        item.procurementSkuBrand,
        item.procurement_sku_brand,
        item.brand,
        item.properties?.procurement_sku_brand,
      ),
      procurementSkuPurchaseChannel: getFirstString(
        item.procurementSkuPurchaseChannel,
        item.procurement_sku_purchase_channel,
        item.purchaseChannel,
        item.properties?.procurement_sku_purchase_channel,
      ),
      procurementSkuProductModel: getFirstString(
        item.procurementSkuProductModel,
        item.procurement_sku_product_model,
        item.productModel,
        item.properties?.procurement_sku_product_model,
      ),
      cfctClass: getFirstString(
        item.cfctClass,
        item.cfct_class,
        item.properties?.cfct_class,
      ),
      physicalForm: getFirstString(
        item.physicalForm,
        item.physical_form,
      ),
      sampleState: getFirstString(
        item.sampleState,
        item.sample_state,
        item.nutrition_profile_snapshot?.meta?.sampleState,
      ),
      unitConcentration: getFirstString(
        item.unitConcentration,
        item.unit_concentration,
      ),
      autoSwitchedFromName: getFirstString(
        item.autoSwitchedFromName,
        item.auto_switched_from?.name,
      ),
      amount: formatDecimal(amount),
      unit,
      typeLabel: typeInfo?.label || '',
      typeClass: typeInfo?.class || '',
      method: preparationMethods,
      rawPrepHint: planned?.rawPrepHint || '',
      isTotalWeight: false,
    };
  });

  const totalFoodWeight = ingredients
    .filter((ing) => ing.typeLabel === '食材')
    .reduce((sum, ing) => sum + Number.parseFloat(ing.amount || '0'), 0);

  const lastFoodIndex = ingredients
    .map((ing, index) => (ing.typeLabel === '食材' ? index : -1))
    .filter((index) => index !== -1)
    .pop();

  if (lastFoodIndex !== undefined) {
    ingredients.splice(lastFoodIndex + 1, 0, {
      name: '食材类原料总重（含生产损耗）',
      standardIngredientName: '',
      procurementSkuName: '',
      procurementSkuBrand: '',
      procurementSkuPurchaseChannel: '',
      procurementSkuProductModel: '',
      cfctClass: '',
      physicalForm: '',
      sampleState: '',
      unitConcentration: '',
      autoSwitchedFromName: '',
      amount: formatDecimal(totalFoodWeight),
      unit: 'g',
      typeLabel: '',
      typeClass: '',
      method: '',
      rawPrepHint: '',
      isTotalWeight: true,
    });
  }

  return ingredients;
});

const groupedIngredientRows = computed(() =>
  groupProductionSheetRows(parsedIngredients.value),
);

const totalFoodWeightG = computed(() => {
  const totalRow = parsedIngredients.value.find((item) => item.isTotalWeight);
  if (totalRow) {
    const val = Number.parseFloat(totalRow.amount || '0');
    if (Number.isFinite(val) && val > 0) return Math.round(val);
  }
  return Math.round(
    parsedIngredients.value
      .filter((item) => !item.isTotalWeight && item.typeLabel === '食材')
      .reduce((sum, item) => sum + Number.parseFloat(item.amount || '0'), 0),
  );
});

const SYSTEM_AUDIT_TAGS = ['[客服改价]', '[代客下单]'];

function adminRemarkOf(order: { adminRemark?: string | null }): string {
  const text = String(order.adminRemark || '');
  if (!text) return '';

  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !SYSTEM_AUDIT_TAGS.some((tag) => line.startsWith(tag)))
    .join('\n');
}

function getFirstString(...values: unknown[]): string {
  const value = values.find((item) => typeof item === 'string' && item.trim());
  return typeof value === 'string' ? value.trim() : '';
}

function formatDecimal(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return value.toFixed(decimals);
}

function formatThousands(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

function formatPackagePlan(item: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  packageSpecG?: number;
  packageCount?: number;
}): string {
  const packagePlanRows = normalizePackagePlanRows(item.packagePlan);
  if (packagePlanRows.length > 0) {
    return packagePlanRows
      .map((row) => `${row.packageSpecG}g×${row.packageCount}袋`)
      .join('，');
  }
  return `${item.packageSpecG || 0}g×${item.packageCount || 0}袋`;
}

function normalizePackagePlanRows(
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>,
): Array<{ packageSpecG: number; packageCount: number }> {
  return (packagePlan || [])
    .map((row) => {
      const packageSpecG = Math.floor(Number(row?.packageSpecG));
      const packageCount = Math.floor(Number(row?.packageCount));
      if (
        !Number.isFinite(packageSpecG) ||
        !Number.isFinite(packageCount) ||
        packageSpecG <= 0 ||
        packageCount <= 0
      ) {
        return null;
      }
      return { packageSpecG, packageCount };
    })
    .filter(
      (row): row is { packageSpecG: number; packageCount: number } => row !== null,
    );
}

function getOrderTotalNetWeight(item: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  packageSpecG?: number;
  packageCount?: number;
}): number {
  const packagePlanRows = normalizePackagePlanRows(item.packagePlan);
  if (packagePlanRows.length > 0) {
    return getPackagePlanTotal(packagePlanRows).totalGrams;
  }
  return Number(item.packageSpecG || 0) * Number(item.packageCount || 0);
}

onLoad((options: any) => {
  const systemInfo = uni.getSystemInfoSync();
  statusBarHeight.value = systemInfo.statusBarHeight || 0;
  navBarHeight.value = statusBarHeight.value + 44;

  if (options.taskData) {
    try {
      printData.value = JSON.parse(decodeURIComponent(options.taskData));
    } catch (error) {
      console.error('解析打印数据失败:', error);
      uni.showToast({ title: '数据解析失败', icon: 'none' });
    }
  } else {
    uni.showToast({ title: '缺少打印数据', icon: 'none' });
  }
});

const goBack = () => {
  uni.navigateBack();
};

const handlePrint = async () => {
  uni.showLoading({ title: '生成PDF中...' });

  try {
    const token = uni.getStorageSync('token');
    const baseUrl = getBaseUrl();

    const requestData = {
      recipeName: printData.value.recipeName,
      recipeVersion: String(printData.value.recipeVersion),
      currentPotNumber: printData.value.currentPotNumber,
      totalPots: printData.value.totalPots,
      status: printData.value.status,
      totalProductionG: printData.value.totalProductionG,
      createdAt: printData.value.createdAt,
      completedAt: printData.value.completedAt,
      orderItems: printData.value.orderItems || [],
      isTastingPackTask: Boolean(printData.value.isTastingPackTask),
      stockPortionPlan: printData.value.stockPortionPlan ?? null,
      parsedIngredients: parsedIngredients.value,
      createdBy: printData.value.createdBy || '厨房管理员',
    };

    const res = await uni.request({
      url: `${baseUrl}/staff/production/print-task`,
      method: 'POST',
      header: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      data: requestData,
    });

    uni.hideLoading();

    const isSuccess =
      (res.statusCode === 200 || res.statusCode === 201) && res.data.code == 0;
    if (isSuccess) {
      const pdfUrl = res.data.data.pdfUrl;
      uni.showLoading({ title: '下载中...' });
      const downloadRes = await uni.downloadFile({ url: pdfUrl });
      uni.hideLoading();

      if (downloadRes.statusCode === 200) {
        uni.openDocument({
          filePath: downloadRes.tempFilePath,
          fileType: 'pdf',
          showMenu: true,
          fail: (err) => {
            console.error('Failed to open PDF:', err);
            uni.showToast({ title: '打开PDF失败', icon: 'none' });
          },
        });
      } else {
        throw new Error('下载PDF失败');
      }
    } else {
      throw new Error(res.data?.message || '生成PDF失败');
    }
  } catch (error: any) {
    uni.hideLoading();
    console.error('[PrintTask] Print failed:', error);
    uni.showToast({ title: error.message || '生成PDF失败', icon: 'none' });
  }
};
</script>

<style scoped lang="scss">
.print-page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background-color: #f0f3e9;
  overflow: hidden;
}

.action-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  padding-left: 24rpx;
  padding-right: 24rpx;
  padding-bottom: 20rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.1);
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 100;
  flex-shrink: 0;
}

.action-btn {
  padding: 12rpx 20rpx;
  border-radius: 8rpx;
  font-size: 24rpx;
  border: none;
  line-height: 1.4;

  &.back {
    background-color: rgba(251, 252, 247, 0.22);
    color: #f3eddd;
  }

  &.ghost {
    visibility: hidden;
    background: transparent;
  }
}

.action-title {
  font-size: 30rpx;
  font-weight: bold;
  color: #f3eddd;
  flex: 1;
  text-align: center;
}

.print-container {
  flex: 1;
  padding: 0 20rpx;
  padding-bottom: calc(180rpx + env(safe-area-inset-bottom));
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
}

.a4-paper {
  width: 710rpx;
  min-height: 1004rpx;
  margin: 0 auto 12rpx;
  background-color: #ffffff;
  box-shadow: 0 6rpx 24rpx rgba(0, 0, 0, 0.1);
  box-sizing: border-box;
}

.print-paper-inner {
  min-height: 1004rpx;
  padding: 28rpx 30rpx 24rpx;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

.paper-hint {
  padding: 10rpx 0 4rpx;
  text-align: center;
  font-size: 20rpx;
  color: #8a8a80;
}

.header-section {
  padding-bottom: 16rpx;
  border-bottom: 3rpx solid #000000;
  margin-bottom: 16rpx;
}

.header-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.header-left {
  flex: 1;
  min-width: 0;
}

.recipe-title {
  font-size: 34rpx;
  font-weight: 800;
  color: #000000;
  line-height: 1.2;
}

.single-dog-line {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #000000;
}

.dog-label {
  color: #444444;
}

.dog-name {
  font-weight: 800;
  color: #000000;
}

.header-boxes {
  display: flex;
  align-items: stretch;
  gap: 8rpx;
  flex-shrink: 0;
}

.info-box {
  padding: 8rpx 12rpx;
  text-align: center;
  border: 2rpx solid #000000;
  background-color: #ffffff;
}

.pot-box {
  border-width: 3rpx;
  min-width: 106rpx;
}

.spec-box {
  min-width: 184rpx;
}

.box-caption {
  font-size: 15rpx;
  color: #444444;
  line-height: 1.1;
}

.box-value {
  margin-top: 6rpx;
  font-size: 23rpx;
  font-weight: 800;
  color: #000000;
  line-height: 1.15;
}

.sous-vide-banner {
  margin-top: 14rpx;
  padding: 10rpx 14rpx;
  border: 3rpx solid #000000;
  outline: 1rpx solid #000000;
  outline-offset: -5rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
}

.sous-vide-title {
  font-size: 23rpx;
  font-weight: 800;
  color: #000000;
}

.sous-vide-badge {
  font-size: 16rpx;
  font-weight: 700;
  border: 1.5rpx solid #000000;
  padding: 2rpx 8rpx;
  color: #000000;
  flex-shrink: 0;
}

.remarks-area {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.multi-order-list {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.multi-order-card {
  border: 1.5rpx solid #888888;
  padding: 8rpx 12rpx;
}

.multi-order-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8rpx;
  font-size: 20rpx;
}

.multi-order-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8rpx;
}

.inline-sous-vide {
  border: 2rpx solid #000000;
  padding: 1rpx 8rpx;
  font-size: 17rpx;
  font-weight: 800;
  color: #000000;
}

.multi-order-pack {
  font-weight: 800;
  color: #000000;
}

.order-remark {
  display: flex;
  gap: 4rpx;
  font-size: 19rpx;
  line-height: 1.3;
  margin-top: 4rpx;
}

.customer-note-box {
  padding: 6rpx 10rpx;
  border: 2rpx solid #000000;
}

.remark-label {
  font-weight: 800;
  color: #000000;
  flex-shrink: 0;
}

.remark-text {
  flex: 1;
  min-width: 0;
  color: #000000;
  white-space: normal;
  word-break: break-word;
}

.customer-note-text {
  display: block;
  white-space: normal;
  word-break: break-word;
}

.ingredients-section {
  flex: 1;
}

.compact-print-table {
  font-size: 20rpx;
}

.compact-table-row {
  display: flex;
  align-items: center;
  min-height: 46rpx;
  border-bottom: 1rpx solid #cccccc;
}

.compact-table-header {
  min-height: 38rpx;
  font-size: 18rpx;
  font-weight: 800;
  color: #000000;
  border-bottom: 3rpx solid #000000;
}

.group-row {
  padding: 10rpx 4rpx 6rpx;
  font-size: 21rpx;
  font-weight: 800;
  color: #000000;
  border-bottom: 2rpx solid #000000;

  &.not-first {
    margin-top: 10rpx;
  }
}

.table-cell {
  min-width: 0;
  padding: 8rpx 4rpx;
  box-sizing: border-box;
  line-height: 1.25;

  &.col-name {
    flex: 0 0 46%;
  }

  &.col-amount {
    flex: 0 0 24%;
    text-align: right;
    white-space: nowrap;
  }

  &.col-method {
    flex: 1 1 30%;
    padding-left: 12rpx;
  }
}

.source-name {
  font-size: 21rpx;
  font-weight: 800;
  color: #000000;
}

.source-note {
  font-size: 17rpx;
  color: #444444;
}

.source-brand {
  font-size: 18rpx;
  color: #333333;
}

.form-pill {
  display: inline-block;
  margin-left: 6rpx;
  padding: 0 6rpx;
  border: 1.5rpx solid #000000;
  border-radius: 3rpx;
  font-size: 16rpx;
  font-weight: 700;
  color: #000000;
}

.name-line-sub {
  margin-top: 2rpx;
  line-height: 1.25;
}

.source-conc,
.source-switched {
  font-size: 16rpx;
  color: #444444;
}

.orig-hint {
  font-size: 15rpx;
  color: #666666;
}

.amount-val {
  font-size: 23rpx;
  font-weight: 800;
  color: #000000;
}

.method-text {
  display: block;
  font-size: 18rpx;
  color: #111111;
  white-space: normal;
  word-break: break-word;
}

.paper-footer {
  margin-top: 16rpx;
  padding-top: 10rpx;
  border-top: 2rpx solid #000000;
  display: flex;
  justify-content: space-between;
  font-size: 17rpx;
  color: #444444;
}

.bottom-action-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  box-shadow: 0 -2rpx 8rpx rgba(30, 46, 36, 0.1);
  z-index: 100;
}

.bottom-print-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  border: none;
  border-radius: 8rpx;
  font-size: 32rpx;
  font-weight: bold;
  text-align: center;

  &:active {
    background-color: #1e3a2f;
  }
}
</style>
