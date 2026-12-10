import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveCatalogInitialSessionState } from '../../../src/application/recipe-designer/agent/catalog-routing';
import {
  phaseSystemLine,
  toolsForPhase,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';
import { buildSessionStateMessages } from '../../../src/application/recipe-designer/agent/session-state';
import { flowSystemLine } from '../../../src/application/recipe-designer/agent/prompt';
import { RecipeCatalogPort } from '../../../src/application/recipe-designer/agent/catalog-port';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import * as deepseekChat from '../../../src/application/recipe-designer/deepseek-tools-chat';

const sampleSpecialPlan = {
  summary: '低脂减重控热量方案',
  rationale: '核心判断：限制粗脂肪上限。\n\n关键取舍：保留优质高蛋白。',
  constraints: [
    {
      key: 'fat',
      label: '粗脂肪',
      min: null,
      max: 14,
      unit: 'PERCENT_DM',
      source: 'SACN5',
      basis: '低脂减重控制',
      hard: true,
    },
  ],
  nonNutrient: [],
};

describe('Task 5: CATALOG 5-Scenario Routing, Cross-Family Gate & FOOD -> SUPPLEMENT Loop', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('resolveCatalogInitialSessionState (pure router · Scenarios 1-5)', () => {
    it('Scenario 1A & 1B: routes blank catalog series (with or without taxonomy) to PLAN instead of SELECT, exposing gap/taxonomy/routine tools without propose_catalog_starter', () => {
      const noTax = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-adult',
        currentLifeStage: 'HIGH_ACTIVITY_ADULT',
        currentDraftItemsCount: 0,
        siblingStages: [
          {
            draftId: 'draft-senior',
            name: '老年阶段',
            lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
            itemsCount: 0,
            confirmedPlan: null,
          },
        ],
        hasHealthNeedTaxonomy: false,
        hasAnyTaxonomy: false,
      });

      expect(noTax.scenario).toBe(1);
      expect(noTax.subScenario).toBe('1A_EMPTY_TAXONOMY');
      expect(noTax.phase).toBe('PLAN');
      expect(noTax.designStage).toBe('FOOD');
      expect(noTax.catalogMode).toBe('ROUTINE');
      expect(noTax.inheritedPlan).toBeNull();
      expect(noTax.crossFamilyPlanSource).toBeNull();

      const withTax = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-adult',
        currentLifeStage: 'HIGH_ACTIVITY_ADULT',
        currentDraftItemsCount: 0,
        siblingStages: [],
        hasHealthNeedTaxonomy: true,
        hasAnyTaxonomy: true,
      });

      expect(withTax.scenario).toBe(1);
      expect(withTax.subScenario).toBe('1B_HAS_TAXONOMY');
      expect(withTax.phase).toBe('PLAN');
      expect(withTax.catalogMode).toBe('SPECIAL');

      const planTools = toolsForPhase('PLAN', 'CATALOG', 'FOOD', {
        catalogScenario: 1,
      }).map((t) => t.function.name);
      expect(planTools).toContain('read_catalog_gap_analysis');
      expect(planTools).toContain('set_series_taxonomy');
      expect(planTools).toContain('start_routine_catalog_design');
      expect(planTools).toContain('academic_web_search');
      expect(planTools).toContain('academic_web_read');
      expect(planTools).toContain('read_catalog_ingredient_stats');
      expect(planTools).toContain('propose_plan');
      expect(planTools).toContain('kb_find');
      expect(planTools).not.toContain('propose_catalog_starter');
      expect(planTools).not.toContain('edit_recipe');
    });

    it('hard-excludes set_series_taxonomy and start_routine_catalog_design during Scenario 5 cross-family gate', () => {
      const names = toolsForPhase('PLAN', 'CATALOG', 'FOOD', {
        catalogScenario: 5,
      }).map((t) => t.function.name);
      expect(names).not.toContain('set_series_taxonomy');
      expect(names).not.toContain('start_routine_catalog_design');
      expect(names).toContain('propose_plan');
      expect(names).toContain('read_series_stages');
      expect(names).toContain('academic_web_search');
    });

    it('Scenario 2 (Review Focus #1): existing recipe with 16 items & no special plan skips PLAN/SELECT into DESIGN/FOOD with record_working_targets', () => {
      const decision = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-quinoa',
        currentLifeStage: 'HIGH_ACTIVITY_ADULT',
        currentDraftItemsCount: 16,
        siblingStages: [],
        hasHealthNeedTaxonomy: false,
      });

      expect(decision.scenario).toBe(2);
      expect(decision.phase).toBe('DESIGN');
      expect(decision.designStage).toBe('FOOD');
      expect(decision.inheritedPlan).toBeNull();

      const foodTools = toolsForPhase('DESIGN', 'CATALOG', 'FOOD').map(
        (t) => t.function.name,
      );
      expect(foodTools).toContain('edit_recipe');
      expect(foodTools).toContain('preview_macros');
      expect(foodTools).toContain('finish_food_stage');
      expect(foodTools).toContain('record_working_targets');
      expect(foodTools).toContain('read_catalog_ingredient_stats');
    });

    it('Scenario 3: same-family sibling (HIGH_ACTIVITY_ADULT -> LOW_ACTIVITY_ADULT_OR_SENIOR) auto-inherits confirmed special plan into DESIGN/FOOD', () => {
      const decision = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-senior',
        currentLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
        currentDraftItemsCount: 0,
        siblingStages: [
          {
            draftId: 'draft-adult',
            name: '成年低脂犬',
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            itemsCount: 12,
            confirmedPlan: sampleSpecialPlan,
            planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
          },
        ],
        hasHealthNeedTaxonomy: true,
      });

      expect(decision.scenario).toBe(3);
      expect(decision.phase).toBe('DESIGN');
      expect(decision.designStage).toBe('FOOD');
      expect(decision.catalogMode).toBe('SPECIAL');
      expect(decision.inheritedPlan).toEqual(
        expect.objectContaining({
          sourceDraftId: 'draft-adult',
          sourceStage: 'HIGH_ACTIVITY_ADULT',
          plan: sampleSpecialPlan,
        }),
      );
      expect(decision.crossFamilyPlanSource).toBeNull();
    });

    it('Scenario 4: cross-family routine sibling (HIGH_ACTIVITY_ADULT with items, no special plan -> blank PUPPY_14_WEEKS_PLUS) enters DESIGN/FOOD directly', () => {
      const decision = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-puppy',
        currentLifeStage: 'PUPPY_14_WEEKS_PLUS',
        currentDraftItemsCount: 0,
        siblingStages: [
          {
            draftId: 'draft-adult',
            name: '成年鸡肉日常',
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            itemsCount: 14,
            confirmedPlan: null,
            planConfirmedAt: null,
          },
        ],
        hasHealthNeedTaxonomy: false,
      });

      expect(decision.scenario).toBe(4);
      expect(decision.phase).toBe('DESIGN');
      expect(decision.designStage).toBe('FOOD');
      expect(decision.inheritedPlan).toBeNull();
      expect(decision.crossFamilyPlanSource).toBeNull();
    });

    it('Scenario 5 (Review Focus #5): cross-family special health-need gates PUPPY_14_WEEKS_PLUS at PLAN BOTH when blank (0 items) and when copied (16 items)', () => {
      const siblings = [
        {
          draftId: 'draft-adult',
          name: '成年低脂胰腺炎',
          lifeStage: 'HIGH_ACTIVITY_ADULT',
          itemsCount: 14,
          confirmedPlan: sampleSpecialPlan,
          planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
        },
      ];

      for (const itemsCount of [0, 16]) {
        const decision = resolveCatalogInitialSessionState({
          currentDraftId: 'draft-puppy',
          currentLifeStage: 'PUPPY_14_WEEKS_PLUS',
          currentDraftItemsCount: itemsCount,
          siblingStages: siblings,
          hasHealthNeedTaxonomy: true,
        });

        expect(decision.scenario).toBe(5);
        expect(decision.phase).toBe('PLAN');
        expect(decision.designStage).toBe('FOOD');
        expect(decision.inheritedPlan).toBeNull();
        expect(decision.crossFamilyPlanSource).toEqual(
          expect.objectContaining({
            draftId: 'draft-adult',
            stage: 'HIGH_ACTIVITY_ADULT',
            plan: sampleSpecialPlan,
          }),
        );
      }
    });

    it('Scenario 3 overrides Scenario 5 when a same-family growth/repro sibling already has a confirmed plan', () => {
      const puppyPlan = {
        ...sampleSpecialPlan,
        summary: '幼犬适配版低脂方案',
      };
      const decision = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-repro',
        currentLifeStage: 'REPRODUCTION',
        currentDraftItemsCount: 0,
        siblingStages: [
          {
            draftId: 'draft-adult',
            name: '成年低脂',
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            itemsCount: 14,
            confirmedPlan: sampleSpecialPlan,
            planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
          },
          {
            draftId: 'draft-puppy',
            name: '幼犬低脂',
            lifeStage: 'PUPPY_14_WEEKS_PLUS',
            itemsCount: 14,
            confirmedPlan: puppyPlan,
            planConfirmedAt: new Date('2026-12-08T12:00:00Z'),
          },
        ],
        hasHealthNeedTaxonomy: true,
      });

      expect(decision.scenario).toBe(3);
      expect(decision.phase).toBe('DESIGN');
      expect(decision.inheritedPlan?.sourceDraftId).toBe('draft-puppy');
      expect(decision.crossFamilyPlanSource).toBeNull();
    });
  });

  describe('RecipeAgentService.start() routing, cross-family inherit gate & session state', () => {
    function buildAgentServiceForRouting(options: {
      currentDraft: Record<string, any>;
      siblingDrafts: any[];
      siblingSessions: any[];
      hasHealthNeed?: boolean;
    }) {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.stopped = new Set();
      service.pendingStageStart = new Map();
      service.logger = { warn: jest.fn(), log: jest.fn() };
      service.designer = {
        getDraft: jest.fn().mockResolvedValue(options.currentDraft),
      };
      const createdSessions: any[] = [];
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue(options.siblingSessions),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            const row = { id: 'sess-new', ...data };
            createdSessions.push(row);
            return row;
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        designRecipe: {
          findMany: jest.fn().mockResolvedValue(options.siblingDrafts),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'series-1',
            businessStatus: 'DRAFT',
            releaseDraft: null,
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeSeriesTaxonomy: {
          findMany: jest.fn().mockResolvedValue(
            options.hasHealthNeed
              ? [
                  {
                    kindId: 'k-hn',
                    nodeId: 'n-hn',
                    node: {
                      id: 'n-hn',
                      name: '减重',
                      slug: 'weight-loss',
                      parent: null,
                      kind: { code: 'HEALTH_NEED', name: '健康需求' },
                    },
                  },
                ]
              : [],
          ),
        },
        recipeDesignAgentMessage: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'm1' }),
        },
      };
      service.prisma.designRecipe.updateMany = jest
        .fn()
        .mockResolvedValue({ count: 1 });
      service.createRunSnapshot = jest.fn().mockResolvedValue(undefined);
      service.appendMessage = jest.fn().mockResolvedValue(undefined);
      service.launch = jest.fn();
      return { service, createdSessions };
    }

    it('starts Scenario 2 existing routine CATALOG draft directly in DESIGN/FOOD without entering PLAN', async () => {
      const { service, createdSessions } = buildAgentServiceForRouting({
        currentDraft: {
          id: 'draft-quinoa',
          seriesId: 'series-1',
          seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
          fediafDogScenario: 'ADULT_MER_110',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: new Array(16).fill({ id: 'i', type: 'FOOD', weightG: 50 }),
        },
        siblingDrafts: [],
        siblingSessions: [],
      });

      await service.start({
        draftId: 'draft-quinoa',
        actor: { userId: 'staff-1', role: 'STAFF' },
        message: '1、把脂肪降到 20% DM 以内 2、把补剂调整好',
      });

      expect(createdSessions[0]).toMatchObject({
        phase: 'DESIGN',
        designStage: 'FOOD',
      });
      expect(createdSessions[0].planConfirmedAt ?? null).toBeNull();
      expect(service.launch).toHaveBeenCalledWith(
        'sess-new',
        'draft-quinoa',
        expect.anything(),
        expect.any(String),
        'CATALOG',
        'DESIGN',
        'FOOD',
        expect.objectContaining({ scenario: 2, phase: 'DESIGN' }),
      );
    });

    it('starts Scenario 3 same-family sibling directly in DESIGN/FOOD with inherited planConfirmedAt', async () => {
      const { service, createdSessions } = buildAgentServiceForRouting({
        currentDraft: {
          id: 'draft-senior',
          seriesId: 'series-1',
          seriesLifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR',
          fediafDogScenario: 'ADULT_MER_95',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [],
        },
        siblingDrafts: [
          {
            id: 'draft-adult',
            name: '成年阶段',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
            fediafDogScenario: 'ADULT_MER_110',
            updatedAt: new Date('2026-12-08T10:00:00Z'),
            items: [{ id: 'i1' }],
          },
        ],
        siblingSessions: [
          {
            designRecipeId: 'draft-adult',
            plan: sampleSpecialPlan,
            planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
          },
        ],
        hasHealthNeed: true,
      });

      await service.start({
        draftId: 'draft-senior',
        actor: { userId: 'staff-1', role: 'STAFF' },
        message: '适配低活动量成年犬/老年犬',
      });

      expect(createdSessions[0]).toMatchObject({
        phase: 'DESIGN',
        designStage: 'FOOD',
        planSourceDraftId: 'draft-adult',
        planConfirmedAt: expect.any(Date),
      });
      expect(service.prisma.designRecipe.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'draft-senior',
            nutritionReportRevision: { not: null },
          },
          data: { nutritionReportRevision: null },
        }),
      );
      expect(service.launch).toHaveBeenCalledWith(
        'sess-new',
        'draft-senior',
        expect.anything(),
        expect.any(String),
        'CATALOG',
        'DESIGN',
        'FOOD',
        expect.objectContaining({ scenario: 3, phase: 'DESIGN' }),
      );
    });

    it('starts Scenario 5 cross-family copied draft at PLAN (never silent auto-confirm) and blocks silent inheritSeriesPlan', async () => {
      const { service, createdSessions } = buildAgentServiceForRouting({
        currentDraft: {
          id: 'draft-puppy',
          seriesId: 'series-1',
          seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
          fediafDogScenario: 'LATE_GROWTH',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: new Array(16).fill({ id: 'i', type: 'FOOD', weightG: 50 }),
        },
        siblingDrafts: [
          {
            id: 'draft-adult',
            name: '成年阶段',
            seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
            fediafDogScenario: 'ADULT_MER_110',
            updatedAt: new Date('2026-12-08T10:00:00Z'),
            items: new Array(16).fill({ id: 'i' }),
          },
        ],
        siblingSessions: [
          {
            designRecipeId: 'draft-adult',
            plan: sampleSpecialPlan,
            planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
          },
        ],
        hasHealthNeed: true,
      });

      await service.start({
        draftId: 'draft-puppy',
        actor: { userId: 'staff-1', role: 'STAFF' },
        message: '已从成年阶段复制原料，请适配 14 周以上幼犬',
      });

      expect(createdSessions[0]).toMatchObject({
        phase: 'PLAN',
        designStage: 'FOOD',
      });
      expect(createdSessions[0].planConfirmedAt ?? null).toBeNull();
      expect(service.launch).toHaveBeenCalledWith(
        'sess-new',
        'draft-puppy',
        expect.anything(),
        expect.any(String),
        'CATALOG',
        'PLAN',
        'FOOD',
        expect.objectContaining({ scenario: 5, phase: 'PLAN' }),
      );

      // getSession() exposes crossFamilyPlanNotice & requiresReconfirmation
      const sessionView = await service.getSession('draft-puppy', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(sessionView.crossFamilyPlanNotice).toEqual(
        expect.objectContaining({
          sourceDraftId: 'draft-adult',
          sourceStage: 'HIGH_ACTIVITY_ADULT',
        }),
      );
      expect(sessionView.inheritableSeriesPlan?.requiresReconfirmation).toBe(
        true,
      );

      // Even if caller calls inheritSeriesPlan(..., confirm = true), cross-family gate prevents silent auto-confirm!
      service.active.delete('draft-puppy');
      service.invalidateDraftNutritionReport = jest.fn().mockResolvedValue(undefined);
      const inheritResult = await service.inheritSeriesPlan(
        'draft-puppy',
        'draft-adult',
        { userId: 'staff-1', role: 'STAFF' },
        true,
      );
      expect(inheritResult.phase).toBe('PLAN');
      expect(service.prisma.recipeDesignAgentSession.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phase: 'PLAN',
            planConfirmedAt: null,
          }),
        }),
      );
    });

    it('injects workingTargets into buildSessionStateMessages for DESIGN prompt context', () => {
      const msgs = buildSessionStateMessages(
        {
          plan: null,
          planConfirmedAt: null,
          selection: null,
          selectionConfirmedAt: null,
          workingTargets: [
            {
              key: 'fat',
              label: '粗脂肪',
              min: null,
              max: 20,
              unit: 'PERCENT_DM',
              basis: '口头降低脂肪',
              source: '营养师本次调整指定',
              hard: false,
            },
          ],
          designStage: 'FOOD',
        },
        { flow: 'CATALOG', phase: 'DESIGN', designStage: 'FOOD' },
      );

      const joined = msgs.map((m) => m.content).join('\n');
      expect(joined).toContain('本次调整目标');
      expect(joined).toContain('粗脂肪');
      expect(joined).toContain('不写入 C 端报告');
    });
  });

  describe('Single-run FOOD -> SUPPLEMENT closure in CATALOG mode', () => {
    it('switches tools from FOOD to SUPPLEMENT mid-run when finish_food_stage succeeds and closes with assess + finish in the same run', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set(['draft-1']);
      service.stopped = new Set();
      service.logger = { warn: jest.fn(), log: jest.fn() };
      service.providerConfig = {
        getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
          baseUrl: 'https://mock',
          model: 'deepseek-chat',
          apiKey: 'sk-test',
          requestTimeoutMs: 5000,
        }),
      };
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          name: '藜麦南瓜生蚝鸡腿牛肉',
          fediafDogScenario: 'ADULT_MER_110',
          contentRevision: 5,
          seriesId: 'series-1',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [
            {
              id: 'item-chicken',
              name: '鸡腿肉',
              type: 'FOOD',
              weightG: 300,
              nutritionFoodId: 'nf-chicken',
              supplementTargets: [],
            },
            {
              id: 'item-bone',
              name: '碳酸钙',
              type: 'SUPPLEMENT',
              weightG: 4,
              nutritionFoodId: 'nf-ca',
              supplementTargets: [{ fieldPath: 'minerals.calcium' }],
            },
          ],
          latestAssessment: null,
        }),
        getAgentDesignContext: jest.fn().mockResolvedValue({
          mode: 'CATALOG',
          series: { id: 'series-1', name: '藜麦鸡腿系列' },
          fediafDogScenario: 'ADULT_MER_110',
          counts: {
            medicalRecords: 0,
            checkupRecords: 0,
            allergyRecords: 0,
            allergyReports: 0,
            weightRecords: 0,
            attachments: 0,
            images: 0,
          },
          attachments: [],
          missing: [],
          lastConfirmedOrderPlan: null,
        }),
        assessNutritionItemsForAgent: jest.fn().mockResolvedValue({
          contentRevision: 5,
          totalWeightG: 300,
          assessment: {
            totalEnergyKcal: 600,
            totalDryMatterG: 100,
            macroMetrics: {
              crudeProtein: { total: 35, dryMatterPercent: 35 },
              fat: { total: 18, dryMatterPercent: 18 },
              carbohydrate: { total: 20, dryMatterPercent: 20 },
            },
            groupedEntries: [
              {
                nutrientKey: 'fat',
                label: '粗脂肪',
                category: 'MACROS',
                status: 'COMPLIANT',
                currentValue: 18,
                minValue: 5.5,
                maxValue: 20,
                unit: '% DM',
              },
            ],
          },
        }),
        getDraftAssessmentTargets: jest.fn().mockResolvedValue([
          {
            nutrientKey: 'fat',
            label: '粗脂肪',
            unit: 'g',
            expressionBasis: 'PER_100G_DRY_MATTER',
            minValue: 5.5,
            maxValue: null,
          },
        ]),
        updateDraftItem: jest.fn().mockResolvedValue({}),
        assessNutritionItemsForAgent: jest.fn().mockResolvedValue({
          contentRevision: 1,
          totalWeightG: 300,
          assessment: {
            totalEnergyKcal: 500,
            totalDryMatterG: 90,
            macroMetrics: {
              crudeProtein: { total: 35, dryMatterPercent: 35 },
              fat: { total: 18, dryMatterPercent: 18 },
              fiber: { total: 3, dryMatterPercent: 3 },
              carbohydrate: { total: 20, dryMatterPercent: 20 },
            },
            groupedEntries: [],
          },
        }),
        getDraftAssessmentTargets: jest.fn().mockResolvedValue([]),
        assessDraftForAgent: jest.fn().mockResolvedValue({
          contentRevision: 6,
          allergenWarnings: [],
          assessment: {
            isCompliant: true,
            totalEnergyKcal: 600,
            summary: { compliantCount: 30, deficientCount: 0, excessCount: 0, missingDataCount: 0 },
            groupedEntries: [],
          },
        }),
        getDraftLaunchReadiness: jest.fn().mockResolvedValue({
          canPublish: true,
          blockers: [],
          warnings: [],
        }),
      };

      const sessionRow: any = {
        id: 'sess-1',
        status: 'RUNNING',
        phase: 'DESIGN',
        designStage: 'FOOD',
        plan: null,
        planConfirmedAt: null,
        selection: null,
        selectionConfirmedAt: null,
        supplementProposal: null,
        workingTargets: [],
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue(sessionRow),
          update: jest.fn().mockImplementation(async ({ data }: any) => {
            Object.assign(sessionRow, data);
            return sessionRow;
          }),
        },
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({ seriesId: 'series-1' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'm-1' }),
        },
        recipeDesignAgentToolCall: {
          create: jest.fn().mockResolvedValue({ id: 'tc-1' }),
        },
      };

      const seenToolsPerCall: string[][] = [];
      const callSpy = jest
        .spyOn(deepseekChat, 'callDeepSeekTools')
        .mockImplementation(async (input: any) => {
          seenToolsPerCall.push(input.tools.map((t: any) => t.function.name));
          const step = seenToolsPerCall.length;
          if (step === 1) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'c1',
                  type: 'function',
                  function: { name: 'read_design_context', arguments: '{}' },
                },
              ],
            } as any;
          }
          if (step === 2) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'c2',
                  type: 'function',
                  function: {
                    name: 'record_working_targets',
                    arguments: JSON.stringify({
                      targets: [
                        {
                          key: 'fat',
                          label: '粗脂肪',
                          min: null,
                          max: 20,
                          unit: 'PERCENT_DM',
                        },
                      ],
                    }),
                  },
                },
              ],
            } as any;
          }
          if (step === 3) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'c3',
                  type: 'function',
                  function: { name: 'finish_food_stage', arguments: '{}' },
                },
              ],
            } as any;
          }
          if (step === 4) {
            return {
              content: '',
              toolCalls: [
                {
                  id: 'c4',
                  type: 'function',
                  function: { name: 'assess', arguments: '{}' },
                },
              ],
            } as any;
          }
          return {
            content: '',
            toolCalls: [
              {
                id: 'c5',
                type: 'function',
                function: {
                  name: 'finish',
                  arguments: JSON.stringify({
                    summary: '已控制粗脂肪 ≤ 20% DM 并完成补剂全项复核。',
                  }),
                },
              },
            ],
          } as any;
        });

      await service.run(
        'sess-1',
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        '1、把脂肪降到 20% DM 以内 2、把补剂调整好',
        'CATALOG',
        'DESIGN',
        'FOOD',
      );

      expect(callSpy).toHaveBeenCalledTimes(5);
      // Step 2 (FOOD) has FOOD tools including record_working_targets & finish_food_stage, no assess
      expect(seenToolsPerCall[1]).toContain('record_working_targets');
      expect(seenToolsPerCall[1]).toContain('finish_food_stage');
      expect(seenToolsPerCall[1]).not.toContain('assess');
      // After finish_food_stage succeeds at Step 3, Step 4 dynamically swaps to SUPPLEMENT tools!
      expect(seenToolsPerCall[3]).toContain('assess');
      expect(seenToolsPerCall[3]).toContain('finish');
      expect(seenToolsPerCall[3]).not.toContain('finish_food_stage');
      expect(sessionRow.workingTargets).toHaveLength(1);
      expect(sessionRow.status).toBe('COMPLETED');
    });

    it('stages pendingRevision & pauses WAITING_USER when CATALOG Scenario 2 DESIGN draft invokes revise_plan without prior plan, and cancelPlanRevision clears sentinel base', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set(['draft-1']);
      service.stopped = new Set();
      service.logger = { warn: jest.fn(), log: jest.fn() };
      service.providerConfig = {
        getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
          baseUrl: 'https://mock',
          model: 'deepseek-chat',
          apiKey: 'sk-test',
          requestTimeoutMs: 5000,
        }),
      };
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          name: '藜麦鸡腿',
          fediafDogScenario: 'ADULT_MER_110',
          contentRevision: 5,
          seriesId: 'series-1',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [
            {
              id: 'i1',
              name: '鸡腿肉',
              type: 'FOOD',
              weightG: 300,
              nutritionFoodId: 'nf-chicken',
              supplementTargets: [],
            },
          ],
        }),
        getAgentDesignContext: jest.fn().mockResolvedValue({
          mode: 'CATALOG',
          series: { id: 'series-1', name: '藜麦鸡腿' },
          counts: {
            medicalRecords: 0,
            checkupRecords: 0,
            allergyRecords: 0,
            allergyReports: 0,
            weightRecords: 0,
            attachments: 0,
            images: 0,
          },
          attachments: [],
          missing: [],
        }),
      };
      const sessionRow: any = {
        id: 'sess-1',
        phase: 'DESIGN',
        designStage: 'FOOD',
        status: 'RUNNING',
        plan: null,
        planConfirmedAt: null,
        selection: null,
        selectionConfirmedAt: null,
        supplementProposal: null,
        workingTargets: [],
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue(sessionRow),
          findFirst: jest.fn().mockResolvedValue(sessionRow),
          update: jest.fn().mockImplementation(async ({ data }: any) => {
            Object.assign(sessionRow, data);
            return sessionRow;
          }),
        },
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({ seriesId: 'series-1' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'm1' }),
        },
        recipeDesignAgentToolCall: {
          create: jest.fn().mockResolvedValue({ id: 'tc1' }),
        },
      };

      jest
        .spyOn(deepseekChat, 'callDeepSeekTools')
        .mockResolvedValueOnce({
          content: '',
          toolCalls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'read_design_context', arguments: '{}' },
            },
          ],
        } as any)
        .mockResolvedValueOnce({
          content: '',
          toolCalls: [
            {
              id: 'c2',
              type: 'function',
              function: {
                name: 'revise_plan',
                arguments: JSON.stringify({
                  summary: '正式低脂减重配方',
                  rationale: '核心判断：低脂控制。\n\n关键取舍：维持高蛋白。',
                  constraints: [
                    {
                      key: 'fat',
                      label: '粗脂肪',
                      min: null,
                      max: 14,
                      unit: 'PERCENT_DM',
                      source: 'SACN5',
                      basis: '减重限脂',
                      establishmentBasis: '营养师在本单对话中明确指定正式改版为低脂功能配方',
                      conclusionBasis: '将粗脂肪上限定为 14% DM',
                      hard: true,
                    },
                  ],
                  nonNutrient: [],
                }),
              },
            },
          ],
        } as any);

      await service.run(
        'sess-1',
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        '请将本款升级为正式低脂减重功能食谱（脂肪 ≤ 14% DM）',
        'CATALOG',
        'DESIGN',
        'FOOD',
      );

      expect(sessionRow.status).toBe('WAITING_USER');
      expect(sessionRow.planConfirmedAt).toBeNull();
      expect(sessionRow.plan.constraints).toEqual([]);
      expect(sessionRow.plan.pendingRevision?.constraints).toHaveLength(1);

      // While pendingRevision awaits confirmation:
      // 1) getSession() hides the empty sentinel session.plan so RecipeAgentDrawer won't show a duplicate card;
      // 2) confirmStage('PLAN', 'APPROVE') rejects accidental confirmation over sentinel base;
      // 3) buildSessionStateMessages injects pendingRevision even though planConfirmedAt is null.
      service.active.delete('draft-1');
      service.canRevertRun = jest.fn().mockResolvedValue(false);
      service.prisma.recipeSeries = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'series-1',
          businessStatus: 'DRAFT',
          releaseDraft: null,
        }),
      };
      service.prisma.recipeSeriesTaxonomy = {
        findMany: jest.fn().mockResolvedValue([]),
      };
      const pendingView = await service.getSession('draft-1', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(pendingView.session.plan).toBeNull();
      expect(pendingView.pendingPlanRevision?.constraints).toHaveLength(1);
      expect(pendingView.catalogMode).toBe('ROUTINE');

      await expect(
        service.confirmPlan('draft-1', { userId: 'staff-1', role: 'STAFF' }, 'APPROVE'),
      ).rejects.toThrow(BadRequestException);

      const stateMsgs = buildSessionStateMessages(
        {
          plan: sessionRow.plan,
          planConfirmedAt: sessionRow.planConfirmedAt,
          selection: null,
          selectionConfirmedAt: null,
          designStage: 'FOOD',
        },
        { flow: 'CATALOG', phase: 'DESIGN', designStage: 'FOOD' },
      );
      const stateCombined = stateMsgs.map((m) => m.content).join('\n');
      expect(stateCombined).toContain('方案修订草案');
      expect(stateCombined).toContain('14');
      expect(stateCombined).not.toContain('当前待确认营养方案（JSON，上次提交，尚未确认）');

      // Canceling pending revision on a sentinel routine base resets session.plan cleanly to Prisma.DbNull
      await service.cancelPlanRevision('draft-1', { userId: 'staff-1', role: 'STAFF' });
      expect(sessionRow.plan).toBe(Prisma.DbNull);

      // Confirming a staged revision updates plan, sets planConfirmedAt, and flips catalogMode to SPECIAL
      sessionRow.plan = {
        summary: '常规通用（FEDIAF 通用标准）',
        constraints: [],
        nonNutrient: [],
        pendingRevision: {
          summary: '正式低脂减重配方',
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
      };
      sessionRow.planConfirmedAt = null;
      service.startOrQueue = jest.fn().mockResolvedValue(undefined);
      await service.confirmPlanRevision('draft-1', { userId: 'staff-1', role: 'STAFF' });
      expect(sessionRow.planConfirmedAt).toBeInstanceOf(Date);
      expect(sessionRow.plan.constraints).toHaveLength(1);
      const confirmedView = await service.getSession('draft-1', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(confirmedView.catalogMode).toBe('SPECIAL');
      expect(confirmedView.pendingPlanRevision).toBeNull();
    });
  });

  describe('Edge cases & security guards (malformed plans, null lifeStage, archived/downgraded siblings, mode override)', () => {
    it('normalizes malformed cross-family plan missing constraints array without crashing getSession() and treats null lifeStage as cross-family', async () => {
      const decision = resolveCatalogInitialSessionState({
        currentDraftId: 'draft-unknown',
        currentLifeStage: null,
        currentDraftItemsCount: 0,
        siblingStages: [
          {
            draftId: 'draft-adult',
            name: '成年低敏',
            lifeStage: 'HIGH_ACTIVITY_ADULT',
            itemsCount: 10,
            confirmedPlan: {
              summary: '单一动物蛋白',
              rationale: '单一蛋白防敏',
              nonNutrient: [
                { key: 'proteinSource', label: '单一蛋白', value: '仅鱼类', hard: true },
              ],
            } as any,
            planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
          },
        ],
        hasHealthNeedTaxonomy: true,
      });

      expect(decision.scenario).toBe(5);
      expect(decision.phase).toBe('PLAN');
      expect(decision.crossFamilyPlanSource?.plan.constraints).toEqual([]);

      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.stopped = new Set();
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-unknown',
          seriesLifeStage: null,
          fediafDogScenario: null,
          contentRevision: 1,
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [],
        }),
      };
      service.canRevertRun = jest.fn().mockResolvedValue(false);
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([
            {
              designRecipeId: 'draft-adult',
              plan: {
                summary: '单一动物蛋白',
                nonNutrient: [{ key: 'p', label: '单一蛋白', value: '鱼', hard: true }],
              },
              planConfirmedAt: new Date('2026-12-08T10:00:00Z'),
            },
          ]),
        },
        designRecipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'draft-adult',
              name: '成年低敏',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              updatedAt: new Date(),
              items: [{ id: 'i1' }],
            },
          ]),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'series-1',
            businessStatus: 'DRAFT',
            releaseDraft: null,
          }),
        },
        recipeSeriesTaxonomy: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const view = await service.getSession('draft-unknown', {
        userId: 'staff-1',
        role: 'STAFF',
      });
      expect(view.crossFamilyPlanNotice?.constraintCount).toBe(0);
      expect(view.inheritableSeriesPlan?.requiresReconfirmation).toBe(true);
      expect(view.inheritableSeriesPlan?.constraintCount).toBe(0);
    });

    it('takes latest sibling session only so downgraded planConfirmedAt=null masks stale confirmed session, and excludes ARCHIVED drafts', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.prisma = {
        designRecipe: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'draft-adult',
              name: '成年阶段',
              seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
              fediafDogScenario: 'ADULT_MER_110',
              items: [{ id: 'i1' }],
            },
          ]),
        },
        recipeDesignAgentSession: {
          // Ordered desc: latest session has planConfirmedAt=null (downgraded to ROUTINE); older session had confirmed plan
          findMany: jest.fn().mockResolvedValue([
            {
              designRecipeId: 'draft-adult',
              plan: null,
              planConfirmedAt: null,
            },
            {
              designRecipeId: 'draft-adult',
              plan: sampleSpecialPlan,
              planConfirmedAt: new Date('2026-12-07T00:00:00Z'),
            },
          ]),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'series-1',
            businessStatus: 'DRAFT',
            releaseDraft: null,
          }),
        },
        recipeSeriesTaxonomy: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };

      const ctx = await service.resolveCatalogContextForDraft({
        id: 'draft-puppy',
        seriesLifeStage: 'PUPPY_14_WEEKS_PLUS',
        series: { id: 'series-1', designMode: 'CATALOG' },
        items: [],
      });
      expect(service.prisma.designRecipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { not: 'ARCHIVED' },
          }),
        }),
      );
      // Since latest sibling session has planConfirmedAt=null, Scenario 4 ROUTINE applies (NOT stale Scenario 5!)
      expect(ctx.routing?.scenario).toBe(4);
      expect(ctx.routing?.phase).toBe('DESIGN');

      const inheritable = await service.findInheritableSeriesStagePlan({
        seriesId: 'series-1',
        excludeDraftId: 'draft-puppy',
        currentLifeStage: 'PUPPY_14_WEEKS_PLUS',
      });
      expect(inheritable).toBeNull();
    });

    it('preserves manual selection.catalogMode override in buildMessages on resumed SELECT turns', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.prisma = {
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue({
            plan: null,
            planConfirmedAt: null,
            selection: {
              catalogMode: 'ROUTINE',
              summary: '营养师改为常规 FEDIAF',
              items: [{ name: '鳕鱼' }],
            },
            selectionConfirmedAt: null,
            supplementProposal: null,
            workingTargets: [],
            designStage: 'FOOD',
          }),
        },
      };

      const msgs = await service.buildMessages(
        'sess-1',
        '把紫甘蓝换成芦笋',
        'SELECT',
        'CATALOG',
        'FOOD',
        { catalogMode: 'SPECIAL' } as any,
      );
      const joined = msgs.map((m: any) => m.content).join('\n');
      expect(joined).toContain('ROUTINE');
      expect(joined).not.toContain('当前产品线起手定位模式：SPECIAL');
    });

    it('ORDER blank draft start() still initializes in PLAN (never CATALOG SELECT)', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.stopped = new Set();
      service.pendingStageStart = new Map();
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'order-draft-1',
          series: { id: 'series-o1', designMode: 'ORDER' },
          items: [],
        }),
      };
      const createdSessions: any[] = [];
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            createdSessions.push(data);
            return { id: 'sess-o1', ...data };
          }),
        },
      };
      service.createRunSnapshot = jest.fn().mockResolvedValue(undefined);
      service.appendMessage = jest.fn().mockResolvedValue(undefined);
      service.launch = jest.fn();

      await service.start({
        draftId: 'order-draft-1',
        actor: { userId: 'staff-1', role: 'STAFF' },
        message: '给胰腺炎狗狗配一份低脂食谱',
      });

      expect(createdSessions[0].phase).toBe('PLAN');
      expect(service.launch).toHaveBeenCalledWith(
        'sess-o1',
        'order-draft-1',
        expect.anything(),
        expect.any(String),
        'ORDER',
        'PLAN',
        'FOOD',
        null,
      );
    });
  });

  describe('Task 6: read_catalog_gap_analysis, set_series_taxonomy, start_routine_catalog_design & 0-constraint propose_plan', () => {
    it('readCatalogGapAnalysis aggregates 4 active dimensions, zero-published leaves with definition, and empty cross-pairs', async () => {
      const taxonomyService = {
        getPanorama: jest.fn().mockResolvedValue({
          kinds: [
            {
              id: 'k-mp',
              code: 'MAIN_PROTEIN',
              name: '主蛋白',
              sort: 1,
              totalLeafCount: 2,
              coveredLeafCount: 1,
              nodes: [
                { id: 'mp-duck', parentId: null, name: '鸭肉', definition: '凉性低敏禽肉', sort: 1, isLeaf: true, publishedCount: 1, draftCount: 0 },
                { id: 'mp-venison', parentId: null, name: '鹿肉', definition: '新奇红肉', sort: 2, isLeaf: true, publishedCount: 0, draftCount: 1 },
              ],
            },
            {
              id: 'k-hn',
              code: 'HEALTH_NEED',
              name: '健康需求',
              sort: 2,
              totalLeafCount: 2,
              coveredLeafCount: 1,
              nodes: [
                { id: 'hn-parent', parentId: null, name: '皮肤毛发', definition: '', sort: 1, isLeaf: false, publishedCount: 1, draftCount: 0 },
                { id: 'hn-tear', parentId: 'hn-parent', name: '泪痕/红胡子', definition: '毛发氧化友好，卟啉分泌友好', sort: 2, isLeaf: true, publishedCount: 0, draftCount: 0 },
                { id: 'hn-wt', parentId: null, name: '肥胖减重', definition: '低脂高饱腹', sort: 3, isLeaf: true, publishedCount: 1, draftCount: 0 },
              ],
            },
            {
              id: 'k-sc',
              code: 'SCENARIO',
              name: '场景',
              sort: 3,
              totalLeafCount: 1,
              coveredLeafCount: 1,
              nodes: [
                { id: 'sc-daily', parentId: null, name: '日常主食', definition: '日常全价维持', sort: 1, isLeaf: true, publishedCount: 1, draftCount: 0 },
              ],
            },
            {
              id: 'k-sn',
              code: 'SEASON',
              name: '季节',
              sort: 4,
              totalLeafCount: 1,
              coveredLeafCount: 0,
              nodes: [
                { id: 'sn-all', parentId: null, name: '四季通用', definition: '全年适口稳定', sort: 1, isLeaf: true, publishedCount: 0, draftCount: 0 },
              ],
            },
            {
              id: 'k-retired',
              code: 'CRAFT',
              name: '工艺',
              sort: 99,
              totalLeafCount: 1,
              coveredLeafCount: 0,
              nodes: [
                { id: 'c-1', parentId: null, name: '低温慢煮', definition: '', sort: 1, isLeaf: true, publishedCount: 0, draftCount: 0 },
              ],
            },
          ],
          summary: {
            publishedSeriesTotal: 1,
            draftSeriesTotal: 1,
            unclassifiedPublishedCount: 0,
            unclassifiedDraftCount: 0,
          },
          series: [
            {
              seriesId: 's-pub',
              name: '鸭肉减重',
              businessStatus: 'PUBLIC',
              nodeIdsByKind: { MAIN_PROTEIN: 'mp-duck', HEALTH_NEED: 'hn-wt', SCENARIO: 'sc-daily' },
              mainProteins: ['鸭肉'],
              mainCarbs: ['藜麦'],
              hasDraftTaxonomy: false,
            },
          ],
        }),
        replaceSeriesLinks: jest.fn(),
      };

      const port = new RecipeCatalogPort({} as any, taxonomyService as any);
      const outcome = await executeTool(
        'read_catalog_gap_analysis',
        {},
        {
          port: { designMode: 'CATALOG' } as any,
          catalog: port,
          knowledge: {} as any,
          onAsk: jest.fn(),
        },
      );

      expect(outcome.ok).toBe(true);
      const data = outcome.data as any;
      expect(data.dimensions.map((d: any) => d.code)).toEqual([
        'MAIN_PROTEIN',
        'HEALTH_NEED',
        'SCENARIO',
        'SEASON',
      ]);
      expect(data.zeroPublishedLeaves).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'hn-tear',
            path: '皮肤毛发 / 泪痕/红胡子',
            definition: '毛发氧化友好，卟啉分泌友好',
          }),
          expect.objectContaining({
            id: 'mp-venison',
            draftCount: 1,
          }),
        ]),
      );
      expect(data.emptyCrossPairs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            mainProteinId: 'mp-duck',
            targetNodeId: 'hn-tear',
          }),
        ]),
      );
    });

    it('set_series_taxonomy delegates to replaceSeriesLinks, returns refreshed shelfContext, and revertRun leaves series taxonomy untouched', async () => {
      const replaceSeriesLinks = jest.fn().mockResolvedValue(undefined);
      const taxonomyService = {
        getPanorama: jest.fn(),
        replaceSeriesLinks,
      };
      const prismaMock: any = {
        recipeSeriesTaxonomy: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([
              {
                node: {
                  id: 'mp-duck',
                  name: '鸭肉',
                  definition: '凉性禽肉',
                  parent: null,
                  kind: { id: 'k-mp', code: 'MAIN_PROTEIN', name: '主蛋白' },
                },
              },
            ])
            .mockResolvedValueOnce([]),
        },
        recipeSeries: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'series-1',
            businessStatus: 'DRAFT',
            releaseDraft: null,
          }),
        },
      };
      const port = new RecipeCatalogPort(prismaMock, taxonomyService as any);
      const onTaxonomyChanged = jest.fn();
      const outcome = await executeTool(
        'set_series_taxonomy',
        { nodeIds: ['mp-duck'], reason: '按老板确认方向挂接主蛋白鸭肉' },
        {
          port: { designMode: 'CATALOG' } as any,
          catalog: port,
          knowledge: {} as any,
          seriesId: 'series-1',
          actorId: 'staff-1',
          onTaxonomyChanged,
          onAsk: jest.fn(),
        },
      );

      expect(outcome.ok).toBe(true);
      expect(replaceSeriesLinks).toHaveBeenCalledWith(
        'series-1',
        ['mp-duck'],
        'staff-1',
      );
      expect(onTaxonomyChanged).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ nodeId: 'mp-duck', definition: '凉性禽肉' }),
        ]),
      );

      // Verify revertRun ONLY restores draft snapshot and never calls replaceSeriesLinks
      const agent = Object.create(RecipeAgentService.prototype) as any;
      agent.taxonomyService = taxonomyService;
      agent.designer = {
        getDraft: jest.fn().mockResolvedValue({ id: 'draft-1', contentRevision: 5 }),
        restoreFromAgentSnapshot: jest.fn().mockResolvedValue({ contentRevision: 6 }),
      };
      agent.prisma = {
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sess-1',
            designRecipeId: 'draft-1',
            status: 'WAITING_USER',
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        recipeDesignAgentSnapshot: {
          findFirst: jest.fn().mockResolvedValue({
            snapshot: {
              runStartRevision: 4,
              runEndRevision: 5,
              draft: { id: 'draft-1', items: [] },
            },
          }),
        },
        recipeDesignAgentMessage: {
          count: jest.fn().mockResolvedValue(1),
          create: jest.fn().mockResolvedValue({ id: 'm-rev' }),
        },
      };
      await agent.revertRun('sess-1', { userId: 'staff-1', role: 'STAFF' });
      expect(replaceSeriesLinks).toHaveBeenCalledTimes(1);
    });

    it('rejects start_routine_catalog_design when HEALTH_NEED taxonomy is still linked', async () => {
      const outcome = await executeTool(
        'start_routine_catalog_design',
        { reason: '直接按常规配' },
        {
          port: { designMode: 'CATALOG' } as any,
          catalog: {
            getSeriesShelfContext: jest.fn().mockResolvedValue({
              hasHealthNeed: true,
              links: [{ kindCode: 'HEALTH_NEED', nodeId: 'hn-1', nodePath: '挑食' }],
              peersByNode: [],
            }),
          } as any,
          knowledge: {} as any,
          seriesId: 'series-1',
          onAsk: jest.fn(),
        },
      );
      expect(outcome.ok).toBe(false);
      expect(outcome.error?.code).toBe('HEALTH_NEED_REQUIRES_PLAN');
    });

    it('allows propose_plan with empty constraints[] + nonNutrient[] for zero-numeric functional needs (Review Focus #5)', async () => {
      const outcome = await executeTool(
        'propose_plan',
        {
          summary: '泪痕与红胡子护理常规方案（按 FEDIAF 通用标准）',
          rationale: '核心判断：减少外源致染色香料。\n\n关键取舍：维持全价常规营养标准。',
          constraints: [],
          nonNutrient: [
            {
              key: 'stainAvoidance',
              label: '减少致染色成分',
              value: '避开姜黄粉与甜菜色素等外源染色食材',
              sourceType: 'ACADEMIC_WEB',
              sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
              hard: true,
            },
          ],
        },
        {
          port: {
            designMode: 'CATALOG',
            getAssessmentTargets: jest.fn().mockResolvedValue([]),
          } as any,
          catalog: {} as any,
          knowledge: {} as any,
          verifiedAcademicUrls: new Set(['https://pubmed.ncbi.nlm.nih.gov/12345678/']),
          onAsk: jest.fn(),
        },
      );
      expect(outcome.ok).toBe(true);
      expect((outcome.data as any).constraints).toEqual([]);
      expect((outcome.data as any).nonNutrient).toHaveLength(1);
    });

    it('transitions PLAN -> DESIGN/FOOD inside the SAME run() loop when start_routine_catalog_design succeeds', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set(['draft-1']);
      service.stopped = new Set();
      service.logger = { warn: jest.fn(), log: jest.fn() };
      service.providerConfig = {
        getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
          baseUrl: 'https://mock',
          model: 'deepseek-chat',
          apiKey: 'sk-test',
          requestTimeoutMs: 5000,
        }),
      };
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          name: '空白日常系列',
          fediafDogScenario: 'ADULT_MER_110',
          contentRevision: 1,
          seriesId: 'series-1',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [{ id: 'i-1', name: '鸭胸肉', type: 'FOOD', weightG: 300, nutritionFoodId: 'nf-1', supplementTargets: [] }],
        }),
        getAgentDesignContext: jest.fn().mockResolvedValue({
          mode: 'CATALOG',
          series: { id: 'series-1', name: '鸭肉日常' },
          fediafDogScenario: 'ADULT_MER_110',
          counts: { medicalRecords: 0, checkupRecords: 0, allergyRecords: 0, allergyReports: 0, weightRecords: 0, attachments: 0, images: 0 },
          attachments: [],
          missing: [],
          lastConfirmedOrderPlan: null,
        }),
        updateDraftItem: jest.fn().mockResolvedValue({}),
        assessNutritionItemsForAgent: jest.fn().mockResolvedValue({
          contentRevision: 1,
          totalWeightG: 300,
          assessment: {
            totalEnergyKcal: 500,
            totalDryMatterG: 90,
            macroMetrics: {
              crudeProtein: { total: 35, dryMatterPercent: 35 },
              fat: { total: 18, dryMatterPercent: 18 },
              fiber: { total: 3, dryMatterPercent: 3 },
              carbohydrate: { total: 20, dryMatterPercent: 20 },
            },
            groupedEntries: [],
          },
        }),
        getDraftAssessmentTargets: jest.fn().mockResolvedValue([]),
        assessDraftForAgent: jest.fn().mockResolvedValue({
          contentRevision: 2,
          allergenWarnings: [],
          assessment: { isCompliant: true, summary: { compliantCount: 30, deficientCount: 0, excessCount: 0, missingDataCount: 0 }, groupedEntries: [] },
        }),
        getDraftLaunchReadiness: jest.fn().mockResolvedValue({ canPublish: true, blockers: [], warnings: [] }),
        invalidateNutritionReport: jest.fn(),
      };
      const sessionRow: any = {
        id: 'sess-1',
        status: 'RUNNING',
        phase: 'PLAN',
        designStage: 'FOOD',
        plan: null,
        planConfirmedAt: null,
        selection: null,
        selectionConfirmedAt: null,
        supplementProposal: null,
        workingTargets: [],
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findUnique: jest.fn().mockResolvedValue(sessionRow),
          update: jest.fn().mockImplementation(async ({ data }: any) => {
            Object.assign(sessionRow, data);
            return sessionRow;
          }),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'm-1' }),
        },
        designRecipe: {
          findUnique: jest.fn().mockResolvedValue({ seriesId: 'series-1' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        recipeSeriesTaxonomy: { findMany: jest.fn().mockResolvedValue([]) },
        recipeSeries: { findUnique: jest.fn().mockResolvedValue({ businessStatus: 'DRAFT', releaseDraft: null }) },
      };

      const seenToolsPerTurn: string[][] = [];
      let turn = 0;
      jest
        .spyOn(deepseekChat, 'callDeepSeekTools')
        .mockImplementation(async (req: any) => {
          turn += 1;
          seenToolsPerTurn.push((req.tools ?? []).map((t: any) => t.function.name));
          if (turn === 1) {
            return {
              content: '',
              toolCalls: [{ id: 'c1', type: 'function', function: { name: 'read_design_context', arguments: '{}' } }],
              usage: { promptTokens: 10, completionTokens: 5 },
            };
          }
          if (turn === 2) {
            return {
              content: '',
              toolCalls: [{ id: 'c2', type: 'function', function: { name: 'start_routine_catalog_design', arguments: '{"reason":"日常鸭肉主食无健康需求冲突"}' } }],
              usage: { promptTokens: 10, completionTokens: 5 },
            };
          }
          if (turn === 3) {
            expect(seenToolsPerTurn[2]).toContain('edit_recipe');
            expect(seenToolsPerTurn[2]).toContain('finish_food_stage');
            return {
              content: '',
              toolCalls: [{ id: 'c3', type: 'function', function: { name: 'finish_food_stage', arguments: '{"summary":"主食材宏量已达标"}' } }],
              usage: { promptTokens: 10, completionTokens: 5 },
            };
          }
          if (turn === 4) {
            expect(seenToolsPerTurn[3]).toContain('assess');
            expect(seenToolsPerTurn[3]).toContain('finish');
            return {
              content: '',
              toolCalls: [{ id: 'c4', type: 'function', function: { name: 'finish', arguments: '{"summary":"常规鸭肉主食已完成配比与补剂闭环"}' } }],
              usage: { promptTokens: 10, completionTokens: 5 },
            };
          }
          return { content: 'done', toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 } };
        });

      await service.run(
        'sess-1',
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        '做一款鸭肉日常主食',
        'CATALOG',
        'PLAN',
        'FOOD',
        {
          phase: 'PLAN',
          designStage: 'FOOD',
          scenario: 1,
          subScenario: '1B_HAS_TAXONOMY',
          catalogMode: 'ROUTINE',
          inheritedPlan: null,
          crossFamilyPlanSource: null,
          reason: 'routine',
        },
      );

      expect(turn).toBe(4);
      expect(seenToolsPerTurn[1]).toContain('start_routine_catalog_design');
      expect(seenToolsPerTurn[2]).toContain('edit_recipe');
      expect(seenToolsPerTurn[3]).toContain('assess');
      expect(sessionRow.phase).toBe('DESIGN');
      expect(sessionRow.status).toBe('COMPLETED');
    });

    it('confirmPlan in CATALOG PLAN mode transitions to DESIGN/FOOD and prompts continuous FOOD -> SUPPLEMENT -> finish pass', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.active = new Set();
      service.designer = {
        getDraft: jest.fn().mockResolvedValue({
          id: 'draft-1',
          seriesId: 'series-1',
          series: { id: 'series-1', designMode: 'CATALOG' },
          items: [],
        }),
      };
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'sess-1',
            phase: 'PLAN',
            status: 'WAITING_USER',
            plan: { summary: '低敏方案', constraints: [], nonNutrient: [] },
            planConfirmedAt: null,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      service.invalidateDraftNutritionReport = jest.fn().mockResolvedValue(undefined);
      service.recordUserActionMessage = jest.fn().mockResolvedValue(undefined);
      service.startOrQueue = jest.fn().mockResolvedValue(undefined);

      const res = await service.confirmPlan(
        'draft-1',
        { userId: 'staff-1', role: 'STAFF' },
        'APPROVE',
      );

      expect(res).toEqual({ phase: 'DESIGN' });
      expect(service.startOrQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          draftId: 'draft-1',
          silent: true,
          message: expect.stringMatching(/read_catalog_ingredient_stats.*finish_food_stage.*solve_supplements.*finish/s),
        }),
      );
    });

    it('executeTool deterministically blocks set_series_taxonomy and start_routine_catalog_design when catalogScenario === 5', async () => {
      const taxOutcome = await executeTool(
        'set_series_taxonomy',
        { nodeIds: ['mp-duck'], reason: '绕过门禁测试' },
        {
          port: { designMode: 'CATALOG' } as any,
          catalog: { setSeriesTaxonomy: jest.fn() } as any,
          knowledge: {} as any,
          seriesId: 'series-1',
          catalogScenario: 5,
          onAsk: jest.fn(),
        },
      );
      expect(taxOutcome.ok).toBe(false);
      expect(taxOutcome.error?.code).toBe('SCENARIO5_CROSS_FAMILY_BLOCKED');

      const routineOutcome = await executeTool(
        'start_routine_catalog_design',
        { reason: '绕过门禁测试' },
        {
          port: { designMode: 'CATALOG' } as any,
          catalog: { getSeriesShelfContext: jest.fn() } as any,
          knowledge: {} as any,
          seriesId: 'series-1',
          catalogScenario: 5,
          onAsk: jest.fn(),
        },
      );
      expect(routineOutcome.ok).toBe(false);
      expect(routineOutcome.error?.code).toBe('SCENARIO5_CROSS_FAMILY_BLOCKED');
    });
  });

  describe('ORDER regression guard', () => {
    it('ORDER blank draft starts at PLAN and never sees catalog skills or catalog starter/working target tools', async () => {
      const orderSelect = toolsForPhase('SELECT', 'ORDER').map(
        (t) => t.function.name,
      );
      expect(orderSelect).toContain('propose_selection');
      expect(orderSelect).not.toContain('propose_catalog_starter');
      expect(orderSelect).not.toContain('record_working_targets');
      expect(orderSelect).not.toContain('read_catalog_ingredient_stats');

      const orderFood = toolsForPhase('DESIGN', 'ORDER', 'FOOD').map(
        (t) => t.function.name,
      );
      expect(orderFood).not.toContain('propose_catalog_starter');
      expect(orderFood).not.toContain('record_working_targets');
      expect(orderFood).not.toContain('read_catalog_ingredient_stats');

      expect(loadSkillsForPhase('SELECT', 'ORDER')).toContain(
        'recipe-selection',
      );
      expect(loadSkillsForPhase('SELECT', 'ORDER')).not.toContain(
        'recipe-catalog-starter',
      );
      expect(phaseSystemLine('DESIGN', 'ORDER', 'FOOD')).toContain(
        'read_dog_recipe_history',
      );
    });
  });

  describe('Audit fixes: post-ask CATALOG prompt routing & legacy copy cleanup', () => {
    it('does not inject ORDER-only "直接调用 propose_plan" after answered ask in CATALOG Scenario 1A/1B, and keeps Scenario 5 & ORDER distinct', async () => {
      const makeAgentService = () =>
        new RecipeAgentService(
          {
            recipeDesignAgentMessage: {
              findMany: jest
                .fn()
                .mockResolvedValueOnce([
                  { role: 'USER', content: '请帮我分析产品线空白' },
                  { role: 'ASSISTANT', content: '我推荐了 3 个方向，请选一个' },
                ])
                .mockResolvedValueOnce([
                  { role: 'TOOL', toolName: 'ask' },
                  { role: 'USER', content: '选第一个：常规日常主食鸭肉低敏' },
                ]),
            },
            recipeDesignAgentSession: {
              findUnique: jest.fn().mockResolvedValue({
                plan: null,
                planConfirmedAt: null,
                selection: null,
                selectionConfirmedAt: null,
                workingTargets: null,
                designStage: null,
              }),
            },
          } as any,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
        ) as any;

      // 1. CATALOG Scenario 1A after answered ask -> guides set_series_taxonomy & start_routine_catalog_design, NOT ORDER's propose_plan force
      const cat1ASvc = makeAgentService();
      const cat1AMessages = await cat1ASvc.buildMessages(
        'sess-cat-1a',
        '选第一个：常规日常主食鸭肉低敏',
        'PLAN',
        'CATALOG',
        undefined,
        {
          scenario: 1,
          subScenario: '1A_EMPTY_TAXONOMY',
          catalogMode: 'ROUTINE',
          initialPhase: 'PLAN',
          requiresReconfirmation: false,
          crossFamilyPlanNotice: null,
          crossFamilyPlanSource: null,
        },
      );
      const cat1ASystemText = cat1AMessages
        .filter((m: any) => m.role === 'system')
        .map((m: any) => String(m.content))
        .join('\n');
      expect(cat1ASystemText).not.toContain('请直接结合用户回答调用 propose_plan');
      expect(cat1ASystemText).toContain('set_series_taxonomy');
      expect(cat1ASystemText).toContain('start_routine_catalog_design');

      // 2. CATALOG Scenario 5 after answered ask -> strictly keeps propose_plan and forbids set_series_taxonomy/start_routine_catalog_design
      const cat5Svc = makeAgentService();
      const cat5Messages = await cat5Svc.buildMessages(
        'sess-cat-5',
        '按幼犬下限调整',
        'PLAN',
        'CATALOG',
        undefined,
        {
          scenario: 5,
          catalogMode: 'SPECIAL',
          initialPhase: 'PLAN',
          requiresReconfirmation: true,
          crossFamilyPlanNotice: '跨家族门禁',
          crossFamilyPlanSource: null,
        },
      );
      const cat5SystemText = cat5Messages
        .filter((m: any) => m.role === 'system')
        .map((m: any) => String(m.content))
        .join('\n');
      expect(cat5SystemText).toContain('严禁调用 set_series_taxonomy 或 start_routine_catalog_design');
      expect(cat5SystemText).toContain('propose_plan');

      // 3. ORDER after answered ask -> keeps original direct propose_plan reminder
      const orderSvc = makeAgentService();
      const orderMessages = await orderSvc.buildMessages(
        'sess-order',
        '按 1.2g/1000kcal 控磷',
        'PLAN',
        'ORDER',
      );
      const orderSystemText = orderMessages
        .filter((m: any) => m.role === 'system')
        .map((m: any) => String(m.content))
        .join('\n');
      expect(orderSystemText).toContain('请直接结合用户回答调用 propose_plan');
    });

    it('removes contradictory manual-only 需求分类 wording from flowSystemLine and removes propose_catalog_starter from session-state', () => {
      const catalogFlowLine = flowSystemLine('CATALOG') ?? '';
      expect(catalogFlowLine).not.toContain('健康标签、需求分类、制作步骤');

      const selectStateMsgs = buildSessionStateMessages(
        {
          plan: null,
          planConfirmedAt: null,
          selection: null,
          selectionConfirmedAt: null,
        },
        {
          flow: 'CATALOG',
          phase: 'SELECT',
          catalogMode: 'ROUTINE',
        },
      );
      const joined = selectStateMsgs.map((m) => String(m.content)).join('\n');
      expect(joined).not.toContain('propose_catalog_starter');
    });
  });
});
