import { RecipeCatalogPort } from '../../../src/application/recipe-designer/agent/catalog-port';
import { toolsForPhase } from '../../../src/application/recipe-designer/agent/phase-policy';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';

describe('RecipeCatalogPort.getCatalogIngredientStats & read_catalog_ingredient_stats', () => {
  const ingCarrot = {
    id: 'ing-carrot',
    name: '胡萝卜',
    type: 'FOOD',
    procurementEnabled: false,
    currentPricePerPurchaseUnit: 0.01,
    purchaseToBaseRatio: 1,
    properties: { cfct_class: '蔬菜类及制品' },
    nutritionFoodMappings: [
      {
        isPrimary: true,
        nutritionFoodId: 'nf-carrot',
        nutritionFood: {
          id: 'nf-carrot',
          name: '胡萝卜（生）',
          displayNameZh: '胡萝卜',
          category: 'VEGETABLE',
          preparationState: 'RAW',
          preparationStateLabel: '生重',
          status: 'VERIFIED',
        },
      },
    ],
    procurementSkus: [{ id: 'sku-carrot', isActive: true, currentPurchasePrice: 10 }],
  };

  const ingPorkPriced = {
    id: 'ing-pork',
    name: '猪里脊',
    type: 'FOOD',
    procurementEnabled: false, // FOOD never has procurementEnabled=true
    currentPricePerPurchaseUnit: 0.04,
    purchaseToBaseRatio: 1,
    properties: { cfct_class: '畜肉类及制品' },
    nutritionFoodMappings: [
      {
        isPrimary: true,
        nutritionFoodId: 'nf-pork',
        nutritionFood: {
          id: 'nf-pork',
          name: '猪里脊（生）',
          displayNameZh: '猪里脊',
          category: 'MEAT',
          preparationState: 'RAW',
          preparationStateLabel: '生重',
          status: 'VERIFIED',
        },
      },
    ],
    procurementSkus: [{ id: 'sku-pork', isActive: true, currentPurchasePrice: 40 }],
  };

  const ingVenisonUnpriced = {
    id: 'ing-venison',
    name: '鹿肉',
    type: 'FOOD',
    procurementEnabled: false,
    currentPricePerPurchaseUnit: 0,
    purchaseToBaseRatio: 1,
    properties: { cfct_class: '畜肉类及制品' },
    nutritionFoodMappings: [
      {
        isPrimary: true,
        nutritionFoodId: 'nf-venison',
        nutritionFood: {
          id: 'nf-venison',
          name: '鹿肉（生）',
          displayNameZh: '鹿肉',
          category: 'MEAT',
          preparationState: 'RAW',
          preparationStateLabel: '生重',
          status: 'VERIFIED',
        },
      },
    ],
    procurementSkus: [],
  };

  const ingShiitakeUnpriced = {
    id: 'ing-shiitake',
    name: '香菇',
    type: 'FOOD',
    procurementEnabled: false,
    currentPricePerPurchaseUnit: 0,
    purchaseToBaseRatio: 1,
    properties: { cfct_class: '菌藻类' },
    nutritionFoodMappings: [
      {
        isPrimary: true,
        nutritionFoodId: 'nf-shiitake',
        nutritionFood: {
          id: 'nf-shiitake',
          name: '香菇（干）',
          displayNameZh: '香菇',
          category: 'VEGETABLE',
          preparationState: 'RAW',
          preparationStateLabel: '生重',
          status: 'VERIFIED',
        },
      },
    ],
    procurementSkus: [],
  };

  const ingChickenPendingOnly = {
    id: 'ing-unverified',
    name: '未核验野鸡',
    type: 'FOOD',
    procurementEnabled: false,
    currentPricePerPurchaseUnit: 50,
    purchaseToBaseRatio: 1,
    properties: { cfct_class: '禽肉类及制品' },
    nutritionFoodMappings: [], // filtered out because no VERIFIED mapping
    procurementSkus: [{ id: 'sku-unverified', isActive: true, currentPurchasePrice: 50 }],
  };

  function makePrisma(overrides?: { seriesFindMany?: any[]; recipeFindMany?: any[]; designRecipeFindMany?: any[] }) {
    return {
      recipeSeries: {
        findMany: jest.fn().mockResolvedValue(
          overrides?.seriesFindMany ?? [
            { id: 's-pub-1', businessStatus: 'PUBLIC' },
            { id: 's-draft-1', businessStatus: 'DRAFT' },
          ],
        ),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue(
          overrides?.recipeFindMany ?? [
            // 5 life-stage recipes under the SAME PUBLIC series s-pub-1 all using 胡萝卜 + 补剂 + 水
            ...[
              'HIGH_ACTIVITY_ADULT',
              'LOW_ACTIVITY_ADULT_OR_SENIOR',
              'PUPPY_14_WEEKS_PLUS',
              'PUPPY_UNDER_14_WEEKS',
              'REPRODUCTION',
            ].map((stage) => ({
              seriesId: 's-pub-1',
              seriesLifeStage: stage,
              updatedAt: new Date('2026-12-01T00:00:00Z'),
              items: [
                {
                  ingredientId: 'ing-carrot',
                  ingredient: { id: 'ing-carrot', name: '胡萝卜', type: 'FOOD', properties: { cfct_class: '蔬菜类及制品' } },
                  nutritionFood: { category: 'VEGETABLE', name: '胡萝卜', displayNameZh: '胡萝卜' },
                },
                {
                  ingredientId: 'ing-water',
                  ingredient: { id: 'ing-water', name: '水', type: 'FOOD', properties: {} },
                  nutritionFood: { category: 'OTHER', name: '水', displayNameZh: '水' },
                },
                {
                  ingredientId: 'ing-supp',
                  ingredient: { id: 'ing-supp', name: '碳酸钙', type: 'SUPPLEMENT', properties: {} },
                  nutritionFood: { category: 'SUPPLEMENT', name: '碳酸钙', displayNameZh: '碳酸钙' },
                },
              ],
            })),
          ],
        ),
      },
      designRecipe: {
        findMany: jest.fn().mockResolvedValue(
          overrides?.designRecipeFindMany ?? [
            {
              seriesId: 's-draft-1',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              updatedAt: new Date('2026-12-08T00:00:00Z'),
              items: [
                {
                  ingredientId: 'ing-carrot',
                  ingredient: { id: 'ing-carrot', name: '胡萝卜', type: 'FOOD', properties: { cfct_class: '蔬菜类及制品' } },
                  nutritionFood: {
                    category: 'VEGETABLE',
                    name: '胡萝卜',
                    displayNameZh: '胡萝卜',
                    mappings: [],
                  },
                },
              ],
            },
          ],
        ),
      },
      ingredient: {
        findMany: jest.fn(async ({ where }: any) => {
          // Verify FOOD filter NEVER uses procurementEnabled: true
          expect(where?.procurementEnabled).toBeUndefined();
          expect(where?.status).toBeUndefined();
          return [
            ingCarrot,
            ingPorkPriced,
            ingVenisonUnpriced,
            ingShiitakeUnpriced,
            ingChickenPendingOnly,
          ];
        }),
      },
      recipeSeriesTaxonomy: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as any;
  }

  it('deduplicates 5 life-stage recipes per series to count=1, excludes SUPPLEMENT and 水, and tracks recent draftUsedCount separately', async () => {
    const prisma = makePrisma();
    const port = new RecipeCatalogPort(prisma);

    const stats = await port.getCatalogIngredientStats();

    expect(stats.publishedSeriesCount).toBe(1);
    expect(stats.recentDraftSeriesCount).toBe(1);

    const rootVeg = stats.byCategory.find((c) => c.category11 === '根茎类蔬菜')!;
    expect(rootVeg).toBeDefined();
    expect(rootVeg.usedRanking).toEqual([
      expect.objectContaining({
        ingredientId: 'ing-carrot',
        name: '胡萝卜',
        usedCount: 1, // NOT 5!
        draftUsedCount: 1,
      }),
    ]);

    // SUPPLEMENT and 水 must NOT appear in overusedAlerts or any category ranking
    const allAlertNames = stats.overusedAlerts.map((a) => a.name);
    expect(allAlertNames).toContain('胡萝卜');
    expect(allAlertNames).not.toContain('水');
    expect(allAlertNames).not.toContain('碳酸钙');
    expect(stats.overusedAlerts[0]).toMatchObject({
      ingredientId: 'ing-carrot',
      usedCount: 1,
      draftUsedCount: 1,
      ratioPercent: 100,
    });
  });

  it('ranks Tier-1 priced FOOD candidates ahead of Tier-2 unpriced VERIFIED candidates without filtering procurementEnabled', async () => {
    const prisma = makePrisma({
      seriesFindMany: [],
      recipeFindMany: [],
      designRecipeFindMany: [],
    });
    const port = new RecipeCatalogPort(prisma);

    const stats = await port.getCatalogIngredientStats();

    const proteinCat = stats.byCategory.find((c) => c.category11 === '主蛋白')!;
    expect(proteinCat.underusedCandidates.map((c) => c.name)).toEqual([
      '猪里脊', // Tier-1: priced, procurementEnabled=false
      '鹿肉', // Tier-2: unpriced VERIFIED fallback
    ]);
    expect(proteinCat.underusedCandidates[0]).toMatchObject({
      ingredientId: 'ing-pork',
      nutritionFoodId: 'nf-pork',
      missingPurchasePrice: false,
      defaultPrepState: 'RAW',
    });
    expect(proteinCat.underusedCandidates[1]).toMatchObject({
      ingredientId: 'ing-venison',
      nutritionFoodId: 'nf-venison',
      missingPurchasePrice: true,
    });
  });

  it('falls back to Tier-2 unpriced VERIFIED candidates when a category has 0 priced candidates (Review Focus #2)', async () => {
    const prisma = makePrisma({
      seriesFindMany: [],
      recipeFindMany: [],
      designRecipeFindMany: [],
    });
    const port = new RecipeCatalogPort(prisma);

    const stats = await port.getCatalogIngredientStats();
    const mushroomCat = stats.byCategory.find((c) => c.category11 === '菌藻')!;
    expect(mushroomCat.underusedCandidates).toEqual([
      expect.objectContaining({
        ingredientId: 'ing-shiitake',
        name: '香菇',
        missingPurchasePrice: true,
      }),
    ]);
    // Unverified ingredients are never included
    const allCandidateIds = stats.byCategory.flatMap((c) =>
      c.underusedCandidates.map((u) => u.ingredientId),
    );
    expect(allCandidateIds).not.toContain(ingChickenPendingOnly.id);
  });

  it('classifies nut/seed oils without cfct_class into 油脂 instead of 坚果种子, and keeps reference-only SKU prices in Tier-2', async () => {
    const ingFlaxseedOil = {
      id: 'ing-flax-oil',
      name: '亚麻籽油',
      type: 'FOOD',
      procurementEnabled: false,
      currentPricePerPurchaseUnit: 0,
      purchaseToBaseRatio: 1,
      properties: {}, // no cfct_class
      nutritionFoodMappings: [
        {
          isPrimary: true,
          nutritionFoodId: 'nf-flax-oil',
          nutritionFood: {
            id: 'nf-flax-oil',
            name: '亚麻籽油',
            displayNameZh: '亚麻籽油',
            category: 'OIL',
            preparationState: 'RAW',
            status: 'VERIFIED',
          },
        },
      ],
      procurementSkus: [
        {
          id: 'sku-flax',
          isActive: true,
          currentPurchasePrice: null,
          referencePricePerPurchaseUnit: 35,
          referencePurchasePrice: 35,
        },
      ],
    };
    const prisma = makePrisma({
      seriesFindMany: [],
      recipeFindMany: [],
      designRecipeFindMany: [],
    });
    prisma.ingredient.findMany.mockResolvedValue([ingFlaxseedOil]);
    const port = new RecipeCatalogPort(prisma);

    const stats = await port.getCatalogIngredientStats({ includeDraftDays: Number.NaN });
    const oilCat = stats.byCategory.find((c) => c.category11 === '油脂')!;
    const nutCat = stats.byCategory.find((c) => c.category11 === '坚果种子')!;
    expect(nutCat.underusedCandidates).toEqual([]);
    expect(oilCat.underusedCandidates).toEqual([
      expect.objectContaining({
        ingredientId: 'ing-flax-oil',
        name: '亚麻籽油',
        missingPurchasePrice: true,
      }),
    ]);
  });

  it('populates peerSeriesInSameNodes via effective taxonomy when seriesId is provided and excludes ARCHIVED drafts', async () => {
    const prisma = makePrisma({
      seriesFindMany: [],
      recipeFindMany: [],
      designRecipeFindMany: [],
    });
    prisma.recipeSeriesTaxonomy.findMany = jest.fn(async ({ where }: any) => {
      if (where?.seriesId === 's-1') {
        return [
          {
            kindId: 'k-protein',
            nodeId: 'n-salmon',
            node: {
              id: 'n-salmon',
              name: '三文鱼',
              parent: { name: '鱼类' },
              kind: { id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白' },
            },
          },
        ];
      }
      return [
        {
          nodeId: 'n-cod',
          series: {
            id: 's-peer',
            name: '鳕鱼低敏',
            businessStatus: 'PUBLIC',
            requiredLifeStages: ['HIGH_ACTIVITY_ADULT'],
            targetHealthTags: [],
          },
        },
      ];
    });
    prisma.recipeSeries.findUnique = jest.fn().mockResolvedValue({
      id: 's-1',
      businessStatus: 'PUBLIC',
      releaseDraft: {
        taxonomy: [{ kindId: 'k-protein', nodeId: 'n-cod' }],
        touched: ['taxonomy'],
      },
    });
    prisma.recipeTaxonomyNode = {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'n-cod',
          name: '鳕鱼',
          parent: { name: '鱼类' },
          kind: { id: 'k-protein', code: 'MAIN_PROTEIN', name: '主蛋白' },
        },
      ]),
    };

    const port = new RecipeCatalogPort(prisma);
    const stats = await port.getCatalogIngredientStats({ seriesId: 's-1' });
    expect(stats.peerSeriesInSameNodes).toEqual([
      expect.objectContaining({
        nodeId: 'n-cod',
        peers: [expect.objectContaining({ seriesId: 's-peer', name: '鳕鱼低敏' })],
      }),
    ]);

    // Ensure designRecipe fallback excludes ARCHIVED drafts
    const prismaWithDrafts = makePrisma({
      seriesFindMany: [{ id: 's-draft-1', businessStatus: 'DRAFT' }],
      recipeFindMany: [],
    });
    await new RecipeCatalogPort(prismaWithDrafts).getCatalogIngredientStats();
    expect(prismaWithDrafts.designRecipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { not: 'ARCHIVED' },
        }),
      }),
    );
  });

  it('exposes read_catalog_ingredient_stats only to CATALOG and executes cleanly via executeTool', async () => {
    const orderFood = toolsForPhase('DESIGN', 'ORDER', 'FOOD').map(
      (t) => t.function.name,
    );
    const orderPlan = toolsForPhase('PLAN', 'ORDER').map((t) => t.function.name);
    const catalogFood = toolsForPhase('DESIGN', 'CATALOG', 'FOOD').map(
      (t) => t.function.name,
    );

    expect(orderFood).not.toContain('read_catalog_ingredient_stats');
    expect(orderPlan).not.toContain('read_catalog_ingredient_stats');
    expect(catalogFood).toContain('read_catalog_ingredient_stats');

    const getCatalogIngredientStats = jest.fn().mockResolvedValue({
      publishedSeriesCount: 1,
      recentDraftSeriesCount: 0,
      overusedAlerts: [
        {
          ingredientId: 'ing-carrot',
          name: '胡萝卜',
          category11: '根茎类蔬菜',
          usedCount: 1,
          draftUsedCount: 0,
          ratioPercent: 100,
        },
      ],
      byCategory: [],
      peerSeriesInSameNodes: [],
    });

    const outcome = await executeTool(
      'read_catalog_ingredient_stats',
      { includeDraftDays: 14 },
      {
        port: {} as any,
        catalog: { getCatalogIngredientStats } as any,
        knowledge: {} as any,
        seriesId: 'series-1',
        onAsk: jest.fn(),
      } as any,
    );

    expect(outcome.ok).toBe(true);
    expect(getCatalogIngredientStats).toHaveBeenCalledWith({
      seriesId: 'series-1',
      includeDraftDays: 14,
    });
    expect(outcome.summary).toContain('1');
  });

  it('excludes 食用盐 from overusedAlerts and excludes 姜黄粉 from 食用盐 underusedCandidates', async () => {
    const ingSalt = {
      id: 'ing-salt',
      name: '食用盐',
      type: 'FOOD',
      procurementEnabled: false,
      currentPricePerPurchaseUnit: 0.01,
      purchaseToBaseRatio: 1,
      properties: { cfct_class: '调味品类' },
      nutritionFoodMappings: [
        {
          isPrimary: true,
          nutritionFoodId: 'nf-salt',
          nutritionFood: {
            id: 'nf-salt',
            name: '食用盐',
            displayNameZh: '食用盐',
            category: 'OTHER',
            preparationState: 'RAW',
            status: 'VERIFIED',
          },
        },
      ],
    };
    const ingTurmeric = {
      id: 'ing-turmeric',
      name: '姜黄粉',
      type: 'FOOD',
      procurementEnabled: false,
      currentPricePerPurchaseUnit: 0.02,
      purchaseToBaseRatio: 1,
      properties: { cfct_class: '调味品类' },
      nutritionFoodMappings: [
        {
          isPrimary: true,
          nutritionFoodId: 'nf-turmeric',
          nutritionFood: {
            id: 'nf-turmeric',
            name: '姜黄粉',
            displayNameZh: '姜黄粉',
            category: 'OTHER',
            preparationState: 'RAW',
            status: 'VERIFIED',
          },
        },
      ],
    };

    const prisma = makePrisma({
      seriesFindMany: Array.from({ length: 25 }, (_, i) => ({
        id: `s-pub-${i}`,
        businessStatus: 'PUBLIC',
      })),
      recipeFindMany: Array.from({ length: 25 }, (_, i) => ({
        seriesId: `s-pub-${i}`,
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        items: [
          {
            ingredientId: 'ing-salt',
            ingredient: {
              id: 'ing-salt',
              name: '食用盐',
              type: 'FOOD',
              properties: { cfct_class: '调味品类' },
            },
            nutritionFood: {
              category: 'OTHER',
              name: '食用盐',
              displayNameZh: '食用盐',
            },
          },
          {
            ingredientId: 'ing-carrot',
            ingredient: {
              id: 'ing-carrot',
              name: '胡萝卜',
              type: 'FOOD',
              properties: { cfct_class: '蔬菜类及制品' },
            },
            nutritionFood: {
              category: 'VEGETABLE',
              name: '胡萝卜',
              displayNameZh: '胡萝卜',
            },
          },
        ],
      })),
      designRecipeFindMany: [],
    });
    prisma.ingredient.findMany.mockResolvedValue([ingSalt, ingTurmeric, ingCarrot]);

    const port = new RecipeCatalogPort(prisma);
    const stats = await port.getCatalogIngredientStats();
    expect(stats.overusedAlerts.some((item) => item.name === '食用盐')).toBe(false);
    expect(stats.excludedFoundationItems).toEqual([
      '食用盐（基础钠氯来源，不作为差异化避坑项）',
    ]);
    const saltGroup = stats.byCategory.find((g) => g.category11 === '食用盐');
    expect(saltGroup?.underusedCandidates.some((c) => c.name === '姜黄粉')).toBe(false);
  });

  it('includes RecipeTaxonomyNode.definition in getSeriesShelfContext and readNode/readKind/readByName', async () => {
    const prisma = {
      recipeSeriesTaxonomy: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn(async ({ where }: any) => {
          if (where?.seriesId === 'series-1') {
            return [
              {
                kindId: 'k-health',
                nodeId: 'n-tear',
                node: {
                  id: 'n-tear',
                  name: '泪痕/红胡子',
                  definition: '毛发氧化友好，卟啉分泌友好。',
                  parent: { name: '皮肤毛发' },
                  kind: { id: 'k-health', code: 'HEALTH_NEED', name: '健康需求' },
                },
              },
            ];
          }
          return [];
        }),
      },
      recipeTaxonomyNode: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'n-tear',
          name: '泪痕/红胡子',
          definition: '毛发氧化友好，卟啉分泌友好。',
          parent: { name: '皮肤毛发' },
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'n-tear',
            name: '泪痕/红胡子',
            definition: '毛发氧化友好，卟啉分泌友好。',
            parentId: 'n-skin',
            parent: { name: '皮肤毛发' },
          },
        ]),
      },
      recipeTaxonomyKind: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'k-health',
          code: 'HEALTH_NEED',
          name: '健康需求',
        }),
      },
      recipeSeries: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;
    prisma.recipeSeriesTaxonomy.groupBy = jest.fn().mockResolvedValue([]);

    const port = new RecipeCatalogPort(prisma);
    const ctx = await port.getSeriesShelfContext('series-1');
    expect(ctx.links[0].definition).toBe('毛发氧化友好，卟啉分泌友好。');

    const nodeView = await port.read({ nodeId: 'n-tear' });
    expect((nodeView as any).node.definition).toBe('毛发氧化友好，卟啉分泌友好。');

    const kindView = await port.read({ kind: 'HEALTH_NEED' });
    expect((kindView as any).nodes[0].definition).toBe('毛发氧化友好，卟啉分泌友好。');
  });
});
