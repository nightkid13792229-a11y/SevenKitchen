import { BadRequestException, Injectable, Optional } from '@nestjs/common';

import { AgentPromptConfigService } from '../nutrition-governance/agent-prompt-config.service';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import { callDeepSeekJson } from './deepseek-chat';
import { getForbiddenClaimPatterns, scanForbiddenClaims } from './recipe-copywriting-compliance';

/**
 * 食谱命名（2026-10-27 第二阶段）。
 *
 * 与 `recipe-copywriting.service.ts` 同构：一次性调用，不建会话、不写库。
 * 区别只有两点：
 *   · 输出是**名字候选**而不是文案；
 *   · 温度更高（0.7），因为名字需要发散，文案需要稳。
 *
 * 硬约束只有一条：**每个名字 ≤ 12 字**（全角计）。
 * 标签是 70mm 纸、5mm 字号、单行不换行，61mm 可用宽度装不下第 13 个字——
 * 超长的候选直接丢弃，不做截断（截断会造出一个意思不通的词）。
 */

export const RECIPE_NAMING_AGENT_PURPOSE = 'RECIPE_NAMING';

/**
 * 命名没有单独配置时，复用这些用途的模型配置。
 *
 * 为什么不是回退到 `DEFAULT`：`DEFAULT_AGENT_PURPOSE = 'DEFAULT'` 只是一个
 * 名义上的兜底，生产库**从来没有这一行**（只有 RECIPE_DESIGN / RECIPE_COPYWRITING
 * 等具名用途）。所以"回退到默认"实际上等于"没有配置"，按钮永远是灰的。
 * 这里按顺序找一个**确实存在**的文本模型用途。
 */
const RECIPE_NAMING_FALLBACK_PURPOSES = ['RECIPE_COPYWRITING', 'RECIPE_DESIGN'];

/** 名称硬上限：与生产标签的单行宽度对齐。 */
export const RECIPE_NAME_MAX_LENGTH = 12;

export interface RecipeNamingFoodItem {
  name: string;
  ratio: number | null;
  category?: string | null;
}

export interface RecipeNamingInput {
  foodItems: RecipeNamingFoodItem[];
  energyDensityKcalPerKg?: number | null;
  moisturePercent?: number | null;
  proteinPercentDm?: number | null;
  fatPercentDm?: number | null;
  lifeStageLabels: string[];
  currentName?: string | null;
  /** 已在架的产品线名字或同订单/同犬历史食谱名：模型据此避重，服务端再兜一次 */
  existingNames?: string[];
  /** 前端「换一批」时传入已展示过的候选名，避免重复出词 */
  excludeNames?: string[];
  /** ORDER 定制单不带竖线，走 12 字以内自然短语规则 */
  designMode?: 'CATALOG' | 'ORDER';
  dogName?: string | null;
}

export interface OrderNamingIngredientGroups {
  mainProteins: string[];
  mainCarbs: string[];
  vegetablesAndFruits: string[];
  excluded: string[];
}

const EXCLUDED_ORDER_NAMING_CATEGORIES = new Set([
  'ORGAN',
  'OIL',
  'NUTS',
  'SEASONING',
  'SUPPLEMENT',
]);

const ORGAN_FALLBACK_KEYWORDS = [
  '肝',
  '心',
  '胗',
  '肾',
  '肚',
  '肺',
  '脾',
  '脑',
  '胰',
  '腰',
  '肠',
];

const OIL_OR_SEASONING_FALLBACK_KEYWORDS = [
  '油',
  '食盐',
  '海盐',
  '碘盐',
  '精盐',
  '低钠盐',
  '葵花籽',
  '亚麻籽',
  '奇亚籽',
  '南瓜籽',
  '黑芝麻',
  '白芝麻',
  '芝麻',
  '核桃',
  '杏仁',
  '蛋壳粉',
  '海藻粉',
  '鱼油',
];

const CARB_FALLBACK_KEYWORDS = [
  '米',
  '麦',
  '藜麦',
  '燕麦',
  '糙米',
  '小米',
  '大米',
  '玉米',
  '荞麦',
  '薏米',
  '红薯',
  '紫薯',
  '土豆',
  '马铃薯',
  '山药',
  '芋头',
  '莲藕',
  '面',
];

