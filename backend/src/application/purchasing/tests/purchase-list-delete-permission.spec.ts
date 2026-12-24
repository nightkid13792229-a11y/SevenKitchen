/**
 * 采购清单删除权限（2026-11-25）
 *
 * 清单改成团队共享之后，员工能看到彼此的清单。删单不再是谁都能做：
 * 别人可能正拿着这张单在超市里采购，删掉会把订单状态退回「已付款」。
 * 所以只有创建人自己和管理员能删。
 */

// uuid 13 是纯 ESM，jest 的 CommonJS 运行时加载不了；这两个用例不依赖随机 id。
jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000001',
}));

import { ForbiddenException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';

function buildService(purchaseList: any) {
  const deleted: string[] = [];
  const purchaseListRepository: any = {
    findById: async () => purchaseList,
    delete: async (id: string) => {
      deleted.push(id);
    },
  };
  const inventoryService: any = {
    releaseAllocationsForPurchaseList: async () => undefined,
  };

  const service = new PurchasingService(
    {} as any, // orderRepository
    {} as any, // statusHistoryRepository
    {} as any, // ingredientRepository
    {} as any, // recommendedProductService
    inventoryService,
    {} as any, // procurementSkuService
    purchaseListRepository,
    {} as any, // purchaseRecordRepository
    {} as any, // platformOptions
    {} as any, // prisma
  );

  return { service, deleted };
}

const bossList = {
  id: 'list-1',
  status: 'PENDING',
  reimbursementId: null,
  createdById: 'boss-user',
  sourceOrderIds: [],
};

describe('删除采购清单：只有创建人和管理员', () => {
  it('员工不能删别人建的清单', async () => {
    const { service, deleted } = buildService(bossList);

    await expect(
      service.deletePurchaseList('list-1', 'staff-user', 'STAFF'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(deleted).toEqual([]);
  });

  it('员工可以删自己建的清单', async () => {
    const { service, deleted } = buildService({
      ...bossList,
      createdById: 'staff-user',
    });

    const result = await service.deletePurchaseList(
      'list-1',
      'staff-user',
      'STAFF',
    );

    expect(result.deletedId).toBe('list-1');
    expect(deleted).toEqual(['list-1']);
  });

  it('管理员可以删别人建的清单', async () => {
    const { service, deleted } = buildService(bossList);

    const result = await service.deletePurchaseList(
      'list-1',
      'admin-user',
      'ADMIN',
    );

    expect(result.deletedId).toBe('list-1');
    expect(deleted).toEqual(['list-1']);
  });

  it('删除试吃装采购清单时同步解绑并把 PURCHASING 备货计划回退为 PLANNED', async () => {
    const updateManyCalls: any[] = [];
    const deleted: string[] = [];
    const service = new PurchasingService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { releaseAllocationsForPurchaseList: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {
        findById: async () => ({
          ...bossList,
          sourceTastingPackPlanId: 'plan-1',
        }),
        delete: async (id: string) => {
          deleted.push(id);
        },
      } as any,
      {} as any,
      {} as any,
      {
        tastingPackProductionPlan: {
          updateMany: jest.fn(async (args: any) => {
            updateManyCalls.push(args);
            return { count: 2 };
          }),
        },
      } as any,
    );

    const result = await service.deletePurchaseList('list-1', 'admin-user', 'ADMIN');

    expect(result.deletedId).toBe('list-1');
    expect(deleted).toEqual(['list-1']);
    expect(updateManyCalls[0]).toEqual({
      where: { purchaseListId: 'list-1', status: 'PURCHASING' },
      data: { purchaseListId: null, status: 'PLANNED' },
    });
    expect(updateManyCalls[1]).toEqual({
      where: { purchaseListId: 'list-1' },
      data: { purchaseListId: null },
    });
  });

  it('mergeOrCreateTastingPurchaseList 在 advisory lock 事务内查可用库存并写入预占', async () => {
    const callOrder: string[] = [];
    const tx: any = {
      $executeRaw: jest.fn(async () => {
        callOrder.push('advisory_lock');
        return 1;
      }),
      purchaseList: {
        findFirst: jest.fn(async () => {
          callOrder.push('find_existing');
          return null;
        }),
        create: jest.fn(async () => {
          callOrder.push('create_list');
          return { id: 'pl-tasting-1' };
        }),
      },
    };

    const inventoryService: any = {
      getAvailabilityByIngredientIds: jest.fn(async (_ids, _range, _excl, passedTx) => {
        callOrder.push(passedTx === tx ? 'availability_in_tx' : 'availability_out_tx');
        return new Map([
          [
            'ing-pumpkin',
            {
              ingredientId: 'ing-pumpkin',
              onHandQuantityG: 300,
              allocatedQuantityG: 0,
              availableQuantityG: 300,
              inTransitQuantityG: 0,
            },
          ],
        ]);
      }),
      createAllocationForOrderDemand: jest.fn(async (_dto, passedTx) => {
        callOrder.push(passedTx === tx ? 'allocate_in_tx' : 'allocate_out_tx');
        return { id: 'alloc-1' };
      }),
    };

    const service = new PurchasingService(
      {} as any,
      {} as any,
      {
        findByIds: jest.fn(async () => [
          {
            id: 'ing-pumpkin',
            name: '南瓜',
            type: 'FOOD',
            baseUnit: 'G',
            procurementStrategy: 'HYBRID',
            inventoryTracked: true,
            getUnitCost: () => 0.01,
          },
        ]),
      } as any,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      inventoryService,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        $transaction: jest.fn(async (cb: any) => cb(tx)),
      } as any,
    );

    const res = await service.mergeOrCreateTastingPurchaseList({
      planId: 'plan-1',
      targetDate: '2026-12-25',
      createdById: 'admin-1',
      ingredientDetails: [
        {
          ingredientId: 'ing-pumpkin',
          name: '南瓜',
          type: 'FOOD',
          amount: 0.5, // 500g
          purchaseAmount: 0.5,
          unit: 'kg',
          cost: 5,
        },
      ],
    });

    expect(res).toEqual({ id: 'pl-tasting-1', merged: false });
    expect(callOrder).toEqual([
      'advisory_lock',
      'availability_in_tx',
      'find_existing',
      'create_list',
      'allocate_in_tx',
    ]);
  });

  it('mergeOrCreateTastingPurchaseList 合并分支：在锁内更新 usesInventory 与库存快照并写入增量预占', async () => {
    const callOrder: string[] = [];
    const updatedItems: any[] = [];
    const tx: any = {
      $executeRaw: jest.fn(async () => {
        callOrder.push('advisory_lock');
        return 1;
      }),
      purchaseList: {
        findFirst: jest.fn(async () => {
          callOrder.push('find_existing');
          return {
            id: 'pl-tasting-existing',
            itemCount: 1,
            totalEstimatedCost: 5,
            items: [
              {
                id: 'item-1',
                ingredientId: 'ing-pumpkin',
                quantityNeeded: 0.2,
                estimatedCost: 2,
                grossQuantityNeeded: 0.5,
                stockDeductedQuantity: 0.3,
                purchaseShortageQuantity: 0.2,
                usesInventory: true,
                onHandQuantity: 0.5,
                allocatedQuantity: 0,
                availableQuantity: 0.5,
              },
            ],
          };
        }),
        update: jest.fn(async () => {
          callOrder.push('update_list');
          return { id: 'pl-tasting-existing' };
        }),
      },
      purchaseItem: {
        update: jest.fn(async (args: any) => {
          callOrder.push('update_item');
          updatedItems.push(args.data);
          return args;
        }),
      },
    };

    const inventoryService: any = {
      getAvailabilityByIngredientIds: jest.fn(async (_ids, _range, _excl, passedTx) => {
        callOrder.push(passedTx === tx ? 'availability_in_tx' : 'availability_out_tx');
        return new Map([
          [
            'ing-pumpkin',
            {
              ingredientId: 'ing-pumpkin',
              onHandQuantityG: 500,
              allocatedQuantityG: 300, // 包含本单第一次合并建的 300g 预占
              availableQuantityG: 200,
              inTransitQuantityG: 0,
            },
          ],
        ]);
      }),
      createAllocationForOrderDemand: jest.fn(async (_dto, passedTx) => {
        callOrder.push(passedTx === tx ? 'allocate_in_tx' : 'allocate_out_tx');
        return { id: 'alloc-2' };
      }),
    };

    const service = new PurchasingService(
      {} as any,
      {} as any,
      {
        findByIds: jest.fn(async () => [
          {
            id: 'ing-pumpkin',
            name: '南瓜',
            type: 'FOOD',
            baseUnit: 'G',
            procurementStrategy: 'HYBRID',
            inventoryTracked: true,
            getUnitCost: () => 0.01,
          },
        ]),
      } as any,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      inventoryService,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        $transaction: jest.fn(async (cb: any) => cb(tx)),
      } as any,
    );

    const res = await service.mergeOrCreateTastingPurchaseList({
      planId: 'plan-2',
      targetDate: '2026-12-25',
      createdById: 'admin-1',
      ingredientDetails: [
        {
          ingredientId: 'ing-pumpkin',
          name: '南瓜',
          type: 'FOOD',
          amount: 0.4, // 400g，抵扣剩余可用 200g，短缺 200g
          purchaseAmount: 0.4,
          unit: 'kg',
          cost: 4,
        },
      ],
    });

    expect(res).toEqual({ id: 'pl-tasting-existing', merged: true });
    expect(callOrder).toEqual([
      'advisory_lock',
      'availability_in_tx',
      'find_existing',
      'update_item',
      'update_list',
      'allocate_in_tx',
    ]);
    // 合并后对账：gross=0.9, stockDeducted=0.5, shortage=0.4, onHand=0.5, allocated=0(扣除本单前次0.3), available=0.5 >= stockDeducted
    expect(updatedItems[0].usesInventory).toBe(true);
    expect(updatedItems[0].grossQuantityNeeded).toBeCloseTo(0.9, 6);
    expect(updatedItems[0].stockDeductedQuantity).toBeCloseTo(0.5, 6);
    expect(updatedItems[0].purchaseShortageQuantity).toBeCloseTo(0.4, 6);
    expect(updatedItems[0].quantityNeeded).toBeCloseTo(0.4, 6);
    expect(updatedItems[0].onHandQuantity).toBeCloseTo(0.5, 6);
    expect(updatedItems[0].allocatedQuantity).toBeCloseTo(0, 6);
    expect(updatedItems[0].availableQuantity).toBeCloseTo(0.5, 6);
  });

  it('deletePurchaseList 删试吃采购单：在同一事务内先拿同日 advisory lock，再释放预占、解绑试吃计划并删单', async () => {
    const callOrder: string[] = [];
    const tx: any = {
      $executeRaw: jest.fn(async () => {
        callOrder.push('advisory_lock');
        return 1;
      }),
      purchaseList: {
        findUnique: jest.fn(async () => {
          callOrder.push('recheck_list');
          return {
            id: 'pl-tasting-del',
            status: 'PENDING',
            reimbursementId: null,
          };
        }),
        delete: jest.fn(async () => {
          callOrder.push('delete_list_in_tx');
          return { id: 'pl-tasting-del' };
        }),
      },
      tastingPackProductionPlan: {
        updateMany: jest.fn(async () => {
          callOrder.push('unbind_plan_in_tx');
          return { count: 1 };
        }),
      },
    };
    const inventoryService: any = {
      releaseAllocationsForPurchaseList: jest.fn(async (_id, passedTx) => {
        callOrder.push(passedTx === tx ? 'release_in_tx' : 'release_out_tx');
      }),
    };
    const service = new PurchasingService(
      { findById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      inventoryService,
      {} as any,
      {
        findById: jest.fn(async () => ({
          id: 'pl-tasting-del',
          createdById: 'admin-1',
          status: 'PENDING',
          reimbursementId: null,
          sourceOrderIds: [],
          sourceTastingPackPlanId: 'plan-1',
          targetDate: new Date('2026-12-25T12:00:00'),
        })),
        delete: jest.fn(),
      } as any,
      {} as any,
      {} as any,
      {
        $transaction: jest.fn(async (cb: any) => cb(tx)),
      } as any,
    );

    const res = await service.deletePurchaseList(
      'pl-tasting-del',
      'admin-1',
      'ADMIN',
    );
    expect(res.deletedId).toBe('pl-tasting-del');
    expect(callOrder).toEqual([
      'advisory_lock',
      'recheck_list',
      'release_in_tx',
      'unbind_plan_in_tx',
      'unbind_plan_in_tx',
      'delete_list_in_tx',
    ]);
  });

  it('generatePurchaseListFromTastingPackPlan（手工试吃采购）也在同日 advisory lock 事务内查库存并建预占', async () => {
    const callOrder: string[] = [];
    const tx: any = {
      $executeRaw: jest.fn(async () => {
        callOrder.push('advisory_lock');
        return 1;
      }),
      purchaseList: {
        create: jest.fn(async () => {
          callOrder.push('create_list_in_tx');
          return { id: 'pl-manual-tasting' };
        }),
      },
    };
    const inventoryService: any = {
      getAvailabilityByIngredientIds: jest.fn(async (_ids, _r, _e, passedTx) => {
        callOrder.push(passedTx === tx ? 'availability_in_tx' : 'availability_out_tx');
        return new Map([
          [
            'ing-pumpkin',
            {
              ingredientId: 'ing-pumpkin',
              onHandQuantityG: 300,
              allocatedQuantityG: 0,
              availableQuantityG: 300,
              inTransitQuantityG: 0,
            },
          ],
        ]);
      }),
      createAllocationForOrderDemand: jest.fn(async (_dto, passedTx) => {
        callOrder.push(passedTx === tx ? 'allocate_in_tx' : 'allocate_out_tx');
        return { id: 'alloc-manual' };
      }),
    };
    const service = new PurchasingService(
      {} as any,
      {} as any,
      {
        findByIds: jest.fn(async () => [
          {
            id: 'ing-pumpkin',
            name: '南瓜',
            type: 'FOOD',
            baseUnit: 'G',
            procurementStrategy: 'HYBRID',
            inventoryTracked: true,
            getUnitCost: () => 0.01,
          },
        ]),
      } as any,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      inventoryService,
      { batchFindActive: jest.fn(async () => new Map()) } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        $transaction: jest.fn(async (cb: any) => cb(tx)),
      } as any,
    );

    const saved = await service.generatePurchaseListFromTastingPackPlan({
      planId: 'plan-manual',
      targetDate: '2026-12-25',
      createdById: 'admin-1',
      ingredientDetails: [
        {
          ingredientId: 'ing-pumpkin',
          name: '南瓜',
          type: 'FOOD',
          amount: 0.5,
          purchaseAmount: 0.5,
          unit: 'kg',
          cost: 5,
        },
      ],
    });

    expect(saved.id).toBe('pl-manual-tasting');
    expect(callOrder).toEqual([
      'advisory_lock',
      'availability_in_tx',
      'create_list_in_tx',
      'allocate_in_tx',
    ]);
  });
});
