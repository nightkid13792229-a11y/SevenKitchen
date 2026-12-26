/**
 * Pricing Service
 * Domain service for calculating order prices based on cost and margin
 * Based on 07_Core_Architecture.md Section 3.5 "Order Price & Shipping Cost"
 */

import { Injectable, Inject } from '@nestjs/common';
import { Ingredient } from '../ingredient/ingredient.entity';
import { IngredientType } from '../ingredient/enums';
import { resolveSupplementAddTimingLabel } from '../ingredient/supplement-add-timing';
import { calculateSupplementDose } from '../ingredient/supplement-targets';
import {
  inferSupplementTargetFieldFromIngredientName,
  mapLegacySupplementTargetField,
} from '../ingredient/supplement-target-mapping';
import type { SupplementTarget } from '../ingredient/types';
import { ValidationError } from '../common/errors';
import { PackagingService } from '../packaging';
import { INGREDIENT_REPOSITORY } from '../../application/ingredient/ingredient.service';
import {
  mergePackagePlanRows,
  normalizePackagePlan,
  reconcileAmountsToTarget,
  summarizePackagePlan,
  type OrderPackagePlanItem,
} from '../order';
import {
  normalizeFoodRatioPercent,
  sumFoodRatioPercent,
} from '../recipe/food-ratio-normalization';
import { buildFoodQuantityTable } from '../recipe/food-quantity';
import {
  hasCustomConsumptionFactor,
  normalizeConsumptionFactor,
} from '../inventory/consumption-factor';

export interface GlobalConfig {
  laborHourlyRate: number;
  minOrderWeightG: number;
  defaultBatchCapacityG: number;
  minPotWeightG: number;
  targetMargin: number;
  overheadCostPerKg: number;
  targetBatchUtilization: number;
  supplementLossRate: number;
  /**
   * 内部生产损耗系数（1–2 的系数，1.07 = 损耗 7%）。
   *
   * 只用于**新建**定制食谱时写入 `Recipe.productionLossRate`；
   * 已有食谱与交付快照保持原值，不读这个字段回溯。
   */
  productionLossRate?: number;
  /** 车间完工时是否自动按配方扣减原料库存（默认关闭，需先盘点） */
  autoDeductInventoryOnProduction?: boolean;
  packagingDeductionEnabled?: boolean;
  packagingDeductionConfig?: any;
  dailyNetOrderingEnabled?: boolean;
  inventoryNetShadowEnabled?: boolean;
  defaultProductLabelId: string | null;
  defaultIcePackId: string | null;
  defaultShippingTemplateId: string | null;
  packageExampleImageUrl: string | null;
  shippingCompanyLogoUrl: string | null;
  paymentTimeoutMinutes: number;
  homeHeaderBgImageUrl: string | null;
  diySheetHeaderBgImageUrl: string | null;
  ingredientPriceAutoApproveThreshold?: number;
  equipmentRecommendations?: EquipmentRecommendations | null;
  /**
   * 疫苗板块应急开关（2026-10-16 B4）。
   *
   * 单例配置表里多出来的三个字段与定价无关，但**故意的**：
   * 开关必须挂在一个"后台已经能改"的地方，而不是另起一套机制
   * （见 GlobalConfigService.getVaccineFeatureFlag 的说明）。
   */
  vaccineFeatureEnabled?: boolean;
  vaccineFeatureNotice?: string | null;
  /** 疫苗到期微信订阅消息模板编号（可空） */
  wechatTemplateVaccineReminder?: string | null;
  /** 复诊提醒微信订阅消息模板编号（可空） */
  wechatTemplateFollowUpReminder?: string | null;
  /** 体重称重提醒微信订阅消息模板编号（可空） */
  wechatTemplateWeightReminder?: string | null;
  /** 健康报告识别的全局每日上限（B5）；0 = 不限量 */
  healthExtractionDailyLimit?: number;
  /** 15 天装标准备餐周期折扣率（0.50–1.00，默认 0.98） */
  cycle15DiscountRate?: number;
  /** 30 天装标准备餐周期折扣率（0.50–1.00，默认 0.95） */
  cycle30DiscountRate?: number;
}

// 设备推荐相关接口
export interface EquipmentRecommendations {
  meatGrinder?: EquipmentRecommendation;
  blender?: EquipmentRecommendation;
  grinder?: EquipmentRecommendation;
  vacuumSealer?: EquipmentRecommendation;
  vacuumBag?: EquipmentRecommendation;
}

export interface EquipmentRecommendation {
  equipmentType: string;
  name: string;
  brand: string;
  productModel?: string;
  recommendationReason?: string;
  imageUrl?: string;
  purchaseLink?: PurchaseLink;
}

export interface PurchaseLink {
  url?: string;
  mini_program_appid?: string;
  mini_program_path?: string;
  type: 'external' | 'mini_program';
}

export interface RecipeItem {
  id?: string;
  ingredientId: string;
  ingredient: Ingredient;
  preparationMethod?: string | null; // 添加时机 / 部位状态预处理
  ratioPercent?: number | null;
  exampleWeight?: number | null;
  nutrientTargetKey?: string | null;
  nutrientTargetValue?: number | null;
  supplementTargets?: SupplementTarget[] | null;
}

export interface Recipe {
  id: string;
  /** 菜名。定价本身不需要，但试吃装的错误提示与成本归集要用 */
  name?: string;
  productionLossRate: number;
  batchLaborHours: number;
  items: RecipeItem[];
}

interface FixedSupplementDose {
  ratioPercent: number;
  unitsTheoretical: number;
  unitsNeeded: number;
}

export interface DogProfile {
  mealsPerDay: number;
}

export interface PricingCalculationInput {
  dog: DogProfile;
  recipe: Recipe;
  dailyG?: number;
  days?: number;
  totalNetFoodWeightG?: number;
  packagePlan?: OrderPackagePlanItem[];
  totalPacks?: number;
  discountRate?: number;
  globalConfig: GlobalConfig;
  singlePackSpecG?: number; // Optional: use provided value instead of calculating
  /** DIY 制作单只算采购清单、不涉及成品下单，豁免 1000g 成品起订量校验 */
  skipMinOrderWeightCheck?: boolean;
}

/**
 * 单菜成本计算的输入。
 *
 * 这是「算一道菜要多少钱」的最小输入：一道菜 + 这道菜的净重。
 * 与订单无关，因此可以被试吃装（多道菜合并）复用。
 */
export interface RecipeCostInput {
  recipe: Recipe;
  /** 这道菜的净食重量（g，不含损耗） */
  totalNetFoodWeightG: number;
  globalConfig: GlobalConfig;
}

/**
 * 单菜成本计算的输出。
 *
 * `rawInputWeightKg` 是投料毛重（含生产损耗），是人工费与制造费用的分摊基数，
 * 多道菜合并时按加法累加。
 */
export interface RecipeCostResult {
  costIngredients: number;
  ingredientDetails: IngredientCostItem[];
  rawInputWeightKg: number;
  foodRatioTotalPercent: number;
  recipeFoodExampleWeightG: number;
}

/**
 * 试吃装里的一道菜。
 */
export interface TastingPackRecipeInput {
  recipe: Recipe;
  /** 这道菜在试吃装里装几袋 */
  packageCount: number;
  /** 每袋多少克 */
  packageSpecG: number;
}

/**
 * 试吃装合并定价输入。
 */
export interface TastingPackPricingInput {
  recipes: TastingPackRecipeInput[];
  /** 试吃装目标利润率（毛利占最终商品售价的比例，不含运费），范围 [0, 1) */
  targetMargin: number;
  globalConfig: GlobalConfig;
}

/**
 * 试吃装合并定价结果。
 *
 * 与全局鲜食采用同一套「目标利润率」算价概念：
 * - `productPrice` = 成本 ÷ (1 − targetMargin)
 * - 运费按重量模板另计，不参与目标利润率计算
 */
export interface TastingPackPricingResult {
  costIngredients: number;
  costPackaging: number;
  costLabor: number;
  costOverhead: number;
  totalProductCost: number;
  productPrice: number;
  totalNetFoodWeightG: number;
  rawInputWeightKg: number;
  totalPacks: number;
  ingredientDetails: IngredientCostItem[];
  packagingDetails: PricingBreakdown['packagingDetails'];
  weightPackagingG?: number;
  /** 逐菜的用料与成本归集，用于后台核对 */
  perRecipe: Array<{
    recipeId: string;
    recipeName: string;
    totalNetFoodWeightG: number;
    costIngredients: number;
    rawInputWeightKg: number;
    packageCount: number;
    packageSpecG: number;
  }>;
}

