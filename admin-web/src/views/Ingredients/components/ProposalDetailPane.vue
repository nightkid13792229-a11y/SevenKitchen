<template>
  <div v-loading="loading" class="proposal-detail-pane">
    <el-empty v-if="!detail" description="请在左侧选择一条提案查看详情" />

    <template v-else>
      <!-- 头部 -->
      <div class="detail-header">
        <div class="detail-header-main">
          <div class="detail-tags">
            <el-tag :type="PROPOSAL_STATUS_TAG_TYPES[detail.status]" size="small">
              {{ PROPOSAL_STATUS_LABELS[detail.status] }}
            </el-tag>
            <el-tag size="small" effect="plain">
              {{ PROPOSAL_ACTION_LABELS[detail.action] }}
            </el-tag>
            <el-tag :type="PROPOSAL_TYPE_TAG_TYPES[detail.ingredientType]" size="small" effect="plain">
              {{ PROPOSAL_TYPE_LABELS[detail.ingredientType] }}
            </el-tag>
            <el-tag size="small" type="info" effect="plain">
              来源：{{ PROPOSAL_SOURCE_LABELS[detail.source] }}
            </el-tag>
            <el-tag v-if="detail.batchTitle || detail.batchKey" size="small" type="info" effect="light">
              批次：{{ detail.batchTitle || detail.batchKey }}
            </el-tag>
          </div>
          <h3 class="detail-title">{{ detail.title }}</h3>
          <div class="detail-meta">
            <span>创建：{{ formatProposalDateTime(detail.createdAt) }}</span>
            <span v-if="detail.submittedAt">提交：{{ formatProposalDateTime(detail.submittedAt) }}</span>
            <span v-if="detail.reviewedAt">审核：{{ formatProposalDateTime(detail.reviewedAt) }}</span>
            <el-button
              v-if="linkedIngredientId"
              type="primary"
              link
              size="small"
              @click="goToIngredients(linkedIngredientId)"
            >
              查看关联原料
            </el-button>
          </div>
        </div>
      </div>

      <el-alert
        v-if="detail.status === 'REJECTED' && detail.reviewNote"
        type="error"
        :closable="false"
        show-icon
        class="section-gap"
        title="已退回修改"
        :description="detail.reviewNote"
      />

      <!-- 在线微调模式 -->
      <el-card v-if="editing" shadow="never" class="section-gap edit-card">
        <template #header>
          <div class="card-header">
            <span>微调提案内容</span>
            <div class="card-header-actions">
              <el-button size="small" @click="cancelEdit">取消微调</el-button>
              <el-button size="small" type="primary" :loading="savingEdit" @click="saveEdit">
                保存微调
              </el-button>
            </div>
          </div>
        </template>

        <el-form label-width="120px" size="small">
          <el-form-item label="提案标题">
            <el-input v-model="editForm.title" maxlength="200" />
          </el-form-item>
          <el-form-item label="说明/依据">
            <el-input v-model="editForm.rationale" type="textarea" :rows="2" />
          </el-form-item>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="名称">
                <el-input v-model="editScalar.name" placeholder="不修改可留空" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="品牌">
                <el-input v-model="editScalar.brand" placeholder="不修改可留空" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="规格">
                <el-input v-model="editScalar.productModel" placeholder="不修改可留空" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="安全库存">
                <el-input-number
                  v-model="editScalar.safetyStock"
                  :min="0"
                  :precision="2"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>
          <template v-if="detail.ingredientType === 'SUPPLEMENT'">
            <el-row :gutter="12">
              <el-col :span="12">
                <el-form-item label="物理形态">
                  <el-select v-model="editScalar.physicalForm" clearable style="width: 100%">
                    <el-option
                      v-for="(label, code) in PHYSICAL_FORM_LABELS"
                      :key="code"
                      :label="label"
                      :value="code"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="原厂保质期(月)">
                  <el-input-number v-model="editScalar.shelfLifeMonths" :min="1" :max="120" style="width: 100%" />
                </el-form-item>
              </el-col>
            </el-row>
            <el-form-item label="储存条件">
              <el-input v-model="editScalar.storageCondition" maxlength="200" />
            </el-form-item>
            <el-row :gutter="12">
              <el-col :span="12">
                <el-form-item label="每份单位数">
                  <el-input-number
                    v-model="editEvidence.servingUnitsPerDose"
                    :min="0.01"
                    :precision="2"
                    placeholder="如：1（写入标签证据必填）"
                    style="width: 100%"
                  />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="证据来源链接">
                  <el-input v-model="editEvidence.productUrl" maxlength="500" placeholder="可选" />
                </el-form-item>
              </el-col>
            </el-row>
          </template>
          <el-form-item v-if="detail.ingredientType !== 'PACKAGING'" label="合规标签名称">
            <el-select
              v-model="editScalar.labelNames"
              multiple
              filterable
              allow-create
              default-first-option
              :reserve-keyword="false"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item label="补传证据图">
            <div class="inline-upload-row">
              <label class="inline-file-btn">
                上传正面图
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  hidden
                  @change="(e) => handleInlineImageUpload(e, 'frontImageUrl')"
                />
              </label>
              <label class="inline-file-btn">
                上传标签图
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  hidden
                  @change="(e) => handleInlineImageUpload(e, 'labelImageUrl')"
                />
              </label>
              <span v-if="uploadingImage" class="muted-text">上传中...</span>
            </div>
          </el-form-item>
          <el-collapse>
            <el-collapse-item title="高级：直接编辑完整提案 JSON（仅需改集合/营养时展开）" name="json">
              <el-input
                v-model="editPayloadJson"
                type="textarea"
                :rows="10"
                class="mono-textarea"
              />
            </el-collapse-item>
          </el-collapse>
        </el-form>
      </el-card>

      <!-- 修改说明与依据（审核人先看“为什么改”） -->
      <el-card shadow="never" class="section-gap rationale-card">
        <template #header>
          <div class="card-header">
            <span>修改说明与依据</span>
          </div>
        </template>

        <div class="evidence-body">
          <div class="rationale-highlight">
            {{ detail.rationale || '未填写修改说明' }}
          </div>

          <div
            v-if="
              detail.evidence?.productName ||
              detail.evidence?.servingUnitsPerDose ||
              detail.evidence?.productUrl ||
              detail.evidence?.notes ||
              detail.evidence?.sourceRecordIds?.length
            "
            class="evidence-meta-grid"
          >
            <div v-if="detail.evidence?.productName" class="evidence-row">
              <span class="evidence-label">参考商品：</span>
              <span>{{ detail.evidence.productName }}</span>
            </div>
            <div v-if="detail.evidence?.servingUnitsPerDose" class="evidence-row">
              <span class="evidence-label">每份单位数：</span>
              <span>{{ detail.evidence.servingUnitsPerDose }}</span>
            </div>
            <div v-if="detail.evidence?.productUrl" class="evidence-row">
              <span class="evidence-label">来源链接：</span>
              <a
                v-if="isSafeHttpUrl(detail.evidence.productUrl)"
                :href="detail.evidence.productUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="evidence-link"
              >
                {{ detail.evidence.productUrl }}
              </a>
              <span v-else>{{ detail.evidence.productUrl }}</span>
            </div>
            <div v-if="detail.evidence?.notes" class="evidence-row">
              <span class="evidence-label">证据备注：</span>
              <span>{{ detail.evidence.notes }}</span>
            </div>
            <div v-if="detail.evidence?.sourceRecordIds?.length" class="evidence-row">
              <span class="evidence-label">营养源记录：</span>
              <span>{{ detail.evidence.sourceRecordIds.join('、') }}</span>
            </div>
          </div>

          <div v-if="evidenceImages.length" class="evidence-images">
            <div v-for="img in evidenceImages" :key="img.url" class="evidence-image-card">
              <el-image
                :src="img.url"
                :preview-src-list="evidenceImages.map((i) => i.url)"
                fit="cover"
                preview-teleported
                class="evidence-image"
              />
              <span class="evidence-image-label">{{ img.label }}</span>
            </div>
          </div>

          <div v-if="nonImageAttachments.length" class="evidence-row">
            <span class="evidence-label">其他附件：</span>
            <div style="display: flex; flex-wrap: wrap; gap: 8px">
              <template v-for="att in nonImageAttachments" :key="att.url">
                <a
                  v-if="isSafeHttpUrl(att.url)"
                  :href="att.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="evidence-link"
                >
                  {{ att.label || att.url }}
                </a>
                <span v-else>{{ att.label || att.url }}</span>
              </template>
            </div>
          </div>

          <el-collapse v-if="detail.evidence?.labelText" style="margin-top: 6px">
            <el-collapse-item title="查看营养标签原文（labelText）" name="labelText">
              <pre class="diff-pre" style="background: #f5f7fa; color: #303133">{{ detail.evidence.labelText }}</pre>
            </el-collapse-item>
          </el-collapse>
        </div>
      </el-card>

      <!-- 字段差异 / 新增内容（可视化零代码对比） -->
      <el-card shadow="never" class="section-gap">
        <template #header>
          <div class="card-header">
            <span>{{ detail.action === 'UPDATE' ? '改前 / 改后对比' : '新增档案内容' }}</span>
          </div>
        </template>

        <ProposalDiffViewer
          :diff="detail.diff || []"
          :action="detail.action"
          :allergen-name-map="allergenNameMap"
          :base-snapshot="detail.baseSnapshot"
        />
      </el-card>

      <!-- 实时体检与下游影响面 -->
      <el-card v-if="detail.preview" shadow="never" class="section-gap">
        <template #header>
          <div class="card-header">
            <span>实时体检与下游影响面</span>
            <div class="card-header-actions">
              <el-tag v-if="detail.preview.safeForBatchApprove" type="success" size="small">
                可安全批量通过
              </el-tag>
              <el-button
                size="small"
                :loading="refreshingPreview"
                @click="handleRefreshPreviewClick"
              >
                刷新体检
              </el-button>
            </div>
          </div>
        </template>

        <div
          v-if="
            detail.preview.blockers.length === 0 &&
            detail.preview.warnings.length === 0 &&
            detail.preview.impacts.length === 0
          "
          class="all-clear-tip"
        >
          <el-tag type="success" size="small">0 阻断 · 0 提醒 · 0 影响</el-tag>
          <span>体检全部通过，可直接放行落库。</span>
        </div>

        <el-alert
          v-if="detail.preview.hasConcurrencyConflict"
          type="error"
          :closable="false"
          show-icon
          class="check-banner"
        >
          <template #title>
            检测到并发修改冲突：{{ detail.preview.conflictFields.join('、') }}
          </template>
          自本提案创建以来，线上原料以上字段已被修改，请先核对最新线上数据。
        </el-alert>

        <el-alert
          v-if="detail.preview.willForkSharedNutritionFood"
          type="warning"
          :closable="false"
          show-icon
          class="check-banner"
          title="本次修改将自动复制拆分共享营养档案，不影响共用该档案的其他原料。"
        />

        <el-alert
          v-if="detail.preview.willDemoteEquivalenceGroup"
          type="warning"
          :closable="false"
          show-icon
          class="check-banner"
          :title="`本次营养变动将使等价组「${detail.preview.willDemoteEquivalenceGroup.groupName}」退回草稿`"
        />

        <div v-if="detail.preview.blockers.length" class="check-group">
          <div class="check-group-title is-blocker">
            硬阻断（{{ detail.preview.blockers.length }}）
          </div>
          <div
            v-for="(item, idx) in detail.preview.blockers"
            :key="`b-${idx}`"
            class="check-item is-blocker"
          >
            <el-tag size="small" type="danger">
              {{ getProposalCheckCodeLabel(item.code) }}
            </el-tag>
            <span>{{ item.message }}</span>
          </div>
        </div>

        <div v-if="detail.preview.warnings.length" class="check-group">
          <div class="check-group-title is-warning">
            提醒（{{ detail.preview.warnings.length }}）
          </div>
          <div
            v-for="(item, idx) in detail.preview.warnings"
            :key="`w-${idx}`"
            class="check-item is-warning"
          >
            <el-tag size="small" type="warning">
              {{ getProposalCheckCodeLabel(item.code) }}
            </el-tag>
            <span>{{ item.message }}</span>
          </div>
        </div>

        <div v-if="detail.preview.impacts.length" class="check-group">
          <div class="check-group-title is-impact">
            下游影响范围（{{ detail.preview.impacts.length }}）
          </div>
          <div
            v-for="(item, idx) in detail.preview.impacts"
            :key="`i-${idx}`"
            class="check-item-block is-impact"
          >
            <div class="check-item-row">
              <el-tag size="small" type="primary" effect="plain">
                {{ getProposalCheckCodeLabel(item.code) }}
              </el-tag>
              <span>{{ item.message }}</span>
            </div>

            <!-- 按「产品线食谱」与「定制食谱」分开展示，审核人一眼区分影响级别 -->
            <div
              v-if="splitImpactRecipes(item).hasRecipeDetails"
              class="impact-split-grid"
            >
              <div class="impact-split-box is-product-line">
                <div class="impact-split-head">
                  <span class="impact-split-title">产品线食谱</span>
                  <el-tag
                    size="small"
                    :type="splitImpactRecipes(item).productLine.length > 0 ? 'warning' : 'success'"
                    effect="light"
                  >
                    {{
                      splitImpactRecipes(item).productLine.length > 0
                        ? `涉及 ${splitImpactRecipes(item).productLine.length} 道`
                        : '无影响（0 道）'
                    }}
                  </el-tag>
                </div>
                <div
                  v-if="splitImpactRecipes(item).productLine.length > 0"
                  class="impact-recipes-list"
                >
                  <span
                    v-for="r in splitImpactRecipes(item).productLine"
                    :key="`pl-${r.key}`"
                    class="recipe-pill is-product-line"
                  >
                    <span>{{ r.name }}</span>
                    <span class="recipe-pill-stage">{{ r.stageLabel }}</span>
                  </span>
                </div>
                <div v-else class="impact-split-empty">
                  未影响任何公开售卖的产品线食谱
                </div>
              </div>

              <div class="impact-split-box is-custom">
                <div class="impact-split-head">
                  <span class="impact-split-title">定制食谱</span>
                  <el-tag
                    size="small"
                    :type="splitImpactRecipes(item).custom.length > 0 ? 'primary' : 'info'"
                    effect="light"
                  >
                    {{
                      splitImpactRecipes(item).custom.length > 0
                        ? `涉及 ${splitImpactRecipes(item).custom.length} 道`
                        : '无影响（0 道）'
                    }}
                  </el-tag>
                </div>
                <div
                  v-if="splitImpactRecipes(item).custom.length > 0"
                  class="impact-recipes-list"
                >
                  <span
                    v-for="r in splitImpactRecipes(item).custom"
                    :key="`cu-${r.key}`"
                    class="recipe-pill is-custom"
                  >
                    <span>{{ r.name }}</span>
                    <span class="recipe-pill-stage">{{ r.stageLabel }}</span>
                  </span>
                </div>
                <div v-else class="impact-split-empty">
                  未影响任何客户定制食谱
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 审核放行显式确认选项 -->
        <div
          v-if="
            detail.status === 'PENDING_REVIEW' &&
            isAdmin &&
            (showForcePriceOption ||
              showConfirmForceOption ||
              Boolean(detail.preview.willDemoteEquivalenceGroup) ||
              detail.preview.hasConcurrencyConflict)
          "
          class="override-options-box"
        >
          <div class="override-title">显式放行确认项</div>
          <el-checkbox v-if="showForcePriceOption" v-model="approveOptions.forcePriceChange">
            确认价格大幅波动无误，允许更新
          </el-checkbox>
          <el-checkbox v-if="showConfirmForceOption" v-model="approveOptions.confirmForce">
            已了解下游影响，确认强制执行本次关闭/变更操作
          </el-checkbox>
          <el-checkbox
            v-if="detail.preview.willDemoteEquivalenceGroup"
            v-model="approveOptions.reapproveGroup"
          >
            审核通过后同步重新审核通过等价组「{{ detail.preview.willDemoteEquivalenceGroup.groupName }}」
          </el-checkbox>
          <el-checkbox
            v-if="detail.preview.hasConcurrencyConflict"
            v-model="approveOptions.overrideConflict"
          >
            我已核对最新线上数据，确认覆盖冲突
          </el-checkbox>
        </div>
      </el-card>

      <!-- 落库后全链路回查报告 -->
      <el-card v-if="detail.status === 'APPROVED'" shadow="never" class="section-gap">
        <template #header>
          <div class="card-header">
            <span>落库后全链路回查报告</span>
            <div class="card-header-actions">
              <el-tag
                v-if="verificationReport"
                :type="verificationReport.ok ? 'success' : 'warning'"
                size="small"
              >
                {{ verificationReport.ok ? '全部通过' : '存在提醒项' }}
              </el-tag>
              <el-button size="small" :loading="reverifying" @click="emit('reverify')">
                重新回查
              </el-button>
            </div>
          </div>
        </template>

        <template v-if="verificationReport">
          <div class="muted-text" style="margin-bottom: 8px; display: flex; flex-wrap: wrap; gap: 14px">
            <span>最近回查时间：{{ formatProposalDateTime(verificationReport.checkedAt) }}</span>
            <span v-if="detail.resultSummary?.nutritionAction">
              营养同步：{{ detail.resultSummary.nutritionAction }}
            </span>
            <span v-if="detail.resultSummary?.equivalenceAction">
              等价组联动：{{ detail.resultSummary.equivalenceAction }}
            </span>
          </div>
          <el-table :data="verificationReport.checks || []" border size="small">
            <el-table-column prop="label" label="检查项" width="180" />
            <el-table-column label="结果" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="row.ok ? 'success' : row.severity === 'ERROR' ? 'danger' : 'warning'" size="small">
                  {{ row.ok ? '通过' : row.severity === 'ERROR' ? '异常' : '提醒' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="detail" label="详情" min-width="240" />
          </el-table>
        </template>
        <el-empty v-else description="暂无回查结果，点击右上角「重新回查」生成" :image-size="50" />
      </el-card>

      <!-- 底部操作栏 -->
      <div class="detail-action-bar">
        <div class="action-bar-left">
          <el-tooltip
            v-if="canShowDiscard"
            :disabled="discardAllowed"
            content="仅管理员可作废他人提案"
            placement="top"
          >
            <span>
              <el-button
                type="danger"
                plain
                :disabled="!discardAllowed"
                :loading="actionBusy"
                @click="emit('discard')"
              >
                作废
              </el-button>
            </span>
          </el-tooltip>
        </div>

        <div class="action-bar-right">
          <el-button
            v-if="inlineEditAllowed && !editing"
            @click="startEdit"
          >
            微调提案
          </el-button>

          <el-tooltip
            v-if="detail.status === 'DRAFT' || detail.status === 'REJECTED'"
            :disabled="submitAllowed"
            content="仅创建人或管理员可提交"
            placement="top"
          >
            <span>
              <el-button
                type="primary"
                :disabled="!submitAllowed"
                :loading="actionBusy"
                @click="emit('submit')"
              >
                提交待审核
              </el-button>
            </span>
          </el-tooltip>

          <template v-if="detail.status === 'PENDING_REVIEW'">
            <el-tooltip :disabled="isAdmin" content="需管理员审批" placement="top">
              <span>
                <el-button
                  type="warning"
                  plain
                  :disabled="!isAdmin"
                  :loading="actionBusy"
                  @click="emit('reject')"
                >
                  退回修改
                </el-button>
              </span>
            </el-tooltip>

            <el-tooltip
              :disabled="isAdmin && unresolvedBlockers.length === 0"
              :content="approveDisabledReason"
              placement="top"
            >
              <span>
                <el-button
                  type="primary"
                  :disabled="!isAdmin || unresolvedBlockers.length > 0"
                  :loading="actionBusy"
                  @click="handleApproveClick"
                >
                  通过并看下一条
                </el-button>
              </span>
            </el-tooltip>
          </template>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ingredientProposalApi,
  type ApproveProposalOptions,
  type IngredientProposalDetail,
  type IngredientProposalPayload,
  type ProposalCheckItem,
} from '@/api/ingredientProposals'
import { ingredientWorkbenchApi } from '@/api/ingredientWorkbench'
import { PHYSICAL_FORM_LABELS } from '@/api/supplementShop'
import { toastApiError } from '@/utils/apiError'
import ProposalDiffViewer from './ProposalDiffViewer.vue'
import {
  PROPOSAL_ACTION_LABELS,
  PROPOSAL_SOURCE_LABELS,
  PROPOSAL_STATUS_LABELS,
  PROPOSAL_STATUS_TAG_TYPES,
  PROPOSAL_TYPE_LABELS,
  PROPOSAL_TYPE_TAG_TYPES,
  canDiscardProposal,
  canInlineEditProposal,
  canSubmitProposal,
  formatProposalDateTime,
  getProposalCheckCodeLabel,
  getUnresolvedBlockers,
  isAdminRole,
  isSafeHttpUrl,
  needsConfirmForceOption,
  needsPriceForceOption,
  splitImpactRecipes,
} from './proposalDisplayHelpers'

interface Props {
  detail: IngredientProposalDetail | null
  loading: boolean
  actionBusy: boolean
  refreshingPreview: boolean
  reverifying: boolean
  userRole?: string | null
  currentUserId?: string | null
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'approve', options: ApproveProposalOptions): void
  (e: 'reject'): void
  (e: 'submit'): void
  (e: 'discard'): void
  (e: 'reverify'): void
  (e: 'refresh-preview', options: ApproveProposalOptions): void
  (e: 'saved-edit'): void
}>()

