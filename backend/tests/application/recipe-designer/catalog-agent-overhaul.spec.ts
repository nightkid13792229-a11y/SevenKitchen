import {
  CATALOG_STAGE_DESIGN_ORDER,
  describeStageTemplateHint,
  getRecommendedTemplateStage,
  getTemplateStagePriorityList,
} from '../../../src/domain/recipe-designer/series-stage-template';
import {
  phaseSystemLine,
  toolsForPhase,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import { RecipesController } from '../../../src/interfaces/controllers/recipes.controller';

describe('通用食谱（CATALOG）五阶段样板映射与 AI 两阶段重构', () => {
  describe('五阶段样板映射（减少原料改动）', () => {
    it('按老板确认的样板顺序：普通成年犬 -> 低能量成年犬/老年犬；14周以上幼犬 -> 小于14周幼犬/繁殖期', () => {
      expect(CATALOG_STAGE_DESIGN_ORDER).toEqual([
        'HIGH_ACTIVITY_ADULT',
        'LOW_ACTIVITY_ADULT_OR_SENIOR',
        'PUPPY_14_WEEKS_PLUS',
        'PUPPY_UNDER_14_WEEKS',
        'REPRODUCTION',
      ]);

      expect(getRecommendedTemplateStage('HIGH_ACTIVITY_ADULT')).toBeNull();
      expect(getRecommendedTemplateStage('PUPPY_14_WEEKS_PLUS')).toBeNull();
      expect(getRecommendedTemplateStage('LOW_ACTIVITY_ADULT_OR_SENIOR')).toBe(
        'HIGH_ACTIVITY_ADULT',
      );
      expect(getRecommendedTemplateStage('PUPPY_UNDER_14_WEEKS')).toBe(
        'PUPPY_14_WEEKS_PLUS',
      );
      expect(getRecommendedTemplateStage('REPRODUCTION')).toBe(
        'PUPPY_14_WEEKS_PLUS',
      );

      expect(getTemplateStagePriorityList('LOW_ACTIVITY_ADULT_OR_SENIOR')[0]).toBe(
        'HIGH_ACTIVITY_ADULT',
      );
      expect(getTemplateStagePriorityList('PUPPY_UNDER_14_WEEKS')[0]).toBe(
        'PUPPY_14_WEEKS_PLUS',
      );
      expect(getTemplateStagePriorityList('REPRODUCTION')[0]).toBe(
        'PUPPY_14_WEEKS_PLUS',
      );
      expect(describeStageTemplateHint('LOW_ACTIVITY_ADULT_OR_SENIOR')).toContain(
        '普通成年犬',
      );
      expect(describeStageTemplateHint('REPRODUCTION')).toContain(
        '14 周以上幼犬',
      );
    });
  });

  describe('CATALOG 工具隔离与两阶段白名单', () => {
    it('CATALOG 严格隐藏订单专属工具，并在 PLAN/FOOD/SUPPLEMENT 暴露 read_series_stages 与 read_taxonomy', () => {
      for (const [phase, stage] of [
        ['PLAN', undefined],
        ['DESIGN', 'FOOD'],
        ['DESIGN', 'SUPPLEMENT'],
      ] as const) {
        const names = toolsForPhase(phase, 'CATALOG', stage).map(
          (t) => t.function.name,
        );
        expect(names).not.toContain('read_order_recipes');
        expect(names).not.toContain('read_dog_recipe_history');
        expect(names).toContain('read_series_stages');
      }
      expect(phaseSystemLine('DESIGN', 'CATALOG', 'FOOD')).toContain(
        'read_series_stages',
      );
    });

    it('executeTool(read_series_stages) 透传系列五阶段与推荐样板信息', async () => {
      const stagesPayload = {
        seriesId: 'series-1',
        seriesName: '低脂鲜鸭肉系列',
        currentStageLabel: '低能量成年犬 / 老年犬',
        recommendedTemplateLabel: '普通成年犬',
        stages: [
          {
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            lifeStageLabel: '普通成年犬',
            statusLabel: '草稿',
            itemCount: 8,
            isCurrent: false,
            isRecommendedTemplate: true,
          },
        ],
      };
      const result = await executeTool(
        'read_series_stages',
        {},
        {
          port: {
            readSeriesStages: jest.fn().mockResolvedValue(stagesPayload),
          } as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );

      expect(result.ok).toBe(true);
      expect(result.data).toEqual(stagesPayload);
      expect(result.summary).toContain('推荐样板：普通成年犬');
      expect(result.summary).toContain('普通成年犬（草稿，8 项原料）');
    });
  });

  describe('同系列优先沿用推荐样板阶段的已确认营养方案（inheritSeriesPlan）', () => {
    it('低能量成年犬/老年犬草稿优先从普通成年犬阶段继承已确认营养方案并直达 FOOD 阶段', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      const sourcePlan = {
        summary: '低脂易消化维持方案',
        constraints: [
          {
            nutrientKey: 'crudeFat',
            label: '粗脂肪',
            min: null,
            max: 25,
            unit: 'g',
            basis: 'PER_1000_KCAL_ME',
            source: 'FEDIAF 2025',
            basisNote: '控脂维持',
          },
        ],
        nonNutrient: [],
      };

      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-senior',
          designMode: 'CATALOG',
          seriesId: 'series-1',
          series: {
            id: 'series-1',
            designMode: 'CATALOG',
            name: '鲜鸭肉低脂配方',
          },
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          name: '鲜鸭肉低脂配方',
        }),
      };
      service.prisma = {
        designRecipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'draft-puppy',
              name: '幼犬阶段',
              seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
              fediafDogScenario: 'LATE_GROWTH',
              updatedAt: new Date('2026-12-07T10:00:00Z'),
            },
            {
              id: 'draft-adult',
              name: '普通成年犬阶段',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              updatedAt: new Date('2026-12-07T08:00:00Z'),
            },
          ]),
        },
        recipeDesignAgentSession: {
          findMany: jest.fn().mockResolvedValue([
            {
              designRecipeId: 'draft-puppy',
              plan: { summary: '幼犬方案', constraints: [], nonNutrient: [] },
              planConfirmedAt: new Date('2026-12-07T09:00:00Z'),
            },
            {
              designRecipeId: 'draft-adult',
              plan: sourcePlan,
              planConfirmedAt: new Date('2026-12-07T08:00:00Z'),
            },
          ]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({
            id: 'sess-senior',
            designRecipeId: 'draft-senior',
            phase: 'PLAN',
            designStage: 'FOOD',
          }),
          update: jest.fn().mockResolvedValue({
            id: 'sess-senior',
            phase: 'DESIGN',
            designStage: 'FOOD',
          }),
        },
        recipeDesignAgentMessage: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'msg-1' }),
        },
      };
      service.active = new Set<string>();
      service.start = jest.fn().mockResolvedValue({ sessionId: 'sess-senior' });

      const result = await service.inheritSeriesPlan(
        'draft-senior',
        undefined,
        {
          userId: 'admin-1',
          role: 'ADMIN',
        },
        true,
      );

      expect(result.planSourceDraftId).toBe('draft-adult');
      expect(result.phase).toBe('DESIGN');
      expect(result.designStage).toBe('FOOD');
      expect(service.prisma.recipeDesignAgentSession.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phase: 'DESIGN',
            designStage: 'FOOD',
            planSourceDraftId: 'draft-adult',
            plan: expect.objectContaining({
              inheritedFrom: expect.objectContaining({
                draftId: 'draft-adult',
              }),
            }),
          }),
        }),
      );
    });
  });

  describe('C 端营养报告合规清洗（RecipesController · 封堵漏口 A）', () => {
    it('公开通用食谱与私密定制食谱 C 端一律剔除 planSource / planBasis（仅公开通用标 CATALOG_COMPLIANT）', () => {
      const controller = Object.create(RecipesController.prototype) as any;
      const dbData = {
        source: 'SETAR_RECIPE_DESIGNER',
        schemaVersion: 1,
        standard: 'FEDIAF_2025',
        scenario: 'ADULT_HIGH_ACTIVITY',
        summary: {
          energy_density_kcal_per_kg: 1200,
          protein_dm_pct: 36,
          fat_dm_pct: 12,
          ash_dm_pct: 6,
          moisture_pct: 72,
          fiber_dm_pct: 4,
          carbs_dm_pct: 42,
          ca_p_ratio: 1.25,
        },
        report: {
          clinicalAdjustments: [
            {
              key: 'crudeFat',
              name: '粗脂肪',
              baseRangeLabel: '≥ 13.75 g/1000kcal',
              targetRangeLabel: '13.75–25 g/1000kcal',
              currentWithUnitLabel: '22 g/1000kcal',
              status: 'COMPLIANT',
              planSource: 'Small Animal Clinical Nutrition 第5版 胰腺炎章节',
              planBasis: '档案显示长期使用激素背景，预防高脂血症与急性胰腺炎复发',
            },
          ],
          nutrientSections: {
            minerals: {
              key: 'minerals',
              title: '微量元素',
              rows: [
                {
                  key: 'phosphorus',
                  name: '磷',
                  overriddenByPlan: true,
                  minLabel: '1',
                  maxLabel: '1.8',
                  baseMaxLabel: '4',
                  planSource: 'IRIS CKD Stage 2',
                  planBasis: '慢性肾病非处方级限磷',
                },
              ],
            },
          },
        },
      };

      const publicResult = controller.mapNutritionDetailedData(dbData, {
        isPublicCatalog: true,
      });
      expect(publicResult.report.adjustmentDisplayMode).toBe('CATALOG_COMPLIANT');
      expect(publicResult.report.clinicalAdjustments[0].planSource).toBeUndefined();
      expect(publicResult.report.clinicalAdjustments[0].planBasis).toBeUndefined();
      expect(publicResult.report.clinicalAdjustments[0].targetRangeLabel).toBe(
        '13.75–25 g/1000kcal',
      );
      expect(
        publicResult.report.nutrientSections.minerals.rows[0].planSource,
      ).toBeUndefined();
      expect(
        publicResult.report.nutrientSections.minerals.rows[0].planBasis,
      ).toBeUndefined();

      const customResult = controller.mapNutritionDetailedData(dbData, {
        isPublicCatalog: false,
      });
      expect(customResult.report.adjustmentDisplayMode).toBeUndefined();
      expect(customResult.report.clinicalAdjustments[0].planSource).toBeUndefined();
      expect(customResult.report.clinicalAdjustments[0].planBasis).toBeUndefined();
      expect(customResult.report.clinicalAdjustments[0].targetRangeLabel).toBe(
        '13.75–25 g/1000kcal',
      );
      expect(
        customResult.report.nutrientSections.minerals.rows[0].planSource,
      ).toBeUndefined();
      expect(
        customResult.report.nutrientSections.minerals.rows[0].planBasis,
      ).toBeUndefined();
    });

    it('buildRecipeDetail（GET /recipes/:id 链路）返回私密定制食谱时也不透出 planSource / planBasis', async () => {
      const controller = Object.create(RecipesController.prototype) as any;
      controller.loadPreparationMethodNameMap = jest
        .fn()
        .mockResolvedValue(new Map());
      controller.resolveSeriesCoverBadges = jest.fn().mockResolvedValue([]);
      controller.getSeriesLifeStageLabel = jest.fn().mockReturnValue(undefined);
      controller.mapPublicIngredient = jest.fn().mockReturnValue(undefined);

      const detail = await controller.buildRecipeDetail({
        id: 'CUSTOM-001',
        version: 1,
        name: '鸭肉南瓜定制餐',
        status: 'PRIVATE_CUSTOM',
        isCustomRecipe: true,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        nutritionStandard: 'FEDIAF_2025',
        items: [],
        nutritionDetailedData: {
          source: 'SETAR_RECIPE_DESIGNER',
          schemaVersion: 1,
          standard: 'FEDIAF_2025',
          scenario: 'ADULT_LOW_ACTIVITY',
          summary: {
            energy_density_kcal_per_kg: 1200,
            protein_dm_pct: 40,
            fat_dm_pct: 18,
          },
          report: {
            clinicalAdjustments: [
              {
                key: 'crudeFat',
                name: '粗脂肪',
                targetRangeLabel: '≤ 20% DM',
                planSource: 'SACN5 第68章',
                planBasis: '激素用药背景控脂，不做低脂处方级限制',
              },
            ],
            nutrientSections: {
              minerals: {
                key: 'minerals',
                title: '矿物质',
                rows: [
                  {
                    key: 'copper',
                    name: '铜',
                    planSource: 'SACN5',
                    planBasis: '不使用肝病处方级限铜',
                  },
                ],
              },
            },
          },
        },
      });

      const serialized = JSON.stringify(detail);
      expect(serialized).not.toContain('planSource');
      expect(serialized).not.toContain('planBasis');
      expect(serialized).not.toContain('激素');
      expect(serialized).not.toContain('处方');
      expect(
        detail.nutritionDetailedData.report.clinicalAdjustments[0].targetRangeLabel,
      ).toBe('≤ 20% DM');
    });
  });
});
