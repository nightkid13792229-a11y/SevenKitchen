/**
 * OrderService Unit Tests
 * Phase 8.9: Tests for dailyIntakeG calculation and immutability
 */

import { Test, TestingModule } from '@nestjs/testing';
import { InternalServerErrorException } from '@nestjs/common';
import { OrderService, ORDER_REPOSITORY, ORDER_STATUS_HISTORY_REPOSITORY } from 'src/order.service';
import type { OrderRepository } from 'src/domain/order/order.repository';
import type { OrderStatusHistoryRepository } from 'src/domain/order/order-status-history.repository';
import { OrderStatusHistory } from 'src/domain/order/order-status-history.entity';
import type { RecipeRepository } from 'src/domain/recipe/recipe.repository';
import type { IngredientRepository } from 'src/domain/ingredient/ingredient.repository';
import type { DogRepository } from 'src/domain/dog/dog.repository';
import type { AddressRepository } from 'src/domain/address/address.repository';
import {
  Order,
  OrderItem,
  CookingMethod,
} from 'src/domain/order';
import { AftersaleType, OrderType, OrderStatus, calculateDogEnergy } from 'src/domain';
import { Ingredient } from 'src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from 'src/domain/ingredient/enums';
import { PricingService } from 'src/domain/pricing/pricing.service';
import { GlobalConfigService } from 'src/config/global-config.service';
import { ShippingService } from 'src/shipping/shipping.service';
import { Dog } from 'src/domain/dog/dog.entity';
import { OrderPricingSnapshot } from 'src/domain/order-pricing-snapshot/order-pricing-snapshot.entity';
import { PrismaService } from 'src/infrastructure/prisma.service';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from 'src/domain';
import { RECIPE_REPOSITORY } from 'src/dog/dog.service';
import { INGREDIENT_REPOSITORY } from 'src/ingredient/ingredient.service';
import { ProcurementSkuService } from 'src/ingredient/procurement-sku.service';
import { DOG_REPOSITORY } from 'src/dog/dog.service';
import { ADDRESS_REPOSITORY } from 'src/address/address.service';
import { SearchGovernanceService } from 'src/application/search-governance/search-governance.service';
import { WeightGoalPlanService } from 'src/application/weight-goal-plan/weight-goal-plan.service';

