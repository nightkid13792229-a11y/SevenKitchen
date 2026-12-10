import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('home P1 conversion and allergy filter regressions', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/home/index.vue'),
    'utf-8',
  )
  const template = source.slice(0, source.indexOf('<script setup'))

  it('removes redundant 可订购 badge while preserving per-100g pricing and top cards', () => {
    expect(template).not.toContain('recipe-orderable-badge')
    expect(template).not.toContain('>可订购<')
    expect(template).toContain('/100g</text>')
    expect(template).not.toContain('每天约 ¥')
    expect(template).toContain('quick-actions')
    expect(template).toContain('custom-recipe-section')
  })

  it('wires dog allergen suggestions into the shelf avoid sheet and recipe query params', () => {
    const avoidStart = template.indexOf('v-else class="sf-avoid"')
    expect(avoidStart).toBeGreaterThan(-1)
    const avoidSlice = template.slice(avoidStart, avoidStart + 700)
    expect(avoidSlice).toContain('v-if="allergenSuggestion"')
    expect(avoidSlice).toContain('applyShelfAllergenSuggestion')
    expect(source).toContain('matchAllergenAvoidTagIds')
    expect(source).toContain('params.excludeIngredients =')
    expect(source).toContain('params.lifeStages =')
  })

  it('resets only the active filter sheet and keeps clear-filter accessible in sticky bar', () => {
    const resetStart = source.indexOf('function resetShelfDraft()')
    expect(resetStart).toBeGreaterThan(-1)
    const resetBlock = source.slice(resetStart, resetStart + 500)
    expect(resetBlock).toContain("if (shelfOpenSheet.value === 'main')")
    expect(resetBlock).toContain("else if (shelfOpenSheet.value === 'needs')")
    expect(resetBlock).toContain("else if (shelfOpenSheet.value === 'avoid')")

    expect(template).toContain('class="sf-active-strip"')
    expect(template).toContain('clearLifeStageFilter')
    expect(template).toContain('clearAllergenExclusion')
    expect(source).toContain('HOME_PENDING_LIFE_STAGE_FILTER_KEY')
  })

  it('queues concurrent recipe refreshes instead of dropping mid-flight filters and clears stale allergen state', () => {
    const refreshStart = source.indexOf('function refreshRecipesWithFilters()')
    expect(refreshStart).toBeGreaterThan(-1)
    const refreshSlice = source.slice(refreshStart, refreshStart + 220)
    expect(refreshSlice).toContain('if (loading.value)')
    expect(refreshSlice).toContain('pendingShelfRefresh = true')

    const clearAllStart = source.indexOf('function clearAllFilters()')
    expect(clearAllStart).toBeGreaterThan(-1)
    const clearAllSlice = source.slice(clearAllStart, clearAllStart + 420)
    expect(clearAllSlice).toContain('excludedFilterTouchedByUser.value = true')
    expect(clearAllSlice).toContain("pendingLifeStageLabel.value = ''")

    const authExpiredStart = source.indexOf('function handleAuthExpired()')
    expect(authExpiredStart).toBeGreaterThan(-1)
    expect(source.slice(authExpiredStart, authExpiredStart + 240)).toContain(
      'allergenSuggestion.value = null',
    )
    expect(source).toContain('allergenSuggestionSeq')
  })

  it('stacks filter pills above active tags without overlapping clear action and centers empty reset button', () => {
    expect(source).toMatch(/\.filter-bar\s*\{[^}]*flex-direction:\s*column/)
    expect(source).toMatch(/\.filter-bar\s*\{[^}]*align-items:\s*stretch/)
    expect(source).toMatch(/\.sf-active-tag\s*\{[^}]*max-width:\s*100%/)
    expect(source).toMatch(/\.sf-active-tag-text\s*\{[^}]*min-width:\s*0/)
    expect(source).toMatch(/\.sf-active-tag-close\s*\{[^}]*flex-shrink:\s*0/)
    expect(source).toMatch(/\.sf-active-clear\s*\{[^}]*white-space:\s*nowrap/)
    expect(source).toMatch(/\.btn-reset\s*\{[^}]*margin:\s*0\s+auto/)

    // 标题行不再重复显示第二个「清除筛选」，由吸顶筛选栏统一提供
    const headerStart = template.indexOf('class="recipe-showcase-header"')
    const filterStart = template.indexOf('class="filter-bar"')
    expect(headerStart).toBeGreaterThan(-1)
    expect(filterStart).toBeGreaterThan(headerStart)
    expect(template.slice(headerStart, filterStart)).not.toContain('清除筛选')
    expect(template).toContain('v-if="hasShelfFilters && !hasActiveStripTags"')
    expect(template).toContain('v-if="hasActiveStripTags" class="sf-active-strip"')
  })
})
