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

  it('体重 tab 具备主开关、热量说明、档位与 ±5% 微调、待确认建议、提醒弹窗，且不放 DIY/下单直跳', () => {
    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('togglePlanApplied')
    expect(section).toContain('showExplainModal')
    expect(section).toContain('openTierModal')
    expect(section).toContain('nudgeDraft')
    expect(section).toContain('handleWeighInDecision')
    expect(section).toContain('openReminderModal')
    expect(section).toContain('addWeightCycleToPhoneCalendar')
    expect(section).toContain('requestWeightWechatSubscribe')
    expect(section).toContain('控重喂食规划')
    expect(section).not.toContain('/pages/recipe-diy/')
    expect(section).not.toContain('/pages/recipe-order/')
  })

  it('阶段二体重记录支持改记录、单独取消、编辑态底部弱化删除、公斤斤并排与超过 5 条折叠', () => {
    const section = readSrc('components/dog-profile/WeightManagementSection.vue')
    expect(section).toContain('startEditRecord')
    expect(section).toContain('cancelEditor')
    expect(section).toContain('删除这条记录')
    expect(section).toContain('formatKgAndJinPair')
    expect(section).toContain('getWeightDeltaBadge')
    expect(section).toContain('formatWeightTrendRange')
    expect(section).toContain('const RECENT_LIMIT = 5')
    expect(section).toContain('historyExpanded')
    expect(section).toContain('RECENT_LIMIT')
  })

  it('混合喂养 / 自有狗粮 / 赛文鲜食统一进入「控重喂食规划」且不重复堆叠公式卡片', () => {
    const planner = readSrc('pages/calculate-portion/index.vue')
    expect(planner).toContain('混合喂养')
    expect(planner).toContain('自有狗粮')
    expect(planner).toContain('赛文鲜食')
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
})
