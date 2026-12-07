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
export const PRODUCTION_STEPS_RUNTIME_GUARDRAIL_NOTE =
  '产品线与定制线共用这套制作步骤提示词；输出格式与去序号由系统底层自动保障，这里只需维护家庭厨房撰写规范即可。';
const DEFAULT_PRODUCTION_STEPS_TIMEOUT_MS = 60_000;
const MIN_PRODUCTION_STEPS_TIMEOUT_MS = 5_000;
const MAX_PRODUCTION_STEPS_TIMEOUT_MS = 120_000;

export const DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT = [
  '你是宠物鲜食的家庭厨房制作指导师，负责把当前已经定稿的食谱原料清单，写成顾客在家自己动手就能看懂、照着做的制作步骤。面向对象是普通家庭厨房（不是中央厨房或工厂），语言自然、简练、易执行，一步一个明确动作。',
  '',
  '撰写规范：',
  '1. 严格对齐当前原料：只使用本次传入的原料清单，严禁自行增删原料，也不要引用任何未在清单中的食材或历史版本。',
  '2. 严禁写具体用量：所有食材和营养补剂都不写具体克重、毫升数、粒数或比例数字（顾客在制作单里会按份数动态换算重量），只需写清称量口径（如生重、熟重、干重）。',
  '3. 严格跟随生/熟档案自适应：',
  '   - 标注为「熟制 / 清蒸 / 水煮」的食材：统一安排在前面的预煮环节，按食材特性写明是否需要提前浸泡（如豆类、难煮谷物）、蒸熟或煮熟并沥水，彻底晾凉至不烫手后，再按熟重称量并切碎、压泥或打碎。',
  '   - 标注为「生鲜」的食材：不要安排加热或蒸煮，按生重称量后直接清洗、去筋膜并切碎、绞碎或打碎备用。',
  '   - 标注为「干制品 / 风干 / 冻干」的食材：按干重称量，需要磨粉、打碎或泡发的按实际特性说明。',
  '   - 若某项原料已填写「预处理」要求，步骤中的处理方式必须与之一致，不得冲突。',
  '4. 按家庭厨房方式处理食材与补剂：',
  '   - 根据肉类、内脏、水产、蔬菜、水果、谷物、蛋类、坚果种子等类别，自然说明切碎、绞碎、打碎、压泥或磨粉方式，确保最终能混合均匀；只写处理方式，不写设备型号或容量。',
  '   - 营养补剂按传入的剂型分别处理：片剂压碎或磨粉；油剂软胶囊剪开挤出油液；非油剂/粉剂胶囊拧开或拆开胶囊壳倒出粉末（切勿把粉剂胶囊与油剂胶囊合并写成“挤出”）；粉剂与液体/油剂直接加入。',
  '   - 油脂、食用盐及所有营养补剂统一在食材晾凉后的混合环节加入。',
  '5. 流程终点明确，不写保存与烹饪备注：',
  '   - 写到「将所有处理好的食材、油脂与营养补剂充分搅拌混合均匀」为止。',
  '   - 不要写真空封口、分装、贴标，也不要在末尾追加冷冻/冷藏保存、保质期、食用前加热方式等备注（顾客制作单下方已有独立的「储存和烹饪」板块）。',
  '6. 不编造、不越界：不编造具体烹饪分钟数或精确温度（用「蒸至熟透」「晾至不烫手」等直观标准表达）；不出现品牌名、价格、狗狗信息、疾病名或任何功效宣称。',
  '7. 响应修改要求：若传入 editInstruction（用户修改要求），必须在满足上述规范的前提下准确体现该要求。',
  '8. 步数与排版：按原料复杂程度自然控制在 3~8 步（最多不超过 10 步），不要把简单动作拆得太碎，也不要把全程糊成一大段；每条直接写操作正文，不要在开头自己加「1.」「第一步」等序号。',
].join('\n');

