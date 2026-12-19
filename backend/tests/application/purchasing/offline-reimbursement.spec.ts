jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000099',
}));

import { ConflictException } from '@nestjs/common';
import { ReimbursementService } from '../../../src/application/purchasing/reimbursement.service';
import { evaluateReimbursement } from '../../../src/application/purchasing/reimbursement-review.rules';
import { PurchaseListKind, ReimbursementStatus } from '../../../src/domain/purchasing/enums';

function createMockDb(overrides: Record<string, any> = {}) {
  const store: any = {
    reimbursement: null,
    purchaseLists: [],
    purchaseItems: [],
    purchaseRecords: [],
    ledgerEntries: [],
    stocktakeLines: [],
    events: [],
    ...overrides,
  };

  const prisma: any = {
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
    user: { findUnique: jest.fn().mockResolvedValue({ nickname: '测试员工' }) },
    reimbursementReviewEvent: {
      create: jest.fn(async ({ data }: any) => {
        store.events.push(data);
        return data;
      }),
    },
    ingredient: {
      findUnique: jest.fn(),
    },
    procurementSku: {
      findFirst: jest.fn(),
    },
    reimbursement: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.clientRequestId) {
          return store.reimbursement?.clientRequestId === where.clientRequestId
            ? store.reimbursement
            : null;
        }
        if (where.id && store.reimbursement?.id === where.id) {
          return {
            ...store.reimbursement,
            purchaseLists: store.purchaseLists.map((l: any) => ({
              ...l,
              items: store.purchaseItems.filter((i: any) => i.purchaseListId === l.id),
              records: store.purchaseRecords.filter((r: any) => r.purchaseListId === l.id),
            })),
            submittedBy: { id: 'u-1', nickname: '小陈', phone: '13800000000' },
            reviewedBy: null,
          };
        }
        return null;
      }),
      create: jest.fn(async ({ data }: any) => {
        store.reimbursement = { ...data };
        return store.reimbursement;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (!store.reimbursement || store.reimbursement.id !== where.id) {
          return { count: 0 };
        }
        if (where.status) {
          if (typeof where.status === 'string' && store.reimbursement.status !== where.status) {
            return { count: 0 };
          }
          if (where.status.in && !where.status.in.includes(store.reimbursement.status)) {
            return { count: 0 };
          }
        }
        store.reimbursement = { ...store.reimbursement, ...data };
        return { count: 1 };
      }),
      count: jest.fn(async () => 1),
      delete: jest.fn(async () => ({})),
    },
    purchaseList: {
      create: jest.fn(async ({ data }: any) => {
        store.purchaseLists.push({ ...data });
        return data;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.purchaseLists
          .filter((l: any) => (!where?.reimbursementId || l.reimbursementId === where.reimbursementId))
          .filter((l: any) => (!where?.kind || l.kind === where.kind))
          .map((l: any) => ({
            ...l,
            records: store.purchaseRecords.filter((r: any) => r.purchaseListId === l.id),
          })),
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const target = store.purchaseLists.find((l: any) => l.id === where.id);
        if (target) Object.assign(target, data);
        return target;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const l of store.purchaseLists) {
          if (where.reimbursementId && l.reimbursementId !== where.reimbursementId) continue;
          if (where.kind?.not && l.kind === where.kind.not) continue;
          Object.assign(l, data);
          count += 1;
        }
        return { count };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const ids = new Set(where.id?.in || []);
        store.purchaseLists = store.purchaseLists.filter((l: any) => !ids.has(l.id));
        return { count: ids.size };
      }),
    },
    purchaseItem: {
      create: jest.fn(async ({ data }: any) => {
        store.purchaseItems.push({ ...data });
        return data;
      }),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    purchaseRecord: {
      create: jest.fn(async ({ data }: any) => {
        store.purchaseRecords.push({ ...data });
        return data;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        store.purchaseRecords.filter((r: any) =>
          where.id?.in ? where.id.in.includes(r.id) : true,
        ),
      ),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    inventoryLedgerEntry: {
      findMany: jest.fn(async ({ where }: any) =>
        store.ledgerEntries.filter((e: any) => {
          if (where.sourceId?.in && !where.sourceId.in.includes(e.sourceId)) return false;
          if (where.sourceId && typeof where.sourceId === 'string' && e.sourceId !== where.sourceId) return false;
          if (where.sourceType?.in && !where.sourceType.in.includes(e.sourceType)) return false;
          if (typeof where.sourceType === 'string' && e.sourceType !== where.sourceType) return false;
          if (where.sourceVersion !== undefined && e.sourceVersion !== where.sourceVersion) return false;
          return true;
        }),
      ),
      count: jest.fn(async ({ where }: any) =>
        store.ledgerEntries.filter(
          (e: any) =>
            e.sourceId === where.sourceId &&
            e.sourceType === where.sourceType &&
            e.sourceVersion === where.sourceVersion,
        ).length,
      ),
      createMany: jest.fn(async ({ data }: any) => {
        store.ledgerEntries.push(...data);
        return { count: data.length };
      }),
    },
    inventoryStocktakeLine: {
      findMany: jest.fn(async ({ where }: any) =>
        store.stocktakeLines.filter((line: any) => {
          if (where.ingredientId?.in && !where.ingredientId.in.includes(line.ingredientId)) return false;
          if (typeof where.ingredientId === 'string' && line.ingredientId !== where.ingredientId) return false;
          return true;
        }),
      ),
    },
    ingredientPriceChange: {
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };

  const repo: any = {
    findById: jest.fn(async (id: string) => {
      const row = await prisma.reimbursement.findUnique({ where: { id } });
      if (!row) return null;
      return {
        ...row,
        review: jest.fn(function (this: any, reviewerId: string, decision: string, comment?: string) {
          this.status = decision === 'APPROVE' ? 'REIMBURSED' : decision;
          this.reviewedById = reviewerId;
          this.reviewedAt = new Date();
          this.reviewComment = comment;
        }),
      };
    }),
    findClaimNumbersByPrefix: jest.fn(async () => []),
  };

  const pricing: any = {
    syncPendingChangesForReimbursement: jest.fn(async () => []),
    autoApproveEligibleChangesForReimbursement: jest.fn(async () => []),
    applyApprovedChangesForReimbursement: jest.fn(async () => []),
    rejectChangesForReimbursement: jest.fn(async () => []),
    revertApprovedChangesForReimbursement: jest.fn(async () => []),
  };

  const inventoryService: any = {
    inboundFromPurchaseRecords: jest.fn(async (records: any[]) => {
      for (const r of records) {
        const nextVersion = Number(r.inboundVersion ?? 0) + 1;
        const target = store.purchaseRecords.find((x: any) => x.id === r.id);
        if (target) target.inboundVersion = nextVersion;
        store.ledgerEntries.push({
          id: `led-${r.id}-${nextVersion}`,
          ingredientId: r.ingredientId,
          deltaG: Number(r.actualBaseQuantity),
          sourceType: 'PURCHASE_RECORD',
          sourceId: r.id,
          sourceVersion: nextVersion,
          costAmount: null,
          createdAt: new Date('2026-12-19T08:00:00Z'),
        });
      }
      return { createdCount: records.length, skippedCount: 0 };
    }),
  };

  const platformOptions: any = {
    listSet: jest.fn(async () => [
      { code: '农贸市场', label: '农贸市场 / 线下散买', extra: { aliases: ['线下散买'] } },
    ]),
  };

  const service = new ReimbursementService(
    repo,
    {} as any,
    {} as any,
    pricing,
    {} as any,
    prisma,
    inventoryService,
    platformOptions,
  );

  return { service, prisma, store, inventoryService, repo };
}

describe('线下现买一站式报销与双端统一审核', () => {
  it('提交线下现买报销：总额严格等于明细之和，生成 OFFLINE_REIMBURSEMENT 独立单且不提前入库', async () => {
    const { service, prisma, store, inventoryService } = createMockDb();
    prisma.ingredient.findUnique.mockResolvedValue({
      id: 'ing-niuxin',
      name: '牛心',
      type: 'FOOD',
      baseUnit: 'G',
      purchaseUnit: 'g',
      purchaseToBaseRatio: 1,
    });
    prisma.procurementSku.findFirst.mockResolvedValue({
      id: 'sku-niuxin-kg',
      name: '牛心',
      productModel: '散称',
      purchaseChannel: '农贸市场',
      purchaseUnit: 'kg',
      purchaseToBaseRatio: 1000,
      packaging: { printedText: '散称' },
    });

    const saved = await service.submitOfflineReimbursement(
      {
        channel: '农贸市场 / 线下散买',
        purchaseDate: '2026-12-19',
        items: [{ ingredientId: 'ing-niuxin', quantity: 800, unit: 'g', actualCost: 23 }],
        receiptUrls: ['https://example.com/pay.jpg'],
        receiptHashes: ['hash-1'],
        notes: '菜场现买',
        clientRequestId: 'req-123',
      },
      'u-1',
    );

    expect(saved.totalActualCost).toBe(23);
    expect(store.purchaseLists[0].kind).toBe(PurchaseListKind.OFFLINE_REIMBURSEMENT);
    expect(store.purchaseLists[0].arrivedAt).toBeUndefined();
    expect(store.purchaseRecords[0].actualBaseQuantity).toBe(800);
    expect(store.purchaseRecords[0].actualQuantity).toBe(0.8);
    expect(inventoryService.inboundFromPurchaseRecords).not.toHaveBeenCalled();

    // 幂等重复提交返回同一张单
    const dup = await service.submitOfflineReimbursement(
      {
        purchaseDate: '2026-12-19',
        items: [{ ingredientId: 'ing-niuxin', quantity: 800, unit: 'g', actualCost: 23 }],
        receiptUrls: ['https://example.com/pay.jpg'],
        clientRequestId: 'req-123',
      },
      'u-1',
    );
    expect(dup.id).toBe(saved.id);
    expect(prisma.reimbursement.create).toHaveBeenCalledTimes(1);
  });

  it('两级盘点防重：跨日/提单后盘点报 HARD，同日提单前盘点报 SAME_DAY', async () => {
    const { service, store } = createMockDb({
      reimbursement: {
        id: 'reimb-1',
        submittedAt: new Date('2026-12-19T10:00:00+08:00'),
      },
      purchaseLists: [
        {
          id: 'list-1',
          kind: PurchaseListKind.OFFLINE_REIMBURSEMENT,
          channel: '农贸市场',
          orderPlacedAt: new Date('2026-12-19T12:00:00+08:00'),
        },
      ],
      purchaseItems: [
        {
          id: 'item-2',
          purchaseListId: 'list-2',
          ingredientId: 'ing-niuxin',
          ingredientName: '牛心',
          type: 'FOOD',
          quantityNeeded: 0.8,
          quantityUnit: 'kg',
          displayUnit: 'kg',
          estimatedCost: 23,
        },
      ],
      purchaseRecords: [
        {
          id: 'rec-1',
          purchaseListId: 'list-1',
          purchaseItemId: 'item-1',
          ingredientId: 'ing-niuxin',
          ingredientName: '牛心',
          actualBaseQuantity: 800,
          actualBaseUnit: 'G',
          actualCost: 23,
          inboundVersion: 0,
        },
      ],
      stocktakeLines: [
        {
          ingredientId: 'ing-niuxin',
          countedQuantityG: 500,
          countedAt: new Date('2026-12-19T09:00:00+08:00'),
          stocktake: { status: 'SUBMITTED', submittedAt: null, appliedAt: null },
        },
      ],
    });

    const sameDay = await service.inspectOfflineInboundConflicts('reimb-1');
    expect(sameDay.items[0].conflictLevel).toBe('SAME_DAY');
    expect(sameDay.items[0].recommendedInbound).toBe(true);

    // 改为提单之后才盘点 → HARD
    store.stocktakeLines[0].countedAt = new Date('2026-12-19T15:10:00+08:00');
    const hard = await service.inspectOfflineInboundConflicts('reimb-1');
    expect(hard.items[0].conflictLevel).toBe('HARD');
    expect(hard.items[0].recommendedInbound).toBe(false);
  });

  it('审核乐观锁防并发 + 撤销审核允许负库存冲红并跳过入库后已盘点项', async () => {
    const { service, store, inventoryService } = createMockDb({
      reimbursement: {
        id: 'reimb-2',
        claimNumber: 'BX202612190002',
        status: ReimbursementStatus.PENDING_REVIEW,
        totalActualCost: 23,
        totalEstimatedCost: 23,
        receiptUrls: ['https://example.com/a.jpg'],
        paymentProofUrls: ['https://example.com/p.jpg'],
        submittedById: 'u-1',
        submittedAt: new Date('2026-12-19T02:00:00Z'),
        createdAt: new Date('2026-12-19T02:00:00Z'),
        updatedAt: new Date('2026-12-19T02:00:00Z'),
      },
      purchaseLists: [
        {
          id: 'list-2',
          kind: PurchaseListKind.OFFLINE_REIMBURSEMENT,
          status: 'COMPLETED',
          reimbursementId: 'reimb-2',
          channel: '农贸市场',
          targetDate: new Date('2026-12-19T04:00:00Z'),
          orderPlacedAt: new Date('2026-12-19T04:00:00Z'),
          itemCount: 1,
          totalEstimatedCost: 23,
          createdById: 'u-1',
          sourceOrderIds: [],
          createdAt: new Date('2026-12-19T02:00:00Z'),
          updatedAt: new Date('2026-12-19T02:00:00Z'),
        },
      ],
      purchaseItems: [
        {
          id: 'item-2',
          purchaseListId: 'list-2',
          ingredientId: 'ing-niuxin',
          ingredientName: '牛心',
          type: 'FOOD',
          quantityNeeded: 0.8,
          quantityUnit: 'kg',
          displayUnit: 'kg',
          estimatedCost: 23,
        },
      ],
      purchaseRecords: [
        {
          id: 'rec-2',
          purchaseListId: 'list-2',
          purchaseItemId: 'item-2',
          ingredientId: 'ing-niuxin',
          ingredientName: '牛心',
          actualBaseQuantity: 800,
          actualBaseUnit: 'G',
          actualCost: 23,
          inboundVersion: 0,
        },
      ],
    });

    await service.reviewReimbursement('reimb-2', 'admin-1', {
      decision: 'APPROVE',
      inboundRecordIds: ['rec-2'],
    });
    expect(inventoryService.inboundFromPurchaseRecords).toHaveBeenCalledTimes(1);
    expect(store.reimbursement.status).toBe('REIMBURSED');

    // 再次并发审批被乐观锁拦下
    await expect(
      service.reviewReimbursement('reimb-2', 'admin-1', { decision: 'APPROVE' }),
    ).rejects.toBeInstanceOf(ConflictException);

    // 撤销审核（无后续盘点）：直接写负数冲红流水，不拦负库存
    const reverted = await service.revertReimbursement('reimb-2', 'admin-1', '重审');
    expect(reverted.skippedStocktakeReversals).toEqual([]);
    const reversals = store.ledgerEntries.filter(
      (e: any) => e.sourceType === 'PURCHASE_RECORD_REVERSAL',
    );
    expect(reversals).toHaveLength(1);
    expect(reversals[0].deltaG).toBe(-800);
    expect(store.purchaseLists[0].arrivedAt).toBeNull();
  });

  it('重复付款截图指纹规则触发 HIGH 风险告警', () => {
    const result = evaluateReimbursement({
      claimNumber: 'BX202612190005',
      totalActualCost: 30,
      voucherAmount: null,
      differenceAmount: null,
      differenceNote: null,
      receiptCount: 1,
      hasPaymentProof: false,
      records: [],
      imports: [],
      listKinds: ['OFFLINE_REIMBURSEMENT'],
      duplicateReceiptClaimNumbers: ['BX202612180001'],
    });
    expect(result.riskLevel).toBe('HIGH');
    expect(result.findings.some((f) => f.code === 'DUPLICATE_RECEIPT')).toBe(true);
  });

  it('无价散称 SKU 回退到原料每克价时按换算比乘以 1000（避免估价缩小 1000 倍）', () => {
    const { PurchasingService } = require('../../../src/application/purchasing/purchasing.service');
    const svc = Object.create(PurchasingService.prototype);
    const profile = svc.resolveProcurementExecutionProfile({
      ingredient: {
        id: 'ing-niuxin',
        baseUnit: 'G',
        purchaseUnit: 'g',
        purchaseToBaseRatio: 1,
        currentPricePerPurchaseUnit: 0.028,
      },
      procurementSkus: [
        {
          id: 'sku-niuxin-kg',
          name: '牛心',
          purchaseChannel: '农贸市场',
          purchaseUnit: 'kg',
          purchaseToBaseRatio: 1000,
          currentPurchasePrice: null,
          isActive: true,
        },
      ],
    });
    expect(profile.currentPricePerPurchaseUnit).toBeCloseTo(28, 4);
    expect(profile.purchaseUnit).toBe('kg');
    expect(profile.purchaseToBaseRatio).toBe(1000);
  });
});
