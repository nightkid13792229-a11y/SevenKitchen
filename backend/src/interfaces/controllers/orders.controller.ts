/**
 * Orders Controller
 * Handles order related endpoints
 */

import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  UseGuards,
  Optional,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiSecurity,
  ApiHeader,
} from '@nestjs/swagger';
import { OrderService } from '../../application/order/order.service';
import { parseProductionDateInput } from '../../application/order/production-date';
import { OrderProcurementDisclosureService } from '../../application/order/order-procurement-disclosure.service';
import { OrderSummaryService } from '../../application/order/order-summary.service';
import { WechatPaymentService } from '../../application/payment/wechat-payment.service';
import { RecipeService } from '../../application/recipe/recipe.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { Inject } from '@nestjs/common';
import { ORDER_REPOSITORY } from '../../application/order/order.service.tokens';
import { DOG_REPOSITORY } from '../../application/dog/dog.service';
import { PRODUCTION_BATCH_REPOSITORY } from '../../application/production/production.service';
import type { OrderRepository } from '../../domain/order/order.repository';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { ProductionBatchRepository } from '../../domain/production/production.repository';
import {
  Order,
  OrderItem,
  OrderType,
  resolveOrderItemPricingMap,
  type ResolvedOrderItemPricing,
} from '../../domain/order';
import { computeEstimatedShippingDate } from '../../domain/order/estimated-shipping';
import { OrderStatus } from '../../domain';
import {
  InvalidStateTransitionError,
  ValidationError,
} from '../../domain/common/errors';
import { CreateOrderDto } from '../dto/orders/create-order.dto';
import {
  OrderDto,
  OrderItemDto,
  OrderSummaryDto,
} from '../dto/orders/order-response.dto';
import { CancelOrderDto } from '../dto/orders/cancel-order.dto';
import { CreateAftersaleDto } from '../dto/orders/create-aftersale.dto';
import { ResolveAftersaleDto } from '../dto/orders/resolve-aftersale.dto';
import { QuoteMultiRecipeOrderDto } from '../dto/orders/quote-multi-recipe-order.dto';
import { ReshipOrderDto } from '../dto/orders/reship-order.dto';
import { PaymentDto } from '../dto/orders/payment-response.dto';
import {
  PricingPreviewRequestDto,
  PricingPreviewResponseDto,
  PricingBreakdownResponseDto,
  CyclesPricingPreviewRequestDto,
  GuestPricingEstimateRequestDto,
} from '../dto/orders/pricing-preview.dto';
import { SharePhotosResponseDto } from '../dto/orders/share-photos.dto';
import { ApiResponseDto } from '../dto/common/response.dto';
import type { RecipeSnapshot } from '../../domain/recipe/types';
import { AuthGuard, CurrentUser } from '../auth';
import { StaffGuard } from '../guards/role.guard';
import type { RequestUser } from '../auth';
import { resolveOrderProductionPhotos } from './order-production-photos';
import {
  ShippingNotificationService,
  type ShippingNotificationChoice,
} from '../../application/shipping/shipping-notification.service';
import { WechatLogisticsService } from '../../application/shipping/wechat-logistics.service';
import { buildCookingAdviceForOrder } from '../../application/cooking/cooking-time';
import { TastingPackConfigService } from '../../application/tasting-pack/tasting-pack-config.service';

@ApiTags('Orders')
@Controller('api/v1/orders')
export class OrdersController {
  private readonly inFlightCustomerPaidCancels = new Map<
    string,
    Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>>
  >();

  constructor(
    private readonly orderService: OrderService,
    private readonly wechatPaymentService: WechatPaymentService,
    private readonly recipeService: RecipeService,
    private readonly prisma: PrismaService,
    @Inject(ORDER_REPOSITORY)
    private readonly orderRepository: OrderRepository,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    @Inject(PRODUCTION_BATCH_REPOSITORY)
    private readonly productionRepository: ProductionBatchRepository,
    private readonly shippingNotificationService: ShippingNotificationService,
    private readonly procurementDisclosureService: OrderProcurementDisclosureService,
    @Optional()
    private readonly orderSummaryService?: OrderSummaryService,
    @Optional()
    private readonly tastingPackConfigService?: TastingPackConfigService,
    @Optional()
    private readonly wechatLogisticsService?: WechatLogisticsService,
  ) {}

  @Post()
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create order draft' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiBody({ type: CreateOrderDto })
  @ApiResponse({
    status: 201,
    description: 'Order draft created successfully',
    type: OrderDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 404, description: 'Recipe not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async createOrder(
    @Body() createOrderDto: CreateOrderDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const customerId = user.customerId;

      if (createOrderDto.isSelfUse === true) {
        if (user.role !== 'ADMIN') {
          throw new ForbiddenException('仅管理员可创建内部自用单');
        }
        if (createOrderDto.type !== OrderType.FRESH_FOOD) {
          throw new BadRequestException('仅成品鲜食支持创建内部自用单');
        }
      }

      // Validate: at least one of snapshotId, cartItemIds, or (dogId + items) must be provided
      if (
        !createOrderDto.snapshotId &&
        !createOrderDto.cartItemIds &&
        (!createOrderDto.dogId || !createOrderDto.items)
      ) {
        return ApiResponseDto.error(
          400,
          'Either snapshotId, cartItemIds, or (dogId + items) must be provided',
        );
      }

      const order = await this.orderService.createOrderDraft({
        customerId,
        dogId: createOrderDto.dogId,
        type: createOrderDto.type,
        targetProductionDate: parseProductionDateInput(
          createOrderDto.targetProductionDate,
        ),
        items: createOrderDto.items,
        cartItemIds: createOrderDto.cartItemIds,
        snapshotId: createOrderDto.snapshotId,
        addressId: createOrderDto.isSelfUse
          ? undefined
          : createOrderDto.addressId,
        // 结算页填的顾客备注要跟着订单落库，否则客服/制作收不到
        customerNote: createOrderDto.customerNote ?? null,
        isSelfUse: createOrderDto.isSelfUse === true,
      });

      const response = await this.mapOrderToDto(order);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Confirm order (submit for payment)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order confirmed, status: PENDING_PAYMENT',
    type: OrderDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 400, description: 'Invalid state transition' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async confirmOrder(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const order = await this.orderService.confirmOrder(
        id,
        'customer', // Phase 8.18: Actor attribution
        user.customerId, // Phase 8.18: Actor ID
      );
      const response = await this.mapOrderToDto(order);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof InvalidStateTransitionError) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Process payment (mock)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Payment processed, status: PAID',
    type: OrderDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 400, description: 'Invalid state transition' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async payOrder(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const order = await this.orderService.processPayment(
        id,
        'WECHAT', // Default payment method
        'customer', // Phase 8.18: Actor attribution
        user.customerId, // Phase 8.18: Actor ID
      );
      const response = await this.mapOrderToDto(order);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof InvalidStateTransitionError) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Post(':id/wechat-pay')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create WeChat JSAPI payment params' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  async createWechatPayment(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const payment = await this.wechatPaymentService.createJsapiPayment(
        id,
        user.customerId,
      );
      return ApiResponseDto.success(payment);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Get('shipping-notification/template')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get shipping notification WeChat template ID for checkout prefetch' })
  @ApiSecurity('X-Customer-Id')
  async getShippingNotificationTemplate() {
    const templateId = this.shippingNotificationService.getTemplateId();
    return ApiResponseDto.success({
      templateId: templateId || null,
    });
  }

  @Get(':orderId/shipping-notification/preference')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get customer shipping notification preference' })
  @ApiSecurity('X-Customer-Id')
  async getShippingNotificationPreference(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const preference =
        await this.shippingNotificationService.getCustomerPreference(
          orderId,
          user.customerId,
        );
      return ApiResponseDto.success(preference);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      throw error;
    }
  }

  @Post(':orderId/shipping-notification/subscription')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Record customer shipping notification choice' })
  @ApiSecurity('X-Customer-Id')
  async recordShippingNotificationSubscription(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
    @Body() body: { choice: ShippingNotificationChoice },
  ) {
    const choice = body.choice;
    if (choice !== 'ACCEPTED' && choice !== 'REJECTED') {
      return ApiResponseDto.error(400, 'Invalid subscription choice');
    }

    try {
      const result = await this.shippingNotificationService.recordCustomerChoice(
        orderId,
        user.customerId,
        choice,
      );
      return ApiResponseDto.success(result);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      throw error;
    }
  }

