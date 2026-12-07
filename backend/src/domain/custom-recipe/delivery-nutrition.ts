import type {
  SnapshotMacroRow,
  SnapshotNutritionReport,
} from './custom-recipe.delivery';

/**
 * 交付快照 · 核心营养 8 项 / 宏量报告行的**唯一取数口径**。
 *
 * ## 为什么单独一个文件
 *
 * 交付时写快照（`custom-recipe-delivery.service.ts`）与历史回填脚本
 * （`scripts/backfill-delivery-nutrition-snapshots.ts`）必须用**同一套**映射；
 * 各写一份必然漂移 —— 这正是 2026-11-07 那次事故的成因：
 *
 *   · 交付端按 **camelCase**（`proteinPercent`）去 `Recipe.nutritionDetailedData` 里取；
 *   · 库里存的却是 **snake_case**（`protein_dm_pct`，见 recipes.controller 的
 *     `mapNutritionDetailedData`）。
 *
 * 结果 8 项全取不到 → `macros` 写成 `null` → 交付页「核心营养成分」只剩标题。
 * 生产上 19 份交付快照（含 2026-11-07 当天那份）全是 `macros: null`。
 *
 * ## 口径：5 项营养按**干物质（DM）**计
 *
 * 蛋白质 / 脂肪 / 灰分 / 膳食纤维 / 碳水 在库里就是 `*_dm_pct`（干物质占比），
 * 含水量 `moisture_pct` 是实际含水率。**后端原样冻结、不做换算**；
 * 前端卡片底部标注「按干物质（DM）计」，与食谱详情页同一口径
 * （2026-09-16 详情页 D1 决定：鲜食含水量高，不标 DM 会被误读成营养很低）。
 *
 * ## 缺失给 null，不给 0
 *
 * `0%` 和"没算"是两回事 —— 前者会让顾客以为"这道食谱不含脂肪"。
 */

/**
 * 交付页 4×2 网格用的 8 项（键名是前端契约，不随库里的字段名变）。
 *
 * 用 `type` 不用 `interface`：快照的 `macros` 字段类型是
 * `Record<string, number | null>`，结构化赋值时只有类型别名带隐式索引签名。
 */
export type SnapshotMacros = {
  proteinPercent: number | null;
  fatPercent: number | null;
  ashPercent: number | null;
  moisturePercent: number | null;
  crudeFiberPercent: number | null;
  carbohydratePercent: number | null;
  energyDensityKcalPerKg: number | null;
  calciumPhosphorusRatio: number | null;
};

/**
 * 每一项在**库里 / 接口里**的两种写法。
 *
 * `names` 的顺序即优先级：先认库里的 snake_case（快照来源），
 * 再认同义的 camelCase（有些链路已经映射过一遍，喂进来的是接口形状）。
 */
