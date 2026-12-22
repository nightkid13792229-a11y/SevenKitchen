/**
 * Staff Purchasing Controller
 * 员工采购管理Controller（小程序端）
 * Phase 1: Purchasing Management Feature
 */

import { createHash } from 'crypto';
import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UsePipes,
  ValidationPipe,
  Logger,
  UseGuards,
  UseInterceptors,
  BadRequestException,
  Req,
  UploadedFile,
  UploadedFiles,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiSecurity,
  ApiConsumes,
} from '@nestjs/swagger';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { PurchasingService } from '../../application/purchasing/purchasing.service';
import type {
  GeneratePurchaseListDto,
  CreateStockPurchaseListDto,
  CompletePurchaseDto,
  MarkPurchaseItemNoPurchaseDto,
  AddPurchaseRecordDto,
  UpdatePurchaseRecordDto,
} from '../../application/purchasing/purchasing.service';
import { ReimbursementService } from '../../application/purchasing/reimbursement.service';
import type {
  SubmitReimbursementDto,
  PurchaseRecordPriceComparisonView,
} from '../../application/purchasing/reimbursement.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import {
  PurchaseListKind,
  PurchaseListStatus,
  ReimbursementStatus,
} from '../../domain/purchasing';
import { AuthGuard } from '../auth';
import { StaffGuard } from '../guards/role.guard';
import { UserId, UserRole } from '../auth/user.decorator';
import { Put, Delete, Patch } from '@nestjs/common';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { ProcurementSkuService } from '../../application/ingredient/procurement-sku.service';
import { ProcurementSkuDraftService } from '../../application/purchasing/procurement-sku-draft.service';
import { ProcurementSkuDraftNoticeException } from '../../application/purchasing/procurement-sku-draft.errors';
import { CreateStaffProcurementSkuDto } from '../dto/staff/procurement-sku-create.dto';
import {
  ConfirmOrderImportsDto,
  CreateOrderImportLineDto,
  ImportOrderScreenshotsDto,
  UpdateOrderImportDto,
  UpdateOrderImportLineDto,
} from '../dto/staff/purchase-order-import.dto';
import { PurchaseOrderImportService } from '../../application/purchasing/purchase-order-import.service';
import { ReplenishmentService } from '../../application/purchasing/replenishment.service';
import type { SaveReplenishmentRecordDto } from '../../application/purchasing/replenishment.service';
import type { UpdateReplenishmentRecordDto } from '../../application/purchasing/replenishment.service';

@ApiTags('Staff Purchasing')
@Controller('api/v1/staff/purchasing')
// 2026-11-01 补上 StaffGuard：AuthGuard 放行任何有效 JWT（含顾客），
// 而这里全是员工的写操作（建采购商品、传图、记采购记录），顾客不该能调。
@UseGuards(AuthGuard, StaffGuard)
@ApiSecurity('bearer')
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  }),
)
export class StaffPurchasingController {
  private readonly logger = new Logger(StaffPurchasingController.name);

  constructor(
    private readonly purchasingService: PurchasingService,
    private readonly reimbursementService: ReimbursementService,
    private readonly cosService: TencentCosService,
    private readonly procurementSkuService: ProcurementSkuService,
    private readonly procurementSkuDraftService: ProcurementSkuDraftService,
    private readonly purchaseOrderImportService: PurchaseOrderImportService,
    private readonly replenishmentService: ReplenishmentService,
  ) {}

  /**
   * ==========================================
   * 采购商品：员工在小程序里新增（2026-11-01）
   *
   * 老板的原话：商超换品了，员工在「添加采购记录」里找不到对应的采购 SKU，
   * 只能停下来找管理员。这四个接口就是为了让他当场加上、当场用。
   * ==========================================
   */