const PRODUCTION_STEPS_OUTPUT_FORMAT_SUFFIX = [
  '',
  '【系统输出格式要求（由系统自动附加）】',
  '仅输出纯 JSON，不要包含 Markdown 代码块或任何额外解释，结构必须严格为：',
  '{"steps":[{"instruction":"单步操作正文（不含开头序号，不超过 400 字）"}]}',
  '数组总条数 2~12 条。',
].join('\n');

export function composeProductionStepsSystemPrompt(basePrompt: string): string {
  const trimmed = String(basePrompt ?? '').trim();
  const body = trimmed || DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT;
  return `${body}\n${PRODUCTION_STEPS_OUTPUT_FORMAT_SUFFIX}`;
}

export interface PersistedDraftItemForSteps {
  id: string;
  name: string;
  itemType: string;
  weightG?: number;
  preparationState: string | null;
  preparationStateLabel?: string | null;
  category: string | null;
  preparationMethod: string | null;
  physicalForm?: string | null;
  isOilBased?: boolean;
}

export interface GenerateProductionStepsResult {
  draftId: string;
  productionSteps: ProductionStep[];
  source: 'AI' | 'RULE';
  provider: string | null;
  fallbackReason?: string | null;
}

const COOKED_STATES = new Set(['COOKED', 'STEAMED', 'BOILED']);
const DRIED_STATES = new Set(['DRIED', 'AIR_DRIED', 'FREEZE_DRIED']);

export function normalizePreparationLabel(
  state: string | null | undefined,
  stateLabel?: string | null,
): string {
  const upper = String(state ?? '')
    .trim()
    .toUpperCase();
  if (upper === 'RAW') return '生鲜（按生重称量）';
  if (upper === 'COOKED') return '熟制（预煮晾凉后按熟重称量）';
  if (upper === 'STEAMED') return '清蒸熟制（蒸熟晾凉后按熟重称量）';
  if (upper === 'BOILED') return '水煮熟制（煮熟沥水晾凉后按熟重称量）';
  if (upper === 'DRIED') return '干制品（按干重称量）';
  if (upper === 'AIR_DRIED') return '风干制品（按干重称量）';
  if (upper === 'FREEZE_DRIED') return '冻干制品';
  if (upper === 'SOAKED') return '泡发形态';
  if (upper === 'OIL') return '油脂类';
  if (upper === 'POWDER') return '粉剂';
  if (upper === 'CONCENTRATE') return '浓缩液/提取物';
  if (upper === 'CANNED') return '罐头/即食成品';
  if (upper === 'SUPPLEMENT') return '营养补剂';
  const customLabel = String(stateLabel ?? '').trim();
  if (customLabel) return customLabel;
  return upper ? upper : '按配方标准形态';
}

export function normalizeCategoryLabel(
  category: string | null | undefined,
): string | null {
  const upper = String(category ?? '')
    .trim()
    .toUpperCase();
  if (!upper) return null;
  const map: Record<string, string> = {
    MEAT: '肉类',
    ORGAN: '内脏',
    SEAFOOD: '水产海鲜',
    VEGETABLE: '蔬菜',
    FRUIT: '水果',
    GRAIN: '谷物/豆类',
    DAIRY: '乳制品',
    EGG: '蛋类',
    OIL: '油脂',
    SUPPLEMENT: '营养补剂',
    OTHER: '其他食材',
  };
  return map[upper] ?? upper;
}

export function normalizePhysicalFormLabel(
  physicalForm: string | null | undefined,
  isOilBased?: boolean,
): string | null {
  const upper = String(physicalForm ?? '')
    .trim()
    .toUpperCase();
  if (!upper) {
    return isOilBased ? '油剂（直接加入）' : null;
  }
  if (upper === 'TABLET') return '片剂（需压碎或磨粉）';
  if (upper === 'CAPSULE') {
    return isOilBased
      ? '油剂胶囊（需剪开挤出油液）'
      : '非油剂/粉剂胶囊（需拆开胶囊壳倒出粉末，不要写成挤出）';
  }
  if (upper === 'POWDER') return '粉剂（直接加入）';
  if (upper === 'LIQUID') {
    return isOilBased ? '液体油剂（直接加入）' : '液体（直接加入）';
  }
  return upper;
}

