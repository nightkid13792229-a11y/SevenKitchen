import {
  PROPOSE_SELECTION_TOOL,
  REVISE_PLAN_TOOL,
  normalizePlan,
  normalizeSelection,
  summarizePlan,
} from '../../../src/application/recipe-designer/agent/propose-plan';

const plan = {
  summary: '低脂维持，控钠',
  rationale: '胰腺炎优先控脂；心脏病进一步限钠。',
  mealsPerDay: 3,
  constraints: [
    {
      key: 'fat',
      label: '脂肪',
      min: 7,
      max: 10,
      unit: 'PERCENT_DM',
      basis: '胰腺炎恢复期',
      source: 'SACN5',
      hard: true,
    },
  ],
  nonNutrient: [
    { key: 'moisture', label: '含水量', value: '≥70', unit: '%', hard: false },
  ],
};

describe('propose_plan normalization', () => {
  it('normalizes a valid plan and keeps constraints as given', () => {
    const normalized = normalizePlan(plan);
    expect(normalized.constraints).toHaveLength(1);
    expect(normalized.constraints[0]).toMatchObject({
      key: 'fat',
      min: 7,
      max: 10,
    });
    expect(summarizePlan(normalized)).toContain('方案待确认');
  });

  it('keeps null bounds without rejecting the plan', () => {
    const normalized = normalizePlan({
      ...plan,
      constraints: [{ ...plan.constraints[0], min: null, max: null }],
    });
    expect(normalized.constraints[0].min).toBeNull();
    expect(normalized.constraints[0].max).toBeNull();
  });

  it('accepts a plan with no numeric constraints', () => {
    const normalized = normalizePlan({ ...plan, constraints: [] });
    expect(normalized.constraints).toEqual([]);
  });

  it('rejects a constraint whose min is greater than max', () => {
    expect(() =>
      normalizePlan({
        ...plan,
        constraints: [{ ...plan.constraints[0], min: 20, max: 10 }],
      }),
    ).toThrow('下限不能大于上限');
  });

  it('rejects PERCENT_DM with mg/ug/IU or trace mineral keys and tells model to use PER_KG_DM', () => {
    expect(() =>
      normalizePlan({
        summary: '皮肤护理',
        constraints: [
          {
            key: 'zinc',
            label: '锌',
            min: 100,
            max: 200,
            unit: 'PERCENT_DM',
            nutrientUnit: 'mg',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).toThrow(/PER_KG_DM/);

    expect(() =>
      normalizePlan({
        summary: '维生素E',
        constraints: [
          {
            key: 'vitamin_e',
            label: '维生素E',
            min: 400,
            max: null,
            unit: 'PERCENT_DM',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).toThrow(/PER_KG_DM/);

    // Taurine (amino acid in g/100g DM = % DM) is allowed when nutrientUnit is g/unspecified,
    // while mg unit still triggers PER_KG_DM rejection.
    expect(() =>
      normalizePlan({
        summary: '扩张型心肌病护心方案',
        constraints: [
          {
            key: 'taurine',
            label: '牛磺酸',
            min: 0.1,
            max: null,
            unit: 'PERCENT_DM',
            nutrientUnit: 'g',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).not.toThrow();

    expect(() =>
      normalizePlan({
        summary: '牛磺酸错单位',
        constraints: [
          {
            key: 'taurine',
            label: '牛磺酸',
            min: 1000,
            max: null,
            unit: 'PERCENT_DM',
            nutrientUnit: 'mg',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).toThrow(/PER_KG_DM/);
  });

  it('accepts PER_KG_DM for trace minerals and rejects duplicate canonical nutrient keys', () => {
    const normalized = normalizePlan({
      summary: '皮肤护理',
      constraints: [
        {
          key: 'zinc',
          label: '锌',
          min: 100,
          max: 200,
          unit: 'PER_KG_DM',
          nutrientUnit: 'mg',
          source: 'SACN5',
          hard: true,
        },
      ],
    });
    expect(normalized.constraints[0].unit).toBe('PER_KG_DM');

    expect(() =>
      normalizePlan({
        summary: '重复营养素',
        constraints: [
          {
            key: 'linoleicAcid',
            label: '亚油酸',
            min: 1.5,
            max: null,
            unit: 'PERCENT_DM',
            source: 'SACN5',
            hard: true,
          },
          {
            key: 'linoleic_acid',
            label: '亚油酸',
            min: 2.0,
            max: null,
            unit: 'PERCENT_DM',
            source: 'SACN5',
            hard: true,
          },
        ],
      }),
    ).toThrow(/重复/);
  });
});

describe('propose_selection normalization', () => {
  it('accepts one item per category without a diversity count check', () => {
    const normalized = normalizeSelection({
      summary: '用户确认清单',
      confirmed: true,
      items: [
        {
          kind: 'FOOD',
          name: '燕麦片',
          foodCategory: '谷类及制品',
          reason: '用户确认',
        },
        {
          kind: 'FOOD',
          name: '苹果',
          foodCategory: '水果类及制品',
          reason: '用户确认',
        },
      ],
    });
    expect(normalized.items).toHaveLength(2);
    expect(normalized.confirmed).toBe(true);
  });

  it('does not reject supplements or unknown categories at the schema layer', () => {
    const normalized = normalizeSelection({
      summary: 'x',
      items: [
        {
          kind: 'SUPPLEMENT',
          name: '鱼油',
          foodCategory: '油脂类',
          reason: 'x',
        },
      ],
    });
    expect(normalized.items[0].kind).toBe('SUPPLEMENT');
    expect(normalized.items[0].foodCategory).toBe('油脂类');
  });

  it('accepts an empty selection list', () => {
    const normalized = normalizeSelection({ summary: '没有合适食材' });
    expect(normalized.items).toEqual([]);
  });

  it('ignores legacy skippedCategories instead of keeping a coverage list', () => {
    const normalized = normalizeSelection({
      summary: 'x',
      items: [
        {
          kind: 'FOOD',
          name: '猪里脊',
          foodCategory: '畜肉类及制品',
          reason: 'x',
        },
      ],
      skippedCategories: [{ category: '自定义分类', reason: '不适用' }],
    });
    expect('skippedCategories' in normalized).toBe(false);
  });

  it('修订说明不再让选材阶段调用 reopen_selection', () => {
    const description = REVISE_PLAN_TOOL.function.description ?? '';
    expect(description).not.toContain('用户同意后用 reopen_selection');
    expect(description).toContain('选材阶段不要调用 reopen_selection');
  });

  it('选材工具不再要求 CFCT 分类或跳过类别', () => {
    const schema = PROPOSE_SELECTION_TOOL.function.parameters as any;
    expect(schema.properties).not.toHaveProperty('skippedCategories');
    expect(schema.properties.items.items.properties).not.toHaveProperty(
      'foodCategory',
    );
  });
});
