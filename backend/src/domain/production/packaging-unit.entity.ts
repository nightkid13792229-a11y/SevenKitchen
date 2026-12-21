/**
 * PackagingUnit Entity
 * Represents what is actually produced in a production batch
 * Phase 8.10: Production & Packaging MVP
 * Phase 8.12: Extended as kitchen task carrier
 */

import { ValidationError, InvalidStateTransitionError } from '../common/errors';
import type { RecipeSnapshot } from '../recipe/types';
import { PackagingUnitStatus } from './enums';

export interface IngredientsUsageSnapshot {
  // Key: ingredientId, Value: { required_g: 配方标准量, actual_g: 按实耗系数扣减量 }
  [ingredientId: string]: {
    required_g: number;
    actual_g: number;
    consumption_factor?: number;
  };
}

export type ProductionResultStatus = 'NORMAL' | 'SURPLUS' | 'SHORTAGE';

/**
 * 备料照片上限。
 *
 * 员工端界面从「2-3 张」放开到「2-5 张」后，这里一直还卡在 3 张，
 * 导致第 4 张上传必然失败（并且被包成 500）。上限只在这里定义一份，
 * 服务层和控制器都引用它，避免三处各写一个数字再次跑偏。
 */
export const MAX_RAW_PHOTOS = 5;

export interface ProductionResultInput {
  resultStatus?: ProductionResultStatus;
  surplusG?: number;
  shortageG?: number;
  resultPhotoUrls?: string[];
  completedAt?: Date;
}

export class PackagingUnit {
  /**
   * 订单锅的配方来源：指向提供配方的 order_item。
   *
   * 有值时不再复制整份 `recipeSnapshot` —— 配方永远从这张订单明细读，
   * 上游修正订单快照后，锅跟着变，不需要删批次重排。
   * 备货锅（试吃装）没有订单，仍然把快照存在自己身上。
   */
  public recipeSnapshotRefOrderItemId: string | null = null;

  constructor(
    public readonly id: string,
    public readonly productionBatchId: string,
    public readonly recipeSnapshot: RecipeSnapshot, // Immutable reference
    public readonly totalProductionG: number, // Aggregated grams from all contributing OrderItems
    public readonly sourceOrderItemIds: string[], // Traceability: which OrderItems contributed
    public readonly createdAt: Date,
    // Phase 8.12: Kitchen task fields
    public status: PackagingUnitStatus = PackagingUnitStatus.PENDING,
    public ingredientsUsageSnapshot: IngredientsUsageSnapshot | null = null,
    public photosRaw: string[] = [],
    public photosCooked: string[] = [],
    public photosPortioned: string[] = [],
    public updatedAt: Date = new Date(),
    public resultStatus: ProductionResultStatus | null = null,
    public actualOutputG: number | null = null,
    public surplusG: number = 0,
    public shortageG: number = 0,
    public resultPhotoUrls: string[] = [],
    public completedAt: Date | null = null,
    /**
     * 备货批次的分装计划（这口锅分多少袋、每袋多少克）。
     *
     * 订单批次的分装要求写在订单明细里；备货批次没有订单，
     * 分装要求就落在这里，同时也是这口锅"为谁做"的凭据。
     */
    public stockPortionPlan: {
      packageSpecG: number;
      packageCount: number;
    } | null = null,
    /** 完工操作人（团队两人、一人一号） */
    public completedBy: string | null = null,
    /** 完工后是否已成功扣料（null = 没扣过 / 失败） */
    public inventoryDeductedAt: Date | null = null,
    /** 扣料失败原因（成功时清空） */
    public inventoryDeductionError: string | null = null,
  ) {
    this.validateInvariants();
  }

  /**
   * Validate domain invariants
   */
  private validateInvariants(): void {
    if (this.totalProductionG <= 0) {
      throw new ValidationError(
        `Total production grams must be positive, got: ${this.totalProductionG}`,
      );
    }

    // 每口锅都要说得清"为谁做的"：
    //   订单锅 → 有来源订单明细
    //   备货锅 → 没有订单（试吃装是提前做好的存货），但有分装计划
    // 两者都没有说明数据不完整，直接拦住。
    if (this.sourceOrderItemIds.length === 0 && !this.stockPortionPlan) {
      throw new ValidationError(
        'PackagingUnit must have either source OrderItems or a stock portion plan',
      );
    }

    // Phase 8.12: Validate ingredients usage snapshot
    if (this.ingredientsUsageSnapshot) {
      for (const [ingredientId, usage] of Object.entries(
        this.ingredientsUsageSnapshot,
      )) {
        if (usage.actual_g < 0) {
          throw new ValidationError(
            `Actual weight must be >= 0 for ingredient ${ingredientId}, got: ${usage.actual_g}`,
          );
        }
        if (usage.required_g <= 0) {
          throw new ValidationError(
            `Required weight must be positive for ingredient ${ingredientId}, got: ${usage.required_g}`,
          );
        }
      }
    }

    // RecipeSnapshot must be immutable (read-only after creation)
    // This is enforced by using readonly property and not providing update methods
  }

