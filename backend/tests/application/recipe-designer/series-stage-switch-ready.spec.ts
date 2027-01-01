import { DesignRecipeStatus, RecipeSeriesStatus } from '@prisma/client';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('RecipeDesignerService createSeriesStageDraft for unpublished READY stages', () => {
  const makeService = (prisma: any) =>
    new RecipeDesignerService(
      prisma,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  const buildItem = (overrides: Record<string, any> = {}) => ({
    id: 'item-1',
    ingredientId: 'ing-lamb',
    nutritionFoodId: 'nf-lamb',
    weightG: 450,
    includeInAssessment: true,
    ratioPercent: 45,
    preparationMethod: '去油、打碎',
    nutrientTargetKey: null,
    nutrientTargetValue: null,
    sortOrder: 0,
    ...overrides,
  });

  it('copies items and steps from latest PUBLISHED design when series is unpublished (no PUBLIC recipe yet)', async () => {
    const publishedDesign = {
      id: 'repro-ready-v3',
      name: '紫薯山药羊里脊',
      version: 13,
      status: DesignRecipeStatus.PUBLISHED,
      seriesId: 'series-lamb',
      seriesLifeStage: 'REPRODUCTION',
      fediafDogScenario: 'REPRODUCTION',
      productionStepsJson: [{ sortOrder: 1, instruction: '准备食材' }],
      clinicalPlanJson: { summary: '纯羊低敏' },
      items: [buildItem()],
    };

    const tx = {
      recipeSeries: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'series-lamb',
          name: '紫薯山药羊里脊',
          status: RecipeSeriesStatus.ACTIVE,
          deletedAt: null,
          createdBy: 'staff-1',
        }),
      },
      designRecipe: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null) // no active DRAFT
          .mockResolvedValueOnce(publishedDesign), // fallback PUBLISHED design
        aggregate: jest.fn().mockResolvedValue({ _max: { version: 13 } }),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'repro-draft-v14',
          ...data,
          items: data.items?.create ?? [],
        })),
      },
      recipe: {
        findFirst: jest.fn().mockResolvedValue(null), // series not PUBLIC yet
      },
    };

    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'staff-1' }]),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(tx)),
    };

    const service = makeService(prisma);
    const result = await service.createSeriesStageDraft(
      'series-lamb',
      { scenario: 'REPRODUCTION' },
      'staff-1',
    );

    expect(result.id).toBe('repro-draft-v14');
    expect(tx.designRecipe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          seriesId: 'series-lamb',
          seriesLifeStage: 'REPRODUCTION',
          productionStepsJson: publishedDesign.productionStepsJson,
          clinicalPlanJson: publishedDesign.clinicalPlanJson,
          items: {
            create: [
              expect.objectContaining({
                ingredientId: 'ing-lamb',
                nutritionFoodId: 'nf-lamb',
                weightG: 450,
              }),
            ],
          },
        }),
      }),
    );
  });

  it('backfills an existing empty DRAFT from latest PUBLISHED design when no PUBLIC recipe exists', async () => {
    const emptyDraft = {
      id: 'empty-repro-v15',
      name: '紫薯山药羊里脊',
      version: 15,
      status: DesignRecipeStatus.DRAFT,
      seriesId: 'series-lamb',
      seriesLifeStage: 'REPRODUCTION',
      fediafDogScenario: 'REPRODUCTION',
      items: [],
    };
    const publishedDesign = {
      id: 'repro-ready-v3',
      name: '紫薯山药羊里脊',
      version: 13,
      status: DesignRecipeStatus.PUBLISHED,
      seriesId: 'series-lamb',
      seriesLifeStage: 'REPRODUCTION',
      items: [buildItem()],
    };
    const backfilledDraft = {
      ...emptyDraft,
      items: [buildItem()],
    };

    const tx = {
      recipeSeries: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'series-lamb',
          name: '紫薯山药羊里脊',
          status: RecipeSeriesStatus.ACTIVE,
          deletedAt: null,
          createdBy: 'staff-1',
        }),
      },
      designRecipe: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(emptyDraft)
          .mockResolvedValueOnce(publishedDesign),
        findUnique: jest.fn().mockResolvedValue(backfilledDraft),
        create: jest.fn(),
      },
      designRecipeItem: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      recipe: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'staff-1' }]),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(tx)),
    };

    const service = makeService(prisma);
    const result = await service.createSeriesStageDraft(
      'series-lamb',
      { scenario: 'REPRODUCTION' },
      'staff-1',
    );

    expect(tx.designRecipeItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          designRecipeId: 'empty-repro-v15',
          ingredientId: 'ing-lamb',
          weightG: 450,
        }),
      ],
    });
    expect(result.items).toHaveLength(1);
    expect(tx.designRecipe.create).not.toHaveBeenCalled();
  });
});
