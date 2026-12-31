/**
 * 单道食谱 100g 试吃袋库存与智能发货引擎测试
 */
import { BadRequestException } from '@nestjs/common';
import { TastingRecipeBagStockService } from '../../../src/application/tasting-pack/tasting-recipe-bag-stock.service';

interface StockRow {
  id: string;
  recipeId: string;
  availableBags: number;
  reservedBags: number;
  updatedAt: Date;
}

interface AllocationRow {
  id: string;
  orderId: string;
  recipeId: string;
  requiredBags: number;
  reservedFromStockBags: number;
  pendingProductionBags: number;
  linkedProductionPlanId: string | null;
  fulfilledAt: Date | null;
  createdAt: Date;
}

function buildInMemoryPrisma(initialStocks: Record<string, { availableBags: number; reservedBags?: number }> = {}) {
  const stocks = new Map<string, StockRow>();
  for (const [recipeId, val] of Object.entries(initialStocks)) {
    stocks.set(recipeId, {
      id: `stock-${recipeId}`,
      recipeId,
      availableBags: val.availableBags,
      reservedBags: val.reservedBags ?? 0,
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    });
  }
  const ledgers: any[] = [];
  const allocations: AllocationRow[] = [];
  const productionPlans: any[] = [];
  let seq = 1;

  const prisma: any = {
    _stocks: stocks,
    _ledgers: ledgers,
    _allocations: allocations,
    _productionPlans: productionPlans,
    $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(prisma)),
    $queryRaw: jest.fn().mockResolvedValue([]),
    tastingRecipeBagStock: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        const all = Array.from(stocks.values());
        if (where?.recipeId?.in) {
          return all.filter((s) => where.recipeId.in.includes(s.recipeId));
        }
        return all;
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        return stocks.get(where.recipeId) ?? null;
      }),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const existing = stocks.get(where.recipeId);
        if (!existing) {
          const row: StockRow = {
            id: `stock-${seq++}`,
            recipeId: create.recipeId,
            availableBags: create.availableBags ?? 0,
            reservedBags: create.reservedBags ?? 0,
            updatedAt: new Date(),
          };
          stocks.set(row.recipeId, row);
          return row;
        }
        const applyDelta = (cur: number, spec: any) => {
          if (typeof spec === 'number') return spec;
          if (spec && typeof spec.increment === 'number') return cur + spec.increment;
          if (spec && typeof spec.decrement === 'number') return cur - spec.decrement;
          return cur;
        };
        if (update.availableBags !== undefined) {
          existing.availableBags = applyDelta(existing.availableBags, update.availableBags);
        }
        if (update.reservedBags !== undefined) {
          existing.reservedBags = applyDelta(existing.reservedBags, update.reservedBags);
        }
        existing.updatedAt = new Date();
        return existing;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = stocks.get(where.recipeId);
        if (!existing) throw new Error(`Stock not found: ${where.recipeId}`);
        const applyDelta = (cur: number, spec: any) => {
          if (typeof spec === 'number') return spec;
          if (spec && typeof spec.increment === 'number') return cur + spec.increment;
          if (spec && typeof spec.decrement === 'number') return cur - spec.decrement;
          return cur;
        };
        if (data.availableBags !== undefined) {
          existing.availableBags = applyDelta(existing.availableBags, data.availableBags);
        }
        if (data.reservedBags !== undefined) {
          existing.reservedBags = applyDelta(existing.reservedBags, data.reservedBags);
        }
        existing.updatedAt = new Date();
        return existing;
      }),
    },
    tastingRecipeBagLedger: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `ledger-${seq++}`, createdAt: new Date(), ...data };
        ledgers.push(row);
        return row;
      }),
      findMany: jest.fn(async () => [...ledgers]),
    },
    tastingOrderBagAllocation: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        return allocations.filter((a) => {
          if (where?.orderId && a.orderId !== where.orderId) return false;
          if (where?.recipeId && a.recipeId !== where.recipeId) return false;
          if (where?.pendingProductionBags?.gt !== undefined) {
            if (!(a.pendingProductionBags > where.pendingProductionBags.gt)) return false;
          }
          if (where?.order?.status?.in) {
            // mock treats all waiting allocations as eligible
          }
          return true;
        });
      }),
      create: jest.fn(async ({ data }: any) => {
        const row: AllocationRow = {
          id: `alloc-${seq++}`,
          orderId: data.orderId,
          recipeId: data.recipeId,
          requiredBags: data.requiredBags,
          reservedFromStockBags: data.reservedFromStockBags ?? 0,
          pendingProductionBags: data.pendingProductionBags ?? 0,
          linkedProductionPlanId: data.linkedProductionPlanId ?? null,
          fulfilledAt: data.fulfilledAt ?? null,
          createdAt: new Date(Date.now() + seq),
        };
        allocations.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const target = allocations.find((a) => a.id === where.id);
        if (!target) throw new Error(`Allocation not found: ${where.id}`);
        Object.assign(target, data);
        return target;
      }),
    },
    tastingPackProductionPlan: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        return productionPlans.filter((p) => {
          if (where?.recipeId?.in && !where.recipeId.in.includes(p.recipeId)) {
            return false;
          }
          if (where?.status?.in && !where.status.in.includes(p.status)) {
            return false;
          }
          return true;
        });
      }),
    },
    recipe: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  return prisma;
}

