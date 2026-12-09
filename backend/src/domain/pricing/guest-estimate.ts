/**
 * 未建档新客按体型估价的基准模型与热量计算（领域纯函数）。
 *
 * 基准口径（3 档典型家养成年犬）：
 *   - 小型犬 ~5kg / 中型犬 ~12kg / 大型犬 ~25kg
 *   - 3 岁健康成年犬、已绝育、标准体况 BCS 5/9、正常活动量、不扣零食、每日 2 餐
 */

import {
  ActivityLevel,
  DogGender,
  DogSizeCategory,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from '../dog/enums';
import { Dog } from '../dog/dog.entity';
import { MIXED_BREED_VIRTUAL_ID } from '../dog/constants';
import { calculateDailyIntakeG, calculateDogEnergy } from '../dog/dog-calc.service';

export interface GuestSizeBenchmarkSpec {
  sizeCategory: 'SMALL' | 'MEDIUM' | 'LARGE';
  domainCategory: DogSizeCategory;
  label: string;
  approxWeightText: string;
  weightKg: number;
}

export const GUEST_BENCHMARKS: ReadonlyArray<GuestSizeBenchmarkSpec> = [
  {
    sizeCategory: 'SMALL',
    domainCategory: DogSizeCategory.SMALL,
    label: '小型犬',
    approxWeightText: '~5kg',
    weightKg: 5,
  },
  {
    sizeCategory: 'MEDIUM',
    domainCategory: DogSizeCategory.MEDIUM,
    label: '中型犬',
    approxWeightText: '~12kg',
    weightKg: 12,
  },
  {
    sizeCategory: 'LARGE',
    domainCategory: DogSizeCategory.LARGE,
    label: '大型犬',
    approxWeightText: '~25kg',
    weightKg: 25,
  },
];

export function computeGuestBenchmarkEnergy(
  benchmark: GuestSizeBenchmarkSpec,
  energyDensityKcalPerKg: number,
  benchmarkBirthday: Date,
): { dailyIntakeG: number; mealsPerDay: number } {
  const guestDog = new Dog(
    `guest-${benchmark.sizeCategory.toLowerCase()}`,
    'guest',
    benchmark.label,
    MIXED_BREED_VIRTUAL_ID,
    null,
    benchmarkBirthday,
    DogGender.MALE,
    true,
    benchmark.weightKg,
    5,
    ActivityLevel.NORMAL,
    LifeStageOverride.NONE,
    benchmark.domainCategory,
    2,
    TreatInputMode.ESTIMATE_LEVEL,
    TreatLevel.NONE,
    null,
    null,
    null,
    null,
    0,
  );

  const dogCalc = calculateDogEnergy(guestDog, energyDensityKcalPerKg, null);
  const dailyIntakeG =
    dogCalc.dailyIntakeG ??
    calculateDailyIntakeG(dogCalc.finalFoodKcal, energyDensityKcalPerKg);
  return {
    dailyIntakeG,
    mealsPerDay: 2,
  };
}
