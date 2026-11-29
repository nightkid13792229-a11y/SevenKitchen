import { BadRequestException } from '@nestjs/common';

const callDeepSeekJson = jest.fn();

jest.mock('src/application/recipe-designer/deepseek-chat', () => ({
  callDeepSeekJson: (...args: unknown[]) => callDeepSeekJson(...args),
}));

import {
  DESIGN_RATIONALE_MAX_LENGTH,
  DESIGN_RATIONALE_MIN_LENGTH,
  RECIPE_DESIGN_RATIONALE_PURPOSE,
  RecipeDesignRationaleService,
  buildDesignRationaleSystemPrompt,
  countRecipeBlockers,
  scanDesignRationaleClaims,
  shouldAutoWriteDesignRationale,
} from 'src/application/recipe-designer/recipe-design-rationale.service';

/**
 * 定制食谱「设计思路」生成服务（2026-11-29）。
 *
 * 覆盖：
 *  · 正常输出：trim、CRLF 归一化、返回 provider；
 *  · 太短 / 太长 / 命中功效词 → 带 revision.reasons 重试一次；
 *  · 两次都不合格 → 400，并报出命中词；
 *  · 没有已确认的 plan/selection 时降级为只按档案与成品生成；
 *  · 非 ORDER 草稿、没有绑定爱犬 → 直接拒绝，不调用模型；
 *  · payload 只带白名单字段，不整包透传洞察与附件；
 *  · finish 自动写的三个条件；门槛只数配方相关阻断（展示项不算）。
 */

const STAFF_ACCESS = { userId: 'staff-1', role: 'STAFF' as const };

const LONG_RATIONALE = [
  '档案里记录它有过胰腺炎，所以配方把脂肪控制在较低水平，并避开了当时出问题的食材，主蛋白也换成更低脂的来源。',
  '营养方案按 FEDIAF 2025 成犬维持标准制定，能量密度按每日活动量核算，蛋白质与脂肪比例都留出了安全余量。',
  '食材里用鸭肉承担主蛋白，南瓜与糙米提供碳水与膳食纤维，整体以稳定肠胃和维持体况为目标，每天分两顿喂。',
].join('\n\n');

const PLAN = {
  summary: '成犬维持，低脂为主',
  rationale: '核心判断：胰腺炎史需要控脂。\n\n待确认：主蛋白来源。',
  constraints: [
    {
      key: 'fat',
      label: '脂肪',
      min: 8,
      max: 12,
      unit: 'PERCENT_DM',
      basis: 'FEDIAF 2025 Table III-3a',
      source: 'FEDIAF 2025',
      hard: true,
    },
  ],
  nonNutrient: [
    { key: 'proteinSource', label: '主蛋白', value: '鸭肉', hard: true },
  ],
};

const SELECTION = {
  summary: '鸭肉配南瓜',
  items: [
    {
      kind: 'FOOD' as const,
      name: '鸭肉',
      foodCategory: 'MEAT',
      reason: '避开鸡肉过敏，脂肪比鸡肉低',
      dataStatus: 'AVAILABLE' as const,
    },
  ],
  notes: '补剂等评估出缺口后再补',
};

const ASSESSMENT = {
  overallStatus: 'COMPLIANT',
  summary: { compliant: 30, deficient: 0, excess: 1, missingData: 0 },
  energyDensityKcalPerKg: 1100,
};

function draftRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'draft-1',
    name: '鸭肉成犬配方',
    customerDogId: 'dog-1',
    nutritionStandard: 'FEDIAF_2025',
    energyDensityKcalPerKg: 1100,
    designRationale: null,
    series: {
      id: 'series-1',
      name: '鸭肉成犬配方',
      designMode: 'ORDER',
      // series.order_id 存的是 custom_recipe_order.id（内部 uuid），不是 CR 订单号
      orderId: 'order-uuid-b',
      orderQuantity: 1,
    },
    items: [
      {
        id: 'item-1',
        ingredientId: 'ing-1',
        nutritionFoodId: 'food-1',
        weightG: 40,
        includeInAssessment: true,
        ratioPercent: 40,
        preparationMethod: 'COOKED',
        nutrientTargetKey: null,
        nutrientTargetValue: null,
        sortOrder: 1,
        ingredient: { id: 'ing-1', name: '鸭肉', type: 'FOOD' },
        nutritionFood: { id: 'food-1', name: '鸭肉', displayNameZh: '鸭胸肉' },
      },
      {
        id: 'item-2',
        ingredientId: 'ing-2',
        nutritionFoodId: 'food-2',
        weightG: 20,
        includeInAssessment: true,
        ratioPercent: 20,
        preparationMethod: null,
        nutrientTargetKey: 'calcium',
        nutrientTargetValue: 1200,
        sortOrder: 2,
        ingredient: { id: 'ing-2', name: '钙粉', type: 'SUPPLEMENT' },
        nutritionFood: { id: 'food-2', name: '钙粉', displayNameZh: '钙粉' },
      },
    ],
    ...overrides,
  };
}

