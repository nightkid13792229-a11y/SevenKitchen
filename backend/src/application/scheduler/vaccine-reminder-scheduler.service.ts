import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { VaccineReminderService } from '../health/vaccine-reminder.service';

/**
 * 疫苗到期定时提醒任务（2026-12-10 疫苗专项优化）。
 *
 * 每天北京时间 09:30 运行一次，按老板确认的三次提醒节奏触达：
 *   - 到期前 7 天（BEFORE_7D）
 *   - 窗口当天（DUE_DAY）
 *   - 逾期第 3 天（OVERDUE_3D）
 *
 * 站内消息保证必达；顾客若曾点过「允许」微信订阅消息，则同步发送微信服务通知。
 */
@Injectable()
export class VaccineReminderSchedulerService {
  private readonly logger = new Logger(VaccineReminderSchedulerService.name);

  constructor(private readonly vaccineReminderService: VaccineReminderService) {}

  @Cron('0 30 9 * * *', { timeZone: 'Asia/Shanghai' })
  async handleDailyVaccineReminders() {
    try {
      const result = await this.vaccineReminderService.runDailyReminders();
      if (result.triggered > 0 || result.failed > 0) {
        this.logger.log(
          `[VaccineReminderScheduler] 扫描 ${result.scanned} 只狗，` +
            `命中 ${result.triggered} 条，站内 ${result.sentInApp} 条，` +
            `微信 ${result.sentWechat} 条，去重 ${result.deduped} 条，失败 ${result.failed} 条`,
        );
      }
    } catch (error) {
      this.logger.error('[VaccineReminderScheduler] 每日疫苗提醒任务整体失败', error);
    }
  }
}
