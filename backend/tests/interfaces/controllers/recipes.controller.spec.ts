import { readFileSync } from 'node:fs';
import { join } from 'node:path';
/**
 * Recipes Controller API Tests
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { RecipesController } from 'src/recipes.controller';
import { RECIPE_REPOSITORY_TOKEN } from 'src/recipes.controller';
import { InMemoryRecipeRepository } from 'src/infrastructure/repositories/in-memory-recipe.repository';
import { DiySheetService } from 'src/application/recipe/diy-sheet.service';
import { CustomRecipeDeliveryService } from 'src/application/custom-recipe/custom-recipe-delivery.service';
import { RecipeCoverImageService } from 'src/application/recipe-designer/recipe-cover-image.service';
import { SupplementPlanService } from 'src/application/supplement-shop/supplement-plan.service';
import {
  DogService,
  DOG_REPOSITORY,
  DOG_BREED_REPOSITORY,
  PRISMA_SERVICE,
  RECIPE_REPOSITORY,
} from 'src/application/dog/dog.service';
import { InMemoryDogRepository } from 'src/infrastructure/repositories/in-memory-dog.repository';
import type { Recipe } from 'src/domain/recipe/recipe.repository';
import { Dog } from 'src/domain/dog/dog.entity';
import { DogBreed } from 'src/domain/dog/dog-breed.entity';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
  DogSizeCategory,
} from 'src/domain';
import { GrowthCurveType } from 'src/domain/dog/enums';
import { PrismaService } from 'src/infrastructure/prisma.service';
import { JwtAuthService } from 'src/auth/jwt.service';
import { OrderService } from 'src/application/order/order.service';
import { WeightGoalPlanService } from 'src/application/weight-goal-plan/weight-goal-plan.service';
import { AllergenVocabularyService } from 'src/application/health/allergen-vocabulary.service';
import { RecipeService } from 'src/application/recipe/recipe.service';

describe('RecipesController (e2e)', () => {
  let app: INestApplication;
  let recipeRepository: InMemoryRecipeRepository;
  let dogRepository: InMemoryDogRepository;
  const publicSeriesVisibilityGuard = {
    OR: [
      { seriesId: null },
      {
        series: {
          is: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
        },
      },
    ],
  };
  const mockBreed = new DogBreed(
    '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    'Test Breed',
    [],
    DogSizeCategory.MEDIUM,
    GrowthCurveType.STANDARD,
    12,
    8,
    12,
    true,
  );
  const mockDogBreedRepository = {
    findById: jest.fn().mockResolvedValue(mockBreed),
    findAll: jest.fn().mockResolvedValue([mockBreed]),
    findHotBreeds: jest.fn().mockResolvedValue([mockBreed]),
    findBySizeCategory: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    existsByName: jest.fn(),
    countUsage: jest.fn(),
    findUsage: jest.fn(),
  };
  const mockPrismaService = {
    recipe: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    recipeShareToken: {
      findFirst: jest.fn(),
    },
    dog: {
      findFirst: jest.fn(),
    },
    dogBreed: {
      findUnique: jest.fn(),
    },
    preparationMethod: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    // 食谱系列（RecipeSeries）：详情会顺带重算系列的经营状态
    // （recomputeSeriesBusinessStatus：findUnique → 可能 update）。
    // mock 里缺失会让控制器直接 500 —— 与下面的封面角标是同一类问题，
    // 新增任何 prisma 调用都要同步补到这里。
    recipeSeries: {
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
    },
    // 系列封面角标（RecipeSeriesCoverBadge）：详情返回 coverBadges 时会查询。
    // mock 里缺失会让控制器直接 500，必须与真实 Prisma Client 保持同步。
    recipeSeriesCoverBadge: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeHealthTag: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
    designRecipe: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const mockJwtAuthService = {
    validateToken: jest.fn(),
    generateToken: jest.fn(),
    generateTokenForUser: jest.fn(),
  };
  const mockOrderService = {
    computeRecipeReferencePrice: jest.fn(),
  };

  beforeEach(async () => {
    // Create shared repository instances
    const sharedRecipeRepo = new InMemoryRecipeRepository();
    const sharedDogRepo = new InMemoryDogRepository();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [RecipesController],
      providers: [
        DiySheetService,
        RecipeService,
        {
          /**
           * 2026-10-24：交付版本锁。
           *
           * 只有带 `orderId` 的请求才会用到它；本 spec 的老用例都不带，
           * 这里给一个"查不到交付"的桩，顺带锁住"查不到就 404、不回退最新版"。
           */
          provide: CustomRecipeDeliveryService,
          useValue: {
            resolveDeliveredRecipeVersion: jest.fn(async () => null),
          },
        },
        {
          /**
           * 2026-11-2x：详情/补剂候选改为共用的补剂方案服务。
           * 本 spec 不测补剂方案，给个空桩让控制器能装配起来。
           */
          provide: SupplementPlanService,
          useValue: {
            resolveForRecipeRequest: jest.fn(),
            toLegacyCandidates: jest.fn(),
          },
        },
        {
          /**
           * 2026-10-18：RecipesController 加了 AI 封面图生成（注入这个服务）。
           * 本 spec 不测生图，给个"未配置"的桩 —— 也顺便锁住
           * "没配置时必须报清楚，而不是发一个空洞的请求出去"。
           */
          provide: RecipeCoverImageService,
          useValue: {
            isAvailable: jest.fn(async () => false),
            generate: jest.fn(async () => {
              throw new Error('未配置时不该被调用');
            }),
          },
        },
        DogService,
        {
          // 阶段 D1/D2：DogService 注入计划服务以让 calcPreview 反映计划。
          // 这里默认「没有生效中的计划」，保持既有用例的数值口径不变。
          provide: WeightGoalPlanService,
          useValue: {
            applyActivePlanOverride: jest.fn(
              async (_dogId: string, gross: number, treat: number) => ({
                finalFoodKcal: gross - treat,
                grossKcal: gross,
                source: 'ALGORITHM',
                planKcal: null,
              }),
            ),
          },
        },
        {
          provide: RECIPE_REPOSITORY_TOKEN,
          useValue: sharedRecipeRepo,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: sharedRecipeRepo,
        },
        {
          provide: DOG_REPOSITORY,
          useValue: sharedDogRepo,
        },
        {
          provide: DOG_BREED_REPOSITORY,
          useValue: mockDogBreedRepository,
        },
        {
          provide: PRISMA_SERVICE,
          useValue: {},
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: JwtAuthService,
          useValue: mockJwtAuthService,
        },
        {
          provide: OrderService,
          useValue: mockOrderService,
        },
        {
          // 过敏原词表（2026-10-04 第一期）。
          //
          // 这里给一个"按名字包含"的最小实现，让既有用例的行为保持可预期
          // （改造前推荐打分就是文字包含，所以旧断言仍然成立）。
          // 真正的词表匹配由 tests/domain/dog/allergen-vocabulary.spec.ts 覆盖。
          provide: AllergenVocabularyService,
          useValue: {
            matchIngredients: jest.fn(
              async (params: {
                dogAllergens: readonly string[];
                ingredientNames: readonly string[];
              }) => {
                const hits: Array<{
                  allergen: string;
                  allergenCode: string | null;
                  ingredientName: string;
                  via: 'VOCABULARY' | 'TEXT';
                }> = [];
                for (const allergen of params.dogAllergens) {
                  const keyword = String(allergen || '')
                    .replace(/\s+/g, '')
                    .toLowerCase();
                  if (!keyword) continue;
                  for (const name of params.ingredientNames) {
                    if (!String(name).toLowerCase().includes(keyword)) continue;
                    hits.push({
                      allergen,
                      allergenCode: null,
                      ingredientName: String(name),
                      via: 'TEXT',
                    });
                  }
                }
                return hits;
              },
            ),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );

    recipeRepository = moduleFixture.get(RECIPE_REPOSITORY_TOKEN);
    dogRepository = moduleFixture.get(DOG_REPOSITORY);
    jest.clearAllMocks();
    mockDogBreedRepository.findById.mockResolvedValue(mockBreed);
    mockDogBreedRepository.findAll.mockResolvedValue([mockBreed]);
    mockPrismaService.recipe.findMany.mockResolvedValue([]);
    mockPrismaService.designRecipe.findMany.mockResolvedValue([]);
    mockPrismaService.user.findMany.mockResolvedValue([]);
    mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);
    mockPrismaService.dog.findFirst.mockResolvedValue(null);
    mockPrismaService.dogBreed.findUnique.mockResolvedValue(null);
    mockPrismaService.recipeShareToken.findFirst.mockResolvedValue(null);
    mockPrismaService.recipe.findFirst.mockImplementation(
      async (args?: { where?: { recipeId?: string } }) => {
        const recipeId = args?.where?.recipeId;
        return recipeId ? { id: recipeId } : null;
      },
    );
    mockPrismaService.recipe.update.mockResolvedValue({});

    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  describe('GET /api/v1/recipes/staff/all', () => {
    const showcaseWhere = {
      status: 'PUBLIC',
      isCustomRecipe: false,
      AND: [
        {
          OR: [
            { seriesId: null },
            {
              series: {
                is: {
                  businessStatus: 'PUBLIC',
                  status: 'ACTIVE',
                  deletedAt: null,
                },
              },
            },
          ],
        },
      ],
    };
    const allVisibleWhere = {
      OR: [showcaseWhere, { status: 'PRIVATE_CUSTOM' }],
    };

    it('excludes drafts and orders every visible recipe by most recently updated first', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });
      const olderUpdate = new Date('2026-06-10T08:00:00.000Z');
      const newerUpdate = new Date('2026-06-12T08:00:00.000Z');

      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-public-old-v1',
          recipeId: 'public-old',
          seriesId: 'series-public',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '成犬鲜食',
          status: 'PUBLIC',
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-01T08:00:00.000Z'),
          updatedAt: olderUpdate,
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-private-new-v1',
          recipeId: 'private-new',
          seriesId: 'series-private',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          name: '星星的鲜食',
          status: 'PRIVATE_CUSTOM',
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-02T08:00:00.000Z'),
          updatedAt: newerUpdate,
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-draft-newest-v1',
          recipeId: 'draft-newest',
          seriesId: 'series-draft',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '未完成的草稿',
          status: 'DRAFT',
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-03T08:00:00.000Z'),
          updatedAt: new Date('2026-06-15T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: allVisibleWhere,
          orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
          select: expect.objectContaining({
            seriesId: true,
            seriesLifeStage: true,
            updatedAt: true,
          }),
        }),
      );
      expect(
        response.body.data.map((recipe: { id: string }) => recipe.id),
      ).toEqual(['private-new', 'public-old']);
      expect(response.body.data[0].updatedAt).toBe(newerUpdate.toISOString());
    });

    it('shows only showcased public recipes plus private custom recipes in the all tab', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-showcase',
          recipeId: 'showcase',
          seriesId: 'series-showcase',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '橱窗公开食谱',
          status: 'PUBLIC',
          isCustomRecipe: false,
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-01T08:00:00.000Z'),
          updatedAt: new Date('2026-06-10T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-unlisted',
          recipeId: 'unlisted',
          seriesId: 'series-unlisted',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '没上橱窗的公开食谱',
          status: 'PUBLIC',
          isCustomRecipe: false,
          series: {
            businessStatus: 'DRAFT',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-02T08:00:00.000Z'),
          updatedAt: new Date('2026-06-11T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-public-custom',
          recipeId: 'public-custom',
          seriesId: 'series-custom',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '错误标成公开的定制食谱',
          status: 'PUBLIC',
          isCustomRecipe: true,
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-03T08:00:00.000Z'),
          updatedAt: new Date('2026-06-12T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-private-business',
          recipeId: 'private-business',
          seriesId: 'series-private',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '我们做的私密定制',
          status: 'PRIVATE_CUSTOM',
          isCustomRecipe: true,
          customOrderId: null,
          customerOwnerId: null,
          sourceDesignRecipeId: null,
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-04T08:00:00.000Z'),
          updatedAt: new Date('2026-06-13T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: allVisibleWhere }),
      );
      expect(
        response.body.data.map((recipe: { id: string }) => recipe.id),
      ).toEqual(['private-business', 'showcase']);
    });

    it('only queries showcase-visible recipes for the public tab', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all?status=PUBLIC')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: showcaseWhere }),
      );
    });

    it('shows only the latest version of each series stage', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });

      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-chain-v5',
          recipeId: 'chain-recipe',
          seriesId: 'series-adult',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '旧链路 v5',
          status: 'PUBLIC',
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 5,
          createdAt: new Date('2026-05-01T08:00:00.000Z'),
          updatedAt: new Date('2026-06-01T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-chain-v1',
          recipeId: 'chain-recipe',
          seriesId: 'series-adult',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '旧链路 v1',
          status: 'PUBLIC',
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-04-01T08:00:00.000Z'),
          updatedAt: new Date('2026-05-01T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-replacement-v1',
          recipeId: 'replacement-recipe',
          seriesId: 'series-adult',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '新链路 v1',
          status: 'PUBLIC',
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-07-01T08:00:00.000Z'),
          updatedAt: new Date('2026-07-02T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
        {
          id: 'row-senior-v1',
          recipeId: 'senior-recipe',
          seriesId: 'series-adult',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          name: '老年版',
          status: 'PUBLIC',
          series: {
            businessStatus: 'PUBLIC',
            status: 'ACTIVE',
            deletedAt: null,
          },
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-01T08:00:00.000Z'),
          updatedAt: new Date('2026-06-02T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(
        response.body.data.map((recipe: { id: string }) => recipe.id),
      ).toEqual(['replacement-recipe', 'senior-recipe']);
    });

    it('returns no drafts when the removed draft filter is requested', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-draft-v1',
          recipeId: 'draft-only',
          seriesId: 'series-draft',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '未完成的草稿',
          status: 'DRAFT',
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-03T08:00:00.000Z'),
          updatedAt: new Date('2026-06-15T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all?status=DRAFT')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(response.body.data).toEqual([]);
    });

    it('hides recipes designed by customers themselves', async () => {
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        customerId: 'staff-1',
        role: 'STAFF',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-business-custom',
          recipeId: 'business-custom',
          seriesId: 'series-business',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '我们给顾客做的私密定制',
          status: 'PRIVATE_CUSTOM',
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-01T08:00:00.000Z'),
          updatedAt: new Date('2026-06-02T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
          isCustomRecipe: true,
          customOrderId: null,
          customerOwnerId: 'customer-1',
          sourceDesignRecipeId: 'design-staff',
        },
        {
          id: 'row-user-custom',
          recipeId: 'user-custom',
          seriesId: 'series-user',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          name: '秋菊的鲜食食谱',
          status: 'PRIVATE_CUSTOM',
          coverImageUrl: null,
          version: 1,
          createdAt: new Date('2026-06-03T08:00:00.000Z'),
          updatedAt: new Date('2026-06-04T08:00:00.000Z'),
          applicableLifeStages: [],
          targetHealthTags: [],
          isCustomRecipe: true,
          customOrderId: null,
          customerOwnerId: 'customer-1',
          sourceDesignRecipeId: 'design-customer',
        },
      ]);
      mockPrismaService.designRecipe.findMany.mockResolvedValue([
        { id: 'design-staff', createdBy: 'staff-1' },
        { id: 'design-customer', createdBy: 'customer-1' },
      ]);
      mockPrismaService.user.findMany.mockResolvedValue([
        { id: 'customer-1' },
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/staff/all?status=PRIVATE_CUSTOM')
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(
        response.body.data.map((recipe: { id: string }) => recipe.id),
      ).toEqual(['business-custom']);
    });
  });

  describe('GET /api/v1/recipes', () => {
    it('should return seeded recipe after app initialization', async () => {
      // Seed the canonical recipe
      const canonicalRecipe: Recipe = {
        id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
        version: 1,
        name: 'Chicken Pumpkin Bowl',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(canonicalRecipe);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes')
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(Array.isArray(response.body.data.data)).toBe(true);
      expect(response.body.data.data.length).toBeGreaterThan(0);

      // Verify seeded recipe is in the list
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access
      const seededRecipe = response.body.data.data.find(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument
        (r: { id: string }) => r.id === '3fa85f64-5717-4562-b3fc-2c963f66afa6',
      );
      expect(seededRecipe).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      expect(seededRecipe?.name).toBe('Chicken Pumpkin Bowl');
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      expect(seededRecipe?.energyDensityKcalPerKg).toBe(1200);
    });

    it('returns coverTitle so the miniapp can render the cover badge', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440015',
        version: 1,
        name: 'Badge Title Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        coverImageUrl: 'https://img.sevenkitchen.cloud/recipes/cover.jpg',
        coverTitle: '皮毛友好【成年犬】',
      };
      await recipeRepository.save(recipe);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes')
        .expect(200);

      const listedRecipe = response.body.data.data.find(
        (r: { id: string }) => r.id === recipe.id,
      );
      expect(listedRecipe).toBeDefined();
      expect(listedRecipe.coverTitle).toBe('皮毛友好【成年犬】');
    });

    it('should return empty array when no public recipes exist', async () => {
      // Note: InMemoryRepository doesn't have a clear method
      // This test verifies the endpoint handles empty state correctly
      // In real scenario, repository would be cleared in test setup

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes')
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(Array.isArray(response.body.data.data)).toBe(true);
      expect(response.body.data.data).toHaveLength(0);
      expect(response.body.data.total).toBe(0);
    });

    it('returns one public list row for multiple life stages in the same series', async () => {
      await recipeRepository.save({
        id: 'adult-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 成犬',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      } as Recipe);
      await recipeRepository.save({
        id: 'senior-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 老年犬',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1100,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
      } as Recipe);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes')
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.total).toBe(1);
      expect(response.body.data.data).toHaveLength(1);
      expect(response.body.data.data[0].seriesId).toBe('series-1');
    });

    it('uses the newest same-series public recipe as the list representative', async () => {
      await recipeRepository.save({
        id: 'adult-recipe-id',
        version: 10,
        name: '牛肉南瓜鲜食 成犬旧代表',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
      } as Recipe & { createdAt: Date });
      await recipeRepository.save({
        id: 'senior-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 老年犬新代表',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1100,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        createdAt: new Date('2024-02-01T00:00:00.000Z'),
      } as Recipe & { createdAt: Date });

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes')
        .expect(200);

      expect(response.body.data.total).toBe(1);
      expect(response.body.data.data[0].id).toBe('senior-recipe-id');
    });
  });

  describe('GET /api/v1/recipes/recommendations/:dogId', () => {
    it('filters recommendation source recipes to standalone recipes or PUBLIC series', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440011';
      const customerId = '550e8400-e29b-41d4-a716-446655440012';

      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: dogId,
        name: '饭团',
        birthday: new Date('2021-01-01T00:00:00.000Z'),
        currentWeightKg: 5,
        mealsPerDay: 2,
        lifeStageOverride: 'NONE',
        activityLevel: 'NORMAL',
        cachedTargetFoodKcal: 300,
        allergyFoods: null,
        pickyFoods: null,
        avatarUrl: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PUBLIC',
            AND: expect.arrayContaining([publicSeriesVisibilityGuard]),
          }),
        }),
      );
    });

    it('returns business recipe ids so recommended recipe cards can open detail and DIY pages', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440021';
      const customerId = '550e8400-e29b-41d4-a716-446655440022';
      const internalRecipeId = '550e8400-e29b-41d4-a716-446655440023';
      const businessRecipeId = '550e8400-e29b-41d4-a716-446655440024';

      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: dogId,
        name: '面包',
        birthday: new Date('2021-01-01T00:00:00.000Z'),
        currentWeightKg: 1.3,
        mealsPerDay: 2,
        lifeStageOverride: 'NONE',
        activityLevel: 'NORMAL',
        cachedTargetFoodKcal: 180,
        allergyFoods: null,
        pickyFoods: null,
        avatarUrl: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: internalRecipeId,
          recipeId: businessRecipeId,
          version: 12,
          name: '鸭胸猪里脊鸡蛋青花鱼',
          status: 'PUBLIC',
          energyDensityKcalPerKg: 1244,
          coverImageUrl: 'http://img.example.com/recipe.jpg',
          coverTitle: '约克夏友好',
          targetHealthTags: [],
          applicableLifeStages: ['ADULT'],
          favoriteCount: 20,
          diyGenCount: 10,
          items: [
            {
              ingredientId: 'ingredient-duck',
              ratioPercent: 60,
              ingredient: {
                name: '鸭胸肉',
                type: 'FOOD',
              },
            },
          ],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.exclusive[0].id).toBe(businessRecipeId);
      expect(response.body.data.exclusive[0].id).not.toBe(internalRecipeId);
    });

    it('returns one recommendation per recipe series and chooses the dog matched life stage', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440031';
      const customerId = '550e8400-e29b-41d4-a716-446655440032';

      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: dogId,
        name: '年糕',
        birthday: new Date('2015-01-01T00:00:00.000Z'),
        currentWeightKg: 6,
        mealsPerDay: 2,
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
        cachedTargetFoodKcal: 320,
        allergyFoods: null,
        pickyFoods: null,
        avatarUrl: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-adult',
          recipeId: 'adult-recipe-id',
          version: 1,
          name: '牛肉南瓜鲜食 成犬',
          status: 'PUBLIC',
          seriesId: 'series-beef',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          energyDensityKcalPerKg: 1200,
          targetHealthTags: [],
          applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
          favoriteCount: 100,
          diyGenCount: 0,
          items: [],
        },
        {
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          version: 1,
          name: '牛肉南瓜鲜食 老年犬',
          status: 'PUBLIC',
          seriesId: 'series-beef',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          energyDensityKcalPerKg: 1100,
          targetHealthTags: [],
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
          favoriteCount: 0,
          diyGenCount: 0,
          items: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const recommended = [
        ...response.body.data.exclusive,
        ...response.body.data.general,
      ];
      expect(recommended).toHaveLength(1);
      expect(recommended[0].id).toBe('senior-recipe-id');
      expect(recommended[0].seriesId).toBe('series-beef');
    });

    it('scores the matched series life stage as an exclusive recommendation', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440041';
      const customerId = '550e8400-e29b-41d4-a716-446655440042';

      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: dogId,
        name: '吐司',
        birthday: new Date('2021-01-01T00:00:00.000Z'),
        currentWeightKg: 5,
        mealsPerDay: 2,
        lifeStageOverride: 'NONE',
        activityLevel: 'NORMAL',
        cachedTargetFoodKcal: 300,
        allergyFoods: null,
        pickyFoods: null,
        avatarUrl: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        {
          id: 'row-adult',
          recipeId: 'adult-recipe-id',
          version: 1,
          name: '鸡肉燕麦鲜食 成犬',
          status: 'PUBLIC',
          seriesId: 'series-chicken',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          energyDensityKcalPerKg: 1200,
          targetHealthTags: [],
          applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
          favoriteCount: 0,
          diyGenCount: 0,
          items: [],
        },
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.data.exclusive).toHaveLength(1);
      expect(response.body.data.exclusive[0].id).toBe('adult-recipe-id');
      expect(response.body.data.exclusive[0].matchReasons).toContain(
        '生命阶段匹配',
      );
    });

    /**
     * 过敏避雷必须「两边都读」（2026-09-27）
     *
     * 改造前只读 dog.allergyFoods —— 而那是个顾客端没有任何入口的旧文本字段，
     * 新档案里恒为 null。于是顾客在健康档案里明确写了「对鸡肉过敏」，
     * 首页推荐照样给他推含鸡肉的食谱。这组测试把「结构化记录也参与避雷」锁住。
     */
    function mockDogWithAllergy(overrides: Record<string, unknown>) {
      return {
        id: '550e8400-e29b-41d4-a716-446655440051',
        name: '豆豆',
        birthday: new Date('2021-01-01T00:00:00.000Z'),
        currentWeightKg: 5,
        mealsPerDay: 2,
        lifeStageOverride: 'NONE',
        activityLevel: 'NORMAL',
        cachedTargetFoodKcal: 300,
        allergyFoods: null,
        allergyRecords: [],
        pickyFoods: null,
        avatarUrl: null,
        ...overrides,
      };
    }

    function chickenRecipe() {
      return {
        id: 'row-chicken',
        recipeId: 'chicken-recipe-id',
        version: 1,
        name: '鸡肉燕麦鲜食 成犬',
        status: 'PUBLIC',
        seriesId: 'series-chicken',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        energyDensityKcalPerKg: 1200,
        targetHealthTags: [],
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        favoriteCount: 0,
        diyGenCount: 0,
        items: [
          {
            ratioPercent: 60,
            ingredient: { name: '鸡肉', nameEn: 'chicken', type: 'FOOD' },
          },
        ],
      };
    }

    it('顾客在健康档案里填的结构化过敏记录，也会让推荐避开对应食材', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440051';
      const customerId = '550e8400-e29b-41d4-a716-446655440052';

      // 新档案的真实状态：旧文本字段为空，顾客填的过敏只存在于结构化记录里
      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉' }],
        }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      expect(cards).toHaveLength(1);
      expect(cards[0].matchReasons.join('｜')).toContain('含需谨慎原料');

      // 同时锁住查询真的把结构化过敏记录取回来了（否则上面的断言会因数据缺失而失真）
      expect(mockPrismaService.dog.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            allergyRecords: expect.anything(),
          }),
        }),
      );
    });

    it('旧文本过敏字段继续生效，不会因为在读结构化记录就丢掉员工维护的备注', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440053';
      const customerId = '550e8400-e29b-41d4-a716-446655440054';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({ allergyFoods: '鸡肉', allergyRecords: [] }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      expect(cards).toHaveLength(1);
      expect(cards[0].matchReasons.join('｜')).toContain('含需谨慎原料');
    });

    it('两边都写了同一过敏原时不会重复提示', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440055';
      const customerId = '550e8400-e29b-41d4-a716-446655440056';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: '鸡肉',
          allergyRecords: [{ allergen: '鸡肉' }],
        }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      const allergyReasons = cards[0].matchReasons.filter((reason: string) =>
        reason.includes('含需谨慎原料'),
      );
      expect(allergyReasons).toHaveLength(1);
      expect(allergyReasons[0]).toBe('含需谨慎原料：鸡肉');
    });

    /**
     * 确诊过敏 → 从推荐里彻底拿掉（2026-10-04 第一期，老板已确认）
     *
     * 改造前有两处让过敏食谱照样漏出去：
     *   ① 命中过敏原只是**扣 40 分**，不是排除 —— 含过敏原的食谱照样出现；
     *   ② 挑食谱的那一步（每个系列按生命阶段挑一个代表）**排在打分之前**，
     *      同系列里"不含过敏原"的版本在过敏信息被读到之前就已经被丢掉了。
     * 这组测试把「确诊的直接不进候选」和「先筛后挑」这个顺序锁住。
     */
    function duckRecipeSameSeries() {
      return {
        ...chickenRecipe(),
        id: 'row-duck',
        recipeId: 'duck-recipe-id',
        name: '鸭肉燕麦鲜食 成犬',
        items: [
          {
            ratioPercent: 60,
            ingredient: { name: '鸭胸', nameEn: 'duck', type: 'FOOD' },
          },
        ],
      };
    }

    it('🔴 确诊过敏的食谱不进推荐，同系列的安全版本会被选中', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440061';
      const customerId = '550e8400-e29b-41d4-a716-446655440062';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'CONFIRMED' }],
        }),
      );
      // 两条食谱在**同一个系列**、同一个生命阶段，
      // 只有食材不同 —— 改造前会先按生命阶段挑中第一条（含鸡肉的那条）。
      mockPrismaService.recipe.findMany.mockResolvedValue([
        chickenRecipe(),
        duckRecipeSameSeries(),
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      expect(cards.map((card: { id: string }) => card.id)).toEqual([
        'duck-recipe-id',
      ]);
      // 页面要能说清楚"为什么少了"，否则顾客只以为食谱变少了
      expect(response.body.data.allergyPolicy.excluded).toEqual(['鸡肉']);
      expect(response.body.data.allergyPolicy.emptyAfterExclusion).toBe(false);
    });

    it('已排除（RULED_OUT）的过敏原不再让推荐避开', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440063';
      const customerId = '550e8400-e29b-41d4-a716-446655440064';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'RULED_OUT' }],
        }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      expect(cards).toHaveLength(1);
      expect(cards[0].id).toBe('chicken-recipe-id');
      expect(cards[0].matchReasons.join('｜')).not.toContain('过敏');
      expect(response.body.data.allergyPolicy.excluded).toEqual([]);
    });

    it('可疑（SUSPECTED）仍然保留，但会被重罚并标注', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440065';
      const customerId = '550e8400-e29b-41d4-a716-446655440066';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'SUSPECTED' }],
        }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      const cards = [
        ...(response.body.data.exclusive ?? []),
        ...(response.body.data.general ?? []),
      ];
      // 不静默隐藏 —— 顾客必须看得见"这条有风险"
      expect(cards).toHaveLength(1);
      expect(cards[0].containsAllergen).toBe(true);
      expect(cards[0].matchReasons.join('｜')).toContain('含需谨慎原料');
      expect(response.body.data.allergyPolicy.cautioned).toEqual(['鸡肉']);
      expect(response.body.data.allergyPolicy.excluded).toEqual([]);
    });

    it('确诊的过敏原把候选清空时，明确告诉页面"避开后没有可选"', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440067';
      const customerId = '550e8400-e29b-41d4-a716-446655440068';

      mockPrismaService.dog.findFirst.mockResolvedValue(
        mockDogWithAllergy({
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'CONFIRMED' }],
        }),
      );
      mockPrismaService.recipe.findMany.mockResolvedValue([chickenRecipe()]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.data.exclusive).toEqual([]);
      expect(response.body.data.general).toEqual([]);
      // 页面要给安抚与出口，而不是一个空列表
      expect(response.body.data.allergyPolicy.emptyAfterExclusion).toBe(true);
      expect(response.body.data.allergyPolicy.remainingCount).toBe(0);
    });

    it('loads complete public series candidates before choosing the matched recommendation stage', async () => {
      const dogId = '550e8400-e29b-41d4-a716-446655440051';
      const customerId = '550e8400-e29b-41d4-a716-446655440052';
      const adultRecipe = {
        id: 'row-adult',
        recipeId: 'adult-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 成犬',
        status: 'PUBLIC',
        seriesId: 'series-beef',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        energyDensityKcalPerKg: 1200,
        targetHealthTags: [],
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        favoriteCount: 100,
        diyGenCount: 0,
        items: [],
      };
      const seniorRecipe = {
        id: 'row-senior',
        recipeId: 'senior-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 老年犬',
        status: 'PUBLIC',
        seriesId: 'series-beef',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        energyDensityKcalPerKg: 1100,
        targetHealthTags: [],
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        favoriteCount: 0,
        diyGenCount: 0,
        items: [],
      };

      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: dogId,
        name: '年糕',
        birthday: new Date('2015-01-01T00:00:00.000Z'),
        currentWeightKg: 6,
        mealsPerDay: 2,
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
        cachedTargetFoodKcal: 320,
        allergyFoods: null,
        pickyFoods: null,
        avatarUrl: null,
      });
      mockPrismaService.recipe.findMany
        .mockResolvedValueOnce([adultRecipe])
        .mockResolvedValueOnce([adultRecipe, seniorRecipe]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/recommendations/${dogId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PUBLIC',
            seriesId: { in: ['series-beef'] },
            AND: expect.arrayContaining([publicSeriesVisibilityGuard]),
          }),
        }),
      );
      expect(response.body.data.exclusive[0].id).toBe('senior-recipe-id');
    });
  });

  describe('GET /api/v1/recipes/:id', () => {
    function publicSeriesRecipe(overrides: Record<string, unknown>) {
      return {
        id: 'row-adult',
        recipeId: 'adult-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食 成犬',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        nutritionStandard: 'FEDIAF_2025',
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        targetHealthTags: [],
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [],
        healthTagAssignments: [],
        viewCount: 0,
        favoriteCount: 0,
        diyGenCount: 0,
        ...overrides,
      };
    }

    it('filters public series detail candidates to standalone recipes or PUBLIC series', async () => {
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
      ]);

      await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1')
        .expect(200);

      expect(mockPrismaService.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PUBLIC',
            OR: [{ seriesId: 'series-1' }, { recipeId: 'series-1' }],
            AND: expect.arrayContaining([publicSeriesVisibilityGuard]),
          }),
        }),
      );
    });

    it.each(['PRIVATE_CUSTOM', 'DRAFT'])(
      'does not expose a public concrete recipe from a %s series by direct id',
      async (seriesBusinessStatus) => {
        const concreteRecipeId = 'non-public-series-recipe-id';
        const nonPublicSeriesRecipe = publicSeriesRecipe({
          recipeId: concreteRecipeId,
          seriesId: 'non-public-series-id',
          series: { businessStatus: seriesBusinessStatus },
        });
        await recipeRepository.save({
          id: concreteRecipeId,
          version: 1,
          name: 'Hidden Series Public Recipe',
          status: 'PUBLIC',
          energyDensityKcalPerKg: 1200,
          productionLossRate: 1.07,
          seriesId: 'non-public-series-id',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          items: [],
        } as Recipe);
        mockPrismaService.recipe.findMany.mockImplementation(async () =>
          seriesBusinessStatus === 'PUBLIC' ? [nonPublicSeriesRecipe] : [],
        );

        const response = await request(app.getHttpServer())
          .get(`/api/v1/recipes/${concreteRecipeId}`)
          .expect(200);

        expect(response.body.code).toBe(404);
        expect(response.body.message).toBe('Recipe not found');
        expect(response.body.data).toBeNull();
      },
    );

    it('returns a public concrete recipe from a PUBLIC series by direct id', async () => {
      const concreteRecipeId = 'public-series-recipe-id';
      const seriesRecipe = publicSeriesRecipe({
        id: 'row-public-series',
        recipeId: concreteRecipeId,
        seriesId: 'public-series-id',
      });
      await recipeRepository.save({
        id: concreteRecipeId,
        version: 1,
        name: 'Visible Series Public Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        seriesId: 'public-series-id',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [],
      } as Recipe);
      mockPrismaService.recipe.findMany
        .mockResolvedValueOnce([seriesRecipe])
        .mockResolvedValueOnce([seriesRecipe]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${concreteRecipeId}`)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.id).toBe(concreteRecipeId);
      expect(response.body.data.seriesId).toBe('public-series-id');
    });

    it('returns a standalone public recipe by direct id', async () => {
      const recipe: Recipe = {
        id: 'standalone-public-recipe-id',
        version: 1,
        name: 'Standalone Public Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        items: [],
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findMany.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.id).toBe(recipe.id);
      expect(response.body.data.name).toBe(recipe.name);
    });

    it('allows only the owner to open a private customer recipe snapshot by direct id', async () => {
      const recipe: Recipe = {
        id: 'private-customer-recipe-id',
        version: 1,
        name: 'Star 的鲜食食谱',
        status: 'PRIVATE_CUSTOM',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        customerOwnerId: 'customer-1',
        customerDogId: 'dog-1',
        sourceDesignRecipeId: 'design-1',
        items: [],
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findMany.mockResolvedValue([]);
      mockJwtAuthService.validateToken
        .mockReturnValueOnce({
          userId: 'customer-1',
          customerId: 'customer-1',
          role: 'CUSTOMER',
        })
        .mockReturnValueOnce({
          userId: 'customer-2',
          customerId: 'customer-2',
          role: 'CUSTOMER',
        });

      const ownerResponse = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .set('Authorization', 'Bearer owner-token')
        .expect(200);

      expect(ownerResponse.body.code).toBe(0);
      expect(ownerResponse.body.data.id).toBe(recipe.id);
      expect(ownerResponse.body.data.name).toBe(recipe.name);

      const foreignResponse = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .set('Authorization', 'Bearer foreign-token')
        .expect(200);

      expect(foreignResponse.body.code).toBe(404);
      expect(foreignResponse.body.message).toBe('Recipe not found');
      expect(foreignResponse.body.data).toBeNull();
    });

    it('omits the selling point for custom recipes but keeps it for catalog recipes', async () => {
      // 定制线 2026-11-29 起不再展示「一句话卖点」：老食谱库里可能还留着值，
      // 详情接口（自己做 / 订购成品 / 制作单画布共用）必须把它挡掉；
      // 产品线完全不受影响。
      const customRecipe: Recipe = {
        id: 'legacy-custom-recipe-id',
        version: 1,
        name: '豆豆的定制鲜食',
        status: 'PRIVATE_CUSTOM',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        customerOwnerId: 'customer-1',
        customerDogId: 'dog-1',
        isCustomRecipe: true,
        sellingPoint: '老定制食谱残留的卖点',
        items: [],
      };
      const catalogRecipe: Recipe = {
        id: 'catalog-recipe-id',
        version: 1,
        name: '牛肉南瓜鲜食',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        isCustomRecipe: false,
        sellingPoint: '产品线卖点：鲜肉低敏',
        items: [],
      };
      await recipeRepository.save(customRecipe);
      await recipeRepository.save(catalogRecipe);
      mockPrismaService.recipe.findMany.mockResolvedValue([]);
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });

      const customResponse = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${customRecipe.id}`)
        .set('Authorization', 'Bearer owner-token')
        .expect(200);
      expect(customResponse.body.code).toBe(0);
      expect(customResponse.body.data.id).toBe(customRecipe.id);
      expect(customResponse.body.data.sellingPoint).toBeUndefined();

      const catalogResponse = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${catalogRecipe.id}`)
        .expect(200);
      expect(catalogResponse.body.code).toBe(0);
      expect(catalogResponse.body.data.id).toBe(catalogRecipe.id);
      expect(catalogResponse.body.data.sellingPoint).toBe(
        '产品线卖点：鲜肉低敏',
      );
    });

    it('hides the selling point for a legacy PUBLIC custom row resolved through the raw series path', async () => {
      // 历史数据里存在 is_custom_recipe=true 却挂在 PUBLIC 系列的脏行：
      // 这类详情不走 recipeRepository（domain 映射），而是走
      // resolvePublicSeriesSelection → mapPrismaRecipeToControllerRecipe →
      // buildRecipeDetail 的原始 Prisma 行路径。卖点必须在这里也挡掉，
      // 否则老定制食谱仍会在顾客详情 / 制作单画布上露出旧卖点。
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({
          id: 'row-legacy-custom',
          recipeId: 'legacy-custom-recipe-id',
          name: '老定制食谱',
          seriesId: 'legacy-custom-series-id',
          isCustomRecipe: true,
          sellingPoint: '老定制残留的卖点',
        }),
      ]);

      const customResponse = await request(app.getHttpServer())
        .get('/api/v1/recipes/legacy-custom-series-id')
        .expect(200);
      expect(customResponse.body.code).toBe(0);
      expect(customResponse.body.data.id).toBe('legacy-custom-recipe-id');
      expect(customResponse.body.data.sellingPoint).toBeUndefined();

      // 同一条原始行路径下，产品线卖点必须原样保留。
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({
          id: 'row-catalog-series',
          recipeId: 'catalog-series-recipe-id',
          name: '产品线食谱',
          seriesId: 'catalog-series-id',
          isCustomRecipe: false,
          sellingPoint: '产品线卖点：鲜肉低敏',
        }),
      ]);

      const catalogResponse = await request(app.getHttpServer())
        .get('/api/v1/recipes/catalog-series-id')
        .expect(200);
      expect(catalogResponse.body.code).toBe(0);
      expect(catalogResponse.body.data.id).toBe('catalog-series-recipe-id');
      expect(catalogResponse.body.data.sellingPoint).toBe(
        '产品线卖点：鲜肉低敏',
      );
    });

    it('selects the dog-matched public life-stage version for a series detail request', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        name: '草莓',
        breedId: null,
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          name: '牛肉南瓜鲜食 老年犬',
          energyDensityKcalPerKg: 1100,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=dog-1')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(mockPrismaService.dog.findFirst).toHaveBeenCalledWith({
        where: { id: 'dog-1', ownerId: 'customer-1' },
        select: {
          id: true,
          name: true,
          breedId: true,
          birthday: true,
          lifeStageOverride: true,
          activityLevel: true,
            sizeClassOverride: true,
        },
      });
      expect(response.body.data.id).toBe('senior-recipe-id');
      expect(response.body.data.seriesId).toBe('series-1');
      expect(response.body.data.selectedRecipeId).toBe('senior-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe(
        'LOW_ACTIVITY_ADULT_OR_SENIOR',
      );
      expect(response.body.data.lifeStageMatch.matchType).toBe('MATCHED');
      expect(response.body.data.lifeStageMatch.dogId).toBe('dog-1');
      expect(response.body.data.lifeStageMatch.dogName).toBe('草莓');
      expect(response.body.data.availableLifeStageVersions).toEqual([
        expect.objectContaining({
          lifeStage: 'HIGH_ACTIVITY_ADULT',
          recipeId: 'adult-recipe-id',
          isCurrent: false,
        }),
        expect.objectContaining({
          lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          recipeId: 'senior-recipe-id',
          isCurrent: true,
        }),
      ]);
    });

    it('uses breed adult age thresholds when matching a dog to a series life stage', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-giant-puppy',
        name: '巨宝',
        breedId: 'giant-breed-id',
        birthday: new Date(Date.now() - 15 * 30.4375 * 24 * 60 * 60 * 1000),
        lifeStageOverride: 'NONE',
        activityLevel: 'HIGH',
      });
      mockPrismaService.dogBreed.findUnique.mockResolvedValue({
        adultAgeMonths: 18,
        seniorAgeYears: 7,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-puppy',
          recipeId: 'puppy-recipe-id',
          name: '牛肉南瓜鲜食 幼犬',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=dog-giant-puppy')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(mockPrismaService.dogBreed.findUnique).toHaveBeenCalledWith({
        where: { id: 'giant-breed-id' },
        select: {
          adultAgeMonths: true,
          seniorAgeYears: true,
          // 2026-09-19：生命阶段判定需要体型（混血犬靠 sizeClassOverride，
          // 品种自带体型时靠 sizeCategory），漏查会导致恒判中型犬
          sizeCategory: true,
        },
      });
      expect(response.body.data.id).toBe('puppy-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe('PUPPY_14_WEEKS_PLUS');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          dogId: 'dog-giant-puppy',
          dogName: '巨宝',
          dogLifeStage: 'PUPPY_14_WEEKS_PLUS',
          selectedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          matchType: 'MATCHED',
        }),
      );
    });

    it('uses an authenticated admin-owned dog for detail life-stage matching', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'admin-1',
        customerId: 'admin-1',
        role: 'ADMIN',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'admin-dog-1',
        name: 'Star',
        breedId: 'small-breed-id',
        birthday: new Date(Date.now() - 8 * 30.4375 * 24 * 60 * 60 * 1000),
        lifeStageOverride: 'NONE',
        activityLevel: 'LOW',
      });
      mockPrismaService.dogBreed.findUnique.mockResolvedValue({
        adultAgeMonths: 10,
        seniorAgeYears: 11,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-puppy',
          recipeId: 'puppy-recipe-id',
          name: '牛肉南瓜鲜食 幼犬',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=admin-dog-1')
        .set('Authorization', 'Bearer admin-token')
        .expect(200);

      expect(mockPrismaService.dog.findFirst).toHaveBeenCalledWith({
        where: { id: 'admin-dog-1', ownerId: 'admin-1' },
        select: {
          id: true,
          name: true,
          breedId: true,
          birthday: true,
          lifeStageOverride: true,
          activityLevel: true,
            sizeClassOverride: true,
        },
      });
      expect(response.body.data.id).toBe('puppy-recipe-id');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          dogId: 'admin-dog-1',
          dogName: 'Star',
          dogLifeStage: 'PUPPY_14_WEEKS_PLUS',
          selectedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          matchType: 'MATCHED',
        }),
      );
    });

    it('returns an accessible private concrete recipe before public series selection', async () => {
      const concreteRecipeId = 'private-recipe-id';
      await recipeRepository.save({
        id: concreteRecipeId,
        version: 2,
        name: '牛肉南瓜鲜食 私有新版',
        status: 'DRAFT',
        energyDensityKcalPerKg: 1300,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        items: [],
      } as Recipe);
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'staff-1',
        role: 'STAFF',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({
          recipeId: concreteRecipeId,
          version: 1,
          name: '牛肉南瓜鲜食 公开旧版',
        }),
        publicSeriesRecipe({
          id: 'row-puppy',
          recipeId: 'puppy-recipe-id',
          name: '牛肉南瓜鲜食 幼犬',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${concreteRecipeId}`)
        .set('Authorization', 'Bearer staff-token')
        .expect(200);

      expect(response.body.data.id).toBe(concreteRecipeId);
      expect(response.body.data.name).toBe('牛肉南瓜鲜食 私有新版');
      expect(response.body.data.status).toBe('DRAFT');
      expect(response.body.data.lifeStageMatch.matchType).toBe('LEGACY');
    });

    it('allows share-token access to a private concrete recipe without public series override', async () => {
      const concreteRecipeId = 'shared-private-recipe-id';
      await recipeRepository.save({
        id: concreteRecipeId,
        version: 3,
        name: '分享私有新版',
        status: 'DRAFT',
        energyDensityKcalPerKg: 1280,
        productionLossRate: 1.07,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [],
      } as Recipe);
      mockPrismaService.recipeShareToken.findFirst.mockResolvedValue({
        id: 'share-token-row',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({
          recipeId: concreteRecipeId,
          version: 1,
          name: '分享公开旧版',
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${concreteRecipeId}?shareToken=valid-share-token`)
        .expect(200);

      expect(response.body.data.id).toBe(concreteRecipeId);
      expect(response.body.data.name).toBe('分享私有新版');
      expect(response.body.data.status).toBe('DRAFT');
      expect(mockPrismaService.recipeShareToken.findFirst).toHaveBeenCalled();
    });

    it('uses manual lifeStage query before dog profile selection', async () => {
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-puppy',
          recipeId: 'puppy-recipe-id',
          name: '牛肉南瓜鲜食 幼犬',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/adult-recipe-id?lifeStage=PUPPY_14_WEEKS_PLUS')
        .expect(200);

      expect(response.body.data.id).toBe('puppy-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe('PUPPY_14_WEEKS_PLUS');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          selectedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          matchType: 'NO_DOG',
        }),
      );
    });

    it('returns NO_DOG when no dogId is given', async () => {
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          name: '牛肉南瓜鲜食 老年犬',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1')
        .expect(200);

      expect(response.body.data.lifeStageMatch.matchType).toBe('NO_DOG');
      expect(response.body.data.lifeStageMatch.riskLevel).toBe('NONE');
      expect(response.body.data.lifeStageMatch.message).toBeUndefined();
    });

    it('returns NO_DOG when the dog cannot be resolved', async () => {
      mockPrismaService.dog.findFirst.mockResolvedValue(null);
      mockPrismaService.recipe.findMany.mockResolvedValue([publicSeriesRecipe({})]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=missing-dog')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.lifeStageMatch.matchType).toBe('NO_DOG');
    });

    it('ignores lifeStage when manual=false and selects by dog', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        name: '草莓',
        breedId: null,
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
        sizeClassOverride: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          name: '牛肉南瓜鲜食 老年犬',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=dog-1&lifeStage=HIGH_ACTIVITY_ADULT&manual=false')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.lifeStageMatch.selectedLifeStage).toBe(
        'LOW_ACTIVITY_ADULT_OR_SENIOR',
      );
      expect(response.body.data.lifeStageMatch.matchType).toBe('MATCHED');
      expect(response.body.data.lifeStageMatch.riskLevel).toBe('NONE');
    });

    it('treats lifeStage without manual as a manual choice (legacy clients)', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        name: '草莓',
        breedId: null,
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
        sizeClassOverride: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          name: '牛肉南瓜鲜食 老年犬',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=dog-1&lifeStage=HIGH_ACTIVITY_ADULT')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.lifeStageMatch.matchType).toBe('MANUAL_MISMATCH');
      expect(response.body.data.lifeStageMatch.riskLevel).toBe('LOW');
      expect(response.body.data.lifeStageMatch.manualLifeStage).toBe('HIGH_ACTIVITY_ADULT');
    });

    it('marks a puppy eating an adult version as HIGH risk', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-puppy',
        name: '奶糖',
        breedId: null,
        birthday: new Date(Date.now() - 90 * 24 * 3600 * 1000),
        lifeStageOverride: 'NONE',
        activityLevel: 'MEDIUM',
        sizeClassOverride: null,
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-puppy',
          recipeId: 'puppy-recipe-id',
          name: '牛肉南瓜鲜食 幼犬',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/adult-recipe-id?dogId=dog-puppy&lifeStage=HIGH_ACTIVITY_ADULT&manual=true')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.lifeStageMatch.matchType).toBe('MANUAL_MISMATCH');
      expect(response.body.data.lifeStageMatch.riskLevel).toBe('HIGH');
    });

    it('opens the requested public concrete recipe stage when no dog or manual stage is usable', async () => {
      const seniorRecipe = publicSeriesRecipe({
        id: 'row-senior',
        recipeId: 'senior-recipe-id',
        name: '牛肉南瓜鲜食 老年犬',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
      });
      mockPrismaService.recipe.findMany
        .mockResolvedValueOnce([seniorRecipe])
        .mockResolvedValueOnce([
          publicSeriesRecipe({}),
          seniorRecipe,
          publicSeriesRecipe({
            id: 'row-puppy',
            recipeId: 'puppy-recipe-id',
            name: '牛肉南瓜鲜食 幼犬',
            seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
            applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
          }),
        ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/senior-recipe-id')
        .expect(200);

      expect(response.body.data.id).toBe('senior-recipe-id');
      expect(response.body.data.selectedRecipeId).toBe('senior-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe(
        'LOW_ACTIVITY_ADULT_OR_SENIOR',
      );
      expect(response.body.data.lifeStageMatch).not.toHaveProperty(
        'requestedLifeStage',
      );
    });

    it('allows manual lifeStage query to switch away from a public concrete recipe id', async () => {
      const seniorRecipe = publicSeriesRecipe({
        id: 'row-senior',
        recipeId: 'senior-recipe-id',
        name: '牛肉南瓜鲜食 老年犬',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
      });
      mockPrismaService.recipe.findMany
        .mockResolvedValueOnce([seniorRecipe])
        .mockResolvedValueOnce([
          publicSeriesRecipe({}),
          seniorRecipe,
          publicSeriesRecipe({
            id: 'row-puppy',
            recipeId: 'puppy-recipe-id',
            name: '牛肉南瓜鲜食 幼犬',
            seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
            applicableLifeStages: ['PUPPY_14_WEEKS_PLUS'],
          }),
        ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/senior-recipe-id?lifeStage=PUPPY_14_WEEKS_PLUS')
        .expect(200);

      expect(response.body.data.id).toBe('puppy-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe('PUPPY_14_WEEKS_PLUS');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          selectedLifeStage: 'PUPPY_14_WEEKS_PLUS',
          matchType: 'NO_DOG',
          riskLevel: 'NONE',
        }),
      );
    });

    it('warns when a manual lifeStage differs from the owned dog life stage', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        name: '草莓',
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'ADULT',
        activityLevel: 'HIGH',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-puppy-under-14-weeks',
          recipeId: 'puppy-under-14-weeks-recipe-id',
          name: '牛肉南瓜鲜食 小于 14 周幼犬',
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
          applicableLifeStages: ['PUPPY_UNDER_14_WEEKS'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=dog-1&lifeStage=PUPPY_UNDER_14_WEEKS')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.id).toBe('puppy-under-14-weeks-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe('PUPPY_UNDER_14_WEEKS');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'PUPPY_UNDER_14_WEEKS',
          dogLifeStage: 'HIGH_ACTIVITY_ADULT',
          selectedLifeStage: 'PUPPY_UNDER_14_WEEKS',
          matchType: 'MANUAL_MISMATCH',
          message:
            '草莓的档案对应成犬版，当前手动展示幼犬版（14 周内）版本，请确认是否适合。',
        }),
      );
    });

    it('uses an owned dog life stage before a public concrete recipe id default', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'ADULT',
        activityLevel: 'HIGH',
      });
      const seniorRecipe = publicSeriesRecipe({
        id: 'row-senior',
        recipeId: 'senior-recipe-id',
        name: '牛肉南瓜鲜食 老年犬',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
      });
      mockPrismaService.recipe.findMany
        .mockResolvedValueOnce([seniorRecipe])
        .mockResolvedValueOnce([publicSeriesRecipe({}), seniorRecipe]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/senior-recipe-id?dogId=dog-1')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(response.body.data.id).toBe('adult-recipe-id');
      expect(response.body.data.selectedLifeStage).toBe('HIGH_ACTIVITY_ADULT');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          requestedLifeStage: 'HIGH_ACTIVITY_ADULT',
          selectedLifeStage: 'HIGH_ACTIVITY_ADULT',
          matchType: 'MATCHED',
        }),
      );
    });

    it('does not use dog profile selection without an authenticated user', async () => {
      mockPrismaService.dog.findFirst.mockResolvedValue({
        id: 'foreign-dog',
        birthday: new Date('2020-01-01T00:00:00.000Z'),
        lifeStageOverride: 'SENIOR',
        activityLevel: 'LOW',
      });
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=foreign-dog')
        .expect(200);

      expect(mockPrismaService.dog.findFirst).not.toHaveBeenCalled();
      expect(response.body.data.id).toBe('adult-recipe-id');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          selectedLifeStage: 'HIGH_ACTIVITY_ADULT',
          matchType: 'NO_DOG',
          riskLevel: 'NONE',
        }),
      );
      expect(response.body.data.lifeStageMatch).not.toHaveProperty('message');
    });

    it('does not let a foreign dog id influence customer series selection', async () => {
      mockJwtAuthService.validateToken.mockReturnValue({
        userId: 'customer-1',
        customerId: 'customer-1',
        role: 'CUSTOMER',
      });
      mockPrismaService.dog.findFirst.mockResolvedValue(null);
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?dogId=foreign-dog')
        .set('Authorization', 'Bearer customer-token')
        .expect(200);

      expect(mockPrismaService.dog.findFirst).toHaveBeenCalledWith({
        where: { id: 'foreign-dog', ownerId: 'customer-1' },
        select: {
          id: true,
          name: true,
          breedId: true,
          birthday: true,
          lifeStageOverride: true,
          activityLevel: true,
            sizeClassOverride: true,
        },
      });
      expect(response.body.data.id).toBe('adult-recipe-id');
      expect(response.body.data.lifeStageMatch.matchType).toBe('NO_DOG');
    });

    it('marks default public series selection as NO_DOG when no dog is usable', async () => {
      mockPrismaService.recipe.findMany.mockResolvedValue([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-senior',
          recipeId: 'senior-recipe-id',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        }),
      ]);

      const response = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1')
        .expect(200);

      expect(response.body.data.id).toBe('adult-recipe-id');
      expect(response.body.data.lifeStageMatch).toEqual(
        expect.objectContaining({
          selectedLifeStage: 'HIGH_ACTIVITY_ADULT',
          matchType: 'NO_DOG',
          riskLevel: 'NONE',
        }),
      );
      expect(response.body.data.lifeStageMatch).not.toHaveProperty(
        'requestedLifeStage',
      );
      expect(response.body.data.lifeStageMatch).not.toHaveProperty('message');
    });

    it('falls back to adult or first configured public series stage when no exact match exists', async () => {
      mockPrismaService.recipe.findMany.mockResolvedValueOnce([
        publicSeriesRecipe({}),
        publicSeriesRecipe({
          id: 'row-repro',
          recipeId: 'repro-recipe-id',
          seriesLifeStage: 'REPRODUCTION',
          applicableLifeStages: ['REPRODUCTION'],
        }),
      ]);

      const adultFallback = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?lifeStage=PUPPY_UNDER_14_WEEKS')
        .expect(200);

      expect(adultFallback.body.data.id).toBe('adult-recipe-id');
      expect(adultFallback.body.data.lifeStageMatch.matchType).toBe('NO_DOG');
      expect(adultFallback.body.data.lifeStageMatch).not.toHaveProperty('message');

      mockPrismaService.recipe.findMany.mockResolvedValueOnce([
        publicSeriesRecipe({
          id: 'row-repro',
          recipeId: 'repro-recipe-id',
          seriesLifeStage: 'REPRODUCTION',
          applicableLifeStages: ['REPRODUCTION'],
        }),
      ]);

      const firstFallback = await request(app.getHttpServer())
        .get('/api/v1/recipes/series-1?lifeStage=PUPPY_UNDER_14_WEEKS')
        .expect(200);

      expect(firstFallback.body.data.id).toBe('repro-recipe-id');
      expect(firstFallback.body.data.lifeStageMatch.matchType).toBe('NO_DOG');
    });

    it('does not increment view count when loading recipe detail', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440010',
        version: 1,
        name: 'Detail Only Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        items: [],
      };
      await recipeRepository.save(recipe);

      await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .expect(200);

      expect(mockPrismaService.recipe.update).not.toHaveBeenCalled();
    });

    it('does not expose raw unresolved legacy preparation method uuids in public recipe detail', async () => {
      const missingId = '33333333-3333-3333-3333-333333333333';
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440012',
        version: 1,
        name: 'Legacy Detail Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        items: [
          {
            id: 'item-1',
            ingredientId: 'ingredient-1',
            preparationMethod: missingId,
            ingredient: {
              id: 'ingredient-1',
              name: '南瓜',
              type: 'FOOD',
              properties: {},
            },
            ratioPercent: 100,
            sortOrder: 0,
          } as any,
        ],
      };
      await recipeRepository.save(recipe);
      mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.items[0].preparationMethod).toBeUndefined();
      expect(response.body.data.items[0]).not.toHaveProperty(
        'preparationMethod',
        missingId,
      );
    });

    it('does not expose uploaded PDF report urls on public recipe detail', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440014',
        version: 1,
        name: 'Report Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        items: [],
        nutritionReportUrl:
          'https://cdn.example.com/recipe-nutrition-reports/report.pdf',
      } as any;
      await recipeRepository.save(recipe);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data).not.toHaveProperty('nutritionReportUrl');
    });

    it('returns supplement alternatives with product fields and resolved active nutrients', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440013',
        version: 1,
        name: 'Supplement Alternatives Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        items: [
          {
            id: 'item-supplement',
            ingredientId: 'ingredient-supplement-default',
            sortOrder: 0,
            nutrientTargetKey: '维生素E',
            nutrientTargetValue: 200,
            supplementAlternativeIngredientIds: ['ingredient-supplement-alt'],
            supplementAlternatives: [
              {
                ingredientId: 'ingredient-supplement-alt',
                ingredientName: '维生素E-400',
                ingredient: {
                  id: 'ingredient-supplement-alt',
                  name: '维生素E-400',
                  type: 'SUPPLEMENT',
                  diyEnabled: true,
                  brand: 'NOW FOODS',
                  productModel: '400IU/粒',
                  purchaseChannel: '京东',
                  unitDisplayLabel: '粒',
                  properties: {
                    image_url: 'https://cdn.example.com/e400-square.jpg',
                    purchase_link: {
                      platform: 'JD',
                      url: 'https://jd.example/e400',
                    },
                    add_timing: 'BEFORE_MEAL',
                    active_nutrients: {
                      维生素E: {
                        value: 400,
                        unit: 'IU',
                      },
                    },
                  },
                } as any,
              },
            ],
            ingredient: {
              id: 'ingredient-supplement-default',
              name: '维生素E-200',
              type: 'SUPPLEMENT',
              diyEnabled: false,
              brand: 'NOW FOODS',
              productModel: '200IU/粒',
              purchaseChannel: '京东',
              unitDisplayLabel: '粒',
              properties: {
                image_url: 'https://cdn.example.com/e200-square.jpg',
                purchase_link: {
                  platform: 'JD',
                  url: 'https://jd.example/e200',
                },
                add_timing: 'BEFORE_MEAL',
                active_nutrients: {
                  维生素E: {
                    value: 200,
                    unit: 'IU',
                  },
                },
              },
            } as any,
          } as any,
        ],
      };
      await recipeRepository.save(recipe);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/recipes/${recipe.id}`)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.items[0].ingredient.displayUnit).toBe('粒');
      expect(response.body.data.items[0].ingredient.diyEnabled).toBe(false);
      expect(response.body.data.items[0].ingredient.addTimingLabel).toBe(
        '随餐',
      );
      expect(response.body.data.items[0].ingredient.imageUrl).toBe(
        'https://cdn.example.com/e200-square.jpg',
      );
      expect(
        response.body.data.items[0].ingredient.activeNutrients.维生素E,
      ).toEqual({
        value: 200,
        unit: 'IU',
      });
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient.brand,
      ).toBe('NOW FOODS');
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient
          .diyEnabled,
      ).toBe(true);
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient
          .addTimingLabel,
      ).toBe('随餐');
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient
          .purchaseLink,
      ).toEqual({
        platform: 'JD',
        url: 'https://jd.example/e400',
      });
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient
          .imageUrl,
      ).toBe('https://cdn.example.com/e400-square.jpg');
      expect(
        response.body.data.items[0].supplementAlternatives[0].ingredient
          .activeNutrients.维生素E,
      ).toEqual({
        value: 400,
        unit: 'IU',
      });
    });
  });

  describe('POST /api/v1/recipes/:id/view', () => {
    it('increments view count via the explicit tracking endpoint', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440011',
        version: 1,
        name: 'Tracked View Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        items: [],
      };
      await recipeRepository.save(recipe);

      await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/view`)
        .expect(200);

      expect(mockPrismaService.recipe.update).toHaveBeenCalledWith({
        where: { id: recipe.id },
        data: { viewCount: { increment: 1 } },
      });
    });

    it('does not increment view count for a public recipe in a non-public series', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440012',
        version: 1,
        name: 'Hidden Series View Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        seriesId: 'hidden-series-id',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [],
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findFirst.mockResolvedValueOnce(null);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/view`)
        .expect(200);

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Recipe not found');
      expect(mockPrismaService.recipe.update).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/recipes/:id/diy-sheet', () => {
    it('should generate DIY sheet successfully for valid recipe', async () => {
      // Setup: Add recipe to repository
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440001',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(recipe);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({})
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('recipeId', recipe.id);
      expect(response.body.data).toHaveProperty('recipeName', recipe.name);
      expect(response.body.data).toHaveProperty('steps');
      expect(Array.isArray(response.body.data.steps)).toBe(true);
      expect(response.body.data.steps.length).toBeGreaterThan(0);

      expect(response.body.data.steps[0]).toHaveProperty('stepNumber');

      expect(response.body.data.steps[0]).toHaveProperty('description');
    });

    it('should not generate DIY sheet for a public recipe in a non-public series', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440099',
        version: 1,
        name: 'Hidden Series DIY Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        seriesId: 'hidden-series-id',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findFirst.mockResolvedValueOnce(null);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({})
        .expect(200);

      expect(response.body.code).toBe(404);
      expect(response.body.message).toContain('Recipe not found');
      expect(mockPrismaService.recipe.update).not.toHaveBeenCalled();
    });

    it('allows staff to generate DIY sheet for a public recipe in a non-public series', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440098',
        version: 1,
        name: 'Staff Hidden Series DIY Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        seriesId: 'hidden-series-id',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findFirst.mockResolvedValueOnce(null);
      mockJwtAuthService.validateToken.mockReturnValueOnce({
        userId: 'staff-1',
        role: 'STAFF',
      });

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .set('Authorization', 'Bearer staff-token')
        .send({})
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.recipeId).toBe(recipe.id);
      expect(mockPrismaService.recipe.update).toHaveBeenCalledWith({
        where: { id: recipe.id },
        data: { diyGenCount: { increment: 1 } },
      });
    });

    it('allows share-token access to generate DIY sheet for a public recipe in a non-public series', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440097',
        version: 1,
        name: 'Shared Hidden Series DIY Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
        seriesId: 'hidden-series-id',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      };
      await recipeRepository.save(recipe);
      mockPrismaService.recipe.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.recipeShareToken.findFirst.mockResolvedValueOnce({
        id: 'share-token-row',
      });

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({ shareToken: 'valid-share-token' })
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.recipeId).toBe(recipe.id);
      expect(mockPrismaService.recipeShareToken.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          recipe: { recipeId: recipe.id },
          token: 'valid-share-token',
        }),
      });
    });

    it('should return 404 for non-existent recipe', async () => {
      const nonExistentId = '00000000-0000-0000-0000-000000000000';

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${nonExistentId}/diy-sheet`)
        .send({})
        .expect(200); // Controller returns 200 with error code in body

      expect(response.body).toHaveProperty('code', 404);
      expect(response.body.message).toContain('Recipe not found');
      expect(response.body.data).toBeNull();
    });

    it('should return 400 for invalid request body (invalid dogId format)', async () => {
      // Setup: Add recipe to repository
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440002',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(recipe);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({ dogId: 'invalid-uuid' })
        .expect(400); // ValidationPipe returns HTTP 400 for invalid DTO

      // Validation errors typically return HTTP 400 directly
      expect(response.status).toBe(400);
    });

    it('should include recommendedDailyIntakeG when dogId is provided', async () => {
      // Setup: Add recipe and dog to repositories
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440003',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(recipe);

      const dog = new Dog(
        '550e8400-e29b-41d4-a716-446655440010', // Use valid UUID format
        'owner-id-1',
        'Test Dog',
        '3fa85f64-5717-4562-b3fc-2c963f66afa6', // Use valid UUID format
        null,
        new Date('2020-01-01'),
        DogGender.MALE,
        false,
        10.0,
        5, // Valid BCS score
        ActivityLevel.NORMAL,
        LifeStageOverride.NONE,
        null,
        2,
        TreatInputMode.ESTIMATE_LEVEL,
        TreatLevel.LOW,
        null,
        null,
        null,
        null,
        0,
      );
      await dogRepository.save(dog);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({ dogId: dog.id })
        .expect(200);
      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('recommendedDailyIntakeG');

      expect(typeof response.body.data.recommendedDailyIntakeG).toBe('number');
    });

    it('should return 404 when dogId is provided but dog does not exist', async () => {
      // Setup: Add recipe to repository
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440004',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(recipe);

      const nonExistentDogId = '00000000-0000-0000-0000-000000000000';

      const response = await request(app.getHttpServer())
        .post(`/api/v1/recipes/${recipe.id}/diy-sheet`)
        .send({ dogId: nonExistentDogId })
        .expect(200); // Controller returns 200 with error code in body

      expect(response.body).toHaveProperty('code', 404);
      // The error could be "Recipe not found" or "Dog not found" depending on execution order
      // Since recipe exists, it should be "Dog not found"
      expect(response.body.message).toMatch(/Dog not found|Recipe not found/);
      expect(response.body.data).toBeNull();
    });
  });

  /**
   * 路由顺序守卫（2026-10-18）
   *
   * `@Get('ai-cover-availability')` 必须写在 `@Get(':id')` **之前**。
   *
   * 踩过一次：一开始把它放在 `@Post(':id/ai-cover')` 旁边（文件很后面），
   * 结果请求被 `GET /recipes/:id` 当成 `id='ai-cover-availability'` 吃掉，
   * 返回 `{"code":404,"message":"Recipe not found"}` ——
   * **接口永远调不通，而且不报错、不崩、测试全绿**。
   *
   * Nest 按声明顺序匹配，`@Get(':id')` 是通配，后面的一律被它抢走。
   */
  it('ai-cover-availability 声明在 :id 之前（否则被当成 recipeId 吃掉）', () => {
    const source = readFileSync(
      join(__dirname, '../../../src/interfaces/controllers/recipes.controller.ts'),
      'utf8',
    );
    /**
     * ⚠️ **必须先剥注释** —— 这段代码的注释里本身就写着 `@Get(':id')`，
     * 不剥的话 `indexOf` 会命中注释，断言立刻误报（本会话第三次踩这个坑）。
     */
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

    const availabilityAt = code.indexOf("@Get('ai-cover-availability')");
    const paramAt = code.indexOf("@Get(':id')");

    expect(availabilityAt).toBeGreaterThan(-1);
    expect(paramAt).toBeGreaterThan(-1);
    expect(availabilityAt).toBeLessThan(paramAt);
  });
});
