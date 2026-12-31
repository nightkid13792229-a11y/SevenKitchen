/**
 * 鲜食链路 · 转化漏斗埋点
 *
 * 背景（2026-09-18）：小程序此前只有狗狗档案的事件埋点，成品链路上一个都没有，
 * 导致「首页 → 详情 → 点买成品 → 登录 → 建档 → 订购页 → 结算 → 支付」
 * 每一步流失多少完全靠猜。
 *
 * 设计原则：
 *   1. **绝不影响主流程**：上报失败只记 console，不 toast、不重试、不阻塞跳转；
 *   2. 允许匿名：登录前的浏览与点击同样采集，否则漏斗前半段永远是空的；
 *   3. 用 sessionId 把「匿名段」和「登录后」串成同一条漏斗。
 */

import { trackTelemetryEvent } from './telemetry';

export interface FunnelEventPayload {
  /** 事件名，建议用 动词_对象，如 tap_buy / price_ready */
  eventName: string;
  /** 步骤名，便于按顺序统计流失 */
  step?: string;
  recipeId?: string | null;
  dogId?: string | null;
  orderId?: string | null;
  entrySource?: string | null;
  properties?: Record<string, any>;
}

/**
 * 上报一个漏斗事件（统一收口至内存攒批队列，不抢占并发请求）。
 */
export function trackFunnelEvent(payload: FunnelEventPayload): void {
  try {
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: payload.eventName,
      stepKey: payload.step || null,
      recipeId: payload.recipeId || null,
      dogId: payload.dogId || null,
      orderId: payload.orderId || null,
      properties: {
        ...(payload.properties || {}),
        ...(payload.entrySource ? { entrySource: payload.entrySource } : {}),
      },
    });
  } catch (error) {
    console.warn('[Funnel] track failed:', error);
  }
}
