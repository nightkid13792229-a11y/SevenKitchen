import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('diy sheet layout regressions', () => {
  it('keeps the generated image preview constrained on real devices', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/ImagePreviewModal.vue'),
      'utf-8',
    )

    expect(source).toContain('class="preview-image-frame"')
    expect(source).toContain('mode="aspectFit"')
    expect(source).not.toContain('mode="widthFix"')
    expect(source).toMatch(/\.preview-image-frame\s*\{[\s\S]*height: 740rpx;[\s\S]*overflow: hidden;/)
    expect(source).toMatch(/\.preview-image\s*\{[\s\S]*width: 100%;[\s\S]*height: 100%;/)
  })

  it('renders the diy sheet canvas offscreen instead of hiding it from real devices', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain('left: -9999px;')
    expect(source).toContain('position: fixed;')
    expect(source).not.toContain('visibility: hidden;')
  })

  it('exports the full diy sheet canvas from origin and logs actual image dimensions', () => {
    const canvasSource = readFileSync(
      resolve(process.cwd(), 'src/utils/print-canvas.ts'),
      'utf-8',
    )

    expect(canvasSource).toContain('x: 0')
    expect(canvasSource).toContain('y: 0')
    expect(canvasSource).toContain('uni.getImageInfo({')
    expect(canvasSource).toContain('actualSize')
  })

  it('exports a high-density png so saved diy sheet text remains sharp when zoomed', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const canvasSource = readFileSync(
      resolve(process.cwd(), 'src/utils/print-canvas.ts'),
      'utf-8',
    )

    expect(source).toContain('const PRINT_CANVAS_OUTPUT_SCALE = 2')
    expect(source).toContain('const PRINT_CANVAS_LOGICAL_WIDTH = 1200')
    expect(source).toContain('const PRINT_CANVAS_LOGICAL_HEIGHT = 1697')
    expect(source).toContain('const PRINT_CANVAS_OUTPUT_WIDTH = PRINT_CANVAS_LOGICAL_WIDTH * PRINT_CANVAS_OUTPUT_SCALE')
    expect(source).toContain(':width="PRINT_CANVAS_OUTPUT_WIDTH"')
    expect(source).toContain(':height="printCanvasOutputHeight"')
    // 高度按内容自适应
    expect(source).toContain('const printCanvasLogicalHeight = ref(PRINT_CANVAS_LOGICAL_HEIGHT)')
    expect(source).toContain('autoHeight: true')
    expect(source).toContain(':style="printCanvasStyle"')
    expect(source).toContain('const printCanvasStyle = computed(() => ({')
    expect(source).toContain('width: `${PRINT_CANVAS_OUTPUT_WIDTH}px`')
    expect(source).toContain('height: `${printCanvasOutputHeight.value}px`')
    expect(source).not.toContain('width: 1200px;')
    expect(source).not.toContain('height: 1697px;')
    expect(source).toContain('outputScale: PRINT_CANVAS_OUTPUT_SCALE')
    expect(canvasSource).toContain('outputScale?: number')
    expect(canvasSource).toContain('this.ctx.scale(this.outputScale, this.outputScale)')
    expect(canvasSource).toContain('destWidth: this.outputWidth')
    expect(canvasSource).toContain("fileType: 'png'")
  })

  it('prevents generating a DIY sheet image before page data is ready or while already generating', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain('const isPageDataLoaded = ref(false)')
    expect(source).toContain('const isGeneratingImage = ref(false)')
    expect(source).toContain(':disabled="!isPageDataLoaded || isGeneratingImage"')
    expect(source).toContain('if (!isPageDataLoaded.value || !recipe.value.name || !dog.value)')
  })

  it('allocates more width to the visible food-table preparation method column', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toMatch(/\.food-table \.name-col\s*\{\s*flex: 0\.95;/)
    expect(source).toMatch(/\.food-table \.recommend-col\s*\{\s*flex: 1\.15;/)
    expect(source).toMatch(/\.food-table \.method-col\s*\{\s*flex: 1\.6;/)
    expect(source).toMatch(/\.food-table \.actual-col\s*\{\s*flex: 0\.7;/)
  })

  it('keeps recommendation selection explicit in the spec modal', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const selectFnMatch = source.match(/function selectRecommendedProduct[\s\S]*?\n}\n/)

    expect(source).toContain('推荐购买渠道')
    expect(source).toContain('确认选择')
    expect(source).toMatch(/function selectRecommendedProduct[\s\S]*modalSelectedRpIndex\.value = Number\(rpIndex\)/)
    expect(selectFnMatch?.[0]).not.toContain('closeSpecModal()')
  })

  it('loads optimized product thumbnails lazily in the recommendation picker modal', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain('getOptimizedProductImageUrl')
    expect(source).toContain(':src="getOptimizedProductImageUrl(rp.imageUrl)"')
    expect(source).toContain(':src="getOptimizedProductImageUrl(currentSpec.imageUrl)"')
    expect(source.match(/class="rp-card-image"[\s\S]{0,120}lazy-load/)?.[0]).toContain('lazy-load')
    expect(source.match(/class="spec-image"[\s\S]{0,120}lazy-load/)?.[0]).toContain('lazy-load')
  })

  /**
   * 2026-09-22：按需求把「去购买」从浅色描边改成实心金色，作为弹窗里最显眼的动作。
   * 「确认选择」仍是墨绿主按钮，两者靠颜色区分（金 = 去购买，墨绿 = 确认选择）。
   */
  /**
   * 2026-09-22 制作单页收敛：
   * 去掉生命阶段标签行、设计来源、三个建议板块；营养标准改用背书卡。
   */
  it('trims the top card to name plus the nutrition standard banner', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 生命阶段标签行删除
    expect(templateSource).not.toContain('life-stage-tag')
    expect(templateSource).not.toContain('class="tags-row"')
    // 设计来源不再出现在页面上
    expect(templateSource).not.toContain('设计来源')
    // 营养标准改成与 DIY 配置页同款的背书卡
    expect(templateSource).toContain('class="standard-card"')
    expect(templateSource).toContain('@tap="toggleStandardExplain"')
    expect(templateSource).toContain('符合 {{ recipeNutritionStandardLabel }}')
    expect(templateSource).toContain('犬营养标准')
    expect(source).toContain('const standardExplainVisible = ref(false)')
    expect(source).toContain('const nutritionStandardExplain = computed')
    expect(source).toContain(
      "import { getNutritionStandardExplain, getNutritionStandardLabel } from '../../utils/label-mapping'",
    )
  })

  it('uses one compact storage/cooking section instead of the old advice cards', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 2026-10-24：三张建议大卡合并成"储存和烹饪"一块，全店统一文案
    expect(templateSource).toContain('储存和烹饪')
    expect(templateSource).toContain('分装建议用食品真空袋抽真空')
    expect(templateSource).not.toContain('烹饪建议')
    expect(templateSource).not.toContain('储存&保质期')
  })

  /**
   * 制作清单里的狗狗信息 / 制作信息改成「标签 + 数值」卡片网格，
   * 不再是一整行用 | 串起来的句子。
   */
  it('renders dog and making info as labelled fact cards', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(templateSource).toContain('class="purchase-facts"')
    expect(templateSource).toContain('class="purchase-facts-grid"')
    expect(templateSource).toContain('class="purchase-fact-label"')
    expect(templateSource).toContain('v-for="fact in dogPurchaseFacts"')
    expect(templateSource).toContain('v-for="fact in makingPurchaseFacts"')
    expect(source).toContain('const dogPurchaseFacts = computed')
    expect(source).toContain('const makingPurchaseFacts = computed')
    // 制作信息只留三个**事实**：每餐重量 / 总袋数 / 总净重
    // （2026-11-01：原来的"总餐数 = 餐次 × 天数"已删除，制作单不再用天数）
    expect(source).toContain("{ label: '每餐重量'")
    expect(source).toContain("{ label: '总袋数'")
    expect(source).toContain("{ label: '总净重'")
    expect(source).not.toContain('const totalMealCount = computed')
    expect(source).not.toContain("{ label: '制作周期'")
    expect(source).not.toContain("{ label: '分装规格'")
    expect(source).not.toContain("{ label: '采购量'")
    expect(source).not.toContain("{ label: '净食材'")
    // 旧的句子式信息块已移除
    expect(templateSource).not.toContain('dog-info-summary')
    expect(templateSource).not.toContain('making-info-summary')
    expect(source).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))')
  })

  /**
   * 补剂入口文案改为「购买预分装补剂」。
   */
  it('labels the supplement entry as pre-packed supplements', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(templateSource).toContain('购买预分装补剂')
    expect(templateSource).not.toContain('一键购买补剂')
  })

  /**
   * 底部操作栏：打印 / 保存 / 分享 三个等宽动作，分享按钮重新绘制。
   */
  /**
   * 2026-09-22：底部固定栏收敛为「购买补剂 / 保存 / 分享」。
   * 原来的「打印」+「保存制作单」合并成一个「保存」，由顾客选保存为图片还是存到收藏夹。
   */
  it('renders the bottom bar as buy, save and an icon-only share action', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    // 保存（合并后）与购买补剂同在固定栏
    expect(templateSource).toContain('@tap="handleSaveMenu"')
    expect(templateSource).toContain('@tap="handleBuySupplements"')
    expect(templateSource).toContain('class="action-btn buy"')
    expect(templateSource).toContain('购买预分装补剂')
    expect(templateSource).toContain('class="action-btn secondary"')
    expect(templateSource).not.toContain('生成图片')
    expect(templateSource).not.toContain('保存制作单')
    expect(templateSource).not.toContain('>打印<')

    // 保存入口给出两个选项
    expect(source).toContain('function handleSaveMenu')
    expect(source).toContain("itemList: ['保存为图片', '保存到我的制作单']")
    expect(source).toContain('已保存到我的制作单')

    // 分享：不再用 ShareButton 组件，也没有中文，图标由 CSS 画出
    expect(templateSource).not.toContain('<ShareButton')
    expect(source).not.toContain("import ShareButton from")
    expect(templateSource).toContain('class="action-btn share"')
    expect(templateSource).toContain('open-type="share"')
    expect(templateSource).not.toContain('share-glyph')
    expect(templateSource).toContain('class="share-icon-tray"')
    expect(templateSource).toContain('class="share-icon-shaft"')
    expect(templateSource).toContain('class="share-icon-head"')
    expect(source).toContain('.action-btn.share {')
    expect(source).toContain('.share-icon-tray {')

    // 保存与购买视觉区分
    expect(source).toContain('.action-btn.buy {')
    expect(source).not.toContain('.action-btn.success {')
  })

  it('highlights the purchase button as a solid gold call to action', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const purchaseButtonBlock = source.match(/\.btn-purchase-sm\s*\{[\s\S]*?\}/)?.[0] || ''
    const confirmButtonBlock = source.match(/\.spec-action-btn-primary\s*\{[\s\S]*?\}/)?.[0] || ''

    // 实心金色 + 白字 + 胶囊圆角 + 高度不低于 68rpx
    expect(purchaseButtonBlock).toContain('background: linear-gradient(140deg, #c79a55 0%, #a97c33 100%)')
    expect(purchaseButtonBlock).toContain('color: #fffdf7')
    expect(purchaseButtonBlock).toContain('border-radius: 999rpx')
    expect(purchaseButtonBlock).toContain('font-weight: 700')
    expect(purchaseButtonBlock).toContain('height: 68rpx')
    // 不再是原来的浅色描边
    expect(purchaseButtonBlock).not.toContain('background: #fbfcf7')
    expect(purchaseButtonBlock).not.toContain('border: 2rpx solid #e5e8d4')

    // 确认选择保持墨绿主按钮，两者不同色
    expect(confirmButtonBlock).toContain('background: linear-gradient(135deg, #1e3a2f 0%, #173026 100%)')
    expect(confirmButtonBlock).toContain('color: #f3eddd')
  })

  it('opens JD mini program for JD promotion URLs and falls back to clipboard copy for other purchase links', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const handlePurchaseStart = source.indexOf('function copyPurchaseLinkToClipboard(')
    const handlePurchaseEnd = source.indexOf('function formatNutritionStateForDisplay(')
    const handlePurchaseBlock = source.slice(handlePurchaseStart, handlePurchaseEnd)

    expect(source).toContain('v-if="rp.purchaseLink?.url"')
    expect(source).toContain('v-if="currentSpec.purchaseLink?.url"')
    expect(handlePurchaseBlock).toContain('resolveJdMiniProgramLaunch(purchaseLink)')
    expect(handlePurchaseBlock).toContain('uni.navigateToMiniProgram({')
    expect(handlePurchaseBlock).toContain('uni.setClipboardData({')
    expect(handlePurchaseBlock).toContain('data: url')
  })

  it('marks pricing previews as DIY sheet usage so procurement source plans do not block sheet generation', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain("pricingPurpose: 'DIY_SHEET'")
  })

  it('shows selected product names and actionable replacement hints in food and supplement rows', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain('selectedProductDisplayText')
    expect(source).toContain('buildSupplementPlanRows(')
    expect(source).toContain('buildSupplementPurchaseLines(')
    expect(source).toContain('formatRecommendationActionLabel(')
    expect(source).toContain('choiceLabel')
    expect(source).toContain('recommend-badge')
    expect(source).toContain('recommend-badge-replace')
    expect(source).toContain('white-space: nowrap')
    expect(source).toContain('text-decoration: none')
    expect(source).toContain('.recommend-main')
    expect(source.match(/\.recommend-main\s*\{[\s\S]*?\}/)?.[0]).toContain('color: #26261f')
    expect(source).not.toContain('recommend-link')
    expect(source).not.toContain('brand-link')
    expect(source).toMatch(/class="recommend-badge"[\s\S]{0,180}@tap\.stop="showSpecModal\(item\)"/)
    expect(source).toContain('#f6efe0')
    expect(source).toContain('#8a6b33')
    expect(source).not.toContain('getRecommendationEntryDisplayText(hasSpecDetail)')
    expect(source).not.toContain('点击查看')
    expect(source).not.toContain('function getFoodRecommendationDisplayText')
    expect(source).not.toContain('function getSupplementSpecDisplayText')
    expect(source).not.toContain('formatSupplementChoiceLabel')
    expect(source).toContain('row.diyPool')
    expect(source).toContain('buildSupplementPurchaseLines(supplementPlan.value)')
  })

  it('does not fall back to standard ingredient fields for food selected products', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const foodBlock = source.match(/const foodItemsDetailed = computed\(\(\) => \{[\s\S]*?\n\}\)\n\n\/\/ 补剂类详细数据/)?.[0] || ''

    expect(foodBlock).toContain('formatFoodSelectedProductDisplayText(selectedRp, item)')
    expect(foodBlock).not.toContain('formatSelectedProductDisplayText(selectedRp || item, item.name)')
    expect(foodBlock).toContain('const purchaseLink = selectedRp?.purchaseLink || undefined')
    expect(foodBlock).toContain('productModel: selectedRp?.productModel')
    expect(foodBlock).toContain('purchaseChannel: selectedRp?.purchaseChannel')
    expect(source).toContain('buildSupplementPlanRows(')
  })

  it('passes food recommended product images into the single-product detail modal', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const foodBlock = source.match(/const foodItemsDetailed = computed\(\(\) => \{[\s\S]*?\n\}\)\n\n\/\/ 补剂类详细数据/)?.[0] || ''

    expect(foodBlock).toContain('imageUrl: selectedRp?.imageUrl')
  })

  it('shows which life-stage version the sheet uses, without live re-checking', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    // 2026-11-02：制作单是冻结记录 —— 只写"这一版是哪一版"，不再实时判定
    expect(source).toContain('版本：')
    expect(source).toContain('lifeStageLabel')
    expect(source).not.toContain('<LifeStageVersionCard')
    expect(source).not.toContain('fetchLifeStageMatch')
    expect(source).not.toContain('useLifeStageVersion')
    expect(source).not.toContain('我已知晓')
  });

  it('uses net food weight for supplement nutrient totals and current storage copy', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain('supplementNutrientBaseWeightG.value')
    // 储存文案：三张建议大卡已删，压缩成图片上的一行
    expect(source).toContain('0-4℃ 冷藏保存 3 天')
    expect(source).not.toContain('0-5℃')
  })

  it('falls back to recipe food items when pricing preview cannot provide ingredient details', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(source).toContain("import {\n  buildFallbackFoodIngredientItems,")
    expect(source).toContain('collectFoodIngredientIdsForRecommendations(')
    expect(source).toContain('const packagePlanTotal = computed(() => getPackagePlanTotal(packagePlan.value))')
    expect(source).toContain('const totalFoodNetWeightG = computed(() => packagePlanTotal.value.totalGrams || dailyIntakeG.value * cycleDays.value)')
    expect(source).toContain('const foodSourceItems = computed(() => {')
    expect(source).toContain('return buildFallbackFoodIngredientItems(recipe.value.items || [], totalFoodNetWeightG.value)')
    expect(source).toContain('...foodSourceItems.value.map((item: any) => buildPurchaseListItem(item))')
    expect(source).toContain('return foodSourceItems.value')
  })

  it('keeps nutrition state out of the raw-material column (2026-10-24)', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const template = source.slice(0, source.indexOf('<script setup'))

    // 数据还在（后台计算要用），但不再拼到原料名后面
    expect(source).toContain('formatNutritionStateForDisplay')
    expect(source).toContain('nutritionStateLabel: formatNutritionStateForDisplay(item)')
    expect(template).not.toContain('item.nutritionStateLabel ?')
    expect(source).toContain('item.preparationMethod || \'-\'')
  })

  it('keeps diy sheets free of customer-facing price preview warnings', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain('pricePreview.value = null')
    expect(source).toContain("pricingPurpose: 'DIY_SHEET'")
    expect(source).not.toContain('getDiySheetPricePreviewWarning')
    expect(source).not.toContain('pricePreviewWarning')
    expect(templateSource).not.toContain('价格预览')
    expect(templateSource).not.toContain('preview-warning-summary')
  })

  it('syncs custom package plans into the diy sheet page, share path, and saved image', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(source).toContain("import { getPackagePlanTotal, type PackagePlanItem } from '../../utils/order-package-plan'")
    expect(source).toContain('const packagePlan = ref<PackagePlanItem[]>([])')
    expect(source).toContain('function parsePackagePlanParam')
    expect(source).toContain('packagePlan.value = parsePackagePlanParam(options.packagePlan)')
    expect(source).toContain('function buildLegacyPackagePlan')
    expect(source).toContain('const packagePlanSummaryText = computed')
    expect(source).toContain('const packagePlanSubText = computed')
    expect(source).toContain('packagePlan: packagePlan.value')
    // 分装大卡已从图片移除，改为「制作信息」里的字段
    expect(source).not.toContain('packagePlan: packagePlanSummaryText.value')
    expect(source).not.toContain('packageSub: packagePlanSubText.value')
    expect(source).toContain('...dogPurchaseFacts.value,')
    expect(source).toContain('...makingPurchaseFacts.value')
    expect(source).toContain('{ columns: 6 }')
    expect(source).toContain('packagePlan=${encodeURIComponent(JSON.stringify(packagePlan.value))}')
    // 分装信息不再以长文案呈现，也不在制作信息里重复
    expect(templateSource).not.toContain('packagePlanSubText')
    expect(templateSource).not.toContain('分装：{{ packagePlanSummaryText }}')
    // 总袋数不展示
    expect(templateSource).not.toContain('共 ')
  })

  it('saves the package plan with the persisted DIY sheet payload', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const autoSaveSource = source.match(
      /async function autoSaveDiySheet\(\)[\s\S]*?\n}\n\n\/\*\*\n \* 服务端补剂候选/,
    )?.[0] || ''
    const manualSaveSource = source.match(
      /async function handleSave\(\)[\s\S]*?\n}\n\n\/\/ 分享配置/,
    )?.[0] || ''

    expect(autoSaveSource).toContain('packagePlan: packagePlan.value')
    expect(manualSaveSource).toContain('packagePlan: packagePlan.value')
  })

  it('仅在点击保存或购买预分装补剂时保存制作单，不在页面加载时自动保存', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const loadDataBody = source.match(
      /async function loadData\(\) \{[\s\S]*?\n\}\n\nfunction buildSupplementSelectionsPayload/,
    )?.[0] || ''
    const saveMenuBody = source.match(
      /function handleSaveMenu\(\) \{[\s\S]*?\n\}\n\nasync function handleSave/,
    )?.[0] || ''
    const buyBody = source.match(
      /async function handleBuySupplements\(\) \{[\s\S]*?\n\}\n\nonMounted/,
    )?.[0] || ''

    expect(loadDataBody).toBeTruthy()
    expect(loadDataBody).not.toContain('autoSaveDiySheet')
    expect(saveMenuBody).toContain('autoSaveDiySheet()')
    expect(saveMenuBody).toContain('handleSave()')
    expect(buyBody).toContain('autoSaveDiySheet()')
    // 已删除制作单的 sheetId 必须清理，避免补剂候选永久失败或下单带失效 ID
    expect(source).toContain('isMissingDiySheetError')
    expect(source).toContain("currentDiySheetId.value = ''")
    expect(source).toContain('pendingSavePromise')
  })

  it('loadPricePreview 以 DIY_SHEET 身份静默拉取明细，不弹成品起订量类错误提示', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const previewBody =
      source.match(/async function loadPricePreview\(\) \{[\s\S]*?\n\}/)?.[0] || ''

    expect(previewBody).toContain("url: '/orders/pricing/preview'")
    expect(previewBody).toContain("pricingPurpose: 'DIY_SHEET'")
    expect(previewBody).toContain('suppressErrorToast: true')
  })

  /**
   * 2026-09-22：设计来源（内部系统名）在页面和制作单图片上都不再出现。
   */
  it('removes the internal design source from both the page and the saved image', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))

    expect(templateSource).not.toContain('设计来源')
    expect(templateSource).not.toContain('{{ recipe.designSource }}')
    expect(source).not.toContain('displayRecipeFormulaSoftwareLabel')
    expect(source).not.toContain('formulaSource')
    expect(source).not.toContain('formatRecipeFormulaSoftwareLabel')
  })

  it('renders the saved diy sheet image as a cooking-first share card', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const canvasSource = readFileSync(
      resolve(process.cwd(), 'src/utils/print-canvas.ts'),
      'utf-8',
    )

    expect(source).toContain('builder.drawBrandHeader({')
    expect(source).toContain("brand: 'Setar赛文的食堂'")
    expect(source).not.toContain("brand: 'seven 的厨房'")
    expect(source).toContain("logoPath: '/static/logo.png'")
    // 图片上不再有卖点与营养标准 Banner（页面保留）
    expect(source).not.toContain('drawSellingPoint')
    expect(source).not.toContain('drawStandardBanner')
    expect(canvasSource).not.toContain('drawSellingPoint')
    expect(canvasSource).not.toContain('drawStandardBanner')
    expect(source).not.toContain('drawShareSummaryCards')
    // 适用阶段标签不再进图片
    expect(source).not.toContain('stages: recipe.value.applicableLifeStages')
    expect(source).toContain("['原料', '产品', getFoodPrepAmountHeaderForPrint(), '部位 / 状态 / 预处理']")
    // 2026-10-18：采购量删掉后，纸质单这一列只印净用量（原来印"净重 / 建议采购量"两个数）
    expect(source).not.toContain('actualAmountStr')
    expect(source).toContain('item.netAmountStr')
    expect(source).toContain('item.recommendedPrintText')
    // 目标补充量（单位并入表头，支持换行防溢出）排在 制作单总量 之前
    expect(source).toContain("['目标营养素', '产品 / 规格', '目标补充量（每kg食材）', '制作单总量']")
    expect(source).not.toContain("['目标营养素', '已选商品 / 规格', '添加总量', '目标补充量']")
    expect(source).toContain('wrapColumns: [true, true, true, false]')
    expect(canvasSource).not.toContain("displayText = cell.substring(0, 8) + '..'")
    expect(source).toContain('builder.drawSupplementNotice(')
    expect(source).toContain('营养补充剂的制作单总量与产品严格匹配')
    expect(source).not.toContain('drawImportantTipsSection')
    expect(source).toContain("builder.drawSectionTitle('储存和烹饪')")
    expect(source).not.toContain("['原料名称', DIY_SHEET_FOOD_RECOMMENDATION_LABEL, '部位 / 状态 / 预处理', '采购量']")
    expect(source).not.toContain("['原料名称', '备料量', '部位 / 状态 / 预处理', DIY_SHEET_FOOD_RECOMMENDATION_LABEL]")
    expect(source).not.toContain('builder.drawTags(tags)')
    expect(source).not.toContain('builder.drawInfoCard([')

    expect(canvasSource).toContain('drawBrandHeader(options:')
    expect(canvasSource).toContain('private drawAvatarFallbackLogo(')
    expect(canvasSource).toContain('private drawSchnauzerAvatarPlaceholder(')
    expect(canvasSource).toContain('this.drawAvatarFallbackLogo(options.logoPath, avatarX, avatarY, avatarSize)')
    expect(canvasSource).toContain('品牌logo头像占位')
    expect(canvasSource).toContain("console.warn('[PrintCanvas] 绘制狗狗头像失败，使用品牌logo占位:', error)")
    expect(canvasSource).not.toContain('this.drawSchnauzerAvatarPlaceholder(avatarX, avatarY, avatarSize)')
    expect(canvasSource).not.toContain('使用占位头像')
    // 品牌徽标：白底胶囊 + 墨绿字，logo 才能看得清
    expect(canvasSource).toContain('const logoSize = 42')
    expect(canvasSource).toContain('const brandGap = 10')
    expect(canvasSource).toContain('const badgeHeight = 58')
    expect(canvasSource).toContain('const badgePadX = 18')
    expect(canvasSource).toContain("this.ctx.setFillStyle('rgba(255,255,255,0.95)')")
    expect(canvasSource).toContain("this.ctx.setFillStyle('#1e3a2f')")
    expect(canvasSource).toContain('头像徽章')
    expect(canvasSource).toContain('简化毛发')
    expect(canvasSource).toContain('微笑嘴巴')
    expect(canvasSource).not.toContain('眉毛')
    expect(canvasSource).not.toContain('胡须层次')
    expect(canvasSource).toContain('this.ctx.drawImage(')
    expect(canvasSource).toContain('options.logoPath,')
    expect(canvasSource).toContain('const brandCenterX = this.canvasWidth / 2')
    // 新版构建方法
    expect(canvasSource).toContain('drawFactCards(')
    expect(canvasSource).toContain('drawNote(text: string)')
    expect(canvasSource).toContain('autoHeight?: boolean')
    expect(canvasSource).toContain('drawSupplementNotice(text: string)')
    // 旧版大卡已下线
    expect(canvasSource).not.toContain('drawShareSummaryCards')
    expect(canvasSource).not.toContain('drawImportantTipsSection')
    expect(canvasSource).not.toContain('drawInfoCard')
    expect(canvasSource).not.toContain('drawTipsCards')
    // 配色换成品牌色
    expect(canvasSource).toContain('BORDER: \'#e5e8d4\'')
    expect(canvasSource).not.toContain('#1890ff')
  })

  it('uses the configured DIY sheet header background image when generating the saved image', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const canvasSource = readFileSync(
      resolve(process.cwd(), 'src/utils/print-canvas.ts'),
      'utf-8',
    )

    expect(source).toContain("const diySheetHeaderBgImageUrl = ref('')")
    expect(source).toContain('res.data.diySheetHeaderBgImageUrl')
    expect(source).toContain('resolveCanvasImageInfo(diySheetHeaderBgImageUrl.value)')
    expect(source).toContain('backgroundImage: headerBackground')

    expect(canvasSource).toContain('backgroundImage?: CanvasImageInfo')
    expect(canvasSource).toContain('private drawBrandHeaderBackground(')
    expect(canvasSource).toContain('this.drawCoverImage(options.backgroundImage')
    // 头部压暗层用品牌墨绿；没有底图时不叠加（底色本身就是品牌渐变）
    expect(canvasSource).toContain('if (!usedImage) {')
    expect(canvasSource).toContain("[0, 'rgba(23, 48, 38, 0.16)']")
    expect(canvasSource).toContain("[1, 'rgba(20, 40, 32, 0.74)']")
    expect(canvasSource).toContain('overlayStops.forEach')
    // 旧的蓝紫压暗层（会把品牌绿完全盖住）不能回来
    expect(canvasSource).not.toContain('26, 135, 219')
    expect(canvasSource).not.toContain('50, 75, 173')
    expect(canvasSource).not.toContain('88, 55, 151')
    // 海报式头部：品牌徽标缩小成顶部胶囊，主标题是整张图最大的一行
    expect(canvasSource).toContain('const logoSize = 42')
    expect(canvasSource).toContain('const headerHeight = 384')
    // 纵向按固定栅格排：头像行 / 标题 / 卖点 / 金线互不重叠
    expect(canvasSource).toContain('const avatarY = 150')
    expect(canvasSource).toContain('this.ctx.fillText(options.title, avatarX, 296)')
    expect(canvasSource).toContain('this.ctx.fillRect(avatarX, 356, 110, 5)')
    expect(canvasSource).toContain('this.FONT_SIZES.TITLE + 10')
    // 一句话卖点回到头部（金色小字，限一行）
    expect(canvasSource).toContain('sellingPoint?: string')
    expect(canvasSource).toContain('if (options.sellingPoint)')
    expect(canvasSource).toContain("this.ctx.setFillStyle('#e6d3a8')")
    expect(source).toContain('sellingPoint: recipe.value.sellingPoint')
    // 头部大图优先用食谱封面照片
    expect(source).toContain('const coverUrl = recipe.value.coverImageUrl')
    expect(source).toContain('resolveCanvasImageInfo(coverUrl)')
    expect(canvasSource).toContain('private roundRect(')
    expect(canvasSource).not.toContain('const logoSize = 58')
  })

  /**
   * 2026-10-18（老板定）：**采购量整条线删掉**。
   *
   * 原来这一列是「建议采购量」= 净用量 × (1 + 损耗率)，
   * 现在只给**净用量**，买多少让顾客自己判断。
   *
   * 理由：损耗率是经验估算，不同食材差很多（肉几乎不损耗、叶菜损耗大），
   * 乘进去当"建议采购量"给顾客，等于用估算冒充精算。
   */
  it('★ 只给净用量，不给采购量（损耗整条线删掉）', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = source.slice(0, source.indexOf('<script setup'))
    const canvasSource = readFileSync(
      resolve(process.cwd(), 'src/utils/print-canvas.ts'),
      'utf-8',
    )

    // 页面与纸质单都不出现「损耗率 / 备料量（含 X% 损耗）」
    expect(templateSource).not.toContain('损耗率')
    expect(templateSource).not.toContain('制作损耗率')
    expect(source).not.toContain('备料量（含')
    expect(source).not.toContain('formatRecipeLossRatePercent()')

    // 列头只叫「净重」
    expect(templateSource).toContain('净重')
    expect(templateSource).not.toContain('建议采购量')
    expect(source).toContain("return '净重'")

    // 只用净用量，不再有采购量相关的一切
    expect(source).toContain('netAmountStr')
    expect(source).not.toContain('actualAmount')
    expect(source).not.toContain('lossRate')
    expect(source).not.toContain('globalSupplementLossRate')
    expect(templateSource).not.toContain('建议采购合计')
    expect(templateSource).not.toContain('建议采购量已计算制作损耗')
    // 合计行改成「合计净重」
    expect(templateSource).toContain('合计净重')
    // 2026-10-24：这句"买多少你自己判断"已按老板要求拿掉
    expect(templateSource).not.toContain('要买多少，你自己判断')

    // 取整到「好买的量」
    expect(source).toContain('function formatPurchaseAmount')
    expect(source).toContain('return `${Math.ceil(amount / 5) * 5}g`')
    expect(source).toContain('function formatFoodPrepAmountForPrint')
    expect(source).toContain('return formatPurchaseAmount(amount)')

    // 图片上的建议卡已下线，储存提示改成一行文字
    expect(canvasSource).not.toContain('const sectionHeight = 176')
    expect(canvasSource).not.toContain('const tipMaxLines')
    expect(source).toContain("builder.drawSectionTitle('储存和烹饪')")
    expect(canvasSource).not.toContain("tip.content.join('；')")
    expect(canvasSource).not.toContain('tipMaxLines[index] || 2')
  })
})

