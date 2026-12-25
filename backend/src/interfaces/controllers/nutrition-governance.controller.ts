import {
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { NutritionGovernanceService } from '../../application/nutrition-governance/nutrition-governance.service';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AdminGuard } from '../guards/role.guard';
import {
  GetLocalCfctStructuredLibraryQueryDto,
  ImportCfctReviewedSourceRowsDto,
  ImportUsdaSourceDto,
  UpdateAgentSettingsDto,
} from '../dto/nutrition-governance/nutrition-governance.dto';

@ApiTags('Admin Nutrition Governance')
@ApiBearerAuth()
@Controller('api/v1/admin/nutrition-governance')
@UseGuards(AuthGuard, AdminGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class NutritionGovernanceController {
  constructor(
    private readonly nutritionGovernanceService: NutritionGovernanceService,
  ) {}

  @Post('sources/usda/import')
  @ApiOperation({ summary: '导入USDA来源营养记录' })
  @ApiResponse({ status: 201, description: 'USDA 来源导入成功' })
  async importUsdaSourceRecord(
    @Body() dto: ImportUsdaSourceDto,
  ): Promise<ApiResponseDto<unknown>> {
    const result =
      await this.nutritionGovernanceService.importUsdaSourceRecord(dto.fdcId, {
        ingredientId: dto.ingredientId,
      });
    return new ApiResponseDto(0, 'USDA 来源导入成功', result);
  }

  @Get('sources/cfct/local-library')
  @ApiOperation({ summary: '读取本地 CFCT 全量结构化中间库' })
  @ApiQuery({
    name: 'queue',
    required: false,
    enum: ['full', 'auto-ready', 'needs-review'],
    description: '本地中间库队列',
  })
  @ApiResponse({ status: 200, description: 'CFCT 本地中间库' })
  async getLocalCfctStructuredLibrary(
    @Query() query: GetLocalCfctStructuredLibraryQueryDto,
  ): Promise<ApiResponseDto<unknown>> {
    const result =
      await this.nutritionGovernanceService.getLocalCfctStructuredLibrary(query);
    return new ApiResponseDto(0, 'Success', result);
  }

  @Post('sources/cfct/import-reviewed')
  @ApiOperation({ summary: '导入已审核 CFCT OCR 来源营养记录' })
  @ApiResponse({ status: 201, description: 'CFCT 来源导入成功' })
  async importReviewedCfctSourceRows(
    @Body() dto: ImportCfctReviewedSourceRowsDto,
  ): Promise<ApiResponseDto<unknown>> {
    const result =
      await this.nutritionGovernanceService.importReviewedCfctSourceRows(dto);
    return new ApiResponseDto(0, 'CFCT 来源已导入', result);
  }

  @Get('agent-settings')
  @ApiOperation({ summary: '获取 Agent 设置（可按用途）' })
  @ApiResponse({ status: 200, description: 'Agent 设置' })
  async getAgentSettings(
    @Query('purpose') purpose?: string,
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.nutritionGovernanceService.getAgentSettings(
      purpose,
    );
    return new ApiResponseDto(0, 'Success', result);
  }

  @Post('agent-settings/test')
  @ApiOperation({ summary: '测试 DeepSeek Agent 连接' })
  @ApiResponse({ status: 201, description: 'DeepSeek 连接测试完成' })
  async testAgentSettings(
    @Query('purpose') purpose?: string,
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.nutritionGovernanceService.testAgentSettings(
      purpose,
    );
    return new ApiResponseDto(0, 'DeepSeek 连接测试完成', result);
  }

  @Put('agent-settings')
  @ApiOperation({ summary: '保存 Agent 设置（可按用途）' })
  @ApiResponse({ status: 200, description: 'Agent 设置已保存' })
  async updateAgentSettings(
    @Body() dto: UpdateAgentSettingsDto,
    @CurrentUser() user: RequestUser,
    @Query('purpose') purpose?: string,
  ): Promise<ApiResponseDto<unknown>> {
    const result = await this.nutritionGovernanceService.updateAgentSettings(
      dto,
      user.userId,
      purpose,
    );
    return new ApiResponseDto(0, 'Agent 设置已保存', result);
  }
}
