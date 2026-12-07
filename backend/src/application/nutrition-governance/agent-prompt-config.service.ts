import { BadRequestException, Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/prisma.service';
import {
  buildDesignRationaleSystemPrompt,
  RECIPE_DESIGN_RATIONALE_PURPOSE,
} from '../recipe-designer/recipe-design-rationale.service';
import { buildRecipeNamingSystemPrompt } from '../recipe-designer/recipe-naming.service';
import {
  DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
  RECIPE_PRODUCTION_STEPS_PURPOSE,
} from '../recipe-designer/recipe-production-steps.service';

export type EditableAgentPromptPurpose =
  | 'RECIPE_NAMING_ORDER'
  | 'RECIPE_NAMING_CATALOG'
  | 'RECIPE_DESIGN_RATIONALE'
  | 'RECIPE_PRODUCTION_STEPS';

export interface AgentPromptConfigView {
  purpose: EditableAgentPromptPurpose;
  label: string;
  providerPurpose: string;
  systemPrompt: string;
  defaultSystemPrompt: string;
  isCustomized: boolean;
  updatedAt: string | null;
}

const MAX_PROMPT_LENGTH = 20_000;

const EDITABLE_PROMPT_REGISTRY: Record<
  EditableAgentPromptPurpose,
  {
    label: string;
    providerPurpose: string;
    getDefault: () => string;
  }
> = {
  RECIPE_NAMING_ORDER: {
    label: '定制食谱命名',
    providerPurpose: 'RECIPE_NAMING',
    getDefault: () => buildRecipeNamingSystemPrompt('ORDER'),
  },
  RECIPE_NAMING_CATALOG: {
    label: '产品线食谱命名',
    providerPurpose: 'RECIPE_NAMING',
    getDefault: () => buildRecipeNamingSystemPrompt('CATALOG'),
  },
  RECIPE_DESIGN_RATIONALE: {
    label: '定制食谱设计思路',
    providerPurpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
    getDefault: () => buildDesignRationaleSystemPrompt(),
  },
  RECIPE_PRODUCTION_STEPS: {
    label: '食谱制作步骤',
    providerPurpose: RECIPE_PRODUCTION_STEPS_PURPOSE,
    getDefault: () => DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
  },
};

function normalizeEditablePurpose(raw: string): EditableAgentPromptPurpose {
  const normalized = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (normalized === 'RECIPE_NAMING') {
    return 'RECIPE_NAMING_ORDER';
  }
  if (normalized in EDITABLE_PROMPT_REGISTRY) {
    return normalized as EditableAgentPromptPurpose;
  }
  throw new BadRequestException(`不支持在线编辑该用途的系统提示词：${raw}`);
}

@Injectable()
export class AgentPromptConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async getEffectivePrompt(
    purpose: string,
    fallbackDefault: string,
  ): Promise<string> {
    const normalized = String(purpose ?? '')
      .trim()
      .toUpperCase();
    if (!normalized) return fallbackDefault;
    try {
      const row = await this.prisma.agentPromptConfig.findUnique({
        where: { purpose: normalized },
      });
      const stored = String(row?.systemPrompt ?? '').trim();
      return stored || fallbackDefault;
    } catch {
      return fallbackDefault;
    }
  }

  async getPromptConfig(rawPurpose: string): Promise<AgentPromptConfigView> {
    const purpose = normalizeEditablePurpose(rawPurpose);
    const meta = EDITABLE_PROMPT_REGISTRY[purpose];
    const defaultSystemPrompt = meta.getDefault();
    const row = await this.prisma.agentPromptConfig.findUnique({
      where: { purpose },
    });
    const stored = String(row?.systemPrompt ?? '').trim();
    const isCustomized = stored.length > 0;
    return {
      purpose,
      label: meta.label,
      providerPurpose: meta.providerPurpose,
      systemPrompt: isCustomized ? stored : defaultSystemPrompt,
      defaultSystemPrompt,
      isCustomized,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }

  async updatePromptConfig(
    rawPurpose: string,
    systemPromptInput: string,
    userId?: string,
  ): Promise<AgentPromptConfigView> {
    const purpose = normalizeEditablePurpose(rawPurpose);
    const systemPrompt = String(systemPromptInput ?? '').trim();
    if (!systemPrompt) {
      throw new BadRequestException('系统提示词不能为空');
    }
    if (systemPrompt.length > MAX_PROMPT_LENGTH) {
      throw new BadRequestException(
        `系统提示词不能超过 ${MAX_PROMPT_LENGTH} 个字符`,
      );
    }

    const meta = EDITABLE_PROMPT_REGISTRY[purpose];
    const defaultSystemPrompt = meta.getDefault();
    const saved = await this.prisma.agentPromptConfig.upsert({
      where: { purpose },
      create: {
        purpose,
        systemPrompt,
        updatedBy: userId ?? null,
      },
      update: {
        systemPrompt,
        updatedBy: userId ?? null,
      },
    });

    return {
      purpose,
      label: meta.label,
      providerPurpose: meta.providerPurpose,
      systemPrompt: saved.systemPrompt,
      defaultSystemPrompt,
      isCustomized: true,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async resetPromptConfig(rawPurpose: string): Promise<AgentPromptConfigView> {
    const purpose = normalizeEditablePurpose(rawPurpose);
    const meta = EDITABLE_PROMPT_REGISTRY[purpose];
    await this.prisma.agentPromptConfig.deleteMany({
      where: { purpose },
    });
    const defaultSystemPrompt = meta.getDefault();
    return {
      purpose,
      label: meta.label,
      providerPurpose: meta.providerPurpose,
      systemPrompt: defaultSystemPrompt,
      defaultSystemPrompt,
      isCustomized: false,
      updatedAt: null,
    };
  }
}
