import { Dog } from '../../../src/domain/dog/dog.entity';
import { DogBreed } from '../../../src/domain/dog/dog-breed.entity';
import {
  ActivityLevel,
  DogGender,
  DogSizeCategory,
  GrowthCurveType,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from '../../../src/domain/dog/enums';
import { resolveDogProfileStage } from '../../../src/domain/dog/dog-stage.service';
import {
  calculateDailyEnergyV2,
  calculateDailyEnergyV2ForDog,
  SIZE_CLASS_ADULT_WEIGHT_REPRESENTATIVE,
} from '../../../src/domain/dog/energy-v2';

const AS_OF = new Date('2026-12-30T00:00:00.000Z');
const monthsAgo = (months: number) =>
  new Date(AS_OF.getTime() - months * 30.4375 * 86400000);

function makeBreed(
  name: string,
  size: DogSizeCategory,
  adultMonths: number,
  seniorYears: number,
  avgWeightKg: number,
) {
  return new DogBreed(
    `breed-${name}`,
    name,
    [],
    size,
    GrowthCurveType.STANDARD,
    adultMonths,
    seniorYears,
    avgWeightKg,
    false,
    [],
  );
}

function makeDog(params: {
  breedId: string;
  birthday: Date;
  weightKg: number;
  sizeClassOverride?: DogSizeCategory | null;
}) {
  return new Dog(
    'dog-1',
    'owner-1',
    '测试犬',
    params.breedId,
    null,
    params.birthday,
    DogGender.MALE,
    true,
    params.weightKg,
    5,
    ActivityLevel.NORMAL,
    LifeStageOverride.NONE,
    params.sizeClassOverride ?? null,
    2,
    TreatInputMode.ESTIMATE_LEVEL,
    TreatLevel.NONE,
    null,
  );
}

describe('底座修复：手动指定体型覆盖品种默认年龄与幼犬预期体重', () => {
  it('老客 Foxy 场景：日本尖嘴犬(小型 11岁老年) + 手动改中型，10.4 岁必须判定为老年犬', () => {
    const spitz = makeBreed('日本尖嘴犬', DogSizeCategory.SMALL, 10, 11, 8.0);
    const stage = resolveDogProfileStage(
      {
        birthday: monthsAgo(124.8), // 10.4 岁
        sizeClassOverride: DogSizeCategory.MEDIUM,
        activityLevel: ActivityLevel.NORMAL,
        lifeStageOverride: LifeStageOverride.NONE,
        now: AS_OF,
      },
      spitz,
    );

    expect(stage.sizeClass).toBe(DogSizeCategory.MEDIUM);
    expect(stage.effectiveLifeStage).toBe(LifeStageOverride.SENIOR);
  });

  it('小体中华田园犬场景：中华田园犬(中型 12月/10岁) + 手动改小型，11 月龄按小型成年、10.5 岁按小型成犬', () => {
    const pastoral = makeBreed(
      '中华田园犬',
      DogSizeCategory.MEDIUM,
      12,
      10,
      11.5,
    );

    const young = resolveDogProfileStage(
      {
        birthday: monthsAgo(11),
        sizeClassOverride: DogSizeCategory.SMALL,
        now: AS_OF,
      },
      pastoral,
    );
    expect(young.effectiveLifeStage).toBe(LifeStageOverride.ADULT);

    const older = resolveDogProfileStage(
      {
        birthday: monthsAgo(126), // 10.5 岁
        sizeClassOverride: DogSizeCategory.SMALL,
        now: AS_OF,
      },
      pastoral,
    );
    expect(older.effectiveLifeStage).toBe(LifeStageOverride.ADULT);
  });

  it('大体柴犬场景：柴犬(小型 10月/11岁) + 手动改中型，10.5 岁按中型判定为老年犬', () => {
    const shiba = makeBreed('柴犬', DogSizeCategory.SMALL, 10, 11, 9.5);
    const stage = resolveDogProfileStage(
      {
        birthday: monthsAgo(126),
        sizeClassOverride: DogSizeCategory.MEDIUM,
        now: AS_OF,
      },
      shiba,
    );

    expect(stage.effectiveLifeStage).toBe(LifeStageOverride.SENIOR);
  });

  it('未手动改体型或手动体型与品种默认相同时，继续沿用品种自身精细参数', () => {
    const customSmall = makeBreed('特殊小型', DogSizeCategory.SMALL, 11, 12, 6);

    const noOverride = resolveDogProfileStage(
      { birthday: monthsAgo(10.5), sizeClassOverride: null, now: AS_OF },
      customSmall,
    );
    expect(noOverride.effectiveLifeStage).toBe(LifeStageOverride.PUPPY);

    const sameOverride = resolveDogProfileStage(
      {
        birthday: monthsAgo(10.5),
        sizeClassOverride: DogSizeCategory.SMALL,
        now: AS_OF,
      },
      customSmall,
    );
    expect(sameOverride.effectiveLifeStage).toBe(LifeStageOverride.PUPPY);
  });

  it('幼犬能量计算：手动改体型与品种默认不同时，改按手动体型代表成年体重而非原品种参考体重', () => {
    const largeBreed = makeBreed('拉布拉多', DogSizeCategory.LARGE, 18, 8, 31.8);
    const puppy = makeDog({
      breedId: largeBreed.id,
      birthday: monthsAgo(6),
      weightKg: 4.5,
      sizeClassOverride: DogSizeCategory.SMALL,
    });

    const actual = calculateDailyEnergyV2ForDog(puppy, largeBreed, AS_OF);
    const expectedBySmallRep = calculateDailyEnergyV2({
      currentWeightKg: 4.5,
      bcsScore: 5,
      birthday: puppy.birthday,
      activityLevel: ActivityLevel.NORMAL,
      lifeStageOverride: LifeStageOverride.NONE,
      sizeCategory: DogSizeCategory.SMALL,
      breedAverageAdultWeightKg:
        SIZE_CLASS_ADULT_WEIGHT_REPRESENTATIVE[DogSizeCategory.SMALL],
      treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
      treatLevel: TreatLevel.NONE,
      asOf: AS_OF,
    });

    expect(actual.dailyEnergyKcal).toBeCloseTo(
      expectedBySmallRep.dailyEnergyKcal,
      1,
    );
  });
});
