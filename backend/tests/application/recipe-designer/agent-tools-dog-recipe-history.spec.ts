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
import type { AgentDogRecipeHistoryContext } from '../../../src/application/recipe-designer/agent/dog-history';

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
});