const router = useRouter()
const editing = ref(false)
const savingEdit = ref(false)
const uploadingImage = ref(false)
const editPayloadJson = ref('{}')
const allergenNameMap = ref<Record<string, string>>({})

onMounted(async () => {
  try {
    const list = await ingredientWorkbenchApi.listAllergens()
    const map: Record<string, string> = {}
    for (const item of list || []) {
      if (item?.id && item?.name) map[item.id] = item.name
      if (item?.code && item?.name) map[item.code] = item.name
    }
    allergenNameMap.value = map
  } catch {
    // 字典加载失败不阻塞主流程
  }
})
const editEvidence = reactive({
  frontImageUrl: '',
  labelImageUrl: '',
  servingUnitsPerDose: undefined as number | undefined,
  productUrl: '',
})
const origEvidence = reactive({
  frontImageUrl: '',
  labelImageUrl: '',
  servingUnitsPerDose: undefined as number | undefined,
  productUrl: '',
})
const editForm = reactive({
  title: '',
  rationale: '',
})
const editScalar = reactive({
  name: '',
  brand: '',
  productModel: '',
  safetyStock: undefined as number | undefined,
  physicalForm: '',
  shelfLifeMonths: undefined as number | undefined,
  storageCondition: '',
  labelNames: [] as string[],
})
const origScalar = reactive({
  name: '',
  brand: '',
  productModel: '',
  safetyStock: undefined as number | undefined,
  physicalForm: '',
  shelfLifeMonths: undefined as number | undefined,
  storageCondition: '',
  labelNames: [] as string[],
})

