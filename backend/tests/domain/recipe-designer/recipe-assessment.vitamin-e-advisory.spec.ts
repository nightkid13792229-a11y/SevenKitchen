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

  it('回归修复 1（两张小票场景）：食材仅填总 PUFA + 鱼油仅填 EPA/DHA 时逐原料算账不互相吞掉克数', () => {
    // 原料 1（肉+植物油）：总能量 1000 kcal，总 PUFA = 18g（未填单项），维E = 15 IU
    // 原料 2（鱼油补剂，0 kcal 简化换算）：总 PUFA 未填，仅填 EPA 2000mg + DHA 1000mg = 3g
    // 正确结果：effectiveTotalPufa = 18 + 3 = 21g，otherPufa = 18g（绝不是 15g！）
    // 总油脂保护线 = 18*0.9 + 3*5 = 16.2 + 15.0 = 31.2 IU（高于鱼油强化线 10.4 + 15.0 = 25.4 IU）
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood({ polyunsaturatedFattyAcids: 18 }, 15),
        {
          id: 'fish-oil-only-epa-dha',
          name: 'rTG 鱼油',
          weightG: 1,
          ingredientType: 'SUPPLEMENT',
          nutritionProfile: {
            meta: { rawBasisType: 'PER_1_G' },
            macros: { energyKcal: 0 },
            minerals: {},
            vitamins: {},
            fattyAcids: { epa: 2000, dha: 1000 },
            aminoAcids: {},
            customItems: [],
          } as any,
        },
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.longChainOmega3PerBasis).toBeCloseTo(3.0, 2);
    expect(adv.otherPufaPerBasis).toBeCloseTo(18.0, 2);
    expect(adv.effectiveTotalPufaPerBasis).toBeCloseTo(21.0, 2);
    expect(adv.fishOilRuleValue).toBeCloseTo(25.4, 1);
    expect(adv.totalPufaRuleValue).toBeCloseTo(31.2, 1);
    expect(adv.advisoryMinValue).toBeCloseTo(31.2, 1);
    expect(adv.dominantRule).toBe('TOTAL_PUFA_LINE');
  });

  it('回归修复 2：零脂肪食材（食盐、饮用水）缺脂肪酸时不误报缺失', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeItem('meat', '鸡胸肉', 100, {
          vitamins: { vitaminE: 2 },
          fattyAcids: { polyunsaturatedFattyAcids: 1.5 },
        }),
        makeItem('salt', '食用盐', 1, {
          macros: {
            moisture: 0,
            crudeProtein: 0,
            crudeFat: 0,
            ash: 100,
            fiber: 0,
            carbohydrate: 0,
          },
          fattyAcids: {},
        }),
        makeItem('water', '饮用水', 50, {
          macros: {
            moisture: 100,
            crudeProtein: 0,
            crudeFat: 0,
            ash: 0,
            fiber: 0,
            carbohydrate: 0,
          },
          fattyAcids: {},
        }),
        makeItem('fatty-missing', '未填脂肪酸的鸭肉', 50, {
          macros: { crudeFat: 8 },
          fattyAcids: {},
        }),
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    expect(adv.missingFattyAcidItems).toEqual(['未填脂肪酸的鸭肉']);
    expect(adv.missingFattyAcidItems).not.toContain('食用盐');
    expect(adv.missingFattyAcidItems).not.toContain('饮用水');
  });

  it('回归修复 4：算式中间项与最终结果按 0.1 IU 严格对齐，零 0.1 尾差', () => {
    // otherPufa = 8.85g => 8.85 * 0.9 = 7.965 => 8.0；longChain = 2.01g => 2.01 * 5 = 10.05 => 10.1
    // 严格对齐：8.0 + 10.1 = 18.1（不会出现 8.0 + 10.1 = 18.0）
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: [makeVitaminETarget()],
      items: [
        makeFixedEnergyFood(
          {
            polyunsaturatedFattyAcids: 10.86,
            epa: 2010,
          },
          15,
        ),
      ],
    });

    const adv = result.groupedEntries.find((e) => e.nutrientKey === 'vitaminE')!
      .antioxidantAdvisory!;
    const leftOther = Math.round(adv.otherPufaPerBasis * 0.9 * 10) / 10;
    const leftOmega = Math.round(adv.longChainOmega3PerBasis * 5 * 10) / 10;
    expect(adv.totalPufaRuleValue).toBeCloseTo(leftOther + leftOmega, 5);
    expect(adv.fishOilRuleValue).toBeCloseTo(
      Math.round((adv.baseMinValue ?? 0) * 10) / 10 + leftOmega,
      5,
    );
  });
});
