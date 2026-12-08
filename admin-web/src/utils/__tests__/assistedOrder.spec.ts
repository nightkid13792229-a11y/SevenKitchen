import { describe, expect, it } from 'vitest'
import {
  ASSISTED_GIFT_REASON_OPTIONS,
  ASSISTED_PAYMENT_CHANNELS,
  ASSISTED_TARGET_GOAL_CODES,
  PROTEIN_OPTIONS,
  buildAssistedOrderPayload,
  buildCustomerDogCards,
  buildSelectedIdentity,
  collectAssistedOrderChecklist,
  collectAssistedOrderIssues,
  describeCustomer,
  extractArchiveAllergies,
  extractLatestMedicalAvoidHint,
  findConflictingProteinCodes,
  formatDiscountRate,
  formatDogAge,
  formatDogWeight,
  formatMoney,
  getGiftReasonLabel,
  getGiftValidationError,
  getPaymentValidationError,
  isInternalCustomer,
  isProteinAllergic,
  mergeAllergyPrefill,
  requiresInternalConfirmation,
  resetPaymentOnDogChange,
  shouldSyncActualAmount,
  syncAllergyAfterArchiveSave,
} from '@/utils/assistedOrder'
import type {
  AssistedCustomerDogSearchItem,
} from '@/api/customRecipe'
import type { AssistedOrderFormState } from '@/utils/assistedOrder'

/**
 * 代客下单纯函数测试（2026-10-21 · Task 4）
 *
 * 页面在 admin-web 的 vitest 里挂不起来（node 环境，无 jsdom），
 * 所以金额/校验/载荷这些真正会出错的逻辑放在 utils 里由这里真跑；
 * 页面接线由 assistedOrderCreate.regression.spec.ts 读源码断言。
 */

function makeForm(
  overrides: Partial<AssistedOrderFormState> = {},
): AssistedOrderFormState {
  return {
    customerId: 'customer-1',
    dogId: 'dog-1',
    targetGoal: 'LOSE_WEIGHT',
    recipeQuantity: 2,
    requestedProteinCodes: [],
    allergyStatus: 'NO_ALLERGY',
    allergyText: '',
    currentFoodMain: 'DRY',
    currentFoodOther: '',
    changeReasons: ['HEALTHIER'],
    stomachConditions: [],
    additionalNotes: '',
    payment: {
      collected: true,
      channel: 'OFFLINE_WECHAT',
      amount: 900,
      externalRef: '',
      overrideReason: '',
    },
    ...overrides,
  }
}

describe('顾客/狗消歧', () => {
  it('任何顾客展示都必须同时带姓名与手机号', () => {
    expect(describeCustomer('王女士', '13800138000')).toBe('王女士（13800138000）')
  })

  it('缺姓名/手机号时给出可读占位，不退回只显示名字', () => {
    expect(describeCustomer('', '13800138000')).toBe('未命名顾客（13800138000）')
    expect(describeCustomer('王女士', null)).toBe('王女士（无手机号）')
    expect(describeCustomer(undefined, undefined)).toBe('未命名顾客（无手机号）')
  })
})

describe('服务端报价与实收金额', () => {
  it('金额只格式化，不做任何定价运算', () => {
    expect(formatMoney(538.2)).toBe('538.20')
    expect(formatMoney(null)).toBe('0.00')
    expect(formatMoney(undefined)).toBe('—')
  })

  it('折扣文案来自报价折扣率，不参与计算', () => {
    expect(formatDiscountRate(0)).toBe('无优惠')
    expect(formatDiscountRate(0.1)).toBe('9折')
    expect(formatDiscountRate(0.05)).toBe('95折')
    expect(formatDiscountRate(0.15)).toBe('85折')
  })

  it('员工没改过金额时，新报价自动成为实收', () => {
    expect(shouldSyncActualAmount(828, 828, false)).toBe(true)
    expect(shouldSyncActualAmount(828, 828, true)).toBe(true)
  })

  it('员工改过实收后，不覆盖他填的金额', () => {
    expect(shouldSyncActualAmount(800, 828, true)).toBe(false)
    expect(shouldSyncActualAmount(null, 828, true)).toBe(false)
  })
})

