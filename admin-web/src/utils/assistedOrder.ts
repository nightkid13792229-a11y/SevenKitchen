/**
 * 代客下单页的纯函数（2026-10-21 · Task 4）
 *
 * 这里只做**表单校验 / 收款归一化 / 载荷拼装**，不发请求、不碰 Vue。
 * 页面负责展示与服务端报价；金额的唯一来源是 `/custom-recipe/quote`，
 * 本文件绝不根据配置单价自行算价。
 */

import type {
  AssistedAllergyStatus,
  AssistedCustomerDogSearchItem,
  AssistedGiftReason,
  AssistedPaymentChannel,
  CreateAssistedOrderPayload,
  DogLastIntake,
} from '@/api/customRecipe'
import { calculateAge } from '@/types/dog'
import { isInternalCustomerRole } from '@/utils/customerRole'
import { normalizeAllergen, parseAllergyText } from '@/utils/customRecipe'

/** 代客单可登记的线下渠道。刻意不含微信在线支付：线下单不能走微信退款。 */
export const ASSISTED_PAYMENT_CHANNELS: ReadonlyArray<{
  value: AssistedPaymentChannel
  label: string
}> = [
  { value: 'OFFLINE_WECHAT', label: '线下微信' },
  { value: 'OFFLINE_ALIPAY', label: '线下支付宝' },
  { value: 'OTHER', label: '其他（现金等）' },
]

/**
 * 赠送原因（2026-10-30）。
 *
 * 固定四项、不让人自由写一段话：赠送是常规动作，
 * 「这个月送了几份、为什么送」必须能按原因筛出来。
 * 选「其他」时必须补一句说明，否则报表里只剩一堆「其他」。
 */
export const ASSISTED_GIFT_REASON_OPTIONS: ReadonlyArray<{
  value: AssistedGiftReason
  label: string
}> = [
  { value: 'REPEAT_CUSTOMER', label: '老客户回馈' },
  { value: 'AFTERSALE_COMPENSATION', label: '售后补偿' },
  { value: 'FRIEND_SERVICE', label: '朋友人情' },
  { value: 'OTHER', label: '其他' },
]

/** 赠送原因 code → 中文（订单列表/详情展示用，未知值原样返回） */
export function getGiftReasonLabel(reason: unknown): string {
  const value = String(reason ?? '').trim().toUpperCase()
  const matched = ASSISTED_GIFT_REASON_OPTIONS.find(
    (option) => option.value === value,
  )
  return matched?.label ?? (value || '未填写原因')
}

/**
 * 代客下单只开放三个体重管理方向。
 *
 * `HEALTH_SUPPORT` 是顾客自助端的历史目标，不属于本入口；
 * 中文标签仍从选项字典取，这里只固定允许的 code。
 */
export const ASSISTED_TARGET_GOAL_CODES = [
  'LOSE_WEIGHT',
  'MAINTAIN',
  'GAIN_WEIGHT',
] as const

/**
 * 主蛋白选项（与小程序确认页同一套六项，不含鱼）。
 *
 * 后端目前没有主蛋白选项字典接口（设计文档约定后续再做），
 * 所以这里保留一份 code + 中文；不要把它扩成第二套业务字典。
 */
export const PROTEIN_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'CHICKEN', label: '鸡' },
  { code: 'DUCK', label: '鸭' },
  { code: 'PORK', label: '猪' },
  { code: 'BEEF', label: '牛' },
  { code: 'TURKEY', label: '火鸡' },
  { code: 'RABBIT', label: '兔' },
]

export type ProteinChoiceMode = 'DIETITIAN' | 'SELF'
export type AssistedAllergyAnswer = '' | 'HAS_ALLERGY' | 'NO_ALLERGY'

/** 页面表单的纯数据形状（不含 loading / 选项集等 UI 状态） */
export interface AssistedOrderFormState {
  customerId: string
  dogId: string
  targetGoal: string
  /** 默认必须为 null，每次下单（含带入上次答卷）都由操作人显式选定份数 */
  recipeQuantity: number | null
  requestedProteinCodes: string[]
  allergyStatus: AssistedAllergyAnswer
  allergyText: string
  currentFoodMain: string
  currentFoodOther: string
  changeReasons: string[]
  stomachConditions: string[]
  additionalNotes: string
  payment: {
    collected: boolean
    /** 赠送单：金额固定 0、不记收款渠道与流水号 */
    isGift?: boolean
    /** 赠送原因 code；赠送单必填 */
    giftReason?: AssistedGiftReason | ''
    /** 赠送补充说明；原因为 OTHER 时必填 */
    giftNote?: string
    channel: AssistedPaymentChannel
    amount: number | null
    externalRef: string
    overrideReason: string
  }
}

/**
 * 「上次定制需求」按当前配置校正后、可以直接填进表单的一组值。
 *
 * 份数（recipeQuantity）恒为 null，主蛋白恒清空并回落 DIETITIAN：
 * 避免员工复用上次订单时忘记改份数而返工。
 */