const approveOptions = reactive<ApproveProposalOptions>({
  forcePriceChange: false,
  confirmForce: false,
  reapproveGroup: false,
  overrideConflict: false,
})

watch(
  () => props.detail?.id,
  () => {
    editing.value = false
    approveOptions.forcePriceChange = false
    approveOptions.confirmForce = false
    approveOptions.reapproveGroup = false
    approveOptions.overrideConflict = false
  },
)

const isAdmin = computed(() => isAdminRole(props.userRole))
const inlineEditAllowed = computed(() =>
  canInlineEditProposal(props.detail, props.userRole, props.currentUserId),
)
const submitAllowed = computed(() =>
  canSubmitProposal(props.detail, props.userRole, props.currentUserId),
)
const discardAllowed = computed(() =>
  canDiscardProposal(props.detail, props.userRole, props.currentUserId),
)
const canShowDiscard = computed(
  () =>
    Boolean(props.detail) &&
    props.detail?.status !== 'APPROVED' &&
    props.detail?.status !== 'DISCARDED',
)
const showForcePriceOption = computed(() => needsPriceForceOption(props.detail?.preview))
const showConfirmForceOption = computed(() => needsConfirmForceOption(props.detail?.preview))
const unresolvedBlockers = computed(() =>
  getUnresolvedBlockers(props.detail?.preview, approveOptions),
)
const approveDisabledReason = computed(() => {
  if (!isAdmin.value) return '需管理员审批'
  if (unresolvedBlockers.value.length > 0) {
    return `仍有 ${unresolvedBlockers.value.length} 项未解决阻断，请先微调或勾选确认项`
  }
  return ''
})
const verificationReport = computed(
  () => props.detail?.resultSummary?.verification ?? null,
)

