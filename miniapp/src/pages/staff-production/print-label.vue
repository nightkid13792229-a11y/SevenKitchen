<template>
  <view
    class="print-label-page"
    :style="{ '--status-bar-height': statusBarHeight + 'px' }"
  >
    <!-- 状态栏占位 -->
    <view class="status-bar" :style="{ height: statusBarHeight + 'px' }"></view>

    <!-- 顶部导航 -->
    <view class="nav-bar" :style="{ top: statusBarHeight + 'px' }">
      <view class="back-btn" @tap="goBack">返回</view>
      <text class="title">打印产品标签</text>
      <view class="placeholder"></view>
    </view>

    <!-- 打印设置 -->
    <view class="print-settings">
      <view class="section-title">
        <text>打印设置</text>
        <text class="printer-zone-tag">生产区专用 · 全店共享</text>
      </view>

      <view class="setting-row printer-status-row">
        <text class="label">打印机：</text>
        <view class="printer-status-main">
          <view class="printer-name-line">
            <text
              class="printer-dot"
              :class="{
                connected: isPrinterConnected,
                connecting: isAutoConnecting,
              }"
            ></text>
            <text class="value">{{ printerDisplayText }}</text>
          </view>
          <text v-if="boundPrinter" class="printer-sub-id">
            {{ isPrinterConnected ? '已连接' : isAutoConnecting ? '正在自动连接…' : '未连接' }} · {{ boundPrinter.bluetoothName }}
          </text>
          <text v-else class="printer-sub-id">
            尚未绑定 70×100mm 专用打印机，请先搜索绑定
          </text>
        </view>
        <view class="printer-actions">
          <button
            v-if="boundPrinter && !isPrinterConnected"
            class="mini-action-btn"
            @tap="reconnectBoundPrinter"
          >
            重连
          </button>
          <button
            v-if="boundPrinter"
            class="mini-action-btn"
            @tap="openRenameModal"
          >
            改名
          </button>
          <button class="search-btn" @tap="connectPrinter">
            {{ boundPrinter ? '切换' : '绑定' }}
          </button>
        </view>
      </view>
      <view class="setting-row label-paper-row">
        <text class="label">标签纸：</text>
        <text class="value">70mm × 100mm</text>
      </view>

      <!-- 打印机列表（直接在打印机字段下方显示） -->
      <view v-if="showPrinterList" class="printer-list-inline">
        <view class="printer-list-header">
          <text class="printer-list-title">选择要绑定到「生产区 70×100mm」的打印机</text>
          <text class="close-btn" @tap="closePrinterList">×</text>
        </view>
        <scroll-view scroll-y class="printer-list" :style="{ maxHeight: '300px' }">
          <view
            v-for="(printer, index) in availablePrinters"
            :key="printer.name || index"
            class="printer-item"
            @tap="selectPrinter(printer)"
          >
            <view class="printer-info">
              <view class="printer-name-wrap">
                <text class="printer-name">{{ printer.displayName || printer.name || '未命名设备' }}</text>
                <text
                  v-if="printer.badgeText"
                  class="printer-slot-badge"
                  :class="{ 'printer-slot-badge--warn': printer.isOtherSlot }"
                >
                  {{ printer.badgeText }}
                </text>
              </view>
              <text class="printer-device-id">蓝牙编号: {{ printer.name || '未知' }}</text>
            </view>
            <view class="printer-item-actions">
              <button
                class="printer-item-rename-btn"
                @tap.stop="openRenameForPrinter(printer)"
              >
                {{ printer.hasCustomAlias ? '改名' : '命名' }}
              </button>
              <text class="select-icon">
                {{ printer.isCurrentSlot && isPrinterConnected ? '已连' : '→' }}
              </text>
            </view>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- 标签项列表 -->
    <view class="orders-list">
      <view class="section-title">
        标签项（{{ orders.length }}个）
        <text v-if="isBatchMode" class="batch-badge">批量模式：包含{{ batchCount }}个批次</text>
      </view>

      <!-- 批次分组显示 -->
      <view v-if="isBatchMode" class="batch-groups">
        <view v-for="(batch, batchIndex) in batchGroups" :key="batch.batchId" class="batch-group">
          <view class="batch-header">
            <text class="batch-title">{{ batch.batchCode || `批次${batchIndex + 1}` }}</text>
            <text v-if="batch.isCurrentBatch" class="current-badge">当前批次</text>
          </view>

          <view v-for="(order, orderIndex) in batch.orderItems" :key="order.labelItemId" class="order-card">
            <view class="order-header">
              <text class="order-index">{{ getLabelItemTitle(order) }}</text>
              <view class="header-buttons">
                <button class="preview-btn" @tap="previewLabel(order)">预览</button>
                <button class="print-btn" @tap="printSingleOrder(order)">打印</button>
              </view>
            </view>

            <view class="order-content">
              <view class="order-info">
                <view class="info-row">
                  <text class="label">狗狗：</text>
                  <text class="value">{{ order.dogName }}</text>
                </view>
                <view class="info-row">
                  <text class="label">食谱：</text>
                  <text class="value">{{ order.recipeName }}</text>
                </view>

                <view v-if="hasPackagePlan(order)" class="info-row">
                  <text class="label">标签规格：</text>
                  <text class="value">{{ order.packageLabelTitle }}</text>
                </view>
                <view v-if="order.isSplitPackageLabel" class="info-row">
                  <text class="label">标签项：</text>
                  <text class="value">{{ order.packageLabelIndex + 1 }}/{{ order.packageLabelCount }}</text>
                </view>

                <!-- 可编辑：重量规格 -->
                <view v-if="!hasPackagePlan(order)" class="info-row editable-row">
                  <text class="label">规格：</text>
                  <input
                    v-model.number="order.packageSpecG"
                    type="number"
                    class="edit-input"
                    @blur="onFieldChange(order)"
                  />
                  <text class="unit">g/袋 ×</text>
                  <input
                    v-model.number="order.packageCount"
                    type="number"
                    class="edit-input"
                    @blur="onFieldChange(order)"
                  />
                  <text class="unit">袋</text>
                </view>

                <!-- 可编辑：制作日期 -->
                <view class="info-row date-row">
                  <text class="label">制作日期：</text>
                  <picker
                    mode="date"
                    :value="order.productionDate"
                    @change="onDateChange($event, order)"
                    class="date-picker"
                  >
                    <view class="picker-value">
                      {{ order.productionDate || '选择日期' }}
                    </view>
                  </picker>
                </view>
              </view>
            </view>

            <view class="print-count-config">
              <text class="label">打印份数：</text>
              <view class="counter">
                <button class="counter-btn" @tap="decreaseCount(getGlobalIndex(batchIndex, orderIndex))">-</button>
                <input v-model="order.printCount" type="number" class="counter-input" />
                <button class="counter-btn" @tap="increaseCount(getGlobalIndex(batchIndex, orderIndex))">+</button>
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- 原有的单批次显示（非批量模式） -->
      <view v-else>
        <view v-for="(order, index) in orders" :key="order.labelItemId" class="order-card">
          <view class="order-header">
            <text class="order-index">{{ getLabelItemTitle(order) }}</text>
            <view class="header-buttons">
              <button class="preview-btn" @tap="previewLabel(order)">预览</button>
              <button class="print-btn" @tap="printSingleOrder(order)">打印</button>
            </view>
          </view>

          <view class="order-content">
            <view class="order-info">
              <view v-if="order.isTastingPackLabel" class="info-row">
                <text class="label">类型：</text>
                <text class="value">试吃装 · 100g（免狗名 · 无二维码）</text>
              </view>
              <view v-else class="info-row">
                <text class="label">狗狗：</text>
                <text class="value">{{ order.dogName }}</text>
              </view>
              <view class="info-row">
                <text class="label">食谱：</text>
                <text class="value">{{ order.recipeName }}</text>
              </view>
              <view v-if="order.isTastingPackLabel" class="info-row">
                <text class="label">保质期：</text>
                <text class="value">-18℃ 冷冻保存 {{ order.tastingShelfLifeMonths || 6 }} 个月</text>
              </view>

              <view v-if="hasPackagePlan(order)" class="info-row">
                <text class="label">标签规格：</text>
                <text class="value">{{ order.packageLabelTitle }}</text>
              </view>
              <view v-if="order.isSplitPackageLabel" class="info-row">
                <text class="label">标签项：</text>
                <text class="value">{{ order.packageLabelIndex + 1 }}/{{ order.packageLabelCount }}</text>
              </view>

              <!-- 可编辑：重量规格 -->
              <view v-if="!hasPackagePlan(order)" class="info-row editable-row">
                <text class="label">规格：</text>
                <input
                  v-model.number="order.packageSpecG"
                  type="number"
                  class="edit-input"
                  @blur="onFieldChange(order)"
                />
                <text class="unit">g/袋 ×</text>
                <input
                  v-model.number="order.packageCount"
                  type="number"
                  class="edit-input"
                  @blur="onFieldChange(order)"
                />
                <text class="unit">袋</text>
              </view>

              <!-- 可编辑：制作日期 -->
              <view class="info-row date-row">
                <text class="label">制作日期：</text>
                <picker
                  mode="date"
                  :value="order.productionDate"
                  @change="onDateChange($event, order)"
                  class="date-picker"
                >
                  <view class="picker-value">
                    {{ order.productionDate || '选择日期' }}
                  </view>
                </picker>
              </view>
            </view>
          </view>

          <view class="print-count-config">
            <text class="label">打印份数：</text>
            <view class="counter">
              <button class="counter-btn" @tap="decreaseCount(index)">-</button>
              <input v-model="order.printCount" type="number" class="counter-input" />
              <button class="counter-btn" @tap="increaseCount(index)">+</button>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- 隐藏的Canvas用于绘制 -->
    <canvas
      canvas-id="labelCanvas"
      :style="{ width: CANVAS_WIDTH + 'px', height: CANVAS_HEIGHT + 'px', position: 'fixed', left: '-9999px' }"
    ></canvas>

    <!-- 预览弹窗 -->
    <uni-popup ref="previewPopup" type="center" class="preview-popup-wrapper">
      <view class="preview-popup">
        <image v-if="previewImage" :src="previewImage" mode="widthFix" class="preview-image" />
      </view>
    </uni-popup>

    <!-- 打印机自定义命名弹窗（全店同步，支持列表内任意机器逐台命名/改名） -->
    <view v-if="showRenameModal" class="rename-modal-mask" @tap="closeRenameModal">
      <view class="rename-modal-card" @tap.stop>
        <view class="rename-modal-title">{{ renameModalTitle }}</view>
        <text class="rename-modal-sub">
          蓝牙编号：{{ renameTargetBluetoothName || boundPrinter?.bluetoothName || printerName || '—' }}（修改后全店手机自动同步）
        </text>
        <input
          v-model="renameDraft"
          class="rename-modal-input"
          type="text"
          maxlength="30"
          placeholder="如：生产区-鲜食大标签 / 分装区-小标签"
        />
        <view class="rename-modal-actions">
          <button
            v-if="isRenamingCurrentBoundPrinter"
            class="rename-unbind-btn"
            :disabled="savingAlias"
            @tap="handleUnbindPrinter"
          >
            解除绑定
          </button>
          <view class="rename-right-btns">
            <button class="rename-cancel-btn" :disabled="savingAlias" @tap="closeRenameModal">
              取消
            </button>
            <button class="rename-save-btn" :disabled="savingAlias" @tap="savePrinterAlias">
              {{ savingAlias ? '保存中…' : '保存' }}
            </button>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, getCurrentInstance } from 'vue';
