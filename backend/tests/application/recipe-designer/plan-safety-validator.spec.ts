import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { validatePlanConstraintsAgainstFediaf } from '../../../src/application/recipe-designer/agent/plan-safety-validator';
import type { AgentPlanConstraint } from '../../../src/application/recipe-designer/agent/propose-plan';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

function makeBaseTargets(): FediafAssessmentTarget[] {
  return [
    {
      nutrientKey: 'copper',
      label: '铜',
      category: 'MINERAL',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'mg',
      minValue: 1.8,
      maxValue: null,
      maxType: 'UNSPECIFIED',
      fieldPaths: ['minerals.copper'],
    },
    {
      nutrientKey: 'copper',
      label: '铜',
      category: 'MINERAL',
      expressionBasis: 'PER_100G_DRY_MATTER',
      unit: 'mg',
      minValue: 0.72,
      maxValue: 2.8,
      maxType: 'LEGAL_MAX',
      fieldPaths: ['minerals.copper'],
    },
    {
      nutrientKey: 'zinc',
      label: '锌',
      category: 'MINERAL',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'mg',
      minValue: 18,
      maxValue: null,
      maxType: 'UNSPECIFIED',
      fieldPaths: ['minerals.zinc'],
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
      fieldPaths: ['minerals.zinc'],
    },
    {
      nutrientKey: 'linoleicAcid',
      label: '亚油酸',
      category: 'FATTY_ACID',
      expressionBasis: 'PER_100G_DRY_MATTER',
      unit: 'g',
      minValue: 1.32,
      maxValue: null,
      maxType: 'UNSPECIFIED',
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
      maxType: 'UNSPECIFIED',
      fieldPaths: ['macros.crudeProtein'],
    },
    {
      nutrientKey: 'phosphorus',
      label: '磷',
      category: 'MINERAL',
      expressionBasis: 'PER_100G_DRY_MATTER',
      unit: 'g',
      minValue: 0.4,
      maxValue: 1.6,
      maxType: 'NUTRITIONAL_MAX',
      fieldPaths: ['minerals.phosphorus'],
    },
    {
      nutrientKey: 'sodium',
      label: '钠',
      category: 'MINERAL',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'g',
      minValue: 0.25,
      maxValue: 3.75,
      maxType: 'REFERENCE_MAX',
      fieldPaths: ['minerals.sodium'],
    },
    {
      nutrientKey: 'calciumPhosphorusRatio',
      label: '钙磷比',
      category: 'RATIO',
      expressionBasis: 'RATIO',
      unit: 'ratio',
      minValue: 1,
      maxValue: 1.6,
      maxType: 'NUTRITIONAL_MAX',
      fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
      calculation: 'RATIO',
    },
    {
      nutrientKey: 'calcium',
      label: '钙',
      category: 'MINERAL',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'g',
      minValue: 2.5,
      maxValue: 4.5,
      maxType: 'NUTRITIONAL_MAX',
      fieldPaths: ['minerals.calcium'],
    },
  ];
}

function constraint(
  overrides: Partial<AgentPlanConstraint>,
): AgentPlanConstraint {
  return {
    key: 'fat',
    label: '粗脂肪',
    min: null,
    max: null,
    unit: 'PERCENT_DM',
    basis: '',
    source: 'SACN5',
    hard: true,
    ...overrides,
  };
}

