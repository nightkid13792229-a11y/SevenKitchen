import { BadRequestException, Injectable, Optional } from '@nestjs/common';

import { AgentPromptConfigService } from '../nutrition-governance/agent-prompt-config.service';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import { callDeepSeekJson } from './deepseek-chat';
import {
  getForbiddenClaimPatterns,
  normalizeCopywritingOutput,
  scanForbiddenClaims,
  type RecipeCopywritingPayload,
} from './recipe-copywriting-compliance';
import {
  buildDefaultCopywritingSystemPrompt,
  buildRuntimeCopywritingSystemPrompt,
  createDefaultCopywritingSettings,
  type RecipeCopywritingSettings,
} from './recipe-copywriting-config';

/** 食谱文案生成对应的 Agent 用途（未单独配置时回退全局默认） */
export const RECIPE_COPYWRITING_AGENT_PURPOSE = 'RECIPE_COPYWRITING';

export interface RecipeCopywritingFoodItem {
  name: string;
  ratio?: number | null;
}

export interface RecipeCopywritingSupplementItem {
  name: string;
  /** 已格式化的目标文案，如「每kg食材添加2800mg钙」 */
  targetText: string;
}

export interface RecipeCopywritingInput {
  recipeName: string;
  nutritionStandard: string;
  lifeStageLabels: string[];
  energyDensityKcalPerKg?: number | null;
  moisturePercent?: number | null;
  fatPercentDm?: number | null;
  proteinPercentDm?: number | null;
  foodItems: RecipeCopywritingFoodItem[];
  supplementItems: RecipeCopywritingSupplementItem[];
  /** 当前已有卖点（供定向重写参考） */
  currentSellingPoint?: string | null;
  /** 当前已有说明（供参考，避免大改风格） */
  currentDescription?: string | null;
  /** 允许推荐的标签（合规白名单，通常为叶子标签） */
  allowedTags: string[];
  /** 管理员临时修改意见（选填） */
  editInstruction?: string | null;
}

export interface RecipeCopywritingResult extends RecipeCopywritingPayload {
  provider: string;
}

function scanCustomWords(
  words: string[],
  ...texts: Array<string | null | undefined>
): string[] {
  const joined = texts
    .map((text) => (typeof text === 'string' ? text : ''))
    .join('\n');
  if (!joined.trim() || words.length === 0) return [];
  return words.filter((word) => word && joined.includes(word));
}

function validateCopywritingAgainstSettings(
  payload: RecipeCopywritingPayload,
  settings: RecipeCopywritingSettings,
): string | null {
  if (!payload.sellingPoint || !payload.description) {
    return 'AI 生成结果不完整，缺少卖点或详细说明';
  }
  const claimWords = Array.from(
    new Set([...getForbiddenClaimPatterns(), ...settings.forbiddenClaims]),
  );
  const claimHits = Array.from(
    new Set([
      ...scanForbiddenClaims(payload.sellingPoint, payload.description),
      ...scanCustomWords(claimWords, payload.sellingPoint, payload.description),
    ]),
  );
  if (claimHits.length > 0) {
    return `AI 文案命中禁用表述：${claimHits.join('、')}`;
  }
  const internalHits = scanCustomWords(
    settings.forbiddenInternalTerms,
    payload.sellingPoint,
    payload.description,
  );
  if (internalHits.length > 0) {
    return `AI 文案包含内部术语：${internalHits.join('、')}`;
  }
  const sellingLen = [...payload.sellingPoint].length;
  if (sellingLen > settings.sellingPointMaxLength) {
    return `一句话卖点字数 ${sellingLen} 字，超出上限 ${settings.sellingPointMaxLength} 字`;
  }
  return null;
}

@Injectable()
export class RecipeCopywritingService {
  constructor(
    private readonly agentProviderConfigService: AgentProviderConfigService,
    @Optional()
    private readonly agentPromptConfigService?: AgentPromptConfigService,
  ) {}

  async isAvailable(): Promise<boolean> {
    try {
      await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
        purpose: RECIPE_COPYWRITING_AGENT_PURPOSE,
      });
      return true;
    } catch {
      return false;
    }
  }

  async generate(
    input: RecipeCopywritingInput,
  ): Promise<RecipeCopywritingResult> {
    const config =
      await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
        purpose: RECIPE_COPYWRITING_AGENT_PURPOSE,
      });

    const defaultPrompt = buildRecipeCopywritingSystemPrompt();
    const { systemPrompt: effectivePrompt, settings } =
      this.agentPromptConfigService
        ? await this.agentPromptConfigService.getEffectiveCopywritingConfig(
            defaultPrompt,
          )
        : {
            systemPrompt: defaultPrompt,
            settings: createDefaultCopywritingSettings(),
          };

    const editInstruction = String(input.editInstruction ?? '').trim();
    const runtimeSystemPrompt = buildRuntimeCopywritingSystemPrompt(
      effectivePrompt,
      {
        hasEditInstruction: Boolean(editInstruction),
        sellingPointMaxLength: settings.sellingPointMaxLength,
      },
    );

    const forbiddenPatterns = Array.from(
      new Set([...getForbiddenClaimPatterns(), ...settings.forbiddenClaims]),
    );

    const maxAttempts = Math.max(1, 1 + (settings.maxRetries ?? 1));
    let lastReason: string | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const parsed = await callDeepSeekJson({
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        requestTimeoutMs: config.requestTimeoutMs,
        systemPrompt: runtimeSystemPrompt,
        temperature: settings.temperature,
        extraBody: settings.enableThinking
          ? undefined
          : { thinking: { type: 'disabled' } },
        userPayload: {
          task: 'generate_recipe_selling_point',
          recipe: {
            name: input.recipeName,
            nutritionStandard: input.nutritionStandard,
            lifeStages: input.lifeStageLabels,
            energyDensityKcalPerKg: input.energyDensityKcalPerKg ?? null,
            moisturePercent: input.moisturePercent ?? null,
            fatPercentDm: input.fatPercentDm ?? null,
            proteinPercentDm: input.proteinPercentDm ?? null,
            foodItems: input.foodItems,
            supplementItems: input.supplementItems,
            currentSellingPoint: input.currentSellingPoint ?? null,
            currentDescription: input.currentDescription ?? null,
          },
          allowedTags: input.allowedTags,
          forbiddenPatterns,
          forbiddenInternalTerms: settings.forbiddenInternalTerms,
          constraints: {
            sellingPointMaxLength: settings.sellingPointMaxLength,
            descriptionMinLength: settings.descriptionMinLength,
            descriptionMaxLength: settings.descriptionMaxLength,
          },
          ...(editInstruction ? { editInstruction } : {}),
          ...(lastReason
            ? {
                retryReason: `上一版未通过校验（${lastReason}），请严格修正后重新生成。`,
              }
            : {}),
        },
      });

      const payload = normalizeCopywritingOutput(parsed, input.allowedTags);
      const violation = validateCopywritingAgainstSettings(payload, settings);
      if (!violation) {
        return { ...payload, provider: config.provider };
      }
      lastReason = violation;
    }

    throw new BadRequestException(
      `${lastReason || 'AI 文案生成不合规'}。请调整配置或重试。`,
    );
  }
}

export function buildRecipeCopywritingSystemPrompt(): string {
  return buildDefaultCopywritingSystemPrompt();
}