export interface PricingBreakdown {
  costIngredients: number;
  costPackaging: number;
  costLabor: number;
  costOverhead: number;
  totalProductCost: number;
  productPrice: number;
  originalProductPrice?: number;
  discountRate?: number;
  discountAmount?: number;
  shippingFee: number;
  totalPrice: number;
  weightPackagingG?: number; // Total weight including packaging (in grams)
  /** 按实际泡沫箱逐箱汇总的包裹毛重（g），供单品/多食谱统一逐箱计首重 */
  parcelWeightsG?: number[];
  /** 实际泡沫箱包裹数 */
  parcelCount?: number;
  ingredientDetails?: IngredientCostItem[];
  packagingDetails?: PackagingCostDetail;
  laborDetails?: LaborCostDetail;
  overheadDetails?: OverheadCostDetail;
}

export interface IngredientCostItem {
  recipeItemId?: string;
  name: string;
  type: string;
  amount: number; // 成本计算用量（含出肉率和生产损耗率）
  unit: string;
  unitCost: number;
  cost: number;
  calculation: string;
  purchaseChannel?: string; // 采购渠道
  brand?: string; // 品牌
  displayUnit?: string; // 显示单位（前端用于显示）
  netAmount?: number; // 净需求（不含生产损耗和出肉率，用于前端显示和补剂用量计算）
  purchaseAmount?: number; // 采购用量（仅含生产损耗率，不含出肉率）
  productModel?: string; // 规格
  ingredientId?: string; // 原料ID
  procurementSkuId?: string; // 采购 SKU ID
  procurementSkuName?: string; // 采购 SKU 名称
  properties?: any; // 完整的properties对象（包含purchase_link等）
  preparationMethod?: string; // 添加时机 / 部位状态预处理
  nutrientTargetKey?: string; // 营养素名称（补剂用）
  nutrientTargetValue?: number; // 营养目标值（补剂用）
  supplementTargets?: SupplementTarget[];
  /** 仅生产用的补剂不在商城售卖，DIY 页面据此过滤购买入口 */
  supplementRetailEnabled?: boolean;
  /** 补剂用量基数标记：RAW_INPUT 表示 netAmount/amount 已按生料下锅总重计算，purchaseAmount 已含补剂损耗余量 */
  supplementBasis?: 'RAW_INPUT';
}

export interface PackagingPerPackConsumables {
  vacuumBagName: string;
  vacuumBagSpec: string; // 真空袋规格
  zipBagName?: string; // 鲜食自封袋名称
  zipBagSpec?: string; // 鲜食自封袋规格
  labelName: string;
  labelSpec: string; // 标签规格
  vacuumBagCostPerPack: number; // 真空袋每袋成本
  zipBagUnitCost?: number; // 鲜食自封袋单价
  labelCostPerPack: number; // 标签分摊每袋成本
  vacuumBagTotalCost: number; // 真空袋总成本
  zipBagTotalCost?: number; // 鲜食自封袋总成本
  labelTotalCost: number; // 标签总成本
  totalCost: number; // 小计（总成本）
  weightPerPack: number;
  calculation: string;
  vacuumBagsCount: number; // 真空袋总数量
  zipBagsCount?: number; // 鲜食自封袋总数量
  labelsCount: number; // 标签总数量
}

export interface PackagingShippingContainer {
  boxName: string;
  boxSpec: string; // 泡沫箱规格
  thermalBagName: string;
  thermalBagSpec: string; // 保温袋规格
  icePacks: number;
  boxCost: number;
  thermalBagCost: number;
  icePackCost: number;
  totalCost: number;
  weight: number;
  calculation: string;
  boxesCount: number; // 泡沫箱数量（每个容器1个）
  thermalBagsCount: number; // 保温袋数量（每个容器1个）
}

export interface PackagingCostDetail {
  perPackConsumables: PackagingPerPackConsumables;
  shippingContainers: PackagingShippingContainer[];
}

export interface LaborCostDetail {
  standardBatchOutputKg: number;
  standardLaborCostPerKg: number;
  rawInputWeightKg: number;
  totalCost: number;
  calculation: string;
}

export interface OverheadCostDetail {
  overheadCostPerKg: number;
  rawInputWeightKg: number;
  totalCost: number;
  calculation: string;
}

/**
 * 多食谱合并预定鲜食单菜输入。
 */
export interface MultiRecipeFreshFoodItemInput {
  recipe: Recipe;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: OrderPackagePlanItem[];
  /** 由 resolveOrderCycleDiscount 按单菜周期独立裁决的折扣系数（0.98 / 0.95 / 1.0） */
  discountRate: number;
  discountTag?: string;
}

export const MAX_FRESH_FOOD_PARCELS_PER_ORDER = 6;

export interface MultiRecipeFreshFoodPricingInput {
  items: MultiRecipeFreshFoodItemInput[];
  globalConfig: GlobalConfig;
  /** 按实际冷链泡沫箱逐箱计算运费（每箱计 1 次首重 + 本箱连续实重续重） */
  calculateShippingFee?: (
    totalWeightWithPackagingG: number,
    parcelWeightsG?: number[],
  ) => Promise<number>;
}

export interface MultiRecipeFreshFoodPricingItemResult {
  recipeId: string;
  recipeName: string;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  minOrderMet: boolean;
  shortfallG: number;
  costIngredients: number;
  costLabor: number;
  costOverhead: number;
  costPackagingShare: number;
  itemCost: number;
  baseProductPrice: number;
  shippingShare: number;
  /** 本道食谱折前包邮价（商品原价 + 分摊运费），各道之和严格等于 originalAmountTotal */
  itemOriginalTotal: number;
  discountRate: number;
  discountTag: string;
  discountAmount: number;
  /** 本道食谱折后实付包邮成交价，各道之和严格等于 amountTotal */
  itemDisplayTotal: number;
  /** 向后兼容字段，值与 itemDisplayTotal 一致 */
  itemSubtotal: number;
}

export interface MultiRecipeFreshFoodPricingResult {
  minOrderMet: boolean;
  minOrderWeightG: number;
  totalNetFoodWeightG: number;
  totalPacks: number;
  weightPackagingG: number;
  totalWeightWithPackagingG: number;
  parcelCount: number;
  maxParcelCount: number;
  parcelLimitExceeded: boolean;
  parcelWeightsG: number[];
  costIngredients: number;
  costPackaging: number;
  costLabor: number;
  costOverhead: number;
  totalProductCost: number;
  originalAmountProduct: number;
  originalAmountShipping: number;
  originalAmountTotal: number;
  amountProduct: number;
  amountShipping: number;
  totalDiscountAmount: number;
  amountTotal: number;
  ingredientDetails: IngredientCostItem[];
  packagingDetails: PricingBreakdown['packagingDetails'];
  items: MultiRecipeFreshFoodPricingItemResult[];
}

@Injectable()
export class PricingService {
  constructor(
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepo: any,
    private readonly packagingService: PackagingService,
  ) {}

