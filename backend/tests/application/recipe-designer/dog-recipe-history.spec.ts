/**
 * 「这只狗的历史食谱」→ Agent 可读上下文（2026-11-30）。
 *
 * 背景：Agent 过去只能读「本单其它份」，看不到这只狗跨订单吃过什么，
 * 于是用户要求「与最近 5 次做区分」时只能回答「看不到」。
 * 这里覆盖投影规则：条数上限、食材截断、来源文案、空历史提示。
 */
import type { DogHistoryRecipe } from '../../../src/domain/recipe-designer/dog-design-insight';
import {
  DEFAULT_DOG_HISTORY_LIMIT,
  MAX_DOG_HISTORY_LIMIT,
  MAX_HISTORY_INGREDIENTS,
  clampDogHistoryLimit,
  summarizeDogRecipeHistory,
  toAgentDogRecipeHistory,
} from '../../../src/application/recipe-designer/agent/dog-history';

function recipe(
  name: string,
  date: string | null,
  ingredients: string[] = ['鸡肉', '南瓜'],
): DogHistoryRecipe {
  return {
    id: `id-${name}`,
    name,
    kind: 'FINISHED',
    date,
    status: 'COMPLETED',
    ingredients: ingredients.map((item) => ({ name: item, amount: '60g' })),
    macros: [],
  };
}

describe('clampDogHistoryLimit', () => {
  it('缺省/非法值回落到默认 5 条，超过上限截到 10 条', () => {
    expect(clampDogHistoryLimit(undefined)).toBe(DEFAULT_DOG_HISTORY_LIMIT);
    expect(clampDogHistoryLimit('abc')).toBe(DEFAULT_DOG_HISTORY_LIMIT);
    expect(clampDogHistoryLimit(0)).toBe(DEFAULT_DOG_HISTORY_LIMIT);
    expect(clampDogHistoryLimit(3.9)).toBe(3);
    expect(clampDogHistoryLimit(99)).toBe(MAX_DOG_HISTORY_LIMIT);
  });
});

describe('toAgentDogRecipeHistory', () => {
  it('只保留最近 limit 份，并说明共有多少份', () => {
    const history = [
      recipe('最新一份', '2026-11-17T09:00:00.000Z'),
      recipe('第二份', '2026-11-08T09:00:00.000Z'),
      recipe('第三份', '2026-10-26T09:00:00.000Z'),
      recipe('第四份', '2026-10-07T09:00:00.000Z'),
      recipe('第五份', '2026-10-01T09:00:00.000Z'),
      recipe('更早一份', '2026-09-23T09:00:00.000Z'),
    ];

    const context = toAgentDogRecipeHistory({
      dogName: '财宝',
      history,
      limit: 5,
    });

    expect(context.dogName).toBe('财宝');
    expect(context.historyCount).toBe(6);
    expect(context.recipes).toHaveLength(5);
    expect(context.recipes.map((item) => item.name)).toEqual([
      '最新一份',
      '第二份',
      '第三份',
      '第四份',
      '第五份',
    ]);
    expect(context.note).toContain('6');
  });

  it('食材明细截断时保留总数，数量与名称都不丢', () => {
    const names = Array.from(
      { length: MAX_HISTORY_INGREDIENTS + 5 },
      (_, index) => `食材${index + 1}`,
    );

    const [entry] = toAgentDogRecipeHistory({
      dogName: null,
      history: [recipe('大满贯', '2026-11-17T09:00:00.000Z', names)],
      limit: 5,
    }).recipes;

    expect(entry.ingredients).toHaveLength(MAX_HISTORY_INGREDIENTS);
    expect(entry.ingredientCount).toBe(names.length);
    expect(entry.ingredients[0]).toEqual({ name: '食材1', amount: '60g' });
  });

  it('没有历史时给出可复述的说明，而不是静默空数组', () => {
    const context = toAgentDogRecipeHistory({
      dogName: '财宝',
      history: [],
      limit: 5,
    });

    expect(context.recipes).toEqual([]);
    expect(context.historyCount).toBe(0);
    expect(summarizeDogRecipeHistory(context)).toContain('没有');
  });
});

describe('summarizeDogRecipeHistory', () => {
  it('摘要带日期与食谱名，模型据此回答「用过哪些食材」', () => {
    const context = toAgentDogRecipeHistory({
      dogName: '财宝',
      history: [
        recipe('均衡配方｜糙米南瓜猪里脊', '2026-11-17T09:00:00.000Z'),
        recipe('青口贝虾仁鸡胸', '2026-11-08T09:00:00.000Z'),
      ],
      limit: 5,
    });

    const summary = summarizeDogRecipeHistory(context);
    expect(summary).toContain('最近 2 次');
    expect(summary).toContain('2026-11-17');
    expect(summary).toContain('均衡配方｜糙米南瓜猪里脊');
    expect(summary).toContain('青口贝虾仁鸡胸');
  });
});
