/**
 * Prisma Ingredient Repository
 * Production-ready implementation using PostgreSQL database
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { IngredientRepository } from '../../domain/ingredient/ingredient.repository';
import { Ingredient } from '../../domain/ingredient/ingredient.entity';
import {
  IngredientType,
  BaseUnit,
  IngredientProcurementStrategy,
} from '../../domain/ingredient/enums';
import {
  denormalizeNutritionProfileForPersistence,
  normalizeNutritionProfileForRead,
} from '../../domain/ingredient/nutrition-profile.utils';
import {
  acquireIngredientNameLock,
  normalizeIngredientName,
  normalizeOptionalIdentityText,
} from '../../domain/ingredient/ingredient-name-lock';
import { PrismaService } from '../prisma.service';

const isIngredientIdentityUniqueError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const maybePrismaError = error as {
    code?: string;
    meta?: {
      target?: unknown;
    };
  };

  if (maybePrismaError.code !== 'P2002') {
    return false;
  }

  const target = maybePrismaError.meta?.target;
  const fields = Array.isArray(target)
    ? target
    : typeof target === 'string'
      ? target.split(',').map((field) => field.trim())
      : [];

  return ['name', 'brand', 'product_model'].every((field) =>
    fields.includes(field),
  );
};

@Injectable()
export class PrismaIngredientRepository implements IngredientRepository {
  private readonly logger = new Logger(PrismaIngredientRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Ingredient | null> {
    const record = await this.prisma.ingredient.findUnique({
      where: { id },
    });
    if (!record) return null;
    return this.mapToDomain(record);
  }

  async findByIds(ids: string[]): Promise<Ingredient[]> {
    const records = await this.prisma.ingredient.findMany({
      where: { id: { in: ids } },
    });

    // 创建映射表用于快速查找
    const recordMap = new Map(records.map((r) => [r.id, r]));

    // 按输入 ids 的顺序返回结果
    return ids
      .map((id) => recordMap.get(id))
      .filter(
        (record): record is (typeof records)[number] => record !== undefined,
      )
      .map((r) => this.mapToDomain(r));
  }

  async findAll(): Promise<Ingredient[]> {
    const records = await this.prisma.ingredient.findMany({
      orderBy: { updatedAt: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async findByType(type: IngredientType): Promise<Ingredient[]> {
    const records = await this.prisma.ingredient.findMany({
      where: { type: type as any },
      orderBy: { name: 'asc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async save(
    ingredient: Ingredient,
    tagIds?: string[],
    options?: {
      afterSaveInTx?: (tx: any) => Promise<void>;
      skipNutritionProfileWrite?: boolean;
    },
  ): Promise<Ingredient> {
    const normalizedName = normalizeIngredientName(ingredient.name);
    const normalizedBrand = normalizeOptionalIdentityText(ingredient.brand);
    const normalizedProductModel = normalizeOptionalIdentityText(
      ingredient.productModel,
    );

    const baseData = {
      name: normalizedName || ingredient.name,
      type: ingredient.type as any,
      procurementStrategy: ingredient.procurementStrategy as any,
      diyEnabled: ingredient.diyEnabled,
      procurementEnabled: ingredient.procurementEnabled,
      supplementRetailEnabled: ingredient.supplementRetailEnabled,
      inventoryTracked: ingredient.inventoryTracked,
      physicalForm: (ingredient.physicalForm as any) ?? null,
      isOilBased: ingredient.isOilBased ?? false,
      shelfLifeMonths: ingredient.shelfLifeMonths ?? null,
      storageCondition: ingredient.storageCondition ?? null,
      openedShelfLifeDays: ingredient.openedShelfLifeDays ?? null,
      brand: normalizedBrand,
      productModel: normalizedProductModel,
      purchaseChannel: ingredient.purchaseChannel,
      notes: ingredient.notes,
      baseUnit: ingredient.baseUnit as any,
      unitDisplayLabel: ingredient.unitDisplayLabel,
      purchaseUnit: ingredient.purchaseUnit,
      purchaseToBaseRatio: ingredient.purchaseToBaseRatio,
      currentPricePerPurchaseUnit: ingredient.currentPricePerPurchaseUnit,
      weightG: ingredient.weightG,
      maxCapacityG: ingredient.maxCapacityG,
      safetyStock: ingredient.safetyStock,
      reorderPoint: ingredient.reorderPoint,
      targetStock: ingredient.targetStock,
      properties: ingredient.properties as any,
    };
    const data = {
      ...baseData,
      nutritionProfile: denormalizeNutritionProfileForPersistence(
        ingredient.nutritionProfile as any,
      ) as any,
    };
    const updateData = options?.skipNutritionProfileWrite ? baseData : data;

    this.logger.debug(`Saving ingredient ${ingredient.id}: ${data.name}`);

    const duplicateMessage = `已存在名称、品牌、规格相同的标准原料：${data.name}。请合并已有原料，或调整名称/品牌/规格后再保存。`;

    const runSave = async (client: any) => {
      const existingById =
        typeof client.ingredient?.findUnique === 'function'
          ? await client.ingredient.findUnique({
              where: { id: ingredient.id },
              select: { id: true, name: true, brand: true, productModel: true },
            })
          : null;

      const identityChanged =
        !existingById ||
        normalizeIngredientName(existingById.name) !== data.name ||
        normalizeOptionalIdentityText(existingById.brand) !== normalizedBrand ||
        normalizeOptionalIdentityText(existingById.productModel) !==
          normalizedProductModel;

      if (identityChanged && data.name) {
        await acquireIngredientNameLock(client, data.name);
        if (typeof client.ingredient?.findFirst === 'function') {
          const duplicate = await client.ingredient.findFirst({
            where: {
              name: data.name,
              brand: normalizedBrand,
              productModel: normalizedProductModel,
              id: { not: ingredient.id },
            },
            select: { id: true },
          });
          if (duplicate) {
            throw new BadRequestException(duplicateMessage);
          }
        }
      }

      let savedRecord: Awaited<ReturnType<typeof this.prisma.ingredient.upsert>>;
      try {
        savedRecord = await client.ingredient.upsert({
          where: { id: ingredient.id },
          update: updateData,
          create: { id: ingredient.id, ...data },
        });
      } catch (error) {
        if (isIngredientIdentityUniqueError(error)) {
          throw new BadRequestException(duplicateMessage);
        }
        throw error;
      }

      if (tagIds !== undefined) {
        await this.replaceTagsWithClient(client, ingredient.id, tagIds);
      }

      if (options?.afterSaveInTx) {
        await options.afterSaveInTx(client);
      }

      return savedRecord;
    };

    const saved =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runSave(tx))
        : await runSave(this.prisma);

    this.logger.debug(`Ingredient ${ingredient.id} saved successfully`);
    return this.mapToDomain(saved);
  }

  async updatePrice(
    id: string,
    pricePerPurchaseUnit: number,
  ): Promise<Ingredient | null> {
    this.logger.debug(
      `Updating price for ingredient ${id} to ${pricePerPurchaseUnit}`,
    );

    const updated = await this.prisma.ingredient.update({
      where: { id },
      data: { currentPricePerPurchaseUnit: pricePerPurchaseUnit },
    });

    return this.mapToDomain(updated);
  }

  async delete(id: string): Promise<void> {
    this.logger.debug(`Deleting ingredient ${id}`);

    await this.prisma.ingredient.delete({
      where: { id },
    });

    this.logger.debug(`Ingredient ${id} deleted successfully`);
  }

  async update(id: string, data: Partial<any>): Promise<Ingredient> {
    this.logger.debug(`Updating ingredient ${id}`);

    const updated = await this.prisma.ingredient.update({
      where: { id },
      data,
    });

    this.logger.debug(`Ingredient ${id} updated successfully`);
    return this.mapToDomain(updated);
  }

  async setTags(ingredientId: string, tagIds: string[]): Promise<void> {
    await this.replaceTagsWithClient(this.prisma, ingredientId, tagIds);
  }

  private async replaceTagsWithClient(
    client: any,
    ingredientId: string,
    tagIds: string[],
  ): Promise<void> {
    this.logger.debug(
      `Setting tags for ingredient ${ingredientId}: ${tagIds.length} tags`,
    );

    if (typeof client.ingredientTagAssignment?.deleteMany === 'function') {
      await client.ingredientTagAssignment.deleteMany({
        where: { ingredientId },
      });
    }

    if (
      tagIds.length > 0 &&
      typeof client.ingredientTagAssignment?.createMany === 'function'
    ) {
      const assignments = tagIds.map((tagId) => ({
        ingredientId,
        tagId,
      }));
      await client.ingredientTagAssignment.createMany({
        data: assignments,
      });
    }

    this.logger.debug(`Tags set successfully for ingredient ${ingredientId}`);
  }

  async getTags(ingredientId: string): Promise<any[]> {
    const assignments = await this.prisma.ingredientTagAssignment.findMany({
      where: { ingredientId },
      include: {
        tag: true,
      },
    });

    return assignments.map((a) => a.tag);
  }

  /**
   * Map Prisma record to Domain entity
   */
  private mapToDomain(record: any): Ingredient {
    return new Ingredient(
      record.id,
      record.name,
      record.type as IngredientType,
      record.procurementStrategy as IngredientProcurementStrategy,
      record.diyEnabled ?? false,
      record.procurementEnabled ?? false,
      record.brand,
      record.productModel,
      record.purchaseChannel,
      record.notes,
      record.baseUnit as BaseUnit,
      record.unitDisplayLabel,
      record.purchaseUnit,
      record.purchaseToBaseRatio,
      parseFloat(record.currentPricePerPurchaseUnit.toString()),
      // 读的时候不再区分生效价：当前价就是唯一价格
      parseFloat(record.currentPricePerPurchaseUnit.toString()),
      record.weightG,
      record.maxCapacityG,
      record.safetyStock,
      record.reorderPoint,
      record.targetStock,
      record.properties,
      normalizeNutritionProfileForRead(record.nutritionProfile ?? null),
      record.supplementRetailEnabled ?? false,
      // 2026-11-06：创建价不再参与算价，读出来只当留档
      null,
      record.inventoryTracked ?? true,
      Number(record.consumptionFactor ?? 1),
      Number(record.calibrationCount ?? 0),
      record.netOrderingEnabled ?? false,
      record.lastCalibratedAt ?? null,
      {
        physicalForm: record.physicalForm ?? null,
        isOilBased: record.isOilBased ?? false,
        shelfLifeMonths: record.shelfLifeMonths ?? null,
        storageCondition: record.storageCondition ?? null,
        openedShelfLifeDays: record.openedShelfLifeDays ?? null,
      },
    );
  }
}
