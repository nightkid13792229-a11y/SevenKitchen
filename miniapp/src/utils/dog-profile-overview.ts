import { buildRecommendationSummary } from './dog-recommendation-summary'
import { getBcsLabel } from './bcs-questionnaire'
import { getCreateActivityChoices } from './dog-profile-create-view'
import {
  getBcsChoiceOptions,
  getFeedingImpactExplanation,
  type BcsChoiceOption,
  type FeedingImpactExplanation,
  type FeedingImpactExplanationType,
} from './dog-feeding-impact'

export {
  getBcsChoiceOptions,
  getFeedingImpactExplanation,
  type BcsChoiceOption,
  type FeedingImpactExplanation,
  type FeedingImpactExplanationType,
}

/**
 * 生命阶段 → 中文。
 *
 * ⚠️ 能量算法 v2 返回的是**细分档位**（ADULT_YOUNG/MIDDLE/SENIOR、
 *    PUPPY_GROWTH_CURVE、PREGNANCY_EARLY/LATE），只列 GROWTH/PUPPY/ADULT…
 *    这些旧档位的话，查不到就原样显示 —— 顾客会在概览页看到 "ADULT_MIDDLE"。
 */
const LIFE_STAGE_LABELS: Record<string, string> = {
  // v2 细分档位
  PUPPY_GROWTH_CURVE: '幼犬期',
  ADULT_YOUNG: '成年期',
  ADULT_MIDDLE: '成年期',
  ADULT_SENIOR: '老年期',
  PREGNANCY_EARLY: '妊娠期',
  PREGNANCY_LATE: '妊娠期',
  LACTATION: '哺乳期',
  // v1 档位（老算法仍可能返回）
  GROWTH: '生长期',
  PUPPY: '幼犬期',
  ADULT: '成年期',
  SENIOR: '老年期',
  PREGNANCY: '妊娠期',
}

const SIZE_LABELS: Record<string, string> = {
  SMALL: '小型犬',
  MEDIUM: '中型犬',
  LARGE: '大型犬',
  GIANT: '巨型犬',
}

const ACTIVITY_LEVEL_LABELS: Record<string, string> = {
  RESTING: '休息',
  LOW: '低活动',
  NORMAL: '正常活动',
  HIGH: '高活动',
  WORKING: '工作犬',
}

const ACTIVITY_LEVEL_DESCRIPTIONS: Record<string, string> = {
  RESTING: '几乎不运动，主要时间休息',
  LOW: '偶尔散步，每日运动少于30分钟',
  NORMAL: '每日散步1-2小时，正常活动量',
  HIGH: '每日运动2-4小时，经常跑步或玩耍',
  WORKING: '高强度训练或工作犬场景',
}

const TREAT_LEVEL_LABELS: Record<string, string> = {
  NONE: '不给零食',
  LOW: '较少零食',
  MODERATE: '适中零食',
  HIGH: '较多零食',
}

export interface DogOverviewProfile {
  breedId?: string | null
  breedName?: string | null
  customBreedName?: string | null
  name?: string
  gender?: string | null
  birthday?: string
  currentWeightKg?: number | null
  lifeStageOverride?: string | null
  matingDate?: string | null
  expectedDueDate?: string | null
  deliveryDate?: string | null
  litterSize?: number | null
  isNeutered?: boolean | null
  bcsScore?: number | null
  activityLevel?: string | null
  mealsPerDay?: number | string | null
  treatInputMode?: string | null
  treatLevel?: string | null
  manualTreatKcal?: number | null
  sizeClassOverride?: string | null
  medicalRecords?: any[] | null
  checkupRecords?: any[] | null
  allergyRecords?: any[] | null
  allergyFoods?: string | null
  preferredFoods?: string | null
  pickyFoods?: string | null
}

export interface DogOverviewCalcDetails {
  weightKg?: number
  ageMonths?: number
  lifeStage: string
  stageFactor: number
  bcsMultiplier: number
  isNeutered: boolean
  activityLevel: string
  treatPercentage?: number
}

