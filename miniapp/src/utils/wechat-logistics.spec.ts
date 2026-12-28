import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isWechatOnlinePaymentMethod } from './wechat-logistics';

describe('wechat official logistics integration contract', () => {
  it('declares official logisticsPlugin 2.3.0 in manifest.json', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/manifest.json'), 'utf-8'),
    );
    expect(manifest['mp-weixin']?.plugins?.logisticsPlugin).toEqual({
      version: '2.3.0',
      provider: 'wx9ad912bf20548d92',
    });
  });

  it('recognizes WeChat online payment methods', () => {
    expect(isWechatOnlinePaymentMethod('WECHAT_PAY')).toBe(true);
    expect(isWechatOnlinePaymentMethod('WECHAT')).toBe(true);
    expect(isWechatOnlinePaymentMethod('OFFLINE_WECHAT')).toBe(false);
    expect(isWechatOnlinePaymentMethod(null)).toBe(false);
  });

  it('wires 查看物流 entry on fresh order detail, shipping notice, and supplement detail pages', () => {
    const orderDetail = readFileSync(
      resolve(process.cwd(), 'src/pages/order-detail/index.vue'),
      'utf-8',
    );
    const shippingNotice = readFileSync(
      resolve(process.cwd(), 'src/pages/order-shipping-notice/index.vue'),
      'utf-8',
    );
    const supplementDetail = readFileSync(
      resolve(process.cwd(), 'src/pages/supplement-order-detail/index.vue'),
      'utf-8',
    );

    expect(orderDetail).toContain('getFreshOrderWechatLogisticsToken');
    expect(orderDetail).toContain('openWechatLogistics(pkg.trackingNumber)');
    expect(orderDetail).toContain('openWechatLogistics(order.trackingNumber)');
    expect(orderDetail).toContain('查看物流');

    expect(shippingNotice).toContain('getFreshOrderWechatLogisticsToken');
    expect(shippingNotice).toContain('openWechatLogistics(pkg.trackingNumber)');
    expect(shippingNotice).toContain('查看物流');

    expect(supplementDetail).toContain('getSupplementOrderWechatLogisticsToken');
    expect(supplementDetail).toContain('openWechatLogistics');
    expect(supplementDetail).toContain('查看物流');
  });
});
