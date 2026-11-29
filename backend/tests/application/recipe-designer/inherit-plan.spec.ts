import {
  buildInheritedPlan,
  keepInheritedMarker,
  planConstraintsFingerprint,
  toInheritablePlanView,
  type ConfirmedPlanSource,
} from '../../../src/application/recipe-designer/agent/inherit-plan';

const source: ConfirmedPlanSource = {
  draftId: 'draft-first',
  name: '均衡营养 | 红薯鸡肉',
  confirmedAt: '2026-11-29T06:30:00.000Z',
  plan: {
    summary: '低活动量成犬维持',
    rationale: '核心判断：维持期控能量。',
    constraints: [
      {
        key: 'sodium',
        label: '钠',
        min: null,
        max: 0.3,
        unit: 'PERCENT_DM',
        basis: '心脏友好',
        source: 'FEDIAF 2025',
        hard: true,
      },
    ],
    nonNutrient: [
      {
        key: 'allergy',
        label: '忌口',
        value: '无鸡肉过敏',
        hard: true,
      },
    ],
  },
};

describe('inherit-plan', () => {
  it('没有本份方案时，用来源的两组约束生成一份方案', () => {
    const plan = buildInheritedPlan({ source });
    expect(plan.summary).toContain('均衡营养 | 红薯鸡肉');
    expect(plan.summary).toContain('沿用');
    expect(plan.rationale).toBeUndefined();
    expect(plan.constraints).toHaveLength(1);
    expect(plan.constraints[0]).toMatchObject({ key: 'sodium', max: 0.3 });
    expect(plan.nonNutrient).toHaveLength(1);
    expect(plan.inheritedFrom).toMatchObject({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
      confirmedAt: '2026-11-29T06:30:00.000Z',
    });
    expect(plan.inheritedFrom?.fingerprint).toHaveLength(12);
  });

  it('本份已有方案时，保留摘要/理由/备注，只换两组约束', () => {
    const plan = buildInheritedPlan({
      source,
      existing: {
        summary: '本份换鱼，口感更软',
        rationale: '核心判断：换白身鱼降低致敏风险。',
        notes: '备注一句话',
        constraints: [
          {
            key: 'fat',
            label: '脂肪',
            min: 8,
            max: 12,
            unit: 'PERCENT_DM',
            basis: '本份自拟',
            source: 'FEDIAF 2025',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
    });
    expect(plan.summary).toBe('本份换鱼，口感更软');
    expect(plan.rationale).toContain('白身鱼');
    expect(plan.notes).toBe('备注一句话');
    expect(plan.constraints.map((item) => item.key)).toEqual(['sodium']);
    expect(plan.nonNutrient.map((item) => item.key)).toEqual(['allergy']);
    expect(plan.inheritedFrom?.draftId).toBe('draft-first');
  });

  it('约束是深拷贝：改来源不会改到已生成的方案', () => {
    const plan = buildInheritedPlan({ source });
    source.plan.constraints[0].max = 99;
    source.plan.nonNutrient[0].value = '改过了';
    expect(plan.constraints[0].max).toBe(0.3);
    expect(plan.nonNutrient[0].value).toBe('无鸡肉过敏');
  });

  it('给界面用的视图只带计数，不带整份方案', () => {
    const view = toInheritablePlanView(source);
    expect(view).toEqual({
      draftId: 'draft-first',
      name: '均衡营养 | 红薯鸡肉',
      confirmedAt: '2026-11-29T06:30:00.000Z',
      constraintCount: 1,
      nonNutrientCount: 1,
      fingerprint: expect.stringMatching(/^[0-9a-f]{12}$/),
    });
    expect(view).not.toHaveProperty('plan');
  });
});

describe('keepInheritedMarker', () => {
  const previous = buildInheritedPlan({ source });

  it('只改摘要/理由时，沿用标记保留', () => {
    const next = keepInheritedMarker({
      previous,
      next: { ...previous, summary: '换了个说法', rationale: '只改理由' },
    });
    expect(next.inheritedFrom?.draftId).toBe('draft-first');
    expect(next.summary).toBe('换了个说法');
  });

  it('约束改了就不再标“沿用”', () => {
    const next = keepInheritedMarker({
      previous,
      next: {
        ...previous,
        constraints: [
          { ...previous.constraints[0], max: 0.5 },
        ],
      },
    });
    expect(next.inheritedFrom).toBeUndefined();
  });

  it('键序不同但内容相同：保留标记，指纹也一致', () => {
    // Postgres JSONB 读回是短键在前；归一化后的对象是插入序。
    const dbOrdered = buildInheritedPlan({
      source: {
        ...source,
        plan: {
          summary: 's',
          constraints: [
            {
              key: 'sodium',
              max: 0.3,
              min: null,
              unit: 'PERCENT_DM',
              hard: true,
              label: '钠',
              basis: '心脏友好',
              source: 'FEDIAF 2025',
            },
          ],
          nonNutrient: [
            { key: 'allergy', value: '无鸡肉过敏', hard: true, label: '忌口' },
          ],
        } as any,
      },
    });
    const normalizedOrder = {
      ...dbOrdered,
      constraints: [
        {
          label: '钠',
          key: 'sodium',
          min: null,
          max: 0.3,
          unit: 'PERCENT_DM',
          basis: '心脏友好',
          source: 'FEDIAF 2025',
          hard: true,
        },
      ],
      nonNutrient: [
        { label: '忌口', key: 'allergy', value: '无鸡肉过敏', hard: true },
      ],
    } as any;

    expect(planConstraintsFingerprint(normalizedOrder)).toBe(
      planConstraintsFingerprint(dbOrdered),
    );
    const merged = keepInheritedMarker({
      previous: dbOrdered,
      next: normalizedOrder,
    });
    expect(merged.inheritedFrom?.draftId).toBe('draft-first');
  });

  it('本来就没有标记时不会凭空加上', () => {
    const next = keepInheritedMarker({
      previous: { ...previous, inheritedFrom: undefined },
      next: { ...previous, inheritedFrom: undefined },
    });
    expect(next.inheritedFrom).toBeUndefined();
  });
});
