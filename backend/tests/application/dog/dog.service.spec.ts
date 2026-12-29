/**
 * DogService Unit Tests
 * Tests for calcPreview method with boundary cases
 */

import { Test, TestingModule } from '@nestjs/testing';
import {
  DogService,
  DOG_BREED_REPOSITORY,
  DOG_REPOSITORY,
  PRISMA_SERVICE,
  RECIPE_REPOSITORY,
} from 'src/application/dog/dog.service';
import type { DogRepository } from 'src/domain/dog/dog.repository';
import type { DogBreedRepository } from 'src/domain/dog/dog-breed.repository';
import type { RecipeRepository } from 'src/domain/recipe/recipe.repository';
import { Dog } from 'src/domain/dog/dog.entity';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
  DogSizeCategory,
  GrowthCurveType,
} from 'src/domain';
import { DogBreed } from 'src/domain/dog/dog-breed.entity';
import { SearchGovernanceService } from 'src/application/search-governance/search-governance.service';
import { WeightGoalPlanService } from 'src/application/weight-goal-plan/weight-goal-plan.service';

describe('DogService', () => {
  let service: DogService;
  let dogRepository: jest.Mocked<DogRepository>;
  let dogBreedRepository: jest.Mocked<DogBreedRepository>;
  let searchGovernance: jest.Mocked<
    Pick<SearchGovernanceService, 'expandQuery' | 'recordSearchEvent'>
  >;

  const createDogForUpdate = (overrides?: {
    breedId?: string;
    birthday?: Date;
    currentWeightKg?: number;
    bcsScore?: number;
    activityLevel?: ActivityLevel;
    treatInputMode?: TreatInputMode;
    treatLevel?: TreatLevel;
    manualTreatKcal?: number | null;
    sizeClassOverride?: null;
  }): Dog => new Dog(
    'dog-id-1',
    'owner-id-1',
    'Seven',
    overrides?.breedId ?? 'breed-mini-schnauzer',
    null,
    overrides?.birthday ?? new Date('2023-04-06T00:00:00.000Z'),
    DogGender.MALE,
    true,
    overrides?.currentWeightKg ?? 6.7,
    overrides?.bcsScore ?? 5,
    overrides?.activityLevel ?? ActivityLevel.NORMAL,
    LifeStageOverride.NONE,
    overrides?.sizeClassOverride ?? null,
    2,
    overrides?.treatInputMode ?? TreatInputMode.ESTIMATE_LEVEL,
    overrides?.treatLevel ?? TreatLevel.LOW,
    overrides?.manualTreatKcal ?? null,
    null,
    null,
    452,
  );

  const mockDogRepository: jest.Mocked<DogRepository> = {
    findById: jest.fn(),
    findByOwnerId: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };

  const mockRecipeRepository: jest.Mocked<RecipeRepository> = {
    findById: jest.fn(),
    findByIdAndVersion: jest.fn(),
    findPublicRecipes: jest.fn(),
  };

  const mockDogBreedRepository: jest.Mocked<DogBreedRepository> = {
    findById: jest.fn(),
    findAll: jest.fn(),
    findHotBreeds: jest.fn(),
    findBySizeCategory: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    existsByName: jest.fn(),
    countUsage: jest.fn(),
    findUsage: jest.fn(),
  };

  const mockPrismaService = {
    order: {
      count: jest.fn(),
    },
    // 阶段 D2：估算克数要读已上架食谱的密度中位数
    recipe: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };

  /**
   * 计划服务（阶段 D1/D2）。
   * 默认返回「没有生效中的计划」，个别用例会临时改成有计划。
   */
  const mockWeightGoalPlanService = {
    applyActivePlanOverride: jest.fn(
      async (
        _dogId: string,
        gross: number,
        treat: number,
      ): Promise<{
        finalFoodKcal: number;
        grossKcal: number;
        source: 'PLAN' | 'ALGORITHM';
        planKcal: number | null;
      }> => ({
        finalFoodKcal: gross - treat,
        grossKcal: gross,
        source: 'ALGORITHM',
        planKcal: null,
      }),
    ),
  };

  const createBreed = (
    id: string,
    name: string,
    aliases: string[] = [],
    isCommon = false,
  ) =>
    new DogBreed(
      id,
      name,
      aliases,
      DogSizeCategory.LARGE,
      GrowthCurveType.STANDARD,
      18,
      8,
      30,
      isCommon,
    );

  beforeEach(async () => {
    searchGovernance = {
      expandQuery: jest.fn(async (_domain, rawQuery) => (rawQuery ? [rawQuery] : [])),
      recordSearchEvent: jest.fn().mockResolvedValue({ id: 'query-log-1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DogService,
        {
          // 阶段 D1/D2：DogService 注入计划服务以让 calcPreview 反映计划。
          // 默认「没有生效中的计划」，保持既有用例的数值口径不变。
          provide: WeightGoalPlanService,
          useValue: mockWeightGoalPlanService,
        },
        {
          provide: DOG_REPOSITORY,
          useValue: mockDogRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: mockRecipeRepository,
        },
        {
          provide: DOG_BREED_REPOSITORY,
          useValue: mockDogBreedRepository,
        },
        {
          provide: PRISMA_SERVICE,
          useValue: mockPrismaService,
        },
        {
          provide: SearchGovernanceService,
          useValue: searchGovernance,
        },
      ],
    }).compile();

    service = module.get<DogService>(DogService);
    dogRepository = module.get(DOG_REPOSITORY);
    dogBreedRepository = module.get(DOG_BREED_REPOSITORY);

    // Reset mocks
    jest.clearAllMocks();
  });

  describe('searchBreeds', () => {
    it('expands breed keywords through search governance', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['拉布拉多犬', 'labrador']);
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('labrador', 'Labrador Retriever'),
        createBreed('golden', '金毛寻回犬'),
      ]);

      const result = await service.searchBreeds('拉布拉多犬');

      expect(searchGovernance.expandQuery).toHaveBeenCalledWith(
        'BREED',
        '拉布拉多犬',
      );
      expect(result.map((breed) => breed.id)).toEqual(['labrador']);
    });

    it('records breed searches with the final result count', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['拉布拉多犬', 'labrador']);
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('labrador', 'Labrador Retriever'),
        createBreed('golden', '金毛寻回犬'),
      ]);

      await service.searchBreeds(' 拉布拉多犬 ');

      expect(searchGovernance.recordSearchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          domain: 'BREED',
          source: 'DOG_BREED_SEARCH',
          rawQuery: '拉布拉多犬',
          resultCount: 1,
        }),
      );
    });

    it('matches breeds by expanded aliases', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['金毛犬', 'golden retriever']);
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('labrador', '拉布拉多寻回犬'),
        createBreed('golden', 'Golden Retriever'),
      ]);

      const result = await service.searchBreeds('金毛犬');

      expect(result[0]?.name).toBe('Golden Retriever');
    });

    it('falls back to the original keyword when breed governance expansion fails', async () => {
      searchGovernance.expandQuery.mockRejectedValue(new Error('alias unavailable'));
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('labrador', '拉布拉多寻回犬'),
        createBreed('golden', '金毛寻回犬'),
      ]);

      const result = await service.searchBreeds('金毛');

      expect(result.map((breed) => breed.id)).toEqual(['golden']);
    });

    it('ranks a primary breed name exact match before another breed alias exact match', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['拉布拉多寻回犬']);
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('primary-name', '拉布拉多寻回犬'),
        createBreed('alias-match', '金毛', ['拉布拉多寻回犬'], true),
      ]);

      const result = await service.searchBreeds('拉布拉多寻回犬');

      expect(result.map((breed) => breed.id)).toEqual([
        'primary-name',
        'alias-match',
      ]);
    });

    it('keeps the original keyword first and limits expanded breed terms', async () => {
      searchGovernance.expandQuery.mockResolvedValue([
        '金毛',
        'alias-1',
        'alias-2',
        'alias-3',
        'alias-4',
        'alias-5',
        'alias-6',
        'alias-7',
        'alias-8',
      ]);
      dogBreedRepository.findAll.mockResolvedValue([
        createBreed('original', '拉布拉多寻回犬', ['拉拉']),
        createBreed('expanded', '金毛寻回犬'),
        createBreed('first-excluded-expanded-term', 'alias-7'),
      ]);

      const result = await service.searchBreeds('拉拉');

      expect(result.map((breed) => breed.id)).toEqual(['original', 'expanded']);
    });

    it('returns the default breed list for blank keywords', async () => {
      const breeds = [
        createBreed('labrador', '拉布拉多寻回犬'),
        createBreed('golden', '金毛寻回犬'),
      ];
      dogBreedRepository.findAll.mockResolvedValue(breeds);

      await expect(service.searchBreeds('   ')).resolves.toEqual(breeds);
      expect(searchGovernance.expandQuery).not.toHaveBeenCalled();
      expect(searchGovernance.recordSearchEvent).not.toHaveBeenCalled();
    });
  });

  describe('calcPreview', () => {
    const createMockDog = (overrides?: {
      breedId?: string;
      birthday?: Date;
      currentWeightKg?: number;
      bcsScore?: number;
      activityLevel?: ActivityLevel;
      treatInputMode?: TreatInputMode;
      manualTreatKcal?: number | null;
    }): Dog => {
      return new Dog(
        'dog-id-1',
        'owner-id-1',
        'Test Dog',
        overrides?.breedId ?? 'breed-id-1',
        null,
        overrides?.birthday ?? new Date('2020-01-01'),
        DogGender.MALE,
        false,
        overrides?.currentWeightKg ?? 10.0,
        overrides?.bcsScore ?? 5,
        overrides?.activityLevel ?? ActivityLevel.NORMAL,
        LifeStageOverride.NONE,
        null,
        2,
        overrides?.treatInputMode ?? TreatInputMode.ESTIMATE_LEVEL,
        TreatLevel.LOW,
        overrides?.manualTreatKcal ?? null,
        null,
        null,
        0,
      );
    };

    it('should calculate preview for a normal adult dog', async () => {
      // Arrange
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      expect(result.totalDer).toBeGreaterThan(0);
      expect(result.treatDeduction).toBeGreaterThanOrEqual(0);
      expect(typeof result.isTreatCapped).toBe('boolean');
    });

    it('should throw error when dog is not found', async () => {
      // Arrange
      dogRepository.findById.mockResolvedValue(null);

      // Act & Assert
      await expect(service.calcPreview('non-existent-id')).rejects.toThrow(
        'Dog not found: non-existent-id',
      );
    });

    // ==================== 阶段 D1/D2：计划接入 ====================

    it('没有计划时标记来源为算法默认输出', async () => {
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      const result = await service.calcPreview('dog-id-1');

      expect(result.energySource).toBe('ALGORITHM');
      expect(result.planKcal).toBeNull();
    });

    it('计划生效时改用计划值，并标出来源是计划', async () => {
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);
      mockWeightGoalPlanService.applyActivePlanOverride.mockResolvedValueOnce({
        finalFoodKcal: 560,
        grossKcal: 580,
        source: 'PLAN',
        planKcal: 580,
      });

      const result = await service.calcPreview('dog-id-1');

      expect(result.energySource).toBe('PLAN');
      expect(result.finalFoodKcal).toBe(560);
      expect(result.planKcal).toBe(580);
    });

    it('替换的是毛值、零食照常扣减（不能直接把计划值当净食物量）', async () => {
      const dog = createMockDog({ treatInputMode: TreatInputMode.EXACT_KCAL, manualTreatKcal: 50 });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      await service.calcPreview('dog-id-1');

      // 服务必须把 gross = finalFoodKcal + treatDeduction 传下去
      const [dogId, gross, treat] =
        mockWeightGoalPlanService.applyActivePlanOverride.mock.calls.at(-1)!;
      expect(dogId).toBe('dog-id-1');
      expect(treat).toBeGreaterThan(0);
      expect(gross).toBeGreaterThan(treat);
    });

    it('没有已上架食谱时不显示估算克数，而不是显示 0', async () => {
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);
      mockPrismaService.recipe.findMany.mockResolvedValue([]);

      const result = await service.calcPreview('dog-id-1');

      expect(result.estimatedDailyIntakeG).toBeUndefined();
      expect(result.estimatedEnergyDensityKcalPerKg).toBeUndefined();
    });

    it('用已上架食谱的中位数密度估算克数（阶段 D2）', async () => {
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);
      // 有效值 [1200, 1500, 1800] → 中位 1500；非法值被过滤掉
      mockPrismaService.recipe.findMany.mockResolvedValue([
        { energyDensityKcalPerKg: 1200 },
        { energyDensityKcalPerKg: 1800 },
        { energyDensityKcalPerKg: 1500 },
        { energyDensityKcalPerKg: 0 },
        { energyDensityKcalPerKg: null },
      ]);

      const result = await service.calcPreview('dog-id-1');

      expect(result.estimatedEnergyDensityKcalPerKg).toBe(1500);
      expect(result.estimatedDailyIntakeG).toBeGreaterThan(0);
      // 克数 = kcal / 密度 × 1000
      expect(result.estimatedDailyIntakeG).toBeCloseTo(
        (result.finalFoodKcal / 1500) * 1000,
        5,
      );
      // 只统计已上架的食谱
      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { status: 'PUBLIC' } }),
      );
    });

    it('估算密度失败不连累详情接口', async () => {
      const dog = createMockDog();
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);
      mockPrismaService.recipe.findMany.mockRejectedValueOnce(
        new Error('db down'),
      );

      const result = await service.calcPreview('dog-id-1');

      expect(result.finalFoodKcal).toBeGreaterThan(0);
      expect(result.estimatedDailyIntakeG).toBeUndefined();
    });

    it('should handle boundary case: minimum weight dog (very small)', async () => {
      // Arrange: Very small dog (1kg - boundary case)
      const dog = createMockDog({
        currentWeightKg: 1.0, // Minimum realistic weight
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      // Small dogs should have proportionally lower energy requirements
      expect(result.totalDer).toBeGreaterThan(0);
    });

    it('should handle boundary case: maximum weight dog (very large)', async () => {
      // Arrange: Very large dog (80kg - boundary case for giant breeds)
      const dog = createMockDog({
        currentWeightKg: 80.0, // Maximum realistic weight
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      // Large dogs should have higher energy requirements
      expect(result.totalDer).toBeGreaterThan(0);
    });

    it('should handle boundary case: treat input mode EXACT_KCAL', async () => {
      // Arrange: Dog with exact treat kcal input
      const dog = createMockDog({
        treatInputMode: TreatInputMode.EXACT_KCAL,
        manualTreatKcal: 100, // Explicit treat calories
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThanOrEqual(0);
      // When using EXACT_KCAL, treat deduction should be based on manual input
      expect(result.treatDeduction).toBeGreaterThanOrEqual(0);
    });

    it('should handle boundary case: extreme activity level (WORKING)', async () => {
      // Arrange: Working dog with high activity
      const dog = createMockDog({
        activityLevel: ActivityLevel.WORKING,
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      // Working dogs should have higher energy requirements
      expect(result.totalDer).toBeGreaterThan(0);
    });

    it('should handle boundary case: minimum BCS score (1)', async () => {
      // Arrange: Underweight dog
      const dog = createMockDog({
        bcsScore: 1, // Minimum BCS (severely underweight)
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      // Underweight dogs should have higher energy requirements to gain weight
    });

    it('should handle boundary case: maximum BCS score (9)', async () => {
      // Arrange: Overweight dog
      const dog = createMockDog({
        bcsScore: 9, // Maximum BCS (severely overweight)
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogBreedRepository.findById.mockResolvedValue(null);

      // Act
      const result = await service.calcPreview('dog-id-1');

      // Assert
      expect(result).toBeDefined();
      expect(result.finalFoodKcal).toBeGreaterThan(0);
      // Overweight dogs should have reduced energy requirements for weight loss
    });
  });

  describe('updateDogProfile', () => {
    it('persists updated breedId and birthday', async () => {
      const dog = createDogForUpdate();
      const savedDog = createDogForUpdate({
        breedId: 'breed-standard-schnauzer',
        birthday: new Date('2022-06-01T00:00:00.000Z'),
      });

      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockResolvedValue(savedDog);
      dogBreedRepository.findById.mockResolvedValue(null);

      const result = await service.updateDogProfile('dog-id-1', {
        breedId: 'breed-standard-schnauzer',
        birthday: new Date('2022-06-01T00:00:00.000Z'),
      });

      expect(dogRepository.save).toHaveBeenCalledTimes(1);
      const persistedDog = dogRepository.save.mock.calls[0]?.[0];
      expect(persistedDog?.breedId).toBe('breed-standard-schnauzer');
      expect(persistedDog?.birthday.toISOString()).toBe('2022-06-01T00:00:00.000Z');
      expect(result.breedId).toBe('breed-standard-schnauzer');
      expect(result.birthday.toISOString()).toBe('2022-06-01T00:00:00.000Z');
    });

    it('recalculates cachedTargetFoodKcal when reproduction fields update', async () => {
      const dog = createDogForUpdate();
      dog.gender = DogGender.FEMALE;
      dog.isNeutered = false;
      dog.lifeStageOverride = LifeStageOverride.LACTATION;
      dog.cachedTargetFoodKcal = 123;

      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (nextDog) => nextDog);
      dogBreedRepository.findById.mockResolvedValue(null);

      const result = await service.updateDogProfile('dog-id-1', {
        deliveryDate: new Date().toISOString().slice(0, 10),
        litterSize: 5,
      });

      expect(result.litterSize).toBe(5);
      expect(result.deliveryDate).toBeInstanceOf(Date);
      expect(result.cachedTargetFoodKcal).not.toBe(123);
    });

    it('clears customBreedName when switching to a standard breed to prevent dirty data', async () => {
      const dog = createDogForUpdate({
        breedId: '00000000-0000-0000-0000-000000000000',
        customBreedName: '银狐',
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (nextDog) => nextDog);
      dogBreedRepository.findById.mockResolvedValue(null);

      const result = await service.updateDogProfile('dog-id-1', {
        breedId: 'breed-japanese-spitz',
        customBreedName: '银狐',
      });

      expect(result.breedId).toBe('breed-japanese-spitz');
      expect(result.customBreedName).toBeNull();
    });
  });

  describe('feedingPlannerConfig（阶段二 · 按狗云端记忆与零食同步）', () => {
    it('保存口粮配置并把零食比例同步到狗狗档案，使算克数页与订购/DIY 一致', async () => {
      const dog = createDogForUpdate();
      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (d) => d);
      dogBreedRepository.findById.mockResolvedValue(null);
      (mockPrismaService as any).dog = {
        findUnique: jest.fn().mockResolvedValue({ feedingPlannerConfig: null }),
        update: jest.fn().mockResolvedValue({}),
      };

      const saved = await service.updateFeedingPlannerConfig('dog-id-1', dog.ownerId, {
        feedingMode: 'mixed',
        mixedFreshPct: 70,
        kibbleEnergyDensity: 380,
        treatMode: 'PCT10',
        treatCategory: 'freeze_dried',
      });

      expect(saved.feedingMode).toBe('mixed');
      expect(saved.mixedFreshPct).toBe(70);
      expect(saved.treatCategory).toBe('freeze_dried');
      expect(dog.treatInputMode).toBe(TreatInputMode.ESTIMATE_LEVEL);
      expect(dog.treatLevel).toBe(TreatLevel.HIGH);
      expect(dogRepository.save).toHaveBeenCalledTimes(1);
      expect((mockPrismaService as any).dog.update).toHaveBeenCalledWith({
        where: { id: 'dog-id-1' },
        data: { feedingPlannerConfig: expect.objectContaining({ mixedFreshPct: 70, treatCategory: 'freeze_dried' }) },
      });
    });

    it('幼犬温和控体态模式下保存配置不覆盖档案原有零食习惯', async () => {
      const dog = createDogForUpdate({
        treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
        treatLevel: TreatLevel.LOW,
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (d) => d);
      dogBreedRepository.findById.mockResolvedValue(null);
      (mockPrismaService as any).dog = {
        findUnique: jest.fn().mockResolvedValue({ feedingPlannerConfig: null }),
        update: jest.fn().mockResolvedValue({}),
      };
      mockWeightGoalPlanService.applyActivePlanOverride.mockResolvedValueOnce({
        finalFoodKcal: 1180,
        grossKcal: 1180,
        source: 'PLAN',
        planKcal: 1180,
        planMode: 'PUPPY_BODY_CONDITION',
        treatDeductionOverride: 0,
      });

      await service.updateFeedingPlannerConfig('dog-id-1', dog.ownerId, {
        feedingMode: 'mixed',
        treatMode: 'NONE',
      });

      expect(dog.treatLevel).toBe(TreatLevel.LOW);
      expect(dogRepository.save).not.toHaveBeenCalled();
    });

    it('支持 kJ/kg 国标高数值保存、同步 mealsPerDay、PCT3 动态比例与手填 0 kcal 映射为 NONE', async () => {
      const dog = createDogForUpdate({
        mealsPerDay: 2,
        treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
        treatLevel: TreatLevel.HIGH,
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (d) => d);
      dogBreedRepository.findById.mockResolvedValue(null);
      (mockPrismaService as any).dog = {
        findUnique: jest.fn().mockResolvedValue({ feedingPlannerConfig: null }),
        update: jest.fn().mockResolvedValue({}),
      };

      const saved = await service.updateFeedingPlannerConfig('dog-id-1', dog.ownerId, {
        feedingMode: 'mixed',
        mixedFreshPct: 60,
        kibbleEnergyDensity: 15062,
        kibbleEnergyUnit: 'kJ/kg',
        mealsPerDay: 3,
        treatMode: 'PCT3',
        syncTreatToProfile: true,
      });

      expect(saved.kibbleEnergyDensity).toBe(15062);
      expect(saved.kibbleEnergyUnit).toBe('kJ/kg');
      expect(saved.mealsPerDay).toBe(3);
      expect(dog.mealsPerDay).toBe(3);
      expect(dog.treatInputMode).toBe(TreatInputMode.ESTIMATE_LEVEL);
      expect(dog.treatLevel).toBe(TreatLevel.LOW);
      expect(dog.manualTreatKcal).toBeNull();

      // 手填 0 kcal 时同步为 TreatLevel.NONE，避免 energy-v2 把 0 当缺数据倒扣 3%
      await service.updateFeedingPlannerConfig('dog-id-1', dog.ownerId, {
        treatMode: 'MANUAL',
        manualTreatKcal: 0,
        syncTreatToProfile: true,
      });
      expect(dog.treatInputMode).toBe(TreatInputMode.ESTIMATE_LEVEL);
      expect(dog.treatLevel).toBe(TreatLevel.NONE);
      expect(dog.manualTreatKcal).toBeNull();
    });

    it('syncTreatToProfile 为 false 时仅保存喂食配置，绝不静默改写原档案零食习惯', async () => {
      const dog = createDogForUpdate({
        treatInputMode: TreatInputMode.EXACT_KCAL,
        manualTreatKcal: 55,
      });
      dogRepository.findById.mockResolvedValue(dog);
      dogRepository.save.mockImplementation(async (d) => d);
      dogBreedRepository.findById.mockResolvedValue(null);
      (mockPrismaService as any).dog = {
        findUnique: jest.fn().mockResolvedValue({ feedingPlannerConfig: null }),
        update: jest.fn().mockResolvedValue({}),
      };

      await service.updateFeedingPlannerConfig('dog-id-1', dog.ownerId, {
        feedingMode: 'fresh',
        treatMode: 'PCT3',
        syncTreatToProfile: false,
      });

      expect(dog.treatInputMode).toBe(TreatInputMode.EXACT_KCAL);
      expect(dog.manualTreatKcal).toBe(55);
      expect(dogRepository.save).not.toHaveBeenCalled();
    });
  });
});
