/**
 * 生产锅次的「原料用量」计算
 *
 * 这是**唯一一处**负责回答"这一锅用掉多少原料"的地方。
 *
 * 为什么必须只留一处：原先三处各算各的，口径互不相同 ——
 *   1. 车间界面（小程序）算得对，但只用来显示
 *   2. 后端后台路径用 `ratio` 算，**漏了损耗率**；补剂按营养素目标定量时
 *      `ratio` 本来就是 0，直接抛错
 *   3. 定价/成本那条路又是另一套（还要除出成率）
 *
 * 结果是"员工看到的数字"和"系统要扣的数字"可能不是同一个数。
 * 这里按**车间界面一致的口径**实现，供扣减原料库存使用：
 *
 *   投料毛重（生料下锅总重） = 锅净产出 × 损耗率
 *   食材/包材：**克数 ÷ 食材克数合计**（没有克数才退回存着的配比%）× 投料毛重
 *   补剂：按营养素目标定量（与成本核算同一个函数），**以本锅生料下锅总重为基数、不乘补剂损耗率**（2026-12-24 老板确认口径）
 *
 * 为什么食材优先用克数：快照里的 `ratio` 是发布时写死的，分母一旦过期
 * （2026-10-28：克数合计 311g、配比按 385.2g 算），车间就会少投料 20%。
 * 克数不随分母变化，所以有克数就一定能算对。
 *
 * 补剂损耗率只用于采购备货与成本计价，绝不进入车间制作单与打印单实际投料量。
 */

import type { SupplementTarget } from '../../domain/ingredient/types';
import { calculateSupplementDose } from '../../domain/ingredient/supplement-targets';

export interface ProductionUsageItem {
  ingredientId: string;
  name: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  /** 应投量（数值；单位见 unit） */
  requiredAmount: number;
  /** 展示单位：食材是 g，补剂可能是 粒/片/ml */
  unit: string;
  /** 可读的算式，便于车间与后台核对 */
  calculation: string;
  /** 食材实耗系数（仅在 < 0.95 需要生/干货换算备料时附带） */
  consumptionFactor?: number;
  /** 备料应取生/干货量（= 应投量 × 实耗系数，供谷物/豆类/干菌备料参考） */
  rawPrepAmount?: number;
  /** 备料单位（默认同 unit） */
  rawPrepUnit?: string;
  /** 制作单直接展示给员工的备料提示，如「取干货约 10g 泡发」「取生/干货约 42.8g 煮熟」 */
  rawPrepHint?: string;
}

export interface ProductionUsageResult {
  /** 投料毛重（含损耗） */
  foodInputWeightG: number;
  lossRate: number;
  items: ProductionUsageItem[];
  /** 算不出用量的原料（值为 0），调用方需要提示而不是静默丢掉 */
  skipped: Array<{ ingredientId: string; name: string; reason: string }>;
}

export interface CalculateProductionUsageParams {
  recipeSnapshot: any;
  /** 这一锅的净产出（g） */
  totalProductionG: number;
  /** 全局补剂损耗率（后台可调），补剂自己没设时才用 */
  supplementLossRate: number;
}

