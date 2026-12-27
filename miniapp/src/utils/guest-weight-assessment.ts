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
 * 严格遵循临床兽医安全原则：
 * - 常规参考密度：商品干粮 360 kcal/100g，Setar鲜食 145 kcal/100g
 * - 生长期幼犬偏胖：采用「幼犬温和控体态模式」，不压减生长期正餐热量，零食清零（0g）
 * - 成犬/老年犬偏胖：按估算理想体重温和控能，防肌肉流失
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
  let dailyKcal = Math.round(rer * baseFactor)
  let isPuppyZeroTreat = false

  if (input.ribFeel === 'hard') {
    bcsScore = 7
    if (input.lifeStage === 'PUPPY') {
      isPuppyZeroTreat = true
      conditionTag = '幼犬微胖 · 建议正餐足量停零食'
      conditionHint = '幼犬正处骨骼发育期，不减正餐饭量，停掉额外零食即可'
      dailyKcal = Math.round(rer * 2.0)
    } else {
      idealWeightKg = round1(weightKg / 1.18)
      const idealRer = 70 * Math.pow(idealWeightKg, 0.75)
      const lossFactor = input.lifeStage === 'SENIOR' ? 1.0 : 1.05
      dailyKcal = Math.max(80, Math.round(idealRer * lossFactor))
      conditionTag = `偏圆润 · 建议理想体重 ${idealWeightKg.toFixed(1)} kg`
      conditionHint =
        input.lifeStage === 'SENIOR'
          ? '老年犬建议温和控重（每周不超 1.5%）以护住肌肉'
          : '建议温和控重（每周下降 0.5%～2.0%），避免饿肚子掉肌肉'
    }
  } else if (input.ribFeel === 'visible') {
    bcsScore = 3
    conditionTag = '体态偏瘦 · 建议温和加餐'
    conditionHint = '建议少食多餐温和补能；如持续消瘦请先排除寄生虫或肠胃问题'
    dailyKcal = Math.round(rer * baseFactor * 1.12)
  }

  const treatKcal = isPuppyZeroTreat ? 0 : Math.round(dailyKcal * 0.05)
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
    dailyKcal,
    kibbleDailyG,
    freshDailyG,
    treatKcal,
    treatPortion,
    isPuppyZeroTreat,
  }
}
