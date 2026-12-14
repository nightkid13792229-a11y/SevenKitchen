import { IngredientType } from '@prisma/client';
import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';

describe('RecipeDraftPort.readDraft', () => {
  it('摘要里能区分食材/补剂，并带出补剂目标', async () => {
    const designer = {
      getDraft: jest.fn().mockResolvedValue({
        id: 'draft-1',
        name: '测试食谱',
        contentRevision: 3,
        fediafDogScenario: 'ADULT_MAINTENANCE',
        series: { id: 'series-1', name: '测试系列', designMode: 'ORDER' },
        totalWeightG: 500,
        assessmentContentRevision: 3,
        isCompliant: true,
        items: [
          {
            id: 'item-food',
            ingredient: { name: '鸡胸肉', type: 'FOOD' },
            weightG: 400,
            preparationMethod: '生/去皮',
            nutritionFoodId: 'nf-food-raw',
            nutritionFood: {
              name: '鸡胸肉（生）',
              displayNameZh: '鸡胸肉（生）',
              preparationState: 'RAW',
            },
            supplementTargets: null,
          },
          {
            id: 'item-supplement',
            ingredient: { name: '锌片', type: 'SUPPLEMENT' },
            weightG: 1,
            supplementTargets: [
              {
                fieldPath: 'minerals.zinc',
                label: '锌',
                unit: 'mg',
                targetValuePerKg: 20,
              },
            ],
          },
        ],
      }),
    };
    const port = new RecipeDraftPort(designer as any, {} as any, 'draft-1');

    const summary = await port.readDraft();

    expect(summary.items[0]).toMatchObject({
      itemId: 'item-food',
      name: '鸡胸肉',
      type: 'FOOD',
      preparationMethod: '生/去皮',
      nutritionFoodId: 'nf-food-raw',
      nutritionProfileName: '鸡胸肉（生）',
      nutritionPreparationState: 'RAW',
      supplementTargets: [],
    });
    expect(summary.items[1]).toMatchObject({
      itemId: 'item-supplement',
      type: 'SUPPLEMENT',
      supplementTargets: [
        {
          fieldPath: 'minerals.zinc',
          label: '锌',
          unit: 'mg',
          targetValuePerKg: 20,
        },
      ],
    });
  });

  it('默认 readDraft 不触发面板评估；仅当 includePanelMetrics 为 true（含 read_draft 工具）时带出与界面同口径的 panelMetrics', async () => {
    const lambProfile = {
      meta: { rawBasisType: 'PER_100_G' as const },
      macros: {
        moisture: 72.55,
        crudeProtein: 20.88,
        crudeFat: 5.94,
        ash: 1.06,
        fiber: 0,
        carbohydrate: 0,
        energyKcal: 143, // 人用 USDA 标称热量，高于犬用 4-9-4 Atwater (136.98)
      },
    };
    const milletProfile = {
      meta: { rawBasisType: 'PER_100_G' as const },
      macros: {
        moisture: 71.41,
        crudeProtein: 3.51,
        crudeFat: 1.0,
        ash: 0.41,
        fiber: 1.3,
        carbohydrate: 23.67,
        energyKcal: 119,
      },
    };
    const calciumProfile = {
      meta: { rawBasisType: 'PER_1_G' as const },
      macros: {
        moisture: null,
        crudeProtein: null,
        crudeFat: null,
        ash: null,
        fiber: null,
        carbohydrate: null,
        energyKcal: null,
      },
    };
    const zincCapsuleProfile = {
      meta: {
        rawBasisType: 'PER_SERVING' as const,
        amountUnitLabel: '粒',
        servingUnitLabel: '粒',
      },
      macros: {},
    };

    const assessment = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [],
      items: [
        {
          id: 'i-lamb',
          name: '羊里脊',
          ingredientType: IngredientType.FOOD,
          weightG: 60,
          nutritionProfile: lambProfile as any,
        },
        {
          id: 'i-millet',
          name: '小米',
          ingredientType: IngredientType.FOOD,
          weightG: 40,
          nutritionProfile: milletProfile as any,
        },
        {
          id: 'i-ca',
          name: '碳酸钙粉',
          ingredientType: IngredientType.SUPPLEMENT,
          weightG: 0.7,
          nutritionProfile: calciumProfile as any,
        },
        {
          id: 'i-zn',
          name: '蛋氨酸锌',
          ingredientType: IngredientType.SUPPLEMENT,
          weightG: 0.1,
          nutritionProfile: zincCapsuleProfile as any,
        },
      ],
    });

    const computeDraftPanelAssessmentForAgent = jest
      .fn()
      .mockResolvedValue(assessment);

    const designer = {
      getDraft: jest.fn().mockResolvedValue({
        id: 'draft-2',
        name: '烟花定制',
        contentRevision: 0,
        fediafDogScenario: 'ADULT_MER_95',
        series: { id: 'series-2', name: '烟花定制', designMode: 'ORDER' },
        // 草稿 raw totalWeightG 把 0.1 粒当 0.1g 加进去了，但面板有效总重应为 100.7g
        totalWeightG: 100.8,
        assessmentContentRevision: null,
        isCompliant: false,
        items: [
          {
            id: 'i-lamb',
            ingredient: { name: '羊里脊', type: 'FOOD' },
            weightG: 60,
            nutritionFoodId: 'nf-lamb',
            nutritionFood: { displayNameZh: '羊里脊（生）', preparationState: 'RAW' },
          },
          {
            id: 'i-millet',
            ingredient: { name: '小米', type: 'FOOD' },
            weightG: 40,
            nutritionFoodId: 'nf-millet',
            nutritionFood: { displayNameZh: '熟小米', preparationState: 'COOKED' },
          },
          {
            id: 'i-ca',
            ingredient: { name: '碳酸钙粉', type: 'SUPPLEMENT' },
            weightG: 0.7,
            nutritionFoodId: 'nf-ca',
            nutritionFood: { displayNameZh: '碳酸钙粉', preparationState: 'CONCENTRATE' },
          },
          {
            id: 'i-zn',
            ingredient: { name: '蛋氨酸锌', type: 'SUPPLEMENT' },
            weightG: 0.1,
            nutritionFoodId: 'nf-zn',
            nutritionFood: {
              displayNameZh: '蛋氨酸锌',
              preparationState: 'CONCENTRATE',
              nutritionData: zincCapsuleProfile,
            },
          },
        ],
      }),
      computeDraftPanelAssessmentForAgent,
    };

    const port = new RecipeDraftPort(designer as any, {} as any, 'draft-2');

    // 1) 默认内部调用（如仅数原料个数）不触发面板评估
    const lightSummary = await port.readDraft();
    expect(lightSummary.panelMetrics).toBeUndefined();
    expect(computeDraftPanelAssessmentForAgent).not.toHaveBeenCalled();

    // 2) 通过 read_draft 工具调用：即使 lastAssessment 为 null，也回传精准面板热密与摘要
    const outcome = await executeTool(
      'read_draft',
      {},
      {
        port,
        catalog: {} as any,
        knowledge: {} as any,
        onAsk: jest.fn(),
      },
    );

    expect(outcome.ok).toBe(true);
    expect(computeDraftPanelAssessmentForAgent).toHaveBeenCalledTimes(1);
    const data = outcome.data as any;
    expect(data.lastAssessment).toBeNull();
    // 明确暴露 includeInAssessment 与补剂非克单位
    expect(data.items[0].includeInAssessment).toBe(true);
    expect(data.items[3].amountUnit).toBe('粒');
    // 有效总重 100.7g（排除无单份克重的 0.1 粒），总热量 127.196 kcal → 1263 kcal/kg
    expect(data.panelMetrics.totalWeightG).toBeCloseTo(100.7, 4);
    expect(data.panelMetrics.energyDensityKcalPerKg).toBeCloseTo(
      assessment.energyDensityKcalPerKg!,
      4,
    );
    expect(Math.round(data.panelMetrics.energyDensityKcalPerKg)).toBe(1263);
    // moisture.dryMatterPercent 必须保持 null，绝不被 toNumber(null) 污染成 0
    expect(data.panelMetrics.macros.moisture.dryMatterPercent).toBeNull();
    // 摘要统一使用有效总重，不再同时输出冲突的 raw 总重「共 101g」
    expect(outcome.summary).toContain('有效总重 100.7g');
    expect(outcome.summary).not.toContain('共 101g');
    expect(outcome.summary).toContain('当前面板实算：');
    expect(outcome.summary).toContain('每公斤配方 1263 kcal/kg');
  });

  it('缺失灰分/水分或缺失比值时，panelMetrics 与摘要绝不把 null 错算为 0', async () => {
    const missingAshProfile = {
      meta: { rawBasisType: 'PER_100_G' as const },
      macros: {
        moisture: null,
        crudeProtein: 20,
        crudeFat: 5,
        ash: null,
        fiber: 0,
        carbohydrate: 0,
        energyKcal: 130,
      },
    };
    const assessment = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [
        {
          nutrientKey: 'calciumPhosphorusRatio',
          label: '钙磷比',
          category: 'RATIO',
          expressionBasis: 'RATIO',
          calculation: 'RATIO',
          unit: ':1',
          minValue: null,
          maxValue: null,
          excludeFromAttention: true,
          fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        },
      ],
      items: [
        {
          id: 'i-1',
          name: '缺字段食材',
          ingredientType: IngredientType.FOOD,
          weightG: 100,
          nutritionProfile: missingAshProfile as any,
        },
      ],
    });

    const designer = {
      getDraft: jest.fn().mockResolvedValue({
        id: 'draft-missing',
        name: '缺字段草稿',
        contentRevision: 1,
        fediafDogScenario: 'ADULT_MER_95',
        series: null,
        totalWeightG: 100,
        assessmentContentRevision: null,
        isCompliant: false,
        items: [
          {
            id: 'i-1',
            ingredient: { name: '缺字段食材', type: 'FOOD' },
            weightG: 100,
            nutritionFoodId: 'nf-1',
            nutritionFood: { displayNameZh: '缺字段食材' },
          },
        ],
      }),
      computeDraftPanelAssessmentForAgent: jest
        .fn()
        .mockResolvedValue(assessment),
    };

    const port = new RecipeDraftPort(
      designer as any,
      {} as any,
      'draft-missing',
    );
    const outcome = await executeTool(
      'read_draft',
      {},
      {
        port,
        catalog: {} as any,
        knowledge: {} as any,
        onAsk: jest.fn(),
      },
    );

    expect(outcome.ok).toBe(true);
    const pm = (outcome.data as any).panelMetrics;
    expect(pm.totalEnergyKcal).toBeNull();
    expect(pm.energyDensityKcalPerKg).toBeNull();
    expect(pm.dryMatterG).toBeNull();
    expect(pm.dryMatterEnergyDensityKcalPerKg).toBeNull();
    expect(pm.macros.crudeProtein.dryMatterPercent).toBeNull();
    expect(pm.macros.moisture.dryMatterPercent).toBeNull();
    expect(pm.ratios.calciumPhosphorusRatio).toBeNull();
    expect(pm.ratios.omega6Omega3Ratio).toBeNull();
    expect(outcome.summary).not.toContain('0 kcal/kg');
    expect(outcome.summary).not.toContain('0.00:1');
    expect(outcome.summary).not.toContain('0.0%DM');
  });

  it('preview_macros 摘要包含每公斤配方与每公斤干物质热量密度，且 moisture.dryMatterPercent 保持 null', async () => {
    const assessNutritionItemsForAgent = jest.fn().mockResolvedValue({
      contentRevision: 1,
      totalWeightG: 100,
      assessment: {
        totalWeightG: 100,
        totalEnergyKcal: 127.2,
        dryMatterG: 27.9,
        energyDensityKcalPerKg: 1272,
        dryMatterEnergyKcalPer100g: 455.9,
        macroMetrics: {
          crudeProtein: { total: 13.93, dryMatterPercent: 49.9 },
          crudeFat: { total: 3.96, dryMatterPercent: 14.2 },
          fiber: { total: 0.52, dryMatterPercent: 1.9 },
          carbohydrate: { total: 8.67, dryMatterPercent: 31.1 },
          moisture: { total: 72.1, dryMatterPercent: null },
          ash: { total: 0.8, dryMatterPercent: 2.9 },
        },
        groupedEntries: [],
      },
    });
    const port = new RecipeDraftPort(
      { assessNutritionItemsForAgent } as any,
      {} as any,
      'draft-3',
    );

    const outcome = await executeTool(
      'preview_macros',
      { items: [{ nutritionFoodId: 'nf-lamb', weightG: 100 }] },
      {
        port,
        catalog: {} as any,
        knowledge: {} as any,
        onAsk: jest.fn(),
      },
    );

    expect(outcome.ok).toBe(true);
    expect((outcome.data as any).macros.moisture.dryMatterPercent).toBeNull();
    expect(outcome.summary).toContain('每公斤配方 1272 kcal/kg');
    expect(outcome.summary).toContain('每公斤干物质 4559 kcal/kg DM');
  });

  it('RecipeDesignerService.computeDraftPanelAssessmentForAgent 零 DB 查询，过滤停评与 0g 项，异常时记录 warn 并返回 null', async () => {
    const warn = jest.fn();
    const fakeService = {
      logger: { warn },
      isItemIncludedInAssessment: (item: any) =>
        item?.includeInAssessment !== false,
      buildAssessmentItems: (draft: any) =>
        draft.items.map((item: any) => ({
          id: item.id,
          name: item.name ?? item.id,
          ingredientType: item.ingredientType ?? IngredientType.FOOD,
          weightG: item.weightG,
          nutritionProfile: item.nutritionFood.nutritionData,
        })),
    };

    const fn =
      RecipeDesignerService.prototype.computeDraftPanelAssessmentForAgent.bind(
        fakeService,
      );

    // 1) 空草稿 / 全 0g / 全停评 / 有效项缺数据 → 返回 null
    expect(await fn({ fediafDogScenario: 'ADULT_MER_95', items: [] })).toBeNull();
    expect(
      await fn({
        fediafDogScenario: 'ADULT_MER_95',
        items: [{ id: '1', weightG: 0, nutritionFood: { nutritionData: {} } }],
      }),
    ).toBeNull();
    expect(
      await fn({
        fediafDogScenario: 'ADULT_MER_95',
        items: [
          {
            id: '1',
            weightG: 50,
            includeInAssessment: false,
            nutritionFood: { nutritionData: {} },
          },
        ],
      }),
    ).toBeNull();
    expect(
      await fn({
        fediafDogScenario: 'ADULT_MER_95',
        items: [{ id: '1', weightG: 50, nutritionFood: { name: '缺数据' } }],
      }),
    ).toBeNull();

    // 2) 含 0g 缺数据占位项 + 停评缺数据项 + 正常食材：过滤后正常算出热密、钙磷比与 Ω6:Ω3
    const validProfile = {
      meta: { rawBasisType: 'PER_100_G' as const },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 8,
        ash: 1,
        fiber: 0,
        carbohydrate: 1,
        energyKcal: 160,
      },
      minerals: {
        calcium: 240,
        phosphorus: 200,
      },
      fattyAcids: {
        linoleicAcid: 1.2,
        alphaLinolenicAcid: 0.3,
      },
    };
    const res = await fn({
      id: 'draft-mixed',
      fediafDogScenario: 'ADULT_MER_95',
      items: [
        {
          id: 'placeholder-zero',
          weightG: 0,
          includeInAssessment: true,
          nutritionFood: { nutritionData: null },
        },
        {
          id: 'excluded-item',
          weightG: 50,
          includeInAssessment: false,
          nutritionFood: { nutritionData: null },
        },
        {
          id: 'meat',
          name: '测试肉',
          weightG: 100,
          includeInAssessment: true,
          nutritionFood: { nutritionData: validProfile },
        },
      ],
    });
    expect(res).not.toBeNull();
    // 4*20 + 9*8 + 4*1 = 156 kcal/100g → 1560 kcal/kg
    expect(res!.energyDensityKcalPerKg).toBeCloseTo(1560, 4);
    expect(
      res!.groupedEntries.find((e) => e.nutrientKey === 'calciumPhosphorusRatio')
        ?.currentValue,
    ).toBeCloseTo(1.2, 4);
    expect(
      res!.groupedEntries.find((e) => e.nutrientKey === 'omega6Omega3Ratio')
        ?.currentValue,
    ).toBeCloseTo(4.0, 4);

    // 3) 内部抛错时打 warn 并安全降级为 null
    const throwingService = {
      ...fakeService,
      buildAssessmentItems: () => {
        throw new Error('corrupt item');
      },
    };
    const brokenFn =
      RecipeDesignerService.prototype.computeDraftPanelAssessmentForAgent.bind(
        throwingService,
      );
    expect(
      await brokenFn({
        id: 'draft-broken',
        fediafDogScenario: 'ADULT_MER_95',
        items: [
          {
            id: '1',
            weightG: 50,
            includeInAssessment: true,
            nutritionFood: { nutritionData: validProfile },
          },
        ],
      }),
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('draft-broken'),
    );
  });
});
