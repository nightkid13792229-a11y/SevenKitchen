import { AllergyReportService } from '../../../src/application/health/allergy-report.service';
import { buildSnapshot } from '../../../src/application/health/health-share.service';
import { CustomRecipeService } from '../../../src/application/custom-recipe/custom-recipe.service';
import { PrismaRecipeRepository } from '../../../src/infrastructure/repositories/prisma-recipe.repository';
import { buildAllergenVocabulary } from '../../../src/domain/dog/allergen-vocabulary';

describe('Phase 2 allergen fixes — shelf anti-empty valve, RULED_OUT share filter, sync canonicalization & COS guard', () => {
  it('P1-4: buildSnapshot filters RULED_OUT out of summaryOut.allergies', () => {
    const snapshot = buildSnapshot({
      audienceMode: 'FRIEND',
      contentMode: 'SUMMARY',
      sections: ['allergies'],
      summary: {
        dog: { name: '豆豆' },
        allergies: [
          { allergen: '鸡肉', certainty: 'CONFIRMED' },
          { allergen: '牛肉', certainty: 'RULED_OUT' },
          { allergen: '三文鱼', certainty: 'SUSPECTED' },
        ],
      },
      attachments: [],
    });

    expect((snapshot.summary as any).allergies).toEqual([
      { allergen: '鸡肉', certainty: 'CONFIRMED' },
      { allergen: '三文鱼', certainty: 'SUSPECTED' },
    ]);
  });

  it('P1-6: AllergyReportService.remove preserves COS object when still referenced by another record', async () => {
    const cosMock: any = {
      deleteImageByUrl: jest.fn().mockResolvedValue(undefined),
    };
    const prismaMock: any = {
      dog: {
        findUnique: jest.fn().mockResolvedValue({ id: 'dog-1', ownerId: 'cust-1' }),
      },
      allergyReport: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rep-1',
          dogId: 'dog-1',
          attachments: ['checkup-reports/shared.jpg', 'allergy-records/only-here.jpg'],
        }),
        delete: jest.fn().mockResolvedValue({ id: 'rep-1' }),
      },
    };
    const healthServiceMock: any = {
      isAttachmentStillReferenced: jest
        .fn()
        .mockImplementation(async (url: string) => url.includes('shared.jpg')),
    };

    const service = new AllergyReportService(
      prismaMock,
      {} as any,
      cosMock,
      healthServiceMock,
    );
    await service.remove('cust-1', 'dog-1', 'rep-1');

    expect(cosMock.deleteImageByUrl).toHaveBeenCalledTimes(1);
    expect(cosMock.deleteImageByUrl).toHaveBeenCalledWith(
      'allergy-records/only-here.jpg',
    );
  });

  it('P1-4: CustomRecipeService.syncPaidOrderToHealthProfile canonicalizes terms and never downgrades CONFIRMED or resurrects RULED_OUT', async () => {
    const vocab = buildAllergenVocabulary({
      entries: [
        { code: 'chicken', name: '鸡肉', aliases: ['鸡胸肉', '鸡腿'] },
        { code: 'beef', name: '牛肉', aliases: ['牛霖'] },
      ],
      links: [],
    });

    const updates: any[] = [];
    const creates: any[] = [];
    const tx: any = {
      allergyReport: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'rep-new' }),
      },
      allergyRecord: {
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where.dogId_allergen.allergen === '鸡肉') {
            return { id: 'rec-chicken', certainty: 'CONFIRMED', source: 'OWNER', reportId: null };
          }
          if (where.dogId_allergen.allergen === '牛肉') {
            return { id: 'rec-beef', certainty: 'RULED_OUT', source: 'OWNER', reportId: null };
          }
          return null;
        }),
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where.allergen === '鸡肉' || where.allergen === '牛肉') {
            return { id: 'existing' };
          }
          return null;
        }),
        update: jest.fn().mockImplementation(async (args: any) => {
          updates.push(args);
          return args;
        }),
        create: jest.fn().mockImplementation(async (args: any) => {
          creates.push(args);
          return args;
        }),
      },
      dog: {
        findUnique: jest.fn().mockResolvedValue({ preferredFoods: null, pickyFoods: null }),
        update: jest.fn().mockResolvedValue({}),
      },
      dogDietPreference: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customRecipeOrder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const prismaMock: any = {
      customRecipeOrder: {
        findFirst: jest.fn().mockResolvedValue({ id: 'order-1', orderId: 'CR-1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-1',
          dogId: 'dog-1',
          status: 'PAID',
          syncToHealthProfile: true,
          healthInfoSyncedAt: null,
          allergies: [],
          allergyText: '鸡胸肉、牛霖、三文鱼',
          medicalConditions: [],
          preferredIngredients: [],
          dislikedIngredients: [],
          allergyReportDrafts: [
            {
              results: [
                { allergen: '鸡胸肉', level: 'WEAK_POSITIVE' },
                { allergen: '牛霖', level: 'WEAK_POSITIVE' },
              ],
            },
          ],
        }),
      },
      $transaction: jest.fn().mockImplementation(async (cb: any) => cb(tx)),
    };

    const vocabServiceMock: any = {
      getVocabulary: jest.fn().mockResolvedValue(vocab),
    };

    const service = new CustomRecipeService(
      prismaMock,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      vocabServiceMock,
    );

    await service.syncPaidOrderToHealthProfile('order-1');

    // 鸡胸肉归并为 鸡肉，且原 CONFIRMED 绝不被 WEAK_POSITIVE 降级
    const chickenUpdate = updates.find((u) => u.where.id === 'rec-chicken');
    expect(chickenUpdate?.data?.certainty).toBe('CONFIRMED');

    // 牛霖归并为 牛肉，且原 RULED_OUT 绝不被 WEAK_POSITIVE 复活
    const beefUpdate = updates.find((u) => u.where.id === 'rec-beef');
    expect(beefUpdate?.data?.certainty).toBe('RULED_OUT');

    // 三文鱼新增为 SUSPECTED
    expect(creates.some((c) => c.data.allergen === '三文鱼')).toBe(true);
  });

  it('P1-3 & Patch 2: findPublicRecipesPaginated activates anti-empty-shelf valve when < 2 recipes remain and rescues main-protein-safe recipes with replaceable eggshell powder', async () => {
    const makeRecipeRow = (
      id: string,
      name: string,
      items: Array<{ name: string; type: string; eqGroup?: string | null }>,
    ) => ({
      id,
      recipeId: id,
      seriesId: `series-${id}`,
      version: 1,
      name,
      status: 'PUBLIC',
      energyDensityKcalPerKg: 1200,
      productionLossRate: 1.07,
      applicableLifeStages: ['ADULT'],
      healthTagAssignments: [],
      series: { coverBadges: [] },
      items: items.map((it, idx) => ({
        id: `${id}-it-${idx}`,
        ingredientId: `ing-${it.name}`,
        ratioPercent: it.type === 'FOOD' ? 50 : null,
        ingredient: {
          id: `ing-${it.name}`,
          name: it.name,
          type: it.type,
          equivalenceGroupId: it.eqGroup ?? null,
          tags: [],
        },
        supplementAlternatives: [],
      })),
    });

    const prismaMock: any = {
      recipe: {
        findMany: jest.fn().mockResolvedValue([
          makeRecipeRow('r-chicken', '鸡胸南瓜餐', [
            { name: '鸡胸', type: 'FOOD' },
            { name: '鸡蛋壳粉', type: 'SUPPLEMENT', eqGroup: 'grp-ca' },
          ]),
          makeRecipeRow('r-beef-eggshell', '牛肉时蔬餐', [
            { name: '牛霖', type: 'FOOD' },
            { name: '鸡蛋壳粉', type: 'SUPPLEMENT', eqGroup: 'grp-ca' },
          ]),
          makeRecipeRow('r-duck-safe', '鸭肉红薯餐', [
            { name: '鸭胸', type: 'FOOD' },
            { name: '碳酸钙粉', type: 'SUPPLEMENT', eqGroup: 'grp-ca' },
          ]),
        ]),
      },
    };

    const repo = new PrismaRecipeRepository(prismaMock);

    // 严格模式（无防空白阀）：鸡肉过敏连带鸡蛋壳粉，仅剩 1 道鸭肉餐
    const strictRes = await repo.findPublicRecipesPaginated({
      excludeIngredientNames: ['鸡胸', '鸡蛋壳粉'],
      autoAvoidFallback: false,
      page: 1,
      pageSize: 10,
    });
    expect(strictRes.data.map((r) => r.id)).toEqual(['r-duck-safe']);
    expect(strictRes.antiEmptyValveApplied).toBe(false);

    // 开启防空白保护阀（剩余 < 2 道）：保留主肉安全仅含可替换鸡蛋壳粉的牛肉餐，仍排除鸡胸餐
    const valveRes = await repo.findPublicRecipesPaginated({
      excludeIngredientNames: ['鸡胸', '鸡蛋壳粉'],
      autoAvoidFallback: true,
      page: 1,
      pageSize: 10,
    });
    expect(valveRes.antiEmptyValveApplied).toBe(true);
    expect(valveRes.data.map((r) => r.id).sort()).toEqual(
      ['r-beef-eggshell', 'r-duck-safe'].sort(),
    );
    const rescued = valveRes.data.find((r) => r.id === 'r-beef-eggshell');
    expect(rescued?.autoSwitchedSupplementNames).toEqual(['鸡蛋壳粉']);
  });
});
