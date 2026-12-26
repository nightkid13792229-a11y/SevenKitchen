<template>
  <section
    id="sec-archive"
    class="archive-panel"
    :class="{ 'archive-panel--embedded': embedded }"
  >
    <div v-if="!embedded" class="archive-panel__header">
      <div class="archive-panel__title-wrap">
        <span class="archive-panel__title">狗狗健康档案</span>
        <el-tag v-if="displayDogName" size="small" type="info" effect="plain">
          {{ displayDogName }}
        </el-tag>
      </div>
      <div v-if="dogId" class="archive-panel__links">
        <button
          type="button"
          class="archive-panel__link-btn"
          @click="openEditProfile"
        >
          编辑基础档案 ↗
        </button>
        <button
          type="button"
          class="archive-panel__link-btn archive-panel__link-btn--muted"
          @click="openFullArchive"
        >
          完整健康页 ↗
        </button>
      </div>
    </div>

    <div v-if="!dogId" class="archive-panel__placeholder">
      选定狗狗后，这里会常驻显示它的体征、过敏记录、病史医嘱和报告原件，填单时不用再切页面。
    </div>

    <div v-else v-loading="loading" class="archive-panel__body">
      <el-alert
        v-if="loadError"
        type="error"
        :title="loadError"
        :closable="false"
        show-icon
        class="archive-panel__alert"
      >
        <template #default>
          <el-button link type="primary" @click="emit('reload')">重新加载</el-button>
        </template>
      </el-alert>

      <template v-if="overview">
        <!-- 基本体征 3 卡 -->
        <div class="archive-metrics">
          <div class="archive-metric">
            <div class="archive-metric__label">年龄 / 绝育</div>
            <div class="archive-metric__value">
              {{ overview.dog?.ageText || '年龄未填' }} ·
              {{ overview.dog?.isNeutered ? '已绝育' : '未绝育' }}
            </div>
          </div>
          <div class="archive-metric">
            <div class="archive-metric__label">体重 / 体况</div>
            <div class="archive-metric__value">
              {{ overview.dog?.currentWeightKg ?? '—' }} kg · BCS
              {{ overview.dog?.bcsScore ?? '—' }}
            </div>
          </div>
          <div class="archive-metric">
            <div class="archive-metric__label">每日餐数 / 活动量</div>
            <div class="archive-metric__value">
              {{ overview.dog?.mealsPerDay ?? '未填写' }} 餐 /
              {{ overview.dog?.activityLevelLabel || '未填写' }}
            </div>
          </div>
        </div>

        <div class="archive-breed-line">
          <span>品种：{{ overview.dog?.breedName || '品种未填写' }}</span>
          <span>性别：{{ overview.dog?.gender || '—' }}</span>
        </div>

        <!-- 档案过敏信息（支持管理员原地编辑过敏食物） -->
        <div class="archive-allergy-box">
          <div class="archive-allergy-box__head">
            <span class="archive-section-title">档案过敏信息</span>
            <el-button
              v-if="canEdit && !editingAllergy"
              size="small"
              type="primary"
              plain
              @click="startEditAllergy"
            >
              编辑过敏食物
            </el-button>
          </div>

          <div v-if="!editingAllergy" class="archive-allergy-box__view">
            <div v-if="activeStructuredAllergies.length" class="allergy-tags">
              <el-tag
                v-for="item in activeStructuredAllergies"
                :key="item.allergen"
                size="small"
                type="danger"
                effect="plain"
              >
                {{ item.allergen }}
              </el-tag>
            </div>

            <div v-if="manualAllergyItems.length" class="archive-manual-allergy">
              <span class="archive-manual-allergy__label">档案里记录的过敏食物：</span>
              <div class="allergy-tags">
                <el-tag
                  v-for="term in manualAllergyItems"
                  :key="term"
                  size="small"
                  type="danger"
                  effect="light"
                >
                  {{ term }}
                </el-tag>
              </div>
            </div>

            <div
              v-if="ruledOutAllergies.length"
              class="archive-ruled-out"
            >
              已排除：{{ ruledOutAllergies.map((item) => item.allergen).join('、') }}
            </div>

            <div
              v-if="!activeStructuredAllergies.length && !manualAllergyItems.length"
              class="archive-empty"
            >
              档案中暂未登记过敏食物
            </div>
          </div>

          <div v-else class="archive-allergy-box__edit">
            <el-input
              v-model="allergyInput"
              type="textarea"
              :rows="2"
              maxlength="500"
              placeholder="输入过敏食物，如：鸡肉、牛肉、鸡蛋（顿号分开）"
            />
            <div class="archive-allergy-box__edit-actions">
              <span class="archive-allergy-box__edit-hint">保存后立即同步左侧表单</span>
              <div class="archive-allergy-box__edit-btns">
                <el-button size="small" :disabled="savingAllergy" @click="cancelEditAllergy">
                  取消
                </el-button>
                <el-button
                  size="small"
                  type="primary"
                  :loading="savingAllergy"
                  @click="saveAllergyFoods"
                >
                  保存档案
                </el-button>
              </div>
            </div>
          </div>
        </div>

        <!-- 内部设计备忘（仅后台内部可见，与食谱设计器同步） -->
        <div class="archive-allergy-box">
          <div class="archive-allergy-box__head">
            <span class="archive-internal-note__title">
              <span class="archive-section-title">内部设计备忘</span>
              <el-tag size="small" type="info" effect="plain">仅内部可见</el-tag>
            </span>
            <el-button
              v-if="canEdit && !editingInternalNote"
              size="small"
              type="primary"
              plain
              @click="startEditInternalNote"
            >
              {{ internalDesignNoteText ? '编辑' : '补充' }}
            </el-button>
          </div>

          <div v-if="!editingInternalNote" class="archive-allergy-box__view">
            <div v-if="internalDesignNoteText" class="archive-text">
              {{ internalDesignNoteText }}
            </div>
            <div v-else class="archive-empty">暂无内部设计备忘</div>
            <div v-if="internalDesignNoteUpdatedText" class="archive-internal-note__updated">
              最近更新：{{ internalDesignNoteUpdatedText }}
            </div>
          </div>

          <div v-else class="archive-allergy-box__edit">
            <el-input
              v-model="internalNoteInput"
              type="textarea"
              :autosize="{ minRows: 3, maxRows: 8 }"
              maxlength="5000"
              placeholder="记录跨订单喂养习惯、干湿度偏好、历史反馈等（仅内部可见）"
            />
            <div class="archive-allergy-box__edit-actions">
              <span class="archive-allergy-box__edit-hint">仅后台与营养师可见，不会展示给顾客</span>
              <div class="archive-allergy-box__edit-btns">
                <el-button size="small" :disabled="savingInternalNote" @click="cancelEditInternalNote">
                  取消
                </el-button>
                <el-button
                  size="small"
                  type="primary"
                  :loading="savingInternalNote"
                  @click="saveInternalDesignNote"
                >
                  保存备忘
                </el-button>
              </div>
            </div>
          </div>
        </div>

        <!-- 病史与还没结束的问题 -->
        <div class="archive-section">
          <div class="archive-section__head">
            <span class="archive-section-title">既往病史</span>
          </div>
          <div class="archive-text">
            {{ overview.dog?.medicalHistory || '档案里没有填写病史' }}
          </div>

          <template v-if="(overview.ongoingConditions || []).length">
            <div class="archive-sub-title">还没结束的问题</div>
            <div
              v-for="item in overview.ongoingConditions"
              :key="item.id"
              class="archive-record-card"
            >
              <div class="archive-record-card__top">
                <span class="archive-record-card__date">{{ item.date }}</span>
                <el-tag size="small" effect="plain">{{ item.status }}</el-tag>
              </div>
              <div class="archive-record-card__main">{{ item.diagnosis || item.chiefComplaint || '就诊记录' }}</div>
            </div>
          </template>
        </div>

        <!-- 最近就诊与医嘱 -->
        <div class="archive-section">
          <div class="archive-section__head">
            <span class="archive-section-title">最近就诊与医嘱</span>
          </div>
          <div v-if="(overview.recentVisits || []).length" class="archive-record-list">
            <div
              v-for="item in overview.recentVisits"
              :key="item.id"
              class="archive-record-card"
            >
              <div class="archive-record-card__top">
                <span class="archive-record-card__date">{{ item.date }}</span>
                <span v-if="item.attachmentCount" class="archive-record-card__flag">
                  {{ item.attachmentCount }} 个附件
                </span>
              </div>
              <div class="archive-record-card__main">
                {{ item.diagnosis || item.chiefComplaint || '就诊记录' }}
                <span v-if="item.hospitalName" class="archive-record-card__flag"> · {{ item.hospitalName }}</span>
              </div>
              <div v-if="item.labSummary?.previewText" class="archive-record-card__treatment">
                化验：{{ item.labSummary.previewText }}
              </div>
              <div v-if="item.treatment" class="archive-record-card__treatment">
                医嘱：{{ item.treatment }}
              </div>
              <div v-if="item.notes" class="archive-record-card__treatment">
                补充/样本：{{ item.notes }}
              </div>
            </div>
          </div>
          <div v-else class="archive-empty">没有就诊记录</div>

          <div
            v-if="(overview.customOrderMedicalConditions || []).length"
            class="archive-record-card"
            style="margin-top: 8px"
          >
            <div class="archive-record-card__main">
              下单问卷提及情况：{{ (overview.customOrderMedicalConditions || []).join('、') }}
            </div>
          </div>

          <div class="archive-sub-title">最近体检</div>
          <div v-if="(overview.recentCheckups || []).length" class="archive-record-list">
            <div
              v-for="item in overview.recentCheckups"
              :key="item.id"
              class="archive-record-card"
            >
              <div class="archive-record-card__top">
                <span class="archive-record-card__date">{{ item.date }}</span>
                <span v-if="item.attachmentCount" class="archive-record-card__flag">
                  {{ item.attachmentCount }} 个附件
                </span>
              </div>
              <div class="archive-record-card__main">
                {{ item.findings || '未填写检查结论' }}
                <span v-if="item.hospitalName" class="archive-record-card__flag"> · {{ item.hospitalName }}</span>
              </div>
              <div v-if="item.labSummary?.previewText" class="archive-record-card__treatment">
                化验：{{ item.labSummary.previewText }}
              </div>
              <div v-if="item.recommendations" class="archive-record-card__treatment">
                医生建议：{{ item.recommendations }}
              </div>
              <div v-if="item.notes" class="archive-record-card__treatment">
                补充/样本：{{ item.notes }}
              </div>
            </div>
          </div>
          <div v-else class="archive-empty">没有体检记录</div>
        </div>

        <!-- 过敏检测报告（顾客上传的原件只读保留，不删改） -->
        <div class="archive-section">
          <div class="archive-section__head">
            <span class="archive-section-title">
              过敏检测报告（{{ allergyReports.length }}）
            </span>
          </div>
          <div v-if="allergyReports.length" class="allergy-reports">
            <div
              v-for="report in allergyReports"
              :key="report.id"
              class="allergy-report"
            >
              <div class="allergy-report__head">
                <el-tag size="small" type="danger" effect="plain">过敏检测</el-tag>
                <span>{{ report.testDate || '日期未填' }}</span>
                <span>{{ report.institution || '机构未填' }}</span>
              </div>
              <div class="allergy-report__summary">
                {{ report.summary || '未填写结论' }}
              </div>
              <div v-if="report.attachments?.length" class="allergy-report__files">
                <template v-for="url in report.attachments" :key="url">
                  <el-image
                    v-if="isImageAttachment(url)"
                    :src="url"
                    :preview-src-list="imagesOf(report.attachments)"
                    :initial-index="imagesOf(report.attachments).indexOf(url)"
                    fit="cover"
                    class="attachment-thumb"
                  />
                  <a
                    v-else
                    class="attachment-file"
                    :href="url"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {{ attachmentKindLabel(attachmentKind(url)) }} · 打开原件
                  </a>
                </template>
              </div>
            </div>
          </div>
          <div v-else class="archive-empty">
            暂无上传过敏检测报告（顾客上传的原件只读保留，不删改）
          </div>
        </div>

        <!-- 全部报告原件 -->
        <div class="archive-section">
          <div class="archive-section__head">
            <span class="archive-section-title">
              报告原件（{{ attachments.length }}）
            </span>
            <span class="archive-section__hint">只读保留 · 点开可看大图</span>
          </div>
          <div v-if="attachments.length" class="attachments">
            <div
              v-for="(item, index) in attachments"
              :key="`${item.recordId}-${index}`"
              class="attachment"
            >
              <el-image
                v-if="isImageAttachment(item.url)"
                :src="item.url"
                :preview-src-list="attachmentUrls"
                :initial-index="attachmentUrls.indexOf(item.url)"
                fit="cover"
                class="attachment-thumb"
              />
              <a
                v-else
                class="attachment-file"
                :href="item.url"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{ attachmentKindLabel(attachmentKind(item.url)) }} · 打开原件
              </a>
              <div class="attachment__meta">
                <el-tag size="small" :type="sourceTagType(item.source)">
                  {{ sourceLabel(item.source) }}
                </el-tag>
                <span class="attachment__date">{{ item.recordDate || '日期未填' }}</span>
              </div>
              <div class="attachment__label">{{ item.recordLabel }}</div>
            </div>
          </div>
          <div v-else class="archive-empty">顾客还没有上传过报告</div>
        </div>
      </template>

      <el-empty
        v-else-if="!loading && !loadError"
        description="没有读到档案内容"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { dogApi } from '@/api/dogs'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { parseAllergyText } from '@/utils/customRecipe'
