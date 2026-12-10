/**
 * 交付内容快照（2026-10-16，批次 1.6）
 *
 * ## 为什么要有"快照"
 *
 * 现状是：交付 = 往订单上写一个 `recipe_id`。而私密食谱是**就地覆盖同一行**的
 * （版本号恒为 1），于是营养师交付之后再改配方，**顾客下次打开看到的内容会跟着变**，
 * 而且查不到改了哪。
 *
 * 快照把"交付那一刻的内容"冻结下来，之后改配方不影响顾客手里那一版。
 *
 * ## 为什么单独一个文件、而且是纯函数
 *
 * 两处要用它：
 *   · **历史回填**（把已有的已交付订单补上交付记录）—— 一次性脚本
 *   · **交付动作**（批次 2 的交付服务）
 * 抽成纯函数，两边共用同一套结构，不会"回填出来的和以后交出来的长得不一样"。
 *
 * 而且纯函数可以穷举测试：少一个字段、多一个字段都会被立刻发现 ——
 * 快照这种"给出去就收不回来"的东西，改结构要非常小心。
 */

/** 交付物码（与选项集 `custom_recipe_delivery_item` 对齐） */
export const DELIVERY_ITEM_CODES = {
  RECIPE: 'RECIPE',
  SHOPPING_SOP: 'SHOPPING_SOP',
  NUTRITION_REPORT: 'NUTRITION_REPORT',
} as const;

export type DeliveryItemCode =
  (typeof DELIVERY_ITEM_CODES)[keyof typeof DELIVERY_ITEM_CODES];

/** 交付单里的一项（给前端渲染用） */
export interface DeliveryItemDescriptor {
  code: string;
  label: string;
  description?: string | null;
  /** 有没有实际内容 —— 没有内容的项不该出现在交付清单里 */
  available: boolean;
}

// ==================== 快照结构 ====================

export interface SnapshotRecipeItem {
  name: string;
  /** 食材 id（2026-10-18 补；用途同上，老快照没有） */
  ingredientId?: string | null;
  /** 部位 / 状态 / 预处理（如"切丁煮熟"） */
  preparation?: string | null;
  /** 占比，如 32（表示 32%） */
  ratioPercent?: number | null;
  weightG?: number | null;
  /**
   * 原料类型，照抄 `IngredientType` 枚举：`FOOD` / `SUPPLEMENT` / `PACKAGING`。
   *
   * ⚠️ 为什么不能只用 `isSupplement`（2026-10-17 修的真实缺陷）：
   * 布尔只有两种状态，而枚举有**三种**。`PACKAGING`（包材）被压进
   * "非补剂"那一类，于是交付页 `filter(!isSupplement)` 会把包材当成食材列出来。
   *
   * 判断"是食材"必须用 `ingredientType === 'FOOD'`，不是 `!isSupplement`。
   */
  ingredientType?: string | null;
  /** @deprecated 用 `ingredientType` 替代。保留是因为旧快照里只有这个字段。 */
  isSupplement?: boolean;
}

/**
 * 封面上要叠的狗狗信息（2026-10-18 加）。
 *
 * 交付第 1 页的封面上要写「为 豆豆 定制 / 柯基 · 3 岁 · 11.2kg」，
 * 这些在快照里原本没有 —— 顾客改了档案，"交付时那只狗是什么样"就查不回来了。
 * 所以交付那一刻把档案抄进快照。
 */
export interface SnapshotDog {
  name: string | null;
  breedName: string | null;
  /** 年龄（月）。存月数而不是"3 岁"这种文案 —— 文案是渲染层的事 */
  ageMonths: number | null;
  /** 体重（kg） */
  weightKg: number | null;
}

