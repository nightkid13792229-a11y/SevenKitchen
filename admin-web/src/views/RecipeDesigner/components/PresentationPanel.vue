<template>
  <div v-loading="loading" class="presentation-panel">
    <div v-if="error && !draft" class="presentation-panel__error">
      <el-alert
        type="error"
        :closable="false"
        show-icon
        title="产品展示加载失败"
        :description="error"
      />
      <el-button type="primary" size="small" @click="loadDraft">重试</el-button>
    </div>

    <template v-else-if="draft">
      <el-form label-width="112px" label-position="left" class="presentation-form">
        <!-- 两种设计分支都要：封面图（封面标题 2026-11-29 下线） -->
        <el-form-item label="封面图" required>
          <AICoverField
            v-model="form.coverImageUrl"
            entity-type="design"
            :entity-id="draftId"
            :is-admin="isAdmin"
            :baseline-value="baseline.coverImageUrl"
          />
        </el-form-item>

        <!-- 产品线：上架文案 -->
        <template v-if="isCatalog">
          <el-form-item label="一句话卖点" required>
            <el-input
              v-model="form.sellingPoint"
              :maxlength="RECIPE_PRESENTATION_LIMITS.sellingPoint"
              show-word-limit
              placeholder="例如：鲜肉低敏，日常维持"
            />
          </el-form-item>
        </template>

        <!-- 订单分支：订单信息只读，封面字段仍可编辑 -->
        <template v-else>
          <el-form-item label="设计思路">
            <div class="presentation-rationale">
              <el-input
                v-model="form.designRationale"
                type="textarea"
                :rows="10"
                :maxlength="RECIPE_PRESENTATION_LIMITS.designRationale"
                show-word-limit
                :disabled="generating"
                placeholder="写给顾客看的说明：为什么这样搭配食材、营养上怎么考虑、适合怎样的日常喂养"
              />
              <div class="presentation-rationale__actions">
                <el-button
                  size="small"
                  :loading="generating"
                  :disabled="generating || saving"
                  @click="generateRationale"
                >
                  {{ form.designRationale.trim() ? '让 Agent 重写' : '让 Agent 撰写' }}
                </el-button>
                <el-button
                  size="small"
                  type="primary"
                  plain
                  :loading="saving"
                  :disabled="saving || generating || !dirty"
                  @click="savePresentation"
                >
                  {{ dirty ? '立即保存思路' : '已保存' }}
                </el-button>
                <span class="presentation-hint">
                  可随时手动微调文字，顾客会在交付页看到这段说明。
                </span>
              </div>
              <div class="presentation-hint">
                生成基于服务器上已保存的草稿；有未保存修改时请先保存再生成。
              </div>
              <div
                v-if="rationalePreview.length"
                class="presentation-rationale__preview"
              >
                <div class="presentation-rationale__preview-title">
                  顾客会看到
                </div>
                <p
                  v-for="(paragraph, index) in rationalePreview"
                  :key="index"
                  class="presentation-rationale__paragraph"
                >
                  {{ paragraph }}
                </p>
              </div>
            </div>
          </el-form-item>

          <el-form-item label="订单信息">
            <el-descriptions
              :column="1"
              border
              size="small"
              class="presentation-order"
            >
              <el-descriptions-item label="订单号">
                <span :class="{ 'is-missing': !orderInfo.orderId }">
                  {{ orderInfo.orderId || '未绑定' }}
                </span>
              </el-descriptions-item>
              <el-descriptions-item label="本单份数">
                <span :class="{ 'is-missing': !orderInfo.orderQuantity }">
                  {{ orderQuantityLabel }}
                </span>
              </el-descriptions-item>
              <el-descriptions-item label="顾客爱犬">
                <span :class="{ 'is-missing': !orderInfo.customerDogId }">
                  {{ orderInfo.customerDogId || '未绑定' }}
                </span>
              </el-descriptions-item>
            </el-descriptions>
            <div class="presentation-hint">
              订单信息来自本单，只读；如需修改请回订单设计工作台。
            </div>
          </el-form-item>
        </template>
      </el-form>

      <div class="presentation-panel__footer">
        <span
          class="presentation-panel__state"
          :class="{ 'is-dirty': dirty }"
        >
          {{ dirty ? '有未保存的展示修改' : '展示资料已保存' }}
        </span>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="saving || !dirty"
          @click="savePresentation"
        >保存展示资料</el-button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import AICoverField from './AICoverField.vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type {
  DesignRecipeDesignMode,
  DesignRecipeDraftDetail
} from '@/types/recipeDesigner'
import { ORDER_DESIGN_LIFE_STAGE_LABELS } from '@/utils/orderRecipeDesign'
import {
  RECIPE_PRESENTATION_LIMITS,
  buildPresentationForm,
  buildPresentationPatch,
  clonePresentationForm,
  emptyPresentationForm,
  formatOrderQuantityLabel,
  hasPresentationPatch,
  isPresentationDirty,
  normalizePresentationDesignMode,
  resolveOrderPresentationInfo,
  splitRationaleParagraphs,
  type RecipePresentationForm
} from '@/utils/recipeDesigner/presentation'

