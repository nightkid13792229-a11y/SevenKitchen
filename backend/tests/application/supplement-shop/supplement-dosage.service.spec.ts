import { BadRequestException } from '@nestjs/common';
import { SupplementDosageService } from '../../../src/application/supplement-shop/supplement-dosage.service';
import { roundUpPackAmount } from '../../../src/application/supplement-shop/supplement-pricing.service';
import { SupplementTargetService } from '../../../src/application/recipe-designer/supplement-target.service';

function profile(overrides: Record<string, any> = {}) {
  return {
    meta: { rawBasisType: 'PER_1_G' },
    macros: {},
    minerals: {},
    vitamins: {},
    fattyAcids: {},
    aminoAcids: {},
    customItems: [],
    ...overrides,
  };
}

function ingredient(overrides: Record<string, any> = {}) {
  return {
    id: 'ing-1',
    name: '测试补剂',
    baseUnit: 'G',
    unitDisplayLabel: 'g',
    purchaseUnit: 'g',
    nutritionProfile: profile({ minerals: { calcium: 353 } }),
    properties: {},
    ...overrides,
  };
}

function target(overrides: Record<string, any> = {}) {
  return {
    fieldPath: 'minerals.calcium',
    label: '钙',
    unit: 'mg',
    targetValuePerKg: 2192,
    ...overrides,
  };
}