describe('plan-safety-validator', () => {
  const baseTargets = makeBaseTargets();

  it('blocks copper > 28 mg/kg DM and zinc > 227 mg/kg DM (EU LEGAL_MAX) in both CATALOG and ORDER even if USER_SPECIFIED', () => {
    for (const flow of ['CATALOG', 'ORDER'] as const) {
      expect(() =>
        validatePlanConstraintsAgainstFediaf({
          flow,
          baseTargets,
          constraints: [
            constraint({
              key: 'copper',
              label: '铜',
              min: 7,
              max: 200,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
              sourceType: 'USER_SPECIFIED',
            }),
          ],
        }),
      ).toThrow(/欧盟法定上限/);

      expect(() =>
        validatePlanConstraintsAgainstFediaf({
          flow,
          baseTargets,
          constraints: [
            constraint({
              key: 'zinc',
              label: '锌',
              min: 100,
              max: 1000,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
            }),
          ],
        }),
      ).toThrow(/欧盟法定上限/);
    }
  });

  it('blocks unbounded lower-bound regression (min < FEDIAF min with max === null)', () => {
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        flow: 'CATALOG',
        baseTargets,
        constraints: [
          constraint({
            key: 'linoleic_acid',
            label: '亚油酸',
            min: 1.0,
            max: null,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
          }),
        ],
      }),
    ).toThrow(/最低|下限/);
  });

  it('allows bounded clinical restriction ranges (CKD protein 14-20% DM, phosphorus 0.20-0.50% DM) and returns warning', () => {
    const result = validatePlanConstraintsAgainstFediaf({
      flow: 'ORDER',
      baseTargets,
      constraints: [
        constraint({
          key: 'protein',
          label: '粗蛋白',
          min: 14,
          max: 20,
          unit: 'PERCENT_DM',
          nutrientUnit: 'g',
        }),
        constraint({
          key: 'phosphorus',
          label: '磷',
          min: 0.2,
          max: 0.5,
          unit: 'PERCENT_DM',
          nutrientUnit: 'g',
        }),
      ],
    });
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0].message).toContain('下限低于');
  });

  it('allows REFERENCE_MAX (sodium Footnote c 3.75 g/1000kcal) without hard block', () => {
    const result = validatePlanConstraintsAgainstFediaf({
      flow: 'CATALOG',
      baseTargets,
      constraints: [
        constraint({
          key: 'sodium',
          label: '钠',
          min: 0.3,
          max: 4.5,
          unit: 'PER_1000_KCAL',
          nutrientUnit: 'g',
        }),
      ],
    });
    expect(result.warnings).toEqual([]);
  });

  it('allows LATE_GROWTH small-breed official Ca:P 1.8 and calcium 2.00 g/1000kcal in ORDER, and USER_SPECIFIED override on NUTRITIONAL_MAX', () => {
    const res = validatePlanConstraintsAgainstFediaf({
      flow: 'ORDER',
      scenario: 'LATE_GROWTH',
      baseTargets,
      constraints: [
        constraint({
          key: 'ca_p_ratio',
          label: '钙磷比',
          min: 1.0,
          max: 1.8,
          unit: 'OTHER',
        }),
        constraint({
          key: 'calcium',
          label: '钙',
          min: 2.0,
          max: 4.5,
          unit: 'PER_1000_KCAL',
          nutrientUnit: 'g',
        }),
        constraint({
          key: 'phosphorus',
          label: '磷',
          min: 0.5,
          max: 1.8,
          unit: 'PERCENT_DM',
          nutrientUnit: 'g',
          sourceType: 'USER_SPECIFIED',
        }),
      ],
    });
    expect(res.warnings).toEqual([]);

    // In CATALOG, NUTRITIONAL_MAX loosening must still be blocked
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        flow: 'CATALOG',
        scenario: 'LATE_GROWTH',
        baseTargets,
        constraints: [
          constraint({
            key: 'phosphorus',
            label: '磷',
            min: 0.5,
            max: 1.8,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
            sourceType: 'USER_SPECIFIED',
          }),
        ],
      }),
    ).toThrow(/营养上限/);
  });

  it('blocks energy-basis (PER_1000_KCAL) copper/zinc upper bound that exceeds DM-only LEGAL_MAX at 400 kcal/100g DM', () => {
    // Copper EU LEGAL_MAX = 2.8 mg/100g DM = 7.0 mg/1000kcal at 400 kcal/100g DM
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        flow: 'CATALOG',
        baseTargets,
        constraints: [
          constraint({
            key: 'copper',
            label: '铜',
            min: 2.0,
            max: 50,
            unit: 'PER_1000_KCAL',
            nutrientUnit: 'mg',
          }),
        ],
      }),
    ).toThrow(/欧盟法定上限/);
  });

  it('hooks safety validator into executeTool(propose_plan / revise_plan / record_working_targets) and attaches safetyWarning', async () => {
    const port = {
      designMode: 'ORDER',
      getAssessmentTargets: jest.fn().mockResolvedValue(baseTargets),
      getDraftScenario: jest.fn().mockResolvedValue('ADULT_MER_110'),
    } as any;
    const ctx = {
      port,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    };

    const blocked = await executeTool(
      'propose_plan',
      {
        summary: '超标铜测试',
        constraints: [
          {
            key: 'copper',
            label: '铜',
            min: 7,
            max: 200,
            unit: 'PER_KG_DM',
            nutrientUnit: 'mg',
            source: 'SACN5',
            hard: true,
          },
        ],
      },
      ctx,
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error?.message).toMatch(/欧盟法定上限/);

    const ckdAllowed = await executeTool(
      'propose_plan',
      {
        summary: 'CKD 限蛋白与限磷',
        constraints: [
          {
            key: 'protein',
            label: '粗蛋白',
            min: 14,
            max: 20,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
            source: 'SACN5',
            hard: true,
          },
        ],
      },
      ctx,
    );
    expect(ckdAllowed.ok).toBe(true);
    expect((ckdAllowed.data as any).constraints[0].safetyWarning).toContain('下限低于');

    const workingBlocked = await executeTool(
      'record_working_targets',
      {
        targets: [
          {
            key: 'linoleic_acid',
            label: '亚油酸',
            min: 1.0,
            max: null,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
          },
        ],
      },
      { ...ctx, port: { ...port, designMode: 'CATALOG' }, workingTargets: [] },
    );
    expect(workingBlocked.ok).toBe(false);
    expect(workingBlocked.error?.message).toMatch(/最低/);
  });

  it('validates real PrismaFediafTargetProvider calciumPhosphorusRatio targets (calculation=RATIO, expressionBasis=PER_100G_DRY_MATTER)', () => {
    const realRatioTarget = {
      nutrientKey: 'calciumPhosphorusRatio',
      label: '钙磷比',
      category: 'MINERAL' as const,
      unit: 'ratio',
      expressionBasis: 'PER_100G_DRY_MATTER' as const,
      calculation: 'RATIO' as const,
      minValue: 1,
      maxValue: 2,
      maxType: 'NUTRITIONAL_MAX' as const,
      fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
    };

    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        constraints: [
          {
            key: 'ca_p_ratio',
            label: '钙磷比',
            min: 1.0,
            max: 3.0,
            unit: 'OTHER',
            source: 'Custom',
            basis: '放宽测试',
            hard: true,
          },
        ],
        baseTargets: [realRatioTarget as any],
        flow: 'CATALOG',
        scenario: 'ADULT_MER_110',
      }),
    ).toThrow(/FEDIAF 正式营养上限/);

    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        constraints: [
          {
            key: 'ca_p_ratio',
            label: '钙磷比',
            min: 1.0,
            max: 1.5,
            unit: 'PERCENT_DM',
            nutrientUnit: ':1',
            source: 'FEDIAF 2025',
            basis: '正常范围',
            hard: true,
          },
        ],
        baseTargets: [realRatioTarget as any],
        flow: 'CATALOG',
        scenario: 'ADULT_MER_110',
      }),
    ).not.toThrow();
  });

  it('rejects single-sided high min (max=null) exceeding LEGAL_MAX, DM-only 400 kcal LEGAL_MAX, or CATALOG NUTRITIONAL_MAX', () => {
    // 1. DM LEGAL_MAX: copper min=100 mg/kg DM (> 28 mg/kg DM) with max=null
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        constraints: [
          {
            key: 'copper',
            label: '铜',
            min: 100,
            max: null,
            unit: 'PER_KG_DM',
            nutrientUnit: 'mg',
            source: 'Custom',
            basis: '单侧超高下限',
            hard: true,
          },
        ],
        baseTargets: [
          {
            nutrientKey: 'copper',
            label: '铜',
            category: 'MINERAL',
            unit: 'mg',
            expressionBasis: 'PER_100G_DRY_MATTER',
            minValue: 0.72,
            maxValue: 2.8,
            maxType: 'LEGAL_MAX',
            fieldPaths: ['minerals.copper'],
          },
        ],
        flow: 'CATALOG',
        scenario: 'ADULT_MER_110',
      }),
    ).toThrow(/欧盟法定上限/);

    // 2. Energy basis against DM-only LEGAL_MAX (400 kcal/100g DM -> 20 mg/1000kcal = 8 mg/100g DM > 2.8)
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        constraints: [
          {
            key: 'copper',
            label: '铜',
            min: 20,
            max: null,
            unit: 'PER_1000_KCAL',
            nutrientUnit: 'mg',
            source: 'Custom',
            basis: '能量口径单侧超高下限',
            hard: true,
          },
        ],
        baseTargets: [
          {
            nutrientKey: 'copper',
            label: '铜',
            category: 'MINERAL',
            unit: 'mg',
            expressionBasis: 'PER_100G_DRY_MATTER',
            minValue: 0.72,
            maxValue: 2.8,
            maxType: 'LEGAL_MAX',
            fieldPaths: ['minerals.copper'],
          },
          {
            nutrientKey: 'copper',
            label: '铜',
            category: 'MINERAL',
            unit: 'mg',
            expressionBasis: 'PER_1000_KCAL_ME',
            minValue: 1.8,
            maxValue: null,
            fieldPaths: ['minerals.copper'],
          },
        ],
        flow: 'CATALOG',
        scenario: 'ADULT_MER_110',
      }),
    ).toThrow(/欧盟法定上限/);

    // 3. CATALOG NUTRITIONAL_MAX: calcium min=3.0% DM (> 2.5% DM) with max=null
    expect(() =>
      validatePlanConstraintsAgainstFediaf({
        constraints: [
          {
            key: 'calcium',
            label: '钙',
            min: 3.0,
            max: null,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
            source: 'Custom',
            basis: '单侧超高钙下限',
            hard: true,
          },
        ],
        baseTargets: [
          {
            nutrientKey: 'calcium',
            label: '钙',
            category: 'MINERAL',
            unit: 'g',
            expressionBasis: 'PER_100G_DRY_MATTER',
            minValue: 0.5,
            maxValue: 2.5,
            maxType: 'NUTRITIONAL_MAX',
            fieldPaths: ['minerals.calcium'],
          },
        ],
        flow: 'CATALOG',
        scenario: 'ADULT_MER_110',
      }),
    ).toThrow(/FEDIAF 正式营养上限/);
  });
});