const props = defineProps<{
  draftId: string
  designMode?: DesignRecipeDesignMode | null
  isAdmin?: boolean
}>()

const emit = defineEmits<{
  (
    e: 'saved',
    payload: { draftId: string; contentRevision: number | null }
  ): void
  (e: 'dirty-change', dirty: boolean): void
}>()

const lifeStageOptions = Object.entries(ORDER_DESIGN_LIFE_STAGE_LABELS).map(
  ([value, label]) => ({ value, label })
)

const draft = ref<DesignRecipeDraftDetail | null>(null)
const form = reactive<RecipePresentationForm>(emptyPresentationForm())
const baseline = ref<RecipePresentationForm>(emptyPresentationForm())
const loading = ref(false)
const saving = ref(false)
const generating = ref(false)
const error = ref('')

/** 只认最后一次加载，避免切换草稿时旧响应覆盖新表单 */
let requestSeq = 0

const isCatalog = computed(
  () => normalizePresentationDesignMode(props.designMode) === 'CATALOG'
)

const orderInfo = computed(() => resolveOrderPresentationInfo(draft.value))
const orderQuantityLabel = computed(() =>
  formatOrderQuantityLabel(orderInfo.value.orderQuantity)
)

const dirty = computed(() =>
  isPresentationDirty(form, baseline.value, false)
)

const rationalePreview = computed(() =>
  splitRationaleParagraphs(form.designRationale)
)

watch(
  dirty,
  (value) => {
    emit('dirty-change', value)
  },
  { immediate: true }
)

watch(
  () => [props.draftId, props.designMode] as const,
  () => {
    void loadDraft()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  emit('dirty-change', false)
})

