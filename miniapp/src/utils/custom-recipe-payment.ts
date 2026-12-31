/**
 * 定制食谱订单 · 微信支付
 *
 * 与补剂订单同一套流程：发起支付 → 调起微信支付 → 同步支付结果。
 * 支付通道未配置（或用户没有微信身份）时返回 MANUAL，
 * 由页面降级为「加微信客服人工付款」，订单本身照常成立。
 */

import { request } from './api';
import { trackTelemetryEvent } from './telemetry';

export type CustomRecipePayParams = {
  appId: string;
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: string;
  paySign: string;
};

export type CustomRecipePayOutcome =
  /** 已支付成功 */
  | 'PAID'
  /** 支付通道不可用，已转为人工确认收款 */
  | 'MANUAL'
  /** 用户在微信支付面板取消了 */
  | 'CANCELLED'
  /** 订单已关闭（超时自动关单等） */
  | 'CLOSED'
  /** 其它失败（网络等） */
  | 'FAILED';

/** 发起微信支付，拿小程序调起支付所需参数 */
export function payCustomRecipeOrder(orderId: string) {
  return request<{
    status: string;
    amountTotal: number;
    payParams: CustomRecipePayParams | null;
  }>({
    url: `/custom-recipe/orders/${encodeURIComponent(orderId)}/pay`,
    method: 'POST',
    quiet: true,
  } as any);
}

/** 主动查询支付结果（回调丢失时兜底） */
export function syncCustomRecipePayment(orderId: string) {
  return request<{ status: string; paid: boolean; tradeState: string | null }>({
    url: `/custom-recipe/orders/${encodeURIComponent(orderId)}/sync-payment`,
    method: 'POST',
    quiet: true,
  } as any);
}

/**
 * 申请「定制订单状态通知」的订阅授权。
 *
 * 为什么要在**两个时刻**各申请一次：
 * 微信的订阅消息是**订阅一次只能下发一条**。我们会在"顾客付款成功"和
 * "食谱交付"两个时刻各发一条，所以需要两次订阅 ——
 *   ① 点「提交订单」时申请 → 用于「已交付」那条
 *   ② 点「立即付款」时再申请 → 用于「已付款」那条
 * 只申请一次的话，第二条会被微信以 43101（用户未订阅）拒掉。
 *
 * 模板 ID 由后台环境变量配置；未配置时直接跳过，不做无意义的失败调用。
 * 任何失败都不阻断下单或付款。
 */
export async function requestCustomRecipeOrderSubscription(
  templateIdOverride = '',
): Promise<boolean> {
  try {
    /**
     * 关键：确认页已经缓存了模板 ID，必须在用户点击的同一轮事件里
     * **同步**调用 uni.requestSubscribeMessage。
     * 如果先 await 网络请求再调用，微信会认为不是用户点击触发，
     * 授权弹窗不会出现（2026-10-20 线上问题）。
     */
    let templateId = String(templateIdOverride || '').trim();
    if (!templateId) {
      const res: any = await request({
        url: '/custom-recipe-config',
        method: 'GET',
        quiet: true,
        suppressErrorToast: true,
      } as any);
      templateId = String(res?.data?.orderNotifyTemplateId ?? '').trim();
    }
    if (!templateId) return false;

    return await new Promise<boolean>((resolve) => {
      uni.requestSubscribeMessage({
        tmplIds: [templateId],
        success: (res: any) => resolve(res?.[templateId] === 'accept'),
        fail: () => resolve(false),
        complete: () => undefined,
      });
    });
  } catch {
    // 拿不到订阅授权只影响收不收得到提醒，不影响下单/付款本身
    return false;
  }
}

export async function runCustomRecipePayment(
  orderId: string,
): Promise<CustomRecipePayOutcome> {
  let payParams: CustomRecipePayParams | null = null;

  // 不在付款前再申请一次订阅：顾客提交订单时已经申请过一次，
  // 这一张一次性订阅专门留给「已交付」通知。再申请一次会多一个弹窗/等待，
  // 且付款时的「已付款」通知会消耗掉唯一一次订阅，导致交付时收不到。
  try {
    const payRes = await payCustomRecipeOrder(orderId);
    if (payRes.code !== 0 || !payRes.data) {
      return 'MANUAL';
    }
    if (payRes.data.status === 'PAID') {
      return 'PAID';
    }
    if (payRes.data.status === 'CANCELLED') {
      return 'CLOSED';
    }
    payParams = payRes.data.payParams;
  } catch (error: any) {
    // 订单已关闭：不要再引导用户去加客服付款
    const message = String(error?.message || '');
    if (message.includes('已关闭') || message.includes('超过支付时间')) {
      return 'CLOSED';
    }
    // 支付未启用、配置不全、缺少微信身份等：走人工确认收款，不影响订单成立
    console.warn('[CustomRecipePayment] 发起微信支付失败，降级为人工确认:', error);
    return 'MANUAL';
  }

  if (!payParams) {
    return 'MANUAL';
  }

  const payResult = await new Promise<CustomRecipePayOutcome>((resolve) => {
    uni.requestPayment({
      provider: 'wxpay',
      timeStamp: payParams!.timeStamp,
      nonceStr: payParams!.nonceStr,
      package: payParams!.package,
      signType: payParams!.signType as any,
      paySign: payParams!.paySign,
      success: () => {
        trackTelemetryEvent({
          eventType: 'WECHAT_NATIVE',
          eventName: 'wechat_pay_succeeded',
          funnelKey: 'custom_recipe',
          orderId,
          properties: { result: 'success', channel: 'custom_recipe' },
        });
        resolve('PAID');
      },
      fail: (err: any) => {
        const message = String(err && err.errMsg ? err.errMsg : '');
        const isCancel = message.includes('cancel');
        trackTelemetryEvent({
          eventType: 'WECHAT_NATIVE',
          eventName: isCancel ? 'wechat_pay_cancel' : 'wechat_pay_error',
          funnelKey: 'custom_recipe',
          orderId,
          properties: {
            result: isCancel ? 'cancel' : 'error',
            channel: 'custom_recipe',
            reason: message.slice(0, 80),
          },
        });
        resolve(isCancel ? 'CANCELLED' : 'FAILED');
      },
    } as any);
  });

  if (payResult !== 'PAID') {
    return payResult;
  }

  // 微信回调可能延迟，主动同步一次做兜底
  try {
    await syncCustomRecipePayment(orderId);
  } catch (error) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'wechat_pay_sync_delayed',
      funnelKey: 'custom_recipe',
      orderId,
      properties: { channel: 'custom_recipe' },
    });
    console.warn('[CustomRecipePayment] 支付结果同步失败，等待回调:', error);
  }

  return 'PAID';
}
