/**
 * 制作单（A4 纸质版 & 小程序预览）统一分类与格式化工具（2026-12-26 定稿 v5）。
 *
 * 规则（老板定稿）：
 *   1. 三大分组：一、生料 / 二、熟料 / 三、油脂、调味与补剂；
 *   2. 投用量统一对齐：
 *      - 补剂（片）：按 0.25 片档四舍五入，有差异时附「原X.XX」提示；
 *      - 补剂（粒）：按整粒四舍五入（最小 1 粒），有差异时附「原X.XX」提示；
 *      - 油脂/调味/补剂（按 g / ml）或 < 20g：保留 1 位小数；
 *      - 生料/熟料（>= 20g）：取整到 1g；
 *   3. 油脂/调味/补剂仅展示「原料名 + 品牌 + 形态」，不展示渠道与冗长规格；
 *   4. 生料/熟料仅展示干净原料名，不展示渠道、电商长标题与规格。
 */

export type ProductionSheetGroupKey =
  | 'RAW'
  | 'COOKED'
  | 'OIL_SEASONING_SUPPLEMENT';

export interface ProductionSheetIngredientInput {
  name: string;
  standardIngredientName?: string;
  procurementSkuName?: string;
  procurementSkuBrand?: string;
  procurementSkuPurchaseChannel?: string;
  procurementSkuProductModel?: string;
  amount: string;
  unit: string;
  typeLabel?: string;
  typeClass?: string;
  method?: string;
  rawPrepHint?: string;
  isTotalWeight?: boolean;
  cfctClass?: string | null;
  physicalForm?: string | null;
  sampleState?: string | null;
  unitConcentration?: string | null;
  autoSwitchedFromName?: string | null;
}

export interface FormattedProductionSheetRow {
  group: ProductionSheetGroupKey;
  displayName: string;
  noteSuffix: string;
  brand: string;
  unitConcentration: string;
  autoSwitchedFromName: string;
  formLabel: string;
  displayAmount: string;
  originalAmountHint: string;
  methodText: string;
}

export const PRODUCTION_SHEET_GROUPS: ReadonlyArray<{
  key: ProductionSheetGroupKey;
  title: string;
}> = [
  { key: 'RAW', title: '一、生料' },
  { key: 'COOKED', title: '二、熟料' },
  { key: 'OIL_SEASONING_SUPPLEMENT', title: '三、油脂、调味与补剂' },
];

const PLACEHOLDER_TOKENS = new Set([
  '无',
  '暂无',
  '-',
  '/',
  '／',
  'null',
  'undefined',
]);

const PHYSICAL_FORM_LABEL_MAP: Record<string, string> = {
  POWDER: '粉末',
  TABLET: '片剂',
  CAPSULE: '胶囊',
  LIQUID: '液体',
};

const OIL_NAME_PATTERN = /油$/;
const SALT_SEASONING_NAME_PATTERN = /^(食用盐|食盐|海盐|低钠盐|精制盐|盐)$/;
const COOKED_METHOD_PATTERN = /(^|[\/、，,\s])(熟|煮熟|蒸熟|焯熟|烤熟|熟重)/;
const SOFTGEL_OIL_HINT_PATTERN = /维生素\s*E|维E|鱼油|藻油|亚麻籽油|软胶囊|softgel|IU/i;

export function cleanBrandText(brand?: string | null): string {
  const trimmed = String(brand || '').trim();
  if (!trimmed || PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) {
    return '';
  }
  if (PLACEHOLDER_TOKENS.has(trimmed)) {
    return '';
  }
  return trimmed;
}

export function resolveSheetBaseName(
  item: ProductionSheetIngredientInput,
): string {
  return (
    String(item.standardIngredientName || item.name || '').trim() || '-'
  );
}

export function classifyProductionSheetGroup(
  item: ProductionSheetIngredientInput,
): ProductionSheetGroupKey {
  const typeLabel = String(item.typeLabel || '').trim();
  const typeClass = String(item.typeClass || '').trim().toLowerCase();
  const cfctClass = String(item.cfctClass || '').trim();
  const baseName = resolveSheetBaseName(item);

  // 1. 补剂 / 油脂类 / 调味品类 → 第三组
  if (
    typeLabel === '补剂' ||
    typeClass.includes('supplement') ||
    cfctClass.includes('油脂') ||
    cfctClass.includes('调味') ||
    OIL_NAME_PATTERN.test(baseName) ||
    SALT_SEASONING_NAME_PATTERN.test(baseName)
  ) {
    return 'OIL_SEASONING_SUPPLEMENT';
  }

  // 2. 其余食材按生熟划分
  const sampleState = String(item.sampleState || '').trim().toUpperCase();
  const method = String(item.method || '').trim();
  if (
    sampleState === 'COOKED' ||
    sampleState === '熟' ||
    COOKED_METHOD_PATTERN.test(method)
  ) {
    return 'COOKED';
  }

  return 'RAW';
}

