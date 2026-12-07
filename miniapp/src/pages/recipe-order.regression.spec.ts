import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('recipe-order phase one UI contract', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/recipe-order/index.vue'),
    'utf-8',
  );
  const templateSource = source.slice(0, source.indexOf('<script setup'));
  /** 2026-11-01：天数/分装的界面搬进了共享组件，界面断言跟着去那边 */
  const packagePlanComponentSource = readFileSync(
    resolve(process.cwd(), 'src/components/package-plan/QuickCyclePackagePlan.vue'),
    'utf-8',
  );
  /** 2026-11-07：狗狗选择 + 六项读数也搬进了共享组件 */
  const dogPanelComponentSource = readFileSync(
    resolve(process.cwd(), 'src/components/dog/DogContextPanel.vue'),
    'utf-8',
  );
  const pagesJsonSource = readFileSync(
    resolve(process.cwd(), 'src/pages.json'),
    'utf-8',
  );

  it('exposes the three default order cycles and no custom days input', () => {
    expect(source).toContain('ORDER_CYCLE_OPTIONS');
    expect(source).not.toContain('customDays');
    expect(source).not.toContain('自选');
  });

  it('uses packagePlan instead of single packageCount/packageSpecG payload only', () => {
    expect(source).toContain('packagePlan');
    // 2026-11-02：采购方案已整体下线，下单/预览不再携带 ingredientSourcePlan
    expect(source).not.toContain('ingredientSourcePlan');
  });

  it('does not expose quick meal-size editing controls', () => {
    expect(source).not.toContain('startEditPerMeal');
    expect(source).not.toContain('修改</button>');
    expect(source).not.toContain('重置</button>');
  });

  it('ties package plan readiness to the selected dog', () => {
    expect(source).toContain('packagePlanDogId');
    expect(source).toContain('isPackagePlanReadyForDog');
    expect(source).toContain('packagePlanDogId.value = null');
    // 2026-10-18：分装状态移到 composable，`packagePlanDogId` 由它按 dogId() 回调写入
    expect(source).toContain('dogId: () => selectedDogId.value');
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('packagePlanDogId.value = dogId?.() ?? null');
  });

  it('uses normalized package rows for totals, preview, and checkout storage', () => {
    expect(source).toContain('normalizedPackagePlan');
    expect(source).toContain('packagePlan: normalizedPackagePlan.value');
    expect(source).not.toContain('packagePlan: packagePlan.value,');
    // 2026-11-01：总量、摘要、校验文案统一在 composable 里算（两页一份口径）
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('getPackagePlanTotal(normalizedPackagePlan.value)');
  });

  it('sends legacy pricing preview fields alongside packagePlan for production API compatibility', () => {
    expect(source).toContain('function buildPricingPreviewItem');
    expect(source).toContain('quantityG: Math.round(totalGrams.value)');
    expect(source).toContain('packageCount: totalPackages.value');
    expect(source).toContain('packageSpecG: getPrimaryPackageSpecG(normalizedPackagePlan.value)');
    expect(source).toContain('cycleDays: selectedCycleDays.value');
  });

  it('debounces package input-driven price preview refreshes', () => {
    expect(source).toContain('pricePreviewDebounceTimer');
    expect(source).toContain('function schedulePricePreview');
    expect(source).toContain('clearTimeout(pricePreviewDebounceTimer');
    expect(source).toContain('schedulePricePreview()');
  });

  it('invalidates stale preview state before debounced package row repricing', () => {
    /**
     * 2026-10-18：分装的三个变更函数移入 `usePackagePlan`，
     * 但「改分装 → 重新算价」**不能跟着丢** —— 丢了顾客会按旧价格下单。
     *
     * 所以 composable 暴露 `onPlanChanged` 回调，本页把它接到
     * `invalidatePackagePlanPricingPreview()` + `schedulePricePreview()`。
     *
     * 断言改成盯**这条接线还在**，而不是盯函数体位置。
     */
    expect(source).toContain('function invalidatePackagePlanPricingPreview');
    expect(source).toContain('pricingPreviewRequestSeq += 1');
    expect(source).toContain('resetPricePreviewState()');

    const wiring = source.slice(
      source.indexOf('onPlanChanged'),
      source.indexOf('onPlanChanged') + 260,
    );
    expect(wiring).toContain('invalidatePackagePlanPricingPreview()');
    expect(wiring).toContain('schedulePricePreview()');
    // 顺序：先作废旧预览，再排新的
    expect(wiring.indexOf('invalidatePackagePlanPricingPreview()'))
      .toBeLessThan(wiring.indexOf('schedulePricePreview()'));
  });

  it('stores cooking method for checkout display', () => {
    expect(source).toContain("uni.setStorageSync('direct_buy_order_config'");
    expect(source).toContain('dogId: selectedDog.value?.id || selectedDogId.value');
    expect(source).toContain('recipeId: recipeId.value');
    expect(source).not.toContain('preparationMethod');
    expect(source).toContain("cookingMethod: cookingMethod.value || 'RAW'");
  });

  it('presents the redesigned purchase decision sections in order', () => {
    // 2026-09-21：「说明」这一行标题已按需求删除，两张说明卡片直接跟在「交付与保障」之后。
    const sectionOrder = [
      'recipe-info-section',
      '<DogContextPanel',
      '快速选择备餐天数',
      '原料明细',
      '交付与保障',
      'product-explanation-card',
      'bottom-bar',
    ];

    const positions = sectionOrder.map((text) => templateSource.indexOf(text));
    positions.forEach((position, index) => {
      expect(position, `${sectionOrder[index]} should exist`).toBeGreaterThan(-1);
    });

    for (let index = 1; index < positions.length; index += 1) {
      expect(
        positions[index],
        `${sectionOrder[index]} should appear after ${sectionOrder[index - 1]}`,
      ).toBeGreaterThan(positions[index - 1]);
    }

    expect(pagesJsonSource).toContain('"navigationBarTitleText": "订购成品"');
    expect(pagesJsonSource).not.toContain('"navigationBarTitleText": "成品配置页面"');
    expect(templateSource).toContain('去结算');
    expect(templateSource).not.toContain('去确认订单');
    expect(templateSource).not.toContain('立即下单');
    expect(templateSource).not.toContain('保存采购及分装配置');
    expect(templateSource).not.toContain('订购天数');
    expect(templateSource).not.toContain('原料采购来源');
    expect(templateSource).not.toContain('产品说明');
  });

  it('uses the shared version bar under the dog card instead of a top dropdown', () => {
    expect(templateSource).not.toContain('recipe-life-stage-picker');
    expect(templateSource).not.toContain('toggleLifeStageDropdown');
    expect(templateSource).not.toContain('lifeStageDropdownVisible');
    expect(templateSource).toContain('<LifeStageVersionBar');
    expect(templateSource).toContain(':state="lifeStageState"');
    expect(templateSource).toContain('<LifeStageVersionSheet');
    expect(templateSource).toContain('@select="switchLifeStageVersion"');

    const dogIndex = templateSource.indexOf('dog-profile-context');
    const barIndex = templateSource.indexOf('<LifeStageVersionBar');
    expect(barIndex).toBeGreaterThan(dogIndex);
    expect(source).not.toContain('const lifeStageDropdownVisible = ref(false)');
  });

  it('auto-follows the dog and marks only user choices as manual', () => {
    expect(source).toContain('const manualLifeStage = ref(');
    expect(source).toContain("data.manual = manualLifeStage.value ? 'true' : 'false'");
    expect(source).toContain('data.dogId = selectedDogId.value');
    expect(source).toContain('async function switchLifeStageVersion');

    // 换狗要清掉手动选择并重新加载菜谱（版本跟着狗走）
    const selectDogSource = source.match(/async function selectDog\([\s\S]*?\n}\n/)?.[0] || '';
    expect(selectDogSource).toContain("manualLifeStage.value = ''");
    expect(selectDogSource).toContain('loadRecipeDetail()');
    expect(selectDogSource).toContain('loadDogCalcResult(');
  });

  it('confirms only high-risk mismatches, once per order', () => {
    expect(source).toContain("lifeStageRisk.value === 'HIGH'");
    expect(source).toContain('acknowledgedForOrder');
    expect(source).toContain('confirmLifeStageMismatch');
    expect(source).not.toContain('dismissWarning');
    expect(templateSource).not.toContain('我已知晓');
    // 换狗/换版都要让上一次确认作废
    const switchSource = source.match(/async function switchLifeStageVersion[\s\S]*?\n}\n/)?.[0] || '';
    expect(switchSource).toContain('acknowledgedForOrder.value = false');
  });

  it('defaults the selected dog from repurchase, detail handoff, cached dog, then first dog', () => {
    const mountedSource = source.match(/onMounted\(async \(\) => \{[\s\S]*?\n}\)/)?.[0] || '';
    const loadDogsSource = source.match(
      /async function loadDogs\([^)]*\)[\s\S]*?\n}\n\n\/\/ ========== 生命阶段校验逻辑 ==========/
    )?.[0] || '';

    expect(source).toContain("const detailHandoffDogId = ref('')");
    expect(mountedSource).toContain("detailHandoffDogId.value = currentPage.options?.dogId || ''");
    expect(loadDogsSource).toContain('const preferredDogId = autoConfigParams.value.dogId || detailHandoffDogId.value || uni.getStorageSync(\'dogId\') || \'\'');
    expect(loadDogsSource).toContain('const preferredDog = dogs.value.find(d => d.id === preferredDogId) || dogs.value[0]');
    expect(loadDogsSource).toContain('selectDog(preferredDog.id)');
  });

  it('classifies the top recipe, dog feeding, and package blocks without repeated package summaries', () => {
    expect(templateSource).not.toContain('食谱信息');
    expect(templateSource).toContain('营养标准');
    expect(templateSource).toContain('犬营养标准');
    expect(templateSource).not.toContain('档案依据');
    expect(source).not.toContain('dogProfileSummaryText');
    expect(templateSource).not.toContain('主食能量');
    expect(templateSource).toContain('packagePlanInlineSummaryText');
    expect(source).toContain('isCustomPackagePlan');
    expect(source).toContain('cancelCustomPackagePlan');
    expect(source).toContain('请先取消自定义分装后再选择天数');
    expect(source).toContain('packagePlanValidationMessage');
    expect(source).toContain('if (packagePlanValidationMessage.value) return');
    // 2026-10-18：新增行的默认克数在 composable 里
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('Math.max(MIN_PACKAGE_SPEC_G');
    // 2026-11-01：界面在共享组件里（两页同一份）
    expect(packagePlanComponentSource).toContain("{{ editorOpen ? '取消自定义' : '自己定分装' }}");
    expect(packagePlanComponentSource).toContain(':class="{ active: !isCustom && cycleDays === days, disabled: isCustom }"');
    expect(packagePlanComponentSource).toContain('v-if="warnings.length > 0"');
    expect(packagePlanComponentSource).toContain('{{ warning }}');
    // 校验口径（每袋下限）在 composable 里，组件只负责显示
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('每袋重量不能少于 ${MIN_PACKAGE_SPEC_G}g');
    expect(source).not.toContain('packageSpecG: Math.max(MIN_PACKAGE_SPEC_G, Math.floor(Number(row.packageSpecG) || MIN_PACKAGE_SPEC_G))');
    // 2026-11-07：选狗 + 六项读数搬进共享组件（三页同一份），页面只传数据
    expect(templateSource).toContain('<DogContextPanel');
    expect(templateSource).toContain(':dogs="dogs"');
    expect(templateSource).toContain(':selected-id="selectedDogId"');
    expect(templateSource).toContain(':state="dogPanelState"');
    expect(templateSource).toContain(':daily-intake-g="displayDailyIntakeG"');
    expect(templateSource).toContain(':per-meal-g="perMealG"');
    expect(templateSource).toContain('@select="selectDog"');
    expect(templateSource).toContain('@create-dog="goToCreateDog"');
    expect(templateSource).toContain('@retry="retryDogsLoad"');
    expect(source).toContain("import DogContextPanel from '@/components/dog/DogContextPanel.vue'");
    // 页面里不再自己拼六项（以前两页各一份，已经漂移出“296g/天”）
    expect(source).not.toContain('const dogProfileFacts = computed');
    expect(source).not.toContain('function calculateDogAgeText');
    expect(templateSource).not.toContain('order-dog-chip');
    expect(templateSource).not.toContain('dog-profile-facts');
    // 空档案 / 加载失败也归组件；判断留在页面，且失败优先于空
    expect(source).toContain("if (dogsLoadFailed.value) return 'error'");
    expect(source).toContain("if (dogsLoading.value) return 'loading'");
    expect(source).toContain("if (dogs.value.length === 0) return 'empty'");
    expect(source).toContain('avatarUrl?: string');
    expect(source).not.toContain('dogPickerOptions');
    expect(source).not.toContain('onDogPickerChange');
    expect(source).not.toContain("].join(' ｜ ')");
    expect(source).toContain('.standard-card');
    expect(source).toContain('align-items: center;');
    expect(source).toContain('text-align: center;');
    // 2026-11-01：按钮文案改成顾客话术，且搬进共享组件
    expect(packagePlanComponentSource).toContain('>再加一种分装</button>');
    expect(templateSource).not.toContain('>添加规格</button>');
    // 起订量提示改为老板定稿文案（1000g 最小制作重量）
    expect(source).toContain('1000g为最小制作重量，请确保订单总重大于1000g。');
    expect(source).toContain('getNutritionStandardExplain');
    // 2026-11-07：年龄/性别口径跟着六项搬进共享组件
    expect(dogPanelComponentSource).toContain('function dogAgeText');
    expect(dogPanelComponentSource).toContain("MALE: '弟弟'");
    expect(dogPanelComponentSource).toContain("FEMALE: '妹妹'");
    expect(dogPanelComponentSource).toContain('return `${Math.floor(months / 12)}岁`');
    expect(dogPanelComponentSource).not.toContain("MALE: '男孩'");
    expect(dogPanelComponentSource).not.toContain("FEMALE: '女孩'");
    expect(dogPanelComponentSource).not.toContain('restMonths > 0 ? `${years}岁${restMonths}个月`');
    expect(source).not.toContain('`姓名 ${selectedDog.value.name}`');
    expect(source).not.toContain('`年龄 ${calculateDogAgeText(selectedDog.value)}`');
    expect(source).not.toContain('`性别 ${getDogGenderLabel(selectedDog.value.gender)}`');
    expect(source).not.toContain('`体重 ${selectedDog.value.currentWeightKg}kg`');
    expect(source).not.toContain('`每日餐数 ${selectedDog.value.mealsPerDay}餐/天`');
    expect(source).not.toContain("].join(' / ')");
    expect(templateSource).not.toContain('修改分装方案');
    expect(templateSource).not.toContain('package-plan-preview');
    expect(templateSource).not.toContain('package-preview-row');
    expect(templateSource).not.toContain('<text class="title-text">参考饭量</text>');
    expect(templateSource).not.toContain('狗狗档案与饭量参考');
    expect(templateSource).not.toContain('当前分装方案');
    expect(templateSource).not.toContain('分装方案</text>');
    expect(templateSource).not.toContain('（总净重）');
    expect(templateSource).not.toContain('每日主食能量');
    expect(templateSource).not.toContain('本食谱每日建议饭量');
    expect(templateSource).not.toContain('查看计算过程');
    expect(templateSource).not.toContain('可自定义');
    expect(templateSource).not.toContain('系统已按 {{ selectedCycleDays }} 天生成');
    expect(templateSource).not.toContain('总袋数');
    expect(templateSource).not.toContain('预计可喂');
    expect(templateSource).not.toContain('订单总量由分装明细自动汇总');
  });

  it('clears default cycle selection while editing a custom package plan', () => {
    // 2026-10-18：分装状态移到 composable，周期默认值由它初始化
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('const selectedCycleDays = ref<number | null>(DEFAULT_ORDER_CYCLE_DAYS)');
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('const lastSelectedCycleDays = ref(DEFAULT_ORDER_CYCLE_DAYS)');
    /**
     * 2026-11-01：两页**统一**进自定义就清天数（天数已不参与任何计算），
     * per-page 开关 `clearCycleOnCustom` 已删除，口径收进 composable。
     */
    expect(source).not.toContain('clearCycleOnCustom');
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .not.toContain('clearCycleOnCustom');
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('selectedCycleDays.value = null');
    expect(readFileSync(resolve(__dirname, '../composables/usePackagePlan.ts'), 'utf8'))
      .toContain('selectedCycleDays.value = lastSelectedCycleDays.value');
    expect(source).toContain('const hasSelectedCycleOrCustomPackagePlan = computed(() => Boolean(');
    expect(source).toContain('selectedCycleDays.value || isCustomPackagePlan.value');
    expect(source).toContain('&& hasSelectedCycleOrCustomPackagePlan.value');
    expect(source).toContain('cycleDays: selectedCycleDays.value || undefined');
  });

  it('removes the source plan selector and keeps the ingredient detail list', () => {
    expect(templateSource).toContain('ingredient-source-section');
    expect(templateSource).not.toContain('原料来源');
    expect(templateSource).not.toContain('source-plan-card compact');
    expect(templateSource).not.toContain('formatSourcePlanShortName(option.code)');
    expect(templateSource).not.toContain('formatSourcePlanPrice(option.code)');
    expect(templateSource).not.toContain('source-plan-safety-copy');
    expect(templateSource).not.toContain('{{ selectedSourcePlanDescription }}');
    expect(templateSource).toContain('原料明细');
    expect(source).not.toContain('selectedSourcePlan');
    expect(source).not.toContain('ingredientSourcePlan');
    expect(source).not.toContain('getSourcePlanLabel');
    expect(source).not.toContain('loadSourcePlanPricePreviews');
    expect(source).not.toContain('selectedSourcePlanDescription');
    expect(source).not.toContain('SourcePlanPriceState');
  });

  it('shows ingredients and supplements in a compact two-line detail layout', () => {
    expect(templateSource).toContain('v-if="totalIngredientCount > 0" class="ingredients-content"');
    expect(source).not.toContain('ingredientPreviewItems');
    expect(source).not.toContain('ingredientDetailsButtonText');
    expect(source).not.toContain('showIngredientDetails');
    expect(source).not.toContain('toggleIngredientDetails');
    expect(source).not.toContain('查看全部 ${totalIngredientCount.value} 种原料');
    expect(source).not.toContain('收起原料清单');
    expect(templateSource).not.toContain('原料用量');
    expect(templateSource).not.toContain('补剂用量');
    expect(templateSource).not.toContain('原料列表');
    expect(templateSource).not.toContain('营养补剂');
    expect(templateSource).not.toContain('ingredient-table-header');
    expect(templateSource).not.toContain('ingredient-header-cell');
    expect(templateSource).not.toContain('采购渠道</text>');
    expect(templateSource).not.toContain('产品规格</text>');
    expect(templateSource).toContain('ingredient-list-title');
    expect(templateSource).toContain('原料明细</text>');
    expect(templateSource).not.toContain("<text class=\"ingredient-spec\">{{ ingredient.brand || '-' }}</text>");
    expect(templateSource).not.toContain('@tap="showIngredientDetail(ingredient)"');
    expect(templateSource).not.toContain('ingredient-name-button');
    expect(templateSource).not.toContain('ingredient-name-arrow');
    // 2026-09-19：默认折叠为用量最大的 5 项，其余按需展开
    expect(templateSource).toContain('v-for="ingredient in visibleIngredientRows"');
    expect(source).toContain('const INGREDIENT_VISIBLE_COUNT = 5');
    expect(source).toContain('const sortedIngredientRows = computed');
    expect(source).toContain('const visibleIngredientRows = computed');
    expect(source).toContain('const hiddenIngredientCount = computed');
    expect(templateSource).toContain('展开其余 ${hiddenIngredientCount} 项原料');
    // 采购与公开 Banner：讲优先顺序和兜底，不承诺单品级渠道/品牌/规格
    expect(templateSource).toContain('sourcing-standard-card');
    expect(templateSource).toContain('采购与公开');
    expect(templateSource).toContain('食材优先从山姆、盒马、沃尔玛、永辉等商超渠道采购');
    expect(templateSource).toContain('营养补充剂优先从iHerb采购');
    expect(templateSource).toContain('采购完成后，实际采购的原料将展示在订单详情中。');
    expect(templateSource).toContain('ingredient-type-tag');
    expect(templateSource).toContain('{{ ingredient.typeLabel }}');
    expect(templateSource).toContain('ingredient.typeClass');
    expect(templateSource).toContain('ingredient-row-main');
    expect(templateSource).toContain('<text class="ingredient-name">{{ ingredient.nameText }}</text>');
    expect(templateSource).toContain('{{ ingredient.amountText }}');
    // 单品级的渠道 / 品牌 / 规格不再展示
    expect(templateSource).not.toContain('ingredient-meta-row');
    expect(templateSource).not.toContain('ingredient-meta-item');
    expect(templateSource).not.toContain('渠道</text>');
    expect(templateSource).not.toContain('品牌</text>');
    expect(templateSource).not.toContain('规格</text>');
    expect(templateSource).not.toContain('{{ ingredient.purchaseChannelText }}');
    expect(templateSource).not.toContain('{{ ingredient.brandText }}');
    expect(templateSource).not.toContain('{{ ingredient.productModelText }}');
    expect(templateSource).not.toContain('{{ formatIngredientAmount(ingredient) }}');
    expect(templateSource).not.toContain('{{ buildIngredientDisplayName(ingredient) }}');
    expect(templateSource).not.toContain('{{ buildIngredientPurchaseChannelText(ingredient) }}');
    expect(templateSource).not.toContain('{{ buildIngredientBrandText(ingredient) }}');
    expect(source).toContain('displayIngredientRows');
    expect(source).not.toContain('buildIngredientDisplayName');
    expect(source).not.toContain('buildIngredientPurchaseChannelText');
    expect(source).not.toContain('buildIngredientBrandText');
    expect(source).toContain('displayIngredients');
    expect(source).toContain('getIngredientTypeLabel');
    expect(source).toContain('getIngredientTypeClass');
    expect(source).not.toContain('ingredient-table-grid');
    expect(source).toContain('grid-template-columns: minmax(0, 1fr) auto;');
    expect(source).toContain('white-space: normal;');
    expect(source).not.toContain('ingredient-spec-cell');
    expect(source).not.toContain('productModel?: string');
    expect(source).not.toContain('function showIngredientDetail(ingredient: IngredientCostItem)');
    expect(source).not.toContain('title: ingredient.name');
    expect(source).not.toContain("品牌：${ingredient.brand || '-'}");
    expect(source).not.toContain("规格：${ingredient.productModel || '-'}");
  });

  it('explains storage and cooking, and keeps the removed logistics card out', () => {
    // 「说明」板块负责使用与存储；交付/物流已归口到「交付与保障」板块
    // 卡片标题定义在 productExplanationCards（script 内），类名在模板里
    expect(source).toContain('保质期与存储方式');
    expect(templateSource).toContain('product-explanation-storage-grid');
    expect(templateSource).toContain('product-explanation-storage-item');
    expect(templateSource).toContain('product-explanation-storage-temp');
    expect(source).toContain('烹饪方法');
    expect(source).toContain('mediaKind');
    expect(source).toContain('mediaLabel');

    // ⚠️ 物流卡模板已于 2026-09-19 删除：
    // 它永远不会被渲染（productExplanationCards 只产出 storage / cooking），
    // 且其内容与「交付与保障」重复。这里反向锁死，避免有人"修复"它造成信息重复。
    expect(templateSource).not.toContain('product-explanation-logistics-card');
    expect(templateSource).not.toContain('product-explanation-logistics-visual');
    expect(templateSource).not.toContain('product-explanation-shipping-row');
    expect(templateSource).not.toContain('product-explanation-package-frame');
    expect(source).not.toContain("'logistics'");
  });

  it('uses bag-based bottom pricing states instead of daily pricing', () => {
    expect(source).toContain('bottomPriceTitle');
    expect(source).toContain('bottomPricePerPackageText');
    expect(source).toContain('¥${averagePricePerPackage.value.toFixed(2)}/袋');
    expect(source).not.toContain('bottomPricePackageSummaryText');
    expect(source).not.toContain('多规格共 ${totalPackages.value}袋');
    expect(source).not.toContain('bottomPriceSubtitle');
    expect(source).not.toContain('/袋 · ${packagePlanSummaryText.value}');
    expect(source).not.toContain('每日预估');
    expect(source).not.toContain('pricePerDayText');
  });

  it('keeps the bottom pricing summary next to the confirmation button and right aligned', () => {
    expect(templateSource).toContain('去结算');
    expect(templateSource).toContain('bottom-price-per-package');
    expect(templateSource).not.toContain('bottom-price-package-summary');
    expect(templateSource).not.toContain('去确认订单');
    expect(templateSource).not.toContain('立即下单');
    expect(templateSource).not.toContain('保存采购及分装配置');

    const bottomBarBlocks = [...source.matchAll(/\.bottom-bar\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1]);
    const bottomPriceBlocks = [...source.matchAll(/\.bottom-price\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1]);
    const buyButtonBlocks = [...source.matchAll(/\.btn-buy-now\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1]);

    expect(bottomBarBlocks.length).toBeGreaterThan(0);
    expect(bottomPriceBlocks.length).toBeGreaterThan(0);
    expect(buyButtonBlocks.length).toBeGreaterThan(0);

    bottomBarBlocks.forEach((block) => {
      expect(block).toContain('justify-content: space-between;');
    });

    bottomPriceBlocks.forEach((block) => {
      expect(block).toContain('margin-left: auto;');
      expect(block).toContain('margin-right: 0;');
      expect(block).toContain('flex: 0 1 auto;');
      expect(block).toContain('align-items: flex-end;');
      expect(block).toContain('text-align: right;');
      expect(block).not.toContain('flex: 1;');
    });

    buyButtonBlocks.forEach((block) => {
      expect(block).toContain('margin: 0;');
      expect(block).toContain('height: 80rpx;');
      expect(block).toContain('border-radius: 40rpx;');
    });
  });

  it('keeps the direct checkout button compact and one line', () => {
    const buyButtonBlocks = [...source.matchAll(/\.btn-buy-now\s*\{([\s\S]*?)\}/g)]
      .map((match) => match[1]);

    expect(buyButtonBlocks.length).toBeGreaterThan(0);

    buyButtonBlocks.forEach((block) => {
      expect(block).toContain('width: 240rpx;');
      expect(block).toContain('display: flex;');
      expect(block).toContain('align-items: center;');
      expect(block).toContain('justify-content: center;');
      expect(block).toContain('height: 80rpx;');
      expect(block).toContain('border-radius: 40rpx;');
      expect(block).toContain('white-space: nowrap;');
      expect(block).toContain('line-height: 1;');
      expect(block).not.toContain('width: 336rpx;');
      expect(block).not.toContain('line-height: 84rpx;');
    });
  });

  it('saves the purchase configuration and continues to checkout before payment', () => {
    const continueBuyNowSource = source.match(
      /async function continueBuyNow[\s\S]*?\r?\n}\r?\n\r?\nfunction goToCreateDog/,
    )?.[0] || '';

    expect(continueBuyNowSource).toContain('snapshotId: pricingSnapshotId.value');
    expect(continueBuyNowSource).toContain("uni.setStorageSync('direct_buy_order_config', orderConfig)");
    expect(continueBuyNowSource).toContain('uni.navigateTo({');
    expect(continueBuyNowSource).toContain('/pages/checkout/index?mode=directBuy&snapshotId=');
    expect(continueBuyNowSource).not.toContain("url: '/orders'");
    expect(continueBuyNowSource).not.toContain("url: `/orders/${orderId}/confirm`");
    expect(continueBuyNowSource).not.toContain('showSaveSuccessDialog.value = true');
    expect(continueBuyNowSource).not.toContain('addressId:');
    expect(continueBuyNowSource).not.toContain('targetProductionDate:');
    expect(continueBuyNowSource).not.toContain('createWechatPayment(orderId)');
    expect(continueBuyNowSource).not.toContain('requestOrderWechatPayment(paymentRes.data)');
    expect(continueBuyNowSource).not.toContain("url: `/pages/order-detail/index?orderId=${orderId}`");
  });

  it('does not show the old add-friend WeChat contact payment path', () => {
    expect(templateSource).not.toContain('v-if="showSaveSuccessDialog"');
    expect(templateSource).not.toContain('请联系Seven爸爸了解制作信息。');
    expect(templateSource).not.toContain('微信号：{{ SEVEN_DAD_WECHAT_ID }}');
    expect(templateSource).not.toContain('@tap="copySevenDadWechatId"');
    expect(templateSource).not.toContain('复制微信号');
    expect(templateSource).not.toContain('@tap="closeSaveSuccessDialog"');
    expect(source).not.toContain("const SEVEN_DAD_WECHAT_ID = 'zhaochengccc'");
    expect(source).not.toContain('showSaveSuccessDialog');
    expect(source).not.toContain('function copySevenDadWechatId()');
    expect(source).not.toContain('data: SEVEN_DAD_WECHAT_ID');
  });

  it('explains how the daily amount is calculated, in plain language', () => {
    // 2026-09-19：从"首单喂食量说明"改为正面回答"每日饭量是怎么算的"。
    // 要求：浅显易懂地讲清算法来源（体重/年龄/活动量 → 热量 → 除以每 100g 热量），
    // 并且必须保留"这是保守估算、需要观察后微调"的提示，不能只说算法。
    expect(templateSource).toContain('每日饭量是怎么算的');
    // 不要口语化的引导句（如"很简单，三步："），直接进内容
    expect(templateSource).not.toContain('很简单');

    // 只针对这段文案本身做检查（整份模板里 'ORDER_CYCLE_OPTIONS' 之类会误命中 'DER'）
    const noteStart = templateSource.indexOf('每日饭量是怎么算的');
    const noteEnd = templateSource.indexOf('这是首次喂食的保守估算');
    const noteSource = templateSource.slice(noteStart, noteEnd + 120);
    expect(noteSource).toContain('体重、年龄和每天的活动量');
    expect(noteSource).toContain('每 100g 含的热量');
    expect(noteSource).toContain('5%-10%');
    // 不出现学术 / 内部术语
    expect(noteSource).not.toContain('RER');
    expect(noteSource).not.toContain('DER');
    expect(noteSource).not.toContain('代谢能');
    expect(noteSource).not.toContain('静息能量');
  });

  it('shows customer-facing recipe metadata without internal abbreviations or decimals', () => {
    // 营养标准改为结论式背书卡，解释文案与食谱详情页共用同一份
    expect(source).toContain(
      "import { getNutritionStandardExplain, getNutritionStandardLabel } from '../../utils/label-mapping'",
    );
    expect(source).toContain('const nutritionStandardExplain = computed');
    expect(templateSource).toContain('符合 {{ recipeNutritionStandardLabel }}');
    expect(templateSource).toContain('犬营养标准');
    expect(source).toContain('function toggleStandardExplain');
    // 内部工具名与裸技术指标不再出现在顾客页面
    expect(templateSource).not.toContain('配方软件');
    expect(templateSource).not.toContain('能量密度');
    expect(source).not.toContain('formatRecipeFormulaSoftwareLabel');
    expect(source).not.toContain('displayRecipeEnergyDensity');
    expect(templateSource).not.toContain("{{ recipe.energyDensityKcalPerKg || '-' }} kcal/kg");
  });

  it('does not render health tags on the order page pending tag dictionary compliance', () => {
    expect(templateSource).not.toContain('class="tag health-tag"');
    expect(templateSource).not.toContain('v-for="tag in recipe.targetHealthTags"');
    expect(templateSource).not.toContain('class="recipe-tags"');
  });

  it('shows a retryable error state instead of the empty-dog state when loading fails', () => {
    expect(templateSource).toContain('v-if="pageLoadError"');
    expect(templateSource).toContain('@tap="retryPageLoad"');
    expect(templateSource).toContain(':state="dogPanelState"');
    expect(templateSource).toContain('@retry="retryDogsLoad"');
    // 加载失败态必须优先于"请先创建狗狗档案"，避免误导家长重复建档
    expect(source).toContain("if (dogsLoadFailed.value) return 'error'");
    expect(source.indexOf("return 'error'")).toBeLessThan(source.indexOf("return 'empty'"));
    // 失败/空档案的界面文案只在组件里出现一份
    expect(templateSource).not.toContain('狗狗档案加载失败');
    expect(source).toContain("pageLoadError.value = '食谱信息加载失败，请检查网络后重试'");
    expect(source).toContain('dogsLoadFailed.value = true');
  });

  it('keeps the custom-plan state hint but drops the per-package meal conversion', () => {
    // 自定义分装启用时给出常驻状态说明（原来只在点击天数时弹 toast）
    expect(packagePlanComponentSource).toContain('已启用自定义分装，上方天数选择暂不生效');
    expect(packagePlanComponentSource).toContain('v-if="isCustom"');
    // 每袋餐数换算按产品要求不再展示
    expect(source).not.toContain('formatPackageSpecMealHint');
    expect(templateSource).not.toContain('package-spec-meal-hint');
  });

  it('does not render the removed custom-recipe credit deduction', () => {
    // 2026-10-20：定制费抵扣取消，订购页底栏不再有抵扣金额
    expect(source).not.toContain('creditAmountApplied');
    expect(source).not.toContain('customRecipeCreditApplied');
    expect(source).not.toContain('已用定制费抵扣');
    expect(source).not.toContain('bottom-credit');
    // 只删抵扣：底栏总价与规格摘要仍在
    expect(templateSource).toContain('bottom-total');
    expect(source).toContain('amountTotal');
  });

  it('guards the recipe reload against out-of-order dog switches', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/recipe-order/index.vue'),
      'utf-8',
    )
    expect(source).toContain('let recipeDetailRequestSeq = 0')
    expect(source).toContain('requestSeq !== recipeDetailRequestSeq')
    expect(source).toContain('requestDogId !== selectedDogId.value')
  });

  it('resets the acknowledgement after handing off to checkout', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/recipe-order/index.vue'),
      'utf-8',
    )
    const submit = source.match(/async function continueBuyNow\(\)[\s\S]*?\n}\n/)?.[0] || ''
    expect(submit).toContain('acknowledgedForOrder.value = false')
    expect(submit.indexOf('acknowledgedForOrder.value = false')).toBeLessThan(
      submit.indexOf('/pages/checkout/index'),
    )
  });

  it('carries the private-recipe share token into the order-page detail request', () => {
    // 2026-11-17：私密/定制食谱只有带凭证才能被顾客打开。
    // 凭证在详情页 → 订购页这条链上丢过一次，表现是"页面加载失败"。
    const loadRecipeDetailSource =
      source.match(/async function loadRecipeDetail\(\) \{[\s\S]*?\n}\n/)?.[0] || ''
    expect(source).toContain("const shareToken = ref('')")
    expect(source).toContain("shareToken.value = currentPage.options?.shareToken || ''")
    expect(loadRecipeDetailSource).toContain('data.shareToken = shareToken.value')
    expect(loadRecipeDetailSource.indexOf('if (shareToken.value) {'))
      .toBeLessThan(loadRecipeDetailSource.indexOf('url: `/recipes/${recipeId.value}`'))
  });

  it('states raw-frozen cooking requirement, pre-included supplements, and all-in SF cold-chain shipping', () => {
    expect(source).not.toContain('温和加热');
    expect(source).toContain('生鲜急冻成品，必须蒸/炖/低温慢煮熟透后喂食');
    expect(templateSource).toContain('生鲜急冻成品 · 已配齐全部补剂');
    expect(templateSource).toContain('无需另购补剂');
    expect(templateSource).toContain('已含顺丰冷链配送');
    expect(templateSource).toContain('已含顺丰冷链配送（不另收运费）');
  });

  it('implements P1 compact header, 1000g auto-selection & boss warning, unified bag pricing, allergy alert, add-dog and calc retry', () => {
    expect(templateSource).toContain('recipe-compact-head');
    expect(templateSource).toContain('去结算');
    expect(source).toContain('pickRecommendedCycleDays');
    expect(source).toContain('1000g为最小制作重量，请确保订单总重大于1000g。');
    expect(source).not.toContain('均摊冷链包装越划算');
    expect(source).not.toContain('每餐约 ¥');
    expect(source).toContain('¥${averagePricePerPackage.value.toFixed(2)}/袋');
    expect(templateSource).toContain('switchToShortestMinimumCycle');
    expect(templateSource).toContain('openCustomForMinimumWeight');
    expect(templateSource).toContain(':show-add-chip="true"');
    expect(templateSource).toContain(':calc-failed="dogCalcFailed"');
    expect(templateSource).toContain('@retry-calc="retryDogCalc"');
    expect(templateSource).toContain('orderAllergyMatch.hasMatch');
    expect(templateSource).toContain('过敏原提醒');
    expect(source).toContain('home_pending_life_stage_filter');
  });
});
