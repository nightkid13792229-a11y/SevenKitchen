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
  buildPlanView,
  parseDateText,
  toDateText,
  toVaccineDecisionMap,
  type VaccinePlanView,
} from '../../domain/health/vaccine/engine';
import type { PlanStepDto } from '../../domain/health/vaccine/plan-view';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 老板确认的三次提醒节奏（2026-12-10）：
 * - BEFORE_7D  ：到期前 7 天
 * - DUE_DAY    ：窗口当天
 * - OVERDUE_3D ：逾期第 3 天
 */
export type VaccineReminderTriggerType = 'BEFORE_7D' | 'DUE_DAY' | 'OVERDUE_3D';

export type DogVaccineUrgency =
  | 'OVERDUE'
  | 'DUE'
  | 'UPCOMING_7D'
  | 'UPCOMING'
  | 'CALM';

export interface DogVaccineReminderSummaryItem {
  dogId: string;
  dogName: string;
  urgency: DogVaccineUrgency;
  needsAttention: boolean;
  daysUntilWindow: number | null;
  daysPastEnd: number | null;
  next: PlanStepDto | null;
  bannerTitle: string | null;
  bannerDetail: string | null;
  remainingQuota: number;
  hasRecords: boolean;
}

export interface CustomerVaccineReminderSummary {
  enabled: boolean;
  templateId: string | null;
  urgentCount: number;
  dogs: DogVaccineReminderSummaryItem[];
}

export interface EvaluatedStepTrigger {
  step: PlanStepDto;
  triggerType: VaccineReminderTriggerType;
  /** 稳定的去重锚点日期（原窗口起始日，防止挪到今天的逾期步骤每天重复触发） */
  anchorWindowStart: string;
  daysUntilWindow: number;
  daysPastEnd: number;
}

/** 计算 dateA - dateB 的整天数（按 UTC 日期，避免时区漂移） */
export function diffDateTextDays(dateA: string, dateB: string): number {
  const a = parseDateText(dateA);
  const b = parseDateText(dateB);
  if (!a || !b) return 0;
  return Math.round((a.getTime() - b.getTime()) / DAY_MS);
}

/** 转为东八区（北京时间）当天日期 YYYY-MM-DD（不依赖服务器本地时区） */
export function toBeijingDateText(now: Date = new Date()): string {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const year = bj.getUTCFullYear();
  const month = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const day = String(bj.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 判断某一步在 today 是否命中三次提醒节奏之一。
 *
 * 纯函数，便于穷举单元测试：
 * - BEFORE_7D  ：距离起针日/复查日还有 1~7 天（窗口未开）
 * - DUE_DAY    ：已进入可打窗口 / 抗体复查当天 / 抗体不合格需尽快补打
 * - OVERDUE_3D ：超过建议期（原窗口或当前窗口结束日 / 抗体复查日 / 抗体不合格日）>= 3 天
 */
export function evaluateStepReminderTrigger(
  step: PlanStepDto,
  todayText: string,
): EvaluatedStepTrigger | null {
  if (!step || step.status === 'DONE') {
    return null;
  }

  // ① 核心抗体不合格 → 补一针（以检测日为稳定去重锚点，避免窗口每天滑走导致永远不提醒）
  if (step.titerFail?.testedAt) {
    const anchorWindowStart = step.titerFail.testedAt;
    const daysSinceFail = diffDateTextDays(todayText, anchorWindowStart);
    if (daysSinceFail < 0) return null;
    if (daysSinceFail >= 3) {
      return {
        step,
        triggerType: 'OVERDUE_3D',
        anchorWindowStart,
        daysUntilWindow: -daysSinceFail,
        daysPastEnd: daysSinceFail,
      };
    }
    return {
      step,
      triggerType: 'DUE_DAY',
      anchorWindowStart,
      daysUntilWindow: 0,
      daysPastEnd: 0,
    };
  }

  // ② 核心抗体合格 → 满 1 年复查（按 nextReviewAt 走同样的 7天前 / 当天 / 逾期3天 节奏）
  if (step.titer?.nextReviewAt) {
    const anchorWindowStart = step.titer.nextReviewAt;
    const daysUntilWindow = diffDateTextDays(anchorWindowStart, todayText);
    const daysPastEnd = diffDateTextDays(todayText, anchorWindowStart);
    if (daysUntilWindow >= 1 && daysUntilWindow <= 7) {
      return {
        step,
        triggerType: 'BEFORE_7D',
        anchorWindowStart,
        daysUntilWindow,
        daysPastEnd,
      };
    }
    if (daysUntilWindow === 0) {
      return {
        step,
        triggerType: 'DUE_DAY',
        anchorWindowStart,
        daysUntilWindow,
        daysPastEnd,
      };
    }
    if (daysPastEnd >= 3) {
      return {
        step,
        triggerType: 'OVERDUE_3D',
        anchorWindowStart,
        daysUntilWindow,
        daysPastEnd,
      };
    }
    return null;
  }

  const anchorWindowStart = step.missedWindowStart || step.windowStart;
  const effectiveWindowEnd = step.missedWindowEnd || step.windowEnd;
  const daysUntilWindow = diffDateTextDays(anchorWindowStart, todayText);
  const daysPastEnd = diffDateTextDays(todayText, effectiveWindowEnd);

  // 原窗口已过（被挪到今天或标为 OVERDUE）
  if (step.missedWindowEnd || step.status === 'OVERDUE') {
    if (daysPastEnd >= 3) {
      return {
        step,
        triggerType: 'OVERDUE_3D',
        anchorWindowStart,
        daysUntilWindow,
        daysPastEnd,
      };
    }
    return null;
  }

  // 正常排期步骤：前 7 天 → 当天窗口期 → 逾期第 3 天
  if (daysUntilWindow >= 1 && daysUntilWindow <= 7) {
    return {
      step,
      triggerType: 'BEFORE_7D',
      anchorWindowStart,
      daysUntilWindow,
      daysPastEnd,
    };
  }

  if (daysUntilWindow <= 0 && daysPastEnd <= 0) {
    return {
      step,
      triggerType: 'DUE_DAY',
      anchorWindowStart,
      daysUntilWindow,
      daysPastEnd,
    };
  }

  if (daysPastEnd >= 3) {
    return {
      step,
      triggerType: 'OVERDUE_3D',
      anchorWindowStart,
      daysUntilWindow,
      daysPastEnd,
    };
  }

  return null;
}

const TRIGGER_PRIORITY: Record<VaccineReminderTriggerType, number> = {
  OVERDUE_3D: 0,
  DUE_DAY: 1,
  BEFORE_7D: 2,
};

/** 微信订阅消息返回中代表「用户拒收 / 无订阅配额」的错误判定 */
export function isWechatSubscriptionRejected(message: string): boolean {
  return /43101|refuse/i.test(String(message || ''));
}

/** 计算北京时间当天 00:00:00 对应的 UTC Date（不依赖服务器本地时区） */
function beijingDayBoundsUtc(todayText: string): { start: Date; end: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(todayText || '').trim());
  if (!match) {
    const fallback = new Date();
    return { start: fallback, end: new Date(fallback.getTime() + DAY_MS) };
  }
  const utcMidnight = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  const start = new Date(utcMidnight - 8 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + DAY_MS);
  return { start, end };
}

/** 是否属于数据库唯一约束冲突（并发任务抢先占位） */
function isUniqueConstraintError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === 'P2002') return true;
  const msg = String((error as Error)?.message || error || '');
  return /unique constraint|duplicate key/i.test(msg);
}

