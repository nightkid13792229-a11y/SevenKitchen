<template>
  <view v-if="visible" class="cancel-drawer-mask" @tap="handleClose">
    <view class="cancel-drawer-panel" @tap.stop>
      <view class="cancel-drawer-header">
        <text class="cancel-drawer-title">取消订单确认</text>
        <text class="cancel-drawer-close" @tap="handleClose">×</text>
      </view>

      <scroll-view scroll-y class="cancel-drawer-body">
        <!-- 1. 顶部风险横幅（按 4 种场景自动切换） -->
        <view
          v-if="preview"
          class="risk-banner"
          :class="riskBannerClass"
        >
          <text class="risk-banner-text">{{ riskBannerText }}</text>
        </view>

        <!-- 2. 订单核对卡片 -->
        <view class="verify-card">
          <view class="verify-row">
            <text class="verify-label">订单号</text>
            <text class="verify-val">{{ orderMeta.orderNo || '--' }}</text>
          </view>
          <view class="verify-row">
            <text class="verify-label">订单类型</text>
            <text class="verify-val">{{ orderMeta.typeLabel || '--' }}</text>
          </view>
          <view class="verify-row">
            <text class="verify-label">顾客昵称</text>
            <text class="verify-val">{{ orderMeta.customerName || '--' }}</text>
          </view>
          <view v-if="orderMeta.dogName" class="verify-row">
            <text class="verify-label">狗狗信息</text>
            <text class="verify-val">{{ orderMeta.dogName }}</text>
          </view>
          <view class="verify-row">
            <text class="verify-label">当前进度</text>
            <text class="verify-val">{{ orderMeta.statusLabel || '--' }}</text>
          </view>
          <view class="verify-divider" />
          <view class="verify-row">
            <text class="verify-label">实付金额</text>
            <text class="verify-val">¥{{ formatMoney(preview?.paidAmount ?? 0) }}</text>
          </view>
          <view class="verify-row">
            <text class="verify-label">已退金额</text>
            <text class="verify-val">¥{{ formatMoney(preview?.refundedAmount ?? 0) }}</text>
          </view>
          <view class="verify-row verify-row--highlight">
            <text class="verify-label">本次应退金额</text>
            <text class="verify-val verify-val--danger">
              ¥{{ formatMoney(preview?.remainingRefundAmount ?? 0) }}
            </text>
          </view>
        </view>

        <!-- 3. 线下退款表单区（仅场景 ④ OFFLINE_REFUND 出现，金额只读锁死 3A） -->
        <view v-if="isOfflineRefund" class="section-block">
          <view class="form-item">
            <text class="form-label">退款金额（强制退剩余全额，不可改小）</text>
            <view class="readonly-amount">
              ¥{{ formatMoney(preview?.remainingRefundAmount ?? 0) }}
            </view>
          </view>

          <view class="form-item">
            <text class="form-label">退款方式</text>
            <view class="method-chips">
              <text
                v-for="opt in OFFLINE_METHOD_OPTIONS"
                :key="opt.value"
                class="chip-btn"
                :class="{ 'chip-btn--on': offlineRefundMethod === opt.value }"
                @tap="offlineRefundMethod = opt.value"
              >
                {{ opt.label }}
              </text>
            </view>
          </view>

          <view class="form-item">
            <text class="form-label">出账账户</text>
            <AccountPicker v-model="offlineRefundPayerAccount" />
          </view>
        </view>

        <!-- 4. 取消原因（必填） -->
        <view class="section-block">
          <text class="form-label">取消原因（必填）</text>
          <view class="quick-chips">
            <text
              v-for="chip in QUICK_REASON_CHIPS"
              :key="chip"
              class="chip-btn"
              :class="{ 'chip-btn--on': reason === chip }"
              @tap="selectQuickReason(chip)"
            >
              {{ chip }}
            </text>
          </view>
          <textarea
            v-model="reason"
            class="reason-textarea"
            maxlength="200"
            placeholder="请填写取消原因（最多 200 字）"
          />
          <text class="char-count">{{ reason.length }}/200</text>
        </view>

        <!-- 5. 防误触勾选锁（方案 A：涉及实际退款必须勾选解锁） -->
        <view
          v-if="needsRefund"
          class="confirm-lock-row"
          @tap="confirmed = !confirmed"
        >
          <text class="lock-checkbox" :class="{ 'lock-checkbox--checked': confirmed }">
            {{ confirmed ? '✓' : '' }}
          </text>
          <text class="lock-text">
            我已核对订单与狗狗信息，确认退回 ¥{{ formatMoney(preview?.remainingRefundAmount ?? 0) }} 并取消此单
          </text>
        </view>
      </scroll-view>

      <!-- 底部操作栏 -->
      <view class="cancel-drawer-footer">
        <button class="footer-btn footer-btn--ghost" :disabled="submitting" @tap="handleClose">
          再想想
        </button>
        <button
          class="footer-btn footer-btn--danger"
          :class="{ 'footer-btn--disabled': !canSubmit || submitting }"
          :disabled="!canSubmit || submitting"
          @tap="handleSubmit"
        >
          {{ submitting ? '处理中...' : submitButtonText }}
        </button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AccountPicker from '../finance/AccountPicker.vue'
