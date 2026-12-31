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
import { NotificationObservabilityService } from '../analytics/notification-observability.service';
import {
  diffDateTextDays,
  isWechatSubscriptionRejected,
  toBeijingDateText,
} from './vaccine-reminder.service';
import { isCustomOrderPlaceholderMedicalRecord } from './health.service';
import {
  shiftDateTextDays,
  toCalendarDateText,
} from '../../domain/health/medical-activity';

function sanitizeWechatThing(value: unknown, fallback: string, maxChars = 20): string {
  const cleaned = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  return Array.from(base).slice(0, maxChars).join('') || fallback;
}

function formatFollowUpThing2(diagnosisLabel: string, actionWord: string): string {
  const cleaned = diagnosisLabel.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return actionWord;
  if (cleaned.endsWith('复诊') || cleaned.endsWith('复查')) {
    return sanitizeWechatThing(cleaned, actionWord);
  }
  return sanitizeWechatThing(`${cleaned}${actionWord}`, actionWord);
}

export type FollowUpReminderTriggerType = 'BEFORE_1D' | 'DUE_DAY';
export type FollowUpReminderRecordKind = 'MEDICAL' | 'CHECKUP';

export interface CustomerFollowUpReminderItem {
  /** 兼容旧端字段：看病记录为 medicalRecordId，体检记录同步填充 checkupRecordId */
  medicalRecordId: string;
  recordKind: FollowUpReminderRecordKind;
  recordId: string;
  dogId: string;
  dogName: string;
  title: string;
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
    @Optional()
    private readonly notificationObserver?: NotificationObservabilityService,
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
              status: { not: 'RECOVERED' },
            },
            orderBy: { followUpDate: 'asc' },
          },
          checkupRecords: {
            where: {
              followUpDate: { not: null },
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
      for (const rec of (dog.medicalRecords || []) as any[]) {
        if (isCustomOrderPlaceholderMedicalRecord(rec)) continue;
        const followUpDate = toCalendarDateText(rec.followUpDate);
        if (!followUpDate) continue;
        const daysUntil = diffDateTextDays(followUpDate, todayText);
        if (daysUntil < -7) continue;
        const title = String(
          rec.diagnosis || rec.chiefComplaint || '复诊提醒',
        ).trim();
        items.push({
          medicalRecordId: rec.id,
          recordKind: 'MEDICAL',
          recordId: rec.id,
          dogId: dog.id,
          dogName: dog.name,
          title,
          diagnosis: title,
          hospitalName: rec.hospitalName || '',
          medications: Array.isArray(rec.medications) ? rec.medications : [],
          followUpDate,
          daysUntil,
          remainingQuota: quotaByDog.get(dog.id) ?? 0,
        });
      }
      for (const rec of ((dog as any).checkupRecords || []) as any[]) {
        const followUpDate = toCalendarDateText(rec.followUpDate);
        if (!followUpDate) continue;
        const daysUntil = diffDateTextDays(followUpDate, todayText);
        // 体检无「已痊愈」状态：逾期超过 7 天自动退出待跟进与提醒
        if (daysUntil < -7) continue;
        const title = String(rec.findings || '检查复查').trim();
        items.push({
          medicalRecordId: rec.id,
          recordKind: 'CHECKUP',
          recordId: rec.id,
          dogId: dog.id,
          dogName: dog.name,
          title,
          diagnosis: title,
          hospitalName: rec.hospitalName || '',
          medications: [],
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
    const windowStart = new Date(`${shiftDateTextDays(todayText, -2)}T00:00:00.000Z`);
    const windowEnd = new Date(`${shiftDateTextDays(todayText, 2)}T23:59:59.999Z`);
    const templateId = await this.resolveTemplateId();

    const [medicalRecords, checkupRecords] = await Promise.all([
      this.prisma.medicalRecord.findMany({
        where: {
          followUpDate: { not: null, gte: windowStart, lte: windowEnd },
          status: { not: 'RECOVERED' },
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
      }),
      this.prisma.checkupRecord?.findMany
        ? this.prisma.checkupRecord.findMany({
            where: {
              followUpDate: { not: null, gte: windowStart, lte: windowEnd },
              ...(options?.dogId ? { dogId: options.dogId } : {}),
              ...(options?.customerId
                ? { dog: { ownerId: options.customerId } }
                : {}),
            },
            include: {
              dog: {
                include: {
                  owner: { select: { id: true, wechatOpenid: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const targets: Array<{
      recordKind: FollowUpReminderRecordKind;
      rec: any;
    }> = [
      ...(medicalRecords as any[])
        .filter((rec) => !isCustomOrderPlaceholderMedicalRecord(rec))
        .map((rec) => ({ recordKind: 'MEDICAL' as const, rec })),
      ...(checkupRecords as any[]).map((rec) => ({
        recordKind: 'CHECKUP' as const,
        rec,
      })),
    ];

    let triggered = 0;
    let sentInApp = 0;
    let sentWechat = 0;
    let deduped = 0;
    let failed = 0;

    for (const { recordKind, rec } of targets) {
      const dog = rec.dog;
      if (!dog?.ownerId) continue;

      try {
        const followUpDateText = toCalendarDateText(rec.followUpDate);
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
            recordKind_recordId_followUpDate_triggerType: {
              recordKind,
              recordId: rec.id,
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
                recordKind,
                recordId: rec.id,
                medicalRecordId: recordKind === 'MEDICAL' ? rec.id : null,
                checkupRecordId: recordKind === 'CHECKUP' ? rec.id : null,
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
        const isCheckup = recordKind === 'CHECKUP';
        const actionWord = isCheckup ? '复查' : '复诊';
        const diagnosisLabel = String(
          isCheckup
            ? rec.findings || '检查复查'
            : rec.diagnosis || rec.chiefComplaint || '健康复诊',
        ).trim();
        const hospitalSuffix = rec.hospitalName ? `（${rec.hospitalName}）` : '';
        const title = isTomorrow
          ? `明天记得带${dog.name}去${actionWord}`
          : `今天是${dog.name}的${actionWord}日`;
        const body = `${diagnosisLabel}${hospitalSuffix}预约${actionWord}日期为 ${followUpDateText}，请提前安排时间并带上既往报告原件`;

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
                thing1: { value: sanitizeWechatThing(dog.name, '宝贝') },
                thing2: {
                  value: formatFollowUpThing2(diagnosisLabel, actionWord),
                },
                time3: { value: `${followUpDateText} 09:00:00` },
                thing4: {
                  value: sanitizeWechatThing(
                    isTomorrow
                      ? `明天${actionWord}，记得带既往报告`
                      : `今天${actionWord}，请按时前往`,
                    `按时${actionWord}`,
                  ),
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
            if (isWechatSubscriptionRejected(wechatError) && sub) {
              await this.prisma.followUpReminderSubscription.update({
                where: { id: sub.id },
                data: { remainingQuota: 0 },
              });
            }
          }
        } else if (
          activeTemplateId &&
          dog.owner?.wechatOpenid &&
          remainingQuota <= 0
        ) {
          void this.notificationObserver?.recordSubscribeDelivery({
            openid: dog.owner.wechatOpenid,
            templateId: activeTemplateId,
            targetPage: `pages/dog-profile-health/index?dogId=${dog.id}&tab=medical&recordId=${rec.id}`,
            success: false,
            error: '43101 - local quota exhausted (unsubscribed)',
            scene: 'FOLLOWUP',
            customerId: dog.ownerId,
            bizType: 'MEDICAL_FOLLOWUP',
            bizId: rec.id,
          });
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
          `[FollowUpReminder] 处理${recordKind === 'CHECKUP' ? '体检' : '病历'} ${rec.id} 失败: ${(error as Error).message}`,
        );
      }
    }

    return {
      scanned: targets.length,
      triggered,
      sentInApp,
      sentWechat,
      deduped,
      failed,
    };
  }
}
