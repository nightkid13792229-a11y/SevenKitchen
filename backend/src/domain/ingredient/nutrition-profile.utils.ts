import {
  AMINO_ACID_NUTRIENT_KEYS,
  FATTY_ACID_NUTRIENT_KEYS,
  MACRO_NUTRIENT_KEYS,
  MINERAL_NUTRIENT_KEYS,
  VITAMIN_NUTRIENT_KEYS,
} from './nutrition-profile.constants';
import type {
  AminoAcidNutritionProfileTab,
  FattyAcidNutritionProfileTab,
  LegacyNutritionProfile,
  MacroNutritionProfileTab,
  MineralNutritionProfileTab,
  NutritionItem,
  NutritionProfile,
  NutritionProfileV2,
  NutritionRawBasisType,
  VitaminNutritionProfileTab,
} from './types';

const MACRO_ALIASES: Record<string, keyof NutritionProfileV2['macros']> = {
  energykcal: 'energyKcal',
  moisture: 'moisture',
  protein: 'crudeProtein',
  crudeprotein: 'crudeProtein',
  '粗蛋白': 'crudeProtein',
  crudefat: 'crudeFat',
  ash: 'ash',
  carbohydrate: 'carbohydrate',
  fiber: 'fiber',
  solublefiber: 'solubleFiber',
  insolublefiber: 'insolubleFiber',
};

const MINERAL_ALIASES: Record<string, keyof NutritionProfileV2['minerals']> = {
  calcium: 'calcium',
  ca: 'calcium',
  '钙': 'calcium',
  phosphorus: 'phosphorus',
  p: 'phosphorus',
  '磷': 'phosphorus',
  potassium: 'potassium',
  sodium: 'sodium',
  magnesium: 'magnesium',
  chloride: 'chloride',
  iron: 'iron',
  zinc: 'zinc',
  copper: 'copper',
  manganese: 'manganese',
  selenium: 'selenium',
  iodine: 'iodine',
  i: 'iodine',
  '碘': 'iodine',
};

function createRecord<TKey extends readonly string[]>(
  keys: TKey,
): { [K in TKey[number]]: number | null } {
  return Object.fromEntries(
    keys.map((key) => [key, null]),
  ) as { [K in TKey[number]]: number | null };
}

export function createEmptyNutritionProfile(): NutritionProfileV2 {
  return {
    meta: { rawBasisType: 'PER_100_G' },
    macros: createRecord(MACRO_NUTRIENT_KEYS),
    minerals: createRecord(MINERAL_NUTRIENT_KEYS),
    vitamins: createRecord(VITAMIN_NUTRIENT_KEYS),
    fattyAcids: createRecord(FATTY_ACID_NUTRIENT_KEYS),
    aminoAcids: createRecord(AMINO_ACID_NUTRIENT_KEYS),
    customItems: [],
  };
}

function isRawBasisType(value: unknown): value is NutritionRawBasisType {
  return (
    value === 'PER_100_G' ||
    value === 'PER_100_ML' ||
    value === 'PER_1_G' ||
    value === 'PER_1_ML' ||
    value === 'PER_SERVING'
  );
}

function mapLegacyBasisType(
  basisType: NutritionItem['basisType'] | undefined,
): NutritionRawBasisType {
  if (basisType === 'PER_1_PCS') {
    return 'PER_SERVING';
  }

  return isRawBasisType(basisType) ? basisType : 'PER_100_G';
}

function normalizeAlias(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[_\s-]+/g, '');
}

function assignLegacyItem(
  profile: NutritionProfileV2,
  item: NutritionItem,
): void {
  const nutrientCode = normalizeAlias(item.nutrientCode);
  const nutrientName = normalizeAlias(item.nutrientName);
  const macroKey = MACRO_ALIASES[nutrientCode] ?? MACRO_ALIASES[nutrientName];
  if (macroKey) {
    profile.macros[macroKey] = item.value;
    return;
  }

  const mineralKey =
    MINERAL_ALIASES[nutrientCode] ?? MINERAL_ALIASES[nutrientName];
  if (mineralKey) {
    profile.minerals[mineralKey] = item.value;
    return;
  }

  profile.customItems.push({
    name: item.nutrientName,
    value: item.value,
    unit: item.unit,
    rawBasisType: mapLegacyBasisType(item.basisType),
    note: item.notes ?? null,
  });
}

export function isLegacyNutritionProfile(
  input: unknown,
): input is LegacyNutritionProfile {
  return !!input && typeof input === 'object' && Array.isArray((input as any).items);
}

