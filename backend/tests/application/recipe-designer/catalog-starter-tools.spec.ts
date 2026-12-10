import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  getLifeStageFamily,
  isSameLifeStageFamily,
} from '../../../src/domain/recipe-designer/series-stage-template';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeCatalogPort } from '../../../src/application/recipe-designer/agent/catalog-port';
import { RecipeDraftPort } from '../../../src/application/recipe-designer/agent/draft-port';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import { RecipeAgentController } from '../../../src/interfaces/controllers/recipe-agent.controller';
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

    it('rejects mismatched ingredientId vs nutritionFoodId and deduplicates duplicate ingredients', async () => {
      const catalog = makeCatalogWithVerifiedFoods();
      const mismatchOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '测试冲突 ID',
          items: [
            {
              name: '鳕鱼',
              ingredientId: 'ing-cod',
              nutritionFoodId: 'nf-shiitake',
              category11: '主蛋白',
              reason: '测试不匹配',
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
      expect(mismatchOutcome.ok).toBe(false);
      expect(mismatchOutcome.error?.code).toBe('INVALID_CATALOG_STARTER_ITEMS');

      const dedupOutcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '测试去重',
          items: [
            { name: '鳕鱼', category11: '主蛋白', reason: 'A' },
            { name: '鳕鱼', category11: '主蛋白', reason: 'B' },
          ],
        },
        {
          port: {} as any,
          catalog,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );
      expect(dedupOutcome.ok).toBe(true);
      expect((dedupOutcome.data as any).selection.items).toHaveLength(1);
    });

    it('allows two different ingredients sharing the same VERIFIED nutritionFood profile (e.g. 上海青 & 小白菜)', async () => {
      const prisma: any = {
        ingredient: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ing-xiaobaicai',
              name: '小白菜',
              type: 'FOOD',
              currentPricePerPurchaseUnit: 0.01,
              purchaseToBaseRatio: 1,
              nutritionFoodMappings: [
                {
                  isPrimary: true,
                  nutritionFoodId: 'nf-bokchoy',
                  nutritionFood: {
                    id: 'nf-bokchoy',
                    name: '小白菜（生）',
                    status: 'VERIFIED',
                    preparationState: 'RAW',
                  },
                },
              ],
            },
            {
              id: 'ing-shanghaiqing',
              name: '上海青',
              type: 'FOOD',
              currentPricePerPurchaseUnit: 0.01,
              purchaseToBaseRatio: 1,
              nutritionFoodMappings: [
                {
                  isPrimary: true,
                  nutritionFoodId: 'nf-bokchoy',
                  nutritionFood: {
                    id: 'nf-bokchoy',
                    name: '小白菜（生）',
                    status: 'VERIFIED',
                    preparationState: 'RAW',
                  },
                },
              ],
            },
          ]),
        },
      };
      const catalog = new RecipeCatalogPort(prisma);
      const outcome = await executeTool(
        'propose_catalog_starter',
        {
          catalogMode: 'ROUTINE',
          summary: '共享档案叶菜测试',
          items: [
            {
              name: '上海青',
              ingredientId: 'ing-shanghaiqing',
              nutritionFoodId: 'nf-bokchoy',
              category11: '抗炎抗氧化蔬果',
              reason: '共用小白菜档案',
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
      expect(outcome.ok).toBe(true);
      expect((outcome.data as any).selection.items[0]).toMatchObject({
        ingredientId: 'ing-shanghaiqing',
        nutritionFoodId: 'nf-bokchoy',
      });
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
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        designRecipe: {
          update: jest.fn().mockResolvedValue({}),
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
            plan: Prisma.DbNull,
            planConfirmedAt: null,
            planSourceDraftId: null,
            citationAudit: Prisma.DbNull,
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

    it('enforces all confirmCatalogStarter guards and selection validation', async () => {
      const baseRoutine = {
        catalogMode: 'ROUTINE',
        summary: '日常方案',
        items: [
          {
            kind: 'FOOD',
            name: '鳕鱼',
            ingredientId: 'ing-cod',
            nutritionFoodId: 'nf-cod',
            reason: '主蛋白',
            dataStatus: 'AVAILABLE',
          },
          {
            kind: 'FOOD',
            name: '南瓜',
            ingredientId: 'ing-pumpkin',
            nutritionFoodId: 'nf-pumpkin',
            reason: '蔬果',
            dataStatus: 'AVAILABLE',
          },
        ],
      };

      // 1. Rejects ORDER drafts
      const orderService = buildServiceForConfirm({ selection: baseRoutine });
      orderService.designer.getDraft.mockResolvedValueOnce({
        id: 'draft-1',
        series: { id: 'series-1', designMode: 'ORDER' },
      });
      await expect(
        orderService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 2. CONTINUE transitions status to WAITING_USER without advancing phase
      const continueService = buildServiceForConfirm({
        phase: 'SELECT',
        status: 'RUNNING',
        selection: baseRoutine,
      });
      await expect(
        continueService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'CONTINUE',
        ),
      ).resolves.toEqual({ phase: 'SELECT' });
      expect(continueService.prisma.recipeDesignAgentSession.updateMany).not.toHaveBeenCalled();

      // 3. Active RUNNING session throws ConflictException
      const runningService = buildServiceForConfirm({
        status: 'RUNNING',
        selection: baseRoutine,
      });
      runningService.active.add('draft-1');
      await expect(
        runningService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(ConflictException);

      // 4. Rejects non-SELECT phase
      const wrongPhaseService = buildServiceForConfirm({
        phase: 'PLAN',
        selection: baseRoutine,
      });
      await expect(
        wrongPhaseService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 5. Rejects unanswered ask
      const unansweredAskService = buildServiceForConfirm({
        selection: baseRoutine,
      });
      unansweredAskService.prisma.recipeDesignAgentMessage = {
        findMany: jest.fn().mockResolvedValue([
          { role: 'USER', toolName: null },
          { role: 'TOOL', toolName: 'ask' },
        ]),
      };
      await expect(
        unansweredAskService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 6. Rejects legacy propose_selection payloads without catalogMode
      const legacyService = buildServiceForConfirm({
        selection: {
          summary: '旧版选材',
          items: baseRoutine.items,
        },
      });
      await expect(
        legacyService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 7. Rejects SPECIAL without valid non-empty plan
      const missingPlanService = buildServiceForConfirm({
        selection: { ...baseRoutine, catalogMode: 'SPECIAL' },
        plan: { summary: '空', constraints: [], nonNutrient: [] },
      });
      await expect(
        missingPlanService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 8. Rejects empty itemNames and stale itemNames, filters valid subset
      const emptyFilterService = buildServiceForConfirm({ selection: baseRoutine });
      await expect(
        emptyFilterService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
          [],
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        emptyFilterService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
          ['不存在'],
        ),
      ).rejects.toThrow(ConflictException);

      await expect(
        emptyFilterService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
          ['鳕鱼'],
        ),
      ).resolves.toEqual({ phase: 'DESIGN' });
      expect(
        emptyFilterService.prisma.recipeDesignAgentSession.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            selection: expect.objectContaining({
              items: [expect.objectContaining({ name: '鳕鱼' })],
            }),
          }),
        }),
      );

      // 9. Rejects MISSING dataStatus items
      const missingDataService = buildServiceForConfirm({
        selection: {
          ...baseRoutine,
          items: [{ ...baseRoutine.items[0], dataStatus: 'MISSING' }],
        },
      });
      await expect(
        missingDataService.confirmCatalogStarter(
          'draft-1',
          { userId: 'staff-1', role: 'STAFF' },
          'APPROVE',
        ),
      ).rejects.toThrow(BadRequestException);

      // 10. Controller rejects malformed body fields
      const controller = new RecipeAgentController({} as any);
      await expect(
        controller.confirmCatalogStarter(
          'draft-1',
          { decision: 'APPROVE', itemNames: 'not-array' as any },
          { userId: 'staff-1', role: 'STAFF' } as any,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.confirmCatalogStarter(
          'draft-1',
          { decision: 'BAD' as any },
          { userId: 'staff-1', role: 'STAFF' } as any,
        ),
      ).rejects.toThrow(BadRequestException);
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

    it('merges distinct keys, supports replaceExisting=true, and rejects tightening or alias overlaps with formal plan constraints', async () => {
      const mergedOutcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 20,
              unit: 'PERCENT_DM',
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
          workingTargets: [
            {
              key: 'protein',
              label: '粗蛋白',
              min: 28,
              max: null,
              unit: 'PERCENT_DM',
              basis: '高蛋白',
              source: '营养师本次调整指定',
              hard: false,
            },
          ],
        } as any,
      );
      expect(mergedOutcome.ok).toBe(true);
      expect((mergedOutcome.data as any).workingTargets).toHaveLength(2);

      const replacedOutcome = await executeTool(
        'record_working_targets',
        {
          replaceExisting: true,
          targets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 18,
              unit: 'PERCENT_DM',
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
          workingTargets: [
            {
              key: 'protein',
              label: '粗蛋白',
              min: 28,
              max: null,
              unit: 'PERCENT_DM',
              basis: '高蛋白',
              source: '营养师本次调整指定',
              hard: false,
            },
          ],
        } as any,
      );
      expect(replacedOutcome.ok).toBe(true);
      expect((replacedOutcome.data as any).workingTargets).toHaveLength(1);
      expect((replacedOutcome.data as any).workingTargets[0].key).toBe('fat');

      // Tightening (14 -> 12) + alias key (crudeFat vs fat) + hard: false must all route to revise_plan
      const tightenOutcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'crudeFat',
              label: '粗脂肪',
              min: null,
              max: 12,
              unit: 'PERCENT_DM',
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
            summary: '控制脂肪方案',
            constraints: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 14,
                unit: 'PERCENT_DM',
                source: 'SACN5',
                basis: '控脂',
                hard: false,
              },
            ],
            nonNutrient: [],
          },
          workingTargets: [],
        } as any,
      );
      expect(tightenOutcome.ok).toBe(false);
      expect(tightenOutcome.error?.code).toBe('CONFLICTS_WITH_CONFIRMED_PLAN');
      expect(tightenOutcome.error?.message).toContain('revise_plan');
    });

    it('rejects PERCENT_DM with mg/ug/IU or trace mineral in record_working_targets and accepts PER_KG_DM', async () => {
      const badOutcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'zinc',
              label: '锌',
              min: 100,
              max: 200,
              unit: 'PERCENT_DM',
              nutrientUnit: 'mg',
              basis: '皮肤支持',
            },
          ],
        },
        {
          port: {} as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          hasConfirmedPlan: false,
          plan: null,
          workingTargets: [],
        } as any,
      );
      expect(badOutcome.ok).toBe(false);
      expect(badOutcome.error?.message).toMatch(/PER_KG_DM/);

      const goodOutcome = await executeTool(
        'record_working_targets',
        {
          targets: [
            {
              key: 'zinc',
              label: '锌',
              min: 100,
              max: 200,
              unit: 'PER_KG_DM',
              nutrientUnit: 'mg',
              basis: '皮肤支持',
            },
          ],
        },
        {
          port: {} as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          hasConfirmedPlan: false,
          plan: null,
          workingTargets: [],
        } as any,
      );
      expect(goodOutcome.ok).toBe(true);
      expect((goodOutcome.data as any).workingTargets[0]).toMatchObject({
        key: 'zinc',
        unit: 'PER_KG_DM',
        nutrientUnit: 'mg',
      });
    });
  });

  describe('workingTargets evaluation parity & getSession exposure', () => {
    it('merges plan + workingTargets in RecipeDraftPort.previewMacros and finish_food_stage', async () => {
      const assessNutritionItemsForAgent = jest.fn().mockResolvedValue({
        contentRevision: 2,
        totalWeightG: 500,
        assessment: {
          totalEnergyKcal: 800,
          totalDryMatterG: 150,
          macroMetrics: {
            crudeProtein: { total: 40, dryMatterPercent: 26.7 },
            fat: { total: 30, dryMatterPercent: 20 },
            carbohydrate: { total: 10, dryMatterPercent: 6.7 },
          },
          groupedEntries: [
            {
              nutrientKey: 'fat',
              label: '粗脂肪',
              category: 'MACROS',
              status: 'EXCESS',
              currentValue: 20,
              minValue: 5.5,
              maxValue: 16,
              unit: '% DM',
              overriddenByPlan: true,
              overrideSource: 'WORKING_TARGET',
            },
          ],
        },
      });
      const designer: any = {
        getDraftAssessmentTargets: jest.fn().mockResolvedValue([
          {
            nutrientKey: 'sodium',
            label: '钠',
            unit: 'g',
            expressionBasis: 'PER_1000_KCAL_ME',
            minValue: 0.25,
            maxValue: null,
          },
          {
            nutrientKey: 'fat',
            label: '粗脂肪',
            unit: 'g',
            expressionBasis: 'PER_100G_DRY_MATTER',
            minValue: 5.5,
            maxValue: null,
          },
        ]),
        assessNutritionItemsForAgent,
      };
      const port = new RecipeDraftPort(
        designer,
        { userId: 'staff-1' } as any,
        'draft-1',
      );
      const formalPlan = {
        summary: '低钠方案',
        constraints: [
          {
            key: 'sodium',
            label: '钠',
            min: null,
            max: 1.5,
            unit: 'PER_1000_KCAL',
            source: 'SACN5',
            basis: '限钠',
            hard: true,
          },
        ],
        nonNutrient: [],
      };
      const workingTargets = [
        {
          key: 'fat',
          label: '粗脂肪',
          min: null,
          max: 16,
          unit: 'PERCENT_DM',
          basis: '本次限脂',
          source: '营养师本次调整指定',
          hard: false,
        },
      ];

      const summary = await port.previewMacros(
        [{ nutritionFoodId: 'nf-cod', weightG: 500 }],
        formalPlan as any,
        workingTargets as any,
      );

      expect(assessNutritionItemsForAgent).toHaveBeenCalledWith(
        'draft-1',
        { userId: 'staff-1' },
        [{ nutritionFoodId: 'nf-cod', weightG: 500 }],
        expect.arrayContaining([
          expect.objectContaining({
            nutrientKey: 'sodium',
            overrideSource: 'PLAN',
            maxValue: 1.5,
          }),
          expect.objectContaining({
            nutrientKey: 'fat',
            overrideSource: 'WORKING_TARGET',
            maxValue: 16,
          }),
        ]),
      );
      expect(summary.macroTargets[0]).toMatchObject({
        key: 'fat',
        status: 'EXCESS',
        overrideSource: 'WORKING_TARGET',
      });

      // finish_food_stage must forward workingTargets and block if macro target fails
      (port as any).readDraft = jest.fn().mockResolvedValue({
        items: [
          {
            itemId: 'i1',
            name: '鳕鱼',
            type: 'FOOD',
            nutritionFoodId: 'nf-cod',
            weightG: 500,
          },
        ],
      });
      const stageOutcome = await executeTool(
        'finish_food_stage',
        {},
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          plan: formalPlan as any,
          workingTargets: workingTargets as any,
        },
      );
      expect(stageOutcome.ok).toBe(false);
      expect(stageOutcome.error?.code).toBe('MACROS_OUT_OF_RANGE');

      // edit_recipe(trackNutrients) must NOT force plan-only lastTargetOverrides when workingTargets exist
      (port as any).lastTargetOverrides = [{ nutrientKey: 'sodium', overrideSource: 'PLAN' }];
      (port as any).assess = jest.fn().mockResolvedValue({
        isCompliant: true,
        contentRevision: 3,
        totalEnergyKcal: 800,
        counts: { compliant: 10, deficient: 0, excess: 0, missingData: 0 },
        gaps: [],
      });
      (port as any).editRecipe = jest.fn().mockResolvedValue([{ ok: true, message: 'updated' }]);
      await executeTool(
        'edit_recipe',
        {
          ops: [{ op: 'set_weight', itemId: 'i1', weightG: 450 }],
          trackNutrients: ['fat'],
        },
        {
          port,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk: jest.fn(),
          plan: formalPlan as any,
          workingTargets: workingTargets as any,
          designStage: 'FOOD',
        },
      );
      expect((port as any).assess).toHaveBeenCalledWith(undefined);
    });

    it('exposes workingTargets in getSession() when present and returns [] when !session with inheritableSeriesPlan', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          contentRevision: 1,
          series: { id: 'series-1', designMode: 'CATALOG' },
        }),
      };
      service.findInheritableSeriesStagePlan = jest.fn().mockResolvedValue(null);
      service.canRevertRun = jest.fn().mockResolvedValue(false);
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'sess-1',
            phase: 'DESIGN',
            status: 'WAITING_USER',
            designStage: 'FOOD',
            plan: null,
            workingTargets: [
              {
                key: 'fat',
                label: '粗脂肪',
                min: null,
                max: 20,
                unit: 'PERCENT_DM',
                basis: '控脂',
                source: '营养师本次调整指定',
                hard: false,
              },
            ],
          }),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const withSession = await service.getSession('draft-1', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(withSession.workingTargets).toHaveLength(1);
      expect(withSession.workingTargets[0].key).toBe('fat');

      service.prisma.recipeDesignAgentSession.findFirst.mockResolvedValueOnce(null);
      service.findInheritableSeriesStagePlan.mockResolvedValueOnce({
        draftId: 'adult-1',
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        lifeStageLabel: '成年活跃犬',
        name: '鳕鱼成年',
        isRecommendedTemplate: true,
        confirmedAt: '2026-12-09T00:00:00Z',
        plan: { constraints: [], nonNutrient: [], summary: 's' },
      });
      const withoutSession = await service.getSession('draft-1', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(withoutSession.workingTargets).toEqual([]);
      expect(withoutSession.inheritableSeriesPlan?.sourceDraftId).toBe('adult-1');
    });
  });
});