const STARCHY_VEG_KEYWORDS = [
  '红薯',
  '紫薯',
  '土豆',
  '马铃薯',
  '山药',
  '南瓜',
  '芋头',
  '莲藕',
];

const AQUATIC_KEYWORDS = [
  '三文鱼',
  '鳕鱼',
  '青花鱼',
  '鲅鱼',
  '马鲛鱼',
  '秋刀鱼',
  '沙丁鱼',
  '龙利鱼',
  '巴沙鱼',
  '鲈鱼',
  '多春鱼',
  '比目鱼',
  '带鱼',
  '黄鱼',
  '鲫鱼',
  '鲤鱼',
  '金枪鱼',
  '凤尾鱼',
  '虾',
  '青口贝',
  '贻贝',
  '扇贝',
  '牡蛎',
  '生蚝',
  '花蛤',
  '蟹',
];

const MEAT_SPECIES_FALLBACK_RULES: Array<{
  keywords: string[];
  commonName: string;
}> = [
  { keywords: ['火鸡'], commonName: '火鸡肉' },
  {
    keywords: ['牛霖', '牛里脊', '牛腱', '牛腩', '牛腿', '牛肩', '牛上脑', '肥牛', '牛肉'],
    commonName: '牛肉',
  },
  {
    keywords: ['鸡胸', '鸡小胸', '鸡腿', '鸡肉', '乌鸡', '鸡柳', '鸡翅'],
    commonName: '鸡肉',
  },
  {
    keywords: ['鸭胸', '鸭腿', '鸭肉', '鸭脯'],
    commonName: '鸭肉',
  },
  {
    keywords: ['猪里脊', '猪瘦肉', '猪腿', '猪梅花', '猪通脊', '猪肉', '猪排'],
    commonName: '猪肉',
  },
  {
    keywords: ['羊腿', '羊里脊', '羊腩', '羊肉'],
    commonName: '羊肉',
  },
  {
    keywords: ['兔里脊', '兔腿', '兔背', '兔排', '兔胸', '兔腰', '兔肉'],
    commonName: '兔肉',
  },
  { keywords: ['鹿肉', '鹿腿', '鹿里脊'], commonName: '鹿肉' },
  { keywords: ['鹅肉', '鹅胸', '鹅腿'], commonName: '鹅肉' },
  { keywords: ['鸵鸟'], commonName: '鸵鸟肉' },
  { keywords: ['袋鼠'], commonName: '袋鼠肉' },
  { keywords: ['马肉'], commonName: '马肉' },
  { keywords: ['鹌鹑'], commonName: '鹌鹑肉' },
  { keywords: ['鸽子', '乳鸽'], commonName: '鸽肉' },
];

/**
 * 判断配方是否符合「低脂」条件（与商品自动打标同源的湿基脂肪标准）。
 * 湿基脂肪 = 干物质脂肪% × (1 − 水分%)：
 *   水分 < 20% → ≤ 9%
 *   20% ≤ 水分 ≤ 65% → ≤ 7%
 *   水分 > 65%（鲜食常态）→ ≤ 4%
 * 若缺少水分数据但干物质脂肪 ≤ 14%，按鲜食约 70% 水分折算同样视为低脂。
 */
export function isLowFatRecipeForNaming(input: {
  moisturePercent?: number | null;
  fatPercentDm?: number | null;
}): boolean {
  const fatDm = Number(input.fatPercentDm);
  if (!Number.isFinite(fatDm) || fatDm <= 0) {
    return false;
  }
  const moisture = Number(input.moisturePercent);
  if (Number.isFinite(moisture) && moisture > 0 && moisture < 100) {
    const fatWet = fatDm * (1 - moisture / 100);
    const limit = moisture < 20 ? 9 : moisture <= 65 ? 7 : 4;
    return fatWet <= limit;
  }
  return fatDm <= 14;
}

/**
 * 把原料库里的专业部位名/后厨状态名清洗为面向顾客的通俗食材名。
 * 例：「去脂牛霖（生）」→「牛肉」，「去皮去骨鸡胸肉」→「鸡肉」，「鲜香菇（切丁）」→「香菇」。
 */
