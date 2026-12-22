import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import type {
  DesignRecipeAssessmentItemInput,
  FediafAssessmentTarget,
} from '../../../src/domain/recipe-designer/types';

function completeMacros(overrides: Record<string, number> = {}) {
  return {
    moisture: 70,
    crudeProtein: 15,
    crudeFat: 10,
    ash: 1,
    fiber: 1,
    carbohydrate: 3,
    ...overrides,
  };
}

function makeVitaminETarget(
  overrides: Partial<FediafAssessmentTarget> = {},
): FediafAssessmentTarget {
  return {
    nutrientKey: 'vitaminE',
    label: '维生素 E',
    category: 'VITAMIN',
    expressionBasis: 'PER_1000_KCAL_ME',
    unit: 'IU',
    minValue: 10.4,
    maxValue: null,
    fieldPaths: ['vitamins.vitaminE'],
    ...overrides,
  };
}

function makeItem(
  id: string,
  name: string,
  weightG: number,
  options: {
    ingredientType?: string;
    macros?: Record<string, number>;
    vitamins?: Record<string, number>;
    fattyAcids?: Record<string, number>;
  } = {},
): DesignRecipeAssessmentItemInput {
  return {
    id,
    name,
    weightG,
    ingredientType: options.ingredientType ?? 'FOOD',
    nutritionProfile: {
      meta: { rawBasisType: 'PER_100_G' },
      macros: completeMacros(options.macros),
      minerals: {},
      vitamins: options.vitamins ?? {},
      fattyAcids: options.fattyAcids ?? {},
      aminoAcids: {},
      customItems: [],
    } as any,
  };
}

function makeFixedEnergyFood(
  fattyAcids: Record<string, number>,
  vitaminEPer100g: number,
): DesignRecipeAssessmentItemInput {
  // 犬用 Atwater 能量 = 4*15 + 9*10 + 4*3 = 162 kcal/100g
  // 设重量 = 1000 / 162 * 100 g => 总能量精确等于 1000 kcal
  const energyPer100g = 162;
  const weightG = (1000 / energyPer100g) * 100;
  // 反推：若想得到「每 1000 kcal = target」，则每 100g = target * energyPer100g / 1000
  const scaleToPer100g = energyPer100g / 1000;
  const scaledFa: Record<string, number> = {};
  for (const [k, v] of Object.entries(fattyAcids)) {
    scaledFa[k] = v * scaleToPer100g;
  }
  return makeItem('food-1', '主食测试餐', weightG, {
    vitamins: { vitaminE: vitaminEPer100g * scaleToPer100g },
    fattyAcids: scaledFa,
  });
}

