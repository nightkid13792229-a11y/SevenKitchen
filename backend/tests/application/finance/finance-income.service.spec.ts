import { FinanceIncomeService } from 'src/application/finance/finance-income.service';
import { monthRange } from 'src/application/finance/finance-period';

const period = monthRange('2026-11');

const sh = (iso: string) => new Date(`${iso}+08:00`);
const utc = (iso: string) => new Date(iso);

/**
 * 按 `where.refundedAt` 区分补剂「收入取数」与「退款取数」：
 * 真实 Prisma 会用 where 过滤，mock 里没有 where 就会把同一批数据喂给两次取数。
 */
const makePrisma = (data: any = {}) => ({
  order: { findMany: jest.fn().mockResolvedValue(data.orders ?? []) },
  supplementOrder: {
    findMany: jest.fn((args: any) =>
      Promise.resolve(
        args?.where?.refundedAt
          ? (data.supplementRefunds ?? data.supplements ?? [])
          : (data.supplements ?? []),
      ),
    ),
  },
  customRecipeOrder: {
    findMany: jest.fn((args: any) => {
      const where = args?.where ?? {};
      if (where.refundedAt) {
        return Promise.resolve(data.customRefunds ?? []);
      }
      if (where.offlineRefundedAt) {
        return Promise.resolve(data.customOfflineRefunds ?? []);
      }
      return Promise.resolve(data.customRecipes ?? []);
    }),
  },
  orderRefundRecord: {
    findMany: jest.fn().mockResolvedValue(data.orderRefunds ?? []),
  },
  orderOfflineRefund: {
    findMany: jest.fn().mockResolvedValue(data.offlineRefunds ?? []),
  },
  supplementOfflineRefund: {
    findMany: jest.fn().mockResolvedValue(data.supplementOfflineRefunds ?? []),
  },
  customRecipeOfflineRefund: {
    findMany: jest.fn().mockResolvedValue(data.customChildOfflineRefunds ?? []),
  },
  financeManualEntry: {
    findMany: jest.fn().mockResolvedValue(data.manualIncomes ?? []),
  },
});

