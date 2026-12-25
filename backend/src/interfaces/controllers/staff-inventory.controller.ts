import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { PurchasingService } from '../../application/purchasing/purchasing.service';
import { InventoryService } from '../../application/inventory/inventory.service';
import { InventoryHomeService } from '../../application/inventory/inventory-home.service';
import {
  formatPhysicalFormLabel,
  INGREDIENT_LABEL_LAYOUT,
  IngredientLabelService,
} from '../../label/ingredient-label.service';
import {
  InventoryAdjustmentCategory,
  InventoryAdjustmentMode,
} from '../../domain/inventory';
import {
  MAX_CONSUMPTION_FACTOR,
  MIN_CONSUMPTION_FACTOR,
} from '../../domain/inventory/consumption-factor';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth/auth.guard';
import { AdminGuard, StaffGuard } from '../guards/role.guard';
import { UserId, UserRole } from '../auth/user.decorator';

class ToggleIngredientProcurementEnabledDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsBoolean()
  confirmForce?: boolean;
}

class ToggleIngredientInventoryTrackedDto {
  @IsBoolean()
  tracked!: boolean;
}

class UpdateIngredientSafetyStockDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  safetyStock!: number;
}

class ToggleIngredientRetailEnabledDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsBoolean()
  confirmForce?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.0001)
  pricePerPurchaseUnit?: number;

  @IsOptional()
  @IsIn(['POWDER', 'TABLET', 'CAPSULE'])
  physicalForm?: 'POWDER' | 'TABLET' | 'CAPSULE';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(120)
  shelfLifeMonths?: number;
}

class InternalUseBatchItemDto {
  @IsString()
  @IsNotEmpty()
  ingredientId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  quantity!: number;

  @IsOptional()
  @IsString()
  note?: string;
}

class CreateInternalUseBatchBodyDto {
  @IsString()
  @IsNotEmpty()
  clientRequestId!: string;

  @IsOptional()
  @IsString()
  packagingUnitId?: string;

  @IsOptional()
  @IsIn(['INTERNAL_USE', 'EXPIRED', 'DAMAGED', 'OTHER'])
  category?: InventoryAdjustmentCategory;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InternalUseBatchItemDto)
  items!: InternalUseBatchItemDto[];
}

class ConfirmStocktakeLineFactorBodyDto {
  @IsIn(['APPLY', 'DISMISS'])
  action!: 'APPLY' | 'DISMISS';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(MIN_CONSUMPTION_FACTOR)
  @Max(MAX_CONSUMPTION_FACTOR)
  factor?: number;
}

