import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import * as planTargetOverrides from '../../../src/application/recipe-designer/agent/plan-target-overrides';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import { buildPublishedNutritionDetailedData } from '../../../src/domain/recipe-designer/published-nutrition-report';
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
      nutrientKey: 'protein',
      label: '粗蛋白',
      category: 'MACRO',
      expressionBasis: 'PER_1000_KCAL_ME',
      unit: 'g',
      minValue: 45,
      maxValue: null,
      fieldPaths: ['macros.crudeProtein'],
    },
    {
      nutrientKey: 'protein',
      label: '粗蛋白',
      category: 'MACRO',
      expressionBasis: 'PER_100G_DRY_MATTER',
      unit: 'g',
      minValue: 18,
      maxValue: null,
      fieldPaths: ['macros.crudeProtein'],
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

function makeDraft() {
  return {
    id: 'draft-1',
    name: '藜麦南瓜鸡腿牛肉',
    version: 1,
    contentRevision: 3,
    status: 'DRAFT',
    fediafDogScenario: 'ADULT_MER_110',
    nutritionStandard: 'FEDIAF_2025',
    energyDensityKcalPerKg: 1200,
    totalWeightG: 100,
    targetHealthTags: [],
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    notes: null,
    productionStepsJson: [
      { sortOrder: 1, instruction: '蒸熟混合' },
    ],
    createdBy: 'staff-1',
    seriesId: 'series-1',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    series: {
      id: 'series-1',
      name: '藜麦南瓜鸡腿牛肉',
      referenceDogId: null,
      designMode: 'CATALOG',
    },
    items: [
      {
        id: 'item-1',
        ingredientId: 'ing-1',
        nutritionFoodId: 'nf-1',
        weightG: 100,
        includeInAssessment: true,
        ratioPercent: 100,
        preparationMethod: '蒸熟',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        supplementTargets: null,
        sortOrder: 0,
        ingredient: {
          id: 'ing-1',
          name: '鸡腿肉',
          type: 'FOOD',
          unitDisplayLabel: 'g',
          purchaseUnit: 'g',
          properties: null,
        },
        nutritionFood: {
          id: 'nf-1',
          name: '鸡腿肉',
          displayNameZh: '鸡腿肉',
          nutritionData: {
            meta: { rawBasisType: 'PER_100_G' },
            macros: {
              energyKcal: 160,
              moisture: 70,
              crudeProtein: 18,
              crudeFat: 7.5, // 25% DM -> exceeds 20% DM working target, passes FEDIAF (>=5.5%)
              ash: 1,
              fiber: 0,
            },
            minerals: { sodium: 450 }, // 450mg = 0.45g -> ~3.24 g/1000kcal -> exceeds 2 g/1000kcal if overridden, compliant under FEDIAF (>=0.25)
            vitamins: {},
            fattyAcids: {},
            aminoAcids: {},
            customItems: [],
          },
          mappings: [
            {
              ingredientId: 'ing-1',
              isPrimary: true,
              ingredient: { id: 'ing-1', name: '鸡腿肉', type: 'FOOD' },
            },
          ],
        },
      },
    ],
  } as any;
}

describe('workingTargets isolation (DESIGN vs PUBLISH_REPORT)', () => {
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

  it('builds working target overrides tagged with WORKING_TARGET', () => {
    const fn = (planTargetOverrides as Record<string, unknown>)
      .buildWorkingTargetOverrides as
      | ((constraints: any[], targets: FediafAssessmentTarget[]) => any)
      | undefined;
    expect(typeof fn).toBe('function');

    const resolution = fn!(
      [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '本次调整减脂',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
      makeBaseTargets(),
    );

    expect(resolution.overrides).toHaveLength(1);
    expect(resolution.overrides[0]).toMatchObject({
      nutrientKey: 'fat',
      basis: 'DM',
      minValue: 5.5,
      maxValue: 20,
      overrideSource: 'WORKING_TARGET',
      source: '营养师本次调整指定',
    });
  });

  it('applies workingTargets in DESIGN mode with overrideSource=WORKING_TARGET', async () => {
    const service = createService({
      phase: 'DESIGN',
      plan: null,
      planConfirmedAt: null,
      workingTargets: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '口头指定脂肪 <= 20% DM',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );

    const fat = targets.find((t: FediafAssessmentTarget) => t.nutrientKey === 'fat');
    expect(fat).toMatchObject({
      nutrientKey: 'fat',
      overriddenByPlan: true,
      overrideSource: 'WORKING_TARGET',
      planDryMatterOverride: expect.objectContaining({
        maxValue: 20,
      }),
    });
  });

  it('ignores workingTargets in PUBLISH_REPORT mode while preserving confirmed formal plan with overrideSource=PLAN', async () => {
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
          basis: '本次调整目标',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'PUBLISH_REPORT' },
    );

    const fatEntries = targets.filter(
      (t: FediafAssessmentTarget) => t.nutrientKey === 'fat',
    );
    const sodium = targets.find(
      (t: FediafAssessmentTarget) => t.nutrientKey === 'sodium',
    );
    expect(fatEntries.every((t: FediafAssessmentTarget) => t.overriddenByPlan === undefined)).toBe(true);
    expect(fatEntries.every((t: FediafAssessmentTarget) => t.maxValue === null)).toBe(true);
    expect(sodium).toMatchObject({
      nutrientKey: 'sodium',
      overriddenByPlan: true,
      overrideSource: 'PLAN',
      maxValue: 1.5,
      planSource: 'SACN5',
    });
  });

  it('never leaks workingTargets into buildPublishedNutritionDetailedDataForDraft even when DESIGN assessment is passed', async () => {
    const service = createService({
      phase: 'DESIGN',
      plan: null,
      planConfirmedAt: null,
      workingTargets: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '口头减脂到 20% DM',
          source: '营养师本次调整指定',
          hard: false,
        },
        {
          key: 'sodium',
          label: '钠',
          min: null,
          max: 2,
          unit: 'PER_1000_KCAL',
          basis: '口头限钠',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const draft = makeDraft();
    const designTargets = await (service as any).resolveEffectiveTargetsForDraft(
      draft.id,
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );
    const designAssessment = assessRecipeDraft({
      scenario: 'ADULT_MER_110',
      targets: designTargets,
      items: (service as any).buildAssessmentItems(draft),
    });

    // In DESIGN mode, workingTargets take effect
    const designFat = designAssessment.groupedEntries.find(
      (e) => e.nutrientKey === 'fat',
    );
    expect(designFat?.overriddenByPlan).toBe(true);
    expect((designFat as any)?.overrideSource).toBe('WORKING_TARGET');
    expect(designFat?.status).toBe('EXCESS');

    // In published C-end report (even if caller passes designAssessment), workingTargets must NOT appear
    const detailed = await service.buildPublishedNutritionDetailedDataForDraft(
      draft,
      designAssessment,
    );
    expect(detailed.report?.clinicalAdjustments).toEqual([]);
    const sodiumRow = detailed.report?.nutrientSections?.minerals?.rows?.find(
      (row: any) => row.key === 'sodium',
    );
    expect(sodiumRow).toBeDefined();
    expect(sodiumRow?.overriddenByPlan).toBeUndefined();
    expect(sodiumRow?.maxLabel).toBe('-');

    // Pure domain builder strips clinicalAdjustments and overriddenByPlan metadata for WORKING_TARGET
    // (full FEDIAF bound/status restoration requires PUBLISH_REPORT evaluation via buildPublishedNutritionDetailedDataForDraft)
    const directReport = buildPublishedNutritionDetailedData({
      items: [
        {
          id: 'item-1',
          name: '鸡腿肉',
          isSupplement: false,
          weightG: 100,
          ratioPercent: 100,
        },
      ],
      assessment: designAssessment,
      scenario: 'ADULT_MER_110',
      standard: 'FEDIAF_2025',
      source: 'SETAR_RECIPE_DESIGNER',
    });
    expect(directReport.report?.clinicalAdjustments).toEqual([]);
    const directSodiumRow = (
      directReport.report?.nutrientSections?.minerals as any
    )?.rows?.find((row: any) => row.key === 'sodium');
    expect(directSodiumRow?.overriddenByPlan).toBeUndefined();
  });

  it('gives confirmed formal plan precedence over workingTargets on the same nutrientKey while applying non-conflicting workingTargets in DESIGN mode', async () => {
    const service = createService({
      phase: 'DESIGN',
      planConfirmedAt: new Date('2026-12-08T00:00:00Z'),
      plan: {
        summary: '正式胰腺炎低脂方案',
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 12,
            unit: 'PERCENT_DM',
            basis: '临床低脂上限',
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
          basis: '口头放宽到 20%',
          source: '营养师本次调整指定',
          hard: false,
        },
        {
          key: 'protein',
          label: '粗蛋白',
          min: 30,
          max: null,
          unit: 'PERCENT_DM',
          basis: '口头提高蛋白',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );

    const fat = targets.find((t: FediafAssessmentTarget) => t.nutrientKey === 'fat');
    const protein = targets.find(
      (t: FediafAssessmentTarget) => t.nutrientKey === 'protein',
    );
    expect(fat).toMatchObject({
      overrideSource: 'PLAN',
      planSource: 'SACN5',
      planDryMatterOverride: expect.objectContaining({
        maxValue: 12,
      }),
    });
    expect(protein).toMatchObject({
      overrideSource: 'WORKING_TARGET',
      planSource: '营养师本次调整指定',
      planDryMatterOverride: expect.objectContaining({
        minValue: 30,
      }),
    });
  });

  it('deduplicates alias/repeated workingTargets keeping the latest target without duplicating AssessmentEntry rows', async () => {
    const service = createService({
      phase: 'DESIGN',
      plan: null,
      planConfirmedAt: null,
      workingTargets: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 22,
          unit: 'PERCENT_DM',
          basis: '第一轮目标',
          source: '营养师本次调整指定',
          hard: false,
        },
        {
          key: 'crudeFat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '第二轮目标',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );
    const fatTargets = targets.filter(
      (t: FediafAssessmentTarget) => t.nutrientKey === 'fat',
    );
    expect(fatTargets).toHaveLength(1);
    expect(fatTargets[0].planDryMatterOverride?.maxValue).toBe(20);
  });

  it('isolates malformed workingTargets so confirmed formal plan overrides are never dropped', async () => {
    const service = createService({
      phase: 'DESIGN',
      planConfirmedAt: new Date('2026-12-08T00:00:00Z'),
      plan: {
        summary: '低钠方案',
        constraints: [
          {
            key: 'sodium',
            label: '钠',
            min: null,
            max: 1.5,
            unit: 'PER_1000_KCAL',
            basis: '限制钠',
            source: 'SACN5',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      workingTargets: [
        null,
        { key: 'fat', max: 20 }, // missing unit (malformed)
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );
    const sodium = targets.find(
      (t: FediafAssessmentTarget) => t.nutrientKey === 'sodium',
    );
    expect(sodium).toMatchObject({
      overrideSource: 'PLAN',
      maxValue: 1.5,
      planSource: 'SACN5',
    });
  });

  it('ignores workingTargets in DESIGN mode when session phase is PLAN', async () => {
    const service = createService({
      phase: 'PLAN',
      plan: null,
      planConfirmedAt: null,
      workingTargets: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 20,
          unit: 'PERCENT_DM',
          basis: '旧目标',
          source: '营养师本次调整指定',
          hard: false,
        },
      ],
    });

    const targets = await (service as any).resolveEffectiveTargetsForDraft(
      'draft-1',
      makeBaseTargets(),
      { mode: 'DESIGN' },
    );
    expect(targets.every((t: FediafAssessmentTarget) => !t.overriddenByPlan)).toBe(true);
  });

  it('excludes workingTargets in generateDraftNutritionReport and evaluateDraftLaunchReadiness', async () => {
    const draft = makeDraft();
    const prisma = {
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'staff-1' }]) },
      preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
      designRecipe: {
        findUnique: jest.fn().mockResolvedValue(draft),
        update: jest.fn().mockResolvedValue({}),
      },
      recipeDesignAgentSession: {
        findFirst: jest.fn().mockResolvedValue({
          phase: 'DESIGN',
          plan: null,
          planConfirmedAt: null,
          workingTargets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 20,
              unit: 'PERCENT_DM',
              basis: '口头减脂到 20% DM',
              source: '营养师本次调整指定',
              hard: false,
            },
            {
              key: 'sodium',
              label: '钠',
              min: null,
              max: 2,
              unit: 'PER_1000_KCAL',
              basis: '口头限钠',
              source: '营养师本次调整指定',
              hard: false,
            },
          ],
        }),
      },
    } as unknown as PrismaService;
    const targetProvider = {
      getTargets: jest.fn().mockResolvedValue(makeBaseTargets()),
    };
    const service = new RecipeDesignerService(
      prisma,
      targetProvider as any,
      {} as any,
    );

    const generated = await service.generateDraftNutritionReport('draft-1', {
      userId: 'staff-1',
      role: 'STAFF',
    });
    expect((generated.report as any)?.clinicalAdjustments).toEqual([]);
    const generatedSodium = (
      generated.report as any
    )?.nutrientSections?.minerals?.rows?.find((r: any) => r.key === 'sodium');
    expect(generatedSodium?.maxLabel).toBe('-');
    expect(generatedSodium?.overriddenByPlan).toBeUndefined();

    const { readiness, assessment } = await service.evaluateDraftLaunchReadiness(draft);
    expect(assessment?.summary.excess).toBe(0);
    expect(readiness.warnings.some((w) => w.code === 'NUTRIENT_OUT_OF_RANGE')).toBe(
      false,
    );
    expect(assessment?.overallStatus).toBe('COMPLIANT');
  });
});
