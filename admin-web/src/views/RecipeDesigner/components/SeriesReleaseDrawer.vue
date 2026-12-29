<template>
  <el-drawer
    v-model="visible"
    size="820px"
    destroy-on-close
    :before-close="handleBeforeClose"
  >
    <template #header>
      <div class="sr-head">
        <div class="sr-head__text">
          <span class="sr-head__title">产品线发布</span>
          <span class="sr-head__sub">{{ headSubtitle }}</span>
        </div>
        <el-tag v-if="loading" size="small" type="info" effect="dark">检查中…</el-tag>
        <el-tag v-else-if="readiness" size="small" :type="statePill.type" effect="plain">
          {{ statePill.label }}
        </el-tag>
        <el-tag v-else-if="error" size="small" type="danger" effect="dark">检查失败</el-tag>
      </div>
    </template>

    <div v-if="loading && !readiness" class="sr-loading">
      <el-skeleton :rows="6" animated />
    </div>

    <div v-else-if="error && !readiness" class="sr-error">
      <el-alert type="error" :closable="false" show-icon title="发布检查加载失败" :description="error" />
      <el-button type="primary" :loading="loading" @click="loadReadiness">重试</el-button>
    </div>

    <div v-else-if="readiness" v-loading="loading" class="sr">
      <!-- 差什么：只在真有问题时出现，一行说清 -->
      <div v-if="readiness.blockers.length" class="sr-notice">
        <el-icon class="sr-notice__icon"><WarningFilled /></el-icon>
        <span>还差 {{ readiness.blockers.length }} 项：<b>{{ blockerText }}</b></span>
        <span class="sr-link" @click="editing = true">去填写</span>
      </div>

      <div v-if="isTemporaryName" class="sr-notice">
        <el-icon class="sr-notice__icon"><WarningFilled /></el-icon>
        <span>还是临时名称，不能发布：先改成正式名称（最多 12 个字）</span>
        <span class="sr-link" @click="editing = true">去改名</span>
      </div>

      <!-- 这次会上线什么 -->
      <section v-if="changeRows.length" class="sr-sec">
        <h3 class="sr-sec__title">{{ hasLive ? '这次发布会改变顾客看到的内容' : '这次上线包含什么' }}</h3>
        <div v-for="row in changeRows" :key="row.label" class="sr-chg">
          <span class="sr-chg__label">{{ row.label }}</span>
          <span class="sr-chg__text">{{ row.text }}</span>
        </div>
      </section>

      <!-- 各生命阶段核对（整合原「入仓检查」：逐阶段自动体检 + 内联制作步骤 + 发布时自动入库） -->
      <section class="sr-sec sr-stages-sec" data-testid="sr-stage-checks-section">
        <div class="sr-sec__head">
          <div class="sr-sec__title-row">
            <h3 class="sr-sec__title">各生命阶段核对</h3>
            <span class="sr-sec__sub">
              {{ stageCheckSummaryText }}
            </span>
          </div>
          <el-button
            size="small"
            text
            type="primary"
            :loading="stageDraftLoading"
            @click="loadStageDraftChecks"
          >
            重新核对
          </el-button>
        </div>

        <div v-if="activeStageRows.length === 0" class="sr-stages-empty">
          还没有已配料的生命阶段，请先在下方选择任意阶段完成配料后再上线。
        </div>

        <div v-else v-loading="stageDraftLoading" class="sr-stage-list">
          <div
            v-for="row in activeStageRows"
            :key="row.stage.stageCode"
            class="sr-stage-card"
            :class="{
              'is-blocked': row.hasDraftIssues,
              'is-ready': row.canAutoStage || row.stage.actionable
            }"
            :data-testid="`sr-stage-card-${row.stage.stageCode}`"
          >
            <div class="sr-stage-card__top">
              <div class="sr-stage-card__left">
                <el-checkbox
                  v-if="row.canAutoStage"
                  :model-value="stageCheckSelectedMap[row.stage.stageCode] !== false"
                  @update:model-value="(val: any) => setStageAutoInclude(row.stage.stageCode, Boolean(val))"
                />
                <span class="sr-stage-card__name">{{ row.stage.label }}</span>
                <el-tag size="small" :type="row.pillType" effect="plain">
                  {{ row.pillLabel }}
                </el-tag>
              </div>
              <div class="sr-stage-card__actions">
                <el-button
                  v-if="row.stage.designDraftId"
                  size="small"
                  text
                  :type="row.missingSteps ? 'danger' : 'primary'"
                  @click="toggleStageSteps(row.stage.stageCode)"
                >
                  {{
                    expandedStepsStageCode === row.stage.stageCode
                      ? '收起步骤'
                      : row.missingSteps
                        ? '补齐制作步骤'
                        : '制作步骤'
                  }}
                </el-button>
                <el-button
                  v-if="row.stage.designDraftId && row.draftReadiness?.summary.reportAvailable"
                  size="small"
                  text
                  type="primary"
                  @click="openStageNutritionReport(row.stage.designDraftId!, row.draftReadiness!)"
                >
                  营养报告
                </el-button>
                <el-button
                  size="small"
                  text
                  @click="openStageDesigner(row.stage)"
                >
                  编辑配方
                </el-button>
              </div>
            </div>

            <!-- 未通过的阶段门槛 -->
            <div v-if="row.draftReadiness && row.draftReadiness.blockers.length > 0" class="sr-stage-issues">
              <div
                v-for="(issue, idx) in row.draftReadiness.blockers"
                :key="`${row.stage.stageCode}-b-${idx}`"
                class="sr-stage-issue sr-stage-issue--error"
              >
                <span class="sr-stage-issue__text">✗ {{ issue.message }}</span>
                <el-button
                  v-if="issue.code === 'PRODUCTION_STEPS_REQUIRED'"
                  size="small"
                  link
                  type="danger"
                  @click="expandedStepsStageCode = row.stage.stageCode"
                >
                  立即填写 →
                </el-button>
                <el-button
                  v-else
                  size="small"
                  link
                  type="danger"
                  @click="openStageDesigner(row.stage)"
                >
                  去配方修改 →
                </el-button>
              </div>
            </div>

            <!-- 需关注的阶段提示 -->
            <div v-if="row.draftReadiness && row.draftReadiness.warnings.length > 0" class="sr-stage-issues">
              <div
                v-for="(warn, idx) in row.draftReadiness.warnings"
                :key="`${row.stage.stageCode}-w-${idx}`"
                class="sr-stage-issue sr-stage-issue--warn"
              >
                <span class="sr-stage-issue__text">! {{ warn.message }}</span>
              </div>
            </div>

            <!-- 未完全合规且计划发布时：内联填写人工审核备注 -->
            <div
              v-if="row.needsReviewNote && row.canAutoStage && stageCheckSelectedMap[row.stage.stageCode] !== false"
              class="sr-stage-review"
            >
              <div class="sr-stage-review__label">
                未完全合规 · 人工审核说明 <span class="sr-req">*</span>
              </div>
              <el-input
                v-model="stageReviewNotes[row.stage.stageCode]"
                type="textarea"
                :rows="2"
                maxlength="400"
                show-word-limit
                placeholder="请填写人工复核意见（填写后即可随发布自动入库）"
              />
            </div>

            <!-- 内联制作步骤编辑区 -->
            <div
              v-if="row.stage.designDraftId && expandedStepsStageCode === row.stage.stageCode"
              class="sr-stage-steps-box"
            >
              <ProductionStepsEditor
                ref="inlineStepsEditorRef"
                :draft-id="row.stage.designDraftId"
                @saved="reloadSingleStageReadiness(row.stage)"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 顾客会看到的样子 -->
      <section class="sr-sec">
        <div class="sr-sec__head">
          <h3 class="sr-sec__title">顾客会看到的样子</h3>
          <span class="sr-link" @click="toggleEditing">{{ editing ? '收起编辑' : '编辑资料' }}</span>
        </div>

        <div class="sr-look">
          <div class="series-release__cover">
            <el-upload
              class="sr-cover-upload"
              :show-file-list="false"
              :before-upload="handleCoverUpload"
              :disabled="uploading"
              accept="image/jpeg,image/png,image/webp"
            >
              <div class="sr-cover" :class="{ 'is-empty': !form.coverImageUrl }">
                <img
                  v-if="form.coverImageUrl"
                  :src="form.coverImageUrl"
                  alt="封面图"
                  @click.stop="openCoverPreview(form.coverImageUrl)"
                />
                <span v-else class="sr-cover__empty">上传封面图</span>
                <span v-if="badgeText" class="sr-cover__badge">{{ badgeText }}</span>
                <span v-if="uploading" class="sr-cover__mask">
                  上传中…
                </span>
              </div>
            </el-upload>
            <el-upload
              v-if="form.coverImageUrl"
              :show-file-list="false"
              :before-upload="handleCoverUpload"
              :disabled="uploading"
              accept="image/jpeg,image/png,image/webp"
            >
              <span class="sr-link sr-cover__change">更换封面</span>
            </el-upload>
            <div class="sr-hint">建议 16:9 横图（750×422）</div>
          </div>
          <div class="sr-look__info">
            <div class="sr-look__name">{{ effectiveName }}</div>
            <div class="sr-look__selling" :class="{ 'is-empty': !readiness.presentation.sellingPoint }">
              {{ readiness.presentation.sellingPoint || '还没有填写一句话卖点' }}
            </div>
            <div v-if="readiness.presentation.coverBadges.length" class="sr-look__badges">
              <el-tag
                v-for="badge in readiness.presentation.coverBadges"
                :key="badge"
                size="small"
                type="primary"
                effect="plain"
              >
                {{ badge }}
              </el-tag>
            </div>
          </div>
        </div>

        <div v-if="editing" class="sr-edit">
          <div class="sr-edit__head">
            改完自动存成草稿，发布后才对顾客生效
            <span class="sr-edit__state">{{ draftSavedText }}</span>
          </div>

          <el-alert
            v-if="draftSaveError"
            class="sr-edit__error"
            type="error"
            :closable="false"
            show-icon
            :title="draftSaveError"
          />

          <div class="sr-field">
            <label class="sr-field__label">健康标签</label>
            <div class="sr-field__body">
              <el-select
                v-model="tagDraft"
                multiple
                filterable
                clearable
                collapse-tags
                collapse-tags-tooltip
                :loading="healthTagsLoading"
                placeholder="至少选择一个健康标签"
                class="sr-select"
                @change="saveHealthTags"
              >
                <el-option
                  v-for="tag in leafHealthTags"
                  :key="tag.id"
                  :label="tag.name"
                  :value="tag.id"
                />
              </el-select>
              <div class="sr-hint">
                至少一个才能发布；低脂 / 易消化 / 单一动物蛋白会进「需求」筛选，其它标签只做展示。
              </div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">食谱名称</label>
            <div class="sr-field__body">
              <div class="sr-name-row">
                <el-input
                  v-model="nameDraft"
                  placeholder="例如：燕麦鳕鱼猪肉"
                  clearable
                  @blur="commitNameDraft"
                  @keyup.enter="commitNameDraft"
                />
                <span class="sr-name-counter" :class="{ 'is-over': isNameOverLimit }">
                  {{ nameCharLength }} / {{ RECIPE_NAME_MAX_LENGTH }}
                </span>
              </div>
              <div v-if="isNameOverLimit" class="sr-name-over-tip">
                超过 {{ RECIPE_NAME_MAX_LENGTH }} 个字，保存不了——标签是一行不换行的，多一个字印不下。
              </div>
              <div class="sr-hint">纯食材精简命名、主蛋白放最后、不带竖线「|」，最多 12 个字——多了标签印不下。</div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">需求分类</label>
            <div class="sr-field__body">
              <QuickTaxonomyPicker
                :series-id="seriesId"
                :show-title="false"
                :persist-links="persistTaxonomyDraft"
              />
              <div class="sr-hint">归类先存进发布草稿，点「发布这一版」后才进货架分组。</div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">一句话卖点</label>
            <div class="sr-field__body">
              <el-input
                v-model="sellingDraft"
                type="textarea"
                :rows="3"
                :maxlength="RECIPE_PRESENTATION_LIMITS.sellingPoint"
                show-word-limit
                placeholder="建议 45–70 字（约两句话）：第一句讲核心食材搭配与客观营养结构，第二句讲适合的日常喂养场景"
                @change="saveSellingPoint"
              />
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">封面角标</label>
            <div class="sr-field__body">
              <el-select
                v-model="badgeDraft"
                multiple
                :multiple-limit="2"
                filterable
                clearable
                collapse-tags
                collapse-tags-tooltip
                :loading="healthTagsLoading"
                placeholder="从合规词表选择差异化标签（最多 2 个）"
                class="sr-select"
                @change="saveBadges"
              >
                <el-option
                  v-for="tag in eligibleHealthTags"
                  :key="tag.id"
                  :label="tag.name"
                  :value="tag.id"
                />
              </el-select>
              <div class="sr-hint">只选能拉开差异的特征标签（勿放 FEDIAF、鲜肉现制等全店通用背书）；不选则封面左下角留空。</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 还没设计的阶段：一行，点名字直接去设计 -->
      <div v-if="blankStages.length" class="sr-blank">
        <span class="sr-blank__label">还没设计</span>
        <template v-for="(stage, index) in blankStages" :key="stage.stageCode">
          <span v-if="index > 0" class="sr-blank__sep">·</span>
          <span class="sr-link" @click="openStageDesigner(stage)">{{ stage.label }}</span>
        </template>
      </div>
    </div>

    <template #footer>
      <div v-if="readiness" class="sr-foot">
        <span class="sr-foot__tip">{{ footerTip }}</span>
        <div class="sr-foot__actions">
          <el-button
            v-if="activeStageRows.length > 0"
            size="small"
            plain
            data-testid="release-open-stage-compare"
            @click="stageCompareDialogVisible = true"
          >
            5 阶段对比
          </el-button>
          <el-button v-if="canUnpublish && isAdmin" type="danger" text :loading="unpublishing" @click="handleUnpublish">
            下架整个系列
          </el-button>
          <el-button v-if="showPublish && isAdmin" type="success" :loading="publishing" :disabled="!canTriggerRelease" @click="handleRelease">
            {{ hasLive ? '发布这一版' : '上线这条产品线' }}
          </el-button>
          <el-button v-else @click="visible = false">关闭</el-button>
        </div>
      </div>
    </template>

    <!-- 点封面缩略图看大图 -->
    <el-dialog v-model="coverPreviewVisible" title="封面图预览" width="720px" append-to-body>
      <img
        v-if="coverPreviewUrl"
        :src="coverPreviewUrl"
        alt="封面图大图"
        class="series-release__cover-preview-large"
      />
    </el-dialog>

    <!-- 阶段营养报告预览抽屉 -->
    <NutritionReportDrawer
      v-model="reportDrawerVisible"
      :snapshot="reportSnapshot"
      :loading="reportLoading"
      :error="reportError"
      @retry="retryStageNutritionReport"
    />

    <!-- 5 生命阶段横向对比弹窗 -->
    <CatalogStageCompareDialog
      v-model="stageCompareDialogVisible"
      :stages="releaseCompareSeeds"
      @switch-stage="handleSwitchStageFromCompare"
    />
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadProps } from 'element-plus'
import { WarningFilled } from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { recipeApi } from '@/api/recipes'
import { recipeHealthTagApi, type RecipeHealthTag } from '@/api/recipeHealthTags'
import {
  RECIPE_PRESENTATION_LIMITS,
  validatePresentationCoverFile
} from '@/utils/recipeDesigner/presentation'
import { isTemporarySeriesName } from '@/utils/recipeDesigner/seriesName'
import { getApiErrorMessage } from '@/utils/apiError'
import { useIsAdmin } from '@/composables/useAdminRole'
import NutritionReportDrawer from './NutritionReportDrawer.vue'
import CatalogStageCompareDialog from './CatalogStageCompareDialog.vue'
import ProductionStepsEditor from './ProductionStepsEditor.vue'
import QuickTaxonomyPicker from './QuickTaxonomyPicker.vue'
import { resolveNutritionReportAction } from '@/utils/recipeDesigner/nutritionReport'
import type {
  DraftLaunchReadiness,
  DraftNutritionReportEnvelope,
  SeriesReleaseDraftField,
  SeriesReleaseReadiness,
  SeriesReleaseResult,
  SeriesReleaseStageReadiness
} from '@/types/recipeDesigner'

