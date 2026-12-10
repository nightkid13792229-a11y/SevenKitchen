/**
 * AI 营养方案卡 · 约束的展示口径（2026-11-29）。
 *
 * 为什么要有这一层：`propose_plan` 里的 `unit` 是给评估引擎用的枚举
 * （决定这条约束按干物质还是每 1000 千卡去比对），过去直接显示在表格里，
 * 设计师看到的是 `PERCENT_DM` 这种字段名，数值又不带单位，
 * 只能靠猜“0.08–0.15 到底是 % 还是 g”。
 *
 * 这里只做展示，不改变任何数值或口径：
 * - 单位列：枚举 → 中文口径；
 * - 范围列：把百分号、营养素计量单位（g / mg / IU）补到数值上。
 */

/** 单位枚举 → 中文口径。新增枚举时在这里补，不要回退成英文。 */
const PLAN_UNIT_LABELS: Record<string, string> = {
  PERCENT_DM: '占干物质',
  PER_KG_DM: '每千克干物质',
  PER_1000_KCAL: '每 1000 千卡',
  PER_MJ: '每兆焦',
  G_PER_DAY: '每日',
  OTHER: '其他',
};

/** 单位枚举 → 一句话解释，用鼠标悬停看。 */
const PLAN_UNIT_HINTS: Record<string, string> = {
  PERCENT_DM: '占干物质：以去除水分后的干物质为基数计算的百分比',
  PER_KG_DM: '每千克干物质：以每千克干物质为基数计量（常用于微量元素和维生素）',
  PER_1000_KCAL: '每 1000 千卡：按每 1000 千卡代谢能折算',
  PER_MJ: '每兆焦：按每兆焦代谢能折算',
  G_PER_DAY: '每日：每天需要摄入的总量',
  OTHER: '其他口径：营养评估不会自动按这条比对',
};

function normalizeCode(unit?: string | null): string {
  return String(unit ?? '').trim().toUpperCase();
}

/** 单位列文案：认识的枚举转中文，不认识的保留原样（不吞信息）。 */
export function planUnitLabel(unit?: string | null): string {
  const raw = String(unit ?? '').trim();
  if (!raw) return '—';
  return PLAN_UNIT_LABELS[normalizeCode(raw)] ?? raw;
}

/** 单位列悬停解释；没有解释时返回空串。 */
export function planUnitHint(unit?: string | null): string {
  return PLAN_UNIT_HINTS[normalizeCode(unit)] ?? '';
}

/**
 * 范围列文案：保留原来的 ≥ / ≤ / 区间写法，再补上单位。
 *
 * - 占干物质：补 `%`，如 `0.08–0.15%`；
 * - 其它口径：有营养素计量单位就补在后面，如 `≥0.5 mg`。
 */
export function formatPlanRange(
  min: number | null,
  max: number | null,
  unit?: string | null,
  nutrientUnit?: string | null,
): string {
  const range =
    min !== null && max !== null
      ? `${min}–${max}`
      : min !== null
        ? `≥${min}`
        : max !== null
          ? `≤${max}`
          : '—';
  if (range === '—') return range;

  if (normalizeCode(unit) === 'PERCENT_DM') return `${range}%`;

  const nutrient = String(nutrientUnit ?? '').trim();
  return nutrient ? `${range} ${nutrient}` : range;
}

/**
 * 单标签完整口径文案（供「爱犬信息 · 当前营养方案」与修订对比卡使用）：
 * 始终带出分母，避免把「脂肪 ≤ 15% 干物质」误显示成「脂肪 ≤ 15 g」。
 */
export function formatPlanConstraintBadge(c: {
  min: number | null;
  max: number | null;
  unit?: string | null;
  nutrientUnit?: string | null;
}): string {
  const range =
    c.min != null && c.max != null
      ? `${c.min}–${c.max}`
      : c.min != null
        ? `≥ ${c.min}`
        : c.max != null
          ? `≤ ${c.max}`
          : '';
  const code = normalizeCode(c.unit);
  const nutrient = String(c.nutrientUnit ?? '').trim();

  if (code === 'PERCENT_DM') {
    const isPercentWeight =
      !nutrient || nutrient === '%' || nutrient.toLowerCase() === 'g';
    const unitSuffix = isPercentWeight ? '% 干物质' : ` ${nutrient}/100g 干物质`;
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'PER_KG_DM') {
    const unitSuffix = nutrient ? ` ${nutrient}/kg 干物质` : ' /kg 干物质';
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'PER_1000_KCAL') {
    const unitSuffix = nutrient ? ` ${nutrient}/1000kcal` : ' /1000kcal';
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'PER_MJ') {
    const unitSuffix = nutrient ? ` ${nutrient}/MJ` : ' /MJ';
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  if (code === 'G_PER_DAY') {
    const unitSuffix = ` ${nutrient || 'g'}/天`;
    return range ? `${range}${unitSuffix}` : unitSuffix.trim();
  }
  const fallbackUnit = nutrient || (code && code !== 'OTHER' ? String(c.unit).trim() : '');
  if (!range) return fallbackUnit || '—';
  return fallbackUnit ? `${range} ${fallbackUnit}` : range;
}
