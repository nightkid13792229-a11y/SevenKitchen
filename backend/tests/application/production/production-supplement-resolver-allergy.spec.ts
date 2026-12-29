import { AllergenVocabularyService } from '../../../src/application/health/allergen-vocabulary.service';
import { ProductionSupplementResolverService } from '../../../src/application/production/production-supplement-resolver.service';

describe('Phase 1 allergen fixes — profile untagged scan & kitchen forced supplement switch', () => {
  describe('AllergenVocabularyService.getDogAllergenProfile (P0-5)', () => {
    it('scans untagged ingredients in library for out-of-vocabulary allergens and ignores placeholders', async () => {
      const mockPrisma: any = {
        allergenTag: {
          findMany: jest.fn().mockResolvedValue([
            { code: 'chicken', name: '鸡肉', aliases: ['鸡胸'], commonRank: 60 },
            { code: 'egg', name: '鸡蛋', aliases: ['蛋壳'], commonRank: 50 },
          ]),
        },
        ingredientAllergenTag: {
          findMany: jest.fn().mockResolvedValue([
            {
              ingredient: { name: '鸡胸' },
              allergenTag: { code: 'chicken' },
            },
            {
              ingredient: { name: '鸡蛋壳粉' },
              allergenTag: { code: 'egg' },
            },
          ]),
        },
        ingredient: {
          findMany: jest.fn().mockResolvedValue([
            { name: '鸡胸' },
            { name: '鸡蛋壳粉' },
            { name: '野生蓝莓' },
            { name: '有机胡萝卜' },
            { name: '蛋氨酸锌' },
          ]),
        },
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            allergyFoods: '无',
            allergyRecords: [
              { allergen: '鸡肉', certainty: 'CONFIRMED', source: 'OWNER' },
              { allergen: '吃蓝莓拉稀', certainty: 'SUSPECTED', source: 'OWNER' },
              { allergen: '胡萝卜', certainty: 'RULED_OUT', source: 'OWNER' },
            ],
          }),
        },
      };

      const service = new AllergenVocabularyService(mockPrisma);
      const profile = await service.getDogAllergenProfile('dog-1');

      expect(profile.hasAnyAllergen).toBe(true);
      // 鸡肉按方案 B 命中 鸡胸 + 鸡蛋壳粉；吃蓝莓拉稀 剥离症状后命中未打标的 野生蓝莓；
      // 胡萝卜为 RULED_OUT 不命中；蛋氨酸锌不误报。
      expect(profile.avoidedIngredientNames).toEqual(
        ['野生蓝莓', '鸡蛋壳粉', '鸡胸'].sort(),
      );
      expect(profile.confirmedIngredientNames).toEqual(
        ['鸡蛋壳粉', '鸡胸'].sort(),
      );
    });
  });

  describe('ProductionSupplementResolverService allergen-first switch & split (Patch 1)', () => {
    const eqGroup = {
      id: 'grp-ca',
      code: 'CA_MINERAL',
      name: '钙·矿物盐',
      status: 'APPROVED',
      isActive: true,
      nutrientKey: 'minerals.calcium',
      nutrientLabel: '钙',
      nutrientUnit: 'mg',
    };

    const eggshellRow = {
      id: 'supp-eggshell',
      name: '鸡蛋壳粉',
      brand: '西知堂',
      productModel: null,
      type: 'SUPPLEMENT',
      baseUnit: 'G',
      unitDisplayLabel: 'g',
      physicalForm: 'POWDER',
      procurementEnabled: true,
      inventoryTracked: true,
      equivalenceGroupId: 'grp-ca',
      equivalencePriority: 10,
      properties: { label_names: ['鸡蛋壳粉'] },
      nutritionProfile: { minerals: { calcium: 38000 } },
      allergenTags: [
        { allergenTag: { name: '鸡蛋', code: 'egg', aliases: ['蛋', '蛋壳'] } },
      ],
      equivalenceGroup: eqGroup,
    };

    const calciumCarbRow = {
      id: 'supp-ca-carb',
      name: '碳酸钙粉',
      brand: 'NOW',
      productModel: null,
      type: 'SUPPLEMENT',
      baseUnit: 'G',
      unitDisplayLabel: 'g',
      physicalForm: 'POWDER',
      procurementEnabled: true,
      inventoryTracked: true,
      equivalenceGroupId: 'grp-ca',
      equivalencePriority: 20,
      properties: { label_names: ['碳酸钙'] },
      nutritionProfile: { minerals: { calcium: 40000 } },
      allergenTags: [],
      equivalenceGroup: eqGroup,
    };

    const buildResolver = (dogs: any[]) => {
      const mockPrisma: any = {
        ingredient: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([eggshellRow])
            .mockResolvedValueOnce([eggshellRow, calciumCarbRow]),
        },
        inventoryLedgerEntry: {
          groupBy: jest.fn().mockResolvedValue([
            // 故意让原补剂鸡蛋壳粉库存非常充足！
            { ingredientId: 'supp-eggshell', _sum: { deltaG: 5000 } },
            { ingredientId: 'supp-ca-carb', _sum: { deltaG: 5000 } },
          ]),
        },
        dog: {
          findMany: jest.fn().mockResolvedValue(dogs),
        },
      };
      const mockDosage: any = {
        resolveConcentration: jest
          .fn()
          .mockReturnValue({ status: 'OK', value: 380, unit: 'mg' }),
      };
      return new ProductionSupplementResolverService(mockPrisma, mockDosage);
    };

    const baseSnapshot = {
      name: '牛肉红薯能量餐',
      production_loss_rate: 1.0,
      items: [
        {
          ingredient_id: 'supp-eggshell',
          ingredient_type: 'SUPPLEMENT',
          name: '鸡蛋壳粉',
          ratio: 0.5,
          unit: 'G',
        },
      ],
    };

    it('forces switch from 鸡蛋壳粉 to 碳酸钙粉 for 鸡肉-allergic dog (Scheme B) even when 鸡蛋壳粉 has plenty of stock', async () => {
      const resolver = buildResolver([
        {
          id: 'dog-chicken',
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'CONFIRMED' }],
        },
      ]);

      const result = await resolver.resolveForProductionItems({
        items: [
          {
            orderItemId: 'oi-1',
            dogId: 'dog-chicken',
            dogName: '豆包',
            recipeSnapshotId: 'snap-1',
            productionGroupKey: 'group-1',
            recipeSnapshot: baseSnapshot,
            dailyIntakeG: 200,
            quantityG: 1000,
          },
        ],
      });

      expect(result.groups).toHaveLength(1);
      expect(result.groups[0].hasSupplementSwitch).toBe(true);
      expect(result.groups[0].switchedDetails[0].fromName).toBe('鸡蛋壳粉');
      expect(result.groups[0].switchedDetails[0].toName).toBe('碳酸钙粉');
      expect(result.groups[0].switchedDetails[0].reason).toContain('过敏原');
    });

    it('splits a shared pot so non-allergic dog keeps 鸡蛋壳粉 while chicken-allergic dog switches to 碳酸钙粉', async () => {
      const resolver = buildResolver([
        {
          id: 'dog-safe',
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡蛋', certainty: 'RULED_OUT' }],
        },
        {
          id: 'dog-allergic',
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡肉', certainty: 'CONFIRMED' }],
        },
      ]);

      const result = await resolver.resolveForProductionItems({
        items: [
          {
            orderItemId: 'oi-safe',
            dogId: 'dog-safe',
            dogName: '旺财',
            recipeSnapshotId: 'snap-1',
            productionGroupKey: 'group-shared',
            recipeSnapshot: baseSnapshot,
            dailyIntakeG: 200,
            quantityG: 1000,
          },
          {
            orderItemId: 'oi-allergic',
            dogId: 'dog-allergic',
            dogName: '豆包',
            recipeSnapshotId: 'snap-1',
            productionGroupKey: 'group-shared',
            recipeSnapshot: baseSnapshot,
            dailyIntakeG: 200,
            quantityG: 1000,
          },
        ],
      });

      expect(result.groups).toHaveLength(2);
      const safeGroup = result.groups.find((g) =>
        g.items.some((i) => i.dogId === 'dog-safe'),
      );
      const allergicGroup = result.groups.find((g) =>
        g.items.some((i) => i.dogId === 'dog-allergic'),
      );
      expect(safeGroup?.hasSupplementSwitch).toBe(false);
      expect(allergicGroup?.hasSupplementSwitch).toBe(true);
      expect(allergicGroup?.switchedDetails[0].toName).toBe('碳酸钙粉');
    });

    it('B-1 食品安全红线：原补剂命中过敏原且无可用安全替代款时，即使 force=true 也必须硬阻断', async () => {
      const mockPrisma: any = {
        ingredient: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([{ ...eggshellRow, equivalenceGroupId: null, equivalenceGroup: null }])
            .mockResolvedValueOnce([{ ...eggshellRow, equivalenceGroupId: null, equivalenceGroup: null }]),
        },
        inventoryLedgerEntry: {
          groupBy: jest.fn().mockResolvedValue([
            { ingredientId: 'supp-eggshell', _sum: { deltaG: 5000 } },
          ]),
        },
        dog: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'dog-chicken',
              allergyFoods: null,
              allergyRecords: [{ allergen: '鸡肉', certainty: 'CONFIRMED' }],
            },
          ]),
        },
      };
      const mockDosage: any = {
        resolveConcentration: jest
          .fn()
          .mockReturnValue({ status: 'OK', value: 380, unit: 'mg' }),
      };
      const resolver = new ProductionSupplementResolverService(mockPrisma, mockDosage);

      await expect(
        resolver.resolveForProductionItems({
          force: true,
          items: [
            {
              orderItemId: 'oi-1',
              dogId: 'dog-chicken',
              dogName: '豆包',
              recipeSnapshotId: 'snap-1',
              productionGroupKey: 'group-1',
              recipeSnapshot: baseSnapshot,
              dailyIntakeG: 200,
              quantityG: 1000,
            },
          ],
        }),
      ).rejects.toThrow('排产拦截（过敏安全红线）');
    });

    it('试吃装现货备货规则（disallowAllergenicSwitch=true）：无敏碳酸钙缺货时禁止自动切换为鸡蛋壳粉', async () => {
      const mockPrisma: any = {
        ingredient: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([calciumCarbRow])
            .mockResolvedValueOnce([calciumCarbRow, eggshellRow]),
        },
        inventoryLedgerEntry: {
          groupBy: jest.fn().mockResolvedValue([
            // 无敏碳酸钙缺货，致敏鸡蛋壳粉库存充足
            { ingredientId: 'supp-ca-carb', _sum: { deltaG: 0 } },
            { ingredientId: 'supp-eggshell', _sum: { deltaG: 5000 } },
          ]),
        },
        dog: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const mockDosage: any = {
        resolveConcentration: jest
          .fn()
          .mockReturnValue({ status: 'OK', value: 380, unit: 'mg' }),
      };
      const resolver = new ProductionSupplementResolverService(mockPrisma, mockDosage);

      await expect(
        resolver.resolveForSingleSnapshot({
          recipeSnapshot: {
            name: '低敏牛肉餐',
            production_loss_rate: 1.0,
            items: [
              {
                ingredient_id: 'supp-ca-carb',
                ingredient_type: 'SUPPLEMENT',
                name: '碳酸钙粉',
                ratio: 0.5,
                unit: 'G',
              },
            ],
          },
          totalNetWeightG: 1000,
          disallowAllergenicSwitch: true,
        }),
      ).rejects.toThrow('试吃装现货备货禁止自动切换至致敏补剂');
    });

    it('H-3 修复：单条多词记录“牛肉、鸡肉”正确拆分触发换补剂，且“鸡毛菜”不会误伤鸡蛋壳粉', async () => {
      const resolverMulti = buildResolver([
        {
          id: 'dog-multi',
          allergyFoods: null,
          allergyRecords: [{ allergen: '牛肉、鸡肉', certainty: 'CONFIRMED' }],
        },
      ]);
      const multiRes = await resolverMulti.resolveForProductionItems({
        items: [
          {
            orderItemId: 'oi-multi',
            dogId: 'dog-multi',
            dogName: '团子',
            recipeSnapshotId: 'snap-1',
            productionGroupKey: 'group-multi',
            recipeSnapshot: baseSnapshot,
            dailyIntakeG: 200,
            quantityG: 1000,
          },
        ],
      });
      expect(multiRes.groups[0].hasSupplementSwitch).toBe(true);
      expect(multiRes.groups[0].switchedDetails[0].toName).toBe('碳酸钙粉');

      const resolverVeggie = buildResolver([
        {
          id: 'dog-veggie',
          allergyFoods: null,
          allergyRecords: [{ allergen: '鸡毛菜', certainty: 'CONFIRMED' }],
        },
      ]);
      const veggieRes = await resolverVeggie.resolveForProductionItems({
        items: [
          {
            orderItemId: 'oi-veggie',
            dogId: 'dog-veggie',
            dogName: '小白',
            recipeSnapshotId: 'snap-1',
            productionGroupKey: 'group-veggie',
            recipeSnapshot: baseSnapshot,
            dailyIntakeG: 200,
            quantityG: 1000,
          },
        ],
      });
      expect(veggieRes.groups[0].hasSupplementSwitch).toBe(false);
    });
  });
});
