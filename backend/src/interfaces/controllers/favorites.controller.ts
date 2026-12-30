/**
 * Favorites Controller
 * Handles recipe favorite/unfavorite endpoints
 */

import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiQuery,
} from '@nestjs/swagger';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';

type FavoriteRecipeRecord = {
  id: string;
  recipeId: string;
  seriesId?: string | null;
  version: number;
  status: string;
};

type FavoritePrismaClient = Pick<PrismaService, 'recipe' | 'favoriteRecipe'>;

@ApiTags('Favorites')
@Controller('api/v1/favorites')
@UseGuards(AuthGuard)
@ApiSecurity('wechat-auth')
export class FavoritesController {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveRecipeFamily(
    prisma: FavoritePrismaClient,
    recipeId: string,
  ): Promise<{
    businessRecipeId: string;
    seriesId: string | null;
    versions: FavoriteRecipeRecord[];
    target: FavoriteRecipeRecord;
  } | null> {
    const exactRecipe = await prisma.recipe.findUnique({
      where: { id: recipeId },
      select: {
        id: true,
        recipeId: true,
        seriesId: true,
        version: true,
        status: true,
      },
    });

    const businessRecipeId = exactRecipe?.recipeId ?? recipeId;
    const stageVersions = await prisma.recipe.findMany({
      where: { recipeId: businessRecipeId },
      select: {
        id: true,
        recipeId: true,
        seriesId: true,
        version: true,
        status: true,
      },
      orderBy: [{ version: 'desc' }],
    });

    if (stageVersions.length === 0) {
      return null;
    }

    const seriesId =
      exactRecipe?.seriesId ??
      stageVersions.find((v) => v.seriesId)?.seriesId ??
      null;

    // 同一食谱系列下所有生命阶段共用一个收藏家族，保证首页卡片红心、详情页收藏和计数口径完全一致
    const versions = seriesId
      ? await prisma.recipe.findMany({
          where: { seriesId },
          select: {
            id: true,
            recipeId: true,
            seriesId: true,
            version: true,
            status: true,
          },
          orderBy: [{ version: 'desc' }],
        })
      : stageVersions;

    const effectiveVersions = versions.length > 0 ? versions : stageVersions;
    const target =
      stageVersions.find((version) => version.status === 'PUBLIC') ??
      effectiveVersions.find((version) => version.status === 'PUBLIC') ??
      stageVersions[0];

    return {
      businessRecipeId,
      seriesId,
      versions: effectiveVersions,
      target,
    };
  }

  private async syncFavoriteCounts(
    prisma: FavoritePrismaClient,
    versions: FavoriteRecipeRecord[],
  ): Promise<void> {
    const versionIds = versions.map((version) => version.id);

    await prisma.recipe.updateMany({
      where: {
        id: {
          in: versionIds,
        },
      },
      data: {
        favoriteCount: 0,
      },
    });

    const counts = await prisma.favoriteRecipe.groupBy({
      by: ['recipeId'],
      where: {
        recipeId: {
          in: versionIds,
        },
      },
      _count: {
        recipeId: true,
      },
    });

    for (const row of counts) {
      await prisma.recipe.update({
        where: { id: row.recipeId },
        data: {
          favoriteCount: row._count.recipeId,
        },
      });
    }
  }

