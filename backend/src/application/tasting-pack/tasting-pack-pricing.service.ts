/**
 * 试吃装定价（应用层）
 *
 * 职责：把「数据库里的食谱」变成「定价服务能算的输入」，并给出试吃装的完整报价
 * （单套成本拆解 + 目标利润率推导售价 + 运费），供三个场景复用：
 *   ① Web 后台「定价设置 → 试吃装」实时验算与「试吃装商品」配置页实时算价
 *   ② 小程序试吃装列表/详情/结算页报价
 *   ③ 40 袋自动/主动备货生产测算原料需求
 *
 * 口径说明：
 * - 全系统唯一标准规格：每道食谱固定 2 袋 × 100g
 * - 售价公式（包邮一口价 · 方式 A）：单套包邮价 = ceil(单套商品成本 ÷ (1 − targetMargin) + 单套冷链参考运费)
 * - 邮费按实际成本实加并入包邮价（不参与目标利润率加成），顾客端不单独收运费（amountShipping = 0）
 * - 豁免起订量校验，不产出划线价 / 立省金额 / 试吃倍率
 */

import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  PricingService,
  type RecipeItem as PricingRecipeItem,
  type TastingPackRecipeInput,
} from '../../domain/pricing/pricing.service';
import {
  applyPriceRounding,
  PriceRoundingMode,
} from '../../domain/pricing/price-rounding';
import type { Ingredient } from '../../domain/ingredient/ingredient.entity';
import { GlobalConfigService } from '../config/global-config.service';
import { ShippingService } from '../shipping/shipping.service';
import {
  TASTING_PACK_BAGS_PER_RECIPE,
  TASTING_PACK_SPEC_G,
  TastingPackConfigService,
} from './tasting-pack-config.service';
import { INGREDIENT_REPOSITORY } from '../ingredient/ingredient.service';
import { RECIPE_REPOSITORY } from '../dog/dog.service';
import {
  extractLegacyPreparationMethodIds,
  resolvePreparationMethodText,
} from '../recipe/preparation-method-text.util';

/** 一道菜在试吃装里的规格 */
export interface TastingPackRecipeSpec {
  recipeId: string;
  /** 这道菜装几袋（试吃装固定 2 袋；备货测算时可传 40 袋） */
  packageCount: number;
  /** 每袋多少克（试吃装固定 100g） */
  packageSpecG: number;
}

export interface TastingPackQuote {
  /** 单套商品总成本（四项成本之和，不含运费） */
  unitCost: number;
  /** 单套内含冷链参考运费（按 1 套含包材毛重算，实加进包邮价、不加成利润率） */
  unitShippingCost: number;
  /** 进位前理论单套包邮价 = unitCost / (1 - targetMargin) + unitShippingCost */
  rawUnitPrice: number;
  /** 每套实收包邮价（已按 priceRoundingMode 向上进位或手动覆盖） */
  unitPrice: number;
  /** 单套净毛利 = unitPrice - unitCost - unitShippingCost */
  unitProfit: number;
  /** 实际商品毛利率 = unitProfit / (unitPrice - unitShippingCost)（4 位小数） */
  actualMarginRate: number;
  /** 本次使用的目标利润率 */
  targetMargin: number;
  /** 本次使用的取整规则 */
  priceRoundingMode: PriceRoundingMode;
  /** 是否使用了手动指定售价 */
  isManualPrice: boolean;
  sets: number;
  amountProduct: number;
  amountShipping: number;
  amountTotal: number;
  totalNetFoodWeightG: number;
  totalPacks: number;
  totalWeightWithPackagingG: number;
  perRecipe: Array<{
    recipeId: string;
    recipeName: string;
    packageCount: number;
    packageSpecG: number;
    netWeightG: number;
    costIngredients: number;
  }>;
  costBreakdown: {
    costIngredients: number;
    costPackaging: number;
    costLabor: number;
    costOverhead: number;
    totalProductCost: number;
  };
}

