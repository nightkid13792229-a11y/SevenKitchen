/**
 * 试吃装缺货自动 40 袋排产与完采自动建锅编排服务
 *
 * 全自动闭环：
 * 1. 试吃装订单付款成功 → 若所有食谱现货已锁齐，保持 PAID 直接进入待发货；
 *    若存在缺口，订单推进至 PURCHASING，并对每道缺口食谱：
 *    - 查该食谱在途未完工的试吃制作单（PLANNED / PURCHASING / SCHEDULED），算剩余富余袋数
 *      freeInTransit = plannedBags - sum(已挂靠未取消订单的 pendingProductionBags)；
 *    - 富余够用 → 直接挂靠（并发防爆仓，绝不重复建 40 袋单）；
 *    - 富余不足 → 新建 1 张 max(config.autoProduceBags, shortfall) 袋（默认 40 袋 × 100g）制作单，
 *      并自动合并进当天未完成的「试吃装采购」清单。
 * 2. 采购员点「完成采购」→ onTastingPurchaseListCompleted 自动为该采购单挂靠的全部试吃制作单
 *    创建 STOCK 生产批次（100g × 40袋），将实际采购品牌带进厨房，无需回 Web 后台手动排产。
 * 3. 厨师点「完成制作」→ onStockUnitCompleted 调用 stockInFromProduction 自动入库并唤醒所有已齐套的
 *    试吃装订单推进至 FREEZING（待发货）。
 */

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TimezoneUtil } from '../../utils/timezone.util';
import { buildProductionRecipeSnapshot } from '../recipe/production-recipe-snapshot';
import { ProductionService } from '../production/production.service';
import {
  TASTING_PACK_SPEC_G,
  TastingPackConfigService,
} from './tasting-pack-config.service';
import { TastingPackPricingService } from './tasting-pack-pricing.service';
import { TastingRecipeBagStockService } from './tasting-recipe-bag-stock.service';
import {
  TASTING_PACK_PURCHASING_PORT,
  type TastingPackPurchasingPort,
} from './tasting-pack-production.service';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const OPEN_PLAN_STATUSES = ['PLANNED', 'PURCHASING', 'SCHEDULED'] as const;

@Injectable()
export class TastingPackAutoProductionService {
  private readonly logger = new Logger(TastingPackAutoProductionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TastingPackConfigService,
    private readonly pricingService: TastingPackPricingService,
    private readonly bagStockService: TastingRecipeBagStockService,
    private readonly productionService: ProductionService,
    @Inject(TASTING_PACK_PURCHASING_PORT)
    private readonly purchasingService: TastingPackPurchasingPort,
  ) {}

