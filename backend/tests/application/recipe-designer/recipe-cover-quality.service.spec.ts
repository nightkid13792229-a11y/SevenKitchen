import {
  parseCoverQualityResponse,
  RecipeCoverQualityService,
} from 'src/application/recipe-designer/recipe-cover-quality.service';

describe('parseCoverQualityResponse', () => {
  it('高分且无致命缺陷时判定通过', () => {
    const report = parseCoverQualityResponse({
      pass: true,
      score: 9,
      criticalDefects: [],
      fixInstruction: '',
    });

    expect(report).toEqual({
      pass: true,
      score: 9,
      criticalDefects: [],
      fixInstruction: '',
      skipped: false,
    });
  });

  it('只要有致命缺陷或分数低于 7，即使模型写了 pass=true 也强制判不通过', () => {
    const report = parseCoverQualityResponse({
      pass: true,
      score: 8,
      criticalDefects: ['三文鱼柳长了鱼头', '右下角有空碗'],
      fixInstruction: '改画无鱼头的厚切三文鱼排，移除右下角空碗',
    });

    expect(report.pass).toBe(false);
    expect(report.criticalDefects).toEqual(['三文鱼柳长了鱼头', '右下角有空碗']);
    expect(report.fixInstruction).toBe('改画无鱼头的厚切三文鱼排，移除右下角空碗');
  });
});

describe('RecipeCoverQualityService', () => {
  const configService = {
    getEnabledDeepSeekRuntimeConfig: jest.fn(),
  };
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    configService.getEnabledDeepSeekRuntimeConfig.mockResolvedValue({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'deepseek-key',
      requestTimeoutMs: 30000,
    });
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('调用多模态视觉审图并返回结构化质检报告', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                pass: false,
                score: 5,
                criticalDefects: ['三文鱼排接了鱼头'],
                fixInstruction: '改成厚切带皮三文鱼排，绝不画鱼头',
              }),
            },
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const service = new RecipeCoverQualityService(configService as never);
    const report = await service.inspect({
      imageBuffer: Buffer.from('fake-jpeg-bytes'),
      expectedIngredients: ['牛霖', '三文鱼', '南瓜'],
      heroName: '牛霖',
    });

    expect(report.skipped).toBe(false);
    expect(report.pass).toBe(false);
    expect(report.score).toBe(5);
    expect(report.fixInstruction).toContain('三文鱼排');
  });

  it('视觉调用失败或模型不支持看图时温和降级放行，绝不抛错阻断', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'image_url unsupported' } }),
    })) as unknown as typeof fetch;

    const service = new RecipeCoverQualityService(configService as never);
    const report = await service.inspect({
      imageBuffer: Buffer.from('fake-jpeg-bytes'),
      expectedIngredients: ['牛霖'],
      heroName: '牛霖',
    });

    expect(report).toEqual({
      pass: true,
      score: null,
      criticalDefects: [],
      fixInstruction: '',
      skipped: true,
    });
  });
});
