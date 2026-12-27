import {
  Body,
  Controller,
  Delete,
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
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CustomerServiceService } from '../../application/customer-service/customer-service.service';
import { CustomerServiceAiService } from '../../application/customer-service/customer-service-ai.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/request-user.interface';
import { AdminGuard } from '../guards/role.guard';

@ApiTags('customer-service')
@Controller('api/v1/customer-service')
export class CustomerServiceController {
  constructor(private readonly customerServiceService: CustomerServiceService) {}

  @Post('context')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Record miniapp customer service context' })
  async recordContext(
    @Body()
    body: {
      sourceType?: string;
      sourceTitle?: string;
      sourcePath?: string;
      orderId?: string;
      productId?: string;
      metadata?: Record<string, unknown>;
    },
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.customerServiceService.recordCustomerContext(
      body || {},
      user.userId || user.customerId,
    );
    return ApiResponseDto.success(data);
  }

  @Get('wechat/callback')
  @ApiOperation({ summary: 'WeChat customer service callback verification' })
  async verifyWechatCallback(
    @Query() query: Record<string, string>,
    @Res() response: Response,
  ) {
    const result = await this.customerServiceService.verifyWechatCallback(query);
    if (!result.ok) {
      return response.status(403).send('forbidden');
    }
    return response.status(200).send(result.echo);
  }

  @Post('wechat/callback')
  @HttpCode(200)
  @ApiOperation({ summary: 'Receive WeChat customer service callback events' })
  async receiveWechatCallback(
    @Query() query: Record<string, string>,
    @Body() body: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const result = await this.customerServiceService.ingestWechatCallback(
      query,
      body ?? (request as any).body,
    );
    if (!result.ok) {
      return response.status(403).send('forbidden');
    }
    return response.status(200).send('success');
  }
}

@ApiTags('admin-customer-service')
@Controller('api/v1/admin/customer-service')
@UseGuards(AuthGuard, AdminGuard)
export class AdminCustomerServiceController {
  constructor(
    private readonly customerServiceService: CustomerServiceService,
    private readonly customerServiceAiService: CustomerServiceAiService,
  ) {}

  @Get('conversations')
  @ApiOperation({ summary: 'List customer service conversations' })
  async listConversations(
    @Query('status') status?: string,
    @Query('orderId') orderId?: string,
    @Query('sourceType') sourceType?: string,
    @Query('keyword') keyword?: string,
    @Query('onlyRealChat') onlyRealChat?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const data = await this.customerServiceService.listConversations({
      status,
      orderId,
      sourceType,
      keyword,
      onlyRealChat: onlyRealChat === 'true' || onlyRealChat === '1',
      page: Number(page || 1),
      pageSize: Number(pageSize || 20),
    });
    return ApiResponseDto.success(data);
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'Get customer service conversation detail' })
  async getConversation(@Param('id') id: string) {
    const data = await this.customerServiceService.getConversation(id);
    if (!data) {
      return ApiResponseDto.error(404, '客服会话不存在');
    }
    return ApiResponseDto.success(data);
  }

  @Patch('conversations/:id/status')
  @ApiOperation({ summary: 'Update customer service conversation status' })
  async updateConversationStatus(
    @Param('id') id: string,
    @Body('status') status: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const data = await this.customerServiceService.updateConversationStatus(
        id,
        status,
        user.userId,
      );
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error.message || '更新客服会话状态失败');
    }
  }

  @Post('conversations/:id/bind-customer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manually bind a customer to a customer service conversation' })
  async bindCustomer(
    @Param('id') id: string,
    @Body('customerId') customerId: string,
  ) {
    try {
      const data = await this.customerServiceService.bindConversationCustomer(
        id,
        customerId,
      );
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error.message || '关联顾客失败');
    }
  }

  @Post('sync')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manually sync WeChat customer service messages' })
  async syncMessages(
    @Body() body?: { openKfid?: string; resetCursor?: boolean },
  ) {
    const result = await this.customerServiceService.syncWechatKfMessages({
      openKfid: body?.openKfid,
      resetCursor: Boolean(body?.resetCursor),
    });
    if (!result.ok) {
      return ApiResponseDto.error(400, result.error || '同步微信客服消息失败');
    }
    return ApiResponseDto.success(result);
  }

  @Get('servicers')
  @ApiOperation({ summary: 'List receptionists configured on WeChat customer service' })
  async listServicers(@Query('openKfid') openKfid?: string) {
    try {
      const items = await this.customerServiceService.listWecomServicers(openKfid);
      return ApiResponseDto.success({ items });
    } catch (error: any) {
      return ApiResponseDto.error(400, error.message || '获取企微接待人员失败');
    }
  }

  @Get('export')
  @ApiOperation({ summary: 'Export customer service chat history as CSV' })
  async exportCsv(
    @Query('conversationId') conversationId: string | undefined,
    @Query('startDate') startDate: string | undefined,
    @Query('endDate') endDate: string | undefined,
    @Query('onlyRealChat') onlyRealChat: string | undefined,
    @Res() response: Response,
  ) {
    const csv = await this.customerServiceService.exportConversationsCsv({
      conversationId,
      startDate,
      endDate,
      onlyRealChat: onlyRealChat === 'false' || onlyRealChat === '0' ? false : true,
    });
    const safeConversationId = conversationId
      ? conversationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
      : '';
    const filename = safeConversationId
      ? `customer-service-${safeConversationId}.csv`
      : `customer-service-chats-${new Date().toISOString().slice(0, 10)}.csv`;
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    return response.status(200).send(csv);
  }

  @Get('ai-knowledge')
  @ApiOperation({ summary: 'List AI customer service learned knowledge & tone library' })
  async listAiKnowledge(@Query('category') category?: string) {
    const data = await this.customerServiceAiService.listKnowledge(category);
    return ApiResponseDto.success(data);
  }

  @Post('ai-knowledge/learn')
  @HttpCode(200)
  @ApiOperation({ summary: 'Trigger AI batch learning from real synced customer service chats' })
  async learnAiKnowledge(@Body() body?: { limitConversations?: number }) {
    try {
      const data = await this.customerServiceAiService.learnFromRealChats({
        limitConversations: body?.limitConversations,
      });
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || 'AI 学习真实聊天记录失败');
    }
  }

  @Post('ai-knowledge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create a manual AI customer service knowledge entry' })
  async createAiKnowledge(
    @Body()
    body: {
      category: string;
      title: string;
      content: string;
      enabled?: boolean;
    },
  ) {
    try {
      const data = await this.customerServiceAiService.createKnowledge(body);
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '新增知识条目失败');
    }
  }

  @Patch('ai-knowledge/:id')
  @ApiOperation({ summary: 'Update or toggle an AI customer service knowledge entry' })
  async updateAiKnowledge(
    @Param('id') id: string,
    @Body()
    body: {
      category?: string;
      title?: string;
      content?: string;
      enabled?: boolean;
    },
  ) {
    try {
      const data = await this.customerServiceAiService.updateKnowledge(id, body);
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '更新知识条目失败');
    }
  }

  @Delete('ai-knowledge/:id')
  @ApiOperation({ summary: 'Delete an AI customer service knowledge entry' })
  async deleteAiKnowledge(@Param('id') id: string) {
    try {
      const data = await this.customerServiceAiService.deleteKnowledge(id);
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '删除知识条目失败');
    }
  }
}
