import {
  PlanAdvisoryReviewerService,
  RECIPE_PLAN_ADVISORY_REVIEW_PURPOSE,
  buildCompactReviewPayload,
  summarizeDesignContextForReview,
  type AdvisoryJsonCaller,
} from '../../../src/application/recipe-designer/agent/plan-advisory-reviewer.service';
import type { AgentDesignContext } from '../../../src/application/recipe-designer/agent/design-context.types';
import type { AgentNutritionPlan } from '../../../src/application/recipe-designer/agent/propose-plan';

const baseConfig = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-v4-flash',
  apiKey: 'sk-test-key',
  requestTimeoutMs: 60000,
};

const luluDesignContext: AgentDesignContext = {
  mode: 'ORDER',
  order: {
    orderNo: 'CR202612131875',
    status: 'PAID',
    quantity: 2,
    targetGoal: 'HEALTH_SUPPORT',
    needsHealthManagement: true,
    notes: 'LuLu有胆泥淤积，不爱吃山药和小米',
    allergies: ['牛肉'],
    allergyText: '吃牛肉后耳道发红瘙痒',
    allergyStatus: 'HAS_ALLERGY',
    medicalConditions: [],
    preferredIngredients: ['鸡胸肉', '鸭胸肉'],
    dislikedIngredients: ['山药', '小米'],
    currentFoodMain: '自制鲜食',
    currentFoodOther: null,
    changeReasons: ['胆囊健康管理'],
    changeReasonOther: null,
    stomachConditions: ['偶发软便'],
    stomachOther: '换粮过快易软便',
    requestedProteinCodes: [],
  },
  dog: {
    name: 'LuLu',
    breedName: '比熊',
    birthday: '2022-05-01',
    ageMonths: 55,
    lifeStage: '成犬版',
    gender: 'FEMALE',
    neutered: true,
    currentWeightKg: 4.2,
    weightUpdatedAt: '2026-12-10',
    bcsScore: 3,
    bcsScoreConfirmedAt: '2026-12-10',
    activityLevel: 'MODERATE',
    mealsPerDay: 2,
    medicalHistory: '去年超声提示轻度胆泥淤积',
    allergyFoods: '牛肉',
    pickyFoods: '山药、小米',
    preferredFoods: '鸡胸肉',
    healthTagOverrides: null,
  },
  medicalRecords: [
    {
      id: 'med-1',
      visitDate: '2026-11-18',
      chiefComplaint: '复查腹部B超',
      diagnosis: '轻度胆囊泥沙样沉积',
      status: 'MONITORING',
      labValues: 'ALP 210 U/L 偏高\nALT 45 U/L 正常',
      labItems: [
        { name: 'ALP', value: '210', unit: 'U/L', refRange: '20-150', flag: 'H', abnormal: true },
        { name: 'ALT', value: '45', unit: 'U/L', refRange: '10-100', flag: 'N', abnormal: false },
      ],
      treatment: '口服熊去氧胆酸 10mg/kg BID，2周后复查',
      exams: '腹部B超：胆囊少量泥沙样回声，壁不厚',
      vitals: 'T 38.5℃',
      medications: ['熊去氧胆酸胶囊 150mg', '思美泰（腺苷蛋氨酸）'],
      followUpDate: '2026-12-20',
      hospitalName: '瑞鹏宠物医院',
      notes: '嘱低脂清淡饮食',
      attachmentIds: ['MEDICAL:med-1:0'],
    },
  ],
  checkupRecords: [
    {
      id: 'chk-1',
      checkupDate: '2026-10-05',
      checkupType: '年度体检',
      findings: '体况偏瘦，肝胆酶轻度波动',
      labValues: 'GGT 18 U/L 偏高\nBUN 5.2 mmol/L 正常',
      labItems: [
        { name: 'GGT', value: '18', unit: 'U/L', refRange: '0-11', flag: '偏高', abnormal: true },
        { name: 'BUN', value: '5.2', unit: 'mmol/L', refRange: '2.5-9.6', flag: '正常', abnormal: false },
      ],
      recommendations: '建议3个月复查血脂',
      hospitalName: '新瑞鹏',
      notes: null,
      attachmentIds: [],
    },
  ],
  allergyRecords: [
    {
      id: 'alg-1',
      allergen: '牛肉',
      certainty: 'CONFIRMED',
      source: 'OWNER_REPORTED',
      notes: '进食后挠耳朵',
      observedAt: '2025-08-12',
      attachmentIds: [],
    },
  ],
  allergyReports: [
    {
      id: 'algr-1',
      testDate: '2025-09-01',
      testMethod: 'SERUM_IGE',
      institution: '华测宠物检测',
      summary: '牛肉中度阳性，鸡肉/鸭肉阴性',
      ocrText: '完整原始OCR文本...',
      attachmentIds: [],
    },
  ],
  weightRecords: [],
  weightGoalPlan: null,
  dietPreferences: { liked: ['鸡胸肉'], disliked: ['山药', '小米'] },
  attachments: [],
  counts: {
    medicalRecords: 1,
    checkupRecords: 1,
    allergyRecords: 1,
    allergyReports: 1,
    weightRecords: 0,
    attachments: 1,
    images: 1,
  },
  missing: ['近期空腹血脂（甘油三酯/胆固醇）化验单'],
  unavailableReason: null,
};