const linkedIngredientId = computed(
  () => props.detail?.resultIngredientId || props.detail?.targetIngredientId || null,
)

const evidenceImages = computed(() => {
  const list: Array<{ label: string; url: string }> = []
  const ev = props.detail?.evidence
  if (!ev) return list
  if (ev.frontImageUrl) list.push({ label: '正面图', url: ev.frontImageUrl })
  if (ev.labelImageUrl) list.push({ label: '营养标签图', url: ev.labelImageUrl })
  for (const att of ev.attachments || []) {
    if (att?.url && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(att.url)) {
      list.push({ label: att.label || '附件图片', url: att.url })
    }
  }
  return list
})

const nonImageAttachments = computed(() => {
  const ev = props.detail?.evidence
  if (!ev?.attachments?.length) return []
  return ev.attachments.filter(
    (att) => att?.url && !/\.(png|jpe?g|webp|gif)(\?|$)/i.test(att.url),
  )
})

function startEdit() {
  if (!props.detail) return
  const payload = (props.detail.payload || {}) as IngredientProposalPayload
  editForm.title = props.detail.title || ''
  editForm.rationale = props.detail.rationale || ''

  const scalarInit = {
    name: payload.name ?? '',
    brand: payload.brand ?? '',
    productModel: payload.productModel ?? '',
    safetyStock:
      payload.safetyStock !== null && payload.safetyStock !== undefined
        ? Number(payload.safetyStock)
        : undefined,
    physicalForm: payload.physicalForm ?? '',
    shelfLifeMonths:
      payload.shelfLifeMonths !== null && payload.shelfLifeMonths !== undefined
        ? Number(payload.shelfLifeMonths)
        : undefined,
    storageCondition: payload.storageCondition ?? '',
    labelNames: Array.isArray(payload.properties?.label_names)
      ? [...payload.properties.label_names]
      : [],
  }
  Object.assign(editScalar, scalarInit, { labelNames: [...scalarInit.labelNames] })
  Object.assign(origScalar, scalarInit, { labelNames: [...scalarInit.labelNames] })

  const evInit = {
    frontImageUrl: props.detail.evidence?.frontImageUrl ?? '',
    labelImageUrl: props.detail.evidence?.labelImageUrl ?? '',
    servingUnitsPerDose:
      props.detail.evidence?.servingUnitsPerDose !== null &&
      props.detail.evidence?.servingUnitsPerDose !== undefined
        ? Number(props.detail.evidence.servingUnitsPerDose)
        : undefined,
    productUrl: props.detail.evidence?.productUrl ?? '',
  }
  Object.assign(editEvidence, evInit)
  Object.assign(origEvidence, evInit)

  editPayloadJson.value = JSON.stringify(payload, null, 2)
  editing.value = true
}

