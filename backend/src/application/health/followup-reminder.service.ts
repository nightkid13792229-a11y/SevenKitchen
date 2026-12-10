import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { WechatService } from '../../infrastructure/wechat/wechat.service';
import { CustomerMessageService } from '../message/customer-message.service';
import {
  diffDateTextDays,
  isWechatSubscriptionRejected,
  toBeijingDateText,
} from './vaccine-reminder.service';
import { isCustomOrderPlaceholderMedicalRecord } from './health.service';
import { toDateText } from './health-timeline.service';

export type FollowUpReminderTriggerType = 'BEFORE_1D' | 'DUE_DAY';

export interface CustomerFollowUpReminderItem {
  medicalRecordId: string;
  dogId: string;
  dogName: string;
  diagnosis: string;
  hospitalName: string;
  medications: string[];
  followUpDate: string;
  daysUntil: number;
  remainingQuota: number;
}

export interface CustomerFollowUpReminderSummary {
  templateId: string | null;
  items: CustomerFollowUpReminderItem[];
}

function isUniqueConstraintError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === 'P2002') return true;
  const msg = String((error as Error)?.message || error || '');
  return /unique constraint|duplicate key/i.test(msg);
}

/**
 * 复诊与吃药提醒服务（2026-12-11 看病/体检合并升级）。
 *
 * 复诊配合：
 *   1. 手机系统日历提醒（由小程序侧调用 wx.addPhoneCalendar）
 *   2. 微信小程序一次性订阅消息 + 站内消息中心必达（复诊前 1 天 / 复诊当天）
 */
@Injectable()
export class FollowUpReminderService {
  private readonly logger = new Logger(FollowUpReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly customerMessageService: CustomerMessageService,
    @Optional() private readonly wechatService?: WechatService,
  ) {}

  async resolveTemplateId(): Promise<string | null> {
    const [globalConfig, shopConfig] = await Promise.all([
      this.prisma.globalConfig
        ?.findUnique({
          where: { id: 'singleton' },
          select: {
            wechatTemplateFollowUpReminder: true,
            wechatTemplateVaccineReminder: true,
          } as any,
        })
        .catch(() => null),
      this.prisma.supplementShopConfig
        ?.findUnique({
          where: { id: 'singleton' },
          select: { wechatTemplateScheduled: true },
        })
        .catch(() => null),
    ]);

    const candidates = [
      (globalConfig as any)?.wechatTemplateFollowUpReminder,
      process.env.WECHAT_TEMPLATE_FOLLOWUP_REMINDER,
      (globalConfig as any)?.wechatTemplateVaccineReminder,
      process.env.WECHAT_TEMPLATE_VACCINE_REMINDER,
      shopConfig?.wechatTemplateScheduled,
    ];
    for (const raw of candidates) {
      const trimmed = String(raw || '').trim();
      if (trimmed) return trimmed;
    }
    return null;
  }

  async getCustomerSummary(
    customerId: string,
    now: Date = new Date(),
  ): Promise<CustomerFollowUpReminderSummary> {
    const todayText = toBeijingDateText(now);
    const [templateId, dogs, subs] = await Promise.all([
      this.resolveTemplateId(),
      this.prisma.dog.findMany({
        where: { ownerId: customerId },
        select: {
          id: true,
          name: true,
          medicalRecords: {
            where: {
              followUpDate: { not: null },
              status: { in: ['TREATING', 'CHRONIC'] },
            },
            orderBy: { followUpDate: 'asc' },
          },
        },
      }),
      this.prisma.followUpReminderSubscription.findMany({
        where: { customerId },
        select: { dogId: true, remainingQuota: true },
      }),
    ]);

    const quotaByDog = new Map<string, number>(
      subs.map((s) => [s.dogId, s.remainingQuota]),
    );

    const items: CustomerFollowUpReminderItem[] = [];
    for (const dog of dogs) {
      for (const rec of dog.medicalRecords as any[]) {
        if (isCustomOrderPlaceholderMedicalRecord(rec)) continue;
        const followUpDate = toDateText(rec.followUpDate);
        if (!followUpDate) continue;
        const daysUntil = diffDateTextDays(followUpDate, todayText);
        if (daysUntil < -7) continue;
        items.push({
          medicalRecordId: rec.id,
          dogId: dog.id,
          dogName: dog.name,
          diagnosis: rec.diagnosis || '复诊提醒',
          hospitalName: rec.hospitalName || '',
          medications: Array.isArray(rec.medications) ? rec.medications : [],
          followUpDate,
          daysUntil,
          remainingQuota: quotaByDog.get(dog.id) ?? 0,
        });
      }
    }

    items.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
    return { templateId, items };
  }