export interface AssistedIntakeDraft {
  targetGoal: string
  recipeQuantity: null
  requestedProteinCodes: string[]
  proteinMode: ProteinChoiceMode
  allergyStatus: AssistedAllergyAnswer
  allergyText: string
  currentFoodMain: string
  currentFoodOther: string
  changeReasons: string[]
  stomachConditions: string[]
  additionalNotes: string
  /** 上次选了自选主蛋白，本次因需重选份数而清空 */
  proteinCleared: boolean
}

export interface IntakePrefillOptions {
  /** 当前允许的最多份数（多份开关关闭时为 1） */
  maxQuantity?: number
  /** 允许的健康方向；不传按代客三档 */
  allowedGoals?: readonly string[]
  /** 当前喂食选项的 code；不传 = 不校验（字典还没加载） */
  allowedCurrentFoods?: readonly string[]
  allowedChangeReasons?: readonly string[]
  allowedStomach?: readonly string[]
}

function trimText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 只保留字典里还存在的 code（去空、去重、保序） */
function keepKnownCodes(
  raw: unknown,
  allowed: readonly string[] | undefined,
): string[] {
  if (!Array.isArray(raw)) return []
  const codes = raw
    .map((item) => trimText(item))
    .filter((item) => item.length > 0)
  const deduped = Array.from(new Set(codes))
  if (!allowed) return deduped
  return deduped.filter((code) => allowed.includes(code))
}

/**
 * 把「上次那一单的答案」校正成本次表单能用的值。
 *
 * null = 这只狗没有可带入的历史（页面不显示提示条）。
 *
 * 校正口径见 `assistedIntakePrefill.spec.ts`：份数上限、主蛋白数量、
 * 下线选项、过敏状态这四类必须在页面外算清楚 —— 它们都是"填进去等于害人"的情况。
 */
export function normalizeLastIntake(
  intake: DogLastIntake | null | undefined,
  options: IntakePrefillOptions = {},
): AssistedIntakeDraft | null {
  if (!intake) return null

  const allowedGoals =
    options.allowedGoals ?? (ASSISTED_TARGET_GOAL_CODES as readonly string[])
  const targetGoal = allowedGoals.includes(trimText(intake.targetGoal))
    ? trimText(intake.targetGoal)
    : ''

  const rawProteinCodes = Array.from(
    new Set(
      (Array.isArray(intake.requestedProteinCodes)
        ? intake.requestedProteinCodes
        : []
      )
        .map((item) => trimText(item))
        .filter((item) => item.length > 0),
    ),
  )

  const allergyStatus: AssistedAllergyAnswer =
    intake.allergyStatus === 'HAS_ALLERGY'
      ? 'HAS_ALLERGY'
      : intake.allergyStatus === 'NO_ALLERGY'
        ? 'NO_ALLERGY'
        : ''

  const currentFoodRaw = trimText(intake.currentFoodMain)
  const currentFoodAllowed =
    !options.allowedCurrentFoods ||
    options.allowedCurrentFoods.includes(currentFoodRaw)
  const currentFoodMain =
    currentFoodAllowed && currentFoodRaw ? currentFoodRaw : ''

  return {
    targetGoal,
    // 硬规定：带入上次需求时绝不自动填充份数，也不带入自选主蛋白
    recipeQuantity: null,
    requestedProteinCodes: [],
    proteinMode: 'DIETITIAN',
    allergyStatus,
    // 只有明确「有过敏」才保留原文：NO_ALLERGY / UNKNOWN 带着旧文本会被误读成过敏
    /**
     * 过敏原文：老订单常见"只有结构化数组、文本为 null"（下单时二选一存）。
     * 只回放文本会让员工看到"有过敏"但要求他手打才能提交 —— 用数组兜底。
     */
    allergyText:
      allergyStatus === 'HAS_ALLERGY'
        ? trimText(intake.allergyText) ||
          (Array.isArray(intake.allergies) ? intake.allergies : [])
            .map((item) => trimText(item))
            .filter((item) => item.length > 0)
            .join('、')
        : '',
    currentFoodMain,
    currentFoodOther:
      currentFoodMain === 'OTHER' ? trimText(intake.currentFoodOther) : '',
    changeReasons: keepKnownCodes(
      intake.changeReasons,
      options.allowedChangeReasons,
    ),
    stomachConditions: keepKnownCodes(
      intake.stomachConditions,
      options.allowedStomach,
    ),
    additionalNotes: trimText(intake.additionalNotes),
    proteinCleared: rawProteinCodes.length > 0,
  }
}

export type AllergyPrefillSource =
  | 'ARCHIVE'
  | 'ARCHIVE_AND_LAST_ORDER'
  | 'LAST_ORDER'
  | 'NONE'

/** 按大小写与空格去重，保留第一次出现的写法 */
function dedupeTerms(terms: string[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of terms) {
    const text = trimText(raw)
    if (!text) continue
    const key = normalizeAllergen(text)
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(text)
  }
  return result
}

/**
 * 从狗狗健康档案提取有效过敏食物清单（排除 RULED_OUT，合并手填 allergyFoods 并去重）。
 */