export function toCommonNamingFoodName(
  rawName: string,
  category?: string | null,
): string {
  const cleaned = String(rawName ?? '')
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(
      /生鲜|鲜活|熟制|蒸熟|煮熟|水煮|清蒸|烘烤|去皮|带皮|去骨|无骨|带骨|去脂|去筋|精瘦|冷冻|冷藏|冰鲜|鲜肉|切丁|切块|打碎|切碎|剁碎|成泥|肉糜|肉末|新鲜/g,
      '',
    )
    .replace(/^鲜(?=.{2,})/, '')
    .trim();

  if (!cleaned) return '';

  const upperCat = String(category ?? '').trim().toUpperCase();

  // 水产保持常见鱼虾名称（如三文鱼、鳕鱼、虾仁、青口贝）
  const matchedAquatic = AQUATIC_KEYWORDS.find((kw) => cleaned.includes(kw));
  if (upperCat === 'AQUATIC' || matchedAquatic) {
    if (matchedAquatic === '虾' && cleaned.includes('虾仁')) return '虾仁';
    return matchedAquatic ?? cleaned;
  }

  // 禽畜肉类统一转为通俗肉名
  if (
    !cleaned.includes('羊肚菌') &&
    !cleaned.includes('牛油果') &&
    !cleaned.includes('鸡头米') &&
    !cleaned.includes('蛋')
  ) {
    for (const rule of MEAT_SPECIES_FALLBACK_RULES) {
      if (rule.keywords.some((kw) => cleaned.includes(kw))) {
        return rule.commonName;
      }
    }
  }

  return cleaned;
}

function isExcludedOrderNamingItem(item: RecipeNamingFoodItem): boolean {
  const upperCat = String(item.category ?? '').trim().toUpperCase();
  if (upperCat && EXCLUDED_ORDER_NAMING_CATEGORIES.has(upperCat)) {
    return true;
  }
  const raw = String(item.name ?? '').trim();
  if (!raw) return true;
  if (
    OIL_OR_SEASONING_FALLBACK_KEYWORDS.some((kw) => raw.includes(kw)) ||
    raw === '盐'
  ) {
    return true;
  }
  if (
    !raw.includes('羊肚菌') &&
    !raw.includes('香肠') &&
    !raw.includes('火腿肠') &&
    ORGAN_FALLBACK_KEYWORDS.some((kw) => raw.includes(kw))
  ) {
    return true;
  }
  return false;
}

function resolveNamingRole(
  item: RecipeNamingFoodItem,
): 'PROTEIN' | 'CARB' | 'VEG_FRUIT' | 'OTHER' {
  const upperCat = String(item.category ?? '').trim().toUpperCase();
  if (upperCat === 'PROTEIN' || upperCat === 'AQUATIC') return 'PROTEIN';
  if (upperCat === 'CARB') return 'CARB';
  if (
    upperCat === 'VEGETABLE' ||
    upperCat === 'MUSHROOM' ||
    upperCat === 'FRUIT' ||
    upperCat === 'LEGUME'
  ) {
    return 'VEG_FRUIT';
  }
  if (upperCat === 'EGG' || upperCat === 'DAIRY') return 'OTHER';

  const raw = String(item.name ?? '').trim();
  if (AQUATIC_KEYWORDS.some((kw) => raw.includes(kw))) return 'PROTEIN';
  if (
    !raw.includes('羊肚菌') &&
    !raw.includes('牛油果') &&
    !raw.includes('蛋') &&
    MEAT_SPECIES_FALLBACK_RULES.some((rule) =>
      rule.keywords.some((kw) => raw.includes(kw)),
    )
  ) {
    return 'PROTEIN';
  }
  if (CARB_FALLBACK_KEYWORDS.some((kw) => raw.includes(kw))) return 'CARB';
  return 'VEG_FRUIT';
}

/**
 * 把定制配方原料按占比排序、自动排除内脏/油脂/食盐/补剂，并转为通俗食材分组。
 */
