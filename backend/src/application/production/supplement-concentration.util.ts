/**
 * 补剂单位浓度展示、形态标签与微量停产阈值工具。
 *
 * 2026-12-27 老板定稿口径：
 * - 制作单补剂行展示单位浓度（如「30mg/粒」「15IU/滴」「353mg/g」），配合名称与形态便于厨房一秒找瓶；
 * - 微量自动关闭生产排单默认阈值：粒/片 <= 1、粉剂/g/ml <= 2、滴剂 <= 10 滴。
 */

import {
  SupplementDosageService,
  normalizeSupplementUnit,
} from '../supplement-shop/supplement-dosage.service';

export interface SupplementConcentrationSource {
  name?: string | null;
  type?: string | null;
  baseUnit?: string | null;
  unitDisplayLabel?: string | null;
  physicalForm?: string | null;
  productModel?: string | null;
  properties?: Record<string, any> | null;
  nutritionProfile?: any;
  equivalenceGroup?: {
    nutrientKey?: string | null;
    nutrientLabel?: string | null;
    nutrientUnit?: string | null;
  } | null;
}

const PHYSICAL_FORM_LABELS: Record<string, string> = {
  CAPSULE: '胶囊',
  TABLET: '片剂',
  POWDER: '粉末',
  LIQUID: '液体',
};

const sharedDosageService = new SupplementDosageService();

function formatConcentrationNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 100) {
    return String(Math.round(value));
  }
  if (value >= 10) {
    const rounded1 = Math.round(value * 10) / 10;
    return Number.isInteger(rounded1) ? String(rounded1) : String(rounded1);
  }
  const rounded2 = Math.round(value * 100) / 100;
  return String(rounded2);
}

export function resolveSupplementDisplayUnit(
  ingredient: Pick<
    SupplementConcentrationSource,
    'unitDisplayLabel' | 'baseUnit' | 'properties'
  >,
): string {
  const props =
    ingredient?.properties && typeof ingredient.properties === 'object'
      ? ingredient.properties
      : {};
  const label = String(
    ingredient?.unitDisplayLabel ||
      props.display_unit ||
      props.serving_unit_label ||
      '',
  ).trim();
  if (label) return label;
  const base = String(ingredient?.baseUnit || '').trim().toUpperCase();
  if (base === 'G') return 'g';
  if (base === 'ML') return 'ml';
  if (base === 'PCS') return '粒';
  return 'g';
}

export function resolveSupplementPhysicalFormLabel(
  physicalForm?: string | null,
  unit?: string | null,
): string {
  const raw = String(physicalForm || '').trim().toUpperCase();
  if (raw && PHYSICAL_FORM_LABELS[raw]) {
    return PHYSICAL_FORM_LABELS[raw];
  }
  const cleanUnit = String(unit || '').trim();
  if (cleanUnit === '粒') return '胶囊';
  if (cleanUnit === '片') return '片剂';
  if (cleanUnit === '滴' || cleanUnit.toLowerCase() === 'ml') return '液体';
  if (cleanUnit.toLowerCase() === 'g' || cleanUnit === '平勺') return '粉末';
  return '';
}

/**
 * 计算单基准单位浓度展示文本，例如：
 *   - 30mg/粒（葡萄糖酸锌 Swanson）
 *   - 15IU/滴（维生素E NOW 液体滴剂）
 *   - 353mg/g（碳酸钙粉）
 *   - 225μg/片（碘化钾）
 *   - 300mg/粒（鱼油 EPA+DHA）
 */
export function formatSupplementUnitConcentration(
  ingredient: SupplementConcentrationSource | null | undefined,
  dosageService: SupplementDosageService = sharedDosageService,
): string {
  if (!ingredient) return '';
  const type = String(ingredient.type || 'SUPPLEMENT').toUpperCase();
  if (type !== 'SUPPLEMENT') return '';

  const unitLabel = resolveSupplementDisplayUnit(ingredient);
  const group = ingredient.equivalenceGroup;

  // 1. 优先用等价组主营养素 + 官方浓度解析器（与后台等价组详情页 100% 同源）
  if (group?.nutrientKey && group?.nutrientUnit) {
    const resolved = dosageService.resolveConcentration(ingredient, {
      fieldPath: group.nutrientKey,
      label: group.nutrientLabel || group.nutrientKey,
      unit: group.nutrientUnit,
      targetValuePerKg: 1,
    });
    if (resolved.status === 'OK' && resolved.value > 0) {
      const numStr = formatConcentrationNumber(resolved.value);
      const nutrientUnit = normalizeSupplementUnit(resolved.unit) || resolved.unit;
      if (numStr) {
        return `${numStr}${nutrientUnit}/${unitLabel}`;
      }
    }
  }

  // 2. 兜底：读取 properties.active_nutrients 第一项有效含量
  const activeNutrients = ingredient.properties?.active_nutrients;
  if (activeNutrients && typeof activeNutrients === 'object') {
    for (const rawVal of Object.values(activeNutrients)) {
      const rec =
        rawVal && typeof rawVal === 'object'
          ? (rawVal as Record<string, unknown>)
          : null;
      const val = Number(rec?.value ?? rawVal);
      const u = normalizeSupplementUnit(rec?.unit);
      if (Number.isFinite(val) && val > 0 && u) {
        const numStr = formatConcentrationNumber(val);
        if (numStr) {
          return `${numStr}${u}/${unitLabel}`;
        }
      }
    }
  }

  return '';
}

/**
 * 微量自动关闭生产排单的默认库存阈值（2026-12-27 老板确认）：
 * - 滴剂：<= 10 滴
 * - 粒 / 片（或按 PCS 计量）：<= 1
 * - 粉剂 / g / ml：<= 2
 */
export function getSupplementTraceDisableThreshold(ingredient: {
  baseUnit?: string | null;
  unitDisplayLabel?: string | null;
  physicalForm?: string | null;
  properties?: Record<string, any> | null;
}): { threshold: number; unitLabel: string } {
  const unitLabel = resolveSupplementDisplayUnit(ingredient);
  if (unitLabel === '滴') {
    return { threshold: 10, unitLabel: '滴' };
  }
  const baseUnit = String(ingredient.baseUnit || '').trim().toUpperCase();
  if (unitLabel === '粒' || unitLabel === '片' || baseUnit === 'PCS') {
    return { threshold: 1, unitLabel: unitLabel || '粒' };
  }
  return { threshold: 2, unitLabel: unitLabel || 'g' };
}