function cancelEdit() {
  editing.value = false
}

async function handleInlineImageUpload(
  event: Event,
  field: 'frontImageUrl' | 'labelImageUrl',
) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploadingImage.value = true
  try {
    const res = await ingredientProposalApi.uploadImage(file)
    editEvidence[field] = res.url
    ElMessage.success('图片已上传，点击「保存微调」后生效')
  } catch (error) {
    toastApiError(error, '图片上传失败', (msg) => ElMessage.error(msg))
  } finally {
    uploadingImage.value = false
    input.value = ''
  }
}

async function saveEdit() {
  if (!props.detail) return
  let parsedPayload: IngredientProposalPayload
  try {
    parsedPayload = JSON.parse(editPayloadJson.value || '{}')
    if (!parsedPayload || typeof parsedPayload !== 'object' || Array.isArray(parsedPayload)) {
      throw new Error('提案 JSON 必须是对象')
    }
  } catch (error: any) {
    ElMessage.error(`提案 JSON 格式无效：${error?.message || ''}`)
    return
  }

  const merged: IngredientProposalPayload = { ...parsedPayload }

  if (editScalar.name.trim() !== origScalar.name.trim()) {
    merged.name = editScalar.name.trim() || undefined
  }
  if (editScalar.brand.trim() !== origScalar.brand.trim()) {
    merged.brand = editScalar.brand.trim() || null
  }
  if (editScalar.productModel.trim() !== origScalar.productModel.trim()) {
    merged.productModel = editScalar.productModel.trim() || null
  }
  if ((editScalar.safetyStock ?? null) !== (origScalar.safetyStock ?? null)) {
    merged.safetyStock = editScalar.safetyStock ?? null
  }
  if (props.detail.ingredientType === 'SUPPLEMENT') {
    if (editScalar.physicalForm !== origScalar.physicalForm) {
      merged.physicalForm = editScalar.physicalForm || null
    }
    if ((editScalar.shelfLifeMonths ?? null) !== (origScalar.shelfLifeMonths ?? null)) {
      merged.shelfLifeMonths = editScalar.shelfLifeMonths ?? null
    }
    if (editScalar.storageCondition.trim() !== origScalar.storageCondition.trim()) {
      merged.storageCondition = editScalar.storageCondition.trim() || null
    }
  }
  if (
    props.detail.ingredientType !== 'PACKAGING' &&
    JSON.stringify(editScalar.labelNames) !== JSON.stringify(origScalar.labelNames)
  ) {
    merged.properties = {
      ...(merged.properties || {}),
      label_names: [...editScalar.labelNames],
    }
  }

  const nextEvidence: Record<string, any> = {
    ...(props.detail.evidence || {}),
  }
  if (editEvidence.frontImageUrl !== origEvidence.frontImageUrl) {
    nextEvidence.frontImageUrl = editEvidence.frontImageUrl || null
  }
  if (editEvidence.labelImageUrl !== origEvidence.labelImageUrl) {
    nextEvidence.labelImageUrl = editEvidence.labelImageUrl || null
  }
  if ((editEvidence.servingUnitsPerDose ?? null) !== (origEvidence.servingUnitsPerDose ?? null)) {
    nextEvidence.servingUnitsPerDose = editEvidence.servingUnitsPerDose ?? null
  }
  if (editEvidence.productUrl.trim() !== origEvidence.productUrl.trim()) {
    nextEvidence.productUrl = editEvidence.productUrl.trim() || null
  }

  savingEdit.value = true
  try {
    await ingredientProposalApi.update(props.detail.id, {
      title: editForm.title.trim() || props.detail.title,
      rationale: editForm.rationale.trim() || null,
      payload: merged,
      evidence: Object.keys(nextEvidence).length ? nextEvidence : null,
      expectedUpdatedAt: props.detail.updatedAt,
    })
    ElMessage.success('微调已保存')
    editing.value = false
    emit('saved-edit')
  } catch (error: any) {
    toastApiError(error, '保存微调失败', (msg) => ElMessage.error(msg))
    if (error?.response?.status === 409) {
      editing.value = false
      emit('saved-edit')
    }
  } finally {
    savingEdit.value = false
  }
}

