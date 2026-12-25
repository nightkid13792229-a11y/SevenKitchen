import { BadRequestException, ConflictException } from '@nestjs/common';
import { Ingredient } from '../../../src/domain/ingredient/ingredient.entity';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';
import { IngredientService } from '../../../src/application/ingredient/ingredient.service';
import { SupplementEquivalenceService } from '../../../src/application/supplement-shop/supplement-equivalence.service';

function makeIngredient(overrides: Partial<any> = {}): Ingredient {
  return new Ingredient(
    overrides.id ?? 'ing-1',
    overrides.name ?? '测试原料',
    overrides.type ?? IngredientType.SUPPLEMENT,
    overrides.procurementStrategy ??
      IngredientProcurementStrategy.INVENTORY_STOCK,
    overrides.diyEnabled ?? false,
    overrides.procurementEnabled ?? true,
    overrides.brand ?? null,
    overrides.productModel ?? null,
    overrides.purchaseChannel ?? null,
    overrides.notes ?? null,
    overrides.baseUnit ?? BaseUnit.PCS,
    overrides.unitDisplayLabel ?? '粒',
    overrides.purchaseUnit ?? '瓶',
    overrides.purchaseToBaseRatio ?? 100,
    overrides.currentPricePerPurchaseUnit ?? 100,
    overrides.currentPricePerPurchaseUnit ?? 100,
    overrides.weightG ?? null,
    overrides.maxCapacityG ?? null,
    'safetyStock' in overrides ? overrides.safetyStock : 10,
    null,
    null,
    overrides.properties ?? {},
    overrides.nutritionProfile ?? null,
    overrides.supplementRetailEnabled ?? false,
    null,
    overrides.inventoryTracked ?? true,
    1,
    0,
    false,
    null,
    overrides.supplementMeta ?? {
      physicalForm: 'CAPSULE',
      isOilBased: false,
      shelfLifeMonths: 24,
      storageCondition: '阴凉干燥',
      openedShelfLifeDays: 180,
    },
  );
}

