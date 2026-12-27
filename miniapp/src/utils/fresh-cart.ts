/**
 * 鲜食购物车本地持久化与账号隔离管理（零依赖纯工具）
 *
 * 规则：
 * - 按当前登录用户 ID 隔离存储 key（优先读 user -> userInfo -> userId，未登录使用 guest）；
 * - 登录后首次访问购物车或首页时自动将 guest 购物车平滑合并进当前账号并清空 guest；
 * - 支持同系列不同生命阶段版本（seriesId）自动识别与合并，避免重复行或丢失自定义分装；
 * - 支持按标准周期（7/15/30天）或自定义多行分装规格（packagePlan）入车；
 * - 兼容历史多食谱复购（自动还原 15天 98折 / 30天 95折周期）与试吃装转正购一键导入。
 */

export interface FreshCartPackageRow {
  packageSpecG: number;
  packageCount: number;
}

export interface FreshCartItem {
  /** 食谱逻辑 ID 或版本 ID（去重主键） */
  recipeId: string;
  baseRecipeId?: string;
  /** 系列 ID（用于跨幼犬/成犬/老年犬不同阶段版本去重合并） */
  seriesId?: string | null;
  name: string;
  coverImageUrl?: string | null;
  energyDensityKcalPerKg?: number;
  mode: 'cycle' | 'custom';
  cycleDays: 7 | 15 | 30;
  packagePlan: FreshCartPackageRow[];
  useBaselineEnergy?: boolean;
  addedAt: number;
}

export const FRESH_CART_MAX_ITEMS = 12;
const STORAGE_PREFIX = 'fresh_food_cart_';
const DOG_STORAGE_PREFIX = 'fresh_food_cart_dog_';
const GUEST_SCOPE = 'guest';

function parseStoredObject(raw: unknown): Record<string, any> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, any>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function getCurrentCartScope(): string {
  try {
    const token = uni.getStorageSync('token');
    if (!token) return GUEST_SCOPE;
    const primaryUser = parseStoredObject(uni.getStorageSync('user'));
    const legacyUserInfo = parseStoredObject(uni.getStorageSync('userInfo'));
    const id =
      (primaryUser &&
        (primaryUser.id || primaryUser.customerId || primaryUser.userId)) ||
      (legacyUserInfo &&
        (legacyUserInfo.id ||
          legacyUserInfo.customerId ||
          legacyUserInfo.userId)) ||
      uni.getStorageSync('userId') ||
      uni.getStorageSync('customerId');
    return id ? String(id) : GUEST_SCOPE;
  } catch {
    return GUEST_SCOPE;
  }
}

function isSameCartDish(
  a: Pick<FreshCartItem, 'recipeId' | 'baseRecipeId' | 'seriesId'>,
  b: Pick<FreshCartItem, 'recipeId' | 'baseRecipeId' | 'seriesId'>,
): boolean {
  const aId = String(a.recipeId || '').trim();
  const aBase = String(a.baseRecipeId || '').trim();
  const bId = String(b.recipeId || '').trim();
  const bBase = String(b.baseRecipeId || '').trim();
  if (aId && (aId === bId || aId === bBase)) return true;
  if (aBase && (aBase === bId || aBase === bBase)) return true;
  const aSeries = String(a.seriesId || '').trim();
  const bSeries = String(b.seriesId || '').trim();
  if (aSeries && bSeries && aSeries === bSeries) return true;
  return false;
}

function readRawCart(scope: string): FreshCartItem[] {
  try {
    const raw = uni.getStorageSync(`${STORAGE_PREFIX}${scope}`);
    if (!raw) return [];
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (it: any) =>
          it && typeof it.recipeId === 'string' && it.recipeId.trim(),
      )
      .map((it: any) => normalizeFreshCartItem(it));
  } catch {
    return [];
  }
}