/**
 * 清除模型偶发自带的开头序号（例如「1. 」「第一步：」「（2）」），避免与前端编号重复。
 */
export function stripLeadingStepPrefix(instruction: string): string {
  let text = String(instruction ?? '').trim();
  if (!text) return '';
  text = text
    .replace(
      /^(?:第\s*[0-9一二三四五六七八九十百]+\s*步|步骤\s*[0-9一二三四五六七八九十百]+)\s*[:：.、)）-]?\s*/u,
      '',
    )
    .replace(/^[（(]\s*\d{1,2}\s*[)）]\s*[:：.、-]?\s*/u, '')
    .replace(/^\d{1,2}\s*[.、:：]\s*/u, '')
    .replace(/^[-•·]\s+/u, '')
    .trim();
  return text;
}

/**
 * 清洗、校验并结构化生成出的制作步骤（不强制追加保存/烹饪备注）。
 */
export function normalizeGeneratedProductionSteps(
  steps: Array<{ instruction: string }>,
): ProductionStep[] {
  const cleaned = steps
    .map((step) => stripLeadingStepPrefix(step.instruction))
    .filter((text) => text.length > 0);

  const structured = cleaned.slice(0, 50).map((instruction, index) => ({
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

function formatItemWithPrep(item: PersistedDraftItemForSteps): string {
  const prep = String(item.preparationMethod ?? '').trim();
  return prep ? `${item.name}（${prep}）` : item.name;
}

function isOilFood(item: PersistedDraftItemForSteps): boolean {
  const state = String(item.preparationState ?? '').toUpperCase();
  const cat = String(item.category ?? '').toUpperCase();
  return state === 'OIL' || cat === 'OIL' || Boolean(item.isOilBased);
}

/**
 * 按当前草稿真实落库食材 + 营养档案形态生成家庭厨房确定性步骤（AI 不可用或异常时兜底）。
 *
 * 口径与 AI 默认提示词完全一致：
 * - 严格跟随生/熟档案自适应（熟档预煮晾凉按熟重；生档生制按生重不加热）；
 * - 绝不写任何具体克重或补剂用量；
 * - 写到全部原料与补剂充分搅拌均匀为止，不附加储存/烹饪尾注。
 */
export function buildDeterministicProductionSteps(
  items: PersistedDraftItemForSteps[],
  options?: { editInstruction?: string },
): ProductionStep[] {
  const foodItems = items.filter((item) => item.itemType !== 'SUPPLEMENT');
  const supplementItems = items.filter(
    (item) => item.itemType === 'SUPPLEMENT',
  );

  const cookedFoodList = foodItems.filter(
    (item) =>
      !isOilFood(item) &&
      COOKED_STATES.has(String(item.preparationState ?? '').toUpperCase()),
  );
  const rawFoodList = foodItems.filter(
    (item) =>
      !isOilFood(item) &&
      String(item.preparationState ?? '').toUpperCase() === 'RAW',
  );
  const driedFoodList = foodItems.filter(
    (item) =>
      !isOilFood(item) &&
      DRIED_STATES.has(String(item.preparationState ?? '').toUpperCase()),
  );
  const oilFoodList = foodItems.filter((item) => isOilFood(item));
  const otherFoodList = foodItems.filter((item) => {
    if (isOilFood(item)) return false;
    const state = String(item.preparationState ?? '').toUpperCase();
    return (
      !COOKED_STATES.has(state) && state !== 'RAW' && !DRIED_STATES.has(state)
    );
  });

  const instructions: string[] = [];

  if (cookedFoodList.length > 0) {
    const desc = cookedFoodList.map(formatItemWithPrep).join('、');
    instructions.push(
      `将需要熟制的食材（${desc}）清洗处理后蒸熟或煮熟并沥干水分，彻底晾凉至不烫手，再按熟重称量，视质地切碎、压泥或打碎备用。`,
    );
  }

  if (rawFoodList.length > 0) {
    const desc = rawFoodList.map(formatItemWithPrep).join('、');
    instructions.push(
      `将生鲜食材（${desc}）清洗沥干，按生重称量后切块、绞碎、切碎或打碎备用（生制处理，不额外加热）。`,
    );
  }

  if (driedFoodList.length > 0) {
    const desc = driedFoodList.map(formatItemWithPrep).join('、');
    instructions.push(
      `将干制食材（${desc}）按干重称量，按食材特性磨粉、打碎或泡发处理备用。`,
    );
  }

  if (otherFoodList.length > 0) {
    const desc = otherFoodList.map(formatItemWithPrep).join('、');
    instructions.push(
      `按配方称取其余食材（${desc}），视质地切碎或整理备用。`,
    );
  }

  if (supplementItems.length > 0 || oilFoodList.length > 0) {
    const suppParts: string[] = [];
    const tablets = supplementItems
      .filter(
        (item) => String(item.physicalForm ?? '').toUpperCase() === 'TABLET',
      )
      .map((item) => item.name);
    const oilCapsules = supplementItems
      .filter(
        (item) =>
          String(item.physicalForm ?? '').toUpperCase() === 'CAPSULE' &&
          Boolean(item.isOilBased),
      )
      .map((item) => item.name);
    const dryCapsules = supplementItems
      .filter(
        (item) =>
          String(item.physicalForm ?? '').toUpperCase() === 'CAPSULE' &&
          !item.isOilBased,
      )
      .map((item) => item.name);
    const directSupps = supplementItems
      .filter((item) => {
        const form = String(item.physicalForm ?? '').toUpperCase();
        return form !== 'TABLET' && form !== 'CAPSULE';
      })
      .map((item) => item.name);

    if (tablets.length > 0) {
      suppParts.push(`${tablets.join('、')}压碎或磨成细粉`);
    }
    if (oilCapsules.length > 0) {
      suppParts.push(`${oilCapsules.join('、')}剪开挤出油液`);
    }
    if (dryCapsules.length > 0) {
      suppParts.push(`${dryCapsules.join('、')}拆开胶囊壳倒出粉末`);
    }
    if (directSupps.length > 0) {
      suppParts.push(`${directSupps.join('、')}按配方直接备齐`);
    }
    if (oilFoodList.length > 0) {
      suppParts.push(
        `油脂类原料（${oilFoodList.map((item) => item.name).join('、')}）按配方备齐`,
      );
    }
    if (suppParts.length > 0) {
      instructions.push(`准备营养补剂与油脂：${suppParts.join('；')}。`);
    }
  }

  const editNote = options?.editInstruction?.trim();
  if (editNote) {
    instructions.push(`按调整要求处理：${editNote}`);
  }

  if (cookedFoodList.length > 0) {
    instructions.push(
      '确认预煮食材已彻底晾凉至不烫手后，将所有处理好的食材、油脂与营养补剂放入大盆中，充分搅拌混合均匀即可。',
    );
  } else {
    instructions.push(
      '将所有处理好的食材、油脂与营养补剂放入大盆中，充分搅拌混合均匀即可。',
    );
  }

  return normalizeGeneratedProductionSteps(
    instructions.map((instruction) => ({ instruction })),
  );
}

/**
 * 定制与产品线共用的「制作步骤唯一事实源（SSOT）」服务。
 *
 * 硬规则：
 * 1. 只读取草稿当下真实落库的 `DesignRecipeItem`、`Ingredient.physicalForm` 与 `NutritionFood.preparationState`；
 *    绝不读取 Agent 会话 `selection` 或对话历史；
 * 2. 不向模型传递具体克重，面向家庭厨房场景，严格按生/熟档案自适应；
 * 3. 主流程写到所有食材与补剂搅拌均匀为止，不附加重复的储存/烹饪尾注。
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
            ingredient: {
              select: {
                name: true,
                type: true,
                physicalForm: true,
                isOilBased: true,
              },
            },
            nutritionFood: {
              select: {
                displayNameZh: true,
                name: true,
                preparationState: true,
                preparationStateLabel: true,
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
          preparationStateLabel:
            item.nutritionFood?.preparationStateLabel ?? null,
          category: item.nutritionFood?.category ?? null,
          preparationMethod: item.preparationMethod ?? null,
          physicalForm: item.ingredient?.physicalForm ?? null,
          isOilBased: Boolean(item.ingredient?.isOilBased),
        };
      },
    );

    if (items.length === 0) {
      throw new BadRequestException('草稿中还没有任何原料，无法生成制作步骤');
    }

    const existingSteps = readProductionSteps(draft.productionStepsJson);
    const editInstruction = options?.editInstruction?.trim() || undefined;
    const startedAt = Date.now();
    let fallbackReason: string | null = null;

    if (this.providerConfig) {
      try {
        const config = await this.providerConfig.getEnabledDeepSeekRuntimeConfig(
          {
            purpose: RECIPE_PRODUCTION_STEPS_PURPOSE,
            fallbackToAnyPurpose: true,
          },
        );
        const configuredTimeout = Number(config.requestTimeoutMs);
        const requestTimeoutMs =
          Number.isFinite(configuredTimeout) && configuredTimeout > 0
            ? Math.min(
                Math.max(configuredTimeout, MIN_PRODUCTION_STEPS_TIMEOUT_MS),
                MAX_PRODUCTION_STEPS_TIMEOUT_MS,
              )
            : DEFAULT_PRODUCTION_STEPS_TIMEOUT_MS;
        const basePrompt = this.promptConfig
          ? await this.promptConfig.getEffectivePrompt(
              RECIPE_PRODUCTION_STEPS_PURPOSE,
              DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT,
            )
          : DEFAULT_PRODUCTION_STEPS_SYSTEM_PROMPT;
        const systemPrompt = composeProductionStepsSystemPrompt(basePrompt);
        const parsed = await callDeepSeekJson({
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey: config.apiKey,
          requestTimeoutMs,
          temperature: 0.3,
          extraBody: { thinking: { type: 'disabled' } },
          maxTokens: 1500,
          systemPrompt,
          userPayload: {
            recipeName: draft.name,
            editInstruction: editInstruction ?? null,
            // 仅在局部微调时传入现有步骤，避免全量重写被旧风格污染
            existingSteps: editInstruction
              ? existingSteps.map((s) => s.instruction)
              : null,
            ingredients: items.map((item) => ({
              name: item.name,
              type: item.itemType,
              category: item.category,
              categoryLabel: normalizeCategoryLabel(item.category),
              preparationState: item.preparationState,
              preparationLabel: normalizePreparationLabel(
                item.preparationState,
                item.preparationStateLabel,
              ),
              physicalForm: item.physicalForm ?? null,
              physicalFormLabel: normalizePhysicalFormLabel(
                item.physicalForm,
                item.isOilBased,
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
          const steps = normalizeGeneratedProductionSteps(normalized);
          this.logger.log(
            `[ProductionSteps] 生成完成 draftId=${draft.id} provider=${config.provider} model=${config.model} 耗时=${Date.now() - startedAt}ms 步数=${steps.length} 原料=${items.length} 微调=${Boolean(editInstruction)}`,
          );
          return {
            draftId: draft.id,
            productionSteps: steps,
            source: 'AI',
            provider: config.provider,
            fallbackReason: null,
          };
        }
        fallbackReason = 'AI 返回的步骤条数不足或格式异常';
        this.logger.warn(
          `[ProductionSteps] ${fallbackReason}，降级为规则生成 draftId=${draft.id}`,
        );
      } catch (error) {
        fallbackReason =
          error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `[ProductionSteps] AI 生成降级为规则生成 draftId=${draft.id}: ${fallbackReason}`,
        );
      }
    } else {
      fallbackReason = '未配置可用的 AI 模型服务';
    }

    const steps = buildDeterministicProductionSteps(items, { editInstruction });
    return {
      draftId: draft.id,
      productionSteps: steps,
      source: 'RULE',
      provider: null,
      fallbackReason,
    };
  }
}
