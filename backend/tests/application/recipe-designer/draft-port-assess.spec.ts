import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';

describe('RecipeDraftPort · assess 缺口', () => {
  it('把评估的真实字段映射成模型能看懂的缺口', async () => {
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          isCompliant: false,
          totalEnergyKcal: 1681.58,
          summary: {
            compliant: 38,
            deficient: 1,
            excess: 0,
            missingData: 0,
          },
          groupedEntries: [
            {
              nutrientKey: 'phosphorus',
              label: '磷',
              status: 'DEFICIENT',
              unit: '%DM',
              currentValue: 0.18,
              minValue: 0.2,
              maxValue: 0.5,
            },
          ],
        },
        contentRevision: 35,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();

    expect(summary.gaps).toEqual([
      {
        key: 'phosphorus',
        label: '磷',
        status: 'DEFICIENT',
        value: 0.18,
        min: 0.2,
        max: 0.5,
        unit: '%DM',
        deficit: 0.020000000000000018,
        contributors: [],
      },
    ]);
  });
});


describe('RecipeDraftPort · assess 合规标志', () => {
  it('评估只返回 overallStatus 时也能映射成 isCompliant', async () => {
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'COMPLIANT',
          totalEnergyKcal: 1859.58,
          summary: {
            compliant: 39,
            deficient: 0,
            excess: 0,
            missingData: 0,
          },
          groupedEntries: [],
        },
        contentRevision: 44,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();
    expect(summary.isCompliant).toBe(true);
  });

  it('overallStatus 非 COMPLIANT 时为 false', async () => {
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'NON_COMPLIANT',
          totalEnergyKcal: 1859.58,
          summary: {
            compliant: 38,
            deficient: 1,
            excess: 0,
            missingData: 0,
          },
          groupedEntries: [],
        },
        contentRevision: 44,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();
    expect(summary.isCompliant).toBe(false);
  });
});


