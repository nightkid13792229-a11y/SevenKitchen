import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  SupplementOrderService,
  addMonths,
  resolvePackedExpiryDate,
} from '../../../src/application/supplement-shop/supplement-order.service';
import { SupplementPricingService } from '../../../src/application/supplement-shop/supplement-pricing.service';
import { SupplementShopConfigService } from '../../../src/application/supplement-shop/supplement-shop-config.service';
import { ShippingService } from '../../../src/application/shipping/shipping.service';
import { PrismaService } from '../../../src/infrastructure/prisma.service';
import type { SupplementShopConfigDto } from '../../../src/application/supplement-shop/supplement-shop-config.service';

function config(
  overrides: Partial<SupplementShopConfigDto> = {},
): SupplementShopConfigDto {
  return {
    enabled: true,
    markupMultiplier: 2,
    serviceFeeMode: 'PER_ORDER',
    serviceFeeAmount: 9.9,
    packagingFeePerBag: 0,
    priceRoundingMode: 'CEIL_TO_0_1',
    minOrderAmount: 0,
    roundUpUsage: true,
    maxPortionMultiplier: 3,
    maxTotalDays: 90,
    shippingMode: 'FLAT_RATE',
    flatShippingFee: 8,
    shippingTemplateId: null,
    freeShippingThreshold: null,
    powderShelfLifeMonths: 6,
    solidShelfLifeMonths: 9,
    oilShelfLifeMonths: 6,
    minRemainingShelfLifeDays: 90,
    aftersalePolicy: null,
    labelBrandName: 'Setar赛文的食堂',
    labelIncludeDesiccantNotice: true,
    updatedAt: null,
    ...overrides,
  };
}