async function loadDraft(): Promise<void> {
  if (!props.draftId) {
    draft.value = null
    error.value = '缺少草稿 id，无法维护产品展示'
    return
  }

  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  draft.value = null
  Object.assign(form, emptyPresentationForm())
  baseline.value = emptyPresentationForm()

  try {
    const detail = await recipeDesignerApi.getDraft(props.draftId)
    if (seq !== requestSeq) return
    draft.value = detail
    const initial = buildPresentationForm(detail)
    Object.assign(form, initial)
    baseline.value = clonePresentationForm(initial)
  } catch {
    if (seq !== requestSeq) return
    // 错误提示已由 API 拦截器统一弹出，这里保留可重试的内联状态
    error.value = '产品展示加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}

/**
 * 让 Agent 按当前草稿（服务器版本）撰写设计思路。
 * 只改写表单，不自动保存 —— 老板确认文案后再点「保存展示资料」。
 */
async function generateRationale(): Promise<void> {
  if (!props.draftId || generating.value) return
  if (form.designRationale.trim()) {
    try {
      await ElMessageBox.confirm('重写会覆盖当前内容，继续？', '让 Agent 重写', {
        type: 'warning',
        confirmButtonText: '重写',
        cancelButtonText: '取消'
      })
    } catch {
      // 用户取消：保持现有内容，不调生成接口
      return
    }
  }

  generating.value = true
  try {
    const result = await recipeDesignerApi.generateDesignRationale(props.draftId)
    form.designRationale = result.designRationale
    ElMessage.success('已生成，确认后点「保存展示资料」')
  } catch {
    // 错误提示由 API 拦截器统一处理；保留现有内容方便手工修改
  } finally {
    generating.value = false
  }
}

/**
 * 保存：
 *  · 展示字段走 PATCH presentation（只发变化项，空串按 null 清空）；
 *  · 成功后把基线更新为本次提交值，并通知抽屉重新拉上线检查。
 */
async function savePresentation(): Promise<void> {
  if (!draft.value || saving.value) return

  const presentationPatch = buildPresentationPatch(form, baseline.value)
  if (!hasPresentationPatch(presentationPatch)) {
    ElMessage.info('展示资料没有修改')
    return
  }

  const submitted = clonePresentationForm(form)
  saving.value = true
  try {
    const presentationSnapshot =
      await recipeDesignerApi.updateDraftPresentation(
        props.draftId,
        presentationPatch
      )

    // 只把提交时的值设为基线：保存期间继续输入的内容仍算未保存
    baseline.value = submitted
    draft.value = {
      ...draft.value,
      coverImageUrl: submitted.coverImageUrl || null,
      description: submitted.description || null,
      sellingPoint: submitted.sellingPoint || null,
      designRationale: submitted.designRationale || null
    }

    ElMessage.success('展示资料已保存，上线检查已刷新')
    emit('saved', {
      draftId: props.draftId,
      contentRevision: presentationSnapshot?.contentRevision ?? null
    })
  } catch {
    // 错误提示由 API 拦截器统一处理；表单保持脏状态，方便直接重试
  } finally {
    saving.value = false
  }
}
defineExpose({
  reload: loadDraft,
  save: savePresentation,
  isDirty: dirty
})
</script>

<style scoped>
.presentation-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 80px;
}

.presentation-panel__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.presentation-form {
  padding: 4px 0 0;
}

.presentation-form :deep(.el-form-item__label) {
  font-size: 13px;
  color: #606266;
}

.presentation-form :deep(.el-form-item) {
  margin-bottom: 14px;
}

.presentation-cover {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.presentation-cover__upload {
  flex-shrink: 0;
}

.presentation-cover__box {
  position: relative;
  width: 208px;
  height: 117px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid #dcdfe6;
  background: #f5f7fa;
  cursor: pointer;
}

.presentation-cover__box img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.presentation-cover__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 100%;
  color: #909399;
  font-size: 12px;
}

.presentation-cover__placeholder .el-icon {
  font-size: 22px;
}

.presentation-cover__mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  font-size: 12px;
}

.presentation-cover__side {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding-top: 4px;
}

.presentation-hint {
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
}

.presentation-rationale {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.presentation-rationale__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.presentation-rationale__preview {
  padding: 12px 14px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
}

.presentation-rationale__preview-title {
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}

.presentation-rationale__paragraph {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.7;
  color: #303133;
  white-space: pre-wrap;
}

.presentation-rationale__paragraph:last-child {
  margin-bottom: 0;
}

.presentation-order {
  width: 100%;
}

.presentation-order .is-missing {
  color: #f56c6c;
}

.presentation-panel__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid #ebeef5;
}

.presentation-panel__state {
  font-size: 12px;
  color: #909399;
}

.presentation-panel__state.is-dirty {
  color: #e6a23c;
}
</style>
