import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SupplementOrderService } from '../../../src/application/supplement-shop/supplement-order.service';
import { SupplementPricingService } from '../../../src/application/supplement-shop/supplement-pricing.service';
import { SupplementShopConfigService } from '../../../src/application/supplement-shop/supplement-shop-config.service';
import { ShippingService } from '../../../src/application/shipping/shipping.service';
import { PrismaService } from '../../../src/infrastructure/prisma.service';
import type { SupplementShopConfigDto } from '../../../src/application/supplement-shop/supplement-shop-config.service';
import { TimezoneUtil } from '../../../src/utils/timezone.util';

const KELP_ID = 'b5cf5421-69a7-47fc-a926-8722d9b7bcc2';
const CHOLINE_ID = 'a086e0d6-2765-4376-afac-b05483ba9ae9';
const OFFLINE_ID = 'ffffffff-1111-2222-3333-444444444444';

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
    bulkBagThreshold: 60,
    paymentTimeoutMinutes: 30,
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

function kelpIngredient(overrides: Record<string, unknown> = {}) {
  return {
    id: KELP_ID,
    name: '海藻粉',
    brand: 'NOW FOODS',
    productModel: '227g/瓶，450mcg碘/平勺，2522平勺/瓶',
    type: 'SUPPLEMENT',
    baseUnit: 'PCS',
    unitDisplayLabel: '平勺',
    purchaseUnit: '瓶',
    purchaseToBaseRatio: 2522,
    currentPricePerPurchaseUnit: 89.41,
    physicalForm: 'POWDER',
    supplementRetailEnabled: true,
    properties: { display_unit: '平勺' },
    ...overrides,
  };
}