  @Post(':recipeId')
  @ApiOperation({ summary: '收藏食谱' })
  @ApiResponse({
    status: 200,
    description: '成功收藏',
    type: ApiResponseDto,
  })
  async addFavorite(
    @CurrentUser() user: RequestUser,
    @Param('recipeId') recipeId: string,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const family = await this.resolveRecipeFamily(tx, recipeId);
        if (!family) {
          return new ApiResponseDto(404, '食谱不存在', null);
        }

        const existingFavorites = await tx.favoriteRecipe.findMany({
          where: {
            userId: user.customerId,
            recipeId: {
              in: family.versions.map((version) => version.id),
            },
          },
        });

        if (existingFavorites.length > 0) {
          return new ApiResponseDto(400, '已收藏该食谱', null);
        }

        await tx.favoriteRecipe.create({
          data: {
            userId: user.customerId,
            recipeId: family.target.id,
          },
        });

        await this.syncFavoriteCounts(tx, family.versions);

        return new ApiResponseDto(0, '收藏成功', null);
      });
    } catch (error) {
      console.error('收藏食谱失败:', error);
      return new ApiResponseDto(500, '收藏失败', null);
    }
  }

  @Delete(':recipeId')
  @ApiOperation({ summary: '取消收藏食谱' })
  @ApiResponse({
    status: 200,
    description: '成功取消收藏',
    type: ApiResponseDto,
  })
  async removeFavorite(
    @CurrentUser() user: RequestUser,
    @Param('recipeId') recipeId: string,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const family = await this.resolveRecipeFamily(tx, recipeId);
        if (!family) {
          return new ApiResponseDto(404, '食谱不存在', null);
        }

        const existingFavorites = await tx.favoriteRecipe.findMany({
          where: {
            userId: user.customerId,
            recipeId: {
              in: family.versions.map((version) => version.id),
            },
          },
        });

        if (existingFavorites.length === 0) {
          return new ApiResponseDto(404, '未收藏该食谱', null);
        }

        await tx.favoriteRecipe.deleteMany({
          where: {
            userId: user.customerId,
            recipeId: {
              in: family.versions.map((version) => version.id),
            },
          },
        });

        await this.syncFavoriteCounts(tx, family.versions);

        return new ApiResponseDto(0, '取消收藏成功', null);
      });
    } catch (error) {
      console.error('取消收藏失败:', error);
      return new ApiResponseDto(500, '取消收藏失败', null);
    }
  }

  @Get('ids')
  @ApiOperation({ summary: '获取当前用户已收藏食谱 ID 集合（轻量接口）' })
  @ApiResponse({
    status: 200,
    description: '成功获取已收藏食谱 ID 列表',
    type: ApiResponseDto,
  })
  async getFavoriteIds(@CurrentUser() user: RequestUser) {
    try {
      const favorites = await this.prisma.favoriteRecipe.findMany({
        where: { userId: user.customerId },
        select: { recipeId: true },
      });

      const favoriteRecordIds = favorites.map((f) => f.recipeId);
      if (favoriteRecordIds.length === 0) {
        return new ApiResponseDto(0, '成功', {
          recipeIds: [],
          businessRecipeIds: [],
        });
      }

      const recipes = await this.prisma.recipe.findMany({
        where: { id: { in: favoriteRecordIds } },
        select: { id: true, recipeId: true, seriesId: true },
      });

      const directBusinessRecipeIds = Array.from(
        new Set(recipes.map((r) => r.recipeId).filter(Boolean)),
      );
      const seriesIds = Array.from(
        new Set(
          recipes
            .map((r) => r.seriesId)
            .filter((seriesId): seriesId is string => Boolean(seriesId)),
        ),
      );

      const siblingOrConditions: Array<Record<string, unknown>> = [];
      if (directBusinessRecipeIds.length > 0) {
        siblingOrConditions.push({
          recipeId: { in: directBusinessRecipeIds },
        });
      }
      if (seriesIds.length > 0) {
        siblingOrConditions.push({
          seriesId: { in: seriesIds },
        });
      }

      const siblingVersions =
        siblingOrConditions.length > 0
          ? await this.prisma.recipe.findMany({
              where:
                siblingOrConditions.length === 1
                  ? siblingOrConditions[0]
                  : { OR: siblingOrConditions },
              select: { id: true, recipeId: true, seriesId: true },
            })
          : [];

      const businessRecipeIds = Array.from(
        new Set([
          ...directBusinessRecipeIds,
          ...siblingVersions.map((r) => r.recipeId).filter(Boolean),
        ]),
      );

      const allVersionIds = Array.from(
        new Set([
          ...favoriteRecordIds,
          ...siblingVersions.map((r) => r.id),
        ]),
      );

      return new ApiResponseDto(0, '成功', {
        recipeIds: allVersionIds,
        businessRecipeIds,
      });
    } catch (error) {
      console.error('获取收藏食谱 ID 失败:', error);
      return new ApiResponseDto(500, '获取失败', null);
    }
  }

  @Get('check/:recipeId')
  @ApiOperation({ summary: '检查是否收藏食谱' })
  @ApiResponse({
    status: 200,
    description: '成功检查收藏状态',
    type: ApiResponseDto,
  })
  async checkFavorite(
    @CurrentUser() user: RequestUser,
    @Param('recipeId') recipeId: string,
  ) {
    try {
      const family = await this.resolveRecipeFamily(this.prisma, recipeId);
      if (!family) {
        return new ApiResponseDto(0, '成功', {
          isFavorite: false,
        });
      }

      const favorites = await this.prisma.favoriteRecipe.findMany({
        where: {
          userId: user.customerId,
          recipeId: {
            in: family.versions.map((version) => version.id),
          },
        },
      });

      return new ApiResponseDto(0, '成功', {
        isFavorite: favorites.length > 0,
      });
    } catch (error) {
      console.error('检查收藏状态失败:', error);
      return new ApiResponseDto(500, '检查失败', null);
    }
  }

  @Get()
  @ApiOperation({ summary: '获取收藏列表' })
  @ApiResponse({
    status: 200,
    description: '成功获取收藏列表',
    type: ApiResponseDto,
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, example: 20 })
  async getFavorites(
    @CurrentUser() user: RequestUser,
    @Query('page') page: number = 1,
    @Query('pageSize') pageSize: number = 20,
  ) {
    try {
      const skip = (Number(page) - 1) * Number(pageSize);
      const take = Number(pageSize);

      // 查询该用户的收藏记录并按系列去重（保留同系列最新一条，避免跨阶段历史重复项在「我的收藏」出现双卡片）
      const allUserFavorites = await this.prisma.favoriteRecipe.findMany({
        where: {
          userId: user.customerId,
        },
        include: {
          user: {
            select: {
              id: true,
              nickname: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

      const allRecipeIds = allUserFavorites.map((f) => f.recipeId);
      const allRecipes =
        allRecipeIds.length > 0
          ? await this.prisma.recipe.findMany({
              where: {
                id: {
                  in: allRecipeIds,
                },
              },
              select: {
                id: true,
                recipeId: true,
                seriesId: true,
                version: true,
                status: true,
                isCustomRecipe: true,
                name: true,
                coverImageUrl: true,
                description: true,
                energyDensityKcalPerKg: true,
                applicableLifeStages: true,
                items: {
                  select: {
                    ingredient: { select: { name: true } },
                  },
                },
                series: {
                  select: {
                    status: true,
                    businessStatus: true,
                    deletedAt: true,
                  },
                },
              },
            })
          : [];

      const recipeByInternalId = new Map(allRecipes.map((r) => [r.id, r]));
      const seenSeriesKeys = new Set<string>();
      const dedupedFavorites = allUserFavorites.filter((fav) => {
        const rec = recipeByInternalId.get(fav.recipeId);
        const key = rec?.seriesId || rec?.recipeId || fav.recipeId;
        if (seenSeriesKeys.has(key)) {
          return false;
        }
        seenSeriesKeys.add(key);
        return true;
      });

      const total = dedupedFavorites.length;
      const favorites = dedupedFavorites.slice(skip, skip + take);
      const recipes = favorites
        .map((f) => recipeByInternalId.get(f.recipeId))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));

      // 检查同一业务食谱编号或同一系列是否有任一已公开版本（收藏旧版本或已下架阶段时，只要同系列仍在售就不算下架）
      const bizRecipeIds = Array.from(
        new Set(recipes.map((r) => r.recipeId).filter(Boolean)),
      );
      const seriesIds = Array.from(
        new Set(
          recipes
            .map((r) => r.seriesId)
            .filter((seriesId): seriesId is string => Boolean(seriesId)),
        ),
      );
      const publishedBizIdSet = new Set<string>();
      const publishedSeriesIdSet = new Set<string>();
      if (bizRecipeIds.length > 0 || seriesIds.length > 0) {
        const siblingMatchOr: Array<Record<string, unknown>> = [];
        if (bizRecipeIds.length > 0) {
          siblingMatchOr.push({ recipeId: { in: bizRecipeIds } });
        }
        if (seriesIds.length > 0) {
          siblingMatchOr.push({ seriesId: { in: seriesIds } });
        }
        const publishedSiblings = await this.prisma.recipe.findMany({
          where: {
            AND: [
              siblingMatchOr.length === 1
                ? siblingMatchOr[0]
                : { OR: siblingMatchOr },
              { status: 'PUBLIC' },
              {
                OR: [
                  { seriesId: null },
                  {
                    series: {
                      is: {
                        status: 'ACTIVE',
                        businessStatus: 'PUBLIC',
                        deletedAt: null,
                      },
                    },
                  },
                ],
              },
            ],
          },
          select: { recipeId: true, seriesId: true },
        });
        for (const sibling of publishedSiblings) {
          publishedBizIdSet.add(sibling.recipeId);
          if (sibling.seriesId) {
            publishedSeriesIdSet.add(sibling.seriesId);
          }
        }
      }

      // 组合数据，按收藏时间排序
      const favoriteList = favorites.map((favorite) => {
        const recipe = recipes.find((r) => r.id === favorite.recipeId);
        const isAvailable = recipe
          ? Boolean(
              recipe.isCustomRecipe ||
                recipe.status === 'PRIVATE_CUSTOM' ||
                publishedBizIdSet.has(recipe.recipeId) ||
                (recipe.seriesId && publishedSeriesIdSet.has(recipe.seriesId)) ||
                (recipe.status === 'PUBLIC' &&
                  (!recipe.series ||
                    (recipe.series.status === 'ACTIVE' &&
                      recipe.series.businessStatus === 'PUBLIC' &&
                      !recipe.series.deletedAt))),
            )
          : false;
        const isUnpublished = !isAvailable;
        return {
          id: favorite.id,
          recipeId: favorite.recipeId,
          isUnpublished,
          recipe: recipe
            ? {
                id: recipe.id,
                recipeId: recipe.recipeId,
                version: recipe.version,
                name: recipe.name,
                coverImageUrl: recipe.coverImageUrl,
                description: recipe.description,
                energyDensityKcalPerKg: recipe.energyDensityKcalPerKg,
                applicableLifeStages: recipe.applicableLifeStages,
                ingredientNames: Array.from(
                  new Set(
                    ((recipe as any).items || [])
                      .map((it: any) => String(it?.ingredient?.name || '').trim())
                      .filter(Boolean),
                  ),
                ),
                isUnpublished,
              }
            : null,
          createdAt: favorite.createdAt,
        };
      });

      return new ApiResponseDto(0, '成功', {
        list: favoriteList,
        total,
        page: Number(page),
        pageSize: Number(pageSize),
        totalPages: Math.ceil(total / Number(pageSize)),
      });
    } catch (error) {
      console.error('获取收藏列表失败:', error);
      return new ApiResponseDto(500, '获取失败', null);
    }
  }
}
