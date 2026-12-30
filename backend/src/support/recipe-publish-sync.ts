import {
  buildFavoriteRepairPlan,
  type FavoriteFamilyVersion,
  type FavoriteRecord,
} from './favorite-recipe-repair';

type PublishSyncTx = {
  recipe: {
    findMany: (args: any) => Promise<any[]>;
    updateMany: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
  favoriteRecipe?: {
    findMany?: (args: any) => Promise<any[]>;
    deleteMany?: (args: any) => Promise<any>;
    update?: (args: any) => Promise<any>;
  };
};

/**
 * 草稿食谱转为 PUBLIC（正式上架）时的统一计数与收藏收口：
 *  1) 运营计数单调不回退：把同一 businessRecipeId 下所有历史版本中的最大
 *     viewCount / diyGenCount / likeCount / salesCount 继承到新公开版本，
 *     防止草稿等待期内顾客在旧公开版累加的浏览量与制作单数在发版瞬间被覆盖清零；
 *  2) 收藏明细原子迁移并去重：把该阶段所有旧版本（含历史公开版与草稿版）上的
 *     favorite_recipe 记录统一迁移到新公开版本，旧版本 favoriteCount 归零，
 *     新公开版本写入真实收藏条数。
 */
export async function syncRecipeCountersOnPublish(
  tx: PublishSyncTx,
  newlyPublishedIds: readonly string[],
): Promise<void> {
  const targetIds = Array.from(new Set(newlyPublishedIds.filter(Boolean)));
  if (targetIds.length === 0) {
    return;
  }
  if (
    typeof tx?.recipe?.findMany !== 'function' ||
    typeof tx?.recipe?.update !== 'function'
  ) {
    return;
  }

  const publishedRows = await tx.recipe.findMany({
    where: { id: { in: targetIds } },
    select: {
      id: true,
      recipeId: true,
      version: true,
      status: true,
      viewCount: true,
      diyGenCount: true,
      likeCount: true,
      salesCount: true,
      favoriteCount: true,
    },
  });
  if (publishedRows.length === 0) {
    return;
  }

  const latestTargetByBizId = new Map<string, any>();
  for (const row of publishedRows) {
    if (!row?.recipeId) continue;
    const prev = latestTargetByBizId.get(row.recipeId);
    if (!prev || Number(row.version ?? 0) > Number(prev.version ?? 0)) {
      latestTargetByBizId.set(row.recipeId, row);
    }
  }

  const businessRecipeIds = Array.from(latestTargetByBizId.keys());
  if (businessRecipeIds.length === 0) {
    return;
  }

  const allVersions = await tx.recipe.findMany({
    where: { recipeId: { in: businessRecipeIds } },
    select: {
      id: true,
      recipeId: true,
      version: true,
      status: true,
      viewCount: true,
      diyGenCount: true,
      likeCount: true,
      salesCount: true,
      favoriteCount: true,
    },
    orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
  });

  const versionsByBizId = new Map<string, any[]>();
  for (const row of allVersions) {
    const list = versionsByBizId.get(row.recipeId) ?? [];
    list.push(row);
    versionsByBizId.set(row.recipeId, list);
  }

  const canSyncFavorites =
    typeof tx.favoriteRecipe?.findMany === 'function' &&
    typeof tx.favoriteRecipe?.deleteMany === 'function' &&
    typeof tx.favoriteRecipe?.update === 'function';

  for (const [bizId, targetRow] of latestTargetByBizId.entries()) {
    const familyVersions = versionsByBizId.get(bizId) ?? [targetRow];
    const familyIds = familyVersions.map((v) => v.id);

    const maxViewCount = Math.max(
      0,
      ...familyVersions.map((v) => Number(v.viewCount ?? 0)),
    );
    const maxDiyGenCount = Math.max(
      0,
      ...familyVersions.map((v) => Number(v.diyGenCount ?? 0)),
    );
    const maxLikeCount = Math.max(
      0,
      ...familyVersions.map((v) => Number(v.likeCount ?? 0)),
    );
    const maxSalesCount = Math.max(
      0,
      ...familyVersions.map((v) => Number(v.salesCount ?? 0)),
    );

    if (!canSyncFavorites) {
      await tx.recipe.update({
        where: { id: targetRow.id },
        data: {
          viewCount: maxViewCount,
          diyGenCount: maxDiyGenCount,
          likeCount: maxLikeCount,
          salesCount: maxSalesCount,
        },
      });
      continue;
    }

    const favorites = await tx.favoriteRecipe!.findMany!({
      where: { recipeId: { in: familyIds } },
      select: {
        id: true,
        userId: true,
        recipeId: true,
        createdAt: true,
      },
      orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    // 确保本次转 PUBLIC 的目标版本被视为 PUBLIC（即使在部分调用路径中 status 刚更新）
    const normalizedFamilyVersions: FavoriteFamilyVersion[] =
      familyVersions.map((v) => ({
        id: v.id,
        businessRecipeId: v.recipeId,
        version: Number(v.version ?? 0),
        status: v.id === targetRow.id ? 'PUBLIC' : String(v.status ?? ''),
      }));

    const plan = buildFavoriteRepairPlan(
      normalizedFamilyVersions,
      favorites.map(
        (f): FavoriteRecord => ({
          id: f.id,
          userId: f.userId,
          recipeId: f.recipeId,
          createdAt:
            f.createdAt instanceof Date
              ? f.createdAt
              : new Date(f.createdAt ?? 0),
        }),
      ),
    );

    if (plan.deleteFavoriteIds.length > 0) {
      await tx.favoriteRecipe!.deleteMany!({
        where: { id: { in: plan.deleteFavoriteIds } },
      });
    }

    for (const move of plan.moveOperations) {
      await tx.favoriteRecipe!.update!({
        where: { id: move.favoriteId },
        data: { recipeId: move.toRecipeId },
      });
    }

    if (typeof tx.recipe.updateMany === 'function') {
      await tx.recipe.updateMany({
        where: { id: { in: familyIds } },
        data: { favoriteCount: 0 },
      });
    }

    const targetFavoriteCount = plan.expectedCounts[plan.targetRecipeId] ?? 0;

    await tx.recipe.update({
      where: { id: targetRow.id },
      data: {
        viewCount: maxViewCount,
        diyGenCount: maxDiyGenCount,
        likeCount: maxLikeCount,
        salesCount: maxSalesCount,
        favoriteCount:
          plan.targetRecipeId === targetRow.id ? targetFavoriteCount : 0,
      },
    });

    if (plan.targetRecipeId !== targetRow.id && targetFavoriteCount > 0) {
      await tx.recipe.update({
        where: { id: plan.targetRecipeId },
        data: { favoriteCount: targetFavoriteCount },
      });
    }
  }
}