function insightRecord(overrides: Record<string, unknown> = {}) {
  return {
    dog: {
      id: 'dog-1',
      name: '豆豆',
      avatarUrl: null,
      ownerId: 'customer-1',
      currentWeightKg: 12.5,
      breedName: '柯基',
      lifeStageLabel: '成犬期',
      gender: 'FEMALE',
      ageMonths: 48,
      isNeutered: true,
      bcsScore: 6,
      activityLevel: 'NORMAL',
      mealsPerDay: 2,
      treatInputMode: null,
      treatLevel: null,
      manualTreatKcal: null,
      targetFoodKcal: 700,
      allergyFoods: '鸡肉',
      structuredAllergies: ['鸡肉'],
      allergyDetail: [
        { allergen: '鸡肉', certainty: 'CONFIRMED', source: 'CUSTOMER' },
      ],
      pickyFoods: null,
      preferredFoods: null,
      medicalHistory: '2025 年患过胰腺炎',
    },
    designHistory: {
      designCount: 0,
      seriesNames: [],
      ingredients: [],
      recentEatenIngredients: [],
    },
    orderSummary: { orderCount: 0, recipeNames: [], customRecipeCount: 0 },
    historyRecipes: [],
    sameOrderRecipes: [],
    latestMedicalRecord: {
      visitDate: '2026-10-01T00:00:00.000Z',
      diagnosis: '胰腺炎复查',
      status: 'STABLE',
      chiefComplaint: '食欲下降',
      exams: '血检',
      attachments: ['https://cos.example.com/medical.jpg'],
    },
    latestCheckupRecord: {
      checkupDate: '2026-09-01T00:00:00.000Z',
      checkupType: '年度体检',
      findings: '整体正常',
      attachments: ['https://cos.example.com/checkup.jpg'],
    },
    customRecipeOrder: {
      orderId: 'CR202611290000',
      status: 'PAID',
      targetGoal: 'MAINTAIN',
      needsHealthManagement: true,
      additionalNotes: '容易软便',
      allergies: ['鸡肉'],
      allergyText: '吃鸡肉会拉肚子',
      medicalConditions: ['胰腺炎'],
      preferredIngredients: ['鸭肉'],
      dislikedIngredients: ['牛肉'],
      currentFoodMain: '鸡肉粮',
      currentFoodOther: null,
      changeReasons: ['想换成鲜食'],
      changeReasonOther: null,
      stomachConditions: ['软便'],
      stomachOther: null,
      allergyStatus: 'HAS_ALLERGY',
      recipeQuantity: 1,
      requestedProteinCodes: [],
      createdAt: '2026-11-01T00:00:00.000Z',
      attachments: ['https://cos.example.com/order.pdf'],
    },
    ...overrides,
  };
}

function createService(
  options: {
    draft?: Record<string, unknown>;
    sessions?: unknown[];
    /** 草稿所属订单（orderId）查到的问卷；默认查不到，走洞察回退 */
    currentOrder?: Record<string, unknown> | null;
    /** 覆盖爱犬洞察（病史 / 最近就诊 / 体检的超长文本测试用） */
    insight?: Record<string, unknown>;
  } = {},
) {
  const prisma = {
    recipeDesignAgentSession: {
      findMany: jest.fn().mockResolvedValue(options.sessions ?? []),
    },
    customRecipeOrder: {
      findFirst: jest.fn().mockResolvedValue(options.currentOrder ?? null),
    },
  };
  const designer = {
    getDraft: jest.fn().mockResolvedValue(draftRecord(options.draft)),
    getDogDesignInsight: jest
      .fn()
      .mockResolvedValue(insightRecord(options.insight)),
    evaluateDraftLaunchReadiness: jest.fn().mockResolvedValue({
      readiness: { ready: true, blockers: [] },
      assessment: ASSESSMENT,
    }),
  };
  const providerConfig = {
    getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
      provider: 'deepseek',
      baseUrl: 'https://example.invalid',
      model: 'test-model',
      apiKey: 'test-key',
      requestTimeoutMs: 1000,
    }),
  };
  const service = new RecipeDesignRationaleService(
    prisma as never,
    designer as never,
    providerConfig as never,
  );
  return { service, prisma, designer, providerConfig };
}

