import {
  RecipeNamingService,
  buildRecipeNamingSystemPrompt,
  groupOrderNamingIngredients,
  isLowFatRecipeForNaming,
  toCommonNamingFoodName,
} from '../../../src/application/recipe-designer/recipe-naming.service';
import { buildFallbackOrderRecipeName } from '../../../src/application/recipe-designer/recipe-order-wrapup.service';

jest.mock('../../../src/application/recipe-designer/deepseek-chat', () => ({
  callDeepSeekJson: jest.fn(),
}));

import { callDeepSeekJson } from '../../../src/application/recipe-designer/deepseek-chat';

describe('M3 ORDER 12-char natural custom naming', () => {
  const mockedCall = callDeepSeekJson as jest.MockedFunction<typeof callDeepSeekJson>;

  beforeEach(() => {
    mockedCall.mockReset();
  });

  it('uses natural phrase prompt without vertical bar, common meat names, and no forced suffix for ORDER mode', () => {
    const prompt = buildRecipeNamingSystemPrompt('ORDER');
    expect(prompt).toContain('自然中文短语');
    expect(prompt).toContain('不要使用竖线');
    expect(prompt).toContain('主蛋白 + 主碳水');
    expect(prompt).toContain('通俗肉名');
    expect(prompt).toContain('不强加结尾词');
    expect(prompt).toContain('isLowFat');

    const catalogPrompt = buildRecipeNamingSystemPrompt('CATALOG');
    expect(catalogPrompt).toContain('价值点｜食材');
  });

  it('normalizes butcher-cut meat names to common names and excludes organs, oils, and salt', () => {
    expect(toCommonNamingFoodName('去脂牛霖（生）', 'PROTEIN')).toBe('牛肉');
    expect(toCommonNamingFoodName('去皮去骨鸡胸肉', 'PROTEIN')).toBe('鸡肉');
    expect(toCommonNamingFoodName('带皮鸭胸肉', 'PROTEIN')).toBe('鸭肉');
    expect(toCommonNamingFoodName('三文鱼（去皮去骨）', 'AQUATIC')).toBe('三文鱼');
    expect(toCommonNamingFoodName('鲜香菇（打碎）', 'MUSHROOM')).toBe('香菇');
    expect(toCommonNamingFoodName('海鲜菇', 'MUSHROOM')).toBe('海鲜菇');

    const grouped = groupOrderNamingIngredients([
      { name: '牛霖（去脂）', ratio: 50, category: 'PROTEIN' },
      { name: '牛肝', ratio: 5, category: 'ORGAN' },
      { name: '三文鱼', ratio: 6, category: 'AQUATIC' },
      { name: '小米', ratio: 15, category: 'CARB' },
      { name: '南瓜', ratio: 10, category: 'VEGETABLE' },
      { name: '葵花籽仁', ratio: 3, category: 'NUTS' },
      { name: '食盐', ratio: 1, category: 'SEASONING' },
    ]);

    expect(grouped.mainProteins).toEqual(['牛肉', '三文鱼']);
    expect(grouped.mainCarbs).toEqual(['小米']);
    expect(grouped.vegetablesAndFruits).toEqual(['南瓜']);
    expect(grouped.excluded).toEqual(expect.arrayContaining(['牛肝', '葵花籽仁', '食盐']));
  });

  it('detects low-fat recipes by wet-basis threshold and builds clean fallback names without forced 餐/饭 suffix', () => {
    expect(isLowFatRecipeForNaming({ moisturePercent: 72, fatPercentDm: 12 })).toBe(true); // wet 3.36% <= 4%
    expect(isLowFatRecipeForNaming({ moisturePercent: 70, fatPercentDm: 22 })).toBe(false); // wet 6.6% > 4%

    const fallback = buildFallbackOrderRecipeName(
      [
        { name: '牛霖', ratio: 55, category: 'PROTEIN' },
        { name: '牛肝', ratio: 10, category: 'ORGAN' },
        { name: '小米', ratio: 20, category: 'CARB' },
        { name: '南瓜', ratio: 15, category: 'VEGETABLE' },
      ],
      [],
      { isLowFat: true },
    );
    expect(fallback).toBe('低脂牛肉小米南瓜');
    expect(fallback).not.toMatch(/[餐饭|｜]/);
  });

  it('filters out pipe-separated, >12-char, forbidden-claim, and false low-fat candidates in ORDER mode', async () => {
    const service = new RecipeNamingService({
      getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
        provider: 'deepseek',
        baseUrl: 'https://api.example.com',
        model: 'deepseek-chat',
        apiKey: 'test-key',
        requestTimeoutMs: 10000,
      }),
    } as any);

    mockedCall.mockResolvedValue({
      candidates: [
        { name: '低脂|鸡胸紫薯' }, // pipe -> filtered
        { name: '鸡肉紫薯超长超越十二个字的名称' }, // >12 chars -> filtered
        { name: '护胰鸡肉山药' }, // forbidden claim -> filtered in ORDER
        { name: '低脂鸡肉山药' }, // fat is high (25% DM @ 70% moisture -> 7.5% wet) -> filtered
        { name: '鸭肉紫薯南瓜' }, // already taken -> marked duplicate
        { name: '鸡肉山药糙米' }, // valid & unique
      ],
    });

    const result = await service.generate({
      designMode: 'ORDER',
      foodItems: [
        { name: '鸡胸肉', ratio: 50, category: 'PROTEIN' },
        { name: '山药', ratio: 25, category: 'CARB' },
      ],
      moisturePercent: 70,
      fatPercentDm: 25,
      lifeStageLabels: ['成年犬'],
      existingNames: ['鸭肉紫薯南瓜'],
      excludeNames: ['鸡肉山药'],
    });

    expect(mockedCall).toHaveBeenCalledWith(
      expect.objectContaining({
        userPayload: expect.objectContaining({
          avoidDuplicateNames: ['鸭肉紫薯南瓜', '鸡肉山药'],
          orderNamingContext: expect.objectContaining({
            mainProteins: ['鸡肉'],
            mainCarbs: ['山药'],
            isLowFat: false,
          }),
        }),
      }),
    );

    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[0]).toMatchObject({
      name: '鸭肉紫薯南瓜',
      duplicate: true,
      complianceWarning: false,
    });
    expect(result.candidates[1]).toMatchObject({
      name: '鸡肉山药糙米',
      duplicate: false,
      complianceWarning: false,
    });
  });
});
