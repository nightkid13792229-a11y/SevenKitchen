<template>
  <view class="supplement-labels">
    <!-- 顶部：返回 + 标题 + 订单号。订单号钉在头上，分装时抬眼就能核对是不是这一单 -->
    <view class="header">
      <view class="status-bar" :style="{ height: statusBarHeight + 'px' }"></view>
      <view class="nav-bar">
        <view class="back-btn" @tap="goBack">
          <text class="back-icon">←</text>
        </view>
        <text class="header-title">补剂标签</text>
        <view class="header-actions"></view>
      </view>
      <view class="order-strip">
        <text class="order-strip-label">订单</text>
        <text class="order-strip-no">{{ orderNo || '—' }}</text>
      </view>
    </view>

    <!-- 状态栏只占 px，导航和订单条是 rpx，分开撑开才不会在真机上错位 -->
    <view :style="{ height: statusBarHeight + 'px' }"></view>
    <view class="header-spacer"></view>

    <!-- 加载中 -->
    <view v-if="loading" class="state-block">
      <text class="state-title">加载中…</text>
      <text class="state-hint">正在按订单生成标签图，标签多时要等几秒。</text>
    </view>

    <!-- 加载失败：一定要有出口，且后端文案原样显示 -->
    <view v-else-if="loadError" class="state-block">
      <text class="state-title">标签没取到</text>
      <text class="state-error">{{ loadError }}</text>
      <view class="state-actions">
        <button class="primary-btn" @tap="fetchLabels">重试</button>
      </view>
    </view>

    <!-- 加载成功但一张都没有：也算一种"没东西可打"，给重试出口 -->
    <view v-else-if="labels.length === 0" class="state-block">
      <text class="state-title">这张单还没有标签</text>
      <text class="state-hint">标签按订单里的补剂生成；如果刚下单，点重试。</text>
      <view class="state-actions">
        <button class="primary-btn" @tap="fetchLabels">重试</button>
      </view>
    </view>

    <template v-else>
      <!-- 概要：一共几张，已经打了几张 -->
      <view class="card summary-card">
        <view class="summary-main">
          <text class="summary-title">共 {{ labels.length }} 张标签</text>
          <text class="summary-sub">{{ summarySubText }}</text>
        </view>
        <text class="summary-printed">已打印 {{ printedCount }}/{{ labels.length }}</text>
      </view>

      <!-- 打印机 + 打印入口（40×60mm 补剂/盘点小标签专用槽位，全店共享） -->
      <view class="card">
        <view class="printer-zone-bar">
          <text class="printer-zone-pill">40×60mm 小标签专用 · 全店共享</text>
          <text v-if="boundPrinter" class="printer-zone-id">{{ boundPrinter.bluetoothName }}</text>
        </view>
        <view class="printer-row">
          <text class="printer-label">打印机</text>
          <view class="printer-name-box">
            <text
              class="printer-dot"
              :class="{
                'printer-dot--on': isPrinterConnected,
                'printer-dot--wait': isAutoConnecting,
              }"
            ></text>
            <text class="printer-name" :class="{ 'printer-name--off': !isPrinterConnected }">
              {{ printerDisplayText }}
            </text>
          </view>
          <view class="printer-btns">
            <button
              v-if="boundPrinter && !isPrinterConnected"
              class="link-btn"
              @tap="reconnectBoundPrinter"
            >
              重连
            </button>
            <button
              v-if="boundPrinter"
              class="link-btn"
              @tap="openRenameModal"
            >
              改名
            </button>
            <button class="link-btn" @tap="connectPrinter">
              {{ boundPrinter ? '切换' : '绑定打印机' }}
            </button>
          </view>
        </view>

        <!-- 搜到多台或搜到另一规格打印机时展示列表，标明绑定状态防止误连 -->
        <view v-if="showPrinterList" class="printer-list-inline">
          <view class="printer-list-header">
            <text class="printer-list-title">选择要绑定到「分装区 40×60mm」的打印机</text>
            <text class="close-btn" @tap="closePrinterList">×</text>
          </view>
          <scroll-view scroll-y class="printer-list">
            <view
              v-for="(printer, index) in availablePrinters"
              :key="printer.name || index"
              class="printer-item"
              @tap="selectPrinter(printer)"
            >
              <view class="printer-info">
                <view class="printer-item-top">
                  <text class="printer-item-name">{{ printer.displayName || printer.name || '未命名设备' }}</text>
                  <text
                    v-if="printer.badgeText"
                    class="printer-slot-badge"
                    :class="{ 'printer-slot-badge--warn': printer.isOtherSlot }"
                  >
                    {{ printer.badgeText }}
                  </text>
                </view>
                <text class="printer-item-id">蓝牙编号: {{ printer.name || '未知' }}</text>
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

        <button class="primary-btn" :disabled="printing" @tap="handlePrintAll">
          {{ printing ? '打印中…' : printAllButtonText }}
        </button>
        <view v-if="hasMultiSet" class="print-order-switch">
          <view
            class="print-order-option"
            :class="{ 'print-order-option--active': printOrderMode === 'by_item' }"
            @tap="setPrintOrderMode('by_item')"
          >
            按补剂连打（称重快）
          </view>
          <view
            class="print-order-option"
            :class="{ 'print-order-option--active': printOrderMode === 'by_set' }"
            @tap="setPrintOrderMode('by_set')"
          >
            按套成组打（核对快）
          </view>
        </view>
        <text class="action-hint">
          一张标签一次出纸；打坏某一张，用下面那张的「补打这一张」。
        </text>
      </view>

      <!-- 预览：顺序就是打印顺序，支持按补剂连打或按套成组打 -->
      <view class="label-list">
        <view
          v-for="(entry, pos) in orderedLabelEntries"
          :key="entry.label.labelId || entry.originalIndex"
          class="label-card"
          :class="{ 'label-card--cover': entry.label.labelType === 'SET_COVER' }"
        >
          <image
            v-if="previewSrcs[entry.originalIndex]"
            class="label-image"
            :src="previewSrcs[entry.originalIndex]"
            mode="widthFix"
          />
          <view v-else class="label-image-missing">
            <text class="label-image-missing-text">这张的图片没生成出来</text>
          </view>

          <!-- 第几张标在图下面：刚打完一张时，眼神落在纸和这张图之间，核对有没有漏打最顺 -->
          <view class="label-foot">
            <text class="label-index">{{ pos + 1 }} / {{ labels.length }}</text>
            <text v-if="entry.label.labelType === 'SET_COVER'" class="label-cover-pill">
              外袋套装封面
            </text>
            <text v-else-if="(entry.label.bagTotal || 1) > 1" class="label-set-pill">
              第 {{ entry.label.setIndex || entry.label.bagIndex }}/{{ entry.label.setTotal || entry.label.bagTotal }} 套
            </text>
            <text v-if="entry.label.adjusted && printStates[entry.originalIndex] !== 'done'" class="label-adjusted-pill">
              已更换 · 待打
            </text>
            <text class="label-state" :class="stateClass(entry.originalIndex)">{{ stateText(entry.originalIndex) }}</text>
            <button
              class="secondary-btn label-reprint"
              :disabled="printing"
              @tap="handleReprint(entry.originalIndex, pos)"
            >
              补打这一张
            </button>
          </view>
        </view>
      </view>
    </template>

    <!-- 隐藏画布：精臣 SDK 靠它把图片画到标签纸上，页面里必须有 -->
    <canvas
      canvas-id="labelCanvas"
      :style="{ width: CANVAS_WIDTH + 'px', height: CANVAS_HEIGHT + 'px', position: 'fixed', left: '-9999px', top: '0' }"
    ></canvas>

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
          placeholder="如：分装区-补剂盘点小标签 / 生产区-鲜食大标签"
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
import { computed, getCurrentInstance, ref } from 'vue'
import { onLoad, onReady, onUnload } from '@dcloudio/uni-app'
// 用分包内的本地副本，不用主包那份：精臣 SDK 有 180KB+，
// 它是员工打标签才用得到的能力，不该让每个顾客在首次打开时下载。
// 鲜食那边（staff-production）也是同样的做法。
import jcPrinter from './utils/jcing-printer'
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
} from '../../utils/store-label-printers'
import {
  staffSupplementOrderApi,
  type StaffSupplementLabelImage,
} from '../../api/staff-supplement-orders'
import {
  PRINT_GAP_MS,
  buildPrintProgressTitle,
  classifyLabelPrintError,
  describeLabelLoadError,
  describeLabelPrintFailure,
  type LabelPrintFailure,
} from '../../utils/supplement-label-print'

