import { PackagingConsumptionService } from '../packaging-consumption.service';
import { SupplementPackagingService } from '../../supplement-shop/supplement-packaging.service';
import { createDefaultPackagingDeductionConfig } from '../../config/packaging-deduction-config';

function makeRuleConfig() {
  const cfg = createDefaultPackagingDeductionConfig();
  cfg.vacuumBagTiers[0].vacuumBagIngredientId = 'vac-10x15';
  cfg.vacuumBagTiers[1].vacuumBagIngredientId = 'vac-12x17';
  cfg.vacuumBagTiers[2].vacuumBagIngredientId = 'vac-15x20';
  cfg.vacuumBagTiers[3].vacuumBagIngredientId = 'vac-20x25';
  cfg.freshZipBagIngredientId = 'zip-20x30';
  cfg.boxPairings = [
    { boxIngredientId: 'box-3', thermalBagIngredientId: 'thm-3', icePacks: 5 },
    { boxIngredientId: 'box-4', thermalBagIngredientId: 'thm-4', icePacks: 3 },
    { boxIngredientId: 'box-6', thermalBagIngredientId: null, icePacks: 2 },
  ];
  cfg.supplementPouchTiers = {
    small6x8IngredientId: 'pouch-6x8',
    medium8x11IngredientId: 'pouch-8x11',
    large10x15IngredientId: 'pouch-10x15',
  };
  cfg.supplementLabelIngredientId = 'lbl-40x60';
  cfg.supplementZipBagIngredientId = 'zip-10x20';
  cfg.supplementDesiccantIngredientId = 'desiccant-1';
  cfg.supplementBoxIngredientId = 'box-6';
  cfg.supplementIcePacksPerBox = 2;
  return cfg;
}

