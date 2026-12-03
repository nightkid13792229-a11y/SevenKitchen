import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const pagesJson = readFileSync(resolve(__dirname, '../pages.json'), 'utf8')
const diySheetPage = readFileSync(resolve(__dirname, 'diy-sheet/index.vue'), 'utf8')
const customerService = readFileSync(
  resolve(__dirname, '../utils/customer-service.ts'),
  'utf8',
)
const staffDiyPage = readFileSync(
  resolve(__dirname, 'staff-customer-service/diy.vue'),
  'utf8',
)
const entryPage = readFileSync(
  resolve(__dirname, 'customer-service-entry/index.vue'),
  'utf8',
)

function templateOf(source: string) {
  return source.slice(0, source.indexOf('<script setup'))
}

describe('DIY 制作单客服咨询卡（2026-12-03）', () => {
  it('卡片带上顾客当时的完整制作单上下文，而不是只带页面名', () => {
    const template = templateOf(diySheetPage)

    expect(template).toContain(':path="customerServiceCardPath"')
    expect(template).not.toContain('path="/pages/diy-sheet/index"')

    expect(diySheetPage).toContain('const customerServiceCardPath = computed(() => sharePath.value)')
    expect(diySheetPage).toContain('recipeId=${recipeId.value}')
    expect(diySheetPage).toContain('dogId=${dogId.value}')
    expect(diySheetPage).toContain('perMealG=${perMealG.value}')
    expect(diySheetPage).toContain('dailyIntakeG=${dailyIntakeG.value}')
    expect(diySheetPage).toContain('packagePlan=')
  })

  it('客服点卡片改走员工只读页，不再把顾客页面直接丢给客服', () => {
    expect(customerService).toContain(
      "import { buildStaffDiySheetPath } from './customer-service-path'",
    )
    expect(customerService).toContain('buildStaffDiySheetPath(context.path)')
  })

  it('员工只读页已注册，标题是「客服查看制作单」', () => {
    expect(pagesJson).toContain('"path": "diy"')
    expect(pagesJson).toContain('"navigationBarTitleText": "客服查看制作单"')
  })

  it('旧卡（只带页面名）也改走员工页，不再停在参数错误', () => {
    expect(entryPage).toContain('buildStaffDiySheetPath')
    expect(entryPage).toContain('staffDiyTarget || explicitTarget')
  })

  it('员工页展示食谱、狗狗、每餐/每天、分装和步骤', () => {
    expect(staffDiyPage).toContain('客服查看视角')
    expect(staffDiyPage).toContain('顾客咨询的狗狗')
    expect(staffDiyPage).toContain('每餐重量')
    expect(staffDiyPage).toContain('每日摄入')
    expect(staffDiyPage).toContain('分装方案')
    expect(staffDiyPage).toContain('食谱配方')
    expect(staffDiyPage).toContain('制作步骤')
  })

  it('员工页是只读的：不保存、不修改、不下单', () => {
    expect(staffDiyPage).toContain('只读页')
    expect(staffDiyPage).not.toContain('/user/diy-sheets')
    expect(staffDiyPage).not.toContain("method: 'POST'")
    expect(staffDiyPage).not.toContain("method: 'PUT'")
    expect(staffDiyPage).not.toContain("method: 'DELETE'")
    expect(staffDiyPage).not.toContain('autoSaveDiySheet')
    expect(staffDiyPage).not.toContain('handleBuySupplements')
  })

  it('没有员工身份或旧卡片没带信息时，给出可操作的说明而不是「参数错误」', () => {
    expect(staffDiyPage).toContain('请先使用员工或管理员账号登录')
    expect(staffDiyPage).toContain('这张咨询卡没有带食谱信息')
    expect(staffDiyPage).toContain('员工登录')
    expect(staffDiyPage).not.toContain('参数错误')
  })
})
