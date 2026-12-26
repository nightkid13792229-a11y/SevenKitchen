/**
 * 体重管理计划 · 请求 DTO（阶段 B + 协同改版）
 */

export type WeightGoalIntensityKey = 'STANDARD' | 'GENTLE' | 'GENTLER' | 'CUSTOM';

export interface CreateWeightGoalPlanDto {
  /** 方向（理想体况 BCS 4-5 的狗狗可直接自选减重/增重计划，第 8.1 条） */
  direction?: 'LOSS' | 'GAIN';
  /** 目标体重（公斤）。不传则用系统建议值。 */
  targetWeightKg?: number;
  /**
   * 力度档位：STANDARD / GENTLE / GENTLER / CUSTOM。
   * 只影响起步能量，不传按 STANDARD。
   */
  intensity?: WeightGoalIntensityKey;
  /** 是否立即开启全站热量覆盖（总开关）。默认 true；false 时建完为待执行。 */
  isApplied?: boolean;
  /** 增重前 5 题排查或减重前 3 题安全快筛答案 */
  screening?: Record<string, boolean>;
}

export interface PauseWeightGoalPlanDto {
  reason?: string;
}

export interface PuppyBcsReviewDto {
  bcsScore: number;
}

export interface UpdateWeightGoalTargetDto {
  /** 新的目标体重（公斤）。完全自由可调，只提示不拦截。 */
  targetWeightKg: number;
}

export interface UpdateWeightGoalIntensityDto {
  /** 新的力度档位（第 8.3 条起允许安全区间内三档自由切换）。 */
  intensity: WeightGoalIntensityKey;
}

export interface UpdateWeightGoalAppliedDto {
  /** 总开关：true = 覆盖全站喂食热量；false = 暂停覆盖（回落原维持热量）。 */
  applied: boolean;
}

export interface UpdateWeightGoalKcalDto {
  /** 档位选择 */
  intensity?: WeightGoalIntensityKey;
  /** 按当前热量的百分比微调（如 -5 / +5） */
  stepDeltaPct?: number;
  /** 直接设置目标每日热量（会在 [floorKcal, ceilingKcal] 内安全钳位） */
  targetKcal?: number;
}

export interface ResolveWeighInDecisionDto {
  /** ACCEPT = 采用系统建议；KEEP = 保持原热量；FINETUNE = 自选档位或微调 */
  decision: 'ACCEPT' | 'KEEP' | 'FINETUNE';
  intensity?: WeightGoalIntensityKey;
  stepDeltaPct?: number;
  targetKcal?: number;
}

export interface UpdateWeightGoalReminderDto {
  enabled: boolean;
  /** 每日发送提醒的整点小时（北京时间 0-23） */
  hour?: number;
}

export interface RecordWeightReminderSubscribeDto {
  accepted: boolean;
}

export interface EndWeightGoalPlanDto {
  /** 结束原因（可选，仅作记录） */
  reason?: string;
}
