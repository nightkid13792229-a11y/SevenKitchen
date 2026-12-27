/**
 * 本模块是**纯读路径**。
 *
 * ⚠️ 这里必须用带缓存的 `normalizeNutritionProfileCached`（下方三个调用点），
 * **不要**改回 `normalizeNutritionProfile`：
 *   · 三个读函数各自归一化一次，字段目录 `getNutritionProfileFieldValue` 里还会再归一化一次；
 *   · 一次配方评估会重复几千遍；
 *   · 实测 15 个食材从 **202ms 降到 9.6ms（约 21 倍）**；
 *   · admin-web 编辑器在浏览器里跑的是**同一套逻辑**，每敲一下重量都会卡主线程。
 *
 * 有守卫测试盯着这一点：`tests/domain/recipe-designer/nutrition-profile-reader.performance.spec.ts`
 */

import { getNutritionProfileFieldValue } from '../ingredient/nutrition-field-catalog';
import {
  isLegacyNutritionProfile,
  normalizeNutritionProfileCached,
} from '../ingredient/nutrition-profile.utils';
import type { NutritionProfile } from '../ingredient/types';

type SupportedRawBasisType =
  | 'PER_100_G'
  | 'PER_1_G'
  | 'PER_100_ML'
  | 'PER_1_ML'
  | 'PER_SERVING';


export interface NutritionProfileValueRead {
  valuePer100g: number | null;
  missing: boolean;
}

export interface NutritionProfileAmountRead {
  amount: number | null;
  missing: boolean;
  missingAsZero?: boolean;
}

interface NutritionProfileReadOptions {
  missingValueAsZero?: boolean;
}

export function getProfileEffectiveWeightG(
  profile: NutritionProfile | null | undefined,
  amount: number,
): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }

  const normalized = normalizeNutritionProfileCached(profile);
  const rawBasisType = getStrictRawBasisType(profile);
  if (!normalized || !rawBasisType) {
    return amount;
  }

  switch (rawBasisType) {
    case 'PER_100_G':
    case 'PER_1_G':
      return amount;
    case 'PER_100_ML':
    case 'PER_1_ML':
      if (usesDirectAmountUnit(normalized, 'ml')) {
        return isPositiveFiniteNumber(normalized.meta.densityGPerMl)
          ? amount * normalized.meta.densityGPerMl
          : 0;
      }
      return amount;
    case 'PER_SERVING':
      if (usesDirectServingUnit(normalized)) {
        return isPositiveFiniteNumber(normalized.meta.servingWeightG)
          ? amount * normalized.meta.servingWeightG
          : 0;
      }
      return amount;
  }
}

function usesDirectAmountUnit(
  profile: NutritionProfile,
  unit: string,
): boolean {
  const meta = (profile as any).meta ?? {};
  return meta.amountUnitLabel === unit || meta.usageUnit === unit;
}

function isExplicitGramOrMlUnit(unit: unknown): boolean {
  const normalized = String(unit ?? '').trim().toLowerCase();
  return normalized === 'g' || normalized === 'ml';
}

function usesDirectServingUnit(profile: NutritionProfile): boolean {
  const meta = (profile as any).meta ?? {};
  // 若明确标注输入单位为 g 或 ml（如 amountUnitLabel / usageUnit = 'g'），
  // 说明配方中填入的是克数/毫升数，必须按 servingWeightG 折算，严禁当份数直乘。
  const explicitAmountUnit = meta.amountUnitLabel || meta.usageUnit;
  if (explicitAmountUnit) {
    return !isExplicitGramOrMlUnit(explicitAmountUnit);
  }
  const servingUnit = meta.servingUnitLabel;
  if (!servingUnit) {
    return false;
  }
  return !isExplicitGramOrMlUnit(servingUnit);
}

function readProfileValuePerGramAmount(
  profile: NutritionProfile,
  fieldPath: string,
  amount: number,
): NutritionProfileAmountRead {
  const read = readProfileValuePer100g(profile, fieldPath);
  if (read.missing || read.valuePer100g === null) {
    return { amount: null, missing: true };
  }
  return { amount: (read.valuePer100g * amount) / 100, missing: false };
}