describe('SupplementOrderService', () => {
  let service: SupplementOrderService;
  let createdOrders: any[];

  const mockPrismaService = {
    ingredient: { findMany: jest.fn() },
    address: { findUnique: jest.fn() },
    supplementOrder: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    aftersaleCase: { findMany: jest.fn() },
    orderSequence: { upsert: jest.fn() },
    $transaction: jest.fn(),
  } as any;

  const mockConfigService = { getConfig: jest.fn() };
  const mockShippingService = { calculateShippingFeePreview: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupplementOrderService,
        SupplementPricingService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: SupplementShopConfigService, useValue: mockConfigService },
        { provide: ShippingService, useValue: mockShippingService },
      ],
    }).compile();

    service = module.get(SupplementOrderService);
    jest.clearAllMocks();

    createdOrders = [];

    mockConfigService.getConfig.mockResolvedValue(config());
    mockPrismaService.ingredient.findMany.mockResolvedValue([
      kelpIngredient(),
      kelpIngredient({
        id: CHOLINE_ID,
        name: '胆碱片',
        brand: "NATURE'S WAY",
        productModel: '500mg胆碱/片 100 片/瓶',
        baseUnit: 'PCS',
        unitDisplayLabel: '片',
        purchaseToBaseRatio: 100,
        currentPricePerPurchaseUnit: 99.6,
        physicalForm: 'TABLET',
      }),
      kelpIngredient({
        id: OFFLINE_ID,
        name: '海带片',
        supplementRetailEnabled: false,
      }),
    ]);
    mockPrismaService.address.findUnique.mockResolvedValue({
      id: 'addr-1',
      userId: 'user-1',
      recipientName: '张三',
      phone: '13800000000',
      region: { province: '广东省', city: '深圳市', district: '南山区' },
      detail: '科技园 1 号',
    });
    mockPrismaService.orderSequence.upsert.mockResolvedValue({
      dateKey: '20260918',
      lastSeq: 7,
    });
    mockPrismaService.$transaction.mockImplementation(async (callback: any) =>
      callback(mockPrismaService),
    );
    mockPrismaService.supplementOrder.create.mockImplementation(
      async ({ data }: any) => {
        const itemsCreate = data.items?.create || [];
        const row = {
          id: 'order-uuid-1',
          createdAt: new Date('2026-09-18T10:00:00Z'),
          ...data,
          itemsCreate,
          items: itemsCreate.map((item: any, index: number) => ({
            id: `item-${index}`,
            createdAt: new Date('2026-09-18T10:00:00Z'),
            batchNo: null,
            sourceExpiryDate: null,
            packedExpiryDate: null,
            packedAt: null,
            ...item,
          })),
        };
        createdOrders.push(row);
        return { id: row.id };
      },
    );
    mockPrismaService.supplementOrder.findFirst.mockImplementation(
      async ({ where }: any) => {
        const found = createdOrders.find((row) => {
          if (where.id !== undefined && row.id !== where.id) return false;
          if (where.userId !== undefined && row.userId !== where.userId) {
            return false;
          }
          if (
            where.clientRequestId !== undefined &&
            row.clientRequestId !== where.clientRequestId
          ) {
            return false;
          }
          return true;
        });
        return found ?? null;
      },
    );
    mockPrismaService.supplementOrder.findUnique.mockImplementation(
      async ({ where }: any) =>
        createdOrders.find((row) => row.id === where.id) ?? null,
    );
    mockPrismaService.supplementOrder.findMany.mockResolvedValue([]);
    mockPrismaService.supplementOrder.count.mockResolvedValue(0);
    mockPrismaService.aftersaleCase.findMany.mockResolvedValue([]);
    mockShippingService.calculateShippingFeePreview.mockResolvedValue({
      amountShipping: 8,
      templateId: 'tpl',
      ruleAppliedDescription: '一口价',
    });
  });

  describe('报价', () => {
    it('用服务端档案现算价格，客户端只需给 id 和用量', async () => {
      const result = await service.quote({
        lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
      });

      expect(result.enabled).toBe(true);
      expect(result.unavailable).toEqual([]);
      expect(result.quote.lines).toHaveLength(1);
      expect(result.quote.lines[0].name).toBe('海藻粉');
      expect(result.quote.lines[0].unit).toBe('平勺');
      expect(result.quote.lines[0].packedAmount).toBe(23);
      expect(result.quote.lines[0].price).toBe(1.7);
      // 2026-09-24：运费向客户收取并逐项展示。fixture 没设包邮门槛 → 收一口价 8 元
      expect(result.quote.freeShipping).toBe(false);
      expect(result.quote.shippingFee).toBe(8);
      expect(result.quote.total).toBeCloseTo(1.7 + 9.9 + 8, 2);
    });

    it('加量：份数翻倍，服务费不变，袋数翻倍', async () => {
      const result = await service.quote({
        lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
        portionMultiplier: 3,
        cycleDays: 30,
      });

      expect(result.quote.portionMultiplier).toBe(3);
      // 2026-11-01：补剂不再有"天"，总天数/每天成本恒为 null
      expect(result.quote.totalDays).toBeNull();
      // 服务费按单收，加量后仍是 9.9 —— 这正是加量的意义所在
      expect(result.quote.serviceFee).toBe(9.9);
      expect(result.quote.bagCount).toBe(3);
      expect(result.quote.perDayCost).toBeNull();
    });

    it('★ 天数不再参与份数上限：老客户端传 40 天也不会被卡', async () => {
      // 以前 40 天 × 3 份 = 120 天会被效期红线拒掉；效期计算已整体移除
      const result = await service.quote({
        lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
        portionMultiplier: 3,
        cycleDays: 40,
      } as any);
      expect(result.quote.portionMultiplier).toBe(3);
      expect(result.quote.maxPortionMultiplier).toBe(3);
    });

    it('加量：不再有产品上限，5 套照算，100 套才拒绝', async () => {
      const five = await service.quote({
        lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
        portionMultiplier: 5,
      });
      expect(five.quote.portionMultiplier).toBe(5);
      await expect(
        service.quote({
          lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
          portionMultiplier: 100,
        }),
      ).rejects.toThrow(/1~99/);
    });

    it('加量：份数必须是正整数，0 和负数直接拒绝', async () => {
      for (const bad of [0, -1]) {
        await expect(
          service.quote({
            lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
            portionMultiplier: bad,
            cycleDays: 30,
          }),
        ).rejects.toThrow(/1~99 的整数/);
      }
    });

    it('全部补剂都不可买时，返回零值报价而不是报错', async () => {
      const result = await service.quote({
        lines: [{ ingredientId: OFFLINE_ID, amount: 5 }],
      });

      expect(result.quote.lines).toEqual([]);
      expect(result.quote.bagCount).toBe(0);
      expect(result.quote.total).toBe(0);
      expect(result.quote.portionOptions).toEqual([]);
      // 老客户端靠这个数字渲染三张卡
      expect(result.quote.maxPortionMultiplier).toBe(3);
      expect(result.unavailable).toHaveLength(1);
    });

    it('报价响应带上最低起送、支付超时、大单提示袋数', async () => {
      const result = await service.quote({
        lines: [{ ingredientId: KELP_ID, amount: 22.7 }],
      });

      expect(result.minOrderAmount).toBe(0);
      expect(result.paymentTimeoutMinutes).toBe(30);
      expect(result.bulkBagThreshold).toBe(60);
    });

    it('未上架的补剂进入 unavailable，但其余仍可报价', async () => {
      const result = await service.quote({
        lines: [
          { ingredientId: KELP_ID, amount: 10 },
          { ingredientId: OFFLINE_ID, amount: 5 },
        ],
      });

      expect(result.quote.lines).toHaveLength(1);
      expect(result.unavailable).toHaveLength(1);
      expect(result.unavailable[0].reason).toBe('暂未开放购买');
    });

    it('完全不存在的补剂会被标记为不存在', async () => {
      const result = await service.quote({
        lines: [
          { ingredientId: KELP_ID, amount: 10 },
          { ingredientId: '00000000-0000-0000-0000-000000000000', amount: 5 },
        ],
      });

      expect(result.unavailable[0].reason).toBe('补剂不存在');
    });

    it('同一补剂多行会被合并，避免重复分装', async () => {
      const result = await service.quote({
        lines: [
          { ingredientId: KELP_ID, amount: 10 },
          { ingredientId: KELP_ID, amount: 12.7 },
        ],
      });

      expect(result.quote.lines).toHaveLength(1);
      expect(result.quote.lines[0].requestedAmount).toBeCloseTo(22.7, 6);
      expect(result.quote.lines[0].packedAmount).toBe(23);
    });

    it('完全没有可买补剂时报价不报错（建单仍然拒绝，见下单用例）', async () => {
      const result = await service.quote({
        lines: [{ ingredientId: OFFLINE_ID, amount: 5 }],
      });
      expect(result.quote.total).toBe(0);
      expect(result.unavailable).toHaveLength(1);
    });

    it('用量不合法时拒绝', async () => {
      await expect(
        service.quote({ lines: [{ ingredientId: KELP_ID, amount: 0 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.quote({ lines: [{ ingredientId: KELP_ID, amount: Number.NaN }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('空清单拒绝', async () => {
      await expect(service.quote({ lines: [] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  /**
   * 自动关单的查询（2026-09-24 补的缺口）
   *
   * 背景：补剂订单原先**完全不在自动关单的覆盖范围内** —— 定时任务只查鲜食订单。
   * 用户提交补剂单不付款、又不再打开，就会永远挂在「待付款」。
   */
  describe('超时未付款订单查询', () => {
    it('按超时分钟过滤，只取待付款的', async () => {
      mockPrismaService.supplementOrder.findMany.mockResolvedValue([]);

      await service.findExpiredUnpaidOrders(30);

      const args = mockPrismaService.supplementOrder.findMany.mock.calls[0][0];
      expect(args.where.status).toBe('PENDING_PAYMENT');
      expect(args.where.createdAt.lt).toBeInstanceOf(Date);
      // 截止时间应该约等于「现在 - 30 分钟」
      const cutoff = args.where.createdAt.lt.getTime();
      expect(Math.abs(cutoff - (Date.now() - 30 * 60 * 1000))).toBeLessThan(5000);
    });

    it('超时配成 0（不自动关单）时不查库，直接返回空', async () => {
      mockPrismaService.supplementOrder.findMany.mockClear();

      expect(await service.findExpiredUnpaidOrders(0)).toEqual([]);
      expect(mockPrismaService.supplementOrder.findMany).not.toHaveBeenCalled();
    });

    it('超时是负数或非法值时不查库', async () => {
      mockPrismaService.supplementOrder.findMany.mockClear();
      expect(await service.findExpiredUnpaidOrders(-5)).toEqual([]);
      expect(await service.findExpiredUnpaidOrders(Number.NaN)).toEqual([]);
      expect(mockPrismaService.supplementOrder.findMany).not.toHaveBeenCalled();
    });
  });

  describe('下单', () => {
    const baseRequest = {
      addressId: 'addr-1',
      lines: [
        { ingredientId: KELP_ID, amount: 22.7 },
        { ingredientId: CHOLINE_ID, amount: 5.48 },
      ],
      recipeId: 'recipe-1',
      recipeName: '萝卜绿豆鸭胸猪里脊',
      dogId: 'dog-1',
      dogName: '拿铁',
      cycleDays: 7,
    };

    it('加量：订单落库记录份数（天数已不再计算）', async () => {
      await service.createOrder('user-1', {
        ...baseRequest,
        portionMultiplier: 3,
      });

      // 7 天量 × 3 份 = 21 天，袋数 = 2 种 × 3 份 = 6
      expect(createdOrders[0].portionMultiplier).toBe(3);
      expect(createdOrders[0].totalDays).toBeNull();
      expect(createdOrders[0].bagCount).toBe(6);
    });

    it('加量：不加量时份数为 1，不再写总天数', async () => {
      await service.createOrder('user-1', baseRequest);

      expect(createdOrders[0].portionMultiplier).toBe(1);
      expect(createdOrders[0].totalDays).toBeNull();
    });

    it('生成 SP 前缀订单号并写入订单行快照', async () => {
      const order = await service.createOrder('user-1', baseRequest);

      expect(mockPrismaService.orderSequence.upsert).toHaveBeenCalled();
      // 订单号里的日期取自"当天"（上海时区），不能写死某一天，
      // 否则这个断言只在写测试的那一天成立、之后每天都失败。
      const todayKey = TimezoneUtil.toShanghaiDateString(new Date()).replace(/-/g, '');
      expect(createdOrders[0].orderNo).toBe(`SP${todayKey}-007`);
      expect(createdOrders[0].status).toBe('PENDING_PAYMENT');
      expect(createdOrders[0].itemsCreate).toHaveLength(2);

      // 海藻粉 23 平勺 × 0.03545 ≈ 0.82 成本 → 售价 1.70
      const kelpItem = createdOrders[0].itemsCreate[0];
      expect(kelpItem.name).toBe('海藻粉');
      expect(kelpItem.brand).toBe('NOW FOODS');
      expect(kelpItem.packedAmount).toBe(23);
      expect(kelpItem.price).toBe(1.7);
      expect(kelpItem.shelfLifeMonths).toBe(6);

      // 胆碱片 6 片 × 0.996 = 5.976 → ×2 → 12.00，效期取固体系数
      const cholineItem = createdOrders[0].itemsCreate[1];
      expect(cholineItem.packedAmount).toBe(6);
      expect(cholineItem.price).toBe(12);
      expect(cholineItem.shelfLifeMonths).toBe(9);

      expect(order.orderNo).toBe(`SP${todayKey}-007`);
      expect(order.receiverName).toBe('张三');
      expect(order.receiverRegion).toBe('广东省 深圳市 南山区');
      expect(order.items).toHaveLength(2);
    });

    it('把下单时的定价配置写进快照', async () => {
      await service.createOrder('user-1', baseRequest);

      const snapshot = createdOrders[0].pricingSnapshot;
      expect(snapshot.markupMultiplier).toBe(2);
      expect(snapshot.serviceFeeMode).toBe('PER_ORDER');
      expect(snapshot.flatShippingFee).toBe(8);
    });

    it('商城关闭时不能下单', async () => {
      mockConfigService.getConfig.mockResolvedValue(config({ enabled: false }));

      await expect(
        service.createOrder('user-1', baseRequest),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createdOrders).toHaveLength(0);
    });

    it('低于最低起送金额时不能下单', async () => {
      mockConfigService.getConfig.mockResolvedValue(
        config({ minOrderAmount: 999 }),
      );

      await expect(
        service.createOrder('user-1', baseRequest),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createdOrders).toHaveLength(0);
    });

    it('期望金额不一致时拒绝建单', async () => {
      await expect(
        service.createOrder('user-1', { ...baseRequest, expectedTotal: 1 }),
      ).rejects.toThrow(/价格已更新/);
    });

    it('同一个 clientRequestId 重复提交只产生一笔订单', async () => {
      const req = { ...baseRequest, clientRequestId: 'req-abc' };
      const first = await service.createOrder('user-1', req);
      const second = await service.createOrder('user-1', req);
      expect(second.id).toBe(first.id);
      expect(createdOrders).toHaveLength(1);
    });

    it('份数上限放到 99：100 套拒绝，5 套可以下单', async () => {
      await expect(
        service.createOrder('user-1', { ...baseRequest, portionMultiplier: 100 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await service.createOrder('user-1', { ...baseRequest, portionMultiplier: 5 });
      expect(createdOrders[0].portionMultiplier).toBe(5);
    });

    it('清单里有不可购买补剂时拒绝下单并说明原因', async () => {
      await expect(
        service.createOrder('user-1', {
          ...baseRequest,
          lines: [...baseRequest.lines, { ingredientId: OFFLINE_ID, amount: 3 }],
        }),
      ).rejects.toThrow(/暂未开放购买/);
      expect(createdOrders).toHaveLength(0);
    });

    it('收货地址不属于当前用户时拒绝', async () => {
      mockPrismaService.address.findUnique.mockResolvedValue({
        id: 'addr-1',
        userId: 'someone-else',
        recipientName: '李四',
        phone: '13900000000',
        region: {},
        detail: '',
      });

      await expect(
        service.createOrder('user-1', baseRequest),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createdOrders).toHaveLength(0);
    });
  });

  describe('查询', () => {
    it('别人的订单查不到', async () => {
      await service.createOrder('user-1', {
        addressId: 'addr-1',
        lines: [{ ingredientId: KELP_ID, amount: 10 }],
      });

      await expect(
        service.getOrder('user-2', 'order-uuid-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('列表分页参数被收敛到合法范围', async () => {
      await service.listOrders('user-1', { page: -5, pageSize: 9999 });

      expect(mockPrismaService.supplementOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 100 }),
      );
    });

    it('★ 订单详情带出这单的全部售后记录（含已结束的）', async () => {
      await service.createOrder('user-1', {
        addressId: 'addr-1',
        lines: [{ ingredientId: KELP_ID, amount: 10 }],
      });
      mockPrismaService.aftersaleCase.findMany.mockResolvedValue([
        {
          id: 'case-2',
          caseNo: 'AS20261030002',
          status: 'PROCESSING',
          requestType: 'RESHIP',
          requestedReason: '袋子破了',
          resolutionType: null,
          reshipOrderNo: null,
          createdAt: new Date('2026-10-30T03:00:00Z'),
          refundAmount: null,
        },
        {
          id: 'case-1',
          caseNo: 'AS20261030001',
          status: 'RESOLVED',
          requestType: 'REFUND',
          requestedReason: '不想要了',
          resolutionType: 'REFUND',
          reshipOrderNo: null,
          createdAt: new Date('2026-10-29T03:00:00Z'),
          refundAmount: 50,
        },
      ]);

      const view = await service.getOrderById('order-uuid-1', {
        role: 'STAFF',
      });

      expect(view.aftersaleCases?.map((item) => item.caseNo)).toEqual([
        'AS20261030002',
        'AS20261030001',
      ]);
      expect(view.aftersaleCases?.[1].requestedReason).toBe('不想要了');
    });

    it('★ 员工端在售后记录里看不到退款金额，管理员能看', async () => {
      await service.createOrder('user-1', {
        addressId: 'addr-1',
        lines: [{ ingredientId: KELP_ID, amount: 10 }],
      });
      mockPrismaService.aftersaleCase.findMany.mockResolvedValue([
        {
          id: 'case-1',
          caseNo: 'AS20261030001',
          status: 'RESOLVED',
          requestType: 'REFUND',
          requestedReason: '不想要了',
          resolutionType: 'REFUND',
          reshipOrderNo: null,
          createdAt: new Date('2026-10-29T03:00:00Z'),
          refundAmount: 50,
        },
      ]);

      const staffView = await service.getOrderById('order-uuid-1', {
        role: 'STAFF',
      });
      const adminView = await service.getOrderById('order-uuid-1', {
        role: 'ADMIN',
      });

      expect(staffView.aftersaleCases?.[0].refundAmount).toBeNull();
      expect(adminView.aftersaleCases?.[0].refundAmount).toBe(50);
    });

    it('★ 没有售后单表时订单详情照常打开（只是没有售后区块）', async () => {
      await service.createOrder('user-1', {
        addressId: 'addr-1',
        lines: [{ ingredientId: KELP_ID, amount: 10 }],
      });
      mockPrismaService.aftersaleCase.findMany.mockRejectedValue(
        new Error('relation "aftersale_case" does not exist'),
      );

      const view = await service.getOrderById('order-uuid-1', {
        role: 'STAFF',
      });

      expect(view.aftersaleCases).toEqual([]);
    });
  });

  describe('Task 4: confirmPayment 4A, unified admin cancel & pack/ship refund locks', () => {
    beforeEach(() => {
      (mockPrismaService.supplementOrder as any).update = jest.fn();
      (mockPrismaService.aftersaleCase as any).count = jest
        .fn()
        .mockResolvedValue(0);
      (mockPrismaService as any).supplementOfflineRefund = {
        findMany: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
        create: jest.fn().mockResolvedValue({ id: 'sor-1' }),
      };
    });

    it('confirmPayment writes OFFLINE_WECHAT (or chosen offline channel) + payerAccount instead of MANUAL', async () => {
      const store: any = {
        id: 'sup-1',
        orderNo: 'SP20261215-001',
        userId: 'user-1',
        status: 'PENDING_PAYMENT',
        amountTotal: 120,
        paymentMethod: null,
        payerAccount: null,
        createdAt: new Date('2026-12-15T00:00:00Z'),
        items: [],
        events: [],
      };
      mockPrismaService.supplementOrder.findUnique.mockImplementation(async () => ({ ...store }));
      mockPrismaService.supplementOrder.update.mockImplementation(async ({ data }: any) => {
        Object.assign(store, data);
        return { ...store };
      });

      await service.confirmPayment('sup-1', {
        paymentMethod: 'OFFLINE_ALIPAY',
        payerAccount: 'PERSONAL_ALIPAY',
      } as any);

      expect(store.paymentMethod).toBe('OFFLINE_ALIPAY');
      expect(store.payerAccount).toBe('PERSONAL_ALIPAY');
      expect(store.paymentMethod).not.toBe('MANUAL');
    });

    it('rejects cancel on PACKING / PACKED / SHIPPED / COMPLETED', async () => {
      for (const status of ['PACKING', 'PACKED', 'SHIPPED', 'COMPLETED']) {
        mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
          id: 'sup-1',
          orderNo: 'SP1',
          userId: 'u1',
          status,
          amountTotal: 100,
          paymentMethod: 'WECHAT_PAY',
          items: [],
          events: [],
        });

        const preview = await service.getAdminCancelPreview('sup-1');
        expect(preview.cancellable).toBe(false);
        expect(preview.lockReason).toBeTruthy();

        await expect(
          service.adminCancelOrder('sup-1', { reason: '测试取消' }, 'admin-1'),
        ).rejects.toThrow();
      }
    });

    it('cancels PAID legacy MANUAL and new OFFLINE_* orders atomically via SupplementOfflineRefund (3A) without touching refundAmount', async () => {
      for (const pm of ['MANUAL', 'OFFLINE_WECHAT']) {
        const tx: any = {
          supplementOrder: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'sup-off-1',
              orderNo: 'SP-OFF-1',
              userId: 'u1',
              status: 'PAID',
              amountTotal: 88.5,
              paymentMethod: pm,
              payerAccount: 'PERSONAL_WECHAT',
              items: [],
            }),
            update: jest.fn().mockResolvedValue({ id: 'sup-off-1', status: 'CANCELLED' }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          supplementOfflineRefund: {
            aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
            create: jest.fn().mockResolvedValue({ id: 'sor-1' }),
          },
          supplementOrderEvent: { create: jest.fn().mockResolvedValue({}) },
        };
        (mockPrismaService as any).supplementOfflineRefund = {
          findMany: jest.fn().mockResolvedValue([]),
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
          create: tx.supplementOfflineRefund.create,
        };
        mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
          id: 'sup-off-1',
          orderNo: 'SP-OFF-1',
          userId: 'u1',
          status: 'PAID',
          amountTotal: 88.5,
          paymentMethod: pm,
          payerAccount: 'PERSONAL_WECHAT',
          refundStatus: null,
          refundAmount: null,
          items: [],
          events: [],
        });
        mockPrismaService.$transaction.mockImplementation(async (fn: any) => fn(tx));
        mockPrismaService.aftersaleCase.count.mockResolvedValue(0);
        mockPrismaService.aftersaleCase.findMany.mockResolvedValue([]);
        const releaseSpy = jest.fn().mockResolvedValue(undefined);
        (service as any).inventoryService = { releaseForOrder: releaseSpy };

        const res = await service.adminCancelOrder(
          'sup-off-1',
          {
            reason: '下错单',
            offlineRefundMethod: 'WECHAT',
            offlineRefundPayerAccount: 'PERSONAL_WECHAT',
          },
          'admin-1',
        );

        expect(res.outcome).toBe('CANCELLED');
        expect(res.refundedAmount).toBe(88.5);
        expect(tx.supplementOfflineRefund.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              orderId: 'sup-off-1',
              amount: 88.5,
              method: 'WECHAT',
              payerAccount: 'PERSONAL_WECHAT',
              createdById: 'admin-1',
            }),
          }),
        );
        expect(tx.supplementOrder.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'sup-off-1', status: 'PAID' },
            data: expect.not.objectContaining({ refundAmount: expect.anything() }),
          }),
        );
        expect(releaseSpy).toHaveBeenCalledWith(tx, 'sup-off-1');
      }
    });

    it('Review #1 & #3: excludes FAILED/ABNORMAL/CLOSED refund cases in hasOpenSupplementRefund, exposes payerAccount + isRefundProcessing, and enforces CAS on concurrent offline cancel', async () => {
      // #1: verify count query excludes terminal failed refund statuses so ABNORMAL/CLOSED unlocks
      mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
        id: 'sup-abn-1',
        orderNo: 'SP-ABN-1',
        userId: 'u1',
        status: 'PAID',
        amountTotal: 100,
        paymentMethod: 'WECHAT_PAY',
        refundStatus: null,
        items: [],
        events: [],
      });
      mockPrismaService.aftersaleCase.count.mockResolvedValue(0);
      mockPrismaService.aftersaleCase.findMany.mockResolvedValue([]);
      (mockPrismaService as any).supplementOfflineRefund = {
        findMany: jest.fn().mockResolvedValue([]),
      };

      const preview = await service.getAdminCancelPreview('sup-abn-1');
      expect(preview.cancellable).toBe(true);
      expect(mockPrismaService.aftersaleCase.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [
              { refundStatus: null },
              { refundStatus: { notIn: ['FAILED', 'ABNORMAL', 'CLOSED'] } },
            ],
          }),
        }),
      );

      // #2: getOrderById exposes payerAccount, isRefundProcessing=true from open PROCESSING case, and case refundStatus
      mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
        id: 'sup-view-1',
        orderNo: 'SP-VIEW-1',
        userId: 'u1',
        status: 'PAID',
        bagCount: 1,
        amountSupplement: 50,
        amountServiceFee: 0,
        amountPackaging: 0,
        amountGoods: 50,
        amountShipping: 0,
        amountTotal: 50,
        shippingDescription: null,
        shippingAddressSnapshot: {},
        recipeId: null,
        recipeName: null,
        dogId: null,
        dogName: null,
        cycleDays: null,
        portionMultiplier: 1,
        totalDays: null,
        remark: null,
        paymentMethod: 'OFFLINE_WECHAT',
        payerAccount: 'PERSONAL_ALIPAY',
        paymentStatus: 'SUCCESS',
        paidAt: new Date('2026-12-15T00:00:00Z'),
        packingDate: null,
        aftersaleType: null,
        aftersaleReason: null,
        refundStatus: null,
        refundAmount: null,
        refundOutNo: null,
        refundId: null,
        refundReason: null,
        refundedAt: null,
        reshipFromOrderNo: null,
        trackingNumber: null,
        carrierCode: null,
        shippedAt: null,
        createdAt: new Date('2026-12-15T00:00:00Z'),
        items: [],
      });
      mockPrismaService.aftersaleCase.findMany
        .mockResolvedValueOnce([
          { orderId: 'sup-view-1', requestType: 'REFUND', refundStatus: 'PROCESSING' },
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'case-1',
            caseNo: 'AS-1',
            status: 'PROCESSING',
            requestType: 'REFUND',
            requestedReason: '取消',
            resolutionType: 'REFUND',
            reshipOrderNo: null,
            createdAt: new Date('2026-12-15T01:00:00Z'),
            refundAmount: 50,
            refundStatus: 'PROCESSING',
          },
        ]);

      const detail = await service.getOrderById('sup-view-1', { role: 'ADMIN' });
      expect(detail.payerAccount).toBe('PERSONAL_ALIPAY');
      expect(detail.isRefundProcessing).toBe(true);
      expect(detail.aftersaleCases?.[0]?.refundStatus).toBe('PROCESSING');

      // #3: CAS race guard rejects concurrent offline cancel when updateMany count !== 1
      const txRace: any = {
        supplementOrder: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          findUnique: jest.fn(),
        },
        supplementOfflineRefund: {
          aggregate: jest.fn(),
          create: jest.fn(),
        },
      };
      mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
        id: 'sup-race-1',
        orderNo: 'SP-RACE-1',
        userId: 'u1',
        status: 'PAID',
        amountTotal: 80,
        paymentMethod: 'OFFLINE_WECHAT',
        payerAccount: 'PERSONAL_WECHAT',
        refundStatus: null,
        items: [],
        events: [],
      });
      mockPrismaService.aftersaleCase.count.mockResolvedValue(0);
      mockPrismaService.aftersaleCase.findMany.mockResolvedValue([]);
      mockPrismaService.$transaction.mockImplementation(async (fn: any) => fn(txRace));

      await expect(
        service.adminCancelOrder(
          'sup-race-1',
          {
            reason: '并发取消',
            offlineRefundMethod: 'WECHAT',
            offlineRefundPayerAccount: 'PERSONAL_WECHAT',
          },
          'admin-1',
        ),
      ).rejects.toThrow('订单状态已变更，当前不可取消');
      expect(txRace.supplementOfflineRefund.create).not.toHaveBeenCalled();
    });

    it('rejects shipOrder and packOrder when refundStatus is PENDING/PROCESSING', async () => {
      mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
        id: 'sup-proc-1',
        orderNo: 'SP-PROC-1',
        userId: 'u1',
        status: 'PAID',
        amountTotal: 100,
        paymentMethod: 'WECHAT_PAY',
        refundStatus: 'PROCESSING',
        items: [{ id: 'item-1', name: '海藻粉' }],
        events: [],
      });
      mockPrismaService.aftersaleCase.count.mockResolvedValue(0);

      await expect(
        service.shipOrder('sup-proc-1', {
          shippingType: 'NORMAL',
          trackingNumber: 'SF123',
        }),
      ).rejects.toThrow(/退款|发货/);

      await expect(
        service.packOrder('sup-proc-1', {
          items: [{ itemId: 'item-1', sourceExpiryDate: '2028-01-01' }],
        }),
      ).rejects.toThrow(/退款|分装/);
    });

    it('cancels PAID 0-yuan RESHIP directly, releases stock, and resets original AftersaleCase to PROCESSING', async () => {
      const tx: any = {
        supplementOrder: {
          findUnique: jest.fn().mockResolvedValue({ id: 'orig-sup-1' }),
          update: jest.fn().mockResolvedValue({ id: 'sup-reship-1', status: 'CANCELLED' }),
        },
        aftersaleCase: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        supplementOrderEvent: { create: jest.fn().mockResolvedValue({}) },
      };
      (mockPrismaService as any).supplementOfflineRefund = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      mockPrismaService.supplementOrder.findUnique.mockResolvedValue({
        id: 'sup-reship-1',
        orderNo: 'SP-RESHIP-1',
        userId: 'u1',
        status: 'PAID',
        amountTotal: 0,
        paymentMethod: 'RESHIP',
        reshipFromOrderNo: 'SP-ORIG-1',
        refundStatus: null,
        createdAt: new Date('2026-12-15T00:00:00Z'),
        items: [],
        events: [],
      });
      mockPrismaService.$transaction.mockImplementation(async (fn: any) => fn(tx));
      mockPrismaService.aftersaleCase.count.mockResolvedValue(0);
      mockPrismaService.aftersaleCase.findMany.mockResolvedValue([]);
      const releaseSpy = jest.fn().mockResolvedValue(undefined);
      (service as any).inventoryService = { releaseForOrder: releaseSpy };

      const res = await service.adminCancelOrder(
        'sup-reship-1',
        { reason: '取消补发' },
        'admin-1',
      );

      expect(res.outcome).toBe('CANCELLED');
      expect(releaseSpy).toHaveBeenCalledWith(tx, 'sup-reship-1');
      expect(tx.aftersaleCase.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PROCESSING', reshipOrderId: null }),
        }),
      );
    });
  });
});