  /**
   * Calculate order price details
   * Implements algorithm from 07_Core_Architecture.md Section 3.5
   */
  async calculateOrderPrice(
    input: PricingCalculationInput,
  ): Promise<PricingBreakdown> {
    const {
      dog,
      recipe,
      dailyG,
      days,
      totalNetFoodWeightG: providedTotalNetFoodWeightG,
      discountRate = 1.0,
      globalConfig,
    } = input;
    const packagePlan = input.packagePlan
      ? normalizePackagePlan(input.packagePlan)
      : null;
    const packagePlanSummary = packagePlan
      ? summarizePackagePlan(packagePlan)
      : null;

    const hasLegacyQuantityInput = dailyG !== undefined && days !== undefined;
    const hasPackagePlanQuantityInput = packagePlan !== null;

    if (!hasLegacyQuantityInput && !hasPackagePlanQuantityInput) {
      throw new ValidationError(
        'Pricing calculation requires either dailyG and days, or totalNetFoodWeightG and packagePlan',
      );
    }

    if (
      packagePlanSummary &&
      providedTotalNetFoodWeightG !== undefined &&
      providedTotalNetFoodWeightG !== packagePlanSummary.totalQuantityG
    ) {
      throw new ValidationError(
        `packagePlan total weight (${packagePlanSummary.totalQuantityG}g) must equal totalNetFoodWeightG (${providedTotalNetFoodWeightG}g)`,
      );
    }

    // ==========================================
    // 0. 起订量检查 (Minimum Order Check)
    // ==========================================
    const totalNetFoodWeightG =
      packagePlanSummary?.totalQuantityG ??
      providedTotalNetFoodWeightG ??
      (dailyG as number) * (days as number);
    if (!Number.isFinite(totalNetFoodWeightG) || totalNetFoodWeightG <= 0) {
      throw new ValidationError('制作净重必须大于 0g');
    }
    if (
      !input.skipMinOrderWeightCheck &&
      totalNetFoodWeightG < globalConfig.minOrderWeightG
    ) {
      throw new ValidationError(
        `订单净重不足 ${globalConfig.minOrderWeightG}g (当前 ${totalNetFoodWeightG}g)`,
      );
    }

    // ==========================================
    // 1. 基础物理量 (Basic Physical Quantities)
    // ==========================================
    const mealsPerDay = dog.mealsPerDay;
    // Use provided singlePackSpecG if available, otherwise calculate from dailyG
    const singlePackSpecG =
      input.singlePackSpecG ||
      packagePlanSummary?.primaryPackageSpecG ||
      (dailyG as number) / mealsPerDay;
    const totalPacks =
      packagePlanSummary?.totalPackageCount ??
      input.totalPacks ??
      mealsPerDay * (days as number);

    // 生产投料毛重 (含烹饪损耗) (Gross input weight with production loss)
    // 单位：kg (从 totalNetFoodWeightG 转换)
    const rawInputWeightKg =
      (totalNetFoodWeightG / 1000.0) * recipe.productionLossRate;

    console.log('========== PricingService 步骤1: 基础物理量 ==========');
    console.log('[输入]', {
      dailyG,
      days,
      mealsPerDay,
      productionLossRate: recipe.productionLossRate,
    });
    console.log('[计算结果]', {
      totalNetFoodWeightG,
      totalNetWeightKg: totalNetFoodWeightG / 1000.0,
      singlePackSpecG,
      totalPacks,
      rawInputWeightKg,
    });
    console.log('==========================================');

    // ==========================================
    // 2. 核心成本计算 (Product Cost)
    // ==========================================
    // 单菜成本算法已抽取为 calculateRecipeCost()，供鲜食单菜定价与试吃装多菜合并定价复用。
    // 抽取保持逐行等价 —— 见 tests/domain/pricing/pricing-characterization.spec.ts
    const recipeCost = this.calculateRecipeCost({
      recipe,
      totalNetFoodWeightG,
      globalConfig,
    });
    const { costIngredients, ingredientDetails } = recipeCost;

    console.log('[PricingService] Starting cost calculation:', {
      recipeId: recipe.id,
      itemsCount: recipe.items.length,
      dailyG,
      days,
      totalNetWeightKg: totalNetFoodWeightG / 1000.0,
      rawInputWeightKg,
    });

    // --- C. 人工与制造费用 (Labor & Overhead - Standard Costing) ---
    // Standard batch output (kg)
    const standardBatchOutputKg =
      (globalConfig.defaultBatchCapacityG / 1000.0) *
      globalConfig.targetBatchUtilization;
    const standardLaborCostPerKg =
      (globalConfig.laborHourlyRate * recipe.batchLaborHours) /
      standardBatchOutputKg;

    const costLabor = rawInputWeightKg * standardLaborCostPerKg;

    // Collect labor cost details
    const laborDetails = {
      standardBatchOutputKg,
      standardLaborCostPerKg,
      rawInputWeightKg,
      totalCost: costLabor,
      calculation: `标准批次产量${standardBatchOutputKg.toFixed(3)}kg，人工成本${(globalConfig.laborHourlyRate * recipe.batchLaborHours).toFixed(2)}元 ÷ ${standardBatchOutputKg.toFixed(3)}kg = ${standardLaborCostPerKg.toFixed(4)}元/kg × ${rawInputWeightKg.toFixed(3)}kg = ${costLabor.toFixed(2)}元`,
    };

    // Manufacturing Overhead
    const costOverhead = rawInputWeightKg * globalConfig.overheadCostPerKg;

    // Collect overhead cost details
    const overheadDetails = {
      overheadCostPerKg: globalConfig.overheadCostPerKg,
      rawInputWeightKg,
      totalCost: costOverhead,
      calculation: `间接成本${globalConfig.overheadCostPerKg.toFixed(4)}元/kg × ${rawInputWeightKg.toFixed(3)}kg = ${costOverhead.toFixed(2)}元`,
    };

    console.log('========== PricingService 步骤3: 人工与制造费用 ==========');
    console.log('[人工成本]', {
      defaultBatchCapacityG: globalConfig.defaultBatchCapacityG,
      targetBatchUtilization: globalConfig.targetBatchUtilization,
      standardBatchOutputKg,
      batchLaborHours: recipe.batchLaborHours,
      laborHourlyRate: globalConfig.laborHourlyRate,
      standardLaborCostPerKg,
      rawInputWeightKg,
      costLabor,
    });
    console.log('[间接成本]', {
      overheadCostPerKg: globalConfig.overheadCostPerKg,
      rawInputWeightKg,
      costOverhead,
    });
    console.log('==========================================');

    // --- D. 包材成本与重量 (Packaging Cost & Weight) ---
    // Use PackagingService to calculate packaging costs
    const freshPackagingOptions = {
      mode: 'FRESH' as const,
      ruleConfig: globalConfig.packagingDeductionConfig,
      icePackId: globalConfig.defaultIcePackId,
    };
    const packagingResult = packagePlan
      ? await this.packagingService.calculatePackagingCostForPlan(
          packagePlan,
          totalNetFoodWeightG,
          globalConfig.defaultProductLabelId,
          freshPackagingOptions,
        )
      : await this.packagingService.calculatePackagingCost(
          totalPacks,
          singlePackSpecG,
          totalNetFoodWeightG,
          globalConfig.defaultProductLabelId,
          freshPackagingOptions,
        );

    const costPackaging = packagingResult.cost;
    const weightPackagingG = packagingResult.weightG;
    const parcelWeightsG = this.extractParcelWeightsG(
      totalNetFoodWeightG,
      packagingResult,
    );
    const parcelCount = parcelWeightsG.length;

    // Collect packaging cost details from breakdown
    console.log('[PricingService] PackagingResult breakdown:', {
      shippingContainersCount:
        packagingResult.breakdown.shippingContainers.length,
      shippingContainers: packagingResult.breakdown.shippingContainers.map(
        (c) => ({
          boxName: c.boxName,
          boxSpec: c.boxSpec,
          cost: c.cost,
        }),
      ),
    });

    const packagingDetails = this.buildPackagingDetails(
      packagingResult,
      totalPacks,
    );

    console.log('========== PricingService 步骤4: 包材成本 ==========');
    console.log('[包材成本]', {
      totalPacks,
      singlePackSpecG,
      totalNetFoodWeightG,
      costPackaging,
      weightPackagingG,
      breakdown: packagingResult.breakdown,
    });
    console.log('==========================================');

    const totalProductCost =
      costIngredients + costLabor + costOverhead + costPackaging;

    console.log('========== PricingService 步骤5: 成本汇总 ==========');
    console.log('[成本汇总]', {
      costIngredients,
      costLabor,
      costOverhead,
      costPackaging,
      totalProductCost,
    });
    console.log('==========================================');

    // ==========================================
    // 3. 产品定价 (Product Pricing)
    // ==========================================
    // Apply margin only to product cost, not shipping
    const baseProductPrice = totalProductCost / (1 - globalConfig.targetMargin);

    console.log('========== PricingService 步骤6: 毛利应用 ==========');
    console.log('[价格计算]', {
      totalProductCost,
      targetMargin: globalConfig.targetMargin,
      baseProductPrice,
    });
    console.log('==========================================');

    // ==========================================
    // 4. 运费计算 (Shipping Fee)
    // ==========================================
    // For MVP, shipping fee is stubbed to 0 or calculated separately
    // Per doc: "can return 0 with clear TODO, but keep the interface consistent"
    const shippingFee = 0; // TODO: Implement shipping fee calculation

    // ==========================================
    // 5. 最终总价 (Final Total)
    // ==========================================
    // Product discount, shipping usually not discounted
    const finalTotal = baseProductPrice * discountRate + shippingFee;

    console.log('========== PricingService 步骤7: 最终价格 ==========');
    console.log('[最终返回]', {
      baseProductPrice,
      discountRate,
      shippingFee,
      finalTotal,
      productPrice: baseProductPrice * discountRate,
    });
    console.log('==========================================');

    return {
      costIngredients,
      costPackaging,
      costLabor,
      costOverhead,
      totalProductCost,
      productPrice: baseProductPrice * discountRate,
      originalProductPrice: baseProductPrice,
      discountRate,
      discountAmount: Math.max(0, baseProductPrice - baseProductPrice * discountRate),
      shippingFee,
      totalPrice: finalTotal,
      weightPackagingG,
      parcelWeightsG,
      parcelCount,
      ingredientDetails,
      packagingDetails,
      laborDetails,
      overheadDetails,
    };
  }