export function resolveSheetPhysicalFormLabel(
  item: ProductionSheetIngredientInput,
  group: ProductionSheetGroupKey,
): string {
  if (group !== 'OIL_SEASONING_SUPPLEMENT') {
    return '';
  }

  const cfctClass = String(item.cfctClass || '').trim();
  const baseName = resolveSheetBaseName(item);
  const unit = String(item.unit || '').trim();
  const rawForm = String(item.physicalForm || '').trim().toUpperCase();

  // 显式产品形态（physicalForm）永远优先于单位猜测（如 Swanson 葡萄糖酸锌为片剂 TABLET）
  if (rawForm && PHYSICAL_FORM_LABEL_MAP[rawForm]) {
    if (
      rawForm === 'LIQUID' &&
      (cfctClass.includes('油脂') || OIL_NAME_PATTERN.test(baseName))
    ) {
      return '油脂';
    }
    return PHYSICAL_FORM_LABEL_MAP[rawForm];
  }
  if (unit === '粒') {
    return '胶囊';
  }
  if (unit === '片') {
    return '片剂';
  }
  if (
    cfctClass.includes('油脂') ||
    OIL_NAME_PATTERN.test(baseName)
  ) {
    return '油脂';
  }
  if (unit === '滴' || unit.toLowerCase() === 'ml') {
    return '液体';
  }
  if (
    unit.toLowerCase() === 'g' ||
    baseName.includes('粉') ||
    SALT_SEASONING_NAME_PATTERN.test(baseName)
  ) {
    return '粉末';
  }
  return '';
}

function formatCompactNumber(value: number, maxDecimals = 2): string {
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(value * factor) / factor;
  return String(rounded);
}

/**
 * 按推荐档格式化投用量：
 * - 补剂片剂：0.25 片档四舍五入
 * - 补剂胶囊（粒）：整粒四舍五入（>= 0.5 最小 1 粒）
 * - 第三组（油脂/调味/粉剂）或 < 20g：保留 1 位小数
 * - 生料/熟料 >= 20g：取整到 1g
 */
export function formatSheetAmount(
  rawAmount: string | number,
  unit: string,
  group: ProductionSheetGroupKey,
): { displayAmount: string; originalAmountHint: string } {
  const cleanUnit = String(unit || '').trim();
  const num = Number.parseFloat(String(rawAmount ?? '').trim());
  if (!Number.isFinite(num) || num <= 0) {
    return {
      displayAmount: `${String(rawAmount ?? '').trim() || '-'}${cleanUnit}`,
      originalAmountHint: '',
    };
  }

  if (cleanUnit === '片') {
    const snapped = Math.round(num * 4) / 4;
    const effective = snapped > 0 ? snapped : Math.round(num * 100) / 100;
    const diff = Math.abs(effective - num);
    return {
      displayAmount: `${formatCompactNumber(effective, 2)}片`,
      originalAmountHint:
        diff >= 0.01 ? `原${formatCompactNumber(num, 2)}` : '',
    };
  }

  if (cleanUnit === '粒') {
    const snapped = num >= 0.5 ? Math.round(num) : Math.round(num * 100) / 100;
    const diff = Math.abs(snapped - num);
    return {
      displayAmount: `${formatCompactNumber(snapped, 2)}粒`,
      originalAmountHint:
        diff >= 0.01 ? `原${formatCompactNumber(num, 2)}` : '',
    };
  }

  if (cleanUnit.toLowerCase() === 'g' || cleanUnit.toLowerCase() === 'ml') {
    if (group === 'OIL_SEASONING_SUPPLEMENT' || num < 20) {
      const rounded1 = Math.round(num * 10) / 10;
      const formatted =
        Number.isInteger(rounded1) && rounded1 >= 10
          ? String(rounded1)
          : rounded1.toFixed(1);
      return {
        displayAmount: `${formatted}${cleanUnit}`,
        originalAmountHint: '',
      };
    }
    return {
      displayAmount: `${Math.round(num)}${cleanUnit}`,
      originalAmountHint: '',
    };
  }

  return {
    displayAmount: `${formatCompactNumber(num, 2)}${cleanUnit}`,
    originalAmountHint: '',
  };
}

