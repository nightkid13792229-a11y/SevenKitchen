/**
 * 疫苗计划引擎（2026-10-15 重做）—— **四个纯函数，不碰数据库**。
 *
 *   ① `materializeSteps`  生日 + 记录 → 步骤序列（每一步带窗口）
 *   ② `matchRecords`      步骤 + 记录 → 每一步的状态与命中的记录
 *   ③ `pickNext`          步骤 → "下一针"（唯一一条）
 *   ④ `buildPlanView`     以上全部 + 忽略决定 + 抗体检测 → 给前端的视图模型
 *
 * ── 为什么必须是纯函数（技术方案 2.2）──────────────────────────
 * 不碰数据库 → 可以拿"生日 + 一堆记录"直接跑测试，不需要建库、不需要启服务。
 * 这正是"测试从规格表生成"的前提。
 *
 * ── 窗口怎么算（需求 附录 A）─────────────────────────────────
 *
 * 每一步有一个**理想接种日**（anchor）：
 *   · 这一步真打了 → 理想日 = **实际接种日**（需求 A.3 第 2 条：按实际接种日滚动）
 *   · 没打 → AGE / GRACE 用**窗口起点**，FLEX 用**窗口终点**
 *
 *   `AGE`   窗口 = [生日 + 年龄下限, 起点 + 窗口长度]
 *   `FLEX`  窗口 = [上一针 + 最短间隔, 上一针 + 最长间隔]
 *   `GRACE` 窗口 = [上一针 + 间隔, 起点 + 宽限]
 *
 * 一针未打、而这一类第一步的窗口已经过去 → **窗口挪到今天**（宽度不变），
 * 并带出 `missedWindowStart/End`（需求 A.3 第 1 条）。
 */

import {
  CORE_EARLY_SCHEDULE,
  CORE_SCHEDULE,
  CORE_TITER_REVIEW_YEARS,
  LEPTO_SCHEDULE,
  RABIES_SCHEDULE,
  VACCINE_KIND_LABELS,
  VACCINE_KIND_LAYERS,
  type ScheduleSeries,
  type ScheduleWindowKind,
  type VaccineKind,
  type VaccineLayer,
} from './schedule-table';
import {
  classifyRecordKinds,
  findComboProducts,
  resolvePreferredBrand,
} from './products';
import {
  buildConflicts,
  buildIgnored,
  buildRhythm,
  pickComboForStep,
  selectPlanSteps,
  toStepDto,
  type PlanStepDto,
} from './plan-view';

const DAY_MS = 86400000;
const WEEK_MS = 7 * DAY_MS;

/* ===========================================================================
 * 日期工具（纯函数，便于单测）
 * =========================================================================== */