describe('实收差异原因', () => {
  it('实收等于应付时不需要原因', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 900,
        payableAmount: 900,
        overrideReason: '',
      }),
    ).toBeNull()
  })

  it('实收与应付不一致时必须填写原因', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 880,
        payableAmount: 900,
        overrideReason: '',
      }),
    ).toBe('实收金额与系统报价不一致时，必须填写原因')

    expect(
      getPaymentValidationError({
        collected: true,
        amount: 880,
        payableAmount: 900,
        overrideReason: '老客户抹零',
      }),
    ).toBeNull()
  })

  it('0 元赠送允许（需填写差异原因），负数拒绝', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 0,
        payableAmount: 538.2,
        overrideReason: '赠送老客户',
      }),
    ).toBeNull()

    expect(
      getPaymentValidationError({
        collected: true,
        amount: 0,
        payableAmount: 538.2,
        overrideReason: '',
      }),
    ).toBe('实收金额与系统报价不一致时，必须填写原因')

    expect(
      getPaymentValidationError({
        collected: true,
        amount: -1,
        payableAmount: 900,
        overrideReason: '测试',
      }),
    ).toBe('实收金额不能为负数')
  })

  it('未收款（collected: false 且非赠送）不需要渠道、实收或差异原因', () => {
    expect(
      getPaymentValidationError({
        collected: false,
        amount: null,
        payableAmount: 299,
        overrideReason: '',
        isGift: false,
      }),
    ).toBeNull()

    expect(
      getPaymentValidationError({
        collected: false,
        amount: 0,
        payableAmount: 299,
        overrideReason: '',
        isGift: false,
      }),
    ).toBeNull()
  })

  it('没有服务端报价时不允许提交', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 900,
        payableAmount: null,
        overrideReason: '',
      }),
    ).toBe('请先获取服务端报价')
  })
})

describe('提交前完整校验', () => {
  const options = {
    maxQuantity: 5,
    proteinMode: 'DIETITIAN' as const,
    quotePayable: 900,
  }

  it('完整表单没有任何问题', () => {
    expect(collectAssistedOrderIssues(makeForm(), options)).toEqual([])
  })

  it('顾客、狗、目标、过敏回答、当前食物、原因缺一不可', () => {
    const issues = collectAssistedOrderIssues(
      makeForm({
        customerId: '',
        dogId: '',
        targetGoal: '',
        allergyStatus: '',
        currentFoodMain: '',
        changeReasons: [],
      }),
      { ...options, quotePayable: null },
    )

    expect(issues).toContain('请选择顾客')
    expect(issues).toContain('请选择狗狗')
    expect(issues).toContain('请选择健康管理方向')
    expect(issues).toContain('请先回答狗狗是否对部分食物过敏')
    expect(issues).toContain('请选择现在主要喂什么')
    expect(issues).toContain('请选择定制原因')
    expect(issues).toContain('请先获取服务端报价')
  })

  it('份数留空（null）时缺项清单返回选择定制份数并定位到 sec-quantity，且不误报缺少报价', () => {
    const checklist = collectAssistedOrderChecklist(
      makeForm({ recipeQuantity: null }),
      { ...options, quotePayable: null },
    )
    expect(checklist).toEqual([
      {
        field: 'recipeQuantity',
        label: '选择定制份数',
        sectionId: 'sec-quantity',
      },
    ])
    expect(
      collectAssistedOrderIssues(makeForm({ recipeQuantity: null }), {
        ...options,
        quotePayable: null,
      }),
    ).toContain('请选择定制份数')
  })

  it('缺项清单为每类必填项返回精准 sectionId 供点击跳转定位', () => {
    const checklist = collectAssistedOrderChecklist(
      makeForm({
        customerId: '',
        dogId: '',
        recipeQuantity: 2,
        targetGoal: '',
        requestedProteinCodes: ['CHICKEN'],
        allergyStatus: '',
        currentFoodMain: '',
        changeReasons: [],
        payment: {
          collected: true,
          channel: 'OFFLINE_WECHAT',
          amount: 800,
          externalRef: '',
          overrideReason: '',
        },
      }),
      { maxQuantity: 5, proteinMode: 'SELF', quotePayable: 900 },
    )

    expect(checklist).toEqual([
      { field: 'customerId', label: '选择顾客', sectionId: 'sec-identity' },
      { field: 'dogId', label: '选择狗狗', sectionId: 'sec-identity' },
      { field: 'targetGoal', label: '健康管理方向', sectionId: 'sec-goal' },
      {
        field: 'requestedProteinCodes',
        label: '选满 2 种主蛋白',
        sectionId: 'sec-protein',
      },
      { field: 'allergyStatus', label: '是否对食物过敏', sectionId: 'sec-allergy' },
      {
        field: 'currentFoodMain',
        label: '现在主要喂什么',
        sectionId: 'sec-current-food',
      },
      { field: 'changeReasons', label: '定制原因', sectionId: 'sec-reasons' },
      { field: 'overrideReason', label: '实收差异原因', sectionId: 'sec-payment' },
    ])
  })

  it('份数必须落在 1–当前上限', () => {
    expect(
      collectAssistedOrderIssues(makeForm({ recipeQuantity: 6 }), options),
    ).toContain('份数必须是 1~5 的整数')
    expect(
      collectAssistedOrderIssues(makeForm({ recipeQuantity: 0 }), options),
    ).toContain('份数必须是 1~5 的整数')
    expect(
      collectAssistedOrderIssues(makeForm({ recipeQuantity: 2 }), {
        ...options,
        maxQuantity: 1,
      }),
    ).toContain('份数必须是 1~1 的整数')
  })

  it('自己选主蛋白时必须恰好等于份数且不重复', () => {
    expect(
      collectAssistedOrderIssues(
        makeForm({ requestedProteinCodes: ['CHICKEN'] }),
        { ...options, proteinMode: 'SELF' },
      ),
    ).toContain('请选择 2 种主蛋白，或改选“营养师配”')

    expect(
      collectAssistedOrderIssues(
        makeForm({ requestedProteinCodes: ['CHICKEN', 'CHICKEN'] }),
        { ...options, proteinMode: 'SELF' },
      ),
    ).toContain('主蛋白不能重复选择')

    expect(
      collectAssistedOrderIssues(
        makeForm({ requestedProteinCodes: ['CHICKEN', 'BEEF'] }),
        { ...options, proteinMode: 'SELF' },
      ),
    ).toEqual([])
  })

  it('有过敏必须写过敏食物；当前食物选其他必须补充说明', () => {
    const issues = collectAssistedOrderIssues(
      makeForm({
        allergyStatus: 'HAS_ALLERGY',
        allergyText: '',
        currentFoodMain: 'OTHER',
        currentFoodOther: '',
      }),
      options,
    )

    expect(issues).toContain('请补充过敏食物')
    expect(issues).toContain('请补充现在主要喂什么的说明')
  })
})