export function resolveSheetMethodText(
  item: ProductionSheetIngredientInput,
  group: ProductionSheetGroupKey,
  formLabel: string,
): string {
  const rawMethod = String(item.method || '').trim();
  const rawPrepHint = String(item.rawPrepHint || '').trim();
  const baseName = resolveSheetBaseName(item);
  const modelText = String(item.procurementSkuProductModel || '').trim();

  if (group === 'OIL_SEASONING_SUPPLEMENT') {
    if (rawMethod && rawMethod !== '-' && rawMethod !== '充分搅拌') {
      return rawMethod;
    }
    if (rawMethod === '充分搅拌') {
      if (formLabel === '油脂') return '倒入充分搅拌';
      if (SALT_SEASONING_NAME_PATTERN.test(baseName)) return '撒入充分搅拌';
      return '充分搅拌';
    }
    if (formLabel === '片剂') return '研粉拌匀';
    if (formLabel === '胶囊') {
      if (SOFTGEL_OIL_HINT_PATTERN.test(`${baseName} ${modelText}`)) {
        return '剪破挤油拌匀';
      }
      return '拆胶囊倒粉拌匀';
    }
    if (formLabel === '油脂' || formLabel === '液体') return '倒入充分拌匀';
    if (formLabel === '粉末') return '撒入充分拌匀';
    return rawMethod || '';
  }

  if (rawPrepHint && rawMethod) {
    return `${rawMethod} · ${rawPrepHint}`;
  }
  return rawPrepHint || rawMethod || '';
}

export function formatProductionSheetRow(
  item: ProductionSheetIngredientInput,
): FormattedProductionSheetRow {
  const group = classifyProductionSheetGroup(item);
  const displayName = resolveSheetBaseName(item);
  const brand =
    group === 'OIL_SEASONING_SUPPLEMENT'
      ? cleanBrandText(item.procurementSkuBrand)
      : '';
  const formLabel = resolveSheetPhysicalFormLabel(item, group);
  const { displayAmount, originalAmountHint } = formatSheetAmount(
    item.amount,
    item.unit,
    group,
  );
  const methodText = resolveSheetMethodText(item, group, formLabel);

  // 鸡蛋按克称重时附带「约N个」参考，方便拿蛋
  let noteSuffix = '';
  if (
    group === 'RAW' &&
    displayName.includes('鸡蛋') &&
    String(item.unit || '').trim().toLowerCase() === 'g'
  ) {
    const num = Number.parseFloat(String(item.amount || ''));
    if (Number.isFinite(num) && num >= 25) {
      noteSuffix = `约${Math.max(1, Math.round(num / 53))}个`;
    }
  }

  const unitConcentration =
    group === 'OIL_SEASONING_SUPPLEMENT'
      ? String(item.unitConcentration || '').trim()
      : '';
  const autoSwitchedFromName =
    group === 'OIL_SEASONING_SUPPLEMENT'
      ? String(item.autoSwitchedFromName || '').trim()
      : '';

  return {
    group,
    displayName,
    noteSuffix,
    brand,
    unitConcentration,
    autoSwitchedFromName,
    formLabel,
    displayAmount,
    originalAmountHint,
    methodText,
  };
}

export function groupProductionSheetRows(
  ingredients: ProductionSheetIngredientInput[],
): Array<{
  key: ProductionSheetGroupKey;
  title: string;
  rows: FormattedProductionSheetRow[];
}> {
  const buckets = new Map<ProductionSheetGroupKey, FormattedProductionSheetRow[]>([
    ['RAW', []],
    ['COOKED', []],
    ['OIL_SEASONING_SUPPLEMENT', []],
  ]);

  for (const item of ingredients) {
    if (item.isTotalWeight) continue;
    const formatted = formatProductionSheetRow(item);
    buckets.get(formatted.group)!.push(formatted);
  }

  return PRODUCTION_SHEET_GROUPS.map((g) => ({
    key: g.key,
    title: g.title,
    rows: buckets.get(g.key) || [],
  })).filter((g) => g.rows.length > 0);
}
