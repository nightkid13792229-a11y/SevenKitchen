<template>
  <el-dialog
    v-model="visible"
    title="取消订单确认"
    width="560px"
    :close-on-click-modal="false"
    @close="handleClose"
  >
    <!-- 1. 四场景风险横幅 -->
    <el-alert
      v-if="preview"
      :title="riskBannerTitle"
      :description="riskBannerDescription"
      :type="riskBannerType"
      :closable="false"
      show-icon
      style="margin-bottom: 16px"
    />

    <!-- 2. 订单核对卡片 -->
    <el-descriptions
      v-if="orderMeta || preview"
      :column="2"
      border
      size="small"
      style="margin-bottom: 16px"
    >
      <el-descriptions-item label="订单号">
        {{ orderMeta?.orderNo || orderId || '-' }}
      </el-descriptions-item>
      <el-descriptions-item label="订单类型">
        {{ orderMeta?.typeLabel || '-' }}
      </el-descriptions-item>
      <el-descriptions-item label="顾客">
        {{ orderMeta?.customerName || '-' }}
      </el-descriptions-item>
      <el-descriptions-item label="狗狗">
        {{ orderMeta?.dogName || '-' }}
      </el-descriptions-item>
      <el-descriptions-item label="当前进度" :span="2">
        {{ orderMeta?.statusLabel || '-' }}
      </el-descriptions-item>
      <el-descriptions-item label="实付金额">
        ¥{{ formatMoney(preview?.paidAmount ?? 0) }}
      </el-descriptions-item>
      <el-descriptions-item label="已退金额">
        ¥{{ formatMoney(preview?.refundedAmount ?? 0) }}
      </el-descriptions-item>
      <el-descriptions-item label="本次应退金额" :span="2">
        <strong class="refund-highlight">
          ¥{{ formatMoney(preview?.remainingRefundAmount ?? 0) }}
        </strong>
      </el-descriptions-item>
    </el-descriptions>

    <el-form label-width="100px">
      <!-- 3. 线下退款表单（仅场景 ④ OFFLINE_REFUND，金额只读锁死 3A） -->
      <template v-if="isOfflineRefund">
        <el-form-item label="退款金额">
          <div class="readonly-amount-wrap">
            <el-input
              :model-value="`¥${formatMoney(preview?.remainingRefundAmount ?? 0)}`"
              disabled
              style="width: 180px"
            />
            <span class="readonly-tip">强制退剩余全额，不可改小</span>
          </div>
        </el-form-item>

        <el-form-item label="退款方式" required>
          <el-select
            v-model="offlineRefundMethod"
            placeholder="请选择线下退款方式"
            style="width: 100%"
          >
            <el-option
              v-for="opt in UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="出账账户" required>
          <el-select
            v-model="offlineRefundPayerAccount"
            placeholder="请选择出账账户"
            style="width: 100%"
          >
            <el-option
              v-for="acc in FINANCE_ACCOUNTS"
              :key="acc.code"
              :label="acc.label"
              :value="acc.code"
            />
          </el-select>
        </el-form-item>
      </template>

      <!-- 4. 取消原因（必填 + 4 个快捷原因） -->
      <el-form-item label="取消原因" required>
        <div class="quick-reasons">
          <el-tag
            v-for="chip in CANCEL_QUICK_REASONS"
            :key="chip"
            :type="reason === chip ? 'primary' : 'info'"
            :effect="reason === chip ? 'dark' : 'plain'"
            class="quick-reason-chip"
            @click="reason = chip"
          >
            {{ chip }}
          </el-tag>
        </div>
        <el-input
          v-model="reason"
          type="textarea"
          :rows="3"
          placeholder="请填写取消原因（必填，最多 200 字）"
          maxlength="200"
          show-word-limit
        />
      </el-form-item>

      <!-- 5. 方案 A 防误触勾选锁（涉及实际退款必须勾选解锁） -->
      <el-form-item v-if="needsRefund" label-width="0">
        <div class="confirm-lock-box">
          <el-checkbox v-model="confirmed">
            我已核对订单与狗狗信息，确认退回 ¥{{
              formatMoney(preview?.remainingRefundAmount ?? 0)
            }}
            并取消此单
          </el-checkbox>
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button :disabled="submitting" @click="handleClose">再想想</el-button>
      <el-button
        type="danger"
        :loading="submitting"
        :disabled="!canSubmit || submitting"
        @click="handleSubmit"
      >
        {{ submitButtonText }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AdminCancelPreview, AdminCancelRequest } from '@/api/orders'
import {
  CANCEL_QUICK_REASONS,
  DEFAULT_FINANCE_ACCOUNT,
  FINANCE_ACCOUNTS,
  UNIFIED_OFFLINE_REFUND_METHOD_OPTIONS,
  type UnifiedOfflineRefundMethod,
} from '@/constants/financeAccounts'

export interface CancelDialogOrderMeta {
  orderNo: string
  typeLabel: string
  customerName: string
  dogName?: string
  statusLabel: string
}

interface Props {
  modelValue: boolean
  orderId?: string
  preview?: AdminCancelPreview | null
  orderMeta?: CancelDialogOrderMeta | null
  submitting?: boolean
}

interface Emits {
  (e: 'update:modelValue', value: boolean): void
  (e: 'submit', payload: AdminCancelRequest): void
}