const CANVAS_ID = 'labelCanvas'
// 尺寸只影响离屏画布，实际纸张 70×100mm 由 jcing-printer 传给 SDK
const CANVAS_WIDTH = 320
const CANVAS_HEIGHT = 480

/**
 * getCurrentInstance() 只在 setup 的同步阶段有效，异步回调里再取就是 null。
 * 打印时要把组件实例交给精臣 SDK 去定位 canvas，所以这里立刻存下来
 * （跟鲜食打印页同一套做法）。
 */
const componentProxy = ref<any>(null)
const instance = getCurrentInstance()
if (instance) {
  componentProxy.value = instance.proxy
}

const statusBarHeight = ref(0)
const orderId = ref('')
const orderNo = ref('')
const brandName = ref('')
const receiverName = ref('')
const labels = ref<StaffSupplementLabelImage[]>([])
const loading = ref(false)
/** 加载失败的展示文案：后端说什么就显示什么，只有网络层失败才由前端组织 */
const loadError = ref('')
/** 预览用的图片地址（临时文件路径，或兜底的 data URI） */
const previewSrcs = ref<string[]>([])

type LabelPrintState = 'idle' | 'printing' | 'done' | 'failed'
const PRINT_STORAGE_PREFIX = 'supplement_label_printed_'
const PRINT_MAP_STORAGE_PREFIX = 'supplement_label_printed_map_'
const printStorageKey = computed(() => `${PRINT_STORAGE_PREFIX}${orderId.value}`)
const printMapStorageKey = computed(() => `${PRINT_MAP_STORAGE_PREFIX}${orderId.value}`)
const printStates = ref<LabelPrintState[]>([])
const printing = ref(false)

