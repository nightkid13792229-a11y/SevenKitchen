import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { RecipeDesignerService } from '../../application/recipe-designer/recipe-designer.service';
import { RecipeDesignRationaleService } from '../../application/recipe-designer/recipe-design-rationale.service';
import { OrderRecipeDesignService } from '../../application/recipe-designer/order-recipe-design.service';
import { OrderRecipeTemplateService } from '../../application/recipe-designer/order-recipe-template.service';
import { RecipeOrderWrapupService } from '../../application/recipe-designer/recipe-order-wrapup.service';
import {
  RecipeCatalogWrapupService,
  type CatalogReleaseWrapupField,
} from '../../application/recipe-designer/recipe-catalog-wrapup.service';
import { RecipeProductionStepsService } from '../../application/recipe-designer/recipe-production-steps.service';
import { SupplementLabelExtractionService } from '../../application/recipe-designer/supplement-label-extraction.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { AuthGuard, CurrentUser, type RequestUser } from '../auth';
import { ApiResponseDto } from '../dto/common/response.dto';
import {
  AddRecipeDesignItemDto,
  BatchReorderDesignItemsDto,
  CreateOrderDesignFromTemplateDto,
  CreatePrivateRecipeSnapshotDto,
  SwitchOrderDesignStageDto,
  CopyRecipeSeriesStageIngredientsDto,
  CreateRecipeDesignerSupplementOptionDto,
  CreateRecipeDesignDraftDto,
  CreateRecipeSeriesDto,
  CreateRecipeSeriesStageDraftDto,
  DeleteRecipeSeriesDto,
  DiscardEmptyRecipeSeriesDto,
  ListRecipeDesignerIngredientOptionsDto,
  ListRecipeDesignerSeriesDto,
  ListRecipeTemplatesDto,
  PublishRecipeDesignDraftDto,
  RenameRecipeSeriesDto,
  ReleaseRecipeSeriesDto,
  ReorderRecipeDesignItemsDto,
  SetRecipeSeriesReferenceDogDto,
  SyncDesignRecipeItemsDto,
  UpdateDogDesignNotesDto,
  UpdateRecipeDesignItemOrderDto,
  UpdateRecipeDesignDraftDto,
  UpdateRecipeDesignPresentationDto,
  UpdateRecipeDesignItemDto,
  UpdateRecipeProductionStepsDto,
  GenerateRecipeProductionStepsDto,
  UpdateRecipeSeriesReleaseSettingsDto,
  SaveSeriesReleaseDraftDto,
} from '../dto/recipe-designer/recipe-designer.dto';
import { Roles, StaffGuard } from '../guards/role.guard';

const SUPPLEMENT_LABEL_MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024;
const SUPPLEMENT_LABEL_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
const SUPPLEMENT_LABEL_ALLOWED_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
]);
const WECHAT_UPLOAD_FALLBACK_MIME_TYPES = new Set([
  'application/octet-stream',
  '',
]);

function toRecipeDesignerAccessContext(user: RequestUser) {
  const context = {
    userId: user.userId,
    role: user.role,
  };
  if (user.customerId && user.customerId !== user.userId) {
    return { ...context, customerId: user.customerId };
  }
  return context;
}

function supplementLabelFileFilter(
  _req: unknown,
  file: Express.Multer.File,
  callback: (error: Error | null, acceptFile: boolean) => void,
) {
  if (!isAllowedSupplementLabelUpload(file)) {
    callback(new BadRequestException('仅支持 JPG、PNG 或 WebP 图片'), false);
    return;
  }
  callback(null, true);
}

function isAllowedSupplementLabelUpload(file?: Express.Multer.File): boolean {
  if (!file) return false;
  const mimetype = file.mimetype || '';
  if (SUPPLEMENT_LABEL_ALLOWED_MIME_TYPES.has(mimetype)) {
    return true;
  }
  if (!WECHAT_UPLOAD_FALLBACK_MIME_TYPES.has(mimetype)) {
    return false;
  }
  const extension = file.originalname?.split('.').pop()?.toLowerCase() || '';
  return SUPPLEMENT_LABEL_ALLOWED_EXTENSIONS.has(extension);
}

class StageOrderDesignDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  reviewNote?: string;
}

class StageAndDeliverOrderDesignDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  reviewNote?: string;

  @IsOptional()
  @IsBoolean()
  deliver?: boolean;
}

class GenerateSeriesCopywritingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  editInstruction?: string;
}

