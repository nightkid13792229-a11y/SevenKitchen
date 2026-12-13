import { buildDraftLaunchReadiness } from '../../../src/domain/recipe-designer/launch-readiness';

function baseOrderInput(overrides: Record<string, unknown> = {}) {
  return {
    draftId: 'draft-1',
    seriesId: 'series-1',
    designMode: 'ORDER',
    name: '三文鱼南瓜鲜食餐',
    dogName: '豆包',
    items: [
      {
        id: 'item-1',
        ingredientId: 'ing-1',
        name: '三文鱼',
        included: true,
        isSupplement: false,
        preparationRequired: true,
        preparationMethod: '去皮切丁',
      },
    ],
    productionStepCount: 4,
    assessment: {
      totalWeightG: 500,
      energyDensityKcalPerKg: 1400,
      dryMatterEnergyDensityKcalPerKg: 4100,
      overallStatus: 'COMPLIANT',
      deficientCount: 0,
      excessCount: 0,
      missingDataCount: 0,
      dataGaps: [],
    },
    reportAvailable: true,
    presentation: {
      coverImageUrl: 'https://cdn.example.com/cover.jpg',
      designRationale: '这是一段完整的定制设计思路。',
    },
    order: {
      orderId: 'SK20261207-001',
      orderQuantity: 1,
      customerDogId: 'dog-1',
    },
    ...overrides,
  };
}

describe('launch-readiness · 2026-12-07 门禁升级', () => {
  it('ORDER 模式拦截默认占位名（未命名 / XX定制 · 模板）', () => {
    const res1 = buildDraftLaunchReadiness(
      baseOrderInput({ name: '豆包定制 · 鲜肉模板' }),
    );
    expect(res1.ready).toBe(false);
    expect(res1.blockers.map((b) => b.code)).toContain('NAME_REQUIRED');

    const res2 = buildDraftLaunchReadiness(
      baseOrderInput({ name: '未命名草稿' }),
    );
    expect(res2.ready).toBe(false);
    expect(res2.blockers.map((b) => b.code)).toContain('NAME_REQUIRED');
  });

  it('ORDER 模式拦截超过 12 字的食谱名称', () => {
    const res = buildDraftLaunchReadiness(
      baseOrderInput({ name: '超级美味低敏三文鱼南瓜藜麦鲜食大餐' }),
    );
    expect(res.ready).toBe(false);
    expect(res.blockers.map((b) => b.code)).toContain('NAME_TOO_LONG');
  });

  it('ORDER 模式原料在收尾生成后变动过时，给出 WRAPUP_CONTENT_STALE 橙色提醒但不阻断', () => {
    const res = buildDraftLaunchReadiness(
      baseOrderInput({ wrapupContentStale: true }),
    );
    expect(res.ready).toBe(true);
    expect(res.warnings.map((w) => w.code)).toContain('WRAPUP_CONTENT_STALE');
  });

  it('ORDER 模式缺少设计思路保持提醒而不阻断', () => {
    const res = buildDraftLaunchReadiness(
      baseOrderInput({
        presentation: {
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          designRationale: '',
        },
      }),
    );
    expect(res.ready).toBe(true);
    expect(res.warnings.map((w) => w.code)).toContain('DESIGN_RATIONALE_MISSING');
  });

  it('ORDER 模式设计思路含激素/处方/抗生素/口服/注射时硬阻断；客观提及过敏原与胆泥淤积记录正常放行', () => {
    const blocked = buildDraftLaunchReadiness(
      baseOrderInput({
        presentation: {
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          designRationale:
            '结合犬只长期使用激素与处方粮背景，避免口服抗生素期间不适。',
        },
      }),
    );
    expect(blocked.ready).toBe(false);
    expect(blocked.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'DESIGN_RATIONALE_COMPLIANCE_VIOLATION',
          field: 'designRationale',
        }),
      ]),
    );

    const allowed = buildDraftLaunchReadiness(
      baseOrderInput({
        presentation: {
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          designRationale:
            '结合档案中爱犬对牛肉过敏且有胆泥淤积记录，本次避开牛肉并以低脂鸭胸肉与南瓜作为日常鲜食主料。',
        },
      }),
    );
    expect(allowed.ready).toBe(true);
    expect(allowed.blockers).toEqual([]);
  });

  it('ORDER 模式拦截含激素/处方/治疗等禁用表述的食谱名称与封面标题', () => {
    const blockedName = buildDraftLaunchReadiness(
      baseOrderInput({ name: '低脂处方鸡肉餐' }),
    );
    expect(blockedName.ready).toBe(false);
    expect(blockedName.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'COPY_COMPLIANCE_VIOLATION',
          field: 'name',
        }),
      ]),
    );

    const blockedSteroidName = buildDraftLaunchReadiness(
      baseOrderInput({ name: '激素期控脂鸭肉' }),
    );
    expect(blockedSteroidName.ready).toBe(false);
    expect(blockedSteroidName.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'COPY_COMPLIANCE_VIOLATION',
          field: 'name',
        }),
      ]),
    );

    const blockedCoverTitle = buildDraftLaunchReadiness(
      baseOrderInput({
        presentation: {
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          coverTitle: '治疗肠胃炎',
          designRationale: '这是一段完整的定制设计思路。',
        },
      }),
    );
    expect(blockedCoverTitle.ready).toBe(false);
    expect(blockedCoverTitle.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'COPY_COMPLIANCE_VIOLATION',
          field: 'coverTitle',
        }),
      ]),
    );
  });

  it('CATALOG 模式 name / sellingPoint / description / coverTitle 含激素/处方/抗生素/口服/注射时硬阻断', () => {
    const res = buildDraftLaunchReadiness({
      ...baseOrderInput({
        designMode: 'CATALOG',
        name: '处方鸡肉餐',
        presentation: {
          coverImageUrl: 'https://cdn.example.com/cover.jpg',
          coverTitle: '不含激素',
          sellingPoint: '减少口服抗生素负担',
          description: '无需注射即可日常调理。',
          targetHealthTags: ['DAILY'],
        },
      }),
      requirePresentation: true,
    });
    expect(res.ready).toBe(false);
    const complianceFields = res.blockers
      .filter((b) => b.code === 'COPY_COMPLIANCE_VIOLATION')
      .map((b) => b.field);
    expect(complianceFields).toEqual(
      expect.arrayContaining(['name', 'sellingPoint', 'description', 'coverTitle']),
    );
  });
});
