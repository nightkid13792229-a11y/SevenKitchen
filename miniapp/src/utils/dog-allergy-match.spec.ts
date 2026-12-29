import { describe, expect, it } from 'vitest'
import {
  buildAllergyAlertMessage,
  matchAllergenAvoidTagIds,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
} from './dog-allergy-match'

describe('dog-allergy-match', () => {
  const sampleProfile = normalizeDogAllergenProfile({
    allergens: [
      { allergen: '鸡肉', certainty: 'CONFIRMED', standardName: '鸡肉' },
      { allergen: '牛肉', certainty: 'SUSPECTED', standardName: '牛肉' },
      { allergen: '鸭肉', certainty: 'RULED_OUT', standardName: '鸭肉' },
    ],
    avoidedIngredientNames: ['鸡胸肉', '鸡肝', '牛腱子'],
    confirmedIngredientNames: ['鸡胸肉', '鸡肝'],
    hasAnyAllergen: true,
  })!

  it('matches confirmed and suspected ingredients while ignoring ruled-out allergens', () => {
    const confirmedHit = matchRecipeAllergens(['鸡胸肉', '西兰花', '鸭胸肉'], sampleProfile)
    expect(confirmedHit.hasMatch).toBe(true)
    expect(confirmedHit.severity).toBe('confirmed')
    expect(confirmedHit.matchedIngredients).toEqual(['鸡胸肉'])
    expect(buildAllergyAlertMessage('豆豆', confirmedHit)).toContain('过敏的食材')
    expect(buildAllergyAlertMessage('豆豆', confirmedHit)).toContain('鸡胸肉')

    const suspectedHit = matchRecipeAllergens(['牛腱子', '南瓜'], sampleProfile)
    expect(suspectedHit.hasMatch).toBe(true)
    expect(suspectedHit.severity).toBe('suspected')
    expect(suspectedHit.matchedIngredients).toEqual(['牛腱子'])
    expect(buildAllergyAlertMessage('豆豆', suspectedHit)).toContain('可能过敏的食材')

    const ruledOutOnly = matchRecipeAllergens(['鸭胸肉', '南瓜'], sampleProfile)
    expect(ruledOutOnly.hasMatch).toBe(false)
    expect(ruledOutOnly.severity).toBe('none')
  })

  it('falls back to allergen keyword substring match when ingredient is missing from vocab list', () => {
    const profile = normalizeDogAllergenProfile({
      allergens: [{ allergen: '三文鱼', certainty: 'SUSPECTED', standardName: '三文鱼' }],
      avoidedIngredientNames: [],
      confirmedIngredientNames: [],
      hasAnyAllergen: true,
    })

    const hit = matchRecipeAllergens(['挪威三文鱼腩', '胡萝卜'], profile)
    expect(hit.hasMatch).toBe(true)
    expect(hit.matchedIngredients).toEqual(['挪威三文鱼腩'])
  })

  it('maps allergens to safe shelf avoid tag ids without picking tags that wipe out all recipes', () => {
    const avoidOptions = [
      { value: 'cat-meat', label: '肉类', parentId: null, count: 20 },
      { value: 'tag-chicken', label: '鸡', parentId: 'cat-meat', count: 8 },
      { value: 'tag-beef', label: '牛肉', parentId: 'cat-meat', count: 6 },
      { value: 'tag-duck', label: '鸭', parentId: 'cat-meat', count: 5 },
    ]

    const res = matchAllergenAvoidTagIds(sampleProfile, avoidOptions, 20)
    expect(res.matchedTagIds).toEqual(['tag-chicken', 'tag-beef'])
    expect(res.matchedTagIds).not.toContain('cat-meat')
    expect(res.matchedTagIds).not.toContain('tag-duck')
  })
})
