/**
 * 生产锅次的原料用量计算 · 单元测试
 *
 * 这是**唯一一处**回答"这一锅用掉多少原料"的地方，算错就会：
 *   · 原料库存扣多/扣少（账实不符）
 *   · 与车间界面显示的数字对不上（员工会怀疑系统）
 *
 * 所以下面把三种原料的口径逐条钉死：
 *   食材   = 净产出 × 损耗率 × 配比%
 *   补剂   = 按营养素目标定量（**以生料下锅总重为基数、不乘补剂损耗率**），没有目标时回退配比
 *   算不出的原料要**明确报出来**，不能静默丢掉
 */
import { calculateProductionUsage } from '../../../src/application/production/production-ingredient-usage';

/** 一份最小可用的配方快照 */
function buildSnapshot(items: any[], lossRate = 1.07) {
  return {
    id: 'recipe-1',
    name: '测试食谱',
    production_loss_rate: lossRate,
    items,
  };
}

function foodItem(overrides: Record<string, any> = {}) {
  return {
    ingredient_id: 'ing-chicken',
    name: '鸡胸',
    ingredient_type: 'FOOD',
    ratio: 60,
    ...overrides,
  };
}

function supplementItem(overrides: Record<string, any> = {}) {
  return {
    ingredient_id: 'ing-calcium',
    name: '碳酸钙粉',
    ingredient_type: 'SUPPLEMENT',
    ratio: 0,
    unit_display_label: 'g',
    properties: { production_loss_rate: 1.02 },
    supplement_targets: [
      { fieldPath: 'minerals.calcium', label: '钙', targetValuePerKg: 1250, unit: 'mg' },
    ],
    // 与真实数据同形状：meta.rawBasisType 说明"每 100g 含多少"，数值直接挂在字段上
    nutrition_profile_snapshot: {
      meta: { rawBasisType: 'PER_100_G' },
      minerals: { calcium: 40000 },
    },
    ...overrides,
  };
}

describe('原料用量 · 食材', () => {
  it('食材按「净产出 × 损耗率 × 配比%」算（与车间界面、成本核算一致）', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([foodItem({ ratio: 60 })]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    // 1000g × 1.07 = 1070g 投料毛重；× 60% = 642g
    expect(result.foodInputWeightG).toBeCloseTo(1070, 4);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].requiredAmount).toBeCloseTo(642, 4);
    expect(result.items[0].unit).toBe('g');
    expect(result.items[0].calculation).toContain('投料毛重');
  });

  it('快照里存的配比过期时，按克数推导（2026-10-28 事故回归）', () => {
    // 存的配比是按旧总重 385.2g 写的（猪里脊 22.07%），实际食材合计 308.4g。
    // 若直接乘 22.07%，1050g 那锅只会投 243g；按克数推导应是 303.9g。
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot(
        [
          foodItem({
            ingredient_id: 'ing-pork',
            name: '猪里脊',
            ratio: 22.07,
            example_weight: 85,
          }),
          foodItem({
            ingredient_id: 'ing-rice',
            name: '糙米',
            ratio: 23.36,
            example_weight: 90,
          }),
          foodItem({
            ingredient_id: 'ing-veg',
            name: '蔬菜',
            ratio: 34.64,
            example_weight: 133.4,
          }),
        ],
        1.05,
      ),
      totalProductionG: 1050,
      supplementLossRate: 1.02,
    });

    const pork = result.items.find((item) => item.ingredientId === 'ing-pork');
    expect(pork?.requiredAmount).toBeCloseTo(
      (1050 * 1.05 * 85) / 308.4,
      3,
    );
    expect(pork?.calculation).toContain('克数占比');
  });

  it('没有克数的老快照退回存着的配比', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([foodItem({ ratio: 60 })]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    expect(result.items[0].requiredAmount).toBeCloseTo(642, 4);
    expect(result.items[0].calculation).toContain('配比');
  });

  it('少了损耗率这一步就会少扣 7% —— 用一条反向断言守住它', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([foodItem({ ratio: 100 })]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    // 正确是 1070，不是 1000
    expect(result.items[0].requiredAmount).toBeCloseTo(1070, 4);
    expect(result.items[0].requiredAmount).not.toBeCloseTo(1000, 1);
  });

  it('配方快照没写损耗率时用 1.07 兜底', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: { items: [foodItem({ ratio: 100 })] },
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });
    expect(result.lossRate).toBe(1.07);
    expect(result.items[0].requiredAmount).toBeCloseTo(1070, 4);
  });

  it('没有配比的原料要报出来，而不是静默按 0 处理', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([foodItem({ ratio: 0 })]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    expect(result.items).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toContain('配比');
  });
});

