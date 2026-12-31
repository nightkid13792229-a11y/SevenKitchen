import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, WeightGoalPlanStatus } from '@prisma/client';
import {
  resolveWeighInCycleDays,
  shouldCompleteMaintenance,
  shouldPauseForInactivity,
  shouldWarnPrePause,
} from '../../domain/dog/weight-goal-plan';
import { PrismaService } from '../../infrastructure/prisma.service';
import { WechatService } from '../../infrastructure/wechat/wechat.service';
import { CustomerMessageService } from '../message/customer-message.service';
import { NotificationObservabilityService } from '../analytics/notification-observability.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type WeightGoalReminderTriggerType =
  | 'ACTIVE_7D'
  | 'MAINTENANCE_15D'
  | 'PRE_PAUSE_7W'
  | 'AUTO_PAUSED_8W'
  | 'MAINTENANCE_COMPLETED';

export async function resolveWeightGoalTemplateId(
  prisma: Pick<PrismaService, 'globalConfig' | 'supplementShopConfig'>,
): Promise<string | null> {
  const [globalConfig, shopConfig] = await Promise.all([
    prisma.globalConfig
      ?.findUnique?.({
        where: { id: 'singleton' },
        select: {
          wechatTemplateWeightReminder: true,
          wechatTemplateVaccineReminder: true,
        },
      })
      ?.catch(() => null) ?? Promise.resolve(null),
    prisma.supplementShopConfig
      ?.findUnique?.({
        where: { id: 'singleton' },
        select: { wechatTemplateScheduled: true },
      })
      ?.catch(() => null) ?? Promise.resolve(null),
  ]);

  const candidates = [
    globalConfig?.wechatTemplateWeightReminder,
    process.env.WECHAT_TEMPLATE_WEIGHT_REMINDER,
    globalConfig?.wechatTemplateVaccineReminder,
    shopConfig?.wechatTemplateScheduled,
  ];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function getBeijingDateAndHour(now: Date): {
  dateText: string;
  hour: number;
} {
  const shifted = new Date(now.getTime() + BEIJING_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return {
    dateText: `${year}-${month}-${day}`,
    hour: shifted.getUTCHours(),
  };
}

function formatWeightReminderCopy(params: {
  triggerType: WeightGoalReminderTriggerType;
  dogName: string;
  direction: string;
  planMode?: string | null;
  targetWeightKg: number;
  currentKcal: number;
  cycleDays: number;
}) {
  const {
    triggerType,
    dogName,
    direction,
    planMode,
    targetWeightKg,
    currentKcal,
    cycleDays,
  } = params;
  const isPuppyMode = planMode === 'PUPPY_BODY_CONDITION';
  const dirLabel = isPuppyMode ? '幼犬体态管理' : direction === 'GAIN' ? '增重' : '减重';

  if (triggerType === 'PRE_PAUSE_7W') {
    return {
      title: `【${dogName}】连续 7 周未称重，计划即将暂停`,
      body: `已超过 7 周未记录体重。若再有 1 周未称重，${dirLabel}计划将自动暂停并恢复基础维持热量；今天称重即可继续。`,
      wechatType: '体重计划即将暂停'.slice(0, 20),
      wechatNote: '请尽快记录一次体重以继续计划'.slice(0, 20),
    };
  }

  if (triggerType === 'AUTO_PAUSED_8W') {
    return {
      title: `【${dogName}】连续 8 周未称重，计划已自动暂停`,
      body: `因连续 8 周未更新体重，${dirLabel}计划已自动暂停，配方与点单已恢复按基础维持热量估算。记一次新体重即可随时恢复。`,
      wechatType: '体重计划已自动暂停'.slice(0, 20),
      wechatNote: '记录新体重可随时恢复计划'.slice(0, 20),
    };
  }

  if (isPuppyMode) {
    return {
      title: `【${dogName}】满 ${cycleDays} 天了，来摸摸肋骨复评体态吧`,
      body: `${dogName}正在进行幼犬温和控体态（正餐随生长足量供应、零食清零），建议每 ${cycleDays} 天称一次生长体重并摸肋骨复评体态。`,
      wechatType: '幼犬体态复评提醒'.slice(0, 20),
      wechatNote: `已满${cycleDays}天，建议称重并复评体态`.slice(0, 20),
    };
  }

  if (triggerType === 'MAINTENANCE_15D') {
    return {
      title: `【${dogName}】维持期满 ${cycleDays} 天，来称一次体重吧`,
      body: `${dogName}正在维持 ${targetWeightKg} kg 成果（当前每日热量 ${currentKcal} 千卡），每 ${cycleDays} 天复称一次有助于防反弹。`,
      wechatType: '维持期定期复称提醒'.slice(0, 20),
      wechatNote: `距上次称重已满${cycleDays}天，建议复称`.slice(0, 20),
    };
  }

  return {
    title: `【${dogName}】${dirLabel}第 ${cycleDays} 天，记得称重哦`,
    body: `距离上次称重已满 ${cycleDays} 天（当前计划 ${currentKcal} 千卡/天，目标 ${targetWeightKg} kg），记录体重后系统会自动评估是否需要微调。`,
    wechatType: `${dirLabel}定期称重提醒`.slice(0, 20),
    wechatNote: `距上次称重已满${cycleDays}天，来记体重`.slice(0, 20),
  };
}

@Injectable()
export class WeightGoalReminderService {
  private readonly logger = new Logger(WeightGoalReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly customerMessageService: CustomerMessageService,
    @Optional() private readonly wechatService?: WechatService,
    @Optional()
    private readonly notificationObserver?: NotificationObservabilityService,
  ) {}

  async resolveTemplateId(): Promise<string | null> {
    return resolveWeightGoalTemplateId(this.prisma);
  }

  async runHourlyChecks(options?: {
    now?: Date;
    ignoreHour?: boolean;
  }): Promise<{
    scanned: number;
    triggered: number;
    sentInApp: number;
    sentWechat: number;
    autoPaused: number;
    completedMaintenance: number;
    deduped: number;
    failed: number;
  }> {
    const now = options?.now ?? new Date();
    const { dateText, hour } = getBeijingDateAndHour(now);
    const templateId = await this.resolveTemplateId();

    const plans = await this.prisma.weightGoalPlan.findMany({
      where: {
        status: {
          in: [WeightGoalPlanStatus.ACTIVE, WeightGoalPlanStatus.MAINTENANCE],
        },
      },
      include: {
        dog: {
          select: {
            id: true,
            name: true,
            ownerId: true,
            owner: {
              select: {
                id: true,
                wechatOpenid: true,
              },
            },
          },
        },
      },
    });

    let triggered = 0;
    let sentInApp = 0;
    let sentWechat = 0;
    let autoPaused = 0;
    let completedMaintenance = 0;
    let deduped = 0;
    let failed = 0;

    for (const plan of plans) {
      try {
        const dog = plan.dog;
        if (!dog?.ownerId) continue;

        const isPuppyMode = (plan as any).planMode === 'PUPPY_BODY_CONDITION';
        const lastBcsReviewAt: Date | null =
          (plan as any).lastBcsReviewAt instanceof Date
            ? (plan as any).lastBcsReviewAt
            : null;
        // 幼犬温和控体态模式每 14 天做肋骨复评也属于有效活跃打卡，防止被误判连续 8 周停更暂停
        const baseAnchor = plan.lastWeighInDate ?? plan.startDate;
        const anchorDate =
          isPuppyMode &&
          lastBcsReviewAt &&
          (!baseAnchor || lastBcsReviewAt.getTime() > baseAnchor.getTime())
            ? lastBcsReviewAt
            : baseAnchor;
        const cycleDays = resolveWeighInCycleDays(plan.status, (plan as any).planMode);

        // 1. 维持期满 3 个月 -> 自动结束，并发送祝贺站内信与写结项记录
        if (
          plan.status === WeightGoalPlanStatus.MAINTENANCE &&
          shouldCompleteMaintenance({
            maintenanceStartedAt: plan.maintenanceStartedAt,
            asOf: now,
          })
        ) {
          await this.prisma.weightGoalPlan.update({
            where: { id: plan.id },
            data: {
              status: WeightGoalPlanStatus.COMPLETED,
              isApplied: false,
              completedAt: now,
              pendingAdjustment: Prisma.DbNull,
            },
          });
          completedMaintenance += 1;
          const completionSent = await this.recordMaintenanceCompletion({
            plan,
            dog,
            dateText,
            now,
          }).catch(() => false);
          if (completionSent) sentInApp += 1;
          continue;
        }

        // 2. 进行中计划连续 8 周未称重 -> 自动暂停并解除全站热量覆盖
        if (
          plan.status === WeightGoalPlanStatus.ACTIVE &&
          shouldPauseForInactivity({
            lastWeighInDate: anchorDate,
            asOf: now,
          })
        ) {
          await this.prisma.weightGoalPlan.update({
            where: { id: plan.id },
            data: {
              status: WeightGoalPlanStatus.PAUSED,
              isApplied: false,
              pausedAt: now,
              pausedReason: '连续 8 周没有称重',
              pendingAdjustment: Prisma.DbNull,
            },
          });
          autoPaused += 1;
          const dispatch = await this.dispatchReminder({
            plan,
            dog,
            triggerType: 'AUTO_PAUSED_8W',
            triggerKey: dateText,
            cycleDays,
            templateId,
            dateText,
            now,
          }).catch(() => null);
          if (dispatch && !dispatch.deduped) {
            if (dispatch.inAppOk) sentInApp += 1;
            if (dispatch.wechatOk) sentWechat += 1;
            if (dispatch.nextWechatQuota !== Number(plan.remindWechatQuota ?? 0)) {
              await this.prisma.weightGoalPlan.update({
                where: { id: plan.id },
                data: { remindWechatQuota: dispatch.nextWechatQuota },
              });
            }
          }
          continue;
        }

        const planRemindHour =
          typeof plan.remindHour === 'number' ? plan.remindHour : 9;
        const matchesHour = options?.ignoreHour || hour === planRemindHour;
        if (!matchesHour) {
          continue;
        }

        // 3. 第 7 周停更前预警（只发一次）
        if (
          plan.status === WeightGoalPlanStatus.ACTIVE &&
          shouldWarnPrePause({
            lastWeighInDate: anchorDate,
            prePauseWarnedAt: plan.prePauseWarnedAt,
            asOf: now,
          })
        ) {
          const dispatch = await this.dispatchReminder({
            plan,
            dog,
            triggerType: 'PRE_PAUSE_7W',
            triggerKey: dateText,
            cycleDays,
            templateId,
            dateText,
            now,
          });
          if (dispatch.deduped) {
            deduped += 1;
          } else {
            triggered += 1;
            if (dispatch.inAppOk) sentInApp += 1;
            if (dispatch.wechatOk) sentWechat += 1;
            await this.prisma.weightGoalPlan.update({
              where: { id: plan.id },
              data: {
                prePauseWarnedAt: now,
                ...(dispatch.nextWechatQuota !== plan.remindWechatQuota
                  ? { remindWechatQuota: dispatch.nextWechatQuota }
                  : {}),
              },
            });
          }
          continue;
        }

        // 4. 定期称重提醒（进行中 7 天 / 维持期 15 天）
        if (!plan.remindEnabled || !anchorDate) {
          continue;
        }
        const elapsedMs = now.getTime() - anchorDate.getTime();
        if (elapsedMs < cycleDays * DAY_MS - HOUR_MS) {
          continue;
        }
        if (
          plan.lastReminderSentAt &&
          now.getTime() - plan.lastReminderSentAt.getTime() <
            cycleDays * DAY_MS - HOUR_MS
        ) {
          continue;
        }

        const triggerType: WeightGoalReminderTriggerType =
          plan.status === WeightGoalPlanStatus.MAINTENANCE
            ? 'MAINTENANCE_15D'
            : 'ACTIVE_7D';

        const dispatch = await this.dispatchReminder({
          plan,
          dog,
          triggerType,
          triggerKey: dateText,
          cycleDays,
          templateId,
          dateText,
          now,
        });

        if (dispatch.deduped) {
          deduped += 1;
          continue;
        }

        triggered += 1;
        if (dispatch.inAppOk) sentInApp += 1;
        if (dispatch.wechatOk) sentWechat += 1;
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastReminderSentAt: now,
            ...(dispatch.nextWechatQuota !== plan.remindWechatQuota
              ? { remindWechatQuota: dispatch.nextWechatQuota }
              : {}),
          },
        });
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `[WeightGoalReminder] 处理计划 ${plan.id} 失败: ${(error as Error).message}`,
        );
      }
    }

    return {
      scanned: plans.length,
      triggered,
      sentInApp,
      sentWechat,
      autoPaused,
      completedMaintenance,
      deduped,
      failed,
    };
  }

  private async recordMaintenanceCompletion(params: {
    plan: any;
    dog: {
      id: string;
      name: string;
      ownerId: string;
    };
    dateText: string;
    now: Date;
  }): Promise<boolean> {
    const { plan, dog, dateText, now } = params;
    const existing = await this.prisma.weightGoalReminderLog
      .findUnique({
        where: {
          planId_triggerType_triggerKey: {
            planId: plan.id,
            triggerType: 'MAINTENANCE_COMPLETED',
            triggerKey: dateText,
          },
        },
      })
      .catch(() => null);
    if (existing) {
      return false;
    }

    const dogName = dog.name?.trim() || '宝贝';
    const dirLabel = plan.direction === 'GAIN' ? '增重' : '减重';
    const inAppOk = await this.customerMessageService.send({
      customerId: dog.ownerId,
      category: 'HEALTH',
      title: `【${dogName}】恭喜顺利完成 3 个月维持期，计划已圆满结项`,
      body: `${dogName}已完成${dirLabel}目标并顺利度过 3 个月维持巩固期（目标体重 ${plan.targetWeightKg} kg），系统已自动结项并恢复日常维持热量。今后也欢迎继续记录体重追踪体态。`,
      linkType: 'WEIGHT',
      linkId: dog.id,
    });

    await this.prisma.weightGoalReminderLog.create({
      data: {
        customerId: dog.ownerId,
        dogId: dog.id,
        planId: plan.id,
        triggerType: 'MAINTENANCE_COMPLETED',
        triggerKey: dateText,
        inAppSent: inAppOk,
        wechatSent: false,
        wechatError: null,
        sentAt: now,
      },
    });

    return inAppOk;
  }

  private async dispatchReminder(params: {
    plan: any;
    dog: {
      id: string;
      name: string;
      ownerId: string;
      owner?: { id: string; wechatOpenid?: string | null } | null;
    };
    triggerType: WeightGoalReminderTriggerType;
    triggerKey: string;
    cycleDays: number;
    templateId: string | null;
    dateText: string;
    now: Date;
  }): Promise<{
    deduped: boolean;
    inAppOk: boolean;
    wechatOk: boolean;
    nextWechatQuota: number;
  }> {
    const {
      plan,
      dog,
      triggerType,
      triggerKey,
      cycleDays,
      templateId,
      dateText,
      now,
    } = params;

    const existing = await this.prisma.weightGoalReminderLog.findUnique({
      where: {
        planId_triggerType_triggerKey: {
          planId: plan.id,
          triggerType,
          triggerKey,
        },
      },
    });
    if (existing) {
      return {
        deduped: true,
        inAppOk: false,
        wechatOk: false,
        nextWechatQuota: Number(plan.remindWechatQuota ?? 0),
      };
    }

    const copy = formatWeightReminderCopy({
      triggerType,
      dogName: dog.name || '宝贝',
      direction: plan.direction,
      planMode: plan.planMode,
      targetWeightKg: plan.targetWeightKg,
      currentKcal: plan.currentKcal,
      cycleDays,
    });

    const inAppOk = await this.customerMessageService.send({
      customerId: dog.ownerId,
      category: 'HEALTH',
      title: copy.title,
      body: copy.body,
      linkType: 'WEIGHT',
      linkId: dog.id,
    });

    let wechatOk = false;
    let wechatError: string | null = null;
    let nextWechatQuota = Number(plan.remindWechatQuota ?? 0);

    if (
      this.wechatService &&
      templateId &&
      dog.owner?.wechatOpenid &&
      nextWechatQuota > 0
    ) {
      try {
        const rawHour =
          typeof plan.remindHour === 'number' && Number.isFinite(plan.remindHour)
            ? Math.round(plan.remindHour)
            : 9;
        const safeHour = Math.min(23, Math.max(0, rawHour));
        const hourStr = String(safeHour).padStart(2, '0');
        const result = await this.wechatService.sendSubscriptionMessage({
          touser: dog.owner.wechatOpenid,
          template_id: templateId,
          page: `pages/dog-profile-health/index?dogId=${dog.id}&tab=weight`,
          data: {
            thing1: { value: (dog.name?.trim() || '宝贝').slice(0, 20) },
            thing2: { value: copy.wechatType },
            time3: { value: `${dateText} ${hourStr}:00` },
            thing4: { value: copy.wechatNote },
          },
        });
        if (result?.success === true) {
          wechatOk = true;
          nextWechatQuota = Math.max(0, nextWechatQuota - 1);
        } else {
          const msg = String(result?.error || 'wechat subscribe send failed');
          wechatError = msg.slice(0, 240);
          if (/43101|refuse/i.test(msg)) {
            nextWechatQuota = 0;
          }
        }
      } catch (err) {
        const msg = String((err as Error)?.message || err || 'unknown');
        wechatError = msg.slice(0, 240);
        if (/43101|refuse/i.test(msg)) {
          nextWechatQuota = 0;
        }
      }
    } else if (
      templateId &&
      dog.owner?.wechatOpenid &&
      nextWechatQuota <= 0
    ) {
      void this.notificationObserver?.recordSubscribeDelivery({
        openid: dog.owner.wechatOpenid,
        templateId,
        targetPage: `pages/dog-profile-health/index?dogId=${dog.id}&tab=weight`,
        success: false,
        error: '43101 - local quota exhausted (unsubscribed)',
        scene: 'WEIGHT',
        customerId: dog.ownerId,
        bizType: 'WEIGHT',
        bizId: plan.id,
      });
    }

    await this.prisma.weightGoalReminderLog.create({
      data: {
        customerId: dog.ownerId,
        dogId: dog.id,
        planId: plan.id,
        triggerType,
        triggerKey,
        inAppSent: inAppOk,
        wechatSent: wechatOk,
        wechatError,
        sentAt: now,
      },
    });

    return {
      deduped: false,
      inAppOk,
      wechatOk,
      nextWechatQuota,
    };
  }
}
