import { RecipeCatalogWrapupService } from '../../../src/application/recipe-designer/recipe-catalog-wrapup.service';
import {
  buildRuntimeCopywritingSystemPrompt,
  createDefaultCopywritingSettings,
  normalizeCopywritingSettings,
} from '../../../src/application/recipe-designer/recipe-copywriting-config';
import { AgentPromptConfigService } from '../../../src/application/nutrition-governance/agent-prompt-config.service';

describe('产品线系列一键 AI 补齐与文案配置（RecipeCatalogWrapupService）', () => {
  describe('RECIPE_COPYWRITING 可热调配置注册', () => {
    it('已在 AgentPromptConfigService 注册，支持参数标准化与运行时护栏拼接', async () => {
      const promptService = new AgentPromptConfigService({
        agentPromptConfig: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      } as any);
      const config = await promptService.getPromptConfig('RECIPE_COPYWRITING');
      expect(config.purpose).toBe('RECIPE_COPYWRITING');
      expect(config.label).toContain('产品线食谱文案');
      expect(config.settings).toBeDefined();

      const defaults = createDefaultCopywritingSettings();
      expect(defaults.sellingPointMaxLength).toBe(30);
      expect(defaults.forbiddenClaims.length).toBeGreaterThan(0);

      const normalized = normalizeCopywritingSettings({
        temperature: 2.5,
        maxRetries: 9,
        sellingPointMaxLength: 28,
        enableThinking: true,
        forbiddenClaims: [' 治疗 ', '治疗', '预防'],
      });
      expect(normalized.temperature).toBe(1);
      expect(normalized.maxRetries).toBe(3);
      expect(normalized.sellingPointMaxLength).toBe(28);
      expect(normalized.enableThinking).toBe(true);
      expect(normalized.forbiddenClaims).toEqual(['治疗', '预防']);

      const runtimePrompt = buildRuntimeCopywritingSystemPrompt('业务提示词', {
        hasEditInstruction: true,
        sellingPointMaxLength: 28,
      });
      expect(runtimePrompt).toContain('28 个汉字');
      expect(runtimePrompt).toContain('editInstruction');
      expect(runtimePrompt).toContain('严格 JSON 对象');
    });
  });

  function createHarness(overrides?: {
    readiness?: any;
    generateCopy?: jest.Mock;
    generateNames?: jest.Mock;
    generateCover?: jest.Mock;
    saveDraft?: jest.Mock;
  }) {
    const readiness = overrides?.readiness ?? {
      seriesId: 'series-1',
      name: '未命名食谱系列',
      presentation: {
        sellingPoint: null,
        description: null,
        coverImageUrl: null,
        targetHealthTags: [],
        coverBadgeIds: [],
      },
      releaseDraft: { updatedAt: '2026-12-07T08:00:00.000Z' },
    };

    const prisma = {
      recipeSeries: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      designRecipe: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'draft-adult',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
            nutritionStandard: 'FEDIAF_2025',
            updatedAt: new Date('2026-12-07T09:00:00.000Z'),
            items: [
              {
                weightG: 400,
                ratioPercent: 50,
                ingredient: {
                  id: 'ing-1',
                  name: '鸭胸肉',
                  type: 'FOOD',
                  category: 'MEAT',
                },
                nutritionFood: {
                  id: 'nf-1',
                  name: '鸭胸肉（去皮生）',
                  category: 'MEAT',
                },
              },
              {
                weightG: 200,
                ratioPercent: 25,
                ingredient: {
                  id: 'ing-2',
                  name: '红薯',
                  type: 'FOOD',
                  category: 'CARB',
                },
                nutritionFood: {
                  id: 'nf-2',
                  name: '红薯（蒸熟）',
                  category: 'CARB',
                },
              },
              {
                weightG: 5,
                ratioPercent: 0,
                ingredient: {
                  id: 'ing-3',
                  name: '碳酸钙',
                  type: 'SUPPLEMENT',
                  category: 'SUPPLEMENT',
                },
                nutritionFood: {
                  id: 'nf-3',
                  name: '碳酸钙粉',
                  category: 'SUPPLEMENT',
                },
              },
            ],
          },
        ]),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      recipeHealthTag: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'tag-parent', name: '基础营养', parentId: null, sort: 1 },
          { id: 'tag-lowfat', name: '低脂', parentId: 'tag-parent', sort: 2 },
          {
            id: 'tag-single',
            name: '单一动物蛋白',
            parentId: 'tag-parent',
            sort: 3,
          },
          { id: 'tag-other', name: '日常维持', parentId: 'tag-parent', sort: 4 },
        ]),
      },
    };

    const saveDraft =
      overrides?.saveDraft ??
      jest.fn().mockResolvedValue({
        updatedAt: '2026-12-07T10:00:00.000Z',
      });

    const designer = {
      getSeriesReleaseReadiness: jest.fn().mockResolvedValue(readiness),
      saveSeriesReleaseDraft: saveDraft,
    };

    const copywritingService = {
      generate:
        overrides?.generateCopy ??
        jest.fn().mockResolvedValue({
          sellingPoint: '鲜鸭肉配红薯，成犬维持，符合 FEDIAF 2025',
          description:
            '选用鲜鸭胸肉作为单一动物蛋白，搭配蒸红薯与时蔬，适合成犬日常维持，符合 FEDIAF 2025 标准。',
          suggestedTags: ['低脂', '单一动物蛋白'],
          basis: '依据配方原料与 FEDIAF 2025 营养标准',
          provider: 'deepseek',
        }),
    };

    const recipeNamingService = {
      generate:
        overrides?.generateNames ??
        jest.fn().mockResolvedValue({
          candidates: [
            {
              name: '低脂鲜鸭肉红薯餐',
              reason: '主蛋白清晰且合规',
              duplicate: false,
              complianceWarning: null,
            },
          ],
        }),
    };

    const seriesCoverImageService = {
      generateForSeries:
        overrides?.generateCover ??
        jest.fn().mockResolvedValue({
          candidates: [
            {
              url: 'https://cdn.example.com/covers/series-1-v1.jpg',
              presetCode: 'HOME_BOWL',
              presetLabel: '居家鲜食碗',
            },
          ],
        }),
    };

    const service = new RecipeCatalogWrapupService(
      prisma as any,
      designer as any,
      copywritingService as any,
      recipeNamingService as any,
      seriesCoverImageService as any,
    );

    return {
      service,
      prisma,
      designer,
      copywritingService,
      recipeNamingService,
      seriesCoverImageService,
      saveDraft,
    };
  }

  it('generateSeriesCopywriting 返回合规卖点并自动匹配叶子健康标签与合规角标', async () => {
    const { service, copywritingService } = createHarness();
    const result = await service.generateSeriesCopywriting(
      'series-1',
      { userId: 'admin-1', role: 'ADMIN' },
      { editInstruction: '突出单一动物蛋白与鲜肉现制' },
    );

    expect(copywritingService.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        editInstruction: '突出单一动物蛋白与鲜肉现制',
        allowedTags: ['低脂', '单一动物蛋白', '日常维持'],
      }),
    );
    expect(result.sellingPoint).toContain('鲜鸭肉');
    expect(result.suggestedTagIds).toEqual(['tag-lowfat', 'tag-single']);
    expect(result.suggestedCoverBadgeIds).toEqual(['tag-lowfat', 'tag-single']);
  });

  it('autofillSeriesRelease 一键补齐严格只生成 1 张 AI 封面图（variants: 1），并写入系列发布草稿', async () => {
    const { service, seriesCoverImageService, saveDraft } = createHarness();

    const result = await service.autofillSeriesRelease(
      'series-1',
      { userId: 'admin-1', role: 'ADMIN' },
      { overwrite: false },
    );

    expect(seriesCoverImageService.generateForSeries).toHaveBeenCalledTimes(1);
    expect(seriesCoverImageService.generateForSeries).toHaveBeenCalledWith(
      'series-1',
      { variants: 1 },
    );
    expect(result.name).toBe('低脂鲜鸭肉红薯餐');
    expect(result.coverImageUrl).toBe(
      'https://cdn.example.com/covers/series-1-v1.jpg',
    );
    expect(result.filledFields).toEqual(
      expect.arrayContaining([
        'name',
        'sellingPoint',
        'healthTags',
        'coverBadges',
        'coverImage',
      ]),
    );
    expect(saveDraft).toHaveBeenCalledWith(
      'series-1',
      expect.objectContaining({
        name: '低脂鲜鸭肉红薯餐',
      }),
      expect.objectContaining({ userId: 'admin-1', role: 'ADMIN' }),
    );
    expect(saveDraft).toHaveBeenCalledWith(
      'series-1',
      expect.objectContaining({
        sellingPoint: '鲜鸭肉配红薯，成犬维持，符合 FEDIAF 2025',
        targetHealthTags: ['tag-lowfat', 'tag-single'],
        badgeHealthTagIds: ['tag-lowfat', 'tag-single'],
        coverImageUrl: 'https://cdn.example.com/covers/series-1-v1.jpg',
      }),
      expect.objectContaining({ userId: 'admin-1', role: 'ADMIN' }),
    );
  });

  it('非覆盖模式跳过已填写字段，仅补齐缺失项', async () => {
    const { service, recipeNamingService, seriesCoverImageService } =
      createHarness({
        readiness: {
          seriesId: 'series-1',
          name: '鲜鸭红薯餐',
          presentation: {
            sellingPoint: '已有卖点文案',
            description: '已有描述',
            coverImageUrl: 'https://cdn.example.com/existing.jpg',
            targetHealthTags: ['tag-lowfat'],
            coverBadgeIds: ['tag-lowfat'],
          },
          releaseDraft: { updatedAt: '2026-12-07T08:00:00.000Z' },
        },
      });

    const result = await service.autofillSeriesRelease(
      'series-1',
      { userId: 'admin-1', role: 'ADMIN' },
      { overwrite: false },
    );

    expect(recipeNamingService.generate).not.toHaveBeenCalled();
    expect(seriesCoverImageService.generateForSeries).not.toHaveBeenCalled();
    expect(result.filledFields).toEqual([]);
    expect(result.skippedFields).toEqual([
      'name',
      'sellingPoint',
      'healthTags',
      'coverBadges',
      'coverImage',
    ]);
  });
});