describe('FinanceIncomeService', () => {
  it('区分线上与线下收款，线下不收手续费', async () => {
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'o1',
          amountTotal: 100,
          paymentMethod: 'WECHAT_PAY',
          paidAt: utc('2026-11-02T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
        {
          id: 'o2',
          amountTotal: 200,
          paymentMethod: 'OFFLINE_WECHAT',
          paidAt: utc('2026-11-02T03:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.orderOnline).toBe(100);
    expect(r.orderOffline).toBe(200);
    expect(r.grossTotal).toBe(300);
    expect(r.fee).toBe(0.6);
  });

  it('历史 OFFLINE 标记按线下计，不收手续费', async () => {
    // 2026-06 起的旧代客单记的是 'OFFLINE'（钱进个人账户），不能当线上收 6‰
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'legacy-1',
          amountTotal: 500,
          paymentMethod: 'OFFLINE',
          paidAt: utc('2026-11-03T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.orderOnline).toBe(0);
    expect(r.orderOffline).toBe(500);
    expect(r.fee).toBe(0);
  });

  it('排除 0 元单、补发单、重做单与 RESHIP', async () => {
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'a',
          amountTotal: 0,
          paymentMethod: 'RESHIP',
          paidAt: utc('2026-11-03T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: 'x',
        },
        {
          id: 'b',
          amountTotal: 500,
          paymentMethod: 'WECHAT_PAY',
          paidAt: utc('2026-11-03T02:00:00Z'),
          remakeFromOrderId: 'y',
          reshipFromOrderId: null,
        },
        {
          id: 'c',
          amountTotal: 300,
          paymentMethod: 'WECHAT_PAY',
          paidAt: utc('2026-11-03T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
        {
          id: 'd',
          amountTotal: 0,
          paymentMethod: 'WECHAT_PAY',
          paidAt: utc('2026-11-03T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.orderOnline).toBe(300);
    expect(r.grossTotal).toBe(300);
  });

  it('补剂与定制食谱分别计入，退款冲减并区分历史订单退款', async () => {
    const prisma: any = makePrisma({
      supplements: [
        {
          id: 's1',
          amountTotal: 400,
          paidAt: utc('2026-11-04T02:00:00Z'),
        },
      ],
      customRecipes: [
        {
          id: 'c1',
          actualPaidAmount: 299,
          amount: 300,
          paymentConfirmedAt: utc('2026-11-04T03:00:00Z'),
        },
      ],
      orderRefunds: [
        {
          amount: 50,
          success: true,
          order: { paidAt: utc('2026-10-20T03:00:00Z') },
        },
        {
          amount: 20,
          success: true,
          order: { paidAt: utc('2026-11-01T03:00:00Z') },
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.supplement).toBe(400);
    expect(r.customRecipe).toBe(299);
    expect(r.grossTotal).toBe(699);
    expect(r.refundTotal).toBe(70);
    expect(r.historicalRefundTotal).toBe(50);
    expect(r.netTotal).toBe(629);
  });

  it('补剂退款冲减收入，手续费按线上基数计', async () => {
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'o1',
          amountTotal: 1000,
          paymentMethod: 'WECHAT_PAY',
          paidAt: utc('2026-11-02T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
      supplements: [
        {
          id: 's1',
          amountTotal: 400,
          paidAt: utc('2026-11-04T02:00:00Z'),
          refundAmount: 100,
          refundedAt: utc('2026-11-06T02:00:00Z'),
          paymentMethod: 'WECHAT_PAY',
        },
      ],
      orderRefunds: [
        {
          amount: 500,
          success: true,
          order: { paidAt: utc('2026-11-02T02:00:00Z') },
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.supplement).toBe(400);
    expect(r.refundTotal).toBe(600);
    // (1000 订单 + 400 补剂 − 500 订单退款 − 100 补剂退款) × 0.006 = 4.8
    expect(r.fee).toBe(4.8);
    expect(r.netTotal).toBe(800);
  });

  it('线下退款登记计入退款、区分历史退款，且不冲回手续费', async () => {
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'o1',
          amountTotal: 200,
          paymentMethod: 'OFFLINE_WECHAT',
          paidAt: utc('2026-11-02T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
      offlineRefunds: [
        {
          amount: 30,
          refundedAt: sh('2026-11-05T00:00:00'),
          order: { paidAt: utc('2026-11-02T02:00:00Z') },
        },
        {
          amount: 50,
          refundedAt: sh('2026-11-06T00:00:00'),
          order: { paidAt: utc('2026-10-20T02:00:00Z') },
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.orderOffline).toBe(200);
    expect(r.refundTotal).toBe(80);
    expect(r.historicalRefundTotal).toBe(50);
    expect(r.netTotal).toBe(120);
    expect(r.fee).toBe(0);
  });

  it('定制食谱赠送单不计收入，实收缺失时用报价，线下渠道不收手续费', async () => {
    const prisma: any = makePrisma({
      customRecipes: [
        {
          id: 'gift',
          amount: 299,
          actualPaidAmount: null,
          isGift: true,
          paymentChannel: null,
          paymentConfirmedAt: utc('2026-11-04T03:00:00Z'),
        },
        {
          id: 'offline',
          amount: 199,
          actualPaidAmount: 180,
          isGift: false,
          paymentChannel: 'OFFLINE_WECHAT',
          paymentConfirmedAt: utc('2026-11-05T03:00:00Z'),
        },
        {
          id: 'online',
          amount: 300,
          actualPaidAmount: null,
          isGift: false,
          paymentChannel: 'WECHAT_ONLINE',
          paymentConfirmedAt: utc('2026-11-06T03:00:00Z'),
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.customRecipe).toBe(480);
    expect(r.grossTotal).toBe(480);
    // 只有 300 的线上定制食谱计手续费
    expect(r.fee).toBe(1.8);
  });

  it('定制食谱线上退款冲减收入，并冲回对应手续费', async () => {
    const prisma: any = makePrisma({
      customRecipes: [
        {
          id: 'c1',
          amount: 299,
          actualPaidAmount: 299,
          isGift: false,
          paymentChannel: 'WECHAT_ONLINE',
          paymentConfirmedAt: utc('2026-11-03T03:00:00Z'),
        },
      ],
      customRefunds: [
        {
          refundAmount: 299,
          refundedAt: utc('2026-11-08T03:00:00Z'),
          paymentConfirmedAt: utc('2026-11-03T03:00:00Z'),
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.customRecipe).toBe(299);
    expect(r.refundTotal).toBe(299);
    expect(r.netTotal).toBe(0);
    // 全额退款后线上实收与退款轧差为 0，手续费也应归零（未冲回会得到 1.79）
    expect(r.fee).toBe(0);
  });

  it('定制食谱线下退款只减收入，不冲回手续费', async () => {
    const prisma: any = makePrisma({
      customRecipes: [
        {
          id: 'c1',
          amount: 600,
          actualPaidAmount: 600,
          isGift: false,
          paymentChannel: 'WECHAT_ONLINE',
          paymentConfirmedAt: utc('2026-11-03T03:00:00Z'),
        },
      ],
      customOfflineRefunds: [
        {
          offlineRefundAmount: 200,
          offlineRefundedAt: utc('2026-11-08T03:00:00Z'),
          paymentConfirmedAt: utc('2026-11-03T03:00:00Z'),
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.customRecipe).toBe(600);
    expect(r.refundTotal).toBe(200);
    expect(r.netTotal).toBe(400);
    // 线下退款没有撤销微信支付：手续费仍是 600 × 0.006 = 3.6（误冲回会变成 2.4）
    expect(r.fee).toBe(3.6);
  });

  it('起账日前的定制食谱单在 11 月退款，计入历史订单退款', async () => {
    const prisma: any = makePrisma({
      customRecipes: [],
      customRefunds: [
        {
          refundAmount: 300,
          refundedAt: utc('2026-11-09T03:00:00Z'),
          paymentConfirmedAt: utc('2026-10-20T03:00:00Z'),
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.customRecipe).toBe(0);
    expect(r.refundTotal).toBe(300);
    expect(r.historicalRefundTotal).toBe(300);
    expect(r.netTotal).toBe(-300);
    expect(r.fee).toBe(-1.8);
  });

  it('补剂历史订单退款单独归集，并按线上退款冲回手续费', async () => {
    const prisma: any = makePrisma({
      supplements: [],
      supplementRefunds: [
        {
          id: 's-old',
          refundAmount: 60,
          refundedAt: utc('2026-11-07T02:00:00Z'),
          paidAt: utc('2026-10-10T02:00:00Z'),
          paymentMethod: 'WECHAT_PAY',
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.supplement).toBe(0);
    expect(r.refundTotal).toBe(60);
    expect(r.historicalRefundTotal).toBe(60);
    expect(r.netTotal).toBe(-60);
    expect(r.fee).toBe(-0.36);
  });

  it('手工收入计入净收入，但不计手续费', async () => {
    const prisma: any = makePrisma({
      manualIncomes: [
        {
          id: 'mi1',
          amount: 80,
          occurredAt: utc('2026-11-09T02:00:00Z'),
          incomeCategory: 'OTHER_INCOME',
          title: '广告返现',
          payerAccount: 'CASH',
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    expect(r.manualIncome).toBe(80);
    expect(r.grossTotal).toBe(80);
    expect(r.netTotal).toBe(80);
    // 手工收入没有线上支付渠道，不产生手续费
    expect(r.fee).toBe(0);
  });

  it('把期间与排除条件下推到查询，而不是全表捞回内存过滤', async () => {
    const prisma: any = makePrisma();
    await new FinanceIncomeService(prisma).getIncome(period, 0.006);

    const orderWhere = prisma.order.findMany.mock.calls[0][0].where;
    expect(orderWhere).toMatchObject({
      paidAt: { gte: period.from, lte: period.to },
      amountTotal: { gt: 0 },
      remakeFromOrderId: null,
      reshipFromOrderId: null,
    });
    expect(orderWhere.OR).toEqual([
      { paymentMethod: null },
      { paymentMethod: { notIn: ['RESHIP', 'SELF_USE'] } },
    ]);

    const supplementCalls = prisma.supplementOrder.findMany.mock.calls;
    expect(supplementCalls[0][0].where).toMatchObject({
      paidAt: { gte: period.from, lte: period.to },
      amountTotal: { gt: 0 },
    });
    expect(supplementCalls[1][0].where).toMatchObject({
      refundedAt: { gte: period.from, lte: period.to },
      refundAmount: { gt: 0 },
    });

    expect(
      prisma.customRecipeOrder.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      paymentConfirmedAt: { gte: period.from, lte: period.to },
      isGift: false,
    });
    expect(
      prisma.customRecipeOrder.findMany.mock.calls[1][0].where,
    ).toMatchObject({
      refundedAt: { gte: period.from, lte: period.to },
      refundAmount: { gt: 0 },
    });
    expect(
      prisma.customRecipeOrder.findMany.mock.calls[2][0].where,
    ).toMatchObject({
      offlineRefundedAt: { gte: period.from, lte: period.to },
      offlineRefundAmount: { gt: 0 },
    });
    expect(
      prisma.orderRefundRecord.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      success: true,
      successTime: { gte: period.from, lte: period.to },
    });
    expect(
      prisma.orderOfflineRefund.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      voidedAt: null,
      refundedAt: { gte: period.from, lte: period.to },
    });
  });

  it('Task 6 (4A 财务新老划断): 历史 MANUAL 补剂单保持线上口径，新 OFFLINE_* 走线下账户且不扣手续费，补剂线下退款不冲回手续费', async () => {
    const prisma: any = makePrisma({
      supplements: [
        {
          id: 's-legacy-manual',
          orderNo: 'SP-LEGACY',
          amountTotal: 100,
          paymentMethod: 'MANUAL',
          payerAccount: null,
          paidAt: utc('2026-11-05T02:00:00Z'),
        },
        {
          id: 's-new-offline',
          orderNo: 'SP-NEW',
          amountTotal: 200,
          paymentMethod: 'OFFLINE_WECHAT',
          payerAccount: 'PERSONAL_WECHAT',
          paidAt: utc('2026-11-06T02:00:00Z'),
        },
      ],
      supplementRefunds: [],
      supplementOfflineRefunds: [
        {
          id: 'sor-1',
          amount: 100,
          refundedAt: utc('2026-11-07T00:00:00Z'),
          payerAccount: 'PERSONAL_WECHAT',
          voidedAt: null,
          order: {
            id: 's-legacy-manual',
            orderNo: 'SP-LEGACY',
            paidAt: utc('2026-11-05T02:00:00Z'),
          },
        },
      ],
    });

    const service = new FinanceIncomeService(prisma);
    const r = await service.getIncome(period, 0.006);

    expect(r.supplement).toBe(300);
    expect(r.refundTotal).toBe(100);
    expect(r.netTotal).toBe(200);
    // 只有历史 MANUAL 100 算线上收款 -> 手续费 100 * 0.006 = 0.6；
    // 新 OFFLINE_WECHAT 200 不算手续费，且 SupplementOfflineRefund 100 不冲回手续费！
    expect(r.fee).toBe(0.6);
  });

  it('Task 6 (2A): CustomRecipeOfflineRefund 非作废行计入线下退款，不与历史内联重复统计', async () => {
    const prisma: any = makePrisma({
      customRecipes: [
        {
          id: 'cr-1',
          orderId: 'CR001',
          amount: 300,
          actualPaidAmount: 300,
          isGift: false,
          paymentChannel: 'OFFLINE_WECHAT',
          payerAccount: 'PERSONAL_WECHAT',
          paymentConfirmedAt: utc('2026-11-05T02:00:00Z'),
        },
      ],
      // 同一笔订单如果同时有内联字段和子表行，必须去重不重复计算
      customOfflineRefunds: [
        {
          id: 'cr-1',
          orderId: 'CR001',
          offlineRefundAmount: 300,
          offlineRefundedAt: utc('2026-11-06T02:00:00Z'),
          paymentConfirmedAt: utc('2026-11-05T02:00:00Z'),
        },
      ],
      customChildOfflineRefunds: [
        {
          id: 'cro-1',
          orderId: 'cr-1',
          amount: 120,
          refundedAt: utc('2026-11-06T00:00:00Z'),
          payerAccount: 'PERSONAL_WECHAT',
          voidedAt: null,
          order: {
            id: 'cr-1',
            orderId: 'CR001',
            paymentConfirmedAt: utc('2026-11-05T02:00:00Z'),
          },
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);
    expect(r.customRecipe).toBe(300);
    expect(r.refundTotal).toBe(120);
    expect(r.netTotal).toBe(180);
    expect(r.fee).toBe(0);
  });

  it('Spec 2: 显式排除 isSelfUse=true 与 SELF_USE 通道（即使出现异常非零金额），收入与手续费均为 0', async () => {
    const prisma: any = makePrisma({
      orders: [
        {
          id: 'food-self-rogue',
          orderNo: 'SK-SELF-1',
          amountTotal: 199,
          paymentMethod: 'SELF_USE',
          isSelfUse: true,
          paidAt: utc('2026-11-05T02:00:00Z'),
          remakeFromOrderId: null,
          reshipFromOrderId: null,
        },
      ],
      customRecipes: [
        {
          id: 'cr-self-rogue',
          orderId: 'CR-SELF-1',
          amount: 299,
          actualPaidAmount: 299,
          isGift: false,
          isSelfUse: true,
          paymentChannel: 'SELF_USE',
          paymentConfirmedAt: utc('2026-11-05T03:00:00Z'),
        },
      ],
    });

    const r = await new FinanceIncomeService(prisma).getIncome(period, 0.006);
    expect(r.orderOnline).toBe(0);
    expect(r.orderOffline).toBe(0);
    expect(r.customRecipe).toBe(0);
    expect(r.grossTotal).toBe(0);
    expect(r.fee).toBe(0);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isSelfUse: false }),
      }),
    );
    expect(prisma.customRecipeOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isSelfUse: false }),
      }),
    );
  });
});
