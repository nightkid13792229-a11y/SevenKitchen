<template>
  <div class="ingredient-library">
    <div class="library-search">
      <el-input
        v-model="keyword"
        placeholder="搜索食材 / 补剂"
        clearable
        :prefix-icon="Search"
        @input="debouncedSearch"
      />
    </div>
    <el-tabs v-model="activeTab" class="library-tabs">
      <el-tab-pane label="食材" name="food" />
      <el-tab-pane label="补剂" name="supplement" />
    </el-tabs>
    <div class="library-category">
      <el-select
        v-model="category"
        size="small"
        placeholder="全部分类"
        clearable
        class="category-select"
        @change="handleCategoryChange"
      >
        <el-option
          v-for="c in categoryOptions"
          :key="c"
          :label="categoryLabel(c)"
          :value="c"
        />
      </el-select>
      <el-checkbox v-model="onlyProcurementEnabled" size="small" class="active-only-check">
        仅看在采
      </el-checkbox>
    </div>

    <div v-loading="loading" class="option-list" @scroll.passive="handleScroll">
      <el-empty v-if="!loading && visibleOptions.length === 0" description="没有找到可添加的原料" :image-size="60" />
      <template v-for="option in visibleOptions" :key="option.id">
        <!-- 食材：点击展开营养档案，从档案行添加 -->
        <div
          v-if="!isSupplement(option)"
          class="option-item food-item"
          :class="{
            expanded: expandedIds.has(option.id),
            'is-disabled-opt': option.procurementEnabled === false
          }"
        >
          <div class="option-head" @click="toggleExpand(option.id)">
            <div class="option-title-wrap">
              <span class="option-name">{{ option.name }}</span>
              <div class="option-badges">
                <el-tag
                  v-if="option.procurementEnabled === false"
                  size="small"
                  type="info"
                  effect="plain"
                >停采</el-tag>
                <el-tag
                  v-if="option.hasCost === false"
                  size="small"
                  type="warning"
                  effect="plain"
                >缺成本价</el-tag>
                <el-tag
                  v-if="matchesAllergen(option.name)"
                  size="small"
                  type="danger"
                  effect="dark"
                >过敏红线</el-tag>
                <span
                  v-if="stockBadgeText(option)"
                  class="stock-chip"
                  :class="{ 'is-zero': (option.currentStock ?? 0) <= 0 }"
                >
                  {{ stockBadgeText(option) }}
                </span>
              </div>
            </div>
            <el-icon class="expand-arrow"><ArrowDown v-if="!expandedIds.has(option.id)" /><ArrowUp v-else /></el-icon>
          </div>
          <div v-if="expandedIds.has(option.id)" class="profile-list">
            <div
              v-for="profile in option.nutritionProfiles"
              :key="profile.mappingId"
              class="profile-row"
            >
              <div class="profile-info">
                <span class="profile-name">{{ profile.name }}</span>
                <span v-if="profileMacroSummary(profile)" class="profile-macros">
                  {{ profileMacroSummary(profile) }}
                </span>
                <span v-if="profile.nutrientMatch?.displayText" class="nutrient-match">
                  {{ profile.nutrientMatch.displayText }}
                </span>
              </div>
              <el-button
                size="small"
                type="primary"
                class="profile-add-btn"
                :disabled="props.disabled"
                @click.stop="handleAddProfile(option, profile)"
              >添加</el-button>
            </div>
            <div v-if="option.nutritionProfiles.length === 0" class="empty-tip">
              暂无可用营养档案
            </div>
          </div>
        </div>
        <!-- 补剂：展示规格、库存、在采状态与等价组信息，通过添加按钮加入 -->
        <div
          v-else
          class="option-item supplement-item"
          :class="{ 'is-disabled-opt': option.procurementEnabled === false }"
        >
          <div class="option-body">
            <div class="option-name">
              {{ option.name }}
            </div>
            <div class="option-badges">
              <el-tag
                v-if="option.procurementEnabled === false"
                size="small"
                type="info"
                effect="plain"
              >停采</el-tag>
              <el-tag
                v-if="option.equivalenceGroupName"
                size="small"
                type="primary"
                effect="plain"
              >{{ option.equivalenceGroupName }}</el-tag>
              <span
                v-if="stockBadgeText(option)"
                class="stock-chip"
                :class="{ 'is-zero': (option.currentStock ?? 0) <= 0 }"
              >
                {{ stockBadgeText(option) }}
              </span>
            </div>
            <div class="option-meta">
              <span v-if="supplementSpec(option)" class="supplement-spec">
                {{ supplementSpec(option) }}
              </span>
              <span v-if="option.nutrientMatch" class="nutrient-match">
                {{ option.nutrientMatch.displayText }}
              </span>
            </div>
          </div>
          <el-button
            size="small"
            type="primary"
            class="supplement-add-btn"
            :disabled="props.disabled"
            @click="handleAdd(option)"
          >添加</el-button>
        </div>
      </template>
      <div v-if="hasMore && !loading" class="load-more-tip">
        <el-button size="small" text :loading="loadingMore" @click="loadMore">
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowDown, ArrowUp, Search } from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type { RecipeDesignerIngredientOption } from '@/types/recipeDesigner'
import type { IngredientNutritionProfileOption } from '@/types/recipeDesigner'
import { SupplementCategoryLabels } from '@/types/ingredient'

