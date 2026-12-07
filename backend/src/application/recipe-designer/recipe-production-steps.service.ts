import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import {
  readProductionSteps,
  validateProductionSteps,
  type ProductionStep,
} from '../../domain/recipe-designer/production-steps';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AgentPromptConfigService } from '../nutrition-governance/agent-prompt-config.service';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import { callDeepSeekJson } from './deepseek-chat';

export const RECIPE_PRODUCTION_STEPS_PURPOSE = 'RECIPE_PRODUCTION_STEPS';
const PRODUCTION_STEPS_TIMEOUT_MS = 30_000;

export const DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT = [
  '你是宠物鲜食中央厨房的 SOP 工艺师，根据当前已经定稿落库的配方原料清单与每项食材标注的营养档案形态（生鲜 RAW / 熟制 COOKED 等）生成结构化制作步骤。',
  '',
  '硬约束：',
  '1. 只能使用传入的 ingredients 列表与克重，严禁自行增删原料，更不能引用任何历史版本。',
  '2. RAW 食材必须写明按生重称量再加工；COOKED/STEAMED/BOILED 食材必须写明熟制后按熟重称量。',
  '3. 主流程只写到「所有原料及补剂充分搅拌均匀」为止（不写分装盒规格、不写设备型号）。',
  '4. 若传入 editInstruction，必须在当前步骤或原料基础上准确体现该修改意见。',
  '5. 末尾必须紧跟两条备注步骤：一条「备注 · 分装与保存：…」、一条「备注 · 称重与烹饪推荐：…」。',
  '6. 输出纯 JSON：{"steps":[{"instruction":"..."}]}，总条数 4~12 条，每条不超过 400 字。',
].join('\n');

export const STORAGE_NOTE_STEP_TEXT =
  '备注 · 分装与保存：冷却至室温后按单餐份量密封分装，冷藏可保存 3 天，冷冻（-18℃ 以下）可保存 30 天；食用前提前置于冷藏室缓慢解冻。';

interface PersistedDraftItemForSteps {
  id: string;
  name: string;
  itemType: string;
  weightG: number;
  preparationState: string | null;
  category: string | null;
  preparationMethod: string | null;
}

export interface GenerateProductionStepsResult {
  draftId: string;
  productionSteps: ProductionStep[];
  source: 'AI' | 'RULE';
  provider: string | null;
}

function normalizePreparationLabel(state: string | null | undefined): string {
  const upper = String(state ?? '')
    .trim()
    .toUpperCase();
  if (upper === 'RAW') return '生鲜';
  if (upper === 'COOKED') return '熟制';
  if (upper === 'STEAMED') return '清蒸';
  if (upper === 'BOILED') return '水煮';
  if (upper === 'DRIED') return '干制品';
  if (upper === 'OIL') return '油脂类';
  if (upper === 'SUPPLEMENT') return '营养补剂';
  return upper ? upper : '按配方标准形态';
}

function buildCookingNoteStep(items: PersistedDraftItemForSteps[]): string {
  const foodItems = items.filter((item) => item.itemType !== 'SUPPLEMENT');
  const rawNames = foodItems
    .filter((item) => String(item.preparationState ?? '').toUpperCase() === 'RAW')
    .map((item) => item.name);
  const cookedNames = foodItems
    .filter((item) =>
      ['COOKED', 'STEAMED', 'BOILED'].includes(
        String(item.preparationState ?? '').toUpperCase(),
      ),
    )
    .map((item) => item.name);

  const parts: string[] = [];
  if (rawNames.length > 0) {
    parts.push(`${rawNames.join('、')} 按生重称量后切配`);
  }
  if (cookedNames.length > 0) {
    parts.push(`${cookedNames.join('、')} 需熟制后按熟重称量`);
  }
  if (parts.length === 0) {
    parts.push('各食材均严格按当前配比表中标定的营养档案形态称重');
  }
  return `备注 · 称重与烹饪推荐：${parts.join('；')}。建议全程采用低温清蒸或少水隔水慢蒸锁住营养（不额外加盐或调味料），熟肉食材蒸熟后连同原汁拌匀即可。`;
}

function isStorageNoteStep(instruction: string): boolean {
  return (
    instruction.includes('分装与保存') ||
    instruction.includes('冷冻') ||
    instruction.includes('冷藏')
  );
}

function isCookingNoteStep(instruction: string): boolean {
  return (
    instruction.includes('烹饪推荐') ||
    instruction.includes('称重与烹饪') ||
    instruction.includes('喂食与烹饪')
  );
}

/**
 * 保证任意制作步骤数组末尾包含「分装保存备注」与「称重/烹饪推荐备注」两条标准尾注。
 */
