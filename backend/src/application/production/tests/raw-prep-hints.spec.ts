import {
  attachRawPrepHints,
  type ProductionUsageItem,
} from '../production-ingredient-usage';
import { PdfGeneratorService } from '../../../infrastructure/services/pdf-generator.service';

describe('Production sheet dry/raw prep hints', () => {
  it('attaches cook/rehydrate prep hints only for FOOD items with consumptionFactor < 0.95', () => {
    const items: ProductionUsageItem[] = [
      {
        ingredientId: 'rice',
        name: '大米',
        type: 'FOOD',
        requiredAmount: 107,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'morel',
        name: '羊肚菌',
        type: 'FOOD',
        requiredAmount: 50,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'morel-legacy',
        name: '羊肚菌（鲜）',
        type: 'FOOD',
        requiredAmount: 25,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'oats',
        name: '燕麦片',
        type: 'FOOD',
        requiredAmount: 60,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'pumpkin',
        name: '南瓜',
        type: 'FOOD',
        requiredAmount: 100,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'mussel',
        name: '青口贝',
        type: 'FOOD',
        requiredAmount: 80,
        unit: 'g',
        calculation: 'test',
      },
      {
        ingredientId: 'supp',
        name: '海藻粉',
        type: 'SUPPLEMENT',
        requiredAmount: 2,
        unit: 'g',
        calculation: 'test',
      },
    ];

    const factors = new Map<string, number>([
      ['rice', 0.4],
      ['morel', 0.2],
      ['morel-legacy', 0.2],
      ['oats', 1.0],
      ['pumpkin', 1.25],
      ['mussel', 1.8],
      ['supp', 0.5],
    ]);

    const result = attachRawPrepHints(items, factors);
    const byId = new Map(result.map((item) => [item.ingredientId, item]));

    expect(byId.get('rice')?.rawPrepAmount).toBe(42.8);
    expect(byId.get('rice')?.rawPrepHint).toBe('取生/干货约 42.8g 煮熟');

    expect(byId.get('morel')?.rawPrepAmount).toBe(10);
    expect(byId.get('morel')?.rawPrepHint).toBe('取干货约 10g 泡发');

    expect(byId.get('morel-legacy')?.rawPrepAmount).toBe(5);
    expect(byId.get('morel-legacy')?.rawPrepHint).toBe('取干货约 5g 泡发');

    expect(byId.get('oats')?.rawPrepHint).toBeUndefined();
    expect(byId.get('pumpkin')?.rawPrepHint).toBeUndefined();
    expect(byId.get('mussel')?.rawPrepHint).toBeUndefined();
    expect(byId.get('supp')?.rawPrepHint).toBeUndefined();
  });

  it('generates PDF cleanly when parsedIngredients contains rawPrepHint', async () => {
    const pdfService = new PdfGeneratorService();
    const buffer = await pdfService.generateProductionTaskPDF({
      recipeName: '测试鲜食',
      recipeVersion: '1',
      currentPotNumber: 1,
      totalPots: 1,
      status: 'PENDING',
      totalProductionG: 1000,
      createdAt: '2026-12-22T12:00:00.000Z',
      orderItems: [
        {
          orderNo: 'SK202612220001',
          packageSpecG: 100,
          packageCount: 10,
          dogName: '赛文',
        },
      ],
      parsedIngredients: [
        {
          name: '大米',
          amount: '107.00',
          unit: 'g',
          typeLabel: '食材',
          typeClass: 'type-food',
          method: '煮熟后称重、充分搅拌',
          rawPrepHint: '取生/干货约 42.8g 煮熟',
        },
        {
          name: '羊肚菌',
          amount: '50.00',
          unit: 'g',
          typeLabel: '食材',
          typeClass: 'type-food',
          method: '生重、打碎、充分搅拌',
          rawPrepHint: '取干货约 10g 泡发',
        },
      ],
    });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
  });
});