/** 用内存对象模拟一张已付款的补剂订单 */
function buildOrder() {
  return {
    id: 'order-1',
    orderNo: 'SP20260918-001',
    userId: 'user-1',
    status: 'PAID',
    bagCount: 2,
    amountSupplement: 13.7,
    amountServiceFee: 9.9,
    amountPackaging: 0,
    amountGoods: 23.6,
    amountShipping: 8,
    amountTotal: 31.6,
    supplementCost: 6.79,
    shippingDescription: '补剂一口价运费 8.00 元',
    shippingAddressSnapshot: {
      recipientName: '赵晨',
      phone: '18628258025',
      region: { province: '四川省', city: '成都市', district: '锦江区' },
      detail: '龙湖天璞',
    },
    recipeId: null,
    recipeName: null,
    dogId: null,
    dogName: null,
    cycleDays: null,
    remark: null,
    paymentMethod: 'WECHAT_PAY',
    paymentStatus: 'SUCCESS',
    transactionId: null,
    paidAt: new Date('2026-09-18T10:00:00Z'),
    aftersaleType: null,
    aftersaleReason: null,
    aftersaleAt: null,
    trackingNumber: null,
    carrierCode: null,
    shippedAt: null,
    completedAt: null,
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date('2026-09-18T09:00:00Z'),
    items: [
      {
        id: 'item-kelp',
        ingredientId: 'kelp-id',
        name: '海藻粉',
        brand: 'NOW FOODS',
        productModel: '227g/瓶',
        physicalForm: 'POWDER',
        unit: '平勺',
        storageCondition: '避光、密封、阴凉干燥处保存',
        requestedAmount: 22.7,
        packedAmount: 23,
        unitCost: 0.035452,
        cost: 0.82,
        price: 1.7,
        bags: 1,
        shelfLifeMonths: 6,
        batchNo: null,
        sourceExpiryDate: null,
        packedExpiryDate: null,
        packedAt: null,
        createdAt: new Date('2026-09-18T09:00:00Z'),
      },
      {
        id: 'item-choline',
        ingredientId: 'choline-id',
        name: '胆碱片',
        brand: "NATURE'S WAY",
        productModel: '500mg胆碱/片',
        physicalForm: 'TABLET',
        unit: '片',
        requestedAmount: 5.48,
        packedAmount: 6,
        unitCost: 0.996,
        cost: 5.98,
        price: 12,
        bags: 1,
        shelfLifeMonths: 9,
        batchNo: null,
        sourceExpiryDate: null,
        packedExpiryDate: null,
        packedAt: null,
        createdAt: new Date('2026-09-18T09:00:00Z'),
      },
    ],
  };
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

describe('补剂订单 · 分装发货售后', () => {
  let service: SupplementOrderService;
  // 测试用的内存订单，字段会被逐条改写，因此不强类型
  let store: any;

  const mockPrismaService = {
    supplementOrder: {
      findUnique: jest.fn(),
      update: jest.fn(),
      groupBy: jest.fn(),
    },
    supplementOrderItem: { update: jest.fn() },
    $transaction: jest.fn(),
  } as any;

  const mockConfigService = { getConfig: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupplementOrderService,
        SupplementPricingService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: SupplementShopConfigService, useValue: mockConfigService },
        { provide: ShippingService, useValue: { calculateShippingFeePreview: jest.fn() } },
      ],
    }).compile();

    service = module.get(SupplementOrderService);
    jest.clearAllMocks();
    // 售后相关 mock 只在需要的用例里挂，避免影响「按状态汇总」的精确断言
    delete mockPrismaService.aftersaleCase;
    delete mockPrismaService.supplementOrder.findMany;
    delete mockPrismaService.supplementOrder.count;

    store = buildOrder();
    mockConfigService.getConfig.mockResolvedValue(config());

    mockPrismaService.supplementOrder.findUnique.mockImplementation(
      async ({ where }: any) => (where.id === store.id ? { ...store } : null),
    );
    mockPrismaService.supplementOrder.update.mockImplementation(
      async ({ data }: any) => {
        Object.assign(store, data);
        return { ...store };
      },
    );
    mockPrismaService.supplementOrderItem.update.mockImplementation(
      async ({ where, data }: any) => {
        const item = store.items.find((row: any) => row.id === where.id);
        if (item) Object.assign(item, data);
        return item;
      },
    );
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService),
    );
  });

  describe('标签效期算法', () => {
    it('取「原瓶到期日」与「分装日 + 效期系数」的较小值', () => {
      const packedAt = new Date('2026-09-18T10:00:00Z');

      // 原瓶更近 → 用原瓶到期日
      const nearSource = new Date('2027-01-31T00:00:00Z');
      expect(
        resolvePackedExpiryDate(packedAt, 9, nearSource).toISOString(),
      ).toBe(nearSource.toISOString());

      // 按规则算出来的更近 → 用规则值（2026-09-18 + 6 个月 = 2027-03-18）
      const farSource = new Date('2029-01-01T00:00:00Z');
      expect(
        resolvePackedExpiryDate(packedAt, 6, farSource)
          .toISOString()
          .slice(0, 10),
      ).toBe('2027-03-18');
    });

    it('月末加月份会收敛到当月最后一天，不会溢出到下个月', () => {
      // 8 月 31 日 + 6 个月 → 2 月 28 日，而不是 3 月 3 日
      const result = addMonths(new Date('2026-08-31T00:00:00Z'), 6);
      expect(result.toISOString().slice(0, 10)).toBe('2027-02-28');
    });
  });

  describe('人工确认收款', () => {
    it('待付款订单可以确认收款', async () => {
      store.status = 'PENDING_PAYMENT';

      const result = await service.confirmPayment('order-1', {
        transactionId: 'MANUAL-20260918-001',
      });

      expect(result.status).toBe('PAID');
      expect(result.paymentStatus).toBe('SUCCESS');
      expect(store.paymentMethod).toBe('OFFLINE_WECHAT');
      expect(store.payerAccount).toBe('PERSONAL_WECHAT');
      expect(store.transactionId).toBe('MANUAL-20260918-001');
      // 不该覆盖用户自己写的备注
      expect(store.remark).toBeNull();
    });

    it('已付款的订单不能重复确认', async () => {
      await expect(
        service.confirmPayment('order-1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('订单不存在时报 404', async () => {
      await expect(
        service.confirmPayment('nope', {}),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('分装', () => {
    it('填完全部袋子后写入标签效期并进入待发货', async () => {
      const result = await service.packOrder('order-1', {
        items: [
          {
            itemId: 'item-kelp',
            batchNo: 'KELP-2609',
            sourceExpiryDate: daysFromNow(400),
          },
          { itemId: 'item-choline', sourceExpiryDate: daysFromNow(500) },
        ],
      });

      expect(result.status).toBe('PACKED');

      const kelp = result.items.find((item) => item.id === 'item-kelp')!;
      expect(kelp.batchNo).toBe('KELP-2609');
      expect(kelp.packedAt).not.toBeNull();
      // 粉剂 6 个月，原瓶还有 400 天，取规则值（约 6 个月后）
      const kelpExpiry = new Date(kelp.packedExpiryDate!);
      expect(kelpExpiry.getTime()).toBeLessThan(new Date(daysFromNow(400)).getTime());

      const choline = result.items.find((item) => item.id === 'item-choline')!;
      // 片剂 9 个月 < 原瓶 500 天，取规则值
      expect(choline.packedExpiryDate).not.toBeNull();
    });

    it('漏填袋子会被拒绝，避免发出没有效期的货', async () => {
      await expect(
        service.packOrder('order-1', {
          items: [{ itemId: 'item-kelp', sourceExpiryDate: daysFromNow(400) }],
        }),
      ).rejects.toThrow(/还有 1 袋没填/);
    });

    it('原瓶剩余保质期低于下限时拒绝分装', async () => {
      await expect(
        service.packOrder('order-1', {
          items: [
            { itemId: 'item-kelp', sourceExpiryDate: daysFromNow(30) },
            { itemId: 'item-choline', sourceExpiryDate: daysFromNow(500) },
          ],
        }),
      ).rejects.toThrow(/不允许分装发货/);
    });

    it('分装行不属于本订单时拒绝', async () => {
      await expect(
        service.packOrder('order-1', {
          items: [
            { itemId: 'item-kelp', sourceExpiryDate: daysFromNow(400) },
            { itemId: 'item-choline', sourceExpiryDate: daysFromNow(500) },
            {
              itemId: '11111111-1111-4111-8111-111111111111',
              sourceExpiryDate: daysFromNow(400),
            },
          ],
        }),
      ).rejects.toThrow(/不属于这张订单/);
    });

    it('未付款的订单不能分装', async () => {
      store.status = 'PENDING_PAYMENT';

      await expect(
        service.packOrder('order-1', {
          items: [
            { itemId: 'item-kelp', sourceExpiryDate: daysFromNow(400) },
            { itemId: 'item-choline', sourceExpiryDate: daysFromNow(500) },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('发货', () => {
    it('已分装的订单填单号后发出', async () => {
      store.status = 'PACKED';

      const result = await service.shipOrder('order-1', {
        trackingNumber: 'YT1234567890',
        carrierCode: 'YTO',
      });

      expect(result.status).toBe('SHIPPED');
      expect(result.trackingNumber).toBe('YT1234567890');
      expect(result.carrierCode).toBe('YTO');
      expect(result.shippedAt).not.toBeNull();
    });

    it('已付款未分装也可以直接发货，并自动补分装日期/效期', async () => {
      // 2026-11-02：员工端取消分装工单，不再要求先分装。
      const result = await service.shipOrder('order-1', {
        trackingNumber: 'X',
        carrierCode: 'SF',
      });

      expect(result.status).toBe('SHIPPED');
      expect(result.shippedAt).not.toBeNull();
      for (const item of result.items) {
        expect(item.packedAt).not.toBeNull();
        expect(item.packedExpiryDate).not.toBeNull();
      }
    });

    it('未付款的订单不能发货', async () => {
      store.status = 'PENDING_PAYMENT';

      await expect(
        service.shipOrder('order-1', { trackingNumber: 'X' }),
      ).rejects.toThrow(/不能发货/);
    });

    it('单号为空时拒绝', async () => {
      store.status = 'PACKED';

      await expect(
        service.shipOrder('order-1', { trackingNumber: '   ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('取消与售后', () => {
    it('待付款订单可以取消', async () => {
      store.status = 'PENDING_PAYMENT';

      const result = await service.cancelOrder('order-1', {
        reason: '用户改需求',
      });

      expect(result.status).toBe('CANCELLED');
      expect(store.cancellationReason).toBe('用户改需求');
    });

    it('已付款订单不能直接取消，必须走退款', async () => {
      store.status = 'PAID';

      await expect(
        service.cancelOrder('order-1', { reason: '后台误点' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('已发货的订单不能直接取消，要走售后', async () => {
      store.status = 'SHIPPED';

      await expect(
        service.cancelOrder('order-1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('登记售后会记录类型与原因', async () => {
      store.status = 'SHIPPED';

      const result = await service.markAftersale('order-1', {
        type: 'REFUND',
        reason: '破损',
      });

      expect(result.status).toBe('AFTERSALE');
      expect(result.aftersaleType).toBe('REFUND');
      expect(result.aftersaleReason).toBe('破损');
    });

    it('售后原因是必填的', async () => {
      store.status = 'SHIPPED';

      await expect(
        service.markAftersale('order-1', { type: 'RESHIP', reason: '  ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('分装标签', () => {
    it('已付款未发货打标签：单套也附带 1 张外袋封面贴，分装日期按当天打印日期，真正打印后落库', async () => {
      const result = await service.getOrderLabels('order-1');

      const itemLabels = result.labels.filter((l) => l.labelType !== 'SET_COVER');
      const coverLabels = result.labels.filter((l) => l.labelType === 'SET_COVER');
      expect(itemLabels).toHaveLength(2);
      expect(coverLabels).toHaveLength(1);
      expect(coverLabels[0].labelId).toBe('cover#1');
      for (const label of itemLabels) {
        expect(label.packedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(label.expiryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(label.batchNo).toBeNull();
      }
      // 仅预览时不提前锁死旧日期；真正打印后才把分装日期与效期落库
      expect(store.items[0].packedAt).toBeNull();

      await service.recordLabelsPrinted(
        'order-1',
        result.labels.map((l) => l.labelId),
      );
      expect(store.items[0].packedAt).not.toBeNull();
      expect(store.items[0].packedExpiryDate).not.toBeNull();
    });

    it('未付款的订单不能打标签', async () => {
      store.status = 'PENDING_PAYMENT';

      await expect(service.getOrderLabels('order-1')).rejects.toThrow(
        /请先确认收款/,
      );
    });

    it('已发货订单保留当时冻结的分装日期与效期，含批号与储存条件', async () => {
      store.status = 'SHIPPED';
      const packedAt = new Date('2026-09-18T02:00:00Z');
      store.items[0].packedAt = packedAt;
      store.items[0].packedExpiryDate = new Date('2027-03-18T00:00:00Z');
      store.items[0].batchNo = 'B2609-01';
      store.items[1].packedAt = packedAt;
      store.items[1].packedExpiryDate = new Date('2027-06-18T00:00:00Z');

      const result = await service.getOrderLabels('order-1');

      expect(result.orderNo).toBe('SP20260918-001');
      expect(result.brandName).toBe('Setar赛文的食堂');
      expect(result.receiverName).toBe('赵晨');
      // 2 张小袋 + 1 张单套外袋封面贴
      expect(result.labels).toHaveLength(3);

      const kelp = result.labels[0];
      expect(kelp.productName).toBe('海藻粉');
      expect(kelp.amountText).toBe('23平勺');
      expect(kelp.packedDate).toBe('2026-09-18');
      expect(kelp.expiryDate).toBe('2027-03-18');
      expect(kelp.batchNo).toBe('B2609-01');
      expect(kelp.storageCondition).toBe('避光、密封、阴凉干燥处保存');
      expect(kelp.sourceProduct).toContain('NOW FOODS');
      expect(kelp.disclaimer).toContain('非直接食用');
      expect(kelp.disclaimer).toContain('干燥剂');
      expect(kelp.usageText).not.toContain('每日');
      expect(kelp.usageText).toBe('整袋加入');
    });

    it('售后中（AFTERSALE）历史单保留冻结分装日期，且单独补打封面贴不覆写小袋分装日期', async () => {
      store.status = 'AFTERSALE';
      const frozenAt = new Date('2026-10-01T02:00:00Z');
      store.items[0].packedAt = frozenAt;
      store.items[0].packedExpiryDate = new Date('2027-04-01T00:00:00Z');
      store.items[1].packedAt = frozenAt;
      store.items[1].packedExpiryDate = new Date('2027-07-01T00:00:00Z');

      const aftersaleLabels = await service.getOrderLabels('order-1');
      expect(aftersaleLabels.labels[0].packedDate).toBe('2026-10-01');

      // 未发货单单独补打 cover#1 不改小袋 packedAt
      store.status = 'PAID';
      await service.recordLabelsPrinted('order-1', ['cover#1']);
      expect(store.items[0].packedAt).toEqual(frozenAt);
    });

    it('标签用法文案区分粉剂整袋加入、容差内整粒整袋加入与明显多备余量的约用提示', async () => {
      store.status = 'PACKED';
      const packedAt = new Date('2026-09-18T02:00:00Z');
      // 1) 胶囊明显多备余量（1.5 → 2粒）：提示「本批约用：1.5粒」+ 温和余量提示
      store.items[0].packedAt = packedAt;
      store.items[0].packedExpiryDate = new Date('2027-03-18T00:00:00Z');
      store.items[0].requestedAmount = 1.5;
      store.items[0].packedAmount = 2;
      store.items[0].unit = '粒';
      // 2) 粉剂即使有 0.08g 进位差值（9.32g → 9.4g）：一律「整袋加入」，不暴露微量差值
      store.items[1].packedAt = packedAt;
      store.items[1].packedExpiryDate = new Date('2027-06-18T00:00:00Z');
      store.items[1].requestedAmount = 9.32;
      store.items[1].packedAmount = 9.4;
      store.items[1].unit = 'g';
      // 3) 胶囊接近整数（4.98 → 5粒 / 2.81 → 3粒）：在容差内直接「整袋加入」
      store.items.push({
        ...store.items[0],
        id: 'item-near-int',
        name: '胆碱胶囊',
        requestedAmount: 4.98,
        packedAmount: 5,
        unit: '粒',
      });
      // 4) 极小剂量胶囊（0.38 → 1粒）：最多 1 位小数，显示「本批约用：0.4粒」
      store.items.push({
        ...store.items[0],
        id: 'item-small-dose',
        name: '柠檬酸镁',
        requestedAmount: 0.38,
        packedAmount: 1,
        unit: '粒',
      });

      const result = await service.getOrderLabels('order-1');

      expect(result.labels[0].usageText).toBe('使用 1.5粒');
      expect(result.labels[0].actualUsageText).toBe('使用 1.5粒');
      expect(result.labels[0].actualUsageHint).toBe('');

      expect(result.labels[1].usageText).toBe('整袋加入');
      expect(result.labels[1].actualUsageText).toBe('整袋加入');
      expect(result.labels[1].actualUsageHint).toBe('');

      expect(result.labels[2].usageText).toBe('整袋加入');
      expect(result.labels[2].actualUsageText).toBe('整袋加入');
      expect(result.labels[2].actualUsageHint).toBe('');

      expect(result.labels[3].usageText).toBe('使用 0.4粒');
      expect(result.labels[3].actualUsageText).toBe('使用 0.4粒');
      expect(result.labels[3].actualUsageHint).toBe('');
    });

    it('加量后按袋展开：买 3 份就出 3 张，并带「第几袋 / 共几袋」', async () => {
      // 「加量」= 同一个补剂多做几袋**同样规格**的小袋，每袋都要贴一张标签。
      // 之前每个补剂只出一条记录，买 3 份的订单会有 2 袋没标签可贴 ——
      // 分装现场会直接卡住。
      store.status = 'PACKED';
      const packedAt = new Date('2026-09-18T02:00:00Z');
      store.items[0].packedAt = packedAt;
      store.items[0].packedExpiryDate = new Date('2027-03-18T00:00:00Z');
      store.items[0].bags = 3;
      store.items[1].packedAt = packedAt;
      store.items[1].packedExpiryDate = new Date('2027-06-18T00:00:00Z');
      store.items[1].bags = 1;

      const result = await service.getOrderLabels('order-1');

      // 3 袋 + 1 袋 + 3 张外袋套装封面贴
      const itemLabels = result.labels.filter((l) => l.labelType !== 'SET_COVER');
      const coverLabels = result.labels.filter((l) => l.labelType === 'SET_COVER');
      expect(itemLabels).toHaveLength(4);
      expect(coverLabels).toHaveLength(3);
      expect(result.labels).toHaveLength(7);
      // 列表 key 用它，必须唯一
      expect(new Set(result.labels.map((l) => l.labelId)).size).toBe(7);

      const kelp = itemLabels.filter((l) => l.productName === '海藻粉');
      expect(kelp.map((l) => l.bagIndex)).toEqual([1, 2, 3]);
      expect(kelp.every((l) => l.bagTotal === 3)).toBe(true);
      expect(coverLabels.map((l) => l.setIndex)).toEqual([1, 2, 3]);
      expect(coverLabels.every((l) => l.setTotal === 3)).toBe(true);
      // 局部套数不一致时：第 1 套含 2 袋（海藻粉 + 胆碱片），第 2/3 套仅含海藻粉 1 袋
      expect(coverLabels[0].coverItems).toHaveLength(2);
      expect(coverLabels[1].coverItems).toHaveLength(1);
      expect(coverLabels[2].coverItems).toHaveLength(1);
      // 每袋用量是同一个数：加量乘的是成本，不是量，袋子规格不变
      expect(new Set(kelp.map((l) => l.amountText)).size).toBe(1);
      expect(kelp[0].amountText).toBe('23平勺');

      const choline = result.labels.filter((l) => l.productName === '胆碱片');
      expect(choline).toHaveLength(1);
      expect(choline[0].bagIndex).toBe(1);
      expect(choline[0].bagTotal).toBe(1);
    });

    it('订单行没存储存条件时用默认值兜底', async () => {
      store.status = 'PACKED';
      store.items.forEach((item: any) => {
        item.packedAt = new Date('2026-09-18T02:00:00Z');
        item.packedExpiryDate = new Date('2027-03-18T00:00:00Z');
        (item as any).storageCondition = null;
      });

      const result = await service.getOrderLabels('order-1');

      expect(result.labels[0].storageCondition).toBe('避光、密封、阴凉干燥处保存');
    });

    it('订单不存在时报 404', async () => {
      await expect(service.getOrderLabels('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('工作台角标', () => {
    it('按状态汇总数量', async () => {
      mockPrismaService.supplementOrder.groupBy.mockResolvedValue([
        { status: 'PENDING_PAYMENT', _count: { _all: 3 } },
        { status: 'PAID', _count: { _all: 2 } },
        { status: 'PACKED', _count: { _all: 1 } },
      ]);

      const counts = await service.getStatusCounts();

      expect(counts).toEqual({ PENDING_PAYMENT: 3, PAID: 2, PACKED: 1 });
    });

    it('「售后中」按未完结售后单派生，不依赖订单 status', async () => {
      mockPrismaService.supplementOrder.groupBy.mockResolvedValue([
        { status: 'SHIPPED', _count: { _all: 2 } },
      ]);
      mockPrismaService.aftersaleCase = {
        findMany: jest.fn().mockResolvedValue([{ orderId: 'order-1' }]),
      };
      mockPrismaService.supplementOrder.count = jest.fn().mockResolvedValue(1);

      const counts = await service.getStatusCounts();

      expect(counts.AFTERSALE).toBe(1);
    });
  });

  describe('后台订单列表 · 售后中筛选', () => {
    it('把有未完结售后单的订单筛出来，而不是只看 status=AFTERSALE', async () => {
      mockPrismaService.aftersaleCase = {
        findMany: jest
          .fn()
          .mockResolvedValue([{ orderId: 'order-1', requestType: 'REFUND' }]),
      };
      mockPrismaService.supplementOrder.findMany = jest
        .fn()
        .mockResolvedValue([{ ...store }]);
      mockPrismaService.supplementOrder.count = jest.fn().mockResolvedValue(1);

      const result = await service.listAllOrders({ status: 'AFTERSALE' });

      expect(result.total).toBe(1);
      const where = mockPrismaService.supplementOrder.findMany.mock.calls[0][0]
        .where;
      // 未完结售后单的 orderId 必须进 where，旧的 AFTERSALE 状态也要兼容
      expect(JSON.stringify(where)).toContain('order-1');
      expect(JSON.stringify(where)).toContain('AFTERSALE');
    });

    it('已退款成功的售后单把 refundStatus/金额补给订单视图（前端据此显示已退款）', async () => {
      mockPrismaService.aftersaleCase = {
        findMany: jest.fn(({ where }: any) =>
          where?.refundStatus === 'SUCCESS'
            ? [
                {
                  orderId: 'order-1',
                  refundAmount: 28.7,
                  refundedAt: new Date('2026-11-02T07:49:04Z'),
                },
              ]
            : [],
        ),
      };
      mockPrismaService.supplementOrder.findMany = jest
        .fn()
        .mockResolvedValue([{ ...store }]);
      mockPrismaService.supplementOrder.count = jest.fn().mockResolvedValue(1);

      const result = await service.listAllOrders({});

      expect(result.items[0].refundStatus).toBe('SUCCESS');
      expect(result.items[0].refundAmount).toBe(28.7);
    });
  });

  describe('管理员一键拆套（splitOrderSets）', () => {
    it('将未发货的单套订单平均拆为 3 套：更新每套用量、套数、总袋数与标签重量，且顾客实付金额不变', async () => {
      store.status = 'PAID';
      store.portionMultiplier = 1;
      store.bagCount = 2;
      store.amountTotal = 134;
      store.items[0].requestedAmount = 12.0524;
      store.items[0].packedAmount = 13;
      store.items[0].unit = '粒';
      store.items[0].bags = 1;
      (store.items[0] as any).dosageSnapshot = {
        totalWeightG: 8940,
        lines: [{ calculatedAmount: 12.0524 }],
      };
      store.items[1].requestedAmount = 39.951;
      store.items[1].packedAmount = 40;
      store.items[1].unit = 'g';
      store.items[1].bags = 1;
      (store.items[1] as any).dosageSnapshot = {
        totalWeightG: 8940,
        lines: [{ calculatedAmount: 39.951 }],
      };

      const updated = await service.splitOrderSets(
        'order-1',
        { targetSets: 3 },
        'admin-1',
      );

      expect(updated.portionMultiplier).toBe(3);
      expect(updated.bagCount).toBe(6);
      expect(updated.amountTotal).toBe(134);
      expect(updated.items[0].bags).toBe(3);
      expect(updated.items[0].packedAmount).toBe(5);
      expect(updated.items[1].bags).toBe(3);
      expect(updated.items[1].packedAmount).toBe(13.4);
      expect((updated.items[0].dosageSnapshot as any).totalWeightG).toBe(2980);
      expect((updated.items[0].dosageSnapshot as any).splitToSets).toBe(3);

      // 生成标签应自动产出 6 张小袋标签 + 3 张外袋套装封面贴，且每套食材重量为 2980g
      const labelRes = await service.getOrderLabels('order-1');
      const itemLabels = labelRes.labels.filter((l) => l.labelType !== 'SET_COVER');
      const coverLabels = labelRes.labels.filter((l) => l.labelType === 'SET_COVER');
      expect(itemLabels).toHaveLength(6);
      expect(coverLabels).toHaveLength(3);
      expect(itemLabels[0].recipeSpecText).toContain('每套配2980g食材');
      expect(coverLabels[0].totalWeightG).toBe(2980);
      expect(coverLabels[0].coverItems).toHaveLength(2);
    });

    it('已经是多套或已发货订单拒绝重复拆套', async () => {
      store.status = 'PAID';
      store.portionMultiplier = 3;
      await expect(
        service.splitOrderSets('order-1', { targetSets: 3 }, 'admin-1'),
      ).rejects.toThrow('已经是多套分装');

      store.portionMultiplier = 1;
      store.status = 'SHIPPED';
      await expect(
        service.splitOrderSets('order-1', { targetSets: 3 }, 'admin-1'),
      ).rejects.toThrow('仅未发货订单支持');

      store.status = 'PAID';
      await expect(
        service.splitOrderSets('order-1', { targetSets: 2.5 }, 'admin-1'),
      ).rejects.toThrow('2~10 的整数');

      (store as any).refundStatus = 'PROCESSING';
      await expect(
        service.splitOrderSets('order-1', { targetSets: 3 }, 'admin-1'),
      ).rejects.toThrow('退款处理中');
      (store as any).refundStatus = null;

      (mockPrismaService as any).aftersaleCase = {
        count: jest.fn().mockResolvedValue(1),
      };
      await expect(
        service.splitOrderSets('order-1', { targetSets: 3 }, 'admin-1'),
      ).rejects.toThrow('未完结退款售后');
      (mockPrismaService as any).aftersaleCase = {
        count: jest.fn().mockResolvedValue(0),
      };
    });
  });
});
