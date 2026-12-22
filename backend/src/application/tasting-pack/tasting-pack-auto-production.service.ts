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

    const shortfalls = await this.prisma.tastingOrderBagAllocation.findMany({
      where: {
        orderId,
        pendingProductionBags: { gt: 0 },
      },
    });

    if (shortfalls.length === 0) {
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
    const allScheduled =
      planStatuses.length > 0 &&
      planStatuses.every((st) => st === 'SCHEDULED');
    const targetStatus = allScheduled ? 'IN_PRODUCTION' : 'PURCHASING';
    if (order.status === 'PAID' || (order.status === 'PURCHASING' && allScheduled)) {
      await this.prisma.order.update({
        where: { id: orderId },
        data: { status: targetStatus as any },
      });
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

      const contexts = await this.pricingService.loadPackContext({ specs });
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

      // 把挂靠该计划且仍在 PURCHASING 的试吃装订单同步推进到 IN_PRODUCTION
      const linkedAllocs = await this.prisma.tastingOrderBagAllocation.findMany({
        where: { linkedProductionPlanId: plan.id },
      });
      const orderIds = Array.from(new Set(linkedAllocs.map((a) => a.orderId)));
      for (const orderId of orderIds) {
        const order = await this.prisma.order.findUnique({
          where: { id: orderId },
        });
        if (order && order.status === 'PURCHASING') {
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
        (order.status === 'PURCHASING' || order.status === 'IN_PRODUCTION')
      ) {
        await this.prisma.order.update({
          where: { id: orderId },
          data: {
            status: 'FREEZING' as any,
            freezingSince: now,
          },
        });
        this.logger.log(
          `[TastingPackAutoProd] 试吃订单 ${orderId} 全部食谱已齐套，自动推进至 FREEZING 待发货`,
        );
      }
    }

    if (params.productionPlanId) {
      const stockedPlan = await this.prisma.tastingPackProductionPlan.update({
        where: { id: params.productionPlanId },
        data: {
          status: 'STOCKED' as any,
          stockedSets: params.actualBags,
          stockedAt: now,
        },
        select: { id: true, purchaseListId: true },
      });

      // 试吃装采购单没有 sourceOrderIds，完工后必须按 purchaseListId 释放库存预占，
      // 否则该笔预占会永远保持 ACTIVE 锁死可用库存。
      if (
        stockedPlan?.purchaseListId &&
        typeof (this.prisma as any).inventoryAllocation?.updateMany === 'function'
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
    }

    return {
      stockedBags: result.stockedBags,
      readyOrderIds: result.readyOrderIds,
    };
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
    const runLocked = async (tx: any): Promise<{ planId: string; planStatus: string }> => {
      // 按 recipeId 串行化并发缺货付款：防止高并发同时建出多张重复的 40 袋备货单或超卖 freeInTransit
      if (typeof tx.$executeRaw === 'function') {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tasting_auto_prod:${params.recipeId}`}))`;
      }

      if (typeof tx.tastingOrderBagAllocation?.findUnique === 'function') {
        const freshAlloc = await tx.tastingOrderBagAllocation.findUnique({
          where: { id: params.allocationId },
        });
        if (freshAlloc?.linkedProductionPlanId) {
          const existingPlan = await tx.tastingPackProductionPlan?.findUnique?.({
            where: { id: freshAlloc.linkedProductionPlanId },
            select: { status: true },
          });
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
          return { planId: plan.id, planStatus: String(plan.status || 'PURCHASING') };
        }
      }

      const plannedBags = Math.max(
        params.defaultBatchBags,
        params.shortfallBags,
      );
      const created = await this.createRecipePlanAndPurchaseList({
        recipeId: params.recipeId,
        plannedBags,
        prodDate: params.prodDate,
        targetDateStr: params.targetDateStr,
        createdById: params.operatorId,
        note: `缺货自动排产 ${plannedBags} 袋 × 100g`,
      });

      await tx.tastingOrderBagAllocation.update({
        where: { id: params.allocationId },
        data: { linkedProductionPlanId: created.id },
      });

      return { planId: created.id, planStatus: 'PURCHASING' };
    };

    if (typeof (this.prisma as any).$transaction === 'function') {
      return (this.prisma as any).$transaction(async (tx: any) => runLocked(tx));
    }
    return runLocked(this.prisma);
  }

  private async createRecipePlanAndPurchaseList(params: {
    recipeId: string;
    plannedBags: number;
    prodDate: Date;
    targetDateStr: string;
    createdById: string;
    note: string;
  }): Promise<{ id: string; planNo: string; purchaseListId: string }> {
    const requirement = await this.pricingService.buildStockRequirement({
      specs: [
        {
          recipeId: params.recipeId,
          packageCount: 1,
          packageSpecG: TASTING_PACK_SPEC_G,
        },
      ],
      sets: params.plannedBags,
    });

    const plan = await this.prisma.tastingPackProductionPlan.create({
      data: {
        planNo: await this.nextPlanNo(),
        tastingPackId: null,
        recipeId: params.recipeId,
        plannedBags: params.plannedBags,
        sets: params.plannedBags,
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
        })
      : await this.purchasingService.generatePurchaseListFromTastingPackPlan({
          planId: plan.id,
          ingredientDetails: requirement.ingredientDetails,
          targetDate: params.targetDateStr,
          createdById: params.createdById,
        });

    await this.prisma.tastingPackProductionPlan.update({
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

  private async nextPlanNo(): Promise<string> {
    const now = new Date();
    const ymd = TimezoneUtil.shanghaiDateKey(now).replace(/-/g, '');
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const bytes = randomBytes(4);
      let suffix = '';
      for (let i = 0; i < 4; i += 1) {
        suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }
      const planNo = `TP${ymd}-${suffix}`;
      const exists = await this.prisma.tastingPackProductionPlan.findUnique({
        where: { planNo },
      });
      if (!exists) return planNo;
    }
    return `TP${ymd}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
  }
}