describe('提交载荷', () => {
  it('拼装后端 assisted DTO，不夹带页面自算金额', () => {
    const payload = buildAssistedOrderPayload(
      makeForm({
        allergyStatus: 'HAS_ALLERGY',
        allergyText: ' 鸡肉、牛肉 ',
        currentFoodMain: 'OTHER',
        currentFoodOther: ' 自制鲜食 ',
        changeReasons: ['HEALTHIER', 'PICKY'],
        stomachConditions: ['SOFT'],
        additionalNotes: ' 最近换粮 ',
        payment: {
          collected: true,
          channel: 'OFFLINE_ALIPAY',
          amount: 880,
          externalRef: ' 20261021001 ',
          overrideReason: ' 老客户抹零 ',
        },
      }),
      { proteinMode: 'DIETITIAN', quotePayable: 900 },
    )

    expect(payload).toMatchObject({
      customerId: 'customer-1',
      dogId: 'dog-1',
      targetGoal: 'LOSE_WEIGHT',
      recipeQuantity: 2,
      requestedProteinCodes: [],
      allergies: [],
      allergyText: '鸡肉、牛肉',
      allergyStatus: 'HAS_ALLERGY',
      currentFoodMain: 'OTHER',
      currentFoodOther: '自制鲜食',
      changeReasons: ['HEALTHIER', 'PICKY'],
      stomachConditions: ['SOFT'],
      additionalNotes: '最近换粮',
      payment: {
        collected: true,
        channel: 'OFFLINE_ALIPAY',
        amount: 880,
        externalRef: '20261021001',
        overrideReason: '老客户抹零',
      },
    })
    expect(payload).not.toHaveProperty('unitAmount')
    expect(payload).not.toHaveProperty('payableAmount')
  })

  it('营养师配时不传主蛋白；没有过敏时清空过敏文本', () => {
    const payload = buildAssistedOrderPayload(
      makeForm({
        requestedProteinCodes: ['CHICKEN', 'BEEF'],
        allergyStatus: 'NO_ALLERGY',
        allergyText: '不该被提交',
        currentFoodMain: 'DRY',
        currentFoodOther: '不该被提交',
      }),
      { proteinMode: 'DIETITIAN', quotePayable: 900 },
    )

    expect(payload.requestedProteinCodes).toEqual([])
    expect(payload.allergyText).toBeNull()
    expect(payload.currentFoodOther).toBeNull()
  })

  it('实收等于应付时清掉差异原因（与后端落库口径一致）', () => {
    const payload = buildAssistedOrderPayload(
      makeForm({
        payment: {
          collected: true,
          channel: 'OFFLINE_WECHAT',
          amount: 900,
          externalRef: '',
          overrideReason: '填了也不算',
        },
      }),
      { proteinMode: 'DIETITIAN', quotePayable: 900 },
    )

    expect(payload.payment.overrideReason).toBeNull()
  })

  it('未收款提交只传 { collected: false }，不附带假渠道/实收/差异原因', () => {
    const payload = buildAssistedOrderPayload(
      makeForm({
        recipeQuantity: 1,
        payment: {
          collected: false,
          isGift: false,
          channel: 'OFFLINE_WECHAT',
          amount: 100,
          externalRef: 'dirty-ref',
          overrideReason: 'dirty-reason',
        },
      }),
      { proteinMode: 'DIETITIAN', quotePayable: 299 },
    )

    expect(payload.payment).toEqual({ collected: false })
  })

  it('份数为空（null）时拼载荷直接拦截', () => {
    expect(() =>
      buildAssistedOrderPayload(makeForm({ recipeQuantity: null }), {
        proteinMode: 'DIETITIAN',
        quotePayable: 299,
      }),
    ).toThrow('请选择定制份数')
  })
})

