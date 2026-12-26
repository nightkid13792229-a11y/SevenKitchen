import { Injectable, Optional } from '@nestjs/common';
import {
  IngredientPhysicalForm,
  IngredientProcurementStrategy,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AllergenVocabularyService } from '../health/allergen-vocabulary.service';
import { SupplementDosageService } from '../supplement-shop/supplement-dosage.service';
import {
  evaluateSupplementIssues,
  resolveSupplementDisplayUnit,
  type SupplementIssueConcentration,
  type SupplementIssueEquivalenceGroup,
  type SupplementIssuePhysicalForm,
} from '../supplement-shop/supplement-catalog-issues';
import { requiresIngredientSafetyStock } from '../ingredient/ingredient.service';
import { findPackagingReferences } from '../ingredient/packaging-config-references';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import { wouldWipeExistingPrice } from '../../domain/ingredient/price-gate';
import {
  normalizeIngredientName,
  normalizeOptionalIdentityText,
} from '../../domain/ingredient/ingredient-name-lock';
import { getNutritionProfileFieldValue } from '../../domain/ingredient/nutrition-field-catalog';
import {
  areNutritionProfilesSemanticallyEqual,
  normalizeNutritionProfile,
} from '../../domain/ingredient/nutrition-profile.utils';
import {
  detectTouchedFieldConflicts,
  mergeNutritionDataPatch,
} from './ingredient-proposal-diff';
import type {
  ApproveProposalOptions,
  IngredientBaseSnapshot,
  IngredientProposalPayload,
  ProposalCheckItem,
  ProposalNutritionProfileUpsert,
  ProposalPreviewResult,
} from './ingredient-proposal.types';

const VALID_BASE_UNITS = new Set(['G', 'ML', 'PCS']);
const VALID_STRATEGIES = new Set<string>(
  Object.values(IngredientProcurementStrategy),
);
const VALID_PHYSICAL_FORMS = new Set<string>(
  Object.values(IngredientPhysicalForm),
);

export interface ProposalPreviewInput {
  id?: string;
  action: 'CREATE' | 'UPDATE';
  ingredientType: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  targetIngredientId?: string | null;
  payload: IngredientProposalPayload;
  baseSnapshot?: IngredientBaseSnapshot | null;
  options?: ApproveProposalOptions;
}

