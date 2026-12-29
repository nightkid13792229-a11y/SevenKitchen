import { describe, expect, it } from 'vitest'
import { matchRecipeAllergens } from './dog-allergy-match'
import { buildAllergyReportSyncPayload } from './health-records'

describe('Phase 1 miniapp allergen fixes', () => {
  it('P0-4: buildAllergyReportSyncPayload filters out ENVIRONMENT allergens and keeps food positives', () => {
    const payload = buildAllergyReportSyncPayload({
      checkupDate: '2026-12-20',
      hospitalName: '瑞鹏医院',
      attachments: ['checkup-reports/r1.jpg'],
      specialMeta: {
        testMethod: 'SERUM',
        results: [
          { allergen: '鸡肉', level: 'STRONG_POSITIVE', category: 'FOOD' },
          { allergen: '粉尘螨', level: 'POSITIVE', category: 'ENVIRONMENT' },
          { allergen: '屋尘螨', level: 'STRONG_POSITIVE' },
          { allergen: '豚草花粉', level: 'WEAK_POSITIVE', group: 'ENVIRONMENT' },
          { allergen: '牛肉', level: 'NEGATIVE', category: 'FOOD' },
        ],
      },
    })

    expect(payload).not.toBeNull()
    expect(payload?.results).toEqual([
      { allergen: '鸡肉', level: 'STRONG_POSITIVE', notes: null },
    ])
  })

  it('Patch 4: matchRecipeAllergens ignores placeholders and does not falsely flag 蛋氨酸锌 or 牛磺酸', () => {
    const res = matchRecipeAllergens(
      ['牛霖', '蛋氨酸锌', '牛磺酸', '牛油果', '鸡蛋壳粉'],
      {
        hasAnyAllergen: true,
        allergens: [
          { allergen: '无', certainty: 'SUSPECTED' },
          { allergen: '蛋氨酸', certainty: 'CONFIRMED' },
          { allergen: '鸡肉', certainty: 'CONFIRMED', standardName: '鸡肉' },
        ],
        avoidedIngredientNames: ['鸡胸', '鸡蛋壳粉'],
        confirmedIngredientNames: ['鸡胸', '鸡蛋壳粉'],
      },
    )

    expect(res.hasMatch).toBe(true)
    expect(res.matchedIngredients).toEqual(['鸡蛋壳粉'])
    expect(res.severity).toBe('confirmed')
  })
})