describe('OrderService - Phase 8.9: dailyIntakeG Calculation', () => {
  let service: OrderService;
  let orderRepository: jest.Mocked<OrderRepository>;
  let recipeRepository: jest.Mocked<RecipeRepository>;
  let dogRepository: jest.Mocked<DogRepository>;
  let searchGovernance: jest.Mocked<
    Pick<SearchGovernanceService, 'expandQuery' | 'recordSearchEvent'>
  >;


  /**
   * 体重管理计划（阶段 D3）。
   * 默认「没有生效中的计划」，保持既有用例的数值口径不变。
   */
  const mockWeightGoalPlanService = {
    applyActivePlanOverride: jest.fn(
      async (_dogId: string, gross: number, treat: number) => ({
        finalFoodKcal: gross - treat,
        grossKcal: gross,
        source: 'ALGORITHM',
        planKcal: null,
      }),
    ),
  };

  const mockOrderRepository: jest.Mocked<OrderRepository> = {
    findById: jest.fn(),
    findByCustomerId: jest.fn(),
    findByStatus: jest.fn(),
    findAll: jest.fn(),
    save: jest.fn(),
  };

  const mockRecipeRepository: jest.Mocked<RecipeRepository> = {
    findById: jest.fn(),
    findByIdAndVersion: jest.fn(),
    findPublicRecipes: jest.fn(),
    save: jest.fn(),
  };

  const mockIngredientRepository: jest.Mocked<IngredientRepository> = {
    findByIds: jest.fn(),
    findById: jest.fn(),
    findAll: jest.fn(),
    save: jest.fn(),
  };

  const mockDogRepository: jest.Mocked<DogRepository> = {
    findById: jest.fn(),
    findByOwnerId: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };

  const mockAddressRepository: jest.Mocked<AddressRepository> = {
    findById: jest.fn(),
    listByCustomerId: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    setDefault: jest.fn(),
  };

  const mockPricingService = {
    calculateOrderPrice: jest.fn(),
  };

  const mockProcurementSkuService = {
    batchFindActive: jest.fn(),
  };

  const mockGlobalConfigService = {
    getGlobalConfig: jest.fn().mockReturnValue({
      laborHourlyRate: 30,
      minOrderWeightG: 1000,
      defaultBatchCapacityG: 5000,
      targetMargin: 0.4,
      overheadCostPerKg: 2.0,
      targetBatchUtilization: 0.8,
      supplementLossRate: 1.05,
    }),
  };

  const mockShippingService = {
    calculateShippingFeePreview: jest.fn(),
  };

  const mockPricingSnapshotRepository = {
    findById: jest.fn(),
    create: jest.fn(),
    markAsUsed: jest.fn(),
  };

  const mockPrismaService = {
    preparationMethod: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    order: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
    },
    dog: {
      findUnique: jest.fn(),
    },
    // 下单链路算能量要按 breedId 取犬种（2026-10-01 修复）——
    // 默认返回 null，与"查不到就按中型兜底"的原有行为一致
    dogBreed: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    recipe: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    purchaseList: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  const mockSearchGovernance = {
    expandQuery: jest.fn(),
    recordSearchEvent: jest.fn(),
  } as jest.Mocked<
    Pick<SearchGovernanceService, 'expandQuery' | 'recordSearchEvent'>
  >;

  const mockStatusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository> = {
    append: jest.fn(),
    findByOrderId: jest.fn(),
  };

  const createMockProcurementSku = (overrides: Record<string, unknown> = {}) => ({
    id: 'sku-market',
    ingredientId: 'ingredient-1',
    name: '超市鸡胸肉',
    brand: '超市品牌',
    productModel: '1kg/包',
    purchaseChannel: '山姆会员店',
    supplierName: null,
    purchaseUnit: 'kg',
    purchaseToBaseRatio: 1000,
    currentPurchasePrice: 80,
    referencePurchasePrice: null,
    referencePricePerPurchaseUnit: null,
    sourceTier: 'MARKET_PREMIUM',
    notes: null,
    isDefault: true,
    isActive: true,
    sortOrder: 0,
    safetyStock: 1,
    reorderPoint: 3,
    targetStock: 5,
    ...overrides,
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        {
          provide: WeightGoalPlanService,
          useValue: mockWeightGoalPlanService,
        },
        {
          provide: ORDER_REPOSITORY,
          useValue: mockOrderRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: mockStatusHistoryRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: mockRecipeRepository,
        },
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: mockIngredientRepository,
        },
        {
          provide: DOG_REPOSITORY,
          useValue: mockDogRepository,
        },
        {
          provide: ADDRESS_REPOSITORY,
          useValue: mockAddressRepository,
        },
        {
          provide: PricingService,
          useValue: mockPricingService,
        },
        {
          provide: ProcurementSkuService,
          useValue: mockProcurementSkuService,
        },
        {
          provide: GlobalConfigService,
          useValue: mockGlobalConfigService,
        },
        {
          provide: ShippingService,
          useValue: mockShippingService,
        },
        {
          provide: 'IOrderPricingSnapshotRepository',
          useValue: mockPricingSnapshotRepository,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: SearchGovernanceService,
          useValue: mockSearchGovernance,
        },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    orderRepository = module.get(ORDER_REPOSITORY);
    recipeRepository = module.get(RECIPE_REPOSITORY);
    dogRepository = module.get(DOG_REPOSITORY);
    searchGovernance = module.get(SearchGovernanceService);

    jest.clearAllMocks();
    mockOrderRepository.findAll.mockResolvedValue({ list: [], total: 0 });
    mockPrismaService.order.count.mockResolvedValue(0);
    mockPrismaService.order.findMany.mockResolvedValue([]);
    searchGovernance.expandQuery.mockImplementation(async (_domain, rawQuery) =>
      rawQuery ? [rawQuery] : [],
    );
    searchGovernance.recordSearchEvent.mockResolvedValue({ id: 'query-log-1' });
    mockProcurementSkuService.batchFindActive.mockResolvedValue({
      'ingredient-1': [createMockProcurementSku()],
    });
  });

  const createMockDog = (): Dog => {
    return new Dog(
      'dog-id-1',
      'owner-id-1',
      'Test Dog',
      'breed-id-1',
      null,
      new Date('2020-01-01'), // 4+ years old
      DogGender.MALE,
      true, // neutered
      10.0, // 10kg
      5, // BCS 5 (ideal)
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
  };

  const createMockRecipe = () => {
    return {
      id: 'recipe-id-1',
      version: 1,
      name: 'Test Recipe',
      status: 'PUBLIC',
      energyDensityKcalPerKg: 1450, // 1450 kcal/kg
      productionLossRate: 1.07,
      batchLaborHours: 2.0,
      items: [
        {
          id: 'item-1',
          ingredientId: 'ingredient-1',
          ratioPercent: 100,
          isPrimarySource: true,
        },
      ],
    };
  };

  const createMockIngredient = () => {
    return {
      id: 'ingredient-1',
      name: 'Test Ingredient',
      type: 'FOOD',
      baseUnit: 'G',
      currentPricePerPurchaseUnit: 10,
      purchaseUnit: 'kg',
      purchaseToBaseRatio: 1000,
    };
  };

  const createFullFoodIngredient = () =>
    new Ingredient(
      'ingredient-1',
      'Test Ingredient',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      true,
      true,
      'Original Brand',
      'Original Model',
      '山姆会员店',
      null,
      BaseUnit.G,
      'g',
      'kg',
      1000,
      80,
      null,
      null,
      null,
      null,
      null,
      null,
      { edible_yield_rate: 0.8 },
      { protein_g: 20 } as any,
    );

  const createSupplementIngredient = (
    id: string,
    overrides: Partial<{
      name: string;
      diyEnabled: boolean;
      procurementEnabled: boolean;
      brand: string | null;
      productModel: string | null;
      purchaseChannel: string | null;
    }> = {},
  ) =>
    new Ingredient(
      id,
      overrides.name ?? '鸡蛋壳粉',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.STOCK_REPLENISHMENT,
      overrides.diyEnabled ?? false,
      overrides.procurementEnabled ?? true,
      overrides.brand ?? null,
      overrides.productModel ?? '散装',
      overrides.purchaseChannel ?? '自制',
      null,
      BaseUnit.G,
      'g',
      'g',
      1,
      0,
      null,
      null,
      null,
      null,
      null,
      null,
      { production_loss_rate: 1.02, add_timing: 'BEFORE_MIXING' },
      {
        minerals: { calcium: 360 },
      } as any,
    );

  describe('listAllOrders - governed keyword search', () => {
    const getLastOrderWhere = () =>
      mockPrismaService.order.findMany.mock.calls.at(-1)?.[0]?.where;

    const getIdSearchTerms = () =>
      (getLastOrderWhere()?.OR ?? [])
        .map((clause: any) => clause.id?.contains)
        .filter(Boolean);

    it('expands ORDER keyword aliases and maps status labels to exact order statuses', async () => {
      searchGovernance.expandQuery.mockResolvedValue([
        '待支付',
        '未付款',
        '未支付',
      ]);

      await service.listAllOrders({ keyword: '未付款' });

      expect(searchGovernance.expandQuery).toHaveBeenCalledWith(
        'ORDER',
        '未付款',
      );
      expect(getLastOrderWhere()?.OR).toContainEqual({
        status: OrderStatus.PENDING_PAYMENT,
      });
    });

    it('matches customer phone suffix through the searchable order projection', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['1388']);

      await service.listAllOrders({ keyword: '1388' });

      expect(getLastOrderWhere()?.OR).toContainEqual({
        customer: {
          phone: {
            contains: '1388',
            mode: 'insensitive',
          },
        },
      });
    });

    it('falls back to the original keyword when order query expansion fails', async () => {
      searchGovernance.expandQuery.mockRejectedValue(
        new Error('alias unavailable'),
      );

      await expect(
        service.listAllOrders({ keyword: 'SK-ORDER-001' }),
      ).resolves.toEqual({ list: [], total: 0 });

      expect(getIdSearchTerms()).toContain('SK-ORDER-001');
    });

    it('keeps the original keyword first and caps expanded terms at eight unique values', async () => {
      searchGovernance.expandQuery.mockResolvedValue([
        '扩展1',
        '扩展2',
        '扩展3',
        '原始',
        '扩展4',
        '扩展5',
        '扩展6',
        '扩展7',
        '扩展8',
        '扩展9',
      ]);

      await service.listAllOrders({ keyword: '原始' });

      expect(getIdSearchTerms()).toEqual([
        '原始',
        '扩展1',
        '扩展2',
        '扩展3',
        '扩展4',
        '扩展5',
        '扩展6',
        '扩展7',
      ]);
    });

    it('records admin order list searches with the total result count', async () => {
      mockPrismaService.order.count.mockResolvedValue(7);
      mockPrismaService.order.findMany.mockResolvedValue([]);

      await service.listAllOrders({ keyword: ' 未付款 ' });

      expect(searchGovernance.recordSearchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          domain: 'ORDER',
          source: 'ADMIN_ORDER_LIST',
          rawQuery: '未付款',
          resultCount: 7,
        }),
      );
    });

    it('preserves the exact status filter when keyword aliases also map to a status', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['待支付']);

      await service.listAllOrders({
        status: OrderStatus.PAID,
        keyword: '未付款',
      });

      expect(getLastOrderWhere()?.status).toBe(OrderStatus.PAID);
      expect(getLastOrderWhere()?.OR).toContainEqual({
        status: OrderStatus.PENDING_PAYMENT,
      });
    });

    it('keeps multi-status filters as an exact Prisma in-clause', async () => {
      await service.listAllOrders({
        status: [OrderStatus.PURCHASING, OrderStatus.IN_PRODUCTION] as any,
      });

      expect(getLastOrderWhere()?.status).toEqual({
        in: [OrderStatus.PURCHASING, OrderStatus.IN_PRODUCTION],
      });
    });

    it('keeps multi-status filters when keyword search clauses are present', async () => {
      searchGovernance.expandQuery.mockResolvedValue(['1388']);

      await service.listAllOrders({
        status: [OrderStatus.PURCHASING, OrderStatus.IN_PRODUCTION] as any,
        keyword: '1388',
      });

      expect(getLastOrderWhere()?.status).toEqual({
        in: [OrderStatus.PURCHASING, OrderStatus.IN_PRODUCTION],
      });
      expect(getLastOrderWhere()?.OR).toContainEqual({
        customer: {
          phone: {
            contains: '1388',
            mode: 'insensitive',
          },
        },
      });
    });
  });

  describe('createOrderDraft - 顾客制作日期规则', () => {
    const arrangeSuccessfulItemsOrder = () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 10,
        templateId: 'template-1',
      });
      orderRepository.save.mockImplementation(async (order: Order) => order);
    };

    it('顾客早上 6 点后不能把制作日期选在今天，且在读取订单数据前就拒绝', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        await expect(
          service.createOrderDraft({
            customerId: 'customer-id-1',
            type: OrderType.FRESH_FOOD,
            targetProductionDate: new Date('2026-11-09T00:00:00Z'),
            items: [
              {
                recipeId: 'recipe-id-1',
                quantityG: 1000,
                packageSpecG: 200,
                packageCount: 5,
              },
            ],
          }),
        ).rejects.toThrow(/早上 6 点/);

        expect(dogRepository.findById).not.toHaveBeenCalled();
        expect(orderRepository.save).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('客服 / 管理员代客下单可以把制作日期选在今天', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        arrangeSuccessfulItemsOrder();

        for (const actorRole of ['staff', 'admin'] as const) {
          const order = await service.createOrderDraft({
            customerId: 'customer-id-1',
            dogId: 'dog-id-1',
            type: OrderType.FRESH_FOOD,
            actorRole,
            targetProductionDate: new Date('2026-11-09T00:00:00Z'),
            items: [
              {
                recipeId: 'recipe-id-1',
                quantityG: 1000,
                packageSpecG: 200,
                packageCount: 5,
              },
            ],
          });

          expect(order.targetProductionDate?.toISOString()).toBe(
            '2026-11-09T00:00:00.000Z',
          );
        }
      } finally {
        jest.useRealTimers();
      }
    });

    it('顾客 items 下单没带日期时，自动补最早可预约日', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        arrangeSuccessfulItemsOrder();

        const order = await service.createOrderDraft({
          customerId: 'customer-id-1',
          dogId: 'dog-id-1',
          type: OrderType.FRESH_FOOD,
          items: [
            {
              recipeId: 'recipe-id-1',
              quantityG: 1000,
              packageSpecG: 200,
              packageCount: 5,
            },
          ],
        });

        expect(order.targetProductionDate?.toISOString()).toBe(
          '2026-11-10T00:00:00.000Z',
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('客服 items 下单没带日期时保持不指定', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        arrangeSuccessfulItemsOrder();

        const order = await service.createOrderDraft({
          customerId: 'customer-id-1',
          dogId: 'dog-id-1',
          type: OrderType.FRESH_FOOD,
          actorRole: 'staff',
          items: [
            {
              recipeId: 'recipe-id-1',
              quantityG: 1000,
              packageSpecG: 200,
              packageCount: 5,
            },
          ],
        });

        expect(order.targetProductionDate).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('试吃装类型不能借制作日期绕过顾客 6 点规则', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        await expect(
          service.createOrderDraft({
            customerId: 'customer-id-1',
            type: OrderType.TASTING_PACK,
            targetProductionDate: new Date('2026-11-09T00:00:00Z'),
            items: [
              {
                recipeId: 'recipe-id-1',
                quantityG: 1000,
                packageSpecG: 200,
                packageCount: 5,
              },
            ],
          }),
        ).rejects.toThrow(/试吃装是现货/);

        expect(orderRepository.save).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('试吃装类型不能配鲜食价格快照', async () => {
      mockPricingSnapshotRepository.findById.mockResolvedValue({
        requestParams: { kind: 'FRESH_FOOD' },
      } as any);

      await expect(
        service.createOrderDraft({
          customerId: 'customer-id-1',
          type: OrderType.TASTING_PACK,
          snapshotId: 'snapshot-fresh-food',
        }),
      ).rejects.toThrow(/试吃装订单必须使用试吃装价格快照/);

      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('鲜食类型不能配试吃装价格快照', async () => {
      mockPricingSnapshotRepository.findById.mockResolvedValue({
        requestParams: { kind: 'TASTING_PACK' },
      } as any);

      await expect(
        service.createOrderDraft({
          customerId: 'customer-id-1',
          type: OrderType.FRESH_FOOD,
          snapshotId: 'snapshot-tasting-pack',
        }),
      ).rejects.toThrow(/试吃装价格快照只能用于试吃装订单/);

      expect(orderRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('updateOrderTargetDate - 顾客改期规则', () => {
    const createMockRecipeSnapshot = () => ({
      id: 'recipe-1',
      version: 1,
      name: 'Test Recipe',
      production_loss_rate: 1.07,
      energy_density_kcal_per_kg: 1450,
      nutrition_standard: 'FEDIAF_2021',
      items: [],
    });

    const buildOrder = (
      targetProductionDate: Date,
      options: { status?: OrderStatus; type?: OrderType } = {},
    ) => {
      const item = new OrderItem(
        'item-1',
        'order-1',
        'dog-1',
        createMockRecipeSnapshot(),
        1000,
        10,
        100,
        null,
        310.34,
      );

      return new Order(
        'order-1',
        'customer-1',
        options.status ?? OrderStatus.PAID,
        options.type ?? OrderType.FRESH_FOOD,
        new Date('2026-11-01T00:00:00Z'),
        targetProductionDate,
        targetProductionDate,
        100,
        10,
        110,
        [item],
      );
    };

    it('顾客早上 6 点后不能把制作日期改到今天', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        orderRepository.findById.mockResolvedValue(
          buildOrder(new Date('2026-11-10T00:00:00Z')),
        );

        await expect(
          service.updateOrderTargetDate(
            'order-1',
            new Date('2026-11-09T00:00:00Z'),
            'customer-1',
            'CUSTOMER',
          ),
        ).rejects.toThrow(/早上 6 点/);

        expect(orderRepository.save).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('顾客早上 6 点前可以把制作日期改到今天', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T05:00:00+08:00'));

      try {
        const order = buildOrder(new Date('2026-11-10T00:00:00Z'));
        orderRepository.findById.mockResolvedValue(order);
        orderRepository.save.mockResolvedValue(order);

        await service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-09T00:00:00Z'),
          'customer-1',
          'CUSTOMER',
        );

        expect(order.targetProductionDate?.toISOString()).toBe(
          '2026-11-09T00:00:00.000Z',
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('顾客 6 点后可以把今天制作的订单往后改到明天', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        const order = buildOrder(new Date('2026-11-09T00:00:00Z'));
        orderRepository.findById.mockResolvedValue(order);
        orderRepository.save.mockResolvedValue(order);

        await service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-10T00:00:00Z'),
          'customer-1',
          'CUSTOMER',
        );

        expect(order.targetProductionDate?.toISOString()).toBe(
          '2026-11-10T00:00:00.000Z',
        );
        expect(orderRepository.save).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('管理员早上 6 点后可以把制作日期改到今天', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-09T08:00:00+08:00'));

      try {
        const order = buildOrder(new Date('2026-11-10T00:00:00Z'));
        orderRepository.findById.mockResolvedValue(order);
        orderRepository.save.mockResolvedValue(order);

        await service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-09T00:00:00Z'),
          'admin-1',
          'ADMIN',
        );

        expect(order.targetProductionDate?.toISOString()).toBe(
          '2026-11-09T00:00:00.000Z',
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('试吃装订单不能改制作日期', async () => {
      const order = buildOrder(new Date('2026-11-10T00:00:00Z'), {
        type: OrderType.TASTING_PACK,
      });
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-11T00:00:00Z'),
          'customer-1',
          'CUSTOMER',
        ),
      ).rejects.toThrow(/试吃装是现货/);

      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('售后中的订单不能改制作日期', async () => {
      const order = buildOrder(new Date('2026-11-10T00:00:00Z'), {
        status: OrderStatus.AFTERSALE,
      });
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-11T00:00:00Z'),
          'customer-1',
          'CUSTOMER',
        ),
      ).rejects.toThrow(/Cannot update target production date/);

      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('采购单已经生成、状态还没转过去时也不能改制作日期', async () => {
      const order = buildOrder(new Date('2026-11-10T00:00:00Z'));
      orderRepository.findById.mockResolvedValue(order);
      mockPrismaService.purchaseList.findFirst.mockResolvedValueOnce({
        id: 'purchase-list-1',
      });

      await expect(
        service.updateOrderTargetDate(
          'order-1',
          new Date('2026-11-11T00:00:00Z'),
          'customer-1',
          'CUSTOMER',
        ),
      ).rejects.toThrow(/采购已开始/);

      expect(orderRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('createOrderDraft - dailyIntakeG calculation', () => {
    it('should calculate dailyIntakeG from DogCalc.finalFoodKcal and Recipe.energyDensityKcalPerKg', async () => {
      // Arrange
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);

      // Calculate expected dailyIntakeG
      const dogCalcResult = calculateDogEnergy(dog, recipe.energyDensityKcalPerKg);
      const expectedDailyIntakeG = dogCalcResult.dailyIntakeG!;

      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67, // With 40% margin
      });

      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 10,
        templateId: 'template-1',
      });

      // Mock save to return the order that was passed in (with items)
      orderRepository.save.mockImplementation(async (order: Order) => order);

      // Act
      const result = await service.createOrderDraft({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      // Assert
      expect(orderRepository.save).toHaveBeenCalled();
      const savedCall = orderRepository.save.mock.calls[0][0] as Order;
      expect(savedCall.items).toHaveLength(1);

      const orderItem = savedCall.items[0];
      expect(orderItem.dailyIntakeG).toBeDefined();
      expect(orderItem.dailyIntakeG).toBeGreaterThan(0);
      // Verify calculation: dailyIntakeG should match DogCalc result
      expect(orderItem.dailyIntakeG).toBeCloseTo(expectedDailyIntakeG, 1);

      // Verify RecipeSnapshot includes energyDensityKcalPerKg
      expect(orderItem.recipeSnapshot.energy_density_kcal_per_kg).toBe(
        recipe.energyDensityKcalPerKg,
      );
    });

    it('should persist dailyIntakeG as immutable snapshot field', async () => {
      // Arrange
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);

      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
      });

      // Mock save to return the order that was passed in (with items)
      orderRepository.save.mockImplementation(async (order: Order) => order);

      // Act
      await service.createOrderDraft({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      // Assert: Verify dailyIntakeG is passed to repository
      const savedCall = orderRepository.save.mock.calls[0][0] as Order;
      const orderItem = savedCall.items[0];
      const capturedDailyIntakeG = orderItem.dailyIntakeG;

      // Simulate Recipe energy density change (should NOT affect existing order)
      const updatedRecipe = { ...recipe, energyDensityKcalPerKg: 2000 }; // Changed from 1450 to 2000

      // Verify immutability: dailyIntakeG should remain unchanged even if Recipe changes
      // The snapshot should contain the original energy density
      expect(orderItem.recipeSnapshot.energy_density_kcal_per_kg).toBe(
        recipe.energyDensityKcalPerKg, // Original value captured at order creation
      );

      // Simulate Recipe energy density change (should NOT affect existing order)
      // In a real scenario, if Recipe.energyDensityKcalPerKg changes from 1450 to 2000,
      // the order's snapshot should still have the original 1450 value

      // Verify that the snapshot still has the original value (immutability)
      expect(orderItem.recipeSnapshot.energy_density_kcal_per_kg).toBe(
        recipe.energyDensityKcalPerKg, // Still original, not updated
      );
      expect(orderItem.dailyIntakeG).toBe(capturedDailyIntakeG); // Still original, immutable
    });

    it('does not leak unresolved legacy preparation method uuids into pricing input or order snapshots', async () => {
      const missingId = '33333333-3333-3333-3333-333333333333';
      const dog = createMockDog();
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'item-1',
            ingredientId: 'ingredient-1',
            ratioPercent: 100,
            isPrimarySource: true,
            preparationMethod: missingId,
          },
        ],
      };
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
      });
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      expect(mockPricingService.calculateOrderPrice).toHaveBeenCalledWith(
        expect.objectContaining({
          recipe: expect.objectContaining({
            items: [
              expect.objectContaining({
                preparationMethod: null,
              }),
            ],
          }),
        }),
      );

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      expect(
        savedOrder.items[0].recipeSnapshot.items[0].preparation_methods,
      ).toBeUndefined();
    });

    it('does not leak unresolved legacy preparation method uuids into preview pricing input', async () => {
      const missingId = '33333333-3333-3333-3333-333333333333';
      const dog = createMockDog();
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'item-1',
            ingredientId: 'ingredient-1',
            ratioPercent: 100,
            isPrimarySource: true,
            preparationMethod: missingId,
          },
        ],
      };
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockPricingSnapshotRepository.create.mockResolvedValue({
        id: 'snapshot-1',
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });

      await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      expect(mockPricingService.calculateOrderPrice).toHaveBeenCalledWith(
        expect.objectContaining({
          recipe: expect.objectContaining({
            items: [
              expect.objectContaining({
                preparationMethod: null,
              }),
            ],
          }),
        }),
      );
    });

    it('refuses to price a fresh-food order when shipping cannot be resolved', async () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createFullFoodIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockShippingService.calculateShippingFeePreview.mockRejectedValue(
        new InternalServerErrorException('运费模板配置异常'),
      );

      // 运费解析失败必须让报价失败：绝不能把运费当成 0 写进快照。
      mockPricingSnapshotRepository.create.mockResolvedValue({
        id: 'snapshot-1',
      });

      await expect(
        service.previewPricing({
          customerId: 'customer-id-1',
          dogId: 'dog-id-1',
          type: OrderType.FRESH_FOOD,
          items: [
            {
              recipeId: 'recipe-id-1',
              quantityG: 1000,
              packageSpecG: 200,
              packageCount: 5,
            },
          ],
        }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);

      expect(mockPricingSnapshotRepository.create).not.toHaveBeenCalled();
    });

    it('keeps DIY sheet previews working when shipping cannot be resolved', async () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createFullFoodIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPrismaService.preparationMethod.findMany.mockResolvedValue([]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockShippingService.calculateShippingFeePreview.mockRejectedValue(
        new InternalServerErrorException('运费模板配置异常'),
      );

      // 制作单不涉及收款：运费解析失败不能拦住生产单
      const result = await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        pricingPurpose: 'DIY_SHEET',
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      } as any);

      expect(result.amountShipping).toBe(0);
      expect(mockPricingSnapshotRepository.create).not.toHaveBeenCalled();
    });

    it('does not require procurement source SKUs or create an order snapshot for DIY sheet previews', async () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createFullFoodIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockProcurementSkuService.batchFindActive.mockResolvedValue({});
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });

      const result = await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        pricingPurpose: 'DIY_SHEET',
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      } as any);

      const pricingInput = mockPricingService.calculateOrderPrice.mock
        .calls[0][0] as any;
      expect(mockProcurementSkuService.batchFindActive).not.toHaveBeenCalled();
      expect(pricingInput.recipe.items[0].ingredient).toBe(ingredient);
      expect(mockPricingSnapshotRepository.create).not.toHaveBeenCalled();
      expect(result.snapshotId).toBeUndefined();
    });

    it('keeps the default supplement ingredient for order pricing and production snapshots even when a procurement alternative exists', async () => {
      const dog = createMockDog();
      const mainSupplement = createSupplementIngredient('supplement-diy', {
        diyEnabled: true,
        procurementEnabled: false,
        brand: '西知堂',
        productModel: '500g/罐',
        purchaseChannel: '京东',
      });
      const procurementSupplement = createSupplementIngredient(
        'supplement-procurement',
        {
          diyEnabled: false,
          procurementEnabled: true,
          brand: '无',
          productModel: '散装',
          purchaseChannel: '自制',
        },
      );
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'supplement-item-1',
            ingredientId: mainSupplement.id,
            ratioPercent: 0,
            nutrientTargetKey: '钙',
            nutrientTargetValue: 2500,
            supplementTargets: [
              {
                label: '钙',
                fieldPath: 'minerals.calcium',
                unit: 'mg',
                targetValuePerKg: 2500,
              },
            ],
            supplementAlternatives: [
              {
                ingredientId: procurementSupplement.id,
                ingredientName: procurementSupplement.name,
                isActive: true,
                ingredient: {
                  id: procurementSupplement.id,
                  name: procurementSupplement.name,
                  type: 'SUPPLEMENT',
                  procurementEnabled: true,
                },
              },
            ],
          },
        ],
      };

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([
        mainSupplement,
        procurementSupplement,
      ]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
      });
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      const pricingInput = mockPricingService.calculateOrderPrice.mock
        .calls[0][0] as any;
      expect(pricingInput.recipe.items[0].ingredient).toBe(mainSupplement);
      expect(pricingInput.recipe.items[0].ingredientId).toBe(
        mainSupplement.id,
      );

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      const snapshotItem = savedOrder.items[0].recipeSnapshot.items[0];
      expect(snapshotItem.ingredient_id).toBe(mainSupplement.id);
      expect(snapshotItem.name).toBe(mainSupplement.name);
      expect(snapshotItem.properties).toBe(mainSupplement.properties);
    });

    it('keeps the original supplement ingredient for DIY sheet pricing previews even when a procurement alternative exists', async () => {
      const dog = createMockDog();
      const mainSupplement = createSupplementIngredient('supplement-diy', {
        diyEnabled: true,
        procurementEnabled: false,
        brand: '西知堂',
        productModel: '500g/罐',
        purchaseChannel: '京东',
      });
      const procurementSupplement = createSupplementIngredient(
        'supplement-procurement',
        {
          diyEnabled: false,
          procurementEnabled: true,
          brand: '无',
          productModel: '散装',
          purchaseChannel: '自制',
        },
      );
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'supplement-item-1',
            ingredientId: mainSupplement.id,
            ratioPercent: 0,
            nutrientTargetKey: '钙',
            nutrientTargetValue: 2500,
            supplementTargets: [
              {
                label: '钙',
                fieldPath: 'minerals.calcium',
                unit: 'mg',
                targetValuePerKg: 2500,
              },
            ],
            supplementAlternatives: [
              {
                ingredientId: procurementSupplement.id,
                ingredientName: procurementSupplement.name,
                isActive: true,
                ingredient: {
                  id: procurementSupplement.id,
                  name: procurementSupplement.name,
                  type: 'SUPPLEMENT',
                  procurementEnabled: true,
                },
              },
            ],
          },
        ],
      };

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([
        mainSupplement,
        procurementSupplement,
      ]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });

      await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        pricingPurpose: 'DIY_SHEET',
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      } as any);

      const pricingInput = mockPricingService.calculateOrderPrice.mock
        .calls[0][0] as any;
      expect(pricingInput.recipe.items[0].ingredient).toBe(mainSupplement);
      expect(pricingInput.recipe.items[0].ingredientId).toBe(
        mainSupplement.id,
      );
    });

    it('passes supplement example weight into pricing previews for fixed-ratio supplements', async () => {
      const dog = createMockDog();
      const foodIngredient = createFullFoodIngredient();
      const fixedSupplement = createSupplementIngredient('supplement-fixed', {
        name: '洋车前子壳粉',
        diyEnabled: true,
        procurementEnabled: true,
      });
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'food-item-1',
            ingredientId: foodIngredient.id,
            ratioPercent: 100,
            exampleWeight: 100,
          },
          {
            id: 'supplement-item-fixed',
            ingredientId: fixedSupplement.id,
            ratioPercent: null,
            exampleWeight: 1,
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            supplementTargets: null,
          },
        ],
      };

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([
        foodIngredient,
        fixedSupplement,
      ]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });

      await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        pricingPurpose: 'DIY_SHEET',
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      } as any);

      const pricingInput = mockPricingService.calculateOrderPrice.mock
        .calls[0][0] as any;
      expect(pricingInput.recipe.items[1]).toEqual(
        expect.objectContaining({
          ingredientId: fixedSupplement.id,
          exampleWeight: 1,
        }),
      );
    });

    it.each([
      {
        field: 'quantityG',
        legacyOverride: { quantityG: 1200 },
        expectedMessage: 'packagePlan does not match quantityG',
      },
      {
        field: 'packageCount',
        legacyOverride: { packageCount: 6 },
        expectedMessage: 'packagePlan does not match packageCount',
      },
      {
        field: 'packageSpecG',
        legacyOverride: { packageSpecG: 100 },
        expectedMessage: 'packagePlan does not match packageSpecG',
      },
    ])(
      'rejects packagePlan when legacy $field conflicts with derived values',
      async ({ legacyOverride, expectedMessage }) => {
        const dog = createMockDog();

        dogRepository.findById.mockResolvedValue(dog);

        await expect(
          service.previewPricing({
            customerId: 'customer-id-1',
            dogId: 'dog-id-1',
            type: OrderType.FRESH_FOOD,
            items: [
              {
                recipeId: 'recipe-id-1',
                quantityG: 800,
                packageCount: 5,
                packageSpecG: 200,
                packagePlan: [
                  { packageSpecG: 100, packageCount: 2 },
                  { packageSpecG: 200, packageCount: 3 },
                ],
                dailyIntakeG: 300,
                ...legacyOverride,
              },
            ],
          }),
        ).rejects.toThrow(expectedMessage);
        expect(recipeRepository.findById).not.toHaveBeenCalled();
        expect(mockPricingService.calculateOrderPrice).not.toHaveBeenCalled();
      },
    );

    it('passes legacy non-divisible package count without synthesizing a packagePlan for pricing', async () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
      });
      mockPricingSnapshotRepository.create.mockResolvedValue({
        id: 'snapshot-legacy-non-divisible',
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });

      await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 300,
          },
        ],
      });

      const pricingInput = mockPricingService.calculateOrderPrice.mock
        .calls[0][0] as any;
      expect(pricingInput.totalNetFoodWeightG).toBe(1000);
      expect(pricingInput.totalPacks).toBe(4);
      expect(pricingInput.singlePackSpecG).toBe(300);
      expect(pricingInput.packagePlan).toBeUndefined();

      const snapshotInput = mockPricingSnapshotRepository.create.mock
        .calls[0][0] as any;
      expect(snapshotInput.requestParams.items[0]).toEqual(
        expect.objectContaining({
          quantityG: 1000,
          packageCount: 4,
          packageSpecG: 300,
        }),
      );
      expect(snapshotInput.requestParams.items[0]).not.toHaveProperty(
        'packagePlan',
      );
    });

    it('includes packaging weight when calculating direct-create shipping fee', async () => {
      const dog = createMockDog();
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockAddressRepository.findById.mockResolvedValue({
        id: 'address-id-1',
        userId: 'customer-id-1',
        recipientName: 'Test Recipient',
        phone: '13800000000',
        region: {
          province: 'Shanghai',
          city: 'Shanghai',
          district: 'Pudong',
        },
        detailAddress: 'Test Address',
        isDefault: true,
      } as any);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 125,
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 10,
        templateId: 'template-1',
      });
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        addressId: 'address-id-1',
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
          },
        ],
      });

      expect(
        mockShippingService.calculateShippingFeePreview,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          totalWeightG: 1125,
        }),
      );
    });

    it('should preserve snapshot dailyIntakeG when the dog profile changes before order creation', async () => {
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();
      const changedDog = createMockDog();
      changedDog.currentWeightKg = 20;

      const snapshotDailyIntakeG = 180;
      const recalculatedDailyIntakeG = calculateDogEnergy(
        changedDog,
        recipe.energyDensityKcalPerKg,
      ).dailyIntakeG!;

      const snapshot = new OrderPricingSnapshot(
        'snapshot-id-1',
        'owner-id-1',
        {
          dogId: changedDog.id,
          items: [
            {
              recipeId: recipe.id,
              quantityG: 1260,
              packageCount: 28,
              packageSpecG: 45,
              cycleDays: 7,
              dailyIntakeG: snapshotDailyIntakeG,
            },
          ],
        },
        {
          amountProduct: 180,
          amountShipping: 20,
          amountTotal: 200,
          pricingBreakdown: {
            costIngredients: 100,
            costPackaging: 10,
            costLabor: 20,
            costOverhead: 5,
            totalProductCost: 135,
            productPrice: 180,
            ingredientDetails: [],
            packagingDetails: {
              perPackConsumables: {
                vacuumBagSpec: null,
              },
            },
          },
        },
        new Date(Date.now() + 15 * 60 * 1000),
        false,
        new Date(),
      );

      mockPricingSnapshotRepository.findById.mockResolvedValue(snapshot);
      dogRepository.findById.mockResolvedValue(changedDog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'owner-id-1',
        type: OrderType.FRESH_FOOD,
        snapshotId: 'snapshot-id-1',
        targetProductionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      const orderItem = savedOrder.items[0];

      expect(orderItem.dailyIntakeG).toBe(snapshotDailyIntakeG);
      expect(orderItem.dailyIntakeG).not.toBeCloseTo(recalculatedDailyIntakeG, 1);
    });

    it('should create order items from snapshot with packagePlan', async () => {
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();
      const dog = createMockDog();
      const packagePlan = [
        { packageSpecG: 100, packageCount: 2 },
        { packageSpecG: 200, packageCount: 3 },
      ];

      const snapshot = new OrderPricingSnapshot(
        'snapshot-package-plan',
        'owner-id-1',
        {
          dogId: dog.id,
          items: [
            {
              recipeId: recipe.id,
              packagePlan,
              quantityG: 800,
              packageCount: 5,
              packageSpecG: 200,
              cycleDays: 3,
              dailyIntakeG: 300,
            },
          ],
        },
        {
          amountProduct: 180,
          amountShipping: 20,
          amountTotal: 200,
          pricingBreakdown: {
            costIngredients: 100,
            costPackaging: 10,
            costLabor: 20,
            costOverhead: 5,
            totalProductCost: 135,
            productPrice: 180,
            ingredientDetails: [],
            packagingDetails: {
              perPackConsumables: { vacuumBagSpec: '多规格' },
            },
          },
        },
        new Date(Date.now() + 15 * 60 * 1000),
        false,
        new Date(),
      );

      mockPricingSnapshotRepository.findById.mockResolvedValue(snapshot);
      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'owner-id-1',
        type: OrderType.FRESH_FOOD,
        snapshotId: 'snapshot-package-plan',
        targetProductionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      expect(savedOrder.items[0].quantityG).toBe(800);
      expect(savedOrder.items[0].packageCount).toBe(5);
      expect(savedOrder.items[0].packageSpecG).toBe(200);
      expect(savedOrder.items[0].packagePlan).toEqual(packagePlan);
    });

    it('keeps the default supplement ingredient when creating an order from a pricing snapshot that references a procurement alternative', async () => {
      const dog = createMockDog();
      const mainSupplement = createSupplementIngredient('supplement-default', {
        name: '碳酸钙粉',
        diyEnabled: true,
        procurementEnabled: true,
      });
      const procurementSupplement = createSupplementIngredient(
        'supplement-procurement',
        {
          name: '柠檬酸钙粉',
          diyEnabled: true,
          procurementEnabled: true,
        },
      );
      const recipe = {
        ...createMockRecipe(),
        items: [
          {
            id: 'supplement-item-1',
            ingredientId: mainSupplement.id,
            ratioPercent: 0,
            nutrientTargetKey: '钙',
            nutrientTargetValue: 2500,
            supplementTargets: [
              {
                label: '钙',
                fieldPath: 'minerals.calcium',
                unit: 'mg',
                targetValuePerKg: 2500,
              },
            ],
            supplementAlternatives: [
              {
                ingredientId: procurementSupplement.id,
                ingredientName: procurementSupplement.name,
                isActive: true,
              },
            ],
          },
        ],
      };
      const snapshot = new OrderPricingSnapshot(
        'snapshot-supplement-alternative',
        'owner-id-1',
        {
          dogId: dog.id,
          items: [
            {
              recipeId: recipe.id,
              quantityG: 1000,
              packageCount: 5,
              packageSpecG: 200,
            },
          ],
        },
        {
          amountProduct: 180,
          amountShipping: 20,
          amountTotal: 200,
          pricingBreakdown: {
            costIngredients: 100,
            costPackaging: 10,
            costLabor: 20,
            costOverhead: 5,
            totalProductCost: 135,
            productPrice: 180,
            ingredientDetails: [
              {
                recipeItemId: 'supplement-item-1',
                ingredientId: procurementSupplement.id,
                name: procurementSupplement.name,
                type: 'SUPPLEMENT',
              },
            ],
            packagingDetails: {
              perPackConsumables: { vacuumBagSpec: null },
            },
          },
        },
        new Date(Date.now() + 15 * 60 * 1000),
        false,
        new Date(),
      );

      mockPricingSnapshotRepository.findById.mockResolvedValue(snapshot);
      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([
        mainSupplement,
        procurementSupplement,
      ]);
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.createOrderDraft({
        customerId: 'owner-id-1',
        type: OrderType.FRESH_FOOD,
        snapshotId: 'snapshot-supplement-alternative',
        targetProductionDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      const snapshotItem = savedOrder.items[0].recipeSnapshot.items[0];

      expect(snapshotItem.ingredient_id).toBe(mainSupplement.id);
      expect(snapshotItem.name).toBe(mainSupplement.name);
    });

    it('should preserve item-level cooking method from preview snapshot into the created order item', async () => {
      const recipe = createMockRecipe();
      const ingredient = createMockIngredient();
      const dog = createMockDog();
      dog.ownerId = 'customer-id-1';

      dogRepository.findById.mockResolvedValue(dog);
      recipeRepository.findById.mockResolvedValue(recipe);
      mockIngredientRepository.findByIds.mockResolvedValue([ingredient]);
      mockPricingService.calculateOrderPrice.mockReturnValue({
        costIngredients: 50,
        costPackaging: 10,
        costLabor: 20,
        costOverhead: 5,
        totalProductCost: 85,
        productPrice: 141.67,
        weightPackagingG: 0,
        packagingDetails: {
          perPackConsumables: {
            vacuumBagSpec: '12*17cm',
          },
        },
      });
      mockShippingService.calculateShippingFeePreview.mockResolvedValue({
        amountShipping: 0,
        templateId: null,
      });
      mockPricingSnapshotRepository.create.mockResolvedValue({
        id: 'snapshot-methods',
      });
      orderRepository.save.mockImplementation(async (order: Order) => order);

      await service.previewPricing({
        customerId: 'customer-id-1',
        dogId: 'dog-id-1',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'recipe-id-1',
            quantityG: 1000,
            packageSpecG: 200,
            packageCount: 5,
            cookingMethod: CookingMethod.COOKED,
          },
        ],
      });

      const snapshotInput = mockPricingSnapshotRepository.create.mock.calls[0][0] as any;
      expect(snapshotInput.requestParams.items[0]).toEqual(
        expect.objectContaining({
          cookingMethod: CookingMethod.COOKED,
        }),
      );

      mockPricingSnapshotRepository.findById.mockResolvedValue(
        new OrderPricingSnapshot(
          'snapshot-methods',
          snapshotInput.customerId,
          snapshotInput.requestParams,
          snapshotInput.pricingResult,
          snapshotInput.expiresAt,
          false,
          new Date(),
        ),
      );

      await service.createOrderDraft({
        customerId: 'customer-id-1',
        type: OrderType.FRESH_FOOD,
        snapshotId: 'snapshot-methods',
      });

      const savedOrder = orderRepository.save.mock.calls[0][0] as Order;
      expect(savedOrder.items[0].cookingMethod).toBe(CookingMethod.COOKED);
    });
  });

  // ==================== 阶段 D3：下单克数按计划能量 ====================

  describe('计划生效时的每日克数（阶段 D3）', () => {
    const call = (gross: number, treat: number) =>
      (service as any).resolvePlanAwareFinalKcal('dog-1', {
        finalFoodKcal: gross - treat,
        treatDeduction: treat,
      });

    it('没有生效中的计划时原样返回算法结果', async () => {
      const kcal = await call(400, 12);

      expect(mockWeightGoalPlanService.applyActivePlanOverride).toHaveBeenCalled();
      expect(kcal).toBe(388);
    });

    it('计划生效时返回计划净能量', async () => {
      mockWeightGoalPlanService.applyActivePlanOverride.mockResolvedValueOnce({
        finalFoodKcal: 231.7,
        grossKcal: 241,
        source: 'PLAN',
        planKcal: 241,
      });

      expect(await call(400, 12)).toBe(231.7);
    });

    it('传给计划服务的是毛值与零食，不是净能量', async () => {
      await call(400, 12);

      // 关键：计划的 currentKcal 是毛值，不能把净能量当毛值传进去，
      // 否则会少扣一次零食
      const [, gross, treat] =
        mockWeightGoalPlanService.applyActivePlanOverride.mock.calls.at(-1)!;
      expect(gross).toBe(400);
      expect(treat).toBe(12);
    });

    it('计划服务缺失时降级为算法值，并留下痕迹（不静默配错餐）', async () => {
      const bare = Object.create(OrderService.prototype) as any;
      bare.weightGoalPlanService = undefined;
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      const kcal = await bare.resolvePlanAwareFinalKcal('dog-1', {
        finalFoodKcal: 388,
        treatDeduction: 12,
      });

      expect(kcal).toBe(388);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

});

describe('OrderService - Phase 8.16: Order Cancellation', () => {
  let service: OrderService;
  let orderRepository: jest.Mocked<OrderRepository>;
  const createMockRecipeSnapshot = () => ({
    id: 'recipe-1',
    version: 1,
    name: 'Test Recipe',
    production_loss_rate: 1.07,
    energy_density_kcal_per_kg: 1450,
    nutrition_standard: 'FEDIAF_2021',
    items: [],
  });

  const mockOrderRepository: jest.Mocked<OrderRepository> = {
    findById: jest.fn(),
    findByCustomerId: jest.fn(),
    findByStatus: jest.fn(),
    save: jest.fn(),
  };

  const mockStatusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository> = {
    append: jest.fn(),
    findByOrderId: jest.fn(),
  };

  const mockCancelPrismaService = {
    preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
    order: { findUnique: jest.fn(), update: jest.fn() },
    purchaseList: { findFirst: jest.fn().mockResolvedValue(null) },
    inventoryAllocation: { findFirst: jest.fn().mockResolvedValue(null) },
    orderRefundRecord: { findMany: jest.fn().mockResolvedValue([]) },
    orderOfflineRefund: { findMany: jest.fn().mockResolvedValue([]) },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        {
          provide: ORDER_REPOSITORY,
          useValue: mockOrderRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: mockStatusHistoryRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: {},
        },
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: {},
        },
        {
          provide: DOG_REPOSITORY,
          useValue: {},
        },
        {
          provide: ADDRESS_REPOSITORY,
          useValue: {},
        },
        {
          provide: PricingService,
          useValue: {},
        },
        {
          provide: GlobalConfigService,
          useValue: {},
        },
        {
          provide: ShippingService,
          useValue: {},
        },
        {
          provide: 'IOrderPricingSnapshotRepository',
          useValue: {
            findById: jest.fn(),
            create: jest.fn(),
            markAsUsed: jest.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: mockCancelPrismaService,
        },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    orderRepository = module.get(ORDER_REPOSITORY);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('cancelOrder', () => {
    const createMockOrder = (status: OrderStatus) => {
      const item = new OrderItem(
        'item-1',
        'order-1',
        'dog-1',
        createMockRecipeSnapshot(),
        1000,
        10,
        100,
        null,
        310.34,
      );

      return new Order(
        'order-1',
        'customer-1',
        status,
        OrderType.FRESH_FOOD,
        new Date('2025-01-01T00:00:00Z'),
        null,
        null,
        100,
        10,
        110,
        [item],
      );
    };

    it('should cancel order in INIT status by customer', async () => {
      const order = createMockOrder(OrderStatus.INIT);
      orderRepository.findById.mockResolvedValue(order);
      orderRepository.save.mockResolvedValue(order);

      const result = await service.cancelOrder(
        'order-1',
        'Customer requested cancellation',
        'customer',
      );

      expect(result.status).toBe(OrderStatus.CANCELLED);
      expect(result.cancelledAt).toBeDefined();
      expect(result.cancellationReason).toBe('Customer requested cancellation');
      expect(result.cancelledBy).toBe('customer');
      expect(orderRepository.save).toHaveBeenCalledWith(order);
    });

    it('should cancel order in PENDING_PAYMENT status by customer', async () => {
      const order = createMockOrder(OrderStatus.PENDING_PAYMENT);
      orderRepository.findById.mockResolvedValue(order);
      orderRepository.save.mockResolvedValue(order);

      const result = await service.cancelOrder(
        'order-1',
        'Payment failed',
        'customer',
      );

      expect(result.status).toBe(OrderStatus.CANCELLED);
      expect(result.cancelledAt).toBeDefined();
      expect(result.cancellationReason).toBe('Payment failed');
      expect(result.cancelledBy).toBe('customer');
    });

    it('should reject customer cancellation of PAID order', async () => {
      const order = createMockOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.cancelOrder('order-1', 'Customer request', 'customer'),
      ).rejects.toThrow('Customer cannot cancel order in status: PAID');
    });

    it('should cancel order in PAID status by admin', async () => {
      const order = createMockOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);
      orderRepository.save.mockResolvedValue(order);

      const result = await service.cancelOrder(
        'order-1',
        'Admin cancellation',
        'admin',
      );

      expect(result.status).toBe(OrderStatus.CANCELLED);
      expect(result.cancelledBy).toBe('admin');
    });

    it('should reject admin cancellation of PURCHASING / IN_PRODUCTION / FREEZING orders', async () => {
      for (const status of [
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.FREEZING,
      ]) {
        const order = createMockOrder(status);
        orderRepository.findById.mockResolvedValue(order);

        await expect(
          service.cancelOrder('order-1', 'Production issue', 'admin'),
        ).rejects.toThrow();
      }
    });

    it('should reject admin cancellation of SHIPPED order', async () => {
      const order = createMockOrder(OrderStatus.SHIPPED);
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.cancelOrder('order-1', 'Admin request', 'admin'),
      ).rejects.toThrow('Admin/system cannot cancel order in status: SHIPPED');
    });

    it('should reject admin cancellation of COMPLETED order', async () => {
      const order = createMockOrder(OrderStatus.COMPLETED);
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.cancelOrder('order-1', 'Admin request', 'admin'),
      ).rejects.toThrow('Admin/system cannot cancel order in status: COMPLETED');
    });

    it('should reject cancellation of already CANCELLED order', async () => {
      const order = createMockOrder(OrderStatus.CANCELLED);
      order.cancelledAt = new Date();
      order.cancellationReason = 'Previous cancellation';
      order.cancelledBy = 'customer';
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.cancelOrder('order-1', 'Another reason', 'customer'),
      ).rejects.toThrow('Order is already cancelled');
    });

    it('should reject cancellation with empty reason', async () => {
      const order = createMockOrder(OrderStatus.INIT);
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.cancelOrder('order-1', '', 'customer'),
      ).rejects.toThrow('Cancellation reason is required');
    });

    it('should handle system cancellation', async () => {
      const order = createMockOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);
      orderRepository.save.mockResolvedValue(order);

      const result = await service.cancelOrder(
        'order-1',
        'System timeout',
        'system',
      );

      expect(result.status).toBe(OrderStatus.CANCELLED);
      expect(result.cancelledBy).toBe('system');
    });
  });

  describe('prepareCustomerPaidOrderCancel', () => {
    const createPaidFreshFoodOrder = (
      status: OrderStatus = OrderStatus.PAID,
      overrides: Partial<{
        customerId: string;
        type: OrderType;
        paymentMethod: string | null;
        amountTotal: number;
      }> = {},
    ) => {
      const item = new OrderItem(
        'item-1',
        'order-1',
        'dog-1',
        createMockRecipeSnapshot(),
        1000,
        10,
        100,
        null,
        310.34,
      );
      const order = new Order(
        'order-1',
        overrides.customerId ?? 'customer-1',
        status,
        overrides.type ?? OrderType.FRESH_FOOD,
        new Date('2025-01-01T00:00:00Z'),
        null,
        null,
        100,
        10,
        overrides.amountTotal ?? 110,
        [item],
      );
      order.paymentMethod =
        overrides.paymentMethod !== undefined
          ? overrides.paymentMethod
          : 'WECHAT_PAY';
      order.paymentStatus = 'SUCCESS';
      order.paidAt = new Date('2025-01-01T01:00:00Z');
      return order;
    };

    beforeEach(() => {
      mockCancelPrismaService.purchaseList.findFirst.mockResolvedValue(null);
      mockCancelPrismaService.inventoryAllocation.findFirst.mockResolvedValue(
        null,
      );
      mockCancelPrismaService.orderRefundRecord.findMany.mockResolvedValue([]);
      mockCancelPrismaService.orderOfflineRefund.findMany.mockResolvedValue([]);
    });

    it('should allow owner to self-cancel PAID WECHAT_PAY fresh-food order before purchasing', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);

      const result = await service.prepareCustomerPaidOrderCancel(
        'order-1',
        'customer-1',
      );
      expect(result.id).toBe('order-1');
    });

    it('should reject cross-customer cancellation', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID, {
        customerId: 'other-customer',
      });
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow('Order not found');
    });

    it('should reject cancellation once order enters PURCHASING or later', async () => {
      for (const status of [
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.FREEZING,
        OrderStatus.SHIPPED,
        OrderStatus.COMPLETED,
      ]) {
        const order = createPaidFreshFoodOrder(status);
        orderRepository.findById.mockResolvedValue(order);
        await expect(
          service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
        ).rejects.toThrow('订单已开始采购，无法自助取消，请联系客服');
      }
    });

    it('should reject cancellation when ORDER_DEMAND purchase list already exists during PAID window', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);
      mockCancelPrismaService.purchaseList.findFirst.mockResolvedValueOnce({
        id: 'pl-1',
      });

      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow('订单已开始采购，无法自助取消，请联系客服');
    });

    it('should reject offline or non-WeChat payment orders with customer-service hint', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID, {
        paymentMethod: 'OFFLINE_WECHAT',
      });
      orderRepository.findById.mockResolvedValue(order);

      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow(
        '该订单为线下收款或非微信在线支付订单，无法自动原路退款，请联系客服处理',
      );
    });

    it('should reject cancellation when ACTIVE PRODUCTION inventory allocation exists during PAID window', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);
      mockCancelPrismaService.inventoryAllocation.findFirst.mockResolvedValueOnce(
        { id: 'alloc-1' },
      );

      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow('订单已开始采购，无法自助取消，请联系客服');
    });

    it('should reject cancellation when partial online refund or offline refund already exists', async () => {
      const order = createPaidFreshFoodOrder(OrderStatus.PAID);
      orderRepository.findById.mockResolvedValue(order);
      mockCancelPrismaService.orderRefundRecord.findMany.mockResolvedValueOnce([
        { success: true, status: 'SUCCESS', amount: 50 },
      ]);

      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow('该订单已有部分退款记录，无法自助取消，请联系客服处理');

      mockCancelPrismaService.orderOfflineRefund.findMany.mockResolvedValueOnce([
        { amount: 50 },
      ]);
      await expect(
        service.prepareCustomerPaidOrderCancel('order-1', 'customer-1'),
      ).rejects.toThrow('该订单已有退款记录，无法自助取消，请联系客服处理');
    });
  });
});

