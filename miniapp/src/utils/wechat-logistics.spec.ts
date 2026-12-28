import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isWechatOnlinePaymentMethod,
  navigateToWechatLogistics,
} from './wechat-logistics';

describe('wechat official logistics integration contract', () => {
  it('declares official logisticsPlugin 2.3.0 inside dedicated subPackage (not main package)', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/manifest.json'), 'utf-8'),
    );
    expect(manifest['mp-weixin']?.plugins?.logisticsPlugin).toBeUndefined();

    const pagesJson = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/pages.json'), 'utf-8'),
    );
    const trackSubpkg = (pagesJson.subPackages || []).find(
      (pkg: any) => pkg.root === 'pages/logistics-track',
    );
    expect(trackSubpkg).toBeDefined();
    expect(trackSubpkg.plugins?.logisticsPlugin).toEqual({
      version: '2.3.0',
      provider: 'wx9ad912bf20548d92',
    });
  });

  it('recognizes WeChat online payment methods', () => {
    expect(isWechatOnlinePaymentMethod('WECHAT_PAY')).toBe(true);
    expect(isWechatOnlinePaymentMethod('WECHAT')).toBe(true);
    expect(isWechatOnlinePaymentMethod(' wechat_pay ')).toBe(true);
    expect(isWechatOnlinePaymentMethod('OFFLINE_WECHAT')).toBe(false);
    expect(isWechatOnlinePaymentMethod(null)).toBe(false);
  });

  it('navigates to logistics-track subpackage with properly encoded query params', () => {
    const navigateTo = vi.fn();
    (globalThis as any).uni = { navigateTo };

    navigateToWechatLogistics({
      kind: 'fresh',
      orderId: 'ord-123',
      trackingNumber: 'SF 001',
    });
    expect(navigateTo).toHaveBeenCalledWith({
      url: '/pages/logistics-track/index?kind=fresh&orderId=ord-123&trackingNumber=SF%20001',
    });

    navigateTo.mockClear();
    navigateToWechatLogistics({
      kind: 'supplement',
      orderId: 'supp-456',
    });
    expect(navigateTo).toHaveBeenCalledWith({
      url: '/pages/logistics-track/index?kind=supplement&orderId=supp-456',
    });
  });

  it('hardens logistics-track lifecycle (onHide return arming, timeout, safe decode, refresh retry)', () => {
    const trackPage = readFileSync(
      resolve(process.cwd(), 'src/pages/logistics-track/index.vue'),
      'utf-8',
    );

    expect(trackPage).toContain("requirePlugin('logisticsPlugin')");
    expect(trackPage).toContain('openWaybillTracking');
    expect(trackPage).toContain('onHide(() =>');
    expect(trackPage).toContain('PLUGIN_OPEN_TIMEOUT_MS');
    expect(trackPage).toContain('safeDecodeParam');
    expect(trackPage).toContain('refresh: forceRefresh');
    expect(trackPage).not.toContain('launchedOnce');
  });

  it('wires 查看物流 safely on order-detail (incl. AFTERSALE + flex wrap), shipping-notice (per-pkg guard), and supplement-detail', () => {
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

    expect(orderDetail).toContain("['SHIPPED', 'COMPLETED', 'AFTERSALE'].includes(order.status)");
    expect(orderDetail).toContain('.logistics-pkg { display: flex; flex-direction: column; flex: 1; min-width: 0; }');
    expect(orderDetail).toContain('navigateToWechatLogistics');
    expect(orderDetail).toContain('openWechatLogistics(pkg.trackingNumber)');
    expect(orderDetail).toContain('openWechatLogistics(order.trackingNumber)');

    expect(shippingNotice).toContain('v-if="pkg.canUseWechatLogistics"');
    expect(shippingNotice).toContain('openWechatLogistics(pkg.trackingNumber, pkg.orderId)');

    expect(supplementDetail).toContain('order.value?.hasTransactionId !== false');
    expect(supplementDetail).toContain('navigateToWechatLogistics');
  });
});
