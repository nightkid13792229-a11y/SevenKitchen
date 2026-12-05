import {
  RecipeNamingService,
  buildRecipeNamingSystemPrompt,
} from '../../../src/application/recipe-designer/recipe-naming.service';

jest.mock('../../../src/application/recipe-designer/deepseek-chat', () => ({
  callDeepSeekJson: jest.fn(),
}));

import { callDeepSeekJson } from '../../../src/application/recipe-designer/deepseek-chat';

describe('M3 ORDER 12-char natural custom naming', () => {
  const mockedCall = callDeepSeekJson as jest.MockedFunction<typeof callDeepSeekJson>;

  beforeEach(() => {
    mockedCall.mockReset();
  });

  it('uses natural phrase prompt without vertical bar for ORDER mode', () => {
    const prompt = buildRecipeNamingSystemPrompt('ORDER');
    expect(prompt).toContain('自然中文短语');
    expect(prompt).toContain('不要使用竖线');
    expect(prompt).toContain('主蛋白 + 主碳水');

    const catalogPrompt = buildRecipeNamingSystemPrompt('CATALOG');
    expect(catalogPrompt).toContain('价值点｜食材');
  });

  it('filters out pipe-separated and >12-char candidates in ORDER mode and detects duplicates', async () => {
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
        { name: '低脂|鸡胸紫薯' }, // should be filtered out in ORDER
        { name: '鸡肉紫薯超长超越十二个字的名称' }, // >12 chars, filtered
        { name: '清蒸鸭胸紫薯餐' }, // already taken in order
        { name: '鸡胸山药糙米饭' }, // valid & unique
      ],
    });

    const result = await service.generate({
      designMode: 'ORDER',
      foodItems: [
        { name: '鸡胸肉', ratio: 50 },
        { name: '山药', ratio: 25 },
      ],
      lifeStageLabels: ['成年犬'],
      existingNames: ['清蒸鸭胸紫薯餐'],
    });

    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[0]).toMatchObject({
      name: '清蒸鸭胸紫薯餐',
      duplicate: true,
    });
    expect(result.candidates[1]).toMatchObject({
      name: '鸡胸山药糙米饭',
      duplicate: false,
      complianceWarning: false,
    });
  });
});