@Injectable()
export class TastingPackPricingService {
  constructor(
    private readonly pricingService: PricingService,
    private readonly globalConfigService: GlobalConfigService,
    private readonly tastingPackConfigService: TastingPackConfigService,
    private readonly shippingService: ShippingService,
    private readonly prisma: PrismaService,
    @Inject(RECIPE_REPOSITORY)
    private readonly recipeRepository: {
      findLatestPublicById(id: string): Promise<any>;
      findById?(id: string): Promise<any>;
    },
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepository: {
      findByIds(ids: string[]): Promise<Ingredient[]>;
    },
  ) {}

  async loadPackContext(params: {
    specs: TastingPackRecipeSpec[];
    /** 仅用于已付款备货单在采购完成后建锅兜底（防止付款后食谱被下架导致已买食材无法进厨房） */
    allowUnpublishedFallback?: boolean;
  }): Promise<
    Array<{
      spec: TastingPackRecipeSpec;
      recipe: any;
      ingredientMap: Map<string, Ingredient>;
      prepMethodMap: Map<string, string>;
      netWeightG: number;
    }>
  > {
    const { specs, allowUnpublishedFallback = false } = params;
    if (!Array.isArray(specs) || specs.length === 0) {
      throw new NotFoundException('试吃装至少要配置一道菜');
    }

    const recipes = await Promise.all(
      specs.map(async (spec) => {
        const pub = await this.recipeRepository.findLatestPublicById(
          spec.recipeId,
        );
        if (pub || !allowUnpublishedFallback) return pub;
        if (typeof this.recipeRepository.findById === 'function') {
          const fallback = await this.recipeRepository.findById(spec.recipeId);
          if (fallback) return fallback;
        }
        if (typeof this.prisma.recipe?.findFirst === 'function') {
          return this.prisma.recipe.findFirst({
            where: {
              OR: [{ recipeId: spec.recipeId }, { id: spec.recipeId }],
            },
            include: { items: true },
            orderBy: { version: 'desc' },
          });
        }
        return null;
      }),
    );

    const missing = specs
      .map((spec, index) => ({ spec, recipe: recipes[index] }))
      .filter((entry) => !entry.recipe)
      .map((entry) => entry.spec.recipeId);
    if (missing.length > 0) {
      throw new NotFoundException(
        `食谱没有已公开的版本: ${missing.join(', ')}`,
      );
    }

    const allIngredientIds = Array.from(
      new Set(
        recipes.flatMap((recipe) =>
          (recipe.items || []).map((item: any) => item.ingredientId),
        ),
      ),
    );
    const ingredients = await this.ingredientRepository.findByIds(
      allIngredientIds,
    );
    const catalogById = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );

    const prepMethodMap = await this.loadPreparationMethodNameMap(
      recipes.flatMap((recipe) =>
        (recipe.items || []).map((item: any) => item.preparationMethod),
      ),
    );