export function calculateProductionUsage(
  params: CalculateProductionUsageParams,
): ProductionUsageResult {
  const { recipeSnapshot, totalProductionG } = params;
  const lossRate = positive(recipeSnapshot?.production_loss_rate) ?? 1.07;
  const foodInputWeightG = totalProductionG * lossRate;
  const items: ProductionUsageItem[] = [];
  const skipped: ProductionUsageResult['skipped'] = [];

  const recipeItems: any[] = Array.isArray(recipeSnapshot?.items)
    ? recipeSnapshot.items
    : [];

  /**
   * 食材克数合计：配比优先按「克数 ÷ 食材合计」现算。
   *
   * 快照里存的 `ratio` 是发布时写死的；一旦当时的分母过期（2026-10-28：
   * 克数合计 311g、存的配比却按 385.2g 算），车间就会少投料。
   * 克数不随分母变化，所以只要快照里有 `example_weight`，就用克数推导；
   * 没有克数的老数据才退回存着的配比。
   */
  const foodWeightTotalG = recipeItems.reduce((sum, item) => {
    const rawType = String(item?.ingredient_type || 'FOOD').toUpperCase();
    if (rawType === 'SUPPLEMENT' || rawType === 'PACKAGING') return sum;
    const weight = resolveFoodExampleWeightG(item);
    return weight !== null ? sum + weight : sum;
  }, 0);

  for (const item of recipeItems) {
    const ingredientId = item?.ingredient_id || item?.ingredientId;
    if (!ingredientId) continue;

    const name = item?.name || '未知原料';
    const rawType = String(item?.ingredient_type || item?.ingredientType || 'FOOD')
      .toUpperCase();
    const type: ProductionUsageItem['type'] =
      rawType === 'SUPPLEMENT'
        ? 'SUPPLEMENT'
        : rawType === 'PACKAGING'
          ? 'PACKAGING'
          : 'FOOD';

    if (type === 'SUPPLEMENT') {
      const resolved = resolveSupplementUsage({
        item,
        name,
        ingredientId,
        foodInputWeightG,
      });
      if (resolved) {
        items.push(resolved);
      } else {
        // 补剂既没有营养素目标、也没有配比 —— 算不出用量，交回调用方提示
        const ratio = positive(item?.ratio);
        skipped.push({
          ingredientId,
          name,
          reason: ratio
            ? '配比或营养素目标缺失'
            : '既没有营养素目标也没有配比，无法推算应投量',
        });
      }
      continue;
    }

    const exampleWeightG = resolveFoodExampleWeightG(item) ?? Number.NaN;
    const derivedRatio =
      type === 'FOOD' &&
      foodWeightTotalG > 0 &&
      Number.isFinite(exampleWeightG) &&
      exampleWeightG > 0
        ? (exampleWeightG / foodWeightTotalG) * 100
        : null;
    const ratio = derivedRatio ?? positive(item?.ratio);
    if (!ratio) {
      skipped.push({
        ingredientId,
        name,
        reason: '配方快照里既没有克数也没有配比',
      });
      continue;
    }

    const requiredAmount = round4(foodInputWeightG * (ratio / 100));
    if (requiredAmount <= 0) {
      skipped.push({ ingredientId, name, reason: '按配比算出的用量为 0' });
      continue;
    }

    items.push({
      ingredientId,
      name,
      type,
      requiredAmount,
      unit: 'g',
      calculation:
        derivedRatio !== null
          ? `投料毛重 ${round2(foodInputWeightG)}g（净产出 ${round2(
              totalProductionG,
            )}g × 损耗率 ${lossRate}）× 克数占比 ${round2(
              derivedRatio,
            )}%（${exampleWeightG}g ÷ 食材合计 ${round2(
              foodWeightTotalG,
            )}g）= ${requiredAmount}g`
          : `投料毛重 ${round2(foodInputWeightG)}g（净产出 ${round2(
              totalProductionG,
            )}g × 损耗率 ${lossRate}）× 配比 ${round2(
              ratio,
            )}% = ${requiredAmount}g`,
    });
  }

  return { foodInputWeightG, lossRate, items, skipped };
}

function resolveFoodExampleWeightG(item: any): number | null {
  const rawWeight = Number(item?.example_weight ?? item?.exampleWeight);
  if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
    return null;
  }
  const rawBasisType = String(
    item?.nutrition_profile_snapshot?.meta?.rawBasisType ?? '',
  ).toUpperCase();
  if (rawBasisType === 'PER_1_ML' || rawBasisType === 'PER_100_ML') {
    const density = positive(
      item?.properties?.density_g_per_ml ??
        item?.nutrition_profile_snapshot?.meta?.densityGPerMl,
    );
    if (density) {
      return rawWeight * density;
    }
  }
  return rawWeight;
}

