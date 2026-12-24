/**
 * 包材自动扣减规则配置（2026-12-21 老板重定口径）
 *
 * 业务规则总览：
 * 1. 鲜食订单：
 *    - 生产全部完工（进入急冻 / 自用结案）时扣内包装：
 *      · 食品真空袋：按每道菜 × 每种规格的克数选档（<70 / 70~119 / 120~199 / ≥200），按袋数扣
 *      · 20×30cm 鲜食自封袋 & 70×100mm 产品标签：按「每道菜 × 每种规格」分别向上取整，
 *        每 20 / 10 / 5 / 3 袋扣 1 个自封袋 + 1 张产品标签
 *    - 确认发货时扣外包装（一票发货 & 单笔发货均扣；自用单不扣）：
 *      · 泡沫箱 × 1 + 对应保温袋（可配置不套，如 6 号箱）+ 对应冰袋数（3号=5 / 4号=3 / 6号=2）
 * 2. 试吃装：
 *    - 备货锅完工时扣内包装：食品真空袋 × 实际产出袋数（无则计划袋数）+ 70×100mm 产品标签 × 每袋 1 张
 *    - 确认发货时扣：20×30cm 鲜食自封袋（每个食谱 1 个）+ 泡沫箱 / 保温袋 / 冰袋
 * 3. 补剂商城订单：
 *    - 统一在确认发货时扣（移除分装时扣减）：
 *      · 补剂铝箔分装袋（每项按 bags 扣）：
 *        - 6×8cm：粉剂 <10g | 胶囊 ≤2粒 | 片剂 ≤3片
 *        - 8×11cm：粉剂 10~25g(含) | 胶囊 >2且≤5粒 | 片剂 >3且≤15片
 *        - 10×15cm：粉剂 >25g | 胶囊 >5粒 | 片剂 >15片
 *      · 40×60mm 补剂标签：每个铝箔袋 1 张 + 每套自封袋封面 1 张
 *      · 10×20cm 补剂分装自封袋：每份 1 个（按订单 portionMultiplier）
 *      · 干燥剂：每个补剂自封袋 1 包（按订单 portionMultiplier）
 *      · 外包装（仅正常快递发货扣，自用单不扣）：6 号泡沫箱 × 箱数(默认1) + 冰袋 × 2/箱（不套保温袋）
 */

export type VacuumBagTierKey = string;
export type SupplementPouchTierKey = 'small6x8' | 'medium8x11' | 'large10x15';

export interface VacuumBagTierConfig {
  key: VacuumBagTierKey;
  label: string;
  /** 单袋最小克数（含），null 表示不设下限（0g 起） */
  minSpecG: number | null;
  /** 单袋最大克数（不含），null 表示不设上限（及以上） */
  maxSpecG: number | null;
  /** 对应的食品真空袋原料 ID */
  vacuumBagIngredientId: string | null;
  /** 每多少个真空袋扣 1 个 20×30cm 鲜食自封袋（向上取整） */
  bagsPerZipAndLabel: number;
}

export interface ShippingBoxPairingConfig {
  /** 泡沫箱原料 ID */
  boxIngredientId: string;
  /** 配套保温袋原料 ID；null 表示不套保温袋（例如 6 号泡沫箱） */
  thermalBagIngredientId: string | null;
  /** 标配冰袋个数 */
  icePacks: number;
}

export interface SupplementPouchTiersConfig {
  small6x8IngredientId: string | null;
  medium8x11IngredientId: string | null;
  large10x15IngredientId: string | null;
}

export interface PackagingDeductionConfig {
  /** 分场景开关（需总开关 packagingDeductionEnabled 也为 true 才生效） */
  freshProductionEnabled: boolean;
  freshShippingEnabled: boolean;
  supplementShippingEnabled: boolean;