export function toDateText(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateText(value: string | null | undefined): Date | null {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return null;
  }
  const date = new Date(`${text}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : startOfDay(date);
}

export function startOfDay(date: Date): Date {
  const copy = new Date(date.getTime());
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

export function addWeeks(date: Date, weeks: number): Date {
  return addDays(date, weeks * 7);
}

export function addMonths(date: Date, months: number): Date {
  const copy = new Date(date.getTime());
  const day = copy.getDate();
  copy.setDate(1);
  copy.setMonth(copy.getMonth() + months);
  const daysInMonth = new Date(
    copy.getFullYear(),
    copy.getMonth() + 1,
    0,
  ).getDate();
  copy.setDate(Math.min(day, daysInMonth));
  return copy;
}

export function addYears(date: Date, years: number): Date {
  return addMonths(date, years * 12);
}

/** 相差几周（向下取整，负数表示还没出生） */
export function weeksBetween(from: Date, to: Date): number {
  return Math.floor(
    (startOfDay(to).getTime() - startOfDay(from).getTime()) / WEEK_MS,
  );
}

/** 相差几个月（向下取整） */
export function monthsBetween(from: Date, to: Date): number {
  const start = startOfDay(from);
  const end = startOfDay(to);
  let months =
    (end.getFullYear() - start.getFullYear()) * 12 +
    (end.getMonth() - start.getMonth());
  if (end.getDate() < start.getDate()) {
    months -= 1;
  }
  return months;
}

/* ===========================================================================
 * 输入 / 输出类型
 * =========================================================================== */

/** 一条接种记录（引擎只认这几个字段；`nextDueDate` / `status` 已随列删除） */
export interface VaccineRecordLike {
  id: string;
  vaccineName: string;
  /** YYYY-MM-DD */
  vaccinationDate: string;
  /** 这一针含哪些病种（写入时由后端算） */
  components?: string[];
  /** 这条记录归成哪几类（写入时由后端算） */
  kinds?: string[];
  /**
   * 产品名有没有被人工核对过（安全默认值）。
   * **false = 不参与匹配**（照旧显示在记录列表里，只是不算作"这一针打过了"）。
   */
  productVerified?: boolean;
  /** 接种后反应等级（2026-12-25）：NONE / MILD / SEVERE */
  reactionLevel?: string;
  /** 过敏/不良反应标签 */
  reactionTags?: string[];
  notes?: string | null;
}

/** 一条抗体检测记录 */
export interface AntibodyTestLike {
  id: string;
  /** YYYY-MM-DD */
  testedAt: string;
  /** CORE / RABIES */
  targets: string[];
  result: 'PASS' | 'FAIL' | 'UNKNOWN';
  /** 核心三项判定（2026-12-25，可空兼容老记录）：ALL_PASS / ANY_FAIL / PARTIAL_OR_UNKNOWN */
  coreOutcome?: string | null;
  /** 核心三项分项明细 */
  antigenDetails?: Record<string, { result?: string; value?: string }> | null;
  /** YYYY-MM-DD */
  nextReviewAt?: string | null;
}

export type VaccineDecisionValue = 'ACCEPT' | 'DEFER' | 'SKIP';

export interface VaccineDecisionLike {
  decision: VaccineDecisionValue;
  reason?: string | null;
  /**
   * “这次先不打”的到期日（`YYYY-MM-DD` 或 Date）。
   * 没有值 = 旧数据，按仍有效处理；到期后这一类重新出现。
   */
  snoozeUntil?: string | Date | null;
}

export interface MaterializeInput {
  birthday: Date;
  /** 该狗的接种记录（引擎自己会过滤"没核对过"的） */
  records: VaccineRecordLike[];
  today: Date;
}

export type StepStatus = 'DONE' | 'DUE' | 'UPCOMING' | 'OVERDUE';

/** 展开后的一步（内部形态：日期是 Date） */
export interface MaterializedStep {
  key: string;
  kind: VaccineKind;
  label: string;
  layer: VaccineLayer;
  series: ScheduleSeries;
  windowKind: ScheduleWindowKind;
  windowStart: Date;
  windowEnd: Date;
  /**
   * 这一步的窗口**原来**是哪一段 —— 只在"起针窗口过了、被挪到今天"时有值。
   * 前端据此显示"（原建议时间 X ~ Y 已过）"。
   */
  missedWindowStart?: Date;
  missedWindowEnd?: Date;
  /** 窗口被挪到今天过 → 状态按**逾期**算（需求 A.3 第 1 条） */
  movedToToday: boolean;
  /** 会不会出现在默认计划里（早期核心疫苗 = false） */
  inDefaultPlan: boolean;
  /** 卡片上那行短话（与 basis 分工：短的给首屏，长的给"查看详情"） */
  hint: string;
  basis: string;
  titerable: boolean;
}

/** 匹配之后的一步 */
export interface MatchedStep extends MaterializedStep {
  status: StepStatus;
  /** 状态的**中文说法**：待接种 / 已完成 / 尽快补种 */
  statusLabel: string;
  matchedRecordId: string | null;
  matchedRecordDate: Date | null;
  /** 这一针被抗体检测替代了（原型 F）—— 时间含义变成"下次评估" */
  titer?: {
    testedAt: string;
    nextReviewAt: string;
  };
  /** 最近一次 CORE 抗体检测不合格（#1/V3）：这一步是补一针 */
  titerFail?: {
    testedAt: string;
  };
  /** 抗体不合格补打后满 4 周复测闭环（P0-4） */
  titerRecheck?: {
    failedAt: string;
    boosterDate: string;
    recheckAfter: string;
  };
  /** 连续两次规范检测均不合格：疑似免疫无应答犬（P0-4） */
  titerNonResponder?: {
    firstFailedAt: string;
    boosterDate: string;
    secondFailedAt: string;
  };
  /** 顾客点过"不做"（`VaccineDecision.decision === 'SKIP'`） */
  skipped: boolean;
}

export interface VaccineSafetyAlerts {
  /** 既往疫苗中重度过敏/不良反应史（跨针次红色置顶） */
  allergyHistory: Array<{
    recordId: string;
    date: string;
    vaccineName: string;
    reactionTags: string[];
    notes: string | null;
  }>;
  /** 做法 B：最近 30 天内在治/用药中/有未到期复诊的看病记录（不含陈年旧病） */
  recentMedical: {
    recordId: string;
    date: string;
    diagnosis: string;
    status: string;
    hasActiveMedication: boolean;
    followUpDate: string | null;
  } | null;
  /** 小型犬（<10kg）且近期多针窗口重叠 */
  isSmallDog: boolean;
  hasOverlappingDue: boolean;
  /** 生命阶段分层（P2-1 / P2-2） */
  isSenior: boolean;
  isPuppy: boolean;
}

export interface VaccinePlanView {
  dogId: string;
  birthday: string;
  ageWeeks: number | null;
  next: PlanStepDto | null;
  plan: PlanStepDto[];
  ignored: {
    count: number;
    items: Array<{
      key: string;
      kindLabel: string;
      label: string;
      reason: string | null;
      /** “这次先不打”的到期日（#2）；STOPPED 为空 */
      snoozeUntil?: string | null;
    }>;
  };
  rhythm: string;
  /** 有几条记录待核对（`productVerified === false`） */
  pendingReview: number;
  conflicts: Array<{
    kind: string;
    recordId: string;
    recordDate: string;
    vaccineName: string;
    reason: string;
    suggestion: string;
  }>;
  noRecordAtAll: boolean;
  /** 条件触发的安全护航与生命阶段信息（健康常态下不打扰） */
  safetyAlerts?: VaccineSafetyAlerts;
}

export interface BuildPlanViewInput {
  dogId: string;
  birthday: string;
  records: VaccineRecordLike[];
  decisions?: Record<string, VaccineDecisionLike>;
  antibodyTests?: AntibodyTestLike[];
  today?: Date;
  /** 做法 B 可选输入：档案当前体重（kg）与近期看病/用药提示 */
  currentWeightKg?: number | null;
  recentMedicalAlert?: VaccineSafetyAlerts['recentMedical'];
}

/* ===========================================================================
 * 内部：记录预处理与"哪一针算哪一步"
 * =========================================================================== */

export interface PreparedRecord {
  record: VaccineRecordLike;
  kinds: VaccineKind[];
  date: Date;
}

/**
 * 能参与匹配的记录。
 *
 * ⚠️ **没核对过的不参与匹配**（`productVerified === false`）——
 * 两个方向的后果不对称：错算成"没打"只是多提醒一次；
 * 错算成"打了"是**狗真的漏打**（狂犬还是法定强制免疫）。
 *
 * ⚠️ 日期在**未来**的记录也不参与（手写年份写错、OCR 读错）——
 * 它会把"还没打的针"直接标成已完成。这一条由 plan-view 报成冲突，不静默丢。
 */
export function prepareRecords(
  records: VaccineRecordLike[],
  today?: Date,
): PreparedRecord[] {
  const limit = today ? startOfDay(today).getTime() : null;
  return records
    .filter((record) => record.productVerified !== false)
    .map((record) => ({
      record,
      kinds: classifyRecordKinds(record),
      date: parseDateText(record.vaccinationDate),
    }))
    .filter(
      (
        item,
      ): item is {
        record: VaccineRecordLike;
        kinds: VaccineKind[];
        date: Date;
      } => Boolean(item.date),
    )
    .filter((item) => (limit === null ? true : item.date.getTime() <= limit))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** 某一类的记录日期（按日期升序） */
function dosesOfKind(records: PreparedRecord[], kind: VaccineKind): Date[] {
  return records
    .filter((item) => item.kinds.includes(kind))
    .map((item) => item.date)
    .sort((a, b) => a.getTime() - b.getTime());
}

function laterOf(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * 一条记录**怎样算数**（需求第五节"证据纪律" + A.3 第 2 条）。
 *
 * 优先"窗口内的那一条"；窗口内没有时：
 *   · **系列的第一步**（狂犬首针、钩端第 1 针、核心第 1 针）——
 *     允许认领"比窗口晚"的那一针：一只狗一生中第一次打这一类，
 *     不管几岁打的，它就是"第 1 针"（后续窗口从它滚动）
 *   · **后续针** —— 只接受"晚到不超过一个间隔期"的那一针
 *     （打晚了一点点仍然算这一步；晚了半年就该走重启/补种的判断）
 */
function claimDose(
  doses: Date[],
  used: Set<number>,
  windowStart: Date,
  windowEnd: Date,
  options: { isFirstOfKind: boolean; lateToleranceWeeks: number },
): Date | null {
  // ① 窗口内（最早的一条）
  for (let index = 0; index < doses.length; index += 1) {
    if (used.has(index)) continue;
    const date = doses[index];
    if (
      date.getTime() >= windowStart.getTime() &&
      date.getTime() <= windowEnd.getTime()
    ) {
      used.add(index);
      return date;
    }
  }

  // ② 窗口外：第一步放宽到"之后任何一针"；后续针只放宽一个间隔期
  const lateLimit = options.isFirstOfKind
    ? Number.POSITIVE_INFINITY
    : windowEnd.getTime() + options.lateToleranceWeeks * WEEK_MS;
  for (let index = 0; index < doses.length; index += 1) {
    if (used.has(index)) continue;
    const date = doses[index];
    if (date.getTime() > windowEnd.getTime() && date.getTime() <= lateLimit) {
      used.add(index);
      return date;
    }
  }
  return null;
}

interface StepDraft {
  key: string;
  kind: VaccineKind;
  label: string;
  series: ScheduleSeries;
  windowKind: ScheduleWindowKind;
  windowStart: Date;
  windowEnd: Date;
  /** 卡片上那行短话 */
  hint: string;
  basis: string;
  titerable: boolean;
  inDefaultPlan: boolean;
  missedWindowStart?: Date;
  missedWindowEnd?: Date;
}

/**
 * 认领器：某一类的记录 → 这一步是哪一针。
 *
 * 一条记录只能认领一步（一对一），已经认领过的不会再用 ——
 * 不然一支组合苗会被算成"打了好几针"。
 */
class Claimer {
  private used = new Set<number>();
  private claimedKeys = new Set<string>();

  constructor(private readonly doses: Date[]) {}

  claim(
    key: string,
    windowStart: Date,
    windowEnd: Date,
    options: { isFirstOfKind: boolean; lateToleranceWeeks: number },
  ): Date | null {
    const matched = claimDose(
      this.doses,
      this.used,
      windowStart,
      windowEnd,
      options,
    );
    if (matched) this.claimedKeys.add(key);
    return matched;
  }

  isClaimed(key: string): boolean {
    return this.claimedKeys.has(key);
  }

  hasDoses(): boolean {
    return this.doses.length > 0;
  }

  last(): Date | null {
    return this.doses.length ? this.doses[this.doses.length - 1] : null;
  }
}

/** 起针窗口已过、而且这一类**一针都没打过** → 窗口挪到今天（宽度不变） */
function moveToTodayIfMissed(
  draft: StepDraft,
  matched: Date | null,
  today: Date,
  hadAnyDoseOfKind: boolean,
): StepDraft {
  if (matched || hadAnyDoseOfKind) return draft;
  if (today.getTime() <= draft.windowEnd.getTime()) return draft;

  const width = draft.windowEnd.getTime() - draft.windowStart.getTime();
  return {
    ...draft,
    missedWindowStart: draft.windowStart,
    missedWindowEnd: draft.windowEnd,
    windowStart: new Date(today.getTime()),
    windowEnd: new Date(today.getTime() + width),
  };
}

/* ===========================================================================
 * 核心疫苗（需求 5.1 / 5.2 / 附录 A.2）
 * =========================================================================== */

/** 一步成年加强（上一针 +3 年 ~ +90 天） */
function adultStep(anchor: Date, index: number): StepDraft {
  const start = addYears(anchor, CORE_SCHEDULE.adultIntervalYears * index);
  return {
    key: `core-adult-${index}`,
    kind: 'core',
    label: '加强（每 3 年）',
    series: 'BOOSTER',
    windowKind: 'GRACE',
    windowStart: start,
    windowEnd: addDays(start, CORE_SCHEDULE.adultGraceDays),
    hint: CORE_SCHEDULE.adultHint,
    basis: CORE_SCHEDULE.adultBasis,
    titerable: true,
    inDefaultPlan: true,
  };
}

/** 核心"成年加强"那一串：锚点 = 上一针（实际接种日；没有就用给定的窗口起点） */
function withCoreAdults(anchor: Date, prefix: StepDraft[]): StepDraft[] {
  const steps = [...prefix];
  for (let index = 1; index <= CORE_SCHEDULE.adultMaxRepeats; index += 1) {
    steps.push(adultStep(anchor, index));
  }
  return steps.sort(
    (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
  );
}

/**
 * **核心看是否满 26 周**（需求 5.2）：
 *
 *   · 满 26 周之前 → 按首免系列排（6 周起每 2~4 周，直到有一针 ≥16 周龄）
 *   · 已满 26 周、而且**没有打到 16 周那一针** → **只补一针**，之后每 3 年
 *   · 已满 26 周、系列已经完成 → 26 周补强（还年轻时）或每 3 年
 *
 * 一只 6 岁的狗**永远不会**被要求"从第一针开始"。
 */
function buildCoreSteps(
  records: PreparedRecord[],
  birthday: Date,
  today: Date,
): StepDraft[] {
  const claimer = new Claimer(dosesOfKind(records, 'core'));
  const ageWeeksToday = weeksBetween(birthday, today);
  const finishFloor = addWeeks(birthday, CORE_SCHEDULE.finishWeeks);
  const primary: StepDraft[] = [];

  /* ── 首免系列：从 6 周起每 2~4 周排一针，直到有一针落在 ≥16 周龄 ── */
  let anchor: Date | null = null;
  for (let index = 1; index <= 8; index += 1) {
    const isFirst = index === 1;
    const windowStart: Date = isFirst
      ? addWeeks(birthday, CORE_SCHEDULE.startWeeks)
      : addWeeks(anchor as Date, CORE_SCHEDULE.intervalWeeksMin);
    const windowEnd: Date = isFirst
      ? addWeeks(
          birthday,
          CORE_SCHEDULE.startWeeks + CORE_SCHEDULE.firstWindowWeeks,
        )
      : addWeeks(anchor as Date, CORE_SCHEDULE.intervalWeeksMax);

    let draft: StepDraft = {
      key: `core-puppy-${index}`,
      kind: 'core',
      label: `第 ${index} 针`,
      series: 'PRIMARY',
      windowKind: isFirst ? 'AGE' : 'FLEX',
      windowStart,
      windowEnd,
      hint: CORE_SCHEDULE.hint,
    basis: CORE_SCHEDULE.basis,
      titerable: true,
      inDefaultPlan: true,
    };
    const matched = claimer.claim(draft.key, windowStart, windowEnd, {
      isFirstOfKind: isFirst,
      lateToleranceWeeks: CORE_SCHEDULE.intervalWeeksMax,
    });
    // 一针未打、而这一步的窗口已经过去 → 窗口挪到今天（需求 A.3 第 1 条）
    draft = moveToTodayIfMissed(draft, matched, today, claimer.hasDoses());
    primary.push(draft);
    anchor = matched ?? (isFirst ? draft.windowStart : draft.windowEnd);

    // "直到有一针 ≥16 周龄"（需求 A.2 的"系列结束条件"）——
    // 两种情况都算系列走完了：
    //   ① 真打了一针在 ≥16 周龄（WSAVA："最重要的就是 16 周龄这一针"）
    //   ② 这一针的窗口起点已经到 16 周龄（还没打，但这就是系列最后一针）
    if (matched && weeksBetween(birthday, matched) >= CORE_SCHEDULE.finishWeeks)
      break;
    if (draft.windowStart.getTime() >= finishFloor.getTime()) break;
  }

  const lastDose = claimer.last();
  const lastDoseWeeks = lastDose
    ? weeksBetween(birthday, lastDose)
    : null;
  const seriesComplete =
    lastDose !== null &&
    lastDoseWeeks !== null &&
    lastDoseWeeks >= CORE_SCHEDULE.finishWeeks;

  /**
   * 26 周或以后那一针的窗口：
   *   - 年龄下限 26 周；
   *   - **距上一针至少 2 周**（2026-10-30 老板纠正：25 周补的，最早 27 周）；
   *   - 窗口终点仍是 30 周（26 周窗口 4 周），起点晚了就缩短。
   * 不挪到今天：26 周已经过了就如实写“尽快补种”，不要和上一针挤在一起。
   */
  const buildMissing26w = (last: Date | undefined): StepDraft => {
    const ageFloor = addWeeks(birthday, CORE_SCHEDULE.booster26Weeks);
    const intervalFloor = last
      ? addWeeks(last, CORE_SCHEDULE.intervalWeeksMin)
      : ageFloor;
    const windowStart = laterOf(ageFloor, intervalFloor);
    const windowEnd = addWeeks(
      birthday,
      CORE_SCHEDULE.booster26Weeks + CORE_SCHEDULE.booster26WindowWeeks,
    );
    claimer.claim('core-26w', windowStart, windowEnd, {
      isFirstOfKind: false,
      lateToleranceWeeks: CORE_SCHEDULE.intervalWeeksMax,
    });
    return {
      key: 'core-26w',
      kind: 'core',
      label: '26 周补强',
      series: 'BOOSTER',
      windowKind: 'AGE',
      windowStart,
      windowEnd,
      hint: CORE_SCHEDULE.booster26Hint,
      basis: CORE_SCHEDULE.booster26Basis,
      titerable: true,
      inDefaultPlan: true,
    };
  };

  /**
   * 下一步首免是不是**已经明显过期**？
   *   · 16 周、8/12 周打过、现在正好该打第 4 针 → 还没过期，继续按首免表排；
   *   · 25 周、0/10 周记录 → 下一步的窗口早过了 → 走“补一针”。
   * 这样不会把“正好在 16 周窗口里”的狗误判成晚起步。
   */
  const isBehindPrimarySchedule = () => {
    const next = primary.find((step) => !claimer.isClaimed(step.key));
    if (!next) return false;
    const originalEnd = next.missedWindowEnd ?? next.windowEnd;
    // 给 4 周宽限：16 周窗口刚过 1~2 天，不该直接变成“晚起步”；
    // 明显落后（如 20 周只有 2 针、25 周零记录）才走补一针。
    return (
      addWeeks(originalEnd, CORE_SCHEDULE.intervalWeeksMax).getTime() <
      today.getTime()
    );
  };

  /* ── 已满 16 周、首免没完成、下一步已明显过期 → 补一针 ── */
  if (
    ageWeeksToday >= CORE_SCHEDULE.finishWeeks &&
    !seriesComplete &&
    isBehindPrimarySchedule()
  ) {
    const target =
      primary.find((step) => !claimer.isClaimed(step.key)) ??
      primary[primary.length - 1];
    const width = target.windowEnd.getTime() - target.windowStart.getTime();
    const windowStart = laterOf(target.windowStart, today);
    const isLateStartYoung =
      ageWeeksToday < CORE_SCHEDULE.booster26Weeks;
    const catchUp: StepDraft = {
      ...target,
      key: 'core-catchup',
      label: CORE_SCHEDULE.catchUpLabel,
      series: 'BOOSTER',
      hint: isLateStartYoung
        ? CORE_SCHEDULE.lateStartHint
        : CORE_SCHEDULE.catchUpHint,
      basis: isLateStartYoung
        ? CORE_SCHEDULE.lateStartBasis
        : CORE_SCHEDULE.catchUpBasis,
      // ⚠️ 用**原窗口**，不是"已经挪到今天之后"的那个窗口
      missedWindowStart: target.missedWindowStart ?? target.windowStart,
      missedWindowEnd: target.missedWindowEnd ?? target.windowEnd,
      windowStart,
      windowEnd: new Date(windowStart.getTime() + width),
    };

    // 补的时候已经 ≥26 周：这一针本身就是“26 周或以后”，之后直接 3 年。
    if (!isLateStartYoung) {
      return withCoreAdults(catchUp.windowStart, [catchUp]);
    }

    // 补的时候还 <26 周：之后仍要 26 周或以后一针/抗体（且距这一针 ≥2 周）。
    const booster = buildMissing26w(windowStart);
    return withCoreAdults(booster.windowStart, [catchUp, booster]);
  }

  /* ── 系列已完成：最后一针 <26 周 → 26 周补强不能因年龄被丢 ── */
  if (
    seriesComplete &&
    lastDoseWeeks !== null &&
    lastDoseWeeks < CORE_SCHEDULE.booster26Weeks
  ) {
    const booster = buildMissing26w(lastDose as Date);
    /*
     * 16~26 周：保留首免表（都已完成的那些行），再排 26 周；
     * ≥26 周：首免表不必再下发，当前就是 26 周补强。
     */
    const base =
      ageWeeksToday < CORE_SCHEDULE.booster26Weeks
        ? [...primary, booster]
        : [booster];
    return withCoreAdults(booster.windowStart, base);
  }

  /* ── 系列已完成、最后一针 ≥26 周 → 这一针已顶 26 周，直接成年 ── */
  if (seriesComplete) {
    return withCoreAdults(lastDose as Date, []);
  }

  /* ── 满 16 周且首免尚未完成（但尚未超过 4 周宽限进入晚起步）──
   * 既然今日已 ≥16 周，无论当前这一针是刚进窗口（DUE）还是已过窗口（OVERDUE），
   * 只要补打这一针就能直接满足 ≥16 周龄完成首免，后续直接衔接到 26 周补强；
   * 裁掉排在它后面的多余首免针（如第 4 针），避免页面同时亮两针让家长误以为要连打两针。 */
  let effectivePrimary = primary;
  if (ageWeeksToday >= CORE_SCHEDULE.finishWeeks && !seriesComplete) {
    const firstUnclaimedIdx = primary.findIndex(
      (step) => !claimer.isClaimed(step.key),
    );
    if (firstUnclaimedIdx >= 0) {
      effectivePrimary = primary.slice(0, firstUnclaimedIdx + 1);
    }
  }

  /* ── <16 周或 16~20 周未大幅落后：正常幼犬系列 + 26 周补强 + 成年 ── */
  const steps: StepDraft[] = [...effectivePrimary];
  const booster = buildMissing26w(lastDose ?? undefined);
  steps.push(booster);
  const adultAnchor = laterOf(
    lastDose ?? booster.windowStart,
    booster.windowStart,
  );
  return withCoreAdults(adultAnchor, steps);
}

/* ===========================================================================
 * 狂犬（12 周起首针 → 每年一次）
 * =========================================================================== */

function buildRabiesSteps(
  records: PreparedRecord[],
  birthday: Date,
  today: Date,
): StepDraft[] {
  const claimer = new Claimer(dosesOfKind(records, 'rabies'));
  const steps: StepDraft[] = [];

  const firstStart = addWeeks(birthday, RABIES_SCHEDULE.firstDoseWeeks);
  const firstEnd = addDays(firstStart, RABIES_SCHEDULE.firstWindowDays);
  const firstMatched = claimer.claim('rabies-1', firstStart, firstEnd, {
    isFirstOfKind: true,
    lateToleranceWeeks: 4,
  });
  let first: StepDraft = {
    key: 'rabies-1',
    kind: 'rabies',
    label: '首针',
    series: 'PRIMARY',
    windowKind: 'AGE',
    windowStart: firstStart,
    windowEnd: firstEnd,
    hint: RABIES_SCHEDULE.hint,
    basis: RABIES_SCHEDULE.basis,
    titerable: false,
    inDefaultPlan: true,
  };
  first = moveToTodayIfMissed(first, firstMatched, today, claimer.hasDoses());
  steps.push(first);

  // 年度加强：上一针 +1 年 ~ +30 天（锚点 = 实际最后一针）
  const lastDose = claimer.last();
  let anchor = lastDose ?? first.windowStart;
  for (let index = 2; index <= RABIES_SCHEDULE.maxDoses + 1; index += 1) {
    const start = addYears(anchor, RABIES_SCHEDULE.intervalYears);
    const end = addDays(start, RABIES_SCHEDULE.graceDays);
    const matched = claimer.claim(`rabies-${index}`, start, end, {
      isFirstOfKind: false,
      lateToleranceWeeks: 4,
    });
    steps.push({
      key: `rabies-${index}`,
      kind: 'rabies',
      label: '每年一次',
      series: 'BOOSTER',
      windowKind: 'GRACE',
      windowStart: start,
      windowEnd: end,
      hint: RABIES_SCHEDULE.hint,
    basis: RABIES_SCHEDULE.basis,
      titerable: false,
      inDefaultPlan: true,
    });
    anchor = matched ?? start;
  }

  return steps.sort(
    (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
  );
}

/* ===========================================================================
 * 钩端螺旋体（首免 2 针 → 每年一次；上一针 ≥18 个月 → 重启 2 针）
 * =========================================================================== */

/** 年度加强那一串（重力锚点 = 上一针实际接种日；重启之后由 annualAfter 重排） */
function annualChain(anchor: Date, claimer: Claimer): StepDraft[] {
  const steps: StepDraft[] = [];
  let cursor = anchor;
  for (let index = 1; index <= LEPTO_SCHEDULE.maxRepeats; index += 1) {
    const start = addYears(cursor, LEPTO_SCHEDULE.intervalYears);
    const end = addDays(start, LEPTO_SCHEDULE.graceDays);
    const matched = claimer.claim(`lepto-repeat-${index}`, start, end, {
      isFirstOfKind: false,
      lateToleranceWeeks: LEPTO_SCHEDULE.intervalWeeksMax,
    });
    steps.push({
      key: `lepto-repeat-${index}`,
      kind: 'lepto',
      label: '每年一次',
      series: 'BOOSTER',
      windowKind: 'GRACE',
      windowStart: start,
      windowEnd: end,
      hint: LEPTO_SCHEDULE.hint,
    basis: LEPTO_SCHEDULE.basis,
      titerable: false,
      inDefaultPlan: true,
    });
    cursor = matched ?? start;
  }
  return steps;
}

function buildLeptoSteps(
  records: PreparedRecord[],
  birthday: Date,
  today: Date,
): StepDraft[] {
  const doses = dosesOfKind(records, 'lepto');
  const claimer = new Claimer(doses);

  /* ── 首免第 1 针（8~12 周龄）────────────────────────────────── */
  const firstStart = addWeeks(birthday, LEPTO_SCHEDULE.startWeeks);
  const firstEnd = addWeeks(
    birthday,
    LEPTO_SCHEDULE.startWeeks + LEPTO_SCHEDULE.firstWindowWeeks,
  );
  const firstMatched = claimer.claim('lepto-primary-1', firstStart, firstEnd, {
    isFirstOfKind: true,
    lateToleranceWeeks: LEPTO_SCHEDULE.intervalWeeksMax,
  });
  let first: StepDraft = {
    key: 'lepto-primary-1',
    kind: 'lepto',
    label: '第 1 针',
    series: 'PRIMARY',
    windowKind: 'AGE',
    windowStart: firstStart,
    windowEnd: firstEnd,
    hint: LEPTO_SCHEDULE.hint,
    basis: LEPTO_SCHEDULE.basis,
    titerable: false,
    inDefaultPlan: true,
  };
  first = moveToTodayIfMissed(first, firstMatched, today, claimer.hasDoses());

  /* ── 首免第 2 针（上一针 +2~4 周）────────────────────────────── */
  const secondBase = firstMatched ?? first.windowStart;
  const secondStart = addWeeks(secondBase, LEPTO_SCHEDULE.intervalWeeksMin);
  const secondEnd = addWeeks(secondBase, LEPTO_SCHEDULE.intervalWeeksMax);
  const secondMatched = claimer.claim(
    'lepto-primary-2',
    secondStart,
    secondEnd,
    {
      isFirstOfKind: false,
      lateToleranceWeeks: LEPTO_SCHEDULE.intervalWeeksMax,
    },
  );
  const second: StepDraft = {
    key: 'lepto-primary-2',
    kind: 'lepto',
    label: '第 2 针',
    series: 'PRIMARY',
    windowKind: 'FLEX',
    windowStart: secondStart,
    windowEnd: secondEnd,
    hint: LEPTO_SCHEDULE.hint,
    basis: LEPTO_SCHEDULE.basis,
    titerable: false,
    inDefaultPlan: true,
  };

  const primary = [first, second];

  /* ── 按时间顺序识别「当前有效免疫段」（解决永久死锁与僵尸第 2 针复活）──
   * 1. 找到最近一次相隔 ≥18 个月的断档，断档之后为当前有效段 `segment`；
   * 2. 判断当前有效段内是否已完成连续 2 针（间隔 2~8 周，与 claimDose 宽限一致）；
   * 3. 若距今 ≥18 个月 → 重启 2 针（并附带稳定的 missedWindow，防止提醒每日重复发送）；
   * 4. 若当前有效段已完成 2 针 → 按最后一针每年滚动（不再复活旧的未记第 2 针）；
   * 5. 若当前有效段只有 1 针（或两针隔太久未形成 2 针配对）→ 以最新一针为锚点排第 2 针。
   */
  const validDoses = doses.filter(
    (dose) => dose.getTime() >= firstStart.getTime(),
  );
  if (validDoses.length === 0) {
    const repeats = annualChain(second.windowEnd, claimer);
    return [...primary, ...repeats].sort(
      (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
    );
  }

  let lastGapIndex = -1;
  for (let i = 1; i < validDoses.length; i += 1) {
    if (
      monthsBetween(validDoses[i - 1], validDoses[i]) >=
      LEPTO_SCHEDULE.restartMonths
    ) {
      lastGapIndex = i;
    }
  }

  const isRestartSegment = lastGapIndex >= 0;
  const segment = isRestartSegment ? validDoses.slice(lastGapIndex) : validDoses;
  const lastDose = segment[segment.length - 1];
  const stale =
    monthsBetween(lastDose, today) >= LEPTO_SCHEDULE.restartMonths;

  const minPairDays = LEPTO_SCHEDULE.intervalWeeksMin * 7; // 14 天
  const maxPairDays =
    (LEPTO_SCHEDULE.intervalWeeksMax + LEPTO_SCHEDULE.intervalWeeksMax) * 7; // 56 天（4周窗口+4周宽限）
  const hasPairIn = (list: Date[]): boolean => {
    for (let i = 1; i < list.length; i += 1) {
      const gapDays = (list[i].getTime() - list[i - 1].getTime()) / DAY_MS;
      if (gapDays >= minPairDays && gapDays <= maxPairDays) {
        return true;
      }
    }
    return false;
  };
  /** 兼容「老疫苗本中间漏录几年、但近期连续按约 1 年间隔正常打加强针」的真实场景 */
  const hasAnnualCadenceIn = (list: Date[]): boolean => {
    for (let i = 1; i < list.length; i += 1) {
      const gapDays = (list[i].getTime() - list[i - 1].getTime()) / DAY_MS;
      if (gapDays >= 300 && gapDays < 540) {
        return true;
      }
    }
    return false;
  };
  const hasCompletedPairInSegment = hasPairIn(segment);
  const hasCompletedPairEver =
    hasCompletedPairInSegment || hasPairIn(validDoses);
  const canRollAnnual =
    hasCompletedPairInSegment ||
    (hasCompletedPairEver && hasAnnualCadenceIn(segment));

  const repeats = annualChain(lastDose, claimer);

  // ① 距最后一针 ≥18 个月 → 重启 2 针（附带基于最后一针的稳定原逾期窗口，去重锚点永不漂移）
  if (stale) {
    const missedStart = canRollAnnual
      ? addYears(lastDose, LEPTO_SCHEDULE.intervalYears)
      : addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMin);
    const missedEnd = canRollAnnual
      ? addDays(missedStart, LEPTO_SCHEDULE.graceDays)
      : addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMax);
    const head = primary.filter((step) => claimer.isClaimed(step.key));
    const restartOne: StepDraft = {
      key: 'lepto-restart-1',
      kind: 'lepto',
      label: '重启免疫 第 1 针',
      series: 'PRIMARY',
      windowKind: 'AGE',
      windowStart: today,
      windowEnd: addWeeks(today, LEPTO_SCHEDULE.restartFirstWindowWeeks),
      missedWindowStart: missedStart,
      missedWindowEnd: missedEnd,
      hint: LEPTO_SCHEDULE.restartHint,
      basis: LEPTO_SCHEDULE.restartBasis,
      titerable: false,
      inDefaultPlan: true,
    };
    const restartTwo: StepDraft = {
      key: 'lepto-restart-2',
      kind: 'lepto',
      label: '重启免疫 第 2 针',
      series: 'PRIMARY',
      windowKind: 'FLEX',
      windowStart: addWeeks(
        restartOne.windowStart,
        LEPTO_SCHEDULE.intervalWeeksMin,
      ),
      windowEnd: addWeeks(
        restartOne.windowStart,
        LEPTO_SCHEDULE.intervalWeeksMax,
      ),
      hint: LEPTO_SCHEDULE.restartHint,
      basis: LEPTO_SCHEDULE.restartBasis,
      titerable: false,
      inDefaultPlan: true,
    };
    return [...head, restartOne, restartTwo].sort(
      (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
    );
  }

  // ② 当前有效段已完成 2 针配对，或老本子历史已完成首免且近期已按年稳定接种 → 按最后一针每年滚动
  if (canRollAnnual) {
    const donePrimary = !isRestartSegment && secondMatched ? primary : [];
    return [...donePrimary, ...repeats].sort(
      (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
    );
  }

  // ③ 断档 ≥18 个月后尚未完成规范 2 针重启（无论是只打了 1 针，还是间隔太短/太长乱打了 2 针）
  //    → 以最新一针为起点衔接「重启免疫 第 2 针」，不把几年前失效的老首免拿来顶数
  if (isRestartSegment) {
    const head = primary.filter((step) => claimer.isClaimed(step.key));
    const restartTwo: StepDraft = {
      key: 'lepto-restart-2',
      kind: 'lepto',
      label: '重启免疫 第 2 针',
      series: 'PRIMARY',
      windowKind: 'FLEX',
      windowStart: addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMin),
      windowEnd: addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMax),
      hint: LEPTO_SCHEDULE.restartHint,
      basis: LEPTO_SCHEDULE.restartBasis,
      titerable: false,
      inDefaultPlan: true,
    };
    return [...head, restartTwo].sort(
      (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
    );
  }

  // ④ 从未完成过 2 针配对、且已打过 ≥2 针但两针隔太久（>8 周且 <18 个月）：
  //    以最新一针 `lastDose` 为锚点衔接「第 2 针」，避免永远死锁在旧首针的第 2 针窗口上。
  if (segment.length > 1) {
    const reboundSecond: StepDraft = {
      key: 'lepto-primary-2',
      kind: 'lepto',
      label: '第 2 针',
      series: 'PRIMARY',
      windowKind: 'FLEX',
      windowStart: addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMin),
      windowEnd: addWeeks(lastDose, LEPTO_SCHEDULE.intervalWeeksMax),
      hint: LEPTO_SCHEDULE.hint,
      basis: LEPTO_SCHEDULE.basis,
      titerable: false,
      inDefaultPlan: true,
    };
    return [first, reboundSecond, ...repeats].sort(
      (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
    );
  }

  return [...primary, ...repeats].sort(
    (a, b) => a.windowStart.getTime() - b.windowStart.getTime(),
  );
}

/* ===========================================================================
 * 早期核心疫苗（只有记录里带 core_early 才认）
 * =========================================================================== */

function buildCoreEarlySteps(
  records: PreparedRecord[],
  birthday: Date,
): StepDraft[] {
  const doses = dosesOfKind(records, 'core_early');
  if (doses.length === 0) return [];
  const start = addWeeks(birthday, CORE_EARLY_SCHEDULE.startWeeks);
  return [
    {
      key: 'core-early-1',
      kind: 'core_early',
      label: '早期一针',
      series: 'PRIMARY',
      windowKind: 'AGE',
      windowStart: start,
      windowEnd: addWeeks(
        birthday,
        CORE_EARLY_SCHEDULE.startWeeks + CORE_EARLY_SCHEDULE.windowWeeks,
      ),
      hint: CORE_EARLY_SCHEDULE.hint,
    basis: CORE_EARLY_SCHEDULE.basis,
      titerable: false,
      inDefaultPlan: false,
    },
  ];
}

/* ===========================================================================
 * ① materializeSteps
 * =========================================================================== */

/**
 * ① 展开步骤（纯函数）。
 *
 * 输入：生日 + 该狗的接种记录 + 今天
 * 输出：步骤序列（每一步带窗口；按窗口起点从近到远）
 */
export function materializeSteps(input: MaterializeInput): MaterializedStep[] {
  const birthday = startOfDay(input.birthday);
  const today = startOfDay(input.today);
  const records = prepareRecords(input.records, today);

  const drafts: StepDraft[] = [
    ...buildCoreEarlySteps(records, birthday),
    ...buildCoreSteps(records, birthday, today),
    ...buildRabiesSteps(records, birthday, today),
    ...buildLeptoSteps(records, birthday, today),
  ];

  return drafts
    .map((draft) => ({
      key: draft.key,
      kind: draft.kind,
      label: draft.label,
      layer: VACCINE_KIND_LAYERS[draft.kind] ?? 'SUGGEST',
      series: draft.series,
      windowKind: draft.windowKind,
      windowStart: draft.windowStart,
      windowEnd: draft.windowEnd,
      ...(draft.missedWindowStart && draft.missedWindowEnd
        ? {
            missedWindowStart: draft.missedWindowStart,
            missedWindowEnd: draft.missedWindowEnd,
          }
        : {}),
      movedToToday: Boolean(draft.missedWindowStart),
      inDefaultPlan: draft.inDefaultPlan,
      hint: draft.hint,
      basis: draft.basis,
      titerable: draft.titerable,
    }))
    .sort((a, b) => a.windowStart.getTime() - b.windowStart.getTime());
}

/* ===========================================================================
 * ② matchRecords
 * =========================================================================== */

/**
 * ② 每一步的状态。
 *
 * 规则（技术方案 2.2）：
 *   ① 没核对的记录**不参与匹配**
 *   ② 先查产品库按成分覆盖（`classifyRecordKinds`）
 *   ③ 库里没有，按名字字面判
 *   ④ 都认不出 → **不算**
 *   ⑤ **事实优先于忽略**：有记录就是已完成
 */
export function matchRecords(
  steps: MaterializedStep[],
  records: VaccineRecordLike[],
  options: {
    decisions?: Record<string, VaccineDecisionLike>;
    today?: Date;
  } = {},
): MatchedStep[] {
  const today = startOfDay(options.today ?? new Date());
  const decisions = options.decisions ?? {};
  const prepared = prepareRecords(records, today);

  const byKind = new Map<VaccineKind, PreparedRecord[]>();
  for (const item of prepared) {
    for (const kind of item.kinds) {
      const list = byKind.get(kind) ?? [];
      list.push(item);
      byKind.set(kind, list);
    }
  }

  const claimedByKey = new Map<string, PreparedRecord>();
  for (const [kind, items] of byKind) {
    const kindSteps = steps
      .filter((step) => step.kind === kind)
      .sort((a, b) => a.windowStart.getTime() - b.windowStart.getTime());
    const doses = [...items]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((item) => item.date);
    const used = new Set<number>();

    for (let index = 0; index < kindSteps.length; index += 1) {
      const step = kindSteps[index];
      const matchedDate = claimDose(
        doses,
        used,
        step.windowStart,
        step.windowEnd,
        {
          isFirstOfKind: index === 0,
          lateToleranceWeeks: 4,
        },
      );
      if (!matchedDate) continue;
      const hit = items.find(
        (item) => item.date.getTime() === matchedDate.getTime(),
      );
      if (hit) claimedByKey.set(step.key, hit);
    }
  }

  /**
   * 「不再接种了」是**长期**决定，不是"这一针先不打"（需求 R5 的验收：
   * 忽略后不再催）。所以只要某一类里有一条 `reason = STOPPED` 的决定，
   * 这一类的**后续步骤统统不再提醒** —— 否则一只 12 岁、按兽医建议停打的狗，
   * 每年都会重新冒出一条"该打狂犬了"，家长得年年忽略一次。
   *
   * 恢复方式不变：把那条决定删掉，整类就回来了。
   */
  const stoppedKinds = new Set(
    Object.entries(decisions)
      .filter(([, value]) => value?.reason === 'STOPPED')
      .map(([key]) => kindOfStepKey(key))
      .filter((kind): kind is VaccineKind => Boolean(kind)),
  );

  return steps.map((step) => {
    const matched = claimedByKey.get(step.key) ?? null;
    const decision = decisionForStep(decisions, step);
    const kindStopped = stoppedKinds.has(step.kind);
    let status: StepStatus;
    if (matched) {
      status = 'DONE';
    } else if (step.movedToToday) {
      // 窗口被挪到今天 = 原窗口已经过去（需求 A.3 第 1 条）→ 按逾期算
      status = 'OVERDUE';
    } else if (today.getTime() < step.windowStart.getTime()) {
      status = 'UPCOMING';
    } else if (today.getTime() <= step.windowEnd.getTime()) {
      status = 'DUE';
    } else {
      status = 'OVERDUE';
    }

    /**
     * 「原建议时间」= 这一步**确实有过、而且已经过去**的那个建议窗口（修法 A，2026-10-16）。
     *
     * 为什么补在这里：`missedWindowStart/End` 原来只有"起针逾期、窗口被挪到今天"
     * 那一条路会写（`moveToTodayIfMissed`），而**加强针的窗口本来就不挪** ——
     * 一只狂犬漏了两年的狗，状态算得出"逾期"、窗口也还留在原处，却没人把它
     * 标成"原建议时间"，于是前端只能写「建议尽快安排」✗
     * （验收表 R15 要的是「建议尽快补种（原建议时间 X，已过）」）。
     * 前端本来就认这两个字段，所以这里补上即可，**前端一行都不用改**。
     *
     * 三个条件缺一不可（后两条是这次最容易做偏的地方）：
     *   · `status === 'OVERDUE'` —— 只有逾期才配说"原建议时间"；
     *   · `!step.movedToToday` —— **被挪到今天的那种不许补**：它的窗口是"今天起算"的，
     *     补上去会写出「原建议时间（今天）~（今天+宽限），已过」，凭空说一个
     *     **还没过去的窗口**"已过"是错的。它真正错过的那个窗口在挪的时候就存好了
     *     （`missedWindowStart` 已有值），这里只原样保留、绝不改写；
     *   · `today > windowEnd` —— 窗口终点真的在今天之前（"起点在过去、且不等于今天"
     *     是同一件事：终点都过去了，起点自然也在过去）。窗口还开着的 / 还没到的
     *     是"待接种"，不是"逾期"，一个字都不能补。
     */
    const missed =
      status === 'OVERDUE' &&
      !step.movedToToday &&
      !step.missedWindowStart &&
      today.getTime() > step.windowEnd.getTime()
        ? {
            missedWindowStart: step.windowStart,
            missedWindowEnd: step.windowEnd,
          }
        : {};

    return {
      ...step,
      ...missed,
      status,
      statusLabel:
        status === 'DONE'
          ? '已完成'
          : status === 'OVERDUE'
            ? '尽快补种'
            : '待接种',
      matchedRecordId: matched?.record.id ?? null,
      matchedRecordDate: matched?.date ?? null,
      // 事实优先：真打了就是 DONE，不算忽略
      skipped:
        !matched && (isDecisionActive(decision, today) || kindStopped),
    };
  });
}


/**
 * 2026-10-30（#2）：决定可以挂在**类别**上（`core`），也可以挂旧的步骤 key。
 * 新数据一律用类别；旧数据/兼容路径用 stepKey。
 */
function decisionForStep(
  decisions: Record<string, VaccineDecisionLike>,
  step: { key: string; kind: VaccineKind },
): VaccineDecisionLike | undefined {
  return decisions[step.kind] ?? decisions[step.key];
}

/**
 * 一条决定现在生效吗？
 *
 *   · STOPPED：长期有效；
 *   · NOT_NOW：到 `snoozeUntil` 当天为止；到期后这一类重新出现；
 *   · 旧数据没有 `snoozeUntil`：按仍有效处理（迁移会补上 30 天）。
 */
function isDecisionActive(
  decision: VaccineDecisionLike | undefined,
  today: Date,
): boolean {
  if (!decision || decision.decision !== 'SKIP') return false;
  if (decision.reason === 'STOPPED') return true;
  if (decision.reason !== 'NOT_NOW') return false;
  if (!decision.snoozeUntil) return true;
  const until =
    decision.snoozeUntil instanceof Date
      ? startOfDay(decision.snoozeUntil)
      : parseDateText(String(decision.snoozeUntil));
  if (!until) return true;
  return until.getTime() > today.getTime();
}

/**
 * 从步骤 key 的前缀认类别（`core-puppy-1` → core、`lepto-repeat-2` → lepto）。
 * 也用于把旧的 stepKey 决定回填到类别（#2）。
 */
export function kindOfStepKey(key: string): VaccineKind | null {
  if (key === 'core_titer_recheck' || key === 'core-titer-recheck-4w') {
    return null;
  }
  if (key.startsWith('core_early')) return 'core_early';
  if (key.startsWith('core')) return 'core';
  if (key.startsWith('rabies')) return 'rabies';
  if (key.startsWith('lepto')) return 'lepto';
  return null;
}

/* ===========================================================================
 * ③ pickNext
 * =========================================================================== */

/**
 * 把数据库里的决定行规整成引擎要的「按类别」映射（计划服务与提醒服务共用唯一一份）。
 *
 * 新行有 `kind`；旧行只有 `stepKey` 时按前缀回填；同一类只取最新一行。
 * 旧 NOT_NOW 没有 `snoozeUntil` 时，从 `updatedAt` 起算 30 天，避免永久静默。
 */
export function toVaccineDecisionMap(
  rows: Array<{
    kind?: string | null;
    stepKey?: string | null;
    decision: string;
    reason?: string | null;
    snoozeUntil?: Date | string | null;
    updatedAt?: Date | null;
  }>,
  snoozeDays = 30,
): Record<string, VaccineDecisionLike> {
  const sorted = [...rows].sort(
    (a, b) =>
      (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0),
  );
  const map: Record<string, VaccineDecisionLike> = {};
  for (const row of sorted) {
    const kind =
      row.kind ?? (row.stepKey ? kindOfStepKey(row.stepKey) : null);
    if (!kind || map[kind]) continue;
    const updatedAt = row.updatedAt ?? new Date();
    const snoozeUntil = row.snoozeUntil
      ? row.snoozeUntil instanceof Date
        ? toDateText(row.snoozeUntil)
        : String(row.snoozeUntil).slice(0, 10)
      : row.reason === 'NOT_NOW'
        ? toDateText(new Date(updatedAt.getTime() + snoozeDays * DAY_MS))
        : null;
    map[kind] = {
      decision: row.decision as VaccineDecisionValue,
      reason: row.reason ?? null,
      snoozeUntil,
    };
  }
  return map;
}

/**
 * 按紧迫度取"下一针"（唯一一条）：逾期 → 到窗口 → 未来。
 *
 * 2026-12-15 老板确认排序口径：
 *   · 同样处于逾期（OVERDUE）或同样在可打窗口内（DUE）时，**必打（核心/狂犬）永远优先于按风险选打（钩端）**；
 *   · 同层级再按窗口起点从近到远；
 *   · 远期（UPCOMING）仍按窗口起点从近到远，时间相同时必打优先。
 */
export function pickNext(steps: MatchedStep[]): MatchedStep | null {
  const candidates = steps.filter(
    (step) => step.status !== 'DONE' && !step.skipped,
  );
  if (candidates.length === 0) return null;

  const rank: Record<StepStatus, number> = {
    OVERDUE: 0,
    DUE: 1,
    UPCOMING: 2,
    DONE: 3,
  };
  return [...candidates].sort((a, b) => {
    const byRank = rank[a.status] - rank[b.status];
    if (byRank !== 0) return byRank;
    const byLayer =
      (a.layer === 'MUST' ? 0 : 1) - (b.layer === 'MUST' ? 0 : 1);
    if (a.status === 'OVERDUE' || a.status === 'DUE') {
      if (byLayer !== 0) return byLayer;
      return a.windowStart.getTime() - b.windowStart.getTime();
    }
    const byTime = a.windowStart.getTime() - b.windowStart.getTime();
    if (byTime !== 0) return byTime;
    return byLayer;
  })[0];
}

/* ===========================================================================
 * ④ buildPlanView
 * =========================================================================== */

/**
 * 抗体检测能不能替代**核心**当前那一针（需求 R9 / 技术方案 1.2）。
 *
 *   ① `targets` 含 `CORE` 且 `result === 'PASS'`（合格与否以报告/兽医为准，我们不设阈值）
 *   ② **20 周龄之前不做**：报告日期必须在 20 周龄之后
 *   ③ 检测日要**晚于最后一次核心接种**（打过针之后才做的检测才算新证据）
 *
 * `RABIES` 只记录、不影响计划（法定每年，法规优先）。
 */
/** 最后一针核心疫苗之后，至少隔这么久再测（需求 R9 的依据栏） */
const TITER_AFTER_DOSE_DAYS = 28;

/** 抗体复查前多少天起提前进入近期视野（与小程序近期安排 60 天一致） */
const TITER_APPROACHING_DAYS = 60;

/**
 * 抗体检测是否满足「核心三项全合格」口径（P0-1 + 老记录兼容）。
 *   · coreOutcome === 'PARTIAL_OR_UNKNOWN' → 绝不能替代核心疫苗
 *   · coreOutcome === 'ANY_FAIL' → 视为不合格
 *   · coreOutcome === 'ALL_PASS' → 合格
 *   · coreOutcome == null / undefined（历史老记录）→ 兼容回退看 result
 */
function isCoreTiterPass(test: AntibodyTestLike): boolean {
  if (!Array.isArray(test.targets) || !test.targets.includes('CORE')) return false;
  if (test.coreOutcome === 'PARTIAL_OR_UNKNOWN') return false;
  if (test.coreOutcome === 'ANY_FAIL') return false;
  if (test.coreOutcome === 'ALL_PASS') return test.result === 'PASS';
  return test.result === 'PASS';
}

function isCoreTiterFail(test: AntibodyTestLike): boolean {
  if (!Array.isArray(test.targets) || !test.targets.includes('CORE')) return false;
  if (test.coreOutcome === 'PARTIAL_OR_UNKNOWN') return false;
  if (test.coreOutcome === 'ANY_FAIL') return true;
  return test.result === 'FAIL';
}

function coreTiterTestsSortedAsc(
  tests: AntibodyTestLike[],
  today: Date,
): Array<{ test: AntibodyTestLike; date: Date }> {
  const limit = startOfDay(today).getTime();
  return tests
    .filter(
      (test) =>
        Array.isArray(test.targets) &&
        test.targets.includes('CORE') &&
        test.coreOutcome !== 'PARTIAL_OR_UNKNOWN',
    )
    .map((test) => ({ test, date: parseDateText(test.testedAt) }))
    .filter(
      (item): item is { test: AntibodyTestLike; date: Date } =>
        Boolean(item.date) && (item.date as Date).getTime() <= limit,
    )
    .sort(
      (a, b) =>
        a.date.getTime() - b.date.getTime() ||
        String(a.test.id).localeCompare(String(b.test.id)),
    );
}

function latestCoreTiterTest(
  tests: AntibodyTestLike[],
  today: Date,
): { test: AntibodyTestLike; date: Date } | null {
  const list = coreTiterTestsSortedAsc(tests, today);
  return list.length > 0 ? list[list.length - 1] : null;
}

function lastCoreDoseTime(records: PreparedRecord[]): number | undefined {
  return records
    .filter((item) => item.kinds.includes('core'))
    .map((item) => item.date.getTime())
    .sort((a, b) => b - a)[0];
}

function coreDosesSortedAsc(records: PreparedRecord[]): Date[] {
  return records
    .filter((item) => item.kinds.includes('core'))
    .map((item) => item.date)
    .sort((a, b) => a.getTime() - b.getTime());
}

/**
 * 检测证据是否成立（#1）：
 *   ① 检测时狗已满 20 周龄（20 周前 MDA 可能还在）；
 *   ② 检测日**之前**最近一针核心疫苗之后至少 4 周（避免补打后把旧检测误判成无效）。
 */
function isTiterEvidenceValid(
  date: Date,
  birthday: Date,
  records: PreparedRecord[],
): boolean {
  if (date.getTime() < addWeeks(birthday, 20).getTime()) return false;
  const priorCoreDose = coreDosesSortedAsc(records)
    .filter((d) => d.getTime() <= date.getTime())
    .pop();
  return (
    priorCoreDose === undefined ||
    date.getTime() >= priorCoreDose.getTime() + TITER_AFTER_DOSE_DAYS * DAY_MS
  );
}

/**
 * 最近一次 CORE 检测是 PASS、且在之后没有更新的核心接种 → 抗体替代核心。
 */
function findCoreTiterCover(
  tests: AntibodyTestLike[],
  birthday: Date,
  records: PreparedRecord[],
  today: Date,
): { testedAt: Date; nextReviewAt: Date } | null {
  const latest = latestCoreTiterTest(tests, today);
  if (!latest || !isCoreTiterPass(latest.test)) return null;
  if (!isTiterEvidenceValid(latest.date, birthday, records)) return null;
  const lastCore = lastCoreDoseTime(records);
  if (lastCore !== undefined && lastCore > latest.date.getTime()) return null;
  return {
    testedAt: latest.date,
    nextReviewAt: addYears(latest.date, CORE_TITER_REVIEW_YEARS),
  };
}

/**
 * 判断是否存在「连续两次规范检测均不合格」（P0-4 严格限定）：
 * 第一次不合格 → 中间确实补打过一针核心 → 补打满 4 周后再次测核心仍不合格。
 */
function findCoreTiterNonResponder(
  tests: AntibodyTestLike[],
  birthday: Date,
  records: PreparedRecord[],
  today: Date,
): { firstFailedAt: Date; boosterDate: Date; secondFailedAt: Date } | null {
  const coreTests = coreTiterTestsSortedAsc(tests, today).filter((item) =>
    isTiterEvidenceValid(item.date, birthday, records),
  );
  if (coreTests.length < 2) return null;
  const latest = coreTests[coreTests.length - 1];
  if (!isCoreTiterFail(latest.test)) return null;
  const doses = coreDosesSortedAsc(records);
  for (let i = coreTests.length - 2; i >= 0; i -= 1) {
    const earlier = coreTests[i];
    if (!isCoreTiterFail(earlier.test)) continue;
    const booster = doses.find(
      (d) =>
        d.getTime() > earlier.date.getTime() &&
        latest.date.getTime() >= d.getTime() + TITER_AFTER_DOSE_DAYS * DAY_MS,
    );
    if (booster) {
      return {
        firstFailedAt: earlier.date,
        boosterDate: booster,
        secondFailedAt: latest.date,
      };
    }
  }
  return null;
}

/**
 * 最近一次 CORE 检测是不合格（P0-4）：
 *   · 如果其后还没有补打核心疫苗 → 催补一针（titerFail）
 *   · 如果其后已补打核心疫苗、且尚未做满 4 周后的复测 → 排入「满 4 周后复测」（titerRecheck）
 */
function findCoreTiterFail(
  tests: AntibodyTestLike[],
  birthday: Date,
  records: PreparedRecord[],
  today: Date,
): {
  testedAt: Date;
  boosterDate?: Date;
  recheckAfter?: Date;
  nonResponder?: { firstFailedAt: Date; boosterDate: Date; secondFailedAt: Date };
} | null {
  const latest = latestCoreTiterTest(tests, today);
  if (!latest || !isCoreTiterFail(latest.test)) return null;
  if (!isTiterEvidenceValid(latest.date, birthday, records)) return null;

  const boosterAfterFail = coreDosesSortedAsc(records).find(
    (d) => d.getTime() > latest.date.getTime(),
  );
  if (boosterAfterFail) {
    return {
      testedAt: latest.date,
      boosterDate: boosterAfterFail,
      recheckAfter: addDays(boosterAfterFail, TITER_AFTER_DOSE_DAYS),
    };
  }

  const nonResponder = findCoreTiterNonResponder(tests, birthday, records, today);
  return {
    testedAt: latest.date,
    ...(nonResponder ? { nonResponder } : {}),
  };
}

/**
 * 抗体合格 → 计划里只留**一个**“评估”行（V1/V11 + 2026-12-15 60天提前露面与复查闭环）：
 *   · 距复查日 > 60 天 → DONE（这次不用打）
 *   · 距复查日 1~60 天 → UPCOMING（提前露进「近期还有安排」，7 天内触发提醒）
 *   · 复查当天         → DUE（今天起可以复查抗体）
 *   · 已过复查日       → OVERDUE（建议复查）
 */
function makeTiterReviewStep(
  base: MatchedStep,
  cover: { testedAt: Date; nextReviewAt: Date },
  today: Date,
  skipped = false,
): MatchedStep {
  const daysUntil = Math.round(
    (cover.nextReviewAt.getTime() - today.getTime()) / DAY_MS,
  );
  const status: StepStatus =
    daysUntil < 0
      ? 'OVERDUE'
      : daysUntil === 0
        ? 'DUE'
        : daysUntil <= TITER_APPROACHING_DAYS
          ? 'UPCOMING'
          : 'DONE';
  const statusLabel = status === 'DONE' ? '已完成' : '建议复查';
  const hint =
    status === 'OVERDUE'
      ? `可以复查抗体了（上次检测 ${toDateText(cover.testedAt)}）`
      : status === 'DUE'
        ? `到了复查时间（上次检测 ${toDateText(cover.testedAt)}）`
        : status === 'UPCOMING'
          ? `快到抗体复查时间了（上次检测 ${toDateText(cover.testedAt)}）`
          : `这次不用打：三项抗体都合格（${toDateText(cover.testedAt)}）`;
  return {
    ...base,
    key: 'core-titer-review',
    label: '评估',
    windowStart: cover.nextReviewAt,
    windowEnd: cover.nextReviewAt,
    missedWindowStart: undefined,
    missedWindowEnd: undefined,
    movedToToday: false,
    status,
    statusLabel,
    hint,
    titer: {
      testedAt: toDateText(cover.testedAt),
      nextReviewAt: toDateText(cover.nextReviewAt),
    },
    titerFail: undefined,
    titerRecheck: undefined,
    titerNonResponder: undefined,
    basis:
      `上次检测（${toDateText(cover.testedAt)}）核心三项都合格，本次核心疫苗可免打。` +
      `系统默认在 ${toDateText(cover.nextReviewAt)} 温和提醒复查（年轻健康犬一般 1~3 年测一次都行，老狗建议每年看一次，具体听主治医生安排）。`,
    matchedRecordId: null,
    matchedRecordDate: null,
    skipped,
  };
}

/** 抗体不合格 → 计划里只留**一个**“补一针”行（V3 + P0-4） */
function makeTiterFailStep(
  base: MatchedStep,
  fail: {
    testedAt: Date;
    nonResponder?: { firstFailedAt: Date; boosterDate: Date; secondFailedAt: Date };
  },
  today: Date,
  skipped = false,
): MatchedStep {
  if (fail.nonResponder) {
    return {
      ...base,
      key: 'core-titer-fail-catchup',
      label: '需医生评估',
      windowStart: today,
      windowEnd: addWeeks(today, 2),
      missedWindowStart: undefined,
      missedWindowEnd: undefined,
      movedToToday: false,
      status: 'OVERDUE',
      statusLabel: '建议问医生',
      hint: `连续两次复测没达标，建议带报告请医生评估`,
      basis:
        `狗狗在 ${toDateText(fail.nonResponder.firstFailedAt)} 不合格后已补打过核心疫苗，` +
        `但在 ${toDateText(fail.nonResponder.secondFailedAt)} 满 4 周复测依然不合格。` +
        `极少数狗狗属于不容易产生抗体的体质，光反复打针未必管用，建议带上两份报告请医生评估换牌子或日常防护方式。`,
      titer: undefined,
      titerFail: { testedAt: toDateText(fail.testedAt) },
      titerRecheck: undefined,
      titerNonResponder: {
        firstFailedAt: toDateText(fail.nonResponder.firstFailedAt),
        boosterDate: toDateText(fail.nonResponder.boosterDate),
        secondFailedAt: toDateText(fail.nonResponder.secondFailedAt),
      },
      titerable: false,
      matchedRecordId: null,
      matchedRecordDate: null,
      skipped,
    };
  }
  return {
    ...base,
    key: 'core-titer-fail-catchup',
    label: '补一针',
    windowStart: today,
    windowEnd: addWeeks(today, 2),
    missedWindowStart: undefined,
    missedWindowEnd: undefined,
    movedToToday: false,
    status: 'OVERDUE',
    statusLabel: '尽快补种',
    hint: `上次抗体不合格（${toDateText(fail.testedAt)}），补打后满 4 周再复测`,
    basis:
      `${toDateText(fail.testedAt)} 的核心抗体检测有项不合格。` +
      `三项只要有一项不够，就建议尽快补打一针核心疫苗，并在打完满 4 周后再复测一次，确认这一针确实起效。`,
    titer: undefined,
    titerFail: { testedAt: toDateText(fail.testedAt) },
    titerRecheck: undefined,
    titerNonResponder: undefined,
    titerable: false,
    matchedRecordId: null,
    matchedRecordDate: null,
    skipped,
  };
}

/** 抗体不合格且已补打 → 满 4 周后复测抗体闭环（P0-4） */
function makeTiterRecheckStep(
  base: MatchedStep,
  info: { testedAt: Date; boosterDate: Date; recheckAfter: Date },
  today: Date,
  skipped = false,
): MatchedStep {
  const daysUntil = Math.round(
    (info.recheckAfter.getTime() - today.getTime()) / DAY_MS,
  );
  const status: StepStatus =
    daysUntil < 0
      ? 'OVERDUE'
      : daysUntil === 0
        ? 'DUE'
        : 'UPCOMING';
  const statusLabel = status === 'UPCOMING' ? '满 4 周后复测' : '建议复测';
  const hint =
    status === 'UPCOMING'
      ? `已记好补打（${toDateText(info.boosterDate)}），满 4 周后再测一次确认起效`
      : `补打已满 4 周，建议复测一次核心抗体确认起效`;
  return {
    ...base,
    key: 'core-titer-recheck-4w',
    label: '复测抗体',
    windowStart: info.recheckAfter,
    windowEnd: addDays(info.recheckAfter, 14),
    missedWindowStart: undefined,
    missedWindowEnd: undefined,
    movedToToday: false,
    status,
    statusLabel,
    hint,
    basis:
      `之前（${toDateText(info.testedAt)}）核心抗体不合格，已于 ${toDateText(info.boosterDate)} 补打。` +
      `建议在 ${toDateText(info.recheckAfter)} 后再测一次抗体，确认这一针真的起效了；如果暂不打算抽血复测，也可以点「暂不复测」按常规 3 年周期走。`,
    titer: undefined,
    titerFail: undefined,
    titerRecheck: {
      failedAt: toDateText(info.testedAt),
      boosterDate: toDateText(info.boosterDate),
      recheckAfter: toDateText(info.recheckAfter),
    },
    titerNonResponder: undefined,
    titerable: true,
    matchedRecordId: null,
    matchedRecordDate: null,
    skipped,
  };
}

export function buildPlanView(input: BuildPlanViewInput): VaccinePlanView {
  const today = startOfDay(input.today ?? new Date());
  const birthday = parseDateText(input.birthday);
  const decisions = input.decisions ?? {};
  const tests = input.antibodyTests ?? [];

  if (!birthday) {
    return {
      dogId: input.dogId,
      birthday: '',
      ageWeeks: null,
      next: null,
      plan: [],
      ignored: { count: 0, items: [] },
      rhythm: '',
      pendingReview: 0,
      conflicts: [],
      noRecordAtAll: input.records.length === 0,
    };
  }

  const prepared = prepareRecords(input.records, today);
  const steps = matchRecords(
    materializeSteps({ birthday, records: input.records, today }),
    input.records,
    { decisions, today },
  );

  // 计划：每一类的**当前一步**（核心首免系列整段展开）—— 见 plan-view 的说明
  const planned = selectPlanSteps(steps);

  // 抗体检测替代/补一针/补打后满 4 周复测（需求 R9；#1 V1/V3/V11；P0-4）
  const titerCover = findCoreTiterCover(tests, birthday, prepared, today);
  const titerFail = titerCover
    ? null
    : findCoreTiterFail(tests, birthday, prepared, today);
  const coreDecisionActive =
    isDecisionActive(decisions['core'], today) ||
    isDecisionActive(decisions['core-titer-review'], today) ||
    isDecisionActive(decisions['core-titer-fail-catchup'], today) ||
    Object.entries(decisions).some(
      ([key, value]) =>
        key !== 'core_titer_recheck' &&
        key !== 'core-titer-recheck-4w' &&
        value?.reason === 'STOPPED' &&
        kindOfStepKey(key) === 'core',
    );
  const recheckDecisionActive =
    isDecisionActive(decisions['core_titer_recheck'], today) ||
    isDecisionActive(decisions['core-titer-recheck-4w'], today);
  const titerCoveredKeys = new Set<string>();
  let planWithTiter = planned;
  if (titerCover && !coreDecisionActive) {
    const base = planned.find((step) => step.kind === 'core');
    if (base) {
      const review = makeTiterReviewStep(base, titerCover, today, false);
      titerCoveredKeys.add(review.key);
      planWithTiter = [
        ...planned.filter((step) => step.kind !== 'core'),
        review,
      ];
    }
  } else if (titerFail && !coreDecisionActive) {
    const base = planned.find((step) => step.kind === 'core');
    if (base) {
      if (titerFail.boosterDate && titerFail.recheckAfter) {
        if (!recheckDecisionActive) {
          const recheckStep = makeTiterRecheckStep(
            base,
            {
              testedAt: titerFail.testedAt,
              boosterDate: titerFail.boosterDate,
              recheckAfter: titerFail.recheckAfter,
            },
            today,
            false,
          );
          titerCoveredKeys.add(recheckStep.key);
          planWithTiter = [
            ...planned.filter((step) => step.kind !== 'core'),
            recheckStep,
          ];
        }
      } else {
        planWithTiter = [
          ...planned.filter((step) => step.kind !== 'core'),
          makeTiterFailStep(base, titerFail, today, false),
        ];
      }
    }
  }

  const preferredBrand = resolvePreferredBrand(
    input.records.map((record) => record.vaccineName),
  );

  const planSteps = [...planWithTiter].sort((a, b) => {
    const byTime = a.windowStart.getTime() - b.windowStart.getTime();
    if (byTime !== 0) return byTime;
    const byLayer = (a.layer === 'MUST' ? 0 : 1) - (b.layer === 'MUST' ? 0 : 1);
    if (byLayer !== 0) return byLayer;
    const byEnd = a.windowEnd.getTime() - b.windowEnd.getTime();
    if (byEnd !== 0) return byEnd;
    return a.key.localeCompare(b.key);
  });

  const plan: PlanStepDto[] = planSteps.map((step) =>
    toStepDto(step, {
      weeksAtStep: weeksBetween(birthday, step.windowStart),
      preferredBrand,
      allowCombo:
        !titerCoveredKeys.has(step.key) &&
        !step.titer &&
        !step.titerRecheck &&
        planSteps.some(
          (other) =>
            other.kind !== step.kind &&
            other.status !== 'DONE' &&
            !other.skipped &&
            !titerCoveredKeys.has(other.key) &&
            !other.titer &&
            !other.titerRecheck &&
            other.windowStart.getTime() <= step.windowEnd.getTime() &&
            other.windowEnd.getTime() >= step.windowStart.getTime(),
        ),
      suppressProducts: titerCoveredKeys.has(step.key),
    }),
  );

  // combo：两个异类、都未完成、均非抗体复查行、窗口真的重叠、且存在同时含两类且都够龄的联苗
  const planByKey = new Map(plan.map((dto) => [dto.key, dto]));
  let hasOverlappingDue = false;
  for (const dto of plan) {
    const self = planSteps.find((step) => step.key === dto.key);
    if (!self || self.status === 'DONE' || self.skipped || self.titer || self.titerRecheck) continue;
    for (const other of planSteps) {
      if (other.key === self.key || other.kind === self.kind) continue;
      if (other.status === 'DONE' || other.skipped || other.titer || other.titerRecheck) continue;
      const overlapStart = laterOf(self.windowStart, other.windowStart);
      const overlapEnd =
        self.windowEnd.getTime() <= other.windowEnd.getTime()
          ? self.windowEnd
          : other.windowEnd;
      if (overlapStart.getTime() >= overlapEnd.getTime()) continue;
      hasOverlappingDue = true;

      const products = findComboProducts(
        self.kind,
        other.kind,
        weeksBetween(birthday, overlapStart),
      ).map((product) => product.name);
      if (products.length === 0) continue;

      const combo = pickComboForStep(self, other, {
        windowStart: overlapStart,
        windowEnd: overlapEnd,
        products,
      });
      planByKey.set(dto.key, { ...dto, combo });
      break;
    }
  }

  const nextStep = pickNext(planSteps);
  const next = nextStep ? (planByKey.get(nextStep.key) ?? null) : null;
  const recheckDecision =
    decisions['core_titer_recheck'] ?? decisions['core-titer-recheck-4w'];
  const extraIgnored =
    titerFail &&
    !coreDecisionActive &&
    titerFail.boosterDate &&
    titerFail.recheckAfter &&
    recheckDecisionActive
      ? [
          {
            key: 'core-titer-recheck-4w',
            kindLabel: VACCINE_KIND_LABELS.core,
            label: '复测抗体',
            reason: recheckDecision?.reason ?? 'STOPPED',
            snoozeUntil: recheckDecision?.snoozeUntil
              ? recheckDecision.snoozeUntil instanceof Date
                ? toDateText(recheckDecision.snoozeUntil)
                : String(recheckDecision.snoozeUntil).slice(0, 10)
              : null,
          },
        ]
      : [];
  const ignored = buildIgnored(steps, decisions, extraIgnored);
  const ignoredCount = ignored.count;
  const ageWeeks = weeksBetween(birthday, today);

  // 汇总条件触发的安全提醒（健康常态下不打扰）
  const allergyHistory = input.records
    .filter((r) => r.reactionLevel === 'SEVERE')
    .sort((a, b) => String(b.vaccinationDate).localeCompare(String(a.vaccinationDate)))
    .map((r) => ({
      recordId: r.id,
      date: r.vaccinationDate,
      vaccineName: r.vaccineName,
      reactionTags: Array.isArray(r.reactionTags) ? r.reactionTags : [],
      notes: r.notes ?? null,
    }));

  const currentWeightKg = Number(input.currentWeightKg || 0);
  const isSmallDog = currentWeightKg > 0 && currentWeightKg < 10;

  return {
    dogId: input.dogId,
    birthday: toDateText(birthday),
    ageWeeks,
    next,
    plan: plan.map((dto) => planByKey.get(dto.key) ?? dto),
    ignored,
    rhythm: buildRhythm(
      plan,
      titerCover !== null && !coreDecisionActive,
      ignoredCount > 0,
    ),
    pendingReview: input.records.filter(
      (record) => record.productVerified === false,
    ).length,
    conflicts: buildConflicts({
      birthday,
      records: input.records,
      prepared,
      tests,
      today,
    }),
    noRecordAtAll: input.records.length === 0,
    safetyAlerts: {
      allergyHistory,
      recentMedical: input.recentMedicalAlert ?? null,
      isSmallDog,
      hasOverlappingDue,
      isSenior: ageWeeks >= 364,
      isPuppy: ageWeeks < 20,
    },
  };
}

export { VACCINE_KIND_LABELS };
