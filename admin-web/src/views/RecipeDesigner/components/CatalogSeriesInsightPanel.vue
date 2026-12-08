<template>
  <div class="catalog-insight-panel">
    <div v-if="loading && !insight" v-loading="true" class="panel-loading" />

    <template v-else-if="insight">
      <!-- 定位模式标牌：常规通用 · FEDIAF vs 特殊健康需求 · 含加严约束 -->
      <div class="panel-section mode-pin" data-testid="catalog-mode-badge">
        <div class="section-title">
          <span>🧭 配方定位</span>
          <el-tag
            size="small"
            :type="effectiveCatalogMode === 'SPECIAL' ? 'warning' : 'success'"
            effect="light"
          >
            {{
              effectiveCatalogMode === 'SPECIAL'
                ? '特殊健康需求 · 含加严约束'
                : '常规通用 · FEDIAF'
            }}
          </el-tag>
        </div>
        <div v-if="effectiveCatalogMode === 'ROUTINE' && !activePlan" class="mode-sub-hint">
          按 FEDIAF 通用营养标准配比；无疾病特异加严约束。
        </div>
      </div>

      <!-- 区块 1：置顶当前营养定位方案（仅特殊需求正式加严约束） -->
      <div v-if="activePlan" class="panel-section active-plan-pin">
        <div class="section-title">
          <span>📌 当前营养方案</span>
          <div class="active-plan-actions">
            <el-tag
              size="small"
              :type="activePlan.confirmedAt ? 'success' : 'warning'"
              effect="plain"
            >
              {{ activePlan.confirmedAt ? '已确认生效' : '待确认' }}
            </el-tag>
            <el-button
              v-if="activePlan.rationale || activePlan.inheritedFrom"
              size="small"
              text
              type="primary"
              class="plan-overview-btn"
              @click="planOverviewVisible = true"
            >
              方案总览
            </el-button>
          </div>
        </div>
        <div class="fact-value">{{ activePlan.summary }}</div>
        <div v-if="activePlan.constraints?.length" class="plan-chip-list">
          <button
            v-for="c in activePlan.constraints"
            :key="`${c.key}-${c.label}`"
            type="button"
            class="plan-chip-btn"
            title="点击查看设立依据与结论依据"
            @click="openNumericConstraintDetail(c)"
          >
            <el-tag
              size="small"
              type="warning"
              effect="light"
              class="plan-chip plan-chip--clickable"
            >
              <span>{{ c.label }} {{ formatPlanConstraintRange(c) }}</span>
              <span class="plan-chip__info" aria-hidden="true">ⓘ</span>
            </el-tag>
          </button>
        </div>
        <div v-if="activePlan.nonNutrient?.length" class="plan-nonnutrient-list">
          <div
            v-for="n in activePlan.nonNutrient"
            :key="`${n.key}-${n.label}`"
            class="plan-nonnutrient-item plan-nonnutrient-item--clickable"
            role="button"
            tabindex="0"
            title="点击查看设立依据与结论依据"
            @click="openNonNutrientConstraintDetail(n)"
            @keydown.enter="openNonNutrientConstraintDetail(n)"
          >
            <span class="plan-nonnutrient-label">{{ n.label }}：</span>
            <span class="plan-nonnutrient-value">{{ n.value }}{{ n.unit || '' }}</span>
            <span v-if="n.note" class="plan-nonnutrient-note">（{{ n.note }}）</span>
            <span class="plan-nonnutrient-detail-cue">详情</span>
          </div>
        </div>
      </div>

      <!-- 区块 1B：内部配比微调目标（与正式当前营养方案物理隔离，绝不写入 C 端报告） -->
      <div
        v-if="effectiveWorkingTargets.length > 0"
        class="panel-section working-targets-pin"
        data-testid="working-targets-card"
      >
        <div class="section-title">
          <span>🎯 本次调整目标（仅内部配比）</span>
          <el-tag size="small" type="primary" effect="plain">不进报告</el-tag>
        </div>
        <div class="working-targets-hint">
          仅作本次后台调优与评估对照，绝不写入 C 端营养报告。
        </div>
        <div class="plan-chip-list">
          <button
            v-for="t in effectiveWorkingTargets"
            :key="`${t.key}-${t.label}`"
            type="button"
            class="plan-chip-btn"
            title="点击查看设立依据与结论依据"
            @click="openNumericConstraintDetail(t)"
          >
            <el-tag
              size="small"
              type="primary"
              effect="light"
              class="plan-chip plan-chip--clickable"
            >
              <span>{{ t.label }} {{ formatPlanConstraintBadge(t) }}</span>
              <span class="plan-chip__info" aria-hidden="true">ⓘ</span>
            </el-tag>
          </button>
        </div>
      </div>

      <!-- 区块 2：本系列 5 阶段进度与样板联动 -->
      <div class="panel-section">
        <div class="section-title">
          <span>📋 本系列 5 阶段</span>
          <el-tag size="small" :type="insight.series.businessStatus === 'PUBLIC' ? 'success' : 'info'" effect="plain">
            {{ insight.series.businessStatusLabel }}
          </el-tag>
        </div>

        <div class="template-hint-box">
          {{ insight.currentStage.templateHint }}
        </div>

        <!-- 推荐样板一键复制条（严格按普通成年犬→低能老年犬、14周+幼犬→14周-幼犬/繁殖期） -->
        <div v-if="recommendedStage && recommendedStage.itemCount > 0" class="template-recommend-card">
          <div class="template-recommend-card__head">
            <span class="template-recommend-card__badge">推荐样板</span>
            <span class="template-recommend-card__name">{{ recommendedStage.label }}</span>
            <span class="template-recommend-card__meta">
              {{ recommendedStage.foodCount }}食材 · {{ recommendedStage.supplementCount }}补剂
            </span>
          </div>
          <div v-if="recommendedStage.topFoods.length" class="template-recommend-card__foods">
            主料：{{ recommendedStage.topFoods.join('、') }}
          </div>
          <el-button
            size="small"
            type="primary"
            plain
            :loading="copyingFromStage === recommendedStage.lifeStage"
            :disabled="Boolean(copyingFromStage)"
            class="template-recommend-card__btn"
            @click="copyIngredientsFromStage(recommendedStage)"
          >
            一键复制「{{ recommendedStage.label }}」原料到本阶段
          </el-button>
        </div>
        <div
          v-else-if="recommendedStage && recommendedStage.itemCount === 0"
          class="template-missing-tip"
        >
          <span>推荐样板「{{ recommendedStage.label }}」尚未设计，建议先做它再复制回来改动最少。</span>
          <el-button
            size="small"
            link
            type="primary"
            @click="emit('switch-stage', recommendedStage.lifeStage)"
          >
            先去设计 →
          </el-button>
        </div>

        <!-- 5 阶段清单：一键切换 + 一键复制 -->
        <div class="stage-list">
          <div
            v-for="stage in insight.stages"
            :key="stage.lifeStage"
            class="stage-row"
            :class="{
              'is-current': stage.lifeStage === insight.currentStage.lifeStage,
              'is-recommended': stage.isRecommendedTemplate
            }"
          >
            <div
              class="stage-row__main"
              role="button"
              tabindex="0"
              @click="handleStageRowClick(stage)"
              @keydown.enter="handleStageRowClick(stage)"
            >
              <div class="stage-row__top">
                <span class="stage-row__label">
                  {{ stage.label }}
                  <span
                    v-if="stage.lifeStage === insight.currentStage.lifeStage"
                    class="stage-current-pill"
                  >当前</span>
                  <span
                    v-else-if="stage.isRecommendedTemplate"
                    class="stage-template-pill"
                  >样板</span>
                </span>
                <el-tag size="small" :type="stageStatusTagType(stage.status)" effect="plain">
                  {{ stage.statusLabel }}
                </el-tag>
              </div>
              <div v-if="stage.topFoods.length" class="stage-row__foods">
                {{ stage.topFoods.join(' · ') }}
              </div>
              <div v-else class="stage-row__foods is-empty">
                暂未配料
              </div>
            </div>
            <div
              v-if="stage.lifeStage !== insight.currentStage.lifeStage && stage.itemCount > 0"
              class="stage-row__ops"
            >
              <el-button
                size="small"
                text
                type="primary"
                :loading="copyingFromStage === stage.lifeStage"
                :disabled="Boolean(copyingFromStage)"
                title="将该阶段的原料复制到当前阶段草稿"
                @click.stop="copyIngredientsFromStage(stage)"
              >
                复制原料
              </el-button>
            </div>
          </div>
        </div>
      </div>

      <!-- 区块 3：货架定位与同分类主蛋白对照 -->
      <div class="panel-section">
        <div class="section-title">
          <span>🏷️ 货架定位与同类对照</span>
          <el-button
            size="small"
            text
            type="primary"
            @click="emit('open-series-release')"
          >
            系列发布资料 →
          </el-button>
        </div>

        <div class="shelf-meta-row">
          <span class="fact-label">需求分类</span>
          <div v-if="insight.taxonomy.links.length" class="tag-wrap">
            <el-tag
              v-for="link in insight.taxonomy.links"
              :key="`${link.kindId}-${link.nodeId}`"
              size="small"
              effect="plain"
              type="primary"
            >
              {{ link.nodePath }}
            </el-tag>
          </div>
          <span v-else class="empty-inline">暂未归类（点右侧「修改分类」即可直接设置）</span>
          <el-button
            size="small"
            text
            type="primary"
            :loading="loadingTaxonomy"
            data-testid="edit-taxonomy-btn"
            @click="openTaxonomyDialog"
          >
            修改分类
          </el-button>
        </div>

        <div class="shelf-meta-row">
          <span class="fact-label">健康标签</span>
          <div v-if="insight.series.healthTagNames.length" class="tag-wrap">
            <el-tag
              v-for="tag in insight.series.healthTagNames"
              :key="tag"
              size="small"
              effect="plain"
            >
              {{ tag }}
            </el-tag>
          </div>
          <span v-else class="empty-inline">暂未选择</span>
        </div>

        <div v-if="peerNodesWithRecipes.length" class="peers-block">
          <div class="peers-title">同分类在架食谱（防主蛋白撞车）</div>
          <div
            v-for="group in peerNodesWithRecipes"
            :key="group.nodeId"
            class="peer-group"
          >
            <div class="peer-group__head">
              <span>{{ group.nodePath }}</span>
              <span class="peer-group__count">共 {{ group.total }} 款</span>
            </div>
            <div class="peer-list">
              <div
                v-for="peer in group.peers.slice(0, 6)"
                :key="peer.seriesId"
                class="peer-row"
              >
                <div class="peer-row__name">
                  <span>{{ peer.name }}</span>
                  <el-tag
                    v-if="peer.status === 'PUBLIC'"
                    size="small"
                    type="success"
                    effect="plain"
                    class="peer-status-tag"
                  >在架</el-tag>
                </div>
                <div class="peer-row__ingredients">
                  <template v-if="peer.mainProteins.length || peer.mainCarbs.length">
                    <span v-if="peer.mainProteins.length" class="peer-chip peer-chip--protein">
                      主蛋白：{{ peer.mainProteins.join(' / ') }}
                    </span>
                    <span v-if="peer.mainCarbs.length" class="peer-chip peer-chip--carb">
                      碳水：{{ peer.mainCarbs.join(' / ') }}
                    </span>
                  </template>
                  <span v-else-if="peer.topIngredients.length" class="peer-chip">
                    {{ peer.topIngredients.slice(0, 3).join('、') }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty-tip-inline">
          归类后这里会自动对照同分类在架食谱的主蛋白与主碳水。
        </div>
      </div>

      <!-- 区块 4：参考爱犬（可选，默认折叠，仅用于看喂食克数换算） -->
      <div class="panel-section panel-section--collapse">
        <el-collapse v-model="openOptionalSections">
          <el-collapse-item name="refDog" :title="referenceDogTitle">
            <div v-if="refDogInsight" class="ref-dog-box">
              <div class="ref-dog-head">
                <span class="ref-dog-name">🐶 {{ refDogInsight.dog.name }}</span>
                <el-button size="small" text type="primary" @click="openDogPicker">
                  更换
                </el-button>
              </div>
              <div class="ref-dog-meta">
                {{ refDogSummary }}
              </div>
              <div class="ref-dog-energy">
                <span>每日参考能量：{{ refDogEnergyText }}</span>
                <span v-if="refDogDailyGrams" class="ref-dog-grams">≈ {{ refDogDailyGrams }} g/天</span>
              </div>
            </div>
            <div v-else class="ref-dog-empty">
              <span>产品线设计不依赖个体狗狗；如需换算示例喂食克数，可选一只参考爱犬。</span>
              <el-button size="small" type="primary" plain @click="openDogPicker">
                选择参考爱犬
              </el-button>
            </div>
          </el-collapse-item>
        </el-collapse>
      </div>
    </template>

    <div v-else class="empty-tip">
      <div>暂无系列定位信息</div>
      <el-button size="small" text type="primary" @click="loadInsight">重试</el-button>
    </div>

    <!-- 方案总览弹窗 -->
    <el-dialog
      v-model="planOverviewVisible"
      title="当前营养方案总览"
      width="560px"
      append-to-body
    >
      <div v-if="activePlan" class="plan-overview-body">
        <div v-if="activePlan.inheritedFrom?.name" class="plan-overview-origin">
          约束沿用自「{{ activePlan.inheritedFrom.name }}」
        </div>
        <div class="plan-overview-section">
          <div class="plan-overview-section__title">方案定位</div>
          <div class="plan-overview-section__text">{{ activePlan.summary }}</div>
        </div>
        <div v-if="activePlan.rationale" class="plan-overview-section">
          <div class="plan-overview-section__title">核心判断与取舍</div>
          <div class="plan-overview-section__text plan-overview-section__text--pre">
            {{ activePlan.rationale }}
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 约束双板块依据弹窗（设立依据 + 结论依据/文献原文/中文直译） -->
    <el-dialog
      v-model="constraintDetailVisible"
      :title="constraintDetail?.title || '约束依据详情'"
      width="560px"
      append-to-body
    >
      <div v-if="constraintDetail" class="constraint-detail-body">
        <div class="constraint-detail-row">
          <span class="constraint-detail-label">当前目标</span>
          <span class="constraint-detail-value">{{ constraintDetail.targetText }}</span>
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">一、设立依据</div>
          <div class="constraint-detail-section__text">
            {{ constraintDetail.establishmentBasis || '未单独填写设立依据' }}
          </div>
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">二、结论依据</div>
          <div v-if="constraintDetail.sourceReference" class="constraint-detail-source">
            来源：{{ constraintDetail.sourceReference }}
          </div>
          <div v-if="constraintDetail.sourceQuote" class="constraint-detail-quote">
            <div class="constraint-detail-quote__label">文献原文</div>
            <div class="constraint-detail-quote__text">{{ constraintDetail.sourceQuote }}</div>
          </div>
          <div v-if="constraintDetail.sourceQuoteZh" class="constraint-detail-quote">
            <div class="constraint-detail-quote__label">中文直译</div>
            <div class="constraint-detail-quote__text">{{ constraintDetail.sourceQuoteZh }}</div>
          </div>
          <div class="constraint-detail-section__text">
            {{ constraintDetail.conclusionBasis || '以本阶段配方定位与评估标准为准' }}
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 可选参考爱犬弹窗 -->
    <el-dialog v-model="dogPickerVisible" title="设置参考爱犬（可选）" width="460px" append-to-body>
      <el-select
        v-model="dogPickerId"
        filterable
        remote
        clearable
        placeholder="搜索爱犬姓名或品种；清空保存即解除关联"
        :remote-method="searchDogs"
        :loading="dogLoading"
        style="width: 100%"
      >
        <el-option v-for="dog in dogOptions" :key="dog.id" :label="dogLabel(dog)" :value="dog.id" />
      </el-select>
      <div class="form-tip">参考爱犬仅用于换算示例每日喂食克数，不参与产品线配方约束，发布后自动解耦。</div>
      <template #footer>
        <el-button @click="dogPickerVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingDog" @click="saveReferenceDog">保存</el-button>
      </template>
    </el-dialog>
    <!-- 内联修改需求分类弹窗 -->
    <TaxonomyClassifyDialog
      v-model="taxonomyDialogVisible"
      :series-ids="[seriesId]"
      :series-name="insight?.series?.name"
      :kinds="taxonomyKinds"
      :initial-node-ids="taxonomyInitialNodeIds"
      :footer-note="
        insight?.series?.businessStatus === 'DRAFT'
          ? '未上架草稿：保存后直接生效并同步至 AI 设计定位（无需先点发布）'
          : undefined
      "
      :success-message="
        insight?.series?.businessStatus === 'DRAFT'
          ? '分类已直接保存并同步 AI 定位'
          : undefined
      "
      @saved="handleTaxonomySaved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { recipeDesignerApi, type AgentPlanConstraint } from '@/api/recipeDesigner'
import { recipeTaxonomyApi } from '@/api/recipeTaxonomy'
import { dogApi } from '@/api/dogs'
import {
  formatPlanConstraintBadge,
  formatPlanRange,
  planUnitLabel
} from '@/utils/recipeDesigner/planConstraints'
import TaxonomyClassifyDialog from './TaxonomyClassifyDialog.vue'
import type {
  CatalogSeriesInsight,
  CatalogSeriesInsightStage,
  DogDesignInsight,
  TaxonomyKindView
} from '@/types/recipeDesigner'

const props = defineProps<{
  seriesId: string
  draftId?: string
  currentItemCount?: number
  energyDensityKcalPerKg?: number | null
  workingTargets?: AgentPlanConstraint[] | null
  catalogMode?: 'ROUTINE' | 'SPECIAL' | null
}>()

const emit = defineEmits<{
  (e: 'switch-stage', lifeStage: string): void
  (e: 'copied-ingredients'): void
  (e: 'open-series-release'): void
  (e: 'dog-changed', dogId: string | null): void
  (e: 'taxonomy-updated'): void
}>()

const loading = ref(false)
const insight = ref<CatalogSeriesInsight | null>(null)
const copyingFromStage = ref<string | null>(null)
const openOptionalSections = ref<string[]>([])
const sessionWorkingTargets = ref<AgentPlanConstraint[]>([])
const sessionCatalogMode = ref<'ROUTINE' | 'SPECIAL' | null>(null)

const taxonomyDialogVisible = ref(false)
const loadingTaxonomy = ref(false)
const taxonomyKinds = ref<TaxonomyKindView[]>([])
const taxonomyInitialNodeIds = ref<string[]>([])

const planOverviewVisible = ref(false)
const constraintDetailVisible = ref(false)
const constraintDetail = ref<{
  title: string
  targetText: string
  establishmentBasis: string
  conclusionBasis: string
  sourceReference: string
  sourceQuote: string
  sourceQuoteZh: string
} | null>(null)

// 参考爱犬（可选）
const refDogInsight = ref<DogDesignInsight | null>(null)
const dogPickerVisible = ref(false)
const dogPickerId = ref<string | undefined>(undefined)
const dogOptions = ref<any[]>([])
const dogLoading = ref(false)
const savingDog = ref(false)

const activePlan = computed(() => insight.value?.activeNutritionPlan ?? null)

const effectiveWorkingTargets = computed<AgentPlanConstraint[]>(
  () => props.workingTargets ?? sessionWorkingTargets.value
)

const effectiveCatalogMode = computed<'ROUTINE' | 'SPECIAL'>(() => {
  if (props.catalogMode) return props.catalogMode
  if (sessionCatalogMode.value) return sessionCatalogMode.value
  if (
    activePlan.value ||
    insight.value?.taxonomy?.hasHealthNeed ||
    (insight.value?.taxonomy?.links ?? []).some((link) => link.kindCode === 'HEALTH_NEED')
  ) {
    return 'SPECIAL'
  }
  return 'ROUTINE'
})

const recommendedStage = computed<CatalogSeriesInsightStage | null>(() => {
  const recCode = insight.value?.currentStage?.recommendedTemplateStage
  if (!recCode) return null
  return insight.value?.stages.find((stage) => stage.lifeStage === recCode) ?? null
})

const peerNodesWithRecipes = computed(() =>
  (insight.value?.taxonomy?.peersByNode ?? []).filter((group) => group.peers.length > 0)
)

const referenceDogTitle = computed(() =>
  refDogInsight.value
    ? `参考爱犬（可选 · ${refDogInsight.value.dog.name}）`
    : '参考爱犬（可选）'
)

const refDogSummary = computed(() => {
  const dog = refDogInsight.value?.dog
  if (!dog) return ''
  const parts: string[] = []
  if (dog.breedName) parts.push(dog.breedName)
  if (dog.lifeStageLabel) parts.push(dog.lifeStageLabel)
  if (dog.currentWeightKg) parts.push(`${dog.currentWeightKg} kg`)
  return parts.join(' · ')
})

const refDogEnergyText = computed(() => {
  const kcal = refDogInsight.value?.dog?.targetFoodKcal
  return typeof kcal === 'number' && kcal > 0 ? `${Math.round(kcal)} kcal/天` : '未计算'
})

const refDogDailyGrams = computed(() => {
  const kcal = refDogInsight.value?.dog?.targetFoodKcal
  const density = props.energyDensityKcalPerKg
  if (!kcal || !density || density <= 0) return null
  return Math.round((kcal / density) * 1000)
})

function stageStatusTagType(status: string): 'success' | 'warning' | 'primary' | 'info' {
  if (status === 'PUBLISHED') return 'success'
  if (status === 'NEEDS_REPUBLISH') return 'warning'
  if (status === 'STAGED') return 'primary'
  return 'info'
}

function formatPlanConstraintRange(constraint: any): string {
  const range = formatPlanRange(
    constraint.min,
    constraint.max,
    constraint.unit,
    constraint.nutrientUnit
  )
  const unit = planUnitLabel(constraint.unit)
  return unit ? `${range} ${unit}` : range
}

function openNumericConstraintDetail(c: any) {
  constraintDetail.value = {
    title: `${c.label || c.key} · 约束依据`,
    targetText: formatPlanConstraintRange(c),
    establishmentBasis: String(c.establishmentBasis ?? '').trim(),
    conclusionBasis: String(c.conclusionBasis ?? c.basis ?? '').trim(),
    sourceReference: String(c.sourceReference ?? c.source ?? '').trim(),
    sourceQuote: String(c.sourceQuote ?? '').trim(),
    sourceQuoteZh: String(c.sourceQuoteZh ?? '').trim()
  }
  constraintDetailVisible.value = true
}

function openNonNutrientConstraintDetail(n: any) {
  constraintDetail.value = {
    title: `${n.label || n.key} · 约束依据`,
    targetText: `${n.value ?? ''}${n.unit || ''}${n.note ? `（${n.note}）` : ''}`,
    establishmentBasis: String(n.establishmentBasis ?? '').trim(),
    conclusionBasis: String(n.conclusionBasis ?? n.note ?? '').trim(),
    sourceReference: String(n.sourceReference ?? '').trim(),
    sourceQuote: String(n.sourceQuote ?? '').trim(),
    sourceQuoteZh: String(n.sourceQuoteZh ?? '').trim()
  }
  constraintDetailVisible.value = true
}

function handleStageRowClick(stage: CatalogSeriesInsightStage) {
  if (stage.lifeStage === insight.value?.currentStage?.lifeStage) return
  emit('switch-stage', stage.lifeStage)
}

async function copyIngredientsFromStage(sourceStage: CatalogSeriesInsightStage) {
  const targetStage = insight.value?.currentStage?.lifeStage
  if (!props.seriesId || !targetStage || copyingFromStage.value) return

  if ((props.currentItemCount ?? 0) > 0) {
    try {
      await ElMessageBox.confirm(
        `当前阶段已有 ${props.currentItemCount} 种原料。从「${sourceStage.label}」复制将覆盖当前草稿原料，确定继续吗？`,
        '覆盖当前原料',
        {
          type: 'warning',
          confirmButtonText: '确认覆盖复制',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }
  }

  copyingFromStage.value = sourceStage.lifeStage
  try {
    await recipeDesignerApi.copySeriesStageIngredients(props.seriesId, targetStage, {
      sourceLifeStage: sourceStage.lifeStage
    })
    ElMessage.success(`已从「${sourceStage.label}」复制原料到当前阶段`)
    emit('copied-ingredients')
    await loadInsight()
  } catch {
    // 拦截器提示
  } finally {
    copyingFromStage.value = null
  }
}

async function loadRefDogInsight(dogId: string | null | undefined) {
  if (!dogId) {
    refDogInsight.value = null
    return
  }
  try {
    refDogInsight.value = await recipeDesignerApi.getDogDesignInsight(
      dogId,
      90,
      props.draftId
    )
  } catch {
    refDogInsight.value = null
  }
}

let insightRequestSeq = 0

async function loadInsight() {
  const reqSeq = ++insightRequestSeq
  if (!props.seriesId) {
    insight.value = null
    sessionWorkingTargets.value = []
    sessionCatalogMode.value = null
    return
  }
  loading.value = true
  try {
    const shouldFetchSession =
      Boolean(props.draftId) &&
      typeof recipeDesignerApi.getAgentSession === 'function' &&
      (props.workingTargets == null || props.catalogMode == null)
    const [insightRes, sessionRes] = await Promise.allSettled([
      recipeDesignerApi.getCatalogSeriesInsight(props.seriesId, props.draftId),
      shouldFetchSession
        ? recipeDesignerApi.getAgentSession(props.draftId!)
        : Promise.resolve(null)
    ])
    if (reqSeq !== insightRequestSeq) return
    if (insightRes.status === 'fulfilled') {
      insight.value = insightRes.value
      void loadRefDogInsight(insightRes.value.series.referenceDogId)
    } else {
      insight.value = null
    }
    if (shouldFetchSession) {
      if (sessionRes.status === 'fulfilled' && sessionRes.value) {
        sessionWorkingTargets.value = Array.isArray(sessionRes.value.workingTargets)
          ? sessionRes.value.workingTargets
          : []
        sessionCatalogMode.value = sessionRes.value.catalogMode ?? null
      } else {
        sessionWorkingTargets.value = []
        sessionCatalogMode.value = null
      }
    }
  } catch {
    if (reqSeq === insightRequestSeq) {
      insight.value = null
    }
  } finally {
    if (reqSeq === insightRequestSeq) {
      loading.value = false
    }
  }
}

async function openTaxonomyDialog() {
  if (!props.seriesId || loadingTaxonomy.value) return
  loadingTaxonomy.value = true
  try {
    const [treeRes, linksRes] = await Promise.all([
      recipeTaxonomyApi.getTree({ designMode: 'CATALOG' }),
      recipeTaxonomyApi.getSeriesLinks(props.seriesId).catch(() => null)
    ])
    taxonomyKinds.value = Array.isArray(treeRes?.kinds) ? treeRes.kinds : []
    const rawLinks = Array.isArray(linksRes)
      ? linksRes
      : Array.isArray((linksRes as { links?: unknown[] } | null)?.links)
        ? (linksRes as { links: Array<{ nodeId?: string }> }).links
        : (insight.value?.taxonomy?.links ?? [])
    taxonomyInitialNodeIds.value = rawLinks
      .map((item) => String((item as { nodeId?: string })?.nodeId ?? '').trim())
      .filter(Boolean)
    taxonomyDialogVisible.value = true
  } catch {
    // 拦截器提示
  } finally {
    loadingTaxonomy.value = false
  }
}

async function handleTaxonomySaved() {
  emit('taxonomy-updated')
  await loadInsight()
}

async function searchDogs(query: string) {
  dogLoading.value = true
  try {
    const res = await dogApi.list({ search: query || undefined, page: 1, pageSize: 20 })
    dogOptions.value = Array.isArray((res as any)?.data)
      ? (res as any).data
      : Array.isArray(res)
        ? (res as any)
        : []
  } catch {
    dogOptions.value = []
  } finally {
    dogLoading.value = false
  }
}

function dogLabel(dog: any): string {
  const breed = dog.breedName || dog.customBreedName || ''
  const weight = dog.currentWeightKg ? `${dog.currentWeightKg}kg` : ''
  return [dog.name || '未命名', breed, weight].filter(Boolean).join(' · ')
}

function openDogPicker() {
  dogPickerId.value = insight.value?.series.referenceDogId ?? undefined
  dogPickerVisible.value = true
  void searchDogs('')
}

async function saveReferenceDog() {
  if (!props.seriesId) return
  savingDog.value = true
  try {
    const nextId = dogPickerId.value || null
    await recipeDesignerApi.setReferenceDog(props.seriesId, nextId)
    dogPickerVisible.value = false
    emit('dog-changed', nextId)
    await loadInsight()
    ElMessage.success(nextId ? '已更新参考爱犬' : '已取消参考爱犬')
  } catch {
    // 拦截器提示
  } finally {
    savingDog.value = false
  }
}

watch(
  () => [props.seriesId, props.draftId] as const,
  () => {
    void loadInsight()
  },
  { immediate: true }
)

watch(
  () => [props.workingTargets, props.catalogMode] as const,
  ([nextTargets, nextMode], prev) => {
    if (nextTargets != null) {
      sessionWorkingTargets.value = nextTargets
    }
    if (nextMode != null) {
      sessionCatalogMode.value = nextMode
    }
    const turnedNull =
      Boolean(prev) &&
      ((nextTargets === null && prev?.[0] != null) ||
        (nextMode === null && prev?.[1] != null))
    if (turnedNull && props.seriesId && props.draftId) {
      void loadInsight()
    }
  }
)

defineExpose({
  refresh: loadInsight
})
</script>

<style scoped>
.catalog-insight-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 12px 20px;
  font-size: 12.5px;
  color: #303133;
}

.panel-loading {
  min-height: 160px;
}

.panel-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
}

.panel-section:last-child {
  border-bottom: none;
}

.active-plan-pin {
  background: #fdf6ec;
  border: 1px solid #f3d19e;
  border-radius: 8px;
  padding: 10px;
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-weight: 600;
  font-size: 13px;
  color: #303133;
}

.active-plan-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.plan-overview-btn {
  padding: 0 4px;
}

.fact-value {
  line-height: 1.5;
  color: #303133;
}

.plan-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plan-chip-btn {
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.plan-chip--clickable {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.plan-chip__info {
  opacity: 0.75;
}

.plan-nonnutrient-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.plan-nonnutrient-item {
  font-size: 12px;
  line-height: 1.45;
  padding: 4px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.7);
}

.plan-nonnutrient-item--clickable {
  cursor: pointer;
}

.plan-nonnutrient-item--clickable:hover {
  background: #fff;
}

.plan-nonnutrient-label {
  font-weight: 600;
}

.plan-nonnutrient-note {
  color: #606266;
}

.plan-nonnutrient-detail-cue {
  margin-left: 6px;
  color: #409eff;
  font-size: 11px;
}

.template-hint-box {
  padding: 7px 9px;
  border-radius: 6px;
  background: #f4f8ff;
  border: 1px solid #d9ecff;
  color: #3b5998;
  font-size: 12px;
  line-height: 1.5;
}

.template-recommend-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border-radius: 8px;
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
}

.template-recommend-card__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.template-recommend-card__badge {
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: #67c23a;
  padding: 1px 6px;
  border-radius: 4px;
}

.template-recommend-card__name {
  font-weight: 600;
  color: #303133;
}

.template-recommend-card__meta {
  font-size: 11.5px;
  color: #606266;
}

.template-recommend-card__foods {
  font-size: 12px;
  color: #606266;
}

.template-recommend-card__btn {
  width: 100%;
}

.template-missing-tip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 7px 9px;
  border-radius: 6px;
  background: #fafafa;
  border: 1px dashed #dcdfe6;
  color: #606266;
  font-size: 12px;
}

