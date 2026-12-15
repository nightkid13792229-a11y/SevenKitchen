import { describe, expect, it } from 'vitest'
/**
 * 订单中心合并定制订单（2026-10-21）
 *
 * 背景：定制单原来有一套独立的列表页 + 详情页；老板要求统一到订单中心，
 * 定制详情改成抽屉，避免同一张单在后台有两个入口、两套状态文案。
 *
 * admin-web 的 vitest 是 node 环境（没有 jsdom），页面挂不起来，
 * 所以接线用 `?raw` 读源码断言；真正的算法在 constants / utils 里由单测覆盖。
 *
 * ⚠️ 用 Vite 的 `?raw`，不要用 `node:fs`：构建时 tsconfig 没有 node 类型。
 */
import page from '@/views/OrderCenter/index.vue?raw'
import routerSource from '@/router/index.ts?raw'
import aftersalePage from '@/views/CustomRecipes/AftersaleList.vue?raw'
import aftersaleCenterSource from '@/views/AftersaleCenter/index.vue?raw'
import settingsPricingSource from '@/views/Settings/Pricing.vue?raw'
import supplementPanelSource from '@/views/SupplementShop/components/SupplementOrdersPanel.vue?raw'
import foodOrderDetailSource from '@/views/Orders/Detail.vue?raw'
import dashboardSource from '@/views/Dashboard.vue?raw'

/** 剥注释后再断言 —— 注释里常引用被删掉的旧实现（本项目栽过多次） */
function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

describe('订单中心 · 定制订单走抽屉', () => {
  const clean = stripComments(page)

  it('★ CUSTOM_RECIPE 的「查看」打开订单详情抽屉，不再跳独立列表', () => {
    expect(clean).toContain("import OrderDetail from '@/views/CustomRecipes/OrderDetail.vue'")
    expect(clean).toContain('<el-drawer')
    expect(clean).toContain(':order-id="customDrawerOrderId"')
    expect(clean).toContain('openCustomOrder(row.orderNo)')
    expect(clean).not.toContain("router.push({ path: '/custom-recipes'")
  })

  it('★ 深链带 orderId 时，列表加载完自动打开抽屉', () => {
    expect(clean).toContain('route.query.orderId')
    expect(clean).toContain('await load()')
    expect(clean).toContain('openCustomOrder(initialOrderId)')
    // 只在定制类型下自动开，避免 FOOD/补剂的 orderId 误开定制抽屉
    expect(clean).toContain("query.type === 'CUSTOM_RECIPE'")
  })

  it('三类订单统一走右侧抽屉：鲜食抽屉支持跳完整详情页，补剂走单笔详情模式并同步刷新（2026-12-09）', () => {
    expect(clean).toContain("import FoodOrderDetail from '@/views/Orders/Detail.vue'")
    expect(clean).toContain('openFoodOrder(row.id)')
    expect(clean).toContain('openFoodFullPage')
    expect(clean).toContain('router.push(`/orders/${id}`)')
    expect(clean).toContain(
      "import SupplementOrdersPanel from '@/views/SupplementShop/components/SupplementOrdersPanel.vue'",
    )
    expect(clean).toContain('openSupplementOrder(row.id)')
    expect(clean).toContain(':order-id="supplementDrawerOrderId"')
    expect(clean).toContain('@refresh="load"')
    expect(supplementPanelSource).toContain('singleOrderMode')
    expect(stripComments(routerSource)).toContain('redirectTo("/order-center", { type: "SUPPLEMENT" })')
  })

  it('补剂有未完结售后时，订单行直接挂「售后中/退款中」标签', () => {
    const panel = stripComments(supplementPanelSource)
    // 新售后不改订单 status，列表必须读后端派生的 hasOpenAftersale
    expect(panel).toContain('row.hasOpenAftersale')
    expect(panel).toContain('row.openAftersaleLabel')
    // 「售后中」tab 仍然走 AFTERSALE，但后端把它解释成「有未完结售后单」
    expect(panel).toContain("{ label: '售后中', value: 'AFTERSALE' }")
  })
})

describe('订单中心 · 类型与子类型（2026-10-21）', () => {
  const clean = stripComments(page)

  it('★ 定制类型改叫「食谱定制」，分类数量直接嵌进切换按钮', () => {
    expect(clean).toContain("if (type === 'CUSTOM_RECIPE') return '食谱定制'")
    expect(clean).toContain('value="CUSTOM_RECIPE"')
    expect(clean).toContain('{{ counts.CUSTOM_RECIPE }}')
    expect(clean).toContain('{{ counts.FOOD }}')
    expect(clean).toContain('{{ counts.SUPPLEMENT }}')
  })

  it('★ 三类订单用不同颜色的类型标签', () => {
    expect(clean).toContain('typeTagType(row.type)')
    expect(clean).toContain("if (type === 'FOOD') return 'success'")
    expect(clean).toContain("if (type === 'CUSTOM_RECIPE') return 'warning'")
    expect(clean).toContain("return 'primary'")
  })

  it('★ 定制 / 补剂不再显示重复子类型，鲜食子类型保留', () => {
    expect(clean).toContain('showSubtype(row)')
    expect(clean).toContain("return row.type === 'FOOD' && Boolean(row.subtypeLabel)")
    expect(clean).not.toContain('<div v-if="row.subtypeLabel"')
  })
})

