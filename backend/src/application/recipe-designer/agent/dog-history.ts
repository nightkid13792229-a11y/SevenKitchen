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

/** 软轮换对照窗口：去重后的最近 3 份不同历史食谱。 */
export const RECENT_ROTATION_DISTINCT_LIMIT = 3;

export interface HistoryOverlapReport {
  /** 去重后的不同历史食谱数（最多统计最近 3 份）。 */
  distinctRecipeCount: number;
  /** 最近 1 次历史食谱信息；无历史时为 null。 */
  latestRecipe: { name: string; usedAt: string | null } | null;
  /** 与最近 1 次历史食谱重合的非豁免主食材名。 */
  latestOverlap: string[];
  /** 当前草稿的非豁免主食材总数。 */
  latestNonExemptTotal: number;
  /** 与最近 1 次历史食谱的非豁免重合比例（0~1）。 */
  latestOverlapRate: number;
  /** 在最近 3 份不同历史食谱中出现 >= 2 次且本单仍使用的非豁免食材。 */
  recent3FrequentOverlap: Array<{ name: string; count: number }>;
  /** 天然豁免项（如食用盐），不计入重合率。 */
  exemptMatches: string[];
  /** 给模型与核查记录看的简明结论。 */
  summaryText: string;
}

const EXEMPT_FOOD_PATTERN = /(食盐|食用盐|海盐|岩盐|精盐|低钠盐|无碘盐|加碘盐)/;
const GUARD_SUFFIXES = ['油', '籽', '仁', '粉', '蛋', '肝', '心', '肾', '脾', '胗'] as const;
const STRIP_PREFIX_PATTERN =
  /^(鲜|生|熟|全|纯瘦|水煮|清蒸|蒸|去皮|带皮|去壳|去骨|去脂|干|精制|无碘|加碘|长粒|整粒|钢切|有机)+/;

function extractCoreNames(raw: string): string[] {
  const withoutBrand = String(raw ?? '').split('·')[0] ?? '';
  const withoutParens = withoutBrand
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!withoutParens) return [];

  const parts = withoutParens
    .split(/[/／、,，]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const cores = new Set<string>();
  for (const part of parts) {
    let cleaned = part;
    const stripped = cleaned.replace(STRIP_PREFIX_PATTERN, '');
    if (stripped.length >= 2) {
      cleaned = stripped;
    }
    if (cleaned.endsWith('米饭') && cleaned.length >= 3) {
      cleaned = cleaned.slice(0, -1);
    }
    if (cleaned === '白米') {
      cleaned = '大米';
    }
    if (cleaned) {
      cores.add(cleaned);
    }
  }
  return [...cores];
}

function guardSuffixOf(name: string): string | null {
  for (const suffix of GUARD_SUFFIXES) {
    if (name.endsWith(suffix)) return suffix;
  }
  return null;
}

function isSameFoodName(aRaw: string, bRaw: string): boolean {
  const aCores = extractCoreNames(aRaw);
  const bCores = extractCoreNames(bRaw);
  for (const a of aCores) {
    for (const b of bCores) {
      if (a === b) return true;
      if (a.length >= 2 && b.length >= 2) {
        if (guardSuffixOf(a) !== guardSuffixOf(b)) continue;
        if (a.includes(b) || b.includes(a)) return true;
      }
    }
  }
  return false;
}

export function isExemptRotationFood(name: string): boolean {
  return EXEMPT_FOOD_PATTERN.test(String(name ?? ''));
}

interface DistinctHistoryRecipe {
  name: string;
  usedAt: string | null;
  ingredientNames: string[];
}

/** 将同一款食谱在「定制交付」与「鲜食订单」中的重复记录合并为 1 份。 */
function deduplicateHistoryRecipes(
  recipes: AgentDogRecipeHistoryEntry[],
  limit = RECENT_ROTATION_DISTINCT_LIMIT,
): DistinctHistoryRecipe[] {
  const result: DistinctHistoryRecipe[] = [];
  const byKey = new Map<string, DistinctHistoryRecipe>();

  for (const recipe of recipes) {
    const key = String(recipe.name ?? '').replace(/\s+/g, '').trim();
    if (!key) continue;
    const names = (recipe.ingredients ?? [])
      .map((item) => String(item.name ?? '').trim())
      .filter(Boolean);

    const existing = byKey.get(key);
    if (existing) {
      for (const n of names) {
        if (!existing.ingredientNames.includes(n)) {
          existing.ingredientNames.push(n);
        }
      }
      continue;
    }
    if (result.length >= limit) break;

    const entry: DistinctHistoryRecipe = {
      name: recipe.name,
      usedAt: recipe.usedAt ?? null,
      ingredientNames: [...new Set(names)],
    };
    byKey.set(key, entry);
    result.push(entry);
  }
  return result;
}

