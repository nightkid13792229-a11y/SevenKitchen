import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FollowUpReminderService } from '../health/followup-reminder.service';

/**
 * 复诊定时提醒任务（2026-12-11 看病/体检合并升级）。
 *
 * 每天北京时间 09:35 运行一次：
 *   - 复诊前 1 天（BEFORE_1D）
 *   - 复诊当天（DUE_DAY）
 * 站内消息必达，并在顾客点过微信一次性订阅「允许」时同步派发服务通知。
 */
@Injectable()
export class FollowUpReminderSchedulerService {
  private readonly logger = new Logger(FollowUpReminderSchedulerService.name);

  constructor(
    private readonly followUpReminderService: FollowUpReminderService,
  ) {}

  @Cron('0 35 9 * * *', { timeZone: 'Asia/Shanghai' })
  async handleDailyFollowUpReminders() {
    try {
      const result = await this.followUpReminderService.runDailyReminders();
      if (result.triggered > 0 || result.failed > 0) {
        this.logger.log(
          `[FollowUpReminderScheduler] 扫描 ${result.scanned} 条复诊，` +
            `命中 ${result.triggered} 条，站内 ${result.sentInApp} 条，` +
            `微信 ${result.sentWechat} 条，去重 ${result.deduped} 条，失败 ${result.failed} 条`,
        );
      }
    } catch (error) {
      this.logger.error('[FollowUpReminderScheduler] 每日复诊提醒任务整体失败', error);
    }
  }
}