describe('RecipeDraftPort · 缺数据与补剂剂量', () => {
  it('全缺字段归到缺数据，碘给出还差多少和片数', async () => {
    const chlorideContributors = Array.from({ length: 11 }, (_, index) => ({
      itemId: `food-${index}`,
      itemName: `食物${index}`,
      amountUnit: 'g',
      ingredientType: 'FOOD',
      amount: 0,
      unit: 'g',
      missing: false,
      missingAsZero: true,
    }));
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'NON_COMPLIANT',
          totalEnergyKcal: 3515,
          summary: {
            compliant: 2,
            deficient: 2,
            excess: 0,
            missingData: 0,
          },
          groupedEntries: [
            {
              nutrientKey: 'chloride',
              label: '氯',
              status: 'DEFICIENT',
              unit: 'g',
              currentValue: 0,
              minValue: 0.38,
              maxValue: 5.87,
              missingAsZero: true,
              contributors: chlorideContributors,
            },
            {
              nutrientKey: 'iodine',
              label: '碘',
              status: 'DEFICIENT',
              unit: 'mg',
              currentValue: 0.064,
              minValue: 0.26,
              maxValue: 2.72,
              missingAsZero: true,
              contributors: [
                {
                  itemId: 'supp-1',
                  itemName: '碘钾片',
                  amountUnit: '片',
                  ingredientType: 'SUPPLEMENT',
                  amount: 0.225,
                  unit: 'mg',
                  missing: false,
                },
              ],
            },
          ],
        },
        contentRevision: 35,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();
    expect(summary.missingData).toEqual([
      {
        key: 'chloride',
        label: '氯',
        missingItemCount: 11,
        totalItemCount: 11,
        allMissing: true,
      },
    ]);
    expect(summary.gaps[0]).toMatchObject({
      key: 'iodine',
      deficit: 0.196,
      doseGuidance: '1片 ≈ 0.064mg/1000kcal；目标 0.26mg；约需增加 3.062片',
    });
  });

  it('按 contributor.weightG 归一化计算连续小数 doseGuidance（含 DEFICIENT 与 EXCESS）', async () => {
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'NON_COMPLIANT',
          totalEnergyKcal: 148,
          summary: { compliant: 36, deficient: 1, excess: 1, missingData: 0 },
          groupedEntries: [
            {
              nutrientKey: 'zinc',
              label: '锌',
              status: 'DEFICIENT',
              unit: 'mg',
              currentValue: 12,
              minValue: 18,
              maxValue: 50,
              contributors: [
                {
                  itemId: 's-zn',
                  itemName: '葡萄糖酸锌片',
                  weightG: 0.25,
                  amountUnit: '片',
                  ingredientType: 'SUPPLEMENT',
                  amount: 0.888, // 0.25片贡献0.888mg -> 1片=3.552mg -> 3.552/148*1000=24mg/1000kcal
                  unit: 'mg',
                  missing: false,
                },
              ],
            },
            {
              nutrientKey: 'calcium',
              label: '钙',
              status: 'EXCESS',
              unit: 'g',
              currentValue: 4.5,
              minValue: 1.25,
              maxValue: 4.0,
              contributors: [
                {
                  itemId: 's-ca',
                  itemName: '碳酸钙粉',
                  weightG: 2,
                  amountUnit: 'g',
                  ingredientType: 'SUPPLEMENT',
                  amount: 0.592, // 2g贡献0.592g -> 1g=0.296g -> 0.296/148*1000=2g/1000kcal
                  unit: 'g',
                  missing: false,
                },
              ],
            },
          ],
        },
        contentRevision: 50,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();
    const zincGap = summary.gaps.find((g) => g.key === 'zinc');
    const caGap = summary.gaps.find((g) => g.key === 'calcium');

    // 1片 = 24mg/1000kcal，差 6mg -> +0.25片 -> 调整后 0.5片（不能再四舍五入/Math.ceil）
    expect(zincGap?.doseGuidance).toContain('24.000mg/1000kcal');
    expect(zincGap?.doseGuidance).toContain('当前 0.25片');
    expect(zincGap?.doseGuidance).toContain('0.5片');
    expect(zincGap?.doseGuidance).toContain('增加 0.25片');

    // 1g = 2g/1000kcal，超 0.5g -> -0.25g -> 调整后 1.75g
    expect(caGap?.doseGuidance).toContain('2.000g/1000kcal');
    expect(caGap?.doseGuidance).toContain('当前 2g');
    expect(caGap?.doseGuidance).toContain('1.75g');
    expect(caGap?.doseGuidance).toContain('减少 0.25g');
  });

  it('calciumPhosphorusRatio 超标/不足时附带钙磷各自数值、Top3 来源与调钙补剂建议', async () => {
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'NON_COMPLIANT',
          totalEnergyKcal: 148,
          summary: { compliant: 38, deficient: 0, excess: 1, missingData: 0 },
          groupedEntries: [
            {
              nutrientKey: 'calcium',
              label: '钙',
              status: 'COMPLIANT',
              unit: 'g',
              currentValue: 6.3,
              minValue: 1.25,
              maxValue: 6.25,
              contributors: [
                {
                  itemId: 's-ca',
                  itemName: '碳酸钙粉',
                  weightG: 2.3,
                  amountUnit: 'g',
                  ingredientType: 'SUPPLEMENT',
                  amount: 0.9102,
                  unit: 'g',
                  missing: false,
                },
                {
                  itemId: 'f-chicken',
                  itemName: '鸡胸肉',
                  weightG: 40,
                  amountUnit: 'g',
                  ingredientType: 'FOOD',
                  amount: 0.004,
                  unit: 'g',
                  missing: false,
                },
              ],
            },
            {
              nutrientKey: 'phosphorus',
              label: '磷',
              status: 'COMPLIANT',
              unit: 'g',
              currentValue: 1.087,
              minValue: 1.0,
              maxValue: 4.0,
              contributors: [
                {
                  itemId: 'f-chicken',
                  itemName: '鸡胸肉',
                  weightG: 40,
                  amountUnit: 'g',
                  ingredientType: 'FOOD',
                  amount: 0.088,
                  unit: 'g',
                  missing: false,
                },
              ],
            },
            {
              nutrientKey: 'calciumPhosphorusRatio',
              label: '钙磷比',
              status: 'EXCESS',
              unit: ':1',
              currentValue: 5.8,
              minValue: 1.0,
              maxValue: 2.0,
              contributors: [],
            },
          ],
        },
        contentRevision: 67,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();
    const ratioGap = summary.gaps.find((g) => g.key === 'calciumPhosphorusRatio');

    expect(ratioGap?.ratioBreakdown).toMatchObject({
      calcium: {
        value: 6.3,
        min: 1.25,
        max: 6.25,
        unit: 'g',
      },
      phosphorus: {
        value: 1.087,
        min: 1.0,
        max: 4.0,
        unit: 'g',
      },
    });
    expect(ratioGap?.ratioBreakdown?.calcium.contributors[0]?.itemName).toBe('碳酸钙粉');
    expect(ratioGap?.ratioBreakdown?.phosphorus.contributors[0]?.itemName).toBe('鸡胸肉');
    expect(ratioGap?.doseGuidance).toContain('碳酸钙粉');
    expect(ratioGap?.doseGuidance).toContain('solve_supplements');
  });
});

describe('RecipeDraftPort · assess 缺口不再截断', () => {
  it('不足超过 12 项时也返回全部明细', async () => {
    const groupedEntries = Array.from({ length: 14 }, (_, index) => ({
      nutrientKey: `nutrient-${index}`,
      label: `营养${index}`,
      status: 'DEFICIENT',
      unit: 'mg',
      currentValue: index,
      minValue: 100 + index,
      maxValue: 200 + index,
    }));
    const designer = {
      assessDraftForAgent: jest.fn().mockResolvedValue({
        assessment: {
          overallStatus: 'NON_COMPLIANT',
          totalEnergyKcal: 500,
          summary: {
            compliant: 20,
            deficient: 14,
            excess: 0,
            missingData: 1,
          },
          groupedEntries,
        },
        contentRevision: 20,
        allergenWarnings: [],
      }),
    };
    const port = new RecipeDraftPort(
      designer as any,
      { userId: 'u1' } as any,
      'draft-1',
    );

    const summary = await port.assess();

    expect(summary.gaps).toHaveLength(14);
    expect(summary.gaps[13]?.key).toBe('nutrient-13');
  });
});