export function extractArchiveAllergies(overview: any): string[] {
  if (!overview || typeof overview !== 'object') return []
  const collected: string[] = []

  const pushRecords = (records: unknown) => {
    if (!Array.isArray(records)) return
    for (const item of records) {
      if (!item || typeof item !== 'object') continue
      const record = item as { allergen?: unknown; certainty?: unknown }
      if (String(record.certainty || '').toUpperCase() === 'RULED_OUT') {
        continue
      }
      const allergen = trimText(record.allergen)
      if (allergen) collected.push(allergen)
    }
  }

  pushRecords(overview.allergies)
  pushRecords(overview.dog?.allergyRecords)

  for (const item of parseAllergyText(overview.dog?.allergyFoods)) {
    collected.push(item)
  }

  return dedupeTerms(collected)
}

/**
 * 合并「狗狗健康档案过敏」与「上次定制单过敏问答」。
 *
 * 档案过敏永远优先：只要档案有过敏，即使首次下单或上次选了 NO_ALLERGY，
 * 也会自动选成 HAS_ALLERGY 并填入档案过敏食物。
 */
export function mergeAllergyPrefill(
  archiveAllergies: string[],
  intakeDraft: Pick<AssistedIntakeDraft, 'allergyStatus' | 'allergyText'> | null,
): {
  allergyStatus: AssistedAllergyAnswer
  allergyText: string
  source: AllergyPrefillSource
} {
  const archiveList = dedupeTerms(archiveAllergies)
  if (archiveList.length > 0) {
    if (intakeDraft?.allergyStatus === 'HAS_ALLERGY') {
      const archiveKeys = new Set(archiveList.map(normalizeAllergen))
      const lastOrderTerms = dedupeTerms(parseAllergyText(intakeDraft.allergyText))
      const extras = lastOrderTerms.filter(
        (term) => !archiveKeys.has(normalizeAllergen(term)),
      )
      if (extras.length > 0) {
        return {
          allergyStatus: 'HAS_ALLERGY',
          allergyText: [...archiveList, ...extras].join('、'),
          source: 'ARCHIVE_AND_LAST_ORDER',
        }
      }
    }
    return {
      allergyStatus: 'HAS_ALLERGY',
      allergyText: archiveList.join('、'),
      source: 'ARCHIVE',
    }
  }

  if (intakeDraft?.allergyStatus === 'HAS_ALLERGY') {
    return {
      allergyStatus: 'HAS_ALLERGY',
      allergyText: trimText(intakeDraft.allergyText),
      source: 'LAST_ORDER',
    }
  }

  if (intakeDraft?.allergyStatus === 'NO_ALLERGY') {
    return {
      allergyStatus: 'NO_ALLERGY',
      allergyText: '',
      source: 'LAST_ORDER',
    }
  }

  return {
    allergyStatus: '',
    allergyText: '',
    source: 'NONE',
  }
}

/**
 * 右侧档案原地保存 allergyFoods 后，与左侧表单实时双向同步：
 * - 从左侧移除已被档案删掉的旧项，但保留员工在左侧另外手填的项；
 * - 若档案过敏被完全清空且左侧无新增项，则回落到上次答卷态（无上次答卷则清空并归零来源）。
 */
export function syncAllergyAfterArchiveSave(
  currentForm: { allergyStatus: AssistedAllergyAnswer; allergyText: string },
  previousArchiveTerms: string[],
  nextArchiveTerms: string[],
  lastIntakeDraft: Pick<AssistedIntakeDraft, 'allergyStatus' | 'allergyText'> | null,
): {
  allergyStatus: AssistedAllergyAnswer
  allergyText: string
  source: AllergyPrefillSource
} {
  const prevKeys = new Set(dedupeTerms(previousArchiveTerms).map(normalizeAllergen))
  const nextArchive = dedupeTerms(nextArchiveTerms)
  const nextKeys = new Set(nextArchive.map(normalizeAllergen))

  const manualOrExtraTerms = dedupeTerms(
    parseAllergyText(currentForm.allergyText),
  ).filter(
    (term) =>
      !prevKeys.has(normalizeAllergen(term)) &&
      !nextKeys.has(normalizeAllergen(term)),
  )

  if (nextArchive.length > 0) {
    if (manualOrExtraTerms.length > 0) {
      return {
        allergyStatus: 'HAS_ALLERGY',
        allergyText: [...nextArchive, ...manualOrExtraTerms].join('、'),
        source: 'ARCHIVE_AND_LAST_ORDER',
      }
    }
    return {
      allergyStatus: 'HAS_ALLERGY',
      allergyText: nextArchive.join('、'),
      source: 'ARCHIVE',
    }
  }

  if (manualOrExtraTerms.length > 0) {
    const lastOrderKeys = new Set(
      dedupeTerms(parseAllergyText(lastIntakeDraft?.allergyText)).map(
        normalizeAllergen,
      ),
    )
    const fromLastOrder = manualOrExtraTerms.some((term) =>
      lastOrderKeys.has(normalizeAllergen(term)),
    )
    return {
      allergyStatus: 'HAS_ALLERGY',
      allergyText: manualOrExtraTerms.join('、'),
      source: fromLastOrder ? 'LAST_ORDER' : 'NONE',
    }
  }

  return mergeAllergyPrefill([], lastIntakeDraft)
}

