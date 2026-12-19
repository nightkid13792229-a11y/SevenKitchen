jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000001',
}));

import { BadRequestException } from '@nestjs/common';
import { ReimbursementService } from '../reimbursement.service';
import { Reimbursement, ReimbursementStatus } from '../../../domain/purchasing';

function makeReimbursement(overrides: Partial<ConstructorParameters<typeof Reimbursement>[0]> = {}) {
  return new Reimbursement({
    id: 'reimb-1',
    claimNumber: 'BX202612190001',
    status: ReimbursementStatus.REJECTED,
    totalActualCost: 100,
    totalEstimatedCost: 100,
    receiptUrls: ['https://cos.example.com/old-1.jpg', 'https://cos.example.com/keep.jpg'],
    receiptKeys: [],
    receiptHashes: ['hash-1'],
    notes: '重要采购备注',
    clientRequestId: 'req-123',
    submittedById: 'user-1',
    submittedAt: new Date('2026-12-19T02:00:00Z'),
    purchaseLists: [],
    platformShippingFee: 0,
    platformPackagingFee: 0,
    customFees: [{ category: 'TOOLS', description: '剪刀', amount: 100 }],
    paymentProofUrls: [],
    paymentProofKeys: [],
    ...overrides,
  });
}

function buildMocks() {
  const createdRecords: any[] = [];
  const createdItems: any[] = [];

  const tx: any = {
    reimbursement: {
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue({
        id: 'reimb-new',
        claimNumber: 'BX202612190002',
        status: ReimbursementStatus.PENDING_REVIEW,
        totalActualCost: 58,
        totalEstimatedCost: 58,
        receiptUrls: ['https://cos.example.com/r1.jpg'],
        receiptKeys: [],
        receiptHashes: [],
        submittedById: 'user-1',
        submittedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        purchaseLists: [],
        platformShippingFee: 0,
        platformPackagingFee: 0,
        customFees: [],
        paymentProofUrls: [],
        paymentProofKeys: [],
      }),
    },
    purchaseList: {
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    purchaseItem: {
      create: jest.fn(async ({ data }: any) => {
        createdItems.push(data);
        return data;
      }),
    },
    purchaseRecord: {
      create: jest.fn(async ({ data }: any) => {
        createdRecords.push(data);
        return data;
      }),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    reimbursementReviewEvent: { create: jest.fn().mockResolvedValue({}) },
  };

  const prisma: any = {
    $transaction: jest.fn(async (cb: any) => cb(tx)),
    reimbursement: {
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    ingredient: {
      findUnique: jest.fn(),
    },
    procurementSku: {
      findFirst: jest.fn(),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    reimbursementReviewEvent: { create: jest.fn().mockResolvedValue({}) },
  };

  const reimbursementRepository: any = {
    save: jest.fn(async (r: any) => r),
    saveWithPurchaseListReplacement: jest.fn(async (r: any) => r),
    findById: jest.fn(),
    findMany: jest.fn().mockResolvedValue({ list: [], total: 0 }),
    findClaimNumbersByPrefix: jest.fn().mockResolvedValue([]),
  };

  const purchaseListRepository: any = {
    findById: jest.fn(),
  };

  const cosService: any = {
    uploadImage: jest.fn().mockResolvedValue({ url: 'https://cos.example.com/added.jpg', key: 'k-added' }),
    deleteImage: jest.fn().mockResolvedValue(undefined),
    deleteImageByUrlStrict: jest.fn().mockResolvedValue(undefined),
  };

  const pricing: any = {
    syncPendingChangesForReimbursement: jest.fn().mockResolvedValue([]),
    autoApproveEligibleChangesForReimbursement: jest.fn().mockResolvedValue([]),
    applyApprovedChangesForReimbursement: jest.fn().mockResolvedValue([]),
  };

  const purchaseOrderImportService: any = {
    getAllowedReceiptKeys: jest.fn().mockResolvedValue(new Set(['purchase-order-screenshots/ok.jpg'])),
  };

  const service = new ReimbursementService(
    reimbursementRepository,
    purchaseListRepository,
    cosService,
    pricing,
    purchaseOrderImportService,
    prisma,
  );

  return {
    service,
    prisma,
    reimbursementRepository,
    purchaseListRepository,
    cosService,
    createdRecords,
    createdItems,
  };
}

describe('reimbursement overhaul rules', () => {
  it('supports directNetContent for ML ingredients without binding a packaged SKU', async () => {
    const { service, prisma, createdRecords } = buildMocks();
    prisma.ingredient.findUnique.mockResolvedValue({
      id: 'ing-oil',
      name: '小麦胚芽油',
      type: 'FOOD',
      baseUnit: 'ML',
      purchaseUnit: '瓶',
      purchaseToBaseRatio: 500,
    });

    await service.submitOfflineReimbursement(
      {
        channel: '农贸市场',
        purchaseDate: '2026-12-19',
        items: [
          {
            ingredientId: 'ing-oil',
            procurementSkuId: 'should-be-ignored-sku',
            quantity: 250,
            unit: 'ml',
            actualCost: 58,
            directNetContent: true,
          },
        ],
        receiptUrls: ['https://cos.example.com/r1.jpg'],
      },
      'user-1',
    );

    expect(createdRecords).toHaveLength(1);
    expect(createdRecords[0]).toMatchObject({
      ingredientId: 'ing-oil',
      procurementSkuId: null,
      actualBaseQuantity: 250,
      actualBaseUnit: 'ML',
      actualPackageSize: 1,
      actualPackageUnit: 'ml',
      packagingTextSnapshot: '按净含量录入',
      actualCost: 58,
    });
    expect(prisma.procurementSku.findFirst).not.toHaveBeenCalled();
  });

  it('rejects directNetContent for PCS ingredients', async () => {
    const { service, prisma } = buildMocks();
    prisma.ingredient.findUnique.mockResolvedValue({
      id: 'ing-box',
      name: '包装盒',
      type: 'PACKAGING',
      baseUnit: 'PCS',
      purchaseUnit: '个',
      purchaseToBaseRatio: 1,
    });

    await expect(
      service.submitOfflineReimbursement(
        {
          channel: '农贸市场',
          purchaseDate: '2026-12-19',
          items: [
            {
              ingredientId: 'ing-box',
              quantity: 100,
              unit: 'g',
              actualCost: 30,
              directNetContent: true,
            },
          ],
          receiptUrls: ['https://cos.example.com/r1.jpg'],
        },
        'user-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('allows adding/removing receiptUrls during resubmitReimbursement and cleans up removed URLs', async () => {
    const { service, reimbursementRepository, cosService } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(makeReimbursement());

    await service.resubmitReimbursement(
      'reimb-1',
      {
        purchaseListIds: [],
        receiptUrls: [
          'https://cos.example.com/keep.jpg',
          'https://cos.example.com/new-1.jpg',
        ],
        totalActualCost: 100,
        platformShippingFee: 0,
        platformPackagingFee: 0,
        customFees: [{ category: 'TOOLS', description: '剪刀', amount: 100 }],
      },
      'user-1',
      false,
    );

    const savedArg = reimbursementRepository.saveWithPurchaseListReplacement.mock.calls[0][0];
    expect(savedArg.receiptUrls).toEqual([
      'https://cos.example.com/keep.jpg',
      'https://cos.example.com/new-1.jpg',
    ]);
    expect(savedArg.notes).toBe('重要采购备注');
    expect(savedArg.receiptHashes).toEqual(['hash-1']);
    expect(savedArg.clientRequestId).toBe('req-123');
    expect(cosService.deleteImageByUrlStrict).toHaveBeenCalledWith(
      'https://cos.example.com/old-1.jpg',
    );
    expect(cosService.deleteImageByUrlStrict).not.toHaveBeenCalledWith(
      'https://cos.example.com/keep.jpg',
    );
  });

  it('still enforces 1..10 receipt limit and receiptKeys allowlist on resubmit', async () => {
    const { service, reimbursementRepository } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(makeReimbursement());

    await expect(
      service.resubmitReimbursement(
        'reimb-1',
        {
          purchaseListIds: [],
          receiptUrls: [],
          totalActualCost: 100,
          customFees: [{ category: 'TOOLS', description: '剪刀', amount: 100 }],
        },
        'user-1',
        false,
      ),
    ).rejects.toThrow(/至少需要一张发票照片/);

    await expect(
      service.resubmitReimbursement(
        'reimb-1',
        {
          purchaseListIds: [],
          receiptUrls: ['https://cos.example.com/keep.jpg'],
          receiptKeys: ['evil/foreign-key.jpg'],
          totalActualCost: 100,
          customFees: [{ category: 'TOOLS', description: '剪刀', amount: 100 }],
        },
        'user-1',
        false,
      ),
    ).rejects.toThrow(/不属于本次采购清单的订单截图/);
  });

  it('preserves notes, receiptHashes, and clientRequestId in appendReceiptUrls and removeReceiptUrl', async () => {
    const { service, reimbursementRepository } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(makeReimbursement());

    await service.appendReceiptUrls(
      'reimb-1',
      [{ originalname: 'a.jpg' } as any],
      'user-1',
      false,
    );
    const appendedArg = reimbursementRepository.save.mock.calls[0][0];
    expect(appendedArg.notes).toBe('重要采购备注');
    expect(appendedArg.receiptHashes).toEqual(['hash-1']);
    expect(appendedArg.clientRequestId).toBe('req-123');

    await service.removeReceiptUrl('reimb-1', 0, 'user-1', false);
    const removedArg = reimbursementRepository.save.mock.calls[1][0];
    expect(removedArg.notes).toBe('重要采购备注');
    expect(removedArg.receiptHashes).toEqual(['hash-1']);
    expect(removedArg.clientRequestId).toBe('req-123');
  });

  it('forwards statuses, sceneType, and keyword in getReimbursements', async () => {
    const { service, reimbursementRepository } = buildMocks();

    await service.getReimbursements({
      statuses: [
        ReimbursementStatus.REJECTED,
        ReimbursementStatus.REQUIRES_RESUBMIT,
      ],
      sceneType: 'OFFLINE',
      keyword: ' 牛肉 ',
      page: 2,
      pageSize: 10,
    });

    expect(reimbursementRepository.findMany).toHaveBeenCalledWith({
      statuses: [
        ReimbursementStatus.REJECTED,
        ReimbursementStatus.REQUIRES_RESUBMIT,
      ],
      sceneType: 'OFFLINE',
      keyword: '牛肉',
      page: 2,
      pageSize: 10,
    });
  });

  it('allows an ADMIN reviewer to approve another ADMIN account claim without payment proof', async () => {
    const { service, prisma, reimbursementRepository } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(
      makeReimbursement({
        status: ReimbursementStatus.PENDING_REVIEW,
        submittedById: 'admin-user-001',
        submittedBy: {
          id: 'admin-user-001',
          nickname: 'admin',
          phone: '',
          role: 'ADMIN',
        },
        paymentProofUrls: [],
      }),
    );
    prisma.user.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.id === 'wx-admin-001') {
        return { role: 'ADMIN' };
      }
      return null;
    });

    const result = await service.reviewReimbursement('reimb-1', 'wx-admin-001', {
      decision: 'APPROVE',
    });

    expect(result).toBeDefined();
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'wx-admin-001' },
      select: { role: true },
    });
  });

  it('still requires payment proof when an ADMIN approves a STAFF claim', async () => {
    const { service, prisma, reimbursementRepository } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(
      makeReimbursement({
        status: ReimbursementStatus.PENDING_REVIEW,
        submittedById: 'staff-user-001',
        submittedBy: {
          id: 'staff-user-001',
          nickname: '小王',
          phone: '13800000000',
          role: 'STAFF',
        },
        paymentProofUrls: [],
      }),
    );
    prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN' });

    await expect(
      service.reviewReimbursement('reimb-1', 'wx-admin-001', {
        decision: 'APPROVE',
      }),
    ).rejects.toThrow(/请先上传报销转账凭证，再审核通过/);
  });

  it('allows same-user self-review without payment proof even without querying user table', async () => {
    const { service, prisma, reimbursementRepository } = buildMocks();
    reimbursementRepository.findById.mockResolvedValue(
      makeReimbursement({
        status: ReimbursementStatus.PENDING_REVIEW,
        submittedById: 'wx-admin-001',
        paymentProofUrls: [],
      }),
    );

    const result = await service.reviewReimbursement('reimb-1', 'wx-admin-001', {
      decision: 'APPROVE',
    });

    expect(result).toBeDefined();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
