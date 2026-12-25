import { areNutritionProfilesSemanticallyEqual } from '../../domain/ingredient/nutrition-profile.utils';
import type {
  IngredientBaseSnapshot,
  IngredientProposalPayload,
  ProposalDiffItem,
} from './ingredient-proposal.types';

const SCALAR_FIELD_LABELS: Array<{
  key: keyof IngredientProposalPayload;
  label: string;
}> = [
  { key: 'name', label: '原料名称' },
  { key: 'brand', label: '品牌' },
  { key: 'productModel', label: '规格/型号' },
  { key: 'purchaseChannel', label: '采购渠道' },
  { key: 'notes', label: '备注' },
  { key: 'baseUnit', label: '基准计量单位' },
  { key: 'unitDisplayLabel', label: '展示单位' },
  { key: 'purchaseUnit', label: '采购单位' },
  { key: 'purchaseToBaseRatio', label: '采购换算倍数' },
  { key: 'currentPricePerPurchaseUnit', label: '当前采购单价' },
  { key: 'procurementStrategy', label: '采购策略' },
  { key: 'diyEnabled', label: 'DIY 推荐开关' },
  { key: 'procurementEnabled', label: '用于采购/生产' },
  { key: 'supplementRetailEnabled', label: '补剂商城上架' },
  { key: 'inventoryTracked', label: '是否入库记库存' },
  { key: 'weightG', label: '单件自重（g）' },
  { key: 'maxCapacityG', label: '最大承重（g）' },
  { key: 'safetyStock', label: '安全库存' },
  { key: 'physicalForm', label: '物理形态' },
  { key: 'isOilBased', label: '油性内容物' },
  { key: 'shelfLifeMonths', label: '原厂保质期（月）' },
  { key: 'storageCondition', label: '储存条件' },
  { key: 'openedShelfLifeDays', label: '开封效期（天）' },
  { key: 'equivalenceGroupId', label: '等价组' },
  { key: 'equivalencePriority', label: '等价组优先级' },
];

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || a === null) return b === undefined || b === null;
  if (b === undefined || b === null) return false;
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-6;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 构建字段级改前→改后 Diff（供审核工作台与 preview 共用）。
 */
export function buildProposalDiff(params: {
  action: 'CREATE' | 'UPDATE';
  payload: IngredientProposalPayload;
  currentIngredient?: Record<string, any> | null;
  currentTagIds?: string[];
  currentAllergenTagIds?: string[];
  currentSkus?: any[];
  currentRecommendedProducts?: any[];
  currentNutritionMappings?: any[];
}): ProposalDiffItem[] {
  const diff: ProposalDiffItem[] = [];
  const payload = params.payload ?? {};
  const current = params.action === 'UPDATE' ? (params.currentIngredient ?? {}) : {};

  for (const { key, label } of SCALAR_FIELD_LABELS) {
    if (payload[key] === undefined) continue;
    const before = params.action === 'UPDATE' ? (current[key] ?? null) : null;
    const after = payload[key];
    if (params.action === 'CREATE' || !valuesEqual(before, after)) {
      diff.push({ field: String(key), label, before, after, kind: 'SCALAR' });
    }
  }

  if (payload.properties && typeof payload.properties === 'object') {
    const currentProps = (current.properties ?? {}) as Record<string, any>;
    for (const [propKey, nextVal] of Object.entries(payload.properties)) {
      const before = params.action === 'UPDATE' ? (currentProps[propKey] ?? null) : null;
      if (params.action === 'CREATE' || !valuesEqual(before, nextVal)) {
        diff.push({
          field: `properties.${propKey}`,
          label: `扩展属性.${propKey}`,
          before,
          after: nextVal,
          kind: 'PROPERTY',
        });
      }
    }
  }

  if (payload.tagOps) {
    diff.push({
      field: 'tagOps',
      label: '原料标签变更',
      before: params.currentTagIds ?? [],
      after: payload.tagOps,
      kind: 'COLLECTION',
    });
  }

  if (payload.allergenTagOps) {
    diff.push({
      field: 'allergenTagOps',
      label: '过敏原标签变更',
      before: params.currentAllergenTagIds ?? [],
      after: payload.allergenTagOps,
      kind: 'COLLECTION',
    });
  }

  if (payload.procurementSkuOps) {
    diff.push({
      field: 'procurementSkuOps',
      label: '采购 SKU 变更',
      before:
        params.action === 'UPDATE' ? (params.currentSkus ?? null) : null,
      after: payload.procurementSkuOps,
      kind: 'COLLECTION',
    });
  }

  if (payload.recommendedProductOps) {
    diff.push({
      field: 'recommendedProductOps',
      label: 'DIY 推荐商品变更',
      before:
        params.action === 'UPDATE'
          ? (params.currentRecommendedProducts ?? null)
          : null,
      after: payload.recommendedProductOps,
      kind: 'COLLECTION',
    });
  }

  if (payload.nutritionProfileOps) {
    diff.push({
      field: 'nutritionProfileOps',
      label: '营养档案变更',
      before:
        params.action === 'UPDATE'
          ? (params.currentNutritionMappings ?? null)
          : null,
      after: payload.nutritionProfileOps,
      kind: 'NUTRITION',
    });
  }

  return diff;
}

