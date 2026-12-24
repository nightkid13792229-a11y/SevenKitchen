import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('unpublished recipe compatibility regressions', () => {
  const sheetListSource = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet-list/index.vue'),
    'utf-8',
  )
  const diySheetSource = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
    'utf-8',
  )
  const favoritesSource = readFileSync(
    resolve(process.cwd(), 'src/pages/favorite-recipes/index.vue'),
    'utf-8',
  )

  it('marks unpublished sheets in diy-sheet-list and hides adjust-portion entry', () => {
    expect(sheetListSource).toContain('sheet.recipeUnpublished')
    expect(sheetListSource).toContain('食谱已下架')
    expect(sheetListSource).toContain('v-if="!sheet.recipeUnpublished"')
  })

  it('passes diySheetId on loadRecipe and shows read-only notice when unpublished', () => {
    expect(diySheetSource).toContain('diySheetId: currentDiySheetId.value')
    expect(diySheetSource).toContain('const isRecipeUnpublished = computed')
    expect(diySheetSource).toContain('该食谱已下架升级，您仍可照本制作单查看原料与做法')
    expect(diySheetSource).toContain('!isRecipeUnpublished.value')
  })

  it('marks unpublished recipes in favorites and prevents 404 detail navigation', () => {
    expect(favoritesSource).toContain('recipe-card--unpublished')
    expect(favoritesSource).toContain('isItemUnpublished')
    expect(favoritesSource).toContain('已下架')
    expect(favoritesSource).toContain('该食谱已下架，可取消收藏')
  })
})
