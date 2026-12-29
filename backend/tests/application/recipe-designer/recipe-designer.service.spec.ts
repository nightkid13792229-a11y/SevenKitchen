import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { IngredientPreparationHistoryService } from '../../../src/application/recipe/ingredient-preparation-history.service';
import { SupplementTargetService } from '../../../src/application/recipe-designer/supplement-target.service';
import { SearchGovernanceService } from '../../../src/application/search-governance/search-governance.service';
import { PrismaService } from '../../../src/infrastructure/prisma.service';
import { TencentCosService } from '../../../src/infrastructure/services/tencent-cos.service';

describe('RecipeDesignerService', () => {
  let service: RecipeDesignerService;

  const prisma = {
    user: {
      findMany: jest.fn(),
    },
    dog: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    dogBreed: {
      findUnique: jest.fn(),
    },
    // 2026-09-28：设计器与 AI 会读这只狗最近一笔定制单（顾客的目标/备注/喜好）
    customRecipeOrder: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    // 2026-10-21：设计器洞察会读最近一次就诊 / 体检（只取一条结论）
    medicalRecord: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    checkupRecord: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    orderItem: {
      findMany: jest.fn(),
    },
    dIYSheet: {
      findMany: jest.fn(),
    },
    designRecipe: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    designRecipeItem: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      aggregate: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    nutritionFoodMapping: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    nutritionFood: {
      create: jest.fn(),
      findUnique: jest.fn(),
    },
    ingredient: {
      count: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    recipe: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    favoriteRecipe: {
      updateMany: jest.fn(),
    },
    recipeSeries: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    // 2026-10-27 发布门禁「已归类」：默认当作已归类，避免所有就绪用例被新门禁打成阻断
    recipeSeriesTaxonomy: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeSeriesCoverBadge: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeHealthTag: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeTaxonomyNode: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    recipeItem: {
      findMany: jest.fn(),
    },
    preparationMethod: {
      findMany: jest.fn(),
    },
    designRecipePublishSnapshot: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  } as any;

  const targetProvider = {
    getTargets: jest.fn(),
  };
  const searchGovernance = {
    expandQuery: jest.fn(),
    recordSearchEvent: jest.fn(),
  };
  const preparationHistory = {
    getLatestText: jest.fn(),
    getLatestTextMap: jest.fn(),
    getLatestTextForProfile: jest.fn(),
    rememberProfileText: jest.fn(),
  };
  const adminAccess = { userId: 'admin-1', role: 'ADMIN' };

  /** 补剂添加浓度按每 kg 保留 2 位小数（与 SupplementTargetService 一致） */
  function roundTargetValue(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        RecipeDesignerService,
        SupplementTargetService,
        { provide: PrismaService, useValue: prisma },
        { provide: 'FediafTargetProvider', useValue: targetProvider },
        { provide: SearchGovernanceService, useValue: searchGovernance },
        {
          provide: IngredientPreparationHistoryService,
          useValue: preparationHistory,
        },
      ],
    }).compile();

    service = moduleRef.get(RecipeDesignerService);
    jest.resetAllMocks();
    searchGovernance.expandQuery.mockImplementation(
      async (_domain, rawQuery) => (rawQuery ? [rawQuery] : []),
    );
    searchGovernance.recordSearchEvent.mockResolvedValue({ id: 'query-log-1' });
    prisma.designRecipe.aggregate.mockResolvedValue({
      _max: { version: null },
    });
    prisma.designRecipeItem.aggregate.mockResolvedValue({
      _max: { sortOrder: null },
    });
    prisma.designRecipe.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findMany.mockResolvedValue([
      { id: 'staff-1' },
      { id: 'staff-2' },
      { id: 'admin-1' },
    ]);
    prisma.recipeItem.findMany.mockResolvedValue([]);
    preparationHistory.getLatestText.mockResolvedValue(null);
    preparationHistory.getLatestTextMap.mockResolvedValue(new Map());
    preparationHistory.getLatestTextForProfile.mockResolvedValue(null);
    prisma.nutritionFood.findUnique.mockResolvedValue(null);
    prisma.preparationMethod.findMany.mockResolvedValue([]);
    prisma.dogBreed.findUnique.mockResolvedValue(null);
    prisma.recipeSeriesCoverBadge.findMany.mockResolvedValue([]);
    prisma.recipeHealthTag.findMany.mockResolvedValue([]);
    prisma.recipeSeriesTaxonomy.findMany.mockResolvedValue([]);
    prisma.recipeTaxonomyNode.findMany.mockResolvedValue([]);
    prisma.recipeTaxonomyNode.count.mockResolvedValue(0);
    prisma.recipeSeries.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback(prisma),
    );
  });

  function draft(overrides: Record<string, unknown> = {}) {
    return {
      id: 'design-1',
      name: '成犬鸡肉配方',
      version: 1,
      contentRevision: 0,
      status: 'DRAFT',
      fediafDogScenario: 'ADULT_MER_110',
      totalWeightG: 0,
      energyDensityKcalPerKg: 0,
      targetHealthTags: [],
      applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
      notes: null,
      // 产品展示与产品线分支的发布门槛默认满足；专门测门槛的用例自行覆盖。
      coverImageUrl: 'https://img.example.com/cover.jpg',
      coverTitle: '成犬鸡肉',
      description: '成犬鸡肉配方展示描述',
      sellingPoint: '鲜肉低敏',
      detailImages: ['https://img.example.com/detail.jpg'],
      videoUrl: null,
      // 发布门槛要求至少一个有效制作步骤；单测默认给一条，专门测步骤的用例自行覆盖。
      productionStepsJson: [
        {
          sortOrder: 1,
          instruction: '食材称重后按顺序混合',
          durationMinutes: null,
          temperatureC: null,
          equipment: null,
        },
      ],
      createdBy: 'staff-1',
      isCompliant: false,
      reviewStatus: 'NONE',
      reviewNote: null,
      calculatedNutrition: {},
      complianceStatus: {},
      assessmentSummary: {},
      missingDataReport: [],
      publishedAt: null,
      publishedRecipeId: null,
      publishedRecipeVersion: null,
      revisionOfDesignRecipeId: null,
      revisionBaseRecipeId: null,
      customerDogId: null,
      createdAt: new Date('2026-05-20T00:00:00.000Z'),
      updatedAt: new Date('2026-05-20T00:00:00.000Z'),
      items: [],
      ...overrides,
    };
  }

  function seriesRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: 'series-1',
      name: '成犬鸡肉配方',
      status: 'ACTIVE',
      businessStatus: 'DRAFT',
      deletedAt: null,
      deletedBy: null,
      createdBy: 'customer-1',
      createdAt: new Date('2026-05-20T00:00:00.000Z'),
      updatedAt: new Date('2026-05-20T00:00:00.000Z'),
      customerDogId: null,
      designs: [],
      recipes: [],
      ...overrides,
    };
  }

  function item(overrides: Record<string, unknown> = {}) {
    return {
      id: 'item-1',
      nutritionFoodId: 'food-1',
      weightG: 100,
      includeInAssessment: true,
      ratioPercent: null,
      preparationMethod: 'RAW',
      nutrientTargetKey: null,
      nutrientTargetValue: null,
      supplementTargets: null,
      sortOrder: 0,
      nutritionFood: {
        id: 'food-1',
        name: '鸡胸肉',
        nutritionData: {
          meta: { rawBasisType: 'PER_100_G' },
          macros: {
            energyKcal: 120,
            moisture: 70,
            crudeProtein: 20,
            crudeFat: 3,
            ash: 1,
            fiber: 0,
          },
          minerals: { calcium: 600, phosphorus: 500 },
          vitamins: {},
          fattyAcids: {},
          aminoAcids: {},
          customItems: [],
        },
        mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
      },
      ...overrides,
    };
  }

  /** 给展示顺序测试造一条能按 CFCT / 原料类型判类的草稿明细。 */
  function displayItem(
    id: string,
    name: string,
    sortOrder: number,
    options: {
      cfctClass?: string | null;
      nutritionCategory?: string | null;
      type?: 'FOOD' | 'SUPPLEMENT';
    } = {},
  ) {
    const base = item();
    return item({
      id,
      nutritionFoodId: `food-${id}`,
      sortOrder,
      ingredient: {
        id: `ingredient-${id}`,
        name,
        type: options.type ?? 'FOOD',
        properties: options.cfctClass
          ? { cfct_class: options.cfctClass }
          : {},
      },
      nutritionFood: {
        ...base.nutritionFood,
        id: `food-${id}`,
        name,
        category: options.nutritionCategory ?? 'OTHER',
        mappings: [],
      },
    });
  }

  function compliantTargets() {
    return [
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: 7100,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'ca_p_ratio',
        label: 'Ca:P',
        category: 'RATIO',
        expressionBasis: 'RATIO',
        unit: 'ratio',
        minValue: 1,
        maxValue: 2,
        fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        calculation: 'RATIO',
      },
    ];
  }

  it('creates drafts with the selected FEDIAF dog scenario', async () => {
    prisma.designRecipe.create.mockResolvedValue(
      draft({ fediafDogScenario: 'LATE_GROWTH' }),
    );

    await expect(
      service.createDraft(
        {
          name: '幼犬后期配方',
          scenario: 'LATE_GROWTH',
          notes: 'test',
        },
        'staff-1',
      ),
    ).resolves.toEqual(
      expect.objectContaining({ fediafDogScenario: 'LATE_GROWTH' }),
    );

    expect(prisma.designRecipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: '幼犬后期配方',
        fediafDogScenario: 'LATE_GROWTH',
        nutritionStandard: 'FEDIAF_2025',
        createdBy: 'staff-1',
      }),
      include: expect.any(Object),
    });
  });

  it('assigns the next version when a draft name already exists', async () => {
    prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 3 } });
    prisma.designRecipe.create.mockResolvedValue(
      draft({ name: '未命名配方', version: 4 }),
    );

    await expect(
      service.createDraft(
        {
          name: '未命名配方',
          scenario: 'ADULT_MER_110',
        },
        'staff-1',
      ),
    ).resolves.toEqual(expect.objectContaining({ version: 4 }));

    expect(prisma.designRecipe.aggregate).toHaveBeenCalledWith({
      where: { name: '未命名配方' },
      _max: { version: true },
    });
    expect(prisma.designRecipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: '未命名配方',
        version: 4,
      }),
      include: expect.any(Object),
    });
  });

  it('lists standard ingredient options with verified nutrition profiles and localized profile labels', async () => {
    prisma.ingredient.count.mockResolvedValue(1);
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-mussel',
        name: '青口贝肉',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-secondary',
            nutritionFoodId: 'food-cooked',
            ingredientId: 'ingredient-mussel',
            yieldRate: 0.82,
            isPrimary: false,
            notes: 'boiled profile',
            nutritionFood: {
              id: 'food-cooked',
              name: 'Mussel, green, meat, boiled',
              nameEn: 'Green mussel boiled',
              category: 'OTHER',
              dataSource: 'NZFCD',
              status: 'VERIFIED',
              preparationState: 'boiled',
              preparationStateLabel: '水煮',
            },
          },
          {
            id: 'mapping-primary',
            nutritionFoodId: 'food-raw',
            ingredientId: 'ingredient-mussel',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-raw',
              name: 'Mussel, green, meat, fresh, raw',
              nameEn: 'Green mussel raw',
              displayNameZh: '青口贝肉正式生食档案',
              category: 'OTHER',
              dataSource: 'NZFCD',
              status: 'VERIFIED',
              preparationState: 'raw',
              preparationStateLabel: '生',
            },
          },
        ],
      },
    ]);

    await expect(
      service.listIngredientOptions({
        search: 'mussel',
        page: 1,
        pageSize: 20,
      }),
    ).resolves.toEqual({
      data: [
        {
          id: 'ingredient-mussel',
          name: '青口贝肉',
          type: 'FOOD',
          procurementEnabled: true,
          inventoryTracked: true,
          hasCost: false,
          currentStock: 0,
          stockUnit: 'g',
          unitDisplayLabel: null,
          equivalenceGroupName: null,
          purchaseUnit: 'g',
          brand: null,
          productModel: null,
          defaultNutritionFoodId: 'food-raw',
          nutritionProfiles: [
            expect.objectContaining({
              mappingId: 'mapping-primary',
              nutritionFoodId: 'food-raw',
              name: '青口贝肉正式生食档案',
              nameEn: 'Mussel, green, meat, fresh, raw',
              displayNameZh: '青口贝肉正式生食档案',
              dataSource: 'NZFCD',
              preparationState: 'raw',
              preparationStateLabel: '生',
              isPrimary: true,
            }),
            expect.objectContaining({
              mappingId: 'mapping-secondary',
              nutritionFoodId: 'food-cooked',
              name: '青口贝肉（水煮）',
              nameEn: 'Mussel, green, meat, boiled',
              displayNameZh: null,
              dataSource: 'NZFCD',
              preparationState: 'boiled',
              preparationStateLabel: '水煮',
              isPrimary: false,
            }),
          ],
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
      hasMore: false,
      foodCategories: ['其他'],
      supplementCategories: ['OTHER'],
    });

    const expectedWhere = expect.objectContaining({
      type: { in: ['FOOD', 'SUPPLEMENT'] },
      nutritionFoodMappings: {
        some: { nutritionFood: { status: 'VERIFIED' } },
      },
      OR: expect.arrayContaining([
        { name: { contains: 'mussel', mode: 'insensitive' } },
        {
          nutritionFoodMappings: {
            some: {
              nutritionFood: {
                displayNameZh: { contains: 'mussel', mode: 'insensitive' },
              },
            },
          },
        },
      ]),
    });
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith({
      where: expectedWhere,
      orderBy: { name: 'asc' },
      select: expect.objectContaining({
        nutritionFoodMappings: expect.objectContaining({
          where: { nutritionFood: { status: 'VERIFIED' } },
        }),
      }),
    });
  });

  it('expands common ingredient search aliases such as 西蓝花 to 西兰花', async () => {
    searchGovernance.expandQuery.mockResolvedValue(['西蓝花', '西兰花']);
    prisma.ingredient.count.mockResolvedValue(0);
    prisma.ingredient.findMany.mockResolvedValue([]);

    await service.listIngredientOptions({
      search: '西蓝花',
      page: 1,
      pageSize: 20,
    });

    expect(searchGovernance.expandQuery).toHaveBeenCalledWith(
      'INGREDIENT',
      '西蓝花',
    );
    const where = prisma.ingredient.findMany.mock.calls[2][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { name: { contains: '西蓝花', mode: 'insensitive' } },
        { name: { contains: '西兰花', mode: 'insensitive' } },
        {
          nutritionFoodMappings: {
            some: {
              nutritionFood: {
                displayNameZh: { contains: '西兰花', mode: 'insensitive' },
              },
            },
          },
        },
      ]),
    );
  });

  it('uses search governance expansion for ingredient option search terms', async () => {
    searchGovernance.expandQuery.mockResolvedValue([
      '鸡胸肉',
      '鸡胸',
      'chicken breast',
    ]);
    prisma.ingredient.count.mockResolvedValue(0);
    prisma.ingredient.findMany.mockResolvedValue([]);

    await service.listIngredientOptions({
      search: '鸡胸肉',
      page: 1,
      pageSize: 20,
    });

    expect(searchGovernance.expandQuery).toHaveBeenCalledWith(
      'INGREDIENT',
      '鸡胸肉',
    );
    const where = prisma.ingredient.findMany.mock.calls[2][0].where;
    expect(where).toEqual(
      expect.objectContaining({
        type: { in: ['FOOD', 'SUPPLEMENT'] },
        nutritionFoodMappings: {
          some: { nutritionFood: { status: 'VERIFIED' } },
        },
      }),
    );
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { name: { contains: '鸡胸', mode: 'insensitive' } },
        { name: { contains: 'chicken breast', mode: 'insensitive' } },
      ]),
    );
  });

  it('excludes negated salt nutrition profile matches and ranks direct salt ingredients first', async () => {
    prisma.ingredient.count.mockResolvedValue(3);
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-pakchoi',
        name: '上海青',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-pakchoi-cooked',
            nutritionFoodId: 'food-pakchoi-cooked',
            ingredientId: 'ingredient-pakchoi',
            yieldRate: 1,
            isPrimary: false,
            notes: null,
            nutritionFood: {
              id: 'food-pakchoi-cooked',
              name: 'Cabbage, chinese, cooked, boiled, without salt',
              nameEn: 'Cabbage, chinese, cooked, boiled, without salt',
              displayNameZh: '上海青（水煮沥干，不加盐）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
            },
          },
        ],
      },
      {
        id: 'ingredient-sea-salt',
        name: '低钠海盐',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-sea-salt',
            nutritionFoodId: 'food-sea-salt',
            ingredientId: 'ingredient-sea-salt',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-sea-salt',
              name: 'Sea salt',
              nameEn: 'Sea salt',
              displayNameZh: '低钠海盐',
              category: 'OTHER',
              dataSource: 'MANUAL',
              status: 'VERIFIED',
            },
          },
        ],
      },
      {
        id: 'ingredient-table-salt',
        name: '食用盐',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-table-salt',
            nutritionFoodId: 'food-table-salt',
            ingredientId: 'ingredient-table-salt',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-table-salt',
              name: 'Salt, table',
              nameEn: 'Salt, table',
              displayNameZh: '食盐（精制食盐）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
            },
          },
        ],
      },
    ]);

    await expect(
      service.listIngredientOptions({
        search: '盐',
        page: 1,
        pageSize: 20,
      }),
    ).resolves.toMatchObject({
      data: [
        { id: 'ingredient-table-salt', name: '食用盐' },
        { id: 'ingredient-sea-salt', name: '低钠海盐' },
      ],
      total: 2,
      hasMore: false,
    });

    const where = prisma.ingredient.findMany.mock.calls[2][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          AND: expect.arrayContaining([
            { name: { contains: '盐', mode: 'insensitive' } },
            expect.objectContaining({
              NOT: expect.arrayContaining([
                { name: { contains: '不加盐', mode: 'insensitive' } },
                { name: { contains: 'without salt', mode: 'insensitive' } },
              ]),
            }),
          ]),
        }),
      ]),
    );
  });

  it('records ingredient option searches with the final total result count', async () => {
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-chicken-breast',
        name: '鸡胸肉',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-chicken-breast',
            nutritionFoodId: 'food-chicken-breast',
            ingredientId: 'ingredient-chicken-breast',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-chicken-breast',
              name: 'Chicken breast raw',
              nameEn: 'Chicken breast raw',
              displayNameZh: '鸡胸肉（生）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
            },
          },
        ],
      },
      {
        id: 'ingredient-chicken-tender',
        name: '鸡胸肉小里脊',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-chicken-tender',
            nutritionFoodId: 'food-chicken-tender',
            ingredientId: 'ingredient-chicken-tender',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-chicken-tender',
              name: 'Chicken tenderloin raw',
              nameEn: 'Chicken tenderloin raw',
              displayNameZh: '鸡胸肉小里脊（生）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
            },
          },
        ],
      },
    ]);

    await service.listIngredientOptions({
      search: ' 鸡胸肉 ',
      page: 1,
      pageSize: 20,
    });

    expect(searchGovernance.recordSearchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: 'INGREDIENT',
        source: 'RECIPE_DESIGNER_INGREDIENT_OPTIONS',
        rawQuery: '鸡胸肉',
        resultCount: 2,
      }),
    );
  });

  it('falls back to the original ingredient search when search governance fails', async () => {
    searchGovernance.expandQuery.mockRejectedValue(
      new Error('alias unavailable'),
    );
    prisma.ingredient.count.mockResolvedValue(0);
    prisma.ingredient.findMany.mockResolvedValue([]);

    await service.listIngredientOptions({
      search: '鸡胸肉',
      page: 1,
      pageSize: 20,
    });

    const where = prisma.ingredient.findMany.mock.calls[2][0].where;
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { name: { contains: '鸡胸肉', mode: 'insensitive' } },
      ]),
    );
  });

  it('limits ingredient search expansion terms while keeping the original keyword first', async () => {
    searchGovernance.expandQuery.mockResolvedValue([
      'alias-1',
      'alias-2',
      'alias-3',
      'alias-4',
      'alias-5',
      'alias-6',
      'alias-7',
      'alias-8',
      'alias-9',
    ]);
    prisma.ingredient.count.mockResolvedValue(0);
    prisma.ingredient.findMany.mockResolvedValue([]);

    await service.listIngredientOptions({
      search: '鸡胸肉',
      page: 1,
      pageSize: 20,
    });

    const where = prisma.ingredient.findMany.mock.calls[2][0].where;
    const searchedNames = where.OR.filter(
      (condition: any) => condition.name,
    ).map((condition: any) => condition.name.contains);
    expect(searchedNames).toEqual([
      '鸡胸肉',
      'alias-1',
      'alias-2',
      'alias-3',
      'alias-4',
      'alias-5',
      'alias-6',
      'alias-7',
    ]);
    expect(searchedNames).not.toContain('alias-8');
  });

  it('ranks food ingredient options by per-100g nutrient amount when a nutrient target is provided', async () => {
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'potassium',
        label: '钾',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 1.25,
        maxValue: null,
        fieldPaths: ['minerals.potassium'],
      },
    ]);
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-celery',
        name: '芹菜',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-celery',
            nutritionFoodId: 'food-celery',
            ingredientId: 'ingredient-celery',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-celery',
              name: 'Celery raw',
              nameEn: 'Celery raw',
              displayNameZh: '芹菜（生）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 14,
                  moisture: 95,
                  crudeProtein: 0.7,
                  crudeFat: 0.2,
                  ash: 0.8,
                  fiber: 0,
                },
                minerals: { potassium: 260 },
              },
            },
          },
        ],
      },
      {
        id: 'ingredient-sweet-potato',
        name: '红薯',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-sweet-potato',
            nutritionFoodId: 'food-sweet-potato',
            ingredientId: 'ingredient-sweet-potato',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-sweet-potato',
              name: 'Sweet potato raw',
              nameEn: 'Sweet potato raw',
              displayNameZh: '红薯/甘薯（生，未加工）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 86,
                  moisture: 77,
                  crudeProtein: 1.6,
                  crudeFat: 0.1,
                  ash: 1,
                  fiber: 3,
                },
                minerals: { potassium: 337 },
              },
            },
          },
        ],
      },
      {
        id: 'ingredient-potassium-supplement',
        name: '柠檬酸钾胶囊',
        type: 'SUPPLEMENT',
        purchaseUnit: '粒',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-potassium-supplement',
            nutritionFoodId: 'food-potassium-supplement',
            ingredientId: 'ingredient-potassium-supplement',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-potassium-supplement',
              name: 'Potassium citrate capsule',
              nameEn: 'Potassium citrate capsule',
              displayNameZh: '柠檬酸钾胶囊',
              category: 'SUPPLEMENT',
              dataSource: 'MANUAL',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_SERVING', servingUnitLabel: '粒' },
                minerals: { potassium: 99 },
              },
            },
          },
        ],
      },
    ]);

    await expect(
      service.listIngredientOptions({
        nutrientKey: 'potassium',
        scenario: 'ADULT_MER_110',
        expressionBasis: 'PER_1000_KCAL_ME',
        page: 1,
        pageSize: 20,
      } as any),
    ).resolves.toMatchObject({
      data: [
        {
          id: 'ingredient-potassium-supplement',
          defaultNutritionFoodId: 'food-potassium-supplement',
          nutrientMatch: {
            nutrientKey: 'potassium',
            label: '钾',
            amount: 0.099,
            unit: 'g',
            basis: 'PER_SERVING',
            displayText: '0.1g/粒',
          },
        },
        {
          id: 'ingredient-sweet-potato',
          nutrientMatch: {
            amount: 0.337,
            basis: 'PER_100_G',
            displayText: '0.34g/100g',
          },
        },
        { id: 'ingredient-celery' },
      ],
      foodData: [
        { id: 'ingredient-sweet-potato' },
        { id: 'ingredient-celery' },
      ],
      supplementTotal: 1,
      foodTotal: 2,
      total: 3,
      hasMore: false,
    });
    expect(targetProvider.getTargets).toHaveBeenCalledWith('ADULT_MER_110');
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: { in: ['FOOD', 'SUPPLEMENT'] },
          nutritionFoodMappings: {
            some: { nutritionFood: { status: 'VERIFIED' } },
          },
        }),
        select: expect.objectContaining({
          nutritionFoodMappings: expect.objectContaining({
            select: expect.objectContaining({
              nutritionFood: expect.objectContaining({
                select: expect.objectContaining({ nutritionData: true }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('lists nutrient supplements separately without requiring energy density', async () => {
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: null,
        fieldPaths: ['minerals.calcium'],
      },
    ]);
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-eggshell',
        name: '鸡蛋壳粉',
        type: 'SUPPLEMENT',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-eggshell',
            nutritionFoodId: 'food-eggshell',
            ingredientId: 'ingredient-eggshell',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-eggshell',
              name: 'Eggshell powder',
              nameEn: 'Eggshell powder',
              displayNameZh: '鸡蛋壳粉',
              category: 'SUPPLEMENT',
              dataSource: 'MANUAL',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_1_G' },
                minerals: { calcium: 360 },
              },
            },
          },
        ],
      },
      {
        id: 'ingredient-calcium-carbonate',
        name: '碳酸钙粉',
        type: 'SUPPLEMENT',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-calcium-carbonate',
            nutritionFoodId: 'food-calcium-carbonate',
            ingredientId: 'ingredient-calcium-carbonate',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-calcium-carbonate',
              name: 'Calcium carbonate',
              nameEn: 'Calcium carbonate',
              displayNameZh: '碳酸钙粉',
              category: 'SUPPLEMENT',
              dataSource: 'MANUAL',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_1_G' },
                minerals: { calcium: 353 },
              },
            },
          },
        ],
      },
      {
        id: 'ingredient-kale',
        name: '羽衣甘蓝',
        type: 'FOOD',
        purchaseUnit: 'g',
        brand: null,
        productModel: null,
        nutritionFoodMappings: [
          {
            id: 'mapping-kale',
            nutritionFoodId: 'food-kale',
            ingredientId: 'ingredient-kale',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-kale',
              name: 'Kale raw',
              nameEn: 'Kale raw',
              displayNameZh: '羽衣甘蓝（生）',
              category: 'OTHER',
              dataSource: 'USDA',
              status: 'VERIFIED',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 50,
                  moisture: 86,
                  crudeProtein: 2.5,
                  crudeFat: 0,
                  ash: 1,
                  fiber: 0.5,
                },
                minerals: { calcium: 150 },
              },
            },
          },
        ],
      },
    ]);

    await expect(
      service.listIngredientOptions({
        nutrientKey: 'calcium',
        scenario: 'ADULT_MER_110',
        expressionBasis: 'PER_1000_KCAL_ME',
        page: 1,
        pageSize: 20,
      } as any),
    ).resolves.toMatchObject({
      supplementData: [
        {
          id: 'ingredient-eggshell',
          nutrientMatch: {
            nutrientKey: 'calcium',
            label: '钙',
            amount: 360,
            unit: 'mg',
            basis: 'PER_1_G',
            basisLabel: '/g',
            displayText: '360mg/g',
          },
        },
        {
          id: 'ingredient-calcium-carbonate',
          nutrientMatch: {
            amount: 353,
            basis: 'PER_1_G',
            displayText: '353mg/g',
          },
        },
      ],
      foodData: [
        {
          id: 'ingredient-kale',
          nutrientMatch: {
            amount: 150,
            basis: 'PER_100_G',
            displayText: '150mg/100g',
          },
        },
      ],
      data: [
        { id: 'ingredient-eggshell' },
        { id: 'ingredient-calcium-carbonate' },
        { id: 'ingredient-kale' },
      ],
      supplementTotal: 2,
      foodTotal: 1,
      total: 3,
      hasMore: false,
    });
  });

  it('creates a manual supplement ingredient option with a usable primary nutrition profile', async () => {
    prisma.ingredient.create.mockResolvedValue({
      id: 'ingredient-calcium',
      name: '柠檬酸钙',
      type: 'SUPPLEMENT',
      purchaseUnit: 'g',
      brand: null,
      productModel: null,
      nutritionFoodMappings: [],
    });
    prisma.nutritionFood.create.mockResolvedValue({
      id: 'food-calcium',
      name: '柠檬酸钙 手工补剂档案',
      nameEn: null,
      displayNameZh: '柠檬酸钙 手工补剂档案',
      category: 'SUPPLEMENT',
      dataSource: 'MANUAL',
      status: 'VERIFIED',
      nutritionData: {
        meta: { rawBasisType: 'PER_1_G' },
        minerals: { calcium: 210 },
      },
    });
    prisma.nutritionFoodMapping.create.mockResolvedValue({
      id: 'mapping-calcium',
      nutritionFoodId: 'food-calcium',
      ingredientId: 'ingredient-calcium',
      yieldRate: 1,
      isPrimary: true,
      notes: '小程序手工新增补剂档案',
      ingredient: {
        id: 'ingredient-calcium',
        name: '柠檬酸钙',
        type: 'SUPPLEMENT',
        purchaseUnit: 'g',
      },
    });

    await expect(
      service.createSupplementOption(
        {
          name: ' 柠檬酸钙 ',
          profileName: '柠檬酸钙 手工补剂档案',
          basisType: 'PER_1_G',
          nutrients: {
            'minerals.calcium': 210,
            'vitamins.vitaminD': null,
          },
        } as any,
        'staff-1',
      ),
    ).resolves.toMatchObject({
      id: 'ingredient-calcium',
      name: '柠檬酸钙',
      type: 'SUPPLEMENT',
      defaultNutritionFoodId: 'food-calcium',
      nutritionProfiles: [
        {
          mappingId: 'mapping-calcium',
          nutritionFoodId: 'food-calcium',
          name: '柠檬酸钙 手工补剂档案',
          dataSource: 'MANUAL',
          isPrimary: true,
        },
      ],
    });

    expect(prisma.ingredient.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: '柠檬酸钙',
        type: 'SUPPLEMENT',
        baseUnit: 'G',
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        currentPricePerPurchaseUnit: 0,
        procurementEnabled: false,
        diyEnabled: false,
        properties: expect.objectContaining({
          category_type: 'OTHER',
          display_unit: 'g',
          active_nutrients: {
            calcium: { value: 210, unit: 'mg' },
          },
        }),
      }),
    });
    expect(prisma.nutritionFood.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: '柠檬酸钙 手工补剂档案',
        displayNameZh: '柠檬酸钙 手工补剂档案',
        category: 'SUPPLEMENT',
        dataSource: 'MANUAL',
        status: 'VERIFIED',
        createdBy: 'staff-1',
        nutritionData: expect.objectContaining({
          meta: expect.objectContaining({
            rawBasisType: 'PER_1_G',
            sourceType: 'MANUAL',
            sourceProvider: '小程序手工录入',
          }),
          minerals: expect.objectContaining({ calcium: 210 }),
        }),
      }),
    });
    expect(prisma.nutritionFoodMapping.create).toHaveBeenCalledWith({
      data: {
        nutritionFoodId: 'food-calcium',
        ingredientId: 'ingredient-calcium',
        yieldRate: 1,
        isPrimary: true,
        notes: '小程序手工新增补剂档案',
      },
      include: expect.any(Object),
    });
  });

  it('uses supplement display units instead of purchase package units in designer ingredient options', async () => {
    prisma.ingredient.count.mockResolvedValue(1);
    prisma.ingredient.findMany.mockResolvedValue([
      {
        id: 'ingredient-calcium-carbonate',
        name: '碳酸钙粉',
        type: 'SUPPLEMENT',
        unitDisplayLabel: 'g',
        purchaseUnit: '罐',
        brand: 'NOW FOODS',
        productModel: '600mg钙/1.7g，340g/罐',
        properties: { display_unit: 'g' },
        nutritionFoodMappings: [
          {
            id: 'mapping-calcium-carbonate',
            nutritionFoodId: 'food-calcium-carbonate',
            yieldRate: 1,
            isPrimary: true,
            notes: null,
            nutritionFood: {
              id: 'food-calcium-carbonate',
              name: '碳酸钙粉补剂档案',
              nameEn: null,
              displayNameZh: '碳酸钙粉补剂档案',
              category: 'SUPPLEMENT',
              dataSource: 'MANUAL',
              status: 'VERIFIED',
            },
          },
        ],
      },
    ]);

    await expect(
      service.listIngredientOptions({
        search: '碳酸钙',
        page: 1,
        pageSize: 20,
      }),
    ).resolves.toMatchObject({
      data: [
        {
          id: 'ingredient-calcium-carbonate',
          type: 'SUPPLEMENT',
          purchaseUnit: 'g',
        },
      ],
    });
  });

  it('creates a serving-based manual supplement without requiring unit gram weight', async () => {
    prisma.ingredient.create.mockResolvedValue({
      id: 'ingredient-taurine',
      name: '牛磺酸胶囊',
      type: 'SUPPLEMENT',
      purchaseUnit: '粒',
      brand: null,
      productModel: null,
      nutritionFoodMappings: [],
    });
    prisma.nutritionFood.create.mockResolvedValue({
      id: 'food-taurine',
      name: '牛磺酸胶囊 手工补剂档案',
      nameEn: null,
      displayNameZh: '牛磺酸胶囊 手工补剂档案',
      category: 'SUPPLEMENT',
      dataSource: 'MANUAL',
      status: 'VERIFIED',
      nutritionData: {
        meta: { rawBasisType: 'PER_SERVING' },
        aminoAcids: { taurine: 0.5 },
      },
    });
    prisma.nutritionFoodMapping.create.mockResolvedValue({
      id: 'mapping-taurine',
      nutritionFoodId: 'food-taurine',
      ingredientId: 'ingredient-taurine',
      yieldRate: 1,
      isPrimary: true,
      notes: '小程序手工新增补剂档案',
      ingredient: {
        id: 'ingredient-taurine',
        name: '牛磺酸胶囊',
        type: 'SUPPLEMENT',
        purchaseUnit: '粒',
      },
    });

    await service.createSupplementOption(
      {
        name: '牛磺酸胶囊',
        basisType: 'PER_SERVING',
        usageUnit: '粒',
        nutrients: {
          'aminoAcids.taurine': 0.5,
        },
      } as any,
      'staff-1',
    );

    expect(prisma.ingredient.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        baseUnit: 'PCS',
        unitDisplayLabel: '粒',
        purchaseUnit: '粒',
        purchaseToBaseRatio: 1,
        properties: expect.objectContaining({
          display_unit: '粒',
          serving_unit_label: '粒',
          active_nutrients: {
            taurine: { value: 0.5, unit: 'g' },
          },
        }),
      }),
    });
    expect(prisma.nutritionFood.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ediblePortionLabel: '每粒补剂',
        nutritionData: expect.objectContaining({
          meta: expect.objectContaining({
            rawBasisType: 'PER_SERVING',
            servingUnitLabel: '粒',
            servingWeightG: null,
          }),
          aminoAcids: expect.objectContaining({ taurine: 0.5 }),
        }),
      }),
    });
  });

  it('rejects manual supplement creation when all nutrition fields are empty', async () => {
    await expect(
      service.createSupplementOption(
        {
          name: '空白补剂',
          nutrients: {
            'minerals.calcium': null,
            'vitamins.vitaminE': '',
          },
        } as any,
        'staff-1',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.ingredient.create).not.toHaveBeenCalled();
    expect(prisma.nutritionFood.create).not.toHaveBeenCalled();
    expect(prisma.nutritionFoodMapping.create).not.toHaveBeenCalled();
  });

  it('adds design items with both the selected standard ingredient and nutrition profile', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
        sortOrder: 0,
      } as any,
      'staff-1',
    );

    expect(prisma.nutritionFoodMapping.findFirst).toHaveBeenCalledWith({
      where: {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
      },
      select: { id: true },
    });
    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        designRecipeId: 'design-1',
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
      }),
      select: expect.any(Object),
    });
  });

  it('uses the latest history text without rewriting the basis', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    // 历史原文是「生重」，本次选择的档案是熟制；代码不再自动改写，只保留原文，
    // 由编辑器的黄字提示 / AI 复核状态是否一致。
    preparationHistory.getLatestTextForProfile.mockResolvedValue(
      '生重、打碎、充分搅拌',
    );
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-pumpkin',
        nutritionFoodId: 'food-cooked',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-pumpkin',
        nutritionFoodId: 'food-cooked',
        weightG: 100,
        sortOrder: 0,
      } as any,
      'staff-1',
    );

    expect(preparationHistory.getLatestTextForProfile).toHaveBeenCalledWith(
      'ingredient-pumpkin',
      'food-cooked',
    );
    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ingredientId: 'ingredient-pumpkin',
          preparationMethod: '生重、打碎、充分搅拌',
        }),
      }),
    );
  });

  it('keeps an explicitly provided preparation method untouched', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    prisma.nutritionFood.findUnique.mockResolvedValue({
      preparationState: 'COOKED',
    });
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-pumpkin',
        nutritionFoodId: 'food-cooked',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-pumpkin',
        nutritionFoodId: 'food-cooked',
        preparationMethod: '去皮、生重、打碎',
        weightG: 100,
        sortOrder: 0,
      } as any,
      'staff-1',
    );

    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          preparationMethod: '去皮、生重、打碎',
        }),
      }),
    );
  });

  it('does not fetch raw nutrition data when returning a newly added design item', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
      } as any,
      'staff-1',
    );

    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith({
      data: expect.any(Object),
      select: expect.objectContaining({
        nutritionFood: {
          select: expect.not.objectContaining({
            nutritionData: true,
          }),
        },
      }),
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(prisma.designRecipe.update).toHaveBeenCalledWith({
      where: { id: 'design-1' },
      data: { contentRevision: { increment: 1 } },
    });
  });

  it('increments the content revision in the same transaction as item updates and removals', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-1',
      designRecipe: {
        id: 'design-1',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.designRecipeItem.update.mockResolvedValue(item({ weightG: 120 }));
    prisma.designRecipeItem.delete.mockResolvedValue(item());

    await service.updateItem('item-1', { weightG: 120 }, 'staff-1');
    await service.removeItem('item-1', 'staff-1');

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.designRecipe.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'design-1' },
      data: { contentRevision: { increment: 1 } },
    });
    expect(prisma.designRecipe.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'design-1' },
      data: { contentRevision: { increment: 1 } },
    });
  });

  it('switches an existing food item to another nutrition profile of the same ingredient', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-1',
      ingredientId: 'ing-1',
      nutritionFoodId: 'food-cooked',
      ingredient: { type: 'FOOD' },
      designRecipe: {
        id: 'design-1',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.nutritionFood.findUnique.mockResolvedValue({
      id: 'food-raw',
      mappings: [{ ingredientId: 'ing-1' }],
    });
    prisma.designRecipeItem.update.mockResolvedValue(
      item({ nutritionFoodId: 'food-raw' }),
    );

    await service.updateItem(
      'item-1',
      { nutritionFoodId: 'food-raw', preparationMethod: '生' },
      'staff-1',
    );

    expect(prisma.designRecipeItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'item-1' },
        data: expect.objectContaining({
          nutritionFoodId: 'food-raw',
          preparationMethod: '生',
        }),
      }),
    );
  });

  it('auto-fills preparation from the new nutrition profile when switching profile', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-1',
      ingredientId: 'ing-1',
      nutritionFoodId: 'food-cooked',
      preparationMethod: '熟/打碎',
      ingredient: { type: 'FOOD' },
      designRecipe: {
        id: 'design-1',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.nutritionFood.findUnique.mockResolvedValue({
      id: 'food-raw',
      mappings: [{ ingredientId: 'ing-1' }],
    });
    preparationHistory.getLatestTextForProfile.mockResolvedValue('生/打碎');
    prisma.designRecipeItem.update.mockResolvedValue(
      item({ nutritionFoodId: 'food-raw', preparationMethod: '生/打碎' }),
    );

    await service.updateItem(
      'item-1',
      { nutritionFoodId: 'food-raw' },
      'staff-1',
    );

    expect(preparationHistory.getLatestTextForProfile).toHaveBeenCalledWith(
      'ing-1',
      'food-raw',
    );
    expect(prisma.designRecipeItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nutritionFoodId: 'food-raw',
          preparationMethod: '生/打碎',
        }),
      }),
    );
  });

  it('defaults a new design item to the latest recipe preparation method for that ingredient', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    preparationHistory.getLatestTextForProfile.mockResolvedValue('蒸熟、压泥');
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        preparationMethod: '蒸熟、压泥',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
      } as any,
      'staff-1',
    );

    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ingredientId: 'ingredient-mussel',
        preparationMethod: '蒸熟、压泥',
      }),
      select: expect.any(Object),
    });
  });

  it('leaves preparation blank when the selected profile has no history', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    preparationHistory.getLatestTextForProfile.mockResolvedValue(null);
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        preparationMethod: null,
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
      } as any,
      'staff-1',
    );

    expect(preparationHistory.getLatestTextForProfile).toHaveBeenCalledWith(
      'ingredient-mussel',
      'food-raw',
    );
    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          preparationMethod: null,
        }),
      }),
    );
  });

  it('rejects design items when the selected ingredient is not mapped to the nutrition profile', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue(null);

    await expect(
      service.addItem(
        'design-1',
        {
          ingredientId: 'ingredient-oyster',
          nutritionFoodId: 'food-mussel',
          weightG: 100,
        } as any,
        'staff-1',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.designRecipeItem.create).not.toHaveBeenCalled();
  });

  it('allows draft metadata edits on another internal staff draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-other', createdBy: 'staff-2', status: 'DRAFT' }),
    );
    prisma.designRecipe.update.mockResolvedValue(
      draft({ id: 'design-other', name: 'renamed' }),
    );

    await service.updateDraft('design-other', { name: 'renamed' }, 'staff-1');

    expect(prisma.designRecipe.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'design-other' } }),
    );
  });

  it('rejects draft metadata edits on a customer-owned draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-customer',
        createdBy: 'customer-1',
        status: 'DRAFT',
      }),
    );

    await expect(
      service.updateDraft('design-customer', { name: 'stolen' }, 'staff-1'),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('keeps a series draft assigned to the selected life stage when switching scenarios', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'series-design',
        createdBy: 'staff-1',
        status: 'DRAFT',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        fediafDogScenario: 'ADULT_MER_110',
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
      }),
    );
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'series-design',
        fediafDogScenario: 'ADULT_MER_95',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
      }),
    );

    await service.updateDraft(
      'series-design',
      { scenario: 'ADULT_MER_95' },
      'staff-1',
    );

    expect(prisma.designRecipe.update).toHaveBeenCalledWith({
      where: { id: 'series-design' },
      data: expect.objectContaining({
        fediafDogScenario: 'ADULT_MER_95',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
        contentRevision: { increment: 1 },
      }),
      include: expect.any(Object),
    });

    // A subsequent assessment must use the version committed with the scenario.
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'series-design',
        contentRevision: 1,
        fediafDogScenario: 'ADULT_MER_95',
        items: [],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    await service.assessDraft('series-design', 'staff-1');
    expect(prisma.designRecipe.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'series-design', contentRevision: 1 },
      }),
    );
  });

  it('loads a draft detail for the current staff user', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );

    await expect(
      (service as any).getDraft('design-1', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({ id: 'design-1', createdBy: 'staff-1' }),
    );

    expect(prisma.designRecipe.findUnique).toHaveBeenCalledWith({
      where: { id: 'design-1' },
      include: expect.any(Object),
    });
  });

  it('resolves cooking method labels and options on draft detail', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-prep',
        createdBy: 'staff-1',
        status: 'DRAFT',
        items: [
          {
            id: 'item-1',
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-1',
            weightG: 60,
            preparationMethod: 'a6409a79-402b-41d1-bfe1-031a67da0876',
            includeInAssessment: true,
          },
          {
            id: 'item-2',
            ingredientId: 'ingredient-2',
            nutritionFoodId: 'food-2',
            weightG: 45,
            preparationMethod: '蒸熟、压泥',
            includeInAssessment: true,
          },
        ],
      }),
    );
    prisma.preparationMethod.findMany.mockResolvedValue([
      { id: 'a6409a79-402b-41d1-bfe1-031a67da0876', name: '去油' },
      { id: 'method-2', name: '打碎' },
      { id: 'method-3', name: '去骨' },
    ]);

    const result = await (service as any).getDraft('design-prep', 'staff-1');

    expect(result.items[0].preparationMethodLabel).toBe('去油');
    expect(result.items[0].preparationMethod).toBe(
      'a6409a79-402b-41d1-bfe1-031a67da0876',
    );
    expect(result.items[1].preparationMethodLabel).toBe('蒸熟、压泥');
    expect(result).not.toHaveProperty('preparationMethodOptions');
  });

  it('returns draft items in canonical category display order, not AI add order', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-order',
        createdBy: 'staff-1',
        status: 'DRAFT',
        items: [
          displayItem('supplement', '钙粉', 0, {
            type: 'SUPPLEMENT',
            nutritionCategory: 'SUPPLEMENT',
          }),
          displayItem('nuts', '亚麻籽', 1, {
            cfctClass: '坚果种子类',
          }),
          displayItem('fruit', '苹果', 2, {
            cfctClass: '水果类及制品',
          }),
          displayItem('mushroom', '香菇', 3, {
            cfctClass: '菌藻类',
          }),
          displayItem('vegetable', '南瓜', 4, {
            cfctClass: '蔬菜类及制品',
          }),
          displayItem('legume', '鹰嘴豆', 5, {
            cfctClass: '干豆类及制品',
          }),
          displayItem('carb', '燕麦', 6, {
            cfctClass: '谷类及制品',
          }),
          displayItem('dairy', '酸奶', 7, {
            cfctClass: '乳类及制品',
          }),
          displayItem('egg', '鸡蛋', 8, {
            cfctClass: '蛋类及制品',
          }),
          displayItem('aquatic', '三文鱼', 9, {
            cfctClass: '水产类',
          }),
          displayItem('organ', '鸭心', 10, {
            cfctClass: '禽肉类及制品',
          }),
          displayItem('protein-late', '鸭腿肉', 12, {
            cfctClass: '禽肉类及制品',
          }),
          displayItem('protein-early', '鸡胸肉', 2, {
            cfctClass: '禽肉类及制品',
          }),
          displayItem('oil', '鱼油', 13, {
            cfctClass: '油脂类',
          }),
          displayItem('seasoning', '海盐', 14, {
            cfctClass: '调味品类',
          }),
          displayItem('unclassified', '神秘粉', 15),
        ],
      }),
    );

    const result = await (service as any).getDraft('design-order', 'staff-1');

    expect(result.items.map((row: { id: string }) => row.id)).toEqual([
      'protein-early',
      'protein-late',
      'organ',
      'aquatic',
      'egg',
      'dairy',
      'carb',
      'legume',
      'vegetable',
      'mushroom',
      'fruit',
      'nuts',
      'oil',
      'seasoning',
      'supplement',
      'unclassified',
    ]);
  });

  it('puts fruit after vegetable/mushroom and before nuts regardless of sortOrder', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-fruit-order',
        createdBy: 'staff-1',
        items: [
          displayItem('nuts', '亚麻籽', 0, { cfctClass: '坚果种子类' }),
          displayItem('fruit', '苹果', 1, { cfctClass: '水果类及制品' }),
          displayItem('mushroom', '香菇', 2, { cfctClass: '菌藻类' }),
          displayItem('vegetable', '南瓜', 3, { cfctClass: '蔬菜类及制品' }),
        ],
      }),
    );

    const result = await (service as any).getDraft(
      'design-fruit-order',
      'staff-1',
    );

    expect(result.items.map((row: { id: string }) => row.id)).toEqual([
      'vegetable',
      'mushroom',
      'fruit',
      'nuts',
    ]);
  });

  it('puts aquatic after organ and supplements last', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-aquatic-order',
        createdBy: 'staff-1',
        items: [
          displayItem('supplement', '钙粉', 0, {
            type: 'SUPPLEMENT',
            nutritionCategory: 'SUPPLEMENT',
          }),
          displayItem('aquatic', '三文鱼', 1, { cfctClass: '水产类' }),
          displayItem('organ', '鸭心', 2, { cfctClass: '禽肉类及制品' }),
        ],
      }),
    );

    const result = await (service as any).getDraft(
      'design-aquatic-order',
      'staff-1',
    );

    expect(result.items.map((row: { id: string }) => row.id)).toEqual([
      'organ',
      'aquatic',
      'supplement',
    ]);
  });

  it('loads recipe series name with draft detail for stage editor headers', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-low-energy',
        name: '未命名食谱',
        createdBy: 'staff-1',
        status: 'DRAFT',
        seriesId: 'series-rice-oat-salmon-rabbit',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        series: {
          id: 'series-rice-oat-salmon-rabbit',
          name: '大米燕麦三文鱼兔里脊',
        },
      }),
    );

    await expect(
      service.getDraft('design-low-energy', {
        userId: 'staff-1',
        role: 'STAFF',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        name: '未命名食谱',
        series: expect.objectContaining({
          name: '大米燕麦三文鱼兔里脊',
        }),
      }),
    );

    expect(prisma.designRecipe.findUnique).toHaveBeenCalledWith({
      where: { id: 'design-low-energy' },
      include: expect.objectContaining({
        series: {
          select: {
            id: true,
            name: true,
            referenceDogId: true,
            designMode: true,
            orderId: true,
            orderQuantity: true,
            coverImageUrl: true,
            sellingPoint: true,
            releaseDraft: true,
          },
        },
      }),
    });
  });

  it('allows staff to read unpublished draft details created by another staff user (shared workbench)', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-other', createdBy: 'staff-2', status: 'DRAFT' }),
    );

    await expect(
      (service as any).getDraft('design-other', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({ id: 'design-other', createdBy: 'staff-2' }),
    );
  });

  it('allows staff to load published draft details from shared recipe series', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        createdBy: 'staff-2',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedAt: new Date('2026-05-20T00:00:00.000Z'),
      }),
    );

    await expect(
      (service as any).getDraft('design-published', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'design-published',
        publishedRecipeId: 'recipe-series-1',
      }),
    );
  });

  it('does not reveal another customer draft detail', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-other',
        createdBy: 'customer-2',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-other',
        publishedAt: new Date('2026-05-20T00:00:00.000Z'),
      }),
    );

    await expect(
      service.getDraft('design-other', {
        userId: 'customer-1',
        role: 'CUSTOMER',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('adds items to another internal staff stage draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-other', createdBy: 'staff-2', status: 'DRAFT' }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-1',
    });
    prisma.designRecipeItem.create.mockResolvedValue(item());

    await service.addItem(
      'design-other',
      {
        ingredientId: 'ingredient-mussel',
        nutritionFoodId: 'food-raw',
        weightG: 100,
      } as any,
      'staff-1',
    );

    expect(prisma.designRecipeItem.create).toHaveBeenCalled();
  });

  it('does not fetch raw nutrition data when returning an updated design item', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-1',
      designRecipe: {
        id: 'design-1',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.designRecipeItem.update.mockResolvedValue(item({ id: 'item-1' }));

    await service.updateItem('item-1', { weightG: 120 }, 'staff-1');

    expect(prisma.designRecipeItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { weightG: 120 },
      select: expect.objectContaining({
        nutritionFood: {
          select: expect.not.objectContaining({
            nutritionData: true,
          }),
        },
      }),
    });
  });

  it('updates items on another internal staff stage draft', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-other',
      designRecipe: {
        id: 'design-other',
        createdBy: 'staff-2',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.designRecipeItem.update.mockResolvedValue(
      item({ id: 'item-other' }),
    );

    await service.updateItem('item-other', { weightG: 120 }, 'staff-1');

    expect(prisma.designRecipeItem.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'item-other' } }),
    );
  });

  it('rejects item updates on a customer-owned draft', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-customer',
      designRecipe: {
        id: 'design-customer',
        createdBy: 'customer-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });

    await expect(
      service.updateItem('item-customer', { weightG: 120 }, 'staff-1'),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.designRecipeItem.update).not.toHaveBeenCalled();
  });

  it('rejects item updates from another customer', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-customer',
      designRecipe: {
        id: 'design-customer',
        createdBy: 'customer-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });

    await expect(
      service.updateItem(
        'item-customer',
        { weightG: 120 },
        { userId: 'customer-2', role: 'CUSTOMER' },
      ),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.designRecipeItem.update).not.toHaveBeenCalled();
  });

  it('persists item reorder updates in one draft-scoped transaction', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    prisma.designRecipeItem.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });

    await expect(
      service.reorderItems(
        'design-1',
        {
          items: [
            { id: 'item-2', sortOrder: 0 },
            { id: 'item-1', sortOrder: 1 },
          ],
        },
        { userId: 'staff-1', role: 'STAFF' },
      ),
    ).resolves.toEqual({ updatedCount: 2 });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.designRecipeItem.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'item-2', designRecipeId: 'design-1' },
      data: { sortOrder: 0 },
    });
    expect(prisma.designRecipeItem.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'item-1', designRecipeId: 'design-1' },
      data: { sortOrder: 1 },
    });
  });

  it('deletes items from another internal staff stage draft', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue({
      id: 'item-other',
      designRecipe: {
        id: 'design-other',
        createdBy: 'staff-2',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      },
    });
    prisma.designRecipeItem.delete.mockResolvedValue(
      item({ id: 'item-other' }),
    );

    await expect(service.removeItem('item-other', 'staff-1')).resolves.toEqual(
      expect.objectContaining({ id: 'item-other' }),
    );

    expect(prisma.designRecipeItem.delete).toHaveBeenCalledWith({
      where: { id: 'item-other' },
    });
  });

  it('treats removing an already deleted item as success (idempotent retry)', async () => {
    prisma.designRecipeItem.findUnique.mockResolvedValue(null);

    await expect(service.removeItem('item-gone', 'staff-1')).resolves.toEqual({
      id: 'item-gone',
      alreadyRemoved: true,
    });

    expect(prisma.designRecipeItem.delete).not.toHaveBeenCalled();
  });

  it('atomically persists a supplied full item ordering and updates only changed items', async () => {
    const tx = {
      designRecipe: { findUnique: jest.fn(), update: jest.fn() },
      designRecipeItem: { findMany: jest.fn(), update: jest.fn() },
    };
    tx.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    tx.designRecipeItem.findMany.mockResolvedValue([
      { id: 'item-1', sortOrder: 0 },
      { id: 'item-2', sortOrder: 1 },
      { id: 'item-3', sortOrder: 2 },
    ]);
    tx.designRecipeItem.update.mockImplementation(({ where, data }: any) =>
      Promise.resolve({ id: where.id, sortOrder: data.sortOrder }),
    );
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback(tx),
    );

    await expect(
      (service as any).updateItemOrder(
        'design-1',
        ['item-2', 'item-1', 'item-3'],
        'staff-1',
      ),
    ).resolves.toEqual([
      { id: 'item-2', sortOrder: 0 },
      { id: 'item-1', sortOrder: 1 },
      { id: 'item-3', sortOrder: 2 },
    ]);

    expect(prisma.designRecipe.findUnique).not.toHaveBeenCalled();
    expect(prisma.designRecipeItem.findMany).not.toHaveBeenCalled();
    expect(tx.designRecipe.findUnique).toHaveBeenCalledWith({
      where: { id: 'design-1' },
      select: {
        id: true,
        createdBy: true,
        status: true,
        publishedRecipeId: true,
        publishedAt: true,
        seriesId: true,
        seriesLifeStage: true,
      },
    });
    expect(tx.designRecipeItem.findMany).toHaveBeenCalledWith({
      where: { designRecipeId: 'design-1' },
      select: { id: true, sortOrder: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(tx.designRecipeItem.update).toHaveBeenCalledTimes(2);
    expect(tx.designRecipeItem.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'item-2' },
      data: { sortOrder: 0 },
      select: { id: true, sortOrder: true },
    });
    expect(tx.designRecipeItem.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'item-1' },
      data: { sortOrder: 1 },
      select: { id: true, sortOrder: true },
    });
    expect(tx.designRecipe.update).toHaveBeenCalledWith({
      where: { id: 'design-1' },
      data: { contentRevision: { increment: 1 } },
    });
  });

  it.each([
    [['item-1', 'item-1'], 'contains duplicate item ids'],
    [['item-1'], 'omits an existing item'],
    [['item-1', 'item-2', 'item-missing'], 'contains an unknown item'],
  ])('rejects a supplied ordering that %s', async (itemIds) => {
    const tx = {
      designRecipe: { findUnique: jest.fn(), update: jest.fn() },
      designRecipeItem: { findMany: jest.fn(), update: jest.fn() },
    };
    tx.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    tx.designRecipeItem.findMany.mockResolvedValue([
      { id: 'item-1', sortOrder: 0 },
      { id: 'item-2', sortOrder: 1 },
    ]);
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback(tx),
    );

    await expect(
      (service as any).updateItemOrder('design-1', itemIds, 'staff-1'),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.designRecipeItem.update).not.toHaveBeenCalled();
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('accepts an empty full ordering for an empty editable draft', async () => {
    const tx = {
      designRecipe: { findUnique: jest.fn(), update: jest.fn() },
      designRecipeItem: { findMany: jest.fn(), update: jest.fn() },
    };
    tx.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    tx.designRecipeItem.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback(tx),
    );

    await expect(
      (service as any).updateItemOrder('design-1', [], 'staff-1'),
    ).resolves.toEqual([]);

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(tx.designRecipeItem.update).not.toHaveBeenCalled();
  });

  it('retries a serializable item-order transaction once after a P2034 conflict', async () => {
    const tx = {
      designRecipe: { findUnique: jest.fn(), update: jest.fn() },
      designRecipeItem: { findMany: jest.fn(), update: jest.fn() },
    };
    tx.designRecipe.findUnique.mockResolvedValue(
      draft({ id: 'design-1', createdBy: 'staff-1', status: 'DRAFT' }),
    );
    tx.designRecipeItem.findMany.mockResolvedValue([]);
    prisma.$transaction
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('write conflict', {
          code: 'P2034',
          clientVersion: 'test',
        }),
      )
      .mockImplementationOnce(async (callback: any) => callback(tx));

    await expect(
      (service as any).updateItemOrder('design-1', [], 'staff-1'),
    ).resolves.toEqual([]);

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.designRecipe.findUnique).toHaveBeenCalledTimes(1);
  });

  it('hard deletes an unpublished draft created by the current staff user', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-delete',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      }),
    );
    prisma.designRecipe.delete.mockResolvedValue(
      draft({ id: 'design-delete' }),
    );

    await expect(
      service.deleteDraft('design-delete', 'staff-1'),
    ).resolves.toEqual(expect.objectContaining({ id: 'design-delete' }));

    expect(prisma.designRecipe.findUnique).toHaveBeenCalledWith({
      where: { id: 'design-delete' },
      select: {
        id: true,
        createdBy: true,
        status: true,
        publishedRecipeId: true,
        publishedAt: true,
      },
    });
    expect(prisma.designRecipe.delete).toHaveBeenCalledWith({
      where: { id: 'design-delete' },
    });
  });

  it('rejects hard deletion after a draft has been published', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        createdBy: 'staff-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-1',
        publishedAt: new Date('2026-05-18T00:00:00.000Z'),
      }),
    );

    await expect(
      service.deleteDraft('design-published', 'staff-1'),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.designRecipe.delete).not.toHaveBeenCalled();
  });

  it('does not reveal or delete drafts owned by another staff user', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-other',
        createdBy: 'staff-2',
        status: 'DRAFT',
      }),
    );

    await expect(
      service.deleteDraft('design-other', 'staff-1'),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.designRecipe.delete).not.toHaveBeenCalled();
  });

  it('lists only drafts created by the current customer', async () => {
    prisma.designRecipe.findMany.mockResolvedValue([
      draft({ id: 'customer-design', createdBy: 'customer-1' }),
    ]);

    await expect(
      service.listDrafts({ userId: 'customer-1', role: 'CUSTOMER' }),
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'customer-design',
        createdBy: 'customer-1',
      }),
    ]);

    expect(prisma.designRecipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdBy: 'customer-1' },
      }),
    );
  });

  it('preserves staff draft listing access to own drafts and published sources', async () => {
    prisma.designRecipe.findMany.mockResolvedValue([
      draft({ id: 'staff-design', createdBy: 'staff-1' }),
    ]);

    await service.listDrafts({ userId: 'staff-1', role: 'STAFF' });

    expect(prisma.designRecipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { createdBy: 'staff-1' },
            {
              status: 'PUBLISHED',
              publishedRecipeId: { not: null },
            },
          ],
        },
      }),
    );
  });

  it('lists one current workbench card per published recipe series', async () => {
    const publishedV1 = draft({
      id: 'design-published-v1',
      name: '萝卜绿豆鸭胸猪里脊',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 1,
      publishedAt: new Date('2026-05-26T03:00:00.000Z'),
      updatedAt: new Date('2026-05-26T03:00:00.000Z'),
    });
    const publishedV2 = draft({
      id: 'design-published-v2',
      name: '萝卜绿豆鸭胸猪里脊',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 2,
      publishedAt: new Date('2026-05-27T02:00:00.000Z'),
      revisionBaseRecipeId: 'recipe-series-1',
      updatedAt: new Date('2026-05-27T02:00:00.000Z'),
    });
    const activeRevision = draft({
      id: 'design-revision',
      name: '萝卜绿豆鸭胸猪里脊 修订',
      status: 'COMPLIANT',
      revisionOfDesignRecipeId: 'design-published-v2',
      revisionBaseRecipeId: 'recipe-series-1',
      updatedAt: new Date('2026-05-27T04:00:00.000Z'),
    });
    const newDraft = draft({
      id: 'new-draft',
      name: '新食谱草稿',
      status: 'DRAFT',
      updatedAt: new Date('2026-05-27T01:00:00.000Z'),
    });
    prisma.designRecipe.findMany.mockResolvedValue([
      activeRevision,
      publishedV2,
      newDraft,
      publishedV1,
    ]);

    await expect(service.listDrafts('staff-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'design-revision',
        revisionChangeState: 'UNCHANGED',
        versionHistory: [
          expect.objectContaining({ id: 'design-revision' }),
          expect.objectContaining({ id: 'design-published-v2' }),
          expect.objectContaining({ id: 'design-published-v1' }),
        ],
      }),
      expect.objectContaining({ id: 'new-draft' }),
    ]);

    expect(prisma.designRecipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { createdBy: 'staff-1' },
            {
              status: 'PUBLISHED',
              publishedRecipeId: { not: null },
            },
          ],
        },
        select: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      }),
    );
  });

  it('returns lightweight workbench cards without item nutrition or cached assessment payloads', async () => {
    prisma.designRecipe.findMany.mockResolvedValue([
      draft({
        id: 'heavy-design',
        items: [item()],
        calculatedNutrition: { large: 'nutrition-cache' },
        complianceStatus: { large: 'assessment-cache' },
        assessmentSummary: { overallStatus: 'NEEDS_REVIEW' },
        missingDataReport: [{ nutrientKey: 'calcium' }],
      }),
    ]);

    const result = await service.listDrafts('staff-1');

    expect(result).toEqual([
      expect.objectContaining({
        id: 'heavy-design',
        name: '成犬鸡肉配方',
        revisionChangeState: 'NOT_REVISION',
      }),
    ]);
    expect(result[0]).not.toHaveProperty('items');
    expect(result[0]).not.toHaveProperty('calculatedNutrition');
    expect(result[0]).not.toHaveProperty('complianceStatus');
    expect(result[0]).not.toHaveProperty('assessmentSummary');
    expect(result[0]).not.toHaveProperty('missingDataReport');
    expect(prisma.designRecipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          id: true,
          items: expect.objectContaining({
            select: expect.objectContaining({
              nutritionFoodId: true,
              weightG: true,
            }),
          }),
        }),
      }),
    );
  });

  it('lists backfilled published source drafts for any staff user', async () => {
    const backfilledPublished = draft({
      id: 'design-backfilled',
      createdBy: 'recipe-designer-backfill',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 11,
      publishedAt: new Date('2026-05-27T03:00:00.000Z'),
    });
    prisma.designRecipe.findMany.mockResolvedValue([backfilledPublished]);

    await expect(service.listDrafts('staff-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'design-backfilled',
        publishedRecipeId: 'recipe-series-1',
        revisionChangeState: 'NOT_REVISION',
      }),
    ]);
  });

  it('marks active revision cards as changed when publishable recipe inputs differ', async () => {
    const baseItem = item({
      id: 'item-base',
      ingredientId: 'ingredient-1',
      nutritionFoodId: 'food-1',
      weightG: 100,
      includeInAssessment: true,
      preparationMethod: '蒸熟',
      sortOrder: 0,
    });
    const changedItem = item({
      id: 'item-revision',
      ingredientId: 'ingredient-1',
      nutritionFoodId: 'food-1',
      weightG: 120,
      includeInAssessment: true,
      preparationMethod: '蒸熟',
      sortOrder: 0,
    });
    const published = draft({
      id: 'design-published',
      name: '鸡肉成犬维护',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 1,
      publishedAt: new Date('2026-05-26T03:00:00.000Z'),
      updatedAt: new Date('2026-05-26T03:00:00.000Z'),
      items: [baseItem],
    });
    const activeRevision = draft({
      id: 'design-revision',
      name: '鸡肉成犬维护 修订',
      status: 'COMPLIANT',
      revisionOfDesignRecipeId: 'design-published',
      revisionBaseRecipeId: 'recipe-series-1',
      updatedAt: new Date('2026-05-27T04:00:00.000Z'),
      items: [changedItem],
    });
    prisma.designRecipe.findMany.mockResolvedValue([activeRevision, published]);

    await expect(service.listDrafts('staff-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'design-revision',
        revisionChangeState: 'CHANGED',
      }),
    ]);
  });

  it('lists the latest published card when a recipe series has no active revision draft', async () => {
    const publishedV1 = draft({
      id: 'design-published-v1',
      name: '萝卜绿豆鸭胸猪里脊',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 1,
      publishedAt: new Date('2026-05-26T03:00:00.000Z'),
      updatedAt: new Date('2026-05-26T03:00:00.000Z'),
    });
    const publishedV2 = draft({
      id: 'design-published-v2',
      name: '萝卜绿豆鸭胸猪里脊',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 2,
      publishedAt: new Date('2026-05-27T02:00:00.000Z'),
      revisionBaseRecipeId: 'recipe-series-1',
      updatedAt: new Date('2026-05-27T02:00:00.000Z'),
    });
    prisma.designRecipe.findMany.mockResolvedValue([publishedV2, publishedV1]);

    await expect(service.listDrafts('staff-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'design-published-v2',
        publishedRecipeVersion: 2,
      }),
    ]);
  });

  it('creates an editable revision draft from a published design recipe', async () => {
    const sourcePublishedAt = new Date('2026-05-27T03:00:00.000Z');
    const sourceItem = item({
      id: 'item-source',
      ingredientId: 'ingredient-source',
      nutritionFoodId: 'food-source',
      weightG: 88,
      includeInAssessment: false,
      preparationMethod: '蒸熟',
      nutrientTargetKey: 'calcium',
      nutrientTargetValue: 1200,
      supplementAlternatives: ['alternative-1', 'alternative-2'],
      sortOrder: 7,
      ingredient: {
        id: 'ingredient-source',
        name: '鸡蛋壳粉',
        type: 'SUPPLEMENT',
        unitDisplayLabel: 'g',
        purchaseUnit: 'g',
        properties: null,
      },
    });
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        name: '鸡肉成犬维护 修订',
        version: 1,
        createdBy: 'staff-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 2,
        publishedAt: sourcePublishedAt,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        isCompliant: true,
        reviewStatus: 'NONE',
        reviewNote: 'approved',
        items: [sourceItem],
      }),
    );
    prisma.designRecipe.aggregate.mockResolvedValue({
      _max: { version: 3 },
    });
    prisma.designRecipe.create.mockResolvedValue(
      draft({
        id: 'design-revision',
        name: '鸡肉成犬维护 修订',
        version: 4,
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        publishedAt: null,
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [sourceItem],
      }),
    );

    await expect(
      service.createRevisionDraft('design-published', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'design-revision',
        status: 'DRAFT',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
    );

    expect(prisma.designRecipe.aggregate).toHaveBeenCalledWith({
      where: { name: '鸡肉成犬维护 修订' },
      _max: { version: true },
    });
    expect(prisma.designRecipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: '鸡肉成犬维护 修订',
        version: 4,
        status: 'DRAFT',
        fediafDogScenario: 'ADULT_MER_110',
        nutritionStandard: 'FEDIAF_2025',
        createdBy: 'staff-1',
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        coverImageUrl: 'https://img.example.com/cover.jpg',
        coverTitle: '成犬鸡肉',
        description: '成犬鸡肉配方展示描述',
        sellingPoint: '鲜肉低敏',
        detailImages: ['https://img.example.com/detail.jpg'],
        publishedAt: null,
        publishedRecipeId: null,
        publishedRecipeVersion: null,
        isCompliant: false,
        reviewStatus: 'NONE',
        reviewNote: null,
        items: {
          create: [
            expect.objectContaining({
              ingredientId: 'ingredient-source',
              nutritionFoodId: 'food-source',
              weightG: 88,
              includeInAssessment: false,
              preparationMethod: '蒸熟',
              nutrientTargetKey: 'calcium',
              nutrientTargetValue: 1200,
              supplementAlternatives: ['alternative-1', 'alternative-2'],
              supplementTargets: [
                expect.objectContaining({
                  fieldPath: 'minerals.calcium',
                  nutrientTargetKey: 'calcium',
                  label: '钙',
                  unit: 'mg',
                  targetValue: 1200,
                }),
              ],
              sortOrder: 7,
            }),
          ],
        },
      }),
      include: expect.any(Object),
    });
  });

  it('★ 售后修订草稿沿用设计思路（顾客交付页那段说明）', async () => {
    const designRationale = '档案里记录豆豆体重偏高，所以配方以低脂为主。';
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        createdBy: 'staff-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 2,
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
        designRationale,
      }),
    );
    prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 3 } });
    prisma.designRecipe.create.mockResolvedValue(
      draft({ id: 'design-revision', status: 'DRAFT' }),
    );

    await service.createRevisionDraft('design-published', 'staff-1');

    expect(prisma.designRecipe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ designRationale }),
      }),
    );
  });

  it('creates a user-owned revision from a backfilled published source draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-backfilled',
        name: '鸡肉成犬维护',
        createdBy: 'recipe-designer-backfill',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 11,
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
        items: [item({ id: 'item-source' })],
      }),
    );
    prisma.designRecipe.findFirst.mockResolvedValue(null);
    prisma.designRecipe.create.mockResolvedValue(
      draft({
        id: 'design-revision',
        name: '鸡肉成犬维护 修订',
        createdBy: 'staff-1',
        status: 'DRAFT',
        revisionOfDesignRecipeId: 'design-backfilled',
        revisionBaseRecipeId: 'recipe-series-1',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      }),
    );

    await expect(
      service.createRevisionDraft('design-backfilled', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'design-revision',
        createdBy: 'staff-1',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
    );

    expect(prisma.designRecipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        createdBy: 'staff-1',
        revisionOfDesignRecipeId: 'design-backfilled',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
      include: expect.any(Object),
    });
  });

  it('reuses an existing active revision draft instead of creating duplicates', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        name: '鸡肉成犬维护',
        createdBy: 'staff-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 2,
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
      }),
    );
    prisma.designRecipe.findFirst.mockResolvedValue(
      draft({
        id: 'design-existing-revision',
        name: '鸡肉成犬维护 修订',
        createdBy: 'staff-1',
        status: 'DRAFT',
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
    );

    await expect(
      service.createRevisionDraft('design-published', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'design-existing-revision',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
    );

    expect(prisma.designRecipe.findFirst).toHaveBeenCalledWith({
      where: {
        createdBy: 'staff-1',
        revisionBaseRecipeId: 'recipe-series-1',
        status: { not: 'PUBLISHED' },
        publishedRecipeId: null,
        publishedAt: null,
      },
      include: expect.any(Object),
      orderBy: { updatedAt: 'desc' },
    });
    expect(prisma.designRecipe.aggregate).not.toHaveBeenCalled();
    expect(prisma.designRecipe.create).not.toHaveBeenCalled();
  });

  it('does not reuse a stale published revision marker as an editable revision draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        name: '鸡肉成犬维护',
        createdBy: 'staff-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 2,
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
        items: [item({ id: 'item-source' })],
      }),
    );
    prisma.designRecipe.findFirst.mockResolvedValue(null);
    prisma.designRecipe.create.mockResolvedValue(
      draft({
        id: 'design-new-revision',
        name: '鸡肉成犬维护 修订',
        createdBy: 'staff-1',
        status: 'DRAFT',
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
    );

    await expect(
      service.createRevisionDraft('design-published', 'staff-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'design-new-revision',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      }),
    );

    expect(prisma.designRecipe.findFirst).toHaveBeenCalledWith({
      where: {
        createdBy: 'staff-1',
        revisionBaseRecipeId: 'recipe-series-1',
        status: { not: 'PUBLISHED' },
        publishedRecipeId: null,
        publishedAt: null,
      },
      include: expect.any(Object),
      orderBy: { updatedAt: 'desc' },
    });
    expect(prisma.designRecipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
      }),
      include: expect.any(Object),
    });
  });

  it('rejects customer revision creation for formal recipes', async () => {
    await expect(
      service.createRevisionDraft('design-published', {
        userId: 'customer-1',
        role: 'CUSTOMER',
      }),
    ).rejects.toThrow('只有员工可以修订正式食谱');

    expect(prisma.designRecipe.findUnique).not.toHaveBeenCalled();
    expect(prisma.designRecipe.create).not.toHaveBeenCalled();
  });

  it('does not create a revision from a customer-created published-looking draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-customer-published',
        createdBy: 'customer-1',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-customer',
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
      }),
    );

    await expect(
      service.createRevisionDraft('design-customer-published', {
        userId: 'staff-1',
        role: 'STAFF',
      }),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.designRecipe.findFirst).not.toHaveBeenCalled();
    expect(prisma.designRecipe.create).not.toHaveBeenCalled();
  });

  it('rejects publishing an unchanged revision draft', async () => {
    const sourceItem = item({
      id: 'item-source',
      ingredientId: 'ingredient-source',
      nutritionFoodId: 'food-source',
      weightG: 88,
      includeInAssessment: true,
      preparationMethod: '蒸熟',
      sortOrder: 7,
    });
    const published = draft({
      id: 'design-published',
      name: '鸡肉成犬维护',
      status: 'PUBLISHED',
      publishedRecipeId: 'recipe-series-1',
      publishedRecipeVersion: 2,
      publishedAt: new Date('2026-05-27T03:00:00.000Z'),
      items: [sourceItem],
    });
    const revision = draft({
      id: 'design-revision',
      name: '鸡肉成犬维护 修订',
      status: 'COMPLIANT',
      revisionOfDesignRecipeId: 'design-published',
      revisionBaseRecipeId: 'recipe-series-1',
      items: [
        item({
          id: 'item-revision',
          ingredientId: 'ingredient-source',
          nutritionFoodId: 'food-source',
          weightG: 88,
          includeInAssessment: true,
          preparationMethod: '蒸熟',
          sortOrder: 7,
        }),
      ],
    });
    prisma.designRecipe.findUnique.mockResolvedValue(revision);
    prisma.designRecipe.findFirst.mockResolvedValue(published);

    await expect(
      service.publishDraft(
        'design-revision',
        { name: '鸡肉成犬维护 修订' },
        adminAccess,
      ),
    ).rejects.toThrow('当前修订与已发布版本一致，无需发布新版本');

    expect(targetProvider.getTargets).not.toHaveBeenCalled();
    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('把「只有字段提示、没有目标值」的补剂目标视为无变更（否则会重复发布出一模一样的版本）', () => {
    const baseline = draft({
      id: 'design-published',
      items: [
        item({
          id: 'item-source',
          ingredientId: 'ingredient-iron',
          nutritionFoodId: 'food-iron',
          weightG: 20,
          includeInAssessment: true,
          preparationMethod: '生',
          supplementTargets: null,
          sortOrder: 3,
        }),
      ],
    });
    const revision = draft({
      id: 'design-revision',
      revisionOfDesignRecipeId: 'design-published',
      revisionBaseRecipeId: 'recipe-chain-1',
      items: [
        item({
          id: 'item-revision',
          ingredientId: 'ingredient-iron',
          nutritionFoodId: 'food-iron',
          weightG: 20,
          includeInAssessment: true,
          preparationMethod: '生',
          // 复制/修订时补上的占位条目：只有字段提示，没有目标值
          supplementTargets: [
            {
              nutrientTargetKey: 'iron',
              fieldPath: 'minerals.iron',
              label: '铁',
              unit: 'mg',
              targetValue: null,
            },
          ],
          sortOrder: 3,
        }),
      ],
    });

    expect(
      (service as any).hasSamePublishableRecipeInputs(
        revision,
        baseline,
        baseline.name,
      ),
    ).toBe(true);
  });

  it('补剂目标值真正发生变化时仍判定为有变更', () => {
    const baseline = draft({
      id: 'design-published',
      items: [
        item({
          id: 'item-source',
          ingredientId: 'ingredient-iron',
          nutritionFoodId: 'food-iron',
          weightG: 20,
          includeInAssessment: true,
          preparationMethod: '生',
          supplementTargets: null,
          sortOrder: 3,
        }),
      ],
    });
    const revision = draft({
      id: 'design-revision',
      revisionOfDesignRecipeId: 'design-published',
      revisionBaseRecipeId: 'recipe-chain-1',
      items: [
        item({
          id: 'item-revision',
          ingredientId: 'ingredient-iron',
          nutritionFoodId: 'food-iron',
          weightG: 20,
          includeInAssessment: true,
          preparationMethod: '生',
          supplementTargets: [
            {
              nutrientTargetKey: 'iron',
              fieldPath: 'minerals.iron',
              label: '铁',
              unit: 'mg',
              targetValue: 22,
            },
          ],
          sortOrder: 3,
        }),
      ],
    });

    expect(
      (service as any).hasSamePublishableRecipeInputs(
        revision,
        baseline,
        baseline.name,
      ),
    ).toBe(false);
  });

  it('rejects revision creation for unpublished design recipes', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-draft',
        createdBy: 'staff-1',
        status: 'DRAFT',
        publishedRecipeId: null,
        publishedAt: null,
      }),
    );

    await expect(
      service.createRevisionDraft('design-draft', 'staff-1'),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.designRecipe.create).not.toHaveBeenCalled();
  });

  it('rejects direct customer publishing before formal recipe side effects', async () => {
    await expect(
      service.publishDraft(
        'design-customer',
        { name: '客户私有草稿' },
        { userId: 'customer-1', role: 'CUSTOMER' },
      ),
    ).rejects.toThrow('只有管理员可以发布正式食谱');

    expect(prisma.recipe.create).not.toHaveBeenCalled();
    expect(prisma.designRecipePublishSnapshot.create).not.toHaveBeenCalled();
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('rejects admin publishing of customer-created private drafts', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-customer',
        name: '客户私有草稿',
        createdBy: 'customer-1',
        status: 'DRAFT',
        isCompliant: true,
        items: [item()],
      }),
    );

    await expect(
      service.publishDraft(
        'design-customer',
        { name: '客户私有草稿' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException('用户私有草稿不能发布为正式食谱'),
    );

    expect(targetProvider.getTargets).not.toHaveBeenCalled();
    expect(prisma.recipe.create).not.toHaveBeenCalled();
    expect(prisma.designRecipePublishSnapshot.create).not.toHaveBeenCalled();
  });

  it('assesses free-total weights and persists draft assessment fields', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: 7100,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'ca_p_ratio',
        label: 'Ca:P',
        category: 'RATIO',
        expressionBasis: 'RATIO',
        unit: 'ratio',
        minValue: 1,
        maxValue: 2,
        fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        calculation: 'RATIO',
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.totalWeightG).toBe(100);
    expect(assessment.energyDensityKcalPerKg).toBe(1310);
    expect(assessment.items[0]).toEqual(
      expect.objectContaining({ id: 'item-1', ratioPercent: 100 }),
    );
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'design-1', contentRevision: 0 },
      data: expect.objectContaining({
        totalWeightG: 100,
        energyDensityKcalPerKg: 1310,
        calculatedNutrition: assessment.nutrients,
        complianceStatus: expect.any(Array),
        status: 'COMPLIANT',
        reviewStatus: 'NONE',
        isCompliant: true,
      }),
    });
  });

  it('does not persist an assessment computed before an item mutation advances the content revision', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        contentRevision: 4,
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    // Simulates a concurrent child mutation committing its version increment
    // between the assessment read and its conditional write.
    prisma.designRecipe.updateMany.mockResolvedValue({ count: 0 });

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.totalWeightG).toBe(100);
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'design-1', contentRevision: 4 },
      data: expect.objectContaining({
        totalWeightG: 100,
        calculatedNutrition: assessment.nutrients,
      }),
    });
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('keeps an untouched empty draft in draft state after automatic assessment', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'empty-stage-design',
        items: [],
        status: 'DRAFT',
        reviewStatus: 'NONE',
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft(
      'empty-stage-design',
      'staff-1',
    );

    expect(assessment.totalWeightG).toBe(0);
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'empty-stage-design', contentRevision: 0 },
      data: expect.objectContaining({
        totalWeightG: 0,
        status: 'DRAFT',
        reviewStatus: 'NONE',
        isCompliant: false,
      }),
    });
  });

  it('returns grouped assessment data without the duplicate flat entries payload', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.groupedEntries.length).toBeGreaterThan(0);
    expect(assessment).not.toHaveProperty('entries');
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'design-1', contentRevision: 0 },
      data: expect.objectContaining({
        complianceStatus: expect.any(Array),
        assessmentSummary: expect.objectContaining({
          rawEntryCount: expect.any(Number),
        }),
      }),
    });
  });

  it('warns when an explicit supplement target remains sufficient after removing the supplement', async () => {
    const cholineSupplement = {
      id: 'ingredient-choline',
      name: '胆碱片',
      type: 'SUPPLEMENT',
      unitDisplayLabel: '片',
      purchaseUnit: '片',
      properties: null,
    };
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item({
            id: 'food-item-1',
            nutritionFood: {
              ...item().nutritionFood,
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                vitamins: { choline: 60 },
              },
            },
          }),
          item({
            id: 'supplement-choline-item',
            ingredientId: 'ingredient-choline',
            weightG: 1,
            ingredient: cholineSupplement,
            supplementTargets: [
              {
                fieldPath: 'vitamins.choline',
                label: '胆碱',
                unit: 'mg',
              },
            ],
            nutritionFood: {
              id: 'food-choline',
              name: '胆碱片',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: {},
                vitamins: { choline: 1000 },
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'ingredient-choline',
                  isPrimary: true,
                  ingredient: cholineSupplement,
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'choline',
        label: '胆碱',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 425,
        maxValue: null,
        fieldPaths: ['vitamins.choline'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.removableSupplementWarnings).toEqual([
      expect.objectContaining({
        itemId: 'supplement-choline-item',
        itemName: '胆碱片',
        targetLabels: ['胆碱'],
      }),
    ]);
    expect(assessment).not.toHaveProperty('entries');
  });

  it('excludes disabled draft items from nutrition assessment without deleting them', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item({ id: 'item-included', weightG: 100 }),
          item({
            id: 'item-disabled',
            weightG: 900,
            includeInAssessment: false,
            nutritionFood: {
              id: 'food-disabled',
              name: '临时排除原料',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 1000,
                  moisture: 0,
                  crudeProtein: 0,
                  crudeFat: 100,
                  ash: 0,
                  fiber: 0,
                },
                minerals: { calcium: 999999, phosphorus: 1 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                { ingredientId: 'ingredient-disabled', isPrimary: true },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.totalWeightG).toBe(100);
    expect(assessment.items.map((candidate) => candidate.id)).toEqual([
      'item-included',
    ]);
    expect(assessment.nutrients.calcium.per1000Kcal).toBeLessThan(5000);
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'design-1', contentRevision: 0 },
      data: expect.objectContaining({
        totalWeightG: 100,
      }),
    });
  });

  it('does not overwrite published design recipe state while refreshing assessment', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-published',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 3,
        publishedAt: new Date('2026-05-27T03:00:00.000Z'),
        items: [item({ id: 'item-published', weightG: 100 })],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());

    const assessment = await service.assessDraft('design-published', 'staff-1');

    expect(assessment.totalWeightG).toBe(100);
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('does not let customers assess or mutate another customer private draft', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-other',
        createdBy: 'customer-2',
        items: [item({ id: 'item-other', weightG: 100 })],
      }),
    );

    await expect(
      service.assessDraft('design-other', {
        userId: 'customer-1',
        role: 'CUSTOMER',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('uses supplement display units for legacy serving-based assessment profiles', async () => {
    const seaweedIngredient = {
      id: 'ingredient-seaweed',
      name: '海藻粉',
      type: 'SUPPLEMENT',
      unitDisplayLabel: '平勺',
      purchaseUnit: '瓶',
      properties: { display_unit: '平勺' },
    };
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item(),
          item({
            id: 'item-seaweed',
            ingredientId: 'ingredient-seaweed',
            weightG: 0.2,
            ingredient: seaweedIngredient,
            nutritionFood: {
              id: 'food-seaweed',
              name: '海藻粉补剂档案',
              nutritionData: {
                meta: { rawBasisType: 'PER_SERVING' },
                macros: {},
                minerals: { iodine: 450 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'ingredient-seaweed',
                  isPrimary: true,
                  ingredient: seaweedIngredient,
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'iodine',
        label: '碘',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'ug',
        minValue: 100,
        maxValue: null,
        fieldPaths: ['minerals.iodine'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');
    const iodine = assessment.groupedEntries.find(
      (entry) => entry.nutrientKey === 'iodine',
    );

    expect(iodine).toEqual(expect.objectContaining({ status: 'COMPLIANT' }));
    expect(iodine?.currentValue).toBeCloseTo(687.023, 3);
    expect(iodine?.contributors).toBeUndefined();

    const loadedDraft = await (service as any).loadDraft('design-1');
    const lazy = await service.assessContributors({
      scenario: loadedDraft.fediafDogScenario,
      nutrientKey: 'iodine',
      items: (service as any).buildAssessmentItems(loadedDraft),
    });
    expect(lazy.contributors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: 'item-seaweed',
          amount: 90,
          amountUnit: '平勺',
          missing: false,
        }),
      ]),
    );
  });

  it('persists null energy density and incomplete summary when energy data is missing', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item({
            nutritionFood: {
              id: 'food-1',
              name: '鸡胸肉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  moisture: 70,
                  crudeProtein: 20,
                  crudeFat: 3,
                  ash: 1,
                },
                minerals: { calcium: 600, phosphorus: 500 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: null,
        fieldPaths: ['minerals.calcium'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());

    const assessment = await service.assessDraft('design-1', 'staff-1');

    expect(assessment.energyDensityKcalPerKg).toBeNull();
    expect(assessment.overallStatus).toBe('INCOMPLETE');
    expect(prisma.designRecipe.updateMany).toHaveBeenCalledWith({
      where: { id: 'design-1', contentRevision: 0 },
      data: expect.objectContaining({
        energyDensityKcalPerKg: null,
        assessmentSummary: expect.objectContaining({
          overallStatus: 'INCOMPLETE',
          summary: expect.any(Object),
          rawSummary: expect.any(Object),
        }),
      }),
    });
  });

  it('rejects publishing incomplete drafts without a review note', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item({
            nutritionFood: {
              id: 'food-1',
              name: '鸡胸肉',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 10, phosphorus: 500 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: null,
        fieldPaths: ['minerals.calcium'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());

    await expect(
      service.publishDraft(
        'design-1',
        { name: '钙不足审核食谱', reviewNote: '   ' },
        adminAccess,
      ),
    ).rejects.toThrow(new BadRequestException('需审核配方必须填写审核说明'));
  });

  it('rejects publishing drafts without energy density even with a review note', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [
          item({
            nutritionFood: {
              id: 'food-1',
              name: '鸡胸肉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  moisture: 70,
                  crudeProtein: 20,
                  crudeFat: 3,
                  ash: 1,
                },
                minerals: { calcium: 600, phosphorus: 500 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: null,
        fieldPaths: ['minerals.calcium'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(draft());
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });

    await expect(
      service.publishDraft(
        'design-1',
        { name: '能量缺失测试食谱', reviewNote: '人工审核钙数据，但能量缺失' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException('能量密度缺失或为 0，无法生成完整营养报告'),
    );
    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('publishes recipe items using mapped ingredient ids instead of nutrition food ids', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '三文鱼成犬维护' },
      adminAccess,
    );

    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'design-1',
        name: '三文鱼成犬维护',
        items: {
          create: [
            expect.objectContaining({
              ingredientId: 'ingredient-1',
              exampleWeight: 100,
            }),
          ],
        },
      }),
    });
    expect(
      prisma.recipe.create.mock.calls[0][0].data.items.create[0],
    ).not.toEqual(expect.objectContaining({ ingredientId: 'food-1' }));
  });

  it('publishes food ratios from FOOD-only weights when gram supplements are present', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'oat-item',
            ingredientId: 'ingredient-oat',
            weightG: 100,
            ingredient: {
              id: 'ingredient-oat',
              name: '燕麦',
              type: 'FOOD',
            },
            nutritionFood: {
              id: 'food-oat',
              name: '燕麦',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 380,
                  moisture: 10,
                  crudeProtein: 13,
                  crudeFat: 7,
                  ash: 2,
                  fiber: 10,
                },
                minerals: { calcium: 54, phosphorus: 523 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [],
            },
          }),
          item({
            id: 'cod-item',
            ingredientId: 'ingredient-cod',
            weightG: 93.2,
            ingredient: {
              id: 'ingredient-cod',
              name: '鳕鱼',
              type: 'FOOD',
            },
            nutritionFood: {
              id: 'food-cod',
              name: '鳕鱼',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 82,
                  moisture: 81,
                  crudeProtein: 18,
                  crudeFat: 0.7,
                  ash: 1.2,
                  fiber: 0,
                },
                minerals: { calcium: 16, phosphorus: 203 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [],
            },
          }),
          item({
            id: 'calcium-item',
            ingredientId: 'ingredient-calcium',
            weightG: 1.3,
            ingredient: {
              id: 'ingredient-calcium',
              name: '碳酸钙粉',
              type: 'SUPPLEMENT',
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            nutritionFood: {
              id: 'food-calcium',
              name: '碳酸钙粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  energyKcal: 0,
                  moisture: 0,
                  crudeProtein: 0,
                  crudeFat: 0,
                  ash: 100,
                  fiber: 0,
                },
                minerals: { calcium: 40000, phosphorus: 0 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      {
        name: '燕麦鳕鱼鲜食',
        reviewNote: '补剂按目标营养素发布',
      },
      adminAccess,
    );

    const publishedItems = prisma.recipe.create.mock.calls[0][0].data.items
      .create as Array<{ ingredientId: string; ratioPercent: number | null }>;
    const foodItems = publishedItems.filter((publishedItem) =>
      ['ingredient-oat', 'ingredient-cod'].includes(publishedItem.ingredientId),
    );
    const calciumItem = publishedItems.find(
      (publishedItem) => publishedItem.ingredientId === 'ingredient-calcium',
    );

    expect(foodItems).toHaveLength(2);
    expect(
      foodItems.reduce(
        (sum, publishedItem) => sum + (publishedItem.ratioPercent ?? 0),
        0,
      ),
    ).toBeCloseTo(100, 8);
    expect(foodItems[0].ratioPercent).toBeCloseTo((100 / 193.2) * 100, 8);
    expect(foodItems[1].ratioPercent).toBeCloseTo((93.2 / 193.2) * 100, 8);
    expect(calciumItem?.ratioPercent).toBeNull();
  });

  it('does not store nutrient target context on food items when adding from a nutrient search', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-1',
        createdBy: 'staff-1',
        status: 'DRAFT',
      }),
    );
    prisma.nutritionFoodMapping.findFirst.mockResolvedValue({
      id: 'mapping-food-1',
    });
    prisma.designRecipeItem.create.mockResolvedValue(
      item({
        id: 'food-item-1',
        ingredientId: 'food-hemp',
      }),
    );

    await service.addItem(
      'design-1',
      {
        ingredientId: 'food-hemp',
        nutritionFoodId: 'nutrition-hemp',
        weightG: 1,
        nutrientTargetKey: 'magnesium',
        nutrientTargetValue: 0.2,
      },
      { userId: 'staff-1', role: 'STAFF' },
    );

    expect(prisma.designRecipeItem.create).toHaveBeenCalledWith({
      data: expect.not.objectContaining({
        nutrientTargetKey: 'magnesium',
        nutrientTargetValue: 0.2,
      }),
      select: expect.any(Object),
    });
  });

  it('publishes revision drafts as the next version of the original formal recipe', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-revision',
        name: '三文鱼成犬维护 修订',
        isCompliant: true,
        revisionOfDesignRecipeId: 'design-published',
        revisionBaseRecipeId: 'recipe-series-1',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst.mockResolvedValue({
      recipeId: 'recipe-series-1',
      version: 2,
    });
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-v3',
      recipeId: 'recipe-series-1',
      version: 3,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-v3',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'design-revision',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 3,
      }),
    );

    await service.publishDraft(
      'design-revision',
      { name: '三文鱼成犬维护' },
      adminAccess,
    );

    expect(prisma.recipe.findFirst).toHaveBeenCalledWith({
      where: { recipeId: 'recipe-series-1' },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'recipe-series-1',
        version: 3,
        name: '三文鱼成犬维护',
      }),
    });
    expect(prisma.designRecipePublishSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        designRecipeId: 'design-revision',
        recipeId: 'recipe-series-1',
        recipeVersion: 3,
      }),
    });
    expect(prisma.designRecipe.update).toHaveBeenLastCalledWith({
      where: { id: 'design-revision' },
      data: expect.objectContaining({
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-series-1',
        publishedRecipeVersion: 3,
      }),
      include: expect.any(Object),
    });
  });

  it('inherits existing presentation media when publishing a designer revision', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'adult-series-revision',
        name: '燕麦鳕鱼猪肉 修订',
        isCompliant: true,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
        detailImages: null,
        videoUrl: null,
        seriesId: 'series-oat-cod-pork',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        revisionBaseRecipeId: 'adult-stage-recipe',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst
      .mockResolvedValueOnce({
        recipeId: 'adult-stage-recipe',
        version: 5,
      })
      .mockResolvedValueOnce({
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
        detailImages: [
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-detail.jpg',
        ],
        videoUrl: 'https://video.sevenkitchen.cloud/oat-cod-pork.mp4',
      });
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-adult-v6',
      recipeId: 'adult-stage-recipe',
      version: 6,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-adult-v6',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'adult-series-revision',
        status: 'PUBLISHED',
        publishedRecipeId: 'adult-stage-recipe',
        publishedRecipeVersion: 6,
      }),
    );

    await service.publishDraft(
      'adult-series-revision',
      { name: '燕麦鳕鱼猪肉' },
      adminAccess,
    );

    expect(prisma.recipe.findFirst).toHaveBeenNthCalledWith(2, {
      where: { recipeId: 'adult-stage-recipe', version: 5 },
      select: {
        id: true,
        coverImageUrl: true,
        coverTitle: true,
        detailImages: true,
        viewCount: true,
        favoriteCount: true,
        diyGenCount: true,
        likeCount: true,
        salesCount: true,
        videoUrl: true,
      },
    });
    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'adult-stage-recipe',
        version: 6,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
        detailImages: [
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-detail.jpg',
        ],
        videoUrl: 'https://video.sevenkitchen.cloud/oat-cod-pork.mp4',
      }),
    });
  });

  it('carries the nutrition profile (raw/cooked state) selected in the designer into the published recipe', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-nutrition-profile',
        isCompliant: true,
        items: [
          item({
            id: 'item-cooked-pepper',
            nutritionFoodId: 'food-cooked-pepper',
            preparationMethod: '水煮沥干',
            nutritionFood: {
              ...item().nutritionFood,
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: false }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-nutrition-profile',
      recipeId: 'design-nutrition-profile',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-nutrition-profile',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({ id: 'design-nutrition-profile', status: 'PUBLISHED' }),
    );

    await service.publishDraft(
      'design-nutrition-profile',
      { name: '熟制红甜椒配方' },
      adminAccess,
    );

    const publishedItems = prisma.recipe.create.mock.calls[0][0].data.items
      .create as Array<{
      ingredientId: string;
      nutritionFoodId: string | null;
    }>;

    expect(publishedItems).toEqual([
      expect.objectContaining({
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'food-cooked-pepper',
      }),
    ]);
  });

  it('rejects publishing when the selected nutrition profile is not mapped to the ingredient', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'design-unmapped-profile',
        isCompliant: true,
        items: [
          item({
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-unmapped',
            nutritionFood: {
              ...item().nutritionFood,
              mappings: [{ ingredientId: 'ingredient-other', isPrimary: true }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());

    await expect(
      service.publishDraft(
        'design-unmapped-profile',
        { name: '未映射营养档案配方' },
        adminAccess,
      ),
    ).rejects.toThrow('营养档案与原料不匹配');

    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('inherits operational counters and moves favorites when publishing a designer revision', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'adult-series-revision',
        name: '燕麦鳕鱼猪肉 修订',
        isCompliant: true,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
        detailImages: null,
        videoUrl: null,
        revisionBaseRecipeId: 'adult-stage-recipe',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst
      .mockResolvedValueOnce({
        recipeId: 'adult-stage-recipe',
        version: 5,
      })
      .mockResolvedValueOnce({
        id: 'recipe-row-adult-v5',
        viewCount: 231,
        favoriteCount: 20,
        diyGenCount: 26,
        likeCount: 3,
        salesCount: 7,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: null,
        detailImages: [
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-detail.jpg',
        ],
        videoUrl: null,
      });
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-adult-v6',
      recipeId: 'adult-stage-recipe',
      version: 6,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-adult-v6',
    });
    prisma.favoriteRecipe.updateMany.mockResolvedValue({ count: 20 });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'adult-series-revision',
        status: 'PUBLISHED',
        publishedRecipeId: 'adult-stage-recipe',
        publishedRecipeVersion: 6,
      }),
    );

    await service.publishDraft(
      'adult-series-revision',
      { name: '燕麦鳕鱼猪肉 修订' },
      adminAccess,
    );

    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'adult-stage-recipe',
        version: 6,
        name: '燕麦鳕鱼猪肉',
        viewCount: 231,
        favoriteCount: 20,
        diyGenCount: 26,
        likeCount: 3,
        salesCount: 7,
        detailImages: [
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-detail.jpg',
        ],
      }),
    });
    expect(prisma.designRecipePublishSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        snapshotData: expect.objectContaining({
          designRecipe: expect.objectContaining({
            name: '燕麦鳕鱼猪肉',
          }),
        }),
      }),
    });
    expect(prisma.designRecipe.update).toHaveBeenCalledWith({
      where: { id: 'adult-series-revision' },
      data: expect.objectContaining({
        status: 'PUBLISHED',
      }),
      include: expect.any(Object),
    });
    expect(
      prisma.designRecipe.update.mock.calls[0][0].data.name,
    ).toBeUndefined();
    expect(prisma.favoriteRecipe.updateMany).toHaveBeenCalledWith({
      where: { recipeId: 'recipe-row-adult-v5' },
      data: { recipeId: 'recipe-row-adult-v6' },
    });
  });

  it('inherits series presentation media when publishing a new life-stage recipe', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'senior-series-design',
        name: '燕麦鳕鱼猪肉',
        isCompliant: true,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
        detailImages: null,
        videoUrl: null,
        seriesId: 'series-oat-cod-pork',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        fediafDogScenario: 'ADULT_MER_95',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      coverImageUrl:
        'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
      coverTitle: '燕麦鳕鱼猪肉',
      detailImages: [],
      videoUrl: null,
    });
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-senior-v1',
      recipeId: 'senior-series-design',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-senior-v1',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'senior-series-design',
        status: 'PUBLISHED',
        publishedRecipeId: 'senior-series-design',
        publishedRecipeVersion: 1,
      }),
    );

    await service.publishDraft(
      'senior-series-design',
      { name: '燕麦鳕鱼猪肉' },
      adminAccess,
    );

    expect(prisma.recipe.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        seriesId: 'series-oat-cod-pork',
        coverImageUrl: { not: null },
      },
      orderBy: [{ updatedAt: 'desc' }, { version: 'desc' }],
      select: {
        coverImageUrl: true,
        coverTitle: true,
        detailImages: true,
        videoUrl: true,
      },
    });
    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'senior-series-design',
        version: 1,
        coverImageUrl:
          'https://img.sevenkitchen.cloud/recipes/oat-cod-pork-cover.jpg',
        coverTitle: '燕麦鳕鱼猪肉',
      }),
    });
  });

  it('assigns the next design version when publishing with an existing final name', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'senior-series-copy',
        name: '小米鳕鱼鸡胸 低能量需求成年犬（95ME）副本',
        version: 1,
        isCompliant: true,
        seriesId: 'series-xiaomi-copy',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        fediafDogScenario: 'ADULT_MER_95',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst.mockResolvedValue(null);
    prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 5 } });
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-senior-v1',
      recipeId: 'senior-series-copy',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-senior-v1',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'senior-series-copy',
        name: '小米鳕鱼鸡胸',
        version: 6,
        status: 'PUBLISHED',
        publishedRecipeId: 'senior-series-copy',
        publishedRecipeVersion: 1,
      }),
    );

    await service.publishDraft(
      'senior-series-copy',
      { name: '小米鳕鱼鸡胸' },
      adminAccess,
    );

    expect(prisma.designRecipe.aggregate).toHaveBeenCalledWith({
      where: { name: '小米鳕鱼鸡胸' },
      _max: { version: true },
    });
    expect(prisma.designRecipe.update).toHaveBeenLastCalledWith({
      where: { id: 'senior-series-copy' },
      data: expect.objectContaining({
        name: '小米鳕鱼鸡胸',
        version: 6,
        status: 'PUBLISHED',
      }),
      include: expect.any(Object),
    });
  });

  it('publishes series drafts with formal recipe series linkage', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'series-design',
        name: '牛肉南瓜鲜食',
        isCompliant: true,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'series-design',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({ id: 'series-design', status: 'PUBLISHED' }),
    );

    await service.publishDraft(
      'series-design',
      { name: '牛肉南瓜鲜食' },
      adminAccess,
    );

    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'series-design',
        name: '牛肉南瓜鲜食',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      }),
    });
  });

  it('publishes series drafts only for the edited series life stage when legacy applicable stages remain', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'adult-series-design',
        name: '燕麦鳕鱼猪肉 修订',
        isCompliant: true,
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        fediafDogScenario: 'ADULT_MER_110',
        applicableLifeStages: ['ADULT', 'SENIOR'],
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-adult-v6',
      recipeId: 'adult-stage-recipe',
      version: 6,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-adult-v6',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({ id: 'adult-series-design', status: 'PUBLISHED' }),
    );

    await service.publishDraft(
      'adult-series-design',
      { name: '燕麦鳕鱼猪肉' },
      adminAccess,
    );

    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
      }),
    });
  });

  it('publishes a new life-stage draft in an existing series with its own formal recipe id', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        id: 'senior-design',
        name: '牛肉南瓜鲜食',
        version: 4,
        isCompliant: true,
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        fediafDogScenario: 'ADULT_MER_95',
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.recipe.findFirst.mockResolvedValue(null);
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-senior',
      recipeId: 'senior-design',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-senior',
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({
        id: 'senior-design',
        status: 'PUBLISHED',
        publishedRecipeId: 'senior-design',
        publishedRecipeVersion: 1,
      }),
    );

    await service.publishDraft(
      'senior-design',
      { name: '牛肉南瓜鲜食' },
      adminAccess,
    );

    expect(prisma.recipe.findFirst).toHaveBeenCalledWith({
      where: {
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
      },
      orderBy: { version: 'desc' },
      select: { recipeId: true, version: true },
    });
    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipeId: 'senior-design',
        version: 1,
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
      }),
    });
    expect(prisma.designRecipe.update).toHaveBeenLastCalledWith({
      where: { id: 'senior-design' },
      data: expect.objectContaining({
        publishedRecipeId: 'senior-design',
        publishedRecipeVersion: 1,
      }),
      include: expect.any(Object),
    });
  });

  it.each([
    ['EARLY_GROWTH_REPRODUCTION', ['PUPPY_UNDER_14_WEEKS']],
    ['LATE_GROWTH', ['PUPPY_14_WEEKS_PLUS']],
    ['ADULT_MER_95', ['LOW_ACTIVITY_ADULT_OR_SENIOR']],
    ['ADULT_MER_110', ['HIGH_ACTIVITY_ADULT']],
    ['REPRODUCTION', ['REPRODUCTION']],
  ])(
    'publishes %s drafts with the precise backend recipe life stage',
    async (scenario, expectedLifeStages) => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          fediafDogScenario: scenario,
          // 产品线上架必须先选适用生命阶段；这里直接用它锁定发布口径。
          applicableLifeStages: expectedLifeStages,
          isCompliant: true,
          items: [item()],
        }),
      );
      targetProvider.getTargets.mockResolvedValue(compliantTargets());
      prisma.designRecipe.update.mockResolvedValue(
        draft({ status: 'PUBLISHED' }),
      );
      prisma.recipe.create.mockResolvedValue({
        id: 'recipe-row-1',
        recipeId: 'design-1',
        version: 1,
      });
      prisma.designRecipePublishSnapshot.create.mockResolvedValue({
        id: 'snapshot-1',
      });

      await service.publishDraft(
        'design-1',
        { name: '阶段映射食谱' },
        adminAccess,
      );

      expect(prisma.recipe.create.mock.calls[0][0].data).toEqual(
        expect.objectContaining({
          applicableLifeStages: expectedLifeStages,
        }),
      );
    },
  );

  it('publishes admin-editable recipe metadata and nutrition summary', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        fediafDogScenario: 'REPRODUCTION',
        targetHealthTags: ['tag-skin', 'tag-weight'],
        applicableLifeStages: ['REPRODUCTION'],
        isCompliant: true,
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '三文鱼繁殖期配方' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    expect(createData.status).toBe('DRAFT');
    expect(createData.designSource).toBe('Setar');
    // 2026-10-21：配置没注入时统一回落到全局默认 1.07（原先是设计器旧写死值 1.05）
    expect(createData.productionLossRate).toBe(1.07);
    expect(createData.batchLaborHours).toBe(2);
    expect(createData.applicableLifeStages).toEqual(['REPRODUCTION']);
    expect(createData.healthTagAssignments).toEqual({
      create: [{ healthTagId: 'tag-skin' }, { healthTagId: 'tag-weight' }],
    });
    expect(createData.nutritionDetailedData).toEqual(
      expect.objectContaining({
        source: 'SETAR_RECIPE_DESIGNER',
        schemaVersion: 1,
        standard: 'FEDIAF_2025',
        scenario: 'REPRODUCTION',
        summary: {
          moisture_pct: 70,
          protein_dm_pct: 66.67,
          fat_dm_pct: 10,
          fiber_dm_pct: 0,
          ash_dm_pct: 3.33,
          carbs_dm_pct: 20,
          ca_p_ratio: 1.2,
          energy_density_kcal_per_kg: 1310,
        },
        report: expect.objectContaining({
          ingredientRows: [
            // 2026-10-15 起（提交 3836ba27）食材行不再有 amountLabel：食材只给重量占比，
            // 浓度列对食材固定为 '-'。旧断言 expectation 是 amountLabel: '100g'（改版前的旧行为）。
            expect.objectContaining({
              ingredientName: '鸡胸肉',
              concentrationLabel: '-',
              weightPercentLabel: '100%',
            }),
          ],
          macroRows: expect.arrayContaining([
            expect.objectContaining({
              key: 'crudeProtein',
              name: '蛋白质',
              dryMatterLabel: '66.67%',
              energyPercentLabel: '61.07%',
            }),
            expect.objectContaining({
              key: 'crudeFat',
              name: '脂肪',
              dryMatterLabel: '10%',
              energyPercentLabel: '20.61%',
            }),
            expect.objectContaining({
              key: 'carbohydrate',
              name: '碳水',
              dryMatterLabel: '20%',
              energyPercentLabel: '18.32%',
            }),
          ]),
          energyDensityRows: expect.arrayContaining([
            expect.objectContaining({
              label: '每公斤配方',
              value: '1310 kcal/kg',
            }),
          ]),
          nutrientSections: expect.objectContaining({
            minerals: expect.objectContaining({
              title: '微量元素',
              dryMatterHeader: '/100gDM',
              rows: expect.arrayContaining([
                expect.objectContaining({
                  key: 'calcium',
                  name: '钙',
                  unit: 'mg',
                  status: 'COMPLIANT',
                }),
              ]),
            }),
          }),
        }),
      }),
    );
    expect(createData.nutritionDetailedData.protein_dm_pct).toBe(66.67);
  });

  it('rounds published energy density and stores combination nutrients in report sections', async () => {
    const baseItem = item();
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            nutritionFood: {
              ...baseItem.nutritionFood,
              displayNameZh: '鲜鸡胸肉（生）',
              nutritionData: {
                ...baseItem.nutritionFood.nutritionData,
                macros: {
                  ...baseItem.nutritionFood.nutritionData.macros,
                  crudeFat: 3.1,
                },
                minerals: { calcium: 600, phosphorus: 500 },
                fattyAcids: { epa: 0.06, dha: 0.07 },
              },
            },
          }),
          item({
            id: 'water-item',
            nutritionFoodId: 'food-water',
            weightG: 3,
            nutritionFood: {
              id: 'food-water',
              name: '清水',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: {
                  moisture: 100,
                  crudeProtein: 0,
                  crudeFat: 0,
                  ash: 0,
                  fiber: 0,
                },
                minerals: { calcium: 0, phosphorus: 0 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [{ ingredientId: 'ingredient-water', isPrimary: true }],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: 10000,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'phosphorus',
        label: '磷',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: 10000,
        fieldPaths: ['minerals.phosphorus'],
      },
      {
        nutrientKey: 'calciumPhosphorusRatio',
        label: '钙磷比',
        category: 'RATIO',
        expressionBasis: 'RATIO',
        unit: 'ratio',
        minValue: 1,
        maxValue: 2,
        fieldPaths: ['minerals.calcium', 'minerals.phosphorus'],
        calculation: 'RATIO',
      },
      {
        nutrientKey: 'epaDha',
        label: 'EPA + DHA',
        category: 'COMBINATION',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: null,
        maxValue: null,
        fieldPaths: ['fattyAcids.epa', 'fattyAcids.dha'],
        calculation: 'SUM',
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '组合营养食谱' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    expect(createData.energyDensityKcalPerKg).toBe(1277);
    expect(createData.nutritionDetailedData.report.ingredientRows[0]).toEqual(
      expect.objectContaining({
        ingredientName: '鲜鸡胸肉（生）',
      }),
    );
    expect(createData.nutritionDetailedData.report.energyDensityRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: '每公斤配方',
          value: '1277 kcal/kg',
        }),
      ]),
    );
    expect(
      createData.nutritionDetailedData.report.nutrientSections.minerals.rows,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'calciumPhosphorusRatio',
          name: '钙磷比',
          unit: '比例',
        }),
      ]),
    );
    expect(
      createData.nutritionDetailedData.report.nutrientSections.fattyAcids.rows,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'epaDha',
          name: 'EPA + DHA',
          unit: 'g',
        }),
      ]),
    );
  });

  // 2026-10-15 起（提交 3836ba27）「食谱原料清单」一列的口径变了：食材给重量占比、
  // 补剂给浓度，不再把食材的克和补剂的粒/片混在同一列「用量」里比较。
  // 旧断言钉的是改版前的 amountLabel（补剂显示单位「2平勺」）——那是旧行为，已随改版废弃。
  // 现在补剂这一列读 supplementTargets 渲染「每kg食材添加{值}{单位}{名称}」，
  // 补剂自身的添加量（多少克/多少平勺）不再出现在这份报告的这一行里。
  it('formats published supplement report rows with concentration, brand, and spec', () => {
    const rows = (service as any).buildPublishedIngredientReportRows(
      {
        items: [
          {
            id: 'supplement-item-1',
            ingredientId: 'supplement-calcium',
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '碳酸钙粉营养档案',
              displayNameZh: '碳酸钙粉 · NOW · 227g/瓶',
              mappings: [],
            },
            ingredient: {
              id: 'supplement-calcium',
              name: '碳酸钙',
              type: 'SUPPLEMENT',
              unitDisplayLabel: null,
              purchaseUnit: 'g',
              properties: { display_unit: '平勺' },
              brand: 'NOW',
              productModel: '227g/瓶',
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                nutrientTargetKey: 'calcium',
                label: '钙',
                unit: 'mg',
                targetValue: 2800,
              },
            ],
          },
        ],
      },
      {
        items: [
          {
            id: 'supplement-item-1',
            name: '碳酸钙',
            weightG: 2,
            ratioPercent: 2,
          },
        ],
      },
    );

    expect(rows).toEqual([
      {
        ingredientName: '碳酸钙粉 · NOW · 227g/瓶',
        concentrationLabel: '每kg食材添加2800mg钙',
        weightPercentLabel: '-',
      },
    ]);
  });

  it('blocks publishing old designer drafts whose included item has no preparation method', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            preparationMethod: null,
            ingredient: {
              id: 'ingredient-1',
              name: '鸡胸肉',
              type: 'FOOD',
              properties: { cfct_class: '禽肉类及制品' },
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());

    // 预处理方式是硬性要求；preparationNote 不能替代，也不再发布时静默补默认值。
    await expect(
      service.publishDraft(
        'design-1',
        { name: '历史部位处理食谱' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '食材「鸡胸肉」未填写部位 / 状态 / 预处理，不能发布或加入待提交',
      ),
    );

    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('falls back to calcium and phosphorus totals when publishing calcium-phosphorus ratio', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: 10000,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'phosphorus',
        label: '磷',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: 10000,
        fieldPaths: ['minerals.phosphorus'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '钙磷比兜底食谱' },
      adminAccess,
    );

    expect(
      prisma.recipe.create.mock.calls[0][0].data.nutritionDetailedData
        .ca_p_ratio,
    ).toBe(1.2);
  });

  it('publishes supplement targets from actual nutrient contribution per kg', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 414,
            nutritionFood: {
              id: 'food-1',
              name: '低钙基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 0, phosphorus: 500 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-item-1',
            ingredientId: 'supplement-calcium',
            weightG: 3,
            nutrientTargetKey: 'calcium',
            nutrientTargetValue: 500,
            ingredient: {
              id: 'supplement-calcium',
              name: '鸡蛋壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '鸡蛋壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { calcium: 36000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-calcium',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-calcium',
                    name: '鸡蛋壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '补剂目标食谱', reviewNote: '补剂目标映射回归测试' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const supplementItem = createData.items.create.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-calcium',
    );
    const expectedTargetValue = roundTargetValue((1080 / 417) * 1000);

    expect(supplementItem).toEqual(
      expect.objectContaining({
        exampleWeight: 3,
        nutrientTargetKey: 'calcium',
        nutrientTargetValue: expect.any(Number),
        ratioPercent: null,
        supplementTargets: [
          expect.objectContaining({
            fieldPath: 'minerals.calcium',
            label: '钙',
            targetValuePerKg: expect.any(Number),
            unit: 'mg',
          }),
        ],
      }),
    );
    expect(supplementItem.nutrientTargetValue).toBe(expectedTargetValue);
    expect(supplementItem.supplementTargets[0].targetValuePerKg).toBe(
      expectedTargetValue,
    );
  });

  it('publishes explicit supplement targets even when removing the supplement keeps the nutrient compliant', async () => {
    const cholineSupplement = {
      id: 'supplement-choline',
      name: '胆碱片',
      type: 'SUPPLEMENT',
      unitDisplayLabel: '片',
      purchaseUnit: '片',
      properties: null,
    };
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              id: 'food-1',
              name: '胆碱充足基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                vitamins: { choline: 60 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-choline-item',
            ingredientId: 'supplement-choline',
            weightG: 1,
            nutrientTargetKey: 'choline',
            nutrientTargetValue: 425,
            supplementTargets: [
              {
                fieldPath: 'vitamins.choline',
                label: '胆碱',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            ingredient: cholineSupplement,
            nutritionFood: {
              id: 'food-supplement-choline',
              name: '胆碱片',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: {},
                vitamins: { choline: 1000 },
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-choline',
                  isPrimary: true,
                  ingredient: cholineSupplement,
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'choline',
        label: '胆碱',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 425,
        maxValue: null,
        fieldPaths: ['vitamins.choline'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '小米鳕鱼鸡胸' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const supplementItem = createData.items.create.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-choline',
    );

    expect(supplementItem).toEqual(
      expect.objectContaining({
        nutrientTargetKey: 'choline',
        nutrientTargetValue: roundTargetValue((10 / 101) * 1000),
        supplementTargets: [
          expect.objectContaining({
            fieldPath: 'vitamins.choline',
            label: '胆碱',
            unit: 'mg',
            targetValuePerKg: roundTargetValue((10 / 101) * 1000),
          }),
        ],
      }),
    );
  });

  it('does not publish legacy nutrient target fields for non-supplement ingredients', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-hemp-item',
            ingredientId: 'food-hemp',
            weightG: 1,
            nutrientTargetKey: 'magnesium',
            nutrientTargetValue: 0.2,
            ingredient: {
              id: 'food-hemp',
              name: '火麻籽',
              type: 'FOOD',
            },
            nutritionFood: {
              ...item().nutritionFood,
              id: 'nutrition-hemp',
              name: '火麻籽',
              mappings: [
                {
                  ingredientId: 'food-hemp',
                  isPrimary: true,
                  ingredient: {
                    id: 'food-hemp',
                    name: '火麻籽',
                    type: 'FOOD',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '食材目标清理食谱', reviewNote: '允许人工审核发布' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const foodItem = createData.items.create.find(
      (createdItem: any) => createdItem.ingredientId === 'food-hemp',
    );

    expect(foodItem).not.toHaveProperty('nutrientTargetKey');
    expect(foodItem).not.toHaveProperty('nutrientTargetValue');
    expect(foodItem).not.toHaveProperty('supplementTargets');
  });

  it('stores actual supplement contribution instead of FEDIAF minimum targets', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              id: 'food-1',
              name: '低矿物基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 0, phosphorus: 500, iodine: 0.001 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-calcium-item',
            ingredientId: 'supplement-calcium',
            weightG: 1,
            nutrientTargetKey: 'calcium',
            nutrientTargetValue: 1.45,
            ingredient: {
              id: 'supplement-calcium',
              name: '鸡蛋壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '鸡蛋壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { calcium: 38000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-calcium',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-calcium',
                    name: '鸡蛋壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
          item({
            id: 'supplement-iodine-item',
            ingredientId: 'supplement-iodine',
            weightG: 1,
            nutrientTargetKey: 'iodine',
            nutrientTargetValue: 0.3,
            ingredient: {
              id: 'supplement-iodine',
              name: '海藻粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValuePerKg: 1000,
              },
            ],
            nutritionFood: {
              id: 'food-supplement-iodine',
              name: '海藻粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { iodine: 30000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-iodine',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-iodine',
                    name: '海藻粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'g',
        minValue: 1.45,
        maxValue: 7.1,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'iodine',
        label: '碘',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 0.3,
        maxValue: 2.6,
        fieldPaths: ['minerals.iodine'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '补剂单位换算食谱', reviewNote: '单位换算回归测试' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const items = createData.items.create;
    const calciumTarget = items.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-calcium',
    )?.supplementTargets?.[0];
    const iodineTarget = items.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-iodine',
    )?.supplementTargets?.[0];

    expect(calciumTarget).toMatchObject({
      fieldPath: 'minerals.calcium',
      label: '钙',
      unit: 'mg',
    });
    expect(calciumTarget.targetValuePerKg).toBe(
      roundTargetValue((380 / 102) * 1000),
    );
    expect(iodineTarget).toMatchObject({
      fieldPath: 'minerals.iodine',
      label: '碘',
      unit: 'μg',
    });
    expect(iodineTarget.targetValuePerKg).toBe(
      roundTargetValue((300 / 102) * 1000),
    );
  });

  it('publishes every explicit target for a multi-nutrient supplement', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              id: 'food-1',
              name: '基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 600, phosphorus: 500, zinc: 0.001 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-multi-item',
            ingredientId: 'supplement-multi',
            weightG: 1,
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            ingredient: {
              id: 'supplement-multi',
              name: '复合矿物粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
              {
                fieldPath: 'minerals.zinc',
                label: '锌',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            nutritionFood: {
              id: 'food-supplement-multi',
              name: '复合矿物粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { calcium: 1000, zinc: 3000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-multi',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-multi',
                    name: '复合矿物粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 500,
        maxValue: 7100,
        fieldPaths: ['minerals.calcium'],
      },
      {
        nutrientKey: 'zinc',
        label: '锌',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 20.8,
        maxValue: 227,
        fieldPaths: ['minerals.zinc'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '复合补剂目标食谱', reviewNote: '复合补剂目标回归测试' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const supplementItem = createData.items.create.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-multi',
    );

    expect(supplementItem.supplementTargets).toHaveLength(2);
    expect(supplementItem.supplementTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: 'minerals.calcium',
          label: '钙',
          unit: 'mg',
          targetValuePerKg: roundTargetValue((10 / 101) * 1000),
        }),
        expect.objectContaining({
          fieldPath: 'minerals.zinc',
          label: '锌',
          unit: 'mg',
          targetValuePerKg: roundTargetValue((30 / 101) * 1000),
        }),
      ]),
    );
    expect(supplementItem).toMatchObject({
      nutrientTargetKey: 'zinc',
      nutrientTargetValue: roundTargetValue((30 / 101) * 1000),
    });
  });

  it('rejects publishing a supplement that has neither explicit nor default targets (no deficiency inference)', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              id: 'food-1',
              name: '低钙基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 0, phosphorus: 500 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-item-1',
            ingredientId: 'supplement-calcium',
            nutritionFoodId: 'food-supplement-calcium',
            weightG: 1,
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            ingredient: {
              id: 'supplement-calcium',
              name: '鸡蛋壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '鸡蛋壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { calcium: 38000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-calcium',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-calcium',
                    name: '鸡蛋壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    // 营养档案没有默认目标：必须硬阻断，不能按“移除后是否出现缺口”反推成钙
    prisma.nutritionFood.findUnique.mockResolvedValue({
      id: 'food-supplement-calcium',
      name: '鸡蛋壳粉',
      nutritionData: {
        meta: { rawBasisType: 'PER_100_G' },
        macros: { energyKcal: 0 },
        minerals: { calcium: 38000 },
      },
      defaultSupplementTargets: null,
    });

    await expect(
      service.publishDraft(
        'design-1',
        { name: '补剂目标缺失食谱', reviewNote: '补剂缺少营养目标' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '补剂「鸡蛋壳粉」未填写有效的补剂目标：需要至少一条包含 fieldPath 且每 kg 目标值大于 0 的 supplementTargets',
      ),
    );

    expect(prisma.recipe.create).not.toHaveBeenCalled();
    expect(prisma.designRecipePublishSnapshot.create).not.toHaveBeenCalled();
  });

  it('rejects publishing a functional supplement (fiber) without any target instead of inferring one', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item(),
          item({
            id: 'supplement-fiber-item',
            ingredientId: 'supplement-fiber',
            nutritionFoodId: 'food-supplement-fiber',
            weightG: 1,
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            ingredient: {
              id: 'supplement-fiber',
              name: '洋车前子壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            nutritionFood: {
              id: 'food-supplement-fiber',
              name: '洋车前子壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0, fiber: 80 },
                minerals: {},
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-fiber',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-fiber',
                    name: '洋车前子壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.nutritionFood.findUnique.mockResolvedValue({
      id: 'food-supplement-fiber',
      name: '洋车前子壳粉',
      nutritionData: {
        meta: { rawBasisType: 'PER_100_G' },
        macros: { energyKcal: 0, fiber: 80 },
      },
      defaultSupplementTargets: null,
    });

    await expect(
      service.publishDraft(
        'design-1',
        { name: '功能性补剂食谱', reviewNote: '功能性补剂缺少营养目标' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '补剂「洋车前子壳粉」未填写有效的补剂目标：需要至少一条包含 fieldPath 且每 kg 目标值大于 0 的 supplementTargets',
      ),
    );

    expect(prisma.recipe.create).not.toHaveBeenCalled();
    expect(prisma.designRecipePublishSnapshot.create).not.toHaveBeenCalled();
  });

  it('publishes a library-added B-vitamin supplement with persisted supplement targets', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              ...item().nutritionFood,
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                vitamins: {
                  vitaminB1: 0.6,
                  vitaminB2: 0.6,
                  vitaminB6: 0.7,
                  vitaminB12: 2,
                },
              },
            },
          }),
          item({
            id: 'supplement-yeast',
            ingredientId: 'supplement-yeast',
            nutritionFoodId: 'food-supplement-yeast',
            weightG: 5,
            nutrientTargetKey: null,
            nutrientTargetValue: null,
            ingredient: {
              id: 'supplement-yeast',
              name: '营养酵母粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            // 发布门槛要求补剂已持久化显式目标；这些目标由营养档案默认目标生成。
            supplementTargets: [
              {
                fieldPath: 'vitamins.vitaminB1',
                label: '维生素 B1',
                unit: 'mg',
                targetValuePerKg: 1,
              },
              {
                fieldPath: 'vitamins.vitaminB2',
                label: '维生素 B2',
                unit: 'mg',
                targetValuePerKg: 1,
              },
              {
                fieldPath: 'vitamins.vitaminB6',
                label: '维生素 B6',
                unit: 'mg',
                targetValuePerKg: 1,
              },
              {
                fieldPath: 'vitamins.vitaminB12',
                label: '维生素 B12',
                unit: 'μg',
                targetValuePerKg: 1,
              },
            ],
            nutritionFood: {
              id: 'food-supplement-yeast',
              name: '营养酵母粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_1_G' },
                macros: { energyKcal: 0, crudeProtein: 0.5 },
                minerals: {},
                vitamins: {
                  vitaminB1: 0.6,
                  vitaminB2: 0.6,
                  vitaminB6: 0.7,
                  vitaminB12: 2,
                },
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-yeast',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-yeast',
                    name: '营养酵母粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      ...compliantTargets(),
      {
        nutrientKey: 'vitaminB1',
        label: '维生素 B1',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB1'],
      },
      {
        nutrientKey: 'vitaminB2',
        label: '维生素 B2',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB2'],
      },
      {
        nutrientKey: 'vitaminB6',
        label: '维生素 B6',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 1,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB6'],
      },
      {
        nutrientKey: 'vitaminB12',
        label: '维生素 B12',
        category: 'VITAMIN',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'μg',
        minValue: 5,
        maxValue: null,
        fieldPaths: ['vitamins.vitaminB12'],
      },
    ]);
    prisma.nutritionFood.findUnique.mockResolvedValue({
      id: 'food-supplement-yeast',
      name: '营养酵母粉',
      nutritionData: {
        meta: { rawBasisType: 'PER_1_G' },
        macros: { energyKcal: 0, crudeProtein: 0.5 },
        minerals: {},
        vitamins: {
          vitaminB1: 0.6,
          vitaminB2: 0.6,
          vitaminB6: 0.7,
          vitaminB12: 2,
        },
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      },
      defaultSupplementTargets: [
        { fieldPath: 'vitamins.vitaminB1', label: '维生素 B1', unit: 'mg' },
        { fieldPath: 'vitamins.vitaminB2', label: '维生素 B2', unit: 'mg' },
        { fieldPath: 'vitamins.vitaminB6', label: '维生素 B6', unit: 'mg' },
        { fieldPath: 'vitamins.vitaminB12', label: '维生素 B12', unit: 'μg' },
      ],
    });
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '营养酵母粉配方', reviewNote: '补剂默认目标回归测试' },
      adminAccess,
    );

    const createData = prisma.recipe.create.mock.calls[0][0].data;
    const supplementItem = createData.items.create.find(
      (createdItem: any) => createdItem.ingredientId === 'supplement-yeast',
    );

    expect(supplementItem).toMatchObject({
      nutrientTargetKey: 'vitaminB12',
      nutrientTargetValue: roundTargetValue((10 / 105) * 1000),
    });
    expect(supplementItem.supplementTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: 'vitamins.vitaminB12',
          label: '维生素 B12',
          unit: 'μg',
          targetValuePerKg: roundTargetValue((10 / 105) * 1000),
        }),
        expect.objectContaining({
          fieldPath: 'vitamins.vitaminB6',
          label: '维生素 B6',
          unit: 'mg',
          targetValuePerKg: roundTargetValue((3.5 / 105) * 1000),
        }),
        expect.objectContaining({
          fieldPath: 'vitamins.vitaminB1',
          label: '维生素 B1',
          unit: 'mg',
          targetValuePerKg: roundTargetValue((3 / 105) * 1000),
        }),
        expect.objectContaining({
          fieldPath: 'vitamins.vitaminB2',
          label: '维生素 B2',
          unit: 'mg',
          targetValuePerKg: roundTargetValue((3 / 105) * 1000),
        }),
      ]),
    );
    expect(
      supplementItem.supplementTargets.some(
        (target: any) => target.fieldPath === 'macros.crudeProtein',
      ),
    ).toBe(false);
  });

  it('rejects publishing when an explicit supplement target has no nutrition profile amount', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item(),
          item({
            id: 'supplement-item-1',
            ingredientId: 'supplement-calcium',
            weightG: 1,
            nutrientTargetKey: 'calcium',
            nutrientTargetValue: 500,
            supplementTargets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                unit: 'mg',
                targetValuePerKg: 1000,
              },
            ],
            ingredient: {
              id: 'supplement-calcium',
              name: '鸡蛋壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '鸡蛋壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: {},
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-calcium',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-calcium',
                    name: '鸡蛋壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());

    await expect(
      service.publishDraft(
        'design-1',
        {
          name: '补剂营养档案缺失食谱',
          reviewNote: '补剂营养档案缺失回归测试',
        },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '营养档案中「钙」（minerals.calcium）为空或为 0，不能作为补剂目标',
      ),
    );

    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('blocks historical supplements that only have legacy single-target fields', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            id: 'food-item-1',
            ingredientId: 'ingredient-1',
            weightG: 100,
            nutritionFood: {
              id: 'food-1',
              name: '低钙基础食材',
              nutritionData: {
                ...item().nutritionFood.nutritionData,
                minerals: { calcium: 0, phosphorus: 500 },
              },
              mappings: [{ ingredientId: 'ingredient-1', isPrimary: true }],
            },
          }),
          item({
            id: 'supplement-item-1',
            ingredientId: 'supplement-calcium',
            weightG: 1,
            nutrientTargetKey: 'calcium',
            nutrientTargetValue: 999,
            ingredient: {
              id: 'supplement-calcium',
              name: '鸡蛋壳粉',
              type: 'SUPPLEMENT',
              unitDisplayLabel: 'g',
              purchaseUnit: 'g',
              properties: null,
            },
            nutritionFood: {
              id: 'food-supplement-calcium',
              name: '鸡蛋壳粉',
              nutritionData: {
                meta: { rawBasisType: 'PER_100_G' },
                macros: { energyKcal: 0 },
                minerals: { calcium: 38000 },
                vitamins: {},
                fattyAcids: {},
                aminoAcids: {},
                customItems: [],
              },
              mappings: [
                {
                  ingredientId: 'supplement-calcium',
                  isPrimary: true,
                  ingredient: {
                    id: 'supplement-calcium',
                    name: '鸡蛋壳粉',
                    type: 'SUPPLEMENT',
                  },
                },
              ],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    // 历史单目标字段（nutrientTargetKey/Value）不再被当作有效 supplementTargets；
    // 门槛要求逐项保存 fieldPath + 每 kg 目标值，不做任何推断。
    await expect(
      service.publishDraft(
        'design-1',
        { name: '旧字段目标食谱', reviewNote: '历史单目标字段兼容' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '补剂「鸡蛋壳粉」未填写有效的补剂目标：需要至少一条包含 fieldPath 且每 kg 目标值大于 0 的 supplementTargets',
      ),
    );
    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('rejects publishing without a final recipe name', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        name: '未命名食谱',
        isCompliant: true,
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());

    await expect(
      service.publishDraft('design-1', { name: '   ' }, adminAccess),
    ).rejects.toThrow(new BadRequestException('请填写食谱名称'));

    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it('records review approval when publishing a non-compliant draft with a review note', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        items: [item()],
      }),
    );
    targetProvider.getTargets.mockResolvedValue([
      {
        nutrientKey: 'calcium',
        label: '钙',
        category: 'MINERAL',
        expressionBasis: 'PER_1000_KCAL_ME',
        unit: 'mg',
        minValue: 10000,
        maxValue: null,
        fieldPaths: ['minerals.calcium'],
      },
    ]);
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '钙不足审核食谱', reviewNote: '人工确认钙不足但允许第一版发布' },
      adminAccess,
    );

    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: 'DRAFT',
      }),
    });
    expect(prisma.designRecipePublishSnapshot.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reviewStatus: 'APPROVED',
        reviewNote: '人工确认钙不足但允许第一版发布',
        publishedBy: 'admin-1',
      }),
    });
    expect(prisma.designRecipe.update).toHaveBeenLastCalledWith({
      where: { id: 'design-1' },
      data: expect.objectContaining({
        status: 'PUBLISHED',
        reviewStatus: 'APPROVED',
        reviewedBy: 'admin-1',
        reviewedAt: expect.any(Date),
      }),
      include: expect.any(Object),
    });
  });

  it('publishes using the same loaded draft that was assessed', async () => {
    const firstLoadedItem = item({
      id: 'item-loaded-for-publish',
      weightG: 100,
      nutritionFood: {
        ...item().nutritionFood,
        id: 'food-loaded-for-publish',
        mappings: [{ ingredientId: 'ingredient-loaded', isPrimary: true }],
      },
    });
    const staleSecondLoadItem = item({
      id: 'item-stale-second-load',
      weightG: 200,
      nutritionFood: {
        ...item().nutritionFood,
        id: 'food-stale-second-load',
        mappings: [{ ingredientId: 'ingredient-stale', isPrimary: true }],
      },
    });
    prisma.designRecipe.findUnique
      .mockResolvedValueOnce(draft({ items: [firstLoadedItem] }))
      .mockResolvedValueOnce(draft({ items: [staleSecondLoadItem] }));
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(
      draft({ status: 'PUBLISHED' }),
    );
    prisma.recipe.create.mockResolvedValue({
      id: 'recipe-row-1',
      recipeId: 'design-1',
      version: 1,
    });
    prisma.designRecipePublishSnapshot.create.mockResolvedValue({
      id: 'snapshot-1',
    });

    await service.publishDraft(
      'design-1',
      { name: '加载一致性测试食谱' },
      adminAccess,
    );

    expect(prisma.designRecipe.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.recipe.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        items: {
          create: [
            expect.objectContaining({
              ingredientId: 'ingredient-loaded',
              ratioPercent: 100,
            }),
          ],
        },
      }),
    });
  });

  it('rejects publishing when a nutrition food has no ingredient mapping', async () => {
    prisma.designRecipe.findUnique.mockResolvedValue(
      draft({
        isCompliant: true,
        items: [
          item({
            nutritionFood: {
              id: 'food-unmapped',
              name: '未知营养原料',
              nutritionData: item().nutritionFood.nutritionData,
              mappings: [],
            },
          }),
        ],
      }),
    );
    targetProvider.getTargets.mockResolvedValue(compliantTargets());
    prisma.designRecipe.update.mockResolvedValue(draft());

    await expect(
      service.publishDraft(
        'design-1',
        { name: '未映射原料测试食谱' },
        adminAccess,
      ),
    ).rejects.toThrow(
      new BadRequestException(
        '营养原料 未知营养原料 未映射采购原料，无法发布正式食谱',
      ),
    );
    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  describe('revertDraftToLatestOfficial', () => {
    beforeEach(() => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          createdBy: 'staff-1',
        }),
      );
    });

    it('resets an active series stage draft back to the latest published design snapshot', async () => {
      const changedDraft = draft({
        id: 'revision-draft',
        createdBy: 'staff-1',
        revisionBaseRecipeId: 'recipe-business-id',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        reviewStatus: 'REQUIRED',
        reviewNote: 'needs review',
        items: [item({ id: 'changed-item', weightG: 999 })],
      });
      const baselineItem = item({
        id: 'baseline-item',
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'nutrition-food-1',
        weightG: 80,
        includeInAssessment: true,
        ratioPercent: 80,
        preparationMethod: '熟制',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        sortOrder: 0,
      });
      const baseline = draft({
        id: 'published-design',
        name: '正式成犬鸡肉配方',
        status: 'PUBLISHED',
        fediafDogScenario: 'ADULT_MER_110',
        nutritionStandard: 'FEDIAF_2025',
        targetHealthTags: ['joint'],
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        notes: 'official note',
        totalWeightG: 80,
        energyDensityKcalPerKg: 1380,
        calculatedNutrition: { protein: 20 },
        complianceStatus: { calcium: 'OK' },
        assessmentSummary: { overallStatus: 'COMPLIANT' },
        missingDataReport: [{ nutrient: 'none' }],
        isCompliant: true,
        publishedRecipeId: 'recipe-business-id',
        publishedRecipeVersion: 2,
        publishedAt: new Date('2026-06-01T00:00:00.000Z'),
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [baselineItem],
      });
      const reverted = draft({
        id: 'revision-draft',
        name: baseline.name,
        items: [{ ...baselineItem, id: 'new-baseline-item' }],
      });
      const tx = {
        designRecipeItem: {
          deleteMany: jest.fn(),
        },
        designRecipe: {
          update: jest.fn().mockResolvedValue(reverted),
        },
      };

      prisma.designRecipe.findUnique.mockResolvedValueOnce(changedDraft);
      prisma.designRecipe.findFirst.mockResolvedValueOnce(baseline);
      prisma.$transaction.mockImplementation(async (callback: any) =>
        callback(tx),
      );

      const result = await service.revertDraftToLatestOfficial(
        'revision-draft',
        {
          userId: 'staff-1',
          role: 'STAFF',
        },
      );

      expect(result).toMatchObject({
        id: 'revision-draft',
        items: [expect.objectContaining({ weightG: 80 })],
      });
      expect(prisma.designRecipe.findFirst).toHaveBeenCalledWith({
        where: {
          id: { not: 'revision-draft' },
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          OR: [
            { status: 'PUBLISHED' },
            { publishedRecipeId: { not: null } },
            { publishedAt: { not: null } },
          ],
        },
        include: expect.any(Object),
        orderBy: [
          { publishedRecipeVersion: { sort: 'desc', nulls: 'last' } },
          { updatedAt: 'desc' },
        ],
      });
      expect(tx.designRecipeItem.deleteMany).toHaveBeenCalledWith({
        where: { designRecipeId: 'revision-draft' },
      });
      expect(tx.designRecipe.update).toHaveBeenCalledWith({
        where: { id: 'revision-draft' },
        data: expect.objectContaining({
          contentRevision: { increment: 1 },
          status: 'DRAFT',
          name: baseline.name,
          fediafDogScenario: baseline.fediafDogScenario,
          nutritionStandard: baseline.nutritionStandard,
          targetHealthTags: baseline.targetHealthTags,
          applicableLifeStages: baseline.applicableLifeStages,
          notes: baseline.notes,
          totalWeightG: baseline.totalWeightG,
          energyDensityKcalPerKg: baseline.energyDensityKcalPerKg,
          calculatedNutrition: baseline.calculatedNutrition,
          complianceStatus: baseline.complianceStatus,
          assessmentSummary: baseline.assessmentSummary,
          missingDataReport: baseline.missingDataReport,
          isCompliant: true,
          reviewStatus: 'NONE',
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
          publishedAt: null,
          publishedRecipeId: null,
          publishedRecipeVersion: null,
          revisionOfDesignRecipeId: baseline.id,
          revisionBaseRecipeId: baseline.publishedRecipeId,
          items: {
            create: [
              {
                ingredientId: 'ingredient-1',
                nutritionFoodId: 'nutrition-food-1',
                weightG: 80,
                includeInAssessment: true,
                ratioPercent: 80,
                preparationMethod: '熟制',
                nutrientTargetKey: null,
                nutrientTargetValue: null,
                sortOrder: 0,
              },
            ],
          },
        }),
        include: expect.any(Object),
      });

      // A later assessment must CAS on the revision committed with the
      // replacement, so an assessment started before the revert cannot write.
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'revision-draft',
          contentRevision: 1,
          createdBy: 'staff-1',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          items: [],
        }),
      );
      targetProvider.getTargets.mockResolvedValue(compliantTargets());
      await service.assessDraft('revision-draft', 'staff-1');
      expect(prisma.designRecipe.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'revision-draft', contentRevision: 1 },
        }),
      );
    });

    it('allows an internal user to revert a series draft created by another internal user', async () => {
      const changedDraft = draft({
        id: 'shared-revision-draft',
        createdBy: 'admin-1',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [item({ id: 'changed-item', weightG: 999 })],
      });
      const baseline = draft({
        id: 'published-design',
        name: '内部共享正式配方',
        status: 'PUBLISHED',
        publishedRecipeId: 'recipe-business-id',
        publishedRecipeVersion: 3,
        publishedAt: new Date('2026-06-01T00:00:00.000Z'),
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [],
      });
      prisma.recipeSeries.findUnique.mockResolvedValueOnce(
        seriesRecord({
          id: 'series-1',
          createdBy: 'admin-1',
        }),
      );
      prisma.designRecipe.findUnique.mockResolvedValueOnce(changedDraft);
      prisma.designRecipe.findFirst.mockResolvedValueOnce(baseline);
      prisma.designRecipe.update.mockResolvedValueOnce(
        draft({
          id: 'shared-revision-draft',
          name: baseline.name,
          items: [],
        }),
      );

      await expect(
        service.revertDraftToLatestOfficial('shared-revision-draft', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).resolves.toEqual(
        expect.objectContaining({ id: 'shared-revision-draft' }),
      );

      expect(prisma.designRecipe.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'shared-revision-draft' },
          data: expect.objectContaining({ status: 'DRAFT' }),
        }),
      );
    });

    it('does not allow reverting a draft from an inaccessible series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValueOnce(
        seriesRecord({
          id: 'series-1',
          createdBy: 'customer-1',
        }),
      );
      prisma.designRecipe.findUnique.mockResolvedValueOnce(
        draft({
          id: 'foreign-series-draft',
          createdBy: 'staff-1',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        }),
      );

      await expect(
        service.revertDraftToLatestOfficial('foreign-series-draft', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).rejects.toThrow(
        new NotFoundException('Design recipe foreign-series-draft not found'),
      );
      expect(prisma.designRecipe.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a series stage draft without an official baseline', async () => {
      prisma.designRecipe.findUnique.mockResolvedValueOnce(
        draft({
          id: 'revision-draft',
          createdBy: 'staff-1',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        }),
      );
      prisma.designRecipe.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.revertDraftToLatestOfficial('revision-draft', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).rejects.toThrow(new BadRequestException('没有可撤回到的正式版本'));
    });

    it('rejects non-series drafts', async () => {
      prisma.designRecipe.findUnique.mockResolvedValueOnce(
        draft({
          id: 'standalone-draft',
          createdBy: 'staff-1',
          seriesId: null,
          seriesLifeStage: null,
        }),
      );

      await expect(
        service.revertDraftToLatestOfficial('standalone-draft', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).rejects.toThrow(
        new BadRequestException('只有系列生命阶段草稿可以撤回修改'),
      );
      expect(prisma.designRecipe.findFirst).not.toHaveBeenCalled();
    });

    it('rejects published draft snapshots', async () => {
      prisma.designRecipe.findUnique.mockResolvedValueOnce(
        draft({
          id: 'published-design',
          createdBy: 'staff-1',
          status: 'PUBLISHED',
          publishedRecipeId: 'recipe-business-id',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        }),
      );

      await expect(
        service.revertDraftToLatestOfficial('published-design', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).rejects.toThrow(new BadRequestException('正式版本无需撤回修改'));
      expect(prisma.designRecipe.findFirst).not.toHaveBeenCalled();
    });

    it('rejects archived editable drafts', async () => {
      prisma.designRecipe.findUnique.mockResolvedValueOnce(
        draft({
          id: 'archived-design',
          createdBy: 'staff-1',
          status: 'ARCHIVED',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        }),
      );

      await expect(
        service.revertDraftToLatestOfficial('archived-design', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).rejects.toThrow(new BadRequestException('归档草稿不能撤回修改'));
      expect(prisma.designRecipe.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('private recipe snapshots', () => {
    it('creates a private snapshot with a nutrition warning for usable non-compliant customer drafts', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'design-warning',
          name: 'Star 待优化鸡肉餐',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          isCompliant: false,
          totalWeightG: 100,
          energyDensityKcalPerKg: 1200,
          assessmentSummary: {
            overallStatus: 'NON_COMPLIANT',
            summary: {
              compliant: 8,
              deficient: 1,
              excess: 0,
              missingData: 0,
            },
          },
          missingDataReport: [],
          calculatedNutrition: { energyDensityKcalPerKg: 1200 },
          items: [item({ weightG: 100 })],
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-warning',
        recipeId: 'private-recipe-warning',
        version: 1,
        customerDogId: 'dog-1',
      });

      await expect(
        service.createPrivateRecipeSnapshot(
          'design-warning',
          { target: 'ORDER' } as any,
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).resolves.toEqual({
        recipeId: 'private-recipe-warning',
        dogId: 'dog-1',
        targetUrl:
          '/pages/recipe-order/index?recipeId=private-recipe-warning&dogId=dog-1',
        nutritionWarning: expect.objectContaining({
          hasWarning: true,
          overallStatus: 'NON_COMPLIANT',
          counts: expect.objectContaining({
            deficient: 1,
            excess: 0,
            missingData: 0,
          }),
        }),
      });

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'PRIVATE_CUSTOM',
            isCustomRecipe: true,
            customerOwnerId: 'customer-1',
            customerDogId: 'dog-1',
            sourceDesignRecipeId: 'design-warning',
          }),
        }),
      );
    });

    it('rejects private snapshot generation for non-ready customer drafts', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'design-1',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          isCompliant: true,
          totalWeightG: 0,
          energyDensityKcalPerKg: 1200,
          missingDataReport: [],
          items: [],
        }),
      );

      await expect(
        service.createPrivateRecipeSnapshot(
          'design-1',
          { target: 'ORDER' } as any,
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('creates a private custom recipe snapshot for ready customer drafts', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'design-1',
          name: 'Star 的鲜食食谱 06/13',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          isCompliant: true,
          totalWeightG: 100,
          energyDensityKcalPerKg: 1200,
          missingDataReport: [],
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          calculatedNutrition: { energyDensityKcalPerKg: 1200 },
          series: { id: 'series-1', name: 'Star 控重鸡肉餐' },
          items: [item({ weightG: 100 })],
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-1',
        recipeId: 'private-recipe-1',
        version: 1,
        customerDogId: 'dog-1',
      });

      await expect(
        service.createPrivateRecipeSnapshot(
          'design-1',
          { target: 'DIY' } as any,
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).resolves.toEqual({
        recipeId: 'private-recipe-1',
        dogId: 'dog-1',
        targetUrl:
          '/pages/recipe-diy/index?recipeId=private-recipe-1&dogId=dog-1',
      });

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Star 控重鸡肉餐',
            status: 'PRIVATE_CUSTOM',
            designSource: 'Setar',
            isCustomRecipe: true,
            customerOwnerId: 'customer-1',
            customerDogId: 'dog-1',
            sourceDesignRecipeId: 'design-1',
          }),
        }),
      );
    });

    it('derives private snapshot ratios from current weights, not the stale draft total', async () => {
      // 2026-10-28 事故回归：草稿总重停在 500g（上次评估值），
      // 两条食材实际合计只有 300g。配比必须按 300g 归一，
      // 否则车间会按 100/500=20% 少投料。
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'design-stale-total',
          name: 'Star 过期总重食谱',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          isCompliant: true,
          totalWeightG: 500,
          energyDensityKcalPerKg: 1200,
          missingDataReport: [],
          calculatedNutrition: { energyDensityKcalPerKg: 1200 },
          items: [
            item({
              id: 'item-chicken',
              ingredientId: 'ingredient-chicken',
              nutritionFoodId: 'food-chicken',
              weightG: 100,
              ingredient: { id: 'ingredient-chicken', type: 'FOOD' },
            }),
            item({
              id: 'item-rice',
              ingredientId: 'ingredient-rice',
              nutritionFoodId: 'food-rice',
              weightG: 200,
              ingredient: { id: 'ingredient-rice', type: 'FOOD' },
            }),
          ],
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-stale',
        recipeId: 'private-recipe-stale',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-stale-total',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      const createdItems = prisma.recipe.create.mock.calls.at(-1)?.[0]?.data
        ?.items?.create as Array<{
        ingredientId: string;
        ratioPercent: number | null;
      }>;
      const byIngredient = new Map(
        createdItems.map((entry) => [entry.ingredientId, entry.ratioPercent]),
      );

      expect(byIngredient.get('ingredient-chicken')).toBeCloseTo(33.33, 2);
      expect(byIngredient.get('ingredient-rice')).toBeCloseTo(66.67, 2);
      expect(
        (byIngredient.get('ingredient-chicken') ?? 0) +
          (byIngredient.get('ingredient-rice') ?? 0),
      ).toBeCloseTo(100, 1);
    });

    /** 2026-11-29：设计思路必须随草稿一起进私密食谱，否则交付页看不到 */
    const DESIGN_RATIONALE =
      '档案里记录豆豆体重偏高，所以配方以低脂为主。';

    function readyPrivateDraft(overrides: Record<string, unknown> = {}) {
      return draft({
        id: 'design-rationale',
        name: '豆豆的低脂鸡肉餐',
        createdBy: 'customer-1',
        customerDogId: 'dog-1',
        isCompliant: true,
        totalWeightG: 100,
        energyDensityKcalPerKg: 1200,
        missingDataReport: [],
        calculatedNutrition: { energyDensityKcalPerKg: 1200 },
        items: [item({ weightG: 100 })],
        ...overrides,
      });
    }

    it('★ 设计思路随私密食谱入仓：新建时写进 recipe.create', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        readyPrivateDraft({
          designRationale: DESIGN_RATIONALE,
          series: {
            id: 'series-order',
            name: '豆豆的低脂鸡肉餐',
            designMode: 'ORDER',
          },
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-rationale',
        recipeId: 'private-recipe-rationale',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            designRationale: DESIGN_RATIONALE,
          }),
        }),
      );
    });

    it('★ 设计思路随私密食谱入仓：更新已有私密食谱时也覆盖', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        readyPrivateDraft({
          designRationale: DESIGN_RATIONALE,
          series: {
            id: 'series-order',
            name: '豆豆的低脂鸡肉餐',
            designMode: 'ORDER',
          },
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue({
        id: 'private-row-existing',
        recipeId: 'private-recipe-existing',
        version: 1,
      });
      prisma.recipe.update.mockResolvedValue({
        id: 'private-row-existing',
        recipeId: 'private-recipe-existing',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            designRationale: DESIGN_RATIONALE,
          }),
        }),
      );
    });

    it('草稿没有设计思路时写 null（不是 undefined，读端不用再判一次）', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(readyPrivateDraft());
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-empty',
        recipeId: 'private-recipe-empty',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ designRationale: null }),
        }),
      );
    });

    it('产品线草稿即使残留设计思路也不复制进私密食谱', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        readyPrivateDraft({
          designRationale: DESIGN_RATIONALE,
          series: {
            id: 'series-catalog',
            name: '豆豆的低脂鸡肉餐',
            designMode: 'CATALOG',
          },
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-catalog-rationale',
        recipeId: 'private-recipe-catalog-rationale',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ designRationale: null }),
        }),
      );
    });

    it('★ 订单设计的卖点不随私密食谱入仓', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        readyPrivateDraft({
          sellingPoint: '鲜肉低敏',
          series: {
            id: 'series-order',
            name: '豆豆的低脂鸡肉餐',
            designMode: 'ORDER',
          },
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-order',
        recipeId: 'private-recipe-order',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sellingPoint: null }),
        }),
      );
    });

    it('★ 产品线设计的卖点仍随私密食谱入仓', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        readyPrivateDraft({
          sellingPoint: '鲜肉低敏',
          series: {
            id: 'series-catalog',
            name: '豆豆的低脂鸡肉餐',
            designMode: 'CATALOG',
          },
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue(null);
      prisma.recipe.create.mockResolvedValue({
        id: 'private-row-catalog',
        recipeId: 'private-recipe-catalog',
        version: 1,
        customerDogId: 'dog-1',
      });

      await service.createPrivateRecipeSnapshot(
        'design-rationale',
        { target: 'ORDER' } as any,
        { userId: 'customer-1', role: 'CUSTOMER' },
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sellingPoint: '鲜肉低敏' }),
        }),
      );
    });
  });

  describe('recipe designer series workbench', () => {
    function uniqueNameVersionCollision() {
      return new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`name`,`version`)',
        {
          code: 'P2002',
          clientVersion: 'test',
          meta: { target: ['name', 'version'] },
        },
      );
    }

    function transactionConflict() {
      return new Prisma.PrismaClientKnownRequestError(
        'Transaction failed due to a write conflict or deadlock',
        {
          code: 'P2034',
          clientVersion: 'test',
        },
      );
    }

    it('W2：没有设计历史的客户不能再新建系列（设计器已不再对所有用户开放）', async () => {
      prisma.recipeSeries.count.mockResolvedValue(0);

      await expect(
        service.createSeries(
          { name: '新食谱', dogId: 'dog-1' } as any,
          {
            userId: 'user-new',
            customerId: 'customer-new',
            role: 'CUSTOMER',
          } as any,
        ),
      ).rejects.toThrow(/不再对所有用户开放|定制/);

      // 不能留下半成品：系列与草稿都不该被创建
      expect(prisma.recipeSeries.create).not.toHaveBeenCalled();
      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('W2：已有设计历史的老客户仍然可以继续新建', async () => {
      prisma.recipeSeries.count.mockResolvedValue(3);
      prisma.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        ownerId: 'customer-1',
        name: 'Star',
        breedId: 'breed-1',
        birthday: new Date('2021-06-01T00:00:00.000Z'),
        lifeStageOverride: 'NONE',
        activityLevel: 'LOW',
      });
      prisma.dogBreed.findUnique.mockResolvedValue({
        adultAgeMonths: 12,
        seniorAgeYears: 7,
      });
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({ id: 'series-old', customerDogId: 'dog-1' }),
      );
      prisma.designRecipe.create.mockResolvedValue(
        draft({ id: 'design-old', seriesId: 'series-old' }),
      );

      await service.createSeries(
        { name: '老客户的新食谱', dogId: 'dog-1' } as any,
        {
          userId: 'user-old',
          customerId: 'customer-1',
          role: 'CUSTOMER',
        } as any,
      );

      expect(prisma.recipeSeries.create).toHaveBeenCalled();
    });

    it('未付款定制单的狗不能新建设计系列（2026-10-19）', async () => {
      prisma.recipeSeries.count.mockResolvedValue(3);
      prisma.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        ownerId: 'customer-1',
        name: 'Star',
        breedId: 'breed-1',
        birthday: new Date('2021-06-01T00:00:00.000Z'),
        lifeStageOverride: 'NONE',
        activityLevel: 'LOW',
      });
      prisma.customRecipeOrder.findFirst.mockResolvedValue({
        orderId: 'CR202610190001',
      });

      await expect(
        service.createSeries(
          { name: '未付款单先别设计', dogId: 'dog-1' } as any,
          {
            userId: 'user-old',
            customerId: 'customer-1',
            role: 'CUSTOMER',
          } as any,
        ),
      ).rejects.toThrow(/还未付款/);

      expect(prisma.recipeSeries.create).not.toHaveBeenCalled();
    });

    it('requires ordinary customers to create recipe series for their own dog', async () => {
      prisma.dog.findFirst.mockResolvedValue(null);
      // W2：先过"有设计历史"那一关，才能测到后面的狗狗归属校验
      prisma.recipeSeries.count.mockResolvedValue(1);

      await expect(
        service.createSeries(
          { name: 'Star 的鲜食食谱', dogId: 'dog-other' } as any,
          {
            userId: 'user-1',
            customerId: 'customer-1',
            role: 'CUSTOMER',
          } as any,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.dog.findFirst).toHaveBeenCalledWith({
        where: { id: 'dog-other', ownerId: 'customer-1' },
        select: {
          id: true,
          ownerId: true,
          name: true,
          breedId: true,
          birthday: true,
          lifeStageOverride: true,
          activityLevel: true,
          sizeClassOverride: true,
        },
      });
      expect(prisma.dogBreed.findUnique).not.toHaveBeenCalled();
      expect(prisma.recipeSeries.create).not.toHaveBeenCalled();
    });

    it('creates ordinary customer series with inferred dog scenario and dog context', async () => {
      prisma.dog.findFirst.mockResolvedValue({
        id: 'dog-1',
        ownerId: 'customer-1',
        name: 'Star',
        breedId: 'breed-1',
        birthday: new Date('2021-06-01T00:00:00.000Z'),
        lifeStageOverride: 'NONE',
        activityLevel: 'LOW',
      });
      prisma.dogBreed.findUnique.mockResolvedValue({
        adultAgeMonths: 12,
        seniorAgeYears: 7,
      });
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({ id: 'series-dog', customerDogId: 'dog-1' }),
      );
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'design-dog',
          seriesId: 'series-dog',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          customerDogId: 'dog-1',
          series: { id: 'series-dog', name: 'Star 的鲜食食谱' },
        }),
      );

      // W2：只有已有设计历史的老客户才能继续新建
      prisma.recipeSeries.count.mockResolvedValue(1);

      await service.createSeries(
        { name: 'Star 的鲜食食谱', dogId: 'dog-1' } as any,
        { userId: 'user-1', customerId: 'customer-1', role: 'CUSTOMER' } as any,
      );

      expect(prisma.dogBreed.findUnique).toHaveBeenCalledWith({
        where: { id: 'breed-1' },
        select: {
          adultAgeMonths: true,
          seniorAgeYears: true,
          sizeCategory: true,
        },
      });
      expect(prisma.recipeSeries.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: 'Star 的鲜食食谱',
          createdBy: 'user-1',
          customerDogId: 'dog-1',
        }),
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            fediafDogScenario: 'ADULT_MER_95',
            seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
            customerDogId: 'dog-1',
          }),
        }),
      );
    });

    it('returns compact dog-first cards for ordinary customer listSeries', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-1',
          name: 'Star 控重鸡肉餐',
          customerDogId: 'dog-1',
          designs: [
            draft({
              id: 'design-1',
              seriesId: 'series-1',
              seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              fediafDogScenario: 'ADULT_MER_95',
              customerDogId: 'dog-1',
              isCompliant: true,
              totalWeightG: 100,
              energyDensityKcalPerKg: 1200,
              missingDataReport: [],
              items: [item()],
            }),
          ],
          recipes: [],
        }),
      ]);
      prisma.dog.findMany.mockResolvedValue([{ id: 'dog-1', name: 'Star' }]);

      await expect(
        service.listSeries({ userId: 'customer-1', role: 'CUSTOMER' }),
      ).resolves.toEqual([
        expect.objectContaining({
          id: 'series-1',
          name: 'Star 控重鸡肉餐',
          customerDogId: 'dog-1',
          customerDogName: 'Star',
          scenario: 'ADULT_MER_95',
          scenarioLabel: '低能量需求成年犬（95ME）',
          primaryDraftId: 'design-1',
          customerStatus: 'READY',
          actionAvailability: expect.objectContaining({
            canContinueEditing: true,
            // W3：这条系列是客户自己建的 → 只能出 DIY 单，不能买成品
            canOrder: false,
            canGenerateDiy: true,
          }),
        }),
      ]);
      expect(prisma.dog.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['dog-1'] }, ownerId: 'customer-1' },
        select: { id: true, name: true },
      });
    });

    it('客户自助食谱不能买成品，但员工代做的定制食谱可以', async () => {
      const buildCard = (createdBy: string) => ({
        id: 'series-1',
        name: 'Star 控重鸡肉餐',
        customerDogId: 'dog-1',
        createdBy,
        designs: [
          draft({
            id: 'design-1',
            seriesId: 'series-1',
            seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
            fediafDogScenario: 'ADULT_MER_95',
            customerDogId: 'dog-1',
            isCompliant: true,
            totalWeightG: 100,
            energyDensityKcalPerKg: 1200,
            missingDataReport: [],
            items: [item()],
          }),
        ],
        recipes: [],
      });

      // 客户自己建的系列 → 不能买成品
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord(buildCard('customer-1')),
      ]);
      prisma.dog.findMany.mockResolvedValue([{ id: 'dog-1', name: 'Star' }]);
      const selfDesigned: any = await service.listSeries({
        userId: 'customer-1',
        role: 'CUSTOMER',
      });
      expect(selfDesigned[0].actionAvailability.canOrder).toBe(false);
      expect(selfDesigned[0].actionAvailability.canGenerateDiy).toBe(true);

      // 员工替这位客户做的系列 → 两个都能用
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord(buildCard('staff-1')),
      ]);
      const staffMade: any = await service.listSeries({
        userId: 'customer-1',
        role: 'CUSTOMER',
      });
      expect(staffMade[0].actionAvailability.canOrder).toBe(true);
      expect(staffMade[0].actionAvailability.canGenerateDiy).toBe(true);
    });

    it('lists only active customer-owned series for customer users', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-customer', createdBy: 'customer-1' }),
      ]);

      await expect(
        service.listSeries({ userId: 'customer-1', role: 'CUSTOMER' }),
      ).resolves.toEqual([
        expect.objectContaining({
          id: 'series-customer',
          name: '成犬鸡肉配方',
        }),
      ]);

      expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            createdBy: 'customer-1',
            AND: [{ designMode: 'CATALOG' }],
          },
        }),
      );
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('lists series created by internal users for staff users', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-staff', createdBy: 'staff-1' }),
      ]);

      await service.listSeries({ userId: 'staff-1', role: 'STAFF' });

      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { role: { in: ['STAFF', 'ADMIN'] } },
        select: { id: true },
      });
      expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            createdBy: {
              in: [
                'staff-1',
                'staff-2',
                'admin-1',
                'recipe-designer-backfill',
                'recipe-series-backfill',
              ],
            },
            AND: [{ designMode: 'CATALOG' }],
          },
        }),
      );
    });

    it('pushes hasReleaseDraft down to where/count and drops stale markers', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-draft',
          createdBy: 'staff-1',
          name: '旧名',
          releaseDraft: { name: '新名', touched: ['name'] },
          releaseDraftUpdatedAt: new Date('2026-11-08T03:52:00.000Z'),
        }),
        seriesRecord({
          id: 'series-stale',
          createdBy: 'staff-1',
          name: '同名',
          releaseDraft: { name: '同名', touched: ['name'] },
          releaseDraftUpdatedAt: new Date('2026-11-08T03:52:00.000Z'),
        }),
      ]);
      prisma.recipeSeries.count.mockResolvedValue(2);

      const result: any = await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { hasReleaseDraft: true, sortBy: 'UPDATED_DESC', page: 1, pageSize: 20 },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      // 下推到 SQL：不是前端只过滤当前页
      expect(query.where.releaseDraftUpdatedAt).toEqual({ not: null });
      expect(prisma.recipeSeries.count).toHaveBeenCalledWith({
        where: query.where,
      });
      // 真草稿保留；和线上一样的 stale 标记被清掉
      expect(result.items.map((card: any) => card.id)).toEqual([
        'series-draft',
      ]);
      expect(prisma.recipeSeries.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          // 条件清理：时间戳变了（别人刚写了新草稿）就不清
          where: {
            id: 'series-stale',
            releaseDraftUpdatedAt: new Date('2026-11-08T03:52:00.000Z'),
          },
          data: expect.objectContaining({ releaseDraftUpdatedAt: null }),
        }),
      );
    });

    it('applies case-insensitive name search to the series workbench query', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-search', createdBy: 'staff-1' }),
      ]);

      await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { search: '  鸡肉 ' },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      expect(query.where.OR).toEqual(
        expect.arrayContaining([
          { name: { contains: '鸡肉', mode: 'insensitive' } },
        ]),
      );
    });

    it('matches series by ingredient names used in drafts and published recipes', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-search', createdBy: 'staff-1' }),
      ]);

      await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { search: '三文鱼' },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      const orClauses = query.where.OR as Array<Record<string, unknown>>;
      expect(orClauses.some((clause) => 'designs' in clause)).toBe(true);
      expect(orClauses.some((clause) => 'recipes' in clause)).toBe(true);

      const ingredientMatcher = {
        some: {
          OR: [
            {
              ingredient: { name: { contains: '三文鱼', mode: 'insensitive' } },
            },
            {
              nutritionFood: {
                name: { contains: '三文鱼', mode: 'insensitive' },
              },
            },
          ],
        },
      };
      const recipeClause = orClauses.find((clause) => 'recipes' in clause);
      expect(recipeClause).toEqual(
        expect.objectContaining({
          recipes: { some: { items: ingredientMatcher } },
        }),
      );
      const designClause = orClauses.find((clause) => 'designs' in clause);
      expect(designClause).toEqual(
        expect.objectContaining({
          designs: { some: { items: ingredientMatcher } },
        }),
      );
    });

    it('matches series by reference or customer dog name', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-search', createdBy: 'staff-1' }),
      ]);
      prisma.dog.findMany.mockResolvedValue([{ id: 'dog-9', name: '旺财' }]);

      await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { search: '旺财' },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      expect(query.where.OR).toEqual(
        expect.arrayContaining([
          { referenceDogId: { in: ['dog-9'] } },
          { customerDogId: { in: ['dog-9'] } },
          { designs: { some: { customerDogId: { in: ['dog-9'] } } } },
          { recipes: { some: { customerDogId: { in: ['dog-9'] } } } },
          {
            recipes: {
              some: { referenceDogId: { in: ['dog-9'] } },
            },
          },
          {
            recipes: {
              some: { customOrder: { dogId: { in: ['dog-9'] } } },
            },
          },
        ]),
      );
      expect(prisma.dog.findMany).toHaveBeenCalledWith({
        where: { name: { contains: '旺财', mode: 'insensitive' } },
        select: { id: true },
      });
    });

    it('matches series via order item and DIY history of a dog', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-search', createdBy: 'staff-1' }),
      ]);
      prisma.dog.findMany.mockResolvedValue([{ id: 'dog-9', name: '旺财' }]);
      prisma.orderItem.findMany.mockResolvedValue([
        { recipeSnapshot: { id: 'recipe-abc' } },
      ]);
      prisma.dIYSheet.findMany.mockResolvedValue([{ recipeId: 'recipe-def' }]);

      await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { search: '旺财' },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      expect(query.where.OR).toEqual(
        expect.arrayContaining([
          {
            recipes: {
              some: { recipeId: { in: ['recipe-abc', 'recipe-def'] } },
            },
          },
        ]),
      );
      expect(prisma.orderItem.findMany).toHaveBeenCalledWith({
        where: { dogId: { in: ['dog-9'] } },
        select: { recipeSnapshot: true },
      });
      expect(prisma.dIYSheet.findMany).toHaveBeenCalledWith({
        where: { dogId: { in: ['dog-9'] } },
        select: { recipeId: true },
      });
    });

    it('includes the reference dog name on internal workbench cards', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-dog',
          createdBy: 'staff-1',
          referenceDogId: 'dog-9',
        }),
      ]);
      prisma.dog.findMany.mockResolvedValue([{ id: 'dog-9', name: '旺财' }]);

      const cards = await service.listSeries({
        userId: 'staff-1',
        role: 'STAFF',
      });

      expect(cards[0]).toEqual(
        expect.objectContaining({
          referenceDogId: 'dog-9',
          referenceDogName: '旺财',
          referenceDogNames: ['旺财'],
        }),
      );
    });

    it('lists current and historical reference dogs from published recipes on workbench cards', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-dog-history',
          createdBy: 'staff-1',
          referenceDogId: 'dog-9',
          recipes: [
            {
              recipeId: 'recipe-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              referenceDogId: 'dog-8',
              updatedAt: new Date('2026-06-01T08:00:00.000Z'),
            },
          ],
        }),
      ]);
      prisma.dog.findMany.mockResolvedValue([
        { id: 'dog-9', name: '旺财' },
        { id: 'dog-8', name: '小白' },
      ]);

      const cards = await service.listSeries({
        userId: 'staff-1',
        role: 'STAFF',
      });

      expect(cards[0]).toEqual(
        expect.objectContaining({
          referenceDogName: '旺财',
          referenceDogNames: ['旺财', '小白'],
        }),
      );
    });

    it('omits the name filter when search is empty', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-no-search', createdBy: 'staff-1' }),
      ]);

      await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { search: '   ' },
      );

      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      expect(query.where).not.toHaveProperty('name');
      expect(query.where).not.toHaveProperty('OR');
    });

    it('lists order-bound series separately with order metadata', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-order',
          designMode: 'ORDER',
          orderId: 'order-uuid-1',
          orderQuantity: 2,
          createdBy: 'staff-1',
        }),
        seriesRecord({
          id: 'series-catalog',
          designMode: 'CATALOG',
          createdBy: 'staff-1',
        }),
      ]);
      prisma.customRecipeOrder.findMany.mockResolvedValue([
        {
          id: 'order-uuid-1',
          orderId: 'CR202610211480',
          status: 'DELIVERED',
          recipeQuantity: 2,
          dog: { name: 'Foxy' },
        },
      ]);

      const cards = await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { designMode: 'ORDER' },
      );

      expect(cards).toHaveLength(1);
      expect(cards[0]).toEqual(
        expect.objectContaining({
          id: 'series-order',
          designMode: 'ORDER',
          orderNo: 'CR202610211480',
          orderStatus: 'DELIVERED',
          orderQuantity: 2,
          orderDogName: 'Foxy',
        }),
      );
    });

    it('uses compact recipe fields for the series workbench list', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-staff',
          recipes: [
            {
              recipeId: 'recipe-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              updatedAt: new Date('2026-06-01T08:00:00.000Z'),
            },
          ],
        }),
      ]);

      await service.listSeries({ userId: 'staff-1', role: 'STAFF' });

      expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            recipes: {
              select: {
                id: true,
                recipeId: true,
                version: true,
                seriesLifeStage: true,
                status: true,
                referenceDogId: true,
                createdAt: true,
                updatedAt: true,
              },
              orderBy: { updatedAt: 'desc' },
            },
          }),
        }),
      );
      const query = prisma.recipeSeries.findMany.mock.calls[0][0];
      expect(query.include.recipes).not.toHaveProperty('include');
      expect(query.include.recipes.select).not.toHaveProperty(
        'nutritionDetailedData',
      );
      expect(query.include.recipes.select).not.toHaveProperty('detailImages');
      expect(query.include.recipes.select).not.toHaveProperty('items');
    });

    it('paginates the series workbench query without loading full item details', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({ id: 'series-page-1' }),
        seriesRecord({ id: 'series-page-2' }),
      ]);
      // 总数 5：第 2 页（每页 2）之后还有第 3 页
      prisma.recipeSeries.count.mockResolvedValue(5);

      await expect(
        service.listSeries(
          { userId: 'staff-1', role: 'STAFF' },
          { page: 2, pageSize: 2, sortBy: 'UPDATED_DESC' },
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          page: 2,
          pageSize: 2,
          hasMore: true,
          total: 5,
          items: expect.any(Array),
        }),
      );

      expect(prisma.recipeSeries.count).toHaveBeenCalled();
      expect(prisma.recipeSeries.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2,
          take: 2,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          include: expect.objectContaining({
            designs: expect.objectContaining({
              // 列表页只需要 item 标量字段（修订对比用），不加载食材/营养档案嵌套，避免拖慢
              select: expect.objectContaining({
                _count: { select: { items: true } },
                seriesId: true,
                seriesLifeStage: true,
                targetHealthTags: true,
                applicableLifeStages: true,
                items: expect.objectContaining({
                  select: expect.objectContaining({
                    ingredientId: true,
                    nutritionFoodId: true,
                    weightG: true,
                    supplementTargets: true,
                    sortOrder: true,
                  }),
                }),
              }),
            }),
          }),
        }),
      );
    });

    it('returns one series card with five stage statuses', async () => {
      const puppyItem = item({ id: 'puppy-item' });
      const latePuppyItem = item({ id: 'late-puppy-item' });
      const seniorItem = item({ id: 'senior-item' });
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '牛肉南瓜鲜食',
          status: 'ACTIVE',
          businessStatus: 'DRAFT',
          deletedAt: null,
          updatedAt: new Date('2026-05-31T14:32:00.000Z'),
          designs: [
            draft({
              id: 'early-puppy-design',
              seriesId: 'series-1',
              seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
              status: 'DRAFT',
              reviewStatus: 'REQUIRED',
              updatedAt: new Date('2026-05-31T12:00:00.000Z'),
              items: [puppyItem],
            }),
            draft({
              id: 'late-puppy-design',
              seriesId: 'series-1',
              seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
              status: 'NEEDS_REVIEW',
              updatedAt: new Date('2026-05-31T12:30:00.000Z'),
              items: [latePuppyItem],
            }),
            draft({
              id: 'adult-design',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLISHED',
              publishedRecipeId: 'adult-recipe-id',
              updatedAt: new Date('2026-05-31T14:32:00.000Z'),
            }),
            draft({
              id: 'senior-design',
              seriesId: 'series-1',
              seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              status: 'DRAFT',
              updatedAt: new Date('2026-05-31T13:08:00.000Z'),
              items: [seniorItem],
            }),
          ],
          recipes: [
            {
              recipeId: 'adult-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              version: 1,
              updatedAt: new Date('2026-05-31T14:40:00.000Z'),
            },
          ],
        },
      ]);

      const cards = await service.listSeries('staff-1');

      expect(cards).toEqual([
        expect.objectContaining({
          id: 'series-1',
          name: '牛肉南瓜鲜食',
          businessStatus: 'DRAFT',
          businessStatusLabel: '草稿',
          publishedStageCount: 1,
          stages: [
            expect.objectContaining({
              lifeStage: 'PUPPY_UNDER_14_WEEKS',
              status: 'MODIFIED',
              recipeStatusCategory: 'DRAFT',
            }),
            expect.objectContaining({
              lifeStage: 'PUPPY_14_WEEKS_PLUS',
              status: 'MODIFIED',
              recipeStatusCategory: 'DRAFT',
            }),
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLISHED',
              recipeStatusCategory: 'PUBLIC',
            }),
            expect.objectContaining({
              lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              status: 'MODIFIED',
              recipeStatusCategory: 'DRAFT',
            }),
            expect.objectContaining({
              lifeStage: 'REPRODUCTION',
              status: 'NOT_DESIGNED',
              recipeStatusCategory: 'NOT_DESIGNED',
            }),
          ],
        }),
      ]);
    });

    it('returns NOT_DESIGNED for an empty default design draft', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-empty',
          name: '空草稿鲜食',
          businessStatus: 'DRAFT',
          designs: [
            draft({
              id: 'empty-design',
              seriesId: 'series-empty',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [],
            }),
          ],
          recipes: [],
        }),
      ]);

      const cards = await service.listSeries({
        userId: 'staff-1',
        role: 'STAFF',
      });

      expect(cards[0]).toEqual(
        expect.objectContaining({
          businessStatus: 'DRAFT',
          businessStatusLabel: '草稿',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'NOT_DESIGNED',
              recipeStatusCategory: 'NOT_DESIGNED',
            }),
          ]),
        }),
      );
    });

    it('returns MODIFIED for a draft design with ingredients and no backend recipe draft', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-modified',
          name: '已编辑鲜食',
          businessStatus: 'DRAFT',
          designs: [
            draft({
              id: 'modified-design',
              seriesId: 'series-modified',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [item({ id: 'modified-item' })],
            }),
          ],
          recipes: [],
        }),
      ]);

      const cards = await service.listSeries({
        userId: 'staff-1',
        role: 'STAFF',
      });

      expect(cards[0].stages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            status: 'MODIFIED',
            recipeStatusCategory: 'DRAFT',
          }),
        ]),
      );
    });

    it('returns SUBMITTED for a stage with a backend recipe draft version', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        seriesRecord({
          id: 'series-submitted',
          name: '已提交鲜食',
          businessStatus: 'DRAFT',
          designs: [],
          recipes: [
            {
              recipeId: 'submitted-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'DRAFT',
              version: 2,
              updatedAt: new Date('2026-06-11T09:00:00.000Z'),
            },
          ],
        }),
      ]);

      const cards = await service.listSeries({
        userId: 'staff-1',
        role: 'STAFF',
      });

      expect(cards[0].stages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            status: 'SUBMITTED',
            recipeStatusCategory: 'DRAFT',
          }),
        ]),
      );
    });

    it('maps private custom recipe stages ahead of public and draft states', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '私密定制鲜食',
          status: 'ACTIVE',
          businessStatus: 'PRIVATE_CUSTOM',
          deletedAt: null,
          updatedAt: new Date('2026-06-11T08:00:00.000Z'),
          designs: [
            draft({
              id: 'adult-revision',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'COMPLIANT',
              revisionBaseRecipeId: 'private-recipe-id',
              updatedAt: new Date('2026-06-11T09:00:00.000Z'),
            }),
          ],
          recipes: [
            {
              recipeId: 'private-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PRIVATE_CUSTOM',
              version: 1,
              updatedAt: new Date('2026-06-11T08:30:00.000Z'),
            },
            {
              recipeId: 'private-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              version: 1,
              updatedAt: new Date('2026-06-11T08:00:00.000Z'),
            },
          ],
        },
      ]);

      const cards = await service.listSeries(
        { userId: 'staff-1', role: 'STAFF' },
        { status: 'PRIVATE_CUSTOM' },
      );

      expect(cards).toEqual([
        expect.objectContaining({
          id: 'series-1',
          businessStatus: 'PRIVATE_CUSTOM',
          businessStatusLabel: '私密定制',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PRIVATE_CUSTOM',
              recipeStatusCategory: 'PRIVATE_CUSTOM',
            }),
          ]),
        }),
      ]);
    });

    it('filters series cards by series business status', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-draft',
          name: '草稿鲜食',
          status: 'ACTIVE',
          businessStatus: 'DRAFT',
          deletedAt: null,
          updatedAt: new Date('2026-06-11T08:00:00.000Z'),
          designs: [
            draft({
              id: 'draft-design',
              seriesId: 'series-draft',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'DRAFT',
              items: [item({ id: 'draft-item' })],
            }),
          ],
          recipes: [],
        },
        {
          id: 'series-public',
          name: '公开鲜食',
          status: 'ACTIVE',
          businessStatus: 'PUBLIC',
          deletedAt: null,
          updatedAt: new Date('2026-06-11T08:00:00.000Z'),
          designs: [
            draft({
              id: 'public-series-draft-design',
              seriesId: 'series-public',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'DRAFT',
              items: [item({ id: 'public-series-draft-item' })],
            }),
          ],
          recipes: [],
        },
        {
          id: 'series-private',
          name: '私密鲜食',
          status: 'ACTIVE',
          businessStatus: 'PRIVATE_CUSTOM',
          deletedAt: null,
          updatedAt: new Date('2026-06-11T08:00:00.000Z'),
          designs: [],
          recipes: [
            {
              recipeId: 'private-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PRIVATE_CUSTOM',
              version: 1,
              updatedAt: new Date('2026-06-11T08:00:00.000Z'),
            },
          ],
        },
      ]);

      await expect(
        service.listSeries(
          { userId: 'staff-1', role: 'STAFF' },
          { status: 'PUBLIC' },
        ),
      ).resolves.toEqual([
        expect.objectContaining({
          id: 'series-public',
          businessStatus: 'PUBLIC',
          businessStatusLabel: '已发布',
        }),
      ]);
    });

    it('shows a stage as submitted when a public version also has a backend draft', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '牛肉南瓜鲜食',
          status: 'ACTIVE',
          businessStatus: 'PUBLIC',
          deletedAt: null,
          updatedAt: new Date('2026-05-31T14:32:00.000Z'),
          designs: [
            draft({
              id: 'adult-design',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLISHED',
              publishedRecipeId: 'adult-recipe-id',
              updatedAt: new Date('2026-05-31T14:32:00.000Z'),
            }),
          ],
          recipes: [
            {
              recipeId: 'adult-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              version: 1,
              updatedAt: new Date('2026-05-31T14:40:00.000Z'),
            },
            {
              recipeId: 'adult-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'DRAFT',
              version: 2,
              updatedAt: new Date('2026-05-31T15:00:00.000Z'),
            },
          ],
        },
      ]);

      const cards = await service.listSeries('staff-1');

      expect(cards[0]).toEqual(
        expect.objectContaining({
          publishedStageCount: 1,
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'SUBMITTED',
              recipeStatusCategory: 'DRAFT',
              recipeId: 'adult-recipe-id',
            }),
          ]),
        }),
      );
    });

    it('keeps an unchanged active revision stage published in the series list', async () => {
      const publishedItem = item({
        id: 'published-item',
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'food-1',
        weightG: 128,
        preparationMethod: 'STEAMED',
        sortOrder: 1,
      });
      const publishedDesign = draft({
        id: 'published-adult-design',
        name: '燕麦鳕鱼猪肉',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        status: 'PUBLISHED',
        publishedRecipeId: 'adult-recipe-id',
        publishedRecipeVersion: 1,
        publishedAt: new Date('2026-06-08T08:00:00.000Z'),
        items: [publishedItem],
      });
      const unchangedRevision = draft({
        id: 'adult-revision-design',
        name: '燕麦鳕鱼猪肉 修订',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        status: 'COMPLIANT',
        revisionOfDesignRecipeId: 'published-adult-design',
        revisionBaseRecipeId: 'adult-recipe-id',
        updatedAt: new Date('2026-06-09T04:00:00.000Z'),
        items: [
          item({
            id: 'revision-item',
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-1',
            weightG: 128,
            preparationMethod: 'STEAMED',
            sortOrder: 1,
          }),
        ],
      });
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          status: 'ACTIVE',
          deletedAt: null,
          updatedAt: new Date('2026-06-09T04:00:00.000Z'),
          designs: [unchangedRevision, publishedDesign],
          recipes: [
            {
              recipeId: 'adult-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              version: 1,
              updatedAt: new Date('2026-06-08T08:00:00.000Z'),
            },
          ],
        },
      ]);

      const cards = await service.listSeries('staff-1');

      expect(cards[0]).toEqual(
        expect.objectContaining({
          publishedStageCount: 1,
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              draftId: 'published-adult-design',
              status: 'PUBLISHED',
              recipeId: 'adult-recipe-id',
            }),
          ]),
        }),
      );
    });

    it('marks a published stage modified when its active revision changes publishable inputs', async () => {
      const publishedDesign = draft({
        id: 'published-adult-design',
        name: '燕麦鳕鱼猪肉',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        status: 'PUBLISHED',
        publishedRecipeId: 'adult-recipe-id',
        publishedRecipeVersion: 1,
        publishedAt: new Date('2026-06-08T08:00:00.000Z'),
        items: [
          item({
            id: 'published-item',
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-1',
            weightG: 128,
            preparationMethod: 'STEAMED',
            sortOrder: 1,
          }),
        ],
      });
      const changedRevision = draft({
        id: 'adult-revision-design',
        name: '燕麦鳕鱼猪肉 修订',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        status: 'COMPLIANT',
        revisionOfDesignRecipeId: 'published-adult-design',
        revisionBaseRecipeId: 'adult-recipe-id',
        items: [
          item({
            id: 'revision-item',
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-1',
            weightG: 148,
            preparationMethod: 'STEAMED',
            sortOrder: 1,
          }),
        ],
      });
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          status: 'ACTIVE',
          deletedAt: null,
          updatedAt: new Date('2026-06-09T04:00:00.000Z'),
          designs: [changedRevision, publishedDesign],
          recipes: [
            {
              recipeId: 'adult-recipe-id',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'PUBLIC',
              version: 1,
              updatedAt: new Date('2026-06-08T08:00:00.000Z'),
            },
          ],
        },
      ]);

      const cards = await service.listSeries('staff-1');

      expect(cards[0]).toEqual(
        expect.objectContaining({
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              status: 'MODIFIED',
              recipeStatusCategory: 'DRAFT',
            }),
          ]),
        }),
      );
    });

    it('reuses an existing unpublished stage draft', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(
        draft({
          id: 'senior-design',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          status: 'DRAFT',
          publishedRecipeId: null,
          publishedAt: null,
          items: [item({ id: 'stage-item' })],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'ADULT_MER_95' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'senior-design',
          items: [expect.objectContaining({ id: 'stage-item' })],
        }),
      );

      expect(prisma.designRecipe.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          publishedRecipeId: null,
          publishedAt: null,
        }),
        include: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      });
      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('backfills a published recipe into an existing empty stage draft', async () => {
      const recipeItem = {
        id: 'recipe-item-1',
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'food-1',
        exampleWeight: 128,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        sortOrder: 2,
      };
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '燕麦鳕鱼猪肉',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(
        draft({
          id: 'empty-review-design',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'NEEDS_REVIEW',
          publishedRecipeId: null,
          publishedAt: null,
          items: [],
        }),
      );
      prisma.recipe.findFirst.mockResolvedValue({
        id: 'published-recipe-1',
        status: 'PUBLIC',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [recipeItem],
      });
      prisma.designRecipeItem.createMany.mockResolvedValue({ count: 1 });
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'empty-review-design',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'NEEDS_REVIEW',
          items: [
            item({
              id: 'recipe-item-1',
              ingredientId: 'ingredient-1',
              nutritionFoodId: 'food-1',
              weightG: 128,
              includeInAssessment: true,
              ratioPercent: 64,
              preparationMethod: 'STEAMED',
              sortOrder: 2,
            }),
          ],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'ADULT_MER_110' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'empty-review-design',
          items: [expect.objectContaining({ ingredientId: 'ingredient-1' })],
        }),
      );

      expect(prisma.recipe.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
        }),
        include: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      });
      expect(prisma.designRecipeItem.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            designRecipeId: 'empty-review-design',
            ingredientId: 'ingredient-1',
            nutritionFoodId: 'food-1',
            weightG: 128,
            includeInAssessment: true,
            ratioPercent: 64,
            preparationMethod: 'STEAMED',
            sortOrder: 2,
          }),
        ],
      });
      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('assigns the next design version when creating a new series stage draft', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
        designs: [],
      });
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 2 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'reproduction-design',
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
          seriesLifeStage: 'REPRODUCTION',
          fediafDogScenario: 'REPRODUCTION',
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'REPRODUCTION' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'reproduction-design',
          version: 3,
        }),
      );

      expect(prisma.designRecipe.aggregate).toHaveBeenCalledWith({
        where: { name: '牛肉南瓜鲜食' },
        _max: { version: true },
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
          seriesLifeStage: 'REPRODUCTION',
          applicableLifeStages: ['REPRODUCTION'],
        }),
        include: expect.any(Object),
      });
    });

    it('copies the published recipe items into the new stage draft when the stage has a published recipe but no draft', async () => {
      const recipeItem = {
        id: 'recipe-item-1',
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'food-1',
        exampleWeight: 128,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        nutrientTargetKey: 'calcium',
        nutrientTargetValue: 500,
        sortOrder: 2,
      };
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(null);
      prisma.recipe.findFirst.mockResolvedValue({
        id: 'published-recipe-1',
        status: 'PUBLIC',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        items: [recipeItem],
      });
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 2 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'adult-design',
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          fediafDogScenario: 'ADULT_MER_110',
          items: [
            item({
              id: 'recipe-item-1',
              ingredientId: 'ingredient-1',
              nutritionFoodId: 'food-1',
              weightG: 128,
              includeInAssessment: true,
              ratioPercent: 64,
              preparationMethod: 'STEAMED',
              nutrientTargetKey: 'calcium',
              nutrientTargetValue: 500,
              sortOrder: 2,
            }),
          ],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'ADULT_MER_110' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'adult-design',
          items: [expect.objectContaining({ ingredientId: 'ingredient-1' })],
        }),
      );

      expect(prisma.recipe.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
        }),
        include: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'DRAFT',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-1',
                nutritionFoodId: 'food-1',
                weightG: 128,
                includeInAssessment: true,
                ratioPercent: 64,
                preparationMethod: 'STEAMED',
                nutrientTargetKey: 'calcium',
                nutrientTargetValue: 500,
                sortOrder: 2,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('copies item structure from a same-series published stage template when requested', async () => {
      const sourceItem = item({
        id: 'source-item-1',
        ingredientId: 'ingredient-1',
        nutritionFoodId: 'food-1',
        weightG: 128,
        includeInAssessment: true,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        nutrientTargetKey: 'calcium',
        nutrientTargetValue: 500,
        sortOrder: 2,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(null);
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'published-adult-design',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLISHED',
          publishedRecipeId: 'adult-recipe-id',
          publishedAt: new Date('2026-05-31T10:00:00.000Z'),
          items: [sourceItem],
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 2 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'reproduction-design',
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
          seriesLifeStage: 'REPRODUCTION',
          fediafDogScenario: 'REPRODUCTION',
          items: [sourceItem],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          {
            scenario: 'REPRODUCTION',
            sourceDraftId: 'published-adult-design',
          } as any,
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'reproduction-design',
          items: [expect.objectContaining({ id: 'source-item-1' })],
        }),
      );

      expect(prisma.designRecipe.findUnique).toHaveBeenCalledWith({
        where: { id: 'published-adult-design' },
        include: expect.any(Object),
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'REPRODUCTION',
          status: 'DRAFT',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-1',
                nutritionFoodId: 'food-1',
                weightG: 128,
                includeInAssessment: true,
                ratioPercent: 64,
                preparationMethod: 'STEAMED',
                nutrientTargetKey: 'calcium',
                nutrientTargetValue: 500,
                sortOrder: 2,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('copies from the published same-stage template when a published card points at a newer revision draft', async () => {
      const revisionItem = item({
        id: 'revision-item-1',
        nutritionFoodId: 'revision-food',
        weightG: 88,
        sortOrder: 1,
      });
      const publishedItem = item({
        id: 'published-item-1',
        ingredientId: 'published-ingredient',
        nutritionFoodId: 'published-food',
        weightG: 128,
        sortOrder: 2,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '燕麦鳕鱼猪肉',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          draft({
            id: 'published-under-14-design',
            seriesId: 'series-1',
            seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
            status: 'PUBLISHED',
            publishedRecipeId: 'under-14-recipe-id',
            publishedAt: new Date('2026-06-07T03:22:51.483Z'),
            items: [publishedItem],
          }),
        );
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'under-14-revision-design',
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
          status: 'COMPLIANT',
          revisionBaseRecipeId: 'under-14-recipe-id',
          items: [revisionItem],
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 5 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'late-puppy-design',
          name: '燕麦鳕鱼猪肉',
          version: 6,
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          fediafDogScenario: 'LATE_GROWTH',
          items: [publishedItem],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          {
            scenario: 'LATE_GROWTH',
            sourceDraftId: 'under-14-revision-design',
          } as any,
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'late-puppy-design',
        }),
      );

      expect(prisma.designRecipe.findFirst).toHaveBeenNthCalledWith(2, {
        where: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
        }),
        include: expect.any(Object),
        orderBy: { updatedAt: 'desc' },
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'published-ingredient',
                nutritionFoodId: 'published-food',
                weightG: 128,
                sortOrder: 2,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('duplicates a whole recipe series into a new editable series without touching source drafts', async () => {
      const adultItem = item({
        id: 'adult-source-item',
        ingredientId: 'ingredient-adult',
        nutritionFoodId: 'food-adult',
        weightG: 128,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        sortOrder: 1,
      });
      const puppyItem = item({
        id: 'puppy-source-item',
        ingredientId: 'ingredient-puppy',
        nutritionFoodId: 'food-puppy',
        weightG: 88,
        includeInAssessment: false,
        sortOrder: 2,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'adult-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'PUBLISHED',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              publishedRecipeId: 'adult-recipe-id',
              publishedAt: new Date('2026-06-08T08:00:00.000Z'),
              items: [adultItem],
            }),
            draft({
              id: 'puppy-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'COMPLIANT',
              seriesId: 'series-1',
              seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
              fediafDogScenario: 'LATE_GROWTH',
              items: [puppyItem],
            }),
          ],
          recipes: [],
        }),
      );
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({
          id: 'series-copy',
          name: '燕麦鳕鱼猪肉 副本',
          createdBy: 'staff-1',
          designs: undefined,
          recipes: undefined,
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 4 } });
      prisma.designRecipe.create
        .mockResolvedValueOnce(
          draft({
            id: 'adult-copy-design',
            name: '燕麦鳕鱼猪肉 副本',
            version: 5,
            seriesId: 'series-copy',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
            fediafDogScenario: 'ADULT_MER_110',
            items: [adultItem],
          }),
        )
        .mockResolvedValueOnce(
          draft({
            id: 'puppy-copy-design',
            name: '燕麦鳕鱼猪肉 副本',
            version: 6,
            seriesId: 'series-copy',
            seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
            fediafDogScenario: 'LATE_GROWTH',
            items: [puppyItem],
          }),
        );

      await expect(
        service.duplicateSeries('series-1', {
          userId: 'staff-1',
          role: 'STAFF',
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'series-copy',
          name: '燕麦鳕鱼猪肉 副本',
          initialDraftId: 'adult-copy-design',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              draftId: 'adult-copy-design',
              status: 'MODIFIED',
            }),
            expect.objectContaining({
              lifeStage: 'PUPPY_14_WEEKS_PLUS',
              draftId: 'puppy-copy-design',
              status: 'MODIFIED',
            }),
          ]),
        }),
      );

      expect(prisma.recipeSeries.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '燕麦鳕鱼猪肉 副本',
          status: 'ACTIVE',
          createdBy: 'staff-1',
        }),
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '燕麦鳕鱼猪肉 副本',
          status: 'DRAFT',
          publishedRecipeId: null,
          publishedRecipeVersion: null,
          revisionOfDesignRecipeId: null,
          revisionBaseRecipeId: null,
          seriesId: 'series-copy',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-adult',
                nutritionFoodId: 'food-adult',
                weightG: 128,
                ratioPercent: 64,
                preparationMethod: 'STEAMED',
                sortOrder: 1,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipe.update).not.toHaveBeenCalled();
      expect(prisma.designRecipe.deleteMany).not.toHaveBeenCalled();
    });

    it('overwrites an existing target stage draft with another same-series stage ingredient list', async () => {
      const sourceItem = item({
        id: 'adult-source-item',
        ingredientId: 'ingredient-adult',
        nutritionFoodId: 'food-adult',
        weightG: 128,
        includeInAssessment: true,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        nutrientTargetKey: 'calcium',
        nutrientTargetValue: 500,
        sortOrder: 1,
      });
      const oldTargetItem = item({
        id: 'old-senior-item',
        ingredientId: 'ingredient-old',
        nutritionFoodId: 'food-old',
        weightG: 40,
        sortOrder: 0,
      });
      const targetDraft = draft({
        id: 'senior-design',
        name: '燕麦鳕鱼猪肉',
        status: 'DRAFT',
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        fediafDogScenario: 'ADULT_MER_95',
        items: [oldTargetItem],
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'adult-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'DRAFT',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [sourceItem],
            }),
            targetDraft,
          ],
          recipes: [],
        }),
      );
      prisma.designRecipe.update.mockResolvedValue(
        draft({
          ...targetDraft,
          items: [sourceItem],
          totalWeightG: 128,
        }),
      );

      await expect(
        service.copySeriesStageIngredients(
          'series-1',
          'LOW_ACTIVITY_ADULT_OR_SENIOR',
          { sourceLifeStage: 'HIGH_ACTIVITY_ADULT' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'senior-design',
          items: [expect.objectContaining({ weightG: 128 })],
        }),
      );

      expect(prisma.designRecipeItem.deleteMany).toHaveBeenCalledWith({
        where: { designRecipeId: 'senior-design' },
      });
      expect(prisma.designRecipe.update).toHaveBeenCalledWith({
        where: { id: 'senior-design' },
        data: expect.objectContaining({
          status: 'DRAFT',
          fediafDogScenario: 'ADULT_MER_95',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
          totalWeightG: 128,
          energyDensityKcalPerKg: null,
          calculatedNutrition: {},
          complianceStatus: {},
          assessmentSummary: {},
          missingDataReport: [],
          isCompliant: false,
          reviewStatus: 'NONE',
          reviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-adult',
                nutritionFoodId: 'food-adult',
                weightG: 128,
                includeInAssessment: true,
                ratioPercent: 64,
                preparationMethod: 'STEAMED',
                nutrientTargetKey: 'calcium',
                nutrientTargetValue: 500,
                sortOrder: 1,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('creates an editable target stage draft before copying when the target stage is not designed yet', async () => {
      const sourceItem = item({
        id: 'adult-source-item',
        ingredientId: 'ingredient-adult',
        nutritionFoodId: 'food-adult',
        weightG: 128,
        includeInAssessment: true,
        ratioPercent: 64,
        preparationMethod: 'STEAMED',
        sortOrder: 1,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'adult-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'DRAFT',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [sourceItem],
            }),
          ],
          recipes: [],
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 4 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'senior-design',
          name: '燕麦鳕鱼猪肉',
          version: 5,
          status: 'DRAFT',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          items: [],
        }),
      );
      prisma.designRecipe.update.mockResolvedValue(
        draft({
          id: 'senior-design',
          name: '燕麦鳕鱼猪肉',
          version: 5,
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          totalWeightG: 128,
          items: [sourceItem],
        }),
      );

      await expect(
        service.copySeriesStageIngredients(
          'series-1',
          'LOW_ACTIVITY_ADULT_OR_SENIOR',
          { sourceLifeStage: 'HIGH_ACTIVITY_ADULT' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'senior-design',
          items: [expect.objectContaining({ weightG: 128 })],
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '燕麦鳕鱼猪肉',
          version: 5,
          status: 'DRAFT',
          fediafDogScenario: 'ADULT_MER_95',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
          createdBy: 'staff-1',
          publishedRecipeId: null,
          publishedRecipeVersion: null,
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipeItem.deleteMany).toHaveBeenCalledWith({
        where: { designRecipeId: 'senior-design' },
      });
    });

    it('creates an editable revision draft before copying into a published target stage', async () => {
      const sourceItem = item({
        id: 'adult-source-item',
        ingredientId: 'ingredient-adult',
        nutritionFoodId: 'food-adult',
        weightG: 128,
        sortOrder: 1,
      });
      const publishedTarget = draft({
        id: 'published-senior-design',
        name: '燕麦鳕鱼猪肉',
        status: 'PUBLISHED',
        seriesId: 'series-1',
        seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        fediafDogScenario: 'ADULT_MER_95',
        publishedRecipeId: 'senior-recipe-id',
        publishedAt: new Date('2026-06-01T00:00:00.000Z'),
        items: [item({ id: 'published-senior-item', weightG: 60 })],
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'adult-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'DRAFT',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [sourceItem],
            }),
            publishedTarget,
          ],
          recipes: [],
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 4 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'senior-revision-design',
          name: '燕麦鳕鱼猪肉',
          version: 5,
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          revisionOfDesignRecipeId: 'published-senior-design',
          revisionBaseRecipeId: 'senior-recipe-id',
          items: [],
        }),
      );
      prisma.designRecipe.update.mockResolvedValue(
        draft({
          id: 'senior-revision-design',
          name: '燕麦鳕鱼猪肉',
          version: 5,
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          revisionOfDesignRecipeId: 'published-senior-design',
          revisionBaseRecipeId: 'senior-recipe-id',
          items: [sourceItem],
        }),
      );

      await expect(
        service.copySeriesStageIngredients(
          'series-1',
          'LOW_ACTIVITY_ADULT_OR_SENIOR',
          { sourceLifeStage: 'HIGH_ACTIVITY_ADULT' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'senior-revision-design',
          revisionBaseRecipeId: 'senior-recipe-id',
          items: [expect.objectContaining({ weightG: 128 })],
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '燕麦鳕鱼猪肉',
          version: 5,
          status: 'DRAFT',
          fediafDogScenario: 'ADULT_MER_95',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          revisionOfDesignRecipeId: 'published-senior-design',
          revisionBaseRecipeId: 'senior-recipe-id',
          publishedRecipeId: null,
          publishedRecipeVersion: null,
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipeItem.deleteMany).toHaveBeenCalledWith({
        where: { designRecipeId: 'senior-revision-design' },
      });
    });

    it('duplicates an ordinary customer recipe as a dog-bound editable card', async () => {
      const sourceItem = item({
        id: 'customer-source-item',
        ingredientId: 'ingredient-customer',
        nutritionFoodId: 'food-customer',
        weightG: 128,
        sortOrder: 1,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-dog',
          name: 'Star 控重鸡肉餐',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          designs: [
            draft({
              id: 'customer-source-design',
              name: 'Star 控重鸡肉餐',
              createdBy: 'customer-1',
              status: 'DRAFT',
              seriesId: 'series-dog',
              seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              fediafDogScenario: 'ADULT_MER_95',
              customerDogId: 'dog-1',
              items: [sourceItem],
            }),
          ],
          recipes: [],
        }),
      );
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({
          id: 'series-dog-copy',
          name: 'Star 控重鸡肉餐 副本',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
          designs: undefined,
          recipes: undefined,
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 2 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'customer-copy-design',
          name: 'Star 控重鸡肉餐 副本',
          createdBy: 'customer-1',
          version: 3,
          seriesId: 'series-dog-copy',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          customerDogId: 'dog-1',
          items: [sourceItem],
        }),
      );

      await expect(
        service.duplicateSeries('series-dog', {
          userId: 'customer-1',
          role: 'CUSTOMER',
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'series-dog-copy',
          name: 'Star 控重鸡肉餐 副本',
          customerDogId: 'dog-1',
          initialDraftId: 'customer-copy-design',
          primaryDraftId: 'customer-copy-design',
          customerStatus: 'DRAFT',
        }),
      );

      expect(prisma.recipeSeries.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: 'Star 控重鸡肉餐 副本',
          status: 'ACTIVE',
          createdBy: 'customer-1',
          customerDogId: 'dog-1',
        }),
      });
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: 'Star 控重鸡肉餐 副本',
          seriesId: 'series-dog-copy',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          customerDogId: 'dog-1',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-customer',
                nutritionFoodId: 'food-customer',
                weightG: 128,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('duplicates one life stage into a new series containing only that editable draft', async () => {
      const adultItem = item({
        id: 'adult-source-item',
        ingredientId: 'ingredient-adult',
        nutritionFoodId: 'food-adult',
        weightG: 128,
        sortOrder: 1,
      });
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'adult-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'PUBLISHED',
              seriesId: 'series-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [adultItem],
            }),
            draft({
              id: 'puppy-source-design',
              name: '燕麦鳕鱼猪肉',
              status: 'PUBLISHED',
              seriesId: 'series-1',
              seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
              fediafDogScenario: 'LATE_GROWTH',
              items: [item({ id: 'puppy-source-item' })],
            }),
          ],
          recipes: [],
        }),
      );
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({
          id: 'stage-copy-series',
          name: '燕麦鳕鱼猪肉 普通成年犬（110ME）副本',
          createdBy: 'staff-1',
          designs: undefined,
          recipes: undefined,
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 1 } });
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'adult-copy-design',
          name: '燕麦鳕鱼猪肉 普通成年犬（110ME）副本',
          version: 2,
          seriesId: 'stage-copy-series',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          fediafDogScenario: 'ADULT_MER_110',
          items: [adultItem],
        }),
      );

      await expect(
        service.duplicateSeriesStage(
          'series-1',
          'HIGH_ACTIVITY_ADULT',
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'stage-copy-series',
          initialDraftId: 'adult-copy-design',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              draftId: 'adult-copy-design',
              status: 'MODIFIED',
            }),
          ]),
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenCalledTimes(1);
      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '燕麦鳕鱼猪肉 普通成年犬（110ME）副本',
          seriesId: 'stage-copy-series',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-adult',
                nutritionFoodId: 'food-adult',
                weightG: 128,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('duplicates a published stage from the official recipe when no design draft exists', async () => {
      const recipeItem = {
        id: 'recipe-item-1',
        ingredientId: 'ingredient-senior',
        nutritionFoodId: null,
        exampleWeight: 86,
        ratioPercent: 43,
        preparationMethod: 'STEAMED',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        sortOrder: 2,
      };
      const legacySupplementRecipeItem = {
        id: 'recipe-item-supplement',
        ingredientId: 'supplement-zinc',
        nutritionFoodId: null,
        exampleWeight: 0.1,
        ratioPercent: null,
        preparationMethod: null,
        nutrientTargetKey: '锌',
        nutrientTargetValue: 35,
        sortOrder: 4,
      };
      const ratioOnlyRecipeItem = {
        id: 'recipe-item-2',
        ingredientId: 'ingredient-ratio-only',
        nutritionFoodId: null,
        exampleWeight: null,
        ratioPercent: 7.5,
        preparationMethod: 'RAW',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        sortOrder: 3,
      };
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '糙米三文鱼鸭胸鹿腿',
          createdBy: 'staff-1',
          designs: [],
          recipes: [
            {
              id: 'published-version-id',
              recipeId: 'published-recipe-id',
              version: 5,
              name: '糙米三文鱼鸭胸鹿腿',
              status: 'PUBLIC',
              energyDensityKcalPerKg: 1379,
              applicableLifeStages: ['LOW_ACTIVITY_ADULT_OR_SENIOR'],
              targetHealthTags: ['皮毛支持'],
              description: '公开版本说明',
              nutritionStandard: 'FEDIAF_2025',
              nutritionDetailedData: { macros: {} },
              seriesId: 'series-1',
              seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              updatedAt: new Date('2026-06-11T07:54:25.020Z'),
              items: [
                recipeItem,
                ratioOnlyRecipeItem,
                legacySupplementRecipeItem,
              ],
            },
          ],
        }),
      );
      prisma.recipeSeries.create.mockResolvedValue(
        seriesRecord({
          id: 'stage-copy-series',
          name: '糙米三文鱼鸭胸鹿腿 低能量需求成年犬（95ME）副本',
          createdBy: 'staff-1',
          designs: undefined,
          recipes: undefined,
        }),
      );
      prisma.designRecipe.aggregate.mockResolvedValue({ _max: { version: 3 } });
      prisma.nutritionFoodMapping.findMany.mockResolvedValue([
        {
          ingredientId: 'ingredient-senior',
          nutritionFoodId: 'food-senior-from-mapping',
        },
        {
          ingredientId: 'ingredient-ratio-only',
          nutritionFoodId: 'food-ratio-only-from-mapping',
        },
        {
          ingredientId: 'supplement-zinc',
          nutritionFoodId: 'food-zinc-from-mapping',
        },
      ]);
      prisma.designRecipe.create.mockResolvedValue(
        draft({
          id: 'senior-copy-design',
          name: '糙米三文鱼鸭胸鹿腿 低能量需求成年犬（95ME）副本',
          version: 4,
          seriesId: 'stage-copy-series',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          items: [
            item({
              id: 'copied-item-1',
              ingredientId: 'ingredient-senior',
              nutritionFoodId: 'food-senior-from-mapping',
              weightG: 86,
              ratioPercent: 43,
              preparationMethod: 'STEAMED',
              sortOrder: 2,
            }),
            item({
              id: 'copied-item-2',
              ingredientId: 'ingredient-ratio-only',
              nutritionFoodId: 'food-ratio-only-from-mapping',
              weightG: 7.5,
              ratioPercent: 7.5,
              preparationMethod: 'RAW',
              sortOrder: 3,
            }),
            item({
              id: 'copied-item-supplement',
              ingredientId: 'supplement-zinc',
              nutritionFoodId: 'food-zinc-from-mapping',
              weightG: 0.1,
              ratioPercent: null,
              preparationMethod: null,
              nutrientTargetKey: '锌',
              nutrientTargetValue: 35,
              sortOrder: 4,
            }),
          ],
        }),
      );

      await expect(
        service.duplicateSeriesStage(
          'series-1',
          'LOW_ACTIVITY_ADULT_OR_SENIOR',
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'stage-copy-series',
          initialDraftId: 'senior-copy-design',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
              draftId: 'senior-copy-design',
              status: 'MODIFIED',
            }),
          ]),
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          name: '糙米三文鱼鸭胸鹿腿 低能量需求成年犬（95ME）副本',
          fediafDogScenario: 'ADULT_MER_95',
          seriesId: 'stage-copy-series',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          targetHealthTags: ['皮毛支持'],
          notes: '公开版本说明',
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ingredient-senior',
                nutritionFoodId: 'food-senior-from-mapping',
                weightG: 86,
                ratioPercent: 43,
                preparationMethod: 'STEAMED',
                sortOrder: 2,
              }),
              expect.objectContaining({
                ingredientId: 'ingredient-ratio-only',
                nutritionFoodId: 'food-ratio-only-from-mapping',
                weightG: 7.5,
                ratioPercent: 7.5,
                preparationMethod: 'RAW',
                sortOrder: 3,
              }),
              expect.objectContaining({
                ingredientId: 'supplement-zinc',
                nutritionFoodId: 'food-zinc-from-mapping',
                weightG: 0.1,
                nutrientTargetKey: '锌',
                nutrientTargetValue: 35,
                supplementTargets: [
                  expect.objectContaining({
                    fieldPath: 'minerals.zinc',
                    nutrientTargetKey: 'zinc',
                    label: '锌',
                    unit: 'mg',
                    targetValue: 35,
                  }),
                ],
                sortOrder: 4,
              }),
            ],
          },
        }),
        include: expect.any(Object),
      });
    });

    it('retries series creation when the initial design version collides', async () => {
      prisma.recipeSeries.create.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        deletedAt: null,
        updatedAt: new Date('2026-05-31T14:32:00.000Z'),
      });
      prisma.designRecipe.aggregate
        .mockResolvedValueOnce({ _max: { version: 2 } })
        .mockResolvedValueOnce({ _max: { version: 3 } });
      prisma.designRecipe.create
        .mockRejectedValueOnce(uniqueNameVersionCollision())
        .mockResolvedValueOnce(
          draft({
            id: 'adult-design',
            name: '牛肉南瓜鲜食',
            version: 4,
            seriesId: 'series-1',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          }),
        );

      await expect(
        service.createSeries(
          { name: '牛肉南瓜鲜食', scenario: 'ADULT_MER_110' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'series-1',
          initialDraftId: 'adult-design',
          stages: expect.arrayContaining([
            expect.objectContaining({
              lifeStage: 'HIGH_ACTIVITY_ADULT',
              draftId: 'adult-design',
              status: 'NOT_DESIGNED',
              recipeStatusCategory: 'NOT_DESIGNED',
            }),
          ]),
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenNthCalledWith(1, {
        data: expect.objectContaining({
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipe.create).toHaveBeenNthCalledWith(2, {
        data: expect.objectContaining({
          name: '牛肉南瓜鲜食',
          version: 4,
          seriesId: 'series-1',
        }),
        include: expect.any(Object),
      });
    });

    it('retries stage draft creation when the allocated design version collides', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(null);
      prisma.designRecipe.aggregate
        .mockResolvedValueOnce({ _max: { version: 2 } })
        .mockResolvedValueOnce({ _max: { version: 3 } });
      prisma.designRecipe.create
        .mockRejectedValueOnce(uniqueNameVersionCollision())
        .mockResolvedValueOnce(
          draft({
            id: 'reproduction-design',
            name: '牛肉南瓜鲜食',
            version: 4,
            seriesId: 'series-1',
            seriesLifeStage: 'REPRODUCTION',
            fediafDogScenario: 'REPRODUCTION',
          }),
        );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'REPRODUCTION' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'reproduction-design',
          version: 4,
        }),
      );

      expect(prisma.designRecipe.create).toHaveBeenNthCalledWith(1, {
        data: expect.objectContaining({
          name: '牛肉南瓜鲜食',
          version: 3,
          seriesId: 'series-1',
        }),
        include: expect.any(Object),
      });
      expect(prisma.designRecipe.create).toHaveBeenNthCalledWith(2, {
        data: expect.objectContaining({
          name: '牛肉南瓜鲜食',
          version: 4,
          seriesId: 'series-1',
        }),
        include: expect.any(Object),
      });
    });

    it('retries stage draft creation transaction conflicts and reuses the winner draft', async () => {
      prisma.$transaction
        .mockRejectedValueOnce(transactionConflict())
        .mockImplementationOnce(async (callback: any) => callback(prisma));
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
      });
      prisma.designRecipe.findFirst.mockResolvedValue(
        draft({
          id: 'winner-design',
          seriesId: 'series-1',
          seriesLifeStage: 'REPRODUCTION',
          fediafDogScenario: 'REPRODUCTION',
          status: 'DRAFT',
          publishedRecipeId: null,
          publishedAt: null,
          items: [item({ id: 'winner-item' })],
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-1',
          { scenario: 'REPRODUCTION' },
          'staff-1',
        ),
      ).resolves.toEqual(
        expect.objectContaining({
          id: 'winner-design',
          items: [expect.objectContaining({ id: 'winner-item' })],
        }),
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('requires exact confirmation before deleting a series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        name: '牛肉南瓜鲜食',
        status: 'ACTIVE',
        createdBy: 'staff-1',
        designs: [],
      });

      await expect(
        service.deleteSeries(
          'series-1',
          {
            confirmName: '牛肉南瓜',
            confirmUserVisibleRemoval: true,
          },
          'staff-1',
        ),
      ).rejects.toThrow(new BadRequestException('系列名称确认不一致'));

      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
      expect(prisma.recipe.updateMany).not.toHaveBeenCalled();
    });

    it('lets internal users delete a recipe series with pending review drafts', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '成犬鸡肉配方',
          createdBy: 'staff-1',
          designs: [
            draft({
              id: 'design-1',
              createdBy: 'staff-1',
              reviewStatus: 'REQUIRED',
              status: 'NEEDS_REVIEW',
            }),
          ],
          recipes: undefined,
        }),
      );
      prisma.recipeSeries.update.mockResolvedValue({
        id: 'series-1',
        status: 'DELETED',
      });

      await expect(
        service.deleteSeries(
          'series-1',
          {
            confirmName: '成犬鸡肉配方',
            confirmUserVisibleRemoval: true,
          },
          adminAccess,
        ),
      ).resolves.toEqual(expect.objectContaining({ id: 'series-1' }));

      expect(prisma.designRecipe.deleteMany).toHaveBeenCalledWith({
        where: {
          seriesId: 'series-1',
          status: { not: 'PUBLISHED' },
          publishedRecipeId: null,
        },
      });
      expect(prisma.recipeSeries.update).toHaveBeenCalledWith({
        where: { id: 'series-1' },
        data: expect.objectContaining({
          status: 'DELETED',
          deletedBy: 'admin-1',
        }),
      });
    });

    it('lets customers delete their own recipe series with pending review drafts', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '成犬鸡肉配方',
          createdBy: 'customer-1',
          designs: [
            draft({
              id: 'design-1',
              createdBy: 'customer-1',
              reviewStatus: 'REQUIRED',
              customerDogId: 'dog-1',
            }),
          ],
          recipes: undefined,
        }),
      );
      prisma.recipeSeries.update.mockResolvedValue({
        id: 'series-1',
        status: 'DELETED',
      });

      await expect(
        service.deleteSeries(
          'series-1',
          {
            confirmName: '成犬鸡肉配方',
            confirmUserVisibleRemoval: true,
          },
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).resolves.toEqual(expect.objectContaining({ id: 'series-1' }));

      expect(prisma.designRecipe.deleteMany).toHaveBeenCalledWith({
        where: {
          seriesId: 'series-1',
          status: { not: 'PUBLISHED' },
          publishedRecipeId: null,
        },
      });
      expect(prisma.recipeSeries.update).toHaveBeenCalledWith({
        where: { id: 'series-1' },
        data: expect.objectContaining({
          status: 'DELETED',
          deletedBy: 'customer-1',
        }),
      });
    });

    it('does not create a stage draft for another customer series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-other',
          createdBy: 'customer-2',
          designs: undefined,
          recipes: undefined,
        }),
      );

      await expect(
        service.createSeriesStageDraft(
          'series-other',
          { scenario: 'ADULT_MER_110' },
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.designRecipe.create).not.toHaveBeenCalled();
    });

    it('does not rename another customer series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-other',
          createdBy: 'customer-2',
          designs: undefined,
          recipes: undefined,
        }),
      );

      await expect(
        service.renameSeries(
          'series-other',
          { name: '新名字' },
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
    });

    it('refuses to rename a series to more than 12 characters', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '成犬鸡肉配方',
          createdBy: 'staff-1',
          designs: undefined,
          recipes: undefined,
        }),
      );

      await expect(
        service.renameSeries(
          'series-1',
          { name: '这个系列名称明显超过十二个字' },
          { userId: 'staff-1', role: 'STAFF' },
        ),
      ).rejects.toThrow('食谱名称最多 12 个字');

      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
    });

    it('renames a series and syncs all of its draft names with fresh versions', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-1',
          name: '成犬鸡肉配方',
          createdBy: 'staff-1',
          designs: undefined,
          recipes: undefined,
        }),
      );
      prisma.recipeSeries.update.mockResolvedValue(
        seriesRecord({ id: 'series-1', name: 'ID的兔肉定制' }),
      );
      prisma.designRecipe.findMany.mockResolvedValue([
        { id: 'design-1' },
        { id: 'design-2' },
      ]);
      prisma.designRecipe.aggregate
        .mockResolvedValueOnce({ _max: { version: 4 } })
        .mockResolvedValueOnce({ _max: { version: 5 } });

      await service.renameSeries(
        'series-1',
        { name: 'ID的兔肉定制' },
        { userId: 'staff-1', role: 'STAFF' },
      );

      expect(prisma.recipeSeries.update).toHaveBeenCalledWith({
        where: { id: 'series-1' },
        data: { name: 'ID的兔肉定制' },
      });
      expect(prisma.designRecipe.update).toHaveBeenCalledTimes(2);
      expect(prisma.designRecipe.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'design-1' },
        data: { name: 'ID的兔肉定制', version: 5 },
      });
      expect(prisma.designRecipe.update).toHaveBeenNthCalledWith(2, {
        where: { id: 'design-2' },
        data: { name: 'ID的兔肉定制', version: 6 },
      });

      // 正式食谱（recipe 表）也必须一起改名。
      // 旧实现漏了这一步，导致小程序工作台（读 recipe.name）永远显示旧名，
      // 而 Web 编辑页又禁止改系列食谱的名字 —— 形成死循环。
      //
      // 但**已交付过的私密食谱不能改名**（2026-10-28）：
      // 交付快照里存的是交付当时的名字，改名会让「历史订单写着鸭肉、
      // 点开原料却是兔里脊」。重交时快照会按最新草稿重写名字，
      // 所以"改名后重交"仍然生效。
      expect(prisma.recipe.updateMany).toHaveBeenCalledWith({
        where: {
          seriesId: 'series-1',
          name: { not: 'ID的兔肉定制' },
          deliveryItems: { none: {} },
          deliveries: { none: {} },
        },
        data: { name: 'ID的兔肉定制' },
      });
    });

    it('publishes a series draft under the series name regardless of the requested name', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'series-design',
          name: 'ID的兔肉定制',
          isCompliant: true,
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          series: {
            id: 'series-1',
            name: 'ID的兔肉定制',
            referenceDogId: null,
          },
          items: [item()],
        }),
      );
      targetProvider.getTargets.mockResolvedValue(compliantTargets());
      prisma.recipe.create.mockResolvedValue({
        id: 'recipe-row-1',
        recipeId: 'series-design',
        version: 1,
      });
      prisma.designRecipePublishSnapshot.create.mockResolvedValue({
        id: 'snapshot-1',
      });
      prisma.designRecipe.update.mockResolvedValue(
        draft({ id: 'series-design', status: 'PUBLISHED' }),
      );

      await service.publishDraft(
        'series-design',
        { name: '旧名称' },
        adminAccess,
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          recipeId: 'series-design',
          name: 'ID的兔肉定制',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        }),
      });
    });

    it('records the series reference dog on the published recipe as history', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'series-design',
          name: '旺财兔肉定制',
          isCompliant: true,
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          series: {
            id: 'series-1',
            name: '旺财兔肉定制',
            referenceDogId: 'dog-9',
          },
          items: [item()],
        }),
      );
      targetProvider.getTargets.mockResolvedValue(compliantTargets());
      prisma.recipe.create.mockResolvedValue({
        id: 'recipe-row-1',
        recipeId: 'series-design',
        version: 1,
      });
      prisma.designRecipePublishSnapshot.create.mockResolvedValue({
        id: 'snapshot-1',
      });
      prisma.designRecipe.update.mockResolvedValue(
        draft({ id: 'series-design', status: 'PUBLISHED' }),
      );

      await service.publishDraft(
        'series-design',
        { name: '旺财兔肉定制' },
        adminAccess,
      );

      expect(prisma.recipe.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          recipeId: 'series-design',
          referenceDogId: 'dog-9',
        }),
      });
    });

    it('does not delete another customer series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue(
        seriesRecord({
          id: 'series-other',
          createdBy: 'customer-2',
          designs: [],
          recipes: undefined,
        }),
      );

      await expect(
        service.deleteSeries(
          'series-other',
          {
            confirmName: '成犬鸡肉配方',
            confirmUserVisibleRemoval: true,
          },
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).rejects.toThrow(NotFoundException);

      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
    });
  });

  describe('web designer endpoints', () => {
    const staffAccess = { userId: 'staff-1', role: 'STAFF' };

    function dogRecord(overrides: Record<string, unknown> = {}) {
      return {
        id: 'dog-1',
        name: '旺财',
        ownerId: 'customer-1',
        currentWeightKg: 12,
        allergyFoods: '鸡肉',
        pickyFoods: null,
        preferredFoods: null,
        medicalHistory: null,
        customBreedName: null,
        breedId: 'breed-1',
        birthday: new Date('2022-01-01T00:00:00.000Z'),
        gender: 'MALE',
        lifeStageOverride: null,
        activityLevel: 'MODERATE',
        sizeClassOverride: null,
        avatarUrl: null,
        ...overrides,
      };
    }

    beforeEach(() => {
      targetProvider.getTargets.mockResolvedValue([
        {
          nutrientKey: 'protein',
          label: '蛋白质',
          category: 'MACRO',
          expressionBasis: 'PER_1000_KCAL_ME',
          unit: 'g',
          minValue: 75,
          maxValue: null,
          fieldPaths: ['protein'],
        },
      ]);
      prisma.dog.findUnique.mockResolvedValue(dogRecord());
      prisma.dogBreed.findUnique.mockResolvedValue({
        id: 'breed-1',
        name: '柯基',
        sizeCategory: 'SMALL',
        adultAgeMonths: 12,
        seniorAgeYears: 8,
      });
      prisma.recipeSeries.findMany.mockResolvedValue([]);
      prisma.orderItem.findMany.mockResolvedValue([]);
      prisma.customRecipeOrder.findFirst.mockResolvedValue(null);
      prisma.customRecipeOrder.findMany.mockResolvedValue([]);
      prisma.medicalRecord.findMany.mockResolvedValue([]);
      prisma.checkupRecord.findMany.mockResolvedValue([]);
    });

    it('returns assessment inputs for local computation', async () => {
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({
          id: 'design-1',
          createdBy: 'staff-1',
          fediafDogScenario: 'ADULT_MER_110',
          items: [
            {
              id: 'item-1',
              nutritionFoodId: 'food-1',
              weightG: 100,
              includeInAssessment: true,
              sortOrder: 0,
              nutritionFood: {
                name: 'chicken',
                displayNameZh: '鸡胸肉',
                nutritionData: {
                  version: 2,
                  tabs: { macros: {} },
                },
              },
              ingredient: { name: '鸡胸肉', type: 'FOOD' },
            },
          ],
        }),
      );

      const result = await (service as any).getDraftAssessmentInputs(
        'design-1',
        staffAccess,
      );

      expect(result.draftId).toBe('design-1');
      expect(result.scenario).toBe('ADULT_MER_110');
      expect(result.targets).toHaveLength(1);
      expect(result.targets[0].nutrientKey).toBe('protein');
      expect(result.items).toHaveLength(1);
      expect(result.items[0].name).toBe('鸡胸肉');
      expect(result.items[0].ingredientType).toBe('FOOD');
    });

    it('builds a dog design insight with history and ai flag', async () => {
      prisma.recipeSeries.findMany.mockResolvedValue([
        {
          id: 'series-1',
          name: '旺财鲜食',
          designs: [
            {
              id: 'draft-1',
              name: '旺财日常',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              updatedAt: new Date('2026-02-01T00:00:00.000Z'),
              items: [
                {
                  id: 'item-1',
                  weightG: 120,
                  ingredient: { name: '牛肉', type: 'FOOD' },
                  nutritionFood: { name: 'beef', displayNameZh: '牛肉' },
                },
              ],
            },
          ],
        },
      ]);
      prisma.orderItem.findMany.mockResolvedValue([
        {
          id: 'oi-1',
          dogId: 'dog-1',
          recipeSnapshot: { recipeTitle: '旺财套餐' },
        },
      ]);

      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.dog.id).toBe('dog-1');
      expect(result.dog.name).toBe('旺财');
      expect(result.dog.breedName).toBe('柯基');
      expect(result.designHistory.designCount).toBe(1);
      expect(result.designHistory.ingredients[0].name).toBe('牛肉');
      expect(result.orderSummary.recipeNames).toEqual(['旺财套餐']);
      expect(prisma.dogBreed.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'breed-1' } }),
      );
    });

    it('exposes history recipes with details from finished orders and linked custom orders', async () => {
      prisma.orderItem.findMany.mockResolvedValue([
        {
          id: 'oi-1',
          dogId: 'dog-1',
          recipeSnapshot: {
            id: 'recipe-1',
            name: '鸡肉南瓜鲜食',
            nutrition_detailed_data: {
              report: {
                ingredientRows: [
                  { ingredientName: '鸡胸肉', amountLabel: '120g' },
                ],
                macroRows: [
                  {
                    name: '蛋白质',
                    dryMatterLabel: '52.3%',
                    energyPercentLabel: '38.1%',
                    weightPercentLabel: '12.4%',
                  },
                ],
              },
            },
            items: [{ name: '鸡胸肉', example_weight: 120 }],
          },
          order: {
            status: 'COMPLETED',
            paidAt: new Date('2026-09-01T01:00:00.000Z'),
            createdAt: new Date('2026-09-01T02:00:00.000Z'),
          },
        },
        {
          id: 'oi-cancelled',
          dogId: 'dog-1',
          recipeSnapshot: { id: 'recipe-x', name: '被取消的鲜食' },
          order: {
            status: 'CANCELLED',
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        },
      ]);
      prisma.customRecipeOrder.findMany.mockResolvedValue([
        {
          id: 'cro-1',
          // 2026-10-28：只有「已完成」的定制单进历史（交付 ≠ 吃过）
          status: 'COMPLETED',
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
          deliveredAt: new Date('2026-10-05T00:00:00.000Z'),
          recipe: {
            id: 'recipe-9',
            name: '定制鲜食 A',
            nutritionDetailedData: {
              report: {
                ingredientRows: [
                  { ingredientName: '鸭肉', amountLabel: '100g' },
                ],
                macroRows: [
                  {
                    name: '脂肪',
                    dryMatterLabel: '24.0%',
                    energyPercentLabel: '41.5%',
                    weightPercentLabel: '8.2%',
                  },
                ],
              },
            },
            items: [{ exampleWeight: 100, ingredient: { name: '鸭肉' } }],
          },
        },
      ]);

      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.historyRecipes).toEqual([
        {
          id: 'recipe-9',
          name: '定制鲜食 A',
          kind: 'CUSTOM',
          date: '2026-10-05T00:00:00.000Z',
          status: 'COMPLETED',
          ingredients: [{ name: '鸭肉', amount: '100g' }],
          macros: [
            {
              name: '脂肪',
              dryMatter: '24.0%',
              energyPercent: '41.5%',
              weightPercent: '8.2%',
            },
          ],
        },
        {
          id: 'recipe-1',
          name: '鸡肉南瓜鲜食',
          kind: 'FINISHED',
          date: '2026-09-01T01:00:00.000Z',
          status: 'COMPLETED',
          ingredients: [{ name: '鸡胸肉', amount: '120g' }],
          macros: [
            {
              name: '蛋白质',
              dryMatter: '52.3%',
              energyPercent: '38.1%',
              weightPercent: '12.4%',
            },
          ],
        },
      ]);
      // 不把快照/营养报告的原始结构泄漏给调用方
      expect(JSON.stringify(result.historyRecipes)).not.toContain(
        'nutrition_detailed_data',
      );
      expect(JSON.stringify(result.historyRecipes)).not.toContain(
        'ingredientRows',
      );
      // 定制单只查已关联正式食谱、未取消的记录，并带上明细所需字段
      expect(prisma.customRecipeOrder.findMany).toHaveBeenCalledWith({
        where: {
          dogId: 'dog-1',
          status: 'COMPLETED',
          recipeId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          createdAt: true,
          deliveredAt: true,
          recipe: {
            select: {
              id: true,
              name: true,
              nutritionDetailedData: true,
              items: {
                select: {
                  exampleWeight: true,
                  ingredient: { select: { name: true } },
                },
              },
            },
          },
          /**
           * 2026-10-28：历史食谱要读交付快照 —— 私密 Recipe 行会被改名 /
           * 重新生成快照就地覆盖，直接读它会「历史跟着后来改的一起变」。
           */
          deliveryBatches: {
            orderBy: { version: 'desc' },
            take: 1,
            select: {
              items: { select: { recipeId: true, contentSnapshot: true } },
            },
          },
          deliveries: {
            where: { replacedByDeliveryId: null },
            orderBy: { version: 'desc' },
            take: 1,
            select: { recipeId: true, contentSnapshot: true },
          },
        },
      });
    });

    it('forwards the order quantity and requested protein codes', async () => {
      prisma.customRecipeOrder.findFirst.mockResolvedValueOnce({
        orderId: 'CR202610210001',
        status: 'PAID',
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        additionalNotes: null,
        allergies: [],
        allergyText: null,
        medicalConditions: [],
        preferredIngredients: [],
        dislikedIngredients: [],
        currentFoodMain: null,
        currentFoodOther: null,
        changeReasons: [],
        changeReasonOther: null,
        stomachConditions: [],
        stomachOther: null,
        allergyStatus: 'UNKNOWN',
        recipeQuantity: 3,
        requestedProteinCodes: ['BEEF', 'CHICKEN'],
        createdAt: new Date('2026-10-21T00:00:00.000Z'),
      });

      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.customRecipeOrder.recipeQuantity).toBe(3);
      expect(result.customRecipeOrder.requestedProteinCodes).toEqual([
        'BEEF',
        'CHICKEN',
      ]);
      // 原有的定制需求字段不受影响
      expect(result.customRecipeOrder.orderId).toBe('CR202610210001');
      expect(result.customRecipeOrder.allergies).toEqual([]);
      expect(prisma.customRecipeOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            recipeQuantity: true,
            requestedProteinCodes: true,
          }),
        }),
      );
    });

    it('returns only the latest medical and checkup records without raw lab values', async () => {
      prisma.medicalRecord.findMany.mockResolvedValueOnce([
        {
          visitDate: new Date('2026-08-02T00:00:00.000Z'),
          diagnosis: '胰腺炎',
          status: 'TREATING',
          chiefComplaint: '腹痛',
          exams: '血常规',
        },
      ]);
      prisma.checkupRecord.findMany.mockResolvedValueOnce([
        {
          checkupDate: new Date('2026-07-15T00:00:00.000Z'),
          checkupType: '年度体检',
          findings: '轻度贫血',
        },
      ]);

      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.latestMedicalRecord).toEqual({
        visitDate: '2026-08-02T00:00:00.000Z',
        diagnosis: '胰腺炎',
        status: 'TREATING',
        chiefComplaint: '腹痛',
        exams: '血常规',
        attachments: [],
      });
      expect(result.latestCheckupRecord).toEqual({
        checkupDate: '2026-07-15T00:00:00.000Z',
        checkupType: '年度体检',
        findings: '轻度贫血',
        attachments: [],
      });

      // 按日期倒序取近 5 条，查结构化异常化验、备注与体检医生建议（供 AI 与营养师使用）
      expect(prisma.medicalRecord.findMany).toHaveBeenCalledWith({
        where: { dogId: 'dog-1' },
        orderBy: { visitDate: 'desc' },
        take: 5,
        select: {
          visitDate: true,
          diagnosis: true,
          status: true,
          chiefComplaint: true,
          exams: true,
          treatment: true,
          medications: true,
          notes: true,
          hospitalName: true,
          labValues: true,
          labItems: true,
          attachments: true,
        },
      });
      expect(prisma.checkupRecord.findMany).toHaveBeenCalledWith({
        where: { dogId: 'dog-1' },
        orderBy: { checkupDate: 'desc' },
        take: 5,
        select: {
          checkupDate: true,
          checkupType: true,
          findings: true,
          recommendations: true,
          notes: true,
          hospitalName: true,
          labValues: true,
          labItems: true,
          attachments: true,
        },
      });
      expect(result.latestMedicalRecord).not.toHaveProperty('labValues');
      expect(result.latestCheckupRecord).not.toHaveProperty('labValues');
    });

    it('returns null medical and checkup records when the dog has none', async () => {
      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.latestMedicalRecord).toBeNull();
      expect(result.latestCheckupRecord).toBeNull();
    });

    it('signs latest record and custom order attachments with COS', async () => {
      const cos = {
        getSensitiveMediaUrl: jest.fn((value: string) => `signed:${value}`),
      };
      const moduleRef = await Test.createTestingModule({
        providers: [
          RecipeDesignerService,
          { provide: PrismaService, useValue: prisma },
          { provide: 'FediafTargetProvider', useValue: targetProvider },
          { provide: SearchGovernanceService, useValue: searchGovernance },
          { provide: TencentCosService, useValue: cos },
        ],
      }).compile();
      const insightService = moduleRef.get(RecipeDesignerService);

      prisma.medicalRecord.findMany.mockResolvedValueOnce([
        {
          visitDate: new Date('2026-08-02T00:00:00.000Z'),
          diagnosis: '胰腺炎',
          status: 'TREATING',
          chiefComplaint: '腹痛',
          exams: '血常规',
          attachments: [
            'medical-record/report-a.jpg',
            'https://cos.example.com/medical-record/report-b.pdf',
          ],
          // 即使数据库列里有原始数值，也不能出现在洞察里
          labValues: 'CREA 2.1 mg/dL',
          vitals: '体温 39.1℃',
        },
      ]);
      prisma.checkupRecord.findMany.mockResolvedValueOnce([
        {
          checkupDate: new Date('2026-07-15T00:00:00.000Z'),
          checkupType: '年度体检',
          findings: '轻度贫血',
          attachments: ['checkup-record/annual-report.jpg'],
          labValues: 'ALT 80 U/L',
        },
      ]);
      prisma.customRecipeOrder.findFirst.mockResolvedValueOnce({
        orderId: 'CR202610220001',
        status: 'PAID',
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        additionalNotes: null,
        allergies: [],
        allergyText: null,
        medicalConditions: [],
        preferredIngredients: [],
        dislikedIngredients: [],
        currentFoodMain: null,
        currentFoodOther: null,
        changeReasons: [],
        changeReasonOther: null,
        stomachConditions: [],
        stomachOther: null,
        allergyStatus: 'UNKNOWN',
        recipeQuantity: 1,
        requestedProteinCodes: [],
        attachments: [
          'custom-recipe-attachments/order-a.jpg',
          'https://cos.example.com/custom-recipe-attachments/order-b.pdf',
        ],
        createdAt: new Date('2026-10-22T00:00:00.000Z'),
      });

      const result = await (insightService as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.latestMedicalRecord.attachments).toEqual([
        'signed:medical-record/report-a.jpg',
        'signed:https://cos.example.com/medical-record/report-b.pdf',
      ]);
      expect(result.latestCheckupRecord.attachments).toEqual([
        'signed:checkup-record/annual-report.jpg',
      ]);
      expect(result.customRecipeOrder.attachments).toEqual([
        'signed:custom-recipe-attachments/order-a.jpg',
        'signed:https://cos.example.com/custom-recipe-attachments/order-b.pdf',
      ]);
      expect(cos.getSensitiveMediaUrl).toHaveBeenCalledWith(
        'medical-record/report-a.jpg',
      );
      expect(cos.getSensitiveMediaUrl).toHaveBeenCalledWith(
        'checkup-record/annual-report.jpg',
      );
      expect(cos.getSensitiveMediaUrl).toHaveBeenCalledWith(
        'custom-recipe-attachments/order-a.jpg',
      );
      // 定制单查询只读附件字段，不改原有条件
      expect(prisma.customRecipeOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { dogId: 'dog-1', status: { not: 'CANCELLED' } },
          select: expect.objectContaining({ attachments: true }),
        }),
      );
      // 不直接暴露整段未处理 labValues，无异常指标时不输出 abnormalLabSummary
      expect(result.latestMedicalRecord).not.toHaveProperty('labValues');
      expect(result.latestMedicalRecord).not.toHaveProperty('vitals');
      expect(result.latestCheckupRecord).not.toHaveProperty('labValues');
      expect(result.latestMedicalRecord?.abnormalLabSummary).toBeUndefined();
      expect(result.latestCheckupRecord?.abnormalLabSummary).toBeUndefined();
    });

    it('keeps original attachment values when COS is unavailable', async () => {
      prisma.medicalRecord.findMany.mockResolvedValueOnce([
        {
          visitDate: new Date('2026-08-02T00:00:00.000Z'),
          diagnosis: '胰腺炎',
          status: 'TREATING',
          attachments: ['medical-record/report-a.jpg'],
        },
      ]);
      prisma.checkupRecord.findMany.mockResolvedValueOnce([
        {
          checkupDate: new Date('2026-07-15T00:00:00.000Z'),
          checkupType: '年度体检',
          attachments: ['https://cdn.example.com/checkup-record/report.pdf'],
        },
      ]);
      prisma.customRecipeOrder.findFirst.mockResolvedValueOnce({
        orderId: 'CR202610220002',
        status: 'PAID',
        targetGoal: 'MAINTAIN',
        needsHealthManagement: false,
        additionalNotes: null,
        allergies: [],
        allergyText: null,
        medicalConditions: [],
        preferredIngredients: [],
        dislikedIngredients: [],
        currentFoodMain: null,
        currentFoodOther: null,
        changeReasons: [],
        changeReasonOther: null,
        stomachConditions: [],
        stomachOther: null,
        allergyStatus: 'UNKNOWN',
        recipeQuantity: 1,
        requestedProteinCodes: [],
        attachments: ['custom-recipe-attachments/order-a.jpg'],
        createdAt: new Date('2026-10-22T00:00:00.000Z'),
      });

      const result = await (service as any).getDogDesignInsight(
        'dog-1',
        staffAccess,
      );

      expect(result.latestMedicalRecord.attachments).toEqual([
        'medical-record/report-a.jpg',
      ]);
      expect(result.latestCheckupRecord.attachments).toEqual([
        'https://cdn.example.com/checkup-record/report.pdf',
      ]);
      expect(result.customRecipeOrder.attachments).toEqual([
        'custom-recipe-attachments/order-a.jpg',
      ]);
    });

    it('rejects dog insight for customer role', async () => {
      await expect(
        (service as any).getDogDesignInsight('dog-1', {
          userId: 'customer-1',
          role: 'CUSTOMER',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('updates dog design notes for staff', async () => {
      prisma.dog.update.mockResolvedValue({ id: 'dog-1' });
      await (service as any).updateDogDesignNotes(
        'dog-1',
        { preferredFoods: '牛肉、南瓜', pickyFoods: '胡萝卜' },
        staffAccess,
      );

      expect(prisma.dog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            preferredFoods: '牛肉、南瓜',
            pickyFoods: '胡萝卜',
          }),
        }),
      );
    });

    it('updates internalDesignNote and stamps internalDesignNoteUpdatedAt for staff', async () => {
      prisma.dog.update.mockResolvedValue({ id: 'dog-1' });
      await (service as any).updateDogDesignNotes(
        'dog-1',
        { internalDesignNote: '  平时只额外吃鱼油，忌水分过多  ' },
        staffAccess,
      );

      expect(prisma.dog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dog-1' },
          data: expect.objectContaining({
            internalDesignNote: '平时只额外吃鱼油，忌水分过多',
            internalDesignNoteUpdatedAt: expect.any(Date),
          }),
        }),
      );
    });

    it('clears internalDesignNote to null when empty string is saved and rejects customer role', async () => {
      prisma.dog.update.mockResolvedValue({ id: 'dog-1' });
      await (service as any).updateDogDesignNotes(
        'dog-1',
        { internalDesignNote: '   ' },
        staffAccess,
      );

      expect(prisma.dog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            internalDesignNote: null,
            internalDesignNoteUpdatedAt: expect.any(Date),
          }),
        }),
      );

      await expect(
        (service as any).updateDogDesignNotes(
          'dog-1',
          { internalDesignNote: 'hack' },
          { userId: 'customer-1', role: 'CUSTOMER' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws when updating notes of a missing dog', async () => {
      prisma.dog.findUnique.mockResolvedValue(null);
      await expect(
        (service as any).updateDogDesignNotes(
          'dog-missing',
          { preferredFoods: '牛肉' },
          staffAccess,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('sets the reference dog of an internal series', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        createdBy: 'staff-1',
      });
      prisma.recipeSeries.update.mockResolvedValue({
        id: 'series-1',
        referenceDogId: 'dog-1',
      });

      const result = await (service as any).setSeriesReferenceDog(
        'series-1',
        'dog-1',
        staffAccess,
      );

      expect(result.referenceDogId).toBe('dog-1');
      expect(prisma.recipeSeries.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { referenceDogId: 'dog-1' },
        }),
      );
    });

    it('validates the reference dog before setting', async () => {
      prisma.recipeSeries.findUnique.mockResolvedValue({
        id: 'series-1',
        createdBy: 'staff-1',
      });
      prisma.dog.findUnique.mockResolvedValue(null);
      await expect(
        (service as any).setSeriesReferenceDog(
          'series-1',
          'dog-missing',
          staffAccess,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.recipeSeries.update).not.toHaveBeenCalled();
    });

    it('batch-persists item sort order after validating drafts', async () => {
      prisma.designRecipeItem.findMany.mockResolvedValue([
        { id: 'item-1', designRecipeId: 'design-1' },
        { id: 'item-2', designRecipeId: 'design-1' },
      ]);
      prisma.designRecipe.findUnique.mockResolvedValue(
        draft({ id: 'design-1', createdBy: 'staff-1' }),
      );
      prisma.$transaction.mockImplementation(async (operations: any[]) =>
        Promise.all(operations),
      );

      const result = await (service as any).batchUpdateItemOrder(
        [
          { id: 'item-1', sortOrder: 2 },
          { id: 'item-2', sortOrder: 1 },
        ],
        staffAccess,
      );

      expect(result.updated).toBe(2);
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    it('rejects batch order with unknown items', async () => {
      prisma.designRecipeItem.findMany.mockResolvedValue([
        { id: 'item-1', designRecipeId: 'design-1' },
      ]);
      await expect(
        (service as any).batchUpdateItemOrder(
          [
            { id: 'item-1', sortOrder: 1 },
            { id: 'item-unknown', sortOrder: 2 },
          ],
          staffAccess,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('returns hasDesignHistory for customers from series count', async () => {
      prisma.recipeSeries.count.mockResolvedValue(2);
      const result = await (service as any).getCustomerDesignerAccess({
        userId: 'customer-1',
        role: 'CUSTOMER',
      });
      expect(result).toEqual({ isCustomer: true, hasDesignHistory: true });
    });

    it('returns false design history for new customers', async () => {
      prisma.recipeSeries.count.mockResolvedValue(0);
      const result = await (service as any).getCustomerDesignerAccess({
        userId: 'customer-1',
        role: 'CUSTOMER',
      });
      expect(result).toEqual({ isCustomer: true, hasDesignHistory: false });
    });

    it('always grants access for internal roles', async () => {
      const result = await (service as any).getCustomerDesignerAccess(
        staffAccess,
      );
      expect(result).toEqual({ isCustomer: false, hasDesignHistory: true });
    });
  });
});
