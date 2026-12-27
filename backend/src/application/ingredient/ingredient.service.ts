/**
 * Ingredient Application Service
 * Application layer service for Ingredient domain operations
 */

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { IngredientRepository } from '../../domain/ingredient/ingredient.repository';
import { Ingredient } from '../../domain/ingredient';
import { IngredientCostHistoryService } from './ingredient-cost-history.service';
import { findPackagingReferences } from './packaging-config-references';
import { PrismaService } from '../../infrastructure/prisma.service';
import { wouldWipeExistingPrice } from '../../domain/ingredient/price-gate';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import {
  IngredientType,
  BaseUnit,
  IngredientProcurementStrategy,
} from '../../domain/ingredient/enums';
import {
  areNutritionProfilesSemanticallyEqual,
  normalizeNutritionProfileForWrite,
} from '../../domain/ingredient/nutrition-profile.utils';
import type { NutritionProfile, SupplementProperties } from '../../domain/ingredient/types';
import {
  evaluateSupplementIssues,
  resolveSupplementDisplayUnit,
  type SupplementIssueConcentration,
  type SupplementIssueEquivalenceGroup,
  type SupplementIssuePhysicalForm,
} from '../supplement-shop/supplement-catalog-issues';
import { NutritionFoodService } from '../nutrition-food/nutrition-food.service';
import { SupplementEquivalenceService } from '../supplement-shop/supplement-equivalence.service';
import { SupplementDosageService } from '../supplement-shop/supplement-dosage.service';

export const INGREDIENT_REPOSITORY = Symbol('INGREDIENT_REPOSITORY');

/**
 * 该原料是否进入日常库存/备货体系：
 * 开启「用于采购/生产」，或属于「补剂商城在售」。
 */
export function isIngredientInventoryActive(params: {
  type: IngredientType | string;
  procurementEnabled?: boolean | null;
  supplementRetailEnabled?: boolean | null;
}): boolean {
  return Boolean(
    params.procurementEnabled ||
      (params.type === IngredientType.SUPPLEMENT &&
        params.supplementRetailEnabled),
  );
}

/**
 * 该原料是否必须填写安全库存（允许填 0，不能为空）：
 * 仅「用于采购/生产（或补剂商城在售）」且「需要入库」的原料必填。
 */
export function requiresIngredientSafetyStock(params: {
  type: IngredientType | string;
  procurementEnabled?: boolean | null;
  supplementRetailEnabled?: boolean | null;
  inventoryTracked?: boolean | null;
}): boolean {
  return (
    params.inventoryTracked !== false && isIngredientInventoryActive(params)
  );
}

export interface CreateIngredientDto {
  name: string;
  type: IngredientType;
  procurementStrategy?: IngredientProcurementStrategy;
  diyEnabled?: boolean;
  procurementEnabled?: boolean;
  inventoryTracked?: boolean;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  notes?: string | null;
  baseUnit: string;
  baseUnitDisplayName?: string | null;
  unitDisplayLabel?: string | null;
  purchaseUnit?: string | null;
  purchaseToBaseRatio?: number | null;
  currentPricePerPurchaseUnit?: number | null;
  effectivePricePerPurchaseUnit?: number | null;
  weightG?: number | null;
  maxCapacityG?: number | null;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
  properties: Record<string, any>;
  nutritionProfile?: NutritionProfile | null;
  tagIds?: string[];
  physicalForm?: string | null;
  isOilBased?: boolean;
  supplementRetailEnabled?: boolean;
  shelfLifeMonths?: number | null;
  storageCondition?: string | null;
  openedShelfLifeDays?: number | null;
}

export interface UpdateIngredientDto {
  name?: string;
  procurementStrategy?: IngredientProcurementStrategy;
  diyEnabled?: boolean;
  procurementEnabled?: boolean;
  inventoryTracked?: boolean;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  notes?: string | null;
  baseUnit?: BaseUnit;
  baseUnitDisplayName?: string | null;
  unitDisplayLabel?: string | null;
  purchaseUnit?: string | null;
  purchaseToBaseRatio?: number | null;
  currentPricePerPurchaseUnit?: number | null;
  effectivePricePerPurchaseUnit?: number | null;
  weightG?: number | null;
  maxCapacityG?: number | null;
  safetyStock?: number | null;
  reorderPoint?: number | null;
  targetStock?: number | null;
  properties?: Record<string, any>;
  nutritionProfile?: NutritionProfile | null;
  tagIds?: string[];
  type?: IngredientType;
  physicalForm?: string | null;
  isOilBased?: boolean;
  supplementRetailEnabled?: boolean;
  shelfLifeMonths?: number | null;
  storageCondition?: string | null;
  openedShelfLifeDays?: number | null;
  confirmForce?: boolean;
  forcePriceChange?: boolean;
  operatorId?: string | null;
}

export interface UpdateIngredientPriceDto {
  currentPricePerPurchaseUnit: number;
  forcePriceChange?: boolean;
}

@Injectable()
export class IngredientService {
  constructor(
    @Inject(INGREDIENT_REPOSITORY)
    private readonly ingredientRepository: IngredientRepository,
    private readonly costHistory: IngredientCostHistoryService,
    /**
     * 只用来做"有采购商品时不许改记账单位"的守卫（2026-11-11）。
     * 可选注入：单测和内存仓储模式（没有 Prisma）也能构造。
     */
    @Optional()
    private readonly prisma?: PrismaService,
    @Optional()
    private readonly nutritionFoodService?: NutritionFoodService,
    @Optional()
    private readonly supplementEquivalenceService?: SupplementEquivalenceService,
    @Optional()
    private readonly supplementDosageService?: SupplementDosageService,
  ) {}

  /**
   * 生产门禁（2026-11-15）：同一等价组最多 2 个产品同时开生产。
   * 允许 2 个是为了覆盖「换料过渡期」；超过 2 个说明有人手滑开了并不在用的产品。
   */
  private async assertProductionPoolLimitOnEnable(input: {
    ingredientId: string;
    previousEnabled: boolean;
    nextEnabled: boolean;
  }): Promise<void> {
    if (input.nextEnabled !== true || input.previousEnabled === true) return;
    if (!this.prisma) return;

    const current = await this.prisma.ingredient.findUnique({
      where: { id: input.ingredientId },
      select: { equivalenceGroupId: true },
    });
    if (!current?.equivalenceGroupId) return;

    await this.assertProductionPoolLimit(
      current.equivalenceGroupId,
      input.ingredientId,
    );
  }

