/**
 * 试吃装商品（目录）
 *
 * 规则：
 * 1. 仅允许选择 status = PUBLIC 的公开食谱最新版本（严禁选入 PRIVATE_CUSTOM 或 DRAFT）。
 * 2. 全系统唯一标准规格：每道食谱固定 2 袋 × 100g（忽略调用方传入的旧规格字段）。
 * 3. 顾客端极简无噪音：不返回 unitListPrice / availableSets / soldOut，仅返回实时算出的
 *    unitPrice、estimatedShippingDate 与 isShipsToday，且 0 库存照常下单（后台自动排产 40 袋）。
 */

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import type { IOrderPricingSnapshotRepository } from '../../domain/order-pricing-snapshot/order-pricing-snapshot.repository.interface';
import {
  buildTastingPackOrderSnapshot,
  TASTING_PACK_SNAPSHOT_KIND,
} from './tasting-pack-snapshot';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RECIPE_REPOSITORY } from '../dog/dog.service';
import {
  TASTING_PACK_BAGS_PER_RECIPE,
  TASTING_PACK_MAX_SETS_PER_ORDER,
  TASTING_PACK_SPEC_G,
  TastingPackConfigService,
} from './tasting-pack-config.service';
import {
  TastingPackPricingService,
  type TastingPackQuote,
} from './tasting-pack-pricing.service';

export const TASTING_PACK_SHIPPING_ESTIMATOR =
  'TASTING_PACK_SHIPPING_ESTIMATOR';

export interface TastingPackShippingEstimate {
  estimatedShippingDate: string;
  isShipsToday: boolean;
  hasStockShortfall: boolean;
  targetProductionDate: Date | null;
}

export interface TastingPackShippingEstimatorPort {
  computeSmartShippingEstimate(params: {
    recipeIds: string[];
    sets: number;
    bagsPerRecipe?: number;
    now?: Date;
  }): Promise<TastingPackShippingEstimate>;
}

export interface TastingPackItemInput {
  recipeId: string;
  sortOrder?: number;
}

export interface UpsertTastingPackDto {
  name: string;
  subtitle?: string | null;
  coverImageUrl?: string | null;
  detailImages?: unknown;
  /** 兼容旧入参但应用层强制锁定为 2 */
  bagsPerRecipe?: number;
  /** 兼容旧入参但应用层强制锁定为 100 */
  packSpecG?: number;
  manualPrice?: number | null;
  sortOrder?: number;
  items: TastingPackItemInput[];
}

export interface TastingPackItemView {
  id: string;
  recipeId: string;
  sortOrder: number;
  name: string;
  coverImageUrl: string | null;
  sellingPoint: string | null;
  mainIngredientsSummary: string | null;
  /** 本道食谱全部原料及补剂名称（用于试吃装过敏原完整校验） */
  ingredientNames?: string[];
  energyDensityKcalPerKg: number | null;
  nutritionStandard: string | null;
}

export interface TastingPackAdminView {
  id: string;
  code: string;
  name: string;
  subtitle: string | null;
  coverImageUrl: string | null;
  detailImages: unknown;
  status: string;
  bagsPerRecipe: number;
  packSpecG: number;
  manualPrice: number | null;
  sortOrder: number;
  totalNetWeightG: number;
  totalPacks: number;
  items: TastingPackItemView[];
  createdAt: string;
  updatedAt: string;
}

export interface TastingPackShelfView extends TastingPackAdminView {
  /** 单次购买内部防误触上限（固定 10 套） */
  maxSetsPerOrder: number;
  /** 一套商品实收价（不含运费） */
  unitPrice: number;
  /** 预计发货日期（YYYY-MM-DD） */
  estimatedShippingDate: string;
  /** 是否今日发货（仅用于前端展示「预计 X月X日（今日）发货」） */
  isShipsToday: boolean;
  /** 成品保质期（月），读取 TastingPackConfig.shelfLifeMonths */
  shelfLifeMonths: number;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

@Injectable()
export class TastingPackService {
  private readonly logger = new Logger(TastingPackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TastingPackConfigService,
    private readonly pricingService: TastingPackPricingService,
    @Inject(RECIPE_REPOSITORY)
    private readonly recipeRepository: {
      findLatestPublicById(id: string): Promise<any>;
    },
    @Inject('IOrderPricingSnapshotRepository')
    private readonly pricingSnapshotRepository: IOrderPricingSnapshotRepository,
    @Optional()
    @Inject(TASTING_PACK_SHIPPING_ESTIMATOR)
    private readonly shippingEstimator?: TastingPackShippingEstimatorPort,
  ) {}

