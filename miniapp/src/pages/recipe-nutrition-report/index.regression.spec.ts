import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 营养报告页 · 空态与失败态（2026-11-08）
 *
 * 背景：交付页新增了「营养报告」入口，点进来可能碰上两种"看不到报告"：
 *   · 接口/网络失败  → 应该让人重试；
 *   · 这条食谱真的没有结构化报告 → 说清"暂无"。
 * 原来两者共用一句「暂无完整营养报告」，失败会被误读成"这食谱没报告"。
 */
describe('营养报告页 · 失败态与空态分开', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/recipe-nutrition-report/index.vue'),
    'utf-8',
  )

  it('失败态有独立文案和重试按钮', () => {
    expect(source).toContain('loadFailed')
    expect(source).toContain('营养报告加载失败')
    expect(source).toContain('重新加载')
    // 重试要按入口重新分发（交付快照 / 食谱活行），不能只重跑活行那条
    expect(source).toContain('@tap="reload"')
    expect(source).toContain('function reload()')
  })

  it('真的没有报告时仍提示「暂无完整营养报告」', () => {
    expect(source).toContain('暂无完整营养报告')
  })

  it('请求失败 / 接口返回失败都落到失败态，而不是空态', () => {
    const loader = source.match(/function loadNutritionReport\(\)[\s\S]*?\n}/)?.[0] || ''

    expect(loader).toContain('loadFailed.value = true')
    // catch 与「接口返回非 0」两条路都要置失败
    expect(loader.match(/loadFailed\.value = true/g)?.length).toBe(2)
    // 进来先复位，重试才有效
    expect(loader).toContain('loadFailed.value = false')
  })

  it('没有食谱编号时不会永远停在「加载中」', () => {
    const loader = source.match(/function loadNutritionReport\(\)[\s\S]*?\n}/)?.[0] || ''
    const guard = loader.slice(0, loader.indexOf('loading.value = true'))

    expect(guard).toContain('if (!recipeId.value)')
    expect(guard).toContain('loading.value = false')
  })
})


/**
 * 交付快照优先（2026-11-08）
 *
 * 从「我的定制食谱」进来时带 `orderId`，报告必须读**交付那一刻冻结的那份**：
 * 私密定制食谱原地更新、版本号恒为 1，按 recipeId 现取会拿到改后的数字。
 */
describe('营养报告页 · 交付快照优先', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/recipe-nutrition-report/index.vue'),
    'utf-8',
  );

  it('带订单号时从交付快照取报告', () => {
    expect(source).toContain('options?.orderId');
    expect(source).toContain('loadFromDeliverySnapshot');
    expect(source).toContain('fetchDelivery(orderId.value');
    expect(source).toContain('selectFrozenNutritionReport');
    // 必须把这一份的编号传下去：丢了它，多份订单会渲染成第一份的报告
    expect(source).toMatch(
      /selectFrozenNutritionReport\([\s\S]{0,80}recipeId\.value/,
    );
    // 只要这一份（整批会白下几十 KB）
    expect(source).toContain('singleItem: true');
  });

  it('存在专属调整时展示「专属调整」对照卡与明细标签，不展示偏医用的「临床加严」措辞', () => {
    expect(source).toContain('v-if="clinicalAdjustments.length > 0"');
    expect(source).toContain('专属营养目标调整');
    expect(source).toContain('专属调整');
    expect(source).toContain('v-if="row.overriddenByPlan"');
    expect(source).toContain('hasChangedBound(row.minLabel, row.baseMinLabel)');
    expect(source).toContain('hasChangedBound(row.maxLabel, row.baseMaxLabel)');
    expect(source).not.toContain('临床加严');
  });

  it('公开通用食谱使用合规中性营养配比说明，与定制食谱的「专属调整」话术解耦', () => {
    expect(source).toContain('isCatalogCompliantReport');
    expect(source).toContain('CATALOG_COMPLIANT');
    expect(source).toContain('配方营养特性设计');
    expect(source).toContain('配方特性');
    expect(source).toContain('本款设计目标');
    expect(source).toContain('配方设计');
    expect(source).toContain('依据本款食谱的营养定位与食材结构');
  });

  it('★ 取不到交付 / 取到了没报告 —— 都不能退回"按食谱编号现取"', () => {
    const loader = source.match(
      /async function loadFromDeliverySnapshot\(\)[\s\S]*?\n}/,
    )?.[0] || '';

    // 失败要能被看见：strict 抛错 + 自己展示失败态（不弹重复 toast）
    expect(loader).toContain('throwOnError: true');
    expect(loader).toContain('suppressErrorToast: true');
    expect(loader).toContain('loadFailed.value = true');
    // 关键：交付路径绝不调活行加载器（活行可能是交付后被改过的版本）
    expect(loader).not.toContain('loadNutritionReport()');
    // 取到了但没有报告 → 如实说"这单没有报告"
    expect(loader).toContain('这份交付没有生成营养报告');
  });

  it('报告头（食谱名 / 标准 / 场景）也来自快照，不另外请求食谱', () => {
    const loader = source.match(
      /async function loadFromDeliverySnapshot\(\)[\s\S]*?\n}/,
    )?.[0] || '';

    expect(loader).toContain('frozen.recipeName');
    expect(loader).toContain('frozen.standard');
    expect(loader).toContain('frozen.scenario');
  });
});
