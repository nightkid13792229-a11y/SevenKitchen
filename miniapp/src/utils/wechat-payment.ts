import type { WechatPaymentResult } from '../api/orders'
import { trackTelemetryEvent } from './telemetry'

export function requestWechatOrderPayment(payment: WechatPaymentResult): Promise<void> {
  if (!payment.payParams) {
    return Promise.resolve()
  }

  const payParams = payment.payParams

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
          funnelKey: 'fresh_food',
          properties: { result: 'success', channel: 'fresh_or_tasting' },
        })
        resolve()
      },
      fail: (err: any) => {
        const msg = String(err?.errMsg || '')
        const isCancel = msg.toLowerCase().includes('cancel')
        trackTelemetryEvent({
          eventType: 'WECHAT_NATIVE',
          eventName: isCancel ? 'wechat_pay_cancel' : 'wechat_pay_error',
          funnelKey: 'fresh_food',
          properties: {
            result: isCancel ? 'cancel' : 'error',
            channel: 'fresh_or_tasting',
            reason: msg.slice(0, 80),
          },
        })
        reject(err)
      },
    } as any)
  })
}