export function groupOrderNamingIngredients(
  foodItems: RecipeNamingFoodItem[],
): OrderNamingIngredientGroups {
  const sorted = [...(foodItems ?? [])].sort(
    (left, right) => Number(right.ratio ?? 0) - Number(left.ratio ?? 0),
  );

  const mainProteins: string[] = [];
  const mainCarbs: string[] = [];
  const vegetablesAndFruits: string[] = [];
  const excluded: string[] = [];

  const pushUnique = (target: string[], value: string) => {
    if (value && !target.includes(value)) {
      target.push(value);
    }
  };

  for (const item of sorted) {
    if (isExcludedOrderNamingItem(item)) {
      pushUnique(excluded, text(item.name));
      continue;
    }
    const commonName = toCommonNamingFoodName(item.name, item.category);
    if (!commonName) continue;

    const role = resolveNamingRole(item);
    if (role === 'PROTEIN') {
      pushUnique(mainProteins, commonName);
    } else if (role === 'CARB') {
      pushUnique(mainCarbs, commonName);
    } else if (role === 'VEG_FRUIT') {
      pushUnique(vegetablesAndFruits, commonName);
    }
  }

  // 无谷物碳水时，若蔬菜里有南瓜/红薯/山药等淀粉类根茎，也归为主碳水候选
  if (mainCarbs.length === 0) {
    const starchy = vegetablesAndFruits.filter((name) =>
      STARCHY_VEG_KEYWORDS.some((kw) => name.includes(kw)),
    );
    for (const name of starchy) {
      pushUnique(mainCarbs, name);
    }
  }

  return {
    mainProteins: mainProteins.slice(0, 3),
    mainCarbs: mainCarbs.slice(0, 3),
    vegetablesAndFruits: vegetablesAndFruits.slice(0, 4),
    excluded,
  };
}

export interface RecipeNameCandidate {
  name: string;
  valuePoint: string;
  ingredients: string;
  /** 已不再要求模型输出，保留字段兼容历史响应 */
  reason: string;
  /** 命中了现有禁用词表：保留候选但提醒，不拒绝（词表尚未完善） */
  complianceWarning: boolean;
  /** 与在架食谱同名 */
  duplicate: boolean;
}

export interface RecipeNamingResult {
  candidates: RecipeNameCandidate[];
  provider: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

@Injectable()
export class RecipeNamingService {
  constructor(
    private readonly agentProviderConfigService: AgentProviderConfigService,
    @Optional()
    private readonly agentPromptConfigService?: AgentPromptConfigService,
  ) {}

  async isAvailable(): Promise<boolean> {
    try {
      await this.resolveRuntimeConfig();
      return true;
    } catch {
      return false;
    }
  }

