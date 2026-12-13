import {
  PlanAdvisoryReviewerService,
  RECIPE_PLAN_ADVISORY_REVIEW_PURPOSE,
  buildCompactReviewPayload,
  type AdvisoryJsonCaller,
} from '../../../src/application/recipe-designer/agent/plan-advisory-reviewer.service';
import type { AgentNutritionPlan } from '../../../src/application/recipe-designer/agent/propose-plan';

const baseConfig = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-v4-flash',
  apiKey: 'sk-test-key',
  requestTimeoutMs: 60000,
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
  it('正常稳健方案返回 PASSED（0 条提醒）并记录耗时', async () => {
    const caller: AdvisoryJsonCaller = jest.fn().mockResolvedValue({
      notes: [],
    });
    const reviewer = new PlanAdvisoryReviewerService(undefined, caller);

    const result = await reviewer.review({
      plan: healthyDogPlan,
      flow: 'ORDER',
      designContextJson: JSON.stringify({
        dog: { name: 'LuLu', breedName: '比熊', bcsScore: 3, currentWeightKg: 4.2 },
        customRecipeOrder: { remark: '去年有过胆泥淤积' },
      }),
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
