import { BadRequestException } from '@nestjs/common';
import * as deepseekChat from '../../../src/application/recipe-designer/deepseek-chat';
import {
  RecipeProductionStepsService,
  composeProductionStepsSystemPrompt,
  stripLeadingStepPrefix,
} from '../../../src/application/recipe-designer/recipe-production-steps.service';
import {
  RecipeOrderWrapupService,
  buildFallbackOrderRecipeName,
  isOrderPlaceholderName,
} from '../../../src/application/recipe-designer/recipe-order-wrapup.service';

describe('M4 · Production Steps SSOT, One-Click Wrapup, and Direct Delivery', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('RecipeProductionStepsService (SSOT)', () => {
    it('generates adaptive home-kitchen rule steps without weights, without heating raw meat, and without storage/cooking tail notes', async () => {
      const findUnique = jest.fn().mockResolvedValue({
        id: 'draft-1',
        name: '鸡肉紫薯餐',
        fediafDogScenario: 'ADULT_DOG_MAINTENANCE_LOW_ACTIVITY',
        productionStepsJson: null,
        items: [
          {
            id: 'item-1',
            weightG: 180,
            preparationMethod: '去筋膜切碎',
            ingredient: {
              name: '鸡胸肉',
              type: 'FOOD',
              physicalForm: null,
              isOilBased: false,
            },
            nutritionFood: {
              name: '鸡胸肉（生）',
              displayNameZh: '生鲜鸡胸肉',
              preparationState: 'RAW',
              preparationStateLabel: '生鲜',
              category: 'MEAT',
            },
          },
          {
            id: 'item-2',
            weightG: 80,
            preparationMethod: '去皮蒸熟',
            ingredient: {
              name: '紫薯',
              type: 'FOOD',
              physicalForm: null,
              isOilBased: false,
            },
            nutritionFood: {
              name: '蒸紫薯',
              displayNameZh: '熟紫薯',
              preparationState: 'COOKED',
              preparationStateLabel: '熟制',
              category: 'VEGETABLE',
            },
          },
          {
            id: 'item-3',
            weightG: 3.5,
            preparationMethod: null,
            ingredient: {
              name: '碳酸钙',
              type: 'SUPPLEMENT',
              physicalForm: 'POWDER',
              isOilBased: false,
            },
            nutritionFood: {
              name: '碳酸钙补剂',
              displayNameZh: '碳酸钙',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
          {
            id: 'item-4',
            weightG: 1.2,
            preparationMethod: null,
            ingredient: {
              name: '复合维生素',
              type: 'SUPPLEMENT',
              physicalForm: 'TABLET',
              isOilBased: false,
            },
            nutritionFood: {
              name: '复合维生素片',
              displayNameZh: '复合维生素',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
          {
            id: 'item-5',
            weightG: 2.0,
            preparationMethod: null,
            ingredient: {
              name: '深海鱼油',
              type: 'SUPPLEMENT',
              physicalForm: 'CAPSULE',
              isOilBased: true,
            },
            nutritionFood: {
              name: '鱼油胶囊',
              displayNameZh: '深海鱼油',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
          {
            id: 'item-6',
            weightG: 0.5,
            preparationMethod: null,
            ingredient: {
              name: '酒石酸氢胆碱',
              type: 'SUPPLEMENT',
              physicalForm: 'CAPSULE',
              isOilBased: false,
            },
            nutritionFood: {
              name: '酒石酸氢胆碱胶囊',
              displayNameZh: '酒石酸氢胆碱',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
        ],
      });
      const service = new RecipeProductionStepsService({
        designRecipe: { findUnique },
      } as any);

      const res = await service.generateForDraft('draft-1', {
        editInstruction: '肉类切小丁不绞泥',
      });

      expect(res.source).toBe('RULE');
      expect(res.fallbackReason).toBeTruthy();
      expect(res.productionSteps.length).toBeGreaterThanOrEqual(4);
      const texts = res.productionSteps.map((s) => s.instruction);
      const joined = texts.join('\n');

      // 严禁出现具体克重或补剂用量
      expect(joined).not.toMatch(/180|80|3\.5|1\.2|2\.0|\dg/);
      // 生鲜食材不加热，按生重称量；熟制食材预煮晾凉按熟重称量
      expect(
        texts.some(
          (t) =>
            t.includes('鸡胸肉') &&
            t.includes('生重') &&
            t.includes('不额外加热'),
        ),
      ).toBe(true);
      expect(
        texts.some(
          (t) => t.includes('紫薯') && t.includes('熟重') && t.includes('晾凉'),
        ),
      ).toBe(true);
    // 补剂剂型分别体现（油剂胶囊与粉剂胶囊严格区分）
    expect(joined).toContain('复合维生素压碎或磨成细粉');
    expect(joined).toContain('深海鱼油剪开挤出油液');
    expect(joined).toContain('酒石酸氢胆碱拆开胶囊壳倒出粉末');
    expect(joined).toContain('肉类切小丁不绞泥');
      // 不附加储存与烹饪尾注
      expect(joined).not.toContain('分装与保存');
      expect(joined).not.toContain('称重与烹饪推荐');
      expect(joined).not.toContain('冷冻');
      expect(joined).not.toContain('冷藏');
      expect(texts[texts.length - 1]).toContain('搅拌混合均匀');
    });

    it('passes enriched ingredient metadata without weights to AI, respects configured timeout, strips step prefixes, and appends format suffix', async () => {
      const findUnique = jest.fn().mockResolvedValue({
        id: 'draft-ai-1',
        name: '鸡肉紫薯餐',
        fediafDogScenario: 'ADULT_DOG_MAINTENANCE',
        productionStepsJson: [
          {
            sortOrder: 1,
            instruction: '旧步骤：鸡胸肉 180g 蒸熟',
            durationMinutes: null,
            temperatureC: null,
            equipment: null,
          },
        ],
        items: [
          {
            id: 'item-1',
            weightG: 180,
            preparationMethod: '去筋膜',
            ingredient: {
              name: '鸡胸肉',
              type: 'FOOD',
              physicalForm: null,
              isOilBased: false,
            },
            nutritionFood: {
              name: '鸡胸肉',
              displayNameZh: '生鲜鸡胸肉',
              preparationState: 'RAW',
              preparationStateLabel: '生鲜',
              category: 'MEAT',
            },
          },
          {
            id: 'item-2',
            weightG: 2,
            preparationMethod: null,
            ingredient: {
              name: '鱼油',
              type: 'SUPPLEMENT',
              physicalForm: 'CAPSULE',
              isOilBased: true,
            },
            nutritionFood: {
              name: '鱼油',
              displayNameZh: '鱼油',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
          {
            id: 'item-3',
            weightG: 0.5,
            preparationMethod: null,
            ingredient: {
              name: '酒石酸氢胆碱',
              type: 'SUPPLEMENT',
              physicalForm: 'CAPSULE',
              isOilBased: false,
            },
            nutritionFood: {
              name: '酒石酸氢胆碱',
              displayNameZh: '酒石酸氢胆碱',
              preparationState: 'SUPPLEMENT',
              preparationStateLabel: null,
              category: 'SUPPLEMENT',
            },
          },
        ],
      });
      const providerConfig = {
        getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
          provider: 'DEEPSEEK',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-flash',
          apiKey: 'sk-test',
          requestTimeoutMs: 90_000,
        }),
      };
      const promptConfig = {
        getEffectivePrompt: jest
          .fn()
          .mockResolvedValue('自定义家庭厨房提示词（不含 JSON 说明）'),
      };
      const aiSpy = jest
        .spyOn(deepseekChat, 'callDeepSeekJson')
        .mockResolvedValue({
          steps: [
            { instruction: '1. 将鸡胸肉按生重称量并去筋膜切碎备用。' },
            { instruction: '第二步：剪开鱼油胶囊，与鸡胸肉充分搅拌混合均匀。' },
          ],
        });

      const service = new RecipeProductionStepsService(
        { designRecipe: { findUnique } } as any,
        providerConfig as any,
        promptConfig as any,
      );

      const res = await service.generateForDraft('draft-ai-1');

      expect(res.source).toBe('AI');
      expect(res.fallbackReason).toBeNull();
      expect(res.productionSteps.map((s) => s.instruction)).toEqual([
        '将鸡胸肉按生重称量并去筋膜切碎备用。',
        '剪开鱼油胶囊，与鸡胸肉充分搅拌混合均匀。',
      ]);

      expect(aiSpy).toHaveBeenCalledTimes(1);
      const callArg = aiSpy.mock.calls[0][0];
      expect(callArg.requestTimeoutMs).toBe(90_000);
      expect(callArg.systemPrompt).toContain('自定义家庭厨房提示词');
      expect(callArg.systemPrompt).toContain('{"steps":[{"instruction"');
      // 全量重写不传旧步骤，避免旧风格污染
      expect((callArg.userPayload as any).existingSteps).toBeNull();
      const sentIngredients = (callArg.userPayload as any).ingredients;
      expect(sentIngredients[0].weightG).toBeUndefined();
      expect(sentIngredients[0].categoryLabel).toBe('肉类');
      expect(sentIngredients[1].physicalForm).toBe('CAPSULE');
      expect(sentIngredients[1].physicalFormLabel).toContain('剪开挤出油液');
      expect(sentIngredients[2].physicalForm).toBe('CAPSULE');
      expect(sentIngredients[2].physicalFormLabel).toContain('拆开胶囊壳倒出粉末');
    });

    it('falls back to RULE with fallbackReason when AI call fails', async () => {
      const findUnique = jest.fn().mockResolvedValue({
        id: 'draft-fail-1',
        name: '鸭肉餐',
        fediafDogScenario: 'ADULT_DOG_MAINTENANCE',
        productionStepsJson: null,
        items: [
          {
            id: 'item-1',
            weightG: 200,
            preparationMethod: null,
            ingredient: {
              name: '鸭胸肉',
              type: 'FOOD',
              physicalForm: null,
              isOilBased: false,
            },
            nutritionFood: {
              name: '鸭胸肉',
              displayNameZh: '鸭胸肉',
              preparationState: 'RAW',
              preparationStateLabel: null,
              category: 'MEAT',
            },
          },
        ],
      });
      const providerConfig = {
        getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
          provider: 'DEEPSEEK',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-flash',
          apiKey: 'sk-test',
          requestTimeoutMs: 60_000,
        }),
      };
      jest
        .spyOn(deepseekChat, 'callDeepSeekJson')
        .mockRejectedValue(new Error('请求超时'));

      const service = new RecipeProductionStepsService(
        { designRecipe: { findUnique } } as any,
        providerConfig as any,
      );

      const res = await service.generateForDraft('draft-fail-1');
      expect(res.source).toBe('RULE');
      expect(res.fallbackReason).toContain('请求超时');
      expect(res.productionSteps.length).toBeGreaterThanOrEqual(2);
    });

    it('helper utilities strip numbering prefixes and compose output format suffix', () => {
      expect(stripLeadingStepPrefix('1. 清洗切块')).toBe('清洗切块');
      expect(stripLeadingStepPrefix('第三步：混合搅拌')).toBe('混合搅拌');
      expect(stripLeadingStepPrefix('（2） 压碎片剂')).toBe('压碎片剂');
      expect(composeProductionStepsSystemPrompt('自定义规则')).toContain(
        '【系统输出格式要求（由系统自动附加）】',
      );
    });

    it('rejects empty draft without items', async () => {
      const service = new RecipeProductionStepsService({
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'draft-empty',
            name: '空草稿',
            fediafDogScenario: 'ADULT_DOG_MAINTENANCE',
            productionStepsJson: null,
            items: [],
          }),
        },
      } as any);

      await expect(service.generateForDraft('draft-empty')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Order Wrapup Naming Helpers', () => {
    it('detects placeholders accurately while keeping custom <=12 char names intact', () => {
      expect(isOrderPlaceholderName('', '豆豆')).toBe(true);
      expect(isOrderPlaceholderName('未命名食谱', '豆豆')).toBe(true);
      expect(isOrderPlaceholderName('豆豆定制 · 05', '豆豆')).toBe(true);
      expect(
        isOrderPlaceholderName('超长的一二三四五六七八九十十一十二字名称', '豆豆'),
      ).toBe(true);
      expect(isOrderPlaceholderName('三文鱼南瓜藜麦餐', '豆豆')).toBe(false);
    });

    it('builds fallback ORDER name within 12 chars, without pipe, avoiding siblings', () => {
      const name1 = buildFallbackOrderRecipeName(
        [
          { name: '三文鱼', ratio: 0.6 },
          { name: '南瓜', ratio: 0.3 },
        ],
        [],
      );
      expect(name1).not.toMatch(/[|｜]/);
      expect([...name1].length).toBeLessThanOrEqual(12);

      const name2 = buildFallbackOrderRecipeName(
        [
          { name: '三文鱼', ratio: 0.6 },
          { name: '南瓜', ratio: 0.3 },
        ],
        [name1],
      );
      expect(name2).not.toBe(name1);
      expect([...name2].length).toBeLessThanOrEqual(12);
    });
  });

  describe('RecipeOrderWrapupService', () => {
    it('autofillOrderWrapup skips valid custom name, fills missing steps/rationale independently, and never touches coverImageUrl', async () => {
      const designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-order-1',
          name: '鸭胸紫薯鲜肉餐',
          series: { id: 'series-1', designMode: 'ORDER' },
          customerDog: { name: '布丁' },
          applicableLifeStages: ['ADULT'],
          contentRevision: 5,
          coverImageUrl: 'https://cos.example/existing-cover.png',
          designRationale: '',
          productionStepsJson: null,
          items: [
            {
              id: 'item-a',
              weightG: 200,
              ingredient: { name: '鸭胸肉', type: 'FOOD' },
              nutritionFood: { name: '鸭胸肉', preparationState: 'RAW', category: 'MEAT' },
            },
          ],
        }),
        renameSeries: jest.fn(),
        updateDraft: jest.fn(),
        updateDraftProductionSteps: jest.fn().mockResolvedValue({
          draftId: 'draft-order-1',
          productionSteps: [
            { sortOrder: 1, instruction: '步骤一', durationMinutes: null, temperatureC: null, equipment: null },
          ],
        }),
        updateDraftPresentation: jest.fn().mockResolvedValue({
          designRationale: '这是一款温和清爽的定制餐。',
          contentRevision: 7,
        }),
        getOrderRecipesForAgent: jest.fn().mockResolvedValue({ recipes: [] }),
      };

      const designRationaleService = {
        generateForDraft: jest.fn().mockResolvedValue({
          designRationale: '这是一款温和清爽的定制餐。',
          provider: 'DEEPSEEK',
        }),
      };

      const productionStepsService = {
        generateForDraft: jest.fn().mockResolvedValue({
          draftId: 'draft-order-1',
          productionSteps: [
            { sortOrder: 1, instruction: '步骤一', durationMinutes: null, temperatureC: null, equipment: null },
          ],
          source: 'RULE',
          provider: null,
        }),
      };

      const wrapup = new RecipeOrderWrapupService(
        designer as any,
        designRationaleService as any,
        {} as any,
        productionStepsService as any,
      );

      const res = await wrapup.autofillOrderWrapup('draft-order-1', {
        userId: 'admin-1',
        role: 'ADMIN',
      });

      expect(res.skippedFields).toContain('name');
      expect(res.filledFields).toEqual(['productionSteps', 'designRationale']);
      expect(designer.renameSeries).not.toHaveBeenCalled();
      expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
        'draft-order-1',
        { designRationale: '这是一款温和清爽的定制餐。' },
        { userId: 'admin-1', role: 'ADMIN' },
      );
      // 绝不触碰 coverImageUrl
      expect(
        (designer.updateDraftPresentation.mock.calls[0]?.[1] as Record<string, unknown>)
          .coverImageUrl,
      ).toBeUndefined();
    });

    it('autofillOrderWrapup replaces placeholder name when empty/未命名', async () => {
      const designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-order-2',
          name: '布丁定制 · 01',
          series: { id: 'series-2', designMode: 'ORDER' },
          customerDog: { name: '布丁' },
          applicableLifeStages: ['ADULT'],
          contentRevision: 2,
          designRationale: '已有设计思路',
          productionStepsJson: [
            { sortOrder: 1, instruction: '已有步骤', durationMinutes: null, temperatureC: null, equipment: null },
          ],
          items: [
            {
              id: 'item-a',
              weightG: 200,
              ingredient: { name: '火鸡肉', type: 'FOOD' },
              nutritionFood: { name: '火鸡胸', preparationState: 'RAW', category: 'MEAT' },
            },
            {
              id: 'item-b',
              weightG: 90,
              ingredient: { name: '红薯', type: 'FOOD' },
              nutritionFood: { name: '红薯', preparationState: 'COOKED', category: 'VEGETABLE' },
            },
          ],
        }),
        renameSeries: jest.fn().mockResolvedValue({ id: 'series-2', name: '火鸡肉红薯鲜食餐' }),
        updateDraftProductionSteps: jest.fn(),
        updateDraftPresentation: jest.fn(),
        getOrderRecipesForAgent: jest.fn().mockResolvedValue({
          recipes: [{ name: '三文鱼南瓜餐' }],
        }),
      };

      const wrapup = new RecipeOrderWrapupService(
        designer as any,
        {} as any,
        {} as any,
      );

      const res = await wrapup.autofillOrderWrapup('draft-order-2', {
        userId: 'admin-1',
        role: 'ADMIN',
      });

      expect(res.filledFields).toEqual(['name']);
      expect(res.skippedFields).toEqual(['productionSteps', 'designRationale']);
      expect(designer.renameSeries).toHaveBeenCalledTimes(1);
      const chosen = designer.renameSeries.mock.calls[0][1].name;
      expect(chosen).not.toMatch(/[|｜]/);
      expect([...chosen].length).toBeLessThanOrEqual(12);
    });

    it('autofillOrderWrapup generates 1 AI cover directly when missing and supports selective overwrite regeneration', async () => {
      const designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-order-3',
          name: '牛肉小米鲜食',
          series: { id: 'series-3', designMode: 'ORDER' },
          customerDog: { name: '财宝' },
          applicableLifeStages: ['ADULT'],
          contentRevision: 9,
          coverImageUrl: null,
          designRationale: '旧版设计思路',
          productionStepsJson: [
            {
              sortOrder: 1,
              instruction: '旧步骤',
              durationMinutes: null,
              temperatureC: null,
              equipment: null,
            },
          ],
          items: [
            {
              id: 'item-a',
              weightG: 250,
              ingredient: { name: '牛霖', type: 'FOOD' },
              nutritionFood: { name: '牛霖', preparationState: 'RAW', category: 'MEAT' },
            },
          ],
        }),
        renameSeries: jest.fn().mockResolvedValue({ id: 'series-3', name: '牛霖鲜食餐' }),
        updateDraft: jest.fn(),
        updateDraftProductionSteps: jest.fn().mockResolvedValue({
          draftId: 'draft-order-3',
          productionSteps: [
            {
              sortOrder: 1,
              instruction: '按最新配方重算的新步骤',
              durationMinutes: null,
              temperatureC: null,
              equipment: null,
            },
          ],
        }),
        updateDraftPresentation: jest.fn().mockImplementation((_id, patch) => ({
          designRationale: patch.designRationale ?? '旧版设计思路',
          coverImageUrl: patch.coverImageUrl ?? null,
          contentRevision: 10,
        })),
        getOrderRecipesForAgent: jest.fn().mockResolvedValue({ recipes: [] }),
      };

      const designRationaleService = {
        generateForDraft: jest.fn().mockResolvedValue({
          designRationale: '按最新配方重写的设计思路',
          provider: 'DEEPSEEK',
        }),
      };

      const productionStepsService = {
        generateForDraft: jest.fn().mockResolvedValue({
          draftId: 'draft-order-3',
          productionSteps: [
            {
              sortOrder: 1,
              instruction: '按最新配方重算的新步骤',
              durationMinutes: null,
              temperatureC: null,
              equipment: null,
            },
          ],
          source: 'AI',
          provider: 'DEEPSEEK',
        }),
      };

      const coverImageService = {
        generateForDraft: jest.fn().mockResolvedValue({
          url: 'https://cos.example/generated-cover-1.png',
          provider: 'SEEDREAM',
          model: 'seedream',
          foodNames: ['牛霖'],
          candidates: [
            {
              url: 'https://cos.example/generated-cover-1.png',
              preset: 'clean',
              presetLabel: '默认',
              skeleton: '',
              skeletonLabel: '',
            },
          ],
        }),
      };

      const wrapup = new RecipeOrderWrapupService(
        designer as any,
        designRationaleService as any,
        {} as any,
        productionStepsService as any,
        undefined,
        undefined,
        coverImageService as any,
      );

      // 1) 默认补空模式：跳过已填的名称/步骤/思路，自动生成 1 张封面并直填保存
      const firstPass = await wrapup.autofillOrderWrapup('draft-order-3', {
        userId: 'admin-1',
        role: 'ADMIN',
      });
      expect(firstPass.filledFields).toEqual(['coverImage']);
      expect(firstPass.skippedFields).toEqual([
        'name',
        'productionSteps',
        'designRationale',
      ]);
      expect(coverImageService.generateForDraft).toHaveBeenCalledWith(
        'draft-order-3',
        { userId: 'admin-1', role: 'ADMIN' },
        { variants: 1 },
      );
      expect(firstPass.coverImageUrl).toBe(
        'https://cos.example/generated-cover-1.png',
      );
      expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
        'draft-order-3',
        { coverImageUrl: 'https://cos.example/generated-cover-1.png' },
        { userId: 'admin-1', role: 'ADMIN' },
      );

      // 2) 改完配方后按勾选项覆盖重新生成：只重写步骤、设计思路、封面，不动手工命名
      designer.renameSeries.mockClear();
      designer.updateDraftProductionSteps.mockClear();
      designer.updateDraftPresentation.mockClear();
      coverImageService.generateForDraft.mockClear();

      const regenPass = await wrapup.autofillOrderWrapup(
        'draft-order-3',
        { userId: 'admin-1', role: 'ADMIN' },
        {
          overwrite: true,
          fields: ['productionSteps', 'designRationale', 'coverImage'],
        },
      );
      expect(regenPass.filledFields).toEqual([
        'productionSteps',
        'designRationale',
        'coverImage',
      ]);
      expect(regenPass.skippedFields).toEqual([]);
      expect(designer.renameSeries).not.toHaveBeenCalled();
      expect(designer.updateDraftProductionSteps).toHaveBeenCalledTimes(1);
      expect(designer.updateDraftPresentation).toHaveBeenCalledWith(
        'draft-order-3',
        {
          designRationale: '按最新配方重写的设计思路',
          coverImageUrl: 'https://cos.example/generated-cover-1.png',
        },
        { userId: 'admin-1', role: 'ADMIN' },
      );
    });

    it('stageAndDeliverOrderDesign delivers single-slot ready order and requires manual reviewNote when non-compliant', async () => {
      const stageDraft = jest
        .fn()
        .mockRejectedValueOnce(
          new BadRequestException('配方未完全合规，请填写审核说明后再加入待提交'),
        )
        .mockResolvedValue({
          status: 'READY',
          recipeId: 'R-9001',
          readyCount: 1,
        });
      const getWorkspace = jest
        .fn()
        .mockResolvedValueOnce({
          orderId: 'CR-1',
          quantity: 1,
          readyCount: 1,
          orderStatus: 'DESIGNING',
          slots: [{ designId: 'slot-1', status: 'READY', stale: false }],
        })
        .mockResolvedValueOnce({
          orderId: 'CR-2',
          quantity: 2,
          readyCount: 1,
          orderStatus: 'DESIGNING',
          slots: [
            { designId: 'slot-1', status: 'READY', stale: false },
            { designId: 'slot-2', status: 'EDITING', stale: false },
          ],
        });
      const submitOrderDesigns = jest.fn().mockResolvedValue({
        orderId: 'CR-1',
        replayed: false,
      });

      const wrapup = new RecipeOrderWrapupService(
        {} as any,
        {} as any,
        { stageDraft, getWorkspace } as any,
        undefined,
        undefined,
        { submitOrderDesigns } as any,
      );

      // 非合规无备注 → 直接被 stageDraft 拦下
      await expect(
        wrapup.stageAndDeliverOrderDesign('CR-1', 'slot-1', 'admin-1'),
      ).rejects.toThrow('请填写审核说明');
      expect(submitOrderDesigns).not.toHaveBeenCalled();

      // 带上人工审核备注 & 单份齐备 → 入仓并直接交付
      const deliveredRes = await wrapup.stageAndDeliverOrderDesign(
        'CR-1',
        'slot-1',
        'admin-1',
        { reviewNote: '肾病限制微调，已核对并确认交付' },
      );
      expect(deliveredRes.delivered).toBe(true);
      expect(submitOrderDesigns).toHaveBeenCalledWith('CR-1', 'admin-1');

      // 多份订单还缺份数 → 只入仓，不强行交付
      const partialRes = await wrapup.stageAndDeliverOrderDesign(
        'CR-2',
        'slot-1',
        'admin-1',
        { reviewNote: '确认第1份' },
      );
      expect(partialRes.delivered).toBe(false);
      expect(partialRes.readyCount).toBe(1);
      expect(partialRes.requiredCount).toBe(2);
    });
  });
});