function buildConfigService(overrides: Record<string, any> = {}) {
  return {
    getConfig: jest.fn().mockResolvedValue({
      enabled: true,
      targetMargin: 0.25,
      priceRoundingMode: 'CEIL_TO_1',
      dailyCutoffTime: '18:00',
      autoProduceBags: 40,
      shelfLifeMonths: 6,
      updatedAt: null,
      ...overrides,
    }),
  };
}

describe('TastingRecipeBagStockService · 智能发货日期判定', () => {
  it('全现货且上海时间 17:59（早于 18:00）→ 今日发货', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 5 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    const result = await service.computeSmartShippingEstimate({
      recipeIds: ['A', 'B'],
      sets: 1,
      now: new Date('2026-12-15T17:59:00+08:00'),
    });

    expect(result).toEqual({
      estimatedShippingDate: '2026-12-15',
      isShipsToday: true,
      hasStockShortfall: false,
      targetProductionDate: null,
    });
  });

  it('全现货且上海时间 18:00（等于截单时刻）→ 次日发货', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 5 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    const result = await service.computeSmartShippingEstimate({
      recipeIds: ['A', 'B'],
      sets: 1,
      now: new Date('2026-12-15T18:00:00+08:00'),
    });

    expect(result).toEqual({
      estimatedShippingDate: '2026-12-16',
      isShipsToday: false,
      hasStockShortfall: false,
      targetProductionDate: null,
    });
  });

  it('Review Focus #3：买 2 套时 A 有 10 袋、B 只有 1 袋 → 整单走鲜食排期（14:00 → 明日做、后天发）并锁定 A=2、B=1、缺口 B=1', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 1 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    const estimate = await service.computeSmartShippingEstimate({
      recipeIds: ['A', 'B'],
      sets: 2,
      now: new Date('2026-12-15T14:00:00+08:00'),
    });

    expect(estimate.hasStockShortfall).toBe(true);
    expect(estimate.isShipsToday).toBe(false);
    expect(estimate.targetProductionDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-16',
    );
    expect(estimate.estimatedShippingDate).toBe('2026-12-17');

    const reserve = await service.reserveAndRecordShortfall({
      orderId: 'order-1',
      recipeIds: ['A', 'B'],
      sets: 2,
    });

    expect(reserve.hasShortfall).toBe(true);
    // 默认每道食谱 2 袋：买 2 套各需 4 袋 → A 锁 4 袋（余 6），B 锁 1 袋、缺口 3 袋
    expect(reserve.shortfalls).toEqual([{ recipeId: 'B', shortfallBags: 3 }]);
    expect(prisma._stocks.get('A')).toMatchObject({
      availableBags: 6,
      reservedBags: 4,
    });
    expect(prisma._stocks.get('B')).toMatchObject({
      availableBags: 0,
      reservedBags: 1,
    });
    expect(prisma._allocations).toEqual([
      expect.objectContaining({
        orderId: 'order-1',
        recipeId: 'A',
        requiredBags: 4,
        reservedFromStockBags: 4,
        pendingProductionBags: 0,
      }),
      expect.objectContaining({
        orderId: 'order-1',
        recipeId: 'B',
        requiredBags: 4,
        reservedFromStockBags: 1,
        pendingProductionBags: 3,
      }),
    ]);
  });

  it('缺货且上海时间 05:30（00:00–05:59）→ 今日制作、次日发货', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 0 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    const estimate = await service.computeSmartShippingEstimate({
      recipeIds: ['A'],
      sets: 1,
      now: new Date('2026-12-15T05:30:00+08:00'),
    });

    expect(estimate.hasStockShortfall).toBe(true);
    expect(estimate.targetProductionDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-15',
    );
    expect(estimate.estimatedShippingDate).toBe('2026-12-16');
  });

  it('缺货食谱已有在途制作单且计划制作日晚于当前鲜食排期 → 取更晚制作日 + 1 天', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 0 },
    });
    prisma._productionPlans.push({
      id: 'plan-1',
      recipeId: 'A',
      status: 'PURCHASING',
      plannedDate: new Date('2026-12-18T00:00:00.000Z'),
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    const estimate = await service.computeSmartShippingEstimate({
      recipeIds: ['A'],
      sets: 1,
      now: new Date('2026-12-15T10:00:00+08:00'),
    });

    expect(estimate.targetProductionDate?.toISOString().slice(0, 10)).toBe(
      '2026-12-18',
    );
    expect(estimate.estimatedShippingDate).toBe('2026-12-19');
  });
});