import { onLoad, onReady, onUnload } from '@dcloudio/uni-app';
import jcPrinter from './utils/jcing-printer';
import {
  buildCrossSlotRebindWarning,
  buildSlotConnectGuideText,
  clearStoreLabelPrinterSlot,
  decorateScannedPrinters,
  fetchStoreLabelPrinters,
  formatPrinterDisplayName,
  getCachedStoreLabelPrinters,
  isSameBluetoothName,
  LABEL_PRINTER_SLOT_META,
  saveStoreLabelPrinterAlias,
  saveStoreLabelPrinterSlot,
  type LabelPrintersConfig,
  type ScannedPrinterDisplayItem,
} from '../../utils/store-label-printers';
import {
  applyIngredientLabelInfo,
  drawProductionLabel,
  drawProductionLabelWithJCSDK,
  formatIngredients,
  getShelfLifeText,
  type LabelData
} from './utils/label-renderer';
import {
  loadHealthTagMapping,
  getLifeStageLabel,
  getHealthTagLabel
} from '../../utils/label-mapping';
import { getRecipeBatchesWithOrders, getIngredientLabelInfo } from './api/production';
import { generateLabelImage, type LabelData as ApiLabelData } from './api/label';
import {
  expandOrderPrintLabels,
  formatPackagePlan,
  getPackagePlanTotalWeight,
  normalizePackagePlanRows,
  type LabelPrintFields,
  type PackagePlanRow
} from './utils/label-print-items';

const CANVAS_WIDTH = 560;
const CANVAS_HEIGHT = 800;

// 状态栏高度
const statusBarHeight = ref(0);

// 获取当前组件实例的proxy(在setup阶段立即保存，避免在异步回调中失效)
// 注意：getCurrentInstance() 只能在 setup 同步阶段使用，必须立即提取 proxy 保存
const componentProxy = ref<any>(null);
const instance = getCurrentInstance();
console.log('[PrintLabel] setup阶段 - getCurrentInstance结果:', instance ? '有效' : 'null');
console.log('[PrintLabel] setup阶段 - instance.proxy:', instance?.proxy);
if (instance) {
  componentProxy.value = instance.proxy;
  console.log('[PrintLabel] setup阶段 - componentProxy.value已设置:', componentProxy.value ? '成功' : '失败');
}

// 获取状态栏高度
onMounted(() => {
  const systemInfo = uni.getSystemInfoSync();
  statusBarHeight.value = systemInfo.statusBarHeight || 0;
});

// 订单数据
interface OrderPrintBase {
  orderItemId: string;
  orderId: string;
  dogName: string;
  recipeName: string;
  packageSpecG: number;
  packageCount: number;
  packagePlan?: PackagePlanRow[];
  printCount: number;
  recipeSnapshot: any;
  createdAt: string;
  isTastingPackLabel?: boolean;
  tastingShelfLifeMonths?: number;