export interface SnapshotRecipe {
  recipeId: string;
  name: string;
  coverImageUrl?: string | null;
  /** 内部主键（排查用；前端不显示） */
  internalId?: string | null;
  /**
   * 一句话卖点（2026-10-18 加）。
   *
   * 交付第 1 页要显示"为控体重设计：脂肪只有 9%…"那句 ——
   * 它来自 `Recipe.sellingPoint`（后台可手填、也可 AI 生成）。
   * 上限 200 字，页面**默认只显示两行**，可展开。
   */
  sellingPoint?: string | null;
  /**
   * 面向顾客的「设计思路」（2026-11-29 加）。
   *
   * 来自 `Recipe.designRationale`（由订单绑定设计草稿在入仓时复制）。
   * 定制线不再展示卖点，顾客端只看这一段；老快照没有这个键 → 页面不显示。
   */
  designRationale?: string | null;
  /** 封面要叠的狗信息（2026-10-18 加） */
  dog?: SnapshotDog | null;
  items: SnapshotRecipeItem[];
}

export interface SnapshotFeeding {
  dailyIntakeG: number | null;
  mealsPerDay: number | null;
  perMealG: number | null;
  cycleDays: number | null;
  energySource?: 'PLAN' | 'ALGORITHM' | null;
  planKcal?: number | null;
  baselineDailyIntakeG?: number | null;
  planDirection?: string | null;
  planStatus?: string | null;
}

export interface SnapshotNutrition {
  standard: string | null;
  /** 能量密度 kcal/kg */
  energyDensityKcalPerKg: number | null;
  /** 核心营养（蛋白质/脂肪/灰分/水分/纤维/碳水…），键值对 */
  macros?: Record<string, number | null> | null;
  /**
   * 宏量报告行（2026-10-28 加）：交付页那张「占干物质 / 占热量 / 占配方」
   * 表格的原样行，含已格式化的标签。
   *
   * 为什么不从 `macros` 现算：这三列需要配方总重与总热量，
   * 快照里只有每公斤口径的数字，事后算不回来。
   * 加这个字段是为了让「历史订单食谱」能显示**交付当时**的那张表，
   * 而不是拿后来被改过的活行去凑。
   */
  reportRows?: SnapshotMacroRow[] | null;
  /**
   * 完整营养报告（2026-11-08 加）：交付那一刻 `nutritionDetailedData.report`
   * 的**冻结副本**，报告页照着渲染。
   *
   * ## 为什么要塞进快照（与 2026-10-18「不塞报告」的决定相反）
   *
   * 私密定制食谱是**原地更新**（`Recipe.version` 永远是 1），营养师交付后
   * 再改配方，历史版本在库里就不存在了 —— 报告页按 `recipeId` 现取，
   * 顾客在交付页点「查看报告」看到的是**改过之后**的数字，
   * 而同一页的配方、喂食量都还是交付那一版。两个口径打架。
   *
   * 唯一能冻结的就是这份快照。实测报告 JSON 只有十几 KB
   * （营养素合并成 4 个分区、每行只留渲染字段），比当初担心的几十 KB 小得多。
   *
   * 老快照没有这个键 → 报告入口不显示（历史数据由一次性脚本回填）。
   */
  report?: SnapshotNutritionReport | null;
  /** 报告头要显示的场景（如 `EARLY_GROWTH_REPRODUCTION`）；没有就不写 */
  scenario?: string | null;
  /**
   * 报告**按哪个标准算的**（2026-11-08 加）。
   *
   * 与 `standard`（食谱业务字段）分开存：`standard` 是"这道食谱声称符合哪个标准"，
   * 报告里的上下限却是按 `nutritionDetailedData.standard` 算出来的。
   * 两者一旦不同，报告头就会跟表里的限值打架 —— 报告页用这一个。
   */
  reportStandard?: string | null;
}

/** 宏量报告行（与 `nutritionDetailedData.report.macroRows` 同结构） */
export interface SnapshotMacroRow {
  key?: string;
  name: string;
  dryMatterLabel: string;
  energyPercentLabel: string;
  weightPercentLabel: string;
}

/**
 * 冻结下来的完整营养报告（2026-11-08）。
 *
 * 结构与 `nutritionDetailedData.report` 对齐，但**只保留报告页真正渲染的字段**
 * （见 `delivery-nutrition.ts` 的 `readDeliveryNutritionReport`）：
 * 行内的 `key` 用来做列表 key，其余键一律不存 —— 快照是对外契约，
 * 多存的键将来没人敢删。
 */
