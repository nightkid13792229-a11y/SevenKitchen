import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AllergenVocabularyService } from '../../application/health/allergen-vocabulary.service';
import { IngredientFullProfileService } from '../../application/ingredient/ingredient-full-profile.service';
import { IngredientHealthAuditService } from '../../application/ingredient/ingredient-health-audit.service';
import { AuthGuard } from '../auth/auth.guard';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AdminGuard, StaffGuard } from '../guards/role.guard';

/**
 * 原料统一工作台只读基座与过敏原管理接口。
 *
 * ⚠️ 路由注册顺序硬约束：
 * 本控制器包含静态子路由 `GET api/v1/admin/ingredients/health-audit`，
 * 在 `app.module.ts` 的 `controllers` 数组中**必须排在 `AdminController` 之前**，
 * 否则会被 `AdminController` 的 `GET ingredients/:id` 截胡返回 404！
 */
@ApiTags('Admin Ingredient Workbench')
@ApiBearerAuth()
@Controller('api/v1/admin')
@UseGuards(AuthGuard, StaffGuard)
export class IngredientWorkbenchReadController {
  constructor(
    private readonly healthAuditService: IngredientHealthAuditService,
    private readonly fullProfileService: IngredientFullProfileService,
    private readonly allergenVocabularyService: AllergenVocabularyService,
  ) {}

  @Get('ingredients/health-audit')
  @ApiOperation({ summary: '全库原料健康巡检（紧凑摘要，不含原始 nutritionData）' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'severity', required: false })
  @ApiQuery({ name: 'issueCode', required: false })
  @ApiQuery({ name: 'onlyActive', required: false })
  @ApiQuery({ name: 'keyword', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  async getHealthAudit(
    @Query('type') type?: string,
    @Query('severity') severity?: string,
    @Query('issueCode') issueCode?: string,
    @Query('onlyActive') onlyActive?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.healthAuditService.auditAll({
      type,
      severity,
      issueCode,
      onlyActive: onlyActive === 'true' || onlyActive === '1',
      keyword,
      page: page ? parseInt(page, 10) : undefined,
      pageSize: pageSize ? parseInt(pageSize, 10) : undefined,
    });
    return ApiResponseDto.success(result);
  }

  @Get('ingredients/:id/full-profile')
  @ApiOperation({ summary: '单条原料完整档案（含营养档案、类型关联、库存、食谱引用与体检）' })
  async getFullProfile(@Param('id') id: string): Promise<ApiResponseDto<any>> {
    const result = await this.fullProfileService.getFullProfile(id);
    return ApiResponseDto.success(result);
  }

  @Get('allergens')
  @ApiOperation({ summary: '获取启用中的过敏原标签字典' })
  async listAllergens(): Promise<ApiResponseDto<any>> {
    const tags = await this.allergenVocabularyService.listEnabledTags();
    return ApiResponseDto.success(tags);
  }

  @Put('ingredients/:id/allergens')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员设置原料过敏原标签并立即刷新缓存' })
  async setIngredientAllergens(
    @Param('id') id: string,
    @Body() body: { allergenTagIds?: string[]; source?: 'MANUAL' | 'AUTO' },
  ): Promise<ApiResponseDto<any>> {
    if (!body || !Array.isArray(body.allergenTagIds)) {
      throw new BadRequestException('allergenTagIds 必须是字符串数组');
    }
    const source = body.source === 'AUTO' ? 'AUTO' : 'MANUAL';
    const updated = await this.allergenVocabularyService.setIngredientAllergenTags(
      id,
      body.allergenTagIds,
      source,
    );
    return ApiResponseDto.success(updated);
  }
}