  // 可编辑字段
  productionDate?: string;          // 制作日期
}

interface OrderPrintConfig extends OrderPrintBase, LabelPrintFields {}

const orders = ref<OrderPrintConfig[]>([]);

// 批量模式相关
const isBatchMode = ref(false);  // 是否为批量模式
const batchGroups = ref<Array<{
  batchId: string;
  batchCode?: string;
  productionDate: string;
  isCurrentBatch: boolean;
  orderItems: OrderPrintConfig[];
}>>([]);

// 批次数量
const batchCount = computed(() => batchGroups.value.length);

// 打印机状态（生产区 70×100mm 专用槽位）
const PRINTER_SLOT = 'production_70x100' as const;
const storePrintersConfig = ref<LabelPrintersConfig>(getCachedStoreLabelPrinters());
const printerName = ref('');
const isPrinterConnected = ref(false);
const isAutoConnecting = ref(false);
const boundPrinter = computed(() => storePrintersConfig.value[PRINTER_SLOT]);
const printerDisplayText = computed(() => {
  if (isPrinterConnected.value) {
    return (
      boundPrinter.value?.alias ||
      formatPrinterDisplayName(printerName.value, storePrintersConfig.value) ||
      '已连接'
    );
  }
  if (boundPrinter.value) {
    return boundPrinter.value.alias;
  }
  return '未绑定';
});

// 预览相关
const previewImage = ref('');
const previewPopup = ref<any>(null);

// 打印机列表相关
const availablePrinters = ref<ScannedPrinterDisplayItem[]>([]);
const showPrinterList = ref(false);

// 打印机改名弹窗
const showRenameModal = ref(false);
const renameTargetBluetoothName = ref('');
const renameDraft = ref('');
const savingAlias = ref(false);
const isRenamingCurrentBoundPrinter = computed(
  () =>
    Boolean(boundPrinter.value) &&
    isSameBluetoothName(
      boundPrinter.value?.bluetoothName,
      renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName,
    ),
);
const renameModalTitle = computed(() =>
  isRenamingCurrentBoundPrinter.value
    ? '命名「生产区大标签机」'
    : '命名标签打印机',
);

let stopDisconnectWatch: (() => void) | null = null;

// 总打印数量
const totalPrintCount = computed(() => {
  return orders.value.reduce((sum, order) => sum + (order.printCount || 0), 0);
});

// 页面加载
onLoad(async (options: any) => {
  console.log('[PrintLabel] 页面加载，参数:', options);

  // 加载标签映射表
  loadHealthTagMapping();

  if (options.taskData) {
    try {
      const taskData = JSON.parse(decodeURIComponent(options.taskData));

      const isTastingTask = Boolean(
        taskData.isTastingPackTask || taskData.batchSource === 'STOCK',
      );
      if (isTastingTask) {
        isBatchMode.value = false;
        initializeTastingPackLabels(taskData);
        return;
      }

      // 检查是否需要启用批量模式
      const recipeId = taskData.recipeSnapshot?.id;
      const recipeVersion = taskData.recipeSnapshot?.version;

      if (recipeId) {
        // 尝试加载该食谱的所有批次
        await loadAllBatchesForRecipe(recipeId, recipeVersion, taskData);
      } else {
        // 没有recipeId，使用原有逻辑
        initializeOrders(taskData);
      }
    } catch (error) {
      console.error('[PrintLabel] 解析任务数据失败:', error);
      uni.showToast({
        title: '数据加载失败',
        icon: 'none'
      });
    }
  }
});

onReady(() => {
  stopDisconnectWatch = jcPrinter.onDisconnect(() => {
    isPrinterConnected.value = false;
    printerName.value = '';
  });
  void autoConnectPrinter();
});

onUnload(() => {
  if (stopDisconnectWatch) {
    stopDisconnectWatch();
    stopDisconnectWatch = null;
  }
  // 退出打印页面自动释放蓝牙，不占用门店打印机
  jcPrinter.disconnect();
  isPrinterConnected.value = false;
  printerName.value = '';
});

/**
 * 加载该食谱的所有批次
 */
async function loadAllBatchesForRecipe(
  recipeId: string,
  recipeVersion: number,
  currentTaskData: any
) {
  try {
    uni.showLoading({ title: '加载批次信息...' });

    // 获取今天的日期
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const today = `${year}-${month}-${day}`;

    // 调用API获取所有批次
    const response = await getRecipeBatchesWithOrders({
      recipeId,
      recipeVersion,
      targetDate: today
    });

    uni.hideLoading();

    if (response.code === 0 && response.data.batches.length > 0) {
      // 有多个批次，启用批量模式
      isBatchMode.value = true;
      // 展平所有订单到orders数组
      const allOrders: OrderPrintConfig[] = [];
      const nextBatchGroups: Array<{
        batchId: string;
        batchCode?: string;
        productionDate: string;
        isCurrentBatch: boolean;
        orderItems: OrderPrintConfig[];
      }> = [];
      const todayDate = `${year}-${month}-${day}`;

      for (const batch of response.data.batches) {
        const baseOrders: OrderPrintBase[] = batch.orderItems.map((item: any) => ({
          orderItemId: item.orderItemId,
          orderId: item.orderId,
          dogName: item.dogName || '未知',
          recipeName: item.recipeName || '未知食谱',
          packagePlan: normalizePackagePlanRows(item.packagePlan),
          packageSpecG: item.packageSpecG || 500,
          packageCount: item.packageCount || 1,
          printCount: 2,
          recipeSnapshot: item.recipeSnapshot,
          createdAt: item.createdAt,
          productionDate: todayDate
        }));
        const batchOrders: OrderPrintConfig[] = expandOrderPrintLabels(baseOrders);

        allOrders.push(...batchOrders);
        nextBatchGroups.push({
          ...batch,
          orderItems: batchOrders
        });
      }

      batchGroups.value = nextBatchGroups;
      orders.value = allOrders;

      console.log(`[PrintLabel] 批量模式：加载了${response.data.batches.length}个批次，共${allOrders.length}个标签项`);
    } else {
      // 只有一个批次或没有其他批次，使用原有逻辑
      isBatchMode.value = false;
      initializeOrders(currentTaskData);
    }
  } catch (error) {
    uni.hideLoading();
    console.error('[PrintLabel] 加载批次信息失败:', error);

    // 失败时使用原有逻辑
    isBatchMode.value = false;
    initializeOrders(currentTaskData);
  }
}

// 初始化试吃装通用标签（默认 40 份，100g/袋，无狗名、无二维码）
function initializeTastingPackLabels(taskData: any) {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const today = `${year}-${month}-${day}`;

  const bagWeightG = Number(
    taskData.stockPortionPlan?.packageSpecG ||
      taskData.stockPortionPlan?.bagWeightG ||
      100,
  );
  const bagCount = Math.max(
    1,
    Math.floor(
      Number(
        taskData.actualBags ||
          taskData.stockPortionPlan?.packageCount ||
          taskData.stockPortionPlan?.bagCount ||
          Math.round(Number(taskData.totalProductionG || 4000) / bagWeightG) ||
          40,
      ),
    ),
  );

  const baseOrders: OrderPrintBase[] = [
    {
      orderItemId: 'tasting-pack-stock',
      orderId: 'tasting-pack-stock',
      dogName: '',
      recipeName: taskData.recipeName || '未知食谱',
      packagePlan: [{ packageSpecG: bagWeightG, packageCount: 1 }],
      packageSpecG: bagWeightG,
      packageCount: 1,
      printCount: bagCount,
      recipeSnapshot: taskData.recipeSnapshot,
      createdAt: taskData.createdAt || new Date().toISOString(),
      productionDate: taskData.productionDate || today,
      isTastingPackLabel: true,
      tastingShelfLifeMonths:
        Number(taskData.tastingShelfLifeMonths) > 0
          ? Number(taskData.tastingShelfLifeMonths)
          : 6,
    },
  ];

  orders.value = expandOrderPrintLabels(baseOrders);
}