/**
 * 自定义分装下的「真实覆盖天数」（2026-09-24）
 *
 * 背景：启用自定义分装后，食物总量由**包规**决定（recipe-diy 页也提示
 * 「上方天数选择暂不生效」）。若补剂下单页仍拿用户选的天数，
 * 会显示错误的天量，服务端「总天数 ≤ 效期安全线」的校验也会跟着算错。
 */
describe('制作单：不再使用天数（2026-11-01）', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
    'utf-8',
  )
  const template = source.slice(0, source.indexOf('<script setup'))

  it('★ 标题不再写「X 天鲜食计划」', () => {
    expect(source).not.toContain('天鲜食计划')
    expect(source).toContain('鲜食制作单')
  })

  it('★ 制作信息用「总袋数」这个事实，不再用 餐次 × 天数 推算', () => {
    expect(source).toContain("{ label: '总袋数'")
    expect(source).not.toContain('总餐数')
    expect(source).not.toContain('totalMealCount')
    expect(source).not.toContain('mealsPerDay * cycleDays')
  })

  it('★ 保存制作单、价格预览、补剂草稿都不再带天数', () => {
    expect(source).not.toContain('cycleDays: cycleDays.value')
    expect(source).not.toContain('cycleDays: effectiveCycleDays')
    expect(source).not.toContain('effectiveCycleDays')
    // 补剂草稿里不许再出现"天数"字段（2026-11-02 只允许带 packageCycleDays：
    // 那是"当初点了哪一档"的界面记忆，不参与任何计算）
    expect(source).not.toMatch(/saveSupplementPurchaseDraft\(\{[\s\S]{0,400}?\n\s*cycleDays:/)
  })

  it('★ 分享链接不再带天数', () => {
    expect(source).not.toContain('&cycleDays=')
  })

  it('★ 只保留老单兼容：老链接里的天数仍然能读', () => {
    // 老分享链接可能还带着 cycleDays，读不到时要能退回默认值，不能 NaN
    expect(source).toContain("parseInt(options.cycleDays || '7')")
    expect(source).toContain('dailyIntakeG.value * cycleDays.value')
  })
})