describe('PackagingConsumptionService (new 2026-12-21 rules)', () => {
  it('deducts vacuum bags, 20x30 zip bags, and 70x100 labels per dish & spec (ceiling) on fresh order completion', async () => {
    const createdRows: any[] = [];
    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-fresh-1',
          type: 'FRESH_FOOD',
          items: [
            // 牛肉 100g×12 袋 → 12个12×17真空袋，ceil(12/10)=2 个自封袋 + 2 张标签
            {
              id: 'item-1',
              tastingPackId: null,
              packagePlan: [{ packageSpecG: 100, packageCount: 12 }],
              packageSpecG: 100,
              packageCount: 12,
            },
            // 鸡肉 100g×6 袋 + 220g×4 袋 → 6个12×17 + 4个20×25，自封袋/标签 ceil(6/10)+ceil(4/3)=1+2=3
            {
              id: 'item-2',
              tastingPackId: null,
              packagePlan: [
                { packageSpecG: 100, packageCount: 6 },
                { packageSpecG: 220, packageCount: 4 },
              ],
              packageSpecG: 100,
              packageCount: 10,
            },
          ],
        }),
      },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: any) => fn(tx)),
    } as any;
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultProductLabelId: 'lbl-70x100',
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new PackagingConsumptionService(
      prisma,
      {} as any,
      globalConfigService,
    );
    await svc.consumeFreshInnerPackagingForOrder('ord-fresh-1', 'staff-1');

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('vac-12x17')).toBe(-18);
    expect(byIng.get('vac-20x25')).toBe(-4);
    expect(byIng.get('zip-20x30')).toBe(-5);
    expect(byIng.get('lbl-70x100')).toBe(-5);
  });

  it('respects custom freshLabelsPerZipBag ratio (e.g. 2 labels per zip bag)', async () => {
    const createdRows: any[] = [];
    const tx = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-fresh-2',
          type: 'FRESH_FOOD',
          items: [
            {
              id: 'item-1',
              tastingPackId: null,
              packagePlan: [{ packageSpecG: 100, packageCount: 12 }],
              packageSpecG: 100,
              packageCount: 12,
            },
          ],
        }),
      },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const prisma = { $transaction: jest.fn((fn: any) => fn(tx)) } as any;
    const cfg = makeRuleConfig();
    cfg.freshLabelsPerZipBag = 2;
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultProductLabelId: 'lbl-70x100',
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: cfg,
      }),
    } as any;

    const svc = new PackagingConsumptionService(
      prisma,
      {} as any,
      globalConfigService,
    );
    await svc.consumeFreshInnerPackagingForOrder('ord-fresh-2', 'staff-1');

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('vac-12x17')).toBe(-12);
    expect(byIng.get('zip-20x30')).toBe(-2);
    expect(byIng.get('lbl-70x100')).toBe(-4);
  });

  it('deducts vacuum bag + 1 label per actual bag on tasting stock-prep pot completion without zip bag', async () => {
    const createdRows: any[] = [];
    const tx = {
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const prisma = { $transaction: jest.fn((fn: any) => fn(tx)) } as any;
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultProductLabelId: 'lbl-70x100',
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new PackagingConsumptionService(
      prisma,
      {} as any,
      globalConfigService,
    );
    await svc.consumeForPackagingUnit(
      {
        id: 'unit-stock-1',
        stockPortionPlan: { packageSpecG: 100, packageCount: 30 },
        sourceOrderItemIds: [],
      },
      'staff-1',
      { actualBags: 28 },
    );

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('vac-12x17')).toBe(-28);
    expect(byIng.get('lbl-70x100')).toBe(-28);
    expect(byIng.has('zip-20x30')).toBe(false);
  });

  it('deducts per-recipe zip bags for tasting pack + outer box/thermal/ice on single-order shipping', async () => {
    const createdRows: any[] = [];
    const tx = {
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            tastingPackId: 'tp-1',
            recipeSnapshot: {
              dishes: [
                { recipeId: 'r1' },
                { recipeId: 'r2' },
                { recipeId: 'r3' },
                { recipeId: 'r4' },
              ],
            },
          },
        ]),
      },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const prisma = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-tasting-1',
          type: 'TASTING_PACK',
          items: [
            {
              tastingPackId: 'tp-1',
              quantityG: 800,
              packagePlan: [{ packageSpecG: 100, packageCount: 8 }],
              packageSpecG: 100,
              packageCount: 8,
            },
          ],
        }),
      },
      ingredient: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'box-4',
          name: '泡沫箱',
          type: 'PACKAGING',
          productModel: '4号箱',
        }),
      },
      $transaction: jest.fn((fn: any) => fn(tx)),
    } as any;
    const packagingService = {
      resolveBoxContainer: jest.fn().mockResolvedValue({
        thermalBag: { id: 'thm-4' },
        thermalBagIngredientId: 'thm-4',
        icePacks: 3,
      }),
    } as any;
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultProductLabelId: 'lbl-70x100',
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new PackagingConsumptionService(
      prisma,
      packagingService,
      globalConfigService,
    );
    await svc.consumeShippingPackagingForSingleOrder('ord-tasting-1', {
      boxIngredientId: 'box-4',
    });

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('box-4')).toBe(-1);
    expect(byIng.get('thm-4')).toBe(-1);
    expect(byIng.get('ice-1')).toBe(-3);
    expect(byIng.get('zip-20x30')).toBe(-4); // 4 个食谱 → 4 个 20×30cm 自封袋
    expect(byIng.has('vac-12x17')).toBe(false);
    expect(byIng.has('lbl-70x100')).toBe(false);
  });
});

