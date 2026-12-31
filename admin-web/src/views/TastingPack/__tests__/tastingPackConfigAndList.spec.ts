import { describe, expect, it } from 'vitest';
import configSrc from '../Config.vue?raw';
import listSrc from '../List.vue?raw';
import pricingPageSrc from '../../Settings/Pricing.vue?raw';

describe('AdminWeb TastingPack Config.vue (Task 7)', () => {
  it('使用「试吃装目标利润率」与含邮费包邮中文公式说明，包含截单时间与缺货自动制作袋数', () => {
    expect(configSrc).toContain('试吃装目标利润率');
    expect(configSrc).toContain('商品包邮价 = 单套商品成本 ÷ (1 − 目标利润率) + 单套冷链运费');
    expect(configSrc).toContain('unitShippingCost');
    expect(configSrc).toContain('dailyCutoffTime');
    expect(configSrc).toContain('autoProduceBags');
    expect(configSrc).toContain('shelfLifeMonths');
  });

  it('彻底移除试吃倍率、划线价、立省、成本基数等旧字段与文案', () => {
    expect(configSrc).not.toContain('试吃倍率');
    expect(configSrc).not.toContain('tastingMultiplier');
    expect(configSrc).not.toContain('划线价');
    expect(configSrc).not.toContain('立省');
    expect(configSrc).not.toContain('成本基数');
    expect(configSrc).not.toContain('costBasisMode');
  });

  it('Pricing.vue 试吃装 Tab 副标题使用「目标利润率」且移除「试吃倍率」', () => {
    expect(pricingPageSrc).toContain('目标利润率');
    expect(pricingPageSrc).not.toContain('试吃倍率');
  });
});

describe('AdminWeb TastingPack List.vue (Task 7)', () => {
  it('使用 el-upload + recipeApi.uploadImage 上传 16:9 封面，展示 16:9 食谱缩略图与实时成本售价预览', () => {
    expect(listSrc).toContain('el-upload');
    expect(listSrc).toContain('recipeApi.uploadImage');
    expect(listSrc).toContain('16 / 9');
    expect(listSrc).toContain('quotePreview');
    expect(listSrc).toContain('manualPrice');
  });

  it('移除每道菜袋数、每袋克重、单次限购、划线价等冗余输入，并统一展示每道 2 袋 × 100g 规格', () => {
    expect(listSrc).not.toContain('每道菜袋数');
    expect(listSrc).not.toContain('每袋克重');
    expect(listSrc).not.toContain('单次限购');
    expect(listSrc).not.toContain('maxSetsOverride');
    expect(listSrc).not.toContain('unitListPrice');
    expect(listSrc).toContain('2 袋 × 100g');
    expect(listSrc).not.toContain('1 袋 × 100g');
    expect(configSrc).toContain('2 袋 × 100g');
    expect(configSrc).not.toContain('1 袋 × 100g');
  });

  it('下架食谱降级提示与算价防竞态令牌已就位（接入纯函数守卫）', () => {
    expect(listSrc).toContain('pricingAvailable === false');
    expect(listSrc).toContain('describePricingUnavailable');
    expect(listSrc).toContain('buildSelectedRecipeCards');
    expect(listSrc).toContain('previewGuard');
  });
});
