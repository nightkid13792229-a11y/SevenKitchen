<template>
  <view class="page">
    <view v-if="loading && !order" class="state-box">
      <text>加载定制单详情...</text>
    </view>

    <view v-else-if="!order" class="state-box">
      <text>未找到该定制单</text>
      <button class="retry-btn" @tap="loadDetail">重新加载</button>
    </view>

    <template v-else>
      <!-- 状态总览卡片 -->
      <view class="card hero-card">
        <view class="hero-head">
          <text class="hero-status">{{ displayStatusLabel }}</text>
          <text v-if="order.isSelfUse" class="badge badge--self-use">自用</text>
          <text v-if="order.isGift" class="badge badge--gift">0 元赠送单</text>
        </view>
        <text v-if="order.isSelfUse" class="self-use-hint">
          交付即自动完成（内部自用）
        </text>
        <text class="hero-order-no">订单号：{{ order.orderId }}</text>
        <view class="hero-meta-row">
          <text v-if="order.scheduledDate" class="hero-meta">排期日：{{ formatDate(order.scheduledDate) }}</text>
          <text v-if="order.estimatedDeliveryDate" class="hero-meta">
            预计交付：{{ formatDate(order.estimatedDeliveryDate) }}
          </text>
          <text class="hero-meta">份数：{{ order.recipeQuantity || 1 }} 份</text>
        </view>

        <!-- 微信退款处理中硬锁提示 -->
        <view v-if="isRefundProcessing" class="refund-processing-bar">
          <text class="refund-processing-text">退款处理中 · 到账后自动取消（期间禁止开始制作与交付）</text>
        </view>

        <!-- 仅管理员可见金额汇总（员工只读且隐藏金额） -->
        <view v-if="isAdmin" class="amount-strip">
          <view class="amount-item">
            <text class="amount-label">实收金额</text>
            <text class="amount-value">¥{{ formatMoney(paidAmount) }}</text>
          </view>
          <view class="amount-item">
            <text class="amount-label">收款渠道</text>
            <text class="amount-value amount-value--sub">{{ paymentChannelLabel }}</text>
          </view>
          <view v-if="totalOfflineRefunded > 0" class="amount-item">
            <text class="amount-label">线下已退</text>
            <text class="amount-value amount-value--danger">-¥{{ formatMoney(totalOfflineRefunded) }}</text>
          </view>
        </view>
      </view>

      <!-- 管理员主推进动作区 -->
      <view v-if="isAdmin && (order.status === 'PENDING_PAYMENT' || order.status === 'PAID')" class="card action-card">
        <button
          v-if="order.status === 'PENDING_PAYMENT'"
          class="primary-btn"
          :class="{ 'primary-btn--disabled': submitting }"
          :disabled="submitting"
          @tap="openConfirmPayDrawer"
        >
          确认收款
        </button>
        <button
          v-if="order.status === 'PAID'"
          class="primary-btn"
          :class="{ 'primary-btn--disabled': submitting || isRefundProcessing }"
          :disabled="submitting || isRefundProcessing"
          @tap="handleStartMaking"
        >
          {{ isRefundProcessing ? '退款处理中禁止开始制作' : '开始制作' }}
        </button>
      </view>

      <!-- 顾客与狗狗信息 -->
      <view class="card">
        <view class="card-title">顾客与狗狗信息</view>
        <view class="info-row">
          <text class="info-label">顾客</text>
          <text class="info-val">{{ order.customer?.nickname || '未命名顾客' }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">狗狗</text>
          <text class="info-val">
            {{ order.dog?.name || '--' }}
            <text v-if="order.dog?.breedName"> · {{ order.dog.breedName }}</text>
            <text v-if="order.dog?.currentWeightKg"> · {{ order.dog.currentWeightKg }}kg</text>
          </text>
        </view>
        <view class="quick-links">
          <text v-if="order.dog?.id" class="quick-link" @tap="openDogProfile">查看狗狗档案 ›</text>
          <text v-if="deliveredRecipeBizId" class="quick-link" @tap="openDeliveredRecipe">
            查看已交付食谱 ›
          </text>
        </view>
      </view>

      <!-- 定制需求与健康信息 -->
      <view class="card">
        <view class="card-title">定制需求与健康信息</view>
        <view class="info-row">
          <text class="info-label">定制目标</text>
          <text class="info-val">{{ displayTargetGoal }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">过敏情况</text>
          <text class="info-val">{{ allergySummary }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">病史 / 备注</text>
          <text class="info-val">{{ healthNotesSummary }}</text>
        </view>
      </view>

      <!-- 进行中售后提示 -->
      <view v-if="openAftersales.length > 0" class="card">
        <view class="card-title">进行中售后（{{ openAftersales.length }}）</view>
        <view v-for="item in openAftersales" :key="item.id" class="aftersale-row">
          <text class="aftersale-reason">{{ item.description || item.reason || '售后处理中' }}</text>
        </view>
      </view>

      <!-- 管理员 · 仅登记线下退款（2A：不改订单状态，适用于线下收款单锁死阶段或已交付） -->
      <view v-if="isAdmin && canShowStandaloneOfflineRefund" class="card">
        <view class="card-head-row">
          <text class="card-title">线下退款登记（仅记账）</text>
          <text class="card-sub">不改订单状态</text>
        </view>
        <view class="offline-summary-row">
          <text>已退 ¥{{ formatMoney(offlineRefundData?.totalRefunded ?? 0) }}</text>
          <text class="sep"> / </text>
          <text>实收 ¥{{ formatMoney(offlineRefundData?.paidAmount ?? paidAmount) }}</text>
        </view>

        <view v-if="offlineRefundItems.length > 0" class="offline-list">
          <view v-for="rec in offlineRefundItems" :key="rec.id" class="offline-row">
            <view class="offline-row-main">
              <text class="offline-amount" :class="{ voided: Boolean(rec.voidedAt) }">
                -¥{{ formatMoney(rec.amount) }}
              </text>
              <text class="offline-meta">{{ rec.refundedAt }} · {{ methodLabel(rec.method) }}</text>
              <text v-if="rec.note" class="offline-note">{{ rec.note }}</text>
              <text v-if="rec.voidedAt" class="offline-void-tag">已作废：{{ rec.voidReason }}</text>
            </view>
            <text
              v-if="!rec.voidedAt"
              class="void-link"
              @tap="handleVoidOfflineRefund(rec.id)"
            >
              作废
            </text>
          </view>
        </view>
        <view v-else class="empty-tip">暂无仅记账线下退款记录</view>

        <button
          class="secondary-btn"
          :disabled="(offlineRefundData?.remaining ?? paidAmount) <= 0"
          @tap="openStandaloneRefundDrawer"
        >
          {{ (offlineRefundData?.remaining ?? paidAmount) > 0 ? '登记线下退款（仅记账）' : '已退满实收金额' }}
        </button>
      </view>

      <!-- 管理员底部危险区（仅 ADMIN 可见） -->
      <view v-if="isAdmin && order.status !== 'CANCELLED'" class="danger-section">
        <button
          v-if="canAdminCancel && !isRefundProcessing"
          class="danger-cancel-btn"
          :disabled="submitting"
          @tap="openCancelDrawer"
        >
          {{ cancelButtonLabel }}
        </button>
        <view v-else-if="cancelLockNotice" class="lock-notice-box">
          <text class="lock-notice-text">{{ cancelLockNotice }}</text>
        </view>
      </view>
    </template>

    <!-- 管理员确认收款抽屉（强制选择线下收款渠道写入 paymentChannel） -->
    <view v-if="confirmPayVisible" class="modal-mask" @tap="confirmPayVisible = false">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">确认线下收款</view>
        <text class="form-label">收款渠道</text>
        <view class="chips-row">
          <text
            v-for="opt in OFFLINE_PAY_CHANNELS"
            :key="opt.value"
            class="chip"
            :class="{ 'chip--on': confirmPayChannel === opt.value }"
            @tap="selectConfirmPayChannel(opt.value)"
          >
            {{ opt.label }}
          </text>
        </view>
        <text class="form-label">收款账户</text>
        <AccountPicker v-model="confirmPayAccount" />
        <button
          class="primary-btn"
          :class="{ 'primary-btn--disabled': submitting }"
          :disabled="submitting"
          @tap="submitConfirmPayment"
        >
          {{ submitting ? '提交中...' : '确认收款' }}
        </button>
        <button class="ghost-btn" :disabled="submitting" @tap="confirmPayVisible = false">
          取消
        </button>
      </view>
    </view>

    <!-- 2A 仅记账线下退款抽屉 -->
    <view v-if="standaloneRefundVisible" class="modal-mask" @tap="standaloneRefundVisible = false">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">登记线下退款（仅记账）</view>
        <text class="form-hint">仅作财务退款记账，不会修改当前订单状态。</text>
        <text class="form-label">退款金额（最多可退 ¥{{ formatMoney(offlineRefundData?.remaining ?? paidAmount) }}）</text>
        <input
          v-model="standaloneAmount"
          class="form-input"
          type="digit"
          placeholder="请输入退款金额"
        />
        <text class="form-label">退款方式</text>
        <view class="chips-row">
          <text
            v-for="opt in REFUND_METHOD_OPTIONS"
            :key="opt.value"
            class="chip"
            :class="{ 'chip--on': standaloneMethod === opt.value }"
            @tap="standaloneMethod = opt.value"
          >
            {{ opt.label }}
          </text>
        </view>
        <text class="form-label">出账账户</text>
        <AccountPicker v-model="standaloneAccount" />
        <text class="form-label">备注（选填）</text>
        <textarea
          v-model="standaloneNote"
          class="form-textarea"
          maxlength="200"
          placeholder="例如协商部分退款说明"
        />
        <button
          class="primary-btn"
          :class="{ 'primary-btn--disabled': submitting }"
          :disabled="submitting"
          @tap="submitStandaloneRefund"
        >
          {{ submitting ? '提交中...' : '确认登记' }}
        </button>
        <button class="ghost-btn" :disabled="submitting" @tap="standaloneRefundVisible = false">
          取消
        </button>
      </view>
    </view>

    <!-- 统一防误操作取消抽屉（方案 A） -->
    <AdminCancelOrderDrawer
      v-if="order"
      :visible="cancelDrawerVisible"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="submitting"
      @close="cancelDrawerVisible = false"
      @confirm="submitCancelOrder"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import AccountPicker from '../../components/finance/AccountPicker.vue'
import AdminCancelOrderDrawer, {
  type AdminCancelConfirmPayload,
  type AdminCancelPreview,
} from '../../components/order/AdminCancelOrderDrawer.vue'
import { getLastAccount } from '../../utils/finance-account'
import { CUSTOM_RECIPE_GOAL_SET, useOptionSet } from '../../utils/option-set'
import {
  staffCustomRecipeApi,
  type StaffCustomRecipeOfflineRefundList,
  type StaffCustomRecipeOrderDetail,
} from '../../api/staff-custom-recipe'

function getStoredUser(): { role?: string } | null {
  let stored = uni.getStorageSync('user')
  if (!stored || stored === '{}' || stored === '') {
    stored = uni.getStorageSync('userInfo')
  }
  if (typeof stored === 'string') {
    try {
      return JSON.parse(stored)
    } catch {
      return null
    }
  }
  return stored || null
}

const isAdmin = computed(() => getStoredUser()?.role === 'ADMIN')

const orderId = ref('')
const loading = ref(false)
const submitting = ref(false)
const order = ref<StaffCustomRecipeOrderDetail | null>(null)
const cancelPreview = ref<AdminCancelPreview | null>(null)
const cancelDrawerVisible = ref(false)
const offlineRefundData = ref<StaffCustomRecipeOfflineRefundList | null>(null)

const OFFLINE_PAY_CHANNELS = [
  { value: 'OFFLINE_WECHAT', label: '线下微信转账' },
  { value: 'OFFLINE_ALIPAY', label: '线下支付宝' },
  { value: 'OTHER', label: '其他线下渠道' },
] as const

const REFUND_METHOD_OPTIONS = [
  { value: 'WECHAT', label: '微信转账' },
  { value: 'ALIPAY', label: '支付宝' },
  { value: 'BANK', label: '银行卡' },
  { value: 'CASH', label: '现金' },
] as const

const confirmPayVisible = ref(false)
const confirmPayChannel = ref<'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER'>('OFFLINE_WECHAT')
const confirmPayAccount = ref<string>('PERSONAL_WECHAT')

const standaloneRefundVisible = ref(false)
const standaloneAmount = ref('')
const standaloneMethod = ref<'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'>('WECHAT')
const standaloneAccount = ref<string>('PERSONAL_WECHAT')
const standaloneNote = ref('')

const goalSet = useOptionSet(CUSTOM_RECIPE_GOAL_SET)
const { ensure: ensureGoalOptions, labelOf: goalLabel } = goalSet

const displayTargetGoal = computed(() => {
  if (order.value?.targetGoalLabel) return order.value.targetGoalLabel
  const code = String(order.value?.targetGoal || '').trim()
  if (!code) return '--'
  return goalLabel(code) || code
})

const deliveredRecipeBizId = computed(
  () =>
    order.value?.recipe?.recipeId ||
    order.value?.deliveredRecipes?.[0]?.recipeBizId ||
    '',
)

const displayStatusLabel = computed(() => {
  if (order.value?.renderable?.status?.label) return order.value.renderable.status.label
  if (order.value?.statusView?.label) return order.value.statusView.label
  const s = order.value?.status
  if (s === 'PENDING_PAYMENT') return '待付款'
  if (s === 'PAID') return '已付款'
  if (s === 'IN_PROGRESS') return '制作中'
  if (s === 'DELIVERED') return '已交付'
  if (s === 'COMPLETED') return '已完成'
  if (s === 'CANCELLED') return '已取消'
  return s || '--'
})

const paidAmount = computed(() => {
  if (!order.value || order.value.isGift || order.value.isSelfUse) return 0
  const actual = Number(order.value.actualPaidAmount)
  if (Number.isFinite(actual) && actual > 0) return actual
  const amount = Number(order.value.amount)
  return Number.isFinite(amount) ? amount : 0
})

const isOfflineOrder = computed(() => {
  const ch = String(order.value?.paymentChannel || '').toUpperCase()
  if (['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER'].includes(ch)) return true
  return (
    String(order.value?.orderSource || '').toUpperCase() === 'ASSISTED' &&
    Boolean(order.value?.paymentConfirmedAt)
  )
})

const paymentChannelLabel = computed(() => {
  if (order.value?.isSelfUse) return '内部自用（0 元）'
  if (order.value?.isGift) return '赠送单（0 元）'
  const ch = String(order.value?.paymentChannel || '').toUpperCase()
  if (ch === 'SELF_USE') return '内部自用（0 元）'
  if (ch === 'OFFLINE_WECHAT') return '线下微信转账'
  if (ch === 'OFFLINE_ALIPAY') return '线下支付宝'
  if (ch === 'OTHER') return '其他线下收款'
  if (ch === 'WECHAT_ONLINE') return '微信线上支付'
  return order.value?.paymentConfirmedAt ? '微信线上支付' : '未收款'
})

const isRefundProcessing = computed(() => {
  if (cancelPreview.value?.hasPendingRefund) return true
  const rs = String(order.value?.refundStatus || '').toUpperCase()
  return rs === 'PENDING' || rs === 'PROCESSING'
})

const canAdminCancel = computed(() => {
  if (!isAdmin.value || !order.value) return false
  if (cancelPreview.value) return cancelPreview.value.cancellable
  return order.value.status === 'PENDING_PAYMENT' || order.value.status === 'PAID'
})

const cancelButtonLabel = computed(() => {
  const s = cancelPreview.value?.scenario
  if (s === 'WECHAT_REFUND' || s === 'OFFLINE_REFUND') {
    return '取消订单（联动退款）'
  }
  return '取消订单'
})

const cancelLockNotice = computed(() => {
  if (!order.value || order.value.status === 'CANCELLED') return ''
  if (cancelPreview.value?.lockReason) return cancelPreview.value.lockReason
  const s = order.value.status
  if (s === 'IN_PROGRESS') {
    return '订单已进入制作中，不可直接取消；线上单请走售后退款审批，线下收款单请使用「登记线下退款（仅记账）」。'
  }
  if (s === 'DELIVERED' || s === 'COMPLETED') {
    return '食谱已交付或已完成，不可直接取消；如需退款请走售后退款申请或「登记线下退款（仅记账）」。'
  }
  return ''
})

const canShowStandaloneOfflineRefund = computed(() => {
  if (!order.value || !isOfflineOrder.value || order.value.isGift || order.value.isSelfUse) return false
  if (!order.value.paymentConfirmedAt) return false
  return ['IN_PROGRESS', 'DELIVERED', 'COMPLETED'].includes(order.value.status)
})

const offlineRefundItems = computed(() => offlineRefundData.value?.items ?? [])
const totalOfflineRefunded = computed(
  () => offlineRefundData.value?.totalRefunded ?? Number(order.value?.offlineRefundAmount ?? 0),
)

const openAftersales = computed(() =>
  (order.value?.openAftersales || []).filter(
    (item) =>
      item.status === 'PENDING' ||
      item.status === 'ACCEPTED' ||
      item.status === 'PROCESSING',
  ),
)

const allergySummary = computed(() => {
  if (order.value?.allergyText) return order.value.allergyText
  if (order.value?.allergies?.length) return order.value.allergies.join('、')
  return '无明确过敏记录'
})

const healthNotesSummary = computed(() => {
  const parts: string[] = []
  if (order.value?.medicalConditions?.length) {
    parts.push(order.value.medicalConditions.join('、'))
  }
  if (order.value?.additionalNotes) {
    parts.push(order.value.additionalNotes)
  }
  return parts.join('；') || '无补充备注'
})

const cancelOrderMeta = computed(() => ({
  orderNo: order.value?.orderId || '',
  typeLabel: '定制食谱订单',
  customerName: order.value?.customer?.nickname || '顾客',
  dogName: order.value?.dog?.name || '',
  statusLabel: displayStatusLabel.value,
}))

function formatMoney(v: number): string {
  const num = Number(v ?? 0)
  return Number.isFinite(num) ? num.toFixed(2) : '0.00'
}

function formatDate(v?: string | null): string {
  if (!v) return '--'
  return String(v).slice(0, 10)
}

function methodLabel(code: string): string {
  const found = REFUND_METHOD_OPTIONS.find((item) => item.value === code)
  return found ? found.label : code
}

async function loadDetail() {
  if (!orderId.value) return
  loading.value = true
  try {
    const res = await staffCustomRecipeApi.getDetail(orderId.value)
    if (res.code === 0 && res.data) {
      order.value = res.data
      if (isAdmin.value) {
        void loadCancelPreview()
        if (isOfflineOrder.value) {
          void loadOfflineRefunds()
        }
      }
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function loadCancelPreview() {
  if (!orderId.value || !isAdmin.value) return
  try {
    const res = await staffCustomRecipeApi.getCancelPreview(orderId.value)
    cancelPreview.value = res.code === 0 && res.data ? res.data : null
  } catch {
    cancelPreview.value = null
  }
}

async function loadOfflineRefunds() {
  if (!orderId.value || !isAdmin.value) return
  try {
    const res = await staffCustomRecipeApi.listOfflineRefunds(orderId.value)
    offlineRefundData.value = res.code === 0 && res.data ? res.data : null
  } catch {
    offlineRefundData.value = null
  }
}

function openConfirmPayDrawer() {
  confirmPayChannel.value = 'OFFLINE_WECHAT'
  confirmPayAccount.value = getLastAccount() || 'PERSONAL_WECHAT'
  confirmPayVisible.value = true
}

function selectConfirmPayChannel(
  ch: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER',
) {
  confirmPayChannel.value = ch
  confirmPayAccount.value =
    ch === 'OFFLINE_ALIPAY' ? 'PERSONAL_ALIPAY' : 'PERSONAL_WECHAT'
}

async function submitConfirmPayment() {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const res = await staffCustomRecipeApi.confirmPayment(orderId.value, {
      paymentChannel: confirmPayChannel.value,
      payerAccount: confirmPayAccount.value,
    })
    if (res.code === 0) {
      confirmPayVisible.value = false
      uni.showToast({ title: '已确认收款', icon: 'success' })
      await loadDetail()
    } else {
      uni.showToast({ title: res.message || '确认收款失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '确认收款失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function handleStartMaking() {
  if (submitting.value || isRefundProcessing.value || !orderId.value) return
  uni.showModal({
    title: '开始制作',
    content: '进入制作中后订单将锁死不可直接取消，确认开始制作吗？',
    success: async (modalRes) => {
      if (!modalRes.confirm) return
      submitting.value = true
      try {
        const res = await staffCustomRecipeApi.updateStatus(
          orderId.value,
          'IN_PROGRESS',
        )
        if (res.code === 0) {
          uni.showToast({ title: '已进入制作中', icon: 'success' })
          await loadDetail()
        } else {
          uni.showToast({ title: res.message || '操作失败', icon: 'none' })
        }
      } catch (error: any) {
        uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
      } finally {
        submitting.value = false
      }
    },
  })
}

async function openCancelDrawer() {
  if (!isAdmin.value || !orderId.value) return
  await loadCancelPreview()
  if (!cancelPreview.value?.cancellable) {
    uni.showToast({
      title:
        cancelPreview.value?.blockReason ||
        cancelPreview.value?.lockReason ||
        '当前订单不可取消',
      icon: 'none',
    })
    return
  }
  cancelDrawerVisible.value = true
}

async function submitCancelOrder(payload: AdminCancelConfirmPayload) {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const res = await staffCustomRecipeApi.cancelOrder(orderId.value, payload)
    if (res.code === 0 && res.data) {
      cancelDrawerVisible.value = false
      uni.showToast({
        title:
          res.data.outcome === 'REFUND_PROCESSING'
            ? '已提交微信退款，到账后订单将自动取消'
            : res.data.message || '订单已取消',
        icon: 'none',
        duration: 2800,
      })
      await loadDetail()
    } else {
      uni.showToast({ title: res.message || '取消失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '取消失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function openStandaloneRefundDrawer() {
  standaloneAmount.value = ''
  standaloneMethod.value = 'WECHAT'
  standaloneAccount.value =
    order.value?.payerAccount || getLastAccount() || 'PERSONAL_WECHAT'
  standaloneNote.value = ''
  standaloneRefundVisible.value = true
}

async function submitStandaloneRefund() {
  if (submitting.value || !orderId.value) return
  const amt = Number(standaloneAmount.value)
  if (!Number.isFinite(amt) || amt <= 0) {
    uni.showToast({ title: '请输入正确的退款金额', icon: 'none' })
    return
  }
  submitting.value = true
  try {
    const res = await staffCustomRecipeApi.registerOfflineRefund(orderId.value, {
      amount: Math.round(amt * 100) / 100,
      method: standaloneMethod.value,
      payerAccount: standaloneAccount.value,
      ...(standaloneNote.value.trim()
        ? { note: standaloneNote.value.trim() }
        : {}),
    })
    if (res.code === 0) {
      standaloneRefundVisible.value = false
      uni.showToast({ title: '已登记线下退款', icon: 'success' })
      await loadDetail()
    } else {
      uni.showToast({ title: res.message || '登记失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '登记失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function handleVoidOfflineRefund(refundId: string) {
  uni.showModal({
    title: '作废线下退款记录',
    editable: true,
    placeholderText: '请输入作废原因（必填）',
    success: async (res: any) => {
      if (!res.confirm) return
      const reason = String(res.content || '').trim()
      if (!reason) {
        uni.showToast({ title: '请填写作废原因', icon: 'none' })
        return
      }
      submitting.value = true
      try {
        const resp = await staffCustomRecipeApi.voidOfflineRefund(
          orderId.value,
          refundId,
          reason,
        )
        if (resp.code === 0) {
          uni.showToast({ title: '已作废', icon: 'success' })
          await loadDetail()
        } else {
          uni.showToast({ title: resp.message || '作废失败', icon: 'none' })
        }
      } catch (error: any) {
        uni.showToast({ title: error?.message || '作废失败', icon: 'none' })
      } finally {
        submitting.value = false
      }
    },
  })
}

function openDogProfile() {
  const dogId = order.value?.dog?.id
  if (!dogId) return
  uni.navigateTo({
    url: `/pages/staff-dog-profile/index?dogId=${encodeURIComponent(dogId)}`,
  })
}

function openDeliveredRecipe() {
  const recipeId = deliveredRecipeBizId.value
  if (!recipeId || !order.value?.orderId) return
  uni.navigateTo({
    url: `/pages/recipe-detail/index?id=${encodeURIComponent(recipeId)}&orderId=${encodeURIComponent(order.value.orderId)}`,
  })
}

onLoad((options) => {
  void ensureGoalOptions()
  orderId.value = String(options?.orderId || options?.id || '').trim()
  if (orderId.value) {
    void loadDetail()
  }
})
</script>

<style scoped lang="scss">
.page {
  min-height: 100vh;
  background: #f6f7f2;
  padding: 24rpx 24rpx calc(60rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.state-box {
  padding: 160rpx 0;
  text-align: center;
  color: #7c7a70;
  font-size: 26rpx;
}

.retry-btn {
  margin-top: 24rpx;
  width: 240rpx;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 26rpx;
}

.card {
  background: #ffffff;
  border-radius: 20rpx;
  padding: 26rpx 28rpx;
  margin-bottom: 20rpx;
}

.hero-card {
  border-top: 6rpx solid #1e3a2f;
}

.hero-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.hero-status {
  font-size: 36rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.badge--gift {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background: #eaf5ec;
  color: #2e7d4f;
  font-size: 22rpx;
}

.hero-order-no {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #6b6a60;
}

.hero-meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 12rpx;
}

.hero-meta {
  font-size: 23rpx;
  color: #7c7a70;
}

.refund-processing-bar {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  background: #fef8ec;
  border: 1rpx solid #f3d59b;
}

.refund-processing-text {
  font-size: 24rpx;
  color: #9a5b13;
  font-weight: 600;
}

.amount-strip {
  display: flex;
  gap: 20rpx;
  margin-top: 20rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #f0f1ea;
}

.amount-item {
  flex: 1;
}

.amount-label {
  display: block;
  font-size: 22rpx;
  color: #8c8a7e;
}

.amount-value {
  display: block;
  margin-top: 6rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.amount-value--sub {
  font-size: 24rpx;
  font-weight: 500;
}

.amount-value--danger {
  color: #c93a32;
}

.card-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 16rpx;
}

.card-head-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.card-sub {
  font-size: 22rpx;
  color: #8c8a7e;
}

.info-row {
  display: flex;
  justify-content: space-between;
  gap: 20rpx;
  padding: 10rpx 0;
  font-size: 25rpx;
}

.info-label {
  color: #7c7a70;
  flex-shrink: 0;
}

.info-val {
  color: #26261f;
  text-align: right;
}

.quick-links {
  display: flex;
  justify-content: flex-end;
  gap: 24rpx;
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid #f0f1ea;
}

.quick-link {
  font-size: 24rpx;
  color: #2b5040;
  font-weight: 600;
}

.offline-summary-row {
  font-size: 25rpx;
  color: #3c3b34;
  margin-bottom: 14rpx;
}

.offline-list {
  margin-bottom: 16rpx;
}

.offline-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 0;
  border-bottom: 1rpx solid #f3f4ee;
}

.offline-amount {
  font-size: 26rpx;
  font-weight: 700;
  color: #c93a32;
}

.offline-amount.voided {
  color: #9c9a90;
  text-decoration: line-through;
}

.offline-meta {
  display: block;
  font-size: 22rpx;
  color: #7c7a70;
}

.offline-note {
  display: block;
  font-size: 22rpx;
  color: #5c5a50;
}

.offline-void-tag {
  display: block;
  font-size: 22rpx;
  color: #9c9a90;
}

.void-link {
  font-size: 24rpx;
  color: #c93a32;
  padding: 8rpx 12rpx;
}

.empty-tip {
  font-size: 24rpx;
  color: #8c8a7e;
  margin-bottom: 16rpx;
}

.primary-btn {
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 14rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 28rpx;
  font-weight: 600;
}

.primary-btn--disabled {
  opacity: 0.5;
}

.secondary-btn {
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 14rpx;
  background: #f2f4ea;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 600;
}

.ghost-btn {
  margin-top: 16rpx;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 14rpx;
  background: #f5f6f2;
  color: #5c5a50;
  font-size: 26rpx;
}

.danger-section {
  margin-top: 12rpx;
}

.danger-cancel-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 14rpx;
  background: #fdf2f2;
  color: #c93a32;
  border: 1rpx solid #f5c2c0;
  font-size: 28rpx;
  font-weight: 600;
}

.lock-notice-box {
  padding: 18rpx 22rpx;
  border-radius: 14rpx;
  background: #f2f3ee;
}

.lock-notice-text {
  font-size: 23rpx;
  color: #7c7a70;
  line-height: 1.5;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: flex-end;
}

.modal-panel {
  width: 100%;
  background: #ffffff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 32rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
}

.modal-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 16rpx;
}

.form-hint {
  display: block;
  font-size: 23rpx;
  color: #7c7a70;
  margin-bottom: 16rpx;
}

.form-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #30312b;
  margin: 18rpx 0 10rpx;
}

.form-input {
  height: 80rpx;
  padding: 0 20rpx;
  background: #f6f7f2;
  border-radius: 12rpx;
  font-size: 28rpx;
}

.form-textarea {
  width: 100%;
  min-height: 120rpx;
  padding: 16rpx 20rpx;
  box-sizing: border-box;
  background: #f6f7f2;
  border-radius: 12rpx;
  font-size: 26rpx;
  margin-bottom: 20rpx;
}

.chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.chip {
  display: inline-flex;
  align-items: center;
  height: 66rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #3c3b34;
  background: #f5f6f0;
  border: 1rpx solid #dcdfd2;
}

.chip--on {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #fbfcf7;
  font-weight: 600;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  font-size: 22rpx;
  font-weight: 600;
}

.badge--self-use {
  background: #ccfbf1;
  color: #0f766e;
  border: 1rpx solid #5eead4;
}

.self-use-hint {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #0f766e;
  font-weight: 600;
}
</style>