function writeRawCart(scope: string, items: FreshCartItem[]): void {
  try {
    uni.setStorageSync(`${STORAGE_PREFIX}${scope}`, items);
  } catch (error) {
    console.warn('[FreshCart] Failed to write cart storage:', error);
  }
}

export function normalizeFreshCartItem(
  input: Partial<FreshCartItem> & { recipeId: string },
): FreshCartItem {
  const mode: 'cycle' | 'custom' = input.mode === 'custom' ? 'custom' : 'cycle';
  const rawDays = Number(input.cycleDays);
  const cycleDays: 7 | 15 | 30 =
    rawDays === 15 ? 15 : rawDays === 30 ? 30 : 7;
  const packagePlan = Array.isArray(input.packagePlan)
    ? input.packagePlan
        .map((r) => ({
          packageSpecG: Math.min(
            5000,
            Math.max(30, Math.round(Number(r.packageSpecG) || 100)),
          ),
          packageCount: Math.max(1, Math.round(Number(r.packageCount) || 1)),
        }))
        .filter((r) => r.packageSpecG > 0 && r.packageCount > 0)
    : [];

  return {
    recipeId: String(input.recipeId).trim(),
    baseRecipeId: input.baseRecipeId
      ? String(input.baseRecipeId).trim()
      : String(input.recipeId).trim(),
    seriesId: input.seriesId ? String(input.seriesId).trim() : null,
    name: String(input.name || '鲜食食谱').trim(),
    coverImageUrl: input.coverImageUrl ?? null,
    energyDensityKcalPerKg:
      Number(input.energyDensityKcalPerKg) > 0
        ? Number(input.energyDensityKcalPerKg)
        : undefined,
    mode,
    cycleDays,
    packagePlan,
    useBaselineEnergy: Boolean(input.useBaselineEnergy),
    addedAt: Number(input.addedAt) || Date.now(),
  };
}

/**
 * 从历史订单条目智能还原购物车周期/自定义模式，确保复购不丢失 15天(98折)/30天(95折) 折扣权益。
 */
export function inferFreshCartModeFromOrderItem(
  item: {
    quantityG?: number | null;
    packageCount?: number | null;
    packageSpecG?: number | null;
    packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null;
    dailyIntakeG?: number | null;
    discountTag?: string | null;
    discountRate?: number | null;
  },
  mealsPerDay = 2,
): {
  mode: 'cycle' | 'custom';
  cycleDays: 7 | 15 | 30;
  packagePlan: FreshCartPackageRow[];
} {
  const plan: FreshCartPackageRow[] =
    Array.isArray(item.packagePlan) && item.packagePlan.length > 0
      ? item.packagePlan.map((p) => ({
          packageSpecG: Math.min(
            5000,
            Math.max(30, Math.round(Number(p.packageSpecG) || 100)),
          ),
          packageCount: Math.max(1, Math.round(Number(p.packageCount) || 10)),
        }))
      : [
          {
            packageSpecG: Math.min(
              5000,
              Math.max(30, Math.round(Number(item.packageSpecG) || 100)),
            ),
            packageCount: Math.max(
              1,
              Math.round(Number(item.packageCount) || 10),
            ),
          },
        ];

  // 多行不同克重分装一定是自定义分装
  if (plan.length > 1) {
    return { mode: 'custom', cycleDays: 7, packagePlan: plan };
  }

  const tag = String(item.discountTag || '').trim();
  const rate = Number(item.discountRate ?? 1);
  if (tag.includes('95') || (rate > 0 && Math.abs(rate - 0.95) < 0.006)) {
    return { mode: 'cycle', cycleDays: 30, packagePlan: plan };
  }
  if (tag.includes('98') || (rate > 0 && Math.abs(rate - 0.98) < 0.006)) {
    return { mode: 'cycle', cycleDays: 15, packagePlan: plan };
  }

  const totalBags = plan[0]!.packageCount;
  const totalQtyG =
    Number(item.quantityG) > 0
      ? Number(item.quantityG)
      : plan[0]!.packageSpecG * totalBags;
  const dailyG = Number(item.dailyIntakeG || 0);

  if (dailyG > 0) {
    const approxDays = Math.round(totalQtyG / dailyG);
    for (const stdDays of [30, 15, 7] as const) {
      const tolerance = stdDays === 30 ? 2 : 1;
      if (
        Math.abs(approxDays - stdDays) <= tolerance &&
        totalBags % stdDays === 0
      ) {
        return { mode: 'cycle', cycleDays: stdDays, packagePlan: plan };
      }
    }
  } else {
    const safeMeals = Math.max(1, Math.round(Number(mealsPerDay) || 2));
    for (const stdDays of [30, 15, 7] as const) {
      if (totalBags === safeMeals * stdDays) {
        return { mode: 'cycle', cycleDays: stdDays, packagePlan: plan };
      }
    }
  }

  return { mode: 'custom', cycleDays: 7, packagePlan: plan };
}

