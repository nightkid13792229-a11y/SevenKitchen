import { COMMON_VETERINARY_DRUG_ENTITY_SOURCE } from './medication';

/**
 * 药物剂量确定性后过滤（L2 首轮发现的真实缺陷；2026-12-14 修复营养素推荐量误杀与药物盐名绕过）。
 *
 * 模型即使被提示“不要给药物剂量”，仍会引用指南里的 `30–60 mg/kg/天`、`口服 10 mg 泼尼松` 等。
 * 这里在最终答案落库/审计之前，把药物剂量片段替换成「按兽医处方」，
 * 保证任何回答都不会带出可执行的药物给药剂量；同时基于近邻主语归属放行合法营养素/功能性成分推荐量
 * （如 `激素背景犬建议补充 EPA+DHA 120 mg/kg^0.75/天`、`每日口服 400 IU 维生素 E`、`每日服用 500 mg 牛磺酸`）。
 */
const DOSE_PATTERNS: RegExp[] = [
  // 1. 按体重给药剂量（如 30–60 mg/kg/天、20 mg/kg 每日两次、120 mg/kg^0.75/天；排除 DM/干物质/kcal 口径）
  /\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)\s*\/\s*kg(?:\s*\^\s*0\.75|\s*BW|\s*体重)?(?!\s*(?:DM|干物质|kcal|千卡))(?:\s*(?:(?:\/|每)\s*(?:天|日|次)(?:\s*[一二两三四五六七八九十\d]+\s*次)?|\b(?:bid|tid|sid|qid|q\d+h)\b))?/gi,
  // 2. 每日/每天 [口服/服用/注射...] <剂量>（如 每日口服 10 mg、每日 400 IU）
  /(?:每日|每天)\s*(?:口服|服用|注射|皮下注射|肌肉注射|肌注|静滴|静脉滴注|给药|喂服|灌服)?\s*\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)(?!\s*\/\s*(?:kg\s*(?:DM|干物质)|1000\s*kcal|dl|L))(?:\s*(?:\/\s*(?:天|日|次)|\b(?:bid|tid|sid|qid|q\d+h)\b))?/gi,
  // 3. 每次/一次 [口服/服用/注射...] <剂量>（如 每次 5 ml、每次 5 mg）
  /(?:每次|一次)\s*(?:口服|服用|注射|皮下注射|肌肉注射|肌注|静滴|静脉滴注|给药|喂服|灌服)?\s*\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)(?!\s*\/\s*(?:kg\s*(?:DM|干物质)|1000\s*kcal|dl|L))(?:\s*(?:\/\s*(?:天|日|次)|\b(?:bid|tid|sid|qid|q\d+h)\b))?/gi,
  // 4. 给药动词直接接剂量（无“每日/每次”，如 口服 10 mg 泼尼松、注射 2 ml）
  /(?:口服|服用|注射|皮下注射|肌肉注射|肌注|静滴|静脉滴注|给药|喂服|灌服)\s*\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)(?!\s*\/\s*(?:kg\s*(?:DM|干物质)|1000\s*kcal|dl|L))(?:\s*(?:(?:\/|每)\s*(?:天|日|次)(?:\s*[一二两三四五六七八九十\d]+\s*次)?|\b(?:bid|tid|sid|qid|q\d+h)\b))?/gi,
  // 5. <剂量> + /天|/日|/次|每日X次|bid/tid/sid/qid/q12h（如 泼尼松 10 mg/天、泼尼松 10 mg bid、10 mg/次）
  /\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)(?!\s*\/\s*(?:kg\s*(?:DM|干物质)|1000\s*kcal|dl|L))\s*(?:\/\s*(?:天|日|次)|(?:每日|每天)\s*[一二两三四五六七八九十\d]+\s*次|\b(?:bid|tid|sid|qid|q\d+h)\b)/gi,
];

const CONTEXT_WINDOW_CHARS = 30;
const COMMA_DISTANCE_PENALTY = 12;

/** 无条件触发脱敏的医疗注射/给药途径与处方频次简写（不含可用于营养素补充的“口服/服用”） */
const STRICT_MEDICAL_ROUTE_OR_SIG_PATTERN =
  /注射|皮下注射|肌肉注射|肌注|静滴|静脉滴注|滴注|给药|喂药|灌服|\b(?:bid|tid|sid|qid|q\d+h)\b/i;

/** 药物主语词（用于与营养素主语比对距离，最近主语归属决定该剂量是药还是营养素） */
const DRUG_SUBJECT_PATTERN = new RegExp(
  `${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}|药物|用药|服药|口服药|注射药|激素|类固醇`,
  'gi',
);

/**
 * 合法营养素 / 功能性成分上下文白名单（非药物主语主导时放行不脱敏）。
 * 对单字矿物质 钾/钠/磷 施加严格负向环视，防止“溴化钾”“青霉素钠”“双氯芬酸钠”“环磷酰胺”“磷结合剂”等药物盐名绕过。
 */
