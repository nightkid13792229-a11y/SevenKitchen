import { BadRequestException } from '@nestjs/common';
import { DogService } from '../../../src/application/dog/dog.service';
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
import { MIXED_BREED_VIRTUAL_ID } from '../../../src/domain/dog/constants';

function makeBreed(params: {
  id: string;
  name: string;
  aliases?: string[];
  sizeCategory?: DogSizeCategory;
  adultAgeMonths?: number;
  seniorAgeYears?: number;
  averageAdultWeightKg?: number;
  bcsScoreMap?: number[];
}) {
  return new DogBreed(
    params.id,
    params.name,
    params.aliases ?? [],
    params.sizeCategory ?? DogSizeCategory.MEDIUM,
    GrowthCurveType.STANDARD,
    params.adultAgeMonths ?? 12,
    params.seniorAgeYears ?? 10,
    params.averageAdultWeightKg ?? 12,
    false,
    params.bcsScoreMap ?? [],
  );
}

function makeRawDog(overrides: Record<string, any> = {}) {
  return {
    id: 'dog-1',
    ownerId: 'owner-1',
    name: 'Foxy',
    breedId: MIXED_BREED_VIRTUAL_ID,
    customBreedName: '银狐',
    birthday: new Date('2016-10-04T00:00:00.000Z'),
    gender: DogGender.MALE,
    isNeutered: true,
    currentWeightKg: 11,
    bcsScore: 5,
    activityLevel: ActivityLevel.NORMAL,
    lifeStageOverride: LifeStageOverride.NONE,
    sizeClassOverride: DogSizeCategory.MEDIUM,
    mealsPerDay: 2,
    treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
    treatLevel: TreatLevel.NONE,
    manualTreatKcal: null,
    medicalHistory: null,
    allergyFoods: null,
    pickyFoods: null,
    cachedTargetFoodKcal: 600,
    ...overrides,
  };
}