describe('订单中心 · 定制状态显示原始状态', () => {
  const clean = stripComments(page)

  it('★ 已付款 / 制作中 / 已交付不从统一状态组取「处理中」', () => {
    expect(clean).toContain('displayStatusLabel(row)')
    expect(clean).toContain("PAID: '已付款'")
    expect(clean).toContain("IN_PROGRESS: '制作中'")
    expect(clean).toContain("DELIVERED: '已交付'")
    expect(clean).toContain("row.type === 'CUSTOM_RECIPE'")
    expect(clean).toContain('CUSTOM_RAW_STATUS_LABELS')
  })

  it('其他订单仍用后端下发的 statusLabel 兜底（旧接口）', () => {
    expect(clean).toContain('return row.statusLabel')
  })

  it('定制状态标签按原始状态上色，不沿用统一组颜色', () => {
    expect(clean).toContain('statusTagTypeForRow(row)')
    expect(clean).toContain("case 'PAID':")
    expect(clean).toContain("case 'DELIVERED':")
  })
})

describe('订单中心 · 状态按真实阶段显示与筛选（2026-11-08）', () => {
  const clean = stripComments(page)

  it('★ 卡片优先用后端下发的 stageLabel（已付款 / 采购中 / 生产中）', () => {
    expect(clean).toContain('if (row.stageLabel) return row.stageLabel')
  })

  it('★ 筛选按类型收窄，带已付款 / 采购中 / 生产中，不再有「处理中」「待处理」', () => {
    expect(clean).toContain("{ label: '已付款', value: 'PAID' }")
    expect(clean).toContain("{ label: '采购中', value: 'PURCHASING' }")
    expect(clean).toContain("{ label: '生产中', value: 'IN_PRODUCTION' }")
    expect(clean).toContain("{ label: '制作中', value: 'MAKING' }")
    expect(clean).not.toContain("label: '处理中'")
    expect(clean).not.toContain("label: '待处理'")
  })

  it('★ 换类型后当前阶段不存在就回到「全部」，避免筛出空列表', () => {
    expect(clean).toContain('const allowed = statusOptions.value.map')
    expect(clean).toContain('query.status = undefined')
  })

  it('★ 主状态已是「售后中」时不再重复挂同一个售后标签', () => {
    expect(clean).toContain(
      "(row.aftersaleLabel || '售后中') !== row.stageLabel",
    )
  })
})

describe('订单中心 · 内部测试账号标记（2026-10-21）', () => {
  const clean = stripComments(page)

  it('★ 顾客列用后端 customerRole 判断是否内部账号', () => {
    expect(clean).toContain('isInternalCustomerRole(row.customerRole)')
    expect(clean).toContain('INTERNAL_CUSTOMER_BADGE')
    expect(clean).toContain('internal-tag')
  })

  it('★ 只有非 CUSTOMER 才打标，判断集中在工具函数', () => {
    expect(clean).not.toContain("row.customerRole !== 'CUSTOMER'")
    expect(clean).toContain("from '@/utils/customerRole'")
  })
})

describe('订单中心 · 退款展示（2026-12-04）', () => {
  const clean = stripComments(page)

  it('★ 全额退款挂「已全额退款」，部分退款挂「已退 ¥X」', () => {
    expect(clean).toContain("row.refundState === 'FULL'")
    expect(clean).toContain('已全额退款')
    expect(clean).toContain("row.refundState === 'PARTIAL'")
    expect(clean).toContain('refundTagText(row)')
  })

  it('★ 金额列显示实收，并把原价 + 已退写在下面', () => {
    expect(clean).toContain('payableAmount(row)')
    expect(clean).toContain('原价 ¥{{ formatMoney(row.amountTotal) }}')
    expect(clean).toContain('已退 ¥{{ formatMoney(row.refundAmount) }}')
  })

  it('退款处理中单独标出来，别让没到账的钱算成已退', () => {
    expect(clean).toContain('refundPendingAmount')
    expect(clean).toContain('退款处理中')
  })
})