export interface DogOverviewCalcResult {
  rer?: number | null
  totalDer?: number | null
  finalFoodKcal?: number | null
  baselineFinalFoodKcal?: number | null
  energySource?: 'PLAN' | 'ALGORITHM' | null
  planKcal?: number | null
  planDirection?: 'LOSS' | 'GAIN' | string | null
  planStatus?: string | null
  treatDeduction?: number | null
  isTreatCapped?: boolean
  calcDetails?: DogOverviewCalcDetails | null
}

interface OverviewLifeStageInfo {
  label: string
  detail: string
}

export interface OverviewFactItem {
  label: string
  value: string
}

export interface OverviewRecommendationMetric {
  label: string
  value: string
  hint?: string
  emphasis?: 'default' | 'strong'
}

export interface OverviewHealthFact {
  label: string
  value: string
}

export interface OverviewEnergySectionData {
  badges: string[]
  metrics: OverviewRecommendationMetric[]
  note: {
    title: string
    body: string
  }
}

interface BuildBasicFactsOptions {
  breedSizeCategory?: string | null
}

export interface DogOverviewBreedOption {
  id: string
  name: string
}

export function calculateDogAgeText(birthday?: string, now = new Date()) {
  if (!birthday) {
    return ''
  }

  const birth = new Date(birthday)
  if (Number.isNaN(birth.getTime())) {
    return ''
  }

  /*
   * 老板 2026-10-12 定的口径：
   *   · 不足 1 个月 → 显示**周龄** ✓（"0 个月"对一只 2 周龄的小狗太没信息 ✗）
   *   · 不足 1 年   → 显示**月龄** ✓
   *   · 足 1 年     → 显示「**几年几月**」✓
   *
   * ⚠️ 用**日历年月**算，不用"30 天一个月"✗ ——
   *    后者会把 3 岁 7 个月算成 3 岁 8 个月 ✓（差一个月的错，家长一眼看得出）。
   */
  const days = Math.max(0, Math.floor((now.getTime() - birth.getTime()) / 86400000))
  if (days < 30) {
    const weeks = Math.max(0, Math.floor(days / 7))
    return `${weeks}周`
  }

  let months =
    (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth())
  if (now.getDate() < birth.getDate()) {
    months -= 1
  }
  months = Math.max(0, months)

  if (months < 12) {
    return `${months}个月`
  }

  const years = Math.floor(months / 12)
  const restMonths = months % 12
  return restMonths === 0 ? `${years}岁` : `${years}岁${restMonths}个月`
}


export function formatWeightWithJin(value: number | string | null | undefined) {
  const numericValue =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.trim())
        : Number.NaN

  if (!Number.isFinite(numericValue) || numericValue <= 0) {
    return ''
  }

  const kgText = Number.isInteger(numericValue) ? `${numericValue}kg` : `${numericValue.toFixed(1)}kg`
  const jinValue = Math.round(numericValue * 2 * 10) / 10
  const jinText = `${jinValue}斤`
  return `${kgText}（${jinText}）`
}

