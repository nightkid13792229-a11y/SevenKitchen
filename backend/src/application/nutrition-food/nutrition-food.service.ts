/**
 * Nutrition Food Service
 * Business logic for nutrition food management
 */

import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  Prisma,
  NutritionFood,
  NutritionFoodCategory,
  NutritionFoodStatus,
} from '@prisma/client';
import {
  CreateNutritionFoodDto,
  UpdateNutritionFoodDto,
  CreateNutritionFoodMappingDto,
  UpdateNutritionFoodMappingDto,
  NutritionFoodResponseDto,
  NutritionFoodMappingResponseDto,
  USDAFoodSearchResultDto,
  PaginatedNutritionFoodResponseDto,
} from '../../interfaces/dto/nutrition-food/nutrition-food.dto';
import { normalizeChineseDisplayName } from './nutrition-food-display-name';
import {
  attachUsdaFdcProfileMetadata,
  buildUsdaFdcSourceVersion,
  mapUsdaNutrientsToNutritionProfile,
} from '../../domain/nutrition-governance/nutrition-governance.utils';
import { SearchGovernanceService } from '../search-governance/search-governance.service';
import { SupplementEquivalenceService } from '../supplement-shop/supplement-equivalence.service';
import { acquireIngredientNameLock } from '../../domain/ingredient/ingredient-name-lock';
import { areNutritionProfilesSemanticallyEqual } from '../../domain/ingredient/nutrition-profile.utils';

const MANUAL_DISPLAY_NAME_SOURCE = 'MANUAL';
const MAX_SEARCH_EXPANSION_TERMS = 8;

function buildChineseDisplayNameWrite(
  displayNameZh: string | undefined,
  userId?: string,
) {
  if (displayNameZh === undefined) {
    return {};
  }

  const normalized = normalizeChineseDisplayName(displayNameZh);
  if (!normalized) {
    return {
      displayNameZh: null,
      displayNameZhSource: null,
      displayNameZhReviewedAt: null,
      displayNameZhReviewedBy: null,
    };
  }

  return {
    displayNameZh: normalized,
    displayNameZhSource: MANUAL_DISPLAY_NAME_SOURCE,
    displayNameZhReviewedAt: new Date(),
    displayNameZhReviewedBy: userId ?? null,
  };
}

@Injectable()
export class NutritionFoodService {
  private readonly logger = new Logger(NutritionFoodService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly searchGovernanceService?: SearchGovernanceService,
    @Optional()
    private readonly supplementEquivalenceService?: SupplementEquivalenceService,
  ) {}

  private async expandSearchTerms(search?: string) {
    const trimmed = search?.trim();
    if (!trimmed) {
      return [];
    }

    let expanded: string[] = [];
    try {
      expanded =
        (await this.searchGovernanceService?.expandQuery(
          'NUTRITION_FOOD',
          trimmed,
        )) ?? [];
    } catch {
      this.logger.warn(
        'Nutrition food search governance expansion failed; falling back to original query',
      );
    }
    const terms = [trimmed, ...expanded];
    const seen = new Set<string>();

    return terms
      .map((term) => term.trim())
      .filter((term) => {
        const normalized = term.toLocaleLowerCase();
        if (!normalized || seen.has(normalized)) {
          return false;
        }
        seen.add(normalized);
        return true;
      })
      .slice(0, MAX_SEARCH_EXPANSION_TERMS);
  }