  /** 依次尝试：命名专用配置 → 文案/设计用途 → 名义默认（会抛原始错误） */
  private async resolveRuntimeConfig() {
    const purposes = [
      RECIPE_NAMING_AGENT_PURPOSE,
      ...RECIPE_NAMING_FALLBACK_PURPOSES,
    ];
    let lastError: unknown = null;
    for (const purpose of purposes) {
      try {
        return await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig(
          { purpose, fallbackToDefault: false },
        );
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) throw lastError;
    throw new BadRequestException('DeepSeek Agent 设置未启用');
  }

  async generate(input: RecipeNamingInput): Promise<RecipeNamingResult> {
    const config = await this.resolveRuntimeConfig();

    const startedAt = Date.now();
    let promptTokens = 0;
    let completionTokens = 0;
    let retries = 0;
    const isOrderMode = input.designMode === 'ORDER';
    const promptPurpose = isOrderMode
      ? 'RECIPE_NAMING_ORDER'
      : 'RECIPE_NAMING_CATALOG';
    const defaultPrompt = buildRecipeNamingSystemPrompt(input.designMode);
    const systemPrompt = this.agentPromptConfigService
      ? await this.agentPromptConfigService.getEffectivePrompt(
          promptPurpose,
          defaultPrompt,
        )
      : defaultPrompt;

    const avoidDuplicateNames = Array.from(
      new Set(
        [...(input.existingNames ?? []), ...(input.excludeNames ?? [])]
          .map((item) => text(item))
          .filter(Boolean),
      ),
    );
    const isLowFat = isLowFatRecipeForNaming({
      moisturePercent: input.moisturePercent,
      fatPercentDm: input.fatPercentDm,
    });
    const orderNamingContext = isOrderMode
      ? {
          ...groupOrderNamingIngredients(input.foodItems),
          isLowFat,
        }
      : null;

    const parsed = await callDeepSeekJson({
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: config.apiKey,
      requestTimeoutMs: config.requestTimeoutMs,
      systemPrompt,
      temperature: isOrderMode ? 0.4 : 0.7,
      /**
       * 起名是用户盯着转圈的动作，必须快（2026-11-07）。
       *
       * 生产实测：开着思考模式一次 21.6 秒——模型先写一段没人看的推理再给结果。
       * 项目里识别类 / 采购复核的调用都显式关掉，这里补上同一开关。
       */
      extraBody: { thinking: { type: 'disabled' } },
      /** 只要两条名字，512 够用；给了上限才有「刹车」 */
      maxTokens: 512,
      onUsage: (usage) => {
        promptTokens += usage.promptTokens;
        completionTokens += usage.completionTokens;
      },
      onRetry: () => {
        retries += 1;
      },
      userPayload: {
        task: isOrderMode
          ? 'generate_custom_order_recipe_names'
          : 'generate_recipe_names',
        designMode: input.designMode ?? 'CATALOG',
        ...(avoidDuplicateNames.length ? { avoidDuplicateNames } : {}),
        ...(orderNamingContext ? { orderNamingContext } : {}),
        recipe: {
          foodItems: input.foodItems,
          energyDensityKcalPerKg: input.energyDensityKcalPerKg ?? null,
          moisturePercent: input.moisturePercent ?? null,
          proteinPercentDm: input.proteinPercentDm ?? null,
          fatPercentDm: input.fatPercentDm ?? null,
          lifeStages: input.lifeStageLabels,
          currentName: input.currentName ?? null,
        },
        maxLength: RECIPE_NAME_MAX_LENGTH,
        forbiddenPatterns: getForbiddenClaimPatterns(),
      },
    });

    /**
     * 命名是用户要盯着转圈的动作，耗时值得留痕：
     * 耗时 / token 用量 / 是否重试 —— 下次再慢，直接从这一行看出卡在哪。
     */
    console.log(
      `[RecipeNaming] provider=${config.provider} model=${config.model} 耗时=${Date.now() - startedAt}ms prompt=${promptTokens} completion=${completionTokens} 重试=${retries}`,
    );

    const hasFatData =
      input.fatPercentDm !== null &&
      input.fatPercentDm !== undefined &&
      Number.isFinite(Number(input.fatPercentDm));

    return {
      candidates: this.normalizeCandidates(
        parsed,
        input.existingNames ?? [],
        input.designMode,
        { hasFatData, isLowFat },
      ),
      provider: config.provider,
    };
  }

  private normalizeCandidates(
    parsed: Record<string, unknown>,
    existingNames: string[],
    designMode?: 'CATALOG' | 'ORDER',
    nutritionFlags?: { hasFatData: boolean; isLowFat: boolean },
  ): RecipeNameCandidate[] {
    const taken = new Set(existingNames.map((name) => name.trim()));
    const seen = new Set<string>();
    const raw = Array.isArray(parsed.candidates) ? parsed.candidates : [];

    const candidates = raw
      .map((item) => {
        const source = (item ?? {}) as Record<string, unknown>;
        const name = text(source.name);
        if (!name || seen.has(name)) return null;
        seen.add(name);
        // 超长的直接丢，不截断
        if ([...name].length > RECIPE_NAME_MAX_LENGTH) return null;
        // 定制命名严禁使用竖线分隔（自然短语）
        if (designMode === 'ORDER' && /[|｜]/.test(name)) return null;

        const complianceWarning = scanForbiddenClaims(name).length > 0;
        // 定制单直接过滤合规违禁词，避免一键收尾或候选误采
        if (designMode === 'ORDER' && complianceWarning) return null;
        // 定制单未满足低脂标准时，拦截「低脂/轻脂」误标
        if (
          designMode === 'ORDER' &&
          nutritionFlags?.hasFatData &&
          !nutritionFlags.isLowFat &&
          /[低轻]脂/.test(name)
        ) {
          return null;
        }

        return {
          name,
          valuePoint: text(source.valuePoint),
          ingredients: text(source.ingredients),
          reason: text(source.reason),
          complianceWarning,
          // 不依赖模型自觉：服务端再比一次，重名必须显式标出来
          duplicate: taken.has(name),
        } satisfies RecipeNameCandidate;
      })
      .filter((item): item is RecipeNameCandidate => item !== null);

    if (candidates.length === 0) {
      throw new BadRequestException(
        designMode === 'ORDER'
          ? 'AI 没能给出可用的定制命名（需 12 字以内合规自然短语且不含竖线），请重试'
          : 'AI 没能给出可用的名字（可能都超了 12 字），请重试',
      );
    }

    return candidates;
  }
}

export function buildRecipeNamingSystemPrompt(
  designMode: 'CATALOG' | 'ORDER' = 'CATALOG',
): string {
  if (designMode === 'ORDER') {
    return [
      '你是宠物定制鲜食的食谱命名助手。这个名字只给下单的这位家长看，并印在定制包装单行标签上，要求朴实、直白、一眼看懂主料，不需要营销润色。',
      '',
      '格式要求：自然中文短语（绝对不要使用竖线 | 或 ｜）。',
      '  · 字数：硬上限 ≤' +
        RECIPE_NAME_MAX_LENGTH +
        ' 个字，优先控制在 5～10 字，简短利落。',
      '  · 核心构成：必须体现「主蛋白 + 主碳水（若配方无碳水则换占比最高的核心蔬果）」，可按需再带 1 种副蛋白或亮眼配菜，总计 2～3 种食材即可，不要堆砌。',
      '  · 肉类用通俗肉名：优先用 orderNamingContext 中已整理好的通俗食材名（如牛肉、鸡肉、鸭肉、猪肉、羊肉、兔肉、鹿肉、火鸡肉、三文鱼、鳕鱼），不要写生僻部位词（如牛霖、鸡小胸）或后厨处理词（如去皮、去脂、生鲜）。',
      '  · 不强加结尾词：不要刻意加「餐」「饭」「鲜食餐」「营养餐」等后缀，直接以食材组合收尾即可（例如：牛肉小米南瓜、牛肉三文鱼小米、鸡肉山药西兰花）。',
      '  · 低脂标识：只有当 orderNamingContext.isLowFat 为 true（配方本身脂肪偏低）时，可在 2 条候选中给出 1 条以「低脂」开头的名称（例如：低脂牛肉小米南瓜、低脂鸡肉红薯）；为 false 时严禁写「低脂」「轻脂」。',
      '',
      '严格禁止：',
      '  · 不写内脏（肝/心/胗等）、油脂、坚果种子、食盐与营养补剂；',
      '  · 不生造文艺或修饰词（如「暖鲜餐」「润养餐」「沁鲜」「膳美」）；',
      '  · 不虚构烹饪方式或形态（如「清蒸」「慢炖」「泥饭」「烩饭」）；',
      '  · 不写疾病名、器官调理词（护肝/护肾/护胰/养胃/美毛等）、医疗/功效宣称（治疗/改善/预防/低敏/处方/排毒）、数字与百分比；',
      '  · 不加狗狗名字或「XX定制」（包装标签左上角已单独印有狗名）；',
      '  · 不得与 avoidDuplicateNames 中的已有名称重复。',
      '',
      '输出 JSON：{"candidates":[{"name":"…"},{"name":"…"}]}，正好 2 条，只写 name 字段。',
      '两条保持简洁实用：当 isLowFat 为 true 时一条带「低脂」开头、一条纯食材；否则一条 2 种核心食材、一条 3 种食材组合。',
    ].join('\n');
  }
  return [
    '你是宠物鲜食工作室的命名编辑，给一道已定稿的食谱起名。这个名字会出现在小程序货架上，也会印到生产标签上。',
    '',
    '格式：价值点｜食材（全角竖线）。',
    '  · 价值点＝顾客为什么买；食材＝碳水/辅料在前、主蛋白在最后。',
    '  · 例：低脂｜红薯鸡胸肉、均衡营养｜三文鱼牛霖。',
    '',
    `硬要求：≤${RECIPE_NAME_MAX_LENGTH} 个字（含竖线）；价值点必须能从给定事实推出，不得虚构；食材必须来自 foodItems；不写数字、百分比、疾病名、医疗用语和功效承诺（含「低敏」）。`,
    '输入里没有的事实一律不写；拿不准就换成更保守的说法。',
    '',
    '',
    '输出 JSON：{"candidates":[{"name":"…"},{"name":"…"}]}，正好 2 条。',
    // 后台候选列表只显示名字；多写字段既没人看，又白白拉长生成时间（2026-11-07）
    '每条只写 name 一个字段，不要写解释、理由或食材清单。',
    '两条的角度不能重复：一条讲配方构成，一条讲适用场景或工艺。',
  ].join('\n');
}