function readProfileVolumeAmount(
  value: number,
  amount: number,
  basisType: 'PER_1_ML' | 'PER_100_ML',
): NutritionProfileAmountRead {
  return {
    amount: basisType === 'PER_1_ML' ? value * amount : (value * amount) / 100,
    missing: false,
  };
}

function readProfileServingAmount(
  value: number,
  amount: number,
): NutritionProfileAmountRead {
  return { amount: value * amount, missing: false };
}

export function readProfileFieldAmount(
  profile: NutritionProfile | null | undefined,
  fieldPath: string,
  amount: number,
  options: NutritionProfileReadOptions = {},
): NutritionProfileAmountRead {
  if (!Number.isFinite(amount) || amount < 0) {
    return { amount: null, missing: true };
  }
  if (amount === 0) {
    return { amount: 0, missing: false };
  }

  const value = getNutritionProfileFieldValue(profile, fieldPath);
  const normalized = normalizeNutritionProfileCached(profile);
  const rawBasisType = getStrictRawBasisType(profile);

  if (!normalized || !rawBasisType) {
    return { amount: null, missing: true };
  }

  if (value === null || value === undefined) {
    return options.missingValueAsZero
      ? { amount: 0, missing: false, missingAsZero: true }
      : { amount: null, missing: true };
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { amount: null, missing: true };
  }

  switch (rawBasisType) {
    case 'PER_100_G':
    case 'PER_1_G':
      return readProfileValuePerGramAmount(normalized, fieldPath, amount);
    case 'PER_100_ML':
    case 'PER_1_ML':
      return usesDirectAmountUnit(normalized, 'ml')
        ? readProfileVolumeAmount(value, amount, rawBasisType)
        : readProfileValuePerGramAmount(normalized, fieldPath, amount);
    case 'PER_SERVING':
      return usesDirectServingUnit(normalized)
        ? readProfileServingAmount(value, amount)
        : readProfileValuePerGramAmount(normalized, fieldPath, amount);
  }
}

export function readProfileValuePer100g(
  profile: NutritionProfile | null | undefined,
  fieldPath: string,
): NutritionProfileValueRead {
  const value = getNutritionProfileFieldValue(profile, fieldPath);
  const normalized = normalizeNutritionProfileCached(profile);
  const rawBasisType = getStrictRawBasisType(profile);

  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    !normalized ||
    !rawBasisType
  ) {
    return { valuePer100g: null, missing: true };
  }

  const densityGPerMl = normalized.meta.densityGPerMl;
  const servingWeightG = normalized.meta.servingWeightG;

  switch (rawBasisType) {
    case 'PER_100_G':
      return { valuePer100g: value, missing: false };
    case 'PER_1_G':
      return { valuePer100g: value * 100, missing: false };
    case 'PER_100_ML':
      return isPositiveFiniteNumber(densityGPerMl)
        ? { valuePer100g: value / densityGPerMl, missing: false }
        : { valuePer100g: null, missing: true };
    case 'PER_1_ML':
      return isPositiveFiniteNumber(densityGPerMl)
        ? { valuePer100g: (value * 100) / densityGPerMl, missing: false }
        : { valuePer100g: null, missing: true };
    case 'PER_SERVING':
      return isPositiveFiniteNumber(servingWeightG)
        ? { valuePer100g: (value * 100) / servingWeightG, missing: false }
        : { valuePer100g: null, missing: true };
  }
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function getStrictRawBasisType(
  profile: NutritionProfile | null | undefined,
): SupportedRawBasisType | null {
  if (!profile) return null;

  if (isLegacyNutritionProfile(profile)) {
    return null;
  }

  const rawBasisType = (profile as any).meta?.rawBasisType;
  return isSupportedRawBasisType(rawBasisType) ? rawBasisType : null;
}

function isSupportedRawBasisType(value: unknown): value is SupportedRawBasisType {
  return (
    value === 'PER_100_G' ||
    value === 'PER_1_G' ||
    value === 'PER_100_ML' ||
    value === 'PER_1_ML' ||
    value === 'PER_SERVING'
  );
}
