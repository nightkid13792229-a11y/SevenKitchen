/**
 * 制作单预览与打印统一分组与投用量格式化（与后端 production-sheet-format.util.ts 保持一致）。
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
  if (!trimmed || PLACEHOLDER_TOKENS.has(trimmed.toLowerCase()) || PLACEHOLDER_TOKENS.has(trimmed)) {
    return '';
  }
  return trimmed;
}

function resolveBaseName(item: ProductionSheetIngredientInput): string {
  return String(item.standardIngredientName || item.name || '').trim() || '-';
}

export function classifyProductionSheetGroup(
  item: ProductionSheetIngredientInput,
): ProductionSheetGroupKey {
  const typeLabel = String(item.typeLabel || '').trim();
  const typeClass = String(item.typeClass || '').trim().toLowerCase();
  const cfctClass = String(item.cfctClass || '').trim();
  const baseName = resolveBaseName(item);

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
  if (group !== 'OIL_SEASONING_SUPPLEMENT') return '';

  const cfctClass = String(item.cfctClass || '').trim();
  const baseName = resolveBaseName(item);
  const unit = String(item.unit || '').trim();
  const rawForm = String(item.physicalForm || '').trim().toUpperCase();

  // 显式产品形态（physicalForm）优先于单位猜测，确保详情页、打印预览与 PDF 口径一致
  if (rawForm && PHYSICAL_FORM_LABEL_MAP[rawForm]) {
    if (
      rawForm === 'LIQUID' &&
      (cfctClass.includes('油脂') || OIL_NAME_PATTERN.test(baseName))
    ) {
      return '油脂';
    }
    return PHYSICAL_FORM_LABEL_MAP[rawForm];
  }
  if (unit === '粒') return '胶囊';
  if (unit === '片') return '片剂';
  if (cfctClass.includes('油脂') || OIL_NAME_PATTERN.test(baseName)) return '油脂';
  if (unit === '滴' || unit.toLowerCase() === 'ml') return '液体';
  if (unit.toLowerCase() === 'g' || baseName.includes('粉') || SALT_SEASONING_NAME_PATTERN.test(baseName)) {
    return '粉末';
  }
  return '';
}

function formatCompactNumber(value: number, maxDecimals = 2): string {
  const factor = 10 ** maxDecimals;
  return String(Math.round(value * factor) / factor);
}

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
      originalAmountHint: diff >= 0.01 ? `原${formatCompactNumber(num, 2)}` : '',
    };
  }

  if (cleanUnit === '粒') {
    const snapped = num >= 0.5 ? Math.round(num) : Math.round(num * 100) / 100;
    const diff = Math.abs(snapped - num);
    return {
      displayAmount: `${formatCompactNumber(snapped, 2)}粒`,
      originalAmountHint: diff >= 0.01 ? `原${formatCompactNumber(num, 2)}` : '',
    };
  }

  if (cleanUnit.toLowerCase() === 'g' || cleanUnit.toLowerCase() === 'ml') {
    if (group === 'OIL_SEASONING_SUPPLEMENT' || num < 20) {
      const rounded1 = Math.round(num * 10) / 10;
      const formatted =
        Number.isInteger(rounded1) && rounded1 >= 10
          ? String(rounded1)
          : rounded1.toFixed(1);
      return { displayAmount: `${formatted}${cleanUnit}`, originalAmountHint: '' };
    }
    return { displayAmount: `${Math.round(num)}${cleanUnit}`, originalAmountHint: '' };
  }

  return { displayAmount: `${formatCompactNumber(num, 2)}${cleanUnit}`, originalAmountHint: '' };
}

export function resolveSheetMethodText(
  item: ProductionSheetIngredientInput,
  group: ProductionSheetGroupKey,
  formLabel: string,
): string {
  const rawMethod = String(item.method || '').trim();
  const rawPrepHint = String(item.rawPrepHint || '').trim();
  const baseName = resolveBaseName(item);
  const modelText = String(item.procurementSkuProductModel || '').trim();

  if (group === 'OIL_SEASONING_SUPPLEMENT') {
    if (rawMethod && rawMethod !== '-' && rawMethod !== '充分搅拌') return rawMethod;
    if (rawMethod === '充分搅拌') {
      if (formLabel === '油脂') return '倒入充分搅拌';
      if (SALT_SEASONING_NAME_PATTERN.test(baseName)) return '撒入充分搅拌';
      return '充分搅拌';
    }
    if (formLabel === '片剂') return '研粉拌匀';
    if (formLabel === '胶囊') {
      return SOFTGEL_OIL_HINT_PATTERN.test(`${baseName} ${modelText}`)
        ? '剪破挤油拌匀'
        : '拆胶囊倒粉拌匀';
    }
    if (formLabel === '油脂' || formLabel === '液体') return '倒入充分拌匀';
    if (formLabel === '粉末') return '撒入充分拌匀';
    return rawMethod || '';
  }

  if (rawPrepHint && rawMethod) return `${rawMethod} · ${rawPrepHint}`;
  return rawPrepHint || rawMethod || '';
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
    const group = classifyProductionSheetGroup(item);
    const displayName = resolveBaseName(item);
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

    buckets.get(group)!.push({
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
    });
  }

  return PRODUCTION_SHEET_GROUPS.map((g) => ({
    key: g.key,
    title: g.title,
    rows: buckets.get(g.key) || [],
  })).filter((g) => g.rows.length > 0);
}
