import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 健康记录（时间线页，2026-10-01，第二期）。
 *
 * 老板需求 7：汇总所有健康记录，**放在健康管理页内，不以新的板块标签形式存在**。
 * 2026-10-01 二次调整：
 *   · 入口名称由「健康时间线」改为「健康记录」；
 *   · 「就诊前摘要」整块删除（老板：不需要给医生看摘要），页面与入口一并去掉。
 */
describe('健康记录（原健康时间线）', () => {
  function readPage() {
    return readFileSync(
      resolve(process.cwd(), 'src/pages/dog-health/timeline.vue'),
      'utf-8',
    )
  }

  it('五类记录排成一条时间线，按日期从新到旧由后端给', () => {
    const page = readPage()

    // 数据来自后端聚合接口，前端不自己拼
    expect(page).toContain('dogApi.healthTimeline(dogId.value)')
    expect(page).not.toContain('mergeHealth')
    // 2026-10-04：过敏标签移出健康管理
    for (const label of ['就诊', '体检', '疫苗', '体重']) {
      expect(page).toContain(label)
    }
  })

  it('疫苗逾期与即将到期有醒目标记', () => {
    const page = readPage()

    expect(page).toContain("event.flag === 'overdue' ? '已逾期' : '即将到期'")
    expect(page).toContain('timeline__flag--overdue')
  })

  it('无记录时给引导而不是空白页', () => {
    const page = readPage()

    expect(page).toContain('还没有健康记录')
    expect(page).toContain('goHealth')
  })

  it('页面底部有"不构成诊断"的固定说明', () => {
    const page = readPage()

    expect(page).toContain('不构成诊断')
  })
})

describe('两个页面的注册与入口', () => {
  it('注册在 pages/dog-health 分包里（重页面不进主包）', () => {
    const config = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/pages.json'), 'utf-8'),
    )
    const subPackage = config.subPackages.find(
      (item: { root: string }) => item.root === 'pages/dog-health',
    )

    expect(subPackage).toBeTruthy()
    expect(subPackage.pages.map((page: { path: string }) => page.path).sort()).toEqual([
      'analysis',
      'share',
      'timeline',
    ])

    // 就诊前摘要整块已删除：分包里不该再有这个页面
    expect(subPackage.pages.map((page: { path: string }) => page.path)).not.toContain('summary')

    const mainPages = config.pages.map((page: { path: string }) => page.path)
    expect(mainPages).not.toContain('pages/dog-health/timeline')
    expect(mainPages).not.toContain('pages/dog-health/share')
  })

  it('免登录的分享落地页在主包（从分享卡片冷启动不该再等分包下载）', () => {
    const config = JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/pages.json'), 'utf-8'),
    )
    const mainPages = config.pages.map((page: { path: string }) => page.path)

    expect(mainPages).toContain('pages/shared-health/index')
  })

  it('入口在健康管理页内，且**不占**板块书签的位置', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-profile-health/index.vue'),
      'utf-8',
    )

    expect(page).toContain('goHealthTimeline')
    expect(page).toContain('goHealthShare')
    expect(page).toContain('goHealthAnalysis')
    // V2 瘦身：时间线与分享给医生收拢进顶部名片卡（不占独立行，也不占书签栏）
    expect(page).toContain('hero-card__share-btn')
    expect(page).toContain('hero-card__timeline-btn')
    expect(page).not.toContain('goVisitSummary')

    // 看病/体检合并后为 3 个页签（看病 / 体检 | 疫苗 | 体重）
    const tabsBlock = page.slice(
      page.indexOf('const HEALTH_TABS'),
      page.indexOf('const RECORD_TAB_KEYS'),
    )
    expect((tabsBlock.match(/key: '/g) || []).length).toBe(3)
    expect(tabsBlock).not.toContain('timeline')
  })

  it('API 层保留时间线聚合接口与分享原件统计接口', () => {
    const api = readFileSync(resolve(process.cwd(), 'src/api/dogs.ts'), 'utf-8')

    expect(api).toContain('/dogs/${dogId}/health/timeline')
    expect(api).toContain('healthShareOverview')
    expect(api).toContain('/dogs/${dogId}/health/visit-summary')
  })
})

/**
 * 时间线不再有饮食偏好事件（2026-10-02 老板定）。
 *
 * 第五期把"饮食偏好变更"放进健康记录，是因为那时它属于健康管理；
 * 后来饮食标签下线（只在定制食谱时填），时间线上再混着
 * "新增/去掉某样食材"就不合逻辑了。变更历史本身仍在库里。
 */
