import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '../..')
const read = (relativePath) => readFileSync(resolve(root, relativePath), 'utf8')

test('ingredient management center exposes 4 unified tabs without legacy AI entry buttons', () => {
  const ingredientsPage = read('admin-web/src/views/Ingredients/index.vue')

  assert.match(ingredientsPage, /IngredientHealthAuditPanel/)
  assert.match(ingredientsPage, /NutritionSourcesPanel/)
  assert.match(ingredientsPage, /IngredientTagsPanel/)
  assert.match(ingredientsPage, /activeCenterTab/)
  assert.match(ingredientsPage, /name="standard"/)
  assert.match(ingredientsPage, /name="health-audit"/)
  assert.match(ingredientsPage, /name="tags"/)
  assert.match(ingredientsPage, /name="nutrition-sources"/)
  assert.match(ingredientsPage, /原料审核台/)
  assert.match(ingredientsPage, /IngredientProposals/)
  assert.match(ingredientsPage, /pendingProposalCount/)
  assert.doesNotMatch(ingredientsPage, /IngredientNutritionGovernancePanel/)
  assert.doesNotMatch(ingredientsPage, /SupplementOptionForm/)
  assert.doesNotMatch(ingredientsPage, /FoodStructuredCreation/)
  assert.doesNotMatch(ingredientsPage, /SupplementDraftCreation/)
  assert.doesNotMatch(ingredientsPage, /name="agent"/)
})

test('nutrition sources tab owns CFCT import and manual USDA import with zero Agent buttons', () => {
  const nutritionSourcesPanel = read('admin-web/src/views/Ingredients/components/NutritionSourcesPanel.vue')
  const cfctPanel = read('admin-web/src/views/Ingredients/components/CfctSourceReviewPanel.vue')
  const nutritionApi = read('admin-web/src/api/nutritionGovernance.ts')

  assert.match(nutritionSourcesPanel, /CfctSourceReviewPanel/)
  assert.match(nutritionSourcesPanel, /导入 USDA 营养源/)
  assert.match(nutritionSourcesPanel, /importUsdaSource/)
  assert.match(nutritionSourcesPanel, /searchNutritionSources/)
  assert.doesNotMatch(nutritionSourcesPanel, /Agent 设置/)
  assert.doesNotMatch(nutritionSourcesPanel, /AgentBatchReviewPanel/)
  assert.doesNotMatch(nutritionSourcesPanel, /批量确认/)

  assert.match(cfctPanel, /CFCT OCR 审核入库/)
  assert.match(cfctPanel, /载入本地中间库/)
  assert.match(cfctPanel, /handleLoadLocalLibrary/)
  assert.match(cfctPanel, /导入已审核 CFCT/)
  assert.match(cfctPanel, /handleStructuredFileChange/)
  assert.match(cfctPanel, /getLocalCfctStructuredLibrary/)
  assert.match(cfctPanel, /importReviewedCfctRows/)
  assert.match(nutritionApi, /sources\/cfct\/local-library/)
  assert.match(nutritionApi, /sources\/cfct\/import-reviewed/)
})

test('CFCT source review groups mapped and extra nutrients for readable review', () => {
  const cfctPanel = read('admin-web/src/views/Ingredients/components/CfctSourceReviewPanel.vue')
  const nutritionTypes = read('admin-web/src/types/nutritionGovernance.ts')

  assert.match(cfctPanel, /type="expand"/)
  assert.match(cfctPanel, /宏量营养/)
  assert.match(cfctPanel, /能量 \(Energy\)/)
  assert.match(cfctPanel, /矿物质/)
  assert.match(cfctPanel, /维生素/)
  assert.match(cfctPanel, /维生素 A \(Vitamin A\)/)
  assert.match(cfctPanel, /维生素 D \(Vitamin D\)/)
  assert.match(cfctPanel, /维生素 E \(Vitamin E\)/)
  assert.match(cfctPanel, /氨基酸/)
  assert.match(cfctPanel, /丙氨酸 \(Alanine\)/)
  assert.match(cfctPanel, /天冬氨酸 \(Aspartic acid\)/)
  assert.match(cfctPanel, /丝氨酸 \(Serine\)/)
  assert.match(cfctPanel, /脂肪酸/)
  assert.match(cfctPanel, /其他营养素/)
  assert.match(cfctPanel, /reviewNutrientGroups/)
  assert.match(cfctPanel, /classifyExtraNutrientKey/)
  assert.match(cfctPanel, /cfctVitaminATotalUg/)
  assert.match(cfctPanel, /cfctIodineUg/)
  assert.match(cfctPanel, /cfctAminoAcid/)
  assert.match(cfctPanel, /cfctFattyAcid/)
  assert.doesNotMatch(cfctPanel, /未映射项/)
  assert.doesNotMatch(cfctPanel, /额外项/)
  assert.match(cfctPanel, /OCR 来源/)
  assert.match(cfctPanel, /markRowReviewed/)
  assert.match(cfctPanel, /isReviewedImportableRow/)
  assert.match(cfctPanel, /row\.reviewStatus === 'NEEDS_REVIEW'/)
  assert.match(cfctPanel, /qualityFlags\?\.length !== 0/)

  assert.match(nutritionTypes, /sourceSegments\?: CfctReviewedSourceSegment\[\]/)
  assert.match(nutritionTypes, /unmappedNutrients\?: Record<string, number \| null \| undefined>/)
})

