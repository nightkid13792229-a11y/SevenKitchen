/**
 * 食谱橱窗筛选升级 · 回归与契约测试（2026-12-30）
 */

import { RecipesController } from '../recipes.controller';
import { PrismaRecipeRepository } from '../../../infrastructure/repositories/prisma-recipe.repository';

const TAG_MEAT = 'tag-meat';
const TAG_BEEF = 'tag-beef';
const TAG_DUCK = 'tag-duck';
const TAG_PORK = 'tag-pork';
const TAG_ORGAN = 'tag-organ';
const TAG_SEAFOOD = 'tag-seafood';
const TAG_FISH = 'tag-fish';
const TAG_SHELLFISH = 'tag-shellfish';
const TAG_TUBER = 'tag-tuber';
const TAG_MUSHROOM = 'tag-mushroom';
const TAG_BEAN = 'tag-bean';
const TAG_SUPP_VIT = 'tag-supp-vit';

const NEED_DIGEST = 'need-digest';
const NEED_PALATABLE = 'need-palatable';
const NEED_LOWFAT = 'need-lowfat';
const NEED_PICKY = 'need-picky';
const NEED_SINGLE = 'need-single';

const ALL_INGREDIENT_TAGS = [
  { id: TAG_MEAT, name: '肉类', parentId: null },
  { id: TAG_BEEF, name: '牛肉', parentId: TAG_MEAT },
  { id: TAG_DUCK, name: '鸭肉', parentId: TAG_MEAT },
  { id: TAG_PORK, name: '猪肉', parentId: TAG_MEAT },
  { id: TAG_ORGAN, name: '内脏', parentId: null },
  { id: TAG_SEAFOOD, name: '水产', parentId: null },
  { id: TAG_FISH, name: '鱼', parentId: TAG_SEAFOOD },
  { id: TAG_SHELLFISH, name: '贝甲', parentId: TAG_SEAFOOD },
  { id: TAG_TUBER, name: '薯类', parentId: null },
  { id: TAG_MUSHROOM, name: '菌藻', parentId: null },
  { id: TAG_BEAN, name: '豆类', parentId: null },
  { id: TAG_SUPP_VIT, name: '维生素', parentId: null },
];

const ALL_HEALTH_TAGS = [
  { id: NEED_DIGEST, name: '易消化', parentId: null },
  { id: NEED_PALATABLE, name: '适口性优先', parentId: null },
  { id: NEED_LOWFAT, name: '低脂', parentId: null },
  { id: NEED_PICKY, name: '挑食友好', parentId: null },
  { id: NEED_SINGLE, name: '单一动物蛋白', parentId: null },
];

function makeFoodItem(
  ingredientId: string,
  name: string,
  tagIds: string[],
  ratioPercent = 20,
) {
  return {
    id: `item-${ingredientId}`,
    ingredientId,
    ratioPercent,
    sortOrder: 1,
    ingredient: {
      id: ingredientId,
      name,
      type: 'FOOD',
      properties: {},
      tags: tagIds.map((tagId) => ({ tagId })),
    },
  };
}

function makeSuppItem(ingredientId: string, name: string, tagIds: string[]) {
  return {
    id: `item-${ingredientId}`,
    ingredientId,
    ratioPercent: 1,
    sortOrder: 99,
    ingredient: {
      id: ingredientId,
      name,
      type: 'SUPPLEMENT',
      properties: {},
      tags: tagIds.map((tagId) => ({ tagId })),
    },
  };
}

