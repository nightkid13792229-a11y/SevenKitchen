import type { WechatPaymentResult } from '../api/orders'
import { trackTelemetryEvent, type TelemetryFunnelKey } from './telemetry'

export interface WechatPaymentTelemetryContext {
  funnelKey?: TelemetryFunnelKey
  orderId?: string | null
  channel?: string
}

export function requestWechatOrderPayment(
  payment: WechatPaymentResult,
  context?: WechatPaymentTelemetryContext,
): Promise<void> {
  if (!payment.payParams) {
    return Promise.resolve()
  }

  const payParams = payment.payParams
  const funnelKey: TelemetryFunnelKey = context?.funnelKey || 'fresh_food'
  const channel = context?.channel || (funnelKey === 'tasting_pack' ? 'tasting_pack' : 'fresh_food')
  const orderId = context?.orderId || null

  return new Promise((resolve, reject) => {
    uni.requestPayment({
      timeStamp: payParams.timeStamp,
      nonceStr: payParams.nonceStr,
      package: payParams.package,
      signType: payParams.signType,
      paySign: payParams.paySign,
      success: () => {
        trackTelemetryEvent({
          eventType: 'WECHAT_NATIVE',
          eventName: 'wechat_pay_succeeded',
          funnelKey,
          orderId,
          properties: { result: 'success', channel },
        })
        resolve()
      },
      fail: (err: any) => {
        const msg = String(err?.errMsg || '')
        const isCancel = msg.toLowerCase().includes('cancel')
        trackTelemetryEvent({
          eventType: 'WECHAT_NATIVE',
          eventName: isCancel ? 'wechat_pay_cancel' : 'wechat_pay_error',
          funnelKey,
          orderId,
          properties: {
            result: isCancel ? 'cancel' : 'error',
            channel,
            reason: msg.slice(0, 80),
          },
        })
        reject(err)
      },
    } as any)
  })
}