// 初始化订单列表
function initializeOrders(taskData: any) {
  if (!taskData.orderItems || !Array.isArray(taskData.orderItems)) {
    console.error('[PrintLabel] 无效的订单数据');
    return;
  }

  // 获取当前日期作为默认制作日期
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const today = `${year}-${month}-${day}`;

  const baseOrders: OrderPrintBase[] = taskData.orderItems.map((item: any) => ({
    orderItemId: item.orderItemId || '',
    orderId: item.orderId || '',
    dogName: item.dogName || '未知',
    recipeName: taskData.recipeName || '未知食谱',
    packagePlan: normalizePackagePlanRows(item.packagePlan),
    packageSpecG: item.packageSpecG || 500,
    packageCount: item.packageCount || 1,
    printCount: 2, // 默认打印2份
    recipeSnapshot: taskData.recipeSnapshot,
    createdAt: taskData.createdAt || new Date().toISOString(),

    // 新增字段：默认值
    productionDate: today
  }));

  orders.value = expandOrderPrintLabels(baseOrders);

  console.log('[PrintLabel] 标签项初始化完成，共', orders.value.length, '个标签项');
}

/**
 * 获取全局索引（用于批量模式下的打印份数调整）
 */
function getGlobalIndex(batchIndex: number, orderIndex: number): number {
  let globalIndex = 0;
  for (let i = 0; i < batchIndex; i++) {
    globalIndex += batchGroups.value[i].orderItems.length;
  }
  return globalIndex + orderIndex;
}

// 自动连接生产区专用打印机（70×100mm）
async function autoConnectPrinter() {
  isAutoConnecting.value = true;
  try {
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true });
    const connected = await jcPrinter.autoConnect();
    isPrinterConnected.value = connected;
    if (connected) {
      printerName.value = jcPrinter.getConnName();
      console.log('[PrintLabel] 自动连接打印机成功:', printerName.value);
    } else {
      printerName.value = '';
    }
  } finally {
    isAutoConnecting.value = false;
  }
}

async function reconnectBoundPrinter() {
  if (!boundPrinter.value) {
    await connectPrinter();
    return;
  }
  const ok = await jcPrinter.connect(boundPrinter.value.bluetoothName);
  isPrinterConnected.value = ok;
  if (ok) {
    printerName.value = jcPrinter.getConnName() || boundPrinter.value.bluetoothName;
  } else {
    printerName.value = '';
    uni.showModal({
      title: '未连上打印机',
      content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
      showCancel: false,
      confirmText: '知道了',
    });
  }
}

// 连接/绑定打印机
async function connectPrinter() {
  try {
    console.log('[PrintLabel] 开始连接打印机流程');
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true });

    // 直接搜索打印机（SDK会自动处理蓝牙初始化）
    const printers = await jcPrinter.scanPrinter();

    if (printers.length === 0) {
      showPairingGuide();
      return;
    }

    const decorated = decorateScannedPrinters(
      printers,
      PRINTER_SLOT,
      storePrintersConfig.value,
    );
    availablePrinters.value = decorated;

    if (decorated.length === 1 && !decorated[0].isOtherSlot) {
      await selectPrinter(decorated[0]);
    } else {
      showPrinterListFunc();
    }
  } catch (error) {
    console.error('[PrintLabel] ✗ 连接打印机失败:', error);

    const errorMessage = (error as any)?.errMsg || String(error);
    if (errorMessage.includes('bluetooth') || errorMessage.includes('蓝牙') ||
        errorMessage.includes('permission') || errorMessage.includes('auth')) {
      uni.showModal({
        title: '蓝牙权限未开启',
        content: '请确保：\n1. 手机蓝牙已开启\n2. 微信有蓝牙使用权限\n\n设置路径：\n微信 → 我 → 设置 → 通用 → 蓝牙',
        showCancel: false
      });
    } else {
      uni.showToast({
        title: '连接失败',
        icon: 'none'
      });
    }
  }
}

// 显示打印机列表
function showPrinterListFunc() {
  showPrinterList.value = true;
}

// 关闭打印机列表
function closePrinterList() {
  showPrinterList.value = false;
}

function confirmCrossSlotRebind(printer: ScannedPrinterDisplayItem): Promise<boolean> {
  return new Promise((resolve) => {
    uni.showModal({
      title: '确认改绑打印机？',
      content: buildCrossSlotRebindWarning(printer, PRINTER_SLOT),
      confirmText: '确认改绑',
      cancelText: '取消',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
}

// 选择并绑定打印机到生产区槽位（全店同步）
async function selectPrinter(printer: ScannedPrinterDisplayItem) {
  closePrinterList();

  if (printer.isOtherSlot) {
    const confirmed = await confirmCrossSlotRebind(printer);
    if (!confirmed) return;
  }

  const prevBluetoothName = boundPrinter.value?.bluetoothName || '';
  const success = await jcPrinter.connect(printer.name);
  isPrinterConnected.value = success;
  if (success) {
    printerName.value = jcPrinter.getConnName() || printer.name;
    const isNewBinding = !isSameBluetoothName(prevBluetoothName, printer.name);
    try {
      storePrintersConfig.value = await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
        bluetoothName: printer.name,
        deviceId: printer.deviceId || null,
      });
      if (isNewBinding && !printer.hasCustomAlias) {
        openRenameModal();
      } else if (isNewBinding) {
        uni.showToast({
          title: `已绑定「${boundPrinter.value?.alias || printer.displayName}」`,
          icon: 'success',
        });
      }
    } catch (err: any) {
      console.error('[PrintLabel] 保存全店打印机配置失败:', err);
      uni.showToast({
        title: '已连接，但同步全店配置失败',
        icon: 'none',
      });
    }
  } else {
    printerName.value = '';
    uni.showToast({
      title: '连接失败，请确认打印机已开机',
      icon: 'none',
      duration: 2000
    });
  }
}

function openRenameModal() {
  renameTargetBluetoothName.value =
    boundPrinter.value?.bluetoothName || printerName.value || '';
  renameDraft.value =
    boundPrinter.value?.alias || LABEL_PRINTER_SLOT_META[PRINTER_SLOT].defaultAlias;
  showRenameModal.value = true;
}

function openRenameForPrinter(printer: ScannedPrinterDisplayItem) {
  renameTargetBluetoothName.value = printer.name;
  renameDraft.value = printer.hasCustomAlias ? printer.displayName : '';
  showRenameModal.value = true;
}

function closeRenameModal() {
  if (savingAlias.value) return;
  showRenameModal.value = false;
  renameTargetBluetoothName.value = '';
}

async function savePrinterAlias() {
  const nextAlias = renameDraft.value.trim();
  if (!nextAlias) {
    uni.showToast({ title: '请输入打印机名称', icon: 'none' });
    return;
  }
  const targetBluetoothName =
    renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName || '';
  savingAlias.value = true;
  try {
    storePrintersConfig.value = targetBluetoothName
      ? await saveStoreLabelPrinterAlias(targetBluetoothName, nextAlias)
      : await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
          alias: nextAlias,
        });
    if (availablePrinters.value.length > 0) {
      availablePrinters.value = decorateScannedPrinters(
        availablePrinters.value.map((item) => item.raw),
        PRINTER_SLOT,
        storePrintersConfig.value,
      );
    }
    showRenameModal.value = false;
    renameTargetBluetoothName.value = '';
    uni.showToast({ title: '已命名并全店同步', icon: 'success' });
  } catch (err: any) {
    uni.showToast({
      title: err?.message || '保存名称失败',
      icon: 'none',
    });
  } finally {
    savingAlias.value = false;
  }
}