  /**
   * 试吃装合并定价（目标利润率口径）
   *
   * 与鲜食单菜定价的区别：
   * 1. **多道菜合并**：原料成本逐菜相加；人工按各菜自己的 batchLaborHours 分别分摊后相加；
   *    制造费用按总投料毛重算一次；包材把各菜袋规格合并后只算一次（冷链箱按整套总净重算一次）。
   * 2. **豁免起订量**：试吃装本身就是小额尝鲜，不走 minOrderWeightG 校验。
   * 3. **目标利润率口径**：实收 = 成本 ÷ (1 − targetMargin)，不含划线价与立省概念。
   * 4. **不含运费**：目标利润率只作用于商品成本，运费另行按重量模板计算。
   */
  async calculateTastingPackPrice(
    input: TastingPackPricingInput,
  ): Promise<TastingPackPricingResult> {
    const { recipes, targetMargin, globalConfig } = input;

    if (!Array.isArray(recipes) || recipes.length === 0) {
      throw new ValidationError('试吃装至少需要一道菜');
    }

    if (!Number.isFinite(targetMargin) || targetMargin < 0 || targetMargin >= 1) {
      throw new ValidationError(
        `试吃装目标利润率必须在 [0, 1) 之间，当前值: ${targetMargin}`,
      );
    }

    const standardBatchOutputKg =
      (globalConfig.defaultBatchCapacityG / 1000.0) *
      globalConfig.targetBatchUtilization;
    if (!Number.isFinite(standardBatchOutputKg) || standardBatchOutputKg <= 0) {
      throw new ValidationError(
        `标准批次产量必须为正数，当前值: ${standardBatchOutputKg}`,
      );
    }

    const ingredientDetails: IngredientCostItem[] = [];
    const perRecipe: TastingPackPricingResult['perRecipe'] = [];
    const rawPackagePlan: OrderPackagePlanItem[] = [];

    let costIngredients = 0;
    let costLabor = 0;
    let costOverhead = 0;
    let rawInputWeightKg = 0;
    let totalNetFoodWeightG = 0;
    let totalPacks = 0;

    for (const entry of recipes) {
      const { recipe, packageCount, packageSpecG } = entry;

      if (
        !Number.isFinite(packageCount) ||
        packageCount <= 0 ||
        !Number.isFinite(packageSpecG) ||
        packageSpecG <= 0
      ) {
        throw new ValidationError(
          `试吃装分装规格非法：${recipe?.name ?? recipe?.id} ${packageSpecG}g × ${packageCount}袋`,
        );
      }

      const recipeNetWeightG = packageCount * packageSpecG;

      const recipeCost = this.calculateRecipeCost({
        recipe,
        totalNetFoodWeightG: recipeNetWeightG,
        globalConfig,
      });

      // 人工：每道菜按自己的 batchLaborHours 分摊（与单品口径一致）
      const batchLaborHours = recipe.batchLaborHours ?? 2.0;
      const standardLaborCostPerKg =
        (globalConfig.laborHourlyRate * batchLaborHours) /
        standardBatchOutputKg;
      const recipeLabor = recipeCost.rawInputWeightKg * standardLaborCostPerKg;

      costIngredients += recipeCost.costIngredients;
      costLabor += recipeLabor;
      rawInputWeightKg += recipeCost.rawInputWeightKg;
      totalNetFoodWeightG += recipeNetWeightG;
      totalPacks += packageCount;
      ingredientDetails.push(...recipeCost.ingredientDetails);
      rawPackagePlan.push({ packageSpecG, packageCount });

      perRecipe.push({
        recipeId: recipe.id,
        recipeName: recipe.name ?? recipe.id,
        totalNetFoodWeightG: recipeNetWeightG,
        costIngredients: recipeCost.costIngredients,
        rawInputWeightKg: recipeCost.rawInputWeightKg,
        packageCount,
        packageSpecG,
      });
    }

    // 制造费用：按总投料毛重算一次
    costOverhead = rawInputWeightKg * globalConfig.overheadCostPerKg;

    // 包材：试吃装按每袋 1 真空袋 + 每袋 1 张标签 + 每食谱 1 个鲜食自封袋，
    // 外箱按 4 号泡沫箱 + 配套保温袋 + 3 个冰袋（受后台 boxPairings 配置控制）算一次
    const mergedPackagePlan = mergePackagePlanRows(rawPackagePlan);
    const packagingResult =
      await this.packagingService.calculatePackagingCostForPlan(
        mergedPackagePlan,
        totalNetFoodWeightG,
        globalConfig.defaultProductLabelId,
        {
          mode: 'TASTING',
          ruleConfig: globalConfig.packagingDeductionConfig,
          icePackId: globalConfig.defaultIcePackId,
          tastingRecipeCount: recipes.length,
        },
      );
    const costPackaging = packagingResult.cost;
    const weightPackagingG = packagingResult.weightG;
    const parcelWeightsG = this.extractParcelWeightsG(
      totalNetFoodWeightG,
      packagingResult,
    );
    const parcelCount = parcelWeightsG.length;

    const totalProductCost =
      costIngredients + costLabor + costOverhead + costPackaging;

    // 实收：成本 ÷ (1 − 目标利润率)
    const productPrice = totalProductCost / (1 - targetMargin);

    return {
      costIngredients,
      costPackaging,
      costLabor,
      costOverhead,
      totalProductCost,
      productPrice,
      totalNetFoodWeightG,
      rawInputWeightKg,
      totalPacks,
      ingredientDetails,
      packagingDetails: this.buildPackagingDetails(
        packagingResult,
        totalPacks,
      ),
      weightPackagingG,
      perRecipe,
    };
  }

  /**
   * 多食谱合并预定鲜食算价（同一笔订单结算与合箱发货）
   *
   * 业务规则（2026-12-26 定稿口径）：
   * 1. 起订量按每道食谱独立满 minOrderWeightG（默认 1000g）判断；
   * 2. 真空袋/自封袋/标签按「每道菜 × 每种规格」独立分组算，冷链泡沫箱按整单总净重分箱并按净重占比分摊给每道食谱；
   * 3. 运费按实际冷链泡沫箱个数逐箱计算首重 + 各箱连续实重续重（与单品鲜食 100% 统一），单笔最多 6 箱；
   * 4. 周期折扣（15天 98折 / 30天 95折）按单道食谱各自天数独立判定，作用于该道食谱的商品价 + 按净重分摊的运费份额；
   * 5. 自动采用最大余数法平摊分位尾差，确保：
   *    - sum(itemOriginalTotal) === originalAmountTotal
   *    - sum(discountAmount) === totalDiscountAmount
   *    - sum(itemDisplayTotal) === amountTotal
   *    - amountProduct + amountShipping === amountTotal
   *    且单道菜下单与单品鲜食完全一分不差。
   */
  async calculateMultiRecipeFreshFoodPrice(
    input: MultiRecipeFreshFoodPricingInput,
  ): Promise<MultiRecipeFreshFoodPricingResult> {
    const { items, globalConfig, calculateShippingFee } = input;
    if (!Array.isArray(items) || items.length === 0) {
      throw new ValidationError('合并预定至少需要选择 1 道食谱');
    }

    const standardBatchOutputKg =
      (globalConfig.defaultBatchCapacityG / 1000.0) *
      globalConfig.targetBatchUtilization;
    if (!Number.isFinite(standardBatchOutputKg) || standardBatchOutputKg <= 0) {
      throw new ValidationError(
        `标准批次产量必须为正数，当前值: ${standardBatchOutputKg}`,
      );
    }

    const round2 = (v: number) => Math.round(v * 100) / 100;
    const ingredientDetails: IngredientCostItem[] = [];
    const rawPackagePlan: OrderPackagePlanItem[] = [];
    const recipePackageGroups: OrderPackagePlanItem[][] = [];

    const intermediate: Array<{
      entry: MultiRecipeFreshFoodItemInput;
      costIngredients: number;
      costLabor: number;
      costOverhead: number;
      rawInputWeightKg: number;
    }> = [];

    let totalNetFoodWeightG = 0;
    let totalPacks = 0;
    let totalCostIngredients = 0;
    let totalCostLabor = 0;
    let totalCostOverhead = 0;

    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      const entry = items[itemIndex]!;
      if (
        !Number.isFinite(entry.quantityG) ||
        entry.quantityG <= 0 ||
        !Number.isFinite(entry.packageCount) ||
        entry.packageCount <= 0 ||
        !Number.isFinite(entry.packageSpecG) ||
        entry.packageSpecG <= 0
      ) {
        throw new ValidationError(
          `食谱 ${entry.recipe?.name ?? entry.recipe?.id} 的分量或分装规格非法`,
        );
      }

      const recipeCost = this.calculateRecipeCost({
        recipe: entry.recipe,
        totalNetFoodWeightG: entry.quantityG,
        globalConfig,
      });

      const batchLaborHours = entry.recipe.batchLaborHours ?? 2.0;
      const standardLaborCostPerKg =
        (globalConfig.laborHourlyRate * batchLaborHours) /
        standardBatchOutputKg;
      const costLabor = recipeCost.rawInputWeightKg * standardLaborCostPerKg;
      const costOverhead =
        recipeCost.rawInputWeightKg * globalConfig.overheadCostPerKg;

      totalNetFoodWeightG += entry.quantityG;
      totalPacks += entry.packageCount;
      totalCostIngredients += recipeCost.costIngredients;
      totalCostLabor += costLabor;
      totalCostOverhead += costOverhead;
      ingredientDetails.push(
        ...recipeCost.ingredientDetails.map((detail) => ({
          ...detail,
          itemIndex,
          recipeId: String(entry.recipe?.id ?? ''),
        })),
      );

      const planRows =
        entry.packagePlan && entry.packagePlan.length > 0
          ? entry.packagePlan
          : [
              {
                packageSpecG: entry.packageSpecG,
                packageCount: entry.packageCount,
              },
            ];
      rawPackagePlan.push(...planRows);
      recipePackageGroups.push(planRows);

      intermediate.push({
        entry,
        costIngredients: recipeCost.costIngredients,
        costLabor,
        costOverhead,
        rawInputWeightKg: recipeCost.rawInputWeightKg,
      });
    }