export function ensureMandatoryTailSteps(
  steps: Array<{ instruction: string }>,
  items: PersistedDraftItemForSteps[],
): ProductionStep[] {
  const cleaned = steps
    .map((step) => step.instruction.trim())
    .filter((text) => text.length > 0);

  const hasStorage = cleaned.some(isStorageNoteStep);
  const hasCooking = cleaned.some(isCookingNoteStep);

  const body = cleaned.filter(
    (text) => !isStorageNoteStep(text) && !isCookingNoteStep(text),
  );
  const tail = cleaned.filter(
    (text) => isStorageNoteStep(text) || isCookingNoteStep(text),
  );

  const resultTexts = [...body, ...tail];
  if (!hasStorage) {
    resultTexts.push(STORAGE_NOTE_STEP_TEXT);
  }
  if (!hasCooking) {
    resultTexts.push(buildCookingNoteStep(items));
  }

  const structured = resultTexts.slice(0, 50).map((instruction, index) => ({
    sortOrder: index + 1,
    instruction,
    durationMinutes: null,
    temperatureC: null,
    equipment: null,
  }));

  const validated = validateProductionSteps(structured);
  if (!validated.ok) {
    throw new BadRequestException(validated.error);
  }
  return validated.steps;
}

/**
 * 按当前草稿真实落库食材 + 营养档案形态生成确定性厨房步骤（无模型或失败时兜底）。
 */
export function buildDeterministicProductionSteps(
  items: PersistedDraftItemForSteps[],
  options?: { editInstruction?: string },
): ProductionStep[] {
  const foodItems = items.filter((item) => item.itemType !== 'SUPPLEMENT');
  const supplementItems = items.filter(
    (item) => item.itemType === 'SUPPLEMENT',
  );

  const rawWeighList = foodItems.filter(
    (item) => String(item.preparationState ?? '').toUpperCase() === 'RAW',
  );
  const cookedWeighList = foodItems.filter((item) =>
    ['COOKED', 'STEAMED', 'BOILED'].includes(
      String(item.preparationState ?? '').toUpperCase(),
    ),
  );
  const otherFoodList = foodItems.filter(
    (item) =>
      !['RAW', 'COOKED', 'STEAMED', 'BOILED'].includes(
        String(item.preparationState ?? '').toUpperCase(),
      ),
  );

  const instructions: string[] = [];

  if (rawWeighList.length > 0) {
    const desc = rawWeighList
      .map((item) => `${item.name} ${Math.round(item.weightG * 10) / 10}g（生重）`)
      .join('、');
    instructions.push(`按配方生重依次精准称取：${desc}，切碎或绞细备用。`);
  }

  if (cookedWeighList.length > 0) {
    const desc = cookedWeighList
      .map(
        (item) =>
          `${item.name}（成菜按 ${Math.round(item.weightG * 10) / 10}g 熟重计）`,
      )
      .join('、');
    instructions.push(
      `将需要熟重的食材单独清蒸或蒸熟定型后，精确称取熟重：${desc}。`,
    );
  }

  if (otherFoodList.length > 0) {
    const desc = otherFoodList
      .map((item) => `${item.name} ${Math.round(item.weightG * 10) / 10}g`)
      .join('、');
    instructions.push(`按配方克重称取油脂及辅料：${desc}。`);
  }

  if (rawWeighList.length > 0) {
    instructions.push(
      '将生称肉类及蔬果类原料放入耐高温蒸盘中，低温隔水清蒸至中心全熟（肉芯无血水），连同蒸出的原汤保留冷却至不烫手。',
    );
  }

  if (supplementItems.length > 0) {
    const suppDesc = supplementItems
      .map((item) => `${item.name} ${Math.round(item.weightG * 10) / 10}g`)
      .join('、');
    instructions.push(
      `待主食材冷却至温热（≤40℃）后，依次加入营养补剂（${suppDesc}）及油脂类原料，避免高温破坏热敏维生素与益生菌活性。`,
    );
  }

  const editNote = options?.editInstruction?.trim();
  if (editNote) {
    instructions.push(`工艺调整要求：${editNote}`);
  }

  instructions.push(
    '将所有处理好的食材、原汁及补剂充分翻拌混合至质地均匀，即完成全部加工工序。',
  );

  return ensureMandatoryTailSteps(
    instructions.map((instruction) => ({ instruction })),
    items,
  );
}

/**
 * 定制与产品线共用的「制作步骤唯一事实源（SSOT）」服务。
 *
 * 硬规则：
 * 1. 只读取草稿当下真实落库的 `DesignRecipeItem` 与 `NutritionFood.preparationState`；
 *    绝不读取 Agent 会话 `selection` 或对话历史。
 * 2. 生成结果与人工改写同源校验，并固定保留末尾两条备注步骤（分装保存 + 称重/烹饪推荐）。
 */
