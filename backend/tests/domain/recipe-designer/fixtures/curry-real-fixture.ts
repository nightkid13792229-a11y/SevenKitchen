import * as fs from 'fs';
import * as path from 'path';
import { PrismaFediafTargetProvider } from '../../../../src/application/recipe-designer/fediaf-target-provider';
import { RecipeDesignerService } from '../../../../src/application/recipe-designer/recipe-designer.service';
import { buildPlanTargetOverrides } from '../../../../src/application/recipe-designer/clinical-plan/plan-target-overrides';
import { normalizeNutritionProfile } from '../../../../src/domain/ingredient/nutrition-profile.utils';
import { isEdibleSaltName } from '../../../../src/domain/recipe-designer/food-category-map';
import type { NutritionProfile } from '../../../../src/domain/ingredient/types';
import type { FediafAssessmentTarget } from '../../../../src/domain/recipe-designer/types';

export interface CurryFixtureRawData {
  planConstraints: Array<{
    key: string;
    label: string;
    min: number | null;
    max: number | null;
    unit: string;
    basis?: string;
    source?: string;
    hard?: boolean;
    citationId?: string;
  }>;
  seq41Items: Array<{
    itemId: string;
    name: string;
    type: 'FOOD' | 'SUPPLEMENT';
    weightG: number;
    amountUnit: string;
    nutritionFoodId: string;
  }>;
  seq67Items: Array<{
    itemId: string;
    name: string;
    type: 'FOOD' | 'SUPPLEMENT';
    weightG: number;
    amountUnit?: string;
    nutritionFoodId: string;
  }>;
  curryFoods: Record<
    string,
    {
      id: string;
      name: string;
      displayNameZh: string | null;
      category: string | null;
      preparationState: string | null;
      nutritionData: unknown;
    }
  >;
  catalogSupplements: Array<{
    ingredientId: string;
    ingredientName: string;
    baseUnit: string | null;
    unitDisplayLabel: string | null;
    nutritionFoodId: string;
    nutritionFoodName: string;
    preparationState: string | null;
    nutritionData: unknown;
  }>;
  fediafEntries: unknown[];
}

export const CURRY_REAL_DATA: CurryFixtureRawData = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'curry-real-data.json'), 'utf8'),
);

export function toFixtureNutritionProfile(
  nutritionData: unknown,
  unitLabel?: string | null,
): NutritionProfile | null {
  if (!nutritionData || typeof nutritionData !== 'object') return null;
  const profile = normalizeNutritionProfile(nutritionData as NutritionProfile);
  const meta = (profile as any).meta ?? {};
  if (
    meta.rawBasisType === 'PER_SERVING' &&
    !meta.amountUnitLabel &&
    !meta.servingUnitLabel &&
    unitLabel
  ) {
    return {
      ...profile,
      meta: {
        ...meta,
        amountUnitLabel: unitLabel,
        servingUnitLabel: unitLabel,
        usageUnit: unitLabel,
      },
    } as NutritionProfile;
  }
  return profile;
}

export async function loadCurryTargetsWithPlanOverrides(): Promise<{
  baseTargets: FediafAssessmentTarget[];
  effectiveTargets: FediafAssessmentTarget[];
}> {
  const provider = new PrismaFediafTargetProvider({
    nutritionStandardEntry: {
      findMany: async () => CURRY_REAL_DATA.fediafEntries as any,
    },
  } as any);
  const baseTargets = await provider.getTargets('ADULT_MER_110');
  const overrides = buildPlanTargetOverrides(
    {
      summary: '咖喱低脂易消化维持餐',
      constraints: CURRY_REAL_DATA.planConstraints as any,
      nonNutrient: [],
    },
    baseTargets,
  );
  const effectiveTargets = (
    RecipeDesignerService.prototype as any
  ).applyAssessmentTargetOverrides(baseTargets, overrides.overrides);
  return { baseTargets, effectiveTargets };
}

export function buildCurryCatalogSupplements() {
  return CURRY_REAL_DATA.catalogSupplements.map((s) => {
    const unitLabel = s.unitDisplayLabel ?? (s.baseUnit === 'G' ? 'g' : '份');
    const profile = toFixtureNutritionProfile(s.nutritionData, unitLabel);
    const metaUnit =
      ((profile as any)?.meta?.amountUnitLabel as string | undefined) ??
      unitLabel;
    return {
      ingredientId: s.ingredientId,
      ingredientName: s.ingredientName,
      nutritionFoodId: s.nutritionFoodId,
      nutritionFoodName: s.nutritionFoodName,
      amountUnit: metaUnit,
      nutritionProfile: profile,
      defaultSupplementTargets: [],
    };
  });
}

export function buildCurryDraftItems(source: 'seq41' | 'seq67', scale = 1) {
  const rawItems =
    source === 'seq41' ? CURRY_REAL_DATA.seq41Items : CURRY_REAL_DATA.seq67Items;
  const suppByNfId = new Map(
    CURRY_REAL_DATA.catalogSupplements.map((s) => [s.nutritionFoodId, s]),
  );
  return rawItems.map((it) => {
    if (it.type === 'FOOD') {
      const food = CURRY_REAL_DATA.curryFoods[it.nutritionFoodId];
      return {
        itemId: it.itemId,
        ingredientId: null,
        nutritionFoodId: it.nutritionFoodId,
        name: it.name,
        ingredientType: 'FOOD' as const,
        weightG: Number((it.weightG * scale).toFixed(4)),
        amountUnit: 'g',
        nutritionProfile: toFixtureNutritionProfile(food?.nutritionData, 'g'),
        isEdibleSalt: isEdibleSaltName(it.name),
      };
    }
    const supp = suppByNfId.get(it.nutritionFoodId);
    const unitLabel =
      supp?.unitDisplayLabel ?? (supp?.baseUnit === 'G' ? 'g' : it.amountUnit ?? '份');
    const profile = toFixtureNutritionProfile(supp?.nutritionData, unitLabel);
    const metaUnit =
      ((profile as any)?.meta?.amountUnitLabel as string | undefined) ?? unitLabel;
    return {
      itemId: it.itemId,
      ingredientId: supp?.ingredientId ?? null,
      nutritionFoodId: it.nutritionFoodId,
      name: it.name,
      ingredientType: 'SUPPLEMENT' as const,
      weightG: Number((it.weightG * scale).toFixed(4)),
      amountUnit: metaUnit,
      nutritionProfile: profile,
      isEdibleSalt: false,
    };
  });
}