/** 把步骤评估为用于首页/概览/红点的紧急度与大白话横幅 */
export function buildDogUrgencySummary(input: {
  dogId: string;
  dogName: string;
  plan: VaccinePlanView;
  todayText: string;
  remainingQuota: number;
  hasRecords: boolean;
}): DogVaccineReminderSummaryItem {
  const { dogId, dogName, plan, todayText, remainingQuota, hasRecords } = input;
  const next = plan.next;

  if (!next || next.status === 'DONE') {
    return {
      dogId,
      dogName,
      urgency: 'CALM',
      needsAttention: false,
      daysUntilWindow: null,
      daysPastEnd: null,
      next: null,
      bannerTitle: null,
      bannerDetail: null,
      remainingQuota,
      hasRecords,
    };
  }

  const kindName = next.kindShort || next.kindLabel || '疫苗';
  const anchorStart = next.missedWindowStart || next.windowStart;
  const effectiveEnd = next.missedWindowEnd || next.windowEnd;
  const daysUntilWindow = diffDateTextDays(anchorStart, todayText);
  const daysPastEnd = diffDateTextDays(todayText, effectiveEnd);

  // 核心抗体不合格：明说原因，不误写成普通待补录
  if (next.titerFail) {
    return {
      dogId,
      dogName,
      urgency: 'OVERDUE',
      needsAttention: true,
      daysUntilWindow,
      daysPastEnd: Math.max(diffDateTextDays(todayText, next.titerFail.testedAt), 1),
      next,
      bannerTitle: `${dogName}的核心抗体不合格，建议补一针`,
      bannerDetail: `上次检测 ${next.titerFail.testedAt} 结果不合格，建议尽快带去补打核心疫苗`,
      remainingQuota,
      hasRecords,
    };
  }

  // 抗体不合格补打后满 4 周复测（P0-4）
  if (next.titerRecheck) {
    if (next.status === 'OVERDUE' || next.status === 'DUE' || daysUntilWindow <= 0) {
      return {
        dogId,
        dogName,
        urgency: 'DUE',
        needsAttention: true,
        daysUntilWindow: Math.max(daysUntilWindow, 0),
        daysPastEnd: Math.max(daysPastEnd, 0),
        next,
        bannerTitle: `${dogName}补打已满 4 周，建议复测核心抗体`,
        bannerDetail: `补打日期 ${next.titerRecheck.boosterDate}，复测一下确认这针确实起效`,
        remainingQuota,
        hasRecords,
      };
    }
    if (daysUntilWindow >= 1 && daysUntilWindow <= 7) {
      return {
        dogId,
        dogName,
        urgency: 'UPCOMING_7D',
        needsAttention: true,
        daysUntilWindow,
        daysPastEnd,
        next,
        bannerTitle: `${dogName}还有 ${daysUntilWindow} 天该复测核心抗体`,
        bannerDetail: `建议 ${next.titerRecheck.recheckAfter.slice(5)} 后复测，确认补打已经起效`,
        remainingQuota,
        hasRecords,
      };
    }
    return {
      dogId,
      dogName,
      urgency: 'UPCOMING',
      needsAttention: false,
      daysUntilWindow,
      daysPastEnd,
      next,
      bannerTitle: null,
      bannerDetail: null,
      remainingQuota,
      hasRecords,
    };
  }

  // 抗体复查（常规 1 年温和提醒）：文案说“复查抗体”，不说“逾期”
  if (next.titer) {
    if (next.status === 'OVERDUE') {
      const overdueDays = Math.max(daysPastEnd, 1);
      return {
        dogId,
        dogName,
        urgency: 'DUE',
        needsAttention: true,
        daysUntilWindow,
        daysPastEnd: overdueDays,
        next,
        bannerTitle: `${dogName}的核心抗体可以复查了`,
        bannerDetail: `上次检测 ${next.titer.testedAt}，可结合体检安排复查抗体`,
        remainingQuota,
        hasRecords,
      };
    }
    if (next.status === 'DUE' || daysUntilWindow === 0) {
      return {
        dogId,
        dogName,
        urgency: 'DUE',
        needsAttention: true,
        daysUntilWindow: 0,
        daysPastEnd: 0,
        next,
        bannerTitle: `${dogName}的核心抗体已到复查时间`,
        bannerDetail: `上次检测 ${next.titer.testedAt} 已满 1 年，建议近期安排复查抗体`,
        remainingQuota,
        hasRecords,
      };
    }
    if (daysUntilWindow >= 1 && daysUntilWindow <= 7) {
      return {
        dogId,
        dogName,
        urgency: 'UPCOMING_7D',
        needsAttention: true,
        daysUntilWindow,
        daysPastEnd,
        next,
        bannerTitle: `${dogName}还有 ${daysUntilWindow} 天该复查核心抗体`,
        bannerDetail: `建议复查日期 ${next.titer.nextReviewAt.slice(5)} 左右，可提前安排医院`,
        remainingQuota,
        hasRecords,
      };
    }
    return {
      dogId,
      dogName,
      urgency: daysUntilWindow > 180 ? 'CALM' : 'UPCOMING',
      needsAttention: false,
      daysUntilWindow,
      daysPastEnd,
      next,
      bannerTitle: null,
      bannerDetail: null,
      remainingQuota,
      hasRecords,
    };
  }

  // 已过建议期（含被挪到今天的补打）
  if (next.status === 'OVERDUE' || Boolean(next.missedWindowEnd)) {
    const overdueDays = Math.max(daysPastEnd, 1);
    // 0 记录成犬（超建议期超过 60 天且从未录过疫苗或抗体）：温和补录引导，不亮吓人的红色逾期牌
    if (!hasRecords && overdueDays > 60) {
      return {
        dogId,
        dogName,
        urgency: 'DUE',
        needsAttention: true,
        daysUntilWindow,
        daysPastEnd: overdueDays,
        next,
        bannerTitle: `${dogName}的疫苗记录还是空的`,
        bannerDetail: '如果以前打过可拍照补录；若尚未接种建议尽快安排',
        remainingQuota,
        hasRecords,
      };
    }

    const bannerTitle = !hasRecords
      ? `${dogName}的${kindName}待补录或接种`
      : `${dogName}的${kindName}已过建议期`;
    const bannerDetail = !hasRecords
      ? '如果以前打过可拍照补录；若尚未接种建议尽快安排'
      : `已过建议期 ${overdueDays} 天，建议尽快带去补打`;
    return {
      dogId,
      dogName,
      urgency: 'OVERDUE',
      needsAttention: true,
      daysUntilWindow,
      daysPastEnd: overdueDays,
      next,
      bannerTitle,
      bannerDetail,
      remainingQuota,
      hasRecords,
    };
  }

  // 当前就在可打窗口内
  if (next.status === 'DUE' || (daysUntilWindow <= 0 && daysPastEnd <= 0)) {
    const daysLeft = Math.max(diffDateTextDays(next.windowEnd, todayText), 0);
    const detail =
      daysLeft <= 1
        ? `建议今天或明天带去接种`
        : daysLeft <= 7
          ? `本周可打，距建议期结束还剩 ${daysLeft} 天`
          : `建议在 ${next.windowEnd.slice(5)} 前完成接种`;
    return {
      dogId,
      dogName,
      urgency: 'DUE',
      needsAttention: true,
      daysUntilWindow,
      daysPastEnd,
      next,
      bannerTitle: `${dogName}的${kindName}已到可打时间`,
      bannerDetail: detail,
      remainingQuota,
      hasRecords,
    };
  }

  // 7 天内即将到期
  if (daysUntilWindow >= 1 && daysUntilWindow <= 7) {
    return {
      dogId,
      dogName,
      urgency: 'UPCOMING_7D',
      needsAttention: true,
      daysUntilWindow,
      daysPastEnd,
      next,
      bannerTitle: `${dogName}还有 ${daysUntilWindow} 天该打${kindName}`,
      bannerDetail: `建议接种时间 ${next.windowStart.slice(5)} 起，可提前安排医院`,
      remainingQuota,
      hasRecords,
    };
  }

  // 远期
  return {
    dogId,
    dogName,
    urgency: daysUntilWindow > 180 ? 'CALM' : 'UPCOMING',
    needsAttention: false,
    daysUntilWindow,
    daysPastEnd,
    next,
    bannerTitle: null,
    bannerDetail: null,
    remainingQuota,
    hasRecords,
  };
}