function handleUnbindPrinter() {
  if (!boundPrinter.value || savingAlias.value) return;
  uni.showModal({
    title: '解除绑定？',
    content: `确定解除「${boundPrinter.value.alias}」与生产区 70×100mm 标签的绑定吗？解除后全店手机将不再自动连接它。`,
    confirmText: '解除绑定',
    cancelText: '取消',
    success: async (res) => {
      if (!res.confirm) return;
      savingAlias.value = true;
      try {
        storePrintersConfig.value = await clearStoreLabelPrinterSlot(PRINTER_SLOT);
        jcPrinter.disconnect();
        isPrinterConnected.value = false;
        printerName.value = '';
        showRenameModal.value = false;
        uni.showToast({ title: '已解除绑定', icon: 'success' });
      } catch (err: any) {
        uni.showToast({ title: err?.message || '解除失败', icon: 'none' });
      } finally {
        savingAlias.value = false;
      }
    },
  });
}

// 显示配对指导
function showPairingGuide() {
  uni.showModal({
    title: '未搜索到打印机',
    content: '请检查以下项目：\n\n1. 打印机电源\n   - 确保打印机已开机（按住左侧电源键）\n   - 绿灯常亮表示已开机\n\n2. 蓝牙连接状态\n   - 关闭打印机蓝牙（长按电源键直到红灯闪烁）\n   - 重新开启打印机蓝牙（再次按一下电源键）\n   - 确认绿灯快速闪烁（配对模式）\n\n3. 手机蓝牙\n   - 确保手机蓝牙已开启\n   - 距离打印机在2米以内\n   - 关闭手机蓝牙后再重新打开\n\n4. 其他设备\n   - 确保打印机未被其他手机/电脑连接\n   - 可在手机蓝牙设置中"忽略此设备"后再试',
    confirmText: '重新搜索',
    cancelText: '取消',
    success: (res) => {
      if (res.confirm) {
        connectPrinter();
      }
    }
  });
}

// 增加打印份数
function increaseCount(index: number) {
  const maxCopies = orders.value[index]?.isTastingPackLabel ? 200 : 10;
  if (orders.value[index].printCount < maxCopies) {
    orders.value[index].printCount++;
  }
}

function hasPackagePlan(item: { packagePlan?: Array<{ packageSpecG: number; packageCount: number }> }): boolean {
  return normalizePackagePlanRows(item.packagePlan).length > 0
}

function getLabelItemTitle(order: OrderPrintConfig): string {
  if (order.isTastingPackLabel) {
    return `试吃装 · ${order.packageSpecG || 100}g（${order.printCount} 份）`;
  }
  const baseTitle = `订单 ${order.sourceOrderIndex + 1}`;
  return order.isSplitPackageLabel ? `${baseTitle} - ${order.packageLabelTitle}` : baseTitle;
}

