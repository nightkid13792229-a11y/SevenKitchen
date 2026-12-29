/**
 * 从自由文本里抽“不吃/忌口”的食材词（2026-11-19）。
 *
 * 背景：订单的备注（“不吃发物，牛、羊、鸡、鸡蛋不吃”）和病历医嘱
 * （“不吃牛羊鸡肉和鸡蛋”）都是自由文本，没有任何结构化字段。
 * 评估只查结构化过敏记录时，这类忌口完全拦不住。
 *
 * 这里只做**保守的关键词兜底**：命中就给一条“请确认”的提醒，
 * 不当作硬拦。真正的判断仍由营养师和模型看原文完成。
 */

/** 常见肉/蛋/奶/谷物词。单字词用于匹配“鸡胸肉”“牛肉”这类写法。 */
const AVOID_TERMS = [
  '牛',
  '羊',
  '鸡',
  '鸭',
  '鹅',
  '猪',
  '兔',
  '鱼',
  '虾',
  '蟹',
  '蛋',
  '奶',
  '乳',
  '小麦',
  '玉米',
  '大豆',
  '麸质',
  '花生',
];

/**
 * 含某个字但不是那个食材的词。
 *
 * 例：牛磺酸是氨基酸、乳化是工艺、蛋白质是营养指标、牛奶不是牛肉。
 * 匹配前先从文本里剔除这些词，避免“牛磺酸”被当成“牛”。
 */
const TERM_EXCLUSIONS: Record<string, string[]> = {
  牛: ['牛磺酸', '牛奶', '牛油果'],
  羊: ['羊角蜜'],
  鱼: ['鱼腥草'],
  乳: ['乳化'],
  // 2026-12-30（方案 B + 决议 3）：鸡蛋壳粉按保守避开，不再从鸡/蛋中豁免；
  // 仅保留非鸡/非蛋的专有名词防误报。
  鸡: ['鸡毛菜', '鸡蛋果'],
  蛋: [
    '蛋氨酸',
    '鸡蛋果',
    '蛋白质',
    '粗蛋白',
    '高蛋白',
    '低蛋白',
    '蛋白粉',
    '动物蛋白',
    '植物蛋白',
    '优质蛋白',
  ],
};

/**
 * 仅在“从文本提取忌口词”时生效的排除表：
 * 方案 B 单向规则 —— 顾客写“对鸡蛋过敏 / 不吃鸡蛋”时，只抽「蛋」不反向抽「鸡」（鸭蛋/鹅蛋同理）。
 * 注意：此排除表不用于 itemMatchesAvoidTerm，确保“鸡肉过敏”仍按方案 B 连带命中鸡蛋与鸡蛋壳粉。
 */
const EXTRACT_ONLY_EXCLUSIONS: Record<string, string[]> = {
  鸡: ['鸡蛋', '鸡蛋壳', '鸡蛋壳粉'],
  鸭: ['鸭蛋'],
  鹅: ['鹅蛋'],
};

/** 判断一个原料名是否真的命中某个忌口词（剔除牛磺酸/乳化等假阳性；鸡肉过敏按方案 B 连带蛋/蛋壳粉）。 */
export function itemMatchesAvoidTerm(itemName: string, term: string): boolean {
  let scrubbed = String(itemName ?? '');
  for (const exclusion of TERM_EXCLUSIONS[term] ?? []) {
    scrubbed = scrubbed.split(exclusion).join('/');
  }
  if (scrubbed.includes(term)) {
    return true;
  }
  // 方案 B：鸡肉过敏连带避开蛋类与蛋壳粉（同时剔除蛋氨酸/蛋白质等非蛋假阳性）
  if (term === '鸡') {
    let eggScrubbed = String(itemName ?? '');
    for (const exclusion of TERM_EXCLUSIONS['蛋'] ?? []) {
      eggScrubbed = eggScrubbed.split(exclusion).join('/');
    }
    return eggScrubbed.includes('蛋');
  }
  return false;
}

/**
 * 只保留“否定/禁止”的句子。
 *
 * 病历医嘱常见写法是“不吃牛羊鸡肉和鸡蛋，多吃兔、猪里脊、鱼肉”：
 * 前半句是忌口，后半句是**推荐**。整段一起抽词会把兔/猪/鱼也当成忌口，
 * 于是评估对正确的蛋白源误报警（2026-11-19 线上实测）。
 */
function negativeClauses(text: string): string {
  const clauses = text
    .split(/[，,。；;\n\r]+/)
    .map((clause) => clause.trim())
    .filter(Boolean);

  const negative: string[] = [];
  for (const clause of clauses) {
    const positive = /多吃|可以吃|能吃|建议吃|推荐吃|宜吃|可食/.exec(clause);
    if (positive) {
      const before = clause.slice(0, positive.index);
      if (NEGATIVE_MARKERS.test(before)) {
        negative.push(before);
      }
      continue;
    }
    if (NEGATIVE_MARKERS.test(clause)) {
      negative.push(clause);
    }
  }
  return negative.join('\n');
}

const NEGATIVE_MARKERS =
  /不吃|不能吃|不要吃|不该吃|不喝|不喂|停喂|禁喂|忌口|禁食|避免|不宜|禁用|过敏|不耐受|拉稀|腹泻|软便|拉肚子|呕吐|红疹|瘙痒/;

/** 从多段文本里抽出清单里出现的忌口词（去重，保持清单顺序）。 */
export function extractAvoidTerms(
  texts: ReadonlyArray<string | null | undefined>,
): string[] {
  const text = texts
    .filter(
      (value): value is string =>
        typeof value === 'string' && value.trim().length > 0,
    )
    .join('\n');
  if (!text) return [];

  const scoped = negativeClauses(text);
  if (!scoped) return [];

  return AVOID_TERMS.filter((term) => {
    let scrubbed = scoped;
    for (const exclusion of [
      ...(TERM_EXCLUSIONS[term] ?? []),
      ...(EXTRACT_ONLY_EXCLUSIONS[term] ?? []),
    ]) {
      scrubbed = scrubbed.split(exclusion).join('/');
    }
    return scrubbed.includes(term);
  });
}
