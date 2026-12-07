import { BadRequestException } from '@nestjs/common';
import { RecipeProductionStepsService } from '../../../src/application/recipe-designer/recipe-production-steps.service';
import {
  RecipeOrderWrapupService,
  buildFallbackOrderRecipeName,
  isOrderPlaceholderName,
} from '../../../src/application/recipe-designer/recipe-order-wrapup.service';

describe('M4 · Production Steps SSOT, One-Click Wrapup, and Direct Delivery', () => {
  describe('RecipeProductionStepsService (SSOT)', () => {
    it('reads only persisted draft items + preparationState and appends mandatory 2 tail note steps', async () => {
      const findUnique = jest.fn().mockResolvedValue({
        id: 'draft-1',
        name: '鸡肉紫薯餐',
        fediafDogScenario: 'ADULT_DOG_MAINTENANCE_LOW_ACTIVITY',
        productionStepsJson: null,
        items: [
          {
            id: 'item-1',
            weightG: 180,
            preparationMethod: null,
            ingredient: { name: '鸡胸肉', type: 'FOOD' },
            nutritionFood: {
              name: '鸡胸肉（生）',
              displayNameZh: '生鲜鸡胸肉',
              preparationState: 'RAW',
              category: 'MEAT',
            },
          },
          {
            id: 'item-2',
            weightG: 80,
            preparationMethod: null,
            ingredient: { name: '紫薯', type: 'FOOD' },
            nutritionFood: {
              name: '蒸紫薯',
              displayNameZh: '熟紫薯',
              preparationState: 'COOKED',
              category: 'VEGETABLE',
            },
          },
          {
            id: 'item-3',
            weightG: 3.5,
            preparationMethod: null,
            ingredient: { name: '碳酸钙', type: 'SUPPLEMENT' },
            nutritionFood: {
              name: '碳酸钙补剂',
              displayNameZh: '碳酸钙',
              preparationState: 'SUPPLEMENT',
              category: 'SUPPLEMENT',
            },
          },
        ],
      });
      const service = new RecipeProductionStepsService({
        designRecipe: { findUnique },
      } as any);

      const res = await service.generateForDraft('draft-1', {
        editInstruction: '肉类切 1cm 见方小丁',
      });

      expect(res.source).toBe('RULE');
      expect(res.productionSteps.length).toBeGreaterThanOrEqual(5);
      const texts = res.productionSteps.map((s) => s.instruction);
      expect(texts.some((t) => t.includes('鸡胸肉 180g（生重）'))).toBe(true);
      expect(texts.some((t) => t.includes('紫薯（成菜按 80g 熟重计）'))).toBe(true);
      expect(texts.some((t) => t.includes('肉类切 1cm 见方小丁'))).toBe(true);
      const tailTwo = texts.slice(-2);
      expect(tailTwo[0]).toContain('分装与保存');
      expect(tailTwo[1]).toContain('称重与烹饪推荐');
      expect(tailTwo[1]).toContain('鸡胸肉 按生重称量');
      expect(tailTwo[1]).toContain('紫薯 需熟制后按熟重称量');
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
