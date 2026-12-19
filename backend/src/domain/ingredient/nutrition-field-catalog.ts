import { normalizeNutritionProfileCached } from './nutrition-profile.utils';
import type { NutritionProfile, NutritionProfileV2 } from './types';

export type NutritionFieldTab =
  | 'macros'
  | 'minerals'
  | 'vitamins'
  | 'fattyAcids'
  | 'aminoAcids';

export type NutritionQuantityKind = 'ENERGY' | 'MASS' | 'ACTIVITY' | 'RATIO';

export type NutritionConversionPolicy =
  | 'DIRECT'
  | 'UNIT_CONVERSION'
  | 'SOURCE_FORM_REQUIRED_FOR_LABELS'
  | 'DERIVED';

export interface NutritionSourceAlias {
  sourceCode: string;
  sourceNutrientId?: number;
  sourceFieldName: string;
  sourceUnit?: string;
}

export interface NutritionFieldDefinition {
  tabKey: NutritionFieldTab;
  fieldKey: string;
  fieldPath: `${NutritionFieldTab}.${string}`;
  label: string;
  unit: string;
  quantityKind: NutritionQuantityKind;
  canonicalUnitBasis: string;
  conversionPolicy: NutritionConversionPolicy;
  sourceAliases?: NutritionSourceAlias[];
}

export interface DerivedNutritionFieldDefinition {
  fieldPath: `derived.${string}`;
  label: string;
  unit: string;
  quantityKind: 'MASS' | 'RATIO';
  sourceFieldPaths: readonly `${NutritionFieldTab}.${string}`[];
  formula: 'SUM' | 'RATIO';
}

interface NutritionFieldEntry {
  fieldKey: string;
  label: string;
  unit: string;
  quantityKind?: NutritionQuantityKind;
  canonicalUnitBasis?: string;
  conversionPolicy?: NutritionConversionPolicy;
  sourceAliases?: NutritionSourceAlias[];
}

const toSnakeCase = (value: string): string =>
  value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

const normalizeUnitForBasis = (unit: string): string =>
  unit
    .replace(/μ/g, 'u')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

const inferQuantityKind = (
  fieldKey: string,
  unit: string,
): NutritionQuantityKind => {
  if (fieldKey === 'energyKcal') {
    return 'ENERGY';
  }
  if (unit === 'IU') {
    return 'ACTIVITY';
  }
  return 'MASS';
};

const inferConversionPolicy = (
  quantityKind: NutritionQuantityKind,
): NutritionConversionPolicy =>
  quantityKind === 'ACTIVITY'
    ? 'SOURCE_FORM_REQUIRED_FOR_LABELS'
    : 'UNIT_CONVERSION';

const usdaAlias = (
  sourceNutrientId: number,
  sourceFieldName: string,
  sourceUnit?: string,
): NutritionSourceAlias => ({
  sourceCode: 'USDA_FDC',
  sourceNutrientId,
  sourceFieldName,
  sourceUnit,
});

const fields = <TTab extends NutritionFieldTab>(
  tabKey: TTab,
  entries: NutritionFieldEntry[],
): NutritionFieldDefinition[] =>
  entries.map((entry) => {
    const quantityKind =
      entry.quantityKind ?? inferQuantityKind(entry.fieldKey, entry.unit);

    return {
      tabKey,
      fieldKey: entry.fieldKey,
      fieldPath:
        `${tabKey}.${entry.fieldKey}` as `${NutritionFieldTab}.${string}`,
      label: entry.label,
      unit: entry.unit,
      quantityKind,
      canonicalUnitBasis:
        entry.canonicalUnitBasis ??
        `${toSnakeCase(entry.fieldKey)}_${normalizeUnitForBasis(entry.unit)}`,
      conversionPolicy:
        entry.conversionPolicy ?? inferConversionPolicy(quantityKind),
      sourceAliases: entry.sourceAliases,
    };
  });

