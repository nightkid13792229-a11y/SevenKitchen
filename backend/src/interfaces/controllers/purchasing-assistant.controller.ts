import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { PurchasingAssistantService } from '../../application/purchasing/purchasing-assistant.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth';
import { AdminGuard } from '../guards/role.guard';

@ApiTags('Purchasing Assistant WeCom Callback')
@Controller('api/v1/purchasing-assistant/wecom')
export class PurchasingAssistantWecomController {
  constructor(private readonly service: PurchasingAssistantService) {}

  @Get('callback')
  @ApiOperation({ summary: '企业微信「Setar赛文的食堂采购助手」接收消息 URL 校验' })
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
    summary: '企业微信「Setar赛文的食堂采购助手」消息接收（5 秒内幂等落库）',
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

@ApiTags('Admin Purchasing Assistant')
@Controller('api/v1/admin/purchasing-assistant')
@UseGuards(AuthGuard, AdminGuard)
export class AdminPurchasingAssistantController {
  constructor(private readonly service: PurchasingAssistantService) {}

  @Post('worker/poll')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({
    summary: '本机采购助手心跳上报 + 过期消息清理 + 互斥锁拉取下一条待处理消息',
  })
  async workerPoll(@Body() body: { workerId: string; hostName?: string }) {
    return ApiResponseDto.success(await this.service.workerPoll(body));
  }

  @Post('worker/messages/:id/complete')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '回传采购助手收件箱消息处理结果、释放互斥锁并可选回复微信' })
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

  @Post('send')
  @ApiSecurity('X-Admin-Token')
  @ApiOperation({ summary: '经「Setar赛文的食堂采购助手」发送文本通知' })
  async send(@Body() body: { content: string; touser?: string }) {
    const sent = await this.service.sendWecomText(body.content, body.touser);
    return ApiResponseDto.success({ sent });
  }
}
