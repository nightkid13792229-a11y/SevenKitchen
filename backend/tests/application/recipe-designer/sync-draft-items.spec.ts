import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';
import { SupplementTargetService } from '../../../src/application/recipe-designer/supplement-target.service';
import type { NutritionProfileV2 } from '../../../src/domain/ingredient/types';
import { PrismaService } from '../../../src/infrastructure/prisma.service';
import { SyncDesignRecipeItemsDto } from '../../../src/interfaces/dto/recipe-designer/recipe-designer.dto';

const STAFF_ACCESS = { userId: 'staff-1', role: 'STAFF' as const };

function chickenProfile(): NutritionProfileV2 {
  return {
    meta: { rawBasisType: 'PER_100_G' } as NutritionProfileV2['meta'],
    macros: {
      energyKcal: 120,
      moisture: 70,
      crudeProtein: 22,
      crudeFat: 2.5,
      ash: 1,
      fiber: 0,
    },
    minerals: { iodine: 0 },
    vitamins: {},
    fattyAcids: {},
    aminoAcids: {},
    customItems: [],
  } as unknown as NutritionProfileV2;
}

function kelpProfile(): NutritionProfileV2 {
  return {
    meta: { rawBasisType: 'PER_1_G' } as NutritionProfileV2['meta'],
    macros: { energyKcal: 0 },
    minerals: { iodine: 500 },
    vitamins: {},
    fattyAcids: {},
    aminoAcids: {},
    customItems: [],
  } as unknown as NutritionProfileV2;
}

function fishOilCapsuleProfile(): NutritionProfileV2 {
  return {
    meta: {
      rawBasisType: 'PER_SERVING',
      servingWeightG: 1.4,
    } as NutritionProfileV2['meta'],
    macros: { energyKcal: 12 },
    minerals: {},
    vitamins: {},
    fattyAcids: { epa: 0.36, dha: 0.24 },
    aminoAcids: {},
    customItems: [],
  } as unknown as NutritionProfileV2;
}

function buildFoodRow(
  id: string,
  name: string,
  ingredientId: string,
  ingredientName: string,
  type: 'FOOD' | 'SUPPLEMENT',
  nutritionData: NutritionProfileV2,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name,
    nameEn: null,
    displayNameZh: name,
    preparationState: 'RAW',
    category: type === 'SUPPLEMENT' ? 'SUPPLEMENT' : 'MEAT',
    dataSource: 'USDA',
    status: 'APPROVED',
    nutritionData,
    defaultSupplementTargets: null,
    mappings: [
      {
        id: `map-${id}-${ingredientId}`,
        nutritionFoodId: id,
        ingredientId,
        yieldRate: 1,
        isPrimary: true,
        notes: null,
        ingredient: {
          id: ingredientId,
          name: ingredientName,
          type,
          unitDisplayLabel: type === 'SUPPLEMENT' ? 'g' : 'g',
          purchaseUnit: 'g',
          properties: null,
          ...((extra.ingredient as Record<string, unknown>) ?? {}),
        },
      },
    ],
    ...extra,
  };
}

function buildDraftItem(
  overrides: Record<string, unknown>,
  foodRow: ReturnType<typeof buildFoodRow>,
) {
  const ing = foodRow.mappings[0].ingredient;
  return {
    id: 'item-1',
    designRecipeId: 'draft-1',
    ingredientId: ing.id,
    nutritionFoodId: foodRow.id,
    weightG: 200,
    includeInAssessment: true,
    ratioPercent: null,
    preparationMethod: '切丁',
    nutrientTargetKey: null,
    nutrientTargetValue: null,
    supplementTargets: null,
    supplementAlternatives: null,
    sortOrder: 0,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ingredient: ing,
    nutritionFood: foodRow,
    ...overrides,
  };
}