  /** 鲜食 / 试吃装：4 档（可自定义增删与修改区间）食品真空袋及自封袋换算比例 */
  vacuumBagTiers: VacuumBagTierConfig[];
  /** 鲜食 / 试吃装：20×30cm 鲜食自封袋原料 ID */
  freshZipBagIngredientId: string | null;
  /** 鲜食订单：每个 20×30cm 鲜食自封袋配几张 70×100mm 产品标签（默认 1 张，即 1:1） */
  freshLabelsPerZipBag: number;

  /** 外箱与冷链配套表（泡沫箱 → 保温袋(可空) + 冰袋个数） */
  boxPairings: ShippingBoxPairingConfig[];

  /** 补剂商城：3 档铝箔分装袋 */
  supplementPouchTiers: SupplementPouchTiersConfig;
  /** 补剂商城：40×60mm 补剂标签原料 ID */
  supplementLabelIngredientId: string | null;
  /** 补剂商城：10×20cm 补剂分装自封袋原料 ID */
  supplementZipBagIngredientId: string | null;
  /** 补剂商城：干燥剂原料 ID（每个自封袋 1 包） */
  supplementDesiccantIngredientId: string | null;
  /** 补剂商城：默认外箱（6 号泡沫箱，不套保温袋） */
  supplementBoxIngredientId: string | null;
  /** 补剂商城：每箱标配冰袋个数（默认 2） */
  supplementIcePacksPerBox: number;
}

export interface PackagingIngredientOption {
  id: string;
  name: string;
  brand?: string | null;
  productModel?: string | null;
  baseUnit?: string | null;
  unitDisplayLabel?: string | null;
  weightG?: number | null;
  maxCapacityG?: number | null;
}

export interface PackagingCompletenessIssue {
  scenario: 'fresh_production' | 'fresh_shipping' | 'supplement_shipping';
  field: string;
  label: string;
  message: string;
}

export const DEFAULT_VACUUM_BAG_TIERS: readonly VacuumBagTierConfig[] = [
  {
    key: 'lt70',
    label: '小于 70g',
    minSpecG: null,
    maxSpecG: 70,
    vacuumBagIngredientId: null,
    bagsPerZipAndLabel: 20,
  },
  {
    key: '70_119',
    label: '70g ～ 119g',
    minSpecG: 70,
    maxSpecG: 120,
    vacuumBagIngredientId: null,
    bagsPerZipAndLabel: 10,
  },
  {
    key: '120_199',
    label: '120g ～ 199g',
    minSpecG: 120,
    maxSpecG: 200,
    vacuumBagIngredientId: null,
    bagsPerZipAndLabel: 5,
  },
  {
    key: 'gte200',
    label: '200g 及以上',
    minSpecG: 200,
    maxSpecG: null,
    vacuumBagIngredientId: null,
    bagsPerZipAndLabel: 3,
  },
];

export function formatVacuumBagTierLabel(
  minSpecG: number | null,
  maxSpecG: number | null,
): string {
  if (minSpecG === null && maxSpecG === null) return '全部规格';
  if (minSpecG === null && maxSpecG !== null) return `小于 ${maxSpecG}g`;
  if (minSpecG !== null && maxSpecG === null) return `${minSpecG}g 及以上`;
  const min = minSpecG as number;
  const max = maxSpecG as number;
  if (Number.isInteger(min) && Number.isInteger(max) && max - min >= 1) {
    return `${min}g ～ ${max - 1}g`;
  }
  return `${min}g ～ <${max}g`;
}

export const DEFAULT_BOX_ICE_PACKS_BY_NUMBER: Record<string, number> = {
  '3': 5,
  '4': 3,
  '6': 2,
};

export function createDefaultPackagingDeductionConfig(): PackagingDeductionConfig {
  return {
    freshProductionEnabled: true,
    freshShippingEnabled: true,
    supplementShippingEnabled: true,
    vacuumBagTiers: DEFAULT_VACUUM_BAG_TIERS.map((tier) => ({ ...tier })),
    freshZipBagIngredientId: null,
    freshLabelsPerZipBag: 1,
    boxPairings: [],
    supplementPouchTiers: {
      small6x8IngredientId: null,
      medium8x11IngredientId: null,
      large10x15IngredientId: null,
    },
    supplementLabelIngredientId: null,
    supplementZipBagIngredientId: null,
    supplementDesiccantIngredientId: null,
    supplementBoxIngredientId: null,
    supplementIcePacksPerBox: 2,
  };
}

