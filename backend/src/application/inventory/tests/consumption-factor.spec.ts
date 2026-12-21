import {
  evaluateConsumptionFactorCalibration,
  shouldEnableNetOrderingAfterCalibration,
} from '../../../domain/inventory/consumption-factor';

describe('consumption-factor domain rules', () => {
  it('learns pumpkin peeling loss (~1.20) automatically when within ±30%', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.0,
      periodRecipeUsageG: 1000,
      periodDeductedG: 1000,
      stocktakeDeltaG: -200,
    });

    expect(res.status).toBe('AUTO_APPLIED');
    expect(res.periodActualUsageG).toBe(1200);
    expect(res.observedFactor).toBe(1.2);
    expect(res.appliedFactor).toBe(1.2);
  });

  it('caps a +26% automatic change at +20% per stocktake', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.0,
      periodRecipeUsageG: 1000,
      periodDeductedG: 1000,
      stocktakeDeltaG: -260,
    });

    expect(res.status).toBe('AUTO_APPLIED');
    expect(res.observedFactor).toBe(1.26);
    expect(res.appliedFactor).toBe(1.2);
  });

  it('flags cooked-to-raw rice ratio (0.40, -60%) as PENDING_CONFIRM', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.0,
      periodRecipeUsageG: 1000,
      periodDeductedG: 1000,
      stocktakeDeltaG: 600,
    });

    expect(res.status).toBe('PENDING_CONFIRM');
    expect(res.periodActualUsageG).toBe(400);
    expect(res.observedFactor).toBe(0.4);
    expect(res.suggestedFactor).toBe(0.4);
    expect(res.appliedFactor).toBeNull();
  });

  it('remains stable once factor already matches actual usage', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.2,
      periodRecipeUsageG: 1000,
      periodDeductedG: 1200,
      stocktakeDeltaG: 0,
    });

    expect(res.status).toBe('AUTO_APPLIED');
    expect(res.observedFactor).toBe(1.2);
    expect(res.appliedFactor).toBe(1.2);
  });

  it('skips calibration when period recipe usage is below threshold', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.0,
      periodRecipeUsageG: 50,
      periodDeductedG: 50,
      stocktakeDeltaG: -20,
    });

    expect(res.status).toBe('SKIPPED_LOW_USAGE');
    expect(res.appliedFactor).toBeNull();
  });

  it('skips calibration when positive variance exceeds deducted usage', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'FOOD',
      baseUnit: 'G',
      currentFactor: 1.0,
      periodRecipeUsageG: 500,
      periodDeductedG: 500,
      stocktakeDeltaG: 600,
    });

    expect(res.status).toBe('SKIPPED_INVALID');
    expect(res.periodActualUsageG).toBe(-100);
    expect(res.appliedFactor).toBeNull();
  });

  it('skips packaging ingredients', () => {
    const res = evaluateConsumptionFactorCalibration({
      ingredientType: 'PACKAGING',
      baseUnit: 'PCS',
      currentFactor: 1.0,
      periodRecipeUsageG: 50,
      periodDeductedG: 50,
      stocktakeDeltaG: -5,
    });

    expect(res.status).toBe('SKIPPED_LOW_USAGE');
  });

  it('auto-enables net ordering only after 2 calibrations', () => {
    expect(shouldEnableNetOrderingAfterCalibration(false, 0)).toBe(false);
    expect(shouldEnableNetOrderingAfterCalibration(false, 1)).toBe(false);
    expect(shouldEnableNetOrderingAfterCalibration(false, 2)).toBe(true);
    expect(shouldEnableNetOrderingAfterCalibration(true, 0)).toBe(true);
  });
});
