import { NotFoundException } from '@nestjs/common';
import { DIYSheetStorageService } from '../diy-sheet-storage.service';

const makeSheetRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'sheet-1',
  userId: 'user-1',
  recipeId: 'recipe-1',
  recipeName: '鲜鸡胸南瓜均衡餐',
  dogId: 'dog-1',
  dogName: '豆豆',
  cycleDays: null,
  perMealG: 100,
  dailyIntakeG: 200,
  packagePlan: [{ packageSpecG: 100, packageCount: 14 }],
  purchaseList: [{ name: '鸡胸肉', type: 'FOOD', netAmount: 1000 }],
  productionSteps: 'steps',
  recipeVersion: 2,
  snapshot: null,
  snapshotAt: null,
  supplementSelections: null,
  createdAt: new Date('2026-12-08T08:00:00Z'),
  updatedAt: new Date('2026-12-08T08:00:00Z'),
  ...overrides,
});

describe('DIYSheetStorageService · 封面图补齐与单条查询', () => {
  it('findAllByUser 优先取最新 PUBLIC 封面，跳过空封面草稿并将 http 转为 https', async () => {
    const prisma = {
      dIYSheet: {
        findMany: jest.fn().mockResolvedValue([
          makeSheetRow({ id: 's1', recipeId: 'r1' }),
          makeSheetRow({ id: 's2', recipeId: 'r2', recipeName: '牛肩肉餐' }),
          makeSheetRow({ id: 's3', recipeId: 'r3', recipeName: '三文鱼餐' }),
        ]),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          { recipeId: 'r1', version: 4, status: 'DRAFT', coverImageUrl: null },
          {
            recipeId: 'r1',
            version: 3,
            status: 'PUBLIC',
            coverImageUrl: 'http://cdn.example.com/r1-v3.jpg',
          },
          {
            recipeId: 'r1',
            version: 2,
            status: 'PUBLIC',
            coverImageUrl: 'https://cdn.example.com/r1-v2.jpg',
          },
          {
            recipeId: 'r2',
            version: 2,
            status: 'DRAFT',
            coverImageUrl: 'https://cdn.example.com/r2-draft.jpg',
          },
          {
            recipeId: 'r2',
            version: 1,
            status: 'PUBLIC',
            coverImageUrl: 'https://cdn.example.com/r2-public.jpg',
          },
          { recipeId: 'r3', version: 1, status: 'PUBLIC', coverImageUrl: null },
        ]),
      },
    };

    const service = new DIYSheetStorageService(prisma as never);
    const result = await service.findAllByUser('user-1');

    expect(prisma.recipe.findMany).toHaveBeenCalledTimes(1);
    expect(result.map((s) => s.recipeCoverImageUrl)).toEqual([
      'https://cdn.example.com/r1-v3.jpg',
      'https://cdn.example.com/r2-public.jpg',
      null,
    ]);
  });

  it('findAllByUser 兼容已合并的旧食谱编号，能拿到合并后正式食谱的封面图', async () => {
    const legacyId = '0644e096-2074-4c67-8764-a7e8580023fd';
    const canonicalId = '30f83406-d2e9-44f7-aebf-7d5c438c72d8';
    const prisma = {
      dIYSheet: {
        findMany: jest
          .fn()
          .mockResolvedValue([makeSheetRow({ id: 's1', recipeId: legacyId })]),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          {
            recipeId: canonicalId,
            version: 9,
            status: 'PUBLIC',
            coverImageUrl: 'https://img.sevenkitchen.cloud/recipes/covers/canonical.jpg',
          },
        ]),
      },
    };

    const service = new DIYSheetStorageService(prisma as never);
    const result = await service.findAllByUser('user-1');

    expect(result[0].recipeCoverImageUrl).toBe(
      'https://img.sevenkitchen.cloud/recipes/covers/canonical.jpg',
    );
  });

  it('findAllByUser 列表为空时不查询食谱表', async () => {
    const prisma = {
      dIYSheet: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      recipe: {
        findMany: jest.fn(),
      },
    };

    const service = new DIYSheetStorageService(prisma as never);
    const result = await service.findAllByUser('user-1');

    expect(result).toEqual([]);
    expect(prisma.recipe.findMany).not.toHaveBeenCalled();
  });

  it('findOne 返回归属当前用户的单张制作单及封面图，找不到则抛 404', async () => {
    const prisma = {
      dIYSheet: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(makeSheetRow({ id: 's1', recipeId: 'r1' }))
          .mockResolvedValueOnce(null),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          {
            recipeId: 'r1',
            version: 2,
            status: 'PUBLIC',
            coverImageUrl: '/uploads/r1.jpg',
          },
        ]),
      },
    };

    const service = new DIYSheetStorageService(prisma as never);
    const found = await service.findOne('s1', 'user-1');
    expect(found.id).toBe('s1');
    expect(found.recipeCoverImageUrl).toBe('/uploads/r1.jpg');

    await expect(service.findOne('missing', 'user-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('findAllByUser 准确标记已下架食谱的 recipeUnpublished 状态（不影响定制食谱与公开食谱）', async () => {
    const prisma = {
      dIYSheet: {
        findMany: jest.fn().mockResolvedValue([
          makeSheetRow({ id: 's-pub', recipeId: 'r-pub' }),
          makeSheetRow({ id: 's-unpub', recipeId: 'r-unpub' }),
          makeSheetRow({ id: 's-series-draft', recipeId: 'r-series-draft' }),
          makeSheetRow({ id: 's-custom', recipeId: 'r-custom' }),
        ]),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          {
            recipeId: 'r-pub',
            version: 2,
            status: 'PUBLIC',
            isCustomRecipe: false,
            coverImageUrl: 'https://cdn.example.com/pub.jpg',
            series: { status: 'ACTIVE', businessStatus: 'PUBLIC', deletedAt: null },
          },
          {
            recipeId: 'r-unpub',
            version: 3,
            status: 'DRAFT',
            isCustomRecipe: false,
            coverImageUrl: 'https://cdn.example.com/unpub.jpg',
            series: { status: 'ACTIVE', businessStatus: 'DRAFT', deletedAt: null },
          },
          {
            recipeId: 'r-series-draft',
            version: 1,
            status: 'PUBLIC',
            isCustomRecipe: false,
            coverImageUrl: null,
            series: { status: 'DELETED', businessStatus: 'DRAFT', deletedAt: new Date() },
          },
          {
            recipeId: 'r-custom',
            version: 1,
            status: 'PRIVATE_CUSTOM',
            isCustomRecipe: true,
            coverImageUrl: null,
            series: null,
          },
        ]),
      },
    };

    const service = new DIYSheetStorageService(prisma as never);
    const result = await service.findAllByUser('user-1');

    expect(result.map((item) => [item.id, item.recipeUnpublished])).toEqual([
      ['s-pub', false],
      ['s-unpub', true],
      ['s-series-draft', true],
      ['s-custom', false],
    ]);
  });
});
