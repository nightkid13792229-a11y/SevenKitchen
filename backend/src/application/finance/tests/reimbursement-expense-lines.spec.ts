/**
 * 报销杂费与固定费用账单的关系（2026-11-30）
 *
 * 原实现：只要「同月 + 同类别」有一张固定费用账单，就把这笔报销整条丢掉。
 * 结果工具/杂物/其它也被吞：剪映会员费（450 元/年，摊 12 个月）一建，
 * 之后 12 个月任何工具类报销都不进支出，而且报表上看不出少了什么。
 *
 * 现在的口径：支出如实相加，不再自动跳过；只有「同月 + 同类别 + 金额也对得上」
 * 时才在标题后面加一句提醒，让人自己去核。
 */

import { buildFinanceCategoryLookup } from '../finance-category-lookup';
import {
  buildReimbursementExpenseLines,
  indexBilledCategoryAmounts,
} from '../finance-expense.service';
import type { FinancePeriod } from '../finance-period';

const NOV: FinancePeriod = {
  from: new Date('2026-11-01T00:00:00+08:00'),
  to: new Date('2026-11-30T23:59:59.999+08:00'),
};

const lookup = buildFinanceCategoryLookup([
  { id: 'cat-tools', name: '工具', code: 'TOOLS' },
  { id: 'cat-rent', name: '房租', code: 'RENT' },
]);

const TOOL_BILL_AMOUNTS = new Map([
  ['2026-11|cat-tools', new Set([45000, 3750])],
]);

function claim(overrides: Record<string, unknown> = {}) {
  return {
    id: 'claim-1',
    claimNumber: 'BX202611300001',
    status: 'PENDING_REVIEW',
    submittedAt: new Date('2026-11-30T12:40:00+08:00'),
    customFees: [{ category: 'TOOLS', amount: 27, description: '鸡心1200g' }],
    ...overrides,
  } as any;
}

describe('账单金额索引', () => {
  it('年付账单在每个月都能同时命中总额和月摊额', () => {
    const index = indexBilledCategoryAmounts([
      {
        categoryId: 'cat-tools',
        amount: 450,
        recognitionStart: new Date('2026-11-01T00:00:00Z'),
        recognitionEnd: new Date('2027-10-31T00:00:00Z'),
      },
    ]);

    expect(index.get('2026-11|cat-tools')).toEqual(new Set([45000, 3750]));
    expect(index.get('2027-10|cat-tools')).toEqual(new Set([45000, 3750]));
  });

  it('摊不尽的月份按「余数给前面的月份」，总额始终在集合里', () => {
    const index = indexBilledCategoryAmounts([
      {
        categoryId: 'cat-rent',
        amount: 100,
        recognitionStart: new Date('2026-11-01T00:00:00Z'),
        recognitionEnd: new Date('2027-01-31T00:00:00Z'),
      },
    ]);

    expect(index.get('2026-11|cat-rent')).toEqual(new Set([10000, 3334]));
    expect(index.get('2026-12|cat-rent')).toEqual(new Set([10000, 3333]));
    expect(index.get('2027-01|cat-rent')).toEqual(new Set([10000, 3333]));
  });

  it('没填类别的账单不进索引（报销仍照算）', () => {
    const index = indexBilledCategoryAmounts([
      {
        categoryId: null,
        amount: 450,
        recognitionStart: new Date('2026-11-01T00:00:00Z'),
        recognitionEnd: new Date('2026-11-30T00:00:00Z'),
      },
    ]);

    expect(index.size).toBe(0);
  });
});

describe('报销杂费：同月同类有账单时不再跳过', () => {
  it('工具类报销照常计入支出', () => {
    const lines = buildReimbursementExpenseLines(
      claim(),
      NOV,
      lookup,
      TOOL_BILL_AMOUNTS,
    );

    expect(lines).toHaveLength(1);
    expect(lines[0].amountCents).toBe(2700);
    expect(lines[0].categoryId).toBe('cat-tools');
  });

  it('金额与账单月摊额相同：照算，但加一句提醒', () => {
    const lines = buildReimbursementExpenseLines(
      claim({
        customFees: [{ category: 'TOOLS', amount: 37.5, description: '剪映' }],
      }),
      NOV,
      lookup,
      TOOL_BILL_AMOUNTS,
    );

    expect(lines).toHaveLength(1);
    expect(lines[0].amountCents).toBe(3750);
    expect(lines[0].title).toContain('疑似与固定账单重复');
  });

  it('金额对不上就不加提醒', () => {
    const lines = buildReimbursementExpenseLines(
      claim(),
      NOV,
      lookup,
      TOOL_BILL_AMOUNTS,
    );

    expect(lines[0].title).not.toContain('疑似与固定账单重复');
  });

  it('同月没有账单就不加提醒', () => {
    const lines = buildReimbursementExpenseLines(claim(), NOV, lookup);

    expect(lines).toHaveLength(1);
    expect(lines[0].title).not.toContain('疑似与固定账单重复');
  });
});

describe('日采报销单平台包装费与运费计入财务支出', () => {
  it('日采报销单的平台包装费计入包材、平台运费计入快递', () => {
    const lines = buildReimbursementExpenseLines(
      claim({
        customFees: [],
        platformPackagingFee: 1,
        platformShippingFee: 6,
        purchaseLists: [
          { kind: 'ORDER_DEMAND', shippingFee: null, packagingFee: null },
        ],
      }),
      NOV,
      lookup,
    );

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      categoryCode: 'PACKAGING_SUPPLIES',
      amountCents: 100,
      sourceType: 'REIMBURSEMENT',
      rowId: 'claim-1:PLATFORM_PACKAGING_FEE',
      title: '日采平台包装费',
    });
    expect(lines[1]).toMatchObject({
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: 600,
      sourceType: 'REIMBURSEMENT',
      rowId: 'claim-1:PLATFORM_SHIPPING_FEE',
      title: '日采平台运费',
    });
  });

  it('补货单已在采购侧记过包装费/运费时，报销侧不重复计入', () => {
    const lines = buildReimbursementExpenseLines(
      claim({
        customFees: [],
        platformPackagingFee: 1,
        platformShippingFee: 6,
        purchaseLists: [
          { kind: 'STOCK_REPLENISHMENT', shippingFee: 6, packagingFee: 1 },
        ],
      }),
      NOV,
      lookup,
    );

    expect(lines).toHaveLength(0);
  });

  it('驳回状态报销单的平台包装费不计入支出', () => {
    const lines = buildReimbursementExpenseLines(
      claim({
        status: 'REJECTED',
        customFees: [],
        platformPackagingFee: 1,
        purchaseLists: [
          { kind: 'ORDER_DEMAND', shippingFee: null, packagingFee: null },
        ],
      }),
      NOV,
      lookup,
    );

    expect(lines).toHaveLength(0);
  });
});
