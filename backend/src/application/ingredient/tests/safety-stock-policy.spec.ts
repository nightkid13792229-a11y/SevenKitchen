jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000001',
}));

import { BadRequestException } from '@nestjs/common';
import { IngredientService } from '../ingredient.service';
import { PurchasingService } from '../../purchasing/purchasing.service';
import { Ingredient } from '../../../domain/ingredient';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../domain/ingredient/enums';

function buildIngredient(overrides: Partial<{
  id: string;
  name: string;
  type: IngredientType;
  procurementEnabled: boolean;
  supplementRetailEnabled: boolean;
  inventoryTracked: boolean;
  safetyStock: number | null;
  reorderPoint: number | null;
  targetStock: number | null;
}> = {}): Ingredient {
  const type = overrides.type ?? IngredientType.FOOD;
  return new Ingredient(
    overrides.id ?? 'ing-1',
    overrides.name ?? '测试原料',
    type,
    IngredientProcurementStrategy.STOCK_REPLENISHMENT,
    false,
    overrides.procurementEnabled ?? true,
    null,
    null,
    null,
    null,
    BaseUnit.G,
    'g',
    'g',
    1,
    10,
    10,
    type === IngredientType.PACKAGING ? 5 : null,
    null,
    overrides.safetyStock ?? null,
    overrides.reorderPoint ?? null,
    overrides.targetStock ?? null,
    type === IngredientType.FOOD
      ? { cfct_class: '禽畜肉类', edible_yield_rate: 1 }
      : type === IngredientType.PACKAGING
        ? { is_consumable: true }
        : { add_timing: 'BEFORE_COOKING' },
    null,
    overrides.supplementRetailEnabled ?? false,
    null,
    overrides.inventoryTracked ?? true,
  );
}

