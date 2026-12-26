/**
 * Packaging Service
 * Domain service for calculating packaging costs and selecting appropriate packaging materials
 */

import { Injectable, Inject, NotFoundException } from '@nestjs/common';
import { Ingredient } from '../ingredient';
import type { IngredientRepository } from '../ingredient';
import { IngredientType } from '../ingredient/enums';
import { INGREDIENT_REPOSITORY } from '../../application/ingredient/ingredient.service';
import {
  normalizePackagePlan,
  summarizePackagePlan,
  type OrderPackagePlanItem,
} from '../order';
import {
  calcFreshZipAndLabelCount,
  normalizePackagingDeductionConfig,
  selectVacuumBagTier,
  type PackagingDeductionConfig,
} from '../../application/config/packaging-deduction-config';

export interface ShippingContainer {
  boxItem: Ingredient;
  thermalItem: Ingredient | null;
  icePacks: number;
  /** 本箱实际装入的鲜食净重（g），用于按箱计算冷链首重与续重 */
  allocatedFoodWeightG?: number;
}

export interface PackagingCostOptions {
  /** 订单场景：鲜食（默认）或试吃装 */
  mode?: 'FRESH' | 'TASTING';
  /** 后台「包材自动扣减规则」配置；未传时按默认规则兜底 */
  ruleConfig?: PackagingDeductionConfig | unknown;
  /** 全局默认冰袋原料 ID */
  icePackId?: string | null;
  /**
   * 鲜食多食谱合单时，按「每道菜 × 每种规格」独立分组计算自封袋与标签（分别向上取整），
   * 保证算价与生产完工扣减口径 100% 一致。
   */
  recipePackageGroups?: OrderPackagePlanItem[][];
  /** 试吃装包含的食谱道数（每道菜 1 个 20×30cm 鲜食自封袋） */
  tastingRecipeCount?: number;
}

export interface PackagingCost {
  cost: number;
  weightG: number;
  /** 按实际泡沫箱逐箱汇总的含食物+内包材+外箱冰袋毛重（g），与 shippingContainers 一一对应 */
  parcelWeightsG?: number[];
  breakdown: {
    perPackConsumables: {
      vacuumBagName: string;
      vacuumBagSpec: string; // 真空袋规格
      zipBagName?: string; // 20×30cm 鲜食自封袋名称
      zipBagSpec?: string; // 20×30cm 鲜食自封袋规格
      labelName: string;
      labelSpec: string; // 标签规格
      vacuumBagCostPerPack: number; // 真空袋每袋成本
      zipBagUnitCost?: number; // 鲜食自封袋单价
      labelCostPerPack: number; // 标签分摊每袋成本（按实际总标签费 ÷ 总袋数）
      costPerPack: number; // 每袋总成本（含真空袋、自封袋与标签分摊）
      weightPerPack: number;
      vacuumBagTotalCost?: number;
      zipBagTotalCost?: number;
      labelTotalCost?: number;
      totalCost?: number;
      vacuumBagsCount?: number;
      zipBagsCount?: number;
      labelsCount?: number;
      /** 多食谱合单时，按 recipePackageGroups 顺序返回每道菜精确归属的内包装成本 */
      groupInnerCosts?: number[];
      calculation?: string;
      packageRows?: Array<{
        packageSpecG: number;
        packageCount: number;
        vacuumBagName: string;
        vacuumBagSpec: string;
        vacuumBagCostPerPack: number;
        vacuumBagTotalCost: number;
        zipBagsCount?: number;
        zipBagTotalCost?: number;
        labelsCount?: number;
        labelCostPerPack: number;
        labelTotalCost: number;
        totalCost: number;
        weightG: number;
      }>;
    };
    shippingContainers: Array<{
      boxName: string;
      boxSpec: string; // 泡沫箱规格
      thermalBagName: string;
      thermalBagSpec: string; // 保温袋规格
      icePacks: number;
      cost: number;
      weight: number;
      /** 本箱装入的鲜食净重（g） */
      allocatedFoodWeightG?: number;
      /** 本箱含食物、内包材分摊与泡沫箱/保温袋/冰袋的包裹毛重（g） */
      parcelGrossWeightG?: number;
    }>;
  };
}

