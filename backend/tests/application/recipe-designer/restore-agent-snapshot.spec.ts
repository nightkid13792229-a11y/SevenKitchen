import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('RecipeDesignerService.restoreFromAgentSnapshot', () => {
  it('恢复草稿字段和明细，并递增内容版本', async () => {
    const tx = {
      designRecipeItem: { deleteMany: jest.fn().mockResolvedValue({}) },
      designRecipe: {
        update: jest.fn().mockResolvedValue({ contentRevision: 6 }),
      },
    };
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.getDraft = jest.fn().mockResolvedValue({});
    service.prisma = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    const result = await service.restoreFromAgentSnapshot(
      'draft-1',
      {
        name: '运行前名称',
        totalWeightG: 500,
        productionStepsJson: [{ sortOrder: 1, instruction: '混合' }],
        items: [
          {
            nutritionFoodId: 'nf-1',
            ingredientId: 'ing-1',
            weightG: 100,
            includeInAssessment: true,
            preparationMethod: '生/去皮',
            supplementTargets: null,
            sortOrder: 0,
          },
        ],
      },
      { userId: 'u1', role: 'ADMIN' },
    );

    expect(result).toEqual({ contentRevision: 6 });
    expect(tx.designRecipeItem.deleteMany).toHaveBeenCalledWith({
      where: { designRecipeId: 'draft-1' },
    });
    const update = tx.designRecipe.update.mock.calls[0][0];
    expect(update.data.contentRevision).toEqual({ increment: 1 });
    expect(update.data.name).toBe('运行前名称');
    expect(update.data.items.create[0]).toMatchObject({
      nutritionFoodId: 'nf-1',
      ingredientId: 'ing-1',
      weightG: 100,
      preparationMethod: '生/去皮',
    });
  });

  it('恢复运行时把快照里的设计思路写回草稿', async () => {
    const tx = {
      designRecipeItem: { deleteMany: jest.fn().mockResolvedValue({}) },
      designRecipe: {
        update: jest.fn().mockResolvedValue({ contentRevision: 7 }),
      },
    };
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.getDraft = jest.fn().mockResolvedValue({});
    service.prisma = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    await service.restoreFromAgentSnapshot(
      'draft-1',
      { designRationale: '运行前的设计思路', items: [] },
      { userId: 'u1', role: 'ADMIN' },
    );

    expect(tx.designRecipe.update.mock.calls[0][0].data.designRationale).toBe(
      '运行前的设计思路',
    );
  });

  it('老快照没有设计思路时清空，避免撤销后残留 AI 写的版本', async () => {
    const tx = {
      designRecipeItem: { deleteMany: jest.fn().mockResolvedValue({}) },
      designRecipe: {
        update: jest.fn().mockResolvedValue({ contentRevision: 7 }),
      },
    };
    const service = Object.create(RecipeDesignerService.prototype) as any;
    service.getDraft = jest.fn().mockResolvedValue({});
    service.prisma = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    await service.restoreFromAgentSnapshot(
      'draft-1',
      { name: '老快照没有这个键', items: [] },
      { userId: 'u1', role: 'ADMIN' },
    );

    expect(
      tx.designRecipe.update.mock.calls[0][0].data.designRationale,
    ).toBeNull();
  });
});