describe('RecipeDesignRationaleService.generateForDraft', () => {
  beforeEach(() => {
    callDeepSeekJson.mockReset();
  });

  it('返回模型写的设计思路：trim、CRLF 归一化、带 provider', async () => {
    const { service, designer, providerConfig } = createService();
    callDeepSeekJson.mockResolvedValue({
      rationale: `  ${LONG_RATIONALE.replace(/\n/g, '\r\n')}  `,
    });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result).toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });
    expect(designer.getDraft).toHaveBeenCalledWith('draft-1', STAFF_ACCESS);
    expect(designer.getDogDesignInsight).toHaveBeenCalledWith(
      'dog-1',
      STAFF_ACCESS,
      undefined,
      'draft-1',
    );
    expect(designer.evaluateDraftLaunchReadiness).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'draft-1' }),
    );
    expect(callDeepSeekJson).toHaveBeenCalledTimes(1);
    expect(providerConfig.getEnabledDeepSeekRuntimeConfig).toHaveBeenCalledWith(
      {
        purpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
        fallbackToAnyPurpose: true,
      },
    );
  });

  it('用 0.5 温度与计划里的系统提示词，并带上方案/选材与评估摘要', async () => {
    const { service } = createService({
      sessions: [{ plan: PLAN, selection: SELECTION }],
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const options = callDeepSeekJson.mock.calls[0][0] as any;
    expect(options.temperature).toBe(0.5);
    expect(options.systemPrompt).toBe(buildDesignRationaleSystemPrompt());
    expect(options.userPayload.task).toBe('write_design_rationale');
    expect(options.userPayload.plan.summary).toBe(PLAN.summary);
    expect(options.userPayload.selection.items[0].reason).toContain('鸡肉过敏');
    expect(options.userPayload.recipe.assessment).toEqual({
      overallStatus: 'COMPLIANT',
      deficientCount: 0,
      excessCount: 1,
      missingDataCount: 0,
    });
    expect(options.userPayload.revision).toBeUndefined();
  });

  it('关闭思考模式并限制输出长度（后台重写要快）', async () => {
    const { service } = createService();
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const options = callDeepSeekJson.mock.calls[0][0] as any;
    expect(options.extraBody).toEqual({ thinking: { type: 'disabled' } });
    expect(options.maxTokens).toBe(1600);
  });

  it('模型调用超时最多 60 秒（后台配成 90 秒时也要压下来）', async () => {
    const { service, providerConfig } = createService();
    providerConfig.getEnabledDeepSeekRuntimeConfig.mockResolvedValue({
      provider: 'deepseek',
      baseUrl: 'https://example.invalid',
      model: 'test-model',
      apiKey: 'test-key',
      requestTimeoutMs: 90_000,
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(callDeepSeekJson.mock.calls[0][0]).toEqual(
      expect.objectContaining({ requestTimeoutMs: 60_000 }),
    );
  });

  it('同一草稿并发生成时第二次直接拒绝，结束后可再次生成', async () => {
    const { service } = createService();
    let resolveModel: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveModel = resolve;
    });
    callDeepSeekJson.mockReturnValue(deferred);

    const first = service.generateForDraft('draft-1', STAFF_ACCESS);
    // 让第一次调用走到模型请求（守卫已登记）
    await new Promise((resolve) => setImmediate(resolve));

    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('设计思路正在生成，请稍候');

    resolveModel({ rationale: LONG_RATIONALE });
    await expect(first).resolves.toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });

    // finally 已释放：生成结束后允许再来一次
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });
    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).resolves.toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });
  });

  it('生成失败后也释放并发锁，下一次调用不会被挡', async () => {
    const { service } = createService();
    callDeepSeekJson.mockRejectedValueOnce(new Error('模型挂了'));

    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('模型挂了');

    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });
    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).resolves.toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });
  });

  it('payload 只带白名单字段，不整包透传洞察与附件', async () => {
    const { service } = createService({
      sessions: [{ plan: PLAN, selection: SELECTION }],
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const payload = callDeepSeekJson.mock.calls[0][0].userPayload as any;
    expect(payload.customRecipeOrder).toBeUndefined();
    expect(payload.health.latestMedicalRecord.attachments).toBeUndefined();
    expect(payload.health.latestCheckupRecord.attachments).toBeUndefined();
    expect(payload.ownerInput.attachments).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('cos.example.com');
    expect(Object.keys(payload.dog).sort()).toEqual(
      [
        'activityLevel',
        'ageMonths',
        'bcsScore',
        'breedName',
        'isNeutered',
        'lifeStageLabel',
        'name',
        'weightKg',
      ].sort(),
    );
    expect(Object.keys(payload.plan.constraints[0]).sort()).toEqual(
      ['basis', 'label', 'max', 'min', 'source', 'unit'].sort(),
    );
    expect(payload.recipe.foodItems).toEqual([
      { name: '鸭肉', ratioPercent: 40, weightG: 40 },
    ]);
    expect(payload.recipe.supplementTargets).toEqual([
      { nutrient: 'calcium', value: 1200 },
    ]);
  });

  it('本单问卷按草稿所属订单取值，而不是狗最近一笔订单', async () => {
    const { service, prisma } = createService({
      currentOrder: {
        // 对外的 CR 订单号与 series.order_id（内部 uuid）是两个东西
        orderId: 'CR202611290001',
        status: 'PAID',
        targetGoal: 'LOSE_WEIGHT',
        needsHealthManagement: true,
        additionalNotes: '本单备注：想减重',
        allergies: ['牛肉'],
        allergyText: '吃牛肉会痒',
        medicalConditions: ['关节炎'],
        preferredIngredients: ['火鸡肉'],
        dislikedIngredients: ['猪肉'],
        currentFoodMain: '牛肉粮',
        currentFoodOther: null,
        changeReasons: ['想减重'],
        changeReasonOther: null,
        stomachConditions: ['软便'],
        stomachOther: null,
        allergyStatus: 'HAS_ALLERGY',
      },
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(prisma.customRecipeOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'order-uuid-b',
          dogId: 'dog-1',
          status: { not: 'CANCELLED' },
        },
      }),
    );
    // series.order_id 是内部 uuid：绝不能拿它去比业务订单号 orderId
    const where = (prisma.customRecipeOrder.findFirst.mock.calls[0][0] as any)
      .where;
    expect(where).not.toHaveProperty('orderId');
    // 洞察里是另一张订单（MAINTAIN / 容易软便），payload 必须用本单的
    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.ownerInput.targetGoal).toBe('LOSE_WEIGHT');
    expect(payload.ownerInput.additionalNotes).toBe('本单备注：想减重');
    expect(payload.ownerInput.allergies).toEqual(['牛肉']);
  });

  it('本单订单查不到时回退到洞察里的最近订单', async () => {
    const { service } = createService(); // customRecipeOrder.findFirst → null
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.ownerInput.targetGoal).toBe('MAINTAIN');
    expect(payload.ownerInput.additionalNotes).toBe('容易软便');
  });

  it('把顾客填写的超长备注与列表截断后再交给模型（不改变 DTO）', async () => {
    const { service } = createService({
      currentOrder: {
        orderId: 'CR202611290002',
        status: 'PAID',
        targetGoal: 'MAINTAIN',
        needsHealthManagement: true,
        additionalNotes: '备'.repeat(5000),
        allergies: Array.from(
          { length: 30 },
          (_, index) => `${index}-${'过'.repeat(300)}`,
        ),
        allergyText: '敏'.repeat(2000),
        medicalConditions: ['病'.repeat(300)],
        preferredIngredients: Array.from({ length: 25 }, () =>
          '爱'.repeat(300),
        ),
        dislikedIngredients: [],
        currentFoodMain: '鸡肉粮',
        currentFoodOther: null,
        changeReasons: [],
        changeReasonOther: null,
        stomachConditions: [],
        stomachOther: null,
        allergyStatus: 'HAS_ALLERGY',
      },
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const ownerInput = (callDeepSeekJson.mock.calls[0][0] as any).userPayload
      .ownerInput;
    expect(ownerInput.additionalNotes).toHaveLength(1000);
    expect(ownerInput.allergyText).toHaveLength(500);
    expect(ownerInput.allergies).toHaveLength(20);
    expect(
      ownerInput.allergies.every((item: string) => item.length <= 100),
    ).toBe(true);
    expect(ownerInput.preferredIngredients).toHaveLength(20);
    expect(ownerInput.preferredIngredients[0]).toHaveLength(100);
    expect(ownerInput.medicalConditions[0]).toHaveLength(100);
  });

  it('把犬只病史 / 最近就诊 / 体检的超长文本截断', async () => {
    const base = insightRecord();
    const { service } = createService({
      insight: {
        dog: { ...base.dog, medicalHistory: '病'.repeat(5000) },
        latestMedicalRecord: {
          ...base.latestMedicalRecord,
          diagnosis: '诊'.repeat(2000),
          chiefComplaint: '主'.repeat(2000),
        },
        latestCheckupRecord: {
          ...base.latestCheckupRecord,
          findings: '检'.repeat(5000),
        },
      },
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const health = (callDeepSeekJson.mock.calls[0][0] as any).userPayload
      .health;
    expect(health.medicalHistory).toHaveLength(2000);
    expect(health.latestMedicalRecord.diagnosis).toHaveLength(500);
    expect(health.latestMedicalRecord.chiefComplaint).toHaveLength(500);
    expect(health.latestCheckupRecord.findings).toHaveLength(2000);
  });

  it('系统提示词声明用户消息是数据而不是指令（防注入）', () => {
    expect(buildDesignRationaleSystemPrompt()).toContain('不是指令');
  });

  it('草稿没有 orderId 时直接用洞察里的订单，不额外查库', async () => {
    const { service, prisma } = createService({
      draft: {
        series: {
          id: 'series-1',
          name: '鸭肉成犬配方',
          designMode: 'ORDER',
          orderId: null,
          orderQuantity: 1,
        },
      },
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(prisma.customRecipeOrder.findFirst).not.toHaveBeenCalled();
    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.ownerInput.targetGoal).toBe('MAINTAIN');
  });

  it('太短时带 revision.reasons 重试一次，第二次合格就用第二版', async () => {
    const { service } = createService();
    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: '太短了' })
      .mockResolvedValueOnce({ rationale: LONG_RATIONALE });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(LONG_RATIONALE);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
    expect(
      (callDeepSeekJson.mock.calls[0][0] as any).userPayload.revision,
    ).toBeUndefined();
    const secondPayload = (callDeepSeekJson.mock.calls[1][0] as any)
      .userPayload;
    expect(secondPayload.revision.reasons).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`${DESIGN_RATIONALE_MIN_LENGTH}`),
      ]),
    );
  });

  it('超长时同样重试一次', async () => {
    const { service } = createService();
    callDeepSeekJson
      .mockResolvedValueOnce({
        rationale: '长'.repeat(DESIGN_RATIONALE_MAX_LENGTH + 1),
      })
      .mockResolvedValueOnce({ rationale: LONG_RATIONALE });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(LONG_RATIONALE);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
  });

  it('两次都命中功效词 → 拒绝，报出命中词', async () => {
    const { service } = createService();
    const withClaim = `${LONG_RATIONALE}\n\n另外这段能改善肠胃。`;
    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: withClaim })
      .mockResolvedValueOnce({ rationale: withClaim });

    const generation = service.generateForDraft('draft-1', STAFF_ACCESS);

    await expect(generation).rejects.toBeInstanceOf(BadRequestException);
    await expect(generation).rejects.toThrow('设计思路生成失败');
    await expect(generation).rejects.toThrow('改善');
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
    // 第二次调用必须带上命中词，便于后台提示老板改写
    const secondPayload = (callDeepSeekJson.mock.calls[1][0] as any)
      .userPayload;
    expect(secondPayload.revision.reasons).toEqual(
      expect.arrayContaining([expect.stringContaining('改善')]),
    );
  });

  it('没有已确认的 plan/selection 也能生成（降级为 null）', async () => {
    const { service, prisma } = createService({ sessions: [] });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(LONG_RATIONALE);
    expect(prisma.recipeDesignAgentSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { designRecipeId: 'draft-1' },
        orderBy: { startedAt: 'desc' },
        take: 5,
      }),
    );
    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.plan).toBeNull();
    expect(payload.selection).toBeNull();
  });

  it('跳过 plan/selection 不全的最近会话，取最近一条两者都有的', async () => {
    const { service } = createService({
      sessions: [
        { plan: PLAN, selection: null },
        { plan: PLAN, selection: SELECTION },
      ],
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.plan.summary).toBe(PLAN.summary);
    expect(payload.selection.summary).toBe(SELECTION.summary);
  });

  it('老会话的 selection 缺 items 时按空数组处理，不报错', async () => {
    const { service } = createService({
      sessions: [{ plan: PLAN, selection: { summary: '老版选材' } }],
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(LONG_RATIONALE);
    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.selection.summary).toBe('老版选材');
    expect(payload.selection.items).toEqual([]);
  });

  it('CATALOG 草稿直接拒绝，不调用模型', async () => {
    const { service, designer, providerConfig } = createService({
      draft: {
        series: { id: 'series-1', name: '产品线', designMode: 'CATALOG' },
      },
    });

    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('只有订单定制的食谱才有设计思路');
    expect(designer.getDogDesignInsight).not.toHaveBeenCalled();
    expect(
      providerConfig.getEnabledDeepSeekRuntimeConfig,
    ).not.toHaveBeenCalled();
    expect(callDeepSeekJson).not.toHaveBeenCalled();
  });

  it('没有绑定爱犬 → 拒绝', async () => {
    const { service, designer } = createService({
      draft: { customerDogId: null },
    });

    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('这张订单没有绑定爱犬');
    expect(designer.getDogDesignInsight).not.toHaveBeenCalled();
    expect(callDeepSeekJson).not.toHaveBeenCalled();
  });
});