function labelStateKey(label: StaffSupplementLabelImage, index: number): string {
  return label.revisionKey || label.labelId || String(index)
}

const PRINTER_SLOT = 'small_40x60' as const
const storePrintersConfig = ref<LabelPrintersConfig>(getCachedStoreLabelPrinters())
const printerName = ref('')
const isPrinterConnected = ref(false)
const isAutoConnecting = ref(false)
const availablePrinters = ref<ScannedPrinterDisplayItem[]>([])
const showPrinterList = ref(false)
const showRenameModal = ref(false)
const renameTargetBluetoothName = ref('')
const renameDraft = ref('')
const savingAlias = ref(false)
let stopDisconnectWatch: (() => void) | null = null

const boundPrinter = computed(() => storePrintersConfig.value[PRINTER_SLOT])
const isRenamingCurrentBoundPrinter = computed(
  () =>
    Boolean(boundPrinter.value) &&
    isSameBluetoothName(
      boundPrinter.value?.bluetoothName,
      renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName,
    ),
)
const renameModalTitle = computed(() =>
  isRenamingCurrentBoundPrinter.value
    ? '命名「分装区小标签机」'
    : '命名标签打印机',
)
const printerDisplayText = computed(() => {
  if (isPrinterConnected.value) {
    const alias =
      boundPrinter.value?.alias ||
      formatPrinterDisplayName(printerName.value, storePrintersConfig.value) ||
      '已连接'
    return `${alias}（已连接）`
  }
  if (isAutoConnecting.value && boundPrinter.value) {
    return `${boundPrinter.value.alias}（连接中…）`
  }
  if (boundPrinter.value) {
    return `${boundPrinter.value.alias}（未连接）`
  }
  return '未绑定 40×60mm 打印机'
})

const printOrderMode = ref<'by_item' | 'by_set'>('by_item')

const hasMultiSet = computed(() =>
  labels.value.some((label) => (label.setTotal || label.bagTotal || 1) > 1),
)

const orderedLabelEntries = computed(() => {
  const entries = labels.value.map((label, originalIndex) => ({ label, originalIndex }))
  if (!hasMultiSet.value || printOrderMode.value === 'by_item') {
    return entries
  }
  const coverEntries = entries.filter((e) => e.label.labelType === 'SET_COVER')
  const itemEntries = entries.filter((e) => e.label.labelType !== 'SET_COVER')
  const maxSet = entries.reduce(
    (max, e) => Math.max(max, Math.max(1, e.label.setTotal || e.label.bagTotal || 1)),
    1,
  )
  const grouped: typeof entries = []
  for (let s = 1; s <= maxSet; s += 1) {
    grouped.push(
      ...coverEntries.filter((e) => (e.label.setIndex || e.label.bagIndex || 1) === s),
    )
    grouped.push(
      ...itemEntries.filter((e) => (e.label.setIndex || e.label.bagIndex || 1) === s),
    )
  }
  return grouped
})

function setPrintOrderMode(mode: 'by_item' | 'by_set') {
  printOrderMode.value = mode
}

const printedCount = computed(
  () => printStates.value.filter((state) => state === 'done').length,
)

const summarySubText = computed(() => {
  const who = [brandName.value, receiverName.value].filter(Boolean).join(' · ')
  const coverCount = labels.value.filter((l) => l.labelType === 'SET_COVER').length
  const itemCount = labels.value.length - coverCount
  const countDesc =
    coverCount > 0
      ? `${itemCount} 张小袋 + ${coverCount} 张外袋套装封面`
      : '每袋 1 张标签'
  return who ? `${who} · ${countDesc}` : countDesc
})

/** 还没打的（含上次打失败的）按当前出纸顺序排列 */
const pendingIndexes = computed(() =>
  orderedLabelEntries.value
    .map((entry) => entry.originalIndex)
    .filter((index) => printStates.value[index] !== 'done'),
)

const printAllButtonText = computed(() => {
  if (labels.value.length === 0) return '全部打印'
  if (printedCount.value === 0) return '全部打印'
  if (pendingIndexes.value.length === 0) return '重新全部打印'
  return `继续打印剩下的 ${pendingIndexes.value.length} 张`
})

const PRINT_STATE_TEXT: Record<LabelPrintState, string> = {
  idle: '未打印',
  printing: '打印中…',
  done: '已打印',
  failed: '打印失败',
}

function stateText(index: number) {
  return PRINT_STATE_TEXT[printStates.value[index] || 'idle']
}

function stateClass(index: number) {
  return `label-state--${printStates.value[index] || 'idle'}`
}

