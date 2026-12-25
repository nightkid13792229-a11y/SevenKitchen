import { Injectable, NotFoundException, Optional } from '@nestjs/common';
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
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import { areNutritionProfilesSemanticallyEqual } from '../../domain/ingredient/nutrition-profile.utils';
import { IngredientHealthAuditService } from './ingredient-health-audit.service';
import { findPackagingReferences } from './packaging-config-references';

@Injectable()
export class IngredientFullProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly healthAuditService: IngredientHealthAuditService,
    @Optional()
    private readonly allergenVocabularyService?: AllergenVocabularyService,
    @Optional()
    private readonly supplementDosageService?: SupplementDosageService,
  ) {}

  async getFullProfile(ingredientId: string) {
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: ingredientId },
      include: {
        tags: {
          include: {
            tag: {
              select: { id: true, name: true, color: true, parentId: true },
            },
          },
        },
        allergenTags: {
          include: {
            allergenTag: {
              select: {
                id: true,
                code: true,
                name: true,
                category: true,
                commonRank: true,
              },
            },
          },
        },
        nutritionFoodMappings: {
          include: {
            nutritionFood: {
              include: {
                _count: { select: { mappings: true } },
              },
            },
          },
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
        procurementSkus: {
          orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
        },
        recommendedProducts: {
          orderBy: [{ isActive: 'desc' }, { sortOrder: 'asc' }],
        },
        supplementPackagingRules: {
          orderBy: [{ priority: 'asc' }],
        },
        equivalenceGroup: {
          include: {
            ingredients: {
              select: {
                id: true,
                name: true,
                brand: true,
                productModel: true,
                procurementEnabled: true,
                supplementRetailEnabled: true,
                equivalencePriority: true,
              },
              orderBy: [{ equivalencePriority: 'asc' }, { name: 'asc' }],
            },
          },
        },
      },
    });

    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }

    const [
      ledgerAgg,
      ledgerCount,
      creationAudit,
      recipeItems,
      publishedTotalCount,
      designRecipeItems,
      draftTotalCount,
      latestEvidence,
      globalConfig,
      enabledAllergens,
      sameNameCount,
      pendingProposals,
    ] = await Promise.all([
      typeof this.prisma.inventoryLedgerEntry?.aggregate === 'function'
        ? this.prisma.inventoryLedgerEntry.aggregate({
            where: { ingredientId },
            _sum: { deltaG: true },
          })
        : Promise.resolve({ _sum: { deltaG: 0 } }),
      typeof this.prisma.inventoryLedgerEntry?.count === 'function'
        ? this.prisma.inventoryLedgerEntry.count({ where: { ingredientId } })
        : Promise.resolve(0),
      typeof this.prisma.ingredientCreationAudit?.findFirst === 'function'
        ? this.prisma.ingredientCreationAudit.findFirst({
            where: { ingredientId },
            orderBy: { committedAt: 'desc' },
          })
        : Promise.resolve(null),
      typeof this.prisma.recipeItem?.findMany === 'function'
        ? this.prisma.recipeItem.findMany({
            where: { ingredientId },
            select: {
              id: true,
              ratioPercent: true,
              recipe: { select: { recipeId: true, name: true, status: true } },
            },
            orderBy: { id: 'asc' },
            take: 50,
          })
        : Promise.resolve([]),
      typeof this.prisma.recipeItem?.count === 'function'
        ? this.prisma.recipeItem.count({ where: { ingredientId } })
        : Promise.resolve(0),
      typeof this.prisma.designRecipeItem?.findMany === 'function'
        ? this.prisma.designRecipeItem.findMany({
            where: { ingredientId },
            select: {
              id: true,
              weightG: true,
              designRecipe: { select: { id: true, name: true, status: true } },
            },
            orderBy: { id: 'asc' },
            take: 50,
          })
        : Promise.resolve([]),
      typeof this.prisma.designRecipeItem?.count === 'function'
        ? this.prisma.designRecipeItem.count({ where: { ingredientId } })
        : Promise.resolve(0),
      ingredient.type === 'SUPPLEMENT' &&
      typeof this.prisma.supplementLabelEvidence?.findFirst === 'function'
        ? this.prisma.supplementLabelEvidence.findFirst({
            where: { ingredientId },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve(null),
      ingredient.type === 'PACKAGING' &&
      typeof this.prisma.globalConfig?.findFirst === 'function'
        ? this.prisma.globalConfig.findFirst({
            select: {
              defaultProductLabelId: true,
              defaultIcePackId: true,
              packagingDeductionConfig: true,
            },
          })
        : Promise.resolve(null),
      this.allergenVocabularyService
        ? this.allergenVocabularyService.listEnabledTags().catch(() => [])
        : Promise.resolve([]),
      this.prisma.ingredient.count({
        where: {
          type: ingredient.type,
          name: { equals: ingredient.name.trim(), mode: 'insensitive' },
        },
      }),
      typeof (this.prisma as any).ingredientProposal?.findMany === 'function'
        ? (this.prisma as any).ingredientProposal.findMany({
            where: {
              targetIngredientId: ingredientId,
              status: { in: ['DRAFT', 'PENDING_REVIEW', 'REJECTED'] },
            },
            select: {
              id: true,
              action: true,
              title: true,
              status: true,
              source: true,
              batchKey: true,
              createdAt: true,
              updatedAt: true,
            },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
    ]);

    const [suggestedAllergens, healthAudit] = await Promise.all([
      this.allergenVocabularyService
        ? this.allergenVocabularyService
            .suggestAllergensForName(ingredient.name, enabledAllergens)
            .catch(() => [])
        : Promise.resolve([]),
      this.healthAuditService.auditSingle(ingredientId, {
        ingredient,
        globalConfig,
        enabledAllergens,
        sameNameCount: sameNameCount || 1,
      }),
    ]);

    const price = Number(ingredient.currentPricePerPurchaseUnit ?? 0);
    const primaryMapping = ingredient.nutritionFoodMappings.find(
      (m) => m.isPrimary,
    );
    let primarySyncStatus: 'SYNCED' | 'DRIFTED' | 'MISSING' | 'NOT_APPLICABLE' =
      'NOT_APPLICABLE';
    if (ingredient.type !== 'PACKAGING') {
      if (!primaryMapping) {
        primarySyncStatus = 'MISSING';
      } else {
        const same = areNutritionProfilesSemanticallyEqual(
          ingredient.nutritionProfile as any,
          primaryMapping.nutritionFood?.nutritionData as any,
        );
        primarySyncStatus = same ? 'SYNCED' : 'DRIFTED';
      }
    }

    const nutritionProfiles = ingredient.nutritionFoodMappings.map((m) => ({
      mappingId: m.id,
      nutritionFoodId: m.nutritionFoodId,
      isPrimary: m.isPrimary,
      yieldRate: m.yieldRate,
      notes: m.notes,
      sharedMappingCount: m.nutritionFood?._count?.mappings ?? 1,
      nutritionFood: m.nutritionFood,
    }));

    let catalogIssues: ReturnType<typeof evaluateSupplementIssues> = [];
    if (ingredient.type === 'SUPPLEMENT') {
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
            memberCount: group.ingredients.length,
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
      catalogIssues = evaluateSupplementIssues({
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
    }

    const packagingReferences =
      ingredient.type === 'PACKAGING'
        ? findPackagingReferences(
            ingredient.id,
            globalConfig,
            ingredient.supplementPackagingRules,
          )
        : [];

    return {
      ingredient: {
        id: ingredient.id,
        name: ingredient.name,
        type: ingredient.type,
        procurementStrategy: ingredient.procurementStrategy,
        diyEnabled: ingredient.diyEnabled,
        procurementEnabled: ingredient.procurementEnabled,
        supplementRetailEnabled: ingredient.supplementRetailEnabled,
        inventoryTracked: ingredient.inventoryTracked,
        consumptionFactor: Number(ingredient.consumptionFactor ?? 1),
        calibrationCount: Number(ingredient.calibrationCount ?? 0),
        netOrderingEnabled: ingredient.netOrderingEnabled,
        lastCalibratedAt: ingredient.lastCalibratedAt?.toISOString() ?? null,
        brand: ingredient.brand,
        productModel: ingredient.productModel,
        purchaseChannel: ingredient.purchaseChannel,
        notes: ingredient.notes,
        baseUnit: ingredient.baseUnit,
        unitDisplayLabel: ingredient.unitDisplayLabel,
        purchaseUnit: ingredient.purchaseUnit,
        purchaseToBaseRatio: ingredient.purchaseToBaseRatio,
        currentPricePerPurchaseUnit: price,
        unitCost: perBaseUnitCost(price, ingredient.purchaseToBaseRatio) ?? 0,
        weightG: ingredient.weightG,
        maxCapacityG: ingredient.maxCapacityG,
        safetyStock: ingredient.safetyStock,
        reorderPoint: ingredient.reorderPoint,
        targetStock: ingredient.targetStock,
        physicalForm: ingredient.physicalForm,
        isOilBased: ingredient.isOilBased,
        shelfLifeMonths: ingredient.shelfLifeMonths,
        storageCondition: ingredient.storageCondition,
        openedShelfLifeDays: ingredient.openedShelfLifeDays,
        equivalenceGroupId: ingredient.equivalenceGroupId,
        equivalencePriority: ingredient.equivalencePriority,
        properties: ingredient.properties,
        nutritionProfile: ingredient.nutritionProfile,
        createdAt: ingredient.createdAt.toISOString(),
        updatedAt: ingredient.updatedAt.toISOString(),
      },
      tags: ingredient.tags.map((item) => item.tag),
      allergens: ingredient.allergenTags.map((item) => ({
        id: item.id,
        allergenTagId: item.allergenTagId,
        code: item.allergenTag.code,
        name: item.allergenTag.name,
        category: item.allergenTag.category,
        source: item.source,
      })),
      suggestedAllergens,
      nutritionProfiles: {
        primarySyncStatus,
        items: nutritionProfiles,
      },
      associations: {
        procurementSkus: ingredient.procurementSkus,
        recommendedProducts: ingredient.recommendedProducts,
        ...(ingredient.type === 'SUPPLEMENT'
          ? {
              latestEvidence,
              equivalenceGroup: ingredient.equivalenceGroup
                ? {
                    id: ingredient.equivalenceGroup.id,
                    code: ingredient.equivalenceGroup.code,
                    name: ingredient.equivalenceGroup.name,
                    status: ingredient.equivalenceGroup.status,
                    isActive: ingredient.equivalenceGroup.isActive,
                    nutrientKey: ingredient.equivalenceGroup.nutrientKey,
                    nutrientLabel: ingredient.equivalenceGroup.nutrientLabel,
                    nutrientUnit: ingredient.equivalenceGroup.nutrientUnit,
                    members: ingredient.equivalenceGroup.ingredients,
                  }
                : null,
              catalogIssues,
            }
          : {}),
        ...(ingredient.type === 'PACKAGING'
          ? {
              packagingReferences,
            }
          : {}),
      },
      inventorySummary: {
        currentOnHandG: Number(ledgerAgg?._sum?.deltaG ?? 0),
        ledgerEntryCount: ledgerCount,
      },
      creationAudit,
      recipeUsages: {
        publishedTotalCount: publishedTotalCount || recipeItems.length,
        draftTotalCount: draftTotalCount || designRecipeItems.length,
        publishedRecipes: recipeItems.map((item) => ({
          recipeItemId: item.id,
          recipeId: item.recipe.recipeId,
          name: item.recipe.name,
          status: item.recipe.status,
          ratioPercent: item.ratioPercent,
        })),
        designRecipes: designRecipeItems.map((item) => ({
          designRecipeItemId: item.id,
          designRecipeId: item.designRecipe.id,
          name: item.designRecipe.name,
          status: item.designRecipe.status,
          weightG: item.weightG,
        })),
      },
      pendingProposals,
      healthAudit,
    };
  }
}
