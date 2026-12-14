/**
 * 试吃装缺货自动 40 袋排产与并发防爆仓测试
 */
import { TastingPackAutoProductionService } from '../../../src/application/tasting-pack/tasting-pack-auto-production.service';

function buildAutoProductionFixture() {
  const plans: any[] = [];
  const allocations: any[] = [];
  const orders = new Map<string, any>();
  let seq = 1;

  const prisma: any = {
    _plans: plans,
    _allocations: allocations,
    _orders: orders,
    $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(prisma)),
    $queryRaw: jest.fn().mockResolvedValue([]),
    order: {
      findUnique: jest.fn(async ({ where }: any) => orders.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }: any) => {
        const o = orders.get(where.id);
        if (!o) throw new Error(`Order not found: ${where.id}`);
        Object.assign(o, data);
        return o;
      }),
    },
    tastingOrderBagAllocation: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        return allocations.filter((a) => {
          if (where?.orderId && a.orderId !== where.orderId) return false;
          if (where?.pendingProductionBags?.gt !== undefined) {
            if (!(a.pendingProductionBags > where.pendingProductionBags.gt)) return false;
          }
          if (where?.linkedProductionPlanId !== undefined) {
            if (a.linkedProductionPlanId !== where.linkedProductionPlanId) return false;
          }
          return true;
        });
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const a = allocations.find((item) => item.id === where.id);
        if (!a) throw new Error(`Allocation not found: ${where.id}`);
        Object.assign(a, data);
        return a;
      }),
    },
    tastingPackProductionPlan: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        return plans
          .filter((p) => {
            if (where?.recipeId && p.recipeId !== where.recipeId) return false;
            if (where?.purchaseListId && p.purchaseListId !== where.purchaseListId) return false;
            if (where?.status?.in && !where.status.in.includes(p.status)) return false;
            return true;
          })
          .map((p) => ({
            ...p,
            orderAllocations: allocations
              .filter((a) => a.linkedProductionPlanId === p.id)
              .map((a) => ({
                ...a,
                order: orders.get(a.orderId) ?? { status: 'PURCHASING' },
              })),
          }));
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        if (where?.planNo) return plans.find((p) => p.planNo === where.planNo) ?? null;
        return plans.find((p) => p.id === where.id) ?? null;
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: `plan-${seq++}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        plans.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const target = plans.find((p) => p.id === where.id);
        if (!target) throw new Error(`Plan not found: ${where.id}`);
        Object.assign(target, data);
        return target;
      }),
    },
  };

  const configService = {
    getConfig: jest.fn().mockResolvedValue({
      enabled: true,
      targetMargin: 0.25,
      priceRoundingMode: 'CEIL_TO_1',
      dailyCutoffTime: '18:00',
      autoProduceBags: 40,
      shelfLifeMonths: 6,
      updatedAt: null,
    }),
  };

  const pricingService = {
    buildStockRequirement: jest.fn(async ({ specs, sets }: any) => ({
      sets,
      totalNetFoodWeightG: sets * 100,
      totalPacks: sets,
      ingredientDetails: [
        {
          ingredientId: `ing-${specs[0].recipeId}`,
          name: `主肉-${specs[0].recipeId}`,
          amount: sets * 100,
          cost: sets * 2,
        },
      ],
      perRecipe: [
        {
          recipeId: specs[0].recipeId,
          recipeName: `食谱-${specs[0].recipeId}`,
          netWeightG: sets * 100,
          packageCount: sets,
          packageSpecG: 100,
        },
      ],
    })),
    loadPackContext: jest.fn(async ({ specs }: any) =>
      specs.map((spec: any) => ({
        spec,
        recipe: {
          id: spec.recipeId,
          recipeId: spec.recipeId,
          name: `食谱-${spec.recipeId}`,
          version: 1,
          productionLossRate: 1.1,
          items: [],
        },
        ingredientMap: new Map(),
        prepMethodMap: new Map(),
        netWeightG: spec.packageCount * spec.packageSpecG,
      })),
    ),
  };

  const purchaseListsByDate = new Map<string, { id: string; plans: string[] }>();
  const purchasingService = {
    mergeOrCreateTastingPurchaseList: jest.fn(async (params: any) => {
      const existing = purchaseListsByDate.get(params.targetDate);
      if (existing) {
        existing.plans.push(params.planId);
        return { id: existing.id, merged: true };
      }
      const id = `pl-${params.targetDate}`;
      purchaseListsByDate.set(params.targetDate, { id, plans: [params.planId] });
      return { id, merged: false };
    }),
    generatePurchaseListFromTastingPackPlan: jest.fn(),
  };

  const productionService = {
    createStockProductionBatch: jest.fn(async (params: any) => ({
      id: `batch-${seq++}`,
      source: 'STOCK',
      productionDate: params.productionDate,
      packagingUnits: params.dishes.map((d: any, idx: number) => ({
        id: `unit-${idx + 1}`,
        stockPortionPlan: {
          packageSpecG: d.packageSpecG,
          packageCount: d.packageCount,
        },
      })),
    })),
  };

  const bagStockService = {
    stockInFromProduction: jest.fn().mockResolvedValue({
      stockedBags: 40,
      allocatedToOrders: 1,
      addedToAvailable: 39,
      readyOrderIds: ['order-1'],
    }),
  };

  const service = new TastingPackAutoProductionService(
    prisma,
    configService as any,
    pricingService as any,
    bagStockService as any,
    productionService as any,
    purchasingService as any,
  );

  return {
    service,
    prisma,
    purchasingService,
    productionService,
    bagStockService,
  };
}

describe('TastingPackAutoProductionService · 并发防爆仓与完采自动建锅', () => {
  it('Review Focus #1：两笔缺货订单 O1、O2 先后付款，仅创建 1 张 40 袋试吃制作单并共享挂靠（不爆仓）', async () => {
    const { service, prisma } = buildAutoProductionFixture();
    prisma._orders.set('O1', {
      id: 'O1',
      status: 'PAID',
      type: 'TASTING_PACK',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });
    prisma._orders.set('O2', {
      id: 'O2',
      status: 'PAID',
      type: 'TASTING_PACK',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });
    prisma._allocations.push(
      {
        id: 'alloc-1',
        orderId: 'O1',
        recipeId: 'R1',
        requiredBags: 1,
        reservedFromStockBags: 0,
        pendingProductionBags: 1,
        linkedProductionPlanId: null,
      },
      {
        id: 'alloc-2',
        orderId: 'O2',
        recipeId: 'R1',
        requiredBags: 1,
        reservedFromStockBags: 0,
        pendingProductionBags: 1,
        linkedProductionPlanId: null,
      },
    );

    const res1 = await service.onTastingOrderPaid('O1');
    const res2 = await service.onTastingOrderPaid('O2');

    expect(res1.mode).toBe('AUTO_PRODUCE');
    expect(res2.mode).toBe('AUTO_PRODUCE');
    expect(prisma._plans).toHaveLength(1);
    expect(prisma._plans[0].plannedBags).toBe(40);
    expect(prisma._allocations[0].linkedProductionPlanId).toBe(prisma._plans[0].id);
    expect(prisma._allocations[1].linkedProductionPlanId).toBe(prisma._plans[0].id);
    expect(prisma._orders.get('O1').status).toBe('PURCHASING');
    expect(prisma._orders.get('O2').status).toBe('PURCHASING');
  });

  it('当累计缺口超过 40 袋（第 41 袋）时，才自动新开第二张 40 袋制作单', async () => {
    const { service, prisma } = buildAutoProductionFixture();
    prisma._orders.set('O1', {
      id: 'O1',
      status: 'PAID',
      type: 'TASTING_PACK',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });
    prisma._orders.set('O2', {
      id: 'O2',
      status: 'PAID',
      type: 'TASTING_PACK',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });
    prisma._allocations.push(
      {
        id: 'alloc-1',
        orderId: 'O1',
        recipeId: 'R1',
        requiredBags: 40,
        reservedFromStockBags: 0,
        pendingProductionBags: 40,
        linkedProductionPlanId: null,
      },
      {
        id: 'alloc-2',
        orderId: 'O2',
        recipeId: 'R1',
        requiredBags: 1,
        reservedFromStockBags: 0,
        pendingProductionBags: 1,
        linkedProductionPlanId: null,
      },
    );

    await service.onTastingOrderPaid('O1');
    await service.onTastingOrderPaid('O2');

    expect(prisma._plans).toHaveLength(2);
    expect(prisma._allocations[0].linkedProductionPlanId).not.toBe(
      prisma._allocations[1].linkedProductionPlanId,
    );
  });

  it('同日两道缺货食谱 R1、R2 自动合并为一张 PENDING 试吃装采购清单，完采后自动生成 100g×40袋 STOCK 制作批次', async () => {
    const { service, prisma, purchasingService, productionService } =
      buildAutoProductionFixture();

    prisma._orders.set('O1', {
      id: 'O1',
      status: 'PAID',
      type: 'TASTING_PACK',
      targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
    });
    prisma._allocations.push(
      {
        id: 'alloc-1',
        orderId: 'O1',
        recipeId: 'R1',
        requiredBags: 1,
        reservedFromStockBags: 0,
        pendingProductionBags: 1,
        linkedProductionPlanId: null,
      },
      {
        id: 'alloc-2',
        orderId: 'O1',
        recipeId: 'R2',
        requiredBags: 1,
        reservedFromStockBags: 0,
        pendingProductionBags: 1,
        linkedProductionPlanId: null,
      },
    );

    await service.onTastingOrderPaid('O1');

    expect(prisma._plans).toHaveLength(2);
    expect(purchasingService.mergeOrCreateTastingPurchaseList).toHaveBeenCalledTimes(2);
    // 两个计划共享同一张试吃装采购清单 ID
    expect(prisma._plans[0].purchaseListId).toBe('pl-2026-12-16');
    expect(prisma._plans[1].purchaseListId).toBe('pl-2026-12-16');

    // 采购员点完成采购 → 自动为这批试吃计划创建 STOCK 制作锅次（100g × 40袋）
    const scheduled = await service.onTastingPurchaseListCompleted(
      'pl-2026-12-16',
      'staff-1',
    );
    expect(scheduled.batchId).toBeTruthy();
    expect(productionService.createStockProductionBatch).toHaveBeenCalledTimes(2);
    expect(productionService.createStockProductionBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        dishes: [
          expect.objectContaining({
            packageSpecG: 100,
            packageCount: 40,
            netWeightG: 4000,
          }),
        ],
      }),
    );
    expect(prisma._plans[0].status).toBe('SCHEDULED');
    expect(prisma._plans[1].status).toBe('SCHEDULED');
  });
});
