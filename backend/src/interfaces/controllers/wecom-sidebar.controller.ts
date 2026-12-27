import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { WecomSidebarService } from '../../application/customer-service/wecom-sidebar.service';
import { CustomerServiceAiService } from '../../application/customer-service/customer-service-ai.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth/auth.guard';
import { Roles, StaffGuard } from '../guards/role.guard';

const SIDEBAR_ALLOWED_ROLES = ['ADMIN', 'STAFF', 'WECOM_SIDEBAR'] as const;

@ApiTags('wecom-sidebar')
@Controller('api/v1/wecom-sidebar')
export class WecomSidebarController {
  constructor(
    private readonly wecomSidebarService: WecomSidebarService,
    private readonly customerServiceAiService: CustomerServiceAiService,
  ) {}

  @Get('bootstrap')
  @ApiOperation({ summary: 'Get public WeCom sidebar bootstrap config (corpId & agentId)' })
  async getBootstrap() {
    const data = await this.wecomSidebarService.getBootstrapConfig();
    return ApiResponseDto.success(data);
  }

  @Post('auth/exchange')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchange WeCom OAuth2 code for staff sidebar token' })
  async exchangeAuthCode(@Body('code') code: string) {
    try {
      const data = await this.wecomSidebarService.exchangeOAuthCode(code);
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(401, error?.message || '企业微信身份验证失败');
    }
  }

  @Get('js-sdk-config')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @ApiOperation({ summary: 'Generate WeCom JS-SDK corp & agent signatures for sidebar' })
  async getJsSdkConfig(@Query('url') url: string) {
    try {
      const data = await this.wecomSidebarService.getJsSdkConfig(url);
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '生成企微侧边栏签名失败');
    }
  }

  @Get('customer-profile')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @ApiOperation({ summary: 'Get 360-degree customer profile for WeCom sidebar' })
  async getCustomerProfile(
    @Query('externalUserId') externalUserId?: string,
    @Query('entry') entry?: string,
    @Query('customerId') customerId?: string,
  ) {
    try {
      const data = await this.wecomSidebarService.getCustomerProfile({
        externalUserId,
        entry,
        customerId,
      });
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '读取顾客全貌失败');
    }
  }

  @Get('customers/search')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @ApiOperation({ summary: 'Search customers for manual binding in WeCom sidebar' })
  async searchCustomers(@Query('keyword') keyword?: string) {
    const items = await this.wecomSidebarService.searchCustomers(keyword || '');
    return ApiResponseDto.success({ items });
  }

  @Post('bind-customer')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @HttpCode(200)
  @ApiOperation({ summary: 'Bind WeCom externalUserId to a SevenKitchen customer' })
  async bindCustomer(
    @Body()
    body: {
      externalUserId: string;
      customerId: string;
      entry?: string;
      wechatNickname?: string | null;
      wechatAvatar?: string | null;
    },
  ) {
    try {
      const data = await this.wecomSidebarService.bindExternalUserToCustomer({
        externalUserId: body?.externalUserId || '',
        customerId: body?.customerId || '',
        entry: body?.entry,
        wechatNickname: body?.wechatNickname ?? null,
        wechatAvatar: body?.wechatAvatar ?? null,
      });
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '关联顾客失败');
    }
  }

  @Post('recall-message')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send a miniapp in-app recall message to overcome 48h WeCom KF limit',
  })
  async sendRecallMessage(
    @Body()
    body: {
      customerId: string;
      title: string;
      body: string;
      linkType?: 'ORDER' | 'DELIVERY' | 'SHIPPING' | null;
      linkId?: string | null;
    },
  ) {
    try {
      const data = await this.wecomSidebarService.sendRecallMessage({
        customerId: body?.customerId || '',
        title: body?.title || '',
        body: body?.body || '',
        linkType: body?.linkType ?? null,
        linkId: body?.linkId ?? null,
      });
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '发送站内信失败');
    }
  }

  @Post('ai-drafts')
  @UseGuards(AuthGuard, StaffGuard)
  @Roles(...SIDEBAR_ALLOWED_ROLES)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Generate AI reply draft suggestions based on customer 360, chat log, and learned style',
  })
  async generateAiDrafts(
    @Body()
    body: {
      externalUserId?: string;
      customerId?: string;
      entry?: string;
      staffIntent?: string;
      customerQuestion?: string;
    },
  ) {
    try {
      const data = await this.customerServiceAiService.generateReplyDrafts({
        externalUserId: body?.externalUserId,
        customerId: body?.customerId,
        entry: body?.entry,
        staffIntent: body?.staffIntent,
        customerQuestion: body?.customerQuestion,
      });
      return ApiResponseDto.success(data);
    } catch (error: any) {
      return ApiResponseDto.error(400, error?.message || '生成 AI 回复草稿失败');
    }
  }
}