import { toastApiError } from '@/utils/apiError'
import {
  attachmentKind,
  attachmentKindLabel,
  isImageAttachment,
} from '@/utils/attachment'

const props = withDefaults(
  defineProps<{
    dogId: string
    dogName?: string
    overview: any
    loading?: boolean
    loadError?: string
    canEdit?: boolean
    /** 抽屉嵌入时由抽屉自己渲染顶部与底部操作栏 */
    embedded?: boolean
  }>(),
  {
    dogName: '',
    loading: false,
    loadError: '',
    canEdit: false,
    embedded: false,
  },
)

const emit = defineEmits<{
  (event: 'reload'): void
  (event: 'allergy-saved', allergyFoods: string): void
}>()

const displayDogName = computed(
  () => props.dogName || props.overview?.dog?.name || '',
)

const activeStructuredAllergies = computed<Array<{ allergen: string; certainty?: string }>>(
  () =>
    (props.overview?.allergies || []).filter(
      (item: any) =>
        String(item?.certainty || '').toUpperCase() !== 'RULED_OUT' &&
        String(item?.allergen || '').trim().length > 0,
    ),
)

const ruledOutAllergies = computed<Array<{ allergen: string }>>(() =>
  (props.overview?.allergies || []).filter(
    (item: any) =>
      String(item?.certainty || '').toUpperCase() === 'RULED_OUT' &&
      String(item?.allergen || '').trim().length > 0,
  ),
)