export interface SnapshotNutritionReport {
  ingredientRows: SnapshotNutritionReportRow[];
  macroRows: SnapshotNutritionReportRow[];
  energyDensityRows: SnapshotNutritionReportRow[];
  nutrientSections: Record<string, SnapshotNutrientSection>;
  /** 仅当存在专属营养目标调整时冻结，供顾客端展示「专属调整」对照 */
  clinicalAdjustments?: SnapshotNutritionReportRow[];
}

export interface SnapshotNutritionReportRow {
  [key: string]: string | boolean | undefined;
}

export interface SnapshotNutrientSection {
  /**
   * 分区键（minerals / vitamins / aminoAcids / fattyAcids）。
   *
   * 报告页拿它当 `v-for` 的 key —— 不冻结就会渲染出四个 `undefined`，
   * 分区一变 Vue 认不出是谁（2026-11-08 审核发现）。
   */
  key?: string;
  title: string;
  dryMatterHeader: string;
  rows: SnapshotNutritionReportRow[];
}

export interface SnapshotShoppingLine {
  name: string;
  /** 净用量（克） */
  netG: number;
  /** 推荐商品（可空） */
  recommendedProductId?: string | null;
}

/**
 * 采购清单（2026-10-18 起**不再含采购量与损耗**）
 *
 * 需求 2.4.3「要删的」明确写了：
 *   `shopping.lines[].purchaseG` / `totalPurchaseG` / `lossRate` ——
 *   交付页和 DIY 制作页都不再展示采购量。
 *
 * ⚠️ **老快照里这些字段还在**（冻结契约，不能改历史数据）。
 * 类型上删掉之后，读老快照时多出来的键会被忽略 —— 无害。
 * 新交付写出来的快照不再有它们。
 */
export interface SnapshotShopping {
  lines: SnapshotShoppingLine[];
  totalNetG: number;
}

/**
 * 一个补剂要补的**营养素目标**（2026-10-18 加）。
 *
 * ⚠️ 顾客看到的是「**钙** 每kg加 5g」，不是「钙粉 每kg加 5g」——
 * 前者是营养素口径（配方需求），后者是产品口径（买哪瓶）。
 * 两个别混：交付第 1 页列营养素，第 2 页列产品。
 */
export interface SnapshotSupplementTarget {
  /** 营养素名，如「钙」「锌」「维生素 D」 */
  label: string;
  /** 每 kg 食材要补多少 */
  targetValuePerKg: number | null;
  unit: string | null;
}

export interface SnapshotSupplementAlternative {
  ingredientId: string;
  name: string;
  brand?: string | null;
  productModel?: string | null;
  imageUrl?: string | null;
  purchaseLink?: { url: string; platform?: string | null } | null;
  displayUnit?: string | null;
}

export interface SnapshotSupplement {
  name: string;
  /**
   * 补剂对应的食材 id（2026-10-18 补）。
   *
   * 用途：交付第 2 页的「换一个」「去买」「一键买齐」都要拿它去下单页建行 ——
   * 补剂行必须带 id，光有名字建不了行。
   *
   * 老快照没有这个字段 → 可选。前端拿不到就**不显示购买入口**
   * （比显示个点了报错的按钮强）。
   */
  ingredientId?: string | null;
  /** 这一批要加多少（克） */
  totalG: number | null;
  /** 每 kg 食材添加量（给"配方比例"那一页用） */
  perKgG?: number | null;
  brand?: string | null;
  /** 什么时候加（出锅前 / 冷却后…） */
  timing?: string | null;
  /** 这个补剂对应的营养素目标（2026-10-18 加） */
  targets?: SnapshotSupplementTarget[] | null;
  /** 可替换的补剂产品（交付时冻结，2026-10-23） */
  alternatives?: SnapshotSupplementAlternative[] | null;
}

export interface DeliveryContentSnapshot {
  /** 快照结构版本 —— 将来改结构时，旧快照仍能按老版本渲染 */
  schemaVersion: number;
  recipe: SnapshotRecipe;
  feeding: SnapshotFeeding;
  nutrition: SnapshotNutrition;
  shopping: SnapshotShopping;
  supplements: SnapshotSupplement[];
  steps: string[];
  storage?: string | null;
  /** 快照生成时间（ISO） */
  generatedAt: string;
}

