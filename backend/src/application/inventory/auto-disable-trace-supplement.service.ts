/**
 * 补剂微量尾货自动退出生产排单服务（2026-12-27）。
 *
 * 触发时机：生产完工扣库存、人工出库调整、周期盘点提交之后（异步容错，绝不阻断主流程）。
 * 同时满足 4 个条件才自动关闭 `procurementEnabled`：
 *   1. 是启用生产排单且跟踪库存的补剂（SUPPLEMENT）；
 *   2. 当前账面余量 <= 默认微量阈值（粒/片 <= 1、粉剂/g/ml <= 2、滴剂 <= 10 滴）；
 *   3. 当前无补货在途包裹（避免误关正在补货的主力款）；
 *   4. 所属已审核通过的等价组内，至少还有 1 款其他开启生产排单的替代主力（避免独苗被误关）。
 *
 * 绝不触碰 `diyEnabled`、`supplementRetailEnabled` 或任何历史/公开食谱。
 */

import { Injectable, Logger, Optional } from '@nestjs/common';
import { IngredientType } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { PurchasingAssistantService } from '../purchasing/purchasing-assistant.service';
import { getSupplementTraceDisableThreshold } from '../production/supplement-concentration.util';

export interface AutoDisabledSupplementNotice {
  ingredientId: string;
  ingredientName: string;
  brand: string | null;
  productModel: string | null;
  currentStock: number;
  threshold: number;
  unitLabel: string;
  equivalenceGroupName: string;
  nextActiveName: string;
}

@Injectable()
export class AutoDisableTraceSupplementService {
  private readonly logger = new Logger(AutoDisableTraceSupplementService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly purchasingAssistant?: PurchasingAssistantService,
  ) {}

