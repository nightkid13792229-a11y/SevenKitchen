import { BadRequestException } from '@nestjs/common';
import {
  DesignRecipeStatus,
  IngredientType,
  Prisma,
} from '@prisma/client';
import {
  resolveDraftClinicalPlanState,
  type AgentNutritionPlan,
} from '../../../src/application/recipe-designer/clinical-plan/clinical-plan.types';
import { normalizeDraftClinicalPlanInput } from '../../../src/application/recipe-designer/clinical-plan/clinical-plan.validator';
import { ClinicalPlanValidationError } from '../../../src/application/recipe-designer/clinical-plan/plan-safety-validator';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import type { FediafAssessmentTarget } from '../../../src/domain/recipe-designer/types';

const baseTargets: FediafAssessmentTarget[] = [
  {
    nutrientKey: 'crudeFat',
    label: '粗脂肪',
    category: 'MACRO',
    expressionBasis: 'PER_100G_DRY_MATTER',
    unit: '%',
    minValue: 5.5,
    maxValue: 33,
    maxType: 'NUTRITIONAL_MAX',
  } as FediafAssessmentTarget,
  {
    nutrientKey: 'copper',
    label: '铜',
    category: 'MINERAL',
    expressionBasis: 'PER_100G_DRY_MATTER',
    unit: 'mg',
    minValue: 0.72,
    maxValue: 2.8,
    maxType: 'LEGAL_MAX',
  } as FediafAssessmentTarget,
  {
    nutrientKey: 'phosphorus',
    label: '磷',
    category: 'MINERAL',
    expressionBasis: 'PER_100G_DRY_MATTER',
    unit: 'g',
    minValue: 0.4,
    maxValue: 1.6,
    maxType: 'NUTRITIONAL_MAX',
  } as FediafAssessmentTarget,
];

function createMinimalDesignerService(prismaMock: any) {
  const targetProvider = {
    getTargets: jest.fn().mockResolvedValue(baseTargets),
  };
  return new RecipeDesignerService(
    prismaMock as any,
    targetProvider as any,
  );
}

