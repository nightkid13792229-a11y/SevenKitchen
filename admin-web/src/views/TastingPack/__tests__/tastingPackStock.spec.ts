import { describe, expect, it } from 'vitest';
import indexSrc from '../index.vue?raw';
import stockSrc from '../Stock.vue?raw';
import orderCenterSrc from '../../OrderCenter/index.vue?raw';

describe('AdminWeb TastingPack index.vue & Stock.vue (Task 8)', () => {
  it('TastingPack/index.vue 收口为 2 个 Tab（商品、100g试吃袋库存），移除旧的手动备货 Tab', () => {
    expect(indexSrc).toContain('商品');
    expect(indexSrc).toContain('100g试吃袋库存');
    expect(indexSrc).not.toContain('ProductionPlans');
    expect(indexSrc).not.toContain('name="plans"');
  });

  it('Stock.vue 按单道食谱展示 100g 试吃袋可用/锁定/在途、流水、盘点调整与按配置主动备货，无旧批次 FEFO 噪音', () => {
    expect(stockSrc).toContain('listRecipeBagStocks');
    expect(stockSrc).toContain('listRecipeBagLedger');
    expect(stockSrc).toContain('adjustRecipeBagStock');
    expect(stockSrc).toContain('triggerRecipeBagProduction');
    expect(stockSrc).toContain('autoProduceBags');
    expect(stockSrc).toContain('主动做 {{ autoProduceBags }} 袋');
    expect(stockSrc).not.toContain('expirySweep');
    expect(stockSrc).not.toContain('先到期先出');
  });

  it('OrderCenter/index.vue 在鲜食 Tab 下支持「全部鲜食 / 常规鲜食 / 试吃装」子类型筛选', () => {
    expect(orderCenterSrc).toContain('foodSubtype');
    expect(orderCenterSrc).toContain('全部鲜食');
    expect(orderCenterSrc).toContain('常规鲜食');
    expect(orderCenterSrc).toContain('试吃装');
  });
});
