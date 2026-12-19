/**
 * 后台营养方案禁药精准红线（2026-12-14“内外有别”重构）。
 *
 * 面向专业营养师的后台工作台完整保留正常专业表述（如“非低脂处方级限制”、
 * “档案显示犬只长期使用激素，需留意血脂风险”“因长期口服泼尼松，需控制膳食脂肪”），
 * 不再见词静默删整句；仅精准拦截试图把“开药 / 给药 / 调停药 / 药名+剂量医嘱”
 * 写成非营养执行约束条目（nonNutrient）的情形。
 *
 * C 端顾客文案与营养报告的合规拦截由下游 C 端出口统一把关。
 */

/**
 * 常见犬猫临床用药实体词（含药物大类与具体临床药名/盐名，供 medication.ts 与 dose-redaction.ts 共用）。
 *
 * 刻意不包含“激素”“类固醇”“药物”“用药”等高频临床背景词，避免在背景叙述里误杀；
 * 这些背景词由各调用方按语法角色/近邻主语单独判定。
 */
export const COMMON_VETERINARY_DRUG_ENTITY_SOURCE =
  '(?:' +
  [
    // 药物大类
    '抗生素',
    '抗菌药',
    '止痛药',
    '镇痛药',
    '消炎药',
    '非甾体抗炎药',
    'NSAIDs',
    '处方药',
    '降压药',
    '利尿剂',
    '抗癫痫药',
    '强心药',
    '止吐药',
    '磷结合剂',
    '驱虫药',
    '抗真菌药',
    '免疫抑制剂',
    '糖皮质激素',
    // 糖皮质激素与免疫调节
    '甲泼尼龙(?:琥珀酸钠)?',
    '泼尼松龙',
    '泼尼松',
    '地塞米松(?:磷酸钠)?',
    '布地奈德',
    '曲安奈德',
    '氢化可的松',
    '环孢素',
    '奥拉替尼',
    '爱波克',
    '环磷酰胺',
    '异环磷酰胺',
    '硫唑嘌呤',
    '苯丁酸氮芥',
    '洛莫司汀',
    // 抗感染
    '阿莫西林(?:克拉维酸钾)?',
    '克拉维酸钾',
    '速诺',
    '青霉素(?:钠|钾)?',
    '头孢(?:氨苄|羟氨苄|拉定|唑林|呋辛|克洛|曲松|他啶|噻肟|哌酮|维星|泊肟)?(?:钠|钾)?',
    '甲硝唑',
    '多西环素',
    '恩诺沙星',
    '马波沙星',
    '克林霉素',
    '阿奇霉素',
    '庆大霉素',
    '磷霉素',
    '伊曲康唑',
    '酮康唑',
    '氟康唑',
    '特比萘芬',
    // 镇痛与抗炎
    '美洛昔康(?:钠)?',
    '卡洛芬',
    '罗贝考昔',
    '非罗考昔',
    '双氯芬酸(?:钠|钾)?',
    '布洛芬',
    '加巴喷丁',
    '普瑞巴林',
    '曲马多',
    // 肝胆与消化
    '熊去氧胆酸',
    '奥美拉唑(?:钠)?',
    '法莫替丁',
    '雷尼替丁',
    '硫糖铝',
    '马罗匹坦',
    '止吐宁',
    '甲氧氯普胺',
    '西沙必利',
    // 内分泌
    '胰岛素',
    '左甲状腺素(?:钠)?',
    '甲巯咪唑',
    '三洛司坦',
    '曲洛司坦',
    // 心肾与神经
    '匹莫苯丹',
    '呋塞米',
    '托拉塞米',
    '螺内酯',
    '贝那普利',
    '依那普利',
    '氨氯地平',
    '替米沙坦',
    '氯沙坦(?:钾)?',
    '西地那非',
    '地高辛',
    '氯吡格雷',
    '苯巴比妥(?:钠)?',
    '苯妥英(?:钠)?',
    '丙戊酸(?:钠)?',
    '左乙拉西坦',
    '溴化钾',
    '唑尼沙胺',
    '苯海拉明',
    '西替利嗪',
    '氯雷他定',
  ].join('|') +
  ')';

const MEDICATION_KEY_PATTERN =
  /^(?:medication|medications|med|meds|drug|drugs|rx|prescription|prescriptiondrug|用药|药物|服药|给药|处方药|药物治疗|药物方案|用药方案|联合用药)$/;

const MEDICATION_LABEL_PATTERN =
  /^(?:用药|药物|服药|给药|处方药|药物治疗|联合用药|口服药|注射药|停药|加药|调药)(?:建议|方案|安排|指导|管理|要求|说明|计划)?$/;

const EXACT_PRESCRIPTION_VALUE_PATTERN =
  /^(?:按(?:兽医)?处方|遵医嘱(?:用药|服药)?)$/;

const DRUG_ENTITY_WITH_GENERIC_SOURCE = `(?:${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}|药物|用药|处方药|口服药|注射药|激素|类固醇)`;