function setPrintState(index: number, state: LabelPrintState) {
  const next = printStates.value.slice()
  next[index] = state
  printStates.value = next
  // 按内容指纹（revisionKey）落盘：换补剂后只有新换的那几张变回未打印，其余保持已打印，省纸不漏打。
  const stateMap: Record<string, LabelPrintState> = {}
  const persisted = next.map((item, idx) => {
    const clean: LabelPrintState = item === 'printing' ? 'idle' : item
    const label = labels.value[idx]
    if (label) {
      stateMap[labelStateKey(label, idx)] = clean
    }
    return clean
  })
  uni.setStorageSync(printMapStorageKey.value, stateMap)
  uni.setStorageSync(printStorageKey.value, persisted)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function extractDetail(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  const errMsg = (error as { errMsg?: unknown })?.errMsg
  if (typeof errMsg === 'string' && errMsg) return errMsg
  return ''
}

/* ============================ 加载 ============================ */

async function fetchLabels() {
  if (!orderId.value) {
    loadError.value = '缺少订单参数，请从补剂订单详情页进入'
    return
  }

  loading.value = true
  loadError.value = ''
  clearPreviewFiles()

  try {
    const res = await staffSupplementOrderApi.labelImages(orderId.value)
    if (res.code === 0 && res.data) {
      orderNo.value = res.data.orderNo || ''
      brandName.value = res.data.brandName || ''
      receiverName.value = res.data.receiverName || ''
      labels.value = res.data.labels || []
      const savedMap = uni.getStorageSync(printMapStorageKey.value)
      if (savedMap && typeof savedMap === 'object' && !Array.isArray(savedMap)) {
        printStates.value = labels.value.map((label, idx) => {
          const hit = (savedMap as Record<string, LabelPrintState>)[labelStateKey(label, idx)]
          return hit === 'done' || hit === 'failed' ? hit : 'idle'
        })
      } else {
        const savedStates = uni.getStorageSync(printStorageKey.value)
        printStates.value =
          Array.isArray(savedStates) && savedStates.length === labels.value.length
            ? labels.value.map((label, idx) =>
                label.adjusted ? 'idle' : ((savedStates[idx] as LabelPrintState) || 'idle'),
              )
            : labels.value.map(() => 'idle' as LabelPrintState)
      }
      buildPreviewSrcs()

      // 单张图缺了不阻断整页（能打的先打），但要说清楚是哪几张缺了
      const missing = labels.value.filter((label) => !label.imageBase64).length
      if (missing > 0) {
        uni.showToast({ title: `有 ${missing} 张图片没生成出来`, icon: 'none' })
      }
    } else {
      loadError.value = res.message || '标签图片加载失败，请重试'
    }
  } catch (error) {
    console.error('[SupplementLabels] 标签图片加载失败:', error)
    loadError.value = describeLabelLoadError(error)
  } finally {
    loading.value = false
  }
}

/**
 * base64 先落成临时文件再交给 <image>：跟鲜食打印页一个做法。
 * 长列表里直接塞几十 KB 的 data URI 会被反复解码，落成文件只解一次；
 * 离开页面还能按路径统一删掉，不占小程序用户目录。
 * 真机上写文件极少失败，失败了退回 data URI，至少保证还能看。
 */
function buildPreviewSrcs() {
  const dir = previewDir()
  // 拿不到可写目录或文件系统就用 data URI 兜底，预览不能因为环境差异变空白
  let fs: any = null
  if (dir) {
    try {
      fs = uni.getFileSystemManager()
    } catch (error) {
      fs = null
    }
  }

  const srcs: string[] = []
  for (let index = 0; index < labels.value.length; index++) {
    const base64 = labels.value[index].imageBase64 || ''
    if (!base64) {
      srcs.push('')
      continue
    }
    if (!dir || !fs) {
      srcs.push(`data:image/png;base64,${base64}`)
      continue
    }

    const filePath = `${dir}/supplement_label_${index}.png`
    try {
      fs.writeFileSync(filePath, base64, 'base64')
      srcs.push(filePath)
    } catch (error) {
      console.error('[SupplementLabels] 预览临时文件写入失败，改用 base64 预览:', error)
      srcs.push(`data:image/png;base64,${base64}`)
    }
  }

  previewSrcs.value = srcs
}

function previewDir(): string {
  // 非微信端（比如 H5 里调试）没有 wx.env，返回空串让调用方走 base64 兜底
  try {
    const env = typeof wx !== 'undefined' ? (wx as any).env : undefined
    return typeof env?.USER_DATA_PATH === 'string' ? env.USER_DATA_PATH : ''
  } catch (error) {
    return ''
  }
}

function clearPreviewFiles() {
  const files = previewSrcs.value
  previewSrcs.value = []
  if (files.length === 0) return

  let fs: any = null
  try {
    fs = uni.getFileSystemManager()
  } catch (error) {
    return
  }

  for (const src of files) {
    if (!src || src.startsWith('data:')) continue
    try {
      fs.unlinkSync(src)
    } catch (error) {
      // 文件可能已被系统清掉，删不掉不影响使用
    }
  }
}

/* ============================ 打印机 ============================ */

async function autoConnectPrinter() {
  // 全店共享 40×60mm 小标签机配置：进页面自动连上对应那台机器
  isAutoConnecting.value = true
  try {
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true })
    const connected = await jcPrinter.autoConnect()
    isPrinterConnected.value = connected
    printerName.value = connected ? jcPrinter.getConnName() : ''
  } catch (error) {
    isPrinterConnected.value = false
    printerName.value = ''
    console.error('[SupplementLabels] 自动连接打印机失败:', error)
  } finally {
    isAutoConnecting.value = false
  }
}