const props = defineProps<{
  modelValue: boolean
  seriesId: string
  seriesName?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'released', result: SeriesReleaseResult): void
  (e: 'updated', result: unknown): void
  (e: 'saved'): void
  /** 去设计某个还没做的阶段：交给列表页复用它的进编辑器逻辑 */
  (e: 'design-stage', stageCode: string): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})

const isAdmin = useIsAdmin()
const readiness = ref<SeriesReleaseReadiness | null>(null)
const loading = ref(false)
const error = ref('')

const editing = ref(false)
const uploading = ref(false)
const publishing = ref(false)
const unpublishing = ref(false)

// 阶段核对（整合原「入仓检查」：加载各未入库草稿体检结果、制作步骤、营养报告与审核说明）
const stageDraftLoading = ref(false)
const stageDraftReadinessMap = reactive<Record<string, DraftLaunchReadiness>>({})
const stageCheckSelectedMap = reactive<Record<string, boolean>>({})
const stageReviewNotes = reactive<Record<string, string>>({})
const expandedStepsStageCode = ref<string | null>(null)
const inlineStepsEditorRef = ref<InstanceType<typeof ProductionStepsEditor> | InstanceType<typeof ProductionStepsEditor>[] | null>(null)

async function flushInlineStepsEditor(): Promise<boolean> {
  const raw = inlineStepsEditorRef.value
  const instance = Array.isArray(raw) ? raw[0] : raw
  if (!instance?.save) return true
  const ok = await instance.save()
  return ok !== false
}
let stageCheckSeq = 0