/**
 * 登录后将游客购物车平滑合并进当前账号购物车（同食谱/同系列保留已配规格，去重并限制最多 12 道）
 */
export function mergeGuestFreshCartIntoUser(): FreshCartItem[] {
  const scope = getCurrentCartScope();
  if (scope === GUEST_SCOPE) {
    return readRawCart(GUEST_SCOPE);
  }

  const guestItems = readRawCart(GUEST_SCOPE);
  const userItems = readRawCart(scope);
  if (guestItems.length === 0) {
    return userItems;
  }

  const merged = [...userItems];
  for (const gItem of guestItems) {
    if (merged.length >= FRESH_CART_MAX_ITEMS) break;
    if (merged.some((uItem) => isSameCartDish(uItem, gItem))) {
      continue;
    }
    merged.push(gItem);
  }

  writeRawCart(scope, merged);
  writeRawCart(GUEST_SCOPE, []);
  return merged;
}

export function getFreshCart(): FreshCartItem[] {
  return mergeGuestFreshCartIntoUser();
}

export function saveFreshCart(items: FreshCartItem[]): FreshCartItem[] {
  const scope = getCurrentCartScope();
  const deduped: FreshCartItem[] = [];
  for (const raw of items) {
    if (!raw?.recipeId) continue;
    const item = normalizeFreshCartItem(raw);
    const dupIdx = deduped.findIndex((existing) =>
      isSameCartDish(existing, item),
    );
    if (dupIdx >= 0) {
      // 若同系列/同菜出现重复行，优先保留自定义分装或后写入的新规格
      const prev = deduped[dupIdx]!;
      if (
        (item.mode === 'custom' && prev.mode !== 'custom') ||
        (item.addedAt ?? 0) >= (prev.addedAt ?? 0)
      ) {
        deduped[dupIdx] = {
          ...prev,
          ...item,
          seriesId: item.seriesId || prev.seriesId || null,
        };
      }
      continue;
    }
    deduped.push(item);
    if (deduped.length >= FRESH_CART_MAX_ITEMS) break;
  }
  writeRawCart(scope, deduped);
  return deduped;
}

export function getFreshCartCount(): number {
  return getFreshCart().length;
}

export function isInFreshCart(
  recipeId: string,
  baseRecipeId?: string,
  seriesId?: string | null,
): boolean {
  const id = String(recipeId || '').trim();
  const base = String(baseRecipeId || '').trim();
  const series = String(seriesId || '').trim();
  if (!id && !base && !series) return false;
  const probe = {
    recipeId: id || base,
    baseRecipeId: base || id,
    seriesId: series || null,
  };
  return getFreshCart().some((it) => isSameCartDish(it, probe));
}

/**
 * 加入或更新购物车中的一道食谱。
 * - 默认：若食谱（或同系列不同阶段版本）已在车内，当 overwriteIfExists=true 时用新规格覆盖，否则保留原规格。
 */
