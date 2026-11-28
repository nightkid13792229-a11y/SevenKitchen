import { describe, expect, it } from 'vitest'
import source from '@/views/Recipes/RecipeForm.vue?raw'

describe('旧食谱编辑页 · 设计器托管字段只读（2026-10-22）', () => {
  it('已有食谱的制作步骤输入框禁用并提示去设计器修改', () => {
    expect(source).toContain(':disabled="isEdit"')
    expect(source).toContain('制作步骤已由「食谱设计器」管理')
  })

  it('已有食谱的补剂目标字段、目标值和增删按钮禁用', () => {
    expect(source).toContain('class="supplement-target-field"')
    expect(source).toContain(':disabled="isEdit"')
    expect(source).toContain('补剂目标已由「食谱设计器」管理')
    expect(source).toContain(':disabled="isEdit" @click="addSupplementTarget"')
  })

  it('新建食谱仍可编辑', () => {
    expect(source).toContain('const isEdit = computed(() => !!recipeId.value)')
  })

  it('历史记录点击后替换整段，不再追加成多段', () => {
    expect(source).not.toContain('appendPreparationMethodText')
    expect(source).toContain('ingredientForm.preparationMethodText = historyText')
    expect(source).toContain('maxlength="20"')
    expect(source).toContain('preparation-length-hint')
  })

  it('原料下拉的食材单价走 6 位格式化，不再直接拼原始数字', () => {
    expect(source).toContain('formatRecipeIngredientPrice(ingredient)')
    expect(source).not.toContain(
      'ingredient.effectivePricePerPurchaseUnit ?? ingredient.currentPricePerPurchaseUnit',
    )
  })

  it('定制食谱表单不显示卖点与 AI 文案入口', () => {
    expect(source).toContain(
      'const isPrivateCustomRecipe = computed(() => form.status === RecipeStatus.PRIVATE_CUSTOM)',
    )
    expect(source).toContain('v-if="!isPrivateCustomRecipe"')

    const conditionalStart = source.indexOf('v-if="!isPrivateCustomRecipe"')
    const sellingPointBlock = source.slice(
      conditionalStart,
      source.indexOf('</el-form-item>', conditionalStart),
    )

    expect(sellingPointBlock).toContain('一句话卖点')
    expect(sellingPointBlock).toContain('form.sellingPoint')
    expect(sellingPointBlock).toContain('handleGenerateCopywriting')
  })
})