export const NUTRITION_FIELD_CATALOG: readonly NutritionFieldDefinition[] = [
  ...fields('macros', [
    {
      fieldKey: 'energyKcal',
      label: '能量',
      unit: 'kcal',
      canonicalUnitBasis: 'energy_kcal',
      sourceAliases: [usdaAlias(1008, 'Energy', 'kcal')],
    },
    {
      fieldKey: 'moisture',
      label: '水分',
      unit: 'g',
      sourceAliases: [usdaAlias(1051, 'Water', 'g')],
    },
    {
      fieldKey: 'crudeProtein',
      label: '粗蛋白',
      unit: 'g',
      sourceAliases: [usdaAlias(1003, 'Protein', 'g')],
    },
    {
      fieldKey: 'crudeFat',
      label: '粗脂肪',
      unit: 'g',
      sourceAliases: [usdaAlias(1004, 'Total lipid (fat)', 'g')],
    },
    {
      fieldKey: 'ash',
      label: '灰分',
      unit: 'g',
      sourceAliases: [usdaAlias(1007, 'Ash', 'g')],
    },
    {
      fieldKey: 'carbohydrate',
      label: '碳水化合物',
      unit: 'g',
      sourceAliases: [usdaAlias(1005, 'Carbohydrate, by difference', 'g')],
    },
    {
      fieldKey: 'fiber',
      label: '膳食纤维',
      unit: 'g',
      sourceAliases: [usdaAlias(1079, 'Fiber, total dietary', 'g')],
    },
    { fieldKey: 'solubleFiber', label: '可溶性纤维', unit: 'g' },
    { fieldKey: 'insolubleFiber', label: '不可溶性纤维', unit: 'g' },
  ]),
  ...fields('minerals', [
    {
      fieldKey: 'calcium',
      label: '钙',
      unit: 'mg',
      sourceAliases: [usdaAlias(1087, 'Calcium, Ca', 'mg')],
    },
    {
      fieldKey: 'phosphorus',
      label: '磷',
      unit: 'mg',
      sourceAliases: [usdaAlias(1091, 'Phosphorus, P', 'mg')],
    },
    {
      fieldKey: 'potassium',
      label: '钾',
      unit: 'mg',
      sourceAliases: [usdaAlias(1092, 'Potassium, K', 'mg')],
    },
    {
      fieldKey: 'sodium',
      label: '钠',
      unit: 'mg',
      sourceAliases: [usdaAlias(1093, 'Sodium, Na', 'mg')],
    },
    {
      fieldKey: 'magnesium',
      label: '镁',
      unit: 'mg',
      sourceAliases: [usdaAlias(1090, 'Magnesium, Mg', 'mg')],
    },
    { fieldKey: 'chloride', label: '氯', unit: 'mg' },
    {
      fieldKey: 'iron',
      label: '铁',
      unit: 'mg',
      sourceAliases: [usdaAlias(1089, 'Iron, Fe', 'mg')],
    },
    {
      fieldKey: 'zinc',
      label: '锌',
      unit: 'mg',
      sourceAliases: [usdaAlias(1095, 'Zinc, Zn', 'mg')],
    },
    {
      fieldKey: 'copper',
      label: '铜',
      unit: 'mg',
      sourceAliases: [usdaAlias(1098, 'Copper, Cu', 'mg')],
    },
    {
      fieldKey: 'manganese',
      label: '锰',
      unit: 'mg',
      sourceAliases: [usdaAlias(1101, 'Manganese, Mn', 'mg')],
    },
    {
      fieldKey: 'selenium',
      label: '硒',
      unit: 'μg',
      sourceAliases: [usdaAlias(1103, 'Selenium, Se', 'μg')],
    },
    { fieldKey: 'iodine', label: '碘', unit: 'μg' },
  ]),
  ...fields('vitamins', [
    {
      fieldKey: 'vitaminA',
      label: '维生素 A',
      unit: 'IU',
      canonicalUnitBasis: 'vitamin_a_activity_iu',
      conversionPolicy: 'SOURCE_FORM_REQUIRED_FOR_LABELS',
      sourceAliases: [usdaAlias(1104, 'Vitamin A, IU', 'IU')],
    },
    {
      fieldKey: 'vitaminD',
      label: '维生素 D',
      unit: 'IU',
      canonicalUnitBasis: 'vitamin_d_activity_iu',
      conversionPolicy: 'SOURCE_FORM_REQUIRED_FOR_LABELS',
      sourceAliases: [
        usdaAlias(1114, 'Vitamin D (D2 + D3)', 'μg'),
        usdaAlias(1110, 'Vitamin D (D2 + D3), International Units', 'IU'),
      ],
    },
    {
      fieldKey: 'vitaminE',
      label: '维生素 E',
      unit: 'IU',
      canonicalUnitBasis: 'vitamin_e_activity_iu',
      conversionPolicy: 'SOURCE_FORM_REQUIRED_FOR_LABELS',
      sourceAliases: [usdaAlias(1109, 'Vitamin E (alpha-tocopherol)', 'mg')],
    },
    {
      fieldKey: 'vitaminK',
      label: '维生素 K',
      unit: 'μg',
      canonicalUnitBasis: 'vitamin_k_activity_ug',
      sourceAliases: [usdaAlias(1185, 'Vitamin K (phylloquinone)', 'μg')],
    },
    {
      fieldKey: 'vitaminB1',
      label: '维生素 B1',
      unit: 'mg',
      sourceAliases: [usdaAlias(1165, 'Thiamin', 'mg')],
    },
    {
      fieldKey: 'vitaminB2',
      label: '维生素 B2',
      unit: 'mg',
      sourceAliases: [usdaAlias(1166, 'Riboflavin', 'mg')],
    },
    {
      fieldKey: 'vitaminB3',
      label: '维生素 B3',
      unit: 'mg',
      sourceAliases: [usdaAlias(1167, 'Niacin', 'mg')],
    },
    {
      fieldKey: 'vitaminB5',
      label: '维生素 B5',
      unit: 'mg',
      sourceAliases: [usdaAlias(1170, 'Pantothenic acid', 'mg')],
    },
    {
      fieldKey: 'vitaminB6',
      label: '维生素 B6',
      unit: 'mg',
      sourceAliases: [usdaAlias(1175, 'Vitamin B-6', 'mg')],
    },
    { fieldKey: 'vitaminB7', label: '维生素 B7', unit: 'μg' },
    {
      fieldKey: 'vitaminB9',
      label: '维生素 B9',
      unit: 'μg',
      sourceAliases: [usdaAlias(1177, 'Folate, total', 'μg')],
    },
    {
      fieldKey: 'vitaminB12',
      label: '维生素 B12',
      unit: 'μg',
      sourceAliases: [usdaAlias(1178, 'Vitamin B-12', 'μg')],
    },
    {
      fieldKey: 'choline',
      label: '胆碱',
      unit: 'mg',
      sourceAliases: [usdaAlias(1180, 'Choline, total', 'mg')],
    },
    {
      fieldKey: 'vitaminC',
      label: '维生素 C',
      unit: 'mg',
      sourceAliases: [usdaAlias(1162, 'Vitamin C, total ascorbic acid', 'mg')],
    },
  ]),
  ...fields('fattyAcids', [
    {
      fieldKey: 'saturatedFattyAcids',
      label: '饱和脂肪酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1258, 'Fatty acids, total saturated', 'g'),
      ],
    },
    {
      fieldKey: 'monounsaturatedFattyAcids',
      label: '单不饱和脂肪酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1292, 'Fatty acids, total monounsaturated', 'g'),
      ],
    },
    {
      fieldKey: 'polyunsaturatedFattyAcids',
      label: '多不饱和脂肪酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1293, 'Fatty acids, total polyunsaturated', 'g'),
      ],
    },
    {
      fieldKey: 'linoleicAcid',
      label: '亚油酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1316, 'PUFA 18:2 n-6 c,c', 'g'),
        usdaAlias(2016, 'PUFA 18:2 c', 'g'),
        usdaAlias(1269, 'PUFA 18:2', 'g'),
      ],
    },
    {
      fieldKey: 'alphaLinolenicAcid',
      label: 'α-亚麻酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1404, 'PUFA 18:3 n-3 c,c,c (ALA)', 'g'),
        usdaAlias(2018, 'PUFA 18:3 c', 'g'),
        usdaAlias(1270, 'PUFA 18:3', 'g'),
      ],
    },
    {
      fieldKey: 'arachidonicAcid',
      label: '花生四烯酸',
      unit: 'g',
      sourceAliases: [
        usdaAlias(1408, 'PUFA 20:4 n-6', 'g'),
        usdaAlias(2022, 'PUFA 20:4c', 'g'),
        usdaAlias(1271, 'PUFA 20:4', 'g'),
      ],
    },
    {
      fieldKey: 'epa',
      label: 'EPA',
      unit: 'mg',
      sourceAliases: [
        usdaAlias(1278, 'PUFA 20:5 n-3 (EPA)', 'g'),
        usdaAlias(2023, 'PUFA 20:5c', 'g'),
      ],
    },
    {
      fieldKey: 'dpa',
      label: 'DPA',
      unit: 'mg',
      sourceAliases: [
        usdaAlias(1280, 'PUFA 22:5 n-3 (DPA)', 'g'),
        usdaAlias(2024, 'PUFA 22:5 c', 'g'),
      ],
    },
    {
      fieldKey: 'dha',
      label: 'DHA',
      unit: 'mg',
      sourceAliases: [
        usdaAlias(1272, 'PUFA 22:6 n-3 (DHA)', 'g'),
        usdaAlias(2025, 'PUFA 22:6 c', 'g'),
      ],
    },
  ]),
  ...fields('aminoAcids', [
    {
      fieldKey: 'arginine',
      label: '精氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1220, 'Arginine', 'g')],
    },
    {
      fieldKey: 'lysine',
      label: '赖氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1214, 'Lysine', 'g')],
    },
    {
      fieldKey: 'methionine',
      label: '蛋氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1215, 'Methionine', 'g')],
    },
    {
      fieldKey: 'cystine',
      label: '胱氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1216, 'Cystine', 'g')],
    },
    { fieldKey: 'taurine', label: '牛磺酸', unit: 'g' },
    {
      fieldKey: 'tryptophan',
      label: '色氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1210, 'Tryptophan', 'g')],
    },
    {
      fieldKey: 'threonine',
      label: '苏氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1211, 'Threonine', 'g')],
    },
    {
      fieldKey: 'leucine',
      label: '亮氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1213, 'Leucine', 'g')],
    },
    {
      fieldKey: 'isoleucine',
      label: '异亮氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1212, 'Isoleucine', 'g')],
    },
    {
      fieldKey: 'valine',
      label: '缬氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1219, 'Valine', 'g')],
    },
    {
      fieldKey: 'phenylalanine',
      label: '苯丙氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1217, 'Phenylalanine', 'g')],
    },
    {
      fieldKey: 'tyrosine',
      label: '酪氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1218, 'Tyrosine', 'g')],
    },
    {
      fieldKey: 'histidine',
      label: '组氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1221, 'Histidine', 'g')],
    },
    {
      fieldKey: 'glutamicAcid',
      label: '谷氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1224, 'Glutamic acid', 'g')],
    },
    {
      fieldKey: 'glycine',
      label: '甘氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1225, 'Glycine', 'g')],
    },
    {
      fieldKey: 'proline',
      label: '脯氨酸',
      unit: 'g',
      sourceAliases: [usdaAlias(1226, 'Proline', 'g')],
    },
  ]),
];

