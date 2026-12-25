/**
 * 多食谱合并预定页核心纯状态逻辑（供 multi-order.vue 与行为级单元测试复用）
 */

export interface MultiOrderRowLike {
  baseRecipeId: string;
  recipeId: string;
  energyDensityKcalPerKg: number;
  mode: 'cycle' | 'custom';
  cycleDays: number;
  customPackageSpecG: number;
  customPackageCount: number;
  customSpecDraft?: string;
  customCountDraft?: string;
  dailyIntakeG: number;
  packageSpecG: number;
  packageCount: number;
  quantityG: number;
}

export function parseUniqueRecipeIds(rawIds: string): string[] {
  const trimmed = String(rawIds || '').trim();
  if (!trimmed) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of trimmed.split(',')) {
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      decoded = part;
    }
    const id = decoded.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function canProceedMultiOrder(state: {
  loadingRecipes: boolean;
  quoting: boolean;
  proceedingCheckout: boolean;
  selectedDogId: string;
  recipesMatchedDogId: string;
  snapshotId?: string | null;
  minOrderMet?: boolean | null;
}): boolean {
  return (
    !state.loadingRecipes &&
    !state.quoting &&
    !state.proceedingCheckout &&
    Boolean(state.selectedDogId) &&
    state.recipesMatchedDogId === state.selectedDogId &&
    Boolean(state.minOrderMet) &&
    Boolean(state.snapshotId)
  );
}

export function isQuoteResponseCurrent(params: {
  responseToken: number;
  latestToken: number;
  requestDogId: string;
  currentDogId: string;
}): boolean {
  return (
    params.responseToken === params.latestToken &&
    Boolean(params.currentDogId) &&
    params.requestDogId === params.currentDogId
  );
}

export function parseCustomInputNumber(
  rawValue: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const text = String(rawValue ?? '').trim();
  if (!text) return Math.min(max, Math.max(min, Math.round(fallback)));
  const parsed = Math.round(Number(text));
  if (!Number.isFinite(parsed)) {
    return Math.min(max, Math.max(min, Math.round(fallback)));
  }
  return Math.min(max, Math.max(min, parsed));
}

export function recomputeMultiOrderRow<T extends MultiOrderRowLike>(
  row: T,
  dailyEnergyKcal: number,
  mealsPerDay: number,
): T {
  const safeMeals = Math.max(1, Math.round(Number(mealsPerDay) || 2));
  const density = Math.max(400, Number(row.energyDensityKcalPerKg) || 1200);
  const dailyIntakeG = Math.max(60, Math.round((dailyEnergyKcal / density) * 1000));
  if (row.mode === 'custom') {
    const packageSpecG = parseCustomInputNumber(row.customPackageSpecG, 100, 50, 600);
    const packageCount = parseCustomInputNumber(row.customPackageCount, 1, 1, 200);
    return {
      ...row,
      dailyIntakeG,
      customPackageSpecG: packageSpecG,
      customPackageCount: packageCount,
      packageSpecG,
      packageCount,
      quantityG: packageSpecG * packageCount,
    };
  }
  const packageSpecG = Math.max(30, Math.round(dailyIntakeG / safeMeals));
  const packageCount = safeMeals * row.cycleDays;
  return {
    ...row,
    dailyIntakeG,
    packageSpecG,
    packageCount,
    quantityG: packageSpecG * packageCount,
  };
}

export function applyServerResyncToRows<T extends MultiOrderRowLike>(
  rows: T[],
  quotedItems: Array<{ recipeId: string; dailyIntakeG?: number }>,
  mealsPerDay: number,
): { needsResync: boolean } {
  let needsResync = false;
  const safeMeals = Math.max(1, Math.round(Number(mealsPerDay) || 2));
  for (const quoted of quotedItems) {
    const row = rows.find((r) => r.recipeId === quoted.recipeId);
    if (!row || !quoted.dailyIntakeG || quoted.dailyIntakeG <= 0) continue;
    row.dailyIntakeG = Math.round(quoted.dailyIntakeG);
    // 自定义分装行严禁被服务端重算覆盖归零
    if (row.mode === 'custom') continue;
    const authoritativeSpecG = Math.max(30, Math.round(quoted.dailyIntakeG / safeMeals));
    if (Math.abs(authoritativeSpecG - row.packageSpecG) > 2) {
      row.packageSpecG = authoritativeSpecG;
      row.packageCount = row.cycleDays * safeMeals;
      row.quantityG = row.packageSpecG * row.packageCount;
      needsResync = true;
    }
  }
  return { needsResync };
}
