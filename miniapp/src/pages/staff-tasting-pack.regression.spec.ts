/**
 * 试吃装员工端全链路回归测试（Task 11）
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function read(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf-8');
}

describe('试吃装 · 员工端采购清单区分（试吃装采购 vs 鲜食日采 / 补货）', () => {
  const listSource = read('src/pages/staff-purchasing/index.vue');
  const detailSource = read('src/pages/staff-purchasing/detail.vue');

  it('采购列表页识别 isTastingPack / sourceTastingPackPlanId 并展示「试吃装采购」金色标签', () => {
    expect(listSource).toContain('isTastingPack');
    expect(listSource).toContain('sourceTastingPackPlanId');
    expect(listSource).toContain('试吃装采购');
    expect(listSource).toContain('tasting');
  });

  it('采购详情页头部同样醒目展示「试吃装采购」徽标', () => {
    expect(detailSource).toContain('isTastingPack');
    expect(detailSource).toContain('sourceTastingPackPlanId');
    expect(detailSource).toContain('试吃装采购');
  });

  it('采购首页在 Tab 1「今日待买」走 status: PENDING 专用查询展示「试吃装采购待办」且计入角标（不写死 40 袋）', () => {
    expect(listSource).toContain('pendingTastingPurchaseLists');
    expect(listSource).toContain("status: 'PENDING'");
    expect(listSource).toContain('试吃装采购待办');
    expect(listSource).toContain('pendingTastingPurchaseLists.value.length');
    expect(listSource).not.toContain('自动生成 40 袋制作单');
  });
});

describe('试吃装 · 员工端厨房生产（试吃装制作单 · 100g×40袋 · 免备料拍照 · 实得袋数入库）', () => {
  const apiSource = read('src/pages/staff-production/api/production.ts');
  const listSource = read('src/pages/staff-production/index.vue');
  const detailSource = read('src/pages/staff-production/detail.vue');

  it('production API 支持 actualBags 与 isTastingPackTask / stockPortionPlan（packageSpecG/packageCount）/ requiresPrepPhotos 字段', () => {
    expect(apiSource).toContain('actualBags?: number');
    expect(apiSource).toContain('isTastingPackTask');
    expect(apiSource).toContain('stockPortionPlan');
    expect(apiSource).toContain('packageSpecG: number');
    expect(apiSource).toContain('packageCount: number');
    expect(apiSource).toContain('requiresPrepPhotos');
  });

  it('生产任务列表展示「试吃装制作单」徽标与 100g × 40 袋规格', () => {
    expect(listSource).toContain('试吃装制作单');
    expect(listSource).toContain('isTastingPackTask');
    expect(listSource).toContain('stockPortionPlan');
  });

  it('生产任务详情页在试吃装任务下隐藏客户/狗狗分装区与备料照片上传区，允许无照片按实得袋数完工', () => {
    expect(detailSource).toContain('试吃装制作单');
    expect(detailSource).toContain('isTastingPackTask');
    expect(detailSource).toContain('requiresPrepPhotos');
    expect(detailSource).toContain('stockPortionPlan');
    expect(detailSource).toContain('actualBags');
    expect(detailSource).toContain('免备料拍照');
  });

  it('纯自用单（isSelfUseOnlyTask）免备料拍照并展示「内部自用单」标识', () => {
    expect(apiSource).toContain('isSelfUseOnlyTask?: boolean');
    expect(apiSource).toContain('isSelfUse?: boolean');
    expect(detailSource).toContain('isSelfUseOnlyTask');
    expect(detailSource).toContain('内部自用单 · 免备料拍照');
  });
});

describe('试吃装 · 员工端标签打印（40 份试吃装 · 100g 标签，无狗名、无二维码）', () => {
  const printSource = read('src/pages/staff-production/print-label.vue');
  const detailSource = read('src/pages/staff-production/detail.vue');

  it('生产详情向标签打印页透传试吃装标记与实得/计划袋数', () => {
    expect(detailSource).toContain('isTastingPackTask');
    expect(detailSource).toContain('stockPortionPlan');
    expect(detailSource).toContain('batchSource');
  });

  it('标签打印页与渲染器为试吃装任务透传动态 shelfLifeMonths（不再写死 6 个月）', () => {
    const labelApiSource = read('src/pages/staff-production/api/label.ts');
    const rendererSource = read('src/pages/staff-production/utils/label-renderer.ts');

    expect(detailSource).toContain('tastingShelfLifeMonths');
    expect(printSource).toContain('isTastingPackTask');
    expect(printSource).toContain('试吃装 · 100g');
    expect(printSource).toContain('stockPortionPlan');
    expect(printSource).toContain('isTastingPackLabel');
    expect(printSource).toContain('tastingShelfLifeMonths');
    expect(printSource).toContain('shelfLifeMonths');
    expect(printSource).not.toContain('-18℃ 冷冻保存 6 个月');
    expect(labelApiSource).toContain('shelfLifeMonths?: number');
    expect(rendererSource).toContain('labelData.shelfLifeMonths');
    expect(rendererSource).not.toContain('保质期6个月');
  });
});

describe('试吃装 · 员工端订单中心（归属鲜食大类、醒目金色试吃装标签、常规鲜食/试吃装子筛选）', () => {
  const orderCenterSource = read('src/pages/staff-order-center/index.vue');

  it('保留鲜食大类归属，增加「全部 / 鲜食 / 试吃装」子筛选并传 foodSubtype', () => {
    expect(orderCenterSource).toContain('foodSubtype');
    expect(orderCenterSource).toContain("label: '鲜食'");
    expect(orderCenterSource).toContain('试吃装');
    expect(orderCenterSource).toContain("foodSubtype: 'REGULAR'");
    expect(orderCenterSource).toContain("foodSubtype: 'TASTING_PACK'");
  });

  it('试吃装卡片挂载金色高亮徽标（#f6efe0 / #7a5c28）', () => {
    expect(orderCenterSource).toContain('is-tasting');
    expect(orderCenterSource).toContain('#f6efe0');
    expect(orderCenterSource).toContain('#7a5c28');
  });
});