/**
 * 判断某个主蛋白选项是否命中过敏食物（防止「火鸡 / 鸡蛋」误伤鸡、「牛奶」误伤牛等）。
 */
export function isProteinAllergic(
  proteinCode: string,
  allergyTerms: string[],
): boolean {
  const code = trimText(proteinCode).toUpperCase()
  if (!code || !Array.isArray(allergyTerms) || allergyTerms.length === 0) {
    return false
  }

  return allergyTerms.some((raw) => {
    const term = trimText(raw).toLowerCase()
    if (!term) return false

    switch (code) {
      case 'CHICKEN': {
        const cleaned = term
          .replace(/火鸡肉?/g, '')
          .replace(/鸡蛋[黄白清]?/g, '')
        return cleaned.includes('鸡') || /\bchicken\b/.test(cleaned)
      }
      case 'TURKEY':
        return term.includes('火鸡') || /\bturkey\b/.test(term)
      case 'DUCK': {
        const cleaned = term.replace(/咸?鸭蛋[黄]?/g, '')
        return cleaned.includes('鸭') || /\bduck\b/.test(cleaned)
      }
      case 'PORK':
        return term.includes('猪') || /\bpork\b/.test(term)
      case 'BEEF': {
        const cleaned = term.replace(/牛奶|牛乳|奶牛|牛初乳|牛油/g, '')
        return cleaned.includes('牛') || /\bbeef\b/.test(cleaned)
      }
      case 'RABBIT':
        return term.includes('兔') || /\brabbit\b/.test(term)
      default:
        return false
    }
  })
}

export function findConflictingProteinCodes(
  proteinCodes: string[],
  allergyTerms: string[],
): string[] {
  if (!Array.isArray(proteinCodes) || proteinCodes.length === 0) return []
  return proteinCodes.filter((code) => isProteinAllergic(code, allergyTerms))
}

const AVOID_TREATMENT_CUE =
  /不吃|不要吃|不能吃|忌口|忌食|忌|避免|禁吃|禁食|禁用|过敏/
const POSITIVE_TREATMENT_CUE = /^(?:多吃|建议吃|推荐|可以吃|适合)/
const MEAT_GROUP_RE = /^([牛羊鸡鸭鹅猪兔鱼虾蟹]{2,})肉?$/

function expandMedicalAvoidFoods(clause: string): string[] {
  const stripped = clause
    .replace(
      /^.*?(?:不能吃|不要吃|不吃|忌口|忌食|忌|避免食用|避免|禁吃|禁食|禁用|过敏)[:：\s]*/,
      '',
    )
    .replace(/(?:等食物|等肉类|等食材|等|食物|饮食)$/g, '')
    .trim()
  if (!stripped) return []

  const pieces = stripped
    .split(/[、,，/；;\s]+|和|及|与/)
    .map((item) => item.trim())
    .filter(Boolean)

  const expanded: string[] = []
  for (const piece of pieces) {
    const cleanPiece = piece.replace(/(?:肉类|制品)$/, '').trim()
    const match = MEAT_GROUP_RE.exec(cleanPiece)
    if (match) {
      for (const ch of match[1] ?? '') {
        expanded.push(`${ch}肉`)
      }
    } else if (cleanPiece) {
      expanded.push(cleanPiece)
    }
  }
  return dedupeTerms(expanded)
}

/**
 * 从最近就诊医嘱里提取忌口提示与可直接回填的过敏食物文本。
 */
export function extractLatestMedicalAvoidHint(
  overview: any,
): { date: string; treatment: string; suggestedAllergyText: string } | null {
  const visits = overview?.recentVisits
  if (!Array.isArray(visits)) return null

  for (const visit of visits) {
    if (!visit || typeof visit !== 'object') continue
    const treatment = trimText((visit as { treatment?: unknown }).treatment)
    if (!treatment || !AVOID_TREATMENT_CUE.test(treatment)) continue

    const clauses = treatment
      .split(/[，,。.;；\n]+/)
      .map((item) => item.trim())
      .filter(Boolean)

    const avoidItems: string[] = []
    for (const clause of clauses) {
      if (POSITIVE_TREATMENT_CUE.test(clause)) continue
      if (AVOID_TREATMENT_CUE.test(clause)) {
        avoidItems.push(...expandMedicalAvoidFoods(clause))
      }
    }

    const deduped = dedupeTerms(avoidItems)
    if (deduped.length === 0) continue

    return {
      date: trimText((visit as { date?: unknown }).date),
      treatment,
      suggestedAllergyText: deduped.join('、'),
    }
  }

  return null
}

