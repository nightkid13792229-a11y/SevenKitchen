import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { assessRecipeDraft } from '../../../src/domain/recipe-designer/recipe-assessment';
import {
  buildCurryDraftItems,
  loadCurryTargetsWithPlanOverrides,
} from '../../domain/recipe-designer/fixtures/curry-real-fixture';

describe('AI 食谱设计 · 同口径整方指标、替换克数与确认留痕', () => {
  describe('1. edit_recipe replace 同步更新 weightG 并返回明确克数回执', () => {
    it('传入 weightG 时透传给 replaceItem，并在回执中明确写出替换后的原料名与克数', async () => {
      const replaceItem = jest.fn().mockResolvedValue({
        id: 'item-1',
        weightG: 240,
        ingredient: { name: '鸡胸' },
        nutritionFood: { name: '鸡胸肉（去皮去骨，仅肉，生）' },
      });
      const designer = {
        replaceItem,
        removeItem: jest.fn(),
        addItem: jest.fn(),
        getLastTargetOverrides: () => undefined,
      };
      const port = new RecipeDraftPort(
        designer as any,
        { userId: 'u1', role: 'ADMIN' } as any,
        'draft-1',
      );

      const outcome = await executeTool(
        'edit_recipe',
        {
          ops: [
            {
              op: 'replace',
              itemId: 'item-1',
              nutritionFoodId: 'nf-chicken',
              ingredientId: 'ing-chicken',
              weightG: 240,
            },
          ],
        },
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          designStage: 'FOOD',
        },
      );

      expect(outcome.ok).toBe(true);
      expect(replaceItem).toHaveBeenCalledWith(
        'item-1',
        {
          nutritionFoodId: 'nf-chicken',
          ingredientId: 'ing-chicken',
          weightG: 240,
        },
        expect.objectContaining({ userId: 'u1' }),
      );
      expect(outcome.data).toEqual([
        {
          op: 'replace',
          ok: true,
          message: '已替换为 鸡胸 240g',
        },
      ]);
    });

    it('replace 传入非法 weightG（<= 0）时直接报错拦截', async () => {
      const port = new RecipeDraftPort(
        { replaceItem: jest.fn() } as any,
        { userId: 'u1', role: 'ADMIN' } as any,
        'draft-1',
      );

      const outcome = await executeTool(
        'edit_recipe',
        {
          ops: [
            {
              op: 'replace',
              itemId: 'item-1',
              nutritionFoodId: 'nf-chicken',
              weightG: 0,
            },
          ],
        },
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          designStage: 'FOOD',
        },
      );

      expect(outcome.ok).toBe(false);
      expect(outcome.error?.code).toBe('INVALID_ARGUMENT');
    });

    it('previewDraftAfterOpsForAgent 在模拟 replace 时同步应用新 weightG', async () => {
      const service = Object.create(RecipeDesignerService.prototype) as any;
      service.isPublishedDraft = () => false;
      service.getDraft = jest.fn().mockResolvedValue({
        id: 'draft-oil',
        fediafDogScenario: 'ADULT_MER_110',
        items: [
          {
            id: 'oil-item',
            weightG: 6,
            ingredientId: 'ing-flax',
            nutritionFoodId: 'nf-flax',
            ingredient: { id: 'ing-flax', name: '亚麻籽油', type: 'FOOD' },
            nutritionFood: { id: 'nf-flax', name: '亚麻籽油' },
          },
        ],
      });
      service.targetProvider = { getTargets: jest.fn().mockResolvedValue([]) };
      service.resolveEffectiveTargetsForDraft = jest.fn().mockResolvedValue([]);
      const assessedWeights: number[][] = [];
      service.assessLoadedDraft = jest
        .fn()
        .mockImplementation(async (draftArg: any) => {
          assessedWeights.push(draftArg.items.map((it: any) => it.weightG));
          return { macroMetrics: {}, entries: [] };
        });
      service.prisma = {
        nutritionFood: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'nf-sunflower',
              name: '葵花籽油',
              mappings: [
                {
                  isPrimary: true,
                  ingredient: {
                    id: 'ing-sunflower',
                    name: '葵花籽油',
                    type: 'FOOD',
                  },
                },
              ],
            },
          ]),
        },
        ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      };

      await service.previewDraftAfterOpsForAgent(
        'draft-oil',
        { userId: 'u1', role: 'ADMIN' },
        [
          {
            op: 'replace',
            itemId: 'oil-item',
            nutritionFoodId: 'nf-sunflower',
            weightG: 1.5,
          } as any,
        ],
      );

      expect(assessedWeights).toEqual([[6], [1.5]]);
    });
  });

  describe('2. preview_macros 与 assess 回传与页面完全同口径的整方指标与在方原料快照', () => {
    it('基于咖喱真实草稿：修复 dryMatterG 与每公斤配方热密口径，并在 assess 中完整回传水分、含补剂宏量占比、Omega-6:Omega-3 比值及真实原料快照', async () => {
      const { effectiveTargets } = await loadCurryTargetsWithPlanOverrides();
      const curryItems = buildCurryDraftItems('seq67', 1);

      const fullAssessment = assessRecipeDraft({
        scenario: 'ADULT_MER_110',
        targets: effectiveTargets,
        items: curryItems.map((it, idx) => ({
          id: it.itemId ?? `item-${idx}`,
          name: it.name,
          ingredientType: it.ingredientType,
          weightG: it.weightG,
          nutritionProfile: it.nutritionProfile,
        })),
      });

      const designer = {
        assessNutritionItemsForAgent: jest.fn().mockResolvedValue({
          contentRevision: 41,
          totalWeightG: fullAssessment.totalWeightG,
          assessment: fullAssessment,
        }),
        assessDraftForAgent: jest.fn().mockResolvedValue({
          contentRevision: 41,
          assessment: fullAssessment,
          allergenWarnings: [],
        }),
        assessDraftForAgentPreview: jest.fn().mockResolvedValue({
          contentRevision: 41,
          assessment: fullAssessment,
          allergenWarnings: [],
        }),
        getDraftAssessmentTargets: jest
          .fn()
          .mockResolvedValue(effectiveTargets),
      };

      const port = new RecipeDraftPort(
        designer as any,
        { userId: 'u1', role: 'ADMIN' } as any,
        'curry-draft',
        'ORDER',
      );

      // 1) preview_macros：dryMatterG 不再为 null，energyDensityKcalPerKg 为每公斤配方（~990），而非干物质热密（~4216）
      const macroRes = await executeTool(
        'preview_macros',
        {
          items: curryItems.map((it) => ({
            nutritionFoodId: it.nutritionFoodId,
            weightG: it.weightG,
          })),
        },
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          designStage: 'FOOD',
        },
      );

      const expectedMoisturePct =
        (fullAssessment.macroMetrics.moisture.total! * 100) /
        fullAssessment.totalWeightG;
      const expectedFatDmPct =
        fullAssessment.macroMetrics.crudeFat.dryMatterPercent!;
      const expectedOmegaRatio = fullAssessment.groupedEntries.find(
        (e) => e.nutrientKey === 'omega6Omega3Ratio',
      )?.currentValue!;
      const expectedCaPRatio = fullAssessment.groupedEntries.find(
        (e) => e.nutrientKey === 'calciumPhosphorusRatio',
      )?.currentValue!;

      expect(macroRes.ok).toBe(true);
      const macroData = macroRes.data as any;
      expect(macroData.dryMatterG).not.toBeNull();
      expect(macroData.dryMatterG).toBeCloseTo(fullAssessment.dryMatterG!, 4);
      // 每公斤配方热量密度与面板「每公斤配方」完全一致（不能误算成干物质热密 ~4000 kcal/kg DM）
      expect(macroData.energyDensityKcalPerKg).toBeCloseTo(
        fullAssessment.energyDensityKcalPerKg!,
        4,
      );
      expect(macroData.energyDensityKcalPerKg).toBeLessThan(2000);
      expect(macroData.dryMatterEnergyDensityKcalPerKg).toBeCloseTo(
        fullAssessment.dryMatterEnergyKcalPer100g! * 10,
        4,
      );
      expect(macroData.macros.moisture.asFedPercent).toBeCloseTo(
        expectedMoisturePct,
        4,
      );
      expect(macroData.keyRatios.omega6Omega3Ratio).toBeCloseTo(
        expectedOmegaRatio,
        4,
      );
      expect(macroRes.summary).toContain(
        `水分=${expectedMoisturePct.toFixed(1)}%`,
      );

      // 2) assess：返回与前端面板（MacroCompositionPanel / GaugePanel）一致的整方指标 + 当前在方原料快照
      const assessRes = await executeTool(
        'assess',
        {},
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          designStage: 'SUPPLEMENT',
        },
      );

      expect(assessRes.ok).toBe(true);
      const assessData = assessRes.data as any;
      expect(assessData.panelMetrics).toBeDefined();
      expect(assessData.panelMetrics.moisturePercent).toBeCloseTo(
        expectedMoisturePct,
        4,
      );
      expect(
        assessData.panelMetrics.macros.crudeFat.dryMatterPercent,
      ).toBeCloseTo(expectedFatDmPct, 4);
      expect(
        assessData.panelMetrics.ratios.omega6Omega3Ratio,
      ).toBeCloseTo(expectedOmegaRatio, 4);
      expect(
        assessData.panelMetrics.ratios.calciumPhosphorusRatio,
      ).toBeCloseTo(expectedCaPRatio, 4);

      // 当前在方原料快照必须清楚包含真实条目与克数
      expect(assessData.recipeItemsSnapshot).toHaveLength(curryItems.length);
      expect(assessData.recipeItemsSnapshot).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: curryItems[0].name,
            weightG: curryItems[0].weightG,
          }),
        ]),
      );
      expect(assessRes.summary).toContain(
        `水分 ${expectedMoisturePct.toFixed(1)}%`,
      );
      expect(assessRes.summary).toContain(
        `粗脂肪 ${expectedFatDmPct.toFixed(1)}%DM`,
      );
      expect(assessRes.summary).toContain(
        `Omega-6:Omega-3 ${expectedOmegaRatio.toFixed(2)}:1`,
      );
      expect(assessRes.summary).toContain(`${curryItems[0].name}`);
    });
  });

  describe('3. 阶段确认与人工决定在对话历史留痕，且不会在 LLM 上下文产生连续双 user 消息', () => {
    it('confirmPlan / confirmPlanRevision / decideSupplementProposal 写入 USER 确认气泡，且 buildMessages 自动合并相邻 user 消息', async () => {
      const appended: Array<{ role: string; content: string }> = [];
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          series: { designMode: 'ORDER' },
          items: [],
        }),
        getAgentDesignContext: jest.fn().mockResolvedValue({}),
        addItems: jest.fn().mockResolvedValue([{ id: 'supp-1' }]),
      };
      service.invalidateDraftNutritionReport = jest
        .fn()
        .mockResolvedValue(undefined);
      service.active = new Set<string>();
      service.stopped = new Set<string>();
      service.pendingStageStart = new Map();
      service.start = jest.fn().mockResolvedValue({ sessionId: 's1' });
      const mockSession: any = {
        id: 's1',
        phase: 'PLAN',
        plan: {
          summary: '肠胃友好方案',
          constraints: [],
          nonNutrient: [],
        },
        planConfirmedAt: null,
        selection: null,
        supplementProposal: {
          items: [
            {
              nutritionFoodId: 'nf-zn',
              name: '葡萄糖酸锌',
              weightG: 0.4,
              fieldPath: 'minerals.zinc',
              unit: 'mg',
              reason: '补锌',
            },
          ],
        },
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockImplementation(async () => mockSession),
          findUnique: jest.fn().mockImplementation(async () => mockSession),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockImplementation(async (query: any) => {
            if (query?.where?.OR) return [];
            return appended.map((m, idx) => ({
              seq: idx + 1,
              role: m.role,
              content: m.content,
            }));
          }),
          count: jest
            .fn()
            .mockImplementation(async () => appended.length),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            appended.push({ role: data.role, content: data.content });
            return data;
          }),
        },
      };

      await service.confirmPlan(
        'draft-1',
        { userId: 'u1', role: 'ADMIN' },
        'APPROVE',
      );

      expect(appended).toContainEqual({
        role: 'USER',
        content: '已确认营养方案，开始配比。',
      });

      // 验证 silent 续跑组装 LLM 消息时，相邻两条 USER 不会拆成连续两个 role='user'
      const built = await service.buildMessages(
        's1',
        '方案已确认，直接进入食材与宏量阶段（FOOD，跳过选材）。',
        'DESIGN',
        'ORDER',
        'FOOD',
      );
      const nonSystemRoles = built
        .filter((m: any) => m.role !== 'system')
        .map((m: any) => m.role);
      for (let i = 1; i < nonSystemRoles.length; i += 1) {
        expect(
          nonSystemRoles[i] === 'user' && nonSystemRoles[i - 1] === 'user',
        ).toBe(false);
      }

      // 进一步验证修订方案确认与补剂提案采纳也会写入 USER 动作气泡
      mockSession.phase = 'DESIGN';
      mockSession.planConfirmedAt = new Date();
      mockSession.plan.pendingRevision = {
        summary: '修订后方案',
        constraints: [],
        nonNutrient: [],
      };
      await service.confirmPlanRevision('draft-1', {
        userId: 'u1',
        role: 'ADMIN',
      });
      expect(appended).toContainEqual({
        role: 'USER',
        content: '确认覆盖更新营养方案。',
      });

      await service.decideSupplementProposal(
        'draft-1',
        { userId: 'u1', role: 'ADMIN' },
        'ACCEPT',
      );
      expect(appended).toContainEqual({
        role: 'USER',
        content: '确认加入补剂（葡萄糖酸锌）。',
      });
    });
  });
});
