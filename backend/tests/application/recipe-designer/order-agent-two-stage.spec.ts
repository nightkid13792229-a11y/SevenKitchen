import {
  shouldForceEditAfterPreview,
  shouldRejectEmptyDraftPreview,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import {
  buildSessionStateMessages,
  orderPlanRevisionUpdate,
} from '../../../src/application/recipe-designer/agent/session-state';
import { assertNoGenericNrcOverride } from '../../../src/application/recipe-designer/agent/propose-plan';
import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { classifyOrderDiversityCategory, summarizeOrderElevenCategoryDiversity } from '../../../src/domain/recipe-designer/food-category-map';

describe('ORDER two-stage agent workflow (M1)', () => {
  it('blocks NRC and AAFCO generic overrides on FEDIAF', () => {
    expect(() =>
      assertNoGenericNrcOverride({
        constraints: [
          {
            key: 'protein',
            label: '粗蛋白',
            min: 22,
            max: null,
            unit: 'PERCENT_DM',
            basis: 'NRC 2006 adult maintenance',
            source: 'NRC 2006',
            hard: true,
          },
        ],
      }),
    ).toThrow(/FEDIAF/);

    expect(() =>
      assertNoGenericNrcOverride({
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 14,
            unit: 'PERCENT_DM',
            basis: '胰腺炎低脂管理',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).not.toThrow();
  });

  it('enforces preview_macros empty draft rejection and max 2 previews before edit', () => {
    expect(
      shouldRejectEmptyDraftPreview({
        phase: 'DESIGN',
        toolName: 'preview_macros',
        itemsInDraft: 0,
      }),
    ).toBe(true);
    expect(
      shouldForceEditAfterPreview({
        phase: 'DESIGN',
        toolName: 'preview_macros',
        previewsSinceEdit: 2,
        maxPreviews: 2,
      }),
    ).toBe(true);
  });

  it('omits selection card and preserves planConfirmedAt on ORDER revision', () => {
    const msgs = buildSessionStateMessages(
      {
        plan: { summary: '低脂方案', constraints: [], nonNutrient: [] },
        planConfirmedAt: '2026-12-06T00:00:00Z',
        selection: {
          summary: 'old',
          items: [{ kind: 'FOOD', name: '鸡胸肉', reason: '蛋白', dataStatus: 'AVAILABLE' }],
        },
        selectionConfirmedAt: '2026-12-06T00:00:00Z',
      },
      { flow: 'ORDER', phase: 'DESIGN', designStage: 'FOOD' },
    );

    const combined = msgs.map((m) => m.content).join('\n');
    expect(combined).not.toContain('已确认选材');
    expect(combined).toContain('当前定制设计子阶段：FOOD（食材与宏量阶段');

    const update = orderPlanRevisionUpdate({
      summary: '修改脂肪',
      constraints: [],
      nonNutrient: [],
    });
    expect(update).not.toHaveProperty('planConfirmedAt');
    expect(update).not.toHaveProperty('status');
  });

  it('loads two-stage ORDER skills properly', () => {
    const foodSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'FOOD');
    expect(foodSkill).toContain('11 大类食材多样性框架');
    expect(foodSkill).toContain('finish_food_stage');
    expect(foodSkill).not.toContain('propose_supplement');

    const suppSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(suppSkill).toContain('reopen_food_stage');
    expect(suppSkill).toContain('propose_supplement');
  });

  it('validates finish_food_stage against macro targets and food count', async () => {
    const emptyPort: any = {
      designMode: 'ORDER',
      readDraft: jest.fn().mockResolvedValue({ items: [] }),
      previewMacros: jest.fn(),
    };
    const resEmpty = await executeTool('finish_food_stage', {}, {
      port: emptyPort,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    });
    expect(resEmpty.ok).toBe(false);

    const failingPort: any = {
      designMode: 'ORDER',
      readDraft: jest.fn().mockResolvedValue({
        items: [{ itemId: 'i1', type: 'FOOD', nutritionFoodId: 'nf1', weightG: 100 }],
      }),
      previewMacros: jest.fn().mockResolvedValue({
        totalWeightG: 100,
        energyKcal: 150,
        dryMatterG: 30,
        energyDensityKcalPerKg: 5000,
        macros: {
          crudeProtein: { grams: 20, dryMatterPercent: 66 },
          fat: { grams: 8, dryMatterPercent: 26 },
          fiber: { grams: 1, dryMatterPercent: 3 },
          carbohydrate: { grams: 1, dryMatterPercent: 3 },
        },
        macroTargets: [
          { key: 'fat', label: '粗脂肪', status: 'EXCESS', value: 26, min: 5, max: 14, unit: '%DM' },
        ],
        macroMissingData: [],
        batch: { itemCount: 1, totalWeightG: 100, energyKcal: 150 },
      }),
    };
    const resFail = await executeTool('finish_food_stage', {}, {
      port: failingPort,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    });
    expect(resFail.ok).toBe(false);
    expect(resFail.error?.message).toContain('粗脂肪');

    const okPort: any = {
      ...failingPort,
      previewMacros: jest.fn().mockResolvedValue({
        totalWeightG: 100,
        energyKcal: 120,
        dryMatterG: 28,
        energyDensityKcalPerKg: 4285,
        macros: {
          crudeProtein: { grams: 18, dryMatterPercent: 32 },
          fat: { grams: 3, dryMatterPercent: 10 },
          fiber: { grams: 1, dryMatterPercent: 3 },
          carbohydrate: { grams: 6, dryMatterPercent: 21 },
        },
        macroTargets: [
          { key: 'fat', label: '粗脂肪', status: 'COMPLIANT', value: 10, min: 5, max: 14, unit: '%DM' },
        ],
        macroMissingData: [],
        batch: { itemCount: 1, totalWeightG: 100, energyKcal: 120 },
      }),
    };
    const resOk = await executeTool('finish_food_stage', {}, {
      port: okPort,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    });
    expect(resOk.ok).toBe(true);
    expect((resOk.data as any).stage).toBe('SUPPLEMENT');
  });

  it('classifies edible salt and 11 ORDER diversity categories', () => {
    expect(classifyOrderDiversityCategory({ name: '精制加碘海盐', category: 'SEASONING' })).toBe('食用盐');
    expect(classifyOrderDiversityCategory({ name: '蒸紫薯', category: 'VEGETABLE' })).toBe('根茎类蔬菜');
    expect(classifyOrderDiversityCategory({ name: '蓝莓', category: 'FRUIT' })).toBe('抗炎抗氧化蔬果');
    const summary = summarizeOrderElevenCategoryDiversity([
      { name: '鸡胸肉', category: 'PROTEIN' },
      { name: '海盐', category: 'SEASONING' },
    ]);
    expect(summary.covered).toEqual(['主蛋白', '食用盐']);
    expect(summary.missing).toContain('谷物');
  });

  it('edit_recipe in SUPPLEMENT stage permits editing/removing existing SUPPLEMENT items and blocks FOOD edits with reopen_food_stage hint', async () => {
    const port: any = {
      readDraft: jest.fn().mockResolvedValue({
        items: [
          { itemId: 'food-1', name: '牛霖', type: 'FOOD', weightG: 60 },
          { itemId: 'supp-1', name: '碳酸钙粉', type: 'SUPPLEMENT', weightG: 1.5 },
        ],
      }),
      editRecipe: jest.fn().mockResolvedValue([{ op: 'set_weight', ok: true, message: '已改克数' }]),
      getLastTargetOverrides: () => undefined,
    };

    const allowed = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'supp-1', weightG: 1.0 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(allowed.ok).toBe(true);
    expect(port.editRecipe).toHaveBeenCalledTimes(1);

    const lockedFood = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-1', weightG: 90 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(lockedFood.ok).toBe(false);
    expect(lockedFood.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');
    expect(lockedFood.error?.message).toContain('reopen_food_stage');

    const lockedAdd = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'add', nutritionFoodId: 'nf-1', weightG: 10 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(lockedAdd.ok).toBe(false);
    expect(lockedAdd.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');
  });

  it('readNutritionProfilesForAgent normalizes spacing and matches common aliases like protein, fat, energy, 维生素D', async () => {
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.getDraft = jest.fn().mockResolvedValue({ id: 'draft-1' });
    service.toNutritionProfile = (data: any) => data;
    service.prisma = {
      nutritionFood: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'nf-1',
            name: '牛霖（生）',
            preparationState: 'RAW',
            preparationStateLabel: '生',
            category: 'MEAT',
            dataSource: 'USDA',
            status: 'VERIFIED',
            nutritionData: {
              meta: { rawBasisType: 'PER_100_G' },
              macros: {
                energyKcal: 120,
                crudeProtein: 21.5,
                crudeFat: 3.2,
              },
              minerals: {},
              vitamins: {
                vitaminD: 12,
              },
              fattyAcids: {},
              aminoAcids: {},
              customItems: [],
            },
          },
        ]),
      },
    };

    const rows = await service.readNutritionProfilesForAgent(
      'draft-1',
      { userId: 'u1', role: 'ADMIN' },
      {
        nutritionFoodIds: ['nf-1'],
        fields: ['protein', 'fat', 'energy', '维生素D'],
      },
    );
    expect(rows).toHaveLength(1);
    const paths = rows[0].nutrients.map((n: any) => n.fieldPath);
    expect(paths).toEqual(
      expect.arrayContaining([
        'macros.crudeProtein',
        'macros.crudeFat',
        'macros.energyKcal',
        'vitamins.vitaminD',
      ]),
    );
  });
});
