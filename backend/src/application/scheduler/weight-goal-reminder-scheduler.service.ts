import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WeightGoalReminderService } from '../health/weight-goal-reminder.service';

/**
 * 体重管理定期称重与防丢提醒定时任务（2026-12-11）。
 *
 * 每小时整点（北京时间）扫描：
 *   - 进行中 7 天 / 维持期 15 天周期提醒（按顾客自选小时发送）
 *   - 连续 7 周未称重停更前预警（PRE_PAUSE_7W）
 *   - 连续 8 周未称重自动暂停并解除全站热量覆盖（AUTO_PAUSED_8W）
 *   - 维持期满 3 个月自动结项
 */
@Injectable()
export class WeightGoalReminderSchedulerService {
  private readonly logger = new Logger(WeightGoalReminderSchedulerService.name);

  constructor(
    private readonly weightGoalReminderService: WeightGoalReminderService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'Asia/Shanghai' })
  async handleHourlyWeightGoalReminders() {
    try {
      const result = await this.weightGoalReminderService.runHourlyChecks();
      if (
        result.triggered > 0 ||
        result.autoPaused > 0 ||
        result.completedMaintenance > 0 ||
        result.failed > 0
      ) {
        this.logger.log(
          `[WeightGoalReminderScheduler] 扫描 ${result.scanned} 个计划，` +
            `触发提醒 ${result.triggered} 条（站内 ${result.sentInApp} / 微信 ${result.sentWechat}），` +
            `自动暂停 ${result.autoPaused} 个，维持结项 ${result.completedMaintenance} 个，` +
            `去重 ${result.deduped} 条，失败 ${result.failed} 个`,
        );
      }
    } catch (error) {
      this.logger.error(
        '[WeightGoalReminderScheduler] 每小时体重提醒任务执行失败',
        error,
      );
    }
  }
}