    const minOrderWeightG = globalConfig.minOrderWeightG;
    // 单道食谱独立满 minOrderWeightG（默认 1000g）才算满足起订量
    const minOrderMet = intermediate.every(
      (row) => row.entry.quantityG >= minOrderWeightG,
    );

    // 合并包材计算 1 次：
    // - 真空袋/鲜食自封袋/产品标签按「每道菜 × 每种规格」分别向上取整（与生产完工扣减口径一致）
    // - 冷链泡沫箱/保温袋/冰袋按整单总净重分箱，并按净重占比分摊给每道食谱
    const mergedPackagePlan = mergePackagePlanRows(rawPackagePlan);
    const packagingResult =
      await this.packagingService.calculatePackagingCostForPlan(
        mergedPackagePlan,
        totalNetFoodWeightG,
        globalConfig.defaultProductLabelId,
        {
          mode: 'FRESH',
          ruleConfig: globalConfig.packagingDeductionConfig,
          icePackId: globalConfig.defaultIcePackId,
          recipePackageGroups,
        },
      );
    const costPackaging = packagingResult.cost;
    const weightPackagingG = packagingResult.weightG || 0;
    const totalWeightWithPackagingG = totalNetFoodWeightG + weightPackagingG;
    const parcelWeightsG = this.extractParcelWeightsG(
      totalNetFoodWeightG,
      packagingResult,
    );
    const parcelCount = parcelWeightsG.length;
    const maxParcelCount = MAX_FRESH_FOOD_PARCELS_PER_ORDER;
    const parcelLimitExceeded = parcelCount > maxParcelCount;

    const perPackConsumables = packagingResult.breakdown.perPackConsumables;
    const groupInnerCosts = perPackConsumables.groupInnerCosts;
    const perPackUnitCost =
      perPackConsumables.costPerPack ??
      (perPackConsumables.vacuumBagCostPerPack || 0) +
        (perPackConsumables.labelCostPerPack || 0);
    const totalPerPackCost =
      perPackConsumables.totalCost ?? perPackUnitCost * totalPacks;
    const sharedBoxCost = Math.max(0, costPackaging - totalPerPackCost);

    const rawShippingFee = calculateShippingFee
      ? await calculateShippingFee(totalWeightWithPackagingG, parcelWeightsG)
      : 0;

    const rawItemCalcs = intermediate.map((row, idx) => {
      const weightShare = row.entry.quantityG / totalNetFoodWeightG;
      const itemInnerPackagingCost =
        groupInnerCosts && Number.isFinite(groupInnerCosts[idx])
          ? groupInnerCosts[idx]!
          : perPackUnitCost * row.entry.packageCount;
      const costPackagingShare =
        itemInnerPackagingCost + sharedBoxCost * weightShare;
      const itemCost =
        row.costIngredients +
        row.costLabor +
        row.costOverhead +
        costPackagingShare;
      const baseProductPrice = itemCost / (1 - globalConfig.targetMargin);
      const shippingShare = rawShippingFee * weightShare;
      const discountRate =
        Number.isFinite(row.entry.discountRate) &&
        row.entry.discountRate > 0 &&
        row.entry.discountRate <= 1
          ? row.entry.discountRate
          : 1.0;
      const rawOriginalTotal = baseProductPrice + shippingShare;
      const rawDiscountAmount =
        discountRate < 1 ? rawOriginalTotal * (1 - discountRate) : 0;
      const rawDiscountedShipping = shippingShare * discountRate;

      return {
        row,
        costPackagingShare,
        itemCost,
        baseProductPrice,
        shippingShare,
        discountRate,
        rawOriginalTotal,
        rawDiscountAmount,
        rawDiscountedShipping,
      };
    });

    const originalAmountProduct = round2(
      rawItemCalcs.reduce((sum, c) => sum + c.baseProductPrice, 0),
    );
    const originalAmountShipping = round2(rawShippingFee);
    const originalAmountTotal = round2(
      originalAmountProduct + originalAmountShipping,
    );

    const hasAnyDiscount = rawItemCalcs.some((c) => c.discountRate < 1);
    let amountTotal: number;
    let amountShipping: number;
    let amountProduct: number;
    let totalDiscountAmount: number;

    if (!hasAnyDiscount) {
      amountTotal = originalAmountTotal;
      amountShipping = originalAmountShipping;
      amountProduct = originalAmountProduct;
      totalDiscountAmount = 0;
    } else if (rawItemCalcs.length === 1) {
      // 单道菜时与单品 buildDiscountedPricingResult 严格逐分一致
      const rate = rawItemCalcs[0]!.discountRate;
      amountTotal = round2(originalAmountTotal * rate);
      amountShipping = round2(originalAmountShipping * rate);
      amountProduct = round2(Math.max(0, amountTotal - amountShipping));
      totalDiscountAmount = round2(Math.max(0, originalAmountTotal - amountTotal));
    } else {
      const rawTotalDiscount = rawItemCalcs.reduce(
        (sum, c) => sum + c.rawDiscountAmount,
        0,
      );
      totalDiscountAmount = round2(
        Math.min(originalAmountTotal, Math.max(0, rawTotalDiscount)),
      );
      amountTotal = round2(Math.max(0, originalAmountTotal - totalDiscountAmount));
      const rawDiscountedShippingSum = rawItemCalcs.reduce(
        (sum, c) => sum + c.rawDiscountedShipping,
        0,
      );
      amountShipping = round2(Math.min(amountTotal, rawDiscountedShippingSum));
      amountProduct = round2(Math.max(0, amountTotal - amountShipping));
    }

    // 分位尾差三步平摊（最大余数法）：
    // A. 仅在享折食谱间平摊 totalDiscountAmount（不享折食谱严格保持 0）
    // B. 在所有食谱间平摊 originalAmountTotal
    // C. 每道食谱实付成交价 = itemOriginalTotal - itemDiscountAmount
    // 严格保证：sum(itemOriginalTotal) === originalAmountTotal，
    //          sum(itemDiscountAmount) === totalDiscountAmount，
    //          sum(itemDisplayTotal) === amountTotal。
    const discountedIndices = rawItemCalcs
      .map((c, idx) => (c.discountRate < 1 ? idx : -1))
      .filter((idx) => idx >= 0);
    const itemDiscountAmounts = rawItemCalcs.map(() => 0);
    if (discountedIndices.length > 0 && totalDiscountAmount > 0) {
      const reconciledDiscounts = reconcileAmountsToTarget(
        discountedIndices.map((idx) => rawItemCalcs[idx]!.rawDiscountAmount),
        totalDiscountAmount,
      );
      for (let i = 0; i < discountedIndices.length; i += 1) {
        itemDiscountAmounts[discountedIndices[i]!] = reconciledDiscounts[i] ?? 0;
      }
    }

    const reconciledOriginalTotals = reconcileAmountsToTarget(
      rawItemCalcs.map((c) => c.rawOriginalTotal),
      originalAmountTotal,
    );