export function ensureProfileDefaults(
  input: NutritionProfileV2,
): NutritionProfileV2 {
  const empty = createEmptyNutritionProfile();

  return {
    meta: {
      ...empty.meta,
      ...(input.meta ?? {}),
      rawBasisType: isRawBasisType(input.meta?.rawBasisType)
        ? input.meta.rawBasisType
        : 'PER_100_G',
    },
    macros: {
      ...empty.macros,
      ...(input.macros ?? {}),
    } as MacroNutritionProfileTab,
    minerals: {
      ...empty.minerals,
      ...(input.minerals ?? {}),
    } as MineralNutritionProfileTab,
    vitamins: {
      ...empty.vitamins,
      ...(input.vitamins ?? {}),
    } as VitaminNutritionProfileTab,
    fattyAcids: {
      ...empty.fattyAcids,
      ...(input.fattyAcids ?? {}),
    } as FattyAcidNutritionProfileTab,
    aminoAcids: {
      ...empty.aminoAcids,
      ...(input.aminoAcids ?? {}),
    } as AminoAcidNutritionProfileTab,
    customItems: Array.isArray(input.customItems) ? input.customItems : [],
  };
}

/**
 * Explicit migration helper that upgrades legacy items[] into grouped v2 data.
 * Do not use on default runtime read/write paths while legacy admin compatibility is required.
 */
export function normalizeNutritionProfile(
  input: NutritionProfile | null | undefined,
): NutritionProfileV2 | null {
  if (!input) return null;
  if (!isLegacyNutritionProfile(input)) return ensureProfileDefaults(input);

  const profile = createEmptyNutritionProfile();
  profile.meta.rawBasisType = mapLegacyBasisType(input.items[0]?.basisType);

  for (const item of input.items) {
    assignLegacyItem(profile, item);
  }

  return profile;
}

export const upgradeNutritionProfileToV2 = normalizeNutritionProfile;

/**
 * 归一化结果的**读路径缓存**（2026-10-16 加）。
 *
 * ## 为什么要有它
 *
 * `normalizeNutritionProfile` 每次都会重建整份空档案（5 个 tab，每个走
 * `Object.fromEntries(keys.map(...))`）。而读路径上它被**反复**调用：
 *
 *   · `nutrition-profile-reader.ts` 的三个读函数各调一次；
 *   · `nutrition-field-catalog.getNutritionProfileFieldValue` 里**还调一次**。
 *
 * 一次配方评估 = 食材数 × 目标营养素数（实测 137 条）次字段读取。
 * 15 个食材实测要 **679ms**，其中绝大部分是这种重复重建 ——
 * 编辑器里每敲一下重量就卡这么久。
 *
 * ## 为什么用 WeakMap
 *
 * 以 profile 对象本身作键：同一次评估里传的是同一个对象，命中；
 * 不同评估之间是不同对象，不会串。WeakMap 不阻止回收，也不会泄漏。
 *
 * ## 为什么冻结
 *
 * 原本每次都返回**新对象**，调用方即使误写也只影响自己。缓存之后大家共用同一个，
 * 误写就会串数据。冻结把"目前没人写"变成"结构上写不了" —— 真有人写会当场报错，
 * 而不是静默算出一个错的营养值（那关系到狗的健康）。
 *
 * ## 边界（重要）
 *
 * **只给读路径用**，不要用在写路径上：
 *   · 写路径继续调原始 `normalizeNutritionProfile`，行为完全不变；
 *   · 使用方目前只有 `nutrition-profile-reader.ts` 与 `nutrition-field-catalog.ts`
 *     这两个纯读模块；
 *   · 调用方**不得改写**返回值（已冻结）；也不得在拿到结果后去改**入参**
 *     再指望重新归一化（缓存不会失效）。
 */
const normalizedProfileCache = new WeakMap<object, NutritionProfileV2>();

export function normalizeNutritionProfileCached(
  input: NutritionProfile | null | undefined,
): NutritionProfileV2 | null {
  if (!input || typeof input !== 'object') {
    return normalizeNutritionProfile(input);
  }

  const cached = normalizedProfileCache.get(input);
  if (cached) return cached;

  const normalized = normalizeNutritionProfile(input);
  if (!normalized) return null;

  Object.freeze(normalized.meta);
  Object.freeze(normalized.macros);
  Object.freeze(normalized.minerals);
  Object.freeze(normalized.vitamins);
  Object.freeze(normalized.fattyAcids);
  Object.freeze(normalized.aminoAcids);
  if (Array.isArray(normalized.customItems)) {
    Object.freeze(normalized.customItems);
  }
  Object.freeze(normalized);

  normalizedProfileCache.set(input, normalized);
  return normalized;
}

/**
 * Safe runtime read helper while the legacy admin editor still expects items[].
 * Legacy payloads stay legacy; structured v2 payloads get defaults filled in.
 */
export function normalizeNutritionProfileForRead(
  input: NutritionProfile | null | undefined,
): NutritionProfile | null {
  if (!input) return null;
  if (isLegacyNutritionProfile(input)) return input;

  return ensureProfileDefaults(input);
}

/**
 * Safe runtime write helper while default admin writes still submit legacy items[].
 * Use this on create/update paths that must not silently upgrade legacy payloads.
 */
export function normalizeNutritionProfileForWrite(
  input: NutritionProfile | null | undefined,
): NutritionProfile | null {
  if (!input) return null;
  if (isLegacyNutritionProfile(input)) return input;

  return ensureProfileDefaults(input);
}

/**
 * Persistence helper for current runtime write paths.
 * Legacy payloads stay legacy; structured v2 payloads stay v2 with defaults filled in.
 */