function buildMockDataset() {
  // Series 1: 小米山药猪肉 (2 stages: adult + puppy, adult has 山药 + 猪里脊 + 维生素补剂)
  const s1Adult = {
    id: 'row-s1-adult',
    recipeId: 'r-s1-adult',
    version: 1,
    name: '小米山药猪肉',
    status: 'PUBLIC',
    isCustomRecipe: false,
    energyDensityKcalPerKg: 1200,
    productionLossRate: 1.07,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    seriesId: 'series-1',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    createdAt: new Date('2026-10-01T00:00:00Z'),
    viewCount: 300,
    favoriteCount: 25,
    diyGenCount: 5,
    sellingPoint: '温和好吸收',
    series: {
      createdAt: new Date('2026-10-01T00:00:00Z'),
      coverBadges: [{ healthTag: { name: '低脂' } }],
    },
    healthTagAssignments: [
      { healthTagId: NEED_LOWFAT, healthTag: { id: NEED_LOWFAT, name: '低脂' } },
      { healthTagId: NEED_DIGEST, healthTag: { id: NEED_DIGEST, name: '易消化' } },
    ],
    items: [
      makeFoodItem('ing-pork', '猪里脊', [TAG_PORK], 50),
      makeFoodItem('ing-yam', '山药', [TAG_TUBER], 20),
      makeFoodItem('ing-oyster', '生蚝', [TAG_SHELLFISH], 5),
      makeSuppItem('ing-vit-e', '维生素E', [TAG_SUPP_VIT]),
    ],
  };

  const s1Puppy = {
    ...s1Adult,
    id: 'row-s1-puppy',
    recipeId: 'r-s1-puppy',
    applicableLifeStages: ['PUPPY_UNDER_14_WEEKS'],
    seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
    viewCount: 100,
    favoriteCount: 5,
    items: [
      makeFoodItem('ing-pork', '猪里脊', [TAG_PORK], 55),
      makeFoodItem('ing-oyster', '生蚝', [TAG_SHELLFISH], 5),
      makeSuppItem('ing-vit-e', '维生素E', [TAG_SUPP_VIT]),
    ],
  };

  // Series 2: 燕麦牛肝牛肉 (has 牛霖 + 牛肝 + 牛心 + 三文鱼)
  const s2Adult = {
    id: 'row-s2-adult',
    recipeId: 'r-s2-adult',
    version: 1,
    name: '燕麦芦笋牛肉',
    status: 'PUBLIC',
    isCustomRecipe: false,
    energyDensityKcalPerKg: 1350,
    productionLossRate: 1.07,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    seriesId: 'series-2',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    createdAt: new Date('2026-10-05T00:00:00Z'),
    viewCount: 800,
    favoriteCount: 10,
    diyGenCount: 2,
    sellingPoint: '鲜香浓郁',
    series: {
      createdAt: new Date('2026-10-05T00:00:00Z'),
      coverBadges: [{ healthTag: { name: '挑食友好' } }],
    },
    healthTagAssignments: [
      { healthTagId: NEED_PICKY, healthTag: { id: NEED_PICKY, name: '挑食友好' } },
      {
        healthTagId: NEED_PALATABLE,
        healthTag: { id: NEED_PALATABLE, name: '适口性优先' },
      },
    ],
    items: [
      makeFoodItem('ing-beef', '牛霖', [TAG_BEEF], 45),
      makeFoodItem('ing-beef-liver', '牛肝', [TAG_BEEF, TAG_ORGAN], 8),
      makeFoodItem('ing-beef-heart', '牛心', [TAG_BEEF, TAG_ORGAN], 8),
      makeFoodItem('ing-salmon', '三文鱼', [TAG_FISH], 10),
      makeFoodItem('ing-morel', '羊肚菌', [TAG_MUSHROOM], 4),
    ],
  };

  // Series 3 旧版 v1（已被 v2 取代，曾含牛霖与红小豆，但仍标记为 PUBLIC —— 必须被版本去重过滤掉，不得产生幽灵食材）
  const s3AdultOldV1 = {
    id: 'row-s3-adult-v1',
    recipeId: 'r-s3-adult',
    version: 1,
    name: '萝卜绿豆猪里脊',
    status: 'PUBLIC',
    isCustomRecipe: false,
    energyDensityKcalPerKg: 1280,
    productionLossRate: 1.07,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    seriesId: 'series-3',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    createdAt: new Date('2026-10-08T00:00:00Z'),
    viewCount: 100,
    favoriteCount: 5,
    diyGenCount: 1,
    sellingPoint: '老版本',
    series: {
      createdAt: new Date('2026-10-08T00:00:00Z'),
      coverBadges: [],
    },
    healthTagAssignments: [],
    items: [
      makeFoodItem('ing-beef', '牛霖', [TAG_BEEF], 40),
      makeFoodItem('ing-red-bean', '红小豆', [TAG_BEAN], 10),
    ],
  };

  // Series 3: 猪肉辅鸭胸 (最新 v2：main protein = 猪肉, secondary muscle = 鸭胸, organ = 鸭肝)
  const s3Adult = {
    id: 'row-s3-adult',
    recipeId: 'r-s3-adult',
    version: 2,
    name: '萝卜绿豆猪里脊',
    status: 'PUBLIC',
    isCustomRecipe: false,
    energyDensityKcalPerKg: 1280,
    productionLossRate: 1.07,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    seriesId: 'series-3',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    createdAt: new Date('2026-10-10T00:00:00Z'),
    viewCount: 500,
    favoriteCount: 40,
    diyGenCount: 8,
    sellingPoint: '双肉适口',
    series: {
      createdAt: new Date('2026-10-10T00:00:00Z'),
      coverBadges: [{ healthTag: { name: '单一动物蛋白' } }],
    },
    healthTagAssignments: [
      {
        healthTagId: NEED_SINGLE,
        healthTag: { id: NEED_SINGLE, name: '单一动物蛋白' },
      },
    ],
    items: [
      makeFoodItem('ing-pork', '猪里脊', [TAG_PORK], 40),
      makeFoodItem('ing-duck-breast', '鸭胸', [TAG_DUCK], 20),
      makeFoodItem('ing-duck-liver', '鸭肝', [TAG_DUCK, TAG_ORGAN], 5),
      makeFoodItem('ing-blueberry', '蓝莓', [], 2),
    ],
  };

  // Series 4: 只有鸭肝没有鸭胸（验证 positive meat:鸭肉 不会误把只含鸭肝的菜算成含鸭肉）
  const s4Adult = {
    id: 'row-s4-adult',
    recipeId: 'r-s4-adult',
    version: 1,
    name: '南瓜红薯牛肉',
    status: 'PUBLIC',
    isCustomRecipe: false,
    energyDensityKcalPerKg: 1220,
    productionLossRate: 1.07,
    applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
    seriesId: 'series-4',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    createdAt: new Date('2026-10-12T00:00:00Z'),
    viewCount: 200,
    favoriteCount: 15,
    diyGenCount: 1,
    sellingPoint: null,
    series: {
      createdAt: new Date('2026-10-12T00:00:00Z'),
      coverBadges: [],
    },
    healthTagAssignments: [],
    items: [
      makeFoodItem('ing-beef', '牛霖', [TAG_BEEF], 50),
      makeFoodItem('ing-duck-liver', '鸭肝', [TAG_DUCK, TAG_ORGAN], 6),
    ],
  };

  return [s1Adult, s1Puppy, s2Adult, s3AdultOldV1, s3Adult, s4Adult];
}