describe('Step 2A & 2D: 病犬特殊营养目标解耦与补剂求解只读接口', () => {
  describe('resolveDraftClinicalPlanState 三态解析', () => {
    it('按 clinicalPlanJson 与 clinicalPlanClearedAt 精确区分 ACTIVE / CLEARED / UNSET', () => {
      expect(
        resolveDraftClinicalPlanState({
          clinicalPlanJson: { summary: '低脂', constraints: [], nonNutrient: [] },
          clinicalPlanClearedAt: null,
        }),
      ).toBe('ACTIVE');

      expect(
        resolveDraftClinicalPlanState({
          clinicalPlanJson: null,
          clinicalPlanClearedAt: new Date('2026-12-20T00:00:00Z'),
        }),
      ).toBe('CLEARED');

      expect(
        resolveDraftClinicalPlanState({
          clinicalPlanJson: null,
          clinicalPlanClearedAt: null,
        }),
      ).toBe('UNSET');
    });
  });

  describe('normalizeDraftClinicalPlanInput 校验与禁药红线', () => {
    it('阻断微量元素误用 PERCENT_DM 口径', () => {
      expect(() =>
        normalizeDraftClinicalPlanInput(
          {
            summary: '护肝限铜',
            constraints: [
              {
                key: 'copper',
                label: '铜',
                min: null,
                max: 8,
                unit: 'PERCENT_DM',
                nutrientUnit: 'mg',
              },
            ],
          },
          { updatedBy: 'staff-1' },
        ),
      ).toThrow(ClinicalPlanValidationError);
    });

    it('阻断 nonNutrient 中的兽医开药指令，但放行临床用药背景说明', () => {
      expect(() =>
        normalizeDraftClinicalPlanInput(
          {
            summary: '皮肤护理',
            nonNutrient: [
              {
                key: 'med_order',
                label: '每日给药',
                value: '口服泼尼松 5 mg，每日 2 次',
              },
            ],
          },
          { updatedBy: 'staff-1' },
        ),
      ).toThrow(ClinicalPlanValidationError);

      const allowed = normalizeDraftClinicalPlanInput(
        {
          summary: '激素期间低脂护胰',
          nonNutrient: [
            {
              key: 'diet_note',
              label: '脂肪控制背景',
              value: '因长期口服泼尼松导致血脂偏高，需控制膳食脂肪并分餐喂食',
            },
          ],
          planSource: 'EXTERNAL_AGENT',
        },
        { updatedBy: 'staff-1' },
      );
      expect(allowed.nonNutrient).toHaveLength(1);
      expect(allowed.planSource).toBe('EXTERNAL_AGENT');
    });
  });

  describe('resolveEffectiveTargetsForDraft 双轨三态叠加', () => {
    const legacyPlan: AgentNutritionPlan = {
      summary: '旧会话限磷',
      constraints: [
        {
          key: 'phosphorus',
          label: '磷',
          min: 0.25,
          max: 0.5,
          unit: 'PERCENT_DM',
          basis: 'IRIS 2023',
          source: 'IRIS',
          hard: true,
        },
      ],
      nonNutrient: [],
    };

    const draftPlan: AgentNutritionPlan = {
      summary: '草稿独立控脂',
      constraints: [
        {
          key: 'fat',
          label: '粗脂肪',
          min: 6,
          max: 14,
          unit: 'PERCENT_DM',
          basis: '胰腺炎恢复期',
          source: '外部 Agent',
          hard: true,
        },
      ],
      nonNutrient: [],
    };

    it('ACTIVE 态优先使用草稿 clinicalPlanJson，不再回退旧会话', async () => {
      const findFirstSession = jest.fn().mockResolvedValue({
        plan: legacyPlan,
        planConfirmedAt: new Date(),
        phase: 'DESIGN',
      });
      const service = createMinimalDesignerService({
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({
            clinicalPlanJson: draftPlan,
            clinicalPlanClearedAt: null,
            series: { designMode: 'ORDER' },
          }),
        },
        recipeDesignAgentSession: { findFirst: findFirstSession },
      });

      const targets = await service.resolveEffectiveTargetsForDraft(
        'draft-1',
        baseTargets,
      );
      expect(findFirstSession).not.toHaveBeenCalled();
      const fat = targets.find((t) => t.nutrientKey === 'crudeFat');
      expect(fat?.maxValue).toBe(14);
      expect(fat?.overriddenByPlan).toBe(true);
    });

    it('CLEARED 态直接恢复标准 FEDIAF 基准，绝不回退旧会话残留方案', async () => {
      const findFirstSession = jest.fn().mockResolvedValue({
        plan: legacyPlan,
        planConfirmedAt: new Date(),
        phase: 'DESIGN',
      });
      const service = createMinimalDesignerService({
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({
            clinicalPlanJson: null,
            clinicalPlanClearedAt: new Date('2026-12-20T01:00:00Z'),
            series: { designMode: 'ORDER' },
          }),
        },
        recipeDesignAgentSession: { findFirst: findFirstSession },
      });

      const targets = await service.resolveEffectiveTargetsForDraft(
        'draft-1',
        baseTargets,
      );
      expect(findFirstSession).not.toHaveBeenCalled();
      const phosphorus = targets.find((t) => t.nutrientKey === 'phosphorus');
      expect(phosphorus?.maxValue).toBe(1.6);
      expect(phosphorus?.overriddenByPlan).toBeFalsy();
    });

    it('UNSET 态兼容回退历史 RecipeDesignAgentSession.plan', async () => {
      const findFirstSession = jest.fn().mockResolvedValue({
        plan: legacyPlan,
        planConfirmedAt: new Date(),
        phase: 'DESIGN',
        workingTargets: null,
        designRecipe: { series: { designMode: 'ORDER' } },
      });
      const service = createMinimalDesignerService({
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({
            clinicalPlanJson: null,
            clinicalPlanClearedAt: null,
            series: { designMode: 'ORDER' },
          }),
        },
        recipeDesignAgentSession: { findFirst: findFirstSession },
      });

      const targets = await service.resolveEffectiveTargetsForDraft(
        'draft-1',
        baseTargets,
      );
      expect(findFirstSession).toHaveBeenCalledTimes(1);
      const phosphorus = targets.find((t) => t.nutrientKey === 'phosphorus');
      expect(phosphorus?.maxValue).toBe(0.5);
      expect(phosphorus?.overriddenByPlan).toBe(true);
    });
  });

  describe('upsertDraftClinicalPlan & clearDraftClinicalPlan 写门禁与安全校验', () => {
    const access = { userId: 'staff-1', role: 'STAFF' as const };

    it('已发布草稿拒绝修改或清空特殊营养目标', async () => {
      const service = createMinimalDesignerService({});
      jest.spyOn(service, 'getDraft').mockResolvedValue({
        id: 'draft-pub',
        status: DesignRecipeStatus.PUBLISHED,
        fediafDogScenario: 'ADULT_MER_110',
        series: { designMode: 'ORDER' },
      } as any);

      await expect(
        service.upsertDraftClinicalPlan(
          'draft-pub',
          {
            summary: '控脂',
            constraints: [
              { key: 'fat', label: '粗脂肪', min: 6, max: 14, unit: 'PERCENT_DM' },
            ],
          },
          access,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.clearDraftClinicalPlan('draft-pub', access),
      ).rejects.toThrow(BadRequestException);
    });

    it('突破欧盟法定上限（LEGAL_MAX）时返回 BadRequestException 且不写库', async () => {
      const updateMock = jest.fn();
      const service = createMinimalDesignerService({
        designRecipe: { update: updateMock },
      });
      jest.spyOn(service, 'getDraft').mockResolvedValue({
        id: 'draft-1',
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: 'ADULT_MER_110',
        series: { designMode: 'ORDER' },
      } as any);

      await expect(
        service.upsertDraftClinicalPlan(
          'draft-1',
          {
            summary: '异常高铜',
            constraints: [
              {
                key: 'copper',
                label: '铜',
                min: null,
                max: 50,
                unit: 'PER_KG_DM',
                nutrientUnit: 'mg',
              },
            ],
          },
          access,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(updateMock).not.toHaveBeenCalled();
    });

    it('合法写入递增 contentRevision、清除过期报告缓存并返回重算评估', async () => {
      const updateMock = jest.fn().mockResolvedValue({});
      const service = createMinimalDesignerService({
        designRecipe: { update: updateMock },
      });
      jest.spyOn(service, 'getDraft').mockResolvedValue({
        id: 'draft-1',
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: 'ADULT_MER_110',
        series: { designMode: 'ORDER' },
      } as any);
      const fakeAssessment = { overallStatus: 'COMPLIANT' } as any;
      jest.spyOn(service, 'assessDraft').mockResolvedValue(fakeAssessment);

      const res = await service.upsertDraftClinicalPlan(
        'draft-1',
        {
          summary: '中度低脂',
          constraints: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: 6,
              max: 15,
              unit: 'PERCENT_DM',
            },
          ],
          planSource: 'EXTERNAL_AGENT',
        },
        access,
      );

      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-1' },
          data: expect.objectContaining({
            clinicalPlanClearedAt: null,
            contentRevision: { increment: 1 },
            nutritionReportJson: Prisma.DbNull,
          }),
        }),
      );
      expect(res.clinicalPlan.summary).toBe('中度低脂');
      expect(res.assessment).toBe(fakeAssessment);
    });

    it('clearDraftClinicalPlan 写入 clinicalPlanClearedAt 并将 clinicalPlanJson 置 DbNull', async () => {
      const updateMock = jest.fn().mockResolvedValue({});
      const service = createMinimalDesignerService({
        designRecipe: { update: updateMock },
      });
      jest.spyOn(service, 'getDraft').mockResolvedValue({
        id: 'draft-1',
        status: DesignRecipeStatus.DRAFT,
        fediafDogScenario: 'ADULT_MER_110',
        series: { designMode: 'ORDER' },
      } as any);
      jest
        .spyOn(service, 'assessDraft')
        .mockResolvedValue({ overallStatus: 'COMPLIANT' } as any);

      const res = await service.clearDraftClinicalPlan('draft-1', access);
      expect(res.cleared).toBe(true);
      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-1' },
          data: expect.objectContaining({
            clinicalPlanJson: Prisma.DbNull,
            clinicalPlanClearedAt: expect.any(Date),
            contentRevision: { increment: 1 },
          }),
        }),
      );
    });
  });

  describe('Step 2D: solveDraftSupplements 只读求解过滤与约束透传', () => {
    it('按 candidateIngredientIds 过滤候选池并保持草稿只读不改库', async () => {
      const service = createMinimalDesignerService({});
      jest.spyOn(service, 'getSupplementSolverContext').mockResolvedValue({
        draftId: 'draft-1',
        contentRevision: 5,
        scenario: 'ADULT_MER_110',
        targets: baseTargets,
        draftItems: [
          {
            itemId: 'item-1',
            ingredientId: 'ing-meat',
            nutritionFoodId: 'nf-meat',
            name: '鸡胸肉',
            ingredientType: IngredientType.FOOD,
            weightG: 500,
            amountUnit: 'g',
            nutritionProfile: {
              meta: { energyKcal: 120, dryMatterG: 26, moistureG: 74 },
              macronutrients: { proteinG: 24, fatG: 2 },
              minerals: { phosphorusMg: 200, copperMg: 0.05 },
              vitamins: {},
              fattyAcids: {},
              aminoAcids: {},
            } as any,
            isEdibleSalt: false,
            allergenFlag: false,
          },
        ],
        catalogSupplements: [
          {
            ingredientId: 'sup-a',
            nutritionFoodId: 'nf-sup-a',
            name: '螯合铜',
            amountUnit: '粒',
            defaultTargets: ['copper'],
            nutritionProfile: {
              meta: { amountUnitLabel: '粒' },
              minerals: { copperMg: 2 },
            } as any,
            allergenFlag: false,
            inDraftQty: 0,
            priority: 1,
          } as any,
          {
            ingredientId: 'sup-b',
            nutritionFoodId: 'nf-sup-b',
            name: '碳酸钙',
            amountUnit: 'g',
            defaultTargets: ['calcium'],
            nutritionProfile: {
              meta: { amountUnitLabel: 'g' },
              minerals: { calciumMg: 400 },
            } as any,
            allergenFlag: false,
            inDraftQty: 0,
            priority: 1,
          } as any,
        ],
        edibleSaltCandidate: null,
      });
      jest.spyOn(service, 'getDraftClinicalPlan').mockResolvedValue({
        draftId: 'draft-1',
        state: 'UNSET',
        source: 'NONE',
        clinicalPlan: null,
        updatedAt: null,
        clearedAt: null,
        fediafBaselineSummary: { scenario: 'ADULT_MER_110', nutrients: [] } as any,
      });

      const res = await service.solveDraftSupplements(
        'draft-1',
        { adjustSalt: false, candidateIngredientIds: ['sup-a'] },
        { userId: 'staff-1', role: 'STAFF' },
      );

      expect(res.draftId).toBe('draft-1');
      expect(res.contentRevision).toBe(5);
      // 候选池仅含 sup-a，不会引入未允许的 sup-b
      expect(
        res.actions.some((a) => a.ingredientId === 'sup-b'),
      ).toBe(false);
    });
  });
});
