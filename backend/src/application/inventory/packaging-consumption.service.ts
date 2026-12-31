import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
  ICE_PACK_INGREDIENT_ID,
  PackagingService,
} from '../../domain/packaging/packaging.service';
import { GlobalConfigService } from '../config/global-config.service';
import {
  calcFreshZipAndLabelCount,
  normalizePackagingDeductionConfig,
  selectVacuumBagTier,
  type PackagingDeductionConfig,
} from '../config/packaging-deduction-config';
import { InventorySourceType } from '../../domain/inventory/enums';

interface PendingRow {
  ingredientId: string;
  sourceId: string;
  quantity: number;
}

interface PackageSpecRow {
  packageSpecG: number;
  packageCount: number;
}

@Injectable()
export class PackagingConsumptionService {
  private readonly logger = new Logger(PackagingConsumptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly packagingService: PackagingService,
    private readonly globalConfigService: GlobalConfigService,
  ) {}

  private async loadRuleState(): Promise<{
    enabled: boolean;
    ruleConfig: PackagingDeductionConfig;
    defaultProductLabelId: string;
    defaultIcePackId: string;
  }> {
    const config = await this.globalConfigService.getGlobalConfig();
    const ruleConfig = normalizePackagingDeductionConfig(
      (config as any).packagingDeductionConfig,
    );
    return {
      enabled: config.packagingDeductionEnabled === true,
      ruleConfig,
      defaultProductLabelId:
        config.defaultProductLabelId || DEFAULT_PRODUCT_LABEL_INGREDIENT_ID,
      defaultIcePackId: config.defaultIcePackId || ICE_PACK_INGREDIENT_ID,
    };
  }

  /** 鲜食/试吃装发货扣外包装开关是否开启（关着时连箱型解析都不做，避免缺数据阻断发货）。 */
  async isEnabled(): Promise<boolean> {
    const state = await this.loadRuleState();
    return state.enabled && state.ruleConfig.freshShippingEnabled;
  }

  async isFreshProductionEnabled(): Promise<boolean> {
    const state = await this.loadRuleState();
    return state.enabled && state.ruleConfig.freshProductionEnabled;
  }

  private normalizeOrderItemPackageRows(item: {
    packagePlan?: unknown;
    packageSpecG?: number | null;
    packageCount?: number | null;
  }): PackageSpecRow[] {
    const plan = Array.isArray(item.packagePlan)
      ? (item.packagePlan as Array<{
          packageSpecG?: number;
          packageCount?: number;
        }>)
      : null;

    if (plan && plan.length > 0) {
      return plan
        .map((row) => ({
          packageSpecG: Math.floor(Number(row.packageSpecG) || 0),
          packageCount: Math.floor(Number(row.packageCount) || 0),
        }))
        .filter((row) => row.packageSpecG > 0 && row.packageCount > 0);
    }

    const specG = Math.floor(Number(item.packageSpecG) || 0);
    const count = Math.floor(Number(item.packageCount) || 0);
    return specG > 0 && count > 0
      ? [{ packageSpecG: specG, packageCount: count }]
      : [];
  }

  private async resolveVacuumBagIngredientId(
    specG: number,
    ruleConfig: PackagingDeductionConfig,
  ): Promise<string> {
    const tier = selectVacuumBagTier(ruleConfig.vacuumBagTiers, specG);
    if (tier.vacuumBagIngredientId) {
      return tier.vacuumBagIngredientId;
    }
    const bag = await this.packagingService.selectVacuumBag(specG);
    return bag.id;
  }

