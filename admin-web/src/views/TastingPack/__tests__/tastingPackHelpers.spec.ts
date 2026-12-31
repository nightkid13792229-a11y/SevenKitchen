import { describe, expect, it } from 'vitest';
import {
  buildSelectedRecipeCards,
  createLatestRequestGuard,
  describePricingUnavailable,
} from '../tastingPackHelpers';
import {
  canAdminCancelInProductionStage,
  canShowTastingAftersaleReship,
  canShowTastingDirectReship,
} from '../../Orders/tastingPackOrderActions';

describe('TastingPackList helpers (behavioral tests)', () => {
  it('distinguishes unpublished recipe errors from shipping template calculation errors', () => {
    const unpublished = describePricingUnavailable('食谱没有已公开的版本: r-1');
    expect(unpublished.isUnpublished).toBe(true);
    expect(unpublished.tagLabel).toBe('关联食谱已下架');

    const shippingErr = describePricingUnavailable('冷链运费模板计算失败，暂无法生成试吃装报价');
    expect(shippingErr.isUnpublished).toBe(false);
    expect(shippingErr.tagLabel).toBe('暂无法核算售价');
  });

  it('preserves snapshot dish name and marks isUnavailable=true for unpublished recipes when editing', () => {
    const cards = buildSelectedRecipeCards({
      selectedRecipeIds: ['r-live', 'r-gone'],
      publicRecipesById: new Map([['r-live', { name: '鲜嫩鸡胸', coverImageUrl: 'https://img/1' }]]),
      snapshotItemsById: new Map([
        ['r-live', { name: '旧名', coverImageUrl: null }],
        ['r-gone', { name: '慢炖鸭胸', coverImageUrl: 'https://img/2' }],
      ]),
    });
    expect(cards).toEqual([
      { recipeId: 'r-live', name: '鲜嫩鸡胸', coverImageUrl: 'https://img/1', isUnavailable: false },
      { recipeId: 'r-gone', name: '慢炖鸭胸', coverImageUrl: 'https://img/2', isUnavailable: true },
    ]);
  });

  it('ignores stale out-of-order quote preview responses', async () => {
    const guard = createLatestRequestGuard();
    const applied: string[] = [];

    const seq1 = guard.next();
    const seq2 = guard.next();

    // seq2 resolves first, seq1 resolves later -> only seq2 may apply
    if (guard.isLatest(seq2)) applied.push('quote-2');
    if (guard.isLatest(seq1)) applied.push('quote-1');

    expect(applied).toEqual(['quote-2']);
  });
});

describe('TastingPack order action permission matrix (behavioral tests)', () => {
  it('allows direct reship only for ADMIN on shipped TASTING_PACK in SHIPPED/COMPLETED', () => {
    expect(
      canShowTastingDirectReship({ isAdmin: true, orderType: 'TASTING_PACK', orderStatus: 'SHIPPED', shippedAt: '2027-01-01' }),
    ).toBe(true);
    expect(
      canShowTastingDirectReship({ isAdmin: true, orderType: 'TASTING_PACK', orderStatus: 'COMPLETED', shippedAt: '2027-01-01' }),
    ).toBe(true);
    expect(
      canShowTastingDirectReship({ isAdmin: true, orderType: 'TASTING_PACK', orderStatus: 'PAID', shippedAt: null }),
    ).toBe(false);
    expect(
      canShowTastingDirectReship({ isAdmin: false, orderType: 'TASTING_PACK', orderStatus: 'SHIPPED', shippedAt: '2027-01-01' }),
    ).toBe(false);
  });

  it('hides AFTERSALE free reship from STAFF on REFUND aftersales while allowing ADMIN', () => {
    expect(
      canShowTastingAftersaleReship({
        isAdmin: false,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'REFUND',
        shippedAt: '2027-01-01',
      }),
    ).toBe(false);
    expect(
      canShowTastingAftersaleReship({
        isAdmin: true,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'REFUND',
        shippedAt: '2027-01-01',
      }),
    ).toBe(true);
    expect(
      canShowTastingAftersaleReship({
        isAdmin: false,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'COMPLAINT',
        shippedAt: '2027-01-01',
      }),
    ).toBe(true);
    expect(
      canShowTastingAftersaleReship({
        isAdmin: true,
        orderType: 'TASTING_PACK',
        orderStatus: 'AFTERSALE',
        aftersaleType: 'REFUND',
        shippedAt: null,
      }),
    ).toBe(false);
  });

  it('allows pre-ship cancel in PURCHASING/IN_PRODUCTION/FREEZING only for ADMIN TASTING_PACK', () => {
    for (const st of ['PURCHASING', 'IN_PRODUCTION', 'FREEZING']) {
      expect(canAdminCancelInProductionStage({ isAdmin: true, orderType: 'TASTING_PACK', orderStatus: st })).toBe(true);
      expect(canAdminCancelInProductionStage({ isAdmin: true, orderType: 'FRESH_FOOD', orderStatus: st })).toBe(false);
    }
    expect(canAdminCancelInProductionStage({ isAdmin: true, orderType: 'TASTING_PACK', orderStatus: 'SHIPPED' })).toBe(false);
  });
});
