/**
 * 产品线 5 阶段样板映射规则（老板 2026-12-07 确认口径）。
 *
 * 营养师日常按以下顺序搭配方，保证同一系列 5 个生命阶段核心原料改动最少：
 *   1. 普通成年犬（HIGH_ACTIVITY_ADULT）→ 为 低能量成年犬 / 老年犬（LOW_ACTIVITY_ADULT_OR_SENIOR）打样板；
 *   2. 14 周以上幼犬（PUPPY_14_WEEKS_PLUS）→ 为 小于 14 周幼犬（PUPPY_UNDER_14_WEEKS）和 繁殖期（REPRODUCTION）打样板。
 */

export const SERIES_LIFE_STAGE_DISPLAY_LABELS: Record<string, string> = {
  HIGH_ACTIVITY_ADULT: '普通成年犬',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能量成年犬 / 老年犬',
  PUPPY_14_WEEKS_PLUS: '14 周以上幼犬',
  PUPPY_UNDER_14_WEEKS: '小于 14 周幼犬',
  REPRODUCTION: '繁殖期',
};

/** 面向产品线 5 阶段设计的展示顺序（主起点阶段排在各自被驱动阶段前面） */
export const CATALOG_STAGE_DESIGN_ORDER = [
  'HIGH_ACTIVITY_ADULT',
  'LOW_ACTIVITY_ADULT_OR_SENIOR',
  'PUPPY_14_WEEKS_PLUS',
  'PUPPY_UNDER_14_WEEKS',
  'REPRODUCTION',
] as const;

export type CatalogSeriesLifeStage =
  (typeof CATALOG_STAGE_DESIGN_ORDER)[number];

export type CatalogLifeStageFamily = 'ADULT_FAMILY' | 'GROWTH_REPRO_FAMILY';

export function getLifeStageFamily(
  stage: string | null | undefined,
): CatalogLifeStageFamily | null {
  const key = String(stage ?? '').trim();
  if (
    key === 'HIGH_ACTIVITY_ADULT' ||
    key === 'LOW_ACTIVITY_ADULT_OR_SENIOR'
  ) {
    return 'ADULT_FAMILY';
  }
  if (
    key === 'PUPPY_14_WEEKS_PLUS' ||
    key === 'PUPPY_UNDER_14_WEEKS' ||
    key === 'REPRODUCTION'
  ) {
    return 'GROWTH_REPRO_FAMILY';
  }
  return null;
}

export function isSameLifeStageFamily(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const familyA = getLifeStageFamily(a);
  const familyB = getLifeStageFamily(b);
  return familyA !== null && familyA === familyB;
}

/** 首选样板来源：目标阶段 → 推荐复制/沿用的源阶段 */
export const RECOMMENDED_TEMPLATE_STAGE_MAP: Partial<
  Record<CatalogSeriesLifeStage, CatalogSeriesLifeStage>
> = {
  LOW_ACTIVITY_ADULT_OR_SENIOR: 'HIGH_ACTIVITY_ADULT',
  PUPPY_UNDER_14_WEEKS: 'PUPPY_14_WEEKS_PLUS',
  REPRODUCTION: 'PUPPY_14_WEEKS_PLUS',
};

/** 若首选样板尚未设计，按血缘相近程度降序查找同系列备用参考阶段 */
export const FALLBACK_TEMPLATE_STAGES_MAP: Record<
  CatalogSeriesLifeStage,
  readonly CatalogSeriesLifeStage[]
> = {
  LOW_ACTIVITY_ADULT_OR_SENIOR: [
    'HIGH_ACTIVITY_ADULT',
    'PUPPY_14_WEEKS_PLUS',
    'REPRODUCTION',
    'PUPPY_UNDER_14_WEEKS',
  ],
  PUPPY_UNDER_14_WEEKS: [
    'PUPPY_14_WEEKS_PLUS',
    'REPRODUCTION',
    'HIGH_ACTIVITY_ADULT',
    'LOW_ACTIVITY_ADULT_OR_SENIOR',
  ],
  REPRODUCTION: [
    'PUPPY_14_WEEKS_PLUS',
    'PUPPY_UNDER_14_WEEKS',
    'HIGH_ACTIVITY_ADULT',
    'LOW_ACTIVITY_ADULT_OR_SENIOR',
  ],
  HIGH_ACTIVITY_ADULT: [
    'LOW_ACTIVITY_ADULT_OR_SENIOR',
    'PUPPY_14_WEEKS_PLUS',
    'REPRODUCTION',
    'PUPPY_UNDER_14_WEEKS',
  ],
  PUPPY_14_WEEKS_PLUS: [
    'HIGH_ACTIVITY_ADULT',
    'PUPPY_UNDER_14_WEEKS',
    'REPRODUCTION',
    'LOW_ACTIVITY_ADULT_OR_SENIOR',
  ],
};

export function getSeriesLifeStageLabel(stage: string | null | undefined): string {
  const key = String(stage ?? '').trim();
  return SERIES_LIFE_STAGE_DISPLAY_LABELS[key] ?? (key || '未指定阶段');
}

export function getRecommendedTemplateStage(
  lifeStage: string | null | undefined,
): CatalogSeriesLifeStage | null {
  const key = String(lifeStage ?? '').trim() as CatalogSeriesLifeStage;
  return RECOMMENDED_TEMPLATE_STAGE_MAP[key] ?? null;
}

export function getTemplateStagePriorityList(
  lifeStage: string | null | undefined,
): CatalogSeriesLifeStage[] {
  const key = String(lifeStage ?? '').trim() as CatalogSeriesLifeStage;
  const list = FALLBACK_TEMPLATE_STAGES_MAP[key];
  if (list) return [...list];
  return CATALOG_STAGE_DESIGN_ORDER.filter((stage) => stage !== key);
}

/** 面向营养师和 AI 的阶段样板关系提示 */
export function describeStageTemplateHint(
  lifeStage: string | null | undefined,
): string {
  const key = String(lifeStage ?? '').trim();
  if (key === 'HIGH_ACTIVITY_ADULT') {
    return '成犬主样板起点：完成后可直接复制到「低能量成年犬 / 老年犬」微调，改动最少。';
  }
  if (key === 'LOW_ACTIVITY_ADULT_OR_SENIOR') {
    return '推荐以「普通成年犬」为样板复制原料，保持主食材骨架一致，重点微调能量密度与蛋白/脂肪比例。';
  }
  if (key === 'PUPPY_14_WEEKS_PLUS') {
    return '幼犬与繁殖主样板起点：完成后可直接复制到「小于 14 周幼犬」和「繁殖期」微调，改动最少。';
  }
  if (key === 'PUPPY_UNDER_14_WEEKS') {
    return '推荐以「14 周以上幼犬」为样板复制原料，保持核心食材一致，重点微调幼龄期蛋白与钙磷要求。';
  }
  if (key === 'REPRODUCTION') {
    return '推荐以「14 周以上幼犬」为样板复制原料，保持核心食材一致，重点适配繁殖/哺乳期能量与矿物质需求。';
  }
  return '建议优先以「普通成年犬」或「14 周以上幼犬」作为同系列核心样板。';
}
