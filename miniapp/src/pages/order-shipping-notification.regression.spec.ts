import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readAllPagePaths } from '../../test-utils/pages-json';

const ordersApiSource = readFileSync(resolve(__dirname, '../api/orders.ts'), 'utf8');
const checkoutSource = readFileSync(resolve(__dirname, 'checkout/index.vue'), 'utf8');
const orderDetailSource = readFileSync(resolve(__dirname, 'order-detail/index.vue'), 'utf8');
const shippingNoticeSource = readFileSync(resolve(__dirname, 'order-shipping-notice/index.vue'), 'utf8');
const staffOrderDetailSource = readFileSync(resolve(__dirname, 'staff-orders/detail.vue'), 'utf8');
const pagesConfigSource = readFileSync(resolve(__dirname, '../pages.json'), 'utf8');

describe('customer shipping notification subscription flow', () => {
  it('exposes miniapp API helpers for template prefetch, preference, subscription choice, and notice page data', () => {
    expect(ordersApiSource).toContain('getShippingNotificationTemplate');
    expect(ordersApiSource).toContain('prefetchFreshShippingTemplate');
    expect(ordersApiSource).toContain('requestFreshShippingSubscription');
    expect(ordersApiSource).toContain('getShippingNotificationPreference');
    expect(ordersApiSource).toContain('recordShippingNotificationSubscription');
    expect(ordersApiSource).toContain('getCustomerShippingNotice');
    expect(ordersApiSource).toContain('/orders/shipping-notification/template');
    expect(ordersApiSource).toContain('/orders/${orderId}/shipping-notification/preference');
    expect(ordersApiSource).toContain('/orders/${orderId}/shipping-notification/subscription');
    expect(ordersApiSource).toContain('/orders/${orderId}/shipping-notice');
  });

  it('requests shipping subscription synchronously on checkout submit with retry-safe ref and direct-tap fallback card on order-detail', () => {
    expect(checkoutSource).toContain('prefetchFreshShippingTemplate');
    expect(checkoutSource).toContain('pendingShippingSubscribeChoice');
    expect(checkoutSource).toContain('requestFreshShippingSubscription');
    expect(checkoutSource).toContain('recordShippingNotificationSubscription');
    expect(orderDetailSource).toContain('requestSubscriptionMessage');
    expect(orderDetailSource).toContain('shippingNotificationPreference');
    expect(orderDetailSource).toContain('一键开启微信发货提醒');
    expect(orderDetailSource).not.toContain("title: '订阅发货通知'");
    expect(orderDetailSource).not.toContain('getShippingNotificationPromptKey');
  });

  it('supports merged orders and split packages on the customer shipping notice page', () => {
    expect(shippingNoticeSource).toContain('mergedOrderNos');
    expect(shippingNoticeSource).toContain('displayPackages');
    expect(shippingNoticeSource).toContain('isSplitPackage');
  });

  it('registers the customer shipping notice page route', () => {
    expect(readAllPagePaths()).toContain('pages/order-shipping-notice/index');
    expect(pagesConfigSource).toContain('物流与食用提醒');
  });

  it('shows a staff fallback share action after shipment', () => {
    expect(staffOrderDetailSource).toContain('showShippingShareFallback');
    expect(staffOrderDetailSource).toContain('转发给用户');
    expect(staffOrderDetailSource).toContain('data-share-type="shipping-notice"');
  });
});