/**
 * 2026-10-24 老板定的制作单改版
 *
 * 制作步骤/储存烹饪是新板块；合计净重 0 是真实 bug；
 * 客服改成底栏最左侧的圆形图标。这三条都要锁住。
 */
describe('DIY制作单 · 2026-10-24 改版', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
    'utf-8',
  )
  const template = source.slice(0, source.indexOf('<script setup'))

  it('新增制作步骤与储存和烹饪，并优先读结构化步骤', () => {
    expect(template).toContain('制作步骤')
    expect(template).toContain('储存和烹饪')
    expect(source).toContain('displaySteps')
    expect(source).toContain('productionStepsList')
    // 旧的「制作流程」不再作为标题
    expect(template).not.toContain('制作流程')
  })

  it('合计净重加的是 netAmount，不再加不存在的 theoreticalAmount', () => {
    expect(source).toContain('Number(item.netAmount) || 0')
    expect(source).not.toContain('sum + item.theoreticalAmount')
  })

  it('客服是底栏最左侧的图标入口，不再放在内容末尾', () => {
    expect(template).toContain('class="bottom-actions"')
    expect(template).toContain('bar-icon')
    expect(template).not.toContain('sheet-service')
  })
})

/**
 * 2026-10-24 第二轮：食物净重弹窗移除、补剂总量改名、商品弹窗交互。
 */
