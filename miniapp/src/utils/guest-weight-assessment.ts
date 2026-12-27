import {
  calculateTreatPortionGrams,
  type TreatPortionResult,
  type TreatPresetCategory,
} from './feeding-treat-presets'

export type GuestLifeStage = 'PUPPY' | 'ADULT' | 'SENIOR'
export type GuestRibFeel = 'visible' | 'easy' | 'hard'

export const GUEST_WEIGHT_PREFILL_STORAGE_KEY = 'guest_weight_assessment_prefill'

export interface GuestWeightAssessmentInput {
  weightKg: number
  lifeStage: GuestLifeStage
  ribFeel: GuestRibFeel
  treatCategory?: TreatPresetCategory
  customTreatKcalPer100g?: number | null
}

export interface GuestWeightAssessmentResult {
  weightKg: number
  bcsScore: 3 | 5 | 7
  idealWeightKg: number | null
  conditionTag: string
  conditionHint: string
  portionScopeNote: string
  dailyKcal: number
  kibbleDailyG: number
  freshDailyG: number
  treatKcal: number
  treatPortion: TreatPortionResult
  isPuppyZeroTreat: boolean
}

function round1(val: number): number {
  return Math.round(val * 10) / 10
}

/**
 * 好友免登录「30 秒测体态 · 算饭量」纯前端临床快速测算工具（V3.0 阶段三）
 *
 * 与正式建档 / 控重计划口径严格对齐：
 * - 偏胖成犬 BCS=7 理想体重换算对齐后端 FEDIAF 表 VII-2 标准（当前体重 ÷ 1.25）
 * - 常规零食预留比例对齐建档与算克数页默认档位（少 3%）
 * - 常规参考密度：商品干粮 360 kcal/100g，Setar鲜食 145 kcal/100g
 * - 生长期幼犬偏胖：采用「幼犬温和控体态模式」，不压减生长期正餐热量，零食清零（0g）
 */
export function calculateGuestWeightAssessment(
  input: GuestWeightAssessmentInput,
): GuestWeightAssessmentResult {
  const rawW = Number(input.weightKg)
  const weightKg = Number.isFinite(rawW) && rawW > 0
    ? Math.min(130, Math.max(0.5, round1(rawW)))
    : 8.5

  const rer = 70 * Math.pow(weightKg, 0.75)
  const baseFactor =
    input.lifeStage === 'PUPPY' ? 2.0 : input.lifeStage === 'SENIOR' ? 1.2 : 1.4

  let bcsScore: 3 | 5 | 7 = 5
  let idealWeightKg: number | null = null
  let conditionTag = '理想匀称体态'
  let conditionHint = '继续保持当前喂养节奏，每周同一天记录体重即可'
  let portionScopeNote =
    input.lifeStage === 'PUPPY'
      ? '按幼犬生长期均值估算，建档填入具体月龄与品种后更精准'
      : '按日常维持均值估算，建档选择具体食谱与活动量后更精准'
  let dailyKcal = Math.round(rer * baseFactor)
  let isPuppyZeroTreat = false

  if (input.ribFeel === 'hard') {
    bcsScore = 7
    if (input.lifeStage === 'PUPPY') {
      isPuppyZeroTreat = true
      conditionTag = '幼犬微胖 · 建议正餐足量停零食'
      conditionHint = '幼犬正处骨骼发育期，不减正餐饭量，停掉额外零食即可'
      portionScopeNote = '按幼犬生长期均值估算，建档填入具体月龄与品种后更精准'
      dailyKcal = Math.round(rer * 2.0)
    } else {
      // 对齐后端 energy-v2 BCS_TO_IDEAL_WEIGHT_FACTOR[7] = 1 / 1.25（FEDIAF 表 VII-2）
      idealWeightKg = round1(weightKg / 1.25)
      const idealRer = 70 * Math.pow(idealWeightKg, 0.75)
      const lossFactor = input.lifeStage === 'SENIOR' ? 1.0 : 1.05
      dailyKcal = Math.max(80, Math.round(idealRer * lossFactor))
      conditionTag = `偏圆润 · 建议理想体重 ${idealWeightKg.toFixed(1)} kg`
      conditionHint =
        input.lifeStage === 'SENIOR'
          ? '老年犬建议温和控重（每周不超 1.5%）以护住肌肉'
          : '建议温和控重（每周下降 0.5%～2.0%），避免饿肚子掉肌肉'
      portionScopeNote = '以上为温和控重期参考克数；建档后可一键开启专属体重计划'
    }
  } else if (input.ribFeel === 'visible') {
    bcsScore = 3
    conditionTag = '体态偏瘦 · 建议温和加餐'
    conditionHint = '建议少食多餐温和补能；如持续消瘦请先排除寄生虫或肠胃问题'
    portionScopeNote =
      input.lifeStage === 'PUPPY'
        ? '按幼犬生长期加餐估算，建档填入具体月龄与品种后更精准'
        : '以上为温和增重期参考克数；建档后可定制专属增重计划'
    dailyKcal = Math.round(rer * baseFactor * 1.12)
  }

  // 对齐建档默认 LOW（3%）与每日喂食克数页「少 3%」档位
  const treatKcal = isPuppyZeroTreat ? 0 : Math.round(dailyKcal * 0.03)
  const mainMealKcal = Math.max(0, dailyKcal - treatKcal)
  const kibbleDailyG = Math.round((mainMealKcal / 360) * 100)
  const freshDailyG = Math.round((mainMealKcal / 145) * 100)
  const treatPortion = calculateTreatPortionGrams({
    treatKcal,
    category: input.treatCategory || 'freeze_dried',
    customKcalPer100g: input.customTreatKcalPer100g,
  })

  return {
    weightKg,
    bcsScore,
    idealWeightKg,
    conditionTag,
    conditionHint,
    portionScopeNote,
    dailyKcal,
    kibbleDailyG,
    freshDailyG,
    treatKcal,
    treatPortion,
    isPuppyZeroTreat,
  }
}