describe('路由与售后入口（2026-10-21）', () => {
  const cleanRouter = stripComments(routerSource)
  const cleanAftersale = stripComments(aftersalePage)

  it('★ /custom-recipes 重定向到订单中心，不再挂 OrderList', () => {
    expect(cleanRouter).toContain('redirect: "/order-center?type=CUSTOM_RECIPE"')
    expect(cleanRouter).not.toContain('CustomRecipes/OrderList.vue')
    // 排期仍在；售后 / 设置已并入容器页（2026-10-30 导航整理）
    expect(cleanRouter).toContain('CustomRecipes/ScheduleCalendar.vue')
    expect(aftersaleCenterSource).toContain('CustomRecipes/AftersaleList.vue')
    expect(settingsPricingSource).toContain('CustomRecipes/Config.vue')
  })

  it('★ 售后「查看订单」深链到订单中心抽屉', () => {
    expect(cleanAftersale).toContain('/order-center?type=CUSTOM_RECIPE&orderId=')
    expect(cleanAftersale).toContain('encodeURIComponent(orderId)')
    expect(cleanAftersale).not.toContain('`/custom-recipes/${encodeURIComponent(orderId)}`')
  })
})

describe('订单中心 · 2026-12-09 管理员视角一体化改版', () => {
  const clean = stripComments(page)

  it('★ 顶部 4 张分类专属待办卡片 + 汇总条 + 隐藏内部测试单 + 排序', () => {
    expect(clean).toContain('kpi-grid')
    expect(clean).toContain('toggleTodoFilter')
    expect(clean).toContain('隐藏内部测试单')
    expect(clean).toContain('query.hideInternal')
    expect(clean).toContain('summary-strip')
    expect(clean).toContain('schedule_asc')
  })

  it('★ 关键词搜索支持狗狗名提示、重置同时清赠送与待办筛选、日期口径仅补剂显示', () => {
    expect(clean).toContain('订单号 / 顾客姓名 / 手机号 / 狗狗名')
    expect(clean).toContain('query.gift = false')
    expect(clean).toContain('query.todoFilter = undefined')
    expect(clean).toContain("v-if=\"query.type === 'SUPPLEMENT'\"")
  })

  it('★ 列表展示狗狗与订单内容、排期交付节点、已完成绿色与已取消灰色明确区分', () => {
    expect(clean).toContain('狗狗与订单内容')
    expect(clean).toContain('排期 / 交付节点')
    expect(clean).toContain('退款待审核')
    expect(clean).toContain("case 'DELIVERED':\n      case 'COMPLETED':\n        return 'success'")
    expect(clean).toContain("case 'CANCELLED':\n        return 'info'")
  })
})

describe('内部自用单 · 订单中心、鲜食详情单笔成本与首页看板拆分（2026-12-15）', () => {
  const clean = stripComments(page)
  const cleanFoodDetail = stripComments(foodOrderDetailSource)
  const cleanDashboard = stripComments(dashboardSource)

  it('★ 订单中心提供 selfUseScope 筛选（全部/仅付费单/仅自用单）、汇总拆分付费/自用单量、自用行展示青色自用标签且不打红标内部测试', () => {
    expect(clean).toContain('query.selfUseScope')
    expect(clean).toContain('value="PAID_ONLY"')
    expect(clean).toContain('value="SELF_USE_ONLY"')
    expect(clean).toContain('仅付费单')
    expect(clean).toContain('仅自用单')
    expect(clean).toContain('summary.paidOrderCount')
    expect(clean).toContain('summary.selfUseOrderCount')
    expect(clean).toContain('v-if="row.isSelfUse"')
    expect(clean).toContain('v-else-if="isInternalCustomerRole(row.customerRole)"')
    expect(clean).toContain('self-use-tag')
    expect(clean).toContain("resolveSettlementBadge(row).kind === 'self_use'")
  })

  it('★ 鲜食详情页展示自用标签、映射 SELF_USE 为内部自用、保留真实预计/实际成本并隐藏负毛利/假亏损项', () => {
    expect(cleanFoodDetail).toContain('order.isSelfUse')
    expect(cleanFoodDetail).toContain("SELF_USE: '内部自用'")
    expect(cleanFoodDetail).toContain('isSelfUseOrder')
    expect(cleanFoodDetail).toContain('内部自用 ¥0.00')
    expect(cleanFoodDetail).toContain('financialSummary.estimatedCost')
    expect(cleanFoodDetail).toContain('financialSummary.actualCost')
    expect(cleanFoodDetail).toContain('v-if="!isSelfUseOrder"')
    expect(cleanFoodDetail).toContain('制作完工已自动完成（内部自用）')
  })

  it('★ 首页看板总订单数与今日新增订单卡片的 note 拆分商业付费单与内部自用单', () => {
    expect(cleanDashboard).toContain('stats.value.paidOrderCount')
    expect(cleanDashboard).toContain('stats.value.selfUseOrderCount')
    expect(cleanDashboard).toContain('stats.value.todayPaidNew')
    expect(cleanDashboard).toContain('stats.value.todaySelfUseNew')
    expect(cleanDashboard).toContain('商业付费')
    expect(cleanDashboard).toContain('内部自用')
  })

  it('Audit #10: 订单中心通过 row.isRefundProcessing 向 STAFF 也展示「退款处理中」标签', () => {
    expect(clean).toContain('row.isRefundProcessing || Number(row.refundPendingAmount || 0) > 0')
  })
})
