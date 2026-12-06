import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';

describe('RecipeDraftPort editRecipe · update_item / 补剂目标', () => {
  function createPort(overrides: Record<string, jest.Mock> = {}) {
    const designer = {
      getDraft: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'item-1',
            ingredientId: 'ing-1',
            preparationMethod: '牛霖/生/去油',
            ingredient: { name: '牛霖' },
          },
        ],
      }),
      getLatestPreparationMethodText: jest
        .fn()
        .mockResolvedValue('牛霖/生/去油'),
      updateItem: jest.fn().mockResolvedValue({
        id: 'item-1',
        ingredientId: 'ing-1',
        preparationMethod: '生/去筋膜切块',
        ingredient: { name: '牛霖' },
      }),
      addItem: jest.fn().mockResolvedValue({
        id: 'item-2',
        ingredientId: 'ing-2',
        preparationMethod: '生/去筋膜切块',
        ingredient: { name: '牛肉' },
      }),
      removeItem: jest.fn(),
      isSupplementNutritionFoodTarget: jest.fn().mockResolvedValue(false),
      ...overrides,
    };
    const access = { userId: 'u1', role: 'ADMIN' } as any;
    return {
      port: new RecipeDraftPort(designer as any, access, 'draft-1'),
      designer,
      access,
    };
  }

  it('update_item 写预处理并返回旧 → 新记录', async () => {
    const { port, designer, access } = createPort();

    const results = await port.editRecipe([
      {
        op: 'update_item',
        itemId: 'item-1',
        preparationMethod: '生/去筋膜切块',
      },
    ]);

    expect(designer.updateItem).toHaveBeenCalledWith(
      'item-1',
      { preparationMethod: '生/去筋膜切块' },
      access,
    );
    expect(results[0]).toMatchObject({
      op: 'update_item',
      ok: true,
      preparationChange: {
        itemId: 'item-1',
        itemName: '牛霖',
        before: '牛霖/生/去油',
        after: '生/去筋膜切块',
        source: 'DRAFT',
      },
    });
  });

  it('add 普通食材照旧写入，补剂目标原样透传', async () => {
    const { port, designer, access } = createPort();

    await port.editRecipe([
      {
        op: 'add',
        nutritionFoodId: 'nf-1',
        ingredientId: 'ing-2',
        weightG: 1,
      },
    ]);

    expect(designer.addItem).toHaveBeenCalledWith(
      'draft-1',
      expect.objectContaining({ nutritionFoodId: 'nf-1' }),
      access,
    );
  });

  it('add 补剂被拒绝：必须走提案，等人工确认', async () => {
    const { port, designer } = createPort({
      isSupplementNutritionFoodTarget: jest.fn().mockResolvedValue(true),
    });

    const results = await port.editRecipe([
      {
        op: 'add',
        nutritionFoodId: 'nf-zinc',
        ingredientId: 'ing-supplement',
        weightG: 1,
        supplementTargets: [{ fieldPath: 'minerals.zinc' }],
      },
    ]);

    expect(designer.addItem).not.toHaveBeenCalled();
    expect(results[0]).toMatchObject({ op: 'add', ok: false });
    expect(results[0].message).toContain('propose_supplement');
  });

  it('replace 成补剂同样被拒绝', async () => {
    const { port, designer } = createPort({
      isSupplementNutritionFoodTarget: jest.fn().mockResolvedValue(true),
      replaceItem: jest.fn(),
    });

    const results = await port.editRecipe([
      {
        op: 'replace',
        itemId: 'item-1',
        nutritionFoodId: 'nf-zinc',
      },
    ]);

    expect(designer.replaceItem).not.toHaveBeenCalled();
    expect(results[0]).toMatchObject({ op: 'replace', ok: false });
  });

  it('预处理没变时不产生变更提示', async () => {
    const { port } = createPort({
      updateItem: jest.fn().mockResolvedValue({
        id: 'item-1',
        ingredientId: 'ing-1',
        preparationMethod: '牛霖/生/去油',
        ingredient: { name: '牛霖' },
      }),
    });

    const results = await port.editRecipe([
      {
        op: 'update_item',
        itemId: 'item-1',
        preparationMethod: '牛霖/生/去油',
      },
    ]);

    expect(results[0]?.preparationChange).toBeUndefined();
  });

  it('update_item 可以切换营养档案，不用删除重加', async () => {
    const { port, designer, access } = createPort();

    const results = await port.editRecipe([
      {
        op: 'update_item',
        itemId: 'item-1',
        nutritionFoodId: 'nf-cooked',
      },
    ]);

    expect(designer.updateItem).toHaveBeenCalledWith(
      'item-1',
      { nutritionFoodId: 'nf-cooked' },
      access,
    );
    expect(results[0]).toMatchObject({ op: 'update_item', ok: true });
  });

  it('定制单开启 allowDirectSupplement 时允许直接写入已开启采购的补剂，并拦截未开启采购与重复补剂', async () => {
    const { port, designer } = createPort({
      getDraft: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'item-calc',
            nutritionFoodId: 'nf-calc',
            ingredientId: 'ing-calc',
            ingredient: { name: '碳酸钙粉' },
          },
        ],
      }),
      getSupplementNutritionFoodTargetInfo: jest.fn().mockImplementation(async (input: any) => {
        if (input.nutritionFoodId === 'nf-zinc') {
          return { isSupplement: true, procurementEnabled: true, ingredientName: '葡萄糖酸锌' };
        }
        if (input.nutritionFoodId === 'nf-disabled') {
          return { isSupplement: true, procurementEnabled: false, ingredientName: '停购补剂' };
        }
        if (input.nutritionFoodId === 'nf-calc') {
          return { isSupplement: true, procurementEnabled: true, ingredientName: '碳酸钙粉' };
        }
        return { isSupplement: false, procurementEnabled: false };
      }),
    });

    const results = await port.editRecipe(
      [
        {
          op: 'add',
          nutritionFoodId: 'nf-zinc',
          weightG: 0.25,
          supplementTargets: [{ fieldPath: 'minerals.zinc' }],
        },
        {
          op: 'add',
          nutritionFoodId: 'nf-disabled',
          weightG: 0.5,
          supplementTargets: [{ fieldPath: 'vitamins.vitaminE' }],
        },
        {
          op: 'add',
          nutritionFoodId: 'nf-calc',
          weightG: 2,
          supplementTargets: [{ fieldPath: 'minerals.calcium' }],
        },
      ],
      { allowDirectSupplement: true },
    );

    expect(results[0]).toMatchObject({ op: 'add', ok: true });
    expect(designer.addItem).toHaveBeenCalledTimes(1);
    expect(results[1]).toMatchObject({ op: 'add', ok: false });
    expect(results[1].message).toContain('未开启采购');
    expect(results[2]).toMatchObject({ op: 'add', ok: false });
    expect(results[2].message).toContain('已在配方中');
  });
});