export function denormalizeNutritionProfileForPersistence(
  input: NutritionProfile | null | undefined,
): NutritionProfile | null {
  return normalizeNutritionProfileForWrite(input);
}

const SEMANTIC_META_STRING_KEYS = [
  'rawBasisType',
  'servingUnitLabel',
  'amountUnitLabel',
  'usageUnit',
] as const;

const SEMANTIC_META_NUMBER_KEYS = [
  'servingWeightG',
  'densityGPerMl',
  'ediblePortionRate',
] as const;

const SEMANTIC_META_BOOL_KEYS = ['isEdiblePortionBasis'] as const;

function semanticNumberEqual(a: unknown, b: unknown, eps = 1e-6): boolean {
  const aEmpty = a === undefined || a === null || a === '';
  const bEmpty = b === undefined || b === null || b === '';
  if (aEmpty && bEmpty) return true;
  if (aEmpty || bEmpty) return false;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return Math.abs(na - nb) <= eps;
  }
  return a === b;
}

function semanticStringEqual(a: unknown, b: unknown): boolean {
  const sa = a === undefined || a === null ? '' : String(a).trim();
  const sb = b === undefined || b === null ? '' : String(b).trim();
  return sa === sb;
}

function semanticBoolEqual(a: unknown, b: unknown): boolean {
  if (a === undefined || a === null) {
    return b === undefined || b === null;
  }
  if (b === undefined || b === null) return false;
  return Boolean(a) === Boolean(b);
}

function canonicalCustomItems(
  items: unknown,
): Array<{ name: string; unit: string; rawBasisType: string; value: number }> {
  if (!Array.isArray(items)) return [];
  return items
    .map((item: any) => ({
      name: String(item?.name ?? '').trim(),
      unit: String(item?.unit ?? '').trim(),
      rawBasisType: String(item?.rawBasisType ?? 'PER_100_G').trim() || 'PER_100_G',
      value: Number(item?.value ?? NaN),
    }))
    .sort((x, y) => {
      const kx = `${x.name}|${x.unit}|${x.rawBasisType}`;
      const ky = `${y.name}|${y.unit}|${y.rawBasisType}`;
      return kx.localeCompare(ky);
    });
}

/**
 * 语义级营养档案比较器：
 * - 忽略 JSON 键顺序、null 与 undefined、以及非计算元信息（sourceForms/fieldSources/sourceVersion/versionNote/attachments 等）
 * - 仅比较影响营养计算的核心 meta 字段、5 个 tab 全部标准营养素数值（误差 1e-6）、及归一化后的 customItems
 */
export function areNutritionProfilesSemanticallyEqual(
  a: NutritionProfile | null | undefined,
  b: NutritionProfile | null | undefined,
): boolean {
  const aNull = a === undefined || a === null;
  const bNull = b === undefined || b === null;
  if (aNull && bNull) return true;
  if (aNull || bNull) return false;

  const na = normalizeNutritionProfile(a);
  const nb = normalizeNutritionProfile(b);
  if (!na && !nb) return true;
  if (!na || !nb) return false;

  const metaA = (na.meta ?? {}) as unknown as Record<string, unknown>;
  const metaB = (nb.meta ?? {}) as unknown as Record<string, unknown>;
  for (const key of SEMANTIC_META_STRING_KEYS) {
    if (!semanticStringEqual(metaA[key], metaB[key])) return false;
  }
  for (const key of SEMANTIC_META_NUMBER_KEYS) {
    if (!semanticNumberEqual(metaA[key], metaB[key])) return false;
  }
  for (const key of SEMANTIC_META_BOOL_KEYS) {
    if (!semanticBoolEqual(metaA[key], metaB[key])) return false;
  }

  const tabs: Array<[Record<string, unknown>, Record<string, unknown>, readonly string[]]> = [
    [na.macros as any, nb.macros as any, MACRO_NUTRIENT_KEYS],
    [na.minerals as any, nb.minerals as any, MINERAL_NUTRIENT_KEYS],
    [na.vitamins as any, nb.vitamins as any, VITAMIN_NUTRIENT_KEYS],
    [na.fattyAcids as any, nb.fattyAcids as any, FATTY_ACID_NUTRIENT_KEYS],
    [na.aminoAcids as any, nb.aminoAcids as any, AMINO_ACID_NUTRIENT_KEYS],
  ];
  for (const [tabA, tabB, keys] of tabs) {
    for (const key of keys) {
      if (!semanticNumberEqual(tabA?.[key], tabB?.[key])) return false;
    }
  }

  const customA = canonicalCustomItems(na.customItems);
  const customB = canonicalCustomItems(nb.customItems);
  if (customA.length !== customB.length) return false;
  for (let i = 0; i < customA.length; i += 1) {
    const ca = customA[i];
    const cb = customB[i];
    if (
      ca.name !== cb.name ||
      ca.unit !== cb.unit ||
      ca.rawBasisType !== cb.rawBasisType ||
      !semanticNumberEqual(
        Number.isFinite(ca.value) ? ca.value : null,
        Number.isFinite(cb.value) ? cb.value : null,
      )
    ) {
      return false;
    }
  }

  return true;
}
