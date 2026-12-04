import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateWechatRefundDto {
  @ApiProperty({ description: 'Refund amount in CNY', example: 12.5 })
  @IsNumber()
  @Min(0.01)
  amount!: number;

  @ApiProperty({ description: 'Refund reason', example: '售后退款' })
  @IsString()
  reason!: string;

  @ApiProperty({
    description: 'Optional admin note',
    example: '客户申请退款，财务已审核',
    required: false,
  })
  @IsString()
  @IsOptional()
  adminNote?: string;

  /**
   * 全额退款后顺手停单（2026-12-04）。
   *
   * 退款不改订单状态，整单退完单子还会照常采购/生产/发货；
   * 小程序退款弹窗在「退满整单」时默认勾选这个开关。
   */
  @ApiProperty({
    description: 'Stop (cancel) the order when the refund covers the full paid amount',
    example: true,
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  cancelOrder?: boolean;
}
