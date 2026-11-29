/**
 * 这只狗的历史食谱 → Agent 可读上下文（2026-11-30）。
 *
 * 解决的问题：Agent 只能读「本单其它已提交/已交付的份」，看不到这只狗
 * 跨订单吃过什么。用户说「与最近 5 次做区分」时，它只能回答「看不到」，
 * 或者照着最近吃过的食材又抄一遍（2026-11-30 实测：6 项候选里 5 项都在
 * 最近 5 次里出现过）。
 *
 * 数据仍由 `RecipeDesignerService.getDogRecipeHistory` 提供（和后台
 * 「爱犬信息 · 历史订单食谱」同一份），这里只做**投影**：限条数、限食材、
 * 换成人能读的文案。纯函数，方便单测。
 */
import type {
  DogHistoryRecipe,
  DogHistoryRecipeKind,
} from '../../../domain/recipe-designer/dog-design-insight';

/** 默认看最近 5 次：用户口中的「最近五次」就是这个口径。 */
export const DEFAULT_DOG_HISTORY_LIMIT = 5;
/** 再多就不是「最近」了，也容易把上下文撑大。 */
export const MAX_DOG_HISTORY_LIMIT = 10;
/**
 * 每份食谱最多列 12 项食材。
 *
 * 历史快照里除了肉/菜/主食，还混着十几项补剂和调味料；模型做「区分」
 * 只需要认出主料，补剂没有必要逐条比。超出部分用 ingredientCount 告知。
 */
export const MAX_HISTORY_INGREDIENTS = 12;

export interface AgentDogRecipeHistoryIngredient {
  name: string;
  /** 快照里的用量文案，如 `60g`；缺失时为空字符串。 */
  amount: string;
}

export interface AgentDogRecipeHistoryEntry {
  name: string;
  /** 最近一次使用时间（ISO）；没有日期时为 null。 */
  usedAt: string | null;
  source: DogHistoryRecipeKind;
  /** 人读来源：鲜食订单 / 定制交付 / 本单。 */
  sourceLabel: string;
  /** 使用这份食谱时的订单状态。 */
  status: string | null;
  ingredients: AgentDogRecipeHistoryIngredient[];
  /** 食材总数（可能大于 ingredients 的条数）。 */
  ingredientCount: number;
}

export interface AgentDogRecipeHistoryContext {
  dogName: string | null;
  /** 这只狗被记入历史的食谱总数（可能大于 recipes 的条数）。 */
  historyCount: number;
  recipes: AgentDogRecipeHistoryEntry[];
  /** 给模型看的说明：为什么只有这些、能不能据此做区分。 */
  note: string;
}

const SOURCE_LABELS: Record<DogHistoryRecipeKind, string> = {
  FINISHED: '鲜食订单',
  CUSTOM: '定制交付',
  ORDER: '本单',
};

/** 条数上限：非法值回落到默认，超过上限截断。 */
export function clampDogHistoryLimit(value: unknown): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return DEFAULT_DOG_HISTORY_LIMIT;
  }
  return Math.min(MAX_DOG_HISTORY_LIMIT, Math.max(1, Math.floor(numeric)));
}

/** 把页面用的历史食谱投影成 Agent 能直接引用的形状。 */
export function toAgentDogRecipeHistory(input: {
  dogName: string | null;
  history: DogHistoryRecipe[];
  limit: number;
}): AgentDogRecipeHistoryContext {
  const limit = clampDogHistoryLimit(input.limit);
  const all = Array.isArray(input.history) ? input.history : [];
  const kept = all.slice(0, limit);

  const recipes: AgentDogRecipeHistoryEntry[] = kept.map((recipe) => {
    const ingredients = Array.isArray(recipe.ingredients)
      ? recipe.ingredients
      : [];
    return {
      name: recipe.name,
      usedAt: recipe.date ?? null,
      source: recipe.kind,
      sourceLabel: SOURCE_LABELS[recipe.kind] ?? '历史记录',
      status: recipe.status ?? null,
      ingredients: ingredients
        .slice(0, MAX_HISTORY_INGREDIENTS)
        .map((item) => ({
          name: item.name,
          amount: item.amount ?? '',
        })),
      ingredientCount: ingredients.length,
    };
  });

  return {
    dogName: input.dogName,
    historyCount: all.length,
    recipes,
    note: buildNote({
      dogName: input.dogName,
      total: all.length,
      shown: recipes.length,
    }),
  };
}

function buildNote(input: {
  dogName: string | null;
  total: number;
  shown: number;
}): string {
  const subject = input.dogName ? `「${input.dogName}」` : '这只狗';
  if (input.total === 0) {
    return `${subject}还没有已完成的历史食谱（未取消的鲜食订单 + 已完成的定制单），无法据此做区分。`;
  }
  if (input.total > input.shown) {
    return `${subject}共有 ${input.total} 份历史食谱，这里只列最近 ${input.shown} 份；更早的没有展开。`;
  }
  return `${subject}共有 ${input.total} 份历史食谱，已全部列出。`;
}

/** 工具结果里回给模型的一句话；也让前端执行记录一眼能看懂。 */
export function summarizeDogRecipeHistory(
  context: AgentDogRecipeHistoryContext,
): string {
  if (context.recipes.length === 0) {
    return `没有读到历史食谱：${context.note}`;
  }
  const lines = context.recipes.map((recipe) => {
    const date = recipe.usedAt ? recipe.usedAt.slice(0, 10) : '日期未知';
    return `${date} ${recipe.name}`;
  });
  return `最近 ${context.recipes.length} 次（${context.note}）：${lines.join('；')}`;
}
