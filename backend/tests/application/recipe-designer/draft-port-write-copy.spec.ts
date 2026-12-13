import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';

describe('RecipeDraftPort.writeCopy', () => {
  function createPort(
    overrides: Record<string, jest.Mock> = {},
    designMode: 'ORDER' | 'CATALOG' = 'CATALOG',
  ) {
    const designer = {
      getDraft: jest.fn().mockResolvedValue({ series: { id: 'series-1' } }),
      renameSeries: jest.fn().mockResolvedValue({}),
      updateDraftPresentation: jest.fn().mockResolvedValue({}),
      updateDraft: jest.fn().mockResolvedValue({}),
      ...overrides,
    };
    return {
      port: new RecipeDraftPort(
        designer as any,
        {} as any,
        'draft-1',
        designMode,
      ),
      designer,
    };
  }

  it('命中违规词时在写库前就报错', async () => {
    const { port, designer } = createPort();

    await expect(
      port.writeCopy({ description: '本配方可以治疗肾病' }),
    ).rejects.toMatchObject({ code: 'COPY_COMPLIANCE' });
    expect(designer.getDraft).not.toHaveBeenCalled();
    expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('名称超过 12 个字时提前报错', async () => {
    const { port } = createPort();

    await expect(
      port.writeCopy({ name: '低脂鸡胸南瓜营养主食定制餐' }),
    ).rejects.toMatchObject({ code: 'NAME_TOO_LONG' });
  });

  it('合法文案写名称和展示资料（不含已下线的封面标题）', async () => {
    const { port, designer } = createPort();

    const changed = await port.writeCopy({
      name: '低脂鸭肉南瓜',
      sellingPoint: '鲜肉配方，日常维持',
      description: '鸭肉与南瓜搭配，适合日常喂养。',
    });

    expect(changed).toEqual(['名称', '卖点', '描述']);
    expect(designer.renameSeries).toHaveBeenCalledWith(
      'series-1',
      { name: '低脂鸭肉南瓜' },
      {},
    );
    expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
      'draft-1',
      {
        sellingPoint: '鲜肉配方，日常维持',
        description: '鸭肉与南瓜搭配，适合日常喂养。',
      },
      {},
    );
    expect(designer.updateDraftPresentation.mock.calls[0][1]).not.toHaveProperty(
      'coverTitle',
    );
  });

  it('ORDER 草稿只收到卖点时不写展示资料', async () => {
    const { port, designer } = createPort({}, 'ORDER');

    const changed = await port.writeCopy({ sellingPoint: '含鸡肉，日常维持' });

    expect(changed).toEqual([]);
    expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('ORDER 草稿的卖点不参与禁用词扫描', async () => {
    const { port, designer } = createPort({}, 'ORDER');

    await expect(port.writeCopy({ sellingPoint: '针对肾病' })).resolves.toEqual(
      [],
    );
    expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('ORDER 草稿仍写名称和描述，但不写卖点', async () => {
    const { port, designer } = createPort({}, 'ORDER');

    const changed = await port.writeCopy({
      name: '低脂鸭肉南瓜',
      sellingPoint: '鲜肉配方，日常维持',
      description: '鸭肉与南瓜搭配，适合日常喂养。',
    });

    expect(changed).toEqual(['名称', '描述']);
    expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
      'draft-1',
      {
        description: '鸭肉与南瓜搭配，适合日常喂养。',
      },
      {},
    );
  });
});

describe('RecipeDraftPort.updateDesignRationale（封堵漏口 C · 定制线专属口径）', () => {
  function createPort(overrides: Record<string, jest.Mock> = {}) {
    const designer = {
      getDraft: jest.fn().mockResolvedValue({ series: { id: 'series-1' } }),
      updateDraftPresentation: jest.fn().mockResolvedValue({}),
      ...overrides,
    };
    return {
      port: new RecipeDraftPort(
        designer as any,
        {} as any,
        'draft-1',
        'ORDER',
      ),
      designer,
    };
  }

  it('客观提及顾客档案里的“对牛肉过敏”“有胆泥淤积记录”“胰腺炎病史”正常放行，不被产品线词表误拦', async () => {
    const { port, designer } = createPort();
    const rationale =
      '结合档案中记录爱犬对牛肉过敏、有胆泥淤积记录以及既往胰腺炎病史，本次配方避开牛肉，选用鸭胸肉与南瓜搭配温和控脂。';

    const res = await port.updateDesignRationale(rationale);
    expect(res).toEqual({ designRationale: rationale });
    expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
      'draft-1',
      { designRationale: rationale },
      {},
    );
  });

  it('命中激素/处方/抗生素/口服/注射等高风险药物词时拦截报错且不写库', async () => {
    const { port, designer } = createPort();
    for (const bad of [
      '考虑爱犬长期使用激素，本次降低脂肪。',
      '本配方不做低脂处方级限制。',
      '避免与抗生素同餐影响吸收。',
      '日常无需口服或注射任何药物。',
    ]) {
      await expect(port.updateDesignRationale(bad)).rejects.toMatchObject({
        code: 'COPY_COMPLIANCE',
      });
    }
    expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
  });

  it('优先使用后台可配置的定制线禁用词表', async () => {
    const { port, designer } = createPort({
      resolveDesignRationaleForbiddenClaims: jest
        .fn()
        .mockResolvedValue(['激素', '自定义禁词']),
    });

    await expect(
      port.updateDesignRationale('这份方案包含自定义禁词，不应通过。'),
    ).rejects.toMatchObject({ code: 'COPY_COMPLIANCE' });
    expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
  });
});
