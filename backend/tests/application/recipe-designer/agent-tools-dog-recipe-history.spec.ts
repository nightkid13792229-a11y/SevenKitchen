/**
 * `read_dog_recipe_history` 工具（2026-11-30）。
 *
 * 覆盖三件事：
 *   1. 工具真的出现在「选材阶段」的工具表里（不在表里，模型根本看不到）；
 *   2. 传 limit 时按上限收口，并转给端口；
 *   3. 端口返回的数据原样回给模型，摘要里带食谱名。
 */
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import type { ToolExecutionContext } from '../../../src/application/recipe-designer/agent/tools';
import type { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import { toolsForPhase } from '../../../src/application/recipe-designer/agent/phase-policy';
import {
  analyzeHistoryOverlap,
  type AgentDogRecipeHistoryContext,
} from '../../../src/application/recipe-designer/agent/dog-history';
import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';

const historyContext: AgentDogRecipeHistoryContext = {
  dogName: '财宝',
  historyCount: 6,
  recipes: [
    {
      name: '均衡配方｜糙米南瓜猪里脊',
      usedAt: '2026-11-17T09:00:00.000Z',
      source: 'FINISHED',
      sourceLabel: '鲜食订单',
      status: 'COMPLETED',
      ingredients: [{ name: '糙米', amount: '60g' }],
      ingredientCount: 1,
    },
  ],
  note: '「财宝」共有 6 份历史食谱，这里只列最近 1 份；更早的没有展开。',
};

function buildContext(limitCalls: number[]): ToolExecutionContext {
  const port = {
    readDogRecipeHistory: async (limit?: number) => {
      limitCalls.push(Number(limit));
      return historyContext;
    },
  } as unknown as RecipeDraftPort;
  return {
    port,
    catalog: {} as never,
    knowledge: {} as never,
    plan: null,
    onAsk: () => undefined,
  };
}

describe('read_dog_recipe_history', () => {
  it('选材阶段就能调用（用户正是在选材时要求与历史区分）', () => {
    const names = toolsForPhase('SELECT', 'ORDER').map(
      (tool) => tool.function.name,
    );
    expect(names).toContain('read_dog_recipe_history');
  });

  it('把 limit 收口后交给端口，并把食谱清单回给模型', async () => {
    const limitCalls: number[] = [];
    const outcome = await executeTool(
      'read_dog_recipe_history',
      { limit: 99 },
      buildContext(limitCalls),
    );

    expect(limitCalls).toEqual([10]);
    expect(outcome.ok).toBe(true);
    expect(outcome.data).toEqual(historyContext);
    expect(outcome.summary).toContain('均衡配方｜糙米南瓜猪里脊');
  });

  it('不传 limit 时按默认 5 次取', async () => {
    const limitCalls: number[] = [];
    await executeTool('read_dog_recipe_history', {}, buildContext(limitCalls));

    expect(limitCalls).toEqual([5]);
  });

  it('analyzeHistoryOverlap 合并同款食谱记录、精准比对最近 1 次与近 3 份高频项并豁免食用盐', () => {
    const curryHistory: AgentDogRecipeHistoryContext = {
      dogName: '咖喱',
      historyCount: 9,
      recipes: [
        {
          name: '咖喱·猪里脊（红胡子）',
          usedAt: '2026-11-01T05:30:25.834Z',
          source: 'FINISHED',
          sourceLabel: '鲜食订单',
          status: 'COMPLETED',
          ingredients: [
            { name: '鲜猪里脊（纯瘦，生）', amount: '' },
            { name: '牛肝（生）', amount: '' },
            { name: '糙米饭（长粒，熟）', amount: '' },
            { name: '红薯/甘薯（水煮，去皮）', amount: '' },
            { name: '食盐（精制食盐）', amount: '' },
          ],
          ingredientCount: 5,
        },
        {
          name: '咖喱·猪里脊（红胡子）',
          usedAt: '2026-11-01T05:22:01.711Z',
          source: 'CUSTOM',
          sourceLabel: '定制交付',
          status: 'COMPLETED',
          ingredients: [
            { name: '猪里脊', amount: '50g' },
            { name: '胡萝卜', amount: '5g' },
            { name: '生南瓜籽仁', amount: '1g' },
            { name: '食用盐', amount: '0.15g' },
          ],
          ingredientCount: 4,
        },
        {
          name: '猪里脊',
          usedAt: '2026-10-01T14:26:57.334Z',
          source: 'FINISHED',
          sourceLabel: '鲜食订单',
          status: 'COMPLETED',
          ingredients: [
            { name: '鲜猪里脊（纯瘦，生）', amount: '40g' },
            { name: '糙米饭（长粒，熟）', amount: '40g' },
            { name: '胡萝卜（水煮沥干，不加盐）', amount: '5g' },
          ],
          ingredientCount: 3,
        },
        {
          name: '鸭肉梨',
          usedAt: '2026-08-20T11:54:03.807Z',
          source: 'FINISHED',
          sourceLabel: '鲜食订单',
          status: 'COMPLETED',
          ingredients: [
            { name: '鸭肉（仅肉，生）', amount: '60g' },
            { name: '糙米饭（长粒，熟）', amount: '60g' },
          ],
          ingredientCount: 2,
        },
      ],
      note: '「咖喱」共有 9 份历史食谱',
    };

    const report = analyzeHistoryOverlap(
      ['猪里脊', '糙米', '红薯', '南瓜', '大米', '食用盐'],
      curryHistory,
    );

    expect(report.distinctRecipeCount).toBe(3);
    expect(report.latestRecipe?.name).toBe('咖喱·猪里脊（红胡子）');
    // 南瓜不能误匹配生南瓜籽仁，大米不能误匹配糙米饭，食用盐豁免
    expect(report.latestOverlap).toEqual(['猪里脊', '糙米', '红薯']);
    expect(report.latestNonExemptTotal).toBe(5);
    expect(report.latestOverlapRate).toBe(0.6);
    expect(report.exemptMatches).toEqual(['食用盐']);
    expect(report.recent3FrequentOverlap).toEqual([
      { name: '猪里脊', count: 2 },
      { name: '糙米', count: 3 },
    ]);
    expect(report.summaryText).toContain('重合 3/5 项（60%）');
    expect(report.summaryText).toContain('reopen_food_stage');
  });

  it('finish_food_stage 在定制单（ORDER）自动附带历史食谱重合核查结果', async () => {
    const readDogRecipeHistory = jest.fn().mockResolvedValue(historyContext);
    const port: any = {
      designMode: 'ORDER',
      readDraft: jest.fn().mockResolvedValue({
        items: [
          {
            itemId: 'i1',
            name: '糙米',
            type: 'FOOD',
            nutritionFoodId: 'nf1',
            weightG: 60,
          },
          {
            itemId: 'i2',
            name: '鸡胸',
            type: 'FOOD',
            nutritionFoodId: 'nf2',
            weightG: 80,
          },
        ],
      }),
      previewMacros: jest.fn().mockResolvedValue({
        totalWeightG: 140,
        energyKcal: 160,
        dryMatterG: 40,
        energyDensityKcalPerKg: 1142,
        macros: {
          crudeProtein: { grams: 20, dryMatterPercent: 28 },
          fat: { grams: 4, dryMatterPercent: 10 },
          fiber: { grams: 1, dryMatterPercent: 2.5 },
          carbohydrate: { grams: 15, dryMatterPercent: 37.5 },
        },
        macroTargets: [],
        macroMissingData: [],
        batch: { itemCount: 2, totalWeightG: 140, energyKcal: 160 },
      }),
      readDogRecipeHistory,
    };

    const res = await executeTool('finish_food_stage', {}, {
      port,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    });

    expect(res.ok).toBe(true);
    expect(readDogRecipeHistory).toHaveBeenCalledWith(5);
    expect((res.data as any).historyOverlap.latestOverlap).toEqual(['糙米']);
    expect(res.summary).toContain('历史食谱重合核查');
    expect(res.summary).toContain('糙米');
  });

  it('ORDER 两段式技能文本包含历史食谱防重轮换、4 步降级与汇报核查规范', () => {
    const foodSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'FOOD');
    expect(foodSkill).toContain('硬避最近 1 次');
    expect(foodSkill).toContain('软轮换最近 3 次');
    expect(foodSkill).toContain('4 步降级兜底');

    const suppSkill = loadSkillsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(suppSkill).toContain('历史食谱去重核查');
  });
});
