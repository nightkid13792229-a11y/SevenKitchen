import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { CustomerAnalyticsQueryService } from './customer-analytics-query.service';

const RAW_RETENTION_DAYS = 90;

/**
 * 顾客分析每日归档与 90 天原始流水自动清理任务。
 * 每天凌晨 02:15 错峰执行：
 *   1. 将前一日的漏斗与触达指标汇总写入永久表 customer_analytics_daily_snapshot；
 *   2. 清理超过 90 天的原始细粒度事件与通知日志，保持生产库轻快。
 */
@Injectable()
export class CustomerAnalyticsSchedulerService {
  private readonly logger = new Logger(CustomerAnalyticsSchedulerService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queryService: CustomerAnalyticsQueryService,
  ) {}

  @Cron('15 2 * * *', { timeZone: 'Asia/Shanghai' })
  async handleDailyRollupAndRetention() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runDailyMaintenance();
    } catch (error) {
      this.logger.warn(
        `[CustomerAnalyticsScheduler] Daily maintenance failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      this.running = false;
    }
  }

  async runDailyMaintenance(referenceDate = new Date()) {
    // Roll up yesterday (D-1) and refresh D-7 so 7-day attribution matures cleanly
    const targetDaysBack = [1, 7];
    let primaryDateKey = '';

    for (const daysBack of targetDaysBack) {
      const bjNowMs = referenceDate.getTime() + 8 * 60 * 60 * 1000;
      const bjTarget = new Date(bjNowMs - daysBack * 24 * 60 * 60 * 1000);
      const dateKey = `${bjTarget.getUTCFullYear()}-${String(
        bjTarget.getUTCMonth() + 1,
      ).padStart(2, '0')}-${String(bjTarget.getUTCDate()).padStart(2, '0')}`;
      if (daysBack === 1) primaryDateKey = dateKey;

      const dayStartIso = `${dateKey}T00:00:00+08:00`;
      const dayEndIso = `${dateKey}T23:59:59.999+08:00`;

      for (const envVersion of ['release', 'trial'] as const) {
        const overview = await this.queryService.getOverview({
          from: dayStartIso,
          to: dayEndIso,
          envVersion,
        });

        const compactSummary = {
          dateKey,
          envVersion,
          kpis: overview.kpis,
          funnels: overview.funnels.map((f) => ({
            funnelKey: f.funnelKey,
            label: f.label,
            entryUsers: f.entryUsers,
            convertedImmediateUsers: f.convertedImmediateUsers,
            converted7dUsers: f.converted7dUsers,
            conversionRateImmediate: f.conversionRateImmediate,
            conversionRate7d: f.conversionRate7d,
            lowSample: f.lowSample,
          })),
          notificationStats: overview.notificationStats,
          wecomCsStats: {
            totalClicks: overview.wecomCsStats.totalClicks,
            guestPreSalesClicks: overview.wecomCsStats.guestPreSalesClicks,
            conversationsCreated: overview.wecomCsStats.conversationsCreated,
            addWecomFriendClicks: overview.wecomCsStats.addWecomFriendClicks,
            expired48hConversations:
              overview.wecomCsStats.expired48hConversations,
          },
        };

        await this.prisma.customerAnalyticsDailySnapshot.upsert({
          where: {
            dateKey_envVersion: { dateKey, envVersion },
          },
          create: {
            dateKey,
            envVersion,
            summary: compactSummary as unknown as Prisma.InputJsonValue,
          },
          update: {
            summary: compactSummary as unknown as Prisma.InputJsonValue,
          },
        });
      }
    }

    const cutoff = new Date(
      referenceDate.getTime() - RAW_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const [deletedEvents, deletedNotifs] = await Promise.all([
      this.prisma.customerTelemetryEvent.deleteMany({
        where: { createdAt: { lt: cutoff } },
      }),
      this.prisma.notificationDeliveryLog.deleteMany({
        where: { createdAt: { lt: cutoff } },
      }),
    ]);

    this.logger.log(
      `[CustomerAnalyticsScheduler] Rolled up ${primaryDateKey} (+D-7 refresh); purged ${deletedEvents.count} telemetry events and ${deletedNotifs.count} notification logs older than ${RAW_RETENTION_DAYS}d`,
    );

    return {
      dateKey: primaryDateKey,
      purgedTelemetryEvents: deletedEvents.count,
      purgedNotificationLogs: deletedNotifs.count,
    };
  }
}
