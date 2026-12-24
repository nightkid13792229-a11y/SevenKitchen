/**
 * DIY Sheet Storage Application Service
 * DIY制作单存储服务（用于保存、查询制作单）
 */

import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CreateDIYSheetDto,
  DIYSheetResponseDto,
} from '../../interfaces/dto/diy-sheets.dto';
import { resolveMergedRecipeId } from '../../domain/recipe/merged-recipe-id-alias';
import { computeSheetTotalWeightG } from '../supplement-shop/supplement-sheet-weight.util';

@Injectable()
export class DIYSheetStorageService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 创建DIY制作单（幂等：同一用户+食谱+狗狗组合已存在时更新）
   */
  async create(
    userId: string,
    dto: CreateDIYSheetDto,
  ): Promise<DIYSheetResponseDto> {
    /**
     * 食谱必须真实存在（2026-11-17）。
     *
     * 为什么加：页面在食谱详情取不到时仍会走到自动保存，客户端手上只有 URL 里的编号，
     * 于是存出一张 `recipe_name` 为空、采购清单为 0 行的空单；合并历史重复食谱编号后，
     * 老链接 / 老页面带的旧编号正好会踩到这里（当天就存出过一张）。
     * 宁可让保存失败（页面本来也是"加载食谱失败"），也不要污染制作单列表。
     */
    const recipe = await this.prisma.recipe.findFirst({
      where: { recipeId: dto.recipeId },
      select: { recipeId: true, coverImageUrl: true },
      orderBy: { version: 'desc' },
    });
    if (!recipe) {
      throw new BadRequestException('食谱不存在或已下架');
    }
    const metaMap = await this.loadRecipeMetaMap([dto.recipeId]);
    const recipeMeta = metaMap.get(dto.recipeId);
    const recipeCoverImageUrl =
      recipeMeta?.coverImageUrl ??
      this.normalizeCoverUrl(recipe.coverImageUrl);
    const recipeUnpublished = recipeMeta?.unpublished ?? false;

    // 验证狗狗是否存在
    const dog = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        dogs: {
          where: { id: dto.dogId },
          select: { id: true, name: true },
        },
      },
    });

    if (!dog || dog.dogs.length === 0) {
      throw new BadRequestException('狗狗不存在');
    }

    const dogName = dog.dogs[0].name;

    // 同一用户+食谱+狗狗可能有多张（冻结后重新生成会新建），取最新一张
    const existing = await this.prisma.dIYSheet.findFirst({
      where: {
        userId,
        recipeId: dto.recipeId,
        dogId: dto.dogId,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existing) {
      // 已冻结：内容没变就复用；内容变了必须新建，不能覆盖旧单
      if (existing.snapshot) {
        if (this.sameFrozenContent(existing, dto, dogName)) {
          /**
           * 冻结的是「生产内容」；顾客自购哪一款补剂不影响我们分装/生产，
           * 所以允许在冻结单上原地更新它。
           *
           * 2026-11-19：不这么做的话，换到同浓度的另一个品牌时采购清单
           * 一字不差 → 判定"内容没变"直接返回旧单，回包里还是旧选择，
           * 页面刚提示"已换成 X"下一秒就跳回旧款（顾客看到的就是"换不了"）。
           */
          if (
            dto.supplementSelections !== undefined &&
            stableStringify(existing.supplementSelections ?? null) !==
              stableStringify(dto.supplementSelections ?? null)
          ) {
            const updated = await this.prisma.dIYSheet.update({
              where: { id: existing.id },
              data: {
                supplementSelections: dto.supplementSelections as any,
              },
            });
            return this.toResponseDto(
              updated,
              recipeCoverImageUrl,
              recipeUnpublished,
            );
          }
          return this.toResponseDto(
            existing,
            recipeCoverImageUrl,
            recipeUnpublished,
          );
        }
      } else {
        const updated = await this.prisma.dIYSheet.update({
          where: { id: existing.id },
          data: {
            recipeName: dto.recipeName,
            dogName,
            cycleDays: dto.cycleDays ?? null,
            perMealG: dto.perMealG,
            dailyIntakeG: dto.dailyIntakeG,
            packagePlan: dto.packagePlan as any,
            purchaseList: dto.purchaseList as any,
            productionSteps: dto.productionSteps,
            ...(dto.recipeVersion !== undefined && {
              recipeVersion: dto.recipeVersion,
            }),
            ...(dto.supplementSelections !== undefined && {
              supplementSelections: dto.supplementSelections as any,
            }),
            ...(dto.planMeta !== undefined && {
              planMeta: dto.planMeta as any,
            }),
          },
        });
        return this.toResponseDto(
          updated,
          recipeCoverImageUrl,
          recipeUnpublished,
        );
      }
    }

    // 创建制作单
    const sheet = await this.prisma.dIYSheet.create({
      data: {
        userId,
        recipeId: dto.recipeId,
        recipeName: dto.recipeName,
        dogId: dto.dogId,
        dogName,
        cycleDays: dto.cycleDays ?? null,
        perMealG: dto.perMealG,
        dailyIntakeG: dto.dailyIntakeG,
        packagePlan: dto.packagePlan as any,
        purchaseList: dto.purchaseList as any, // Prisma Json类型需要使用any
        productionSteps: dto.productionSteps,
        recipeVersion: dto.recipeVersion ?? null,
        ...(dto.supplementSelections !== undefined && {
          supplementSelections: dto.supplementSelections as any,
        }),
        ...(dto.planMeta !== undefined && {
          planMeta: dto.planMeta as any,
        }),
      },
    });

    return this.toResponseDto(sheet, recipeCoverImageUrl, recipeUnpublished);
  }

  /**
   * 只改「分装规格」：补剂下单页的快速天数/自定义分装用它。
   *
   * 为什么单独一个接口：`create` 需要整份采购清单（客户端算的），
   * 而下单页手上只有「每袋多少克 × 多少袋」。所以这里按新旧总重比例
   * 缩放已有采购清单，不重新推导配方。
   *
   * ⚠️ 已冻结（下过单）的制作单不能覆盖：新建一张，旧的快照原样留着。
   */
  async updatePlan(
    userId: string,
    sheetId: string,
    packagePlan: Array<{ packageSpecG: number; packageCount: number }>,
  ): Promise<DIYSheetResponseDto> {
    const rows = (Array.isArray(packagePlan) ? packagePlan : []).map((row) => ({
      packageSpecG: Math.floor(Number(row?.packageSpecG)),
      packageCount: Math.floor(Number(row?.packageCount)),
    }));

    if (rows.length === 0 || rows.length > 10) {
      throw new BadRequestException('分装规格必须有 1~10 条');
    }
    for (const row of rows) {
      if (!Number.isFinite(row.packageSpecG) || row.packageSpecG < 1 || row.packageSpecG > 2000) {
        throw new BadRequestException('每袋克数必须是 1~2000 的整数');
      }
      if (!Number.isFinite(row.packageCount) || row.packageCount < 1 || row.packageCount > 200) {
        throw new BadRequestException('袋数必须是 1~200 的整数');
      }
    }
    const totalBags = rows.reduce((sum, row) => sum + row.packageCount, 0);
    if (totalBags > 300) {
      throw new BadRequestException('一张制作单最多 300 袋');
    }

    const sheet = await this.prisma.dIYSheet.findFirst({
      where: { id: sheetId, userId },
    });
    if (!sheet) {
      throw new NotFoundException('制作单不存在');
    }

    const oldTotalG = computeSheetTotalWeightG(sheet);
    const newTotalG = rows.reduce(
      (sum, row) => sum + row.packageSpecG * row.packageCount,
      0,
    );
    const ratio = oldTotalG > 0 && newTotalG > 0 ? newTotalG / oldTotalG : 1;
    const purchaseList = this.scalePurchaseList(
      (sheet as { purchaseList?: unknown }).purchaseList,
      ratio,
    );

    const metaMap = await this.loadRecipeMetaMap([sheet.recipeId]);
    const recipeMeta = metaMap.get(sheet.recipeId);
    const recipeCoverImageUrl = recipeMeta?.coverImageUrl ?? null;
    const recipeUnpublished = recipeMeta?.unpublished ?? false;

    if (sheet.snapshot) {
      const created = await this.prisma.dIYSheet.create({
        data: {
          userId,
          recipeId: sheet.recipeId,
          recipeName: sheet.recipeName,
          dogId: sheet.dogId,
          dogName: sheet.dogName,
          cycleDays: null,
          perMealG: sheet.perMealG,
          dailyIntakeG: sheet.dailyIntakeG,
          packagePlan: rows as unknown as object,
          purchaseList: purchaseList as unknown as object,
          productionSteps: sheet.productionSteps,
          recipeVersion: sheet.recipeVersion,
          supplementSelections:
            (sheet as { supplementSelections?: unknown }).supplementSelections as
              | object
              | undefined,
        } as never,
      });
      return this.toResponseDto(created, recipeCoverImageUrl, recipeUnpublished);
    }

    const updated = await this.prisma.dIYSheet.update({
      where: { id: sheet.id },
      data: {
        cycleDays: null,
        packagePlan: rows as unknown as object,
        purchaseList: purchaseList as unknown as object,
      },
    });
    return this.toResponseDto(updated, recipeCoverImageUrl, recipeUnpublished);
  }

  /**
   * 按总重比例缩放采购清单。
   *
   * 采购清单是客户端算好存进来的（食材按"好买的量"取整、补剂保留 1 位小数），
   * 后端没有配方推导能力，所以只能等比缩放；数字跟着变，展示字符串按同一套
   * 规则重新生成，避免表格里数字和文字对不上。
   */
  private scalePurchaseList(list: unknown, ratio: number): unknown {
    if (!Array.isArray(list) || ratio === 1) return list;
    return list.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const row = { ...(item as Record<string, unknown>) };
      const type = String(row.type ?? '');
      const isFood = type === 'FOOD';

      const scaleNumber = (value: unknown): number | null => {
        const num = Number(value);
        if (!Number.isFinite(num)) return null;
        const scaled = num * ratio;
        // 非食材（补剂/粒/片/微量粉剂）保留 3 位小数，避免反复改分装漂移或小于 0.05 归零
        const digits = !isFood ? 3 : 1;
        return Number(scaled.toFixed(digits));
      };

      const oldAmounts: Record<string, number> = {};
      for (const key of ['netAmount', 'theoreticalAmount', 'actualAmount']) {
        if (typeof row[key] === 'number' && Number.isFinite(row[key] as number)) {
          oldAmounts[key] = row[key] as number;
          const scaled = scaleNumber(row[key]);
          if (scaled !== null) row[key] = scaled;
        }
      }
      const fallbackUnit =
        typeof row.unit === 'string' && row.unit.trim()
          ? row.unit.trim()
          : typeof row.displayUnit === 'string' && row.displayUnit.trim()
            ? row.displayUnit.trim()
            : 'g';
      for (const key of [
        'netAmountStr',
        'theoreticalAmountStr',
        'actualAmountStr',
      ]) {
        if (typeof row[key] !== 'string') continue;
        const amountKey = key.replace('Str', '');
        // 小程序真实保存的清单里 theoreticalAmountStr 没有同名数字字段（实际与 netAmount 同源）
        const anchorKey =
          typeof row[amountKey] === 'number'
            ? amountKey
            : key === 'theoreticalAmountStr' && typeof row.netAmount === 'number'
              ? 'netAmount'
              : null;
        const oldBaseAmount = anchorKey ? oldAmounts[anchorKey] ?? null : null;
        const scaledBaseAmount =
          anchorKey && typeof row[anchorKey] === 'number'
            ? (row[anchorKey] as number)
            : null;
        row[key] = this.scaleSheetAmountString(
          row[key] as string,
          oldBaseAmount,
          scaledBaseAmount,
          ratio,
          isFood,
          fallbackUnit,
        );
      }
      return row;
    });
  }

  /**
   * 缩放已存档的展示文字（如 '250.0mg'、'1.20L'、'14片'、'1,200g'、'约14片'、'1-2片'、'1/2片'）。
   *
   * 关键规则：
   * 1. 同单位（如底层 netAmount 与展示文字均为 'g' 或均为 '粒'）时，优先锚定高精度底层数值，
   *    彻底消除“微量被抹成 0.0g 后再改大锁死 0g”和“反复改天数越改越偏”的舍入漂移；
   * 2. 跨量级展示单位（如底层 0.25g 对应展示 '250.0mg'，底层 1200ml 对应 '1.20L'）时，
   *    直接按原展示数值乘 ratio，避免硬拼展示单位造成 1000 倍偏差；
   * 3. 兼容区间（'1-2片'）与分数（'1/2片'）文本。
   */
  private scaleSheetAmountString(
    rawText: string,
    oldBaseAmount: number | null,
    scaledBaseAmount: number | null,
    ratio: number,
    isFood: boolean,
    fallbackUnit: string,
  ): string {
    const cleaned = rawText.trim().replace(/,/g, '');
    const resolvedFallbackUnit = fallbackUnit || 'g';

    // 1. 区间：如 '1-2片'、'约1.5~2粒'
    const rangeMatch = cleaned.match(
      /^([约~≈]?)\s*(-?\d+(?:\.\d+)?)\s*([-~～至])\s*(-?\d+(?:\.\d+)?)\s*([^\d,\s].*)?$/,
    );
    if (rangeMatch) {
      const prefix = rangeMatch[1] ?? '';
      const low = Number(rangeMatch[2]);
      const separator = rangeMatch[3] ?? '-';
      const high = Number(rangeMatch[4]);
      const unitSuffix = (rangeMatch[5] ?? '').trim() || resolvedFallbackUnit;
      if (Number.isFinite(low) && Number.isFinite(high)) {
        const lowText = this.formatSheetAmountValue(low * ratio, isFood, unitSuffix);
        const highText = this.formatSheetAmountValue(high * ratio, isFood, unitSuffix);
        return `${prefix}${lowText}${separator}${highText}${unitSuffix}`;
      }
    }

    // 2. 分数：如 '1/2片'、'约3/4粒'
    const fractionMatch = cleaned.match(
      /^([约~≈]?)\s*(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*([^\d,\s].*)?$/,
    );
    if (fractionMatch) {
      const prefix = fractionMatch[1] ?? '';
      const numerator = Number(fractionMatch[2]);
      const denominator = Number(fractionMatch[3]);
      const unitSuffix = (fractionMatch[4] ?? '').trim() || resolvedFallbackUnit;
      if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0) {
        return `${prefix}${this.formatSheetAmount(
          (numerator / denominator) * ratio,
          isFood,
          unitSuffix,
        )}`;
      }
    }

    // 3. 单数值：如 '250.0mg'、'1.20L'、'14片'、'0.0g'
    const parsed = cleaned.match(/^([约~≈]?)\s*(-?\d+(?:\.\d+)?)\s*([^\d,\s].*)?$/);
    if (parsed) {
      const prefix = parsed[1] ?? '';
      const originalDisplayValue = Number(parsed[2]);
      const unitSuffix = (parsed[3] ?? '').trim() || resolvedFallbackUnit;
      if (Number.isFinite(originalDisplayValue)) {
        const isSameUnit =
          unitSuffix.toLowerCase() === resolvedFallbackUnit.toLowerCase();
        if (
          isSameUnit &&
          scaledBaseAmount !== null &&
          Number.isFinite(scaledBaseAmount) &&
          scaledBaseAmount > 0 &&
          (originalDisplayValue === 0 ||
            (oldBaseAmount !== null &&
              oldBaseAmount > 0 &&
              Math.abs(originalDisplayValue - oldBaseAmount) / oldBaseAmount <= 0.5))
        ) {
          return `${prefix}${this.formatSheetAmount(
            scaledBaseAmount,
            isFood,
            unitSuffix,
          )}`;
        }
        // 跨量级展示文字若意外已被旧版本抹成 0，尝试用常见换算倍率从底层非零值恢复
        if (
          originalDisplayValue === 0 &&
          scaledBaseAmount !== null &&
          Number.isFinite(scaledBaseAmount) &&
          scaledBaseAmount > 0
        ) {
          const converted = this.convertBetweenKnownUnits(
            scaledBaseAmount,
            resolvedFallbackUnit,
            unitSuffix,
          );
          if (converted !== null) {
            return `${prefix}${this.formatSheetAmount(
              converted,
              isFood,
              unitSuffix,
            )}`;
          }
        }
        const scaledDisplayValue = originalDisplayValue * ratio;
        return `${prefix}${this.formatSheetAmount(
          scaledDisplayValue,
          isFood,
          unitSuffix,
        )}`;
      }
    }
    if (scaledBaseAmount !== null && Number.isFinite(scaledBaseAmount)) {
      return this.formatSheetAmount(scaledBaseAmount, isFood, resolvedFallbackUnit);
    }
    return rawText;
  }

  private convertBetweenKnownUnits(
    amount: number,
    fromUnit: string,
    toUnit: string,
  ): number | null {
    const from = fromUnit.trim().toLowerCase();
    const to = toUnit.trim().toLowerCase();
    if (from === to) return amount;
    if (from === 'g' && to === 'mg') return amount * 1000;
    if (from === 'mg' && to === 'g') return amount / 1000;
    if (from === 'ml' && to === 'l') return amount / 1000;
    if (from === 'l' && to === 'ml') return amount * 1000;
    return null;
  }

  private formatFlexibleDecimal(value: number, maxFractionDigits: number): string {
    return value.toFixed(maxFractionDigits).replace(/\.?0+$/, '');
  }

  private formatSheetAmountValue(
    amount: number,
    isFood: boolean,
    unit = 'g',
  ): string {
    if (!Number.isFinite(amount) || amount <= 0) return '0';
    if (unit === 'L') return amount.toFixed(2);
    if (!isFood) {
      if (unit === '粒' || unit === '片' || unit === '颗') {
        if (amount < 0.01) {
          const text = this.formatFlexibleDecimal(amount, 3);
          return Number(text) > 0 ? text : String(Number(amount.toPrecision(2)));
        }
        return this.formatFlexibleDecimal(amount, 2);
      }
      if (amount < 0.1) {
        const text = this.formatFlexibleDecimal(amount, 3);
        return Number(text) > 0 ? text : String(Number(amount.toPrecision(2)));
      }
      if (amount < 1) {
        return this.formatFlexibleDecimal(amount, 2);
      }
      return amount.toFixed(1);
    }
    if (amount < 10) return amount.toFixed(1);
    return String(Math.round(amount));
  }

  /** 与小程序 `formatNetAmount` / `diy-sheet-format` 同一套规则，并避免微量非零补剂被抹成 0.0 */
  private formatSheetAmount(
    amount: number,
    isFood: boolean,
    unit = 'g',
  ): string {
    return `${this.formatSheetAmountValue(amount, isFood, unit)}${unit}`;
  }

  /**
   * 获取用户的所有制作单
   */
  async findAllByUser(userId: string): Promise<DIYSheetResponseDto[]> {
    const sheets = await this.prisma.dIYSheet.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    const metaMap = await this.loadRecipeMetaMap(
      sheets.map((sheet) => sheet.recipeId),
    );

    return sheets.map((sheet) => {
      const meta = metaMap.get(sheet.recipeId);
      return this.toResponseDto(
        sheet,
        meta?.coverImageUrl ?? null,
        meta?.unpublished ?? false,
      );
    });
  }

  /**
   * 根据ID获取制作单
   */
  async findOne(id: string, userId: string): Promise<DIYSheetResponseDto> {
    const sheet = await this.prisma.dIYSheet.findFirst({
      where: { id, userId },
    });

    if (!sheet) {
      throw new NotFoundException('制作单不存在');
    }

    const metaMap = await this.loadRecipeMetaMap([sheet.recipeId]);
    const meta = metaMap.get(sheet.recipeId);
    return this.toResponseDto(
      sheet,
      meta?.coverImageUrl ?? null,
      meta?.unpublished ?? false,
    );
  }

  /**
   * 批量读取食谱封面图与上架状态，供「我的制作单」卡片展示。
   *
   * 规则：
   * 1. 先按合并别名解析旧食谱编号，避免历史旧单查不到封面或误判下架；
   * 2. 封面优先取最新 PUBLIC 且封面非空的版本，避免未发布草稿覆盖或置空已上线封面；
   * 3. 统一将 http:// 转为 https://，满足微信小程序真机图片域名要求；
   * 4. 若该食谱不属于定制食谱且没有任何仍在公开上架的版本（含系列未公开或已删除），标记 unpublished=true。
   */
  private async loadRecipeMetaMap(
    recipeIds: string[],
  ): Promise<
    Map<string, { coverImageUrl: string | null; unpublished: boolean }>
  > {
    const metaMap = new Map<
      string,
      { coverImageUrl: string | null; unpublished: boolean }
    >();
    const rawUniqueIds = Array.from(
      new Set(recipeIds.filter((id): id is string => Boolean(id))),
    );
    if (
      rawUniqueIds.length === 0 ||
      typeof this.prisma.recipe?.findMany !== 'function'
    ) {
      return metaMap;
    }

    const canonicalByRaw = new Map<string, string>();
    const queryIdSet = new Set<string>();
    for (const rawId of rawUniqueIds) {
      const canonicalId = resolveMergedRecipeId(rawId);
      canonicalByRaw.set(rawId, canonicalId);
      queryIdSet.add(rawId);
      if (canonicalId) {
        queryIdSet.add(canonicalId);
      }
    }

    const recipes = await this.prisma.recipe.findMany({
      where: { recipeId: { in: Array.from(queryIdSet) } },
      select: {
        recipeId: true,
        coverImageUrl: true,
        version: true,
        status: true,
        isCustomRecipe: true,
        series: {
          select: {
            status: true,
            businessStatus: true,
            deletedAt: true,
          },
        },
      },
      orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
    });

    type RecipeMetaRow = {
      coverImageUrl: string | null;
      status?: string | null;
      isCustomRecipe?: boolean;
      series?: {
        status?: string | null;
        businessStatus?: string | null;
        deletedAt?: Date | null;
      } | null;
    };

    const grouped = new Map<string, RecipeMetaRow[]>();
    for (const recipe of recipes) {
      const list = grouped.get(recipe.recipeId) ?? [];
      const row = recipe as unknown as {
        coverImageUrl?: string | null;
        status?: string | null;
        isCustomRecipe?: boolean;
        series?: RecipeMetaRow['series'];
      };
      list.push({
        coverImageUrl: this.normalizeCoverUrl(row.coverImageUrl),
        status: row.status ?? null,
        isCustomRecipe: row.isCustomRecipe,
        series: row.series,
      });
      grouped.set(recipe.recipeId, list);
    }

    const pickCover = (id: string): string | null => {
      const rows = grouped.get(id);
      if (!rows || rows.length === 0) return null;
      const publicWithCover = rows.find(
        (row) => row.status === 'PUBLIC' && Boolean(row.coverImageUrl),
      );
      if (publicWithCover) return publicWithCover.coverImageUrl;
      const nonDraftWithCover = rows.find(
        (row) => row.status !== 'DRAFT' && Boolean(row.coverImageUrl),
      );
      if (nonDraftWithCover) return nonDraftWithCover.coverImageUrl;
      const anyWithCover = rows.find((row) => Boolean(row.coverImageUrl));
      return anyWithCover ? anyWithCover.coverImageUrl : null;
    };

    const isRowAvailable = (row: RecipeMetaRow): boolean => {
      if (row.isCustomRecipe || row.status === 'PRIVATE_CUSTOM') {
        return true;
      }
      if (row.status !== 'PUBLIC') {
        return false;
      }
      if (row.series === undefined || row.series === null) {
        return true;
      }
      return (
        row.series.status === 'ACTIVE' &&
        row.series.businessStatus === 'PUBLIC' &&
        !row.series.deletedAt
      );
    };

    const isRecipeUnpublished = (canonicalId: string, rawId: string): boolean => {
      const rows = [
        ...(grouped.get(canonicalId) ?? []),
        ...(canonicalId !== rawId ? grouped.get(rawId) ?? [] : []),
      ];
      if (rows.length === 0) return true;
      return !rows.some(isRowAvailable);
    };

    for (const rawId of rawUniqueIds) {
      const canonicalId = canonicalByRaw.get(rawId) ?? rawId;
      const coverImageUrl = pickCover(canonicalId) ?? pickCover(rawId);
      const unpublished = isRecipeUnpublished(canonicalId, rawId);
      metaMap.set(rawId, { coverImageUrl, unpublished });
    }

    return metaMap;
  }

  private normalizeCoverUrl(url?: string | null): string | null {
    const trimmed = String(url ?? '').trim();
    if (!trimmed) return null;
    return trimmed.replace(/^http:\/\//i, 'https://');
  }

  /**
   * 删除制作单
   */
  async delete(id: string, userId: string): Promise<void> {
    // 验证制作单是否属于该用户
    const sheet = await this.prisma.dIYSheet.findFirst({
      where: { id, userId },
    });

    if (!sheet) {
      throw new NotFoundException('制作单不存在');
    }

    await this.prisma.dIYSheet.delete({
      where: { id },
    });
  }

  /**
   * 转换为响应DTO
   */
  /**
   * 冻结后判断“这次保存是不是同一张单”。
   * 只比较会变化的内容；snapshot/updatedAt 不参与，否则永远不相等。
   */
  private sameFrozenContent(
    existing: any,
    dto: CreateDIYSheetDto,
    dogName: string,
  ): boolean {
    const left = {
      recipeName: existing.recipeName,
      dogName: existing.dogName,
      cycleDays: existing.cycleDays ?? null,
      perMealG: existing.perMealG,
      dailyIntakeG: existing.dailyIntakeG,
      packagePlan: existing.packagePlan ?? null,
      purchaseList: existing.purchaseList ?? null,
      productionSteps: existing.productionSteps ?? null,
      ...(dto.recipeVersion !== undefined && {
        recipeVersion: existing.recipeVersion ?? null,
      }),
    };
    const right = {
      recipeName: dto.recipeName,
      dogName,
      cycleDays: dto.cycleDays ?? null,
      perMealG: dto.perMealG,
      dailyIntakeG: dto.dailyIntakeG,
      packagePlan: dto.packagePlan ?? null,
      purchaseList: dto.purchaseList ?? null,
      productionSteps: dto.productionSteps ?? null,
      ...(dto.recipeVersion !== undefined && {
        recipeVersion: dto.recipeVersion,
      }),
    };
    return stableStringify(left) === stableStringify(right);
  }

  private toResponseDto(
    sheet: any,
    recipeCoverImageUrl: string | null = null,
    recipeUnpublished = false,
  ): DIYSheetResponseDto {
    return {
      id: sheet.id,
      recipeId: sheet.recipeId,
      recipeName: sheet.recipeName,
      recipeCoverImageUrl,
      recipeUnpublished,
      dogId: sheet.dogId,
      dogName: sheet.dogName,
      cycleDays: sheet.cycleDays ?? null,
      perMealG: sheet.perMealG,
      dailyIntakeG: sheet.dailyIntakeG,
      packagePlan: sheet.packagePlan ?? null,
      purchaseList: sheet.purchaseList,
      productionSteps: sheet.productionSteps,
      recipeVersion: sheet.recipeVersion ?? null,
      snapshot: (sheet.snapshot ?? null) as Record<string, unknown> | null,
      snapshotAt: sheet.snapshotAt
        ? sheet.snapshotAt.toISOString()
        : null,
      supplementSelections: sheet.supplementSelections ?? null,
      planMeta: (sheet.planMeta ?? null) as Record<string, unknown> | null,
      createdAt: sheet.createdAt.toISOString(),
      updatedAt: sheet.updatedAt.toISOString(),
    };
  }
}


/** 稳定序列化：对象 key 排序，避免 JSONB 字段顺序不同导致误判 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}