export const DERIVED_NUTRITION_FIELD_CATALOG = [
  {
    fieldPath: 'derived.epaDha',
    label: 'EPA + DHA',
    unit: 'mg',
    quantityKind: 'MASS',
    sourceFieldPaths: ['fattyAcids.epa', 'fattyAcids.dha'],
    formula: 'SUM',
  },
  {
    fieldPath: 'derived.caP',
    label: '钙磷比',
    unit: 'ratio',
    quantityKind: 'RATIO',
    sourceFieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
    formula: 'RATIO',
  },
] as const satisfies readonly DerivedNutritionFieldDefinition[];

const cloneNutritionField = (
  field: NutritionFieldDefinition,
): NutritionFieldDefinition => ({
  ...field,
  sourceAliases: field.sourceAliases?.map((alias) => ({ ...alias })),
});

const cloneDerivedNutritionField = (
  field: DerivedNutritionFieldDefinition,
): DerivedNutritionFieldDefinition => ({
  ...field,
  sourceFieldPaths: [...field.sourceFieldPaths],
});

/**
 * 目录的**路径索引**（2026-10-16 加）。
 *
 * `findNutritionField` 是线性扫描 + 克隆对象；而 `getNutritionProfileFieldValue`
 * 每次取值都调它一遍 —— 一次配方评估要取（食材数 × 目标营养素数）次，
 * 实测 15 个食材约 2000 次，累计是笔可观的开销。
 *
 * 这里建一次索引，并让**只读**的取值路径直接用共享定义（不克隆）。
 * 公开的 `findNutritionField` 仍然克隆，行为不变 —— 它的调用方可能改写返回值。
 */
