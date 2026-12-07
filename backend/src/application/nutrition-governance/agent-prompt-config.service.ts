import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PrismaService } from '../../infrastructure/prisma.service';
import {
  areDesignRationaleSettingsEqual,
  createDefaultDesignRationaleSettings,
  DESIGN_RATIONALE_RUNTIME_GUARDRAIL_NOTE,
  normalizeDesignRationaleSettings,
  type DesignRationaleSettings,
} from '../recipe-designer/design-rationale-config';
import {
  areCopywritingSettingsEqual,
  buildDefaultCopywritingSystemPrompt,
  createDefaultCopywritingSettings,
  normalizeCopywritingSettings,
  RECIPE_COPYWRITING_RUNTIME_GUARDRAIL_NOTE,
  type RecipeCopywritingSettings,
} from '../recipe-designer/recipe-copywriting-config';
import {
  buildDesignRationaleSystemPrompt,
  RECIPE_DESIGN_RATIONALE_PURPOSE,
} from '../recipe-designer/recipe-design-rationale.service';
import { buildRecipeNamingSystemPrompt } from '../recipe-designer/recipe-naming.service';
import {
  DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
  PRODUCTION_STEPS_RUNTIME_GUARDRAIL_NOTE,
  RECIPE_PRODUCTION_STEPS_PURPOSE,
} from '../recipe-designer/recipe-production-steps.service';

export type EditableAgentPromptPurpose =
  | 'RECIPE_NAMING_ORDER'
  | 'RECIPE_NAMING_CATALOG'
  | 'RECIPE_COPYWRITING'
  | 'RECIPE_DESIGN_RATIONALE'
  | 'RECIPE_PRODUCTION_STEPS';

export type EditableAgentPromptSettings =
  | DesignRationaleSettings
  | RecipeCopywritingSettings;

export interface AgentPromptConfigView {
  purpose: EditableAgentPromptPurpose;
  label: string;
  providerPurpose: string;
  systemPrompt: string;
  defaultSystemPrompt: string;
  isCustomized: boolean;
  hasCustomPrompt: boolean;
  hasCustomSettings: boolean;
  settings: EditableAgentPromptSettings | null;
  defaultSettings: EditableAgentPromptSettings | null;
  runtimeGuardrailNote: string | null;
  updatedAt: string | null;
}

const MAX_PROMPT_LENGTH = 20_000;

interface EditablePromptMeta {
  label: string;
  providerPurpose: string;
  getDefault: () => string;
  getDefaultSettings?: () => EditableAgentPromptSettings;
  normalizeSettings?: (raw: unknown) => EditableAgentPromptSettings;
  areSettingsEqual?: (
    a: EditableAgentPromptSettings,
    b: EditableAgentPromptSettings,
  ) => boolean;
  runtimeGuardrailNote?: string;
}

