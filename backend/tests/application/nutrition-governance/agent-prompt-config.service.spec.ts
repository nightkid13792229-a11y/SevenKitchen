import { BadRequestException } from '@nestjs/common';

import { AgentPromptConfigService } from 'src/application/nutrition-governance/agent-prompt-config.service';
import {
  createDefaultDesignRationaleSettings,
  DESIGN_RATIONALE_RUNTIME_GUARDRAIL_NOTE,
} from 'src/application/recipe-designer/design-rationale-config';
import {
  buildDesignRationaleSystemPrompt,
  RECIPE_DESIGN_RATIONALE_PURPOSE,
} from 'src/application/recipe-designer/recipe-design-rationale.service';

describe('AgentPromptConfigService (设计思路解耦配置)', () => {
  function createService() {
    const prisma = {
      agentPromptConfig: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    };
    const service = new AgentPromptConfigService(prisma as never);
    return { service, prisma };
  }

  it('未自定义时返回新版默认写作规范、默认解耦参数与运行时护栏说明', async () => {
    const { service, prisma } = createService();
    prisma.agentPromptConfig.findUnique.mockResolvedValue(null);

    const view = await service.getPromptConfig(RECIPE_DESIGN_RATIONALE_PURPOSE);

    expect(view.purpose).toBe(RECIPE_DESIGN_RATIONALE_PURPOSE);
    expect(view.isCustomized).toBe(false);
    expect(view.hasCustomPrompt).toBe(false);
    expect(view.hasCustomSettings).toBe(false);
    expect(view.systemPrompt).toBe(buildDesignRationaleSystemPrompt());
    expect(view.settings).toEqual(createDefaultDesignRationaleSettings());
    expect(view.defaultSettings).toEqual(createDefaultDesignRationaleSettings());
    expect(view.runtimeGuardrailNote).toBe(
      DESIGN_RATIONALE_RUNTIME_GUARDRAIL_NOTE,
    );
  });

  it('保存自定义结构化参数时自动归一化并标记 hasCustomSettings=true', async () => {
    const { service, prisma } = createService();
    const defaultPrompt = buildDesignRationaleSystemPrompt();
    const updatedAt = new Date('2026-12-07T10:00:00.000Z');
    prisma.agentPromptConfig.upsert.mockImplementation(async ({ create }) => ({
      purpose: create.purpose,
      systemPrompt: create.systemPrompt,
      configJson: create.configJson,
      updatedAt,
    }));

    const view = await service.updatePromptConfig(
      RECIPE_DESIGN_RATIONALE_PURPOSE,
      defaultPrompt,
      'admin-1',
      {
        temperature: 0.7,
        enableThinking: true,
        maxRetries: 2,
        minLength: 120,
        maxLength: 600,
        forbiddenClaims: ['治疗', '治疗', '处方'],
        forbiddenInternalTerms: ['Table III-3a'],
        dataSources: {
          dogAndHealth: true,
          ownerQuestionnaire: true,
          recipeAndNutrition: true,
          planAndSelection: false,
          otherRecipes: true,
          feedingReference: false,
        },
      },
    );

    expect(view.isCustomized).toBe(true);
    expect(view.hasCustomPrompt).toBe(false);
    expect(view.hasCustomSettings).toBe(true);
    expect(view.settings?.temperature).toBe(0.7);
    expect(view.settings?.enableThinking).toBe(true);
    expect(view.settings?.maxRetries).toBe(2);
    expect(view.settings?.minLength).toBe(120);
    expect(view.settings?.maxLength).toBe(600);
    expect(view.settings?.forbiddenClaims).toEqual(
      expect.arrayContaining(['治疗', '处方', '激素', '抗生素', '口服', '注射']),
    );
    // 管理员移除的非药物疗效词（如护肝/抗炎）仍尊重其删除
    expect(view.settings?.forbiddenClaims).not.toContain('护肝');
    expect(view.settings?.forbiddenClaims).not.toContain('抗炎');
    expect(view.settings?.dataSources.planAndSelection).toBe(false);
    expect(view.settings?.dataSources.feedingReference).toBe(false);
  });

  it('getEffectiveDesignRationaleConfig 同时读取已保存提示词与解耦参数', async () => {
    const { service, prisma } = createService();
    prisma.agentPromptConfig.findUnique.mockResolvedValue({
      purpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
      systemPrompt: '自定义精炼提示词',
      configJson: {
        temperature: 0.3,
        minLength: 100,
        maxLength: 500,
        forbiddenClaims: ['治愈'],
      },
    });

    const effective = await service.getEffectiveDesignRationaleConfig('fallback');

    expect(effective.systemPrompt).toBe('自定义精炼提示词');
    expect(effective.settings.temperature).toBe(0.3);
    expect(effective.settings.minLength).toBe(100);
    expect(effective.settings.maxLength).toBe(500);
    expect(effective.settings.forbiddenClaims).toEqual(
      expect.arrayContaining(['治愈', '处方', '激素', '抗生素', '口服', '注射']),
    );
    expect(effective.settings.forbiddenClaims).not.toContain('护肝');
    // 未显式保存的开关自动回退默认值
    expect(effective.settings.dataSources.dogAndHealth).toBe(true);
  });

  it('恢复默认会删除自定义记录并同时还原提示词和解耦参数', async () => {
    const { service, prisma } = createService();
    prisma.agentPromptConfig.deleteMany.mockResolvedValue({ count: 1 });

    const reset = await service.resetPromptConfig(
      RECIPE_DESIGN_RATIONALE_PURPOSE,
    );

    expect(prisma.agentPromptConfig.deleteMany).toHaveBeenCalledWith({
      where: { purpose: RECIPE_DESIGN_RATIONALE_PURPOSE },
    });
    expect(reset.isCustomized).toBe(false);
    expect(reset.settings).toEqual(createDefaultDesignRationaleSettings());
  });

  it('不支持的 purpose 报错', async () => {
    const { service } = createService();
    await expect(service.getPromptConfig('UNKNOWN_AGENT')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
