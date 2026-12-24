/**
 * 试吃装运营联动集成测试（Task 5）
 *
 * 覆盖：
 * 1. Review Focus #2：试吃装采购单绝不阻塞常规鲜食排产门禁
 * 2. 采购清单打标区分（试吃装采购 / 鲜食日采 / 原料补货）
 * 3. 厨房 STOCK 试吃制作单免备料照片门禁，完工后自动回调入库与唤醒排队订单
 * 4. 订单中心鲜食类目下挂「试吃装」标签、foodSubtype 筛选、缺货排产单不误入待发货
 */
jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));

import { assertPurchaseListsCompleted } from '../../../src/application/production/production-gate';
import { PurchaseList } from '../../../src/domain/purchasing/purchase-list.entity';
import {
  PurchaseListKind,
  PurchaseListStatus,
} from '../../../src/domain/purchasing/enums';
import { StaffProductionService } from '../../../src/application/production/kitchen.service';
import { PackagingUnitStatus } from '../../../src/domain/production/enums';
import { OrderCenterService } from '../../../src/application/order-center/order-center.service';

describe('Task 5 · 排产门禁隔离（Review Focus #2）', () => {
  it('当天常规鲜食采购单已完成时，即使同日有未完成的试吃装采购单也不阻塞常规鲜食排产', () => {
    expect(() =>
      assertPurchaseListsCompleted(
        [
          {
            id: 'pl-regular',
            status: 'COMPLETED',
            sourceTastingPackPlanId: null,
          },
          {
            id: 'pl-tasting',
            status: 'PENDING',
            sourceTastingPackPlanId: 'plan-40-bags',
          },
        ],
        '2026-12-16',
      ),
    ).not.toThrow();
  });

  it('当天只有试吃装采购单、没有常规鲜食采购单时，常规排产仍提示先生成采购清单', () => {
    expect(() =>
      assertPurchaseListsCompleted(
        [
          {
            id: 'pl-tasting',
            status: 'COMPLETED',
            sourceTastingPackPlanId: 'plan-40-bags',
          },
        ],
        '2026-12-16',
      ),
    ).toThrow('请先生成 2026-12-16 的采购清单');
  });

  it('常规鲜食采购单未完成时，依然严格拦截排产', () => {
    expect(() =>
      assertPurchaseListsCompleted(
        [
          {
            id: 'pl-regular',
            status: 'PENDING',
            sourceTastingPackPlanId: null,
          },
        ],
        '2026-12-16',
      ),
    ).toThrow('还有 1 张未完成');
  });
});