const healthyDogPlan: AgentNutritionPlan = {
  summary: 'LuLu 胆泥淤积偏瘦体况中度限脂方案',
  rationale:
    '核心判断：偏瘦犬兼顾胆泥淤积管理。\n\n关键取舍：以 20% DM 作为鲜食折中限脂上限。',
  constraints: [
    {
      key: 'fat',
      label: '粗脂肪',
      min: null,
      max: 20,
      unit: 'PERCENT_DM',
      basis: '临床折中中度限脂',
      source: 'SACN5-68 p22',
      sourceType: 'KB',
      valueSourceGrade: 'CLINICAL_JUDGMENT',
      establishmentBasis:
        '本单备注提及胆泥淤积且体况偏瘦（BCS 3/9），本方案初步拟定中度限脂方向，待营养师确认。',
      conclusionBasis: '将粗脂肪上限定为 20% DM。',
      hard: true,
    },
  ],
  nonNutrient: [],
};

describe('PlanAdvisoryReviewerService（非阻断独立审稿 Agent）', () => {
  it('正常稳健方案使用真实 AgentDesignContext 结构时，审稿 prompt 完整包含订单备注、生命阶段、绝育状态、过敏记录与缺失项，且剥离药物与原始 labItems', async () => {
    const caller: AdvisoryJsonCaller = jest.fn().mockResolvedValue({
      notes: [],
    });
    const reviewer = new PlanAdvisoryReviewerService(undefined, caller);

    const result = await reviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      designContext: luluDesignContext,
      userMessages: ['确定一下营养方案'],
      evidenceWindows: [
        {
          section: 'constraint',
          key: 'fat',
          label: '粗脂肪',
          sourceType: 'KB',
          valueSourceGrade: 'CLINICAL_JUDGMENT',
          quoteStatus: 'VERIFIED',
          excerptWindow:
            'There is no routine indication for severe dietary fat restriction in uncomplicated liver disease.',
        },
      ],
      fallbackConfig: baseConfig,
    });

    expect(result.status).toBe('PASSED');
    expect(result.notes).toEqual([]);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.reviewedAt).toBeTruthy();
    expect(caller).toHaveBeenCalledWith(
      expect.objectContaining({
        extraBody: { thinking: { type: 'disabled' } },
        temperature: 0.1,
      }),
    );
    const systemPromptUsed = (caller as jest.Mock).mock.calls[0][0].systemPrompt as string;
    expect(systemPromptUsed).toContain('天然');
    expect(systemPromptUsed).toContain('交叉');
    expect(systemPromptUsed).toContain('均正常');

    const sentPayload = (caller as jest.Mock).mock.calls[0][0].userPayload;
    const summary = sentPayload.dogAndOrderSummary;
    const serialized = JSON.stringify(summary);

    expect(summary.dog).toMatchObject({
      name: 'LuLu',
      breedName: '比熊',
      ageMonths: 55,
      lifeStage: '成犬版',
      neutered: true,
      currentWeightKg: 4.2,
      bcsScore: 3,
      activityLevel: 'MODERATE',
      allergyFoods: '牛肉',
      pickyFoods: '山药、小米',
    });
    expect(summary.order).toMatchObject({
      notes: 'LuLu有胆泥淤积，不爱吃山药和小米',
      targetGoal: 'HEALTH_SUPPORT',
      needsHealthManagement: true,
      stomachConditions: ['偶发软便'],
      stomachOther: '换粮过快易软便',
      allergies: ['牛肉'],
      allergyText: '吃牛肉后耳道发红瘙痒',
      dislikedIngredients: ['山药', '小米'],
      preferredIngredients: ['鸡胸肉', '鸭胸肉'],
    });
    expect(summary.allergyRecords).toEqual([
      expect.objectContaining({
        allergen: '牛肉',
        certainty: 'CONFIRMED',
      }),
    ]);
    expect(summary.allergyReports).toEqual([
      expect.objectContaining({
        testMethod: 'SERUM_IGE',
        summary: '牛肉中度阳性，鸡肉/鸭肉阴性',
      }),
    ]);
    expect(summary.missing).toEqual(['近期空腹血脂（甘油三酯/胆固醇）化验单']);
    expect(summary.medicalRecords[0]).toMatchObject({
      visitDate: '2026-11-18',
      diagnosis: '轻度胆囊泥沙样沉积',
      labSummary: expect.stringContaining('ALP 210U/L（偏高）'),
    });
    expect(summary.checkupRecords[0]).toMatchObject({
      checkupDate: '2026-10-05',
      checkupType: '年度体检',
      findings: '体况偏瘦，肝胆酶轻度波动',
      labSummary: expect.stringContaining('GGT 18U/L（偏高）'),
    });
    // 严格剥离 medications、treatment 和原始冗长 labItems
    expect(summary.medicalRecords[0].medications).toBeUndefined();
    expect(summary.medicalRecords[0].treatment).toBeUndefined();
    expect(summary.medicalRecords[0].labItems).toBeUndefined();
    expect(summary.checkupRecords[0].labItems).toBeUndefined();
    expect(serialized).not.toContain('熊去氧胆酸');
    expect(serialized).not.toContain('思美泰');
    expect(serialized.length).toBeLessThanOrEqual(2_000);
  });

  it('CATALOG 模式透出 catalogTaxonomy，并向后兼容旧版 customRecipeOrder / actualLifeStage / isNeutered', () => {
    const catalogSummary = summarizeDesignContextForReview(
      {
        mode: 'CATALOG',
        catalogTaxonomy: [
          {
            kindCode: 'HEALTH_NEED',
            kindName: '健康需求',
            nodeId: 'n1',
            nodePath: '肝胆养护/胆泥淤积',
            definition: '面向轻度胆泥淤积犬的温和控脂鲜食定位',
          },
        ],
        order: null,
        dog: null,
        missing: [],
      },
      'CATALOG',
    );
    expect(catalogSummary.catalogTaxonomy).toEqual([
      expect.objectContaining({
        kindName: '健康需求',
        nodePath: '肝胆养护/胆泥淤积',
      }),
    ]);

    const legacySummary = summarizeDesignContextForReview(
      JSON.stringify({
        dog: { name: '豆豆', actualLifeStage: '幼犬版', isNeutered: false, bcsScore: 5 },
        customRecipeOrder: { remark: '肠胃敏感', healthIssues: ['软便'] },
      }),
      'ORDER',
    );
    expect(legacySummary.dog).toMatchObject({
      name: '豆豆',
      lifeStage: '幼犬版',
      neutered: false,
    });
    expect(legacySummary.order).toMatchObject({
      notes: '肠胃敏感',
      medicalConditions: ['软便'],
    });

    const normalBiochemWithMinorCbcSummary = summarizeDesignContextForReview(
      {
        ...luluDesignContext,
        missing: [],
        medicalRecords: [
          {
            id: 'med-normal-biochem',
            visitDate: '2026-11-28',
            chiefComplaint: '定制食谱时提供',
            diagnosis: '',
            status: 'PENDING_CONFIRMATION',
            labValues: null,
            labItems: [
              { name: 'Mon%', value: '0.101', refRange: '0.000-0.100', flag: 'H', abnormal: true },
              { name: 'ALT', value: '90.9', unit: 'U/L', refRange: '10.1-100.3', abnormal: false },
              { name: 'TG', value: '0.91', unit: 'mmol/L', refRange: '0.10-1.30', abnormal: false },
              { name: 'PHOS', value: '0.75', unit: 'mmol/L', refRange: '0.70-2.20', abnormal: false },
            ],
            treatment: null,
            exams: null,
            vitals: null,
            medications: [],
            followUpDate: null,
            notes: null,
            attachmentIds: [],
          },
        ],
      },
      'ORDER',
    ) as any;
    expect(normalBiochemWithMinorCbcSummary.medicalRecords[0].labSummary).toContain('肝胆');
    expect(normalBiochemWithMinorCbcSummary.medicalRecords[0].labSummary).toContain('血脂');
    expect(normalBiochemWithMinorCbcSummary.medicalRecords[0].labSummary).toContain('PHOS 0.75贴近下限');
  });

  it('超大原始 AgentDesignContext（含 >30KB 原始 labItems 数组）直接传对象时不截断成非法 JSON，且仍保留订单备注/缺失项/异常化验摘要', () => {
    const hugeLabItems = Array.from({ length: 180 }, (_, idx) => ({
      group: '生化全项',
      name: idx === 0 ? '甘油三酯(TG)' : `常规指标${idx}`,
      value: idx === 0 ? '4.8' : '1.2',
      unit: 'mmol/L',
      refRange: '0.2-1.5',
      flag: idx === 0 ? 'H' : 'N',
      abnormal: idx === 0,
      rawLine: `RAW-OCR-LINE-${idx}-${'x'.repeat(120)}`,
    }));
    const hugeContext: AgentDesignContext = {
      ...luluDesignContext,
      medicalRecords: [
        {
          ...luluDesignContext.medicalRecords[0],
          labItems: hugeLabItems,
          medications: ['熊去氧胆酸 150mg', '头孢维星'],
        },
        { ...luluDesignContext.medicalRecords[0], id: 'med-2', labItems: hugeLabItems },
        { ...luluDesignContext.medicalRecords[0], id: 'med-3', labItems: hugeLabItems },
        { ...luluDesignContext.medicalRecords[0], id: 'med-4', diagnosis: '第4条应被截断' },
      ],
      checkupRecords: [
        { ...luluDesignContext.checkupRecords[0], labItems: hugeLabItems },
        { ...luluDesignContext.checkupRecords[0], id: 'chk-2', labItems: hugeLabItems },
        { ...luluDesignContext.checkupRecords[0], id: 'chk-3', findings: '第3条应被截断' },
      ],
    };

    expect(JSON.stringify(hugeContext).length).toBeGreaterThan(30_000);

    const summary = summarizeDesignContextForReview(hugeContext, 'ORDER');
    const serialized = JSON.stringify(summary);
    expect(serialized.length).toBeLessThanOrEqual(2_000);
    expect(summary.truncatedSummary).toBeUndefined();
    expect(summary.rawExcerpt).toBeUndefined();
    expect((summary.order as any)?.notes).toBe('LuLu有胆泥淤积，不爱吃山药和小米');
    expect((summary.dog as any)?.lifeStage).toBe('成犬版');
    expect((summary.dog as any)?.neutered).toBe(true);
    expect(summary.missing).toEqual(['近期空腹血脂（甘油三酯/胆固醇）化验单']);
    expect(serialized).toContain('甘油三酯(TG) 4.8mmol/L（偏高）');
    expect(serialized).not.toContain('熊去氧胆酸');
    expect(serialized).not.toContain('头孢维星');
    expect(serialized).not.toContain('RAW-OCR-LINE');
    expect(serialized).not.toContain('第4条应被截断');
    expect(serialized).not.toContain('第3条应被截断');
  });

  it('反例（把猫的标准套给狗 / 干粮 15% 蛋白硬套高肉鲜食）准确输出 WARN 批注且最多保留 3 条', async () => {
    const caller: AdvisoryJsonCaller = jest.fn().mockResolvedValue({
      notes: [
        {
          severity: 'WARN',
          targetKey: 'protein',
          message:
            '所引 15% DM 蛋白属于膨化干粮维持参考值，直接设为高肉鲜食硬上限会倒逼高碳水，建议放宽或移除上限。',
        },
        {
          severity: 'WARN',
          targetKey: 'taurine',
          message: '所引文献对象为猫而非犬，犬类牛磺酸参考标准不应直接套用猫科阈值。',
        },
        {
          severity: 'INFO',
          targetKey: 'fat',
          message: '本单缺少近期血脂化验单，若复查合并高脂血症可再下调脂肪。',
        },
        {
          severity: 'INFO',
          message: '第 4 条应被自动截断',
        },
      ],
    });
    const reviewer = new PlanAdvisoryReviewerService(undefined, caller);

    const result = await reviewer.review({
      plan: {
        summary: '错误套用干粮与猫标准反例',
        constraints: [
          {
            key: 'protein',
            label: '粗蛋白',
            min: null,
            max: 15,
            unit: 'PERCENT_DM',
            basis: '干粮常规维持蛋白上限',
            source: 'Kibble Table',
            hard: true,
          },
        ],
        nonNutrient: [],
      },
      flow: 'ORDER',
      userMessages: ['确定一下营养方案'],
      evidenceWindows: [],
      fallbackConfig: baseConfig,
    });

    expect(result.status).toBe('HAS_NOTES');
    expect(result.notes).toHaveLength(3);
    expect(result.notes[0]).toEqual({
      severity: 'WARN',
      targetKey: 'protein',
      message: expect.stringContaining('高肉鲜食'),
    });
    expect(result.notes[1]).toEqual({
      severity: 'WARN',
      targetKey: 'taurine',
      message: expect.stringContaining('猫'),
    });
  });

  it('优先使用专用 purpose（RECIPE_PLAN_ADVISORY_REVIEW），未配置时自动回退主设计模型', async () => {
    const providerConfig = {
      getEnabledDeepSeekRuntimeConfig: jest
        .fn()
        .mockRejectedValueOnce(new Error('not configured'))
        .mockResolvedValueOnce({
          ...baseConfig,
          model: 'deepseek-order-model',
        }),
    } as any;
    const caller: AdvisoryJsonCaller = jest.fn().mockResolvedValue({
      notes: [],
    });
    const reviewer = new PlanAdvisoryReviewerService(providerConfig, caller);

    const result = await reviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      userMessages: [],
      evidenceWindows: [],
    });

    expect(result.status).toBe('PASSED');
    expect(providerConfig.getEnabledDeepSeekRuntimeConfig).toHaveBeenCalledWith({
      purpose: RECIPE_PLAN_ADVISORY_REVIEW_PURPOSE,
      fallbackToDefault: false,
    });
    expect(caller).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'deepseek-order-model' }),
    );
  });

  it('强制 Fail-Open：接口超时 / HTTP 500 / 非法 JSON / 缺配置均静默降级为 SKIPPED，绝不抛错', async () => {
    // 1. 超时
    const slowCaller: AdvisoryJsonCaller = () =>
      new Promise((resolve) => setTimeout(() => resolve({ notes: [] }), 400));
    const timeoutReviewer = new PlanAdvisoryReviewerService(
      undefined,
      slowCaller,
    );
    const timeoutRes = await timeoutReviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      userMessages: [],
      evidenceWindows: [],
      fallbackConfig: baseConfig,
      timeoutMs: 120,
    });
    expect(timeoutRes.status).toBe('SKIPPED');
    expect(timeoutRes.notes).toEqual([]);

    // 2. 500 报错
    const errCaller: AdvisoryJsonCaller = jest
      .fn()
      .mockRejectedValue(new Error('HTTP 500 Internal Server Error'));
    const errReviewer = new PlanAdvisoryReviewerService(undefined, errCaller);
    const errRes = await errReviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      userMessages: [],
      evidenceWindows: [],
      fallbackConfig: baseConfig,
    });
    expect(errRes.status).toBe('SKIPPED');
    expect(errRes.notes).toEqual([]);

    // 3. 响应结构非法（缺少 notes 数组）
    const badJsonCaller: AdvisoryJsonCaller = jest
      .fn()
      .mockResolvedValue({ unexpected: true });
    const badJsonReviewer = new PlanAdvisoryReviewerService(
      undefined,
      badJsonCaller,
    );
    const badJsonRes = await badJsonReviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      userMessages: [],
      evidenceWindows: [],
      fallbackConfig: baseConfig,
    });
    expect(badJsonRes.status).toBe('SKIPPED');
    expect(badJsonRes.notes).toEqual([]);

    // 4. 无可用模型配置
    const noConfigReviewer = new PlanAdvisoryReviewerService(undefined, jest.fn());
    const noConfigRes = await noConfigReviewer.review({
      plan: healthyDogPlan,
      flow: 'CATALOG',
      userMessages: [],
      evidenceWindows: [],
    });
    expect(noConfigRes.status).toBe('SKIPPED');
    expect(noConfigRes.notes).toEqual([]);
  });

  it('极简精炼输入控制：5 万字论文与大体积上下文会被严格裁剪，防 Token 爆炸', () => {
    const hugeArticle = 'A'.repeat(50_000);
    const payload = buildCompactReviewPayload({
      plan: healthyDogPlan,
      flow: 'ORDER',
      designContextJson: JSON.stringify({
        dog: { name: 'LuLu', medicalHistory: 'B'.repeat(10_000) },
      }),
      userMessages: Array.from({ length: 30 }, (_, i) => `msg-${i}-${'x'.repeat(500)}`),
      evidenceWindows: Array.from({ length: 20 }, (_, i) => ({
        section: 'constraint' as const,
        key: `k${i}`,
        label: `营养素${i}`,
        quoteStatus: 'VERIFIED' as const,
        excerptWindow: hugeArticle,
      })),
    });

    const serialized = JSON.stringify(payload);
    expect(serialized.length).toBeLessThan(15_000);
    expect((payload.userMessages as string[]).length).toBeLessThanOrEqual(15);
  });
});
