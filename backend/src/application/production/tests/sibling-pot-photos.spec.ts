jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000000',
}));

import { StaffProductionService } from '../kitchen.service';
import {
  MIN_SHARED_SIBLING_PHOTOS,
  resolveSiblingPotPhotos,
} from '../sibling-pot-photos';
import { PackagingUnit } from '../../../domain/production/packaging-unit.entity';
import { ProductionBatch } from '../../../domain/production/production-batch.entity';
import {
  PackagingUnitStatus,
  ProductionBatchStatus,
} from '../../../domain/production/enums';
import type { RecipeSnapshot } from '../../../domain/recipe/types';

const BASE_RECIPE: RecipeSnapshot = {
  id: 'recipe-1',
  version: 1,
  name: '舒客 · 小米山药猪肉',
  production_loss_rate: 1.07,
  items: [],
} as any;

function makeUnit(overrides: {
  id: string;
  batchId?: string;
  sourceOrderItemIds: string[];
  photosRaw?: string[];
  status?: PackagingUnitStatus;
  totalProductionG?: number;
  createdAt?: Date;
  stockPortionPlan?: { packageSpecG: number; packageCount: number } | null;
}): PackagingUnit {
  return new PackagingUnit(
    overrides.id,
    overrides.batchId ?? 'batch-1',
    BASE_RECIPE,
    overrides.totalProductionG ?? 3000,
    overrides.sourceOrderItemIds,
    overrides.createdAt ?? new Date('2026-12-04T09:00:00Z'),
    overrides.status ?? PackagingUnitStatus.IN_PROGRESS,
    null,
    overrides.photosRaw ?? [],
    [],
    [],
    new Date('2026-12-04T09:00:00Z'),
    null,
    null,
    0,
    0,
    [],
    null,
    overrides.stockPortionPlan ?? null,
  );
}

describe('resolveSiblingPotPhotos', () => {
  it('同一笔订单拆成两锅时，第一锅上传 3 张后，第二锅识别为已满足且复用第一锅照片', () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: ['https://img/p1.jpg', 'https://img/p2.jpg', 'https://img/p3.jpg'],
      status: PackagingUnitStatus.COMPLETED,
    });
    const pot2 = makeUnit({
      id: 'pot-2',
      sourceOrderItemIds: ['item-1'],
      photosRaw: [],
      status: PackagingUnitStatus.IN_PROGRESS,
    });
    const potNumberMap = new Map([
      ['pot-1', 1],
      ['pot-2', 2],
    ]);

    const result = resolveSiblingPotPhotos({
      unit: pot2,
      sameBatchUnits: [pot1, pot2],
      potNumberMap,
    });

    expect(result).toEqual({
      sharedSiblingPhotos: [
        'https://img/p1.jpg',
        'https://img/p2.jpg',
        'https://img/p3.jpg',
      ],
      sharedPhotoSourcePotNumbers: [1],
      photosSatisfiedBySibling: true,
    });
  });

  it('先完成第 2 锅并传图时，第 1 锅同样能识别复用第 2 锅照片', () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: [],
      status: PackagingUnitStatus.IN_PROGRESS,
    });
    const pot2 = makeUnit({
      id: 'pot-2',
      sourceOrderItemIds: ['item-1'],
      photosRaw: ['https://img/a.jpg', 'https://img/b.jpg'],
      status: PackagingUnitStatus.COMPLETED,
    });
    const potNumberMap = new Map([
      ['pot-1', 1],
      ['pot-2', 2],
    ]);

    const result = resolveSiblingPotPhotos({
      unit: pot1,
      sameBatchUnits: [pot1, pot2],
      potNumberMap,
    });

    expect(result).toEqual({
      sharedSiblingPhotos: ['https://img/a.jpg', 'https://img/b.jpg'],
      sharedPhotoSourcePotNumbers: [2],
      photosSatisfiedBySibling: true,
    });
  });

  it('拆成三锅时，第 1 锅传图后第 2、3 锅都免重传', () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: ['https://img/1.jpg', 'https://img/2.jpg'],
    });
    const pot2 = makeUnit({ id: 'pot-2', sourceOrderItemIds: ['item-1'] });
    const pot3 = makeUnit({ id: 'pot-3', sourceOrderItemIds: ['item-1'] });
    const potNumberMap = new Map([
      ['pot-1', 1],
      ['pot-2', 2],
      ['pot-3', 3],
    ]);

    for (const target of [pot2, pot3]) {
      const result = resolveSiblingPotPhotos({
        unit: target,
        sameBatchUnits: [pot1, pot2, pot3],
        potNumberMap,
      });
      expect(result.photosSatisfiedBySibling).toBe(true);
      expect(result.sharedPhotoSourcePotNumbers).toEqual([1]);
    }
  });

  it('拼锅场景下，若本锅包含另一笔还没传图的订单明细，则不能免传', () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      sourceOrderItemIds: ['item-1', 'item-2'],
      photosRaw: ['https://img/1.jpg', 'https://img/2.jpg'],
    });
    const pot2 = makeUnit({
      id: 'pot-2',
      sourceOrderItemIds: ['item-2', 'item-3'],
      photosRaw: [],
    });
    const potNumberMap = new Map([
      ['pot-1', 1],
      ['pot-2', 2],
    ]);

    const result = resolveSiblingPotPhotos({
      unit: pot2,
      sameBatchUnits: [pot1, pot2],
      potNumberMap,
    });

    expect(result.photosSatisfiedBySibling).toBe(false);
    expect(result.sharedSiblingPhotos).toEqual([
      'https://img/1.jpg',
      'https://img/2.jpg',
    ]);
  });

  it('同订单买了两个不同食谱（不同 orderItemId）时，互不影响，仍需各自传图', () => {
    const potChicken = makeUnit({
      id: 'pot-chicken',
      sourceOrderItemIds: ['item-chicken'],
      photosRaw: ['https://img/c1.jpg', 'https://img/c2.jpg'],
    });
    const potBeef = makeUnit({
      id: 'pot-beef',
      sourceOrderItemIds: ['item-beef'],
      photosRaw: [],
    });

    const result = resolveSiblingPotPhotos({
      unit: potBeef,
      sameBatchUnits: [potChicken, potBeef],
      potNumberMap: new Map([
        ['pot-chicken', 1],
        ['pot-beef', 1],
      ]),
    });

    expect(result).toEqual({
      sharedSiblingPhotos: [],
      sharedPhotoSourcePotNumbers: [],
      photosSatisfiedBySibling: false,
    });
  });

  it('同单其它锅次只传了 1 张（不足 2 张）时，本锅仍不能免传', () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: ['https://img/only-one.jpg'],
    });
    const pot2 = makeUnit({
      id: 'pot-2',
      sourceOrderItemIds: ['item-1'],
      photosRaw: [],
    });

    const result = resolveSiblingPotPhotos({
      unit: pot2,
      sameBatchUnits: [pot1, pot2],
      potNumberMap: new Map([
        ['pot-1', 1],
        ['pot-2', 2],
      ]),
    });

    expect(MIN_SHARED_SIBLING_PHOTOS).toBe(2);
    expect(result.photosSatisfiedBySibling).toBe(false);
    expect(result.sharedSiblingPhotos).toEqual(['https://img/only-one.jpg']);
  });

  it('备货锅（sourceOrderItemIds 为空）不会被误判为已满足', () => {
    const stockPot1 = makeUnit({
      id: 'stock-1',
      sourceOrderItemIds: [],
      photosRaw: ['https://img/s1.jpg', 'https://img/s2.jpg'],
      stockPortionPlan: { packageSpecG: 100, packageCount: 30 },
    });
    const stockPot2 = makeUnit({
      id: 'stock-2',
      sourceOrderItemIds: [],
      photosRaw: [],
      stockPortionPlan: { packageSpecG: 100, packageCount: 30 },
    });

    const result = resolveSiblingPotPhotos({
      unit: stockPot2,
      sameBatchUnits: [stockPot1, stockPot2],
      potNumberMap: new Map([
        ['stock-1', 1],
        ['stock-2', 2],
      ]),
    });

    expect(result).toEqual({
      sharedSiblingPhotos: [],
      sharedPhotoSourcePotNumbers: [],
      photosSatisfiedBySibling: false,
    });
  });
});