  private async assertProductionPoolLimit(
    groupId: string,
    selfId: string,
  ): Promise<void> {
    if (!this.prisma) return;
    const enabled = await this.prisma.ingredient.findMany({
      where: {
        equivalenceGroupId: groupId,
        id: { not: selfId },
        procurementEnabled: true,
      },
      select: { name: true },
    });
    if (enabled.length >= 2) {
      throw new BadRequestException(
        `同一等价组最多允许 2 个产品同时用于生产，请先关闭不用的一个：${enabled
          .map((item) => item.name)
          .join('、')}`,
      );
    }
  }

  private resolveBaseUnitDisplayName(
    dto: Pick<UpdateIngredientDto, 'baseUnitDisplayName' | 'unitDisplayLabel'>,
    fallback: string | null = null,
  ): string | null {
    if (dto.baseUnitDisplayName !== undefined) {
      return dto.baseUnitDisplayName;
    }

    if (dto.unitDisplayLabel !== undefined) {
      return dto.unitDisplayLabel;
    }

    return fallback;
  }

  private normalizeOptionalText(value: string | null | undefined): string | null {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private resolvePurchaseUnitForPersistence(
    dto: {
      purchaseUnit?: string | null;
      baseUnit?: string | null;
      baseUnitDisplayName?: string | null;
      unitDisplayLabel?: string | null;
    },
    fallback: string | null = null,
  ): string {
    return (
      this.normalizeOptionalText(dto.purchaseUnit) ??
      this.normalizeOptionalText(this.resolveBaseUnitDisplayName(dto)) ??
      this.normalizeOptionalText(fallback) ??
      this.normalizeOptionalText(dto.baseUnit) ??
      BaseUnit.PCS
    );
  }

  private resolvePropertiesForPersistence(input: {
    type: IngredientType;
    properties: Record<string, any>;
    nutritionProfile: NutritionProfile | null;
  }): Record<string, any> {
    if (input.type !== IngredientType.SUPPLEMENT) {
      return input.properties;
    }

    const supplementProperties = {
      ...(input.properties as SupplementProperties),
    };

    return supplementProperties;
  }

  /**
   * Get ingredient by ID
   */
  async getIngredientById(id: string): Promise<Ingredient> {
    const ingredient = await this.ingredientRepository.findById(id);
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }
    return ingredient;
  }

  /**
   * Get all ingredients
   */
  async getAllIngredients(): Promise<Ingredient[]> {
    return this.ingredientRepository.findAll();
  }

  /**
   * Get ingredients by type
   */
  async getIngredientsByType(type: IngredientType): Promise<Ingredient[]> {
    return this.ingredientRepository.findByType(type);
  }

  /**
   * Get ingredients by IDs
   */
  async getIngredientsByIds(ids: string[]): Promise<Ingredient[]> {
    return this.ingredientRepository.findByIds(ids);
  }

  /**
   * Create ingredient
   */
  async createIngredient(dto: CreateIngredientDto): Promise<Ingredient> {
    const normalizedProfile = normalizeNutritionProfileForWrite(
      dto.nutritionProfile ?? null,
    );
    const normalizedProperties = this.resolvePropertiesForPersistence({
      type: dto.type,
      properties: dto.properties,
      nutritionProfile: normalizedProfile,
    });
    const purchaseUnit = this.resolvePurchaseUnitForPersistence(dto);
    const purchaseToBaseRatio = dto.purchaseToBaseRatio ?? 1;
    this.assertFoodPurchaseRatioInvariant(dto.type, purchaseToBaseRatio);
    const currentPricePerPurchaseUnit = dto.currentPricePerPurchaseUnit ?? 0;
    const procurementEnabled = dto.procurementEnabled ?? false;
    const supplementRetailEnabled = dto.supplementRetailEnabled ?? false;
    const inventoryTracked = dto.inventoryTracked ?? true;
    const normalizedSafetyStock = this.resolveSafetyStockForPersistence({
      type: dto.type,
      procurementEnabled,
      supplementRetailEnabled,
      inventoryTracked,
      safetyStock: dto.safetyStock ?? null,
      enforceRequired: true,
    });

    const ingredient = new Ingredient(
      crypto.randomUUID(),
      dto.name,
      dto.type,
      dto.procurementStrategy ?? IngredientProcurementStrategy.DAILY_PURCHASE,
      dto.diyEnabled ?? false,
      procurementEnabled,
      dto.brand ?? null,
      dto.productModel ?? null,
      dto.purchaseChannel ?? null,
      dto.notes ?? null,
      dto.baseUnit as any,
      this.resolveBaseUnitDisplayName(dto),
      purchaseUnit,
      purchaseToBaseRatio,
      currentPricePerPurchaseUnit,
      // 2026-11-06：生效价并入当前价（构造参数已废弃，只为兼容签名）
      currentPricePerPurchaseUnit,
      dto.weightG ?? null,
      dto.maxCapacityG ?? null,
      normalizedSafetyStock,
      null,
      null,
      normalizedProperties,
      normalizedProfile,
      supplementRetailEnabled,
      null,
      inventoryTracked,
      1,
      0,
      false,
      null,
      {
        physicalForm: dto.physicalForm ?? null,
        isOilBased: dto.isOilBased ?? false,
        shelfLifeMonths: dto.shelfLifeMonths ?? null,
        storageCondition: dto.storageCondition ?? null,
        openedShelfLifeDays: dto.openedShelfLifeDays ?? null,
      },
    );

    const shouldSyncNutrition =
      Boolean(normalizedProfile) &&
      dto.type !== IngredientType.PACKAGING &&
      Boolean(this.nutritionFoodService);

    if (shouldSyncNutrition) {
      return this.ingredientRepository.save(ingredient, dto.tagIds, {
        afterSaveInTx: async (tx) => {
          await this.nutritionFoodService!.syncIngredientNutritionToPrimaryFoodInTx(
            tx,
            {
              ingredientId: ingredient.id,
              ingredientName: ingredient.name,
              ingredientType: ingredient.type,
              nutritionProfile: normalizedProfile,
            },
          );
        },
      });
    }

    return this.ingredientRepository.save(ingredient, dto.tagIds);
  }

  /**
   * Update ingredient
   */
  async updateIngredient(
    id: string,
    dto: UpdateIngredientDto,
    options?: {
      onBecameUntrackedInTx?: (tx: any, ingredient: Ingredient) => Promise<void>;
    },
  ): Promise<Ingredient> {
    const existing = await this.ingredientRepository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }

    if (dto.type !== undefined && dto.type !== existing.type) {
      throw new BadRequestException('已创建原料的类型不可修改');
    }

