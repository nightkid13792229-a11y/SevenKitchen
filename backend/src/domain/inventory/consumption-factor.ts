export const MIN_CONSUMPTION_FACTOR = 0.2;
export const MAX_CONSUMPTION_FACTOR = 3.0;
export const MAX_AUTO_STEP_RATIO = 0.2;
export const CONFIRM_THRESHOLD_RATIO = 0.3;
export const NET_ORDERING_CALIBRATION_THRESHOLD = 2;

export type FactorChangeStatus =
  | 'AUTO_APPLIED'
  | 'PENDING_CONFIRM'
  | 'CONFIRMED'
  | 'DISMISSED'
  | 'SKIPPED_LOW_USAGE'
  | 'SKIPPED_INVALID';

export interface ConsumptionFactorCalibrationInput {
  ingredientType: string;
  baseUnit: string;
  currentFactor: number;
  periodRecipeUsageG: number;
  periodDeductedG: number;
  stocktakeDeltaG: number;
}

export interface ConsumptionFactorCalibrationEvaluation {
  status:
    | 'AUTO_APPLIED'
    | 'PENDING_CONFIRM'
    | 'SKIPPED_LOW_USAGE'
    | 'SKIPPED_INVALID';
  periodRecipeUsageG: number;
  periodDeductedG: number;
  periodActualUsageG: number;
  previousFactor: number;
  observedFactor: number | null;
  suggestedFactor: number | null;
  appliedFactor: number | null;
  changeRatio: number | null;
  note: string;
}

const round = (value: number, decimals: number): number => {
  const scale = Math.pow(10, decimals);
  return Math.round((value + Number.EPSILON) * scale) / scale;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export function normalizeConsumptionFactor(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 1;
  }
  return round(clamp(num, MIN_CONSUMPTION_FACTOR, MAX_CONSUMPTION_FACTOR), 3);
}

export function minRecipeUsageForCalibration(
  ingredientType: string,
  baseUnit: string,
): number {
  const type = String(ingredientType || '').toUpperCase();
  if (type === 'PACKAGING') {
    return Number.POSITIVE_INFINITY;
  }
  if (type === 'SUPPLEMENT') {
    return 10;
  }
  const unit = String(baseUnit || 'G').toUpperCase();
  return unit === 'PCS' ? 3 : 100;
}

export function evaluateConsumptionFactorCalibration(
  input: ConsumptionFactorCalibrationInput,
): ConsumptionFactorCalibrationEvaluation {
  const previousFactor = normalizeConsumptionFactor(input.currentFactor);
  const periodRecipeUsageG = round(
    Math.max(Number(input.periodRecipeUsageG) || 0, 0),
    3,
  );
  const periodDeductedG = round(
    Math.max(Number(input.periodDeductedG) || 0, 0),
    3,
  );
  const stocktakeDeltaG = Number(input.stocktakeDeltaG) || 0;
  const periodActualUsageG = round(periodDeductedG - stocktakeDeltaG, 3);

  const minUsage = minRecipeUsageForCalibration(
    input.ingredientType,
    input.baseUnit,
  );
  if (
    !Number.isFinite(minUsage) ||
    periodRecipeUsageG < minUsage ||
    periodRecipeUsageG <= 0
  ) {
    return {
      status: 'SKIPPED_LOW_USAGE',
      periodRecipeUsageG,
      periodDeductedG,
      periodActualUsageG,
      previousFactor,
      observedFactor: null,
      suggestedFactor: null,
      appliedFactor: null,
      changeRatio: null,
      note:
        input.ingredientType === 'PACKAGING'
          ? '包材不参与配方实耗系数学习'
          : '本周期生产用量较少，暂不调整实耗系数',
    };
  }

  if (periodActualUsageG <= 0) {
    return {
      status: 'SKIPPED_INVALID',
      periodRecipeUsageG,
      periodDeductedG,
      periodActualUsageG,
      previousFactor,
      observedFactor: null,
      suggestedFactor: null,
      appliedFactor: null,
      changeRatio: null,
      note: '盘盈大于周期生产用量，可能存在漏录入库，已跳过自动校准',
    };
  }

  const observedFactor = round(periodActualUsageG / periodRecipeUsageG, 4);
  const clampedObserved = round(
    clamp(observedFactor, MIN_CONSUMPTION_FACTOR, MAX_CONSUMPTION_FACTOR),
    3,
  );
  const changeRatio = round(
    (observedFactor - previousFactor) / previousFactor,
    4,
  );
  const changePercent = Math.round(changeRatio * 100);
  const signedPercent = `${changePercent > 0 ? '+' : ''}${changePercent}%`;

  if (Math.abs(changeRatio) > CONFIRM_THRESHOLD_RATIO) {
    return {
      status: 'PENDING_CONFIRM',
      periodRecipeUsageG,
      periodDeductedG,
      periodActualUsageG,
      previousFactor,
      observedFactor,
      suggestedFactor: clampedObserved,
      appliedFactor: null,
      changeRatio,
      note: `实耗系数变动 ${signedPercent}（超过 ±30%），请确认是否校准为 ×${clampedObserved}`,
    };
  }

  const stepMin = Math.max(
    MIN_CONSUMPTION_FACTOR,
    previousFactor * (1 - MAX_AUTO_STEP_RATIO),
  );
  const stepMax = Math.min(
    MAX_CONSUMPTION_FACTOR,
    previousFactor * (1 + MAX_AUTO_STEP_RATIO),
  );
  const appliedFactor = round(clamp(clampedObserved, stepMin, stepMax), 3);
  const wasCapped = Math.abs(appliedFactor - clampedObserved) > 0.0005;

  return {
    status: 'AUTO_APPLIED',
    periodRecipeUsageG,
    periodDeductedG,
    periodActualUsageG,
    previousFactor,
    observedFactor,
    suggestedFactor: appliedFactor,
    appliedFactor,
    changeRatio,
    note: wasCapped
      ? `实耗系数已按 ±20% 限幅平滑校准为 ×${appliedFactor}（本次测算 ×${clampedObserved}）`
      : `实耗系数已自动校准为 ×${appliedFactor}（变动 ${signedPercent}）`,
  };
}

export function shouldEnableNetOrderingAfterCalibration(
  currentEnabled: boolean,
  nextCalibrationCount: number,
): boolean {
  return (
    Boolean(currentEnabled) ||
    nextCalibrationCount >= NET_ORDERING_CALIBRATION_THRESHOLD
  );
}
