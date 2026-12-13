/**
 * 后台营养方案禁药精准红线（2026-12-14“内外有别”重构）。
 *
 * 面向专业营养师的后台工作台完整保留正常专业表述（如“非低脂处方级限制”、
 * “档案显示犬只长期使用激素，需留意血脂风险”），不再见词静默删整句；
 * 仅精准拦截试图把“开药 / 给药 / 调药医嘱”写成非营养执行约束条目（nonNutrient）的情形。
 *
 * C 端顾客文案与营养报告的合规拦截由下游 C 端出口统一把关。
 */

const MEDICATION_KEY_PATTERN =
  /^(?:medication|medications|med|meds|drug|drugs|rx|prescription|prescriptiondrug|用药|药物|服药|给药|处方药|药物治疗|药物方案|用药方案|联合用药)$/;

const MEDICATION_LABEL_PATTERN =
  /^(?:用药|药物|服药|给药|处方药|药物治疗|联合用药|口服药|注射药|停药|加药|调药)(?:建议|方案|安排|指导|管理|要求|说明|计划)?$/;

/** 明确的药物给药 / 治疗指令动作（非营养素/非食材安排） */
const MEDICATION_DIRECTIVE_PATTERNS: RegExp[] = [
  // 显式以“按处方 / 遵医嘱用药”作为执行值
  /^(?:按(?:兽医)?处方|遵医嘱(?:用药|服药)?)$/,
  // 明确的开药 / 联用 / 停药 / 减量 / 疗程服药指令
  /(?:联合用药|药物治疗方案|处方药方案|按疗程服药|遵医嘱服药|按处方服药|按处方用药|按疗程用药)/i,
  /(?:加用|联用|联合使用|启用|开始使用|停用|停服|减量|加量|调整|开具|给予|遵医嘱使用|按处方使用)\s*[^\s，。；;,]{0,12}(?:药物|用药|处方药|抗生素|止痛药|消炎药|激素|类固醇|泼尼松|地塞米松|布地奈德|胰岛素|熊去氧胆酸|磷结合剂|降压药|利尿剂|抗癫痫药|强心药|药)/i,
  // 显式频次 + 给药动词（如“每日口服熊去氧胆酸”“按疗程服药”“每日注射胰岛素”）
  /(?:每日|每天|每次|每\s*\d+\s*小时|按疗程|分次|\b(?:bid|tid|sid|qid|q\d+h)\b)\s*(?:口服|皮下注射|肌肉注射|肌注|静脉滴注|静滴|注射|服用|服药|给药|喂药|灌服)/i,
  // 给药动词 + 明确药物名称（如“注射胰岛素”“口服熊去氧胆酸”“口服阿莫西林”）
  /(?:口服|皮下注射|肌肉注射|肌注|静脉滴注|静滴|注射|喂服|灌服)\s*[\u4e00-\u9fa5A-Za-z0-9\-+（）()]{0,12}(?:胰岛素|抗生素|止痛药|消炎药|处方药|泼尼松|地塞米松|布地奈德|环孢素|阿莫西林|头孢|甲硝唑|多西环素|恩诺沙星|熊去氧胆酸|磷结合剂|美洛昔康|卡洛芬|加巴喷丁|曲马多|奥美拉唑|法莫替丁|硫糖铝|止吐药|马罗匹坦|苯巴比妥|左乙拉西坦|匹莫苯丹|呋塞米|贝那普利|氨氯地平|替米沙坦|左甲状腺素|甲巯咪唑|三洛司坦)/i,
  // 给药动词 + 明确给药剂量/频次/疗程（如“口服 15 mg/kg”“注射 2 单位”）
  /(?:口服|皮下注射|肌注|静滴|注射|服用|服药|给药|喂药|灌服)[^，。；;\n]{0,16}(?:\d+(?:\.\d+)?\s*(?:mg|μg|ug|mcg|ml|IU|片|粒|支|单位)|每日|每天|每次|\b(?:bid|tid|sid|qid|q\d+h)\b|按疗程|按医嘱|按处方)/i,
];

/** 明确属于“背景说明 / 营养口径对比 / 食材错峰安排”的放行特征（前提是不含直接给药剂量/开停药动作） */
const NUTRITION_CONTEXT_EXEMPTION_PATTERN =
  /(?:非[\u4e00-\u9fa5]{0,4}处方级|不按[\u4e00-\u9fa5]{0,6}处方粮|不使用[\u4e00-\u9fa5]{0,6}处方级|(?:使用|服用|口服)[^\s，。；;,]{0,12}(?:背景|病史)|避免与[^\s，。；;,]{0,8}药物同餐|与(?:服药|用药)错开)/;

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
  const combined = `${label} ${value}`.trim();
  if (!combined) {
    return false;
  }

  // 若条款明显是在描述“用药背景下的控脂/选材/错峰喂食”或“非处方级营养口径”，且不含开药/给药指令则放行
  if (
    NUTRITION_CONTEXT_EXEMPTION_PATTERN.test(combined) &&
    !/(?:每日|每天|每次|按疗程|加用|联用|停用|减量|注射|开具|\d+(?:\.\d+)?\s*(?:mg|μg|ug|mcg|ml|IU)\s*\/\s*kg)/i.test(
      combined,
    )
  ) {
    return false;
  }

  if (MEDICATION_DIRECTIVE_PATTERNS.some((pattern) => pattern.test(value))) {
    return true;
  }

  return MEDICATION_DIRECTIVE_PATTERNS.some((pattern) =>
    pattern.test(combined),
  );
}