    /**
     * 记账单位（克/毫升/个）不能在有采购商品、库存流水或配方引用时改。
     */
    if (
      dto.baseUnit !== undefined &&
      String(dto.baseUnit) !== String(existing.baseUnit)
    ) {
      if (this.prisma) {
        const [skuCount, ledgerCount, recipeCount] = await Promise.all([
          typeof this.prisma.procurementSku?.count === 'function'
            ? this.prisma.procurementSku.count({ where: { ingredientId: id } })
            : Promise.resolve(0),
          typeof this.prisma.inventoryLedgerEntry?.count === 'function'
            ? this.prisma.inventoryLedgerEntry.count({
                where: { ingredientId: id },
              })
            : Promise.resolve(0),
          typeof this.prisma.recipeItem?.count === 'function'
            ? this.prisma.recipeItem.count({ where: { ingredientId: id } })
            : Promise.resolve(0),
        ]);
        const unitBlockers: string[] = [];
        if (skuCount > 0) {
          unitBlockers.push(`${skuCount} 个采购商品（含已停用）`);
        }
        if (ledgerCount > 0) {
          unitBlockers.push(`${ledgerCount} 条库存流水`);
        }
        if (recipeCount > 0) {
          unitBlockers.push(`${recipeCount} 处配方引用`);
        }
        if (unitBlockers.length > 0) {
          throw new BadRequestException(
            `这道原料还有 ${unitBlockers.join('、')}，不能改记账单位（否则所有换算倍数、库存与用量都会失灵）`,
          );
        }
      }
    }

    const nextType = dto.type !== undefined ? dto.type : existing.type;
    const nextNutritionProfile =
      dto.nutritionProfile !== undefined
        ? normalizeNutritionProfileForWrite(dto.nutritionProfile)
        : existing.nutritionProfile;
    const nextProperties = this.resolvePropertiesForPersistence({
      type: nextType,
      properties: dto.properties !== undefined ? dto.properties : existing.properties,
      nutritionProfile: nextNutritionProfile,
    });
    const nextBaseUnit =
      dto.baseUnit !== undefined ? dto.baseUnit : existing.baseUnit;
    const nextUnitDisplayLabel = this.resolveBaseUnitDisplayName(
      dto,
      existing.unitDisplayLabel,
    );
    const nextPurchaseUnit =
      dto.purchaseUnit !== undefined
        ? this.resolvePurchaseUnitForPersistence(
            {
              purchaseUnit: dto.purchaseUnit,
              baseUnit: nextBaseUnit,
              baseUnitDisplayName: nextUnitDisplayLabel,
              unitDisplayLabel: nextUnitDisplayLabel,
            },
            existing.purchaseUnit,
          )
        : this.resolvePurchaseUnitForPersistence(
            {
              purchaseUnit: existing.purchaseUnit,
              baseUnit: nextBaseUnit,
              baseUnitDisplayName: nextUnitDisplayLabel,
              unitDisplayLabel: nextUnitDisplayLabel,
            },
          );
    const nextPurchaseToBaseRatio =
      dto.purchaseToBaseRatio ?? existing.purchaseToBaseRatio ?? 1;
    // 2026-11-06：生效价并入当前价。老客户端只传 effectivePrice 时按当前价处理。
    const rawSubmittedPrice =
      dto.currentPricePerPurchaseUnit ?? dto.effectivePricePerPurchaseUnit;
    const nextCurrentPricePerPurchaseUnit =
      rawSubmittedPrice ?? existing.currentPricePerPurchaseUnit ?? 0;
    const nextEffectivePricePerPurchaseUnit = nextCurrentPricePerPurchaseUnit;

    // 食材成本只能由建档 SKU 或采购报销写入；若表单原样回传旧价（差异 <= 1e-6）则不误拦。
    if (
      nextType === IngredientType.FOOD &&
      rawSubmittedPrice !== undefined &&
      Math.abs(
        Number(rawSubmittedPrice) - Number(existing.currentPricePerPurchaseUnit),
      ) > 1e-6
    ) {
      throw new BadRequestException(
        `「${existing.name}」是食材，成本只能由「建档时的采购商品」或「采购报销」写入，不能手工改价`,
      );
    }

    // 食材的采购换算恒为 1（成本口径 = 每基准单位），别处不要试图改它。
    this.assertFoodPurchaseRatioInvariant(nextType, nextPurchaseToBaseRatio);

    const nextProcurementEnabled =
      dto.procurementEnabled !== undefined
        ? dto.procurementEnabled
        : existing.procurementEnabled;
    const nextSupplementRetailEnabled =
      dto.supplementRetailEnabled !== undefined
        ? dto.supplementRetailEnabled
        : existing.supplementRetailEnabled;
    const nextInventoryTracked =
      dto.inventoryTracked !== undefined
        ? dto.inventoryTracked
        : existing.inventoryTracked;
    const nextPhysicalForm =
      dto.physicalForm !== undefined ? dto.physicalForm : existing.physicalForm;
    const nextIsOilBased =
      dto.isOilBased !== undefined ? dto.isOilBased : existing.isOilBased;
    const nextShelfLifeMonths =
      dto.shelfLifeMonths !== undefined
        ? dto.shelfLifeMonths
        : existing.shelfLifeMonths;
    const nextStorageCondition =
      dto.storageCondition !== undefined
        ? dto.storageCondition
        : existing.storageCondition;
    const nextOpenedShelfLifeDays =
      dto.openedShelfLifeDays !== undefined
        ? dto.openedShelfLifeDays
        : existing.openedShelfLifeDays;

    await this.assertProductionPoolLimitOnEnable({
      ingredientId: existing.id,
      previousEnabled: existing.procurementEnabled,
      nextEnabled: nextProcurementEnabled,
    });

    this.assertPriceNotWipedToZero({
      ingredientName: existing.name,
      previousPrice: existing.currentPricePerPurchaseUnit,
      nextPrice: nextCurrentPricePerPurchaseUnit,
    });

    // 非食材改价或换算倍数变动：按折合每基准单位成本校验 5 倍跳变，并在事务内留痕。
    const prevUnitCost =
      perBaseUnitCost(
        existing.currentPricePerPurchaseUnit,
        existing.purchaseToBaseRatio,
      ) ?? 0;
    const nextUnitCost =
      perBaseUnitCost(
        nextCurrentPricePerPurchaseUnit,
        nextPurchaseToBaseRatio,
      ) ?? 0;
    const priceChanged =
      Math.abs(
        Number(nextCurrentPricePerPurchaseUnit) -
          Number(existing.currentPricePerPurchaseUnit),
      ) > 1e-6;
    const ratioChanged =
      Math.abs(
        Number(nextPurchaseToBaseRatio) - Number(existing.purchaseToBaseRatio),
      ) > 1e-6;
    const unitCostChanged =
      nextType !== IngredientType.FOOD && (priceChanged || ratioChanged);

