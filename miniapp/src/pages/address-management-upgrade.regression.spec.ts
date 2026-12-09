import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function readSrc(rel: string) {
  return readFileSync(resolve(process.cwd(), 'src', rel), 'utf8')
}

describe('地址管理板块整体升级回归保护', () => {
  it('顾客端地址列表页支持选址模式高亮、微信直接导入、复制、默认置顶且不双重更新订单', () => {
    const src = readSrc('pages/address-list/index.vue')
    expect(src).toContain('选择收货地址')
    expect(src).toContain('selectedId')
    expect(src).toContain('importFromWechatDirect')
    expect(src).toContain('copyAddress(address)')
    expect(src).toContain('sortAddressesDefaultFirst')
    expect(src).toContain('formatPhoneDisplay')
    expect(src).toContain('微信导入')
    expect(src).toContain('新增收货地址')
    // 防回归 B1：编辑已有地址绝不透传 mode=select；新增通过 fromListSelect=1 接力回传；不再自调 PUT /orders/
    expect(src).toContain('fromListSelect=1')
    expect(src).toContain('address_list_created_id')
    expect(src).not.toContain('/orders/${orderId.value}/address')
    expect(src).toContain('z-index: 20;')
  })

  it('顾客端地址编辑页支持动态标题、仅新增态显示快捷导入区、智能粘贴识别、撤回、底部删除与严格事件边界', () => {
    const src = readSrc('pages/address-edit/index.vue')
    expect(src).toContain('新增收货地址')
    expect(src).toContain('编辑收货地址')
    expect(src).toContain('v-if="pageInitialized && !addressId" class="quick-card"')
    expect(src).not.toContain('smart-collapsed-row')
    expect(src).toContain('parseSmartAddress')
    expect(src).toContain('pasteAndParse')
    expect(src).toContain('undoSmartFill')
    expect(src).toContain('confirmDeleteCurrent')
    expect(src).toContain('normalizePhoneInput')
    // 防回归 B1 / B3 / M4
    expect(src).toContain("pageDirectSelect === '1'")
    expect(src).not.toContain('type="button"')
    expect(src).toContain('height: 136rpx;')
    expect(src).toContain('z-index: 20;')
    expect(src).not.toMatch(/[📦✨⚡⚠️]/)
  })

  it('下单确认页地址弹窗支持快捷编辑、双按钮直达新增且单次刷新防竞态', () => {
    const src = readSrc('pages/checkout/index.vue')
    expect(src).toContain('goToEditAddress(addr.id)')
    expect(src).toContain('goToAddAddressFromSheet')
    expect(src).toContain('directSelect=1')
    expect(src).toContain('pendingSelectedAddressId')
    expect(src).toContain('新增收货地址')
  })

  it('工作人员代下单支持置顶智能识别拆分、编辑已有顾客地址及确认页编辑联动重算报价', () => {
    const addrSrc = readSrc('pages/staff-assisted-order/address.vue')
    const confirmSrc = readSrc('pages/staff-assisted-order/confirm.vue')
    const apiSrc = readSrc('api/staffAssistedOrder.ts')

    expect(addrSrc).toContain('parseSmartAddress')
    expect(addrSrc).toContain('pasteAndParse')
    expect(addrSrc).toContain('updateCustomerAddress')
    expect(addrSrc).toContain('loadExistingAddress')
    expect(addrSrc).not.toContain('type="button"')
    expect(addrSrc).toContain('height: 136rpx;')
    expect(addrSrc).toContain('z-index: 20;')
    expect(confirmSrc).toContain('goEditAddress(address.id)')
    expect(confirmSrc).toContain('fromCreatedOrEdited || selectedAddressId.value !== prevSelectedId')
    expect(apiSrc).toContain('updateCustomerAddress')
    expect(addrSrc).not.toMatch(/[📦✨⚡⚠️]/)
  })
})