  recordProductionResult(input: ProductionResultInput = {}): void {
    const resultStatus = input.resultStatus ?? 'NORMAL';
    const surplusG = Number(input.surplusG ?? 0);
    const shortageG = Number(input.shortageG ?? 0);

    if (!['NORMAL', 'SURPLUS', 'SHORTAGE'].includes(resultStatus)) {
      throw new ValidationError(`Invalid production result: ${resultStatus}`);
    }

    if (!Number.isFinite(surplusG) || surplusG < 0) {
      throw new ValidationError('surplusG must be a non-negative number');
    }

    if (!Number.isFinite(shortageG) || shortageG < 0) {
      throw new ValidationError('shortageG must be a non-negative number');
    }

    if (resultStatus === 'NORMAL' && (surplusG > 0 || shortageG > 0)) {
      throw new ValidationError('NORMAL result cannot include surplus or shortage');
    }

    if (resultStatus === 'SURPLUS' && (surplusG <= 0 || shortageG > 0)) {
      throw new ValidationError('SURPLUS result requires positive surplusG only');
    }

    if (resultStatus === 'SHORTAGE' && (shortageG <= 0 || surplusG > 0)) {
      throw new ValidationError('SHORTAGE result requires positive shortageG only');
    }

    this.resultStatus = resultStatus;
    this.surplusG = resultStatus === 'SURPLUS' ? surplusG : 0;
    this.shortageG = resultStatus === 'SHORTAGE' ? shortageG : 0;
    this.actualOutputG = Math.max(
      this.totalProductionG + this.surplusG - this.shortageG,
      0,
    );
    this.resultPhotoUrls = Array.isArray(input.resultPhotoUrls)
      ? input.resultPhotoUrls
      : [];
    this.completedAt = input.completedAt || new Date();
    this.updatedAt = new Date();
  }

  /**
   * Transition status (Phase 8.12)
   */
  transitionTo(newStatus: PackagingUnitStatus): void {
    if (!this.canTransitionTo(newStatus)) {
      throw new InvalidStateTransitionError(
        `Cannot transition from ${this.status} to ${newStatus}`,
      );
    }

    this.status = newStatus;
    this.updatedAt = new Date();
  }

  /**
   * Check if transition is allowed
   */
  private canTransitionTo(newStatus: PackagingUnitStatus): boolean {
    const validTransitions: Record<PackagingUnitStatus, PackagingUnitStatus[]> =
      {
        [PackagingUnitStatus.PENDING]: [PackagingUnitStatus.IN_PROGRESS],
        [PackagingUnitStatus.IN_PROGRESS]: [
          PackagingUnitStatus.COMPLETED,
          PackagingUnitStatus.PENDING, // Allow going back if needed
        ],
        [PackagingUnitStatus.COMPLETED]: [], // Terminal state
      };

    const allowedNextStates = validTransitions[this.status] || [];
    return allowedNextStates.includes(newStatus);
  }

  /**
   * Update task data (Phase 8.12)
   * Updates ingredients usage snapshot and photos
   */
  updateTaskData(
    ingredientsUsageSnapshot: IngredientsUsageSnapshot | null,
    photosRaw: string[],
    photosCooked: string[],
    photosPortioned: string[],
  ): void {
    // Validate photos arrays
    if (
      !Array.isArray(photosRaw) ||
      !Array.isArray(photosCooked) ||
      !Array.isArray(photosPortioned)
    ) {
      throw new ValidationError('Photos must be arrays');
    }

    // Update fields
    this.ingredientsUsageSnapshot = ingredientsUsageSnapshot;
    this.photosRaw = photosRaw;
    this.photosCooked = photosCooked;
    this.photosPortioned = photosPortioned;
    this.updatedAt = new Date();
  }

  /**
   * Upload raw material photos (原料照片上传)
   * 支持累加模式：每次调用追加新照片到现有列表
   * 员工端允许每口锅累计 2-5 张备料照片
   * @param photoUrls Array of photo URLs (1-5 photos per upload)
   * @returns boolean indicating if order should transition to FREEZING
   */
  uploadPhotos(photoUrls: string[]): boolean {
    // Validate input
    if (!Array.isArray(photoUrls) || photoUrls.length === 0) {
      throw new ValidationError('Photo URLs cannot be empty');
    }

    // Append new photos to existing list (累加模式)
    const existingPhotos = this.photosRaw || [];
    const updatedPhotos = [...existingPhotos, ...photoUrls];

    // Validate total count
    if (updatedPhotos.length > MAX_RAW_PHOTOS) {
      throw new ValidationError(
        `Total photos cannot exceed ${MAX_RAW_PHOTOS}. Currently have ${existingPhotos.length}, trying to add ${photoUrls.length}`,
      );
    }

    // Save updated photos array
    this.photosRaw = updatedPhotos;

    // Transition to COMPLETED when reaching 2+ photos (PENDING -> COMPLETED)
    const shouldTriggerOrderFreezing =
      this.status === PackagingUnitStatus.PENDING && updatedPhotos.length >= 2;
    if (shouldTriggerOrderFreezing) {
      this.status = PackagingUnitStatus.COMPLETED;
    }

    this.updatedAt = new Date();

    return shouldTriggerOrderFreezing;
  }

  /**
   * Replace raw material photos (原料照片替换)
   * Used in FREEZING state to update photos without triggering order status change
   * @param photoUrls Array of photo URLs (2-5 photos required)
   */
  replacePhotos(photoUrls: string[]): void {
    if (
      !Array.isArray(photoUrls) ||
      photoUrls.length < 2 ||
      photoUrls.length > MAX_RAW_PHOTOS
    ) {
      throw new ValidationError(`Must upload 2-${MAX_RAW_PHOTOS} photos`);
    }

    this.photosRaw = photoUrls;
    this.updatedAt = new Date();
  }

  /**
   * Remove a single raw material photo (删除单张原料照片)
   * Used to delete a specific photo from the array
   * @param photoUrl The photo URL to remove
   */
  removePhoto(photoUrl: string): void {
    if (!this.photosRaw || this.photosRaw.length === 0) {
      throw new ValidationError('No photos to remove');
    }

    const photoIndex = this.photosRaw.indexOf(photoUrl);
    if (photoIndex === -1) {
      throw new ValidationError('Photo not found in array');
    }

    // Remove the photo from the array
    this.photosRaw.splice(photoIndex, 1);
    this.updatedAt = new Date();
  }
}