    if (unitCostChanged && !dto.forcePriceChange) {
      this.assertPriceChangeNotAbsurd({
        ingredientName: existing.name,
        previousPrice: prevUnitCost,
        nextPrice: nextUnitCost,
      });
    }

    // 补剂商城上架开启或修改上架门槛字段时：在写入前跑纯函数体检（严禁调用非事务的 updateCatalogItem）。
    // 注意：仅局部更新 nutritionProfile 时不拦截存量缺物理形态/保质期的旧补剂（保持既有契约）。
    const retailRelevantFieldTouched =
      existing.supplementRetailEnabled !== true ||
      dto.physicalForm !== undefined ||
      dto.shelfLifeMonths !== undefined ||
      dto.storageCondition !== undefined ||
      dto.currentPricePerPurchaseUnit !== undefined ||
      dto.purchaseToBaseRatio !== undefined ||
      dto.baseUnit !== undefined ||
      dto.unitDisplayLabel !== undefined ||
      dto.purchaseUnit !== undefined ||
      dto.properties !== undefined;
    if (
      nextType === IngredientType.SUPPLEMENT &&
      nextSupplementRetailEnabled === true &&
      retailRelevantFieldTouched
    ) {
      await this.assertSupplementRetailReadyForEnable({
        ingredientId: existing.id,
        name: dto.name !== undefined ? dto.name : existing.name,
        price: nextCurrentPricePerPurchaseUnit,
        purchaseToBaseRatio: nextPurchaseToBaseRatio,
        physicalForm: nextPhysicalForm,
        baseUnit: nextBaseUnit,
        unitDisplayLabel: nextUnitDisplayLabel,
        purchaseUnit: nextPurchaseUnit,
        properties: nextProperties,
        nutritionProfile: nextNutritionProfile,
        shelfLifeMonths: nextShelfLifeMonths,
        storageCondition: nextStorageCondition,
      });
    }

    // 关停采购或补剂商城上架前：检查在用食谱、剩余库存及是否等价组最后在售项。
    const disablingProcurement =
      existing.procurementEnabled === true && nextProcurementEnabled === false;
    const disablingRetail =
      existing.supplementRetailEnabled === true &&
      nextSupplementRetailEnabled === false;
    if ((disablingProcurement || disablingRetail) && !dto.confirmForce) {
      await this.assertDisableSafeOrThrowConfirm({
        ingredientId: existing.id,
        name: existing.name,
        disablingProcurement,
        disablingRetail,
      });
    }

    const rawNextSafetyStock =
      dto.safetyStock !== undefined ? dto.safetyStock : existing.safetyStock;
    // 仅当本次请求来自标准原料表单或直接变更库存/采购/上架/安全库存字段时校验必填。
    const shouldEnforceSafetyStock =
      dto.name !== undefined ||
      dto.procurementEnabled !== undefined ||
      dto.supplementRetailEnabled !== undefined ||
      dto.inventoryTracked !== undefined ||
      dto.safetyStock !== undefined;
    const nextSafetyStock = this.resolveSafetyStockForPersistence({
      type: nextType,
      procurementEnabled: nextProcurementEnabled,
      supplementRetailEnabled: nextSupplementRetailEnabled,
      inventoryTracked: nextInventoryTracked,
      safetyStock: rawNextSafetyStock,
      enforceRequired: shouldEnforceSafetyStock,
    });

    const updated = new Ingredient(
      existing.id,
      dto.name !== undefined ? dto.name : existing.name,
      nextType,
      dto.procurementStrategy !== undefined
        ? dto.procurementStrategy
        : existing.procurementStrategy,
      dto.diyEnabled !== undefined ? dto.diyEnabled : existing.diyEnabled,
      nextProcurementEnabled,
      dto.brand !== undefined ? dto.brand : existing.brand,
      dto.productModel !== undefined
        ? dto.productModel
        : existing.productModel,
      dto.purchaseChannel !== undefined
        ? dto.purchaseChannel
        : existing.purchaseChannel,
      dto.notes !== undefined ? dto.notes : existing.notes,
      nextBaseUnit,
      nextUnitDisplayLabel,
      nextPurchaseUnit,
      nextPurchaseToBaseRatio,
      nextCurrentPricePerPurchaseUnit,
      nextEffectivePricePerPurchaseUnit,
      dto.weightG !== undefined ? dto.weightG : existing.weightG,
      dto.maxCapacityG !== undefined ? dto.maxCapacityG : existing.maxCapacityG,
      nextSafetyStock,
      null,
      null,
      nextProperties,
      nextNutritionProfile,
      nextSupplementRetailEnabled,
      existing.initialPricePerPurchaseUnit,
      nextInventoryTracked,
      existing.consumptionFactor,
      existing.calibrationCount,
      existing.netOrderingEnabled,
      existing.lastCalibratedAt,
      {
        physicalForm: nextPhysicalForm,
        isOilBased: nextIsOilBased,
        shelfLifeMonths: nextShelfLifeMonths,
        storageCondition: nextStorageCondition,
        openedShelfLifeDays: nextOpenedShelfLifeDays,
      },
    );

    const becameUntracked =
      existing.inventoryTracked !== false && updated.inventoryTracked === false;
    const shouldSyncNutrition =
      dto.nutritionProfile !== undefined &&
      nextType !== IngredientType.PACKAGING &&
      Boolean(this.nutritionFoodService);
    const nutritionChanged =
      dto.nutritionProfile !== undefined &&
      !areNutritionProfilesSemanticallyEqual(
        existing.nutritionProfile,
        nextNutritionProfile,
      );
    const shouldDemoteEquivalence =
      nextType === IngredientType.SUPPLEMENT &&
      nutritionChanged &&
      Boolean(this.supplementEquivalenceService);
    const tagIdsArg = dto.tagIds !== undefined ? dto.tagIds : undefined;
    const enablingProcurement =
      !existing.procurementEnabled && nextProcurementEnabled;

    const hasAfterSaveHook =
      enablingProcurement ||
      (becameUntracked && Boolean(options?.onBecameUntrackedInTx)) ||
      unitCostChanged ||
      shouldSyncNutrition ||
      shouldDemoteEquivalence;
    const skipNutritionProfileWrite = dto.nutritionProfile === undefined;

