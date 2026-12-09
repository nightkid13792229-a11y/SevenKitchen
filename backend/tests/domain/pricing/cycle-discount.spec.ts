import {
  formatCycleDiscountTag,
  resolveOrderCycleDiscount,
} from '../../../src/domain/pricing/cycle-discount';

describe('cycle-discount · 周期阶梯折扣领域规则与防篡改', () => {
  const globalConfig = {
    cycle15DiscountRate: 0.98,
    cycle30DiscountRate: 0.95,
    minOrderWeightG: 1000,
  };

  it('折扣率格式化为清晰中文标签', () => {
    expect(formatCycleDiscountTag(0.98)).toBe('98折');
    expect(formatCycleDiscountTag(0.95)).toBe('95折');
    expect(formatCycleDiscountTag(0.9)).toBe('9折');
    expect(formatCycleDiscountTag(1.0)).toBe('');
  });

  it('7天装不打折；标准15天/30天装应用对应折扣率', () => {
    expect(
      resolveOrderCycleDiscount({
        cycleDays: 7,
        quantityG: 1400,
        packageCount: 14,
        packageSpecG: 100,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 200,
        globalConfig,
      }),
    ).toEqual({ discountRate: 1.0, discountTag: '', eligible: false });

    expect(
      resolveOrderCycleDiscount({
        cycleDays: 15,
        quantityG: 3000,
        packageCount: 30,
        packageSpecG: 100,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 200,
        globalConfig,
      }),
    ).toEqual({ discountRate: 0.98, discountTag: '98折', eligible: true });

    expect(
      resolveOrderCycleDiscount({
        cycleDays: 30,
        quantityG: 6000,
        packageCount: 60,
        packageSpecG: 100,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 200,
        globalConfig,
      }),
    ).toEqual({ discountRate: 0.95, discountTag: '95折', eligible: true });
  });

  it('拦截伪造 cycleDays 的自定义分装 / 篡改克重，不给折扣', () => {
    // 1. 多规格自定义分装即使传 cycleDays=30 也不打折
    expect(
      resolveOrderCycleDiscount({
        cycleDays: 30,
        quantityG: 1400,
        packageCount: 10,
        packageSpecG: 100,
        packagePlan: [
          { packageSpecG: 100, packageCount: 6 },
          { packageSpecG: 200, packageCount: 4 },
        ],
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 200,
        globalConfig,
      }).discountRate,
    ).toBe(1.0);

    // 2. 伪造大犬 30 天只买 10 袋 100g 凑 1000g（袋数不对、单袋克重不对）
    expect(
      resolveOrderCycleDiscount({
        cycleDays: 30,
        quantityG: 1000,
        packageCount: 10,
        packageSpecG: 100,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 500,
        globalConfig,
      }).discountRate,
    ).toBe(1.0);

    // 3. 单袋克重被人为改小（如本应 250g/袋 被改成 30g/袋 × 60 袋）
    expect(
      resolveOrderCycleDiscount({
        cycleDays: 30,
        quantityG: 1800,
        packageCount: 60,
        packageSpecG: 30,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: 500,
        globalConfig,
      }).discountRate,
    ).toBe(1.0);

    // 4. 无法算出爱犬基准每日饭量时必须 fail-closed（不跳过克重核验直接打折）
    expect(
      resolveOrderCycleDiscount({
        cycleDays: 30,
        quantityG: 1800,
        packageCount: 60,
        packageSpecG: 30,
        expectedMealsPerDay: 2,
        expectedDailyIntakeG: null,
        globalConfig,
      }).discountRate,
    ).toBe(1.0);
  });
});
