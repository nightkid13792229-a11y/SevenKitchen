import { describe, expect, it } from 'vitest'
import {
  calculateDogAgeText,
  buildDogOverviewBasicFacts,
  buildDogOverviewEnergySection,
  buildDogOverviewFeedingFacts,
  buildDogOverviewHealthFacts,
  hasDietReminderChanges,
  getBcsChoiceOptions,
  getFeedingImpactExplanation,
  resolveDogBreedLabel,
  resolveDogBreedName,
} from './dog-profile-overview'

describe('dog-profile-overview', () => {
  const now = new Date('2026-04-06T00:00:00.000Z')

  it('builds basic facts with size, age, life stage, weight, and neutered status', () => {
    const facts = buildDogOverviewBasicFacts(
      {
        birthday: '2023-04-06T00:00:00.000Z',
        currentWeightKg: 5,
        isNeutered: true,
      },
      {
        totalDer: 466.4,
        treatDeduction: 14,
        finalFoodKcal: 452.4,
        calcDetails: {
          weightKg: 5,
          ageMonths: 36,
          lifeStage: 'ADULT',
          stageFactor: 1.6,
          bcsMultiplier: 1,
          isNeutered: true,
          activityLevel: 'NORMAL',
          treatPercentage: 3,
        },
      },
      {
        breedSizeCategory: 'SMALL',
      },
      now,
    )

    expect(facts).toEqual([
      { label: '体型', value: '小型犬' },
      { label: '年龄', value: '3岁' },
      { label: '生日', value: '2023-04-06 生日' },
      { label: '生命阶段', value: '成年期' },
      { label: '体重', value: '5kg（10斤）' },
      { label: '是否绝育', value: '已绝育' },
    ])
  })

  it('builds feeding facts with bcs, activity, meals, and treat assessment', () => {
    const facts = buildDogOverviewFeedingFacts(
      {
        bcsScore: 5,
        activityLevel: 'NORMAL',
        mealsPerDay: 2,
        treatInputMode: 'ESTIMATE_LEVEL',
        treatLevel: 'LOW',
      },
      {
        totalDer: 466.4,
        treatDeduction: 14,
        finalFoodKcal: 452.4,
        calcDetails: {
          weightKg: 5,
          ageMonths: 36,
          lifeStage: 'ADULT',
          stageFactor: 1.6,
          bcsMultiplier: 1,
          isNeutered: true,
          activityLevel: 'NORMAL',
          treatPercentage: 3,
        },
      },
    )

    expect(facts).toEqual([
      { label: '体态评估', value: '5分 · 理想体态' },
      { label: '活动水平', value: '规律运动（每天有稳定的主动运动，合计约 1 小时（例如固定的跑步、丢球））' },
      { label: '每日餐数', value: '2餐/天' },
      { label: '零食评估', value: '较少零食' },
    ])
  })

  it('shows meals when overview form stores mealsPerDay as a string', () => {
    const facts = buildDogOverviewFeedingFacts(
      {
        bcsScore: 5,
        activityLevel: 'LOW',
        mealsPerDay: '3' as unknown as number,
        treatInputMode: 'ESTIMATE_LEVEL',
        treatLevel: 'MODERATE',
      },
      null,
    )

    expect(facts).toEqual([
      { label: '体态评估', value: '5分 · 理想体态' },
      { label: '活动水平', value: '城市日常（每天主要在小区遛 1-2 次，合计约 30-45 分钟）' },
      { label: '每日餐数', value: '3餐/天' },
      { label: '零食评估', value: '适中零食' },
    ])
  })

  it('maps exact treat kcal back to a qualitative treat assessment in overview', () => {
    const facts = buildDogOverviewFeedingFacts(
      {
        bcsScore: 4,
        activityLevel: 'NORMAL',
        mealsPerDay: 2,
        treatInputMode: 'EXACT_KCAL',
        manualTreatKcal: 18,
      },
      {
        totalDer: 300,
        treatDeduction: 18,
        finalFoodKcal: 282,
        calcDetails: {
          weightKg: 5,
          ageMonths: 36,
          lifeStage: 'ADULT',
          stageFactor: 1.6,
          bcsMultiplier: 1,
          isNeutered: true,
          activityLevel: 'NORMAL',
          treatPercentage: 6,
        },
      },
    )

    expect(facts.at(-1)).toEqual({ label: '零食评估', value: '适中零食' })
  })

  it('builds energy section with the same three energy cards as the create flow', () => {
    const energySection = buildDogOverviewEnergySection(
      {
        name: 'Seven',
        birthday: '2023-04-06T00:00:00.000Z',
        currentWeightKg: 5,
      },
      {
        rer: 291.5,
        totalDer: 466.4,
        treatDeduction: 14,
        finalFoodKcal: 452.4,
        isTreatCapped: false,
        calcDetails: {
          weightKg: 5,
          ageMonths: 36,
          lifeStage: 'ADULT',
          stageFactor: 1.6,
          bcsMultiplier: 1,
          isNeutered: true,
          activityLevel: 'NORMAL',
          treatPercentage: 3,
        },
      },
      now,
    )

    expect(energySection?.metrics.map(metric => metric.label)).toEqual([
      '总能量需求',
      '零食能量',
      '每日主食热量',
    ])
    expect(energySection?.metrics.some(metric => metric.label.includes('饭量'))).toBe(false)
    expect(energySection?.note.title).toBe('喂食建议说明')
    expect(energySection?.badges).toEqual([])
  })

  it('builds deduplicated health facts and shows preferredFoods when provided', () => {
    const facts = buildDogOverviewHealthFacts({
      medicalRecords: [{ chiefComplaint: '腹泻' }, { chiefComplaint: '皮肤红点' }],
      checkupRecords: [{ checkupType: '年度体检' }],
      allergyRecords: [{ allergen: '鸡肉' }],
      allergyFoods: '鸡肉',
      preferredFoods: '牛肉、南瓜',
      pickyFoods: '西兰花',
    })

    expect(facts).toEqual([
      { label: '病史记录', value: '2条' },
      { label: '体检记录', value: '1条' },
      { label: '喜欢的食材', value: '牛肉、南瓜' },
    ])
  })

  it('preserves exact years and months in basicFacts even when calcDetails carries integer ageMonths', () => {
    const facts = buildDogOverviewBasicFacts(
      {
        birthday: '2022-09-06T00:00:00.000Z',
        currentWeightKg: 12.5,
        isNeutered: true,
      },
      {
        totalDer: 640,
        treatDeduction: 20,
        finalFoodKcal: 620,
        calcDetails: {
          weightKg: 12.5,
          ageMonths: 43,
          lifeStage: 'ADULT',
          stageFactor: 1.6,
          bcsMultiplier: 1,
          isNeutered: true,
          activityLevel: 'LOW',
          treatPercentage: 3,
        },
      },
      { breedSizeCategory: 'MEDIUM' },
      now,
    )

    expect(facts).toContainEqual({ label: '年龄', value: '3岁7个月' })
    expect(facts).toContainEqual({ label: '体重', value: '12.5kg（25斤）' })
    expect(facts).toContainEqual({ label: '生日', value: '2022-09-06 生日' })
  })

  it('keeps string currentWeightKg intact in basicFacts when calcResult is null', () => {
    const facts = buildDogOverviewBasicFacts(
      {
        birthday: '2022-09-06',
        currentWeightKg: '12.5' as unknown as number,
        isNeutered: false,
      },
      null,
      { breedSizeCategory: 'MEDIUM' },
      now,
    )

    expect(facts).toContainEqual({ label: '体重', value: '12.5kg（25斤）' })
  })

  it('detects diet reminder changes from saved content', () => {
    expect(hasDietReminderChanges('西兰花、胡萝卜', '西兰花、胡萝卜')).toBe(false)
    expect(hasDietReminderChanges('西兰花、胡萝卜 ', '西兰花、胡萝卜')).toBe(false)
    expect(hasDietReminderChanges('', '')).toBe(false)
    expect(hasDietReminderChanges('南瓜', '')).toBe(true)
    expect(hasDietReminderChanges('', '南瓜')).toBe(true)
  })

  it('maps growth life stage to a localized label in overview facts', () => {
    const facts = buildDogOverviewBasicFacts(
      {
        birthday: '2025-10-01T00:00:00.000Z',
        currentWeightKg: 3.7,
        isNeutered: false,
      },
      {
        totalDer: 386.4,
        treatDeduction: 11.6,
        finalFoodKcal: 374.8,
        calcDetails: {
          weightKg: 3.7,
          ageMonths: 6,
          lifeStage: 'GROWTH',
          stageFactor: 2.5,
          bcsMultiplier: 1,
          isNeutered: false,
          activityLevel: 'LOW',
          treatPercentage: 3,
        },
      },
      {
        breedSizeCategory: 'SMALL',
      },
      new Date('2026-04-07T00:00:00.000Z'),
    )

    expect(facts).toContainEqual({ label: '生命阶段', value: '生长期' })
  })

  it('falls back to breed metadata when profile response does not include breedName', () => {
    expect(resolveDogBreedName(
      {
        breedId: 'breed-1',
        breedName: '',
        customBreedName: '',
      },
      [{ id: 'breed-1', name: '雪纳瑞（迷你）' }],
    )).toBe('雪纳瑞（迷你）')

    expect(resolveDogBreedLabel(
      {
        breedId: 'breed-1',
        breedName: '',
        customBreedName: '',
      },
      [{ id: 'breed-1', name: '雪纳瑞（迷你）' }],
    )).toBe('雪纳瑞（迷你）')
  })

  it('builds direct bcs choice options with score state and multiplier hints', () => {
    expect(getBcsChoiceOptions()).toEqual([
      { value: 1, label: '1分', status: '偏瘦', detail: '体况系数 ×1.4' },
      { value: 2, label: '2分', status: '偏瘦', detail: '体况系数 ×1.4' },
      { value: 3, label: '3分', status: '略瘦', detail: '体况系数 ×1.2' },
      { value: 4, label: '4分', status: '标准', detail: '体况系数 ×1.0' },
      { value: 5, label: '5分', status: '标准', detail: '体况系数 ×1.0' },
      { value: 6, label: '6分', status: '偏胖', detail: '体况系数 ×0.9' },
      { value: 7, label: '7分', status: '偏胖', detail: '体况系数 ×0.8' },
      { value: 8, label: '8分', status: '肥胖', detail: '体况系数 ×0.7' },
      { value: 9, label: '9分', status: '肥胖', detail: '体况系数 ×0.6' },
    ])
  })

  it('builds detailed energy impact explanations for feeding inputs', () => {
    expect(getFeedingImpactExplanation('bcs')).toEqual({
      title: 'BCS 如何影响热量',
      summary: 'BCS 会通过体况系数直接乘到总能量需求上。越偏瘦，系数越高；越偏胖，系数越低。',
      items: [
        { label: '1-2分 偏瘦', detail: '按 ×1.4 计算，会明显上调总能量需求。' },
        { label: '3分 略瘦', detail: '按 ×1.2 计算，会适度上调总能量需求。' },
        { label: '4-5分 标准', detail: '按 ×1.0 计算，保持基准热量。' },
        { label: '6分 偏胖', detail: '按 ×0.9 计算，会下调约 10% 的热量。' },
        { label: '7分 偏胖', detail: '按 ×0.8 计算，会下调约 20% 的热量。' },
        { label: '8分 肥胖', detail: '按 ×0.7 计算，会下调约 30% 的热量。' },
        { label: '9分 肥胖', detail: '按 ×0.6 计算，会下调约 40% 的热量。' },
      ],
    })
    // 2026-09-27：文案改为与真实算法一致（成年犬实际只分两档），
    // 不再宣称 5 档细分的乘数，避免"说明与结果对不上"。
    const activityImpact = getFeedingImpactExplanation('activity')
    expect(activityImpact.title).toBe('活动水平如何影响热量')
    expect(activityImpact.items.map(item => item.label)).toEqual([
      '成年犬（最常见）',
      '工作犬',
      '老年犬',
      '幼犬 / 妊娠哺乳期',
    ])
    expect(activityImpact.items[0].detail).toContain('只分两档')
    // 不得再对成年犬宣称 ×0.9 / ×1.0 这类不存在的档位差异
    expect(JSON.stringify(activityImpact)).not.toContain('×0.9')
    // 2026-09-27：零食选择器已精简为 3 档，解释必须与之一致 ——
    // 否则会出现「面板讲 4 档、选项只有 3 档」的矛盾（老板验收时发现）
    expect(getFeedingImpactExplanation('treat').items.map(item => item.label)).toEqual([
      '不给零食',
      '较少零食',
      '较多零食',
    ])
    expect(JSON.stringify(getFeedingImpactExplanation('treat'))).not.toContain('适中零食')
  })
})

/**
 * 年龄口径（2026-10-12 老板定）
 *
 * 老板："年龄为什么会显示成 0 个月呢？我希望实现的是，
 *        不足月的情况下显示周龄，不足年的情况下显示月龄，足年的情况下显示几年几月。"
 */
describe('年龄文案 · 周 / 月 / 几年几月', () => {
  it('不足 1 个月显示周龄（不再出现"0个月"）', () => {
    const now = new Date('2026-10-12T00:00:00')
    expect(calculateDogAgeText('2026-09-27', now)).toBe('2周')
    expect(calculateDogAgeText('2026-09-20', now)).toBe('3周')
  })

  it('不足 1 年显示月龄', () => {
    const now = new Date('2026-10-12T00:00:00')
    expect(calculateDogAgeText('2026-08-16', now)).toBe('1个月')
    expect(calculateDogAgeText('2026-04-12', now)).toBe('6个月')
  })

  it('足 1 年显示几年几月（按日历年月算，不是 30 天一个月）', () => {
    const now = new Date('2026-10-12T00:00:00')
    expect(calculateDogAgeText('2022-10-16', now)).toBe('3岁11个月')
    expect(calculateDogAgeText('2025-10-12', now)).toBe('1岁')
  })
})
