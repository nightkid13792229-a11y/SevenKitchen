import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const readSrc = (rel: string) =>
  readFileSync(resolve(process.cwd(), 'src', rel), 'utf-8')

const EMOJI_PATTERN = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u

describe('体重管理与饮食协同（全 9 条定稿规则 + 阶段二优化）回归守卫', () => {
  it('新增与改版页面/组件严格执行零 Emoji 政策，统一采用线性矢量图标 SynergyIcon', () => {
    const files = [
      'components/common/SynergyIcon.vue',
      'components/common/WeightSynergyBanner.vue',
      'components/dog-profile/WeightManagementSection.vue',
      'pages/calculate-portion/index.vue',
      'pages/weight-goal-plan/guide.vue',
    ]
    for (const file of files) {
      const source = readSrc(file)
      expect(source, `${file} 不应包含 Emoji`).not.toMatch(EMOJI_PATTERN)
    }
    const planTemplate = readSrc('pages/weight-goal-plan/index.vue').match(/<template>[\s\S]*<\/template>/)?.[0] || ''
    expect(planTemplate, 'weight-goal-plan 模板不应包含 Emoji').not.toMatch(EMOJI_PATTERN)
    expect(readSrc('components/dog-profile/WeightManagementSection.vue')).toContain('SynergyIcon')
    expect(readSrc('pages/calculate-portion/index.vue')).toContain('SynergyIcon')
  })

  it('V3.0 极简体重首页收敛低频管理至抽屉、保留待确认建议与提醒、支持幼犬控体态，且不放 DIY/下单直跳', () => {
    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('openManageSheet')
    expect(section).toContain('handlePausePlan')
    expect(section).toContain('pickTierKcal')
    expect(section).toContain('nudgeDraft')
    expect(section).toContain('handleWeighInDecision')
    expect(section).toContain('addWeightCycleToPhoneCalendar')
    expect(section).toContain('requestWeightWechatSubscribe')
    expect(section).toContain('每日喂食换算')
    expect(section).toContain('PUPPY_BODY_CONDITION')
    expect(section).toContain('detectWeightUnitTypo')
    // 首页零解释性长文案（V3.0 定稿铁律）
    expect(section).not.toContain('为什么需要维持 3 个月')
    expect(section).not.toContain('/pages/recipe-diy/')
    expect(section).not.toContain('/pages/recipe-order/')
  })

  it('体重记录支持改记录、单独取消、编辑态底部弱化删除、公斤斤并排、时间窗切换与超过 5 条折叠', () => {
    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('startEditRecord')
    expect(section).toContain('cancelEditor')
    expect(section).toContain('删除这条记录')
    expect(section).toContain('formatKgAndJinPair')
    expect(section).toContain('getWeightDeltaBadge')
    expect(section).toContain('filterWeightRecordsByRange')
    expect(section).toContain('const RECENT_LIMIT = 5')
    expect(section).toContain('historyExpanded')
    expect(section).toContain('RECENT_LIMIT')
  })

  it('混合喂养 / 自有狗粮 / Setar鲜食统一进入「控重喂食规划」且不重复堆叠公式卡片', () => {
    const planner = readSrc('pages/calculate-portion/index.vue')
    expect(planner).toContain('混合喂养')
    expect(planner).toContain('自有狗粮')
    expect(planner).toContain('Setar鲜食')
    expect(planner).toContain('pl-bar__seg--fresh')
    expect(planner).toContain('pl-bar__seg--kibble')
    expect(planner).toContain('pl-bar__seg--treat')
    expect(planner).toContain('零食已超过每日总需求的 10%')
    expect(planner).toContain('energySource')
    expect(planner).toContain('baselineFinalFoodKcal')
  })

  it('下游配方计算、DIY 单、鲜食下单、定制交付、站内信与疫苗补记全链协同完整接线', () => {
    const diy = readSrc('pages/recipe-diy/index.vue')
    expect(diy).toContain('WeightSynergyBanner')
    expect(diy).toContain('recalledWeightPlan')
    expect(diy).toContain('baselineDailyIntakeG')

    const sheet = readSrc('pages/diy-sheet/index.vue')
    expect(sheet).toContain('WeightSynergyBanner')
    expect(sheet).toContain('/calc-for-recipe')
    expect(sheet).toContain('planMeta')
    expect(sheet).toContain('recalledWeightPlan')
    expect(sheet).toContain('baselineDailyIntakeG')

    const order = readSrc('pages/recipe-order/index.vue')
    expect(order).toContain('WeightSynergyBanner')
    expect(order).toContain('useBaselineEnergy')

    const delivery = readSrc('pages/custom-recipe/delivery.vue')
    expect(delivery).toContain("content.feeding.energySource === 'PLAN'")
    expect(delivery).toContain('baselineDailyIntakeG')

    const messages = readSrc('pages/messages/index.vue')
    expect(messages).toContain("case 'WEIGHT':")
    expect(messages).toContain('tab=weight')
  })

  it('QA 审核 8 项修复守卫：模板预取同步授权、iOS SVG 兼容与无 currentColor、维持期日历/说明/文案、复购撤回与旧单恢复日常热量', () => {
    // P0-1: 预取 remindTemplateId、同步传参、在 save/apply/resume 首个 await 前顺手续约
    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('templateId: plan.value?.remindTemplateId')
    expect(section).toContain('renewWechatSubscribeIfEnabled')
    const triggerFn =
      section.match(/function triggerWechatRemindSubscribe[\s\S]*?\n\}/)?.[0] || ''
    const requestIdx = triggerFn.indexOf('requestWeightWechatSubscribe')
    expect(requestIdx).toBeGreaterThan(-1)
    // 调起订阅前不得存在任何 await 语句（仅允许 await 本次同步调起返回的 Promise）
    const beforeCall = triggerFn.slice(0, requestIdx).replace(/\bawait\s*$/, '')
    expect(beforeCall).not.toContain('await')

    // P0-2: iOS SVG Data URI + width/height + 零 currentColor
    const icon = readSrc('components/common/SynergyIcon.vue')
    expect(icon).toContain('data:image/svg+xml;charset=utf-8,')
    expect(icon).toContain('width="24" height="24"')
    expect(icon).not.toContain('currentColor')

    // P1-1: 维持期单次日历与文案
    const reminder = readSrc('utils/weight-reminder.ts')
    expect(reminder).toContain('cycleDays === 7')
    expect(reminder).toContain('已加入手机日历（15 天后单次复称提醒）')

    // P1-2: 复购「撤回上次」真实恢复上一单分袋与克重，并透传 useBaselineEnergy & repurchaseOrderId
    const order = readSrc('pages/recipe-order/index.vue')
    const checkout = readSrc('pages/checkout/index.vue')
    expect(order).toContain('resolveRecallBuyAgainState')
    expect(order).toContain('hasBuyAgainPreviousData')
    expect(order).toContain('repurchaseOrderId')
    expect(checkout).toContain('useBaselineEnergy')
    expect(checkout).toContain('repurchaseOrderId')

    // P1-3: 维持期防反弹巩固态清晰展示，且不向首页堆砌科普长文案
    expect(section).toContain("plan.status === 'MAINTENANCE'")
    expect(section).toContain('防反弹巩固')
    expect(section).toContain('daysInMaintenance')

    // P2-1: 去掉「轻度」与「近两周」
    const api = readSrc('api/weight-goal-plan.ts')
    expect(section).not.toContain('轻度体形管理')
    expect(section).not.toContain('近两周')
    expect(api).not.toContain('近两周')
    expect(api).toContain('近期节奏')

    // P2-2: 历史未冻结旧制作单在计划暂停/结束后支持自动同步日常热量与撤回旧单
    const sheet = readSrc('pages/diy-sheet/index.vue')
    expect(sheet).toContain('savedSheetPlanMeta')
    expect(sheet).toContain("weightBannerMode = ref<'PLAN' | 'RESTORED_ALGORITHM'>('PLAN')")
    expect(sheet).toContain("calc.energySource !== 'PLAN'")
    expect(sheet).toContain("savedSheetPlanMeta.value?.energySource !== 'PLAN'")
  })

  it('V3.0 阶段二：每日喂食克数页结论前置 + 5 类零食换算 + 按狗云端记忆 + 二级科学控重指南 + 定制页幼犬保护', () => {
    const planner = readSrc('pages/calculate-portion/index.vue')
    expect(planner).toContain('TREAT_PRESET_CATEGORIES')
    expect(planner).toContain('calculateTreatPortionGrams')
    expect(planner).toContain('/feeding-planner-config')
    expect(planner).toContain('showAtwaterFold')
    expect(planner).toContain('openTreatGuide')
    expect(planner).toContain('已自动记忆')

    const guide = readSrc('pages/weight-goal-plan/guide.vue')
    expect(guide).toContain('如何 30 秒摸肋骨判断胖瘦？')
    expect(guide).toContain('抱称相减法')
    expect(guide).toContain('低卡垫肚子清单')
    expect(guide).toContain('哪些发胖或消瘦必须先看兽医？')

    const pagesJson = readSrc('pages.json')
    expect(pagesJson).toContain('"path": "guide"')
    expect(pagesJson).toContain('科学控重指南')

    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('科学控重指南')
    expect(section).toContain('openWeightGuide')

    const customRecipe = readSrc('pages/custom-recipe/index.vue')
    expect(customRecipe).toContain("plan.planMode === 'PUPPY_BODY_CONDITION'")
    expect(customRecipe).toContain('幼犬温和控体态')
  })

  it('阶段二质检收口守卫：Modified Atwater、单位联动换算、防抖 flush、跨页刷新、幼犬暂停态放行与深链滚动定位', () => {
    const planner = readSrc('pages/calculate-portion/index.vue')
    // 宠物临床 Modified Atwater 系数（3.5 / 8.5 / 3.5），严禁误用人类 4 / 9 / 4
    expect(planner).toContain('protein * 3.5 + fat * 8.5 + nfe * 3.5')
    expect(planner).not.toContain('protein * 4 + fat * 9 + carbs * 4')
    // 防抖保存 flush + 单位换算 + 10% 正餐预扣封顶 + 仅改动零食时同步档案
    expect(planner).toContain('flushCloudSave')
    expect(planner).toContain('denormalizeEnergyDensity')
    expect(planner).toContain('mealTreatDeductionKcal')
    expect(planner).toContain('treatDirty')
    expect(planner).toContain('returningFromGuide')
    expect(planner).toContain('按常规鲜食估算')

    const guide = readSrc('pages/weight-goal-plan/guide.vue')
    expect(guide).toContain('scrollPageToSelector')
    expect(guide).toContain('guide-section-')

    const order = readSrc('pages/recipe-order/index.vue')
    expect(order).toContain('getWeightSyncSignalKey')
    const diy = readSrc('pages/recipe-diy/index.vue')
    expect(diy).toContain('getWeightSyncSignalKey')

    const customRecipe = readSrc('pages/custom-recipe/index.vue')
    expect(customRecipe).toContain("plan.planMode === 'PUPPY_BODY_CONDITION' && plan.status === 'ACTIVE'")

    const pagesJson = readSrc('pages.json')
    expect(pagesJson).toContain('"navigationBarTitleText": "每日喂食克数"')

    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain("openWeightGuide('weigh')")
  })

  it('V3.0 阶段三及质检收口：脱敏成果海报页、5:4 好友封面、朋友圈预览模式兜底、首页扫码直达与建档四点闭环回填', () => {
    const sharePage = readSrc('pages/weight-goal-plan/share.vue')
    expect(sharePage).not.toMatch(EMOJI_PATTERN)
    expect(sharePage).toContain('open-type="share"')
    expect(sharePage).toContain('onShareAppMessage')
    // 主人私有制卡页严禁挂载 onShareTimeline，防止朋友圈点开落入私有接口报错
    expect(sharePage).not.toContain('onShareTimeline(')
    expect(sharePage).toContain('saveImageToPhotosAlbum')
    expect(sharePage).toContain('canvasToTempFilePath')
    expect(sharePage).toContain('prepareFriendShareCover')
    expect(sharePage).toContain('wrapCanvasText')
    expect(sharePage).toContain('fitTextToWidth')
    expect(sharePage).toContain('handleRevokeShares')
    expect(sharePage).toContain('Setar赛文的食堂')
    expect(sharePage).toContain('DAILY_CHECKIN')
    expect(sharePage).toContain('MILESTONE')
    expect(sharePage).toContain('GOAL_REACHED')

    const landingPage = readSrc('pages/weight-goal-plan/share-landing.vue')
    expect(landingPage).not.toMatch(EMOJI_PATTERN)
    expect(landingPage).toContain('fetchPublicWeightShare')
    expect(landingPage).toContain('calculateGuestWeightAssessment')
    expect(landingPage).toContain('detectWechatSinglePageMode')
    expect(landingPage).toContain('1154')
    expect(landingPage).toContain('onShareAppMessage')
    expect(landingPage).toContain('onShareTimeline')
    expect(landingPage).toContain('保存结果 · 开启体重追踪')
    expect(landingPage).toContain('Setar鲜食')
    expect(landingPage).toContain('Setar赛文的食堂')

    const homePage = readSrc('pages/home/index.vue')
    expect(homePage).toContain("rawScene.startsWith('ws_')")
    expect(homePage).toContain('/pages/weight-goal-plan/share-landing?token=')

    const loginPage = readSrc('pages/login/index.vue')
    expect(loginPage).toContain('const pendingRedirect = consumePendingLoginRedirect()')

    const pagesJson = readSrc('pages.json')
    expect(pagesJson).toContain('"path": "share"')
    expect(pagesJson).toContain('"path": "share-landing"')

    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('openWeightShare')
    expect(section).toContain('/pages/weight-goal-plan/share')

    const dogCreate = readSrc('pages/dog-create/index.vue')
    expect(dogCreate).toContain('applyGuestWeightAssessmentPrefill')
    expect(dogCreate).toContain('hasIncomingGuestAssessmentPrefill')
    expect(dogCreate).toContain('syncWeightInputFromForm()')
    expect(dogCreate).toContain("selectBcsAnswer('ribs'")
    expect(dogCreate).toContain("entrySource.value === 'weight_share'")
    expect(dogCreate).toContain('/pages/dog-profile-health/index?dogId=')
  })
})