export const ICE_PACK_INGREDIENT_ID =
  '1e3d5990-e553-44fb-8bb9-6144593b6899';

/** 箱号 → 冰袋个数；4 号 3 个、3 号 5 个、6 号 2 个，其它按 3 个兜底。 */
export const ICE_PACKS_BY_BOX_NUMBER: Record<string, number> = {
  '4': 3,
  '3': 5,
  '6': 2,
};

interface GlobalConfig {
  defaultProductLabelId: string;
  defaultIcePackId: string;
}

/**
 * 默认产品标签原料 id（历史写死值，2026-11-06 抽成常量）。
 *
 * 只有后台 `global_config.default_product_label_id` 为空时才会用到它，
 * 目的是让「什么都没配」时的行为和改造前完全一致。
 */
export const DEFAULT_PRODUCT_LABEL_INGREDIENT_ID =
  '22831322-3463-49c7-8346-f5cc14277943';

function extractBoxNumber(
  item: Pick<Ingredient, 'name' | 'productModel'>,
): string {
  const combined = `${item.productModel || ''} ${item.name || ''}`;
  const match = combined.match(/(\d+)\s*号/);
  return match ? match[1] : '';
}

function matchesThermalBagForBoxNumber(
  bag: Pick<Ingredient, 'name' | 'productModel'>,
  boxNum: string,
): boolean {
  if (!boxNum) return false;
  return `${bag.productModel || ''} ${bag.name || ''}`.includes(
    `适配${boxNum}号`,
  );
}

@Injectable()
export class PackagingService {
  constructor(
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepo: IngredientRepository,
  ) {}

  /**
   * Select appropriate vacuum bag based on pack weight
   * Matching rules:
   * - < 70g: 10×15cm
   * - 70-120g: 12×17cm
   * - 120-200g: 15×20cm
   * - > 200g: 20×25cm
   */
  async selectVacuumBag(packSpecG: number): Promise<Ingredient> {
    // Query all packaging materials and filter for vacuum bags
    const allPackaging = await this.ingredientRepo.findByType(
      IngredientType.PACKAGING,
    );
    const bags = allPackaging
      .filter((item) => item.name.includes('食品真空袋'))
      .sort((a, b) => (a.weightG || 0) - (b.weightG || 0));

    if (bags.length < 4) {
      throw new NotFoundException(
        'Insufficient vacuum bag SKUs in database. Expected 4 different sizes.',
      );
    }

    // Match by weight range
    if (packSpecG < 70) return bags[0]; // 10×15cm
    if (packSpecG < 120) return bags[1]; // 12×17cm
    if (packSpecG < 200) return bags[2]; // 15×20cm
    return bags[3]; // 20×25cm
  }

