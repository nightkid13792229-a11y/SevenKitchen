/**
 * 试吃装商品 · 单元测试
 *
 * 重点覆盖：
 * 1. 仅允许公开食谱入组（PRIVATE_CUSTOM / DRAFT 一律拒绝）
 * 2. 全系统锁定 1 袋 × 100g 规格（无论调用方传什么 bagsPerRecipe / packSpecG）
 * 3. recipeSnapshot 捕获 coverImageUrl 与 mainIngredientsSummary
 * 4. 顾客端列表与详情绝不暴露 unitListPrice、availableSets、soldOut，仅返回预计发货日
 * 5. 零库存可照常报价下单（不再抛售罄异常），保留 10 套内部防误触上限
 */
import { ConflictException } from '@nestjs/common';
import { TastingPackService } from '../../../src/application/tasting-pack/tasting-pack.service';

function buildPrismaMock() {
  return {
    tastingPack: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    tastingPackItem: { deleteMany: jest.fn(), createMany: jest.fn() },
    tastingPackStockBatch: { count: jest.fn().mockResolvedValue(0) },
    ingredient: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'ing-1', name: '鸡胸肉', type: 'FOOD' },
        { id: 'ing-2', name: '三文鱼', type: 'FOOD' },
        { id: 'ing-3', name: '碳酸钙', type: 'SUPPLEMENT' },
      ]),
    },
    $transaction: jest.fn(),
  };
}

function buildConfigServiceMock(overrides: Record<string, any> = {}) {
  return {
    getConfig: jest.fn().mockResolvedValue({
      enabled: true,
      targetMargin: 0.25,
      priceRoundingMode: 'CEIL_TO_1',
      dailyCutoffTime: '18:00',
      autoProduceBags: 40,
      shelfLifeMonths: 6,
      updatedAt: null,
      ...overrides,
    }),
  };
}

function buildRecipe(overrides: Record<string, any> = {}) {
  return {
    id: 'pk-1',
    recipeId: 'recipe-1',
    name: '小米鳕鱼鸡胸',
    version: 3,
    coverImageUrl: 'https://cdn.example.com/a-16x9.jpg',
    sellingPoint: '好吸收',
    energyDensityKcalPerKg: 1250,
    nutritionStandard: 'AAFCO 成犬维持',
    items: [
      { ingredientId: 'ing-1', ratioPercent: 55 },
      { ingredientId: 'ing-2', ratioPercent: 30 },
      { ingredientId: 'ing-3', ratioPercent: null },
    ],
    ...overrides,
  };
}

function buildService(params: {
  prisma?: any;
  recipes?: Record<string, any>;
  pricing?: any;
  snapshotRepo?: any;
  shippingEstimator?: any;
  config?: Record<string, any>;
} = {}) {
  const prisma = params.prisma ?? buildPrismaMock();
  const recipes = params.recipes ?? { 'recipe-1': buildRecipe() };
  const recipeRepository = {
    findLatestPublicById: jest.fn(async (id: string) => recipes[id] ?? null),
  };
  const pricingService =
    params.pricing ??
    ({
      quote: jest.fn().mockResolvedValue({
        unitPrice: 68,
        unitCost: 51,
        unitProfit: 17,
        actualMarginRate: 0.25,
        rawUnitPrice: 68,
        targetMargin: 0.25,
        priceRoundingMode: 'CEIL_TO_1',
        sets: 1,
        amountProduct: 68,
        amountShipping: 18,
        amountTotal: 86,
        totalNetFoodWeightG: 500,
        totalPacks: 5,
        totalWeightWithPackagingG: 900,
        perRecipe: [],
        costBreakdown: {
          costIngredients: 35,
          costPackaging: 8,
          costLabor: 6,
          costOverhead: 2,
          totalProductCost: 51,
        },
      }),
    } as any);

  const snapshotRepo =
    params.snapshotRepo ??
    ({
      create: jest.fn().mockImplementation(async ({ requestParams, pricingResult }: any) => ({
        id: 'snapshot-1',
        requestParams,
        pricingResult,
      })),
    } as any);

  const shippingEstimator =
    params.shippingEstimator ??
    ({
      computeSmartShippingEstimate: jest.fn().mockResolvedValue({
        estimatedShippingDate: '2026-12-15',
        isShipsToday: true,
        hasStockShortfall: false,
        targetProductionDate: null,
      }),
    } as any);

  const configService = params.config
    ? { getConfig: jest.fn().mockResolvedValue(params.config) }
    : buildConfigServiceMock();

  const service = new TastingPackService(
    prisma as any,
    configService as any,
    pricingService,
    recipeRepository as any,
    snapshotRepo,
    shippingEstimator,
  );

  return {
    service,
    prisma,
    recipeRepository,
    pricingService,
    snapshotRepo,
    shippingEstimator,
  };
}