function createHarness(options: {
  draftStatus?: string;
  ingredientsRevision?: number;
  contentRevision?: number;
  initialItems: Array<ReturnType<typeof buildDraftItem>>;
  foods: Array<ReturnType<typeof buildFoodRow>>;
}) {
  let state = {
    id: 'draft-1',
    name: '鸡肉基础餐',
    version: 1,
    status: options.draftStatus ?? 'DRAFT',
    fediafDogScenario: 'ADULT_MER_110',
    nutritionStandard: 'FEDIAF_2025',
    totalWeightG: 200,
    energyDensityKcalPerKg: 1200,
    contentRevision: options.contentRevision ?? 3,
    ingredientsRevision: options.ingredientsRevision ?? 3,
    createdBy: 'staff-1',
    publishedRecipeId: null,
    publishedAt: null,
    seriesId: 'series-1',
    seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
    items: options.initialItems.map((item) => ({ ...item })),
  };

  const foodById = new Map(options.foods.map((food) => [food.id, food]));
  let createSeq = 1;

  const rememberProfileText = jest.fn().mockResolvedValue(undefined);
  const getLatestTextForProfile = jest.fn().mockResolvedValue(null);
  const profileHistoryUpsert = jest.fn().mockResolvedValue({});

  const txMock = {
    designRecipe: {
      findUnique: jest.fn(async () => ({
        ingredientsRevision: state.ingredientsRevision,
        contentRevision: state.contentRevision,
      })),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; ingredientsRevision?: number };
          data: Record<string, any>;
        }) => {
          if (
            where.ingredientsRevision !== undefined &&
            state.ingredientsRevision !== where.ingredientsRevision
          ) {
            return { count: 0 };
          }
          if (data.contentRevision?.increment) {
            state.contentRevision += data.contentRevision.increment;
          }
          if (data.ingredientsRevision?.increment) {
            state.ingredientsRevision += data.ingredientsRevision.increment;
          }
          return { count: 1 };
        },
      ),
      update: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        if (data.contentRevision?.increment) {
          state.contentRevision += data.contentRevision.increment;
        }
        if (data.ingredientsRevision?.increment) {
          state.ingredientsRevision += data.ingredientsRevision.increment;
        }
        return state;
      }),
    },
    designRecipeItem: {
      deleteMany: jest.fn(async ({ where }: { where: Record<string, any> }) => {
        const keep: string[] | undefined = where.id?.notIn;
        if (Array.isArray(keep)) {
          state.items = state.items.filter((item) => keep.includes(item.id));
        } else {
          state.items = [];
        }
        return { count: 1 };
      }),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, any>;
        }) => {
          const target = state.items.find((item) => item.id === where.id);
          if (!target) throw new Error(`item ${where.id} not found`);
          const food = foodById.get(data.nutritionFoodId ?? target.nutritionFoodId);
          Object.assign(target, {
            ...data,
            supplementTargets:
              data.supplementTargets === undefined
                ? target.supplementTargets
                : typeof data.supplementTargets === 'symbol' ||
                    data.supplementTargets?.constructor?.name === 'DbNull'
                  ? null
                  : data.supplementTargets,
            supplementAlternatives:
              data.supplementAlternatives === undefined
                ? target.supplementAlternatives
                : typeof data.supplementAlternatives === 'symbol' ||
                    data.supplementAlternatives?.constructor?.name === 'DbNull'
                  ? null
                  : data.supplementAlternatives,
            ...(food ? { nutritionFood: food } : {}),
          });
          return target;
        },
      ),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        const newId = `created-item-${createSeq++}`;
        const food = foodById.get(data.nutritionFoodId)!;
        const ing =
          food.mappings.find((m) => m.ingredientId === data.ingredientId)
            ?.ingredient ?? food.mappings[0].ingredient;
        const row = buildDraftItem(
          {
            id: newId,
            ingredientId: data.ingredientId ?? ing.id,
            nutritionFoodId: data.nutritionFoodId,
            weightG: data.weightG,
            includeInAssessment: data.includeInAssessment ?? true,
            preparationMethod: data.preparationMethod ?? null,
            nutrientTargetKey: data.nutrientTargetKey ?? null,
            nutrientTargetValue: data.nutrientTargetValue ?? null,
            supplementTargets:
              data.supplementTargets &&
              data.supplementTargets.constructor?.name !== 'DbNull'
                ? data.supplementTargets
                : null,
            supplementAlternatives:
              data.supplementAlternatives &&
              data.supplementAlternatives.constructor?.name !== 'DbNull'
                ? data.supplementAlternatives
                : null,
            sortOrder: data.sortOrder ?? 0,
            ingredient: ing,
          },
          food,
        );
        state.items.push(row);
        return { id: newId };
      }),
    },
  };

  const prismaMock = {
    user: {
      findMany: jest.fn().mockResolvedValue([{ id: 'staff-1' }]),
    },
    designRecipe: {
      findUnique: jest.fn(async () => ({
        ...state,
        items: state.items.map((item) => ({ ...item })),
      })),
    },
    nutritionFood: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .map((id) => foodById.get(id))
          .filter((food): food is ReturnType<typeof buildFoodRow> => Boolean(food)),
      ),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        foodById.get(where.id) ?? null,
      ),
    },
    nutritionFoodMapping: {
      findMany: jest.fn(async ({ where }: { where: Record<string, any> }) => {
        const results: Array<Record<string, unknown>> = [];
        for (const food of foodById.values()) {
          for (const m of food.mappings) {
            if (where.nutritionFoodId && m.nutritionFoodId !== where.nutritionFoodId) {
              continue;
            }
            if (where.ingredientId?.in && !where.ingredientId.in.includes(m.ingredientId)) {
              continue;
            }
            results.push({ ...m, nutritionFood: food });
          }
        }
        return results;
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, any> }) => {
        const food = foodById.get(where.nutritionFoodId);
        if (!food) return null;
        return (
          food.mappings.find(
            (m) => !where.ingredientId || m.ingredientId === where.ingredientId,
          ) ?? null
        );
      }),
    },
    ingredient: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        for (const food of foodById.values()) {
          const hit = food.mappings.find((m) => m.ingredientId === where.id);
          if (hit) return hit.ingredient;
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: { where: { id: string } }) => {
        for (const food of foodById.values()) {
          const hit = food.mappings.find((m) => m.ingredientId === where.id);
          if (hit) return [hit.ingredient];
        }
        return [];
      }),
    },
    ingredientNutritionProfileHistory: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: profileHistoryUpsert,
    },
    $transaction: jest.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) =>
      cb(txMock),
    ),
  };

  const supplementTargetService = new SupplementTargetService(
    prismaMock as unknown as PrismaService,
  );
  const service = new RecipeDesignerService(
    prismaMock as unknown as PrismaService,
    {
      getTargets: jest.fn().mockResolvedValue([]),
    } as any,
    undefined,
    undefined,
    undefined,
    undefined,
    supplementTargetService,
    {
      rememberProfileText,
      getLatestTextForProfile,
    } as any,
  );

  return {
    service,
    prismaMock,
    txMock,
    rememberProfileText,
    profileHistoryUpsert,
    getState: () => state,
  };
}

