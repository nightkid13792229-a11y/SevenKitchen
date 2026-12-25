/**
 * 试吃后复购闭环回归测试（Task 10）
 *
 * 覆盖：
 * 1. 订单详情页：试吃装彻底隐藏备料照片；16:9 封面勾选列表；单行「预定」；底部「按这 X 道去定制」与「预定选中的 X 道」
 * 2. Review Focus #5：已下架食谱置灰「已下架」不可勾选或预定
 * 3. 多食谱合并预定页 multi-order.vue：选狗算各菜推荐克重、逐道 7/15/30 天独立周期折扣、整单 >= 1000g 起订、调 /orders/quote-multi 进 checkout?mode=multiFreshBuy
 * 4. 定制食谱问卷页 custom-recipe/index.vue：承接 tasting_pack_custom_handoff 自动预填/追加【试吃装偏好参考】
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function read(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf-8');
}

describe('Task 10 · 试吃装订单详情页快速定位与转化闭环', () => {
  const detailSrc = read('src/pages/order-detail/index.vue');

  it('试吃装订单彻底隐藏备料照片区块', () => {
    expect(detailSrc).toContain('!isStockOrder &&');
    expect(detailSrc).toContain('order.productionPhotos');
  });

  it('按 16:9 渲染包含食谱、支持勾选、单行「预定」按钮与底部双按钮操作栏', () => {
    expect(detailSrc).toContain('aspect-ratio: 16 / 9');
    expect(detailSrc).toContain('预定');
    expect(detailSrc).not.toContain('买正装');
    expect(detailSrc).toContain('按这');
    expect(detailSrc).toContain('去定制');
    expect(detailSrc).toContain('预定选中的');
    expect(detailSrc).toContain('/pages/recipe-order/index?id=');
    expect(detailSrc).toContain('/pages/tasting-pack/multi-order');
    expect(detailSrc).toContain('/pages/custom-recipe/index');
  });

  it('Review Focus #5：已下架食谱置灰提示「已下架」且阻止勾选和预定', () => {
    expect(detailSrc).toContain('isAvailable === false');
    expect(detailSrc).toContain('已下架');
  });

  it('Task 4：订单详情页增加试吃装徽标、进度/ETA 透传、隐藏申请重做、动态保质期与复购路由', () => {
    expect(detailSrc).toContain('hero-tasting-tag');
    expect(detailSrc).toContain(':is-tasting-pack="isStockOrder"');
    expect(detailSrc).toContain("付款后安排发货");
    expect(detailSrc).toContain('!isStockOrder && canApplyRemake');
    expect(detailSrc).toContain('请申请全额退款或联系客服免费补发');
    expect(detailSrc).toContain('tastingPackShelfLifeMonths');
    expect(detailSrc).toContain('每套 1 袋 × 100g');
    expect(detailSrc).toContain('canPickTastingDishes');
    expect(detailSrc).toContain('/pages/tasting-pack/index?packId=');
    expect(detailSrc).toContain('/pages/tasting-pack/multi-order?recipeIds=');
  });

  it('Task 4：我的订单列表增加试吃装徽标、鲜食子筛选、进度/ETA 透传、多食谱汇总与防重做/复购路由', () => {
    const listSrc = read('src/pages/orders-list/index.vue');
    expect(listSrc).toContain('order-type-tag--tasting');
    expect(listSrc).toContain('selectedFoodSubtype');
    expect(listSrc).toContain('全部鲜食');
    expect(listSrc).toContain('常规鲜食');
    expect(listSrc).toContain(":is-tasting-pack=\"order._orderType === 'food' && isStockOrderRow(order)\"");
    expect(listSrc).toContain("isTastingPack:\n      order._orderType === 'food' && isStockOrderRow(order as FoodOrderRow)");
    expect(listSrc).toContain('order.tastingPackSets');
    expect(listSrc).toContain('multiRecipeIds');
    expect(listSrc).toContain('totalPackageCount');
    expect(listSrc).toContain('!isStockOrderRow(order) && canApplyRemake');
    expect(listSrc).toContain('/pages/tasting-pack/index?packId=');
    expect(listSrc).toContain('/pages/tasting-pack/multi-order?recipeIds=');
  });
});

describe('Task 10 · 多食谱合并预定页（multi-order.vue）与结算页支持', () => {
  const multiSrc = read('src/pages/tasting-pack/multi-order.vue');
  const checkoutSrc = read('src/pages/checkout/index.vue');

  it('multi-order.vue 支持选狗、按能量密度算每袋克重、单菜 7/15/30 天周期折扣、>=1000g 校验并调用 quoteMultiRecipeFreshFood', () => {
    expect(multiSrc).toContain('DogContextPanel');
    expect(multiSrc).toContain('quoteMultiRecipeFreshFood');
    expect(multiSrc).toContain('15天');
    expect(multiSrc).toContain('30天');
    expect(multiSrc).toContain('98折');
    expect(multiSrc).toContain('95折');
    expect(multiSrc).toContain('aspect-ratio: 16 / 9');
    expect(multiSrc).toContain('minOrderMet');
    expect(multiSrc).toContain('mode=multiFreshBuy');
  });

  it('checkout/index.vue 支持 multiFreshBuy 多食谱合并结算模式', () => {
    expect(checkoutSrc).toContain('multiFreshBuy');
    expect(checkoutSrc).toContain('isMultiFreshOrder');
  });

  it('Task 6：multi-order.vue 串行先狗后菜、生命阶段匹配与高风险确认、自定义分装防归零、onShow 刷新狗狗与传 multiQuoteItems', () => {
    expect(multiSrc).toContain('await loadDogs({ preferredDogId })');
    expect(multiSrc).toContain('manual:');
    expect(multiSrc).toContain('confirmLifeStageMismatch');
    expect(multiSrc).toContain("mode: 'cycle' | 'custom'");
    expect(multiSrc).toContain("row.mode === 'custom'");
    expect(multiSrc).toContain('estimatedFeedDays');
    expect(multiSrc).toContain('multiQuoteItems');
    expect(multiSrc).not.toContain('if (dogs.value.length === 0) {\n    void loadDogs();');
  });

  it('Review Fix & QA Fix：multi-order.vue 防止换狗并发串单、报价过期覆盖、防双击、自定义输入失焦竞态与 30g 下限', () => {
    expect(multiSrc).toContain('canProceedMultiOrder');
    expect(multiSrc).toContain('isQuoteResponseCurrent');
    expect(multiSrc).toContain('quoteToken');
    expect(multiSrc).toContain('proceedingCheckout');
    expect(multiSrc).toContain('flushPendingCustomInputs');
    expect(multiSrc).toContain('recipesMatchedDogId');
    expect(multiSrc).toContain('initialLoadDone');
    expect(multiSrc).toContain('recipeLoadToken');
    expect(multiSrc).toContain('if (token !== recipeLoadToken) return');
    expect(multiSrc).toContain('parseUniqueRecipeIds');
  });

  it('Task 6 & QA Fix：checkout/index.vue 多食谱去重分装明细、隐藏 0g 每日食量、续价调 quoteMultiRecipeFreshFood、跨截单 ETA 变更提醒、16:9 封面与专属取消说明', () => {
    expect(checkoutSrc).toContain('v-if="!isMultiFreshOrder && orderConfig.packagePlan.length"');
    expect(checkoutSrc).toContain('isMultiFreshOrder.value || !orderConfig.value.dailyIntakeG');
    expect(checkoutSrc).toContain('quoteMultiRecipeFreshFood');
    expect(checkoutSrc).toContain('orderConfig.value.estimatedShippingDate = res.data.estimatedShippingDate');
    expect(checkoutSrc).toContain('etaChanged');
    expect(checkoutSrc).toContain('aspect-ratio: 16 / 9');
    expect(checkoutSrc).toContain('发货准备前可自助取消并全额退款');
    expect(checkoutSrc).not.toContain('现货商品');
    expect(checkoutSrc).not.toContain('已在库冷冻保存');
  });
});

describe('Task 10 · 定制食谱问卷页承接试吃偏好', () => {
  const customSrc = read('src/pages/custom-recipe/index.vue');

  it('读取 tasting_pack_custom_handoff 并预填/追加【试吃装偏好参考】到备注草稿而不覆盖已有输入', () => {
    expect(customSrc).toContain('tasting_pack_custom_handoff');
    expect(customSrc).toContain('【试吃装偏好参考】');
    expect(customSrc).toContain('additionalNotes');
  });

  it('Task 5 & QA Fix：在 draftHydrating 解除锁并校验 token 后通过 settleTastingHandoffAfterArchiveLoad 安全写入试吃偏好（避免档案加载失败误落空草稿）', () => {
    expect(customSrc).toContain('readTastingHandoffNames');
    expect(customSrc).toContain('settleTastingHandoffAfterArchiveLoad');
    const finallyMatch =
      customSrc.match(/finally \{\s*if \(token !== dogLoadToken\.value\) return;[\s\S]*?draftHydrating\.value = false;([\s\S]*?)\n  \}/)?.[1] || '';
    expect(finallyMatch).toContain('settleTastingHandoffAfterArchiveLoad');
    expect(finallyMatch).toContain('summaryLoaded');
  });
});