  @Post('upload-sku-screenshot')
  @ApiOperation({ summary: '上传商品详情页截图（用于识别并新增采购商品）' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file'))
  async uploadProcurementSkuScreenshot(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<ApiResponseDto<any>> {
    if (!file) {
      throw new BadRequestException('请选择文件');
    }

    const result = await this.cosService.uploadImage(
      file,
      file.originalname,
      'procurement-sku-screenshots',
    );

    return ApiResponseDto.success(result, '上传成功');
  }

  @Get('procurement-sku-form-options')
  @ApiOperation({ summary: '新增采购商品页的可选项（基准单位 + 允许的采购单位）' })
  async getProcurementSkuFormOptions(
    @Query('ingredientId') ingredientId: string,
  ): Promise<ApiResponseDto<any>> {
    if (!ingredientId) {
      throw new BadRequestException('缺少原料ID');
    }

    return ApiResponseDto.success(
      await this.procurementSkuService.getFormOptions(ingredientId),
    );
  }

  @Post('procurement-sku-draft')
  @ApiOperation({ summary: '从商品详情页截图识别采购商品（只出草稿，不落库）' })
  async draftProcurementSku(
    @Body() body: { imageUrl: string; ingredientId: string },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    if (!body?.imageUrl || !body?.ingredientId) {
      throw new BadRequestException('缺少截图地址或原料ID');
    }

    try {
      const draft = await this.procurementSkuDraftService.draftFromScreenshot({
        imageUrl: body.imageUrl,
        ingredientId: body.ingredientId,
        userId,
      });

      return ApiResponseDto.success({ draft, degraded: false });
    } catch (error) {
      // 「这张图不是商品详情页」「配额用完了」是**给员工看的说明**，必须原样抛出去：
      // 降级成含糊的"没认出来"会让他反复重传同一张图，或不知道为什么突然不能识别了。
      if (error instanceof ProcurementSkuDraftNoticeException) {
        throw error;
      }

      // 其余（模型超时、网络、解析失败）按老板定的 A2 降级为手填，绝不卡住员工
      this.logger.warn(
        `采购商品识别失败，降级为手填：${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return ApiResponseDto.success({ draft: null, degraded: true });
    }
  }

  @Get('ingredients/:ingredientId/procurement-skus')
  @ApiOperation({ summary: '某原料的全部采购商品（员工改行/加行时选商品）' })
  async listStaffProcurementSkus(
    @Param('ingredientId') ingredientId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.procurementSkuService.findByIngredientId(ingredientId),
    );
  }

  @Post('ingredients/:ingredientId/procurement-skus')
  @ApiOperation({ summary: '员工为某道食材新增采购商品（当场生效）' })
  async createStaffProcurementSku(
    @Param('ingredientId') ingredientId: string,
    @Body() dto: CreateStaffProcurementSkuDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.procurementSkuService.createFromStaff({
      ingredientId,
      createdById: userId,
      name: dto.name,
      purchaseChannel: dto.purchaseChannel,
      purchaseUnit: dto.purchaseUnit,
      packaging: dto.packaging,
      packCount: dto.packCount,
      netContentPerPack: dto.netContentPerPack,
      currentPurchasePrice: dto.currentPurchasePrice,
      brand: dto.brand,
      productModel: dto.productModel,
      sourceScreenshotUrl: dto.sourceScreenshotUrl,
      sourceImportId: dto.orderImportId,
    });

    return ApiResponseDto.success(result);
  }

  @Post('upload-order-screenshot')
  @ApiOperation({ summary: '上传订单截图（私有目录，用于 AI 识别）' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file'))
  async uploadOrderScreenshot(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<ApiResponseDto<any>> {
    if (!file) {
      throw new BadRequestException('请选择文件');
    }
    const result = await this.cosService.uploadImage(
      file,
      file.originalname,
      'purchase-order-screenshots',
    );
    return ApiResponseDto.success(result, '上传成功');
  }

  /**
   * ==========================================
   * 订单截图识别（2026-11-04 采购-报销 AI 接入）
   *
   * 一张图 = 一笔订单，最多 5 笔；识别只出草稿，确认后才生成采购记录。
   * ==========================================
   */

  @Post('lists/:id/order-imports')
  @ApiOperation({ summary: '上传订单截图并识别（每张图一笔订单）' })
  async importOrderScreenshots(
    @Param('id') purchaseListId: string,
    @Body() dto: ImportOrderScreenshotsDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const imports = await this.purchaseOrderImportService.importFromScreenshots({
      purchaseListId,
      userId,
      imageUrls: dto.imageUrls,
      imageKeys: dto.imageKeys,
    });
    return ApiResponseDto.success(imports);
  }

  @Get('lists/:id/order-imports')
  @ApiOperation({ summary: '查看采购清单的订单识别记录' })
  async listOrderImports(
    @Param('id') purchaseListId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.listByPurchaseList(purchaseListId),
    );
  }

  @Patch('order-imports/:id')
  @ApiOperation({ summary: '修正识别出的渠道/订单号/下单时间' })
  async updateOrderImport(
    @Param('id') id: string,
    @Body() dto: UpdateOrderImportDto,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.updateImport(id, dto),
    );
  }

  @Post('order-imports/:id/lines')
  @ApiOperation({ summary: '手动加一行（AI 漏识别/不可用时的兜底）' })
  async createOrderImportLine(
    @Param('id') importId: string,
    @Body() dto: CreateOrderImportLineDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.addLine(importId, dto, userId),
      '已添加',
    );
  }

  @Put('order-imports/:id/lines/:lineId')
  @ApiOperation({ summary: '修改识别出的一行（数量/单价/原料/个人）' })
  async updateOrderImportLine(
    @Param('id') importId: string,
    @Param('lineId') lineId: string,
    @Body() dto: UpdateOrderImportLineDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.updateLine({
        importId,
        lineId,
        userId,
        dto,
      }),
    );
  }

  @Post('order-imports/confirm')
  @ApiOperation({ summary: '确认识别结果并生成采购记录' })
  async confirmOrderImports(
    @Body() dto: ConfirmOrderImportsDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.confirm(dto.importIds, userId),
    );
  }

  @Delete('order-imports/:id/lines/:lineId')
  @ApiOperation({ summary: '删掉识别草稿里的一行' })
  async deleteOrderImportLine(
    @Param('id') importId: string,
    @Param('lineId') lineId: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.deleteLine(
        importId,
        lineId,
        userId,
      ),
      '已删除',
    );
  }

  @Delete('order-imports/:id')
  @ApiOperation({ summary: '放弃一条识别记录' })
  async discardOrderImport(
    @Param('id') id: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.purchaseOrderImportService.discard(id, userId),
    );
  }

  /**
   * ==========================================
   * 采购清单管理
   * ==========================================
   */

  @Get('preview')
  @ApiOperation({ summary: '预览采购需求（不创建采购清单，不改变订单状态）' })
  @ApiQuery({
    name: 'startDate',
    required: true,
    type: String,
    description: '目标日期 YYYY-MM-DD',
    example: '2026-01-10',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: '结束日期 YYYY-MM-DD（可选）',
    example: '2026-01-10',
  })
  @ApiResponse({
    status: 200,
    description: '预览成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            targetDateRange: {
              type: 'object',
              properties: {
                start: { type: 'string', example: '2026-01-10' },
                end: { type: 'string', example: '2026-01-10' },
              },
            },
            itemCount: { type: 'number', example: 15 },
            totalEstimatedCost: { type: 'number', example: 286.4 },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  ingredientId: { type: 'string' },
                  ingredientName: { type: 'string' },
                  quantityNeeded: { type: 'number' },
                  quantityUnit: { type: 'string' },
                  estimatedCost: { type: 'number' },
                  grossQuantityNeeded: {
                    type: 'number',
                    description: '订单原始需求量',
                  },
                  stockDeductedQuantity: {
                    type: 'number',
                    description: '库存抵扣量',
                  },
                  purchaseShortageQuantity: {
                    type: 'number',
                    description: '仍需采购量',
                  },
                  onHandQuantity: {
                    type: 'number',
                    description: '当前在库量',
                  },
                  allocatedQuantity: {
                    type: 'number',
                    description: '已分配量',
                  },
                  availableQuantity: {
                    type: 'number',
                    description: '可用库存量',
                  },
                  usesInventory: {
                    type: 'boolean',
                    description: '是否参与库存抵扣',
                  },
                  allocationRequired: {
                    type: 'boolean',
                    description: '是否会生成库存分配',
                  },
                  type: {
                    type: 'string',
                    enum: ['FOOD', 'SUPPLEMENT', 'PACKAGING'],
                  },
                  procurementSkuId: { type: 'string' },
                  procurementSkuName: { type: 'string' },
                  suggestedProductId: { type: 'string' },
                  suggestedProductName: { type: 'string' },
                  displayUnit: { type: 'string' },
                  preparationMethods: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                  purchaseChannel: { type: 'string' },
                  productModel: { type: 'string' },
                },
              },
            },
            affectedOrders: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  orderId: { type: 'string' },
                  targetProductionDate: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  })
  async previewPurchaseList(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate?: string,
  ) {
    this.logger.log(
      `Previewing purchase list for ${startDate} - ${endDate || startDate}`,
    );

    const preview = await this.purchasingService.previewPurchaseRequirements(
      startDate,
      endDate,
    );

    return ApiResponseDto.success(preview, '预览成功');
  }

  @Post('lists')
  @ApiOperation({ summary: '生成采购清单' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        startDate: {
          type: 'string',
          description: '目标日期 YYYY-MM-DD',
          example: '2026-01-10',
        },
        endDate: {
          type: 'string',
          description: '结束日期 YYYY-MM-DD（可选）',
          example: '2026-01-10',
        },
      },
      required: ['startDate'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '采购清单创建成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            targetDate: { type: 'string', format: 'date-time' },
            status: { type: 'string', enum: ['PENDING', 'COMPLETED'] },
            totalEstimatedCost: { type: 'number' },
            itemCount: { type: 'number' },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  ingredientId: { type: 'string' },
                  procurementSkuId: { type: 'string' },
                  procurementSkuName: { type: 'string' },
                  suggestedProductId: { type: 'string' },
                  suggestedProductName: { type: 'string' },
                  ingredientName: { type: 'string' },
                  quantityNeeded: { type: 'number' },
                  quantityUnit: { type: 'string' },
                  estimatedCost: { type: 'number' },
                  purchaseChannel: { type: 'string' },
                  productModel: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  })
  async generatePurchaseList(
    @Body() dto: GeneratePurchaseListDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Generating purchase list for ${dto.startDate} - ${dto.endDate || dto.startDate} by user ${userId}`,
    );

    const result = await this.purchasingService.generatePurchaseList(
      dto,
      userId,
    );
    const message = result.purchaseList
      ? '采购清单生成成功'
      : '库存已分配，本批订单无需采购';

    return ApiResponseDto.success(result, message);
  }

  @Get('stock-ingredients')
  @ApiOperation({ summary: '查询可补货原料列表' })
  @ApiQuery({
    name: 'keyword',
    required: false,
    type: String,
    description: '按原料名/采购渠道/型号搜索',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: ['FOOD', 'SUPPLEMENT', 'PACKAGING'],
    description: '原料类型筛选',
  })
  @ApiQuery({
    name: 'onlyNeedsReplenishment',
    required: false,
    type: Boolean,
    description: '是否只返回需要补货的原料',
  })
  @ApiResponse({
    status: 200,
    description: '可补货原料列表',
  })
  async getStockReplenishmentIngredients(
    @Query('keyword') keyword?: string,
    @Query('type') type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING',
    @Query('onlyNeedsReplenishment') onlyNeedsReplenishment?: string,
  ): Promise<ApiResponseDto<any>> {
    const ingredients =
      await this.purchasingService.getStockReplenishmentIngredients({
        keyword,
        type,
        onlyNeedsReplenishment: onlyNeedsReplenishment === 'true',
        includeDaily: true,
      });

    return ApiResponseDto.success(ingredients, '获取补货原料成功');
  }

  @Post('lists/stock')
  @ApiOperation({ summary: '创建库存补货采购单' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        targetDate: {
          type: 'string',
          description: '计划采购日期 YYYY-MM-DD',
          example: '2026-04-02',
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ingredientId: { type: 'string' },
              plannedQuantity: {
                type: 'number',
                description: '计划采购数量，按原料采购单位填写',
              },
              purchaseChannel: { type: 'string' },
              productModel: { type: 'string' },
              notes: { type: 'string' },
            },
            required: ['ingredientId', 'plannedQuantity'],
          },
        },
      },
      required: ['targetDate', 'items'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '库存补货采购单创建成功',
  })
  async createStockPurchaseList(
    @Body() dto: CreateStockPurchaseListDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Creating stock replenishment purchase list for ${dto.targetDate} by user ${userId}`,
    );

    const purchaseList = await this.purchasingService.createStockPurchaseList(
      dto,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '库存补货采购单创建成功');
  }

  @Post('replenishment/quick-manual')
  @ApiOperation({ summary: '备货提醒快捷手动录入（按渠道自动入库或记在途）' })
  async quickManualReplenishment(
    @Body()
    dto: {
      ingredientId: string;
      quantity: number;
      actualCost: number;
      channel: string;
      notes?: string;
    },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.replenishmentService.quickManualRecord(
      dto,
      userId,
    );

    return ApiResponseDto.success(
      result,
      result.arrived ? '采购记录已保存并入库' : '已记为快递在途',
    );
  }

  /**
   * 补货改版（2026-11-10）：开始记一笔。
   * 先建一条对用户不可见的草稿，识别成功后在保存时转正。
   */
  @Post('replenishment/drafts')
  @ApiOperation({ summary: '创建补货记录草稿（识别前）' })
  async createReplenishmentDraft(
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const draft = await this.replenishmentService.createDraft(userId);

    return ApiResponseDto.success({ id: draft.id }, '草稿已创建');
  }

  @Post('replenishment/:id/save')
  @ApiOperation({ summary: '保存补货记录（核对完成后）' })
  async saveReplenishmentRecord(
    @Param('id') id: string,
    @Body() dto: SaveReplenishmentRecordDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.replenishmentService.saveRecord(id, dto, userId);

    return ApiResponseDto.success(record, '补货记录已保存');
  }

  @Patch('replenishment/:id')
  @ApiOperation({ summary: '修改补货记录明细与金额（在途、未报销）' })
  async updateReplenishmentRecord(
    @Param('id') id: string,
    @Body() dto: UpdateReplenishmentRecordDto,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.replenishmentService.updateRecord(
      id,
      dto,
      userId,
      role,
    );

    return ApiResponseDto.success(record, '补货记录已更新');
  }

  @Get('replenishment/duplicate-order')
  @ApiOperation({ summary: '保存前查同一订单号是否已经记过' })
  async findDuplicateReplenishmentOrder(
    @Query('orderNo') orderNo: string,
    @Query('channel') channel?: string,
    @Query('excludeId') excludeId?: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.replenishmentService.findDuplicateOrder({
        orderNo,
        channel,
        excludeId,
      }),
    );
  }

  @Get('replenishment')
  @ApiOperation({ summary: '补货记录列表（到货/报销分开筛选）' })
  async listReplenishmentRecords(
    @Query('arrival') arrival?: 'IN_TRANSIT' | 'ARRIVED',
    @Query('claim') claim?: 'UNSUBMITTED' | 'SUBMITTED' | 'REIMBURSED',
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('includeVoided') includeVoided?: string,
    @Query('voidedOnly') voidedOnly?: string,
    @UserId() userId?: string,
    @UserRole() role?: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.replenishmentService.listRecords(
      {
        arrival,
        claim,
        page: page ? parseInt(page) : undefined,
        pageSize: pageSize ? parseInt(pageSize) : undefined,
        includeVoided: includeVoided === 'true',
        voidedOnly: voidedOnly === 'true',
      },
      userId ?? '',
      role ?? 'STAFF',
    );

    return ApiResponseDto.success(result, '获取补货记录成功');
  }

  @Get('replenishment/:id')
  @ApiOperation({ summary: '补货记录详情' })
  async getReplenishmentRecord(
    @Param('id') id: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.replenishmentService.getRecord(id);

    return ApiResponseDto.success(record, '获取补货记录成功');
  }

  @Post('replenishment/:id/arrive')
  @ApiOperation({ summary: '确认到货（整单入库）' })
  async confirmReplenishmentArrival(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.replenishmentService.confirmArrival(
      id,
      userId,
      role,
    );

    return ApiResponseDto.success(result, '已确认到货');
  }

  @Delete('replenishment/:id/items/:itemId')
  @ApiOperation({ summary: '删掉补货记录里的一项（在途、未报销）' })
  async deleteReplenishmentItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.replenishmentService.deleteRecordItem(
        id,
        itemId,
        userId,
        role,
      ),
      '已删除',
    );
  }

  @Post('replenishment/drafts/:id/manual-import')
  @ApiOperation({ summary: '给补货草稿建一条手填识别记录（AI 兜底）' })
  async createManualReplenishmentImport(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    return ApiResponseDto.success(
      await this.replenishmentService.createManualImport(id, userId, role),
      '可以手填了',
    );
  }

  @Post('replenishment/:id/unarrive')
  @ApiOperation({ summary: '撤销到货（退回在途）' })
  async revokeReplenishmentArrival(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.replenishmentService.revokeArrival(
      id,
      userId,
      role,
    );

    return ApiResponseDto.success(record, '已撤销到货');
  }

  @Post('replenishment/:id/void')
  @ApiOperation({ summary: '作废补货记录（取消/退款）' })
  async voidReplenishmentRecord(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.replenishmentService.voidRecord(
      id,
      userId,
      role,
    );

    return ApiResponseDto.success(record, '补货记录已作废');
  }

  @Get('lists')
  @ApiOperation({ summary: '查看采购清单列表' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['PENDING', 'COMPLETED'],
    description: '筛选状态',
  })
  @ApiQuery({
    name: 'startDate',
    required: false,
    type: String,
    description: '开始日期 YYYY-MM-DD',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: '结束日期 YYYY-MM-DD',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: '页码',
    example: 1,
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    description: '每页数量',
    example: 20,
  })
  @ApiQuery({
    name: 'excludeReimbursed',
    required: false,
    type: Boolean,
    description: '排除已关联报销单的采购清单',
  })
  @ApiQuery({
    name: 'kind',
    required: false,
    enum: ['ORDER_DEMAND', 'STOCK_REPLENISHMENT'],
    description: '采购单类型筛选',
  })
  @ApiResponse({
    status: 200,
    description: '采购清单列表',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            list: { type: 'array', items: { type: 'object' } },
            total: { type: 'number' },
          },
        },
      },
    },
  })
  async getPurchaseLists(
    @Query('status') status?: PurchaseListStatus,
    @Query('kind') kind?: PurchaseListKind,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('excludeReimbursed') excludeReimbursed?: string,
    @UserId() userId?: string,
    @UserRole() userRole?: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Fetching purchase lists with filters: status=${status}, userId=${userId}, role=${userRole}`,
    );

    // 2026-11-25 改成团队共享：采购清单不再按「谁建的」过滤。
    //
    // 老板的话：「我在小程序里生成的日采清单，员工看不到。」原来员工只看得到
    // 自己创建的单，于是老板先建了那天的日采清单之后，员工这一天的活全堵死：
    // 列表里没有这张单（点进去空的）、他自己点生成会被 409「该日期已存在待
    // 采购清单」拦住、要排产又被「请先完成采购任务」拦住。
    // 采购是团队一起干的活，所以清单（含补货记录）对管理员和员工一律可见。
    const result = await this.purchasingService.getPurchaseLists({
      status,
      kind,
      startDate,
      endDate,
      page: page ? parseInt(page) : 1,
      pageSize: pageSize ? parseInt(pageSize) : 20,
      excludeReimbursed: excludeReimbursed === 'true',
    });

    const counts = await this.purchaseOrderImportService.countByPurchaseLists(
      (result.list || []).map((item: any) => item.id),
    );
    for (const item of result.list || []) {
      item.orderImportCount = counts[item.id] ?? 0;
    }

    return ApiResponseDto.success(result, '获取采购清单列表成功');
  }

  @Get('lists/:id')
  @ApiOperation({ summary: '查看采购清单详情' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '采购清单详情',
  })
  async getPurchaseListDetail(
    @Param('id') id: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Fetching purchase list detail: ${id}`);

    const purchaseList = await this.purchasingService.getPurchaseListDetail(id);

    return ApiResponseDto.success(purchaseList, '获取采购清单详情成功');
  }

  @Post('lists/:id/orders')
  @ApiOperation({ summary: '追加订单到采购清单' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        orderIds: {
          type: 'array',
          items: { type: 'string' },
          description: '订单ID列表',
        },
      },
      required: ['orderIds'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '追加订单成功',
  })
  async addOrdersToList(
    @Param('id') id: string,
    @Body() dto: { orderIds: string[] },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Adding orders to purchase list ${id}`);

    const result = await this.purchasingService.addOrdersToPurchaseList(
      id,
      dto.orderIds,
      userId,
    );

    return ApiResponseDto.success(result, '追加订单成功');
  }

