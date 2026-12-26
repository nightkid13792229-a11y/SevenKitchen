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
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth/auth.guard';
import { StaffGuard } from '../guards/role.guard';

@ApiTags('wecom-sidebar')
@Controller('api/v1/wecom-sidebar')
export class WecomSidebarController {
  constructor(private readonly wecomSidebarService: WecomSidebarService) {}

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
  @ApiOperation({ summary: 'Search customers for manual binding in WeCom sidebar' })
  async searchCustomers(@Query('keyword') keyword?: string) {
    const items = await this.wecomSidebarService.searchCustomers(keyword || '');
    return ApiResponseDto.success({ items });
  }

  @Post('bind-customer')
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
}