describe('StaffProductionService.getPackagingUnits 同单拆锅共用备餐图', () => {
  it('即使按 status=IN_PROGRESS 筛选，也能感知同批次已完工锅次上传的照片', async () => {
    const pot1 = makeUnit({
      id: 'pot-1',
      batchId: 'batch-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: ['https://img/p1.jpg', 'https://img/p2.jpg', 'https://img/p3.jpg'],
      status: PackagingUnitStatus.COMPLETED,
      totalProductionG: 2000,
      createdAt: new Date('2026-12-04T05:51:54.453Z'),
    });
    const pot2 = makeUnit({
      id: 'pot-2',
      batchId: 'batch-1',
      sourceOrderItemIds: ['item-1'],
      photosRaw: [],
      status: PackagingUnitStatus.IN_PROGRESS,
      totalProductionG: 5200,
      createdAt: new Date('2026-12-04T05:51:54.500Z'),
    });

    const batch = new ProductionBatch(
      'batch-1',
      new Date('2026-12-04T04:00:00Z'),
      ProductionBatchStatus.IN_PRODUCTION,
      [pot1, pot2],
    );

    const productionRepository = {
      findAll: jest.fn().mockResolvedValue([batch]),
    };
    const orderRepository = {
      findByStatus: jest.fn().mockResolvedValue([]),
    };
    const purchaseListRepository = {
      findMany: jest.fn().mockResolvedValue({ list: [] }),
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        supplementLossRate: 1.0,
      }),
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

    const result = await service.getPackagingUnits({
      status: PackagingUnitStatus.IN_PROGRESS,
      page: 1,
      pageSize: 20,
    });

    expect(result.list).toHaveLength(1);
    expect(result.list[0].id).toBe('pot-2');
    expect(result.list[0].currentPotNumber).toBe(2);
    expect(result.list[0].totalPots).toBe(2);
    expect(result.list[0].photosSatisfiedBySibling).toBe(true);
    expect(result.list[0].sharedSiblingPhotos).toEqual([
      'https://img/p1.jpg',
      'https://img/p2.jpg',
      'https://img/p3.jpg',
    ]);
    expect(result.list[0].sharedPhotoSourcePotNumbers).toEqual([1]);
  });
});
