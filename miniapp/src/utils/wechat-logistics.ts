declare function requirePlugin(name: string): any;

export interface WechatLogisticsTokenData {
  supported: boolean;
  waybillToken?: string;
  trackingNumber?: string;
  carrierCode?: string;
  reason?: string;
}

export interface WechatLogisticsTokenApiResponse {
  code: number;
  message?: string;
  data?: WechatLogisticsTokenData;
}

export function isWechatOnlinePaymentMethod(
  paymentMethod?: string | null,
): boolean {
  const normalized = String(paymentMethod || '').trim().toUpperCase();
  return normalized === 'WECHAT_PAY' || normalized === 'WECHAT';
}

export function openWechatWaybillTracking(waybillToken: string): Promise<void> {
  const token = String(waybillToken || '').trim();
  if (!token) {
    return Promise.reject(new Error('缺少微信物流查询凭证'));
  }

  // #ifdef MP-WEIXIN
  return new Promise((resolve, reject) => {
    try {
      const plugin = requirePlugin('logisticsPlugin');
      if (!plugin || typeof plugin.openWaybillTracking !== 'function') {
        reject(new Error('当前微信版本暂不支持官方物流查询组件'));
        return;
      }
      plugin.openWaybillTracking({
        waybillToken: token,
        success: () => resolve(),
        fail: (err: any) => {
          reject(new Error(err?.errMsg || '打开微信官方物流页失败'));
        },
      });
    } catch (error: any) {
      reject(new Error(error?.message || '打开微信官方物流页失败'));
    }
  });
  // #endif

  // #ifndef MP-WEIXIN
  return Promise.reject(new Error('请在微信小程序内查看官方物流轨迹'));
  // #endif
}

let logisticsOpening = false;

export async function launchWechatLogisticsFlow(
  fetchToken: () => Promise<WechatLogisticsTokenApiResponse>,
): Promise<void> {
  if (logisticsOpening) return;
  logisticsOpening = true;

  try {
    uni.showLoading({ title: '正在加载物流...' });
    const response = await fetchToken();
    uni.hideLoading();

    if (response.code !== 0 || !response.data) {
      uni.showToast({
        title: response.message || '暂时无法查看物流，请复制运单号查询',
        icon: 'none',
      });
      return;
    }

    if (!response.data.supported || !response.data.waybillToken) {
      uni.showToast({
        title: response.data.reason || '暂不支持官方物流查询，请复制运单号查询',
        icon: 'none',
        duration: 2600,
      });
      return;
    }

    await openWechatWaybillTracking(response.data.waybillToken);
  } catch (error: any) {
    try {
      uni.hideLoading();
    } catch {
      // ignore
    }
    const rawMsg = String(error?.message || '').trim();
    const friendlyMsg =
      rawMsg && !rawMsg.includes('openWaybillTracking:fail')
        ? rawMsg
        : '暂时无法打开微信物流页，请复制运单号查询';
    uni.showToast({
      title: friendlyMsg,
      icon: 'none',
      duration: 2600,
    });
  } finally {
    logisticsOpening = false;
  }
}
