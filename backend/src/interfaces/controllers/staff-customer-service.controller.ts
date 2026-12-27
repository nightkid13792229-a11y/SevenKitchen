import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  OrderService,
  normalizeOfflinePaymentChannel,
} from '../../application/order/order.service';
import { isOfflinePaymentMethod } from '../../application/finance/finance-categories';
import { normalizeFinanceAccount } from '../../application/finance/finance-accounts';
import { AddressService } from '../../application/address/address.service';
import { parseProductionDateInput } from '../../application/order/production-date';
import { getRecipeLifeStageShortLabel } from '../../domain/recipe/enums';
import { ApiResponseDto } from '../dto/common/response.dto';
import { resolveOrderItemPricingMap } from '../../domain/order/order-item-pricing.util';
import { AuthGuard, CurrentUser, type RequestUser } from '../auth';
import { AdminGuard, StaffGuard } from '../guards/role.guard';

const LOCKED_ADDRESS_STATUSES = new Set(['SHIPPED', 'COMPLETED', 'CANCELLED']);
const LOCKED_AMOUNT_STATUSES = new Set(['SHIPPED', 'COMPLETED', 'CANCELLED']);

function toNumber(value: any): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  if (typeof value?.toNumber === 'function') return value.toNumber();
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function normalizeAddress(address: any) {
  if (!address) return null;
  return {
    id: address.id ?? null,
    recipientName: address.recipientName ?? '',
    phone: address.phone ?? '',
    region: address.region ?? null,
    regionText: [address.region?.province, address.region?.city, address.region?.district]
      .filter(Boolean)
      .join(' '),
    detailAddress: address.detail ?? address.detailAddress ?? '',
  };
}

function normalizeAddressOption(address: any) {
  const region = address.region ?? null;
  return {
    id: address.id,
    userId: address.userId,
    recipientName: address.recipientName ?? '',
    phone: address.phone ?? '',
    region,
    regionText: [region?.province, region?.city, region?.district]
      .filter(Boolean)
      .join(' '),
    detail: address.detail ?? '',
    isDefault: Boolean(address.isDefault),
  };
}

function normalizeRecipeOption(recipe: any) {
  const isPrivateCustom = recipe.status === 'PRIVATE_CUSTOM';
  return {
    id: recipe.recipeId,
    internalId: recipe.id,
    version: recipe.version,
    name: recipe.name,
    status: recipe.status,
    sourceLabel: isPrivateCustom ? '专属成品' : '公开成品',
    coverImageUrl: recipe.coverImageUrl?.replace('http://', 'https://') ?? null,
    applicableLifeStages: recipe.applicableLifeStages ?? [],
    targetHealthTags:
      recipe.healthTagAssignments?.map(
        (assignment: { healthTagId: string }) => assignment.healthTagId,
      ) ?? [],
    energyDensityKcalPerKg: toNumber(recipe.energyDensityKcalPerKg),
    customerOwnerId: recipe.customerOwnerId ?? null,
    customerDogId: recipe.customerDogId ?? null,
    isCustomRecipe: Boolean(recipe.isCustomRecipe),
    seriesLifeStage: recipe.seriesLifeStage ?? null,
  };
}

