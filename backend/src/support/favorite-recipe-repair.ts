export interface FavoriteFamilyVersion {
  id: string;
  businessRecipeId: string;
  version: number;
  status: string;
}

export interface FavoriteRecord {
  id: string;
  userId: string;
  recipeId: string;
  createdAt: Date;
}

export interface FavoriteMoveOperation {
  favoriteId: string;
  toRecipeId: string;
}

export interface FavoriteRepairPlan {
  targetRecipeId: string;
  deleteFavoriteIds: string[];
  moveOperations: FavoriteMoveOperation[];
  expectedCounts: Record<string, number>;
}

export function buildFavoriteRepairPlan(
  versions: FavoriteFamilyVersion[],
  favorites: FavoriteRecord[],
): FavoriteRepairPlan {
  if (versions.length === 0) {
    throw new Error('versions must not be empty');
  }

  const sortedVersions = [...versions].sort((left, right) => right.version - left.version);
  const targetRecipeId =
    sortedVersions.find((version) => version.status === 'PUBLIC')?.id ??
    sortedVersions[0].id;

  const groupedFavorites = new Map<string, FavoriteRecord[]>();
  for (const favorite of favorites) {
    const existing = groupedFavorites.get(favorite.userId) ?? [];
    existing.push(favorite);
    groupedFavorites.set(favorite.userId, existing);
  }

  const deleteFavoriteIds: string[] = [];
  const moveOperations: FavoriteMoveOperation[] = [];
  const expectedCounts: Record<string, number> = Object.fromEntries(
    sortedVersions.map((version) => [version.id, 0]),
  );

  for (const userFavorites of groupedFavorites.values()) {
    const sortedFavorites = [...userFavorites].sort((left, right) => {
      const timeDiff = left.createdAt.getTime() - right.createdAt.getTime();
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return left.id.localeCompare(right.id);
    });

    const canonicalFavorite = sortedFavorites[0];
    const duplicates = sortedFavorites.slice(1);

    if (canonicalFavorite.recipeId !== targetRecipeId) {
      moveOperations.push({
        favoriteId: canonicalFavorite.id,
        toRecipeId: targetRecipeId,
      });
    }

    deleteFavoriteIds.push(...duplicates.map((favorite) => favorite.id));
    expectedCounts[targetRecipeId] += 1;
  }

  return {
    targetRecipeId,
    deleteFavoriteIds,
    moveOperations,
    expectedCounts,
  };
}

export interface SeriesFavoriteFamilyVersion extends FavoriteFamilyVersion {
  seriesId?: string | null;
  seriesLifeStage?: string | null;
}

export interface SeriesFavoriteRepairPlan {
  deleteFavoriteIds: string[];
  moveOperations: FavoriteMoveOperation[];
  expectedCounts: Record<string, number>;
}

/**
 * 系列级收藏校准计划：
 *  - 同一家长在同系列（跨生命阶段/跨历史版本）下只保留 1 条规范收藏（最早创建者优先），
 *    其余重复记录加入 deleteFavoriteIds；
 *  - 保留的那条记录会迁移到其所属生命阶段的最新 PUBLIC 版本（若该阶段无 PUBLIC 则取最新）；
 *  - expectedCounts 返回每个内部版本行的准确 favoriteCount。
 */
export function buildSeriesFavoriteRepairPlan(
  versions: SeriesFavoriteFamilyVersion[],
  favorites: FavoriteRecord[],
): SeriesFavoriteRepairPlan {
  if (versions.length === 0) {
    throw new Error('versions must not be empty');
  }

  const versionById = new Map<string, SeriesFavoriteFamilyVersion>();
  const versionsByBizId = new Map<string, SeriesFavoriteFamilyVersion[]>();
  for (const version of versions) {
    versionById.set(version.id, version);
    const list = versionsByBizId.get(version.businessRecipeId) ?? [];
    list.push(version);
    versionsByBizId.set(version.businessRecipeId, list);
  }

  const targetByBizId = new Map<string, string>();
  for (const [bizId, stageVersions] of versionsByBizId.entries()) {
    const sorted = [...stageVersions].sort((a, b) => b.version - a.version);
    const target =
      sorted.find((v) => v.status === 'PUBLIC')?.id ?? sorted[0].id;
    targetByBizId.set(bizId, target);
  }

  const groupedByUser = new Map<string, FavoriteRecord[]>();
  for (const favorite of favorites) {
    const list = groupedByUser.get(favorite.userId) ?? [];
    list.push(favorite);
    groupedByUser.set(favorite.userId, list);
  }

  const deleteFavoriteIds: string[] = [];
  const moveOperations: FavoriteMoveOperation[] = [];
  const expectedCounts: Record<string, number> = Object.fromEntries(
    versions.map((v) => [v.id, 0]),
  );

  for (const userFavorites of groupedByUser.values()) {
    const sorted = [...userFavorites].sort((left, right) => {
      const timeDiff = left.createdAt.getTime() - right.createdAt.getTime();
      if (timeDiff !== 0) return timeDiff;
      return left.id.localeCompare(right.id);
    });

    const canonical = sorted[0];
    const duplicates = sorted.slice(1);
    deleteFavoriteIds.push(...duplicates.map((f) => f.id));

    const versionInfo = versionById.get(canonical.recipeId);
    const targetId =
      (versionInfo && targetByBizId.get(versionInfo.businessRecipeId)) ||
      canonical.recipeId;

    if (canonical.recipeId !== targetId) {
      moveOperations.push({
        favoriteId: canonical.id,
        toRecipeId: targetId,
      });
    }
    expectedCounts[targetId] = (expectedCounts[targetId] ?? 0) + 1;
  }

  return {
    deleteFavoriteIds,
    moveOperations,
    expectedCounts,
  };
}

