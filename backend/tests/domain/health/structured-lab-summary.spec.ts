import { summarizeStructuredLabItems } from '../../../src/domain/health/structured-lab';

describe('summarizeStructuredLabItems · 已检正常面板全貌与贴边临界指标保真', () => {
  it('化验全正常时，摘要保留已检面板分类与贴近参考区间上下限的临界项', () => {
    const allNormal = summarizeStructuredLabItems([
      { name: 'ALT', value: '90.9', unit: 'U/L', refRange: '10.1-100.3', abnormal: false },
      { name: 'TG', value: '0.91', unit: 'mmol/L', refRange: '0.10-1.30', abnormal: false },
      { name: 'CREA', value: '47.9', unit: 'umol/L', refRange: '20.0-123.7', abnormal: false },
      { name: 'PHOS', value: '0.75', unit: 'mmol/L', refRange: '0.70-2.20', abnormal: false },
      { name: 'K+', value: '3.7', unit: 'mmol/L', refRange: '3.5-5.9', abnormal: false },
    ]);

    expect(allNormal.abnormalCount).toBe(0);
    expect(allNormal.previewText).toContain('肝胆');
    expect(allNormal.previewText).toContain('血脂');
    expect(allNormal.previewText).toContain('肾功');
    expect(allNormal.previewText).toContain('电解质');
    expect(allNormal.previewText).toContain('ALT 90.9贴近上限');
    expect(allNormal.previewText).toContain('PHOS 0.75贴近下限');
    expect(allNormal.previewText).toContain('K+ 3.7贴近下限');
  });

  it('仅单项血常规轻度异常时，摘要不掩盖同次已检且全部正常的肝胆/血脂/肾功/电解质面板', () => {
    const oneCbcFlagWithNormalBiochem = summarizeStructuredLabItems([
      { name: 'Mon%', value: '0.101', unit: '', refRange: '0.000-0.100', flag: 'H', abnormal: true },
      { name: 'ALT', value: '90.9', unit: 'U/L', refRange: '10.1-100.3', abnormal: false },
      { name: 'ALP', value: '79.4', unit: 'U/L', refRange: '15.5-212.0', abnormal: false },
      { name: 'TG', value: '0.91', unit: 'mmol/L', refRange: '0.10-1.30', abnormal: false },
      { name: 'TC', value: '4.75', unit: 'mmol/L', refRange: '2.80-8.20', abnormal: false },
      { name: 'BUN', value: '6.23', unit: 'mmol/L', refRange: '2.50-9.60', abnormal: false },
      { name: 'PHOS', value: '0.75', unit: 'mmol/L', refRange: '0.70-2.20', abnormal: false },
    ]);

    expect(oneCbcFlagWithNormalBiochem.abnormalCount).toBe(1);
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('Mon% 0.101（偏高）');
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('另已检');
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('肝胆');
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('血脂');
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('肾功');
    expect(oneCbcFlagWithNormalBiochem.previewText).toContain('电解质');
  });
});