describe('SyncDesignRecipeItemsDto & ValidationPipe({ whitelist: true })', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });

  it('保留 targetValue、clientKey、expectedIngredientsRevision、supplementAlternatives 与 preparationMethod=null', async () => {
    const transformed = (await pipe.transform(
      {
        expectedIngredientsRevision: 7,
        items: [
          {
            id: 'item-1',
            clientKey: 'ck-1',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: '1.5',
            includeInAssessment: true,
            preparationMethod: null,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
            supplementAlternatives: ['alt-1', 'alt-2'],
          },
        ],
      },
      { type: 'body', metatype: SyncDesignRecipeItemsDto },
    )) as SyncDesignRecipeItemsDto;

    expect(transformed.expectedIngredientsRevision).toBe(7);
    expect(transformed.items).toHaveLength(1);
    expect(transformed.items[0].clientKey).toBe('ck-1');
    expect(transformed.items[0].weightG).toBe(1.5);
    expect(transformed.items[0].preparationMethod).toBeNull();
    expect(transformed.items[0].supplementTargets?.[0].targetValue).toBe(918);
    expect(transformed.items[0].supplementAlternatives).toEqual([
      'alt-1',
      'alt-2',
    ]);
  });

  it('拒绝负克重与超长预处理方式', async () => {
    await expect(
      pipe.transform(
        {
          items: [
            {
              nutritionFoodId: 'nf-1',
              weightG: -5,
            },
          ],
        },
        { type: 'body', metatype: SyncDesignRecipeItemsDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        {
          items: [
            {
              nutritionFoodId: 'nf-1',
              weightG: 100,
              preparationMethod: '一二三四五六七八九十一二三四五六七八九十一',
            },
          ],
        },
        { type: 'body', metatype: SyncDesignRecipeItemsDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('RecipeDesignerService.syncDraftItems', () => {
  const chickenRaw = buildFoodRow(
    'nf-chicken-raw',
    '鸡胸肉（生）',
    'ing-chicken',
    '鸡胸肉',
    'FOOD',
    chickenProfile(),
  );
  const chickenCooked = buildFoodRow(
    'nf-chicken-cooked',
    '鸡胸肉（熟）',
    'ing-chicken',
    '鸡胸肉',
    'FOOD',
    chickenProfile(),
    { preparationState: 'COOKED' },
  );
  const pumpkin = buildFoodRow(
    'nf-pumpkin',
    '南瓜',
    'ing-pumpkin',
    '南瓜',
    'FOOD',
    chickenProfile(),
    { category: 'VEGETABLE' },
  );
  const kelp = buildFoodRow(
    'nf-kelp',
    '海藻粉',
    'ing-kelp',
    '海藻粉',
    'SUPPLEMENT',
    kelpProfile(),
  );
  const fishOil = buildFoodRow(
    'nf-fish-oil',
    '鱼油胶囊',
    'ing-fish-oil',
    '鱼油胶囊',
    'SUPPLEMENT',
    fishOilCapsuleProfile(),
    {
      ingredient: {
        id: 'ing-fish-oil',
        name: '鱼油胶囊',
        type: 'SUPPLEMENT',
        unitDisplayLabel: '粒',
        purchaseUnit: '粒',
        properties: { servingWeightG: 1.4 },
      },
    },
  );

  it('原地更新保留 ID、更新字段且保留未传的 supplementAlternatives，仅对改动项写历史', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          {
            id: 'item-chicken',
            weightG: 200,
            preparationMethod: '切丁',
            sortOrder: 0,
          },
          chickenRaw,
        ),
        buildDraftItem(
          {
            id: 'item-kelp',
            weightG: 1,
            preparationMethod: null,
            sortOrder: 1,
            nutrientTargetKey: 'iodine',
            nutrientTargetValue: 918,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                nutrientTargetKey: 'iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
            supplementAlternatives: ['alt-kelp-1'],
          },
          kelp,
        ),
      ],
      foods: [chickenRaw, kelp],
    });

    const result = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            id: 'item-chicken',
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 260,
            includeInAssessment: true,
            preparationMethod: '切丁',
          },
          {
            id: 'item-kelp',
            clientKey: 'ck-kelp',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: 1,
            includeInAssessment: true,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
          },
        ],
      },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(true);
    expect(result.ingredientsRevision).toBe(4);
    expect(result.contentRevision).toBe(4);
    expect(result.idMap).toEqual({
      'ck-chicken': 'item-chicken',
      'ck-kelp': 'item-kelp',
    });
    expect(harness.txMock.designRecipeItem.update).toHaveBeenCalledTimes(2);
    expect(harness.txMock.designRecipeItem.create).not.toHaveBeenCalled();
    // 未改预处理和生熟档案时，绝不污染历史表
    expect(harness.rememberProfileText).not.toHaveBeenCalled();
    expect(harness.profileHistoryUpsert).not.toHaveBeenCalled();
    // supplementAlternatives 原值完整保留
    expect(
      harness.getState().items.find((i) => i.id === 'item-kelp')
        ?.supplementAlternatives,
    ).toEqual(['alt-kelp-1']);
  });

  it('无实质变化直接短路：不跑事务、不递增版本号、不污染历史', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          { id: 'item-chicken', weightG: 200, preparationMethod: '切丁', sortOrder: 0 },
          chickenRaw,
        ),
      ],
      foods: [chickenRaw],
    });

    const result = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            id: 'item-chicken',
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 200,
            includeInAssessment: true,
            preparationMethod: '切丁',
          },
        ],
      },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(false);
    expect(result.ingredientsRevision).toBe(3);
    expect(result.contentRevision).toBe(3);
    expect(harness.prismaMock.$transaction).not.toHaveBeenCalled();
    expect(result.idMap).toEqual({ 'ck-chicken': 'item-chicken' });
  });

  it('删除后撤销恢复与新增返回精确 idMap，不受 withItemDisplayOrder 分类重排影响', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          { id: 'item-chicken', weightG: 200, sortOrder: 0 },
          chickenRaw,
        ),
      ],
      foods: [chickenRaw, pumpkin],
    });

    // 前端把蔬菜排在第 0 位（新建/撤销恢复）、鸡胸肉排在第 1 位；
    // 后端 withItemDisplayOrder 会把肉类排在蔬菜前，但 idMap 必须精确对应 clientKey
    const result = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            id: 'deleted-pumpkin-old-id',
            clientKey: 'ck-pumpkin',
            ingredientId: 'ing-pumpkin',
            nutritionFoodId: 'nf-pumpkin',
            weightG: 80,
            includeInAssessment: true,
            preparationMethod: '蒸熟',
          },
          {
            id: 'item-chicken',
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 200,
            includeInAssessment: true,
            preparationMethod: '切丁',
          },
        ],
      },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(true);
    expect(result.idMap).toEqual({
      'ck-pumpkin': 'created-item-1',
      'ck-chicken': 'item-chicken',
    });
    // 只有新增的南瓜更新了生熟档案历史
    expect(harness.profileHistoryUpsert).toHaveBeenCalledTimes(1);
    expect(harness.profileHistoryUpsert).toHaveBeenCalledWith({
      where: { ingredientId: 'ing-pumpkin' },
      create: {
        ingredientId: 'ing-pumpkin',
        nutritionFoodId: 'nf-pumpkin',
        updatedBy: 'staff-1',
      },
      update: {
        nutritionFoodId: 'nf-pumpkin',
        updatedBy: 'staff-1',
      },
    });
    // 伪造/不属于本草稿的 id 不会原地 update，而是安全新建
    expect(harness.txMock.designRecipeItem.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'deleted-pumpkin-old-id' },
      }),
    );
  });

  it('空列表可清空草稿全部原料', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem({ id: 'item-chicken', weightG: 200 }, chickenRaw),
      ],
      foods: [chickenRaw],
    });

    const result = await harness.service.syncDraftItems(
      'draft-1',
      { expectedIngredientsRevision: 3, items: [] },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(true);
    expect(result.items).toEqual([]);
    expect(result.idMap).toEqual({});
    expect(harness.txMock.designRecipeItem.deleteMany).toHaveBeenCalledWith({
      where: { designRecipeId: 'draft-1' },
    });
  });

  it('expectedIngredientsRevision 过期时抛出 409 Conflict', async () => {
    const harness = createHarness({
      ingredientsRevision: 5,
      initialItems: [],
      foods: [],
    });

    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        { expectedIngredientsRevision: 4, items: [] },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(ConflictException);
    expect(harness.prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('已发布草稿拒绝同步（400）', async () => {
    const harness = createHarness({
      draftStatus: 'PUBLISHED',
      initialItems: [],
      foods: [],
    });

    await expect(
      harness.service.syncDraftItems('draft-1', { items: [] }, STAFF_ACCESS),
    ).rejects.toThrow(BadRequestException);
  });

  it('补剂恢复带原 targetValue 原样沿用不放大；新设目标按有效克重（含按粒折克）计算', async () => {
    const harness = createHarness({
      initialItems: [],
      foods: [chickenRaw, kelp, fishOil],
    });

    // 1. 恢复海藻粉：带着原值 918 μg，即使总重变化也不被重算放大
    const restored = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 100,
            includeInAssessment: true,
          },
          {
            clientKey: 'ck-kelp',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: 2,
            includeInAssessment: true,
            preparationMethod: '不该保留的预处理',
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
          },
        ],
      },
      STAFF_ACCESS,
    );

    const kelpRow = harness
      .getState()
      .items.find((i) => i.id === restored.idMap['ck-kelp']);
    expect(kelpRow?.preparationMethod).toBeNull();
    expect(kelpRow?.nutrientTargetValue).toBe(918);

    // 2. 修改海藻粉目标（不传 targetValue）并加入 10 粒鱼油胶囊（每粒 1.4g → 有效重 14g）
    // 总有效重 = 100(鸡肉) + 2(海藻粉) + 14(鱼油胶囊) = 116g（不是 100+2+10=112g）
    // 2g 海藻粉提供碘 2 * 500 = 1000 μg → 每 kg 浓度 = 1000 / 116 * 1000 ≈ 8620.69
    const edited = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: restored.ingredientsRevision,
        items: [
          {
            id: restored.idMap['ck-chicken'],
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 100,
            includeInAssessment: true,
          },
          {
            id: restored.idMap['ck-kelp'],
            clientKey: 'ck-kelp',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: 2,
            includeInAssessment: true,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
              },
            ],
          },
          {
            clientKey: 'ck-fish-oil',
            ingredientId: 'ing-fish-oil',
            nutritionFoodId: 'nf-fish-oil',
            weightG: 10,
            includeInAssessment: true,
            supplementTargets: [
              {
                fieldPath: 'fattyAcids.epa',
                label: 'EPA',
                unit: 'g',
              },
            ],
          },
        ],
      },
      STAFF_ACCESS,
    );

    const updatedKelp = harness
      .getState()
      .items.find((i) => i.id === edited.idMap['ck-kelp']);
    expect(updatedKelp?.nutrientTargetValue).toBeCloseTo(
      (1000 / 116) * 1000,
      1,
    );
  });

  it('校验跨原料换档、补剂原地换档、补剂清空目标与不存在的营养档案', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem({ id: 'item-chicken', weightG: 200 }, chickenRaw),
        buildDraftItem(
          {
            id: 'item-kelp',
            weightG: 1,
            supplementTargets: [
              { fieldPath: 'minerals.iodine', label: '碘', unit: 'μg', targetValue: 918 },
            ],
          },
          kelp,
        ),
      ],
      foods: [chickenRaw, chickenCooked, pumpkin, kelp, fishOil],
    });

    // 鸡胸肉切到南瓜档案（不属于当前原料）→ 400
    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [
            {
              id: 'item-chicken',
              ingredientId: 'ing-chicken',
              nutritionFoodId: 'nf-pumpkin',
              weightG: 200,
            },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(BadRequestException);

    // 补剂原地换档案 → 400
    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [
            {
              id: 'item-kelp',
              ingredientId: 'ing-kelp',
              nutritionFoodId: 'nf-fish-oil',
              weightG: 1,
            },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(BadRequestException);

    // 补剂清空目标 → 400
    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [
            {
              id: 'item-kelp',
              ingredientId: 'ing-kelp',
              nutritionFoodId: 'nf-kelp',
              weightG: 1,
              supplementTargets: [],
            },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(BadRequestException);

    // 不存在的营养档案 → 404
    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [{ nutritionFoodId: 'nf-missing', weightG: 50 }],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(NotFoundException);

    // 合法切换同原料生→熟档案 → 成功并写历史
    const switched = await harness.service.syncDraftItems(
      'draft-1',
      {
        items: [
          {
            id: 'item-chicken',
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-cooked',
            weightG: 200,
            preparationMethod: '水煮',
          },
        ],
      },
      STAFF_ACCESS,
    );
    expect(switched.changed).toBe(true);
    expect(harness.profileHistoryUpsert).toHaveBeenCalledWith({
      where: { ingredientId: 'ing-chicken' },
      create: {
        ingredientId: 'ing-chicken',
        nutritionFoodId: 'nf-chicken-cooked',
        updatedBy: 'staff-1',
      },
      update: {
        nutritionFoodId: 'nf-chicken-cooked',
        updatedBy: 'staff-1',
      },
    });
  });

  it('getDraftAssessmentInputs 返回向后兼容的 items（含 nutritionFoodId/ingredientId）及覆盖停用原料的 profilesByKey', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          { id: 'item-chicken', weightG: 200, includeInAssessment: true },
          chickenRaw,
        ),
        buildDraftItem(
          { id: 'item-pumpkin', weightG: 50, includeInAssessment: false },
          pumpkin,
        ),
      ],
      foods: [chickenRaw, pumpkin],
    });

    const inputs = await harness.service.getDraftAssessmentInputs(
      'draft-1',
      STAFF_ACCESS,
    );
    const items = inputs.items as Array<Record<string, unknown>>;
    const profilesByKey = inputs.profilesByKey as Record<string, unknown>;

    // items 仍然只包含计入评估的原料，并附带 nutritionFoodId 与 ingredientId
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('item-chicken');
    expect(items[0].nutritionFoodId).toBe('nf-chicken-raw');
    expect(items[0].ingredientId).toBe('ing-chicken');

    // profilesByKey 同时包含停用原料（includeInAssessment: false）
    expect(profilesByKey['nf-chicken-raw|ing-chicken']).toBeTruthy();
    expect(profilesByKey['nf-pumpkin|ing-pumpkin']).toBeTruthy();
    expect(profilesByKey['nf-pumpkin']).toBeTruthy();
  });

  it('PostgreSQL jsonb 键序重排时，含补剂的无变化同步依然触发短路不递增版本号', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          {
            id: 'item-kelp',
            weightG: 1,
            preparationMethod: null,
            sortOrder: 0,
            nutrientTargetKey: 'iodine',
            nutrientTargetValue: 918,
            // 故意按 PostgreSQL jsonb 长度→字典序排列对象键
            supplementTargets: [
              {
                unit: 'μg',
                label: '碘',
                fieldPath: 'minerals.iodine',
                targetValue: 918,
                expressionBasis: null,
                nutrientTargetKey: 'iodine',
              },
            ],
          },
          kelp,
        ),
      ],
      foods: [kelp],
    });

    const result = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            id: 'item-kelp',
            clientKey: 'ck-kelp',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: 1,
            includeInAssessment: true,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
          },
        ],
      },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(false);
    expect(result.ingredientsRevision).toBe(3);
    expect(harness.prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('事务内原子条件更新（updateMany）拦住并发写入冲突，不触碰明细且不提前写预处理历史', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem(
          { id: 'item-chicken', weightG: 200, preparationMethod: '切丁', sortOrder: 0 },
          chickenRaw,
        ),
      ],
      foods: [chickenRaw],
    });

    // 模拟 pre-check 通过后、事务开始瞬间另一个请求把版本推进到了 4
    harness.txMock.designRecipe.updateMany.mockResolvedValueOnce({ count: 0 });
    harness.txMock.designRecipe.findUnique.mockResolvedValueOnce({
      ingredientsRevision: 4,
      contentRevision: 4,
    });

    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          expectedIngredientsRevision: 3,
          items: [
            {
              id: 'item-chicken',
              clientKey: 'ck-chicken',
              ingredientId: 'ing-chicken',
              nutritionFoodId: 'nf-chicken-raw',
              weightG: 240,
              preparationMethod: '蒸熟切块',
            },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(ConflictException);

    expect(harness.txMock.designRecipeItem.deleteMany).not.toHaveBeenCalled();
    expect(harness.txMock.designRecipeItem.update).not.toHaveBeenCalled();
    // 事务回滚时预处理历史绝不提前泄漏写入
    expect(harness.rememberProfileText).not.toHaveBeenCalled();
  });

  it('停用补剂（includeInAssessment=false）原带 targetValue 在同步其他食材时不被抹空', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem({ id: 'item-chicken', weightG: 200, sortOrder: 0 }, chickenRaw),
        buildDraftItem(
          {
            id: 'item-kelp',
            weightG: 1,
            includeInAssessment: false,
            preparationMethod: null,
            sortOrder: 1,
            nutrientTargetKey: 'iodine',
            nutrientTargetValue: 918,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                nutrientTargetKey: 'iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
          },
          kelp,
        ),
      ],
      foods: [chickenRaw, kelp],
    });

    const result = await harness.service.syncDraftItems(
      'draft-1',
      {
        expectedIngredientsRevision: 3,
        items: [
          {
            id: 'item-chicken',
            clientKey: 'ck-chicken',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 250,
            includeInAssessment: true,
            preparationMethod: '切丁',
          },
          {
            id: 'item-kelp',
            clientKey: 'ck-kelp',
            ingredientId: 'ing-kelp',
            nutritionFoodId: 'nf-kelp',
            weightG: 1,
            includeInAssessment: false,
            supplementTargets: [
              {
                fieldPath: 'minerals.iodine',
                label: '碘',
                unit: 'μg',
                targetValue: 918,
              },
            ],
          },
        ],
      },
      STAFF_ACCESS,
    );

    expect(result.changed).toBe(true);
    const kelpRow = harness.getState().items.find((i) => i.id === 'item-kelp');
    expect(kelpRow?.nutrientTargetValue).toBe(918);
  });

  it('拒绝重复 id 与重复 clientKey，空白 clientKey 正确回退到稳定键', async () => {
    const harness = createHarness({
      initialItems: [
        buildDraftItem({ id: 'item-chicken', weightG: 200, sortOrder: 0 }, chickenRaw),
      ],
      foods: [chickenRaw, pumpkin],
    });

    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [
            { id: 'item-chicken', clientKey: 'ck-1', nutritionFoodId: 'nf-chicken-raw', weightG: 100 },
            { id: 'item-chicken', clientKey: 'ck-2', nutritionFoodId: 'nf-chicken-raw', weightG: 100 },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      harness.service.syncDraftItems(
        'draft-1',
        {
          items: [
            { clientKey: 'dup-ck', nutritionFoodId: 'nf-chicken-raw', weightG: 100 },
            { clientKey: 'dup-ck', nutritionFoodId: 'nf-pumpkin', weightG: 50 },
          ],
        },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(BadRequestException);

    const trimmed = await harness.service.syncDraftItems(
      'draft-1',
      {
        items: [
          {
            id: 'item-chicken',
            clientKey: '   ',
            ingredientId: 'ing-chicken',
            nutritionFoodId: 'nf-chicken-raw',
            weightG: 210,
            preparationMethod: '切丁',
          },
        ],
      },
      STAFF_ACCESS,
    );
    expect(trimmed.idMap['item-chicken']).toBe('item-chicken');
  });
});
