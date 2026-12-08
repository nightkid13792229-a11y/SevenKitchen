import { normalizeNutritionProfile } from '../../../src/domain/ingredient/nutrition-profile.utils';
import { solveSupplementPlan } from '../../../src/domain/recipe-designer/supplement-solver';
import type { NutritionProfile } from '../../../src/domain/ingredient/types';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';
import {
  CURRY_REAL_DATA,
  buildCurryCatalogSupplements,
  buildCurryDraftItems,
  loadCurryTargetsWithPlanOverrides,
} from './fixtures/curry-real-fixture';

function findEntry(result: any, key: string) {
  return result.entries.find((e: any) => e.nutrientKey === key);
}

describe('solveSupplementPlan · 确定性多约束补剂配平求解器', () => {
  it('咖喱真实订单（seq 41 主食材 + 0.15g 盐）：求解器联调盐与补剂一次达标 COMPLIANT，钙磷比落在 1.25–1.45', async () => {
    const { effectiveTargets } = await loadCurryTargetsWithPlanOverrides();
    const draftItems = buildCurryDraftItems('seq41', 1);
    const catalogSupplements = buildCurryCatalogSupplements();

    const solved = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets: effectiveTargets,
      draftItems,
      catalogSupplements,
      planConstraints: CURRY_REAL_DATA.planConstraints,
      adjustSalt: true,
    });

    expect(solved.feasible).toBe(true);
    expect(solved.overallStatusAfter).toBe('COMPLIANT');
    expect(solved.unsolvableGaps).toEqual([]);

    const caPRatio = findEntry(solved.assessmentAfter, 'calciumPhosphorusRatio');
    expect(caPRatio?.currentValue).toBeGreaterThanOrEqual(1.25);
    expect(caPRatio?.currentValue).toBeLessThanOrEqual(1.45);

    // 验证四项方案 DM 硬约束与粗纤维 <= 5% DM 全部满足
    expect(solved.assessmentAfter.macroMetrics.crudeFat.dryMatterPercent).toBeGreaterThanOrEqual(12);
    expect(solved.assessmentAfter.macroMetrics.crudeFat.dryMatterPercent).toBeLessThanOrEqual(15);
    expect(solved.assessmentAfter.macroMetrics.crudeProtein.dryMatterPercent).toBeLessThanOrEqual(30);
    expect(solved.assessmentAfter.macroMetrics.fiber.dryMatterPercent).toBeLessThanOrEqual(5);

    const sodiumEntry = findEntry(solved.assessmentAfter, 'sodium');
    const potassiumEntry = findEntry(solved.assessmentAfter, 'potassium');
    expect(sodiumEntry?.status).toBe('COMPLIANT');
    expect(potassiumEntry?.status).toBe('COMPLIANT');

    // 不应引入纤维粉或冗余同类钙剂，且不应在已用复合B族（B-Right含胆碱）时再多加酒石酸氢胆碱
    const chosenNames = solved.actions
      .filter((a) => a.targetWeightG > 0 && a.ingredientType === 'SUPPLEMENT')
      .map((a) => a.name);
    expect(chosenNames).not.toContain('纤维素粉');
    expect(chosenNames).not.toContain('洋车前子壳粉');
    expect(chosenNames).not.toContain('菊粉');
    expect(chosenNames.filter((n) => ['碳酸钙粉', '鸡蛋壳粉', '柠檬酸钙粉', '骨粉'].includes(n)).length).toBeLessThanOrEqual(1);
    expect(chosenNames.filter((n) => ['复合B族维生素', '酒石酸氢胆碱'].includes(n)).length).toBeLessThanOrEqual(1);
  });

  it('咖喱历史失衡草稿（seq 67：碳酸钙粉 3.3g 致 Ca:P=5.8 + 缺锰）：一次重算配平到 COMPLIANT', async () => {
    const { effectiveTargets } = await loadCurryTargetsWithPlanOverrides();
    const draftItems = buildCurryDraftItems('seq67', 1);
    const catalogSupplements = buildCurryCatalogSupplements();

    const solved = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets: effectiveTargets,
      draftItems,
      catalogSupplements,
      planConstraints: CURRY_REAL_DATA.planConstraints,
      adjustSalt: true,
    });

    expect(solved.overallStatusBefore).toBe('NON_COMPLIANT');
    expect(solved.feasible).toBe(true);
    expect(solved.overallStatusAfter).toBe('COMPLIANT');
    expect(solved.unsolvableGaps).toEqual([]);

    const caPRatio = findEntry(solved.assessmentAfter, 'calciumPhosphorusRatio');
    expect(caPRatio?.currentValue).toBeGreaterThanOrEqual(1.25);
    expect(caPRatio?.currentValue).toBeLessThanOrEqual(1.45);

    // 原草稿中健康合理的液态 D3 滴剂（100 IU/滴）不应因高规格胶囊 colScale 钳位失真被踢出替换
    const d3DropAction = solved.actions.find(
      (a) => a.nutritionFoodId === '656aa7e3-726d-4221-9479-c88c16c46e02',
    );
    expect(d3DropAction).toBeDefined();
    expect(d3DropAction!.targetWeightG).toBeGreaterThan(0);
    expect(d3DropAction!.amountUnit).toBe('滴');
  });

  it('咖喱 1000g（1kg）标准批量配方：连续小数求解达标，且补剂用量与标准批量等比例准确缩放', async () => {
    const { effectiveTargets } = await loadCurryTargetsWithPlanOverrides();
    // seq41 总重 144.15g -> 放大约 6.9372x 至 1000g
    const scale = 1000 / 144.15;
    const draftItems = buildCurryDraftItems('seq41', scale);
    const catalogSupplements = buildCurryCatalogSupplements();

    const solved = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets: effectiveTargets,
      draftItems,
      catalogSupplements,
      planConstraints: CURRY_REAL_DATA.planConstraints,
      adjustSalt: true,
    });

    expect(solved.feasible).toBe(true);
    expect(solved.overallStatusAfter).toBe('COMPLIANT');
    expect(solved.unsolvableGaps).toEqual([]);

    const caAction = solved.actions.find((a) => a.name === '碳酸钙粉' || a.name === '鸡蛋壳粉' || a.name === '柠檬酸钙粉');
    expect(caAction).toBeDefined();
    expect(caAction!.targetWeightG).toBeGreaterThan(2);
    expect(caAction!.targetWeightG).toBeLessThan(8);
  });

  it('覆盖全部 5 种 rawBasisType（PER_100_G / PER_1_G / PER_100_ML / PER_1_ML / PER_SERVING）精准换算单位与密度', () => {
    const foodProfile = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 5,
        fiber: 1,
        ash: 1,
        carbohydrate: 3,
      },
      minerals: {
        phosphorus: 150,
        calcium: 10,
      },
    } as unknown as NutritionProfile);

    const makeSuppProfile = (
      rawBasisType: 'PER_100_G' | 'PER_1_G' | 'PER_100_ML' | 'PER_1_ML' | 'PER_SERVING',
      extraMeta: Record<string, unknown>,
      fieldGroup: 'minerals' | 'vitamins',
      fieldKey: string,
      value: number,
    ) =>
      normalizeNutritionProfile({
        meta: { rawBasisType, ...extraMeta },
        [fieldGroup]: { [fieldKey]: value },
      } as unknown as NutritionProfile);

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
      {
        nutrientKey: 'phosphorus',
        label: '磷',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 1.0,
        maxValue: 4.0,
        fieldPaths: ['minerals.phosphorus'],
      },
      {
        nutrientKey: 'calciumPhosphorusRatio',
        label: '钙磷比',
        category: 'RATIO',
        expressionBasis: 'RATIO',
        unit: ':1',
        minValue: 1.0,
        maxValue: 2.0,
        fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        calculation: 'RATIO',
      },
      {
        nutrientKey: 'zinc',
        label: '锌',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 18,
        maxValue: null,
        fieldPaths: ['minerals.zinc'],
      },
      {
        nutrientKey: 'vitaminD',
        label: '维生素D',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'IU',
        minValue: 138,
        maxValue: 800,
        fieldPaths: ['vitamins.vitaminD'],
      },
      {
        nutrientKey: 'vitaminE',
        label: '维生素E',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'IU',
        minValue: 9,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminE'],
      },
      {
        nutrientKey: 'iron',
        label: '铁',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 9,
        maxValue: null,
        fieldPaths: ['minerals.iron'],
      },
    ];

    const solved = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets,
      draftItems: [
        {
          itemId: 'food-1',
          name: '鸡胸基粮',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: foodProfile,
        },
      ],
      catalogSupplements: [
        {
          ingredientId: 's-100g',
          ingredientName: '钙粉100G',
          nutritionFoodId: 'nf-100g',
          amountUnit: 'g',
          nutritionProfile: makeSuppProfile('PER_100_G', { amountUnitLabel: 'g' }, 'minerals', 'calcium', 40000),
        },
        {
          ingredientId: 's-1g',
          ingredientName: '锌粉1G',
          nutritionFoodId: 'nf-1g',
          amountUnit: 'g',
          nutritionProfile: makeSuppProfile('PER_1_G', { amountUnitLabel: 'g' }, 'minerals', 'zinc', 50),
        },
        {
          ingredientId: 's-100ml',
          ingredientName: '铁液100ML',
          nutritionFoodId: 'nf-100ml',
          amountUnit: 'ml',
          nutritionProfile: makeSuppProfile('PER_100_ML', { densityGPerMl: 1.0, amountUnitLabel: 'ml' }, 'minerals', 'iron', 1000),
        },
        {
          ingredientId: 's-1ml',
          ingredientName: '维E滴液1ML',
          nutritionFoodId: 'nf-1ml',
          amountUnit: 'ml',
          nutritionProfile: makeSuppProfile('PER_1_ML', { densityGPerMl: 0.95, amountUnitLabel: 'ml' }, 'vitamins', 'vitaminE', 100),
        },
        {
          ingredientId: 's-serv',
          ingredientName: 'D3滴剂每滴',
          nutritionFoodId: 'nf-serv',
          amountUnit: '滴',
          nutritionProfile: makeSuppProfile('PER_SERVING', { amountUnitLabel: '滴' }, 'vitamins', 'vitaminD', 100),
        },
      ],
    });

    expect(solved.feasible).toBe(true);
    expect(solved.overallStatusAfter).toBe('COMPLIANT');
    expect(solved.actions.filter((a) => a.targetWeightG > 0)).toHaveLength(5);
  });

  it('高脂约束场景下，含能量与粗脂肪的液态/油脂类补剂会通过能量与脂肪反馈闭环，避免突破脂肪 DM 上限', () => {
    // 食物基线脂肪 14.5% DM，方案上限 15% DM；液体鱼油每 g 含 1g 脂肪、9 kcal、300mg EPA+DHA
    const foodProfile = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 18,
        crudeFat: 4.35, // 4.35 / 30 = 14.5% DM
        fiber: 1,
        ash: 1,
        carbohydrate: 5.65,
      },
      fattyAcids: { epa: 0, dha: 0 },
    } as unknown as NutritionProfile);

    const liquidOilWithMacros = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_1_G', amountUnitLabel: 'g' },
      macros: {
        energyKcal: 9,
        crudeFat: 1,
        moisture: 0,
      },
      fattyAcids: {
        epa: 180,
        dha: 120,
      },
    } as unknown as NutritionProfile);

    const targets: FediafAssessmentTarget[] = [
      {
        nutrientKey: 'crudeFat',
        label: '粗脂肪',
        category: 'MACRO',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 13.75,
        maxValue: null,
        fieldPaths: ['macros.crudeFat'],
        planDryMatterOverride: {
          minValue: 12,
          maxValue: 15,
          unit: 'g',
          fallbackMinValue: 12,
          fallbackMaxValue: 15,
        },
      },
      {
        nutrientKey: 'epaDha',
        label: 'EPA+DHA',
        category: 'FATTY_ACID',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 200,
        maxValue: 700,
        fieldPaths: ['fattyAcids.epa', 'fattyAcids.dha'],
        calculation: 'SUM',
      },
    ];

    const solved = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets,
      draftItems: [
        {
          itemId: 'food-1',
          name: '鸡肉饭',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: foodProfile,
        },
      ],
      catalogSupplements: [
        {
          ingredientId: 'oil-1',
          ingredientName: '液态浓缩鱼油',
          nutritionFoodId: 'nf-oil-1',
          amountUnit: 'g',
          nutritionProfile: liquidOilWithMacros,
        },
      ],
      planConstraints: [
        { key: 'fat', label: '粗脂肪', min: 12, max: 15, unit: 'PERCENT_DM' },
      ],
    });

    expect(solved.feasible).toBe(true);
    expect(solved.overallStatusAfter).toBe('COMPLIANT');
    expect(solved.assessmentAfter.macroMetrics.crudeFat.dryMatterPercent).toBeLessThanOrEqual(15.0001);
  });

  it('EU 硒合法上限守卫：基线硒已达标时不误加含硒补剂；基线硒不足时受硒合法上限约束不超标', async () => {
    const { baseTargets } = await loadCurryTargetsWithPlanOverrides();
    const seleniumSupp = {
      ingredientId: 'supp-se',
      ingredientName: '蛋氨酸硒',
      nutritionFoodId: 'nf-se',
      amountUnit: 'g',
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_1_G', amountUnitLabel: 'g' },
        minerals: { selenium: 200 },
      } as unknown as NutritionProfile),
    };

    // 情况 A：基线硒已达标（90 ug/kg ~ > 70 ug/1000kcal）-> 绝不添加硒补剂
    const seCompliantFood = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 6,
        fiber: 1,
        ash: 1,
        carbohydrate: 2,
      },
      minerals: { selenium: 15 },
    } as unknown as NutritionProfile);

    const resA = solveSupplementPlan({
      scenario: 'ADULT_110',
      targets: baseTargets.filter((t) => t.nutrientKey.startsWith('selenium')),
      draftItems: [
        {
          itemId: 'f1',
          name: '海鱼',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: seCompliantFood,
        },
      ],
      catalogSupplements: [seleniumSupp],
    });
    expect(resA.actions.filter((a) => a.name === '蛋氨酸硒' && a.targetWeightG > 0)).toHaveLength(0);

    // 情况 B：基线缺硒（1 ug/100g）-> 补硒且严格遵守 EU 硒上限
    const seDeficientFood = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 6,
        fiber: 1,
        ash: 1,
        carbohydrate: 2,
      },
      minerals: { selenium: 1 },
    } as unknown as NutritionProfile);

    const resB = solveSupplementPlan({
      scenario: 'ADULT_110',
      targets: baseTargets.filter((t) => t.nutrientKey.startsWith('selenium')),
      draftItems: [
        {
          itemId: 'f2',
          name: '白肉',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: seDeficientFood,
        },
      ],
      catalogSupplements: [seleniumSupp],
    });
    expect(resB.feasible).toBe(true);
    expect(resB.overallStatusAfter).toBe('COMPLIANT');
    expect(resB.actions.some((a) => a.name === '蛋氨酸硒' && a.targetWeightG > 0)).toBe(true);
  });

  it('过敏原避让生效，且无解冲突时诚实返回 unsolvableGaps 而非静默失败', () => {
    const foodProfile = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 5,
        fiber: 1,
        ash: 1,
        carbohydrate: 3,
      },
      minerals: {
        calcium: 10,
        phosphorus: 150,
      },
    } as unknown as NutritionProfile);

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

    const eggShellSupp = {
      ingredientId: 'egg-ca',
      ingredientName: '鸡蛋壳粉',
      nutritionFoodId: 'nf-egg-ca',
      amountUnit: 'g',
      hasAllergenConflict: true,
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_1_G', amountUnitLabel: 'g' },
        minerals: { calcium: 360 },
      } as unknown as NutritionProfile),
    };

    const resUnsolvable = solveSupplementPlan({
      scenario: 'ADULT_110',
      targets,
      draftItems: [
        {
          itemId: 'f1',
          name: '鸡肉',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: foodProfile,
        },
      ],
      catalogSupplements: [eggShellSupp],
    });

    expect(resUnsolvable.feasible).toBe(false);
    expect(resUnsolvable.actions.filter((a) => a.targetWeightG > 0)).toHaveLength(0);
    expect(resUnsolvable.unsolvableGaps.length).toBeGreaterThanOrEqual(1);
    expect(resUnsolvable.unsolvableGaps[0]?.key).toBe('calcium');
  });

  it('紧致临床上限下的耦合优选：钾紧时不选高钾盐片而优选海藻粉，蛋白紧时优先零蛋白 B-Right 而非营养酵母粉', () => {
    const foodProfile = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 8.95, // 29.83% DM（紧贴 30% DM 上限）
        crudeFat: 4,
        fiber: 1,
        ash: 1,
        carbohydrate: 15.05,
      },
      minerals: {
        potassium: 325, // 1.083% DM（紧贴 1.1% DM 上限）
        iodine: 0,
      },
      vitamins: {
        vitaminB1: 0.05,
        vitaminB2: 0.05,
      },
    } as unknown as NutritionProfile);

    const targets: FediafAssessmentTarget[] = [
      {
        nutrientKey: 'potassium',
        label: '钾',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 1.0,
        maxValue: null,
        fieldPaths: ['minerals.potassium'],
        planDryMatterOverride: {
          minValue: 0.8,
          maxValue: 1.1,
          unit: 'g',
          fallbackMinValue: 0.8,
          fallbackMaxValue: 1.1,
        },
      },
      {
        nutrientKey: 'iodine',
        label: '碘',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 0.26,
        maxValue: 2.75,
        fieldPaths: ['minerals.iodine'],
      },
      {
        nutrientKey: 'vitaminB1',
        label: '维生素B1',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 0.56,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB1'],
      },
      {
        nutrientKey: 'vitaminB2',
        label: '维生素B2',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1.3,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB2'],
      },
    ];

    const kelp = {
      ingredientId: 'kelp',
      ingredientName: '海藻粉',
      nutritionFoodId: 'nf-kelp',
      amountUnit: '平勺',
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_SERVING', amountUnitLabel: '平勺' },
        minerals: { iodine: 450 },
      } as unknown as NutritionProfile),
    };
    const kiTab = {
      ingredientId: 'ki',
      ingredientName: '碘化钾',
      nutritionFoodId: 'nf-ki',
      amountUnit: '片',
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_SERVING', amountUnitLabel: '片' },
        minerals: { iodine: 225, potassium: 99, sodium: 5 },
      } as unknown as NutritionProfile),
    };
    const bRight = {
      ingredientId: 'bright',
      ingredientName: '复合B族维生素',
      nutritionFoodId: 'nf-bright',
      amountUnit: '粒',
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_SERVING', amountUnitLabel: '粒' },
        vitamins: { vitaminB1: 25, vitaminB2: 25 },
      } as unknown as NutritionProfile),
    };
    const yeast = {
      ingredientId: 'yeast',
      ingredientName: '营养酵母粉',
      nutritionFoodId: 'nf-yeast',
      amountUnit: 'g',
      nutritionProfile: normalizeNutritionProfile({
        meta: { rawBasisType: 'PER_1_G', amountUnitLabel: 'g' },
        macros: { energyKcal: 4, crudeProtein: 0.5 },
        vitamins: { vitaminB1: 0.6, vitaminB2: 0.6 },
      } as unknown as NutritionProfile),
    };

    const res = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets,
      draftItems: [
        {
          itemId: 'f1',
          name: '鸡肉饭',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: foodProfile,
        },
      ],
      catalogSupplements: [kiTab, kelp, yeast, bRight],
      planConstraints: [
        { key: 'protein', label: '粗蛋白', min: null, max: 30, unit: 'PERCENT_DM' },
        { key: 'potassium', label: '钾', min: 0.8, max: 1.1, unit: 'PERCENT_DM' },
      ],
    });

    expect(res.feasible).toBe(true);
    expect(res.overallStatusAfter).toBe('COMPLIANT');
    const chosen = res.actions.filter((a) => a.targetWeightG > 0).map((a) => a.name);
    expect(chosen).toContain('海藻粉');
    expect(chosen).not.toContain('碘化钾');
    expect(chosen).toContain('复合B族维生素');
    expect(chosen).not.toContain('营养酵母粉');
  });

  it('稀疏消元保护软带约束：基线钙已达硬下限且 Ca:P=1.05（仅违背 1.25 舒适软带）时，不会误删把 Ca:P 拉回 1.25–1.45 的钙补剂', () => {
    // 能量 ~127 kcal/100g -> 1000g ≈ 1270 kcal；phosphorus=158mg/100g ≈ 1.24g/1000kcal
    // calcium=166mg/100g ≈ 1.31g/1000kcal -> 满足 Ca>=1.25 且 Ca:P=1.05 在硬区间 [1,2] 内
    const foodProfile = normalizeNutritionProfile({
      meta: { rawBasisType: 'PER_100_G' },
      macros: {
        moisture: 70,
        crudeProtein: 20,
        crudeFat: 4,
        fiber: 1,
        ash: 1,
        carbohydrate: 4,
      },
      minerals: {
        calcium: 166,
        phosphorus: 158,
        zinc: 0.5,
      },
    } as unknown as NutritionProfile);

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
      {
        nutrientKey: 'phosphorus',
        label: '磷',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 1.0,
        maxValue: 4.0,
        fieldPaths: ['minerals.phosphorus'],
      },
      {
        nutrientKey: 'calciumPhosphorusRatio',
        label: '钙磷比',
        category: 'RATIO',
        expressionBasis: 'RATIO',
        unit: ':1',
        minValue: 1.0,
        maxValue: 2.0,
        fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        calculation: 'RATIO',
      },
      {
        nutrientKey: 'zinc',
        label: '锌',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 18,
        maxValue: null,
        fieldPaths: ['minerals.zinc'],
      },
    ];

    const res = solveSupplementPlan({
      scenario: 'ADULT_MER_110',
      targets,
      draftItems: [
        {
          itemId: 'f1',
          name: '基线肉粮',
          ingredientType: 'FOOD',
          weightG: 1000,
          amountUnit: 'g',
          nutritionProfile: foodProfile,
        },
      ],
      catalogSupplements: [
        {
          ingredientId: 'ca',
          ingredientName: '碳酸钙粉',
          nutritionFoodId: 'nf-ca',
          amountUnit: 'g',
          nutritionProfile: normalizeNutritionProfile({
            meta: { rawBasisType: 'PER_1_G', amountUnitLabel: 'g' },
            minerals: { calcium: 353 },
          } as unknown as NutritionProfile),
        },
        {
          ingredientId: 'zn',
          ingredientName: '葡萄糖酸锌',
          nutritionFoodId: 'nf-zn',
          amountUnit: '粒',
          nutritionProfile: normalizeNutritionProfile({
            meta: { rawBasisType: 'PER_SERVING', amountUnitLabel: '粒' },
            minerals: { zinc: 30 },
          } as unknown as NutritionProfile),
        },
      ],
    });

    expect(res.feasible).toBe(true);
    const ratio = findEntry(res.assessmentAfter, 'calciumPhosphorusRatio');
    expect(ratio?.currentValue).toBeGreaterThanOrEqual(1.25);
    expect(ratio?.currentValue).toBeLessThanOrEqual(1.45);
    expect(res.actions.some((a) => a.name === '碳酸钙粉' && a.targetWeightG > 0)).toBe(true);
  });
});
