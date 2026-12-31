import { ValidationPipe } from '@nestjs/common';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { SupplementTargetService } from '../../../src/application/recipe-designer/supplement-target.service';
import { ListRecipeDesignerSeriesDto } from '../../../src/interfaces/dto/recipe-designer/recipe-designer.dto';
import type { PrismaService } from '../../../src/infrastructure/prisma.service';

/**
 * 列表页与顶部汇总的「待重发」口径回归测试：
 * 历史遗留的旧版本 DRAFT（版本号低于当前线上 PUBLIC）不得在列表页卡片、
 * 生命阶段小方块或顶部「有草稿待发布」汇总中被误报为待重发；
 * 只有当最新 DRAFT 版本新于线上 PUBLIC，或存在未发布的有效编辑草稿时才报待重发。
 */
describe('RecipeDesignerService · workbench pending status consistency', () => {
  const ADMIN_ACCESS = { userId: 'admin-1', role: 'ADMIN' as const };

  let service: RecipeDesignerService;
  const prisma = {
    user: { findMany: jest.fn() },
    dog: { findMany: jest.fn() },
    recipeSeries: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    recipeSeriesCoverBadge: {
      findMany: jest.fn(),
    },
    recipeSeriesTaxonomy: {
      findMany: jest.fn(),
    },
    recipeTaxonomyNode: {
      findMany: jest.fn(),
    },
  } as any;

  beforeEach(() => {
    service = new RecipeDesignerService(
      prisma as PrismaService,
      { getTargets: jest.fn() } as any,
      { expandQuery: jest.fn(), recordSearchEvent: jest.fn() } as any,
      undefined,
      undefined,
      undefined,
      new SupplementTargetService(prisma as PrismaService),
    );
    jest.clearAllMocks();

    prisma.user.findMany.mockResolvedValue([{ id: 'admin-1' }]);
    prisma.dog.findMany.mockResolvedValue([]);
    prisma.recipeSeriesCoverBadge.findMany.mockResolvedValue([]);
    prisma.recipeSeriesTaxonomy.findMany.mockResolvedValue([]);
    prisma.recipeTaxonomyNode.findMany.mockResolvedValue([]);
  });

  function makeSeriesRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'series-1',
      name: '南瓜燕麦兔里脊',
      status: 'ACTIVE',
      businessStatus: 'PUBLIC',
      designMode: 'CATALOG',
      createdBy: 'admin-1',
      customerDogId: null,
      referenceDogId: null,
      orderId: null,
      orderQuantity: null,
      deletedAt: null,
      createdAt: new Date('2026-06-10T00:00:00.000Z'),
      updatedAt: new Date('2026-12-28T13:26:54.000Z'),
      releaseDraft: null,
      releaseDraftUpdatedAt: null,
      coverImageUrl: 'https://img.example.com/cover.jpg',
      coverTitle: null,
      sellingPoint: '精选低脂兔里脊搭配南瓜燕麦，温和易消化。',
      targetHealthTags: ['tag-1'],
      taxonomyLinks: [
        {
          kindId: 'kind-protein',
          nodeId: 'node-rabbit',
          node: {
            id: 'node-rabbit',
            name: '兔',
            kind: { code: 'MAIN_PROTEIN', name: '主蛋白' },
          },
        },
      ],
      designs: [
        {
          id: 'draft-low-1',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'PUBLISHED',
          reviewStatus: 'APPROVED',
          publishedRecipeId: 'recipe-low',
          publishedAt: new Date('2026-12-28T08:06:47.000Z'),
          updatedAt: new Date('2026-12-28T08:11:00.000Z'),
          _count: { items: 12 },
        },
      ],
      recipes: [],
      ...overrides,
    };
  }

  it('ignores stale historical DRAFT older than latest PUBLIC on list card and summary', async () => {
    const staleDraftSeries = makeSeriesRow({
      recipes: [
        {
          id: 'row-v7',
          recipeId: 'recipe-low',
          version: 7,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'PUBLIC',
          updatedAt: new Date('2026-12-28T13:26:54.000Z'),
        },
        {
          id: 'row-v3-old-draft',
          recipeId: 'recipe-low',
          version: 3,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'DRAFT',
          updatedAt: new Date('2026-12-28T08:11:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([staleDraftSeries])
      .mockResolvedValueOnce([staleDraftSeries]);
    prisma.recipeSeries.count.mockResolvedValue(1);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    expect(result.items).toHaveLength(1);
    const card = result.items[0];
    const lowStage = card.stages.find(
      (s: any) => s.lifeStage === 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    );
    expect(lowStage.status).toBe('PUBLISHED');
    expect(lowStage.hasPendingUpdate).toBe(false);
    expect(card.hasPendingUpdates).toBe(false);
    expect(card.pendingStageCount).toBe(0);
    expect(result.summary.hasReleaseDraftCount).toBe(0);
  });

  it('flags pending update when DRAFT recipe version is newer than latest PUBLIC', async () => {
    const newerDraftSeries = makeSeriesRow({
      recipes: [
        {
          id: 'row-v8-new-draft',
          recipeId: 'recipe-low',
          version: 8,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'DRAFT',
          updatedAt: new Date('2026-12-28T14:00:00.000Z'),
        },
        {
          id: 'row-v7',
          recipeId: 'recipe-low',
          version: 7,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'PUBLIC',
          updatedAt: new Date('2026-12-28T13:26:54.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([newerDraftSeries])
      .mockResolvedValueOnce([newerDraftSeries]);
    prisma.recipeSeries.count.mockResolvedValue(1);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    const card = result.items[0];
    const lowStage = card.stages.find(
      (s: any) => s.lifeStage === 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    );
    expect(lowStage.status).toBe('SUBMITTED');
    expect(lowStage.hasPendingUpdate).toBe(true);
    expect(card.hasPendingUpdates).toBe(true);
    expect(card.pendingStageCount).toBe(1);
    expect(result.summary.hasReleaseDraftCount).toBe(1);
  });

  it('still flags MODIFIED when a published stage with stale DRAFT also has an active edited design', async () => {
    const modifiedSeries = makeSeriesRow({
      designs: [
        {
          id: 'draft-low-new-edit',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'DRAFT',
          reviewStatus: 'PENDING',
          publishedRecipeId: null,
          publishedAt: null,
          updatedAt: new Date('2026-12-28T14:30:00.000Z'),
          _count: { items: 10 },
        },
      ],
      recipes: [
        {
          id: 'row-v7',
          recipeId: 'recipe-low',
          version: 7,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'PUBLIC',
          updatedAt: new Date('2026-12-28T13:26:54.000Z'),
        },
        {
          id: 'row-v3-old-draft',
          recipeId: 'recipe-low',
          version: 3,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'DRAFT',
          updatedAt: new Date('2026-12-28T08:11:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([modifiedSeries])
      .mockResolvedValueOnce([modifiedSeries]);
    prisma.recipeSeries.count.mockResolvedValue(1);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    const card = result.items[0];
    const lowStage = card.stages.find(
      (s: any) => s.lifeStage === 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    );
    expect(lowStage.status).toBe('MODIFIED');
    expect(lowStage.hasPendingUpdate).toBe(true);
    expect(card.hasPendingUpdates).toBe(true);
    expect(result.summary.hasReleaseDraftCount).toBe(1);
  });

  it('does not count an untouched revision draft on a published stage in summary or card', async () => {
    const sharedItems = [
      {
        id: 'item-1',
        ingredientId: 'ing-1',
        nutritionFoodId: 'food-1',
        weightG: 100,
        includeInAssessment: true,
        preparationMethod: '切丁',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        supplementTargets: null,
        sortOrder: 0,
      },
    ];
    const untouchedRevisionSeries = makeSeriesRow({
      designs: [
        {
          id: 'draft-rev-untouched',
          name: '南瓜燕麦兔里脊',
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
          status: 'DRAFT',
          reviewStatus: 'PENDING',
          fediafDogScenario: 'EARLY_GROWTH_REPRODUCTION',
          nutritionStandard: 'FEDIAF_2025',
          targetHealthTags: ['tag-1'],
          applicableLifeStages: ['PUPPY_UNDER_14_WEEKS'],
          notes: null,
          publishedRecipeId: null,
          publishedAt: null,
          revisionOfDesignRecipeId: 'draft-pub-base',
          revisionBaseRecipeId: 'recipe-puppy',
          updatedAt: new Date('2026-12-28T14:10:00.000Z'),
          _count: { items: 1 },
          items: sharedItems,
        },
        {
          id: 'draft-pub-base',
          name: '南瓜燕麦兔里脊',
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
          status: 'PUBLISHED',
          reviewStatus: 'APPROVED',
          fediafDogScenario: 'EARLY_GROWTH_REPRODUCTION',
          nutritionStandard: 'FEDIAF_2025',
          targetHealthTags: ['tag-1'],
          applicableLifeStages: ['PUPPY_UNDER_14_WEEKS'],
          notes: null,
          publishedRecipeId: 'recipe-puppy',
          publishedAt: new Date('2026-12-28T08:00:00.000Z'),
          revisionOfDesignRecipeId: null,
          revisionBaseRecipeId: null,
          updatedAt: new Date('2026-12-28T08:00:00.000Z'),
          _count: { items: 1 },
          items: sharedItems,
        },
      ],
      recipes: [
        {
          id: 'row-puppy-v2',
          recipeId: 'recipe-puppy',
          version: 2,
          seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
          status: 'PUBLIC',
          updatedAt: new Date('2026-12-28T08:00:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([untouchedRevisionSeries])
      .mockResolvedValueOnce([untouchedRevisionSeries]);
    prisma.recipeSeries.count.mockResolvedValue(1);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    const card = result.items[0];
    const puppyStage = card.stages.find(
      (s: any) => s.lifeStage === 'PUPPY_UNDER_14_WEEKS',
    );
    expect(puppyStage.status).toBe('PUBLISHED');
    expect(puppyStage.hasPendingUpdate).toBe(false);
    expect(card.hasPendingUpdates).toBe(false);
    expect(result.summary.hasReleaseDraftCount).toBe(0);
  });

  it('keeps SUBMITTED for unpublished stage that only has a DRAFT recipe', async () => {
    const unpublishedSeries = makeSeriesRow({
      businessStatus: 'DRAFT',
      designs: [],
      recipes: [
        {
          id: 'row-v1-draft',
          recipeId: 'recipe-low',
          version: 1,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'DRAFT',
          updatedAt: new Date('2026-12-28T10:00:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([unpublishedSeries])
      .mockResolvedValueOnce([unpublishedSeries]);
    prisma.recipeSeries.count.mockResolvedValue(1);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    const card = result.items[0];
    const lowStage = card.stages.find(
      (s: any) => s.lifeStage === 'LOW_ACTIVITY_ADULT_OR_SENIOR',
    );
    expect(lowStage.status).toBe('SUBMITTED');
    expect(lowStage.hasPendingUpdate).toBe(false);
    expect(card.hasPendingUpdates).toBe(false);
    expect(result.summary.hasReleaseDraftCount).toBe(0);
  });

  it('defaults listSeries sorting to effective creation time descending matching showcase order', async () => {
    const newestSeries = makeSeriesRow({
      id: 'series-newest',
      name: '南瓜燕麦鸭胸',
      createdAt: new Date('2026-10-14T14:03:07.000Z'),
      updatedAt: new Date('2026-12-28T08:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-duck-v1',
          recipeId: 'rec-duck',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2026-11-08T12:46:13.000Z'),
          updatedAt: new Date('2026-12-28T08:00:00.000Z'),
        },
      ],
    });
    const backfilledMiddle = makeSeriesRow({
      id: 'series-middle',
      name: '西兰花三文鱼鸡胸',
      createdAt: new Date('2026-06-06T09:24:52.000Z'),
      updatedAt: new Date('2026-12-28T09:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-broc-v1',
          recipeId: 'rec-broc',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2026-05-28T06:27:56.000Z'),
          updatedAt: new Date('2026-12-28T09:00:00.000Z'),
        },
      ],
    });
    const backfilledOldest = makeSeriesRow({
      id: 'series-oldest',
      name: '萝卜绿豆猪里脊',
      createdAt: new Date('2026-06-10T15:14:22.000Z'),
      updatedAt: new Date('2026-12-28T13:59:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-radish-v1',
          recipeId: 'rec-radish',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2025-12-31T20:10:08.000Z'),
          updatedAt: new Date('2026-12-28T13:59:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany.mockResolvedValueOnce([
      backfilledOldest,
      backfilledMiddle,
      newestSeries,
    ]);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((c: any) => c.id)).toEqual([
      'series-newest',
      'series-middle',
      'series-oldest',
    ]);
    expect(new Date(result.items[0].createdAt).toISOString()).toBe(
      '2026-10-14T14:03:07.000Z',
    );
    expect(new Date(result.items[2].createdAt).toISOString()).toBe(
      '2025-12-31T20:10:08.000Z',
    );
  });

  it('orders PUBLIC series before DRAFT series, each by effective first-version time descending', async () => {
    const draftNewest = makeSeriesRow({
      id: 'draft-newest',
      name: '紫薯山药羊里脊',
      businessStatus: 'DRAFT',
      createdAt: new Date('2026-12-29T16:57:35.000Z'),
      updatedAt: new Date('2026-12-30T19:36:28.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-lamb-v1',
          recipeId: 'rec-lamb',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'DRAFT',
          createdAt: new Date('2026-12-30T19:34:32.000Z'),
          updatedAt: new Date('2026-12-30T19:34:32.000Z'),
        },
      ],
    });
    const draftOlder = makeSeriesRow({
      id: 'draft-older',
      name: '糙米鸡蛋牛肉',
      businessStatus: 'DRAFT',
      createdAt: new Date('2026-06-06T09:24:52.000Z'),
      updatedAt: new Date('2026-12-28T09:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-egg-v1',
          recipeId: 'rec-egg',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'DRAFT',
          createdAt: new Date('2026-01-13T08:21:04.000Z'),
          updatedAt: new Date('2026-12-28T09:00:00.000Z'),
        },
      ],
    });
    const pubNewer = makeSeriesRow({
      id: 'pub-newer',
      name: '南瓜燕麦鸭胸',
      businessStatus: 'PUBLIC',
      createdAt: new Date('2026-10-14T14:03:07.000Z'),
      updatedAt: new Date('2026-12-28T08:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-duck-v1',
          recipeId: 'rec-duck',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2026-10-14T18:27:47.000Z'),
          updatedAt: new Date('2026-12-28T08:00:00.000Z'),
        },
      ],
    });
    const pubOlder = makeSeriesRow({
      id: 'pub-older',
      name: '萝卜绿豆猪里脊',
      businessStatus: 'PUBLIC',
      createdAt: new Date('2026-06-10T15:14:22.000Z'),
      updatedAt: new Date('2026-12-28T13:59:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-radish-v1',
          recipeId: 'rec-radish',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2025-12-31T20:10:08.000Z'),
          updatedAt: new Date('2026-12-28T13:59:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany.mockResolvedValueOnce([
      draftNewest,
      pubOlder,
      draftOlder,
      pubNewer,
    ]);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((c: any) => c.id)).toEqual([
      'pub-newer',
      'pub-older',
      'draft-newest',
      'draft-older',
    ]);
  });

  it('keeps omitted hasReleaseDraft undefined across double ValidationPipe (global transform:false -> controller transform:true)', async () => {
    const globalPipe = new ValidationPipe({
      transform: false,
      whitelist: false,
      forbidNonWhitelisted: false,
    });
    const controllerPipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    const rawOmitted = {
      designMode: 'CATALOG',
      excludePrivateCustom: 'true',
      issueFilter: 'PENDING_UPDATE',
      sortBy: 'CREATED_DESC',
      includeSummary: 'true',
      page: '1',
      pageSize: '24',
    };
    const afterGlobal = await globalPipe.transform(rawOmitted, {
      type: 'query',
      metatype: ListRecipeDesignerSeriesDto,
    });
    const afterController = await controllerPipe.transform(afterGlobal, {
      type: 'query',
      metatype: ListRecipeDesignerSeriesDto,
    });

    expect(afterController.hasReleaseDraft).toBeUndefined();
    expect(afterController.excludePrivateCustom).toBe(true);
    expect(afterController.includeSummary).toBe(true);

    const explicitFalseAfterGlobal = await globalPipe.transform(
      { ...rawOmitted, hasReleaseDraft: 'false' },
      { type: 'query', metatype: ListRecipeDesignerSeriesDto },
    );
    const explicitFalseAfterController = await controllerPipe.transform(
      explicitFalseAfterGlobal,
      { type: 'query', metatype: ListRecipeDesignerSeriesDto },
    );
    expect(explicitFalseAfterController.hasReleaseDraft).toBe(false);

    const explicitTrueAfterGlobal = await globalPipe.transform(
      { ...rawOmitted, hasReleaseDraft: 'true' },
      { type: 'query', metatype: ListRecipeDesignerSeriesDto },
    );
    const explicitTrueAfterController = await controllerPipe.transform(
      explicitTrueAfterGlobal,
      { type: 'query', metatype: ListRecipeDesignerSeriesDto },
    );
    expect(explicitTrueAfterController.hasReleaseDraft).toBe(true);
  });

  it('orders PUBLIC series by firstPublishedAt (official shelf launch) rather than earlier draft createdAt', async () => {
    const createdJanPublishedMar = makeSeriesRow({
      id: 'pub-mar',
      name: '一月建稿三月上架',
      businessStatus: 'PUBLIC',
      firstPublishedAt: new Date('2026-03-10T00:00:00.000Z'),
      createdAt: new Date('2026-01-05T00:00:00.000Z'),
      updatedAt: new Date('2026-03-10T00:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-mar',
          recipeId: 'rec-mar',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2026-03-10T00:00:00.000Z'),
          updatedAt: new Date('2026-03-10T00:00:00.000Z'),
        },
      ],
    });
    const createdFebPublishedFeb = makeSeriesRow({
      id: 'pub-feb',
      name: '二月建稿二月上架',
      businessStatus: 'PUBLIC',
      firstPublishedAt: new Date('2026-02-10T00:00:00.000Z'),
      createdAt: new Date('2026-02-01T00:00:00.000Z'),
      updatedAt: new Date('2026-02-10T00:00:00.000Z'),
      designs: [],
      recipes: [
        {
          id: 'r-feb',
          recipeId: 'rec-feb',
          version: 1,
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          status: 'PUBLIC',
          createdAt: new Date('2026-02-10T00:00:00.000Z'),
          updatedAt: new Date('2026-02-10T00:00:00.000Z'),
        },
      ],
    });

    prisma.recipeSeries.findMany.mockResolvedValueOnce([
      createdFebPublishedFeb,
      createdJanPublishedMar,
    ]);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((c: any) => c.id)).toEqual(['pub-mar', 'pub-feb']);
    expect(new Date(result.items[0].firstPublishedAt).toISOString()).toBe(
      '2026-03-10T00:00:00.000Z',
    );
  });

  it('does not count a stale releaseDraft equal to live values in summary.hasReleaseDraftCount', async () => {
    const staleReleaseDraftSeries = makeSeriesRow({
      id: 'series-stale-draft',
      name: '南瓜燕麦兔里脊',
      coverImageUrl: 'https://img.example.com/cover.jpg',
      coverTitle: null,
      sellingPoint: '精选低脂兔里脊搭配南瓜燕麦，温和易消化。',
      targetHealthTags: ['tag-1'],
      releaseDraftUpdatedAt: new Date('2026-12-30T10:00:00.000Z'),
      releaseDraft: {
        name: '南瓜燕麦兔里脊',
        coverImageUrl: 'https://img.example.com/cover.jpg',
        coverTitle: null,
        sellingPoint: '精选低脂兔里脊搭配南瓜燕麦，温和易消化。',
        targetHealthTags: ['tag-1'],
        badgeHealthTagIds: [],
        taxonomy: [{ kindId: 'kind-protein', nodeId: 'node-rabbit' }],
        touched: ['sellingPoint'],
      },
      recipes: [
        {
          id: 'row-v1',
          recipeId: 'rec-1',
          version: 1,
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          status: 'PUBLIC',
          createdAt: new Date('2026-06-11T00:00:00.000Z'),
          updatedAt: new Date('2026-12-28T08:06:47.000Z'),
        },
      ],
    });

    prisma.recipeSeries.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    prisma.recipeSeriesTaxonomy.findMany.mockResolvedValue([
      {
        seriesId: 'series-stale-draft',
        kindId: 'kind-protein',
        nodeId: 'node-rabbit',
      },
    ]);
    prisma.recipeSeries.findMany
      .mockResolvedValueOnce([staleReleaseDraftSeries])
      .mockResolvedValueOnce([staleReleaseDraftSeries]);

    const result: any = await service.listSeries(ADMIN_ACCESS, {
      designMode: 'CATALOG',
      issueFilter: 'PENDING_UPDATE',
      page: 1,
      pageSize: 20,
      includeSummary: true,
    });

    expect(result.items).toHaveLength(0);
    expect(result.total).toBe(0);
    expect(result.summary.hasReleaseDraftCount).toBe(0);
  });
});
