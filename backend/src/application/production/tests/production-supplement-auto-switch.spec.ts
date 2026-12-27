jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

import { BadRequestException } from '@nestjs/common';
import { ProductionSupplementResolverService } from '../production-supplement-resolver.service';
import { SupplementDosageService } from '../../supplement-shop/supplement-dosage.service';
import { AutoDisableTraceSupplementService } from '../../inventory/auto-disable-trace-supplement.service';
import {
  formatSupplementUnitConcentration,
  getSupplementTraceDisableThreshold,
} from '../supplement-concentration.util';
import { formatProductionSheetRow } from '../production-sheet-format.util';
import { PdfGeneratorService } from '../../../infrastructure/services/pdf-generator.service';
import { StaffProductionService } from '../kitchen.service';
import { PackagingUnit, PackagingUnitStatus, ProductionBatch, ProductionBatchStatus } from '../../../domain/production';

describe('Production supplement auto-switch & trace auto-disable', () => {
  const dosageService = new SupplementDosageService();

  function makeSupplementRow(overrides: Record<string, any>) {
    return {
      id: 'supp-1',
      name: '葡萄糖酸锌',
      brand: 'SWANSON',
      productModel: '250粒/瓶，30mg锌/粒',
      type: 'SUPPLEMENT',
      baseUnit: 'PCS',
      unitDisplayLabel: '粒',
      physicalForm: 'CAPSULE',
      procurementEnabled: true,
      inventoryTracked: true,
      equivalenceGroupId: 'grp-zinc',
      equivalencePriority: 0,
      properties: {
        label_category: 'FEED_ADDITIVE',
        label_names: ['葡萄糖酸锌'],
      },
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        minerals: { zinc: 30 },
      },
      allergenTags: [],
      equivalenceGroup: {
        id: 'grp-zinc',
        code: 'ZINC_ORGANIC_SALT',
        name: '锌 · 有机盐',
        status: 'APPROVED',
        isActive: true,
        nutrientKey: 'minerals.zinc',
        nutrientLabel: '锌',
        nutrientUnit: 'mg',
      },
      ...overrides,
    };
  }

  function buildResolver(params: {
    ingredients: any[];
    stockById: Record<string, number>;
    dogs?: Array<{ id: string; allergyFoods?: string | null; allergyRecords?: Array<{ allergen: string }> }>;
  }) {
    const ingMap = new Map(params.ingredients.map((i) => [i.id, i]));
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where?.id?.in) {
            return where.id.in.map((id: string) => ingMap.get(id)).filter(Boolean);
          }
          if (where?.equivalenceGroupId?.in) {
            const gids = new Set(where.equivalenceGroupId.in);
            return params.ingredients.filter((i) => gids.has(i.equivalenceGroupId));
          }
          return [];
        }),
      },
      inventoryLedgerEntry: {
        groupBy: jest.fn().mockImplementation(async ({ where }: any) => {
          const ids: string[] = where?.ingredientId?.in || [];
          return ids.map((id) => ({
            ingredientId: id,
            _sum: { deltaG: params.stockById[id] ?? 0 },
          }));
        }),
      },
      dog: {
        findMany: jest.fn().mockResolvedValue(params.dogs ?? []),
      },
    };
    return new ProductionSupplementResolverService(prisma, dosageService);
  }

  it('formats unit concentration and trace disable thresholds accurately', () => {
    const zinc = makeSupplementRow({});
    expect(formatSupplementUnitConcentration(zinc, dosageService)).toBe('30mg/粒');
    expect(getSupplementTraceDisableThreshold(zinc)).toEqual({
      threshold: 1,
      unitLabel: '粒',
    });

    const vitELiquid = makeSupplementRow({
      name: '维生素E',
      baseUnit: 'PCS',
      unitDisplayLabel: '滴',
      physicalForm: 'LIQUID',
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        vitamins: { vitaminE: 15 },
      },
      equivalenceGroup: {
        id: 'grp-ve',
        code: 'VITAMIN_E',
        name: '维生素 E',
        status: 'APPROVED',
        isActive: true,
        nutrientKey: 'vitamins.vitaminE',
        nutrientLabel: '维生素 E',
        nutrientUnit: 'IU',
      },
    });
    expect(formatSupplementUnitConcentration(vitELiquid, dosageService)).toBe('15IU/滴');
    expect(getSupplementTraceDisableThreshold(vitELiquid)).toEqual({
      threshold: 10,
      unitLabel: '滴',
    });

    const powder = makeSupplementRow({
      name: '碳酸钙粉',
      baseUnit: 'G',
      unitDisplayLabel: 'g',
      physicalForm: 'POWDER',
      nutritionProfile: {
        meta: { rawBasisType: 'PER_1_G' },
        minerals: { calcium: 353 },
      },
      equivalenceGroup: {
        id: 'grp-ca',
        code: 'CALCIUM_MINERAL_SALT',
        name: '钙 · 矿物盐',
        status: 'APPROVED',
        isActive: true,
        nutrientKey: 'minerals.calcium',
        nutrientLabel: '钙',
        nutrientUnit: 'mg',
      },
    });
    expect(formatSupplementUnitConcentration(powder, dosageService)).toBe('353mg/g');
    expect(getSupplementTraceDisableThreshold(powder)).toEqual({
      threshold: 2,
      unitLabel: 'g',
    });
  });

  it('uses old supplement tail stock first, avoids mixing in a single group, and switches when tail stock is insufficient', async () => {
    const oldZinc = makeSupplementRow({
      id: 'zinc-old',
      name: '葡萄糖酸锌',
      brand: 'NOW FOODS',
      unitDisplayLabel: '片',
      physicalForm: 'TABLET',
      procurementEnabled: true,
      equivalencePriority: 0,
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        minerals: { zinc: 50 },
      },
    });
    const newZinc = makeSupplementRow({
      id: 'zinc-new',
      name: '葡萄糖酸锌',
      brand: 'SWANSON',
      unitDisplayLabel: '粒',
      physicalForm: 'CAPSULE',
      procurementEnabled: true,
      equivalencePriority: 1,
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        minerals: { zinc: 30 },
      },
    });

    // 目标需要约 1.07 片旧款（50mg*1.07 = 53.5mg），库存 1.2 片够第一单、不够第二单
    const makeSnapshot = (id: string, name: string) => ({
      id,
      name,
      version: 1,
      production_loss_rate: 1.07,
      items: [
        {
          ingredient_id: 'zinc-old',
          ingredient_type: 'SUPPLEMENT',
          name: '葡萄糖酸锌',
          base_unit: 'PCS',
          unit_display_label: '片',
          supplement_targets: [
            { fieldPath: 'minerals.zinc', label: '锌', unit: 'mg', targetValuePerKg: 50 },
          ],
          nutrition_profile_snapshot: oldZinc.nutritionProfile,
        },
      ],
    });

    const resolver = buildResolver({
      ingredients: [oldZinc, newZinc],
      stockById: { 'zinc-old': 1.2, 'zinc-new': 50 },
    });

    const { groups } = await resolver.resolveForProductionItems({
      items: [
        {
          orderItemId: 'oi-1',
          recipeSnapshotId: 'r-1',
          productionGroupKey: 'r-1::sig',
          recipeSnapshot: makeSnapshot('r-1', '食谱A'),
          dailyIntakeG: 200,
          quantityG: 1000, // 生料 1070g -> 需旧锌 1.07 片（<= 1.2，继续用旧款！）
        },
        {
          orderItemId: 'oi-2',
          recipeSnapshotId: 'r-2',
          productionGroupKey: 'r-2::sig',
          recipeSnapshot: makeSnapshot('r-2', '食谱B'),
          dailyIntakeG: 200,
          quantityG: 1000, // 虚拟池仅剩 0.13 片（< 1.07，绝不混用，整组切新款！）
        },
      ],
    });

    expect(groups).toHaveLength(2);
    expect(groups[0].hasSupplementSwitch).toBe(false);
    expect(groups[0].recipeSnapshot.items[0].ingredient_id).toBe('zinc-old');
    expect(groups[0].recipeSnapshot.items[0].unitConcentration).toBe('50mg/片');

    expect(groups[1].hasSupplementSwitch).toBe(true);
    expect(groups[1].recipeSnapshot.items[0].ingredient_id).toBe('zinc-new');
    expect(groups[1].recipeSnapshot.items[0].unitConcentration).toBe('30mg/粒');
    expect(groups[1].recipeSnapshot.items[0].autoSwitchedFromName).toBe('葡萄糖酸锌');
  });

  it('converts legacy recipes without supplement_targets using equivalence group concentration ratio (Track 2)', async () => {
    const oldZinc = makeSupplementRow({
      id: 'zinc-old',
      name: '葡萄糖酸锌',
      brand: 'NOW FOODS',
      unitDisplayLabel: '片',
      physicalForm: 'TABLET',
      procurementEnabled: false,
      equivalencePriority: 1,
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        minerals: { zinc: 50 },
      },
    });
    const newZinc = makeSupplementRow({
      id: 'zinc-new',
      name: '葡萄糖酸锌',
      brand: 'SWANSON',
      unitDisplayLabel: '粒',
      physicalForm: 'CAPSULE',
      procurementEnabled: true,
      equivalencePriority: 0,
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        minerals: { zinc: 30 },
      },
    });

    const legacySnapshot = {
      id: 'r-legacy',
      name: '早期定制食谱',
      version: 1,
      production_loss_rate: 1.0,
      items: [
        {
          ingredient_id: 'zinc-old',
          ingredient_type: 'SUPPLEMENT',
          name: '葡萄糖酸锌',
          ratio: 0.03, // 1000g * 0.03% = 0.3 片旧款 (15mg 锌) -> 应折算为 0.5 粒新款 (30mg/粒)
        },
      ],
    };

    const resolver = buildResolver({
      ingredients: [oldZinc, newZinc],
      stockById: { 'zinc-old': 0, 'zinc-new': 20 },
    });

    const { groups } = await resolver.resolveForProductionItems({
      items: [
        {
          orderItemId: 'oi-legacy',
          recipeSnapshotId: 'r-legacy',
          productionGroupKey: 'r-legacy::sig',
          recipeSnapshot: legacySnapshot,
          dailyIntakeG: 200,
          quantityG: 1000,
        },
      ],
    });

    expect(groups[0].hasSupplementSwitch).toBe(true);
    const switchedItem = groups[0].recipeSnapshot.items[0];
    expect(switchedItem.ingredient_id).toBe('zinc-new');
    expect(switchedItem.supplement_targets).toEqual([
      {
        fieldPath: 'minerals.zinc',
        label: '锌',
        unit: 'mg',
        targetValuePerKg: 15,
      },
    ]);
  });

  it('splits merged pot when one dog is allergic to preferred replacement (fish oil vs algae oil)', async () => {
    const omegaGroup = {
      id: 'grp-omega3',
      code: 'OMEGA3_FISH_OIL',
      name: 'Omega-3 · 鱼油/藻油',
      status: 'APPROVED',
      isActive: true,
      nutrientKey: 'derived.epaDha',
      nutrientLabel: 'EPA+DHA',
      nutrientUnit: 'mg',
    };
    const oldFishOil = makeSupplementRow({
      id: 'oil-old',
      name: '鱼油',
      brand: 'NOW FOODS',
      procurementEnabled: false,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 2,
      equivalenceGroup: omegaGroup,
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        fattyAcids: { epa: 500, dha: 250 },
      },
    });
    const newFishOil = makeSupplementRow({
      id: 'oil-fish',
      name: '鱼油',
      brand: 'NOW FOODS',
      procurementEnabled: true,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 0,
      equivalenceGroup: omegaGroup,
      allergenTags: [{ allergenTag: { name: '鱼类', code: 'fish', aliases: ['鱼'] } }],
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        fattyAcids: { epa: 180, dha: 120 },
      },
    });
    const algaeOil = makeSupplementRow({
      id: 'oil-algae',
      name: '藻油',
      brand: "Doctor's Best",
      procurementEnabled: true,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 1,
      equivalenceGroup: omegaGroup,
      allergenTags: [],
      nutritionProfile: {
        meta: { rawBasisType: 'PER_SERVING' },
        fattyAcids: { epa: 200, dha: 400 },
      },
    });

    const sharedSnapshot = {
      id: 'r-shared',
      name: '通用鲜食',
      version: 1,
      production_loss_rate: 1.0,
      items: [
        {
          ingredient_id: 'oil-old',
          ingredient_type: 'SUPPLEMENT',
          name: '鱼油',
          ratio: 0.1,
        },
      ],
    };

    const resolver = buildResolver({
      ingredients: [oldFishOil, newFishOil, algaeOil],
      stockById: { 'oil-old': 0, 'oil-fish': 100, 'oil-algae': 100 },
      dogs: [
        { id: 'dog-normal', allergyFoods: null, allergyRecords: [] },
        { id: 'dog-allergic', allergyFoods: '鱼', allergyRecords: [{ allergen: '鱼类' }] },
      ],
    });

    const { groups } = await resolver.resolveForProductionItems({
      items: [
        {
          orderItemId: 'oi-normal',
          dogId: 'dog-normal',
          recipeSnapshotId: 'r-shared',
          productionGroupKey: 'r-shared::sig',
          recipeSnapshot: sharedSnapshot,
          dailyIntakeG: 200,
          quantityG: 1000,
        },
        {
          orderItemId: 'oi-allergic',
          dogId: 'dog-allergic',
          recipeSnapshotId: 'r-shared',
          productionGroupKey: 'r-shared::sig',
          recipeSnapshot: sharedSnapshot,
          dailyIntakeG: 200,
          quantityG: 1000,
        },
      ],
    });

    expect(groups).toHaveLength(2);
    const normalGroup = groups.find((g) => g.items[0].dogId === 'dog-normal')!;
    const allergicGroup = groups.find((g) => g.items[0].dogId === 'dog-allergic')!;
    expect(normalGroup.recipeSnapshot.items[0].ingredient_id).toBe('oil-fish');
    expect(allergicGroup.recipeSnapshot.items[0].ingredient_id).toBe('oil-algae');
  });

  it('blocks scheduling when entire equivalence group lacks stock', async () => {
    const oldZinc = makeSupplementRow({
      id: 'zinc-old',
      procurementEnabled: false,
      equivalencePriority: 1,
    });
    const newZinc = makeSupplementRow({
      id: 'zinc-new',
      procurementEnabled: true,
      equivalencePriority: 0,
    });

    const resolver = buildResolver({
      ingredients: [oldZinc, newZinc],
      stockById: { 'zinc-old': 0, 'zinc-new': 0.1 },
    });

    await expect(
      resolver.resolveForProductionItems({
        items: [
          {
            orderItemId: 'oi-1',
            recipeSnapshotId: 'r-1',
            productionGroupKey: 'r-1::sig',
            recipeSnapshot: {
              id: 'r-1',
              name: '牛肉鲜食',
              version: 1,
              production_loss_rate: 1.0,
              items: [
                {
                  ingredient_id: 'zinc-old',
                  ingredient_type: 'SUPPLEMENT',
                  name: '葡萄糖酸锌',
                  supplement_targets: [
                    { fieldPath: 'minerals.zinc', label: '锌', unit: 'mg', targetValuePerKg: 30 },
                  ],
                  nutrition_profile_snapshot: oldZinc.nutritionProfile,
                },
              ],
            },
            dailyIntakeG: 200,
            quantityG: 1000,
          },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('auto-disables trace supplement ONLY when <= threshold, zero in-transit, and active sibling exists', async () => {
    const updates: any[] = [];
    const notifications: string[] = [];
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 've-swanson',
            name: '维生素E',
            brand: 'SWANSON',
            productModel: '200IU/粒',
            baseUnit: 'PCS',
            unitDisplayLabel: '粒',
            physicalForm: 'CAPSULE',
            properties: {},
            equivalenceGroupId: 'grp-ve',
            equivalenceGroup: {
              id: 'grp-ve',
              name: '维生素 E',
              status: 'APPROVED',
              isActive: true,
              ingredients: [
                { id: 've-swanson', name: '维生素E', brand: 'SWANSON', equivalencePriority: 1 },
                { id: 've-liquid', name: '维生素E', brand: 'NOW Foods', equivalencePriority: 2 },
              ],
            },
          },
          {
            id: 'algae-in-transit',
            name: '藻油',
            brand: "Doctor's Best",
            productModel: '60粒',
            baseUnit: 'PCS',
            unitDisplayLabel: '粒',
            physicalForm: 'CAPSULE',
            properties: {},
            equivalenceGroupId: 'grp-omega',
            equivalenceGroup: {
              id: 'grp-omega',
              name: 'Omega-3',
              status: 'APPROVED',
              isActive: true,
              ingredients: [
                { id: 'fish', name: '鱼油', brand: 'NOW', equivalencePriority: 0 },
                { id: 'algae-in-transit', name: '藻油', brand: "Doctor's Best", equivalencePriority: 1 },
              ],
            },
          },
          {
            id: 'iodine-solo',
            name: '碘化钾',
            brand: 'NOW',
            productModel: '180片',
            baseUnit: 'PCS',
            unitDisplayLabel: '片',
            physicalForm: 'TABLET',
            properties: {},
            equivalenceGroupId: 'grp-iodine',
            equivalenceGroup: {
              id: 'grp-iodine',
              name: '碘 · 天然',
              status: 'APPROVED',
              isActive: true,
              ingredients: [
                { id: 'iodine-solo', name: '碘化钾', brand: 'NOW', equivalencePriority: 0 },
              ],
            },
          },
        ]),
        update: jest.fn().mockImplementation(async (args: any) => {
          updates.push(args);
          return args;
        }),
      },
      inventoryLedgerEntry: {
        groupBy: jest.fn().mockResolvedValue([
          { ingredientId: 've-swanson', _sum: { deltaG: 0.8 } },
          { ingredientId: 'algae-in-transit', _sum: { deltaG: 0.5 } },
          { ingredientId: 'iodine-solo', _sum: { deltaG: 0.2 } },
        ]),
      },
    };
    const assistant: any = {
      sendWecomText: jest.fn().mockImplementation(async (msg: string) => {
        notifications.push(msg);
        return true;
      }),
    };

    const service = new AutoDisableTraceSupplementService(prisma, assistant);
    const disabled = await service.checkAndDisableTraceSupplements({
      ingredientIds: ['ve-swanson', 'algae-in-transit', 'iodine-solo'],
      triggerReason: '生产完工自动扣库',
      getReplenishmentInTransit: async () => new Map([['algae-in-transit', 60]]),
    });

    expect(disabled).toHaveLength(1);
    expect(disabled[0].ingredientId).toBe('ve-swanson');
    expect(updates).toEqual([
      { where: { id: 've-swanson' }, data: { procurementEnabled: false } },
    ]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toContain('维生素E');
    expect(notifications[0]).toContain('NOW Foods');
  });

  it('formats & renders supplement unitConcentration and switch hint into PDF sheet cleanly', async () => {
    const formatted = formatProductionSheetRow({
      name: '葡萄糖酸锌',
      procurementSkuBrand: 'SWANSON',
      physicalForm: 'CAPSULE',
      unitConcentration: '30mg/粒',
      autoSwitchedFromName: '蛋氨酸锌',
      amount: '0.5',
      unit: '粒',
      typeLabel: '补剂',
      typeClass: 'type-supplement',
    });

    expect(formatted.unitConcentration).toBe('30mg/粒');
    expect(formatted.autoSwitchedFromName).toBe('蛋氨酸锌');
    expect(formatted.formLabel).toBe('胶囊');

    const pdfService = new PdfGeneratorService();
    const buf = await pdfService.generateProductionTaskPDF({
      recipeName: '提莫 · 猪里脊鲜食',
      recipeVersion: '2',
      currentPotNumber: 1,
      totalPots: 1,
      status: 'PENDING',
      totalProductionG: 1120,
      createdAt: '2026-12-27 17:00',
      orderItems: [
        { dogName: '提莫', packageSpecG: 80, packageCount: 14 },
      ],
      parsedIngredients: [
        {
          name: '葡萄糖酸锌',
          procurementSkuBrand: 'SWANSON',
          physicalForm: 'CAPSULE',
          unitConcentration: '30mg/粒',
          autoSwitchedFromName: '蛋氨酸锌',
          amount: '0.50',
          unit: '粒',
          typeLabel: '补剂',
          typeClass: 'type-supplement',
        },
      ],
    });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('prefers explicit physicalForm=TABLET over unit=粒 across production sheet formatting', () => {
    const row = formatProductionSheetRow({
      name: '葡萄糖酸锌',
      procurementSkuBrand: 'SWANSON',
      physicalForm: 'TABLET',
      unitConcentration: '30mg/粒',
      amount: '0.5',
      unit: '粒',
      typeLabel: '补剂',
      typeClass: 'type-supplement',
    });
    expect(row.formLabel).toBe('片剂');
    expect(row.methodText).toBe('研粉拌匀');
  });

  it('catches seafood/egg aliases via implied allergen stems even when allergenTags are empty', async () => {
    const omegaGroup = {
      id: 'grp-omega3',
      code: 'OMEGA3_FISH_OIL',
      name: 'Omega-3 · 鱼油/藻油',
      status: 'APPROVED',
      isActive: true,
      nutrientKey: 'derived.epaDha',
      nutrientLabel: 'EPA+DHA',
      nutrientUnit: 'mg',
    };
    const oldFish = makeSupplementRow({
      id: 'oil-old',
      name: '鱼油',
      procurementEnabled: false,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 2,
      equivalenceGroup: omegaGroup,
      allergenTags: [],
      nutritionProfile: { meta: { rawBasisType: 'PER_SERVING' }, fattyAcids: { epa: 500, dha: 250 } },
    });
    const activeFish = makeSupplementRow({
      id: 'oil-fish',
      name: '鱼油',
      procurementEnabled: true,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 0,
      equivalenceGroup: omegaGroup,
      allergenTags: [],
      nutritionProfile: { meta: { rawBasisType: 'PER_SERVING' }, fattyAcids: { epa: 180, dha: 120 } },
    });
    const activeAlgae = makeSupplementRow({
      id: 'oil-algae',
      name: '藻油',
      procurementEnabled: true,
      equivalenceGroupId: omegaGroup.id,
      equivalencePriority: 1,
      equivalenceGroup: omegaGroup,
      allergenTags: [],
      nutritionProfile: { meta: { rawBasisType: 'PER_SERVING' }, fattyAcids: { epa: 200, dha: 400 } },
    });

    const resolver = buildResolver({
      ingredients: [oldFish, activeFish, activeAlgae],
      stockById: { 'oil-old': 0, 'oil-fish': 100, 'oil-algae': 100 },
      dogs: [{ id: 'dog-seafood', allergyFoods: '海鲜', allergyRecords: [] }],
    });

    const { groups } = await resolver.resolveForProductionItems({
      items: [
        {
          orderItemId: 'oi-1',
          dogId: 'dog-seafood',
          recipeSnapshotId: 'r-1',
          productionGroupKey: 'r-1::sig',
          recipeSnapshot: {
            id: 'r-1',
            name: '鲜食',
            version: 1,
            production_loss_rate: 1.0,
            items: [{ ingredient_id: 'oil-old', ingredient_type: 'SUPPLEMENT', name: '鱼油', ratio: 0.1 }],
          },
          dailyIntakeG: 200,
          quantityG: 1000,
        },
      ],
    });

    expect(groups[0].recipeSnapshot.items[0].ingredient_id).toBe('oil-algae');
  });

  it('switchUnitSupplements does NOT touch inventory if switch fails, and syncs all unfinished sibling pots when it succeeds', async () => {
    const snap = {
      id: 'recipe-big',
      name: '大单鲜食',
      version: 2,
      production_loss_rate: 1.0,
      items: [
        {
          ingredient_id: 'zinc-old',
          ingredient_type: 'SUPPLEMENT',
          name: '蛋氨酸锌',
          properties: { label_category: 'FEED_ADDITIVE', label_names: ['蛋氨酸锌'] },
          supplement_targets: [{ fieldPath: 'minerals.zinc', label: '锌', unit: 'mg', targetValuePerKg: 30 }],
          nutrition_profile_snapshot: { meta: { rawBasisType: 'PER_SERVING' }, minerals: { zinc: 30 } },
        },
      ],
    };

    const pot1 = new PackagingUnit('unit-1', 'batch-1', snap as any, 3000, ['oi-1'], new Date(), PackagingUnitStatus.PENDING);
    const pot2 = new PackagingUnit('unit-2', 'batch-1', snap as any, 3000, ['oi-1'], new Date(), PackagingUnitStatus.PENDING);
    const batch = new ProductionBatch('batch-1', new Date(), ProductionBatchStatus.PLANNED, [pot1, pot2], new Date());

    const updatedUnits: PackagingUnit[] = [];
    const prodRepo: any = {
      findPackagingUnitById: jest.fn().mockResolvedValue(pot1),
      findById: jest.fn().mockResolvedValue(batch),
      findOrderItemsByIds: jest.fn().mockResolvedValue([]),
      updatePackagingUnit: jest.fn().mockImplementation(async (u: PackagingUnit) => {
        updatedUnits.push(u);
        return u;
      }),
    };
    const invService: any = {
      getBalanceByIngredient: jest.fn().mockResolvedValue(1.5),
      createManualAdjustment: jest.fn().mockResolvedValue({ id: 'adj-1' }),
    };

    // Case A: Switch fails because replacement lacks stock for combined 6kg (needs 6, only 2 available) -> must NOT wipe old stock!
    const failingResolver = buildResolver({
      ingredients: [
        makeSupplementRow({ id: 'zinc-old', name: '蛋氨酸锌', procurementEnabled: true, equivalencePriority: 0 }),
        makeSupplementRow({
          id: 'zinc-new',
          name: '葡萄糖酸锌',
          procurementEnabled: true,
          equivalencePriority: 1,
          properties: { label_category: 'FEED_ADDITIVE', label_names: ['葡萄糖酸锌'] },
        }),
      ],
      stockById: { 'zinc-old': 1.5, 'zinc-new': 2 },
    });

    const staffFail = new StaffProductionService(
      {} as any,
      {} as any,
      prodRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      invService,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      failingResolver,
    );

    await expect(
      staffFail.switchUnitSupplements('unit-1', { excludeIngredientIds: ['zinc-old'], markDepleted: true }, 'staff-1'),
    ).rejects.toThrow(BadRequestException);
    expect(invService.createManualAdjustment).not.toHaveBeenCalled();
    expect(updatedUnits).toHaveLength(0);

    // Case B: Replacement has enough stock for combined 6kg -> updates BOTH sibling pots with new compliance label_names, then zeroes old stock!
    const okResolver = buildResolver({
      ingredients: [
        makeSupplementRow({ id: 'zinc-old', name: '蛋氨酸锌', procurementEnabled: true, equivalencePriority: 0 }),
        makeSupplementRow({
          id: 'zinc-new',
          name: '葡萄糖酸锌',
          procurementEnabled: true,
          equivalencePriority: 1,
          properties: { label_category: 'FEED_ADDITIVE', label_names: ['葡萄糖酸锌'] },
        }),
      ],
      stockById: { 'zinc-old': 1.5, 'zinc-new': 50 },
    });

    const staffOk = new StaffProductionService(
      {} as any,
      {} as any,
      prodRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      invService,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      okResolver,
    );

    const res = await staffOk.switchUnitSupplements(
      'unit-1',
      { excludeIngredientIds: ['zinc-old'], markDepleted: true },
      'staff-1',
    );
    expect(res.updatedUnitIds).toEqual(['unit-1', 'unit-2']);
    expect(updatedUnits).toHaveLength(2);
    expect((updatedUnits[0].recipeSnapshot as any).items[0].ingredient_id).toBe('zinc-new');
    expect((updatedUnits[0].recipeSnapshot as any).items[0].properties.label_names).toEqual(['葡萄糖酸锌']);
    expect((updatedUnits[1].recipeSnapshot as any).items[0].ingredient_id).toBe('zinc-new');
    expect(invService.createManualAdjustment).toHaveBeenCalledTimes(1);
    expect(invService.createManualAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ ingredientId: 'zinc-old', quantity: -1.5 }),
      'staff-1',
    );
  });
});