  /**
   * 试吃装订单付款成功后的自动履约调度（幂等）。
   */
  async onTastingOrderPaid(orderId: string): Promise<{
    mode: 'IN_STOCK' | 'AUTO_PRODUCE';
    planIds: string[];
  }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
    });
    if (!order || order.type !== 'TASTING_PACK') {
      return { mode: 'IN_STOCK', planIds: [] };
    }

    // 若待支付期间已有新锅完工入库，先优先抵扣现货，避免多余再开 40 袋新计划
    let claimedBags = 0;
    if (
      typeof this.bagStockService?.claimAvailableStockForOrder === 'function'
    ) {
      const claimRes = await this.bagStockService.claimAvailableStockForOrder({
        orderId,
        operatorId: order.customerId || 'system',
      });
      claimedBags = Number(claimRes?.claimedBags ?? 0);
    }

    const shortfalls = await this.prisma.tastingOrderBagAllocation.findMany({
      where: {
        orderId,
        pendingProductionBags: { gt: 0 },
      },
    });

    if (shortfalls.length === 0) {
      if (
        typeof this.bagStockService?.recalculateSpotShippingDateOnPaid ===
        'function'
      ) {
        const shouldClearShortfallDate =
          claimedBags > 0 || Boolean(order.targetProductionDate);
        await this.bagStockService.recalculateSpotShippingDateOnPaid(
          orderId,
          order.paidAt ? new Date(order.paidAt) : new Date(),
          shouldClearShortfallDate ? { clearShortfallDate: true } : undefined,
        );
      }
      return { mode: 'IN_STOCK', planIds: [] };
    }

    const config = await this.configService.getConfig();
    const prodDate = order.targetProductionDate
      ? TimezoneUtil.toShanghaiDateOnly(new Date(order.targetProductionDate))
      : TimezoneUtil.calculateProductionDate(new Date());
    const targetDateStr = prodDate.toISOString().slice(0, 10);

    const planIds: string[] = [];
    const planStatuses: string[] = [];

    for (const alloc of shortfalls) {
      if (alloc.linkedProductionPlanId) {
        planIds.push(alloc.linkedProductionPlanId);
        const existingPlan = await this.prisma.tastingPackProductionPlan.findUnique?.({
          where: { id: alloc.linkedProductionPlanId },
          select: { status: true },
        });
        if (existingPlan?.status) {
          planStatuses.push(String(existingPlan.status));
        }
        continue;
      }

      const attached = await this.attachOrCreateRecipePlan({
        allocationId: alloc.id,
        recipeId: alloc.recipeId,
        shortfallBags: alloc.pendingProductionBags,
        defaultBatchBags: config.autoProduceBags,
        prodDate,
        targetDateStr,
        operatorId: order.customerId || 'system',
      });
      planIds.push(attached.planId);
      planStatuses.push(attached.planStatus);
    }

    // 若所挂靠的备货计划均已采购完成进入厨房排产（SCHEDULED），订单直接推进到 IN_PRODUCTION，
    // 否则推进到 PURCHASING 等待采购完成。
    // 使用条件更新防止并发取消（CANCELLED）或已完工齐套（FREEZING）被误覆盖。
    const allScheduled =
      planStatuses.length > 0 &&
      planStatuses.every((st) => st === 'SCHEDULED');
    const targetStatus = allScheduled ? 'IN_PRODUCTION' : 'PURCHASING';
    const remainingPending =
      await this.prisma.tastingOrderBagAllocation.findMany({
        where: { orderId, pendingProductionBags: { gt: 0 } },
        select: { id: true },
      });
    if (
      remainingPending.length > 0 &&
      (order.status === 'PAID' ||
        (order.status === 'PURCHASING' && allScheduled))
    ) {
      const allowedFrom = allScheduled ? ['PAID', 'PURCHASING'] : ['PAID'];
      if (typeof this.prisma.order.updateMany === 'function') {
        await this.prisma.order.updateMany({
          where: {
            id: orderId,
            type: 'TASTING_PACK' as any,
            status: { in: allowedFrom as any },
          },
          data: { status: targetStatus as any },
        });
      } else {
        await this.prisma.order.update({
          where: { id: orderId },
          data: { status: targetStatus as any },
        });
      }
    }

    return {
      mode: 'AUTO_PRODUCE',
      planIds: Array.from(new Set(planIds)),
    };
  }

  /**
   * 后台主动触发某道食谱的 100g × N 袋（默认 40 袋）试吃备货。
   */
  async triggerManualProduction(params: {
    recipeId: string;
    bags?: number;
    plannedDate?: string;
    operatorId: string;
    note?: string | null;
  }): Promise<{
    planId: string;
    planNo: string;
    recipeId: string;
    plannedBags: number;
    plannedDate: string;
    purchaseListId: string;
  }> {
    const config = await this.configService.getConfig();
    const bags =
      params.bags === undefined || params.bags === null
        ? config.autoProduceBags
        : Math.floor(Number(params.bags));
    if (!Number.isInteger(bags) || bags < 1 || bags > 500) {
      throw new BadRequestException('制作袋数必须是 1~500 的整数');
    }

    const prodDate = params.plannedDate
      ? TimezoneUtil.parseDateOnly(params.plannedDate)
      : TimezoneUtil.calculateProductionDate(new Date());
    const targetDateStr = prodDate.toISOString().slice(0, 10);

    const created = await this.createRecipePlanAndPurchaseList({
      recipeId: params.recipeId,
      plannedBags: bags,
      prodDate,
      targetDateStr,
      createdById: params.operatorId,
      note: params.note?.trim() || `后台主动备货 ${bags} 袋 × 100g`,
    });

    return {
      planId: created.id,
      planNo: created.planNo,
      recipeId: params.recipeId,
      plannedBags: bags,
      plannedDate: targetDateStr,
      purchaseListId: created.purchaseListId,
    };
  }

  /**
   * 试吃装采购清单点击「完成采购」时自动排产，生成 STOCK 制作锅次（100g × 40袋）。
   */
  async onTastingPurchaseListCompleted(
    purchaseListId: string,
    operatorId?: string | null,
  ): Promise<{ batchId: string | null; batchIds: string[] }> {
    const plans = await this.prisma.tastingPackProductionPlan.findMany({
      where: {
        purchaseListId,
        status: { in: ['PLANNED', 'PURCHASING'] as any },
      },
    });

    if (plans.length === 0) {
      return { batchId: null, batchIds: [] };
    }

    const batchIds: string[] = [];

    for (const plan of plans) {
      const dishPlan = (plan.dishPlanSnapshot as any[]) ?? [];
      if (dishPlan.length === 0) continue;

      const specs = dishPlan.map((dish) => ({
        recipeId: dish.recipeId,
        packageCount: Number(dish.packageCount),
        packageSpecG: Number(dish.packageSpecG || TASTING_PACK_SPEC_G),
      }));

      const contexts = await this.pricingService.loadPackContext({
        specs,
        allowUnpublishedFallback: true,
      });
      const dishes = contexts.map((context, index) => ({
        recipeSnapshot: buildProductionRecipeSnapshot({
          recipe: context.recipe,
          ingredientMap: context.ingredientMap,
          prepMethodMap: context.prepMethodMap,
        }),
        netWeightG: Number(dishPlan[index].netWeightG),
        packageSpecG: context.spec.packageSpecG,
        packageCount: context.spec.packageCount,
      }));

      const batch = await this.productionService.createStockProductionBatch({
        planId: plan.id,
        productionDate: plan.plannedDate,
        dishes,
        createdById: operatorId ?? null,
      });

      await this.prisma.tastingPackProductionPlan.update({
        where: { id: plan.id },
        data: {
          status: 'SCHEDULED' as any,
          productionBatchId: batch.id,
        },
      });

      // 仅当该订单所有仍待生产的缺口计划均已进入厨房排产（SCHEDULED/STOCKED）时，才推进为 IN_PRODUCTION
      const linkedAllocs = await this.prisma.tastingOrderBagAllocation.findMany({
        where: { linkedProductionPlanId: plan.id },
      });
      const orderIds = Array.from(new Set(linkedAllocs.map((a) => a.orderId)));
      for (const orderId of orderIds) {
        const order = await this.prisma.order.findUnique({
          where: { id: orderId },
        });
        if (!order || order.status !== 'PURCHASING') continue;

        const orderPendingAllocs =
          await this.prisma.tastingOrderBagAllocation.findMany({
            where: { orderId, pendingProductionBags: { gt: 0 } },
            select: { linkedProductionPlanId: true },
          });
        const requiredPlanIds = Array.from(
          new Set(
            orderPendingAllocs
              .map((a) => a.linkedProductionPlanId)
              .filter((v): v is string => Boolean(v)),
          ),
        );
        const hasUnlinked = orderPendingAllocs.some(
          (a) => !a.linkedProductionPlanId,
        );
        if (hasUnlinked || requiredPlanIds.length === 0) continue;

        const otherPlans =
          typeof this.prisma.tastingPackProductionPlan?.findMany === 'function'
            ? await this.prisma.tastingPackProductionPlan.findMany({
                where: { id: { in: requiredPlanIds } },
                select: { id: true, status: true },
              })
            : [];
        const allScheduledOrDone =
          otherPlans.length === requiredPlanIds.length &&
          otherPlans.every((p) =>
            ['SCHEDULED', 'STOCKED'].includes(String(p.status)),
          );
        if (allScheduledOrDone) {
          await this.prisma.order.update({
            where: { id: orderId },
            data: { status: 'IN_PRODUCTION' as any },
          });
        }
      }

      batchIds.push(batch.id);
      this.logger.log(
        `[TastingPackAutoProd] 采购完成自动建锅: plan=${plan.planNo}, batch=${batch.id}`,
      );
    }

    return {
      batchId: batchIds[0] ?? null,
      batchIds,
    };
  }

  /**
   * 试吃装制作锅次（STOCK）在厨房点「完成制作」时自动入库，并唤醒已齐套的排队订单转 FREEZING。
   */
  async onStockUnitCompleted(params: {
    productionBatchId: string;
    productionUnitId: string;
    recipeId: string;
    actualBags: number;
    productionPlanId?: string | null;
    operatorId?: string | null;
  }): Promise<{ stockedBags: number; readyOrderIds: string[] }> {
    const result = await this.bagStockService.stockInFromProduction({
      recipeId: params.recipeId,
      bags: params.actualBags,
      productionPlanId: params.productionPlanId ?? null,
      productionUnitId: params.productionUnitId,
      operatorId: params.operatorId ?? null,
    });

    const now = new Date();
    for (const orderId of result.readyOrderIds) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
      });
      if (
        order &&
        order.type === 'TASTING_PACK' &&
        (order.status === 'PAID' ||
          order.status === 'PURCHASING' ||
          order.status === 'IN_PRODUCTION')
      ) {
        if (typeof this.prisma.order.updateMany === 'function') {
          await this.prisma.order.updateMany({
            where: {
              id: orderId,
              type: 'TASTING_PACK' as any,
              status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] as any },
            },
            data: {
              status: 'FREEZING' as any,
              freezingSince: now,
            },
          });
        } else {
          await this.prisma.order.update({
            where: { id: orderId },
            data: {
              status: 'FREEZING' as any,
              freezingSince: now,
            },
          });
        }
        this.logger.log(
          `[TastingPackAutoProd] 试吃订单 ${orderId} 全部食谱已齐套，自动推进至 FREEZING 待发货`,
        );
      }
    }

    // 幂等重放时仍兜底检查挂靠在该计划下已齐套但停留在 PAID/PURCHASING/IN_PRODUCTION 的订单
    if (
      (result as any).alreadyStocked &&
      params.productionPlanId &&
      typeof this.prisma.tastingOrderBagAllocation?.findMany === 'function'
    ) {
      const planAllocs = await this.prisma.tastingOrderBagAllocation.findMany({
        where: {
          linkedProductionPlanId: params.productionPlanId,
          pendingProductionBags: 0,
        },
        select: { orderId: true },
      });
      const candidateOrderIds = Array.from(
        new Set(planAllocs.map((a) => a.orderId).filter(Boolean)),
      );
      for (const orderId of candidateOrderIds) {
        const orderAllocs = await this.prisma.tastingOrderBagAllocation.findMany({
          where: { orderId },
          select: { pendingProductionBags: true },
        });
        if (
          orderAllocs.length > 0 &&
          orderAllocs.every((a) => a.pendingProductionBags === 0) &&
          typeof this.prisma.order.updateMany === 'function'
        ) {
          await this.prisma.order.updateMany({
            where: {
              id: orderId,
              type: 'TASTING_PACK' as any,
              status: { in: ['PAID', 'PURCHASING', 'IN_PRODUCTION'] as any },
            },
            data: { status: 'FREEZING' as any, freezingSince: now },
          });
        }
      }
    }

    if (params.productionPlanId) {
      // 大单拆多锅时：只有同一生产批次下全部锅次都已完工，才将计划置为 STOCKED 并核销采购原料预占；
      // 累计 stockedSets 兼容历史 null 值，绝不在末锅直接覆盖为单锅袋数；幂等重放时不再重复累加。
      let allUnitsCompleted = true;
      if (
        params.productionBatchId &&
        typeof (this.prisma as any).packagingUnit?.count === 'function'
      ) {
        const incompleteUnits = await (this.prisma as any).packagingUnit.count({
          where: {
            productionBatchId: params.productionBatchId,
            status: { not: 'COMPLETED' },
            id: { not: params.productionUnitId },
          },
        });
        allUnitsCompleted = incompleteUnits === 0;
      }

      const currentPlan =
        typeof this.prisma.tastingPackProductionPlan?.findUnique === 'function'
          ? await this.prisma.tastingPackProductionPlan.findUnique({
              where: { id: params.productionPlanId },
              select: { stockedSets: true, purchaseListId: true, status: true },
            })
          : null;
      const alreadyStocked = Boolean((result as any).alreadyStocked);
      const nextStockedSets = alreadyStocked
        ? Number(currentPlan?.stockedSets ?? 0)
        : Number(currentPlan?.stockedSets ?? 0) + params.actualBags;

      if (allUnitsCompleted && currentPlan?.status !== 'STOCKED') {
        const stockedPlan = await this.prisma.tastingPackProductionPlan.update({
          where: { id: params.productionPlanId },
          data: {
            status: 'STOCKED' as any,
            stockedSets: nextStockedSets,
            stockedAt: now,
          },
          select: { id: true, purchaseListId: true },
        });

        // 试吃装采购单没有 sourceOrderIds，完工后必须按 purchaseListId 释放库存预占，
        // 否则该笔预占会永远保持 ACTIVE 锁死可用库存。
        if (
          stockedPlan?.purchaseListId &&
          typeof (this.prisma as any).inventoryAllocation?.updateMany ===
            'function'
        ) {
          const remainingUnstockedCount =
            typeof this.prisma.tastingPackProductionPlan?.count === 'function'
              ? await this.prisma.tastingPackProductionPlan.count({
                  where: {
                    purchaseListId: stockedPlan.purchaseListId,
                    status: { notIn: ['STOCKED', 'CANCELLED'] as any },
                  },
                })
              : 0;
          if (remainingUnstockedCount === 0) {
            await (this.prisma as any).inventoryAllocation.updateMany({
              where: {
                purchaseListId: stockedPlan.purchaseListId,
                status: 'ACTIVE',
              },
              data: {
                status: 'CONSUMED',
                consumedAt: now,
              },
            });
          }
        }
      } else if (!alreadyStocked && currentPlan?.status !== 'STOCKED') {
        await this.prisma.tastingPackProductionPlan.update({
          where: { id: params.productionPlanId },
          data: {
            stockedSets: nextStockedSets,
          },
        });
      }
    }

    return {
      stockedBags: result.stockedBags,
      readyOrderIds: result.readyOrderIds,
    };
  }

  /**
   * 定时补偿（Hooks 2 & 3）：
   * 1) 已点击「完成采购」但仍留有 PLANNED / PURCHASING 备货计划的试吃装采购清单 → 幂等补建厨房制作批次；
   * 2) 已点击「完成制作」但漏写 PRODUCTION_IN 入库流水或未推进计划为 STOCKED 的 STOCK 锅次 → 幂等补入库。
   */
  async retryStuckTastingPackFulfillment(): Promise<{
    retriedPurchaseLists: number;
    retriedStockUnits: number;
  }> {
    const cutoff = new Date(Date.now() - 2 * 60 * 1000);
    let retriedPurchaseLists = 0;
    let retriedStockUnits = 0;

    // Hook 2 补偿：仅重试处于 PURCHASING 的已完采计划（deleteProductionBatch 会把人为撤销批次的计划置为 PLANNED，避免 2 分钟后被静默复活）
    if (
      typeof this.prisma.tastingPackProductionPlan?.findMany === 'function' &&
      typeof (this.prisma as any).purchaseList?.findMany === 'function'
    ) {
      const pendingPlans = await this.prisma.tastingPackProductionPlan.findMany({
        where: {
          status: 'PURCHASING' as any,
          purchaseListId: { not: null },
        },
        select: { purchaseListId: true },
        take: 50,
      });
      const candidateListIds = Array.from(
        new Set(
          pendingPlans
            .map((p) => p.purchaseListId)
            .filter((v): v is string => Boolean(v)),
        ),
      );
      if (candidateListIds.length > 0) {
        const completedLists = await (this.prisma as any).purchaseList.findMany({
          where: {
            id: { in: candidateListIds },
            status: 'COMPLETED',
            updatedAt: { lt: cutoff },
          },
          select: { id: true },
          take: 20,
        });
        for (const pl of completedLists as Array<{ id: string }>) {
          try {
            await this.onTastingPurchaseListCompleted(pl.id, 'scheduler');
            retriedPurchaseLists += 1;
          } catch (error) {
            this.logger.error(
              `[TastingPackAutoProd] 采购完成自动建锅补偿失败 pl=${pl.id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
      }
    }

    // Hook 3 补偿：
    // 1) 优先扫描仍处于 SCHEDULED 的备货计划所关联的已完成 STOCK 锅次（绝不会因历史已完工锅次超过 20 个而饿死，
    //    且不跳过已写 PRODUCTION_IN 的锅次，可完整修复「流水已入库但计划/预占/订单状态未推进」的半截崩溃）；
    // 2) 额外扫描近 24h 内完工的 STOCK 锅次（防无 planId 关联的手工锅次漏写流水）。
    if (
      typeof (this.prisma as any).packagingUnit?.findMany === 'function' &&
      typeof (this.prisma as any).tastingRecipeBagLedger?.findMany === 'function'
    ) {
      const unitsToCheck: any[] = [];
      const seenUnitIds = new Set<string>();

      const scheduledBatchIds =
        typeof this.prisma.tastingPackProductionPlan?.findMany === 'function'
          ? (
              await this.prisma.tastingPackProductionPlan.findMany({
                where: {
                  status: 'SCHEDULED' as any,
                  productionBatchId: { not: null },
                },
                select: { productionBatchId: true },
                take: 30,
              })
            )
              .map((p) => p.productionBatchId)
              .filter((v): v is string => Boolean(v))
          : [];

      const scheduledPlanUnits =
        scheduledBatchIds.length > 0
          ? await (this.prisma as any).packagingUnit.findMany({
              where: {
                status: 'COMPLETED',
                completedAt: { lt: cutoff },
                productionBatchId: { in: scheduledBatchIds },
              },
              include: {
                productionBatch: {
                  select: { id: true, tastingPackProductionPlanId: true },
                },
              },
              orderBy: { completedAt: 'asc' },
              take: 30,
            })
          : [];

      const scheduledUnitIdSet = new Set<string>();
      for (const u of scheduledPlanUnits as any[]) {
        if (!seenUnitIds.has(u.id)) {
          seenUnitIds.add(u.id);
          scheduledUnitIdSet.add(u.id);
          unitsToCheck.push(u);
        }
      }

      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentCompletedUnits = await (
        this.prisma as any
      ).packagingUnit.findMany({
        where: {
          status: 'COMPLETED',
          completedAt: { gte: dayAgo, lt: cutoff },
          productionBatch: { source: 'STOCK' },
        },
        include: {
          productionBatch: {
            select: { id: true, tastingPackProductionPlanId: true },
          },
        },
        take: 20,
        orderBy: { completedAt: 'desc' },
      });
      for (const u of recentCompletedUnits as any[]) {
        if (!seenUnitIds.has(u.id)) {
          seenUnitIds.add(u.id);
          unitsToCheck.push(u);
        }
      }

      const unitIds = unitsToCheck.map((u) => u.id);
      if (unitIds.length > 0) {
        const stockedLedgers = await (
          this.prisma as any
        ).tastingRecipeBagLedger.findMany({
          where: {
            productionUnitId: { in: unitIds },
            reason: 'PRODUCTION_IN',
          },
          select: { productionUnitId: true },
        });
        const stockedSet = new Set(
          (stockedLedgers as any[])
            .map((l) => l.productionUnitId)
            .filter(Boolean),
        );
        for (const unit of unitsToCheck) {
          // 仍属于 SCHEDULED 计划的锅次即使已写过流水也必须重放以修复未完结的 plan/allocation/order 状态
          if (stockedSet.has(unit.id) && !scheduledUnitIdSet.has(unit.id)) {
            continue;
          }
          const recipeSnap = (unit.recipeSnapshot ?? {}) as Record<string, any>;
          const recipeId = String(recipeSnap.recipeId || recipeSnap.id || '');
          if (!recipeId) continue;
          const planPortion = Array.isArray(unit.stockPortionPlan)
            ? unit.stockPortionPlan[0]
            : unit.stockPortionPlan;
          const plannedBags = Number(planPortion?.packageCount ?? 0);
          const actualBags =
            plannedBags > 0
              ? Math.floor(plannedBags)
              : Math.max(
                  1,
                  Math.floor(
                    Number(unit.actualOutputG || unit.totalProductionG || 0) /
                      TASTING_PACK_SPEC_G,
                  ),
                );
          try {
            await this.onStockUnitCompleted({
              productionBatchId: unit.productionBatchId,
              productionUnitId: unit.id,
              recipeId,
              actualBags,
              productionPlanId:
                unit.productionBatch?.tastingPackProductionPlanId ?? null,
              operatorId: 'scheduler',
            });
            retriedStockUnits += 1;
          } catch (error) {
            this.logger.error(
              `[TastingPackAutoProd] 厨房完工入库补偿失败 unit=${unit.id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
      }
    }

    return { retriedPurchaseLists, retriedStockUnits };
  }

  // ==========================================================
  // 内部
  // ==========================================================

  private async attachOrCreateRecipePlan(params: {
    allocationId: string;
    recipeId: string;
    shortfallBags: number;
    defaultBatchBags: number;
    prodDate: Date;
    targetDateStr: string;
    operatorId: string;
  }): Promise<{ planId: string; planStatus: string }> {
    const plannedBags = Math.max(
      params.defaultBatchBags,
      params.shortfallBags,
    );

    const tryAttachOnly = async (
      tx: any,
    ): Promise<{ planId: string; planStatus: string } | null> => {
      if (typeof tx.$executeRaw === 'function') {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasting_auto_prod:${params.recipeId}`}))`;
      }

      if (typeof tx.tastingOrderBagAllocation?.findUnique === 'function') {
        const freshAlloc = await tx.tastingOrderBagAllocation.findUnique({
          where: { id: params.allocationId },
        });
        if (freshAlloc?.linkedProductionPlanId) {
          const existingPlan = await tx.tastingPackProductionPlan?.findUnique?.(
            {
              where: { id: freshAlloc.linkedProductionPlanId },
              select: { status: true },
            },
          );
          return {
            planId: freshAlloc.linkedProductionPlanId,
            planStatus: String(existingPlan?.status || 'PURCHASING'),
          };
        }
      }

      const openPlans = await tx.tastingPackProductionPlan.findMany({
        where: {
          recipeId: params.recipeId,
          status: { in: [...OPEN_PLAN_STATUSES] as any },
        },
        include: {
          orderAllocations: {
            include: { order: { select: { status: true } } },
          },
        },
        orderBy: [{ plannedDate: 'asc' }, { createdAt: 'asc' }],
      });

      for (const plan of openPlans) {
        const totalPlanned = plan.plannedBags ?? plan.sets ?? 0;
        const committed = (plan.orderAllocations ?? [])
          .filter((a: any) => a.order?.status !== 'CANCELLED')
          .reduce(
            (sum: number, a: any) => sum + Math.max(0, a.pendingProductionBags),
            0,
          );
        const freeInTransit = totalPlanned - committed;
        if (freeInTransit >= params.shortfallBags) {
          await tx.tastingOrderBagAllocation.update({
            where: { id: params.allocationId },
            data: { linkedProductionPlanId: plan.id },
          });
          return {
            planId: plan.id,
            planStatus: String(plan.status || 'PURCHASING'),
          };
        }
      }

      return null;
    };

    const runWithTx = async <T>(fn: (tx: any, inTx: boolean) => Promise<T>) => {
      if (typeof (this.prisma as any).$transaction === 'function') {
        return (this.prisma as any).$transaction((tx: any) => fn(tx, true));
      }
      return fn(this.prisma, false);
    };

    // 第 1 阶段：仅在锁内尝试挂靠现有富余计划（零根客户端查询，绝不死锁）
    const attachedFirst = await runWithTx((tx) => tryAttachOnly(tx));
    if (attachedFirst) {
      return attachedFirst;
    }

    // 第 2 阶段：释放锁连接后，在事务外完成用料测算与采购目录预查（零锁持有时间）
    const requirement = await this.pricingService.buildStockRequirement({
      specs: [
        {
          recipeId: params.recipeId,
          packageCount: 1,
          packageSpecG: TASTING_PACK_SPEC_G,
        },
      ],
      sets: plannedBags,
    });
    const preparedMerge =
      typeof this.purchasingService.prepareTastingPurchaseListMerge ===
      'function'
        ? await this.purchasingService.prepareTastingPurchaseListMerge(
            requirement.ingredientDetails,
          )
        : undefined;

    // 第 3 阶段：重新拿锁并复核是否已有并发新建的在途计划；仍无则全链路在同一 tx 内原子建单挂靠
    return runWithTx(async (tx, inTx) => {
      const attachedRetry = await tryAttachOnly(tx);
      if (attachedRetry) {
        return attachedRetry;
      }

      const created = await this.createRecipePlanAndPurchaseList({
        recipeId: params.recipeId,
        plannedBags,
        prodDate: params.prodDate,
        targetDateStr: params.targetDateStr,
        createdById: params.operatorId,
        note: `缺货自动排产 ${plannedBags} 袋 × 100g`,
        requirement,
        preparedMerge,
        tx: inTx ? tx : undefined,
      });

      await tx.tastingOrderBagAllocation.update({
        where: { id: params.allocationId },
        data: { linkedProductionPlanId: created.id },
      });

      return { planId: created.id, planStatus: 'PURCHASING' };
    });
  }

  private async createRecipePlanAndPurchaseList(params: {
    recipeId: string;
    plannedBags: number;
    prodDate: Date;
    targetDateStr: string;
    createdById: string;
    note: string;
    requirement?: {
      ingredientDetails: Array<Record<string, any>>;
      perRecipe: Array<Record<string, any>>;
    };
    preparedMerge?: {
      ingredientLookup: Map<string, any>;
      enriched: any[];
    };
    tx?: any;
  }): Promise<{ id: string; planNo: string; purchaseListId: string }> {
    const db = params.tx ?? this.prisma;
    const requirement =
      params.requirement ??
      (await this.pricingService.buildStockRequirement({
        specs: [
          {
            recipeId: params.recipeId,
            packageCount: 1,
            packageSpecG: TASTING_PACK_SPEC_G,
          },
        ],
        sets: params.plannedBags,
      }));

    const plan = await db.tastingPackProductionPlan.create({
      data: {
        planNo: await this.nextPlanNo(db),
        tastingPackId: null,
        recipeId: params.recipeId,
        plannedBags: params.plannedBags,
        sets: params.plannedBags,
        stockedSets: 0,
        plannedDate: params.prodDate,
        status: 'PLANNED' as any,
        ingredientRequirementSnapshot: requirement.ingredientDetails as any,
        dishPlanSnapshot: requirement.perRecipe as any,
        note: params.note,
        createdById: params.createdById,
      },
    });

    const purchaseList = this.purchasingService.mergeOrCreateTastingPurchaseList
      ? await this.purchasingService.mergeOrCreateTastingPurchaseList({
          planId: plan.id,
          ingredientDetails: requirement.ingredientDetails,
          targetDate: params.targetDateStr,
          createdById: params.createdById,
          tx: params.tx,
          preparedMerge: params.preparedMerge,
        })
      : await this.purchasingService.generatePurchaseListFromTastingPackPlan({
          planId: plan.id,
          ingredientDetails: requirement.ingredientDetails,
          targetDate: params.targetDateStr,
          createdById: params.createdById,
        });

    await db.tastingPackProductionPlan.update({
      where: { id: plan.id },
      data: {
        status: 'PURCHASING' as any,
        purchaseListId: purchaseList.id,
      },
    });

    this.logger.log(
      `[TastingPackAutoProd] 创建自动备货单 ${plan.planNo} (${params.recipeId} × ${params.plannedBags}袋)，采购单 ${purchaseList.id}`,
    );

    return {
      id: plan.id,
      planNo: plan.planNo,
      purchaseListId: purchaseList.id,
    };
  }

  private async nextPlanNo(db: any = this.prisma): Promise<string> {
    const now = new Date();
    const ymd = TimezoneUtil.shanghaiDateKey(now).replace(/-/g, '');
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const bytes = randomBytes(4);
      let suffix = '';
      for (let i = 0; i < 4; i += 1) {
        suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }
      const planNo = `TP${ymd}-${suffix}`;
      const exists = await db.tastingPackProductionPlan.findUnique({
        where: { planNo },
      });
      if (!exists) return planNo;
    }
    return `TP${ymd}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
  }
}