describe('档案过敏合并与主蛋白过敏预警', () => {
  it('extractArchiveAllergies 排除 RULED_OUT，合并结构化记录与手填过敏食物并大小写去重', () => {
    const result = extractArchiveAllergies({
      allergies: [
        { allergen: '鸡肉', certainty: 'CONFIRMED' },
        { allergen: '玉米', certainty: 'RULED_OUT' },
        { allergen: 'Beef', certainty: 'SUSPECTED' },
      ],
      dog: {
        allergyFoods: 'beef、羊肉，鸡肉',
        allergyRecords: [
          { allergen: '鸡蛋', certainty: 'TO_VERIFY' },
          { allergen: '鸭肉', certainty: 'RULED_OUT' },
        ],
      },
    })

    expect(result).toEqual(['鸡肉', 'Beef', '鸡蛋', '羊肉'])
  })

  it('mergeAllergyPrefill：档案有过敏时，哪怕首次下单或上次选没有过敏，也优先带出档案过敏', () => {
    expect(mergeAllergyPrefill(['鸡肉', '牛肉'], null)).toEqual({
      allergyStatus: 'HAS_ALLERGY',
      allergyText: '鸡肉、牛肉',
      source: 'ARCHIVE',
    })

    expect(
      mergeAllergyPrefill(['鸡肉'], {
        allergyStatus: 'NO_ALLERGY',
        allergyText: '',
      }),
    ).toEqual({
      allergyStatus: 'HAS_ALLERGY',
      allergyText: '鸡肉',
      source: 'ARCHIVE',
    })

    expect(
      mergeAllergyPrefill(['鸡肉'], {
        allergyStatus: 'HAS_ALLERGY',
        allergyText: '鸡肉、牛肉',
      }),
    ).toEqual({
      allergyStatus: 'HAS_ALLERGY',
      allergyText: '鸡肉、牛肉',
      source: 'ARCHIVE_AND_LAST_ORDER',
    })
  })

  it('mergeAllergyPrefill：档案无过敏时沿用上次答卷', () => {
    expect(
      mergeAllergyPrefill([], {
        allergyStatus: 'NO_ALLERGY',
        allergyText: '',
      }),
    ).toEqual({
      allergyStatus: 'NO_ALLERGY',
      allergyText: '',
      source: 'LAST_ORDER',
    })

    expect(
      mergeAllergyPrefill([], {
        allergyStatus: 'HAS_ALLERGY',
        allergyText: '羊肉',
      }),
    ).toEqual({
      allergyStatus: 'HAS_ALLERGY',
      allergyText: '羊肉',
      source: 'LAST_ORDER',
    })

    expect(mergeAllergyPrefill([], null)).toEqual({
      allergyStatus: '',
      allergyText: '',
      source: 'NONE',
    })
  })

  it('isProteinAllergic 精准识别鸡/火鸡/牛/猪/鸭/兔，不把火鸡或鸡蛋误判成鸡肉', () => {
    expect(isProteinAllergic('CHICKEN', ['鸡肉'])).toBe(true)
    expect(isProteinAllergic('CHICKEN', ['鸡'])).toBe(true)
    expect(isProteinAllergic('CHICKEN', ['火鸡'])).toBe(false)
    expect(isProteinAllergic('CHICKEN', ['火鸡肉', '鸡蛋'])).toBe(false)
    expect(isProteinAllergic('TURKEY', ['火鸡肉'])).toBe(true)
    expect(isProteinAllergic('TURKEY', ['鸡肉'])).toBe(false)
    expect(isProteinAllergic('BEEF', ['牛肉'])).toBe(true)
    expect(isProteinAllergic('BEEF', ['牛奶'])).toBe(false)
    expect(isProteinAllergic('DUCK', ['鸭肉'])).toBe(true)
    expect(isProteinAllergic('DUCK', ['鸭蛋'])).toBe(false)
    expect(isProteinAllergic('PORK', ['猪里脊'])).toBe(true)
    expect(isProteinAllergic('RABBIT', ['兔肉'])).toBe(true)

    expect(
      findConflictingProteinCodes(['CHICKEN', 'PORK', 'BEEF'], ['鸡肉', '牛肉']),
    ).toEqual(['CHICKEN', 'BEEF'])
  })

  it('extractLatestMedicalAvoidHint 从最近就诊医嘱提取忌口提醒与建议过敏文本', () => {
    expect(
      extractLatestMedicalAvoidHint({
        recentVisits: [
          {
            date: '2026-11-12',
            treatment: '不吃牛羊鸡肉和鸡蛋，多吃兔、猪里脊、鱼肉',
          },
        ],
      }),
    ).toEqual({
      date: '2026-11-12',
      treatment: '不吃牛羊鸡肉和鸡蛋，多吃兔、猪里脊、鱼肉',
      suggestedAllergyText: '牛肉、羊肉、鸡肉、鸡蛋',
    })

    expect(
      extractLatestMedicalAvoidHint({
        recentVisits: [
          { date: '2026-11-12', treatment: '按时吃药，一周后复查' },
        ],
      }),
    ).toBeNull()
  })
})

