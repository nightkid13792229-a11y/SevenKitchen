import { getNutritionProfileFieldValue } from './nutrition-field-catalog';
import { normalizeNutritionProfile } from './nutrition-profile.utils';
import type { NutritionProfile } from './types';

export interface SupplementConcentrationResolution {
  concentrationPerUnit: number;
  doseUnit: 'g' | 'ml' | 'serving';
  concentrationPerG?: number;
  servingWeightG?: number;
  /** 自定义功能营养素项携带的原始单位（标准字段由目录提供单位） */
  sourceUnit?: string;
  /** 是否从 PER_SERVING 按每份克重折算为 g（供调用方强制以 g 展示，避免沿用“勺/粒”） */
  convertedFromServing?: boolean;
}

const SUPPORTED_RAW_BASIS_TYPES = new Set([
  'PER_1_G',
  'PER_100_G',
  'PER_SERVING',
  'PER_1_ML',
  'PER_100_ML',
]);

function normalizeCustomNutrientName(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function resolveSupplementConcentration(
  nutritionProfile: NutritionProfile | null | undefined,
  fieldPath: string,
  options?: { baseUnit?: string | null },
): SupplementConcentrationResolution | undefined {
  const explicitRawBasisType = (nutritionProfile as any)?.meta?.rawBasisType;
  if (
    typeof explicitRawBasisType === 'string' &&
    !SUPPORTED_RAW_BASIS_TYPES.has(explicitRawBasisType)
  ) {
    return undefined;
  }

  const profile = normalizeNutritionProfile(nutritionProfile);
  let value: number | undefined;
  let effectiveRawBasisType = profile?.meta.rawBasisType as string | undefined;
  let sourceUnit: string | undefined;

  if (fieldPath.startsWith('custom:')) {
    const wanted = normalizeCustomNutrientName(
      fieldPath.slice('custom:'.length),
    );
    const customItem = wanted
      ? (profile?.customItems ?? []).find(
          (candidate) =>
            normalizeCustomNutrientName(candidate?.name) === wanted ||
            candidate?.canonicalFieldPath === fieldPath,
        )
      : undefined;
    if (customItem) {
      const numeric = Number(customItem.value);
      if (Number.isFinite(numeric) && numeric > 0) {
        value = numeric;
      }
      if (typeof customItem.rawBasisType === 'string' && customItem.rawBasisType) {
        const rawItemBasis = String(customItem.rawBasisType).trim().toUpperCase();
        const itemBasis =
          rawItemBasis === 'PER_1_PCS' ? 'PER_SERVING' : rawItemBasis;
        if (!SUPPORTED_RAW_BASIS_TYPES.has(itemBasis)) {
          return undefined;
        }
        effectiveRawBasisType = itemBasis;
      }
      const trimmedUnit = String(customItem.unit ?? '').trim();
      if (trimmedUnit) {
        sourceUnit = trimmedUnit;
      }
    }
  } else {
    value = getNutritionProfileFieldValue(profile, fieldPath);
  }

  if (!(value && value > 0)) {
    return undefined;
  }

  switch (effectiveRawBasisType) {
    case 'PER_1_G':
      return {
        concentrationPerUnit: value,
        doseUnit: 'g',
        concentrationPerG: value,
        sourceUnit,
      };
    case 'PER_100_G':
      return {
        concentrationPerUnit: value / 100,
        doseUnit: 'g',
        concentrationPerG: value / 100,
        sourceUnit,
      };
    case 'PER_SERVING': {
      const servingWeightG =
        profile?.meta.servingWeightG && profile.meta.servingWeightG > 0
          ? profile.meta.servingWeightG
          : undefined;
      const baseUnit = String(options?.baseUnit ?? '').trim().toUpperCase();
      // 若标签按「每份」录入但原料按「克」计价与管库存，必须除以每份克重得到每克浓度；缺每份克重时拒绝猜数
      if (baseUnit === 'G') {
        if (!servingWeightG) {
          return undefined;
        }
        const perGram = value / servingWeightG;
        return {
          concentrationPerUnit: perGram,
          doseUnit: 'g',
          servingWeightG,
          concentrationPerG: perGram,
          sourceUnit,
          convertedFromServing: true,
        };
      }
      return {
        concentrationPerUnit: value,
        doseUnit: 'serving',
        servingWeightG,
        concentrationPerG: servingWeightG ? value / servingWeightG : undefined,
        sourceUnit,
      };
    }
    case 'PER_1_ML':
      return { concentrationPerUnit: value, doseUnit: 'ml', sourceUnit };
    case 'PER_100_ML':
      return { concentrationPerUnit: value / 100, doseUnit: 'ml', sourceUnit };
    default:
      return undefined;
  }
}
