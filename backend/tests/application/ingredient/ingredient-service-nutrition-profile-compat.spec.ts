import { Test, TestingModule } from '@nestjs/testing';
import { IngredientCostHistoryService } from '../../../src/application/ingredient/ingredient-cost-history.service';
import {
  INGREDIENT_REPOSITORY,
  IngredientService,
} from '../../../src/application/ingredient/ingredient.service';
import { Ingredient } from '../../../src/domain/ingredient';
import {
  BaseUnit,
  IngredientProcurementStrategy,
  IngredientType,
} from '../../../src/domain/ingredient/enums';

describe('IngredientService nutrition profile compatibility', () => {
  let service: IngredientService;

  const ingredientRepository = {
    findById: jest.fn(),
    findByIds: jest.fn(),
    findAll: jest.fn(),
    findByType: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    updatePrice: jest.fn(),
    updateEffectivePrice: jest.fn(),
    delete: jest.fn(),
    setTags: jest.fn(),
    getTags: jest.fn(),
  };

  const existingLegacyProfile = {
    items: [
      {
        nutrientCode: 'CA',
        nutrientName: '钙',
        value: 240,
        unit: 'mg',
        basisType: 'PER_100_G' as const,
        basisQuantity: 100,
        sourceType: 'MANUAL',
        sourceName: '内部整理',
        confidenceLevel: 'HIGH',
        isKeyNutrient: true,
        notes: '旧版数据',
      },
    ],
  };

  const createExistingIngredient = (nutritionProfile = existingLegacyProfile) =>
    new Ingredient(
      'ingredient-1',
      '碳酸钙',
      IngredientType.SUPPLEMENT,
      IngredientProcurementStrategy.DAILY_PURCHASE,
      false,
      false,
      null,
      null,
      null,
      '已有原料',
      BaseUnit.PCS,
      '粒',
      'bottle',
      1,
      10,
      10,
      null,
      null,
      null,
      null,
      null,
      { category_type: 'MINERAL' },
      nutritionProfile,
      false,
      12.5,
    );

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IngredientService,
        {
          provide: INGREDIENT_REPOSITORY,
          useValue: ingredientRepository,
        },
        { provide: IngredientCostHistoryService, useValue: { record: jest.fn() } },
      ],
    }).compile();

    service = module.get(IngredientService);
    jest.clearAllMocks();
    ingredientRepository.save.mockImplementation(async (ingredient: any) => ingredient);
  });

  it('更新原料时保留当前价（2026-11-06：创建价已退出算价）', async () => {
    ingredientRepository.findById.mockResolvedValue(createExistingIngredient());

    await service.updateIngredient('ingredient-1', {
      name: '碳酸钙（新）',
    } as any);

    const saved: any = ingredientRepository.save.mock.calls[0][0];
    expect(saved.currentPricePerPurchaseUnit).toBeGreaterThan(0);
  });

  it('does not generate legacy active_nutrients from nutritionProfile on create', async () => {
    const result = await service.createIngredient({
      name: '海带片',
      type: IngredientType.SUPPLEMENT,
      procurementStrategy: IngredientProcurementStrategy.DAILY_PURCHASE,
      diyEnabled: true,
      procurementEnabled: false,
      baseUnit: BaseUnit.PCS,
      unitDisplayLabel: '片',
      properties: { category_type: 'MINERAL' },
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        macros: {},
        minerals: { iodine: 150 },
        vitamins: {},
        fattyAcids: {},
        aminoAcids: {},
        customItems: [],
      } as any,
    });

    expect((result.properties as any).active_nutrients).toBeUndefined();
    expect(ingredientRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        properties: expect.not.objectContaining({
          active_nutrients: expect.anything(),
        }),
      }),
      undefined,
    );
  });

  it('preserves explicit legacy items[] payload on update', async () => {
    const updatedLegacyProfile = {
      items: [
        {
          nutrientCode: 'I',
          nutrientName: '碘',
          value: 150,
          unit: 'mg',
          basisType: 'PER_100_G' as const,
          basisQuantity: 100,
          sourceType: 'LABEL',
          sourceName: '新标签',
          confidenceLevel: 'MEDIUM',
          isKeyNutrient: true,
          notes: '更新后数据',
        },
      ],
    };

    ingredientRepository.findById.mockResolvedValue(createExistingIngredient());

    const result = await service.updateIngredient('ingredient-1', {
      nutritionProfile: updatedLegacyProfile,
    });

    expect(result.nutritionProfile).toEqual(updatedLegacyProfile);
    expect(ingredientRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        nutritionProfile: updatedLegacyProfile,
      }),
      undefined,
      { skipNutritionProfileWrite: false },
    );
  });

  it('keeps existing legacy items[] when update omits nutritionProfile', async () => {
    ingredientRepository.findById.mockResolvedValue(createExistingIngredient());

    const result = await service.updateIngredient('ingredient-1', {
      notes: '只改备注',
    });

    expect(result.nutritionProfile).toEqual(existingLegacyProfile);
    expect(ingredientRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        nutritionProfile: existingLegacyProfile,
      }),
      undefined,
      { skipNutritionProfileWrite: true },
    );
  });
});
