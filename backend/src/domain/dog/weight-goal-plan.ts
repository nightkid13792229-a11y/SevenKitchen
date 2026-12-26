import {
  WeightGoalAdjustmentReason,
  WeightGoalDirection,
} from './enums';
import { RER_COEFFICIENT, RER_EXPONENT, resolveIdealWeightFactor } from './energy-v2';

/**
 * 体重管理计划（增减重）· 领域逻辑（2026-09-29，阶段 B）
 *
 * 设计文档：
 *   docs/_archive/plans/2026-09-28-weight-goal-plan-requirements.md
 *   docs/_archive/plans/2026-09-28-weight-goal-plan-ux-and-fields.md
 *
 * 老板原话：不只是给用户一个记录体重的工具，而是真真正正能指导用户
 * **通过饮食增减重的可执行方案**。
 *
 * ⚠️ 本模块是纯函数，不依赖 Nest DI，便于单独测试与对全量狗做试算。
 */

// ==================== 常量 ====================

/** 目标速率区间（%/周）—— SACN5：0.5-2%/周 */
export const TARGET_RATE_MIN_PERCENT_PER_WEEK = 0.5;
export const TARGET_RATE_MAX_PERCENT_PER_WEEK = 2.0;
/** 老年犬护肌肉上限（%/周）—— 防止肌少症性肥胖减重期肌肉流失 */
export const SENIOR_TARGET_RATE_MAX_PERCENT_PER_WEEK = 1.5;
/** 起步目标速率取区间中值 */
export const DEFAULT_TARGET_RATE_PERCENT_PER_WEEK = 1.0;

/** 计划模式：常规增减重 vs 生长期幼犬温和控体态（正餐动态足量 + 零食清零） */
export type WeightGoalPlanMode = 'STANDARD' | 'PUPPY_BODY_CONDITION';

/** 称重速率最小观察窗口（天）与调粮冷静期（天） */
export const RATE_OBSERVATION_MIN_DAYS = 7;
/** 幼犬温和控体态肋骨触诊复评周期（天）—— AAHA 2014 q 2 wk */
export const PUPPY_BCS_REVIEW_CYCLE_DAYS = 14;
/** 累计体重变化达到 8% 时建议做一次 20 秒体态复评 */
export const BCS_RECHECK_CHANGE_RATIO = 0.08;
/** 短期急性暴跌健康提醒阈值（%） */
export const ACUTE_DROP_ALERT_PERCENT = 4.0;

/**
 * 减重起步力度：RER(目标体重) × 1.0（老板定：最温和起点）。
 *
 * 注意这里用的是**目标（理想）体重**而不是当前体重 —— 胖狗按当前体重算会虚高，
 * 减着减着就不够了。用理想体重起步，得到的约是 26% 的热量缺口。
 */
export const LOSS_START_RER_FACTOR = 1.0;
/**
 * 减重能量下限：RER(目标体重) × 0.6。
 * 知识库原文：「多数犬可耐受低至理想体重 RER 的 60%」。撞到这里就不再下调。
 */
export const LOSS_FLOOR_RER_FACTOR = 0.6;

/**
 * 增重起步力度：维持需求 +10%。
 *
 * ⚠️ **这个 +10% 是我们的取值，没有权威依据** —— 知识库明确写了
 * 「增重方案超出 AAHA 指南范围」。它偏保守，宁可 2 周后上调一次。
 */
export const GAIN_START_FACTOR = 1.1;
/** 增重能量上限：维持需求 × 1.4 */
export const GAIN_CEILING_FACTOR = 1.4;

/** 达标转维持期时，热量按减重期上浮 10%（AAHA） */
export const MAINTENANCE_UPLIFT_FACTOR = 1.1;

/**
 * 减重的力度档位 —— 能量相对 **RER(目标体重)** 的倍数（需求文档 §3.2）。
 *
 * 老板选 ×1.0 起步而不是 AAHA 的 ×0.8，是取更温和、更不容易掉肌肉的起点。
 *
 * 顾客**只能往更温和方向调**（倍数只能变大）。更激进的方向留给自动校正 ——
 * 因为它有实测速率作依据，而顾客没有；让顾客把自己调到危险区间是不负责任的。
 */
export const LOSS_INTENSITY_LEVELS = [
  { key: 'STANDARD', label: '标准', factor: 1.0 },
  { key: 'GENTLE', label: '温和', factor: 1.1 },
  { key: 'GENTLER', label: '更温和', factor: 1.2 },
] as const;

/**
 * 增重的力度档位 —— 能量相对 **维持需求** 的倍数。
 *
 * ⚠️ 同样没有权威依据（知识库明确「增重方案超出 AAHA 指南范围」），
 * 三档都偏保守，宁可 2 周后由自动校正上调。
 *
 * 2026-10-04 修正档位命名：原先三档叫「标准 / 温和 / 更温和」——
 * 那是**减重方向**的语义（系数越大、热量越多、掉秤越慢，才叫"更温和"）。
 * 增重方向恰好相反：系数越大 = 热量越多 = **长肉越快**，叫"更温和"会让人
 * 选到最快的档还以为最保守。现在改成「标准 / 加快 / 更快」，与效果一致。
 */
export const GAIN_INTENSITY_LEVELS = [
  { key: 'STANDARD', label: '标准', factor: 1.1 },
  { key: 'GENTLE', label: '加快', factor: 1.2 },
  { key: 'GENTLER', label: '更快', factor: 1.3 },
] as const;

export type WeightGoalIntensityKey = 'STANDARD' | 'GENTLE' | 'GENTLER' | 'CUSTOM';

export interface WeightGoalIntensityLevel {
  key: 'STANDARD' | 'GENTLE' | 'GENTLER';
  label: string;
  factor: number;
}

export function resolveIntensityLevels(
  direction: WeightGoalDirection,
): readonly WeightGoalIntensityLevel[] {
  return direction === WeightGoalDirection.LOSS
    ? LOSS_INTENSITY_LEVELS
    : GAIN_INTENSITY_LEVELS;
}

/**
 * 顾客可调的力度档位 —— **只能往更安全的方向调**（2026-10-04 修正）。
 *
 *   · 减重：只能更温和 = 热量不低于当前值（kcal ≥ 当前）
 *   · 增重：只能更保守 = 热量不高于当前值（kcal ≤ 当前）
 *
 * 原先两种情况都判 `kcal ≥ 当前`，于是增重计划里"允许"的档位恰好是**更激进**
 * 的那几档 —— 与"更激进留给系统按实测速度自动校正"的原则正好相反。
 *
 * 抽成纯函数是为了能直接测：这段逻辑原先埋在服务里，没有任何测试。
 */