describe('维生素 E 动态抗氧化建议', () => {
  it('高鱼油配方：按鱼油强化线触发提醒且不改变原有合规状态', () => {
    // 1000 kcal 配方：EPA 2000mg + DHA 1000mg = 3.0g 长链，LA 9.0g，总PUFA 12.0g，维E 15.0 IU
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 12,
            linoleicAcid: 9,
            epa: 2000,
            dha: 1000,
          },
          15,
        ),
      ],
    });

    const entry = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!;
    expect(entry.status).toBe('COMPLIANT');
    expect(result.overallStatus).toBe('COMPLIANT');
    expect(entry.antioxidantAdvisory).toBeDefined();

    const adv = entry.antioxidantAdvisory!;
    expect(adv.longChainOmega3PerBasis).toBeCloseTo(3, 2);
    expect(adv.otherPufaPerBasis).toBeCloseTo(9, 2);
    expect(adv.fishOilRuleValue).toBeCloseTo(25.4, 2); // 10.4 + 3*5
    expect(adv.totalPufaRuleValue).toBeCloseTo(23.1, 2); // 9*0.9 + 3*5
    expect(adv.advisoryMinValue).toBeCloseTo(25.4, 2);
    expect(adv.dominantRule).toBe('FISH_OIL_LINE');
    expect(adv.showMarker).toBe(true);
    expect(adv.shouldWarn).toBe(true);
    expect(adv.gapPerBasis).toBeCloseTo(10.4, 2);
    expect(adv.totalRecipeGapIu).toBeCloseTo(10.4, 1);
  });

  it('高鱼油配方补足维 E 后：保留建议刻度线但不再触发黄色提醒', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 12,
            linoleicAcid: 9,
            epa: 2000,
            dha: 1000,
          },
          27,
        ),
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.showMarker).toBe(true);
    expect(adv.shouldWarn).toBe(false);
    expect(adv.gapPerBasis).toBe(0);
    expect(adv.totalRecipeGapIu).toBe(0);
  });

  it('高植物油配方：总油脂保护线更高时由 0.9× 规则主导且不重复计算', () => {
    // 1000 kcal：EPA 400mg (0.4g), 其余PUFA 22g, 总PUFA 22.4g, 维E 14 IU
    // 鱼油强化线：10.4 + 0.4*5 = 12.4
    // 总油脂保护线：22*0.9 + 0.4*5 = 19.8 + 2.0 = 21.8
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 22.4,
            linoleicAcid: 22,
            epa: 400,
          },
          14,
        ),
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.dominantRule).toBe('TOTAL_PUFA_LINE');
    expect(adv.fishOilRuleValue).toBeCloseTo(12.4, 2);
    expect(adv.totalPufaRuleValue).toBeCloseTo(21.8, 2);
    expect(adv.advisoryMinValue).toBeCloseTo(21.8, 2);
    expect(adv.shouldWarn).toBe(true);
    expect(adv.gapPerBasis).toBeCloseTo(7.8, 2);
  });

  it('补剂仅录入 EPA/DHA 未录总 PUFA 时：有效总 PUFA 取单项之和且不产生负数', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeItem('meat', '鸡胸肉', 100, {
          vitamins: { vitaminE: 2 },
          fattyAcids: { linoleicAcid: 1.5 },
        }),
        {
          id: 'fish-oil',
          name: 'rTG 鱼油',
          weightG: 1,
          ingredientType: 'SUPPLEMENT',
          nutritionProfile: {
            meta: { rawBasisType: 'PER_1_G' },
            macros: { energyKcal: 9 },
            minerals: {},
            vitamins: {},
            fattyAcids: { epa: 500, dha: 300 }, // 合计 0.8g，故意不填 polyunsaturatedFattyAcids
            aminoAcids: {},
            customItems: [],
          } as any,
        },
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.effectiveTotalPufaPerBasis).toBeGreaterThanOrEqual(
      adv.longChainOmega3PerBasis,
    );
    expect(adv.otherPufaPerBasis).toBeGreaterThan(0);
    expect(adv.missingFattyAcidItems).toEqual([]);
  });

  it('临床加严下限高于抗氧化建议值时：不重复弹出提醒且标记 coveredByEffectiveMin', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [
        makeVitaminETarget({
          minValue: 40,
          baseMinValue: 10.4,
          overriddenByPlan: true,
        }),
      ],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 12,
            linoleicAcid: 9,
            epa: 2000,
            dha: 1000,
          },
          28,
        ),
      ],
    });

    const entry = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!;
    const adv = entry.antioxidantAdvisory!;
    expect(entry.status).toBe('DEFICIENT'); // 按临床加严 40 判定
    expect(adv.baseMinValue).toBeCloseTo(10.4, 2);
    expect(adv.advisoryMinValue).toBeCloseTo(25.4, 2);
    expect(adv.coveredByEffectiveMin).toBe(true);
    expect(adv.showMarker).toBe(false);
    expect(adv.shouldWarn).toBe(false);
  });

  it('防微差噪音：纯肉含微量 EPA 抬高不足 1.0 IU 时不触发提醒', () => {
    // EPA 50mg (0.05g) => 10.4 + 0.25 = 10.65 IU（差 0.25 < 1.0）
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 3,
            linoleicAcid: 2.95,
            epa: 50,
          },
          10.5,
        ),
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.showMarker).toBe(false);
    expect(adv.shouldWarn).toBe(false);
  });

  it('部分非补剂食材完全缺失脂肪酸数据时记录清单，且不列入普通补剂', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeItem('meat-missing', '神秘肉', 100, {
          vitamins: { vitaminE: 1 },
          fattyAcids: {},
        }),
        {
          id: 'ca',
          name: '碳酸钙',
          weightG: 1,
          ingredientType: 'SUPPLEMENT',
          nutritionProfile: {
            meta: { rawBasisType: 'PER_1_G' },
            macros: {},
            minerals: { calcium: 400 },
            vitamins: {},
            fattyAcids: {},
            aminoAcids: {},
            customItems: [],
          } as any,
        },
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.hasPartialFattyAcidData).toBe(true);
    expect(adv.missingFattyAcidItems).toEqual(['神秘肉']);
  });
});
