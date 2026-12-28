import { buildSeriesReleaseReadiness } from '../../../src/domain/recipe-designer/series-release-readiness';
import { buildPlanTargetOverrides } from '../../../src/application/recipe-designer/clinical-plan/plan-target-overrides';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

describe('Phase 1 recipe editor compliance, ratio override and oil supplement energy fixes', () => {
  const readyStages = [
    {
      stageCode: 'HIGH_ACTIVITY_ADULT',
      label: '普通成年犬',
      status: 'READY' as const,
      latestRecipeId: 'recipe-1',
      latestRecipeVersion: 1,
      publishedRecipeVersion: null,
      hasPendingUpdate: false,
      designDraftId: 'draft-1',
    },
  ];

  it('blocks catalog release when name > 12 chars, contains pipe separator, or has medical forbidden claims', () => {
    const tooLong = buildSeriesReleaseReadiness({
      seriesId: 's1',
      designMode: 'CATALOG',
      name: '这是一个明显超过十二个字的食谱名',
      presentation: {
        coverImageUrl: 'https://img.example.com/cover.jpg',
        sellingPoint: '鲜肉搭配南瓜，低脂结构适合日常轮换。',
        targetHealthTags: ['DAILY'],
        coverBadges: ['低脂'],
      },
      stages: readyStages,
    });
    expect(tooLong.blockers.map((b) => b.code)).toContain('NAME_TOO_LONG');

    const withPipe = buildSeriesReleaseReadiness({
      seriesId: 's2',
      designMode: 'CATALOG',
      name: '低脂｜鸡胸南瓜',
      presentation: {
        coverImageUrl: 'https://img.example.com/cover.jpg',
        sellingPoint: '鲜肉搭配南瓜，低脂结构适合日常轮换。',
        targetHealthTags: ['DAILY'],
        coverBadges: ['低脂'],
      },
      stages: readyStages,
    });
    expect(withPipe.blockers.map((b) => b.code)).toContain('NAME_PIPE_FORBIDDEN');

    const forbiddenClaims = buildSeriesReleaseReadiness({
      seriesId: 's3',
      designMode: 'CATALOG',
      name: '护肾鸡胸南瓜',
      presentation: {
        coverImageUrl: 'https://img.example.com/cover.jpg',
        sellingPoint: '可以抗炎预防胰腺炎复发',
        targetHealthTags: ['DAILY'],
        coverBadges: ['符合 FEDIAF 2025', '鲜肉现制'],
      },
      stages: readyStages,
    });
    expect(forbiddenClaims.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining([
        'NAME_COMPLIANCE_FORBIDDEN',
        'SELLING_POINT_COMPLIANCE_FORBIDDEN',
      ]),
    );
    expect(forbiddenClaims.warnings.map((w) => w.code)).toContain(
      'COVER_BADGE_GENERIC',
    );
  });

  it('supports RATIO override for caPRatio in clinical plan constraints', () => {
    const caPTarget: FediafAssessmentTarget = {
      nutrientKey: 'calciumPhosphorusRatio',
      label: '钙磷比',
      category: 'RATIO',
      expressionBasis: 'RATIO',
      unit: 'ratio',
      minValue: 1,
      maxValue: 2,
      fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
      calculation: 'RATIO',
    };

    const resolved = buildPlanTargetOverrides(
      {
        summary: '大型幼犬控钙磷比',
        constraints: [
          {
            key: 'caPRatio',
            label: '钙磷比',
            min: 1.1,
            max: 1.5,
            unit: 'OTHER',
            basis: '大型幼犬生长期',
            source: 'FEDIAF',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      [caPTarget],
    );

    expect(resolved.unsupported).toHaveLength(0);
    expect(resolved.overrides).toHaveLength(1);
    expect(resolved.overrides[0]).toMatchObject({
      nutrientKey: 'calciumPhosphorusRatio',
      basis: 'RATIO',
      minValue: 1.1,
      maxValue: 1.5,
    });
  });

  it('includes Atwater fallback energy for oil supplements when energyKcal is omitted', () => {
    const result = assessRecipeDraft({
      scenario: 'ADULT_MER_110',
      targets: [],
      items: [
        {
          id: 'food-1',
          name: '鸡胸肉',
          ingredientType: 'FOOD',
          weightG: 100,
          nutritionProfile: {
            meta: { rawBasisType: 'PER_100_G' },
            macros: {
              moisture: 75,
              crudeProtein: 22,
              crudeFat: 2,
              ash: 1,
              fiber: 0,
            },
          } as any,
        },
        {
          id: 'oil-1',
          name: '鱼油胶囊',
          ingredientType: 'SUPPLEMENT',
          weightG: 10,
          nutritionProfile: {
            meta: { rawBasisType: 'PER_SERVING', servingUnitLabel: '粒' },
            macros: {
              crudeFat: 1,
            },
          } as any,
        },
      ],
    });

    // Chicken 100g: 4*22 + 9*2 = 106 kcal; Fish oil 10 capsules (1g fat each): 9*10 = 90 kcal -> total 196 kcal
    expect(result.totalEnergyKcal).toBeCloseTo(196, 1);
    const proteinEnergyShare =
      ((result.macroMetrics.crudeProtein.total ?? 0) * 4 * 100) /
      (result.totalEnergyKcal ?? 1);
    const fatEnergyShare =
      ((result.macroMetrics.crudeFat.total ?? 0) * 9 * 100) /
      (result.totalEnergyKcal ?? 1);
    const carbEnergyShare =
      ((result.macroMetrics.carbohydrate.total ?? 0) * 4 * 100) /
      (result.totalEnergyKcal ?? 1);
    expect(proteinEnergyShare + fatEnergyShare + carbEnergyShare).toBeCloseTo(
      100,
      1,
    );
  });
});