describe('试吃装商品 · 组货与固定 100g 规格护栏', () => {
  it('create() 始终固化 bagsPerRecipe=1 且 packSpecG=100，并捕获 coverImageUrl 与 mainIngredientsSummary', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPack.create.mockImplementation(({ data }: any) => ({
      id: 'pack-1',
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
      items: (data.items?.create ?? []).map((item: any, index: number) => ({
        id: `item-${index}`,
        ...item,
      })),
    }));

    const { service } = buildService({ prisma });

    const pack = await service.create({
      name: '成犬经典试吃装',
      // 即使调用方传旧规格 2 袋 × 80g，也必须强制锁定为 1 袋 × 100g
      bagsPerRecipe: 2,
      packSpecG: 80,
      items: [{ recipeId: 'recipe-1' }],
    });

    const createData = prisma.tastingPack.create.mock.calls[0][0].data;
    expect(createData.bagsPerRecipe).toBe(1);
    expect(createData.packSpecG).toBe(100);
    expect(pack.bagsPerRecipe).toBe(1);
    expect(pack.packSpecG).toBe(100);
    expect(pack.totalPacks).toBe(1);
    expect(pack.totalNetWeightG).toBe(100);
    expect(pack.items[0].coverImageUrl).toBe('https://cdn.example.com/a-16x9.jpg');
    expect(pack.items[0].mainIngredientsSummary).toContain('鸡胸肉');
    expect(pack.items[0].mainIngredientsSummary).toContain('三文鱼');
    expect(pack.items[0].mainIngredientsSummary).not.toContain('碳酸钙');
  });

  it('没有已公开版本的食谱（私有定制或草稿）不能组进对外售卖的试吃装', async () => {
    const { service } = buildService({
      recipes: { 'recipe-1': buildRecipe() },
    });

    await expect(
      service.create({
        name: '尝鲜装',
        items: [{ recipeId: 'recipe-1' }, { recipeId: 'recipe-private' }],
      }),
    ).rejects.toThrow('没有已公开的版本，不能组进对外售卖的试吃装');
  });

  it('同一道菜不能重复配置，且需 1~12 道菜', async () => {
    const { service } = buildService({});

    await expect(
      service.create({
        name: '尝鲜装',
        items: [{ recipeId: 'recipe-1' }, { recipeId: 'recipe-1' }],
      }),
    ).rejects.toThrow('同一道菜不能重复配置');

    await expect(
      service.create({ name: '尝鲜装', items: [] }),
    ).rejects.toThrow('至少要配一道菜');
  });

  it('有历史库存记录的商品不能删除，只能下架', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackStockBatch.count.mockResolvedValue(3);
    const { service } = buildService({ prisma });

    await expect(service.remove('pack-1')).rejects.toThrow(ConflictException);
  });
});

describe('试吃装商品 · 顾客端极简视图与零库存照常下单', () => {
  function activePackRow() {
    return {
      id: 'pack-1',
      code: 'TPABC123',
      name: '成犬经典 5 味试吃装',
      subtitle: '一次尝 5 种食谱',
      coverImageUrl: 'https://cdn.example.com/pack-16x9.jpg',
      detailImages: null,
      status: 'ACTIVE',
      bagsPerRecipe: 1,
      packSpecG: 100,
      manualPrice: null,
      maxSetsOverride: null,
      sortOrder: 0,
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
      items: [
        {
          id: 'item-1',
          recipeId: 'recipe-1',
          sortOrder: 0,
          recipeSnapshot: {
            name: '小米鳕鱼鸡胸',
            coverImageUrl: 'https://cdn.example.com/a-16x9.jpg',
            sellingPoint: '好吸收',
            mainIngredientsSummary: '鸡胸肉、三文鱼',
          },
        },
      ],
    };
  }

  it('listShelf() 和 getShelfItem() 透出配置中的 shelfLifeMonths，不暴露 unitListPrice、availableSets、soldOut', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPack.findMany.mockResolvedValue([activePackRow()]);
    prisma.tastingPack.findFirst.mockResolvedValue(activePackRow());
    const { service } = buildService({
      prisma,
      config: {
        enabled: true,
        targetMargin: 0.25,
        priceRoundingMode: 'CEIL_TO_1',
        dailyCutoffTime: '18:00',
        autoProduceBags: 40,
        shelfLifeMonths: 9,
        updatedAt: null,
      },
    });

    const list = await service.listShelf();
    const detail = await service.getShelfItem('TPABC123');

    for (const view of [list[0], detail]) {
      expect(view.unitPrice).toBe(68);
      expect(view.estimatedShippingDate).toBe('2026-12-15');
      expect(view.isShipsToday).toBe(true);
      expect(view.maxSetsPerOrder).toBe(10);
      expect(view.shelfLifeMonths).toBe(9);
      expect((view as any).unitListPrice).toBeUndefined();
      expect((view as any).availableSets).toBeUndefined();
      expect((view as any).soldOut).toBeUndefined();
    }
  });

  it('即使缺货（hasStockShortfall=true）也能照常生成购买报价快照，仅按内部 10 套上限防误触', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPack.findFirst.mockResolvedValue(activePackRow());
    prisma.tastingPack.findUnique.mockResolvedValue(activePackRow());
    const shippingEstimator = {
      computeSmartShippingEstimate: jest.fn().mockResolvedValue({
        estimatedShippingDate: '2026-12-17',
        isShipsToday: false,
        hasStockShortfall: true,
        targetProductionDate: new Date('2026-12-16T00:00:00.000Z'),
      }),
    };

    const { service, snapshotRepo } = buildService({
      prisma,
      shippingEstimator,
    });

    const quote = await service.createPurchaseQuote({
      idOrCode: 'TPABC123',
      sets: 2,
      addressId: 'addr-1',
      customerId: 'customer-1',
    });

    expect(quote.snapshotId).toBe('snapshot-1');
    expect(quote.estimatedShippingDate).toBe('2026-12-17');
    expect(quote.isShipsToday).toBe(false);
    expect((quote as any).unitListPrice).toBeUndefined();
    expect((quote as any).availableSets).toBeUndefined();

    const snapshotArg = snapshotRepo.create.mock.calls[0][0];
    expect(snapshotArg.pricingResult.estimatedShippingDate).toBe('2026-12-17');
    expect(snapshotArg.pricingResult.isShipsToday).toBe(false);

    // 超过 10 套内部防误触上限必须拦住
    await expect(
      service.assertPurchasable({ tastingPackId: 'pack-1', sets: 11 }),
    ).rejects.toThrow('单次最多购买 10 套');
  });
});