  /** 查找 20×30cm 鲜食自封袋（优先读全局配置，未配时按名称+规格兜底匹配）。 */
  private async resolveFreshZipBagIngredientId(
    client: Pick<PrismaService, 'ingredient'>,
    ruleConfig: PackagingDeductionConfig,
  ): Promise<string | null> {
    if (ruleConfig.freshZipBagIngredientId) {
      return ruleConfig.freshZipBagIngredientId;
    }
    const candidates = await client.ingredient.findMany({
      where: {
        type: 'PACKAGING' as any,
        name: { contains: '自封袋' },
      },
      select: { id: true, name: true, productModel: true },
    });
    const norm = (s: string) => s.toLowerCase().replace(/[×xX＊]/g, '*');
    const byDim = candidates.find((item) => {
      const text = norm(`${item.name} ${item.productModel || ''}`);
      return /(?:^|[^0-9])(20\*30|30\*20)(?:[^0-9]|$)/.test(text);
    });
    if (byDim) return byDim.id;
    const byFresh = candidates.find((item) => item.name.includes('鲜食'));
    return byFresh?.id ?? null;
  }

  /** 计算试吃装订单里包含多少个食谱密封袋（每个食谱 × 购买套数，每套 1 个 20×30cm 鲜食自封袋）。 */
  private async countTastingOrderRecipes(
    client: Pick<PrismaService, 'orderItem' | 'tastingPackItem'>,
    orderId: string,
  ): Promise<number> {
    const items = await client.orderItem.findMany({
      where: { orderId },
      select: {
        tastingPackId: true,
        recipeSnapshot: true,
        packageCount: true,
      },
    });
    let totalZipBags = 0;

    for (const item of items) {
      const snap = (item.recipeSnapshot ?? {}) as Record<string, any>;
      const dishes = Array.isArray(snap.dishes) ? snap.dishes : [];
      const recipeKeys = new Set<string>();
      let fallbackDishCount = 0;

      if (dishes.length > 0) {
        for (let idx = 0; idx < dishes.length; idx += 1) {
          const dish = dishes[idx];
          const key = dish?.recipeId
            ? String(dish.recipeId)
            : `${item.tastingPackId ?? 'pack'}:${idx}`;
          recipeKeys.add(key);
        }
      } else if (item.tastingPackId) {
        const packItems = await client.tastingPackItem.findMany({
          where: { tastingPackId: item.tastingPackId },
          select: { recipeId: true },
        });
        for (const p of packItems) {
          recipeKeys.add(p.recipeId);
        }
        if (packItems.length === 0) {
          fallbackDishCount += 1;
        }
      }

      const dishCount = recipeKeys.size > 0 ? recipeKeys.size : fallbackDishCount;
      const bagsPerRecipe = Number(snap.bagsPerRecipe);
      const rawPackageCount = Number(item.packageCount);
      const sets =
        dishCount > 0 &&
        Number.isFinite(bagsPerRecipe) &&
        bagsPerRecipe > 0 &&
        Number.isFinite(rawPackageCount) &&
        rawPackageCount > 0
          ? Math.max(1, Math.round(rawPackageCount / (dishCount * bagsPerRecipe)))
          : 1;

      totalZipBags += dishCount * sets;
    }

    return totalZipBags;
  }