export function formatBirthdayDate(birthday?: string | null) {
  const trimmed = String(birthday || '').trim()
  if (!trimmed) {
    return ''
  }

  const matched = trimmed.match(/^\d{4}-\d{2}-\d{2}/)
  if (matched) {
    return matched[0]
  }

  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    return ''
  }

  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`
}

function formatKcal(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return ''
  }

  return `${value.toFixed(1)} kcal/天`
}

function parseMealsPerDay(value: number | string | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value
  }

  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed
    }
  }

  return null
}

export function resolveDogBreedName(
  profile: DogOverviewProfile | null | undefined,
  breeds: DogOverviewBreedOption[] = [],
) {
  const customBreedName = String(profile?.customBreedName || '').trim()
  if (customBreedName) {
    return customBreedName
  }

  const breedName = String(profile?.breedName || '').trim()
  if (breedName) {
    return breedName
  }

  const breedId = String(profile?.breedId || '').trim()
  if (!breedId) {
    return ''
  }

  return breeds.find(breed => breed.id === breedId)?.name || ''
}

export function resolveDogBreedLabel(
  profile: DogOverviewProfile | null | undefined,
  breeds: DogOverviewBreedOption[] = [],
) {
  return resolveDogBreedName(profile, breeds) || '未填写品种'
}

function getLifeStageLabel(lifeStage?: string | null) {
  if (!lifeStage) {
    return ''
  }

  return LIFE_STAGE_LABELS[lifeStage] || lifeStage
}

function getSizeLabel(sizeCategory?: string | null) {
  if (!sizeCategory) {
    return ''
  }

  return SIZE_LABELS[sizeCategory] || sizeCategory
}

function getActivityLevelLabel(activityLevel?: string | null) {
  if (!activityLevel) {
    return ''
  }

  return ACTIVITY_LEVEL_LABELS[activityLevel] || activityLevel
}

function getActivityLevelDescription(activityLevel?: string | null) {
  if (!activityLevel) {
    return ''
  }

  const choice = getCreateActivityChoices().find(item => item.value === activityLevel)
  if (choice) {
    return `${choice.label}（${choice.description}）`
  }

  return ACTIVITY_LEVEL_DESCRIPTIONS[activityLevel] || getActivityLevelLabel(activityLevel)
}

function buildAgeDetailFromMonths(ageMonths?: number, lifeStage?: string | null) {
  if (typeof ageMonths !== 'number' || !Number.isFinite(ageMonths)) {
    return ''
  }

  const normalized = Math.max(0, Math.floor(ageMonths))
  if (normalized === 0) {
    return '不足1个月'
  }

  // v2 的幼犬档位是 PUPPY_GROWTH_CURVE；不认它会把不到 1 岁的狗显示成"0岁"
  if (lifeStage === 'PUPPY' || lifeStage === 'PUPPY_GROWTH_CURVE' || lifeStage === 'GROWTH' || normalized < 12) {
    return `${normalized}个月`
  }

  const years = Math.floor(normalized / 12)
  const restMonths = normalized % 12
  return restMonths === 0 ? `${years}岁` : `${years}岁${restMonths}个月`
}

function resolveLifeStageInfo(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
  now = new Date(),
): OverviewLifeStageInfo | null {
  const exactAgeText = calculateDogAgeText(profile?.birthday, now)
  const calcDetails = calcResult?.calcDetails
  if (calcDetails?.lifeStage) {
    return {
      label: getLifeStageLabel(calcDetails.lifeStage),
      detail: exactAgeText || buildAgeDetailFromMonths(calcDetails.ageMonths, calcDetails.lifeStage),
    }
  }

  if (profile?.lifeStageOverride && profile.lifeStageOverride !== 'NONE') {
    return {
      label: getLifeStageLabel(profile.lifeStageOverride),
      detail: exactAgeText,
    }
  }

  return exactAgeText
    ? {
        label: '',
        detail: exactAgeText,
      }
    : null
}

function resolveAgeFact(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
  now = new Date(),
): OverviewFactItem | null {
  const lifeStageInfo = resolveLifeStageInfo(profile, calcResult, now)
  const ageText = calculateDogAgeText(profile?.birthday, now) || lifeStageInfo?.detail || ''
  if (!ageText) {
    return null
  }

  return {
    label: !ageText.includes('岁') && ageText.endsWith('个月') ? '月龄' : '年龄',
    value: ageText,
  }
}

function resolveTreatAssessment(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
) {
  if (!profile) {
    return ''
  }

  const treatLevelLabel = TREAT_LEVEL_LABELS[resolveDogOverviewTreatLevel(profile, calcResult)] || ''
  if (!treatLevelLabel) {
    return '未填写'
  }

  return treatLevelLabel
}

function resolveTreatPercentage(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
) {
  const calcPercentage = calcResult?.calcDetails?.treatPercentage
  if (typeof calcPercentage === 'number' && Number.isFinite(calcPercentage) && calcPercentage >= 0) {
    return calcPercentage
  }

  const manualTreatKcal = profile?.manualTreatKcal
  const totalDer = calcResult?.totalDer
  if (
    typeof manualTreatKcal === 'number' &&
    Number.isFinite(manualTreatKcal) &&
    manualTreatKcal >= 0 &&
    typeof totalDer === 'number' &&
    Number.isFinite(totalDer) &&
    totalDer > 0
  ) {
    return (manualTreatKcal / totalDer) * 100
  }

  return null
}

function resolveTreatLevelByPercentage(percentage: number | null) {
  if (typeof percentage !== 'number' || !Number.isFinite(percentage) || percentage <= 0) {
    return 'NONE'
  }

  if (percentage <= 4.5) {
    return 'LOW'
  }

  if (percentage <= 8) {
    return 'MODERATE'
  }

  return 'HIGH'
}

export function resolveDogOverviewTreatLevel(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
) {
  if (!profile) {
    return ''
  }

  const explicitTreatLevel = String(profile.treatLevel || '').trim()
  if (explicitTreatLevel && TREAT_LEVEL_LABELS[explicitTreatLevel]) {
    return explicitTreatLevel
  }

  if (profile.treatInputMode === 'EXACT_KCAL') {
    return resolveTreatLevelByPercentage(resolveTreatPercentage(profile, calcResult))
  }

  return ''
}

export function buildDogOverviewBasicFacts(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
  options: BuildBasicFactsOptions = {},
  now = new Date(),
) {
  if (!profile) {
    return []
  }

  const facts: OverviewFactItem[] = []
  const sizeLabel = getSizeLabel(profile.sizeClassOverride || options.breedSizeCategory)
  const ageFact = resolveAgeFact(profile, calcResult, now)
  const birthdayText = formatBirthdayDate(profile.birthday)
  const lifeStageInfo = resolveLifeStageInfo(profile, calcResult, now)
  const weightText = formatWeightWithJin(calcResult?.calcDetails?.weightKg ?? profile.currentWeightKg)
  const isNeutered = calcResult?.calcDetails?.isNeutered ?? profile.isNeutered

  if (sizeLabel) {
    facts.push({ label: '体型', value: sizeLabel })
  }

  if (ageFact) {
    facts.push(ageFact)
  }

  if (birthdayText) {
    facts.push({ label: '生日', value: `${birthdayText} 生日` })
  }

  if (lifeStageInfo?.label) {
    facts.push({ label: '生命阶段', value: lifeStageInfo.label })
  }

  if (weightText) {
    facts.push({ label: '体重', value: weightText })
  }

  if (typeof isNeutered === 'boolean') {
    facts.push({ label: '是否绝育', value: isNeutered ? '已绝育' : '未绝育' })
  }

  return facts
}

export function buildDogOverviewFeedingFacts(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
) {
  if (!profile) {
    return []
  }

  const facts: OverviewFactItem[] = []
  const bcsScore = profile.bcsScore
  const bcsLabel =
    typeof bcsScore === 'number' && Number.isFinite(bcsScore)
      ? getBcsLabel(bcsScore)
      : ''
  const activityLevel = getActivityLevelDescription(profile.activityLevel || calcResult?.calcDetails?.activityLevel || '')
  const mealsPerDayValue = parseMealsPerDay(profile.mealsPerDay)
  const mealsPerDay = mealsPerDayValue
    ? `${mealsPerDayValue}餐/天`
    : ''
  const treatAssessment = resolveTreatAssessment(profile, calcResult)

  if (typeof bcsScore === 'number' && Number.isFinite(bcsScore)) {
    facts.push({
      label: '体态评估',
      value: bcsLabel ? `${bcsScore}分 · ${bcsLabel}` : `${bcsScore}分`,
    })
  }

  if (activityLevel) {
    facts.push({ label: '活动水平', value: activityLevel })
  }

  if (mealsPerDay) {
    facts.push({ label: '每日餐数', value: mealsPerDay })
  }

  if (treatAssessment) {
    facts.push({ label: '零食评估', value: treatAssessment })
  }

  return facts
}

export function buildDogOverviewEnergySection(
  profile: DogOverviewProfile | null | undefined,
  calcResult: DogOverviewCalcResult | null | undefined,
  now = new Date(),
): OverviewEnergySectionData | null {
  if (!profile || !calcResult) {
    return null
  }

  const lifeStageInfo = resolveLifeStageInfo(profile, calcResult, now)
  const summary = buildRecommendationSummary({
    dogName: String(profile.name || '').trim() || '喂食建议',
    ageText: lifeStageInfo?.detail || calculateDogAgeText(profile.birthday, now),
    lifeStageLabel: lifeStageInfo?.label || '',
    weightKg: calcResult.calcDetails?.weightKg ?? profile.currentWeightKg,
    rer: calcResult.rer,
    totalDer: calcResult.totalDer,
    treatDeduction: calcResult.treatDeduction,
    finalFoodKcal: calcResult.finalFoodKcal,
    isTreatCapped: calcResult.isTreatCapped,
    calcDetails: calcResult.calcDetails
      ? {
          weightKg: calcResult.calcDetails.weightKg ?? profile.currentWeightKg ?? 0,
          lifeStage: calcResult.calcDetails.lifeStage,
          stageFactor: calcResult.calcDetails.stageFactor,
          bcsMultiplier: calcResult.calcDetails.bcsMultiplier,
          isNeutered: calcResult.calcDetails.isNeutered,
          activityLevel: calcResult.calcDetails.activityLevel,
          treatPercentage: calcResult.calcDetails.treatPercentage,
        }
      : null,
  })

  const badges = calcResult.isTreatCapped ? ['零食已封顶'] : []
  if (calcResult.energySource === 'PLAN') {
    if (calcResult.planMode === 'PUPPY_BODY_CONDITION') {
      badges.unshift('幼犬控体态生效中')
    } else {
      const dir = calcResult.planDirection === 'GAIN' ? '增重' : '减重'
      badges.unshift(`${dir}计划生效中`)
    }
  }

  const metrics = summary.cards.map(card => ({
    label: card.label,
    value: card.value,
    hint: card.summary,
    emphasis: card.emphasis,
  }))

  if (
    calcResult.energySource === 'PLAN' &&
    calcResult.planMode !== 'PUPPY_BODY_CONDITION' &&
    typeof calcResult.baselineFinalFoodKcal === 'number' &&
    typeof calcResult.finalFoodKcal === 'number'
  ) {
    metrics.push({
      label: '原档案日常维持',
      value: `${Math.round(calcResult.baselineFinalFoodKcal)} 千卡/天`,
      hint: `当前已按体重管理计划调整为 ${Math.round(calcResult.finalFoodKcal)} 千卡/天，如需暂停可在健康档案体重页操作。`,
      emphasis: 'default',
    })
  }

  return {
    badges,
    metrics,
    note: summary.note,
  }
}


export function buildDogOverviewHealthFacts(
  profile: DogOverviewProfile | null | undefined,
): OverviewHealthFact[] {
  const medicalCount = Array.isArray(profile?.medicalRecords) ? profile!.medicalRecords!.length : 0
  const checkupCount = Array.isArray(profile?.checkupRecords) ? profile!.checkupRecords!.length : 0
  const preferredFoods = String(profile?.preferredFoods || '').trim()

  const facts: OverviewHealthFact[] = [
    { label: '病史记录', value: `${medicalCount}条` },
    { label: '体检记录', value: `${checkupCount}条` },
  ]

  if (preferredFoods) {
    facts.push({ label: '喜欢的食材', value: preferredFoods })
  }

  return facts
}

export function hasDietReminderChanges(
  currentPickyFoods?: string | null,
  savedPickyFoods?: string | null,
) {
  return String(currentPickyFoods || '').trim() !== String(savedPickyFoods || '').trim()
}
