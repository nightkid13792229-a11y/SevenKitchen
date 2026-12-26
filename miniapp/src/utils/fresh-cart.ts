/**
 * 鲜食购物车本地持久化与账号隔离管理（零依赖纯工具）
 *
 * 规则：
 * - 按当前登录用户 ID 隔离存储 key（未登录使用 guest）；
 * - 登录后首次访问购物车或首页时自动将 guest 购物车平滑合并进当前账号并清空 guest；
 * - 支持按标准周期（7/15/30天）或自定义多行分装规格（packagePlan）入车；
 * - 兼容历史多食谱复购与试吃装转正购一键导入。
 */

export interface FreshCartPackageRow {
  packageSpecG: number;
  packageCount: number;
}

export interface FreshCartItem {
  /** 食谱逻辑 ID 或版本 ID（去重主键） */
  recipeId: string;
  baseRecipeId?: string;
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

function getCurrentCartScope(): string {
  try {
    const token = uni.getStorageSync('token');
    if (!token) return GUEST_SCOPE;
    const userInfo = uni.getStorageSync('userInfo');
    const id =
      (userInfo && (userInfo.id || userInfo.customerId || userInfo.userId)) ||
      uni.getStorageSync('userId') ||
      uni.getStorageSync('customerId');
    return id ? String(id) : GUEST_SCOPE;
  } catch {
    return GUEST_SCOPE;
  }
}

function readRawCart(scope: string): FreshCartItem[] {
  try {
    const raw = uni.getStorageSync(`${STORAGE_PREFIX}${scope}`);
    if (!raw) return [];
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((it: any) => it && typeof it.recipeId === 'string' && it.recipeId.trim())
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
          packageSpecG: Math.max(30, Math.round(Number(r.packageSpecG) || 100)),
          packageCount: Math.max(1, Math.round(Number(r.packageCount) || 1)),
        }))
        .filter((r) => r.packageSpecG > 0 && r.packageCount > 0)
    : [];

  return {
    recipeId: String(input.recipeId).trim(),
    baseRecipeId: input.baseRecipeId
      ? String(input.baseRecipeId).trim()
      : String(input.recipeId).trim(),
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
 * 登录后将游客购物车平滑合并进当前账号购物车（同食谱保留已配规格，去重并限制最多 12 道）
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
  const existingKeys = new Set(
    merged.flatMap((it) =>
      [it.recipeId, it.baseRecipeId].filter((v): v is string => Boolean(v)),
    ),
  );

  for (const gItem of guestItems) {
    if (merged.length >= FRESH_CART_MAX_ITEMS) break;
    if (
      existingKeys.has(gItem.recipeId) ||
      (gItem.baseRecipeId && existingKeys.has(gItem.baseRecipeId))
    ) {
      continue;
    }
    merged.push(gItem);
    existingKeys.add(gItem.recipeId);
    if (gItem.baseRecipeId) existingKeys.add(gItem.baseRecipeId);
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
  const seen = new Set<string>();
  for (const raw of items) {
    if (!raw?.recipeId) continue;
    const item = normalizeFreshCartItem(raw);
    if (seen.has(item.recipeId)) continue;
    seen.add(item.recipeId);
    deduped.push(item);
    if (deduped.length >= FRESH_CART_MAX_ITEMS) break;
  }
  writeRawCart(scope, deduped);
  return deduped;
}

export function getFreshCartCount(): number {
  return getFreshCart().length;
}

export function isInFreshCart(recipeId: string, baseRecipeId?: string): boolean {
  const id = String(recipeId || '').trim();
  const base = String(baseRecipeId || '').trim();
  if (!id && !base) return false;
  const items = getFreshCart();
  return items.some(
    (it) =>
      (id && (it.recipeId === id || it.baseRecipeId === id)) ||
      (base && (it.recipeId === base || it.baseRecipeId === base)),
  );
}

/**
 * 加入或更新购物车中的一道食谱。
 * - 默认：若食谱已在车内，当 overwriteIfExists=true 时用新规格覆盖，否则保留原规格并返回 alreadyExisted=true。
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
  const existingIdx = items.findIndex(
    (it) =>
      it.recipeId === normalized.recipeId ||
      it.baseRecipeId === normalized.recipeId ||
      (normalized.baseRecipeId &&
        (it.recipeId === normalized.baseRecipeId ||
          it.baseRecipeId === normalized.baseRecipeId)),
  );

  if (existingIdx >= 0) {
    if (options?.overwriteIfExists) {
      const next = [...items];
      next[existingIdx] = {
        ...next[existingIdx]!,
        ...normalized,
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

export function removeFreshCartItem(recipeId: string): FreshCartItem[] {
  const id = String(recipeId || '').trim();
  const items = getFreshCart().filter(
    (it) => it.recipeId !== id && it.baseRecipeId !== id,
  );
  return saveFreshCart(items);
}

export function removeFreshCartItems(recipeIds: string[]): FreshCartItem[] {
  const removeSet = new Set(recipeIds.map((id) => String(id).trim()).filter(Boolean));
  const items = getFreshCart().filter(
    (it) => !removeSet.has(it.recipeId) && (!it.baseRecipeId || !removeSet.has(it.baseRecipeId)),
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
 * 已存在的食谱若传入了复购规格（packagePlan/mode）会更新为最新导入的规格。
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
    const idx = next.findIndex(
      (it) =>
        it.recipeId === item.recipeId ||
        it.baseRecipeId === item.recipeId ||
        (item.baseRecipeId &&
          (it.recipeId === item.baseRecipeId ||
            it.baseRecipeId === item.baseRecipeId)),
    );
    if (idx >= 0) {
      if (item.mode === 'custom' && item.packagePlan.length > 0) {
        next[idx] = { ...next[idx]!, ...item };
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
