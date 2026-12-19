import { BadRequestException } from '@nestjs/common';
import { Ingredient } from '../../../src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';
import { PrismaIngredientRepository } from '../../../src/infrastructure/repositories/prisma-ingredient.repository';
import { FoodDirectCreationService } from '../../../src/application/ingredient-creation/food-direct-creation.service';
import type { ValidateDirectFoodInput } from '../../../src/application/ingredient-creation/food-direct-creation.service';

function makeFoodEntity(overrides?: Partial<{
  id: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  notes: string | null;
}>) {
  return new Ingredient(
    overrides?.id ?? 'ing-new',
    overrides?.name ?? '鸡胸肉',
    IngredientType.FOOD,
    IngredientProcurementStrategy.DAILY,
    false,
    false,
    overrides?.brand ?? null,
    overrides?.productModel ?? null,
    null,
    overrides?.notes ?? null,
    BaseUnit.G,
    'g',
    'g',
    1,
    0,
    0,
    null,
    null,
    0,
    0,
    0,
    {},
    null,
  );
}

describe('Step 2B: 手动建档 NULL 防重名补洞 & 食材直通官方 API 校验与原子入库', () => {
  describe('PrismaIngredientRepository.save NULL-safe 防重名', () => {
    it('新建同名 (name, null, null) 食材（含全角/多余空白）时在事务内加锁并拦截', async () => {
      const queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
      const findUnique = jest.fn().mockResolvedValue(null);
      const findFirst = jest.fn().mockResolvedValue({ id: 'existing-id' });
      const upsert = jest.fn();

      const tx = {
        $queryRaw: queryRaw,
        ingredient: { findUnique, findFirst, upsert },
        ingredientTagAssignment: { deleteMany: jest.fn(), createMany: jest.fn() },
      };
      const prisma = {
        $transaction: jest.fn((fn: (client: any) => any) => fn(tx)),
      };

      const repo = new PrismaIngredientRepository(prisma as any);
      await expect(
        repo.save(makeFoodEntity({ id: 'ing-2', name: '  鸡胸肉  ' })),
      ).rejects.toThrow(BadRequestException);

      expect(queryRaw).toHaveBeenCalledTimes(1);
      expect(findFirst).toHaveBeenCalledWith({
        where: {
          name: '鸡胸肉',
          brand: null,
          productModel: null,
          id: { not: 'ing-2' },
        },
        select: { id: true },
      });
      expect(upsert).not.toHaveBeenCalled();
    });

    it('brand/productModel 为空串时显式收敛为 null，绝不传 undefined', async () => {
      const findFirst = jest.fn().mockResolvedValue(null);
      const upsert = jest.fn().mockResolvedValue({
        id: 'ing-3',
        name: '鸭胸肉',
        type: 'FOOD',
        procurementStrategy: 'DAILY',
        diyEnabled: false,
        procurementEnabled: false,
        brand: null,
        productModel: null,
        purchaseChannel: null,
        notes: null,
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        currentPricePerPurchaseUnit: 0,
        weightG: null,
        maxCapacityG: null,
        safetyStock: 0,
        reorderPoint: 0,
        targetStock: 0,
        properties: {},
        nutritionProfile: null,
        supplementRetailEnabled: false,
      });
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
        ingredient: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst,
          upsert,
        },
        ingredientTagAssignment: { deleteMany: jest.fn(), createMany: jest.fn() },
      };
      const repo = new PrismaIngredientRepository({
        $transaction: jest.fn((fn: any) => fn(tx)),
      } as any);

      await repo.save(
        makeFoodEntity({
          id: 'ing-3',
          name: '鸭胸肉',
          brand: '   ',
          productModel: '',
        }),
      );
      expect(findFirst).toHaveBeenCalledWith({
        where: {
          name: '鸭胸肉',
          brand: null,
          productModel: null,
          id: { not: 'ing-3' },
        },
        select: { id: true },
      });
    });

    it('更新已有历史原料且未改名称/品牌/规格时，不误拦无关字段（如备注）的编辑', async () => {
      const findFirst = jest.fn();
      const upsert = jest.fn().mockResolvedValue({
        id: 'ing-legacy',
        name: '历史重名鸡肉',
        type: 'FOOD',
        procurementStrategy: 'DAILY',
        diyEnabled: false,
        procurementEnabled: false,
        brand: null,
        productModel: null,
        purchaseChannel: null,
        notes: '补充备注',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        currentPricePerPurchaseUnit: 0,
        weightG: null,
        maxCapacityG: null,
        safetyStock: 0,
        reorderPoint: 0,
        targetStock: 0,
        properties: {},
        nutritionProfile: null,
        supplementRetailEnabled: false,
      });
      const tx = {
        $queryRaw: jest.fn(),
        ingredient: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ing-legacy',
            name: '历史重名鸡肉',
            brand: null,
            productModel: null,
          }),
          findFirst,
          upsert,
        },
        ingredientTagAssignment: { deleteMany: jest.fn(), createMany: jest.fn() },
      };
      const repo = new PrismaIngredientRepository({
        $transaction: jest.fn((fn: any) => fn(tx)),
      } as any);

      await repo.save(
        makeFoodEntity({
          id: 'ing-legacy',
          name: '历史重名鸡肉',
          notes: '补充备注',
        }),
      );
      expect(findFirst).not.toHaveBeenCalled();
      expect(upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('FoodDirectCreationService 预检与直通入库口径一致', () => {
    const baseInput: ValidateDirectFoodInput = {
      ingredient: {
        name: '冷冻兔里脊',
        type: 'FOOD',
        baseUnit: 'G',
        unitDisplayLabel: 'g',
        tagIds: ['tag-rabbit'],
      } as any,
      profiles: [
        {
          preparationState: 'RAW',
          sourceRecordId: 'src-1',
          entries: [
            {
              fieldPath: 'macronutrients.proteinG',
              finalValue: 20,
              unit: 'g',
              status: 'AUTO',
              sourceRecordId: 'src-1',
              sourceValue: 20,
              sourceUnit: 'g',
              formula: null,
              confirmedBy: null,
              confirmedAt: null,
            },
          ],
          notes: null,
        },
      ],
      primaryProfileIndex: 0,
      procurementSku: {
        purchaseUnit: 'PACK',
        packCount: 1,
        netContentPerPack: 500,
        currentPurchasePrice: 28,
      },
    };

    it('validateDirectFood 发现字典采购单位错误、失效来源记录与未覆盖例外时 pass=false', async () => {
      const prisma = {
        nutritionSourceRecord: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'src-1', status: 'INACTIVE' },
          ]),
        },
      };
      const checkRunService = {
        previewDraftObject: jest.fn().mockResolvedValue({
          INGREDIENT: { blocking: [], exceptionable: [], warnings: [] },
          NUTRITION: {
            blocking: [],
            exceptionable: [
              { code: 'REQUIRED_STATE_MISSING', message: '缺少熟档案' },
            ],
            warnings: [],
          },
        }),
      };
      const commitService = {
        resolveValidatedProcurementSku: jest
          .fn()
          .mockRejectedValue(new BadRequestException('采购单位「提」不在字典里')),
        commitDirect: jest.fn(),
      };

      const svc = new FoodDirectCreationService(
        prisma as any,
        checkRunService as any,
        commitService as any,
      );

      const res = await svc.validateDirectFood(baseInput, 'admin-1');
      expect(res.pass).toBe(false);
      expect(res.procurementSkuErrors).toEqual(['采购单位「提」不在字典里']);
      expect(res.sourceRecordErrors[0]).toContain('已停用');
      expect(res.uncoveredExceptionCodes).toEqual(['REQUIRED_STATE_MISSING']);

      // commitDirectFood 必须同步拦截且绝不调用 commitDirect
      await expect(
        svc.commitDirectFood(
          { ...baseInput, reportAcknowledged: true },
          'admin-1',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(commitService.commitDirect).not.toHaveBeenCalled();
    });

    it('未传 reportAcknowledged=true 时 commitDirectFood 直接 400 拦截', async () => {
      const svc = new FoodDirectCreationService(
        {} as any,
        {} as any,
        { commitDirect: jest.fn() } as any,
      );
      await expect(
        svc.commitDirectFood(
          { ...baseInput, reportAcknowledged: false },
          'admin-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('全绿且附带例外理由时，commitDirectFood 调 commitDirect 一次原子写入', async () => {
      const prisma = {
        nutritionSourceRecord: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'src-1', status: 'ACTIVE' },
          ]),
        },
      };
      const checkRunService = {
        previewDraftObject: jest.fn().mockResolvedValue({
          INGREDIENT: { blocking: [], exceptionable: [], warnings: [] },
          NUTRITION: {
            blocking: [],
            exceptionable: [
              { code: 'REQUIRED_STATE_MISSING', message: '缺少熟档案' },
            ],
            warnings: [],
          },
        }),
      };
      const commitDirect = jest.fn().mockResolvedValue({
        draftId: 'draft-archived-1',
        ingredientId: 'ing-1',
        procurementSkuId: 'sku-1',
        nutritionFoodIds: ['nf-1'],
        auditId: 'audit-1',
      });
      const commitService = {
        resolveValidatedProcurementSku: jest
          .fn()
          .mockResolvedValue(baseInput.procurementSku),
        commitDirect,
      };

      const svc = new FoodDirectCreationService(
        prisma as any,
        checkRunService as any,
        commitService as any,
      );

      const res = await svc.commitDirectFood(
        {
          ...baseInput,
          exceptions: [
            { code: 'REQUIRED_STATE_MISSING', reason: '兔里脊生熟数据仅生态有权威源' },
          ],
          reportAcknowledged: true,
          source: 'EXTERNAL_AGENT',
        },
        'admin-1',
      );

      expect(res.ingredientId).toBe('ing-1');
      expect(res.draftId).toBe('draft-archived-1');
      expect(res.validation.pass).toBe(true);
      expect(commitDirect).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'admin-1',
          source: 'EXTERNAL_AGENT',
          checkRuns: expect.arrayContaining([
            expect.objectContaining({ domain: 'INGREDIENT' }),
            expect.objectContaining({ domain: 'NUTRITION' }),
          ]),
        }),
      );
    });
  });
});
