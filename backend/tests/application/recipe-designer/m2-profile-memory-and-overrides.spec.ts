import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import { buildDogDesignInsight } from '../../../src/domain/recipe-designer/dog-design-insight';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

describe('M2 profile memory, full-chain clinical overrides & dog insight enrichment', () => {
  it('prioritizes remembered nutritionFoodId and marks DEFAULT_NEW vs HISTORY', async () => {
    const designerMock: any = {
      listIngredientOptions: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'ing-beef',
            name: '牛肉',
            type: 'FOOD',
            nutritionProfiles: [
              { nutritionFoodId: 'nf-beef-raw', name: '牛肉（生）', preparationStateLabel: '生重', isPrimary: true },
              { nutritionFoodId: 'nf-beef-cooked', name: '牛肉（熟）', preparationStateLabel: '熟重', isPrimary: false },
            ],
          },
          {
            id: 'ing-carrot',
            name: '胡萝卜',
            type: 'FOOD',
            nutritionProfiles: [
              { nutritionFoodId: 'nf-carrot-raw', name: '胡萝卜（生）', preparationStateLabel: '生重', isPrimary: true },
            ],
          },
        ],
        total: 2,
      }),
      getIngredientProfileHistoryMap: jest.fn().mockResolvedValue(
        new Map([['ing-beef', 'nf-beef-cooked']]),
      ),
    };

    const port = new RecipeDraftPort(designerMock, {} as any, 'draft-1', 'ORDER');
    const results = await port.findFoods({ search: '牛' });

    const beef = results.find((r) => r.ingredientId === 'ing-beef');
    expect(beef?.nutritionFoodId).toBe('nf-beef-cooked');
    expect(beef?.profileMemorySource).toBe('HISTORY');

    const carrot = results.find((r) => r.ingredientId === 'ing-carrot');
    expect(carrot?.nutritionFoodId).toBe('nf-carrot-raw');
    expect(carrot?.profileMemorySource).toBe('DEFAULT_NEW');
  });

  it('resolves clinical plan overrides onto FEDIAF targets and propagates to assessment & report rows', async () => {
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.logger = { warn: jest.fn() };
    service.prisma = {
      recipeDesignAgentSession: {
        findFirst: jest.fn().mockResolvedValue({
          planConfirmedAt: new Date('2026-12-01T00:00:00Z'),
          phase: 'DESIGN',
          plan: {
            summary: '胰腺炎低脂方案',
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 12,
                unit: 'PERCENT_DM',
                basis: '胰腺炎急性期低脂',
                source: 'SACN5',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
        }),
      },
    };

    const baseTargets: FediafAssessmentTarget[] = [
      {
        nutrientKey: 'fat',
        label: '粗脂肪',
        category: 'MACRO',
        expressionBasis: 'PER_100G_DRY_MATTER',
        unit: 'g',
        minValue: 5.5,
        maxValue: 30,
        fieldPaths: ['macros.crudeFat'],
      },
    ];

    const effective = await service.resolveEffectiveTargetsForDraft('draft-1', baseTargets);
    expect(effective[0]).toMatchObject({
      nutrientKey: 'fat',
      minValue: 5.5,
      maxValue: 12,
      overriddenByPlan: true,
      baseMinValue: 5.5,
      baseMaxValue: 30,
      planSource: 'SACN5',
      planBasis: '胰腺炎急性期低脂',
    });

    const assessment = assessRecipeDraft({
      scenario: 'ADULT_MER_95',
      targets: effective,
      items: [
        {
          id: 'i1',
          name: '鸡胸肉',
          weightG: 100,
          nutritionProfile: {
            meta: { rawBasisType: 'PER_100_G' },
            macros: {
              moisture: 70,
              crudeProtein: 22,
              crudeFat: 5,
              fiber: 0,
              ash: 1,
            },
          } as any,
        },
      ],
    });
    const fatGroup = assessment.groupedEntries.find((e) => e.nutrientKey === 'fat');
    expect(fatGroup?.overriddenByPlan).toBe(true);
    expect(fatGroup?.baseMaxValue).toBe(30);
    expect(fatGroup?.maxValue).toBe(12);
    expect(fatGroup?.status).toBe('EXCESS');

    const reportRow = service.buildPublishedNutrientReportRow(fatGroup);
    expect(reportRow.overriddenByPlan).toBe(true);
    expect(reportRow.baseMaxLabel).toBe('30');
    expect(reportRow.planSource).toBe('SACN5');
  });

  it('builds 5-record medical/checkup timelines and attaches activeNutritionPlan in dog insight', () => {
    const medicalRecords = Array.from({ length: 6 }, (_, i) => ({
      visitDate: `2026-10-0${i + 1}T00:00:00Z`,
      diagnosis: `诊断 ${i + 1}`,
      status: 'CONFIRMED',
      attachments: [],
    }));
    const checkupRecords = Array.from({ length: 6 }, (_, i) => ({
      checkupDate: `2026-11-0${i + 1}T00:00:00Z`,
      checkupType: 'BLOOD',
      findings: `体检结论 ${i + 1}`,
      attachments: [],
    }));

    const insight = buildDogDesignInsight({
      dog: { id: 'dog-1', name: '豆豆', ownerId: 'owner-1', currentWeightKg: 10 },
      seriesList: [],
      orderItems: [],
      lifeStageLabel: '成年期',
      medicalRecords,
      checkupRecords,
      activeNutritionPlan: {
        summary: '低脂护胰',
        constraints: [],
        nonNutrient: [],
        confirmedAt: '2026-12-01T00:00:00Z',
      },
    });

    expect(insight.medicalRecords).toHaveLength(5);
    expect(insight.medicalRecords?.[0]?.diagnosis).toBe('诊断 6');
    expect(insight.checkupRecords).toHaveLength(5);
    expect(insight.checkupRecords?.[0]?.findings).toBe('体检结论 6');
    expect(insight.activeNutritionPlan?.summary).toBe('低脂护胰');
  });
});
