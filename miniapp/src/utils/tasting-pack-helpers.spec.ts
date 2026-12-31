import { describe, expect, it } from 'vitest';
import {
  canShowStaffAftersaleReship,
  canStaffRefundStopOrder,
  computeTastingPackMinPrice,
  resolveTastingPackShippingDisplay,
} from './tasting-pack-helpers';

describe('tasting-pack-helpers (behavioral tests)', () => {
  const fmt = (date: string, today: boolean) =>
    today ? `预计 ${date}（今日）发货` : `预计 ${date} 发货`;

  it('never falls back to 1-set ships-today ETA when 2/3-set preview fails', () => {
    const failedMulti = resolveTastingPackShippingDisplay({
      sets: 2,
      hasQuote: false,
      packShippingDate: '2027-01-01',
      packIsShipsToday: true,
      formatText: fmt,
    });
    expect(failedMulti).toBe('以结算页确认为准');

    const okMulti = resolveTastingPackShippingDisplay({
      sets: 2,
      hasQuote: true,
      quoteShippingDate: '2027-01-03',
      quoteIsShipsToday: false,
      packShippingDate: '2027-01-01',
      packIsShipsToday: true,
      formatText: fmt,
    });
    expect(okMulti).toBe('预计 2027-01-03 发货');

    const okSingle = resolveTastingPackShippingDisplay({
      sets: 1,
      hasQuote: false,
      packShippingDate: '2027-01-01',
      packIsShipsToday: true,
      formatText: fmt,
    });
    expect(okSingle).toBe('预计 2027-01-01（今日）发货');
  });

  it('allows AFTERSALE free reship on shipped tasting packs with admin gate for REFUND aftersales', () => {
    expect(
      canShowStaffAftersaleReship({
        isAdmin: true,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'REFUND',
        shippedAt: '2027-01-01',
      }),
    ).toBe(true);
    expect(
      canShowStaffAftersaleReship({
        isAdmin: false,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'REFUND',
        shippedAt: '2027-01-01',
      }),
    ).toBe(false);
    expect(
      canShowStaffAftersaleReship({
        isAdmin: true,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'COMPLAINT',
        shippedAt: null,
      }),
    ).toBe(false);
    expect(
      canShowStaffAftersaleReship({
        isAdmin: true,
        orderType: 'FRESH_FOOD',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'COMPLAINT',
        shippedAt: '2027-01-01',
      }),
    ).toBe(false);
  });

  it('enables stop-order checkbox for full refund on unshipped TASTING_PACK in PURCHASING/IN_PRODUCTION/FREEZING', () => {
    for (const status of ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING']) {
      expect(
        canStaffRefundStopOrder({
          orderType: 'TASTING_PACK',
          orderStatus: status,
          isLockedFreshFoodStage: false,
          cancelPreviewCancellable: true,
          totalRefundedAmount: 0,
          refundDraftAmount: 86,
          orderTotal: 86,
        }),
      ).toBe(true);
    }
    // Partial refund does not offer stop-order checkbox
    expect(
      canStaffRefundStopOrder({
        orderType: 'TASTING_PACK',
        orderStatus: 'FREEZING',
        isLockedFreshFoodStage: false,
        cancelPreviewCancellable: true,
        totalRefundedAmount: 0,
        refundDraftAmount: 20,
        orderTotal: 86,
      }),
    ).toBe(false);
    // Fresh food locked stage remains blocked
    expect(
      canStaffRefundStopOrder({
        orderType: 'FRESH_FOOD',
        orderStatus: 'PURCHASING',
        isLockedFreshFoodStage: true,
        cancelPreviewCancellable: false,
        totalRefundedAmount: 0,
        refundDraftAmount: 86,
        orderTotal: 86,
      }),
    ).toBe(false);
  });

  it('computes minimum positive starting price across active packs', () => {
    expect(computeTastingPackMinPrice([{ unitPrice: 120 }, { unitPrice: 86 }, { unitPrice: 0 }], 99)).toBe(86);
    expect(computeTastingPackMinPrice([], 99)).toBe(99);
  });
});