const NUTRITION_FIELD_BY_PATH: Map<string, NutritionFieldDefinition> = new Map(
  NUTRITION_FIELD_CATALOG.map((field) => [field.fieldPath as string, field]),
);

export function listSupplementTargetFields(): NutritionFieldDefinition[] {
  return NUTRITION_FIELD_CATALOG.map(cloneNutritionField);
}

export function listDerivedNutritionFields(): DerivedNutritionFieldDefinition[] {
  return DERIVED_NUTRITION_FIELD_CATALOG.map(cloneDerivedNutritionField);
}

export function findNutritionField(
  fieldPath: string | null | undefined,
): NutritionFieldDefinition | undefined {
  const field = NUTRITION_FIELD_CATALOG.find(
    (field) => field.fieldPath === fieldPath,
  );
  return field ? cloneNutritionField(field) : undefined;
}

export function findDerivedNutritionField(
  fieldPath: string | null | undefined,
): DerivedNutritionFieldDefinition | undefined {
  const field = DERIVED_NUTRITION_FIELD_CATALOG.find(
    (field) => field.fieldPath === fieldPath,
  );
  return field ? cloneDerivedNutritionField(field) : undefined;
}

export function findAnyNutritionField(
  fieldPath: string | null | undefined,
): NutritionFieldDefinition | DerivedNutritionFieldDefinition | undefined {
  return findNutritionField(fieldPath) ?? findDerivedNutritionField(fieldPath);
}

