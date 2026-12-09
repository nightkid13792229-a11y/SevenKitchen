import { describe, expect, it } from 'vitest'
import { DOG_PROFILE_CREATE_STEPS } from '../constants/dog-profile'
import {
  buildDogCreatePayload,
  buildDogEditPayload,
  canAdvanceCreateStep,
  getDogHealthValidationError,
  getCreateStepAvailability,
  getDogCreateLegacyRedirectRoute,
  getNextCreateStep,
  getRecommendationDirtyFields,
  resolveDogProfileEntryRoute,
  shouldAutoPreviewRecommendation,
} from './dog-profile-form'

const MIXED_BREED_VIRTUAL_ID = '00000000-0000-0000-0000-000000000000'

describe('dog-profile-form', () => {
  it('marks recommendation as dirty when weight changes', () => {
    expect(
      getRecommendationDirtyFields(
        { currentWeightKg: '10.0', activityLevel: 'NORMAL' },
        { currentWeightKg: '11.0', activityLevel: 'NORMAL' },
      ),
    ).toEqual(['currentWeightKg'])
  })

  it('tracks life stage and size class in recommendation dirty fields', () => {
    expect(
      getRecommendationDirtyFields(
        { lifeStageOverride: 'NONE', sizeClassOverride: null },
        { lifeStageOverride: 'ADULT', sizeClassOverride: 'MEDIUM' },
      ),
    ).toEqual(['lifeStageOverride', 'sizeClassOverride'])
  })

  it('routes existing dogs through the overview page', () => {
    expect(resolveDogProfileEntryRoute('dog-1')).toBe(
      '/pages/dog-profile-overview/index?dogId=dog-1',
    )
  })

  it('routes create entry to the dog create page', () => {
    expect(resolveDogProfileEntryRoute()).toBe('/pages/dog-create/index')
  })

  it('redirects legacy dog-create edit links to the overview page', () => {
    expect(getDogCreateLegacyRedirectRoute('dog-1')).toBe(
      '/pages/dog-profile-overview/index?dogId=dog-1',
    )
  })

  it('does not redirect normal dog-create links', () => {
    expect(getDogCreateLegacyRedirectRoute()).toBe('')
  })

  it('unlocks recommendation after feeding fields are complete', () => {
    const availability = getCreateStepAvailability({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      currentWeightKg: '11.0',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      mealsPerDay: '2',
      treatLevel: 'LOW',
      // 性别与绝育自 2026-09-27 起为必填，夹具需补齐
      gender: 'MALE',
      isNeutered: false,
    })

    expect(availability.basic).toBe(true)
    expect(availability.recommendation).toBe(true)
  })

  it('keeps the basic step locked when weight input is not a valid number', () => {
    const availability = getCreateStepAvailability({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      currentWeightKg: 'abc',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      mealsPerDay: '2',
      treatLevel: 'LOW',
      // 性别与绝育自 2026-09-27 起为必填，夹具需补齐
      gender: 'MALE',
      isNeutered: false,
    })

    expect(availability.basic).toBe(false)
    expect(canAdvanceCreateStep('basic', availability)).toBe(false)
  })

  it('advances feeding straight to the result page (建档不含健康信息步骤)', () => {
    // 2026-09-27 老板决定：健康信息不属于建档流程，`health` 步骤已整步删除。
    expect([...DOG_PROFILE_CREATE_STEPS]).toEqual(['basic', 'feeding', 'recommendation'])
    expect(getNextCreateStep('feeding')).toBe('recommendation')
  })

  it('keeps recommendation as the final create step', () => {
    expect(getNextCreateStep('recommendation')).toBe('recommendation')
  })

  it('建档流程里不再有任何健康信息步骤', () => {
    expect(DOG_PROFILE_CREATE_STEPS as readonly string[]).not.toContain('health')
  })

  it('allows recommendation to complete when create prerequisites are complete even without preview state', () => {
    expect(
      canAdvanceCreateStep(
        'recommendation',
        getCreateStepAvailability({
          name: '七七',
          breedId: '550e8400-e29b-41d4-a716-446655440000',
          birthday: '2021-01-01',
          currentWeightKg: '11.0',
          bcsScore: 5,
          activityLevel: 'NORMAL',
          mealsPerDay: '2',
          treatInputMode: 'ESTIMATE_LEVEL',
          treatLevel: 'LOW',
          // 性别与绝育自 2026-09-27 起为必填，夹具需补齐
          gender: 'MALE',
          isNeutered: false,
        }),
      ),
    ).toBe(true)
  })

  it('auto previews when calculation-related fields change', () => {
    expect(shouldAutoPreviewRecommendation(['currentWeightKg'])).toBe(true)
  })

  it('does not auto preview for non-calculation dirty fields', () => {
    expect(shouldAutoPreviewRecommendation(['allergyFoods'])).toBe(false)
  })

  it('keeps recommendation locked for mixed breed without size class override', () => {
    expect(
      getCreateStepAvailability({
        name: '七七',
        breedId: MIXED_BREED_VIRTUAL_ID,
        birthday: '2021-01-01',
        currentWeightKg: '11.0',
        activityLevel: 'NORMAL',
        sizeClassOverride: null,
      }).recommendation,
    ).toBe(false)
  })

  it('keeps recommendation locked for exact kcal mode without manual kcal', () => {
    expect(
      getCreateStepAvailability({
        name: '七七',
        breedId: '550e8400-e29b-41d4-a716-446655440000',
        birthday: '2021-01-01',
        currentWeightKg: '11.0',
        activityLevel: 'NORMAL',
        treatInputMode: 'EXACT_KCAL',
        manualTreatKcal: '',
      }).recommendation,
    ).toBe(false)
  })

  it('keeps recommendation locked for exact kcal mode with non-numeric manual treat kcal', () => {
    expect(
      getCreateStepAvailability({
        name: '七七',
        breedId: '550e8400-e29b-41d4-a716-446655440000',
        birthday: '2021-01-01',
        currentWeightKg: '11.0',
        activityLevel: 'NORMAL',
        treatInputMode: 'EXACT_KCAL',
        manualTreatKcal: 'abc',
      }).recommendation,
    ).toBe(false)
  })

  it('builds create payload with normalized birthday, fallback treat mode, and nulled optional text fields', () => {
    const payload = buildDogCreatePayload({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      gender: 'MALE',
      isNeutered: false,
      currentWeightKg: '11',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      lifeStageOverride: 'NONE',
      sizeClassOverride: null,
      mealsPerDay: '',
      treatInputMode: '',
      treatLevel: 'LOW',
      manualTreatKcal: '',
      customBreedName: '   ',
      allergyFoods: '',
      pickyFoods: '   ',
    })

    expect(payload.birthday).toBe('2021-01-01T00:00:00.000Z')
    expect(payload.currentWeightKg).toBe(11)
    expect(payload.isNeutered).toBe(false)
    expect(payload.mealsPerDay).toBe(2)
    expect(payload.treatInputMode).toBe('ESTIMATE_LEVEL')
    expect(payload.customBreedName).toBeNull()
    expect(payload.allergyFoods).toBeNull()
    expect(payload.pickyFoods).toBeNull()
    expect(payload.manualTreatKcal).toBeUndefined()
  })

  it('builds create payload with parsed manual treat kcal in exact mode', () => {
    const payload = buildDogCreatePayload({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      gender: 'MALE',
      isNeutered: false,
      currentWeightKg: '11',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      lifeStageOverride: 'NONE',
      sizeClassOverride: null,
      mealsPerDay: '3',
      treatInputMode: 'EXACT_KCAL',
      treatLevel: 'LOW',
      manualTreatKcal: '123.4',
      allergyFoods: '',
      pickyFoods: '',
    })

    expect(payload.treatInputMode).toBe('EXACT_KCAL')
    expect(payload.manualTreatKcal).toBe(123.4)
  })

  it('normalizes and filters create-flow health records before submit', () => {
    const payload = buildDogCreatePayload({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      gender: 'MALE',
      isNeutered: false,
      currentWeightKg: '11',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      lifeStageOverride: 'NONE',
      sizeClassOverride: null,
      mealsPerDay: '2',
      treatInputMode: 'ESTIMATE_LEVEL',
      treatLevel: 'LOW',
      manualTreatKcal: '',
      medicalRecords: [
        {
          chiefComplaint: ' 胃炎 ',
          visitDate: '2026-04-07',
          diagnosis: ' 轻度胃炎 ',
          notes: ' 需要复查 ',
          attachments: [' https://cdn.test/medical/a.png '],
        },
        {
          chiefComplaint: '',
          visitDate: '',
          diagnosis: '',
          notes: '',
          attachments: [],
        },
      ],
      checkupRecords: [
        {
          checkupType: ' 年度体检 ',
          checkupDate: '2026-04-08',
          notes: ' 状态稳定 ',
          attachments: ['https://cdn.test/checkup/a.pdf'],
        },
      ],
      allergyRecords: [
        {
          allergen: ' 鸡肉 ',
          notes: ' 软便 ',
          attachments: ['https://cdn.test/allergy/a.pdf'],
        },
      ],
      pickyFoods: ' 西兰花 ',
    })

    expect(payload.medicalRecords).toEqual([
      {
        chiefComplaint: '胃炎',
        visitDate: '2026-04-07',
        diagnosis: '轻度胃炎',
        notes: '需要复查',
        attachments: ['https://cdn.test/medical/a.png'],
      },
    ])
    expect(payload.checkupRecords).toEqual([
      {
        checkupType: '年度体检',
        checkupDate: '2026-04-08',
        notes: '状态稳定',
        attachments: ['https://cdn.test/checkup/a.pdf'],
      },
    ])
    expect(payload.allergyRecords).toEqual([
      {
        allergen: '鸡肉',
        notes: '软便',
        attachments: ['https://cdn.test/allergy/a.pdf'],
      },
    ])
    expect(payload.pickyFoods).toBe('西兰花')
  })

  it('omits manual treat kcal in exact mode when the value is not numeric', () => {
    const payload = buildDogCreatePayload({
      name: '七七',
      breedId: '550e8400-e29b-41d4-a716-446655440000',
      birthday: '2021-01-01',
      gender: 'MALE',
      isNeutered: false,
      currentWeightKg: '11',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      lifeStageOverride: 'NONE',
      sizeClassOverride: null,
      mealsPerDay: '3',
      treatInputMode: 'EXACT_KCAL',
      treatLevel: 'LOW',
      manualTreatKcal: 'abc',
      allergyFoods: '',
      pickyFoods: '',
    })

    expect(payload.treatInputMode).toBe('EXACT_KCAL')
    expect(payload.manualTreatKcal).toBeUndefined()
  })

  it('builds a basic edit payload with inline-overview editable fields and without unrelated health fields', () => {
    const payload = buildDogEditPayload({
      name: '七七',
      breedId: 'breed-1',
      customBreedName: '',
      birthday: '2021-01-01',
      gender: 'FEMALE',
      isNeutered: true,
      sizeClassOverride: 'MEDIUM',
      currentWeightKg: '12.4',
      medicalRecords: [{ chiefComplaint: '胃炎' }],
    }, 'basic')

    expect(payload).toEqual({
      name: '七七',
      breedId: 'breed-1',
      customBreedName: null,
      birthday: '2021-01-01T00:00:00.000Z',
      currentWeightKg: 12.4,
      gender: 'FEMALE',
      isNeutered: true,
      sizeClassOverride: 'MEDIUM',
    })
  })

  it('builds a feeding edit payload with normalized values and cleared manual treat kcal outside exact mode', () => {
    const payload = buildDogEditPayload({
      currentWeightKg: '11',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      mealsPerDay: '',
      sizeClassOverride: 'MEDIUM',
      treatInputMode: '',
      treatLevel: 'LOW',
      manualTreatKcal: '88.5',
      allergyFoods: '鸡肉',
    }, 'feeding')

    expect(payload).toEqual({
      bcsScore: 5,
      activityLevel: 'NORMAL',
      mealsPerDay: 2,
      sizeClassOverride: 'MEDIUM',
      treatInputMode: 'ESTIMATE_LEVEL',
      treatLevel: 'LOW',
      manualTreatKcal: null,
    })
  })

  it('builds a health edit payload with the real page contract and drops blank draft rows', () => {
    const payload = buildDogEditPayload({
      medicalRecords: [
        {
          chiefComplaint: ' 胃炎 ',
          visitDate: '2024-05-01',
          diagnosis: ' 肠胃炎 ',
          notes: ' 复诊 ',
          attachments: ['a'],
        },
        {
          chiefComplaint: '',
          visitDate: '',
          diagnosis: '',
          notes: '',
          attachments: [],
        },
      ],
      checkupRecords: [
        {
          checkupType: '年度体检',
          checkupDate: '2025-01-01',
          notes: ' 正常 ',
          attachments: ['b'],
        },
        {
          checkupType: '',
          checkupDate: '',
          notes: '',
          attachments: [],
        },
      ],
      allergyRecords: [
        {
          allergen: ' 鸡肉 ',
          notes: ' 确认过敏 ',
          attachments: ['c'],
        },
        {
          allergen: '',
          notes: '',
          attachments: [],
        },
      ],
      allergyFoods: ' 牛肉 ',
      pickyFoods: '   ',
    }, 'health')

    expect(payload).toEqual({
      medicalRecords: [
        {
          chiefComplaint: '胃炎',
          visitDate: '2024-05-01',
          diagnosis: '肠胃炎',
          notes: '复诊',
          attachments: ['a'],
        },
      ],
      checkupRecords: [
        {
          checkupType: '年度体检',
          checkupDate: '2025-01-01',
          notes: '正常',
          attachments: ['b'],
        },
      ],
      allergyRecords: [
        {
          allergen: '鸡肉',
          notes: '确认过敏',
          attachments: ['c'],
        },
      ],
      allergyFoods: '牛肉',
      pickyFoods: null,
    })
  })

  it('reports validation errors for partially completed health rows', () => {
    expect(
      getDogHealthValidationError({
        medicalRecords: [{ chiefComplaint: '', visitDate: '2024-05-01', notes: '', attachments: [] }],
      }),
    ).toBe('请补充第 1 条病史记录的症状或疾病')

    expect(
      getDogHealthValidationError({
        checkupRecords: [{ checkupType: '年度体检', checkupDate: '', notes: '', attachments: [] }],
      }),
    ).toBe('请补充第 1 条体检记录的体检日期')

    expect(
      getDogHealthValidationError({
        allergyRecords: [{ allergen: '', notes: '疑似对鸡肉不耐受', attachments: [] }],
      }),
    ).toBe('请补充第 1 条过敏记录的过敏原')
  })

  it('includes current weight in the basic edit payload', () => {
    const payload = buildDogEditPayload({
      name: 'Seven',
      breedId: 'breed-1',
      customBreedName: '',
      birthday: '2023-04-06',
      gender: 'MALE',
      isNeutered: true,
      currentWeightKg: '6.7',
      sizeClassOverride: null,
    }, 'basic')

    expect(payload.currentWeightKg).toBe(6.7)
  })

  it('does not send current weight from the feeding edit payload anymore', () => {
    const payload = buildDogEditPayload({
      currentWeightKg: '6.7',
      bcsScore: 5,
      activityLevel: 'NORMAL',
      sizeClassOverride: null,
      mealsPerDay: '2',
      treatInputMode: 'ESTIMATE_LEVEL',
      treatLevel: 'LOW',
      manualTreatKcal: '',
    }, 'feeding')

    expect(payload).not.toHaveProperty('currentWeightKg')
    expect(payload.bcsScore).toBe(5)
  })

  it('preserves and clears lifeStageOverride and reproduction fields in basic edit payload, enforcing MAX_WEIGHT_KG and MALE guard', () => {
    const pregnancyPayload = buildDogEditPayload({
      name: '豆花',
      breedId: 'breed-1',
      birthday: '2022-01-01',
      gender: 'FEMALE',
      isNeutered: false,
      currentWeightKg: '12',
      lifeStageOverride: 'PREGNANCY',
      matingDate: '2026-10-01',
      expectedDueDate: '2026-12-03',
      deliveryDate: '',
      litterSize: '',
      sizeClassOverride: null,
    }, 'basic')

    expect(pregnancyPayload.lifeStageOverride).toBe('PREGNANCY')
    expect(pregnancyPayload.matingDate).toBe('2026-10-01T00:00:00.000Z')
    expect(pregnancyPayload.expectedDueDate).toBe('2026-12-03T00:00:00.000Z')
    expect(pregnancyPayload.deliveryDate).toBeNull()
    expect(pregnancyPayload.litterSize).toBeNull()

    const resetPayload = buildDogEditPayload({
      name: '豆花',
      breedId: 'breed-1',
      birthday: '2022-01-01',
      gender: 'MALE',
      isNeutered: false,
      currentWeightKg: '150',
      lifeStageOverride: 'LACTATION',
      matingDate: '2026-10-01',
      expectedDueDate: '2026-12-03',
      deliveryDate: '2026-11-15',
      litterSize: '4',
      sizeClassOverride: null,
    }, 'basic')

    expect(resetPayload.lifeStageOverride).toBe('NONE')
    expect(resetPayload.matingDate).toBeNull()
    expect(resetPayload.expectedDueDate).toBeNull()
    expect(resetPayload.deliveryDate).toBeNull()
    expect(resetPayload.litterSize).toBeNull()
    expect(resetPayload.currentWeightKg).toBeUndefined()
  })
})