async function reconnectBoundPrinter() {
  if (!boundPrinter.value) {
    await connectPrinter()
    return
  }
  const ok = await jcPrinter.connect(boundPrinter.value.bluetoothName)
  isPrinterConnected.value = ok
  if (ok) {
    printerName.value = jcPrinter.getConnName() || boundPrinter.value.bluetoothName
  } else {
    printerName.value = ''
    uni.showModal({
      title: '未连上打印机',
      content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
      showCancel: false,
      confirmText: '知道了',
    })
  }
}

async function connectPrinter() {
  try {
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true })
    // 直接搜索：蓝牙初始化交给 SDK，提前调蓝牙接口反而报 not init
    const printers = await jcPrinter.scanPrinter()

    if (printers.length === 0) {
      showPairingGuide()
      return
    }

    const decorated = decorateScannedPrinters(
      printers,
      PRINTER_SLOT,
      storePrintersConfig.value,
    )
    availablePrinters.value = decorated

    if (decorated.length === 1 && !decorated[0].isOtherSlot) {
      await selectPrinter(decorated[0])
      return
    }

    showPrinterList.value = true
  } catch (error) {
    console.error('[SupplementLabels] 连接打印机失败:', error)
    const message = extractDetail(error)
    if (/bluetooth|蓝牙|permission|auth/i.test(message)) {
      uni.showModal({
        title: '蓝牙权限未开启',
        content: '请确保：\n1. 手机蓝牙已开启\n2. 微信有蓝牙使用权限\n\n设置路径：\n微信 → 我 → 设置 → 通用 → 蓝牙',
        showCancel: false,
      })
    } else {
      uni.showToast({ title: '连接失败，请重试', icon: 'none' })
    }
  }
}

function closePrinterList() {
  showPrinterList.value = false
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
    })
  })
}

async function selectPrinter(printer: ScannedPrinterDisplayItem) {
  closePrinterList()
  if (printer.isOtherSlot) {
    const confirmed = await confirmCrossSlotRebind(printer)
    if (!confirmed) return
  }
  const prevBluetoothName = boundPrinter.value?.bluetoothName || ''
  const success = await jcPrinter.connect(printer.name)
  isPrinterConnected.value = success
  if (success) {
    printerName.value = jcPrinter.getConnName() || printer.name
    const isNewBinding = !isSameBluetoothName(prevBluetoothName, printer.name)
    try {
      storePrintersConfig.value = await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
        bluetoothName: printer.name,
        deviceId: printer.deviceId || null,
      })
      if (isNewBinding && !printer.hasCustomAlias) {
        openRenameModal()
      } else if (isNewBinding) {
        uni.showToast({
          title: `已绑定「${boundPrinter.value?.alias || printer.displayName}」`,
          icon: 'success',
        })
      }
    } catch {
      uni.showToast({ title: '已连接，但同步全店配置失败', icon: 'none' })
    }
  } else {
    printerName.value = ''
    uni.showToast({ title: '连接失败，请重试', icon: 'none' })
  }
}

function openRenameModal() {
  renameTargetBluetoothName.value =
    boundPrinter.value?.bluetoothName || printerName.value || ''
  renameDraft.value =
    boundPrinter.value?.alias || LABEL_PRINTER_SLOT_META[PRINTER_SLOT].defaultAlias
  showRenameModal.value = true
}

function openRenameForPrinter(printer: ScannedPrinterDisplayItem) {
  renameTargetBluetoothName.value = printer.name
  renameDraft.value = printer.hasCustomAlias ? printer.displayName : ''
  showRenameModal.value = true
}

function closeRenameModal() {
  if (savingAlias.value) return
  showRenameModal.value = false
  renameTargetBluetoothName.value = ''
}

async function savePrinterAlias() {
  const nextAlias = renameDraft.value.trim()
  if (!nextAlias) {
    uni.showToast({ title: '请输入打印机名称', icon: 'none' })
    return
  }
  const targetBluetoothName =
    renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName || ''
  savingAlias.value = true
  try {
    storePrintersConfig.value = targetBluetoothName
      ? await saveStoreLabelPrinterAlias(targetBluetoothName, nextAlias)
      : await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
          alias: nextAlias,
        })
    if (availablePrinters.value.length > 0) {
      availablePrinters.value = decorateScannedPrinters(
        availablePrinters.value.map((item) => item.raw),
        PRINTER_SLOT,
        storePrintersConfig.value,
      )
    }
    showRenameModal.value = false
    renameTargetBluetoothName.value = ''
    uni.showToast({ title: '已命名并全店同步', icon: 'success' })
  } catch (err: any) {
    uni.showToast({ title: err?.message || '保存名称失败', icon: 'none' })
  } finally {
    savingAlias.value = false
  }
}