const manualAllergyItems = computed(() =>
  parseAllergyText(props.overview?.dog?.allergyFoods),
)

const allergyReports = computed<any[]>(
  () => props.overview?.allergyReports || [],
)
const attachments = computed<any[]>(() => props.overview?.attachments || [])
const attachmentUrls = computed(() =>
  attachments.value
    .filter((item: any) => isImageAttachment(item.url))
    .map((item: any) => item.url),
)

const editingAllergy = ref(false)
const allergyInput = ref('')
const savingAllergy = ref(false)

const internalDesignNoteText = computed(() =>
  String(props.overview?.dog?.internalDesignNote ?? '').trim(),
)

const internalDesignNoteUpdatedText = computed(() => {
  const raw = props.overview?.dog?.internalDesignNoteUpdatedAt
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})

const editingInternalNote = ref(false)
const internalNoteInput = ref('')
const savingInternalNote = ref(false)

watch(
  () => props.dogId,
  () => {
    editingAllergy.value = false
    allergyInput.value = ''
    savingAllergy.value = false
    editingInternalNote.value = false
    internalNoteInput.value = ''
    savingInternalNote.value = false
  },
)

function startEditInternalNote() {
  if (!props.canEdit) return
  internalNoteInput.value = internalDesignNoteText.value
  editingInternalNote.value = true
}