@Injectable()
export class IngredientProposalPreviewService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly allergenVocabularyService?: AllergenVocabularyService,
    @Optional()
    private readonly supplementDosageService?: SupplementDosageService,
  ) {}

  async evaluate(input: ProposalPreviewInput): Promise<ProposalPreviewResult> {
    const blockers: ProposalCheckItem[] = [];
    const warnings: ProposalCheckItem[] = [];
    const impacts: ProposalCheckItem[] = [];
    const options = input.options ?? {};
    const payload = input.payload ?? {};
    const isCreate = input.action === 'CREATE';
    const isUpdate = input.action === 'UPDATE';

    let liveIngredient: any = null;
    let liveTagIds: string[] = [];
    let liveAllergenTagIds: string[] = [];
    let recipeImpactCount = 0;
    let willForkSharedNutritionFood = false;
    let willDemoteEquivalenceGroup: ProposalPreviewResult['willDemoteEquivalenceGroup'] =
      null;

    if (isUpdate) {
      if (!input.targetIngredientId) {
        blockers.push({
          level: 'BLOCKER',
          code: 'TARGET_INGREDIENT_REQUIRED',
          field: 'targetIngredientId',
          message: 'UPDATE 提案必须指定 targetIngredientId',
        });
      } else {
        liveIngredient = await this.prisma.ingredient.findUnique({
          where: { id: input.targetIngredientId },
          include: {
            tags: { select: { tagId: true } },
            allergenTags: { select: { allergenTagId: true } },
            nutritionFoodMappings: {
              include: {
                nutritionFood: {
                  select: {
                    id: true,
                    name: true,
                    status: true,
                    preparationState: true,
                    nutritionData: true,
                    updatedAt: true,
                    _count: { select: { mappings: true } },
                  },
                },
              },
            },
            procurementSkus: {
              select: {
                id: true,
                isActive: true,
                isDefault: true,
                currentPurchasePrice: true,
                updatedAt: true,
              },
            },
            recommendedProducts: {
              select: { id: true, isActive: true, updatedAt: true },
            },
            equivalenceGroup: {
              select: {
                id: true,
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
        });
        if (!liveIngredient) {
          blockers.push({
            level: 'BLOCKER',
            code: 'TARGET_INGREDIENT_NOT_FOUND',
            field: 'targetIngredientId',
            message: `目标原料 ${input.targetIngredientId} 不存在`,
          });
        } else {
          liveTagIds = (liveIngredient.tags ?? []).map((t: any) => t.tagId);
          liveAllergenTagIds = (liveIngredient.allergenTags ?? []).map(
            (t: any) => t.allergenTagId,
          );
          if (liveIngredient.type !== input.ingredientType) {
            blockers.push({
              level: 'BLOCKER',
              code: 'INGREDIENT_TYPE_IMMUTABLE',
              field: 'ingredientType',
              message: `原料类型不可变更（当前为 ${liveIngredient.type}，提案为 ${input.ingredientType}）`,
            });
          }
        }
      }
    }

    const liveNutritionMappings = (liveIngredient?.nutritionFoodMappings ?? []).map(
      (m: any) => ({
        id: m.id,
        nutritionFoodId: m.nutritionFoodId,
        isPrimary: Boolean(m.isPrimary),
        updatedAt: m.nutritionFood?.updatedAt?.toISOString?.() ?? '',
      }),
    );
    const liveSkus = (liveIngredient?.procurementSkus ?? []).map((s: any) => ({
      id: s.id,
      updatedAt: s.updatedAt?.toISOString?.() ?? '',
      currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
      isActive: Boolean(s.isActive),
      isDefault: Boolean(s.isDefault),
    }));
    const liveRecommendedProducts = (
      liveIngredient?.recommendedProducts ?? []
    ).map((r: any) => ({
      id: r.id,
      updatedAt: r.updatedAt?.toISOString?.() ?? '',
      isActive: Boolean(r.isActive),
    }));

    // 1. 并发冲突检查（仅 UPDATE）
    const conflictFields =
      isUpdate && liveIngredient
        ? detectTouchedFieldConflicts({
            payload,
            baseSnapshot: input.baseSnapshot,
            liveIngredient: {
              ...liveIngredient,
              currentPricePerPurchaseUnit: Number(
                liveIngredient.currentPricePerPurchaseUnit ?? 0,
              ),
            },
            liveTagIds,
            liveAllergenTagIds,
            liveNutritionMappings,
            liveSkus,
            liveRecommendedProducts,
          })
        : [];
    const hasConcurrencyConflict = conflictFields.length > 0;
    if (hasConcurrencyConflict && !options.overrideConflict) {
      blockers.push({
        level: 'BLOCKER',
        code: 'CONCURRENCY_CONFLICT',
        message: `以下字段在提案创建后已被其他操作修改：${conflictFields.join('、')}。请刷新核对或勾选覆盖并发冲突`,
        details: { conflictFields },
      });
    }

    // 计算合并后的目标投影状态
    const nextName =
      payload.name !== undefined
        ? normalizeIngredientName(payload.name)
        : normalizeIngredientName(liveIngredient?.name);
    const nextBrand =
      payload.brand !== undefined
        ? normalizeOptionalIdentityText(payload.brand)
        : normalizeOptionalIdentityText(liveIngredient?.brand);
    const nextProductModel =
      payload.productModel !== undefined
        ? normalizeOptionalIdentityText(payload.productModel)
        : normalizeOptionalIdentityText(liveIngredient?.productModel);
    const nextBaseUnit =
      payload.baseUnit !== undefined
        ? String(payload.baseUnit)
        : liveIngredient?.baseUnit
          ? String(liveIngredient.baseUnit)
          : '';
    const nextPurchaseUnit =
      payload.purchaseUnit !== undefined
        ? String(payload.purchaseUnit ?? '').trim()
        : String(liveIngredient?.purchaseUnit ?? '').trim();
    const nextRatio =
      payload.purchaseToBaseRatio !== undefined &&
      payload.purchaseToBaseRatio !== null
        ? Number(payload.purchaseToBaseRatio)
        : liveIngredient?.purchaseToBaseRatio !== undefined
          ? Number(liveIngredient.purchaseToBaseRatio)
          : 1;
    const prevPrice = Number(liveIngredient?.currentPricePerPurchaseUnit ?? 0);
    const nextPrice =
      payload.currentPricePerPurchaseUnit !== undefined &&
      payload.currentPricePerPurchaseUnit !== null
        ? Number(payload.currentPricePerPurchaseUnit)
        : prevPrice;
    const nextProcurementEnabled =
      payload.procurementEnabled !== undefined
        ? Boolean(payload.procurementEnabled)
        : Boolean(liveIngredient?.procurementEnabled ?? false);
    const nextRetailEnabled =
      payload.supplementRetailEnabled !== undefined
        ? Boolean(payload.supplementRetailEnabled)
        : Boolean(liveIngredient?.supplementRetailEnabled ?? false);
    const nextInventoryTracked =
      payload.inventoryTracked !== undefined
        ? Boolean(payload.inventoryTracked)
        : liveIngredient?.inventoryTracked !== false;
    const nextSafetyStock =
      payload.safetyStock !== undefined
        ? payload.safetyStock
        : liveIngredient?.safetyStock ?? null;
    const nextProperties: Record<string, any> = {
      ...(liveIngredient?.properties ?? {}),
      ...(payload.properties ?? {}),
    };
    const nextPhysicalForm =
      payload.physicalForm !== undefined
        ? payload.physicalForm
        : liveIngredient?.physicalForm ?? null;
    const nextShelfLifeMonths =
      payload.shelfLifeMonths !== undefined
        ? payload.shelfLifeMonths
        : liveIngredient?.shelfLifeMonths ?? null;
    const nextStorageCondition =
      payload.storageCondition !== undefined
        ? payload.storageCondition
        : liveIngredient?.storageCondition ?? null;
    const nextUnitDisplayLabel =
      payload.unitDisplayLabel !== undefined
        ? payload.unitDisplayLabel
        : liveIngredient?.unitDisplayLabel ?? null;

    // 枚举与基础数值边界校验
    if (
      payload.procurementStrategy !== undefined &&
      !VALID_STRATEGIES.has(String(payload.procurementStrategy))
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'PROCUREMENT_STRATEGY_INVALID',
        field: 'procurementStrategy',
        message: `不支持的采购策略：${String(payload.procurementStrategy)}`,
      });
    }
    if (
      payload.physicalForm !== undefined &&
      payload.physicalForm !== null &&
      payload.physicalForm !== '' &&
      !VALID_PHYSICAL_FORMS.has(String(payload.physicalForm))
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'PHYSICAL_FORM_INVALID',
        field: 'physicalForm',
        message: `不支持的物理形态：${String(payload.physicalForm)}`,
      });
    }
    if (
      payload.currentPricePerPurchaseUnit !== undefined &&
      payload.currentPricePerPurchaseUnit !== null &&
      (!Number.isFinite(Number(payload.currentPricePerPurchaseUnit)) ||
        Number(payload.currentPricePerPurchaseUnit) < 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'PRICE_INVALID',
        field: 'currentPricePerPurchaseUnit',
        message: '采购单价必须是大于等于 0 的有效数字',
      });
    }
    if (
      payload.safetyStock !== undefined &&
      payload.safetyStock !== null &&
      (!Number.isFinite(Number(payload.safetyStock)) ||
        Number(payload.safetyStock) < 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'SAFETY_STOCK_INVALID',
        field: 'safetyStock',
        message: '安全库存必须是大于等于 0 的有效数字',
      });
    }
    if (
      payload.weightG !== undefined &&
      payload.weightG !== null &&
      (!Number.isFinite(Number(payload.weightG)) || Number(payload.weightG) <= 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'WEIGHT_INVALID',
        field: 'weightG',
        message: '单件自重（weightG）必须大于 0',
      });
    }
    if (
      payload.maxCapacityG !== undefined &&
      payload.maxCapacityG !== null &&
      (!Number.isFinite(Number(payload.maxCapacityG)) ||
        Number(payload.maxCapacityG) <= 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'MAX_CAPACITY_INVALID',
        field: 'maxCapacityG',
        message: '最大承重（maxCapacityG）必须大于 0',
      });
    }
    if (
      payload.shelfLifeMonths !== undefined &&
      payload.shelfLifeMonths !== null &&
      (!Number.isFinite(Number(payload.shelfLifeMonths)) ||
        Number(payload.shelfLifeMonths) <= 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'SHELF_LIFE_INVALID',
        field: 'shelfLifeMonths',
        message: '原厂保质期（月）必须大于 0',
      });
    }
    if (
      payload.openedShelfLifeDays !== undefined &&
      payload.openedShelfLifeDays !== null &&
      (!Number.isFinite(Number(payload.openedShelfLifeDays)) ||
        Number(payload.openedShelfLifeDays) <= 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'OPENED_SHELF_LIFE_INVALID',
        field: 'openedShelfLifeDays',
        message: '开封效期（天）必须大于 0',
      });
    }

    // 2. 身份必填与重名检查
    if (isCreate && !nextName) {
      blockers.push({
        level: 'BLOCKER',
        code: 'NAME_REQUIRED',
        field: 'name',
        message: '新增原料必须填写名称',
      });
    }
    if (
      nextName &&
      (isCreate ||
        payload.name !== undefined ||
        payload.brand !== undefined ||
        payload.productModel !== undefined)
    ) {
      const duplicate = await this.prisma.ingredient.findFirst({
        where: {
          name: nextName,
          brand: nextBrand,
          productModel: nextProductModel,
          ...(isUpdate && input.targetIngredientId
            ? { id: { not: input.targetIngredientId } }
            : {}),
        },
        select: { id: true, name: true },
      });
      if (duplicate) {
        blockers.push({
          level: 'BLOCKER',
          code: 'DUPLICATE_IDENTITY',
          field: 'name',
          message: `已存在相同名称/品牌/规格的标准原料：${duplicate.name}`,
          details: { duplicateIngredientId: duplicate.id },
        });
      }
    }

    // 3. 计量单位与换算倍数检查
    if (isCreate || payload.baseUnit !== undefined) {
      if (!VALID_BASE_UNITS.has(nextBaseUnit)) {
        blockers.push({
          level: 'BLOCKER',
          code: 'BASE_UNIT_INVALID',
          field: 'baseUnit',
          message: '基准计量单位必须是 G、ML 或 PCS',
        });
      }
    }
    if (
      isUpdate &&
      liveIngredient &&
      payload.baseUnit !== undefined &&
      String(payload.baseUnit) !== String(liveIngredient.baseUnit)
    ) {
      const p = this.prisma as any;
      const safeCount = (table: string, args: unknown): Promise<number> => {
        const fn = p?.[table]?.count;
        return typeof fn === 'function' ? fn.call(p[table], args) : Promise.resolve(0);
      };
      const [skuCnt, ledgerCnt, recipeCnt] = await Promise.all([
        safeCount('procurementSku', { where: { ingredientId: liveIngredient.id } }),
        safeCount('inventoryLedgerEntry', { where: { ingredientId: liveIngredient.id } }),
        safeCount('recipeItem', { where: { ingredientId: liveIngredient.id } }),
      ]);
      if (skuCnt > 0 || ledgerCnt > 0 || recipeCnt > 0) {
        blockers.push({
          level: 'BLOCKER',
          code: 'BASE_UNIT_LOCKED',
          field: 'baseUnit',
          message: `该原料已有关联数据（SKU ${skuCnt}、库存流水 ${ledgerCnt}、食谱 ${recipeCnt}），禁止修改基准单位`,
        });
      }
    }
    if (
      (isCreate || payload.purchaseToBaseRatio !== undefined) &&
      !(Number.isFinite(nextRatio) && nextRatio > 0)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'PURCHASE_RATIO_INVALID',
        field: 'purchaseToBaseRatio',
        message: '采购换算倍数必须大于 0',
      });
    }
    if (
      input.ingredientType === 'FOOD' &&
      (isCreate || payload.purchaseToBaseRatio !== undefined) &&
      nextRatio !== 1
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'FOOD_RATIO_MUST_BE_ONE',
        field: 'purchaseToBaseRatio',
        message: '食材的采购换算倍数固定为 1（规格请放在采购 SKU 中）',
      });
    }

    // 4. 价格底线检查
    if (
      input.ingredientType === 'FOOD' &&
      isCreate &&
      payload.currentPricePerPurchaseUnit !== undefined &&
      payload.currentPricePerPurchaseUnit !== null &&
      Number(payload.currentPricePerPurchaseUnit) > 0
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'FOOD_MANUAL_PRICE_FORBIDDEN',
        field: 'currentPricePerPurchaseUnit',
        message: '新增食材禁止手填成本价，请通过采购 SKU 自动初始化',
      });
    }
    if (
      input.ingredientType === 'FOOD' &&
      isUpdate &&
      payload.currentPricePerPurchaseUnit !== undefined &&
      Math.abs(nextPrice - prevPrice) > 1e-6
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'FOOD_MANUAL_PRICE_FORBIDDEN',
        field: 'currentPricePerPurchaseUnit',
        message: '食材成本只能由建档 SKU 或采购报销写入，禁止手工改价',
      });
    }
    if (
      input.ingredientType !== 'FOOD' &&
      isUpdate &&
      liveIngredient &&
      (payload.currentPricePerPurchaseUnit !== undefined ||
        payload.purchaseToBaseRatio !== undefined)
    ) {
      if (wouldWipeExistingPrice(prevPrice, nextPrice)) {
        blockers.push({
          level: 'BLOCKER',
          code: 'PRICE_WIPED_TO_ZERO',
          field: 'currentPricePerPurchaseUnit',
          message: `当前单价为 ${prevPrice}，不能直接清零`,
        });
      } else {
        const prevUnitCost =
          perBaseUnitCost(prevPrice, liveIngredient.purchaseToBaseRatio) ?? 0;
        const nextUnitCost = perBaseUnitCost(nextPrice, nextRatio) ?? 0;
        if (prevUnitCost > 0 && nextUnitCost > 0) {
          const multiple = nextUnitCost / prevUnitCost;
          if ((multiple > 5 || multiple < 1 / 5) && !options.forcePriceChange) {
            blockers.push({
              level: 'BLOCKER',
              code: 'PRICE_JUMP_TOO_LARGE',
              field: 'currentPricePerPurchaseUnit',
              message: `折合每基准单位成本变动 ${multiple.toFixed(2)} 倍，请核实后勾选 forcePriceChange 放行`,
              details: { prevUnitCost, nextUnitCost, multiple },
            });
          }
        }
      }
    }

    // 5. 安全库存底线（增量门禁：UPDATE 仅当涉及开关或安全库存字段时检查）
    const safetyStockTouched =
      isCreate ||
      payload.procurementEnabled !== undefined ||
      payload.supplementRetailEnabled !== undefined ||
      payload.inventoryTracked !== undefined ||
      payload.safetyStock !== undefined;
    if (
      safetyStockTouched &&
      requiresIngredientSafetyStock({
        type: input.ingredientType,
        procurementEnabled: nextProcurementEnabled,
        supplementRetailEnabled: nextRetailEnabled,
        inventoryTracked: nextInventoryTracked,
      }) &&
      (nextSafetyStock === null || nextSafetyStock === undefined)
    ) {
      blockers.push({
        level: 'BLOCKER',
        code: 'SAFETY_STOCK_REQUIRED',
        field: 'safetyStock',
        message: '已启用采购或补剂商城在售且需入库时，必须填写安全库存（可填 0）',
      });
    }

    // 5.5 全类型外键与集合归属校验（SKU / DIY 推荐商品 / 标签 / 过敏原）
    const skuUpserts = payload.procurementSkuOps?.upsert ?? [];
    for (let i = 0; i < skuUpserts.length; i += 1) {
      const sku = skuUpserts[i];
      const ratio =
        sku.purchaseToBaseRatio !== undefined && sku.purchaseToBaseRatio !== null
          ? Number(sku.purchaseToBaseRatio)
          : Number(sku.packCount ?? 1) * Number(sku.netContentPerPack ?? 1);
      const skuPrice = Number(sku.currentPurchasePrice);
      if (!sku.purchaseUnit?.trim()) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SKU_INVALID',
          field: `procurementSkuOps.upsert[${i}].purchaseUnit`,
          message: `第 ${i + 1} 条采购 SKU 缺少采购单位（purchaseUnit）`,
        });
      }
      if (!Number.isFinite(ratio) || ratio <= 0) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SKU_INVALID',
          field: `procurementSkuOps.upsert[${i}].purchaseToBaseRatio`,
          message: `第 ${i + 1} 条采购 SKU 的换算倍数必须大于 0`,
        });
      }
      if (!Number.isFinite(skuPrice) || skuPrice < 0) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SKU_INVALID',
          field: `procurementSkuOps.upsert[${i}].currentPurchasePrice`,
          message: `第 ${i + 1} 条采购 SKU 的价格必须是大于等于 0 的有效数字`,
        });
      }
      if (isCreate && sku.id) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SKU_NOT_OWNED',
          field: `procurementSkuOps.upsert[${i}].id`,
          message: `新增提案中不应引用已有 SKU id：${sku.id}`,
        });
      } else if (
        isUpdate &&
        sku.id &&
        liveIngredient &&
        !liveSkus.some((s: any) => s.id === sku.id)
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SKU_NOT_OWNED',
          field: `procurementSkuOps.upsert[${i}].id`,
          message: `采购 SKU ${sku.id} 不存在或不属于当前原料`,
        });
      }
    }

    const prodUpserts = payload.recommendedProductOps?.upsert ?? [];
    for (let i = 0; i < prodUpserts.length; i += 1) {
      const prod = prodUpserts[i];
      if (isCreate && prod.id) {
        blockers.push({
          level: 'BLOCKER',
          code: 'RECOMMENDED_PRODUCT_NOT_OWNED',
          field: `recommendedProductOps.upsert[${i}].id`,
          message: `新增提案中不应引用已有 DIY 推荐商品 id：${prod.id}`,
        });
      } else if (
        isUpdate &&
        prod.id &&
        liveIngredient &&
        !liveRecommendedProducts.some((p: any) => p.id === prod.id)
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'RECOMMENDED_PRODUCT_NOT_OWNED',
          field: `recommendedProductOps.upsert[${i}].id`,
          message: `DIY 推荐商品 ${prod.id} 不存在或不属于当前原料`,
        });
      }
    }

    if (
      payload.tagOps &&
      typeof (this.prisma as any).ingredientTag?.findMany === 'function'
    ) {
      const requestedTagIds = Array.from(
        new Set([...(payload.tagOps.set ?? []), ...(payload.tagOps.add ?? [])]),
      ).filter(Boolean);
      if (requestedTagIds.length > 0) {
        const found = await (this.prisma as any).ingredientTag.findMany({
          where: { id: { in: requestedTagIds } },
          select: { id: true },
        });
        const validSet = new Set(found.map((t: any) => t.id));
        const missing = requestedTagIds.filter((id) => !validSet.has(id));
        if (missing.length > 0) {
          blockers.push({
            level: 'BLOCKER',
            code: 'TAG_NOT_FOUND',
            field: 'tagOps',
            message: `以下原料标签不存在：${missing.join('、')}`,
          });
        }
      }
    }

    if (
      payload.allergenTagOps &&
      typeof (this.prisma as any).allergenTag?.findMany === 'function'
    ) {
      const requestedAllergenIds = Array.from(
        new Set([
          ...(payload.allergenTagOps.set ?? []),
          ...(payload.allergenTagOps.add ?? []),
        ]),
      ).filter(Boolean);
      if (requestedAllergenIds.length > 0) {
        const found = await (this.prisma as any).allergenTag.findMany({
          where: { id: { in: requestedAllergenIds }, enabled: true },
          select: { id: true },
        });
        const validSet = new Set(found.map((t: any) => t.id));
        const invalid = requestedAllergenIds.filter((id) => !validSet.has(id));
        if (invalid.length > 0) {
          blockers.push({
            level: 'BLOCKER',
            code: 'ALLERGEN_TAG_INVALID',
            field: 'allergenTagOps',
            message: `以下过敏原标签不存在或已停用：${invalid.join('、')}`,
          });
        }
      }
    }

    // 6. 食材专属门禁（去枷锁：仅当 procurementEnabled === true 时强制 SKU）
    if (input.ingredientType === 'FOOD') {
      const deactivateSkuSet = new Set(
        payload.procurementSkuOps?.deactivateIds ?? [],
      );
      const remainingExistingActiveSkus = liveSkus.filter(
        (s: any) => s.isActive && !deactivateSkuSet.has(s.id),
      ).length;
      const addedActiveSkus = skuUpserts.filter(
        (s) => s.isActive !== false && !s.id,
      ).length;
      const totalActiveSkusAfter = remainingExistingActiveSkus + addedActiveSkus;

      if (isCreate && nextProcurementEnabled) {
        if (skuUpserts.length === 0) {
          blockers.push({
            level: 'BLOCKER',
            code: 'FOOD_SKU_REQUIRED_FOR_PROCUREMENT',
            field: 'procurementSkuOps',
            message: '启用采购的新增食材至少需要 1 条有效采购 SKU 用于初始化成本',
          });
        } else {
          const defaultSku =
            skuUpserts.find((s) => s.isDefault) ?? skuUpserts[0];
          if (!(Number(defaultSku?.currentPurchasePrice) > 0)) {
            blockers.push({
              level: 'BLOCKER',
              code: 'FOOD_SKU_INVALID',
              field: 'procurementSkuOps',
              message: '启用采购的新增食材，默认/首个采购 SKU 的价格必须大于 0',
            });
          }
        }
      } else if (
        isUpdate &&
        liveIngredient &&
        liveIngredient.procurementEnabled !== true &&
        nextProcurementEnabled &&
        totalActiveSkusAfter === 0
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'FOOD_SKU_REQUIRED_FOR_PROCUREMENT',
          field: 'procurementSkuOps',
          message: '启用采购的食材至少需要 1 条启用中的采购 SKU',
        });
      } else if (isCreate && !nextProcurementEnabled && skuUpserts.length === 0) {
        warnings.push({
          level: 'WARNING',
          code: 'FOOD_NO_SKU_NON_PROCUREMENT',
          field: 'procurementSkuOps',
          message: '当前未启用采购且无 SKU（允许入库，后续启用采购前需补录 SKU）',
        });
      }

      // 过敏原疑似漏标提醒
      if (this.allergenVocabularyService && nextName) {
        const suggested = await this.allergenVocabularyService
          .suggestAllergensForName(nextName)
          .catch(() => []);
        const effectiveAllergens = new Set(
          payload.allergenTagOps?.set ?? [
            ...liveAllergenTagIds,
            ...(payload.allergenTagOps?.add ?? []),
          ],
        );
        for (const rem of payload.allergenTagOps?.remove ?? []) {
          effectiveAllergens.delete(rem);
        }
        const missing = suggested.filter((s) => !effectiveAllergens.has(s.id));
        if (missing.length > 0) {
          warnings.push({
            level: 'WARNING',
            code: 'ALLERGEN_SUSPECTED_MISSING',
            field: 'allergenTagOps',
            message: `名称疑似命中过敏原「${missing.map((m) => m.name).join('、')}」，建议确认标注`,
          });
        }
      }
    }

    // 7. 营养档案校验（PACKAGING 永不要求营养档案）
    let projectedNutritionProfile: any = liveIngredient?.nutritionProfile ?? null;
    if (input.ingredientType !== 'PACKAGING') {
      const nOps = payload.nutritionProfileOps;
      const upserts = nOps?.upsert ?? [];
      const hasUsableUpsert = upserts.some(
        (u) => Boolean(u.nutritionFoodId || u.nutritionData || u.nutrientPatch),
      );
      if (input.ingredientType === 'FOOD' && isCreate && !hasUsableUpsert) {
        blockers.push({
          level: 'BLOCKER',
          code: 'FOOD_NUTRITION_REQUIRED',
          field: 'nutritionProfileOps',
          message: '新增食材必须至少携带 1 份可用营养档案',
        });
      }

      // 校验 setPrimaryProfileId 与 removeMappingIds
      if (
        nOps?.setPrimaryProfileId &&
        typeof this.prisma.nutritionFood?.findUnique === 'function'
      ) {
        const targetNf = await this.prisma.nutritionFood.findUnique({
          where: { id: nOps.setPrimaryProfileId },
          select: { id: true, nutritionData: true },
        });
        if (!targetNf) {
          blockers.push({
            level: 'BLOCKER',
            code: 'PRIMARY_NUTRITION_NOT_FOUND',
            field: 'nutritionProfileOps.setPrimaryProfileId',
            message: `要设为主档的营养档案 ${nOps.setPrimaryProfileId} 不存在`,
          });
        } else {
          const alreadyMapped = liveNutritionMappings.some(
            (m: any) => m.nutritionFoodId === nOps.setPrimaryProfileId,
          );
          const beingUpserted = upserts.some(
            (u) => u.nutritionFoodId === nOps.setPrimaryProfileId,
          );
          if (isUpdate && !alreadyMapped && !beingUpserted) {
            blockers.push({
              level: 'BLOCKER',
              code: 'PRIMARY_NUTRITION_NOT_MAPPED',
              field: 'nutritionProfileOps.setPrimaryProfileId',
              message: `营养档案 ${nOps.setPrimaryProfileId} 尚未映射到当前原料`,
            });
          } else {
            projectedNutritionProfile = targetNf.nutritionData;
          }
        }
      }

      if (isUpdate && liveIngredient && nOps?.removeMappingIds?.length) {
        for (const mappingId of nOps.removeMappingIds) {
          const matched = (liveIngredient.nutritionFoodMappings ?? []).find(
            (m: any) => m.id === mappingId,
          );
          if (matched?.isPrimary) {
            blockers.push({
              level: 'BLOCKER',
              code: 'CANNOT_REMOVE_PRIMARY_MAPPING',
              field: 'nutritionProfileOps.removeMappingIds',
              message: `不能直接移除主营养档案映射（${mappingId}）`,
            });
          } else if (
            matched &&
            typeof (this.prisma as any).recipeItem?.count === 'function'
          ) {
            const recipeUseCount = await (this.prisma as any).recipeItem.count({
              where: {
                ingredientId: liveIngredient.id,
                nutritionFoodId: matched.nutritionFoodId,
              },
            });
            if (recipeUseCount > 0) {
              blockers.push({
                level: 'BLOCKER',
                code: 'MAPPING_REFERENCED_BY_RECIPE',
                field: 'nutritionProfileOps.removeMappingIds',
                message: `营养档案映射（${mappingId}）已被 ${recipeUseCount} 条正式食谱引用，禁止移除`,
              });
            }
          }
        }
      }

      const touchedSharedMappings: string[] = [];
      let touchedPrimaryNutrition = Boolean(nOps?.setPrimaryProfileId);

      for (const item of upserts) {
        if (
          item.sourceRecordId &&
          typeof this.prisma.nutritionSourceRecord?.findUnique === 'function'
        ) {
          const rec = await this.prisma.nutritionSourceRecord.findUnique({
            where: { id: item.sourceRecordId },
            select: { id: true, status: true },
          });
          if (!rec || rec.status === 'DEPRECATED') {
            blockers.push({
              level: 'BLOCKER',
              code: 'NUTRITION_SOURCE_INVALID',
              field: 'nutritionProfileOps',
              message: `引用的营养源记录 ${item.sourceRecordId} 不存在或已废弃`,
            });
          }
        }

        let resolvedExistingFood: any = null;
        let resolvedMapping: any = null;
        if (item.nutritionFoodId) {
          resolvedMapping = (liveIngredient?.nutritionFoodMappings ?? []).find(
            (m: any) => m.nutritionFoodId === item.nutritionFoodId,
          );
          if (typeof this.prisma.nutritionFood?.findUnique === 'function') {
            resolvedExistingFood = await this.prisma.nutritionFood.findUnique({
              where: { id: item.nutritionFoodId },
              select: {
                id: true,
                name: true,
                nutritionData: true,
                _count: { select: { mappings: true } },
              },
            });
            if (!resolvedExistingFood) {
              blockers.push({
                level: 'BLOCKER',
                code: 'NUTRITION_FOOD_NOT_FOUND',
                field: 'nutritionProfileOps',
                message: `引用的营养档案 ${item.nutritionFoodId} 不存在`,
              });
            }
          }
        } else if (isUpdate && liveIngredient) {
          const mappings: any[] = liveIngredient.nutritionFoodMappings ?? [];
          if (item.preparationState) {
            resolvedMapping = mappings.find(
              (m) =>
                m.nutritionFood?.preparationState === item.preparationState,
            );
          }
          if (!resolvedMapping && (item.isPrimary === true || upserts.length === 1)) {
            resolvedMapping = mappings.find((m) => m.isPrimary);
          }
          resolvedExistingFood = resolvedMapping?.nutritionFood ?? null;
        }

        const isModifyingData = Boolean(item.nutritionData || item.nutrientPatch);
        if (
          isModifyingData &&
          resolvedExistingFood &&
          (resolvedExistingFood._count?.mappings ?? 1) > 1
        ) {
          touchedSharedMappings.push(resolvedExistingFood.name || resolvedExistingFood.id);
        }
        if (
          item.isPrimary === true ||
          resolvedMapping?.isPrimary === true ||
          (upserts.length === 1 && !item.nutritionFoodId)
        ) {
          touchedPrimaryNutrition = true;
        }

        let effectiveProfileObj: Record<string, any> | null = null;
        if (item.nutritionData) {
          effectiveProfileObj = item.nutritionData;
        } else if (item.nutrientPatch) {
          if (resolvedExistingFood?.nutritionData) {
            effectiveProfileObj = mergeNutritionDataPatch(
              resolvedExistingFood.nutritionData as Record<string, any>,
              item.nutrientPatch,
            );
          } else if (isUpdate) {
            blockers.push({
              level: 'BLOCKER',
              code: 'NUTRITION_PATCH_TARGET_MISSING',
              field: 'nutritionProfileOps',
              message: '使用 nutrientPatch 局部更新时必须匹配已有营养档案（指定 nutritionFoodId 或 preparationState）',
            });
          } else {
            effectiveProfileObj = item.nutrientPatch;
          }
        } else if (resolvedExistingFood?.nutritionData) {
          effectiveProfileObj = resolvedExistingFood.nutritionData;
        }

        if (
          effectiveProfileObj &&
          (item.isPrimary === true ||
            resolvedMapping?.isPrimary === true ||
            upserts.length === 1 ||
            !projectedNutritionProfile)
        ) {
          projectedNutritionProfile = effectiveProfileObj;
        }

        if (effectiveProfileObj) {
          const normalized = normalizeNutritionProfile(effectiveProfileObj as any);
          if (normalized) {
            const protein = Number(
              getNutritionProfileFieldValue(normalized, 'macros.crudeProtein') ??
                NaN,
            );
            const fat = Number(
              getNutritionProfileFieldValue(normalized, 'macros.crudeFat') ?? NaN,
            );
            const rawCarbs = getNutritionProfileFieldValue(
              normalized,
              'macros.carbohydrate',
            );
            const carbs = rawCarbs === undefined ? 0 : Number(rawCarbs);
            const energy = Number(
              getNutritionProfileFieldValue(normalized, 'macros.energyKcal') ??
                NaN,
            );

            if (
              (Number.isFinite(protein) && protein < 0) ||
              (Number.isFinite(fat) && fat < 0) ||
              (Number.isFinite(carbs) && carbs < 0) ||
              (Number.isFinite(energy) && energy < 0)
            ) {
              blockers.push({
                level: 'BLOCKER',
                code: 'NUTRITION_VALUE_NEGATIVE',
                field: 'nutritionProfileOps',
                message: '宏量营养素或能量不能为负数',
              });
            }

            if (
              input.ingredientType === 'FOOD' &&
              Number.isFinite(protein) &&
              Number.isFinite(fat) &&
              protein + fat + carbs > 105
            ) {
              blockers.push({
                level: 'BLOCKER',
                code: 'NUTRITION_MACROS_IMPOSSIBLE',
                field: 'nutritionProfileOps',
                message: `宏量营养素之和（${(protein + fat + carbs).toFixed(1)}g/100g）超过物理上限`,
              });
            }
            if (
              input.ingredientType === 'FOOD' &&
              Number.isFinite(protein) &&
              Number.isFinite(fat) &&
              Number.isFinite(energy) &&
              energy > 0
            ) {
              const expected = protein * 4 + fat * 9 + carbs * 4;
              if (expected > 20 && Math.abs(energy - expected) / expected > 0.25) {
                warnings.push({
                  level: 'WARNING',
                  code: 'ENERGY_ATWATER_DEVIATION',
                  field: 'nutritionProfileOps',
                  message: `能量标称 ${energy.toFixed(1)} kcal 与 4/9/4 反算 ${expected.toFixed(1)} kcal 偏差超过 25%`,
                });
              }
            }
          }
        }
      }

      if (isUpdate && liveIngredient && touchedSharedMappings.length > 0) {
        willForkSharedNutritionFood = true;
        impacts.push({
          level: 'IMPACT',
          code: 'SHARED_NUTRITION_FOOD_FORK',
          field: 'nutritionProfileOps',
          message: `营养档案「${touchedSharedMappings.join('、')}」被多条原料共享，通过后将自动拆分为专属新档案（旧映射降为非主留存，不破坏已发布食谱）`,
        });
      }

      const willChangePrimarySemantically =
        isUpdate &&
        touchedPrimaryNutrition &&
        !areNutritionProfilesSemanticallyEqual(
          liveIngredient?.nutritionProfile,
          projectedNutritionProfile,
        );
      const clearingGroup =
        payload.equivalenceGroupId === null || payload.equivalenceGroupId === '';
      if (
        isUpdate &&
        liveIngredient &&
        input.ingredientType === 'SUPPLEMENT' &&
        willChangePrimarySemantically &&
        !clearingGroup &&
        liveIngredient.equivalenceGroup &&
        (liveIngredient.equivalenceGroup.status === 'APPROVED' ||
          liveIngredient.equivalenceGroup.status === 'PENDING_REVIEW')
      ) {
        willDemoteEquivalenceGroup = {
          groupId: liveIngredient.equivalenceGroup.id,
          groupName: liveIngredient.equivalenceGroup.name,
          previousStatus: liveIngredient.equivalenceGroup.status,
        };
        impacts.push({
          level: 'IMPACT',
          code: 'EQUIVALENCE_GROUP_DEMOTION',
          message: `修改补剂营养后，等价组「${liveIngredient.equivalenceGroup.name}」将从 ${liveIngredient.equivalenceGroup.status} 退回草稿（审核时可勾选 reapproveGroup 同事务重新审核）`,
        });
      }
    }

    // 8. 补剂专属门禁（去枷锁：非采购且非商城不强制采购价/单位/倍数；无等价组仅为 WARNING）
    if (input.ingredientType === 'SUPPLEMENT') {
      const needPurchaseInfo = nextProcurementEnabled || nextRetailEnabled;
      const purchaseGateActive =
        isCreate ||
        payload.procurementEnabled === true ||
        payload.supplementRetailEnabled === true ||
        payload.purchaseUnit !== undefined ||
        payload.purchaseToBaseRatio !== undefined ||
        payload.currentPricePerPurchaseUnit !== undefined;
      if (
        purchaseGateActive &&
        needPurchaseInfo &&
        (!nextPurchaseUnit || !(nextRatio > 0) || !(nextPrice > 0))
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SUPPLEMENT_PURCHASE_INFO_REQUIRED',
          message: '启用采购或商城上架的补剂，必须填写采购单位、换算倍数与大于 0 的采购价',
        });
      }

      const nextGroupId =
        payload.equivalenceGroupId !== undefined
          ? payload.equivalenceGroupId || null
          : liveIngredient?.equivalenceGroupId ?? null;
      if (!nextGroupId && (isCreate || payload.equivalenceGroupId !== undefined)) {
        warnings.push({
          level: 'WARNING',
          code: 'SUPPLEMENT_UNGROUPED',
          field: 'equivalenceGroupId',
          message: '暂未归入等价组（允许通过，缺货时无法自动推荐替代原料）',
        });
      }

      let group: any = null;
      if (
        nextGroupId &&
        typeof this.prisma.supplementEquivalenceGroup?.findUnique === 'function'
      ) {
        group = await this.prisma.supplementEquivalenceGroup.findUnique({
          where: { id: nextGroupId },
          select: {
            id: true,
            name: true,
            status: true,
            isActive: true,
            nutrientKey: true,
            nutrientLabel: true,
            nutrientUnit: true,
            _count: { select: { ingredients: true } },
          },
        });
        if (!group) {
          blockers.push({
            level: 'BLOCKER',
            code: 'EQUIVALENCE_GROUP_NOT_FOUND',
            field: 'equivalenceGroupId',
            message: `等价组 ${nextGroupId} 不存在`,
          });
        }
      }

      const checkRetailGate =
        nextRetailEnabled &&
        (isCreate ||
          payload.supplementRetailEnabled === true ||
          payload.physicalForm !== undefined ||
          payload.shelfLifeMonths !== undefined ||
          payload.storageCondition !== undefined ||
          payload.currentPricePerPurchaseUnit !== undefined ||
          payload.purchaseUnit !== undefined ||
          payload.purchaseToBaseRatio !== undefined ||
          payload.baseUnit !== undefined ||
          payload.unitDisplayLabel !== undefined ||
          payload.properties !== undefined ||
          payload.equivalenceGroupId !== undefined ||
          payload.nutritionProfileOps !== undefined);
      if (checkRetailGate) {
        const { displayUnit, propertiesDisplayUnit } = resolveSupplementDisplayUnit({
          unitDisplayLabel: nextUnitDisplayLabel,
          purchaseUnit: nextPurchaseUnit,
          baseUnit: nextBaseUnit,
          properties: nextProperties,
        });
        const eqInfo: SupplementIssueEquivalenceGroup | null = group
          ? {
              name: group.name,
              status: group.status,
              isActive: group.isActive,
              memberCount: group._count?.ingredients ?? 1,
              nutrientLabel: group.nutrientLabel,
              nutrientUnit: group.nutrientUnit,
            }
          : null;
        let concentration: SupplementIssueConcentration | null = null;
        if (group && this.supplementDosageService) {
          const res = this.supplementDosageService.resolveConcentration(
            {
              baseUnit: nextBaseUnit,
              unitDisplayLabel: nextUnitDisplayLabel,
              properties: nextProperties,
              nutritionProfile: projectedNutritionProfile,
            },
            {
              fieldPath: group.nutrientKey,
              label: group.nutrientLabel,
              unit: group.nutrientUnit,
              targetValuePerKg: 1,
            },
          );
          concentration =
            res.status === 'OK'
              ? { status: 'OK' }
              : res.status === 'UNIT_MISMATCH'
                ? { status: 'UNIT_MISMATCH', actualUnit: res.actualUnit }
                : { status: 'MISSING' };
        }
        const catalogIssues = evaluateSupplementIssues({
          price: nextPrice,
          purchaseToBaseRatio: nextRatio,
          physicalForm: (nextPhysicalForm as SupplementIssuePhysicalForm) || null,
          baseUnit: nextBaseUnit,
          unitDisplayLabel: nextUnitDisplayLabel,
          displayUnit,
          propertiesDisplayUnit,
          shelfLifeMonths: nextShelfLifeMonths,
          storageCondition: nextStorageCondition,
          sameNameCount: 1,
          equivalenceGroup: eqInfo,
          concentration,
        });
        for (const issue of catalogIssues) {
          if (issue.level === 'ERROR') {
            blockers.push({
              level: 'BLOCKER',
              code: `SUPPLEMENT_${issue.code}`,
              message: issue.message,
            });
          } else if (issue.code !== 'EQUIVALENCE_UNGROUPED') {
            warnings.push({
              level: 'WARNING',
              code: `SUPPLEMENT_${issue.code}`,
              message: issue.message,
            });
          }
        }
        if (!nextStorageCondition || !String(nextStorageCondition).trim()) {
          blockers.push({
            level: 'BLOCKER',
            code: 'SUPPLEMENT_STORAGE_MISSING',
            field: 'storageCondition',
            message: '补剂开启商城上架必须填写储存条件',
          });
        }
      }

      if (nextGroupId && nextProcurementEnabled) {
        const siblingCount = await this.prisma.ingredient.count({
          where: {
            equivalenceGroupId: nextGroupId,
            procurementEnabled: true,
            ...(isUpdate && input.targetIngredientId
              ? { id: { not: input.targetIngredientId } }
              : {}),
          },
        });
        if (siblingCount >= 2) {
          blockers.push({
            level: 'BLOCKER',
            code: 'EQUIVALENCE_PROCUREMENT_LIMIT',
            field: 'procurementEnabled',
            message: '同一等价组最多允许 2 个补剂同时启用生产/采购',
          });
        }
      }
    }

    // 9. 包材专属门禁
    if (input.ingredientType === 'PACKAGING') {
      const nextWeightG =
        payload.weightG !== undefined
          ? payload.weightG
          : liveIngredient?.weightG ?? null;
      if (isCreate && nextProperties.is_consumable === undefined) {
        blockers.push({
          level: 'BLOCKER',
          code: 'PACKAGING_CONSUMABLE_FLAG_REQUIRED',
          field: 'properties.is_consumable',
          message: '新增包材必须明确 properties.is_consumable（是否耗材）',
        });
      }
      if (
        nextProperties.is_consumable === true &&
        (isCreate ||
          payload.weightG !== undefined ||
          payload.properties?.is_consumable !== undefined) &&
        !(Number(nextWeightG ?? 0) > 0)
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'PACKAGING_WEIGHT_REQUIRED',
          field: 'weightG',
          message: '耗材包材必须填写大于 0 的单件自重（weightG）',
        });
      }
    }

    // 10. 下游影响面（已发布食谱 / 包材规则 / 关停采购或商城）
    if (isUpdate && liveIngredient) {
      const p = this.prisma as any;
      const [
        publishedRecipes,
        publishedRecipeTotal,
        draftRecipes,
        draftRecipeTotal,
        globalConfig,
        pkgRules,
      ] = await Promise.all([
        typeof p.recipeItem?.findMany === 'function'
          ? p.recipeItem.findMany({
              where: { ingredientId: liveIngredient.id },
              select: {
                recipe: {
                  select: {
                    recipeId: true,
                    name: true,
                    status: true,
                    isCustomRecipe: true,
                    customOrderId: true,
                    seriesId: true,
                  },
                },
              },
              take: 30,
            })
          : Promise.resolve([]),
        typeof p.recipeItem?.count === 'function'
          ? p.recipeItem.count({ where: { ingredientId: liveIngredient.id } })
          : Promise.resolve(0),
        typeof p.designRecipeItem?.findMany === 'function'
          ? p.designRecipeItem.findMany({
              where: { ingredientId: liveIngredient.id },
              select: {
                designRecipe: {
                  select: {
                    id: true,
                    name: true,
                    status: true,
                    seriesId: true,
                    customerDogId: true,
                    publishedRecipeId: true,
                    orderDesign: { select: { id: true } },
                  },
                },
              },
              take: 30,
            })
          : Promise.resolve([]),
        typeof p.designRecipeItem?.count === 'function'
          ? p.designRecipeItem.count({ where: { ingredientId: liveIngredient.id } })
          : Promise.resolve(0),
        liveIngredient.type === 'PACKAGING' &&
        typeof p.globalConfig?.findFirst === 'function'
          ? p.globalConfig.findFirst({
              select: {
                defaultProductLabelId: true,
                defaultIcePackId: true,
                packagingDeductionConfig: true,
              },
            })
          : Promise.resolve(null),
        liveIngredient.type === 'PACKAGING' &&
        typeof p.supplementPackagingRule?.findMany === 'function'
          ? p.supplementPackagingRule.findMany({
              where: { ingredientId: liveIngredient.id },
              select: { id: true, role: true, ingredientId: true, enabled: true },
            })
          : Promise.resolve([]),
      ]);

      const pubTotal = Math.max(publishedRecipeTotal || 0, publishedRecipes.length);
      const drfTotal = Math.max(draftRecipeTotal || 0, draftRecipes.length);
      recipeImpactCount = pubTotal + drfTotal;
      if (recipeImpactCount > 0) {
        const mappedPublished = publishedRecipes
          .map((r: any) => r.recipe)
          .filter(Boolean);
        const mappedDrafts = draftRecipes
          .map((r: any) => r.designRecipe)
          .filter(Boolean);

        const isCustomPublished = (r: any) =>
          Boolean(
            r?.isCustomRecipe ||
              r?.status === 'PRIVATE_CUSTOM' ||
              r?.customOrderId,
          );
        const productLineRecipes = mappedPublished.filter(
          (r: any) => !isCustomPublished(r),
        );
        const customRecipes = mappedPublished.filter((r: any) =>
          isCustomPublished(r),
        );

        const customPublishedIds = new Set(
          customRecipes.map((r: any) => String(r.recipeId || '')).filter(Boolean),
        );
        const isCustomDraft = (d: any) =>
          Boolean(
            d?.customerDogId ||
              d?.orderDesign ||
              customPublishedIds.has(String(d?.id || '')) ||
              (d?.publishedRecipeId &&
                customPublishedIds.has(String(d.publishedRecipeId))),
          );
        const productLineDrafts = mappedDrafts.filter(
          (d: any) => !isCustomDraft(d),
        );
        const customDrafts = mappedDrafts.filter((d: any) => isCustomDraft(d));

        const uniqueProductLineIds = new Set([
          ...productLineRecipes.map((r: any) => String(r.recipeId || r.name)),
          ...productLineDrafts.map((d: any) =>
            String(d.publishedRecipeId || d.id || d.name),
          ),
        ]);
        const uniqueCustomIds = new Set([
          ...customRecipes.map((r: any) => String(r.recipeId || r.name)),
          ...customDrafts.map((d: any) =>
            String(d.publishedRecipeId || d.id || d.name),
          ),
        ]);

        impacts.push({
          level: 'IMPACT',
          code: 'AFFECTED_RECIPES',
          message: `影响产品线食谱 ${uniqueProductLineIds.size} 道、定制食谱 ${uniqueCustomIds.size} 道（正式 ${pubTotal} 条 / 草稿 ${drfTotal} 条）`,
          details: {
            publishedTotalCount: pubTotal,
            draftTotalCount: drfTotal,
            publishedRecipes: mappedPublished,
            draftRecipes: mappedDrafts,
            productLineCount: uniqueProductLineIds.size,
            customCount: uniqueCustomIds.size,
            productLineRecipes,
            productLineDrafts,
            customRecipes,
            customDrafts,
          },
        });
      }

      const disablingProc =
        liveIngredient.procurementEnabled === true && !nextProcurementEnabled;
      const disablingRetail =
        liveIngredient.supplementRetailEnabled === true && !nextRetailEnabled;
      if (disablingProc || disablingRetail) {
        const stockAgg =
          typeof p.inventoryLedgerEntry?.aggregate === 'function'
            ? await p.inventoryLedgerEntry.aggregate({
                where: { ingredientId: liveIngredient.id },
                _sum: { deltaG: true },
              })
            : { _sum: { deltaG: 0 } };
        const currentStock = Number(stockAgg?._sum?.deltaG ?? 0);

        let isLastActiveInGroup = false;
        if (
          disablingRetail &&
          liveIngredient.equivalenceGroupId &&
          liveIngredient.equivalenceGroup?.status === 'APPROVED' &&
          typeof p.ingredient?.count === 'function'
        ) {
          const siblingRetailCount = await p.ingredient.count({
            where: {
              equivalenceGroupId: liveIngredient.equivalenceGroupId,
              id: { not: liveIngredient.id },
              supplementRetailEnabled: true,
            },
          });
          isLastActiveInGroup = siblingRetailCount === 0;
        }

        if (
          (recipeImpactCount > 0 ||
            Math.abs(currentStock) > 1e-6 ||
            isLastActiveInGroup) &&
          !options.confirmForce
        ) {
          const reasons: string[] = [];
          if (recipeImpactCount > 0) reasons.push(`食谱引用（${recipeImpactCount}）`);
          if (Math.abs(currentStock) > 1e-6) reasons.push(`库存余额（${currentStock}）`);
          if (isLastActiveInGroup) reasons.push('已审等价组内最后在售成员');
          blockers.push({
            level: 'BLOCKER',
            code: 'CONFIRM_FORCE_REQUIRED',
            message: `关停采购或商城时仍有${reasons.join('、')}，请审核人勾选 confirmForce 确认`,
          });
        }
      }

      if (liveIngredient.type === 'PACKAGING') {
        const pkgRefs = findPackagingReferences(
          liveIngredient.id,
          globalConfig,
          pkgRules,
        );
        if (pkgRefs.length > 0) {
          impacts.push({
            level: 'IMPACT',
            code: 'PACKAGING_CONFIG_REFERENCES',
            message: `当前包材被 ${pkgRefs.length} 处扣减配置引用：${pkgRefs.map((r) => r.label).join('、')}`,
            details: { refs: pkgRefs },
          });
        }
      }
    }

    const safeForBatchApprove =
      blockers.length === 0 &&
      warnings.length === 0 &&
      impacts.length === 0 &&
      recipeImpactCount === 0 &&
      !hasConcurrencyConflict &&
      !willForkSharedNutritionFood &&
      !willDemoteEquivalenceGroup;

    return {
      blockers,
      warnings,
      impacts,
      recipeImpactCount,
      hasConcurrencyConflict,
      conflictFields,
      willForkSharedNutritionFood,
      willDemoteEquivalenceGroup,
      safeForBatchApprove,
    };
  }
}