function cleanId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanPositiveInt(value: unknown, fallback: number): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return parsed;
}

function cleanNonNegativeInt(value: unknown, fallback: number): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

function cleanNullableSpecG(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

export function sortVacuumBagTiers(
  tiers: readonly VacuumBagTierConfig[],
): VacuumBagTierConfig[] {
  return [...tiers].sort((a, b) => {
    const aMin = a.minSpecG ?? -Infinity;
    const bMin = b.minSpecG ?? -Infinity;
    if (aMin !== bMin) return aMin - bMin;
    const aMax = a.maxSpecG ?? Infinity;
    const bMax = b.maxSpecG ?? Infinity;
    return aMax - bMax;
  });
}

export function normalizePackagingDeductionConfig(
  raw: unknown,
): PackagingDeductionConfig {
  const defaults = createDefaultPackagingDeductionConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const obj = raw as Record<string, unknown>;

  const rawTiers = Array.isArray(obj.vacuumBagTiers) ? obj.vacuumBagTiers : [];
  const defaultByKey = new Map(
    DEFAULT_VACUUM_BAG_TIERS.map((tier) => [tier.key, tier]),
  );

  let vacuumBagTiers: VacuumBagTierConfig[];
  if (rawTiers.length > 0) {
    const seenKeys = new Set<string>();
    const parsedTiers: VacuumBagTierConfig[] = [];
    for (let idx = 0; idx < rawTiers.length; idx += 1) {
      const item = rawTiers[idx];
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const rawKey =
        typeof row.key === 'string' && row.key.trim()
          ? row.key.trim()
          : `tier_${idx + 1}`;
      const key = seenKeys.has(rawKey) ? `${rawKey}_${idx + 1}` : rawKey;
      seenKeys.add(key);

      const fallbackDef = defaultByKey.get(rawKey);
      const hasMin = 'minSpecG' in row;
      const hasMax = 'maxSpecG' in row;
      const minSpecG = hasMin
        ? cleanNullableSpecG(row.minSpecG)
        : (fallbackDef?.minSpecG ?? null);
      const maxSpecG = hasMax
        ? cleanNullableSpecG(row.maxSpecG)
        : (fallbackDef?.maxSpecG ?? null);

      parsedTiers.push({
        key,
        label: formatVacuumBagTierLabel(minSpecG, maxSpecG),
        minSpecG,
        maxSpecG,
        vacuumBagIngredientId: cleanId(row.vacuumBagIngredientId),
        bagsPerZipAndLabel: cleanPositiveInt(
          row.bagsPerZipAndLabel,
          fallbackDef?.bagsPerZipAndLabel ?? 10,
        ),
      });
    }
    vacuumBagTiers =
      parsedTiers.length > 0
        ? sortVacuumBagTiers(parsedTiers)
        : defaults.vacuumBagTiers;
  } else {
    vacuumBagTiers = defaults.vacuumBagTiers;
  }

  const rawPairings = Array.isArray(obj.boxPairings) ? obj.boxPairings : [];
  const seenBoxes = new Set<string>();
  const boxPairings: ShippingBoxPairingConfig[] = [];
  for (const item of rawPairings) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const boxId = cleanId(row.boxIngredientId);
    if (!boxId || seenBoxes.has(boxId)) continue;
    seenBoxes.add(boxId);
    boxPairings.push({
      boxIngredientId: boxId,
      thermalBagIngredientId: cleanId(row.thermalBagIngredientId),
      icePacks: cleanNonNegativeInt(row.icePacks, 3),
    });
  }

  const rawPouches =
    obj.supplementPouchTiers && typeof obj.supplementPouchTiers === 'object'
      ? (obj.supplementPouchTiers as Record<string, unknown>)
      : {};

  return {
    freshProductionEnabled:
      typeof obj.freshProductionEnabled === 'boolean'
        ? obj.freshProductionEnabled
        : defaults.freshProductionEnabled,
    freshShippingEnabled:
      typeof obj.freshShippingEnabled === 'boolean'
        ? obj.freshShippingEnabled
        : defaults.freshShippingEnabled,
    supplementShippingEnabled:
      typeof obj.supplementShippingEnabled === 'boolean'
        ? obj.supplementShippingEnabled
        : defaults.supplementShippingEnabled,
    vacuumBagTiers,
    freshZipBagIngredientId: cleanId(obj.freshZipBagIngredientId),
    freshLabelsPerZipBag: Math.min(
      10,
      cleanNonNegativeInt(
        obj.freshLabelsPerZipBag,
        defaults.freshLabelsPerZipBag,
      ),
    ),
    boxPairings,
    supplementPouchTiers: {
      small6x8IngredientId: cleanId(rawPouches.small6x8IngredientId),
      medium8x11IngredientId: cleanId(rawPouches.medium8x11IngredientId),
      large10x15IngredientId: cleanId(rawPouches.large10x15IngredientId),
    },
    supplementLabelIngredientId: cleanId(obj.supplementLabelIngredientId),
    supplementZipBagIngredientId: cleanId(obj.supplementZipBagIngredientId),
    supplementDesiccantIngredientId: cleanId(
      obj.supplementDesiccantIngredientId,
    ),
    supplementBoxIngredientId: cleanId(obj.supplementBoxIngredientId),
    supplementIcePacksPerBox: cleanNonNegativeInt(
      obj.supplementIcePacksPerBox,
      defaults.supplementIcePacksPerBox,
    ),
  };
}

