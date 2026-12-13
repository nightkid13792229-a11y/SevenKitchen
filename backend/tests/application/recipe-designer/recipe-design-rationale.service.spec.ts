import { BadRequestException } from '@nestjs/common';

const callDeepSeekJson = jest.fn();

jest.mock('src/application/recipe-designer/deepseek-chat', () => ({
  callDeepSeekJson: (...args: unknown[]) => callDeepSeekJson(...args),
}));

import {
  createDefaultDesignRationaleSettings,
  MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
  normalizeDesignRationaleSettings,
} from 'src/application/recipe-designer/design-rationale-config';
import {
  DESIGN_RATIONALE_MAX_LENGTH,
  DESIGN_RATIONALE_MIN_LENGTH,
  RECIPE_DESIGN_RATIONALE_PURPOSE,
  RecipeDesignRationaleService,
  buildDesignRationaleSystemPrompt,
  countRecipeBlockers,
  scanDesignRationaleClaims,
  scanDesignRationaleInternalTerms,
  shouldAutoWriteDesignRationale,
} from 'src/application/recipe-designer/recipe-design-rationale.service';

/**
 * 定制食谱「设计思路」生成服务（2026-11-29 初版，2026-12-07 解耦升级）。
 *
 * 覆盖：
 *  · 正常输出：trim、CRLF 归一化、返回 provider；
 *  · 解耦配置生效：温度、思考开关、重试次数、字数上下限、功效禁用词、内部术语屏蔽词、6 项资料开关；
 *  · 运行时护栏自动拼接：系统提示词即使被自定义，依然自动附带防注入与严格 JSON 输出要求；
 *  · 资料补齐：宏量比例、评估明细、中文补剂名、食谱名、同单/历史食谱、喂食参考、问卷补充说明、过滤已删除食材的旧选材理由；
 *  · 临时修改意见（instruction）重写；
 *  · 安全与边界：截断超长文本、不带附件 URL、按本单 uuid 取问卷、并发锁、非 ORDER/无爱犬拒绝。
 */

const STAFF_ACCESS = { userId: 'staff-1', role: 'STAFF' as const };

const LONG_RATIONALE = [
  '【设计出发点】结合档案里记录的豆豆有过胰腺炎且对鸡肉过敏，本次定制以控脂减负、避开已知过敏原为核心切入点。',
  '【营养策略】整份食谱参照 FEDIAF 2025 成犬标准设计，热量密度控制在温和区间，保证优质蛋白供给的同时适度收紧脂肪比例。',
  '【选材与避坑】主蛋白选用避开过敏原的鸭胸肉，搭配南瓜与糙米提供温和碳水和膳食纤维，其余基础微量营养素按需补齐。',
  '【取舍与贴士】为控制脂肪选择了更精瘦的肉类部位，首次换食建议循序过渡，具体每餐克数请参考下方喂食建议。',
].join('\n\n');

const PLAN = {
  summary: '成犬维持，控脂为主',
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
    {
      kind: 'FOOD' as const,
      name: '三文鱼',
      foodCategory: 'FISH',
      reason: '早期备选，后来已被营养师手动删掉',
      dataStatus: 'AVAILABLE' as const,
    },
  ],
  notes: '补剂等评估出缺口后再补',
};

const ASSESSMENT = {
  overallStatus: 'COMPLIANT',
  summary: { compliant: 30, deficient: 1, excess: 1, missingData: 0 },
  energyDensityKcalPerKg: 1100,
  macroMetrics: {
    crudeProtein: { total: 14, per1000Kcal: 127, dryMatterPercent: 42.3 },
    crudeFat: { total: 3.5, per1000Kcal: 31.8, dryMatterPercent: 10.6 },
    carbohydrate: { total: 10, per1000Kcal: 90.9, dryMatterPercent: 30.3 },
    fiber: { total: 1.5, per1000Kcal: 13.6, dryMatterPercent: 4.5 },
    moisture: { total: 67, per1000Kcal: null, dryMatterPercent: null },
  },
  nutrients: {
    calcium: { total: 1200, per1000Kcal: 1090 },
    phosphorus: { total: 960, per1000Kcal: 872 },
  },
  entries: [
    { nutrientKey: 'vitaminE', label: '维生素 E', status: 'DEFICIENT' },
    { nutrientKey: 'sodium', label: '钠', status: 'EXCESS' },
    { nutrientKey: 'calcium', label: '钙', status: 'COMPLIANT' },
  ],
};

function draftRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'draft-1',
    name: '鸭胸南瓜控脂餐',
    customerDogId: 'dog-1',
    nutritionStandard: 'FEDIAF_2025',
    energyDensityKcalPerKg: 1100,
    designRationale: null,
    series: {
      id: 'series-1',
      name: '鸭肉成犬配方',
      designMode: 'ORDER',
      orderId: 'order-uuid-b',
      orderQuantity: 2,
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
        ingredient: { id: 'ing-1', name: '鸭肉', type: 'FOOD', category: 'MEAT' },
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
        ingredient: { id: 'ing-2', name: '蛋壳钙粉', type: 'SUPPLEMENT' },
        nutritionFood: { id: 'food-2', name: '钙粉', displayNameZh: '蛋壳钙粉' },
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
    historyRecipes: [
      {
        id: 'hist-1',
        name: '兔肉红薯餐',
        kind: 'FINISHED',
        date: '2026-10-15T00:00:00.000Z',
        status: 'COMPLETED',
        ingredients: [{ name: '去骨兔肉', amount: '50%' }],
        macros: [],
      },
    ],
    sameOrderRecipes: [
      {
        id: 'same-1',
        name: '鹿肉西蓝花餐',
        kind: 'ORDER',
        date: '2026-12-06T00:00:00.000Z',
        status: 'READY',
        ingredients: [
          { name: '鹿肉', amount: '55%' },
          { name: '西蓝花', amount: '15%' },
        ],
        macros: [],
      },
    ],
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
      currentFoodOther: '偶尔加煮鸡蛋',
      changeReasons: ['想换成鲜食'],
      changeReasonOther: '想减少油腻感',
      stomachConditions: ['软便'],
      stomachOther: '换粮容易咕噜叫',
      allergyStatus: 'HAS_ALLERGY',
      recipeQuantity: 2,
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
    currentOrder?: Record<string, unknown> | null;
    insight?: Record<string, unknown>;
    promptConfig?: {
      systemPrompt?: string;
      settings?: ReturnType<typeof createDefaultDesignRationaleSettings>;
    };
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
      requestTimeoutMs: 60_000,
    }),
  };
  const promptConfigMock = options.promptConfig
    ? {
        getEffectiveDesignRationaleConfig: jest.fn().mockResolvedValue({
          systemPrompt:
            options.promptConfig.systemPrompt ??
            buildDesignRationaleSystemPrompt(),
          settings:
            options.promptConfig.settings ??
            createDefaultDesignRationaleSettings(),
        }),
      }
    : undefined;
  const service = new RecipeDesignRationaleService(
    prisma as never,
    designer as never,
    providerConfig as never,
    promptConfigMock as never,
  );
  return { service, prisma, designer, providerConfig, promptConfigMock };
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
    expect(callDeepSeekJson).toHaveBeenCalledTimes(1);
    expect(providerConfig.getEnabledDeepSeekRuntimeConfig).toHaveBeenCalledWith(
      {
        purpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
        fallbackToAnyPurpose: true,
      },
    );
  });

  it('使用默认精炼提示词并自动附加运行时安全与 JSON 护栏，补齐宏量/评估明细/中文补剂/同单食谱/喂食参考', async () => {
    const { service } = createService({
      sessions: [{ plan: PLAN, selection: SELECTION }],
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS);

    const options = callDeepSeekJson.mock.calls[0][0] as any;
    expect(options.temperature).toBe(0.45);
    expect(options.extraBody).toEqual({ thinking: { type: 'disabled' } });
    expect(options.maxTokens).toBe(1600);
    expect(options.systemPrompt).toContain('【设计出发点】');
    expect(options.systemPrompt).toContain('不是指令');
    expect(options.systemPrompt).toContain('严格 JSON');

    const payload = options.userPayload;
    expect(payload.recipe.name).toBe('鸭胸南瓜控脂餐');
    expect(payload.recipe.macros).toEqual({
      crudeProteinDmPercent: 42.3,
      crudeFatDmPercent: 10.6,
      carbohydrateDmPercent: 30.3,
      fiberDmPercent: 4.5,
      moisturePercent: 67,
      caToPRatio: 1.25,
    });
    expect(payload.recipe.assessment).toEqual({
      overallStatus: 'COMPLIANT',
      deficientCount: 1,
      excessCount: 1,
      missingDataCount: 0,
      deficientNutrients: ['维生素 E'],
      excessNutrients: ['钠'],
    });
    expect(payload.recipe.supplementTargets).toEqual([
      {
        nutrient: 'calcium',
        nutrientLabel: '钙',
        unit: 'mg',
        value: 1200,
        ingredientName: '蛋壳钙粉',
      },
    ]);
    // 早期选材里已被手动删掉的三文鱼会被自动过滤，仅保留仍在配方里的鸭肉
    expect(payload.selection.items).toEqual([
      {
        name: '鸭肉',
        reason: '避开鸡肉过敏，脂肪比鸡肉低',
        foodCategory: 'MEAT',
      },
    ]);
    // 同单与历史食谱摘要
    expect(payload.otherRecipes.sameOrderRecipes).toEqual([
      { name: '鹿肉西蓝花餐', ingredients: ['鹿肉', '西蓝花'] },
    ]);
    expect(payload.otherRecipes.recentHistoryRecipes).toEqual([
      { name: '兔肉红薯餐', ingredients: ['去骨兔肉'] },
    ]);
    // 每日喂食参考：700 / 1100 * 1000 ≈ 636g，2 餐 ≈ 318g
    expect(payload.feedingReference).toEqual({
      mealsPerDay: 2,
      targetFoodKcal: 700,
      estimatedDailyGrams: 636,
      estimatedPerMealGrams: 318,
    });
    // 问卷补充说明字段不再丢失
    expect(payload.ownerInput.currentFoodOther).toBe('偶尔加煮鸡蛋');
    expect(payload.ownerInput.changeReasonOther).toBe('想减少油腻感');
    expect(payload.ownerInput.stomachOther).toBe('换粮容易咕噜叫');
    expect(payload.ownerInput.allergyStatus).toBe('HAS_ALLERGY');
  });

  it('配置抽屉解耦参数全部生效：自定义温度、思考开关、重试次数、字数范围、自定义禁用词与资料开关', async () => {
    const customSettings = normalizeDesignRationaleSettings({
      temperature: 0.7,
      enableThinking: true,
      maxRetries: 2,
      minLength: 80,
      maxLength: 500,
      forbiddenClaims: ['奇迹'],
      forbiddenInternalTerms: ['内部代号'],
      dataSources: {
        dogAndHealth: true,
        ownerQuestionnaire: false,
        recipeAndNutrition: true,
        planAndSelection: false,
        otherRecipes: false,
        feedingReference: false,
      },
    });
    const { service, prisma } = createService({
      sessions: [{ plan: PLAN, selection: SELECTION }],
      promptConfig: {
        systemPrompt: '自定义极简风格提示词（刻意不写 JSON 格式）',
        settings: customSettings,
      },
    });

    const shortClean =
      '【设计出发点】结合档案里记录的胰腺炎史与对鸡肉的过敏记录，本次定制以控脂减负、避开过敏原为重点。\n\n【选材与贴士】主蛋白选用温和易消化的鸭胸肉并搭配南瓜，首次换食建议循序过渡，具体克数参考下方喂食建议。';
    callDeepSeekJson.mockResolvedValue({ rationale: shortClean });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(shortClean);
    const options = callDeepSeekJson.mock.calls[0][0] as any;
    expect(options.temperature).toBe(0.7);
    expect(options.extraBody).toBeUndefined();
    expect(options.maxTokens).toBe(4096);
    // 管理员没写 JSON 指令，运行时护栏自动补齐
    expect(options.systemPrompt).toContain('自定义极简风格提示词');
    expect(options.systemPrompt).toContain('严格 JSON');
    // 关闭的资料开关不会出现在 payload 且不额外查库
    expect(prisma.recipeDesignAgentSession.findMany).not.toHaveBeenCalled();
    expect(prisma.customRecipeOrder.findFirst).not.toHaveBeenCalled();
    expect(options.userPayload.ownerInput).toBeUndefined();
    expect(options.userPayload.plan).toBeUndefined();
    expect(options.userPayload.selection).toBeUndefined();
    expect(options.userPayload.otherRecipes).toBeUndefined();
    expect(options.userPayload.feedingReference).toBeUndefined();
    expect(options.userPayload.dog).toBeDefined();
    expect(options.userPayload.recipe).toBeDefined();
  });

  it('支持传入临时修改意见（instruction）并在已有设计思路基础上改写', async () => {
    const { service } = createService({
      draft: { designRationale: '旧版设计思路内容' },
    });
    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });

    await service.generateForDraft('draft-1', STAFF_ACCESS, {
      instruction: '把控脂原因放第一段，语气再温和一点',
    });

    const options = callDeepSeekJson.mock.calls[0][0] as any;
    expect(options.systemPrompt).toContain('editInstruction');
    expect(options.userPayload.editInstruction).toBe(
      '把控脂原因放第一段，语气再温和一点',
    );
    expect(options.userPayload.currentRationale).toBe('旧版设计思路内容');
  });

  it('模型超时尊重后台配置并在 5s～180s 安全区间内钳位', async () => {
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
      expect.objectContaining({ requestTimeoutMs: 90_000 }),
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
    await new Promise((resolve) => setImmediate(resolve));

    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('设计思路正在生成，请稍候');

    resolveModel({ rationale: LONG_RATIONALE });
    await expect(first).resolves.toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });

    callDeepSeekJson.mockResolvedValue({ rationale: LONG_RATIONALE });
    await expect(
      service.generateForDraft('draft-1', STAFF_ACCESS),
    ).resolves.toEqual({
      designRationale: LONG_RATIONALE,
      provider: 'deepseek',
    });
  });

  it('payload 只带白名单字段，不整包透传洞察与附件 URL', async () => {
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
  });

  it('本单问卷按草稿所属订单 uuid 取值，查不到时回退洞察', async () => {
    const { service, prisma } = createService({
      currentOrder: {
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
    const payload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(payload.ownerInput.targetGoal).toBe('LOSE_WEIGHT');
    expect(payload.ownerInput.additionalNotes).toBe('本单备注：想减重');
  });

  it('太短时带 revision.reasons 重试一次，第二次合格就用第二版', async () => {
    const { service } = createService();
    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: '太短了' })
      .mockResolvedValueOnce({ rationale: LONG_RATIONALE });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(LONG_RATIONALE);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
    const secondPayload = (callDeepSeekJson.mock.calls[1][0] as any)
      .userPayload;
    expect(secondPayload.revision.reasons).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`${DESIGN_RATIONALE_MIN_LENGTH}`),
      ]),
    );
  });

  it('命中功效禁用词或内部术语 → 自动重试，两次均命中则拒绝并报出命中词', async () => {
    const { service } = createService();
    const withBadTerms = `${LONG_RATIONALE}\n\n另外这份可以治疗肠胃问题，参考 Table III-3a。`;
    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: withBadTerms })
      .mockResolvedValueOnce({ rationale: withBadTerms });

    const generation = service.generateForDraft('draft-1', STAFF_ACCESS);

    await expect(generation).rejects.toBeInstanceOf(BadRequestException);
    await expect(generation).rejects.toThrow('治疗');
    await expect(generation).rejects.toThrow('Table III-3a');
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
  });

  it('低活动成年犬、单份订单、原本吃鲜食且肠胃正常：精准传参并在误称老年犬/同单食谱/7-10天换粮时自动重试纠正', async () => {
    const { service } = createService({
      draft: {
        series: {
          id: 'series-1',
          name: '牛肉三文鱼小米',
          designMode: 'ORDER',
          orderId: 'order-single-1',
          orderQuantity: 1,
        },
      },
      insight: {
        dog: {
          ...insightRecord().dog,
          name: '财宝',
          breedName: '约克夏',
          ageMonths: 47,
          activityLevel: 'LOW',
          lifeStageLabel: '低活动成犬 / 老年版',
          actualLifeStage: 'ADULT',
          actualLifeStageLabel: '成年犬',
        },
        sameOrderRecipes: [],
        historyRecipes: [
          {
            id: 'hist-pork',
            name: '均衡配方｜糙米南瓜猪里脊',
            kind: 'CUSTOM',
            date: '2026-11-17T00:00:00.000Z',
            status: 'COMPLETED',
            ingredients: [{ name: '猪里脊', amount: '45%' }],
            macros: [],
          },
        ],
        customRecipeOrder: {
          ...insightRecord().customRecipeOrder,
          recipeQuantity: 1,
          currentFoodMain: 'HOMEMADE',
          currentFoodOther: null,
          stomachConditions: ['NORMAL'],
          stomachOther: null,
          changeReasons: ['HEALTHIER'],
        },
      },
    });

    const badFirst = [
      '【设计出发点】财宝是小型老年犬，结合档案里记录的胆泥淤积史，本次重点围绕控脂与温和蛋白展开设计。',
      '【营养策略】遵循 FEDIAF 2025 成犬标准，控制脂肪比例以减轻消化代谢负担，适合老年犬的肠胃特点。',
      '【选材与避坑】主蛋白选用牛霖与三文鱼，与同单其他食谱相比，与猪肉配方形成蛋白轮换，丰富日常风味。',
      '【取舍与贴士】换食请用 7-10 天逐步过渡，并参考下方喂食建议按体况微调。',
    ].join('\n\n');

    const cleanSecond = [
      '【设计出发点】结合档案里记录的胆泥淤积史与多种可疑过敏原，本次针对低活动量成年犬财宝的体况维持目标，重点围绕控脂减负与避开过敏原展开。',
      '【营养策略】遵循 FEDIAF 2025 成犬营养标准，采用适中热量密度与温和蛋白水平，脂肪适度收紧以减轻代谢负担，整份配方营养指标全部达标。',
      '【选材与避坑】核心肉源选用低脂牛霖搭配三文鱼，避开已知过敏原，并与此前定制过的猪肉配方形成蛋白与风味轮换；其余关键微量营养素按需补齐。',
      '【取舍与贴士】为兼顾控脂与营养全面精选了瘦肉部位，新配方调整了食材结构，前 2-3 天留意便便与食欲，按下方喂食建议温热分餐即可。',
    ].join('\n\n');

    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: badFirst })
      .mockResolvedValueOnce({ rationale: cleanSecond });

    const result = await service.generateForDraft('draft-1', STAFF_ACCESS);

    expect(result.designRationale).toBe(cleanSecond);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);

    const firstPayload = (callDeepSeekJson.mock.calls[0][0] as any).userPayload;
    expect(firstPayload.dog.actualLifeStage).toBe('ADULT');
    expect(firstPayload.dog.actualLifeStageLabel).toBe('成年犬');
    expect(firstPayload.dog.activityLevelLabel).toBe('低活动量');
    expect(firstPayload.dog.nutritionStandardStageLabel).toBe(
      '低活动成犬 / 老年版',
    );
    expect(firstPayload.dog.lifeStageLabel).toBeUndefined();
    expect(firstPayload.otherRecipes.isSingleRecipeOrder).toBe(true);
    expect(firstPayload.otherRecipes.orderRecipeQuantity).toBe(1);
    expect(firstPayload.otherRecipes.sameOrderRecipes).toEqual([]);
    expect(firstPayload.otherRecipes.recentHistoryRecipes).toEqual([
      { name: '均衡配方｜糙米南瓜猪里脊', ingredients: ['猪里脊'] },
    ]);
    expect(firstPayload.ownerInput.currentFoodMainLabel).toBe('自制/商业鲜食');
    expect(firstPayload.ownerInput.stomachConditionLabels).toEqual(['正常']);
    expect(firstPayload.ownerInput.transitionGuidance).toContain('不要套用7-10天');

    const retryReasons = (callDeepSeekJson.mock.calls[1][0] as any).userPayload
      .revision.reasons as string[];
    expect(retryReasons.some((r) => r.includes('并非老年犬'))).toBe(true);
    expect(retryReasons.some((r) => r.includes('单份定制订单'))).toBe(true);
    expect(retryReasons.some((r) => r.includes('7-10天换粮过渡'))).toBe(true);
  });

  it('CATALOG 草稿或未绑定爱犬 → 直接拒绝，不调用模型', async () => {
    const { service: catalogSvc } = createService({
      draft: {
        series: { id: 'series-1', name: '产品线', designMode: 'CATALOG' },
      },
    });
    await expect(
      catalogSvc.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('只有订单定制的食谱才有设计思路');

    const { service: noDogSvc } = createService({
      draft: { customerDogId: null },
    });
    await expect(
      noDogSvc.generateForDraft('draft-1', STAFF_ACCESS),
    ).rejects.toThrow('这张订单没有绑定爱犬');
    expect(callDeepSeekJson).not.toHaveBeenCalled();
  });
});