  /**
   * Calculate shipping containers using greedy bin packing algorithm
   * Dynamically queries foam boxes from database
   */
  /**
   * 给发货时手选的箱型配对应的保温袋和冰袋数。
   * - 优先读全局配置里的 `boxPairings`（允许不套保温袋，例如 6 号箱）；
   * - 未在 `boxPairings` 中配置时：6 号箱默认不套保温袋 + 2 个冰袋，
   *   其它箱型按「适配X号」匹配保温袋（找不到直接抛错——宁可不发，也不扣一半）。
   */
  async resolveBoxContainer(
    box: Ingredient,
    options?: {
      boxPairings?: Array<{
        boxIngredientId: string;
        thermalBagIngredientId: string | null;
        icePacks: number;
      }>;
    },
  ): Promise<{
    thermalBag: Ingredient | null;
    thermalBagIngredientId: string | null;
    icePacks: number;
  }> {
    const pairing = options?.boxPairings?.find(
      (row) => row.boxIngredientId === box.id,
    );
    if (pairing) {
      let thermalBag: Ingredient | null = null;
      if (pairing.thermalBagIngredientId) {
        thermalBag = await this.ingredientRepo.findById(
          pairing.thermalBagIngredientId,
        );
      }
      return {
        thermalBag,
        thermalBagIngredientId: pairing.thermalBagIngredientId,
        icePacks: Math.max(0, Math.floor(Number(pairing.icePacks) || 0)),
      };
    }

    const boxNum = extractBoxNumber(box);

    // 6 号泡沫箱默认不套保温袋，配 2 个冰袋
    if (boxNum === '6') {
      return {
        thermalBag: null,
        thermalBagIngredientId: null,
        icePacks: ICE_PACKS_BY_BOX_NUMBER['6'] ?? 2,
      };
    }

    const allPackaging = await this.ingredientRepo.findByType(
      IngredientType.PACKAGING,
    );
    const thermalBags = allPackaging.filter((item) =>
      item.name.includes('保温袋'),
    );
    const thermalBag = thermalBags.find((item) =>
      matchesThermalBagForBoxNumber(item, boxNum),
    );
    if (!thermalBag) {
      throw new NotFoundException(
        `箱型「${box.name}」找不到匹配的保温袋（适配${boxNum}号）`,
      );
    }

    return {
      thermalBag,
      thermalBagIngredientId: thermalBag.id,
      icePacks: ICE_PACKS_BY_BOX_NUMBER[boxNum] ?? 3,
    };
  }

  private selectVacuumBagFromCatalog(
    allPackaging: Ingredient[],
    packSpecG: number,
    ruleConfig?: PackagingDeductionConfig | null,
  ): { bag: Ingredient; bagsPerZipAndLabel: number } {
    const tier = selectVacuumBagTier(
      ruleConfig?.vacuumBagTiers ?? [],
      packSpecG,
    );
    if (tier.vacuumBagIngredientId) {
      const configured = allPackaging.find(
        (item) => item.id === tier.vacuumBagIngredientId,
      );
      if (configured) {
        return {
          bag: configured,
          bagsPerZipAndLabel: tier.bagsPerZipAndLabel,
        };
      }
    }

    const bags = allPackaging
      .filter((item) => item.name.includes('食品真空袋'))
      .sort((a, b) => (a.weightG || 0) - (b.weightG || 0));

    if (bags.length < 4) {
      throw new NotFoundException(
        'Insufficient vacuum bag SKUs in database. Expected 4 different sizes.',
      );
    }

    let selected: Ingredient;
    if (packSpecG < 70) selected = bags[0];
    else if (packSpecG < 120) selected = bags[1];
    else if (packSpecG < 200) selected = bags[2];
    else selected = bags[3];

    return {
      bag: selected,
      bagsPerZipAndLabel: tier.bagsPerZipAndLabel,
    };
  }

  private resolveFreshZipBagFromCatalog(
    allPackaging: Ingredient[],
    ruleConfig?: PackagingDeductionConfig | null,
  ): Ingredient | null {
    if (ruleConfig?.freshZipBagIngredientId) {
      const configured = allPackaging.find(
        (item) => item.id === ruleConfig.freshZipBagIngredientId,
      );
      if (configured) return configured;
    }

    const candidates = allPackaging.filter((item) =>
      item.name.includes('自封袋'),
    );
    const norm = (s: string) => s.toLowerCase().replace(/[×xX＊]/g, '*');
    const byDim = candidates.find((item) => {
      const text = norm(`${item.name} ${item.productModel || ''}`);
      return /(?:^|[^0-9])(20\*30|30\*20)(?:[^0-9]|$)/.test(text);
    });
    if (byDim) return byDim;
    return candidates.find((item) => item.name.includes('鲜食')) ?? null;
  }

