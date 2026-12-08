import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import {
  phaseSystemLine,
  toolsForPhase,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import * as deepseekToolsChat from '../../../src/application/recipe-designer/deepseek-tools-chat';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import {
  CURRY_REAL_DATA,
  buildCurryCatalogSupplements,
  buildCurryDraftItems,
  loadCurryTargetsWithPlanOverrides,
  toFixtureNutritionProfile,
} from '../../domain/recipe-designer/fixtures/curry-real-fixture';

describe('Phase 1 · solve_supplements 工具、SUPPLEMENT 盐/油微调与防空转刹车', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('phase-policy：solve_supplements 对 ORDER/CATALOG 的 DESIGN-SUPPLEMENT 开放，对 FOOD/PLAN/SELECT 隔离', () => {
    const orderSupp = toolsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT').map(
      (t) => t.function.name,
    );
    const catalogSupp = toolsForPhase('DESIGN', 'CATALOG', 'SUPPLEMENT').map(
      (t) => t.function.name,
    );
    const orderFood = toolsForPhase('DESIGN', 'ORDER', 'FOOD').map(
      (t) => t.function.name,
    );
    const planTools = toolsForPhase('PLAN', 'ORDER').map((t) => t.function.name);
    const selectTools = toolsForPhase('SELECT', 'ORDER').map(
      (t) => t.function.name,
    );

    expect(orderSupp).toContain('solve_supplements');
    expect(catalogSupp).toContain('solve_supplements');
    expect(orderFood).not.toContain('solve_supplements');
    expect(planTools).not.toContain('solve_supplements');
    expect(selectTools).not.toContain('solve_supplements');

    const sysSupp = phaseSystemLine('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(sysSupp).toContain('solve_supplements');
  });

  it('Skills：FOOD 默认按 1000g（1kg）标准批量，SUPPLEMENT 优先调用 solve_supplements 且允许盐/油微调', () => {
    const foodSkills = loadSkillsForPhase('DESIGN', 'ORDER', 'FOOD');
    const suppSkills = loadSkillsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');

    expect(foodSkills).toContain('1000');
    expect(foodSkills).toContain('11 大类食材多样性框架');
    expect(suppSkills).toContain('solve_supplements');
    expect(suppSkills).toContain('食用盐');
    expect(suppSkills).toContain('稀释');
    expect(suppSkills).toContain('reopen_food_stage');
    expect(suppSkills).not.toContain('propose_supplement');
  });

  it('SUPPLEMENT 阶段 edit_recipe：允许食用盐与油脂类微调（含合规拦截），仍封锁鸡胸肉与名字带“油”的蔬菜（油麦菜）', async () => {
    const designer: any = {
      getDraft: jest.fn().mockResolvedValue({
        id: 'draft-1',
        name: '低脂消化餐',
        contentRevision: 10,
        fediafDogScenario: 'ADULT_MER_110',
        totalWeightG: 144.15,
        series: { id: 's1', name: 's1', designMode: 'ORDER' },
        items: [
          {
            id: 'food-chicken',
            weightG: 40,
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken',
            ingredient: {
              id: 'ing-chicken',
              name: '鸡胸肉',
              type: 'FOOD',
              properties: { cfct_class: '禽肉类及制品' },
            },
            nutritionFood: {
              id: 'nf-chicken',
              name: '鸡胸肉',
              category: 'MEAT',
              preparationState: 'RAW',
            },
          },
          {
            id: 'food-ymc',
            weightG: 20,
            ingredientId: 'ing-ymc',
            nutritionFoodId: 'nf-ymc',
            ingredient: {
              id: 'ing-ymc',
              name: '油麦菜',
              type: 'FOOD',
              properties: { cfct_class: '蔬菜类及制品' },
            },
            nutritionFood: {
              id: 'nf-ymc',
              name: '油麦菜',
              category: 'VEGETABLE',
              preparationState: 'RAW',
            },
          },
          {
            id: 'food-salt',
            weightG: 0.15,
            ingredientId: 'ing-salt',
            nutritionFoodId: 'nf-salt',
            ingredient: {
              id: 'ing-salt',
              name: '食用盐',
              type: 'FOOD',
              properties: { cfct_class: '调味品类' },
            },
            nutritionFood: {
              id: 'nf-salt',
              name: '精制食盐',
              category: 'SEASONING',
              preparationState: 'DRIED',
            },
          },
          {
            id: 'food-oil',
            weightG: 2.0,
            ingredientId: 'ing-oil',
            nutritionFoodId: 'nf-oil',
            ingredient: {
              id: 'ing-oil',
              name: '橄榄油',
              type: 'FOOD',
              properties: { cfct_class: '油脂类' },
            },
            nutritionFood: {
              id: 'nf-oil',
              name: '特级初榨橄榄油',
              category: 'OIL',
              preparationState: 'OIL',
            },
          },
        ],
      }),
      updateItem: jest.fn().mockResolvedValue({ id: 'updated' }),
      addItem: jest.fn().mockResolvedValue({ id: 'added' }),
      resolveEditTargetClassification: jest
        .fn()
        .mockImplementation(async ({ nutritionFoodId }: any) => {
          if (nutritionFoodId === 'nf-flax') {
            return {
              kind: 'FUNCTIONAL_OIL',
              procurementEnabled: true,
              ingredientName: '亚麻籽油',
            };
          }
          return {
            kind: 'OTHER',
            procurementEnabled: false,
            ingredientName: '土豆',
          };
        }),
      previewDraftAfterOpsForAgent: jest
        .fn()
        .mockImplementation(async (_id: string, _access: any, ops: any[]) => {
          const w = ops[0]?.weightG ?? 0;
          // 假设把橄榄油加到 8g 会导致 fatDM 超出 15% 上限；调成 2.2g 或改盐 0.17g 则合规
          const fatAfter = w >= 8 ? 19.2 : 13.5;
          const naAfter = ops[0]?.itemId === 'food-salt' && w >= 1.5 ? 2.1 : 0.42;
          return {
            beforeAssess: {
              macroMetrics: {
                crudeProtein: { dryMatterPercent: 28 },
                crudeFat: { dryMatterPercent: 12.5 },
                fiber: { dryMatterPercent: 3.8 },
                carbohydrate: { dryMatterPercent: 45 },
              },
              entries: [
                { nutrientKey: 'sodium', label: '钠', currentValue: 0.29, minValue: 0.3, maxValue: 0.5, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
                { nutrientKey: 'potassium', label: '钾', currentValue: 0.9, minValue: 0.8, maxValue: 1.1, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
              ],
            },
            afterAssess: {
              macroMetrics: {
                crudeProtein: { dryMatterPercent: 28 },
                crudeFat: { dryMatterPercent: fatAfter },
                fiber: { dryMatterPercent: 3.8 },
                carbohydrate: { dryMatterPercent: 45 },
              },
              entries: [
                { nutrientKey: 'sodium', label: '钠', currentValue: naAfter, minValue: 0.3, maxValue: 0.5, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
                { nutrientKey: 'potassium', label: '钾', currentValue: 0.9, minValue: 0.8, maxValue: 1.1, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
              ],
            },
          };
        }),
    };

    const port = new RecipeDraftPort(designer, { userId: 'u1' } as any, 'draft-1', 'ORDER');
    const plan: any = {
      summary: '低脂消化方案',
      constraints: [
        { key: 'fat', label: '粗脂肪', min: 12, max: 15, unit: 'PERCENT_DM', hard: true },
        { key: 'sodium', label: '钠', min: 0.3, max: 0.5, unit: 'PERCENT_DM', hard: true },
      ],
      nonNutrient: [],
    };
    const ctx = {
      port,
      catalog: {} as any,
      knowledge: {} as any,
      plan,
      onAsk: jest.fn(),
      designStage: 'SUPPLEMENT' as const,
    };

    // 1. 普通食材（鸡胸肉）与名称含“油”但非油脂类的蔬菜（油麦菜）仍然严格封锁
    const resChicken = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-chicken', weightG: 50 }] },
      ctx,
    );
    expect(resChicken.ok).toBe(false);
    expect(resChicken.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');

    const resYmc = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-ymc', weightG: 30 }] },
      ctx,
    );
    expect(resYmc.ok).toBe(false);
    expect(resYmc.error?.code).toBe('SUPPLEMENT_STAGE_FOOD_LOCKED');

    // 2. 合规范围内微调食用盐与功能性油脂（新增或改克数）放行并落库
    const resSaltOk = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-salt', weightG: 0.17 }] },
      ctx,
    );
    expect(resSaltOk.ok).toBe(true);
    expect(designer.updateItem).toHaveBeenCalledWith(
      'food-salt',
      { weightG: 0.17 },
      expect.anything(),
    );

    const resOilAddOk = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'add', nutritionFoodId: 'nf-flax', weightG: 2.2 }] },
      ctx,
    );
    expect(resOilAddOk.ok).toBe(true);
    expect(designer.addItem).toHaveBeenCalled();

    // 3. 会突破粗脂肪 15% DM 或钠 0.5% DM 上限的盐/油修改直接拒绝并返回违规详情
    const resOilTooMuch = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-oil', weightG: 8 }] },
      ctx,
    );
    expect(resOilTooMuch.ok).toBe(false);
    expect(resOilTooMuch.error?.code).toBe('SUPPLEMENT_STAGE_CONSTRAINT_VIOLATION');

    const resSaltTooMuch = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-salt', weightG: 1.8 }] },
      ctx,
    );
    expect(resSaltTooMuch.ok).toBe(false);
    expect(resSaltTooMuch.error?.code).toBe('SUPPLEMENT_STAGE_CONSTRAINT_VIOLATION');

    // 4. 多口径条目校验：即使 chloride 第1条 PER_100G_DRY_MATTER 无上限(maxValue=null)，第2条 PER_1000_KCAL_ME 超上限 5.87 仍应拦截
    designer.previewDraftAfterOpsForAgent.mockResolvedValueOnce({
      beforeAssess: {
        macroMetrics: {
          crudeFat: { dryMatterPercent: 13 },
          crudeProtein: { dryMatterPercent: 26 },
        },
        entries: [
          { nutrientKey: 'chloride', label: '氯', currentValue: 1.0, minValue: 0.11, maxValue: null, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
          { nutrientKey: 'chloride', label: '氯', currentValue: 3.0, minValue: 0.38, maxValue: 5.87, expressionBasis: 'PER_1000_KCAL_ME', unit: 'g' },
        ],
      },
      afterAssess: {
        macroMetrics: {
          crudeFat: { dryMatterPercent: 13 },
          crudeProtein: { dryMatterPercent: 26 },
        },
        entries: [
          { nutrientKey: 'chloride', label: '氯', currentValue: 2.5, minValue: 0.11, maxValue: null, expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g' },
          { nutrientKey: 'chloride', label: '氯', currentValue: 6.4, minValue: 0.38, maxValue: 5.87, expressionBasis: 'PER_1000_KCAL_ME', unit: 'g' },
        ],
      },
    });
    const resChlorideMultiBasis = await executeTool(
      'edit_recipe',
      { ops: [{ op: 'set_weight', itemId: 'food-salt', weightG: 2.5 }] },
      ctx,
    );
    expect(resChlorideMultiBasis.ok).toBe(false);
    expect(resChlorideMultiBasis.error?.code).toBe('SUPPLEMENT_STAGE_CONSTRAINT_VIOLATION');
    expect(resChlorideMultiBasis.error?.message).toContain('氯');
  });

  it('RecipeDesignerService.getSupplementSolverContext 过滤 includeInAssessment=false 条目并与 assess 口径一致', async () => {
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.getDraft = jest.fn().mockResolvedValue({
      id: 'd1',
      name: '测试',
      contentRevision: 3,
      fediafDogScenario: 'ADULT_MER_110',
      customerDogId: null,
      series: { id: 's1', name: 's1', designMode: 'ORDER', orderId: null },
      items: [
        {
          id: 'included-item',
          ingredientId: 'ing-1',
          nutritionFoodId: 'nf-1',
          weightG: 500,
          includeInAssessment: true,
          ingredient: { id: 'ing-1', name: '鸡胸肉', type: 'FOOD' },
          nutritionFood: {
            id: 'nf-1',
            name: '鸡胸肉',
            nutritionData: { meta: { rawBasisType: 'PER_100_G' }, macros: { moisture: 75 } },
          },
        },
        {
          id: 'excluded-item',
          ingredientId: 'ing-2',
          nutritionFoodId: 'nf-2',
          weightG: 100,
          includeInAssessment: false,
          ingredient: { id: 'ing-2', name: '未计入补剂', type: 'SUPPLEMENT' },
          nutritionFood: {
            id: 'nf-2',
            name: '未计入补剂',
            nutritionData: { meta: { rawBasisType: 'PER_1_G' }, minerals: { zinc: 10 } },
          },
        },
      ],
    });
    service.targetProvider = { getTargets: jest.fn().mockResolvedValue([]) };
    service.resolveEffectiveTargetsForDraft = jest.fn().mockResolvedValue([]);
    service.prisma = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const ctx = await service.getSupplementSolverContext('d1', { userId: 'u1', role: 'ADMIN' });
    expect(ctx.draftItems.map((i: any) => i.itemId)).toEqual(['included-item']);
  });

  it('executeTool(solve_supplements)：委托端口执行，支持 apply=true 落地并触发 assess，apply=false 只读试算', async () => {
    const port: any = {
      solveSupplements: jest.fn().mockResolvedValue({
        applied: true,
        feasible: true,
        overallStatusBefore: 'NON_COMPLIANT',
        overallStatusAfter: 'COMPLIANT',
        actions: [
          {
            op: 'add',
            name: '碳酸钙粉',
            ingredientType: 'SUPPLEMENT',
            previousWeightG: 0,
            targetWeightG: 0.565,
            amountUnit: 'g',
            supplementTargets: ['minerals.calcium'],
            reason: '精确补钙',
          },
        ],
        unsolvableGaps: [],
        notes: [],
        assessment: {
          isCompliant: true,
          contentRevision: 45,
          totalEnergyKcal: 148,
          counts: { compliant: 39, deficient: 0, excess: 0, missingData: 0 },
          gaps: [],
          missingData: [],
          allergens: [],
          warnings: [],
        },
        planAssessment: { assessment: { isCompliant: true, gaps: [] }, overrides: [], unsupported: [] },
      }),
    };

    const res = await executeTool(
      'solve_supplements',
      { apply: true, adjustSalt: true },
      { port, catalog: {} as any, knowledge: {} as any, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );

    expect(res.ok).toBe(true);
    expect(port.solveSupplements).toHaveBeenCalledWith({
      plan: null,
      apply: true,
      adjustSalt: true,
    });
    expect((res.data as any).overallStatusAfter).toBe('COMPLIANT');
  });

  it('RecipeAgentService 运行刹车：reopen_food_stage 最多 2 次，第 3 次返回 REOPEN_FOOD_STAGE_LIMIT；连续 3 次同缺口 assess 立即停止', async () => {
    const makeService = () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
      service.active = new Set<string>();
      service.stopped = new Set<string>();
      service.pendingStageStart = new Map();
      service.accessFor = jest.fn().mockReturnValue({ role: 'ADMIN', userId: 'u1' });
      service.resolveConfig = jest.fn().mockResolvedValue({
        baseUrl: 'https://example.com',
        model: 'deepseek-v4-pro',
        apiKey: 'k',
        requestTimeoutMs: 180000,
      });
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          name: 't',
          contentRevision: 1,
          items: [{ id: 'f1' }],
          series: { designMode: 'ORDER' },
        }),
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sess-1',
            designRecipeId: 'draft-1',
            status: 'RUNNING',
          }),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        recipeDesignAgentMessage: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({}),
        },
      };
      service.buildMessages = jest.fn().mockResolvedValue([
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'go' },
      ]);
      service.appendMessage = jest.fn().mockResolvedValue(undefined);
      service.recordUsage = jest.fn().mockResolvedValue(undefined);
      service.recordTool = jest.fn().mockResolvedValue(undefined);
      service.fail = jest.fn().mockResolvedValue(undefined);
      return service;
    };

    // 测试 A：第 3 次 reopen_food_stage 触发 REOPEN_FOOD_STAGE_LIMIT
    const s1 = makeService();
    const outcomesForReopen: any[] = [];
    s1.recordTool = jest.fn().mockImplementation(async (_sid: string, call: any, res: any) => {
      if (call.function.name === 'reopen_food_stage') {
        outcomesForReopen.push(res);
      }
    });
    s1.runTool = jest.fn().mockImplementation(async (_p: any, _c: any, _k: any, call: any) => {
      if (call.function.name === 'reopen_food_stage') {
        return { outcome: { ok: true, data: { stage: 'FOOD' } }, images: [], contextImages: [] };
      }
      if (call.function.name === 'finish_food_stage') {
        return { outcome: { ok: true, data: { stage: 'SUPPLEMENT' } }, images: [], contextImages: [] };
      }
      return { outcome: { ok: true, data: {} }, images: [], contextImages: [] };
    });

    let step = 0;
    jest.spyOn(deepseekToolsChat, 'callDeepSeekTools').mockImplementation(async () => {
      step += 1;
      const seq: Record<number, string> = {
        1: 'read_design_context',
        2: 'reopen_food_stage',
        3: 'finish_food_stage',
        4: 'reopen_food_stage',
        5: 'finish_food_stage',
        6: 'reopen_food_stage',
      };
      const fn = seq[step];
      if (!fn) {
        return { content: 'done', reasoningContent: '', toolCalls: [], usage: null };
      }
      return {
        content: null,
        reasoningContent: '',
        toolCalls: [{ id: `c-${step}`, type: 'function', function: { name: fn, arguments: '{}' } }],
        usage: null,
      };
    });

    await s1.run('sess-1', 'draft-1', { userId: 'u1', role: 'ADMIN' }, 'go', 'ORDER', 'DESIGN', 'SUPPLEMENT');
    expect(outcomesForReopen).toHaveLength(3);
    expect(outcomesForReopen[0].ok).toBe(true);
    expect(outcomesForReopen[1].ok).toBe(true);
    expect(outcomesForReopen[2].ok).toBe(false);
    expect(outcomesForReopen[2].error?.code).toBe('REOPEN_FOOD_STAGE_LIMIT');

    jest.restoreAllMocks();

    // 测试 B：连续 3 次 assess 返回完全相同缺口 -> 立即刹车失败（而不是空转到第 6 次）
    const s2 = makeService();
    let assessCount = 0;
    s2.runTool = jest.fn().mockImplementation(async (_p: any, _c: any, _k: any, call: any) => {
      if (call.function.name === 'assess') {
        assessCount += 1;
        return {
          outcome: {
            ok: true,
            data: {
              isCompliant: false,
              gaps: [
                {
                  key: 'calciumPhosphorusRatio',
                  label: '钙磷比',
                  status: 'EXCESS',
                  value: 5.8,
                  min: 1,
                  max: 2,
                  unit: 'ratio',
                },
              ],
            },
          },
          images: [],
          contextImages: [],
        };
      }
      return { outcome: { ok: true, data: {} }, images: [], contextImages: [] };
    });

    let step2 = 0;
    jest.spyOn(deepseekToolsChat, 'callDeepSeekTools').mockImplementation(async () => {
      step2 += 1;
      const fn = step2 === 1 ? 'read_design_context' : 'assess';
      return {
        content: null,
        reasoningContent: '',
        toolCalls: [{ id: `c2-${step2}`, type: 'function', function: { name: fn, arguments: '{}' } }],
        usage: null,
      };
    });

    await s2.run('sess-1', 'draft-1', { userId: 'u1', role: 'ADMIN' }, 'go', 'ORDER', 'DESIGN', 'SUPPLEMENT');
    expect(assessCount).toBe(3);
    expect(s2.fail).toHaveBeenCalledWith('sess-1', '连续3次评估无实质进展');
  });

  it('端到端联调：RecipeDraftPort.solveSupplements 将 Curry seq 67 失衡草稿一键重算并写回落库到 COMPLIANT（同时支持 apply=false 只读试算）', async () => {
    const { effectiveTargets } = await loadCurryTargetsWithPlanOverrides();
    const initialDraftItems = buildCurryDraftItems('seq67', 1);
    const catalogSupplements = buildCurryCatalogSupplements();
    const suppByNfId = new Map(catalogSupplements.map((s) => [s.nutritionFoodId, s]));

    // 模拟内存草稿状态，验证 editRecipe 真实写入 -> assess 真实复核闭环
    let currentItems = initialDraftItems.map((it) => ({ ...it }));
    let rev = 41;
    const opsLog: string[] = [];

    const runMemoryAssess = () =>
      assessRecipeDraft({
        scenario: 'ADULT_MER_110',
        targets: effectiveTargets,
        items: currentItems.map((it, idx) => ({
          id: it.itemId ?? `m-${idx}`,
          name: it.name,
          ingredientType: it.ingredientType,
          weightG: it.weightG,
          nutritionProfile: it.nutritionProfile,
        })),
      });

    const designer: any = {
      getSupplementSolverContext: jest.fn().mockImplementation(async () => ({
        draftId: 'curry-draft',
        contentRevision: rev,
        scenario: 'ADULT_MER_110',
        targets: effectiveTargets,
        draftItems: currentItems.map((it) => ({ ...it })),
        catalogSupplements,
        edibleSaltCandidate: null,
      })),
      getDraft: jest.fn().mockImplementation(async () => ({
        id: 'curry-draft',
        name: '咖喱定制',
        contentRevision: rev,
        fediafDogScenario: 'ADULT_MER_110',
        items: currentItems.map((it) => ({
          id: it.itemId,
          weightG: it.weightG,
          ingredientId: it.ingredientId,
          nutritionFoodId: it.nutritionFoodId,
          ingredient: { name: it.name, type: it.ingredientType },
          nutritionFood: { name: it.name },
        })),
      })),
      getDraftAssessmentTargets: jest.fn().mockResolvedValue(effectiveTargets),
      getLatestPreparationMethodText: jest.fn().mockResolvedValue(null),
      getSupplementNutritionFoodTargetInfo: jest.fn().mockResolvedValue({
        isSupplement: true,
        procurementEnabled: true,
      }),
      addItem: jest.fn().mockImplementation(async (_did: string, dto: any) => {
        rev += 1;
        const supp = suppByNfId.get(dto.nutritionFoodId);
        const createdId = `added-${rev}`;
        currentItems.push({
          itemId: createdId,
          ingredientId: supp?.ingredientId ?? dto.ingredientId ?? null,
          nutritionFoodId: dto.nutritionFoodId,
          name: supp?.ingredientName ?? '补剂',
          ingredientType: 'SUPPLEMENT',
          weightG: dto.weightG,
          amountUnit: supp?.amountUnit ?? '份',
          nutritionProfile:
            supp?.nutritionProfile ?? toFixtureNutritionProfile(null),
          isEdibleSalt: false,
        });
        opsLog.push(`add:${supp?.ingredientName ?? dto.nutritionFoodId}:${dto.weightG}`);
        return { id: createdId };
      }),
      updateItem: jest.fn().mockImplementation(async (itemId: string, dto: any) => {
        rev += 1;
        currentItems = currentItems.map((it) =>
          it.itemId === itemId ? { ...it, weightG: dto.weightG } : it,
        );
        opsLog.push(`set:${itemId}:${dto.weightG}`);
        return { id: itemId };
      }),
      removeItem: jest.fn().mockImplementation(async (itemId: string) => {
        rev += 1;
        currentItems = currentItems.filter((it) => it.itemId !== itemId);
        opsLog.push(`rm:${itemId}`);
      }),
      assessDraftForAgent: jest.fn().mockImplementation(async () => ({
        contentRevision: rev,
        assessment: runMemoryAssess(),
        allergenWarnings: [],
      })),
      assessDraftForAgentPreview: jest.fn().mockImplementation(async () => ({
        contentRevision: rev,
        assessment: runMemoryAssess(),
        allergenWarnings: [],
      })),
    };

    const port = new RecipeDraftPort(
      designer,
      { userId: 'u1', role: 'ADMIN' } as any,
      'curry-draft',
      'ORDER',
    );
    const plan: any = {
      summary: '低脂易消化方案',
      constraints: CURRY_REAL_DATA.planConstraints,
      nonNutrient: [],
    };

    // 1. 先试算 apply=false，不改草稿修订号与原料列表
    const dryRun = await executeTool(
      'solve_supplements',
      { apply: false },
      { port, catalog: {} as any, knowledge: {} as any, plan, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(dryRun.ok).toBe(true);
    expect((dryRun.data as any).applied).toBe(false);
    expect((dryRun.data as any).overallStatusAfter).toBe('COMPLIANT');
    expect(rev).toBe(41);
    expect(opsLog).toHaveLength(0);

    // 2. 正式 apply=true，写入补剂/盐微调并跑 assess 验证彻底达标
    const applied = await executeTool(
      'solve_supplements',
      { apply: true, adjustSalt: true },
      { port, catalog: {} as any, knowledge: {} as any, plan, onAsk: jest.fn(), designStage: 'SUPPLEMENT' },
    );
    expect(applied.ok).toBe(true);
    expect((applied.data as any).applied).toBe(true);
    expect((applied.data as any).feasible).toBe(true);
    expect((applied.data as any).overallStatusAfter).toBe('COMPLIANT');
    expect((applied.data as any).assessment.isCompliant).toBe(true);
    expect(opsLog.length).toBeGreaterThan(0);

    const finalAssess = runMemoryAssess();
    expect(finalAssess.overallStatus).toBe('COMPLIANT');
    const caPRatio = finalAssess.entries.find(
      (e) => e.nutrientKey === 'calciumPhosphorusRatio',
    );
    expect(caPRatio?.currentValue).toBeGreaterThanOrEqual(1.25);
    expect(caPRatio?.currentValue).toBeLessThanOrEqual(1.45);
  });
});