function createHarness() {
  const dataset = buildMockDataset();
  const prisma: any = {
    recipe: {
      findMany: jest.fn().mockImplementation(async ({ where }: any = {}) => {
        if (where?.seriesId && typeof where.seriesId === 'string') {
          return dataset.filter((r) => r.seriesId === where.seriesId);
        }
        if (Array.isArray(where?.OR)) {
          const targetIds = where.OR.flatMap((c: any) => [
            c.seriesId,
            c.recipeId,
          ]).filter(Boolean);
          if (targetIds.length > 0) {
            return dataset.filter(
              (r) =>
                targetIds.includes(r.seriesId) ||
                targetIds.includes(r.recipeId),
            );
          }
        }
        return dataset;
      }),
      findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
        const hit = dataset.find((r) => r.recipeId === where?.recipeId);
        return hit ? { seriesId: hit.seriesId } : null;
      }),
    },
    recipeHealthTag: {
      findMany: jest.fn().mockResolvedValue(ALL_HEALTH_TAGS),
    },
    ingredientTag: {
      findMany: jest.fn().mockResolvedValue(ALL_INGREDIENT_TAGS),
    },
    ingredient: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    recipeTaxonomyKind: {
      findUnique: jest.fn().mockResolvedValue({ id: 'kind-main-protein' }),
    },
    recipeSeriesTaxonomy: {
      findMany: jest.fn().mockResolvedValue([
        { seriesId: 'series-1', node: { id: 'node-pork', name: '猪', status: 'ACTIVE' } },
        { seriesId: 'series-2', node: { id: 'node-beef', name: '牛', status: 'ACTIVE' } },
        { seriesId: 'series-3', node: { id: 'node-pork', name: '猪', status: 'ACTIVE' } },
        { seriesId: 'series-4', node: { id: 'node-beef', name: '牛', status: 'ACTIVE' } },
      ]),
    },
  };

  const priceByRecipeId: Record<string, number> = {
    'r-s1-adult': 13.14,
    'r-s1-puppy': 14.0,
    'r-s2-adult': 18.57,
    'r-s3-adult': 14.8,
    'r-s4-adult': 11.2,
  };
  const orderService: any = {
    computeRecipeReferencePrice: jest.fn().mockImplementation(async (recipeId: string) => ({
      pricePer100g: priceByRecipeId[recipeId] ?? 15.0,
    })),
  };

  const repo = new PrismaRecipeRepository(prisma);
  const controller = new RecipesController(
    repo,
    {} as any,
    prisma,
    { verifyToken: jest.fn() } as any,
    orderService,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );

  return { repo, controller, prisma, orderService };
}