const props = defineProps<{
  scenario?: string
  disabled?: boolean
  allergenKeywords?: string[]
}>()

const emit = defineEmits<{
  (
    event: 'add',
    option: RecipeDesignerIngredientOption,
    profile?: IngredientNutritionProfileOption
  ): void
}>()

const keyword = ref('')
const activeTab = ref<'food' | 'supplement'>('food')
const category = ref('')
const onlyProcurementEnabled = ref(false)
const loading = ref(false)
const loadingMore = ref(false)
const allOptions = ref<RecipeDesignerIngredientOption[]>([])
const page = ref(1)
const pageSize = 30
const total = ref(0)
/** 展开营养档案的食材 ID 集合 */
const expandedIds = ref<Set<string>>(new Set())
const foodCategories = ref<string[]>([])
const supplementCategories = ref<string[]>([])
let searchTimer: ReturnType<typeof setTimeout> | null = null

const normalizedAllergens = computed(() =>
  (props.allergenKeywords ?? [])
    .map((k) => String(k ?? '').trim().toLowerCase())
    .filter((k) => k.length > 0)
)

function matchesAllergen(name: string): boolean {
  if (normalizedAllergens.value.length === 0) return false
  const lower = String(name || '').toLowerCase()
  return normalizedAllergens.value.some((term) => lower.includes(term))
}

function stockBadgeText(option: RecipeDesignerIngredientOption): string {
  if (option.currentStock === null || option.currentStock === undefined) return ''
  // 库存台账结余以原料基准单位计（g / ml / 粒等），不可错用采购包装单位（袋/盒/kg）
  const unit = option.stockUnit || 'g'
  const val = Number(option.currentStock)
  if (!Number.isFinite(val)) return ''
  if (val <= 0) return '无库存'
  return `库存 ${Number(val.toFixed(1))}${unit}`
}

function profileMacroSummary(profile: IngredientNutritionProfileOption): string {
  const parts: string[] = []
  if (profile.energyKcalPer100g != null) parts.push(`${profile.energyKcalPer100g} kcal`)
  if (profile.moisturePer100g != null) parts.push(`水 ${profile.moisturePer100g}%`)
  return parts.join(' · ')
}

const visibleOptions = computed(() => {
  const base =
    activeTab.value === 'supplement'
      ? allOptions.value.filter((option) => isSupplement(option))
      : allOptions.value.filter((option) => !isSupplement(option))
  const filtered = onlyProcurementEnabled.value
    ? base.filter((option) => option.procurementEnabled !== false)
    : base
  return [...filtered].sort((a, b) => {
    const aEnabled = a.procurementEnabled !== false ? 0 : 1
    const bEnabled = b.procurementEnabled !== false ? 0 : 1
    if (aEnabled !== bEnabled) return aEnabled - bEnabled
    if (activeTab.value === 'supplement') {
      const aStock = (a.currentStock ?? 0) > 0 ? 0 : 1
      const bStock = (b.currentStock ?? 0) > 0 ? 0 : 1
      if (aStock !== bStock) return aStock - bStock
    }
    return 0
  })
})

const categoryOptions = computed(() =>
  activeTab.value === 'supplement' ? supplementCategories.value : foodCategories.value
)

const hasMore = computed(() => allOptions.value.length < total.value)

function isSupplement(option: RecipeDesignerIngredientOption): boolean {
  return String(option.type || '').trim().toUpperCase() === 'SUPPLEMENT'
}