describe('原料用量 · 补剂（按营养素目标定量 · 2026-12-24 确认口径）', () => {
  it('以本锅生料下锅总重为基数，且不乘补剂自身损耗率', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([supplementItem()]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    expect(result.items).toHaveLength(1);
    const item = result.items[0];
    // 生料下锅总重 1000g × 1.07 = 1070g；每 kg 目标 1250mg ÷ 浓度 400mg/g = 3.125g/kg × 1.07kg = 3.34375g（不乘 1.02 补剂损耗）
    expect(item.requiredAmount).toBeCloseTo(3.3438, 4);
    expect(item.type).toBe('SUPPLEMENT');
    expect(item.calculation).toContain('生料下锅总重');
    expect(item.calculation).toContain('不含补剂损耗余量');
    expect(result.skipped).toHaveLength(0);
  });

  it('补剂自己设了损耗率也不进入车间实际投料量', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([
        supplementItem({ properties: { production_loss_rate: 1.15 } }),
      ]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });
    expect(result.items[0].requiredAmount).toBeCloseTo(3.3438, 4);
  });

  it('全局补剂损耗率变动不影响车间实际投料量', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([supplementItem({ properties: {} })]),
      totalProductionG: 1000,
      supplementLossRate: 1.5,
    });
    expect(result.items[0].requiredAmount).toBeCloseTo(3.3438, 4);
  });

  it('既没有营养素目标也没有配比时，明确报出来（这正是原先抛错的地方）', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([
        supplementItem({ supplement_targets: [], ratio: 0 }),
      ]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    expect(result.items).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toContain('营养素目标');
  });

  it('浓度缺失导致算不出来时，回退到配比（按生料下锅总重、不乘补剂损耗）', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([
        supplementItem({
          // 有目标但快照里没有浓度
          nutrition_profile_snapshot: null,
          ratio: 1,
          properties: { production_loss_rate: 1.2 },
        }),
      ]),
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });

    expect(result.items).toHaveLength(1);
    // 1000 × 1.07 × 1% = 10.7（不乘 1.2 补剂损耗）
    expect(result.items[0].requiredAmount).toBeCloseTo(10.7, 4);
    expect(result.items[0].calculation).toContain('按配比');
    expect(result.items[0].calculation).toContain('生料下锅总重');
  });

  it('PER_SERVING + 按克管理（base_unit=G）时，按每份克重换算并强制以 g 展示，避免印成勺/粒', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot(
        [
          supplementItem({
            base_unit: 'G',
            unit_display_label: '勺',
            nutrition_profile_snapshot: {
              meta: { rawBasisType: 'PER_SERVING', servingWeightG: 5 },
              minerals: { calcium: 500 }, // 500mg/份 = 100mg/g
            },
            supplement_targets: [
              {
                fieldPath: 'minerals.calcium',
                label: '钙',
                targetValuePerKg: 1000,
                unit: 'mg',
              },
            ],
          }),
        ],
        1.05,
      ),
      totalProductionG: 1000,
    });

    expect(result.items).toHaveLength(1);
    // 1050g / 1000 * 1000mg / (100mg/g) = 10.5g
    expect(result.items[0].requiredAmount).toBeCloseTo(10.5, 4);
    expect(result.items[0].unit).toBe('g');
  });
});

describe('原料用量 · 整体', () => {
  it('一锅多料时逐样返回，且每样都大于 0（实体层要求）', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: buildSnapshot([
        foodItem({ ingredient_id: 'a', name: '鸡胸', ratio: 50 }),
        foodItem({ ingredient_id: 'b', name: '牛腩', ratio: 30 }),
        foodItem({ ingredient_id: 'c', name: '南瓜', ratio: 20 }),
        supplementItem(),
      ]),
      totalProductionG: 500,
      supplementLossRate: 1.02,
    });

    expect(result.items).toHaveLength(4);
    expect(result.items.every((item) => item.requiredAmount > 0)).toBe(true);
    // 500 × 1.07 × 50% = 267.5
    expect(result.items[0].requiredAmount).toBeCloseTo(267.5, 4);
  });

  it('配方快照为空时不抛错，返回空结果交给调用方判断', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: { items: [] },
      totalProductionG: 1000,
      supplementLossRate: 1.02,
    });
    expect(result.items).toHaveLength(0);
    expect(result.skipped).toHaveLength(0);
  });

  it('驼峰命名的 ingredientType=SUPPLEMENT 不计入纯食材分母，避免稀释食材配比', () => {
    const result = calculateProductionUsage({
      recipeSnapshot: {
        production_loss_rate: 1.0,
        items: [
          {
            ingredientId: 'food-1',
            name: '鸡胸肉',
            ingredientType: 'FOOD',
            exampleWeight: 500,
            ratio: 50,
          },
          {
            ingredientId: 'food-2',
            name: '南瓜',
            ingredientType: 'FOOD',
            exampleWeight: 500,
            ratio: 50,
          },
          {
            ingredientId: 'supp-1',
            name: '鱼油',
            ingredientType: 'SUPPLEMENT',
            exampleWeight: 200, // 若被错算进食材分母，鸡胸肉会从 50% 被稀释到 41.67%
            ratio: 2,
          },
        ],
      },
      totalProductionG: 1000,
    });

    const chicken = result.items.find((i) => i.ingredientId === 'food-1');
    const pumpkin = result.items.find((i) => i.ingredientId === 'food-2');
    expect(chicken?.requiredAmount).toBeCloseTo(500, 3);
    expect(pumpkin?.requiredAmount).toBeCloseTo(500, 3);
  });
});
