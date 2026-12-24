import { BadRequestException } from '@nestjs/common';
import { SupplementOrderAdjustmentService } from '../../../src/application/supplement-shop/supplement-order-adjustment.service';
import { SupplementNotificationService } from '../../../src/application/supplement-shop/supplement-notification.service';
import { SupplementDosageService } from '../../../src/application/supplement-shop/supplement-dosage.service';
import { buildSupplementPriceDiffRefundLines } from '../../../src/application/finance/finance-income.service';

describe('SupplementOrderAdjustmentService（补剂手动替换 + 实时算价 + 只退不补）', () => {
  const pricingSnapshot = {
    pricingVersion: 2,
    markupMultiplier: 2.5,
    serviceFeeMode: 'PER_ORDER',
    serviceFeeAmount: 9.9,
    freeServiceThreshold: 99,
    packagingFeePerBag: 0,
    priceRoundingMode: 'NONE',
    roundUpUsage: true,
    freeShippingThreshold: 129,
    powderShelfLifeMonths: 6,
    solidShelfLifeMonths: 6,
    oilShelfLifeMonths: 3,
  };

  function createService(orderOverrides: Record<string, any> = {}) {
    const updatedItems: any[] = [];
    let updatedOrder: any = null;
    const events: any[] = [];

    const order = {
      id: 'ord-1',
      orderNo: 'SO202612190001',
      status: 'PAID',
      bagCount: 3,
      portionMultiplier: 3,
      amountSupplement: 100,
      amountServiceFee: 0, // 原订单已满 99 免服务费
      amountPackaging: 0,
      amountGoods: 100,
      amountShipping: 8,
      amountTotal: 108,
      supplementCost: 40,
      pricingSnapshot,
      diySheetId: null,
      paymentMethod: 'WECHAT_PAY',
      refundStatus: null,
      adjustmentNote: null,
      adjustedAt: null,
      items: [
        {
          id: 'item-1',
          ingredientId: 'ing-old',
          sourceIngredientId: 'ing-old',
          dosageSnapshot: {
            totalWeightG: 2000,
            lines: [
              {
                targets: [
                  {
                    fieldPath: 'vitamins.vitaminD',
                    unit: 'IU',
                    targetValuePerKg: 500,
                  },
                ],
              },
            ],
          },
          name: '维生素D3（旧款）',
          brand: 'NOW FOODS',
          productModel: '1000IU/粒',
          physicalForm: 'CAPSULE',
          unit: '粒',
          requestedAmount: 1,
          packedAmount: 1,
          unitCost: 13.333333,
          cost: 40,
          price: 100,
          bags: 3,
          shelfLifeMonths: 6,
          storageCondition: '避光、密封、阴凉干燥处保存',
          originalItemSnapshot: null,
          adjustedAt: null,
          packedAt: new Date('2026-12-19T00:00:00Z'),
          packedExpiryDate: new Date('2027-06-19T00:00:00Z'),
        },
      ],
      ...orderOverrides,
    };

    const cheaperIng = {
      id: 'ing-cheap',
      name: '维生素D3（平价款）',
      brand: 'SWANSON',
      productModel: '400IU/粒',
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      purchaseUnit: '瓶',
      purchaseToBaseRatio: 100,
      currentPricePerPurchaseUnit: 100, // 1元/粒
      physicalForm: 'CAPSULE',
      isOilBased: true,
      storageCondition: '冷藏保存',
      properties: { active_nutrients: { 'vitamins.vitaminD': { value: 400, unit: 'IU' } } },
      nutritionProfile: null,
    };

    const pricierIng = {
      id: 'ing-pricey',
      name: '维生素D3（高端款）',
      brand: 'SOLGAR',
      productModel: '1000IU/粒',
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      purchaseUnit: '瓶',
      purchaseToBaseRatio: 100,
      currentPricePerPurchaseUnit: 2000, // 20元/粒 -> 3袋成本60 -> 售价150
      physicalForm: 'CAPSULE',
      isOilBased: false,
      storageCondition: '阴凉干燥',
      properties: { active_nutrients: { 'vitamins.vitaminD': { value: 1000, unit: 'IU' } } },
      nutritionProfile: null,
    };

    const prisma: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue(order),
        update: jest.fn().mockImplementation(async ({ data }) => {
          updatedOrder = data;
          return { ...order, ...data };
        }),
      },
      supplementOrderItem: {
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          updatedItems.push({ where, data });
          return data;
        }),
      },
      supplementOrderEvent: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          events.push(data);
          return data;
        }),
      },
      aftersaleCase: {
        count: jest.fn().mockResolvedValue(0),
      },
      ingredient: {
        findMany: jest.fn().mockImplementation(async ({ where }) => {
          const ids: string[] = where?.id?.in ?? [];
          return [cheaperIng, pricierIng].filter((i) => ids.includes(i.id));
        }),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(prisma)),
    };

    const configService: any = {
      getConfig: jest.fn().mockResolvedValue(pricingSnapshot),
    };
    const supplementOrderService: any = {
      getOrderById: jest.fn().mockImplementation(async () => ({
        id: order.id,
        updatedOrder,
      })),
    };

    const service = new SupplementOrderAdjustmentService(
      prisma,
      new SupplementDosageService(),
      configService,
      supplementOrderService,
    );

    return {
      service,
      prisma,
      getUpdatedItems: () => updatedItems,
      getUpdatedOrder: () => updatedOrder,
      getEvents: () => events,
    };
  }

  it('换成更便宜的补剂：按营养目标自动算量、不倒扣已免服务费，并标记 PENDING_SHIP 待发货退差', async () => {
    const { service, getUpdatedItems, getUpdatedOrder } = createService();

    // 2000g × 500 IU/kg = 1000 IU；每粒 400 IU → 2.5 粒向上取整 = 3 粒
    // 3 粒 × 1 元/粒 × 3 袋 = 9 元成本 → 9 × 2.5 = 22.5 元售价
    // 原免服务费 0 元受保护不倒扣，运费仍 8 元 → 新总价 30.5 元；原实付 108 → 应退差价 77.5 元
    const preview = await service.previewAdjustment('ord-1', {
      items: [{ orderItemId: 'item-1', ingredientId: 'ing-cheap' }],
    });

    expect(preview.items[0].after.packedAmount).toBe(3);
    expect(preview.items[0].after.price).toBe(22.5);
    expect(preview.newAmountServiceFee).toBe(0); // 不倒扣已免服务费
    expect(preview.adjustedAmountTotal).toBe(30.5);
    expect(preview.priceDiffRefundAmount).toBe(77.5);
    expect(preview.priceDiffSubsidyAmount).toBe(0);

    await service.applyAdjustment(
      'ord-1',
      {
        items: [{ orderItemId: 'item-1', ingredientId: 'ing-cheap' }],
        adjustmentNote: '换为吸收更好的小剂量款',
      },
      'admin-1',
    );

    const itemUpdate = getUpdatedItems()[0].data;
    expect(itemUpdate.packedAmount).toBe(3);
    expect(itemUpdate.shelfLifeMonths).toBe(3); // 油性保质期 3 个月
    expect(itemUpdate.packedAt).toBeNull(); // 重置以重算新标签效期
    expect(itemUpdate.originalItemSnapshot.name).toBe('维生素D3（旧款）');

    const orderUpdate = getUpdatedOrder();
    expect(orderUpdate.amountTotal).toBeUndefined(); // 已付款订单不改原实付金额
    expect(orderUpdate.priceDiffRefundAmount).toBe(77.5);
    expect(orderUpdate.priceDiffRefundStatus).toBe('PENDING_SHIP');
    expect(orderUpdate.adjustmentNote).toBe('换为吸收更好的小剂量款');
  });

  it('换成更贵的补剂：只退不补，不向顾客补收差价，记录商家补贴差价', async () => {
    const { service, getUpdatedOrder } = createService();

    // 1000 IU / 1000 IU = 1 粒；1 × 20 × 3 = 60 成本 → 售价 150（满 129 包邮 → 运费 0）
    // 新总价 150 > 原实付 108 → 退差 0，商家补贴 42
    const preview = await service.previewAdjustment('ord-1', {
      items: [{ orderItemId: 'item-1', ingredientId: 'ing-pricey' }],
    });

    expect(preview.adjustedAmountTotal).toBe(150);
    expect(preview.priceDiffRefundAmount).toBe(0);
    expect(preview.priceDiffSubsidyAmount).toBe(42);

    await service.applyAdjustment(
      'ord-1',
      { items: [{ orderItemId: 'item-1', ingredientId: 'ing-pricey' }] },
      'admin-1',
    );
    const orderUpdate = getUpdatedOrder();
    expect(orderUpdate.priceDiffRefundAmount).toBeNull();
    expect(orderUpdate.priceDiffRefundStatus).toBeNull();
    expect(orderUpdate.priceDiffSubsidyAmount).toBe(42);
  });

  it('已发货订单禁止再替换补剂', async () => {
    const { service } = createService({ status: 'SHIPPED' });
    await expect(
      service.previewAdjustment('ord-1', {
        items: [{ orderItemId: 'item-1', ingredientId: 'ing-cheap' }],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('线下调品退差登记：发货前拒绝，且并发 CAS 占位防止双击重复记账', async () => {
    const { service: preShipSvc } = createService({
      status: 'PAID',
      paymentMethod: 'OFFLINE_WECHAT',
      priceDiffRefundAmount: 20,
      priceDiffRefundStatus: 'PENDING_SHIP',
    });
    await expect(
      preShipSvc.registerOfflinePriceDiffRefund('ord-1', { method: 'WECHAT' }, 'admin-1'),
    ).rejects.toThrow('请等待订单发货后再登记线下调品退差');

    const { service: postShipSvc, prisma } = createService({
      status: 'SHIPPED',
      paymentMethod: 'OFFLINE_WECHAT',
      priceDiffRefundAmount: 20,
      priceDiffRefundStatus: 'OFFLINE_PENDING',
    });
    const offlineCreate = jest.fn().mockResolvedValue({ id: 'off-1' });
    prisma.supplementOfflineRefund = { create: offlineCreate };
    prisma.supplementOrder.updateMany = jest
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await postShipSvc.registerOfflinePriceDiffRefund('ord-1', { method: 'WECHAT' }, 'admin-1');
    await postShipSvc.registerOfflinePriceDiffRefund('ord-1', { method: 'WECHAT' }, 'admin-1');
    expect(offlineCreate).toHaveBeenCalledTimes(1);
  });

  it('旧订单快照把 EPA 与 DHA 拆开记录时：换用高 EPA 藻油自动合并为 EPA+DHA 总量换算（8 粒而非 15 粒），且保留真实实需量', async () => {
    const algalOilIng = {
      id: 'ing-algal-db',
      name: '藻油',
      brand: "Doctor's Best",
      productModel: '60 粒/瓶（Vegan Omega-3 EPA+DHA）',
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      purchaseUnit: '瓶',
      purchaseToBaseRatio: 60,
      currentPricePerPurchaseUnit: 299.82,
      physicalForm: 'CAPSULE',
      isOilBased: true,
      storageCondition: '阴凉干燥处保存',
      properties: {},
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING', servingUnitLabel: '粒' },
        macros: { energyKcal: 10, crudeFat: 1 },
        fattyAcids: { epa: 400, dha: 200 },
      },
    };

    const { service, prisma, getUpdatedItems } = createService({
      items: [
        {
          id: 'item-omega3',
          ingredientId: 'ing-fish-old',
          sourceIngredientId: 'ing-algal-drop',
          dosageSnapshot: {
            totalWeightG: 2408,
            lines: [
              {
                targets: [
                  {
                    fieldPath: 'fattyAcids.epa',
                    label: 'EPA',
                    unit: 'mg',
                    targetValuePerKg: 597.58,
                  },
                  {
                    fieldPath: 'fattyAcids.dha',
                    label: 'DHA',
                    unit: 'mg',
                    targetValuePerKg: 1205.65,
                  },
                ],
              },
            ],
          },
          name: '鱼油',
          brand: 'NOW FOODS',
          productModel: '180mgEPA+120mgDHA/粒',
          physicalForm: 'CAPSULE',
          unit: '粒',
          requestedAmount: 24.19,
          packedAmount: 25,
          unitCost: 0.7,
          cost: 52.5,
          price: 131.5,
          bags: 3,
          shelfLifeMonths: 6,
          storageCondition: '阴凉干燥处保存',
          originalItemSnapshot: null,
          adjustedAt: null,
          packedAt: new Date('2026-12-19T00:00:00Z'),
          packedExpiryDate: new Date('2027-06-19T00:00:00Z'),
        },
      ],
    });
    prisma.ingredient.findMany.mockResolvedValue([algalOilIng]);

    const preview = await service.previewAdjustment('ord-1', {
      items: [{ orderItemId: 'item-omega3', ingredientId: 'ing-algal-db' }],
    });

    // 2.408 × (597.58 + 1205.65) = 4342.18 mg；每粒 600 mg → 实需 7.237 粒 → 打包 8 粒
    expect(preview.items[0].after.packedAmount).toBe(8);
    expect(preview.items[0].after.requestedAmount).toBeCloseTo(7.237, 3);

    await service.applyAdjustment(
      'ord-1',
      { items: [{ orderItemId: 'item-omega3', ingredientId: 'ing-algal-db' }] },
      'admin-1',
    );
    const updated = getUpdatedItems()[0].data;
    expect(updated.packedAmount).toBe(8);
    expect(updated.requestedAmount).toBeCloseTo(7.237, 3);

    // 兼容旧客户端或工作台回传与建议打包量一致的 packedAmount: 8 → 仍保留真实实需量 7.237
    const echoedPreview = await service.previewAdjustment('ord-1', {
      items: [
        {
          orderItemId: 'item-omega3',
          ingredientId: 'ing-algal-db',
          packedAmount: 8,
        },
      ],
    });
    expect(echoedPreview.items[0].after.packedAmount).toBe(8);
    expect(echoedPreview.items[0].after.requestedAmount).toBeCloseTo(7.237, 3);

    // 管理员确实手改成了不同的数量（如 10 粒）→ 尊重手填值
    const manualPreview = await service.previewAdjustment('ord-1', {
      items: [
        {
          orderItemId: 'item-omega3',
          ingredientId: 'ing-algal-db',
          packedAmount: 10,
        },
      ],
    });
    expect(manualPreview.items[0].after.packedAmount).toBe(10);
    expect(manualPreview.items[0].after.requestedAmount).toBe(10);
  });
});

describe('SupplementNotificationService（发货统一站内信终稿校验）', () => {
  function runShipNotify(orderData: Record<string, any>) {
    let createdMsg: any = null;
    const prisma: any = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-1',
          orderNo: 'SO202612190001',
          userId: 'user-1',
          packingDate: null,
          trackingNumber: 'SF1234567890',
          carrierCode: 'SF',
          shippedAt: new Date(),
          paymentMethod: 'WECHAT_PAY',
          adjustedAt: null,
          adjustmentNote: null,
          priceDiffRefundAmount: null,
          priceDiffSubsidyAmount: null,
          priceDiffRefundStatus: null,
          items: [],
          ...orderData,
        }),
      },
      customerMessage: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          createdMsg = data;
          return data;
        }),
      },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const svc = new SupplementNotificationService(prisma);
    return svc.notify('ord-1', 'SHIPPED').then(() => createdMsg);
  }

  it('正常发货：中文快递名，不出现「查看物流」', async () => {
    const msg = await runShipNotify({});
    expect(msg.title).toBe('补剂订单已发货');
    expect(msg.body).toContain('顺丰速运');
    expect(msg.body).toContain('SF1234567890');
    expect(msg.body).not.toContain('查看物流');
  });

  it('经 Seven 爸爸审核调整并产生退差：包含缘由、说明、立刻原路退回且不含「1~3个工作日」', async () => {
    const msg = await runShipNotify({
      adjustedAt: new Date(),
      adjustmentNote: '原规格偏大，为您换为更适合小型犬的胶囊',
      priceDiffRefundAmount: 15.5,
      priceDiffRefundStatus: 'SUCCESS',
      items: [
        {
          name: '鱼油小粒装',
          brand: 'NOW',
          productModel: '小粒',
          packedAmount: 10,
          unit: '粒',
          adjustedAt: new Date(),
          originalItemSnapshot: {
            name: '鱼油大粒装',
            packedAmount: 25,
            unit: '粒',
          },
        },
      ],
    });
    expect(msg.title).toBe('补剂订单已发货，差价已退回');
    expect(msg.body).toContain('您的补剂订单经Seven爸爸审核，做出以下调整：');
    expect(msg.body).toContain('鱼油大粒装（每袋25粒） → 鱼油小粒装（每袋10粒）');
    expect(msg.body).toContain('调整说明：原规格偏大，为您换为更适合小型犬的胶囊');
    expect(msg.body).toContain('差价 ¥15.50 已自动原路退回您的微信支付账户');
    expect(msg.body).not.toContain('工作日');
    expect(msg.body).not.toContain('查看物流');
  });

  it('微信自动退差失败时（FAILED）：站内信如实告知「将尽快原路退回」，绝不虚报已退回', async () => {
    const msg = await runShipNotify({
      adjustedAt: new Date(),
      priceDiffRefundAmount: 15.5,
      priceDiffRefundStatus: 'FAILED',
      items: [
        {
          name: '鱼油小粒装',
          brand: 'NOW',
          productModel: '小粒',
          packedAmount: 10,
          unit: '粒',
          adjustedAt: new Date(),
          originalItemSnapshot: {
            name: '鱼油大粒装',
            packedAmount: 25,
            unit: '粒',
          },
        },
      ],
    });
    expect(msg.title).toBe('补剂订单已发货');
    expect(msg.body).toContain('将尽快原路退回您的微信支付账户');
    expect(msg.body).not.toContain('已自动原路退回');
  });

  it('经 Seven 爸爸审核调整但换更贵产品：写明差价由赛文的食堂承担，无需补款', async () => {
    const msg = await runShipNotify({
      adjustedAt: new Date(),
      priceDiffSubsidyAmount: 12,
      items: [
        {
          name: '高端鱼油',
          brand: 'SOLGAR',
          productModel: '1000mg',
          packedAmount: 12,
          unit: '粒',
          adjustedAt: new Date(),
          originalItemSnapshot: {
            name: '普通鱼油',
            packedAmount: 25,
            unit: '粒',
          },
        },
      ],
    });
    expect(msg.title).toBe('补剂订单已发货');
    expect(msg.body).toContain('您的补剂订单经Seven爸爸审核，做出以下调整：');
    expect(msg.body).toContain('本次调整产生的差价由赛文的食堂承担，您无需补款');
  });
});

describe('finance-income · 补剂调品自动退差入账', () => {
  it('线上调品退差单独生成退费流水，不与整单退款冲突且按线上冲回手续费', () => {
    const lines = buildSupplementPriceDiffRefundLines([
      {
        id: 'ord-1',
        orderNo: 'SO202612190001',
        priceDiffRefundAmount: 18.5 as any,
        priceDiffRefundedAt: new Date('2026-12-19T12:00:00Z'),
        paidAt: new Date('2026-12-19T10:00:00Z'),
        paymentMethod: 'WECHAT_PAY',
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      amount: -18.5,
      isRefund: true,
      isOnline: true,
      rowId: 'refund:supplement-pricediff:ord-1',
    });
  });
});
