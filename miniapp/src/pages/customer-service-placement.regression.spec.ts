import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function readPage(pagePath: string) {
  return readFileSync(resolve(process.cwd(), pagePath), 'utf-8')
}

describe('customer service page placement regressions', () => {
  const fixedBottomPages = [
    {
      path: 'src/pages/recipe-order/index.vue',
      title: '下单配置咨询',
      context: 'recipe order bottom bar',
    },
    {
      path: 'src/pages/checkout/index.vue',
      title: '确认订单咨询',
      context: 'checkout bottom bar',
    },
    {
      path: 'src/pages/aftersale-apply/index.vue',
      title: '售后申请咨询',
      context: 'aftersale submit bar',
    },
    {
      path: 'src/pages/supplement-order/index.vue',
      title: '补剂下单咨询',
      context: 'supplement order bottom bar',
    },
  ]

  it('uses a non-floating customer service component on pages with fixed bottom actions', () => {
    for (const page of fixedBottomPages) {
      const source = readPage(page.path)
      const templateSource = source.slice(0, source.indexOf('<script setup'))

      expect(source, page.context).toContain('CustomerServiceInlineButton')
      expect(source, page.context).not.toContain('<CustomerServiceFloatButton')
      expect(source, page.context).not.toContain("import CustomerServiceFloatButton")
      expect(templateSource, page.context).toContain('class="customer-service-bottom-action"')
      expect(templateSource, page.context).toContain(`title="${page.title}"`)
    }
  })

  it('puts order list customer service in its own fixed bottom bar', () => {
    const source = readPage('src/pages/orders-list/index.vue')
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('CustomerServiceInlineButton')
    expect(source).not.toContain('<CustomerServiceFloatButton')
    expect(source).not.toContain("import CustomerServiceFloatButton")
    expect(templateSource).toContain('class="customer-service-bottom-bar"')
    expect(templateSource).toContain('title="订单列表咨询"')
  })

  it('puts supplement order list customer service in its own fixed bottom bar', () => {
    // 2026-09-22 补齐：补剂订单页此前没有任何客服入口，
    // 而成品订单页早就有，属于两页之间的不一致。
    const source = readPage('src/pages/supplement-orders/index.vue')
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('CustomerServiceInlineButton')
    expect(source).not.toContain('<CustomerServiceFloatButton')
    expect(source).not.toContain('import CustomerServiceFloatButton')
    expect(templateSource).toContain('class="customer-service-bottom-bar"')
    expect(templateSource).toContain('title="补剂订单咨询"')
  })

  it('renders the inline customer service button with an icon and label', () => {
    const source = readPage('src/components/CustomerServiceInlineButton.vue')

    expect(source).toContain('找 Seven爸爸')
    // 图标：金色对话气泡；文案统一为 Seven爸爸（2026-10-24）
    expect(source).toContain('customer-service-inline-icon')
    expect(source).toContain("src=\"/static/ui-icons/service-chat.png\"")
  })

  it('uses a prominent secondary (gold) style for the inline customer service button', () => {
    const source = readPage('src/components/CustomerServiceInlineButton.vue')

    // 金色次级样式：醒目但不与底部主按钮（墨绿实心「确认订单」）抢主次
    expect(source).toContain('background: #f6efe0;')
    expect(source).toContain('color: #8a6b33;')
    expect(source).toContain('border: 1rpx solid rgba(176, 141, 79, 0.55);')
    expect(source).toContain('font-size: 26rpx;')
    expect(source).not.toContain('background: #07c160;')
  })

  it('退款页客服入口与主按钮并排，文案短，不再单独占一行', () => {
    const refund = readPage('src/pages/custom-recipe/refund.vue')
    const template = refund.slice(0, refund.indexOf('<script setup'))

    expect(template).toContain('class="bottom-bar__row"')
    expect(template).toContain('label="Seven爸爸"')
    expect(template).not.toContain('拿不准？联系Seven爸爸')
    expect(template).not.toContain('退款有问题？联系Seven爸爸')
    expect(template).not.toContain('class="service-line"')
    expect(refund).toContain('display: flex;')
    expect(refund).toContain('.bottom-bar__row .btn')
  })

  it('客服按钮组件自身防止长文案溢出容器', () => {
    const source = readPage('src/components/CustomerServiceInlineButton.vue')

    expect(source).toContain('max-width: 100%;')
    expect(source).toContain('overflow: hidden;')
    expect(source).toContain('text-overflow: ellipsis;')
  })

  it('keeps the cart page and its shortcut removed from the mini program', () => {
    const pagesJson = readPage('src/pages.json')

    expect(pagesJson).not.toContain('pages/cart/index')

    const meSource = readPage('src/pages/me/index.vue')
    const meTemplateSource = meSource.slice(0, meSource.indexOf('<script setup'))

    expect(meTemplateSource).not.toContain('购物车')
    // 2026-12-09 改版后快捷入口由 activeOrderShortcuts 按三类订单动态渲染，
    // 这里守的是"订单快捷入口行存在且没有购物车"
    expect(meTemplateSource).toContain('activeOrderShortcuts')
  })
})
