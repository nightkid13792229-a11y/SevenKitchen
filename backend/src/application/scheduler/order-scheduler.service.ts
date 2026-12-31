import { Injectable, Logger, Inject } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrderService } from '../order/order.service';
import {
  ORDER_REPOSITORY,
  ORDER_STATUS_HISTORY_REPOSITORY,
} from '../order/order.service';
import { PlatformConfigService } from '../platform-config/platform-config.service';
import { ShippingFulfillmentService } from '../shipping/shipping-fulfillment.service';
import { SupplementShopConfigService } from '../supplement-shop/supplement-shop-config.service';
import { SupplementOrderService } from '../supplement-shop/supplement-order.service';
import { CustomRecipeConfigService } from '../custom-recipe/custom-recipe-config.service';
import { CustomRecipeService } from '../custom-recipe/custom-recipe.service';
import { WechatPaymentService } from '../payment/wechat-payment.service';

const WECHAT_ONLINE_PAYMENT_METHODS = ['WECHAT_PAY', 'WECHAT'];

function isWechatOnlinePaymentMethod(
  paymentMethod?: string | null,
): boolean {
  return WECHAT_ONLINE_PAYMENT_METHODS.includes(paymentMethod || '');
}

/**
 * Order Scheduler Service
 *
 * Handles scheduled tasks for order management:
 * - Auto-complete shipped orders after 10 days
 * - Auto-cancel unpaid orders after payment timeout
 */
@Injectable()
export class OrderSchedulerService {
  private static readonly AUTO_COMPLETE_DAYS = 10;
  private readonly logger = new Logger(OrderSchedulerService.name);
  private isSyncingPendingRefunds = false;

  constructor(
    @Inject(ORDER_REPOSITORY) private readonly orderRepository: any,
    @Inject(ORDER_STATUS_HISTORY_REPOSITORY)
    private readonly statusHistoryRepository: any,
    private readonly orderService: OrderService,
    private readonly platformConfigService: PlatformConfigService,
    private readonly shippingFulfillmentService: ShippingFulfillmentService,
    private readonly supplementShopConfigService: SupplementShopConfigService,
    private readonly supplementOrderService: SupplementOrderService,
    private readonly customRecipeConfigService: CustomRecipeConfigService,
    private readonly customRecipeService: CustomRecipeService,
    /**
     * 关单前要先向微信查一次支付结果（2026-10-04），所以定时任务也要拿到支付服务。
     * 依赖方向是 scheduler → payment → custom-recipe，payment 不反向依赖 scheduler，
     * 因此不会形成循环。
     */
    private readonly wechatPaymentService: WechatPaymentService,
  ) {}