/** 按单袋克数匹配真空袋档位（支持自定义规格区间，自动按克重升序匹配） */
export function selectVacuumBagTier(
  tiers: readonly VacuumBagTierConfig[],
  specG: number,
): VacuumBagTierConfig {
  const list = sortVacuumBagTiers(
    tiers.length > 0 ? tiers : DEFAULT_VACUUM_BAG_TIERS,
  );
  const matched = list.find((tier) => {
    const geMin = tier.minSpecG === null || specG >= tier.minSpecG;
    const ltMax = tier.maxSpecG === null || specG < tier.maxSpecG;
    return geMin && ltMax;
  });
  if (matched) return matched;
  // 若人工改区间时留下了空档，兜底挑最接近且上限能盖住的档位，避免报错卡住完工
  const nearestAbove = list.find(
    (tier) => tier.maxSpecG === null || specG < tier.maxSpecG,
  );
  return nearestAbove ?? list[list.length - 1]!;
}

/** 校验单袋规格区间是否连续、无重叠、无空档、首尾全覆盖 */
export function validateVacuumBagTiers(
  tiers: readonly VacuumBagTierConfig[],
): PackagingCompletenessIssue[] {
  const issues: PackagingCompletenessIssue[] = [];
  if (!tiers || tiers.length === 0) {
    issues.push({
      scenario: 'fresh_production',
      field: 'vacuumBagTiers',
      label: '单袋规格区间',
      message: '至少需要配置 1 个单袋规格区间',
    });
    return issues;
  }

  const sorted = sortVacuumBagTiers(tiers);
  for (const tier of sorted) {
    const label = formatVacuumBagTierLabel(tier.minSpecG, tier.maxSpecG);
    if (
      tier.minSpecG !== null &&
      tier.maxSpecG !== null &&
      tier.minSpecG >= tier.maxSpecG
    ) {
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${tier.key}`,
        label: `单袋规格区间（${label}）`,
        message: `最小克数（${tier.minSpecG}g）必须小于最大克数（${tier.maxSpecG}g）`,
      });
    }
    if (!Number.isFinite(tier.bagsPerZipAndLabel) || tier.bagsPerZipAndLabel < 1) {
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${tier.key}`,
        label: `鲜食自封袋比例（${label}）`,
        message: '每多少袋扣 1 个自封袋必须为大于等于 1 的整数',
      });
    }
  }

  const first = sorted[0]!;
  if (first.minSpecG !== null && first.minSpecG > 0) {
    issues.push({
      scenario: 'fresh_production',
      field: 'vacuumBagTiers.lowerBound',
      label: '单袋规格区间',
      message: `最小档位从 ${first.minSpecG}g 起，0g ～ ${first.minSpecG - 1}g 存在空档（建议第一档最小克数留空）`,
    });
  }

  const last = sorted[sorted.length - 1]!;
  if (last.maxSpecG !== null) {
    issues.push({
      scenario: 'fresh_production',
      field: 'vacuumBagTiers.upperBound',
      label: '单袋规格区间',
      message: `最大档位止于 ${last.maxSpecG}g，${last.maxSpecG}g 及以上存在空档（建议最后一档最大克数留空）`,
    });
  }

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    const prevLabel = formatVacuumBagTierLabel(prev.minSpecG, prev.maxSpecG);
    const currLabel = formatVacuumBagTierLabel(curr.minSpecG, curr.maxSpecG);

    if (prev.maxSpecG === null) {
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${curr.key}`,
        label: '单袋规格区间重叠',
        message: `「${prevLabel}」未设上限，与「${currLabel}」重叠`,
      });
    } else if (curr.minSpecG === null || curr.minSpecG < prev.maxSpecG) {
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${curr.key}`,
        label: '单袋规格区间重叠',
        message: `「${prevLabel}」与「${currLabel}」存在重叠`,
      });
    } else if (curr.minSpecG > prev.maxSpecG) {
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${curr.key}`,
        label: '单袋规格区间空档',
        message: `${prev.maxSpecG}g ～ ${curr.minSpecG - 1}g 存在空档，没有匹配档位`,
      });
    }
  }

  return issues;
}

/** 计算自封袋 / 产品标签数量（向上取整） */
export function calcFreshZipAndLabelCount(
  bags: number,
  bagsPerZipAndLabel: number,
): number {
  const safeBags = Math.floor(Number(bags) || 0);
  if (safeBags <= 0) return 0;
  const divisor = Math.max(1, Math.floor(Number(bagsPerZipAndLabel) || 1));
  return Math.ceil(safeBags / divisor);
}

/** 粉剂按「平勺」计量时的默认单勺克重（目前唯一使用平勺的海藻粉：1 平勺 = 90mg = 0.09g） */
export const DEFAULT_POWDER_SCOOP_GRAMS = 0.09;

/**
 * 补剂铝箔袋 3 档匹配规则（无重叠连续区间）：
 * - 粉剂（POWDER）：< 10g → 6×8；10g ~ 25g（含）→ 8×11；> 25g → 10×15
 *   · 单位为 mg/毫克 时自动换算为克（÷1000）
 *   · 单位为 平勺/勺 时按默认单勺克重（0.09g，海藻粉 90mg/平勺）换算为克
 * - 胶囊（CAPSULE）：≤ 2 粒 → 6×8；> 2 且 ≤ 5 粒 → 8×11；> 5 粒 → 10×15
 * - 片剂（TABLET）：≤ 3 片 → 6×8；> 3 且 ≤ 15 片 → 8×11；> 15 片 → 10×15
 */
export function selectSupplementPouchTierKey(
  physicalForm: string | null | undefined,
  packedAmount: number,
  unit?: string | null,
): SupplementPouchTierKey | null {
  const amount = Number(packedAmount);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const normalizedForm = String(physicalForm || '').toUpperCase();
  const normalizedUnit = String(unit || '').trim().toLowerCase();

  const effectiveForm =
    normalizedForm === 'POWDER' ||
    normalizedForm === 'CAPSULE' ||
    normalizedForm === 'TABLET'
      ? normalizedForm
      : normalizedUnit.includes('粒') || normalizedUnit.includes('颗')
        ? 'CAPSULE'
        : normalizedUnit.includes('片')
          ? 'TABLET'
          : normalizedUnit === 'g' ||
              normalizedUnit === 'mg' ||
              normalizedUnit.includes('克') ||
              normalizedUnit.includes('勺')
            ? 'POWDER'
            : null;

  if (effectiveForm === 'POWDER') {
    let grams = amount;
    if (normalizedUnit === 'mg' || normalizedUnit.includes('毫克')) {
      grams = amount / 1000;
    } else if (normalizedUnit.includes('勺')) {
      grams = amount * DEFAULT_POWDER_SCOOP_GRAMS;
    }
    if (grams < 10) return 'small6x8';
    if (grams <= 25) return 'medium8x11';
    return 'large10x15';
  }
  if (effectiveForm === 'CAPSULE') {
    if (amount <= 2) return 'small6x8';
    if (amount <= 5) return 'medium8x11';
    return 'large10x15';
  }
  if (effectiveForm === 'TABLET') {
    if (amount <= 3) return 'small6x8';
    if (amount <= 15) return 'medium8x11';
    return 'large10x15';
  }
  return null;
}

function normText(item: PackagingIngredientOption): string {
  return `${item.name || ''} ${item.productModel || ''} ${item.brand || ''}`
    .toLowerCase()
    .replace(/[×xX＊]/g, '*');
}

function hasDim(text: string, a: number, b: number): boolean {
  const re = new RegExp(`(?:^|[^0-9])(${a}\\*${b}|${b}\\*${a})(?:[^0-9]|$)`);
  return re.test(text);
}

export function extractBoxNumber(item: {
  name?: string | null;
  productModel?: string | null;
}): string {
  const combined = `${item.productModel || ''} ${item.name || ''}`;
  const match = combined.match(/(\d+)\s*号/);
  return match ? match[1] : '';
}

/**
 * 根据原料管理里的 PACKAGING 档案智能推荐默认绑定，方便管理员一键匹配再人工核对。
 */
export function suggestPackagingDeductionConfig(
  ingredients: readonly PackagingIngredientOption[],
): {
  defaultProductLabelId: string | null;
  defaultIcePackId: string | null;
  packagingDeductionConfig: PackagingDeductionConfig;
} {
  const config = createDefaultPackagingDeductionConfig();

  const vacuumBags = ingredients
    .filter((item) => item.name.includes('食品真空袋'))
    .sort((a, b) => (a.weightG || 0) - (b.weightG || 0));

  const findVacuumByDim = (a: number, b: number, fallbackIdx: number) =>
    vacuumBags.find((item) => hasDim(normText(item), a, b))?.id ??
    vacuumBags[fallbackIdx]?.id ??
    null;

  config.vacuumBagTiers = [
    {
      ...DEFAULT_VACUUM_BAG_TIERS[0],
      vacuumBagIngredientId: findVacuumByDim(10, 15, 0),
    },
    {
      ...DEFAULT_VACUUM_BAG_TIERS[1],
      vacuumBagIngredientId: findVacuumByDim(12, 17, 1),
    },
    {
      ...DEFAULT_VACUUM_BAG_TIERS[2],
      vacuumBagIngredientId: findVacuumByDim(15, 20, 2),
    },
    {
      ...DEFAULT_VACUUM_BAG_TIERS[3],
      vacuumBagIngredientId: findVacuumByDim(20, 25, 3),
    },
  ];

  // 20×30cm 鲜食自封袋
  config.freshZipBagIngredientId =
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('自封袋') && hasDim(text, 20, 30);
    })?.id ??
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('鲜食') && text.includes('自封袋');
    })?.id ??
    null;

  // 70×100mm 产品标签
  const defaultProductLabelId =
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('标签') && hasDim(text, 70, 100);
    })?.id ??
    ingredients.find((item) => item.name.includes('产品标签'))?.id ??
    null;

  // 冰袋
  const defaultIcePackId =
    ingredients.find((item) => item.name.includes('冰袋'))?.id ?? null;

  // 泡沫箱配套表（6 号箱默认不套保温袋 + 2 个冰袋）
  const foamBoxes = ingredients.filter((item) => item.name.includes('泡沫箱'));
  const thermalBags = ingredients.filter((item) => item.name.includes('保温袋'));
  config.boxPairings = foamBoxes.map((box) => {
    const boxNum = extractBoxNumber(box);
    const noThermal = boxNum === '6';
    const thermal = noThermal
      ? null
      : (thermalBags.find((bag) =>
          `${bag.productModel || ''} ${bag.name || ''}`.includes(
            `适配${boxNum}号`,
          ),
        ) ?? null);
    return {
      boxIngredientId: box.id,
      thermalBagIngredientId: thermal?.id ?? null,
      icePacks: DEFAULT_BOX_ICE_PACKS_BY_NUMBER[boxNum] ?? 3,
    };
  });

  // 补剂铝箔袋 3 档：6×8 / 8×11 / 10×15（排除食品真空袋和铝箔保温袋）
  const supplementPouches = ingredients.filter((item) => {
    const text = normText(item);
    if (text.includes('食品真空袋') || text.includes('保温袋')) return false;
    return text.includes('铝箔') || text.includes('分装袋');
  });
  config.supplementPouchTiers = {
    small6x8IngredientId:
      supplementPouches.find((item) => hasDim(normText(item), 6, 8))?.id ?? null,
    medium8x11IngredientId:
      supplementPouches.find((item) => hasDim(normText(item), 8, 11))?.id ??
      null,
    large10x15IngredientId:
      supplementPouches.find((item) => hasDim(normText(item), 10, 15))?.id ??
      null,
  };

  // 40×60mm 补剂标签
  config.supplementLabelIngredientId =
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('标签') && hasDim(text, 40, 60);
    })?.id ?? null;

  // 10×20cm 补剂分装自封袋
  config.supplementZipBagIngredientId =
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('自封袋') && hasDim(text, 10, 20);
    })?.id ??
    ingredients.find((item) => {
      const text = normText(item);
      return text.includes('补剂') && text.includes('自封袋');
    })?.id ??
    null;

  // 干燥剂
  config.supplementDesiccantIngredientId =
    ingredients.find((item) => item.name.includes('干燥剂'))?.id ?? null;

  // 补剂默认外箱（6 号泡沫箱）
  config.supplementBoxIngredientId =
    foamBoxes.find((box) => extractBoxNumber(box) === '6')?.id ?? null;
  config.supplementIcePacksPerBox = 2;

  return {
    defaultProductLabelId,
    defaultIcePackId,
    packagingDeductionConfig: config,
  };
}

/** 体检：检查当前配置是否存在缺失或指向不存在档案的包材绑定 */
export function checkPackagingConfigCompleteness(input: {
  config: PackagingDeductionConfig;
  defaultProductLabelId: string | null;
  defaultIcePackId: string | null;
  validIngredientIds: ReadonlySet<string>;
}): PackagingCompletenessIssue[] {
  const { config, defaultProductLabelId, defaultIcePackId, validIngredientIds } =
    input;
  const issues: PackagingCompletenessIssue[] = [];

  const isMissing = (id: string | null | undefined) =>
    !id || !validIngredientIds.has(id);

  // 1. 鲜食 / 试吃装生产完工内包装（先检区间连续性与比例合法性）
  issues.push(...validateVacuumBagTiers(config.vacuumBagTiers));

  for (const tier of config.vacuumBagTiers) {
    if (isMissing(tier.vacuumBagIngredientId)) {
      const label = formatVacuumBagTierLabel(tier.minSpecG, tier.maxSpecG);
      issues.push({
        scenario: 'fresh_production',
        field: `vacuumBagTiers.${tier.key}`,
        label: `食品真空袋（${label}）`,
        message: `未绑定 ${label} 对应的食品真空袋档案`,
      });
    }
  }
  if (isMissing(config.freshZipBagIngredientId)) {
    issues.push({
      scenario: 'fresh_production',
      field: 'freshZipBagIngredientId',
      label: '鲜食自封袋（20×30cm）',
      message: '未绑定 20×30cm 鲜食自封袋档案（鲜食完工与试吃发货共用）',
    });
  }
  if (isMissing(defaultProductLabelId)) {
    issues.push({
      scenario: 'fresh_production',
      field: 'defaultProductLabelId',
      label: '产品标签（70×100mm）',
      message: '未绑定 70×100mm 产品标签档案',
    });
  }

  // 2. 鲜食 / 试吃装发货外包装
  if (isMissing(defaultIcePackId)) {
    issues.push({
      scenario: 'fresh_shipping',
      field: 'defaultIcePackId',
      label: '冰袋',
      message: '未绑定默认冰袋档案',
    });
  }
  if (config.boxPairings.length === 0) {
    issues.push({
      scenario: 'fresh_shipping',
      field: 'boxPairings',
      label: '泡沫箱配套表',
      message: '尚未配置泡沫箱对应的保温袋与冰袋个数',
    });
  } else {
    for (const pairing of config.boxPairings) {
      if (isMissing(pairing.boxIngredientId)) {
        issues.push({
          scenario: 'fresh_shipping',
          field: 'boxPairings',
          label: '泡沫箱配套表',
          message: '泡沫箱配套表里存在无效的泡沫箱档案',
        });
      }
      if (
        pairing.thermalBagIngredientId &&
        !validIngredientIds.has(pairing.thermalBagIngredientId)
      ) {
        issues.push({
          scenario: 'fresh_shipping',
          field: 'boxPairings',
          label: '泡沫箱配套表',
          message: '泡沫箱配套表里存在无效的保温袋档案',
        });
      }
    }
  }

  // 3. 补剂商城发货包材
  if (isMissing(config.supplementPouchTiers.small6x8IngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementPouchTiers.small6x8IngredientId',
      label: '补剂铝箔袋（6×8cm）',
      message: '未绑定 6×8cm 补剂铝箔分装袋档案',
    });
  }
  if (isMissing(config.supplementPouchTiers.medium8x11IngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementPouchTiers.medium8x11IngredientId',
      label: '补剂铝箔袋（8×11cm）',
      message: '未绑定 8×11cm 补剂铝箔分装袋档案',
    });
  }
  if (isMissing(config.supplementPouchTiers.large10x15IngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementPouchTiers.large10x15IngredientId',
      label: '补剂铝箔袋（10×15cm）',
      message: '未绑定 10×15cm 补剂铝箔分装袋档案',
    });
  }
  if (isMissing(config.supplementLabelIngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementLabelIngredientId',
      label: '补剂标签（40×60mm）',
      message: '未绑定 40×60mm 补剂标签档案',
    });
  }
  if (isMissing(config.supplementZipBagIngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementZipBagIngredientId',
      label: '补剂分装自封袋（10×20cm）',
      message: '未绑定 10×20cm 补剂分装自封袋档案',
    });
  }
  if (isMissing(config.supplementDesiccantIngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementDesiccantIngredientId',
      label: '干燥剂',
      message: '未绑定干燥剂档案（每个补剂自封袋扣 1 包）',
    });
  }
  if (isMissing(config.supplementBoxIngredientId)) {
    issues.push({
      scenario: 'supplement_shipping',
      field: 'supplementBoxIngredientId',
      label: '补剂外箱（6 号泡沫箱）',
      message: '未绑定补剂默认外箱（6 号泡沫箱）档案',
    });
  }

  return issues;
}
