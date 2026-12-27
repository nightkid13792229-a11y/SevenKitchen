import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  addFreshCartItem,
  clearFreshCart,
  getFreshCart,
  inferFreshCartModeFromOrderItem,
} from '../utils/fresh-cart'

const readMiniappFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf-8')

describe('MiniApp 鲜食购物车与局部售后全面审核修复回归', () => {
  it('I7 + I8: 购物车存储作用域优先读取 user（兼容绑定手机号切号），且同系列不同生命阶段版本按 seriesId 自动合并更新不丢自定义分装', () => {
    const store = new Map<string, any>()
    ;(globalThis as any).uni = {
      getStorageSync: (k: string) => store.get(k),
      setStorageSync: (k: string, v: any) => store.set(k, v),
    }

    // 模拟绑定手机号后 token + user 已切到正式账号 u_real，而旧 userId 仍残留 u_temp
    store.set('token', 'jwt-real')
    store.set('userId', 'u_temp')
    store.set('user', JSON.stringify({ id: 'u_real', phone: '13800000000' }))
    clearFreshCart()

    // 首页先按成犬版入车（7天默认）
    addFreshCartItem({
      recipeId: 'ver-adult',
      baseRecipeId: 'ver-adult',
      seriesId: 'series-beef',
      name: '牛肉餐',
      mode: 'cycle',
      cycleDays: 7,
      packagePlan: [],
    })
    expect(store.has('fresh_food_cart_u_real')).toBe(true)

    // 预定页自动切到幼犬版并配置多行自定义分装覆盖入车：同 seriesId 应原地更新为 1 条，绝不拆成 2 条
    const res = addFreshCartItem(
      {
        recipeId: 'ver-puppy',
        baseRecipeId: 'ver-puppy',
        seriesId: 'series-beef',
        name: '牛肉餐（幼犬）',
        mode: 'custom',
        cycleDays: 7,
        packagePlan: [
          { packageSpecG: 150, packageCount: 5 },
          { packageSpecG: 250, packageCount: 3 },
        ],
      },
      { overwriteIfExists: true },
    )
    expect(res.updated).toBe(true)
    expect(getFreshCart()).toHaveLength(1)
    expect(getFreshCart()[0]?.packagePlan).toEqual([
      { packageSpecG: 150, packageCount: 5 },
      { packageSpecG: 250, packageCount: 3 },
    ])
  })

  it('I5: 历史多食谱订单复购智能还原 15天(98折)/30天(95折) 标准周期模式，仅真正自定义规格才落入 custom', () => {
    const tier15 = inferFreshCartModeFromOrderItem(
      {
        quantityG: 3000,
        packageCount: 30,
        packageSpecG: 100,
        packagePlan: [{ packageSpecG: 100, packageCount: 30 }],
        dailyIntakeG: 200,
        discountTag: '98折',
      },
      2,
    )
    expect(tier15.mode).toBe('cycle')
    expect(tier15.cycleDays).toBe(15)

    const tier30WithoutTag = inferFreshCartModeFromOrderItem(
      {
        quantityG: 6000,
        packageCount: 60,
        packageSpecG: 100,
        packagePlan: [{ packageSpecG: 100, packageCount: 60 }],
        dailyIntakeG: 200,
      },
      2,
    )
    expect(tier30WithoutTag.mode).toBe('cycle')
    expect(tier30WithoutTag.cycleDays).toBe(30)

    const multiRowCustom = inferFreshCartModeFromOrderItem(
      {
        quantityG: 1500,
        packageCount: 8,
        packageSpecG: 150,
        packagePlan: [
          { packageSpecG: 150, packageCount: 5 },
          { packageSpecG: 250, packageCount: 3 },
        ],
        dailyIntakeG: 200,
      },
      2,
    )
    expect(multiRowCustom.mode).toBe('custom')
    expect(multiRowCustom.packagePlan).toHaveLength(2)
  })

  it('C1 + I3 + I4: 购物车页接入 allergen-profile + matchRecipeAllergens、兼容 MAINTENANCE 控重计划、放开 600g 上限并在结算前 flushPendingCustomInputs', () => {
    const cartVue = readMiniappFile('src/pages/fresh-cart/index.vue')

    expect(cartVue).toContain('/allergen-profile')
    expect(cartVue).toContain('matchRecipeAllergens')
    expect(cartVue).not.toContain('dog.allergies')
    expect(cartVue).toContain("plan.status === 'MAINTENANCE'")
    expect(cartVue).toContain('flushPendingCustomInputs')
    expect(cartVue).not.toContain('parseCustomInputNumber(p.packageSpecG, 100, 30, 600)')
  })

  it('C2 + I6 + M9: 结算页修改草稿保留多行自定义 packagePlan 并同步更新 cartRecipeIds；顾客二次售后置灰已重做/已退款菜品；员工端退款对非管理员隐藏驳回按钮', () => {
    const checkoutVue = readMiniappFile('src/pages/checkout/index.vue')
    const aftersaleApplyVue = readMiniappFile('src/pages/aftersale-apply/index.vue')
    const staffDetailVue = readMiniappFile('src/pages/staff-orders/detail.vue')

    expect(checkoutVue).toContain('formatMultiItemSpecText')
    expect(checkoutVue).toContain('nextCartRecipeIds')
    expect(aftersaleApplyVue).toContain('isAftersaleItemDisabled')
    expect(aftersaleApplyVue).toContain('remakeOrders')
    expect(staffDetailVue).toContain("isAdminUser || order.aftersaleType !== 'REFUND'")
  })
})
