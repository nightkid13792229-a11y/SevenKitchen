/**
 * 单道食谱 100g 试吃袋库存与智能发货日期引擎
 *
 * 核心设计：
 * 1. 全系统试吃装固定 100g/袋、每套每道食谱 2 袋；多款试吃装共享同一道食谱的 100g 试吃袋库存。
 * 2. 智能发货日期：
 *    - 全部食谱现货充足：上海时间早于截单时间（默认 18:00）当天发货，否则次日发货；
 *    - 任一食谱不足：整单不拆分，复用鲜食排期（00:00–05:59 当日制作、次日发货；06:00–23:59 次日制作、后天发货），
 *      若缺货食谱已有更晚制作日的在途制作单则顺延至该制作日 + 1 天。
 * 3. 厨房 100g×40 袋完工时自动入库、按时间先后补齐排队订单缺口，并返回全部齐套的订单 ID 供推进为「待发货」。
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { getCurrentFreezeWindowStart } from '../../domain/shipping/shipping-readiness';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import {
  TASTING_PACK_BAGS_PER_RECIPE,
  TastingPackConfigService,
} from './tasting-pack-config.service';
import type {
  TastingPackShippingEstimate,
  TastingPackShippingEstimatorPort,
} from './tasting-pack.service';

export type SmartShippingEstimate = TastingPackShippingEstimate;

export interface RecipeBagStockView {
  recipeId: string;
  recipeName: string;
  coverImageUrl: string | null;
  availableBags: number;
  reservedBags: number;
  pendingOrderBags: number;
  inTransitBags: number;
  inTransitPlans: Array<{
    id: string;
    planNo: string;
    status: string;
    plannedBags: number;
    plannedDate: string;
  }>;
  updatedAt: string | null;
}

const OPEN_PLAN_STATUSES = ['PLANNED', 'PURCHASING', 'SCHEDULED'] as const;

@Injectable()
export class TastingRecipeBagStockService
  implements TastingPackShippingEstimatorPort
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TastingPackConfigService,
  ) {}

  async computeSmartShippingEstimate(params: {
    recipeIds: string[];
    sets: number;
    bagsPerRecipe?: number;
    now?: Date;
  }): Promise<SmartShippingEstimate> {
    const uniqueIds = Array.from(new Set(params.recipeIds.filter(Boolean)));
    const sets = Math.max(1, Math.floor(Number(params.sets) || 1));
    const bagsPerRecipe = Math.max(
      1,
      Math.floor(
        Number(params.bagsPerRecipe ?? TASTING_PACK_BAGS_PER_RECIPE) ||
          TASTING_PACK_BAGS_PER_RECIPE,
      ),
    );
    const requiredBags = sets * bagsPerRecipe;
    const now = params.now ?? new Date();

    const [config, stockRows] = await Promise.all([
      this.configService.getConfig(),
      uniqueIds.length > 0
        ? this.prisma.tastingRecipeBagStock.findMany({
            where: { recipeId: { in: uniqueIds } },
          })
        : Promise.resolve([]),
    ]);

    const availableByRecipe = new Map<string, number>();
    for (const row of stockRows) {
      availableByRecipe.set(row.recipeId, row.availableBags);
    }

    const shortfallRecipeIds = uniqueIds.filter(
      (recipeId) => (availableByRecipe.get(recipeId) ?? 0) < requiredBags,
    );

    if (shortfallRecipeIds.length === 0) {
      const today = TimezoneUtil.toShanghaiDateOnly(now);
      const unfrozenMap = await this.getUnfrozenAvailableBagsMap(uniqueIds, now);
      const hasUnfrozenSpotOnly = uniqueIds.some((recipeId) => {
        const available = availableByRecipe.get(recipeId) ?? 0;
        const unfrozen = unfrozenMap.get(recipeId) ?? 0;
        return Math.max(0, available - unfrozen) < requiredBags;
      });
      const isShipsToday =
        !hasUnfrozenSpotOnly &&
        TimezoneUtil.isBeforeCutoff(now, config.dailyCutoffTime);
      const shipDate = isShipsToday ? today : TimezoneUtil.addDays(today, 1);
      return {
        estimatedShippingDate: shipDate.toISOString().slice(0, 10),
        isShipsToday,
        hasStockShortfall: false,
        targetProductionDate: null,
      };
    }

    let prodDate = TimezoneUtil.calculateProductionDate(now);

    const openPlans = await this.prisma.tastingPackProductionPlan.findMany({
      where: {
        recipeId: { in: shortfallRecipeIds },
        status: { in: [...OPEN_PLAN_STATUSES] as any },
      },
    });
    for (const plan of openPlans) {
      if (plan.plannedDate) {
        const planDateOnly = TimezoneUtil.toShanghaiDateOnly(
          new Date(plan.plannedDate),
        );
        if (planDateOnly.getTime() > prodDate.getTime()) {
          prodDate = planDateOnly;
        }
      }
    }

    const shipDate = TimezoneUtil.addDays(prodDate, 1);
    return {
      estimatedShippingDate: shipDate.toISOString().slice(0, 10),
      isShipsToday: false,
      hasStockShortfall: true,
      targetProductionDate: prodDate,
    };
  }

  /**
   * 下单时原子锁定现货并记录缺口（并发安全：按 recipeId 排序加行锁，绝不把 availableBags 扣成负数）。
   */
  async reserveAndRecordShortfall(params: {
    orderId: string;
    recipeIds: string[];
    sets: number;
    bagsPerRecipe?: number;
    reason?: 'ORDER_RESERVE' | 'RESHIP_RESERVE';
    operatorId?: string | null;
  }): Promise<{
    hasShortfall: boolean;
    shortfalls: Array<{ recipeId: string; shortfallBags: number }>;
  }> {
    const uniqueIds = Array.from(new Set(params.recipeIds.filter(Boolean))).sort();
    const sets = Math.max(1, Math.floor(Number(params.sets) || 1));
    const bagsPerRecipe = Math.max(
      1,
      Math.floor(
        Number(params.bagsPerRecipe ?? TASTING_PACK_BAGS_PER_RECIPE) ||
          TASTING_PACK_BAGS_PER_RECIPE,
      ),
    );
    const requiredBags = sets * bagsPerRecipe;
    const reason = params.reason ?? 'ORDER_RESERVE';

    return this.prisma.$transaction(async (tx) => {
      if (uniqueIds.length > 0 && typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM "tasting_recipe_bag_stock"
          WHERE "recipe_id" = ANY(${uniqueIds})
          ORDER BY "recipe_id" ASC
          FOR UPDATE
        `;
      }

      const shortfalls: Array<{ recipeId: string; shortfallBags: number }> = [];
      const now = new Date();

      for (const recipeId of uniqueIds) {
        let stock = await tx.tastingRecipeBagStock.findUnique({
          where: { recipeId },
        });
        if (!stock) {
          stock = await tx.tastingRecipeBagStock.upsert({
            where: { recipeId },
            create: { recipeId, availableBags: 0, reservedBags: 0 },
            update: {},
          });
        }

        const locked = Math.min(Math.max(0, stock.availableBags), requiredBags);
        const shortfall = requiredBags - locked;

        if (locked > 0) {
          await tx.tastingRecipeBagStock.update({
            where: { recipeId },
            data: {
              availableBags: { decrement: locked },
              reservedBags: { increment: locked },
            },
          });

          await tx.tastingRecipeBagLedger.create({
            data: {
              recipeId,
              delta: -locked,
              reason: reason as any,
              orderId: params.orderId,
              operatorId: params.operatorId ?? null,
              note: `试吃装订单锁定 ${locked} 袋`,
            },
          });
        }

        await tx.tastingOrderBagAllocation.create({
          data: {
            orderId: params.orderId,
            recipeId,
            requiredBags,
            reservedFromStockBags: locked,
            pendingProductionBags: shortfall,
            linkedProductionPlanId: null,
            fulfilledAt: shortfall === 0 ? now : null,
          },
        });

        if (shortfall > 0) {
          shortfalls.push({ recipeId, shortfallBags: shortfall });
        }
      }

      return {
        hasShortfall: shortfalls.length > 0,
        shortfalls,
      };
    });
  }

  /**
   * 订单取消或超时未支付时释放已锁定的现货袋数（幂等）。
   */
  async releaseForOrder(params: {
    orderId: string;
    note?: string;
    operatorId?: string | null;
  }): Promise<{ releasedBags: number }> {
    return this.prisma.$transaction(async (tx) => {
      const allocations = await tx.tastingOrderBagAllocation.findMany({
        where: { orderId: params.orderId },
      });

      let releasedBags = 0;
      const windowStartMs = getCurrentFreezeWindowStart(new Date()).getTime();
      for (const alloc of allocations) {
        const toRelease = Math.max(0, alloc.reservedFromStockBags);
        if (toRelease > 0) {
          // 精确计算该订单该食谱中「由厨房完工直接补单（未写 ORDER_RESERVE/RESHIP_RESERVE）」的袋数，
          // 避免把现货锁袋或付款补吃现货误判为未冻满而重复计入 availableDelta。
          let spotReservedBags = 0;
          if (typeof tx.tastingRecipeBagLedger?.findMany === 'function') {
            const reserveRows = await tx.tastingRecipeBagLedger.findMany({
              where: {
                orderId: params.orderId,
                recipeId: alloc.recipeId,
                reason: { in: ['ORDER_RESERVE', 'RESHIP_RESERVE'] as any },
              },
              select: {
                delta: true,
                reason: true,
                orderId: true,
                recipeId: true,
              },
            });
            for (const row of (reserveRows as any[]) || []) {
              if (
                row?.reason &&
                row.reason !== 'ORDER_RESERVE' &&
                row.reason !== 'RESHIP_RESERVE'
              ) {
                continue;
              }
              if (row?.orderId && row.orderId !== params.orderId) continue;
              if (row?.recipeId && row.recipeId !== alloc.recipeId) continue;
              spotReservedBags += Math.max(0, Math.abs(Number(row?.delta ?? 0)));
            }
          }
          const directFromProductionBags = Math.max(
            0,
            toRelease - spotReservedBags,
          );
          const fulfilledAtMs = alloc.fulfilledAt
            ? new Date(alloc.fulfilledAt as Date).getTime()
            : NaN;
          const updatedAtMs = alloc.updatedAt
            ? new Date(alloc.updatedAt as Date).getTime()
            : NaN;
          const effectiveFulfillMs = Number.isFinite(fulfilledAtMs)
            ? fulfilledAtMs
            : updatedAtMs;
          const unfrozenReleaseBags =
            directFromProductionBags > 0 &&
            Number.isFinite(effectiveFulfillMs) &&
            effectiveFulfillMs >= windowStartMs
              ? directFromProductionBags
              : 0;
          await tx.tastingRecipeBagStock.update({
            where: { recipeId: alloc.recipeId },
            data: {
              availableBags: { increment: toRelease },
              reservedBags: { decrement: toRelease },
            },
          });

          await tx.tastingRecipeBagLedger.create({
            data: {
              recipeId: alloc.recipeId,
              delta: toRelease,
              availableDelta: unfrozenReleaseBags,
              reason: 'ORDER_RELEASE' as any,
              orderId: params.orderId,
              operatorId: params.operatorId ?? null,
              note: params.note ?? `订单取消释放 ${toRelease} 袋`,
            },
          });
          releasedBags += toRelease;
        }

        if (
          alloc.reservedFromStockBags > 0 ||
          alloc.pendingProductionBags > 0 ||
          alloc.linkedProductionPlanId !== null
        ) {
          await tx.tastingOrderBagAllocation.update({
            where: { id: alloc.id },
            data: {
              reservedFromStockBags: 0,
              pendingProductionBags: 0,
              linkedProductionPlanId: null,
            },
          });
        }
      }

      return { releasedBags };
    });
  }

  /**
   * 统计本轮早 06:00 急冻窗口内新进入可用现货池、尚未冻满 1 天的 100g 试吃袋数量。
   * 优先使用精确列 `availableDelta`；老数据为 null 时按已冻满处理（不误扣）。
   */
  async getUnfrozenAvailableBagsMap(
    recipeIds: string[],
    now: Date = new Date(),
  ): Promise<Map<string, number>> {
    const uniqueIds = Array.from(new Set(recipeIds.filter(Boolean)));
    const result = new Map<string, number>();
    if (uniqueIds.length === 0) return result;
    const findMany: any = this.prisma.tastingRecipeBagLedger?.findMany;
    if (typeof findMany !== 'function') return result;

    const windowStart = getCurrentFreezeWindowStart(now);
    const rows = await findMany.call(this.prisma.tastingRecipeBagLedger, {
      where: {
        recipeId: { in: uniqueIds },
        reason: { in: ['PRODUCTION_IN', 'ORDER_RELEASE'] as any },
        createdAt: { gte: windowStart },
      },
      select: {
        recipeId: true,
        delta: true,
        availableDelta: true,
        createdAt: true,
        reason: true,
      },
    });
    for (const row of rows as any[]) {
      if (
        row?.reason &&
        row.reason !== 'PRODUCTION_IN' &&
        row.reason !== 'ORDER_RELEASE'
      ) {
        continue;
      }
      if (row?.createdAt && new Date(row.createdAt).getTime() < windowStart.getTime()) {
        continue;
      }
      const unfrozenBags =
        typeof row?.availableDelta === 'number'
          ? Math.max(0, row.availableDelta)
          : 0;
      if (unfrozenBags > 0) {
        result.set(row.recipeId, (result.get(row.recipeId) ?? 0) + unfrozenBags);
      }
    }
    return result;
  }

  /**
   * 订单发货时核销 reservedBags（独立事务入口）；若尚有未完工缺口则拦截发货。
   */
  async consumeOnShipment(params: {
    orderId: string;
    operatorId?: string | null;
  }): Promise<{ shippedBags: number }> {
    return this.prisma.$transaction((tx) =>
      this.consumeOnShipmentTx(tx, params),
    );
  }

  /**
   * 事务内核销 reservedBags：供一票发货与单笔发货共用，保证与包材扣减、订单状态更新同成同败。
   */
  async consumeOnShipmentTx(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      operatorId?: string | null;
    },
  ): Promise<{ shippedBags: number }> {
    const allocations = await tx.tastingOrderBagAllocation.findMany({
      where: { orderId: params.orderId },
    });

    const unfulfilled = allocations.filter(
      (alloc) => alloc.pendingProductionBags > 0,
    );
    if (unfulfilled.length > 0) {
      throw new BadRequestException(
        '该试吃装订单仍有缺口食谱正在制作中，完工入库后方可发货',
      );
    }

    let shippedBags = 0;
    for (const alloc of allocations) {
      const count = Math.max(0, alloc.reservedFromStockBags);
      if (count === 0) continue;

      await tx.tastingRecipeBagStock.update({
        where: { recipeId: alloc.recipeId },
        data: {
          reservedBags: { decrement: count },
        },
      });

      await tx.tastingRecipeBagLedger.create({
        data: {
          recipeId: alloc.recipeId,
          delta: -count,
          reason: 'ORDER_SHIP' as any,
          orderId: params.orderId,
          operatorId: params.operatorId ?? null,
          note: `试吃装订单发货核销 ${count} 袋`,
        },
      });

      await tx.tastingOrderBagAllocation.update({
        where: { id: alloc.id },
        data: {
          reservedFromStockBags: 0,
        },
      });

      shippedBags += count;
    }

    return { shippedBags };
  }

  /**
   * 厨房 100g×40 袋完工自动入库：
   * 按下单时间先后补齐等待该食谱的试吃装订单缺口，余量进入可用库存，
   * 并返回所有缺口均已归零（可以推进至 FREEZING 待发货）的订单 ID 列表。
   */
  async stockInFromProduction(params: {
    recipeId: string;
    bags: number;
    productionPlanId?: string | null;
    productionUnitId?: string | null;
    operatorId?: string | null;
  }): Promise<{
    stockedBags: number;
    allocatedToOrders: number;
    addedToAvailable: number;
    readyOrderIds: string[];
    alreadyStocked?: boolean;
  }> {
    const bags = Math.floor(Number(params.bags));
    if (!Number.isInteger(bags) || bags <= 0) {
      throw new BadRequestException('入库袋数必须是大于 0 的整数');
    }

    return this.prisma.$transaction(async (tx) => {
      // 先 upsert 确保行存在再加 FOR UPDATE 排他锁，消除首次新食谱并发入库竞态
      await tx.tastingRecipeBagStock.upsert({
        where: { recipeId: params.recipeId },
        create: { recipeId: params.recipeId, availableBags: 0, reservedBags: 0 },
        update: {},
      });

      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM "tasting_recipe_bag_stock"
          WHERE "recipe_id" = ${params.recipeId}
          FOR UPDATE
        `;
      }

      // 幂等保护：同一生产锅次（productionUnitId）若已有 PRODUCTION_IN 流水，不再重复入库或重复累加 stockedSets
      if (
        params.productionUnitId &&
        typeof tx.tastingRecipeBagLedger?.findFirst === 'function'
      ) {
        const existingLedger = await tx.tastingRecipeBagLedger.findFirst({
          where: {
            productionUnitId: params.productionUnitId,
            reason: 'PRODUCTION_IN' as any,
          },
          select: { delta: true, availableDelta: true },
        });
        if (existingLedger) {
          const prevBags = Math.max(0, Number(existingLedger.delta ?? 0));
          const prevAvail =
            typeof existingLedger.availableDelta === 'number'
              ? Math.max(0, existingLedger.availableDelta)
              : prevBags;
          return {
            stockedBags: prevBags,
            allocatedToOrders: Math.max(0, prevBags - prevAvail),
            addedToAvailable: prevAvail,
            readyOrderIds: [],
            alreadyStocked: true,
          };
        }
      }

      const waitingAllocations = await tx.tastingOrderBagAllocation.findMany({
        where: {
          recipeId: params.recipeId,
          pendingProductionBags: { gt: 0 },
          order: {
            status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] as any },
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      let remaining = bags;
      let allocatedToOrders = 0;
      const touchedOrderIds = new Set<string>();
      const now = new Date();

      for (const alloc of waitingAllocations) {
        if (remaining <= 0) break;
        const allocate = Math.min(remaining, alloc.pendingProductionBags);
        const newPending = alloc.pendingProductionBags - allocate;
        const newReserved = alloc.reservedFromStockBags + allocate;

        await tx.tastingOrderBagAllocation.update({
          where: { id: alloc.id },
          data: {
            reservedFromStockBags: newReserved,
            pendingProductionBags: newPending,
            fulfilledAt: newPending === 0 ? now : null,
          },
        });

        remaining -= allocate;
        allocatedToOrders += allocate;
        touchedOrderIds.add(alloc.orderId);
      }

      await tx.tastingRecipeBagStock.update({
        where: { recipeId: params.recipeId },
        data: {
          availableBags: { increment: remaining },
          reservedBags: { increment: allocatedToOrders },
        },
      });

      await tx.tastingRecipeBagLedger.create({
        data: {
          recipeId: params.recipeId,
          delta: bags,
          availableDelta: remaining,
          reason: 'PRODUCTION_IN' as any,
          productionUnitId: params.productionUnitId ?? null,
          operatorId: params.operatorId ?? null,
          note:
            allocatedToOrders > 0
              ? `试吃制作完工入库 ${bags} 袋（直补排队单 ${allocatedToOrders} 袋，入现货 ${remaining} 袋）`
              : `试吃制作完工入库 ${bags} 袋`,
        },
      });

      const readyOrderIds: string[] = [];
      for (const orderId of touchedOrderIds) {
        const orderAllocs = await tx.tastingOrderBagAllocation.findMany({
          where: { orderId },
        });
        if (
          orderAllocs.length > 0 &&
          orderAllocs.every((a) => a.pendingProductionBags === 0)
        ) {
          readyOrderIds.push(orderId);
        }
      }

      return {
        stockedBags: bags,
        allocatedToOrders,
        addedToAvailable: remaining,
        readyOrderIds,
      };
    });
  }

  /**
   * 订单从待支付变为已付款时，先尝试用待支付期间新入库的可用现货补齐缺口（避免重复开 40 袋新单）。
   */
  async claimAvailableStockForOrder(params: {
    orderId: string;
    operatorId?: string | null;
  }): Promise<{ claimedBags: number }> {
    const run = async (tx: any): Promise<{ claimedBags: number }> => {
      if (typeof tx.tastingOrderBagAllocation?.findMany !== 'function') {
        return { claimedBags: 0 };
      }
      const pendingAllocs = await tx.tastingOrderBagAllocation.findMany({
        where: {
          orderId: params.orderId,
          pendingProductionBags: { gt: 0 },
          linkedProductionPlanId: null,
        },
        orderBy: { recipeId: 'asc' },
      });
      if (!pendingAllocs || pendingAllocs.length === 0) {
        return { claimedBags: 0 };
      }

      const recipeIds = Array.from(
        new Set<string>(pendingAllocs.map((a: any) => a.recipeId)),
      ).sort();
      if (recipeIds.length > 0 && typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`
          SELECT id FROM "tasting_recipe_bag_stock"
          WHERE "recipe_id" = ANY(${recipeIds})
          ORDER BY "recipe_id" ASC
          FOR UPDATE
        `;
      }

      let claimedBags = 0;
      const now = new Date();
      for (const alloc of pendingAllocs) {
        const stock = await tx.tastingRecipeBagStock.findUnique({
          where: { recipeId: alloc.recipeId },
        });
        const available = Math.max(0, stock?.availableBags ?? 0);
        const take = Math.min(available, alloc.pendingProductionBags);
        if (take <= 0) continue;

        const nextPending = alloc.pendingProductionBags - take;
        await tx.tastingRecipeBagStock.update({
          where: { recipeId: alloc.recipeId },
          data: {
            availableBags: { decrement: take },
            reservedBags: { increment: take },
          },
        });
        await tx.tastingOrderBagAllocation.update({
          where: { id: alloc.id },
          data: {
            reservedFromStockBags: alloc.reservedFromStockBags + take,
            pendingProductionBags: nextPending,
            fulfilledAt: nextPending === 0 ? now : alloc.fulfilledAt,
          },
        });
        await tx.tastingRecipeBagLedger.create({
          data: {
            recipeId: alloc.recipeId,
            delta: -take,
            reason: 'ORDER_RESERVE' as any,
            orderId: params.orderId,
            operatorId: params.operatorId ?? null,
            note: `付款时抵扣新入库现货 ${take} 袋`,
          },
        });
        claimedBags += take;
      }

      return { claimedBags };
    };

    if (typeof (this.prisma as any).$transaction === 'function') {
      return (this.prisma as any).$transaction((tx: any) => run(tx));
    }
    return run(this.prisma);
  }

  /**
   * 现货试吃装付款时刻重算承诺发货日：
   * 1) 避免顾客 17:50 建单、18:10 付款（跨过截单时间）后仍保留今日发货日期而误报逾期；
   * 2) 若原本是缺货单、付款时通过 claimAvailableStockForOrder 补齐了全部现货（clearShortfallDate=true），
   *    清空原缺货 targetProductionDate 并按现货发运口径回调 promisedShippingDate。
   */
  async recalculateSpotShippingDateOnPaid(
    orderId: string,
    paidAt: Date = new Date(),
    options?: { clearShortfallDate?: boolean },
  ): Promise<{ updated: boolean; promisedShippingDate: string | null }> {
    if (
      typeof this.prisma.order?.findUnique !== 'function' ||
      typeof this.prisma.order?.update !== 'function'
    ) {
      return { updated: false, promisedShippingDate: null };
    }
    const [order, config, allocs] = await Promise.all([
      this.prisma.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          type: true,
          promisedShippingDate: true,
          targetProductionDate: true,
        },
      }),
      this.configService.getConfig(),
      typeof this.prisma.tastingOrderBagAllocation?.findMany === 'function'
        ? this.prisma.tastingOrderBagAllocation.findMany({
            where: { orderId },
            select: { recipeId: true, pendingProductionBags: true, fulfilledAt: true },
          })
        : Promise.resolve([]),
    ]);
    if (!order || order.type !== 'TASTING_PACK') {
      return { updated: false, promisedShippingDate: null };
    }
    if (allocs.some((a: any) => (a.pendingProductionBags ?? 0) > 0)) {
      return { updated: false, promisedShippingDate: null };
    }

    const paidDateOnly = TimezoneUtil.toShanghaiDateOnly(paidAt);
    const canShipOnPaidDay = TimezoneUtil.isBeforeCutoff(
      paidAt,
      config.dailyCutoffTime,
    );
    const minShipDate = canShipOnPaidDay
      ? paidDateOnly
      : TimezoneUtil.addDays(paidDateOnly, 1);

    const existingShipDate = order.promisedShippingDate
      ? TimezoneUtil.toShanghaiDateOnly(new Date(order.promisedShippingDate))
      : null;

    if (options?.clearShortfallDate && order.targetProductionDate) {
      let hasUnfrozenOnly = false;
      const allocRecipeIds = Array.from(
        new Set(allocs.map((a: any) => a.recipeId).filter(Boolean)),
      );
      if (
        allocRecipeIds.length > 0 &&
        typeof this.prisma.tastingRecipeBagStock?.findMany === 'function'
      ) {
        const [stockRows, unfrozenMap] = await Promise.all([
          this.prisma.tastingRecipeBagStock.findMany({
            where: { recipeId: { in: allocRecipeIds } },
            select: { recipeId: true, availableBags: true },
          }),
          this.getUnfrozenAvailableBagsMap(allocRecipeIds, paidAt),
        ]);
        const availByRecipe = new Map<string, number>();
        for (const row of (stockRows as any[]) || []) {
          availByRecipe.set(row.recipeId, Number(row.availableBags ?? 0));
        }
        hasUnfrozenOnly = allocs.some((a: any) => {
          const avail = Math.max(0, availByRecipe.get(a.recipeId) ?? 0);
          const unfrozen = Math.max(0, unfrozenMap.get(a.recipeId) ?? 0);
          return avail < unfrozen;
        });
      }
      const nextShipDate =
        canShipOnPaidDay && !hasUnfrozenOnly
          ? paidDateOnly
          : TimezoneUtil.addDays(paidDateOnly, 1);
      const nextDateStr = nextShipDate.toISOString().slice(0, 10);
      await this.prisma.order.update({
        where: { id: orderId },
        data: {
          promisedShippingDate: TimezoneUtil.parseDateOnly(nextDateStr),
          targetProductionDate: null,
        },
      });
      return { updated: true, promisedShippingDate: nextDateStr };
    }

    if (
      !existingShipDate ||
      minShipDate.getTime() > existingShipDate.getTime()
    ) {
      const nextDateStr = minShipDate.toISOString().slice(0, 10);
      await this.prisma.order.update({
        where: { id: orderId },
        data: { promisedShippingDate: TimezoneUtil.parseDateOnly(nextDateStr) },
      });
      return { updated: true, promisedShippingDate: nextDateStr };
    }

    return {
      updated: false,
      promisedShippingDate: existingShipDate.toISOString().slice(0, 10),
    };
  }

  /**
   * 后台人工盘点或手工入库调整。
   */
  async adjustStock(params: {
    recipeId: string;
    delta: number;
    note: string;
    operatorId?: string | null;
  }): Promise<{
    recipeId: string;
    availableBags: number;
    reservedBags: number;
  }> {
    const delta = Number(params.delta);
    if (!Number.isInteger(delta) || delta === 0) {
      throw new BadRequestException('调整袋数必须是非 0 整数');
    }
    if (!params.note || !params.note.trim()) {
      throw new BadRequestException('请填写库存调整原因');
    }

    return this.prisma.$transaction(async (tx) => {
      let stock = await tx.tastingRecipeBagStock.findUnique({
        where: { recipeId: params.recipeId },
      });
      if (!stock) {
        stock = await tx.tastingRecipeBagStock.upsert({
          where: { recipeId: params.recipeId },
          create: {
            recipeId: params.recipeId,
            availableBags: 0,
            reservedBags: 0,
          },
          update: {},
        });
      }

      const nextAvailable = stock.availableBags + delta;
      if (nextAvailable < 0) {
        throw new BadRequestException(
          `可用库存不足，当前 ${stock.availableBags} 袋，无法扣减 ${Math.abs(delta)} 袋`,
        );
      }

      const updated = await tx.tastingRecipeBagStock.update({
        where: { recipeId: params.recipeId },
        data: { availableBags: nextAvailable },
      });

      await tx.tastingRecipeBagLedger.create({
        data: {
          recipeId: params.recipeId,
          delta,
          reason: 'MANUAL_ADJUST' as any,
          operatorId: params.operatorId ?? null,
          note: params.note.trim(),
        },
      });

      return {
        recipeId: updated.recipeId,
        availableBags: updated.availableBags,
        reservedBags: updated.reservedBags,
      };
    });
  }

  /**
   * 后台 100g 试吃袋库存总览（汇总所有出现在公开食谱/试吃装商品中的食谱）。
   */
  async listStocks(): Promise<RecipeBagStockView[]> {
    const [packItems, stockRows, openPlans, pendingAllocs] = await Promise.all([
      this.prisma.tastingPackItem.findMany({
        select: { recipeId: true, recipeSnapshot: true },
      }),
      this.prisma.tastingRecipeBagStock.findMany(),
      this.prisma.tastingPackProductionPlan.findMany({
        where: {
          recipeId: { not: null },
          status: { in: [...OPEN_PLAN_STATUSES] as any },
        },
        orderBy: { plannedDate: 'asc' },
      }),
      this.prisma.tastingOrderBagAllocation.findMany({
        where: {
          pendingProductionBags: { gt: 0 },
          order: { status: { not: 'CANCELLED' as any } },
        },
        select: { recipeId: true, pendingProductionBags: true },
      }),
    ]);

    const recipeIds = Array.from(
      new Set<string>([
        ...packItems.map((i) => i.recipeId),
        ...stockRows.map((s) => s.recipeId),
        ...openPlans.map((p) => p.recipeId).filter((v): v is string => !!v),
      ]),
    );

    const recipeMeta = new Map<
      string,
      { name: string; coverImageUrl: string | null }
    >();
    for (const item of packItems) {
      const snap = (item.recipeSnapshot ?? {}) as Record<string, any>;
      if (!recipeMeta.has(item.recipeId) && snap.name) {
        recipeMeta.set(item.recipeId, {
          name: snap.name,
          coverImageUrl: snap.coverImageUrl ?? null,
        });
      }
    }

    if (recipeIds.length > 0 && this.prisma.recipe?.findMany) {
      const recipes = await this.prisma.recipe.findMany({
        where: { recipeId: { in: recipeIds }, status: 'PUBLIC' as any },
        orderBy: { version: 'desc' },
        select: { recipeId: true, name: true, coverImageUrl: true },
      });
      for (const r of recipes) {
        if (!recipeMeta.has(r.recipeId)) {
          recipeMeta.set(r.recipeId, {
            name: r.name,
            coverImageUrl: r.coverImageUrl ?? null,
          });
        }
      }
    }

    const stockByRecipe = new Map(stockRows.map((s) => [s.recipeId, s]));
    const pendingByRecipe = new Map<string, number>();
    for (const alloc of pendingAllocs) {
      pendingByRecipe.set(
        alloc.recipeId,
        (pendingByRecipe.get(alloc.recipeId) ?? 0) + alloc.pendingProductionBags,
      );
    }

    const plansByRecipe = new Map<string, typeof openPlans>();
    for (const plan of openPlans) {
      if (!plan.recipeId) continue;
      const list = plansByRecipe.get(plan.recipeId) ?? [];
      list.push(plan);
      plansByRecipe.set(plan.recipeId, list);
    }

    return recipeIds.map((recipeId) => {
      const stock = stockByRecipe.get(recipeId);
      const meta = recipeMeta.get(recipeId);
      const plans = plansByRecipe.get(recipeId) ?? [];
      const inTransitBags = plans.reduce(
        (sum, p) => sum + (p.plannedBags ?? p.sets ?? 0),
        0,
      );
      return {
        recipeId,
        recipeName: meta?.name ?? recipeId,
        coverImageUrl: meta?.coverImageUrl ?? null,
        availableBags: stock?.availableBags ?? 0,
        reservedBags: stock?.reservedBags ?? 0,
        pendingOrderBags: pendingByRecipe.get(recipeId) ?? 0,
        inTransitBags,
        inTransitPlans: plans.map((p) => ({
          id: p.id,
          planNo: p.planNo,
          status: p.status,
          plannedBags: p.plannedBags ?? p.sets,
          plannedDate: p.plannedDate.toISOString().slice(0, 10),
        })),
        updatedAt: stock?.updatedAt ? stock.updatedAt.toISOString() : null,
      };
    });
  }

  async listLedger(params: { recipeId?: string; limit?: number } = {}) {
    const limit = Math.min(200, Math.max(1, Number(params.limit ?? 50)));
    const rows = await this.prisma.tastingRecipeBagLedger.findMany({
      where: params.recipeId ? { recipeId: params.recipeId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    const recipeIds = Array.from(new Set(rows.map((r) => r.recipeId)));
    const nameMap = new Map<string, string>();
    if (recipeIds.length > 0 && this.prisma.recipe?.findMany) {
      const recipes = await this.prisma.recipe.findMany({
        where: { recipeId: { in: recipeIds } },
        orderBy: { version: 'desc' },
        select: { recipeId: true, name: true },
      });
      for (const r of recipes) {
        if (!nameMap.has(r.recipeId)) nameMap.set(r.recipeId, r.name);
      }
    }

    return rows.map((row) => ({
      id: row.id,
      recipeId: row.recipeId,
      recipeName: nameMap.get(row.recipeId) ?? row.recipeId,
      delta: row.delta,
      reason: row.reason,
      orderId: row.orderId,
      productionUnitId: row.productionUnitId,
      note: row.note,
      operatorId: row.operatorId,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
