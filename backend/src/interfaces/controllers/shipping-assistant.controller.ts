import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ShippingAssistantService } from '../../application/shipping/shipping-assistant.service';
import { WaybillReceiptService } from '../../application/shipping/waybill-receipt.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth';
import { AdminGuard } from '../guards/role.guard';

@ApiTags('Shipping Assistant WeCom Callback')
@Controller('api/v1/shipping-assistant/wecom')
export class ShippingAssistantWecomController {
  constructor(private readonly service: ShippingAssistantService) {}

  @Get('callback')
  @ApiOperation({ summary: '企业微信「Setar赛文的食堂发货助手」接收消息 URL 校验' })
  verify(
    @Query()
    query: {
      msg_signature?: string;
      timestamp?: string;
      nonce?: string;
      echostr?: string;
    },
    @Res() response: Response,
  ) {
    const result = this.service.verifyWecomCallback(query);
    if (!result.ok) {
      return response.status(403).send('forbidden');
    }
    return response.status(200).send(result.echo);
  }

  @Post('callback')
  @HttpCode(200)
  @ApiOperation({
    summary: '企业微信「Setar赛文的食堂发货助手」消息接收（5 秒内幂等落库）',
  })
  async receive(
    @Query()
    query: {
      msg_signature?: string;
      timestamp?: string;
      nonce?: string;
    },
    @Body() body: string | Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const result = await this.service.handleWecomCallback(
      query,
      body ?? (request as any).body,
    );
    if (!result.ok) {
      return response.status(403).send('forbidden');
    }
    return response.status(200).send('success');
  }
}

@ApiTags('Admin Shipping Assistant')
@Controller('api/v1/admin/shipping-assistant')
@UseGuards(AuthGuard, AdminGuard)
export class AdminShippingAssistantController {
  constructor(
    private readonly service: ShippingAssistantService,
    private readonly waybillReceiptService: WaybillReceiptService,
  ) {}

  @Get('today-plan')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({
    summary: '今日待发清单（统一口径：今日可发 / 需拦截 / 后续待发 / 建议合单）',
  })
  async getTodayPlan() {
    return ApiResponseDto.success(await this.service.getTodayPlan());
  }

  @Post('batches')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '创建今日待批复发货批次快照（自动作废旧待确认批次）' })
  async createBatch(
    @Body()
    body: {
      planSnapshot: Record<string, unknown>;
      ttlMinutes?: number;
      note?: string;
      dateKey?: string;
    },
  ) {
    return ApiResponseDto.success(await this.service.createBatch(body));
  }

  @Get('batches/current')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '查询当前有效待批复/最新批次' })
  async getCurrentBatch(@Query('dateKey') dateKey?: string) {
    return ApiResponseDto.success(await this.service.getCurrentBatch(dateKey));
  }

  @Patch('batches/:id')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '更新批复批次状态或排除订单列表' })
  async updateBatch(
    @Param('id') id: string,
    @Body()
    body: {
      status?: string;
      excludedOrderIds?: string[];
      approvedBy?: string;
      inboxMessageId?: string;
      note?: string;
    },
  ) {
    return ApiResponseDto.success(await this.service.updateBatch(id, body));
  }

  @Post('worker/poll')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({
    summary: '本机发货助手心跳上报 + 过期消息清理 + 互斥锁拉取下一条待处理消息',
  })
  async workerPoll(@Body() body: { workerId: string; hostName?: string }) {
    return ApiResponseDto.success(await this.service.workerPoll(body));
  }

  @Post('worker/messages/:id/complete')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '回传收件箱消息处理结果、释放互斥锁并可选回复微信' })
  async workerComplete(
    @Param('id') id: string,
    @Body()
    body: {
      workerId?: string;
      status: 'DONE' | 'FAILED' | 'IGNORED';
      conversationId?: string;
      replySummary?: string;
      errorMessage?: string;
      sendWecomReply?: boolean;
    },
  ) {
    return ApiResponseDto.success(
      await this.service.workerCompleteMessage(id, body),
    );
  }

  @Post('verify-receipt')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({
    summary: '发货助手（Gemini 直接识图）存根核验落库（不调用第三方模型/OCR）',
  })
  async verifyDirectReceipt(
    @Body()
    body: {
      orderIds?: string[];
      imageUrl?: string;
      carrierCode?: string;
      carrierName?: string;
      trackingNumber?: string;
      shippingFee?: number | null;
      recipientName?: string | null;
      recipientPhoneMasked?: string | null;
      recipientAddress?: string | null;
      verifiedBy?: string;
    },
    @Req() request: { user?: { userId?: string } },
  ) {
    return ApiResponseDto.success(
      await this.waybillReceiptService.verifyDirectReceipt({
        orderIds: Array.isArray(body?.orderIds) ? body.orderIds : [],
        imageUrl: body?.imageUrl,
        carrierCode: body?.carrierCode,
        carrierName: body?.carrierName,
        trackingNumber: String(body?.trackingNumber ?? ''),
        shippingFee: body?.shippingFee ?? null,
        recipientName: body?.recipientName ?? null,
        recipientPhoneMasked: body?.recipientPhoneMasked ?? null,
        recipientAddress: body?.recipientAddress ?? null,
        verifiedBy: body?.verifiedBy,
        userId: request?.user?.userId ?? '',
      }),
    );
  }

  @Post('send')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '经「Setar赛文的食堂发货助手」发送文本通知' })
  async send(@Body() body: { content: string; touser?: string }) {
    const sent = await this.service.sendWecomText(body.content, body.touser);
    return ApiResponseDto.success({ sent });
  }
}
