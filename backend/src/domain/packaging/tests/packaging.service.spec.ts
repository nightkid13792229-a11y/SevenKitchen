import { Ingredient } from '../../ingredient';
import { IngredientType } from '../../ingredient/enums';
import {
  ICE_PACK_INGREDIENT_ID,
  PackagingService,
} from '../packaging.service';

function makePackagingIngredient(params: {
  id: string;
  name: string;
  productModel?: string;
  maxCapacityG?: number;
  weightG?: number;
}): Ingredient {
  return {
    id: params.id,
    name: params.name,
    type: IngredientType.PACKAGING,
    productModel: params.productModel,
    maxCapacityG: params.maxCapacityG,
    weightG: params.weightG ?? 10,
    getUnitCost: () => 1,
  } as unknown as Ingredient;
}

describe('PackagingService.calculateShippingContainers', () => {
  const icePack = makePackagingIngredient({
    id: ICE_PACK_INGREDIENT_ID,
    name: '冰袋 200ml',
    productModel: '200ml生物冰袋深蓝色加厚',
    weightG: 200,
  });

  it('matches box number and thermal bag from name when productModel stores dimensions', async () => {
    const packagingItems: Ingredient[] = [
      makePackagingIngredient({
        id: 'box-3',
        name: '3号泡沫箱',
        productModel: '内尺寸长宽高36.5*26*15.5cm,壁厚2.4cm',
        maxCapacityG: 5000,
        weightG: 143,
      }),
      makePackagingIngredient({
        id: 'box-4',
        name: '4号泡沫箱',
        productModel: '内尺寸长宽高30*18*14.5cm,壁厚2cm',
        maxCapacityG: 2500,
        weightG: 83,
      }),
      makePackagingIngredient({
        id: 'box-6',
        name: '6号泡沫箱',
        productModel: '内尺寸长宽高21×11.5×13.5cm,壁厚1.5cm',
        maxCapacityG: 1000,
        weightG: 40,
      }),
      makePackagingIngredient({
        id: 'bag-3',
        name: '铝箔保温袋 适配3号箱',
        productModel: '长宽高34*24*33cm,厚2mm',
        weightG: 20,
      }),
      makePackagingIngredient({
        id: 'bag-4',
        name: '铝箔保温袋 适配4号箱',
        productModel: '长宽高30*17*26cm,厚2mm',
        weightG: 13,
      }),
      icePack,
    ];

    const ingredientRepo = {
      findByType: jest.fn().mockResolvedValue(packagingItems),
      findById: jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(packagingItems.find((i) => i.id === id) ?? null),
        ),
    } as any;

    const service = new PackagingService(ingredientRepo);

    // 1000g should select 4号泡沫箱 (excludes supplement-only 6号箱) + 适配4号箱保温袋 + 3个冰袋
    const smallOrder = await service.calculateShippingContainers(1000);
    expect(smallOrder).toHaveLength(1);
    expect(smallOrder[0].boxItem.id).toBe('box-4');
    expect(smallOrder[0].thermalItem.id).toBe('bag-4');
    expect(smallOrder[0].icePacks).toBe(3);

    // 3500g should select 3号泡沫箱 + 适配3号箱保温袋 + 5个冰袋
    const mediumOrder = await service.calculateShippingContainers(3500);
    expect(mediumOrder).toHaveLength(1);
    expect(mediumOrder[0].boxItem.id).toBe('box-3');
    expect(mediumOrder[0].thermalItem.id).toBe('bag-3');
    expect(mediumOrder[0].icePacks).toBe(5);

    // 6000g should split into 3号泡沫箱 (5000g) + 4号泡沫箱 (remaining 1000g)
    const largeOrder = await service.calculateShippingContainers(6000);
    expect(largeOrder).toHaveLength(2);
    expect(largeOrder[0].boxItem.id).toBe('box-3');
    expect(largeOrder[0].thermalItem.id).toBe('bag-3');
    expect(largeOrder[0].icePacks).toBe(5);
    expect(largeOrder[1].boxItem.id).toBe('box-4');
    expect(largeOrder[1].thermalItem.id).toBe('bag-4');
    expect(largeOrder[1].icePacks).toBe(3);
  });

  it('still works when box number and thermal bag hint are stored in productModel', async () => {
    const packagingItems: Ingredient[] = [
      makePackagingIngredient({
        id: 'box-4-legacy',
        name: '泡沫箱',
        productModel: '4号箱',
        maxCapacityG: 2500,
      }),
      makePackagingIngredient({
        id: 'bag-4-legacy',
        name: '铝箔保温袋',
        productModel: '适配4号箱',
      }),
      icePack,
    ];

    const ingredientRepo = {
      findByType: jest.fn().mockResolvedValue(packagingItems),
      findById: jest
        .fn()
        .mockImplementation((id: string) =>
          Promise.resolve(packagingItems.find((i) => i.id === id) ?? null),
        ),
    } as any;

    const service = new PackagingService(ingredientRepo);
    const result = await service.calculateShippingContainers(1000);
    expect(result).toHaveLength(1);
    expect(result[0].boxItem.id).toBe('box-4-legacy');
    expect(result[0].thermalItem.id).toBe('bag-4-legacy');
    expect(result[0].icePacks).toBe(3);
  });
});