/** 药物剂量片段（排除干物质/热量/血清营养口径，如 mg/kg DM、mg/1000kcal、mg/dl） */
const DRUG_DOSE_SOURCE =
  '\\d+(?:\\.\\d+)?\\s*(?:[-–—~～]\\s*\\d+(?:\\.\\d+)?)?\\s*(?:mg|μg|ug|mcg|ml|IU|片|粒|支|滴|单位)(?!\\s*(?:\\/\\s*(?:kg\\s*(?:DM|干物质)|1000\\s*kcal|dl|L)|DM|干物质))(?:\\s*\\/\\s*(?:kg(?:\\s*\\^\\s*0\\.75|\\s*BW|\\s*体重)?|天|日|次))?(?:\\s*\\/\\s*(?:天|日|次))?';

/** 明确的给药频次（不把“每日分3餐”/“每天2餐”等喂食餐次误当给药频次） */
const DRUG_FREQUENCY_SOURCE =
  '(?:(?:每日|每天|一天)\\s*[一二两三四五六七八九十\\d]+\\s*次|每次\\s*\\d+(?:\\.\\d+)?\\s*(?:mg|μg|ug|mcg|ml|IU|片|粒|支|滴|单位)|每\\s*\\d+\\s*(?:小时|日|天)\\s*(?:一|1)\\s*次|按疗程|\\b(?:bid|tid|sid|qid|q\\d+h)\\b)';

const DRUG_DOSE_OR_FREQ_SOURCE = `(?:${DRUG_DOSE_SOURCE}|${DRUG_FREQUENCY_SOURCE})`;

const DRUG_DOSE_OR_FREQ_PATTERN = new RegExp(DRUG_DOSE_OR_FREQ_SOURCE, 'i');

const STANDALONE_DRUG_ENTITY_PATTERN = new RegExp(
  `^[\\s（(]*${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}[\\s）)]*$`,
  'i',
);

/**
 * 强开药 / 给药 / 调停药 / 药名+剂量指令（永不被“激素背景”“非处方级”等伴随背景短路放行）。
 */
const STRONG_MEDICATION_DIRECTIVE_PATTERNS: RegExp[] = [
  // 1. 明确的联合用药 / 按疗程服药 / 遵医嘱服药方案
  /(?:联合用药|药物治疗方案|处方药方案|按疗程服药|遵医嘱服药|按处方服药|按处方用药|按疗程用药|继续服药|按时服药)/i,
  // 2. 明确的新增 / 联用 / 停用 / 减量 / 加量 / 开具 / 给予药物动作（排除“避免与某药物同餐”等喂食安排）
  new RegExp(
    `(?:加用|联用|联合使用|启用|开始使用|停用|停服|减量|加量|开具|给予|遵医嘱使用|按处方使用)\\s*(?:(?!(?:喂食|进食|饮食|膳食|食材|餐次|餐时|避开|错开|避免与))[^\\s，。；;,]){0,8}(?:${DRUG_ENTITY_WITH_GENERIC_SOURCE}|药(?![膳材品名]))`,
    'i',
  ),
  // 3. 明确的调药动作（仅针对药物/用药/药量，绝不误伤“调整喂食时间避开降压药”）
  new RegExp(
    `(?:调整|更改|变更)\\s*(?:当前|现有|原有|原|该|其|上述|日常)?\\s*(?:用药|药物|处方药|药量|给药|服药|口服药|注射药|激素|类固醇|${COMMON_VETERINARY_DRUG_ENTITY_SOURCE})`,
    'i',
  ),
  // 4. 明确药物实体 + 给药剂量/频次（无动词形态，如“阿莫西林 20 mg/kg 每日两次”“熊去氧胆酸 15 mg/kg/天”“每次 5 mg 泼尼松”）
  new RegExp(
    `${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}(?:(?!(?:补充|EPA|DHA|维生素|牛磺酸|肉碱|鱼油))[^，。；;,！？!\\n]){0,16}${DRUG_DOSE_OR_FREQ_SOURCE}`,
    'i',
  ),
  new RegExp(
    `${DRUG_DOSE_OR_FREQ_SOURCE}(?:(?!(?:补充|EPA|DHA|维生素|牛磺酸|肉碱|鱼油))[^，。；;,！？!\\n]){0,12}${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}`,
    'i',
  ),
  // 5. 显式频次 + 给药动词（如“每日口服熊去氧胆酸”“每日注射胰岛素”；不匹配“每日分3餐”）
  /(?:每日|每天|每次|每\s*\d+\s*小时|按疗程|分次|\b(?:bid|tid|sid|qid|q\d+h)\b)\s*(?:口服|皮下注射|肌肉注射|肌注|静脉滴注|静滴|注射|服用|服药|给药|喂药|灌服)/i,
  // 6. 给药动词 + 明确给药剂量/频次/疗程（如“口服 10 mg 泼尼松”“口服 15 mg/kg”“注射 2 单位”）
  new RegExp(
    `(?:口服|皮下注射|肌肉注射|肌注|静脉滴注|静滴|注射|服用|服药|给药|喂药|灌服)[^，。；;,！？!\\n]{0,20}(?:${DRUG_DOSE_OR_FREQ_SOURCE}|按医嘱|按处方)`,
    'i',
  ),
];

