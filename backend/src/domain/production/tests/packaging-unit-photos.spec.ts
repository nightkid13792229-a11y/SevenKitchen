import type { RecipeSnapshot } from '../../recipe/types';
import { ValidationError } from '../../common/errors';
import {
  MAX_RAW_PHOTOS,
  PackagingUnit,
} from '../packaging-unit.entity';
import { PackagingUnitStatus } from '../enums';

function makeUnit(photosRaw: string[] = []): PackagingUnit {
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

describe('PackagingUnit 备料照片上限', () => {
  it('已有 3 张还能再传第 4 张（2026-11-30 修的正是这里）', () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg', 'p3.jpg']);

    unit.uploadPhotos(['p4.jpg']);

    expect(unit.photosRaw).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);
  });

  it('已有 4 张还能再传第 5 张', () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg']);

    unit.uploadPhotos(['p5.jpg']);

    expect(unit.photosRaw).toHaveLength(MAX_RAW_PHOTOS);
  });

  it('已有 5 张时第 6 张被拒绝', () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg']);

    expect(() => unit.uploadPhotos(['p6.jpg'])).toThrow(ValidationError);
    expect(unit.photosRaw).toHaveLength(MAX_RAW_PHOTOS);
  });

  it('替换照片允许 5 张，超过 5 张或少于 2 张都拒绝', () => {
    const unit = makeUnit(['p1.jpg', 'p2.jpg']);

    unit.replacePhotos(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg']);
    expect(unit.photosRaw).toHaveLength(MAX_RAW_PHOTOS);

    expect(() =>
      unit.replacePhotos(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg', 'f.jpg']),
    ).toThrow(ValidationError);
    expect(() => unit.replacePhotos(['a.jpg'])).toThrow(ValidationError);
  });
});