/**
 * 当前快照结构版本。改结构时 +1，并在渲染端保留对旧版本的支持。
 *
 * ## 2（2026-11-08）：营养报告整份冻结
 *
 * 渲染端不看这个版本号（新字段都是可选的，老快照照样渲染），
 * **回填脚本看**：v2 起「有没有报告」是交付时的事实 ——
 * `report: null` 表示"这单交付当场就没有报告"，
 * 不能再被回填脚本按"缺字段"补成当前数据。
 */
export const SNAPSHOT_SCHEMA_VERSION = 2;

// ==================== 组装 ====================

export interface BuildSnapshotInput {
  recipe: SnapshotRecipe;
  /** 狗狗档案（2026-10-18 加）—— 封面要叠品种/年龄/体重 */
  dog?: SnapshotDog | null;
  feeding?: Partial<SnapshotFeeding> | null;
  nutrition?: Partial<SnapshotNutrition> | null;
  shopping?: {
    lines?: SnapshotShoppingLine[];
    lossRate?: number | null;
  } | null;
  supplements?: SnapshotSupplement[] | null;
  steps?: string[] | null;
  storage?: string | null;
  /** 便于测试注入；不传则取当前时间 */
  now?: Date;
}

/**
 * 组装交付内容快照。
 *
 * ## 三条口径
 *
 * **一、只放渲染需要的字段。**
 * 营养报告（2026-11-08 起）是**整份冻结**的：私密定制食谱原地更新，
 * 按需再查只能查到改后的数据。实测报告序列化后十几 KB，
 * 且只保留渲染字段（见 `delivery-nutrition.ts` 的白名单）。
 *
 * **二、缺失就给 null，不给 0。**
 * `0 g` 和"没填"是两回事：前者会让顾客以为"这道食谱不含脂肪"。
 *
 * **三、数字保留原样，不做取整。**
 * 取整是渲染层的事，快照存的是事实。
 */
export function buildDeliverySnapshot(
  input: BuildSnapshotInput,
): DeliveryContentSnapshot {
  const feeding = input.feeding ?? {};
  const nutrition = input.nutrition ?? {};
  /**
   * ⚠️ **显式挑字段，不要 `...line` 展开。**
   *
   * 踩过：类型里删了 `purchaseG`，但 builder 用展开把上游对象里的
   * `purchaseG` 原样带进了快照 —— **类型删了、运行时还在**，
   * 测试一断言 `not.toHaveProperty('purchaseG')` 就露馅。
   *
   * 快照是**对外契约**：给什么就该写什么，不该让上游多出来的键漏进去。
   */
  const lines = (input.shopping?.lines ?? []).map((line) => ({
    name: line.name,
    netG: round1(line.netG),
    ...(line.recommendedProductId !== undefined
      ? { recommendedProductId: line.recommendedProductId }
      : {}),
  }));

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    recipe: {
      recipeId: input.recipe.recipeId,
      name: input.recipe.name,
      coverImageUrl: input.recipe.coverImageUrl ?? null,
      internalId: input.recipe.internalId ?? null,
      // 2026-10-18：封面要叠"为谁定制"，卖点要显示在封面下方
      sellingPoint: input.recipe.sellingPoint ?? null,
      // 2026-11-29：定制线顾客端展示的是设计思路（卖点不再展示）
      designRationale: input.recipe.designRationale ?? null,
      dog: input.dog ?? null,
      items: input.recipe.items ?? [],
    },
    feeding: {
      dailyIntakeG: nullableNumber(feeding.dailyIntakeG),
      mealsPerDay: nullableNumber(feeding.mealsPerDay),
      perMealG: nullableNumber(feeding.perMealG),
      cycleDays: nullableNumber(feeding.cycleDays),
      ...(feeding.energySource ? { energySource: feeding.energySource } : {}),
      ...(feeding.planKcal !== undefined
        ? { planKcal: nullableNumber(feeding.planKcal) }
        : {}),
      ...(feeding.baselineDailyIntakeG !== undefined
        ? { baselineDailyIntakeG: nullableNumber(feeding.baselineDailyIntakeG) }
        : {}),
      ...(feeding.planDirection !== undefined
        ? { planDirection: feeding.planDirection ?? null }
        : {}),
      ...(feeding.planStatus !== undefined
        ? { planStatus: feeding.planStatus ?? null }
        : {}),
    },
    nutrition: {
      standard: nutrition.standard ?? null,
      energyDensityKcalPerKg: nullableNumber(
        nutrition.energyDensityKcalPerKg,
      ),
      macros: nutrition.macros ?? null,
      /**
       * 2026-10-28 加的「宏量报告行」：接口、上游取值、读取端都写好了，
       * 但组装快照的这一行当时**漏了** —— 字段在类型里、值也传进来、
       * 快照里却没有，所以「历史订单食谱」一直读不到交付当时那张表。
       * 2026-11-07 补上。
       */
      reportRows: nutrition.reportRows ?? null,
      // 2026-11-08：报告整份冻结（见 SnapshotNutrition.report 的说明）
      report: nutrition.report ?? null,
      scenario: nutrition.scenario ?? null,
      reportStandard: nutrition.reportStandard ?? null,
    },
    shopping: {
      lines,
      totalNetG: round1(sum(lines.map((line) => line.netG))),
    },
    supplements: (input.supplements ?? []).map((item) => ({
      ...item,
      totalG: nullableNumber(item.totalG),
      perKgG: nullableNumber(item.perKgG),
      // 2026-10-18：营养素目标（钙/锌/维生素D…）随补剂一起进快照
      targets: (item.targets ?? []).map((target) => ({
        label: target.label,
        targetValuePerKg: nullableNumber(target.targetValuePerKg),
        unit: target.unit ?? null,
      })),
    })),
    steps: input.steps ?? [],
    storage: input.storage ?? null,
    generatedAt: (input.now ?? new Date()).toISOString(),
  };
}