/**
 * 仅对本次 UPDATE 提案真正触及的字段（含标量/扩展属性/标签/过敏原/营养档案/SKU/推荐商品），
 * 检测 baseSnapshot 与当前库状态是否发生并发漂移。
 */
export function detectTouchedFieldConflicts(params: {
  payload: IngredientProposalPayload;
  baseSnapshot: IngredientBaseSnapshot | null | undefined;
  liveIngredient: Record<string, any> | null | undefined;
  liveTagIds?: string[];
  liveAllergenTagIds?: string[];
  liveNutritionMappings?: Array<{
    id: string;
    nutritionFoodId: string;
    isPrimary: boolean;
    updatedAt?: string;
  }>;
  liveSkus?: Array<{
    id: string;
    updatedAt?: string;
    currentPurchasePrice?: number;
    isActive?: boolean;
    isDefault?: boolean;
  }>;
  liveRecommendedProducts?: Array<{
    id: string;
    updatedAt?: string;
    isActive?: boolean;
  }>;
}): string[] {
  if (!params.baseSnapshot || !params.liveIngredient) {
    return [];
  }

  const conflicts: string[] = [];
  const payload = params.payload ?? {};
  const snapIng = params.baseSnapshot.ingredient ?? {};
  const liveIng = params.liveIngredient;

  for (const { key } of SCALAR_FIELD_LABELS) {
    if (payload[key] === undefined) continue;
    if (!valuesEqual(snapIng[key], liveIng[key])) {
      conflicts.push(String(key));
    }
  }

  if (payload.properties && typeof payload.properties === 'object') {
    const snapProps = (snapIng.properties ?? {}) as Record<string, any>;
    const liveProps = (liveIng.properties ?? {}) as Record<string, any>;
    for (const propKey of Object.keys(payload.properties)) {
      if (!valuesEqual(snapProps[propKey], liveProps[propKey])) {
        conflicts.push(`properties.${propKey}`);
      }
    }
  }

  if (payload.tagOps && params.liveTagIds) {
    const a = [...(params.baseSnapshot.tagIds ?? [])].sort();
    const b = [...params.liveTagIds].sort();
    if (!valuesEqual(a, b)) {
      conflicts.push('tagOps');
    }
  }

  if (payload.allergenTagOps && params.liveAllergenTagIds) {
    const a = [...(params.baseSnapshot.allergenTagIds ?? [])].sort();
    const b = [...params.liveAllergenTagIds].sort();
    if (!valuesEqual(a, b)) {
      conflicts.push('allergenTagOps');
    }
  }

  if (payload.nutritionProfileOps) {
    const snapMappings = (params.baseSnapshot.nutritionFoodMappings ?? [])
      .map((m) => ({
        id: m.id,
        nutritionFoodId: m.nutritionFoodId,
        isPrimary: m.isPrimary,
        updatedAt: m.updatedAt ?? '',
      }))
      .sort((x, y) => x.id.localeCompare(y.id));
    const liveMappings = (params.liveNutritionMappings ?? [])
      .map((m) => ({
        id: m.id,
        nutritionFoodId: m.nutritionFoodId,
        isPrimary: m.isPrimary,
        updatedAt: m.updatedAt ?? '',
      }))
      .sort((x, y) => x.id.localeCompare(y.id));

    const mappingsChanged =
      params.liveNutritionMappings !== undefined &&
      JSON.stringify(snapMappings) !== JSON.stringify(liveMappings);
    const profileChanged = !areNutritionProfilesSemanticallyEqual(
      snapIng.nutritionProfile,
      liveIng.nutritionProfile,
    );
    if (mappingsChanged || profileChanged) {
      conflicts.push('nutritionProfileOps');
    }
  }

  if (payload.procurementSkuOps && params.liveSkus) {
    if (params.baseSnapshot.procurementSkus) {
      const snapSkus = [...params.baseSnapshot.procurementSkus]
        .map((s) => ({
          id: s.id,
          updatedAt: s.updatedAt ?? '',
          currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
          isActive: Boolean(s.isActive),
          isDefault: Boolean(s.isDefault),
        }))
        .sort((x, y) => x.id.localeCompare(y.id));
      const liveSkus = [...params.liveSkus]
        .map((s) => ({
          id: s.id,
          updatedAt: s.updatedAt ?? '',
          currentPurchasePrice: Number(s.currentPurchasePrice ?? 0),
          isActive: Boolean(s.isActive),
          isDefault: Boolean(s.isDefault),
        }))
        .sort((x, y) => x.id.localeCompare(y.id));
      if (!valuesEqual(snapSkus, liveSkus)) {
        conflicts.push('procurementSkuOps');
      }
    } else {
      const a = [...(params.baseSnapshot.procurementSkuIds ?? [])].sort();
      const b = params.liveSkus.map((s) => s.id).sort();
      if (!valuesEqual(a, b)) {
        conflicts.push('procurementSkuOps');
      }
    }
  }

  if (payload.recommendedProductOps && params.liveRecommendedProducts) {
    if (params.baseSnapshot.recommendedProducts) {
      const snapProds = [...params.baseSnapshot.recommendedProducts]
        .map((p) => ({
          id: p.id,
          updatedAt: p.updatedAt ?? '',
          isActive: Boolean(p.isActive),
        }))
        .sort((x, y) => x.id.localeCompare(y.id));
      const liveProds = [...params.liveRecommendedProducts]
        .map((p) => ({
          id: p.id,
          updatedAt: p.updatedAt ?? '',
          isActive: Boolean(p.isActive),
        }))
        .sort((x, y) => x.id.localeCompare(y.id));
      if (!valuesEqual(snapProds, liveProds)) {
        conflicts.push('recommendedProductOps');
      }
    } else {
      const a = [...(params.baseSnapshot.recommendedProductIds ?? [])].sort();
      const b = params.liveRecommendedProducts.map((p) => p.id).sort();
      if (!valuesEqual(a, b)) {
        conflicts.push('recommendedProductOps');
      }
    }
  }

  return conflicts;
}

/**
 * 合并局部营养素 patch（2 层深合并：macros/vitamins/minerals/aminoAcids/fattyAcids 等对象键逐项合并）。
 */
export function mergeNutritionDataPatch(
  base: Record<string, any> | null | undefined,
  patch: Record<string, any>,
): Record<string, any> {
  const result: Record<string, any> =
    base && typeof base === 'object' ? JSON.parse(JSON.stringify(base)) : {};

  for (const [key, value] of Object.entries(patch ?? {})) {
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      result[key] !== null &&
      typeof result[key] === 'object' &&
      !Array.isArray(result[key])
    ) {
      result[key] = { ...result[key], ...value };
    } else {
      result[key] = value;
    }
  }

  return result;
}
