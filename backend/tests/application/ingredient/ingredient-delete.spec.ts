import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  INGREDIENT_REPOSITORY,
  IngredientService,
} from '../../../src/application/ingredient/ingredient.service';
import { IngredientCostHistoryService } from '../../../src/application/ingredient/ingredient-cost-history.service';
import { PrismaService } from '../../../src/infrastructure/prisma.service';

/**
 * 删除原料（2026-11-12）。
 *
 * 这条路径以前只有三个字：「删除失败」——
 * 补剂建档会自动生成 `Supplement label profile <id>` 词条 + 一条 RESTRICT 映射，
 * 不解开就永远删不掉（线上 175 条里 157 条卡在这）。
 * 所以这里锁两件事：**该解开的自动档案要解开**、**该拦住的业务引用要讲清楚**。
 */
describe('IngredientService.deleteIngredient', () => {
  const ingredientId = 'ingredient-1';

  const findById = jest.fn();
  const deleteIngredient = jest.fn();

  const recipeItemCount = jest.fn();
  const designRecipeItemCount = jest.fn();
  const purchaseItemCount = jest.fn();
  const recipeSupplementAlternativeCount = jest.fn();
  const supplementPackagingRuleCount = jest.fn();
  const inventoryLedgerEntryCount = jest.fn();
  const inventoryAllocationLineCount = jest.fn();
  const inventoryStocktakeLineCount = jest.fn();
  const inventoryAdjustmentCount = jest.fn();
  const purchaseRecordCount = jest.fn();
  const purchaseOrderImportLineCount = jest.fn();
  const purchaseOrderMatchAliasCount = jest.fn();
  const ingredientPriceChangeCount = jest.fn();
  const supplementOrderItemCount = jest.fn();
  const orderShipmentPackageCount = jest.fn();
  const ingredientProposalCount = jest.fn();
  const globalConfigFindFirst = jest.fn();

  const mappingFindMany = jest.fn();
  const mappingDeleteMany = jest.fn();
  const nutritionFoodFindMany = jest.fn();
  const nutritionFoodDeleteMany = jest.fn();

  const prisma: any = {
    recipeItem: { count: recipeItemCount },
    designRecipeItem: { count: designRecipeItemCount },
    purchaseItem: { count: purchaseItemCount },
    recipeSupplementAlternative: { count: recipeSupplementAlternativeCount },
    supplementPackagingRule: { count: supplementPackagingRuleCount },
    inventoryLedgerEntry: { count: inventoryLedgerEntryCount },
    inventoryAllocationLine: { count: inventoryAllocationLineCount },
    inventoryStocktakeLine: { count: inventoryStocktakeLineCount },
    inventoryAdjustment: { count: inventoryAdjustmentCount },
    purchaseRecord: { count: purchaseRecordCount },
    purchaseOrderImportLine: { count: purchaseOrderImportLineCount },
    purchaseOrderMatchAlias: { count: purchaseOrderMatchAliasCount },
    ingredientPriceChange: { count: ingredientPriceChangeCount },
    supplementOrderItem: { count: supplementOrderItemCount },
    orderShipmentPackage: { count: orderShipmentPackageCount },
    ingredientProposal: { count: ingredientProposalCount },
    globalConfig: { findFirst: globalConfigFindFirst },
    nutritionFoodMapping: {
      findMany: mappingFindMany,
      deleteMany: mappingDeleteMany,
    },
    nutritionFood: {
      findMany: nutritionFoodFindMany,
      deleteMany: nutritionFoodDeleteMany,
    },
  };
  prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);

  let service: IngredientService;

  beforeEach(async () => {
    jest.resetAllMocks();

    findById.mockResolvedValue({ id: ingredientId, name: '柠檬酸镁胶囊' });
    deleteIngredient.mockResolvedValue(undefined);
    recipeItemCount.mockResolvedValue(0);
    designRecipeItemCount.mockResolvedValue(0);
    purchaseItemCount.mockResolvedValue(0);
    recipeSupplementAlternativeCount.mockResolvedValue(0);
    supplementPackagingRuleCount.mockResolvedValue(0);
    inventoryLedgerEntryCount.mockResolvedValue(0);
    inventoryAllocationLineCount.mockResolvedValue(0);
    inventoryStocktakeLineCount.mockResolvedValue(0);
    inventoryAdjustmentCount.mockResolvedValue(0);
    purchaseRecordCount.mockResolvedValue(0);
    purchaseOrderImportLineCount.mockResolvedValue(0);
    purchaseOrderMatchAliasCount.mockResolvedValue(0);
    ingredientPriceChangeCount.mockResolvedValue(0);
    supplementOrderItemCount.mockResolvedValue(0);
    orderShipmentPackageCount.mockResolvedValue(0);
    ingredientProposalCount.mockResolvedValue(0);
    globalConfigFindFirst.mockResolvedValue(null);
    mappingFindMany.mockResolvedValue([]);
    mappingDeleteMany.mockResolvedValue({ count: 0 });
    nutritionFoodFindMany.mockResolvedValue([]);
    nutritionFoodDeleteMany.mockResolvedValue({ count: 0 });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngredientService,
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: { findById, delete: deleteIngredient },
        },
        { provide: IngredientCostHistoryService, useValue: { record: jest.fn() } },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(IngredientService);
  });

  it('档案不存在时报 404，不碰数据库', async () => {
    findById.mockResolvedValue(null);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      NotFoundException,
    );
    expect(deleteIngredient).not.toHaveBeenCalled();
  });

  it('没有营养映射时直接删', async () => {
    await service.deleteIngredient(ingredientId);

    expect(mappingDeleteMany).not.toHaveBeenCalled();
    expect(deleteIngredient).toHaveBeenCalledWith(ingredientId);
  });

  it('自动生成的营养词条会被一起摘掉，再删原料', async () => {
    mappingFindMany.mockResolvedValue([{ nutritionFoodId: 'nf-auto' }]);
    nutritionFoodFindMany.mockResolvedValue([{ id: 'nf-auto' }]);

    await service.deleteIngredient(ingredientId);

    expect(mappingDeleteMany).toHaveBeenCalledWith({
      where: { ingredientId },
    });
    expect(nutritionFoodFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          name: `Supplement label profile ${ingredientId}`,
          mappings: { none: {} },
        }),
      }),
    );
    expect(nutritionFoodDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['nf-auto'] } },
    });
    expect(deleteIngredient).toHaveBeenCalledWith(ingredientId);
  });

  it('人工维护的词条不动：名字对不上就不删', async () => {
    mappingFindMany.mockResolvedValue([{ nutritionFoodId: 'nf-usda' }]);
    nutritionFoodFindMany.mockResolvedValue([]);

    await service.deleteIngredient(ingredientId);

    expect(mappingDeleteMany).toHaveBeenCalled();
    expect(nutritionFoodDeleteMany).not.toHaveBeenCalled();
    expect(deleteIngredient).toHaveBeenCalledWith(ingredientId);
  });

  it('还被配方引用时拒绝删除，并说清楚被什么挡住', async () => {
    recipeItemCount.mockResolvedValue(3);
    mappingFindMany.mockResolvedValue([{ nutritionFoodId: 'nf-auto' }]);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /3 处配方/,
    );
    expect(deleteIngredient).not.toHaveBeenCalled();
    // 拦住就别动营养档案，避免「删了映射但原料还在」的半截状态
    expect(mappingDeleteMany).not.toHaveBeenCalled();
  });

  it('被采购记录和包装规则同时引用时，两条都要点名', async () => {
    purchaseItemCount.mockResolvedValue(2);
    supplementPackagingRuleCount.mockResolvedValue(1);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /2 条采购记录.*1 条补剂包装规则/,
    );
    expect(deleteIngredient).not.toHaveBeenCalled();
  });

  it('被库存流水/盘点/预占/调整/采购实买/截图行/别名/调价引用时逐项拦截', async () => {
    inventoryLedgerEntryCount.mockResolvedValue(5);
    inventoryAllocationLineCount.mockResolvedValue(1);
    inventoryStocktakeLineCount.mockResolvedValue(2);
    inventoryAdjustmentCount.mockResolvedValue(3);
    purchaseRecordCount.mockResolvedValue(4);
    purchaseOrderImportLineCount.mockResolvedValue(6);
    purchaseOrderMatchAliasCount.mockResolvedValue(7);
    ingredientPriceChangeCount.mockResolvedValue(8);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /5 条库存流水.*1 条库存预占明细.*2 条盘点明细.*3 条库存调整记录.*4 条采购实买记录.*6 条采购截图匹配行.*7 条采购别名学习记录.*8 条调价审批记录/,
    );
    expect(deleteIngredient).not.toHaveBeenCalled();
  });

  it('被补剂订单（含 sourceIngredientId）与发货包裹（含 thermalBagIngredientId）双列引用时拦截', async () => {
    supplementOrderItemCount.mockResolvedValue(2);
    orderShipmentPackageCount.mockResolvedValue(1);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /2 条补剂订单明细.*1 个发货包裹/,
    );
    expect(supplementOrderItemCount).toHaveBeenCalledWith({
      where: {
        OR: [{ ingredientId }, { sourceIngredientId: ingredientId }],
      },
    });
    expect(orderShipmentPackageCount).toHaveBeenCalledWith({
      where: {
        OR: [
          { boxIngredientId: ingredientId },
          { thermalBagIngredientId: ingredientId },
        ],
      },
    });
  });

  it('被 GlobalConfig 顶层默认列或 packagingDeductionConfig JSON 槽位引用时拦截', async () => {
    globalConfigFindFirst.mockResolvedValue({
      defaultProductLabelId: ingredientId,
      defaultIcePackId: 'other-ice',
      packagingDeductionConfig: {
        vacuumBagTiers: [
          {
            key: 'lt70',
            label: '小于 70g',
            minSpecG: null,
            maxSpecG: 70,
            vacuumBagIngredientId: ingredientId,
            bagsPerZipAndLabel: 20,
          },
        ],
        freshZipBagIngredientId: ingredientId,
        boxPairings: [
          {
            boxIngredientId: 'box-3',
            thermalBagIngredientId: ingredientId,
            icePacks: 5,
          },
        ],
        supplementPouchTiers: {
          small6x8IngredientId: ingredientId,
          medium8x11IngredientId: null,
          large10x15IngredientId: null,
        },
        supplementLabelIngredientId: ingredientId,
        supplementZipBagIngredientId: null,
        supplementDesiccantIngredientId: ingredientId,
        supplementBoxIngredientId: null,
      },
    });

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /全局包材配置.*全局默认鲜食产品标签.*鲜食真空袋档位.*鲜食自封袋.*外箱冷链配套.*补剂铝箔分装袋.*补剂标签.*补剂干燥剂/,
    );
    expect(deleteIngredient).not.toHaveBeenCalled();
  });

  it('存在活跃 DRAFT/PENDING_REVIEW 原料提案时拒绝删除', async () => {
    ingredientProposalCount.mockResolvedValue(2);

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /2 条待处理原料提案/,
    );
    expect(ingredientProposalCount).toHaveBeenCalledWith({
      where: {
        targetIngredientId: ingredientId,
        status: { in: ['DRAFT', 'PENDING_REVIEW'] },
      },
    });
    expect(deleteIngredient).not.toHaveBeenCalled();
  });

  it('数据库仍报外键冲突时翻译成人话，不抛 500', async () => {
    deleteIngredient.mockRejectedValue(
      Object.assign(new Error('Foreign key constraint failed'), {
        code: 'P2003',
      }),
    );

    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.deleteIngredient(ingredientId)).rejects.toThrow(
      /仍被其它数据引用/,
    );
  });
});