    const itemResults: MultiRecipeFreshFoodPricingItemResult[] = rawItemCalcs.map(
      (calc, idx) => {
        const itemOriginalTotal = reconciledOriginalTotals[idx] ?? 0;
        const discountAmount = Math.min(
          itemOriginalTotal,
          itemDiscountAmounts[idx] ?? 0,
        );
        const itemDisplayTotal = round2(
          Math.max(0, itemOriginalTotal - discountAmount),
        );
        const itemMinOrderMet = calc.row.entry.quantityG >= minOrderWeightG;
        const shortfallG = Math.max(0, minOrderWeightG - calc.row.entry.quantityG);

        return {
          recipeId: calc.row.entry.recipe.id,
          recipeName: calc.row.entry.recipe.name ?? calc.row.entry.recipe.id,
          quantityG: calc.row.entry.quantityG,
          packageCount: calc.row.entry.packageCount,
          packageSpecG: calc.row.entry.packageSpecG,
          minOrderMet: itemMinOrderMet,
          shortfallG,
          costIngredients: round2(calc.row.costIngredients),
          costLabor: round2(calc.row.costLabor),
          costOverhead: round2(calc.row.costOverhead),
          costPackagingShare: round2(calc.costPackagingShare),
          itemCost: round2(calc.itemCost),
          baseProductPrice: round2(calc.baseProductPrice),
          shippingShare: round2(calc.shippingShare),
          itemOriginalTotal,
          discountRate: calc.discountRate,
          discountTag: calc.row.entry.discountTag ?? '',
          discountAmount,
          itemDisplayTotal,
          itemSubtotal: itemDisplayTotal,
        };
      },
    );

    const totalProductCost =
      totalCostIngredients +
      totalCostLabor +
      totalCostOverhead +
      costPackaging;