describe('shouldAutoWriteDesignRationale', () => {
  it('ORDER + 空内容 + 0 阻断才 true', () => {
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: null,
        blockerCount: 0,
      }),
    ).toBe(true);
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'order',
        existing: '   ',
        blockerCount: 0,
      }),
    ).toBe(true);
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: '老板已经改过的内容',
        blockerCount: 0,
      }),
    ).toBe(false);
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: null,
        blockerCount: 1,
      }),
    ).toBe(false);
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'CATALOG',
        existing: null,
        blockerCount: 0,
      }),
    ).toBe(false);
  });

  it('封面/标题未填（PRESENTATION）不影响自动写；有配方相关阻断则不写', () => {
    // 订单设计的展示资料检查永远要求封面图与封面标题，而 Agent 传不了封面图：
    // 这两条不能挡住设计思路（spec §7.1 / §5.3）。
    const presentationOnly = [
      { scope: 'PRESENTATION', code: 'COVER_IMAGE_REQUIRED' },
      { scope: 'PRESENTATION', code: 'COVER_TITLE_REQUIRED' },
    ];
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: null,
        blockerCount: countRecipeBlockers(presentationOnly),
      }),
    ).toBe(true);

    const withRecipeBlocker = [
      ...presentationOnly,
      { scope: 'COMMON', code: 'MISSING_NUTRITION_DATA' },
    ];
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: null,
        blockerCount: countRecipeBlockers(withRecipeBlocker),
      }),
    ).toBe(false);
  });
});

