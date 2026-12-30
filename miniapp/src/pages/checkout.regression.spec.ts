import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('checkout direct-buy storage contract', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/checkout/index.vue'),
    'utf-8',
  )

  it('reads direct_buy_order_config from storage for direct-buy navigation', () => {
    expect(source).toContain("uni.getStorageSync('direct_buy_order_config')")
    expect(source).toContain('storedSnapshotId')
  })

  it('uses stored direct-buy config only when it matches the URL snapshot', () => {
    expect(source).toContain('rawStoredConfig')
    expect(source).toContain('optionSnapshotId = readTextValue(options.snapshotId)')
    expect(source).toContain('storedSnapshotId = readTextValue(rawStoredConfig.snapshotId)')
    expect(source).toContain('shouldUseStoredConfig')
    expect(source).toContain('storedSnapshotId === optionSnapshotId')
    expect(source).toContain('storedConfig = shouldUseStoredConfig ? rawStoredConfig : {}')
    expect(source).toContain('pricingSnapshotId.value = optionSnapshotId || storedSnapshotId || null')
    expect(source).toContain('buildDirectBuyPrice(storedConfig, options)')
    expect(source).toContain('buildDirectBuyOrderConfig(storedConfig, options)')
    expect(source).not.toContain('buildDirectBuyPrice(rawStoredConfig, options)')
    expect(source).not.toContain('buildDirectBuyOrderConfig(rawStoredConfig, options)')
  })

  it('includes package plan in order config without the retired source plan', () => {
    expect(source).toContain('packagePlan')
    expect(source).not.toContain('ingredientSourcePlan')
  })

  it('preserves cooking method from stored config', () => {
    expect(source).not.toContain('preparationMethod')
    expect(source).toContain('cookingMethod')
  })

  it('can refresh an expired direct-buy pricing snapshot from stored order inputs', () => {
    expect(source).toContain('refreshDirectBuyPricingSnapshot')
    expect(source).toContain('isPricingSnapshotExpiredError')
    expect(source).toContain("url: '/orders/pricing/preview'")
    expect(source).toContain('dogId: orderConfig.value.dogId')
    expect(source).toContain('recipeId: orderConfig.value.recipeId')
    expect(source).not.toContain('ingredientSourcePlan')
    expect(source).toContain('addressId: selectedAddress.value?.id')
    expect(source).toContain("uni.setStorageSync('direct_buy_order_config'")
    expect(source).toContain('价格已更新，请确认后重新提交')
  })

  it('keeps total amount and estimated feed days available on checkout', () => {
    expect(source).toContain('estimatedFeedDays')
    expect(source).toContain('totalAmount')
    expect(source).toContain('bottom-bar')
    expect(source).toContain('预计可喂')
  })

  it('matches the recipe order bottom bar layout for amount and package summary', () => {
    const templateSource = source.slice(0, source.indexOf('<script setup'))
    const bottomBarBlocks = [...source.matchAll(/\.bottom-bar\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1])
    const bottomPriceBlocks = [...source.matchAll(/\.bottom-price\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1])
    const submitButtonBlocks = [...source.matchAll(/\.btn-submit-order\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1])

    expect(templateSource).toContain('bottom-price')
    expect(templateSource).toContain('bottom-total')
    expect(templateSource).toContain('bottom-estimate')
    expect(templateSource).toContain('bottom-price-per-package')
    expect(templateSource).not.toContain('bottom-price-package-summary')
    expect(templateSource).toContain('btn-submit-order')
    expect(source).toContain('提交订单并支付')
    expect(templateSource).not.toContain('bottom-bar-amount-label')
    expect(templateSource).not.toContain('预计可喂{{ orderConfig.estimatedFeedDays }}天')

    expect(source).toContain('bottomPriceTitle')
    expect(source).toContain('bottomPricePerPackageText')
    expect(source).toContain('averagePricePerPackage')
    expect(source).toContain('¥${averagePricePerPackage.value.toFixed(2)}/袋')
    expect(source).not.toContain('bottomPricePackageSummaryText')
    expect(source).not.toContain('packagePlanSummaryText')
    expect(source).not.toContain('多规格共 ${orderConfig.value.totalPackages}袋')
    expect(source).not.toContain('bottomPriceSubtitle')
    expect(source).not.toContain('/袋 · ${packagePlanSummaryText.value}')

    expect(bottomBarBlocks.length).toBeGreaterThan(0)
    expect(bottomPriceBlocks.length).toBeGreaterThan(0)
    expect(submitButtonBlocks.length).toBeGreaterThan(0)

    bottomBarBlocks.forEach((block) => {
      expect(block).toContain('justify-content: space-between;')
    })

    bottomPriceBlocks.forEach((block) => {
      expect(block).toContain('margin-left: auto;')
      expect(block).toContain('margin-right: 0;')
      expect(block).toContain('flex: 0 1 auto;')
      expect(block).toContain('align-items: flex-end;')
      expect(block).toContain('text-align: right;')
      expect(block).not.toContain('flex: 1;')
    })

    submitButtonBlocks.forEach((block) => {
      expect(block).toContain('min-width: 240rpx;')
      expect(block).toContain('margin: 0;')
      expect(block).toContain('height: 80rpx;')
      expect(block).toContain('border-radius: 40rpx;')
    })
  })

  it('does not render the removed custom-recipe credit deduction', () => {
    // 2026-10-20：定制费抵扣取消，结算页不再有抵扣明细
    expect(source).not.toContain('creditAmountApplied')
    expect(source).not.toContain('creditOriginalProductAmount')
    expect(source).not.toContain('定制费抵扣')
    expect(source).not.toContain('price-credit')
    // 只删抵扣：支付金额与顺丰冷链包邮说明仍在
    expect(source).toContain('price-value-large')
    expect(source).toContain('totalAmount')
    expect(source).toContain('顺丰冷链包邮')
  })

  it('把顾客在确认订单页填的备注随下单请求一起提交（默认折叠纯输入框、无内部视角文案）', () => {
    // 备注是在结算页才填的，价格快照里不会带着它，
    // 只送去算价的话客服/制作永远收不到 —— 必须放进下单请求体。
    expect(source).toContain('customerNote: customerNote.value.trim() || undefined')
    expect(source).toContain('const customerNote = ref(')
    expect(source).toContain('placeholder="选填，如配送或分装要求"')
    expect(source).toContain('maxlength="200"')
    expect(source).toContain('toggleOrderNote')
    expect(source).not.toContain('客服和制作同事都能看到')
  })

  it('shows which life-stage version is being bought', () => {
    expect(source).toContain('lifeStageLabel')
    expect(source).toContain('orderConfig.lifeStageLabel')
  })

  it('顾客最早制作日每次现算，避免页面跨过 6 点后仍缓存“今天”', () => {
    // 2026-11-08 审查：computed 没有响应式依赖会缓存一整天，
    // 6 点后仍允许选“今天”；这里必须用函数在打开选择器/提交前现算。
    expect(source).toContain('function currentMinProductionDate()')
    expect(source).toContain('syncProductionDateFloor')
    expect(source).not.toContain('const minProductionDate = computed')
  })

  it('supports direct WeChat pay on submit, single-tap date picker, and non-default address preservation', () => {
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 1. 保留完整核对信息并直接拉起微信支付
    expect(source).toContain('createWechatPayment')
    expect(source).toContain('requestWechatOrderPayment')
    expect(source).toContain('submitting')
    expect(source).toContain('提交订单并支付')
    expect(source).toContain('未扣款，订单已为您保留在待付款')
    expect(source).toContain('paymentSuccess=1')

    // 2. 瘦身后的生鲜自煮与配齐补剂 + 顺丰冷链包邮提示
    expect(templateSource).toContain('生鲜急冻 · 收货后请蒸/炖煮熟食用')
    expect(templateSource).toContain('已配齐配方全部补剂')
    expect(templateSource).toContain('包邮 ¥0.00')
    expect(templateSource).toContain('顺丰冷链包邮')

    // 3. 制作日期点一次直接弹日历，无两步状态切换
    expect(templateSource).not.toContain('showProductionDatePicker')
    expect(templateSource).toContain('<picker')
    expect(templateSource).toContain('mode="date"')

    // 4. 保留已选非默认地址且无地址点提交明确引导添加
    expect(source).toContain('matchedSelected')
    expect(source).toContain('请先添加收货地址')
    expect(source).toContain('uni.pageScrollTo')
  })

  it('closes address selector on manage-address exit and reuses pendingCreatedOrderId without consuming a new snapshot', () => {
    const goListStart = source.indexOf('function goToAddressList()')
    expect(goListStart).toBeGreaterThan(-1)
    const goListSlice = source.slice(goListStart, goListStart + 180)
    expect(goListSlice).toContain('showAddressSelector.value = false')

    expect(source).toContain('pendingCreatedOrderId')
    expect(source).toContain('pendingOrderConfirmed')
    expect(source).toContain('fail: redirectToOrderDetail')
  })

  it('displays cycle discount savings row cleanly without undefined isDirectBuy flag', () => {
    expect(source).toContain('!isStockOrder && directBuyPrice.discountAmount > 0')
    expect(source).not.toContain('isDirectBuy')
    expect(source).toContain('cycleDays: orderConfig.value.cycleDays > 0 ? orderConfig.value.cycleDays : undefined')
  })

  it('supports ADMIN-only Fresh Food internal self-use checkout without address or WeChat payment', () => {
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('getStoredUser')
    expect(source).toContain("role === 'ADMIN'")
    expect(source).toContain('isSelfUseOrder')
    expect(source).toContain('showSelfUseToggle')
    expect(templateSource).toContain('内部自用单')
    expect(templateSource).toContain('内部自用免邮寄，无需填写收货地址')
    expect(templateSource).toContain('制作完工进入急冻后，订单将自动完成')
    expect(source).toContain('确认自用单（免付）')
    expect(source).toContain('isSelfUse: true')
    expect(source).toContain('内部自用单已生成，等待采购排产')
    // 一旦已有待确认订单 ID，锁定并隐藏自用开关，且跳过支付分支必须按建单时锁定的 pendingOrderIsSelfUse 判断
    expect(source).toContain('!pendingCreatedOrderId.value')
    expect(source).toContain('const pendingOrderIsSelfUse = ref(false)')
    expect(source).toContain('activeSelfUse.value || Boolean(createRes.data?.isSelfUse)')
    expect(source).toContain('if (pendingOrderIsSelfUse.value)')
  })

  it('v2 确认页：支持快捷制作日、3步冷链轴、就地修改份量分装/套数、无地址明示引导与清理旧死样式', () => {
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(templateSource).toContain('quick-date-grid')
    expect(templateSource).toContain('timeline-card')
    expect(source).toContain('cutoffShiftedNotice')
    expect(source).toContain('priceRefreshNotice')
    expect(source).toContain('openConfigEditor')
    expect(source).toContain('confirmConfigEditor')
    expect(source).toContain('changeStockSets')
    expect(source).toContain('先填写收货地址')
    expect(source).not.toContain('默认顺丰特快，1至2日送达')
    expect(source).not.toContain('payment-guide-section')
    expect(source).not.toContain('payment-modal-overlay')
    // 质量审查 5 项加固：独立行字数统计、动态套数上限与单袋克重、聚焦自动切自定义、提交锁与清理旧 cartItems
    expect(source).toContain('stockPackSpecG')
    expect(source).toContain('storedConfig.maxSetsPerOrder')
    expect(templateSource).toContain('@focus="enableSingleDraftCustom"')
    expect(source).toContain('repricing.value || submitting.value')
    expect(source).not.toContain('cartItems')
  })

  it('食谱封面缩略图与占位图显式声明 16:9 宽高，避免小程序 image 默认 240px 高度拉成长条', () => {
    const coverBlock = source.match(/\.recipe-cover-small\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    const placeholderBlock = source.match(/\.recipe-cover-placeholder\s*\{([\s\S]*?)\}/)?.[1] ?? ''

    expect(coverBlock).toContain('width: 144rpx;')
    expect(coverBlock).toContain('height: 81rpx;')
    expect(coverBlock).toContain('aspect-ratio: 16 / 9;')
    expect(placeholderBlock).toContain('width: 144rpx;')
    expect(placeholderBlock).toContain('height: 81rpx;')
    expect(placeholderBlock).toContain('aspect-ratio: 16 / 9;')
  })
})