function handleUnbindPrinter() {
  if (!boundPrinter.value || savingAlias.value) return
  uni.showModal({
    title: '解除绑定？',
    content: `确定解除「${boundPrinter.value.alias}」与 40×60mm 小标签（补剂/盘点）的绑定吗？解除后全店手机将不再自动连接它。`,
    confirmText: '解除绑定',
    cancelText: '取消',
    success: async (res) => {
      if (!res.confirm) return
      savingAlias.value = true
      try {
        storePrintersConfig.value = await clearStoreLabelPrinterSlot(PRINTER_SLOT)
        jcPrinter.disconnect()
        isPrinterConnected.value = false
        printerName.value = ''
        showRenameModal.value = false
        uni.showToast({ title: '已解除绑定', icon: 'success' })
      } catch (err: any) {
        uni.showToast({ title: err?.message || '解除失败', icon: 'none' })
      } finally {
        savingAlias.value = false
      }
    },
  })
}

function showPairingGuide() {
  uni.showModal({
    title: '没搜到打印机',
    content: '按顺序检查：\n1. 打印机已开机（绿灯常亮）\n2. 打印机在配对状态（绿灯快闪）\n3. 手机蓝牙已打开，距离 2 米以内\n4. 打印机没被别的手机/电脑连着',
    confirmText: '重新搜索',
    cancelText: '取消',
    success: (res) => {
      if (res.confirm) void connectPrinter()
    },
  })
}

/* ============================ 打印 ============================ */

async function ensurePrinter(): Promise<boolean> {
  if (jcPrinter.isConnectedPrinter()) return true
  if (boundPrinter.value) {
    await autoConnectPrinter()
    if (jcPrinter.isConnectedPrinter()) return true
  }
  uni.showModal({
    title: '打印机未连接',
    content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
    showCancel: false,
    confirmText: '知道了',
  })
  return false
}

async function recordPrinted(indexes: number[]) {
  const ids = indexes
    .map((index) => labels.value[index]?.labelId)
    .filter((value): value is string => Boolean(value))
  if (ids.length === 0) return
  try {
    await staffSupplementOrderApi.recordLabelsPrinted(orderId.value, ids)
  } catch {
    // 留痕失败不影响已经打出来的纸
  }
}

async function handlePrintAll() {
  if (printing.value || labels.value.length === 0) return
  if (!(await ensurePrinter())) return

  const pending = pendingIndexes.value

  // 全打过了就明说，别让人以为按钮坏了；要整批重打也留一个出口
  if (pending.length === 0) {
    uni.showModal({
      title: '已经都打印过了',
      content: `这 ${labels.value.length} 张都打过一遍了。要整批再打一次吗？（只是贴坏单张的话，用那张的「补打这一张」更省纸）`,
      confirmText: '整批重打',
      success: (res) => {
        if (res.confirm) {
          void runPrintQueue(orderedLabelEntries.value.map((entry) => entry.originalIndex))
        }
      },
    })
    return
  }

  uni.showModal({
    title: '全部打印',
    content: `本次按顺序打印 ${pending.length} 张${pending.length < labels.value.length ? '（已打印过的会跳过）' : ''}。\n每张内容不同，会一张一张出纸，中途别退页面。`,
    confirmText: '开始打印',
    success: (res) => {
      if (res.confirm) void runPrintQueue(pending)
    },
  })
}

async function runPrintQueue(indexes: number[]) {
  if (printing.value || indexes.length === 0) return
  printing.value = true

  try {
    const posByOriginal = new Map<number, number>()
    orderedLabelEntries.value.forEach((entry, pos) => {
      posByOriginal.set(entry.originalIndex, pos)
    })

    for (let cursor = 0; cursor < indexes.length; cursor++) {
      const index = indexes[cursor]
      const displayPos = posByOriginal.get(index) ?? cursor
      // 进度按当前屏幕展示顺序报号，确保「按套成组打」时眼见第几张、提示就报第几张
      const failure = await printOne(
        index,
        buildPrintProgressTitle(displayPos, labels.value.length),
        displayPos,
      )

      if (failure) {
        // 中断：后面的先不打，把原因说清楚，处理完再点「全部打印」会从没打的接着打
        showPrintFailure(failure, indexes.length - cursor - 1)
        return
      }

      // 两张之间停一下：上一个任务没吐完就发下一个，精臣 SDK 会报"SDK忙"
      if (cursor < indexes.length - 1) await sleep(PRINT_GAP_MS)
    }

    uni.hideLoading()
    await recordPrinted(indexes)
    uni.showToast({ title: `已打印 ${indexes.length} 张`, icon: 'success' })
  } finally {
    printing.value = false
    uni.hideLoading()
  }
}

async function handleReprint(index: number, displayPos?: number) {
  if (printing.value) return
  if (!(await ensurePrinter())) return
  const resolvedPos =
    typeof displayPos === 'number'
      ? displayPos
      : Math.max(
          0,
          orderedLabelEntries.value.findIndex((entry) => entry.originalIndex === index),
        )
  void runSingleReprint(index, resolvedPos)
}

async function runSingleReprint(index: number, displayPos: number) {
  printing.value = true
  try {
    const failure = await printOne(
      index,
      `补打中 ${displayPos + 1}/${labels.value.length}`,
      displayPos,
    )
    if (failure) {
      showPrintFailure(failure, 0)
      return
    }
    uni.hideLoading()
    await recordPrinted([index])
    uni.showToast({ title: `第 ${displayPos + 1} 张已补打`, icon: 'success' })
  } finally {
    printing.value = false
    uni.hideLoading()
  }
}