function categoryLabel(value: string): string {
  if (activeTab.value === 'supplement') {
    return SupplementCategoryLabels[value] ?? value
  }
  return value
}

function primaryProfile(option: RecipeDesignerIngredientOption) {
  return (
    option.nutritionProfiles.find((profile) => profile.isPrimary) ??
    option.nutritionProfiles[0] ??
    null
  )
}

/** 补剂规格展示：品牌 · 产品规格（用于区分同名补剂，如不同品牌/规格的骨粉） */
function supplementSpec(option: RecipeDesignerIngredientOption): string {
  const parts = [option.brand, option.productModel].filter(
    (value): value is string => Boolean(value && String(value).trim())
  )
  return parts.map((value) => String(value).trim()).join(' · ')
}

function toggleExpand(optionId: string) {
  const next = new Set(expandedIds.value)
  if (next.has(optionId)) {
    next.delete(optionId)
  } else {
    next.add(optionId)
  }
  expandedIds.value = next
}

function debouncedSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    allOptions.value = []
    load({ autoSwitch: true })
  }, 300)
}

function handleCategoryChange() {
  page.value = 1
  allOptions.value = []
  load()
}

/** 滚动到底部时加载下一页 */
function handleScroll(event: Event) {
  const el = event.target as HTMLElement
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 60) {
    void loadMore()
  }
}

async function load(options: { autoSwitch?: boolean } = {}) {
  loading.value = true
  const searchTerm = keyword.value.trim()
  let switched = false
  try {
    const res = await recipeDesignerApi.listIngredientOptions({
      search: searchTerm || undefined,
      category: category.value || undefined,
      type: activeTab.value === 'supplement' ? 'SUPPLEMENT' : 'FOOD',
      procurementEnabled: onlyProcurementEnabled.value ? true : undefined,
      scenario: (props.scenario || undefined) as any,
      page: page.value,
      pageSize: activeTab.value === 'supplement' ? 500 : pageSize
    })
    allOptions.value = page.value === 1 ? res.data : [...allOptions.value, ...res.data]
    total.value = res.total ?? allOptions.value.length
    if (page.value === 1) {
      foodCategories.value = res.foodCategories ?? []
      supplementCategories.value = res.supplementCategories ?? []
    }
    // 2026-10-29：搜索时当前页签一个都没有、另一类有，就自动切过去。
    if (options.autoSwitch && page.value === 1 && searchTerm && res.data.length === 0) {
      switched = await switchToTabWithMatches(searchTerm)
    }
  } catch {
    allOptions.value = []
  } finally {
    // 已经切了页签时交给新页签的加载收尾，避免空状态闪一下
    if (!switched) loading.value = false
  }
}

/**
 * 搜索兜底切换（2026-10-29）：
 * 当前页签在该关键词下没有任何结果时，探一下另一类；只要另一类有，就切过去，
 * 这样搜「钙粉」不用先手动点「补剂」。
 * 只在这一种情况下切：两类都有结果时保持用户当前页签，手动点过的页签也不会被抢回。
 *
 * 注意：探测不带分类条件 —— 分类属于某一类，带上它会把另一类误判成「没有」。
 * 切换后 activeTab 的 watcher 会清空分类并按新页签重新加载。
 */
async function switchToTabWithMatches(searchTerm: string): Promise<boolean> {
  const fromTab = activeTab.value
  const otherTab = fromTab === 'food' ? 'supplement' : 'food'
  try {
    const res = await recipeDesignerApi.listIngredientOptions({
      search: searchTerm,
      type: otherTab === 'supplement' ? 'SUPPLEMENT' : 'FOOD',
      page: 1,
      pageSize: 1
    })
    if (!res.data?.length) return false
    // 探测期间用户改了关键词或手动换了页签，就不要抢
    if (keyword.value.trim() !== searchTerm) return false
    if (activeTab.value !== fromTab) return false
    activeTab.value = otherTab
    ElMessage.info(`已自动切到「${otherTab === 'supplement' ? '补剂' : '食材'}」`)
    return true
  } catch {
    // 探测失败就维持当前页签，不影响正常搜索
    return false
  }
}

