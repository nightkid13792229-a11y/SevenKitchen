import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) =>
  readFileSync(resolve(process.cwd(), p), 'utf-8');

describe('brand name unification (Setar赛文的食堂)', () => {
  const fullBrandFiles = [
    'src/pages/login/index.vue',
    'src/pages/home/index.vue',
    'src/pages/me/index.vue',
    'src/pages/account-settings/index.vue',
    'src/pages/favorite-recipes/index.vue',
    'src/pages/recipe-detail/index.vue',
    'src/pages/recipe-designer/publish.vue',
    'src/pages/order-detail/index.vue',
    'src/pages/shared-photos/index.vue',
    'src/pages/privacy/index.vue',
    'src/pages/terms/index.vue',
    'src/pages/diy-sheet/index.vue',
    'src/pages/custom-recipe/index.vue',
    'src/pages/supplement-order-detail/index.vue',
    'src/pages/staff-orders/detail.vue',
    'src/pages/staff-production/utils/canvas-printer.ts',
    'src/pages/staff-production/print-label.vue',
    'src/utils/customer-service.ts',
    'src/utils/vaccine-reminder.ts',
    'src/utils/weight-reminder.ts',
    'src/pages.json',
    'src/manifest.json',
  ];

  const negativeGuardFiles = [
    ...fullBrandFiles,
    'src/pages/calculate-portion/index.vue',
    'src/pages/orders-list/index.vue',
    'src/pages/aftersale-apply/index.vue',
    'src/pages/diy-sheet-list/index.vue',
    'src/pages/recipe-diy/index.vue',
    'src/pages/recipe-nutrition-report/index.vue',
    'src/pages/supplement-order/index.vue',
    'src/pages/supplement-aftersale/index.vue',
    'src/pages/custom-recipe/confirm.vue',
    'src/pages/custom-recipe/delivery.vue',
    'src/pages/custom-recipe/order-detail.vue',
    'src/pages/custom-recipe/aftersale.vue',
    'src/pages/custom-recipe/refund.vue',
    'src/components/CustomerServiceInlineButton.vue',
  ];

  it('uses Setar赛文的食堂 across customer-facing surfaces without extra space', () => {
    for (const file of fullBrandFiles) {
      const content = read(file);
      expect(content).toContain('Setar赛文的食堂');
      expect(content).not.toContain('Setar 赛文的食堂');
    }
  });

  it('no longer exposes legacy brand names or Seven爸 across all guarded pages and utils', () => {
    const bannedTokens = [
      'SevenKitchen',
      'Seven的厨房',
      'seven的厨房',
      '七号厨房',
      '七厨房',
      '赛文鲜食',
      'Setar 赛文的食堂',
      'Seven爸',
    ];
    for (const file of negativeGuardFiles) {
      const content = read(file);
      for (const token of bannedTokens) {
        expect(content, `${file} should not contain "${token}"`).not.toContain(
          token,
        );
      }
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
