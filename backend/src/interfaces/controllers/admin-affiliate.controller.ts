import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  JdPromotionError,
  JdUnionService,
} from '../../application/affiliate/jd-union.service';
import { AuthGuard } from '../auth/auth.guard';
import { StaffGuard } from '../guards/role.guard';
import { ApiResponseDto } from '../dto/common/response.dto';

@ApiTags('Admin Affiliate')
@ApiBearerAuth()
@Controller('api/v1/admin/affiliate')
@UseGuards(AuthGuard, StaffGuard)
export class AdminAffiliateController {
  constructor(private readonly jdUnionService: JdUnionService) {}

  @Get('status')
  @ApiOperation({ summary: '获取 DIY 补剂推广链接配置与京东链接健康总览' })
  async getStatus() {
    const overview = await this.jdUnionService.getAffiliateStatusOverview();
    return ApiResponseDto.success(overview);
  }

  @Post('jd/convert')
  @ApiOperation({
    summary: '将京东联盟短链/长链转为长期有效推广长链（clickURL）',
  })
  async convertJdLink(@Body() body: { materialUrl?: string }) {
    const materialUrl = String(body?.materialUrl || '').trim();
    if (!materialUrl) {
      throw new BadRequestException('请先填写京东联盟推广短链或长链');
    }
    try {
      const result = await this.jdUnionService.convertPromotionUrl(materialUrl);
      return ApiResponseDto.success(result);
    } catch (error) {
      if (error instanceof JdPromotionError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  @Post('jd/check-health')
  @ApiOperation({
    summary: '立即巡检所有已开启 DIY 推荐的京东推广链接是否在售/有效',
  })
  async checkJdHealth() {
    const summary = await this.jdUnionService.checkAllJdLinksHealth();
    return ApiResponseDto.success(summary);
  }

  @Post('patrol')
  @ApiOperation({
    summary:
      '执行全量 DIY 推广健康巡检（京东在售 + 淘宝口令到期预警 + iHerb 可达性 + 全部商品主图）',
  })
  async runFullPatrol(
    @Body()
    body?: {
      checkJd?: boolean;
      checkIherb?: boolean;
      checkImages?: boolean;
      taobaoWarnDays?: number;
      taobaoExpireDays?: number;
    },
  ) {
    const report = await this.jdUnionService.runFullDiyAffiliatePatrol({
      checkJd: body?.checkJd,
      checkIherb: body?.checkIherb,
      checkImages: body?.checkImages,
      taobaoWarnDays: body?.taobaoWarnDays,
      taobaoExpireDays: body?.taobaoExpireDays,
    });
    return ApiResponseDto.success(report);
  }
}