  // ==========================================================
  // 后台
  // ==========================================================

  async listForAdmin(): Promise<TastingPackAdminView[]> {
    const packs = await this.prisma.tastingPack.findMany({
      include: { items: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return packs.map((pack) => this.toAdminView(pack));
  }

  async getForAdmin(id: string): Promise<TastingPackAdminView> {
    const pack = await this.prisma.tastingPack.findUnique({
      where: { id },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!pack) {
      throw new NotFoundException(`试吃装不存在: ${id}`);
    }
    return this.toAdminView(pack);
  }

  async create(
    dto: UpsertTastingPackDto,
    operatorId?: string | null,
  ): Promise<TastingPackAdminView> {
    this.assertUpsertDto(dto);
    const itemSnapshots = await this.buildItemSnapshots(dto.items);

    const pack = await this.prisma.tastingPack.create({
      data: {
        code: await this.nextCode(),
        name: dto.name.trim(),
        subtitle: dto.subtitle?.trim() || null,
        coverImageUrl: dto.coverImageUrl || null,
        detailImages: (dto.detailImages ?? null) as any,
        status: 'DRAFT',
        bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
        packSpecG: TASTING_PACK_SPEC_G,
        manualPrice: this.toDecimalOrNull(dto.manualPrice),
        maxSetsOverride: null,
        sortOrder: dto.sortOrder ?? 0,
        createdById: operatorId ?? null,
        items: {
          create: itemSnapshots.map((item, index) => ({
            recipeId: item.recipeId,
            recipeSnapshot: item.snapshot as any,
            sortOrder: dto.items[index]?.sortOrder ?? index,
          })),
        },
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });

    this.logger.log(`[TastingPack] 新建试吃装 ${pack.code} ${pack.name}`);
    return this.toAdminView(pack);
  }

  async update(
    id: string,
    dto: UpsertTastingPackDto,
  ): Promise<TastingPackAdminView> {
    this.assertUpsertDto(dto);
    const existing = await this.prisma.tastingPack.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`试吃装不存在: ${id}`);
    }

    const itemSnapshots = await this.buildItemSnapshots(dto.items);

    const pack = await this.prisma.$transaction(async (tx) => {
      await tx.tastingPackItem.deleteMany({ where: { tastingPackId: id } });
      await tx.tastingPackItem.createMany({
        data: itemSnapshots.map((item, index) => ({
          tastingPackId: id,
          recipeId: item.recipeId,
          recipeSnapshot: item.snapshot as any,
          sortOrder: dto.items[index]?.sortOrder ?? index,
        })),
      });

      return tx.tastingPack.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          subtitle: dto.subtitle?.trim() || null,
          coverImageUrl: dto.coverImageUrl || null,
          detailImages: (dto.detailImages ?? null) as any,
          bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
          packSpecG: TASTING_PACK_SPEC_G,
          manualPrice: this.toDecimalOrNull(dto.manualPrice),
          maxSetsOverride: null,
          sortOrder: dto.sortOrder ?? existing.sortOrder,
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });
    });

    return this.toAdminView(pack);
  }

  async publish(id: string): Promise<TastingPackAdminView> {
    const pack = await this.prisma.tastingPack.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!pack) {
      throw new NotFoundException(`试吃装不存在: ${id}`);
    }
    if (pack.items.length === 0) {
      throw new BadRequestException('没有配菜的试吃装不能上架');
    }

    const updated = await this.prisma.tastingPack.update({
      where: { id },
      data: { status: 'ACTIVE' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    this.logger.log(`[TastingPack] 上架 ${updated.code}`);
    return this.toAdminView(updated);
  }

  async unpublish(id: string): Promise<TastingPackAdminView> {
    const updated = await this.prisma.tastingPack.update({
      where: { id },
      data: { status: 'INACTIVE' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    return this.toAdminView(updated);
  }

  async remove(id: string): Promise<void> {
    const [batchCount, orderItemCount, planCount] = await Promise.all([
      this.prisma.tastingPackStockBatch.count({
        where: { tastingPackId: id },
      }),
      typeof this.prisma.orderItem?.count === 'function'
        ? this.prisma.orderItem.count({ where: { tastingPackId: id } })
        : Promise.resolve(0),
      typeof this.prisma.tastingPackProductionPlan?.count === 'function'
        ? this.prisma.tastingPackProductionPlan.count({
            where: { tastingPackId: id },
          })
        : Promise.resolve(0),
    ]);
    if (batchCount > 0) {
      throw new ConflictException(
        '该试吃装已有历史库存批次记录，不能删除。请改为「下架」',
      );
    }
    if (orderItemCount > 0 || planCount > 0) {
      throw new ConflictException(
        '该试吃装已有历史订单或排产记录，不能删除。请改为「下架」',
      );
    }
    await this.prisma.tastingPack.delete({ where: { id } });
    this.logger.warn(`[TastingPack] 删除试吃装 ${id}`);
  }

  /** 后台试算：这套菜按当前目标利润率算出的成本明细与售价 */
  async quoteForPack(id: string, sets = 1): Promise<TastingPackQuote> {
    const pack = await this.loadPackWithItems(id);
    return this.buildQuote(pack, sets);
  }

  // ==========================================================
  // 顾客端
  // ==========================================================

  async listShelf(): Promise<TastingPackShelfView[]> {
    const packs = await this.prisma.tastingPack.findMany({
      where: { status: 'ACTIVE' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });

    const result: TastingPackShelfView[] = [];
    for (const pack of packs) {
      try {
        result.push(await this.toShelfView(pack));
      } catch (error) {
        this.logger.warn(
          `[TastingPack] 货架跳过无法算价的商品 ${pack.code} (${pack.id}): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return result;
  }

  async getShelfItem(idOrCode: string): Promise<TastingPackShelfView> {
    const pack = await this.prisma.tastingPack.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [{ id: idOrCode }, { code: idOrCode }],
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!pack) {
      throw new NotFoundException('试吃装不存在或已下架');
    }
    return this.toShelfView(pack);
  }

  /**
   * 游客/顾客免快照轻量预览：按套数实时返回单价、总额与预计发货日期，不写 OrderPricingSnapshot。
   */
  async previewShelfItem(
    idOrCode: string,
    rawSets: number,
  ): Promise<{
    sets: number;
    unitPrice: number;
    amountProduct: number;
    amountShipping: number;
    amountTotal: number;
    maxSetsPerOrder: number;
    estimatedShippingDate: string;
    isShipsToday: boolean;
  }> {
    const pack = await this.prisma.tastingPack.findFirst({
      where: {
        status: 'ACTIVE',
        OR: [{ id: idOrCode }, { code: idOrCode }],
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!pack) {
      throw new NotFoundException('试吃装不存在或已下架');
    }
    const sets = Math.min(
      TASTING_PACK_MAX_SETS_PER_ORDER,
      Math.max(1, Math.floor(Number(rawSets) || 1)),
    );
    const recipeIds = (pack.items ?? []).map((item: any) => item.recipeId);
    const [quote, shippingEstimate] = await Promise.all([
      this.buildQuote(pack, sets),
      this.estimateShipping(recipeIds, sets),
    ]);
    return {
      sets,
      unitPrice: quote.unitPrice,
      amountProduct: quote.amountProduct,
      amountShipping: quote.amountShipping,
      amountTotal: quote.amountTotal,
      maxSetsPerOrder: TASTING_PACK_MAX_SETS_PER_ORDER,
      estimatedShippingDate: shippingEstimate.estimatedShippingDate,
      isShipsToday: shippingEstimate.isShipsToday,
    };
  }

  /**
   * 生成购买报价（下单前最后一步，锁定 15 分钟价格与预计发货日快照）。
   * 无论库存是否充足都允许报价与下单，绝不因 0 库存阻断顾客。
   */
  async createPurchaseQuote(params: {
    idOrCode: string;
    sets: number;
    addressId?: string | null;
    customerId: string;
  }): Promise<{
    snapshotId: string;
    sets: number;
    unitPrice: number;
    amountProduct: number;
    amountShipping: number;
    amountTotal: number;
    maxSetsPerOrder: number;
    estimatedShippingDate: string;
    isShipsToday: boolean;
  }> {
    const shelfItem = await this.getShelfItem(params.idOrCode);

    const { pack, maxSetsPerOrder } = await this.assertPurchasable({
      tastingPackId: shelfItem.id,
      sets: params.sets,
    });

    const sets = Number(params.sets);
    const recipeIds = pack.items.map((item: any) => item.recipeId);
    const [quote, shippingEstimate] = await Promise.all([
      this.buildQuote(pack, sets),
      this.estimateShipping(recipeIds, sets),
    ]);

    const snapshot = await this.pricingSnapshotRepository.create({
      customerId: params.customerId,
      requestParams: {
        kind: TASTING_PACK_SNAPSHOT_KIND,
        tastingPackId: pack.id,
        sets,
        addressId: params.addressId ?? null,
      },
      pricingResult: {
        amountProduct: quote.amountProduct,
        amountShipping: quote.amountShipping,
        amountTotal: quote.amountTotal,
        unitPrice: quote.unitPrice,
        unitCost: quote.unitCost,
        costBreakdown: quote.costBreakdown,
        estimatedShippingDate: shippingEstimate.estimatedShippingDate,
        isShipsToday: shippingEstimate.isShipsToday,
        packSnapshot: buildTastingPackOrderSnapshot({
          id: pack.id,
          code: pack.code,
          name: pack.name,
          bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
          packSpecG: TASTING_PACK_SPEC_G,
          items: pack.items as any,
        }),
      },
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    });

    return {
      snapshotId: snapshot.id,
      sets,
      unitPrice: quote.unitPrice,
      amountProduct: quote.amountProduct,
      amountShipping: quote.amountShipping,
      amountTotal: quote.amountTotal,
      maxSetsPerOrder,
      estimatedShippingDate: shippingEstimate.estimatedShippingDate,
      isShipsToday: shippingEstimate.isShipsToday,
    };
  }

  /** 下单前校验：仅校验在架状态与内部 10 套防误触上限（不再拦截 0 库存） */
  async assertPurchasable(params: {
    tastingPackId: string;
    sets: number;
  }): Promise<{ pack: any; maxSetsPerOrder: number }> {
    const pack = await this.prisma.tastingPack.findUnique({
      where: { id: params.tastingPackId },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!pack) {
      throw new NotFoundException(`试吃装不存在: ${params.tastingPackId}`);
    }
    if (pack.status !== 'ACTIVE') {
      throw new BadRequestException('该试吃装已下架');
    }
    if (pack.items.length === 0) {
      throw new BadRequestException('该试吃装没有配菜，无法下单');
    }

    const sets = Number(params.sets);
    if (!Number.isInteger(sets) || sets <= 0) {
      throw new BadRequestException('购买套数必须是大于 0 的整数');
    }

    const maxSetsPerOrder = TASTING_PACK_MAX_SETS_PER_ORDER;
    if (sets > maxSetsPerOrder) {
      throw new BadRequestException(
        `试吃装单次最多购买 ${maxSetsPerOrder} 套`,
      );
    }

    return { pack, maxSetsPerOrder };
  }

  /** 把商品转成定价服务的输入规格（固定 1 袋 × 100g） */
  buildSpecs(pack: {
    items: Array<{ recipeId: string }>;
  }): Array<{ recipeId: string; packageCount: number; packageSpecG: number }> {
    return pack.items.map((item) => ({
      recipeId: item.recipeId,
      packageCount: TASTING_PACK_BAGS_PER_RECIPE,
      packageSpecG: TASTING_PACK_SPEC_G,
    }));
  }

  // ==========================================================
  // 内部
  // ==========================================================

  private async loadPackWithItems(id: string) {
    const pack = await this.prisma.tastingPack.findUnique({
      where: { id },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!pack) {
      throw new NotFoundException(`试吃装不存在: ${id}`);
    }
    return pack;
  }

  private async buildQuote(
    pack: {
      id: string;
      manualPrice: unknown;
      items: Array<{ recipeId: string }>;
    },
    sets: number,
  ): Promise<TastingPackQuote> {
    return this.pricingService.quote({
      specs: this.buildSpecs(pack),
      sets,
      manualUnitPrice:
        pack.manualPrice === null || pack.manualPrice === undefined
          ? null
          : Number(pack.manualPrice),
    });
  }

  private async estimateShipping(
    recipeIds: string[],
    sets: number,
  ): Promise<TastingPackShippingEstimate> {
    if (this.shippingEstimator) {
      return this.shippingEstimator.computeSmartShippingEstimate({
        recipeIds,
        sets,
        bagsPerRecipe: TASTING_PACK_BAGS_PER_RECIPE,
      });
    }
    const now = new Date();
    const fallback = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    return {
      estimatedShippingDate: fallback.toISOString().slice(0, 10),
      isShipsToday: false,
      hasStockShortfall: true,
      targetProductionDate: null,
    };
  }

  private async toShelfView(pack: any): Promise<TastingPackShelfView> {
    const recipeIds = (pack.items ?? []).map((item: any) => item.recipeId);
    const [quote, shippingEstimate, config, ingredientNamesByRecipeId] =
      await Promise.all([
        this.buildQuote(pack, 1),
        this.estimateShipping(recipeIds, 1),
        this.configService.getConfig(),
        this.loadRecipeIngredientNamesMap(pack.items ?? []),
      ]);

    const adminView = this.toAdminView(pack);
    const enrichedItems = adminView.items.map((item) => {
      // B-2 & H-5 修复：试吃装算价与备货始终按最新 PUBLIC 版本执行，
      // 过敏原校验优先读取最新 PUBLIC 版本的实时完整原料清单；
      // 仅当实时查询为空（例如单测未 mock 或历史下架）时才退回展示快照。
      const latestNames = ingredientNamesByRecipeId.get(item.recipeId);
      if (latestNames && latestNames.length > 0) {
        return {
          ...item,
          ingredientNames: latestNames,
        };
      }
      return {
        ...item,
        ingredientNames:
          Array.isArray(item.ingredientNames) && item.ingredientNames.length > 0
            ? item.ingredientNames
            : [],
      };
    });

    return {
      ...adminView,
      items: enrichedItems,
      maxSetsPerOrder: TASTING_PACK_MAX_SETS_PER_ORDER,
      unitPrice: quote.unitPrice,
      estimatedShippingDate: shippingEstimate.estimatedShippingDate,
      isShipsToday: shippingEstimate.isShipsToday,
      shelfLifeMonths: config.shelfLifeMonths ?? 6,
    };
  }

  private async loadRecipeIngredientNamesMap(
    items: Array<{ recipeId: string; recipeSnapshot?: any }>,
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    const targetRecipeIds = Array.from(
      new Set(items.map((item) => item.recipeId).filter(Boolean)),
    );

    if (targetRecipeIds.length === 0) {
      return result;
    }

    // 优先批量查询每道菜当前最新 PUBLIC 版本的配方原料（严格隔离历史废弃版与未发布 DRAFT）
    if (this.prisma.recipe?.findMany) {
      const publicRecipes = await this.prisma.recipe.findMany({
        where: {
          recipeId: { in: targetRecipeIds },
          status: 'PUBLIC',
        },
        orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
        select: {
          recipeId: true,
          version: true,
          items: {
            select: {
              ingredient: { select: { name: true } },
            },
          },
        },
      });

      const seenRecipeIds = new Set<string>();
      for (const recipe of publicRecipes) {
        if (seenRecipeIds.has(recipe.recipeId)) continue;
        seenRecipeIds.add(recipe.recipeId);
        const names = Array.from(
          new Set(
            (recipe.items ?? [])
              .map((row: any) => String(row?.ingredient?.name || '').trim())
              .filter(Boolean),
          ),
        );
        if (names.length > 0) {
          result.set(recipe.recipeId, names);
        }
      }
      return result;
    }

    // 兜底：若只挂载了 recipeItem（如部分轻单测），按快照版本精准过滤避免跨版本串味
    if (!this.prisma.recipeItem?.findMany) {
      return result;
    }

    const versionByRecipeId = new Map<string, number>();
    for (const item of items) {
      const ver = Number((item.recipeSnapshot as any)?.version);
      if (item.recipeId && Number.isFinite(ver) && ver > 0) {
        versionByRecipeId.set(item.recipeId, ver);
      }
    }

    const rows = await this.prisma.recipeItem.findMany({
      where: { recipeId: { in: targetRecipeIds } },
      select: {
        recipeId: true,
        recipeVersion: true,
        ingredient: { select: { name: true } },
      },
    });

    for (const row of rows as any[]) {
      const expectedVersion = versionByRecipeId.get(row.recipeId);
      if (
        expectedVersion !== undefined &&
        row.recipeVersion !== undefined &&
        row.recipeVersion !== expectedVersion
      ) {
        continue;
      }
      const name = String(row.ingredient?.name || '').trim();
      if (!name) continue;
      const list = result.get(row.recipeId) ?? [];
      if (!list.includes(name)) list.push(name);
      result.set(row.recipeId, list);
    }

    return result;
  }

  private toAdminView(pack: any): TastingPackAdminView {
    const items: TastingPackItemView[] = (pack.items ?? []).map((item: any) => {
      const snapshot = (item.recipeSnapshot ?? {}) as Record<string, any>;
      return {
        id: item.id,
        recipeId: item.recipeId,
        sortOrder: item.sortOrder,
        name: snapshot.name ?? '未知食谱',
        coverImageUrl: snapshot.coverImageUrl ?? null,
        sellingPoint: snapshot.sellingPoint ?? null,
        mainIngredientsSummary: snapshot.mainIngredientsSummary ?? null,
        ingredientNames: Array.isArray(snapshot.allIngredientNames)
          ? snapshot.allIngredientNames
          : undefined,
        energyDensityKcalPerKg:
          typeof snapshot.energyDensityKcalPerKg === 'number'
            ? snapshot.energyDensityKcalPerKg
            : null,
        nutritionStandard: snapshot.nutritionStandard ?? null,
      };
    });

    const bagsPerRecipe = TASTING_PACK_BAGS_PER_RECIPE;
    const packSpecG = TASTING_PACK_SPEC_G;
    const totalPacks = items.length * bagsPerRecipe;

    return {
      id: pack.id,
      code: pack.code,
      name: pack.name,
      subtitle: pack.subtitle ?? null,
      coverImageUrl: pack.coverImageUrl ?? null,
      detailImages: pack.detailImages ?? null,
      status: pack.status,
      bagsPerRecipe,
      packSpecG,
      manualPrice:
        pack.manualPrice === null || pack.manualPrice === undefined
          ? null
          : Number(pack.manualPrice),
      sortOrder: pack.sortOrder ?? 0,
      totalNetWeightG: totalPacks * packSpecG,
      totalPacks,
      items,
      createdAt: pack.createdAt.toISOString(),
      updatedAt: pack.updatedAt.toISOString(),
    };
  }

  private assertUpsertDto(dto: UpsertTastingPackDto): void {
    if (!dto.name || !dto.name.trim()) {
      throw new BadRequestException('试吃装名称不能为空');
    }
    if (dto.name.trim().length > 100) {
      throw new BadRequestException('试吃装名称不能超过 100 个字');
    }
    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('试吃装至少要配一道菜');
    }
    if (dto.items.length > 12) {
      throw new BadRequestException('试吃装最多配 12 道菜');
    }

    const ids = dto.items.map((item) => item.recipeId);
    if (ids.some((id) => !id)) {
      throw new BadRequestException('配菜缺少食谱编号');
    }
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('同一道菜不能重复配置');
    }

    if (dto.manualPrice !== undefined && dto.manualPrice !== null) {
      const price = Number(dto.manualPrice);
      if (!Number.isFinite(price) || price <= 0) {
        throw new BadRequestException('手动定价必须大于 0');
      }
    }
  }

  private async buildItemSnapshots(
    items: TastingPackItemInput[],
  ): Promise<Array<{ recipeId: string; snapshot: Record<string, any> }>> {
    const loadedRecipes: Array<{ recipeId: string; recipe: any }> = [];

    for (const item of items) {
      const recipe = await this.recipeRepository.findLatestPublicById(
        item.recipeId,
      );
      if (!recipe) {
        throw new BadRequestException(
          `食谱 ${item.recipeId} 没有已公开的版本，不能组进对外售卖的试吃装`,
        );
      }
      loadedRecipes.push({ recipeId: item.recipeId, recipe });
    }

    const ingredientIds = Array.from(
      new Set(
        loadedRecipes.flatMap(({ recipe }) =>
          (recipe.items ?? [])
            .map((ri: any) => ri.ingredientId)
            .filter(Boolean),
        ),
      ),
    );

    const ingredientMap = new Map<string, { name: string; type: string }>();
    if (ingredientIds.length > 0 && this.prisma.ingredient?.findMany) {
      const rows = await this.prisma.ingredient.findMany({
        where: { id: { in: ingredientIds } },
        select: { id: true, name: true, type: true },
      });
      for (const row of rows) {
        ingredientMap.set(row.id, { name: row.name, type: row.type });
      }
    }

    return loadedRecipes.map(({ recipeId, recipe }) => {
      const foodIngredients = (recipe.items ?? [])
        .map((ri: any) => {
          const meta = ingredientMap.get(ri.ingredientId);
          return {
            name: meta?.name ?? ri.ingredientName ?? null,
            type: meta?.type ?? ri.ingredientType ?? 'FOOD',
            ratio: Number(ri.ratioPercent ?? ri.exampleWeight ?? 0),
          };
        })
        .filter((entry: any) => entry.name && entry.type === 'FOOD')
        .sort((a: any, b: any) => b.ratio - a.ratio);

      const allIngredientNames = Array.from(
        new Set(
          (recipe.items ?? [])
            .map((ri: any) => {
              const meta = ingredientMap.get(ri.ingredientId);
              return String(meta?.name ?? ri.ingredientName ?? '').trim();
            })
            .filter(Boolean),
        ),
      );

      const mainIngredientsSummary =
        foodIngredients.length > 0
          ? foodIngredients
              .slice(0, 5)
              .map((entry: any) => entry.name)
              .join('、')
          : null;

      return {
        recipeId,
        snapshot: {
          recipeId: recipe.recipeId ?? recipe.id,
          name: recipe.name,
          version: recipe.version,
          coverImageUrl: recipe.coverImageUrl ?? null,
          sellingPoint: recipe.sellingPoint ?? null,
          mainIngredientsSummary,
          allIngredientNames,
          energyDensityKcalPerKg:
            typeof recipe.energyDensityKcalPerKg === 'number'
              ? recipe.energyDensityKcalPerKg
              : null,
          nutritionStandard: recipe.nutritionStandard ?? null,
          capturedAt: new Date().toISOString(),
        },
      };
    });
  }

  private toDecimalOrNull(value: number | null | undefined): string | null {
    if (value === undefined || value === null) return null;
    return Number(value).toFixed(2);
  }

  private async nextCode(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const bytes = randomBytes(6);
      let code = 'TP';
      for (let i = 0; i < 6; i += 1) {
        code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }

      const exists = await this.prisma.tastingPack.findUnique({
        where: { code },
        select: { id: true },
      });
      if (!exists) return code;
    }
    throw new ConflictException('生成试吃装编号失败，请重试');
  }
}
