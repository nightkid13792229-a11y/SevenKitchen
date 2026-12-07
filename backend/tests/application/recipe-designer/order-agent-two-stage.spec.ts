import {
  shouldForceEditAfterPreview,
  shouldRejectEmptyDraftPreview,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import {
  buildSessionStateMessages,
  orderPlanRevisionUpdate,
  pendingPlanRevisionUpdate,
} from '../../../src/application/recipe-designer/agent/session-state';
import {
  assertNoGenericNrcOverride,
  normalizePlan,
} from '../../../src/application/recipe-designer/agent/propose-plan';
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

    // 防误覆盖：已有已确认方案时修订挂到 pendingRevision，不覆盖原生效 constraints
    const pending = pendingPlanRevisionUpdate(
      {
        summary: '原方案',
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 15,
            unit: 'PERCENT_DM',
            basis: '胆泥管理',
            source: 'SACN5',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      {
        summary: '修订方案',
        constraints: [
          {
            key: 'fat',
            label: '粗脂肪',
            min: null,
            max: 12,
            unit: 'PERCENT_DM',
            basis: '更严低脂',
            source: 'SACN5',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
    );
    expect((pending.plan as any).summary).toBe('原方案');
    expect((pending.plan as any).constraints[0].max).toBe(15);
    expect((pending.plan as any).pendingRevision.summary).toBe('修订方案');
    expect((pending.plan as any).pendingRevision.constraints[0].max).toBe(12);
    expect(pending.status).toBe('WAITING_USER');
  });

  it('normalizes structured establishmentBasis, conclusionBasis and source quote fields on constraints', () => {
    const normalized = normalizePlan({
      summary: '低脂护胆方案',
      constraints: [
        {
          key: 'fat',
          label: '粗脂肪',
          max: 15,
          unit: 'PERCENT_DM',
          source: 'SACN5',
          basis: 'SACN5-68 p16',
          establishmentBasis:
            '本单备注“去年有过胆泥淤积”，并沿用历史订单 CR202611299031 中营养师指定的脂肪上限 ≤15% DM',
          conclusionBasis:
            '文献指出肝病本身无常规限脂理由，但严重胆道疾病可影响脂肪消化；本单结合胆泥病史与营养师指定采用更严上限 ≤15% DM',
          sourceReference: '《小动物临床营养学（第5版）》（SACN5）第68章《肝胆疾病》p.16',
          sourceQuote:
            'Other studies showed that dogs with experimental shunts tolerate foods containing 20 to 25% DM fat (Center, 1996b). Clinically significant impaired fat digestion may occur in animals with severe biliary disease with subtotal or total biliary obstruction. There appears to be no reason for routinely restricting dietary fat in dogs and cats with liver disease.',
          sourceQuoteZh:
            '其他研究表明，患有实验性门体分流的犬可以耐受含 20%–25% 干物质脂肪的食物。在伴有次全或完全胆道梗阻的严重胆道疾病动物中，可能会出现具有临床意义的脂肪消化障碍。对于患有肝病的犬和猫，似乎没有常规限制膳食脂肪的理由。',
          hard: true,
        },
      ],
      nonNutrient: [
        {
          key: 'allergy_beef',
          label: '规避牛肉',
          value: '严禁使用牛肉及牛副产品',
          establishmentBasis: '过敏档案：牛肉（确诊）',
          conclusionBasis: '由狗狗主人（档案/订单）直接明确，无需知识库来源',
          sourceReference: '  ',
          sourceQuote: '',
          sourceQuoteZh: '',
          hard: true,
        },
      ],
    });
    expect(normalized.constraints[0].establishmentBasis).toContain('CR202611299031');
    expect(normalized.constraints[0].conclusionBasis).toContain('15% DM');
    expect(normalized.constraints[0].sourceReference).toContain('第68章');
    expect(normalized.constraints[0].sourceQuote).toContain('experimental shunts');
    expect(normalized.constraints[0].sourceQuoteZh).toContain('实验性门体分流');
    expect(normalized.nonNutrient[0].establishmentBasis).toBe('过敏档案：牛肉（确诊）');
    expect(normalized.nonNutrient[0].conclusionBasis).toContain('无需知识库来源');
    expect(normalized.nonNutrient[0].sourceReference).toBeUndefined();
    expect(normalized.nonNutrient[0].sourceQuote).toBeUndefined();
    expect(normalized.nonNutrient[0].sourceQuoteZh).toBeUndefined();
  });

  it('loads two-stage ORDER skills properly', () => {
    const foodSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'FOOD');
    expect(foodSkill).toContain('11 大类食材多样性框架');
    expect(foodSkill).toContain('finish_food_stage');
    expect(foodSkill).not.toContain('propose_supplement');

    const suppSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(suppSkill).toContain('reopen_food_stage');
    expect(suppSkill).toContain('edit_recipe');
    expect(suppSkill).not.toContain('propose_supplement');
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

    // 切回 FOOD 阶段时配方中若保留了已有补剂，finish_food_stage 必须只把普通食材送进 previewMacros，避免逼迫删除补剂
    const withExistingSupplementPort: any = {
      designMode: 'ORDER',
      readDraft: jest.fn().mockResolvedValue({
        items: [
          { itemId: 'i1', type: 'FOOD', nutritionFoodId: 'nf-beef', weightG: 100 },
          { itemId: 's1', type: 'SUPPLEMENT', nutritionFoodId: 'nf-calc', weightG: 3.5 },
        ],
      }),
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
    const resPreserved = await executeTool('finish_food_stage', {}, {
      port: withExistingSupplementPort,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    });
    expect(resPreserved.ok).toBe(true);
    expect(withExistingSupplementPort.previewMacros).toHaveBeenCalledWith(
      [{ nutritionFoodId: 'nf-beef', weightG: 100 }],
      undefined,
    );
    expect(resPreserved.summary).toContain('已保留原有 1 项补剂');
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

  it('edit_recipe in SUPPLEMENT stage permits direct supplement add/edit/remove and blocks FOOD edits with reopen_food_stage hint', async () => {
    const port: any = {
      readDraft: jest.fn().mockResolvedValue({
        items: [
          { itemId: 'food-1', name: '牛霖', type: 'FOOD', weightG: 60 },
          { itemId: 'supp-1', name: '碳酸钙粉', type: 'SUPPLEMENT', weightG: 1.5 },
        ],
      }),
      isSupplementTarget: jest.fn().mockImplementation(async (op: any) =>
        op.nutritionFoodId === 'nf-supp-zinc',
      ),
      editRecipe: jest.fn().mockResolvedValue([{ op: 'set_weight', ok: true, message: '已改克数' }]),
      getLastTargetOverrides: () => undefined,
    };

    const allowed = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'supp-1', weightG: 1.0 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(allowed.ok).toBe(true);
    expect(port.editRecipe).toHaveBeenCalledWith(
      [{ op: 'set_weight', itemId: 'supp-1', weightG: 1.0 }],
      { allowDirectSupplement: true },
    );

    // 定制单补剂阶段可直接新增补剂（需带 supplementTargets）
    const allowedAddSupp = await executeTool(
      'edit_recipe',
      {
        ops: [
          {
            op: 'add',
            nutritionFoodId: 'nf-supp-zinc',
            weightG: 0.25,
            supplementTargets: [{ fieldPath: 'minerals.zinc' }],
          },
        ],
      },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(allowedAddSupp.ok).toBe(true);

    // 新增补剂没传 supplementTargets 时拒绝并提示
    const missingTargets = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'add', nutritionFoodId: 'nf-supp-zinc', weightG: 0.25 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(missingTargets.ok).toBe(false);
    expect(missingTargets.error?.code).toBe('SUPPLEMENT_TARGET_REQUIRED');

    const lockedFood = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-1', weightG: 90 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(lockedFood.ok).toBe(false);
    expect(lockedFood.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');
    expect(lockedFood.error?.message).toContain('reopen_food_stage');

    const lockedAddFood = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'add', nutritionFoodId: 'nf-food-chicken', weightG: 10 }] },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(lockedAddFood.ok).toBe(false);
    expect(lockedAddFood.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');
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