  @Delete('lists/:id/orders')
  @ApiOperation({ summary: '从采购清单剔除订单' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        orderIds: {
          type: 'array',
          items: { type: 'string' },
          description: '订单ID列表',
        },
      },
      required: ['orderIds'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '剔除订单成功',
  })
  async removeOrdersFromList(
    @Param('id') id: string,
    @Body() dto: { orderIds: string[] },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Removing orders from purchase list ${id}`);

    const result = await this.purchasingService.removeOrdersFromPurchaseList(
      id,
      dto.orderIds,
      userId,
    );

    return ApiResponseDto.success(result, '剔除订单成功');
  }

  @Post('lists/:id/items')
  @ApiOperation({ summary: '添加原料到采购清单' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string', description: '原料ID' },
        ingredientName: { type: 'string', description: '原料名称' },
        type: {
          type: 'string',
          enum: ['FOOD', 'SUPPLEMENT', 'PACKAGING'],
          description: '原料类型',
        },
        quantityNeeded: { type: 'number', description: '需求数量' },
        quantityUnit: { type: 'string', description: '数量单位' },
        estimatedCost: { type: 'number', description: '预估成本' },
        purchaseChannel: { type: 'string', description: '采购渠道' },
        productModel: { type: 'string', description: '产品型号' },
      },
      required: [
        'ingredientId',
        'ingredientName',
        'type',
        'quantityNeeded',
        'quantityUnit',
        'estimatedCost',
      ],
    },
  })
  @ApiResponse({
    status: 200,
    description: '添加原料成功',
  })
  async addManualItem(
    @Param('id') id: string,
    @Body()
    dto: {
      ingredientId: string;
      ingredientName: string;
      type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
      quantityNeeded: number;
      quantityUnit: string;
      estimatedCost: number;
      purchaseChannel?: string;
      productModel?: string;
    },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Adding manual item to purchase list ${id}`);

