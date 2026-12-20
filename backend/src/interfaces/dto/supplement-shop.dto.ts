/**
 * 补剂商城 DTO
 * DIY 制作单 → 一键购买补剂 → 后台分装 → 独立发货
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsISO8601,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** 报价/下单时的补剂行：客户端只提供 id 与用量，价格由服务端现算 */
export class SupplementQuoteLineDto {
  @ApiProperty({ description: '补剂原料 ID' })
  @IsUUID()
  ingredientId!: string;

  @ApiPropertyOptional({
    description:
      '旧协议：制作单上的用量（按补剂展示单位）。新协议带 recipeItemId 时可不传，服务端重算',
    example: 22.7,
  })
  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  amount?: number;

  @ApiPropertyOptional({
    description:
      '新协议：对应的食谱行 ID。带它就由服务端按配方/批次总重/被选原料浓度算用量',
  })
  @IsOptional()
  @IsUUID()
  recipeItemId?: string;
}

export class SupplementQuoteRequestDto {
  @ApiProperty({ type: [SupplementQuoteLineDto], description: '补剂清单' })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => SupplementQuoteLineDto)
  lines!: SupplementQuoteLineDto[];

  /**
   * ⚠️ 下面两个字段必须声明在 DTO 上。
   * 控制器用了 `whitelist: true`，未声明的属性会被**静默丢掉** ——
   * 那样加量看起来"生效了"，实际份数永远是 1，而且没有任何报错，极难排查。
   */

  @ApiPropertyOptional({
    description:
      '加量份数（1 = 不加量）。每份 = 每个补剂多做一袋同样规格的小袋',
    default: 1,
    minimum: 1,
    maximum: 99,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  // 2026-11-01 起不再有产品上限（1~99 都能买），
  // 99 只是防误输入的技术兜底，必须与服务端的 MAX_PURCHASABLE_PORTIONS 一致
  @Max(99)
  portionMultiplier?: number;

  @ApiPropertyOptional({
    description: '制作单覆盖的天数。加量要靠它算总天数与每天成本',
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  cycleDays?: number;

  @ApiPropertyOptional({
    description: '来源 DIY 制作单 ID（新协议算量、版本锚定、冻结快照都靠它）',
  })
  @IsOptional()
  @IsUUID()
  diySheetId?: string;
}

export class CreateSupplementOrderDto extends SupplementQuoteRequestDto {
  @ApiProperty({ description: '收货地址 ID' })
  @IsUUID()
  addressId!: string;

  /**
   * ⚠️ 这两个字段**必须声明在 DTO 上**：控制器开了 `whitelist: true`，
   * 没声明就会被静默丢掉 —— 那样"金额一致性校验"和"防重复下单"
   * 会完全失效，而且不报错。
   */

  @ApiPropertyOptional({
    description: '顾客在确认弹层看到的合计（整数分）。与服务端重算不一致时拒绝建单',
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedTotal?: number;

  @ApiPropertyOptional({
    description: '一次提交流程的幂等键，重试复用同一个值',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  clientRequestId?: string;

  @ApiPropertyOptional({ description: '来源食谱 ID' })
  @IsOptional()
  @IsUUID()
  recipeId?: string;

  @ApiPropertyOptional({ description: '来源食谱名称' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  recipeName?: string;

  @ApiPropertyOptional({ description: '狗狗 ID' })
  @IsOptional()
  @IsUUID()
  dogId?: string;

  @ApiPropertyOptional({ description: '狗狗名称' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  dogName?: string;

  // cycleDays 已上移到 SupplementQuoteRequestDto（报价阶段就需要它算总天数）

  @ApiPropertyOptional({ description: '再次购买的来源订单号' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  reorderFromOrderNo?: string;

  @ApiPropertyOptional({ description: '备注' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remark?: string;
}

export class ListSupplementOrdersQueryDto {
  @ApiPropertyOptional({ description: '订单状态筛选' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: '关键词：订单号 / 收件人 / 手机号（仅后台）' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @ApiPropertyOptional({ description: '页码，从 1 开始', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: '每页条数', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

// ---------------- 后台：分装 / 发货 / 收款 / 售后 ----------------

/** 单个袋子的分装结果 */
export class SupplementPackItemDto {
  @ApiProperty({ description: '订单行 ID' })
  @IsUUID()
  itemId!: string;

  @ApiPropertyOptional({ description: '批号（可选，便于追溯）' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  batchNo?: string;

  @ApiProperty({
    description: '原瓶到期日（ISO 日期）。标签效期 = min(原瓶到期日, 分装日 + 效期系数)',
    example: '2027-06-30',
  })
  @IsISO8601()
  sourceExpiryDate!: string;
}

export class PackSupplementOrderDto {
  @ApiProperty({
    type: [SupplementPackItemDto],
    description: '必须覆盖订单里全部袋子',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => SupplementPackItemDto)
  items!: SupplementPackItemDto[];

  @ApiPropertyOptional({
    description: '管理员强制分装（缺料时）；必须同时填 forceReason',
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @ApiPropertyOptional({ description: '强制分装原因（缺料/差异）' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  forceReason?: string;
}

export class ShipSupplementOrderDto {
  /**
   * 发货类型（2026-10-31，与鲜食单统一）：
   *   NORMAL        —— 正常寄快递（默认）
   *   NOT_REQUIRED  —— 无需发货（自用单），直接结案
   */
  @ApiPropertyOptional({ enum: ['NORMAL', 'NOT_REQUIRED'], default: 'NORMAL' })
  @IsOptional()
  @IsIn(['NORMAL', 'NOT_REQUIRED'])
  shippingType?: 'NORMAL' | 'NOT_REQUIRED';

  /**
   * 硬锁（2026-11-10；2026-11-11 复审后**改成默认强制**）。
   *
   * 默认一定校验；只有管理员在后台网页显式传 `skipWaybillCheck: true` 才放行。
   * 反过来（客户端声明才校验）会给「旧版小程序」和「换个接口直接调」留下口子。
   */
  @ApiPropertyOptional({ description: '管理员显式跳过存根校验（后台网页用）' })
  @IsOptional()
  @IsBoolean()
  skipWaybillCheck?: boolean;

  @ApiPropertyOptional({ description: '快递单号（正常发货必填）' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  trackingNumber?: string;

  @ApiPropertyOptional({ description: '快递公司编码，如 SF / YTO / ZTO' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  carrierCode?: string;

  @ApiPropertyOptional({
    description: '实际运费（元，两位小数，正常发货必填）',
    example: 12.5,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  actualShippingFee?: number;

  @ApiPropertyOptional({
    description: '补剂外箱个数（默认 1；合寄可传 0，大单可传 2；无需发货忽略）',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingBoxCount?: number;
}

export class ConfirmSupplementPaymentDto {
  @ApiPropertyOptional({ description: '外部交易号（线下转账可填写流水号，可留空）' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  transactionId?: string;

  @ApiPropertyOptional({
    description: '线下收款渠道（4A 新口径，不再写入 MANUAL）',
    enum: ['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER'],
  })
  @IsOptional()
  @IsIn(['OFFLINE_WECHAT', 'OFFLINE_ALIPAY', 'OTHER'])
  paymentMethod?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER';

  @ApiPropertyOptional({
    description: '线下收款账户（财务账户字典 code）',
    example: 'PERSONAL_WECHAT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  payerAccount?: string;
}

export class CancelSupplementOrderDto {
  @ApiPropertyOptional({ description: '取消原因' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @ApiPropertyOptional({
    description: '线下收款补剂单取消时的退款方式',
    enum: ['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'],
  })
  @IsOptional()
  @IsIn(['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'])
  offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';

  @ApiPropertyOptional({
    description: '线下收款补剂单取消时的退款出账账户',
    example: 'PERSONAL_WECHAT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  offlineRefundPayerAccount?: string;
}

export class RefundSupplementOrderDto {
  @ApiPropertyOptional({
    description: '退款金额（元）。不填则全额退款',
    example: 31.6,
  })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ApiProperty({ description: '退款原因', example: '破损' })
  @IsString()
  @MaxLength(200)
  reason!: string;
}

export class ReshipSupplementOrderDto {
  @ApiProperty({ description: '补发原因', example: '发错货' })
  @IsString()
  @MaxLength(200)
  reason!: string;
}

export class SupplementAftersaleDto {
  @ApiProperty({ description: '售后类型', enum: ['REFUND', 'RESHIP', 'OTHER'] })
  @IsIn(['REFUND', 'RESHIP', 'OTHER'])
  type!: 'REFUND' | 'RESHIP' | 'OTHER';

  @ApiProperty({ description: '售后原因（缺货 / 发错 / 破损 / 量不对 / 用户取消…）' })
  @IsString()
  @MaxLength(200)
  reason!: string;
}