function resolveSupplementUsage(params: {
  item: any;
  name: string;
  ingredientId: string;
  foodInputWeightG: number;
}): ProductionUsageItem | null {
  const { item, name, ingredientId, foodInputWeightG } = params;

  const targets = normalizeTargets(item?.supplement_targets);

  if (targets.length > 0 && item?.nutrition_profile_snapshot) {
    try {
      const dose = calculateSupplementDose({
        nutritionProfile: item.nutrition_profile_snapshot,
        targets,
        // 车间实际投料：以本锅生料下锅总重为基数，且不乘补剂损耗率（避免过量投料与双算损耗）
        basisWeightG: foodInputWeightG,
        baseUnit: item?.base_unit ?? item?.baseUnit ?? null,
        lossRate: 1,
      });
      const requiredAmount = round4(dose.amount);
      if (requiredAmount > 0) {
        const unit = resolveSupplementUnit(item);
        return {
          ingredientId,
          name,
          type: 'SUPPLEMENT',
          requiredAmount,
          unit,
          calculation: `按营养素目标：生料下锅总重 ${round2(
            foodInputWeightG,
          )}g ÷ 1000 × 每 kg 目标量 ÷ 浓度 = ${requiredAmount}${unit}（不含补剂损耗余量）`,
        };
      }
    } catch {
      // 浓度缺失等异常：不阻断整锅，回退到配比
    }
  }

  // 回退：按配比（补剂里也有按比例加的，例如某些粉剂）；同样以生料下锅总重为准，不乘补剂损耗率
  const ratio = positive(item?.ratio);
  if (!ratio) return null;
  const requiredAmount = round4(foodInputWeightG * (ratio / 100));
  if (requiredAmount <= 0) return null;

  return {
    ingredientId,
    name,
    type: 'SUPPLEMENT',
    requiredAmount,
    unit: resolveSupplementUnit(item),
    calculation: `按配比：生料下锅总重 ${round2(
      foodInputWeightG,
    )}g × 配比 ${ratio}% = ${requiredAmount}（不含补剂损耗余量）`,
  };
}

function normalizeTargets(value: unknown): SupplementTarget[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (target: any) => target?.fieldPath && Number(target?.targetValuePerKg) > 0,
  ) as SupplementTarget[];
}

function resolveSupplementUnit(item: any): string {
  return (
    item?.unit_display_label ||
    item?.unitDisplayLabel ||
    item?.unit ||
    'g'
  );
}

function positive(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

const REHYDRATE_NAME_PATTERN = /菌|木耳|银耳|干货|干贝|海米|虾皮/;

function formatHintAmount(value: number): string {
  const rounded =
    value >= 1 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100;
  return String(rounded);
}

/**
 * 为「配方按熟重/鲜重、仓库按生/干货入库」（实耗系数 < 0.95）的食材附带制作单备料提示，
 * 让员工一眼知道应取多少生米、干豆或干菌去煮熟/泡发；
 * 去皮/去壳类（系数 >= 1）仍按去皮后净重称量入锅，不附带此提示以免误称毛重。
 */
export function attachRawPrepHints(
  items: ProductionUsageItem[],
  factorByIngredientId: Map<string, number>,
): ProductionUsageItem[] {
  if (!items.length || !factorByIngredientId.size) {
    return items;
  }

  return items.map((item) => {
    if (item.type !== 'FOOD' || !(item.requiredAmount > 0)) {
      return item;
    }
    const factor = Number(factorByIngredientId.get(item.ingredientId));
    if (!Number.isFinite(factor) || factor <= 0 || factor >= 0.95) {
      return item;
    }

    const rawPrepAmount = round2(item.requiredAmount * factor);
    if (!(rawPrepAmount > 0)) {
      return item;
    }

    const amountText = formatHintAmount(rawPrepAmount);
    const isRehydrate = REHYDRATE_NAME_PATTERN.test(item.name || '');
    const rawPrepHint = isRehydrate
      ? `取干货约 ${amountText}${item.unit} 泡发`
      : `取生/干货约 ${amountText}${item.unit} 煮熟`;

    return {
      ...item,
      consumptionFactor: factor,
      rawPrepAmount,
      rawPrepUnit: item.unit,
      rawPrepHint,
    };
  });
}