    const purchaseList = await this.purchasingService.addManualItem(
      id,
      dto,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '添加原料成功');
  }

  @Delete('lists/:id/items/:itemId')
  @ApiOperation({ summary: '从采购清单删除原料' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiParam({ name: 'itemId', description: '原料项ID' })
  @ApiResponse({
    status: 200,
    description: '删除原料成功',
  })
  async removeItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Removing item ${itemId} from purchase list ${id}`);

    const purchaseList = await this.purchasingService.removeItem(
      id,
      itemId,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '删除原料成功');
  }

  @Post('lists/:id/recalculate')
  @ApiOperation({ summary: '重新计算采购清单需求' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '重新计算成功',
  })
  async recalculatePurchaseList(
    @Param('id') id: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Recalculating purchase list ${id}`);

    const purchaseList = await this.purchasingService.recalculatePurchaseList(
      id,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '重新计算需求成功');
  }

  @Delete('lists/:id')
  @ApiOperation({ summary: '删除采购清单' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '删除采购清单成功',
  })
  async deletePurchaseList(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() userRole?: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Deleting purchase list ${id}`);

    const result = await this.purchasingService.deletePurchaseList(
      id,
      userId,
      userRole,
    );

    return ApiResponseDto.success(result, '删除采购清单成功');
  }

  @Get('lists/:id/check-date-changes')
  @ApiOperation({ summary: '检查采购清单中订单的制作日期变更' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '检查完成',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            hasChanges: { type: 'boolean', description: '是否有日期变更' },
            changedOrders: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  orderId: { type: 'string' },
                  originalDate: { type: 'string', description: '原始日期' },
                  currentDate: { type: 'string', description: '当前日期' },
                },
              },
            },
          },
        },
      },
    },
  })
  async checkDateChanges(
    @Param('id') id: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Checking date changes for purchase list ${id}`);

    const result = await this.purchasingService.checkOrderDateChanges(id);

    return ApiResponseDto.success(result, '检查完成');
  }

  @Post('lists/:id/complete')
  @ApiOperation({ summary: '确认采购完成' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        actualCosts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string' },
              actualCost: { type: 'number' },
            },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: '采购完成确认成功',
  })
  async completePurchase(
    @Param('id') id: string,
    @Body() dto: CompletePurchaseDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Completing purchase list: ${id}`);

    const purchaseList = await this.purchasingService.completePurchase(
      id,
      dto,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '采购完成确认成功');
  }

  @Post('lists/:id/reopen')
  @ApiOperation({ summary: '撤回采购完成' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '撤回完成成功',
  })
  async reopenPurchaseList(
    @Param('id') id: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Reopening purchase list: ${id}`);

    const purchaseList = await this.purchasingService.reopenPurchaseList(
      id,
      userId,
    );

    return ApiResponseDto.success(purchaseList, '撤回完成成功');
  }

  @Post('lists/:id/items/batch-no-purchase')
  @ApiOperation({ summary: '其余待采购原料一键标记无需采购' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  async batchMarkRemainingItemsNoPurchase(
    @Param('id') id: string,
    @Body() dto: MarkPurchaseItemNoPurchaseDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    const result =
      await this.purchasingService.batchMarkRemainingItemsNoPurchase(
        id,
        dto,
        userId,
      );

    return ApiResponseDto.success(
      result,
      result.markedCount > 0
        ? `已将剩余 ${result.markedCount} 项待采购原料标为无需采购`
        : '当前没有需要标记的待采购原料',
    );
  }

  @Post('lists/:id/items/:itemId/no-purchase')
  @ApiOperation({ summary: '标记采购明细无需采购' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiParam({ name: 'itemId', description: '采购明细ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '无需采购原因（选填）' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: '标记无需采购成功',
  })
  async markPurchaseItemNoPurchase(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: MarkPurchaseItemNoPurchaseDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Marking purchase item ${itemId} as no purchase needed`);

    const purchaseList =
      await this.purchasingService.markPurchaseItemNoPurchase(
        id,
        itemId,
        dto,
        userId,
      );

    return ApiResponseDto.success(purchaseList, '标记无需采购成功');
  }

  @Delete('lists/:id/items/:itemId/no-purchase')
  @ApiOperation({ summary: '取消采购明细无需采购标记' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiParam({ name: 'itemId', description: '采购明细ID' })
  @ApiResponse({
    status: 200,
    description: '取消无需采购标记成功',
  })
  async clearPurchaseItemNoPurchase(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Clearing no purchase marker on purchase item ${itemId}`);

    const purchaseList =
      await this.purchasingService.clearPurchaseItemNoPurchase(id, itemId);

    return ApiResponseDto.success(purchaseList, '取消无需采购标记成功');
  }

  /**
   * ==========================================
   * 采购记录管理
   * ==========================================
   */

  @Post('lists/:id/start')
  @ApiOperation({ summary: '开始采购' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '开始采购成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            status: { type: 'string' },
            startedAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  })
  async startPurchase(@Param('id') id: string): Promise<ApiResponseDto<any>> {
    this.logger.log(`Starting purchase list: ${id}`);

    const purchaseList = await this.purchasingService.startPurchase(id);

    return ApiResponseDto.success(purchaseList, '开始采购成功');
  }

  @Post('lists/:id/records')
  @ApiOperation({ summary: '添加采购记录' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        purchaseItemId: { type: 'string', description: '采购项目ID' },
        ingredientId: { type: 'string', description: '原料ID' },
        ingredientName: { type: 'string', description: '原料名称' },
        procurementSkuId: {
          type: 'string',
          description: '生产/采购SKU ID',
        },
        purchaseChannel: { type: 'string', description: '采购渠道' },
        actualQuantity: {
          type: 'number',
          description: '兼容旧流程：按采购单位录入的实际采购数量（支持小数）',
        },
        actualPackageCount: {
          type: 'number',
          description: '推荐新流程：本次实际买了几件',
        },
        actualPackageSize: {
          type: 'number',
          description: '推荐新流程：单件规格数值，如 1000',
        },
        actualPackageUnit: {
          type: 'string',
          description: '推荐新流程：单件规格单位，如 g / kg / ml / L / 个',
        },
        actualCost: { type: 'number', description: '实际采购金额（元）' },
        productModel: { type: 'string', description: '产品型号（选填）' },
        notes: { type: 'string', description: '备注信息（选填）' },
      },
      required: [
        'purchaseItemId',
        'procurementSkuId',
        'purchaseChannel',
        'actualCost',
      ],
    },
  })
  @ApiResponse({
    status: 200,
    description: '采购记录添加成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            purchaseListId: { type: 'string' },
            procurementSkuId: { type: 'string' },
            procurementSkuName: { type: 'string' },
            ingredientName: { type: 'string' },
            purchaseChannel: { type: 'string' },
            actualQuantity: { type: 'number' },
            actualPackageCount: { type: 'number' },
            actualPackageSize: { type: 'number' },
            actualPackageUnit: { type: 'string' },
            actualBaseQuantity: { type: 'number' },
            actualBaseUnit: { type: 'string' },
            actualCost: { type: 'number' },
          },
        },
      },
    },
  })
  async addPurchaseRecord(
    @Param('id') id: string,
    @Body() dto: AddPurchaseRecordDto,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Adding purchase record to purchase list: ${id}`);

    const record = await this.purchasingService.addPurchaseRecord(id, dto);

    return ApiResponseDto.success(record, '采购记录添加成功');
  }

  @Get('lists/:id/records')
  @ApiOperation({ summary: '查询采购记录列表' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiResponse({
    status: 200,
    description: '采购记录列表',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              purchaseListId: { type: 'string' },
              procurementSkuId: { type: 'string' },
              procurementSkuName: { type: 'string' },
              ingredientName: { type: 'string' },
              purchaseChannel: { type: 'string' },
              actualQuantity: { type: 'number' },
              actualPackageCount: { type: 'number' },
              actualPackageSize: { type: 'number' },
              actualPackageUnit: { type: 'string' },
              actualBaseQuantity: { type: 'number' },
              actualBaseUnit: { type: 'string' },
              actualCost: { type: 'number' },
              productModel: { type: 'string' },
              notes: { type: 'string' },
              purchasedAt: { type: 'string', format: 'date-time' },
              procurementSkuStockBaseQuantity: {
                type: 'number',
                nullable: true,
              },
              procurementSkuStockBaseUnit: {
                type: 'string',
                nullable: true,
              },
              procurementSkuHasStockLedger: { type: 'boolean' },
            },
          },
        },
      },
    },
  })
  async getPurchaseRecords(
    @Param('id') id: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Fetching purchase records for purchase list: ${id}`);

    const records = await this.purchasingService.getPurchaseRecords(id);
    const sources =
      await this.purchaseOrderImportService.getRecordSources(id);
    for (const record of records as any[]) {
      const source = sources.get(record.id);
      record.sourceImportId = source?.sourceImportId ?? null;
    }

    return ApiResponseDto.success(records, '获取采购记录列表成功');
  }

  @Get('purchase-records/:recordId/price-comparison')
  @ApiOperation({
    summary: '采购记录价格对比（同原料其他商品 / 同商品历史，各最近 5 条）',
  })
  @ApiParam({ name: 'recordId', description: '采购记录ID' })
  @ApiResponse({
    status: 200,
    description: '价格对比',
  })
  async getPurchaseRecordPriceComparison(
    @Param('recordId') recordId: string,
    @UserId() userId: string,
    @UserRole() userRole: string,
  ): Promise<ApiResponseDto<PurchaseRecordPriceComparisonView>> {
    const result =
      await this.reimbursementService.getPurchaseRecordPriceComparison(
        recordId,
        {
          requesterId: userId,
          isAdmin: userRole === 'ADMIN',
        },
      );

    return ApiResponseDto.success(result, '获取价格对比成功');
  }

  @Put('lists/:id/records/:recordId')
  @ApiOperation({ summary: '更新采购记录' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiParam({ name: 'recordId', description: '采购记录ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        procurementSkuId: {
          type: 'string',
          description: '生产/采购SKU ID',
        },
        purchaseChannel: { type: 'string', description: '采购渠道' },
        actualQuantity: {
          type: 'number',
          description: '兼容旧流程：按采购单位录入的实际采购数量（支持小数）',
        },
        actualPackageCount: { type: 'number', description: '本次实际买了几件' },
        actualPackageSize: { type: 'number', description: '单件规格数值' },
        actualPackageUnit: {
          type: 'string',
          description: '单件规格单位，如 g / kg / ml / L / 个',
        },
        actualCost: { type: 'number', description: '实际采购金额（元）' },
        productModel: { type: 'string', description: '产品型号' },
        notes: { type: 'string', description: '备注信息' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: '采购记录更新成功',
  })
  async updatePurchaseRecord(
    @Param('recordId') recordId: string,
    @Body() dto: UpdatePurchaseRecordDto,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Updating purchase record: ${recordId}`);

    const record = await this.purchasingService.updatePurchaseRecord(
      recordId,
      dto,
    );

    return ApiResponseDto.success(record, '采购记录更新成功');
  }

  @Delete('lists/:id/records/:recordId')
  @ApiOperation({ summary: '删除采购记录' })
  @ApiParam({ name: 'id', description: '采购清单ID' })
  @ApiParam({ name: 'recordId', description: '采购记录ID' })
  @ApiResponse({
    status: 200,
    description: '采购记录删除成功',
  })
  async deletePurchaseRecord(
    @Param('recordId') recordId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Deleting purchase record: ${recordId}`);

    await this.purchasingService.deletePurchaseRecord(recordId);

    return ApiResponseDto.success(null, '采购记录删除成功');
  }

  /**
   * ==========================================
   * 报销单管理
   * ==========================================
   */

  @Post('upload-receipt-photo')
  @ApiOperation({ summary: '上传报销转账/支付记录照片' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: '上传成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              example:
                'https://img.sevenkitchen.cloud/reimbursement-receipts/xxx.jpg',
            },
            key: { type: 'string', example: 'reimbursement-receipts/xxx.jpg' },
          },
        },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  async uploadReceiptPhoto(
    @Req() req: any,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<ApiResponseDto<any>> {
    if (!file) {
      throw new BadRequestException('请选择文件');
    }

    this.logger.log(
      `Uploading reimbursement receipt photo: ${file.originalname}, size: ${file.size}`,
    );

    try {
      const result = await this.cosService.uploadImage(
        file,
        file.originalname,
        'reimbursement-receipts',
      );
      const hash = file.buffer
        ? createHash('sha256').update(file.buffer).digest('hex')
        : undefined;
      return ApiResponseDto.success({ ...result, hash }, '上传成功');
    } catch (error) {
      this.logger.error('Failed to upload reimbursement receipt photo:', error);
      throw new BadRequestException('上传失败，请重试');
    }
  }

  @Delete('reimbursement-receipts')
  @ApiOperation({ summary: '删除报销发票照片' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'COS文件Key',
          example: 'reimbursement-receipts/1234567890-abc123.jpg',
        },
      },
      required: ['key'],
    },
  })
  async deleteReceiptPhoto(
    @Body() dto: { key: string },
  ): Promise<ApiResponseDto<any>> {
    if (!dto.key) {
      throw new BadRequestException('缺少文件Key');
    }
    // 只允许删公开报销凭证目录，防止把别的私有对象（如订单截图）当 key 删掉。
    if (!dto.key.startsWith('reimbursement-receipts/')) {
      throw new BadRequestException('无效的文件Key');
    }

    this.logger.log(`Deleting reimbursement receipt photo: ${dto.key}`);

    try {
      await this.cosService.deleteImage(dto.key);
      return ApiResponseDto.success(null, '删除成功');
    } catch (error) {
      this.logger.error('Failed to delete reimbursement receipt photo:', error);
      throw new BadRequestException('删除失败，请重试');
    }
  }

  @Post('reimbursements')
  @ApiOperation({ summary: '提交报销申请' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        purchaseListIds: {
          type: 'array',
          items: { type: 'string' },
          description: '采购清单ID列表（可选）',
        },
        receiptUrls: {
          type: 'array',
          items: { type: 'string' },
          description: '发票照片URL列表',
        },
        totalActualCost: {
          type: 'number',
          description: '实际采购总额',
        },
        platformShippingFee: {
          type: 'number',
          description: '平台运费（可选）',
          example: 10.0,
        },
        platformPackagingFee: {
          type: 'number',
          description: '平台打包费（可选）',
          example: 5.0,
        },
        customFees: {
          type: 'array',
          description: '行政杂费/其它费用明细（可选）',
          items: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: ['RENT', 'UTILITIES', 'TOOLS', 'SUNDRIES', 'PAYROLL', 'OTHER'],
                example: 'RENT',
              },
              description: { type: 'string', example: '2026年4月房租' },
              amount: { type: 'number', example: 30.0 },
            },
          },
        },
      },
      required: ['receiptUrls', 'totalActualCost'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '报销申请提交成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            claimNumber: { type: 'string', example: 'BX20260110001' },
            status: {
              type: 'string',
              enum: [
                'PENDING_REVIEW',
                'REIMBURSED',
                'REJECTED',
                'REQUIRES_RESUBMIT',
              ],
            },
            totalActualCost: { type: 'number' },
            totalEstimatedCost: { type: 'number' },
            submittedAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  })
  async submitReimbursement(
    @Body() dto: SubmitReimbursementDto,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Submitting reimbursement for ${(dto.purchaseListIds || []).length} purchase lists by user ${userId}`,
    );

    const reimbursement = await this.reimbursementService.submitReimbursement(
      dto,
      userId,
    );

    return ApiResponseDto.success(reimbursement, '报销申请提交成功');
  }

  @Post('reimbursements/offline')
  @ApiOperation({ summary: '提交线下现买一站式报销（审核通过后同步入库）' })
  async submitOfflineReimbursement(
    @Body() dto: any,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `User ${userId} submitting offline reimbursement: items=${dto?.items?.length || 0}`,
    );

    const reimbursement =
      await this.reimbursementService.submitOfflineReimbursement(dto, userId);

    return ApiResponseDto.success(reimbursement, '线下报销已提交，待管理员审核');
  }

  @Post('reimbursements/:id/resubmit-offline')
  @ApiOperation({ summary: '修改并重新提交线下现买报销单' })
  async resubmitOfflineReimbursement(
    @Param('id') id: string,
    @Body() dto: any,
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`User ${userId} resubmitting offline reimbursement ${id}`);

    const reimbursement =
      await this.reimbursementService.resubmitOfflineReimbursement(
        id,
        dto,
        userId,
        role === 'ADMIN',
      );

    return ApiResponseDto.success(reimbursement, '修改已重新提交，待管理员审核');
  }

  @Get('reimbursements')
  @ApiOperation({ summary: '查看报销申请列表（管理员支持 待我审核/全部/我的 视角）' })
  @ApiQuery({
    name: 'scope',
    required: false,
    enum: ['PENDING_ALL', 'ALL', 'MINE'],
    description: '管理员筛选视角：PENDING_ALL 待我审核 / ALL 全部 / MINE 我的',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: [
      'PENDING_REVIEW',
      'REIMBURSED',
      'REJECTED',
      'REQUIRES_RESUBMIT',
      'REJECTED_ALL',
    ],
    description: '筛选状态（REJECTED_ALL 合并已驳回与需重新提交）',
  })
  @ApiQuery({
    name: 'sceneType',
    required: false,
    enum: ['OFFLINE', 'PURCHASE', 'OPERATING'],
    description: '筛选报销场景类型',
  })
  @ApiQuery({
    name: 'keyword',
    required: false,
    type: String,
    description: '搜索单号、备注、提交人或商品名称',
  })
  @ApiQuery({
    name: 'startDate',
    required: false,
    type: String,
    description: '开始日期 YYYY-MM-DD',
  })
  @ApiQuery({
    name: 'endDate',
    required: false,
    type: String,
    description: '结束日期 YYYY-MM-DD',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: '页码',
    example: 1,
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    description: '每页数量',
    example: 20,
  })
  @ApiResponse({
    status: 200,
    description: '报销申请列表',
  })
  async getMyReimbursements(
    @Query('status') status?: string,
    @Query('scope') scope?: 'PENDING_ALL' | 'ALL' | 'MINE',
    @Query('sceneType') sceneType?: 'OFFLINE' | 'PURCHASE' | 'OPERATING',
    @Query('keyword') keyword?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @UserId() userId?: string,
    @UserRole() role?: string,
  ): Promise<ApiResponseDto<any>> {
    const isAdmin = role === 'ADMIN';
    let effectiveStatus: ReimbursementStatus | undefined = status as
      | ReimbursementStatus
      | undefined;
    let effectiveStatuses: ReimbursementStatus[] | undefined;
    let submittedById: string | undefined = isAdmin ? undefined : userId;

    if (isAdmin && scope === 'PENDING_ALL') {
      effectiveStatus = ReimbursementStatus.PENDING_REVIEW;
      effectiveStatuses = undefined;
      submittedById = undefined;
    } else {
      if (isAdmin && scope === 'MINE') {
        submittedById = userId;
      }
      if (status === 'REJECTED_ALL') {
        effectiveStatus = undefined;
        effectiveStatuses = [
          ReimbursementStatus.REJECTED,
          ReimbursementStatus.REQUIRES_RESUBMIT,
        ];
      }
    }

    const validSceneType =
      sceneType === 'OFFLINE' ||
      sceneType === 'PURCHASE' ||
      sceneType === 'OPERATING'
        ? sceneType
        : undefined;

    const result = await this.reimbursementService.getReimbursements({
      status: effectiveStatus,
      statuses: effectiveStatuses,
      sceneType: validSceneType,
      keyword,
      submittedById,
      startDate,
      endDate,
      page: page ? parseInt(page) : 1,
      pageSize: pageSize ? parseInt(pageSize) : 20,
    });

    return ApiResponseDto.success(result, '获取报销申请列表成功');
  }

  @Get('reimbursements/:id')
  @ApiOperation({ summary: '查看报销单详情' })
  @ApiParam({ name: 'id', description: '报销单ID' })
  @ApiResponse({
    status: 200,
    description: '报销单详情',
  })
  async getReimbursementDetail(
    @Param('id') id: string,
    @UserId() userId: string,
    @UserRole() userRole: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Fetching reimbursement detail: ${id}`);

    const reimbursement = await this.reimbursementService.getReimbursementDetail(
      id,
      { requesterId: userId, isAdmin: userRole === 'ADMIN' },
    );

    return ApiResponseDto.success(reimbursement, '获取报销单详情成功');
  }

  @Delete('reimbursements/:id')
  @ApiOperation({ summary: '删除报销单' })
  @ApiParam({ name: 'id', description: '报销单ID' })
  @ApiResponse({
    status: 200,
    description: '删除成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
      },
    },
  })
  async deleteReimbursement(
    @Param('id') id: string,
    @UserId() userId: string,
  ): Promise<ApiResponseDto<null>> {
    this.logger.log(`Deleting reimbursement: ${id} by user ${userId}`);

    await this.reimbursementService.deleteReimbursement(id, userId, false);

    return ApiResponseDto.success(null, '删除成功');
  }

  @Post('reimbursements/:id/resubmit')
  @ApiOperation({ summary: '重新提交被驳回的报销单' })
  @ApiParam({ name: 'id', description: '报销单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        purchaseListIds: {
          type: 'array',
          items: { type: 'string' },
          description: '采购清单ID列表',
        },
        receiptUrls: {
          type: 'array',
          items: { type: 'string' },
          description: '发票照片URL列表',
        },
        totalActualCost: {
          type: 'number',
          description: '实际采购总额',
        },
        platformShippingFee: {
          type: 'number',
          description: '平台运费（可选）',
          example: 10.0,
        },
        platformPackagingFee: {
          type: 'number',
          description: '平台打包费（可选）',
          example: 5.0,
        },
        customFees: {
          type: 'array',
          description: '行政杂费/其它费用明细（可选）',
          items: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: ['RENT', 'UTILITIES', 'TOOLS', 'SUNDRIES', 'PAYROLL', 'OTHER'],
                example: 'UTILITIES',
              },
              description: { type: 'string', example: '3月水电费' },
              amount: { type: 'number', example: 30.0 },
            },
          },
        },
      },
      required: ['receiptUrls', 'totalActualCost'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '报销单重新提交成功',
  })
  async resubmitReimbursement(
    @Param('id') id: string,
    @Body() dto: SubmitReimbursementDto,
    @UserId() userId?: string,
    @UserRole() role?: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(`Resubmitting reimbursement: ${id}`);

    const reimbursement = await this.reimbursementService.resubmitReimbursement(
      id,
      dto,
      userId,
      role === 'ADMIN',
    );

    return ApiResponseDto.success(reimbursement, '报销单重新提交成功');
  }

  @Post('reimbursements/:id/receipts')
  @ApiOperation({ summary: '追加支付凭证（发票照片）' })
  @ApiParam({ name: 'id', description: '报销单ID' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({
    status: 200,
    description: '上传成功',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            receiptUrls: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  })
  @UseInterceptors(FilesInterceptor('files', 10))
  async appendReceiptUrls(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Appending receipt URLs for reimbursement: ${id} by user ${userId}`,
    );

    if (!files || files.length === 0) {
      throw new BadRequestException('请至少上传一张图片');
    }

    // Validate file size (10MB max per file)
    const maxSize = 10 * 1024 * 1024;
    for (const file of files) {
      if (file.size > maxSize) {
        throw new BadRequestException('文件大小不能超过10MB');
      }
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    for (const file of files) {
      if (!allowedTypes.includes(file.mimetype)) {
        throw new BadRequestException('只支持JPG、PNG、GIF、WEBP格式的文件');
      }
    }

    const reimbursement = await this.reimbursementService.appendReceiptUrls(
      id,
      files,
      userId,
      false,
    );

    return ApiResponseDto.success(reimbursement, '支付凭证上传成功');
  }

  @Delete('reimbursements/:id/receipts')
  @ApiOperation({ summary: '删除支付凭证（发票照片）' })
  @ApiParam({ name: 'id', description: '报销单ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        urlIndex: {
          type: 'number',
          description: '要删除的图片索引（从0开始）',
        },
      },
      required: ['urlIndex'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '删除成功',
  })
  async removeReceiptUrl(
    @Param('id') id: string,
    @Body() body: { urlIndex: number },
    @UserId() userId: string,
  ): Promise<ApiResponseDto<any>> {
    this.logger.log(
      `Removing receipt at index ${body.urlIndex} from reimbursement: ${id} by user ${userId}`,
    );

    if (body.urlIndex === undefined || body.urlIndex === null) {
      throw new BadRequestException('请提供要删除的图片索引');
    }

    const reimbursement = await this.reimbursementService.removeReceiptUrl(
      id,
      body.urlIndex,
      userId,
      false,
    );

    return ApiResponseDto.success(reimbursement, '支付凭证删除成功');
  }

  /**
   * 获取所有采购渠道列表
   */
  @Get('purchase-channels')
  @ApiOperation({ summary: '获取所有采购渠道' })
  @ApiResponse({
    status: 200,
    description: '采购渠道列表',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'success' },
        data: {
          type: 'array',
          items: { type: 'string' },
          example: ['淘宝', '京东', '天猫超市', '山姆会员店', '盒马鲜生'],
        },
      },
    },
  })
  async getPurchaseChannels(): Promise<ApiResponseDto<string[]>> {
    this.logger.log('Fetching purchase channels');

    const channels = await this.purchasingService.getPurchaseChannels();

    return ApiResponseDto.success(channels, '获取采购渠道成功');
  }

  @Get('channel-options')
  @ApiOperation({ summary: '获取采购渠道选项（含对外展示名 label 与别名）' })
  async getPurchaseChannelOptions(): Promise<
    ApiResponseDto<Array<{ code: string; label: string; aliases: string[] }>>
  > {
    const options = await this.purchasingService.getPurchaseChannelOptions();
    return ApiResponseDto.success(options, '获取采购渠道选项成功');
  }
}