function buildCurrentApproveOptions(): ApproveProposalOptions {
  return {
    forcePriceChange: approveOptions.forcePriceChange || undefined,
    confirmForce: approveOptions.confirmForce || undefined,
    reapproveGroup: approveOptions.reapproveGroup || undefined,
    overrideConflict: approveOptions.overrideConflict || undefined,
  }
}

function handleRefreshPreviewClick() {
  emit('refresh-preview', buildCurrentApproveOptions())
}

function handleApproveClick() {
  emit('approve', buildCurrentApproveOptions())
}

function goToIngredients(ingredientId: string) {
  void router.push({ path: '/ingredients', query: { ingredientId } })
}
</script>

<style scoped>
.proposal-detail-pane {
  display: flex;
  flex-direction: column;
  min-height: 480px;
}

.detail-header {
  padding-bottom: 12px;
  border-bottom: 1px solid #ebeef5;
}

.detail-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.detail-title {
  margin: 0;
  font-size: 18px;
  color: #303133;
}

.detail-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

.section-gap {
  margin-top: 14px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}

.card-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.all-clear-tip {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #67c23a;
}

.check-banner {
  margin-bottom: 10px;
}

.check-group {
  margin-top: 10px;
}

.check-group-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
}

.check-group-title.is-blocker {
  color: #f56c6c;
}