  async recordSubscription(
    customerId: string,
    dogId: string,
    input?: { templateId?: string; accepted?: boolean },
  ): Promise<{
    subscribed: boolean;
    remainingQuota: number;
    totalAccepted: number;
    templateId: string | null;
  }> {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } });
    if (!dog) throw new NotFoundException('Dog not found');
    if (dog.ownerId !== customerId) throw new ForbiddenException('Access denied');

    const resolvedTemplateId =
      String(input?.templateId || '').trim() || (await this.resolveTemplateId());

    if (input?.accepted === false) {
      const existing = await this.prisma.followUpReminderSubscription.findUnique({
        where: { customerId_dogId: { customerId, dogId } },
      });
      return {
        subscribed: false,
        remainingQuota: existing?.remainingQuota ?? 0,
        totalAccepted: existing?.totalAccepted ?? 0,
        templateId: resolvedTemplateId,
      };
    }

    const now = new Date();
    const record = await this.prisma.followUpReminderSubscription.upsert({
      where: { customerId_dogId: { customerId, dogId } },
      create: {
        customerId,
        dogId,
        templateId: resolvedTemplateId,
        remainingQuota: 1,
        totalAccepted: 1,
        lastSubscribedAt: now,
      },
      update: {
        templateId: resolvedTemplateId,
        remainingQuota: { increment: 1 },
        totalAccepted: { increment: 1 },
        lastSubscribedAt: now,
      },
    });

    return {
      subscribed: true,
      remainingQuota: record.remainingQuota,
      totalAccepted: record.totalAccepted,
      templateId: resolvedTemplateId,
    };
  }

  async runDailyReminders(options?: {
    now?: Date;
    dogId?: string;
    customerId?: string;
  }): Promise<{
    scanned: number;
    triggered: number;
    sentInApp: number;
    sentWechat: number;
    deduped: number;
    failed: number;
  }> {
    const now = options?.now ?? new Date();
    const todayText = toBeijingDateText(now);
    const templateId = await this.resolveTemplateId();

    const records = await this.prisma.medicalRecord.findMany({
      where: {
        followUpDate: { not: null },
        status: { in: ['TREATING', 'CHRONIC'] },
        ...(options?.dogId ? { dogId: options.dogId } : {}),
        ...(options?.customerId ? { dog: { ownerId: options.customerId } } : {}),
      },
      include: {
        dog: {
          include: {
            owner: { select: { id: true, wechatOpenid: true } },
          },
        },
      },
    });

    let triggered = 0;
    let sentInApp = 0;
    let sentWechat = 0;
    let deduped = 0;
    let failed = 0;

    for (const rec of records as any[]) {
      if (isCustomOrderPlaceholderMedicalRecord(rec)) continue;
      const dog = rec.dog;
      if (!dog?.ownerId) continue;

      try {
        const followUpDateText = toDateText(rec.followUpDate);
        if (!followUpDateText) continue;
        const daysUntil = diffDateTextDays(followUpDateText, todayText);

        let triggerType: FollowUpReminderTriggerType | null = null;
        if (daysUntil === 1) {
          triggerType = 'BEFORE_1D';
        } else if (daysUntil === 0) {
          triggerType = 'DUE_DAY';
        }
        if (!triggerType) continue;

        triggered += 1;

        const existingLog = await this.prisma.followUpReminderLog.findUnique({
          where: {
            medicalRecordId_followUpDate_triggerType: {
              medicalRecordId: rec.id,
              followUpDate: followUpDateText,
              triggerType,
            },
          },
        });
        if (existingLog && (existingLog.inAppSent || existingLog.wechatSent)) {
          deduped += 1;
          continue;
        }

        let claimedLogId: string | null = existingLog?.id ?? null;
        if (!claimedLogId) {
          try {
            const created = await this.prisma.followUpReminderLog.create({
              data: {
                customerId: dog.ownerId,
                dogId: dog.id,
                medicalRecordId: rec.id,
                followUpDate: followUpDateText,
                triggerType,
                inAppSent: false,
                wechatSent: false,
                sentAt: now,
              },
            });
            claimedLogId = created?.id ?? null;
          } catch (claimErr) {
            if (isUniqueConstraintError(claimErr)) {
              deduped += 1;
              continue;
            }
            throw claimErr;
          }
        }

        const isTomorrow = triggerType === 'BEFORE_1D';
        const diagnosisLabel = String(rec.diagnosis || '健康复诊').trim();
        const hospitalSuffix = rec.hospitalName ? `（${rec.hospitalName}）` : '';
        const title = isTomorrow
          ? `明天记得带${dog.name}去复诊`
          : `今天是${dog.name}的复诊日`;
        const body = `${diagnosisLabel}${hospitalSuffix}预约复诊日期为 ${followUpDateText}，请提前安排时间并带上既往报告原件`;

        const inAppOk = await this.customerMessageService.send({
          customerId: dog.ownerId,
          category: 'HEALTH',
          title,
          body,
          linkType: 'MEDICAL_FOLLOWUP',
          linkId: `${dog.id}:${rec.id}`,
        });
        if (inAppOk) sentInApp += 1;

        const sub = await this.prisma.followUpReminderSubscription.findUnique({
          where: {
            customerId_dogId: { customerId: dog.ownerId, dogId: dog.id },
          },
        });
        let remainingQuota = sub?.remainingQuota ?? 0;
        let wechatOk = false;
        let wechatError: string | null = null;
        const activeTemplateId = sub?.templateId || templateId;

        if (
          this.wechatService &&
          activeTemplateId &&
          dog.owner?.wechatOpenid &&
          remainingQuota > 0
        ) {
          try {
            const sendResult = await this.wechatService.sendSubscriptionMessage({
              touser: dog.owner.wechatOpenid,
              template_id: activeTemplateId,
              page: `pages/dog-profile-health/index?dogId=${dog.id}&tab=medical&recordId=${rec.id}`,
              data: {
                thing1: { value: dog.name.slice(0, 20) || '宝贝' },
                thing2: {
                  value: `${diagnosisLabel}复诊`.slice(0, 20),
                },
                time3: { value: `${followUpDateText} 09:00:00` },
                thing4: {
                  value: (isTomorrow ? '明天复诊，记得带既往报告' : '今天复诊，请按时前往').slice(0, 20),
                },
              },
            });
            if (sendResult?.success === true) {
              wechatOk = true;
              sentWechat += 1;
              remainingQuota = Math.max(0, remainingQuota - 1);
              if (sub) {
                await this.prisma.followUpReminderSubscription.update({
                  where: { id: sub.id },
                  data: { remainingQuota, lastSentAt: now },
                });
              }
            } else {
              const errMsg = String(sendResult?.error || '微信订阅消息发送失败');
              wechatError = errMsg.slice(0, 240);
              if (isWechatSubscriptionRejected(errMsg) && sub) {
                await this.prisma.followUpReminderSubscription.update({
                  where: { id: sub.id },
                  data: { remainingQuota: 0 },
                });
              }
            }
          } catch (wechatErr: any) {
            wechatError = String(wechatErr?.message || wechatErr).slice(0, 240);
          }
        }

        if (claimedLogId) {
          await this.prisma.followUpReminderLog.update({
            where: { id: claimedLogId },
            data: {
              inAppSent: inAppOk,
              wechatSent: wechatOk,
              wechatError,
            },
          });
        }
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `[FollowUpReminder] 处理病历 ${rec.id} 失败: ${(error as Error).message}`,
        );
      }
    }

    return {
      scanned: records.length,
      triggered,
      sentInApp,
      sentWechat,
      deduped,
      failed,
    };
  }
}