/** 构造站内消息与微信订阅消息的纯大白话内容 */
export function buildReminderCopy(input: {
  dogName: string;
  trigger: EvaluatedStepTrigger;
  hasRecords: boolean;
  extraDueCount?: number;
}): {
  title: string;
  body: string;
  wechatType: string;
  wechatTime: string;
  wechatNote: string;
} {
  const { dogName, trigger, hasRecords, extraDueCount = 0 } = input;
  const kindName = trigger.step.kindShort || trigger.step.kindLabel || '疫苗';
  const stepText = trigger.step.label ? `${kindName}（${trigger.step.label}）` : kindName;
  const targetDate = trigger.step.windowStart;
  const extraSuffix =
    extraDueCount > 0
      ? `（另有 ${extraDueCount} 项疫苗待安排，进入疫苗页可一并查看）`
      : '';

  if (trigger.step.titerRecheck) {
    if (trigger.triggerType === 'BEFORE_7D') {
      const days = Math.max(trigger.daysUntilWindow, 1);
      return {
        title: `【${dogName}】还有 ${days} 天该复测核心抗体了`,
        body: `已于 ${trigger.step.titerRecheck.boosterDate} 补打核心疫苗，建议 ${trigger.step.titerRecheck.recheckAfter} 后复测一次，确认这一针确实起效${extraSuffix}。`,
        wechatType: '补打后复测提醒'.slice(0, 20),
        wechatTime: `${trigger.step.titerRecheck.recheckAfter} 09:00:00`,
        wechatNote: '补打满4周，确认是否起效'.slice(0, 20),
      };
    }
    return {
      title: `【${dogName}】补打已满 4 周，记得复测核心抗体`,
      body: `已于 ${trigger.step.titerRecheck.boosterDate} 补打核心疫苗，现在满 4 周了，建议带去复测一次确认已经产生保护力${extraSuffix}。`,
      wechatType: '补打后复测提醒'.slice(0, 20),
      wechatTime: `${trigger.step.titerRecheck.recheckAfter} 09:00:00`,
      wechatNote: '补打满4周，建议复测确认'.slice(0, 20),
    };
  }

  if (trigger.step.titerFail) {
    if (trigger.step.titerNonResponder) {
      return {
        title: `【${dogName}】两次抗体复测未达标，建议咨询医生`,
        body: `${dogName}补打满 4 周复测后核心抗体依然不合格，建议带上两份报告请兽医评估后续防护方案${extraSuffix}。`,
        wechatType: '抗体复测评估提醒'.slice(0, 20),
        wechatTime: `${targetDate} 09:00:00`,
        wechatNote: '建议带报告咨询主治兽医'.slice(0, 20),
      };
    }
    return {
      title: `【${dogName}】核心抗体检测不合格，记得安排补打`,
      body: `${dogName}在 ${trigger.step.titerFail.testedAt} 的核心抗体检测结果为不合格，建议尽快补打一针核心疫苗，并在满 4 周后复测${extraSuffix}。`,
      wechatType: '核心疫苗补打提醒'.slice(0, 20),
      wechatTime: `${targetDate} 09:00:00`,
      wechatNote: '抗体不合格，补打后4周复测'.slice(0, 20),
    };
  }

  if (trigger.step.titer) {
    if (trigger.triggerType === 'BEFORE_7D') {
      const days = Math.max(trigger.daysUntilWindow, 1);
      return {
        title: `【${dogName}】还有 ${days} 天该复查核心抗体了`,
        body: `上次核心抗体检测在 ${trigger.step.titer.testedAt}，建议于 ${trigger.step.titer.nextReviewAt} 左右复查抗体（或咨询兽医是否补打）${extraSuffix}。`,
        wechatType: '抗体复查提醒'.slice(0, 20),
        wechatTime: `${trigger.step.titer.nextReviewAt} 09:00:00`,
        wechatNote: `还有${days}天该复查，可提前约`.slice(0, 20),
      };
    }
    if (trigger.triggerType === 'DUE_DAY') {
      return {
        title: `【${dogName}】今天起可以复查核心抗体了`,
        body: `上次核心抗体检测已满 1 年（${trigger.step.titer.testedAt}），建议近期安排复查抗体（或咨询兽医是否补打）${extraSuffix}。`,
        wechatType: '抗体复查提醒'.slice(0, 20),
        wechatTime: `${trigger.step.titer.nextReviewAt} 09:00:00`,
        wechatNote: '已满1年，建议安排复查抗体'.slice(0, 20),
      };
    }
    return {
      title: `【${dogName}】核心抗体该复查了`,
      body: `上次检测 ${trigger.step.titer.testedAt}，建议尽快复查抗体（或咨询兽医是否补打）${extraSuffix}。`,
      wechatType: '抗体复查提醒'.slice(0, 20),
      wechatTime: `${trigger.step.titer.nextReviewAt} 09:00:00`,
      wechatNote: '建议尽快复查抗体'.slice(0, 20),
    };
  }

  if (trigger.triggerType === 'BEFORE_7D') {
    const days = Math.max(trigger.daysUntilWindow, 1);
    return {
      title: `【${dogName}】还有 ${days} 天该打${kindName}了`,
      body: `${dogName}的${stepText}建议从 ${targetDate} 起接种，可以提前预约医院或准备疫苗本${extraSuffix}。`,
      wechatType: `${kindName}到期提醒`.slice(0, 20),
      wechatTime: `${targetDate} 09:00:00`,
      wechatNote: `还有${days}天可打，建议提前预约`.slice(0, 20),
    };
  }

  if (trigger.triggerType === 'DUE_DAY') {
    const comboTip = trigger.step.combo
      ? `（可和${trigger.step.combo.withLabel}一针合打）`
      : '';
    return {
      title: `【${dogName}】今天起可以打${kindName}了`,
      body: `${dogName}的${stepText}已进入建议接种期（${trigger.step.windowStart} ~ ${trigger.step.windowEnd}）${comboTip}，打完记得来记一笔${extraSuffix}。`,
      wechatType: `${kindName}接种提醒`.slice(0, 20),
      wechatTime: `${targetDate} 09:00:00`,
      wechatNote: `已到可打窗口，请安排接种`.slice(0, 20),
    };
  }

  // OVERDUE_3D
  if (!hasRecords) {
    return {
      title: `【${dogName}】疫苗记录还是空的，顺手补一下吧`,
      body: `按年龄推算${dogName}的${kindName}已过常规时间。如果以前已经打过，可以拍照一键补录；若还没打，建议尽快带去医院安排${extraSuffix}。`,
      wechatType: `${kindName}补录提醒`.slice(0, 20),
      wechatTime: `${targetDate} 09:00:00`,
      wechatNote: `如已接种可拍照补录记录`.slice(0, 20),
    };
  }

  return {
    title: `【${dogName}】${kindName}已过建议期，记得安排补打`,
    body: `${dogName}的${stepText}建议期已过，近期方便的话建议尽快带去补打；如果这次暂不打算打，也可以点进去推迟或关闭提醒${extraSuffix}。`,
    wechatType: `${kindName}逾期提醒`.slice(0, 20),
    wechatTime: `${targetDate} 09:00:00`,
    wechatNote: `已过建议期，建议尽快安排`.slice(0, 20),
  };
}

