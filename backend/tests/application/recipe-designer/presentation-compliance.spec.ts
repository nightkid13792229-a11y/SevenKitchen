import { BadRequestException } from '@nestjs/common';

import {
  buildDefaultDesignRationaleSystemPrompt,
  buildRuntimeDesignRationaleSystemPrompt,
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

  it('ORDER 模式人工保存 designRationale 时尊重后台可配置的禁用词表', async () => {
    const { service, prisma } = createService({
      designMode: 'ORDER',
      customForbiddenClaims: ['激素', '内部测试禁词'],
    });

    await expect(
      service.updateDraftPresentation(
        'draft-1',
        { designRationale: '这段文字含内部测试禁词。' },
        STAFF_ACCESS,
      ),
    ).rejects.toThrow(/内部测试禁词/);
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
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
});