    return specs.map((spec, index) => {
      const recipe = recipes[index];
      const ingredientMap = new Map<string, Ingredient>();
      for (const ri of recipe.items || []) {
        const ingredient = catalogById.get(ri.ingredientId);
        if (!ingredient) {
          throw new NotFoundException(`原料不存在: ${ri.ingredientId}`);
        }
        ingredientMap.set(ri.ingredientId, ingredient);
      }

      return {
        spec,
        recipe,
        ingredientMap,
        prepMethodMap,
        netWeightG: spec.packageCount * spec.packageSpecG,
      };
    });
  }

  async buildPackRecipes(params: {
    specs: TastingPackRecipeSpec[];
  }): Promise<TastingPackRecipeInput[]> {
    const contexts = await this.loadPackContext(params);

    return contexts.map((context) => {
      const { recipe, ingredientMap, prepMethodMap, spec } = context;
      const pricingItems: PricingRecipeItem[] = (recipe.items || []).map(
        (ri: any) => {
          const ingredient = ingredientMap.get(ri.ingredientId)!;
          return {
            id: ri.id,
            ingredientId: ingredient.id,
            ingredient,
            preparationMethod:
              resolvePreparationMethodText(ri.preparationMethod, prepMethodMap, {
                preserveUnresolvedLegacy: false,
              }) ?? null,
            ratioPercent: ri.ratioPercent ?? null,
            exampleWeight: ri.exampleWeight ?? null,
            nutrientTargetKey: ri.nutrientTargetKey ?? null,
            nutrientTargetValue: ri.nutrientTargetValue ?? null,
            supplementTargets: ri.supplementTargets ?? null,
          };
        },
      );

      return {
        recipe: {
          id: recipe.recipeId ?? recipe.id,
          name: recipe.name,
          productionLossRate: recipe.productionLossRate,
          batchLaborHours: recipe.batchLaborHours || 2.0,
          items: pricingItems,
        },
        packageCount: spec.packageCount,
        packageSpecG: spec.packageSpecG,
      };
    });
  }

  /**
   * 试吃装报价（固定 2 袋 × 100g 口径，按目标利润率算价 + 包邮一口价含冷链运费）。
   */
  async quote(params: {
    specs: TastingPackRecipeSpec[];
    sets?: number;
    /** 商品手动定价覆盖（后台按商品设置）；有值时跳过自动算价 */
    manualUnitPrice?: number | null;
    /** 后台实时验算时临时覆盖目标利润率（不落库） */
    targetMarginOverride?: number | null;
    /** 后台实时验算时临时覆盖取整方式（不落库） */
    priceRoundingModeOverride?: PriceRoundingMode | null;
  }): Promise<TastingPackQuote> {
    const sets = this.normalizeSets(params.sets);
    const normalizedSpecs: TastingPackRecipeSpec[] = params.specs.map((spec) => ({
      recipeId: spec.recipeId,
      packageCount: TASTING_PACK_BAGS_PER_RECIPE,
      packageSpecG: TASTING_PACK_SPEC_G,
    }));

    const [packRecipes, globalConfig, packConfig] = await Promise.all([
      this.buildPackRecipes({ specs: normalizedSpecs }),
      this.globalConfigService.getGlobalConfig(),
      this.tastingPackConfigService.getConfig(),
    ]);

    const targetMargin =
      typeof params.targetMarginOverride === 'number' &&
      Number.isFinite(params.targetMarginOverride) &&
      params.targetMarginOverride >= 0 &&
      params.targetMarginOverride <= 0.7
        ? params.targetMarginOverride
        : packConfig.targetMargin;
    const roundingMode =
      params.priceRoundingModeOverride ?? packConfig.priceRoundingMode;

    const pricing = await this.pricingService.calculateTastingPackPrice({
      recipes: packRecipes,
      targetMargin,
      globalConfig,
    });

    const manualUnitPrice =
      typeof params.manualUnitPrice === 'number' &&
      Number.isFinite(params.manualUnitPrice) &&
      params.manualUnitPrice > 0
        ? this.roundMoney(params.manualUnitPrice)
        : null;

    const unitCost = this.roundMoney(pricing.totalProductCost);
    const singleSetWeightWithPackagingG =
      pricing.totalNetFoodWeightG + (pricing.weightPackagingG || 0);
    const totalWeightWithPackagingG = singleSetWeightWithPackagingG * sets;

    let singleSetShippingFee = 0;
    try {
      const shippingResult =
        await this.shippingService.calculateShippingFeePreview({
          totalWeightG: singleSetWeightWithPackagingG,
          shippingTemplateId: null,
        });
      const rawFee = Number(shippingResult?.amountShipping);
      if (!Number.isFinite(rawFee) || rawFee < 0) {
        throw new Error(`Invalid shipping fee preview result: ${rawFee}`);
      }
      singleSetShippingFee = rawFee;
    } catch (error) {
      console.error('[TastingPackPricing] 运费计算失败:', error);
      throw new ServiceUnavailableException(
        '冷链运费模板计算失败，暂无法生成试吃装报价，请检查运费模板配置后重试',
      );
    }

    const unitShippingCost = this.roundMoney(singleSetShippingFee);
    const rawUnitPriceNumber =
      pricing.totalProductCost / (1 - targetMargin) + unitShippingCost;
    const rawUnitPrice = this.roundMoney(rawUnitPriceNumber);
    const autoUnitPrice = applyPriceRounding(rawUnitPriceNumber, roundingMode);
    const unitPrice = manualUnitPrice ?? autoUnitPrice;
    const unitProfit = this.roundMoney(
      unitPrice - unitCost - unitShippingCost,
    );
    const productRevenueAfterShipping = Math.max(
      0,
      unitPrice - unitShippingCost,
    );
    const actualMarginRate =
      productRevenueAfterShipping > 0
        ? Math.round((unitProfit / productRevenueAfterShipping) * 10000) / 10000
        : 0;

    // 试吃装为含邮费包邮一口价：顾客端不再单独收运费（amountShipping = 0）
    const amountProduct = this.roundMoney(unitPrice * sets);
    const amountShipping = 0;

    return {
      unitCost,
      unitShippingCost,
      rawUnitPrice,
      unitPrice,
      unitProfit,
      actualMarginRate,
      targetMargin,
      priceRoundingMode: roundingMode,
      isManualPrice: manualUnitPrice !== null,
      sets,
      amountProduct,
      amountShipping,
      amountTotal: amountProduct,
      totalNetFoodWeightG: pricing.totalNetFoodWeightG * sets,
      totalPacks: pricing.totalPacks * sets,
      totalWeightWithPackagingG,
      perRecipe: pricing.perRecipe.map((entry) => ({
        recipeId: entry.recipeId,
        recipeName: entry.recipeName,
        packageCount: entry.packageCount,
        packageSpecG: entry.packageSpecG,
        netWeightG: entry.totalNetFoodWeightG * sets,
        costIngredients: this.roundMoney(entry.costIngredients * sets),
      })),
      costBreakdown: {
        costIngredients: this.roundMoney(pricing.costIngredients * sets),
        costPackaging: this.roundMoney(pricing.costPackaging * sets),
        costLabor: this.roundMoney(pricing.costLabor * sets),
        costOverhead: this.roundMoney(pricing.costOverhead * sets),
        totalProductCost: this.roundMoney(pricing.totalProductCost * sets),
      },
    };
  }

  /**
   * 备货用料测算：做 N 套（或单食谱 40 袋 × 100g）需要哪些原料、各多少。
   */
  async buildStockRequirement(params: {
    specs: TastingPackRecipeSpec[];
    sets: number;
  }): Promise<{
    sets: number;
    totalNetFoodWeightG: number;
    totalPacks: number;
    ingredientDetails: Array<Record<string, any>>;
    perRecipe: Array<{
      recipeId: string;
      recipeName: string;
      netWeightG: number;
      packageCount: number;
      packageSpecG: number;
    }>;
  }> {
    const sets = this.normalizeSets(params.sets);

    const [packRecipes, globalConfig, packConfig] = await Promise.all([
      this.buildPackRecipes({ specs: params.specs }),
      this.globalConfigService.getGlobalConfig(),
      this.tastingPackConfigService.getConfig(),
    ]);

    const pricing = await this.pricingService.calculateTastingPackPrice({
      recipes: packRecipes,
      targetMargin: packConfig.targetMargin,
      globalConfig,
    });

    return {
      sets,
      totalNetFoodWeightG: pricing.totalNetFoodWeightG * sets,
      totalPacks: pricing.totalPacks * sets,
      ingredientDetails: pricing.ingredientDetails.map((detail) => ({
        ...detail,
        amount: detail.amount * sets,
        netAmount:
          detail.netAmount === undefined ? undefined : detail.netAmount * sets,
        purchaseAmount:
          detail.purchaseAmount === undefined
            ? undefined
            : detail.purchaseAmount * sets,
        cost: detail.cost * sets,
      })),
      perRecipe: pricing.perRecipe.map((entry) => ({
        recipeId: entry.recipeId,
        recipeName: entry.recipeName,
        netWeightG: entry.totalNetFoodWeightG * sets,
        packageCount: entry.packageCount * sets,
        packageSpecG: entry.packageSpecG,
      })),
    };
  }

  private normalizeSets(sets: number | undefined): number {
    const value = Number(sets ?? 1);
    if (!Number.isInteger(value) || value < 1) {
      return 1;
    }
    return value;
  }

  private roundMoney(value: number): number {
    return Math.round(value * 100) / 100;
  }

  private async loadPreparationMethodNameMap(
    values: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = extractLegacyPreparationMethodIds(values);
    if (ids.length === 0) {
      return new Map();
    }

    const methods = await this.prisma.preparationMethod.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });

    return new Map(
      methods.map((method: { id: string; name: string }) => [
        method.id,
        method.name,
      ]),
    );
  }
}