// 营养报告预览
const reportDrawerVisible = ref(false)
const reportSnapshot = ref<DraftNutritionReportEnvelope | null>(null)
const reportLoading = ref(false)
const reportError = ref('')
let activeReportDraftId = ''
let activeReportReadiness: DraftLaunchReadiness | null = null
let reportRequestSeq = 0

/**
 * 草稿保存队列（2026-11-08 审核修复）。
 *
 * 之前 `draftSaving` 为真时直接 return，连点保存会静默丢掉后一次输入；
 * 现在改成一串 patch 排队 / 合并，最后一个字段值一定写得进去。
 */
interface QueuedDraftSave {
  seriesId: string
  patch: Record<string, unknown>
  resolve: () => void
  reject: (reason?: unknown) => void
}
const saveQueue: QueuedDraftSave[] = []
let saveLoop: Promise<void> | null = null
const draftSaving = ref(false)
const draftSaveError = ref('')
const draftSavedAt = ref<Date | null>(null)
/**
 * 乐观锁基线：打开抽屉 / 上次保存拿到的 `releaseDraft.updatedAt`。
 * 与数据库对不上时后端 409，避免两个人同时改互相覆盖。
 */
const expectedUpdatedAt = ref<string | null>(null)

const RECIPE_NAME_MAX_LENGTH = 12
const nameDraft = ref('')
const sellingDraft = ref('')
const badgeDraft = ref<string[]>([])
const tagDraft = ref<string[]>([])

const nameCharLength = computed(() => [...(nameDraft.value || '').trim()].length)
const isNameOverLimit = computed(() => nameCharLength.value > RECIPE_NAME_MAX_LENGTH)

const healthTags = ref<RecipeHealthTag[]>([])
const healthTagsLoading = ref(false)
/** 只让叶子标签可选：分组标签（原料事实/营养特性…）不作为发布标签 */
const leafHealthTags = computed(() => {
  const parentIds = new Set(
    healthTags.value
      .map((tag) => tag.parentId)
      .filter((id): id is string => Boolean(id))
  )
  return healthTags.value.filter((tag) => !parentIds.has(tag.id))
})

/** 本次会话里上传、但还没被发布固化的封面，换掉时要回收 */
const pendingCoverUrl = ref('')

/** 点封面缩略图看大图 */
const coverPreviewUrl = ref('')
const stageCompareDialogVisible = ref(false)
const releaseCompareSeeds = computed(() =>
  (readiness.value?.stages ?? []).map((stage) => ({
    lifeStage: stage.stageCode,
    label: stage.label,
    draftId: stage.designDraftId ?? null,
    statusText:
      stage.status === 'PUBLIC'
        ? stage.hasPendingUpdate
          ? '已发布 · 待更新'
          : '已发布'
        : stage.status === 'READY'
          ? '已入库'
          : stage.status === 'DRAFT'
            ? '草稿中'
            : '未设计',
    isCurrent: false
  }))
)
function handleSwitchStageFromCompare(stageCode: string) {
  stageCompareDialogVisible.value = false
  visible.value = false
  emit('design-stage', stageCode)
}
const coverPreviewVisible = computed({
  get: () => Boolean(coverPreviewUrl.value),
  set: (visible: boolean) => {
    if (!visible) coverPreviewUrl.value = ''
  }
})

/** 展示资料的只读快照：模板里统一从这取，避免各处散着读 readiness */
const form = computed(() => ({
  coverImageUrl: readiness.value?.presentation.coverImageUrl ?? ''
}))