import { getLastAccount } from '../../utils/finance-account'

export interface AdminCancelPreview {
  cancellable: boolean
  lockReason: string | null
  scenario:
    | 'NO_REFUND'
    | 'WECHAT_REFUND'
    | 'ALREADY_REFUNDED'
    | 'OFFLINE_REFUND'
    | 'BLOCKED'
  paidAmount: number
  refundedAmount: number
  remainingRefundAmount: number
  hasPendingRefund: boolean
  blockReason: string | null
  defaultRefundMethod: string | null
  defaultPayerAccount: string | null
}

export interface AdminCancelOrderMeta {
  orderNo: string
  typeLabel: string
  customerName: string
  dogName?: string
  statusLabel: string
}

export interface AdminCancelConfirmPayload {
  reason: string
  offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'
  offlineRefundPayerAccount?: string
}

const QUICK_REASON_CHIPS = [
  '下错狗狗',
  '顾客改主意',
  '测试 / 自用单',
  '信息填错重下',
] as const

const OFFLINE_METHOD_OPTIONS = [
  { value: 'WECHAT', label: '微信转账' },
  { value: 'ALIPAY', label: '支付宝' },
  { value: 'BANK', label: '银行卡' },
  { value: 'CASH', label: '现金' },
  { value: 'OTHER', label: '其他方式' },
] as const

const props = defineProps<{
  visible: boolean
  preview: AdminCancelPreview | null
  orderMeta: AdminCancelOrderMeta
  submitting: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'confirm', payload: AdminCancelConfirmPayload): void
}>()

const reason = ref('')
const confirmed = ref(false)
const offlineRefundMethod = ref<'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'>('WECHAT')
const offlineRefundPayerAccount = ref<string>('PERSONAL_WECHAT')

watch(
  () => [props.visible, props.preview] as const,
  ([visible, preview]) => {
    if (!visible) return
    reason.value = ''
    confirmed.value = false
    const defaultMethod = preview?.defaultRefundMethod
    if (
      defaultMethod &&
      ['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'].includes(defaultMethod)
    ) {
      offlineRefundMethod.value = defaultMethod as any
    } else {
      offlineRefundMethod.value = 'WECHAT'
    }
    offlineRefundPayerAccount.value =
      preview?.defaultPayerAccount || getLastAccount() || 'PERSONAL_WECHAT'
  },
  { immediate: true },
)

const scenario = computed(() => props.preview?.scenario ?? 'BLOCKED')
const isOfflineRefund = computed(() => scenario.value === 'OFFLINE_REFUND')
const needsRefund = computed(
  () => scenario.value === 'WECHAT_REFUND' || scenario.value === 'OFFLINE_REFUND',
)

const riskBannerClass = computed(() => {
  if (scenario.value === 'WECHAT_REFUND' || scenario.value === 'OFFLINE_REFUND') {
    return 'risk-banner--danger'
  }
  if (scenario.value === 'BLOCKED') return 'risk-banner--warn'
  return 'risk-banner--info'
})

const riskBannerText = computed(() => {
  const p = props.preview
  if (!p) return ''
  const amt = formatMoney(p.remainingRefundAmount)
  if (p.scenario === 'NO_REFUND') {
    return '本单未收款 / 为 0 元单，取消后将直接作废并自动释放占用的库存或排期名额，不会发起退款，且不可恢复。'
  }
  if (p.scenario === 'WECHAT_REFUND') {
    return `⚠️ 将立刻发起微信原路退回 ¥${amt}。退款到账后系统自动取消订单；退款失败则保持原状。取消后不可恢复。`
  }
  if (p.scenario === 'OFFLINE_REFUND') {
    return `⚠️ 本单为线下收款，系统不会调微信退款。将同步登记全额线下退款 ¥${amt} 并立即取消订单，取消后不可恢复。`
  }
  if (p.scenario === 'ALREADY_REFUNDED') {
    return '该单款项已全额退回，本次不再发起退款，确认后将直接完成订单取消且不可恢复。'
  }
  return p.blockReason || p.lockReason || '当前订单不可取消'
})

const submitButtonText = computed(() => {
  if (scenario.value === 'WECHAT_REFUND') return '确认退款并取消'
  if (scenario.value === 'OFFLINE_REFUND') return '登记退款并取消'
  return '确认取消订单'
})

const canSubmit = computed(() => {
  if (!props.preview?.cancellable) return false
  if (!reason.value.trim()) return false
  if (needsRefund.value && !confirmed.value) return false
  if (isOfflineRefund.value && !offlineRefundMethod.value) return false
  return true
})

function formatMoney(v: number): string {
  const num = Number(v ?? 0)
  return Number.isFinite(num) ? num.toFixed(2) : '0.00'
}

function selectQuickReason(chip: string) {
  reason.value = chip
}

function handleClose() {
  if (props.submitting) return
  emit('close')
}

