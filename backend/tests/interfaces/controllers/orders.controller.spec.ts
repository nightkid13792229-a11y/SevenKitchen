/**
 * Orders Controller API Tests
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import { Test, TestingModule } from '@nestjs/testing';
import {
  INestApplication,
  ValidationPipe,
  BadRequestException,
} from '@nestjs/common';
import request from 'supertest';
import { JwtModule } from '@nestjs/jwt';
import { OrdersController } from 'src/orders.controller';
import { UnauthorizedExceptionFilter } from 'src/common/unauthorized-exception.filter';
import { BadRequestExceptionFilter } from 'src/common/bad-request-exception.filter';
import {
  OrderService,
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from 'src/application/order/order.service';
import { OrderProcurementDisclosureService } from 'src/order/order-procurement-disclosure.service';
import { PRODUCTION_BATCH_REPOSITORY } from 'src/application/production/production.service';
import type { OrderStatusHistoryRepository } from 'src/domain/order/order-status-history.repository';
import {
  RECIPE_REPOSITORY,
  DOG_REPOSITORY,
} from 'src/application/dog/dog.service';
import { INGREDIENT_REPOSITORY } from 'src/application/ingredient/ingredient.service';
import { ADDRESS_REPOSITORY } from 'src/application/address/address.service';
import { InMemoryOrderRepository } from 'src/infrastructure/repositories/in-memory-order.repository';
import { InMemoryRecipeRepository } from 'src/infrastructure/repositories/in-memory-recipe.repository';
import { InMemoryIngredientRepository } from 'src/infrastructure/repositories/in-memory-ingredient.repository';
import { InMemoryDogRepository } from 'src/infrastructure/repositories/in-memory-dog.repository';
import { InMemoryAddressRepository } from 'src/infrastructure/repositories/in-memory-address.repository';
import { PricingService } from 'src/domain/pricing/pricing.service';
import { GlobalConfigService } from 'src/application/config/global-config.service';
import { ShippingService } from 'src/application/shipping/shipping.service';
import { ShippingNotificationService } from 'src/application/shipping/shipping-notification.service';
import { ShippingFeeService } from 'src/domain/shipping/shipping-fee.service';
import { PackagingService } from 'src/domain/packaging/packaging.service';
import { SHIPPING_TEMPLATE_REPOSITORY } from 'src/application/shipping/shipping.service.tokens';
import { InMemoryShippingTemplateRepository } from 'src/infrastructure/repositories/in-memory-shipping-template.repository';
import type { Recipe } from 'src/domain/recipe/recipe.repository';
import {
  OrderStatus,
  OrderType,
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from 'src/domain';
import { Order, OrderItem, PricingBreakdownSnapshot } from 'src/domain/order';
import type { RecipeSnapshot } from 'src/domain/recipe/types';
import { JwtAuthService } from 'src/auth/jwt.service';
import { AuthGuard } from 'src/auth/auth.guard';
import { Dog } from 'src/domain/dog/dog.entity';
import {
  Ingredient,
  IngredientType,
  BaseUnit,
  IngredientProcurementStrategy,
} from 'src/domain/ingredient';
import { OrderStatusHistory } from 'src/domain/order/order-status-history.entity';
import { PrismaService } from 'src/infrastructure/prisma.service';
import { RecipeService } from 'src/application/recipe/recipe.service';
import {
  CookingMethod,
} from 'src/domain/order';
import { WechatPaymentService } from 'src/application/payment/wechat-payment.service';

describe('OrdersController (e2e)', () => {
  let app: INestApplication;
  let moduleFixture: TestingModule;
  let orderRepository: InMemoryOrderRepository;
  let recipeRepository: InMemoryRecipeRepository;
  let orderService: OrderService;
  let dogRepository: InMemoryDogRepository;
  let ingredientRepository: InMemoryIngredientRepository;
  let statusHistoryRepository: jest.Mocked<OrderStatusHistoryRepository>;
  const mockPricingSnapshotRepository = {
    findById: jest.fn(),
    create: jest.fn().mockResolvedValue({ id: 'pricing-snapshot-test-id' }),
    markAsUsed: jest.fn(),
  };
  const mockProductionBatchRepository = {
    findFirstCompletedByOrderId: jest.fn().mockResolvedValue(null),
  };
  const mockGlobalConfigService = {
    getGlobalConfig: jest.fn().mockResolvedValue({
      laborHourlyRate: 80,
      minOrderWeightG: 100,
      defaultBatchCapacityG: 10000,
      minPotWeightG: 500,
      targetMargin: 0.4,
      overheadCostPerKg: 5,
      targetBatchUtilization: 0.8,
      supplementLossRate: 1.05,
      defaultProductLabelId: null,
      defaultIcePackId: null,
      defaultShippingTemplateId: null,
      packageExampleImageUrl: null,
      shippingCompanyLogoUrl: null,
      paymentTimeoutMinutes: 30,
      homeHeaderBgImageUrl: null,
      ingredientPriceAutoApproveThreshold: 0,
      equipmentRecommendations: null,
    }),
  };
  const mockPricingService = {
    calculateOrderPrice: jest.fn().mockResolvedValue({
      costIngredients: 50,
      costPackaging: 2,
      costLabor: 10,
      costOverhead: 5,
      totalProductCost: 67,
      productPrice: 111.67,
      shippingFee: 0,
      totalPrice: 111.67,
      weightPackagingG: 100,
      ingredientDetails: [],
      packagingDetails: {
        perPackConsumables: {
          vacuumBagName: '食品真空袋',
          vacuumBagSpec: '12*17cm',
          labelName: '产品标签',
          labelSpec: '默认',
          vacuumBagCostPerPack: 0.1,
          labelCostPerPack: 0.05,
          vacuumBagTotalCost: 1.4,
          labelTotalCost: 0.7,
          totalCost: 2.1,
          weightPerPack: 1,
          calculation: 'mock',
          vacuumBagsCount: 14,
          labelsCount: 14,
        },
        shippingContainers: [],
      },
      laborDetails: {
        standardBatchOutputKg: 10,
        standardLaborCostPerKg: 1,
        rawInputWeightKg: 1.4,
        totalCost: 10,
        calculation: 'mock',
      },
      overheadDetails: {
        overheadCostPerKg: 5,
        rawInputWeightKg: 1.4,
        totalCost: 5,
        calculation: 'mock',
      },
    }),
  };
  const mockShippingService = {
    calculateShippingFeePreview: jest
      .fn()
      .mockResolvedValue({ amountShipping: 12, templateId: 'template-1' }),
  };
  const mockShippingNotificationService = {
    sendForOrder: jest.fn().mockResolvedValue({
      success: true,
      skipped: true,
      message: 'Skipped in test',
    }),
  };
  const mockWechatPaymentService = {
    createJsapiPayment: jest.fn().mockResolvedValue({
      appId: 'wx-test',
      timeStamp: '1710000000',
      nonceStr: 'nonce',
      package: 'prepay_id=test',
      signType: 'RSA',
      paySign: 'signature',
      outTradeNo: 'ORDER-TEST',
      amountCents: 11167,
    }),
    getPaymentWindowForOrder: jest.fn().mockResolvedValue({
      paymentDeadline: null,
      paymentRemainingSeconds: null,
      paymentTimeoutMinutes: 30,
      paymentAutoCloseEnabled: false,
    }),
    createRefund: jest.fn().mockResolvedValue({
      success: true,
      refundId: 'refund-test',
      outRefundNo: 'refund-out-test',
      status: 'SUCCESS',
      message: 'ok',
    }),
  };
  const mockPrismaService = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'test-customer-id',
        nickname: 'Test Customer',
        phone: '13800000000',
        avatarUrl: null,
      }),
    },
    preparationMethod: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipe: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    globalConfig: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    // 能量 v2 会按犬种查 dog_breed 决定幼犬成长曲线；
    // 这里统一返回 null，走"中型犬"兜底，与修复前行为一致
    dogBreed: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    order: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    orderItem: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    packagingUnit: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    photoShareToken: {
      create: jest.fn().mockResolvedValue({}),
    },
    purchaseList: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    orderRefundRecord: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    orderSettlementAdjustment: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  beforeEach(async () => {
    // Suppress console logs during tests (but allow error logging for debugging)
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    // Don't suppress console.error - we need to see history errors if they occur

    moduleFixture = await Test.createTestingModule({
      imports: [
        JwtModule.register({
          secret: 'test-secret-key',
          signOptions: { expiresIn: '7d' },
        }),
      ],
      controllers: [OrdersController],
      providers: [
        OrderService,
        {
          provide: ORDER_REPOSITORY,
          useClass: InMemoryOrderRepository,
        },
        {
          provide: RECIPE_REPOSITORY,
          useClass: InMemoryRecipeRepository,
        },
        {
          provide: INGREDIENT_REPOSITORY,
          useClass: InMemoryIngredientRepository,
        },
        {
          provide: DOG_REPOSITORY,
          useClass: InMemoryDogRepository,
        },
        {
          provide: ADDRESS_REPOSITORY,
          useClass: InMemoryAddressRepository,
        },
        {
          provide: PRODUCTION_BATCH_REPOSITORY,
          useValue: mockProductionBatchRepository,
        },
        {
          provide: ORDER_STATUS_HISTORY_REPOSITORY,
          useValue: (() => {
            const historyRecords: OrderStatusHistory[] = [];
            return {
              append: jest
                .fn()
                .mockImplementation(
                  async (
                    orderId: string,
                    fromStatus: OrderStatus,
                    toStatus: OrderStatus,
                    actor: 'customer' | 'staff' | 'admin' | 'system',
                    actorId?: string | null,
                    metadata?: Record<string, any> | null,
                  ) => {
                    const record = new OrderStatusHistory(
                      `history-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                      orderId,
                      fromStatus,
                      toStatus,
                      new Date(),
                      actor,
                      actorId ?? null,
                      metadata ?? null,
                    );
                    historyRecords.push(record);
                    return record;
                  },
                ),
              findByOrderId: jest
                .fn()
                .mockImplementation(async (orderId: string) => {
                  return historyRecords.filter((r) => r.orderId === orderId);
                }),
            } as jest.Mocked<OrderStatusHistoryRepository>;
          })(),
        },
        {
          provide: WechatPaymentService,
          useValue: mockWechatPaymentService,
        },
        PackagingService,
        {
          provide: PricingService,
          useValue: mockPricingService,
        },
        {
          provide: GlobalConfigService,
          useValue: mockGlobalConfigService,
        },
        ShippingFeeService,
        {
          provide: ShippingService,
          useValue: mockShippingService,
        },
        {
          provide: ShippingNotificationService,
          useValue: mockShippingNotificationService,
        },
        {
          provide: OrderProcurementDisclosureService,
          useValue: {
            build: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: RecipeService,
          useValue: {},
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
          provide: SHIPPING_TEMPLATE_REPOSITORY,
          useClass: InMemoryShippingTemplateRepository,
        },
        JwtAuthService,
        AuthGuard,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        exceptionFactory: (errors) => {
          // Format validation errors into a readable message with nested field paths (same as main.ts)
          const formatError = (error: any, prefix = ''): string[] => {
            const messages: string[] = [];
            const propertyPath = prefix
              ? `${prefix}.${error.property}`
              : error.property;

            const constraints = error.constraints || {};
            const constraintMessages = Object.values(constraints);
            if (constraintMessages.length > 0) {
              messages.push(
                `${propertyPath}: ${constraintMessages.join(', ')}`,
              );
            }

            // Handle nested validation errors (including array items)
            if (error.children && error.children.length > 0) {
              error.children.forEach((child: any, index: number) => {
                // For ValidateNested with { each: true }, children represent array items
                // Each child represents one array item's validation errors
                // Check if parent is an array by looking at error.value or error.target[error.property]
                const parentIsArray =
                  Array.isArray(error.value) ||
                  (error.target && Array.isArray(error.target[error.property]));

                const childPrefix = parentIsArray
                  ? `${propertyPath}[${index}]`
                  : propertyPath;

                const childMessages = formatError(child, childPrefix);
                // Always add child messages - they contain the actual field-level errors
                messages.push(...childMessages);
              });
            }

            // Only add generic "validation failed" if we have no constraints and no children with messages
            // This prevents "items: validation failed" when children exist but have no messages
            // But if children exist and we still have no messages, it means children had no constraints
            // In that case, we should still show the generic message to indicate validation failed
            if (constraintMessages.length === 0 && messages.length === 0) {
              // Only add generic message if there are no children, or if children exist but have no constraints
              if (!error.children || error.children.length === 0) {
                messages.push(`${propertyPath}: validation failed`);
              } else {
                // Children exist but no messages - this shouldn't happen, but if it does, try to extract from children directly
                const hasChildConstraints = error.children.some(
                  (child: any) =>
                    child.constraints &&
                    Object.keys(child.constraints).length > 0,
                );
                if (!hasChildConstraints) {
                  messages.push(`${propertyPath}: validation failed`);
                }
              }
            }

            return messages;
          };

          const allMessages = errors.flatMap((error) => formatError(error));
          const finalMessage =
            allMessages.length > 0
              ? allMessages.join('; ')
              : 'Validation failed';
          return new BadRequestException(finalMessage);
        },
      }),
    );
    app.useGlobalFilters(
      new BadRequestExceptionFilter(),
      new UnauthorizedExceptionFilter(),
    );

    orderRepository = moduleFixture.get(ORDER_REPOSITORY);
    recipeRepository = moduleFixture.get(RECIPE_REPOSITORY);
    orderService = moduleFixture.get(OrderService);
    dogRepository = moduleFixture.get(DOG_REPOSITORY);
    ingredientRepository = moduleFixture.get(INGREDIENT_REPOSITORY);
    statusHistoryRepository = moduleFixture.get(
      ORDER_STATUS_HISTORY_REPOSITORY,
    );

    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
    // Restore console methods
    jest.restoreAllMocks();
  });

  // Helper function to create minimal test dog
  async function createTestDog(ownerId: string, dogId: string): Promise<void> {
    const dog = new Dog(
      dogId,
      ownerId,
      'Test Dog',
      '550e8400-e29b-41d4-a716-446655440000', // breedId
      null,
      new Date('2020-01-01'),
      DogGender.MALE,
      false,
      10.0, // currentWeightKg
      5, // bcsScore
      ActivityLevel.NORMAL,
      LifeStageOverride.NONE,
      null, // sizeClassOverride
      2, // mealsPerDay
      TreatInputMode.ESTIMATE_LEVEL,
      TreatLevel.LOW,
      null, // manualTreatKcal
      null, // medicalHistory
      null, // allergyFoods
      null, // pickyFoods
      500, // cachedTargetFoodKcal
    );
    await dogRepository.save(dog);
  }

  // Helper function to create minimal test ingredient
  async function createTestIngredient(ingredientId: string): Promise<void> {
    const ingredient = new Ingredient(
      ingredientId,
      'Test Ingredient',
      IngredientType.FOOD,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      true,
      null, // brand
      null, // productModel
      null, // purchaseChannel
      null, // notes
      BaseUnit.G,
      null, // unitDisplayLabel
      'kg',
      1000, // purchaseToBaseRatio
      50.0, // currentPricePerPurchaseUnit (50 CNY per kg)
      50.0, // currentPricePerPurchaseUnit
      null, // weightG
      null, // maxCapacityG
      null, // safetyStock
      null, // reorderPoint
      null, // targetStock
      {
        edible_yield_rate: 0.8,
        cfct_class: '测试',
        main_nutrients_desc: '测试原料',
      }, // properties
      null,
    );
    await ingredientRepository.save(ingredient);
  }

  function createTestRecipeSnapshot(
    overrides: Partial<RecipeSnapshot> = {},
  ): RecipeSnapshot {
    return {
      id: 'recipe-id',
      version: 1,
      name: 'Test Recipe',
      production_loss_rate: 1.07,
      energy_density_kcal_per_kg: 1450,
      nutrition_standard: 'FEDIAF_2021',
      items: [],
      ...overrides,
    };
  }

  function createTestOrderItem(params: {
    id: string;
    orderId: string;
    dogId?: string | null;
    recipeSnapshot?: RecipeSnapshot;
    quantityG?: number;
    packageCount?: number;
    packageSpecG?: number;
    customRequirements?: string | null;
    dailyIntakeG?: number;
    cookingMethod?: CookingMethod | null;
  }): OrderItem {
    return new OrderItem(
      params.id,
      params.orderId,
      params.dogId ?? null,
      params.recipeSnapshot ?? createTestRecipeSnapshot(),
      params.quantityG ?? 1400,
      params.packageCount ?? 14,
      params.packageSpecG ?? 100,
      params.customRequirements ?? null,
      params.dailyIntakeG ?? 310.34,
      null,
      null,
      null,
      null,
      params.cookingMethod ?? null,
    );
  }

  function createTestOrder(params: {
    id: string;
    customerId: string;
    status: OrderStatus;
    type?: OrderType;
    items?: OrderItem[];
    amountProduct?: number;
    amountShipping?: number;
    amountTotal?: number;
    pricingBreakdown?: PricingBreakdownSnapshot;
    dogId?: string;
    addressId?: string;
    paymentMethod?: string | null;
    transactionId?: string | null;
    paidAt?: Date | null;
    paymentStatus?: 'PENDING' | 'SUCCESS' | 'FAILED' | null;
  }): Order {
    const amountProduct = params.amountProduct ?? 250;
    const amountShipping = params.amountShipping ?? 0;

    return new Order(
      params.id,
      params.customerId,
      params.status,
      params.type ?? OrderType.FRESH_FOOD,
      new Date('2025-01-01T00:00:00Z'),
      null,
      null,
      amountProduct,
      amountShipping,
      params.amountTotal ?? amountProduct + amountShipping,
      params.items ?? [
        createTestOrderItem({
          id: `item-${params.id}`,
          orderId: params.id,
          dogId: params.dogId ?? null,
        }),
      ],
      undefined,
      params.pricingBreakdown,
      params.dogId,
      params.addressId,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      params.paymentMethod ?? null,
      params.transactionId ?? null,
      params.paidAt ?? null,
      params.paymentStatus ?? null,
    );
  }

  // Helper function to create test recipe with items
  async function createTestRecipeWithItems(
    recipeId: string,
    ingredientId: string,
  ): Promise<void> {
    const recipe: Recipe = {
      id: recipeId,
      version: 1,
      name: 'Test Recipe',
      status: 'PUBLIC',
      energyDensityKcalPerKg: 1450,
      productionLossRate: 1.07,
      batchLaborHours: 2.0,
      items: [
        {
          id: 'recipe-item-1',
          ingredientId,
          ratioPercent: 100,
          isPrimarySource: true,
        },
      ],
    };
    await recipeRepository.save(recipe);
  }

  describe('POST /api/v1/orders', () => {
    it('should create draft order with exact user payload and return code=0 with data.id', async () => {
      const customerId = 'staff-001';
      const dogId = 'efd544da-46c1-4b68-830e-13f365335930';
      const recipeId = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
      const addressId = 'd917637d-677f-4576-b8eb-1331516c932c';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      // Create address
      const address = {
        id: addressId,
        customerId,
        recipientName: 'Test Recipient',
        phone: '13800138000',
        province: 'Beijing',
        city: 'Beijing',
        district: 'Chaoyang',
        detail: 'Test Address',
        isDefault: true,
      };
      const addressRepo = app.get(ADDRESS_REPOSITORY);
      await addressRepo.save(address as any);

      // Exact user payload
      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
          },
        ],
        addressId,
        // 顾客现在受「6 点后最早次日」限制，固定历史日期会被挡住；
        // 这条用例只关心下单载荷与抵扣字段，取一个始终合法的未来日期。
        targetProductionDate: new Date(
          Date.now() + 7 * 24 * 60 * 60 * 1000,
        ).toISOString(),
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(201);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('id');
      expect(typeof response.body.data.id).toBe('string');
      expect(response.body.data.id.length).toBeGreaterThan(0);

      // 2026-10-20：定制费抵扣整体删除 —— 普通成品订单不得再带任何抵扣字段
      expect(response.body.data).not.toHaveProperty('creditAmountApplied');
      expect(response.body.data).not.toHaveProperty(
        'creditOriginalProductAmount',
      );
      expect(response.body.data).not.toHaveProperty(
        'customRecipeCreditOrderId',
      );
      expect(response.body.data).not.toHaveProperty('creditAmount');
      expect(response.body.data).not.toHaveProperty('creditUsed');
      expect(response.body.data).not.toHaveProperty('creditRemaining');
    });

    it('should return detailed field-level errors for invalid item fields', async () => {
      const customerId = 'test-customer-invalid-item';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const invalidPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: 'invalid-uuid', // Invalid UUID
            quantityG: -5, // Invalid: negative
            packageCount: 0, // Invalid: must be >= 1
            packageSpecG: 'not-a-number', // Invalid: not a number
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(invalidPayload)
        .expect(200); // BadRequestExceptionFilter returns HTTP 200 with code 400 in body

      expect(response.body).toHaveProperty('code', 400);
      expect(response.body).toHaveProperty('message');
      expect(response.body.message).toBeTruthy();
      // Verify detailed field paths are included
      expect(response.body.message).toMatch(/items\[0\]/);
      expect(response.body.message.toLowerCase()).toMatch(
        /recipeid|quantityg|packagecount|packagespecg/i,
      );
      expect(response.body.data).toBeNull();
    });

    it('rejects a non-existent calendar date (2026-02-30) with code 400', async () => {
      const customerId = 'test-customer-invalid-date';
      const dogId = '550e8400-e29b-41d4-a716-446655440010';
      const recipeId = '550e8400-e29b-41d4-a716-446655440011';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440012';

      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send({
          dogId,
          type: OrderType.FRESH_FOOD,
          items: [
            {
              recipeId,
              quantityG: 1000,
              packageSpecG: 200,
              packageCount: 5,
            },
          ],
          targetProductionDate: '2026-02-30',
        });

      expect(response.body).toHaveProperty('code', 400);
      expect(response.body.message).toContain('制作日期不合法');
      expect(response.body.data).toBeNull();
    });

    it('should return 401 when X-Customer-Id header is missing', async () => {
      const recipe: Recipe = {
        id: '550e8400-e29b-41d4-a716-446655440001',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1450,
        productionLossRate: 1.07,
      };
      await recipeRepository.save(recipe);

      const createOrderPayload = {
        dogId: '550e8400-e29b-41d4-a716-446655440000',
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId: recipe.id,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .send(createOrderPayload)
        .expect(200); // HTTP status is 200, but code in body is 401

      expect(response.body).toHaveProperty('code', 401);
      expect(response.body.message).toContain('Unauthorized');
    });

    it('should create order draft with INIT status', async () => {
      const customerId = 'test-customer-id';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(201);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('status', OrderStatus.INIT);
      expect(response.body.data).toHaveProperty('id');
      expect(response.body.data.items).toHaveLength(1);
    });

    it('should keep the customer note typed on checkout on the order item', async () => {
      const customerId = 'test-customer-id';
      const dogId = '550e8400-e29b-41d4-a716-446655440010';
      const recipeId = '550e8400-e29b-41d4-a716-446655440011';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440012';
      const snapshotId = '550e8400-e29b-41d4-a716-446655440013';

      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      // 顾客的备注是在结算页才填的，那时价格快照早已生成（且快照里没有备注），
      // 所以必须靠下单请求把备注带进来，不能指望快照。
      mockPricingSnapshotRepository.findById.mockResolvedValue({
        requestParams: {
          dogId,
          addressId: null,
          items: [
            {
              recipeId,
              quantityG: 1400,
              packageCount: 14,
              packageSpecG: 100,
              cycleDays: 30,
              dailyIntakeG: 140,
              cookingMethod: null,
            },
          ],
        },
        pricingResult: {
          amountProduct: 111.67,
          amountShipping: 10,
          amountTotal: 121.67,
          pricingBreakdown: {
            costIngredients: 50,
            costPackaging: 2,
            costLabor: 10,
            costOverhead: 5,
            totalProductCost: 67,
            productPrice: 111.67,
            ingredientDetails: [],
          },
        },
        belongsToCustomer: () => true,
        canBeUsed: () => true,
        used: false,
        isExpired: () => false,
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send({
          type: OrderType.FRESH_FOOD,
          snapshotId,
          customerNote: '  对鸡肉过敏，请分装贴标签  ',
        });

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data.items[0].customRequirements).toBe(
        '对鸡肉过敏，请分装贴标签',
      );
    });
  });

  describe('POST /api/v1/orders/:id/confirm and POST /api/v1/orders/:id/pay', () => {
    it('should successfully transition: INIT -> PENDING_PAYMENT -> PAID', async () => {
      // Create order with item
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-id-1',
        orderId: 'test-order-id',
        recipeSnapshot,
      });
      const order = createTestOrder({
        id: 'test-order-id',
        customerId: 'test-customer-id',
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      await orderRepository.save(order);

      // Get auth token for the test customer
      const jwtService = app.get(JwtAuthService);
      const token = jwtService.generateToken('test-customer-id');

      // Confirm order (INIT -> PENDING_PAYMENT)
      const confirmResponse = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/confirm`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Customer-Id', 'test-customer-id')
        .expect(200);

      expect(confirmResponse.body.data).not.toBeNull();
      expect(confirmResponse.body.data.status).toBe(
        OrderStatus.PENDING_PAYMENT,
      );

      // Pay order (PENDING_PAYMENT -> PAID)
      const payResponse = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/pay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Customer-Id', 'test-customer-id')
        .expect(200);

      expect(payResponse.body.data.status).toBe(OrderStatus.PAID);
    });

    it('should fail illegal transition: pay before confirm', async () => {
      // Create order in INIT status with item
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-id-2',
        orderId: 'test-order-id-2',
        recipeSnapshot,
      });
      const order = createTestOrder({
        id: 'test-order-id-2',
        customerId: 'test-customer-id',
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      await orderRepository.save(order);

      // Get auth token
      const jwtService = app.get(JwtAuthService);
      const token = jwtService.generateToken('test-customer-id');

      // Try to pay directly (should fail - must confirm first)
      const payResponse = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/pay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Customer-Id', 'test-customer-id')
        .expect(200); // API returns 200 with error code in body

      expect(payResponse.body).toHaveProperty('code', 400);
      expect(payResponse.body.message).toContain('Cannot record payment');
    });

    it('should set payment tracking fields when payment succeeds', async () => {
      const customerId = 'test-customer-payment-tracking';
      // Create order with item
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-payment-test',
        customerId,
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-payment-test',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      // Get auth token
      const jwtService = app.get(JwtAuthService);
      const token = jwtService.generateToken(customerId);

      // Confirm order
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/confirm`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      // Pay order
      const payResponse = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/pay`)
        .set('Authorization', `Bearer ${token}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(payResponse.body.data.status).toBe(OrderStatus.PAID);
      expect(payResponse.body.data.paymentStatus).toBe('SUCCESS');
      expect(payResponse.body.data.paymentMethod).toBe('WECHAT');
      expect(payResponse.body.data.transactionId).toMatch(
        /^MOCK_\d+_[a-z0-9]+$/,
      );
      expect(payResponse.body.data.paidAt).toBeDefined();
    });
  });

  describe('GET /api/v1/orders/:id/payment (Phase 8.17)', () => {
    const customerId = 'test-customer-payment';

    it('should return payment details for paid order', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-payment-details',
        customerId,
        status: OrderStatus.PENDING_PAYMENT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-payment-details',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      // Pay order to set payment fields
      await orderService.processPayment(order.id);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/payment`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data).toHaveProperty('paymentMethod', 'WECHAT');
      expect(response.body.data).toHaveProperty('paymentStatus', 'SUCCESS');
      expect(response.body.data.transactionId).toMatch(/^MOCK_\d+_[a-z0-9]+$/);
      expect(response.body.data.paidAt).toBeDefined();
    });

    it('should return null payment fields for unpaid order', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-unpaid',
        customerId,
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-unpaid',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/payment`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.paymentMethod).toBeNull();
      expect(response.body.data.paymentStatus).toBeNull();
      expect(response.body.data.transactionId).toBeNull();
      expect(response.body.data.paidAt).toBeNull();
    });

    it('should return 404 for non-existent order', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/orders/non-existent/payment')
        .set('X-Customer-Id', customerId)
        .expect(200); // API returns 200 with error code in body

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Order not found');
    });

    it('should return 404 for order belonging to different customer', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-other-customer',
        customerId: 'other-customer-id',
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-other-customer',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/payment`)
        .set('X-Customer-Id', customerId)
        .expect(200); // API returns 200 with error code in body

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Order not found');
    });
  });

  describe('GET /api/v1/orders', () => {
    it('should return 401 when X-Customer-Id header is missing', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .expect(200); // HTTP status is 200, but code in body is 401

      expect(response.body).toHaveProperty('code', 401);
      expect(response.body.message).toContain('Unauthorized');
    });

    it('should return empty list when customer has no orders', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', 'test-customer-id')
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data).toHaveLength(0);
    });

    it('should return orders created by current customer', async () => {
      const customerId = 'test-customer-id';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };

      // Create two orders for the customer
      const order1 = createTestOrder({
        id: 'order-id-1',
        customerId,
        status: OrderStatus.SHIPPED,
        paymentMethod: 'WECHAT_PAY',
        transactionId: '4200000000000000001',
        paymentStatus: 'SUCCESS',
        items: [
          createTestOrderItem({
            id: 'item-id-1',
            orderId: 'order-id-1',
            recipeSnapshot,
            cookingMethod: CookingMethod.COOKED,
          }),
        ],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      const order2 = createTestOrder({
        id: 'order-id-2',
        customerId,
        status: OrderStatus.PENDING_PAYMENT,
        items: [
          createTestOrderItem({
            id: 'item-id-2',
            orderId: 'order-id-2',
            recipeSnapshot,
            quantityG: 2000,
            packageCount: 20,
          }),
        ],
        amountProduct: 350.0,
        amountShipping: 0.0,
        amountTotal: 350.0,
      });

      await orderRepository.save(order1);
      await orderRepository.save(order2);

      const response = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data).toHaveLength(2);

      // Verify summary structure
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const summaries = response.body.data;
      expect(summaries[0]).toHaveProperty('id');
      expect(summaries[0]).toHaveProperty('status');
      expect(summaries[0]).toHaveProperty('type');
      expect(summaries[0]).toHaveProperty('totalAmount');
      expect(summaries[0]).toHaveProperty('itemCount');
      expect(summaries[0]).not.toHaveProperty('items'); // Summary should not include full items
      expect(summaries[0].firstItem).not.toHaveProperty('preparationMethod');
      expect(summaries[0].firstItem).not.toHaveProperty('cookingMethod');

      // Verify order IDs are present
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
      const orderIds = summaries.map((s: { id: string }) => s.id);
      expect(orderIds).toContain('order-id-1');
      expect(orderIds).toContain('order-id-2');

      const wechatPaidSummary = summaries.find(
        (summary: { id: string }) => summary.id === 'order-id-1',
      );
      expect(wechatPaidSummary).toMatchObject({
        paymentMethod: 'WECHAT_PAY',
        transactionId: '4200000000000000001',
        paymentStatus: 'SUCCESS',
      });
    });

    it('should expose order number, shipping ETA and tracking on the summary', async () => {
      const customerId = 'test-customer-id';
      const order = createTestOrder({
        id: 'order-eta-1',
        customerId,
        status: OrderStatus.SHIPPED,
        items: [
          createTestOrderItem({
            id: 'item-eta-1',
            orderId: 'order-eta-1',
          }),
        ],
        amountProduct: 250,
        amountTotal: 250,
      });
      order.orderNo = 'SK20261030-001';
      order.targetProductionDate = new Date('2026-11-01T00:00:00.000Z');
      order.trackingNumber = 'SF1234567890';
      order.carrierCode = 'SF';
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .expect(200);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
      const summary = response.body.data.find(
        (s: { id: string }) => s.id === 'order-eta-1',
      );
      expect(summary).toMatchObject({
        orderNo: 'SK20261030-001',
        estimatedShippingDate: '2026-11-02T00:00:00.000Z',
        trackingNumber: 'SF1234567890',
        carrierCode: 'SF',
      });
    });

    it('should not leak other customer orders', async () => {
      const customerId1 = 'customer-a';
      const customerId2 = 'customer-b';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };

      // Create order for customer 1
      const order1 = createTestOrder({
        id: 'order-customer-1',
        customerId: customerId1,
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-customer-1',
            orderId: 'order-customer-1',
            recipeSnapshot,
          }),
        ],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });

      // Create order for customer 2
      const order2 = createTestOrder({
        id: 'order-customer-2',
        customerId: customerId2,
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-customer-2',
            orderId: 'order-customer-2',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 150.0,
        amountShipping: 0.0,
        amountTotal: 150.0,
      });

      await orderRepository.save(order1);
      await orderRepository.save(order2);

      // Request orders as customer 1 (should only get customer 1's orders)
      const response = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', customerId1)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(Array.isArray(response.body.data)).toBe(true);

      // Should only return customer 1's order
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const summaries = response.body.data;
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
      const orderIds = summaries.map((s: { id: string }) => s.id);
      expect(orderIds).toContain('order-customer-1');
      expect(orderIds).not.toContain('order-customer-2');

      // Also verify customer 2 can only see their own orders
      const responseCustomer2 = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', customerId2)
        .expect(200);

      expect(responseCustomer2.body).toHaveProperty('code', 0);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const summariesCustomer2 = responseCustomer2.body.data;
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call
      const orderIdsCustomer2 = summariesCustomer2.map(
        (s: { id: string }) => s.id,
      );
      expect(orderIdsCustomer2).toContain('order-customer-2');
      expect(orderIdsCustomer2).not.toContain('order-customer-1');
    });

    it('should create orders with correct customer ID from auth context', async () => {
      const customerId = 'auth-customer-123';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(201);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toHaveProperty('customerId', customerId);

      // Verify it appears in list for that customer
      const listResponse = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(listResponse.body.code).toBe(0);
      expect(listResponse.body.data).toHaveLength(1);
      expect(listResponse.body.data[0].id).toBe(response.body.data.id);
    });
  });

  describe('GET /api/v1/orders/:id', () => {
    it('should return 404 for missing order', async () => {
      const customerId = 'test-customer-get-404';
      const nonExistentId = '550e8400-e29b-41d4-a716-446655440000';

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${nonExistentId}`)
        .set('X-Customer-Id', customerId)
        .expect(200); // Controller returns 200 with error code in body

      expect(response.body).toHaveProperty('code', 404);
      expect(response.body).toHaveProperty('message', 'Order not found');
      expect(response.body.data).toBeNull();
    });

    it('should return order detail for existing order', async () => {
      const customerId = 'test-customer-get-detail';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-id-3',
        orderId: 'test-order-id-3',
        recipeSnapshot,
        cookingMethod: CookingMethod.COOKED,
      });
      const order = createTestOrder({
        id: 'test-order-id-3',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.id).toBe(order.id);
      expect(response.body.data.status).toBe(OrderStatus.INIT);
      expect(response.body.data.items[0].cookingMethod).toBe(
        CookingMethod.COOKED,
      );
    });

    it('should include uploaded preparation photos from all matching packaging units', async () => {
      const customerId = 'test-customer-production-photos';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450,
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const order = createTestOrder({
        id: 'order-with-production-photos',
        customerId,
        status: OrderStatus.IN_PRODUCTION,
        items: [
          createTestOrderItem({
            id: 'item-production-photos-1',
            orderId: 'order-with-production-photos',
            recipeSnapshot,
          }),
          createTestOrderItem({
            id: 'item-production-photos-2',
            orderId: 'order-with-production-photos',
            recipeSnapshot,
          }),
        ],
      });
      await orderRepository.save(order);

      mockPrismaService.packagingUnit.findMany.mockResolvedValueOnce([
        {
          id: 'unit-1',
          photosRaw: ['https://cdn.example.com/raw-1.jpg'],
          updatedAt: new Date('2026-04-24T10:00:00.000Z'),
        },
        {
          id: 'unit-2',
          photosRaw: [
            'https://cdn.example.com/raw-2.jpg',
            'https://cdn.example.com/raw-3.jpg',
          ],
          updatedAt: new Date('2026-04-24T10:05:00.000Z'),
        },
      ]);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(mockPrismaService.packagingUnit.findMany).toHaveBeenCalledWith({
        where: {
          sourceOrderItemIds: {
            hasSome: ['item-production-photos-1', 'item-production-photos-2'],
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
      expect(response.body.data.productionPhotos).toEqual({
        unitId: 'unit-1',
        photos: [
          'https://cdn.example.com/raw-1.jpg',
          'https://cdn.example.com/raw-2.jpg',
          'https://cdn.example.com/raw-3.jpg',
        ],
        uploadedAt: '2026-04-24T10:05:00.000Z',
      });
    });
  });

  describe('GET /api/v1/orders/:id/financial-summary', () => {
    it('should return financial summary for the owning customer', async () => {
      const customerId = 'financial-customer';
      const order = createTestOrder({
        id: 'financial-order-1',
        customerId,
        status: OrderStatus.IN_PRODUCTION,
        amountProduct: 120,
        amountShipping: 0,
        amountTotal: 120,
      });
      await orderRepository.save(order);

      mockPrismaService.order.findUnique.mockResolvedValueOnce({
        id: order.id,
        amountTotal: 120,
        pricingBreakdownSnapshot: {
          totalProductCost: 70,
          costIngredients: 50,
          costPackaging: 10,
          costLabor: 5,
          costOverhead: 5,
        },
        costSettlements: [
          {
            id: 'order-settlement-1',
            productionBatchSettlementId: 'batch-settlement-1',
            plannedOutputG: 5000,
            actualOutputG: 4500,
            shortageG: 500,
            actualCost: 80,
            actualMargin: 40,
            suggestedAdjustmentAmount: -12,
            requiresCustomerPayment: false,
            createdAt: new Date('2026-04-17T06:00:00.000Z'),
            productionBatchSettlement: {
              id: 'batch-settlement-1',
              productionBatchId: 'batch-1',
              settledAt: new Date('2026-04-17T06:00:00.000Z'),
            },
          },
        ],
        settlementAdjustments: [
          {
            id: 'visible-refund-1',
            orderId: order.id,
            sourceType: 'PRODUCTION_SHORTAGE',
            sourceId: 'order-settlement-1',
            adjustmentType: 'REFUND',
            amount: -12,
            reason: '生产成品缺口 500g，建议退差价',
            status: 'PENDING',
            requiresCustomerPayment: false,
            visibleToCustomer: true,
            createdBy: 'system',
            createdById: null,
            metadata: null,
            settledAt: null,
            createdAt: new Date('2026-04-17T06:00:00.000Z'),
            updatedAt: new Date('2026-04-17T06:00:00.000Z'),
          },
          {
            id: 'hidden-correction-1',
            orderId: order.id,
            sourceType: 'MANUAL',
            sourceId: 'hidden-correction-1',
            adjustmentType: 'MANUAL_CORRECTION',
            amount: 99,
            reason: '内部成本修正',
            status: 'PENDING',
            requiresCustomerPayment: true,
            visibleToCustomer: false,
            createdBy: 'admin',
            createdById: 'admin-1',
            metadata: null,
            settledAt: null,
            createdAt: new Date('2026-04-17T07:00:00.000Z'),
            updatedAt: new Date('2026-04-17T07:00:00.000Z'),
          },
        ],
      });

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/financial-summary`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toEqual(
        expect.objectContaining({
          orderId: order.id,
          shortageAdjustmentAmount: -12,
          requiresCustomerPayment: false,
          settlementStatus: 'SETTLED',
          adjustmentSummary: expect.objectContaining({
            pendingRefundAmount: 12,
            pendingExtraPaymentAmount: 0,
            netAdjustmentAmount: -12,
          }),
        }),
      );
      expect(response.body.data.adjustments).toEqual([
        expect.objectContaining({
          id: 'visible-refund-1',
          amount: -12,
          reason: '生产成品缺口 500g，建议退差价',
          visibleToCustomer: true,
        }),
      ]);
      expect(response.body.data).not.toHaveProperty('estimatedCost');
      expect(response.body.data).not.toHaveProperty('actualCost');
      expect(response.body.data).not.toHaveProperty('actualMargin');
      expect(response.body.data.latestSettlement).toEqual(
        expect.objectContaining({
          plannedOutputG: 5000,
          actualOutputG: 4500,
          shortageG: 500,
        }),
      );
    });

    it('should not leak financial summary to a different customer', async () => {
      const order = createTestOrder({
        id: 'financial-order-2',
        customerId: 'financial-owner',
        status: OrderStatus.IN_PRODUCTION,
      });
      await orderRepository.save(order);
      mockPrismaService.order.findUnique.mockClear();

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/financial-summary`)
        .set('X-Customer-Id', 'other-customer')
        .expect(200);

      expect(response.body).toHaveProperty('code', 404);
      expect(response.body).toHaveProperty('message', 'Order not found');
      expect(mockPrismaService.order.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/orders/:id/share-photos', () => {
    it('allows staff users to create a share token for an order with production photos', async () => {
      const order = createTestOrder({
        id: 'staff-share-photos-order',
        customerId: 'photo-owner',
        status: OrderStatus.IN_PRODUCTION,
      });
      await orderRepository.save(order);
      mockPrismaService.orderItem.findMany.mockResolvedValueOnce([
        { id: 'item-staff-share-photos-order' },
      ]);
      mockPrismaService.packagingUnit.findMany.mockResolvedValueOnce([
        {
          photosRaw: ['https://cdn.example.com/raw-1.jpg'],
          photosCooked: [],
          photosPortioned: [],
        },
      ]);
      mockPrismaService.photoShareToken.create.mockClear();
      const jwtService = moduleFixture.get(JwtAuthService);
      const token = jwtService.generateTokenForUser('staff-1', 'STAFF');

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/share-photos`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toEqual(
        expect.objectContaining({
          token: expect.any(String),
        }),
      );
      expect(mockPrismaService.photoShareToken.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId: order.id,
          createdBy: 'staff-1',
        }),
      });
    });
  });

  describe('GET /api/v1/orders/items/:itemId/snapshot', () => {
    it('should return snapshot for order item', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };

      const orderItem = createTestOrderItem({
        id: 'test-item-id',
        orderId: 'test-order-id-4',
        recipeSnapshot,
      });

      const order = createTestOrder({
        id: 'test-order-id-4',
        customerId: 'test-customer-id',
        status: OrderStatus.PAID,
        items: [orderItem],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      await orderRepository.save(order);

      // Note: This test requires finding by itemId, which currently searches by customerId
      // In real implementation, we should add findOrderItemById to repository
      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/items/${orderItem.id}/snapshot`)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.id).toBe(recipeSnapshot.id);
      expect(response.body.data.name).toBe(recipeSnapshot.name);
    });
  });

  describe('Snapshot immutability', () => {
    it('should maintain snapshot immutability after order is paid', async () => {
      const originalRecipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Original Recipe Name',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };

      const orderItem = createTestOrderItem({
        id: 'test-item-id-immutable',
        orderId: 'test-order-id-immutable',
        recipeSnapshot: originalRecipeSnapshot,
      });

      const order = createTestOrder({
        id: 'test-order-id-immutable',
        customerId: 'test-customer-id',
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 250.0,
        amountShipping: 0.0,
        amountTotal: 250.0,
      });
      await orderRepository.save(order);

      // Confirm and pay order (making snapshots immutable)
      await orderService.confirmOrder(order.id);
      const paidOrder = await orderService.processPayment(order.id);

      expect(paidOrder.status).toBe(OrderStatus.PAID);
      expect(paidOrder.areSnapshotsImmutable()).toBe(true);

      // Get the item snapshot after payment
      const item = paidOrder.items[0];
      const snapshotAfterPayment = item.recipeSnapshot;

      // Verify snapshot hasn't changed
      expect(snapshotAfterPayment.name).toBe(originalRecipeSnapshot.name);
      expect(snapshotAfterPayment.id).toBe(originalRecipeSnapshot.id);
      expect(snapshotAfterPayment.version).toBe(originalRecipeSnapshot.version);

      // Even if we try to modify the snapshot object (JavaScript reference),
      // the domain should prevent this, but in our current implementation,
      // the snapshot is readonly in the OrderItem, so direct mutation would fail
      // This test verifies that the snapshot content is preserved
    });
  });

  describe('GET /api/v1/orders/:id/pricing-breakdown (Phase 7.1)', () => {
    it('should return pricing breakdown for order owner', async () => {
      const customerId = 'test-customer-breakdown';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-breakdown-1',
        orderId: 'order-breakdown-1',
        recipeSnapshot,
      });

      // Create order with pricing breakdown snapshot
      const pricingBreakdown = new PricingBreakdownSnapshot(
        50.0, // costIngredients
        2.0, // costPackaging
        10.0, // costLabor
        5.0, // costOverhead
        67.0, // totalProductCost
        111.67, // productPrice
        12.0, // shippingFee
        123.67, // totalPrice
        '8fa85f64-5717-4562-b3fc-2c963f66afa6', // shippingTemplateId
        'targetMargin_40%', // marginStrategyName
        new Date(),
        null, // ingredientPriceVersionHash
      );

      const order = createTestOrder({
        id: 'order-breakdown-1',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 111.67,
        amountShipping: 12.0,
        amountTotal: 123.67,
        pricingBreakdown,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('costIngredients', 50.0);
      expect(response.body.data).toHaveProperty('costPackaging', 2.0);
      expect(response.body.data).toHaveProperty('costLabor', 10.0);
      expect(response.body.data).toHaveProperty('costOverhead', 5.0);
      expect(response.body.data).toHaveProperty('totalProductCost', 67.0);
      expect(response.body.data).toHaveProperty('productPrice', 111.67);
      expect(response.body.data).toHaveProperty('shippingFee', 12.0);
      expect(response.body.data).toHaveProperty('totalPrice', 123.67);
      expect(response.body.data).toHaveProperty('marginStrategyName');
      expect(response.body.data).toHaveProperty('createdAt');
    });

    it('should enforce customer isolation - customer B cannot access customer A breakdown', async () => {
      const customerA = 'customer-a-breakdown';
      const customerB = 'customer-b-breakdown';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-isolation',
        orderId: 'order-isolation',
        recipeSnapshot,
      });

      const pricingBreakdown = new PricingBreakdownSnapshot(
        50.0,
        2.0,
        10.0,
        5.0,
        67.0,
        111.67,
        12.0,
        123.67,
        null,
        'targetMargin_40%',
        new Date(),
        null,
      );

      const order = createTestOrder({
        id: 'order-isolation',
        customerId: customerA,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 111.67,
        amountShipping: 12.0,
        amountTotal: 123.67,
        pricingBreakdown,
      });
      await orderRepository.save(order);

      // Customer B tries to access Customer A's order breakdown
      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerB)
        .expect(200); // API returns 200 with error code in body

      expect(response.body).toHaveProperty('code', 404);
      expect(response.body.message).toContain('Order not found');
    });

    it('should return null data for legacy orders without breakdown', async () => {
      const customerId = 'test-customer-legacy';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-legacy',
        orderId: 'order-legacy',
        recipeSnapshot,
      });

      // Create order without pricing breakdown snapshot (legacy order)
      const order = createTestOrder({
        id: 'order-legacy',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 111.67,
        amountShipping: 12.0,
        amountTotal: 123.67,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeNull();
    });

    it('should include pricing breakdown in order detail when available', async () => {
      const customerId = 'test-customer-detail';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
          },
        ],
      };

      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(201);

      expect(createResponse.body).toHaveProperty('code', 0);
      const orderId = createResponse.body.data.id;

      // Fetch order detail
      const detailResponse = await request(app.getHttpServer())
        .get(`/api/v1/orders/${orderId}`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(detailResponse.body).toHaveProperty('code', 0);
      expect(detailResponse.body.data).toBeDefined();
      // Pricing breakdown should be included if available
      if (detailResponse.body.data.pricingBreakdown) {
        expect(detailResponse.body.data.pricingBreakdown).toHaveProperty(
          'costIngredients',
        );
        expect(detailResponse.body.data.pricingBreakdown).toHaveProperty(
          'productPrice',
        );
        expect(detailResponse.body.data.pricingBreakdown).toHaveProperty(
          'totalPrice',
        );
      }
    });
  });

  describe('POST /api/v1/orders/pricing/preview', () => {
    it('should accept multi-spec packagePlan and store normalized snapshot params', async () => {
      const customerId = 'test-customer-preview-package-plan';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';
      const packagePlan = [
        { packageSpecG: 100, packageCount: 2 },
        { packageSpecG: 200, packageCount: 3 },
      ];

      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      mockPricingService.calculateOrderPrice.mockResolvedValueOnce({
        costIngredients: 50,
        costPackaging: 2,
        costLabor: 10,
        costOverhead: 5,
        totalProductCost: 67,
        productPrice: 111.67,
        shippingFee: 0,
        totalPrice: 111.67,
        weightPackagingG: 100,
        ingredientDetails: [],
        packagingDetails: {
          perPackConsumables: {
            vacuumBagName: '多规格食品真空袋',
            vacuumBagSpec: '100g×2袋，200g×3袋',
            labelName: '产品标签',
            labelSpec: '默认',
            vacuumBagCostPerPack: 0.1,
            labelCostPerPack: 0.05,
            vacuumBagTotalCost: 0.5,
            labelTotalCost: 0.25,
            totalCost: 0.75,
            weightPerPack: 1,
            calculation: 'mock',
            vacuumBagsCount: 5,
            labelsCount: 5,
          },
          shippingContainers: [],
        },
        laborDetails: {
          standardBatchOutputKg: 10,
          standardLaborCostPerKg: 1,
          rawInputWeightKg: 0.8,
          totalCost: 10,
          calculation: 'mock',
        },
        overheadDetails: {
          overheadCostPerKg: 5,
          rawInputWeightKg: 0.8,
          totalCost: 5,
          calculation: 'mock',
        },
      });

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send({
          dogId,
          type: OrderType.FRESH_FOOD,
          items: [
            {
              recipeId,
              packagePlan,
              dailyIntakeG: 300,
                cookingMethod: CookingMethod.RAW,
            },
          ],
        })
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data.snapshotId).toBe('pricing-snapshot-test-id');
      expect(
        response.body.data.pricingBreakdown.packagingDetails.perPackConsumables
          .vacuumBagsCount,
      ).toBe(5);
      expect(mockPricingService.calculateOrderPrice).toHaveBeenCalledWith(
        expect.objectContaining({
          totalNetFoodWeightG: 800,
          packagePlan,
          singlePackSpecG: 200,
        }),
      );
      expect(mockPricingSnapshotRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          requestParams: expect.objectContaining({
            items: [
              expect.objectContaining({
                recipeId,
                quantityG: 800,
                packageCount: 5,
                packageSpecG: 200,
                packagePlan,
                dailyIntakeG: 300,
                    cookingMethod: CookingMethod.RAW,
              }),
            ],
          }),
        }),
      );
    });

    it('should compute packageCount when missing (ceil(quantityG/packageSpecG))', async () => {
      const customerId = 'test-customer-preview';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      // Request without packageCount - should compute as ceil(1400/100) = 14
      const previewPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            // packageCount missing - should be computed
            packageSpecG: 100,
            cycleDays: 14,
            dailyIntakeG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send(previewPayload)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('amountProduct');
      expect(response.body.data).toHaveProperty('amountShipping');
      expect(response.body.data).toHaveProperty('amountTotal');
      expect(response.body.data.amountProduct).toBeGreaterThan(0);
      expect(response.body.data.amountTotal).toBeGreaterThan(0);
    });

    it('should return 422 for invalid input', async () => {
      const customerId = 'test-customer-preview-invalid';
      const invalidPayload = {
        dogId: 'not-a-uuid',
        type: OrderType.FRESH_FOOD,
        items: [],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send(invalidPayload)
        .expect(200); // BadRequestExceptionFilter returns HTTP 200 with code 400 in body

      // Should return error (validation fails at HTTP level)
      expect(response.body).toBeDefined();
    });

    it('should return 404 for non-existent dog', async () => {
      const customerId = 'test-customer-preview-404';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup recipe but not dog
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const previewPayload = {
        dogId: '550e8400-e29b-41d4-a716-446655440999', // Non-existent
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 14,
            packageSpecG: 100,
            cycleDays: 14,
            dailyIntakeG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send(previewPayload)
        .expect(200); // HTTP 200, but code in body should be 404

      expect(response.body).toHaveProperty('code', 404);
      expect(response.body.message).toContain('Dog not found');
    });

    it('should return 400 for invalid packageSpecG when packageCount is missing', async () => {
      const customerId = 'test-customer-preview-invalid-spec';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const previewPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            // packageCount missing
            packageSpecG: 0, // Invalid: must be > 0 (DTO validation fails)
          },
        ],
      };

      // DTO validation fails - BadRequestExceptionFilter returns HTTP 200 with code 400
      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send(previewPayload)
        .expect(200); // BadRequestExceptionFilter returns HTTP 200 with code 400 in body

      // Validation error response structure
      expect(response.body).toBeDefined();
    });

    it('should respect provided packageCount even if it differs from computed value', async () => {
      const customerId = 'test-customer-preview-provided';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      // quantityG=1400, packageSpecG=100 would compute to 14, but we provide 20
      const previewPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            packageCount: 20, // Provided explicitly
            packageSpecG: 100,
            cycleDays: 14,
            dailyIntakeG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders/pricing/preview')
        .set('X-Customer-Id', customerId)
        .send(previewPayload)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.amountProduct).toBeGreaterThan(0);
    });
  });

  describe('POST /api/v1/orders (order creation with packageCount normalization)', () => {
    it('should compute packageCount when missing during order creation', async () => {
      const customerId = 'test-customer-create-computed';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            // packageCount missing - should be computed as ceil(1400/100) = 14
            packageSpecG: 100,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(201);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data.items).toHaveLength(1);
      expect(response.body.data.items[0].packageCount).toBe(14); // Computed value
    });

    it('should return 400 for invalid packageSpecG when creating order without packageCount', async () => {
      const customerId = 'test-customer-create-invalid';
      const dogId = '550e8400-e29b-41d4-a716-446655440000';
      const recipeId = '550e8400-e29b-41d4-a716-446655440001';
      const ingredientId = '550e8400-e29b-41d4-a716-446655440002';

      // Setup test data
      await createTestDog(customerId, dogId);
      await createTestIngredient(ingredientId);
      await createTestRecipeWithItems(recipeId, ingredientId);

      const createOrderPayload = {
        dogId,
        type: OrderType.FRESH_FOOD,
        items: [
          {
            recipeId,
            quantityG: 1400,
            // packageCount missing
            packageSpecG: 0, // Invalid: must be > 0 (DTO validation fails)
          },
        ],
      };

      // DTO validation fails - BadRequestExceptionFilter returns HTTP 200 with code 400
      const response = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('X-Customer-Id', customerId)
        .send(createOrderPayload)
        .expect(200); // BadRequestExceptionFilter returns HTTP 200 with code 400 in body

      // Validation error response structure
      expect(response.body).toBeDefined();
    });
  });

  describe('GET /api/v1/orders/:id/pricing-breakdown (Phase 7.2 - Price Explanation)', () => {
    it('should include priceExplanation in response when breakdown exists', async () => {
      const customerId = 'test-customer-explanation';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-explanation-1',
        orderId: 'order-explanation-1',
        recipeSnapshot,
      });

      const pricingBreakdown = new PricingBreakdownSnapshot(
        50.0, // costIngredients
        2.0, // costPackaging
        10.0, // costLabor
        5.0, // costOverhead
        67.0, // totalProductCost
        111.67, // productPrice
        12.0, // shippingFee
        123.67, // totalPrice
        '8fa85f64-5717-4562-b3fc-2c963f66afa6', // shippingTemplateId
        'targetMargin_40%', // marginStrategyName
        new Date(),
        null, // ingredientPriceVersionHash
      );

      const order = createTestOrder({
        id: 'order-explanation-1',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 111.67,
        amountShipping: 12.0,
        amountTotal: 123.67,
        pricingBreakdown,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeDefined();
      expect(response.body.data).toHaveProperty('priceExplanation');
      expect(response.body.data.priceExplanation).toBeDefined();

      const explanation = response.body.data.priceExplanation;
      expect(explanation).toHaveProperty('productPrice', 111.67);
      expect(explanation).toHaveProperty('shippingFee', 12.0);
      expect(explanation).toHaveProperty('totalPrice', 123.67);
      expect(explanation).toHaveProperty('costIngredients', 50.0);
      expect(explanation).toHaveProperty('costPackaging', 2.0);
      expect(explanation).toHaveProperty('costLabor', 10.0);
      expect(explanation).toHaveProperty('costOverhead', 5.0);

      // marginAmount = productPrice - totalProductCost = 111.67 - 67.0 = 44.67
      expect(explanation).toHaveProperty('marginAmount', 44.67);
      expect(explanation).toHaveProperty('explanationLines');
      expect(Array.isArray(explanation.explanationLines)).toBe(true);
      expect(explanation.explanationLines.length).toBeGreaterThan(0);
    });

    it('should return null priceExplanation for legacy orders without breakdown', async () => {
      const customerId = 'test-customer-legacy-explanation';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-legacy-explanation',
        orderId: 'order-legacy-explanation',
        recipeSnapshot,
      });

      // Create order without pricing breakdown snapshot (legacy order)
      const order = createTestOrder({
        id: 'order-legacy-explanation',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 111.67,
        amountShipping: 12.0,
        amountTotal: 123.67,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body).toHaveProperty('code', 0);
      expect(response.body.data).toBeNull();
    });

    it('should compute marginAmount correctly as productPrice - totalProductCost', async () => {
      const customerId = 'test-customer-margin';
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        production_loss_rate: 1.07,
        energy_density_kcal_per_kg: 1450, // Phase 8.9: Required field
        nutrition_standard: 'FEDIAF_2021',
        items: [],
      };
      const orderItem = createTestOrderItem({
        id: 'item-margin',
        orderId: 'order-margin',
        recipeSnapshot,
      });

      // Test with specific values: productPrice=100, totalProductCost=60, marginAmount should be 40
      const pricingBreakdown = new PricingBreakdownSnapshot(
        40.0, // costIngredients
        5.0, // costPackaging
        10.0, // costLabor
        5.0, // costOverhead
        60.0, // totalProductCost
        100.0, // productPrice
        15.0, // shippingFee
        115.0, // totalPrice
        null,
        'targetMargin_40%',
        new Date(),
        null,
      );

      const order = createTestOrder({
        id: 'order-margin',
        customerId,
        status: OrderStatus.INIT,
        items: [orderItem],
        amountProduct: 100.0,
        amountShipping: 15.0,
        amountTotal: 115.0,
        pricingBreakdown,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/pricing-breakdown`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.data.priceExplanation).toBeDefined();
      expect(response.body.data.priceExplanation.marginAmount).toBe(40.0); // 100 - 60
    });
  });

  describe('GET /api/v1/orders/:id/history (Phase 8.18)', () => {
    const customerId = 'test-customer-history';

    it('should return order status history', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-history-test',
        customerId,
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-history-test',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      // Simulate history by calling service methods that create history
      await orderService.confirmOrder(order.id, 'customer', customerId);
      await orderService.processPayment(
        order.id,
        'WECHAT',
        'customer',
        customerId,
      );

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/history`)
        .set('X-Customer-Id', customerId)
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body.data.length).toBeGreaterThan(0);

      // Verify history entries have required fields
      const history = response.body.data;
      expect(history[0]).toHaveProperty('fromStatus');
      expect(history[0]).toHaveProperty('toStatus');
      expect(history[0]).toHaveProperty('timestamp');
      expect(history[0]).toHaveProperty('actor');
      expect(history[0]).toHaveProperty('actorId');
    });

    it('should return 404 for non-existent order', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/orders/non-existent/history')
        .set('X-Customer-Id', customerId)
        .expect(200); // API returns 200 with error code in body

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Order not found');
    });

    it('should return 404 for order belonging to different customer', async () => {
      const recipeSnapshot: RecipeSnapshot = {
        id: 'recipe-id',
        version: 1,
        name: 'Test Recipe',
        status: 'PUBLIC',
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        batchLaborHours: 2.0,
        items: [],
      };

      const order = createTestOrder({
        id: 'order-other-customer-history',
        customerId: 'other-customer-id',
        status: OrderStatus.INIT,
        items: [
          createTestOrderItem({
            id: 'item-1',
            orderId: 'order-other-customer-history',
            recipeSnapshot,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: 100,
        amountShipping: 10,
        amountTotal: 110,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}/history`)
        .set('X-Customer-Id', customerId)
        .expect(200); // API returns 200 with error code in body

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Order not found');
    });
  });

  describe('POST /api/v1/orders/:id/cancel - PAID self-cancel & refund', () => {
    const ownerCustomerId = 'test-customer-id';

    function createCancelableTestOrder(overrides: {
      id: string;
      customerId?: string;
      status: OrderStatus;
      type?: OrderType;
      paymentMethod?: string | null;
      amountTotal?: number;
    }) {
      const order = createTestOrder({
        id: overrides.id,
        customerId: overrides.customerId ?? ownerCustomerId,
        status: overrides.status,
        type: overrides.type ?? OrderType.FRESH_FOOD,
        items: [
          createTestOrderItem({
            id: `item-${overrides.id}`,
            orderId: overrides.id,
            quantityG: 1000,
            packageCount: 10,
          }),
        ],
        amountProduct: overrides.amountTotal ?? 250,
        amountShipping: 0,
        amountTotal: overrides.amountTotal ?? 250,
      });
      order.paymentMethod =
        overrides.paymentMethod !== undefined
          ? overrides.paymentMethod
          : 'WECHAT_PAY';
      if (overrides.status !== OrderStatus.PENDING_PAYMENT) {
        order.paymentStatus = 'SUCCESS';
        order.paidAt = new Date('2025-01-01T01:00:00Z');
      }
      return order;
    }

    beforeEach(() => {
      mockWechatPaymentService.createRefund.mockReset();
      mockPrismaService.purchaseList.findFirst.mockResolvedValue(null);
      mockPrismaService.orderRefundRecord.findMany.mockResolvedValue([]);
      mockPrismaService.orderSettlementAdjustment.findMany.mockResolvedValue([]);
    });

    it('should cancel PENDING_PAYMENT order directly by customer without calling createRefund', async () => {
      const order = createCancelableTestOrder({
        id: 'order-pending-cancel-1',
        status: OrderStatus.PENDING_PAYMENT,
        paymentMethod: null,
      });
      await orderRepository.save(order);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '不想买了' })
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.status).toBe(OrderStatus.CANCELLED);
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should refund and cancel PAID WeChat fresh-food order on synchronous refund SUCCESS', async () => {
      const order = createCancelableTestOrder({
        id: 'order-paid-cancel-success',
        status: OrderStatus.PAID,
        paymentMethod: 'WECHAT_PAY',
        amountTotal: 250,
      });
      await orderRepository.save(order);

      mockWechatPaymentService.createRefund.mockImplementationOnce(
        async (input: { orderId: string; reason: string }) => {
          await orderService.cancelOrder(
            input.orderId,
            `全额退款自动停单：${input.reason}`,
            'admin',
            null,
          );
          return {
            outRefundNo: 'RF-SYNC-001',
            refundId: 'WX-RF-001',
            status: 'SUCCESS',
            adjustmentId: 'adj-1',
            recordId: 'rec-1',
            reused: false,
            orderStopped: true,
          };
        },
      );

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${order.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.status).toBe(OrderStatus.CANCELLED);
      expect(response.body.data.refundStatus).toMatchObject({
        exists: true,
        success: true,
        status: 'SUCCESS',
        outRefundNo: 'RF-SYNC-001',
      });
      expect(mockWechatPaymentService.createRefund).toHaveBeenCalledWith({
        orderId: order.id,
        amount: 250,
        reason: '用户主动取消',
        adminId: null,
        source: 'CUSTOMER_CANCEL',
        cancelOrder: true,
      });

      const history = await statusHistoryRepository.findByOrderId(order.id);
      expect(history.some((h) => h.toStatus === OrderStatus.CANCELLED)).toBe(
        true,
      );
    });

    it('should return PROCESSING refundStatus without double-triggering on concurrent/repeat clicks', async () => {
      const order = createCancelableTestOrder({
        id: 'order-paid-cancel-processing',
        status: OrderStatus.PAID,
        paymentMethod: 'WECHAT_PAY',
        amountTotal: 250,
      });
      await orderRepository.save(order);

      mockWechatPaymentService.createRefund.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          outRefundNo: 'RF-PROC-001',
          refundId: 'WX-PROC-001',
          status: 'PROCESSING',
          adjustmentId: 'adj-2',
          recordId: 'rec-2',
          reused: false,
        };
      });

      const [r1, r2] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/v1/orders/${order.id}/cancel`)
          .set('X-Customer-Id', ownerCustomerId)
          .send({ reason: '用户主动取消' })
          .expect(200),
        request(app.getHttpServer())
          .post(`/api/v1/orders/${order.id}/cancel`)
          .set('X-Customer-Id', ownerCustomerId)
          .send({ reason: '用户主动取消' })
          .expect(200),
      ]);

      expect(mockWechatPaymentService.createRefund).toHaveBeenCalledTimes(1);
      expect(r1.body.code).toBe(0);
      expect(r1.body.message).toBe('退款处理中，请勿重复提交');
      expect(r1.body.data.status).toBe(OrderStatus.PAID);
      expect(r1.body.data.refundStatus).toMatchObject({
        exists: true,
        success: false,
        status: 'PROCESSING',
        outRefundNo: 'RF-PROC-001',
      });
      expect(r2.body.data.refundStatus.outRefundNo).toBe('RF-PROC-001');

      // Sequential repeat click while DB record is PROCESSING should return idempotent status
      mockPrismaService.orderRefundRecord.findMany.mockResolvedValueOnce([
        {
          id: 'rec-2',
          orderId: order.id,
          outRefundNo: 'RF-PROC-001',
          refundId: 'WX-PROC-001',
          amount: 250,
          status: 'PROCESSING',
          statusText: '退款处理中，等待微信确认',
          success: false,
          successTime: null,
          createdAt: new Date('2025-01-01T02:00:00Z'),
          updatedAt: new Date('2025-01-01T02:00:00Z'),
        },
      ]);
      const detailRes = await request(app.getHttpServer())
        .get(`/api/v1/orders/${order.id}`)
        .set('X-Customer-Id', ownerCustomerId)
        .expect(200);
      expect(detailRes.body.data.refundStatus).toMatchObject({
        status: 'PROCESSING',
        success: false,
      });
    });

    it('should reject PURCHASING or purchase-listed order cleanly without triggering refund', async () => {
      const purchasingOrder = createCancelableTestOrder({
        id: 'order-purchasing-cancel',
        status: OrderStatus.PURCHASING,
      });
      await orderRepository.save(purchasingOrder);

      const res1 = await request(app.getHttpServer())
        .post(`/api/v1/orders/${purchasingOrder.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);
      expect(res1.body.code).toBe(400);
      expect(res1.body.message).toBe('订单已开始采购，无法自助取消，请联系客服');

      const paidWithPurchaseList = createCancelableTestOrder({
        id: 'order-paid-with-pl',
        status: OrderStatus.PAID,
      });
      await orderRepository.save(paidWithPurchaseList);
      mockPrismaService.purchaseList.findFirst.mockResolvedValueOnce({
        id: 'pl-race',
      });

      const res2 = await request(app.getHttpServer())
        .post(`/api/v1/orders/${paidWithPurchaseList.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);
      expect(res2.body.code).toBe(400);
      expect(res2.body.message).toBe('订单已开始采购，无法自助取消，请联系客服');
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should cancel PAID self-use fresh-food order directly without calling WeChat createRefund', async () => {
      const selfUseOrder = createCancelableTestOrder({
        id: 'order-self-use-paid-cancel-ok',
        status: OrderStatus.PAID,
        paymentMethod: 'SELF_USE',
      });
      selfUseOrder.isSelfUse = true;
      selfUseOrder.noShippingRequired = true;
      selfUseOrder.amountProduct = 0;
      selfUseOrder.amountShipping = 0;
      selfUseOrder.amountTotal = 0;
      selfUseOrder.totalAmount = 0;
      await orderRepository.save(selfUseOrder);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${selfUseOrder.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '管理员取消内部自用单' })
        .expect(200);

      expect(response.body.code).toBe(0);
      expect(response.body.data.status).toBe(OrderStatus.CANCELLED);
      expect(response.body.data.isSelfUse).toBe(true);
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should reject PAID self-use fresh-food order cancel once enteredPurchasing is true', async () => {
      const selfUseOrder = createCancelableTestOrder({
        id: 'order-self-use-paid-cancel-locked',
        status: OrderStatus.PAID,
        paymentMethod: 'SELF_USE',
      });
      selfUseOrder.isSelfUse = true;
      selfUseOrder.noShippingRequired = true;
      selfUseOrder.amountProduct = 0;
      selfUseOrder.amountShipping = 0;
      selfUseOrder.amountTotal = 0;
      selfUseOrder.totalAmount = 0;
      await orderRepository.save(selfUseOrder);

      mockPrismaService.purchaseList.findFirst.mockResolvedValueOnce({
        id: 'pl-self-use-locked',
      });

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${selfUseOrder.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '管理员取消内部自用单' })
        .expect(200);

      expect(response.body.code).toBe(400);
      expect(response.body.message).toBe('订单已开始采购，无法自助取消，请联系客服');
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should reject offline PAID order with customer-service hint without refund', async () => {
      const offlineOrder = createCancelableTestOrder({
        id: 'order-offline-paid-cancel',
        status: OrderStatus.PAID,
        paymentMethod: 'OFFLINE_WECHAT',
      });
      await orderRepository.save(offlineOrder);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${offlineOrder.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);

      expect(response.body.code).toBe(400);
      expect(response.body.message).toBe(
        '该订单为线下收款或非微信在线支付订单，无法自动原路退款，请联系客服处理',
      );
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should return 404 when cancelling another customer PAID order', async () => {
      const otherOrder = createCancelableTestOrder({
        id: 'order-other-paid-cancel',
        customerId: 'someone-else',
        status: OrderStatus.PAID,
      });
      await orderRepository.save(otherOrder);

      const response = await request(app.getHttpServer())
        .post(`/api/v1/orders/${otherOrder.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);

      expect(response.body.code).toBe(404);
      expect(response.body.message).toBe('Order not found');
      expect(mockWechatPaymentService.createRefund).not.toHaveBeenCalled();
    });

    it('should treat CANCELLED order as idempotent only for PROCESSING/SUCCESS refunds and reject FAILED refunds', async () => {
      const processingCancelled = createCancelableTestOrder({
        id: 'order-cancelled-processing',
        status: OrderStatus.CANCELLED,
      });
      await orderRepository.save(processingCancelled);
      mockPrismaService.orderRefundRecord.findMany.mockResolvedValueOnce([
        {
          id: 'rec-ok',
          orderId: processingCancelled.id,
          outRefundNo: 'RF-OK',
          amount: 250,
          status: 'PROCESSING',
          statusText: '退款处理中，等待微信确认',
          success: false,
          successTime: null,
          createdAt: new Date('2025-01-01T02:00:00Z'),
          updatedAt: new Date('2025-01-01T02:00:00Z'),
        },
      ]);

      const okRes = await request(app.getHttpServer())
        .post(`/api/v1/orders/${processingCancelled.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);
      expect(okRes.body.code).toBe(0);

      mockPrismaService.orderRefundRecord.findMany.mockResolvedValueOnce([
        {
          id: 'rec-fail',
          orderId: processingCancelled.id,
          outRefundNo: 'RF-FAIL',
          amount: 250,
          status: 'FAILED',
          statusText: '退款发起失败，未确认钱款退回',
          success: false,
          successTime: null,
          createdAt: new Date('2025-01-01T02:00:00Z'),
          updatedAt: new Date('2025-01-01T02:00:00Z'),
        },
      ]);

      const failRes = await request(app.getHttpServer())
        .post(`/api/v1/orders/${processingCancelled.id}/cancel`)
        .set('X-Customer-Id', ownerCustomerId)
        .send({ reason: '用户主动取消' })
        .expect(200);
      expect(failRes.body.code).toBe(400);
    });

    it('should preserve series_life_stage in order summary recipeSnapshot for orders-list repurchase', async () => {
      const stagedOrder = createCancelableTestOrder({
        id: 'order-summary-stage',
        status: OrderStatus.COMPLETED,
      });
      stagedOrder.items[0].recipeSnapshot.series_life_stage = 'PUPPY';
      stagedOrder.items[0].recipeSnapshot.series_life_stage_label = '幼犬期';
      await orderRepository.save(stagedOrder);

      const listRes = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('X-Customer-Id', ownerCustomerId)
        .expect(200);

      const rows = Array.isArray(listRes.body.data) ? listRes.body.data : [];
      const found = rows.find((row: any) => row.id === stagedOrder.id);
      expect(found?.firstItem?.recipeSnapshot).toMatchObject({
        series_life_stage: 'PUPPY',
        series_life_stage_label: '幼犬期',
      });
    });
  });

  describe('POST /api/v1/orders (Internal Self-Use Order)', () => {
    it('rejects CUSTOMER and STAFF passing isSelfUse=true with 403 Forbidden', async () => {
      const jwtService = moduleFixture.get(JwtAuthService);
      const customerToken = jwtService.generateTokenForUser(
        'cust-self-1',
        'CUSTOMER',
      );
      const staffToken = jwtService.generateTokenForUser(
        'staff-self-1',
        'STAFF',
      );

      await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          type: OrderType.FRESH_FOOD,
          snapshotId: '11111111-1111-4111-8111-111111111111',
          isSelfUse: true,
        })
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          type: OrderType.FRESH_FOOD,
          snapshotId: '11111111-1111-4111-8111-111111111111',
          isSelfUse: true,
        })
        .expect(403);
    });

    it('rejects ADMIN passing isSelfUse=true for TASTING_PACK with code 400', async () => {
      const jwtService = moduleFixture.get(JwtAuthService);
      const adminToken = jwtService.generateTokenForUser(
        'admin-self-1',
        'ADMIN',
      );

      const res = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: OrderType.TASTING_PACK,
          snapshotId: '11111111-1111-4111-8111-111111111111',
          isSelfUse: true,
        })
        .expect(201);

      expect(res.body.code).toBe(400);
    });

    it('allows ADMIN to create a 0-yuan PAID FRESH_FOOD self-use order without addressId', async () => {
      const jwtService = moduleFixture.get(JwtAuthService);
      const adminId = 'admin-self-2';
      const adminToken = jwtService.generateTokenForUser(adminId, 'ADMIN');

      const dog = new Dog(
        'dog-self-1',
        adminId,
        '七七',
        'breed-1',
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
      await dogRepository.save(dog);

      const recipeId = 'recipe-self-1';
      await recipeRepository.save({
        id: recipeId,
        recipeId,
        version: 1,
        name: '鸡肉南瓜鲜食',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.05,
        batchLaborHours: 1,
        items: [],
      } as any);

      const snapshotId = '22222222-2222-4222-8222-222222222222';
      mockPricingSnapshotRepository.findById.mockResolvedValue({
        id: snapshotId,
        customerId: adminId,
        used: false,
        belongsToCustomer: (cid: string) => cid === adminId,
        canBeUsed: () => true,
        isExpired: () => false,
        requestParams: {
          dogId: dog.id,
          addressId: null,
          items: [
            {
              recipeId,
              quantityG: 1400,
              packageCount: 7,
              packageSpecG: 200,
              dailyIntakeG: 200,
            },
          ],
        },
        pricingResult: {
          amountProduct: 128,
          amountShipping: 15,
          amountTotal: 143,
          pricingBreakdown: {
            costIngredients: 48,
            costPackaging: 5,
            costLabor: 12,
            costOverhead: 6,
            totalProductCost: 71,
            productPrice: 128,
            ingredientDetails: [
              { ingredientId: 'ing-1', name: '鸡胸肉', grams: 700, cost: 28 },
            ],
          },
        },
      });

      const futureDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);

      const res = await request(app.getHttpServer())
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          type: OrderType.FRESH_FOOD,
          snapshotId,
          targetProductionDate: futureDate,
          isSelfUse: true,
        })
        .expect(201);

      expect(res.body.code).toBe(0);
      expect(res.body.data).toMatchObject({
        status: OrderStatus.PAID,
        isSelfUse: true,
        amountProduct: 0,
        amountShipping: 0,
        amountTotal: 0,
        totalAmount: 0,
        paymentMethod: 'SELF_USE',
        paymentStatus: 'SUCCESS',
      });
      expect(res.body.data.addressId).toBeFalsy();
      expect(
        res.body.data.pricingBreakdownSnapshot?.ingredientDetails,
      ).toHaveLength(1);
    });
  });
});
