/**
 * DTOs for production task printing
 */

import {
  IsString,
  IsNumber,
  IsArray,
  IsOptional,
  IsBoolean,
} from 'class-validator';
import type { OrderPackagePlanItemDto } from '../orders/order-response.dto';

export class PrintTaskOrderItemDto {
  @IsNumber()
  packageSpecG!: number;

  @IsNumber()
  packageCount!: number;

  @IsArray()
  @IsOptional()
  packagePlan?: OrderPackagePlanItemDto[];

  /// 订单号：制作单上要跟纸质单对得上号（以前只印「订单 1」）
  @IsString()
  @IsOptional()
  orderNo?: string;

  @IsString()
  @IsOptional()
  dogName!: string;

  @IsString()
  @IsOptional()
  recipientName?: string;

  @IsString()
  @IsOptional()
  recipientCity?: string;

  @IsString()
  @IsOptional()
  adminRemark?: string;

  /// 顾客下单时填的备注（过敏 / 分装要求），必印，不能截断
  @IsString()
  @IsOptional()
  customerNote?: string;

  /// 是否需要低温慢煮工序
  @IsBoolean()
  @IsOptional()
  requiresSousVide?: boolean;
}

export class PrintTaskIngredientDto {
  @IsString()
  name!: string;

  @IsString()
  @IsOptional()
  standardIngredientName?: string;

  @IsString()
  @IsOptional()
  procurementSkuName?: string;

  @IsString()
  @IsOptional()
  procurementSkuBrand?: string;

  @IsString()
  @IsOptional()
  procurementSkuPurchaseChannel?: string;

  @IsString()
  @IsOptional()
  procurementSkuProductModel?: string;

  @IsString()
  amount!: string;

  @IsString()
  unit!: string;

  @IsString()
  typeLabel!: string;

  @IsString()
  typeClass!: string;

  @IsString()
  @IsOptional()
  method?: string;

  @IsString()
  @IsOptional()
  rawPrepHint?: string;

  @IsString()
  @IsOptional()
  cfctClass?: string;

  @IsString()
  @IsOptional()
  physicalForm?: string;

  @IsString()
  @IsOptional()
  sampleState?: string;

  @IsString()
  @IsOptional()
  unitConcentration?: string;

  @IsString()
  @IsOptional()
  autoSwitchedFromName?: string;

  @IsOptional()
  isTotalWeight?: boolean;
}

export class PrintTaskDto {
  @IsString()
  recipeName!: string;

  @IsString()
  recipeVersion!: string;

  @IsNumber()
  currentPotNumber!: number;

  @IsNumber()
  totalPots!: number;

  @IsString()
  status!: string;

  @IsNumber()
  totalProductionG!: number;

  @IsString()
  createdAt!: string;

  @IsString()
  @IsOptional()
  completedAt?: string;

  @IsArray()
  orderItems!: PrintTaskOrderItemDto[];

  @IsArray()
  parsedIngredients!: PrintTaskIngredientDto[];

  @IsString()
  @IsOptional()
  taskId?: string;

  @IsString()
  @IsOptional()
  createdBy?: string;

  /** 试吃装备货生产单标识与分装计划（无订单时用于展示本锅分装规格） */
  @IsBoolean()
  @IsOptional()
  isTastingPackTask?: boolean;

  @IsOptional()
  stockPortionPlan?: {
    packageSpecG: number;
    packageCount: number;
  } | null;
}

export class PrintTaskResponseDto {
  success!: boolean;
  message!: string;
  data?: {
    pdfUrl: string;
    estimatedTime: string;
  };
}
