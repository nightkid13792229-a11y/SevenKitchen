import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';
import type { PrismaService } from '../../../src/infrastructure/prisma.service';

function makeBaseTargets(): FediafAssessmentTarget[] {
  return [
    {
      nutrientKey: 'fat',
      label: '粗脂肪',
      category: 'MACRO',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'g',
      minValue: 13.75,
      maxValue: null,
      fieldPaths: ['macros.crudeFat'],
    },
    {
      nutrientKey: 'fat',
      label: '粗脂肪',
      category: 'MACRO',
      expressionBasis: 'PER_100G_DRY_MATTER',
      unit: 'g',
      minValue: 5.5,
      maxValue: null,
      fieldPaths: ['macros.crudeFat'],
    },
    {
      nutrientKey: 'sodium',
      label: '钠',
      category: 'MINERAL',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'g',
      minValue: 0.25,
      maxValue: null,
      fieldPaths: ['minerals.sodium'],
    },
  ];
}

describe('workingTargets retirement (Step 3: unified onto clinicalPlanJson / formal plan)', () => {
  function createService(sessionRow: Record<string, unknown> | null) {
    const prisma = {
      recipeDesignAgentSession: {
        findFirst: jest.fn().mockResolvedValue(sessionRow),
      },
    } as unknown as PrismaService;
    const targetProvider = {
      getTargets: jest.fn().mockResolvedValue(makeBaseTargets()),
    };
    return new RecipeDesignerService(
      prisma,
      targetProvider as any,
      {} as any,
    );
  }

  it('ignores legacy workingTargets in both DESIGN and PUBLISH_REPORT modes while preserving confirmed formal plan', async () => {
    const service = createService({
      phase: 'DESIGN',
      planConfirmedAt: new Date('2026-12-08T00:00:00Z'),
      plan: {
        summary: '低钠护心方案',
        constraints: [
          {
            key: 'sodium',
            label: '钠',
            min: null,
            max: 1.5,
            unit: 'PER_1000_KCAL',
            basis: '限制钠摄入',
            source: 'SACN5',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      workingTargets: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '旧临时调整目标',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    for (const mode of ['DESIGN', 'PUBLISH_REPORT'] as const) {
      const targets = await service.resolveEffectiveTargetsForDraft(
        'draft-1',
        makeBaseTargets(),
        { mode },
      );

      const sodium = targets.find((t) => t.nutrientKey === 'sodium');
      const fat = targets.find((t) => t.nutrientKey === 'fat');

      expect(sodium).toMatchObject({
        nutrientKey: 'sodium',
        overriddenByPlan: true,
        overrideSource: 'PLAN',
        maxValue: 1.5,
      });
      expect(fat?.overriddenByPlan).toBeUndefined();
      expect(fat?.maxValue).toBeNull();
    }
  });
});
