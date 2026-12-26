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
      title: '【成品下单咨询】',
      context: 'recipe order bottom bar',
    },
    {
      path: 'src/pages/checkout/index.vue',
      title: '【鲜食结算咨询】',
      context: 'checkout bottom bar',
    },
    {
      path: 'src/pages/aftersale-apply/index.vue',
      title: '【鲜食售后咨询】',
      context: 'aftersale submit bar',
    },
    {
      path: 'src/pages/supplement-order/index.vue',
      title: '【预分装补剂咨询】',
      context: 'supplement order bottom bar',
    },
    {
      path: 'src/pages/tasting-pack/index.vue',
      title: '【试吃装咨询】',
      context: 'tasting pack detail bottom bar',
    },
    {
      path: 'src/pages/supplement-aftersale/index.vue',
      title: '【补剂售后咨询】',
      context: 'supplement aftersale submit row',
    },
  ]

  it('uses a non-floating customer service component on pages with fixed bottom actions', () => {
    for (const page of fixedBottomPages) {
      const source = readPage(page.path)
      const templateSource = source.slice(0, source.indexOf('<script setup'))

      expect(source, page.context).toContain('CustomerServiceInlineButton')
      expect(source, page.context).not.toContain('<CustomerServiceFloatButton')
      expect(source, page.context).not.toContain('import CustomerServiceFloatButton')
      expect(templateSource, page.context).toContain('class="customer-service-bottom-action"')
      expect(templateSource, page.context).toContain(page.title)
    }
  })

  it('uses a lightweight footer entry on orders list instead of a fixed full-width bar', () => {
    const source = readPage('src/pages/orders-list/index.vue')
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('CustomerServiceInlineButton')
    expect(source).not.toContain('<CustomerServiceFloatButton')
    expect(templateSource).toContain('class="orders-service-footer"')
    expect(templateSource).toContain('text-link')
    expect(templateSource).toContain('没找到对应订单？联系客服 ›')
    expect(templateSource).not.toContain('class="customer-service-bottom-bar"')
  })

  it('keeps customer service entry on supplement order detail and custom recipe entry pages', () => {
    const suppDetail = readPage('src/pages/supplement-order-detail/index.vue')
    expect(suppDetail).toContain('CustomerServiceInlineButton')
    expect(suppDetail).toContain('【补剂订单】')
    expect(suppDetail).toContain('pages/staff-supplement-orders/detail?id=')

    const customIndex = readPage('src/pages/custom-recipe/index.vue')
    expect(customIndex).toContain('openCustomRecipeService')
    expect(customIndex).toContain('【食谱定制售前】')
    expect(customIndex).toContain('pages/staff-dog-profile/index?dogId=')

    const customConfirm = readPage('src/pages/custom-recipe/confirm.vue')
    expect(customConfirm).toContain('CustomerServiceInlineButton')
    expect(customConfirm).toContain('【定制支付咨询】')
    expect(customConfirm).toContain('pages/staff-dog-profile/index?dogId=')
  })

  it('routes custom recipe order cards (CR...) to staff read-only custom-order view', () => {
    const csUtil = readPage('src/utils/customer-service.ts')
    const pagesJson = readPage('src/pages.json')
    const staffCustomOrder = readPage('src/pages/staff-customer-service/custom-order.vue')

    expect(csUtil).toContain('pages/staff-customer-service/custom-order?orderId=')
    expect(csUtil).toContain('https://img.sevenkitchen.cloud/customer-service/card-cover-dark-v1.jpg')
    expect(pagesJson).toContain('"path": "custom-order"')
    expect(staffCustomOrder).toContain('/admin/custom-recipe/orders/')
  })

  it('renders the inline customer service button with Plan 3 smile-headset icon and 客服 label', () => {
    const source = readPage('src/components/CustomerServiceInlineButton.vue')

    expect(source).toContain("label: '客服'")
    expect(source).toContain("barLabel: '客服'")
    expect(source).toContain('customer-service-inline-icon')
    expect(source).toContain('customer-service-inline-button--bar-icon')
    expect(source).toContain('src="/static/ui-icons/service-chat.png"')
  })

  it('uses a prominent secondary (gold) style for the inline customer service button', () => {
    const source = readPage('src/components/CustomerServiceInlineButton.vue')

    expect(source).toContain('background: #f6efe0;')
    expect(source).toContain('color: #8a6b33;')
    expect(source).toContain('border: 1rpx solid rgba(176, 141, 79, 0.55);')
    expect(source).toContain('font-size: 26rpx;')
    expect(source).not.toContain('background: #07c160;')
  })

  it('退款页客服入口与主按钮并排，文案精简为客服，不再单独占一行', () => {
    const refund = readPage('src/pages/custom-recipe/refund.vue')
    const template = refund.slice(0, refund.indexOf('<script setup'))

    expect(template).toContain('class="bottom-bar__row"')
    expect(template).toContain('label="客服"')
    expect(template).not.toContain('找Seven爸')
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

  it('keeps the legacy cart page removed while exposing the unified fresh-cart entry on Me page', () => {
    const pagesJson = readPage('src/pages.json')

    expect(pagesJson).not.toContain('pages/cart/index')
    expect(pagesJson).toContain('pages/fresh-cart')

    const meSource = readPage('src/pages/me/index.vue')
    const meTemplateSource = meSource.slice(0, meSource.indexOf('<script setup'))

    expect(meTemplateSource).toContain('鲜食购物车')
    expect(meTemplateSource).toContain('activeOrderShortcuts')
  })
})
