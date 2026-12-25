import { describe, expect, it } from 'vitest';
import {
  applyServerResyncToRows,
  canProceedMultiOrder,
  isQuoteResponseCurrent,
  parseCustomInputNumber,
  parseUniqueRecipeIds,
  recomputeMultiOrderRow,
  type MultiOrderRowLike,
} from './multi-order-state';

function makeRow(overrides: Partial<MultiOrderRowLike> = {}): MultiOrderRowLike {
  return {
    baseRecipeId: 'rec-base-1',
    recipeId: 'rec-1',
    energyDensityKcalPerKg: 1200,
    mode: 'cycle',
    cycleDays: 7,
    customPackageSpecG: 150,
    customPackageCount: 10,
    dailyIntakeG: 300,
    packageSpecG: 150,
    packageCount: 14,
    quantityG: 2100,
    ...overrides,
  };
}

describe('multi-order-state · 换狗并发竞态、自定义分装保护与参数解析', () => {
  it('parseUniqueRecipeIds 对重复和空白 recipeIds 去重并保持原序', () => {
    expect(parseUniqueRecipeIds('rec-a, rec-b,rec-a, ,rec-c%201')).toEqual([
      'rec-a',
      'rec-b',
      'rec-c 1',
    ]);
    expect(parseUniqueRecipeIds('')).toEqual([]);
  });

  it('canProceedMultiOrder 在换狗加载中、未匹配当前狗、报价中或防重入锁定期间均禁止结算', () => {
    const valid = {
      loadingRecipes: false,
      quoting: false,
      proceedingCheckout: false,
      selectedDogId: 'dog-B',
      recipesMatchedDogId: 'dog-B',
      snapshotId: 'snap-B',
      minOrderMet: true,
    };
    expect(canProceedMultiOrder(valid)).toBe(true);
    // 狗 A 切到狗 B：食谱还在拉，即使旧快照仍在也不得放行
    expect(canProceedMultiOrder({ ...valid, loadingRecipes: true })).toBe(false);
    expect(
      canProceedMultiOrder({ ...valid, recipesMatchedDogId: 'dog-A' }),
    ).toBe(false);
    // 报价中或双击结算锁住期间不得放行
    expect(canProceedMultiOrder({ ...valid, quoting: true })).toBe(false);
    expect(
      canProceedMultiOrder({ ...valid, proceedingCheckout: true }),
    ).toBe(false);
    // 未达起订量或无快照不得放行
    expect(canProceedMultiOrder({ ...valid, minOrderMet: false })).toBe(false);
    expect(canProceedMultiOrder({ ...valid, snapshotId: null })).toBe(false);
  });

  it('isQuoteResponseCurrent 拦截过期的并发报价响应（含换狗与快速切档）', () => {
    expect(
      isQuoteResponseCurrent({
        responseToken: 2,
        latestToken: 2,
        requestDogId: 'dog-B',
        currentDogId: 'dog-B',
      }),
    ).toBe(true);
    // 狗 A 报价后发先至/晚到：token 落后或 dogId 不一致，必须丢弃
    expect(
      isQuoteResponseCurrent({
        responseToken: 1,
        latestToken: 2,
        requestDogId: 'dog-A',
        currentDogId: 'dog-B',
      }),
    ).toBe(false);
    expect(
      isQuoteResponseCurrent({
        responseToken: 2,
        latestToken: 2,
        requestDogId: 'dog-A',
        currentDogId: 'dog-B',
      }),
    ).toBe(false);
  });

  it('recomputeMultiOrderRow 保护自定义分装行不被重算覆盖，并对小型犬按天数行守住 30g 下限', () => {
    const customRow = makeRow({
      mode: 'custom',
      customPackageSpecG: 180,
      customPackageCount: 8,
      packageSpecG: 180,
      packageCount: 8,
      quantityG: 1440,
    });
    const nextCustom = recomputeMultiOrderRow(customRow, 600, 2);
    expect(nextCustom.packageSpecG).toBe(180);
    expect(nextCustom.packageCount).toBe(8);
    expect(nextCustom.quantityG).toBe(1440);
    expect(nextCustom.dailyIntakeG).toBe(500);

    // 极小型犬每日 60g 分 3 餐，单袋下限保持 30g
    const tinyCycleRow = makeRow({ mode: 'cycle', cycleDays: 7 });
    const nextTiny = recomputeMultiOrderRow(tinyCycleRow, 60, 3);
    expect(nextTiny.packageSpecG).toBe(30);
    expect(nextTiny.packageCount).toBe(21);
    expect(nextTiny.quantityG).toBe(630);
  });

  it('applyServerResyncToRows 跳过自定义分装行，仅同步按天数行且保留 30g 下限', () => {
    const customRow = makeRow({
      recipeId: 'rec-custom',
      mode: 'custom',
      customPackageSpecG: 200,
      customPackageCount: 6,
      packageSpecG: 200,
      packageCount: 6,
      quantityG: 1200,
    });
    const cycleRow = makeRow({
      recipeId: 'rec-cycle',
      mode: 'cycle',
      cycleDays: 15,
      packageSpecG: 150,
      packageCount: 30,
      quantityG: 4500,
    });

    const res = applyServerResyncToRows(
      [customRow, cycleRow],
      [
        { recipeId: 'rec-custom', dailyIntakeG: 260 },
        { recipeId: 'rec-cycle', dailyIntakeG: 70 },
      ],
      3,
    );

    expect(res.needsResync).toBe(true);
    // 自定义行只更新参考日食量，规格和总重丝毫不动
    expect(customRow.dailyIntakeG).toBe(260);
    expect(customRow.packageSpecG).toBe(200);
    expect(customRow.packageCount).toBe(6);
    expect(customRow.quantityG).toBe(1200);
    // 小型犬按天数行（70 / 3 = 23 -> 30g 下限）
    expect(cycleRow.dailyIntakeG).toBe(70);
    expect(cycleRow.packageSpecG).toBe(30);
    expect(cycleRow.packageCount).toBe(45);
    expect(cycleRow.quantityG).toBe(1350);
  });

  it('parseCustomInputNumber 正确解析用户输入并做边界约束', () => {
    expect(parseCustomInputNumber('220', 150, 50, 600)).toBe(220);
    expect(parseCustomInputNumber('10', 150, 50, 600)).toBe(50);
    expect(parseCustomInputNumber('999', 150, 50, 600)).toBe(600);
    expect(parseCustomInputNumber('', 150, 50, 600)).toBe(150);
    expect(parseCustomInputNumber('abc', 150, 50, 600)).toBe(150);
  });
});
