import { describe, expect, it } from 'vitest';
import {
  buildOrdersListUrl,
  formatDogMetaShort,
  getOrderAllLinkText,
  getOrderShortcutsForType,
  getSpotlightForType,
  hasActiveOrdersForType,
  maskPhoneNumber,
  normalizeOrderSummary,
  resolveSpotlightUrl,
} from './me-orders';

describe('me-orders helpers', () => {
  const summary = normalizeOrderSummary({
    total: 12,
    pendingPayment: 1,
    inProgress: 2,
    waitReceive: 1,
    completed: 8,
    aftersale: 0,
    byType: {
      food: {
        total: 8,
        pendingPayment: 1,
        inProgress: 1,
        waitReceive: 0,
        completed: 6,
        aftersale: 0,
      },
      supplement: {
        total: 2,
        pendingPayment: 0,
        inProgress: 1,
        waitReceive: 0,
        completed: 1,
        aftersale: 0,
      },
      custom: {
        total: 2,
        pendingPayment: 0,
        inProgress: 0,
        waitReceive: 1,
        completed: 1,
        aftersale: 0,
      },
    },
    spotlights: {
      all: {
        orderType: 'custom',
        targetId: 'CR-001',
        tag: '定制食谱',
        text: '赛文的专属食谱已交付，请验收确认',
        actionLabel: '去确认',
        statusGroup: 'WAIT_RECEIVE',
        updatedAt: '2026-12-09T10:00:00.000Z',
      },
      food: {
        orderType: 'food',
        targetId: 'food-001',
        tag: '成品鲜食',
        text: '牛肉鲜食 · 正在鲜厨烹制中',
        actionLabel: '看进度',
        statusGroup: 'IN_PROGRESS',
        updatedAt: '2026-12-09T09:00:00.000Z',
      },
      supplement: {
        orderType: 'supplement',
        targetId: 'supp-001',
        tag: '补剂',
        text: '预分装补剂 · 正在分装准备中',
        actionLabel: '看详情',
        statusGroup: 'IN_PROGRESS',
        updatedAt: '2026-12-09T08:00:00.000Z',
      },
      custom: {
        orderType: 'custom',
        targetId: 'CR-001',
        tag: '定制食谱',
        text: '赛文的专属食谱已交付，请验收确认',
        actionLabel: '去确认',
        statusGroup: 'WAIT_RECEIVE',
        updatedAt: '2026-12-09T10:00:00.000Z',
      },
    },
  });

  it('adapts labels and hides completed badge across all 4 order type views', () => {
    const allShortcuts = getOrderShortcutsForType('ALL', summary);
    expect(allShortcuts.map((s) => s.label)).toEqual([
      '待付款',
      '进行中',
      '待查收',
      '已完成',
      '售后中',
    ]);
    expect(allShortcuts[3].count).toBe(8);
    expect(allShortcuts[3].showBadge).toBe(false);
    expect(allShortcuts[1].showBadge).toBe(true);

    expect(getOrderShortcutsForType('food', summary).map((s) => s.label)).toEqual([
      '待付款',
      '制作中',
      '待收货',
      '已完成',
      '售后中',
    ]);
    expect(
      getOrderShortcutsForType('supplement', summary).map((s) => s.label),
    ).toEqual(['待付款', '待发货', '待收货', '已完成', '售后中']);
    expect(
      getOrderShortcutsForType('custom', summary).map((s) => s.label),
    ).toEqual(['待付款', '定制中', '待确认', '已完成', '售后中']);
  });

  it('builds orders-list urls with optional type and resolves spotlight routes per order type', () => {
    expect(buildOrdersListUrl('ALL', 'ALL')).toBe(
      '/pages/orders-list/index?status=ALL',
    );
    expect(buildOrdersListUrl('WAIT_RECEIVE', 'custom')).toBe(
      '/pages/orders-list/index?status=WAIT_RECEIVE&type=custom',
    );
    expect(resolveSpotlightUrl(getSpotlightForType('food', summary)!)).toBe(
      '/pages/order-detail/index?id=food-001',
    );
    expect(resolveSpotlightUrl(getSpotlightForType('supplement', summary)!)).toBe(
      '/pages/supplement-order-detail/index?orderId=supp-001',
    );
    expect(resolveSpotlightUrl(getSpotlightForType('custom', summary)!)).toBe(
      '/pages/custom-recipe/order-detail?orderId=CR-001',
    );
  });

  it('computes active indicators, all-link copy, masked phone, and short dog meta', () => {
    expect(hasActiveOrdersForType('custom', summary)).toBe(true);
    expect(getOrderAllLinkText('ALL', summary, 0, true)).toBe('全部订单 (12)');
    expect(getOrderAllLinkText('custom', summary, 0, true)).toBe('全部定制 (2)');
    expect(maskPhoneNumber('13812346219')).toBe('138****6219');
    expect(maskPhoneNumber('')).toBe('');
    expect(formatDogMetaShort({ currentWeightKg: 8.6 })).toBe('8.6kg');
  });
});