// 减少打印份数
function decreaseCount(index: number) {
  if (orders.value[index].printCount > 1) {
    orders.value[index].printCount--;
  }
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isLabelContentOverflowError(error: unknown): boolean {
  const errorMessage = getErrorMessage(error);
  return errorMessage.includes('标签内容超出') || errorMessage.includes('无法在70×100mm标签内完整显示');
}

function showLabelContentOverflowModal() {
  uni.showModal({
    title: '标签内容过多',
    content: '当前原料名称、占比和用量无法完整放入 70mm × 100mm 标签纸。\n\n请减少标签内容、缩短原料名称，或改用更大标签后再打印。',
    showCancel: false,
    confirmText: '知道了'
  });
}

// 预览标签
async function previewLabel(order: OrderPrintConfig) {
  try {
    uni.showLoading({ title: '生成预览中...' });

    // 准备标签数据
    const prepared = await prepareLabelData(order);
    if (!prepared) {
      uni.hideLoading();
      return;
    }
    const { data: labelData, labelIssues } = prepared;
    if (!guardLabelInfoCompleteness(labelIssues)) {
      uni.hideLoading();
      return;
    }

    // 调用后端API生成标签图片(确保预览和打印完全一致)
    console.log(`[PrintLabel] 调用后端API生成预览图片`);
    const imageBase64 = await generateLabelImage(labelData as ApiLabelData);

    // 将base64转换为临时文件路径供预览使用
    const fs = uni.getFileSystemManager();
    const tempFilePath = `${wx.env.USER_DATA_PATH}/label_preview_${Date.now()}.png`;

    // 写入临时文件
    fs.writeFileSync(tempFilePath, imageBase64, 'base64');

    uni.hideLoading();
    previewImage.value = tempFilePath;

    console.log('[PrintLabel] 预览图片生成成功,使用后端统一字体');

    // 显示预览弹窗
    if (previewPopup.value) {
      previewPopup.value.open();
    }
  } catch (error) {
    uni.hideLoading();
    console.error('[PrintLabel] 预览失败:', error);
    if (isLabelContentOverflowError(error)) {
      showLabelContentOverflowModal();
      return;
    }
    uni.showToast({
      title: '预览失败',
      icon: 'none'
    });
  }
}

// 关闭预览
function closePreview() {
  if (previewPopup.value) {
    previewPopup.value.close();
  }
}

type ResolvedIngredientLabelInfo = {
  id: string;
  name: string;
  type: string;
  labelCategory: 'FEED_MATERIAL' | 'FEED_ADDITIVE' | 'NON_FEED' | null;
  labelNames: string[];
};

// 本次进入页面后查到的原料标签信息（同一次打印多个标签项时只查一次）
const ingredientLabelInfoCache = new Map<string, ResolvedIngredientLabelInfo>();

/**
 * 打印标签前回查原料主数据里的标签分类/名称。
 *
 * 为什么不在快照里取：快照冻结在下单那一刻，2026-10-30 之前的老订单
 * 快照里没有 label_category，直接分组会让「添加剂组成」消失、补剂被丢掉。
 * 返回 null 表示没查到（网络/接口失败），调用方必须放弃本次打印。
 */
async function loadIngredientLabelInfo(
  ids: string[]
): Promise<Map<string, ResolvedIngredientLabelInfo> | null> {
  const missing = Array.from(new Set(ids.filter(Boolean))).filter(
    (id) => !ingredientLabelInfoCache.has(id)
  );
  if (missing.length === 0) {
    return ingredientLabelInfoCache;
  }

  try {
    const response = await getIngredientLabelInfo(missing);
    if (response.code !== 0 || !response.data) {
      return null;
    }
    response.data.items.forEach((item) => {
      ingredientLabelInfoCache.set(item.id, item);
    });
    return ingredientLabelInfoCache;
  } catch (error) {
    console.error('[PrintLabel] 读取原料标签信息失败:', error);
    return null;
  }
}

/** 用原料主数据覆盖快照里的标签字段（主数据优先，快照兜底） */
// 准备标签数据
async function prepareLabelData(
  order: OrderPrintConfig
): Promise<{ data: LabelData; labelIssues: string[] } | null> {
  // 调试：输出完整的recipeSnapshot结构
  console.log('[PrintLabel] recipeSnapshot完整结构:', JSON.stringify(order.recipeSnapshot, null, 2));
  console.log('[PrintLabel] nutrition_detailed_data是否存在:', !!order.recipeSnapshot?.nutrition_detailed_data);
  console.log('[PrintLabel] nutrition_detailed_data内容:', order.recipeSnapshot?.nutrition_detailed_data);

  const snapshotItems = Array.isArray(order.recipeSnapshot?.items)
    ? order.recipeSnapshot.items
    : [];
  const ingredientIds = snapshotItems
    .map((item: any) => item?.ingredient_id)
    .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);

  const labelInfo = await loadIngredientLabelInfo(ingredientIds);
  if (!labelInfo) {
    uni.showModal({
      title: '无法读取原料标签信息',
      content: '连接服务器失败，请检查网络后重试。\n\n为避免打出缺项的标签，本次不生成。',
      showCancel: false,
      confirmText: '知道了'
    });
    return null;
  }

  const resolvedSnapshot = applyIngredientLabelInfo(order.recipeSnapshot, labelInfo);

  // 获取生命阶段和健康标签
  const lifeStages = resolvedSnapshot?.applicable_life_stages || [];
  const healthTags = resolvedSnapshot?.target_health_tags || [];
  const packagePlan = normalizePackagePlanRows(order.packagePlan);
  const firstPackageRow = packagePlan[0];
  const weightPerPack = firstPackageRow?.packageSpecG ?? Number(order.packageSpecG || 0);
  const packageCount = firstPackageRow?.packageCount ?? Number(order.packageCount || 0);
  const totalWeight = hasPackagePlan(order)
    ? order.packageTotalWeightG
    : getPackagePlanTotalWeight(order);

  // 使用当前订单净重计算补剂实际添加总量
  const formatted = formatIngredients(resolvedSnapshot, totalWeight);
  const foodIngredients = formatted.foodIngredients;
  const supplementIngredients = formatted.supplementIngredients;

  // 提取营养成分分析数据（字段名与数据库保持一致）
  const nutritionAnalysis = resolvedSnapshot?.nutrition_detailed_data ? {
    proteinPercent: resolvedSnapshot.nutrition_detailed_data.protein_dm_pct,
    fatPercent: resolvedSnapshot.nutrition_detailed_data.fat_dm_pct,
    ashPercent: resolvedSnapshot.nutrition_detailed_data.ash_dm_pct,
    moisturePercent: resolvedSnapshot.nutrition_detailed_data.moisture_pct,
    crudeFiberPercent: resolvedSnapshot.nutrition_detailed_data.fiber_dm_pct,
    carbohydratePercent: resolvedSnapshot.nutrition_detailed_data.carbs_dm_pct,
    // 优先使用recipeSnapshot根级别的energyDensityKcalPerKg（1494），而不是nutrition_detailed_data里的（1500）
    energyDensityKcalPerKg: resolvedSnapshot.energy_density_kcal_per_kg ?? resolvedSnapshot.nutrition_detailed_data.energy_density_kcal_per_kg,
    calciumPhosphorusRatio: resolvedSnapshot.nutrition_detailed_data.ca_p_ratio?.toString()
  } : undefined;

  console.log('[PrintLabel] 提取的nutritionAnalysis:', nutritionAnalysis);

  return {
    data: {
      brandName: 'Setar赛文的食堂',
      recipeName: order.recipeName,
      nutritionStandard: resolvedSnapshot?.nutrition_standard || 'FEDIAF_2021',
      lifeStages,
      healthTags,
      dogName: order.isTastingPackLabel ? '试吃装 · 100g' : order.dogName,
      foodIngredients,
      supplementIngredients,
      weightPerPack,
      packageCount,
      totalWeight,
      packagePlan: packagePlan.length > 0 ? packagePlan : undefined,
      nutritionAnalysis,
      shelfLifeMonths: order.isTastingPackLabel
        ? order.tastingShelfLifeMonths || 6
        : undefined,
      shelfLife: order.isTastingPackLabel
        ? `-18℃ 冷冻保存 ${order.tastingShelfLifeMonths || 6} 个月`
        : getShelfLifeText(),
      cookingMethod: '', // 不再使用真空袋规格
      productionTime: order.productionDate || formatDateTime(order.createdAt),
      // 只有这一单的原料全部带标签分类时，才按新口径输出「添加剂组成」
      additiveIngredients: formatted.hasLabelCategory
        ? formatted.additiveIngredients
        : undefined,
      ingredientIds: formatted.ingredientIds
    } as LabelData,
    labelIssues: formatted.labelIssues
  };
}

/** 打印前拦截：原料缺标签信息就不允许出标签 */
function guardLabelInfoCompleteness(issues: string[]): boolean {
  if (!issues.length) {
    return true;
  }
  uni.showModal({
    title: '无法打印：缺少标签信息',
    content: `以下原料还没在后台填写「标签类型」或「标签名称」，打出来的标签会不合规：\n\n${issues.join('、')}\n\n请到后台「原料库」补全后再打印。`,
    showCancel: false,
    confirmText: '知道了'
  });
  return false;
}