.check-group-title.is-warning {
  color: #e6a23c;
}

.check-group-title.is-impact {
  color: #409eff;
}

.check-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 4px;
  margin-bottom: 6px;
  font-size: 13px;
}

.check-item.is-blocker {
  background: #fef0f0;
}

.check-item.is-warning {
  background: #fdf6ec;
}

.check-item.is-impact {
  background: #ecf5ff;
}

.check-item-block.is-impact {
  padding: 8px 10px;
  border-radius: 6px;
  margin-bottom: 6px;
  background: #f0f7ff;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.check-item-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.impact-recipes-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.impact-split-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 2px;
}

.impact-split-box {
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.impact-split-box.is-product-line {
  border-left: 3px solid #e6a23c;
}

.impact-split-box.is-custom {
  border-left: 3px solid #409eff;
}

.impact-split-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.impact-split-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.impact-split-empty {
  font-size: 12px;
  color: #909399;
}

.recipe-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 12px;
  color: #303133;
  background: #f5f7fa;
  border: 1px solid #e4e7ed;
}

.recipe-pill.is-product-line {
  background: #fdf6ec;
  border-color: #f3d19e;
}

.recipe-pill.is-custom {
  background: #ecf5ff;
  border-color: #c6e2ff;
}

.recipe-pill-stage {
  font-size: 11px;
  color: #606266;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.8);
}

