import { trackTelemetryEvent } from './telemetry';

export function isWechatOnlinePaymentMethod(
  paymentMethod?: string | null,
): boolean {
  const normalized = String(paymentMethod || '').trim().toUpperCase();
  return normalized === 'WECHAT_PAY' || normalized === 'WECHAT';
}

export interface NavigateWechatLogisticsParams {
  kind: 'fresh' | 'supplement';
  orderId: string;
  trackingNumber?: string;
}

/**
 * 跳转到独立物流分包页（pages/logistics-track/index），
 * 由该分包加载微信官方 logisticsPlugin 插件并打开实时物流轨迹，
 * 避免插件计入主包体积。
 */
export function navigateToWechatLogistics(
  params: NavigateWechatLogisticsParams,
): void {
  const orderId = String(params.orderId || '').trim();
  if (!orderId) return;

  const queryParts = [
    `kind=${encodeURIComponent(params.kind)}`,
    `orderId=${encodeURIComponent(orderId)}`,
  ];
  const trackingNumber = String(params.trackingNumber || '').trim();
  if (trackingNumber) {
    queryParts.push(`trackingNumber=${encodeURIComponent(trackingNumber)}`);
  }

  trackTelemetryEvent({
    eventType: 'WECHAT_NATIVE',
    eventName: 'wechat_logistics_open',
    funnelKey: 'me_fulfillment',
    orderId,
    properties: { kind: params.kind, result: 'success' },
  });

  uni.navigateTo({
    url: `/pages/logistics-track/index?${queryParts.join('&')}`,
  });
}