describe('线下收款渠道', () => {
  it('只有线下微信/支付宝/其他，不提供线上支付渠道', () => {
    expect(ASSISTED_PAYMENT_CHANNELS.map((item) => item.value)).toEqual([
      'OFFLINE_WECHAT',
      'OFFLINE_ALIPAY',
      'OTHER',
    ])
    expect(ASSISTED_PAYMENT_CHANNELS.map((item) => item.label)).toEqual([
      '线下微信',
      '线下支付宝',
      '其他（现金等）',
    ])
  })

  it('代客目标只有减重/维持/增重三个 code', () => {
    expect([...ASSISTED_TARGET_GOAL_CODES]).toEqual([
      'LOSE_WEIGHT',
      'MAINTAIN',
      'GAIN_WEIGHT',
    ])
    expect([...ASSISTED_TARGET_GOAL_CODES]).not.toContain('HEALTH_SUPPORT')
  })

  it('主蛋白选项与小程序一致（六种，不含鱼）', () => {
    expect(PROTEIN_OPTIONS.map((item) => item.code)).toEqual([
      'CHICKEN',
      'DUCK',
      'PORK',
      'BEEF',
      'TURKEY',
      'RABBIT',
    ])
    expect(PROTEIN_OPTIONS.map((item) => item.code)).not.toContain('FISH')
  })
})