  /**
   * Auto-complete shipped orders
   * Runs every hour to check for orders that have been shipped for 10+ days
   *
   * Cron: Every hour at minute 0
   */
  @Cron(CronExpression.EVERY_HOUR)
  async handleAutoCompleteOrders() {
    this.logger.debug(
      '[OrderScheduler] Checking for orders to auto-complete...',
    );

    try {
      // Get all shipped orders
      const shippedOrders = await this.orderRepository.findByStatus('SHIPPED');

      if (!shippedOrders || shippedOrders.length === 0) {
        this.logger.debug('[OrderScheduler] No shipped orders found');
        return;
      }

      this.logger.log(
        `[OrderScheduler] Found ${shippedOrders.length} shipped orders`,
      );

      const now = new Date();
      let completedCount = 0;

      for (const order of shippedOrders) {
        try {
          // Get the shipping timestamp from order status history
          const statusHistory = await this.statusHistoryRepository.findByOrderId(
            order.id,
          );
          const shippedEntry = statusHistory?.find(
            (entry: any) => entry.toStatus === 'SHIPPED',
          );

          if (!shippedEntry) {
            this.logger.warn(
              `[OrderScheduler] Order ${order.id} has SHIPPED status but no status history entry`,
            );
            continue;
          }

          const shippedAt = new Date(
            shippedEntry.timestamp ?? shippedEntry.createdAt,
          );
          const daysSinceShipped = Math.floor(
            (now.getTime() - shippedAt.getTime()) / (1000 * 60 * 60 * 24),
          );

          // Auto-complete after 10 days
          if (
            daysSinceShipped >= OrderSchedulerService.AUTO_COMPLETE_DAYS &&
            (await this.completeOrderIfEligible(order, daysSinceShipped))
          ) {
            completedCount++;
          }
        } catch (error) {
          this.logger.error(
            `[OrderScheduler] Error processing shipped order ${order.id}: ${
              (error as Error).message
            }`,
            (error as Error).stack,
          );
        }
      }

      if (completedCount > 0) {
        this.logger.log(
          `[OrderScheduler] Successfully auto-completed ${completedCount} order(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[OrderScheduler] Error during auto-complete task: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  private async completeOrderIfEligible(
    order: any,
    daysSinceShipped: number,
  ): Promise<boolean> {
    if (!isWechatOnlinePaymentMethod(order.paymentMethod)) {
      this.logger.log(
        `[OrderScheduler] Auto-completing order ${order.id} (shipped ${daysSinceShipped} days ago)`,
      );

      await this.orderService.completeOrder(order.id, 'system', null, {
        autoCompleted: true,
        daysSinceShipped,
      });

      return true;
    }

    const wechatStatus = await this.queryWechatStatusForAutoComplete(order.id);
    if (wechatStatus?.queryFailed) {
      return false;
    }

    const wechatOrderState = wechatStatus?.orderState;
    const canComplete =
      wechatStatus?.success !== false &&
      wechatStatus?.skipped !== true &&
      (wechatOrderState === 3 || wechatOrderState === 4);

    if (!canComplete) {
      this.logger.debug(
        `[OrderScheduler] Skipping WeChat Pay order ${order.id}; WeChat order state is ${wechatOrderState ?? 'missing'} (${wechatStatus?.orderStateLabel ?? 'unknown'})`,
      );
      return false;
    }

    this.logger.log(
      `[OrderScheduler] Auto-completing WeChat Pay order ${order.id} (shipped ${daysSinceShipped} days ago, WeChat state ${wechatOrderState})`,
    );

    await this.orderService.completeOrder(order.id, 'system', null, {
      autoCompleted: true,
      daysSinceShipped,
      wechatOrderState,
      wechatOrderStateLabel: wechatStatus?.orderStateLabel,
    });

    return true;
  }

  private async queryWechatStatusForAutoComplete(orderId: string): Promise<any> {
    try {
      return await this.shippingFulfillmentService.queryWechatShippingOrderStatus(
        orderId,
      );
    } catch (error) {
      this.logger.warn(
        `[OrderScheduler] Skipping WeChat Pay order ${orderId}; failed to query WeChat shipping status: ${
          (error as Error).message
        }`,
      );
      return { queryFailed: true };
    }
  }

  /**
   * Auto-cancel expired unpaid orders
   * Runs every minute to check for PENDING_PAYMENT orders that have timed out
   *
   * Cron: Every minute
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async handleAutoCancelExpiredOrders() {
    this.logger.debug('[OrderScheduler] Checking for expired unpaid orders...');

    try {
      // Get payment timeout configuration from the admin payment settings.
      const paymentConfig = await this.platformConfigService.getPaymentConfig();
      if (!paymentConfig.autoCloseUnpaid) {
        this.logger.debug('[OrderScheduler] Auto close unpaid orders disabled');
        return;
      }

      const paymentTimeoutMinutes = paymentConfig.paymentTimeoutMinutes ?? 30;

      // Get all pending payment orders
      const pendingPaymentOrders =
        await this.orderRepository.findByStatus('PENDING_PAYMENT');

      if (!pendingPaymentOrders || pendingPaymentOrders.length === 0) {
        this.logger.debug('[OrderScheduler] No pending payment orders found');
        return;
      }

      this.logger.log(
        `[OrderScheduler] Found ${pendingPaymentOrders.length} pending payment orders`,
      );

      const now = new Date();
      const timeoutMs = paymentTimeoutMinutes * 60 * 1000;
      let cancelledCount = 0;

      for (const order of pendingPaymentOrders) {
        const orderAge = now.getTime() - order.createdAt.getTime();

        // Check if order has exceeded payment timeout
        if (orderAge > timeoutMs) {
          const minutesSinceCreation = Math.floor(orderAge / (1000 * 60));

          this.logger.log(
            `[OrderScheduler] Auto-cancelling order ${order.id} (created ${minutesSinceCreation} minutes ago, timeout: ${paymentTimeoutMinutes} minutes)`,
          );

          await this.orderService.cancelOrder(
            order.id,
            '支付超时自动取消',
            'system',
            null, // System operation, no actorId
          );

          cancelledCount++;
        }
      }

      if (cancelledCount > 0) {
        this.logger.log(
          `[OrderScheduler] Successfully auto-cancelled ${cancelledCount} expired order(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[OrderScheduler] Error during auto-cancel task: ${(error as Error).message}`,
        (error as Error).stack,
      );
    } finally {
      /**
       * ⚠️ 补剂订单的处理**必须放在 finally 里**。
       *
       * 上面那段鲜食逻辑有多个 `return`（比如"暂无待付款单"就直接 return），
       * 写在 try/catch 之后会被这些 return 整个跳过 —— 实测踩过：
       * 定时任务跑了一分钟一次，日志里只有鲜食那句话，补剂单纹丝不动。
       *
       * 超时值来自「补剂商城设置」，与鲜食订单解耦。
       */
      await this.autoCancelExpiredSupplementOrders();

      // 定制订单同理：也必须放在 finally 里，
      // 否则会被上面鲜食逻辑的 return 整个跳过。
      await this.autoCancelExpiredCustomRecipeOrders();
    }
  }

  /**
   * 自动取消超时未付款的**补剂订单**（2026-09-24 补上）。
   *
   * 为什么单独一个方法：补剂订单原先**完全不在自动关单的覆盖范围内** ——
   * 上面的逻辑只查鲜食订单（`orderRepository.findByStatus`）。
   * 结果是：用户提交补剂订单后不付款、又不再打开，
   * 这单会永远挂在「待付款」，而鲜食单 30 分钟就自动取消了。
   *
   * 超时值取「补剂商城设置 → 支付超时」，与鲜食各自独立：
   * 两种生意节奏不同，共用一个值会让调一边影响另一边。
   * 配成 0 表示不自动关单。
   */
  private async autoCancelExpiredSupplementOrders() {
    try {
      const shopConfig = await this.supplementShopConfigService.getConfig();
      const timeoutMinutes = shopConfig.paymentTimeoutMinutes;

      if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
        this.logger.debug(
          '[OrderScheduler] 补剂订单自动关单已关闭（paymentTimeoutMinutes = 0）',
        );
        return;
      }

      // 查询收敛在 service 里，定时任务不直接碰 Prisma
      const expired =
        await this.supplementOrderService.findExpiredUnpaidOrders(timeoutMinutes);

      if (expired.length === 0) return;

      this.logger.log(
        `[OrderScheduler] 发现 ${expired.length} 张超时未付款的补剂订单（超时 ${timeoutMinutes} 分钟）`,
      );

      let cancelled = 0;
      for (const order of expired) {
        try {
          await this.supplementOrderService.cancelOrder(order.id, {
            reason: '支付超时自动取消',
          });
          cancelled += 1;
        } catch (error) {
          // 单张失败不能拖垮整批：可能是状态刚好被并发改掉了
          this.logger.warn(
            `[OrderScheduler] 自动取消失败 ${order.orderNo}: ${(error as Error).message}`,
          );
        }
      }

      if (cancelled > 0) {
        this.logger.log(
          `[OrderScheduler] 已自动取消 ${cancelled} 张超时补剂订单`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[OrderScheduler] 补剂订单自动关单出错: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * 自动关闭超时未付款的**定制食谱订单**。
   *
   * 为什么必须有：定制单提交后不付款、顾客又关掉小程序，
   * 这张单会永远挂在「待付款」，而且**当天的排期名额不会释放** ——
   * booked_count 只增不减，几天后就会"明明没人下单却提示约满"。
   * 关单时由 CustomRecipeService.cancelOrder 一并把名额还回去。
   *
   * 超时值取「食谱定制设置 → 支付超时」，与鲜食、补剂各自独立；
   * 配成 0 表示不自动关单。
   */
  private async autoCancelExpiredCustomRecipeOrders() {
    try {
      const recipeConfig = await this.customRecipeConfigService.getConfig();
      const timeoutMinutes = recipeConfig.paymentTimeoutMinutes;

      if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
        this.logger.debug(
          '[OrderScheduler] 定制订单自动关单已关闭（paymentTimeoutMinutes = 0）',
        );
        return;
      }

      const expired =
        await this.customRecipeService.findExpiredUnpaidOrders(timeoutMinutes);

      if (expired.length === 0) return;

      this.logger.log(
        `[OrderScheduler] 发现 ${expired.length} 张超时未付款的定制订单（超时 ${timeoutMinutes} 分钟）`,
      );

      let cancelled = 0;
      for (const order of expired) {
        try {
          /**
           * 关单前先向微信查一次真实支付结果（2026-10-04）。
           *
           * 为什么不能省：顾客可能刚好在时限的最后一刻付了款、回调还没到达，
           * 直接关单就会变成"钱收了、单却是已取消"。查到已支付就顺势确认收款。
           *
           * 查单本身失败（网络/微信异常）时**跳过这张单**：宁可下一轮再关，
           * 也不能把一张可能已付款的单关掉。
           */
          const verified =
            await this.wechatPaymentService.syncCustomRecipePaymentForScheduler(
              order.orderId,
            );

          if (verified.paid) {
            this.logger.log(
              `[OrderScheduler] 定制订单 ${order.orderId} 实际已支付，已确认收款并跳过自动关单`,
            );
            continue;
          }
        } catch (error) {
          this.logger.warn(
            `[OrderScheduler] 定制订单 ${order.orderId} 支付结果核查失败，本轮跳过关单: ${(error as Error).message}`,
          );
          continue;
        }

        try {
          const result = await this.customRecipeService.cancelOrder(
            order.orderId,
            { reason: '支付超时自动取消' },
          );
          if (result.cancelled) cancelled += 1;
        } catch (error) {
          // 单张失败不能拖垮整批：可能是状态刚好被并发改掉了
          this.logger.warn(
            `[OrderScheduler] 定制订单自动取消失败 ${order.orderId}: ${(error as Error).message}`,
          );
        }
      }

      if (cancelled > 0) {
        this.logger.log(
          `[OrderScheduler] 已自动取消 ${cancelled} 张超时定制订单`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[OrderScheduler] 定制订单自动关单出错: ${(error as Error).message}`,
        (error as Error).stack,
      );
    }
  }

  /**
   * 微信退款主动查单兜底（2026-12-15）：每 2 分钟扫描一次三类订单的 PENDING/PROCESSING 退款，
   * 回调丢失时主动查单并幂等收口（SUCCESS 自动取消；CLOSED/ABNORMAL 解除锁定且不取消）。
   */
  @Cron('*/2 * * * *')
  async handleSyncPendingWechatRefunds() {
    if (this.isSyncingPendingRefunds) {
      return;
    }
    this.isSyncingPendingRefunds = true;
    try {
      const result = await this.wechatPaymentService.syncPendingRefunds();
      if (result.checked > 0) {
        this.logger.log(
          `[OrderScheduler] 微信退款主动核查：检查 ${result.checked} 笔，成功 ${result.succeeded} 笔，失败 ${result.failed} 笔`,
        );
      }
      if (
        typeof this.orderService.retryStuckTastingPackAutoProduction ===
        'function'
      ) {
        const retryResult =
          await this.orderService.retryStuckTastingPackAutoProduction();
        if (retryResult.checked > 0) {
          this.logger.log(
            `[OrderScheduler] 试吃装缺货排产补偿：检查 ${retryResult.checked} 单，成功重试 ${retryResult.retried} 单`,
          );
        }
      }
      if (
        typeof this.orderService.retryStuckTastingPackFulfillment === 'function'
      ) {
        const fulfillRetry =
          await this.orderService.retryStuckTastingPackFulfillment();
        if (
          fulfillRetry.retriedPurchaseLists > 0 ||
          fulfillRetry.retriedStockUnits > 0
        ) {
          this.logger.log(
            `[OrderScheduler] 试吃装完采/完工补偿：补建锅次 ${fulfillRetry.retriedPurchaseLists} 张采购单，补入库 ${fulfillRetry.retriedStockUnits} 锅`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `[OrderScheduler] 微信退款主动核查出错: ${(error as Error).message}`,
        (error as Error).stack,
      );
    } finally {
      this.isSyncingPendingRefunds = false;
    }
  }
}