export function addFreshCartItem(
  input: Partial<FreshCartItem> & { recipeId: string },
  options?: { overwriteIfExists?: boolean },
): {
  items: FreshCartItem[];
  added: boolean;
  updated: boolean;
  reachedLimit: boolean;
} {
  const items = getFreshCart();
  const normalized = normalizeFreshCartItem(input);
  const existingIdx = items.findIndex((it) => isSameCartDish(it, normalized));

  if (existingIdx >= 0) {
    if (options?.overwriteIfExists) {
      const prev = items[existingIdx]!;
      const next = [...items];
      next[existingIdx] = {
        ...prev,
        ...normalized,
        seriesId: normalized.seriesId || prev.seriesId || null,
        addedAt: Date.now(),
      };
      return {
        items: saveFreshCart(next),
        added: false,
        updated: true,
        reachedLimit: false,
      };
    }
    return {
      items,
      added: false,
      updated: false,
      reachedLimit: false,
    };
  }

  if (items.length >= FRESH_CART_MAX_ITEMS) {
    return {
      items,
      added: false,
      updated: false,
      reachedLimit: true,
    };
  }

  const next = [...items, normalized];
  return {
    items: saveFreshCart(next),
    added: true,
    updated: false,
    reachedLimit: false,
  };
}

export function removeFreshCartItem(
  recipeId: string,
  seriesId?: string | null,
): FreshCartItem[] {
  const id = String(recipeId || '').trim();
  const series = String(seriesId || '').trim();
  const items = getFreshCart().filter(
    (it) =>
      it.recipeId !== id &&
      it.baseRecipeId !== id &&
      (!series || it.seriesId !== series),
  );
  return saveFreshCart(items);
}

export function removeFreshCartItems(recipeIds: string[]): FreshCartItem[] {
  const removeSet = new Set(
    recipeIds.map((id) => String(id).trim()).filter(Boolean),
  );
  const items = getFreshCart().filter(
    (it) =>
      !removeSet.has(it.recipeId) &&
      (!it.baseRecipeId || !removeSet.has(it.baseRecipeId)) &&
      (!it.seriesId || !removeSet.has(it.seriesId)),
  );
  return saveFreshCart(items);
}

export function clearFreshCart(): void {
  const scope = getCurrentCartScope();
  writeRawCart(scope, []);
  if (scope !== GUEST_SCOPE) {
    writeRawCart(GUEST_SCOPE, []);
  }
}

/**
 * 批量导入食谱到购物车（试吃装转正购 / 历史多食谱订单复购）。
 * 已存在的食谱若有显式导入规格（标准 15/30 天周期或自定义多行分装）则覆盖更新。
 */
export function importRecipesIntoFreshCart(
  incoming: Array<Partial<FreshCartItem> & { recipeId: string }>,
  options?: { replace?: boolean },
): FreshCartItem[] {
  const base = options?.replace ? [] : getFreshCart();
  const next = [...base];

  for (const raw of incoming) {
    if (!raw?.recipeId) continue;
    const item = normalizeFreshCartItem(raw);
    const idx = next.findIndex((it) => isSameCartDish(it, item));
    if (idx >= 0) {
      if (item.packagePlan.length > 0 || raw.cycleDays !== undefined) {
        next[idx] = {
          ...next[idx]!,
          ...item,
          seriesId: item.seriesId || next[idx]!.seriesId || null,
          addedAt: Date.now(),
        };
      }
    } else if (next.length < FRESH_CART_MAX_ITEMS) {
      next.push(item);
    }
  }

  return saveFreshCart(next);
}

export function getSelectedCartDogId(): string {
  try {
    const scope = getCurrentCartScope();
    return String(uni.getStorageSync(`${DOG_STORAGE_PREFIX}${scope}`) || '');
  } catch {
    return '';
  }
}

export function setSelectedCartDogId(dogId: string): void {
  try {
    const scope = getCurrentCartScope();
    uni.setStorageSync(`${DOG_STORAGE_PREFIX}${scope}`, String(dogId || ''));
  } catch {
    // ignore storage errors
  }
}
