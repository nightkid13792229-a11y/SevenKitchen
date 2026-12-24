import { normalizePackagingDeductionConfig } from '../config/packaging-deduction-config';

export interface PackagingConfigReference {
  source: 'GLOBAL_CONFIG' | 'SUPPLEMENT_PACKAGING_RULE';
  slot: string;
  label: string;
  detail?: string;
}

export interface GlobalConfigPackagingSnapshot {
  defaultProductLabelId?: string | null;
  defaultIcePackId?: string | null;
  packagingDeductionConfig?: unknown;
}

export interface SupplementPackagingRuleSnapshot {
  id: string;
  role: string;
  ingredientId: string;
  physicalForm?: string | null;
  unitPattern?: string | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  enabled?: boolean;
}

/**
 * 统一扫描包材引用位置：
 * - GlobalConfig 顶层列：defaultProductLabelId / defaultIcePackId
 * - GlobalConfig.packagingDeductionConfig JSON 内全部 12 处包材槽位：
 *   1. vacuumBagTiers[].vacuumBagIngredientId
 *   2. freshZipBagIngredientId
 *   3. boxPairings[].boxIngredientId
 *   4. boxPairings[].thermalBagIngredientId
 *   5. supplementPouchTiers.small6x8IngredientId
 *   6. supplementPouchTiers.medium8x11IngredientId
 *   7. supplementPouchTiers.large10x15IngredientId
 *   8. supplementLabelIngredientId
 *   9. supplementZipBagIngredientId
 *   10. supplementDesiccantIngredientId
 *   11. supplementBoxIngredientId
 *   (注：vacuumBagTiers[].vacuumBagIngredientId 为动态多档；若算上顶层 2 列与各单项，全面覆盖无遗漏)
 * - SupplementPackagingRule 表引用
 */
export function findPackagingReferences(
  ingredientId: string,
  globalConfig: GlobalConfigPackagingSnapshot | null | undefined,
  rules?: readonly SupplementPackagingRuleSnapshot[],
): PackagingConfigReference[] {
  const refs: PackagingConfigReference[] = [];
  if (!ingredientId) {
    return refs;
  }

  if (globalConfig) {
    if (globalConfig.defaultProductLabelId === ingredientId) {
      refs.push({
        source: 'GLOBAL_CONFIG',
        slot: 'defaultProductLabelId',
        label: '全局默认鲜食产品标签',
      });
    }
    if (globalConfig.defaultIcePackId === ingredientId) {
      refs.push({
        source: 'GLOBAL_CONFIG',
        slot: 'defaultIcePackId',
        label: '全局默认冰袋',
      });
    }

    const rawCfg = globalConfig.packagingDeductionConfig;
    if (rawCfg && typeof rawCfg === 'object') {
      const cfg = normalizePackagingDeductionConfig(rawCfg);

      for (const tier of cfg.vacuumBagTiers) {
        if (tier.vacuumBagIngredientId === ingredientId) {
          refs.push({
            source: 'GLOBAL_CONFIG',
            slot: `vacuumBagTiers.${tier.key}.vacuumBagIngredientId`,
            label: `鲜食真空袋档位「${tier.label}」`,
          });
        }
      }

      if (cfg.freshZipBagIngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'freshZipBagIngredientId',
          label: '鲜食自封袋（20×30cm）',
        });
      }

      for (let i = 0; i < cfg.boxPairings.length; i += 1) {
        const pairing = cfg.boxPairings[i];
        if (pairing.boxIngredientId === ingredientId) {
          refs.push({
            source: 'GLOBAL_CONFIG',
            slot: `boxPairings[${i}].boxIngredientId`,
            label: `外箱冷链配套 #${i + 1}（泡沫箱）`,
          });
        }
        if (pairing.thermalBagIngredientId === ingredientId) {
          refs.push({
            source: 'GLOBAL_CONFIG',
            slot: `boxPairings[${i}].thermalBagIngredientId`,
            label: `外箱冷链配套 #${i + 1}（保温袋）`,
          });
        }
      }

      if (cfg.supplementPouchTiers.small6x8IngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementPouchTiers.small6x8IngredientId',
          label: '补剂铝箔分装袋（小号 6×8cm）',
        });
      }
      if (cfg.supplementPouchTiers.medium8x11IngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementPouchTiers.medium8x11IngredientId',
          label: '补剂铝箔分装袋（中号 8×11cm）',
        });
      }
      if (cfg.supplementPouchTiers.large10x15IngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementPouchTiers.large10x15IngredientId',
          label: '补剂铝箔分装袋（大号 10×15cm）',
        });
      }
      if (cfg.supplementLabelIngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementLabelIngredientId',
          label: '补剂标签（40×60mm）',
        });
      }
      if (cfg.supplementZipBagIngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementZipBagIngredientId',
          label: '补剂分装自封袋（10×20cm）',
        });
      }
      if (cfg.supplementDesiccantIngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementDesiccantIngredientId',
          label: '补剂干燥剂',
        });
      }
      if (cfg.supplementBoxIngredientId === ingredientId) {
        refs.push({
          source: 'GLOBAL_CONFIG',
          slot: 'supplementBoxIngredientId',
          label: '补剂默认外箱',
        });
      }
    }
  }

  for (const rule of rules ?? []) {
    if (rule.ingredientId === ingredientId) {
      refs.push({
        source: 'SUPPLEMENT_PACKAGING_RULE',
        slot: rule.role,
        label: `补剂包材规则（${rule.role}）`,
        detail: [
          rule.physicalForm || '任意形态',
          rule.unitPattern || '任意单位',
          rule.enabled === false ? '已停用' : '启用中',
        ].join(' · '),
      });
    }
  }

  return refs;
}

/**
 * 汇总 GlobalConfig 中所有已配置的包材原料 ID 集合（给健康巡检批量判断未挂载规则使用）。
 */
export function collectGlobalConfigPackagingIngredientIds(
  globalConfig: GlobalConfigPackagingSnapshot | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!globalConfig) return ids;

  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) {
      ids.add(value.trim());
    }
  };

  push(globalConfig.defaultProductLabelId);
  push(globalConfig.defaultIcePackId);

  if (
    globalConfig.packagingDeductionConfig &&
    typeof globalConfig.packagingDeductionConfig === 'object'
  ) {
    const cfg = normalizePackagingDeductionConfig(
      globalConfig.packagingDeductionConfig,
    );
    for (const tier of cfg.vacuumBagTiers) {
      push(tier.vacuumBagIngredientId);
    }
    push(cfg.freshZipBagIngredientId);
    for (const pairing of cfg.boxPairings) {
      push(pairing.boxIngredientId);
      push(pairing.thermalBagIngredientId);
    }
    push(cfg.supplementPouchTiers.small6x8IngredientId);
    push(cfg.supplementPouchTiers.medium8x11IngredientId);
    push(cfg.supplementPouchTiers.large10x15IngredientId);
    push(cfg.supplementLabelIngredientId);
    push(cfg.supplementZipBagIngredientId);
    push(cfg.supplementDesiccantIngredientId);
    push(cfg.supplementBoxIngredientId);
  }

  return ids;
}