async function loadMore() {
  if (loadingMore.value || loading.value || !hasMore.value) return
  loadingMore.value = true
  try {
    page.value += 1
    const res = await recipeDesignerApi.listIngredientOptions({
      search: keyword.value.trim() || undefined,
      category: category.value || undefined,
      type: activeTab.value === 'supplement' ? 'SUPPLEMENT' : 'FOOD',
      procurementEnabled: onlyProcurementEnabled.value ? true : undefined,
      scenario: (props.scenario || undefined) as any,
      page: page.value,
      pageSize: activeTab.value === 'supplement' ? 500 : pageSize
    })
    allOptions.value = [...allOptions.value, ...res.data]
    total.value = res.total ?? allOptions.value.length
  } finally {
    loadingMore.value = false
  }
}

/** 补剂：无多个档案，点击直接添加（使用主档案） */
function handleAdd(option: RecipeDesignerIngredientOption) {
  if (props.disabled) return
  const profile = primaryProfile(option)
  if (!profile) {
    ElMessage.warning(`「${option.name}」暂无可用营养档案，无法加入配方`)
    return
  }
  emit('add', option)
}

/** 食材：从展开的档案行添加指定营养档案 */
function handleAddProfile(
  option: RecipeDesignerIngredientOption,
  profile: IngredientNutritionProfileOption
) {
  if (props.disabled) return
  emit('add', option, profile)
}

let switchingTabFilter = false

watch(onlyProcurementEnabled, () => {
  if (switchingTabFilter) return
  page.value = 1
  allOptions.value = []
  void load()
})

watch(activeTab, (tab) => {
  switchingTabFilter = true
  onlyProcurementEnabled.value = tab === 'supplement'
  switchingTabFilter = false
  category.value = ''
  page.value = 1
  allOptions.value = []
  expandedIds.value = new Set()
  void load()
})

watch(
  () => props.scenario,
  (next, prev) => {
    if (next && next !== prev) {
      page.value = 1
      allOptions.value = []
      void load()
    }
  }
)

onMounted(load)
</script>

<style scoped>
.ingredient-library {
  display: flex;
  flex-direction: column;
  /* 作为左侧栏（.pane-library）的弹性子项占满「标题下方」的剩余高度。
     这里不能用 height: 100%：父容器内还有同级标题栏，100% 会按整个侧栏高度计算，
     导致列表底部被侧栏的 overflow: hidden 裁掉，最后一个原料和「加载更多」永远露不出来。 */
  flex: 1;
  min-height: 0;
  padding: 10px;
  box-sizing: border-box;
}
.library-search {
  margin-bottom: 4px;
}
.library-tabs :deep(.el-tabs__header) {
  margin-bottom: 6px;
}
.library-category {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}
.active-only-check {
  flex-shrink: 0;
}
.option-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.option-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.stock-chip {
  font-size: 11px;
  color: #529b2e;
  background: #f0f9eb;
  padding: 0 5px;
  border-radius: 3px;
  line-height: 18px;
}
.stock-chip.is-zero {
  color: #f56c6c;
  background: #fef0f0;
}
.is-disabled-opt {
  opacity: 0.65;
}
.profile-macros {
  font-size: 11px;
  color: #909399;
}
.category-select {
  width: 100%;
}
.option-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
}
.option-item {
  padding: 8px 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  margin-bottom: 6px;
  transition: border-color 0.15s, background 0.15s;
}
.food-item {
  cursor: default;
}
.option-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
}
.option-item:hover {
  border-color: #409eff;
  background: #f5f9ff;
}
.food-item.expanded {
  border-color: #409eff;
  background: #f5f9ff;
}
.option-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
}
.expand-arrow {
  color: #909399;
  font-size: 12px;
  flex-shrink: 0;
}
.option-meta {
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}
.supplement-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.option-body {
  min-width: 0;
}
.supplement-spec {
  display: block;
  font-size: 11px;
  color: #606266;
  line-height: 1.4;
}
.supplement-add-btn {
  flex-shrink: 0;
  margin-left: 4px;
}
.profile-list {
  margin-top: 6px;
  border-top: 1px dashed #e4e7ed;
  padding-top: 6px;
}
.profile-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 0;
}
.profile-info {
  min-width: 0;
}
.profile-name {
  display: block;
  font-size: 12px;
  color: #303133;
  line-height: 1.4;
}
.nutrient-match {
  display: block;
  margin-top: 1px;
  font-size: 11px;
  color: #67c23a;
  line-height: 1.3;
}
.profile-add-btn {
  flex-shrink: 0;
  margin-left: 4px;
}
.empty-tip {
  font-size: 12px;
  color: #909399;
  padding: 4px 0;
}
.load-more-tip {
  text-align: center;
  padding: 6px 0;
  font-size: 12px;
  color: #909399;
}
</style>