@ApiTags('Staff Inventory')
@Controller('api/v1/staff/inventory')
@UseGuards(AuthGuard, StaffGuard)
@ApiSecurity('bearer')
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class StaffInventoryController {
  constructor(
    private readonly purchasingService: PurchasingService,
    private readonly inventoryService: InventoryService,
    private readonly inventoryHomeService: InventoryHomeService,
    private readonly ingredientLabelService: IngredientLabelService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: '获取员工端库存总览与补货建议' })
  @ApiQuery({
    name: 'keyword',
    required: false,
    type: String,
    description: '按原料名称/采购渠道/规格搜索',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    type: String,
    enum: ['FOOD', 'SUPPLEMENT', 'PACKAGING'],
    description: '按原料类型筛选',
  })
  @ApiQuery({
    name: 'onlyNeedsReplenishment',
    required: false,
    type: Boolean,
    description: '仅返回需要补货的原料',
  })
  async getOverview(
    @Query('keyword') keyword?: string,
    @Query('type') type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING',
    @Query('onlyNeedsReplenishment') onlyNeedsReplenishment?: string,
  ): Promise<ApiResponseDto<any[]>> {
    const inventory =
      await this.purchasingService.getStockReplenishmentIngredients({
        includeDaily: true,
        keyword,
        type,
        onlyNeedsReplenishment:
          onlyNeedsReplenishment === 'true' || onlyNeedsReplenishment === '1',
      });

    return ApiResponseDto.success(inventory);
  }

  @Get('home')
  @ApiOperation({ summary: '员工端库存首页（余额、缺什么、最近一笔、上次盘点）' })
  async getHome(): Promise<ApiResponseDto<any>> {
    const home = await this.inventoryHomeService.getHome();
    return ApiResponseDto.success(home);
  }

  @Get('ledger')
  @ApiOperation({ summary: '获取库存流水' })
  @ApiQuery({
    name: 'ingredientId',
    required: false,
    type: String,
    description: '按原料筛选流水',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: '返回条数，默认 50，最大 200',
  })
  async getLedger(
    @Query('ingredientId') ingredientId?: string,
    @Query('limit') limit?: string,
  ): Promise<ApiResponseDto<any[]>> {
    const ledger = await this.inventoryService.listLedgerEntries({
      ingredientId,
      limit: limit ? Number(limit) : undefined,
    });

    return ApiResponseDto.success(ledger);
  }

  @Get('stocktakes')
  @ApiOperation({ summary: '获取盘点记录列表' })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: '返回条数，默认 20，最大 50',
  })
  async getStocktakes(
    @Query('limit') limit?: string,
  ): Promise<ApiResponseDto<any[]>> {
    const stocktakes = await this.inventoryService.listStocktakesForStaff(
      limit ? Number(limit) : undefined,
    );

    return ApiResponseDto.success(stocktakes);
  }

  @Post('adjustments')
  @ApiOperation({ summary: '记一笔：报废 / 内部领用' })
  async createAdjustment(
    @Body()
    body: {
      ingredientId: string;
      quantity: number;
      category: InventoryAdjustmentCategory;
      note?: string;
    },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const labels: Record<string, string> = {
      INTERNAL_USE: '自用',
      EXPIRED: '过期',
      DAMAGED: '废料',
      OTHER: '其它',
    };
    const allowedCategories = [
      InventoryAdjustmentCategory.INTERNAL_USE,
      InventoryAdjustmentCategory.EXPIRED,
      InventoryAdjustmentCategory.DAMAGED,
      InventoryAdjustmentCategory.OTHER,
    ];
    if (!allowedCategories.includes(body.category)) {
      throw new BadRequestException('分类不对');
    }
    const quantity = Math.abs(Number(body.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestException('数量必须大于 0');
    }
    const adjustment = await this.inventoryService.createManualAdjustment(
      {
        ingredientId: body.ingredientId,
        adjustmentMode: InventoryAdjustmentMode.DELTA,
        quantity: -quantity,
        reason: labels[body.category] || '其他',
        note: body.note,
        category: body.category,
      },
      userId,
    );
    return ApiResponseDto.success(adjustment, '已记账');
  }

  @Get('adjustments')
  @ApiOperation({ summary: '员工端：领用/报废记录' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({
    name: 'pending',
    required: false,
    type: Boolean,
    description: '只看待复核',
  })
  @ApiQuery({
    name: 'category',
    required: false,
    type: String,
    enum: ['INTERNAL_USE', 'EXPIRED', 'DAMAGED', 'OTHER'],
  })
  async getAdjustments(
    @Query('limit') limit?: string,
    @Query('pending') pending?: string,
    @Query('category') category?: string,
  ): Promise<ApiResponseDto<any>> {
    const rows = await this.inventoryService.listAdjustments({
      limit: limit ? Number(limit) : 50,
      pending: pending === 'true' || pending === '1',
      category,
      excludeReversed: true,
    });
    return ApiResponseDto.success(rows);
  }

  @Post('adjustments/:id/undo')
  @ApiOperation({ summary: '撤销当天领用登记并回补库存' })
  async undoAdjustment(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.inventoryService.undoAdjustment(
      id,
      userId,
      role === 'ADMIN',
    );
    return ApiResponseDto.success(result, '已撤销并回补库存');
  }

  @Get('stocktakes/draft')
  @ApiOperation({ summary: '获取当前盘点草稿（没有则 204）' })
  async getDraftStocktake(
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.inventoryService.getDraftStocktake(userId);
    return ApiResponseDto.success(draft);
  }

  @Post('stocktakes')
  @ApiOperation({ summary: '开始盘点（开单即锁账面）' })
  async startStocktake(
    @Body() body: { note?: string; type?: 'OPENING' | 'ROUTINE' },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const stocktake = await this.inventoryService.startStocktake({
      userId,
      note: body?.note ?? null,
      type: body?.type === 'OPENING' ? 'OPENING' : 'ROUTINE',
    });
    return ApiResponseDto.success(stocktake, '盘点已开始');
  }

  @Get('stocktakes/:id')
  @ApiOperation({ summary: '查看盘点（草稿盲盘）' })
  async getStocktake(
    @Param('id') id: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const stocktake = await this.inventoryService.getStocktakeForStaff(
      id,
      userId,
    );
    return ApiResponseDto.success(stocktake);
  }

  @Delete('stocktakes/:id')
  @ApiOperation({ summary: '取消盘点草稿' })
  async cancelStocktake(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    await this.inventoryService.cancelStocktakeDraft(
      id,
      userId,
      role === 'ADMIN',
    );
    return ApiResponseDto.success({ cancelled: true }, '草稿已取消');
  }

  @Patch('stocktakes/:id/lines')
  @ApiOperation({ summary: '保存盘点草稿' })
  async saveStocktakeLines(
    @Param('id') id: string,
    @Body()
    body: {
      lines?: Array<{
        ingredientId: string;
        countedQuantityG: number | null;
        confirmed?: boolean;
      }>;
      portions?: Array<{
        id: string;
        countedQuantityG?: number | null;
        locationLabel?: string | null;
        confirmed?: boolean;
        remove?: boolean;
      }>;
      newPortions?: Array<{
        lineId: string;
        procurementSkuId?: string | null;
        locationLabel?: string | null;
      }>;
    },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const stocktake = await this.inventoryService.saveStocktakeLines(
      id,
      {
        lines: body?.lines ?? [],
        portions: body?.portions ?? [],
        newPortions: body?.newPortions ?? [],
      },
      userId,
    );
    return ApiResponseDto.success(stocktake, '已保存');
  }

  @Patch('ingredients/:ingredientId/procurement-enabled')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员快捷切换原料「用于采购/生产」状态（盘点页用）' })
  async toggleIngredientProcurementEnabled(
    @Param('ingredientId') ingredientId: string,
    @Body() body: ToggleIngredientProcurementEnabledDto,
  ): Promise<ApiResponseDto<any>> {
    const result =
      await this.inventoryService.toggleIngredientProcurementEnabled(
        ingredientId,
        {
          enabled: body.enabled,
          confirmForce: Boolean(body.confirmForce),
        },
      );
    return ApiResponseDto.success(
      result,
      result.updated
        ? result.procurementEnabled
          ? '已开启用于采购/生产'
          : '已关闭用于采购/生产'
        : '请确认后再关闭',
    );
  }

  @Patch('ingredients/:ingredientId/inventory-tracked')
  @UseGuards(AdminGuard)
  @ApiOperation({
    summary: '管理员快捷切换原料「需入库 / 无需入库」状态（无需入库时自动清零残留库存）',
  })
  async toggleIngredientInventoryTracked(
    @Param('ingredientId') ingredientId: string,
    @Body() body: ToggleIngredientInventoryTrackedDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const result =
      await this.inventoryService.toggleIngredientInventoryTracked(
        ingredientId,
        { tracked: body.tracked },
        userId,
      );
    const message = result.inventoryTracked
      ? '已恢复为需入库'
      : Math.abs(result.clearedStockG) > 0.0001
        ? `已设为无需入库，已自动清零残留库存 ${result.clearedStockG}${result.stockUnitLabel}`
        : '已设为无需入库';
    return ApiResponseDto.success(result, message);
  }

  @Patch('ingredients/:ingredientId/safety-stock')
  @UseGuards(AdminGuard)
  @ApiOperation({
    summary: '管理员快捷编辑原料安全库存（库存列表页用）',
  })
  async updateIngredientSafetyStock(
    @Param('ingredientId') ingredientId: string,
    @Body() body: UpdateIngredientSafetyStockDto,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.inventoryService.updateIngredientSafetyStock(
      ingredientId,
      { safetyStock: body.safetyStock },
    );
    return ApiResponseDto.success(
      result,
      `安全库存已更新为 ${result.safetyStock}${result.stockUnitLabel}`,
    );
  }

  @Patch('ingredients/:ingredientId/retail-enabled')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员快捷切换补剂「商城在售」状态（盘点页用，支持补齐缺项）' })
  async toggleIngredientRetailEnabled(
    @Param('ingredientId') ingredientId: string,
    @Body() body: ToggleIngredientRetailEnabledDto,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.inventoryService.toggleIngredientRetailEnabled(
      ingredientId,
      {
        enabled: body.enabled,
        confirmForce: Boolean(body.confirmForce),
        pricePerPurchaseUnit: body.pricePerPurchaseUnit,
        physicalForm: body.physicalForm,
        shelfLifeMonths: body.shelfLifeMonths,
      },
    );
    return ApiResponseDto.success(
      result,
      result.updated
        ? result.supplementRetailEnabled
          ? '已开启商城在售'
          : '已关闭商城在售'
        : result.requiresMissingFields
          ? '请先补齐上架资料'
          : '请确认后再关闭',
    );
  }

  @Get('ingredients/:ingredientId/label-image')
  @ApiOperation({ summary: '生成盘点/库房原料 40×60mm 竖版找货标签图片（补剂含品牌 5 项 / 食材仅名称）' })
  @ApiQuery({
    name: 'expiryDate',
    required: false,
    type: String,
    description: '补剂瓶身到期日（选填，例如 2027-08 或 2027-08-31；留空打印手写横线）',
  })
  async getIngredientLabelImage(
    @Param('ingredientId') ingredientId: string,
    @Query('expiryDate') expiryDate?: string,
  ): Promise<ApiResponseDto<any>> {
    const payload = await this.inventoryService.getIngredientLabelPayload(
      ingredientId,
      expiryDate,
    );
    const imageBase64 = this.ingredientLabelService.generateLabelImage({
      ingredientName: payload.ingredientName,
      ingredientType: payload.ingredientType,
      brand: payload.brand,
      physicalForm: payload.physicalForm,
      specText: payload.specText,
      expiryDate: payload.expiryDate,
    });
    return ApiResponseDto.success({
      ingredientId: payload.ingredientId,
      ingredientName: payload.ingredientName,
      ingredientType: payload.ingredientType,
      brand: payload.brand,
      physicalFormLabel: formatPhysicalFormLabel(payload.physicalForm),
      specText: payload.specText,
      expiryDate: payload.expiryDate,
      widthMm: INGREDIENT_LABEL_LAYOUT.widthMm,
      heightMm: INGREDIENT_LABEL_LAYOUT.heightMm,
      imageBase64,
    });
  }

  @Get('stocktakes/:id/preview')
  @ApiOperation({ summary: '完成录入后的差异预览（不写库）' })
  async previewStocktake(
    @Param('id') id: string,
    @UserId() userId: string,
    @Query('confirmPartial') confirmPartial?: string,
  ): Promise<ApiResponseDto<any>> {
    const preview = await this.inventoryService.previewStocktake(id, userId, {
      confirmPartial: confirmPartial === 'true' || confirmPartial === '1',
    });
    return ApiResponseDto.success(preview);
  }

  @Get('quick-use-catalog')
  @ApiOperation({ summary: '获取顺手记领用可选原料目录与今日记录' })
  async getQuickUseCatalog(): Promise<ApiResponseDto<any>> {
    const catalog = await this.inventoryService.getQuickUseCatalog();
    return ApiResponseDto.success(catalog);
  }

  @Post('internal-use/batch')
  @ApiOperation({ summary: '批量记录领用登记（自用/废料/过期/其它，幂等防重、免审批）' })
  async createInternalUseBatch(
    @Body() body: CreateInternalUseBatchBodyDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.inventoryService.createInternalUseBatch(
      {
        clientRequestId: body.clientRequestId,
        packagingUnitId: body.packagingUnitId ?? null,
        category: body.category ?? InventoryAdjustmentCategory.INTERNAL_USE,
        reason: body.reason ?? null,
        items: body.items.map((item) => ({
          ingredientId: item.ingredientId,
          quantity: item.quantity,
          note: item.note ?? null,
        })),
      },
      userId,
    );
    return ApiResponseDto.success(result, '已完成领用登记');
  }

  @Get('packaging-units/:packagingUnitId/internal-use')
  @ApiOperation({ summary: '查询指定生产锅次关联的顺手自用记录' })
  async getPackagingUnitInternalUse(
    @Param('packagingUnitId') packagingUnitId: string,
  ): Promise<ApiResponseDto<any[]>> {
    const rows =
      await this.inventoryService.listInternalUseByPackagingUnit(
        packagingUnitId,
      );
    return ApiResponseDto.success(rows);
  }

  @Post('stocktakes/:id/submit')
  @ApiOperation({ summary: '提交盘点复核' })
  async submitStocktake(
    @Param('id') id: string,
    @Body() body: { note?: string },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const stocktake = await this.inventoryService.submitStocktake(
      id,
      userId,
      body?.note ?? null,
    );
    return ApiResponseDto.success(stocktake, '盘点已提交');
  }

  @Post('stocktakes/:id/lines/:lineId/confirm-factor')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '确认或忽略盘点结果中的大幅实耗系数变动' })
  async confirmStocktakeLineFactor(
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: ConfirmStocktakeLineFactorBodyDto,
  ): Promise<ApiResponseDto<any>> {
    const stocktake = await this.inventoryService.confirmStocktakeLineFactor(
      id,
      lineId,
      {
        action: body.action,
        factor: body.factor ?? null,
      },
    );
    return ApiResponseDto.success(
      stocktake,
      body.action === 'APPLY' ? '已采纳新实耗系数' : '已忽略本次系数变动',
    );
  }
}