const DRAFT_FIELD_LABELS: Record<SeriesReleaseDraftField, string> = {
  name: '食谱名称',
  coverImageUrl: '封面图',
  coverTitle: '封面标题',
  sellingPoint: '一句话卖点',
  targetHealthTags: '健康标签',
  coverBadges: '封面角标',
  taxonomy: '需求分类'
}

const hasLive = computed(() => readiness.value?.businessStatus === 'PUBLIC')
const hasDraft = computed(() => readiness.value?.releaseDraft?.exists === true)
/** 有待上线 / 待更新的配方版本（只有新版本、没改资料时也要能发） */
const actionableCount = computed(
  () => readiness.value?.stages.filter((stage) => stage.actionable).length ?? 0
)

interface ActiveStageCheckRow {
  stage: SeriesReleaseStageReadiness
  draftReadiness: DraftLaunchReadiness | null
  hasUnstagedDraftItems: boolean
  canAutoStage: boolean
  hasDraftIssues: boolean
  missingSteps: boolean
  needsReviewNote: boolean
  pillLabel: string
  pillType: 'success' | 'warning' | 'primary' | 'danger' | 'info'
}

const activeStageRows = computed<ActiveStageCheckRow[]>(() => {
  const stages = readiness.value?.stages ?? []
  const rows: ActiveStageCheckRow[] = []
  for (const stage of stages) {
    const dr = stage.designDraftId ? stageDraftReadinessMap[stage.stageCode] ?? null : null
    const hasUnstagedDraftItems = Boolean(
      stage.designDraftId &&
        (dr ? dr.summary.itemCount > 0 : stage.status === 'DRAFT')
    )
    const isActive =
      stage.status === 'PUBLIC' ||
      stage.status === 'READY' ||
      hasUnstagedDraftItems
    if (!isActive) continue

    const hasDraftIssues = Boolean(hasUnstagedDraftItems && dr && !dr.ready)
    const canAutoStage = Boolean(hasUnstagedDraftItems && dr && dr.ready)
    const missingSteps = Boolean(
      dr?.blockers.some((b) => b.code === 'PRODUCTION_STEPS_REQUIRED')
    )
    const needsReviewNote = Boolean(
      dr?.warnings.some((w) => w.code === 'REVIEW_REQUIRED')
    )

    let pillLabel = '已上线'
    let pillType: ActiveStageCheckRow['pillType'] = 'success'
    if (hasDraftIssues) {
      pillLabel = `待处理 ${dr?.blockers.length ?? 1} 项`
      pillType = 'danger'
    } else if (canAutoStage) {
      pillLabel = stage.status === 'PUBLIC' ? '有改动 · 发布时自动更新' : '核对通过 · 自动入库'
      pillType = 'success'
    } else if (hasUnstagedDraftItems && !dr) {
      pillLabel = '核对中…'
      pillType = 'info'
    } else if (stage.status === 'READY') {
      pillLabel = `已入仓待发 v${stage.latestRecipeVersion ?? 1}`
      pillType = 'primary'
    } else if (stage.status === 'PUBLIC' && stage.hasPendingUpdate) {
      pillLabel = `有新版本待发 v${stage.publishedRecipeVersion ?? '-'} → v${stage.latestRecipeVersion ?? '-'}`
      pillType = 'warning'
    } else if (stage.status === 'PUBLIC') {
      pillLabel = `已上线 v${stage.publishedRecipeVersion ?? stage.latestRecipeVersion ?? 1}`
      pillType = 'success'
    }

    rows.push({
      stage,
      draftReadiness: dr,
      hasUnstagedDraftItems,
      canAutoStage,
      hasDraftIssues,
      missingSteps,
      needsReviewNote,
      pillLabel,
      pillType
    })
  }
  return rows
})

const autoStageCandidates = computed(() =>
  activeStageRows.value.filter(
    (row) =>
      row.canAutoStage &&
      stageCheckSelectedMap[row.stage.stageCode] !== false
  )
)

const missingReviewNoteStages = computed(() =>
  autoStageCandidates.value.filter(
    (row) =>
      row.needsReviewNote &&
      !String(stageReviewNotes[row.stage.stageCode] ?? '').trim()
  )
)

const stageCheckSummaryText = computed(() => {
  const activeCount = activeStageRows.value.length
  if (activeCount === 0) return '暂无已配料阶段'
  const readyAuto = autoStageCandidates.value.length
  const blocked = activeStageRows.value.filter((r) => r.hasDraftIssues).length
  const parts = [`已配料 ${activeCount}/5`]
  if (readyAuto > 0) parts.push(`${readyAuto} 个发布时自动入库`)
  if (blocked > 0) parts.push(`${blocked} 个有待处理项`)
  return parts.join(' · ')
})

const hasPendingStages = computed(
  () => actionableCount.value > 0 || autoStageCandidates.value.length > 0
)

const canTriggerRelease = computed(() => {
  const value = readiness.value
  if (!value || stageDraftLoading.value) return false
  if (value.blockers.length > 0 || isTemporaryName.value) return false
  if (missingReviewNoteStages.value.length > 0) return false
  return value.canRelease || autoStageCandidates.value.length > 0
})

const effectiveName = computed(
  () => readiness.value?.name || props.seriesName || '未命名系列'
)

const isTemporaryName = computed(() => isTemporarySeriesName(effectiveName.value))

const nameChanged = computed(
  () => readiness.value?.releaseDraft?.changedFields.includes('name') === true
)

const headSubtitle = computed(() => {
  const parts = [effectiveName.value]
  if (nameChanged.value) parts.push('名称已改，发布后生效')
  const at = readiness.value?.releaseDraft?.updatedAt
  if (at) parts.push(`草稿已保存 ${formatTime(at)}`)
  return parts.join(' · ')
})

const statePill = computed<{ label: string; type: 'info' | 'success' | 'warning' }>(() => {
  const value = readiness.value
  if (!value) return { label: '未就绪', type: 'info' }
  if (value.blockers.length > 0) return { label: '还不能发布', type: 'warning' }
  if (!hasLive.value) return { label: '未上线', type: 'info' }
  if (hasDraft.value) return { label: '有草稿待发布', type: 'warning' }
  if (hasPendingStages.value) return { label: '有新版本待发布', type: 'warning' }
  return { label: '已是最新', type: 'success' }
})

/** 这次发布会改变什么：展示资料按字段、配方按阶段。 */
const changeRows = computed(() => {
  const value = readiness.value
  if (!value) return [] as Array<{ label: string; text: string }>
  const rows: Array<{ label: string; text: string }> = []

  const fields = value.releaseDraft?.changedFields ?? []
  const fieldText = fields.map((field) => DRAFT_FIELD_LABELS[field] ?? field).join(' · ')
  if (fieldText) rows.push({ label: '展示资料', text: fieldText })

  const stageParts: string[] = []
  const coveredCodes = new Set<string>()
  for (const row of autoStageCandidates.value) {
    coveredCodes.add(row.stage.stageCode)
    stageParts.push(
      row.stage.status === 'PUBLIC'
        ? `${row.stage.label}（自动入库更新）`
        : `${row.stage.label}（自动入库上线）`
    )
  }
  const stages = value.stages.filter(
    (stage) => stage.actionable && !coveredCodes.has(stage.stageCode)
  )
  for (const stage of stages) {
    if (stage.status === 'READY') {
      stageParts.push(`${stage.label} 新增 v${stage.latestRecipeVersion ?? 1}`)
    } else {
      stageParts.push(
        `${stage.label} v${stage.publishedRecipeVersion ?? '-'} → v${stage.latestRecipeVersion ?? '-'}`
      )
    }
  }
  if (stageParts.length > 0) {
    rows.push({ label: '配方版本', text: stageParts.join(' · ') })
  }
  return rows
})

