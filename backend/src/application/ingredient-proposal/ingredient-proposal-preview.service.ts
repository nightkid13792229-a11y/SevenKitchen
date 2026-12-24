import { Injectable, Optional } from '@nestjs/common';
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
import {
  getNutritionProfileFieldValue,
} from '../../domain/ingredient/nutrition-field-catalog';
import { normalizeNutritionProfile } from '../../domain/ingredient/nutrition-profile.utils';
import { detectTouchedFieldConflicts } from './ingredient-proposal-diff';
import type {
  ApproveProposalOptions,
  IngredientBaseSnapshot,
  IngredientProposalPayload,
  ProposalCheckItem,
  ProposalPreviewResult,
} from './ingredient-proposal.types';

const VALID_BASE_UNITS = new Set(['G', 'ML', 'PCS']);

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
                    _count: { select: { mappings: true } },
                  },
                },
              },
            },
            procurementSkus: { select: { id: true, isActive: true } },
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

    // 6. 食材专属门禁（去枷锁：仅当 procurementEnabled === true 时强制 SKU）
    if (input.ingredientType === 'FOOD') {
      const skuUpserts = payload.procurementSkuOps?.upsert ?? [];
      if (isCreate && nextProcurementEnabled) {
        if (skuUpserts.length === 0) {
          blockers.push({
            level: 'BLOCKER',
            code: 'FOOD_SKU_REQUIRED_FOR_PROCUREMENT',
            field: 'procurementSkuOps',
            message: '启用采购的新增食材至少需要 1 条有效采购 SKU 用于初始化成本',
          });
        } else {
          const validSku = skuUpserts.some((sku) => {
            const hasRatio =
              (Number(sku.purchaseToBaseRatio) > 0) ||
              (Number(sku.packCount) > 0 && Number(sku.netContentPerPack) > 0);
            return (
              Boolean(sku.purchaseUnit?.trim()) &&
              hasRatio &&
              Number(sku.currentPurchasePrice) > 0
            );
          });
          if (!validSku) {
            blockers.push({
              level: 'BLOCKER',
              code: 'FOOD_SKU_INVALID',
              field: 'procurementSkuOps',
              message: '启用采购的新增食材缺少完整的 SKU（需包含采购单位、件数/净含量或换算倍数、大于 0 的价格）',
            });
          }
        }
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
    if (input.ingredientType !== 'PACKAGING') {
      const upserts = payload.nutritionProfileOps?.upsert ?? [];
      if (input.ingredientType === 'FOOD' && isCreate && upserts.length === 0) {
        blockers.push({
          level: 'BLOCKER',
          code: 'FOOD_NUTRITION_REQUIRED',
          field: 'nutritionProfileOps',
          message: '新增食材必须至少携带 1 份可用营养档案',
        });
      }

      for (const item of upserts) {
        if (item.sourceRecordId && typeof this.prisma.nutritionSourceRecord?.findUnique === 'function') {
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

        const profileObj = item.nutritionData ?? item.nutrientPatch;
        if (profileObj) {
          const normalized = normalizeNutritionProfile(profileObj as any);
          const protein = Number(
            normalized
              ? (getNutritionProfileFieldValue(normalized, 'macros.protein_g') ?? NaN)
              : NaN,
          );
          const fat = Number(
            normalized
              ? (getNutritionProfileFieldValue(normalized, 'macros.fat_g') ?? NaN)
              : NaN,
          );
          const carbs = Number(
            normalized
              ? (getNutritionProfileFieldValue(normalized, 'macros.carbs_g') ?? NaN)
              : NaN,
          );
          const energy = Number(
            normalized
              ? (getNutritionProfileFieldValue(normalized, 'macros.energy_kcal') ?? NaN)
              : NaN,
          );
          if (
            input.ingredientType === 'FOOD' &&
            Number.isFinite(protein) &&
            Number.isFinite(fat) &&
            Number.isFinite(carbs) &&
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
            Number.isFinite(carbs) &&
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

      // 共享档案 COW 拆分与等价组退回草稿影响面
      if (isUpdate && liveIngredient && upserts.length > 0) {
        const primary = (liveIngredient.nutritionFoodMappings ?? []).find(
          (m: any) => m.isPrimary,
        );
        if (primary && (primary.nutritionFood?._count?.mappings ?? 1) > 1) {
          willForkSharedNutritionFood = true;
          impacts.push({
            level: 'IMPACT',
            code: 'SHARED_NUTRITION_FOOD_FORK',
            field: 'nutritionProfileOps',
            message: `当前主营养档案「${primary.nutritionFood.name}」被 ${primary.nutritionFood._count.mappings} 条原料共享，通过后将自动拆分为专属新档案（旧映射降为非主留存，不破坏已发布食谱）`,
          });
        }

        if (
          input.ingredientType === 'SUPPLEMENT' &&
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
    }

    // 8. 补剂专属门禁（去枷锁：非采购且非商城不强制采购价/单位/倍数；无等价组仅为 WARNING）
    if (input.ingredientType === 'SUPPLEMENT') {
      const needPurchaseInfo = nextProcurementEnabled || nextRetailEnabled;
      if (
        isCreate &&
        needPurchaseInfo &&
        (!nextPurchaseUnit || !(nextRatio > 0) || !(nextPrice > 0))
      ) {
        blockers.push({
          level: 'BLOCKER',
          code: 'SUPPLEMENT_PURCHASE_INFO_REQUIRED',
          message: '启用采购或商城上架的新增补剂，必须填写采购单位、换算倍数与大于 0 的采购价',
        });
      }

      const nextGroupId =
        payload.equivalenceGroupId !== undefined
          ? payload.equivalenceGroupId
          : liveIngredient?.equivalenceGroupId ?? null;
      if (!nextGroupId && (isCreate || payload.equivalenceGroupId !== undefined)) {
        warnings.push({
          level: 'WARNING',
          code: 'SUPPLEMENT_UNGROUPED',
          field: 'equivalenceGroupId',
          message: '暂未归入等价组（允许通过，缺货时无法自动推荐替代原料）',
        });
      }

      const checkRetailGate =
        nextRetailEnabled &&
        (isCreate ||
          payload.supplementRetailEnabled === true ||
          payload.physicalForm !== undefined ||
          payload.shelfLifeMonths !== undefined ||
          payload.currentPricePerPurchaseUnit !== undefined ||
          payload.baseUnit !== undefined ||
          payload.unitDisplayLabel !== undefined);
      if (checkRetailGate) {
        const { displayUnit, propertiesDisplayUnit } = resolveSupplementDisplayUnit({
          unitDisplayLabel: nextUnitDisplayLabel,
          purchaseUnit: nextPurchaseUnit,
          baseUnit: nextBaseUnit,
          properties: nextProperties,
        });
        let eqInfo: SupplementIssueEquivalenceGroup | null = null;
        let concentration: SupplementIssueConcentration | null = null;
        if (nextGroupId && typeof this.prisma.supplementEquivalenceGroup?.findUnique === 'function') {
          const group = await this.prisma.supplementEquivalenceGroup.findUnique({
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
          if (group) {
            eqInfo = {
              name: group.name,
              status: group.status,
              isActive: group.isActive,
              memberCount: group._count?.ingredients ?? 1,
              nutrientLabel: group.nutrientLabel,
              nutrientUnit: group.nutrientUnit,
            };
            if (this.supplementDosageService && liveIngredient) {
              const res = this.supplementDosageService.resolveConcentration(
                {
                  baseUnit: nextBaseUnit,
                  unitDisplayLabel: nextUnitDisplayLabel,
                  properties: nextProperties,
                  nutritionProfile: liveIngredient.nutritionProfile,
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
          }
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
      const [publishedRecipes, draftRecipes, globalConfig, pkgRules] =
        await Promise.all([
          typeof p.recipeItem?.findMany === 'function'
            ? p.recipeItem.findMany({
                where: { ingredientId: liveIngredient.id },
                select: {
                  recipe: { select: { recipeId: true, name: true, status: true } },
                },
                take: 30,
              })
            : Promise.resolve([]),
          typeof p.designRecipeItem?.findMany === 'function'
            ? p.designRecipeItem.findMany({
                where: { ingredientId: liveIngredient.id },
                select: {
                  designRecipe: { select: { id: true, name: true, status: true } },
                },
                take: 30,
              })
            : Promise.resolve([]),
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

      recipeImpactCount = publishedRecipes.length + draftRecipes.length;
      if (recipeImpactCount > 0) {
        impacts.push({
          level: 'IMPACT',
          code: 'AFFECTED_RECIPES',
          message: `影响 ${publishedRecipes.length} 条正式食谱行、${draftRecipes.length} 条设计草稿行`,
          details: {
            publishedRecipes: publishedRecipes.map((r: any) => r.recipe),
            draftRecipes: draftRecipes.map((r: any) => r.designRecipe),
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
        if ((recipeImpactCount > 0 || Math.abs(currentStock) > 1e-6) && !options.confirmForce) {
          blockers.push({
            level: 'BLOCKER',
            code: 'CONFIRM_FORCE_REQUIRED',
            message: `关停采购或商城时仍有食谱引用（${recipeImpactCount}）或库存余额（${currentStock}），请审核人勾选 confirmForce 确认`,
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
      recipeImpactCount === 0 &&
      !hasConcurrencyConflict;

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