describe('食谱橱窗筛选升级 · 后端契约测试', () => {
  it('getFilterOptions: 剔除补剂标签、按真实系列数返回 total、补齐 5 个特性、返回肉类/水产与双层避开树', async () => {
    const { repo } = createHarness();
    const options = await repo.getFilterOptions();

    // 4 个系列（不是 5 行 stage）
    expect(options.total).toBe(4);

    // 补剂标签「维生素」不再泄漏进 avoid / avoidGroups
    expect(options.avoid.some((t) => t.label === '维生素')).toBe(false);
    expect(options.avoidGroups.some((g) => g.rawLabel === '维生素')).toBe(false);

    // 全部 5 个合规特性齐全
    expect(options.needs.map((n) => n.label)).toEqual([
      '低脂',
      '易消化',
      '适口性优先',
      '挑食友好',
      '单一蛋白',
    ]);

    // 肉类/水产：鸭肉=1（只算含鸭胸的 series-3，不误算只含鸭肝的 series-4），含水产三文鱼/生蚝
    const duckOpt = options.proteinOptions.find((p) => p.value === 'meat:鸭肉');
    expect(duckOpt?.count).toBe(1);
    const salmonOpt = options.proteinOptions.find((p) => p.value === 'seafood:三文鱼');
    expect(salmonOpt?.count).toBe(1);
    const shellOpt = options.proteinOptions.find((p) => p.value === 'seafood:shellfish');
    expect(shellOpt?.count).toBe(1);

    // 双层避开树：肉类含「牛肉(含内脏)」；内脏单列牛肝/牛心/鸭肝，且牛肝带牛肉 tagId 便于前端识别覆盖态
    const meatGroup = options.avoidGroups.find((g) => g.rawLabel === '肉类');
    expect(meatGroup?.disabled).toBe(true); // 4/4 全含肉类 -> 防排空生效！
    expect(meatGroup?.species.find((s) => s.rawLabel === '牛肉')?.label).toBe('牛肉(含内脏)');
    expect(meatGroup?.items.some((i) => i.name === '牛肝')).toBe(false);

    const organGroup = options.avoidGroups.find((g) => g.rawLabel === '内脏');
    const beefLiver = organGroup?.items.find((i) => i.name === '牛肝');
    expect(beefLiver?.count).toBe(1);
    expect(beefLiver?.tagIds).toContain(TAG_BEEF);
    expect(beefLiver?.tagIds).toContain(TAG_ORGAN);

    // P0-1 回归：羊肚菌必须归在「菌藻」，绝不能因为字面含「羊肚」误分进「内脏」
    expect(organGroup?.items.some((i) => i.name === '羊肚菌')).toBe(false);
    const mushroomGroup = options.avoidGroups.find((g) => g.rawLabel === '菌藻');
    expect(mushroomGroup?.items.some((i) => i.name === '羊肚菌')).toBe(true);

    // P0-2 回归：s3 被取代的旧版 v1 里的「红小豆」和「牛霖」绝不泄漏进筛选项
    expect(options.avoidGroups.some((g) => g.rawLabel === '豆类')).toBe(false);
    const beefOpt = options.proteinOptions.find((p) => p.value === 'meat:牛肉');
    expect(beefOpt?.count).toBe(2); // 仅 s2 和 s4，不误算 s3 的旧版 v1
  });

  it('P0-2 回归: 历史已淘汰旧版本的幽灵食材（红小豆/牛霖）绝不参与搜索、肉类筛选或避开排除', async () => {
    const { repo } = createHarness();

    const searchRedBean = await repo.findPublicRecipesPaginated({ search: '红小豆' });
    expect(searchRedBean.total).toBe(0);

    const beefRes = await repo.findPublicRecipesPaginated({ proteinKeys: ['meat:牛肉'] });
    expect(beefRes.data.map((r) => r.seriesId)).not.toContain('series-3');

    const avoidRedBean = await repo.findPublicRecipesPaginated({
      excludeIngredients: ['ing-red-bean'],
    });
    expect(avoidRedBean.data.map((r) => r.seriesId)).toContain('series-3');
  });

  it('findPublicRecipesPaginated: 单品避开（excludeIngredients）按系列全阶段安全排除，指定生命阶段时仅核验目标阶段', async () => {
    const { repo } = createHarness();

    // 未指定生命阶段：series-1 成犬含山药，幼犬不含山药 -> 整道 series-1 必须被排除
    const allStageRes = await repo.findPublicRecipesPaginated({
      excludeIngredients: ['ing-yam'],
      page: 1,
      pageSize: 10,
    });
    expect(allStageRes.data.map((r) => r.seriesId)).not.toContain('series-1');

    // 指定幼犬阶段：series-1 幼犬版确实不含山药 -> 允许展示
    const puppyRes = await repo.findPublicRecipesPaginated({
      lifeStages: ['PUPPY_UNDER_14_WEEKS'],
      excludeIngredients: ['ing-yam'],
      page: 1,
      pageSize: 10,
    });
    expect(puppyRes.data.map((r) => r.seriesId)).toContain('series-1');
  });

  it('findPublicRecipesPaginated: proteinKeys 含鸭肉只命中鸭胸、不误命中鸭肝；search 命中蓝莓并返回 matchedIngredients', async () => {
    const { repo } = createHarness();

    const duckRes = await repo.findPublicRecipesPaginated({
      proteinKeys: ['meat:鸭肉'],
      page: 1,
      pageSize: 10,
    });
    expect(duckRes.data.map((r) => r.seriesId)).toEqual(['series-3']);
    expect(duckRes.data[0].matchedIngredients).toContain('鸭胸');

    const searchRes = await repo.findPublicRecipesPaginated({
      search: '蓝莓',
      page: 1,
      pageSize: 10,
    });
    expect(searchRes.data.map((r) => r.seriesId)).toEqual(['series-3']);
    expect(searchRes.data[0].matchedIngredients).toContain('蓝莓');
  });

  it('findPublicRecipesPaginated: views 与 favs 按系列全阶段汇总热度排序', async () => {
    const { repo } = createHarness();

    const byViews = await repo.findPublicRecipesPaginated({ sortBy: 'views' });
    // s2(800) > s3(500) > s1(300+100=400) > s4(200)
    expect(byViews.data.map((r) => r.seriesId)).toEqual([
      'series-2',
      'series-3',
      'series-1',
      'series-4',
    ]);

    const byFavs = await repo.findPublicRecipesPaginated({ sortBy: 'favs' });
    // s3(40) > s1(25+5=30) > s4(15) > s2(10)
    expect(byFavs.data.map((r) => r.seriesId)).toEqual([
      'series-3',
      'series-1',
      'series-4',
      'series-2',
    ]);
  });

  it('RecipesController.listRecipes: price_asc / price_desc 排序准确且复用 5 分钟参考价短缓存', async () => {
    const { controller, orderService } = createHarness();

    const asc = await controller.listRecipes(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'price_asc',
      '1',
      '10',
    );
    expect(asc.data.data.map((r: any) => r.id)).toEqual([
      'r-s4-adult', // 11.2
      'r-s1-adult', // 13.14
      'r-s3-adult', // 14.8
      'r-s2-adult', // 18.57
    ]);
    expect(asc.data.data[0].referencePricePer100g).toBe(11.2);

    const callsAfterFirstSort = orderService.computeRecipeReferencePrice.mock.calls.length;
    expect(callsAfterFirstSort).toBeGreaterThan(0);

    // 紧接着按 price_desc 排序：应全部命中内存短缓存，不再触发新的参考价计算
    const desc = await controller.listRecipes(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'price_desc',
      '1',
      '10',
    );
    expect(desc.data.data.map((r: any) => r.id)).toEqual([
      'r-s2-adult',
      'r-s3-adult',
      'r-s1-adult',
      'r-s4-adult',
    ]);
    expect(orderService.computeRecipeReferencePrice.mock.calls.length).toBe(
      callsAfterFirstSort,
    );
  });

  it('findPublicRecipesPaginated: favs 按系列真实独立收藏家长去重，且涵盖旧版本/草稿版本上的收藏记录', async () => {
    const dataset = [
      {
        id: 'row-a-adult-v2',
        recipeId: 'r-a-adult',
        version: 2,
        name: '食谱A',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        seriesId: 'series-a',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        createdAt: new Date('2026-10-05T00:00:00Z'),
        viewCount: 100,
        favoriteCount: 9, // 历史脏值，不应压过真实明细
        diyGenCount: 0,
        series: { createdAt: new Date('2026-10-05T00:00:00Z'), coverBadges: [] },
        healthTagAssignments: [],
        items: [],
      },
      {
        id: 'row-a-puppy-v1',
        recipeId: 'r-a-puppy',
        version: 1,
        name: '食谱A',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['PUPPY_UNDER_14_WEEKS'],
        seriesId: 'series-a',
        seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
        createdAt: new Date('2026-10-05T00:00:00Z'),
        viewCount: 20,
        favoriteCount: 3, // 历史脏值
        diyGenCount: 0,
        series: { createdAt: new Date('2026-10-05T00:00:00Z'), coverBadges: [] },
        healthTagAssignments: [],
        items: [],
      },
      {
        id: 'row-b-adult-v1',
        recipeId: 'r-b-adult',
        version: 1,
        name: '食谱B',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        seriesId: 'series-b',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        createdAt: new Date('2026-10-01T00:00:00Z'),
        viewCount: 100,
        favoriteCount: 2,
        diyGenCount: 0,
        series: { createdAt: new Date('2026-10-01T00:00:00Z'), coverBadges: [] },
        healthTagAssignments: [],
        items: [],
      },
      {
        id: 'row-b-adult-v2',
        recipeId: 'r-b-adult',
        version: 2,
        name: '食谱B',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        seriesId: 'series-b',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        createdAt: new Date('2026-10-06T00:00:00Z'),
        viewCount: 110,
        favoriteCount: 1,
        diyGenCount: 0,
        series: { createdAt: new Date('2026-10-01T00:00:00Z'), coverBadges: [] },
        healthTagAssignments: [],
        items: [],
      },
    ];
    // 所有版本（含草稿版本 row-b-adult-v3-draft）
    const allVersions = [
      ...dataset.map((r) => ({ id: r.id, recipeId: r.recipeId })),
      { id: 'row-b-adult-v3-draft', recipeId: 'r-b-adult' },
    ];
    // 真实收藏明细：
    // - series-a：u1 同时收藏了成犬和幼犬（应去重计 1 人），u2 收藏了成犬 -> 共 2 人
    // - series-b：u3/u4 留在旧版 v1，u5 在 v3 草稿 -> 共 3 人
    const favoriteRows = [
      { userId: 'u1', recipeId: 'row-a-adult-v2' },
      { userId: 'u1', recipeId: 'row-a-puppy-v1' },
      { userId: 'u2', recipeId: 'row-a-adult-v2' },
      { userId: 'u3', recipeId: 'row-b-adult-v1' },
      { userId: 'u4', recipeId: 'row-b-adult-v1' },
      { userId: 'u5', recipeId: 'row-b-adult-v3-draft' },
    ];

    const prisma: any = {
      recipe: {
        findMany: jest.fn().mockImplementation(async ({ select }: any = {}) => {
          if (select?.id && select?.recipeId) {
            return allVersions;
          }
          return dataset;
        }),
      },
      favoriteRecipe: {
        findMany: jest.fn().mockResolvedValue(favoriteRows),
      },
    };

    const repo = new PrismaRecipeRepository(prisma);
    const byFavs = await repo.findPublicRecipesPaginated({ sortBy: 'favs' });

    expect(byFavs.data.map((r) => r.seriesId)).toEqual(['series-b', 'series-a']);
    expect(byFavs.data.map((r) => r.favoriteCount)).toEqual([3, 2]);
  });

  it('RecipesController.trackRecipeView: 存在未发布草稿修订版时，走真实 DRAFT 回退路径并把浏览量累加在最新已公开版本上', async () => {
    const publicV1 = {
      id: 'row-v1-public',
      recipeId: 'r-view-test',
      version: 1,
      status: 'PUBLIC',
    };
    const draftV2 = {
      id: 'row-v2-draft',
      recipeId: 'r-view-test',
      version: 2,
      status: 'DRAFT',
    };
    const allRows = [draftV2, publicV1];
    const updateMock = jest.fn().mockResolvedValue({});
    const prisma: any = {
      recipe: {
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
          return (
            allRows.find(
              (r) =>
                r.recipeId === where?.recipeId &&
                (!where?.status || r.status === where.status),
            ) ?? null
          );
        }),
        update: updateMock,
      },
    };
    // 模拟真实运行时：findById 返回最新版本(DRAFT v2)，getAccessibleRecipe 再经 findLatestPublishedRecipe + findByIdAndVersion 回退到 PUBLIC v1
    const repo: any = {
      findById: jest.fn().mockResolvedValue({
        id: 'r-view-test',
        version: 2,
        status: 'DRAFT',
      }),
      findByIdAndVersion: jest.fn().mockResolvedValue({
        id: 'r-view-test',
        version: 1,
        status: 'PUBLIC',
      }),
    };
    const controller = new RecipesController(
      repo,
      {} as any,
      prisma,
      { verifyToken: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await controller.trackRecipeView('r-view-test');

    expect(repo.findByIdAndVersion).toHaveBeenCalledWith('r-view-test', 1);
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'row-v1-public' },
      data: { viewCount: { increment: 1 } },
    });
  });

  it('findPublicRecipesPaginated: 真实收藏明细为 0 时覆盖历史脏正值，且独立食谱(seriesId=null)与 SQL 聚合按需只查当页', async () => {
    const dataset = [
      {
        id: 'row-standalone-v1',
        recipeId: 'r-standalone',
        version: 1,
        name: '独立食谱',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        seriesId: null,
        seriesLifeStage: null,
        createdAt: new Date('2026-10-10T00:00:00Z'),
        viewCount: 50,
        favoriteCount: 8, // 历史脏正值，明细为 0 时必须归 0
        diyGenCount: 0,
        series: null,
        healthTagAssignments: [],
        items: [],
      },
      {
        id: 'row-older-v1',
        recipeId: 'r-older',
        version: 1,
        name: '旧食谱',
        status: 'PUBLIC',
        isCustomRecipe: false,
        energyDensityKcalPerKg: 1200,
        productionLossRate: 1.07,
        applicableLifeStages: ['HIGH_ACTIVITY_ADULT'],
        seriesId: 'series-older',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        createdAt: new Date('2026-10-01T00:00:00Z'),
        viewCount: 10,
        favoriteCount: 5,
        diyGenCount: 0,
        series: { createdAt: new Date('2026-10-01T00:00:00Z'), coverBadges: [] },
        healthTagAssignments: [],
        items: [],
      },
    ];
    const queryRawMock = jest.fn().mockResolvedValue([]);
    const prisma: any = {
      recipe: {
        findMany: jest.fn().mockResolvedValue(dataset),
      },
      favoriteRecipe: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: queryRawMock,
    };
    const repo = new PrismaRecipeRepository(prisma);
    const res = await repo.findPublicRecipesPaginated({
      sortBy: 'newest',
      page: 1,
      pageSize: 1,
    });

    expect(res.data).toHaveLength(1);
    expect(res.data[0].id).toBe('r-standalone');
    expect(res.data[0].favoriteCount).toBe(0);
    // 走了单次 SQL COUNT(DISTINCT) 聚合，且非 favs 排序仅查当页 1 条，不再拉明细回内存
    expect(queryRawMock).toHaveBeenCalledTimes(1);
    expect(prisma.favoriteRecipe.findMany).not.toHaveBeenCalled();
  });

  it('RecipesController.generateDiySheet: 不带 orderId 且存在草稿修订版时，diyGenCount 累加在最新已公开版本上', async () => {
    const publicV1 = { id: 'row-diy-v1', recipeId: 'r-diy', version: 1, status: 'PUBLIC' };
    const draftV2 = { id: 'row-diy-v2', recipeId: 'r-diy', version: 2, status: 'DRAFT' };
    const allRows = [draftV2, publicV1];
    const updateMock = jest.fn().mockResolvedValue({});
    const prisma: any = {
      recipe: {
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
          return (
            allRows.find(
              (r) =>
                r.recipeId === where?.recipeId &&
                (!where?.status || r.status === where.status) &&
                (!where?.version || r.version === where.version),
            ) ?? null
          );
        }),
        update: updateMock,
      },
    };
    const repo: any = {
      findById: jest.fn().mockResolvedValue({ id: 'r-diy', version: 1, status: 'PUBLIC' }),
    };
    const diySheetService: any = {
      generateDiySheet: jest.fn().mockResolvedValue({
        recipeId: 'r-diy',
        recipeName: '测试食谱',
        steps: [],
        recommendedDailyIntakeG: 200,
      }),
    };
    const controller = new RecipesController(
      repo,
      diySheetService,
      prisma,
      { verifyToken: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await controller.generateDiySheet('r-diy', { dogId: 'dog-1' } as any);

    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'row-diy-v1' },
      data: { diyGenCount: { increment: 1 } },
    });
  });

  it('RecipesController.listRecipes: 参考价缓存按同系列所有生命阶段回填，切换生命阶段排序不重复算价', async () => {
    const { controller, orderService } = createHarness();

    await controller.listRecipes(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'price_asc',
      undefined,
      undefined,
      '1',
      '10',
    );
    const callsAfterDefault = orderService.computeRecipeReferencePrice.mock.calls.length;
    expect(callsAfterDefault).toBeGreaterThan(0);

    // 切换到幼犬阶段按价格排序：series-1 的 r-s1-puppy 已在上一轮算过并回填缓存，不应再触发算价
    await controller.listRecipes(
      'PUPPY_UNDER_14_WEEKS',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'price_asc',
      undefined,
      undefined,
      '1',
      '10',
    );
    expect(orderService.computeRecipeReferencePrice.mock.calls.length).toBe(
      callsAfterDefault,
    );
  });

  it('RecipesController.listRecipes: 参考价排序拉取全量候选系列，不受 500 条硬上限截断', async () => {
    const { controller, repo } = createHarness();
    const spy = jest.spyOn(repo, 'findPublicRecipesPaginated');

    await controller.listRecipes(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'price_asc',
      undefined,
      undefined,
      '1',
      '10',
    );

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        pageSize: Number.MAX_SAFE_INTEGER,
      }),
    );
  });

  it('includeIngredientNames 精确按食材名等值匹配，不误召回卖点/子串食材并支持多食材 AND 与高亮', async () => {
    const { repo } = createHarness();

    // 精确包含「三文鱼」只命中含三文鱼的 series-2，且写入 matchedIngredients
    const salmonRes = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['三文鱼'],
    });
    expect(salmonRes.data.map((r) => r.seriesId)).toEqual(['series-2']);
    expect(salmonRes.data[0].matchedIngredients).toContain('三文鱼');

    // 子串「三文」或卖点词「鲜香浓郁」不得被 includeIngredientNames 误召回
    const partialRes = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['三文'],
    });
    expect(partialRes.data).toHaveLength(0);

    const sellingPointRes = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['鲜香浓郁'],
    });
    expect(sellingPointRes.data).toHaveLength(0);

    // 多食材 AND：同时含「牛肝」与「三文鱼」命中 series-2；同时含「山药」与「三文鱼」无命中
    const andHit = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['牛肝', '三文鱼'],
    });
    expect(andHit.data.map((r) => r.seriesId)).toEqual(['series-2']);

    const andMiss = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['山药', '三文鱼'],
    });
    expect(andMiss.data).toHaveLength(0);

    // 仅匹配 FOOD，补剂（维生素E）不参与精确食材包含
    const suppMiss = await repo.findPublicRecipesPaginated({
      includeIngredientNames: ['维生素E'],
    });
    expect(suppMiss.data).toHaveLength(0);
  });

  it('includeTagIds 按原料标签精确包含并展开子标签，多个标签按 AND 处理且与避开/生命阶段协同', async () => {
    const { repo } = createHarness();

    // 包含整类「内脏」：命中含牛肝/牛心的 series-2、含鸭肝的 series-3、series-4（不含无内脏的 series-1）
    const organRes = await repo.findPublicRecipesPaginated({
      includeTagIds: [TAG_ORGAN],
    });
    expect(organRes.data.map((r) => r.seriesId).sort()).toEqual([
      'series-2',
      'series-3',
      'series-4',
    ]);

    // 父标签展开：「水产」应展开命中「鱼」（series-2）与「贝甲」（series-1）
    const seafoodRes = await repo.findPublicRecipesPaginated({
      includeTagIds: [TAG_SEAFOOD],
    });
    expect(seafoodRes.data.map((r) => r.seriesId).sort()).toEqual([
      'series-1',
      'series-2',
    ]);

    // 多标签 AND：「水产」AND「内脏」仅命中同时含鱼和内脏的 series-2
    const bothRes = await repo.findPublicRecipesPaginated({
      includeTagIds: [TAG_SEAFOOD, TAG_ORGAN],
    });
    expect(bothRes.data.map((r) => r.seriesId)).toEqual(['series-2']);

    // 补剂标签不参与 includeTagIds 正向命中
    const suppTagMiss = await repo.findPublicRecipesPaginated({
      includeTagIds: [TAG_SUPP_VIT],
    });
    expect(suppTagMiss.data).toHaveLength(0);

    // 与 avoidTagIds 交集（避开优先）：包含「水产」但避开「鱼」只剩含生蚝的 series-1
    const includeAndAvoid = await repo.findPublicRecipesPaginated({
      includeTagIds: [TAG_SEAFOOD],
      avoidTagIds: [TAG_FISH],
    });
    expect(includeAndAvoid.data.map((r) => r.seriesId)).toEqual(['series-1']);
  });

  it('RecipesController.listRecipes 正确解析并透传 includeIngredientNames 与 includeTagIds', async () => {
    const { controller, repo } = createHarness();
    const spy = jest.spyOn(repo, 'findPublicRecipesPaginated');

    await controller.listRecipes(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'newest',
      undefined,
      undefined,
      '1',
      '10',
      ' 三文鱼 , 山药 ',
      ` ${TAG_ORGAN} , ${TAG_TUBER} `,
    );

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        includeIngredientNames: ['三文鱼', '山药'],
        includeTagIds: [TAG_ORGAN, TAG_TUBER],
      }),
    );
  });
});
