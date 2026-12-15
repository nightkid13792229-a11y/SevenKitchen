import { request } from '../utils/api'
import type {
  AdminCancelOrderPayload,
  AdminOrderCancelPreview,
} from './orders'

export interface StaffCustomRecipeOfflineRefundItem {
  id: string
  amount: number
  refundedAt: string
  method: string
  payerAccount: string | null
  note: string | null
  createdById: string
  createdAt: string
  voidedAt: string | null
  voidReason: string | null
}

export interface StaffCustomRecipeOfflineRefundList {
  orderId: string
  paidAmount: number
  totalRefunded: number
  remaining: number
  items: StaffCustomRecipeOfflineRefundItem[]
}

export interface StaffCustomRecipeOrderDetail {
  id: string
  orderId: string
  status: string
  statusView?: {
    code?: string
    label?: string
    tone?: string
  } | null
  renderable?: {
    status?: {
      code?: string
      label?: string
      tone?: string
    } | null
  } | null
  targetGoal?: string | null
  targetGoalLabel?: string | null
  needsHealthManagement?: boolean
  scheduledDate?: string | null
  estimatedDeliveryDate?: string | null
  recipeQuantity?: number | null
  amount?: number | string | null
  actualPaidAmount?: number | string | null
  isGift?: boolean
  isSelfUse?: boolean
  orderSource?: string | null
  paymentChannel?: string | null
  payerAccount?: string | null
  paymentConfirmedAt?: string | null
  refundStatus?: string | null
  refundAmount?: number | string | null
  offlineRefundAmount?: number | string | null
  allergyText?: string | null
  allergies?: string[] | null
  medicalConditions?: string[] | null
  additionalNotes?: string | null
  createdAt?: string | null
  inProgressAt?: string | null
  deliveredAt?: string | null
  completedAt?: string | null
  cancelledAt?: string | null
  cancellationReason?: string | null
  customer?: {
    id?: string
    nickname?: string | null
    phone?: string | null
  } | null
  dog?: {
    id?: string
    name?: string | null
    breedName?: string | null
    currentWeightKg?: number | null
  } | null
  recipe?: {
    id?: string
    recipeId?: string | null
    name?: string | null
  } | null
  deliveredRecipes?: Array<{
    recipeId?: string | null
    recipeBizId?: string | null
    name?: string | null
  }> | null
  openAftersales?: Array<{
    id: string
    status: string
    statusLabel?: string | null
    reason?: string | null
    description?: string | null
    createdAt?: string | null
  }>
}

export const staffCustomRecipeApi = {
  getDetail(orderId: string) {
    return request<StaffCustomRecipeOrderDetail>({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}`,
      method: 'GET',
    })
  },

  confirmPayment(
    orderId: string,
    payload: {
      paymentChannel: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER'
      payerAccount: string
    },
  ) {
    return request({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/confirm-payment`,
      method: 'PATCH',
      data: payload,
    })
  },

  updateStatus(orderId: string, status: string, reason?: string) {
    return request({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/status`,
      method: 'PATCH',
      data: {
        status,
        ...(reason ? { reason } : {}),
      },
    })
  },

  getCancelPreview(orderId: string) {
    return request<AdminOrderCancelPreview>({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/cancel-preview`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
  },

  cancelOrder(orderId: string, payload: AdminCancelOrderPayload) {
    return request<{
      orderId: string
      outcome: 'CANCELLED' | 'REFUND_PROCESSING'
      status: string
      refundedAmount: number
      message: string
    }>({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/cancel`,
      method: 'POST',
      data: payload,
    })
  },

  listOfflineRefunds(orderId: string) {
    return request<StaffCustomRecipeOfflineRefundList>({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/offline-refunds`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
  },

  registerOfflineRefund(
    orderId: string,
    payload: {
      amount: number
      method: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'
      payerAccount: string
      refundedAt?: string
      note?: string
    },
  ) {
    return request({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/offline-refunds`,
      method: 'POST',
      data: payload,
    })
  },

  voidOfflineRefund(orderId: string, refundId: string, reason: string) {
    return request({
      url: `/admin/custom-recipe/orders/${encodeURIComponent(orderId)}/offline-refunds/${encodeURIComponent(refundId)}/void`,
      method: 'POST',
      data: { reason },
    })
  },
}