function cancelEditInternalNote() {
  editingInternalNote.value = false
}

async function saveInternalDesignNote() {
  const targetDogId = props.dogId
  if (!props.canEdit || !targetDogId || savingInternalNote.value) return
  const trimmed = internalNoteInput.value.trim()
  savingInternalNote.value = true
  try {
    await recipeDesignerApi.updateDogDesignNotes(targetDogId, {
      internalDesignNote: trimmed || null,
    })
    if (props.dogId !== targetDogId) return
    ElMessage.success('内部设计备忘已保存')
    editingInternalNote.value = false
    emit('reload')
  } catch (error) {
    if (props.dogId !== targetDogId) return
    toastApiError(error, '保存内部设计备忘失败，请重试', (message) =>
      ElMessage.error(message),
    )
  } finally {
    savingInternalNote.value = false
  }
}

function startEditAllergy() {
  if (!props.canEdit) return
  allergyInput.value = String(props.overview?.dog?.allergyFoods || '').trim()
  editingAllergy.value = true
}

function cancelEditAllergy() {
  editingAllergy.value = false
}

async function saveAllergyFoods() {
  const targetDogId = props.dogId
  if (!props.canEdit || !targetDogId || savingAllergy.value) return
  const trimmed = allergyInput.value.trim()
  savingAllergy.value = true
  try {
    await dogApi.update(targetDogId, {
      allergyFoods: trimmed || null,
    })
    if (props.dogId !== targetDogId) return
    ElMessage.success('过敏食物已更新到狗狗档案')
    editingAllergy.value = false
    emit('allergy-saved', trimmed)
    emit('reload')
  } catch (error) {
    if (props.dogId !== targetDogId) return
    toastApiError(error, '保存过敏食物失败，请重试', (message) =>
      ElMessage.error(message),
    )
  } finally {
    savingAllergy.value = false
  }
}