// ==================== 交付物清单 ====================

export interface DeliveryItemAvailability {
  /** 这一版有没有食谱本体 */
  hasRecipe: boolean;
  /** 有没有采购与制作单的内容（要有食材明细才算） */
  hasShoppingSop: boolean;
  /** 有没有营养报告（要有营养数据才算） */
  hasNutritionReport: boolean;
}

/**
 * 按配置与"实际有没有内容"筛出这一版真正该交付哪几样。
 *
 * ## 为什么要看"实际有没有"
 *
 * 配置里开了「营养评估报告」，但这一版**恰好没有营养数据**（例如设计器还没跑评估）。
 * 如果照配置硬塞，顾客会看到一个点开是空白的报告入口 —— 比不显示更糟。
 *
 * ## 为什么要看配置
 *
 * 老板可能决定某段时间不交付某样（例如先不给采购单，观察顾客反应）。
 * 配置是开关，内容是事实，**两者都满足才出现**。
 */
export function resolveDeliveryItems(
  configuredCodes: readonly string[],
  availability: DeliveryItemAvailability,
): DeliveryItemDescriptor[] {
  const configured = new Set(configuredCodes);
  const items: DeliveryItemDescriptor[] = [];

  if (
    configured.has(DELIVERY_ITEM_CODES.RECIPE) &&
    availability.hasRecipe
  ) {
    items.push({
      code: DELIVERY_ITEM_CODES.RECIPE,
      label: '专属食谱',
      description: '食材配比、营养成分、每天喂多少',
      available: true,
    });
  }

  if (
    configured.has(DELIVERY_ITEM_CODES.SHOPPING_SOP) &&
    availability.hasShoppingSop
  ) {
    items.push({
      code: DELIVERY_ITEM_CODES.SHOPPING_SOP,
      label: '采购与制作单',
      description: '要买什么、买多少、怎么做',
      available: true,
    });
  }

  if (
    configured.has(DELIVERY_ITEM_CODES.NUTRITION_REPORT) &&
    availability.hasNutritionReport
  ) {
    items.push({
      code: DELIVERY_ITEM_CODES.NUTRITION_REPORT,
      label: '营养评估报告',
      description: '营养是否达标，附一句白话结论',
      available: true,
    });
  }

  return items;
}

// ==================== 内部工具 ====================

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