.stage-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.stage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 8px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
  background: #fff;
  transition: border-color 0.15s, background-color 0.15s;
}

.stage-row:hover {
  border-color: #c6e2ff;
}

.stage-row.is-current {
  border-color: #409eff;
  background: #ecf5ff;
}

.stage-row.is-recommended:not(.is-current) {
  border-color: #b3e19d;
  background: #f7fcf4;
}

.stage-row__main {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.stage-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.stage-row__label {
  font-weight: 600;
  font-size: 12.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.stage-current-pill,
.stage-template-pill {
  font-size: 10.5px;
  font-weight: 500;
  padding: 0 4px;
  border-radius: 3px;
}

.stage-current-pill {
  background: #409eff;
  color: #fff;
}

.stage-template-pill {
  background: #e1f3d8;
  color: #529b2e;
}

.stage-row__foods {
  margin-top: 3px;
  font-size: 11.5px;
  color: #606266;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stage-row__foods.is-empty {
  color: #a8abb2;
}

.shelf-meta-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.fact-label {
  font-size: 11.5px;
  color: #909399;
}

.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.empty-inline,
.empty-tip-inline {
  font-size: 12px;
  color: #909399;
}

.peers-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 2px;
}

.peers-title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}

.peer-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 8px;
  border-radius: 6px;
  background: #fafafa;
  border: 1px solid #ebeef5;
}