  async calculateShippingContainers(
    foodWeightG: number,
    options?: {
      ruleConfig?: PackagingDeductionConfig | unknown;
      icePackId?: string | null;
      mode?: 'FRESH' | 'TASTING';
    },
  ): Promise<ShippingContainer[]> {
    const allPackaging = await this.ingredientRepo.findByType(
      IngredientType.PACKAGING,
    );
    const ruleConfig = options?.ruleConfig
      ? normalizePackagingDeductionConfig(options.ruleConfig)
      : null;

    const thermalBags = allPackaging.filter((item) =>
      item.name.includes('保温袋'),
    );

    const byId = new Map(allPackaging.map((item) => [item.id, item]));
    const configuredCandidates: Array<{
      boxItem: Ingredient;
      thermalItem: Ingredient;
      icePacks: number;
    }> = [];

    if (ruleConfig && ruleConfig.boxPairings.length > 0) {
      for (const pairing of ruleConfig.boxPairings) {
        if (!pairing.thermalBagIngredientId) continue; // 排除不套保温袋的补剂箱（如 6 号箱）
        const boxItem = byId.get(pairing.boxIngredientId);
        const thermalItem = byId.get(pairing.thermalBagIngredientId);
        if (!boxItem || !thermalItem) continue;
        if (extractBoxNumber(boxItem) === '6') continue;
        configuredCandidates.push({
          boxItem,
          thermalItem,
          icePacks: Math.max(0, Math.floor(Number(pairing.icePacks) || 0)),
        });
      }
      configuredCandidates.sort(
        (a, b) => (a.boxItem.maxCapacityG || 0) - (b.boxItem.maxCapacityG || 0),
      );
    }

    const fallbackCandidates =
      configuredCandidates.length > 0
        ? []
        : allPackaging
            .filter((item) => item.name.includes('泡沫箱'))
            .map((item) => {
              const boxNum = extractBoxNumber(item);
              if (boxNum === '6' || !boxNum) return null;
              const thermalItem = thermalBags.find((bag) =>
                matchesThermalBagForBoxNumber(bag, boxNum),
              );
              if (!thermalItem) return null;
              return {
                boxItem: item,
                thermalItem,
                icePacks: ICE_PACKS_BY_BOX_NUMBER[boxNum] ?? 3,
              };
            })
            .filter(
              (
                entry,
              ): entry is {
                boxItem: Ingredient;
                thermalItem: Ingredient;
                icePacks: number;
              } => entry !== null,
            )
            .sort(
              (a, b) =>
                (a.boxItem.maxCapacityG || 0) - (b.boxItem.maxCapacityG || 0),
            );

    const candidates =
      configuredCandidates.length > 0
        ? configuredCandidates
        : fallbackCandidates;

    if (candidates.length === 0) {
      throw new NotFoundException('No foam box SKUs found in database');
    }

    const icePackId = options?.icePackId || ICE_PACK_INGREDIENT_ID;
    const ice = await this.ingredientRepo.findById(icePackId);
    if (!ice) {
      throw new NotFoundException('Ice pack not found');
    }

    const containers: ShippingContainer[] = [];
    let remainingWeight = foodWeightG;
    let iteration = 0;

    console.log('[PackagingService] Starting bin packing algorithm:', {
      foodWeightG,
      mode: options?.mode ?? 'FRESH',
      boxesAvailable: candidates.map((c) => ({
        name: c.boxItem.name,
        model: c.boxItem.productModel,
        capacityG: c.boxItem.maxCapacityG,
        icePacks: c.icePacks,
      })),
    });

    while (remainingWeight > 0) {
      iteration++;
      console.log(
        `[PackagingService] Iteration ${iteration}: remainingWeight = ${remainingWeight}g`,
      );

      // 试吃装若在 4 号箱容量范围内，优先匹配 4 号泡沫箱（+ 配套保温袋 + 3 冰袋）
      let selected =
        options?.mode === 'TASTING'
          ? candidates.find(
              (c) =>
                extractBoxNumber(c.boxItem) === '4' &&
                (!c.boxItem.maxCapacityG ||
                  c.boxItem.maxCapacityG >= remainingWeight),
            )
          : undefined;

      if (!selected) {
        selected =
          candidates.find(
            (c) =>
              c.boxItem.maxCapacityG &&
              c.boxItem.maxCapacityG >= remainingWeight,
          ) || candidates[candidates.length - 1];
      }

      const boxCapacity = selected.boxItem.maxCapacityG || remainingWeight;
      const allocatedFoodWeightG = Math.min(remainingWeight, boxCapacity);

      console.log(
        `[PackagingService] Selected box: ${selected.boxItem.name} (${selected.boxItem.productModel || '-'}, capacity: ${selected.boxItem.maxCapacityG}g, allocated: ${allocatedFoodWeightG}g, icePacks: ${selected.icePacks})`,
      );

      containers.push({
        boxItem: selected.boxItem,
        thermalItem: selected.thermalItem,
        icePacks: selected.icePacks,
        allocatedFoodWeightG,
      });

      remainingWeight -= allocatedFoodWeightG;
      console.log(
        `[PackagingService] After packing: remainingWeight = ${remainingWeight}g`,
      );
    }

    return containers;
  }

