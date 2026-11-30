// uuid 只在实体工厂里用；它发布的是 ESM，jest 默认不转 node_modules，
// 这里直接替身，避免整个服务依赖链被卡在 import 阶段。
jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000000',
}));

import { BadRequestException } from '@nestjs/common';
import { StaffProductionService } from '../kitchen.service';
import {
  MAX_RAW_PHOTOS,
  PackagingUnit,
} from '../../../domain/production/packaging-unit.entity';
import { PackagingUnitStatus } from '../../../domain/production/enums';
import type { RecipeSnapshot } from '../../../domain/recipe/types';

function makeUnit(photosRaw: string[]): PackagingUnit {
  return new PackagingUnit(
    'unit-1',
    'batch-1',
    {} as RecipeSnapshot,
    1000,
    ['order-item-1'],
    new Date('2026-11-30T09:00:00+08:00'),
    PackagingUnitStatus.IN_PROGRESS,
    null,
    photosRaw,
  );
}

function makeService(unit: PackagingUnit) {
  const productionRepository = {
    findPackagingUnitById: jest.fn().mockResolvedValue(unit),
    updatePackagingUnit: jest.fn(async (value: PackagingUnit) => value),
  };
  const cosService = {
    checkFileExists: jest.fn().mockResolvedValue(true),
  };

  const service = new StaffProductionService(
    {} as any,
    {} as any,
    productionRepository as any,
    {} as any,
    {} as any,
    cosService as any,
    {} as any,
    {} as any,
    {} as any,
  );

  return { service, productionRepository };
}

describe('StaffProductionService.uploadProductionPhotos', () => {
  it('已有 3 张时第 4 张能存进去（不再被内部上限挡住）', async () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg', 'p3.jpg']);
    const { service } = makeService(unit);

    const updated = await service.uploadProductionPhotos('unit-1', ['p4.jpg']);

    expect(updated.photosRaw).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);
  });

  it('已有 5 张时再传，返回带中文原因的 400，而不是 500', async () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg']);
    const { service } = makeService(unit);

    const error = await service
      .uploadProductionPhotos('unit-1', ['p6.jpg'])
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      `备料照片最多 ${MAX_RAW_PHOTOS} 张，已经上传 5 张`,
    );
  });
});
