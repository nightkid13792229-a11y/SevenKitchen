/**
 * 试吃装全链路回归测试（Task 9）
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatEstimatedShippingText } from '../api/tastingPack';

function read(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf-8');
}

describe('试吃装 · 首页常驻入口（0 库存不隐藏，单款直达详情，多款进列表）', () => {
  const source = read('src/pages/home/index.vue');

  it('只要后台开启且存在已上架商品就常驻展示，不再按 !item.soldOut 过滤', () => {
    expect(source).toContain('tastingPackEntry');
    expect(source).toContain('loadTastingPackEntry');
    expect(source).not.toContain('!item.soldOut');
    expect(source).toContain('items.length === 1');
    expect(source).toContain('/pages/tasting-pack/index?packId=');
    expect(source).toContain('/pages/tasting-pack/list');
  });

  it('入口位于食谱橱窗上方（定制食谱下方），采用同构暖金风格、不含「起订量」字样，且定制食谱小字为单行精简文案', () => {
    const customIdx = source.indexOf('class="custom-recipe-section"');
    const tastingIdx = source.indexOf('class="tasting-pack-entry"');
    const showcaseIdx = source.indexOf('class="recipe-showcase-header"');
    expect(customIdx).toBeGreaterThan(-1);
    expect(tastingIdx).toBeGreaterThan(customIdx);
    expect(showcaseIdx).toBeGreaterThan(tastingIdx);
    expect(source).toContain('class="home-featured-entries"');
    expect(source).toContain("'home-featured-entries--split': tastingPackEntry.visible");
    expect(source).toContain('v-if="tastingPackEntry.visible"');
    expect(source).toContain('section-accent--tasting');
    expect(source).toContain('tpe-action');
    expect(source).toContain('顺丰包邮');
    expect(source).not.toContain('免凑起订量');
    expect(source).not.toContain('不用凑起订量');
    expect(source).toContain('过敏、挑食、调理，专属配方');
    expect(source).toContain("name: '试吃装'");
    expect(source).toContain('味共${totalBags}袋 · 顺丰包邮');
  });

  it('入口失败不能影响首页其它内容', () => {
    expect(source).toContain('fetchTastingPacks');
    expect(source).toContain('入口失败不影响首页其它内容');
  });
});

describe('试吃装 · 列表页与详情页（16:9 封面、纯预计发货日、零库存/促销噪音）', () => {
  const listSource = read('src/pages/tasting-pack/list.vue');
  const detailSource = read('src/pages/tasting-pack/index.vue');

  it('列表页与详情页不含已售罄、立省、list-price、现货、库存不足、到货提醒等噪音', () => {
    for (const src of [listSource, detailSource]) {
      expect(src).not.toContain('已售罄');
      expect(src).not.toContain('立省');
      expect(src).not.toContain('list-price');
      expect(src).not.toContain('现货');
      expect(src).not.toContain('库存不足');
      expect(src).not.toContain('到货提醒');
      expect(src).toContain('aspect-ratio: 16 / 9');
    }
  });

  it('详情页仅展示干净的预计发货时间、食谱原料预览抽屉，并把 estimatedShippingDate 传入结算页', () => {
    expect(detailSource).toContain('quoteTastingPack');
    expect(detailSource).toContain('发货时间');
    expect(detailSource).toContain('formatEstimatedShippingText');
    expect(formatEstimatedShippingText('2026-12-15', true)).toBe('预计 12月15日（今日）发货');
    expect(formatEstimatedShippingText('2026-12-16', false)).toBe('预计 12月16日 发货');
    expect(detailSource).toContain('estimatedShippingDate');
    expect(detailSource).toContain('drawerDish');
    expect(detailSource).toContain("orderKind: 'TASTING_PACK'");
    expect(detailSource).toContain('mode=stockBuy');
    expect(detailSource).toContain('onShareAppMessage');
  });

  it('Task 5：详情页读取动态 shelfLifeMonths，并在 onShow 登录返回后自动刷价', () => {
    const apiSource = read('src/api/tastingPack.ts');
    expect(apiSource).toContain('shelfLifeMonths?: number');
    expect(detailSource).toContain('pack.shelfLifeMonths || 6');
    expect(detailSource).not.toContain('-18℃ 冷冻，保质期 6 个月');
    expect(detailSource).toContain('onShow');
    expect(detailSource).toContain('pack.value && !quote.value');
    expect(detailSource).toContain('refreshQuote()');
  });

  it('2026-12-31：详情页使用 1/2/3 套快速选择器、复用 DogContextPanel 狗狗选择器，且全端展示顺丰冷链包邮（不单独列运费）', () => {
    expect(detailSource).toContain('QUICK_SET_OPTIONS = [1, 2, 3]');
    expect(detailSource).toContain('selectSets(opt)');
    expect(detailSource).toContain('quick-sets-grid');
    expect(detailSource).not.toContain('changeSets(-1)');
    expect(detailSource).toContain('每道食谱 {{ bagsPerRecipe }} 袋 × {{ packSpecG }}g');
    expect(detailSource).toContain('quoteReqToken');
    expect(detailSource).toContain('<DogContextPanel');
    expect(detailSource).toContain('顺丰冷链包邮');
    expect(detailSource).not.toContain('运费结算时计算');
    expect(detailSource).not.toContain('>冷链运费<');
    expect(detailSource).toMatch(/\.footer-price\s*\{[^}]*align-items:\s*flex-end;[^}]*text-align:\s*right;/s);
    expect(listSource).toContain('pack.bagsPerRecipe || 2');
    expect(listSource).toContain('顺丰冷链包邮');
  });
});

describe('试吃装 · 结算页（stockBuy 模式）', () => {
  const source = read('src/pages/checkout/index.vue');

  it('识别试吃装订单、展示预计发货日、不要求选制作日与狗狗，且不含现货噪音', () => {
    expect(source).toContain("orderConfig.value.orderKind === 'TASTING_PACK'");
    expect(source).toContain('isStockOrder');
    expect(source).toContain('estimatedShippingDate');
    expect(source).toContain('if (isStockOrder.value) return true');
    expect(source).toContain("isStockOrder.value ? 'TASTING_PACK' : 'FRESH_FOOD'");
    expect(source).toContain('v-if="!isStockOrder" class="dog-summary-bar"');
    expect(source).toContain('v-if="!isStockOrder" class="prep-summary-box"');
    expect(source).toContain('破损/变质免寄回，全额退款或联系客服补发');
    expect(source).not.toContain('现货商品');
    expect(source).not.toContain('已在库冷冻保存');
  });
});

describe('试吃装 · 页面分包注册', () => {
  it('pages/tasting-pack 分包注册 index、list、multi-order 且不重复注册在主包', () => {
    const pagesJson = JSON.parse(read('src/pages.json'));
    const pkg = pagesJson.subPackages.find(
      (item: any) => item.root === 'pages/tasting-pack',
    );
    expect(pkg).toBeTruthy();
    expect(pkg.pages.map((page: any) => page.path).sort()).toEqual([
      'index',
      'list',
      'multi-order',
    ]);
    const mainPaths = pagesJson.pages.map((page: any) => page.path);
    expect(
      mainPaths.some((path: string) => path.startsWith('pages/tasting-pack/')),
    ).toBe(false);
  });
});

describe('试吃装 · 质量审查修复回归（2027-01-01）', () => {
  it('详情页透传 allergyChecked 防止结算页误弹其他狗狗过敏弹窗，且切换套数走免快照预览接口', () => {
    const detailSource = read('src/pages/tasting-pack/index.vue');
    const checkoutSource = read('src/pages/checkout/index.vue');
    expect(detailSource).toContain('previewTastingPack');
    expect(detailSource).toContain('allergyChecked: true');
    expect(detailSource).toContain('selectedAllergyDogId: selectedAllergyDogId.value');
    expect(checkoutSource).toContain('storedAllergyChecked');
    expect(checkoutSource).toContain('!checkoutAllergyWarning.value && !storedAllergyChecked');
  });

  it('售后页对试吃装隐藏 REMAKE、首页取最低起步价、标签打印上限 500、员工端支持免费补发', () => {
    const aftersaleSource = read('src/pages/aftersale-apply/index.vue');
    const homeSource = read('src/pages/home/index.vue');
    const printSource = read('src/pages/staff-production/print-label.vue');
    const staffDetailSource = read('src/pages/staff-orders/detail.vue');
    expect(aftersaleSource).toContain("if (order.type === 'TASTING_PACK')");
    expect(aftersaleSource).toContain('如需免费补发');
    expect(homeSource).toContain('Math.min(...validPrices)');
    expect(printSource).toContain('isTastingPackLabel ? 500 : 10');
    expect(staffDetailSource).toContain('handleReshipTastingPack');
    expect(staffDetailSource).toContain('/reship');
  });
});
