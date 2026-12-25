import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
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
import { areNutritionProfilesSemanticallyEqual } from '../../domain/ingredient/nutrition-profile.utils';
import type {
  ProposalVerificationCheck,
  ProposalVerificationReport,
} from './ingredient-proposal.types';

/**
 * 解耦的三类原料写入后全链路回查服务（不依赖旧 SupplementCreationDraft）。
 * 永不因核验项未通过而抛错。
 */
@Injectable()
export class IngredientProposalVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly supplementDosageService?: SupplementDosageService,
  ) {}

  async verify(ingredientId: string): Promise<ProposalVerificationReport> {
    const checks: ProposalVerificationCheck[] = [];
    const checkedAt = new Date().toISOString();

    try {
      const ingredient = await this.prisma.ingredient.findUnique({
        where: { id: ingredientId },
        include: {
          nutritionFoodMappings: {
            include: { nutritionFood: true },
          },
          procurementSkus: true,
          recommendedProducts: true,
          allergenTags: true,
          supplementPackagingRules: true,
          equivalenceGroup: {
            include: {
              _count: { select: { ingredients: true } },
            },
          },
        },
      });

      if (!ingredient) {
        checks.push({
          code: 'INGREDIENT_EXISTS',
          label: '原料档案存在性',
          ok: false,
          severity: 'ERROR',
          detail: `未查到落库原料 ${ingredientId}`,
        });
        return { ok: false, checkedAt, checks };
      }

      checks.push({
        code: 'INGREDIENT_EXISTS',
        label: '原料档案存在性',
        ok: true,
        severity: 'INFO',
        detail: `已确认落库：${ingredient.name}（${ingredient.type}）`,
      });

      // 重名检查
      const dupCount = await this.prisma.ingredient.count({
        where: {
          name: ingredient.name,
          brand: ingredient.brand,
          productModel: ingredient.productModel,
        },
      });
      checks.push({
        code: 'NO_DUPLICATE_IDENTITY',
        label: '身份唯一性',
        ok: dupCount === 1,
        severity: dupCount === 1 ? 'INFO' : 'ERROR',
        detail:
          dupCount === 1
            ? '名称/品牌/规格唯一，无重复建档'
            : `存在 ${dupCount} 条相同名称/品牌/规格的档案`,
      });

      // 安全库存底线检查
      if (
        requiresIngredientSafetyStock({
          type: ingredient.type,
          procurementEnabled: ingredient.procurementEnabled,
          supplementRetailEnabled: ingredient.supplementRetailEnabled,
          inventoryTracked: ingredient.inventoryTracked,
        })
      ) {
        const hasSafetyStock =
          ingredient.safetyStock !== null && ingredient.safetyStock !== undefined;
        checks.push({
          code: 'SAFETY_STOCK_SET',
          label: '安全库存完整性',
          ok: hasSafetyStock,
          severity: hasSafetyStock ? 'INFO' : 'ERROR',
          detail: hasSafetyStock
            ? `已设置安全库存：${ingredient.safetyStock}`
            : '已启用采购或商城上架且需入库，但安全库存为空',
        });
      }

      const price = Number(ingredient.currentPricePerPurchaseUnit ?? 0);

      // 营养同步检查（FOOD / SUPPLEMENT）
      if (ingredient.type !== 'PACKAGING') {
        const primary = ingredient.nutritionFoodMappings.find((m) => m.isPrimary);
        if (!primary) {
          checks.push({
            code: 'PRIMARY_NUTRITION_SYNCED',
            label: '主营养档案同步',
            ok: false,
            severity: ingredient.type === 'FOOD' ? 'ERROR' : 'WARN',
            detail: '缺少主营养档案映射（isPrimary）',
          });
        } else {
          const synced = areNutritionProfilesSemanticallyEqual(
            ingredient.nutritionProfile as any,
            primary.nutritionFood?.nutritionData as any,
          );
          checks.push({
            code: 'PRIMARY_NUTRITION_SYNCED',
            label: '主营养档案同步',
            ok: synced,
            severity: synced ? 'INFO' : 'ERROR',
            detail: synced
              ? `已与主档案「${primary.nutritionFood?.name ?? primary.nutritionFoodId}」语义一致`
              : '原料营养档案与主 NutritionFood 数值不一致',
          });
        }
      }

      // 食材专属回查
      if (ingredient.type === 'FOOD') {
        const activeSkus = ingredient.procurementSkus.filter((s) => s.isActive);
        if (ingredient.procurementEnabled) {
          checks.push({
            code: 'FOOD_SKU_ACTIVE',
            label: '采购 SKU 可用性',
            ok: activeSkus.length > 0 && price > 0,
            severity: activeSkus.length > 0 && price > 0 ? 'INFO' : 'ERROR',
            detail:
              activeSkus.length > 0 && price > 0
                ? `已挂载 ${activeSkus.length} 个启用中采购 SKU，当前单价 ${price}`
                : `启用中 SKU：${activeSkus.length} 个，当前单价：${price}`,
          });
        }
      }

      // 补剂专属回查
      if (ingredient.type === 'SUPPLEMENT') {
        const sameNameCount = await this.prisma.ingredient.count({
          where: { type: 'SUPPLEMENT', name: ingredient.name },
        });
        const { displayUnit, propertiesDisplayUnit } = resolveSupplementDisplayUnit({
          unitDisplayLabel: ingredient.unitDisplayLabel,
          purchaseUnit: ingredient.purchaseUnit,
          baseUnit: ingredient.baseUnit,
          properties: ingredient.properties,
        });
        const group = ingredient.equivalenceGroup;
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
          const resolved = this.supplementDosageService.resolveConcentration(
            ingredient,
            {
              fieldPath: group.nutrientKey,
              label: group.nutrientLabel,
              unit: group.nutrientUnit,
              targetValuePerKg: 1,
            },
          );
          concentration =
            resolved.status === 'OK'
              ? { status: 'OK' }
              : resolved.status === 'UNIT_MISMATCH'
                ? { status: 'UNIT_MISMATCH', actualUnit: resolved.actualUnit }
                : { status: 'MISSING' };
        }
        const issues = evaluateSupplementIssues({
          price,
          purchaseToBaseRatio: ingredient.purchaseToBaseRatio,
          physicalForm:
            (ingredient.physicalForm as SupplementIssuePhysicalForm) || null,
          baseUnit: ingredient.baseUnit,
          unitDisplayLabel: ingredient.unitDisplayLabel,
          displayUnit,
          propertiesDisplayUnit,
          shelfLifeMonths: ingredient.shelfLifeMonths,
          storageCondition: ingredient.storageCondition,
          sameNameCount: sameNameCount || 1,
          equivalenceGroup: eqInfo,
          concentration,
        });
        const retailBlockers = issues.filter((i) => i.level === 'ERROR');
        if (ingredient.supplementRetailEnabled) {
          const storageMissing =
            !ingredient.storageCondition || !ingredient.storageCondition.trim();
          const allMessages = retailBlockers.map((i) => i.message);
          if (storageMissing) {
            allMessages.push('未填写储存条件');
          }
          checks.push({
            code: 'SUPPLEMENT_RETAIL_READY',
            label: '补剂商城上架体检',
            ok: allMessages.length === 0,
            severity: allMessages.length === 0 ? 'INFO' : 'ERROR',
            detail:
              allMessages.length === 0
                ? '商城上架硬性条件全部通过'
                : allMessages.join('；'),
          });
        } else if (ingredient.procurementEnabled) {
          const purchaseOk =
            Boolean(ingredient.purchaseUnit?.trim()) &&
            Number(ingredient.purchaseToBaseRatio) > 0 &&
            price > 0;
          checks.push({
            code: 'SUPPLEMENT_PROCUREMENT_READY',
            label: '补剂采购参数完整性',
            ok: purchaseOk,
            severity: purchaseOk ? 'INFO' : 'ERROR',
            detail: purchaseOk
              ? `采购参数完整（${ingredient.purchaseUnit}，倍数 ${ingredient.purchaseToBaseRatio}，单价 ${price}）`
              : `启用采购但参数缺失：purchaseUnit=${ingredient.purchaseUnit || '空'}，ratio=${ingredient.purchaseToBaseRatio}，price=${price}`,
          });
          if (retailBlockers.length > 0) {
            checks.push({
              code: 'SUPPLEMENT_CATALOG_HINTS',
              label: '补剂上架前提示',
              ok: false,
              severity: 'WARN',
              detail: retailBlockers.map((i) => i.message).join('；'),
            });
          }
        }
        checks.push({
          code: 'SUPPLEMENT_EQUIVALENCE',
          label: '等价组状态',
          ok: Boolean(group && group.status === 'APPROVED'),
          severity: group && group.status === 'APPROVED' ? 'INFO' : 'WARN',
          detail: !group
            ? '暂未归入等价组'
            : `已归入「${group.name}」（状态：${group.status}）`,
        });
        if (group && ingredient.procurementEnabled) {
          const groupProcCount = await this.prisma.ingredient.count({
            where: {
              equivalenceGroupId: group.id,
              procurementEnabled: true,
            },
          });
          checks.push({
            code: 'SUPPLEMENT_EQUIV_PROCUREMENT_LIMIT',
            label: '等价组生产池上限',
            ok: groupProcCount <= 2,
            severity: groupProcCount <= 2 ? 'INFO' : 'ERROR',
            detail: `当前同组启用生产/采购 ${groupProcCount} 个（上限 2 个）`,
          });
        }
        checks.push({
          code: 'SUPPLEMENT_PACKAGING_RULE',
          label: '包材规则匹配',
          ok: ingredient.supplementPackagingRules.length > 0,
          severity: ingredient.supplementPackagingRules.length > 0 ? 'INFO' : 'WARN',
          detail:
            ingredient.supplementPackagingRules.length > 0
              ? `已关联 ${ingredient.supplementPackagingRules.length} 条补剂包材规则`
              : '暂未单独绑定补剂包材规则（将使用全局默认分装规则）',
        });
      }

      // 包材专属回查
      if (ingredient.type === 'PACKAGING') {
        const props = (ingredient.properties ?? {}) as Record<string, any>;
        const weightOk =
          props.is_consumable !== true || Number(ingredient.weightG ?? 0) > 0;
        checks.push({
          code: 'PACKAGING_WEIGHT',
          label: '耗材自重校验',
          ok: weightOk,
          severity: weightOk ? 'INFO' : 'ERROR',
          detail: weightOk
            ? `耗材标记与自重正常（weightG=${ingredient.weightG ?? '未填'}）`
            : '耗材包材缺少自重（weightG）',
        });
        const globalConfig =
          typeof this.prisma.globalConfig?.findFirst === 'function'
            ? await this.prisma.globalConfig.findFirst({
                select: {
                  defaultProductLabelId: true,
                  defaultIcePackId: true,
                  packagingDeductionConfig: true,
                },
              })
            : null;
        const refs = findPackagingReferences(
          ingredient.id,
          globalConfig,
          ingredient.supplementPackagingRules,
        );
        checks.push({
          code: 'PACKAGING_REFERENCES',
          label: '包材规则引用',
          ok: refs.length > 0,
          severity: refs.length > 0 ? 'INFO' : 'WARN',
          detail:
            refs.length > 0
              ? `已挂载 ${refs.length} 处：${refs.map((r) => r.label).join('、')}`
              : '尚未挂载到全局包材扣减或补剂包材规则',
        });
      }
    } catch (error) {
      checks.push({
        code: 'VERIFICATION_EXCEPTION',
        label: '回查执行状态',
        ok: false,
        severity: 'ERROR',
        detail: error instanceof Error ? error.message : '回查过程发生未知异常',
      });
    }

    const ok = !checks.some((c) => !c.ok && c.severity === 'ERROR');
    return { ok, checkedAt, checks };
  }
}
