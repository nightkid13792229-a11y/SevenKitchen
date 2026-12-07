import { flowSystemLine } from '../../../src/application/recipe-designer/agent/prompt';

describe('flowSystemLine', () => {
  it('ORDER 聚焦配方设计并把收尾与交付交给人工弹窗', () => {
    const line = flowSystemLine('ORDER');
    expect(line).toContain('这是订单定制食谱');
    expect(line).toContain('收尾与交付');
  });

  it('CATALOG 说明产品线定位、五阶段样板映射与货架去重，并把收尾文案交给弹窗', () => {
    const line = flowSystemLine('CATALOG');
    expect(line).toContain('这是产品线通用食谱');
    expect(line).toContain('read_series_stages');
    expect(line).toContain('普通成年犬 → 低能量成年犬/老年犬');
    expect(line).toContain('14 周以上幼犬 → 小于 14 周幼犬、繁殖期');
    expect(line).toContain('read_taxonomy');
    expect(line).toContain('系列发布');
  });
});