// 格式化日期（只显示年月日，不显示时分）
function formatDateTime(dateStr: string): string {
  const date = new Date(dateStr);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

// 打印单个订单
async function printSingleOrder(order: OrderPrintConfig) {
  // 检查打印机连接；如果已绑定但还没连上，自动尝试连接一次
  if (!jcPrinter.isConnectedPrinter()) {
    const autoOk = boundPrinter.value ? await autoConnectPrinter().then(() => jcPrinter.isConnectedPrinter()) : false;
    if (!autoOk) {
      uni.showModal({
        title: '打印机未连接',
        content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
  }

  if (order.printCount <= 0) {
    uni.showToast({
      title: '请至少打印1张标签',
      icon: 'none'
    });
    return;
  }

  // 显示确认弹窗
  const printTargetLabel = order.isTastingPackLabel
    ? `${order.recipeName}（试吃装 · 100g）`
    : order.dogName;
  uni.showModal({
    title: '确认打印',
    content: `即将打印 ${printTargetLabel} 的标签，共 ${order.printCount} 张。\n\n请确认打印机已连接并准备好打印纸。`,
    confirmText: '确认打印',
    cancelText: '取消',
    success: async (res) => {
      if (!res.confirm) {
        return;  // 用户取消
      }

      console.log('[PrintLabel] ========================================');
      console.log('[PrintLabel] 开始打印单个订单');
      console.log('[PrintLabel] 订单信息:', {
        dogName: order.dogName,
        recipeName: order.recipeName,
        printCount: order.printCount
      });

      uni.showLoading({
        title: `打印中 0/${order.printCount}`,
        mask: true
      });

      try {
        // 准备标签数据
        const prepared = await prepareLabelData(order);
        if (!prepared) {
          uni.hideLoading();
          return;
        }
        const { data: labelData, labelIssues } = prepared;
        if (!guardLabelInfoCompleteness(labelIssues)) {
          uni.hideLoading();
          return;
        }

        // 调用后端API生成标签图片
        console.log(`[PrintLabel] 调用后端API生成标签图片`);
        uni.showLoading({
          title: '生成标签中...',
          mask: true
        });

        const imageBase64 = await generateLabelImage(labelData as ApiLabelData);

        console.log(`[PrintLabel] 标签图片生成成功，开始打印 ${order.printCount} 份`);
        uni.showLoading({
          title: `打印中...`,
          mask: true
        });

        // 调试日志：确认组件代理是否存在
        console.log('[PrintLabel] componentProxy.value:', componentProxy.value);
        console.log('[PrintLabel] componentProxy.value 类型:', typeof componentProxy.value);

        // 使用后端生成的图片打印
        // count 参数传递用户设置的打印份数
        await jcPrinter.printLabelFromImage(imageBase64, order.printCount, 'labelCanvas', componentProxy.value);

        uni.hideLoading();
        uni.showToast({
          title: `已打印 ${order.printCount} 张`,
          icon: 'success'
        });

        console.log('[PrintLabel] ========================================');
        console.log('[PrintLabel] 单个订单打印完成');
      } catch (error) {
        uni.hideLoading();
        console.error('[PrintLabel] 打印失败:', error);

        // 判断错误类型
        const errorMessage = getErrorMessage(error);

        if (isLabelContentOverflowError(error)) {
          showLabelContentOverflowModal();
        } else if (errorMessage.includes('SDK忙') || errorMessage.includes('startJob回调未触发')) {
          uni.showModal({
            title: '打印机忙碌',
            content: '打印机正在处理任务或未响应，请稍等几秒或重连后重试。',
            showCancel: false,
            confirmText: '知道了'
          });
        } else if (errorMessage.includes('打印机报错：')) {
          const reason = errorMessage.replace(/^打印机报错：/, '').trim() || '设备异常';
          uni.showModal({
            title: '打印机异常',
            content: `打印机回报「${reason}」，请先检查纸卷、合盖或电量后再重试。`,
            showCancel: false,
            confirmText: '知道了'
          });
        } else if (errorMessage.includes('打印超时') || errorMessage.includes('画布读取图片失败') || errorMessage.includes('蓝牙断开') || errorMessage.includes('打印机未连接')) {
          uni.showModal({
            title: '未能出纸',
            content: errorMessage,
            showCancel: false,
            confirmText: '知道了'
          });
        } else {
          uni.showToast({
            title: errorMessage || '打印失败',
            icon: 'none'
          });
        }
      }
    }
  });
}

// 字段编辑事件处理
function onFieldChange(order: OrderPrintConfig) {
  if (!hasPackagePlan(order)) {
    order.packageLabelTitle = formatPackagePlan(order);
    order.packageTotalWeightG = getPackagePlanTotalWeight(order);
  }
  console.log('[PrintLabel] 字段已更新:', order);
}

// 制作日期变更
function onDateChange(event: any, order: OrderPrintConfig) {
  order.productionDate = event.detail.value;
  console.log('[PrintLabel] 制作日期已更新:', order.productionDate);
}

// 返回上一页
function goBack() {
  uni.navigateBack();
}
</script>

<style scoped lang="scss">
.print-label-page {
  min-height: 100vh;
  background-color: #fbfcf7;
  padding-bottom: 32rpx;
}

.status-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  width: 100%;
  background-color: #fbfcf7;
  z-index: 999;
}

.nav-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 32rpx;
  background-color: #fbfcf7;
  border-bottom: 1rpx solid #eef1e2;
  z-index: 999;
}

.nav-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 32rpx;
  background-color: #fbfcf7;
  border-bottom: 1rpx solid #eef1e2;
  z-index: 999;

  .back-btn {
    font-size: 32rpx;
    color: #26261f;
  }

  .title {
    font-size: 32rpx;
    font-weight: bold;
    color: #26261f;
  }

  .placeholder {
    width: 100rpx;
  }
}

.orders-list {
  padding: 0 32rpx;
}

.section-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 24rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.batch-badge {
  font-size: 24rpx;
  color: #f3eddd;
  background-color: #1e3a2f;
  padding: 4rpx 12rpx;
  border-radius: 12rpx;
  font-weight: normal;
}

.batch-groups {
  width: 100%;
}

.batch-group {
  margin-bottom: 32rpx;
}

.batch-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 24rpx;
  background-color: #eef2e4;
  border-radius: 12rpx;
  margin-bottom: 16rpx;
}

.batch-title {
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
}

.current-badge {
  font-size: 24rpx;
  color: #f3eddd;
  background-color: #7a5c28;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
}

.order-card {
  background-color: #fff;
  border-radius: 20rpx;
  padding: 24rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 6rpx 18rpx rgba(30, 46, 36, 0.05);
  position: relative;
}

.order-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16rpx;

  .order-index {
    font-size: 28rpx;
    font-weight: bold;
    color: #26261f;
  }

  .header-buttons {
    display: flex;
    gap: 12rpx;
  }

  .preview-btn {
    padding: 8rpx 16rpx;
    font-size: 24rpx;
    background-color: #1e3a2f;
    color: #f3eddd;
    border: none;
    border-radius: 8rpx;
    white-space: nowrap;
  }

  .print-btn {
    padding: 8rpx 16rpx;
    font-size: 24rpx;
    background-color: #1e3a2f;
    color: #f3eddd;
    border: none;
    border-radius: 8rpx;
    white-space: nowrap;
  }
}

.order-content {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
}

.order-info {
  flex: 1;
  min-width: 0;

  .info-row {
    display: flex;
    align-items: center;
    margin-bottom: 12rpx;
    min-width: 0;

    &.editable-row {
      background-color: #fbfcf7;
      padding: 8rpx;
      border-radius: 8rpx;
      border: 1rpx dashed #e5e8d4;
    }

    .label {
      font-size: 26rpx;
      color: #26261f;
      min-width: 140rpx;
    }

    .value {
      font-size: 26rpx;
      color: #26261f;
      flex: 1;
      min-width: 0;
      word-break: break-all;
      overflow-wrap: anywhere;
    }

    .edit-input {
      width: 100rpx;
      height: 56rpx;
      padding: 0 8rpx;
      border: 1rpx solid #e5e8d4;
      border-radius: 8rpx;
      font-size: 26rpx;
      text-align: center;
      background-color: #fbfcf7;
    }

    .unit {
      font-size: 26rpx;
      color: #26261f;
      margin: 0 8rpx;
    }

    .date-picker {
      flex: 1;

      .picker-value {
        font-size: 26rpx;
        color: #b08d4f;
        padding: 8rpx 16rpx;
        background-color: #fbfcf7;
        border: 1rpx solid #e5e8d4;
        border-radius: 8rpx;
        text-align: center;
      }
    }
  }
}