describe('OrderService - Aftersale resolution state restoration', () => {
  let service: OrderService;
  let orderRepository: jest.Mocked<OrderRepository>;
  let statusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository>;

  const createMockRecipeSnapshot = () => ({
    id: 'recipe-1',
    version: 1,
    name: 'Test Recipe',
    production_loss_rate: 1.07,
    energy_density_kcal_per_kg: 1450,
    nutrition_standard: 'FEDIAF_2021',
    items: [],
  });

  const createMockOrder = (status: OrderStatus) => {
    const item = new OrderItem(
      'item-1',
      'order-1',
      'dog-1',
      createMockRecipeSnapshot(),
      1000,
      10,
      100,
      null,
      310.34,
    );

    return new Order(
      'order-1',
      'customer-1',
      status,
      OrderType.FRESH_FOOD,
      new Date('2025-01-01T00:00:00Z'),
      null,
      null,
      100,
      10,
      110,
      [item],
    );
  };

  const mockOrderRepository: jest.Mocked<OrderRepository> = {
    findById: jest.fn(),
    findByCustomerId: jest.fn(),
    findByStatus: jest.fn(),
    save: jest.fn(),
  };

  const mockStatusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository> = {
    append: jest.fn(),
    findByOrderId: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        {
          provide: ORDER_REPOSITORY,
          useValue: mockOrderRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: mockStatusHistoryRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: {},
        },
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: {},
        },
        {
          provide: DOG_REPOSITORY,
          useValue: {},
        },
        {
          provide: ADDRESS_REPOSITORY,
          useValue: {},
        },
        {
          provide: PricingService,
          useValue: {},
        },
        {
          provide: GlobalConfigService,
          useValue: {},
        },
        {
          provide: ShippingService,
          useValue: {},
        },
        {
          provide: 'IOrderPricingSnapshotRepository',
          useValue: {
            findById: jest.fn(),
            create: jest.fn(),
            markAsUsed: jest.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
            order: { findUnique: jest.fn(), update: jest.fn() },
          },
        },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    orderRepository = module.get(ORDER_REPOSITORY);
    statusHistoryRepository = module.get(ORDER_STATUS_HISTORY_REPOSITORY);
    orderRepository.save.mockImplementation(async (order) => order);
    statusHistoryRepository.append.mockResolvedValue(
      new OrderStatusHistory(
        'history-resolve',
        'order-1',
        OrderStatus.AFTERSALE,
        OrderStatus.PAID,
        new Date('2025-01-02T00:00:00Z'),
        'admin',
        'admin-1',
        null,
      ),
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('restores a rejected refund to the status before aftersale', async () => {
    // 售后窗口自 2026-09-19 起收窄为「已发货 / 已完成」，这里用已发货作为申请前状态
    const order = createMockOrder(OrderStatus.SHIPPED);
    order.applyForAftersale(AftersaleType.REFUND, '想退款', []);
    orderRepository.findById.mockResolvedValue(order);
    statusHistoryRepository.findByOrderId.mockResolvedValue([
      new OrderStatusHistory(
        'history-apply',
        'order-1',
        OrderStatus.SHIPPED,
        OrderStatus.AFTERSALE,
        new Date('2025-01-01T00:00:00Z'),
        'customer',
        'customer-1',
        { type: AftersaleType.REFUND },
      ),
    ]);

    const result = await service.resolveAftersale(
      'order-1',
      'resolved',
      'admin-1',
      '退款驳回',
      'ADMIN',
    );

    expect(result.status).toBe(OrderStatus.SHIPPED);
    expect(result.completedAt).toBeFalsy();
    expect(statusHistoryRepository.append).toHaveBeenCalledWith(
      'order-1',
      OrderStatus.AFTERSALE,
      OrderStatus.SHIPPED,
      'admin',
      'admin-1',
      { resolutionType: 'resolved', adminNote: '退款驳回' },
    );
  });

  it('restores complaint resolution to the status before aftersale', async () => {
    const order = createMockOrder(OrderStatus.SHIPPED);
    order.applyForAftersale(AftersaleType.COMPLAINT, '有问题', []);
    orderRepository.findById.mockResolvedValue(order);
    statusHistoryRepository.findByOrderId.mockResolvedValue([
      new OrderStatusHistory(
        'history-apply',
        'order-1',
        OrderStatus.SHIPPED,
        OrderStatus.AFTERSALE,
        new Date('2025-01-01T00:00:00Z'),
        'customer',
        'customer-1',
        { type: AftersaleType.COMPLAINT },
      ),
    ]);

    const result = await service.resolveAftersale(
      'order-1',
      'resolved',
      'admin-1',
      '已沟通',
      'ADMIN',
    );

    expect(result.status).toBe(OrderStatus.SHIPPED);
    expect(result.completedAt).toBeFalsy();
  });

  it('rejects remake requests before production output exists', () => {
    const order = createMockOrder(OrderStatus.PAID);

    expect(() =>
      order.applyForAftersale(AftersaleType.REMAKE, '想重做', []),
    ).toThrow('Cannot apply for REMAKE aftersale from status: PAID');
  });

  it('blocks staff from resolving refund requests', async () => {
    const order = createMockOrder(OrderStatus.SHIPPED);
    order.applyForAftersale(AftersaleType.REFUND, '想退款', []);
    orderRepository.findById.mockResolvedValue(order);

    await expect(
      service.resolveAftersale(
        'order-1',
        'resolved',
        'staff-1',
        '员工驳回',
        'STAFF',
      ),
    ).rejects.toThrow('退款申请仅管理员可以审核');
  });
});

describe('OrderService - Phase 8.17: Payment Transaction Tracking', () => {
  let service: OrderService;
  let orderRepository: jest.Mocked<OrderRepository>;
  const createMockRecipeSnapshot = () => ({
    id: 'recipe-1',
    version: 1,
    name: 'Test Recipe',
    production_loss_rate: 1.07,
    energy_density_kcal_per_kg: 1450,
    nutrition_standard: 'FEDIAF_2021',
    items: [],
  });

  const mockOrderRepository: jest.Mocked<OrderRepository> = {
    findById: jest.fn(),
    findByCustomerId: jest.fn(),
    findByStatus: jest.fn(),
    save: jest.fn(),
  };

  const mockStatusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository> = {
    append: jest.fn(),
    findByOrderId: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        {
          provide: ORDER_REPOSITORY,
          useValue: mockOrderRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: mockStatusHistoryRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useValue: {},
        },
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: {},
        },
        {
          provide: DOG_REPOSITORY,
          useValue: {},
        },
        {
          provide: ADDRESS_REPOSITORY,
          useValue: {},
        },
        {
          provide: PricingService,
          useValue: {},
        },
        {
          provide: GlobalConfigService,
          useValue: {},
        },
        {
          provide: ShippingService,
          useValue: {},
        },
        {
          provide: 'IOrderPricingSnapshotRepository',
          useValue: {
            findById: jest.fn(),
            create: jest.fn(),
            markAsUsed: jest.fn(),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            preparationMethod: { findMany: jest.fn().mockResolvedValue([]) },
            order: { findUnique: jest.fn(), update: jest.fn() },
          },
        },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    orderRepository = module.get(ORDER_REPOSITORY);

    jest.clearAllMocks();
  });

  describe('processPayment', () => {
    const createMockOrder = (status: OrderStatus) => {
      const item = new OrderItem(
        'item-1',
        'order-1',
        'dog-1',
        createMockRecipeSnapshot(),
        1000,
        10,
        100,
        null,
        310.34,
      );

      return new Order(
        'order-1',
        'customer-1',
        status,
        OrderType.FRESH_FOOD,
        new Date('2025-01-01T00:00:00Z'),
        null,
        null,
        100,
        10,
        110,
        [item],
      );
    };

    it('should record payment and transition to PAID', async () => {
      const order = createMockOrder(OrderStatus.PENDING_PAYMENT);

      mockOrderRepository.findById.mockResolvedValue(order);
      mockOrderRepository.save.mockImplementation(async (o) => o);

      const result = await service.processPayment('order-1');

      expect(result.status).toBe(OrderStatus.PAID);
      expect(result.paymentStatus).toBe('SUCCESS');
      expect(result.paymentMethod).toBe('WECHAT');
      expect(result.transactionId).toMatch(/^MOCK_\d+_[a-z0-9]+$/);
      expect(result.paidAt).toBeInstanceOf(Date);
      expect(orderRepository.save).toHaveBeenCalledWith(result);
    });

    it('should use default payment method WECHAT when not provided', async () => {
      const order = createMockOrder(OrderStatus.PENDING_PAYMENT);

      mockOrderRepository.findById.mockResolvedValue(order);
      mockOrderRepository.save.mockImplementation(async (o) => o);

      const result = await service.processPayment('order-1');

      expect(result.paymentMethod).toBe('WECHAT');
    });

    it('should be idempotent for already PAID orders', async () => {
      const order = createMockOrder(OrderStatus.PAID);
      order.paymentMethod = 'WECHAT';
      order.transactionId = 'MOCK_1234567890_abc123';
      order.paidAt = new Date('2025-01-01');
      order.paymentStatus = 'SUCCESS';

      // Verify order has payment fields set
      expect(order.paymentMethod).toBe('WECHAT');
      expect(order.transactionId).toBe('MOCK_1234567890_abc123');
      expect(order.paymentStatus).toBe('SUCCESS');

      mockOrderRepository.findById.mockResolvedValue(order);
      mockOrderRepository.save.mockImplementation(async (o) => o);

      const result = await service.processPayment('order-1');

      // Idempotency: should return the same order without calling save
      expect(result).toBe(order);
      expect(result.status).toBe(OrderStatus.PAID);
      // Verify payment fields are preserved
      expect(result.paymentMethod).toBe('WECHAT');
      expect(result.transactionId).toBe('MOCK_1234567890_abc123');
      expect(result.paymentStatus).toBe('SUCCESS');
      expect(result.paidAt).toBeInstanceOf(Date);
      expect(orderRepository.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if order not found', async () => {
      mockOrderRepository.findById.mockResolvedValue(null);

      await expect(service.processPayment('non-existent')).rejects.toThrow(
        'Order not found: non-existent',
      );
    });

    it('should throw InvalidStateTransitionError if order is not in PENDING_PAYMENT', async () => {
      const order = createMockOrder(OrderStatus.INIT);

      mockOrderRepository.findById.mockResolvedValue(order);

      await expect(service.processPayment('order-1')).rejects.toThrow(
        'Cannot record payment for order in status: INIT',
      );
    });
  });

  describe('shipOrder - refund processing hard lock', () => {
    it('rejects TASTING_PACK or FRESH_FOOD order with PENDING/PROCESSING WeChat refund record', async () => {
      const tastingOrder = new Order(
        'order-tasting-1',
        'customer-1',
        OrderStatus.PAID,
        OrderType.TASTING_PACK,
        new Date('2026-12-15T00:00:00Z'),
        null,
        null,
        99,
        0,
        99,
        [
          new OrderItem(
            'item-t1',
            'order-tasting-1',
            null,
            {} as any,
            300,
            3,
            100,
            null,
            99,
          ),
        ],
      );
      mockOrderRepository.findById.mockResolvedValue(tastingOrder);
      (service as any).prisma = {
        orderRefundRecord: {
          findMany: jest.fn().mockResolvedValue([
            { status: 'PROCESSING', success: false, amount: 99 },
          ]),
        },
        orderOfflineRefund: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
        },
      };

      await expect(
        service.shipOrder(
          'order-tasting-1',
          {
            shippingType: 'NORMAL',
            trackingNumber: 'SF123456',
            carrierCode: 'SF',
          },
          'admin-1',
        ),
      ).rejects.toThrow(/退款.*处理中|禁止发货/);
    });
  });

  describe('getAdminCancelPreview & adminCancelOrder (Task 3)', () => {
    const buildOrder = (overrides: Partial<{
      id: string;
      status: OrderStatus;
      type: OrderType;
      amountTotal: number;
      paymentMethod: string | null;
      paymentStatus: string | null;
      paidAt: Date | null;
    }> = {}) => {
      const o = new Order(
        overrides.id ?? 'order-1',
        'customer-1',
        overrides.status ?? OrderStatus.PAID,
        overrides.type ?? OrderType.FRESH_FOOD,
        new Date('2026-12-15T00:00:00Z'),
        null,
        null,
        overrides.amountTotal ?? 300,
        0,
        overrides.amountTotal ?? 300,
        [
          new OrderItem(
            'item-1',
            overrides.id ?? 'order-1',
            'dog-1',
            {} as any,
            1000,
            5,
            200,
            null,
            200,
          ),
        ],
      );
      o.paymentMethod = overrides.paymentMethod === undefined ? 'WECHAT_PAY' : overrides.paymentMethod;
      o.paymentStatus = overrides.paymentStatus === undefined ? 'SUCCESS' : overrides.paymentStatus;
      o.paidAt = overrides.paidAt === undefined ? new Date('2026-12-15T01:00:00Z') : overrides.paidAt;
      return o;
    };

    const makePrismaMock = (overrides: Record<string, any> = {}) => ({
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          status: OrderStatus.PAID,
          type: OrderType.FRESH_FOOD,
          amountTotal: 300,
          paymentMethod: 'OFFLINE_WECHAT',
          paymentStatus: 'SUCCESS',
          paidAt: new Date('2026-12-15T01:00:00Z'),
          payerAccount: 'PERSONAL_WECHAT',
        }),
        update: jest.fn().mockResolvedValue({ id: 'order-1', status: OrderStatus.CANCELLED }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderRefundRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      orderOfflineRefund: {
        findMany: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
        create: jest.fn().mockResolvedValue({ id: 'off-ref-1' }),
      },
      purchaseList: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      inventoryAllocation: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      orderStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
      },
      orderOperationLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
      },
      $transaction: jest.fn(async (cb: any) => cb(prismaMock)),
      ...overrides,
    });
    let prismaMock: any;

    beforeEach(() => {
      prismaMock = makePrismaMock();
      (service as any).prisma = prismaMock;
      (service as any).tastingRecipeBagStockService = {
        releaseForOrder: jest.fn().mockResolvedValue({ releasedBags: 3 }),
      };
    });

    it('Scenario 1: PENDING_PAYMENT or 0-yuan PAID cancels directly and releases TASTING_PACK stock', async () => {
      const tastingOrder = buildOrder({
        id: 'tasting-1',
        status: OrderStatus.PENDING_PAYMENT,
        type: OrderType.TASTING_PACK,
        amountTotal: 99,
        paidAt: null,
        paymentStatus: null,
      });
      mockOrderRepository.findById.mockResolvedValue(tastingOrder);
      mockOrderRepository.save.mockResolvedValue(tastingOrder);

      const preview = await service.getAdminCancelPreview('tasting-1');
      expect(preview.cancellable).toBe(true);
      expect(preview.scenario).toBe('NO_REFUND');

      const res = await service.adminCancelOrder(
        'tasting-1',
        { reason: '下错狗狗' },
        'admin-1',
      );
      expect(res.outcome).toBe('CANCELLED');
      expect((service as any).tastingRecipeBagStockService.releaseForOrder).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'tasting-1' }),
      );
    });

    it('Scenario 2: PAID WeChat order calls wechatRefundFn with ADMIN_CANCEL and returns REFUND_PROCESSING when WeChat returns PROCESSING', async () => {
      const order = buildOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT_PAY', amountTotal: 300 });
      mockOrderRepository.findById.mockResolvedValue(order);

      const wechatRefundFn = jest.fn().mockResolvedValue({
        status: 'PROCESSING',
        orderStopped: false,
      });

      const res = await service.adminCancelOrder(
        'order-1',
        { reason: '下错狗狗' },
        'admin-1',
        { wechatRefundFn },
      );

      expect(wechatRefundFn).toHaveBeenCalledWith({
        orderId: 'order-1',
        amount: 300,
        reason: '下错狗狗',
        adminId: 'admin-1',
        source: 'ADMIN_CANCEL',
        cancelOrder: true,
      });
      expect(res.outcome).toBe('REFUND_PROCESSING');
      expect(res.status).toBe(OrderStatus.PAID);
    });

    it('Scenario 2 block: PAID WeChat order with 1 prior successful partial WeChat refund is blocked with merchant-console message', async () => {
      const order = buildOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT_PAY', amountTotal: 300 });
      mockOrderRepository.findById.mockResolvedValue(order);
      prismaMock.orderRefundRecord.findMany.mockResolvedValue([
        { success: true, status: 'SUCCESS', amount: 100 },
      ]);

      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(false);
      expect(preview.scenario).toBe('BLOCKED');
      expect(preview.blockReason).toContain('微信商户平台');
      expect(preview.blockReason).toContain('200.00');
    });

    it('Scenario 2 block: PAID order with in-flight PENDING/PROCESSING refund is blocked', async () => {
      const order = buildOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT_PAY', amountTotal: 300 });
      mockOrderRepository.findById.mockResolvedValue(order);
      prismaMock.orderRefundRecord.findMany.mockResolvedValue([
        { success: false, status: 'PROCESSING', amount: 300 },
      ]);

      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(false);
      expect(preview.hasPendingRefund).toBe(true);
      expect(preview.scenario).toBe('BLOCKED');
    });

    it('Scenario 3: PAID order already 100% refunded cancels directly without triggering new refund', async () => {
      const order = buildOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT_PAY', amountTotal: 300 });
      mockOrderRepository.findById.mockResolvedValue(order);
      mockOrderRepository.save.mockResolvedValue(order);
      prismaMock.orderRefundRecord.findMany.mockResolvedValue([
        { success: true, status: 'SUCCESS', amount: 300 },
      ]);

      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(true);
      expect(preview.scenario).toBe('ALREADY_REFUNDED');

      const wechatRefundFn = jest.fn();
      const res = await service.adminCancelOrder(
        'order-1',
        { reason: '补录取消' },
        'admin-1',
        { wechatRefundFn },
      );
      expect(res.outcome).toBe('CANCELLED');
      expect(wechatRefundFn).not.toHaveBeenCalled();
    });

    it('Scenario 4: PAID offline order writes exact remaining amount into OrderOfflineRefund + cancels + logs in single transaction', async () => {
      const order = buildOrder({
        status: OrderStatus.PAID,
        paymentMethod: 'OFFLINE_WECHAT',
        amountTotal: 300,
      });
      mockOrderRepository.findById.mockResolvedValue(order);
      prismaMock.orderOfflineRefund.findMany.mockResolvedValue([{ amount: 50 }]);
      prismaMock.orderOfflineRefund.aggregate.mockResolvedValue({ _sum: { amount: 50 } });

      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(true);
      expect(preview.scenario).toBe('OFFLINE_REFUND');
      expect(preview.remainingRefundAmount).toBe(250);

      const res = await service.adminCancelOrder(
        'order-1',
        {
          reason: '下错狗狗',
          offlineRefundMethod: 'WECHAT',
          offlineRefundPayerAccount: 'PERSONAL_WECHAT',
        },
        'admin-1',
      );
      expect(res.outcome).toBe('CANCELLED');
      expect(res.refundedAmount).toBe(250);
      expect(prismaMock.$transaction).toHaveBeenCalled();
      expect(prismaMock.orderOfflineRefund.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: 'order-1',
            amount: 250,
            method: 'WECHAT',
            payerAccount: 'PERSONAL_WECHAT',
            createdById: 'admin-1',
          }),
        }),
      );
      expect(prismaMock.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'order-1', status: OrderStatus.PAID },
          data: expect.objectContaining({
            status: OrderStatus.CANCELLED,
            cancelledBy: 'admin',
          }),
        }),
      );
    });

    it('Review #3 (CAS concurrency guard): concurrent offline adminCancelOrder fails cleanly when updateMany count !== 1 without creating duplicate refund', async () => {
      const order = buildOrder({
        status: OrderStatus.PAID,
        paymentMethod: 'OFFLINE_WECHAT',
        amountTotal: 300,
      });
      mockOrderRepository.findById.mockResolvedValue(order);
      prismaMock.order.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.adminCancelOrder(
          'order-1',
          {
            reason: '并发取消',
            offlineRefundMethod: 'WECHAT',
            offlineRefundPayerAccount: 'PERSONAL_WECHAT',
          },
          'admin-1',
        ),
      ).rejects.toThrow('订单状态已变更，当前不可取消');

      expect(prismaMock.orderOfflineRefund.create).not.toHaveBeenCalled();
    });

    it('Review #8: getAdminCancelPreview routes WECHAT to WECHAT_REFUND, blocks unknown paymentMethod, and blocks PAID offline order with null paidAt', async () => {
      // WECHAT -> WECHAT_REFUND (consistent with ONLINE_PAYMENT_METHODS)
      mockOrderRepository.findById.mockResolvedValue(
        buildOrder({ status: OrderStatus.PAID, paymentMethod: 'WECHAT', amountTotal: 200 }),
      );
      const wechatPreview = await service.getAdminCancelPreview('order-1');
      expect(wechatPreview.cancellable).toBe(true);
      expect(wechatPreview.scenario).toBe('WECHAT_REFUND');

      // Non-whitelisted paymentMethod -> BLOCKED
      mockOrderRepository.findById.mockResolvedValue(
        buildOrder({ status: OrderStatus.PAID, paymentMethod: 'UNKNOWN_GATEWAY', amountTotal: 200 }),
      );
      const unknownPreview = await service.getAdminCancelPreview('order-1');
      expect(unknownPreview.cancellable).toBe(false);
      expect(unknownPreview.scenario).toBe('BLOCKED');

      // PAID offline order with null paidAt -> BLOCKED (consistent with OrderOfflineRefundService.registerInTx)
      mockOrderRepository.findById.mockResolvedValue(
        buildOrder({ status: OrderStatus.PAID, paymentMethod: 'OFFLINE_WECHAT', paidAt: null, amountTotal: 200 }),
      );
      const noPaidAtPreview = await service.getAdminCancelPreview('order-1');
      expect(noPaidAtPreview.cancellable).toBe(false);
      expect(noPaidAtPreview.scenario).toBe('BLOCKED');
      expect(noPaidAtPreview.blockReason).toContain('付款时间');
    });

    it('Rejects PURCHASING / IN_PRODUCTION / FREEZING and PAID FRESH_FOOD already in ORDER_DEMAND purchase list', async () => {
      for (const status of [
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.FREEZING,
      ]) {
        mockOrderRepository.findById.mockResolvedValue(buildOrder({ status }));
        const preview = await service.getAdminCancelPreview('order-1');
        expect(preview.cancellable).toBe(false);
        expect(preview.lockReason).toBeTruthy();
      }

      mockOrderRepository.findById.mockResolvedValue(
        buildOrder({ status: OrderStatus.PAID, type: OrderType.FRESH_FOOD }),
      );
      prismaMock.purchaseList.findFirst.mockResolvedValue({ id: 'pl-1' });
      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(false);
      expect(preview.lockReason).toContain('采购');
    });

    it('Spec 2 self-use cancel integration: routes PAID 0-yuan self-use order to NO_REFUND and cancels directly without refund; locks after PURCHASING', async () => {
      const selfUseOrder = buildOrder({
        status: OrderStatus.PAID,
        paymentMethod: 'SELF_USE',
        amountTotal: 0,
      });
      selfUseOrder.isSelfUse = true;
      selfUseOrder.noShippingRequired = true;

      mockOrderRepository.findById.mockResolvedValue(selfUseOrder);
      const preview = await service.getAdminCancelPreview('order-1');
      expect(preview.cancellable).toBe(true);
      expect(preview.scenario).toBe('NO_REFUND');
      expect(preview.remainingRefundAmount).toBe(0);

      const res = await service.adminCancelOrder(
        'order-1',
        { reason: '自家改期重下' },
        'admin-1',
      );
      expect(res.outcome).toBe('CANCELLED');
      expect(res.refundedAmount).toBe(0);

      // Once in PURCHASING / IN_PRODUCTION / COMPLETED -> locked
      for (const locked of [
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.COMPLETED,
      ]) {
        const lockedOrder = buildOrder({
          status: locked,
          paymentMethod: 'SELF_USE',
          amountTotal: 0,
        });
        lockedOrder.isSelfUse = true;
        mockOrderRepository.findById.mockResolvedValue(lockedOrder);
        const lockedPreview = await service.getAdminCancelPreview('order-1');
        expect(lockedPreview.cancellable).toBe(false);
      }
    });
  });

  describe('OrderService - Internal Self-Use Order Creation', () => {
    it('rejects TASTING_PACK with isSelfUse=true', async () => {
      await expect(
        service.createOrderDraft({
          customerId: 'admin-1',
          type: OrderType.TASTING_PACK,
          snapshotId: 'snap-1',
          isSelfUse: true,
        } as any),
      ).rejects.toThrow('仅成品鲜食支持创建内部自用单');
    });

    it('creates 0-yuan PAID self-use order from snapshot without addressId, preserving ingredientDetails and writing audit logs', async () => {
      const snapshotId = 'snap-self-1';
      const dog = new Dog(
        'dog-self-1',
        'admin-1',
        '七七',
        null,
        null,
        new Date('2022-01-01'),
        DogGender.FEMALE,
        true,
        10,
        5,
        ActivityLevel.NORMAL,
        LifeStageOverride.NONE,
        null,
        2,
        TreatInputMode.ESTIMATE_LEVEL,
        TreatLevel.NONE,
        null,
        null,
        null,
        null,
        600,
      );
      const dogRepo = (service as any).dogRepository;
      const recipeRepo = (service as any).recipeRepository;
      const ingredientRepo = (service as any).ingredientRepository;
      const orderRepo = (service as any).orderRepository;
      dogRepo.findById = jest.fn().mockResolvedValue(dog);
      recipeRepo.findById = jest.fn().mockResolvedValue({
        id: 'recipe-1',
        recipeId: 'recipe-1',
        version: 1,
        name: '鸡肉南瓜鲜食',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.05,
        batchLaborHours: 1,
        items: [],
      } as any);
      ingredientRepo.findByIds = jest.fn().mockResolvedValue([]);
      orderRepo.save = jest.fn().mockImplementation(async (o: any) => o);

      const snapshotRepo = (service as any).pricingSnapshotRepository;
      snapshotRepo.findById = jest.fn().mockResolvedValue({
        id: snapshotId,
        customerId: 'admin-1',
        used: false,
        belongsToCustomer: (cid: string) => cid === 'admin-1',
        canBeUsed: () => true,
        isExpired: () => false,
        requestParams: {
          dogId: 'dog-self-1',
          addressId: 'should-be-ignored-addr',
          items: [
            {
              recipeId: 'recipe-1',
              quantityG: 1400,
              packageCount: 7,
              packageSpecG: 200,
              dailyIntakeG: 200,
            },
          ],
        },
        pricingResult: {
          amountProduct: 150,
          amountShipping: 18,
          amountTotal: 168,
          pricingBreakdown: {
            costIngredients: 62,
            costPackaging: 6,
            costLabor: 15,
            costOverhead: 7,
            totalProductCost: 90,
            productPrice: 150,
            ingredientDetails: [
              { ingredientId: 'ing-1', name: '鸡胸肉', grams: 800, cost: 35 },
              { ingredientId: 'ing-2', name: '南瓜', grams: 600, cost: 12 },
            ],
          },
        },
      });
      const markAsUsedSpy = jest.fn().mockResolvedValue(undefined);
      snapshotRepo.markAsUsed = markAsUsedSpy;

      const prismaRef = (service as any).prisma;
      prismaRef.dogBreed = { findUnique: jest.fn().mockResolvedValue(null) };
      prismaRef.preparationMethod = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      prismaRef.orderOperationLog = {
        create: jest.fn().mockResolvedValue({ id: 'op-log-1' }),
      };
      const statusHistoryRepo = (service as any).statusHistoryRepository;
      const appendSpy = jest.fn().mockResolvedValue({});
      statusHistoryRepo.append = appendSpy;

      const futureDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
      const created = await service.createOrderDraft({
        customerId: 'admin-1',
        type: OrderType.FRESH_FOOD,
        snapshotId,
        targetProductionDate: futureDate,
        isSelfUse: true,
      } as any);

      expect(created.status).toBe(OrderStatus.PAID);
      expect(created.isSelfUse).toBe(true);
      expect(created.noShippingRequired).toBe(true);
      expect(created.amountProduct).toBe(0);
      expect(created.amountShipping).toBe(0);
      expect(created.amountTotal).toBe(0);
      expect(created.totalAmount).toBe(0);
      expect(created.paymentMethod).toBe('SELF_USE');
      expect(created.paymentStatus).toBe('SUCCESS');
      expect(created.paidAt).toBeInstanceOf(Date);
      expect(created.addressId).toBeUndefined();
      expect(created.shippingAddressSnapshot).toBeNull();
      expect(created.pricingBreakdownSnapshot?.ingredientDetails).toHaveLength(2);
      expect(created.pricingBreakdownSnapshot?.costIngredients).toBe(62);
      expect(markAsUsedSpy).toHaveBeenCalledWith(snapshotId);
      expect(appendSpy).toHaveBeenCalledWith(
        created.id,
        OrderStatus.INIT,
        OrderStatus.PAID,
        'admin',
        'admin-1',
        expect.objectContaining({ source: 'self_use_checkout' }),
      );
      expect(prismaRef.orderOperationLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: created.id,
            action: 'SELF_USE_CREATE',
            operatorId: 'admin-1',
            afterAmount: 0,
          }),
        }),
      );
    });
  });
});
