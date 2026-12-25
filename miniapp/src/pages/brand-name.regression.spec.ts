import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) =>
  readFileSync(resolve(process.cwd(), p), 'utf-8');

describe('brand name unification (Setar赛文的食堂)', () => {
  const customerFacingFiles = [
    'src/pages/login/index.vue',
    'src/pages/home/index.vue',
    'src/pages/favorite-recipes/index.vue',
    'src/pages/recipe-detail/index.vue',
    'src/pages/recipe-designer/publish.vue',
    'src/pages/order-detail/index.vue',
    'src/pages/shared-photos/index.vue',
    'src/pages/privacy/index.vue',
    'src/pages/terms/index.vue',
    'src/pages/diy-sheet/index.vue',
    'src/utils/customer-service.ts',
    'src/pages/staff-production/utils/canvas-printer.ts',
    'src/pages/staff-production/print-label.vue',
  ];

  it('uses Setar赛文的食堂 across customer-facing surfaces without extra space', () => {
    for (const file of customerFacingFiles) {
      const content = read(file);
      expect(content).toContain('Setar赛文的食堂');
      expect(content).not.toContain('Setar 赛文的食堂');
    }
  });

  it('no longer exposes Seven的厨房, seven的厨房, 七号厨房, 七厨房, or Seven爸 to customers', () => {
    for (const file of customerFacingFiles) {
      const content = read(file);
      expect(content).not.toContain('Seven的厨房');
      expect(content).not.toContain('seven的厨房');
      expect(content).not.toContain('七号厨房');
      expect(content).not.toContain('七厨房');
      expect(content).not.toContain('Seven爸');
    }
  });

  it('定制链路找客服走企业微信客服，而不是让顾客去加个人微信号', () => {
    /**
     * 2026-09-28 变更：此前这两处弹的是一句"微信号：SevenKitchen"，
     * 让顾客自己去加好友。而小程序**已经接入企业微信客服**
     * （后台 corp_id / open_kfid 均已配置，全站其它入口都用
     * wx.openCustomerServiceChat），定制链路却是个例外。
     * 现在统一走企微客服通道，个人微信号不再需要。
     */
    // 2026-10-24：定制专属列表已删除；统一订单页用自己的客服入口
    expect(read('src/pages/orders-list/index.vue')).toContain(
      'CustomerServiceInlineButton',
    );
  });
});