  async checkAndDisableTraceSupplements(params: {
    ingredientIds: string[];
    triggerReason: string;
    getReplenishmentInTransit?: (
      ids: string[],
    ) => Promise<Map<string, number>>;
  }): Promise<AutoDisabledSupplementNotice[]> {
    const uniqueIds = Array.from(new Set(params.ingredientIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      return [];
    }

    try {
      const candidates = await this.prisma.ingredient.findMany({
        where: {
          id: { in: uniqueIds },
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: true,
          inventoryTracked: true,
          equivalenceGroupId: { not: null },
        },
        select: {
          id: true,
          name: true,
          brand: true,
          productModel: true,
          baseUnit: true,
          unitDisplayLabel: true,
          physicalForm: true,
          properties: true,
          equivalenceGroupId: true,
          equivalenceGroup: {
            select: {
              id: true,
              name: true,
              status: true,
              isActive: true,
              ingredients: {
                where: { procurementEnabled: true },
                orderBy: [{ equivalencePriority: 'asc' }, { name: 'asc' }],
                select: {
                  id: true,
                  name: true,
                  brand: true,
                  productModel: true,
                  equivalencePriority: true,
                },
              },
            },
          },
        },
      });

      if (candidates.length === 0) {
        return [];
      }

      const candidateIds = candidates.map((c) => c.id);

      // 1. 当前账面余额（inventory_ledger 求和）
      const stockGroups = await this.prisma.inventoryLedgerEntry.groupBy({
        by: ['ingredientId'],
        where: { ingredientId: { in: candidateIds } },
        _sum: { deltaG: true },
      });
      const stockById = new Map<string, number>(
        stockGroups.map((row) => [row.ingredientId, Number(row._sum.deltaG ?? 0)]),
      );

      // 2. 补货在途量（仅认已下单未到货的补货记录）
      const inTransitById = params.getReplenishmentInTransit
        ? await params.getReplenishmentInTransit(candidateIds)
        : await this.loadReplenishmentInTransitMap(candidateIds);

      const disabledNotices: AutoDisabledSupplementNotice[] = [];

      // 按等价组追踪本轮已关闭的 ID，避免同批把组内最后 2 款一起关光
      const disabledInRun = new Set<string>();

      for (const ing of candidates) {
        const group = ing.equivalenceGroup;
        if (!group || group.status !== 'APPROVED' || !group.isActive) {
          continue;
        }

        const otherActiveSiblings = (group.ingredients || []).filter(
          (sibling) =>
            sibling.id !== ing.id && !disabledInRun.has(sibling.id),
        );
        if (otherActiveSiblings.length === 0) {
          continue;
        }

        const currentStock = Number(stockById.get(ing.id) ?? 0);
        const { threshold, unitLabel } = getSupplementTraceDisableThreshold({
          baseUnit: ing.baseUnit,
          unitDisplayLabel: ing.unitDisplayLabel,
          physicalForm: ing.physicalForm,
          properties:
            ing.properties && typeof ing.properties === 'object'
              ? (ing.properties as Record<string, any>)
              : null,
        });

        if (currentStock > threshold + 1e-6) {
          continue;
        }

        const inTransit = Number(inTransitById.get(ing.id) ?? 0);
        if (inTransit > 1e-6) {
          this.logger.log(
            `[AutoDisableTraceSupplement] 跳过「${ing.name}」：余量 ${currentStock}${unitLabel} <= ${threshold}${unitLabel}，但有补货在途 ${inTransit}${unitLabel}`,
          );
          continue;
        }

        await this.prisma.ingredient.update({
          where: { id: ing.id },
          data: { procurementEnabled: false },
        });
        disabledInRun.add(ing.id);

        const nextActive = otherActiveSiblings[0];
        const nextActiveLabel = [
          nextActive.name,
          nextActive.brand ? `(${nextActive.brand})` : '',
        ]
          .filter(Boolean)
          .join('');

        const notice: AutoDisabledSupplementNotice = {
          ingredientId: ing.id,
          ingredientName: ing.name,
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          currentStock: Math.round(currentStock * 1000) / 1000,
          threshold,
          unitLabel,
          equivalenceGroupName: group.name,
          nextActiveName: nextActiveLabel,
        };
        disabledNotices.push(notice);

        this.logger.log(
          `[AutoDisableTraceSupplement] 已自动关闭「${ing.name}」(${ing.brand || ''}) 生产排单：余量 ${notice.currentStock}${unitLabel} <= ${threshold}${unitLabel}，无在途，触发来源=${params.triggerReason}，后续由「${nextActiveLabel}」接棒`,
        );
      }

      if (disabledNotices.length > 0) {
        await this.notifyBossSafely(disabledNotices, params.triggerReason);
      }

      return disabledNotices;
    } catch (error) {
      this.logger.warn(
        `[AutoDisableTraceSupplement] 微量自动关停检查异常（不影响主流程）: ${(error as Error).message}`,
      );
      return [];
    }
  }

  private async loadReplenishmentInTransitMap(
    ingredientIds: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (
      ingredientIds.length === 0 ||
      typeof this.prisma?.purchaseRecord?.findMany !== 'function'
    ) {
      return result;
    }

    const records = await this.prisma.purchaseRecord.findMany({
      where: {
        ingredientId: { in: ingredientIds },
        purchaseList: {
          kind: 'STOCK_REPLENISHMENT' as any,
          isDraft: false,
          arrivedAt: null,
          voidedAt: null,
        },
      },
      select: {
        ingredientId: true,
        actualBaseQuantity: true,
      },
    });

    for (const rec of records) {
      const qty = Number(rec.actualBaseQuantity ?? 0);
      if (Number.isFinite(qty) && qty > 0) {
        result.set(
          rec.ingredientId,
          (result.get(rec.ingredientId) ?? 0) + qty,
        );
      }
    }
    return result;
  }

  private async notifyBossSafely(
    notices: AutoDisabledSupplementNotice[],
    triggerReason: string,
  ): Promise<void> {
    if (!this.purchasingAssistant) {
      return;
    }
    try {
      const lines = notices.map((n) => {
        const spec = [n.brand, n.productModel].filter(Boolean).join(' ');
        const title = spec ? `${n.ingredientName}（${spec}）` : n.ingredientName;
        return `• ${title}：余量 ${n.currentStock}${n.unitLabel}（≤ ${n.threshold}${n.unitLabel}）且无在途 → 已自动关闭鲜食生产排单（保留详情页/DIY/商城），后续排产将自动切换至「${n.nextActiveName}」`;
      });
      const text = [
        `【补剂尾货已自动退出生产排单】`,
        ...lines,
        `触发来源：${triggerReason}`,
      ].join('\n');
      await this.purchasingAssistant.sendWecomText(text);
    } catch (error) {
      this.logger.warn(
        `[AutoDisableTraceSupplement] 企业微信通知发送失败（已忽略）: ${(error as Error).message}`,
      );
    }
  }
}
