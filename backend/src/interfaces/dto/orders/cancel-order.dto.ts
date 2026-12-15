/**
 * Cancel Order DTO
 * Phase 8.16: Order Cancellation Workflow
 * Updated 2026-12-15: Unified Admin Order Cancellation with Offline Refund Linkage
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CancelOrderDto {
  @ApiProperty({
    description: 'Cancellation reason',
    example: 'Customer requested cancellation',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;
}

export class AdminCancelOrderDto extends CancelOrderDto {
  @ApiPropertyOptional({
    description: '线下收款订单取消时的退款方式',
    enum: ['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'],
  })
  @IsOptional()
  @IsIn(['WECHAT', 'ALIPAY', 'BANK', 'CASH', 'OTHER'])
  offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER';

  @ApiPropertyOptional({
    description: '线下收款订单取消时的退款出账账户',
    example: 'PERSONAL_WECHAT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  offlineRefundPayerAccount?: string;
}
