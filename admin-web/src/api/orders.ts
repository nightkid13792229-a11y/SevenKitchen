import api from './index'
import type {
  Order,
  OrderListItem,
  OrderListParams,
  OrderListResponse,
  OrderStats,
  OrderHistory,
  OrderFinancialSummary,
  WechatShippingBatchUploadResult,
  WechatShippingUploadPendingSummary,
  WechatShippingUploadResult,
  ShipRequest,
  CancelRequest
} from '@/types/order'

/**
 * 订单API
 */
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

export interface AdminCancelRequest {
  reason: string
  offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'
  offlineRefundPayerAccount?: string
}

export interface AdminCancelResult {
  orderId: string
  outcome: 'CANCELLED' | 'REFUND_PROCESSING'
  status: string
  refundedAmount: number
  message: string
}

export const orderApi = {
  /**
   * 获取订单列表
   */
  list: (params?: OrderListParams): Promise<OrderListResponse> => {
    return api.get('/admin/orders', { params })
  },

  /**
   * 获取订单详情
   */
  getDetail: (id: string): Promise<Order> => {
    return api.get(`/admin/orders/${id}`)
  },

  /**
   * 获取订单财务结算摘要
   */
  getFinancialSummary: (id: string): Promise<OrderFinancialSummary> => {
    return api.get(`/admin/orders/${id}/financial-summary`)
  },

  /**
   * 创建订单结算调整
   */
  createSettlementAdjustment: (
    id: string,
    data: {
      amount: number
      reason: string
      adjustmentType?: 'REFUND' | 'EXTRA_PAYMENT' | 'DISCOUNT' | 'MANUAL_CORRECTION'
      visibleToCustomer?: boolean
      requiresCustomerPayment?: boolean
    }
  ) => {
    return api.post(`/admin/orders/${id}/settlement-adjustments`, data)
  },

  /**
   * 更新订单结算调整状态
   */
  updateSettlementAdjustmentStatus: (
    id: string,
    adjustmentId: string,
    data: { status: 'PENDING' | 'SETTLED' | 'CANCELLED' }
  ) => {
    return api.patch(`/admin/orders/${id}/settlement-adjustments/${adjustmentId}/status`, data)
  },

  /**
   * 更新管理员备注
   */
  updateRemark: (id: string, data: { adminRemark?: string | null }): Promise<Order> => {
    return api.put(`/admin/orders/${id}/admin-remark`, data)
  },

  /**
   * 更新订单低温慢煮标记（按单临时覆写）
   */
  updateSousVide: (id: string, data: { requiresSousVide: boolean }): Promise<Order> => {
    return api.patch(`/admin/orders/${id}/sous-vide`, data)
  },

  /**
   * 管理员取消预检（返回四场景与应退余额）
   */
  getCancelPreview: (id: string): Promise<AdminCancelPreview> => {
    return api.get(`/admin/orders/${id}/cancel-preview`)
  },

  /**
   * 取消订单（支持四场景自动退款联动）
   */
  cancel: (id: string, data: CancelRequest | AdminCancelRequest): Promise<AdminCancelResult> => {
    return api.post(`/admin/orders/${id}/cancel`, data)
  },

  /**
   * 发货
   */
  ship: (
    id: string,
    data: ShipRequest & {
      boxIngredientId?: string | null
      actualShippingFee?: number
      skipWaybillCheck?: boolean
    }
  ): Promise<{ packagingWarning?: string } | void> => {
    return api.post(`/admin/orders/${id}/ship`, data)
  },

  /**
   * 发货箱型选项（所有泡沫箱原料）
   */
  getBoxOptions: (): Promise<Array<{ id: string; name: string; productModel?: string | null }>> => {
    return api.get('/admin/order-shipments/box-options')
  },

  /**
   * 补传微信发货信息
   */
  uploadWechatShippingInfo: (id: string): Promise<WechatShippingUploadResult> => {
    return api.post(`/staff/shipping/orders/${id}/wechat-shipping-upload`)
  },

  getWechatShippingUploadPending: (): Promise<WechatShippingUploadPendingSummary> => {
    return api.get('/staff/shipping/wechat-shipping-uploads/pending')
  },

  retryPendingWechatShippingUploads: (): Promise<WechatShippingBatchUploadResult> => {
    return api.post('/staff/shipping/wechat-shipping-uploads/retry-all')
  },

  /**
   * 确认支付
   */
  confirmPayment: (id: string): Promise<void> => {
    return api.post(`/admin/orders/${id}/confirm-payment`)
  },

  /**
   * 确认线下收款
   */
  confirmOfflinePayment: (id: string, data: { actualAmount?: number }): Promise<void> => {
    return api.post(`/admin/orders/${id}/confirm-offline-payment`, data)
  },

  /**
   * 发起微信线上退款
   */
  createWechatRefund: (
    id: string,
    data: { amount: number; reason: string; adminNote?: string }
  ): Promise<{
    outRefundNo: string
    refundId: string | null
    status: string | null
    adjustmentId: string
    recordId: string | null
    reused?: boolean
  }> => {
    return api.post(`/admin/orders/${id}/wechat-refund`, data)
  },

  /**
   * 获取待处理售后工单
   */
  listPendingAftersales: (): Promise<Order[]> => {
    return api.get('/orders/aftersale/pending')
  },

  /**
   * 获取退款售后记录（含待审核与已退款）
   */
  listRefundAftersales: (): Promise<Order[]> => {
    return api.get('/orders/aftersale/refunds')
  },

  /**
   * 处理售后工单
   */
  resolveAftersale: (
    id: string,
    data: {
      resolutionType: 'refunded' | 'remade' | 'reshipped' | 'resolved'
      adminNote?: string
      /** 「安排重做」时必填：重做单的制作日期（YYYY-MM-DD） */
      targetProductionDate?: string
      /** 「免费补发」时可选：只补一部分时的套数，不传按原单套数全额补发 */
      reshipSets?: number
      /** 多食谱局部售后勾选的问题食谱明细 ID 列表 */
      orderItemIds?: string[]
      /** 局部/核定退款金额（元） */
      refundAmount?: number
    }
  ): Promise<
    Order & {
      remakeOrderId?: string | null
      remakeOrderNo?: string | null
      reshipOrderId?: string | null
      reshipOrderNo?: string | null
    }
  > => {
    return api.post(`/orders/${id}/aftersale/resolve`, data)
  },

  /**
   * 一键补发（试吃装现货）
   *
   * 顾客没有先走售后流程、客服直接在后台补一份时用这个接口。
   * 系统会新建一张 0 元补发单，并从试吃装成品库存扣掉对应套数。
   */
  reshipOrder: (
    id: string,
    data: {
      /** 补发原因，会写进补发单备注 */
      reason?: string
      /** 补发套数，不传按原单套数全额补发 */
      sets?: number
    }
  ): Promise<{
    id: string
    orderNo: string
    status: string
    amountTotal: number
    originalOrderId: string
  }> => {
    return api.post(`/orders/${id}/reship`, data)
  },

  /**
   * 开始生产
   */
  startProduction: (id: string): Promise<void> => {
    return api.post(`/admin/orders/${id}/start-production`)
  },

  /**
   * 完成生产
   */
  completeProduction: (id: string): Promise<void> => {
    return api.post(`/admin/orders/${id}/complete-production`)
  },

  /**
   * 完成订单
   */
  complete: (id: string): Promise<void> => {
    return api.post(`/admin/orders/${id}/complete`)
  },

  /**
   * 获取订单历史记录
   */
  getHistory: (id: string): Promise<OrderHistory[]> => {
    return api.get(`/admin/orders/${id}/history`)
  },

  /**
   * 获取订单统计数据
   */
  getStats: (): Promise<OrderStats> => {
    return api.get('/admin/orders/stats')
  },

  /**
   * 导出订单列表（Excel）
   */
  export: (params: OrderListParams): Promise<Blob> => {
    return api.get('/admin/orders/export', {
      params,
      responseType: 'blob'
    })
  }
}

export default orderApi