const MACRO_FIELDS: Array<{
  key: keyof SnapshotMacros;
  names: string[];
}> = [
  { key: 'proteinPercent', names: ['protein_dm_pct', 'proteinPercent'] },
  { key: 'fatPercent', names: ['fat_dm_pct', 'fatPercent'] },
  { key: 'ashPercent', names: ['ash_dm_pct', 'ashPercent'] },
  { key: 'moisturePercent', names: ['moisture_pct', 'moisturePercent'] },
  { key: 'crudeFiberPercent', names: ['fiber_dm_pct', 'crudeFiberPercent'] },
  { key: 'carbohydratePercent', names: ['carbs_dm_pct', 'carbohydratePercent'] },
  {
    key: 'energyDensityKcalPerKg',
    names: ['energy_density_kcal_per_kg', 'energyDensityKcalPerKg'],
  },
  {
    key: 'calciumPhosphorusRatio',
    names: ['ca_p_ratio', 'calciumPhosphorusRatio'],
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 从一条记录里按名字顺序取第一个有限数字；取不到给 null */
function readNumber(
  record: Record<string, unknown> | null,
  names: string[],
): number | null {
  if (!record) return null;
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

/**
 * 核心营养 8 项 —— 从 `Recipe.nutritionDetailedData` 里挑出交付页要显示的那些。
 *
 * 只挑 8 项：完整评估有几百项、几十 KB，那是"报告页"按需再查的东西，
 * 不该塞进每一条交付记录。
 *
 * 全空返回 `null` —— 不要给前端一个"8 个 null"的块。
 */
export function readDeliveryMacros(detailed: unknown): SnapshotMacros | null {
  if (!isRecord(detailed)) return null;
  /**
   * `buildPublishedNutritionDetailedData` 把 summary 既铺在顶层、
   * 又放在 `summary` 里；两种都能读到，先在 `summary` 里找。
   */
  const summary = isRecord(detailed.summary) ? detailed.summary : null;

  const macros = {} as SnapshotMacros;
  for (const field of MACRO_FIELDS) {
    macros[field.key] =
      readNumber(summary, field.names) ?? readNumber(detailed, field.names);
  }

  const hasAny = MACRO_FIELDS.some((field) => macros[field.key] !== null);
  return hasAny ? macros : null;
}

/**
 * 宏量报告行 —— 交付那一刻「占干物质 / 占热量 / 占配方」那张表的原样行。
 *
 * 为什么不从 `macros` 现算：这三列需要配方总重与总热量，
 * 快照里只有每公斤口径的数字，事后算不回来。
 *
 * 只留渲染要的 4 个字段（`key` 可选）；没有报告就给 `null`。
 */
export function readDeliveryMacroRows(
  detailed: unknown,
): SnapshotMacroRow[] | null {
  if (!isRecord(detailed)) return null;
  const report = isRecord(detailed.report) ? detailed.report : null;
  const rows = report?.macroRows;
  if (!Array.isArray(rows)) return null;

  const normalized = rows
    .filter((row): row is Record<string, unknown> => isRecord(row))
    .map((row) => ({
      ...(typeof row.key === 'string' ? { key: row.key } : {}),
      name: String(row.name ?? '').trim(),
      dryMatterLabel: String(row.dryMatterLabel ?? '').trim(),
      energyPercentLabel: String(row.energyPercentLabel ?? '').trim(),
      weightPercentLabel: String(row.weightPercentLabel ?? '').trim(),
    }))
    .filter((row) => row.name.length > 0);

  return normalized.length > 0 ? normalized : null;
}

/**
 * 完整营养报告 —— 交付那一刻 `nutritionDetailedData.report` 的冻结副本（2026-11-08）。
 *
 * ## 为什么这跟"快照不塞报告"的老口径不一样了
 *
 * 老口径（2026-10-18 注释里写的）：报告有几百项、几十 KB，按需去报告页查。
 * 但那份"按需查"查的是 **Recipe 活行**，而私密定制食谱是**原地更新**的
 * （`Recipe.version` 恒为 1）：营养师交付后再改配方，库里的历史版本就没了，
 * 顾客在交付页点「查看报告」看到的是改后的数字，跟同一页冻结的配方对不上。
 *
 * 实测一份报告序列化后只有十几 KB（营养素已合并成 4 个分区、
 * 每行只留渲染字段），所以这里整份冻结进快照，报告页从快照渲染。
 *
 * ## 只留渲染要的字段
 *
 * 快照是对外契约：多存的键将来没人敢删。行内 `key` 保留（列表 key 用），
 * 其余未知键一律丢掉。
 */
const REPORT_SECTION_KEYS = [
  'minerals',
  'vitamins',
  'aminoAcids',
  'fattyAcids',
] as const;

const INGREDIENT_ROW_FIELDS = [
  'ingredientName',
  'amountLabel',
  'concentrationLabel',
  'weightPercentLabel',
] as const;

const MACRO_ROW_FIELDS = [
  'key',
  'name',
  'dryMatterLabel',
  'energyPercentLabel',
  'weightPercentLabel',
] as const;

const ENERGY_ROW_FIELDS = ['label', 'value'] as const;

const NUTRIENT_ROW_FIELDS = [
  'key',
  'name',
  'unit',
  'minLabel',
  'maxLabel',
  'currentLabel',
  'dryMatterLabel',
  'status',
  'baseMinLabel',
  'baseMaxLabel',
] as const;

const CLINICAL_ADJUSTMENT_ROW_FIELDS = [
  'key',
  'name',
  'unit',
  'minLabel',
  'maxLabel',
  'targetRangeLabel',
  'baseMinLabel',
  'baseMaxLabel',
  'baseRangeLabel',
  'currentLabel',
  'currentWithUnitLabel',
  'status',
] as const;

function pickStringFields(
  row: Record<string, unknown>,
  fields: readonly string[],
): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const field of fields) {
    const value = row[field];
    if (typeof value === 'string') {
      picked[field] = value;
    }
  }
  return picked;
}

function readReportRows(
  value: unknown,
  fields: readonly string[],
): Array<Record<string, string>> {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row): row is Record<string, unknown> => isRecord(row))
    .map((row) => pickStringFields(row, fields))
    .filter((row) => Object.keys(row).length > 0);
}

