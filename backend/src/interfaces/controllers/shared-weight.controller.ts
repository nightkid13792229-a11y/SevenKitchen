import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { WeightAchievementShareService } from '../../application/weight-goal-plan/weight-achievement-share.service';
import { ApiResponseDto } from '../dto/common/response.dto';

/**
 * 体重成果公开分享读取端（免登录、零医疗隐私）。
 * 供微信好友卡片、朋友圈单页模式与小程序码扫码落地页直接读取。
 */
@ApiTags('Shared Weight Achievement')
@Controller('api/v1/shared-weight')
export class SharedWeightController {
  constructor(
    private readonly weightShareService: WeightAchievementShareService,
  ) {}

  @Get(':token')
  @ApiOperation({ summary: 'Read a sanitized public weight achievement snapshot by token (no login)' })
  @ApiParam({ name: 'token', description: 'Weight share token' })
  @ApiResponse({ status: 200, description: 'Sanitized weight achievement snapshot' })
  @ApiResponse({ status: 404, description: 'Share token not found' })
  @ApiResponse({ status: 410, description: 'Share has been revoked' })
  async getSharedWeight(@Param('token') token: string) {
    const data = await this.weightShareService.getPublicShare(token);
    return ApiResponseDto.success(data);
  }
}