  private async recordNutritionFoodSearch(
    search: string | undefined,
    resultCount: number,
  ) {
    const rawQuery = search?.trim();
    if (!rawQuery) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'NUTRITION_FOOD',
        source: 'ADMIN_NUTRITION_FOOD_LIST',
        rawQuery,
        resultCount,
      });
    } catch {
      this.logger.warn('Nutrition food search logging failed');
    }
  }

  /**
   * 获取营养原料列表（分页）
   */
  async findAll(params: {
    category?: NutritionFoodCategory;
    status?: NutritionFoodStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedNutritionFoodResponseDto> {
    const page = params.page || 1;
    const pageSize = params.pageSize || 20;
    const skip = (page - 1) * pageSize;
    const searchTerms = await this.expandSearchTerms(params.search);

    const where: Prisma.NutritionFoodWhereInput = {
      ...(params.category && { category: params.category }),
      ...(params.status && { status: params.status }),
      ...(searchTerms.length && {
        OR: searchTerms.flatMap((term) => [
          { name: { contains: term, mode: 'insensitive' as const } },
          { nameEn: { contains: term, mode: 'insensitive' as const } },
          { displayNameZh: { contains: term, mode: 'insensitive' as const } },
        ]),
      }),
    };

    const [total, items] = await Promise.all([
      this.prisma.nutritionFood.count({ where }),
      this.prisma.nutritionFood.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          mappings: {
            include: {
              ingredient: {
                select: {
                  id: true,
                  name: true,
                  type: true,
                  purchaseUnit: true,
                },
              },
            },
          },
        },
      }),
    ]);
    await this.recordNutritionFoodSearch(params.search, total);

    return {
      data: items.map(this.toResponseDto),
      total,
      page,
      pageSize,
      hasMore: skip + pageSize < total,
    };
  }

  /**
   * 获取单个营养原料详情
   */
  async findOne(id: string): Promise<NutritionFoodResponseDto | null> {
    const item = await this.prisma.nutritionFood.findUnique({
      where: { id },
      include: {
        mappings: {
          include: {
            ingredient: {
              select: {
                id: true,
                name: true,
                type: true,
                purchaseUnit: true,
              },
            },
          },
        },
      },
    });

    if (!item) {
      return null;
    }

    return this.toResponseDto(item);
  }

  /**
   * 创建营养原料
   */
  async create(
    dto: CreateNutritionFoodDto,
    userId?: string,
  ): Promise<NutritionFoodResponseDto> {
    // 检查是否已存在同名原料
    const existing = await this.prisma.nutritionFood.findFirst({
      where: {
        name: dto.name,
        dataSource: dto.dataSource,
      },
    });

    if (existing) {
      throw new BadRequestException(
        `营养原料 "${dto.name}" 已存在于数据源 "${dto.dataSource}"`,
      );
    }

    const item = await this.prisma.nutritionFood.create({
      data: {
        name: dto.name,
        nameEn: dto.nameEn,
        ...buildChineseDisplayNameWrite(dto.displayNameZh, userId),
        category: dto.category,
        dataSource: dto.dataSource,
        externalId: dto.externalId,
        preparationState: dto.preparationState,
        preparationStateLabel: dto.preparationStateLabel,
        ediblePortionLabel: dto.ediblePortionLabel,
        processingLabel: dto.processingLabel,
        nutritionData: dto.nutritionData as any,
        ...(dto.defaultSupplementTargets !== undefined && {
          defaultSupplementTargets:
            dto.defaultSupplementTargets == null
              ? Prisma.DbNull
              : (dto.defaultSupplementTargets as unknown as Prisma.InputJsonValue),
        }),
        notes: dto.notes,
        createdBy: userId,
        status: NutritionFoodStatus.PENDING,
      },
      include: {
        mappings: true,
      },
    });

    return this.toResponseDto(item);
  }

  /**
   * 更新营养原料
   */
  async update(
    id: string,
    dto: UpdateNutritionFoodDto,
    userId?: string,
  ): Promise<NutritionFoodResponseDto> {
    const existing = await this.prisma.nutritionFood.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`营养原料 ${id} 不存在`);
    }

    const runUpdate = async (client: Prisma.TransactionClient) => {
      const updated = await client.nutritionFood.update({
        where: { id },
        data: {
          ...(dto.nameEn !== undefined && { nameEn: dto.nameEn }),
          ...buildChineseDisplayNameWrite(dto.displayNameZh, userId),
          ...(dto.category !== undefined && { category: dto.category }),
          ...(dto.preparationState !== undefined && {
            preparationState: dto.preparationState,
          }),
          ...(dto.preparationStateLabel !== undefined && {
            preparationStateLabel: dto.preparationStateLabel,
          }),
          ...(dto.ediblePortionLabel !== undefined && {
            ediblePortionLabel: dto.ediblePortionLabel,
          }),
          ...(dto.processingLabel !== undefined && {
            processingLabel: dto.processingLabel,
          }),
          ...(dto.nutritionData !== undefined && {
            nutritionData: dto.nutritionData as any,
          }),
          ...(dto.defaultSupplementTargets !== undefined && {
            defaultSupplementTargets:
              dto.defaultSupplementTargets == null
                ? Prisma.DbNull
                : (dto.defaultSupplementTargets as unknown as Prisma.InputJsonValue),
          }),
          ...(dto.notes !== undefined && { notes: dto.notes }),
        },
        include: {
          mappings: {
            include: {
              ingredient: {
                select: {
                  id: true,
                  name: true,
                  type: true,
                  purchaseUnit: true,
                },
              },
            },
          },
        },
      });

      if (dto.nutritionData !== undefined) {
        const primaryMappings = (updated.mappings || []).filter(
          (mapping: any) => mapping.isPrimary,
        );
        const primaryIngredientIds = primaryMappings.map(
          (mapping: any) => mapping.ingredientId,
        );

        if (primaryIngredientIds.length > 0) {
          await client.ingredient.updateMany({
            where: { id: { in: primaryIngredientIds } },
            data: { nutritionProfile: updated.nutritionData as any },
          });

          const nutritionChanged = !areNutritionProfilesSemanticallyEqual(
            existing.nutritionData as any,
            updated.nutritionData as any,
          );

          if (nutritionChanged && this.supplementEquivalenceService) {
            for (const mapping of primaryMappings) {
              if (mapping.ingredient?.type === 'SUPPLEMENT') {
                await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
                  client,
                  mapping.ingredientId,
                  { id: userId ?? 'system' },
                  '主营养档案数据变更',
                );
              }
            }
          }
        }
      }

      return updated;
    };

    const item =
      dto.nutritionData !== undefined &&
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runUpdate(tx))
        : await runUpdate(this.prisma as unknown as Prisma.TransactionClient);

    return this.toResponseDto(item);
  }

  /**
   * 事务内把原料的 nutritionProfile 双向同步到主 NutritionFood：
   * - PACKAGING 或空营养档案：跳过
   * - 0 条主映射：加锁创建专属 MANUAL / VERIFIED 档案并建立主映射
   * - 1 条主映射且未被其他原料共享（mappingCount === 1）：原位更新 nutritionData
   * - 共享档案（mappingCount > 1）：Copy-on-Write 拆分，生成 version+1 新档案、
   *   旧映射降级为 isPrimary: false（绝不物理删除）、平滑迁移 DRAFT DesignRecipeItem 与历史偏好
   */
  async syncIngredientNutritionToPrimaryFoodInTx(
    tx: Prisma.TransactionClient,
    params: {
      ingredientId: string;
      ingredientName: string;
      ingredientType: string;
      nutritionProfile: unknown;
      actorId?: string | null;
      preparationState?: string | null;
    },
  ): Promise<{
    action: 'SKIPPED' | 'CREATED' | 'UPDATED' | 'FORKED';
    nutritionFoodId?: string;
    previousNutritionFoodId?: string;
    migratedDraftItemCount?: number;
  }> {
    if (params.ingredientType === 'PACKAGING' || !params.nutritionProfile) {
      return { action: 'SKIPPED' };
    }

    const primary = await tx.nutritionFoodMapping.findFirst({
      where: { ingredientId: params.ingredientId, isPrimary: true },
      include: { nutritionFood: true },
    });

    if (!primary) {
      const baseName = (params.ingredientName || params.ingredientId)
        .trim()
        .slice(0, 200);
      await acquireIngredientNameLock(tx, `nf:${baseName}:MANUAL`);

      const maxAgg = await tx.nutritionFood.aggregate({
        where: { name: baseName, dataSource: 'MANUAL' },
        _max: { version: true },
      });
      const nextVersion = (maxAgg._max?.version ?? 0) + 1;
      const category =
        params.ingredientType === 'SUPPLEMENT'
          ? NutritionFoodCategory.SUPPLEMENT
          : NutritionFoodCategory.OTHER;

      const created = await tx.nutritionFood.create({
        data: {
          name: baseName,
          category,
          dataSource: 'MANUAL',
          version: nextVersion,
          status: NutritionFoodStatus.VERIFIED,
          verifiedBy: params.actorId ?? null,
          verifiedAt: new Date(),
          createdBy: params.actorId ?? null,
          preparationState: params.preparationState ?? null,
          nutritionData: params.nutritionProfile as Prisma.InputJsonValue,
        },
        select: { id: true },
      });

      await tx.nutritionFoodMapping.create({
        data: {
          nutritionFoodId: created.id,
          ingredientId: params.ingredientId,
          yieldRate: 1.0,
          isPrimary: true,
        },
      });

      return { action: 'CREATED', nutritionFoodId: created.id };
    }

    const mappingCount = await tx.nutritionFoodMapping.count({
      where: { nutritionFoodId: primary.nutritionFoodId },
    });

    if (mappingCount <= 1) {
      await tx.nutritionFood.update({
        where: { id: primary.nutritionFoodId },
        data: {
          nutritionData: params.nutritionProfile as Prisma.InputJsonValue,
        },
      });
      return { action: 'UPDATED', nutritionFoodId: primary.nutritionFoodId };
    }

    // Copy-on-Write 拆分：保留旧映射为 isPrimary: false，绝不物理删除
    const sourceFood = primary.nutritionFood;
    const forkName = (sourceFood.name || params.ingredientName)
      .trim()
      .slice(0, 200);
    const dataSource = sourceFood.dataSource || 'MANUAL';

    await acquireIngredientNameLock(tx, `nf:${forkName}:${dataSource}`);
    const maxAgg = await tx.nutritionFood.aggregate({
      where: { name: forkName, dataSource },
      _max: { version: true },
    });
    const nextVersion = (maxAgg._max?.version ?? 0) + 1;

    const forked = await tx.nutritionFood.create({
      data: {
        name: forkName,
        nameEn: sourceFood.nameEn,
        displayNameZh: sourceFood.displayNameZh,
        category: sourceFood.category,
        dataSource,
        externalId: sourceFood.externalId,
        version: nextVersion,
        status: NutritionFoodStatus.VERIFIED,
        verifiedBy: params.actorId ?? null,
        verifiedAt: new Date(),
        createdBy: params.actorId ?? null,
        preparationState:
          params.preparationState !== undefined
            ? params.preparationState
            : sourceFood.preparationState,
        preparationStateLabel: sourceFood.preparationStateLabel,
        ediblePortionLabel: sourceFood.ediblePortionLabel,
        processingLabel: sourceFood.processingLabel,
        defaultSupplementTargets:
          sourceFood.defaultSupplementTargets == null
            ? Prisma.DbNull
            : (sourceFood.defaultSupplementTargets as Prisma.InputJsonValue),
        notes: sourceFood.notes,
        nutritionData: params.nutritionProfile as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    await tx.nutritionFoodMapping.update({
      where: { id: primary.id },
      data: { isPrimary: false },
    });

    await tx.nutritionFoodMapping.create({
      data: {
        nutritionFoodId: forked.id,
        ingredientId: params.ingredientId,
        yieldRate: primary.yieldRate,
        isPrimary: true,
        notes: primary.notes,
      },
    });

    let migratedDraftItemCount = 0;
    if (typeof tx.designRecipeItem?.updateMany === 'function') {
      const migrated = await tx.designRecipeItem.updateMany({
        where: {
          ingredientId: params.ingredientId,
          nutritionFoodId: primary.nutritionFoodId,
          designRecipe: { status: 'DRAFT' },
        },
        data: { nutritionFoodId: forked.id },
      });
      migratedDraftItemCount = migrated?.count ?? 0;
    }

    if (typeof tx.ingredientNutritionProfileHistory?.updateMany === 'function') {
      await tx.ingredientNutritionProfileHistory.updateMany({
        where: {
          ingredientId: params.ingredientId,
          nutritionFoodId: primary.nutritionFoodId,
        },
        data: { nutritionFoodId: forked.id },
      });
    }

    if (
      typeof tx.ingredientNutritionPreparationHistory?.findUnique ===
        'function' &&
      typeof tx.ingredientNutritionPreparationHistory?.updateMany === 'function'
    ) {
      const existingTarget =
        await tx.ingredientNutritionPreparationHistory.findUnique({
          where: {
            ingredientId_nutritionFoodId: {
              ingredientId: params.ingredientId,
              nutritionFoodId: forked.id,
            },
          },
          select: { id: true },
        });
      if (!existingTarget) {
        await tx.ingredientNutritionPreparationHistory.updateMany({
          where: {
            ingredientId: params.ingredientId,
            nutritionFoodId: primary.nutritionFoodId,
          },
          data: { nutritionFoodId: forked.id },
        });
      }
    }

    return {
      action: 'FORKED',
      previousNutritionFoodId: primary.nutritionFoodId,
      nutritionFoodId: forked.id,
      migratedDraftItemCount,
    };
  }

  /**
   * 删除营养原料
   */
  async remove(id: string): Promise<void> {
    const existing = await this.prisma.nutritionFood.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`营养原料 ${id} 不存在`);
    }

    await this.prisma.nutritionFood.delete({
      where: { id },
    });
  }

  /**
   * 验证营养原料
   */
  async verify(id: string, userId: string): Promise<NutritionFoodResponseDto> {
    const existing = await this.prisma.nutritionFood.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`营养原料 ${id} 不存在`);
    }

    const item = await this.prisma.nutritionFood.update({
      where: { id },
      data: {
        status: NutritionFoodStatus.VERIFIED,
        verifiedBy: userId,
        verifiedAt: new Date(),
      },
      include: {
        mappings: true,
      },
    });

    return this.toResponseDto(item);
  }

  /**
   * 废弃营养原料
   */
  async deprecate(id: string): Promise<NutritionFoodResponseDto> {
    const existing = await this.prisma.nutritionFood.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`营养原料 ${id} 不存在`);
    }

    const item = await this.prisma.nutritionFood.update({
      where: { id },
      data: {
        status: NutritionFoodStatus.DEPRECATED,
      },
      include: {
        mappings: true,
      },
    });

    return this.toResponseDto(item);
  }

  /**
   * 创建营养原料与采购原料的映射
   */
  async createMapping(
    nutritionFoodId: string,
    dto: CreateNutritionFoodMappingDto,
  ): Promise<NutritionFoodMappingResponseDto> {
    // 检查营养原料是否存在
    const nutritionFood = await this.prisma.nutritionFood.findUnique({
      where: { id: nutritionFoodId },
    });

    if (!nutritionFood) {
      throw new NotFoundException(`营养原料 ${nutritionFoodId} 不存在`);
    }

    // 检查采购原料是否存在
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: dto.ingredientId },
    });

    if (!ingredient) {
      throw new NotFoundException(`采购原料 ${dto.ingredientId} 不存在`);
    }

    // 检查映射是否已存在
    const existingMapping = await this.prisma.nutritionFoodMapping.findUnique({
      where: {
        nutritionFoodId_ingredientId: {
          nutritionFoodId,
          ingredientId: dto.ingredientId,
        },
      },
    });

    if (existingMapping) {
      throw new BadRequestException('该映射关系已存在');
    }

    const runCreateMapping = async (tx: Prisma.TransactionClient) => {
      // 如果设置为主要映射，先取消其他主要映射
      if (dto.isPrimary) {
        await tx.nutritionFoodMapping.updateMany({
          where: { ingredientId: dto.ingredientId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      const mapping = await tx.nutritionFoodMapping.create({
        data: {
          nutritionFoodId,
          ingredientId: dto.ingredientId,
          yieldRate: dto.yieldRate || 1.0,
          isPrimary: dto.isPrimary || false,
          notes: dto.notes,
        },
        include: {
          ingredient: {
            select: {
              id: true,
              name: true,
              type: true,
              purchaseUnit: true,
            },
          },
        },
      });

      if (dto.isPrimary) {
        await tx.ingredient.update({
          where: { id: dto.ingredientId },
          data: { nutritionProfile: nutritionFood.nutritionData as any },
        });

        const nutritionChanged = !areNutritionProfilesSemanticallyEqual(
          ingredient.nutritionProfile as any,
          nutritionFood.nutritionData as any,
        );
        if (
          nutritionChanged &&
          ingredient.type === 'SUPPLEMENT' &&
          this.supplementEquivalenceService
        ) {
          await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
            tx,
            dto.ingredientId,
            { id: 'system' },
            '绑定新主营养档案',
          );
        }
      }

      return mapping;
    };

    const mapping =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runCreateMapping(tx))
        : await runCreateMapping(this.prisma as unknown as Prisma.TransactionClient);

    return {
      id: mapping.id,
      nutritionFoodId: mapping.nutritionFoodId,
      ingredientId: mapping.ingredientId,
      yieldRate: mapping.yieldRate,
      isPrimary: mapping.isPrimary,
      notes: mapping.notes ?? undefined,
      ingredient: mapping.ingredient,
    };
  }

  /**
   * 删除映射
   */
  async removeMapping(
    nutritionFoodId: string,
    ingredientId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existingMapping = await tx.nutritionFoodMapping.findUnique({
        where: {
          nutritionFoodId_ingredientId: {
            nutritionFoodId,
            ingredientId,
          },
        },
      });

      if (!existingMapping) {
        throw new NotFoundException('营养档案映射不存在');
      }

      let fallbackMapping:
        | {
            id: string;
            nutritionFood: { nutritionData: Prisma.JsonValue };
          }
        | undefined;

      if (existingMapping.isPrimary) {
        const fallbackMappings = await tx.nutritionFoodMapping.findMany({
          where: {
            ingredientId,
            NOT: { nutritionFoodId },
          },
          include: {
            nutritionFood: true,
          },
          orderBy: [{ createdAt: 'asc' }],
          take: 1,
        });
        fallbackMapping = fallbackMappings[0];

        if (!fallbackMapping) {
          throw new BadRequestException(
            '不能删除唯一营养档案，请先新增其他档案或保留当前档案',
          );
        }
      }

      await tx.nutritionFoodMapping.delete({
        where: {
          nutritionFoodId_ingredientId: {
            nutritionFoodId,
            ingredientId,
          },
        },
      });

      if (fallbackMapping) {
        const currentIngredient =
          typeof tx.ingredient?.findUnique === 'function'
            ? await tx.ingredient.findUnique({
                where: { id: ingredientId },
                select: { type: true, nutritionProfile: true },
              })
            : null;
        await tx.nutritionFoodMapping.update({
          where: { id: fallbackMapping.id },
          data: { isPrimary: true },
        });
        await tx.ingredient.update({
          where: { id: ingredientId },
          data: {
            nutritionProfile: fallbackMapping.nutritionFood
              .nutritionData as any,
          },
        });
        const nutritionChanged = !areNutritionProfilesSemanticallyEqual(
          currentIngredient?.nutritionProfile as any,
          fallbackMapping.nutritionFood.nutritionData as any,
        );
        if (
          nutritionChanged &&
          currentIngredient?.type === 'SUPPLEMENT' &&
          this.supplementEquivalenceService
        ) {
          await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
            tx,
            ingredientId,
            { id: 'system' },
            '移除主营养档案后自动切换主档案',
          );
        }
      }
    });
  }

  async updateMapping(
    nutritionFoodId: string,
    ingredientId: string,
    dto: UpdateNutritionFoodMappingDto,
  ): Promise<NutritionFoodMappingResponseDto> {
    const existingMapping = await this.prisma.nutritionFoodMapping.findUnique({
      where: {
        nutritionFoodId_ingredientId: {
          nutritionFoodId,
          ingredientId,
        },
      },
      include: {
        nutritionFood: true,
        ingredient: {
          select: {
            id: true,
            name: true,
            type: true,
            purchaseUnit: true,
          },
        },
      },
    });

    if (!existingMapping) {
      throw new NotFoundException('营养档案映射不存在');
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.nutritionFoodMapping.updateMany({
          where: {
            ingredientId,
            isPrimary: true,
            NOT: { nutritionFoodId },
          },
          data: { isPrimary: false },
        });
      }

      const mapping = await tx.nutritionFoodMapping.update({
        where: {
          nutritionFoodId_ingredientId: {
            nutritionFoodId,
            ingredientId,
          },
        },
        data: {
          ...(dto.yieldRate !== undefined && { yieldRate: dto.yieldRate }),
          ...(dto.isPrimary !== undefined && { isPrimary: dto.isPrimary }),
          ...(dto.notes !== undefined && { notes: dto.notes }),
        },
        include: {
          ingredient: {
            select: {
              id: true,
              name: true,
              type: true,
              purchaseUnit: true,
            },
          },
        },
      });

      if (dto.isPrimary) {
        const currentIngredient =
          typeof tx.ingredient?.findUnique === 'function'
            ? await tx.ingredient.findUnique({
                where: { id: ingredientId },
                select: { type: true, nutritionProfile: true },
              })
            : null;
        await tx.ingredient.update({
          where: { id: ingredientId },
          data: {
            nutritionProfile: existingMapping.nutritionFood
              .nutritionData as any,
          },
        });
        const nutritionChanged = !areNutritionProfilesSemanticallyEqual(
          currentIngredient?.nutritionProfile as any,
          existingMapping.nutritionFood.nutritionData as any,
        );
        if (
          nutritionChanged &&
          (currentIngredient?.type ?? existingMapping.ingredient?.type) ===
            'SUPPLEMENT' &&
          this.supplementEquivalenceService
        ) {
          await this.supplementEquivalenceService.demoteForMemberNutritionChangeInTx(
            tx,
            ingredientId,
            { id: 'system' },
            '切换主营养档案映射',
          );
        }
      }

      return {
        id: mapping.id,
        nutritionFoodId: mapping.nutritionFoodId,
        ingredientId: mapping.ingredientId,
        yieldRate: mapping.yieldRate,
        isPrimary: mapping.isPrimary,
        notes: mapping.notes ?? undefined,
        ingredient: mapping.ingredient,
      };
    });
  }

  /**
   * 从USDA数据库搜索食材
   */
  async searchUSDA(query: string): Promise<USDAFoodSearchResultDto[]> {
    const apiKey = process.env.USDA_API_KEY;

    if (!apiKey) {
      throw new BadRequestException('USDA API密钥未配置');
    }

    try {
      const response = await fetch(
        `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${apiKey}&query=${encodeURIComponent(query)}&pageSize=25&dataType=Foundation,SR Legacy`,
        {
          headers: {
            Accept: 'application/json',
          },
        },
      );

      if (!response.ok) {
        throw new BadRequestException('USDA API请求失败');
      }

      const data = await response.json();

      return (data.foods || []).map(
        (food: any): USDAFoodSearchResultDto => ({
          fdcId: food.fdcId?.toString() || '',
          description: food.description || '',
          scientificName: food.scientificName || undefined,
          dataType: food.dataType || '',
          foodCategory: food.foodCategory || undefined,
          brandOwner: food.brandOwner || undefined,
        }),
      );
    } catch (error) {
      console.error('USDA API error:', error);
      throw new BadRequestException(
        `USDA搜索失败: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * 从USDA导入营养数据
   */
  async importFromUSDA(
    fdcId: string,
    name: string,
    category: NutritionFoodCategory,
    userId?: string,
  ): Promise<NutritionFoodResponseDto> {
    const apiKey = process.env.USDA_API_KEY;

    if (!apiKey) {
      throw new BadRequestException('USDA API密钥未配置');
    }

    try {
      // 获取详细的营养数据
      const response = await fetch(
        `https://api.nal.usda.gov/fdc/v1/food/${fdcId}?api_key=${apiKey}`,
        {
          headers: {
            Accept: 'application/json',
          },
        },
      );

      if (!response.ok) {
        throw new BadRequestException('USDA API请求失败');
      }

      const food = await response.json();

      // New USDA imports use the structured governance mapping so source units
      // and conversion evidence are retained for later confirmation.
      const nutritionData = mapUsdaNutrientsToNutritionProfile(
        food.foodNutrients || [],
      );
      attachUsdaFdcProfileMetadata(nutritionData, {
        externalId: String(food.fdcId ?? fdcId),
        sourceVersion: buildUsdaFdcSourceVersion(food.publicationDate),
        sourceTitle: food.description ?? name,
        confidenceLevel: 'MEDIUM',
      });

      // 创建营养原料
      const item = await this.prisma.nutritionFood.create({
        data: {
          name,
          category,
          dataSource: 'USDA',
          externalId: fdcId,
          nutritionData: nutritionData as any,
          createdBy: userId,
          status: NutritionFoodStatus.PENDING,
        },
        include: {
          mappings: true,
        },
      });

      return this.toResponseDto(item);
    } catch (error) {
      console.error('USDA import error:', error);
      throw new BadRequestException(
        `USDA导入失败: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Legacy flat USDA parser retained only for historical payload
   * compatibility. New imports must use mapUsdaNutrientsToNutritionProfile().
   */
  private parseUSDANutrients(nutrients: any[]): Record<string, number> {
    const result: Record<string, number> = {};

    // USDA营养素ID映射
    const nutrientMap: Record<number, string> = {
      1003: 'protein_g', // Protein
      1004: 'fat_g', // Total lipid (fat)
      1005: 'carbs_g', // Carbohydrate, by difference
      1079: 'fiber_g', // Fiber, total dietary
      1008: 'energy_kcal', // Energy
      1092: 'sodium_mg', // Sodium, Na
      1093: 'potassium_mg', // Potassium, K
      1087: 'calcium_mg', // Calcium, Ca
      1091: 'phosphorus_mg', // Phosphorus, P
      1090: 'magnesium_mg', // Magnesium, Mg
      1089: 'iron_mg', // Iron, Fe
      1095: 'zinc_mg', // Zinc, Zn
      1098: 'copper_mg', // Copper, Cu
      1102: 'manganese_mg', // Manganese, Mn
      1106: 'selenium_mcg', // Selenium, Se
      1103: 'iodine_mcg', // Iodine, I
      1104: 'vitamin_a_iu', // Vitamin A, IU
      1114: 'vitamin_d3_iu', // Vitamin D (D2 + D3)
      1109: 'vitamin_e_iu', // Vitamin E (alpha-tocopherol)
      1165: 'vitamin_b1_mg', // Thiamin
      1166: 'vitamin_b2_mg', // Riboflavin
      1167: 'vitamin_b3_mg', // Niacin
      1170: 'vitamin_b5_mg', // Pantothenic acid
      1175: 'vitamin_b6_mg', // Vitamin B-6
      1178: 'vitamin_b12_mcg', // Vitamin B-12
      1213: 'folate_mcg', // Folate, total
      1180: 'choline_mg', // Choline, total
    };

    for (const nutrient of nutrients) {
      const nutrientId = nutrient.nutrient?.id;
      const amount = nutrient.amount;

      if (nutrientId && amount !== undefined && nutrientMap[nutrientId]) {
        result[nutrientMap[nutrientId]] = amount;
      }
    }

    return result;
  }

  /**
   * 转换为响应DTO
   */
  private toResponseDto(item: any): NutritionFoodResponseDto {
    return {
      id: item.id,
      name: item.name,
      nameEn: item.nameEn ?? undefined,
      displayNameZh: item.displayNameZh ?? undefined,
      displayNameZhSource: item.displayNameZhSource ?? undefined,
      displayNameZhReviewedAt: item.displayNameZhReviewedAt ?? undefined,
      displayNameZhReviewedBy: item.displayNameZhReviewedBy ?? undefined,
      category: item.category,
      dataSource: item.dataSource,
      preparationState: item.preparationState ?? undefined,
      preparationStateLabel: item.preparationStateLabel ?? undefined,
      ediblePortionLabel: item.ediblePortionLabel ?? undefined,
      processingLabel: item.processingLabel ?? undefined,
      externalId: item.externalId ?? undefined,
      version: item.version,
      status: item.status,
      nutritionData: item.nutritionData,
      defaultSupplementTargets:
        (item.defaultSupplementTargets as any) ?? undefined,
      notes: item.notes ?? undefined,
      createdBy: item.createdBy ?? undefined,
      verifiedBy: item.verifiedBy ?? undefined,
      verifiedAt: item.verifiedAt ?? undefined,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      mappings: item.mappings?.map(
        (m: any): NutritionFoodMappingResponseDto => ({
          id: m.id,
          nutritionFoodId: m.nutritionFoodId,
          ingredientId: m.ingredientId,
          yieldRate: m.yieldRate,
          isPrimary: m.isPrimary,
          notes: m.notes ?? undefined,
          ingredient: m.ingredient,
        }),
      ),
    };
  }
}