/**
 * 补剂默认目标营养素允许的 fieldPath 列表：
 * 所有直接字段 + 可求和的派生字段（如 derived.epaDha），排除比例类派生字段（如 derived.caP）。
 */
export function listAllowedSupplementDefaultTargetFieldPaths(): string[] {
  const direct = NUTRITION_FIELD_CATALOG.map((field) => field.fieldPath);
  const sumDerived = DERIVED_NUTRITION_FIELD_CATALOG.filter(
    (field) => field.formula === 'SUM',
  ).map((field) => field.fieldPath);
  return [...direct, ...sumDerived];
}

/**
 * 判断某个目标营养素 fieldPath 在给定的营养数值表中是否有大于 0 的有效值。
 * - 直接字段：要求该字段自身为有限正数；
 * - 求和类派生字段（如 derived.epaDha）：要求所有来源字段均为有限正数；
 * - 比例类派生字段或未知字段：返回 false。
 */
export function isPositiveSupplementTargetInNutrients(
  fieldPath: string,
  nutrients: Record<string, number | null | undefined>,
): boolean {
  if (!fieldPath) return false;
  if (NUTRITION_FIELD_BY_PATH.has(fieldPath)) {
    const value = Number(nutrients[fieldPath]);
    return Number.isFinite(value) && value > 0;
  }
  const derived = findDerivedNutritionField(fieldPath);
  if (derived && derived.formula === 'SUM') {
    return derived.sourceFieldPaths.every((sourcePath) => {
      const value = Number(nutrients[sourcePath]);
      return Number.isFinite(value) && value > 0;
    });
  }
  return false;
}

const EPA_FIELD_PATH = 'fattyAcids.epa';
const DHA_FIELD_PATH = 'fattyAcids.dha';
const EPA_DHA_DERIVED_FIELD_PATH = 'derived.epaDha';

/**
 * 把「同时含 EPA 和 DHA」的目标字段列表折叠为单一的 `derived.epaDha`。
 * 只选中其中一项（如纯 DHA 或纯 EPA 临床特需）时原样保留。
 */