describe('SupplementDosageService', () => {
  const service = new SupplementDosageService();

  it('computes grams per gram from PER_1_G profile', () => {
    const result = service.computeDosage({
      ingredient: ingredient(),
      targets: [target()],
      totalWeightG: 3000,
    });

    expect(result.status).toBe('OK');
    // 2192 mg/kg × 3 kg = 6576 mg；353 mg/g → 18.629 g
    expect(result.amount).toBeCloseTo(18.629, 3);
    expect(result.unit).toBe('g');
    expect(result.concentrations).toEqual([
      { fieldPath: 'minerals.calcium', value: 353, unit: 'mg' },
    ]);
  });

  it('divides PER_100_G values by 100', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_100_G' },
          minerals: { calcium: 35300 },
        }),
      }),
      targets: [target()],
      totalWeightG: 3000,
    });

    expect(result.status).toBe('OK');
    // 35300 mg/100g = 353 mg/g；6576 mg ÷ 353 = 18.629 g
    expect(result.amount).toBeCloseTo(18.629, 3);
  });

  it('computes tablets from PER_SERVING profile', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '葡萄糖酸锌片',
        baseUnit: 'PCS',
        unitDisplayLabel: '片',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          minerals: { zinc: 50 },
        }),
      }),
      targets: [
        target({ fieldPath: 'minerals.zinc', label: '锌', unit: 'mg', targetValuePerKg: 75 }),
      ],
      totalWeightG: 2000,
    });

    expect(result.status).toBe('OK');
    expect(result.amount).toBeCloseTo(3, 6);
    expect(result.unit).toBe('片');
  });

  it('sums derived EPA + DHA from the profile', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '鱼油胶囊',
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          fattyAcids: { epa: 500, dha: 250 },
        }),
        properties: {
          active_nutrients: {
            'EPA+DHA': { value: 300, unit: 'g' },
          },
        },
      }),
      targets: [
        target({
          fieldPath: 'derived.epaDha',
          label: 'EPA + DHA',
          unit: 'mg',
          targetValuePerKg: 1000,
        }),
      ],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('OK');
    expect(result.amount).toBeCloseTo(1.3333, 3);
    expect(result.concentrations).toEqual([
      { fieldPath: 'derived.epaDha', value: 750, unit: 'mg' },
    ]);
  });

  it('reads custom nutrient items', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '关节胶囊',
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          customItems: [
            { name: '氨糖', value: 500, unit: 'mg', rawBasisType: 'PER_SERVING' },
          ],
        }),
      }),
      targets: [
        target({
          fieldPath: 'custom:氨糖',
          label: '氨糖',
          unit: 'mg',
          targetValuePerKg: 1000,
        }),
      ],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('OK');
    expect(result.amount).toBeCloseTo(2, 6);
  });

  it('takes the max amount when a supplement has multiple targets', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '骨粉',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_1_G' },
          minerals: { calcium: 217, phosphorus: 73 },
        }),
      }),
      targets: [
        target({ fieldPath: 'minerals.calcium', targetValuePerKg: 2192 }),
        target({
          fieldPath: 'minerals.phosphorus',
          label: '磷',
          unit: 'mg',
          targetValuePerKg: 1000,
        }),
      ],
      totalWeightG: 3000,
    });

    expect(result.status).toBe('OK');
    // 钙 6576/217=30.304；磷 3000/73=41.096 → 取 41.096
    expect(result.amount).toBeCloseTo(41.096, 3);
  });

  it('refuses to dose when one target has no concentration', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        nutritionProfile: profile({ minerals: { calcium: 353 } }),
      }),
      targets: [
        target(),
        target({
          fieldPath: 'minerals.zinc',
          label: '锌',
          unit: 'mg',
          targetValuePerKg: 75,
        }),
      ],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('MISSING_CONCENTRATION');
    expect(result.amount).toBeNull();
    expect(result.missingFieldPaths).toEqual(['minerals.zinc']);
  });

  it('reports a unit mismatch instead of guessing', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        nutritionProfile: profile({ minerals: { calcium: 353 } }),
      }),
      targets: [target({ unit: 'μg' })],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('UNIT_MISMATCH');
    expect(result.amount).toBeNull();
  });

  it('normalizes mcg/ug/μg spellings', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '海藻粉',
        baseUnit: 'PCS',
        unitDisplayLabel: '平勺',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          minerals: { iodine: 450 },
        }),
      }),
      targets: [
        target({ fieldPath: 'minerals.iodine', label: '碘', unit: 'ug', targetValuePerKg: 660 }),
      ],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('OK');
    expect(result.amount).toBeCloseTo(1.4667, 3);
  });

  it('does not convert 亿CFU to CFU', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        name: '益生菌',
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          customItems: [
            { name: '益生菌', value: 100, unit: '亿CFU', rawBasisType: 'PER_SERVING' },
          ],
        }),
      }),
      targets: [
        target({ fieldPath: 'custom:益生菌', label: '益生菌', unit: 'CFU', targetValuePerKg: 1 }),
      ],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('UNIT_MISMATCH');
  });

  it('falls back to legacy active_nutrients only when the unit matches', () => {
    const ok = service.computeDosage({
      ingredient: ingredient({
        nutritionProfile: null,
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        properties: { active_nutrients: { 钙: { value: 250, unit: 'mg' } } },
      }),
      targets: [target({ targetValuePerKg: 500 })],
      totalWeightG: 1000,
    });
    expect(ok.status).toBe('OK');
    expect(ok.amount).toBeCloseTo(2, 6);

    const bad = service.computeDosage({
      ingredient: ingredient({
        nutritionProfile: null,
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        properties: {
          active_nutrients: { 'EPA+DHA': { value: 300, unit: 'g' } },
        },
      }),
      targets: [
        target({
          fieldPath: 'derived.epaDha',
          label: 'EPA + DHA',
          unit: 'mg',
          targetValuePerKg: 1000,
        }),
      ],
      totalWeightG: 1000,
    });
    expect(bad.status).toBe('UNIT_MISMATCH');
  });

  it('converts PER_SERVING to grams when servingWeightG is present', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        nutritionProfile: {
          meta: { rawBasisType: 'PER_SERVING', servingWeightG: 5 },
          minerals: { calcium: 500 },
        },
      }),
      targets: [target({ targetValuePerKg: 1000 })],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('OK');
    // 500mg/5g = 100mg/g；1000mg ÷ 100 = 10g
    expect(result.amount).toBeCloseTo(10, 6);
  });

  it('rejects PER_SERVING data on a gram-based ingredient', () => {
    const result = service.computeDosage({
      ingredient: ingredient({
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          minerals: { calcium: 500 },
        }),
      }),
      targets: [target({ targetValuePerKg: 1000 })],
      totalWeightG: 1000,
    });

    expect(result.status).toBe('UNIT_MISMATCH');
  });

  // 2026-11-14：三种"单位对不上"要能分开（界面上原来是同一句"单位与组不一致（g）"）
  it('tells a unit-label mismatch apart from a basis mismatch', () => {
    const unitLabel = service.resolveConcentration(
      ingredient({
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        // 牛磺酸：目录按 g 记，组里写 mg
        nutritionProfile: profile({ aminoAcids: { taurine: 1 } }),
      }),
      {
        fieldPath: 'aminoAcids.taurine',
        label: '牛磺酸',
        unit: 'mg',
        targetValuePerKg: 1,
      },
    );
    expect(unitLabel).toMatchObject({
      status: 'UNIT_MISMATCH',
      actualUnit: 'g',
      reason: 'UNIT_LABEL',
    });

    // 藻油：档案按"每 1 克"标，库存按"粒"计
    const basis = service.resolveConcentration(
      ingredient({
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        nutritionProfile: profile({ fattyAcids: { dha: 400 } }),
      }),
      {
        fieldPath: 'derived.epaDha',
        label: 'EPA + DHA',
        unit: 'mg',
        targetValuePerKg: 1,
      },
    );
    expect(basis).toMatchObject({
      status: 'UNIT_MISMATCH',
      reason: 'BASIS_BASE_MISMATCH',
    });
  });

  it('flags the missing serving weight instead of blaming the unit', () => {
    const resolution = service.resolveConcentration(
      ingredient({
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        nutritionProfile: profile({
          meta: { rawBasisType: 'PER_SERVING' },
          minerals: { calcium: 500 },
        }),
      }),
      {
        fieldPath: 'minerals.calcium',
        label: '钙',
        unit: 'mg',
        targetValuePerKg: 1000,
      },
    );

    expect(resolution).toMatchObject({
      status: 'UNIT_MISMATCH',
      reason: 'MISSING_SERVING_WEIGHT',
    });
  });

  it('returns NO_TARGETS when the recipe has no supplement targets', () => {
    const result = service.computeDosage({
      ingredient: ingredient(),
      targets: [],
      totalWeightG: 1000,
    });


    expect(result.status).toBe('NO_TARGETS');
    expect(result.amount).toBeNull();
  });

  it('rejects a non-positive batch weight', () => {
    expect(() =>
      service.computeDosage({
        ingredient: ingredient(),
        targets: [target()],
        totalWeightG: 0,
      }),
    ).toThrow(BadRequestException);
  });

  it('converts algae oil to fish oil by combined derived.epaDha total (15 caps instead of 25)', () => {
    const targetService = new SupplementTargetService({} as any);
    const algaeProfile = profile({
      meta: {
        rawBasisType: 'PER_1_ML',
        amountUnitLabel: 'ml',
        servingUnitLabel: 'ml',
      },
      fattyAcids: { epa: 142.5, dha: 287.5 },
    });

    // 王小白·牛里脊紫薯餐：食材净重 930g，藻油 3.9ml → EPA+DHA = 1803.23 mg/kg
    const computedTargets = targetService.computeTargets(
      algaeProfile as any,
      [{ fieldPath: 'derived.epaDha', label: 'EPA + DHA', unit: 'mg' }],
      3.9,
      930,
    );
    expect(computedTargets).toEqual([
      {
        fieldPath: 'derived.epaDha',
        label: 'EPA + DHA',
        unit: 'mg',
        targetValuePerKg: 1803.23,
      },
    ]);

    const fishOil = ingredient({
      name: '鱼油',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      nutritionProfile: profile({
        meta: {
          rawBasisType: 'PER_SERVING',
          amountUnitLabel: '粒',
          servingUnitLabel: '粒',
        },
        fattyAcids: { epa: 180, dha: 120 },
      }),
    });

    const dosage = service.computeDosage({
      ingredient: fishOil,
      targets: computedTargets,
      totalWeightG: 2408,
    });

    expect(dosage.status).toBe('OK');
    expect(dosage.amount).toBeCloseTo(14.4739, 3);
    expect(roundUpPackAmount(dosage.amount as number, dosage.unit, true)).toBe(15);
  });

  it('coalesces legacy split EPA + DHA targets into combined derived.epaDha (8 caps instead of 15 for high-EPA algal oil)', () => {
    const algalOil = ingredient({
      name: '藻油',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      nutritionProfile: profile({
        meta: {
          rawBasisType: 'PER_SERVING',
          amountUnitLabel: '粒',
          servingUnitLabel: '粒',
        },
        fattyAcids: { epa: 400, dha: 200 },
      }),
    });

    // 旧订单快照里保留了拆分的 EPA + DHA 目标（总计 1803.23 mg/kg）
    const dosage = service.computeDosage({
      ingredient: algalOil,
      targets: [
        target({
          fieldPath: 'fattyAcids.epa',
          label: 'EPA',
          unit: 'mg',
          targetValuePerKg: 597.58,
        }),
        target({
          fieldPath: 'fattyAcids.dha',
          label: 'DHA',
          unit: 'mg',
          targetValuePerKg: 1205.65,
        }),
      ],
      totalWeightG: 2408,
    });

    expect(dosage.status).toBe('OK');
    // 2.408 × 1803.23 = 4342.17784 mg；每粒 600 mg → 7.23696 粒 → 向上取整 8 粒（不再按 DHA 单项算成 15 粒）
    expect(dosage.amount).toBeCloseTo(7.237, 3);
    expect(roundUpPackAmount(dosage.amount as number, dosage.unit, true)).toBe(8);
    expect(dosage.targets).toEqual([
      {
        fieldPath: 'derived.epaDha',
        label: 'EPA + DHA',
        unit: 'mg',
        targetValuePerKg: 1803.23,
      },
    ]);
  });

  it('preserves single DHA-only clinical target without merging into derived.epaDha', () => {
    const algalOil = ingredient({
      name: '藻油',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      nutritionProfile: profile({
        meta: { rawBasisType: 'PER_SERVING' },
        fattyAcids: { epa: 400, dha: 200 },
      }),
    });

    const dosage = service.computeDosage({
      ingredient: algalOil,
      targets: [
        target({
          fieldPath: 'fattyAcids.dha',
          label: 'DHA',
          unit: 'mg',
          targetValuePerKg: 1000,
        }),
      ],
      totalWeightG: 1000,
    });

    expect(dosage.status).toBe('OK');
    // 单项 DHA 约束：1000 / 200 = 5 粒，不被合并
    expect(dosage.amount).toBeCloseTo(5, 6);
    expect(dosage.targets[0].fieldPath).toBe('fattyAcids.dha');
  });

  it('sums legacy active_nutrients EPA + DHA when profile is missing', () => {
    const legacyFishOil = ingredient({
      name: '旧档鱼油',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      nutritionProfile: null,
      properties: {
        active_nutrients: {
          EPA: { value: 180, unit: 'mg' },
          DHA: { value: 120, unit: 'mg' },
        },
      },
    });

    const dosage = service.computeDosage({
      ingredient: legacyFishOil,
      targets: [
        target({ fieldPath: 'fattyAcids.epa', label: 'EPA', unit: 'mg', targetValuePerKg: 300 }),
        target({ fieldPath: 'fattyAcids.dha', label: 'DHA', unit: 'mg', targetValuePerKg: 600 }),
      ],
      totalWeightG: 1000,
    });

    expect(dosage.status).toBe('OK');
    // 合计 900 mg ÷ (180 + 120) mg/粒 = 3 粒
    expect(dosage.amount).toBeCloseTo(3, 6);
  });

  it('converts mass units (g <-> mg) for custom targets, enforces unit presence, and outputs g when PER_SERVING converted on baseUnit=G', () => {
    const powder = ingredient({
      name: '软骨素粉',
      baseUnit: 'G',
      unitDisplayLabel: '勺',
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING', servingWeightG: 4 },
        customItems: [
          {
            name: '硫酸软骨素',
            value: 0.4, // 0.4g = 400mg / 4g = 100mg/g
            unit: 'g',
            rawBasisType: 'PER_SERVING',
          },
        ],
      },
    });

    const dosage = service.computeDosage({
      ingredient: powder,
      targets: [
        target({
          fieldPath: 'custom:硫酸软骨素',
          label: '硫酸软骨素',
          unit: 'mg',
          targetValuePerKg: 500,
        }),
      ],
      totalWeightG: 1000,
    });
    expect(dosage.status).toBe('OK');
    expect(dosage.amount).toBeCloseTo(5, 6);
    expect(dosage.unit).toBe('g');

    // 空单位 customItem 必须拦截，不得跳过校验
    const missingUnitPowder = ingredient({
      name: '无单位软骨素粉',
      baseUnit: 'G',
      unitDisplayLabel: 'g',
      nutritionProfile: {
        meta: { rawBasisType: 'PER_1_G' },
        customItems: [{ name: '硫酸软骨素', value: 100, unit: '' }],
      },
    });
    const bad = service.computeDosage({
      ingredient: missingUnitPowder,
      targets: [
        target({
          fieldPath: 'custom:硫酸软骨素',
          label: '硫酸软骨素',
          unit: 'mg',
          targetValuePerKg: 500,
        }),
      ],
      totalWeightG: 1000,
    });
    expect(bad.status).toBe('UNIT_MISMATCH');
  });
});