const EDITABLE_PROMPT_REGISTRY: Record<
  EditableAgentPromptPurpose,
  EditablePromptMeta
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
  RECIPE_COPYWRITING: {
    label: '产品线食谱文案',
    providerPurpose: 'RECIPE_COPYWRITING',
    getDefault: () => buildDefaultCopywritingSystemPrompt(),
    getDefaultSettings: () => createDefaultCopywritingSettings(),
    normalizeSettings: (raw) => normalizeCopywritingSettings(raw),
    areSettingsEqual: (a, b) =>
      areCopywritingSettingsEqual(
        a as RecipeCopywritingSettings,
        b as RecipeCopywritingSettings,
      ),
    runtimeGuardrailNote: RECIPE_COPYWRITING_RUNTIME_GUARDRAIL_NOTE,
  },
  RECIPE_DESIGN_RATIONALE: {
    label: '定制食谱设计思路',
    providerPurpose: RECIPE_DESIGN_RATIONALE_PURPOSE,
    getDefault: () => buildDesignRationaleSystemPrompt(),
    getDefaultSettings: () => createDefaultDesignRationaleSettings(),
    normalizeSettings: (raw) => normalizeDesignRationaleSettings(raw),
    areSettingsEqual: (a, b) =>
      areDesignRationaleSettingsEqual(
        a as DesignRationaleSettings,
        b as DesignRationaleSettings,
      ),
    runtimeGuardrailNote: DESIGN_RATIONALE_RUNTIME_GUARDRAIL_NOTE,
  },
  RECIPE_PRODUCTION_STEPS: {
    label: '食谱制作步骤',
    providerPurpose: RECIPE_PRODUCTION_STEPS_PURPOSE,
    getDefault: () => DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
    runtimeGuardrailNote: PRODUCTION_STEPS_RUNTIME_GUARDRAIL_NOTE,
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

  async getEffectiveDesignRationaleConfig(
    fallbackDefaultPrompt: string,
  ): Promise<{ systemPrompt: string; settings: DesignRationaleSettings }> {
    const defaultSettings = createDefaultDesignRationaleSettings();
    try {
      const row = await this.prisma.agentPromptConfig.findUnique({
        where: { purpose: RECIPE_DESIGN_RATIONALE_PURPOSE },
      });
      const storedPrompt = String(row?.systemPrompt ?? '').trim();
      const settings = row?.configJson
        ? normalizeDesignRationaleSettings(row.configJson)
        : defaultSettings;
      return {
        systemPrompt: storedPrompt || fallbackDefaultPrompt,
        settings,
      };
    } catch {
      return {
        systemPrompt: fallbackDefaultPrompt,
        settings: defaultSettings,
      };
    }
  }

  async getEffectiveCopywritingConfig(
    fallbackDefaultPrompt: string,
  ): Promise<{ systemPrompt: string; settings: RecipeCopywritingSettings }> {
    const defaultSettings = createDefaultCopywritingSettings();
    try {
      const row = await this.prisma.agentPromptConfig.findUnique({
        where: { purpose: 'RECIPE_COPYWRITING' },
      });
      const storedPrompt = String(row?.systemPrompt ?? '').trim();
      const settings = row?.configJson
        ? normalizeCopywritingSettings(row.configJson)
        : defaultSettings;
      return {
        systemPrompt: storedPrompt || fallbackDefaultPrompt,
        settings,
      };
    } catch {
      return {
        systemPrompt: fallbackDefaultPrompt,
        settings: defaultSettings,
      };
    }
  }

  private buildConfigView(
    purpose: EditableAgentPromptPurpose,
    row: {
      systemPrompt: string;
      configJson?: unknown;
      updatedAt?: Date | null;
    } | null,
  ): AgentPromptConfigView {
    const meta = EDITABLE_PROMPT_REGISTRY[purpose];
    const defaultSystemPrompt = meta.getDefault();
    const storedPrompt = String(row?.systemPrompt ?? '').trim();
    const systemPrompt = storedPrompt || defaultSystemPrompt;
    const hasCustomPrompt =
      storedPrompt.length > 0 && storedPrompt !== defaultSystemPrompt.trim();

    const defaultSettings = meta.getDefaultSettings
      ? meta.getDefaultSettings()
      : null;
    const settings =
      defaultSettings && meta.normalizeSettings
        ? row?.configJson != null
          ? meta.normalizeSettings(row.configJson)
          : defaultSettings
        : null;
    const settingsEqual =
      defaultSettings && settings
        ? meta.areSettingsEqual
          ? meta.areSettingsEqual(settings, defaultSettings)
          : JSON.stringify(settings) === JSON.stringify(defaultSettings)
        : true;
    const hasCustomSettings = Boolean(
      defaultSettings &&
        settings &&
        row?.configJson != null &&
        !settingsEqual,
    );
    const isCustomized = hasCustomPrompt || hasCustomSettings;

    return {
      purpose,
      label: meta.label,
      providerPurpose: meta.providerPurpose,
      systemPrompt,
      defaultSystemPrompt,
      isCustomized,
      hasCustomPrompt,
      hasCustomSettings,
      settings,
      defaultSettings,
      runtimeGuardrailNote: meta.runtimeGuardrailNote ?? null,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }

  async getPromptConfig(rawPurpose: string): Promise<AgentPromptConfigView> {
    const purpose = normalizeEditablePurpose(rawPurpose);
    const row = await this.prisma.agentPromptConfig.findUnique({
      where: { purpose },
    });
    return this.buildConfigView(purpose, row);
  }

  async updatePromptConfig(
    rawPurpose: string,
    systemPromptInput: string,
    userId?: string,
    settingsInput?: Record<string, unknown>,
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
    let configJsonToSave: Prisma.InputJsonValue | undefined;
    if (meta.normalizeSettings && settingsInput !== undefined) {
      configJsonToSave = meta.normalizeSettings(
        settingsInput,
      ) as unknown as Prisma.InputJsonValue;
    }

    const saved = await this.prisma.agentPromptConfig.upsert({
      where: { purpose },
      create: {
        purpose,
        systemPrompt,
        ...(configJsonToSave !== undefined
          ? { configJson: configJsonToSave }
          : {}),
        updatedBy: userId ?? null,
      },
      update: {
        systemPrompt,
        ...(configJsonToSave !== undefined
          ? { configJson: configJsonToSave }
          : {}),
        updatedBy: userId ?? null,
      },
    });

    return this.buildConfigView(purpose, saved);
  }

  async resetPromptConfig(rawPurpose: string): Promise<AgentPromptConfigView> {
    const purpose = normalizeEditablePurpose(rawPurpose);
    await this.prisma.agentPromptConfig.deleteMany({
      where: { purpose },
    });
    return this.buildConfigView(purpose, null);
  }
}