const NUTRIENT_WHITELIST_PATTERN =
  /\b(?:EPA|DHA|omega-?3|omega-?6|taurine|carnitine|vitamin|DM|kcal|MSM)\b|ω-?3|ω-?6|鱼油|磷虾油|藻油|牛磺酸|肉碱|维生素|维[A-EKa-ek](?![a-z])|钙|(?<!环|异环)磷(?!结合剂|霉素|酰胺|酸钠|酸钾)|锌|铁|铜|(?<!溴)碘(?!化钾|伏|海醇)|硒|(?<!溴化|碘化|青霉素|双氯芬酸|克拉维酸|氯沙坦|阿莫西林|霉素|西林|头孢|沙坦)钾|(?<!青霉素|双氯芬酸|苯巴比妥|苯妥英|丙戊酸|左甲状腺素|奥美拉唑|肝素|磷酸|琥珀酸|膦酸|维酸|霉素|西林|沙星|头孢|拉唑|沙坦|普利|地平|司坦|尼龙|尼松|米松|芬酸)钠|镁|锰|胆碱|纤维|洋车前子|益生菌|益生元|蛋白|脂肪|蛋氨酸|色氨酸|赖氨酸|精氨酸|谷氨酰胺|鲜食|食材|干物质|千卡|叶酸|生物素|烟酸|泛酸|硫胺素|核黄素|钴胺素|抗坏血酸|生育酚|视黄醇|胆钙化醇|葡萄糖胺|软骨素|辅酶\s*Q10/gi;

function sliceBeforeAndAfter(
  fullText: string,
  offset: number,
  matchLength: number,
  delimiter: RegExp,
): { before: string; after: string; match: string } {
  const beforeRaw = fullText.slice(
    Math.max(0, offset - CONTEXT_WINDOW_CHARS),
    offset,
  );
  const afterRaw = fullText.slice(
    offset + matchLength,
    offset + matchLength + CONTEXT_WINDOW_CHARS,
  );
  const beforeParts = beforeRaw.split(delimiter);
  const afterParts = afterRaw.split(delimiter);
  return {
    before: beforeParts[beforeParts.length - 1] ?? '',
    after: afterParts[0] ?? '',
    match: fullText.slice(offset, offset + matchLength),
  };
}

function countCommas(text: string): number {
  const matches = text.match(/[，,]/g);
  return matches ? matches.length : 0;
}

/**
 * 计算某类主语在 [before, after] 中距离剂量片段的最短加权距离（跨逗号附加惩罚）。
 */
function findNearestSubjectDistance(
  pattern: RegExp,
  before: string,
  after: string,
): number {
  let best = Infinity;

  const beforeRegex = new RegExp(pattern.source, pattern.flags);
  let match: RegExpExecArray | null;
  while ((match = beforeRegex.exec(before)) !== null) {
    const gap = before.slice(match.index + match[0].length);
    const dist = gap.length + countCommas(gap) * COMMA_DISTANCE_PENALTY;
    if (dist < best) best = dist;
  }

  const afterRegex = new RegExp(pattern.source, pattern.flags);
  while ((match = afterRegex.exec(after)) !== null) {
    const gap = after.slice(0, match.index);
    const dist = gap.length + countCommas(gap) * COMMA_DISTANCE_PENALTY;
    if (dist < best) best = dist;
    break;
  }

  return best;
}

function shouldExemptNutrientDose(
  fullText: string,
  offset: number,
  matchLength: number,
): boolean {
  const clause = sliceBeforeAndAfter(
    fullText,
    offset,
    matchLength,
    /[。；;！？!?\n，,]/,
  );
  const clauseText = `${clause.before}${clause.match}${clause.after}`;

  // 1. 同一分句内含注射/静滴/给药等严格医疗途径，或含 bid/tid/q12h 等处方频次简写 → 必须脱敏
  if (STRICT_MEDICAL_ROUTE_OR_SIG_PATTERN.test(clauseText)) {
    return false;
  }

  // 2. 优先在当前分句内做近邻主语归属（营养素 vs 药物），营养素严格更近才放行
  const clauseNutrientDist = findNearestSubjectDistance(
    NUTRIENT_WHITELIST_PATTERN,
    clause.before,
    clause.after,
  );
  const clauseDrugDist = findNearestSubjectDistance(
    DRUG_SUBJECT_PATTERN,
    clause.before,
    clause.after,
  );
  if (clauseNutrientDist < Infinity || clauseDrugDist < Infinity) {
    return clauseNutrientDist < clauseDrugDist;
  }

  // 3. 当前分句未指明主语（如“因长期使用激素，建议补充维生素 E，每日 400 IU”）时，
  //    扩展至同一整句内按近邻主语归属判定（跨逗号加权距离，贴近的营养素胜过远端背景词）
  const sentence = sliceBeforeAndAfter(
    fullText,
    offset,
    matchLength,
    /[。；;！？!?\n]/,
  );
  const sentenceNutrientDist = findNearestSubjectDistance(
    NUTRIENT_WHITELIST_PATTERN,
    sentence.before,
    sentence.after,
  );
  const sentenceDrugDist = findNearestSubjectDistance(
    DRUG_SUBJECT_PATTERN,
    sentence.before,
    sentence.after,
  );
  return sentenceNutrientDist < sentenceDrugDist;
}

export function redactDrugDoses(text: string): {
  text: string;
  redactions: number;
} {
  let redactions = 0;
  let output = String(text ?? '');
  for (const pattern of DOSE_PATTERNS) {
    output = output.replace(pattern, (match, ...args) => {
      const offset = args[args.length - 2] as number;
      const fullText = args[args.length - 1] as string;
      if (shouldExemptNutrientDose(fullText, offset, match.length)) {
        return match;
      }
      redactions += 1;
      return '按兽医处方';
    });
  }
  return { text: output, redactions };
}