/**
 * 打一张，失败时返回"哪种失败"。
 *
 * count 固定传 1：每张标签内容不同（第几袋/共几袋），
 * count 是"同一张打几份"的意思，合并传只会打出重复内容的纸。
 */
async function printOne(
  index: number,
  progressTitle: string,
  displayPos = index,
): Promise<LabelPrintFailure | null> {
  const label = labels.value[index]

  // 后端没给这张出图属于"图片生成失败"，跟打印机无关，别让人去折腾打印机
  if (!label?.imageBase64) {
    setPrintState(index, 'failed')
    return describeLabelPrintFailure('image-missing', displayPos, labels.value.length)
  }

  if (!jcPrinter.isConnectedPrinter()) {
    return describeLabelPrintFailure('not-connected', displayPos, labels.value.length)
  }

  setPrintState(index, 'printing')
  // 先 hide 再 show：微信的 showLoading 重复调用不保证刷新文案，
  // 不这么做进度就会一直停在「打印中 1/12」
  uni.hideLoading()
  uni.showLoading({ title: progressTitle, mask: true })

  const startedAt = Date.now()
  try {
    await jcPrinter.printLabelFromImage(label.imageBase64, 1, CANVAS_ID, componentProxy.value)

    // jcing-printer 的 20 秒兜底超时是 resolve 而不是 reject（不让人卡在转圈里），
    // 所以超时只能靠耗时认出来
    const kind = classifyLabelPrintError(null, Date.now() - startedAt)
    if (kind === 'timeout') {
      setPrintState(index, 'failed')
      return describeLabelPrintFailure('timeout', displayPos, labels.value.length)
    }

    setPrintState(index, 'done')
    return null
  } catch (error) {
    console.error('[SupplementLabels] 打印失败:', error)
    setPrintState(index, 'failed')
    const kind = classifyLabelPrintError(error, Date.now() - startedAt)
    return describeLabelPrintFailure(kind, displayPos, labels.value.length, extractDetail(error))
  }
}

function showPrintFailure(failure: LabelPrintFailure, remaining: number) {
  uni.hideLoading()
  const blocks = [
    failure.hint,
    remaining > 0 ? `后面还有 ${remaining} 张没打，处理完点「全部打印」会接着打。` : '',
    failure.detail ? `技术信息：${failure.detail}` : '',
  ].filter(Boolean)

  uni.showModal({
    title: failure.title,
    content: blocks.join('\n\n'),
    showCancel: false,
    confirmText: '知道了',
  })
}

/* ============================ 导航 ============================ */

function goBack() {
  uni.navigateBack()
}

onLoad((options) => {
  const info = uni.getSystemInfoSync()
  statusBarHeight.value = info.statusBarHeight || 0
  orderId.value = (options?.id as string) || ''
  void fetchLabels()
})

onReady(() => {
  stopDisconnectWatch = jcPrinter.onDisconnect(() => {
    isPrinterConnected.value = false
    printerName.value = ''
  })
  // 页面渲染完再自动连：打印前组件代理和 canvas 都已就位
  void autoConnectPrinter()
})

onUnload(() => {
  if (stopDisconnectWatch) {
    stopDisconnectWatch()
    stopDisconnectWatch = null
  }
  // 退出打印页面自动释放蓝牙，不占用门店打印机
  jcPrinter.disconnect()
  isPrinterConnected.value = false
  printerName.value = ''
  clearPreviewFiles()
})
</script>

<style lang="scss" scoped>
.supplement-labels {
  min-height: 100vh;
  background-color: #f7f8f2;
  padding-bottom: 60rpx;
}

.header {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 100;
  background-color: #1e3a2f;
}

.nav-bar {
  display: flex;
  align-items: center;
  height: 88rpx;
  padding: 0 24rpx;
}

.back-btn {
  width: 60rpx;
  height: 60rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.back-icon {
  font-size: 40rpx;
  color: #fbfcf7;
}

.header-title {
  flex: 1;
  text-align: center;
  font-size: 34rpx;
  font-weight: 600;
  color: #fbfcf7;
}

.header-actions {
  width: 60rpx;
}

.order-strip {
  display: flex;
  align-items: center;
  padding: 0 32rpx 16rpx;
}

.order-strip-label {
  margin-right: 12rpx;
  font-size: 24rpx;
  color: #b08d4f;
}

.order-strip-no {
  font-size: 26rpx;
  color: #fbfcf7;
}

.header-spacer {
  height: 144rpx;
}

.state-block {
  padding: 120rpx 48rpx;
  text-align: center;
}

.state-title {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #26261f;
}

.state-error {
  display: block;
  margin-top: 20rpx;
  font-size: 28rpx;
  line-height: 1.6;
  color: #a97c33;
}

.state-hint {
  display: block;
  margin-top: 16rpx;
  font-size: 25rpx;
  line-height: 1.6;
  color: #968f6d;
}

.state-actions {
  margin-top: 32rpx;
}

.card {
  margin: 24rpx;
  padding: 24rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
}

.summary-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.summary-main {
  flex: 1;
}

.summary-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.summary-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #968f6d;
}

