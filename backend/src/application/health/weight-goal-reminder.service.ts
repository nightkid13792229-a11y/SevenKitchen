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

const DAY_MS = 24 * 60 * 60 * 1000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type WeightGoalReminderTriggerType =
  | 'ACTIVE_7D'
  | 'MAINTENANCE_15D'
  | 'PRE_PAUSE_7W'
  | 'AUTO_PAUSED_8W';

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
  targetWeightKg: number;
  currentKcal: number;
  cycleDays: number;
}) {
  const { triggerType, dogName, direction, targetWeightKg, currentKcal, cycleDays } =
    params;
  const dirLabel = direction === 'GAIN' ? '增重' : '减重';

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
  ) {}

  async resolveTemplateId(): Promise<string | null> {
    const [globalConfig, shopConfig] = await Promise.all([
      this.prisma.globalConfig
        ?.findUnique({
          where: { id: 'singleton' },
          select: {
            wechatTemplateWeightReminder: true,
            wechatTemplateVaccineReminder: true,
          },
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

        const anchorDate = plan.lastWeighInDate ?? plan.startDate;
        const cycleDays = resolveWeighInCycleDays(plan.status);

        // 1. 维持期满 3 个月 -> 自动结束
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
          await this.dispatchReminder({
            plan,
            dog,
            triggerType: 'AUTO_PAUSED_8W',
            triggerKey: dateText,
            cycleDays,
            templateId,
            dateText,
            now,
          }).catch(() => undefined);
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
        const hourStr = String(
          typeof plan.remindHour === 'number' ? plan.remindHour : 9,
        ).padStart(2, '0');
        const result = await this.wechatService.sendSubscriptionMessage({
          touser: dog.owner.wechatOpenid,
          template_id: templateId,
          page: `pages/dog-profile-health/index?dogId=${dog.id}&tab=weight`,
          data: {
            thing1: { value: (dog.name || '宝贝').slice(0, 20) },
            thing2: { value: copy.wechatType },
            time3: { value: `${dateText} ${hourStr}:00:00` },
            thing4: { value: copy.wechatNote },
          },
        });
        if (result && result.success === false) {
          const msg = String(result.error || 'wechat subscribe send failed');
          wechatError = msg.slice(0, 240);
          if (msg.includes('43101')) {
            nextWechatQuota = 0;
          }
        } else {
          wechatOk = true;
          nextWechatQuota = Math.max(0, nextWechatQuota - 1);
        }
      } catch (err) {
        const msg = String((err as Error)?.message || err || 'unknown');
        wechatError = msg.slice(0, 240);
        if (msg.includes('43101')) {
          nextWechatQuota = 0;
        }
      }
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
