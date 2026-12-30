import { syncRecipeCountersOnPublish } from '../recipe-publish-sync';
import {
  buildSeriesFavoriteRepairPlan,
  mergeUserFavoritesInTx,
} from '../favorite-recipe-repair';

describe('recipe-publish-sync & series favorite repair', () => {
  it('syncRecipeCountersOnPublish: 草稿转 PUBLIC 时继承旧公开版期间累加的 viewCount/diyGenCount 并迁移收藏', async () => {
    const recipeRows = [
      {
        id: 'row-v1',
        recipeId: 'biz-r1',
        version: 1,
        status: 'PUBLIC',
        viewCount: 150,
        diyGenCount: 13,
        likeCount: 5,
        salesCount: 9,
        favoriteCount: 2,
      },
      {
        id: 'row-v2',
        recipeId: 'biz-r1',
        version: 2,
        status: 'DRAFT',
        viewCount: 100,
        diyGenCount: 10,
        likeCount: 4,
        salesCount: 8,
        favoriteCount: 0,
      },
      {
        id: 'row-v3',
        recipeId: 'biz-r1',
        version: 3,
        status: 'PUBLIC',
        viewCount: 100,
        diyGenCount: 10,
        likeCount: 4,
        salesCount: 8,
        favoriteCount: 0,
      },
    ];
    const favoriteRows = [
      {
        id: 'fav-1',
        userId: 'u1',
        recipeId: 'row-v1',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      },
      {
        id: 'fav-2',
        userId: 'u2',
        recipeId: 'row-v1',
        createdAt: new Date('2026-10-02T00:00:00Z'),
      },
      {
        id: 'fav-dup',
        userId: 'u1',
        recipeId: 'row-v2',
        createdAt: new Date('2026-10-03T00:00:00Z'),
      },
    ];

    const tx: any = {
      recipe: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where?.id?.in) {
            return recipeRows.filter((r) => where.id.in.includes(r.id));
          }
          if (where?.recipeId?.in) {
            return recipeRows.filter((r) =>
              where.recipeId.in.includes(r.recipeId),
            );
          }
          return recipeRows;
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
        update: jest.fn().mockResolvedValue({}),
      },
      favoriteRecipe: {
        findMany: jest.fn().mockResolvedValue(favoriteRows),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    await syncRecipeCountersOnPublish(tx, ['row-v3']);

    // 重复的 fav-dup 被清理
    expect(tx.favoriteRecipe.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['fav-dup'] } },
    });
    // 两条有效收藏从 v1 迁移到新公开版 v3
    expect(tx.favoriteRecipe.update).toHaveBeenCalledWith({
      where: { id: 'fav-1' },
      data: { recipeId: 'row-v3' },
    });
    expect(tx.favoriteRecipe.update).toHaveBeenCalledWith({
      where: { id: 'fav-2' },
      data: { recipeId: 'row-v3' },
    });
    // 旧版计数归零
    expect(tx.recipe.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['row-v1', 'row-v2', 'row-v3'] } },
      data: { favoriteCount: 0 },
    });
    // 新公开版 v3 拿到最大 viewCount/diyGenCount/likeCount/salesCount 以及准确 favoriteCount=2
    expect(tx.recipe.update).toHaveBeenCalledWith({
      where: { id: 'row-v3' },
      data: {
        viewCount: 150,
        diyGenCount: 13,
        likeCount: 5,
        salesCount: 9,
        favoriteCount: 2,
      },
    });
  });

  it('buildSeriesFavoriteRepairPlan: 同一家长跨阶段收藏同系列时去重为 1 条并修正各阶段计数', () => {
    const versions = [
      {
        id: 'row-adult-v2',
        businessRecipeId: 'r-adult',
        seriesId: 'series-1',
        seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
        version: 2,
        status: 'PUBLIC',
      },
      {
        id: 'row-puppy-v1',
        businessRecipeId: 'r-puppy',
        seriesId: 'series-1',
        seriesLifeStage: 'PUPPY_UNDER_14_WEEKS',
        version: 1,
        status: 'PUBLIC',
      },
    ];
    const favorites = [
      {
        id: 'fav-u1-adult',
        userId: 'u1',
        recipeId: 'row-adult-v2',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      },
      {
        id: 'fav-u1-puppy',
        userId: 'u1',
        recipeId: 'row-puppy-v1',
        createdAt: new Date('2026-10-05T00:00:00Z'),
      },
      {
        id: 'fav-u2-puppy',
        userId: 'u2',
        recipeId: 'row-puppy-v1',
        createdAt: new Date('2026-10-06T00:00:00Z'),
      },
    ];

    const plan = buildSeriesFavoriteRepairPlan(versions, favorites);

    expect(plan.deleteFavoriteIds).toEqual(['fav-u1-puppy']);
    expect(plan.expectedCounts['row-adult-v2']).toBe(1);
    expect(plan.expectedCounts['row-puppy-v1']).toBe(1);
  });

  it('mergeUserFavoritesInTx: 合并账号时按系列去重并重算受影响食谱的 favoriteCount', async () => {
    const favoriteTable = [
      { id: 'f-target-puppy', userId: 'u-target', recipeId: 'row-puppy-v1' },
      { id: 'f-source-adult', userId: 'u-source', recipeId: 'row-adult-v2' },
      { id: 'f-source-other', userId: 'u-source', recipeId: 'row-other-v1' },
    ];
    const recipeTable = [
      { id: 'row-puppy-v1', recipeId: 'r-puppy', seriesId: 'series-1' },
      { id: 'row-adult-v2', recipeId: 'r-adult', seriesId: 'series-1' },
      { id: 'row-other-v1', recipeId: 'r-other', seriesId: 'series-2' },
    ];

    const tx: any = {
      favoriteRecipe: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          return favoriteTable.filter((f) => f.userId === where.userId);
        }),
        deleteMany: jest.fn().mockImplementation(async ({ where }: any) => {
          const ids: string[] = where?.id?.in || [];
          for (let i = favoriteTable.length - 1; i >= 0; i--) {
            if (ids.includes(favoriteTable[i].id)) favoriteTable.splice(i, 1);
          }
          return { count: ids.length };
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
          for (const f of favoriteTable) {
            if (f.userId === where.userId) f.userId = data.userId;
          }
          return { count: 1 };
        }),
        groupBy: jest.fn().mockImplementation(async ({ where }: any) => {
          const inIds: string[] = where?.recipeId?.in || [];
          const counts = new Map<string, number>();
          for (const f of favoriteTable) {
            if (inIds.includes(f.recipeId)) {
              counts.set(f.recipeId, (counts.get(f.recipeId) || 0) + 1);
            }
          }
          return Array.from(counts.entries()).map(([recipeId, cnt]) => ({
            recipeId,
            _count: { recipeId: cnt },
          }));
        }),
      },
      recipe: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          const inIds: string[] = where?.id?.in || [];
          return recipeTable.filter((r) => inIds.includes(r.id));
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    await mergeUserFavoritesInTx(tx, 'u-source', 'u-target');

    // 同系列跨阶段重复行 f-source-adult 应被删除
    expect(tx.favoriteRecipe.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['f-source-adult'] } },
    });
    // 另一个系列的 f-source-other 归属到 u-target
    expect(favoriteTable.map((f) => [f.id, f.userId])).toEqual([
      ['f-target-puppy', 'u-target'],
      ['f-source-other', 'u-target'],
    ]);
    // 受影响食谱的 favoriteCount 被同步重算
    expect(tx.recipe.updateMany).toHaveBeenCalledWith({
      where: { id: { in: expect.arrayContaining(['row-puppy-v1', 'row-adult-v2', 'row-other-v1']) } },
      data: { favoriteCount: 0 },
    });
    expect(tx.recipe.update).toHaveBeenCalledWith({
      where: { id: 'row-puppy-v1' },
      data: { favoriteCount: 1 },
    });
    expect(tx.recipe.update).toHaveBeenCalledWith({
      where: { id: 'row-other-v1' },
      data: { favoriteCount: 1 },
    });
  });

  it('mergeUserFavoritesInTx: 遇到已删除食谱的孤儿收藏记录不触发更新缺失行，同用户 ID 时直接安全跳过', async () => {
    const favoriteTable = [
      { id: 'f-orphan', userId: 'u-source', recipeId: 'deleted-recipe-uuid' },
      { id: 'f-live', userId: 'u-source', recipeId: 'row-live-v1' },
    ];
    const tx: any = {
      favoriteRecipe: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          return favoriteTable.filter((f) => f.userId === where.userId);
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
          for (const f of favoriteTable) {
            if (f.userId === where.userId) f.userId = data.userId;
          }
          return { count: favoriteTable.length };
        }),
        groupBy: jest.fn().mockImplementation(async ({ where }: any) => {
          const inIds: string[] = where?.recipeId?.in || [];
          return inIds.map((id) => ({ recipeId: id, _count: { recipeId: 1 } }));
        }),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'row-live-v1', recipeId: 'r-live', seriesId: 'series-live' },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    // 同 ID 直接安全跳过
    await mergeUserFavoritesInTx(tx, 'u-same', 'u-same');
    expect(tx.favoriteRecipe.findMany).not.toHaveBeenCalled();

    // 合并含孤儿收藏记录：只对存在的 row-live-v1 重算计数，绝不对 deleted-recipe-uuid 调 update
    await mergeUserFavoritesInTx(tx, 'u-source', 'u-target');
    expect(tx.recipe.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['row-live-v1'] } },
      data: { favoriteCount: 0 },
    });
    expect(tx.recipe.update).toHaveBeenCalledTimes(1);
    expect(tx.recipe.update).toHaveBeenCalledWith({
      where: { id: 'row-live-v1' },
      data: { favoriteCount: 1 },
    });
  });
});