.print-count-config {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16rpx;

  .label {
    font-size: 26rpx;
    color: #26261f;
  }

  .counter {
    display: flex;
    align-items: center;
    gap: 16rpx;

    .counter-btn {
      width: 60rpx;
      height: 60rpx;
      display: flex;
      align-items: center;
      justify-content: center;
      background-color: #fbfcf7;
      border: 1rpx solid #e5e8d4;
      border-radius: 8rpx;
      font-size: 32rpx;
    }

    .counter-input {
      width: 100rpx;
      height: 60rpx;
      text-align: center;
      border: 1rpx solid #e5e8d4;
      border-radius: 8rpx;
      font-size: 28rpx;
    }
  }
}

.print-settings {
  padding: 200rpx 32rpx 24rpx;  // 顶部200rpx完全避开导航栏和状态栏

  .setting-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 16rpx;  // 减少行间距

    .label {
      font-size: 28rpx;
      color: #26261f;
    }

    .value {
      font-size: 28rpx;
      color: #26261f;
      flex: 1;
      margin-left: 16rpx;
      min-width: 0;
      word-break: break-all;
      overflow-wrap: anywhere;
    }

    .search-btn {
      padding: 8rpx 16rpx;
      font-size: 24rpx;
      background-color: #1e3a2f;
      color: #f3eddd;
      border: none;
      border-radius: 8rpx;
    }
  }

  .printer-zone-tag {
    font-size: 24rpx;
    font-weight: normal;
    color: #1e3a2f;
    background-color: #eef1e2;
    padding: 4rpx 14rpx;
    border-radius: 999rpx;
  }

  .printer-status-row {
    align-items: flex-start;
  }

  .printer-status-main {
    flex: 1;
    margin-left: 16rpx;
    min-width: 0;
  }

  .printer-name-line {
    display: flex;
    align-items: center;
    gap: 10rpx;

    .value {
      margin-left: 0;
      font-weight: 600;
    }
  }

  .printer-dot {
    width: 14rpx;
    height: 14rpx;
    border-radius: 50%;
    background-color: #c7c3b2;
    flex-shrink: 0;

    &.connected {
      background-color: #2f7d4d;
    }

    &.connecting {
      background-color: #c68d2e;
    }
  }

  .printer-sub-id {
    display: block;
    margin-top: 6rpx;
    font-size: 24rpx;
    color: #6b6653;
    word-break: break-all;
  }

  .printer-actions {
    display: flex;
    align-items: center;
    gap: 10rpx;
    flex-shrink: 0;
    margin-left: 12rpx;
  }

  .mini-action-btn {
    padding: 8rpx 16rpx;
    font-size: 24rpx;
    line-height: 1.4;
    background-color: #eef1e2;
    color: #1e3a2f;
    border: none;
    border-radius: 8rpx;
    margin: 0;
  }

  // 打印机列表（内联样式）
  .printer-list-inline {
    margin-top: 16rpx;
    background-color: #fbfcf7;
    border-radius: 12rpx;
    box-shadow: 0 4rpx 12rpx rgba(30, 46, 36, 0.1);
    overflow: hidden;

    .printer-list-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16rpx 24rpx;
      background-color: #fbfcf7;
      border-bottom: 1rpx solid #eef1e2;

      .printer-list-title {
        font-size: 24rpx;
        color: #6b6653;
      }

      .close-btn {
        font-size: 40rpx;
        color: #6b6653;
        line-height: 1;
      }
    }

    .printer-list {
      max-height: 300px;
      padding: 8rpx 0;
    }

    .printer-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 24rpx 32rpx;
      border-bottom: 1rpx solid #eef1e2;

      &:active {
        background-color: #fbfcf7;
      }

      &:last-child {
        border-bottom: none;
      }

      .printer-info {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 8rpx;

        .printer-name-wrap {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 10rpx;
        }

        .printer-name {
          font-size: 28rpx;
          font-weight: 500;
          color: #26261f;
        }

        .printer-slot-badge {
          font-size: 24rpx;
          padding: 2rpx 10rpx;
          border-radius: 8rpx;
          background-color: #e6f2eb;
          color: #1e6b3b;

          &.printer-slot-badge--warn {
            background-color: #fdf0dd;
            color: #a15c13;
          }
        }

        .printer-device-id {
          font-size: 24rpx;
          color: #6b6653;
        }
      }

      .printer-item-actions {
        display: flex;
        align-items: center;
        gap: 14rpx;
        flex-shrink: 0;
      }

      .printer-item-rename-btn {
        margin: 0;
        padding: 0 18rpx;
        height: 48rpx;
        line-height: 48rpx;
        font-size: 22rpx;
        color: #1e3a2f;
        background: #edf4ef;
        border-radius: 999rpx;
        border: none;

        &::after {
          border: none;
        }
      }

      .select-icon {
        font-size: 28rpx;
        color: #1e3a2f;
      }
    }
  }
}

// 预览弹窗
.preview-popup {
  width: 600rpx;
  max-width: 90vw;
  background-color: #fbfcf7;
  border-radius: 16rpx;
  overflow: hidden;
  position: relative;
  left: 50%;
  transform: translateX(-50%);

  .preview-image {
    width: 100%;
    display: block;
  }
}

// uni-popup 居中修复
::v-deep .preview-popup-wrapper {
  .uni-popup__wrapper {
    display: flex !important;
    justify-content: center !important;
    align-items: center !important;
  }

  .uni-popup__wrapper-box {
    margin: 0 auto !important;
    display: flex !important;
    justify-content: center !important;
    align-items: center !important;
  }
}

::v-deep .uni-popup.type-center {
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;

  .uni-popup__wrapper {
    display: flex !important;
    justify-content: center !important;
    align-items: center !important;

    .uni-popup__wrapper-box {
      margin: 0 auto !important;
      display: flex !important;
      justify-content: center !important;
      align-items: center !important;
    }
  }
}
.rename-modal-mask {
  position: fixed;
  inset: 0;
  background-color: rgba(20, 26, 22, 0.5);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40rpx;
}

.rename-modal-card {
  width: 100%;
  max-width: 620rpx;
  background-color: #fbfcf7;
  border-radius: 20rpx;
  padding: 36rpx 32rpx 28rpx;
  box-sizing: border-box;
}

.rename-modal-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.rename-modal-sub {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.rename-modal-input {
  margin-top: 24rpx;
  height: 80rpx;
  padding: 0 24rpx;
  border-radius: 12rpx;
  border: 2rpx solid #d7dcc4;
  background-color: #ffffff;
  font-size: 28rpx;
  color: #26261f;
}

.rename-modal-actions {
  margin-top: 28rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.rename-right-btns {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-left: auto;
}

.rename-unbind-btn {
  padding: 0 18rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 24rpx;
  color: #b43c2c;
  background-color: transparent;
  border: none;
  margin: 0;
}

.rename-cancel-btn {
  padding: 0 28rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 26rpx;
  color: #6b6653;
  background-color: #eef1e2;
  border: none;
  border-radius: 10rpx;
  margin: 0;
}

.rename-save-btn {
  padding: 0 32rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 26rpx;
  color: #f3eddd;
  background-color: #1e3a2f;
  border: none;
  border-radius: 10rpx;
  margin: 0;
}
</style>
