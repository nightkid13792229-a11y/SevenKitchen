import { flowSystemLine } from '../../../src/application/recipe-designer/agent/prompt';

describe('flowSystemLine', () => {
  it('ORDER 说明订单设计不写卖点', () => {
    expect(flowSystemLine('ORDER')).toContain('不写一句话卖点');
  });

  it('CATALOG 不追加任何说明', () => {
    expect(flowSystemLine('CATALOG')).toBeNull();
  });
});