/**
 * 核查当前草稿普通主食材与该狗狗最近历史食谱的重合度：
 * - 硬避对照：最近 1 份历史食谱
 * - 软轮换对照：去重后最近 3 份不同历史食谱
 * - 功能性刚需（如食用盐）单列豁免，不计入重合率
 */
export function analyzeHistoryOverlap(
  draftFoodNames: string[],
  history: AgentDogRecipeHistoryContext,
): HistoryOverlapReport {
  const distinct = deduplicateHistoryRecipes(
    history.recipes ?? [],
    RECENT_ROTATION_DISTINCT_LIMIT,
  );
  const cleanedDraftNames = [
    ...new Set(
      (draftFoodNames ?? []).map((n) => String(n ?? '').trim()).filter(Boolean),
    ),
  ];

  if (distinct.length === 0) {
    return {
      distinctRecipeCount: 0,
      latestRecipe: null,
      latestOverlap: [],
      latestNonExemptTotal: cleanedDraftNames.filter(
        (n) => !isExemptRotationFood(n),
      ).length,
      latestOverlapRate: 0,
      recent3FrequentOverlap: [],
      exemptMatches: [],
      summaryText: '该狗狗尚无已完成的历史食谱，无需与历史做去重比对。',
    };
  }

  const latest = distinct[0];
  const latestOverlap: string[] = [];
  const exemptMatches: string[] = [];
  const recent3FrequentOverlap: Array<{ name: string; count: number }> = [];
  let nonExemptTotal = 0;

  for (const foodName of cleanedDraftNames) {
    const matchedLatest = latest.ingredientNames.some((histName) =>
      isSameFoodName(foodName, histName),
    );
    if (isExemptRotationFood(foodName)) {
      if (matchedLatest) exemptMatches.push(foodName);
      continue;
    }
    nonExemptTotal += 1;
    if (matchedLatest) {
      latestOverlap.push(foodName);
    }

    if (distinct.length >= 2) {
      let appearCount = 0;
      for (const rec of distinct) {
        if (rec.ingredientNames.some((h) => isSameFoodName(foodName, h))) {
          appearCount += 1;
        }
      }
      if (appearCount >= 2) {
        recent3FrequentOverlap.push({ name: foodName, count: appearCount });
      }
    }
  }

  const rate =
    nonExemptTotal > 0
      ? Math.round((latestOverlap.length / nonExemptTotal) * 100) / 100
      : 0;
  const ratePct = Math.round(rate * 100);
  const latestDate = latest.usedAt ? latest.usedAt.slice(0, 10) : '日期未知';

  const parts: string[] = [];
  if (latestOverlap.length === 0) {
    parts.push(
      `与最近 1 次食谱《${latest.name}》（${latestDate}）无非豁免主食材重合`,
    );
  } else {
    parts.push(
      `与最近 1 次食谱《${latest.name}》（${latestDate}）重合 ${latestOverlap.length}/${nonExemptTotal} 项（${ratePct}%）：${latestOverlap.join('、')}`,
    );
  }

  if (recent3FrequentOverlap.length > 0) {
    const freqText = recent3FrequentOverlap
      .map((item) => `${item.name}（近 ${distinct.length} 份出现 ${item.count} 次）`)
      .join('、');
    parts.push(`近 ${distinct.length} 份高频复现：${freqText}`);
  }

  if (exemptMatches.length > 0) {
    parts.push(`功能性豁免项不计重合：${exemptMatches.join('、')}`);
  }

  if (latestOverlap.length >= 2 || rate >= 0.3) {
    parts.push(
      '请核对：除人工明确指定沿用项、功能性刚需油脂或受健康/忌口约束确实无合适替代外，其余可轮换食材应优先调用 reopen_food_stage 替换；若确因指定或受限而沿用，必须在最终 finish 汇总中逐项说明原因',
    );
  }

  return {
    distinctRecipeCount: distinct.length,
    latestRecipe: { name: latest.name, usedAt: latest.usedAt },
    latestOverlap,
    latestNonExemptTotal: nonExemptTotal,
    latestOverlapRate: rate,
    recent3FrequentOverlap,
    exemptMatches,
    summaryText: `${parts.join('；')}。`,
  };
}