describe('顾客 + 狗狗合并结果（2026-10-21）', () => {
  const items: AssistedCustomerDogSearchItem[] = [
    {
      id: 'customer-1',
      name: '王女士',
      phone: '13800138000',
      role: 'CUSTOMER',
      isInternal: false,
      dogs: [
        {
          id: 'dog-1',
          name: 'Seven',
          breedName: '柯基',
          birthday: '2023-01-01',
          ageText: null,
          currentWeightKg: 11.2,
        },
        {
          id: 'dog-2',
          name: '面包',
          breedName: null,
          birthday: null,
          ageText: null,
          currentWeightKg: null,
        },
      ],
    },
    {
      id: 'admin-1',
      name: '内部测试号',
      phone: null,
      role: 'ADMIN',
      isInternal: true,
      dogs: [],
    },
  ]

  it('★ 每个顾客的狗狗全部保留，不能只留关键词命中的那只', () => {
    const cards = buildCustomerDogCards(items)

    expect(cards).toHaveLength(2)
    expect(cards[0]!.dogs.map((dog) => dog.name)).toEqual(['Seven', '面包'])
    expect(cards[0]!.dogs[0]).toMatchObject({
      id: 'dog-1',
      name: 'Seven',
      breedName: '柯基',
      weightText: '11.2 kg',
    })
  })

  it('★ 补齐空姓名/空品种/年龄体重占位，不把空值丢给模板', () => {
    const cards = buildCustomerDogCards([
      {
        id: 'c2',
        name: null,
        phone: null,
        role: '',
        isInternal: false,
        dogs: [
          {
            id: 'd9',
            name: '',
            breedName: null,
            birthday: null,
            ageText: null,
            currentWeightKg: null,
          },
        ],
      },
    ])

    expect(cards[0]).toMatchObject({
      name: '未命名顾客',
      role: 'CUSTOMER',
      isInternal: false,
    })
    expect(cards[0]!.dogs[0]).toMatchObject({
      name: '未命名狗狗',
      breedName: null,
      ageText: '年龄未填',
      weightText: '体重未填',
    })
  })

  it('★ 后端给了 ageText 就直接用；没给才按生日算', () => {
    const cards = buildCustomerDogCards([
      {
        ...items[0]!,
        dogs: [
          {
            id: 'dog-1',
            name: 'Seven',
            breedName: '柯基',
            birthday: '2023-01-01',
            ageText: '3岁2个月',
            currentWeightKg: 11.2,
          },
        ],
      },
    ])

    expect(cards[0]!.dogs[0]!.ageText).toBe('3岁2个月')
    expect(formatDogAge('')).toBe('年龄未填')
    expect(formatDogAge('2023-01-01')).toMatch(/岁|个月|天/)
    expect(formatDogWeight(0)).toBe('体重未填')
  })

  it('★ 内部账号由 isInternal / role 判定，普通顾客不会被误标', () => {
    const cards = buildCustomerDogCards(items)

    expect(cards[0]!.isInternal).toBe(false)
    expect(cards[1]!.isInternal).toBe(true)
    expect(isInternalCustomer({ role: 'STAFF' })).toBe(true)
    expect(isInternalCustomer({ role: 'ADMIN', isInternal: false })).toBe(false)
    expect(isInternalCustomer({ role: 'CUSTOMER' })).toBe(false)
    expect(isInternalCustomer({ role: '' })).toBe(false)
  })

  it('★ 只有内部账号的卡片需要二次确认', () => {
    const cards = buildCustomerDogCards(items)

    expect(requiresInternalConfirmation(cards[0]!)).toBe(false)
    expect(requiresInternalConfirmation(cards[1]!)).toBe(true)
    expect(requiresInternalConfirmation({})).toBe(false)
  })
})

describe('已选身份卡', () => {
  it('★ 同时带出顾客姓名/手机号与狗狗品种/年龄/体重', () => {
    const identity = buildSelectedIdentity(
      {
        id: 'customer-1',
        name: '王女士',
        phone: '13800138000',
        role: 'CUSTOMER',
        isInternal: false,
      },
      {
        id: 'dog-1',
        name: 'Seven',
        breedName: '柯基',
        ageText: '3岁',
        weightText: '11.2 kg',
      },
    )

    expect(identity).toMatchObject({
      customerId: 'customer-1',
      customerName: '王女士',
      customerPhone: '13800138000',
      isInternal: false,
      dogId: 'dog-1',
      dogName: 'Seven',
      dogBreedName: '柯基',
      dogAgeText: '3岁',
      dogWeightText: '11.2 kg',
    })
  })

  it('★ 内部账号保留标记，供身份卡显示警示', () => {
    const identity = buildSelectedIdentity(
      { id: 'admin-1', name: '老板测试号', phone: null, role: 'ADMIN' },
      null,
    )

    expect(identity.isInternal).toBe(true)
    expect(identity.customerPhone).toBe('未填写手机号')
    expect(identity.dogId).toBeNull()
    expect(identity.dogName).toBe('')
  })
})

/**
 * 赠送单（2026-10-30）
 *
 * ## 背景（线上真实卡点）
 *
 * 老板要给老客户下一张「赠送定制食谱单」，但页面上没有「赠送」这个选项：
 * 只能把实收改成 0，再手写一段「实收差异原因」，收款方式还得选一个
 * 「线下微信」—— 等于给一笔不存在的钱登记了渠道。
 *
 * 赠送是常规动作（老客户回馈 / 售后补偿 / 朋友人情），所以它必须是一个
 * **显式结算方式**：金额固定 0、不记渠道、原因必填。
 */