  async calculatePackagingCostForPlan(
    packagePlanInput: OrderPackagePlanItem[],
    totalFoodWeightG: number,
    /**
     * 产品标签原料 id（2026-11-06）。后台 `global_config.default_product_label_id`
     * 一直存在但以前**没被读过** —— 代码里写死了一个 UUID，换标签就得改代码。
     * 传了就用配置值，没传（且配置为空）继续用原来的默认值，行为不变。
     */
    productLabelId?: string | null,
    options?: PackagingCostOptions,
  ): Promise<PackagingCost> {
    const mode = options?.mode ?? 'FRESH';
    const ruleConfig = normalizePackagingDeductionConfig(options?.ruleConfig);
    const packagePlan = normalizePackagePlan(packagePlanInput);
    const summary = summarizePackagePlan(packagePlan);
    const allPackaging = await this.ingredientRepo.findByType(
      IngredientType.PACKAGING,
    );

    const effectiveLabelId =
      productLabelId || DEFAULT_PRODUCT_LABEL_INGREDIENT_ID;
    const productLabel =
      (await this.ingredientRepo.findById(effectiveLabelId)) ??
      allPackaging.find((item) => item.id === effectiveLabelId) ??
      null;

    if (!productLabel) {
      throw new NotFoundException(
        `产品标签原料不存在：${effectiveLabelId}（请到全局配置里指定「默认产品标签」）`,
      );
    }

    const zipBag = this.resolveFreshZipBagFromCatalog(allPackaging, ruleConfig);
    const zipBagUnitCost = zipBag ? zipBag.getUnitCost() : 0;
    const zipBagWeightG = zipBag?.weightG || 0;
    const labelUnitCost = productLabel.getUnitCost();
    const labelWeightG = productLabel.weightG || 0;

    let cost = 0;
    let weight = 0;
    let vacuumBagTotalCost = 0;
    let zipBagTotalCost = 0;
    let labelTotalCost = 0;
    let totalZipBagsCount = 0;
    let totalLabelsCount = 0;
    let perPackWeightTotal = 0;

    const packageRows: NonNullable<
      PackagingCost['breakdown']['perPackConsumables']['packageRows']
    > = [];
    let groupInnerCosts: number[] | undefined;

    if (mode === 'TASTING') {
      // 试吃装新规则（2026-12-21）：
      // - 真空袋：每袋 1 个
      // - 70×100mm 产品标签：每袋 1 张（备货锅完工时扣）
      // - 20×30cm 鲜食自封袋：每个食谱 1 个（发货时扣）
      const recipeCount = Math.max(
        0,
        Math.floor(
          Number(options?.tastingRecipeCount ?? packagePlan.length) || 0,
        ),
      );
      totalZipBagsCount = zipBag ? recipeCount : 0;
      zipBagTotalCost = totalZipBagsCount * zipBagUnitCost;
      const totalZipWeight = totalZipBagsCount * zipBagWeightG;

      for (const row of packagePlan) {
        const { bag: vacuumBag } = this.selectVacuumBagFromCatalog(
          allPackaging,
          row.packageSpecG,
          ruleConfig,
        );
        const vacuumBagCostPerPack = vacuumBag.getUnitCost();
        const rowVacuumBagTotalCost = row.packageCount * vacuumBagCostPerPack;
        const rowLabelsCount = row.packageCount;
        const rowLabelTotalCost = rowLabelsCount * labelUnitCost;
        const rowWeight =
          row.packageCount * ((vacuumBag.weightG || 0) + labelWeightG);

        vacuumBagTotalCost += rowVacuumBagTotalCost;
        totalLabelsCount += rowLabelsCount;
        labelTotalCost += rowLabelTotalCost;
        perPackWeightTotal += rowWeight;

        packageRows.push({
          packageSpecG: row.packageSpecG,
          packageCount: row.packageCount,
          vacuumBagName: vacuumBag.name,
          vacuumBagSpec: vacuumBag.productModel || vacuumBag.name,
          vacuumBagCostPerPack,
          vacuumBagTotalCost: rowVacuumBagTotalCost,
          labelsCount: rowLabelsCount,
          labelCostPerPack: labelUnitCost,
          labelTotalCost: rowLabelTotalCost,
          totalCost: rowVacuumBagTotalCost + rowLabelTotalCost,
          weightG: rowWeight,
        });
      }

      perPackWeightTotal += totalZipWeight;
      cost += vacuumBagTotalCost + zipBagTotalCost + labelTotalCost;
      weight += perPackWeightTotal;
    } else {
      // 鲜食订单新规则（2026-12-21）：
      // - 真空袋：按每道菜 × 每种规格克数选档，按袋数算
      // - 20×30cm 鲜食自封袋：按「每道菜 × 每种规格」分别向上取整（每 20/10/5/3 袋 1 个）
      // - 70×100mm 产品标签：每个自封袋 × freshLabelsPerZipBag（默认 1 张）
      const groups: OrderPackagePlanItem[][] =
        options?.recipePackageGroups && options.recipePackageGroups.length > 0
          ? options.recipePackageGroups.map((g) => normalizePackagePlan(g))
          : [packagePlan];

      const perGroupCosts: number[] = [];
      const aggregatedRows = new Map<
        number,
        {
          packageSpecG: number;
          packageCount: number;
          vacuumBagName: string;
          vacuumBagSpec: string;
          vacuumBagCostPerPack: number;
          vacuumBagTotalCost: number;
          zipBagsCount: number;
          zipBagTotalCost: number;
          labelsCount: number;
          labelTotalCost: number;
          totalCost: number;
          weightG: number;
        }
      >();

      for (const groupRows of groups) {
        let groupCost = 0;
        for (const row of groupRows) {
          const { bag: vacuumBag, bagsPerZipAndLabel } =
            this.selectVacuumBagFromCatalog(
              allPackaging,
              row.packageSpecG,
              ruleConfig,
            );
          const vacuumBagCostPerPack = vacuumBag.getUnitCost();
          const rowVacuumBagTotalCost = row.packageCount * vacuumBagCostPerPack;
          const rowZipBagsCount = calcFreshZipAndLabelCount(
            row.packageCount,
            bagsPerZipAndLabel,
          );
          const effectiveRowZipBagsCount = zipBag ? rowZipBagsCount : 0;
          const rowZipBagTotalCost = effectiveRowZipBagsCount * zipBagUnitCost;
          const rowLabelsCount =
            rowZipBagsCount * ruleConfig.freshLabelsPerZipBag;
          const rowLabelTotalCost = rowLabelsCount * labelUnitCost;
          const rowTotalCost =
            rowVacuumBagTotalCost + rowZipBagTotalCost + rowLabelTotalCost;
          const rowWeight =
            row.packageCount * (vacuumBag.weightG || 0) +
            effectiveRowZipBagsCount * zipBagWeightG +
            rowLabelsCount * labelWeightG;

          vacuumBagTotalCost += rowVacuumBagTotalCost;
          totalZipBagsCount += effectiveRowZipBagsCount;
          zipBagTotalCost += rowZipBagTotalCost;
          totalLabelsCount += rowLabelsCount;
          labelTotalCost += rowLabelTotalCost;
          perPackWeightTotal += rowWeight;
          groupCost += rowTotalCost;

          const existing = aggregatedRows.get(row.packageSpecG);
          if (existing) {
            existing.packageCount += row.packageCount;
            existing.vacuumBagTotalCost += rowVacuumBagTotalCost;
            existing.zipBagsCount += effectiveRowZipBagsCount;
            existing.zipBagTotalCost += rowZipBagTotalCost;
            existing.labelsCount += rowLabelsCount;
            existing.labelTotalCost += rowLabelTotalCost;
            existing.totalCost += rowTotalCost;
            existing.weightG += rowWeight;
          } else {
            aggregatedRows.set(row.packageSpecG, {
              packageSpecG: row.packageSpecG,
              packageCount: row.packageCount,
              vacuumBagName: vacuumBag.name,
              vacuumBagSpec: vacuumBag.productModel || vacuumBag.name,
              vacuumBagCostPerPack,
              vacuumBagTotalCost: rowVacuumBagTotalCost,
              zipBagsCount: effectiveRowZipBagsCount,
              zipBagTotalCost: rowZipBagTotalCost,
              labelsCount: rowLabelsCount,
              labelTotalCost: rowLabelTotalCost,
              totalCost: rowTotalCost,
              weightG: rowWeight,
            });
          }
        }
        perGroupCosts.push(groupCost);
      }

      if (options?.recipePackageGroups && options.recipePackageGroups.length > 0) {
        groupInnerCosts = perGroupCosts;
      }

      for (const row of aggregatedRows.values()) {
        packageRows.push({
          packageSpecG: row.packageSpecG,
          packageCount: row.packageCount,
          vacuumBagName: row.vacuumBagName,
          vacuumBagSpec: row.vacuumBagSpec,
          vacuumBagCostPerPack: row.vacuumBagCostPerPack,
          vacuumBagTotalCost: row.vacuumBagTotalCost,
          zipBagsCount: row.zipBagsCount,
          zipBagTotalCost: row.zipBagTotalCost,
          labelsCount: row.labelsCount,
          labelCostPerPack:
            row.packageCount > 0 ? row.labelTotalCost / row.packageCount : 0,
          labelTotalCost: row.labelTotalCost,
          totalCost: row.totalCost,
          weightG: row.weightG,
        });
      }

      cost += vacuumBagTotalCost + zipBagTotalCost + labelTotalCost;
      weight += perPackWeightTotal;
    }

    const icePackId = options?.icePackId || ICE_PACK_INGREDIENT_ID;
    const containers = await this.calculateShippingContainers(totalFoodWeightG, {
      ruleConfig,
      icePackId,
      mode,
    });
    const ice =
      (await this.ingredientRepo.findById(icePackId)) ??
      allPackaging.find((item) => item.id === icePackId) ??
      null;

    if (!ice) {
      throw new NotFoundException('Ice pack not found');
    }

    const shippingContainersBreakdown = [];
    const parcelWeightsG: number[] = [];

    for (const c of containers) {
      const boxCost = c.boxItem.getUnitCost();
      const bagCost = c.thermalItem ? c.thermalItem.getUnitCost() : 0;
      const iceCost = c.icePacks * ice.getUnitCost();

      const containerCost = boxCost + bagCost + iceCost;
      cost += containerCost;

      const boxWeight = c.boxItem.weightG || 0;
      const bagWeight = c.thermalItem?.weightG || 0;
      const iceWeight = c.icePacks * (ice.weightG || 0);

      const containerWeight = boxWeight + bagWeight + iceWeight;
      weight += containerWeight;

      const allocatedFoodWeightG =
        c.allocatedFoodWeightG ??
        (containers.length > 0 ? totalFoodWeightG / containers.length : totalFoodWeightG);
      const innerPackWeightShareG =
        totalFoodWeightG > 0
          ? perPackWeightTotal * (allocatedFoodWeightG / totalFoodWeightG)
          : containers.length > 0
            ? perPackWeightTotal / containers.length
            : perPackWeightTotal;
      const parcelGrossWeightG =
        Math.round(
          (allocatedFoodWeightG + innerPackWeightShareG + containerWeight) * 100,
        ) / 100;
      parcelWeightsG.push(parcelGrossWeightG);

      shippingContainersBreakdown.push({
        boxName: c.boxItem.name,
        boxSpec: c.boxItem.maxCapacityG
          ? `容量${(c.boxItem.maxCapacityG / 1000).toFixed(1)}kg`
          : c.boxItem.productModel || c.boxItem.name,
        thermalBagName: c.thermalItem?.name ?? '无保温袋',
        thermalBagSpec:
          c.thermalItem?.productModel || c.thermalItem?.name || '无',
        icePacks: c.icePacks,
        cost: containerCost,
        weight: containerWeight,
        allocatedFoodWeightG,
        parcelGrossWeightG,
      });
    }

    const firstRow = packageRows[0]!;
    const hasMultipleSpecs = packageRows.length > 1;
    const totalPerPackCost =
      vacuumBagTotalCost + zipBagTotalCost + labelTotalCost;
    const averageVacuumBagCostPerPack =
      vacuumBagTotalCost / summary.totalPackageCount;
    const averageLabelCostPerPack = labelTotalCost / summary.totalPackageCount;

    const parts = [
      `真空袋${summary.totalPackageCount}个`,
      ...(totalZipBagsCount > 0 ? [`自封袋${totalZipBagsCount}个`] : []),
      `标签${totalLabelsCount}张`,
    ];

    console.log('[PackagingService] Package plan consumables:', {
      mode,
      packagePlan,
      totalPacks: summary.totalPackageCount,
      totalZipBagsCount,
      totalLabelsCount,
      totalFoodWeightG,
      vacuumBagTotalCost,
      zipBagTotalCost,
      labelTotalCost,
      totalPerPackCost,
    });

    return {
      cost,
      weightG: weight,
      parcelWeightsG,
      breakdown: {
        perPackConsumables: {
          vacuumBagName: hasMultipleSpecs
            ? '多规格食品真空袋'
            : firstRow.vacuumBagName,
          vacuumBagSpec: hasMultipleSpecs
            ? summary.packageSpecSummary
            : firstRow.vacuumBagSpec,
          ...(zipBag
            ? {
                zipBagName: zipBag.name,
                zipBagSpec: zipBag.productModel || zipBag.name,
                zipBagUnitCost,
              }
            : {}),
          labelName: productLabel.name,
          labelSpec: productLabel.productModel || productLabel.name,
          vacuumBagCostPerPack: averageVacuumBagCostPerPack,
          labelCostPerPack: averageLabelCostPerPack,
          costPerPack: totalPerPackCost / summary.totalPackageCount,
          weightPerPack: perPackWeightTotal / summary.totalPackageCount,
          vacuumBagTotalCost,
          zipBagTotalCost,
          labelTotalCost,
          totalCost: totalPerPackCost,
          vacuumBagsCount: summary.totalPackageCount,
          zipBagsCount: totalZipBagsCount,
          labelsCount: totalLabelsCount,
          ...(groupInnerCosts ? { groupInnerCosts } : {}),
          calculation: `${summary.packageSpecSummary}（${parts.join(' + ')}）= ¥${totalPerPackCost.toFixed(2)}`,
          packageRows,
        },
        shippingContainers: shippingContainersBreakdown,
      },
    };
  }

  /**
   * Calculate total packaging cost (legacy single-spec wrapper)
   * Delegates to calculatePackagingCostForPlan so all rules stay in sync.
   */
  async calculatePackagingCost(
    totalPacks: number,
    singlePackSpecG: number,
    totalFoodWeightG: number,
    productLabelId?: string | null,
    options?: PackagingCostOptions,
  ): Promise<PackagingCost> {
    return this.calculatePackagingCostForPlan(
      [{ packageSpecG: singlePackSpecG, packageCount: totalPacks }],
      totalFoodWeightG,
      productLabelId,
      options,
    );
  }
}