@ApiTags('Staff Customer Service')
@Controller('api/v1/staff/customer-service')
@UseGuards(AuthGuard, StaffGuard)
export class StaffCustomerServiceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orderService: OrderService,
    private readonly addressService: AddressService,
  ) {}

  @Get('customers/search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Search customers and dogs for staff workflows' })
  async searchCustomers(@Query() query: { keyword?: string }) {
    const keyword = String(query.keyword || '').trim();
    if (!keyword) {
      return ApiResponseDto.success([]);
    }

    const customers = await this.prisma.user.findMany({
      where: {
        role: 'CUSTOMER',
        status: 'ACTIVE',
        OR: [
          { phone: { contains: keyword } },
          { nickname: { contains: keyword, mode: 'insensitive' } },
          {
            dogs: {
              some: { name: { contains: keyword, mode: 'insensitive' } },
            },
          },
          { orders: { some: { id: { contains: keyword } } } },
          // 无账号顾客（isGuest）的 phone 恒为 null，手机号只存在这里。
          // 电话打来下单的顾客，就靠这两个字段被搜到。
          { guestContactPhone: { contains: keyword } },
          {
            guestContactName: {
              contains: keyword,
              mode: 'insensitive',
            },
          },
        ],
      },
      select: {
        id: true,
        nickname: true,
        phone: true,
        avatarUrl: true,
        isGuest: true,
        guestContactName: true,
        guestContactPhone: true,
        dogs: {
          select: {
            id: true,
            name: true,
            breedId: true,
            customBreedName: true,
            currentWeightKg: true,
            mealsPerDay: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });

    const breedIds = Array.from(
      new Set(
        customers
          .flatMap((customer) => customer.dogs.map((dog) => dog.breedId))
          .filter(Boolean),
      ),
    );
    const breeds = breedIds.length
      ? await this.prisma.dogBreed.findMany({
          where: { id: { in: breedIds } },
          select: { id: true, name: true },
        })
      : [];
    const breedMap = new Map(breeds.map((breed) => [breed.id, breed.name]));

    return ApiResponseDto.success(
      customers.map((customer) => ({
        id: customer.id,
        nickname: customer.nickname,
        phone: customer.phone,
        avatarUrl: customer.avatarUrl,
        isGuest: Boolean(customer.isGuest),
        guestContactName: customer.guestContactName ?? null,
        guestContactPhone: customer.guestContactPhone ?? null,
        dogs: customer.dogs.map((dog) => ({
          id: dog.id,
          name: dog.name,
          breedName: dog.customBreedName || breedMap.get(dog.breedId) || null,
          currentWeightKg: dog.currentWeightKg,
          mealsPerDay: dog.mealsPerDay,
        })),
      })),
    );
  }

  @Get('customers/:customerId/addresses')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List customer addresses for staff assisted orders' })
  async listCustomerAddresses(@Param('customerId') customerId: string) {
    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, role: true },
    });
    if (!customer || customer.role !== 'CUSTOMER') {
      return ApiResponseDto.error(404, 'Customer not found');
    }

    const addresses = await this.prisma.address.findMany({
      where: { userId: customerId },
      orderBy: [{ isDefault: 'desc' }, { recipientName: 'asc' }],
    });

    return ApiResponseDto.success(addresses.map(normalizeAddressOption));
  }

  @Post('orders/assisted')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create staff-assisted offline-payment order' })
  async createAssistedOrder(
    @Body() body: any,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const customerId = String(body.customerId || '').trim();
      const amountAdjustReason = String(body.amountAdjustReason || '').trim();
      const rawActualAmount = body.actualAmount;
      const actualAmount =
        rawActualAmount === undefined ||
        rawActualAmount === null ||
        rawActualAmount === ''
          ? undefined
          : Number(rawActualAmount);
      if (
        actualAmount !== undefined &&
        (!Number.isFinite(actualAmount) || actualAmount < 0)
      ) {
        return ApiResponseDto.error(400, '请填写正确的收款金额');
      }
      const dogId = String(body.dogId || '').trim();
      const addressId = body.addressId ? String(body.addressId).trim() : undefined;
      const items = Array.isArray(body.items) ? body.items : [];

      if (!customerId || !dogId || items.length === 0) {
        return ApiResponseDto.error(400, 'customerId, dogId and items are required');
      }
      if (!addressId) {
        // 成品鲜食要冷链发货；没有地址的单既发不出去，也会被算成免运费。
        return ApiResponseDto.error(400, '请选择收货地址');
      }

      // 渠道必须在任何写入之前校验：非法渠道直接 400，
      // 否则订单先落库、再报错，前端一重试就会多建一张单。
      const channel = normalizeOfflinePaymentChannel(
        body.paymentChannel ?? body.channel,
      );
      // 收款账户同样是「先校验后落库」：非法账户直接 400，不留下半张单。
      const paymentAccount = normalizeFinanceAccount(body.paymentAccount);
      const collected = body.collected !== false;

      const dog = await this.prisma.dog.findUnique({
        where: { id: dogId },
        select: { id: true, ownerId: true },
      });
      if (!dog) {
        return ApiResponseDto.error(404, 'Dog not found');
      }
      if (dog.ownerId !== customerId) {
        return ApiResponseDto.error(400, 'Dog does not belong to this customer');
      }

      if (addressId) {
        const address = await this.prisma.address.findUnique({
          where: { id: addressId },
          select: { id: true, userId: true },
        });
        if (!address) {
          return ApiResponseDto.error(404, 'Address not found');
        }
        if (address.userId !== customerId) {
          return ApiResponseDto.error(400, 'Address does not belong to this customer');
        }
      }

      /**
       * 实收与系统报价不一致时，必须写一句原因。
       *
       * 这里先用 STAFF_PREVIEW 算一遍系统报价（不落价格快照），
       * 才建单 —— 否则金额校验只能放在下单之后，一旦拦下就留下
       * 一张建了一半的草稿单。
       */
      if (actualAmount !== undefined) {
        const preview = await this.orderService.previewPricing({
          customerId,
          dogId,
          type: body.type || 'FRESH_FOOD',
          pricingPurpose: 'STAFF_PREVIEW',
          addressId,
          items,
        } as any);
        const systemAmount = toNumber(preview.amountTotal);
        if (
          Math.abs(systemAmount - actualAmount) > 0.005 &&
          !amountAdjustReason
        ) {
          return ApiResponseDto.error(
            400,
            '实收金额与系统报价不一致，请填写差额原因',
          );
        }
      }

      // 操作人兜底：正常请求一定有 CurrentUser；万一缺失也按 admin 记，
      // 不能用空 id 去拼线下收款流水号。
      const operatorId = user?.userId || 'admin';
      const actor = user.role === 'ADMIN' ? 'admin' : 'staff';
      const createdOrder = await this.orderService.createOrderDraft({
        customerId,
        dogId,
        type: body.type || 'FRESH_FOOD',
        targetProductionDate: parseProductionDateInput(
          body.targetProductionDate,
        ),
        // 内部代客下单不受顾客「早上 6 点后最早次日」限制，可以约今天
        actorRole: actor,
        items,
        addressId,
      });

      await this.orderService.confirmOrder(createdOrder.id, actor, operatorId);

      if (actualAmount !== undefined) {
        await this.orderService.updateOrderAmount(createdOrder.id, actualAmount);
      }

      const auditLine = [
        `[代客下单] ${new Date().toISOString()}`,
        `操作人:${operatorId}`,
        `客户:${customerId}`,
        `狗狗:${dogId}`,
        actualAmount !== undefined
          ? `实际收款:${actualAmount.toFixed(2)}`
          : `实际收款:${toNumber(createdOrder.amountTotal).toFixed(2)}`,
        amountAdjustReason ? `差额原因:${amountAdjustReason}` : '',
        body.recipeSource ? `食谱来源:${String(body.recipeSource)}` : '',
        body.remark ? `备注:${String(body.remark).trim()}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      // 审计进日志表；客服写的「备注」是人话，继续留在 admin_remark 里给生产看。
      await this.prisma.orderOperationLog.create({
        data: {
          orderId: createdOrder.id,
          action: 'ASSISTED_ORDER',
          operatorId,
          reason: body.remark ? String(body.remark).trim() : null,
          rawText: auditLine,
        },
      });
      if (body.remark && String(body.remark).trim()) {
        await this.orderService.updateAdminRemark(
          createdOrder.id,
          [createdOrder.adminRemark, String(body.remark).trim()]
            .filter(Boolean)
            .join('\n'),
        );
      }

      // 代客下单默认「当场已收款」（员工当面收钱），只有显式 collected:false
      // 才留成待付款。实收为空时按订单金额记，避免传 undefined 被当成 0。
      if (collected) {
        const paidOrder = await this.orderService.confirmOfflinePayment(
          createdOrder.id,
          operatorId,
          actualAmount ?? toNumber(createdOrder.amountTotal),
          channel,
          paymentAccount,
        );
        return ApiResponseDto.success(paidOrder);
      }

      // 建单返回的是写库前的 INIT 对象；未收款单已确认成 PENDING_PAYMENT，
      // 返回前回库刷新，别把过期状态交给页面。
      const savedOrder = await this.orderService.getOrderById(createdOrder.id);
      return ApiResponseDto.success(savedOrder ?? createdOrder);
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

  @Get('dogs/:dogId/finished-food-recipe-options')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List finished-food recipe options for staff assisted orders' })
  async listDogFinishedFoodRecipeOptions(
    @Param('dogId') dogId: string,
    @Query() query: { customerId?: string },
  ) {
    const customerId = String(query.customerId || '').trim();
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { id: true, ownerId: true },
    });
    if (!dog) {
      return ApiResponseDto.error(404, 'Dog not found');
    }
    if (customerId && dog.ownerId !== customerId) {
      return ApiResponseDto.error(400, 'Dog does not belong to this customer');
    }

    const ownerId = customerId || dog.ownerId;
    const recipes = await this.prisma.recipe.findMany({
      where: {
        OR: [
          {
            status: 'PUBLIC',
            OR: [
              { seriesId: null },
              {
                series: {
                  is: {
                    businessStatus: 'PUBLIC',
                    status: 'ACTIVE',
                    deletedAt: null,
                  },
                },
              },
            ],
          },
          {
            status: 'PRIVATE_CUSTOM',
            customerOwnerId: ownerId,
            OR: [{ customerDogId: null }, { customerDogId: dogId }],
          },
        ],
      },
      select: {
        id: true,
        recipeId: true,
        version: true,
        name: true,
        status: true,
        coverImageUrl: true,
        applicableLifeStages: true,
        healthTagAssignments: { select: { healthTagId: true } },
        energyDensityKcalPerKg: true,
        customerOwnerId: true,
        customerDogId: true,
        isCustomRecipe: true,
        seriesLifeStage: true,
      },
      orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
    });

    const seenRecipeIds = new Set<string>();
    const latestOptions = recipes
      .filter((recipe) => {
        if (seenRecipeIds.has(recipe.recipeId)) return false;
        seenRecipeIds.add(recipe.recipeId);
        return true;
      })
      .map(normalizeRecipeOption);

    return ApiResponseDto.success(latestOptions);
  }

  @Get('dogs/:dogId/finished-food-history')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get staff-visible finished-food order history for a dog' })
  async listDogFinishedFoodHistory(@Param('dogId') dogId: string) {
    const history = await this.orderService.listDogFinishedFoodHistory(dogId);
    return ApiResponseDto.success(history);
  }

  @Get('orders/:orderId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get customer-service staff order workspace' })
  async getOrderWorkspace(
    @Param('orderId') orderId: string,
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        include: {
          customer: {
            select: {
              id: true,
              nickname: true,
              phone: true,
              avatarUrl: true,
              role: true,
              wechatOpenid: true,
              wechatUnionid: true,
              wechatIdentities: {
                select: {
                  appId: true,
                  openid: true,
                  unionid: true,
                  lastLoginAt: true,
                },
                orderBy: { lastLoginAt: 'desc' },
              },
            },
          },
          address: true,
          items: true,
          statusHistory: {
            orderBy: { timestamp: 'desc' },
            take: 20,
          },
          refundRecords: {
            include: {
              operator: {
                select: {
                  id: true,
                  nickname: true,
                  phone: true,
                  role: true,
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 20,
          },
          settlementAdjustments: {
            orderBy: { createdAt: 'desc' },
            take: 20,
          },
        },
      });

      if (!order) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      const conversations = await this.prisma.customerServiceConversation.findMany({
        where: { orderId },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          sourceType: true,
          sourceTitle: true,
          sourcePath: true,
          status: true,
          assignedStaffId: true,
          metadata: true,
          lastMessageAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const latestRefund = order.refundRecords[0] ?? null;
      const isAdmin = user.role === 'ADMIN';
      const paid = order.paymentStatus === 'SUCCESS' || Boolean(order.paidAt);
      const totalRefunded =
        Math.round(
          order.refundRecords
            .filter((record) => record.success)
            .reduce((sum, record) => sum + toNumber(record.amount), 0) * 100,
        ) / 100;
      const pendingRefundAmount =
        Math.round(
          order.refundRecords
            .filter((record) =>
              ['PENDING', 'PROCESSING'].includes(
                String(record.status || '').toUpperCase(),
              ),
            )
            .reduce((sum, record) => sum + toNumber(record.amount), 0) * 100,
        ) / 100;
      const offlineAgg = await this.prisma.orderOfflineRefund?.aggregate?.({
        where: { orderId, voidedAt: null },
        _sum: { amount: true },
      });
      const offlineRefundedAmount =
        Math.round(toNumber(offlineAgg?._sum?.amount ?? 0) * 100) / 100;
      const remainingRefundable = Math.max(
        0,
        Math.round(
          (toNumber(order.amountTotal) -
            totalRefunded -
            pendingRefundAmount -
            offlineRefundedAmount) *
            100,
        ) / 100,
      );
      const refundedOrderItemIds = Array.from(
        new Set(
          order.refundRecords
            .filter(
              (record) =>
                record.success ||
                ['PENDING', 'PROCESSING'].includes(
                  String(record.status || '').toUpperCase(),
                ),
            )
            .flatMap((record: any) =>
              Array.isArray(record.orderItemIds)
                ? record.orderItemIds.map((id: any) => String(id))
                : [],
            ),
        ),
      );
      const remakeRows =
        (await this.prisma.order?.findMany?.({
          where: {
            remakeFromOrderId: order.id,
            status: { not: 'CANCELLED' as any },
          },
          select: {
            id: true,
            orderNo: true,
            status: true,
            remakeSourceOrderItemIds: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        })) ?? [];
      const remakeOrders = remakeRows.map((row: any) => ({
        id: row.id,
        orderNo: row.orderNo ?? null,
        status: String(row.status),
        remakeSourceOrderItemIds: Array.isArray(row.remakeSourceOrderItemIds)
          ? row.remakeSourceOrderItemIds
          : [],
        createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
      }));
      const itemPricingMap = resolveOrderItemPricingMap({
        items: order.items as any,
        amountTotal: toNumber(order.amountTotal),
        pricingBreakdownSnapshot: order.pricingBreakdownSnapshot as any,
      });
      const isFullyRefundedOrPendingFull = remainingRefundable <= 0.005;
      const hasInFlightRefund = pendingRefundAmount > 0.005;
      const isUnpaid = !paid && ['INIT', 'PENDING_PAYMENT'].includes(order.status);
      const canEditAddress = !LOCKED_ADDRESS_STATUSES.has(order.status);
      const hasRefundRequest =
        order.status === 'AFTERSALE' && order.aftersaleType === 'REFUND';

      return ApiResponseDto.success({
        staff: {
          userId: user.userId,
          role: user.role,
        },
        customer: {
          id: order.customer.id,
          nickname: order.customer.nickname,
          phone: order.customer.phone,
          avatarUrl: order.customer.avatarUrl,
          role: order.customer.role,
          wechatOpenid: order.customer.wechatOpenid,
          wechatUnionid: order.customer.wechatUnionid,
          wechatIdentities: order.customer.wechatIdentities.map((identity) => ({
            ...identity,
            lastLoginAt: toIso(identity.lastLoginAt),
          })),
        },
        order: {
          id: order.id,
          customerId: order.customerId,
          dogId: order.dogId,
          addressId: order.addressId,
          status: order.status,
          type: order.type,
          totalAmount: toNumber(order.totalAmount ?? order.amountTotal),
          amountProduct: toNumber(order.amountProduct),
          amountShipping: toNumber(order.amountShipping),
          amountTotal: toNumber(order.amountTotal),
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          transactionId: order.transactionId,
          paidAt: toIso(order.paidAt),
          createdAt: toIso(order.createdAt),
          targetProductionDate: toIso(order.targetProductionDate),
          shippedAt: toIso(order.shippedAt),
          completedAt: toIso(order.completedAt),
          cancelledAt: toIso(order.cancelledAt),
          cancellationReason: order.cancellationReason,
          cancelledBy: order.cancelledBy,
          trackingNumber: order.trackingNumber,
          carrierCode: order.carrierCode,
          adminRemark: order.adminRemark,
          aftersaleType: order.aftersaleType,
          aftersaleReason: order.aftersaleReason,
          aftersaleSince: toIso(order.aftersaleSince),
          aftersalePhotos: order.aftersalePhotos ?? [],
          aftersaleOrderItemIds: (order as any).aftersaleOrderItemIds ?? [],
          refundedOrderItemIds,
          remakeOrders,
          remakeFromOrderId: order.remakeFromOrderId ?? null,
          refundSummary: {
            totalRefunded,
            pendingRefundAmount,
            offlineRefundedAmount,
            remainingRefundable,
            refundCount: order.refundRecords.filter((r) => r.success).length,
          },
          address:
            normalizeAddress(order.shippingAddressSnapshot) ??
            normalizeAddress(order.address),
          items: order.items.map((item) => {
            const priced = itemPricingMap.get(item.id);
            return {
              id: item.id,
              orderId: item.orderId,
              recipeSnapshot: item.recipeSnapshot,
              quantityG: item.quantityG,
              packageCount: item.packageCount,
              packageSpecG: item.packageSpecG,
              packagePlan: item.packagePlan,
              cookingMethod: item.cookingMethod,
              customRequirements: item.customRequirements,
              dailyIntakeG: item.dailyIntakeG,
              dogId: item.dogId,
              vacuumBagSpec: item.vacuumBagSpec,
              itemDisplayTotal: priced?.itemDisplayTotal,
              itemOriginalTotal: priced?.itemOriginalTotal,
              discountRate: priced?.discountRate,
              discountTag: priced?.discountTag,
              discountAmount: priced?.discountAmount,
            };
          }),
        },
        actionFlags: {
          canEditRemark: true,
          canEditAddress,
          canAdjustPrice: isUnpaid,
          hasRefundRequest,
          canRejectAftersale: order.status === 'AFTERSALE',
          canApproveRefund:
            isAdmin &&
            paid &&
            order.paymentMethod === 'WECHAT_PAY' &&
            !isFullyRefundedOrPendingFull &&
            !hasInFlightRefund,
          canRetryRefund:
            isAdmin &&
            paid &&
            order.paymentMethod === 'WECHAT_PAY' &&
            !isFullyRefundedOrPendingFull &&
            !hasInFlightRefund &&
            Boolean(
              latestRefund &&
                ['FAILED', 'ABNORMAL', 'CLOSED', 'REFUND_ABNORMAL'].includes(
                  latestRefund.status,
                ),
            ),
          refundAdminOnly: true,
        },
        refundRecords: order.refundRecords.map((record) => ({
          id: record.id,
          orderId: record.orderId,
          outTradeNo: record.outTradeNo,
          outRefundNo: record.outRefundNo,
          refundId: record.refundId,
          amount: toNumber(record.amount),
          totalAmount: toNumber(record.totalAmount),
          reason: record.reason,
          source: record.source,
          status: record.status,
          statusText: record.statusText,
          success: record.success,
          operatorId: record.operatorId,
          operatorName: record.operatorNameSnapshot ?? record.operator?.nickname ?? null,
          operatorPhone: record.operator?.phone ?? null,
          operatorRole: record.operator?.role ?? null,
          errorMessage: record.errorMessage,
          requestedAt: toIso(record.requestedAt),
          notifiedAt: toIso(record.notifiedAt),
          successTime: toIso(record.successTime),
          createdAt: toIso(record.createdAt),
          updatedAt: toIso(record.updatedAt),
        })),
        settlementAdjustments: order.settlementAdjustments.map((adjustment) => ({
          id: adjustment.id,
          sourceType: adjustment.sourceType,
          adjustmentType: adjustment.adjustmentType,
          amount: toNumber(adjustment.amount),
          reason: adjustment.reason,
          status: adjustment.status,
          requiresCustomerPayment: adjustment.requiresCustomerPayment,
          visibleToCustomer: adjustment.visibleToCustomer,
          createdBy: adjustment.createdBy,
          createdById: adjustment.createdById,
          settledAt: toIso(adjustment.settledAt),
          createdAt: toIso(adjustment.createdAt),
          updatedAt: toIso(adjustment.updatedAt),
        })),
        statusHistory: order.statusHistory.map((history) => ({
          id: history.id,
          fromStatus: history.fromStatus,
          toStatus: history.toStatus,
          actor: history.actor,
          actorId: history.actorId,
          metadata: history.metadata,
          timestamp: toIso(history.timestamp),
        })),
        conversations: conversations.map((conversation) => ({
          ...conversation,
          lastMessageAt: toIso(conversation.lastMessageAt),
          createdAt: toIso(conversation.createdAt),
          updatedAt: toIso(conversation.updatedAt),
        })),
      });
    } catch (error) {
      throw error;
    }
  }

  @Put('orders/:orderId/remark')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update order customer-service remark' })
  async updateOrderRemark(
    @Param('orderId') orderId: string,
    @Body() body: { adminRemark?: string | null },
  ) {
    try {
      const order = await this.orderService.updateAdminRemark(
        orderId,
        body.adminRemark ?? null,
      );
      return ApiResponseDto.success({ id: order.id, adminRemark: order.adminRemark });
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

  @Put('orders/:orderId/amount')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Adjust unpaid order amount from customer service workspace' })
  async updateUnpaidOrderAmount(
    @Param('orderId') orderId: string,
    @Body() body: { amount?: number; reason?: string },
    @CurrentUser() user: RequestUser,
  ) {
    try {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return ApiResponseDto.error(400, 'Invalid amount');
      }

      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          status: true,
          paymentStatus: true,
          paidAt: true,
          amountTotal: true,
          paymentMethod: true,
          adminRemark: true,
        },
      });

      if (!order) {
        return ApiResponseDto.error(404, 'Order not found');
      }

      if (LOCKED_AMOUNT_STATUSES.has(order.status)) {
        return ApiResponseDto.error(400, 'Shipped, completed, or cancelled orders cannot be adjusted');
      }

      const paid = order.paymentStatus === 'SUCCESS' || Boolean(order.paidAt);
      const offlinePayment = isOfflinePaymentMethod(order.paymentMethod);
      if (paid && !offlinePayment) {
        return ApiResponseDto.error(400, 'Paid online orders cannot be adjusted here');
      }
      if (!paid && !['INIT', 'PENDING_PAYMENT'].includes(order.status)) {
        return ApiResponseDto.error(400, 'Only unpaid orders can be adjusted');
      }

      const oldAmount = toNumber(order.amountTotal);
      await this.orderService.updateOrderAmount(orderId, amount);
      const reason = String(body.reason || '客服改价').trim();
      // 审计只写日志表，不再污染 admin_remark：备注只留人写的话。
      // 生产单打印不显示改价信息（2026-11-07）。
      await this.prisma.orderOperationLog.create({
        data: {
          orderId,
          action: 'PRICE_ADJUST',
          operatorId: user.userId,
          reason,
          beforeAmount: oldAmount,
          afterAmount: amount,
          rawText: [
            `[客服改价] ${new Date().toISOString()}`,
            `操作人:${user.userId}`,
            `金额:${oldAmount.toFixed(2)} -> ${amount.toFixed(2)}`,
            `原因:${reason}`,
          ].join(' '),
        },
      });

      return ApiResponseDto.success({
        id: orderId,
        oldAmount,
        amount,
        reason,
      });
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

  // ===== 代客下单（成品鲜食）· 2026-11-08 =====

  /**
   * 代客下单可选的食谱：橱窗已上架 + **全部**定制食谱（含别人家狗狗的）。
   *
   * 与旧接口 `finished-food-recipe-options` 的区别只有一个：旧接口把定制食谱
   * 限死在"这位顾客的"，而老板要求员工能复用任何一条已经交付过的定制配方。
   * 旧接口保留原样，避免发版窗口里打断线上旧页面。
   */
  @Get('dogs/:dogId/assisted-recipe-options')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin assisted-order recipe options' })
  async listAssistedRecipeOptions(
    @Param('dogId') dogId: string,
    @Query()
    query: {
      customerId?: string;
      keyword?: string;
      ownership?: string;
      page?: string;
      pageSize?: string;
    },
  ) {
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: {
        id: true,
        ownerId: true,
        name: true,
        birthday: true,
        allergyFoods: true,
        lifeStageOverride: true,
      },
    });
    if (!dog) {
      return ApiResponseDto.error(404, 'Dog not found');
    }

    const customerId = String(query.customerId || '').trim() || dog.ownerId;
    const keyword = String(query.keyword || '').trim().toLowerCase();
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));

    // 1) 取候选：橱窗（只在系列已发布时算上架）+ 全部私密定制
    let recipes = await this.prisma.recipe.findMany({
      where: {
        OR: [
          { status: 'PRIVATE_CUSTOM' },
          {
            status: 'PUBLIC',
            OR: [
              { seriesId: null },
              {
                series: {
                  is: {
                    businessStatus: 'PUBLIC',
                    status: 'ACTIVE',
                    deletedAt: null,
                  },
                },
              },
            ],
          },
        ],
      },
      select: {
        id: true,
        recipeId: true,
        version: true,
        name: true,
        status: true,
        coverImageUrl: true,
        applicableLifeStages: true,
        customerOwnerId: true,
        customerDogId: true,
        seriesId: true,
        updatedAt: true,
      },
      orderBy: [{ recipeId: 'asc' }, { version: 'desc' }],
      // ⚠️ 不要加 take：多版本食谱会吃掉配额，超出的部分会**静默消失**，
      // total 也跟着被截断，员工翻页翻不到。当前规模（几百条）全量取回没问题。
    });

    // 2) 同一 recipeId 只留最高版本
    const seen = new Set<string>();
    recipes = recipes.filter((recipe) => {
      if (seen.has(recipe.recipeId)) return false;
      seen.add(recipe.recipeId);
      return true;
    });

    // 3) 剔除顾客自己 DIY 设计的系列（下单链路会拦，摆出来只会让人点了报错）
    //    以及已删除 / 已停用的系列
    const seriesIds = Array.from(
      new Set(recipes.map((r) => r.seriesId).filter(Boolean)),
    ) as string[];
    if (seriesIds.length > 0) {
      const seriesRows = await this.prisma.recipeSeries.findMany({
        where: { id: { in: seriesIds } },
        select: {
          id: true,
          createdBy: true,
          status: true,
          deletedAt: true,
          businessStatus: true,
        },
      });
      const creatorIds = Array.from(
        new Set(seriesRows.map((row) => row.createdBy).filter(Boolean)),
      ) as string[];
      const creators =
        creatorIds.length > 0
          ? await this.prisma.user.findMany({
              where: { id: { in: creatorIds } },
              select: { id: true, role: true },
            })
          : [];
      const creatorRole = new Map(creators.map((row) => [row.id, row.role]));
      const seriesMap = new Map(seriesRows.map((row) => [row.id, row]));

      recipes = recipes.filter((recipe) => {
        if (!recipe.seriesId) return true;
        const series = seriesMap.get(recipe.seriesId);
        if (!series) return true;
        if (series.deletedAt) return false;
        if (series.status && series.status !== 'ACTIVE') return false;
        return creatorRole.get(series.createdBy ?? '') !== 'CUSTOMER';
      });
    }

    // 3.5) 按最近更新时间倒序。之前按 recipeId 升序排，而 recipeId 是随机 UUID，
    //      列表看起来就是乱序的（老板 2026-11-09 在体验版上指出）。
    const updatedAtMs = (value: Date | string | null | undefined) => {
      if (!value) return 0;
      const time = new Date(value).getTime();
      return Number.isNaN(time) ? 0 : time;
    };
    recipes = [...recipes].sort(
      (a, b) => updatedAtMs(b.updatedAt) - updatedAtMs(a.updatedAt),
    );

    // 4) 归属信息（谁的定制、哪只狗）
    const ownerIds = Array.from(
      new Set(recipes.map((r) => r.customerOwnerId).filter(Boolean)),
    ) as string[];
    const ownedDogIds = Array.from(
      new Set(recipes.map((r) => r.customerDogId).filter(Boolean)),
    ) as string[];

    const [owners, ownedDogs] = await Promise.all([
      ownerIds.length > 0
        ? this.prisma.user.findMany({
            where: { id: { in: ownerIds } },
            select: {
              id: true,
              nickname: true,
              phone: true,
              guestContactName: true,
              guestContactPhone: true,
            },
          })
        : Promise.resolve([]),
      ownedDogIds.length > 0
        ? this.prisma.dog.findMany({
            where: { id: { in: ownedDogIds } },
            select: { id: true, name: true, breedId: true },
          })
        : Promise.resolve([]),
    ]);

    const breedIds = Array.from(
      new Set(ownedDogs.map((d) => d.breedId).filter(Boolean)),
    ) as string[];
    const breeds =
      breedIds.length > 0
        ? await this.prisma.dogBreed.findMany({
            where: { id: { in: breedIds } },
            select: { id: true, name: true },
          })
        : [];

    const ownerMap = new Map(owners.map((row) => [row.id, row]));
    const dogMap = new Map(ownedDogs.map((row) => [row.id, row]));
    const breedMap = new Map(breeds.map((row) => [row.id, row.name]));

    // 5) 适配提示：过敏原（名称包含匹配，宁多勿漏）+ 生命阶段
    const allergens = await this.loadDogAllergenKeywords(dog);
    const recipeIds = recipes.map((recipe) => recipe.recipeId);
    const ingredientRows =
      recipeIds.length > 0
        ? await this.prisma.recipeItem.findMany({
            where: { recipeId: { in: recipeIds } },
            select: {
              recipeId: true,
              recipeVersion: true,
              ingredient: { select: { name: true } },
            },
          })
        : [];
    // 按「recipeId@version」建索引：同一个食谱的不同版本原料可能不一样，
    // 混在一起判过敏会给出假的"不能吃"提示。
    const ingredientNamesByRecipe = new Map<string, string[]>();
    for (const row of ingredientRows) {
      const key = `${row.recipeId}@${row.recipeVersion}`;
      const list = ingredientNamesByRecipe.get(key) ?? [];
      list.push(String(row.ingredient?.name || '').toLowerCase());
      ingredientNamesByRecipe.set(key, list);
    }

    const dogLifeStage = this.resolveLifeStageKeyword(dog);
    // 妊娠/哺乳在配方里统一归到「繁殖期」，不转一下会拿 PREGNANCY 去比 REPRODUCTION，
    // 把本来对得上的配方误判成阶段不符。
    const dogLifeStageForMatch =
      dogLifeStage === 'PREGNANCY' || dogLifeStage === 'LACTATION'
        ? 'REPRODUCTION'
        : dogLifeStage;

    const items = recipes.map((recipe) => {
      const owner = recipe.customerOwnerId
        ? ownerMap.get(recipe.customerOwnerId)
        : undefined;
      const ownedDog = recipe.customerDogId
        ? dogMap.get(recipe.customerDogId)
        : undefined;

      const isCustom = recipe.status === 'PRIVATE_CUSTOM';
      const kind = !isCustom
        ? 'WINDOW'
        : recipe.customerOwnerId && recipe.customerOwnerId === customerId
          ? 'OWN_CUSTOM'
          : 'OTHER_CUSTOM';

      const reasons: string[] = [];
      const ingredientNames =
        ingredientNamesByRecipe.get(`${recipe.recipeId}@${recipe.version}`) ?? [];
      for (const allergen of allergens) {
        const hit = ingredientNames.find(
          (name) => name.includes(allergen) || allergen.includes(name),
        );
        if (hit) {
          reasons.push(`含「${hit}」，${dog.name}对它过敏`);
          break;
        }
      }

      const stages = this.normalizeLifeStages(recipe.applicableLifeStages);
      if (
        stages.length > 0 &&
        dogLifeStageForMatch &&
        !stages.some((stage) => stage.includes(dogLifeStageForMatch))
      ) {
        // 界面上只放中文短标签，不要把 PUPPY_14_WEEKS_PLUS 这种枚举值甩给员工
        const stageText = stages.map(getRecipeLifeStageShortLabel).join('、');
        const dogStageLabel = dogLifeStage
          ? this.getDogLifeStageLabel(dogLifeStage)
          : '';
        reasons.push(`适合「${stageText}」，${dog.name}目前是${dogStageLabel}`);
      }

      return {
        id: recipe.recipeId,
        internalId: recipe.id,
        version: recipe.version,
        name: recipe.name,
        status: recipe.status,
        sourceLabel: isCustom ? '专属成品' : '公开成品',
        coverImageUrl:
          recipe.coverImageUrl?.replace('http://', 'https://') ?? null,
        ownership: {
          kind,
          customerId: recipe.customerOwnerId ?? null,
          customerName: this.resolveCustomerName(owner),
          dogId: recipe.customerDogId ?? null,
          dogName: ownedDog?.name ?? null,
          breedName: ownedDog ? breedMap.get(ownedDog.breedId) ?? null : null,
        },
        fit: {
          level: reasons.length > 0 ? 'WARN' : 'OK',
          reasons,
        },
      };
    });

    // 6) 搜索 + 四档计数 + 筛选 + 分页
    //    计数必须按「搜索后、分档前」的集合算：否则四个标签都只能显示当前档的
    //    total，看起来四个数字永远一样（老板 2026-11-09 在体验版上指出）。
    const keywordFiltered = keyword
      ? items.filter((item) =>
          [
            item.name,
            item.ownership.customerName,
            item.ownership.dogName,
          ].some((value) =>
            String(value || '')
              .toLowerCase()
              .includes(keyword),
          ),
        )
      : items;

    const counts = {
      all: keywordFiltered.length,
      window: keywordFiltered.filter((item) => item.ownership.kind === 'WINDOW')
        .length,
      ownCustom: keywordFiltered.filter(
        (item) => item.ownership.kind === 'OWN_CUSTOM',
      ).length,
      otherCustom: keywordFiltered.filter(
        (item) => item.ownership.kind === 'OTHER_CUSTOM',
      ).length,
    };

    const ownershipFilter = String(query.ownership || '').toUpperCase();
    const filtered = ['WINDOW', 'OWN_CUSTOM', 'OTHER_CUSTOM'].includes(
      ownershipFilter,
    )
      ? keywordFiltered.filter(
          (item) => item.ownership.kind === ownershipFilter,
        )
      : keywordFiltered;

    const start = (page - 1) * pageSize;
    return ApiResponseDto.success({
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      counts,
    });
  }

  /**
   * 代客下单的饭量预览：按狗狗体重 + 食谱能量密度算每天吃多少克。
   */
  @Get('dogs/:dogId/portion-preview')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin assisted-order portion preview' })
  async previewPortion(
    @Param('dogId') dogId: string,
    @Query() query: { recipeId?: string; days?: string },
  ) {
    const recipeId = String(query.recipeId || '').trim();
    if (!recipeId) {
      return ApiResponseDto.error(400, 'recipeId is required');
    }
    const days = Number(query.days) > 0 ? Number(query.days) : 7;

    try {
      const data = await this.orderService.previewPortionForDog(
        dogId,
        recipeId,
        days,
      );
      return ApiResponseDto.success(data);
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

  /**
   * 员工报价预览：用**顾客**的身份算，但不落价格快照。
   */
  @Post('orders/pricing-preview')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin assisted-order pricing preview' })
  async previewAssistedPricing(@Body() body: any) {
    try {
      const customerId = String(body?.customerId || '').trim();
      const dogId = String(body?.dogId || '').trim();
      const items = Array.isArray(body?.items) ? body.items : [];
      const addressId = body?.addressId ? String(body.addressId).trim() : undefined;

      if (!customerId || !dogId || items.length === 0) {
        return ApiResponseDto.error(400, 'customerId, dogId and items are required');
      }

      const dog = await this.prisma.dog.findUnique({
        where: { id: dogId },
        select: { id: true, ownerId: true },
      });
      if (!dog) {
        return ApiResponseDto.error(404, 'Dog not found');
      }
      if (dog.ownerId !== customerId) {
        return ApiResponseDto.error(400, 'Dog does not belong to this customer');
      }

      const preview = await this.orderService.previewPricing({
        customerId,
        dogId,
        type: body?.type || 'FRESH_FOOD',
        pricingPurpose: 'STAFF_PREVIEW',
        addressId,
        items,
      } as any);

      return ApiResponseDto.success({
        amountProduct: preview.amountProduct,
        amountShipping: preview.amountShipping,
        amountTotal: preview.amountTotal,
      });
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

  /**
   * 给指定顾客建一条收货地址（无账号顾客没有小程序，只能由管理员代录）。
   */
  @Post('customers/:customerId/addresses')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an address for a customer (admin)' })
  async createCustomerAddress(
    @Param('customerId') customerId: string,
    @Body() body: any,
  ) {
    const recipientName = String(body?.recipientName || '').trim();
    const phone = String(body?.phone || '').replace(/[\s-]/g, '').trim();
    const detail = String(body?.detail || '').trim();
    const region = body?.region || {};

    if (!recipientName || !phone || !detail) {
      return ApiResponseDto.error(400, '收货人、电话、详细地址都不能为空');
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      return ApiResponseDto.error(400, '请填写正确的 11 位手机号');
    }
    const province = String(region.province || '').trim();
    const city = String(region.city || '').trim();
    const district = String(region.district || '').trim();
    if (!province || !city || !district) {
      return ApiResponseDto.error(400, '请选择完整的省市区');
    }

    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, role: true },
    });
    if (!customer || customer.role !== 'CUSTOMER') {
      return ApiResponseDto.error(404, 'Customer not found');
    }

    try {
      const address = await this.addressService.createAddress({
        userId: customerId,
        recipientName,
        phone,
        region: {
          province,
          city,
          district,
        },
        detail,
        isDefault: Boolean(body?.isDefault),
      } as any);

      return ApiResponseDto.success(normalizeAddressOption(address));
    } catch (error: any) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error?.name === 'ValidationError'
      ) {
        return ApiResponseDto.error(400, error.message || '地址信息校验失败');
      }
      throw error;
    }
  }

  /**
   * 管理员编辑指定顾客的已有收货地址（避免改门牌号或手机号时重复建新地址）。
   */
  @Put('customers/:customerId/addresses/:addressId')
  @UseGuards(AdminGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update an address for a customer (admin)' })
  async updateCustomerAddress(
    @Param('customerId') customerId: string,
    @Param('addressId') addressId: string,
    @Body() body: any,
  ) {
    const recipientName = String(body?.recipientName || '').trim();
    const phone = String(body?.phone || '').replace(/[\s-]/g, '').trim();
    const detail = String(body?.detail || '').trim();
    const region = body?.region || {};
    const province = String(region.province || '').trim();
    const city = String(region.city || '').trim();
    const district = String(region.district || '').trim();

    if (!recipientName || !phone || !detail) {
      return ApiResponseDto.error(400, '收货人、电话、详细地址都不能为空');
    }
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      return ApiResponseDto.error(400, '请填写正确的 11 位手机号');
    }
    if (!province || !city || !district) {
      return ApiResponseDto.error(400, '请选择完整的省市区');
    }

    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, role: true },
    });
    if (!customer || customer.role !== 'CUSTOMER') {
      return ApiResponseDto.error(404, 'Customer not found');
    }

    const existing = await this.prisma.address.findUnique({
      where: { id: addressId },
      select: { id: true, userId: true },
    });
    if (!existing || existing.userId !== customerId) {
      return ApiResponseDto.error(404, 'Address not found');
    }

    try {
      const updated = await this.addressService.updateAddress(
        addressId,
        {
          recipientName,
          phone,
          region: {
            province,
            city,
            district,
          },
          detail,
          isDefault:
            body?.isDefault === undefined ? undefined : Boolean(body.isDefault),
        },
        customerId,
      );

      return ApiResponseDto.success(normalizeAddressOption(updated));
    } catch (error: any) {
      if (error instanceof NotFoundException) {
        return ApiResponseDto.error(404, error.message);
      }
      if (
        error instanceof BadRequestException ||
        error?.name === 'ValidationError'
      ) {
        return ApiResponseDto.error(400, error.message || '地址信息校验失败');
      }
      throw error;
    }
  }

  /** 狗狗档案里的过敏原关键词（自由文本 + 过敏记录），统一小写去重 */
  private async loadDogAllergenKeywords(dog: {
    id: string;
    allergyFoods?: string | null;
  }): Promise<string[]> {
    const records = await this.prisma.allergyRecord.findMany({
      where: { dogId: dog.id },
      select: { allergen: true },
    });
    const raw = [
      ...String(dog.allergyFoods || '').split(/[,，、;；/\\s]+/),
      ...records.map((row) => row.allergen),
    ];
    const keywords = raw
      .map((value) => String(value || '').trim().toLowerCase())
      .filter((value) => value.length >= 1);
    return Array.from(new Set(keywords));
  }

  /**
   * 狗狗自己的生命阶段（只用于"这条配方适用阶段对不对"的提示）。
   *
   * ⚠️ NONE 是「没手动指定」的默认值，不是一种阶段。这里以前把 NONE 当成有效
   * 阶段返回，于是所有用默认档案的狗都被判成「按 NONE 算」，每条带适用阶段的
   * 配方都会亮红字（老板 2026-11-09 在体验版上看到满屏红字、文案里还有英文枚举）。
   * 现在 NONE / AUTO 都回落到生日推算；生日也没有就返回 null —— 判断不了就不提示。
   */
  private resolveLifeStageKeyword(dog: {
    birthday?: Date | string | null;
    lifeStageOverride?: string | null;
  }): string | null {
    const override = String(dog.lifeStageOverride || '').toUpperCase();
    if (override && override !== 'AUTO' && override !== 'NONE') {
      return override;
    }
    if (!dog.birthday) return null;
    const birthday = new Date(dog.birthday);
    if (Number.isNaN(birthday.getTime())) return null;
    const ageMonths =
      (Date.now() - birthday.getTime()) / (1000 * 60 * 60 * 24 * 30.44);
    if (ageMonths < 12) return 'PUPPY';
    if (ageMonths >= 84) return 'SENIOR';
    return 'ADULT';
  }

  private getDogLifeStageLabel(stage: string): string {
    const labels: Record<string, string> = {
      PUPPY: '幼犬',
      ADULT: '成犬',
      SENIOR: '老年犬',
      PREGNANCY: '妊娠期',
      LACTATION: '哺乳期',
      PUPPY_UNDER_14_WEEKS: '幼犬（14 周内）',
      PUPPY_14_WEEKS_PLUS: '幼犬（14 周以上）',
      HIGH_ACTIVITY_ADULT: '成犬（普通或高活动）',
      LOW_ACTIVITY_ADULT_OR_SENIOR: '低活动成犬或老年犬',
      REPRODUCTION: '妊娠或哺乳期',
    };
    return labels[stage] || stage;
  }

  private normalizeLifeStages(value: any): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((stage) => {
        if (typeof stage === 'string') return stage;
        if (stage && typeof stage === 'object') {
          return String(stage.code || stage.stage || stage.lifeStage || '');
        }
        return '';
      })
      .map((stage) => stage.toUpperCase())
      .filter(Boolean);
  }

  private resolveCustomerName(owner: any): string | null {
    if (!owner) return null;
    return (
      owner.nickname ||
      owner.guestContactName ||
      owner.phone ||
      owner.guestContactPhone ||
      null
    );
  }

}