const props = withDefaults(defineProps<Props>(), {
  orderId: '',
  preview: null,
  orderMeta: null,
  submitting: false,
})
const emit = defineEmits<Emits>()

const visible = computed({
  get: () => props.modelValue,
  set: (val: boolean) => emit('update:modelValue', val),
})

const reason = ref('')
const confirmed = ref(false)
const offlineRefundMethod = ref<UnifiedOfflineRefundMethod>('WECHAT')
const offlineRefundPayerAccount = ref<string>(DEFAULT_FINANCE_ACCOUNT)

const isOfflineRefund = computed(() => props.preview?.scenario === 'OFFLINE_REFUND')
const isWechatRefund = computed(() => props.preview?.scenario === 'WECHAT_REFUND')
const needsRefund = computed(() => isOfflineRefund.value || isWechatRefund.value)

const riskBannerType = computed<'info' | 'warning' | 'error'>(() => {
  const scenario = props.preview?.scenario
  if (scenario === 'WECHAT_REFUND' || scenario === 'BLOCKED') return 'error'
  if (scenario === 'OFFLINE_REFUND') return 'warning'
  return 'info'
})

const riskBannerTitle = computed(() => {
  const scenario = props.preview?.scenario
  const remain = formatMoney(props.preview?.remainingRefundAmount ?? 0)
  if (scenario === 'NO_REFUND') {
    return '未收款 / 0 元单，直接取消'
  }
  if (scenario === 'ALREADY_REFUNDED') {
    return '款项已退清，将直接取消订单'
  }
  if (scenario === 'WECHAT_REFUND') {
    return `将自动发起微信原路退款 ¥${remain} 并取消订单`
  }
  if (scenario === 'OFFLINE_REFUND') {
    return `线下收款单：请先在线下退回 ¥${remain}，再登记并取消`
  }
  return '当前订单不可取消'
})

const riskBannerDescription = computed(() => {
  const scenario = props.preview?.scenario
  if (scenario === 'NO_REFUND') {
    return '该订单尚未收款或实付为 ¥0.00，确认后将直接取消并释放名额/库存，不涉及退款。'
  }
  if (scenario === 'ALREADY_REFUNDED') {
    return '该订单实付款已全部退清，确认后将直接变更状态为「已取消」，不再重复发起退款。'
  }
  if (scenario === 'WECHAT_REFUND') {
    return '系统会立即调用微信原路退款；若微信返回处理中，订单将保持已付款待微信到账后自动取消，期间禁止发货/开始制作。'
  }
  if (scenario === 'OFFLINE_REFUND') {
    return '这是线下收款单，系统不会调用微信退款；取消联动退款强制按剩余全额登记入账，提交后订单立即取消。'
  }
  return props.preview?.blockReason || props.preview?.lockReason || '当前阶段已锁死，不可直接取消。'
})

const submitButtonText = computed(() => {
  const remain = formatMoney(props.preview?.remainingRefundAmount ?? 0)
  if (isWechatRefund.value) return `确认退款 ¥${remain} 并取消`
  if (isOfflineRefund.value) return `确认已线下退 ¥${remain} 并取消`
  return '确认取消订单'
})

const canSubmit = computed(() => {
  if (!props.preview?.cancellable) return false
  if (!reason.value.trim()) return false
  if (needsRefund.value && !confirmed.value) return false
  if (isOfflineRefund.value) {
    if (!offlineRefundMethod.value || !offlineRefundPayerAccount.value) return false
  }
  return true
})

function formatMoney(val: number): string {
  const num = Number(val)
  return Number.isFinite(num) ? num.toFixed(2) : '0.00'
}

function normalizeMethod(raw?: string | null): UnifiedOfflineRefundMethod {
  const upper = String(raw || '').toUpperCase()
  if (upper === 'ALIPAY' || upper === 'OFFLINE_ALIPAY') return 'ALIPAY'
  if (upper === 'BANK') return 'BANK'
  if (upper === 'CASH') return 'CASH'
  if (upper === 'OTHER') return 'OTHER'
  return 'WECHAT'
}

watch(
  () => [props.modelValue, props.preview] as const,
  ([open, preview]) => {
    if (!open) {
      reason.value = ''
      confirmed.value = false
      return
    }
    reason.value = ''
    confirmed.value = false
    offlineRefundMethod.value = normalizeMethod(preview?.defaultRefundMethod)
    offlineRefundPayerAccount.value =
      preview?.defaultPayerAccount || DEFAULT_FINANCE_ACCOUNT
  },
)

const handleClose = () => {
  if (props.submitting) return
  visible.value = false
}

const handleSubmit = () => {
  if (!canSubmit.value || props.submitting) return
  const payload: AdminCancelRequest = {
    reason: reason.value.trim(),
  }
  if (isOfflineRefund.value) {
    payload.offlineRefundMethod = offlineRefundMethod.value
    payload.offlineRefundPayerAccount = offlineRefundPayerAccount.value
  }
  emit('submit', payload)
}
</script>

<style scoped>
.refund-highlight {
  color: #f56c6c;
  font-size: 15px;
}

.readonly-amount-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.readonly-tip {
  font-size: 12px;
  color: #e6a23c;
}

.quick-reasons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.quick-reason-chip {
  cursor: pointer;
}

.confirm-lock-box {
  width: 100%;
  padding: 10px 12px;
  border-radius: 6px;
  background: #fef0f0;
  border: 1px solid #fde2e2;
}
</style>