function openEditProfile() {
  if (!props.dogId) return
  window.open(
    `/dogs/${encodeURIComponent(props.dogId)}/edit`,
    '_blank',
    'noopener',
  )
}

function openFullArchive() {
  if (!props.dogId) return
  window.open(
    `/dogs/${encodeURIComponent(props.dogId)}/health`,
    '_blank',
    'noopener',
  )
}

function imagesOf(urls: unknown): string[] {
  return (Array.isArray(urls) ? urls : []).filter((url) =>
    isImageAttachment(url),
  )
}

function sourceLabel(source: unknown): string {
  const value = String(source || '')
  if (value === 'visit') return '就诊'
  if (value === 'allergy') return '过敏检测'
  return '体检'
}

function sourceTagType(source: unknown): 'warning' | 'danger' | 'success' {
  const value = String(source || '')
  if (value === 'visit') return 'warning'
  if (value === 'allergy') return 'danger'
  return 'success'
}
</script>

<style scoped>
.archive-panel {
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 10px;
  overflow: hidden;
}

.archive-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid #ebeef5;
}

.archive-panel__title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.archive-panel__title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.archive-panel__links {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.archive-panel__link-btn {
  border: 0;
  background: transparent;
  padding: 0;
  font-size: 12px;
  color: #409eff;
  cursor: pointer;
}

.archive-panel__link-btn:hover {
  text-decoration: underline;
}

.archive-panel__link-btn--muted {
  color: #909399;
}

.archive-panel__link-btn--muted:hover {
  color: #303133;
}

.archive-panel__placeholder {
  padding: 24px 16px;
  text-align: center;
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
}

.archive-panel__body {
  padding: 14px 16px;
  min-height: 140px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.archive-panel:not(.archive-panel--embedded) .archive-panel__body {
  max-height: 440px;
  overflow-y: auto;
}

.archive-panel__alert {
  margin-bottom: 4px;
}

.archive-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.archive-metric {
  background: #f5f7fa;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 8px 10px;
}

.archive-metric__label {
  font-size: 11px;
  color: #909399;
}

.archive-metric__value {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  line-height: 1.4;
}

.archive-breed-line {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12px;
  color: #606266;
}

.archive-allergy-box {
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-allergy-box__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.archive-internal-note__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.archive-internal-note__updated {
  font-size: 11px;
  color: #909399;
}

.archive-allergy-box__view {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-allergy-box__edit {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-allergy-box__edit-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.archive-allergy-box__edit-hint {
  font-size: 11px;
  color: #909399;
}

.archive-allergy-box__edit-btns {
  display: flex;
  align-items: center;
  gap: 6px;
}

.archive-manual-allergy {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.archive-manual-allergy__label {
  font-size: 12px;
  color: #606266;
}

.archive-ruled-out {
  font-size: 12px;
  color: #909399;
}

.allergy-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.archive-section {
  padding-top: 10px;
  border-top: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.archive-section-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.archive-section__hint {
  font-size: 11px;
  color: #909399;
}

.archive-sub-title {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}

.archive-text {
  font-size: 13px;
  color: #303133;
  white-space: pre-wrap;
  line-height: 1.5;
}

.archive-empty {
  font-size: 12px;
  color: #909399;
}

.archive-record-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.archive-record-card {
  border: 1px solid #ebeef5;
  background: #fafafa;
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.archive-record-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.archive-record-card__date {
  color: #909399;
}

.archive-record-card__flag {
  color: #409eff;
  font-size: 12px;
}

.archive-record-card__main {
  font-size: 13px;
  font-weight: 500;
  color: #303133;
  line-height: 1.4;
}

.archive-record-card__treatment {
  font-size: 12px;
  font-weight: 600;
  color: #b88230;
  background: #fdf6ec;
  border-radius: 4px;
  padding: 4px 8px;
  line-height: 1.4;
}

.allergy-reports {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.allergy-report {
  padding: 10px;
  border: 1px solid #fde2e2;
  border-radius: 8px;
  background: #fffafa;
}

.allergy-report__head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #909399;
}

.allergy-report__summary {
  margin-top: 6px;
  font-size: 13px;
  color: #303133;
}

.allergy-report__files {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.attachment {
  width: 128px;
}

.attachment-thumb {
  width: 128px;
  height: 92px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.attachment-file {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 128px;
  height: 36px;
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  color: #409eff;
  font-size: 12px;
  text-decoration: none;
}

.attachment-file:hover {
  border-color: #409eff;
  background: #ecf5ff;
}

.attachment__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}

.attachment__date {
  font-size: 11px;
  color: #909399;
}

.attachment__label {
  margin-top: 2px;
  font-size: 11px;
  color: #606266;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
