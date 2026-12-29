import { describe, expect, it } from 'vitest'
import {
  extractCleanAllergenTerm,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
} from './dog-allergy-match'
import {
  buildAllergyReportSyncPayload,
  convertAllergyDraftsToCheckupDraft,
} from './health-records'

describe('Phase 1 miniapp allergen fixes', () => {
  it('P0-4 & H-5: buildAllergyReportSyncPayload filters out ENVIRONMENT allergens including extended veterinary terms', () => {
    const payload = buildAllergyReportSyncPayload({
      checkupDate: '2026-12-20',
      hospitalName: '瑞鹏医院',
      attachments: ['checkup-reports/r1.jpg'],
      specialMeta: {
        testMethod: 'SERUM',
        results: [
          { allergen: '鸡肉', level: 'STRONG_POSITIVE', category: 'FOOD' },
          { allergen: '粉尘螨', level: 'POSITIVE', category: 'ENVIRONMENT' },
          { allergen: '粗脚粉螨', level: 'STRONG_POSITIVE' },
          { allergen: '猫上皮', level: 'POSITIVE' },
          { allergen: '青霉', level: 'WEAK_POSITIVE' },
          { allergen: '桦木', level: 'POSITIVE' },
          { allergen: '豚草花粉', level: 'WEAK_POSITIVE', group: 'ENVIRONMENT' },
          { allergen: '牛肉', level: 'NEGATIVE', category: 'FOOD' },
        ],
      },
    })

    expect(payload).not.toBeNull()
    expect(payload?.results).toEqual([
      { allergen: '鸡肉', level: 'STRONG_POSITIVE', notes: null },
    ])

    const checkupDraft = convertAllergyDraftsToCheckupDraft([
      {
        results: [
          { allergen: '鸡肉', level: 'POSITIVE', group: 'FOOD' },
          { allergen: '尘螨', level: 'POSITIVE', group: 'ENVIRONMENT' },
        ],
      },
    ])
    expect(checkupDraft?.specialMeta?.results).toEqual([
      { allergen: '鸡肉', level: 'POSITIVE', category: 'FOOD' },
      { allergen: '尘螨', level: 'POSITIVE', category: 'ENVIRONMENT' },
    ])
  })

  it('Patch 4 & B-4: ignores placeholders, protects 蛋氨酸锌/牛磺酸, and still matches real 牛油果/豌豆蛋白粉 allergies', () => {
    const res = matchRecipeAllergens(
      ['牛霖', '蛋氨酸锌', '牛磺酸', '牛油果', '鸡蛋壳粉'],
      {
        hasAnyAllergen: true,
        allergens: [
          { allergen: '无', certainty: 'SUSPECTED' },
          { allergen: '未知', certainty: 'SUSPECTED' },
          { allergen: '牛肉', certainty: 'CONFIRMED', standardName: '牛肉' },
          { allergen: '鸡蛋', certainty: 'CONFIRMED', standardName: '鸡蛋' },
        ],
        avoidedIngredientNames: ['鸡胸', '鸡蛋壳粉'],
        confirmedIngredientNames: ['鸡胸', '鸡蛋壳粉'],
      },
    )

    expect(res.hasMatch).toBe(true)
    expect(res.matchedIngredients).toEqual(['鸡蛋壳粉'])
    expect(res.severity).toBe('confirmed')

    const realAvocado = matchRecipeAllergens(
      ['牛油果油', '豌豆蛋白粉', '南瓜'],
      normalizeDogAllergenProfile({
        allergens: [
          { allergen: '牛油果', certainty: 'CONFIRMED' },
          { allergen: '豌豆蛋白粉', certainty: 'SUSPECTED' },
        ],
        avoidedIngredientNames: [],
        confirmedIngredientNames: [],
        hasAnyAllergen: true,
      }),
    )
    expect(realAvocado.hasMatch).toBe(true)
    expect(realAvocado.matchedIngredients).toEqual(['牛油果油', '豌豆蛋白粉'])
  })

  it('H-3 & B-3: supports Scheme B one-way local fallback and spoken symptom stripping', () => {
    expect(extractCleanAllergenTerm('吃了鸡肉会拉稀')).toBe('鸡肉')
    expect(extractCleanAllergenTerm('喝了牛奶拉肚子')).toBe('牛奶')
    expect(extractCleanAllergenTerm('不吃鸡肉')).toBe('鸡肉')
    expect(extractCleanAllergenTerm('不能吃牛肉')).toBe('牛肉')
    expect(extractCleanAllergenTerm('全麦吐司')).toBe('全麦吐司')
    expect(extractCleanAllergenTerm('对虾')).toBe('对虾')

    // 鸡肉过敏（本地无 avoidedIngredientNames 退化）仍按方案 B 命中鸡蛋与鸡蛋壳粉
    const chickenFallback = matchRecipeAllergens(
      ['牛霖', '鸡蛋壳粉', '蛋氨酸锌'],
      normalizeDogAllergenProfile({
        allergens: [{ allergen: '吃了鸡肉会拉稀', certainty: 'CONFIRMED' }],
        avoidedIngredientNames: [],
        confirmedIngredientNames: [],
        hasAnyAllergen: true,
      }),
    )
    expect(chickenFallback.hasMatch).toBe(true)
    expect(chickenFallback.matchedIngredients).toEqual(['鸡蛋壳粉'])

    // 仅鸡蛋过敏绝不连带鸡胸肉
    const eggOnlyFallback = matchRecipeAllergens(
      ['鸡胸肉', '鸡肝', '南瓜'],
      normalizeDogAllergenProfile({
        allergens: [{ allergen: '鸡蛋', certainty: 'CONFIRMED' }],
        avoidedIngredientNames: [],
        confirmedIngredientNames: [],
        hasAnyAllergen: true,
      }),
    )
    expect(eggOnlyFallback.hasMatch).toBe(false)
  })
})
