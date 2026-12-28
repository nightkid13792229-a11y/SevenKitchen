import { BadRequestException, ConflictException } from '@nestjs/common';
import { BaseUnit, IngredientType, RecipeSeriesStatus, RecipeSeriesBusinessStatus, RecipeDesignMode } from '@prisma/client';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { buildCompactAssessmentBaselineSummary } from '../../../src/application/recipe-designer/clinical-plan/plan-target-overrides';
import { buildDraftLaunchReadiness } from '../../../src/domain/recipe-designer/launch-readiness';

const ADMIN_ACCESS = { userId: 'admin-1', role: 'ADMIN' } as const;

describe('RecipeDesigner Pass 1 QA Fixes', () => {
  const createService = () => {
    const prisma: any = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
      },
      ingredient: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      inventoryLedgerEntry: {
        groupBy: jest.fn().mockResolvedValue([]),
      },
      inventoryAdjustment: {
        groupBy: jest.fn().mockResolvedValue([{ ingredientId: 'ing-1', _sum: { deltaG: -999 } }]),
      },
      recipeSeries: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      recipeSeriesTaxonomy: {
        count: jest.fn().mockResolvedValue(0),
        deleteMany: jest.fn(),
      },
      designRecipe: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      designRecipeItem: {
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
    };
    const targetProvider = {
      getTargets: jest.fn().mockResolvedValue([
        {
          nutrientKey: 'calciumPhosphorusRatio',
          label: '钙磷比',
          category: 'RATIO',
          expressionBasis: 'RATIO',
          unit: 'ratio',
          minValue: 1.0,
          maxValue: 1.6,
          maxType: 'NUTRITIONAL_MAX',
          fieldPaths: [],
        },
        {
          nutrientKey: 'zinc',
          label: '锌',
          category: 'MINERAL',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'mg',
          minValue: 7.2,
          maxValue: 22.7,
          maxType: 'LEGAL_MAX',
          fieldPaths: ['minerals.zincMg'],
        },
      ]),
    };
    const service = new RecipeDesignerService(
      prisma,
      {} as any,
      targetProvider as any,
    );
    return { service, prisma };
  };

  it('C2 + I8: queries inventoryLedgerEntry (not inventoryAdjustment), resolves baseUnit stockUnit, and pushes procurementEnabled filter to DB', async () => {
    const { service, prisma } = createService();
    prisma.ingredient.count.mockResolvedValue(2);
    prisma.ingredient.findMany
      .mockResolvedValueOnce([]) // food categories
      .mockResolvedValueOnce([]) // supplement categories
      .mockResolvedValueOnce([
        {
          id: 'ing-powder',
          name: '碳酸钙粉',
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: true,
          inventoryTracked: true,
          currentPricePerPurchaseUnit: 35,
          baseUnit: BaseUnit.G,
          unitDisplayLabel: 'g',
          purchaseUnit: '袋',
          brand: null,
          productModel: null,
          equivalenceGroup: { id: 'eg-1', name: '钙源组' },
          nutritionFoodMappings: [
            {
              id: 'm1',
              nutritionFoodId: 'nf-1',
              yieldRate: 1,
              isPrimary: true,
              notes: null,
              nutritionFood: {
                id: 'nf-1',
                name: '碳酸钙粉',
                nameEn: null,
                displayNameZh: '碳酸钙粉',
                category: 'MINERAL',
                dataSource: 'LABEL',
                status: 'VERIFIED',
                preparationState: null,
                preparationStateLabel: null,
                nutritionData: null,
              },
            },
          ],
        },
        {
          id: 'ing-caps',
          name: '维生素E胶囊',
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: true,
          inventoryTracked: true,
          currentPricePerPurchaseUnit: 68,
          baseUnit: BaseUnit.PCS,
          unitDisplayLabel: '粒',
          purchaseUnit: '瓶',
          brand: null,
          productModel: null,
          equivalenceGroup: null,
          nutritionFoodMappings: [
            {
              id: 'm2',
              nutritionFoodId: 'nf-2',
              yieldRate: 1,
              isPrimary: true,
              notes: null,
              nutritionFood: {
                id: 'nf-2',
                name: '维生素E',
                nameEn: null,
                displayNameZh: '维生素E',
                category: 'VITAMIN',
                dataSource: 'LABEL',
                status: 'VERIFIED',
                preparationState: null,
                preparationStateLabel: null,
                nutritionData: null,
              },
            },
          ],
        },
      ]);
    prisma.inventoryLedgerEntry.groupBy.mockResolvedValue([
      { ingredientId: 'ing-powder', _sum: { deltaG: 500 } },
      { ingredientId: 'ing-caps', _sum: { deltaG: 60 } },
    ]);

    const res = await service.listIngredientOptions({
      type: 'SUPPLEMENT',
      procurementEnabled: true,
    });

    expect(prisma.inventoryLedgerEntry.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.inventoryAdjustment.groupBy).not.toHaveBeenCalled();
    expect(prisma.ingredient.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ procurementEnabled: true }),
      }),
    );
    expect(res.data[0]).toMatchObject({
      id: 'ing-powder',
      currentStock: 500,
      stockUnit: 'g',
      purchaseUnit: 'g',
      equivalenceGroupName: '钙源组',
      hasCost: true,
    });
    expect(res.data[1]).toMatchObject({
      id: 'ing-caps',
      currentStock: 60,
      stockUnit: '粒',
    });
  });

  it('I4: discardEmptySeries refuses to discard when taxonomy links exist', async () => {
    const { service, prisma } = createService();
    prisma.recipeSeries.findUnique.mockResolvedValue({
      id: 'series-tax-1',
      name: '新食谱草稿',
      createdBy: 'admin-1',
      status: RecipeSeriesStatus.ACTIVE,
      businessStatus: RecipeSeriesBusinessStatus.DRAFT,
      designMode: RecipeDesignMode.CATALOG,
      deletedAt: null,
      customerDogId: null,
      releaseDraft: null,
      coverImageUrl: null,
      coverTitle: null,
      sellingPoint: null,
      targetHealthTags: [],
      designs: [],
      recipes: [],
    });
    prisma.recipeSeriesTaxonomy.count.mockResolvedValue(2);

    const res = await service.discardEmptySeries(
      'series-tax-1',
      { expectedInitialName: '新食谱草稿' },
      ADMIN_ACCESS,
    );

    expect(res).toEqual({ discarded: false, reason: 'HAS_TAXONOMY' });
    expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
  });

  it('I6: renameSeries and launch-readiness reject pipe separators | and ｜', async () => {
    const { service } = createService();
    await expect(
      service.renameSeries('series-1', { name: '低脂｜鸡胸南瓜' }, ADMIN_ACCESS),
    ).rejects.toThrow(BadRequestException);

    const readiness = buildDraftLaunchReadiness({
      draftId: 'd-1',
      seriesId: 's-1',
      designMode: 'ORDER',
      name: '定制|鸡胸南瓜',
      assessment: {
        overallStatus: 'COMPLIANT',
        totalWeightG: 1000,
        energyDensityKcalPerKg: 1200,
        dryMatterEnergyDensityKcalPerKg: 4200,
        entries: [],
      } as any,
      items: [
        {
          id: 'i-1',
          ingredientId: 'ing-1',
          name: '鸡胸肉',
          included: true,
          isSupplement: false,
          requiresPreparation: false,
          hasPreparation: true,
          hasExplicitSupplementTargets: false,
        },
      ],
      productionSteps: [{ sortOrder: 1, instruction: '蒸熟切碎' }],
      presentation: {
        coverImageUrl: 'https://example.com/a.jpg',
        designRationale: '均衡营养',
      },
      order: { orderQuantity: 1, customerDogId: 'dog-1' },
      report: { available: true, generated: true, stale: false },
    });
    expect(readiness.blockers.some((b) => b.code === 'NAME_PIPE_FORBIDDEN')).toBe(true);
  });

  it('I1 + M4: clearDraftClinicalPlan enforces expectedContentRevision and baseline summary includes nutritionalMax & evaluableOptions', async () => {
    const { service } = createService();
    jest.spyOn(service, 'getDraft').mockResolvedValue({
      id: 'draft-1',
      status: 'DRAFT',
      contentRevision: 5,
      fediafDogScenario: 'LATE_GROWTH',
    } as any);

    await expect(
      service.clearDraftClinicalPlan('draft-1', ADMIN_ACCESS, 3),
    ).rejects.toThrow(ConflictException);

    const summary = buildCompactAssessmentBaselineSummary(
      [
        {
          nutrientKey: 'calciumPhosphorusRatio',
          label: '钙磷比',
          category: 'RATIO',
          expressionBasis: 'RATIO',
          unit: 'ratio',
          minValue: 1,
          maxValue: 1.6,
          maxType: 'NUTRITIONAL_MAX',
          fieldPaths: [],
        } as any,
        {
          nutrientKey: 'zinc',
          label: '锌',
          category: 'MINERAL',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'mg',
          minValue: 7.2,
          maxValue: 22.7,
          maxType: 'LEGAL_MAX',
          fieldPaths: ['minerals.zincMg'],
        } as any,
      ],
      'LATE_GROWTH',
    );
    expect(summary.dryMatterMin.calciumPhosphorusRatio).toBe('1 : 1');
    expect(summary.nutritionalMaxPerKgDm.calciumPhosphorusRatio).toBe('1.6 : 1');
    expect(summary.legalMaxPerKgDm.zinc).toBe('227 mg/kg DM');
    expect(summary.evaluableOptions.map((o) => o.key)).toEqual([
      'calciumPhosphorusRatio',
      'zinc',
    ]);
  });
});
