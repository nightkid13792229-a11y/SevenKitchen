import type { PackagingUnit } from '../../domain/production/packaging-unit.entity';

/**
 * 同批同订单明细拆锅时，其它锅次至少已上传多少张备料照片，
 * 才算覆盖了本锅的备料照片要求（与员工端至少 2 张口径一致）。
 */
export const MIN_SHARED_SIBLING_PHOTOS = 2;

export interface SiblingPotPhotosResult {
  /** 同批次、同订单明细的其它锅次已上传的备料照片（按锅次升序、按 URL 去重） */
  sharedSiblingPhotos: string[];
  /** 上述照片来自同批次的哪几锅（升序去重） */
  sharedPhotoSourcePotNumbers: number[];
  /** 本锅关联的每一条订单明细，是否都已在同批次其它锅次传满至少 2 张备料照片 */
  photosSatisfiedBySibling: boolean;
}

/**
 * 计算某口锅是否可以复用同批次其它锅次已经上传的备料照片。
 *
 * 规则：
 * 1. 只在同一生产批次内匹配（跨批次互不影响）。
 * 2. 备货锅（没有 sourceOrderItemIds）不参与复用，避免空集合被误判为已满足。
 * 3. 只有当本锅包含的**每一条**订单明细，都已经在同批次其它锅次累计上传了
 *    至少 2 张备料照片时，本锅才免重复上传；
 *    如果本锅还拼了另一笔尚未传图的订单，则仍要求本锅上传照片，保证所有顾客都有图。
 */
export function resolveSiblingPotPhotos(params: {
  unit: PackagingUnit;
  sameBatchUnits: PackagingUnit[];
  potNumberMap?: Map<string, number>;
}): SiblingPotPhotosResult {
  const { unit, sameBatchUnits, potNumberMap } = params;
  const sourceOrderItemIds = Array.isArray(unit.sourceOrderItemIds)
    ? unit.sourceOrderItemIds.filter((id): id is string => Boolean(id))
    : [];

  if (sourceOrderItemIds.length === 0) {
    return {
      sharedSiblingPhotos: [],
      sharedPhotoSourcePotNumbers: [],
      photosSatisfiedBySibling: false,
    };
  }

  const targetItemIdSet = new Set(sourceOrderItemIds);
  const photosByOrderItem = new Map<string, Set<string>>();
  for (const itemId of sourceOrderItemIds) {
    photosByOrderItem.set(itemId, new Set<string>());
  }

  const siblingUnits = sameBatchUnits
    .filter(
      (other) =>
        other.id !== unit.id &&
        other.productionBatchId === unit.productionBatchId,
    )
    .sort((a, b) => {
      const potA = potNumberMap?.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const potB = potNumberMap?.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (potA !== potB) return potA - potB;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });

  const sharedSiblingPhotos: string[] = [];
  const seenPhotoUrls = new Set<string>();
  const sourcePotNumberSet = new Set<number>();

  for (const sibling of siblingUnits) {
    const siblingPhotos = Array.isArray(sibling.photosRaw)
      ? sibling.photosRaw.filter((photo): photo is string => Boolean(photo))
      : [];
    if (siblingPhotos.length === 0) {
      continue;
    }

    const siblingItemIds = Array.isArray(sibling.sourceOrderItemIds)
      ? sibling.sourceOrderItemIds
      : [];
    const overlappingItemIds = siblingItemIds.filter((itemId) =>
      targetItemIdSet.has(itemId),
    );
    if (overlappingItemIds.length === 0) {
      continue;
    }

    const potNumber = potNumberMap?.get(sibling.id);
    if (typeof potNumber === 'number' && Number.isFinite(potNumber)) {
      sourcePotNumberSet.add(potNumber);
    }

    for (const photoUrl of siblingPhotos) {
      if (!seenPhotoUrls.has(photoUrl)) {
        seenPhotoUrls.add(photoUrl);
        sharedSiblingPhotos.push(photoUrl);
      }
      for (const itemId of overlappingItemIds) {
        photosByOrderItem.get(itemId)?.add(photoUrl);
      }
    }
  }

  const photosSatisfiedBySibling = sourceOrderItemIds.every(
    (itemId) =>
      (photosByOrderItem.get(itemId)?.size ?? 0) >= MIN_SHARED_SIBLING_PHOTOS,
  );

  return {
    sharedSiblingPhotos,
    sharedPhotoSourcePotNumbers: Array.from(sourcePotNumberSet).sort(
      (a, b) => a - b,
    ),
    photosSatisfiedBySibling,
  };
}
