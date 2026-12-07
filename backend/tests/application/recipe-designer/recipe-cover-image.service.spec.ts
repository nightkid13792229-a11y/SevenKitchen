import { RecipeCoverImageService } from 'src/application/recipe-designer/recipe-cover-image.service';

/**
 * 封面生图（2026-12-07 视觉导演 + 3构图 + AI视觉质检闭环版）
 */
describe('RecipeCoverImageService · Seedream + Vision QC', () => {
  const configService = {
    getEnabledProviderRuntimeConfig: jest.fn(),
    getEnabledDeepSeekRuntimeConfig: jest.fn(),
  };
  const cosService = { uploadImage: jest.fn() };
  const imageOptimizationService = { optimizeForUpload: jest.fn() };
  const visualBriefService = { buildForms: jest.fn() };
  const recipeCoverConfigService = { getPromptTemplate: jest.fn() };
  const qualityService = { inspect: jest.fn() };

  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;
  let service: RecipeCoverImageService;
  let uploadSeq = 0;
  let generateSeq = 0;

  beforeEach(() => {
    jest.clearAllMocks();
    uploadSeq = 0;
    generateSeq = 0;

    configService.getEnabledProviderRuntimeConfig.mockResolvedValue({
      provider: 'ARK',
      model: 'doubao-seedream-5-0-pro-260628',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: 'key',
      requestTimeoutMs: 120000,
    });
    configService.getEnabledDeepSeekRuntimeConfig.mockResolvedValue({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'deepseek-key',
      requestTimeoutMs: 30000,
    });
    visualBriefService.buildForms.mockResolvedValue({
      鸭胸: '两块并排平放，鸭皮朝上',
    });
    qualityService.inspect.mockResolvedValue({
      pass: true,
      score: 9,
      criticalDefects: [],
      fixInstruction: '',
      skipped: false,
    });
    cosService.uploadImage.mockImplementation(async () => {
      uploadSeq += 1;
      return {
        url: `https://cos.example.com/recipes/covers/ai-${uploadSeq}.jpg`,
      };
    });
    imageOptimizationService.optimizeForUpload.mockImplementation(
      async (buf: Buffer) => ({
        buffer: Buffer.concat([Buffer.from('opt:'), buf]),
        filename: 'ai-cover-miniapp-cover.jpg',
      }),
    );

    fetchMock = jest.fn(async (url: string) => {
      if (String(url).includes('/images/generations')) {
        generateSeq += 1;
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              data: [
                { url: `https://ark-temp.example.com/${generateSeq}.jpg` },
              ],
            }),
        };
      }
      const seqMatch = String(url).match(/\/(\d+)\.jpg$/);
      const tag = seqMatch ? seqMatch[1] : '0';
      return {
        ok: true,
        arrayBuffer: async () => Buffer.from(`img-${tag}`).buffer,
      };
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    service = new RecipeCoverImageService(
      configService as never,
      cosService as never,
      imageOptimizationService as never,
      visualBriefService as never,
      recipeCoverConfigService as never,
      qualityService as never,
    );
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('默认出一张：精选食材送入 DeepSeek，Seedream 2048x1152 / watermark:false，附带质检评分', async () => {
    const ingredients = [
      { name: '鸭胸', preparationMethod: '鸭胸/生/去皮', ratioPercent: 100 },
    ];

    const result = await service.generate({
      recipeName: '鸭肉南瓜燕麦',
      ingredients,
      layout: 'COVER_16_9',
    });

    expect(visualBriefService.buildForms).toHaveBeenCalledTimes(1);
    const loader = visualBriefService.buildForms.mock.calls[0][0];
    await expect(loader()).resolves.toEqual(ingredients);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      model: 'doubao-seedream-5-0-pro-260628',
      size: '2048x1152',
      response_format: 'url',
      watermark: false,
    });
    expect(body.prompt).toContain(
      '画面中必须且只能出现以下 1 种精选核心食材，严禁添加清单以外的任何食材：鸭胸。',
    );
    expect(body.prompt).toContain('严禁出现任何空碗');
    expect(body.prompt).toContain('鸭胸 — 两块并排平放，鸭皮朝上');

    expect(qualityService.inspect).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      url: 'https://cos.example.com/recipes/covers/ai-1.jpg',
      provider: 'ARK',
      model: 'doubao-seedream-5-0-pro-260628',
    });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].qcScore).toBe(9);
  });

  it('variants=3 时并发出三张：3 套色调且 3 套不同构图，并按质检评分从高到低排序', async () => {
    const ingredients = [
      { name: '牛霖', preparationMethod: '整块', ratioPercent: 42 },
      { name: '南瓜', preparationMethod: '切块', ratioPercent: 18 },
    ];
    visualBriefService.buildForms.mockResolvedValue({
      牛霖: '整块平放，肌理清晰',
      南瓜: '带皮厚切大块',
    });
    qualityService.inspect
      .mockResolvedValueOnce({
        pass: true,
        score: 7,
        criticalDefects: [],
        fixInstruction: '',
        skipped: false,
      })
      .mockResolvedValueOnce({
        pass: true,
        score: 10,
        criticalDefects: [],
        fixInstruction: '',
        skipped: false,
      })
      .mockResolvedValueOnce({
        pass: true,
        score: 8,
        criticalDefects: [],
        fixInstruction: '',
        skipped: false,
      });

    const result = await service.generate({
      recipeName: '牛肉南瓜糙米',
      ingredients,
      layout: 'COVER_16_9',
      variants: 3,
      dedupeKey: 'draft:abc',
    });

    expect(result.candidates).toHaveLength(3);
    expect(new Set(result.candidates.map((item) => item.preset)).size).toBe(3);
    expect(new Set(result.candidates.map((item) => item.skeleton)).size).toBe(3);
    // 评分最高的 10 分排第一，且 result.url 等于最佳图
    expect(result.candidates.map((c) => c.qcScore)).toEqual([10, 8, 7]);
    expect(result.url).toBe(result.candidates[0].url);
  });

  it('质检未通过时附带纠错指令自动定向重画 1 次，并仅上传高分图到 COS', async () => {
    qualityService.inspect
      .mockResolvedValueOnce({
        pass: false,
        score: 4,
        criticalDefects: ['三文鱼柳长鱼头', '右下角出现空碗'],
        fixInstruction: '改画无鱼头的厚切三文鱼排，移除空碗',
        skipped: false,
      })
      .mockResolvedValueOnce({
        pass: true,
        score: 9,
        criticalDefects: [],
        fixInstruction: '',
        skipped: false,
      });

    const result = await service.generate({
      recipeName: '牛霖三文鱼',
      ingredients: [
        { name: '牛霖', ratioPercent: 60 },
        { name: '三文鱼', ratioPercent: 40 },
      ],
      layout: 'COVER_16_9',
      variants: 1,
    });

    const genCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/images/generations'),
    );
    expect(genCalls).toHaveLength(2);
    const retryBody = JSON.parse(genCalls[1][1].body);
    expect(retryBody.prompt).toContain(
      '本次重画必须严格修正以下问题：改画无鱼头的厚切三文鱼排，移除空碗。',
    );
    // 只上传最终保留的那 1 张，不把废片传进 COS
    expect(cosService.uploadImage).toHaveBeenCalledTimes(1);
    expect(result.candidates[0]).toMatchObject({
      qcScore: 9,
      qcRetried: true,
    });
  });

  it('三张里失败一张时，返回其余两张，不整体报错', async () => {
    const ingredients = [
      { name: '牛霖', preparationMethod: '整块', ratioPercent: 100 },
    ];
    let call = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/images/generations')) {
        call += 1;
        if (call === 1) {
          return {
            ok: false,
            status: 500,
            text: async () => JSON.stringify({ message: '模型繁忙' }),
          };
        }
        return {
          ok: true,
          text: async () =>
            JSON.stringify({
              data: [{ url: `https://ark-temp.example.com/${call}.jpg` }],
            }),
        };
      }
      return {
        ok: true,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      };
    });

    const result = await service.generate({
      recipeName: '牛肉南瓜糙米',
      ingredients,
      layout: 'COVER_16_9',
      variants: 3,
    });

    expect(result.candidates).toHaveLength(2);
  });

  it('三张全失败时抛出生图错误', async () => {
    visualBriefService.buildForms.mockResolvedValue({});
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/images/generations')) {
        return {
          ok: false,
          status: 500,
          text: async () => JSON.stringify({ message: '模型繁忙' }),
        };
      }
      return {
        ok: true,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      };
    });

    await expect(
      service.generate({
        recipeName: '牛肉南瓜糙米',
        ingredients: [{ name: '牛霖', ratioPercent: 100 }],
        variants: 2,
      }),
    ).rejects.toThrow('生图失败');
  });

  it('DeepSeek / Ark / 提示词任一缺失时不可用', async () => {
    await expect(service.isAvailable()).resolves.toBe(true);
    expect(configService.getEnabledDeepSeekRuntimeConfig).toHaveBeenCalledWith({
      purpose: 'RECIPE_COVER_PROMPT',
      fallbackToDefault: false,
    });

    configService.getEnabledDeepSeekRuntimeConfig.mockRejectedValueOnce(
      new Error('not configured'),
    );
    await expect(service.isAvailable()).resolves.toBe(false);
  });

  it('没有食材时走旧 prompt 兼容路径，但仍然用 Seedream', async () => {
    await service.generate({
      recipeName: '鸡肉南瓜',
      foodNames: ['鸡肉', '南瓜'],
    });

    expect(visualBriefService.buildForms).not.toHaveBeenCalled();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.prompt).toContain('鸡肉');
    expect(body.size).toBe('2048x1152');
  });
});