  /**
   * 鲜食订单全部锅完工（进入急冻 / 自用结案）时扣内包装：
   * 1. 食品真空袋：按每道菜 × 每种规格的克数选档，按袋数扣；
   * 2. 20×30cm 鲜食自封袋 & 70×100mm 产品标签：按「每道菜 × 每种规格」分别向上取整，
   *    每 20(<70g) / 10(70~119g) / 5(120~199g) / 3(≥200g) 袋扣 1 个自封袋 + 1 张标签。
   * 试吃装订单不走这里（试吃装在备货锅完工扣袋+标签、发货扣自封袋）。
   */
  async consumeFreshInnerPackagingForOrder(
    orderId: string,
    actorId?: string | null,
  ): Promise<{ entryCount: number }> {
    const state = await this.loadRuleState();
    if (!state.enabled || !state.ruleConfig.freshProductionEnabled) {
      this.logger.log(
        `[Packaging] 生产完工内包装扣减开关关闭，跳过订单 ${orderId}`,
      );
      return { entryCount: 0 };
    }

    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          type: true,
          items: {
            select: {
              id: true,
              tastingPackId: true,
              packagePlan: true,
              packageSpecG: true,
              packageCount: true,
            },
          },
        },
      });
      if (!order) return { entryCount: 0 };
      if (
        order.type === 'TASTING_PACK' ||
        order.items.some((item) => item.tastingPackId !== null)
      ) {
        return { entryCount: 0 };
      }

      const zipBagId = await this.resolveFreshZipBagIngredientId(
        tx as any,
        state.ruleConfig,
      );
      if (!zipBagId) {
        this.logger.warn(
          `[Packaging] 未配置 20×30cm 鲜食自封袋，订单 ${orderId} 跳过自封袋扣减`,
        );
      }

      const aggregates = new Map<string, PendingRow>();
      const sourceId = `${orderId}:fresh-inner`;
      const bump = (ingredientId: string | null | undefined, quantity: number) => {
        if (!ingredientId || quantity <= 0) return;
        const key = `${sourceId}|${ingredientId}`;
        const existing = aggregates.get(key);
        if (existing) {
          existing.quantity += quantity;
        } else {
          aggregates.set(key, { ingredientId, sourceId, quantity });
        }
      };

      for (const item of order.items) {
        const rows = this.normalizeOrderItemPackageRows(item);
        for (const row of rows) {
          const tier = selectVacuumBagTier(
            state.ruleConfig.vacuumBagTiers,
            row.packageSpecG,
          );
          const bagId = await this.resolveVacuumBagIngredientId(
            row.packageSpecG,
            state.ruleConfig,
          );
          const zipCount = calcFreshZipAndLabelCount(
            row.packageCount,
            tier.bagsPerZipAndLabel,
          );
          const labelCount = zipCount * state.ruleConfig.freshLabelsPerZipBag;
          bump(bagId, row.packageCount);
          bump(zipBagId, zipCount);
          bump(state.defaultProductLabelId, labelCount);
        }
      }

      const rows = Array.from(aggregates.values()).map((row) => ({
        ingredientId: row.ingredientId,
        deltaG: -Math.abs(row.quantity),
        procurementSkuId: null,
        sourceType: InventorySourceType.PACKAGING_CONSUMPTION as any,
        sourceId: row.sourceId,
        sourceVersion: 1,
        costAmount: null,
        createdAt: new Date(),
      }));

      if (rows.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: rows,
          skipDuplicates: true,
        });
      }
      this.logger.log(
        `[Packaging] 鲜食订单 ${orderId} 完工扣内包装 ${rows.length} 行（操作人 ${actorId ?? 'unknown'}）`,
      );
      return { entryCount: rows.length };
    });
  }

  /**
   * 一票发货（合并/拆包）确认时扣减：
   * 1. 鲜食订单不再在发货时扣真空袋与产品标签（已前移至生产完工）；
   * 2. 试吃装订单在发货时扣 20×30cm 鲜食自封袋（每个食谱 1 个）；
   * 3. 每个包裹扣：泡沫箱 × 1 + 对应保温袋（可空，如 6 号箱不套）+ 冰袋 × 配置数量。
   */
  async consumePackagingForShipment(
    tx: Prisma.TransactionClient,
    input: { shipmentId: string; orderIds: string[] },
  ): Promise<{ entryCount: number }> {
    const state = await this.loadRuleState();
    if (!state.enabled || !state.ruleConfig.freshShippingEnabled) {
      this.logger.log(
        `[Packaging] 发货外包装扣减开关关闭，跳过发货 ${input.shipmentId}`,
      );
      return { entryCount: 0 };
    }

    const aggregates = new Map<string, PendingRow>();
    const bump = (
      sourceId: string,
      ingredientId: string | null | undefined,
      quantity: number,
    ) => {
      if (!ingredientId || quantity <= 0) return;
      const key = `${sourceId}|${ingredientId}`;
      const existing = aggregates.get(key);
      if (existing) {
        existing.quantity += quantity;
      } else {
        aggregates.set(key, { ingredientId, sourceId, quantity });
      }
    };

    // 1. 试吃装订单：发货时按「每个食谱 1 个」扣 20×30cm 鲜食自封袋
    if (input.orderIds.length > 0) {
      const tastingOrders = await tx.order.findMany({
        where: {
          id: { in: input.orderIds },
          OR: [
            { type: 'TASTING_PACK' as any },
            { items: { some: { tastingPackId: { not: null } } } },
          ],
        },
        select: { id: true },
      });

      if (tastingOrders.length > 0) {
        const zipBagId = await this.resolveFreshZipBagIngredientId(
          tx as any,
          state.ruleConfig,
        );
        if (!zipBagId) {
          this.logger.warn(
            `[Packaging] 未配置 20×30cm 鲜食自封袋，跳过发货 ${input.shipmentId} 的试吃装自封袋扣减`,
          );
        } else {
          for (const order of tastingOrders) {
            const recipeCount = await this.countTastingOrderRecipes(
              tx as any,
              order.id,
            );
            bump(
              `${input.shipmentId}:${order.id}:tasting-zip`,
              zipBagId,
              recipeCount,
            );
          }
        }
      }
    }

    // 2. 箱 / 保温袋 / 冰袋：按包裹扣（一个运单 = 一个箱子）
    const packages = await tx.orderShipmentPackage.findMany({
      where: { shipmentId: input.shipmentId },
      select: {
        id: true,
        boxIngredientId: true,
        thermalBagIngredientId: true,
      },
    });
    for (const pkg of packages) {
      if (!pkg.boxIngredientId) continue;
      const box = await tx.ingredient.findUnique({
        where: { id: pkg.boxIngredientId },
        select: { id: true, name: true, productModel: true },
      });
      if (!box) {
        this.logger.warn(
          `[Packaging] 包裹 ${pkg.id} 的箱型 ${pkg.boxIngredientId} 不存在，跳过`,
        );
        continue;
      }
      const { icePacks } = await this.packagingService.resolveBoxContainer(
        box as any,
        { boxPairings: state.ruleConfig.boxPairings },
      );
      const sourceId = `${input.shipmentId}:pkg:${pkg.id}`;
      bump(sourceId, box.id, 1);
      if (pkg.thermalBagIngredientId) {
        bump(sourceId, pkg.thermalBagIngredientId, 1);
      }
      bump(sourceId, state.defaultIcePackId, icePacks);
    }

    const rows = Array.from(aggregates.values()).map((row) => ({
      ingredientId: row.ingredientId,
      deltaG: -Math.abs(row.quantity),
      procurementSkuId: null,
      sourceType: InventorySourceType.PACKAGING_CONSUMPTION as any,
      sourceId: row.sourceId,
      sourceVersion: 1,
      costAmount: null,
      createdAt: new Date(),
    }));

    if (rows.length > 0) {
      await tx.inventoryLedgerEntry.createMany({
        data: rows,
        skipDuplicates: true,
      });
    }
    this.logger.log(
      `[Packaging] 发货 ${input.shipmentId} 扣包材 ${rows.length} 行`,
    );
    return { entryCount: rows.length };
  }

  /**
   * 鲜食 / 试吃装单笔发货确认时扣外包装（以及试吃装自封袋）。
   * 补齐以前「只有一票发货扣外包装、单笔发货漏扣」的缺口。
   */
  async consumeShippingPackagingForSingleOrder(
    orderId: string,
    opts: { boxIngredientId?: string | null; actorId?: string | null } = {},
  ): Promise<{ entryCount: number }> {
    const state = await this.loadRuleState();
    if (!state.enabled || !state.ruleConfig.freshShippingEnabled) {
      this.logger.log(
        `[Packaging] 发货外包装扣减开关关闭，跳过单笔发货 ${orderId}`,
      );
      return { entryCount: 0 };
    }

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        type: true,
        items: {
          select: {
            tastingPackId: true,
            quantityG: true,
            packagePlan: true,
            packageSpecG: true,
            packageCount: true,
          },
        },
      },
    });
    if (!order) return { entryCount: 0 };

    // 按分装明细或净重合计总食物克重，用来自动推荐箱型（若未手选）
    let totalWeightG = 0;
    for (const item of order.items) {
      const rows = this.normalizeOrderItemPackageRows(item);
      if (rows.length > 0) {
        totalWeightG += rows.reduce(
          (sum, row) => sum + row.packageSpecG * row.packageCount,
          0,
        );
      } else {
        totalWeightG += Math.max(0, Number(item.quantityG) || 0);
      }
    }

    const containers = await this.resolvePackageContainers(
      Math.max(1, totalWeightG),
      opts.boxIngredientId,
    );

    const isTasting =
      order.type === 'TASTING_PACK' ||
      order.items.some((item) => item.tastingPackId !== null);

    return this.prisma.$transaction(async (tx) => {
      const aggregates = new Map<string, PendingRow>();
      const bump = (
        sourceId: string,
        ingredientId: string | null | undefined,
        quantity: number,
      ) => {
        if (!ingredientId || quantity <= 0) return;
        const key = `${sourceId}|${ingredientId}`;
        const existing = aggregates.get(key);
        if (existing) {
          existing.quantity += quantity;
        } else {
          aggregates.set(key, { ingredientId, sourceId, quantity });
        }
      };

      const pkgSourceId = `single-ship:${orderId}`;
      for (const container of containers) {
        bump(pkgSourceId, container.boxIngredientId, 1);
        if (container.thermalBagIngredientId) {
          bump(pkgSourceId, container.thermalBagIngredientId, 1);
        }
        bump(pkgSourceId, state.defaultIcePackId, container.icePacks);
      }

      if (isTasting) {
        const zipBagId = await this.resolveFreshZipBagIngredientId(
          tx as any,
          state.ruleConfig,
        );
        if (zipBagId) {
          const recipeCount = await this.countTastingOrderRecipes(
            tx as any,
            orderId,
          );
          bump(`single-ship:${orderId}:tasting-zip`, zipBagId, recipeCount);
        } else {
          this.logger.warn(
            `[Packaging] 未配置 20×30cm 鲜食自封袋，跳过单笔发货 ${orderId} 的试吃装自封袋扣减`,
          );
        }
      }

      const rows = Array.from(aggregates.values()).map((row) => ({
        ingredientId: row.ingredientId,
        deltaG: -Math.abs(row.quantity),
        procurementSkuId: null,
        sourceType: InventorySourceType.PACKAGING_CONSUMPTION as any,
        sourceId: row.sourceId,
        sourceVersion: 1,
        costAmount: null,
        createdAt: new Date(),
      }));

      if (rows.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: rows,
          skipDuplicates: true,
        });
      }
      this.logger.log(
        `[Packaging] 单笔发货 ${orderId} 扣包材 ${rows.length} 行（操作人 ${opts.actorId ?? 'unknown'}）`,
      );
      return { entryCount: rows.length };
    });
  }

  /**
   * 决定一个包裹（可能超重拆多箱）用什么箱、配什么保温袋（可为 null，如 6 号箱不套保温袋）及冰袋数。
   * 没传箱型就按总重推荐全部箱子；传了箱型就按指定单个泡沫箱计算。
   */
  async resolvePackageContainers(
    weightG: number,
    boxIngredientId?: string | null,
  ): Promise<
    Array<{
      boxIngredientId: string;
      thermalBagIngredientId: string | null;
      icePacks: number;
    }>
  > {
    const state = await this.loadRuleState();

    if (boxIngredientId) {
      const box = await this.prisma.ingredient.findUnique({
        where: { id: boxIngredientId },
        select: { id: true, name: true, type: true, productModel: true },
      });
      if (!box || box.type !== 'PACKAGING' || !box.name.includes('泡沫箱')) {
        throw new BadRequestException('箱型必须是泡沫箱原料');
      }
      const resolved = await this.packagingService.resolveBoxContainer(
        box as any,
        { boxPairings: state.ruleConfig.boxPairings },
      );
      return [
        {
          boxIngredientId: box.id,
          thermalBagIngredientId: resolved.thermalBagIngredientId,
          icePacks: resolved.icePacks,
        },
      ];
    }

    const containers =
      await this.packagingService.calculateShippingContainers(weightG);
    if (!containers || containers.length === 0) {
      throw new BadRequestException('算不出合适的箱型');
    }
    return containers.map((item) => {
      const paired = state.ruleConfig.boxPairings.find(
        (row) => row.boxIngredientId === item.boxItem.id,
      );
      if (paired) {
        return {
          boxIngredientId: item.boxItem.id,
          thermalBagIngredientId: paired.thermalBagIngredientId,
          icePacks: paired.icePacks,
        };
      }
      return {
        boxIngredientId: item.boxItem.id,
        thermalBagIngredientId: item.thermalItem?.id ?? null,
        icePacks: item.icePacks,
      };
    });
  }

  async resolvePackageContainer(
    weightG: number,
    boxIngredientId?: string | null,
  ): Promise<{
    boxIngredientId: string;
    thermalBagIngredientId: string | null;
    icePacks: number;
  }> {
    const containers = await this.resolvePackageContainers(
      weightG,
      boxIngredientId,
    );
    return containers[0];
  }

  /**
   * 试吃装备货锅完工时扣内包装：食品真空袋 + 产品标签（每袋 1 张，不扣自封袋）。
   * 数量优先按实际产出袋数（actualBags），没传则按计划分装袋数。
   */
  async consumeForPackagingUnit(
    unit: {
      id: string;
      stockPortionPlan?: { packageSpecG: number; packageCount: number } | null;
      sourceOrderItemIds?: string[];
    },
    actorId?: string,
    options?: { actualBags?: number | null },
  ): Promise<{ entryCount: number }> {
    if (!unit.stockPortionPlan) return { entryCount: 0 };
    if ((unit.sourceOrderItemIds || []).length > 0) return { entryCount: 0 };

    const state = await this.loadRuleState();
    if (!state.enabled || !state.ruleConfig.freshProductionEnabled) {
      this.logger.log(
        `[Packaging] 生产完工内包装扣减开关关闭，跳过备货锅 ${unit.id}`,
      );
      return { entryCount: 0 };
    }

    const actualBags =
      typeof options?.actualBags === 'number' &&
      Number.isFinite(options.actualBags) &&
      options.actualBags >= 1
        ? Math.floor(options.actualBags)
        : null;
    const count =
      actualBags ?? Math.floor(Number(unit.stockPortionPlan.packageCount || 0));
    if (count <= 0) return { entryCount: 0 };

    return this.prisma.$transaction(async (tx) => {
      const bagId = await this.resolveVacuumBagIngredientId(
        unit.stockPortionPlan!.packageSpecG,
        state.ruleConfig,
      );
      const rows = [
        { ingredientId: bagId, quantity: count },
        { ingredientId: state.defaultProductLabelId, quantity: count },
      ]
        .filter((row) => row.quantity > 0)
        .map((row) => ({
          ingredientId: row.ingredientId,
          deltaG: -Math.abs(row.quantity),
          procurementSkuId: null,
          sourceType: InventorySourceType.PACKAGING_CONSUMPTION as any,
          sourceId: `${unit.id}:stock`,
          sourceVersion: 1,
          costAmount: null,
          createdAt: new Date(),
        }));

      if (rows.length > 0) {
        await tx.inventoryLedgerEntry.createMany({
          data: rows,
          skipDuplicates: true,
        });
      }
      this.logger.log(
        `[Packaging] 试吃备货锅 ${unit.id} 扣包材 ${rows.length} 行（${count} 袋，操作人 ${actorId ?? 'unknown'}）`,
      );
      return { entryCount: rows.length };
    });
  }
}
