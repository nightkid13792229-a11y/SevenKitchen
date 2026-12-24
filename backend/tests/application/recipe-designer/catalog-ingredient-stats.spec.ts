import { RecipeCatalogPort } from '../../../src/application/recipe-designer/catalog-port';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('RecipeDesignerService · getCatalogIngredientStats', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('delegates seriesId and includeDraftDays to RecipeCatalogPort', async () => {
    const fakeStats = {
      seriesCount: 3,
      proteins: [{ name: '鸡肉', seriesCount: 2 }],
      organsAndSeafood: [],
      carbs: [],
      vegAndOthers: [],
    };
    const spy = jest
      .spyOn(RecipeCatalogPort.prototype, 'getCatalogIngredientStats')
      .mockResolvedValue(fakeStats as any);

    const service = new RecipeDesignerService({} as any);
    const result = await service.getCatalogIngredientStats({
      seriesId: 'series-1',
      includeDraftDays: 14,
    });

    expect(spy).toHaveBeenCalledWith({
      seriesId: 'series-1',
      includeDraftDays: 14,
    });
    expect(result).toBe(fakeStats);
  });
});
