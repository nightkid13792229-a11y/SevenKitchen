import { Prisma } from '@prisma/client';
import { NutritionFoodService } from '../../../src/application/nutrition-food/nutrition-food.service';

describe('NutritionFoodService bidirectional sync & COW fork', () => {
  it('PACKAGING 类型跳过同步', async () => {
    const prisma: any = {};
    const service = new NutritionFoodService(prisma);

    const res = await service.syncIngredientNutritionToPrimaryFoodInTx(prisma, {
      ingredientId: 'pkg-1',
      ingredientName: '真空袋',
      ingredientType: 'PACKAGING',
      nutritionProfile: { macros: { protein_g: 1 } },
    });

    expect(res).toEqual({ action: 'SKIPPED' });
  });

  it('0 主映射时新建专属 MANUAL/VERIFIED 档案并建立主映射', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      nutritionFoodMapping: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'map-1' }),
      },
      nutritionFood: {
        aggregate: jest.fn().mockResolvedValue({ _max: { version: 0 } }),
        create: jest.fn().mockResolvedValue({ id: 'nf-new' }),
      },
    };
    const service = new NutritionFoodService(tx);

    const res = await service.syncIngredientNutritionToPrimaryFoodInTx(tx, {
      ingredientId: 'ing-1',
      ingredientName: '鲜鸡胸肉',
      ingredientType: 'FOOD',
      nutritionProfile: { macros: { protein_g: 23 } },
      actorId: 'admin-1',
    });

    expect(res).toEqual({ action: 'CREATED', nutritionFoodId: 'nf-new' });
    expect(tx.nutritionFood.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: '鲜鸡胸肉',
          dataSource: 'MANUAL',
          version: 1,
          status: 'VERIFIED',
          verifiedBy: 'admin-1',
        }),
      }),
    );
    expect(tx.nutritionFoodMapping.create).toHaveBeenCalledWith({
      data: {
        nutritionFoodId: 'nf-new',
        ingredientId: 'ing-1',
        yieldRate: 1.0,
        isPrimary: true,
      },
    });
  });

  it('单映射（mappingCount=1）原位更新 nutritionData', async () => {
    const tx: any = {
      nutritionFoodMapping: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'map-1',
          nutritionFoodId: 'nf-1',
          nutritionFood: { id: 'nf-1', name: '鸡胸', dataSource: 'MANUAL' },
        }),
        count: jest.fn().mockResolvedValue(1),
      },
      nutritionFood: {
        update: jest.fn().mockResolvedValue({ id: 'nf-1' }),
      },
    };
    const service = new NutritionFoodService(tx);

    const res = await service.syncIngredientNutritionToPrimaryFoodInTx(tx, {
      ingredientId: 'ing-1',
      ingredientName: '鸡胸',
      ingredientType: 'FOOD',
      nutritionProfile: { macros: { protein_g: 24 } },
    });

    expect(res).toEqual({ action: 'UPDATED', nutritionFoodId: 'nf-1' });
    expect(tx.nutritionFood.update).toHaveBeenCalledWith({
      where: { id: 'nf-1' },
      data: { nutritionData: { macros: { protein_g: 24 } } },
    });
  });

  it('共享档案（mappingCount>1）执行 COW 拆分：version+1、旧映射降为非主留存、迁移草稿与历史', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      nutritionFoodMapping: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'map-old',
          nutritionFoodId: 'nf-shared',
          yieldRate: 0.95,
          notes: '主映射',
          nutritionFood: {
            id: 'nf-shared',
            name: '鸡肉通用',
            nameEn: 'Chicken',
            displayNameZh: '鸡肉',
            category: 'POULTRY',
            dataSource: 'USDA',
            externalId: '12345',
            preparationState: 'RAW',
            preparationStateLabel: '生',
            ediblePortionLabel: null,
            processingLabel: null,
            defaultSupplementTargets: null,
            notes: null,
          },
        }),
        count: jest.fn().mockResolvedValue(2),
        update: jest.fn().mockResolvedValue({ id: 'map-old', isPrimary: false }),
        create: jest.fn().mockResolvedValue({ id: 'map-new', isPrimary: true }),
        delete: jest.fn(),
      },
      nutritionFood: {
        aggregate: jest.fn().mockResolvedValue({ _max: { version: 2 } }),
        create: jest.fn().mockResolvedValue({ id: 'nf-forked' }),
      },
      designRecipeItem: {
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      ingredientNutritionProfileHistory: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      ingredientNutritionPreparationHistory: {
        findUnique: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new NutritionFoodService(tx);

    const res = await service.syncIngredientNutritionToPrimaryFoodInTx(tx, {
      ingredientId: 'ing-1',
      ingredientName: '鲜鸡胸肉A',
      ingredientType: 'FOOD',
      nutritionProfile: { macros: { protein_g: 25 } },
      actorId: 'admin-1',
    });

    expect(res).toEqual({
      action: 'FORKED',
      previousNutritionFoodId: 'nf-shared',
      nutritionFoodId: 'nf-forked',
      migratedDraftItemCount: 3,
    });
    expect(tx.nutritionFood.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: '鸡肉通用',
          dataSource: 'USDA',
          version: 3,
          status: 'VERIFIED',
          defaultSupplementTargets: Prisma.DbNull,
        }),
      }),
    );
    // 绝不物理删除旧映射
    expect(tx.nutritionFoodMapping.delete).not.toHaveBeenCalled();
    expect(tx.nutritionFoodMapping.update).toHaveBeenCalledWith({
      where: { id: 'map-old' },
      data: { isPrimary: false },
    });
    expect(tx.nutritionFoodMapping.create).toHaveBeenCalledWith({
      data: {
        nutritionFoodId: 'nf-forked',
        ingredientId: 'ing-1',
        yieldRate: 0.95,
        isPrimary: true,
        notes: '主映射',
      },
    });
    expect(tx.designRecipeItem.updateMany).toHaveBeenCalledWith({
      where: {
        ingredientId: 'ing-1',
        nutritionFoodId: 'nf-shared',
        designRecipe: { status: 'DRAFT' },
      },
      data: { nutritionFoodId: 'nf-forked' },
    });
  });

  it('NutritionFoodService.update 修改补剂主档案时同步退回等价组至 DRAFT', async () => {
    const demoteSpy = jest.fn().mockResolvedValue({ demoted: true });
    const prisma: any = {
      nutritionFood: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'nf-supp',
          nutritionData: { vitamins: { vitaminD: 400 } },
        }),
        update: jest.fn().mockResolvedValue({
          id: 'nf-supp',
          name: 'VD3',
          category: 'SUPPLEMENT',
          dataSource: 'MANUAL',
          version: 1,
          status: 'VERIFIED',
          nutritionData: { vitamins: { vitaminD: 800 } },
          createdAt: new Date(),
          updatedAt: new Date(),
          mappings: [
            {
              id: 'm1',
              nutritionFoodId: 'nf-supp',
              ingredientId: 'supp-1',
              yieldRate: 1,
              isPrimary: true,
              ingredient: {
                id: 'supp-1',
                name: 'VD3 胶囊',
                type: 'SUPPLEMENT',
                purchaseUnit: '瓶',
              },
            },
          ],
        }),
      },
      ingredient: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));

    const service = new NutritionFoodService(prisma, undefined, {
      demoteForMemberNutritionChangeInTx: demoteSpy,
    } as any);

    await service.update(
      'nf-supp',
      { nutritionData: { vitamins: { vitaminD: 800 } } } as any,
      'admin-1',
    );

    expect(prisma.ingredient.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['supp-1'] } },
      data: { nutritionProfile: { vitamins: { vitaminD: 800 } } },
    });
    expect(demoteSpy).toHaveBeenCalledWith(
      prisma,
      'supp-1',
      { id: 'admin-1' },
      '主营养档案数据变更',
    );
  });

  it('NutritionFoodService.update 仅修改非计算 meta 字段时不误退回等价组', async () => {
    const demoteSpy = jest.fn().mockResolvedValue({ demoted: true });
    const prisma: any = {
      nutritionFood: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'nf-supp',
          nutritionData: {
            meta: { rawBasisType: 'PER_SERVING', versionNote: 'old note' },
            vitamins: { vitaminD: 400 },
          },
        }),
        update: jest.fn().mockResolvedValue({
          id: 'nf-supp',
          name: 'VD3',
          category: 'SUPPLEMENT',
          dataSource: 'MANUAL',
          version: 1,
          status: 'VERIFIED',
          nutritionData: {
            vitamins: { vitaminD: 400 },
            meta: { rawBasisType: 'PER_SERVING', versionNote: 'new note', sourceVersion: 'v2' },
          },
          createdAt: new Date(),
          updatedAt: new Date(),
          mappings: [
            {
              id: 'm1',
              nutritionFoodId: 'nf-supp',
              ingredientId: 'supp-1',
              yieldRate: 1,
              isPrimary: true,
              ingredient: {
                id: 'supp-1',
                name: 'VD3 胶囊',
                type: 'SUPPLEMENT',
                purchaseUnit: '瓶',
              },
            },
          ],
        }),
      },
      ingredient: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));

    const service = new NutritionFoodService(prisma, undefined, {
      demoteForMemberNutritionChangeInTx: demoteSpy,
    } as any);

    await service.update(
      'nf-supp',
      {
        nutritionData: {
          vitamins: { vitaminD: 400 },
          meta: { rawBasisType: 'PER_SERVING', versionNote: 'new note' },
        },
      } as any,
      'admin-1',
    );

    expect(demoteSpy).not.toHaveBeenCalled();
  });
});