describe('IngredientService Stage 1 guards & price-history bug fix', () => {
  it('updateIngredientPrice 写入折合每基准单位成本（price / ratio）而非整瓶价', async () => {
    const existing = makeIngredient({
      id: 'supp-1',
      type: IngredientType.SUPPLEMENT,
      purchaseToBaseRatio: 100,
      currentPricePerPurchaseUnit: 100, // 1.0 元/粒
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(existing),
      updatePrice: jest.fn().mockResolvedValue(existing),
    };
    const costHistory: any = { record: jest.fn().mockResolvedValue(undefined) };
    const prisma: any = {
      ingredient: {
        update: jest.fn().mockResolvedValue({
          ...existing,
          currentPricePerPurchaseUnit: 120,
        }),
      },
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));

    const service = new IngredientService(repo, costHistory, prisma);
    await service.updateIngredientPrice(
      'supp-1',
      { currentPricePerPurchaseUnit: 120 },
      'admin-1',
    );

    expect(costHistory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tx: prisma,
        ingredientId: 'supp-1',
        oldCost: 1,
        newCost: 1.2,
        source: 'MANUAL',
        operatorId: 'admin-1',
      }),
    );
  });

  it('FOOD 回传相同原价（误差 <= 1e-6）允许保存，改价则被拦截', async () => {
    const food = makeIngredient({
      id: 'food-1',
      name: '鸡胸肉',
      type: IngredientType.FOOD,
      baseUnit: BaseUnit.G,
      purchaseUnit: 'g',
      purchaseToBaseRatio: 1,
      currentPricePerPurchaseUnit: 0.035,
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(food),
      save: jest.fn().mockImplementation(async (x: any) => x),
    };
    const service = new IngredientService(repo, { record: jest.fn() } as any);

    await expect(
      service.updateIngredient('food-1', {
        currentPricePerPurchaseUnit: 0.035,
        notes: '补充备注',
      }),
    ).resolves.toBeDefined();

    await expect(
      service.updateIngredient('food-1', {
        currentPricePerPurchaseUnit: 0.05,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('SUPPLEMENT 换大瓶价格翻 6 倍但折合单价不变时，不被 5 倍跳价闸误拦', async () => {
    const supp = makeIngredient({
      id: 'supp-2',
      purchaseToBaseRatio: 100,
      currentPricePerPurchaseUnit: 100, // 1 元/粒
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(supp),
      save: jest.fn().mockImplementation(async (x: any) => x),
    };
    const service = new IngredientService(repo, { record: jest.fn() } as any);

    await expect(
      service.updateIngredient('supp-2', {
        purchaseToBaseRatio: 600,
        currentPricePerPurchaseUnit: 600, // 仍为 1 元/粒
      }),
    ).resolves.toBeDefined();
  });

  it('开启 supplementRetailEnabled 时拦截液体并按 nextSupplementRetailEnabled 校验安全库存', async () => {
    const liquidSupp = makeIngredient({
      id: 'supp-liq',
      supplementRetailEnabled: false,
      procurementEnabled: false,
      safetyStock: null,
      supplementMeta: { physicalForm: 'LIQUID', shelfLifeMonths: 24 },
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(liquidSupp),
      save: jest.fn().mockImplementation(async (x: any) => x),
    };
    const service = new IngredientService(repo, { record: jest.fn() } as any);

    await expect(
      service.updateIngredient('supp-liq', {
        supplementRetailEnabled: true,
        safetyStock: 5,
      }),
    ).rejects.toThrow(/液体补剂暂不支持分装/);

    const capsuleNoStock = makeIngredient({
      id: 'supp-cap',
      supplementRetailEnabled: false,
      procurementEnabled: false,
      safetyStock: null,
      supplementMeta: {
        physicalForm: 'CAPSULE',
        shelfLifeMonths: 24,
        storageCondition: '阴凉干燥处保存',
      },
    });
    repo.findById.mockResolvedValue(capsuleNoStock);

    await expect(
      service.updateIngredient('supp-cap', {
        supplementRetailEnabled: true,
      }),
    ).rejects.toThrow(/安全库存/);

    const alreadyRetail = makeIngredient({
      id: 'supp-live',
      supplementRetailEnabled: true,
      procurementEnabled: true,
      safetyStock: 5,
      supplementMeta: {
        physicalForm: 'CAPSULE',
        shelfLifeMonths: 24,
        storageCondition: '阴凉干燥处保存',
      },
    });
    repo.findById.mockResolvedValue(alreadyRetail);
    await expect(
      service.updateIngredient('supp-live', {
        physicalForm: 'LIQUID' as any,
      }),
    ).rejects.toThrow(/液体补剂暂不支持分装/);
  });

  it('updateIngredientPrice 在事务前拒绝负数与 NaN 价格', async () => {
    const zeroSupp = makeIngredient({
      id: 'supp-zero',
      currentPricePerPurchaseUnit: 0,
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(zeroSupp),
      updatePrice: jest.fn(),
    };
    const prisma: any = {
      $transaction: jest.fn(),
    };
    const service = new IngredientService(
      repo,
      { record: jest.fn() } as any,
      prisma,
    );

    await expect(
      service.updateIngredientPrice('supp-zero', {
        currentPricePerPurchaseUnit: -10,
      }),
    ).rejects.toThrow(/大于等于 0/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(repo.updatePrice).not.toHaveBeenCalled();
  });

  it('关闭采购/商城时若仍有食谱或库存且未传 confirmForce，抛结构化 409 CONFIRM_FORCE_REQUIRED', async () => {
    const supp = makeIngredient({
      id: 'supp-on',
      procurementEnabled: true,
      supplementRetailEnabled: true,
    });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(supp),
      save: jest.fn().mockImplementation(async (x: any) => x),
    };
    const prisma: any = {
      recipeItem: { count: jest.fn().mockResolvedValue(2) },
      inventoryLedgerEntry: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 30 } }),
      },
      ingredient: {
        findUnique: jest.fn().mockResolvedValue({
          equivalenceGroupId: 'grp-1',
          equivalenceGroup: { name: '维E组', status: 'APPROVED' },
        }),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new IngredientService(
      repo,
      { record: jest.fn() } as any,
      prisma,
    );

    try {
      await service.updateIngredient('supp-on', {
        supplementRetailEnabled: false,
      });
      fail('should throw ConflictException');
    } catch (err: any) {
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toEqual(
        expect.objectContaining({
          code: 'CONFIRM_FORCE_REQUIRED',
        }),
      );
    }

    await expect(
      service.updateIngredient('supp-on', {
        supplementRetailEnabled: false,
        confirmForce: true,
      }),
    ).resolves.toBeDefined();
  });

  it('存在库存流水或配方引用时禁止修改 baseUnit', async () => {
    const supp = makeIngredient({ id: 'supp-unit', baseUnit: BaseUnit.PCS });
    const repo: any = {
      findById: jest.fn().mockResolvedValue(supp),
      save: jest.fn(),
    };
    const prisma: any = {
      procurementSku: { count: jest.fn().mockResolvedValue(0) },
      inventoryLedgerEntry: { count: jest.fn().mockResolvedValue(4) },
      recipeItem: { count: jest.fn().mockResolvedValue(1) },
    };
    const service = new IngredientService(
      repo,
      { record: jest.fn() } as any,
      prisma,
    );

    await expect(
      service.updateIngredient('supp-unit', { baseUnit: BaseUnit.G }),
    ).rejects.toThrow(/4 条库存流水.*1 处配方引用/);
  });

  it('SupplementEquivalenceService.demoteForMemberNutritionChangeInTx 将 APPROVED 和 PENDING_REVIEW 退回 DRAFT 并写审计', async () => {
    const svc = new SupplementEquivalenceService({} as any, {} as any);

    for (const status of ['APPROVED', 'PENDING_REVIEW']) {
      const tx: any = {
        ingredient: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'supp-1',
            name: '镁胶囊',
            equivalenceGroupId: 'grp-1',
            equivalenceGroup: {
              id: 'grp-1',
              name: '镁组',
              status,
              isActive: true,
            },
          }),
        },
        supplementEquivalenceGroup: {
          update: jest.fn().mockResolvedValue({ id: 'grp-1', status: 'DRAFT' }),
        },
        supplementEquivalenceGroupAudit: {
          create: jest.fn().mockResolvedValue({ id: 'aud-1' }),
        },
      };

      const res = await svc.demoteForMemberNutritionChangeInTx(
        tx,
        'supp-1',
        { id: 'admin-1' },
        '营养成分变动',
      );
      expect(res).toEqual({
        demoted: true,
        groupId: 'grp-1',
        groupName: '镁组',
        previousStatus: status,
      });
      expect(tx.supplementEquivalenceGroup.update).toHaveBeenCalledWith({
        where: { id: 'grp-1' },
        data: {
          status: 'DRAFT',
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          isActive: true,
        },
      });
      expect(tx.supplementEquivalenceGroupAudit.create).toHaveBeenCalledTimes(1);
    }
  });
});
