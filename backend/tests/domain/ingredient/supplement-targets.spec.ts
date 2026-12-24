import {
  calculateSupplementDose,
  validateSupplementTargets,
} from '../../../src/domain/ingredient/supplement-targets';

describe('supplement targets v2 dosing', () => {
  const fishOilProfile = {
    meta: { rawBasisType: 'PER_SERVING' },
    macros: {},
    minerals: {},
    vitamins: {},
    fattyAcids: { epa: 180, dha: 120 },
    aminoAcids: {},
    customItems: [],
  } as any;

  it('calculates single-target supplements from nutrition_profile field path', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        macros: {},
        minerals: { iodine: 150 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
      targets: [
        {
          fieldPath: 'minerals.iodine',
          label: '碘',
          targetValuePerKg: 660,
          unit: 'μg',
        },
      ],
      basisWeightG: 1000,
      lossRate: 1,
    });

    expect(result.amount).toBeCloseTo(4.4, 6);
    expect(result.unit).toBe('serving');
    expect(result.limitingTarget.fieldPath).toBe('minerals.iodine');
  });

  it('converts per-100g supplement profiles to per-gram concentration', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_100_G' },
        macros: {},
        minerals: {},
        vitamins: { vitaminE: 2000 },
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
      targets: [
        {
          fieldPath: 'vitamins.vitaminE',
          label: '维生素 E',
          targetValuePerKg: 1000,
          unit: 'IU',
        },
      ],
      basisWeightG: 1000,
      lossRate: 1,
    });

    expect(result.amount).toBeCloseTo(50, 6);
    expect(result.unit).toBe('g');
    expect(result.limitingTarget.concentration).toBe(20);
  });

  it('keeps per-1g supplement profiles as per-gram concentration', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_1_G' },
        macros: {},
        minerals: {},
        vitamins: { vitaminE: 200 },
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
      targets: [
        {
          fieldPath: 'vitamins.vitaminE',
          label: '维生素 E',
          targetValuePerKg: 1000,
          unit: 'IU',
        },
      ],
      basisWeightG: 1000,
      lossRate: 1,
    });

    expect(result.amount).toBeCloseTo(5, 6);
    expect(result.unit).toBe('g');
    expect(result.limitingTarget.concentration).toBe(200);
  });

  it('uses the maximum amount required across multiple targets', () => {
    const result = calculateSupplementDose({
      nutritionProfile: fishOilProfile,
      targets: [
        {
          fieldPath: 'fattyAcids.epa',
          label: 'EPA',
          targetValuePerKg: 360,
          unit: 'mg',
        },
        {
          fieldPath: 'fattyAcids.dha',
          label: 'DHA',
          targetValuePerKg: 360,
          unit: 'mg',
        },
      ],
      basisWeightG: 1000,
      displayUnit: '粒',
      lossRate: 1,
    });

    expect(result.targetBreakdown).toEqual([
      expect.objectContaining({
        fieldPath: 'fattyAcids.epa',
        requiredAmount: 2,
      }),
      expect.objectContaining({
        fieldPath: 'fattyAcids.dha',
        requiredAmount: 3,
      }),
    ]);
    expect(result.amount).toBe(3);
    expect(result.unit).toBe('粒');
    expect(result.limitingTarget.fieldPath).toBe('fattyAcids.dha');
  });

  it('applies loss rate only when requested by caller', () => {
    const result = calculateSupplementDose({
      nutritionProfile: fishOilProfile,
      targets: [
        {
          fieldPath: 'fattyAcids.epa',
          label: 'EPA',
          targetValuePerKg: 360,
          unit: 'mg',
        },
      ],
      basisWeightG: 1000,
      displayUnit: '粒',
      lossRate: 1.05,
    });

    expect(result.amount).toBeCloseTo(2.1, 6);
  });

  it('converts taurine gram concentration to milligram supplement targets', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        macros: {},
        minerals: {},
        vitamins: {},
        fattyAcids: {},
        aminoAcids: { taurine: 0.5 },
        customItems: [],
      } as any,
      targets: [
        {
          fieldPath: 'aminoAcids.taurine',
          label: '牛磺酸',
          targetValuePerKg: 370,
          unit: 'mg',
        },
      ],
      basisWeightG: 1000,
      displayUnit: '粒',
      lossRate: 1,
    });

    expect(result.amount).toBeCloseTo(0.74, 6);
    expect(result.unit).toBe('粒');
    expect(result.limitingTarget.concentration).toBe(500);
    expect(result.limitingTarget.concentrationUnit).toBe('mg');
    expect(result.limitingTarget.totalNutrientNeeded).toBe(370);
  });

  it('converts per-serving profiles by servingWeightG when baseUnit is G', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING', servingWeightG: 5 },
        macros: {},
        minerals: { calcium: 500 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
      targets: [
        {
          fieldPath: 'minerals.calcium',
          label: '钙',
          targetValuePerKg: 1000,
          unit: 'mg',
        },
      ],
      basisWeightG: 1000,
      baseUnit: 'G',
      lossRate: 1,
    });

    // 500mg / 5g = 100mg/g → 1000mg / 100mg/g = 10g
    expect(result.amount).toBeCloseTo(10, 6);
    expect(result.unit).toBe('g');
    expect(result.limitingTarget.concentration).toBe(100);
  });

  it('rejects per-serving profiles without servingWeightG when baseUnit is G', () => {
    expect(() =>
      calculateSupplementDose({
        nutritionProfile: {
          meta: { rawBasisType: 'PER_SERVING' },
          macros: {},
          minerals: { calcium: 500 },
          vitamins: {},
          fattyAcids: {},
          aminoAcids: {},
          customItems: [],
        } as any,
        targets: [
          {
            fieldPath: 'minerals.calcium',
            label: '钙',
            targetValuePerKg: 1000,
            unit: 'mg',
          },
        ],
        basisWeightG: 1000,
        baseUnit: 'G',
        lossRate: 1,
      }),
    ).toThrow('Missing concentration for supplement target: minerals.calcium');
  });

  it('rejects EPA+DHA as a field path', () => {
    expect(() =>
      validateSupplementTargets([
        {
          fieldPath: 'EPA+DHA',
          label: 'EPA+DHA',
          targetValuePerKg: 600,
          unit: 'mg',
        },
      ]),
    ).toThrow('Unsupported supplement target fieldPath: EPA+DHA');
  });

  it('supports custom functional nutrient targets (custom:...) with unit conversion and PER_SERVING+G', () => {
    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING', servingWeightG: 4 },
        macros: {},
        minerals: {},
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [
          {
            name: '硫酸软骨素',
            value: 0.4, // 0.4 g = 400 mg / 份（4g）= 100 mg/g
            unit: 'g',
          },
        ],
      } as any,
      targets: [
        {
          fieldPath: 'custom:硫酸软骨素',
          label: '硫酸软骨素',
          targetValuePerKg: 500,
          unit: 'mg',
        },
      ],
      basisWeightG: 1000,
      baseUnit: 'G',
      lossRate: 1,
    });

    // 500mg / (100mg/g) = 5g
    expect(result.amount).toBeCloseTo(5, 6);
    expect(result.unit).toBe('g');
    expect(result.limitingTarget.concentration).toBeCloseTo(100, 6);
    expect(result.limitingTarget.label).toBe('硫酸软骨素');
  });

  it('rejects custom functional nutrient targets on unit mismatch without guessing', () => {
    expect(() =>
      calculateSupplementDose({
        nutritionProfile: {
          meta: { rawBasisType: 'PER_1_G' },
          macros: {},
          minerals: {},
          vitamins: {},
          fattyAcids: {},
          aminoAcids: {},
          customItems: [
            {
              name: '益生菌',
              value: 10,
              unit: '亿CFU',
            },
          ],
        } as any,
        targets: [
          {
            fieldPath: 'custom:益生菌',
            label: '益生菌',
            targetValuePerKg: 5,
            unit: 'mg',
          },
        ],
        basisWeightG: 1000,
        lossRate: 1,
      }),
    ).toThrow('Unit mismatch for custom:益生菌');
  });

  it('rejects custom functional nutrient targets when source unit is missing on customItem', () => {
    expect(() =>
      calculateSupplementDose({
        nutritionProfile: {
          meta: { rawBasisType: 'PER_1_G' },
          macros: {},
          minerals: {},
          vitamins: {},
          fattyAcids: {},
          aminoAcids: {},
          customItems: [
            {
              name: '硫酸软骨素',
              value: 0.4,
              unit: '',
            },
          ],
        } as any,
        targets: [
          {
            fieldPath: 'custom:硫酸软骨素',
            label: '硫酸软骨素',
            targetValuePerKg: 500,
            unit: 'mg',
          },
        ],
        basisWeightG: 1000,
        lossRate: 1,
      }),
    ).toThrow('Missing source unit for supplement target: custom:硫酸软骨素');
  });

  it('deduplicates custom targets case-insensitively and handles micro sign µg', () => {
    expect(() =>
      validateSupplementTargets([
        {
          fieldPath: 'custom:CoQ10',
          label: '辅酶 Q10',
          targetValuePerKg: 10,
          unit: 'mg',
        },
        {
          fieldPath: 'custom:coq 10',
          label: '辅酶 Q10',
          targetValuePerKg: 20,
          unit: 'mg',
        },
      ]),
    ).toThrow('Duplicate supplement target fieldPath');

    const result = calculateSupplementDose({
      nutritionProfile: {
        meta: { rawBasisType: 'PER_1_G' },
        macros: {},
        minerals: {},
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [{ name: '生物素', value: 100, unit: '\u00B5g' }],
      } as any,
      targets: [
        {
          fieldPath: 'custom:生物素',
          label: '生物素',
          targetValuePerKg: 200,
          unit: 'μg',
        },
      ],
      basisWeightG: 1000,
      lossRate: 1,
    });
    expect(result.amount).toBeCloseTo(2, 6);
  });
});
