import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

/**
 * 补剂提案整批写入（2026-11-29）。
 *
 * 人工一次勾选多项补剂时，不能出现“前几条进了配方、后一条报错”的半批：
 * 所有行必须在同一个事务里创建，修订号只递增一次。
 */
function createService(tx: any) {
  const service = Object.create(RecipeDesignerService.prototype) as any;
  service.assertDraftEditableByUser = jest
    .fn()
    .mockResolvedValue({ totalWeightG: 1000 });
  service.buildDesignItemCreateData = jest
    .fn()
    .mockImplementation(async (_draftId: string, _draft: any, dto: any) => ({
      designRecipeId: 'draft-1',
      nutritionFoodId: dto.nutritionFoodId,
    }));
  const transaction = jest.fn(async (fn: any) => fn(tx));
  service.prisma = {
    designRecipeItem: {
      aggregate: jest.fn().mockResolvedValue({ _max: { sortOrder: 2 } }),
    },
    designRecipe: { update: jest.fn() },
    $transaction: transaction,
  };
  return { service, transaction };
}

const access = { userId: 'u1', role: 'ADMIN' } as any;

describe('RecipeDesignerService.addItems · 补剂整批写入', () => {
  it('多项走同一个事务，排序号顺延，修订号只加一次', async () => {
    const tx = {
      designRecipeItem: {
        create: jest
          .fn()
          .mockResolvedValueOnce({ id: 'item-1' })
          .mockResolvedValueOnce({ id: 'item-2' })
          .mockResolvedValueOnce({ id: 'item-3' }),
      },
      designRecipe: { update: jest.fn().mockResolvedValue({}) },
    };
    const { service, transaction } = createService(tx);
    const dtos = ['nf-a', 'nf-b', 'nf-c'].map((nutritionFoodId) => ({
      nutritionFoodId,
      weightG: 1,
    }));

    const created = await service.addItems('draft-1', dtos, access);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(3);
    // sort_order 从当前最大值 2 之后顺延：3、4、5
    expect(service.buildDesignItemCreateData).toHaveBeenNthCalledWith(
      1,
      'draft-1',
      expect.anything(),
      dtos[0],
      3,
    );
    expect(service.buildDesignItemCreateData).toHaveBeenNthCalledWith(
      3,
      'draft-1',
      expect.anything(),
      dtos[2],
      5,
    );
    expect(tx.designRecipe.update).toHaveBeenCalledTimes(1);
  });

  it('中途一条失败时整批不落库：后面的行不再创建，修订号不递增', async () => {
    const tx = {
      designRecipeItem: {
        create: jest
          .fn()
          .mockResolvedValueOnce({ id: 'item-1' })
          .mockRejectedValueOnce(new Error('补剂缺少目标营养素')),
      },
      designRecipe: { update: jest.fn().mockResolvedValue({}) },
    };
    const { service } = createService(tx);

    await expect(
      service.addItems(
        'draft-1',
        [
          { nutritionFoodId: 'nf-a', weightG: 1 },
          { nutritionFoodId: 'nf-b', weightG: 1 },
        ],
        access,
      ),
    ).rejects.toThrow('补剂缺少目标营养素');

    expect(tx.designRecipeItem.create).toHaveBeenCalledTimes(2);
    expect(tx.designRecipe.update).not.toHaveBeenCalled();
  });
});