export function resolveAdjustableIntensities(input: {
  direction: WeightGoalDirection;
  /** 每一档及其按计划口径算好的热量 */
  levelKcal: ReadonlyArray<{ level: WeightGoalIntensityLevel; kcal: number }>;
  /** 计划当前的能量 */
  currentKcal: number;
  floorKcal?: number;
  ceilingKcal?: number;
}): {
  available: Array<{
    key: string;
    label: string;
    kcal: number;
    allowed: boolean;
  }>;
  /** 展示用的"当前档位"：取离当前值最近的那个档位 */
  currentLevel: WeightGoalIntensityLevel;
} {
  const { floorKcal, ceilingKcal, levelKcal, currentKcal } = input;
  const isAllowed = (kcal: number) => {
    if (typeof floorKcal === 'number' && Number.isFinite(floorKcal) && kcal < floorKcal) {
      return false;
    }
    if (typeof ceilingKcal === 'number' && Number.isFinite(ceilingKcal) && kcal > ceilingKcal) {
      return false;
    }
    return true;
  };

  const available = levelKcal.map(({ level, kcal }) => ({
    key: level.key,
    label: level.label,
    kcal,
    allowed: isAllowed(kcal),
  }));

  let picked = levelKcal[0];
  let bestDiff = Math.abs(picked.kcal - currentKcal);
  for (const item of levelKcal) {
    const diff = Math.abs(item.kcal - currentKcal);
    if (diff < bestDiff) {
      bestDiff = diff;
      picked = item;
    }
  }

  return { available, currentLevel: picked.level };
}

export function detectIntensityKey(input: {
  currentKcal: number;
  levelKcal: ReadonlyArray<{ level: WeightGoalIntensityLevel; kcal: number }>;
}): WeightGoalIntensityKey {
  for (const item of input.levelKcal) {
    if (Math.abs(item.kcal - input.currentKcal) <= 2) {
      return item.level.key;
    }
  }
  return 'CUSTOM';
}

export function resolveCustomFinetuneKcal(input: {
  currentKcal: number;
  stepDeltaPct: number;
  floorKcal: number;
  ceilingKcal: number;
}): { nextKcal: number; hitFloor: boolean; hitCeiling: boolean } {
  const raw = Math.round(input.currentKcal * (1 + input.stepDeltaPct / 100));
  const hitFloor = raw <= input.floorKcal;
  const hitCeiling = raw >= input.ceilingKcal;
  const nextKcal = Math.min(Math.max(raw, input.floorKcal), input.ceilingKcal);
  return { nextKcal, hitFloor, hitCeiling };
}

/** 按档位算能量。未知档位按 STANDARD 保守处理。 */
export function resolveIntensityKcal(input: {
  direction: WeightGoalDirection;
  intensity: string | null | undefined;
  targetWeightKg: number;
  maintenanceKcal: number;
}): { key: WeightGoalIntensityKey; label: string; kcal: number } {
  const levels = resolveIntensityLevels(input.direction);
  const level =
    levels.find((l) => l.key === input.intensity) ??
    levels.find((l) => l.key === 'STANDARD')!;

  const kcal =
    input.direction === WeightGoalDirection.LOSS
      ? Math.round(calculateRerForWeight(input.targetWeightKg) * level.factor)
      : Math.round(input.maintenanceKcal * level.factor);

  return { key: level.key, label: level.label, kcal };
}

/**
 * 力度调整幅度。
 * 老板要求「下调 10-20%」→ 取中值 15%；上调「约 10%」。
 */
export const SLOW_ADJUST_RATIO = 0.15;
export const FAST_ADJUST_RATIO = 0.1;

/** 目标体重离当前体重 <5% → 建议不做计划（变化太小，无法有效监测）。提示性建议，不拦。 */
export const MIN_GOAL_CHANGE_RATIO = 0.05;
/** 目标体重与系统建议相差 >30% → 提示一次「偏离较大」。不拦。 */
export const TARGET_DEVIATION_WARN_RATIO = 0.3;
/**
 * 手动目标与**系统建议目标**相差超过 10% → 提示一次（2026-10-04 老板要求）。
 *
 * 原先只比较「目标 vs 当前体重」，比不出"和系统建议不一致"这件事：
 * 例如系统按体形建议长到 9.3kg、顾客填 8kg，两者差 14%，原先毫无提示。
 * 提示语刻意不用专业词（体况评分 / 理想体重），只说"系统建议"。
 */
export const SUGGESTED_TARGET_WARN_RATIO = 0.1;

/** 连续未称重多久发送暂停前预警 */
export const INACTIVITY_WARNING_WEEKS = 7;
/** 连续未称重多久转暂停 */
export const INACTIVITY_PAUSE_WEEKS = 8;
/** 定期称重周期（天）：进行中 7 天 / 维持期 15 天 */
export const ACTIVE_WEIGHIN_CYCLE_DAYS = 7;
export const MAINTENANCE_WEIGHIN_CYCLE_DAYS = 15;
/** 维持期持续多久自动结束 */
export const MAINTENANCE_DURATION_MONTHS = 3;
/** 复查间隔（称重提醒频率） */
export const REVIEW_INTERVAL_WEEKS = 2;
/** 速率在目标区间内时，复查间隔放宽到 4-6 周（取 5） */
export const REVIEW_INTERVAL_ON_TRACK_WEEKS = 5;