function readNutrientSectionRows(
  value: unknown,
): Array<Record<string, string | boolean>> {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row): row is Record<string, unknown> => isRecord(row))
    .map((row) => {
      const picked: Record<string, string | boolean> = pickStringFields(
        row,
        NUTRIENT_ROW_FIELDS,
      );
      if (row.overriddenByPlan === true) {
        picked.overriddenByPlan = true;
      } else {
        delete picked.baseMinLabel;
        delete picked.baseMaxLabel;
      }
      return picked;
    })
    .filter((row) => Object.keys(row).length > 0);
}

export function readDeliveryNutritionReport(
  detailed: unknown,
): SnapshotNutritionReport | null {
  if (!isRecord(detailed)) return null;
  const report = isRecord(detailed.report) ? detailed.report : null;
  if (!report) return null;

  const ingredientRows = readReportRows(
    report.ingredientRows,
    INGREDIENT_ROW_FIELDS,
  );
  const macroRows = readReportRows(report.macroRows, MACRO_ROW_FIELDS);
  const energyDensityRows = readReportRows(
    report.energyDensityRows,
    ENERGY_ROW_FIELDS,
  );

  const rawSections = isRecord(report.nutrientSections)
    ? report.nutrientSections
    : {};
  const nutrientSections: SnapshotNutritionReport['nutrientSections'] = {};
  for (const key of REPORT_SECTION_KEYS) {
    const section = rawSections[key];
    if (!isRecord(section)) continue;
    const rows = readNutrientSectionRows(section.rows);
    if (rows.length === 0) continue;
    nutrientSections[key] = {
      // 分区键要一起冻结：报告页拿它当列表 key
      key: typeof section.key === 'string' ? section.key : key,
      title: typeof section.title === 'string' ? section.title : '',
      dryMatterHeader:
        typeof section.dryMatterHeader === 'string'
          ? section.dryMatterHeader
          : '',
      rows,
    };
  }

  const clinicalAdjustments = readReportRows(
    report.clinicalAdjustments,
    CLINICAL_ADJUSTMENT_ROW_FIELDS,
  );

  const hasAnything =
    ingredientRows.length > 0 ||
    macroRows.length > 0 ||
    energyDensityRows.length > 0 ||
    Object.keys(nutrientSections).length > 0 ||
    clinicalAdjustments.length > 0;
  if (!hasAnything) return null;

  return {
    ingredientRows,
    macroRows,
    energyDensityRows,
    nutrientSections,
    ...(clinicalAdjustments.length > 0 ? { clinicalAdjustments } : {}),
  };
}

/** 报告头要显示的场景（如 `EARLY_GROWTH_REPRODUCTION`）；没有就不写 */
export function readDeliveryScenario(detailed: unknown): string | null {
  if (!isRecord(detailed)) return null;
  const scenario = detailed.scenario;
  return typeof scenario === 'string' && scenario.trim() ? scenario.trim() : null;
}


/**
 * 报告是按哪个标准算的（2026-11-08）。
 *
 * `nutritionDetailedData.standard` 才是报告限值的来源；
 * 食谱业务字段 `nutritionStandard` 是"声称符合"，两者可能不同。
 */
export function readDeliveryReportStandard(detailed: unknown): string | null {
  if (!isRecord(detailed)) return null;
  const standard = detailed.standard;
  return typeof standard === 'string' && standard.trim()
    ? standard.trim()
    : null;
}
