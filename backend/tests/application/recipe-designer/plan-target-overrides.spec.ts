import {
  buildCompactAssessmentBaselineSummary,
  buildPlanTargetOverrides,
} from '../../../src/application/recipe-designer/clinical-plan/plan-target-overrides';
import type { AgentNutritionPlan } from '../../../src/application/recipe-designer/clinical-plan/clinical-plan.types';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

function target(
  nutrientKey: string,
  minValue: number | null,
  maxValue: number | null,
  expressionBasis: 'PER_100G_DRY_MATTER' | 'PER_1000_KCAL_ME',
  unit = 'g',
): FediafAssessmentTarget {
  return {
    nutrientKey,
    label: nutrientKey,
    category: 'MACRO',
    expressionBasis,
    unit,
    minValue,
    maxValue,
    fieldPaths: [],
  };
}

function plan(
  constraints: AgentNutritionPlan['constraints'],
): AgentNutritionPlan {
  return { summary: 'x', constraints, nonNutrient: [] };
}

describe('plan target overrides', () => {
  it('keeps the baseline minimum when the plan only sets a maximum', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'fat',
          label: '脂肪',
          min: null,
          max: 10,
          unit: 'PERCENT_DM',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('fat', 5.5, 25, 'PER_100G_DRY_MATTER')],
    );

    expect(result.overrides[0]).toMatchObject({
      nutrientKey: 'fat',
      basis: 'DM',
      minValue: 5.5,
      maxValue: 10,
    });
  });

  it('converts per-MJ to per-1000-kcal', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'sodium',
          label: '钠',
          min: null,
          max: 1,
          unit: 'PER_MJ',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('sodium', 0.25, 3.75, 'PER_1000_KCAL_ME')],
    );

    expect(result.overrides[0]?.maxValue).toBeCloseTo(4.1839, 3);
  });

  it('reports unsupported units instead of dropping them silently', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'fat',
          label: '脂肪',
          min: null,
          max: 500,
          unit: 'MG_PER_DAY',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('fat', 5.5, 25, 'PER_100G_DRY_MATTER')],
    );

    expect(result.overrides).toHaveLength(0);
    expect(result.unsupported[0]?.key).toBe('fat');
  });

  it('keeps a mg target in mg and does not convert the baseline side', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'zinc',
          label: '锌',
          min: 15,
          max: null,
          unit: 'PER_1000_KCAL',
          nutrientUnit: 'mg',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('zinc', 10, 40, 'PER_1000_KCAL_ME', 'mg')],
    );

    expect(result.overrides[0]).toMatchObject({
      nutrientKey: 'zinc',
      unit: 'mg',
      minValue: 15,
      maxValue: 40,
    });
  });

  it('converts a g plan value into a mg target', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'zinc',
          label: '锌',
          min: 0.015,
          max: null,
          unit: 'PER_1000_KCAL',
          nutrientUnit: 'g',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('zinc', 10, 40, 'PER_1000_KCAL_ME', 'mg')],
    );

    expect(result.overrides[0]?.minValue).toBeCloseTo(15, 8);
    expect(result.overrides[0]?.unit).toBe('mg');
  });

  it('reports a non-convertible unit instead of silently using the raw value', () => {
    const result = buildPlanTargetOverrides(
      plan([
        {
          key: 'vitaminD',
          label: '维生素 D',
          min: 10,
          max: null,
          unit: 'PER_1000_KCAL',
          nutrientUnit: 'mg',
          basis: '',
          source: 'plan',
          hard: true,
        },
      ]),
      [target('vitaminD', 500, 800, 'PER_1000_KCAL_ME', 'IU')],
    );

    expect(result.overrides).toHaveLength(0);
    expect(result.unsupported[0]?.reason).toContain('不能换算');
  });

  it('gives a clear non-blocking epaDha hint when plan uses standalone epa or dha, and summarizes live assessment baselines & EU legal maxes in per-kg DM', () => {
    const targets: FediafAssessmentTarget[] = [
      {
        ...target('epaDha', 0.05, null, 'PER_100G_DRY_MATTER', 'g'),
        label: 'EPA+DHA',
      },
      {
        ...target('zinc', 8.34, 22.7, 'PER_100G_DRY_MATTER', 'mg'),
        label: '锌',
        maxType: 'LEGAL_MAX',
        maxValueLabel: '欧盟法定上限',
      },
      {
        ...target('copper', 0.83, 2.8, 'PER_100G_DRY_MATTER', 'mg'),
        label: '铜',
        maxType: 'LEGAL_MAX',
      },
    ];

    const epaRes = buildPlanTargetOverrides(
      plan([
        {
          key: 'epa',
          label: 'EPA',
          min: 0.4,
          max: null,
          unit: 'PERCENT_DM',
          basis: '',
          source: 'SACN5',
          hard: true,
        },
      ]),
      targets,
    );
    expect(epaRes.overrides).toHaveLength(0);
    expect(epaRes.unsupported[0]?.key).toBe('epa');
    expect(epaRes.unsupported[0]?.reason).toContain('epaDha');

    const summary = buildCompactAssessmentBaselineSummary(
      targets,
      'ADULT_MER_95',
    );
    expect(summary.scenario).toBe('ADULT_MER_95');
    expect(summary.evaluableKeys).toEqual(
      expect.arrayContaining(['epaDha', 'zinc', 'copper']),
    );
    expect(summary.legalMaxPerKgDm).toMatchObject({
      zinc: '227 mg/kg DM',
      copper: '28 mg/kg DM',
    });
  });

  it('converts PER_KG_DM to PER_100G_DRY_MATTER with 0.1 factor (100-200 mg/kg DM -> 10-20 mg/100g DM)', () => {
    const res = buildPlanTargetOverrides(
      plan([
        {
          key: 'zinc',
          label: '锌',
          min: 100,
          max: 200,
          unit: 'PER_KG_DM',
          nutrientUnit: 'mg',
          basis: '',
          source: 'SACN5',
          hard: true,
        },
      ]),
      [
        {
          nutrientKey: 'zinc',
          label: '锌',
          category: 'MINERAL',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'mg',
          minValue: 7.2,
          maxValue: 22.7,
          fieldPaths: ['minerals.zinc'],
        },
      ],
    );
    expect(res.overrides[0]).toMatchObject({
      nutrientKey: 'zinc',
      basis: 'DM',
      minValue: 10,
      maxValue: 20,
      unit: 'mg',
      rawDryMatterLabel: '100–200 mg/kg DM',
    });
  });

  it('keeps read-time backwards compatibility for legacy persisted PERCENT_DM + mg rows without throwing', () => {
    const res = buildPlanTargetOverrides(
      plan([
        {
          key: 'copper',
          label: '铜',
          min: null,
          max: 0.6,
          unit: 'PERCENT_DM',
          nutrientUnit: 'mg',
          basis: '',
          source: 'SACN5',
          hard: true,
        },
      ]),
      [
        {
          nutrientKey: 'copper',
          label: '铜',
          category: 'MINERAL',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'mg',
          minValue: 0.72,
          maxValue: 2.8,
          fieldPaths: ['minerals.copper'],
        },
      ],
    );
    expect(res.overrides[0]).toMatchObject({
      nutrientKey: 'copper',
      basis: 'DM',
      maxValue: 0.6,
      unit: 'mg',
    });
  });

  it('matches underscore and camelCase nutrient keys like linoleic_acid and crude_protein', () => {
    const res = buildPlanTargetOverrides(
      plan([
        {
          key: 'linoleic_acid',
          label: '亚油酸',
          min: 1.5,
          max: null,
          unit: 'PERCENT_DM',
          nutrientUnit: 'g',
          basis: '',
          source: 'FEDIAF',
          hard: true,
        },
        {
          key: 'crude_protein',
          label: '粗蛋白',
          min: 22,
          max: null,
          unit: 'PERCENT_DM',
          nutrientUnit: 'g',
          basis: '',
          source: 'FEDIAF',
          hard: true,
        },
      ]),
      [
        {
          nutrientKey: 'linoleicAcid',
          label: '亚油酸',
          category: 'FATTY_ACID',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'g',
          minValue: 1.32,
          maxValue: null,
          fieldPaths: ['fattyAcids.linoleicAcid'],
        },
        {
          nutrientKey: 'crudeProtein',
          label: '粗蛋白',
          category: 'MACRO',
          expressionBasis: 'PER_100G_DRY_MATTER',
          unit: 'g',
          minValue: 18,
          maxValue: null,
          fieldPaths: ['macros.crudeProtein'],
        },
      ],
    );
    expect(res.overrides).toHaveLength(2);
    expect(res.overrides[0]).toMatchObject({ nutrientKey: 'linoleicAcid', minValue: 1.5 });
    expect(res.overrides[1]).toMatchObject({ nutrientKey: 'crudeProtein', minValue: 22 });
  });
});