  /**
   * 顾客端：这一单分了几个包裹、各是哪个单号（2026-11-07 合并/拆包）。
   * **不返回运费** —— 实际运费是内部成本，顾客端一律不给。
   */
  @Get(':orderId/shipment')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: '查订单的包裹与运单号（顾客端）' })
  async getCustomerShipment(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { customerId: true },
      });
      if (!order || order.customerId !== user.customerId) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      const packages = await this.prisma.orderShipmentPackage.findMany({
        where: {
          shipment: {
            cancelledAt: null,
            orders: { some: { orderId } },
          },
          items: { some: { orderId } },
        },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          carrierCode: true,
          trackingNumber: true,
          sortOrder: true,
        },
      });

      return ApiResponseDto.success(packages);
    } catch (error: any) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      throw error;
    }
  }

  @Get(':orderId/wechat-logistics-token')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: '获取微信官方物流查询组件 waybill_token（顾客端）' })
  @ApiSecurity('X-Customer-Id')
  async getWechatLogisticsToken(
    @Param('orderId') orderId: string,
    @Query('trackingNumber') trackingNumber: string | undefined,
    @Query('refresh') refresh: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    if (!this.wechatLogisticsService) {
      return ApiResponseDto.success({
        supported: false,
        reason: '微信物流查询服务暂未启用，请复制运单号查询',
      });
    }
    try {
      const forceRefresh = refresh === '1' || refresh === 'true';
      const result = await this.wechatLogisticsService.getTraceTokenForFreshOrder(
        orderId,
        user.customerId,
        trackingNumber,
        { forceRefresh },
      );
      return ApiResponseDto.success(result);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      throw error;
    }
  }

  @Get(':orderId/shipping-notice')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get customer shipping notice and cooking tips' })
  @ApiSecurity('X-Customer-Id')
  async getShippingNotice(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const isStaffOrAdmin = user.role === 'ADMIN' || user.role === 'STAFF';
      const notice =
        await this.shippingNotificationService.getCustomerShippingNotice(
          orderId,
          user.customerId,
          { allowAnyCustomer: isStaffOrAdmin },
        );
      return ApiResponseDto.success(notice);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      throw error;
    }
  }

  @Get(':id/payment')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get payment transaction details (Phase 8.17)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Payment transaction details',
    type: PaymentDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getPaymentDetails(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<PaymentDto> | ApiResponseDto<null>> {
    const order = await this.orderService.getOrderById(id);
    if (!order) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    // Permission check: STAFF and ADMIN can view all orders, CUSTOMER can only view their own
    const isStaffOrAdmin = user.role === 'STAFF' || user.role === 'ADMIN';
    if (!isStaffOrAdmin && order.customerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    const payment: PaymentDto = {
      paymentMethod: order.paymentMethod ?? null,
      transactionId: order.transactionId ?? null,
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      paymentStatus: order.paymentStatus ?? null,
    };

    return ApiResponseDto.success(payment);
  }

  @Get(':id/history')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get order status history (Phase 8.18)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order status history',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          fromStatus: { type: 'string' },
          toStatus: { type: 'string' },
          timestamp: { type: 'string', format: 'date-time' },
          actor: {
            type: 'string',
            enum: ['customer', 'staff', 'admin', 'system'],
          },
          actorId: { type: 'string', nullable: true },
          metadata: { type: 'object', nullable: true },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getOrderHistory(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any[]> | ApiResponseDto<null>> {
    const order = await this.orderService.getOrderById(id);
    if (!order) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    // Permission check: STAFF and ADMIN can view all orders, CUSTOMER can only view their own
    const isStaffOrAdmin = user.role === 'STAFF' || user.role === 'ADMIN';
    if (!isStaffOrAdmin && order.customerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    const history = await this.orderService.getOrderStatusHistory(id);
    const historyDto = history.map((h) => ({
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      timestamp: h.timestamp.toISOString(),
      actor: h.actor,
      actorId: h.actorId,
      metadata: h.metadata,
    }));

    return ApiResponseDto.success(historyDto);
  }

  @Get()
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'List orders for current customer' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Order summary list',
    type: [OrderSummaryDto],
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async listOrders(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderSummaryDto[]>> {
    const customerId = user.customerId;

    const orders = await this.orderService.listOrdersByCustomerId(customerId);
    const summaries = await Promise.all(
      orders.map((order) => this.mapOrderToSummaryDto(order)),
    );
    return ApiResponseDto.success(summaries);
  }

  @Get('summary')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get current customer order tab summary' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  async getOrderSummary(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!this.orderSummaryService) {
      return ApiResponseDto.error(503, '订单汇总暂不可用');
    }
    const summary = await this.orderSummaryService.getCustomerSummary(
      user.customerId,
    );
    return ApiResponseDto.success(summary);
  }

  @Get(':id/financial-summary')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get customer-facing order financial summary' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  async getOrderFinancialSummary(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any> | ApiResponseDto<null>> {
    const order = await this.orderService.getOrderById(id);
    if (!order) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    const isStaffOrAdmin = user.role === 'STAFF' || user.role === 'ADMIN';
    if (!isStaffOrAdmin && order.customerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    const summary = await this.orderService.getOrderFinancialSummary(id);
    const visibleAdjustments = (summary.adjustments ?? []).filter(
      (adjustment) => adjustment.visibleToCustomer,
    );
    const customerAdjustmentSummary = this.summarizeCustomerAdjustments(
      visibleAdjustments,
      summary.amountTotal,
    );

    return ApiResponseDto.success({
      orderId: summary.orderId,
      settlementStatus: summary.settlementStatus,
      shortageAdjustmentAmount: summary.shortageAdjustmentAmount,
      requiresCustomerPayment:
        customerAdjustmentSummary.pendingExtraPaymentAmount > 0,
      refundStatus: summary.refundStatus,
      adjustmentSummary: customerAdjustmentSummary,
      adjustments: visibleAdjustments.map((adjustment) => ({
        id: adjustment.id,
        sourceType: adjustment.sourceType,
        adjustmentType: adjustment.adjustmentType,
        amount: adjustment.amount,
        reason: adjustment.reason,
        status: adjustment.status,
        requiresCustomerPayment: adjustment.requiresCustomerPayment,
        visibleToCustomer: adjustment.visibleToCustomer,
        settledAt: adjustment.settledAt,
        createdAt: adjustment.createdAt,
      })),
      latestSettlement: summary.latestSettlement
        ? {
            plannedOutputG: summary.latestSettlement.plannedOutputG,
            actualOutputG: summary.latestSettlement.actualOutputG,
            surplusG: summary.latestSettlement.surplusG,
            shortageG: summary.latestSettlement.shortageG,
            settledAt: summary.latestSettlement.settledAt,
          }
        : null,
    });
  }

  private summarizeCustomerAdjustments(
    adjustments: Array<{ amount: number; status: string }>,
    baseAmount: number,
  ) {
    const activeAdjustments = adjustments.filter(
      (adjustment) => adjustment.status !== 'CANCELLED',
    );
    const sum = (
      predicate: (adjustment: { amount: number; status: string }) => boolean,
    ) =>
      Number(
        activeAdjustments
          .reduce(
            (total, adjustment) =>
              predicate(adjustment)
                ? total + Math.abs(Number(adjustment.amount || 0))
                : total,
            0,
          )
          .toFixed(2),
      );
    const netAdjustmentAmount = Number(
      activeAdjustments
        .reduce((total, adjustment) => total + Number(adjustment.amount || 0), 0)
        .toFixed(2),
    );

    return {
      totalIncreaseAmount: sum((adjustment) => adjustment.amount > 0),
      totalDecreaseAmount: sum((adjustment) => adjustment.amount < 0),
      pendingExtraPaymentAmount: sum(
        (adjustment) =>
          adjustment.status === 'PENDING' && adjustment.amount > 0,
      ),
      pendingRefundAmount: sum(
        (adjustment) =>
          adjustment.status === 'PENDING' && adjustment.amount < 0,
      ),
      settledExtraPaymentAmount: sum(
        (adjustment) =>
          adjustment.status === 'SETTLED' && adjustment.amount > 0,
      ),
      settledRefundAmount: sum(
        (adjustment) =>
          adjustment.status === 'SETTLED' && adjustment.amount < 0,
      ),
      netAdjustmentAmount,
      netRevenue: Number(
        (Number(baseAmount || 0) + netAdjustmentAmount).toFixed(2),
      ),
    };
  }

  @Get(':id')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get order detail' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order detail',
    type: OrderDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getOrder(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    const order = await this.orderService.getOrderById(this.normalizeOrderId(id));
    if (!order) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    // Permission check: STAFF and ADMIN can view all orders, CUSTOMER can only view their own
    const isStaffOrAdmin = user.role === 'STAFF' || user.role === 'ADMIN';
    if (!isStaffOrAdmin && order.customerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    const response = await this.mapOrderToDto(order);
    return ApiResponseDto.success(response);
  }

  private normalizeOrderId(id: string) {
    const normalized = String(id || '').trim();
    if (/^[0-9a-f]{32}$/i.test(normalized)) {
      return normalized.replace(
        /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
        '$1-$2-$3-$4-$5',
      );
    }
    return normalized;
  }

  @Get(':id/pricing-breakdown')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary:
      'Get order pricing breakdown (Phase 7.1) and price explanation (Phase 7.2)',
    description:
      'Returns the pricing breakdown snapshot captured at order creation time, plus customer-facing price explanation. Returns 200 with null data if breakdown is not available (e.g., legacy orders).',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Pricing breakdown snapshot',
    type: PricingBreakdownResponseDto,
  })
  @ApiResponse({
    status: 200,
    description:
      'Pricing breakdown not available (legacy order) - returns code=0 with data=null',
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getPricingBreakdown(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<
    ApiResponseDto<PricingBreakdownResponseDto> | ApiResponseDto<null>
  > {
    const order = await this.orderService.getOrderById(id);
    if (!order) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    // Permission check: STAFF and ADMIN can view all orders, CUSTOMER can only view their own
    const isStaffOrAdmin = user.role === 'STAFF' || user.role === 'ADMIN';
    if (!isStaffOrAdmin && order.customerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Order not found');
    }

    // If breakdown snapshot is not available (legacy orders), return 200 with null
    if (!order.pricingBreakdownSnapshot) {
      return ApiResponseDto.success(null);
    }

    const snapshot = order.pricingBreakdownSnapshot;

    // Map to pricing breakdown response (Phase 7.1)
    const response: PricingBreakdownResponseDto = {
      costIngredients: snapshot.costIngredients,
      costPackaging: snapshot.costPackaging,
      costLabor: snapshot.costLabor,
      costOverhead: snapshot.costOverhead,
      totalProductCost: snapshot.totalProductCost,
      productPrice: snapshot.productPrice,
      originalProductPrice:
        snapshot.originalProductPrice ?? snapshot.productPrice,
      discountRate: snapshot.discountRate ?? 1.0,
      discountAmount: snapshot.discountAmount ?? 0,
      originalTotalPrice: snapshot.originalTotalPrice ?? snapshot.totalPrice,
      shippingFee: snapshot.shippingFee,
      totalPrice: snapshot.totalPrice,
      shippingTemplateId: snapshot.shippingTemplateId,
      marginStrategyName: snapshot.marginStrategyName,
      createdAt: snapshot.createdAt.toISOString(),
      ingredientPriceVersionHash: snapshot.ingredientPriceVersionHash ?? null,
      // Phase 7.2: Add price explanation (mapping in application layer)
      priceExplanation: this.orderService.mapToPriceExplanation(snapshot),
    };

    return ApiResponseDto.success(response);
  }

  @Get('items/:itemId/snapshot')
  @ApiOperation({ summary: 'Get order item recipe snapshot (immutable)' })
  @ApiParam({ name: 'itemId', description: 'Order Item ID' })
  @ApiResponse({
    status: 200,
    description: 'Recipe snapshot',
    schema: {
      type: 'object',
      description: 'Immutable recipe snapshot',
    },
  })
  @ApiResponse({ status: 404, description: 'Order or item not found' })
  async getOrderItemSnapshot(
    @Param('itemId') itemId: string,
  ): Promise<ApiResponseDto<RecipeSnapshot> | ApiResponseDto<null>> {
    // TODO: Get orderId from request or find via itemId
    // For now, we need to search all orders (inefficient, but works for InMemory repo)
    const snapshot = await this.findSnapshotByItemId(itemId);
    if (!snapshot) {
      return ApiResponseDto.error(404, 'Order item not found');
    }

    return ApiResponseDto.success(snapshot);
  }

  @Post(':id/cancel')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel order (Phase 8.16)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({ type: CancelOrderDto })
  @ApiResponse({
    status: 200,
    description: 'Order cancelled successfully',
    type: OrderDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request or order status' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async cancelOrder(
    @Param('id') id: string,
    @Body() cancelOrderDto: CancelOrderDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const order = await this.orderService.getOrderById(id);
      if (!order) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      // Customer isolation: ensure customer can only cancel their own orders
      if (order.customerId !== user.customerId) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      if (order.status === OrderStatus.PAID) {
        if (order.isSelfUse) {
          const { enteredPurchasing } =
            await this.orderService.checkFreshFoodEnteredPurchasing(id);
          if (enteredPurchasing) {
            return ApiResponseDto.error(
              400,
              '订单已开始采购，无法自助取消，请联系客服',
            );
          }
          const cleanReason =
            cancelOrderDto.reason && cancelOrderDto.reason.trim()
              ? cancelOrderDto.reason.trim().slice(0, 200)
              : '管理员取消内部自用单';
          const cancelledOrder = await this.orderService.cancelOrder(
            id,
            cleanReason,
            'admin',
            user.userId || user.customerId,
          );
          const response = await this.mapOrderToDto(cancelledOrder);
          return ApiResponseDto.success(response);
        }

        return await this.executeCustomerPaidOrderCancel(
          id,
          user.customerId,
          cancelOrderDto.reason,
        );
      }

      if (order.status === OrderStatus.CANCELLED) {
        const existingRefund = await this.orderService.getOrderRefundStatus(id);
        if (
          existingRefund &&
          (existingRefund.success ||
            ['PROCESSING', 'PENDING'].includes(existingRefund.status))
        ) {
          const response = await this.mapOrderToDto(order);
          return ApiResponseDto.success(response);
        }
      }

      if (
        order.status === OrderStatus.PURCHASING ||
        order.status === OrderStatus.IN_PRODUCTION ||
        order.status === OrderStatus.FREEZING ||
        order.status === OrderStatus.SHIPPED ||
        order.status === OrderStatus.COMPLETED
      ) {
        return ApiResponseDto.error(
          400,
          '订单已开始采购，无法自助取消，请联系客服',
        );
      }

      if (order.status === OrderStatus.AFTERSALE) {
        return ApiResponseDto.error(
          400,
          '订单当前处于售后处理中，无法自助取消，请联系客服',
        );
      }

      const cancelledOrder = await this.orderService.cancelOrder(
        id,
        cancelOrderDto.reason,
        'customer',
        user.customerId, // Phase 8.18: Actor ID
      );
      const response = await this.mapOrderToDto(cancelledOrder);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      if (error instanceof InvalidStateTransitionError) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Post(':id/complete')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Customer confirms receipt and completes order' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order completed successfully',
    type: OrderDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid order status' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async completeOrderByCustomer(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const order = await this.orderService.getOrderById(id);
      if (!order) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      if (order.customerId !== user.customerId) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      const completedOrder = await this.orderService.completeOrder(
        id,
        'customer',
        user.customerId,
        { source: 'miniapp_confirm_receipt' },
      );
      const response = await this.mapOrderToDto(completedOrder);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error instanceof InvalidStateTransitionError ||
        error instanceof ValidationError
      ) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Post('quote-multi')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '多食谱合并预定鲜食报价（独立周期折扣 + 合箱重量运费 + 15分钟价格快照）',
  })
  @ApiBody({ type: QuoteMultiRecipeOrderDto })
  async quoteMultiRecipeOrder(
    @Body() body: QuoteMultiRecipeOrderDto,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.orderService.quoteMultiRecipeOrder(
      user.customerId,
      body,
      user.role,
    );
    return ApiResponseDto.success(data);
  }

  @Post('pricing/preview')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview order pricing (without creating order)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiBody({ type: PricingPreviewRequestDto })
  @ApiResponse({
    status: 200,
    description: 'Pricing preview',
    type: PricingPreviewResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({
    status: 404,
    description: 'Dog, recipe, or address not found',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  @ApiResponse({ status: 422, description: 'Validation error' })
  async previewPricing(
    @Body() requestDto: PricingPreviewRequestDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<PricingPreviewResponseDto> | ApiResponseDto<null>> {
    // Generate correlation ID for diagnostics
    const correlationId = `preview-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const customerId = user.customerId;

    try {
      // Log request for diagnostics (without sensitive data)
      console.log(`[${correlationId}] Pricing preview request`, {
        customerId,
        orderType: requestDto.type,
        itemCount: requestDto.items?.length || 0,
        hasAddressId: !!requestDto.addressId,
        hasDogId: !!requestDto.dogId,
        pricingPurpose: requestDto.pricingPurpose ?? 'ORDER',
      });

      const preview = await this.orderService.previewPricing({
        customerId,
        dogId: requestDto.dogId,
        type: requestDto.type,
        pricingPurpose: requestDto.pricingPurpose,
        targetProductionDate: null,
        items: requestDto.items,
        addressId: requestDto.addressId,
        useBaselineEnergy: requestDto.useBaselineEnergy,
        repurchaseOrderId: requestDto.repurchaseOrderId,
      });

      console.log(`[${correlationId}] Pricing preview success`, {
        amountProduct: preview.amountProduct,
        amountShipping: preview.amountShipping,
        amountTotal: preview.amountTotal,
      });

      return ApiResponseDto.success(preview);
    } catch (error) {
      return this.handlePricingPreviewError(
        correlationId,
        {
          customerId,
          orderType: requestDto.type,
          requestBody: JSON.stringify(requestDto, null, 2),
        },
        error,
      );
    }
  }

  @Post('pricing/cycles-preview')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Preview 7/15/30-day tiered cycle pricing for a dog & recipe',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiBody({ type: CyclesPricingPreviewRequestDto })
  async previewCyclesPricing(
    @Body() requestDto: CyclesPricingPreviewRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const correlationId = `cycles-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    try {
      const result = await this.orderService.previewStandardCycleTiers({
        customerId: user.customerId,
        dogId: requestDto.dogId,
        recipeId: requestDto.recipeId,
        addressId: requestDto.addressId,
        useBaselineEnergy: requestDto.useBaselineEnergy,
      });
      return ApiResponseDto.success(result);
    } catch (error) {
      return this.handlePricingPreviewError(
        correlationId,
        {
          customerId: user.customerId,
          orderType: 'CYCLES_PREVIEW',
          requestBody: JSON.stringify(requestDto, null, 2),
        },
        error,
      );
    }
  }

  @Post('pricing/guest-estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Estimate 7/15/30-day prices by body size (SMALL/MEDIUM/LARGE) for unprofiled guests',
  })
  @ApiBody({ type: GuestPricingEstimateRequestDto })
  async previewGuestEstimate(@Body() requestDto: GuestPricingEstimateRequestDto) {
    const correlationId = `guest-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    try {
      const result = await this.orderService.previewGuestEstimate({
        recipeId: requestDto.recipeId,
        sizeCategory: requestDto.sizeCategory,
        shareToken: requestDto.shareToken,
      });
      return ApiResponseDto.success(result);
    } catch (error) {
      return this.handlePricingPreviewError(
        correlationId,
        {
          customerId: 'guest',
          orderType: 'GUEST_ESTIMATE',
          requestBody: JSON.stringify(requestDto, null, 2),
        },
        error,
      );
    }
  }

  private handlePricingPreviewError(
    correlationId: string,
    context: {
      customerId: string;
      orderType: string;
      requestBody: string;
    },
    error: unknown,
  ): ApiResponseDto<null> {
    const isValidationError =
      error instanceof BadRequestException ||
      (error &&
        typeof error === 'object' &&
        'response' in error &&
        typeof (error as any).response === 'object' &&
        (error as any).response !== null &&
        'message' in (error as any).response &&
        'statusCode' in (error as any).response &&
        (error as any).response.statusCode === 400);

    if (isValidationError) {
      console.warn(
        `[${correlationId}] Pricing preview validation failure (expected user-input state)`,
        {
          customerId: context.customerId,
          orderType: context.orderType,
          error: error instanceof Error ? error.message : String(error),
        },
      );
    } else {
      console.error(`[${correlationId}] Pricing preview error`, {
        customerId: context.customerId,
        orderType: context.orderType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        requestBody: context.requestBody,
      });
    }

    if (error instanceof NotFoundException) {
      return ApiResponseDto.error(404, error.message);
    }

    if (
      error &&
      typeof error === 'object' &&
      'response' in error &&
      typeof (error as any).response === 'object' &&
      (error as any).response !== null &&
      'message' in (error as any).response
    ) {
      const msg = (error as any).response.message;
      const validationMessage = Array.isArray(msg)
        ? msg.join(', ')
        : String(msg);
      return ApiResponseDto.error(
        422,
        `Validation error: ${validationMessage}`,
      );
    }

    if (
      error &&
      typeof error === 'object' &&
      'message' in error &&
      typeof (error as any).message === 'string'
    ) {
      return ApiResponseDto.error(400, (error as any).message);
    }

    return ApiResponseDto.error(
      500,
      'An error occurred while calculating pricing. Please try again.',
    );
  }

  /**
   * 订单详情里的「实际采购」披露。
   * 只对成品鲜食订单计算；试吃装/定制单不展示。
   */
  private async buildActualProcurement(order: Order) {
    if (order.type !== OrderType.FRESH_FOOD) {
      return null;
    }

    // 若本单已进入排产且锅次发生了补剂自动切换，以实际排产锅次的投料清单为准（不改写原公开/DIY食谱）
    const switchedUnitSnapshotByOrderItemId = new Map<string, any>();
    const allocatedBatchIds = Array.from(
      new Set(
        order.items
          .map((item) => item.productionBatchId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    if (allocatedBatchIds.length > 0) {
      const units = await this.prisma.packagingUnit.findMany({
        where: {
          productionBatchId: { in: allocatedBatchIds },
        },
        select: {
          sourceOrderItemIds: true,
          recipeSnapshot: true,
        },
      });
      for (const unit of units) {
        if (!unit.recipeSnapshot) continue;
        for (const oid of unit.sourceOrderItemIds || []) {
          switchedUnitSnapshotByOrderItemId.set(oid, unit.recipeSnapshot);
        }
      }
    }

    const ingredientMap = new Map<
      string,
      { id: string; name: string; type?: string | null; skuId?: string | null }
    >();
    for (const item of order.items) {
      const effectiveSnapshot =
        switchedUnitSnapshotByOrderItemId.get(item.id) ?? item.recipeSnapshot;
      const snapshotItems = (effectiveSnapshot as any)?.items ?? [];
      for (const row of snapshotItems) {
        const id = row?.ingredient_id || row?.ingredientId;
        if (!id || ingredientMap.has(id)) {
          continue;
        }
        // 补剂的「商品档案兜底」依赖 type / skuId（2026-11-09 修）：
        // 以前只传 id/name，顾客端 actualProcurement 里永远没有补剂，
        // 员工端（admin.controller 传了这两个字段）却能看到，两边不一致。
        ingredientMap.set(id, {
          id,
          name: String(row?.name || ''),
          type: row?.ingredient_type ?? null,
          skuId: row?.properties?.procurement_sku_id ?? null,
        });
      }
    }

    return this.procurementDisclosureService.build({
      orderId: order.id,
      ingredients: Array.from(ingredientMap.values()),
      // 只拿「做完这单之前」的采购：之后补的货不能算到这一单头上。
      // 未完成的订单还没有 completedAt，退到制作日；再没有就退到下单项时间。
      before:
        order.completedAt ??
        order.targetProductionDate ??
        order.createdAt ??
        null,
    });
  }

  private async mapOrderToDto(order: Order): Promise<OrderDto> {
    const customer = await this.prisma.user.findUnique({
      where: { id: order.customerId },
      select: {
        id: true,
        nickname: true,
        phone: true,
        avatarUrl: true,
      },
    });

    // Map pricing breakdown snapshot if available
    const pricingBreakdown = order.pricingBreakdownSnapshot
      ? {
          costIngredients: order.pricingBreakdownSnapshot.costIngredients,
          costPackaging: order.pricingBreakdownSnapshot.costPackaging,
          costLabor: order.pricingBreakdownSnapshot.costLabor,
          costOverhead: order.pricingBreakdownSnapshot.costOverhead,
          totalProductCost: order.pricingBreakdownSnapshot.totalProductCost,
          productPrice: order.pricingBreakdownSnapshot.productPrice,
          originalProductPrice:
            order.pricingBreakdownSnapshot.originalProductPrice ??
            order.pricingBreakdownSnapshot.productPrice,
          discountRate: order.pricingBreakdownSnapshot.discountRate ?? 1.0,
          discountAmount: order.pricingBreakdownSnapshot.discountAmount ?? 0,
          originalTotalPrice:
            order.pricingBreakdownSnapshot.originalTotalPrice ??
            order.pricingBreakdownSnapshot.totalPrice,
          shippingFee: order.pricingBreakdownSnapshot.shippingFee,
          totalPrice: order.pricingBreakdownSnapshot.totalPrice,
        }
      : undefined;

    // Fetch dog information for each item
    // For single-item orders (direct buy mode), use order amountProduct as item totalPrice
    const itemTotalPrice =
      order.items.length === 1 ? order.amountProduct : undefined;
    const itemPricingMap = resolveOrderItemPricingMap(order);

    console.log('[Order Detail] Order items count:', order.items.length);
    console.log('[Order Detail] itemTotalPrice:', itemTotalPrice);
    console.log('[Order Detail] order.amountProduct:', order.amountProduct);
    console.log('[Order Detail] order.amountTotal:', order.amountTotal);

    const items = await Promise.all(
      order.items.map((item) =>
        this.mapOrderItemToDto(item, itemTotalPrice, itemPricingMap.get(item.id)),
      ),
    );
    const actualProcurement = await this.buildActualProcurement(order);

    // Debug logging for amount issue
    console.log('[Order Detail] order.totalAmount:', order.totalAmount);
    console.log('[Order Detail] order.amountTotal:', order.amountTotal);
    console.log('[Order Detail] order.amountProduct:', order.amountProduct);
    console.log('[Order Detail] order.amountShipping:', order.amountShipping);

    // 预计发货日：优先使用承诺发货日（全现货试吃装锁定的今日/明日），否则按制作日期 + 1 天
    const estimatedShippingDate = order.promisedShippingDate
      ? order.promisedShippingDate.toISOString()
      : computeEstimatedShippingDate(order.targetProductionDate);

    // 试吃装订单详情绝不展示备料照片区块
    const productionPhotos =
      order.type === OrderType.TASTING_PACK
        ? null
        : await this.getOrderProductionPhotos(order);

    // 试吃装菜品清单：实时校验各食谱是否仍在架公开，供小程序禁用已下架食谱
    const tastingPackDishes =
      order.type === OrderType.TASTING_PACK
        ? await this.buildTastingPackDishesForOrder(order)
        : undefined;
    let tastingPackShelfLifeMonths: number | undefined;
    if (
      order.type === OrderType.TASTING_PACK &&
      this.tastingPackConfigService
    ) {
      try {
        const config = await this.tastingPackConfigService.getConfig();
        tastingPackShelfLifeMonths = config.shelfLifeMonths ?? 6;
      } catch {
        tastingPackShelfLifeMonths = 6;
      }
    }
    const paymentWindow =
      order.status === OrderStatus.PENDING_PAYMENT
        ? await this.wechatPaymentService.getPaymentWindowForOrder(
            order.createdAt,
          )
        : {
            paymentDeadline: null,
            paymentRemainingSeconds: null,
            paymentTimeoutMinutes: null,
            paymentAutoCloseEnabled: null,
          };
    const refundStatus = await this.getRefundStatusForResponse(order);
    const refundRecords =
      order.paymentMethod === 'WECHAT_PAY' &&
      typeof this.orderService.getOrderRefundRecords === 'function'
        ? await this.orderService.getOrderRefundRecords(order.id)
        : [];
    const totalRefunded =
      Math.round(
        refundRecords
          .filter((r) => r.success)
          .reduce((sum, r) => sum + (Number(r.amount) || 0), 0) * 100,
      ) / 100;
    const pendingRefundAmount =
      Math.round(
        refundRecords
          .filter((r) =>
            ['PENDING', 'PROCESSING'].includes(
              String(r.status || '').toUpperCase(),
            ),
          )
          .reduce((sum, r) => sum + (Number(r.amount) || 0), 0) * 100,
      ) / 100;
    let offlineRefundedAmount = 0;
    if ((this.prisma as any)?.orderOfflineRefund?.aggregate) {
      try {
        const offlineAgg = await (
          this.prisma as any
        ).orderOfflineRefund.aggregate({
          where: { orderId: order.id, voidedAt: null },
          _sum: { amount: true },
        });
        offlineRefundedAmount =
          Math.round(Number(offlineAgg?._sum?.amount ?? 0) * 100) / 100;
      } catch {
        offlineRefundedAmount = 0;
      }
    }
    const refundedOrderItemIds = Array.from(
      new Set(
        refundRecords
          .filter(
            (r) =>
              r.success ||
              ['PENDING', 'PROCESSING'].includes(
                String(r.status || '').toUpperCase(),
              ),
          )
          .flatMap((r: any) =>
            Array.isArray(r.orderItemIds)
              ? r.orderItemIds.map((id: any) => String(id))
              : [],
          ),
      ),
    );
    const refundSummary = {
      totalRefunded,
      pendingRefundAmount,
      offlineRefundedAmount,
      remainingRefundable: Math.max(
        0,
        Math.round(
          (Number(order.amountTotal ?? 0) -
            totalRefunded -
            pendingRefundAmount -
            offlineRefundedAmount) *
            100,
        ) / 100,
      ),
      refundCount: refundRecords.filter((r) => r.success).length,
    };
    let remakeOrders: Array<{
      id: string;
      orderNo: string | null;
      status: string;
      remakeSourceOrderItemIds: string[];
      createdAt: string;
    }> = [];
    if (this.prisma?.order?.findMany) {
      try {
        const rows = await this.prisma.order.findMany({
          where: {
            remakeFromOrderId: order.id,
            status: { not: OrderStatus.CANCELLED },
          },
          select: {
            id: true,
            orderNo: true,
            status: true,
            remakeSourceOrderItemIds: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        remakeOrders = rows.map((r: any) => ({
          id: r.id,
          orderNo: r.orderNo ?? null,
          status: String(r.status),
          remakeSourceOrderItemIds: Array.isArray(r.remakeSourceOrderItemIds)
            ? r.remakeSourceOrderItemIds
            : [],
          createdAt: r.createdAt
            ? new Date(r.createdAt).toISOString()
            : new Date().toISOString(),
        }));
      } catch {
        remakeOrders = [];
      }
    }

    return {
      id: order.id,
      orderNo: order.orderNo ?? null,
      customerId: order.customerId,
      dogId: order.dogId,
      addressId: order.addressId,
      address: order.address
        ? {
            id: order.address.id,
            recipientName: order.address.recipientName,
            phone: order.address.phone,
            region: order.address.region,
            regionText: `${order.address.region.province} ${order.address.region.city}${order.address.region.district ? ' ' + order.address.region.district : ''}`,
            detailAddress: order.address.detail,
          }
        : null,
      customer: customer
        ? {
            id: customer.id,
            nickname: customer.nickname,
            phone: customer.phone,
            avatarUrl: customer.avatarUrl,
          }
        : null,
      status: order.status,
      type: order.type,
      targetProductionDate: order.targetProductionDate
        ? order.targetProductionDate.toISOString()
        : null,
      originalTargetProductionDate: (order as any).originalTargetProductionDate
        ? (order as any).originalTargetProductionDate.toISOString()
        : null,
      estimatedShippingDate, // 新增：预计发货日期
      // 烹饪建议：口径来自 src/application/cooking（与生产标签同一份表，多规格只看第一档）
      cookingAdvice: buildCookingAdviceForOrder(order),
      totalAmount: order.totalAmount ?? order.amountTotal,
      amountProduct: order.amountProduct,
      amountShipping: order.amountShipping,
      amountTotal: order.amountTotal,
      items,
      actualProcurement,
      pricingBreakdown,
      pricingBreakdownSnapshot: order.pricingBreakdownSnapshot, // 新增：完整的定价快照
      productionPhotos, // 新增：原料照片
      ...(tastingPackDishes ? { tastingPackDishes } : {}),
      ...(tastingPackShelfLifeMonths !== undefined
        ? { tastingPackShelfLifeMonths }
        : {}),
      // Phase 8.14: Shipping tracking fields
      trackingNumber: order.trackingNumber ?? null,
      carrierCode: order.carrierCode ?? null,
      /**
       * ⚠️ 这里**故意不返回** actualShippingFee（实际运费）。
       *
       * 这个 mapper 是被顾客端 `GET /orders/:id` 复用的，
       * 成本价一旦出现在顾客接口里，等于把进价公开了（2026-10-31 老板要求）。
       * 员工端走 `mapOrderToAdminDto`，那边才有这个字段。
       */
      shippedAt: order.shippedAt ? order.shippedAt.toISOString() : null,
      // Phase 8.15: Order completion
      completedAt: order.completedAt ? order.completedAt.toISOString() : null,
      // Phase 8.16: Order cancellation
      cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
      cancellationReason: order.cancellationReason ?? null,
      cancelledBy: order.cancelledBy ?? null,
      // Phase 8.17: Payment transaction tracking
      paymentMethod: order.paymentMethod ?? null,
      transactionId: order.transactionId ?? null,
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      paymentStatus: order.paymentStatus ?? null,
      paymentDeadline: paymentWindow.paymentDeadline,
      paymentRemainingSeconds: paymentWindow.paymentRemainingSeconds,
      paymentTimeoutMinutes: paymentWindow.paymentTimeoutMinutes,
      paymentAutoCloseEnabled: paymentWindow.paymentAutoCloseEnabled,
      aftersaleType: order.aftersaleType ?? null,
      aftersaleReason: order.aftersaleReason ?? null,
      aftersaleSince: order.aftersaleSince
        ? order.aftersaleSince.toISOString()
        : null,
      aftersalePhotos: order.aftersalePhotos ?? [],
      aftersaleOrderItemIds: order.aftersaleOrderItemIds ?? [],
      refundedOrderItemIds,
      remakeOrders,
      remakeFromOrderId: order.remakeFromOrderId ?? null,
      remakeSourceOrderItemIds: order.remakeSourceOrderItemIds ?? [],
      refundSummary,
      // 免费补发：本单是哪张原单的补发单（普通订单为 null）。
      // 顾客与客服都要能一眼看出"这是一份补寄，不是新买的一单"。
      reshipFromOrderId: order.reshipFromOrderId ?? null,
      isSelfUse: Boolean(order.isSelfUse),
      noShippingRequired: Boolean(order.noShippingRequired),
      refundStatus,
      refundRecords,
      createdAt: order.createdAt.toISOString(),
    };
  }

  private async getOrderProductionPhotos(order: Order) {
    if (order.type === OrderType.TASTING_PACK) {
      return null;
    }
    try {
      return await resolveOrderProductionPhotos(this.prisma, order);
    } catch (error) {
      console.error('[Order Detail] Failed to query production photos:', error);
      return null;
    }
  }

  private async buildTastingPackDishesForOrder(order: Order) {
    const firstSnap = (order.items?.[0]?.recipeSnapshot ?? {}) as Record<
      string,
      any
    >;
    const rawDishes = Array.isArray(firstSnap.dishes) ? firstSnap.dishes : [];
    if (rawDishes.length === 0) return [];

    const recipeIds = Array.from(
      new Set<string>(
        rawDishes.map((d: any) => d.recipeId).filter(Boolean),
      ),
    );
    const publicRecipes =
      recipeIds.length > 0
        ? await this.prisma.recipe.findMany({
            where: {
              recipeId: { in: recipeIds },
              status: 'PUBLIC' as any,
              isCustomRecipe: false,
              OR: [
                { seriesId: null },
                {
                  series: {
                    is: {
                      businessStatus: 'PUBLIC' as any,
                      status: 'ACTIVE' as any,
                      deletedAt: null,
                    },
                  },
                },
              ],
            },
            orderBy: { version: 'desc' },
            select: {
              recipeId: true,
              name: true,
              coverImageUrl: true,
              energyDensityKcalPerKg: true,
            },
          })
        : [];
    const latestPublicById = new Map<string, (typeof publicRecipes)[number]>();
    for (const r of publicRecipes) {
      if (!latestPublicById.has(r.recipeId)) {
        latestPublicById.set(r.recipeId, r);
      }
    }

    return rawDishes.map((dish: any) => {
      const live = latestPublicById.get(dish.recipeId);
      return {
        recipeId: dish.recipeId,
        name: dish.name ?? live?.name ?? '未知食谱',
        coverImageUrl: dish.coverImageUrl ?? live?.coverImageUrl ?? null,
        mainIngredientsSummary: dish.mainIngredientsSummary ?? null,
        energyDensityKcalPerKg: live?.energyDensityKcalPerKg ?? null,
        isAvailable: Boolean(live),
      };
    });
  }

  /**
   * 订单项里展示的"品种"（2026-10-30）。
   *
   * 以前只取 `customBreedName`（顾客自己填的"其他品种"）——
   * 正经登记过品种的狗，这里全都是 undefined，
   * 员工在详情页只能看到"给 么鸡 · 6.4kg"，不知道是什么狗。
   */
  private async resolveDogBreedName(dog: any): Promise<string | undefined> {
    if (!dog) return undefined;
    if (dog.customBreedName) return dog.customBreedName;
    if (!dog.breedId) return undefined;
    const breed = await this.prisma.dogBreed.findUnique({
      where: { id: dog.breedId },
      select: { name: true },
    });
    return breed?.name ?? undefined;
  }

  private async mapOrderItemToDto(
    item: OrderItem,
    totalPrice?: number,
    itemPricing?: ResolvedOrderItemPricing,
  ): Promise<OrderItemDto> {
    // Fetch dog information if dogId is present
    let dogInfo = undefined;
    if (item.dogId) {
      const dog = await this.dogRepository.findById(item.dogId);
      if (dog) {
        dogInfo = {
          id: dog.id,
          name: dog.name,
          breedName: await this.resolveDogBreedName(dog),
          weightKg: dog.currentWeightKg,
          gender: dog.gender,
        };
      }
    }

    console.log(
      '[mapOrderItemToDto] Item ID:',
      item.id,
      'dogId:',
      item.dogId,
      'dogInfo:',
      dogInfo,
      'totalPrice:',
      totalPrice,
    );

    return {
      id: item.id,
      orderId: item.orderId,
      dogId: item.dogId,
      recipeSnapshot: item.recipeSnapshot,
      quantityG: item.quantityG,
      packageCount: item.packageCount,
      packageSpecG: item.packageSpecG,
      packagePlan: item.packagePlan ?? null,
      cookingMethod: item.cookingMethod ?? null,
      customRequirements: item.customRequirements,
      dailyIntakeG: item.dailyIntakeG,
      dog: dogInfo,
      totalPrice: totalPrice,
      ...(itemPricing
        ? {
            itemDisplayTotal: itemPricing.itemDisplayTotal,
            itemOriginalTotal: itemPricing.itemOriginalTotal,
            discountRate: itemPricing.discountRate,
            discountTag: itemPricing.discountTag,
            discountAmount: itemPricing.discountAmount,
          }
        : {}),
    };
  }

  private async mapOrderToSummaryDto(order: Order): Promise<OrderSummaryDto> {
    const isTastingPack = order.type === OrderType.TASTING_PACK;
    const totalPackageCount = (order.items ?? []).reduce(
      (sum, it) => sum + (Number(it.packageCount) || 0),
      0,
    );
    const totalQuantityG = (order.items ?? []).reduce(
      (sum, it) => sum + (Number(it.quantityG) || 0),
      0,
    );
    const summaryPricingMap =
      order.type === OrderType.FRESH_FOOD
        ? resolveOrderItemPricingMap(order)
        : new Map();
    const itemsSummary =
      order.type === OrderType.FRESH_FOOD && (order.items?.length ?? 0) > 0
        ? order.items.map((it) => {
            const snap = (it.recipeSnapshot ?? {}) as Record<string, any>;
            const priced = summaryPricingMap.get(it.id);
            return {
              recipeId: String(snap.recipeId || snap.id || ''),
              recipeName: String(snap.name || ''),
              quantityG: Number(it.quantityG) || 0,
              packageCount: Number(it.packageCount) || 0,
              packageSpecG: Number(it.packageSpecG) || 0,
              packagePlan: it.packagePlan ?? null,
              dailyIntakeG: it.dailyIntakeG ?? null,
              discountRate: priced?.discountRate ?? 1,
              discountTag: priced?.discountTag ?? '',
              itemDisplayTotal: priced?.itemDisplayTotal,
            };
          })
        : undefined;
    let tastingPackCode: string | null | undefined;
    let tastingPackSets: number | null | undefined;
    let multiRecipeIds: string[] | undefined;
    let multiRecipeCount: number | undefined;

    if (order.type === OrderType.FRESH_FOOD && order.items.length > 1) {
      multiRecipeCount = order.items.length;
      multiRecipeIds = Array.from(
        new Set(
          order.items
            .map((it) => {
              const snap = (it.recipeSnapshot ?? {}) as Record<string, any>;
              return snap.recipeId || snap.id || null;
            })
            .filter((id): id is string => typeof id === 'string' && id.length > 0),
        ),
      );
    }

    // Get first item with dog info if available
    let firstItem = undefined;
    if (order.items && order.items.length > 0) {
      const item = order.items[0];
      const snap = (item.recipeSnapshot ?? {}) as Record<string, any>;

      if (isTastingPack) {
        const dishes = Array.isArray(snap.dishes) ? snap.dishes : [];
        const bagsPerRecipe = Math.max(1, Number(snap.bagsPerRecipe) || 1);
        const perSet = Math.max(1, dishes.length * bagsPerRecipe);
        tastingPackCode = snap.tastingPackCode ?? null;
        tastingPackSets =
          dishes.length > 0
            ? Math.max(1, Math.round((Number(item.packageCount) || 0) / perSet))
            : 1;
      }

      // Fetch dog information if dogId is present
      let dogInfo = undefined;
      if (item.dogId) {
        const dog = await this.dogRepository.findById(item.dogId);
        if (dog) {
          dogInfo = {
            id: dog.id,
            name: dog.name,
            breedName: await this.resolveDogBreedName(dog),
            weightKg: dog.currentWeightKg,
            gender: dog.gender,
            mealsPerDay: dog.mealsPerDay,
          };
        }
      }

      // Fetch cover image using Prisma directly
      let coverImageUrl: string | undefined = undefined;
      if (isTastingPack) {
        const packId = item.tastingPackId || snap.id;
        if (packId && this.prisma.tastingPack?.findUnique) {
          try {
            const pack = await this.prisma.tastingPack.findUnique({
              where: { id: packId },
              select: { coverImageUrl: true },
            });
            if (pack?.coverImageUrl) {
              coverImageUrl = pack.coverImageUrl.replace('http://', 'https://');
            }
          } catch {
            // Ignore lookup failure and fall back to dish snapshot cover
          }
        }
        if (!coverImageUrl && Array.isArray(snap.dishes) && snap.dishes[0]?.coverImageUrl) {
          coverImageUrl = String(snap.dishes[0].coverImageUrl).replace(
            'http://',
            'https://',
          );
        }
      } else if (item.recipeSnapshot?.id) {
        try {
          let recipe = await this.prisma.recipe.findUnique({
            where: { id: item.recipeSnapshot.id },
            select: { coverImageUrl: true },
          });

          // If not found by ID, try to find by recipe name (data consistency workaround)
          if (!recipe && item.recipeSnapshot.name) {
            recipe = await this.prisma.recipe.findFirst({
              where: { name: item.recipeSnapshot.name },
              select: { coverImageUrl: true },
            });
          }

          if (recipe) {
            coverImageUrl = recipe.coverImageUrl?.replace(
              'http://',
              'https://',
            );
          }
        } catch (error: any) {
          // Recipe might be deleted, ignore error
        }
      }

      firstItem = {
        dog: dogInfo,
        recipeSnapshot: item.recipeSnapshot
          ? {
              id: item.recipeSnapshot.id,
              name: item.recipeSnapshot.name,
              coverImageUrl,
              series_life_stage: item.recipeSnapshot.series_life_stage ?? null,
              series_life_stage_label:
                item.recipeSnapshot.series_life_stage_label ?? null,
            }
          : undefined,
        packageCount: item.packageCount,
        packageSpecG: item.packageSpecG,
        packagePlan: item.packagePlan ?? null,
        dailyIntakeG: item.dailyIntakeG,
        tastingPackId: item.tastingPackId ?? null,
      };
    }

    // Get address info if addressId is present
    const address = undefined;
    if (order.addressId) {
      // TODO: Fetch address from repository when address module is available
      // For now, we'll return undefined
    }

    const paymentWindow =
      order.status === OrderStatus.PENDING_PAYMENT
        ? await this.wechatPaymentService.getPaymentWindowForOrder(
            order.createdAt,
          )
        : {
            paymentDeadline: null,
            paymentRemainingSeconds: null,
            paymentTimeoutMinutes: null,
            paymentAutoCloseEnabled: null,
          };
    const refundStatus = await this.getRefundStatusForResponse(order);

    return {
      id: order.id,
      status: order.status,
      type: order.type,
      cancellationReason: order.cancellationReason ?? null,
      aftersaleType: order.aftersaleType ?? null,
      // 补发单：顾客列表要能标出"这是免费补寄的一单"，否则会被当成又下了一单
      reshipFromOrderId: order.reshipFromOrderId ?? null,
      isSelfUse: Boolean(order.isSelfUse),
      // 2026-10-30：列表卡片要能报单号、给出预计发货日、显示运单。
      // 老订单 orderNo 可能为 null，前端整行不渲染。
      orderNo: order.orderNo ?? null,
      estimatedShippingDate: order.promisedShippingDate
        ? order.promisedShippingDate.toISOString()
        : computeEstimatedShippingDate(order.targetProductionDate),
      trackingNumber: order.trackingNumber ?? null,
      carrierCode: order.carrierCode ?? null,
      totalAmount: order.totalAmount ?? order.amountTotal,
      itemCount: order.items.length,
      totalPackageCount,
      totalQuantityG,
      ...(itemsSummary ? { itemsSummary } : {}),
      ...(tastingPackCode !== undefined ? { tastingPackCode } : {}),
      ...(tastingPackSets !== undefined ? { tastingPackSets } : {}),
      ...(multiRecipeIds ? { multiRecipeIds } : {}),
      ...(multiRecipeCount !== undefined ? { multiRecipeCount } : {}),
      createdAt: order.createdAt.toISOString(),
      paymentDeadline: paymentWindow.paymentDeadline,
      paymentRemainingSeconds: paymentWindow.paymentRemainingSeconds,
      paymentTimeoutMinutes: paymentWindow.paymentTimeoutMinutes,
      paymentAutoCloseEnabled: paymentWindow.paymentAutoCloseEnabled,
      paymentMethod: order.paymentMethod ?? null,
      transactionId: order.transactionId ?? null,
      paymentStatus: order.paymentStatus ?? null,
      refundStatus,
      firstItem,
      address,
    };
  }

  private executeCustomerPaidOrderCancel(
    orderId: string,
    customerId: string,
    reason: string,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    const existing = this.inFlightCustomerPaidCancels.get(orderId);
    if (existing) {
      return existing;
    }

    const task = (async (): Promise<
      ApiResponseDto<OrderDto> | ApiResponseDto<null>
    > => {
      const checkedOrder =
        await this.orderService.prepareCustomerPaidOrderCancel(
          orderId,
          customerId,
        );

      const cleanReason =
        reason && reason.trim() ? reason.trim().slice(0, 200) : '用户主动取消';

      const refundResult = await this.wechatPaymentService.createRefund({
        orderId: checkedOrder.id,
        amount: checkedOrder.amountTotal,
        reason: cleanReason,
        adminId: null,
        source: 'CUSTOMER_CANCEL',
        cancelOrder: true,
      });

      const refreshedOrder =
        (await this.orderService.getOrderById(checkedOrder.id)) ?? checkedOrder;
      const response = await this.mapOrderToDto(refreshedOrder);

      if (!response.refundStatus && refundResult) {
        const refundStatusCode = String(refundResult.status || 'PROCESSING');
        const isSuccess = refundStatusCode === 'SUCCESS';
        const nowIso = new Date().toISOString();
        response.refundStatus = {
          exists: true,
          success: isSuccess,
          status: refundStatusCode,
          statusText: isSuccess
            ? '微信原路退款成功'
            : '退款处理中，预计很快原路退回',
          amount: checkedOrder.amountTotal,
          outRefundNo: refundResult.outRefundNo ?? null,
          refundId: refundResult.refundId ?? null,
          successTime: isSuccess ? nowIso : null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      const isInFlight =
        response.refundStatus != null &&
        !response.refundStatus.success &&
        ['PROCESSING', 'PENDING'].includes(response.refundStatus.status);

      return ApiResponseDto.success(
        response,
        isInFlight ? '退款处理中，请勿重复提交' : 'Success',
      );
    })();

    this.inFlightCustomerPaidCancels.set(orderId, task);
    return task.finally(() => {
      if (this.inFlightCustomerPaidCancels.get(orderId) === task) {
        this.inFlightCustomerPaidCancels.delete(orderId);
      }
    });
  }

  private async getRefundStatusForResponse(order: Order) {
    if (order.paymentMethod !== 'WECHAT_PAY') {
      return null;
    }

    return this.orderService.getOrderRefundStatus(order.id);
  }

  /**
   * Mark order as freezing (急冻中待发货)
   * Phase 9.1: Staff endpoint to mark order as freezing after production photos uploaded
   */
  @Post(':id/freezing')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Mark order as freezing (急冻中待发货)' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Order marked as freezing successfully',
    type: OrderDto,
  })
  async markAsFreezing(
    @Param('id') orderId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const order = await this.orderService.markAsFreezing(orderId, user.userId);
    return this.mapOrderToDto(order);
  }

  /**
   * Apply for aftersale (申请售后)
   * Phase 9.1: Customer endpoint to apply for aftersale
   */
  @Post(':id/aftersale')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Apply for aftersale (申请售后)' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({ type: CreateAftersaleDto })
  @ApiResponse({
    status: 200,
    description: 'Aftersale request created successfully',
    type: OrderDto,
  })
  async applyForAftersale(
    @Param('id') orderId: string,
    @Body() dto: CreateAftersaleDto,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const order = await this.orderService.applyForAftersale(
        orderId,
        user.userId,
        dto.type as any,
        dto.reason,
        dto.photos || [],
        dto.orderItemIds,
      );
      return ApiResponseDto.success(await this.mapOrderToDto(order));
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error instanceof InvalidStateTransitionError ||
        error instanceof ValidationError
      ) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  /**
   * Resolve aftersale (解决售后)
   * Phase 9.1: Admin/Staff endpoint to resolve aftersale request
   */
  @Post(':id/aftersale/resolve')
  @UseGuards(AuthGuard, StaffGuard)
  @ApiOperation({ summary: 'Resolve aftersale (解决售后)' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({ type: ResolveAftersaleDto })
  @ApiResponse({
    status: 200,
    description: 'Aftersale resolved successfully',
    type: OrderDto,
  })
  async resolveAftersale(
    @Param('id') orderId: string,
    @Body() dto: ResolveAftersaleDto,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      let adminNote = dto.adminNote;
      let isPartialRefund = false;
      let effectiveRefundAmount: number | undefined;
      let sanitizedDtoOrderItemIds: string[] | undefined = undefined;
      if (Array.isArray(dto.orderItemIds) && dto.orderItemIds.length > 0) {
        sanitizedDtoOrderItemIds = Array.from(
          new Set(
            dto.orderItemIds.map((id) => String(id).trim()).filter(Boolean),
          ),
        );
      }

      if (dto.resolutionType === 'refunded') {
        if (user.role !== 'ADMIN') {
          return ApiResponseDto.error(403, '退款申请仅管理员可以审核');
        }
        const order = await this.orderRepository.findById(orderId);
        if (!order) {
          return ApiResponseDto.error(404, `Order not found: ${orderId}`);
        }
        if (order.status !== OrderStatus.AFTERSALE) {
          return ApiResponseDto.error(
            400,
            '当前订单不在售后处理中，请刷新后确认是否已处理完成',
          );
        }

        const validOrderItemIds = new Set(
          (order.items ?? []).map((it) => it.id),
        );
        if (sanitizedDtoOrderItemIds) {
          const invalidItem = sanitizedDtoOrderItemIds.find(
            (id) => !validOrderItemIds.has(id),
          );
          if (invalidItem) {
            return ApiResponseDto.error(
              400,
              '所选退款食谱不属于当前订单，请刷新页面后重试',
            );
          }
        }

        // 计算已成功退款 + 处理中退款 + 线下退款，支持多食谱订单分次部分退款
        const existingRefundRecords =
          await this.orderService.getOrderRefundRecords(orderId);
        const inFlightRecord = existingRefundRecords.find((r) =>
          ['PENDING', 'PROCESSING'].includes(
            String(r.status || '').toUpperCase(),
          ),
        );
        const aftersaleCycleKey = `${order.id}:${order.aftersaleSince ? order.aftersaleSince.toISOString() : 'legacy'}`;
        if (
          inFlightRecord &&
          (inFlightRecord as any).aftersaleCycleKey !== aftersaleCycleKey
        ) {
          return ApiResponseDto.error(
            400,
            '该订单上一笔微信退款正在处理中，请等待微信确认后再发起下一笔退款',
          );
        }

        const alreadyRefunded =
          Math.round(
            existingRefundRecords
              .filter((r) => r.success)
              .reduce((sum, r) => sum + (Number(r.amount) || 0), 0) * 100,
          ) / 100;
        let offlineRefunded = 0;
        if ((this.prisma as any)?.orderOfflineRefund?.aggregate) {
          try {
            const agg = await (
              this.prisma as any
            ).orderOfflineRefund.aggregate({
              where: { orderId, voidedAt: null },
              _sum: { amount: true },
            });
            offlineRefunded =
              Math.round(Number(agg?._sum?.amount ?? 0) * 100) / 100;
          } catch {
            offlineRefunded = 0;
          }
        }
        const totalPriorRefunded =
          Math.round((alreadyRefunded + offlineRefunded) * 100) / 100;
        const remainingRefundable = Math.max(
          0,
          Math.round(
            (Number(order.amountTotal) - totalPriorRefunded) * 100,
          ) / 100,
        );

        const targetOrderItemIds =
          sanitizedDtoOrderItemIds && sanitizedDtoOrderItemIds.length > 0
            ? sanitizedDtoOrderItemIds
            : Array.isArray(order.aftersaleOrderItemIds) &&
                order.aftersaleOrderItemIds.length > 0
              ? Array.from(new Set(order.aftersaleOrderItemIds))
              : [];

        // 跨菜品防重复赔付：禁止对已安排重做或已退款的菜品再次发起按菜退款
        if (
          targetOrderItemIds.length > 0 &&
          typeof (this.orderService as any).getCompensatedOrderItemState ===
            'function'
        ) {
          const compensated = await (
            this.orderService as any
          ).getCompensatedOrderItemState(order);
          const itemById = new Map(
            (order.items ?? []).map((it) => [it.id, it]),
          );
          for (const itemId of targetOrderItemIds) {
            const dishName =
              itemById.get(itemId)?.recipeSnapshot?.name || itemId;
            if (compensated.remadeItemIds?.has(itemId)) {
              return ApiResponseDto.error(
                400,
                `食谱「${dishName}」已安排过免费重做，不可重复退款`,
              );
            }
            if (compensated.refundedItemIds?.has(itemId)) {
              return ApiResponseDto.error(
                400,
                `食谱「${dishName}」已办理退款，不可重复退款`,
              );
            }
          }
        }

        if (dto.refundAmount !== undefined && dto.refundAmount !== null) {
          effectiveRefundAmount = Number(dto.refundAmount);
        } else if (
          targetOrderItemIds.length > 0 &&
          targetOrderItemIds.length < order.items.length
        ) {
          const itemPricingMap = resolveOrderItemPricingMap(order);
          const selectedSum =
            Math.round(
              targetOrderItemIds.reduce(
                (sum, id) =>
                  sum + (itemPricingMap.get(id)?.itemDisplayTotal ?? 0),
                0,
              ) * 100,
            ) / 100;
          effectiveRefundAmount = Math.min(remainingRefundable, selectedSum);
        } else {
          effectiveRefundAmount =
            totalPriorRefunded > 0 ? remainingRefundable : order.amountTotal;
        }

        const refund = await this.wechatPaymentService.createRefund({
          orderId,
          amount: effectiveRefundAmount,
          reason: dto.adminNote || order.aftersaleReason || '售后退款',
          adminId: user.userId,
          source: 'AFTERSALE_APPROVE',
          orderItemIds: targetOrderItemIds,
          aftersaleCycleKey,
        });
        const cumulativeAfterThis =
          Math.round((totalPriorRefunded + effectiveRefundAmount) * 100) / 100;
        isPartialRefund = cumulativeAfterThis + 0.005 < Number(order.amountTotal);
        const refundNote = isPartialRefund
          ? `微信原路部分退款已发起（¥${effectiveRefundAmount.toFixed(2)}）；退款单号：${refund.outRefundNo}`
          : `微信原路退款已发起；退款单号：${refund.outRefundNo}`;
        adminNote = [dto.adminNote, refundNote].filter(Boolean).join('\n');
      }

      const order = await this.orderService.resolveAftersale(
        orderId,
        dto.resolutionType,
        user.userId,
        adminNote,
        user.role,
        dto.targetProductionDate
          ? new Date(`${dto.targetProductionDate}T00:00:00`)
          : undefined,
        dto.reshipSets,
        {
          orderItemIds: sanitizedDtoOrderItemIds ?? dto.orderItemIds,
          isPartialRefund,
          refundAmount: effectiveRefundAmount,
        },
      );

      // 「安排重做」会新建一张 0 元重做单，单号要回传给后台展示
      const remakeOrder = (order as any).__remakeOrder;
      // 「免费补发」同理，新建的是一张 0 元现货补发单
      const reshipOrder = (order as any).__reshipOrder;
      const orderDto: any = await this.mapOrderToDto(order);
      return ApiResponseDto.success({
        ...orderDto,
        remakeOrderId: remakeOrder?.id ?? null,
        remakeOrderNo: remakeOrder?.orderNo ?? null,
        reshipOrderId: reshipOrder?.id ?? null,
        reshipOrderNo: reshipOrder?.orderNo ?? null,
        reshipOrder:
          reshipOrder === undefined
            ? null
            : {
                id: reshipOrder.id,
                orderNo: reshipOrder.orderNo,
                amountTotal: Number(reshipOrder.amountTotal ?? 0),
                status: reshipOrder.status,
              },
      });
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return ApiResponseDto.error(403, error.message);
      }
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error instanceof InvalidStateTransitionError ||
        error instanceof ValidationError
      ) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  @Get('aftersale/refunds')
  @UseGuards(AuthGuard, StaffGuard)
  @ApiOperation({ summary: 'Get refund aftersale records including resolved refunds' })
  @ApiSecurity('X-Customer-Id')
  async getRefundAftersaleRecords(@CurrentUser() user: RequestUser) {
    if (user.role !== 'ADMIN') {
      return ApiResponseDto.success([]);
    }
    const orders = await this.orderService.getRefundAftersaleRecords();
    const data = await Promise.all(orders.map((order) => this.mapOrderToDto(order)));
    return ApiResponseDto.success(data);
  }

  /**
   * 一键补发（免费补发）
   *
   * 试吃装是现货，出了破损/变质/少发时客服直接再寄一份，
   * 不需要顾客先申请售后，也不需要走采购与排产。
   * 系统会建一张 0 元补发单，并从试吃装成品库存扣掉对应套数。
   */
  @Post(':id/reship')
  @UseGuards(AuthGuard, StaffGuard)
  @ApiOperation({ summary: 'Reship order for free (试吃装一键补发)' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({ type: ReshipOrderDto })
  async reshipOrder(
    @Param('id') orderId: string,
    @Body() dto: ReshipOrderDto,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const reshipOrder = await this.orderService.createReshipOrderFrom(
        orderId,
        user.userId,
        { sets: dto.sets, reason: dto.reason },
      );

      return ApiResponseDto.success({
        id: reshipOrder.id,
        orderNo: reshipOrder.orderNo,
        status: reshipOrder.status,
        amountTotal: Number(reshipOrder.amountTotal ?? 0),
        originalOrderId: orderId,
      });
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return ApiResponseDto.error(403, error.message);
      }
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof InvalidStateTransitionError ||
        error instanceof ValidationError
      ) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  /**
   * Get pending aftersale orders
   * Phase 9.1: Admin/Staff endpoint to get list of orders in AFTERSALE status
   */
  @Get('aftersale/pending')
  @UseGuards(AuthGuard, StaffGuard)
  @ApiOperation({ summary: 'Get pending aftersale orders' })
  @ApiSecurity('X-Customer-Id')
  @ApiResponse({
    status: 200,
    description: 'List of pending aftersale orders',
    type: [OrderDto],
  })
  async getPendingAftersales(@CurrentUser() user: RequestUser) {
    const orders = await this.orderService.getPendingAftersales();
    const visibleOrders =
      user.role === 'ADMIN'
        ? orders
        : orders.filter((order) => order.aftersaleType !== 'REFUND');
    const data = await Promise.all(
      visibleOrders.map((order) => this.mapOrderToDto(order)),
    );
    return ApiResponseDto.success(data);
  }

  /**
   * Update order address
   * Only order owner or admin can modify (NOT STAFF)
   */
  @Put(':id/address')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update order address' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        addressId: { type: 'string', description: 'New address ID' },
      },
      required: ['addressId'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Order address updated successfully',
    type: OrderDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request or order status' })
  @ApiResponse({ status: 404, description: 'Order or address not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async updateOrderAddress(
    @Param('id') id: string,
    @Body() body: { addressId: string },
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const updatedOrder = await this.orderService.updateOrderAddress(
        id,
        body.addressId,
        user.userId,
        user.role,
      );
      const response = await this.mapOrderToDto(updatedOrder);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      if (error instanceof InvalidStateTransitionError) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  /**
   * Update order target production date
   * Only order owner or admin can modify (NOT STAFF)
   */
  @Put(':id/production-date')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update order target production date' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        targetProductionDate: {
          type: 'string',
          format: 'date',
          description: 'New target production date (YYYY-MM-DD)',
        },
      },
      required: ['targetProductionDate'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Order target production date updated successfully',
    type: OrderDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid request or order status' })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async updateOrderTargetDate(
    @Param('id') id: string,
    @Body() body: { targetProductionDate: string },
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<OrderDto> | ApiResponseDto<null>> {
    try {
      const targetDate = parseProductionDateInput(body.targetProductionDate);
      if (!targetDate) {
        return ApiResponseDto.error(400, '请选择制作日期');
      }

      const updatedOrder = await this.orderService.updateOrderTargetDate(
        id,
        targetDate,
        user.userId,
        user.role,
      );
      const response = await this.mapOrderToDto(updatedOrder);
      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      if (error instanceof InvalidStateTransitionError) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  /**
   * Generate share token for order photos
   * Only order owner or admin can share
   */
  @Post(':id/share-photos')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Generate share token for order photos' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Order ID' })
  @ApiResponse({
    status: 200,
    description: 'Share token generated successfully',
    type: SharePhotosResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Order not found' })
  @ApiResponse({ status: 400, description: 'Order has no production photos' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async sharePhotos(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<SharePhotosResponseDto> | ApiResponseDto<null>> {
    try {
      // Check if order exists and user has permission
      const order = await this.orderRepository.findById(id);
      if (!order) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      // Check permission: order owner or staff workspace users can share
      // Note: role comparison is case-insensitive to handle both 'admin' and 'ADMIN'
      const normalizedRole = user.role?.toLowerCase();
      if (
        order.customerId !== user.customerId &&
        normalizedRole !== 'admin' &&
        normalizedRole !== 'staff'
      ) {
        return ApiResponseDto.error(
          403,
          "You do not have permission to share this order's photos",
        );
      }

      // Check if order has production photos (stored in PackagingUnit)
      // Get order items first
      const orderItems = await this.prisma.orderItem.findMany({
        where: { orderId: id },
        select: { id: true },
      });

      if (!orderItems || orderItems.length === 0) {
        return ApiResponseDto.error(400, 'This order has no items');
      }

      const orderItemIds = orderItems.map((item) => item.id);

      // Find packaging units that contain these order items
      const packagingUnits = await this.prisma.packagingUnit.findMany({
        where: {
          sourceOrderItemIds: {
            hasSome: orderItemIds,
          },
        },
        select: {
          photosCooked: true,
          photosPortioned: true,
          photosRaw: true,
        },
      });

      // Check if any photos exist
      let hasPhotos = false;
      for (const unit of packagingUnits) {
        if (
          (unit.photosRaw && unit.photosRaw.length > 0) ||
          (unit.photosCooked && unit.photosCooked.length > 0) ||
          (unit.photosPortioned && unit.photosPortioned.length > 0)
        ) {
          hasPhotos = true;
          break;
        }
      }

      if (!hasPhotos) {
        return ApiResponseDto.error(
          400,
          'This order has no production photos to share',
        );
      }

      // Generate random token (32 characters)
      const crypto = require('crypto');
      const token = crypto.randomBytes(16).toString('hex');

      // Set expiration time (7 days from now)
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      // Save token to database
      await this.prisma.photoShareToken.create({
        data: {
          orderId: id,
          token: token,
          expiresAt: expiresAt,
          createdBy: user.userId,
        },
      });

      const response: SharePhotosResponseDto = {
        token: token,
        expiresAt: expiresAt,
      };

      return ApiResponseDto.success(response);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (error instanceof BadRequestException) {
        return ApiResponseDto.error(400, error.message);
      }
      throw error;
    }
  }

  private async findSnapshotByItemId(
    itemId: string,
  ): Promise<RecipeSnapshot | null> {
    // Search through all orders to find the item
    // TODO: In real implementation, add findOrderItemById to repository for efficiency
    // For now, we search by iterating through orders by status
    // Phase 9: Simplified status list (removed READY_FOR_PACKAGING, READY_FOR_SHIPMENT)
    const statusesToSearch = [
      OrderStatus.INIT,
      OrderStatus.PENDING_PAYMENT,
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      OrderStatus.IN_PRODUCTION,
      OrderStatus.FREEZING,
      OrderStatus.SHIPPED,
      OrderStatus.COMPLETED,
    ];

    for (const status of statusesToSearch) {
      const orders = await this.orderRepository.findByStatus(status);
      for (const order of orders) {
        const item = order.items.find((i: OrderItem) => i.id === itemId);
        if (item) {
          return item.recipeSnapshot;
        }
      }
    }

    return null;
  }
}
