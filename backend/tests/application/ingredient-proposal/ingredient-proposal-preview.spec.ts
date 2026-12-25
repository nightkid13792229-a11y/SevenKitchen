import { IngredientProposalPreviewService } from '../../../src/application/ingredient-proposal/ingredient-proposal-preview.service';

describe('IngredientProposalPreviewService (de-shackled gating)', () => {
  const makePrisma = (overrides: Record<string, any> = {}) => ({
    ingredient: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      ...overrides.ingredient,
    },
    nutritionSourceRecord: {
      findUnique: jest.fn().mockResolvedValue({ id: 'src-1', status: 'ACTIVE' }),
      ...overrides.nutritionSourceRecord,
    },
    supplementEquivalenceGroup: {
      findUnique: jest.fn().mockResolvedValue(null),
      ...overrides.supplementEquivalenceGroup,
    },
    recipeItem: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      ...overrides.recipeItem,
    },
    designRecipeItem: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.designRecipeItem,
    },
    inventoryLedgerEntry: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 0 } }),
      ...overrides.inventoryLedgerEntry,
    },
    procurementSku: {
      count: jest.fn().mockResolvedValue(0),
      ...overrides.procurementSku,
    },
    globalConfig: {
      findFirst: jest.fn().mockResolvedValue(null),
      ...overrides.globalConfig,
    },
    supplementPackagingRule: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.supplementPackagingRule,
    },
  });

  it('FOOD CREATE 且 procurementEnabled=false 允许 0 SKU（仅 WARNING）', async () => {
    const svc = new IngredientProposalPreviewService(makePrisma() as any);
    const res = await svc.evaluate({
      action: 'CREATE',
      ingredientType: 'FOOD',
      payload: {
        name: '备选蔬菜',
        baseUnit: 'G',
        purchaseToBaseRatio: 1,
        procurementEnabled: false,
        nutritionProfileOps: {
          upsert: [
            {
              isPrimary: true,
              nutritionData: { macros: { protein_g: 2, fat_g: 0.5, carbs_g: 5, energy_kcal: 33 } },
            },
          ],
        },
      },
    });

    expect(res.blockers).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toContain('FOOD_NO_SKU_NON_PROCUREMENT');
    expect(res.safeForBatchApprove).toBe(false);
  });

  it('FOOD CREATE 且 procurementEnabled=true 必须携带有效 SKU', async () => {
    const svc = new IngredientProposalPreviewService(makePrisma() as any);
    const res = await svc.evaluate({
      action: 'CREATE',
      ingredientType: 'FOOD',
      payload: {
        name: '鸡胸肉',
        baseUnit: 'G',
        purchaseToBaseRatio: 1,
        procurementEnabled: true,
        safetyStock: 500,
        nutritionProfileOps: {
          upsert: [
            {
              isPrimary: true,
              nutritionData: { macros: { protein_g: 23, fat_g: 1.5, carbs_g: 0, energy_kcal: 110 } },
            },
          ],
        },
      },
    });

    expect(res.blockers.map((b) => b.code)).toContain(
      'FOOD_SKU_REQUIRED_FOR_PROCUREMENT',
    );
  });

  it('SUPPLEMENT CREATE 非采购非商城时不强制采购价/单位；等价组留空仅为 WARNING（无 __SKIP__）', async () => {
    const svc = new IngredientProposalPreviewService(makePrisma() as any);
    const res = await svc.evaluate({
      action: 'CREATE',
      ingredientType: 'SUPPLEMENT',
      payload: {
        name: '调研中补剂',
        baseUnit: 'PCS',
        procurementEnabled: false,
        supplementRetailEnabled: false,
        equivalenceGroupId: null,
      },
    });

    expect(res.blockers).toEqual([]);
    expect(res.warnings.map((w) => w.code)).toContain('SUPPLEMENT_UNGROUPED');
  });

  it('PACKAGING CREATE 永不要求营养档案，无阻断/提醒/食谱影响时 safeForBatchApprove=true', async () => {
    const svc = new IngredientProposalPreviewService(makePrisma() as any);
    const res = await svc.evaluate({
      action: 'CREATE',
      ingredientType: 'PACKAGING',
      payload: {
        name: '自封袋',
        baseUnit: 'PCS',
        purchaseToBaseRatio: 1,
        procurementEnabled: false,
        properties: { is_consumable: true },
        weightG: 5,
      },
    });

    expect(res.blockers).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.recipeImpactCount).toBe(0);
    expect(res.safeForBatchApprove).toBe(true);
  });

  it('UPDATE 增量门禁：仅修改备注时不被历史缺安全库存或缺形态阻断；检测 baseSnapshot 并发冲突', async () => {
    const live = {
      id: 'supp-1',
      name: '旧补剂',
      brand: null,
      productModel: null,
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      purchaseUnit: '瓶',
      purchaseToBaseRatio: 100,
      currentPricePerPurchaseUnit: 80,
      procurementEnabled: true,
      supplementRetailEnabled: false,
      inventoryTracked: true,
      safetyStock: null, // 历史缺失
      physicalForm: null, // 历史缺失
      shelfLifeMonths: null,
      storageCondition: null,
      notes: '别人刚改过',
      properties: {},
      tags: [],
      allergenTags: [],
      nutritionFoodMappings: [],
      procurementSkus: [],
      equivalenceGroup: null,
    };
    const svc = new IngredientProposalPreviewService(
      makePrisma({ ingredient: { findUnique: jest.fn().mockResolvedValue(live) } }) as any,
    );

    const noConflict = await svc.evaluate({
      action: 'UPDATE',
      ingredientType: 'SUPPLEMENT',
      targetIngredientId: 'supp-1',
      payload: { notes: '补充来源说明' },
      baseSnapshot: {
        ingredient: { ...live, notes: '别人刚改过' },
        tagIds: [],
        allergenTagIds: [],
        nutritionFoodMappings: [],
        procurementSkuIds: [],
        recommendedProductIds: [],
        updatedAt: new Date().toISOString(),
      },
    });
    expect(noConflict.blockers).toEqual([]);
    expect(noConflict.safeForBatchApprove).toBe(true);

    const withConflict = await svc.evaluate({
      action: 'UPDATE',
      ingredientType: 'SUPPLEMENT',
      targetIngredientId: 'supp-1',
      payload: { notes: '补充来源说明' },
      baseSnapshot: {
        ingredient: { ...live, notes: '原始备注' },
        tagIds: [],
        allergenTagIds: [],
        nutritionFoodMappings: [],
        procurementSkuIds: [],
        recommendedProductIds: [],
        updatedAt: new Date().toISOString(),
      },
    });
    expect(withConflict.hasConcurrencyConflict).toBe(true);
    expect(withConflict.conflictFields).toEqual(['notes']);
    expect(withConflict.blockers.map((b) => b.code)).toContain(
      'CONCURRENCY_CONFLICT',
    );
  });

  it('FOOD CREATE 禁止手填单价；UPDATE 跨原料 SKU 返回 SKU_NOT_OWNED；safeForBatchApprove 排除下游影响', async () => {
    const svc = new IngredientProposalPreviewService(makePrisma() as any);
    const manualPrice = await svc.evaluate({
      action: 'CREATE',
      ingredientType: 'FOOD',
      payload: {
        name: '新品蔬菜',
        baseUnit: 'G',
        purchaseToBaseRatio: 1,
        procurementEnabled: false,
        currentPricePerPurchaseUnit: 0.05,
        nutritionProfileOps: {
          upsert: [
            { isPrimary: true, nutritionData: { macros: { crudeProtein: 2, crudeFat: 0.5, energyKcal: 20 } } },
          ],
        },
      },
    });
    expect(manualPrice.blockers.map((b) => b.code)).toContain(
      'FOOD_MANUAL_PRICE_FORBIDDEN',
    );

    const livePkg = {
      id: 'pkg-1',
      name: '箱子',
      type: 'PACKAGING',
      baseUnit: 'PCS',
      purchaseToBaseRatio: 1,
      currentPricePerPurchaseUnit: 2,
      procurementEnabled: true,
      inventoryTracked: true,
      safetyStock: 10,
      properties: { is_consumable: true },
      weightG: 100,
      tags: [],
      allergenTags: [],
      nutritionFoodMappings: [],
      procurementSkus: [{ id: 'sku-own', isActive: true, isDefault: true, currentPurchasePrice: 2 }],
      recommendedProducts: [],
      equivalenceGroup: null,
    };
    const pkgSvc = new IngredientProposalPreviewService(
      makePrisma({
        ingredient: { findUnique: jest.fn().mockResolvedValue(livePkg) },
        globalConfig: {
          findFirst: jest.fn().mockResolvedValue({
            defaultProductLabelId: 'pkg-1',
            defaultIcePackId: null,
            packagingDeductionConfig: null,
          }),
        },
      }) as any,
    );
    const idorRes = await pkgSvc.evaluate({
      action: 'UPDATE',
      ingredientType: 'PACKAGING',
      targetIngredientId: 'pkg-1',
      payload: {
        procurementSkuOps: {
          upsert: [{ id: 'sku-other', purchaseUnit: '个', purchaseToBaseRatio: 1, currentPurchasePrice: 3 }],
        },
      },
    });
    expect(idorRes.blockers.map((b) => b.code)).toContain('SKU_NOT_OWNED');

    const impactRes = await pkgSvc.evaluate({
      action: 'UPDATE',
      ingredientType: 'PACKAGING',
      targetIngredientId: 'pkg-1',
      payload: { notes: '调整备注' },
    });
    expect(impactRes.impacts.map((i) => i.code)).toContain('PACKAGING_CONFIG_REFERENCES');
    expect(impactRes.safeForBatchApprove).toBe(false);
  });
});