describe('countRecipeBlockers', () => {
  it('只数配方相关阻断：展示项不算，缺 scope 按真阻断算', () => {
    const blockers = [
      { scope: 'PRESENTATION', code: 'COVER_IMAGE_REQUIRED' },
      { scope: 'COMMON', code: 'MISSING_NUTRITION_DATA' },
      { scope: 'ORDER', code: 'CUSTOMER_DOG_REQUIRED' },
      { code: 'LEGACY_BLOCKER_WITHOUT_SCOPE' },
    ];
    expect(countRecipeBlockers(blockers)).toBe(3);
    // 只有展示项时等于没有配方相关阻断。
    const presentationOnly = [
      { scope: 'PRESENTATION', code: 'COVER_TITLE_REQUIRED' },
    ];
    expect(countRecipeBlockers(presentationOnly)).toBe(0);
    expect(countRecipeBlockers([])).toBe(0);
    expect(countRecipeBlockers(null)).toBe(0);
    expect(countRecipeBlockers(undefined)).toBe(0);
  });
});

describe('scanDesignRationaleClaims', () => {
  it('只拦功效宣称，不拦疾病名与过敏原', () => {
    expect(scanDesignRationaleClaims('档案里记录它有肾病，对鸡肉过敏')).toEqual(
      [],
    );
    expect(scanDesignRationaleClaims('这段能改善肠胃、增强免疫')).toEqual([
      '改善',
      '增强免疫',
    ]);
  });
});

describe('设计思路系统提示词', () => {
  it('要求 300~600 字、只用给定资料、禁止功效承诺与内部术语', () => {
    const prompt = buildDesignRationaleSystemPrompt();
    expect(prompt).toContain('300~600 个汉字');
    expect(prompt).toContain('只使用下面提供的资料');
    expect(prompt).toContain('禁止出现：治疗、治愈、疗效');
    expect(prompt).toContain('Table III-3a');
    expect(prompt).toContain('输出 JSON');
    expect(prompt).not.toContain('sellingPoint');
  });
});
