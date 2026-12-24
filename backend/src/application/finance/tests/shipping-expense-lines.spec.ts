import { loadShippingExpenseLines } from '../finance-expense.service';

describe('loadShippingExpenseLines (fresh + supplement orders)', () => {
  const period = {
    from: new Date('2026-12-01T00:00:00+08:00'),
    to: new Date('2026-12-31T23:59:59.999+08:00'),
  };

  it('includes both fresh food orders and supplement orders under PERSONAL_WECHAT', async () => {
    const prisma: any = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-fresh-1',
            orderNo: 'SK20261221-001',
            actualShippingFee: '31.60',
            shippedAt: new Date('2026-12-21T13:51:05Z'),
          },
        ]),
      },
      supplementOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ord-supp-1',
            orderNo: 'SP20261223-001',
            actualShippingFee: '20.24',
            shippedAt: new Date('2026-12-24T12:39:47Z'),
          },
        ]),
      },
    };

    const lines = await loadShippingExpenseLines(prisma, period);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: 3160,
      sourceType: 'SHIPPING',
      sourceId: 'ord-fresh-1',
      sourceNo: 'SK20261221-001',
      title: '订单快递费 SK20261221-001',
      payerAccount: 'PERSONAL_WECHAT',
    });
    expect(lines[1]).toMatchObject({
      categoryCode: 'LOGISTICS_DELIVERY',
      amountCents: 2024,
      sourceType: 'SHIPPING',
      sourceId: 'ord-supp-1',
      rowId: 'ord-supp-1:supplement-shipping',
      sourceNo: 'SP20261223-001',
      title: '补剂快递费 SP20261223-001',
      payerAccount: 'PERSONAL_WECHAT',
    });
    expect(prisma.supplementOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          noShippingRequired: false,
          actualShippingFee: { not: null },
        }),
      }),
    );
  });
});