function handleSubmit() {
  if (!canSubmit.value || props.submitting) return
  const payload: AdminCancelConfirmPayload = {
    reason: reason.value.trim(),
    ...(isOfflineRefund.value
      ? {
          offlineRefundMethod: offlineRefundMethod.value,
          offlineRefundPayerAccount: offlineRefundPayerAccount.value,
        }
      : {}),
  }
  if (!needsRefund.value) {
    uni.showModal({
      title: '二次确认',
      content: '取消后订单将作废且不可恢复，确定继续吗？',
      confirmText: '确认取消',
      confirmColor: '#c93a32',
      success: (res) => {
        if (res.confirm) emit('confirm', payload)
      },
    })
    return
  }
  emit('confirm', payload)
}
</script>

<style scoped lang="scss">
.cancel-drawer-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: flex-end;
}

.cancel-drawer-panel {
  width: 100%;
  max-height: 86vh;
  background: #ffffff;
  border-radius: 28rpx 28rpx 0 0;
  display: flex;
  flex-direction: column;
  padding-bottom: env(safe-area-inset-bottom);
}

.cancel-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx 20rpx;
  border-bottom: 1rpx solid #f0efe8;
}

.cancel-drawer-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.cancel-drawer-close {
  font-size: 42rpx;
  line-height: 1;
  color: #8c8a7e;
  padding: 0 8rpx;
}

.cancel-drawer-body {
  flex: 1;
  max-height: 66vh;
  padding: 24rpx 32rpx;
  box-sizing: border-box;
}

.risk-banner {
  padding: 20rpx 22rpx;
  border-radius: 16rpx;
  margin-bottom: 24rpx;
  line-height: 1.55;
}

.risk-banner--danger {
  background: #fdf2f2;
  border: 1rpx solid #f5c2c0;
  color: #b42318;
}

.risk-banner--warn {
  background: #fef8ec;
  border: 1rpx solid #f3d59b;
  color: #9a5b13;
}

.risk-banner--info {
  background: #f4f6f0;
  border: 1rpx solid #d8decb;
  color: #2b5040;
}

.risk-banner-text {
  font-size: 25rpx;
}

.verify-card {
  background: #f9faf6;
  border: 1rpx solid #eaede2;
  border-radius: 16rpx;
  padding: 20rpx 24rpx;
  margin-bottom: 24rpx;
}

.verify-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8rpx 0;
  font-size: 25rpx;
}

.verify-label {
  color: #6b6a60;
}

.verify-val {
  color: #26261f;
  font-weight: 500;
}

.verify-row--highlight {
  margin-top: 4rpx;
}

.verify-val--danger {
  color: #c93a32;
  font-weight: 700;
  font-size: 28rpx;
}

.verify-divider {
  height: 1rpx;
  background: #eaede2;
  margin: 10rpx 0;
}

.section-block {
  margin-bottom: 24rpx;
}

.form-item {
  margin-bottom: 20rpx;
}

.form-label {
  display: block;
  font-size: 25rpx;
  font-weight: 600;
  color: #30312b;
  margin-bottom: 12rpx;
}

.readonly-amount {
  height: 80rpx;
  line-height: 80rpx;
  padding: 0 22rpx;
  border-radius: 12rpx;
  background: #f4f5f1;
  color: #c93a32;
  font-size: 30rpx;
  font-weight: 700;
}

.method-chips,
.quick-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.chip-btn {
  display: inline-flex;
  align-items: center;
  height: 64rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #3c3b34;
  background: #f5f6f0;
  border: 1rpx solid #dcdfd2;
}

.chip-btn--on {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #fbfcf7;
  font-weight: 600;
}

.reason-textarea {
  width: 100%;
  min-height: 140rpx;
  padding: 18rpx 20rpx;
  box-sizing: border-box;
  background: #f7f8f4;
  border: 1rpx solid #e0e3d7;
  border-radius: 12rpx;
  font-size: 26rpx;
  color: #26261f;
}

.char-count {
  display: block;
  text-align: right;
  font-size: 22rpx;
  color: #969488;
  margin-top: 6rpx;
}

.confirm-lock-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  padding: 18rpx 20rpx;
  background: #fff6f5;
  border: 1rpx solid #f5c2c0;
  border-radius: 14rpx;
  margin-bottom: 16rpx;
}

.lock-checkbox {
  flex-shrink: 0;
  width: 36rpx;
  height: 36rpx;
  line-height: 34rpx;
  text-align: center;
  border-radius: 8rpx;
  border: 2rpx solid #c93a32;
  color: #ffffff;
  font-size: 24rpx;
  margin-top: 4rpx;
}

.lock-checkbox--checked {
  background: #c93a32;
}

.lock-text {
  flex: 1;
  font-size: 25rpx;
  color: #7a1c17;
  line-height: 1.5;
}

.cancel-drawer-footer {
  display: flex;
  gap: 16rpx;
  padding: 20rpx 32rpx 24rpx;
  border-top: 1rpx solid #f0efe8;
}

.footer-btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 14rpx;
  font-size: 28rpx;
  font-weight: 600;
}

.footer-btn--ghost {
  background: #f3f4ee;
  color: #3c3b34;
}

.footer-btn--danger {
  background: #c93a32;
  color: #ffffff;
}

.footer-btn--disabled {
  opacity: 0.45;
}
</style>
