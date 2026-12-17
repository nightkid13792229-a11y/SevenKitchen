jest.mock('uuid', () => ({
  v4: () => 'mock-uuid',
}));

import { AdminController } from '../../../src/interfaces/controllers/admin.controller';
import { AuthGuard } from '../../../src/interfaces/auth';
import { AdminGuard } from '../../../src/interfaces/guards/role.guard';
import { MIXED_BREED_VIRTUAL_ID } from '../../../src/domain/dog/constants';
import { DogSizeCategory, GrowthCurveType } from '../../../src/domain/dog/enums';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('AdminController', () => {
  const buildController = ({
    recipeService = {},
    coverImageService = {},
    prisma = {},
    jwtAuthService = {},
  }: {
    recipeService?: Record<string, any>;
    coverImageService?: Record<string, any>;
    prisma?: Record<string, any>;
    jwtAuthService?: Record<string, any>;
  } = {}) =>
    new AdminController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      prisma as any,
      {} as any,
      recipeService as any,
      coverImageService as any,
      {} as any,
      {} as any,
      jwtAuthService as any,
    );

  describe('customer test identity mode', () => {
    it('mints a customer token for one fixed production experience test user', async () => {
      const prisma = {
        user: {
          upsert: jest.fn().mockResolvedValue({
            id: 'production-experience-customer-test-user',
            phone: '19900000001',
            nickname: '生产体验版普通用户测试号',
            avatarUrl: null,
            role: 'CUSTOMER',
            status: 'ACTIVE',
            lastLoginAt: new Date('2026-06-10T00:00:00.000Z'),
            createdAt: new Date('2026-06-10T00:00:00.000Z'),
          }),
        },
      };
      const jwtAuthService = {
        generateTokenForUser: jest.fn().mockReturnValue('customer-test-token'),
      };
      const controller = buildController({ prisma, jwtAuthService });

      const result = await controller.enterCustomerTestMode();

      expect(prisma.user.upsert).toHaveBeenCalledWith({
        where: { id: 'production-experience-customer-test-user' },
        create: expect.objectContaining({
          id: 'production-experience-customer-test-user',
          phone: '19900000001',
          nickname: '生产体验版普通用户测试号',
          role: 'CUSTOMER',
          status: 'ACTIVE',
        }),
        update: expect.objectContaining({
          phone: '19900000001',
          nickname: '生产体验版普通用户测试号',
          role: 'CUSTOMER',
          status: 'ACTIVE',
        }),
      });
      expect(jwtAuthService.generateTokenForUser).toHaveBeenCalledWith(
        'production-experience-customer-test-user',
        'CUSTOMER',
      );
      expect(result.data).toEqual(
        expect.objectContaining({
          token: 'customer-test-token',
          mode: 'CUSTOMER_TEST',
          user: expect.objectContaining({
            id: 'production-experience-customer-test-user',
            role: 'CUSTOMER',
            phoneBound: true,
          }),
        }),
      );
    });

    it('resets only the fixed customer test user recipe designer data', async () => {
      const tx = {
        designRecipeItem: {
          deleteMany: jest.fn().mockResolvedValue({ count: 7 }),
        },
        designRecipe: {
          deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
        },
        recipeSeries: {
          deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
      };
      const prisma = {
        $transaction: jest.fn(async (callback: any) => callback(tx)),
      };
      const controller = buildController({ prisma });

      const result = await controller.resetCustomerTestModeData();

      expect(tx.designRecipeItem.deleteMany).toHaveBeenCalledWith({
        where: {
          designRecipe: {
            createdBy: 'production-experience-customer-test-user',
            publishedRecipeId: null,
            publishedAt: null,
          },
        },
      });
      expect(tx.designRecipe.deleteMany).toHaveBeenCalledWith({
        where: {
          createdBy: 'production-experience-customer-test-user',
          publishedRecipeId: null,
          publishedAt: null,
        },
      });
      expect(tx.recipeSeries.deleteMany).toHaveBeenCalledWith({
        where: { createdBy: 'production-experience-customer-test-user' },
      });
      expect(result.data).toEqual({
        deletedDesignRecipeItems: 7,
        deletedDesignRecipes: 3,
        deletedRecipeSeries: 2,
      });
    });

    it('keeps customer test identity endpoints admin-only and fixed-target', () => {
      const source = readFileSync(
        resolve(process.cwd(), 'src/interfaces/controllers/admin.controller.ts'),
        'utf8',
      );

      expect(source).toContain("@Post('test-identity/customer-mode')");
      expect(source).toContain("@Post('test-identity/customer-mode/reset')");
      expect(source).toMatch(
        /@Post\('test-identity\/customer-mode'\)\s+@UseGuards\(AuthGuard, AdminGuard\)/,
      );
      expect(source).toMatch(
        /@Post\('test-identity\/customer-mode\/reset'\)\s+@UseGuards\(AuthGuard, AdminGuard\)/,
      );
      expect(source).toContain(
        "const CUSTOMER_TEST_USER_ID = 'production-experience-customer-test-user'",
      );
      const enterRoute = source.match(
        /@Post\('test-identity\/customer-mode'\)([\s\S]*?)@Post\('test-identity\/customer-mode\/reset'\)/,
      );
      expect(enterRoute?.[1] || '').not.toContain('targetUserId');
    });
  });

  describe('recipe life stage metadata', () => {
    it('returns the five precise recipe life stages used by the designer', async () => {
      const controller = buildController();

      const result = await controller.getLifeStages();

      expect(result.data).toEqual([
        { value: 'PUPPY_UNDER_14_WEEKS', label: '小于14周幼犬' },
        { value: 'PUPPY_14_WEEKS_PLUS', label: '大于等于14周幼犬' },
        {
          value: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          label: '低运动量成犬或老年犬',
        },
        { value: 'HIGH_ACTIVITY_ADULT', label: '普通或高运动量成犬' },
        { value: 'REPRODUCTION', label: '繁殖期' },
      ]);
    });
  });

  describe('recipe nutrition reports', () => {
    it('does not expose the legacy PDF nutrition report upload endpoint', () => {
      const controller = buildController();

      expect((controller as any).uploadRecipeNutritionReport).toBeUndefined();
    });
  });

  describe('recipe cover title rendering', () => {
    const cleanCoverUrl =
      'https://img.sevenkitchen.cloud/recipes/source-clean-cover.jpg';
    const bakedCoverUrl =
      'https://img.sevenkitchen.cloud/recipes/covers/cover-with-title.jpg';

    it('keeps recipe create cover images clean when coverTitle is present', async () => {
      const recipeService = {
        createRecipe: jest.fn().mockResolvedValue({
          id: 'recipe-row-1',
          coverImageUrl: cleanCoverUrl,
          coverTitle: '肿瘤预防',
        }),
      };
      const coverImageService = {
        renderTitleOnCover: jest.fn().mockResolvedValue(bakedCoverUrl),
      };
      const controller = buildController({
        recipeService,
        coverImageService,
      });

      const result = await controller.createRecipe({
        name: '十字花科全谷物三文鱼鸡肉',
        nutritionStandard: 'FEDIAF_2021',
        status: 'PUBLIC',
        coverImageUrl: cleanCoverUrl,
        coverTitle: '肿瘤预防',
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        targetHealthTags: [],
      });

      expect(coverImageService.renderTitleOnCover).not.toHaveBeenCalled();
      expect(recipeService.createRecipe).toHaveBeenCalledWith(
        expect.objectContaining({
          coverImageUrl: cleanCoverUrl,
          coverTitle: '肿瘤预防',
        }),
      );
      expect(result.code).toBe(0);
    });

    it('keeps recipe update cover images clean when coverTitle is present', async () => {
      const recipeService = {
        updateRecipe: jest.fn().mockResolvedValue({
          id: 'recipe-row-1',
          coverImageUrl: cleanCoverUrl,
          coverTitle: '肿瘤预防',
        }),
      };
      const coverImageService = {
        renderTitleOnCover: jest.fn().mockResolvedValue(bakedCoverUrl),
      };
      const controller = buildController({
        recipeService,
        coverImageService,
      });

      const result = await controller.updateRecipe('recipe-row-1', {
        nutritionStandard: 'FEDIAF_2021',
        status: 'PUBLIC',
        coverImageUrl: cleanCoverUrl,
        coverTitle: '肿瘤预防',
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        targetHealthTags: [],
      });

      expect(coverImageService.renderTitleOnCover).not.toHaveBeenCalled();
      expect(recipeService.updateRecipe).toHaveBeenCalledWith(
        'recipe-row-1',
        expect.objectContaining({
          coverImageUrl: cleanCoverUrl,
          coverTitle: '肿瘤预防',
        }),
      );
      expect(result.code).toBe(0);
    });

    it('preserves existing recipe health tags when updating only cover metadata', async () => {
      const recipeService = {
        updateRecipe: jest.fn().mockResolvedValue({
          id: 'recipe-row-1',
          coverImageUrl: cleanCoverUrl,
          coverTitle: '营养封面',
        }),
      };
      const controller = buildController({ recipeService });

      const result = await controller.updateRecipe('recipe-row-1', {
        coverImageUrl: cleanCoverUrl,
        coverTitle: '营养封面',
        description: '后台补充运营文案',
      });

      expect(recipeService.updateRecipe).toHaveBeenCalledWith(
        'recipe-row-1',
        expect.not.objectContaining({
          targetHealthTags: [],
        }),
      );
      expect(result.code).toBe(0);
    });

    it('does not regenerate baked title cover images through the legacy admin endpoint', async () => {
      const prisma = {
        recipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              recipe_id: 'recipe-1',
              version: 1,
              name: '十字花科全谷物三文鱼鸡肉',
              cover_title: '肿瘤预防',
              cover_image_url: cleanCoverUrl,
            },
          ]),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const coverImageService = {
        renderTitleOnCover: jest.fn().mockResolvedValue(bakedCoverUrl),
      };
      const controller = buildController({
        prisma,
        coverImageService,
      });

      const result = await controller.regenerateCovers({
        recipeIds: ['recipe-1'],
      });

      expect(prisma.recipe.findMany).not.toHaveBeenCalled();
      expect(coverImageService.renderTitleOnCover).not.toHaveBeenCalled();
      expect(prisma.recipe.update).not.toHaveBeenCalled();
      expect(result.data).toEqual({
        total: 0,
        results: [],
        message:
          'Cover title rendering is disabled; use clean coverImageUrl images and display coverTitle in the miniapp UI.',
      });
    });
  });

  describe('getIngredientById', () => {
    it('returns legacy nutritionProfile items[] as-is for admin reads', async () => {
      const legacyProfile = {
        items: [
          {
            nutrientCode: 'CA',
            nutrientName: '钙',
            value: 240,
            unit: 'mg',
            basisType: 'PER_100_G',
            sourceType: 'MANUAL',
            sourceName: '内部整理',
            confidenceLevel: 'HIGH',
            isKeyNutrient: true,
            notes: '测试数据',
          },
        ],
      };
      const ingredient = {
        id: 'ingredient-1',
        name: '碳酸钙',
        type: 'SUPPLEMENT',
        brand: null,
        productModel: null,
        purchaseChannel: null,
        notes: null,
        baseUnit: 'PCS',
        baseUnitDisplayName: '粒',
        unitDisplayLabel: '粒',
        procurementStrategy: 'DAILY_PURCHASE',
        purchaseUnit: 'bottle',
        purchaseToBaseRatio: 1,
        currentPricePerPurchaseUnit: 10,
        getEffectivePricePerPurchaseUnit: () => 10,
        getUnitCost: () => 10,
        weightG: null,
        maxCapacityG: null,
        safetyStock: null,
        reorderPoint: null,
        targetStock: null,
        properties: { category_type: 'MINERAL' },
        nutritionProfile: legacyProfile,
      };

      const mockIngredientService = {
        getIngredientById: jest.fn().mockResolvedValue(ingredient),
      };
      const mockPrisma = {
        ingredient: {
          findUnique: jest.fn().mockResolvedValue({
            createdAt: new Date('2026-04-12T10:00:00.000Z'),
            updatedAt: new Date('2026-04-12T10:00:00.000Z'),
            tags: [],
            recommendedProducts: [],
            procurementSkus: [],
          }),
        },
        // 2026-11-06：算价信息卡会查最近一次调价与最近一次采购
        ingredientPriceChange: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        // 2026-11-07：来源改读成本流水最新一条
        ingredientPriceHistory: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        purchaseRecord: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };

      const controller = new AdminController(
        mockIngredientService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockPrisma as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getIngredientById('ingredient-1');

      expect(mockIngredientService.getIngredientById).toHaveBeenCalledWith(
        'ingredient-1',
      );
      expect(result.data?.nutritionProfile).toEqual(legacyProfile);
    });
  });

  describe('getBreeds', () => {
    it('returns standard breeds sorted by profile count desc with profileCount included', async () => {
      const mockDogBreedRepository = {
        findAll: jest.fn().mockResolvedValue([
          {
            id: 'breed-alpha',
            name: '阿尔法犬',
            aliases: [],
            sizeCategory: DogSizeCategory.SMALL,
            growthCurveType: GrowthCurveType.STANDARD,
            adultAgeMonths: 10,
            seniorAgeYears: 11,
            averageAdultWeightKg: 4.5,
            isCommon: false,
            createdAt: new Date('2026-01-01T00:00:00Z'),
            updatedAt: new Date('2026-01-01T00:00:00Z'),
          },
          {
            id: 'breed-bravo',
            name: '布拉沃犬',
            aliases: [],
            sizeCategory: DogSizeCategory.MEDIUM,
            growthCurveType: GrowthCurveType.STANDARD,
            adultAgeMonths: 12,
            seniorAgeYears: 10,
            averageAdultWeightKg: 12.3,
            isCommon: false,
            createdAt: new Date('2026-01-02T00:00:00Z'),
            updatedAt: new Date('2026-01-02T00:00:00Z'),
          },
          {
            id: 'breed-charlie',
            name: '查理犬',
            aliases: [],
            sizeCategory: DogSizeCategory.LARGE,
            growthCurveType: GrowthCurveType.STANDARD,
            adultAgeMonths: 18,
            seniorAgeYears: 8,
            averageAdultWeightKg: 28.6,
            isCommon: false,
            createdAt: new Date('2026-01-03T00:00:00Z'),
            updatedAt: new Date('2026-01-03T00:00:00Z'),
          },
        ]),
      };
      const mockPrisma = {
        dog: {
          groupBy: jest.fn().mockResolvedValue([
            { breedId: 'breed-charlie', _count: { breedId: 12 } },
            { breedId: 'breed-alpha', _count: { breedId: 4 } },
          ]),
        },
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockPrisma as any,
        mockDogBreedRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getBreeds();

      expect(mockPrisma.dog.groupBy).toHaveBeenCalledWith({
        by: ['breedId'],
        where: {
          breedId: {
            not: MIXED_BREED_VIRTUAL_ID,
          },
        },
        _count: {
          breedId: true,
        },
        orderBy: {
          _count: {
            breedId: 'desc',
          },
        },
      });
      expect((result.data ?? []).map((breed: any) => breed.id)).toEqual([
        'breed-charlie',
        'breed-alpha',
        'breed-bravo',
      ]);
      expect((result.data ?? []).map((breed: any) => breed.profileCount)).toEqual([
        12,
        4,
        0,
      ]);
    });
  });

  describe('getAllDogs', () => {
    it('applies admin dog list filters before pagination', async () => {
      const dogRecord = {
        id: 'dog-1',
        ownerId: 'customer-1',
        name: 'Star',
        breedId: 'breed-1',
        customBreedName: null,
        birthday: new Date('2024-01-01T00:00:00.000Z'),
        gender: 'FEMALE',
        isNeutered: true,
        currentWeightKg: 4.5,
        bcsScore: 5,
        activityLevel: 'NORMAL',
        lifeStageOverride: 'NONE',
        sizeClassOverride: null,
        mealsPerDay: 2,
        treatInputMode: 'ESTIMATE_LEVEL',
        treatLevel: 'LOW',
        manualTreatKcal: null,
        medicalHistory: null,
        cachedTargetFoodKcal: 220,
        createdAt: new Date('2026-04-12T10:00:00.000Z'),
      };
      const mockPrisma = {
        dog: {
          findMany: jest.fn().mockResolvedValue([dogRecord]),
          count: jest.fn().mockResolvedValue(1),
        },
      };
      const mockDogBreedRepository = {
        findAll: jest.fn().mockResolvedValue([
          {
            id: 'breed-1',
            name: '雪纳瑞（迷你）',
          },
        ]),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockPrisma as any,
        mockDogBreedRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await (controller as any).getAllDogs(
        '2',
        '10',
        'Star',
        'breed-1',
      );

      const expectedWhere = {
        breedId: 'breed-1',
        OR: [
          { name: { contains: 'Star', mode: 'insensitive' } },
          { id: { contains: 'Star', mode: 'insensitive' } },
        ],
      };
      expect(mockPrisma.dog.findMany).toHaveBeenCalledWith({
        where: expectedWhere,
        orderBy: { createdAt: 'desc' },
        skip: 10,
        take: 10,
        include: {
          owner: {
            select: { nickname: true, phone: true },
          },
        },
      });
      expect(mockPrisma.dog.count).toHaveBeenCalledWith({
        where: expectedWhere,
      });
      expect(result.data).toMatchObject({
        total: 1,
        page: 2,
        pageSize: 10,
        data: [
          {
            id: 'dog-1',
            name: 'Star',
            breedName: '雪纳瑞（迷你）',
          },
        ],
      });
    });
  });

  describe('getOrderDetail', () => {
    it('returns an aftersale refund type in the admin order list', async () => {
      const mockOrderService = {
        listAllOrders: jest.fn().mockResolvedValue({
          total: 1,
          list: [
            {
              id: 'aftersale-refund-order',
              status: 'AFTERSALE',
              aftersaleType: 'REFUND',
              items: [],
              createdAt: new Date('2026-08-01T00:00:00.000Z'),
              customer: { nickname: '退款客户', phone: '13800000000' },
            },
          ],
        }),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.listOrders({});

      expect(result.data).toEqual(
        expect.objectContaining({
          list: [expect.objectContaining({ aftersaleType: 'REFUND' })],
        }),
      );
    });

    it('delegates admin order keyword search directly to the order service', async () => {
      const mockOrderService = {
        listAllOrders: jest.fn().mockResolvedValue({ list: [], total: 0 }),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.listOrders({
        keyword: '  未付款  ',
        orderId: 'legacy-order-id-field',
        status: 'PAID',
        page: '2',
        pageSize: '5',
      });

      const params = mockOrderService.listAllOrders.mock.calls[0][0];
      expect(params.keyword).toBe('未付款');
      expect(params).not.toHaveProperty('orderId');
      expect(params).toEqual(
        expect.objectContaining({
          status: 'PAID',
          page: 2,
          pageSize: 10,
        }),
      );
      expect(result.code).toBe(0);
    });

    it('returns an order financial summary for admins', async () => {
      const financialSummary = {
        orderId: 'order-1',
        amountTotal: 120,
        estimatedCost: 70,
        actualCost: 80,
        actualMargin: 40,
        shortageAdjustmentAmount: -12,
        requiresCustomerPayment: false,
      };
      const mockOrderService = {
        getOrderFinancialSummary: jest.fn().mockResolvedValue(financialSummary),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getOrderFinancialSummary('order-1');

      expect(mockOrderService.getOrderFinancialSummary).toHaveBeenCalledWith(
        'order-1',
      );
      expect(result.code).toBe(0);
      expect(result.data).toEqual(financialSummary);
    });

    it('creates manual order settlement adjustments for admins', async () => {
      const adjustment = {
        id: 'adjustment-1',
        orderId: 'order-1',
        amount: 18,
        reason: '补收定制分装差价',
        status: 'PENDING',
      };
      const mockOrderService = {
        createOrderSettlementAdjustment: jest
          .fn()
          .mockResolvedValue(adjustment),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.createOrderSettlementAdjustment(
        'order-1',
        {
          amount: 18,
          reason: '补收定制分装差价',
          visibleToCustomer: true,
          requestId: 'staff-request-1',
        },
        { userId: 'admin-1', customerId: '', role: 'ADMIN' },
      );

      expect(
        mockOrderService.createOrderSettlementAdjustment,
      ).toHaveBeenCalledWith({
        orderId: 'order-1',
        amount: 18,
        reason: '补收定制分装差价',
        adjustmentType: undefined,
        visibleToCustomer: true,
        requiresCustomerPayment: undefined,
        requestId: 'staff-request-1',
        createdBy: 'admin',
        createdById: 'admin-1',
      });
      expect(result.code).toBe(0);
      expect(result.data).toEqual(adjustment);
    });

    it('lets staff create a settlement adjustment and records who did it', async () => {
      const adjustment = {
        id: 'adjustment-1',
        orderId: 'order-1',
        amount: -12,
        reason: '成品缺口 120g',
        status: 'PENDING',
      };
      const mockOrderService = {
        createOrderSettlementAdjustment: jest
          .fn()
          .mockResolvedValue(adjustment),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.createOrderSettlementAdjustment(
        'order-1',
        {
          amount: -12,
          reason: '成品缺口 120g',
          adjustmentType: 'REFUND',
          visibleToCustomer: true,
          requestId: 'staff-request-2',
        },
        { userId: 'staff-1', customerId: '', role: 'STAFF' },
      );

      expect(
        mockOrderService.createOrderSettlementAdjustment,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'order-1',
          amount: -12,
          createdBy: 'staff',
          createdById: 'staff-1',
          requestId: 'staff-request-2',
        }),
      );
      expect(result.code).toBe(0);
    });

    it('updates manual settlement adjustment status for admins', async () => {
      const adjustment = {
        id: 'adjustment-1',
        orderId: 'order-1',
        status: 'SETTLED',
      };
      const mockOrderService = {
        updateOrderSettlementAdjustmentStatus: jest
          .fn()
          .mockResolvedValue(adjustment),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.updateOrderSettlementAdjustmentStatus(
        'order-1',
        'adjustment-1',
        { status: 'SETTLED' },
      );

      expect(
        mockOrderService.updateOrderSettlementAdjustmentStatus,
      ).toHaveBeenCalledWith('order-1', 'adjustment-1', 'SETTLED');
      expect(result.code).toBe(0);
      expect(result.data).toEqual(adjustment);
    });

    it('returns address details in the admin order response', async () => {
      const order = {
        id: 'order-1',
        customerId: 'customer-1',
        dogId: 'dog-1',
        addressId: 'address-1',
        address: {
          id: 'address-1',
          recipientName: '张三',
          phone: '13800000000',
          region: {
            province: '上海市',
            city: '上海市',
            district: '浦东新区',
          },
          detail: '世纪大道100号',
        },
        status: 'PENDING_PAYMENT',
        type: 'FRESH_FOOD',
        targetProductionDate: null,
        totalAmount: 128,
        amountProduct: 118,
        amountShipping: 10,
        amountTotal: 128,
        items: [],
        pricingBreakdownSnapshot: null,
        trackingNumber: null,
        carrierCode: null,
        shippedAt: null,
        completedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        cancelledBy: null,
        paymentMethod: null,
        transactionId: null,
        paidAt: null,
        paymentStatus: null,
        createdAt: new Date('2026-04-12T10:00:00.000Z'),
        adminRemark: null,
      };

      const mockOrderService = {
        getOrderById: jest.fn().mockResolvedValue(order),
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getOrderDetail('order-1');

      expect(mockOrderService.getOrderById).toHaveBeenCalledWith('order-1');
      expect(result.code).toBe(0);
      expect(result.data?.address).toEqual({
        id: 'address-1',
        recipientName: '张三',
        phone: '13800000000',
        region: {
          province: '上海市',
          city: '上海市',
          district: '浦东新区',
        },
        regionText: '上海市 上海市 浦东新区',
        detailAddress: '世纪大道100号',
      });
    });

    it('returns dog details on admin order items for the miniapp detail page', async () => {
      const order = {
        id: 'order-1',
        customerId: 'customer-1',
        dogId: 'dog-1',
        addressId: null,
        address: null,
        status: 'PENDING_PAYMENT',
        type: 'FRESH_FOOD',
        targetProductionDate: null,
        totalAmount: 128,
        amountProduct: 118,
        amountShipping: 10,
        amountTotal: 128,
        items: [
          {
            id: 'item-1',
            orderId: 'order-1',
            dogId: 'dog-1',
            recipeSnapshot: { id: 'recipe-1', name: '糙米鸡蛋牛肉' },
            quantityG: 1974,
            packageCount: 21,
            packageSpecG: 94,
            packagePlan: [{ packageSpecG: 94, packageCount: 21 }],
            ingredientSourcePlan: 'WHOLESALE',
            cookingMethod: 'RAW',
            customRequirements: null,
            dailyIntakeG: 282,
          },
        ],
        pricingBreakdownSnapshot: null,
        trackingNumber: null,
        carrierCode: null,
        shippedAt: null,
        completedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        cancelledBy: null,
        paymentMethod: null,
        transactionId: null,
        paidAt: null,
        paymentStatus: null,
        createdAt: new Date('2026-04-12T10:00:00.000Z'),
        adminRemark: null,
      };

      const mockOrderService = {
        getOrderById: jest.fn().mockResolvedValue(order),
      };
      const mockPrisma = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dog-1',
            name: 'Star',
            breedId: 'breed-1',
            customBreedName: null,
            currentWeightKg: 4.5,
            gender: 'FEMALE',
          }),
        },
      };
      const mockDogBreedRepository = {
        findById: jest.fn().mockResolvedValue({ id: 'breed-1', name: '雪纳瑞（迷你）' }),
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        mockPrisma as any,
        mockDogBreedRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getOrderDetail('order-1');

      expect(result.code).toBe(0);
      expect(result.data?.items[0]).toMatchObject({
        dogId: 'dog-1',
        dog: {
          id: 'dog-1',
          name: 'Star',
          breedName: '雪纳瑞（迷你）',
          weightKg: 4.5,
          gender: 'FEMALE',
        },
      });
    });

    it('returns uploaded preparation photos in admin order detail for the miniapp staff path', async () => {
      const order = {
        id: 'order-1',
        customerId: 'customer-1',
        dogId: 'dog-1',
        addressId: null,
        address: null,
        status: 'IN_PRODUCTION',
        type: 'FRESH_FOOD',
        targetProductionDate: null,
        totalAmount: 128,
        amountProduct: 118,
        amountShipping: 10,
        amountTotal: 128,
        items: [
          {
            id: 'item-1',
            orderId: 'order-1',
            dogId: 'dog-1',
            recipeSnapshot: { id: 'recipe-1', name: '糙米鸡蛋牛肉' },
            quantityG: 1974,
            packageCount: 21,
            packageSpecG: 94,
            customRequirements: null,
            dailyIntakeG: 282,
          },
        ],
        pricingBreakdownSnapshot: null,
        trackingNumber: null,
        carrierCode: null,
        shippedAt: null,
        completedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        cancelledBy: null,
        paymentMethod: null,
        transactionId: null,
        paidAt: null,
        paymentStatus: null,
        createdAt: new Date('2026-04-12T10:00:00.000Z'),
        adminRemark: null,
      };

      const mockOrderService = {
        getOrderById: jest.fn().mockResolvedValue(order),
      };
      const mockPrisma = {
        dog: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
        packagingUnit: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'unit-1',
              photosRaw: ['https://cdn.example.com/raw-1.jpg'],
              updatedAt: new Date('2026-04-24T10:00:00.000Z'),
            },
          ]),
        },
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        mockPrisma as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const result = await controller.getOrderDetail('order-1');

      expect(result.code).toBe(0);
      expect(mockPrisma.packagingUnit.findMany).toHaveBeenCalledWith({
        where: {
          sourceOrderItemIds: {
            hasSome: ['item-1'],
          },
        },
        select: {
          id: true,
          photosRaw: true,
          updatedAt: true,
        },
        orderBy: {
          updatedAt: 'asc',
        },
      });
      expect(result.data?.productionPhotos).toEqual({
        unitId: 'unit-1',
        photos: ['https://cdn.example.com/raw-1.jpg'],
        uploadedAt: '2026-04-24T10:00:00.000Z',
      });
    });
  });

  describe('supplement DIY image management', () => {
    it('uploads supplement DIY images into the ingredient-diy-images folder', async () => {
      const mockCosService = {
        uploadImage: jest.fn().mockResolvedValue({
          url: 'https://cdn.example.com/ingredient-diy-images/1711111111-abcd1234.jpg',
          key: 'ingredient-diy-images/1711111111-abcd1234.jpg',
        }),
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockCosService as any,
      );

      const file = {
        originalname: 'vitamin-e.jpg',
        buffer: Buffer.from('image'),
      } as Express.Multer.File;

      const result = await controller.uploadIngredientDiyImage(file);

      expect(mockCosService.uploadImage).toHaveBeenCalledWith(
        file,
        'vitamin-e.jpg',
        'ingredient-diy-images',
      );
      expect(result.code).toBe(0);
      expect(result.data).toEqual({
        url: 'https://cdn.example.com/ingredient-diy-images/1711111111-abcd1234.jpg',
        key: 'ingredient-diy-images/1711111111-abcd1234.jpg',
      });
    });

    it('deletes supplement DIY images from COS by key', async () => {
      const mockCosService = {
        deleteImage: jest.fn().mockResolvedValue(undefined),
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockCosService as any,
      );

      const result = await controller.deleteIngredientDiyImage({
        key: 'ingredient-diy-images/1711111111-abcd1234.jpg',
      });

      expect(mockCosService.deleteImage).toHaveBeenCalledWith(
        'ingredient-diy-images/1711111111-abcd1234.jpg',
      );
      expect(result.code).toBe(0);
      expect(result.data).toEqual({ message: 'Image deleted successfully' });
    });

    it('uploads DIY sheet header background images to the dedicated COS folder', async () => {
      const mockCosService = {
        uploadImage: jest.fn().mockResolvedValue({
          url: 'https://cdn.example.com/diy-sheet-header-bg/1711111111-abcd1234.jpg',
          key: 'diy-sheet-header-bg/1711111111-abcd1234.jpg',
        }),
      };

      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockCosService as any,
      );

      const file = {
        originalname: 'diy-sheet-header.jpg',
        buffer: Buffer.from('image'),
      } as Express.Multer.File;

      const result = await controller.uploadDiySheetHeaderBg(file);

      expect(mockCosService.uploadImage).toHaveBeenCalledWith(
        file,
        'diy-sheet-header.jpg',
        'diy-sheet-header-bg',
      );
      expect(result.code).toBe(0);
      expect(result.data).toEqual({
        url: 'https://cdn.example.com/diy-sheet-header-bg/1711111111-abcd1234.jpg',
        key: 'diy-sheet-header-bg/1711111111-abcd1234.jpg',
      });
    });
  });

  describe('系列封面角标白名单（发布草稿，2026-11-08）', () => {
    const seriesRow = {
      id: 'series-1',
      name: '三文鱼',
      coverImageUrl: 'https://img.example.com/cover.jpg',
      coverTitle: null,
      sellingPoint: '鲜肉低敏',
      targetHealthTags: [],
      releaseDraft: null,
      releaseDraftUpdatedAt: null,
    };

    it('只返回白名单角标，并把旧词放进 hiddenBadges', async () => {
      const prisma = {
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue(seriesRow),
        },
        recipeSeriesCoverBadge: {
          findMany: jest.fn().mockResolvedValue([
            {
              healthTagId: 'tag-low-fat',
              sortOrder: 0,
              healthTag: { name: '低脂' },
            },
            {
              healthTagId: 'tag-chicken',
              sortOrder: 1,
              healthTag: { name: '含鸡胸' },
            },
            {
              healthTagId: 'tag-fresh',
              sortOrder: 2,
              healthTag: { name: '鲜肉现制' },
            },
          ]),
        },
        recipeSeriesTaxonomy: { findMany: jest.fn().mockResolvedValue([]) },
        recipeHealthTag: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'tag-low-fat', name: '低脂' }]),
        },
      };
      const controller = buildController({ prisma });

      const result = await controller.getSeriesCoverBadges('series-1');

      expect(result.data).toEqual({
        seriesId: 'series-1',
        badges: [{ healthTagId: 'tag-low-fat', name: '低脂', sortOrder: 0 }],
        hiddenBadges: ['含鸡胸', '鲜肉现制'],
      });
    });

    it('保存时拒绝白名单外的词，且不写库', async () => {
      const prisma = {
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue(seriesRow),
          update: jest.fn(),
        },
        recipeHealthTag: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'tag-chicken', name: '含鸡胸' }]),
        },
        $transaction: jest.fn(),
      };
      const controller = buildController({ prisma });

      const result = await controller.setSeriesCoverBadges(
        'series-1',
        { healthTagIds: ['tag-chicken'] },
        { userId: 'staff-1', role: 'STAFF' } as any,
      );

      expect(result.code).toBe(400);
      expect(result.message).toContain('含鸡胸');
      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
    });

    it('保存白名单内的词会写进发布草稿，而不是直接改线上角标', async () => {
      const update = jest.fn(async ({ data }: any) => data);
      const updateMany = jest.fn(async ({ data }: any) => ({ count: 1, data }));
      const prisma = {
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue(seriesRow),
          update,
          updateMany,
        },
        recipeSeriesCoverBadge: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeSeriesTaxonomy: { findMany: jest.fn().mockResolvedValue([]) },
        recipeHealthTag: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'tag-low-fat', name: '低脂' }]),
        },
        $transaction: jest.fn(),
      };
      const controller = buildController({ prisma });

      const result = await controller.setSeriesCoverBadges(
        'series-1',
        { healthTagIds: ['tag-low-fat'] },
        { userId: 'staff-1', role: 'STAFF' } as any,
      );

      expect(result.code).toBe(0);
      const data = updateMany.mock.calls.at(-1)?.[0].data;
      expect(data.releaseDraft.badgeHealthTagIds).toEqual(['tag-low-fat']);
      expect(data.releaseDraft.touched).toContain('coverBadges');
      expect(update).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('admin order cancel-preview and unified cancel (Task 3)', () => {
    it('protects cancel-preview and cancel endpoints with AdminGuard (blocks STAFF)', () => {
      const { AdminGuard } = require('../../../src/interfaces/guards/role.guard');
      const previewGuards = Reflect.getMetadata(
        '__guards__',
        AdminController.prototype.getOrderCancelPreview,
      );
      const cancelGuards = Reflect.getMetadata(
        '__guards__',
        AdminController.prototype.cancelOrder,
      );
      expect(previewGuards).toContain(AdminGuard);
      expect(cancelGuards).toContain(AdminGuard);
    });

    it('passes real req.user.userId as actorId (never null) to orderService.adminCancelOrder', async () => {
      const mockOrderService = {
        adminCancelOrder: jest.fn().mockResolvedValue({
          orderId: 'order-1',
          outcome: 'CANCELLED',
          status: 'CANCELLED',
          refundedAmount: 0,
          message: '订单已取消',
        }),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await controller.cancelOrder(
        'order-1',
        { reason: '下错狗狗' } as any,
        { userId: 'admin-99', role: 'ADMIN' } as any,
      );

      expect(res.code).toBe(0);
      expect(mockOrderService.adminCancelOrder).toHaveBeenCalledWith(
        'order-1',
        { reason: '下错狗狗' },
        'admin-99',
        expect.any(Object),
      );
    });

    it('Review #11: protects confirm-payment and confirm-offline-payment with AuthGuard + AdminGuard and passes real actorId', async () => {
      const { AdminGuard } = require('../../../src/interfaces/guards/role.guard');
      const { AuthGuard } = require('../../../src/interfaces/auth/auth.guard');
      const confirmGuards = Reflect.getMetadata(
        '__guards__',
        AdminController.prototype.confirmPayment,
      );
      const confirmOfflineGuards = Reflect.getMetadata(
        '__guards__',
        AdminController.prototype.confirmOfflinePayment,
      );
      expect(confirmGuards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
      expect(confirmOfflineGuards).toEqual(
        expect.arrayContaining([AuthGuard, AdminGuard]),
      );

      const mockOrder = {
        id: 'order-1',
        customerId: 'c1',
        dogId: 'd1',
        addressId: 'a1',
        status: 'PAID',
        type: 'FRESH_FOOD',
        amountProduct: 100,
        amountShipping: 0,
        amountTotal: 100,
        items: [],
        createdAt: new Date('2026-12-15T00:00:00Z'),
      };
      const mockOrderService = {
        confirmPaymentAdmin: jest.fn().mockResolvedValue(mockOrder),
        confirmOfflinePayment: jest.fn().mockResolvedValue(mockOrder),
      };
      const controller = new AdminController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        mockOrderService as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await controller.confirmPayment('order-1', { userId: 'admin-77', role: 'ADMIN' } as any);
      expect(mockOrderService.confirmPaymentAdmin).toHaveBeenCalledWith('order-1', 'admin-77');

      await controller.confirmOfflinePayment(
        'order-1',
        { actualAmount: 100 },
        { userId: 'admin-77', role: 'ADMIN' } as any,
      );
      expect(mockOrderService.confirmOfflinePayment).toHaveBeenCalledWith(
        'order-1',
        'admin-77',
        100,
      );
    });
  });

  describe('transferDogOwner', () => {
    it('is guarded by AuthGuard and AdminGuard and transfers only that dog and its own orders/recipes', async () => {
      const methodGuards = Reflect.getMetadata(
        '__guards__',
        AdminController.prototype.transferDogOwner,
      );
      expect(methodGuards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));

      const tx = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({ id: 'dog-dudu', ownerId: 'admin-1' }),
          update: jest.fn().mockResolvedValue({ id: 'dog-dudu', ownerId: 'guest-taomin' }),
        },
        user: {
          findUnique: jest.fn().mockResolvedValue({ id: 'guest-taomin' }),
        },
        order: {
          updateMany: jest.fn().mockResolvedValue({ count: 5 }),
        },
        customRecipeOrder: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        recipe: {
          updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
      };
      const prisma = {
        $transaction: jest.fn((cb: any) => cb(tx)),
      };
      const controller = buildController({ prisma });

      const res = await controller.transferDogOwner('dog-dudu', {
        targetOwnerId: 'guest-taomin',
      });

      expect(tx.dog.update).toHaveBeenCalledWith({
        where: { id: 'dog-dudu' },
        data: { ownerId: 'guest-taomin' },
      });
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: { dogId: 'dog-dudu', customerId: 'admin-1' },
        data: { customerId: 'guest-taomin' },
      });
      expect(tx.customRecipeOrder.updateMany).toHaveBeenCalledWith({
        where: { dogId: 'dog-dudu', customerId: 'admin-1' },
        data: { customerId: 'guest-taomin' },
      });
      expect(tx.recipe.updateMany).toHaveBeenCalledWith({
        where: { customerDogId: 'dog-dudu', customerOwnerId: 'admin-1' },
        data: { customerOwnerId: 'guest-taomin' },
      });
      expect(res.data).toEqual({
        dogId: 'dog-dudu',
        oldOwnerId: 'admin-1',
        targetOwnerId: 'guest-taomin',
        transferredOrdersCount: 5,
        transferredCustomOrdersCount: 0,
        transferredRecipesCount: 2,
      });
    });

    it('rejects empty targetOwnerId', async () => {
      const controller = buildController();
      await expect(
        controller.transferDogOwner('dog-dudu', { targetOwnerId: '  ' }),
      ).rejects.toThrow('targetOwnerId 不能为空');
    });
  });
});