type MergeFavoritesTx = {
  favoriteRecipe: {
    findMany: (args: any) => Promise<any[]>;
    deleteMany: (args: any) => Promise<any>;
    updateMany: (args: any) => Promise<any>;
    groupBy: (args: any) => Promise<any[]>;
  };
  recipe: {
    findMany: (args: any) => Promise<any[]>;
    updateMany: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
};

/**
 * 账号合并时的收藏迁移：按「系列（无系列按业务食谱号）」去重，
 * 删除重复收藏后把剩余记录转给 targetUserId，并同步重算受影响食谱的 favoriteCount。
 */
export async function mergeUserFavoritesInTx(
  tx: MergeFavoritesTx,
  sourceUserId: string,
  targetUserId: string,
): Promise<void> {
  if (!sourceUserId || !targetUserId || sourceUserId === targetUserId) {
    return;
  }

  const [targetFavorites, sourceFavorites] = await Promise.all([
    tx.favoriteRecipe.findMany({
      where: { userId: targetUserId },
      select: { id: true, recipeId: true },
    }),
    tx.favoriteRecipe.findMany({
      where: { userId: sourceUserId },
      select: { id: true, recipeId: true },
    }),
  ]);

  if (sourceFavorites.length === 0) {
    return;
  }

  const allRecipeRowIds = Array.from(
    new Set([
      ...targetFavorites.map((f) => f.recipeId),
      ...sourceFavorites.map((f) => f.recipeId),
    ]),
  );

  const recipeRows =
    allRecipeRowIds.length > 0
      ? await tx.recipe.findMany({
          where: { id: { in: allRecipeRowIds } },
          select: { id: true, recipeId: true, seriesId: true },
        })
      : [];
  const familyKeyByRowId = new Map<string, string>();
  for (const row of recipeRows) {
    familyKeyByRowId.set(row.id, row.seriesId || row.recipeId || row.id);
  }

  const seenFamilyKeys = new Set<string>(
    targetFavorites.map(
      (f) => familyKeyByRowId.get(f.recipeId) ?? f.recipeId,
    ),
  );

  const duplicateIds: string[] = [];
  for (const fav of sourceFavorites) {
    const key = familyKeyByRowId.get(fav.recipeId) ?? fav.recipeId;
    if (seenFamilyKeys.has(key)) {
      duplicateIds.push(fav.id);
    } else {
      seenFamilyKeys.add(key);
    }
  }

  if (duplicateIds.length > 0) {
    await tx.favoriteRecipe.deleteMany({
      where: { id: { in: duplicateIds } },
    });
  }

  await tx.favoriteRecipe.updateMany({
    where: { userId: sourceUserId },
    data: { userId: targetUserId },
  });

  const existingRecipeRowIds = recipeRows.map((row) => row.id);
  if (existingRecipeRowIds.length > 0) {
    await tx.recipe.updateMany({
      where: { id: { in: existingRecipeRowIds } },
      data: { favoriteCount: 0 },
    });
    const counts = await tx.favoriteRecipe.groupBy({
      by: ['recipeId'],
      where: { recipeId: { in: existingRecipeRowIds } },
      _count: { recipeId: true },
    });
    for (const row of counts) {
      await tx.recipe.update({
        where: { id: row.recipeId },
        data: { favoriteCount: row._count.recipeId },
      });
    }
  }
}