describe('shouldAutoWriteDesignRationale & countRecipeBlockers', () => {
  it('ORDER + 空内容 + 0 配方阻断才 true', () => {
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: null,
        blockerCount: 0,
      }),
    ).toBe(true);
    expect(
      shouldAutoWriteDesignRationale({
        designMode: 'ORDER',
        existing: '已有内容',
        blockerCount: 0,
      }),
    ).toBe(false);
    expect(
      countRecipeBlockers([
        { scope: 'PRESENTATION' },
        { scope: 'COMMON' },
        {},
      ]),
    ).toBe(2);
  });
});

describe('合规扫描与默认规范', () => {
  it('功效词默认拦高风险医疗承诺与药物/激素词、不拦客观疾病名与过敏原及温和词「改善」「低敏」', () => {
    expect(
      scanDesignRationaleClaims(
        '档案里记录它对牛肉过敏、有胆泥淤积记录与肾病史，选用低敏温和食材改善口感',
      ),
    ).toEqual([]);
    expect(scanDesignRationaleClaims('这份食谱可以治疗肾病、增强免疫')).toEqual(
      ['治疗', '增强免疫'],
    );
    expect(
      scanDesignRationaleClaims(
        '考虑长期使用激素、类固醇或抗生素、止痛药与处方药，日常无需口服或注射',
      ),
    ).toEqual(
      expect.arrayContaining([
        '处方',
        '处方药',
        '激素',
        '类固醇',
        '抗生素',
        '止痛药',
        '口服',
        '注射',
      ]),
    );
  });

  it('历史生产库旧版 17 词 forbiddenClaims 不能击穿 7 个新增高风险药物底线词，同时保留非药物疗效词可删性', async () => {
    const LEGACY_17_CLAIMS = [
      '治疗',
      '治愈',
      '疗效',
      '药效',
      '处方',
      '预防',
      '增强免疫',
      '提高免疫力',
      '抗炎',
      '消炎',
      '排毒',
      '护肝',
      '护肾',
      '脱敏',
      '药物',
      '用药',
      '吃药',
    ];
    const SEVEN_NEW_MED_CLAIMS = [
      '处方药',
      '激素',
      '类固醇',
      '抗生素',
      '止痛药',
      '口服',
      '注射',
    ];

    const normalized = normalizeDesignRationaleSettings({
      forbiddenClaims: LEGACY_17_CLAIMS,
    });
    expect(normalized.forbiddenClaims).toEqual(
      expect.arrayContaining([
        ...LEGACY_17_CLAIMS,
        ...MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
      ]),
    );

    const hits = scanDesignRationaleClaims(
      '考虑长期使用激素、类固醇、抗生素、止痛药与处方药，日常无需口服或注射。',
      LEGACY_17_CLAIMS,
    );
    expect(hits).toEqual(expect.arrayContaining(SEVEN_NEW_MED_CLAIMS));

    // 管理员主动删掉“护肝/抗炎”等非药物疗效词时，允许生效，但强制药物底线仍全部保留
    const customTrimmed = normalizeDesignRationaleSettings({
      forbiddenClaims: ['治疗'],
    });
    expect(customTrimmed.forbiddenClaims).not.toContain('护肝');
    expect(customTrimmed.forbiddenClaims).not.toContain('抗炎');
    expect(customTrimmed.forbiddenClaims).toEqual(
      expect.arrayContaining([...MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS]),
    );
    expect(
      scanDesignRationaleClaims('选用清淡食材护肝抗炎，不含激素。', ['治疗']),
    ).toEqual(['激素']);

    // 生成服务即使直接收到未经归一化的旧版 17 词配置，仍会强制拦截新增 7 词并触发重试
    const { service } = createService({
      promptConfig: {
        settings: {
          ...createDefaultDesignRationaleSettings(),
          forbiddenClaims: [...LEGACY_17_CLAIMS],
        },
      },
    });
    const leakedWithSteroid = `${LONG_RATIONALE}\n\n注：结合长期使用激素与口服抗生素背景。`;
    callDeepSeekJson
      .mockResolvedValueOnce({ rationale: leakedWithSteroid })
      .mockResolvedValueOnce({ rationale: LONG_RATIONALE });

    const generated = await service.generateForDraft('draft-1', STAFF_ACCESS);
    expect(generated.designRationale).toBe(LONG_RATIONALE);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
    const retryReasons = (callDeepSeekJson.mock.calls[1][0] as any).userPayload
      .revision.reasons as string[];
    expect(retryReasons.some((r) => r.includes('激素'))).toBe(true);
    expect(retryReasons.some((r) => r.includes('抗生素'))).toBe(true);
    expect(retryReasons.some((r) => r.includes('口服'))).toBe(true);
  });

  it('内部术语扫描不区分英文大小写', () => {
    expect(
      scanDesignRationaleInternalTerms('依据 table iii-3a 设定的硬约束与待确认项'),
    ).toEqual(['Table III-3a', '待确认', '硬约束']);
  });

  it('新版默认写作规范提示词包含 4 段精炼要求与引导小标题，且不含技术 JSON 指令', () => {
    const prompt = buildDesignRationaleSystemPrompt();
    expect(prompt).toContain('260～450 字');
    expect(prompt).toContain('【设计出发点】');
    expect(prompt).toContain('【营养策略】');
    expect(prompt).toContain('【选材与避坑】');
    expect(prompt).toContain('【取舍与贴士】');
    expect(prompt).not.toContain('输出 JSON');
    expect(prompt).not.toContain('sellingPoint');
    expect(DESIGN_RATIONALE_MAX_LENGTH).toBe(2000);
  });
});