function makeGiftForm(
  overrides: Partial<AssistedOrderFormState> = {},
): AssistedOrderFormState {
  return makeForm({
    ...overrides,
    payment: {
      collected: true,
      isGift: true,
      giftReason: 'REPEAT_CUSTOMER',
      giftNote: '',
      channel: 'OFFLINE_WECHAT',
      // 故意留一个非 0 金额：赠送单的载荷不能把它带过去
      amount: 900,
      externalRef: '',
      overrideReason: '',
      ...(overrides.payment ?? {}),
    },
  })
}

describe('赠送单 · 原因', () => {
  it('★ 原因必选，且只能是四个 code', () => {
    expect(getGiftValidationError({ giftReason: '', giftNote: '' })).toBe(
      '请选择赠送原因',
    )
    expect(
      getGiftValidationError({ giftReason: '瞎填', giftNote: '说明' }),
    ).toBe('请选择赠送原因')
  })

  it('★ 选「其他」必须补说明', () => {
    expect(
      getGiftValidationError({ giftReason: 'OTHER', giftNote: '   ' }),
    ).toBe('赠送原因选「其他」时必须补充说明')
    expect(
      getGiftValidationError({ giftReason: 'OTHER', giftNote: '朋友家狗试吃' }),
    ).toBeNull()
  })

  it('★ 其余三个原因不需要说明', () => {
    for (const reason of [
      'REPEAT_CUSTOMER',
      'AFTERSALE_COMPENSATION',
      'FRIEND_SERVICE',
    ]) {
      expect(getGiftValidationError({ giftReason: reason, giftNote: '' })).toBeNull()
    }
  })

  it('★ 四个中文文案齐全（页面选择器直接渲染）', () => {
    expect(ASSISTED_GIFT_REASON_OPTIONS.map((item) => item.label)).toEqual([
      '老客户回馈',
      '售后补偿',
      '朋友人情',
      '其他',
    ])
    expect(getGiftReasonLabel('REPEAT_CUSTOMER')).toBe('老客户回馈')
    expect(getGiftReasonLabel('AFTERSALE_COMPENSATION')).toBe('售后补偿')
    expect(getGiftReasonLabel('FRIEND_SERVICE')).toBe('朋友人情')
    expect(getGiftReasonLabel(null)).toBe('未填写原因')
  })
})

describe('赠送单 · 校验与载荷', () => {
  it('★ 赠送单不再要求「实收与报价一致」', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 900,
        payableAmount: 299,
        overrideReason: '',
        isGift: true,
        giftReason: 'REPEAT_CUSTOMER',
      }),
    ).toBeNull()
  })

  it('★ 赠送单缺原因仍然挡住提交', () => {
    expect(
      getPaymentValidationError({
        collected: true,
        amount: 0,
        payableAmount: 299,
        overrideReason: '',
        isGift: true,
        giftReason: '',
      }),
    ).toBe('请选择赠送原因')
  })

  it('★ 载荷：金额固定 0，不带渠道/流水号/差异原因', () => {
    const payload = buildAssistedOrderPayload(makeGiftForm(), {
      proteinMode: 'DIETITIAN',
      quotePayable: 299,
    })

    expect(payload.payment).toEqual({
      collected: true,
      isGift: true,
      giftReason: 'REPEAT_CUSTOMER',
      giftNote: null,
      amount: 0,
    })
    expect(payload.payment).not.toHaveProperty('channel')
    expect(payload.payment).not.toHaveProperty('overrideReason')
    expect(payload.payment).not.toHaveProperty('externalRef')
  })

  it('★ 载荷：需求问卷与正常单完全一致（不能因为是赠送就少字段）', () => {
    const normal = buildAssistedOrderPayload(makeForm(), {
      proteinMode: 'DIETITIAN',
      quotePayable: 900,
    })
    const gift = buildAssistedOrderPayload(makeGiftForm(), {
      proteinMode: 'DIETITIAN',
      quotePayable: 299,
    })

    const { payment: normalPayment, ...normalRest } = normal
    const { payment: giftPayment, ...giftRest } = gift
    expect(normalPayment).not.toEqual(giftPayment)
    expect(giftRest).toEqual(normalRest)
  })

  it('★ 载荷：赠送原因统一成大写 code，说明去空格', () => {
    const payload = buildAssistedOrderPayload(
      makeGiftForm({
        payment: {
          collected: true,
          isGift: true,
          giftReason: 'other',
          giftNote: '  朋友家狗狗试吃  ',
          channel: 'OFFLINE_WECHAT',
          amount: 900,
          externalRef: '',
          overrideReason: '',
        },
      } as any),
      { proteinMode: 'DIETITIAN', quotePayable: 299 },
    )

    expect(payload.payment.giftReason).toBe('OTHER')
    expect(payload.payment.giftNote).toBe('朋友家狗狗试吃')
  })

  it('★ 赠送单缺原因时拼载荷直接抛错（不让脏数据出门）', () => {
    expect(() =>
      buildAssistedOrderPayload(
        makeGiftForm({
          payment: {
            collected: true,
            isGift: true,
            giftReason: '',
            giftNote: '',
            channel: 'OFFLINE_WECHAT',
            amount: 0,
            externalRef: '',
            overrideReason: '',
          },
        }),
        { proteinMode: 'DIETITIAN', quotePayable: 299 },
      ),
    ).toThrow('请选择赠送原因')
  })

  it('★ 正常单不会被误标成赠送', () => {
    const payload = buildAssistedOrderPayload(makeForm(), {
      proteinMode: 'DIETITIAN',
      quotePayable: 900,
    })
    expect(payload.payment.isGift ?? false).toBe(false)
    expect(payload.payment.amount).toBe(900)
  })

  it('★ 提交前汇总校验能直接给出赠送原因的问题', () => {
    const issues = collectAssistedOrderIssues(makeGiftForm(), {
      maxQuantity: 5,
      proteinMode: 'DIETITIAN',
      quotePayable: 299,
    })
    expect(issues).toEqual([])
  })
})

