import {
  getLifeStageFamily,
  isSameLifeStageFamily,
} from '../../../src/domain/recipe-designer/series-stage-template';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeCatalogPort } from '../../../src/application/recipe-designer/agent/catalog-port';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import { AgentToolError } from '../../../src/application/recipe-designer/agent/agent-types';

describe('Task 4: Life-Stage Family, propose_catalog_starter, record_working_targets & confirmCatalogStarter', () => {
  describe('Life-stage family helper', () => {
    it('classifies ADULT_FAMILY vs GROWTH_REPRO_FAMILY accurately', () => {
      expect(getLifeStageFamily('HIGH_ACTIVITY_ADULT')).toBe('ADULT_FAMILY');
      expect(getLifeStageFamily('LOW_ACTIVITY_ADULT_OR_SENIOR')).toBe(
        'ADULT_FAMILY',
      );
      expect(getLifeStageFamily('PUPPY_14_WEEKS_PLUS')).toBe(
        'GROWTH_REPRO_FAMILY',
      );
      expect(getLifeStageFamily('PUPPY_UNDER_14_WEEKS')).toBe(
        'GROWTH_REPRO_FAMILY',
      );
      expect(getLifeStageFamily('REPRODUCTION')).toBe('GROWTH_REPRO_FAMILY');
      expect(getLifeStageFamily(null)).toBeNull();

      expect(
        isSameLifeStageFamily(
          'HIGH_ACTIVITY_ADULT',
          'LOW_ACTIVITY_ADULT_OR_SENIOR',
        ),
      ).toBe(true);
      expect(
        isSameLifeStageFamily('PUPPY_14_WEEKS_PLUS', 'REPRODUCTION'),
      ).toBe(true);
      expect(
        isSameLifeStageFamily('HIGH_ACTIVITY_ADULT', 'PUPPY_14_WEEKS_PLUS'),
      ).toBe(false);
    });
  });

  describe('propose_catalog_starter', () => {
    function makeCatalogWithVerifiedFoods() {
      const prisma: any = {
        ingredient: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ing-cod',
              name: '鳕鱼',
              type: 'FOOD',
              currentPricePerPurchaseUnit: 0.05,
              purchaseToBaseRatio: 1,
              nutritionFoodMappings: [
                {
                  isPrimary: true,
                  nutritionFoodId: 'nf-cod',
                  nutritionFood: {
                    id: 'nf-cod',
                    name: '鳕鱼（生）',
                    status: 'VERIFIED',
                    preparationState: 'RAW',
                  },
                },
              ],
            },
            {
              id: 'ing-shiitake',
              name: '香菇',
              type: 'FOOD',
              currentPricePerPurchaseUnit: 0, // Tier-2: verified but missing purchase price
              purchaseToBaseRatio: 1,
              nutritionFoodMappings: [
                {
                  isPrimary: true,
                  nutritionFoodId: 'nf-shiitake',
                  nutritionFood: {
                    id: 'nf-shiitake',
                    name: '香菇（干）',
                    status: 'VERIFIED',
                    preparationState: 'RAW',
                  },
                },
              ],
            },
          ]),
        },
      };
      return new RecipeCatalogPort(prisma);
    }

    it('ROUTINE mode rejects non-empty constraints to prevent faking FEDIAF defaults as special constraints', async () => {
      const catalog = makeCatalogWithVerifiedFoods();
      const outcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '鳕鱼日常主食差异化组合',
          items: [
            {
              name: '鳕鱼',
              category11: '主蛋白',
              reason: '主蛋白低敏差异化',
            },
          ],
          plan: {
            summary: 'FEDIAF 通用标准',
            constraints: [
              {
                key: 'iodine',
                label: '碘',
                min: 0.25,
                max: null,
                unit: 'PER_1000_KCAL',
                source: 'FEDIAF 2025',
                basis: 'FEDIAF 默认推荐',
              },
            ],
            nonNutrient: [],
          },
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );

      expect(outcome.ok).toBe(false);
      expect(outcome.error?.message).toMatch(/ROUTINE|FEDIAF/);
    });

    it('ROUTINE mode verifies real FOOD + VERIFIED profiles, rejects unknown foods, and accepts Tier-2 unpriced foods with missingPurchasePrice=true (Review Focus #2)', async () => {
      const catalog = makeCatalogWithVerifiedFoods();

      // Unknown / unverified food must fail
      const badOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '包含不存在的食材',
          items: [
            {
              name: '虚构恐龙肉',
              category11: '主蛋白',
              reason: '测试拦截',
            },
          ],
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );
      expect(badOutcome.ok).toBe(false);

      // Tier-1 priced + Tier-2 unpriced VERIFIED foods both accepted
      const goodOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '鳕鱼香菇日常组合',
          taxonomySummary: ['主蛋白：鱼类/鳕鱼', '场景：日常主食'],
          overusedAvoided: [{ name: '胡萝卜', category: '根茎类蔬菜', usedCount: 12 }],
          items: [
            {
              name: '鳕鱼',
              category11: '主蛋白',
              reason: '低敏白肉鱼',
            },
            {
              name: '香菇',
              category11: '菌藻',
              reason: '菌藻低频补位',
            },
          ],
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );

      expect(goodOutcome.ok).toBe(true);
      const data = goodOutcome.data as any;
      expect(data.selection.catalogMode).toBe('ROUTINE');
      expect(data.plan).toBeNull();
      expect(data.selection.items).toEqual([
        expect.objectContaining({
          name: '鳕鱼',
          ingredientId: 'ing-cod',
          nutritionFoodId: 'nf-cod',
          missingPurchasePrice: false,
          dataStatus: 'AVAILABLE',
        }),
        expect.objectContaining({
          name: '香菇',
          ingredientId: 'ing-shiitake',
          nutritionFoodId: 'nf-shiitake',
          missingPurchasePrice: true,
          dataStatus: 'AVAILABLE',
        }),
      ]);
    });

    it('SPECIAL mode requires non-empty plan enforcing anti-NRC/AAFCO guard alongside verified FOOD items', async () => {
      const catalog = makeCatalogWithVerifiedFoods();

      const nrcOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'SPECIAL',
          summary: '低脂减重配方',
          plan: {
            summary: '低脂约束',
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 14,
                unit: 'PERCENT_DM',
                source: 'NRC 2006',
                basis: 'NRC default',
              },
            ],
            nonNutrient: [],
          },
          items: [{ name: '鳕鱼', category11: '主蛋白', reason: '低脂白肉鱼' }],
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );
      expect(nrcOutcome.ok).toBe(false);
      expect(nrcOutcome.error?.message).toContain('NRC');

      const validOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'SPECIAL',
          summary: '低脂减重配方',
          plan: {
            summary: '低脂管理加严方案',
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 14,
                unit: 'PERCENT_DM',
                source: 'SACN5',
                basis: '减重限脂',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
          items: [{ name: '鳕鱼', category11: '主蛋白', reason: '低脂白肉鱼' }],
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );
      expect(validOutcome.ok).toBe(true);
      const data = validOutcome.data as any;
      expect(data.selection.catalogMode).toBe('SPECIAL');
      expect(data.plan.constraints).toHaveLength(1);
    });
  });

  describe('confirmCatalogStarter', () => {
    function buildServiceForConfirm(sessionOverrides: Record<string, unknown>) {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set<string>();
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          seriesId: 'series-1',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [],
        }),
        invalidateNutritionReport: jest.fn(),
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'sess-1',
            designRecipeId: 'draft-1',
            phase: 'SELECT',
            status: 'WAITING_USER',
            updatedAt: new Date('2026-12-09T00:00:00Z'),
            plan: null,
            planConfirmedAt: null,
            selectionConfirmedAt: null,
            ...sessionOverrides,
          }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        designRecipe: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      service.invalidateDraftNutritionReport = jest.fn().mockResolvedValue(undefined);
      service.startOrQueue = jest.fn().mockResolvedValue(undefined);
      return service;
    }

    it('ROUTINE APPROVE confirms selection only (planConfirmedAt=null) and transitions to DESIGN/FOOD', async () => {
      const service = buildServiceForConfirm({
        selection: {
          catalogMode: 'ROUTINE',
          summary: '鳕鱼日常',
          items: [
            {
              kind: 'FOOD',
              name: '鳕鱼',
              ingredientId: 'ing-cod',
              nutritionFoodId: 'nf-cod',
              reason: '主蛋白',
              dataStatus: 'AVAILABLE',
            },
          ],
        },
      });

      const res = await service.confirmCatalogStarter(
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        'APPROVE',
      );

      expect(res).toEqual({ phase: 'DESIGN' });
      expect(
        service.prisma.recipeDesignAgentSession.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phase: 'DESIGN',
            designStage: 'FOOD',
            planConfirmedAt: null,
            selectionConfirmedAt: expect.any(Date),
          }),
        }),
      );
      expect(service.startOrQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          draftId: 'draft-1',
          silent: true,
        }),
      );
    });

    it('SPECIAL APPROVE atomically sets both planConfirmedAt and selectionConfirmedAt and transitions to DESIGN/FOOD', async () => {
      const service = buildServiceForConfirm({
        plan: {
          summary: '低脂方案',
          constraints: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 14,
              unit: 'PERCENT_DM',
              source: 'SACN5',
              basis: '减重',
              hard: true,
            },
          ],
          nonNutrient: [],
        },
        selection: {
          catalogMode: 'SPECIAL',
          summary: '低脂鳕鱼方案',
          items: [
            {
              kind: 'FOOD',
              name: '鳕鱼',
              ingredientId: 'ing-cod',
              nutritionFoodId: 'nf-cod',
              reason: '低脂主蛋白',
              dataStatus: 'AVAILABLE',
            },
          ],
        },
      });

      const res = await service.confirmCatalogStarter(
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        'APPROVE',
      );

      expect(res).toEqual({ phase: 'DESIGN' });
      expect(
        service.prisma.recipeDesignAgentSession.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phase: 'DESIGN',
            designStage: 'FOOD',
            planConfirmedAt: expect.any(Date),
            selectionConfirmedAt: expect.any(Date),
          }),
        }),
      );
      expect(service.startOrQueue).toHaveBeenCalled();
    });
  });

  describe('record_working_targets', () => {
    it('records workingTargets without altering formal plan or pausing, and merges with existing workingTargets (Review Focus #1)', async () => {
      const outcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 20,
              unit: 'PERCENT_DM',
              basis: '营养师指令：把脂肪降到 20% DM 以内',
            },
          ],
        },
        {
          port: {} as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          plan: null,
          hasConfirmedPlan: false,
          workingTargets: [],
        } as any,
      );

      expect(outcome.ok).toBe(true);
      expect((outcome.data as any).workingTargets).toEqual([
        expect.objectContaining({
          key: 'fat',
          max: 20,
          unit: 'PERCENT_DM',
          source: '营养师本次调整指定',
          hard: false,
        }),
      ]);
    });

    it('rejects with revise_plan guidance when conflicting with a confirmed formal plan hard constraint', async () => {
      const outcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 20,
              unit: 'PERCENT_DM',
              basis: '放宽脂肪到 20%',
            },
          ],
        },
        {
          port: {} as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          hasConfirmedPlan: true,
          plan: {
            summary: '低脂胰腺炎方案',
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 12,
                unit: 'PERCENT_DM',
                source: 'SACN5',
                basis: '临床低脂上限',
                hard: true,
              },
            ],
            nonNutrient: [],
          },
          workingTargets: [],
        } as any,
      );

      expect(outcome.ok).toBe(false);
      expect(outcome.error?.message).toContain('revise_plan');
    });
  });
});