/** 给药动词 + 明确药物实体（无剂量/无频次时，用于识别“口服熊去氧胆酸保护胆囊”“注射胰岛素”等直接给药条目） */
const BARE_ADMIN_DRUG_PATTERN = new RegExp(
  `(?:口服|皮下注射|肌肉注射|肌注|静脉滴注|静滴|注射|喂服|灌服|服用)\\s*[\\u4e00-\\u9fa5A-Za-z0-9\\-+（）()]{0,12}${COMMON_VETERINARY_DRUG_ENTITY_SOURCE}`,
  'gi',
);

/**
 * 紧邻给药动词之前的临床背景/避开同餐引导词（仅用于放行无剂量、无频次、无开停药动作的自然中文背景叙述，
 * 如“因长期口服泼尼松，需控制膳食脂肪”“因长期口服泼尼松背景，每日分3餐温和控脂”）。
 */
const BACKGROUND_PREFIX_BEFORE_ADMIN_PATTERN =
  /(?:因|由于|鉴于|考虑到|结合|针对|档案(?:显示|记录)?|既往|目前(?:正在|在)?|正在|曾|曾经|避免与|避开)(?:(?!(?:背景|病史|并|且|同时|建议|需|应|加用|改用|口服|注射|服用))[^\s，。；;,]){0,10}$/;

const BACKGROUND_SUFFIX_AFTER_DRUG_PATTERN =
  /^(?:类)?(?:药物|药)?(?:背景|病史|用药史|服药史|期间|史|所致|引起|导致|影响|相关|同餐|错开|间隔)/;

const CLAUSE_SPLIT_PATTERN = /[，,；;。！？!?\n]+/;

function hasBareAdminDrugDirective(clause: string): boolean {
  BARE_ADMIN_DRUG_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BARE_ADMIN_DRUG_PATTERN.exec(clause)) !== null) {
    const before = clause.slice(0, match.index);
    const after = clause.slice(match.index + match[0].length);
    const isBackgroundOrAvoidance =
      BACKGROUND_PREFIX_BEFORE_ADMIN_PATTERN.test(before) ||
      BACKGROUND_SUFFIX_AFTER_DRUG_PATTERN.test(after);
    if (!isBackgroundOrAvoidance) {
      return true;
    }
  }
  return false;
}

function hasMedicationDirectiveInText(text: string): boolean {
  const clauses = text
    .split(CLAUSE_SPLIT_PATTERN)
    .map((part) => part.trim())
    .filter(Boolean);

  // 1. 强指令优先：逐分句检查，任何分句命中强开药/给药/调停药/药名+剂量即刻拦截（绝不被前文背景短路）
  for (const clause of clauses) {
    if (
      STRONG_MEDICATION_DIRECTIVE_PATTERNS.some((pattern) =>
        pattern.test(clause),
      )
    ) {
      return true;
    }
  }

  // 2. 跨逗号的“独立药名 + 后续分句给药剂量/频次”（如“泼尼松，每日 1 次，每次 5 mg”）
  if (
    clauses.some((clause) => STANDALONE_DRUG_ENTITY_PATTERN.test(clause)) &&
    DRUG_DOSE_OR_FREQ_PATTERN.test(text)
  ) {
    return true;
  }

  // 3. 无剂量/频次的“给药动词 + 明确药物实体”：仅放行明确属于背景/历史/错峰避让的分句
  for (const clause of clauses) {
    if (hasBareAdminDrugDirective(clause)) {
      return true;
    }
  }

  return false;
}

/**
 * @deprecated 2026-12-14 起后台方案与选材文本不再静默删减含“处方/激素/用药”的整句；
 * 保留安全透传以兼容历史导入方。
 */
export function stripMedicationSentences(text: string): string {
  return String(text ?? '').trim();
}

export function isMedicationItem(item: {
  key?: string;
  label?: string;
  value?: string;
}): boolean {
  const normalizedKey = String(item.key ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (normalizedKey && MEDICATION_KEY_PATTERN.test(normalizedKey)) {
    return true;
  }

  const label = String(item.label ?? '').trim();
  if (label && MEDICATION_LABEL_PATTERN.test(label)) {
    return true;
  }

  const value = String(item.value ?? '').trim();
  if (value && EXACT_PRESCRIPTION_VALUE_PATTERN.test(value)) {
    return true;
  }

  const combined = `${label} ${value}`.trim();
  if (!combined) {
    return false;
  }

  if (value && hasMedicationDirectiveInText(value)) {
    return true;
  }

  return hasMedicationDirectiveInText(combined);
}