const blankStages = computed(() => {
  const activeSet = new Set(activeStageRows.value.map((r) => r.stage.stageCode))
  return (readiness.value?.stages ?? []).filter(
    (stage) => !activeSet.has(stage.stageCode)
  )
})

const badgeText = computed(() => (readiness.value?.presentation.coverBadges ?? []).join(' · '))

const blockerText = computed(() =>
  (readiness.value?.blockers ?? []).map((blocker) => blocker.message).join('；')
)

const footerTip = computed(() => {
  const value = readiness.value
  if (!value) return ''
  if (value.blockers.length > 0 || isTemporaryName.value) return '补齐上方系列资料后才能发布'
  if (missingReviewNoteStages.value.length > 0) {
    return `请先为「${missingReviewNoteStages.value.map((r) => r.stage.label).join('、')}」填写人工审核说明`
  }
  if (!hasLive.value && actionableCount.value === 0 && autoStageCandidates.value.length === 0) {
    return '请先处理上方阶段待补项，至少有 1 个核对通过的阶段才能上线'
  }
  if (!hasLive.value) return '上线后将自动入库已勾选阶段并展示给顾客'
  if (hasDraft.value || hasPendingStages.value) return '发布后顾客立即可见'
  return '没有待发布的内容，顾客看到的就是最新版'
})

/** 「已是最新」时唯一的主操作是关闭；有草稿 / 有新版本 / 未上线都要能发 */
const showPublish = computed(
  () => hasDraft.value || hasPendingStages.value || !hasLive.value
)
const canUnpublish = computed(() => hasLive.value)

const draftSavedText = computed(() => {
  if (draftSaving.value) return '保存中…'
  if (draftSaveError.value) return '保存失败，见上方提示'
  const at =
    draftSavedAt.value ??
    (readiness.value?.releaseDraft?.updatedAt
      ? new Date(readiness.value.releaseDraft.updatedAt)
      : null)
  return at ? `已自动保存 ${formatTime(at)}` : '改动会先存成草稿'
})

const eligibleHealthTags = computed(() =>
  healthTags.value.filter((tag) => tag.coverBadgeEligible === true)
)

function formatTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadReadiness(): Promise<void> {
  if (!props.seriesId) {
    error.value = '缺少系列 id，无法检查发布条件'
    return
  }
  loading.value = true
  error.value = ''
  try {
    const result = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
    applyReadiness(result)
    nameDraft.value = result.name || props.seriesName || ''
    sellingDraft.value = result.presentation.sellingPoint ?? ''
    badgeDraft.value = result.presentation.coverBadgeIds?.length
      ? [...result.presentation.coverBadgeIds]
      : await resolveBadgeIds(result.presentation.coverBadges)
    tagDraft.value = Array.isArray(result.presentation.targetHealthTags)
      ? [...result.presentation.targetHealthTags]
      : []
    await loadStageDraftChecks()
  } catch {
    error.value = '系列发布检查加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

function setStageAutoInclude(stageCode: string, checked: boolean): void {
  stageCheckSelectedMap[stageCode] = checked
}

async function toggleStageSteps(stageCode: string): Promise<void> {
  if (expandedStepsStageCode.value) {
    const flushed = await flushInlineStepsEditor()
    if (!flushed) {
      ElMessage.warning('当前制作步骤尚未保存成功，请先处理后再收起')
      return
    }
  }
  expandedStepsStageCode.value =
    expandedStepsStageCode.value === stageCode ? null : stageCode
}

async function loadStageDraftChecks(): Promise<void> {
  const stages = (readiness.value?.stages ?? []).filter((s) => Boolean(s.designDraftId))
  if (stages.length === 0) {
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    return
  }
  const seq = ++stageCheckSeq
  stageDraftLoading.value = true
  try {
    const results = await Promise.allSettled(
      stages.map(async (stage) => ({
        stageCode: stage.stageCode,
        readiness: await recipeDesignerApi.getDraftLaunchReadiness(stage.designDraftId!)
      }))
    )
    if (seq !== stageCheckSeq) return
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    for (const res of results) {
      if (res.status === 'fulfilled') {
        stageDraftReadinessMap[res.value.stageCode] = res.value.readiness
        if (stageCheckSelectedMap[res.value.stageCode] === undefined) {
          stageCheckSelectedMap[res.value.stageCode] = true
        }
      }
    }
  } finally {
    if (seq === stageCheckSeq) {
      stageDraftLoading.value = false
    }
  }
}

async function reloadSingleStageReadiness(stage: SeriesReleaseStageReadiness): Promise<void> {
  if (!stage.designDraftId) return
  try {
    const dr = await recipeDesignerApi.getDraftLaunchReadiness(stage.designDraftId)
    stageDraftReadinessMap[stage.stageCode] = dr
  } catch {
    // 忽略局部刷新失败
  } finally {
    // 内联制作步骤已保存，通知编辑器同步当前阶段步骤数与顶部状态胶囊
    emit('saved')
  }
}

async function openStageNutritionReport(
  draftId: string,
  dr: DraftLaunchReadiness
): Promise<void> {
  activeReportDraftId = draftId
  activeReportReadiness = dr
  const action = resolveNutritionReportAction(dr.summary)
  const needsGenerate = action.kind !== 'view'
  const seq = ++reportRequestSeq

  reportSnapshot.value = null
  reportError.value = ''
  reportLoading.value = true
  reportDrawerVisible.value = true

  try {
    const snapshot = needsGenerate
      ? await recipeDesignerApi.generateDraftNutritionReport(draftId)
      : await recipeDesignerApi.getDraftNutritionReport(draftId)
    if (seq !== reportRequestSeq) return
    reportSnapshot.value = snapshot
  } catch (err) {
    if (seq !== reportRequestSeq) return
    reportError.value = getApiErrorMessage(err, '营养报告加载失败，请重试')
  } finally {
    if (seq === reportRequestSeq) {
      reportLoading.value = false
    }
  }
}

async function retryStageNutritionReport(): Promise<void> {
  if (!activeReportDraftId || !activeReportReadiness) return
  await openStageNutritionReport(activeReportDraftId, activeReportReadiness)
}

/**
 * 只刷新门槛与乐观锁基线，不动正在编辑的输入框。
 * 保存后必须重拉：首次补齐封面卖点、只改资料草稿等都会改变 canRelease。
 */
async function refreshReadiness(): Promise<void> {
  if (!props.seriesId) return
  const fresh = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
  applyReadiness(fresh)
}

function applyReadiness(result: SeriesReleaseReadiness): void {
  readiness.value = result
  expectedUpdatedAt.value = result.releaseDraft.updatedAt
}

/** 角标回传的是名称（旧后端没有 id）：按名称反查一次。 */
async function resolveBadgeIds(names: string[]): Promise<string[]> {
  await loadHealthTags()
  return eligibleHealthTags.value
    .filter((tag) => names.includes(tag.name))
    .map((tag) => tag.id)
}

async function loadHealthTags(): Promise<void> {
  if (healthTags.value.length > 0) return
  healthTagsLoading.value = true
  try {
    const tags = await recipeHealthTagApi.list()
    healthTags.value = Array.isArray(tags) ? tags : []
  } catch {
    healthTags.value = []
  } finally {
    healthTagsLoading.value = false
  }
}

/**
 * 草稿保存串行队列：同一时间的多个 patch 合并成一次请求（后写覆盖先写），
 * 保存中再点保存也不会丢字段。
 */
function enqueueDraftPatch(patch: Record<string, unknown>): Promise<void> {
  if (!props.seriesId) return Promise.reject(new Error('缺少系列 id'))
  return new Promise((resolve, reject) => {
    saveQueue.push({ seriesId: props.seriesId, patch, resolve, reject })
    void startSaveLoop()
  })
}

function startSaveLoop(): Promise<void> {
  if (saveLoop) return saveLoop
  saveLoop = (async () => {
    draftSaving.value = true
    while (saveQueue.length > 0) {
      const batch = saveQueue.splice(0, saveQueue.length)
      const targetSeriesId = batch[0]?.seriesId ?? props.seriesId
      const current = batch.filter((item) => item.seriesId === targetSeriesId)
      const rest = batch.filter((item) => item.seriesId !== targetSeriesId)
      if (rest.length > 0) saveQueue.unshift(...rest)

      const mergedPatch: Record<string, unknown> = {}
      for (const item of current) Object.assign(mergedPatch, item.patch)

      try {
        const result = await recipeDesignerApi.saveSeriesReleaseDraft(
          targetSeriesId,
          {
            ...mergedPatch,
            expectedUpdatedAt: expectedUpdatedAt.value
          } as never
        )
        if (targetSeriesId === props.seriesId) {
          expectedUpdatedAt.value = result.updatedAt ?? null
          draftSavedAt.value = result.updatedAt ? new Date(result.updatedAt) : null
          draftSaveError.value = ''
          // 保存会改变 canRelease / blockers，必须重拉门槛，否则按钮停在旧状态
          const fresh = await recipeDesignerApi.getSeriesReleaseReadiness(targetSeriesId)
          if (targetSeriesId === props.seriesId) {
            applyReadiness(fresh)
            emit('saved')
          }
        }
        for (const item of current) item.resolve()
      } catch (saveError) {
        const conflict =
          (saveError as { response?: { status?: number } })?.response?.status === 409
        const message = conflict
          ? '发布草稿刚被其他人改过，已刷新成最新版本，请检查后重新保存'
          : getApiErrorMessage(saveError, '草稿保存失败，请重试')
        draftSaveError.value = message
        ElMessage.error(message)
        if (conflict && targetSeriesId === props.seriesId) {
          try {
            await refreshReadiness()
          } catch {
            // 刷新失败不掩盖原来的 409 提示
          }
        }
        for (const item of current) item.reject(saveError)
      }
    }
  })().finally(() => {
    saveLoop = null
    draftSaving.value = false
  })
  return saveLoop
}

/** 发布前必须等保存队列落地：否则最后一笔改动不在草稿里，发布会漏掉。 */
async function flushDraftSaves(): Promise<void> {
  while (saveLoop || saveQueue.length > 0) {
    await startSaveLoop()
  }
  if (draftSaveError.value) {
    throw new Error(draftSaveError.value)
  }
}

function toggleEditing(): void {
  editing.value = !editing.value
  if (editing.value) {
    void loadHealthTags()
  }
}

/** 手动改名：失焦 / 回车写入发布草稿，随发布生效 */
async function commitNameDraft(): Promise<void> {
  const name = nameDraft.value.trim()
  if (!name) return
  if ([...name].length > RECIPE_NAME_MAX_LENGTH) {
    ElMessage.warning(`食谱名称不能超过 ${RECIPE_NAME_MAX_LENGTH} 个字`)
    return
  }
  if (/[|｜]/.test(name)) {
    ElMessage.warning('食谱名称不能包含竖线「|」，请改用纯食材精简命名（如：燕麦鳕鱼猪肉）')
    return
  }
  if (name === (readiness.value?.name ?? '').trim()) return
  try {
    await enqueueDraftPatch({ name })
    ElMessage.success('名称已存进发布草稿，发布后生效')
    onNameAdopted(name)
  } catch {
    // 队列内已提示
  }
}

/** 快速归类也走同一个保存队列，避免和名字/卖点并发时把乐观锁基线冲掉 */
async function persistTaxonomyDraft(
  links: Array<{ kindId: string; nodeId: string }>
): Promise<void> {
  await enqueueDraftPatch({ taxonomy: links })
}

function onNameAdopted(name: string): void {
  nameDraft.value = name
  emit('saved')
  void refreshReadiness().catch(() => undefined)
}

function saveSellingPoint(): void {
  void enqueueDraftPatch({ sellingPoint: sellingDraft.value }).catch(
    () => undefined
  )
}

function saveBadges(): void {
  void enqueueDraftPatch({ badgeHealthTagIds: [...badgeDraft.value] }).catch(
    () => undefined
  )
}

function saveHealthTags(): void {
  void enqueueDraftPatch({ targetHealthTags: [...tagDraft.value] }).catch(
    () => undefined
  )
}

/**
 * 上传封面：先拿 URL，再等草稿保存真正成功才提示「已存进草稿」。
 * 保存失败时把刚上传的图回收，避免 COS 里留孤儿。
 */
const handleCoverUpload: UploadProps['beforeUpload'] = async (file) => {
  const validation = validatePresentationCoverFile(file)
  if (validation) {
    ElMessage.error(validation)
    return false
  }
  if (typeof window !== 'undefined' && typeof Image !== 'undefined') {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const { naturalWidth, naturalHeight } = img
      URL.revokeObjectURL(objectUrl)
      if (naturalWidth > 0 && naturalHeight > 0) {
        const ratio = naturalWidth / naturalHeight
        if (ratio < 1.4 || ratio > 2.2) {
          ElMessage.warning(
            `当前封面比例约为 ${naturalWidth}×${naturalHeight}，非 16:9 横图（建议 750×422），在小程序卡片展示时可能会被上下裁切`
          )
        }
      }
    }
    img.onerror = () => URL.revokeObjectURL(objectUrl)
    img.src = objectUrl
  }
  uploading.value = true
  try {
    const result = await recipeApi.uploadImage(file)
    try {
      await enqueueDraftPatch({ coverImageUrl: result.url })
    } catch {
      /**
       * 保存失败时**不**回收刚上传的图：请求可能已经在服务端成功、只是
       * 响应没回来，贸然回收会让草稿指向一张已删除的图。宁可留一张孤儿图，
       * 也不能把草稿弄坏；用户重试保存即可。
       */
      return false
    }
    const previous = pendingCoverUrl.value
    if (
      previous &&
      previous !== result.url &&
      previous !== readiness.value?.presentation.coverImageUrl
    ) {
      void recipeDesignerApi
        .discardAiCoverPreview(previous, 'UPLOAD_DISCARDED')
        .catch(() => undefined)
    }
    pendingCoverUrl.value = result.url
    ElMessage.success('封面已存进草稿，发布后生效')
  } catch (uploadError) {
    if (!(uploadError as { __apiErrorToasted?: boolean })?.__apiErrorToasted) {
      ElMessage.error(getApiErrorMessage(uploadError, '封面图上传失败'))
    }
  } finally {
    uploading.value = false
  }
  return false
}

function openCoverPreview(url?: string | null): void {
  const target = String(url ?? '').trim()
  if (!target) return
  coverPreviewUrl.value = target
}

function openStageDesigner(stage: { stageCode: string }): void {
  visible.value = false
  emit('design-stage', stage.stageCode)
}

async function handleRelease(): Promise<void> {
  const value = readiness.value
  if (!value || publishing.value) return
  const lines = changeRows.value.map((row) => `${row.label}：${row.text}`)
  try {
    await ElMessageBox.confirm(
      `${lines.join('\n')}\n\n发布后顾客立刻看到，这一版不能撤回；改错只能再发一版。`,
      '发布这一版？',
      { type: 'warning', confirmButtonText: '确认发布', cancelButtonText: '取消' }
    )
  } catch {
    return
  }

  publishing.value = true
  try {
    // 若展开了某阶段的内联制作步骤，先强制落盘，避免 1 秒防抖窗口内点发布丢步骤
    const stepsFlushed = await flushInlineStepsEditor()
    if (!stepsFlushed) {
      ElMessage.error('制作步骤尚未保存成功，请先保存步骤后再发布')
      return
    }
    // 发布前把排队中的草稿全部写完：最后一笔改动也必须进这一版
    try {
      await flushDraftSaves()
    } catch {
      ElMessage.error('还有草稿没保存成功，先按提示重试保存再发布')
      return
    }

    // 自动把通过阶段体检的未入库草稿定稿写入系列仓库，省去单独「入仓检查」步骤
    for (const row of autoStageCandidates.value) {
      if (!row.stage.designDraftId) continue
      const reviewNote = String(stageReviewNotes[row.stage.stageCode] ?? '').trim() || undefined
      try {
        await recipeDesignerApi.publishDraft(row.stage.designDraftId, {
          name: effectiveName.value,
          ...(reviewNote ? { reviewNote } : {})
        })
      } catch (stageErr) {
        const msg = getApiErrorMessage(stageErr, `「${row.stage.label}」自动入库失败`)
        // 若草稿相对已发布版本无任何实质改动，允许跳过直接走发布
        if (msg.includes('没有改动') || msg.includes('没有变化')) {
          continue
        }
        ElMessage.error(`「${row.stage.label}」入库失败：${msg}`)
        await loadReadiness()
        return
      }
    }

    const result = await recipeDesignerApi.releaseSeries(props.seriesId, {
      expectedDraftUpdatedAt: expectedUpdatedAt.value
    })
    ElMessage.success(
      result.releasedStageCodes.length > 0
        ? `已发布，覆盖 ${result.releasedStageCodes.length} 个阶段`
        : '发布设置已生效'
    )
    emit('released', result)
    visible.value = false
  } catch (releaseError) {
    const conflict =
      (releaseError as { response?: { status?: number } })?.response?.status === 409
    ElMessage.error(
      conflict
        ? '草稿刚被其他人改过，已阻止发布；请关闭抽屉重新打开确认最新内容'
        : getApiErrorMessage(releaseError, '发布失败，请按提示修正后重试')
    )
    if (conflict) {
      try {
        await refreshReadiness()
      } catch {
        // 保留原 409 提示
      }
    }
  } finally {
    publishing.value = false
  }
}

async function handleUnpublish(): Promise<void> {
  if (!props.seriesId || unpublishing.value) return
  try {
    await ElMessageBox.confirm(
      `下架后顾客立即看不到「${props.seriesName || '这条产品线'}」，所有已发布阶段变回草稿；设计稿和历史版本都会保留。确定下架吗？`,
      '下架整个系列',
      { type: 'warning', confirmButtonText: '确认下架', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  unpublishing.value = true
  try {
    const result = await recipeDesignerApi.unpublishSeries(props.seriesId)
    ElMessage.success('系列已下架')
    emit('updated', result)
    await loadReadiness()
  } catch (unpublishError) {
    ElMessage.error(getApiErrorMessage(unpublishError, '下架失败，请重试'))
  } finally {
    unpublishing.value = false
  }
}

let closingDrawer = false

async function handleBeforeClose(done: () => void): Promise<void> {
  if (closingDrawer) return
  closingDrawer = true
  // 草稿是实时保存的，关闭不需要拦截；但排队中的保存和内联制作步骤要等它落地再关
  try {
    try {
      await flushDraftSaves()
      if (expandedStepsStageCode.value) {
        const stepsOk = await flushInlineStepsEditor()
        if (!stepsOk) {
          throw new Error('inline steps save failed')
        }
      }
    } catch {
      // 保存失败：明确告诉管理员关闭会丢哪一次修改，由他决定
      try {
        await ElMessageBox.confirm(
          '有草稿或制作步骤没保存成功，关闭会丢失这次的修改。建议先重试保存；确定要关闭吗？',
          '修改还没保存成功',
          {
            type: 'warning',
            confirmButtonText: '放弃修改并关闭',
            cancelButtonText: '继续编辑'
          }
        )
      } catch {
        return
      }
    }
    done()
  } finally {
    closingDrawer = false
  }
}

watch(
  () => [props.modelValue, props.seriesId] as const,
  ([open]) => {
    coverPreviewUrl.value = ''
    pendingCoverUrl.value = ''

    if (!open) {
      readiness.value = null
      editing.value = false
      draftSavedAt.value = null
      draftSaveError.value = ''
      expectedUpdatedAt.value = null
      loading.value = false
      error.value = ''
      expandedStepsStageCode.value = null
      for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
      for (const k of Object.keys(stageCheckSelectedMap)) delete stageCheckSelectedMap[k]
      for (const k of Object.keys(stageReviewNotes)) delete stageReviewNotes[k]
      return
    }
    readiness.value = null
    editing.value = false
    draftSavedAt.value = null
    draftSaveError.value = ''
    expectedUpdatedAt.value = null
    error.value = ''
    expandedStepsStageCode.value = null
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    for (const k of Object.keys(stageCheckSelectedMap)) delete stageCheckSelectedMap[k]
    for (const k of Object.keys(stageReviewNotes)) delete stageReviewNotes[k]
    void loadReadiness()
  },
  { immediate: true }
)

defineExpose({ loadReadiness })
</script>

<style scoped>
.sr-head { display: flex; align-items: center; gap: 12px; }
.sr-head__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.sr-head__title { font-size: 16px; font-weight: 600; color: #303133; }
.sr-head__sub { font-size: 12px; color: #909399; }
.sr-loading { padding: 12px 0; }
.sr-error { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
.sr { display: flex; flex-direction: column; gap: 18px; }

.sr-notice {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 14px; border-radius: 8px;
  background: #fdf6ec; border: 1px solid #f5dab1;
  font-size: 13px; color: #303133;
}
.sr-notice__icon { color: #e6a23c; }

.sr-sec { display: flex; flex-direction: column; gap: 10px; }
.sr-sec__head { display: flex; align-items: center; justify-content: space-between; }
.sr-sec__title { margin: 0; font-size: 14px; font-weight: 600; color: #303133; }

.sr-chg { display: flex; align-items: baseline; gap: 10px; font-size: 13px; line-height: 1.6; }
.sr-chg__label { width: 64px; flex: none; font-size: 12px; color: #909399; }
.sr-chg__text { color: #303133; }

.sr-look { display: flex; align-items: flex-start; gap: 16px; padding: 12px; border-radius: 8px; background: #fafafa; }
.sr-cover-upload :deep(.el-upload) { display: block; }
.sr-cover {
  position: relative; width: 176px; height: 99px; border-radius: 8px;
  overflow: hidden; background: #f0f2f5; cursor: pointer;
}
.sr-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.sr-cover__empty { display: flex; align-items: center; justify-content: center; height: 100%; font-size: 12px; color: #a8abb2; }
.sr-cover__badge {
  position: absolute; left: 8px; bottom: 8px; max-width: calc(100% - 16px);
  padding: 2px 6px; border-radius: 4px; background: rgba(0, 0, 0, .55);
  color: #fff; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.sr-cover__mask { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .45); color: #fff; font-size: 12px; }
.sr-cover__change { display: inline-block; margin-top: 8px; }

.sr-look__info { min-width: 0; padding-top: 2px; }
.sr-look__name { font-size: 15px; font-weight: 600; color: #303133; }
.sr-look__selling { margin-top: 6px; font-size: 13px; color: #606266; }
.sr-look__selling.is-empty { color: #c0c4cc; }
.sr-look__badges { margin-top: 8px; display: flex; gap: 6px; }

.sr-edit { margin-top: 12px; padding: 14px; border: 1px solid #ebeef5; border-radius: 8px; background: #fafafa; }
.sr-edit__head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #909399; margin-bottom: 12px; }
.sr-edit__state { color: #b1b3b8; }
.sr-edit__error { margin-bottom: 12px; }

.sr-field { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 12px; }
.sr-field:last-child { margin-bottom: 0; }
.sr-field__label { width: 72px; flex: none; font-size: 13px; color: #606266; line-height: 32px; }
.sr-field__body { flex: 1; min-width: 0; }
.sr-select { width: 100%; }
.sr-hint { margin-top: 4px; font-size: 12px; color: #909399; display: block; }

.sr-blank { display: flex; align-items: baseline; gap: 8px; font-size: 13px; color: #606266; }
.sr-blank__label { font-size: 12px; color: #909399; }
.sr-blank__sep { color: #dcdfe6; }
.sr-link { color: #409eff; font-size: 13px; cursor: pointer; }

.sr-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sr-foot__tip { font-size: 12px; color: #909399; }
.sr-foot__actions { display: flex; align-items: center; gap: 10px; }

.series-release__ai-cover-actions { margin-top: 8px; display: flex; align-items: center; gap: 6px; }
.sr-ai-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 14px; border-radius: 8px;
  background: #f4f8ff; border: 1px solid #d9ecff;
}
.sr-ai-bar__title { font-size: 13px; font-weight: 500; color: #303133; }
.sr-ai-bar__actions { display: flex; align-items: center; gap: 8px; flex: none; }
.sr-copy-actions { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.sr-regen-body { display: flex; flex-direction: column; gap: 12px; }
.sr-regen-tip { margin: 0; font-size: 12.5px; color: #606266; line-height: 1.5; }
.sr-regen-list { display: flex; flex-direction: column; gap: 10px; }
.sr-regen-item {
  display: flex; align-items: flex-start; height: auto; margin-right: 0;
  padding: 8px 10px; border: 1px solid #ebeef5; border-radius: 6px;
}
.sr-regen-item__title { display: block; font-weight: 600; font-size: 13px; color: #303133; }
.sr-regen-item__desc { display: block; font-size: 12px; color: #909399; margin-top: 2px; }
.series-release__ai-preview {
  margin-top: 12px; padding: 12px; border: 1px solid #dbe6ff;
  background: #f7f9ff; border-radius: 8px;
}
.series-release__ai-candidates { display: flex; gap: 10px; flex-wrap: wrap; }
.series-release__ai-candidate {
  position: relative;
  width: 176px; padding: 6px; border: 2px solid transparent; border-radius: 8px;
  background: #fff; cursor: pointer;
}
.series-release__ai-candidate-badge {
  position: absolute; top: 10px; left: 10px; z-index: 1;
  padding: 1px 6px; border-radius: 999px;
  background: rgba(30, 58, 47, 0.88); color: #fff;
  font-size: 10px; line-height: 1.5;
}
.series-release__ai-candidate.is-active { border-color: #409eff; }
.series-release__ai-candidate-image {
  width: 160px; height: 90px; object-fit: cover; border-radius: 6px; display: block;
}
.series-release__ai-candidate-label { display: block; margin-top: 4px; font-size: 11px; color: #606266; }
.series-release__ai-preview-actions { display: flex; gap: 8px; margin-top: 10px; }
.series-release__ai-error {
  display: flex; align-items: center; gap: 10px; margin-top: 8px;
  font-size: 12px; color: #f56c6c;
}
.sr-name-row { display: flex; align-items: center; gap: 8px; }
.sr-name-counter { font-size: 11px; color: #a8b0bb; white-space: nowrap; min-width: 46px; text-align: right; }
.sr-name-counter.is-over { color: #f56c6c; font-weight: 600; }
.sr-name-over-tip { margin-top: 4px; font-size: 11px; color: #f56c6c; }
.sr-sec__title-row { display: flex; align-items: baseline; gap: 10px; }
.sr-sec__sub { font-size: 12px; color: #909399; }
.sr-stages-empty {
  padding: 12px; border-radius: 8px; background: #fafafa;
  border: 1px dashed #dcdfe6; font-size: 12.5px; color: #909399;
}
.sr-stage-list { display: flex; flex-direction: column; gap: 8px; }
.sr-stage-card {
  padding: 10px 12px; border-radius: 8px; border: 1px solid #e4e7ed;
  background: #fff; display: flex; flex-direction: column; gap: 8px;
}
.sr-stage-card.is-ready { border-color: #c2e7b0; background: #fafdf8; }
.sr-stage-card.is-blocked { border-color: #fbc4c4; background: #fff9f9; }
.sr-stage-card__top {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.sr-stage-card__left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.sr-stage-card__name { font-size: 13px; font-weight: 600; color: #303133; }
.sr-stage-card__actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.sr-stage-issues { display: flex; flex-direction: column; gap: 4px; }
.sr-stage-issue {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; line-height: 1.45; padding: 4px 8px; border-radius: 4px;
}
.sr-stage-issue--error { background: #fef0f0; color: #c45656; }
.sr-stage-issue--warn { background: #fdf6ec; color: #b88230; }
.sr-stage-issue__text { flex: 1; min-width: 0; }
.sr-stage-review { display: flex; flex-direction: column; gap: 4px; }
.sr-stage-review__label { font-size: 12px; font-weight: 500; color: #e6a23c; }
.sr-req { color: #f56c6c; }
.sr-stage-steps-box {
  padding: 10px; border-radius: 6px; background: #f8fafc; border: 1px solid #e4e7ed;
}
.series-release__cover-preview-large { width: 100%; border-radius: 8px; display: block; }
</style>
