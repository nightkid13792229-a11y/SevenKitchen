import { BadRequestException } from '@nestjs/common';

import {
  buildDefaultDesignRationaleSystemPrompt,
  buildRuntimeDesignRationaleSystemPrompt,
  MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
} from '../../../src/application/recipe-designer/design-rationale-config';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('人工保存 C 端展示字段合规校验（封堵漏口 B / C）', () => {
  function createService(params: {
    designMode: 'CATALOG' | 'ORDER';
    customForbiddenClaims?: string[] | null;
  }) {
    const prisma = {
      agentPromptConfig: {
        findUnique: jest.fn().mockResolvedValue(
          params.customForbiddenClaims
            ? { configJson: { forbiddenClaims: params.customForbiddenClaims } }
            : null,
        ),
      },
      designRecipe: {
        update: jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'draft-1',
          coverImageUrl: data.coverImageUrl ?? null,
          coverTitle: data.coverTitle ?? null,
          description: data.description ?? null,
          sellingPoint: data.sellingPoint ?? null,
          designRationale: data.designRationale ?? null,
          detailImages: null,
          videoUrl: null,
          contentRevision: 2,
          nutritionReportRevision: null,
        })),
      },
    };
    const service = new RecipeDesignerService(prisma as any, {} as any);
    jest.spyOn(service, 'getDraft').mockResolvedValue({
      id: 'draft-1',
      contentRevision: 1,
      nutritionReportRevision: null,
      coverImageUrl: null,
      coverTitle: null,
      description: null,
      sellingPoint: null,
      designRationale: null,
      detailImages: null,
      videoUrl: null,
      series: {
        id: 'series-1',
        designMode: params.designMode,
      },
    } as any);

    return { service, prisma };
  }

  const STAFF_ACCESS = { userId: 'staff-1', role: 'STAFF' } as any;

  it('CATALOG 模式保存含激素/处方/抗生素/口服/注射的卖点或描述时 400 拦截且不写库', async () => {
    const { service, prisma } = createService({ designMode: 'CATALOG' });

    await expect(
      service.updateDraftPresentation(
        'draft-1',
        { sellingPoint: '不含激素、处方级鲜食' },
        STAFF_ACCESS,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.updateDraftPresentation(
        'draft-1',
        { description: '避免口服抗生素与注射负担' },
        STAFF_ACCESS,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('ORDER 模式人工保存 designRationale 时拦截激素/处方/抗生素/口服/注射，但放行客观过敏原与胆泥淤积记录', async () => {
    const { service, prisma } = createService({ designMode: 'ORDER' });

    for (const bad of [
      '考虑爱犬正在使用激素，降低脂肪。',
      '不做低脂处方级限制。',
      '配合抗生素周期温和进食。',
      '避免口服或注射引起的食欲下降。',
    ]) {
      await expect(
        service.updateDraftPresentation(
          'draft-1',
          { designRationale: bad },
          STAFF_ACCESS,
        ),
      ).rejects.toThrow(/设计思路含禁用表述/);
    }
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();

    const cleanRationale =
      '结合档案中爱犬对牛肉过敏、有胆泥淤积记录，本次选用鸭胸肉与南瓜作为核心主料，温和控制脂肪比例。';
    const saved = await service.updateDraftPresentation(
      'draft-1',
      { designRationale: cleanRationale },
      STAFF_ACCESS,
    );
    expect(saved.designRationale).toBe(cleanRationale);
    expect(prisma.designRecipe.update).toHaveBeenCalledTimes(1);
  });

  it('ORDER 模式人工保存 designRationale 时不再读取旧 agent_prompt_config 表，始终保留内置与强制药物禁用词', async () => {
    const { service, prisma } = createService({
      designMode: 'ORDER',
      customForbiddenClaims: ['内部测试禁词'],
    });

    const resolved = await service.resolveDesignRationaleForbiddenClaims();
    expect(prisma.agentPromptConfig.findUnique).not.toHaveBeenCalled();
    expect(resolved).toEqual(
      expect.arrayContaining([...MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS]),
    );
    expect(resolved).not.toContain('内部测试禁词');

    for (const word of [
      '处方药',
      '激素',
      '类固醇',
      '抗生素',
      '止痛药',
      '口服',
      '注射',
    ]) {
      await expect(
        service.updateDraftPresentation(
          'draft-1',
          { designRationale: `这是一段包含${word}的违规设计思路。` },
          STAFF_ACCESS,
        ),
      ).rejects.toThrow(/设计思路含禁用表述/);
    }
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('ORDER 模式支持通过环境变量 RECIPE_DESIGN_RATIONALE_FORBIDDEN_CLAIMS 安全追加禁用词', async () => {
    const original = process.env.RECIPE_DESIGN_RATIONALE_FORBIDDEN_CLAIMS;
    process.env.RECIPE_DESIGN_RATIONALE_FORBIDDEN_CLAIMS = '内部测试禁词, 额外禁词';
    try {
      const { service, prisma } = createService({ designMode: 'ORDER' });
      const resolved = await service.resolveDesignRationaleForbiddenClaims();
      expect(prisma.agentPromptConfig.findUnique).not.toHaveBeenCalled();
      expect(resolved).toEqual(
        expect.arrayContaining([
          ...MANDATORY_DESIGN_RATIONALE_MEDICATION_CLAIMS,
          '内部测试禁词',
          '额外禁词',
        ]),
      );

      await expect(
        service.updateDraftPresentation(
          'draft-1',
          { designRationale: '这段文字含内部测试禁词。' },
          STAFF_ACCESS,
        ),
      ).rejects.toThrow(/内部测试禁词/);
      expect(prisma.designRecipe.update).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) {
        delete process.env.RECIPE_DESIGN_RATIONALE_FORBIDDEN_CLAIMS;
      } else {
        process.env.RECIPE_DESIGN_RATIONALE_FORBIDDEN_CLAIMS = original;
      }
    }
  });

  it('ORDER 模式人工保存 coverTitle 命中禁用表述时 400 拦截且不写库', async () => {
    const { service, prisma } = createService({ designMode: 'ORDER' });

    await expect(
      service.updateDraftPresentation(
        'draft-1',
        { coverTitle: '低脂处方鲜食' },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(/封面标题含禁用表述/);
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('renameSeries 改名前置拦截含激素/处方/治疗等禁用表述，不碰数据库', async () => {
    const prisma = {
      recipeSeries: { findUnique: jest.fn(), update: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = new RecipeDesignerService(prisma as any, {} as any);

    for (const badName of ['低脂处方鸡肉', '激素控脂鸭肉', '治疗肾病鲜食']) {
      await expect(
        service.renameSeries('series-1', { name: badName }, STAFF_ACCESS),
      ).rejects.toThrow(/食谱名称含禁用表述/);
    }

    expect(prisma.recipeSeries.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('切断 draft.notes 静默回退：draft.description 为空时 createOrUpdatePrivateRecipeSnapshot 与 publishDraft 均写 null 而不透出内部备注', async () => {
    const createMock = jest.fn().mockResolvedValue({ id: 'recipe-1' });
    const prisma = {
      recipe: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: createMock,
        update: jest.fn(),
      },
      designRecipe: {
        update: jest.fn().mockResolvedValue({ id: 'draft-1' }),
      },
      designRecipePublishSnapshot: {
        create: jest.fn().mockResolvedValue({ id: 'snap-1' }),
      },
      favoriteRecipe: {
        updateMany: jest.fn(),
      },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
    };
    const service = new RecipeDesignerService(prisma as any, {} as any);

    // 1. createOrUpdatePrivateRecipeSnapshot（ORDER 私密定制食谱快照）
    jest
      .spyOn(service as any, 'resolveProductionLossRate')
      .mockResolvedValue(1.07);
    jest
      .spyOn(service as any, 'buildPrivateSnapshotSupplementTargetMap')
      .mockResolvedValue(new Map());
    jest
      .spyOn(service as any, 'buildPrivateSnapshotNutritionData')
      .mockResolvedValue({ summary: {} });

    const internalNotes =
      '内部营养师备注：犬只长期口服泼尼松激素，不做低脂处方级限制。';
    await (service as any).createOrUpdatePrivateRecipeSnapshot(
      {
        id: 'draft-1',
        name: '鸭肉南瓜定制餐',
        notes: internalNotes,
        description: null,
        coverImageUrl: 'https://cdn.example.com/cover.jpg',
        coverTitle: null,
        sellingPoint: null,
        designRationale: '温和低脂鲜食方案。',
        detailImages: null,
        videoUrl: null,
        energyDensityKcalPerKg: 1200,
        nutritionStandard: 'FEDIAF_2025',
        productionStepsJson: null,
        targetHealthTags: [],
        applicableLifeStages: ['ADULT'],
        customerDogId: 'dog-1',
        seriesId: 'series-1',
        seriesLifeStage: null,
        series: { id: 'series-1', name: '鸭肉南瓜定制餐', designMode: 'ORDER' },
        items: [],
      },
      {
        customerOwnerId: 'customer-1',
        customOrderId: 'order-1',
      },
    );

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].data.description).toBeNull();

    // 2. publishDraft（CATALOG 阶段入仓）
    createMock.mockClear();
    jest.spyOn(service as any, 'loadDraft').mockResolvedValue({
      id: 'draft-2',
      name: '鸡肉南瓜鲜食',
      createdBy: 'staff-1',
      notes: internalNotes,
      description: null,
      coverImageUrl: 'https://cdn.example.com/cover.jpg',
      coverTitle: null,
      sellingPoint: '鲜肉日常维持',
      detailImages: null,
      videoUrl: null,
      productionStepsJson: [{ sortOrder: 1, instruction: '切丁煮熟' }],
      targetHealthTags: [],
      applicableLifeStages: ['ADULT'],
      seriesId: 'series-2',
      seriesLifeStage: 'HIGH_ACTIVITY_ADULT',
      series: { id: 'series-2', name: '鸡肉南瓜鲜食', designMode: 'CATALOG' },
      items: [],
    });
    jest
      .spyOn(service as any, 'isInternalRecipeDesignerCreatorId')
      .mockResolvedValue(true);
    jest
      .spyOn(service as any, 'assertRevisionHasPublishableChanges')
      .mockResolvedValue(undefined);
    jest.spyOn(service as any, 'assertDraftLaunchReady').mockResolvedValue({
      overallStatus: 'COMPLIANT',
      energyDensityKcalPerKg: 1200,
    });
    jest
      .spyOn(service as any, 'buildPublishedSupplementTargetMap')
      .mockResolvedValue(new Map());
    jest
      .spyOn(service as any, 'resolvePublishTarget')
      .mockResolvedValue({ recipeId: 'recipe-2', version: 1 });
    jest
      .spyOn(service as any, 'resolvePublishedRecipeInheritance')
      .mockResolvedValue({ media: null, previousVersion: null });
    jest
      .spyOn(service as any, 'buildPublishedNutritionDetailedData')
      .mockReturnValue({ summary: {} });
    jest
      .spyOn(service as any, 'buildAssessmentUpdateData')
      .mockReturnValue({ status: 'DRAFT', reviewStatus: 'NONE' });

    await service.publishDraft(
      'draft-2',
      { name: '鸡肉南瓜鲜食' } as any,
      { userId: 'admin-1', role: 'ADMIN' } as any,
    );

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].data.description).toBeNull();
  });

  it('设计思路默认提示词与运行时护栏均明确要求隔离后台 plan 中的处方粮对比与用药病史', () => {
    const defaultPrompt = buildDefaultDesignRationaleSystemPrompt();
    expect(defaultPrompt).toContain('激素');
    expect(defaultPrompt).toContain('商业处方粮');

    const runtimePrompt = buildRuntimeDesignRationaleSystemPrompt('自定义提示词');
    expect(runtimePrompt).toContain('商业处方粮对比');
    expect(runtimePrompt).toContain('激素');
    expect(runtimePrompt).toContain('抗生素');
    expect(runtimePrompt).toContain('转译为温和、合规的日常膳食');
  });

  it('私密食谱快照与订单加入待提交一律采用实时评估能量密度，不沿用旧草稿过期缓存值', async () => {
    const createMock = jest.fn().mockResolvedValue({
      id: 'recipe-private-1',
      recipeId: 'recipe-biz-1',
    });
    const draftUpdateMock = jest.fn().mockResolvedValue({ id: 'draft-stale-1' });
    const prisma = {
      recipe: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: createMock,
        update: jest.fn(),
      },
      designRecipe: {
        update: draftUpdateMock,
      },
    };
    const service = new RecipeDesignerService(prisma as any, {} as any);

    jest
      .spyOn(service as any, 'resolveProductionLossRate')
      .mockResolvedValue(1.07);
    jest
      .spyOn(service as any, 'buildPrivateSnapshotSupplementTargetMap')
      .mockResolvedValue(new Map());
    jest
      .spyOn(service as any, 'buildPrivateSnapshotNutritionData')
      .mockResolvedValue({
        summary: { energy_density_kcal_per_kg: 1688 },
      });

    // 1. 直接走 createOrUpdatePrivateRecipeSnapshot（如 createPrivateRecipeSnapshot）：
    //    草稿上残存旧口径缓存 1651，应优先写入实时评估生成的 1688
    await (service as any).createOrUpdatePrivateRecipeSnapshot(
      {
        id: 'draft-stale-1',
        name: '定制鱼油鲜食',
        energyDensityKcalPerKg: 1651,
        totalWeightG: 920,
        nutritionStandard: 'FEDIAF_2025',
        detailImages: null,
        productionStepsJson: null,
        targetHealthTags: [],
        applicableLifeStages: ['ADULT'],
        customerDogId: 'dog-1',
        series: { designMode: 'ORDER' },
        items: [],
      },
      { customerOwnerId: 'user-1', customOrderId: null },
    );

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].data.energyDensityKcalPerKg).toBe(1688);

    // 2. publishOrderDesignSlot：即使旧草稿已有正数缓存 1651，也必须用最新 assessment 的 1688.33 覆盖写回草稿和私密食谱
    createMock.mockClear();
    draftUpdateMock.mockClear();
    jest.spyOn(service as any, 'loadDraft').mockResolvedValue({
      id: 'draft-stale-2',
      name: '定制槽位鲜食',
      energyDensityKcalPerKg: 1651,
      totalWeightG: 920,
      contentRevision: 4,
      customerDogId: 'dog-2',
      nutritionStandard: 'FEDIAF_2025',
      detailImages: null,
      productionStepsJson: null,
      targetHealthTags: [],
      applicableLifeStages: ['ADULT'],
      series: { designMode: 'ORDER' },
      items: [],
    });
    jest.spyOn(service as any, 'evaluateDraftLaunchReadiness').mockResolvedValue({
      readiness: { canPublish: true, blockers: [] },
      assessment: {
        overallStatus: 'COMPLIANT',
        energyDensityKcalPerKg: 1688.33,
        totalWeightG: 920,
      },
    });
    jest.spyOn(service as any, 'assertLaunchReadinessReady').mockReturnValue(undefined);
    jest
      .spyOn(service as any, 'getCustomerDraftSnapshotReadiness')
      .mockReturnValue({ canCreateSnapshot: true });

    await service.publishOrderDesignSlot({
      draftId: 'draft-stale-2',
      customerId: 'user-2',
      dogId: 'dog-2',
      operatorId: 'admin-1',
    });

    expect(draftUpdateMock).toHaveBeenCalledWith({
      where: { id: 'draft-stale-2' },
      data: { energyDensityKcalPerKg: 1688.33, totalWeightG: 920 },
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0].data.energyDensityKcalPerKg).toBe(1688.33);
  });
});