.peer-group__head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
}

.peer-group__count {
  font-weight: 400;
  color: #909399;
}

.peer-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.peer-row {
  padding-top: 5px;
  border-top: 1px dashed #e4e7ed;
}

.peer-row:first-child {
  padding-top: 0;
  border-top: none;
}

.peer-row__name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #303133;
}

.peer-status-tag {
  transform: scale(0.9);
}

.peer-row__ingredients {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 3px;
}

.peer-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #f0f2f5;
  color: #606266;
}

.peer-chip--protein {
  background: #fef0f0;
  color: #c45656;
}

.peer-chip--carb {
  background: #fdf6ec;
  color: #b88230;
}

.ref-dog-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ref-dog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ref-dog-name {
  font-weight: 600;
}

.ref-dog-meta {
  font-size: 12px;
  color: #606266;
}

.ref-dog-energy {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #303133;
}

.ref-dog-grams {
  font-weight: 600;
  color: #409eff;
}

.ref-dog-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  color: #909399;
}

.empty-tip {
  text-align: center;
  padding: 24px 12px;
  color: #909399;
}

.form-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}

.plan-overview-body,
.constraint-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  line-height: 1.6;
}

.plan-overview-origin {
  padding: 6px 10px;
  border-radius: 6px;
  background: #f4f8ff;
  color: #409eff;
  font-size: 12px;
}