describe('安全库存统一规则（标准原料校验 + 备货提醒）', () => {
  describe('IngredientService 安全库存校验', () => {
    const createRepo = (existing?: Ingredient) => {
      const saved: Ingredient[] = [];
      return {
        saved,
        repo: {
          findById: jest.fn(async () => existing ?? null),
          save: jest.fn(async (ing: Ingredient) => {
            saved.push(ing);
            return ing;
          }),
        } as any,
      };
    };

    it('开启用于采购/生产且需要入库时，安全库存不能为空，允许填 0', async () => {
      const { repo } = createRepo();
      const service = new IngredientService(repo);

      await expect(
        service.createIngredient({
          name: '鸡胸肉',
          type: IngredientType.FOOD,
          baseUnit: BaseUnit.G,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: null,
          properties: { cfct_class: '禽畜肉类', edible_yield_rate: 1 },
        }),
      ).rejects.toThrow(BadRequestException);

      const createdZero = await service.createIngredient({
        name: '鸡胸肉',
        type: IngredientType.FOOD,
        baseUnit: BaseUnit.G,
        procurementEnabled: true,
        inventoryTracked: true,
        safetyStock: 0,
        reorderPoint: 100,
        targetStock: 200,
        properties: { cfct_class: '禽畜肉类', edible_yield_rate: 1 },
      });
      expect(createdZero.safetyStock).toBe(0);
      expect(createdZero.reorderPoint).toBeNull();
      expect(createdZero.targetStock).toBeNull();
    });

    it('无需入库时，免填安全库存并自动清空为 null', async () => {
      const { repo } = createRepo();
      const service = new IngredientService(repo);

      const created = await service.createIngredient({
        name: '菠菜',
        type: IngredientType.FOOD,
        baseUnit: BaseUnit.G,
        procurementEnabled: true,
        inventoryTracked: false,
        safetyStock: 500,
        properties: { cfct_class: '蔬菜类', edible_yield_rate: 0.9 },
      });
      expect(created.inventoryTracked).toBe(false);
      expect(created.safetyStock).toBeNull();
    });

    it('未开启用于采购/生产且非商城在售时，免填安全库存', async () => {
      const { repo } = createRepo();
      const service = new IngredientService(repo);

      const created = await service.createIngredient({
        name: '仅DIY补剂',
        type: IngredientType.SUPPLEMENT,
        baseUnit: BaseUnit.PCS,
        diyEnabled: true,
        procurementEnabled: false,
        inventoryTracked: true,
        safetyStock: null,
        properties: { add_timing: 'BEFORE_COOKING' },
      });
      expect(created.safetyStock).toBeNull();
    });

    it('补剂商城在售但未开启用于采购/生产、且需要入库时，更新表单需填安全库存', async () => {
      const existing = buildIngredient({
        id: 'supp-retail',
        name: '在售补剂',
        type: IngredientType.SUPPLEMENT,
        procurementEnabled: false,
        supplementRetailEnabled: true,
        inventoryTracked: true,
        safetyStock: null,
      });
      const { repo } = createRepo(existing);
      const service = new IngredientService(repo);

      await expect(
        service.updateIngredient('supp-retail', {
          name: '在售补剂',
          safetyStock: null,
        }),
      ).rejects.toThrow(BadRequestException);

      // 局部更新营养档案时，不阻断存量未设安全库存的原料
      const updatedNutrition = await service.updateIngredient('supp-retail', {
        nutritionProfile: { macros: {} } as any,
      });
      expect(updatedNutrition.safetyStock).toBeNull();
    });
  });

  describe('PurchasingService 备货提醒（方案B：现存 + 在途 < 安全库存）', () => {
    function buildPurchasingService(params: {
      ingredients: Ingredient[];
      balances: Map<string, number>;
      inTransit?: Map<string, number>;
      replenishmentInTransit?: Map<string, number>;
      skuMap?: Record<string, any[]>;
    }) {
      const ingredientRepository = {
        findAll: jest.fn(async () => params.ingredients),
      };
      const procurementSkuService = {
        batchFindActive: jest.fn(async () => params.skuMap ?? {}),
      };
      const recommendedProductService = {
        batchFindActive: jest.fn(async () => ({})),
      };
      const inventoryService = {
        getBalanceByIngredient: jest.fn(
          async (id: string) => params.balances.get(id) ?? 0,
        ),
        getInTransitByIngredientIds: jest.fn(
          async () => params.inTransit ?? new Map(),
        ),
        getReplenishmentInTransitByIngredientIds: jest.fn(
          async () => params.replenishmentInTransit ?? new Map(),
        ),
      };

      const service = Object.create(PurchasingService.prototype) as any;
      service.ingredientRepository = ingredientRepository;
      service.procurementSkuService = procurementSkuService;
      service.recommendedProductService = recommendedProductService;
      service.inventoryService = inventoryService;
      service.expandIngredientSearchTerms = jest.fn(async () => []);
      service.recordStockReplenishmentSearch = jest.fn(async () => undefined);
      return service as PurchasingService;
    }

    it('排除无需入库与未启用原料，仅读标准原料安全库存，并按现存+在途判定备货提醒', async () => {
      const ingredients = [
        // 1. 需入库且启用，现存 10 < 安全 50，无在途 -> 需备货（差 40）
        buildIngredient({
          id: 'low',
          name: '牛肉',
          type: IngredientType.FOOD,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: 50,
        }),
        // 2. 需入库且启用，现存 10 + 补货在途 40 = 50 >= 安全 50 -> 方案B 已覆盖，不提醒
        buildIngredient({
          id: 'covered',
          name: '自封袋',
          type: IngredientType.PACKAGING,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: 50,
        }),
        // 3. 需入库且启用，现存 10 + 在途 15 = 25 < 安全 50 -> 仍提醒（还差 25）
        buildIngredient({
          id: 'partial-transit',
          name: '藻油',
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: 50,
        }),
        // 4. 安全库存为 0，现存 0 -> 够用不提醒
        buildIngredient({
          id: 'zero-ok',
          name: '南瓜',
          type: IngredientType.FOOD,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: 0,
        }),
        // 5. 安全库存为 0，现存 -5 -> 负库存仍提醒（差 5）
        buildIngredient({
          id: 'zero-neg',
          name: '鸭胸',
          type: IngredientType.FOOD,
          procurementEnabled: true,
          inventoryTracked: true,
          safetyStock: 0,
        }),
        // 6. 无需入库 -> 不出现
        buildIngredient({
          id: 'untracked',
          name: '菠菜',
          type: IngredientType.FOOD,
          procurementEnabled: true,
          inventoryTracked: false,
          safetyStock: 100,
        }),
        // 7. 未用于采购/生产且非商城在售 -> 不出现
        buildIngredient({
          id: 'inactive',
          name: '仅DIY补剂',
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: false,
          supplementRetailEnabled: false,
          inventoryTracked: true,
          safetyStock: 100,
        }),
        // 8. 补剂商城在售（虽未用于采购/生产）且需入库 -> 出现并按安全库存提醒
        buildIngredient({
          id: 'retail-only',
          name: '在售鱼油',
          type: IngredientType.SUPPLEMENT,
          procurementEnabled: false,
          supplementRetailEnabled: true,
          inventoryTracked: true,
          safetyStock: 30,
        }),
      ];

      const service = buildPurchasingService({
        ingredients,
        balances: new Map([
          ['low', 10],
          ['covered', 10],
          ['partial-transit', 10],
          ['zero-ok', 0],
          ['zero-neg', -5],
          ['untracked', 0],
          ['inactive', 0],
          ['retail-only', 5],
        ]),
        replenishmentInTransit: new Map([
          ['covered', 40],
          ['partial-transit', 15],
        ]),
        // 即使旧 SKU 上有更高的安全库存，也不能覆盖标准原料
        skuMap: {
          'zero-ok': [
            {
              id: 'sku-1',
              name: '旧SKU',
              isDefault: true,
              isActive: true,
              purchaseToBaseRatio: 1,
              safetyStock: 999,
              reorderPoint: 999,
              targetStock: 999,
            },
          ],
        },
      });

      const all = await service.getStockReplenishmentIngredients({
        includeDaily: true,
      });
      const byId = new Map(all.map((item) => [item.id, item]));

      expect(byId.has('untracked')).toBe(false);
      expect(byId.has('inactive')).toBe(false);
      expect(byId.has('retail-only')).toBe(true);

      expect(byId.get('low')?.stockStatus).toBe('NEEDS_REPLENISHMENT');
      expect(byId.get('low')?.netShortageBaseQuantity).toBe(40);

      expect(byId.get('covered')?.stockStatus).toBe('SUFFICIENT');
      expect(byId.get('covered')?.netShortageBaseQuantity).toBe(0);

      expect(byId.get('partial-transit')?.stockStatus).toBe(
        'NEEDS_REPLENISHMENT',
      );
      expect(byId.get('partial-transit')?.netShortageBaseQuantity).toBe(25);

      expect(byId.get('zero-ok')?.safetyStock).toBe(0);
      expect(byId.get('zero-ok')?.stockStatus).toBe('SUFFICIENT');

      expect(byId.get('zero-neg')?.stockStatus).toBe('NEEDS_REPLENISHMENT');
      expect(byId.get('zero-neg')?.netShortageBaseQuantity).toBe(5);

      expect(byId.get('retail-only')?.stockStatus).toBe('NEEDS_REPLENISHMENT');
      expect(byId.get('retail-only')?.netShortageBaseQuantity).toBe(25);

      const onlyNeeds = await service.getStockReplenishmentIngredients({
        includeDaily: true,
        onlyNeedsReplenishment: true,
      });
      expect(onlyNeeds.map((item) => item.id).sort()).toEqual([
        'low',
        'partial-transit',
        'retail-only',
        'zero-neg',
      ]);
    });
  });
});