function collapseOmega3Pair(fieldPaths: string[]): string[] {
  const hasEpa = fieldPaths.includes(EPA_FIELD_PATH);
  const hasDha = fieldPaths.includes(DHA_FIELD_PATH);
  const shouldMerge = hasEpa && hasDha;

  const result: string[] = [];
  const seen = new Set<string>();
  for (const fieldPath of fieldPaths) {
    const mapped =
      shouldMerge &&
      (fieldPath === EPA_FIELD_PATH || fieldPath === DHA_FIELD_PATH)
        ? EPA_DHA_DERIVED_FIELD_PATH
        : fieldPath;
    if (seen.has(mapped)) continue;
    seen.add(mapped);
    result.push(mapped);
  }
  return result;
}

/**
 * 当补剂未显式指定默认目标时，从营养数值表自动推导默认目标字段。
 * 若同时存在 EPA 与 DHA（均 > 0），合并为 `derived.epaDha`；其余正值字段保持不变。
 */
export function deriveDefaultSupplementTargetFields(
  nutrients: Record<string, number | null | undefined>,
): string[] {
  const positiveFields = Object.keys(nutrients).filter((fieldPath) => {
    const value = Number(nutrients[fieldPath]);
    return Number.isFinite(value) && value > 0;
  });
  return collapseOmega3Pair(positiveFields);
}

/**
 * 归一化显式给出的补剂默认目标字段列表：
 * - 过滤掉当前营养数值表中无正值的无效目标；
 * - 若同时包含 `fattyAcids.epa` 与 `fattyAcids.dha`，合并为 `derived.epaDha`；
 * - 若仅指定 EPA 或 DHA 其中之一，原样保留以支持临床单项约束。
 */
export function normalizeOmega3DefaultTargetFields(
  fieldPaths: string[],
  nutrients: Record<string, number | null | undefined>,
): string[] {
  const valid = fieldPaths.filter((fieldPath) =>
    isPositiveSupplementTargetInNutrients(fieldPath, nutrients),
  );
  return collapseOmega3Pair(valid);
}

export function getNutritionProfileFieldValue(
  nutritionProfile: NutritionProfile | null | undefined,
  fieldPath: string,
): number | undefined {
  /**
   * 走索引 + 共享定义（不克隆）：这里只读 `tabKey` / `fieldKey`，
   * 不需要 `findNutritionField` 那份防御性拷贝。见 `NUTRITION_FIELD_BY_PATH`。
   */
  const field = fieldPath ? NUTRITION_FIELD_BY_PATH.get(fieldPath) : undefined;
  if (field) {
    /**
     * 走**带缓存**的归一化（2026-10-16）。
     *
     * 这里原本直接调 `normalizeNutritionProfile`，每次重建整份空档案；
     * 而它又被读取模块的每一条字段读取调用（食材数 × 目标营养素数），
     * 是"编辑器每敲一下卡几百毫秒"的主要来源之一。
     * 详见 `normalizeNutritionProfileCached` 的说明。
     */
    const normalized = normalizeNutritionProfileCached(
      nutritionProfile,
    ) as NutritionProfileV2 | null;
    const tabValues = normalized?.[field.tabKey] as
      | Record<string, number | null | undefined>
      | undefined;
    const value = tabValues?.[field.fieldKey];

    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;
  }

  const derived = findDerivedNutritionField(fieldPath);
  if (!derived) {
    return undefined;
  }

  if (derived.formula === 'SUM') {
    let total = 0;
    let found = false;
    for (const sourcePath of derived.sourceFieldPaths) {
      const value = getNutritionProfileFieldValue(nutritionProfile, sourcePath);
      if (typeof value === 'number' && Number.isFinite(value)) {
        total += value;
        found = true;
      }
    }
    return found ? total : undefined;
  }

  if (derived.formula === 'RATIO') {
    const [numerator, denominator] = derived.sourceFieldPaths.map((path) =>
      getNutritionProfileFieldValue(nutritionProfile, path),
    );
    if (
      typeof numerator !== 'number' ||
      typeof denominator !== 'number' ||
      denominator === 0
    ) {
      return undefined;
    }
    return numerator / denominator;
  }

  return undefined;
}