describe('TastingRecipeBagStockService · 释放、完工自动入库唤醒与发货核销', () => {
  it('releaseForOrder 仅退回已锁定的现货袋数，且幂等不重复退回', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 1 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    await service.reserveAndRecordShortfall({
      orderId: 'order-1',
      recipeIds: ['A', 'B'],
      sets: 2,
    });

    const first = await service.releaseForOrder({ orderId: 'order-1' });
    const second = await service.releaseForOrder({ orderId: 'order-1' });

    expect(first.releasedBags).toBe(5); // A=4 + B=1
    expect(second.releasedBags).toBe(0);
    expect(prisma._stocks.get('A')).toMatchObject({
      availableBags: 10,
      reservedBags: 0,
    });
    expect(prisma._stocks.get('B')).toMatchObject({
      availableBags: 1,
      reservedBags: 0,
    });
  });

  it('stockInFromProduction(B, 40) 补齐排队单缺口 1 袋、余 39 袋进可用库存，并返回 readyOrderIds', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 1 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    await service.reserveAndRecordShortfall({
      orderId: 'order-1',
      recipeIds: ['A', 'B'],
      sets: 2,
    });

    const res = await service.stockInFromProduction({
      recipeId: 'B',
      bags: 40,
      productionUnitId: 'unit-1',
    });

    expect(res.stockedBags).toBe(40);
    expect(res.readyOrderIds).toEqual(['order-1']);
    expect(prisma._stocks.get('B')).toMatchObject({
      availableBags: 37,
      reservedBags: 4, // 原锁 1 + 补齐 3
    });
    const allocB = prisma._allocations.find(
      (a: any) => a.orderId === 'order-1' && a.recipeId === 'B',
    );
    expect(allocB.pendingProductionBags).toBe(0);
    expect(allocB.reservedFromStockBags).toBe(4);
    expect(allocB.fulfilledAt).toBeInstanceOf(Date);
  });

  it('consumeOnShipment 在仍有 pendingProductionBags > 0 时拒绝发货，齐套后正常核销 reservedBags', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 10 },
      B: { availableBags: 1 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    await service.reserveAndRecordShortfall({
      orderId: 'order-1',
      recipeIds: ['A', 'B'],
      sets: 2,
    });

    await expect(
      service.consumeOnShipment({ orderId: 'order-1' }),
    ).rejects.toThrow(BadRequestException);

    await service.stockInFromProduction({ recipeId: 'B', bags: 40 });
    const shipped = await service.consumeOnShipment({ orderId: 'order-1' });
    expect(shipped.shippedBags).toBe(8);
    expect(prisma._stocks.get('A').reservedBags).toBe(0);
    expect(prisma._stocks.get('B').reservedBags).toBe(0);
  });

  it('adjustStock 拒绝将可用库存调为负数', async () => {
    const prisma = buildInMemoryPrisma({ A: { availableBags: 5 } });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    await expect(
      service.adjustStock({ recipeId: 'A', delta: -6, note: '盘亏' }),
    ).rejects.toThrow(BadRequestException);

    const adjusted = await service.adjustStock({
      recipeId: 'A',
      delta: 10,
      note: '盘盈',
    });
    expect(adjusted.availableBags).toBe(15);
  });

  it('★ 试吃袋入库记录 availableDelta，且智能发货日只扣减未冻满的现货增量（不误扣直补排队单）', async () => {
    const prisma = buildInMemoryPrisma({
      A: { availableBags: 2 },
    });
    const service = new TastingRecipeBagStockService(
      prisma,
      buildConfigService() as any,
    );

    // 新入库 10 袋（全部进入可用现货池，createdAt 在早 06:00 窗口内）
    const now = new Date('2026-12-20T10:00:00+08:00');
    await service.stockInFromProduction({ recipeId: 'A', bags: 10 });
    const prodLedger = prisma._ledgers.find((l: any) => l.reason === 'PRODUCTION_IN');
    expect(prodLedger.availableDelta).toBe(10);
    prodLedger.createdAt = new Date('2026-12-20T09:00:00+08:00');

    // total available = 12，unfrozen = 10，真正已冻满 = 2（默认每套 2 袋：1 套可今日发，2 套需 4 袋要等次日）
    const fit = await service.computeSmartShippingEstimate({
      recipeIds: ['A'],
      sets: 1,
      now,
    });
    expect(fit.isShipsToday).toBe(true);

    const needUnfrozen = await service.computeSmartShippingEstimate({
      recipeIds: ['A'],
      sets: 2,
      now,
    });
    expect(needUnfrozen.isShipsToday).toBe(false);
    expect(needUnfrozen.estimatedShippingDate).toBe('2026-12-21');
  });
});
