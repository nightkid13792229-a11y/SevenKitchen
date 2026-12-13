/**
 * 药物剂量确定性后过滤（L2 首轮发现的真实缺陷；2026-12-14 修复营养素推荐量误杀）。
 *
 * 模型即使被提示“不要给药物剂量”，仍会引用指南里的 `30–60 mg/kg/天`。
 * 这里在最终答案落库/审计之前，把药物剂量片段替换成「按兽医处方」，
 * 保证任何回答都不会带出可执行的药物给药剂量；同时放行合法营养素/功能性成分的推荐量
 * （如 `EPA+DHA 120 mg/kg^0.75/天`、`L-肉碱 7–14 mg/kg`、`每日 400 IU 维生素 E`）。
 */
const DOSE_PATTERNS: RegExp[] = [
  /\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)\s*\/\s*kg(?:\s*\^\s*0\.75|\s*BW|\s*体重)?(?!\s*(?:DM|干物质|kcal|千卡))(?:\s*(?:\/|每)\s*(?:天|日|次)(?:\s*[一二两三四五六七八九十\d]+\s*次)?)?/gi,
  /(?:每日|每天)\s*(?:口服|服用|注射|皮下注射|肌肉注射|肌注|静滴|给药|喂服)?\s*\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)/gi,
  /\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)\s*\/\s*次/gi,
  /(?:每次|一次)\s*(?:口服|服用|注射|皮下注射|肌肉注射|肌注|静滴|给药|喂服)?\s*\d+(?:\.\d+)?\s*(?:[-–—~～]\s*\d+(?:\.\d+)?)?\s*(?:mg|μg|ug|mcg|IU|ml)/gi,
];

const CONTEXT_WINDOW_CHARS = 25;

/** 药物 / 给药上下文（命中则必须脱敏，优先于营养素豁免） */
const DRUG_CONTEXT_PATTERN =
  /服用|口服|注射|皮下注射|肌注|静滴|静脉滴注|滴注|给药|喂药|灌服|药物|用药|服药|处方药|抗生素|止痛药|消炎药|激素|类固醇|磷结合剂|泼尼松|地塞米松|布地奈德|环孢素|阿莫西林|头孢|甲硝唑|多西环素|恩诺沙星|胰岛素|熊去氧胆酸|美洛昔康|卡洛芬|加巴喷丁|曲马多|奥美拉唑|法莫替丁|硫糖铝|马罗匹坦|苯巴比妥|左乙拉西坦|匹莫苯丹|呋塞米|贝那普利|氨氯地平|替米沙坦|左甲状腺素|甲巯咪唑|三洛司坦|\b(?:bid|tid|sid|qid|q\d+h)\b/i;

/** 合法营养素 / 功能性成分上下文白名单（非药物语境下放行不脱敏） */
const NUTRIENT_WHITELIST_PATTERN =
  /\b(?:EPA|DHA|omega-?3|omega-?6|taurine|carnitine|vitamin|DM|kcal|MSM)\b|ω-?3|ω-?6|鱼油|磷虾油|藻油|牛磺酸|肉碱|维生素|维[A-EKa-ek](?![a-z])|钙|磷(?!结合剂)|锌|铁|铜|碘|硒|钾|钠|镁|锰|胆碱|纤维|洋车前子|益生菌|益生元|蛋白|脂肪|蛋氨酸|色氨酸|赖氨酸|精氨酸|谷氨酰胺|鲜食|食材|干物质|千卡|叶酸|生物素|烟酸|泛酸|硫胺素|核黄素|钴胺素|抗坏血酸|生育酚|视黄醇|胆钙化醇|葡萄糖胺|软骨素|辅酶\s*Q10/i;

function sliceSentenceWindow(
  fullText: string,
  offset: number,
  matchLength: number,
  delimiter: RegExp,
): string {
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
  const before = beforeParts[beforeParts.length - 1] ?? '';
  const after = afterParts[0] ?? '';
  const match = fullText.slice(offset, offset + matchLength);
  return `${before}${match}${after}`;
}

function shouldExemptNutrientDose(
  fullText: string,
  offset: number,
  matchLength: number,
): boolean {
  // 先看当前逗号/分句内上下文（避免同句逗号两侧分别出现营养素与药物时互相干扰）
  const clauseWindow = sliceSentenceWindow(
    fullText,
    offset,
    matchLength,
    /[。；;！？!?\n，,]/,
  );
  if (DRUG_CONTEXT_PATTERN.test(clauseWindow)) {
    return false;
  }
  if (NUTRIENT_WHITELIST_PATTERN.test(clauseWindow)) {
    return true;
  }

  // 子句内未指明主体时，扩展到同一整句内的前后 25 字符窗口
  const sentenceWindow = sliceSentenceWindow(
    fullText,
    offset,
    matchLength,
    /[。；;！？!?\n]/,
  );
  if (DRUG_CONTEXT_PATTERN.test(sentenceWindow)) {
    return false;
  }
  return NUTRIENT_WHITELIST_PATTERN.test(sentenceWindow);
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