.rationale-highlight {
  padding: 10px 12px;
  border-radius: 6px;
  background: #f8fafc;
  border-left: 3px solid #409eff;
  color: #303133;
  font-size: 13.5px;
  line-height: 1.65;
}

.evidence-meta-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 2px;
}

.override-options-box {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 6px;
  background: #fff8e6;
  border: 1px solid #f3d19e;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.override-title {
  font-size: 12px;
  font-weight: 600;
  color: #b88230;
}

.diff-cell.is-before {
  color: #c45656;
}

.diff-cell.is-after {
  color: #529b2e;
  font-weight: 500;
}

.diff-pre {
  margin: 0;
  padding: 6px 8px;
  border-radius: 4px;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 220px;
  overflow: auto;
}

.diff-pre.is-before {
  background: #fef0f0;
  color: #c45656;
}

.diff-pre.is-after {
  background: #f0f9eb;
  color: #529b2e;
}

.evidence-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.evidence-row {
  display: flex;
  gap: 6px;
  word-break: break-word;
}

.evidence-label {
  flex: none;
  color: #909399;
}

.evidence-link {
  color: #409eff;
  text-decoration: underline;
}

.evidence-images {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 6px;
}

.evidence-image-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.evidence-image {
  width: 112px;
  height: 112px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.evidence-image-label {
  font-size: 12px;
  color: #606266;
}

.detail-action-bar {
  position: sticky;
  bottom: 0;
  margin-top: 16px;
  padding: 12px 16px;
  background: #fff;
  border-top: 1px solid #ebeef5;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  z-index: 10;
}

.action-bar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.inline-upload-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.inline-file-btn {
  display: inline-block;
  padding: 4px 10px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  color: #409eff;
}

.muted-text {
  font-size: 12px;
  color: #909399;
}

.mono-textarea :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
</style>