describe('SupplementPackagingService (new 2026-12-21 shipping rules)', () => {
  it('deducts Wang Xiaobai 3-portion / 27-bag order accurately on NORMAL shipment', async () => {
    const createdRows: any[] = [];
    const tx = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'supp-ord-1',
          bagCount: 27,
          portionMultiplier: 3,
          items: [
            // 3 种小剂量粉剂/胶囊/片剂 → 各 3 袋 = 9 个 6×8cm
            { ingredientId: 's1', name: '粉A', unit: 'g', physicalForm: 'POWDER', packedAmount: 8, bags: 3 },
            { ingredientId: 's2', name: '胶囊B', unit: '粒', physicalForm: 'CAPSULE', packedAmount: 2, bags: 3 },
            { ingredientId: 's3', name: '片C', unit: '片', physicalForm: 'TABLET', packedAmount: 3, bags: 3 },
            // 3 种中剂量 → 各 3 袋 = 9 个 8×11cm
            { ingredientId: 's4', name: '粉D', unit: 'g', physicalForm: 'POWDER', packedAmount: 15, bags: 3 },
            { ingredientId: 's5', name: '胶囊E', unit: '粒', physicalForm: 'CAPSULE', packedAmount: 5, bags: 3 },
            { ingredientId: 's6', name: '片F', unit: '片', physicalForm: 'TABLET', packedAmount: 10, bags: 3 },
            // 3 种大剂量 → 各 3 袋 = 9 个 10×15cm
            { ingredientId: 's7', name: '粉G', unit: 'g', physicalForm: 'POWDER', packedAmount: 30, bags: 3 },
            { ingredientId: 's8', name: '胶囊H', unit: '粒', physicalForm: 'CAPSULE', packedAmount: 6, bags: 3 },
            { ingredientId: 's9', name: '片I', unit: '片', physicalForm: 'TABLET', packedAmount: 16, bags: 3 },
          ],
        }),
      },
      supplementPackagingRule: { findMany: jest.fn().mockResolvedValue([]) },
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new SupplementPackagingService(
      {} as any,
      {} as any,
      globalConfigService,
    );
    await svc.consumePackagingForOrder(tx, 'supp-ord-1', {
      shippingType: 'NORMAL',
    });

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('pouch-6x8')).toBe(-9);
    expect(byIng.get('pouch-8x11')).toBe(-9);
    expect(byIng.get('pouch-10x15')).toBe(-9);
    expect(byIng.get('lbl-40x60')).toBe(-27);
    expect(byIng.get('zip-10x20')).toBe(-3);
    expect(byIng.get('desiccant-1')).toBe(-3); // 每个自封袋 1 个干燥剂
    expect(byIng.get('box-6')).toBe(-1); // 6 号泡沫箱，不套保温袋
    expect(byIng.get('ice-1')).toBe(-2); // 2 个冰袋
  });

  it('skips 6号 foam box and ice packs on NOT_REQUIRED (self-use) supplement order', async () => {
    const createdRows: any[] = [];
    const tx = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'supp-ord-self',
          bagCount: 2,
          portionMultiplier: 1,
          items: [
            { ingredientId: 's1', name: '粉A', unit: 'g', physicalForm: 'POWDER', packedAmount: 5, bags: 2 },
          ],
        }),
      },
      supplementPackagingRule: { findMany: jest.fn().mockResolvedValue([]) },
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new SupplementPackagingService(
      {} as any,
      {} as any,
      globalConfigService,
    );
    await svc.consumePackagingForOrder(tx, 'supp-ord-self', {
      shippingType: 'NOT_REQUIRED',
    });

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('pouch-6x8')).toBe(-2);
    expect(byIng.get('lbl-40x60')).toBe(-2);
    expect(byIng.get('zip-10x20')).toBe(-1);
    expect(byIng.get('desiccant-1')).toBe(-1);
    expect(byIng.has('box-6')).toBe(false);
    expect(byIng.has('ice-1')).toBe(false);
  });

  it('prioritizes explicit unitPattern rule (e.g. 平勺) over default 3-tier rules', async () => {
    const createdRows: any[] = [];
    const tx = {
      supplementOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'supp-ord-scoop',
          bagCount: 2,
          portionMultiplier: 1,
          items: [
            { ingredientId: 's-kelp', name: '海藻粉', unit: '平勺', physicalForm: 'POWDER', packedAmount: 30, bags: 2 },
          ],
        }),
      },
      supplementPackagingRule: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'r-scoop',
            role: 'POUCH',
            ingredientId: 'pouch-custom-scoop',
            physicalForm: 'POWDER',
            unitPattern: '平勺',
            minAmount: 1,
            maxAmount: 100,
            priority: 10,
            enabled: true,
            ingredient: { id: 'pouch-custom-scoop', name: '海藻粉专用袋' },
          },
        ]),
      },
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryLedgerEntry: {
        createMany: jest.fn().mockImplementation(({ data }) => {
          createdRows.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
    };
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        packagingDeductionEnabled: true,
        defaultIcePackId: 'ice-1',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;

    const svc = new SupplementPackagingService(
      {} as any,
      {} as any,
      globalConfigService,
    );
    await svc.consumePackagingForOrder(tx, 'supp-ord-scoop', {
      shippingType: 'NORMAL',
      boxCount: 0, // 合寄不扣外箱
    });

    const byIng = new Map(createdRows.map((r) => [r.ingredientId, r.deltaG]));
    expect(byIng.get('pouch-custom-scoop')).toBe(-2);
    expect(byIng.has('pouch-6x8')).toBe(false);
    expect(byIng.has('box-6')).toBe(false);
    expect(byIng.has('ice-1')).toBe(false);
  });
});
