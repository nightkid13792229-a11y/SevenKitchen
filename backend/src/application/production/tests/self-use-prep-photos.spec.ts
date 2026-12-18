jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000000',
}));

import { StaffProductionService } from '../kitchen.service';
import { PackagingUnitStatus } from '../../../domain/production/enums';
import { PackagingUnit } from '../../../domain/production/packaging-unit.entity';

function makeUnit(
  id: string,
  batchId: string,
  sourceOrderItemIds: string[],
): PackagingUnit {
  return new PackagingUnit(
    id,
    batchId,
    {
      name: '牛里脊餐',
      version: 1,
      production_loss_rate: 1.07,
      items: [],
    } as any,
    2000,
    sourceOrderItemIds,
    new Date('2026-12-19T08:00:00Z'),
    PackagingUnitStatus.IN_PROGRESS,
  );
}

function makeOrder(id: string, itemId: string, isSelfUse: boolean) {
  return {
    id,
    orderNo: `ORD-${id}`,
    isSelfUse,
    dog: { name: isSelfUse ? '自家狗' : '顾客狗' },
    address: { recipientName: '张三', region: { city: '上海' } },
    items: [
      {
        id: itemId,
        packageSpecG: 200,
        packageCount: 5,
        packagePlan: null,
        customRequirements: null,
      },
    ],
  };
}

describe('KitchenService - pure self-use pot prep photo exemption', () => {
  function setup(orders: any[], units: PackagingUnit[]) {
    const productionRepository = {
      findAll: jest.fn().mockResolvedValue([
        {
          id: 'batch-1',
          source: 'ORDER',
          productionDate: new Date('2026-12-19T00:00:00Z'),
          packagingUnits: units,
        },
      ]),
    };
    const orderRepository = {
      findByStatus: jest.fn().mockImplementation(async (status: string) =>
        status === 'IN_PRODUCTION' ? orders : [],
      ),
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({ supplementLossRate: 1.05 }),
    };
    const purchaseListRepository = {
      findMany: jest.fn().mockResolvedValue({ list: [], total: 0 }),
    };

    const service = new StaffProductionService(
      {} as any,
      {} as any,
      productionRepository as any,
      purchaseListRepository as any,
      orderRepository as any,
      {} as any,
      {} as any,
      {} as any,
      globalConfigService as any,
    );
    return service;
  }

  it('exempts prep photos when every order item on the pot is a self-use order', async () => {
    const selfUseUnit = makeUnit('unit-self', 'batch-1', ['item-self']);
    const service = setup(
      [makeOrder('o-self', 'item-self', true)],
      [selfUseUnit],
    );

    const res = await service.getPackagingUnits({ page: 1, pageSize: 20 });
    expect(res.list).toHaveLength(1);
    expect(res.list[0].isSelfUseOnlyTask).toBe(true);
    expect(res.list[0].requiresPrepPhotos).toBe(false);
    expect(res.list[0].orderItems[0].isSelfUse).toBe(true);
  });

  it('still requires prep photos when a pot mixes a self-use order with a customer order', async () => {
    const mixedUnit = makeUnit('unit-mix', 'batch-1', [
      'item-self',
      'item-cust',
    ]);
    const service = setup(
      [
        makeOrder('o-self', 'item-self', true),
        makeOrder('o-cust', 'item-cust', false),
      ],
      [mixedUnit],
    );

    const res = await service.getPackagingUnits({ page: 1, pageSize: 20 });
    expect(res.list).toHaveLength(1);
    expect(res.list[0].isSelfUseOnlyTask).toBe(false);
    expect(res.list[0].requiresPrepPhotos).toBe(true);
  });
});