test('router defines proposals workbench and redirects legacy ingredient AI and governance routes', () => {
  const router = read('admin-web/src/router/index.ts')

  assert.match(router, /path:\s*["']ingredients\/proposals["']/)
  assert.match(router, /ProposalsWorkbench\.vue/)
  assert.match(
    router,
    /path:\s*["']nutrition-governance["'][\s\S]*redirect:\s*\{ path:\s*["']\/ingredients["'], query:\s*\{ tab:\s*["']nutrition-sources["'] \} \}/
  )
  assert.match(
    router,
    /path:\s*["']ingredient-tags["'][\s\S]*redirect:\s*\{ path:\s*["']\/ingredients["'], query:\s*\{ tab:\s*["']tags["'] \} \}/
  )
  assert.match(router, /path:\s*["']ingredients\/food-create["'][\s\S]*redirectTo\(["']\/ingredients\/proposals["']\)/)
  assert.match(router, /path:\s*["']ingredients\/supplement-drafts["'][\s\S]*redirectTo\(["']\/ingredients\/proposals["']\)/)
  assert.match(router, /path:\s*["']ingredients\/ai-create["'][\s\S]*redirectTo\(["']\/ingredients\/proposals["']\)/)
  assert.match(router, /path:\s*["']ingredients\/ai-agent["'][\s\S]*redirectTo\(["']\/ingredients\/proposals["']\)/)
})

test('sidebar menu and layout wire ingredientProposals badge on a single /ingredients entry', () => {
  const menu = read('admin-web/src/constants/adminMenu.ts')
  const layout = read('admin-web/src/layouts/MainLayout.vue')
  const workbench = read('admin-web/src/api/workbench.ts')

  assert.match(menu, /path:\s*['"]\/ingredients['"]/)
  assert.match(menu, /ingredientProposals/)
  assert.doesNotMatch(menu, /path:\s*['"]\/nutrition-governance['"]/)
  assert.doesNotMatch(menu, /path:\s*['"]\/ingredient-tags['"]/)
  assert.match(layout, /ingredientProposals/)
  assert.match(layout, /ingredient-proposals-updated/)
  assert.match(workbench, /ingredientProposals\?: number/)
})

test('unified workbench panels exist for reuse', () => {
  assert.equal(
    existsSync(resolve(root, 'admin-web/src/views/Ingredients/ProposalsWorkbench.vue')),
    true
  )
  assert.equal(
    existsSync(resolve(root, 'admin-web/src/views/Ingredients/components/IngredientHealthAuditPanel.vue')),
    true
  )
  assert.equal(
    existsSync(resolve(root, 'admin-web/src/views/Ingredients/components/NutritionSourcesPanel.vue')),
    true
  )
  assert.equal(
    existsSync(resolve(root, 'admin-web/src/views/Ingredients/components/IngredientTagsPanel.vue')),
    true
  )
})

test('legacy web ingredient AI pages, components, and APIs are removed', () => {
  const retiredPaths = [
    'admin-web/src/views/Ingredients/FoodStructuredCreationView.vue',
    'admin-web/src/views/Ingredients/SupplementDraftPage.vue',
    'admin-web/src/views/Ingredients/ai-agent',
    'admin-web/src/views/Ingredients/components/SupplementOptionForm.vue',
    'admin-web/src/views/Ingredients/components/IngredientNutritionGovernancePanel.vue',
    'admin-web/src/views/NutritionGovernance',
    'admin-web/src/api/ingredientCreation.ts',
    'admin-web/src/api/supplementDrafts.ts',
    'admin-web/src/types/ingredientCreation.ts'
  ]
  for (const rel of retiredPaths) {
    assert.equal(existsSync(resolve(root, rel)), false, `should be removed: ${rel}`)
  }
})

test('ingredient nutrition dialog manages mapped nutrition profiles with zero Agent AI buttons', () => {
  const dialog = read('admin-web/src/views/Ingredients/components/IngredientNutritionDialog.vue')
  const ingredientApi = read('admin-web/src/api/ingredients.ts')
  const ingredientTypes = read('admin-web/src/types/ingredient.ts')
  const adminController = read('backend/src/interfaces/controllers/admin.controller.ts')

  assert.match(dialog, /营养档案管理器/)
  assert.match(dialog, /profileMappings/)
  assert.match(dialog, /selectedMappingId/)
  assert.match(dialog, /profile-table-panel/)
  assert.match(dialog, /profile-current-panel/)
  assert.match(dialog, /当前编辑档案/)
  assert.match(dialog, /档案列表/)
  assert.match(dialog, /<el-table/)
  assert.match(dialog, /label="档案中文名"/)
  assert.match(dialog, /formatProfileDisplayName/)
  assert.doesNotMatch(dialog, /label="状态 \/ 可食部 \/ 加工"/)
  assert.match(dialog, /maxlength="1000"/)
  assert.match(dialog, /设为主档案/)
  assert.match(dialog, /编辑档案数据/)
  assert.doesNotMatch(dialog, /profile-card/)
  assert.match(dialog, /handleSetPrimaryProfile/)
  assert.match(dialog, /nutritionFoodApi\.updateMapping/)
  assert.match(dialog, /nutritionFoodApi\.update/)
  assert.doesNotMatch(dialog, /仅维护该标准原料的营养数据/)

  // 彻底移除隐藏的内置 AI 按钮与抽屉
  assert.doesNotMatch(dialog, /Agent 添加档案/)
  assert.doesNotMatch(dialog, /IngredientNutritionWorkbenchDrawer/)
  assert.doesNotMatch(dialog, /nutritionGovernanceApi/)

  assert.match(ingredientApi, /nutritionFoodApi/)
  assert.match(ingredientApi, /patch\(`\/nutrition-foods\/\$\{id\}`/)
  assert.match(ingredientApi, /patch\(`\/nutrition-foods\/\$\{nutritionFoodId\}\/mappings\/\$\{ingredientId\}`/)

  assert.match(ingredientTypes, /nutritionData\?: NutritionProfile/)
  assert.match(ingredientTypes, /displayNameZh\?: string/)
  assert.match(ingredientTypes, /ediblePortionLabel\?: string/)
  assert.match(ingredientTypes, /processingLabel\?: string/)

  assert.match(adminController, /nutritionData:\s*mapping\.nutritionFood\.nutritionData/)
  assert.match(adminController, /displayNameZh:\s*mapping\.nutritionFood\.displayNameZh/)
  assert.match(adminController, /ediblePortionLabel:\s*mapping\.nutritionFood\.ediblePortionLabel/)
  assert.match(adminController, /processingLabel:\s*mapping\.nutritionFood\.processingLabel/)
})

test('mapped food nutrition profiles do not duplicate sample state in the nutrient editor', () => {
  const dialog = read('admin-web/src/views/Ingredients/components/IngredientNutritionDialog.vue')
  const editor = read('admin-web/src/views/Ingredients/components/IngredientNutritionEditor.vue')

  assert.match(dialog, /:show-sample-state="shouldShowSampleState"/)
  assert.match(dialog, /const shouldShowSampleState = computed/)
  assert.match(dialog, /props\.ingredient\?\.type === IngredientType\.SUPPLEMENT/)
  assert.match(dialog, /!selectedMapping\.value/)

  assert.match(editor, /showSampleState\?: boolean/)
  assert.match(editor, /v-if="showSampleState"/)
  assert.match(editor, /maxlength="1000"/)
})