@Injectable()
export class RecipeProductionStepsService {
  private readonly logger = new Logger(RecipeProductionStepsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly providerConfig?: AgentProviderConfigService,
    @Optional()
    private readonly promptConfig?: AgentPromptConfigService,
  ) {}

  async generateForDraft(
    draftId: string,
    options?: { editInstruction?: string },
  ): Promise<GenerateProductionStepsResult> {
    const normalizedId = String(draftId ?? '').trim();
    if (!normalizedId) {
      throw new BadRequestException('缺少食谱草稿 ID');
    }

    const draft = await this.prisma.designRecipe.findUnique({
      where: { id: normalizedId },
      select: {
        id: true,
        name: true,
        fediafDogScenario: true,
        productionStepsJson: true,
        items: {
          orderBy: [{ sortOrder: 'asc' }],
          select: {
            id: true,
            weightG: true,
            preparationMethod: true,
            ingredient: { select: { name: true, type: true } },
            nutritionFood: {
              select: {
                displayNameZh: true,
                name: true,
                preparationState: true,
                category: true,
              },
            },
          },
        },
      },
    });

    if (!draft) {
      throw new NotFoundException('食谱草稿不存在');
    }

    const items: PersistedDraftItemForSteps[] = (draft.items ?? []).map(
      (item: any) => {
        const isSupp =
          String(item.ingredient?.type ?? '').toUpperCase() === 'SUPPLEMENT' ||
          String(item.nutritionFood?.category ?? '').toUpperCase() ===
            'SUPPLEMENT';
        return {
          id: item.id,
          name: String(
            item.ingredient?.name ||
              item.nutritionFood?.displayNameZh ||
              item.nutritionFood?.name ||
              '未知原料',
          ).trim(),
          itemType: isSupp ? 'SUPPLEMENT' : 'FOOD',
          weightG: Number(item.weightG ?? 0),
          preparationState: item.nutritionFood?.preparationState ?? null,
          category: item.nutritionFood?.category ?? null,
          preparationMethod: item.preparationMethod ?? null,
        };
      },
    );

    if (items.length === 0) {
      throw new BadRequestException('草稿中还没有任何原料，无法生成制作步骤');
    }

    const existingSteps = readProductionSteps(draft.productionStepsJson);
    const editInstruction = options?.editInstruction?.trim() || undefined;

    if (this.providerConfig) {
      try {
        const config = await this.providerConfig.getEnabledDeepSeekRuntimeConfig(
          {
            purpose: RECIPE_PRODUCTION_STEPS_PURPOSE,
            fallbackToAnyPurpose: true,
          },
        );
        const requestTimeoutMs = Math.min(
          Number(config.requestTimeoutMs) || PRODUCTION_STEPS_TIMEOUT_MS,
          PRODUCTION_STEPS_TIMEOUT_MS,
        );
        const systemPrompt = this.promptConfig
          ? await this.promptConfig.getEffectivePrompt(
              RECIPE_PRODUCTION_STEPS_PURPOSE,
              DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
            )
          : DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT;
        const parsed = await callDeepSeekJson({
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey: config.apiKey,
          requestTimeoutMs,
          temperature: 0.3,
          extraBody: { thinking: { type: 'disabled' } },
          maxTokens: 1200,
          systemPrompt,
          userPayload: {
            recipeName: draft.name,
            scenario: draft.fediafDogScenario,
            editInstruction: editInstruction ?? null,
            existingSteps: existingSteps.map((s) => s.instruction),
            ingredients: items.map((item) => ({
              name: item.name,
              type: item.itemType,
              weightG: Math.round(item.weightG * 10) / 10,
              preparationState: item.preparationState,
              preparationLabel: normalizePreparationLabel(
                item.preparationState,
              ),
              preparationMethod: item.preparationMethod,
            })),
          },
        });

        const rawSteps = Array.isArray(parsed?.steps) ? parsed.steps : [];
        const normalized = rawSteps
          .map((entry: unknown) => {
            if (!entry || typeof entry !== 'object') return null;
            const text = String(
              (entry as Record<string, unknown>).instruction ?? '',
            ).trim();
            return text ? { instruction: text } : null;
          })
          .filter((entry): entry is { instruction: string } => entry !== null);

        if (normalized.length >= 2) {
          const steps = ensureMandatoryTailSteps(normalized, items);
          return {
            draftId: draft.id,
            productionSteps: steps,
            source: 'AI',
            provider: config.provider,
          };
        }
      } catch (error) {
        this.logger.warn(
          `[ProductionSteps] AI 生成降级为厨房规则生成 draftId=${draft.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const steps = buildDeterministicProductionSteps(items, { editInstruction });
    return {
      draftId: draft.id,
      productionSteps: steps,
      source: 'RULE',
      provider: null,
    };
  }
}