    return {
      minOrderMet,
      minOrderWeightG,
      totalNetFoodWeightG,
      totalPacks,
      weightPackagingG,
      totalWeightWithPackagingG,
      parcelCount,
      maxParcelCount,
      parcelLimitExceeded,
      parcelWeightsG,
      costIngredients: round2(totalCostIngredients),
      costPackaging: round2(costPackaging),
      costLabor: round2(totalCostLabor),
      costOverhead: round2(totalCostOverhead),
      totalProductCost: round2(totalProductCost),
      originalAmountProduct,
      originalAmountShipping,
      originalAmountTotal,
      amountProduct,
      amountShipping,
      totalDiscountAmount,
      amountTotal,
      ingredientDetails,
      packagingDetails: this.buildPackagingDetails(packagingResult, totalPacks),
      items: itemResults,
    };
  }

  /**
   * 从包材计算结果提取逐箱包裹毛重数组（g），兼容真实 PackagingService 与测试 mock。
   */
  private extractParcelWeightsG(
    totalFoodWeightG: number,
    packagingResult: {
      weightG?: number;
      parcelWeightsG?: number[];
      breakdown?: {
        shippingContainers?: Array<{
          weight?: number;
          parcelGrossWeightG?: number;
        }>;
      };
    },
  ): number[] {
    if (
      Array.isArray(packagingResult.parcelWeightsG) &&
      packagingResult.parcelWeightsG.length > 0
    ) {
      return packagingResult.parcelWeightsG;
    }

    const containers = packagingResult.breakdown?.shippingContainers ?? [];
    if (containers.length > 0) {
      const explicitWeights = containers
        .map((c) => c.parcelGrossWeightG)
        .filter((w): w is number => typeof w === 'number' && Number.isFinite(w));
      if (explicitWeights.length === containers.length) {
        return explicitWeights;
      }

      if (containers.length > 1) {
        const containerWeightsSum = containers.reduce(
          (sum, c) => sum + (Number(c.weight) || 0),
          0,
        );
        const innerPackagingWeightG = Math.max(
          0,
          (Number(packagingResult.weightG) || 0) - containerWeightsSum,
        );
        const sharePerContainer =
          (totalFoodWeightG + innerPackagingWeightG) / containers.length;
        return containers.map(
          (c) =>
            Math.round((sharePerContainer + (Number(c.weight) || 0)) * 100) /
            100,
        );
      }
    }

    return [totalFoodWeightG + (Number(packagingResult.weightG) || 0)];
  }

  /**
   * 把包材计算结果整理成与鲜食一致的展示结构。
   * 从 calculateOrderPrice 中抽取，两处共用同一份口径。
   */
  private buildPackagingDetails(
    packagingResult: Awaited<
      ReturnType<PackagingService['calculatePackagingCostForPlan']>
    >,
    totalPacks: number,
  ): PricingBreakdown['packagingDetails'] {
    const perPackConsumables = packagingResult.breakdown
      .perPackConsumables as typeof packagingResult.breakdown.perPackConsumables & {
      vacuumBagTotalCost?: number;
      labelTotalCost?: number;
      totalCost?: number;
      vacuumBagsCount?: number;
      labelsCount?: number;
    };

    const vacuumBagTotalCost =
      perPackConsumables.vacuumBagTotalCost ??
      perPackConsumables.vacuumBagCostPerPack * totalPacks;
    const zipBagTotalCost = perPackConsumables.zipBagTotalCost ?? 0;
    const labelTotalCost =
      perPackConsumables.labelTotalCost ??
      perPackConsumables.labelCostPerPack * totalPacks;
    const totalPerPackConsumablesCost =
      perPackConsumables.totalCost ??
      vacuumBagTotalCost + zipBagTotalCost + labelTotalCost;

    return {
      perPackConsumables: {
        vacuumBagName: perPackConsumables.vacuumBagName,
        vacuumBagSpec: perPackConsumables.vacuumBagSpec,
        ...(perPackConsumables.zipBagName
          ? {
              zipBagName: perPackConsumables.zipBagName,
              zipBagSpec: perPackConsumables.zipBagSpec,
              zipBagUnitCost: perPackConsumables.zipBagUnitCost,
            }
          : {}),
        labelName: perPackConsumables.labelName,
        labelSpec: perPackConsumables.labelSpec,
        vacuumBagCostPerPack: perPackConsumables.vacuumBagCostPerPack,
        labelCostPerPack: perPackConsumables.labelCostPerPack,
        vacuumBagTotalCost,
        ...(perPackConsumables.zipBagsCount !== undefined
          ? {
              zipBagTotalCost,
              zipBagsCount: perPackConsumables.zipBagsCount,
            }
          : {}),
        labelTotalCost,
        totalCost: totalPerPackConsumablesCost,
        weightPerPack: perPackConsumables.weightPerPack,
        vacuumBagsCount: perPackConsumables.vacuumBagsCount ?? totalPacks,
        labelsCount: perPackConsumables.labelsCount ?? totalPacks,
        calculation:
          perPackConsumables.calculation ??
          `每袋¥${perPackConsumables.vacuumBagCostPerPack.toFixed(4)} + ¥${perPackConsumables.labelCostPerPack.toFixed(4)}，共${totalPacks}袋 = ¥${totalPerPackConsumablesCost.toFixed(2)}`,
      },
      shippingContainers: packagingResult.breakdown.shippingContainers.map(
        (container) => ({
          boxName: container.boxName,
          boxSpec: container.boxSpec,
          thermalBagName: container.thermalBagName,
          thermalBagSpec: container.thermalBagSpec,
          icePacks: container.icePacks,
          boxCost: container.cost,
          thermalBagCost: 0, // Included in total cost
          icePackCost: 0, // Included in total cost
          totalCost: container.cost,
          weight: container.weight,
          boxesCount: 1, // 每个容器1个泡沫箱
          thermalBagsCount: 1, // 每个容器1个保温袋
          calculation: `快递包装：${container.boxName} + ${container.thermalBagName} + 冰袋${container.icePacks}个 = ¥${container.cost.toFixed(2)}`,
        }),
      ),
    };
  }

  /**
   * 计算「一道菜」的原料成本与投料毛重。
   *
   * 从 calculateOrderPrice 中抽取（逐行等价），供两处复用：
   *   ① calculateOrderPrice —— 现有鲜食单菜定价
   *   ② calculateTastingPackPrice —— 试吃装多道菜合并定价
   *
   * ⚠️ 修改本方法会同时影响鲜食与试吃装两条线的售价。
   * 改动后必须跑 tests/domain/pricing/pricing-characterization.spec.ts（价格锁死测试）。
   */
  calculateRecipeCost(input: RecipeCostInput): RecipeCostResult {
    const { recipe, totalNetFoodWeightG, globalConfig } = input;

    // 生产投料毛重 (含烹饪损耗)，单位 kg
    const rawInputWeightKg =
      (totalNetFoodWeightG / 1000.0) * recipe.productionLossRate;

    let costIngredients = 0;
    const ingredientDetails: IngredientCostItem[] = [];
    const foodRatioTotalPercent = sumFoodRatioPercent(recipe.items);
    const recipeFoodExampleWeightG = this.getRecipeFoodExampleWeightG(
      recipe.items,
    );
    /**
     * 食材用量统一交给内核算（净需求 / 毛需求 / 只含损耗），
     * 这里只做成本换算。运算顺序与原先逐行一致，价格不受影响。
     *
     * 用「配方明细行」而不是食材 id 做键：同一种食材理论上可能出现两行。
     * 明细行没有 id 时用序号兜底，保证每行都有稳定键。
     */
    const foodRows = recipe.items
      .map((item, index) => ({
        item,
        itemId: item.id ?? `food-row-${index}`,
      }))
      .filter((row) => row.item.ingredient.type === IngredientType.FOOD);
    const foodItemIdByIdentity = new Map(
      foodRows.map((row) => [row.item, row.itemId] as const),
    );
    const customConsumptionFactorByItemId = new Map<string, number>();
    for (const row of foodRows) {
      if (
        hasCustomConsumptionFactor({
          inventoryTracked: row.item.ingredient.inventoryTracked,
          consumptionFactor: row.item.ingredient.consumptionFactor,
          calibrationCount: row.item.ingredient.calibrationCount,
        })
      ) {
        customConsumptionFactorByItemId.set(
          row.itemId,
          normalizeConsumptionFactor(row.item.ingredient.consumptionFactor),
        );
      }
    }
    const foodQuantityTable = buildFoodQuantityTable({
      items: foodRows.map((row) => ({ itemId: row.itemId })),
      totalNetWeightG: totalNetFoodWeightG,
      lossRate: recipe.productionLossRate,
      yieldRateByItemId: new Map(
        foodRows.map((row) => [
          row.itemId,
          row.item.ingredient.getEdibleYieldRate(),
        ]),
      ),
      consumptionFactorByItemId: customConsumptionFactorByItemId,
      ratioPercentByItemId: new Map(
        foodRows.map((row) => [row.itemId, row.item.ratioPercent]),
      ),
    });

    for (const item of recipe.items) {
      const ingredient = item.ingredient;

      console.log('[PricingService] Processing ingredient:', {
        name: ingredient.name,
        type: ingredient.type,
        ratioPercent: item.ratioPercent,
        nutrientTargetKey: item.nutrientTargetKey,
        nutrientTargetValue: item.nutrientTargetValue,
        supplementTargets: item.supplementTargets,
      });

      // --- A. 食材 (Food - Yield Rate Logic) ---
      if (ingredient.type === IngredientType.FOOD) {
        if (!item.ratioPercent) {
          throw new ValidationError(
            `ratio_percent is required for FOOD ingredient: ${ingredient.name}`,
          );
        }

        // 不含生产损耗和出肉率的净需求（用于前端显示和补剂用量计算）
        const quantityLine = foodQuantityTable.get(
          foodItemIdByIdentity.get(item) ?? '',
        );
        if (!quantityLine) {
          throw new ValidationError(
            `Unable to resolve quantity for FOOD ingredient: ${ingredient.name}`,
          );
        }
        const normalizedRatioPercent = quantityLine.normalizedRatioPercent;
        const itemNetNeededKg = quantityLine.netKg;

        // 出肉率 / 实耗系数校准（用于成本计算）
        const foodItemId = foodItemIdByIdentity.get(item) ?? '';
        const customConsumptionFactor =
          customConsumptionFactorByItemId.get(foodItemId);
        const yieldRate = ingredient.getEdibleYieldRate();
        const itemGrossPurchaseKg = quantityLine.grossKg;

        // 采购用量（仅含生产损耗率，不含出肉率）
        const itemPurchaseKg = quantityLine.purchaseKg;

        const unitCost = ingredient.getUnitCost();
        const grossPurchaseBaseAmount = this.convertFoodMassKgToBaseAmount(
          ingredient,
          itemGrossPurchaseKg,
        );
        const itemCost = grossPurchaseBaseAmount * unitCost;
        const unitCostLabel = ingredient.baseUnit === 'ML' ? '元/ml' : '元/g';
        const factorText =
          customConsumptionFactor !== undefined
            ? `× 实耗系数${customConsumptionFactor}`
            : `÷ 出成率${yieldRate}`;
        const foodCalculation =
          ingredient.baseUnit === 'ML'
            ? `净需求${itemNetNeededKg.toFixed(3)}kg ${factorText} × 损耗率${recipe.productionLossRate} = 毛需求${itemGrossPurchaseKg.toFixed(3)}kg ≈ ${grossPurchaseBaseAmount.toFixed(1)}ml（按密度${this.getFoodDensityGPerMl(ingredient).toFixed(3)}g/ml换算） × ${unitCost.toFixed(4)}${unitCostLabel} = ${itemCost.toFixed(2)}元`
            : `净需求${itemNetNeededKg.toFixed(3)}kg ${factorText} × 损耗率${recipe.productionLossRate} = 毛需求${itemGrossPurchaseKg.toFixed(3)}kg × ${unitCost.toFixed(4)}${unitCostLabel} = ${itemCost.toFixed(2)}元`;

        console.log('[PricingService] Food ingredient cost:', {
          name: ingredient.name,
          type: ingredient.type,
          baseUnit: ingredient.baseUnit,
          ratioPercent: item.ratioPercent,
          normalizedRatioPercent,
          foodRatioTotalPercent,
          itemNetNeededKg,
          yieldRate,
          itemGrossPurchaseKg,
          grossPurchaseBaseAmount,
          unitCost,
          itemCost,
        });

        const ingredientProperties = (ingredient.properties || {}) as any;
        const procurementSkuId =
          (ingredient as any).procurementSkuId ||
          ingredientProperties.procurement_sku_id ||
          undefined;
        const procurementSkuName =
          (ingredient as any).procurementSkuName ||
          ingredientProperties.procurement_sku_name ||
          undefined;
        // Collect detailed data
        ingredientDetails.push({
          recipeItemId: item.id,
          name: ingredient.name,
          type: 'FOOD',
          amount: itemGrossPurchaseKg, // 成本计算用量（含出肉率和生产损耗率）
          netAmount: itemNetNeededKg, // 净需求（不含生产损耗和出肉率）
          purchaseAmount: itemPurchaseKg, // 采购用量（仅含生产损耗率，不含出肉率）
          unit: 'kg',
          unitCost: unitCost,
          cost: itemCost,
          calculation: foodCalculation,
          purchaseChannel: ingredient.purchaseChannel || undefined,
          brand: ingredient.brand || undefined,
          productModel: ingredient.productModel || undefined,
          preparationMethod: item.preparationMethod || undefined,
          ingredientId: ingredient.id,
          procurementSkuId,
          procurementSkuName,
          displayUnit: 'g', // 前端显示时转换为克
          properties: ingredient.properties, // 添加完整properties
        });

        // Convert kg to g, then multiply by unit cost (per g)
        costIngredients += itemCost;
      }

      // --- B. 补剂 (Supplement - Raw Input Basis + Buffer Loss) ---
      else if (ingredient.type === IngredientType.SUPPLEMENT) {
        console.log('[PricingService] Processing SUPPLEMENT:', {
          name: ingredient.name,
          nutrientTargetKey: item.nutrientTargetKey,
          nutrientTargetValue: item.nutrientTargetValue,
          supplementTargets: item.supplementTargets,
        });

        const targets = this.resolveSupplementTargets(item, ingredient);
        const customLoss =
          ingredient.getProductionLossRate() ?? globalConfig.supplementLossRate;
        const unitCost = ingredient.getUnitCost();
        const addTimingEnum = (ingredient.properties as any)?.add_timing;
        const finalPrepMethod = resolveSupplementAddTimingLabel(addTimingEnum);
        const supplementUnit = this.getSupplementUnit(ingredient);
        // 车间实际投料与报价成本统一以生料下锅总重（净重 × 配方生产损耗率）为基数、不乘补剂损耗率；
        // 采购备货量（purchaseAmount）再乘补剂损耗率作为称量/撒漏余量（2026-12-24 老板确认口径）。
        const rawInputWeightG = rawInputWeightKg * 1000.0;

        console.log('[PricingService] SUPPLEMENT 添加时机:', {
          name: ingredient.name,
          addTimingEnum,
          finalPrepMethod,
        });

        let supplementDetail: IngredientCostItem | null = null;
        let targetCalculationError: unknown = null;

        if (targets.length > 0) {
          try {
            const dose = calculateSupplementDose({
              nutritionProfile: ingredient.nutritionProfile,
              targets,
              basisWeightG: rawInputWeightG,
              baseUnit: ingredient.baseUnit,
              displayUnit: ingredient.unitDisplayLabel,
              lossRate: 1,
            });
            const limitingTarget = dose.limitingTarget;
            const concentration = limitingTarget.concentration;
            const concentrationUnit = limitingTarget.concentrationUnit;
            const totalNutrientNeeded = limitingTarget.totalNutrientNeeded;
            const unitsWorkshop = dose.amount;
            const unitsPurchase = unitsWorkshop * customLoss;
            const targetVal = targets.find(
              (target) => target.fieldPath === limitingTarget.fieldPath,
            )!.targetValuePerKg;
            const isPerServingByGram = Boolean(
              limitingTarget.convertedFromServing &&
                limitingTarget.doseUnit === 'g',
            );
            const effectiveUnit = isPerServingByGram ? 'g' : supplementUnit;

            console.log('[PricingService] SUPPLEMENT concentration lookup:', {
              name: ingredient.name,
              targetKey: limitingTarget.fieldPath,
              targetVal,
              targets,
              targetBreakdown: dose.targetBreakdown,
              concentration,
            });

            const itemCost = unitsWorkshop * unitCost;

            console.log('[PricingService] SUPPLEMENT cost:', {
              name: ingredient.name,
              limitingTarget: limitingTarget.fieldPath,
              targetVal,
              totalFoodNetWeightKg: totalNetFoodWeightG / 1000.0,
              rawInputWeightKg,
              totalNutrientNeeded,
              unitsWorkshop,
              customLoss,
              unitsPurchase,
              unitCost,
              itemCost,
            });

            supplementDetail = {
              recipeItemId: item.id,
              name: ingredient.name,
              type: 'SUPPLEMENT',
              amount: unitsWorkshop,
              netAmount: unitsWorkshop,
              purchaseAmount: unitsPurchase,
              supplementBasis: 'RAW_INPUT',
              unit: effectiveUnit,
              unitCost: unitCost,
              cost: itemCost,
              calculation: `${limitingTarget.label}营养需求${totalNutrientNeeded.toFixed(3)}${concentrationUnit}（生料重${rawInputWeightKg.toFixed(3)}kg）÷ 浓度${concentration}${concentrationUnit} = 理论用量${unitsWorkshop.toFixed(3)}${effectiveUnit} × ${unitCost.toFixed(4)}元/${effectiveUnit} = ${itemCost.toFixed(2)}元（备货含损耗率${customLoss}：${unitsPurchase.toFixed(3)}${effectiveUnit}）`,
              purchaseChannel: ingredient.purchaseChannel || undefined,
              brand: ingredient.brand || undefined,
              productModel: ingredient.productModel || undefined,
              preparationMethod: finalPrepMethod,
              ingredientId: ingredient.id,
              displayUnit: effectiveUnit,
              properties: ingredient.properties,
              nutrientTargetKey: item.nutrientTargetKey || undefined,
              nutrientTargetValue: item.nutrientTargetValue || undefined,
              supplementTargets: targets,
              supplementRetailEnabled: ingredient.supplementRetailEnabled,
            };
          } catch (error) {
            targetCalculationError = error;
          }
        }

        if (!supplementDetail) {
          const fixedDose = this.resolveFixedSupplementDose(
            item,
            rawInputWeightG,
            recipeFoodExampleWeightG,
            customLoss,
          );

          if (!fixedDose) {
            if (targetCalculationError) {
              throw targetCalculationError;
            }
            throw new ValidationError(
              `supplementTargets or exampleWeight are required for SUPPLEMENT ingredient: ${ingredient.name}`,
            );
          }

          const itemCost = fixedDose.unitsTheoretical * unitCost;
          supplementDetail = {
            recipeItemId: item.id,
            name: ingredient.name,
            type: 'SUPPLEMENT',
            amount: fixedDose.unitsTheoretical,
            netAmount: fixedDose.unitsTheoretical,
            purchaseAmount: fixedDose.unitsNeeded,
            supplementBasis: 'RAW_INPUT',
            unit: supplementUnit,
            unitCost: unitCost,
            cost: itemCost,
            calculation: `按配方比例${fixedDose.ratioPercent.toFixed(3)}% × 生料投料重${rawInputWeightG.toFixed(1)}g = 车间用量${fixedDose.unitsTheoretical.toFixed(3)}${supplementUnit} × ${unitCost.toFixed(4)}元/${supplementUnit} = ${itemCost.toFixed(2)}元（备货含损耗率${customLoss}：${fixedDose.unitsNeeded.toFixed(3)}${supplementUnit}）`,
            purchaseChannel: ingredient.purchaseChannel || undefined,
            brand: ingredient.brand || undefined,
            productModel: ingredient.productModel || undefined,
            preparationMethod: finalPrepMethod,
            ingredientId: ingredient.id,
            displayUnit: supplementUnit,
            properties: ingredient.properties,
            nutrientTargetKey: item.nutrientTargetKey || undefined,
            nutrientTargetValue: item.nutrientTargetValue || undefined,
            supplementTargets: targets,
            supplementRetailEnabled: ingredient.supplementRetailEnabled,
          };
        }

        ingredientDetails.push(supplementDetail);

        costIngredients += supplementDetail.cost;
      }
      // Note: PACKAGING is handled separately below
    }

    return {
      costIngredients,
      ingredientDetails,
      rawInputWeightKg,
      foodRatioTotalPercent,
      recipeFoodExampleWeightG,
    };
  }
  private getRecipeFoodExampleWeightG(items: RecipeItem[]): number {
    return items.reduce((sum, item) => {
      if (item.ingredient.type !== IngredientType.FOOD) {
        return sum;
      }

      const exampleWeight = this.getPositiveNumber(item.exampleWeight);
      return exampleWeight ? sum + exampleWeight : sum;
    }, 0);
  }

  private resolveFixedSupplementDose(
    item: RecipeItem,
    totalNetFoodWeightG: number,
    recipeFoodExampleWeightG: number,
    lossRate: number,
  ): FixedSupplementDose | null {
    const exampleWeight = this.getPositiveNumber(item.exampleWeight);
    const ratioFromExample =
      exampleWeight && recipeFoodExampleWeightG > 0
        ? (exampleWeight / recipeFoodExampleWeightG) * 100
        : null;
    const ratioPercent =
      ratioFromExample ?? this.getPositiveNumber(item.ratioPercent);

    if (!ratioPercent) {
      return null;
    }

    const unitsTheoretical = totalNetFoodWeightG * (ratioPercent / 100);
    if (!Number.isFinite(unitsTheoretical) || unitsTheoretical <= 0) {
      return null;
    }

    return {
      ratioPercent,
      unitsTheoretical,
      unitsNeeded: unitsTheoretical * lossRate,
    };
  }

  /**
   * Resolve supplement targets for pricing, with a legacy fallback.
   * - Prefer structured `supplementTargets` (v2) when present.
   * - Otherwise derive a single target from legacy `nutrientTargetKey/Value`.
   * - Finally fall back to inferring the field from the ingredient name.
   */
  private resolveSupplementTargets(
    item: RecipeItem,
    ingredient: Ingredient,
  ): SupplementTarget[] {
    if (Array.isArray(item.supplementTargets) && item.supplementTargets.length > 0) {
      return item.supplementTargets;
    }

    const value = Number(item.nutrientTargetValue);
    if (!Number.isFinite(value) || value <= 0) {
      return [];
    }

    const legacyField = mapLegacySupplementTargetField(item.nutrientTargetKey);
    if (legacyField) {
      return [
        {
          fieldPath: legacyField.fieldPath,
          label: legacyField.label,
          targetValuePerKg: value,
          unit: legacyField.unit,
        },
      ];
    }

    const nameField = inferSupplementTargetFieldFromIngredientName(
      ingredient.name,
    );
    if (nameField) {
      return [
        {
          fieldPath: nameField.fieldPath,
          label: nameField.label,
          targetValuePerKg: value,
          unit: nameField.unit,
        },
      ];
    }

    return [];
  }

  private getPositiveNumber(value: unknown): number | null {
    const normalized = Number(value);
    return Number.isFinite(normalized) && normalized > 0 ? normalized : null;
  }

  private getSupplementUnit(ingredient: Ingredient): string {
    return (
      ingredient.baseUnitDisplayName ||
      ingredient.unitDisplayLabel ||
      (ingredient.baseUnit === 'G'
        ? 'g'
        : ingredient.baseUnit === 'ML'
          ? 'ml'
          : '个')
    );
  }

  private getFoodDensityGPerMl(ingredient: Ingredient): number {
    const density = Number((ingredient.properties as any)?.density_g_per_ml);
    if (!Number.isFinite(density) || density <= 0) {
      throw new ValidationError(
        `density_g_per_ml is required for ML-based FOOD ingredient: ${ingredient.name}`,
      );
    }

    return density;
  }

  private convertFoodMassKgToBaseAmount(
    ingredient: Ingredient,
    quantityKg: number,
  ): number {
    const quantityG = quantityKg * 1000;

    if (ingredient.baseUnit === 'ML') {
      const density = this.getFoodDensityGPerMl(ingredient);
      return quantityG / density;
    }

    return quantityG;
  }
}