@Injectable()
export class VaccineReminderService {
  private readonly logger = new Logger(VaccineReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly customerMessageService: CustomerMessageService,
    @Optional() private readonly wechatService?: WechatService,
    @Optional()
    private readonly notificationObserver?: NotificationObservabilityService,
  ) {}

  /** 解析疫苗提醒使用的微信订阅消息模板 ID（支持复用已配置的「养宠日历提醒」模板） */
  async resolveTemplateId(): Promise<string | null> {
    const [globalConfig, shopConfig] = await Promise.all([
      this.prisma.globalConfig
        ?.findUnique({
          where: { id: 'singleton' },
          select: { wechatTemplateVaccineReminder: true },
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
      globalConfig?.wechatTemplateVaccineReminder,
      process.env.WECHAT_TEMPLATE_VACCINE_REMINDER,
      shopConfig?.wechatTemplateScheduled,
    ];
    for (const raw of candidates) {
      const trimmed = String(raw || '').trim();
      if (trimmed) return trimmed;
    }
    return null;
  }

  private async isVaccineFeatureEnabled(): Promise<boolean> {
    const config = await this.prisma.globalConfig
      ?.findUnique({
        where: { id: 'singleton' },
        select: { vaccineFeatureEnabled: true },
      })
      .catch(() => null);
    return config?.vaccineFeatureEnabled !== false;
  }

  /**
   * 顾客端所有狗狗的疫苗提醒摘要（首页横幅、狗狗概览、疫苗 tab 红点、预取订阅模板 ID）。
   */
  async getCustomerReminderSummary(
    customerId: string,
    now: Date = new Date(),
  ): Promise<CustomerVaccineReminderSummary> {
    const enabled = await this.isVaccineFeatureEnabled();
    if (!enabled) {
      return { enabled: false, templateId: null, urgentCount: 0, dogs: [] };
    }

    const [templateId, dogs] = await Promise.all([
      this.resolveTemplateId(),
      this.prisma.dog.findMany({
        where: { ownerId: customerId },
        orderBy: { createdAt: 'asc' },
        include: {
          vaccineRecords: { orderBy: { vaccinationDate: 'desc' } },
          vaccineDecisions: true,
          antibodyTests: { orderBy: { testedAt: 'desc' } },
          vaccineReminderSubscriptions: {
            where: { customerId },
            take: 1,
          },
        },
      }),
    ]);

    const todayText = toBeijingDateText(now);
    const todayDate = parseDateText(todayText) ?? undefined;

    const summaries: DogVaccineReminderSummaryItem[] = dogs.map((dog) => {
      const plan = buildPlanView({
        dogId: dog.id,
        birthday: toDateText(dog.birthday),
        records: (dog.vaccineRecords || []).map((r) => ({
          id: r.id,
          vaccineName: r.vaccineName,
          vaccinationDate: toDateText(r.vaccinationDate),
          kinds: r.kinds || [],
          components: r.components || [],
          productVerified: r.productVerified,
        })),
        decisions: toVaccineDecisionMap(dog.vaccineDecisions || []),
        antibodyTests: (dog.antibodyTests || []).map((t) => ({
          id: t.id,
          testedAt: toDateText(t.testedAt),
          targets: t.targets || [],
          result: t.result,
          coreOutcome: (t as { coreOutcome?: string | null }).coreOutcome ?? null,
          nextReviewAt: t.nextReviewAt ? toDateText(t.nextReviewAt) : null,
        })),
        today: todayDate,
      });

      const sub = dog.vaccineReminderSubscriptions?.[0];
      const hasRecords =
        (dog.vaccineRecords || []).length > 0 ||
        (dog.antibodyTests || []).length > 0;
      return buildDogUrgencySummary({
        dogId: dog.id,
        dogName: dog.name,
        plan,
        todayText,
        remainingQuota: sub?.remainingQuota ?? 0,
        hasRecords,
      });
    });

    const priorityRank: Record<DogVaccineUrgency, number> = {
      OVERDUE: 0,
      DUE: 1,
      UPCOMING_7D: 2,
      UPCOMING: 3,
      CALM: 4,
    };
    summaries.sort((a, b) => {
      const rankDiff = priorityRank[a.urgency] - priorityRank[b.urgency];
      if (rankDiff !== 0) return rankDiff;
      if (a.urgency === 'OVERDUE') {
        return (b.daysPastEnd ?? 0) - (a.daysPastEnd ?? 0);
      }
      return (a.daysUntilWindow ?? 99999) - (b.daysUntilWindow ?? 99999);
    });

    return {
      enabled: true,
      templateId,
      urgentCount: summaries.filter((d) => d.needsAttention).length,
      dogs: summaries,
    };
  }

  /**
   * 记录顾客在小程序里点击「允许」微信订阅消息（每次授权配额 +1）。
   */
  async recordSubscription(
    customerId: string,
    dogId: string,
    input?: { templateId?: string; accepted?: boolean },
  ): Promise<{
    subscribed: boolean;
    subscribedCount: number;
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
      const existing = await this.prisma.vaccineReminderSubscription.findUnique({
        where: { customerId_dogId: { customerId, dogId } },
      });
      return {
        subscribed: false,
        subscribedCount: existing?.remainingQuota ?? 0,
        remainingQuota: existing?.remainingQuota ?? 0,
        totalAccepted: existing?.totalAccepted ?? 0,
        templateId: resolvedTemplateId,
      };
    }

    const now = new Date();
    const record = await this.prisma.vaccineReminderSubscription.upsert({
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
      subscribedCount: record.remainingQuota,
      remainingQuota: record.remainingQuota,
      totalAccepted: record.totalAccepted,
      templateId: resolvedTemplateId,
    };
  }

  /**
   * 每日扫描并触达疫苗提醒（站内消息必达 + 微信订阅消息按配额推送，按唯一键严格去重）。
   */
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
    const enabled = await this.isVaccineFeatureEnabled();
    if (!enabled) {
      return {
        scanned: 0,
        triggered: 0,
        sentInApp: 0,
        sentWechat: 0,
        deduped: 0,
        failed: 0,
      };
    }

    const now = options?.now ?? new Date();
    const todayText = toBeijingDateText(now);
    const todayDate = parseDateText(todayText) ?? undefined;
    const templateId = await this.resolveTemplateId();

    const dogs = await this.prisma.dog.findMany({
      where: {
        ...(options?.dogId ? { id: options.dogId } : {}),
        ...(options?.customerId ? { ownerId: options.customerId } : {}),
      },
      include: {
        owner: { select: { id: true, wechatOpenid: true } },
        vaccineRecords: { orderBy: { vaccinationDate: 'desc' } },
        vaccineDecisions: true,
        antibodyTests: { orderBy: { testedAt: 'desc' } },
        vaccineReminderSubscriptions: true,
      },
    });

    let triggered = 0;
    let sentInApp = 0;
    let sentWechat = 0;
    let deduped = 0;
    let failed = 0;

    for (const dog of dogs) {
      try {
        const plan = buildPlanView({
          dogId: dog.id,
          birthday: toDateText(dog.birthday),
          records: (dog.vaccineRecords || []).map((r) => ({
            id: r.id,
            vaccineName: r.vaccineName,
            vaccinationDate: toDateText(r.vaccinationDate),
            kinds: r.kinds || [],
            components: r.components || [],
            productVerified: r.productVerified,
          })),
          decisions: toVaccineDecisionMap(dog.vaccineDecisions || []),
          antibodyTests: (dog.antibodyTests || []).map((t) => ({
            id: t.id,
            testedAt: toDateText(t.testedAt),
            targets: t.targets || [],
            result: t.result,
            coreOutcome: (t as { coreOutcome?: string | null }).coreOutcome ?? null,
            nextReviewAt: t.nextReviewAt ? toDateText(t.nextReviewAt) : null,
          })),
          today: todayDate,
        });

        // 从计划中每类只看最前面的一步（避免幼犬四针一次推多条）
        const seenKind = new Set<string>();
        const candidateSteps: PlanStepDto[] = [];
        for (const step of plan.plan) {
          if (step.status === 'DONE' || seenKind.has(step.kind)) continue;
          seenKind.add(step.kind);
          candidateSteps.push(step);
        }

        const sub = (dog.vaccineReminderSubscriptions || []).find(
          (item) => item.customerId === dog.ownerId,
        );
        let remainingQuota = sub?.remainingQuota ?? 0;
        const hasRecords =
          (dog.vaccineRecords || []).length > 0 ||
          (dog.antibodyTests || []).length > 0;

        // 筛选命中的步骤：0 记录且已超期超过 60 天的成犬不主动轰炸“逾期催打”，交由页面温和补录引导
        const hits: EvaluatedStepTrigger[] = [];
        for (const step of candidateSteps) {
          const hit = evaluateStepReminderTrigger(step, todayText);
          if (!hit) continue;
          if (!hasRecords && hit.triggerType === 'OVERDUE_3D' && hit.daysPastEnd > 60) {
            continue;
          }
          hits.push(hit);
        }
        if (hits.length === 0) continue;

        // 单只狗同一自然日（北京时间）最多推送 1 条提醒，避免多类重叠时连发 3 条轰炸并耗光微信配额
        if (typeof this.prisma.vaccineReminderLog.findFirst === 'function') {
          const { start, end } = beijingDayBoundsUtc(todayText);
          const sentToday = await this.prisma.vaccineReminderLog.findFirst({
            where: {
              dogId: dog.id,
              sentAt: { gte: start, lt: end },
              OR: [{ inAppSent: true }, { wechatSent: true }],
            },
            select: { id: true },
          });
          if (sentToday) {
            triggered += 1;
            deduped += 1;
            continue;
          }
        }

        // 多类同时命中时，按紧急度排序后顺次寻找第一条**尚未发过**的提醒，
        // 避免某类已发过的逾期提醒永久挡住另一类的新到期提醒（如狂犬）
        hits.sort((a, b) => {
          const trigDiff =
            TRIGGER_PRIORITY[a.triggerType] - TRIGGER_PRIORITY[b.triggerType];
          if (trigDiff !== 0) return trigDiff;
          const layerA = a.step.layer === 'MUST' ? 0 : 1;
          const layerB = b.step.layer === 'MUST' ? 0 : 1;
          if (layerA !== layerB) return layerA - layerB;
          if (a.triggerType === 'OVERDUE_3D') {
            return b.daysPastEnd - a.daysPastEnd;
          }
          return a.daysUntilWindow - b.daysUntilWindow;
        });

        let selectedHit: EvaluatedStepTrigger | null = null;
        let existingLogForSelected: { id: string } | null = null;
        for (const candidate of hits) {
          const existingLog = await this.prisma.vaccineReminderLog.findUnique({
            where: {
              dogId_kind_windowStart_triggerType: {
                dogId: dog.id,
                kind: candidate.step.kind,
                windowStart: candidate.anchorWindowStart,
                triggerType: candidate.triggerType,
              },
            },
          });
          if (existingLog && (existingLog.inAppSent || existingLog.wechatSent)) {
            continue;
          }
          selectedHit = candidate;
          existingLogForSelected = existingLog ?? null;
          break;
        }

        if (!selectedHit) {
          triggered += 1;
          deduped += 1;
          continue;
        }

        const hit = selectedHit;
        const step = hit.step;
        triggered += 1;

        // 先占位再发送：防止定时任务与人工触发并发时重复推送
        let claimedLogId: string | null = existingLogForSelected?.id ?? null;
        if (!claimedLogId) {
          try {
            const createdLog = await this.prisma.vaccineReminderLog.create({
              data: {
                customerId: dog.ownerId,
                dogId: dog.id,
                kind: step.kind,
                stepKey: step.key,
                windowStart: hit.anchorWindowStart,
                triggerType: hit.triggerType,
                inAppSent: false,
                wechatSent: false,
                wechatError: null,
                sentAt: now,
              },
            });
            claimedLogId = createdLog?.id ?? null;
          } catch (claimErr) {
            if (isUniqueConstraintError(claimErr)) {
              deduped += 1;
              continue;
            }
            throw claimErr;
          }
        }

        const copy = buildReminderCopy({
          dogName: dog.name,
          trigger: hit,
          hasRecords,
          extraDueCount: Math.max(0, hits.length - 1),
        });

        // 1. 站内消息必达
        const inAppOk = await this.customerMessageService.send({
          customerId: dog.ownerId,
          category: 'HEALTH',
          title: copy.title,
          body: copy.body,
          linkType: 'VACCINE',
          linkId: dog.id,
        });
        if (inAppOk) sentInApp += 1;

        // 2. 微信订阅消息（真实校验返回值 success，只有明确成功才扣减配额；拒收/43101 真正清零）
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
              page: `pages/dog-profile-health/index?dogId=${dog.id}&tab=vaccine`,
              data: {
                thing1: { value: dog.name.slice(0, 20) || '宝贝' },
                thing2: { value: copy.wechatType },
                time3: { value: copy.wechatTime },
                thing4: { value: copy.wechatNote },
              },
            });
            if (sendResult?.success === true) {
              wechatOk = true;
              sentWechat += 1;
              remainingQuota = Math.max(0, remainingQuota - 1);
              if (sub) {
                await this.prisma.vaccineReminderSubscription.update({
                  where: { id: sub.id },
                  data: {
                    remainingQuota,
                    lastSentAt: now,
                  },
                });
              }
            } else {
              const errMsg = String(
                sendResult?.error || '微信订阅消息发送失败',
              );
              wechatError = errMsg.slice(0, 240);
              if (isWechatSubscriptionRejected(errMsg) && sub) {
                remainingQuota = 0;
                await this.prisma.vaccineReminderSubscription
                  .update({
                    where: { id: sub.id },
                    data: { remainingQuota: 0 },
                  })
                  .catch(() => undefined);
              }
            }
          } catch (err) {
            const msg = String((err as Error)?.message || err || 'unknown');
            wechatError = msg.slice(0, 240);
            if (isWechatSubscriptionRejected(msg) && sub) {
              remainingQuota = 0;
              await this.prisma.vaccineReminderSubscription
                .update({
                  where: { id: sub.id },
                  data: { remainingQuota: 0 },
                })
                .catch(() => undefined);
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
            targetPage: `pages/dog-profile-health/index?dogId=${dog.id}&tab=vaccine`,
            success: false,
            error: '43101 - local quota exhausted (unsubscribed)',
            scene: 'VACCINE',
            customerId: dog.ownerId,
            bizType: 'VACCINE',
            bizId: dog.id,
          });
        }

        // 若站内信与微信两条均失败，撤销本次占位记录保留重试机会，不永久锁死
        if (!inAppOk && !wechatOk) {
          failed += 1;
          if (
            claimedLogId &&
            typeof this.prisma.vaccineReminderLog.delete === 'function'
          ) {
            await this.prisma.vaccineReminderLog
              .delete({ where: { id: claimedLogId } })
              .catch(() => undefined);
          }
          continue;
        }

        if (
          claimedLogId &&
          typeof this.prisma.vaccineReminderLog.update === 'function'
        ) {
          await this.prisma.vaccineReminderLog.update({
            where: { id: claimedLogId },
            data: {
              inAppSent: inAppOk,
              wechatSent: wechatOk,
              wechatError,
              sentAt: now,
            },
          });
        }
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `[VaccineReminder] 处理狗狗 ${dog.id} 失败: ${(error as Error).message}`,
        );
      }
    }

    return {
      scanned: dogs.length,
      triggered,
      sentInApp,
      sentWechat,
      deduped,
      failed,
    };
  }
}
