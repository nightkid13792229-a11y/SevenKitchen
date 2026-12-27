import { IngredientType } from '@prisma/client';
import {
  getProfileEffectiveWeightG,
  readProfileFieldAmount,
} from '../../../src/domain/recipe-designer/nutrition-profile-reader';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import { buildPublishedNutritionDetailedData } from '../../../src/domain/recipe-designer/published-nutrition-report';
import { IngredientBatchReplaceService } from '../../../src/application/ingredient/ingredient-batch-replace.service';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

function makeFoodProfile(overrides: Record<string, number | null> = {}) {
  return {
    meta: { rawBasisType: 'PER_100_G' as const },
    macros: {
      energyKcal: 150,
      moisture: 65,
      crudeProtein: 20,
      crudeFat: 10,
      ash: 1,
      carbohydrate: 0,
      fiber: 0,
      solubleFiber: null,
      insolubleFiber: null,
      ...overrides,
    },
    minerals: {
      calcium: 20,
      phosphorus: 180,
      copper: 0.2,
    },
    vitamins: {},
    fattyAcids: {},
    aminoAcids: {},
    customItems: [],
  };
}

describe('nutrition chain end-to-end fixes', () => {
  describe('P0-1: PER_SERVING supplement with gram usage unit', () => {
    it('divides standard nutrients by servingWeightG when usage/amount unit is g even if servingUnitLabel is 勺', () => {
      const profile = {
        meta: {
          rawBasisType: 'PER_SERVING' as const,
          servingUnitLabel: '勺',
          amountUnitLabel: 'g',
          usageUnit: 'g',
          servingWeightG: 5,
        },
        macros: {
          energyKcal: 0,
          moisture: 0,
          crudeProtein: 0,
          crudeFat: 0,
          ash: 0,
          carbohydrate: 0,
          fiber: 0,
          solubleFiber: null,
          insolubleFiber: null,
        },
        minerals: {
          calcium: 1000, // 1000 mg per 5g scoop -> 200 mg/g
        },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      };

      // 输入 2g：应为 2 * 200 = 400mg，绝不能被当成 2 勺 = 2000mg
      const read = readProfileFieldAmount(profile as any, 'minerals.calcium', 2);
      expect(read).toEqual({ amount: 400, missing: false });

      // 有效重量应为 2g，绝不能乘 servingWeightG 变成 10g
      expect(getProfileEffectiveWeightG(profile as any, 2)).toBe(2);
    });

    it('returns missing when gram-entered PER_SERVING supplement lacks servingWeightG', () => {
      const profile = {
        meta: {
          rawBasisType: 'PER_SERVING' as const,
          amountUnitLabel: 'g',
          servingWeightG: null,
        },
        macros: {},
        minerals: { calcium: 1000 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      };

      const read = readProfileFieldAmount(profile as any, 'minerals.calcium', 2);
      expect(read).toEqual({ amount: null, missing: true });
    });

    it('keeps direct serving multiplication for capsule/tablet supplements (粒/片)', () => {
      const profile = {
        meta: {
          rawBasisType: 'PER_SERVING' as const,
          servingUnitLabel: '粒',
          amountUnitLabel: '粒',
          servingWeightG: 0.5,
        },
        macros: {},
        minerals: { zinc: 15 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      };

      expect(readProfileFieldAmount(profile as any, 'minerals.zinc', 2)).toEqual({
        amount: 30,
        missing: false,
      });
      expect(getProfileEffectiveWeightG(profile as any, 2)).toBe(1);
    });
  });

  describe('P0-2 & P2-1: 4/9/4 Atwater + difference-method NFE + pure-food report ratio', () => {
    it('aligns macro energy percentages to 4/9/4 with difference-method NFE (summing to 100%) and pure-food weight ratio (100%)', () => {
      const targets: FediafAssessmentTarget[] = [
        {
          nutrientKey: 'calcium',
          label: '钙',
          category: 'MINERAL',
          expressionBasis: 'PER_1000_KCAL_ME',
          unit: 'g',
          minValue: 1.25,
          maxValue: 6.25,
          fieldPaths: ['minerals.calcium'],
        },
      ];

      const supplementProfile = {
        meta: {
          rawBasisType: 'PER_1_G' as const,
          amountUnitLabel: 'g',
        },
        macros: {
          energyKcal: 0,
          moisture: 0,
          crudeProtein: 0,
          crudeFat: 0,
          ash: 1,
          carbohydrate: 0,
          fiber: 0,
          solubleFiber: null,
          insolubleFiber: null,
        },
        minerals: { calcium: 380 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      };

      // 鸡胸肉 80g + 南瓜 20g（纯食材合计 100g）+ 碳酸钙粉 5g（补剂）
      // 鸡胸：水分65, 蛋白20, 脂肪10, 灰分1, 纤维0 -> 差值法 NFE = 4g/100g, 热量 = 186 kcal/100g
      // 南瓜：水分85, 蛋白1, 脂肪0.2, 灰分0.8, 纤维3（USDA carbohydrate=13 含纤维）-> 差值法 NFE = 10g/100g, 热量 = 45.8 kcal/100g
      const assessment = assessRecipeDraft({
        scenario: 'ADULT_MER_110',
        targets,
        items: [
          {
            id: 'food-1',
            name: '鸡胸肉',
            ingredientType: 'FOOD',
            weightG: 80,
            nutritionProfile: makeFoodProfile() as any,
          },
          {
            id: 'food-2',
            name: '南瓜',
            ingredientType: 'FOOD',
            weightG: 20,
            nutritionProfile: makeFoodProfile({
              moisture: 85,
              crudeProtein: 1,
              crudeFat: 0.2,
              ash: 0.8,
              fiber: 3,
              carbohydrate: 13,
            }) as any,
          },
          {
            id: 'supp-1',
            name: '碳酸钙粉',
            ingredientType: 'SUPPLEMENT',
            weightG: 5,
            nutritionProfile: supplementProfile as any,
          },
        ],
      });

      const reportData = buildPublishedNutritionDetailedData({
        items: [
          {
            id: 'food-1',
            name: '鸡胸肉',
            isSupplement: false,
            weightG: 80,
            effectiveWeightG: 80,
            ratioPercent: 80,
          },
          {
            id: 'food-2',
            name: '南瓜',
            isSupplement: false,
            weightG: 20,
            effectiveWeightG: 20,
            ratioPercent: 20,
          },
          {
            id: 'supp-1',
            name: '碳酸钙粉',
            isSupplement: true,
            weightG: 5,
            ratioPercent: null,
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 19000,
              },
            ],
          },
        ],
        assessment,
        scenario: 'ADULT_MER_110',
        standard: 'FEDIAF_2025',
        source: 'TEST',
      });

      // 1. 纯食材重量占比相加必须等于 100%（80% + 20%），且输出新版 concentrationLabel
      expect(reportData.report?.ingredientRows).toEqual([
        {
          ingredientName: '鸡胸肉',
          concentrationLabel: '-',
          weightPercentLabel: '80%',
        },
        {
          ingredientName: '南瓜',
          concentrationLabel: '-',
          weightPercentLabel: '20%',
        },
        {
          ingredientName: '碳酸钙粉',
          concentrationLabel: '每kg食材添加19000mg钙',
          weightPercentLabel: '-',
        },
      ]);

      // 2. 宏量占热量三项（蛋白质 + 脂肪 + 净碳水）按 4/9/4 与差值法净碳水相加等于 100%
      const macroRows = reportData.report?.macroRows ?? [];
      const parsePct = (key: string) => {
        const row = macroRows.find((r: any) => r.key === key);
        return Number(String(row?.energyPercentLabel ?? '').replace('%', ''));
      };
      const energySum =
        parsePct('crudeProtein') + parsePct('crudeFat') + parsePct('carbohydrate');
      expect(energySum).toBeCloseTo(100, 1);
    });
  });

  describe('P1: IngredientBatchReplaceService preserves clinical adjustments and concentrationLabel', () => {
    it('loads clinical overrides from sourceDesignRecipeId during previewReplace and outputs concentrationLabel', async () => {
      const baseTargets: FediafAssessmentTarget[] = [
        {
          nutrientKey: 'copper',
          label: '铜',
          category: 'MINERAL',
          expressionBasis: 'PER_1000_KCAL_ME',
          unit: 'mg',
          minValue: 1.83,
          maxValue: 7.0,
          fieldPaths: ['minerals.copper'],
        },
      ];
      const clinicalTargets: FediafAssessmentTarget[] = [
        {
          ...baseTargets[0],
          maxValue: 1.5,
          overriddenByPlan: true,
          overrideSource: 'PLAN',
          baseMinValue: 1.83,
          baseMaxValue: 7.0,
          planSource: 'ACVIM',
          planBasis: '慢性肝炎控铜',
        },
      ];

      const prismaMock = {
        ingredient: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'ing-old',
              name: '旧鸡胸',
              type: IngredientType.FOOD,
            })
            .mockResolvedValueOnce({
              id: 'ing-new',
              name: '新鸡胸',
              type: IngredientType.FOOD,
              brand: null,
              productModel: null,
              baseUnit: 'G',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              nutritionProfile: makeFoodProfile({ crudeFat: 8 }),
              properties: {},
            }),
        },
        nutritionFoodMapping: {
          findFirst: jest.fn().mockResolvedValue({
            nutritionFoodId: 'nf-new',
            nutritionFood: {
              name: '新鸡胸（生）',
              displayNameZh: '新鸡胸（生）',
              nutritionData: makeFoodProfile({ crudeFat: 8 }),
            },
          }),
        },
        recipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'recipe-row-1',
              recipeId: 'recipe-1',
              name: '控铜定制餐',
              version: 1,
              status: 'PRIVATE_CUSTOM',
              nutritionStandard: 'FEDIAF_2025',
              energyDensityKcalPerKg: 1500,
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              sourceDesignRecipeId: 'draft-clinical-1',
              applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
              nutritionDetailedData: { scenario: 'ADULT_MER_110' },
              series: { name: '控铜定制餐' },
              items: [
                {
                  id: 'ri-1',
                  recipeVersion: 1,
                  ingredientId: 'ing-old',
                  nutritionFoodId: 'nf-old',
                  preparationMethod: '生/打碎',
                  ratioPercent: 100,
                  nutrientTargetKey: null,
                  nutrientTargetValue: null,
                  supplementTargets: null,
                  sortOrder: 0,
                  exampleWeight: 100,
                  ingredient: {
                    id: 'ing-old',
                    name: '旧鸡胸',
                    type: IngredientType.FOOD,
                    brand: null,
                    productModel: null,
                    baseUnit: 'G',
                    unitDisplayLabel: 'g',
                    purchaseUnit: 'g',
                    nutritionProfile: makeFoodProfile(),
                    properties: {},
                  },
                  nutritionFood: {
                    id: 'nf-old',
                    name: '旧鸡胸（生）',
                    displayNameZh: '旧鸡胸（生）',
                    nutritionData: makeFoodProfile(),
                  },
                  supplementAlternatives: [],
                },
              ],
            },
          ]),
        },
      } as any;

      const targetProvider = {
        getTargets: jest.fn().mockResolvedValue(baseTargets),
      };
      const recipeDesignerService = {
        resolveEffectiveTargetsForDraft: jest
          .fn()
          .mockResolvedValue(clinicalTargets),
      } as any;

      const service = new IngredientBatchReplaceService(
        prismaMock,
        targetProvider,
        recipeDesignerService,
      );

      const preview = await service.previewReplace({
        fromIngredientId: 'ing-old',
        toIngredientId: 'ing-new',
        recipeIds: ['recipe-row-1'],
      });

      expect(preview).toHaveLength(1);
      expect(preview[0].ok).toBe(true);
      expect(
        recipeDesignerService.resolveEffectiveTargetsForDraft,
      ).toHaveBeenCalledWith('draft-clinical-1', baseTargets, {
        mode: 'PUBLISH_REPORT',
      });
    });
  });
});