describe('DIY制作单 · 2026-10-24 第二轮', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
    'utf-8',
  )
  const template = source.slice(0, source.indexOf('<script setup'))

  it('食材净重不再弹用量详情，补剂保留营养信息弹窗', () => {
    expect(template).not.toContain('用量详情')
    expect(source).not.toContain('showAmountDetailModal')
    expect(template).toContain('营养信息')
    expect(template).toContain('showNutritionInfoModal')
  })

  it('补剂总量改叫制作单总量，弹窗不再展示营养素总量', () => {
    expect(template).toContain('制作单总量')
    expect(template).not.toContain('营养素总量')
    const nutrientSource = readFileSync(
      resolve(process.cwd(), 'src/utils/supplement-nutrients.ts'),
      'utf-8',
    )
    expect(nutrientSource).toContain('每公斤食材添加')
  })

  it('商品卡片：勾选态、确认选择、无图/有图两套按钮布局', () => {
    expect(template).toContain('rp-card-check')
    expect(template).toContain('confirmProductSelection')
    expect(template).toContain('rp-card-actions--row')
    expect(template).toContain('rp-card-actions--stacked')
    // 底部取消/确认选择不再出现
    expect(template).not.toContain('spec-actions')
    // 图片加载前有骨架
    expect(template).toContain('rp-card-image-skeleton')
  })

  it('“不想自己做”在储存和烹饪上方', () => {
    const finishedAt = template.indexOf('finished-food-card')
    const storageAt = template.indexOf('storage-cooking-section')
    expect(finishedAt).toBeGreaterThan(-1)
    expect(storageAt).toBeGreaterThan(-1)
    expect(finishedAt).toBeLessThan(storageAt)
  })

  /**
   * 2026-11-17 顾客反馈：补剂候选整块不显示。
   *
   * 根因是入口带的食谱编号是历史旧号，详情按系列解析到了另一份编号，
   * 制作单却存着「旧编号 + 新版本」，补剂接口查不到这个组合 → 400。
   * 往后存单、算价、取补剂计划必须统一用详情解析出来的那份编号。
   */
  it('补剂计划 / 制作单 / 算价统一使用详情解析出来的食谱编号', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(page).toContain('const resolvedRecipeId = ref(')
    expect(page).toContain(
      'const effectiveRecipeId = computed(() => resolvedRecipeId.value || recipeId.value)',
    )
    expect(page).toContain('resolvedRecipeId.value = String(res.data.id || ')
    expect(page).toContain('url: `/recipes/${effectiveRecipeId.value}/supplement-plan`')
    // 存单（自动 + 手动）与下单草稿都用同一个编号
    expect(page).toContain('recipeId: effectiveRecipeId.value,')
    expect(page).not.toContain('recipeId: recipeId.value,')
    // 先拿到详情再算价，避免价格预览按旧编号取到另一版
    const recipeLoadAt = page.indexOf('await loadRecipe()')
    const priceLoadAt = page.indexOf('      loadPricePreview(),')
    expect(recipeLoadAt).toBeGreaterThan(-1)
    expect(priceLoadAt).toBeGreaterThan(recipeLoadAt)
  })

  /**
   * 2026-11-17：合并重复食谱编号后，旧编号会查不到食谱。
   * 客户端当时只剩 URL 里的旧编号，硬存会写出一张「无名称、0 行清单」的空制作单
   * （当天在线上真实发生过一张）。食谱没加载成功时必须跳过保存。
   */
  it('食谱没加载成功时不保存制作单', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    const autoSaveAt = page.indexOf('async function autoSaveDiySheet')
    const autoSaveGuardAt = page.indexOf("if (!recipe.value?.id) return ''")
    expect(autoSaveGuardAt).toBeGreaterThan(autoSaveAt)
    // 手动保存也要挡，并给一句人话提示
    expect(page).toContain("if (!recipe.value?.id) {")
    expect(page).toContain('食谱没加载出来，请从食谱列表重新打开')
  })

  it('「订购成品」也用解析后的编号（入口带旧编号时不跳 404 成品页）', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )

    expect(page).toContain('buildFinishedFoodOrderUrl(effectiveRecipeId.value')
    expect(page).not.toContain('buildFinishedFoodOrderUrl(recipeId.value')
  })

  /**
   * 2026-11-18 顾客反馈：制作单里的补剂「好像没有办法换」。
   *
   * 三个断点，缺一个都换不成：
   * 1. 选择要按「行」的编号存（recipeItemId）。补剂行原来没带 selectionKey，
   *    弹窗退回用「当前产品编号」当键，存进去永远读不出来，换完还是原来那款。
   * 2. 弹窗里每张商品卡都要有「确认选择」。原来只有「有图」那套布局把它藏了，
   *    于是同一个弹窗里有的卡能确认、有的卡不能 —— 能不能换取决于有没有商品图。
   * 3. 入口不能只有产品名旁边那颗小徽章：产品名所在的整格都该能点开选择弹窗。
   *
   * 2026-11-19 审核补齐：断言必须能抓住回退。原来「selectedRPIndex:」和
   * 「正好 4 颗按钮」两条在旧代码上也成立（恒真），「整格可点」只要求命中一次
   * （删掉补剂格仍能命中食材格）。
   */
  it('补剂换款：按行保存选择、每张卡都能确认、产品格整块可点', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const templateSource = page.slice(0, page.indexOf('<script setup'))

    // 1. 补剂行带上「行」选择键（读表只认 recipeItemId，键错了换完等于没换）
    const supplementBlock = page.match(
      /const supplementItemsDetailed = computed\(\(\) => \{[\s\S]*?\n\}\)\n/,
    )?.[0] || ''
    expect(supplementBlock).toContain('selectionKey: row.recipeItemId')

    // 2. 弹窗打开时按行里当前选中的那款打勾（旧代码读的是另一张下标表）
    const showSpecFn = page.match(/function showSpecModal\(item: any\) \{[\s\S]*?\n\}\n/)?.[0] || ''
    expect(showSpecFn).toContain('item.selectedRPIndex')

    // 3. 四颗「确认选择」都不带 v-if：不再按补剂类型/有没有图决定显不显示
    expect(templateSource).not.toContain("currentSpec.type !== 'SUPPLEMENT'")
    const confirmButtons = (templateSource.match(/<button[\s\S]*?<\/button>/g) || []).filter(
      (tag) => tag.includes('class="btn-confirm-select"'),
    )
    expect(confirmButtons).toHaveLength(4)
    for (const tag of confirmButtons) {
      expect(tag).not.toContain('v-if')
    }

    // 4. 食材格和补剂格都能整格点开弹窗（只命中一次 = 补剂入口又没了）
    const tapCells =
      templateSource.match(
        /class="row-item (?:recommend-col|brand-col) recommend-choice"\s+@tap\.stop="showSpecModal\(item\)"/g,
      ) || []
    expect(tapCells).toHaveLength(2)
  })

  /**
   * 2026-11-19 审核：单商品布局原来只 closeSpecModal()，补剂候选只有 1 个时
   * 「确认选择」既不保存、也不提示下架原因 —— 等于又一次"点了没反应"。
   */
  it('单商品布局的确认也走同一套：下架给提示、能存就保存', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const confirmSingleFn =
      page.match(/function confirmSingleProductSelection\(\)[\s\S]*?\n\}\n/)?.[0] || ''

    expect(confirmSingleFn).toContain('confirmRecommendedProductSelection()')
    expect(confirmSingleFn).not.toContain('closeSpecModal()')
  })

  /**
   * 2026-11-19 审核：下架原因来自后端内部算量（例："展示单位「g」无法与库存
   * 基准单位 mg 1:1 对应"），不能直接弹给顾客；只打日志，界面给一句人话。
   */
  it('下架补剂只给顾客一句人话，内部原因进日志', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/diy-sheet/index.vue'),
      'utf-8',
    )
    const confirmFn =
      page.match(/function confirmRecommendedProductSelection\(\)[\s\S]*?\n\}\n/)?.[0] || ''

    expect(confirmFn).toContain('option.available === false')
    expect(confirmFn).toContain('console.warn')
    // 后端原因只能进日志，不能当提示语直接弹给顾客
    expect(confirmFn).not.toContain('title: option.unavailableReason')
    expect(confirmFn).toContain('暂时不可选')

    // 弹窗里下架款要有角标，别等点了确认才被拒
    const templateSource = page.slice(0, page.indexOf('<script setup'))
    expect(templateSource).toContain('rp-card-unavailable')
    expect(templateSource).toMatch(/rp-card-unavailable[\s\S]{0,80}暂不可选/)
  })
})