.plan-overview-section__title,
.constraint-detail-section__title {
  font-weight: 600;
  color: #303133;
  margin-bottom: 4px;
}

.plan-overview-section__text--pre {
  white-space: pre-wrap;
}

.constraint-detail-row {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  background: #f5f7fa;
  border-radius: 6px;
}

.constraint-detail-label {
  color: #909399;
}

.constraint-detail-value {
  font-weight: 600;
}

.constraint-detail-source {
  font-size: 12px;
  color: #409eff;
  margin-bottom: 6px;
}

.constraint-detail-quote {
  padding: 8px 10px;
  border-left: 3px solid #dcdfe6;
  background: #fafafa;
  margin-bottom: 6px;
  font-size: 12px;
}

.constraint-detail-quote__label {
  font-weight: 600;
  color: #606266;
  margin-bottom: 2px;
}

.mode-pin {
  background: #f4f7fc;
  border: 1px solid #d9e6fb;
  border-radius: 8px;
  padding: 8px 10px;
}

.mode-sub-hint {
  font-size: 11.5px;
  color: #606266;
  line-height: 1.45;
}

.working-targets-pin {
  background: #ecf5ff;
  border: 1px solid #b3d8ff;
  border-radius: 8px;
  padding: 10px;
}

.working-targets-hint {
  font-size: 11.5px;
  color: #409eff;
  line-height: 1.45;
}
</style>