    if (hasAfterSaveHook) {
      return this.ingredientRepository.save(updated, tagIdsArg, {
        skipNutritionProfileWrite,
        afterSaveInTx: async (tx) => {
          if (
            enablingProcurement &&
            typeof tx?.ingredient?.findUnique === 'function' &&
            typeof tx?.ingredient?.count === 'function'
          ) {
            const current = await tx.ingredient.findUnique({
              where: { id: updated.id },
              select: {
                equivalenceGroupId: true,
                equivalenceGroup: { select: { name: true } },
              },
            });
            if (current?.equivalenceGroupId) {
              const otherCount = await tx.ingredient.count({
                where: {
                  equivalenceGroupId: current.equivalenceGroupId,
                  procurementEnabled: true,
                  id: { not: updated.id },
                },
              });
              if (otherCount >= 4) {
                throw new BadRequestException(
                  `等价组「${current.equivalenceGroup?.name ?? ''}」已有 4 个启用中的生产原料，请先停用其中一个`,
                );
              }
            }
          }

          if (unitCostChanged && Math.abs(nextUnitCost - prevUnitCost) > 1e-9) {
            await this.costHistory.record({
              tx,
              ingredientId: updated.id,
              oldCost: prevUnitCost,
              newCost: nextUnitCost,
              source: 'MANUAL',
              operatorId: dto.operatorId ?? null,
              note: '后台编辑原料调价',
            });
          }

          if (shouldSyncNutrition && this.nutritionFoodService) {
            await this.nutritionFoodService.syncIngredientNutritionToPrimaryFoodInTx(
              tx,
              {
                ingredientId: updated.id,
                ingredientName: updated.name,
                ingredientType: updated.type,
                nutritionProfile: nextNutritionProfile,
                actorId: dto.operatorId ?? null,
              },
            );
          }

          if (shouldDemoteEquivalence && this.supplementEquivalenceService) {
            await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
              tx,
              updated.id,
              { id: dto.operatorId ?? 'system' },
              '编辑原料营养档案',
            );
          }

          if (becameUntracked && options?.onBecameUntrackedInTx) {
            await options.onBecameUntrackedInTx(tx, updated);
          }
        },
      });
    }

    return this.ingredientRepository.save(updated, tagIdsArg, {
      skipNutritionProfileWrite,
    });
  }

  /**
   * Get ingredient tags
   */
  async getIngredientTags(id: string): Promise<any[]> {
    const ingredient = await this.ingredientRepository.findById(id);
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }
    return this.ingredientRepository.getTags(id);
  }

  /**
   * Update ingredient price
   */
  async updateIngredientPrice(
    id: string,
    dto: UpdateIngredientPriceDto,
    operatorId?: string | null,
  ): Promise<Ingredient> {
    const existing = await this.ingredientRepository.findById(id);
    if (!existing) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }

    // 2026-11-07 硬门禁：食材成本只有两个来源 —— 建档时用第一条采购商品初始化、
    // 之后由采购报销按实付覆盖。手工改价是第三个来源，会让「来源唯一」不成立。
    if (existing.type === IngredientType.FOOD) {
      throw new BadRequestException(
        `「${existing.name}」是食材，成本只能由「建档时的采购商品」或「采购报销」写入，` +
          '不能手工改。要调价请走采购商品 / 报销',
      );
    }

    const rawNextPrice = dto.currentPricePerPurchaseUnit;
    if (
      rawNextPrice === undefined ||
      rawNextPrice === null ||
      !Number.isFinite(Number(rawNextPrice)) ||
      Number(rawNextPrice) < 0
    ) {
      throw new BadRequestException('采购单价必须是大于等于 0 的有效数字');
    }
    const nextPrice = Number(rawNextPrice);

    this.assertPriceNotWipedToZero({
      ingredientName: existing.name,
      previousPrice: existing.currentPricePerPurchaseUnit,
      nextPrice,
    });

    // 修复现网单位 Bug：价格历史表与 5 倍跳变闸门统一按「元/基准单位」计算。
    const oldUnitCost =
      perBaseUnitCost(
        existing.currentPricePerPurchaseUnit,
        existing.purchaseToBaseRatio,
      ) ?? 0;
    const newUnitCost =
      perBaseUnitCost(nextPrice, existing.purchaseToBaseRatio) ?? 0;

    if (!dto.forcePriceChange) {
      this.assertPriceChangeNotAbsurd({
        ingredientName: existing.name,
        previousPrice: oldUnitCost,
        nextPrice: newUnitCost,
      });
    }

    if (this.prisma && typeof this.prisma.$transaction === 'function') {
      const updated = await this.prisma.$transaction(async (tx) => {
        const record = await tx.ingredient.update({
          where: { id },
          data: {
            currentPricePerPurchaseUnit: nextPrice,
          },
        });
        if (Math.abs(newUnitCost - oldUnitCost) > 1e-9) {
          await this.costHistory.record({
            tx,
            ingredientId: id,
            oldCost: oldUnitCost,
            newCost: newUnitCost,
            source: 'MANUAL',
            operatorId: operatorId ?? null,
            note: '后台手工改价',
          });
        }
        return record;
      });
      return new Ingredient(
        updated.id,
        updated.name,
        updated.type as IngredientType,
        updated.procurementStrategy as IngredientProcurementStrategy,
        updated.diyEnabled ?? false,
        updated.procurementEnabled ?? false,
        updated.brand,
        updated.productModel,
        updated.purchaseChannel,
        updated.notes,
        updated.baseUnit as BaseUnit,
        updated.unitDisplayLabel,
        updated.purchaseUnit,
        updated.purchaseToBaseRatio,
        parseFloat(updated.currentPricePerPurchaseUnit.toString()),
        parseFloat(updated.currentPricePerPurchaseUnit.toString()),
        updated.weightG,
        updated.maxCapacityG,
        updated.safetyStock,
        updated.reorderPoint,
        updated.targetStock,
        updated.properties as any,
        existing.nutritionProfile,
        updated.supplementRetailEnabled ?? false,
        null,
        updated.inventoryTracked ?? true,
        Number(updated.consumptionFactor ?? 1),
        Number(updated.calibrationCount ?? 0),
        updated.netOrderingEnabled ?? false,
        updated.lastCalibratedAt ?? null,
        {
          physicalForm: updated.physicalForm ?? null,
          isOilBased: updated.isOilBased ?? false,
          shelfLifeMonths: updated.shelfLifeMonths ?? null,
          storageCondition: updated.storageCondition ?? null,
          openedShelfLifeDays: updated.openedShelfLifeDays ?? null,
        },
      );
    }

    const ingredient = await this.ingredientRepository.updatePrice(
      id,
      nextPrice,
    );
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }

    // 手工改价必须留痕：库存页是唯一绕开采购报销直接写成本的入口
    if (Math.abs(newUnitCost - oldUnitCost) > 1e-9) {
      await this.costHistory.record({
        ingredientId: id,
        oldCost: oldUnitCost,
        newCost: newUnitCost,
        source: 'MANUAL',
        operatorId: operatorId ?? null,
        note: '后台手工改价',
      });
    }

    // 2026-11-06：生效价已并入当前价，只写一次
    return ingredient;
  }

  /**
   * 禁止把已有的价格改成 0（2026-11-06 红薯事故后补的闸）。
   *
   * 采购报销那条路有完整的三道闸，但后台「编辑原料」是直接写档案价，
   * 绕过了所有闸。红薯就是这样在 01:31 被一次保存写成 0 元的，
   * 而它还在多个已发布食谱里，成本和售价跟着一起变。
   *
   * 允许的场景：新原料建档时就是 0（还没定价）。
   */
  /**
   * 食材采购换算不变量（2026-11-07 成本口径归位）。
   *
   * 食材的成本 = `current_price_per_purchase_unit ÷ purchase_to_base_ratio`。
   * 换算恒为 1 时，这一列就是「元/基准单位」。一旦有人把换算写成 500，
   * 成本会静默变成原来的 1/500 —— 没有任何报错，只有售价悄悄变低。
   */
  /**
   * 手工改价的「离谱」闸（2026-11-07）。
   *
   * 采购报销那条路有 0 元 / 5 倍 / 8% 三道闸，库存页这条只有「不能改 0」。
   * 折算后食材成本是「元/克」，39.9 这种「本来想填一件的价」会被当成 39.9 元/克 ——
   * 差 500 倍，已发布食谱的售价跟着错。这里至少拦住 5 倍以上的跳变。
   */
  private assertPriceChangeNotAbsurd(params: {
    ingredientName: string;
    previousPrice: number;
    nextPrice: number;
  }): void {
    const previous = Number(params.previousPrice ?? 0);
    const next = Number(params.nextPrice ?? 0);
    if (!(previous > 0) || !(next > 0)) {
      return;
    }

    const multiple = next / previous;
    if (multiple <= 5 && multiple >= 1 / 5) {
      return;
    }

    throw new BadRequestException(
      `「${params.ingredientName}」这次改价折合基准单位成本是原价的 ${multiple.toFixed(2)} 倍，` +
        `疑似单位或数量录错。确认无误请传 forcePriceChange=true 放行，或走采购报销`,
    );
  }

  private assertFoodPurchaseRatioInvariant(
    type: IngredientType | string,
    purchaseToBaseRatio: number,
  ): void {
    if (type !== IngredientType.FOOD) {
      return;
    }

    if (Number(purchaseToBaseRatio) === 1) {
      return;
    }

    throw new BadRequestException(
      '食材的采购换算固定为 1（成本按每克/每毫升记），规格请到「生产/采购SKU」里维护',
    );
  }

  private assertPriceNotWipedToZero(params: {
    ingredientName: string;
    previousPrice: number;
    nextPrice: number;
  }): void {
    if (wouldWipeExistingPrice(params.previousPrice, params.nextPrice)) {
      const previous = Number(params.previousPrice ?? 0);
      throw new BadRequestException(
        `「${params.ingredientName}」当前单价是 ${previous}，不能改成 0 或负数。` +
          `如果不希望它再参与算价，请关闭「参与采购 / DIY」开关，而不是把价格清零。`,
      );
    }
  }

  /**
   * Delete ingredient
   *
   * 删除前先做两件事（2026-11-12）：
   *
   * 1. 拦住「还有业务引用」的原料。此前一律直接 delete，数据库报外键错，
   *    前端只看到一句「删除失败」—— 用户不知道卡在哪。
   * 2. 解开系统自动建的营养档案。补剂建档时会自动生成一条
   *    `Supplement label profile <id>` 词条 + 一条映射，而这条映射是 RESTRICT：
   *    不解开就永远删不掉（线上 175 条原料里 157 条都卡在这里）。
   *
   * 只清「自动生成、且只属于这条原料」的词条；人工挑的 USDA/CFCT 词条一根都不动。
   */
  async deleteIngredient(id: string): Promise<void> {
    // Check if ingredient exists
    const ingredient = await this.ingredientRepository.findById(id);
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${id}`);
    }

    await this.assertNoBusinessReferences(id, ingredient.name);

    try {
      if (
        this.prisma &&
        typeof this.prisma.$transaction === 'function'
      ) {
        await this.prisma.$transaction(async (tx) => {
          await this.releaseAutoNutritionProfileInTx(tx, id);
          if (typeof tx.ingredient?.delete === 'function') {
            await tx.ingredient.delete({ where: { id } });
          } else {
            await this.ingredientRepository.delete(id);
          }
        });
      } else {
        await this.releaseAutoNutritionProfile(id);
        await this.ingredientRepository.delete(id);
      }
    } catch (error) {
      // 上面已经逐张表查过；这里兜底，避免再把裸的外键错误抛给前端。
      if (isForeignKeyViolation(error)) {
        throw new BadRequestException(
          `「${ingredient.name}」仍被其它数据引用，暂时无法删除。`,
        );
      }
      throw error;
    }
  }

  /**
   * 补剂商城上架开启前体检（纯函数，绝不调用非事务的 SupplementCatalogService.updateCatalogItem）。
   */
  private async assertSupplementRetailReadyForEnable(params: {
    ingredientId: string;
    name: string;
    price: number;
    purchaseToBaseRatio: number;
    physicalForm: string | null;
    baseUnit: string;
    unitDisplayLabel: string | null;
    purchaseUnit: string;
    properties: Record<string, any>;
    nutritionProfile: NutritionProfile | null;
    shelfLifeMonths: number | null;
    storageCondition: string | null;
  }): Promise<void> {
    const { displayUnit, propertiesDisplayUnit } = resolveSupplementDisplayUnit({
      unitDisplayLabel: params.unitDisplayLabel,
      purchaseUnit: params.purchaseUnit,
      baseUnit: params.baseUnit,
      properties: params.properties,
    });

    let sameNameCount = 1;
    let equivalenceGroup: SupplementIssueEquivalenceGroup | null = null;
    let concentration: SupplementIssueConcentration | null = null;

    if (this.prisma) {
      const [nameCount, currentRow] = await Promise.all([
        typeof this.prisma.ingredient?.count === 'function'
          ? this.prisma.ingredient.count({
              where: { type: 'SUPPLEMENT', name: params.name },
            })
          : Promise.resolve(1),
        typeof this.prisma.ingredient?.findUnique === 'function'
          ? this.prisma.ingredient.findUnique({
              where: { id: params.ingredientId },
              select: {
                equivalenceGroup: {
                  select: {
                    name: true,
                    status: true,
                    isActive: true,
                    nutrientKey: true,
                    nutrientLabel: true,
                    nutrientUnit: true,
                    _count: { select: { ingredients: true } },
                  },
                },
              },
            })
          : Promise.resolve(null),
      ]);
      sameNameCount = nameCount || 1;
      const group = currentRow?.equivalenceGroup;
      if (group) {
        equivalenceGroup = {
          name: group.name,
          status: group.status,
          isActive: group.isActive,
          memberCount: group._count?.ingredients ?? 1,
          nutrientLabel: group.nutrientLabel,
          nutrientUnit: group.nutrientUnit,
        };
        if (this.supplementDosageService) {
          const resolved = this.supplementDosageService.resolveConcentration(
            {
              baseUnit: params.baseUnit,
              unitDisplayLabel: params.unitDisplayLabel,
              properties: params.properties,
              nutritionProfile: params.nutritionProfile,
            },
            {
              fieldPath: group.nutrientKey,
              label: group.nutrientLabel,
              unit: group.nutrientUnit,
              targetValuePerKg: 1,
            },
          );
          if (resolved.status === 'OK') {
            concentration = { status: 'OK' };
          } else if (resolved.status === 'UNIT_MISMATCH') {
            concentration = {
              status: 'UNIT_MISMATCH',
              actualUnit: resolved.actualUnit,
            };
          } else {
            concentration = { status: 'MISSING' };
          }
        }
      }
    }

    const issues = evaluateSupplementIssues({
      price: Number(params.price ?? 0),
      purchaseToBaseRatio: params.purchaseToBaseRatio,
      physicalForm: (params.physicalForm as SupplementIssuePhysicalForm) || null,
      baseUnit: params.baseUnit,
      unitDisplayLabel: params.unitDisplayLabel,
      displayUnit,
      propertiesDisplayUnit,
      shelfLifeMonths: params.shelfLifeMonths,
      storageCondition: params.storageCondition,
      sameNameCount,
      equivalenceGroup,
      concentration,
    });

    const blockers = issues.filter((issue) => issue.level === 'ERROR');
    const blockerMessages = blockers.map((issue) => issue.message);
    if (!params.storageCondition || !String(params.storageCondition).trim()) {
      blockerMessages.push('补剂开启商城上架必须填写储存条件');
    }
    if (blockerMessages.length > 0) {
      throw new BadRequestException(
        `无法开启补剂商城上架：${blockerMessages.join('；')}`,
      );
    }
  }

  /**
   * 关停采购或补剂商城上架前的风险检查；未传 confirmForce 时抛结构化 409。
   */
  private async assertDisableSafeOrThrowConfirm(params: {
    ingredientId: string;
    name: string;
    disablingProcurement: boolean;
    disablingRetail: boolean;
  }): Promise<void> {
    if (!this.prisma) {
      return;
    }

    const [recipeCount, stockAgg, row] = await Promise.all([
      typeof this.prisma.recipeItem?.count === 'function'
        ? this.prisma.recipeItem.count({
            where: { ingredientId: params.ingredientId },
          })
        : Promise.resolve(0),
      typeof this.prisma.inventoryLedgerEntry?.aggregate === 'function'
        ? this.prisma.inventoryLedgerEntry.aggregate({
            where: { ingredientId: params.ingredientId },
            _sum: { deltaG: true },
          })
        : Promise.resolve({ _sum: { deltaG: 0 } }),
      params.disablingRetail &&
      typeof this.prisma.ingredient?.findUnique === 'function'
        ? this.prisma.ingredient.findUnique({
            where: { id: params.ingredientId },
            select: {
              equivalenceGroupId: true,
              equivalenceGroup: { select: { name: true, status: true } },
            },
          })
        : Promise.resolve(null),
    ]);

    const currentStock = Number(stockAgg?._sum?.deltaG ?? 0);
    let isLastActiveInGroup = false;
    let equivalenceGroupName: string | null = null;
    if (
      params.disablingRetail &&
      row?.equivalenceGroupId &&
      row.equivalenceGroup?.status === 'APPROVED' &&
      typeof this.prisma.ingredient?.count === 'function'
    ) {
      const siblingRetailCount = await this.prisma.ingredient.count({
        where: {
          equivalenceGroupId: row.equivalenceGroupId,
          id: { not: params.ingredientId },
          supplementRetailEnabled: true,
        },
      });
      if (siblingRetailCount === 0) {
        isLastActiveInGroup = true;
        equivalenceGroupName = row.equivalenceGroup.name;
      }
    }

    const reasons: string[] = [];
    if (recipeCount > 0) {
      reasons.push(`仍有 ${recipeCount} 处配方引用`);
    }
    if (Math.abs(currentStock) > 1e-6) {
      reasons.push(`当前仍有账面库存 ${currentStock}`);
    }
    if (isLastActiveInGroup) {
      reasons.push(
        `是已审等价组「${equivalenceGroupName ?? ''}」内最后一个商城在售成员`,
      );
    }

    if (reasons.length > 0) {
      throw new ConflictException({
        code: 'CONFIRM_FORCE_REQUIRED',
        message: `「${params.name}」${reasons.join('、')}，确认强制关闭请传 confirmForce=true`,
        impacts: {
          recipeCount,
          currentStock,
          isLastActiveInGroup,
          equivalenceGroupName,
          disablingProcurement: params.disablingProcurement,
          disablingRetail: params.disablingRetail,
        },
      });
    }
  }

  /**
   * 删之前把「还被谁用着」说清楚，别让用户对着「删除失败」猜。
   */
  private async assertNoBusinessReferences(
    id: string,
    name: string,
  ): Promise<void> {
    if (!this.prisma) {
      return;
    }

    const p = this.prisma as any;
    const safeCount = (table: string, args: unknown): Promise<number> => {
      const fn = p?.[table]?.count;
      return typeof fn === 'function' ? fn.call(p[table], args) : Promise.resolve(0);
    };

    const [
      recipeCount,
      designCount,
      purchaseCount,
      alternativeCount,
      packagingRuleCount,
      ledgerCount,
      allocationCount,
      stocktakeLineCount,
      adjustmentCount,
      purchaseRecordCount,
      importLineCount,
      matchAliasCount,
      priceChangeCount,
      supplementOrderItemCount,
      shipmentPackageCount,
      activeProposalCount,
      globalConfig,
    ] = await Promise.all([
      safeCount('recipeItem', { where: { ingredientId: id } }),
      safeCount('designRecipeItem', { where: { ingredientId: id } }),
      safeCount('purchaseItem', { where: { ingredientId: id } }),
      safeCount('recipeSupplementAlternative', {
        where: { alternativeIngredientId: id },
      }),
      safeCount('supplementPackagingRule', { where: { ingredientId: id } }),
      safeCount('inventoryLedgerEntry', { where: { ingredientId: id } }),
      safeCount('inventoryAllocationLine', { where: { ingredientId: id } }),
      safeCount('inventoryStocktakeLine', { where: { ingredientId: id } }),
      safeCount('inventoryAdjustment', { where: { ingredientId: id } }),
      safeCount('purchaseRecord', { where: { ingredientId: id } }),
      safeCount('purchaseOrderImportLine', { where: { ingredientId: id } }),
      safeCount('purchaseOrderMatchAlias', { where: { ingredientId: id } }),
      safeCount('ingredientPriceChange', { where: { ingredientId: id } }),
      safeCount('supplementOrderItem', {
        where: { OR: [{ ingredientId: id }, { sourceIngredientId: id }] },
      }),
      safeCount('orderShipmentPackage', {
        where: {
          OR: [{ boxIngredientId: id }, { thermalBagIngredientId: id }],
        },
      }),
      safeCount('ingredientProposal', {
        where: {
          targetIngredientId: id,
          status: { in: ['DRAFT', 'PENDING_REVIEW'] },
        },
      }),
      typeof p?.globalConfig?.findFirst === 'function'
        ? p.globalConfig.findFirst({
            select: {
              defaultProductLabelId: true,
              defaultIcePackId: true,
              packagingDeductionConfig: true,
            },
          })
        : Promise.resolve(null),
    ]);

    const globalConfigRefs = findPackagingReferences(id, globalConfig);

    const blockers: string[] = [];
    if (recipeCount > 0) blockers.push(`${recipeCount} 处配方`);
    if (designCount > 0) blockers.push(`${designCount} 处配方设计稿`);
    if (purchaseCount > 0) blockers.push(`${purchaseCount} 条采购记录`);
    if (alternativeCount > 0) blockers.push(`${alternativeCount} 处补剂替代设置`);
    if (packagingRuleCount > 0) blockers.push(`${packagingRuleCount} 条补剂包装规则`);
    if (ledgerCount > 0) blockers.push(`${ledgerCount} 条库存流水`);
    if (allocationCount > 0) blockers.push(`${allocationCount} 条库存预占明细`);
    if (stocktakeLineCount > 0) blockers.push(`${stocktakeLineCount} 条盘点明细`);
    if (adjustmentCount > 0) blockers.push(`${adjustmentCount} 条库存调整记录`);
    if (purchaseRecordCount > 0) blockers.push(`${purchaseRecordCount} 条采购实买记录`);
    if (importLineCount > 0) blockers.push(`${importLineCount} 条采购截图匹配行`);
    if (matchAliasCount > 0) blockers.push(`${matchAliasCount} 条采购别名学习记录`);
    if (priceChangeCount > 0) blockers.push(`${priceChangeCount} 条调价审批记录`);
    if (supplementOrderItemCount > 0) blockers.push(`${supplementOrderItemCount} 条补剂订单明细`);
    if (shipmentPackageCount > 0) blockers.push(`${shipmentPackageCount} 个发货包裹`);
    if (activeProposalCount > 0) blockers.push(`${activeProposalCount} 条待处理原料提案`);
    if (globalConfigRefs.length > 0) {
      blockers.push(
        `全局包材配置（${globalConfigRefs.map((ref) => ref.label).join('、')}）`,
      );
    }

    if (blockers.length > 0) {
      throw new BadRequestException(
        `「${name}」还被 ${blockers.join('、')} 引用，不能直接删除：请先处理这些引用（或改用关闭业务开关）。`,
      );
    }
  }

  /**
   * 摘掉自动生成的营养档案（词条 + 映射）。
   *
   * 词条名固定为 `Supplement label profile <ingredientId>`（建档/补数脚本的产物），
   * 只在这个名字、这条原料、且已经没有其它引用时才删 —— 任何一步对不上就留着，
   * 宁可在营养库里多一条，也不误删人工维护的数据。
   */
  private async releaseAutoNutritionProfile(id: string): Promise<void> {
    if (!this.prisma) {
      return;
    }

    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction((tx) =>
        this.releaseAutoNutritionProfileInTx(tx, id),
      );
      return;
    }
    await this.releaseAutoNutritionProfileInTx(this.prisma, id);
  }

  private async releaseAutoNutritionProfileInTx(
    tx: any,
    id: string,
  ): Promise<void> {
    if (typeof tx?.nutritionFoodMapping?.findMany !== 'function') {
      return;
    }

    const mappings = await tx.nutritionFoodMapping.findMany({
      where: { ingredientId: id },
      select: { nutritionFoodId: true },
    });
    if (mappings.length === 0) {
      return;
    }

    const nutritionFoodIds = Array.from(
      new Set(mappings.map((mapping: any) => mapping.nutritionFoodId)),
    );

    await tx.nutritionFoodMapping.deleteMany({ where: { ingredientId: id } });

    const orphanProfiles = await tx.nutritionFood.findMany({
      where: {
        id: { in: nutritionFoodIds },
        name: `Supplement label profile ${id}`,
        mappings: { none: {} },
        recipeItems: { none: {} },
        designRecipeItems: { none: {} },
      },
      select: { id: true },
    });

    if (orphanProfiles.length > 0) {
      await tx.nutritionFood.deleteMany({
        where: { id: { in: orphanProfiles.map((profile: any) => profile.id) } },
      });
    }
  }

  /**
   * 统一校验与标准化标准原料的安全库存（2026-12-21）：
   * - 无需入库（inventoryTracked=false）：免填，落库置空；
   * - 未用于采购/生产且非补剂商城在售：免填，允许留空或保留已填值（>= 0）；
   * - 需要入库且用于采购/生产（或补剂商城在售）：必填，允许填 0。
   */
  private resolveSafetyStockForPersistence(params: {
    type: IngredientType;
    procurementEnabled: boolean;
    supplementRetailEnabled: boolean;
    inventoryTracked: boolean;
    safetyStock?: number | null;
    enforceRequired: boolean;
  }): number | null {
    if (!params.inventoryTracked) {
      return null;
    }

    const hasValue =
      params.safetyStock !== null && params.safetyStock !== undefined;
    if (hasValue) {
      const numeric = Number(params.safetyStock);
      if (!Number.isFinite(numeric) || numeric < 0) {
        throw new BadRequestException('安全库存必须为大于或等于 0 的数字');
      }
      return numeric;
    }

    if (
      params.enforceRequired &&
      requiresIngredientSafetyStock({
        type: params.type,
        procurementEnabled: params.procurementEnabled,
        supplementRetailEnabled: params.supplementRetailEnabled,
        inventoryTracked: params.inventoryTracked,
      })
    ) {
      throw new BadRequestException(
        '需要入库的原料必须填写安全库存（可填 0）',
      );
    }

    return null;
  }
}

/**
 * Prisma 外键冲突（P2003）。删除接口要把它翻译成人话，而不是 500。
 */
function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2003'
  );
}
