/**
 * 预分装补剂 v2 DTO 骨架（2026-10-20）
 *
 * 只定义接口形状与校验；业务逻辑在 service。
 * 字段/模块新增必须先登记 docs/_archive/plans/2026-10-19-supplement-field-module-dictionary.md。
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PackSupplementOrderDto } from './supplement-shop.dto';

export class UpdateSupplementAddressDto {
  @ApiProperty({ description: '新的收货地址 ID' })
  @IsUUID()
  addressId!: string;

  @ApiPropertyOptional({ description: '是否同时设为默认地址' })
  @IsOptional()
  @IsBoolean()
  setAsDefault?: boolean;
}

export class AdminUpdateSupplementAddressDto {
  @ApiProperty({ description: '收件人' })
  @IsString()
  @MaxLength(50)
  recipientName!: string;

  @ApiProperty({ description: '手机号' })
  @IsString()
  @MaxLength(30)
  phone!: string;

  @ApiProperty({ description: '省' })
  @IsString()
  @MaxLength(50)
  province!: string;

  @ApiProperty({ description: '市' })
  @IsString()
  @MaxLength(50)
  city!: string;

  @ApiPropertyOptional({ description: '区/县' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  district?: string;

  @ApiProperty({ description: '详细地址' })
  @IsString()
  @MaxLength(200)
  detail!: string;

  @ApiPropertyOptional({ description: '修改原因/操作说明' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ScheduleSupplementOrderDto {
  @ApiProperty({ description: '分装日（YYYY-MM-DD，上海日历日）' })
  @IsISO8601()
  packingDate!: string;

  @ApiPropertyOptional({ description: '改期原因（管理员必填建议）' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: '当天已满时是否允许超排' })
  @IsOptional()
  @IsBoolean()
  allowOverbook?: boolean;
}

export class ForcePackSupplementOrderDto extends PackSupplementOrderDto {
  @ApiProperty({ description: '强制分装原因' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CreateSupplementAftersaleDto {
  @ApiProperty({ enum: ['REFUND', 'RESHIP', 'OTHER'] })
  @IsIn(['REFUND', 'RESHIP', 'OTHER'])
  requestType!: 'REFUND' | 'RESHIP' | 'OTHER';

  @ApiProperty({ description: '售后原因' })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ type: [String], description: '凭证图片（选填）' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];

  @ApiPropertyOptional({ description: '申请退款金额（仅 REFUND；不填=全额）' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;
}

export class ResolveAftersaleDto {
  @ApiProperty({ enum: ['REFUND', 'RESHIP', 'REGISTER_ONLY', 'REJECT'] })
  @IsIn(['REFUND', 'RESHIP', 'REGISTER_ONLY', 'REJECT'])
  resolutionType!: 'REFUND' | 'RESHIP' | 'REGISTER_ONLY' | 'REJECT';

  @ApiPropertyOptional({ description: '退款金额（REFUND 时）' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  refundAmount?: number;

  @ApiPropertyOptional({ description: '处理说明' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({ description: '驳回原因（REJECT 时）' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectReason?: string;
}

export class OrderCenterQueryDto {
  @ApiPropertyOptional({ enum: ['FOOD', 'CUSTOM_RECIPE', 'SUPPLEMENT'] })
  @IsOptional()
  @IsIn(['FOOD', 'CUSTOM_RECIPE', 'SUPPLEMENT'])
  type?: 'FOOD' | 'CUSTOM_RECIPE' | 'SUPPLEMENT';

  @ApiPropertyOptional({
    enum: ['ALL', 'REGULAR', 'TASTING_PACK'],
    description: '鲜食订单子类型筛选：全部 / 常规鲜食 / 试吃装',
  })
  @IsOptional()
  @IsIn(['ALL', 'REGULAR', 'TASTING_PACK'])
  foodSubtype?: 'ALL' | 'REGULAR' | 'TASTING_PACK';

  @ApiPropertyOptional({
    enum: [
      'PENDING',
      'PENDING_PAYMENT',
      'PAID',
      'PURCHASING',
      'IN_PRODUCTION',
      'PACKING',
      'MAKING',
      'DELIVERED',
      'IN_PROGRESS',
      'TO_SHIP',
      'SHIPPED',
      'COMPLETED',
      'CANCELLED',
    ],
    description:
      '按真实阶段筛选（PAID/PURCHASING/IN_PRODUCTION/PACKING/MAKING/DELIVERED）；统一状态组继续兼容旧客户端；售后用 aftersale 单独筛选',
  })
  @IsOptional()
  @IsIn([
    'PENDING',
    'PENDING_PAYMENT',
    'PAID',
    'PURCHASING',
    'IN_PRODUCTION',
    'PACKING',
    'MAKING',
    'DELIVERED',
    'IN_PROGRESS',
    'TO_SHIP',
    'SHIPPED',
    'COMPLETED',
    'CANCELLED',
  ])
  status?:
    | 'PENDING'
    | 'PENDING_PAYMENT'
    | 'PAID'
    | 'PURCHASING'
    | 'IN_PRODUCTION'
    | 'PACKING'
    | 'MAKING'
    | 'DELIVERED'
    | 'IN_PROGRESS'
    | 'TO_SHIP'
    | 'SHIPPED'
    | 'COMPLETED'
    | 'CANCELLED';

  @ApiPropertyOptional({ description: '日期范围开始（YYYY-MM-DD）' })
  @IsOptional()
  @IsISO8601()
  dateFrom?: string;

  @ApiPropertyOptional({ description: '日期范围结束（YYYY-MM-DD）' })
  @IsOptional()
  @IsISO8601()
  dateTo?: string;

  @ApiPropertyOptional({ enum: ['created', 'packing'], default: 'created' })
  @IsOptional()
  @IsIn(['created', 'packing'])
  dateField?: 'created' | 'packing';

  @ApiPropertyOptional({ description: '订单号 / 顾客姓名 / 手机号' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ description: '只看有未完结售后' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  aftersale?: boolean;

  @ApiPropertyOptional({
    description: '只看赠送单（2026-10-30）；只在食谱定制里生效',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  gift?: boolean;

  @ApiPropertyOptional({
    description: '隐藏内部测试单（排除非 CUSTOMER 账号，豁免真实自用单）',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  hideInternal?: boolean;

  @ApiPropertyOptional({
    description: '只看今日可发（含逾期未发；不含自用单/无需发货/退款中/已全额退款/售后中）',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  readyToShipToday?: boolean;

  @ApiPropertyOptional({
    enum: ['ALL', 'PAID_ONLY', 'SELF_USE_ONLY'],
    default: 'ALL',
    description: '自用单范围筛选：全部 / 仅付费单 / 仅自用单',
  })
  @IsOptional()
  @IsIn(['ALL', 'PAID_ONLY', 'SELF_USE_ONLY'])
  selfUseScope?: 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY';

  @ApiPropertyOptional({
    enum: ['created_desc', 'schedule_asc'],
    default: 'created_desc',
    description: '排序方式：下单时间倒序 / 排期交付日紧急优先',
  })
  @IsOptional()
  @IsIn(['created_desc', 'schedule_asc'])
  sortBy?: 'created_desc' | 'schedule_asc';

  @ApiPropertyOptional({
    enum: [
      'ALL_TODO',
      'ALL_URGENT',
      'ALL_TO_SHIP',
      'ALL_AFTERSALE',
      'FOOD_PAID',
      'FOOD_PRODUCING',
      'FOOD_TO_SHIP',
      'FOOD_AFTERSALE',
      'CUSTOM_PAID',
      'CUSTOM_MAKING',
      'CUSTOM_URGENT',
      'CUSTOM_AFTERSALE',
      'SUPPLEMENT_TO_SHIP',
      'SUPPLEMENT_UNPAID',
      'SUPPLEMENT_SHIPPED',
      'SUPPLEMENT_AFTERSALE',
    ],
    description: '顶部待办卡片快筛键（按分类专属待办筛选）',
  })
  @IsOptional()
  @IsIn([
    'ALL_TODO',
    'ALL_URGENT',
    'ALL_TO_SHIP',
    'ALL_AFTERSALE',
    'FOOD_PAID',
    'FOOD_PRODUCING',
    'FOOD_TO_SHIP',
    'FOOD_AFTERSALE',
    'CUSTOM_PAID',
    'CUSTOM_MAKING',
    'CUSTOM_URGENT',
    'CUSTOM_AFTERSALE',
    'SUPPLEMENT_TO_SHIP',
    'SUPPLEMENT_UNPAID',
    'SUPPLEMENT_SHIPPED',
    'SUPPLEMENT_AFTERSALE',
  ])
  todoFilter?:
    | 'ALL_TODO'
    | 'ALL_URGENT'
    | 'ALL_TO_SHIP'
    | 'ALL_AFTERSALE'
    | 'FOOD_PAID'
    | 'FOOD_PRODUCING'
    | 'FOOD_TO_SHIP'
    | 'FOOD_AFTERSALE'
    | 'CUSTOM_PAID'
    | 'CUSTOM_MAKING'
    | 'CUSTOM_URGENT'
    | 'CUSTOM_AFTERSALE'
    | 'SUPPLEMENT_TO_SHIP'
    | 'SUPPLEMENT_UNPAID'
    | 'SUPPLEMENT_SHIPPED'
    | 'SUPPLEMENT_AFTERSALE';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ListSupplementAftersalesQueryDto {
  @ApiPropertyOptional({
    enum: ['PENDING', 'PROCESSING', 'RESOLVED', 'REJECTED', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['PENDING', 'PROCESSING', 'RESOLVED', 'REJECTED', 'CANCELLED'])
  status?: string;

  @ApiPropertyOptional({ description: '售后单号 / 订单号' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class SupplementRefundListQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'ABNORMAL', 'CLOSED'] })
  @IsOptional()
  @IsIn(['PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'ABNORMAL', 'CLOSED'])
  status?: string;

  @ApiPropertyOptional({ description: '订单号 / 顾客' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keyword?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class SupplementDashboardQueryDto {
  @ApiPropertyOptional({ description: '看板日期（YYYY-MM-DD，默认今天）' })
  @IsOptional()
  @IsISO8601()
  date?: string;
}