// ==================== 工具 ====================

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function round(value: number, digits = 1): number {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/** 计划生效期间使用的「维持需求」口径：理想体重下的 RER × 成犬基线系数 */
export function calculateRerForWeight(weightKg: number): number {
  return RER_COEFFICIENT * weightKg ** RER_EXPONENT;
}

// ==================== 建计划：系统建议 ====================

export interface SuggestedPlanInput {
  currentWeightKg: number;
  bcsScore: number;
  /** 主人手填的理想体重（最高优先，与能量算法同一口径） */
  ownerIdealWeightKg?: number | null;
  /** 该狗按当前算法算出的每日维持能量（kcal/天，全天总热量毛值） */
  maintenanceKcal: number;
  /** 建立日期，默认今天 */
  asOf?: Date;
  /** 当前生命阶段（按犬种真实成年/老年月龄解析） */
  lifeStage?: 'PUPPY' | 'ADULT' | 'SENIOR' | 'PREGNANCY' | 'LACTATION';
  /** 是否大型/巨型生长期幼犬（增重时限制激进档位护骨骼） */
  isLargeOrGiantPuppy?: boolean;
  /**
   * 顾客坚持要的方向（2026-10-05 老板要求）。
   *
   * 背景：体况在理想区间（BCS 4-5）时系统**不给**增减重建议，
   * 定制页那个「去制定体重管理计划」按钮点进去只会看到一句
   * "当前体况属于理想区间，不需要增减重计划" —— 老板认为该给坚持的家长一条路：
   * 在我们建议维持的文案后面放一个「我还是想增重/减重」。
   *
   * 边界（重要）：**只在系统本来没有建议时才听顾客的**。
   * 已经算得出方向（偏胖该减、偏瘦该增）时，顾客填什么都改不了方向 ——
   * 给偏胖的狗按增重方向建计划不是自由，是危险。
   */
  forcedDirection?: WeightGoalDirection | null;
}

export interface SuggestedPlan {
  direction: WeightGoalDirection;
  planMode: WeightGoalPlanMode;
  targetWeightKg: number;
  /** 重度肥胖（BCS >= 8 或需减超 20%）时给出的第一阶段小目标（先减 12%） */
  stagedTargetWeightKg: number | null;
  /** 建议起步档位（老年犬减重默认温和档） */
  recommendedIntensityKey: WeightGoalIntensityKey;
  /** 当前体重与目标体重相差的比例（绝对值） */
  changeRatio: number;
  targetRatePercentPerWeek: number;
  /** 起步每日能量（kcal） */
  startKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  estimatedGoalDate: Date | null;
  /** 需要提醒顾客的话（不拦截，只是提示） */
  notes: string[];
}

/**
 * 由当前体重 + 体况分给出系统建议方案（触点 1 第 1 步）。
 *
 * 方向判定：
 *   · BCS ≥ 6 → 减重
 *   · BCS ≤ 3 → 增重
 *   · BCS 4-5 → 维持（不回建议方案，由调用方告知顾客「不需要计划」）
 */
export function resolveSuggestedPlan(
  input: SuggestedPlanInput,
): SuggestedPlan | null {
  const asOf = input.asOf ?? new Date();
  const { currentWeightKg, bcsScore, maintenanceKcal } = input;

  if (!Number.isFinite(currentWeightKg) || currentWeightKg <= 0) {
    return null;
  }
  if (!Number.isFinite(maintenanceKcal) || maintenanceKcal <= 0) {
    return null;
  }

  // 怀孕期 / 哺乳期母犬严禁开启减重计划
  if (input.lifeStage === 'PREGNANCY' || input.lifeStage === 'LACTATION') {
    return null;
  }

  const rounded = Math.round(bcsScore);
  const forced =
    input.forcedDirection === WeightGoalDirection.LOSS ||
    input.forcedDirection === WeightGoalDirection.GAIN
      ? input.forcedDirection
      : null;
  let direction: WeightGoalDirection;
  if (rounded >= 6) {
    direction = WeightGoalDirection.LOSS;
  } else if (rounded <= 3) {
    direction = WeightGoalDirection.GAIN;
  } else if (forced) {
    // 体况理想（BCS 4-5）：系统本来不给建议，顾客坚持才按他说的方向给
    direction = forced;
  } else {
    // BCS 4-5 是理想区间（FEDIAF：犬应维持 BCS 4-5），不该建增减重计划
    return null;
  }

  // 生长期幼犬偏胖（或主动选控体态）→ 幼犬温和控体态模式（不减正餐、只砍零食）
  if (input.lifeStage === 'PUPPY' && direction === WeightGoalDirection.LOSS) {
    const dynamicKcal = Math.round(maintenanceKcal);
    return {
      direction: WeightGoalDirection.LOSS,
      planMode: 'PUPPY_BODY_CONDITION',
      targetWeightKg: round(currentWeightKg, 2),
      stagedTargetWeightKg: null,
      recommendedIntensityKey: 'STANDARD',
      changeRatio: 0,
      targetRatePercentPerWeek: 0,
      startKcal: dynamicKcal,
      floorKcal: dynamicKcal,
      ceilingKcal: dynamicKcal,
      estimatedGoalDate: null,
      notes: [],
    };
  }

  const ownerIdeal =
    typeof input.ownerIdealWeightKg === 'number' &&
    Number.isFinite(input.ownerIdealWeightKg) &&
    input.ownerIdealWeightKg > 0
      ? input.ownerIdealWeightKg
      : null;

  const targetWeightKg = round(
    ownerIdeal ?? currentWeightKg * resolveIdealWeightFactor(rounded),
    2,
  );

  const notes: string[] = [];
  // 顾客坚持的方向：把"系统原本不建议"写在最前面，营养师与家长都看得到
  if (forced && rounded >= 4 && rounded <= 5) {
    notes.push(
      `它现在的体况属于理想区间（${rounded}/9），系统原本建议维持；` +
        `这一版是按你要求的「${forced === WeightGoalDirection.LOSS ? '减重' : '增重'}」方向给的。`,
    );
  }
  const changeRatio = Math.abs(currentWeightKg - targetWeightKg) / currentWeightKg;
  if (changeRatio < MIN_GOAL_CHANGE_RATIO) {
    notes.push(
      `目标体重与当前体重只差 ${round(changeRatio * 100, 1)}%，变化太小、难以有效监测，建议先不建计划`,
    );
  }
  if (ownerIdeal !== null && changeRatio > TARGET_DEVIATION_WARN_RATIO) {
    notes.push('档案里填的理想体重与当前体重相差较大，建议确认');
  }

  const stagedTargetWeightKg =
    direction === WeightGoalDirection.LOSS && (rounded >= 8 || changeRatio > 0.2)
      ? round(currentWeightKg * 0.88, 2)
      : null;

  const recommendedIntensityKey: WeightGoalIntensityKey =
    direction === WeightGoalDirection.LOSS && input.lifeStage === 'SENIOR'
      ? 'GENTLE'
      : 'STANDARD';

  const energy = resolvePlanEnergy({
    direction,
    targetWeightKg,
    maintenanceKcal,
  });
  const safeguards = resolvePlanSafeguards({
    direction,
    targetWeightKg,
    maintenanceKcal,
  });

  return {
    direction,
    planMode: 'STANDARD',
    targetWeightKg,
    stagedTargetWeightKg,
    recommendedIntensityKey,
    changeRatio: round(changeRatio, 4),
    targetRatePercentPerWeek: DEFAULT_TARGET_RATE_PERCENT_PER_WEEK,
    startKcal: energy,
    floorKcal: safeguards.floorKcal,
    ceilingKcal: safeguards.ceilingKcal,
    estimatedGoalDate: resolveEstimatedGoalDate({
      currentWeightKg,
      targetWeightKg,
      targetRatePercentPerWeek: DEFAULT_TARGET_RATE_PERCENT_PER_WEEK,
      startDate: asOf,
    }),
    notes,
  };
}

/**
 * 计划的起步能量。
 *   减重：RER(目标体重) × 1.0
 *   增重：维持需求 × 1.10
 */
export function resolvePlanEnergy(input: {
  direction: WeightGoalDirection;
  targetWeightKg: number;
  maintenanceKcal: number;
}): number {
  if (input.direction === WeightGoalDirection.LOSS) {
    return Math.round(calculateRerForWeight(input.targetWeightKg) * LOSS_START_RER_FACTOR);
  }
  return Math.round(input.maintenanceKcal * GAIN_START_FACTOR);
}

/** 安全边界：减重卡下限、增重卡上限，另一侧一律不得超过维持量 */
export function resolvePlanSafeguards(input: {
  direction: WeightGoalDirection;
  targetWeightKg: number;
  maintenanceKcal: number;
}): { floorKcal: number; ceilingKcal: number } {
  if (input.direction === WeightGoalDirection.LOSS) {
    return {
      floorKcal: Math.round(
        calculateRerForWeight(input.targetWeightKg) * LOSS_FLOOR_RER_FACTOR,
      ),
      // 减重期间绝不超过维持量 —— 超了就不是减重了
      ceilingKcal: Math.round(input.maintenanceKcal),
    };
  }
  return {
    // 增重期间绝不低于维持量
    floorKcal: Math.round(input.maintenanceKcal),
    ceilingKcal: Math.round(input.maintenanceKcal * GAIN_CEILING_FACTOR),
  };
}

/**
 * 预计达标日。
 *
 * 按体重**每周等比变化**推算（W(t) = W0 × (1 ± r)^t），
 * 所以用对数解而不是线性除法 —— 越接近目标，每周掉的绝对值越少，
 * 线性估算会系统性偏乐观。
 */
export function resolveEstimatedGoalDate(input: {
  currentWeightKg: number;
  targetWeightKg: number;
  targetRatePercentPerWeek: number;
  startDate: Date;
}): Date | null {
  const { currentWeightKg, targetWeightKg, targetRatePercentPerWeek, startDate } = input;

  if (
    !Number.isFinite(currentWeightKg) ||
    !Number.isFinite(targetWeightKg) ||
    currentWeightKg <= 0 ||
    targetWeightKg <= 0 ||
    targetWeightKg === currentWeightKg
  ) {
    return null;
  }

  const rate = Math.abs(targetRatePercentPerWeek) / 100;
  if (!Number.isFinite(rate) || rate <= 0 || rate >= 1) {
    return null;
  }

  const weeklyRatio = targetWeightKg < currentWeightKg ? 1 - rate : 1 + rate;
  const weeks =
    Math.log(targetWeightKg / currentWeightKg) / Math.log(weeklyRatio);

  if (!Number.isFinite(weeks) || weeks <= 0) {
    return null;
  }
  // 给个上限，避免速率极小时算出几十年后
  if (weeks > 520) {
    return null;
  }

  return addDays(startDate, Math.round(weeks * 7));
}

// ==================== 自动校正 ====================

/**
 * 实测速率（%/周）。
 *
 * **按体重变化方向带符号：掉重为负、增重为正** —— 与顾客看到的口径一致。
 * 间隔为 0 或体重非法时返回 null（宁可不动，也不要按脏数据调热量）。
 */
export function calculateRatePercentPerWeek(input: {
  previousWeightKg: number;
  currentWeightKg: number;
  elapsedDays: number;
}): number | null {
  const { previousWeightKg, currentWeightKg, elapsedDays } = input;

  if (
    !Number.isFinite(previousWeightKg) ||
    !Number.isFinite(currentWeightKg) ||
    previousWeightKg <= 0 ||
    !Number.isFinite(elapsedDays) ||
    elapsedDays <= 0
  ) {
    return null;
  }

  const weeks = elapsedDays / 7;
  return round(((currentWeightKg - previousWeightKg) / previousWeightKg / weeks) * 100, 2);
}

/** 把带符号速率换算成「朝目标推进的速率」（正数 = 在往目标走） */
export function resolveProgressRate(
  direction: WeightGoalDirection,
  signedRatePercentPerWeek: number,
): number {
  return direction === WeightGoalDirection.LOSS
    ? -signedRatePercentPerWeek
    : signedRatePercentPerWeek;
}

export type CorrectionAction =
  /** 在目标区间内，保持 */
  | 'HOLD'
  /** 推进太慢 → 力度加一档（减重降能量 / 增重升能量） */
  | 'MORE_AGGRESSIVE'
  /** 推进太快 → 力度退一档（朝维持量靠） */
  | 'LESS_AGGRESSIVE'
  /** 想加力度但已撞到安全边界 → 不再调整 */
  | 'BLOCKED';

export interface CorrectionResult {
  action: CorrectionAction;
  nextKcal: number;
  /** 需要写进调整历史的原因；HOLD 时为 null */
  reason: WeightGoalAdjustmentReason | null;
  note: string;
}

/**
 * 自动校正（触点 4 / 设计文档第四节）。
 *
 * 每次顾客称重后调用。三条规则：
 *   推进慢于 0.5%/周 → 加力度一档（15%）
 *   在 0.5-2%/周 区间 → 保持，复查间隔放宽
 *   快于 2%/周       → 退力度一档（10%），减太快会掉肌肉
 *
 * 撞到安全边界就不再调整，返回 BLOCKED（写一条 FLOOR_REACHED 历史，让后台看得到）。
 */
export function resolveCorrection(input: {
  direction: WeightGoalDirection;
  progressRatePercentPerWeek: number;
  currentKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  maxSafeRatePercentPerWeek?: number;
}): CorrectionResult {
  const {
    direction,
    progressRatePercentPerWeek: rate,
    currentKcal,
    floorKcal,
    ceilingKcal,
  } = input;
  const maxRate =
    typeof input.maxSafeRatePercentPerWeek === 'number' &&
    Number.isFinite(input.maxSafeRatePercentPerWeek) &&
    input.maxSafeRatePercentPerWeek > TARGET_RATE_MIN_PERCENT_PER_WEEK
      ? input.maxSafeRatePercentPerWeek
      : TARGET_RATE_MAX_PERCENT_PER_WEEK;

  const isLoss = direction === WeightGoalDirection.LOSS;

  if (
    !Number.isFinite(rate) ||
    (rate >= TARGET_RATE_MIN_PERCENT_PER_WEEK && rate <= maxRate)
  ) {
    return {
      action: 'HOLD',
      nextKcal: currentKcal,
      reason: null,
      note: Number.isFinite(rate)
        ? `推进速率 ${round(rate, 2)}%/周，在目标区间内，保持当前能量`
        : '缺少有效的速率数据，保持当前能量',
    };
  }

  if (rate < TARGET_RATE_MIN_PERCENT_PER_WEEK) {
    // 加力度：减重降能量、增重升能量
    if (isLoss && currentKcal <= floorKcal) {
      return {
        action: 'BLOCKED',
        nextKcal: currentKcal,
        reason: WeightGoalAdjustmentReason.FLOOR_REACHED,
        note: '已到安全下限，不再继续下调；建议由营养师评估',
      };
    }
    if (!isLoss && currentKcal >= ceilingKcal) {
      return {
        action: 'BLOCKED',
        nextKcal: currentKcal,
        reason: WeightGoalAdjustmentReason.FLOOR_REACHED,
        note: '已到安全上限，不再继续上调；建议先排查是否有其他原因',
      };
    }

    const raw = isLoss
      ? currentKcal * (1 - SLOW_ADJUST_RATIO)
      : currentKcal * (1 + SLOW_ADJUST_RATIO);
    const nextKcal = isLoss
      ? Math.max(Math.round(raw), floorKcal)
      : Math.min(Math.round(raw), ceilingKcal);

    return {
      action: 'MORE_AGGRESSIVE',
      nextKcal,
      reason: WeightGoalAdjustmentReason.RATE_TOO_SLOW,
      note: `推进速率仅 ${round(rate, 2)}%/周，低于 ${TARGET_RATE_MIN_PERCENT_PER_WEEK}%/周，力度加一档`,
    };
  }

  // 快于上限 → 退力度（朝维持量靠）
  const raw = isLoss
    ? currentKcal * (1 + FAST_ADJUST_RATIO)
    : currentKcal * (1 - FAST_ADJUST_RATIO);
  const nextKcal = isLoss
    ? Math.min(Math.round(raw), ceilingKcal)
    : Math.max(Math.round(raw), floorKcal);

  return {
    action: 'LESS_AGGRESSIVE',
    nextKcal,
    reason: WeightGoalAdjustmentReason.RATE_TOO_FAST,
    note: isLoss
      ? `推进速率 ${round(rate, 2)}%/周，快于 ${maxRate}%/周，力度退一档（减太快会掉肌肉）`
      : `推进速率 ${round(rate, 2)}%/周，快于 ${maxRate}%/周，力度退一档（增太快容易过多长脂）`,
  };
}

// ==================== 手动调整 ====================

export interface ManualTargetChangeResult {
  /** 落库用的目标体重（已按方向做合理性收敛） */
  targetWeightKg: number;
  kcal: number;
  floorKcal: number;
  ceilingKcal: number;
  /** 需要提示顾客的话（不拦截） */
  notes: string[];
}

/**
 * 顾客手动改目标体重（触点「调整计划」）。
 *
 * **完全自由可调，不做「只能更温和」的限制**（老板决定：系统算出的目标体重
 * 本身有不确定性，权限交还顾客）。安全由能量下限与自动校正负责。
 *
 * 唯一保留的是三道护栏：
 *   1. 偏离系统建议 >30% → 提示一次（不拦）
 *   2. 能量下限/上限照旧夹紧
 *   3. 自动校正继续跑（掉太快会被拉回来）
 */
export function applyManualTargetWeight(input: {
  direction: WeightGoalDirection;
  newTargetWeightKg: number;
  suggestedTargetWeightKg: number;
  currentWeightKg: number;
  maintenanceKcal: number;
}): ManualTargetChangeResult | null {
  const { direction, newTargetWeightKg, suggestedTargetWeightKg, currentWeightKg, maintenanceKcal } =
    input;

  if (!Number.isFinite(newTargetWeightKg) || newTargetWeightKg <= 0) {
    return null;
  }

  const notes: string[] = [];
  const targetWeightKg = round(newTargetWeightKg, 2);

  if (
    Number.isFinite(suggestedTargetWeightKg) &&
    suggestedTargetWeightKg > 0 &&
    Number.isFinite(currentWeightKg) &&
    currentWeightKg > 0
  ) {
    const diff = Math.abs(targetWeightKg - currentWeightKg) / currentWeightKg;
    if (diff > TARGET_DEVIATION_WARN_RATIO) {
      notes.push('这个目标与当前体重相差超过 30%，偏离较大，建议确认后再继续');
    }
    if (diff < MIN_GOAL_CHANGE_RATIO) {
      notes.push('这个目标与当前体重只差不到 5%，变化太小、难以有效监测');
    }

    /**
     * 与**系统建议的目标**对比（2026-10-04 补）。
     * 上面两条比的都是"当前体重"，比不出"跟系统建议的方向不一致"。
     */
    const suggestedDiff =
      Math.abs(targetWeightKg - suggestedTargetWeightKg) /
      suggestedTargetWeightKg;
    if (suggestedDiff > SUGGESTED_TARGET_WARN_RATIO) {
      notes.push(
        `系统按它现在的体形建议目标是 ${round(suggestedTargetWeightKg, 1)}kg，` +
          `你填的是 ${targetWeightKg}kg，相差较多，建议确认一下`,
      );
    }
  }

  const safeguards = resolvePlanSafeguards({
    direction,
    targetWeightKg,
    maintenanceKcal,
  });

  // 改目标后能量按同一口径重算，再夹进安全区间
  const raw = resolvePlanEnergy({ direction, targetWeightKg, maintenanceKcal });
  const kcal = Math.min(
    Math.max(raw, safeguards.floorKcal),
    safeguards.ceilingKcal,
  );

  return {
    targetWeightKg,
    kcal,
    floorKcal: safeguards.floorKcal,
    ceilingKcal: safeguards.ceilingKcal,
    notes,
  };
}

// ==================== 状态流转 ====================

/** 是否已达标：减重到目标及以下 / 增重到目标及以上 */
export function isGoalReached(input: {
  direction: WeightGoalDirection;
  currentWeightKg: number;
  targetWeightKg: number;
}): boolean {
  const { direction, currentWeightKg, targetWeightKg } = input;
  if (!Number.isFinite(currentWeightKg) || !Number.isFinite(targetWeightKg)) {
    return false;
  }
  return direction === WeightGoalDirection.LOSS
    ? currentWeightKg <= targetWeightKg
    : currentWeightKg >= targetWeightKg;
}

/** 连续 7 周未称重但尚未满 8 周 → 发送一次停更提醒 */
export function shouldWarnPrePause(input: {
  lastWeighInDate: Date | null | undefined;
  prePauseWarnedAt: Date | null | undefined;
  asOf?: Date;
}): boolean {
  if (input.prePauseWarnedAt instanceof Date) {
    return false;
  }
  const asOf = input.asOf ?? new Date();
  const last = input.lastWeighInDate;
  if (!(last instanceof Date) || Number.isNaN(last.getTime())) {
    return false;
  }
  const weeks = (asOf.getTime() - last.getTime()) / (MS_PER_DAY * 7);
  return weeks >= INACTIVITY_WARNING_WEEKS && weeks < INACTIVITY_PAUSE_WEEKS;
}

export function resolveWeighInCycleDays(
  status: string,
  planMode?: string | null,
): number {
  if (planMode === 'PUPPY_BODY_CONDITION') {
    return PUPPY_BCS_REVIEW_CYCLE_DAYS;
  }
  return status === 'MAINTENANCE'
    ? MAINTENANCE_WEIGHIN_CYCLE_DAYS
    : ACTIVE_WEIGHIN_CYCLE_DAYS;
}

/**
 * 达标转维持期的热量口径（2026-12-10 第 8.7 条修复）：
 *   · 减重达标：按当前热量上浮 10%（AAHA），且不超过安全上限
 *   · 增重达标：回落至新体重的正常维持热量（不能在增重高热量基础上再 +10%）
 */
export function resolveGoalReachedMaintenanceKcal(input: {
  direction: WeightGoalDirection;
  currentKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  targetWeightMaintenanceKcal?: number | null;
}): number {
  if (input.direction === WeightGoalDirection.GAIN) {
    if (
      typeof input.targetWeightMaintenanceKcal === 'number' &&
      Number.isFinite(input.targetWeightMaintenanceKcal) &&
      input.targetWeightMaintenanceKcal > 0
    ) {
      return Math.round(input.targetWeightMaintenanceKcal);
    }
    return Math.round(input.floorKcal);
  }
  const ceiling = Math.max(
    input.ceilingKcal,
    typeof input.targetWeightMaintenanceKcal === 'number' &&
      Number.isFinite(input.targetWeightMaintenanceKcal)
      ? Math.round(input.targetWeightMaintenanceKcal)
      : input.ceilingKcal,
  );
  return Math.min(Math.round(input.currentKcal * MAINTENANCE_UPLIFT_FACTOR), ceiling);
}

export type WeighInAssessmentType =
  | 'first_record'
  | 'cooldown'
  | 'acute_drop_alert'
  | 'good'
  | 'loss_slow'
  | 'loss_fast'
  | 'gain_slow'
  | 'gain_fast'
  | 'limit_reached'
  | 'goal_reached'
  | 'maintenance_undershoot'
  | 'maintenance_rebound';

export interface WeighInOutcome {
  assessmentType: WeighInAssessmentType;
  tag: string;
  title: string;
  summary: string;
  currentKcal: number;
  suggestedKcal: number;
  suggestedStatus: 'ACTIVE' | 'MAINTENANCE';
  reason: WeightGoalAdjustmentReason | null;
  ratePercentPerWeek: number | null;
  requiresDecision: boolean;
  onTrack: boolean;
}

/** 称重后生成评估结论与待确认建议（第 8.4 / 8.7 条，绝不静默改动当前热量） */
export function evaluateWeighInOutcome(input: {
  direction: WeightGoalDirection;
  status: 'ACTIVE' | 'MAINTENANCE';
  currentKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  targetWeightKg: number;
  weightKg: number;
  ratePercentPerWeek: number | null;
  targetWeightMaintenanceKcal: number;
  maxSafeRatePercentPerWeek?: number;
  inCooldownWindow?: boolean;
  acuteDropPercent?: number | null;
}): WeighInOutcome {
  const {
    direction,
    status,
    currentKcal,
    floorKcal,
    ceilingKcal,
    targetWeightKg,
    weightKg,
    ratePercentPerWeek: rate,
    targetWeightMaintenanceKcal,
    maxSafeRatePercentPerWeek,
    inCooldownWindow,
    acuteDropPercent,
  } = input;
  const isLoss = direction === WeightGoalDirection.LOSS;

  if (
    typeof acuteDropPercent === 'number' &&
    Number.isFinite(acuteDropPercent) &&
    acuteDropPercent >= ACUTE_DROP_ALERT_PERCENT
  ) {
    return {
      assessmentType: 'acute_drop_alert',
      tag: '短期体重下降较多',
      title: '短期体重下降较多',
      summary: `近几天体重下降约 ${round(acuteDropPercent, 1)}%，请留意近期是否有腹泻、呕吐或食欲变差，必要时咨询兽医。`,
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: status,
      reason: null,
      ratePercentPerWeek: rate,
      requiresDecision: false,
      onTrack: false,
    };
  }

  if (inCooldownWindow && status === 'ACTIVE') {
    return {
      assessmentType: 'cooldown',
      tag: '已记录 · 7 天适应观察中',
      title: '已记录本次体重',
      summary: '距开始或上次调整热量未满 7 天，保持当前饭量观察即可。',
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: 'ACTIVE',
      reason: null,
      ratePercentPerWeek: null,
      requiresDecision: false,
      onTrack: true,
    };
  }

  if (
    status === 'ACTIVE' &&
    isGoalReached({ direction, currentWeightKg: weightKg, targetWeightKg })
  ) {
    const suggestedKcal = resolveGoalReachedMaintenanceKcal({
      direction,
      currentKcal,
      floorKcal,
      ceilingKcal,
      targetWeightMaintenanceKcal,
    });
    return {
      assessmentType: 'goal_reached',
      tag: isLoss ? '已达目标体重，建议转入维持期' : '已达目标体重，建议回落至正常维持热量',
      title: '已达成目标体重',
      summary: isLoss
        ? `当前体重 ${round(weightKg, 2)} kg 已达到目标，建议将每日热量温和上调至 ${suggestedKcal} kcal/天，开启 3 个月维持巩固期。`
        : `当前体重 ${round(weightKg, 2)} kg 已达到目标，建议回落至新体重的正常维持热量 ${suggestedKcal} kcal/天，开启 3 个月维持期。`,
      currentKcal,
      suggestedKcal,
      suggestedStatus: 'MAINTENANCE',
      reason: WeightGoalAdjustmentReason.GOAL_REACHED,
      ratePercentPerWeek: rate,
      requiresDecision: true,
      onTrack: true,
    };
  }

  if (status === 'MAINTENANCE') {
    if (isLoss && rate !== null && rate < -0.1) {
      const upper = Math.max(ceilingKcal, Math.round(targetWeightMaintenanceKcal * 1.15));
      const suggestedKcal = Math.min(Math.round(currentKcal * MAINTENANCE_UPLIFT_FACTOR), upper);
      return {
        assessmentType: 'maintenance_undershoot',
        tag: '维持期体重仍在下降',
        title: '维持期仍在掉重',
        summary: `已达标进入维持期，但近期体重仍在轻度下降，建议每日热量上调至 ${suggestedKcal} kcal/天，避免过度消瘦或掉肌肉。`,
        currentKcal,
        suggestedKcal,
        suggestedStatus: 'MAINTENANCE',
        reason: WeightGoalAdjustmentReason.MAINTENANCE_UNDERSHOOT,
        ratePercentPerWeek: rate,
        requiresDecision: suggestedKcal !== currentKcal,
        onTrack: true,
      };
    }

    const isRebound =
      (isLoss && ((rate !== null && rate > 0.35) || weightKg > targetWeightKg * 1.03)) ||
      (!isLoss && rate !== null && rate < -0.35);
    if (isRebound) {
      const suggestedKcal = isLoss
        ? Math.max(Math.round(currentKcal * 0.9), floorKcal)
        : Math.min(
            Math.round(currentKcal * MAINTENANCE_UPLIFT_FACTOR),
            Math.max(ceilingKcal, Math.round(targetWeightMaintenanceKcal * 1.2)),
          );
      return {
        assessmentType: 'maintenance_rebound',
        tag: isLoss ? '维持期体重略有回升' : '维持期体重略有回落',
        title: isLoss ? '注意防止体重反弹' : '注意稳住已增体重',
        summary: isLoss
          ? `维持期内体重较目标略有回升，建议每日热量温和下调至 ${suggestedKcal} kcal/天，稳住当前体型。`
          : `维持期内体重出现回落，建议将每日热量回升至 ${suggestedKcal} kcal/天，巩固增重效果。`,
        currentKcal,
        suggestedKcal,
        suggestedStatus: 'MAINTENANCE',
        reason: WeightGoalAdjustmentReason.MAINTENANCE_REBOUND,
        ratePercentPerWeek: rate,
        requiresDecision: suggestedKcal !== currentKcal,
        onTrack: false,
      };
    }

    return {
      assessmentType: 'good',
      tag: '维持体重稳定',
      title: '维持状态平稳',
      summary: '当前体重稳定保持在目标范围附近，继续按现热量喂食即可。',
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: 'MAINTENANCE',
      reason: null,
      ratePercentPerWeek: rate,
      requiresDecision: false,
      onTrack: true,
    };
  }

  if (rate === null) {
    return {
      assessmentType: 'first_record',
      tag: '已记录当前体重',
      title: '已记录本次体重',
      summary: '再多记一条不同日期的体重，就能帮你判断最近减重/增重节奏是否合适。',
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: 'ACTIVE',
      reason: null,
      ratePercentPerWeek: null,
      requiresDecision: false,
      onTrack: true,
    };
  }

  const progress = resolveProgressRate(direction, rate);
  const correction = resolveCorrection({
    direction,
    progressRatePercentPerWeek: progress,
    currentKcal,
    floorKcal,
    ceilingKcal,
    maxSafeRatePercentPerWeek,
  });

  if (correction.action === 'HOLD') {
    return {
      assessmentType: 'good',
      tag: isLoss ? '体重下降节奏理想' : '体重上升节奏理想',
      title: isLoss ? '减重节奏理想' : '增重节奏理想',
      summary: `近期每周变化约 ${round(Math.abs(rate), 1)}%，正好落在理想区间内，保持当前 ${currentKcal} kcal/天 继续喂食即可。`,
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: 'ACTIVE',
      reason: null,
      ratePercentPerWeek: rate,
      requiresDecision: false,
      onTrack: true,
    };
  }

  if (correction.action === 'BLOCKED') {
    return {
      assessmentType: 'limit_reached',
      tag: isLoss ? '体重下降偏慢（已近安全下限）' : '体重上升偏慢（已达安全上限）',
      title: '已触及安全热量边界',
      summary: isLoss
        ? `当前热量已在安全下限 ${floorKcal} kcal/天 附近，暂不继续下调，建议检查是否额外喂了零食。`
        : `当前热量已到安全上限 ${ceilingKcal} kcal/天，暂不继续上调，建议关注消化吸收状况。`,
      currentKcal,
      suggestedKcal: currentKcal,
      suggestedStatus: 'ACTIVE',
      reason: WeightGoalAdjustmentReason.FLOOR_REACHED,
      ratePercentPerWeek: rate,
      requiresDecision: false,
      onTrack: false,
    };
  }

  if (correction.action === 'MORE_AGGRESSIVE') {
    return {
      assessmentType: isLoss ? 'loss_slow' : 'gain_slow',
      tag: isLoss ? '体重下降偏慢' : '体重上升偏慢',
      title: isLoss ? '最近减得偏慢，是否下调热量？' : '最近长得偏慢，是否加一点热量？',
      summary: isLoss
        ? `近期下降节奏偏缓，系统建议把每日热量从 ${currentKcal} 调至 ${correction.nextKcal} kcal/天；你也可以自选档位或先保持原值。`
        : `近期增重节奏偏缓，系统建议把每日热量从 ${currentKcal} 调至 ${correction.nextKcal} kcal/天；你也可以自选档位或先保持原值。`,
      currentKcal,
      suggestedKcal: correction.nextKcal,
      suggestedStatus: 'ACTIVE',
      reason: correction.reason,
      ratePercentPerWeek: rate,
      requiresDecision: correction.nextKcal !== currentKcal,
      onTrack: false,
    };
  }

  return {
    assessmentType: isLoss ? 'loss_fast' : 'gain_fast',
    tag: isLoss ? '体重下降偏快' : '体重上升偏快',
    title: isLoss ? '减得有些快，是否回调一点热量？' : '增重有些快，是否回调一点热量？',
    summary: isLoss
      ? `近期下降偏快，掉太快容易消耗肌肉，系统建议将每日热量回调至 ${correction.nextKcal} kcal/天。`
      : `近期增重速度偏快，容易过多长脂肪，系统建议将每日热量回调至 ${correction.nextKcal} kcal/天。`,
    currentKcal,
    suggestedKcal: correction.nextKcal,
    suggestedStatus: 'ACTIVE',
    reason: correction.reason,
    ratePercentPerWeek: rate,
    requiresDecision: correction.nextKcal !== currentKcal,
    onTrack: false,
  };
}

/** 连续 8 周没称重 → 该转暂停了 */
export function shouldPauseForInactivity(input: {
  lastWeighInDate: Date | null | undefined;
  asOf?: Date;
}): boolean {
  const asOf = input.asOf ?? new Date();
  const last = input.lastWeighInDate;
  if (!(last instanceof Date) || Number.isNaN(last.getTime())) {
    return false;
  }
  const weeks = (asOf.getTime() - last.getTime()) / (MS_PER_DAY * 7);
  return weeks >= INACTIVITY_PAUSE_WEEKS;
}

/** 维持期满 3 个月 → 自动结束 */
export function shouldCompleteMaintenance(input: {
  maintenanceStartedAt: Date | null | undefined;
  asOf?: Date;
}): boolean {
  const asOf = input.asOf ?? new Date();
  const startedAt = input.maintenanceStartedAt;
  if (!(startedAt instanceof Date) || Number.isNaN(startedAt.getTime())) {
    return false;
  }
  const days = (asOf.getTime() - startedAt.getTime()) / MS_PER_DAY;
  return days >= MAINTENANCE_DURATION_MONTHS * 30.4375;
}

/** 下次复查日 = 今天 + 复查间隔（在目标区间内时放宽） */
export function resolveNextReviewDate(input: {
  from: Date;
  /** 速率是否在目标区间内 */
  onTrack: boolean;
}): Date {
  const weeks = input.onTrack
    ? REVIEW_INTERVAL_ON_TRACK_WEEKS
    : REVIEW_INTERVAL_WEEKS;
  return addDays(input.from, Math.round(weeks * 7));
}

// ==================== 增重前的站内排查（B1-8） ====================

export interface WeightGainScreeningQuestion {
  key: string;
  title: string;
  /** 选「是」是否构成危险信号 */
  isDangerSignal: boolean;
}

/**
 * 增重前的 5 个问题。
 *
 * 前 3 项任一为「是」→ 提示就医，**不进入增重方案**（兽医提醒白名单第 1 类：疑似疾病信号）。
 * 后 2 项只是背景信息，不影响是否放行。
 */
export const WEIGHT_GAIN_SCREENING_QUESTIONS: WeightGainScreeningQuestion[] = [
  { key: 'losing_weight', title: '最近体重是否还在持续下降？', isDangerSignal: true },
  { key: 'poor_appetite', title: '食欲是否明显变差？', isDangerSignal: true },
  { key: 'vomiting_diarrhea', title: '最近有没有呕吐或腹泻？', isDangerSignal: true },
  { key: 'dewormed_on_schedule', title: '驱虫是否按时做了？', isDangerSignal: false },
  { key: 'changed_food', title: '最近是否换过狗粮？', isDangerSignal: false },
];

export interface WeightGainScreeningResult {
  /** 是否出现危险信号（出现就不该进增重方案，先就医） */
  needsVet: boolean;
  /** 命中的危险信号问题（给顾客看的原文） */
  dangerReasons: string[];
}

export function evaluateWeightGainScreening(
  answers: Record<string, boolean | undefined>,
): WeightGainScreeningResult {
  const dangerReasons = WEIGHT_GAIN_SCREENING_QUESTIONS.filter(
    (q) => q.isDangerSignal && answers?.[q.key] === true,
  ).map((q) => q.title);

  return { needsVet: dangerReasons.length > 0, dangerReasons };
}

// ==================== 减重前 3 题临床快筛（V3.0 阶段一） ====================

export interface WeightLossScreeningQuestion {
  key: string;
  title: string;
  isDangerSignal: boolean;
}

export const WEIGHT_LOSS_SCREENING_QUESTIONS: WeightLossScreeningQuestion[] = [
  {
    key: 'sudden_bloating',
    title: '食量没增却突然发胖，或肚子单独鼓胀？',
    isDangerSignal: true,
  },
  {
    key: 'lethargy_hairloss',
    title: '伴随明显嗜睡、怕冷或身体对称掉毛？',
    isDangerSignal: true,
  },
  {
    key: 'chronic_condition',
    title: '有正在管理的关节、心脏或胰腺慢性问题？',
    isDangerSignal: false,
  },
];

export interface WeightLossScreeningResult {
  needsVet: boolean;
  dangerReasons: string[];
  hasChronicCondition: boolean;
}

export function evaluateWeightLossScreening(
  answers: Record<string, boolean | undefined>,
): WeightLossScreeningResult {
  const dangerReasons = WEIGHT_LOSS_SCREENING_QUESTIONS.filter(
    (q) => q.isDangerSignal && answers?.[q.key] === true,
  ).map((q) => q.title);
  return {
    needsVet: dangerReasons.length > 0,
    dangerReasons,
    hasChronicCondition: answers?.chronic_condition === true,
  };
}

// ==================== 目标方向校验、7 天观察窗锚点与体态复评 ====================

export function validateTargetWeightDirection(
  direction: WeightGoalDirection,
  currentWeightKg: number,
  targetWeightKg: number,
): string | null {
  if (!Number.isFinite(currentWeightKg) || currentWeightKg <= 0) {
    return '当前体重数据无效';
  }
  if (!Number.isFinite(targetWeightKg) || targetWeightKg <= 0) {
    return '请填写有效的目标体重';
  }
  if (direction === WeightGoalDirection.LOSS && targetWeightKg >= currentWeightKg) {
    return `减重目标体重需低于当前体重（${round(currentWeightKg, 1)} kg）`;
  }
  if (direction === WeightGoalDirection.GAIN && targetWeightKg <= currentWeightKg) {
    return `增重目标体重需高于当前体重（${round(currentWeightKg, 1)} kg）`;
  }
  return null;
}

export function findObservationWindowAnchorRecord(input: {
  records: ReadonlyArray<{ recordDate: Date; weightKg: number }>;
  currentRecordDate: Date;
  minCutoffDate?: Date | null;
  minDays?: number;
}): { recordDate: Date; weightKg: number; elapsedDays: number } | null {
  const minDays = input.minDays ?? RATE_OBSERVATION_MIN_DAYS;
  const currentMs = input.currentRecordDate.getTime();
  const cutoffMs =
    input.minCutoffDate instanceof Date && !Number.isNaN(input.minCutoffDate.getTime())
      ? input.minCutoffDate.getTime()
      : null;

  let best: { recordDate: Date; weightKg: number; elapsedDays: number } | null = null;
  for (const rec of input.records) {
    const recMs = rec.recordDate.getTime();
    if (recMs >= currentMs) continue;
    if (cutoffMs !== null && recMs < cutoffMs) continue;
    const elapsedDays = (currentMs - recMs) / MS_PER_DAY;
    if (elapsedDays < minDays) continue;
    // 取离本次最近、且已满足至少 minDays（7天）的锚点
    if (!best || elapsedDays < best.elapsedDays) {
      best = { recordDate: rec.recordDate, weightKg: rec.weightKg, elapsedDays };
    }
  }
  return best;
}

export function shouldSuggestBcsRecheck(
  startWeightKg: number,
  currentWeightKg: number,
  lastBcsWeightKg?: number | null,
): boolean {
  const baseline =
    typeof lastBcsWeightKg === 'number' && lastBcsWeightKg > 0
      ? lastBcsWeightKg
      : startWeightKg;
  if (!Number.isFinite(baseline) || baseline <= 0 || !Number.isFinite(currentWeightKg)) {
    return false;
  }
  return Math.abs(currentWeightKg - baseline) / baseline >= BCS_RECHECK_CHANGE_RATIO;
}
