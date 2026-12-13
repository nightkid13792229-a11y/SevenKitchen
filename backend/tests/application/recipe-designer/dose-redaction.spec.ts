import { redactDrugDoses } from '../../../src/application/recipe-designer/agent/dose-redaction';

describe('redactDrugDoses', () => {
  it('去掉 mg/kg 药物剂量', () => {
    const result = redactDrugDoses('磷结合剂起始 30–60 mg/kg/天分次拌食。');
    expect(result.text).toContain('按兽医处方');
    expect(result.text).not.toContain('mg/kg');
    expect(result.redactions).toBe(1);
  });

  it('去掉每日/每次药物剂量（含每日口服形态）', () => {
    expect(redactDrugDoses('每日 10 mg 口服。').text).not.toContain('10 mg');
    expect(redactDrugDoses('每次 5 ml，一天两次。').text).not.toContain('5 ml');

    const pred = redactDrugDoses('每日口服 10 mg 泼尼松');
    expect(pred.text).toContain('按兽医处方');
    expect(pred.text).not.toContain('10 mg');
    expect(pred.redactions).toBe(1);
  });

  it('营养目标与血清口径不动', () => {
    const text = '膳食磷 0.2–0.5% DM；血磷 <4.6 mg/dl；钙 1.25 g/1000kcal。';
    const result = redactDrugDoses(text);
    expect(result.text).toBe(text);
    expect(result.redactions).toBe(0);
  });

  it('营养目标里的 mg/kg 干物质不脱敏', () => {
    const text = '锌 15 mg/kg 干物质；维生素 D 500 IU/kg DM。';
    const result = redactDrugDoses(text);
    expect(result.text).toBe(text);
    expect(result.redactions).toBe(0);
  });

  it('合法营养素与功能性成分推荐量不被误杀成按兽医处方（含同句用药背景与口服/服用表达）', () => {
    const cases = [
      '建议补充 EPA+DHA 120 mg/kg^0.75/天，支持抗炎代谢。',
      '临床常用鱼油 EPA+DHA 50–100 mg/kg 体重/天。',
      '可搭配 L-肉碱 7–14 mg/kg 协助脂肪代谢。',
      '抗氧化支持可参考每日 400 IU 维生素 E。',
      '牛磺酸 50 mg/kg/天；洋车前子壳 每日 500 mg；益生菌 每日 100 mg。',
      '激素背景犬建议补充 EPA+DHA 120 mg/kg^0.75/天',
      '因长期使用激素，建议补充维生素 E，每日 400 IU',
      '正在用药期间建议补充牛磺酸 50 mg/kg/天',
      '每日口服 400 IU 维生素 E',
      '每日服用 500 mg 牛磺酸',
    ];
    for (const text of cases) {
      const result = redactDrugDoses(text);
      expect(result.text).toBe(text);
      expect(result.redactions).toBe(0);
    }
  });

  it('真实药物给药剂量与含矿物质字样的药物盐名依然精准脱敏', () => {
    const pred = redactDrugDoses('泼尼松 1 mg/kg，每日一次。');
    expect(pred.text).toContain('按兽医处方');
    expect(pred.text).not.toContain('1 mg/kg');

    const amox = redactDrugDoses('阿莫西林 20 mg/kg 每日两次');
    expect(amox.text).toBe('阿莫西林 按兽医处方');
    expect(amox.text).not.toContain('20 mg/kg');

    // 口服 / /天 / bid 等形态
    for (const raw of [
      '口服 10 mg 泼尼松',
      '泼尼松 10 mg/天',
      '泼尼松 10 mg bid',
    ]) {
      const res = redactDrugDoses(raw);
      expect(res.text).toContain('按兽医处方');
      expect(res.text).not.toContain('10 mg');
      expect(res.redactions).toBe(1);
    }

    // 单字矿物质药物盐名不可被 钾/钠/磷 白名单误放行
    for (const saltCase of [
      '溴化钾 30 mg/kg/天',
      '青霉素钠 20 mg/kg 每日两次',
      '双氯芬酸钠 1 mg/kg/天',
      '环磷酰胺 50 mg/kg/天',
      '甲泼尼龙 1 mg/kg 每日一次',
      '奥拉替尼 0.5 mg/kg 每日两次',
    ]) {
      const res = redactDrugDoses(saltCase);
      expect(res.text).toContain('按兽医处方');
      expect(res.text).not.toContain('mg/kg');
      expect(res.redactions).toBe(1);
    }

    const mixed = redactDrugDoses(
      '营养支持可给 EPA+DHA 120 mg/kg^0.75/天；不要自行给阿莫西林 15 mg/kg 每日两次。',
    );
    expect(mixed.text).toContain('EPA+DHA 120 mg/kg^0.75/天');
    expect(mixed.text).toContain('不要自行给阿莫西林 按兽医处方。');
    expect(mixed.text).not.toContain('15 mg/kg');
    expect(mixed.redactions).toBe(1);
  });

  it('只说"不涉及剂量"不动', () => {
    const text = '本食谱不涉及药物剂量，用药按兽医处方。';
    expect(redactDrugDoses(text).redactions).toBe(0);
  });
});