/** 提示条上的来源日期：「11 月 2 日」；非法时间返回空串 */
export function formatIntakeOrderDate(iso: unknown): string {
  const text = trimText(iso)
  if (!text) return ''
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

export interface AssistedOrderValidationOptions {
  /** 后台当前允许的最多份数（1–5；多份开关关闭时为 1） */
  maxQuantity: number
  proteinMode: ProteinChoiceMode
  /** 服务端报价应付金额；null = 还没拿到报价 */
  quotePayable: number | null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** 展示金额（只格式化，不参与定价） */
export function formatMoney(value: unknown): string {
  const amount = Number(value)
  return Number.isFinite(amount) ? amount.toFixed(2) : '—'
}

/** 折扣率 → 「9折 / 85折」；没有优惠时返回「无优惠」 */
export function formatDiscountRate(rate: unknown): string {
  const value = Number(rate ?? 0)
  if (!Number.isFinite(value) || value <= 0) return '无优惠'

  const discount = Math.round((1 - value) * 1000) / 10
  const text = Number.isInteger(discount)
    ? String(discount).replace(/(?<=^\d)0$/, '')
    : String(discount)
  return `${text}折`
}

/**
 * 顾客展示文案：姓名 + 手机号。
 *
 * 代客下单最容易出错的不是填错字段，而是**认错人/认错狗**：
 * 同名顾客、同名狗都很常见。任何顾客/狗的展示都必须带上手机号，
 * 不能只显示名字。
 */
export function describeCustomer(name: unknown, phone: unknown): string {
  const safeName = String(name ?? '').trim() || '未命名顾客'
  const safePhone = String(phone ?? '').trim() || '无手机号'
  return `${safeName}（${safePhone}）`
}

// ===== 代客下单：顾客 + 狗狗合并选择（2026-10-21）=====

/** 合并搜索卡片里的一只狗（年龄/体重已经格式化成页面文案） */
export interface AssistedDogSummary {
  id: string
  name: string
  breedName: string | null
  ageText: string
  weightText: string
}

/**
 * 合并搜索卡片：一位顾客 + 他的全部狗狗。
 *
 * 点狗即同时选中顾客和狗，页面不再有独立的「选择狗狗」步骤。
 */
export interface AssistedCustomerDogCard {
  customerId: string
  name: string
  phone: string | null
  role: string
  isInternal: boolean
  dogs: AssistedDogSummary[]
}

/** 已选身份：顶部身份卡展示的顾客 + 狗狗 */
export interface AssistedSelectedIdentity {
  customerId: string
  customerName: string
  customerPhone: string
  role: string
  isInternal: boolean
  dogId: string | null
  dogName: string
  dogBreedName: string
  dogAgeText: string
  dogWeightText: string
}

/** 生日 → 年龄文案（与订单详情同一口径；没填显示「年龄未填」） */
export function formatDogAge(birthday: unknown): string {
  const value = String(birthday ?? '').trim()
  if (!value) return '年龄未填'
  return calculateAge(value) || '年龄未填'
}

/** 体重 → 「12.3 kg」（无效值显示「体重未填」） */
export function formatDogWeight(weight: unknown): string {
  const value = Number(weight)
  return Number.isFinite(value) && value > 0
    ? `${value.toFixed(1)} kg`
    : '体重未填'
}

/** 判断一个搜索项是否内部账号：优先后端下发的 isInternal */
export function isInternalCustomer(item: {
  role?: unknown
  isInternal?: unknown
}): boolean {
  if (typeof item.isInternal === 'boolean') return item.isInternal
  return isInternalCustomerRole(item.role)
}

/**
 * 后端合并搜索结果 → 页面卡片。
 *
 * 这里只做**归一化与展示文案**：补齐空姓名/空角色、没有 ageText 时按生日算、
 * 体重统一格式。不能在这里过滤狗狗 —— 关键词只命中一只时，
 * 员工仍要能看到这位顾客的其它狗。
 */
export function buildCustomerDogCards(
  items: AssistedCustomerDogSearchItem[] | null | undefined,
): AssistedCustomerDogCard[] {
  return (items ?? []).map((item) => {
    const role = String(item.role ?? '').trim().toUpperCase() || 'CUSTOMER'
    return {
      customerId: item.id,
      name: String(item.name ?? '').trim() || '未命名顾客',
      phone: item.phone ?? null,
      role,
      isInternal: isInternalCustomer({ role, isInternal: item.isInternal }),
      dogs: (item.dogs ?? []).map((dog) => ({
        id: dog.id,
        name: String(dog.name ?? '').trim() || '未命名狗狗',
        breedName: dog.breedName ?? null,
        ageText:
          String(dog.ageText ?? '').trim() || formatDogAge(dog.birthday),
        weightText: formatDogWeight(dog.currentWeightKg),
      })),
    }
  })
}

/**
 * 内部账号选中前必须二次确认。
 *
 * 只认后端/卡片上的 isInternal；普通顾客不弹窗，避免把正常下单也拦住。
 */
export function requiresInternalConfirmation(card: {
  isInternal?: boolean
}): boolean {
  return card?.isInternal === true
}

/**
 * 顶部「已选身份」卡的数据。
 *
 * 顾客一定有；狗狗可能还没选（代客客户刚建档时），此时 dog 传 null，
 * 页面显示「请选择或新建狗狗」。
 */
export function buildSelectedIdentity(
  customer: {
    id?: string
    name?: unknown
    phone?: unknown
    role?: unknown
    isInternal?: unknown
  },
  dog?: {
    id?: string
    name?: unknown
    breedName?: unknown
    ageText?: unknown
    weightText?: unknown
  } | null,
): AssistedSelectedIdentity {
  const role = String(customer.role ?? '').trim().toUpperCase() || 'CUSTOMER'
  const isInternal = isInternalCustomer({
    role,
    isInternal: customer.isInternal,
  })
  return {
    customerId: String(customer.id ?? ''),
    customerName: String(customer.name ?? '').trim() || '未命名顾客',
    customerPhone: String(customer.phone ?? '').trim() || '未填写手机号',
    role,
    isInternal,
    dogId: dog?.id ? String(dog.id) : null,
    dogName: String(dog?.name ?? '').trim(),
    dogBreedName: String(dog?.breedName ?? '').trim() || '品种未填写',
    dogAgeText: String(dog?.ageText ?? '').trim() || '年龄未填',
    dogWeightText: String(dog?.weightText ?? '').trim() || '体重未填',
  }
}

/**
 * 报价刷新后是否把实收金额同步成新的应付。
 *
 * 员工没动过金额 → 跟随报价；动过但当前值仍等于上一版应付 → 也跟随，
 * 避免改份数后实收停留在旧价格、又被要求填差异原因。
 */
export function shouldSyncActualAmount(
  currentAmount: unknown,
  previousPayable: number | null,
  amountTouched: boolean,
): boolean {
  if (!amountTouched) return true
  if (previousPayable === null || !Number.isFinite(previousPayable)) return false

  const amount = Number(currentAmount)
  if (!Number.isFinite(amount)) return false
  return round2(amount) === round2(previousPayable)
}

/** 赠送原因校验：必选四项之一；选「其他」时必须补说明 */
export function getGiftValidationError(input: {
  giftReason: unknown
  giftNote: unknown
}): string | null {
  const reason = String(input.giftReason ?? '').trim().toUpperCase()
  const known = ASSISTED_GIFT_REASON_OPTIONS.some(
    (option) => option.value === reason,
  )
  if (!known) return '请选择赠送原因'

  const note = String(input.giftNote ?? '').trim()
  if (reason === 'OTHER' && !note) {
    return '赠送原因选「其他」时必须补充说明'
  }

  return null
}

/**
 * 收款校验（与后端 `AssistedOrderService.resolvePayment` 同一口径）。
 *
 * 返回 null = 合法；返回字符串 = 给员工看的具体原因。
 * 赠送单单独分支：金额固定 0，不存在「实收与报价不一致」，只校验原因。
 */
export function getPaymentValidationError(input: {
  collected: boolean
  amount: unknown
  payableAmount: number | null
  overrideReason: string
  isGift?: boolean
  giftReason?: unknown
  giftNote?: unknown
}): string | null {
  if (
    input.payableAmount === null ||
    !Number.isFinite(input.payableAmount)
  ) {
    return '请先获取服务端报价'
  }

  if (input.isGift === true) {
    return getGiftValidationError({
      giftReason: input.giftReason,
      giftNote: input.giftNote,
    })
  }

  // 未收款（待付款）：不要求实收金额、收款方式或差异原因
  if (!input.collected) {
    return null
  }

  const amount = Number(input.amount)
  if (!Number.isFinite(amount)) return '请输入实收金额'
  if (amount < 0) return '实收金额不能为负数'

  const differs =
    Math.round(amount * 100) !== Math.round(input.payableAmount * 100)
  if (differs && !String(input.overrideReason || '').trim()) {
    return '实收金额与系统报价不一致时，必须填写原因'
  }

  return null
}

/** 切换狗狗或重选顾客时清空上一只狗的实收金额/改价原因/流水号，避免串单 */
export function resetPaymentOnDogChange(
  payment: AssistedOrderFormState['payment'],
): void {
  payment.amount = null
  payment.overrideReason = ''
  payment.externalRef = ''
}

export interface AssistedChecklistItem {
  field: string
  label: string
  sectionId: string
}

interface InternalChecklistEntry extends AssistedChecklistItem {
  message: string
}

function buildAssistedOrderChecks(
  form: AssistedOrderFormState,
  options: AssistedOrderValidationOptions,
): InternalChecklistEntry[] {
  const checks: InternalChecklistEntry[] = []

  if (!String(form.customerId || '').trim()) {
    checks.push({
      field: 'customerId',
      label: '选择顾客',
      sectionId: 'sec-identity',
      message: '请选择顾客',
    })
  }
  if (!String(form.dogId || '').trim()) {
    checks.push({
      field: 'dogId',
      label: '选择狗狗',
      sectionId: 'sec-identity',
      message: '请选择狗狗',
    })
  }

  const maxQuantity = Math.max(1, Math.floor(Number(options.maxQuantity) || 1))
  const rawQuantity = form.recipeQuantity
  const quantityMissing =
    rawQuantity === null ||
    rawQuantity === undefined ||
    String(rawQuantity).trim() === ''
  const quantity = Number(rawQuantity)
  const quantityValid =
    !quantityMissing &&
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= maxQuantity

  if (quantityMissing) {
    checks.push({
      field: 'recipeQuantity',
      label: '选择定制份数',
      sectionId: 'sec-quantity',
      message: '请选择定制份数',
    })
  } else if (!quantityValid) {
    checks.push({
      field: 'recipeQuantity',
      label: '选择定制份数',
      sectionId: 'sec-quantity',
      message: `份数必须是 1~${maxQuantity} 的整数`,
    })
  }

  if (
    !(ASSISTED_TARGET_GOAL_CODES as readonly string[]).includes(
      String(form.targetGoal || ''),
    )
  ) {
    checks.push({
      field: 'targetGoal',
      label: '健康管理方向',
      sectionId: 'sec-goal',
      message: '请选择健康管理方向',
    })
  }

  if (options.proteinMode === 'SELF' && quantityValid) {
    if (form.requestedProteinCodes.length !== quantity) {
      checks.push({
        field: 'requestedProteinCodes',
        label: `选满 ${quantity} 种主蛋白`,
        sectionId: 'sec-protein',
        message: `请选择 ${quantity} 种主蛋白，或改选“营养师配”`,
      })
    } else if (
      new Set(form.requestedProteinCodes).size !==
      form.requestedProteinCodes.length
    ) {
      checks.push({
        field: 'requestedProteinCodes',
        label: '主蛋白不能重复',
        sectionId: 'sec-protein',
        message: '主蛋白不能重复选择',
      })
    }
  }

  if (
    form.allergyStatus !== 'HAS_ALLERGY' &&
    form.allergyStatus !== 'NO_ALLERGY'
  ) {
    checks.push({
      field: 'allergyStatus',
      label: '是否对食物过敏',
      sectionId: 'sec-allergy',
      message: '请先回答狗狗是否对部分食物过敏',
    })
  } else if (
    form.allergyStatus === 'HAS_ALLERGY' &&
    !String(form.allergyText || '').trim()
  ) {
    checks.push({
      field: 'allergyText',
      label: '填写过敏食物',
      sectionId: 'sec-allergy',
      message: '请补充过敏食物',
    })
  }

  if (!String(form.currentFoodMain || '').trim()) {
    checks.push({
      field: 'currentFoodMain',
      label: '现在主要喂什么',
      sectionId: 'sec-current-food',
      message: '请选择现在主要喂什么',
    })
  } else if (
    form.currentFoodMain === 'OTHER' &&
    !String(form.currentFoodOther || '').trim()
  ) {
    checks.push({
      field: 'currentFoodOther',
      label: '补充当前食物说明',
      sectionId: 'sec-current-food',
      message: '请补充现在主要喂什么的说明',
    })
  }

  if (!Array.isArray(form.changeReasons) || form.changeReasons.length === 0) {
    checks.push({
      field: 'changeReasons',
      label: '定制原因',
      sectionId: 'sec-reasons',
      message: '请选择定制原因',
    })
  }

  // 份数还没选时自然还没有报价，避免重复提示「获取系统报价」
  if (quantityValid || options.quotePayable !== null) {
    const paymentError = getPaymentValidationError({
      collected: form.payment.collected,
      amount: form.payment.amount,
      payableAmount: options.quotePayable,
      overrideReason: form.payment.overrideReason,
      isGift: form.payment.isGift === true,
      giftReason: form.payment.giftReason,
      giftNote: form.payment.giftNote,
    })
    if (paymentError) {
      if (paymentError === '请先获取服务端报价') {
        checks.push({
          field: 'quote',
          label: '获取系统报价',
          sectionId: 'sec-payment',
          message: paymentError,
        })
      } else if (paymentError === '实收金额与系统报价不一致时，必须填写原因') {
        checks.push({
          field: 'overrideReason',
          label: '实收差异原因',
          sectionId: 'sec-payment',
          message: paymentError,
        })
      } else if (paymentError === '请选择赠送原因') {
        checks.push({
          field: 'giftReason',
          label: '选择赠送原因',
          sectionId: 'sec-payment',
          message: paymentError,
        })
      } else if (paymentError === '赠送原因选「其他」时必须补充说明') {
        checks.push({
          field: 'giftNote',
          label: '补充赠送说明',
          sectionId: 'sec-payment',
          message: paymentError,
        })
      } else {
        checks.push({
          field: 'amount',
          label: '核对实收金额',
          sectionId: 'sec-payment',
          message: paymentError,
        })
      }
    }
  } else if (form.payment.isGift === true) {
    const giftError = getGiftValidationError({
      giftReason: form.payment.giftReason,
      giftNote: form.payment.giftNote,
    })
    if (giftError) {
      checks.push({
        field: giftError === '请选择赠送原因' ? 'giftReason' : 'giftNote',
        label: giftError === '请选择赠送原因' ? '选择赠送原因' : '补充赠送说明',
        sectionId: 'sec-payment',
        message: giftError,
      })
    }
  }

  return checks
}

/**
 * 右侧实时缺项定位清单（点击可直接平滑滚动定位到对应区块）。
 */
export function collectAssistedOrderChecklist(
  form: AssistedOrderFormState,
  options: AssistedOrderValidationOptions,
): AssistedChecklistItem[] {
  return buildAssistedOrderChecks(form, options).map(
    ({ field, label, sectionId }) => ({ field, label, sectionId }),
  )
}

/**
 * 提交前的完整校验（向后兼容旧接口，复用清单真源）。
 */
export function collectAssistedOrderIssues(
  form: AssistedOrderFormState,
  options: AssistedOrderValidationOptions,
): string[] {
  return buildAssistedOrderChecks(form, options).map((item) => item.message)
}

/**
 * 拼装 `POST /admin/custom-recipe/orders/assisted` 的载荷。
 *
 * 只传后端 DTO 认识的字段；金额取服务端报价之外的**实收**，并由后端
 * 重新校验。实收等于应付时清掉原因（与后端落库口径一致）。
 */
export function buildAssistedOrderPayload(
  form: AssistedOrderFormState,
  options: { proteinMode: ProteinChoiceMode; quotePayable: number },
): CreateAssistedOrderPayload {
  const quantity = Number(form.recipeQuantity)
  if (
    form.recipeQuantity === null ||
    form.recipeQuantity === undefined ||
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    throw new Error('请选择定制份数')
  }

  if (
    form.allergyStatus !== 'HAS_ALLERGY' &&
    form.allergyStatus !== 'NO_ALLERGY'
  ) {
    throw new Error('请先回答狗狗是否对部分食物过敏')
  }

  /**
   * 赠送单的载荷：金额固定 0，不带收款渠道/流水号。
   *
   * 页面不该把「赠送前填过的金额」带过去 —— 后端也会强制归零，
   * 但载荷里留着 299 会让以后看日志的人以为这单收了钱。
   */
  if (form.payment.isGift === true) {
    const giftError = getGiftValidationError({
      giftReason: form.payment.giftReason,
      giftNote: form.payment.giftNote,
    })
    if (giftError) throw new Error(giftError)

    return {
      ...buildRequirementPayload(form, options),
      payment: {
        collected: true,
        isGift: true,
        giftReason: String(form.payment.giftReason || '')
          .trim()
          .toUpperCase() as AssistedGiftReason,
        giftNote: String(form.payment.giftNote || '').trim() || null,
        amount: 0,
      },
    }
  }

  // 未收款（待付款）：不上传假渠道、实收金额、流水号或差异原因
  if (!form.payment.collected) {
    return {
      ...buildRequirementPayload(form, options),
      payment: {
        collected: false,
      },
    }
  }

  const amount = Number(form.payment.amount)
  if (!Number.isFinite(amount)) {
    throw new Error('请输入实收金额')
  }

  const overrideReason = String(form.payment.overrideReason || '').trim()
  const differs =
    Math.round(amount * 100) !== Math.round(options.quotePayable * 100)

  return {
    ...buildRequirementPayload(form, options),
    payment: {
      collected: true,
      channel: form.payment.channel,
      amount,
      externalRef: String(form.payment.externalRef || '').trim() || null,
      overrideReason: differs ? overrideReason || null : null,
    },
  }
}

/**
 * 需求问卷部分（与钱无关）。
 *
 * 抽出来是因为赠送/正常收款两条分支必须拼**同一份**需求，
 * 任何一条漏字段都会让设计器收到一张信息不全的单。
 */
function buildRequirementPayload(
  form: AssistedOrderFormState,
  options: { proteinMode: ProteinChoiceMode; quotePayable: number },
): Omit<CreateAssistedOrderPayload, 'payment'> {
  return {
    customerId: form.customerId,
    dogId: form.dogId,
    targetGoal: form.targetGoal,
    recipeQuantity: Number(form.recipeQuantity),
    requestedProteinCodes:
      options.proteinMode === 'SELF'
        ? [...form.requestedProteinCodes]
        : [],
    allergies: [],
    allergyText:
      form.allergyStatus === 'HAS_ALLERGY'
        ? String(form.allergyText || '').trim() || null
        : null,
    // 调用方已校验只可能是二选一；这里只是把收窄后的类型交回编译器
    allergyStatus: form.allergyStatus as AssistedAllergyStatus,
    currentFoodMain: String(form.currentFoodMain || '').trim() || null,
    currentFoodOther:
      form.currentFoodMain === 'OTHER'
        ? String(form.currentFoodOther || '').trim() || null
        : null,
    changeReasons: [...form.changeReasons],
    stomachConditions: [...form.stomachConditions],
    additionalNotes: String(form.additionalNotes || '').trim() || null,
  }
}
