/**
 * Kitchen/Production DTOs
 * DTOs for staff production management operations
 */

import {
  IsString,
  IsOptional,
  IsEnum,
  IsArray,
  IsNumber,
  IsBoolean,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PackagingUnitStatus } from '../../../domain/production/enums';
import type { OrderPackagePlanItemDto } from '../orders/order-response.dto';

/**
 * Auto Schedule Request DTO
 */
export class AutoScheduleDto {
  @IsString()
  startDate!: string; // YYYY-MM-DD format
}

/**
 * Order Packaging Info DTO
 * Per-order packaging information
 */
export class OrderPackagingInfoDto {
  orderId!: string;
  orderItemId!: string;
  orderNo?: string;

  dogName!: string;

  @IsNumber()
  packageSpecG!: number; // 单包规格（g）

  @IsNumber()
  packageCount!: number; // 总袋数

  @IsOptional()
  packagePlan?: OrderPackagePlanItemDto[] | null;

  @IsOptional()

  recipientName?: string;
  recipientCity?: string;
  adminRemark?: string;

  /**
   * 顾客在确认订单页填的备注（只读）。
   * 车间与打印版要能看到，过敏提醒、分装标签都写在这里。
   */
  @IsOptional()
  customerNote?: string | null;

  @IsOptional()
  completedAt?: string; // 本地时间格式

  /** 是否为内部自用单 */
  @IsOptional()
  @IsBoolean()
  isSelfUse?: boolean;

  /** 是否需要低温慢煮工序 */
  @IsOptional()
  @IsBoolean()
  requiresSousVide?: boolean;

  /** P1-5：狗狗档案中的有效过敏原列表（已过滤 RULED_OUT 与占位词），用于厨房看板亮红标 */
  @IsOptional()
  dogAllergens?: string[];
}

/**
 * Packaging Unit Detail DTO
 */
export class PackagingUnitDetailDto {
  id!: string;

  @IsOptional()
  productionBatchId?: string; // 生产批次ID，用于删除操作

  recipeName!: string;
  recipeVersion!: number;

  @IsNumber()
  totalProductionG!: number;

  @IsEnum(PackagingUnitStatus)
  status!: PackagingUnitStatus;

  @IsArray()
  orderItems!: OrderPackagingInfoDto[];

  @IsOptional()

  @IsOptional()

  // 锅号信息
  @IsNumber()
  currentPotNumber!: number; // 当前是第几锅

  @IsNumber()
  totalPots!: number; // 总共几锅

  // 时间字段（已转换为本地时间）
  productionDate!: string; // YYYY-MM-DD
  createdAt!: string; // 本地时间格式
  completedAt?: string; // 本地时间格式

  @IsOptional()
  resultStatus?: 'NORMAL' | 'SURPLUS' | 'SHORTAGE';

  @IsOptional()
  @IsNumber()
  actualOutputG?: number;

  @IsOptional()
  @IsNumber()
  surplusG?: number;

  @IsOptional()
  @IsNumber()
  shortageG?: number;

  /** P1-5：排产阶段触发的补剂自动换款摘要（如鸡蛋壳粉→碳酸钙粉） */
  @IsOptional()
  supplementSwitches?: Array<{
    fromName: string;
    toName: string;
    reason?: string;
  }>;

  @IsOptional()
  resultPhotoUrls?: string[];

  @IsOptional()
  photosRaw?: string[]; // 备料照片URL列表

  @IsOptional()
  sharedSiblingPhotos?: string[]; // 同批次同订单明细的其它锅次已上传的备料照片

  @IsOptional()
  sharedPhotoSourcePotNumbers?: number[]; // 共用备料照片来自第几锅

  @IsOptional()
  photosSatisfiedBySibling?: boolean; // 本锅所有订单明细是否已在同批次其它锅次传满备料照片

  /** 批次来源：ORDER=常规鲜食订单锅 / STOCK=试吃装制作单 */
  @IsOptional()
  batchSource?: 'ORDER' | 'STOCK';

  /** 是否为试吃装制作单（100g × 40袋） */
  @IsOptional()
  isTastingPackTask?: boolean;

  /** 是否全部为内部自用单（免备料拍照） */
  @IsOptional()
  @IsBoolean()
  isSelfUseOnlyTask?: boolean;

  /** 试吃装分装指令（仅 STOCK 批次有值） */
  @IsOptional()
  stockPortionPlan?: { packageSpecG: number; packageCount: number } | null;

  /** 是否要求上传备料照片（STOCK 试吃装制作单为 false） */
  @IsOptional()
  requiresPrepPhotos?: boolean;

  /** 试吃装成品保质期（月，仅 STOCK 试吃装制作单透出） */
  @IsOptional()
  @IsNumber()
  tastingShelfLifeMonths?: number;

  @IsOptional()
  ingredientsUsageSnapshot?: any; // 原料用量快照

  /**
   * 后端算好的「这一锅用多少原料」。
   * 小程序优先渲染这份，不再自己按百分比乘；老版本小程序没有该字段时
   * 仍走本地计算，保证灰度期可用。
   */
  @IsOptional()
  plannedIngredientsUsage?: Array<{
    ingredientId: string;
    name: string;
    type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
    requiredAmount: number;
    unit: string;
    calculation: string;
    consumptionFactor?: number;
    rawPrepAmount?: number;
    rawPrepUnit?: string;
    rawPrepHint?: string;
  }>;

  @IsOptional()
  @IsNumber()
  plannedFoodInputWeightG?: number;

  @IsOptional()
  recipeSnapshot?: any; // 食谱快照（包含原料列表）
}

/**
 * Get Packaging Units Query DTO
 */
export class GetPackagingUnitsDto {
  @IsOptional()
  @IsEnum(PackagingUnitStatus)
  status?: PackagingUnitStatus;

  @IsOptional()
  @Type(() => Number) // 🔧 自动将查询字符串转换为数字类型
  @IsNumber()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number) // 🔧 自动将查询字符串转换为数字类型
  @IsNumber()
  @Min(1)
  pageSize?: number = 20;

  @IsOptional()
  @IsString()
  targetDate?: string; // YYYY-MM-DD format

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeUnfinishedCarryover?: boolean = false;
}

/**
 * Start Production Task DTO
 */
export class StartProductionDto {
  // 预留扩展字段
}

/**
 * Upload Photos Response DTO
 */
export class UploadPhotosResponseDto {
  photosRaw!: string[];
}

/**
 * Complete Production Task DTO
 */
export class CompleteProductionDto {
  @IsOptional()
  @IsString()
  resultStatus?: 'NORMAL' | 'SURPLUS' | 'SHORTAGE';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  surplusG?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  shortageG?: number;

  @IsOptional()
  @IsArray()
  resultPhotoUrls?: string[];

  /** 试吃装制作单实际产出袋数（100g/袋，默认 40 袋） */
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  actualBags?: number;
}

/**
 * Today's Statistics DTO
 */
export class TodayStatisticsDto {
  @IsNumber()
  todayOrders!: number; // 今日订单数

  @IsNumber()
  pendingScheduleOrders!: number; // 今日待排单订单数

  @IsNumber()
  inProgress!: number; // 制作中数量

  @IsNumber()
  completed!: number; // 已完成数量
}
