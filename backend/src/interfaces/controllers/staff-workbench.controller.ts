import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  AftersaleType,
  InventoryStocktakeStatus,
  OrderStatus,
  OrderType,
  PackagingUnitStatus,
  PurchaseListStatus,
  ReimbursementStatus,
  SupplementOrderStatus,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { UserId, UserRole } from '../auth/user.decorator';
import { ApiResponseDto } from '../dto/common/response.dto';
import { StaffGuard } from '../guards/role.guard';

interface StaffWorkbenchSummary {
  todayOrders: number;
  pendingTasks: number;
  shippingCount: number;
  badges: {
    purchasing: number;
    production: number;
    orders: number;
    /** 补剂订单待处理：待确认收款 / 待分装 / 待发货 */
    supplementOrders: number;
    reimbursement: number;
    inventory: number;
    ingredientProposals: number;
  };
}

@ApiTags('Staff Workbench')
@Controller('api/v1/staff/workbench')
@UseGuards(AuthGuard, StaffGuard)
@ApiSecurity('bearer')
export class StaffWorkbenchController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('summary')
  @ApiOperation({ summary: '获取员工/管理员工作台待处理数量' })
  async getSummary(
    @UserId() userId: string,
    @UserRole() role: string,
  ): Promise<ApiResponseDto<StaffWorkbenchSummary>> {
    const { start, end } = getShanghaiTodayRange();
    const reimbursementWhere: Prisma.ReimbursementWhereInput =
      role === 'ADMIN'
        ? { status: ReimbursementStatus.PENDING_REVIEW }
        : {
            submittedById: userId,
            status: {
              in: [
                ReimbursementStatus.PENDING_REVIEW,
                ReimbursementStatus.REQUIRES_RESUBMIT,
              ],
            },
          };

    const [
      todayOrders,
      purchasePending,
      productionPending,
      orderPending,
      shippingCount,
      refundPending,
      reimbursementPending,
      inventoryPending,
      supplementPending,
    ] = await Promise.all([
      this.prisma.order.count({
        where: {
          createdAt: {
            gte: start,
            lt: end,
          },
        },
      }),
      // 只算用户看得见的待采购单。补货识别/手填留下的草稿（isDraft）对列表不可见，
      // 算进角标会让做完采购之后还挂着一个假数字（2026-11-11 生产事故）。
      this.prisma.purchaseList.count({
        where: {
          status: PurchaseListStatus.PENDING,
          isDraft: false,
        },
      }),
      this.prisma.packagingUnit.count({
        where: {
          status: {
            in: [PackagingUnitStatus.PENDING, PackagingUnitStatus.IN_PROGRESS],
          },
        },
      }),
      this.prisma.order.count({
        where: {
          OR: [
            { status: OrderStatus.FREEZING },
            // 试吃装是现货：付款就能发，别让待发货徽标漏掉它
            { status: OrderStatus.PAID, type: OrderType.TASTING_PACK },
          ],
        },
      }),
      this.prisma.order.count({
        where: {
          OR: [
            { status: OrderStatus.FREEZING },
            { status: OrderStatus.PAID, type: OrderType.TASTING_PACK },
          ],
        },
      }),
      this.prisma.order.count({
        where: {
          status: OrderStatus.AFTERSALE,
          aftersaleType: AftersaleType.REFUND,
        },
      }),
      this.prisma.reimbursement.count({ where: reimbursementWhere }),
      this.prisma.inventoryStocktake.count({
        where: { status: InventoryStocktakeStatus.DRAFT },
      }),
      // 补剂订单待处理：待确认收款 → 待分装 → 待发货，都是需要人去动的状态。
      // 分装中（PACKING）不算，那是在办、没必要反复提醒。
      this.prisma.supplementOrder.count({
        where: {
          status: {
            in: [
              SupplementOrderStatus.PENDING_PAYMENT,
              SupplementOrderStatus.PAID,
              SupplementOrderStatus.PACKED,
            ],
          },
        },
      }),
    ]);

    const supplementAftersalePending =
      (await (this.prisma as any).aftersaleCase?.count?.({
        where: {
          orderType: 'SUPPLEMENT',
          status: { in: ['PENDING', 'PROCESSING'] },
        },
      })) ?? 0;

    const ingredientProposalsPending =
      (await (this.prisma as any).ingredientProposal?.count?.({
        where:
          role === 'ADMIN'
            ? { status: 'PENDING_REVIEW' }
            : {
                OR: [
                  { status: 'PENDING_REVIEW' },
                  { createdBy: userId, status: 'REJECTED' },
                ],
              },
      })) ?? 0;

    const ordersPending =
      orderPending +
      (role === 'ADMIN' ? refundPending + supplementAftersalePending : 0);
    const badges = {
      purchasing: purchasePending,
      production: productionPending,
      orders: ordersPending,
      supplementOrders: supplementPending,
      reimbursement: reimbursementPending,
      inventory: inventoryPending,
      ingredientProposals: ingredientProposalsPending,
    };

    return ApiResponseDto.success({
      todayOrders,
      pendingTasks: Object.values(badges).reduce(
        (sum, count) => sum + count,
        0,
      ),
      shippingCount,
      badges,
    });
  }
}

function getShanghaiTodayRange(): { start: Date; end: Date } {
  const now = new Date();
  const shanghaiNow = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const startUtcMs =
    Date.UTC(
      shanghaiNow.getUTCFullYear(),
      shanghaiNow.getUTCMonth(),
      shanghaiNow.getUTCDate(),
    ) -
    8 * 60 * 60 * 1000;

  return {
    start: new Date(startUtcMs),
    end: new Date(startUtcMs + 24 * 60 * 60 * 1000),
  };
}