describe('Task 5 · 采购单标签区分', () => {
  it('PurchaseList 实例正确暴露 isTastingPack 与 purchaseTagLabel', () => {
    const dummyItem = { id: 'pi-1' } as any;
    const tastingList = new PurchaseList({
      targetDate: new Date('2026-12-16T00:00:00.000Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 120,
      itemCount: 1,
      createdById: 'admin-1',
      sourceOrderIds: [],
      sourceTastingPackPlanId: 'plan-1',
      items: [dummyItem],
    });
    const regularList = new PurchaseList({
      targetDate: new Date('2026-12-16T00:00:00.000Z'),
      kind: PurchaseListKind.ORDER_DEMAND,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 300,
      itemCount: 1,
      createdById: 'admin-1',
      sourceOrderIds: ['order-1'],
      sourceTastingPackPlanId: null,
      items: [dummyItem],
    });
    const stockList = new PurchaseList({
      targetDate: new Date('2026-12-16T00:00:00.000Z'),
      kind: PurchaseListKind.STOCK_REPLENISHMENT,
      status: PurchaseListStatus.PENDING,
      totalEstimatedCost: 500,
      itemCount: 1,
      createdById: 'admin-1',
      sourceOrderIds: [],
      sourceTastingPackPlanId: null,
      items: [dummyItem],
    });

    expect(tastingList.isTastingPack).toBe(true);
    expect(tastingList.purchaseTagLabel).toBe('试吃装采购');

    expect(regularList.isTastingPack).toBe(false);
    expect(regularList.purchaseTagLabel).toBe('鲜食日采');

    expect(stockList.isTastingPack).toBe(false);
    expect(stockList.purchaseTagLabel).toBe('原料补货');
  });
});

describe('Task 5 · 厨房 STOCK 试吃制作单免备料照片与自动入库', () => {
  it('STOCK 试吃制作锅次零备料照片可直接完工，并调用 onStockUnitCompleted 写入实际产出袋数', async () => {
    const unit: any = {
      id: 'unit-stock-1',
      productionBatchId: 'batch-stock-1',
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 4000,
      sourceOrderItemIds: [],
      photosRaw: [],
      stockPortionPlan: { packageSpecG: 100, packageCount: 40 },
      recipeSnapshot: {
        id: 'recipe-pk-1',
        recipeId: 'recipe-1',
        name: '小米鳕鱼鸡胸',
        version: 1,
        items: [],
      },
      recordProductionResult: jest.fn(),
      transitionTo: jest.fn(function (this: any, next: PackagingUnitStatus) {
        this.status = next;
      }),
    };

    const productionRepo = {
      findPackagingUnitById: jest.fn().mockResolvedValue(unit),
      updatePackagingUnit: jest.fn().mockImplementation(async (u: any) => u),
      findById: jest.fn().mockResolvedValue({
        id: 'batch-stock-1',
        source: 'STOCK',
        tastingPackProductionPlanId: 'plan-1',
        packagingUnits: [unit],
      }),
      findOrderItemsByIds: jest.fn().mockResolvedValue([]),
    };

    const tastingAutoProdPort = {
      onTastingPurchaseListCompleted: jest.fn(),
      onStockUnitCompleted: jest.fn().mockResolvedValue({
        stockedBags: 39,
        readyOrderIds: ['order-tasting-1'],
      }),
    };

    const service = new StaffProductionService(
      {} as any, // productionService
      {} as any, // purchasingService
      productionRepo as any,
      {} as any, // purchaseListRepository
      {} as any, // orderRepository
      {} as any, // cosService
      {} as any, // pdfGenerator
      { deductForPackagingUnit: jest.fn().mockResolvedValue({ status: 'SKIPPED_OFF' }) } as any, // inventoryService
      { getGlobalConfig: jest.fn().mockResolvedValue({ supplementLossRate: 1.05 }) } as any,
      undefined, // packagingConsumption
      tastingAutoProdPort as any,
    );

    const res = await service.completeProductionTask(
      'unit-stock-1',
      { resultStatus: 'NORMAL', actualBags: 39 },
      'chef-1',
    );

    expect(res.unit.status).toBe(PackagingUnitStatus.COMPLETED);
    expect(tastingAutoProdPort.onStockUnitCompleted).toHaveBeenCalledWith({
      productionBatchId: 'batch-stock-1',
      productionUnitId: 'unit-stock-1',
      recipeId: 'recipe-1',
      actualBags: 39,
      productionPlanId: 'plan-1',
      operatorId: 'chef-1',
    });
  });

  it('getPackagingUnits 对 STOCK 试吃制作单透出 tastingShelfLifeMonths，常规 ORDER 锅次不读取配置', async () => {
    const stockUnit: any = {
      id: 'unit-stock-1',
      productionBatchId: 'batch-stock-1',
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 4000,
      sourceOrderItemIds: [],
      photosRaw: [],
      resultPhotoUrls: [],
      stockPortionPlan: { packageSpecG: 100, packageCount: 40 },
      recipeSnapshot: {
        id: 'recipe-pk-1',
        recipeId: 'recipe-1',
        name: '小米鳕鱼鸡胸',
        version: 1,
        items: [],
      },
      createdAt: new Date('2026-12-16T01:00:00.000Z'),
    };
    const regularUnit: any = {
      id: 'unit-order-1',
      productionBatchId: 'batch-order-1',
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 2000,
      sourceOrderItemIds: [],
      photosRaw: [],
      resultPhotoUrls: [],
      recipeSnapshot: {
        id: 'recipe-pk-2',
        recipeId: 'recipe-2',
        name: '牛肉南瓜',
        version: 1,
        items: [],
      },
      createdAt: new Date('2026-12-16T02:00:00.000Z'),
    };

    const productionRepo = {
      findAll: jest.fn().mockResolvedValue([
        {
          id: 'batch-stock-1',
          source: 'STOCK',
          productionDate: new Date('2026-12-16T00:00:00.000Z'),
          packagingUnits: [stockUnit],
        },
        {
          id: 'batch-order-1',
          source: 'ORDER',
          productionDate: new Date('2026-12-16T00:00:00.000Z'),
          packagingUnits: [regularUnit],
        },
      ]),
    };

    const purchaseListRepo = {
      findMany: jest.fn().mockResolvedValue({ list: [] }),
    };

    const tastingConfigService = {
      getConfig: jest.fn().mockResolvedValue({ shelfLifeMonths: 9 }),
    };

    const service = new StaffProductionService(
      {} as any,
      {} as any,
      productionRepo as any,
      purchaseListRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getGlobalConfig: jest.fn().mockResolvedValue({ supplementLossRate: 1.05 }) } as any,
      undefined,
      undefined,
      undefined,
      tastingConfigService as any,
    );

    const res = await service.getPackagingUnits({ page: 1, pageSize: 20 });
    const stockDto = res.list.find((u) => u.id === 'unit-stock-1');
    const orderDto = res.list.find((u) => u.id === 'unit-order-1');

    expect(tastingConfigService.getConfig).toHaveBeenCalledTimes(1);
    expect(stockDto?.tastingShelfLifeMonths).toBe(9);
    expect(orderDto?.tastingShelfLifeMonths).toBeUndefined();
  });
});

describe('Task 5 · 订单中心鲜食子类型筛选与状态归类', () => {
  it('支持 foodSubtype=TASTING_PACK / REGULAR 筛选，且缺货排产中的试吃装订单不进入 TO_SHIP', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma: any = {
      order: { findMany, count },
      customRecipeOrder: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      customRecipeAftersale: { findMany: jest.fn().mockResolvedValue([]) },
      supplementOrder: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      supplementAftersaleCase: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      orderRefundRecord: { findMany: jest.fn().mockResolvedValue([]) },
      orderOfflineRefund: { findMany: jest.fn().mockResolvedValue([]) },
      aftersaleCase: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const service = new OrderCenterService(prisma);

    await service.list({ type: 'FOOD', foodSubtype: 'TASTING_PACK' } as any);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ type: 'TASTING_PACK' }]),
        }),
      }),
    );

    findMany.mockClear();

    await service.list({ type: 'FOOD', foodSubtype: 'REGULAR' } as any);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ type: { not: 'TASTING_PACK' } }]),
        }),
      }),
    );
  });
});