.summary-printed {
  font-size: 24rpx;
  color: #a97c33;
}

.printer-zone-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.printer-zone-pill {
  font-size: 21rpx;
  color: #1e3a2f;
  background-color: #eef1e2;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
}

.printer-zone-id {
  font-size: 21rpx;
  color: #8c8568;
}

.printer-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  margin-bottom: 20rpx;
}

.printer-label {
  width: 96rpx;
  font-size: 26rpx;
  color: #968f6d;
  flex-shrink: 0;
}

.printer-name-box {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.printer-dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background-color: #c7c3b2;
  flex-shrink: 0;
}

.printer-dot--on {
  background-color: #2f7d4d;
}

.printer-dot--wait {
  background-color: #c68d2e;
}

.printer-name {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
  word-break: break-all;
}

.printer-name--off {
  color: #a97c33;
  font-weight: 500;
}

.printer-btns {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
}

.link-btn {
  padding: 0 18rpx;
  height: 58rpx;
  line-height: 58rpx;
  border: none;
  border-radius: 10rpx;
  background-color: #f2f4ea;
  color: #2b5040;
  font-size: 24rpx;
  margin: 0;
}

.printer-list-inline {
  margin-bottom: 20rpx;
  border-radius: 12rpx;
  background-color: #f7f8f2;
  overflow: hidden;
}

.printer-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 20rpx;
  border-bottom: 1rpx solid #ecefe2;
}

.printer-list-title {
  font-size: 23rpx;
  color: #6b6653;
}

.close-btn {
  font-size: 40rpx;
  line-height: 1;
  color: #6b6653;
}

.printer-list {
  max-height: 300px;
}

.printer-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 24rpx;
  border-top: 1rpx solid #e5e8d4;
}

.printer-info {
  flex: 1;
}

.printer-item-name {
  font-size: 28rpx;
  color: #26261f;
}

.printer-item-id {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #968f6d;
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
  color: #2b5040;
  background: #edf4ef;
  border-radius: 999rpx;
  border: none;
}

.printer-item-rename-btn::after {
  border: none;
}

.select-icon {
  font-size: 28rpx;
  color: #2b5040;
}

.primary-btn {
  margin-top: 24rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 12rpx;
  background-color: #1e3a2f;
  color: #fbfcf7;
  font-size: 30rpx;
}

.primary-btn[disabled] {
  opacity: 0.6;
}

.secondary-btn {
  margin-top: 20rpx;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 12rpx;
  background-color: #f2f4ea;
  color: #2b5040;
  font-size: 28rpx;
}

.secondary-btn[disabled] {
  opacity: 0.6;
}

.state-actions .secondary-btn {
  margin-top: 16rpx;
}

.action-hint {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #968f6d;
}

.label-list {
  padding: 0 24rpx;
}

.label-card {
  margin-bottom: 24rpx;
  padding: 24rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
}

.label-foot {
  display: flex;
  align-items: center;
  margin-top: 16rpx;
}

.label-index {
  flex: 1;
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
}

.label-reprint {
  margin: 0 0 0 16rpx;
  height: 64rpx;
  line-height: 64rpx;
  padding: 0 24rpx;
  font-size: 24rpx;
}

.label-state {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
}

.label-state--idle {
  background-color: #f2f4ea;
  color: #968f6d;
}

.label-state--printing {
  background-color: #eef3ea;
  color: #2b5040;
}

.label-state--done {
  background-color: #eef3ea;
  color: #2b5040;
}

.label-state--failed {
  background-color: #fdf4e3;
  color: #a97c33;
}

.print-order-switch {
  display: flex;
  margin-top: 16rpx;
  border: 1rpx solid #dce2d2;
  border-radius: 10rpx;
  overflow: hidden;
}

.print-order-option {
  flex: 1;
  text-align: center;
  padding: 14rpx 8rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #4a554c;
  background-color: #f7f8f2;
}

.print-order-option--active {
  color: #ffffff;
  background-color: #1e3a2f;
}

.label-card--cover {
  border: 2rpx solid #1e3a2f;
}

.label-cover-pill {
  margin-right: 10rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  background-color: #1e3a2f;
  color: #f2dfb5;
}

.label-set-pill {
  margin-right: 10rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
  background-color: #eef3ea;
  color: #1e3a2f;
}

.label-adjusted-pill {
  margin-right: 12rpx;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 21rpx;
  font-weight: 600;
  background-color: #fdf4e3;
  color: #a97c33;
}

.label-image {
  width: 100%;
  border-radius: 12rpx;
  background-color: #f7f8f2;
}

.label-image-missing {
  padding: 80rpx 24rpx;
  border-radius: 12rpx;
  border: 1rpx dashed #d8bc85;
  text-align: center;
}

.label-image-missing-text {
  font-size: 26rpx;
  color: #a97c33;
}
.printer-item-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.printer-slot-badge {
  font-size: 20rpx;
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background-color: #e6f2eb;
  color: #1e6b3b;
}

.printer-slot-badge--warn {
  background-color: #fdf0dd;
  color: #a15c13;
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