describe('切狗收款重置与档案保存双向同步', () => {
  it('★ 切狗时重置实收金额、改价原因和流水号，防止上一只狗的改价带到下一只狗', () => {
    const form = makeForm({
      payment: {
        collected: true,
        isGift: false,
        giftReason: '',
        giftNote: '',
        channel: 'OFFLINE_WECHAT',
        amount: 500,
        externalRef: 'wx-dog-a',
        overrideReason: '老客户优惠',
      },
    })

    resetPaymentOnDogChange(form.payment)

    expect(form.payment.amount).toBeNull()
    expect(form.payment.overrideReason).toBe('')
    expect(form.payment.externalRef).toBe('')
    // 默认收款开关与线下渠道可保留给下一单继续用
    expect(form.payment.collected).toBe(true)
    expect(form.payment.channel).toBe('OFFLINE_WECHAT')
  })

  it('★ 右侧档案清空过敏食物时，左侧仅含原档案带入项的也要同步清空并归位来源', () => {
    const res = syncAllergyAfterArchiveSave(
      { allergyStatus: 'HAS_ALLERGY', allergyText: '鸡肉、牛肉' },
      ['鸡肉', '牛肉'],
      [],
      null,
    )

    expect(res).toEqual({
      allergyStatus: '',
      allergyText: '',
      source: 'NONE',
    })
  })

  it('★ 右侧档案删掉某一项过敏（鸡肉、牛肉 → 鸡肉）时，保留员工在左侧另外手填的项（羊肉）并更新来源', () => {
    const res = syncAllergyAfterArchiveSave(
      { allergyStatus: 'HAS_ALLERGY', allergyText: '鸡肉、牛肉、羊肉' },
      ['鸡肉', '牛肉'],
      ['鸡肉'],
      { allergyStatus: 'NO_ALLERGY', allergyText: '' },
    )

    expect(res).toEqual({
      allergyStatus: 'HAS_ALLERGY',
      allergyText: '鸡肉、羊肉',
      source: 'ARCHIVE_AND_LAST_ORDER',
    })
  })

  it('★ 右侧档案清空后若上次订单曾填「不过敏」，回退成上次订单态', () => {
    const res = syncAllergyAfterArchiveSave(
      { allergyStatus: 'HAS_ALLERGY', allergyText: '鸡肉' },
      ['鸡肉'],
      [],
      { allergyStatus: 'NO_ALLERGY', allergyText: '' },
    )

    expect(res).toEqual({
      allergyStatus: 'NO_ALLERGY',
      allergyText: '',
      source: 'LAST_ORDER',
    })
  })
})
