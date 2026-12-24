import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { IngredientProposalService } from '../../../src/application/ingredient-proposal/ingredient-proposal.service';

describe('IngredientProposalService', () => {
  const adminActor = { userId: 'admin-1', role: 'ADMIN' };
  const staffActor = { userId: 'staff-1', role: 'STAFF' };

  const makeMocks = () => {
    const prisma: any = {
      ingredientProposal: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      ingredient: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn().mockResolvedValue(1),
      },
      procurementSku: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'sku-1' }),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      procurementSkuPriceHistory: {
        create: jest.fn().mockResolvedValue({ id: 'sku-hist-1' }),
      },
      recommendedProduct: {
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      ingredientTagAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      ingredientAllergenTag: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      ingredientCreationAudit: {
        create: jest.fn().mockResolvedValue({ id: 'aud-1' }),
      },
      supplementLabelEvidence: {
        create: jest.fn().mockResolvedValue({ id: 'ev-1' }),
      },
      nutritionFood: {
        findUnique: jest.fn(),
        aggregate: jest.fn().mockResolvedValue({ _max: { version: 0 } }),
        create: jest.fn().mockResolvedValue({ id: 'nf-1' }),
        update: jest.fn(),
      },
      nutritionFoodMapping: {
        updateMany: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));

    const previewService: any = {
      evaluate: jest.fn().mockResolvedValue({
        blockers: [],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        conflictFields: [],
        willForkSharedNutritionFood: false,
        willDemoteEquivalenceGroup: null,
        safeForBatchApprove: true,
      }),
    };
    const verificationService: any = {
      verify: jest.fn().mockResolvedValue({
        ok: true,
        checkedAt: new Date().toISOString(),
        checks: [],
      }),
    };
    const costHistory: any = { record: jest.fn().mockResolvedValue(undefined) };
    const nutritionFoodService: any = {
      syncIngredientNutritionToPrimaryFoodInTx: jest
        .fn()
        .mockResolvedValue({ action: 'CREATED', nutritionFoodId: 'nf-1' }),
    };
    const allergenVocabularyService: any = {
      setIngredientAllergenTags: jest.fn().mockResolvedValue([]),
      invalidate: jest.fn(),
    };
    const supplementEquivalenceService: any = {
      assignInTransaction: jest.fn().mockResolvedValue({ moved: 1, skipped: 0 }),
      demoteForMemberNutritionChangeInTx: jest
        .fn()
        .mockResolvedValue({ demoted: false }),
    };
    const inventoryService: any = {
      clearNonStockedResidualInTx: jest.fn().mockResolvedValue(undefined),
    };

    const service = new IngredientProposalService(
      prisma,
      previewService,
      verificationService,
      costHistory,
      nutritionFoodService,
      allergenVocabularyService,
      supplementEquivalenceService,
      inventoryService,
    );

    return {
      service,
      prisma,
      previewService,
      verificationService,
      costHistory,
      nutritionFoodService,
      allergenVocabularyService,
      supplementEquivalenceService,
      inventoryService,
    };
  };

  it('create 支持 submitForReview=true 一步进入 PENDING_REVIEW', async () => {
    const { service, prisma } = makeMocks();
    prisma.ingredientProposal.create.mockImplementation(async ({ data }: any) => ({
      id: 'prop-1',
      ...data,
    }));

    const res = await service.create(
      {
        action: 'CREATE',
        ingredientType: 'PACKAGING',
        title: '新增冰袋',
        payload: { name: '冰袋', baseUnit: 'PCS', properties: { is_consumable: true }, weightG: 200 },
        submitForReview: true,
      },
      staffActor,
    );

    expect(res.status).toBe('PENDING_REVIEW');
    expect(res.submittedBy).toBe('staff-1');
  });

  it('update 检查 expectedUpdatedAt 乐观锁', async () => {
    const { service, prisma } = makeMocks();
    prisma.ingredientProposal.findUnique.mockResolvedValue({
      id: 'prop-1',
      status: 'DRAFT',
      updatedAt: new Date('2026-12-25T01:00:00.000Z'),
    });

    await expect(
      service.update(
        'prop-1',
        {
          title: '改名',
          expectedUpdatedAt: '2026-12-25T00:00:00.000Z',
        },
        staffActor,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('approve 原子抢占失败（并发双击）抛 409', async () => {
    const { service, prisma } = makeMocks();
    prisma.ingredientProposal.findUnique.mockResolvedValue({
      id: 'prop-1',
      action: 'CREATE',
      ingredientType: 'PACKAGING',
      status: 'PENDING_REVIEW',
      payload: { name: '纸箱', baseUnit: 'PCS', properties: { is_consumable: true }, weightG: 100 },
    });
    prisma.ingredientProposal.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.approve('prop-1', {}, adminActor)).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.ingredient.create).not.toHaveBeenCalled();
  });

  it('FOOD CREATE approve：由 SKU 初始化成本、写 INIT_FROM_SKU 历史、写 IngredientCreationAudit(draftId=proposal.id) 并刷新过敏原缓存', async () => {
    const {
      service,
      prisma,
      costHistory,
      allergenVocabularyService,
      verificationService,
    } = makeMocks();
    prisma.ingredientProposal.findUnique.mockResolvedValue({
      id: 'prop-food',
      action: 'CREATE',
      ingredientType: 'FOOD',
      source: 'EXTERNAL_AGENT',
      status: 'PENDING_REVIEW',
      payload: {
        name: '鲜鸡胸肉',
        baseUnit: 'G',
        procurementEnabled: true,
        safetyStock: 500,
        allergenTagOps: { set: ['tag-chicken'] },
        procurementSkuOps: {
          upsert: [
            {
              purchaseUnit: '盒',
              packCount: 1,
              netContentPerPack: 500,
              currentPurchasePrice: 20, // 0.04 元/g
              isDefault: true,
            },
          ],
        },
        nutritionProfileOps: {
          upsert: [
            {
              isPrimary: true,
              nutritionData: { macros: { protein_g: 23 } },
            },
          ],
        },
      },
    });
    prisma.ingredient.create.mockResolvedValue({
      id: 'ing-food-1',
      name: '鲜鸡胸肉',
      type: 'FOOD',
      unitDisplayLabel: null,
      currentPricePerPurchaseUnit: 0.04,
      purchaseToBaseRatio: 1,
    });
    prisma.ingredientProposal.update.mockImplementation(async ({ data }: any) => ({
      id: 'prop-food',
      status: 'APPROVED',
      ...data,
    }));

    const res = await service.approve('prop-food', {}, adminActor);

    expect(prisma.ingredient.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          currentPricePerPurchaseUnit: 0.04,
          properties: expect.objectContaining({
            ingredientProposalId: 'prop-food',
          }),
        }),
      }),
    );
    expect(costHistory.record).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'INIT_FROM_SKU',
        newCost: 0.04,
        ingredientId: 'ing-food-1',
      }),
    );
    expect(prisma.procurementSkuPriceHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          procurementSkuId: 'sku-1',
          ingredientId: 'ing-food-1',
          oldPrice: null,
          newPrice: 20,
          source: 'MANUAL',
        }),
      }),
    );
    expect(prisma.ingredientCreationAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          draftId: 'prop-food',
          ingredientId: 'ing-food-1',
          committedBy: 'admin-1',
        }),
      }),
    );
    expect(allergenVocabularyService.invalidate).toHaveBeenCalledTimes(1);
    expect(verificationService.verify).toHaveBeenCalledWith('ing-food-1');
    expect(res.resultSummary.ingredientId).toBe('ing-food-1');
  });

  it('SUPPLEMENT CREATE 仅当 servingUnitsPerDose > 0 时写入 SupplementLabelEvidence', async () => {
    const { service, prisma } = makeMocks();
    prisma.ingredient.create.mockResolvedValue({
      id: 'supp-1',
      name: 'VD3',
      type: 'SUPPLEMENT',
      unitDisplayLabel: '粒',
    });
    prisma.ingredientProposal.update.mockResolvedValue({
      id: 'prop-s1',
      status: 'APPROVED',
    });

    // 无 servingUnitsPerDose -> 不写
    prisma.ingredientProposal.findUnique.mockResolvedValueOnce({
      id: 'prop-s1',
      action: 'CREATE',
      ingredientType: 'SUPPLEMENT',
      status: 'PENDING_REVIEW',
      payload: { name: 'VD3', baseUnit: 'PCS' },
      evidence: { frontImageUrl: 'https://cdn/front.png' },
    });
    await service.approve('prop-s1', {}, adminActor);
    expect(prisma.supplementLabelEvidence.create).not.toHaveBeenCalled();

    // 有 servingUnitsPerDose > 0 -> 写入且服务端构造 conversionSnapshot
    prisma.ingredientProposal.findUnique.mockResolvedValueOnce({
      id: 'prop-s2',
      action: 'CREATE',
      ingredientType: 'SUPPLEMENT',
      status: 'PENDING_REVIEW',
      payload: { name: 'VD3', baseUnit: 'PCS', unitDisplayLabel: '粒' },
      evidence: {
        frontImageUrl: 'https://cdn/front.png',
        labelImageUrl: 'https://cdn/label.png',
        servingUnitsPerDose: 2,
      },
    });
    await service.approve('prop-s2', {}, adminActor);
    expect(prisma.supplementLabelEvidence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          ingredientId: 'supp-1',
          servingUnitsPerDose: 2,
          createdBy: 'admin-1',
          conversionSnapshot: expect.objectContaining({
            servingUnitsPerDose: 2,
            proposalId: 'prop-s2',
          }),
        }),
      }),
    );
  });

  it('UPDATE inventoryTracked true -> false 同事务调用 clearNonStockedResidualInTx', async () => {
    const { service, prisma, inventoryService } = makeMocks();
    prisma.ingredientProposal.findUnique.mockResolvedValue({
      id: 'prop-u1',
      action: 'UPDATE',
      ingredientType: 'FOOD',
      targetIngredientId: 'food-1',
      status: 'PENDING_REVIEW',
      payload: { inventoryTracked: false },
    });
    prisma.ingredient.findUnique.mockResolvedValue({
      id: 'food-1',
      name: '香菜',
      brand: null,
      productModel: null,
      type: 'FOOD',
      inventoryTracked: true,
      procurementEnabled: true,
      supplementRetailEnabled: false,
      currentPricePerPurchaseUnit: 0.02,
      purchaseToBaseRatio: 1,
      properties: {},
    });
    prisma.ingredient.update.mockResolvedValue({
      id: 'food-1',
      name: '香菜',
      inventoryTracked: false,
    });
    prisma.ingredientProposal.update.mockResolvedValue({
      id: 'prop-u1',
      status: 'APPROVED',
    });

    await service.approve('prop-u1', {}, adminActor);
    expect(inventoryService.clearNonStockedResidualInTx).toHaveBeenCalledWith(
      prisma,
      'food-1',
      'admin-1',
    );
  });

  it('batchApprove 严格过滤，只通过 safeForBatchApprove=true 的提案', async () => {
    const { service, prisma, previewService } = makeMocks();
    prisma.ingredientProposal.findUnique.mockImplementation(
      async ({ where }: any) => ({
        id: where.id,
        action: 'CREATE',
        ingredientType: 'PACKAGING',
        status: 'PENDING_REVIEW',
        payload: { name: where.id, baseUnit: 'PCS', properties: { is_consumable: false } },
      }),
    );
    previewService.evaluate
      .mockResolvedValueOnce({
        blockers: [],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        safeForBatchApprove: true,
      })
      .mockResolvedValueOnce({
        blockers: [],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        safeForBatchApprove: true,
      })
      .mockResolvedValueOnce({
        blockers: [],
        warnings: [{ level: 'WARNING', code: 'W', message: 'remind' }],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        safeForBatchApprove: false,
      });
    prisma.ingredient.create.mockResolvedValue({ id: 'pkg-ok', name: 'p1', type: 'PACKAGING' });
    prisma.ingredientProposal.update.mockResolvedValue({ id: 'p1', status: 'APPROVED' });

    const res = await service.batchApprove(['p1', 'p2'], adminActor);
    expect(res.approved).toEqual([{ id: 'p1', resultIngredientId: 'pkg-ok' }]);
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0].id).toBe('p2');
  });

  it('reject 必填意见；discard 非创建人需 ADMIN', async () => {
    const { service, prisma } = makeMocks();
    await expect(service.reject('p1', '  ', adminActor)).rejects.toThrow(
      BadRequestException,
    );

    prisma.ingredientProposal.findUnique.mockResolvedValue({
      id: 'p1',
      status: 'DRAFT',
      createdBy: 'other-user',
    });
    await expect(service.discard('p1', staffActor)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
