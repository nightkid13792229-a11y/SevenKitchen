import {
  isMedicationItem,
  stripMedicationSentences,
} from '../../../src/application/recipe-designer/clinical-plan/medication';

describe('medication-free plan text (2026-12-14 内外有别治理)', () => {
  it('stripMedicationSentences 不再静默删减后台专业表述（安全透传）', () => {
    const luluText =
      '故取高肉鲜食常用耐受区间下缘 20% DM 作为上限，不做低脂处方级限制；不使用肝病处方级的限蛋白/限铜约束。';
    expect(stripMedicationSentences(luluText)).toBe(luluText);

    const steroidText =
      '档案显示犬只长期使用激素，需留意血脂风险；本方案优先控制脂肪上限。';
    expect(stripMedicationSentences(steroidText)).toBe(steroidText);
  });

  it('isMedicationItem 精准拦截把开药/给药医嘱写成非营养执行条目', () => {
    expect(
      isMedicationItem({ key: 'medication', label: '用药', value: '按处方' }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'udca',
        label: '利胆建议',
        value: '每日口服熊去氧胆酸 15 mg/kg',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'udca_plain',
        label: '利胆用药',
        value: '每日口服熊去氧胆酸',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'insulin',
        label: '血糖管理',
        value: '注射胰岛素',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'abx',
        label: '抗感染',
        value: '加用抗生素',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'steroid',
        label: '抗炎方案',
        value: '加用泼尼松或止痛药',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'course',
        label: '疗程安排',
        value: '按疗程服药',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'combo',
        label: '综合安排',
        value: '联合用药方案',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'taper',
        label: '减停建议',
        value: '停用某处方药并减量口服药',
      }),
    ).toBe(true);
    // 无动词药名 + 剂量/频次强拦截
    expect(
      isMedicationItem({
        key: 'abx_dose',
        label: '抗感染参考',
        value: '阿莫西林 20 mg/kg 每日两次',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'udca_dose',
        label: '胆囊管理',
        value: '熊去氧胆酸 15 mg/kg/天',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'nsaid_dose',
        label: '镇痛管理',
        value: '美洛昔康 0.1 mg/kg 每日一次',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'pred_schedule',
        label: '日程安排',
        value: '每日 1 次，每次 5 mg 泼尼松',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'pred_oral',
        label: '配合事项',
        value: '口服 10 mg 泼尼松',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'kbr_dose',
        label: '神经管理',
        value: '溴化钾 30 mg/kg/天',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'adjust_bp',
        label: '血压管理',
        value: '调整降压药剂量',
      }),
    ).toBe(true);
    // 混合句（背景说明 + 真实开药/给药指令）绝不允许被前文背景短路绕过
    expect(
      isMedicationItem({
        key: 'mixed_udca',
        label: '胆囊管理',
        value: '因长期使用激素背景，口服熊去氧胆酸保护胆囊',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'mixed_abx',
        label: '脂肪与感染',
        value: '非低脂处方级，同时给予阿莫西林',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'mixed_pred_dose',
        label: '激素管理',
        value: '因长期使用激素背景，口服 10 mg 泼尼松',
      }),
    ).toBe(true);
    expect(
      isMedicationItem({
        key: 'mixed_nocomma',
        label: '胆囊管理',
        value: '因长期使用激素背景口服熊去氧胆酸',
      }),
    ).toBe(true);
  });

  it('isMedicationItem 放行正常行业定位、用药背景说明与食材错峰安排', () => {
    expect(
      isMedicationItem({ key: 'texture', label: '质地', value: '肉泥' }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'fat_positioning',
        label: '脂肪口径定位',
        value: '非低脂处方级，取高肉鲜食耐受区间下缘 20% DM',
      }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'protein_positioning',
        label: '蛋白策略',
        value: '不按商业处方粮低蛋白口径，维持高肉鲜食常规蛋白水平',
      }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'steroid_context',
        label: '控脂提示',
        value: '因长期使用激素背景注意控脂',
      }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'meal_timing',
        label: '食材喂食安排',
        value: '避免与某药物同餐影响吸收的食材安排',
      }),
    ).toBe(false);
    // 自然中文用药背景、餐次安排、错峰喂食不误杀
    expect(
      isMedicationItem({
        key: 'pred_fat_bg',
        label: '控脂原因',
        value: '因长期口服泼尼松，需控制膳食脂肪',
      }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'pred_meal_split',
        label: '分餐控脂',
        value: '因长期口服泼尼松背景，每日分3餐温和控脂',
      }),
    ).toBe(false);
    expect(
      isMedicationItem({
        key: 'bp_meal_shift',
        label: '喂食时间',
        value: '调整喂食时间避开降压药',
      }),
    ).toBe(false);
  });
});