describe('健康记录 · 饮食事件已下线', () => {
  it('时间线页里没有 diet 这个类型（标签、配色都清掉）', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-health/timeline.vue'),
      'utf-8',
    )

    expect(page).toContain("type HealthEventType = 'visit' | 'checkup' | 'vaccine' | 'weight'")
    expect(page).not.toContain("diet: '饮食'")
    expect(page).not.toContain('.timeline__dot--diet')
    expect(page).not.toContain('.timeline__badge--diet')
  })

  it('后端时间线不再查饮食偏好变更表', () => {
    const service = readFileSync(
      resolve(process.cwd(), '../backend/src/application/health/health-timeline.service.ts'),
      'utf-8',
    )

    expect(service).not.toContain('dogDietPreferenceChange')
    expect(service).not.toContain("type: 'diet'")
    // 事件类型联合与排序表里也没有 diet 了
    expect(service).not.toContain("| 'diet'")
    expect(service).not.toContain('diet: 5')
  })
})

/**
 * 时间线不再有过敏事件（2026-12-11 老板确认）。
 *
 * 过敏板块已于 2026-10-04 移出健康管理并迁至定制食谱；且一份过敏报告或定制单
 * 同步会产生十几条独立过敏原，放在时间线里会刷屏。
 */
describe('健康记录 · 过敏事件已下线', () => {
  it('时间线页里没有 allergy 类型、筛选标签与配色', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-health/timeline.vue'),
      'utf-8',
    )

    expect(page).toContain("type HealthEventType = 'visit' | 'checkup' | 'vaccine' | 'weight'")
    expect(page).toContain("type TimelineFilterKey = 'all' | 'visit' | 'checkup' | 'vaccine' | 'weight'")
    expect(page).not.toContain("allergy: '过敏'")
    expect(page).not.toContain("label: '过敏'")
    expect(page).not.toContain('.timeline__dot--allergy')
    expect(page).not.toContain('.timeline__badge--allergy')
  })

  it('健康管理页总条数不再计入过敏', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-profile-health/index.vue'),
      'utf-8',
    )

    expect(page).not.toContain('timelineExtraCounts.allergy')
  })

  it('后端时间线不再查过敏记录表或返回过敏事件（就诊前摘要继续保留）', () => {
    const service = readFileSync(
      resolve(process.cwd(), '../backend/src/application/health/health-timeline.service.ts'),
      'utf-8',
    )
    const getTimelineBlock = service.slice(
      service.indexOf('async getTimeline('),
      service.indexOf('async getVisitSummary('),
    )

    expect(service).not.toContain("| 'allergy'")
    expect(getTimelineBlock).not.toContain('allergyRecord')
    expect(getTimelineBlock).not.toContain("type: 'allergy'")
    // 就诊前摘要仍然读取过敏作为医生安全底线
    const summaryBlock = service.slice(service.indexOf('async getVisitSummary('))
    expect(summaryBlock).toContain('allergyRecord.findMany')
  })
})

describe('健康记录时间线、分享与爱犬列表细节优化（#13-#16）', () => {
  const read = (path: string) =>
    readFileSync(resolve(process.cwd(), path), 'utf-8')

  it('时间线支持分类筛选、点击卡片跳转、统一加载/空态口径并避免空态重复叠栈', () => {
    const page = read('src/pages/dog-health/timeline.vue')
    expect(page).toContain('BASE_FILTER_OPTIONS')
    expect(page).toContain('filterOptions')
    expect(page).toContain('filteredEvents')
    expect(page).toContain('openEventDetail')
    expect(page).toContain('dog_profile_health_pending_tab')
    expect(page).toContain('uni.navigateBack()')
    expect(page).not.toContain('把五类记录按时间排成一条线')
  })

  it('分享页不直接露出原始 ** 星号', () => {
    const share = read('src/pages/dog-health/share.vue')
    const template = share.slice(0, share.indexOf('<script'))
    expect(template).not.toContain('**')
    expect(template).toContain('bold-inline')
  })

  it('爱犬列表页显示头像与精确年龄体重，弱化删除进 ··· 菜单并保留快捷入口', () => {
    const list = read('src/pages/dog-profile-list/index.vue')
    expect(list).toContain('resolveDogAvatarSrc(dog.avatarUrl)')
    expect(list).toContain('calculateDogAgeText')
    expect(list).toContain('formatWeightWithJin')
    expect(list).toContain('openDogActions')
    expect(list).toContain('查看档案')
    expect(list).toContain('健康管理')
    expect(list).not.toContain('class="btn-delete"')
  })

  it('爱犬列表页删除档案时先关闭 loading 再展示结果弹窗，避免失败原因被 hideLoading 吞掉', () => {
    const list = read('src/pages/dog-profile-list/index.vue')
    const deleteBlockStart = list.indexOf('async function deleteDogProfile(')
    const deleteBlockEnd = list.indexOf('function formatDogSubtitle(')
    const deleteBlock = list.slice(deleteBlockStart, deleteBlockEnd)

    expect(deleteBlock).toContain('suppressErrorToast: true')
    expect(deleteBlock).toContain("title: '无法删除档案'")
    expect(deleteBlock).toContain('closeLoading()')
    expect(deleteBlock.indexOf('closeLoading()\n    uni.showToast')).toBeGreaterThan(-1)
    expect(deleteBlock.indexOf('closeLoading()\n    uni.showModal')).toBeGreaterThan(-1)
  })
})
