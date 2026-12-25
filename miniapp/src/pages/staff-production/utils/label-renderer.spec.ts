import { describe, expect, it } from 'vitest';
import { getShelfLifeText, type LabelData } from './label-renderer';

describe('label-renderer · 动态保质期月数类型与文案行为', () => {
  it('getShelfLifeText 默认 6 个月，传自定义月数时按配置输出', () => {
    expect(getShelfLifeText()).toContain('保质期为6个月');
    expect(getShelfLifeText(9)).toContain('保质期为9个月');
    expect(getShelfLifeText(12)).toContain('保质期为12个月');
    expect(getShelfLifeText(0)).toContain('保质期为6个月');
  });

  it('LabelData 类型允许传入 shelfLifeMonths 可选字段', () => {
    const sample: Pick<LabelData, 'shelfLife' | 'shelfLifeMonths'> = {
      shelfLife: '-18℃ 冷冻保存 9 个月',
      shelfLifeMonths: 9,
    };
    expect(sample.shelfLifeMonths).toBe(9);
  });
});