class AutofillSeriesReleaseDto {
  @IsOptional()
  @IsBoolean()
  overwrite?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  fields?: CatalogReleaseWrapupField[];
}

class UpsertDraftClinicalPlanDto {
  @IsString()
  @MaxLength(200)
  summary!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  rationale?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsArray()
  constraints?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsArray()
  nonNutrient?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsString()
  planSource?: 'EXTERNAL_AGENT' | 'HUMAN' | 'INHERITED' | 'LEGACY_AGENT';
}

class SolveDraftSupplementsDto {
  @IsOptional()
  @IsBoolean()
  adjustSalt?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  candidateIngredientIds?: string[];

  @IsOptional()
  @IsArray()
  planConstraints?: Array<{
    key: string;
    label: string;
    min: number | null;
    max: number | null;
    unit: string;
  }>;
}

@ApiTags('Recipe Designer')
@ApiBearerAuth()
@ApiSecurity('wechat-auth')
@Controller('api/v1/recipe-designer')
@UseGuards(AuthGuard)
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class RecipeDesignerController {
  constructor(
    private readonly recipeDesignerService: RecipeDesignerService,
    private readonly cosService: TencentCosService,
    private readonly supplementLabelExtractionService: SupplementLabelExtractionService,
    private readonly orderRecipeTemplateService: OrderRecipeTemplateService,
    private readonly orderRecipeDesignService: OrderRecipeDesignService,
    private readonly designRationaleService: RecipeDesignRationaleService,
    @Optional()
    private readonly orderWrapupService?: RecipeOrderWrapupService,
    @Optional()
    private readonly productionStepsService?: RecipeProductionStepsService,
    @Optional()
    private readonly catalogWrapupService?: RecipeCatalogWrapupService,
  ) {}

  @Get('ingredient-options')
  @ApiOperation({
    summary: 'List standard ingredient options for recipe design',
  })
  async listIngredientOptions(
    @Query() query: ListRecipeDesignerIngredientOptionsDto,
  ): Promise<ApiResponseDto<any>> {
    const options =
      await this.recipeDesignerService.listIngredientOptions(query);
    return ApiResponseDto.success(options);
  }

  /**
   * 订单绑定食谱设计 · 模板搜索（2026-10-22）。
   *
   * 只允许内部设计角色（STAFF / ADMIN）访问：模板范围包含其他狗狗的
   * 私密定制食谱，顾客侧永远不可见。
   */
  @Get('recipe-templates')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Search recipes usable as order-bound recipe design templates',
  })
  async listRecipeTemplates(
    @Query() query: ListRecipeTemplatesDto,
  ): Promise<ApiResponseDto<any>> {
    const templates = await this.orderRecipeTemplateService.searchTemplates({
      keyword: query.keyword,
      kind: query.kind ?? 'ALL',
    });
    return ApiResponseDto.success(templates);
  }

  /**
   * 订单绑定食谱设计 · 模板阶段比较（2026-10-22）。
   *
   * 只做提示，不阻断：阶段不一致或模板未标注阶段时返回 warning。
   */
  @Get('orders/:orderId/design-template-stage')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Compare an order dog life stage with a template recipe',
  })
  async getOrderDesignTemplateStage(
    @Param('orderId') orderId: string,
    @Query('sourceRecipeId') sourceRecipeId: string,
  ): Promise<ApiResponseDto<any>> {
    const comparison =
      await this.orderRecipeTemplateService.compareOrderTemplateStage(
        orderId,
        sourceRecipeId,
      );
    return ApiResponseDto.success(comparison);
  }

  // ==================== 订单绑定食谱设计 · 工作台（2026-10-22 · Task 3） ====================

  /**
   * 订单设计工作台：订单 / 狗狗 / 份数 / 已就绪份数 + 槽位列表。
   *
   * 只给内部设计角色（StaffGuard）看；顾客侧永远不可见。
   */
  @Get('orders/:orderId/workspace')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Get the order-bound recipe design workspace',
  })
  async getOrderDesignWorkspace(
    @Param('orderId') orderId: string,
  ): Promise<ApiResponseDto<any>> {
    const workspace = await this.orderRecipeDesignService.getWorkspace(orderId);
    return ApiResponseDto.success(workspace);
  }

  /**
   * 从已有食谱模板创建一个订单绑定草稿。
   *
   * 复制模板原料；参考爱犬锁定为订单狗狗；阶段不一致只提示。
   */
  @Post('orders/:orderId/designs/from-template')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Create an order-bound design draft from a template recipe',
  })
  async createOrderDesignFromTemplate(
    @Param('orderId') orderId: string,
    @Body() dto: CreateOrderDesignFromTemplateDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const design = await this.orderRecipeDesignService.createFromTemplate(
      orderId,
      { sourceRecipeId: dto.sourceRecipeId, name: dto.name },
      user.userId,
    );
    return ApiResponseDto.success(design);
  }

  /** 创建一个空白订单绑定草稿（同一订单 N 份各自独立）。 */
  @Post('orders/:orderId/designs/blank')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Create a blank order-bound design draft',
  })
  async createBlankOrderDesign(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const design = await this.orderRecipeDesignService.createBlank(
      orderId,
      user.userId,
    );
    return ApiResponseDto.success(design);
  }

  /**
   * 加入本单待提交仓库（生成私密食谱，不交付、不通知）。
   *
   * 权限沿用现有发布治理：员工可编辑，但只有管理员能操作「加入待提交」。
   */
  @Post('orders/:orderId/designs/:designId/ready')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Stage an order-bound design draft as ready for final delivery',
  })
  async stageOrderDesign(
    @Param('orderId') orderId: string,
    @Param('designId') designId: string,
    @Body() dto: StageOrderDesignDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const staged = await this.orderRecipeDesignService.stageDraft(
      orderId,
      designId,
      user.userId,
      dto?.reviewNote,
    );
    return ApiResponseDto.success(staged);
  }

  /**
   * 定制食谱收尾「加入待提交并直接交付」（M4）。
   *
   * 只有管理员可执行；先按临床加严规则与非合规审核备注校验入仓，
   * 若本单所有份数均已就绪则立即完成整批交付。
   */
  @Post('orders/:orderId/designs/:designId/stage-and-deliver')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Stage an order-bound design draft and deliver the order when all slots are ready',
  })
  async stageAndDeliverOrderDesign(
    @Param('orderId') orderId: string,
    @Param('designId') designId: string,
    @Body() dto: StageAndDeliverOrderDesignDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!this.orderWrapupService) {
      const staged = await this.orderRecipeDesignService.stageDraft(
        orderId,
        designId,
        user.userId,
        dto?.reviewNote,
      );
      return ApiResponseDto.success({ staged, delivered: false });
    }
    const result = await this.orderWrapupService.stageAndDeliverOrderDesign(
      orderId,
      designId,
      user.userId,
      {
        reviewNote: dto?.reviewNote,
        deliver: dto?.deliver,
      },
    );
    return ApiResponseDto.success(result);
  }

  /**
   * 切换本单设计的生命阶段（2026-10-30）。
   *
   * 订单定制是「原地换阶段」：只改这一份草稿的阶段，原料 / 展示资料不动；
   * 已经加入待提交的会退回编辑中，需要重新加入（管理员再操作一次）。
   * 权限与编辑原料一致，员工也可以换；已交付的这份不许换（走售后改稿）。
   */
  @Patch('orders/:orderId/designs/:designId/stage')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Switch the life stage of an order-bound design draft in place',
  })
  async switchOrderDesignStage(
    @Param('orderId') orderId: string,
    @Param('designId') designId: string,
    @Body() dto: SwitchOrderDesignStageDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.orderRecipeDesignService.switchStage({
      orderId,
      designId,
      scenario: dto.scenario,
      access: { userId: user.userId, role: user.role },
    });
    return ApiResponseDto.success(result);
  }

  /** 移除一个尚未最终交付的槽位（EDITING / READY）。 */
  /**
   * 售后改稿：把已交付的这一份重新打开为可编辑槽位。
   * 只有管理员能操作，且售后必须已受理 / 处理中。
   */
  @Post('aftersales/:aftersaleId/reopen-design')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Reopen a delivered design for aftersale revision',
  })
  async reopenAftersaleDesign(
    @Param('aftersaleId') aftersaleId: string,
    @Body('deliveryItemId') deliveryItemId: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.orderRecipeDesignService.reopenForAftersale({
      aftersaleId,
      deliveryItemId,
      operatorId: user.userId,
    });
    return ApiResponseDto.success(result);
  }

  @Delete('orders/:orderId/designs/:designId')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Remove an order-bound design slot',
  })
  async removeOrderDesign(
    @Param('orderId') orderId: string,
    @Param('designId') designId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    await this.orderRecipeDesignService.removeSlot(
      orderId,
      designId,
      user.userId,
    );
    return ApiResponseDto.success(null);
  }

  @Post('supplement-options')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Create a manual supplement option for recipe design',
  })
  async createSupplementOption(
    @Body() dto: CreateRecipeDesignerSupplementOptionDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const option = await this.recipeDesignerService.createSupplementOption(
      dto,
      user.userId,
    );
    return ApiResponseDto.success(option);
  }

  @Post('supplement-label/extract')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Upload a supplement label image and extract an AI prefill draft',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: SUPPLEMENT_LABEL_MAX_FILE_SIZE_BYTES },
      fileFilter: supplementLabelFileFilter,
    }),
  )
  async extractSupplementLabel(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    this.assertSupplementLabelFile(file);
    const upload = await this.cosService.uploadImage(
      file,
      file.originalname,
      'recipe-designer-supplement-labels',
    );
    const draft = await this.supplementLabelExtractionService.extractFromImage({
      imageUrl: upload.url,
      originalFilename: file.originalname,
      requestedBy: user.userId,
    });

    return ApiResponseDto.success({
      ...draft,
      imageUrl: upload.url,
      imageKey: upload.key,
    });
  }

  @Get('series')
  @ApiOperation({ summary: 'List recipe design series workbench cards' })
  async listSeries(
    @Query() query: ListRecipeDesignerSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.listSeries(
      toRecipeDesignerAccessContext(user),
      query,
    );
    return ApiResponseDto.success(series);
  }

  @Post('series')
  @ApiOperation({ summary: 'Create a recipe design series' })
  async createSeries(
    @Body() dto: CreateRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.createSeries(
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Post('series/:seriesId/duplicate')
  @ApiOperation({
    summary: 'Duplicate a recipe design series as editable drafts',
  })
  async duplicateSeries(
    @Param('seriesId') seriesId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.duplicateSeries(
      seriesId,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Patch('series/:seriesId')
  @ApiOperation({ summary: 'Rename a recipe design series' })
  async renameSeries(
    @Param('seriesId') seriesId: string,
    @Body() dto: RenameRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.renameSeries(
      seriesId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Delete('series/:seriesId')
  @ApiOperation({ summary: 'Delete a recipe design series safely' })
  async deleteSeries(
    @Param('seriesId') seriesId: string,
    @Body() dto: DeleteRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.deleteSeries(
      seriesId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Post('series/:seriesId/delete')
  @ApiOperation({ summary: 'Delete a recipe design series safely' })
  async deleteSeriesCommand(
    @Param('seriesId') seriesId: string,
    @Body() dto: DeleteRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.deleteSeries(
      seriesId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Post('series/:seriesId/discard-empty')
  @ApiOperation({
    summary: 'Auto-discard a freshly created untouched empty catalog series',
  })
  async discardEmptySeries(
    @Param('seriesId') seriesId: string,
    @Body() dto: DiscardEmptyRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.discardEmptySeries(
      seriesId,
      dto ?? {},
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  /**
   * 产品线整系列发布（2026-10-22 · 两阶段发布）。
   *
   * 阶段发布只把配方写进系列仓库（Recipe.status=DRAFT）；
   * 这里返回「整系列能不能发布」的阻断项 / 提醒项，供后台发布弹窗直接展示。
   * 订单定制系列不适用，服务层返回 400。
   */
  @Get('series/:seriesId/release-readiness')
  @ApiOperation({
    summary: 'Get staged release readiness of a recipe series (CATALOG only)',
  })
  async getSeriesReleaseReadiness(
    @Param('seriesId') seriesId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const readiness =
      await this.recipeDesignerService.getSeriesReleaseReadiness(
        seriesId,
        toRecipeDesignerAccessContext(user),
      );
    return ApiResponseDto.success(readiness);
  }

  @Get('series/:seriesId/catalog-insight')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Get catalog series insight (active plan, 5-stage progress & template hints, taxonomy peers)',
  })
  async getCatalogSeriesInsight(
    @Param('seriesId') seriesId: string,
    @Query('draftId') draftId: string | undefined,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const insight = await this.recipeDesignerService.getCatalogSeriesInsight(
      seriesId,
      draftId,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(insight);
  }

  @Post('series/:seriesId/ai-copywriting')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Generate compliant selling point, description, health tags and cover badges for a catalog series',
  })
  async generateSeriesCopywriting(
    @Param('seriesId') seriesId: string,
    @Body() dto: GenerateSeriesCopywritingDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!this.catalogWrapupService) {
      throw new BadRequestException('系列文案生成服务未启用');
    }
    const result = await this.catalogWrapupService.generateSeriesCopywriting(
      seriesId,
      toRecipeDesignerAccessContext(user),
      { editInstruction: dto?.editInstruction },
    );
    return ApiResponseDto.success(result);
  }

  @Post('series/:seriesId/autofill-release')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'One-click AI autofill or selective regenerate for catalog series release presentation (1 cover image)',
  })
  async autofillSeriesRelease(
    @Param('seriesId') seriesId: string,
    @Body() dto: AutofillSeriesReleaseDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!this.catalogWrapupService) {
      throw new BadRequestException('系列一键补齐服务未启用');
    }
    const result = await this.catalogWrapupService.autofillSeriesRelease(
      seriesId,
      toRecipeDesignerAccessContext(user),
      {
        overwrite: dto?.overwrite === true,
        fields: dto?.fields,
      },
    );
    return ApiResponseDto.success(result);
  }

  @Patch('series/:seriesId/release-settings')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Patch presentation settings of a recipe series',
  })
  async updateSeriesReleaseSettings(
    @Param('seriesId') seriesId: string,
    @Body() dto: UpdateRecipeSeriesReleaseSettingsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    /**
     * 2026-11-08：这个旧入口不再直接写线上。
     *
     * 改造前它会 `applyToLive: true` 把封面 / 卖点立刻同步到所有已上线食谱，
     * 于是「编辑即草稿」被绕开、草稿里别人刚改的内容也会过期。
     * 现在统一落到发布草稿，点「发布这一版」才生效；DTO 保持不变以兼容旧前端。
     */
    const draft = await this.recipeDesignerService.saveSeriesReleaseDraft(
      seriesId,
      {
        expectedUpdatedAt: dto.expectedUpdatedAt,
        coverImageUrl: dto.coverImageUrl,
        coverTitle: dto.coverTitle,
        sellingPoint: dto.sellingPoint,
        targetHealthTags: dto.targetHealthTags,
      },
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Patch('series/:seriesId/release-draft')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Save the release draft of a recipe series',
  })
  async saveSeriesReleaseDraft(
    @Param('seriesId') seriesId: string,
    @Body() dto: SaveSeriesReleaseDraftDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.saveSeriesReleaseDraft(
      seriesId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Post('series/:seriesId/release')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Release all READY series stages first time, or only selected stages on update',
  })
  async releaseSeries(
    @Param('seriesId') seriesId: string,
    @Body() dto: ReleaseRecipeSeriesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.releaseSeries(
      seriesId,
      toRecipeDesignerAccessContext(user),
      {
        stageCodes: dto?.stageCodes,
        expectedDraftUpdatedAt: dto?.expectedDraftUpdatedAt,
      },
    );
    return ApiResponseDto.success(result);
  }

  /**
   * 整系列下架（2026-10-22 · 重新发布）。
   *
   * 只把该系列所有 PUBLIC 食谱行改回 DRAFT，并把系列 businessStatus 设为
   * DRAFT；设计稿、版本历史都保留，所以之后还能重新发布。
   * 订单定制系列不适用，服务层复用发布接口的权限/系列校验（400 / 404）。
   */
  @Post('series/:seriesId/unpublish')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Unpublish a whole recipe series (PUBLIC -> DRAFT)',
  })
  async unpublishSeries(
    @Param('seriesId') seriesId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.unpublishSeries(
      seriesId,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('series/:seriesId/stage-drafts')
  @ApiOperation({ summary: 'Create or reuse a recipe series stage draft' })
  async createSeriesStageDraft(
    @Param('seriesId') seriesId: string,
    @Body() dto: CreateRecipeSeriesStageDraftDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.createSeriesStageDraft(
      seriesId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Post('series/:seriesId/stages/:lifeStage/duplicate')
  @ApiOperation({
    summary: 'Duplicate one recipe series life stage as a new editable series',
  })
  async duplicateSeriesStage(
    @Param('seriesId') seriesId: string,
    @Param('lifeStage') lifeStage: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const series = await this.recipeDesignerService.duplicateSeriesStage(
      seriesId,
      lifeStage,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(series);
  }

  @Post('series/:seriesId/stages/:lifeStage/copy-ingredients')
  @ApiOperation({
    summary: 'Copy ingredients from another life stage into this stage draft',
  })
  async copySeriesStageIngredients(
    @Param('seriesId') seriesId: string,
    @Param('lifeStage') lifeStage: string,
    @Body() dto: CopyRecipeSeriesStageIngredientsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.copySeriesStageIngredients(
      seriesId,
      lifeStage,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Get('drafts')
  @ApiOperation({ summary: 'List recipe design drafts for current staff user' })
  async listDrafts(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const drafts = await this.recipeDesignerService.listDrafts(
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(drafts);
  }

  @Get('drafts/:id')
  @ApiOperation({ summary: 'Get one recipe design draft detail' })
  async getDraft(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.getDraft(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Patch('drafts/:id/presentation')
  @ApiOperation({
    summary: 'Patch the product presentation fields of a draft',
  })
  async updateDraftPresentation(
    @Param('id') id: string,
    @Body() dto: UpdateRecipeDesignPresentationDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const presentation =
      await this.recipeDesignerService.updateDraftPresentation(
        id,
        dto,
        toRecipeDesignerAccessContext(user),
      );
    return ApiResponseDto.success(presentation);
  }

  /**
   * 生成定制食谱的「设计思路」（2026-11-29）。
   *
   * 只生成、不落库：后台拿到文本填进输入框，老板确认后随展示资料一起保存。
   * 非 ORDER 草稿、未绑定爱犬、模型未配置都由服务层报 400。
   */
  @Post('drafts/:id/design-rationale')
  @ApiOperation({ summary: '生成定制食谱设计思路（只生成，不落库）' })
  async generateDesignRationale(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() body?: { instruction?: string },
  ): Promise<ApiResponseDto<any>> {
    const result = await this.designRationaleService.generateForDraft(
      id,
      toRecipeDesignerAccessContext(user),
      body?.instruction ? { instruction: body.instruction } : undefined,
    );
    return ApiResponseDto.success(result);
  }

  /**
   * 定制食谱手动一键收尾 / 按最新配方重新生成：
   * 支持「命名 / 制作步骤 / 设计思路 / AI 封面图（直填 1 张）」，
   * 默认仅补空缺项；传入 overwrite=true 与 fields 时按最新已保存配方覆盖刷新指定项。
   */
  @Post('drafts/:id/autofill-order-wrapup')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Generate or regenerate wrapup fields (name, production steps, design rationale, AI cover) for an order draft',
  })
  async autofillOrderWrapup(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body()
    body?: {
      overwrite?: boolean;
      fields?: Array<'name' | 'productionSteps' | 'designRationale' | 'coverImage'>;
    },
  ): Promise<ApiResponseDto<any>> {
    if (!this.orderWrapupService) {
      throw new BadRequestException('订单收尾补齐服务暂未就绪');
    }
    const result = await this.orderWrapupService.autofillOrderWrapup(
      id,
      toRecipeDesignerAccessContext(user),
      {
        overwrite: body?.overwrite === true,
        fields: Array.isArray(body?.fields) ? body.fields : undefined,
      },
    );
    return ApiResponseDto.success(result);
  }

  @Get('drafts/:id/launch-readiness')
  @ApiOperation({
    summary:
      'Evaluate the shared launch gate (publish / order stage) of a draft',
  })
  async getDraftLaunchReadiness(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const readiness = await this.recipeDesignerService.getDraftLaunchReadiness(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(readiness);
  }

  @Post('drafts/:id/nutrition-report')
  @ApiOperation({
    summary: 'Generate and persist the latest nutrition report of a draft',
  })
  async generateDraftNutritionReport(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const report =
      await this.recipeDesignerService.generateDraftNutritionReport(
        id,
        toRecipeDesignerAccessContext(user),
      );
    return ApiResponseDto.success(report);
  }

  @Get('drafts/:id/nutrition-report')
  @ApiOperation({
    summary:
      'Get the latest persisted nutrition report (200 with report:null when none)',
  })
  async getDraftNutritionReport(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const report = await this.recipeDesignerService.getDraftNutritionReport(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(report);
  }

  @Get('drafts/:id/production-steps')
  @ApiOperation({ summary: 'Get structured production steps of a draft' })
  async getDraftProductionSteps(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.getDraftProductionSteps(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Patch('drafts/:id/production-steps')
  @ApiOperation({ summary: 'Replace structured production steps of a draft' })
  async updateDraftProductionSteps(
    @Param('id') id: string,
    @Body() dto: UpdateRecipeProductionStepsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.updateDraftProductionSteps(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/production-steps/generate')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Generate production steps via AI for a draft and persist them',
  })
  async generateDraftProductionSteps(
    @Param('id') id: string,
    @Body() dto: GenerateRecipeProductionStepsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!this.productionStepsService) {
      throw new BadRequestException('制作步骤生成服务暂未就绪');
    }
    const access = toRecipeDesignerAccessContext(user);
    // 先校验草稿访问权限
    await this.recipeDesignerService.getDraft(id, access);
    const editInstruction = dto?.editInstruction?.trim() || undefined;
    const generated = await this.productionStepsService.generateForDraft(
      id,
      editInstruction ? { editInstruction } : undefined,
    );
    const saved = await this.recipeDesignerService.updateDraftProductionSteps(
      id,
      { steps: generated.productionSteps } as any,
      access,
    );
    return ApiResponseDto.success({
      ...saved,
      source: generated.source,
      provider: generated.provider,
      fallbackReason: generated.fallbackReason ?? null,
    });
  }

  @Post('drafts/:id/private-recipe-snapshot')
  @ApiOperation({
    summary: 'Create or update a private recipe snapshot for order or DIY',
  })
  async createPrivateRecipeSnapshot(
    @Param('id') id: string,
    @Body() dto: CreatePrivateRecipeSnapshotDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const snapshot =
      await this.recipeDesignerService.createPrivateRecipeSnapshot(
        id,
        dto,
        toRecipeDesignerAccessContext(user),
      );
    return ApiResponseDto.success(snapshot);
  }

  @Post('drafts')
  @ApiOperation({ summary: 'Create a recipe design draft' })
  async createDraft(
    @Body() dto: CreateRecipeDesignDraftDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.createDraft(
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Patch('drafts/:id')
  @ApiOperation({ summary: 'Update a recipe design draft' })
  async updateDraft(
    @Param('id') id: string,
    @Body() dto: UpdateRecipeDesignDraftDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.updateDraft(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Delete('drafts/:id')
  @ApiOperation({ summary: 'Delete an unpublished recipe design draft' })
  async deleteDraft(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.recipeDesignerService.deleteDraft(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(draft);
  }

  @Put('drafts/:id/items/sync')
  @ApiOperation({
    summary:
      'Atomically synchronize all items of a design draft (snapshot sync for editor & undo/redo)',
  })
  async syncDraftItems(
    @Param('id') id: string,
    @Body() dto: SyncDesignRecipeItemsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.syncDraftItems(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/items')
  @ApiOperation({ summary: 'Add a nutrition food item to a design draft' })
  async addItem(
    @Param('id') id: string,
    @Body() dto: AddRecipeDesignItemDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const item = await this.recipeDesignerService.addItem(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(item);
  }

  @Patch('items/:itemId')
  @ApiOperation({ summary: 'Update a design recipe item' })
  async updateItem(
    @Param('itemId') itemId: string,
    @Body() dto: UpdateRecipeDesignItemDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const item = await this.recipeDesignerService.updateItem(
      itemId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(item);
  }

  @Patch('drafts/:id/items/reorder')
  @ApiOperation({ summary: 'Batch update design recipe item sort order' })
  async reorderItems(
    @Param('id') id: string,
    @Body() dto: ReorderRecipeDesignItemsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.reorderItems(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Put('drafts/:id/item-order')
  @ApiOperation({
    summary: 'Replace the full item ordering for a design draft',
  })
  async updateItemOrder(
    @Param('id') id: string,
    @Body() dto: UpdateRecipeDesignItemOrderDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const items = await this.recipeDesignerService.updateItemOrder(
      id,
      dto.itemIds,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(items);
  }

  @Delete('items/:itemId')
  @ApiOperation({ summary: 'Remove a design recipe item' })
  async removeItem(
    @Param('itemId') itemId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const item = await this.recipeDesignerService.removeItem(
      itemId,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(item);
  }

  @Post('drafts/:id/assess')
  @ApiOperation({ summary: 'Assess a recipe design draft against FEDIAF 2025' })
  async assessDraft(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.assessDraft(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/revisions')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Create an editable revision draft from a published recipe design',
  })
  async createRevisionDraft(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.createRevisionDraft(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/revert-to-latest-official')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Revert an editable series stage draft to the latest official version',
  })
  async revertDraftToLatestOfficial(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.revertDraftToLatestOfficial(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/publish')
  @UseGuards(StaffGuard)
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Publish a recipe design draft as a recipe' })
  async publishDraft(
    @Param('id') id: string,
    @Body() dto: PublishRecipeDesignDraftDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.publishDraft(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  /**
   * 按**当前编辑内容**评估（2026-10-16 批次 5.3）。
   *
   * 与 `POST drafts/:id/assess` 的区别：那个按草稿 id 从库里读，
   * 这个收**客户端当前的 items** —— 后台编辑器算的是屏幕上还没保存的内容。
   *
   * 目标值（FEDIAF 标准）由后端按 scenario 取，客户端不用传。
   */
  @Post('assess-items')
  @ApiOperation({ summary: 'Assess the given items (unsaved editor content)' })
  async assessItems(
    @Body()
    body: {
      scenario: string;
      draftId?: string;
      items: Array<{
        id: string;
        name: string;
        ingredientType?: string | null;
        weightG: number;
        nutritionProfile?: unknown;
      }>;
    },
  ) {
    const result = await this.recipeDesignerService.assessItems(
      body ?? { scenario: '', items: [] },
    );
    return ApiResponseDto.success(result);
  }

  @Post('assess-contributors')
  @ApiOperation({
    summary: 'Return ingredient contributors for one assessed nutrient',
  })
  async assessContributors(
    @Body()
    body: {
      scenario: string;
      nutrientKey: string;
      items: Array<{
        id: string;
        name: string;
        ingredientType?: string | null;
        weightG: number;
        nutritionProfile?: unknown;
      }>;
    },
  ) {
    const result = await this.recipeDesignerService.assessContributors(
      body ?? { scenario: '', nutrientKey: '', items: [] },
    );
    return ApiResponseDto.success(result);
  }

  @Get('drafts/:id/assessment-inputs')
  @ApiOperation({
    summary:
      'Return local assessment inputs (targets + item profiles) for a design draft',
  })
  async getDraftAssessmentInputs(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.getDraftAssessmentInputs(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Get('dogs/:dogId/design-insight')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Return a dog dietary profile, design history ingredient summary and order summary',
  })
  async getDogDesignInsight(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
    @Query('recentDays') recentDays?: string,
    @Query('draftId') draftId?: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.getDogDesignInsight(
      dogId,
      toRecipeDesignerAccessContext(user),
      recentDays,
      draftId,
    );
    return ApiResponseDto.success(result);
  }

  @Patch('dogs/:dogId/design-notes')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Maintain dog dietary design notes (allergies / picky / preferred / medical history)',
  })
  async updateDogDesignNotes(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateDogDesignNotesDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.updateDogDesignNotes(
      dogId,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Patch('series/:seriesId/reference-dog')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Set or clear the reference dog of an internal recipe design series',
  })
  async setSeriesReferenceDog(
    @Param('seriesId') seriesId: string,
    @Body() dto: SetRecipeSeriesReferenceDogDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.setSeriesReferenceDog(
      seriesId,
      dto.referenceDogId,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('items/batch-order')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary: 'Batch persist design item sort order',
  })
  async batchUpdateItemOrder(
    @Body() dto: BatchReorderDesignItemsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.batchUpdateItemOrder(
      dto.order,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Get('drafts/:id/clinical-plan')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Get effective clinical/special nutrition plan for a recipe draft (draft-owned first, legacy agent fallback)',
  })
  async getDraftClinicalPlan(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.getDraftClinicalPlan(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Put('drafts/:id/clinical-plan')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Upsert draft-owned clinical/special nutrition targets with FEDIAF safety & medication checks',
  })
  async upsertDraftClinicalPlan(
    @Param('id') id: string,
    @Body() dto: UpsertDraftClinicalPlanDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.upsertDraftClinicalPlan(
      id,
      dto as any,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Delete('drafts/:id/clinical-plan')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Explicitly clear clinical/special nutrition targets on a draft and restore FEDIAF baseline',
  })
  async clearDraftClinicalPlan(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.clearDraftClinicalPlan(
      id,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Post('drafts/:id/solve-supplements')
  @UseGuards(StaffGuard)
  @ApiOperation({
    summary:
      'Run deterministic supplement solver in read-only dry-run mode for a draft',
  })
  async solveDraftSupplements(
    @Param('id') id: string,
    @Body() dto: SolveDraftSupplementsDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.solveDraftSupplements(
      id,
      dto,
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  @Get('customer-access')
  @ApiOperation({
    summary:
      'Return whether the current customer has recipe design history (entry visibility)',
  })
  async getCustomerDesignerAccess(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.recipeDesignerService.getCustomerDesignerAccess(
      toRecipeDesignerAccessContext(user),
    );
    return ApiResponseDto.success(result);
  }

  private assertSupplementLabelFile(file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('请上传补剂包装图片');
    }
    if (!isAllowedSupplementLabelUpload(file)) {
      throw new BadRequestException('仅支持 JPG、PNG 或 WebP 图片');
    }
  }
}
