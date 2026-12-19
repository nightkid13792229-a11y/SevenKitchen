import {
  evaluateFoodShippingReadiness,
  evaluateSupplementShippingReadiness,
  getCurrentFreezeWindowStart,
  recommendFoamBox,
  resolveFreezingUnlockAt,
} from '../../../src/domain/shipping/shipping-readiness';

describe('shipping-readiness domain rules', () => {
  describe('early 06:00 freeze window', () => {
    it('returns today 06:00+08:00 when now >= 06:00', () => {
      const now = new Date('2026-12-20T09:30:00+08:00');
      expect(getCurrentFreezeWindowStart(now).toISOString()).toBe(
        new Date('2026-12-20T06:00:00+08:00').toISOString(),
      );
    });

    it('returns yesterday 06:00+08:00 when now is 00:00-05:59', () => {
      const now = new Date('2026-12-20T02:30:00+08:00');
      expect(getCurrentFreezeWindowStart(now).toISOString()).toBe(
        new Date('2026-12-19T06:00:00+08:00').toISOString(),
      );
    });

    it('unlocks at same day 06:00 when frozen at 02:00', () => {
      const frozen = new Date('2026-12-20T02:00:00+08:00');
      expect(resolveFreezingUnlockAt(frozen).toISOString()).toBe(
        new Date('2026-12-20T06:00:00+08:00').toISOString(),
      );
    });

    it('unlocks at next day 06:00 when frozen at 18:00', () => {
      const frozen = new Date('2026-12-19T18:00:00+08:00');
      expect(resolveFreezingUnlockAt(frozen).toISOString()).toBe(
        new Date('2026-12-20T06:00:00+08:00').toISOString(),
      );
    });
  });

  describe('fresh food readiness', () => {
    it('blocks last-night frozen order at 03:00 AM (prevents midnight misjudgment)', () => {
      const res = evaluateFoodShippingReadiness(
        {
          type: 'FRESH_FOOD',
          status: 'FREEZING',
          freezingSince: new Date('2026-12-19T22:00:00+08:00'),
        },
        new Date('2026-12-20T03:00:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('UPCOMING');
      expect(res.expectedShippingDate).toBe('2026-12-20');
      expect(res.shippingBlockReason).toContain('6点');
    });

    it('marks order frozen yesterday 18:00 as READY_TODAY after 06:00 AM', () => {
      const res = evaluateFoodShippingReadiness(
        {
          type: 'FRESH_FOOD',
          status: 'FREEZING',
          freezingSince: new Date('2026-12-19T18:00:00+08:00'),
        },
        new Date('2026-12-20T06:05:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('READY_TODAY');
      expect(res.isShippingOverdue).toBe(false);
    });

    it('keeps partially refunded fresh food order READY_TODAY', () => {
      const res = evaluateFoodShippingReadiness(
        {
          type: 'FRESH_FOOD',
          status: 'FREEZING',
          freezingSince: new Date('2026-12-18T18:00:00+08:00'),
          refundState: 'PARTIAL',
        },
        new Date('2026-12-20T18:10:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('READY_TODAY');
      expect(res.isShippingOverdue).toBe(true);
      expect(res.shippingOverdueDays).toBe(1);
    });

    it('excludes self-use, blocks processing refund / full refund / aftersale', () => {
      const now = new Date('2026-12-20T18:10:00+08:00');
      expect(
        evaluateFoodShippingReadiness(
          { type: 'FRESH_FOOD', status: 'FREEZING', isSelfUse: true },
          now,
        ).shippingReadiness,
      ).toBe('NOT_APPLICABLE');
      expect(
        evaluateFoodShippingReadiness(
          { type: 'FRESH_FOOD', status: 'FREEZING', isRefundProcessing: true },
          now,
        ).shippingReadiness,
      ).toBe('BLOCKED');
      expect(
        evaluateFoodShippingReadiness(
          { type: 'FRESH_FOOD', status: 'FREEZING', refundState: 'FULL' },
          now,
        ).shippingReadiness,
      ).toBe('BLOCKED');
      expect(
        evaluateFoodShippingReadiness(
          { type: 'FRESH_FOOD', status: 'AFTERSALE', needsRefundReview: true },
          now,
        ).shippingReadiness,
      ).toBe('BLOCKED');
    });
  });

  describe('tasting pack readiness', () => {
    it('blocks when pendingProductionBags > 0', () => {
      const res = evaluateFoodShippingReadiness(
        {
          type: 'TASTING_PACK',
          status: 'PAID',
          promisedShippingDate: new Date('2026-12-21T00:00:00Z'),
          pendingProductionBags: 2,
        },
        new Date('2026-12-20T10:00:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('BLOCKED');
      expect(res.shippingBlockReason).toContain('缺口');
    });

    it('marks spot order unfrozen-only as UPCOMING tomorrow', () => {
      const res = evaluateFoodShippingReadiness(
        {
          type: 'TASTING_PACK',
          status: 'PAID',
          promisedShippingDate: new Date('2026-12-20T00:00:00Z'),
          hasUnfrozenSpotOnly: true,
        },
        new Date('2026-12-20T10:00:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('UPCOMING');
      expect(res.expectedShippingDate).toBe('2026-12-21');
    });
  });

  describe('supplement readiness', () => {
    it('marks due & packed supplement as READY_TODAY without packing confirm', () => {
      const res = evaluateSupplementShippingReadiness(
        {
          status: 'PACKED',
          packingDate: new Date('2026-12-20T00:00:00Z'),
          totalItemCount: 3,
          unpackedItemCount: 0,
        },
        new Date('2026-12-20T18:10:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('READY_TODAY');
      expect(res.needsPackingConfirm).toBe(false);
    });

    it('keeps due & unpacked PAID supplement READY_TODAY with needsPackingConfirm=true', () => {
      const res = evaluateSupplementShippingReadiness(
        {
          status: 'PAID',
          packingDate: new Date('2026-12-19T00:00:00Z'),
          totalItemCount: 3,
          unpackedItemCount: 2,
        },
        new Date('2026-12-20T18:10:00+08:00'),
      );
      expect(res.shippingReadiness).toBe('READY_TODAY');
      expect(res.needsPackingConfirm).toBe(true);
      expect(res.isShippingOverdue).toBe(true);
      expect(res.shippingOverdueDays).toBe(1);
    });

    it('falls back to paidAt + 17:00 cutoff when packingDate is null', () => {
      const before = evaluateSupplementShippingReadiness(
        {
          status: 'PAID',
          packingDate: null,
          paidAt: new Date('2026-12-20T15:00:00+08:00'),
          cutoffTime: '17:00',
        },
        new Date('2026-12-20T18:10:00+08:00'),
      );
      expect(before.expectedShippingDate).toBe('2026-12-20');
      expect(before.shippingReadiness).toBe('READY_TODAY');

      const after = evaluateSupplementShippingReadiness(
        {
          status: 'PAID',
          packingDate: null,
          paidAt: new Date('2026-12-20T17:30:00+08:00'),
          cutoffTime: '17:00',
        },
        new Date('2026-12-20T18:10:00+08:00'),
      );
      expect(after.expectedShippingDate).toBe('2026-12-21');
      expect(after.shippingReadiness).toBe('UPCOMING');
    });
  });

  describe('recommendFoamBox', () => {
    it('picks 4号箱 up to 2500g, 3号箱 up to 5000g, overweight flag > 5000g', () => {
      expect(recommendFoamBox(1040)).toEqual({ boxName: '4号箱', overweightWarning: false });
      expect(recommendFoamBox(4500)).toEqual({ boxName: '3号箱', overweightWarning: false });
      expect(recommendFoamBox(5400)).toEqual({ boxName: '3号箱', overweightWarning: true });
    });
  });
});
