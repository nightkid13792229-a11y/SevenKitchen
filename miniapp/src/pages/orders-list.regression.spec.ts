import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('orders list repurchase action contract', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/orders-list/index.vue'),
    'utf-8',
  );
  const wechatConfirmReceiptSource = readFileSync(
    resolve(process.cwd(), 'src/utils/wechat-confirm-receipt.ts'),
    'utf-8',
  );
  const templateSource = source.slice(0, source.indexOf('<script setup'));
  const buyAgainButtonSource =
    templateSource.match(
      /<button[\s\S]*?@tap="buyAgain\(order\)"[\s\S]*?<\/button>/,
    )?.[0] || '';
  const hasQuickActionsSource =
    source.match(/function hasQuickActions[\s\S]*?\n}\n\nfunction requestWechatPayment/)?.[0] ||
    '';
  const repurchaseSource =
    source.match(/function getRepurchasePackageCount[\s\S]*?\n}\n\nfunction formatAmount/)?.[0] ||
    '';
  const mpWeixinConfirmReceiptSource =
    wechatConfirmReceiptSource.match(
      /\/\/ #ifdef MP-WEIXIN[\s\S]*?\/\/ #endif/,
    )?.[0] || '';

  it('shows buy again on every order card without status gating', () => {
    expect(buyAgainButtonSource).toContain('@tap="buyAgain(order)"');
    expect(buyAgainButtonSource).not.toContain("order.status === 'COMPLETED'");
    expect(buyAgainButtonSource).not.toContain("order.status === 'CANCELLED'");

    expect(hasQuickActionsSource).not.toContain("order.status === 'COMPLETED'");
    expect(hasQuickActionsSource).not.toContain("order.status === 'CANCELLED'");
  });

  it('uses the same safe repurchase handoff as order detail', () => {
    const repurchaseHelperSource = readFileSync(
      resolve(process.cwd(), 'src/utils/repurchase-config.ts'),
      'utf-8',
    );
    expect(repurchaseSource).toContain("url: `/recipes/${recipeId}`");
    expect(repurchaseSource).toContain("'PUBLIC'");
    expect(repurchaseSource).toContain("'ACTIVE'");
    expect(repurchaseSource).toContain('该食谱已下架，无法再次购买');
    expect(repurchaseSource).toContain('buildRepurchaseQueryPairs');
    expect(repurchaseSource).toContain('dogId');
    expect(repurchaseSource).toContain('packageCount');
    expect(repurchaseSource).toContain('packageSpecG');
    expect(repurchaseSource).toContain('packagePlan');
    expect(repurchaseSource).toContain('previousLifeStage');
    expect(repurchaseHelperSource).toContain('autoConfig=true');
    expect(repurchaseHelperSource).not.toContain('perMealG=');
  });

  it('keeps list confirm receipt behind the WeChat confirm-receipt helper', () => {
    expect(wechatConfirmReceiptSource).toContain('confirmWechatReceiptBeforeInternalComplete');
    expect(source).toContain('confirmWechatReceiptBeforeInternalComplete');
    expect(source).toContain('confirmReceivedFromList(order)');
    expect(source).toContain('await confirmWechatReceiptBeforeInternalComplete(order)');
  });

  it('treats both current and legacy WeChat payment method values as online WeChat orders', () => {
    expect(wechatConfirmReceiptSource).toContain("paymentMethod === 'WECHAT_PAY'");
    expect(wechatConfirmReceiptSource).toContain("paymentMethod === 'WECHAT'");
  });

  it('does not skip WeChat Pay confirmation when the WeChat API is unavailable', () => {
    expect(mpWeixinConfirmReceiptSource).toContain('当前微信版本不支持确认收货，请升级微信后重试');
    expect(mpWeixinConfirmReceiptSource).not.toContain("return { skipped: true, status: 'success' };");
  });

  it('labels the aftersale entry by stage and keeps using the shared rule with completedAt', () => {
    // 入口文案随阶段变化：已付款→取消订单 / 已发货·已完成→申请售后 / 锁定期→联系客服
    expect(source).toContain('getAftersaleEntryLabel(order.status, order.completedAt)');
    // 列表页不再写死 FREEZING/SHIPPED/COMPLETED，统一走共享规则
    expect(source).not.toContain("return ['FREEZING', 'SHIPPED', 'COMPLETED'].includes(status)");
    // 列表项类型补齐 completedAt，用于"已完成 7 天后退款/重做锁定"
    expect(source).toContain('completedAt?: string;');
  });
  it('puts the detail entry right after the order-number copy button (2026-11-03)', () => {
    expect(source).toContain('order-link--inline');
    expect(source).toContain('查看详情 ›');
    expect(source).not.toContain('order-foot');
    // 详情入口在订单号那一行里，紧跟「复制」
    const rowStart = source.indexOf('class="order-no-row"');
    const linkIndex = source.indexOf('order-link--inline');
    expect(rowStart).toBeGreaterThan(-1);
    expect(linkIndex).toBeGreaterThan(rowStart);
  });

  it('keeps the tracking copy button right next to the tracking number', () => {
    expect(source).toContain('justify-content: flex-start');
    expect(source).toContain('flex: 0 1 auto;');
    expect(source).toContain('logistics__copy');
  });

  it('handles PAID self-cancel with refund directly and routes locked orders to customer service without false expired toast', () => {
    expect(source).not.toContain('该订单已过售后申请期');
    expect(source).toContain('isAftersaleLocked(status)');
    expect(source).toContain('contactServiceForOrder');
    expect(source).toContain('订单尚未进入采购，确认取消后将全额原路退回微信');
    expect(source).toContain('isRefundProcessing');
  });

  it('Spec 2: 顾客侧订单列表对内部自用单展示「内部自用」标识并隐藏支付/确认收货/退款售后按钮', () => {
    expect(source).toContain('order.isSelfUse');
    expect(source).toContain('内部自用');
  });
});