describe('DogService breed governance & search-miss methods', () => {
  let dogRepository: any;
  let dogBreedRepository: any;
  let recipeRepository: any;
  let prisma: any;
  let weightGoalPlanService: any;
  let searchGovernanceService: any;
  let service: DogService;

  beforeEach(() => {
    dogRepository = { findById: jest.fn(), save: jest.fn() };
    dogBreedRepository = { findById: jest.fn(), findAll: jest.fn() };
    recipeRepository = { findById: jest.fn() };
    prisma = {
      $queryRaw: jest.fn(),
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
      dog: {
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      dogBreed: {
        update: jest.fn(),
        delete: jest.fn(),
      },
    };
    weightGoalPlanService = { applyActivePlanOverride: jest.fn() };
    searchGovernanceService = { recordSearchEvent: jest.fn() };

    service = new DogService(
      dogRepository,
      dogBreedRepository,
      recipeRepository,
      prisma,
      weightGoalPlanService,
      searchGovernanceService,
    );
  });

  describe('recordBreedSearchMiss', () => {
    it('records trimmed non-empty keywords with BREED domain and resultCount 0', async () => {
      await service.recordBreedSearchMiss('  太仓小猎犬  ');
      expect(searchGovernanceService.recordSearchEvent).toHaveBeenCalledWith({
        domain: 'BREED',
        source: 'MINIAPP_BREED_SEARCH',
        rawQuery: '太仓小猎犬',
        resultCount: 0,
      });
    });

    it('ignores blank or overly long keywords (>100 chars)', async () => {
      await service.recordBreedSearchMiss('   ');
      await service.recordBreedSearchMiss('a'.repeat(101));
      expect(searchGovernanceService.recordSearchEvent).not.toHaveBeenCalled();
    });

    it('swallows logging errors gracefully without throwing', async () => {
      searchGovernanceService.recordSearchEvent.mockRejectedValue(
        new Error('db unavailable'),
      );
      await expect(
        service.recordBreedSearchMiss('未知犬'),
      ).resolves.toBeUndefined();
    });
  });

  describe('mergeCustomBreedToStandard', () => {
    it('returns dryRun preview with zero ordered anomaly for Foxy (保留原中型) and performs no DB writes', async () => {
      const spitz = makeBreed({
        id: 'breed-spitz',
        name: '日本尖嘴犬',
        aliases: ['银狐犬'],
        sizeCategory: DogSizeCategory.SMALL,
        adultAgeMonths: 10,
        seniorAgeYears: 11,
        averageAdultWeightKg: 8.0,
      });
      dogBreedRepository.findById.mockResolvedValue(spitz);
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'dog-foxy',
          name: 'Foxy',
          current_weight_kg: 11,
          size_class_override: 'MEDIUM',
          order_count: BigInt(27),
        },
      ]);
      prisma.dog.findMany.mockResolvedValue([makeRawDog({ id: 'dog-foxy' })]);

      const result = await service.mergeCustomBreedToStandard({
        customBreedName: '银狐',
        targetBreedId: 'breed-spitz',
        addAsAlias: true,
        dryRun: true,
      });

      expect(result.dryRun).toBe(true);
      expect(result.affectedDogCount).toBe(1);
      expect(result.orderedDogCount).toBe(1);
      expect(result.stageFlipCount).toBe(0);
      expect(result.orderedAnomalyCount).toBe(0);
      expect(result.aliasAdded).toBe(true);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('migrates dogs, preserves sizeClassOverride, refreshes cachedTargetFoodKcal, and appends alias when dryRun=false', async () => {
      const spitz = makeBreed({
        id: 'breed-spitz',
        name: '日本尖嘴犬',
        aliases: ['银狐犬'],
        sizeCategory: DogSizeCategory.SMALL,
        adultAgeMonths: 10,
        seniorAgeYears: 11,
        averageAdultWeightKg: 8.0,
      });
      dogBreedRepository.findById.mockResolvedValue(spitz);
      prisma.$queryRaw.mockResolvedValue([
        {
          id: 'dog-foxy',
          name: 'Foxy',
          current_weight_kg: 11,
          size_class_override: 'MEDIUM',
          order_count: BigInt(27),
        },
      ]);
      prisma.dog.findMany.mockResolvedValue([makeRawDog({ id: 'dog-foxy' })]);

      const result = await service.mergeCustomBreedToStandard({
        customBreedName: '银狐',
        targetBreedId: 'breed-spitz',
        addAsAlias: true,
        dryRun: false,
      });

      expect(result.dryRun).toBe(false);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.dog.update).toHaveBeenCalledWith({
        where: { id: 'dog-foxy' },
        data: expect.objectContaining({
          breedId: 'breed-spitz',
          customBreedName: null,
          sizeClassOverride: DogSizeCategory.MEDIUM,
          cachedTargetFoodKcal: expect.any(Number),
        }),
      });
      expect(prisma.dogBreed.update).toHaveBeenCalledWith({
        where: { id: 'breed-spitz' },
        data: { aliases: ['银狐犬', '银狐'] },
      });
    });

    it('rejects empty customBreedName or virtual mixed target ID', async () => {
      await expect(
        service.mergeCustomBreedToStandard({
          customBreedName: '  ',
          targetBreedId: 'breed-1',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.mergeCustomBreedToStandard({
          customBreedName: '银狐',
          targetBreedId: MIXED_BREED_VIRTUAL_ID,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('mergeDuplicateBreed', () => {
    it('rejects merging a breed into itself', async () => {
      await expect(
        service.mergeDuplicateBreed({
          sourceBreedId: 'breed-1',
          targetBreedId: 'breed-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('preserves source sizeCategory on dogs without override, inherits bcsScoreMap, merges aliases, and deletes source', async () => {
      const source = makeBreed({
        id: 'breed-dup',
        name: '伯灵顿梗',
        aliases: ['旧别名'],
        sizeCategory: DogSizeCategory.MEDIUM,
        adultAgeMonths: 12,
        seniorAgeYears: 10,
        bcsScoreMap: [4, 5, 6, 7, 9],
      });
      const target = makeBreed({
        id: 'breed-main',
        name: '贝灵顿梗',
        aliases: ['贝灵顿'],
        sizeCategory: DogSizeCategory.SMALL,
        adultAgeMonths: 10,
        seniorAgeYears: 11,
        bcsScoreMap: [],
      });
      dogBreedRepository.findById
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce(target);
      prisma.$queryRaw.mockResolvedValue([
        { id: 'dog-2', order_count: BigInt(1) },
      ]);
      prisma.dog.findMany.mockResolvedValue([
        makeRawDog({
          id: 'dog-2',
          breedId: 'breed-dup',
          customBreedName: null,
          sizeClassOverride: null,
        }),
      ]);

      const result = await service.mergeDuplicateBreed({
        sourceBreedId: 'breed-dup',
        targetBreedId: 'breed-main',
        dryRun: false,
      });

      expect(result.affectedDogCount).toBe(1);
      expect(result.orderedDogCount).toBe(1);
      expect(result.stageFlipCount).toBe(0);
      expect(result.orderedAnomalyCount).toBe(0);
      expect(result.mergedAliases).toEqual(['贝灵顿', '伯灵顿梗', '旧别名']);
      expect(prisma.dog.update).toHaveBeenCalledWith({
        where: { id: 'dog-2' },
        data: expect.objectContaining({
          breedId: 'breed-main',
          customBreedName: null,
          sizeClassOverride: DogSizeCategory.MEDIUM,
          cachedTargetFoodKcal: expect.any(Number),
        }),
      });
      expect(prisma.dogBreed.update).toHaveBeenCalledWith({
        where: { id: 'breed-main' },
        data: {
          aliases: ['贝灵顿', '伯灵顿梗', '旧别名'],
          bcsScoreMap: [4, 5, 6, 7, 9],
        },
      });
      expect(prisma.dogBreed.delete).toHaveBeenCalledWith({
        where: { id: 'breed-dup' },
      });
    });
  });

  describe('getBreedSearchMissStats', () => {
    it('maps raw query rows and clamps days/limit bounds safely', async () => {
      const ts = new Date('2026-12-30T00:00:00.000Z');
      prisma.$queryRaw.mockResolvedValue([
        { keyword: '恶霸犬', search_count: BigInt(12), last_searched_at: ts },
      ]);

      const rows = await service.getBreedSearchMissStats(999, 500);
      expect(rows).toEqual([
        { keyword: '恶霸犬', searchCount: 12, lastSearchedAt: ts },
      ]);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });
  });
});
