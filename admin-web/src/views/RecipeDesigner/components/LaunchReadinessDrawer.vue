<template>
  <el-drawer
    v-model="visible"
    size="760px"
    destroy-on-close
    class="launch-readiness-drawer"
    :before-close="handleBeforeClose"
  >
    <template #header>
      <div class="lr-header">
        <div class="lr-header__left">
          <span class="lr-header__title">{{ drawerTitle }}</span>
          <el-tag
            v-if="loading && !readiness"
            size="small"
            type="info"
            effect="dark"
          >核对中…</el-tag>
          <el-tag
            v-else-if="readiness"
            size="small"
            :type="readiness.ready ? 'success' : 'danger'"
            effect="dark"
          >{{ statusTagText }}</el-tag>
          <el-tag
            v-else-if="error"
            size="small"
            type="danger"
            effect="dark"
          >核对失败</el-tag>
        </div>

        <div class="lr-header__right">
          <span
            v-if="readiness"
            class="lr-save-state"
            :class="{ 'is-saving': anySaving }"
          >
            <span class="lr-save-dot" />
            {{ anySaving ? '保存中…' : '已保存' }}
          </span>
          <el-button
            v-if="readiness"
            size="small"
            :loading="reportLoading"
            :disabled="!readiness.summary.reportAvailable"
            @click="openNutritionReport"
          >查看营养报告</el-button>
          <el-button
            size="small"
            :icon="Refresh"
            circle
            title="重新核对"
            :loading="loading"
            :disabled="!draftId"
            @click="loadReadiness"
          />
        </div>
      </div>
    </template>

    <div class="lr-body">
      <!-- 业务上下文一行条 -->
      <div v-if="readiness" class="lr-context">
        <template v-if="isOrderMode">
          <div class="lr-context__info">
            <el-tag
              size="small"
              :type="isAftersaleRedelivery ? 'warning' : 'primary'"
              effect="light"
            >
              {{ isAftersaleRedelivery ? '售后改稿' : '定制订单' }}
            </el-tag>
            <span v-if="displayOrderNo" class="lr-context__strong">
              订单 {{ displayOrderNo }}
            </span>
            <template v-if="orderWorkspace?.dogName">
              <span class="lr-context__sep">·</span>
              <span class="lr-context__strong">{{ orderWorkspace.dogName }}</span>
            </template>
            <span class="lr-context__sep">·</span>
            <span class="lr-context__muted">
              <template v-if="isAftersaleRedelivery">交付后售后单自动结单</template>
              <template v-else-if="isSingleSlotOrder">单份订单</template>
              <template v-else>
                多份订单 · 已就绪 {{ orderWorkspace?.readyCount ?? 0 }} / {{ orderQuantity }} 份
              </template>
            </span>
          </div>
          <div
            v-if="orderId && orderWorkspace && !isSingleSlotOrder && !isAftersaleRedelivery"
            class="lr-context__actions"
          >
            <el-button
              v-if="orderWorkspace.slots.length < orderWorkspace.quantity"
              size="small"
              link
              type="primary"
              :loading="creatingBlankSlot"
              @click="createBlankOrderSlotInDrawer"
            >+ 空白草稿</el-button>
            <el-button
              size="small"
              link
              type="primary"
              @click="goToOrderWorkspaceFromDrawer"
            >切换 / 新建其他份</el-button>
          </div>
        </template>
        <template v-else>
          <div class="lr-context__info">
            <el-tag size="small" type="primary" effect="light">产品线</el-tag>
            <span class="lr-context__strong">{{ draftName || '未命名' }}</span>
          </div>
          <span class="lr-context__muted">入仓后待系列齐套统一发布</span>
        </template>
      </div>

      <!-- 加载中 / 加载失败 -->
      <div v-if="!readiness && !error" class="lr-skeleton">
        <el-skeleton :rows="6" animated />
      </div>

      <div v-else-if="error && !readiness" class="lr-error">
        <el-alert
          type="error"
          :closable="false"
          show-icon
          title="核对加载失败"
          :description="error"
        />
        <el-button type="primary" :loading="loading" @click="loadReadiness">
          重试
        </el-button>
      </div>

      <div v-else-if="readiness" v-loading="loading" class="lr-sections">
        <!-- 区块 1：交付前核对 / 入仓前核对（阻断前置 + 一键去处理 + 已通过折叠） -->
        <section class="lr-card">
          <div class="lr-card__head">
            <h3 class="lr-card__title">{{ isOrderMode ? '交付前核对' : '入仓前核对' }}</h3>
            <span class="lr-card__meta">
              <template v-if="readiness.blockers.length > 0">
                阻断 {{ readiness.blockers.length }} 项 · 提醒 {{ readiness.warnings.length }} 项
              </template>
              <template v-else-if="readiness.warnings.length > 0">
                无阻断 · 提醒 {{ readiness.warnings.length }} 项
              </template>
              <template v-else>全部核心项已通过</template>
            </span>
          </div>

          <div v-if="readiness.blockers.length" class="lr-issues">
            <div
              v-for="(blocker, index) in readiness.blockers"
              :key="`${blocker.code}-${blocker.itemId || index}`"
              class="lr-issue lr-issue--blocker"
            >
              <div class="lr-issue__main">
                <el-icon class="lr-issue__icon"><CircleCloseFilled /></el-icon>
                <span>{{ blocker.message }}</span>
              </div>
              <el-button
                size="small"
                link
                type="danger"
                class="lr-issue__jump"
                @click="handleBlockerJump(blocker)"
              >{{ blockerJumpLabel(blocker) }}</el-button>
            </div>
          </div>

          <div v-if="readiness.warnings.length" class="lr-issues">
            <div
              v-for="(warning, index) in readiness.warnings"
              :key="`${warning.code}-${warning.itemId || index}`"
              class="lr-issue lr-issue--warning"
            >
              <div class="lr-issue__main">
                <el-icon class="lr-issue__icon"><WarningFilled /></el-icon>
                <span>{{ warning.message }}</span>
              </div>
              <el-button
                v-if="warning.code === 'WRAPUP_CONTENT_STALE' && isOrderMode"
                size="small"
                link
                type="warning"
                class="lr-issue__jump"
                @click="openRegenerateDialog"
              >重新生成 →</el-button>
              <el-button
                v-else-if="warning.code === 'DESIGN_RATIONALE_MISSING' && isOrderMode"
                size="small"
                link
                type="warning"
                class="lr-issue__jump"
                @click="presentationPanelRef?.focusField?.('rationale')"
              >去补充 →</el-button>
            </div>
          </div>

          <!-- 已通过核心项默认折叠条 -->
          <div v-if="corePassedChecks.length" class="lr-passed-box">
            <button
              type="button"
              class="lr-passed-toggle"
              @click="passedExpanded = !passedExpanded"
            >
              <span class="lr-passed-toggle__left">
                <el-icon class="is-success"><CircleCheckFilled /></el-icon>
                <span>已通过 {{ corePassedChecks.length }} 项核心检查</span>
              </span>
              <span class="lr-passed-toggle__right">
                {{ passedExpanded ? '收起 ▴' : '展开 ▾' }}
              </span>
            </button>
            <div v-if="passedExpanded" class="lr-passed-grid">
              <div
                v-for="check in corePassedChecks"
                :key="check.code"
                class="lr-passed-item"
              >
                <el-icon class="is-success"><CircleCheckFilled /></el-icon>
                <span>{{ check.label }}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 区块 2（产品线专属）：系列共用资料紧凑条 -->
        <section
          v-if="!isOrderMode && seriesId"
          class="lr-card"
        >
          <div class="lr-card__head">
            <h3 class="lr-card__title">系列共用资料</h3>
            <el-button
              size="small"
              type="primary"
              plain
              @click="emit('open-series-release')"
            >编辑 / 发布系列资料 →</el-button>
          </div>

          <div v-if="seriesLoading">
            <el-skeleton :rows="2" animated />
          </div>
          <el-alert
            v-else-if="seriesError"
            type="warning"
            :closable="false"
            show-icon
            title="系列资料加载失败"
            :description="seriesError"
          />
          <div v-else-if="seriesReadiness" class="lr-series-grid">
            <div class="lr-series-cell">
              <div class="lr-series-cell__k">食谱名称</div>
              <div class="lr-series-cell__v">{{ draftName || '未命名' }}</div>
            </div>
            <div class="lr-series-cell">
              <div class="lr-series-cell__k">快速归类</div>
              <div
                class="lr-series-cell__v"
                :class="seriesTaxonomyReady ? 'is-success' : 'is-danger'"
              >{{ seriesTaxonomyReady ? '✓ 已归类' : '✗ 未归类' }}</div>
            </div>
            <div class="lr-series-cell">
              <div class="lr-series-cell__k">封面与卖点</div>
              <div
                class="lr-series-cell__v"
                :class="seriesReadiness.presentation.coverImageUrl && seriesReadiness.presentation.sellingPoint ? 'is-success' : 'is-danger'"
              >
                {{ seriesReadiness.presentation.coverImageUrl && seriesReadiness.presentation.sellingPoint ? '✓ 已设置' : '✗ 待补齐' }}
              </div>
            </div>
            <div class="lr-series-cell">
              <div class="lr-series-cell__k">封面角标</div>
              <div class="lr-series-cell__v">{{ seriesCoverBadgeText }}</div>
            </div>
          </div>
        </section>

        <!-- 区块 2（订单模式）：AI 单入口 + 名称 / 封面 / 设计思路 -->
        <section v-if="isOrderMode" class="lr-card lr-card--wrapup">
          <div class="lr-ai-bar">
            <span class="lr-ai-bar__title">
              <template v-if="hasMissingWrapup">有空缺的收尾项，可一次生成</template>
              <template v-else-if="isWrapupStale">原料刚有变动，可一键同步更新收尾内容</template>
              <template v-else>4 项收尾内容已齐备</template>
            </span>
            <div class="lr-ai-bar__actions">
              <template v-if="hasMissingWrapup">
                <el-button
                  type="primary"
                  size="small"
                  :loading="autofilling"
                  :disabled="loading || staging || delivering"
                  @click="handleAutofillWrapup"
                >✦ AI 一键生成收尾内容</el-button>
                <el-button
                  size="small"
                  link
                  :disabled="autofilling || loading || staging || delivering"
                  @click="openRegenerateDialog"
                >重生成指定项</el-button>
              </template>
              <template v-else>
                <el-button
                  type="primary"
                  :plain="!isWrapupStale"
                  size="small"
                  :loading="autofilling"
                  :disabled="loading || staging || delivering"
                  @click="openRegenerateDialog"
                >✦ 按最新配方重新生成</el-button>
              </template>
            </div>
          </div>

          <!-- ① 食谱名称 -->
          <div
            v-if="readiness.seriesId"
            ref="nameFieldBlockRef"
            class="lr-field"
          >
            <label class="lr-field__label">
              食谱名称 <span class="is-required">*</span>
            </label>
            <AiNameField
              ref="aiNameFieldRef"
              v-model="nameDraft"
              :series-id="readiness.seriesId"
              :placeholder="
                isOrderMode
                  ? '例如：牛肉小米南瓜、低脂鸡肉红薯'
                  : '例如：均衡营养｜三文鱼南瓜'
              "
              :show-config-gear="isAdmin"
              @saved="handleNameSaved"
              @open-config="openWrapupAgentConfig('name')"
            />
          </div>

          <!-- ② 封面图 & ③ 设计思路 -->
          <PresentationPanel
            ref="presentationPanelRef"
            :draft-id="draftId"
            :design-mode="readiness.designMode"
            :is-admin="isAdmin"
            @saved="handlePresentationSaved"
            @dirty-change="(value: boolean) => (presentationDirty = value)"
            @saving-change="(value: boolean) => (presentationSaving = value)"
            @state-change="handlePresentationStateChange"
            @open-cover-config="coverConfigDrawerVisible = true"
            @open-rationale-config="openWrapupAgentConfig('rationale')"
          />
        </section>

        <!-- 区块 3（共用）：制作步骤（纯文本自适应编辑区） -->
        <section class="lr-card">
          <ProductionStepsEditor
            ref="stepsEditorRef"
            :draft-id="draftId"
            :show-config-gear="isAdmin"
            @saved="handleStepsSaved"
            @dirty-change="(value: boolean) => (stepsDirty = value)"
            @saving-change="(value: boolean) => (stepsSaving = value)"
            @open-config="openWrapupAgentConfig('steps')"
          />
        </section>
      </div>
    </div>

    <!-- 吸顶底部交付栏 -->
    <template v-if="readiness" #footer>
      <div class="lr-footer">
        <div
          v-if="needsReviewNote && !isSlotDelivered"
          ref="reviewBoxRef"
          class="lr-review-box"
        >
          <div class="lr-review-box__label">
            未完全合规 · 人工审核备注 <span class="is-required">*</span>
          </div>
          <el-input
            ref="reviewInputRef"
            v-model="manualReviewNote"
            type="textarea"
            :rows="2"
            maxlength="400"
            show-word-limit
            placeholder="请说明人工复核意见（必填，填写后直接提交，不再二次弹窗）"
          />
        </div>

        <div class="lr-footer__row">
          <div class="lr-footer__status" :class="footerStatusTone">
            {{ footerStatusText }}
          </div>

          <div class="lr-footer__actions">
            <template v-if="isOrderMode">
              <template v-if="isSlotDelivered">
                <el-tag type="success" effect="light">已交付</el-tag>
              </template>
              <template v-else-if="isAftersaleRedelivery">
                <el-button
                  type="success"
                  :loading="redelivering"
                  :disabled="!canSubmitOrderAction"
                  @click="redeliverToCustomer"
                >重新交付并完成售后</el-button>
              </template>
              <template v-else-if="isSingleSlotOrder">
                <el-button
                  type="success"
                  :loading="delivering"
                  :disabled="!canSubmitOrderAction"
                  @click="stageAndDeliverOrder"
                >确认并交付给顾客</el-button>
              </template>
              <template v-else-if="!willCompleteOrderOnStage">
                <el-button
                  type="success"
                  :loading="staging"
                  :disabled="!canSubmitOrderAction"
                  @click="stageOrder"
                >标记本份就绪（{{ projectedReadyCount }}/{{ orderQuantity }} 份）</el-button>
              </template>
              <template v-else>
                <el-button
                  plain
                  type="success"
                  :loading="staging"
                  :disabled="!canSubmitOrderAction || delivering"
                  @click="stageOrder"
                >仅标记就绪</el-button>
                <el-button
                  type="success"
                  :loading="delivering"
                  :disabled="!canSubmitOrderAction || staging"
                  @click="stageAndDeliverOrder"
                >本份就绪并整单交付（{{ orderQuantity }}/{{ orderQuantity }}）</el-button>
              </template>
            </template>
            <template v-else>
              <el-button
                type="primary"
                :loading="publishing"
                :disabled="!canPublishStage"
                @click="publishStageToWarehouse"
              >保存到系列仓库</el-button>
            </template>
          </div>
        </div>
      </div>
    </template>
  </el-drawer>

  <!-- 营养报告（实时展示最新一版） -->
  <NutritionReportDrawer
    v-model="reportDrawerVisible"
    :snapshot="reportSnapshot"
    :loading="reportLoading"
    :error="reportError"
    @retry="retryNutritionReport"
  />

  <!-- 按最新配方重新生成勾选弹窗 -->
  <el-dialog
    v-model="regenerateDialogVisible"
    title="按最新配方重新生成"
    width="460px"
    append-to-body
    :close-on-click-modal="!autofilling"
  >
    <div class="wrapup-regen-body">
      <p class="wrapup-regen-tip">
        将根据当前已保存的最新原料，重新生成并覆盖勾选项目；未勾选项目保持不变。
      </p>
      <el-checkbox-group v-model="regenerateFields" class="wrapup-regen-list">
        <el-checkbox value="name" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">食谱名称</span>
          <span class="wrapup-regen-item__desc">按最新主蛋白与辅材重新拟定 12 字以内名称</span>
        </el-checkbox>
        <el-checkbox value="coverImage" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">AI 封面图</span>
          <span class="wrapup-regen-item__desc">按最新原料生成 1 张封面并自动保存</span>
        </el-checkbox>
        <el-checkbox value="designRationale" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">设计思路</span>
          <span class="wrapup-regen-item__desc">按最新食材搭配与补剂方案重写说明</span>
        </el-checkbox>
        <el-checkbox value="productionSteps" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">制作步骤</span>
          <span class="wrapup-regen-item__desc">按最新原料、克重与预处理方式重写步骤</span>
        </el-checkbox>
      </el-checkbox-group>
    </div>
    <template #footer>
      <el-button :disabled="autofilling" @click="regenerateDialogVisible = false">取消</el-button>
      <el-button
        type="primary"
        :loading="autofilling"
        :disabled="regenerateFields.length === 0 || autofilling"
        @click="confirmRegenerateWrapup"
      >确认重新生成</el-button>
    </template>
  </el-dialog>

  <!-- 管理员专属：轻量收尾 Agent 配置抽屉（命名 / 设计思路 / 制作步骤） -->
  <WrapupAgentConfigDrawer
    v-if="isAdmin"
    v-model="agentConfigVisible"
    :prompt-purpose="agentConfigState.promptPurpose"
    :provider-purpose="agentConfigState.providerPurpose"
    :title="agentConfigState.title"
    @saved-and-regenerate="handleAgentConfigSavedAndRegenerate"
  />

  <!-- 管理员专属：AI 食谱封面配置抽屉 -->
  <RecipeCoverConfigDrawer
    v-if="isAdmin"
    v-model="coverConfigDrawerVisible"
    :show-regenerate="true"
    @saved-and-regenerate="handleCoverConfigSavedAndRegenerate"
  />
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  CircleCheckFilled,
  CircleCloseFilled,
  Refresh,
  WarningFilled
} from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { orderRecipeDesignApi } from '@/api/orderRecipeDesign'
import { customRecipeApi } from '@/api/customRecipe'
import { useUserStore } from '@/store/user'
import AiNameField from './AiNameField.vue'
import ProductionStepsEditor from './ProductionStepsEditor.vue'
import NutritionReportDrawer from './NutritionReportDrawer.vue'
import PresentationPanel from './PresentationPanel.vue'
import WrapupAgentConfigDrawer from './WrapupAgentConfigDrawer.vue'
import RecipeCoverConfigDrawer from '@/views/AgentConfig/RecipeCoverConfigDrawer.vue'
import type { OrderDesignWorkspace } from '@/types/orderRecipeDesign'
import type {
  DraftLaunchReadiness,
  DraftNutritionReportEnvelope,
  LaunchReadinessBlocker,
  SeriesReleaseReadiness
} from '@/types/recipeDesigner'
import {
  buildLaunchCorePassedChecks,
  launchReadinessModeStatusLabel
} from '@/utils/recipeDesigner/launchReadiness'
import { resolveNutritionReportAction } from '@/utils/recipeDesigner/nutritionReport'

const props = defineProps<{
  modelValue: boolean
  draftId: string
  draftName?: string
  orderId?: string
  designId?: string
  seriesId?: string
  aftersaleId?: string
  slotStatus?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'published'): void
  (e: 'staged'): void
  (e: 'delivered'): void
  (e: 'name-updated', name: string): void
  (e: 'open-order-slot', payload: { draftId: string; designId: string }): void
  (e: 'go-to-order-workspace'): void
  (e: 'redelivered'): void
  (e: 'go-to-series-list'): void
  (e: 'open-series-release'): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})

const userStore = useUserStore()
const isAdmin = computed(() => userStore.userInfo?.role === 'ADMIN')

const nameDraft = ref('')
watch(
  () => props.draftName,
  (value) => {
    nameDraft.value = value ?? ''
  },
  { immediate: true }
)

const loading = ref(false)
const error = ref('')
const readiness = ref<DraftLaunchReadiness | null>(null)
const seriesReadiness = ref<SeriesReleaseReadiness | null>(null)
const seriesLoading = ref(false)
const seriesError = ref('')
const orderWorkspace = ref<OrderDesignWorkspace | null>(null)

const passedExpanded = ref(false)
const stepsDirty = ref(false)
const stepsSaving = ref(false)
const presentationDirty = ref(false)
const presentationSaving = ref(false)
const presentationState = reactive({
  hasCover: false,
  hasRationale: false
})

const publishing = ref(false)
const staging = ref(false)
const delivering = ref(false)
const redelivering = ref(false)
const autofilling = ref(false)
const creatingBlankSlot = ref(false)
const manualReviewNote = ref('')

type OrderWrapupField = 'name' | 'productionSteps' | 'designRationale' | 'coverImage'
const ALL_WRAPUP_FIELDS: OrderWrapupField[] = [
  'name',
  'coverImage',
  'designRationale',
  'productionSteps'
]
const regenerateDialogVisible = ref(false)
const regenerateFields = ref<OrderWrapupField[]>([...ALL_WRAPUP_FIELDS])

const reportDrawerVisible = ref(false)
const reportSnapshot = ref<DraftNutritionReportEnvelope | null>(null)
const reportLoading = ref(false)
const reportError = ref('')

// 管理员小齿轮配置抽屉状态
type WrapupConfigTarget = 'name' | 'rationale' | 'steps'
const agentConfigVisible = ref(false)
const coverConfigDrawerVisible = ref(false)
const agentConfigState = reactive<{
  target: WrapupConfigTarget
  promptPurpose: string
  providerPurpose: string
  title: string
}>({
  target: 'name',
  promptPurpose: 'RECIPE_NAMING_ORDER',
  providerPurpose: 'RECIPE_NAMING',
  title: '定制食谱命名配置'
})

const nameFieldBlockRef = ref<HTMLElement | null>(null)
const aiNameFieldRef = ref<InstanceType<typeof AiNameField> | null>(null)
const presentationPanelRef = ref<InstanceType<typeof PresentationPanel> | null>(null)
const stepsEditorRef = ref<InstanceType<typeof ProductionStepsEditor> | null>(null)
const reviewBoxRef = ref<HTMLElement | null>(null)
const reviewInputRef = ref<{ focus?: () => void } | null>(null)

let requestSeq = 0
let seriesRequestSeq = 0
let reportRequestSeq = 0

const isOrderMode = computed(
  () => String(readiness.value?.designMode ?? '').toUpperCase() === 'ORDER'
)
const isAftersaleRedelivery = computed(() => Boolean(props.aftersaleId))
const isSlotDelivered = computed(
  () => String(props.slotStatus ?? '').toUpperCase() === 'DELIVERED'
)
const anySaving = computed(() => presentationSaving.value || stepsSaving.value)

const drawerTitle = computed(() => {
  if (isAftersaleRedelivery.value) return '售后改稿 · 重新交付'
  return isOrderMode.value ? '收尾与交付' : '入仓检查'
})

const statusTagText = computed(() => {
  if (!readiness.value) return ''
  return launchReadinessModeStatusLabel(
    readiness.value.ready,
    readiness.value.designMode,
    readiness.value.blockers.length
  )
})

const displayOrderNo = computed(
  () => orderWorkspace.value?.orderId || props.orderId || ''
)

const orderQuantity = computed(() =>
  Math.max(1, Number(orderWorkspace.value?.quantity ?? 1))
)

const isSingleSlotOrder = computed(() => orderQuantity.value <= 1)

/** 除当前正在编辑的槽位外，本单已就绪且未过期的份数 */
const otherReadySlotsCount = computed(() => {
  const slots = orderWorkspace.value?.slots ?? []
  return slots.filter(
    (slot) =>
      slot.designId !== props.designId &&
      slot.status === 'READY' &&
      !slot.stale
  ).length
})

const projectedReadyCount = computed(() =>
  Math.min(orderQuantity.value, otherReadySlotsCount.value + 1)
)

const willCompleteOrderOnStage = computed(
  () => projectedReadyCount.value >= orderQuantity.value
)

const needsReviewNote = computed(() =>
  Boolean(
    readiness.value?.warnings.some((warning) => warning.code === 'REVIEW_REQUIRED')
  )
)

const isWrapupStale = computed(() =>
  Boolean(
    readiness.value?.warnings.some(
      (warning) => warning.code === 'WRAPUP_CONTENT_STALE'
    )
  )
)

function isPlaceholderOrderName(name: string): boolean {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return true
  if ([...trimmed].length > 12) return true
  if (/^未命名/.test(trimmed)) return true
  if (/定制\s*[·・]/.test(trimmed)) return true
  const dog = String(orderWorkspace.value?.dogName ?? '').trim()
  if (dog && trimmed.startsWith(`${dog}定制`)) return true
  return false
}

const hasMissingWrapup = computed(() => {
  if (!readiness.value || !isOrderMode.value) return false
  return (
    isPlaceholderOrderName(nameDraft.value) ||
    !presentationState.hasCover ||
    !presentationState.hasRationale ||
    readiness.value.summary.stepCount === 0
  )
})

const corePassedChecks = computed(() =>
  readiness.value ? buildLaunchCorePassedChecks(readiness.value) : []
)

const seriesCoverBadgeText = computed(() => {
  const badges = (seriesReadiness.value?.presentation.coverBadges ?? [])
    .map((badge) => String(badge ?? '').trim())
    .filter(Boolean)
  return badges.length > 0 ? badges.join(' · ') : '未设置'
})

const seriesTaxonomyReady = computed(
  () =>
    !(seriesReadiness.value?.blockers ?? []).some(
      (blocker) => blocker.code === 'TAXONOMY_REQUIRED'
    )
)

const missingManualReviewNote = computed(
  () => needsReviewNote.value && !manualReviewNote.value.trim()
)

const canSubmitOrderAction = computed(
  () =>
    Boolean(readiness.value?.ready) &&
    !missingManualReviewNote.value &&
    !anySaving.value &&
    !staging.value &&
    !delivering.value &&
    !redelivering.value &&
    isAdmin.value &&
    Boolean(props.orderId && props.designId)
)

const canPublishStage = computed(
  () =>
    Boolean(readiness.value?.ready) &&
    !missingManualReviewNote.value &&
    !anySaving.value &&
    !publishing.value &&
    isAdmin.value
)

const footerStatusTone = computed(() => {
  if (!readiness.value) return ''
  if (!readiness.value.ready) return 'is-error'
  if (missingManualReviewNote.value) return 'is-warning'
  return ''
})

const footerStatusText = computed(() => {
  if (!readiness.value) return ''
  if (isOrderMode.value && isSlotDelivered.value) {
    return '本份已交付给顾客；如需再改请从订单详情发起调整'
  }
  if (!readiness.value.ready) {
    return `还有 ${readiness.value.blockers.length} 项阻断未处理`
  }
  if (anySaving.value) {
    return '正在保存最新修改…'
  }
  if (missingManualReviewNote.value) {
    return '请先填写上方人工审核备注'
  }
  if (!isAdmin.value) {
    return '仅管理员可执行交付或入仓操作'
  }
  if (!isOrderMode.value) {
    return '入仓时自动生成最新正式营养报告'
  }
  if (isAftersaleRedelivery.value) {
    return '交付后顾客收到更新通知，售后自动结单'
  }
  if (isSingleSlotOrder.value) {
    return '交付时自动附带最新正式营养报告'
  }
  if (!willCompleteOrderOnStage.value) {
    return `共 ${orderQuantity.value} 份，就绪后继续完成其余份数`
  }
  return `全部 ${orderQuantity.value} 份齐套，可直接整单交付`
})

function blockerJumpLabel(blocker: LaunchReadinessBlocker): string {
  if (blocker.field === 'name') return '去改名 →'
  if (blocker.field === 'coverImageUrl') return '去补图 →'
  if (blocker.field === 'productionStepsJson') return '去补步骤 →'
  if (blocker.field === 'designRationale') return '去补充 →'
  return '回编辑器处理 ↗'
}

function handleBlockerJump(blocker: LaunchReadinessBlocker): void {
  if (blocker.field === 'name') {
    nameFieldBlockRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const input = nameFieldBlockRef.value?.querySelector('input')
    setTimeout(() => input?.focus(), 220)
    return
  }
  if (blocker.field === 'coverImageUrl') {
    presentationPanelRef.value?.focusField?.('cover')
    return
  }
  if (blocker.field === 'designRationale') {
    presentationPanelRef.value?.focusField?.('rationale')
    return
  }
  if (blocker.field === 'productionStepsJson') {
    stepsEditorRef.value?.focusInput?.()
    return
  }
  visible.value = false
  ElMessage.info(`已返回编辑器：${blocker.message}`)
}

function openWrapupAgentConfig(target: WrapupConfigTarget): void {
  agentConfigState.target = target
  if (target === 'name') {
    agentConfigState.promptPurpose = isOrderMode.value
      ? 'RECIPE_NAMING_ORDER'
      : 'RECIPE_NAMING_CATALOG'
    agentConfigState.providerPurpose = 'RECIPE_NAMING'
    agentConfigState.title = isOrderMode.value
      ? '定制食谱命名配置'
      : '产品线食谱命名配置'
  } else if (target === 'rationale') {
    agentConfigState.promptPurpose = 'RECIPE_DESIGN_RATIONALE'
    agentConfigState.providerPurpose = 'RECIPE_DESIGN_RATIONALE'
    agentConfigState.title = '定制食谱设计思路配置'
  } else {
    agentConfigState.promptPurpose = 'RECIPE_PRODUCTION_STEPS'
    agentConfigState.providerPurpose = 'RECIPE_PRODUCTION_STEPS'
    agentConfigState.title = '食谱制作步骤配置'
  }
  agentConfigVisible.value = true
}

function handleAgentConfigSavedAndRegenerate(): void {
  if (agentConfigState.target === 'name') {
    aiNameFieldRef.value?.triggerGenerate?.()
  } else if (agentConfigState.target === 'rationale') {
    void presentationPanelRef.value?.triggerGenerateRationale?.()
  } else {
    void stepsEditorRef.value?.triggerGenerate?.()
  }
}

function handleCoverConfigSavedAndRegenerate(): void {
  presentationPanelRef.value?.triggerGenerateCover?.()
}

function handleNameSaved(name: string): void {
  nameDraft.value = name
  emit('name-updated', name)
  void loadReadiness()
}

function handlePresentationStateChange(state: {
  hasCover: boolean
  hasRationale: boolean
}): void {
  presentationState.hasCover = state.hasCover
  presentationState.hasRationale = state.hasRationale
}

async function handleStepsSaved(): Promise<void> {
  stepsDirty.value = false
  await loadReadiness()
}

async function handlePresentationSaved(): Promise<void> {
  presentationDirty.value = false
  await loadReadiness()
}

async function loadReadiness(): Promise<void> {
  if (!props.draftId) {
    readiness.value = null
    error.value = '缺少草稿 id，无法执行核对'
    return
  }

  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    const result = await recipeDesignerApi.getDraftLaunchReadiness(props.draftId)
    if (seq !== requestSeq) return
    readiness.value = result
  } catch {
    if (seq !== requestSeq) return
    readiness.value = null
    error.value = '核对加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}

async function loadSeriesReadiness(): Promise<void> {
  if (!props.seriesId || props.orderId) {
    seriesReadiness.value = null
    seriesLoading.value = false
    seriesError.value = ''
    return
  }

  const seq = ++seriesRequestSeq
  seriesLoading.value = true
  seriesError.value = ''
  try {
    const result = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
    if (seq !== seriesRequestSeq) return
    seriesReadiness.value = result
  } catch {
    if (seq !== seriesRequestSeq) return
    seriesReadiness.value = null
    seriesError.value = '系列资料加载失败，请稍后重试'
  } finally {
    if (seq === seriesRequestSeq) {
      seriesLoading.value = false
    }
  }
}

async function loadOrderWorkspaceInDrawer(): Promise<void> {
  if (!props.orderId) {
    orderWorkspace.value = null
    return
  }
  try {
    orderWorkspace.value = await orderRecipeDesignApi.getWorkspace(props.orderId)
  } catch {
    orderWorkspace.value = null
  }
}

/**
 * 查看营养报告：若尚未生成或已过期，直接实时生成最新一版并展示，
 * 不让用户操心“生成 / 过期 / 重生成”状态。
 */
async function openNutritionReport(): Promise<void> {
  if (!props.draftId || !readiness.value) return

  const action = resolveNutritionReportAction(readiness.value.summary)
  const needsGenerate = action.kind !== 'view'
  const seq = ++reportRequestSeq

  reportSnapshot.value = null
  reportError.value = ''
  reportLoading.value = true
  reportDrawerVisible.value = true

  try {
    let snapshot = needsGenerate
      ? await recipeDesignerApi.generateDraftNutritionReport(props.draftId)
      : await recipeDesignerApi.getDraftNutritionReport(props.draftId)
    let regenerated = needsGenerate
    if (
      !needsGenerate &&
      snapshot?.report &&
      !Array.isArray(snapshot.report.clinicalAdjustments)
    ) {
      snapshot = await recipeDesignerApi.generateDraftNutritionReport(props.draftId)
      regenerated = true
    }
    if (seq !== reportRequestSeq) return
    reportSnapshot.value = snapshot
    if (regenerated) {
      void loadReadiness()
    }
  } catch {
    if (seq !== reportRequestSeq) return
    reportError.value = '营养报告加载失败，请稍后重试'
  } finally {
    if (seq === reportRequestSeq) {
      reportLoading.value = false
    }
  }
}

async function retryNutritionReport(): Promise<void> {
  await openNutritionReport()
}

async function flushPendingWrapupEdits(): Promise<boolean> {
  if (presentationDirty.value) {
    const ok = await presentationPanelRef.value?.save?.()
    if (ok === false || presentationDirty.value) return false
  }
  if (stepsDirty.value) {
    const ok = await stepsEditorRef.value?.save?.()
    if (ok === false || stepsDirty.value) return false
  }
  return true
}

function ensureInlineReviewNote(): string | undefined | null {
  if (!needsReviewNote.value) return undefined
  const note = manualReviewNote.value.trim()
  if (!note) {
    ElMessage.warning('请先填写人工审核备注')
    reviewBoxRef.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => reviewInputRef.value?.focus?.(), 200)
    return null
  }
  return note
}

async function runOrderWrapup(options: {
  overwrite: boolean
  fields: OrderWrapupField[]
}): Promise<boolean> {
  if (!props.draftId || autofilling.value) return false
  autofilling.value = true
  try {
    const result = await recipeDesignerApi.autofillOrderWrapup(props.draftId, {
      overwrite: options.overwrite,
      fields: options.fields
    })
    if (result.name) {
      nameDraft.value = result.name
      if (result.filledFields.includes('name')) {
        emit('name-updated', result.name)
      }
    }
    await Promise.all([
      presentationPanelRef.value?.reload?.(),
      stepsEditorRef.value?.reload?.(),
      loadReadiness()
    ])
    const labels: Record<string, string> = {
      name: '食谱名称',
      productionSteps: '制作步骤',
      designRationale: '设计思路',
      coverImage: 'AI 封面图'
    }
    if (result.filledFields.length > 0) {
      ElMessage.success(
        `${options.overwrite ? '已重新生成' : '已一键生成'}：${result.filledFields
          .map((f) => labels[f] ?? f)
          .join('、')}`
      )
    } else if (result.errors.length === 0) {
      ElMessage.info('收尾内容均已齐备，如需刷新请点「按最新配方重新生成」')
    }
    if (result.errors.length > 0) {
      ElMessage.warning(
        result.errors
          .map((e) => `${labels[e.field] ?? e.field}：${e.message}`)
          .join('；')
      )
    }
    return true
  } catch {
    return false
  } finally {
    autofilling.value = false
  }
}

async function handleAutofillWrapup(): Promise<void> {
  await runOrderWrapup({
    overwrite: false,
    fields: [...ALL_WRAPUP_FIELDS]
  })
}

function openRegenerateDialog(): void {
  regenerateFields.value = [...ALL_WRAPUP_FIELDS]
  regenerateDialogVisible.value = true
}

async function confirmRegenerateWrapup(): Promise<void> {
  if (regenerateFields.value.length === 0) return
  const ok = await runOrderWrapup({
    overwrite: true,
    fields: [...regenerateFields.value]
  })
  if (ok) {
    regenerateDialogVisible.value = false
  }
}

async function createBlankOrderSlotInDrawer(): Promise<void> {
  if (!props.orderId || creatingBlankSlot.value) return
  creatingBlankSlot.value = true
  try {
    const created = await orderRecipeDesignApi.createBlank(props.orderId)
    ElMessage.success('已新增空白草稿，正在打开')
    emit('update:modelValue', false)
    emit('open-order-slot', {
      draftId: created.draftId,
      designId: (created as { designId?: string }).designId ?? ''
    })
  } catch {
    // 拦截器提示
  } finally {
    creatingBlankSlot.value = false
  }
}

function goToOrderWorkspaceFromDrawer(): void {
  if (!props.orderId) return
  emit('update:modelValue', false)
  emit('go-to-order-workspace')
}

async function stageOrder(): Promise<void> {
  if (!readiness.value || !isOrderMode.value) return
  if (!props.orderId || !props.designId) return
  const reviewNote = ensureInlineReviewNote()
  if (reviewNote === null) return

  const flushed = await flushPendingWrapupEdits()
  if (!flushed) {
    ElMessage.warning('请先等待当前修改保存完成再继续')
    return
  }

  const displayName = nameDraft.value || props.draftName || '当前设计'
  try {
    await ElMessageBox.confirm(
      `确认将「${displayName}」标记为本单就绪吗？标记后顾客暂不可见，本单全部就绪后可统一交付。`,
      '标记本份就绪',
      { type: 'info', confirmButtonText: '确认就绪', cancelButtonText: '取消' }
    )
  } catch {
    return
  }

  staging.value = true
  try {
    await orderRecipeDesignApi.markReady(props.orderId, props.designId, reviewNote)
    ElMessage.success('已标记本份就绪')
    emit('staged')
  } catch {
    // 拦截器提示
  } finally {
    staging.value = false
  }
}

async function stageAndDeliverOrder(): Promise<void> {
  if (!readiness.value || !isOrderMode.value) return
  if (!props.orderId || !props.designId) return
  const reviewNote = ensureInlineReviewNote()
  if (reviewNote === null) return

  delivering.value = true
  try {
    const flushed = await flushPendingWrapupEdits()
    if (!flushed) {
      ElMessage.warning('请先等待当前修改保存完成再交付')
      return
    }

    const displayName = nameDraft.value || props.draftName || '当前设计'
    const confirmMessage = isSingleSlotOrder.value
      ? `确认将「${displayName}」直接交付给顾客吗？系统将自动附带最新正式营养报告。`
      : `确认将「${displayName}」入仓并整单交付（共 ${orderQuantity.value} 份）给顾客吗？`

    try {
      await ElMessageBox.confirm(confirmMessage, '确认并交付给顾客', {
        type: 'warning',
        confirmButtonText: '确认交付',
        cancelButtonText: '取消'
      })
    } catch {
      return
    }

    const res = await recipeDesignerApi.stageAndDeliverOrderDesign(
      props.orderId,
      props.designId,
      { reviewNote, deliver: true }
    )
    if (res.delivered) {
      ElMessage.success('已确认并交付给顾客')
      emit('delivered')
    } else {
      ElMessage.success(res.message || '已标记本份就绪，待其余份数齐备后整单交付')
      await loadOrderWorkspaceInDrawer()
      emit('staged')
    }
  } catch {
    // 拦截器提示
  } finally {
    delivering.value = false
  }
}

async function redeliverToCustomer(): Promise<void> {
  if (!props.aftersaleId || !readiness.value || !isOrderMode.value) return
  if (!props.orderId || !props.designId) return
  const reviewNote = ensureInlineReviewNote()
  if (reviewNote === null) return

  const flushed = await flushPendingWrapupEdits()
  if (!flushed) {
    ElMessage.warning('请先等待当前修改保存完成再交付')
    return
  }

  const displayName = nameDraft.value || props.draftName || '当前设计'
  try {
    await ElMessageBox.confirm(
      `确认将「${displayName}」重新交付给顾客吗？顾客会收到新的交付通知，对应售后将自动完成。`,
      '重新交付并完成售后',
      { type: 'warning', confirmButtonText: '确认交付', cancelButtonText: '取消' }
    )
  } catch {
    return
  }

  redelivering.value = true
  try {
    await orderRecipeDesignApi.markReady(props.orderId, props.designId, reviewNote)
    const result = await customRecipeApi.redeliverAftersaleRevision(props.aftersaleId)
    if (result.resolved) {
      ElMessage.success(`已重新交付给顾客（第 ${result.version} 版），售后已完成`)
    } else {
      ElMessage.warning(
        '已交付给顾客，但售后单未自动结单，请到「售后与退款 → 售后待办」点「处理完成」'
      )
    }
    await loadReadiness()
    emit('redelivered')
  } catch {
    // 拦截器提示
  } finally {
    redelivering.value = false
  }
}

async function publishStageToWarehouse(): Promise<void> {
  if (!readiness.value || isOrderMode.value) return
  if (!readiness.value.ready) {
    ElMessage.warning('还有阻断项未处理，暂时不能入仓')
    return
  }
  if (!isAdmin.value) {
    ElMessage.warning('仅管理员可以保存到系列仓库')
    return
  }
  const name = String(props.draftName ?? '').trim()
  if (!name) {
    ElMessage.warning('请先填写系列名称')
    return
  }
  const reviewNote = ensureInlineReviewNote()
  if (reviewNote === null) return

  const flushed = await flushPendingWrapupEdits()
  if (!flushed) {
    ElMessage.warning('请先等待制作步骤保存完成再入仓')
    return
  }

  try {
    await ElMessageBox.confirm(
      '确认把当前生命阶段保存到系列仓库？保存后不会直接上橱窗，需等系列齐套后统一发布。',
      '保存到系列仓库',
      { type: 'info', confirmButtonText: '确认入仓', cancelButtonText: '取消' }
    )
  } catch {
    return
  }

  publishing.value = true
  try {
    await recipeDesignerApi.publishDraft(props.draftId, { name, reviewNote })
    ElMessage.success('已保存到系列仓库，等待系列齐套')
    emit('published')
  } catch {
    // 拦截器提示
  } finally {
    publishing.value = false
  }
}

async function handleBeforeClose(done: () => void): Promise<void> {
  // 自动兜底把尚未落盘的微调保存掉，避免关闭弹窗丢失文字
  if (presentationDirty.value || stepsDirty.value) {
    await flushPendingWrapupEdits()
  }
  done()
}

watch(
  () => [props.modelValue, props.draftId, props.seriesId, props.orderId] as const,
  ([open, draftId]) => {
    if (!open) {
      requestSeq += 1
      seriesRequestSeq += 1
      reportRequestSeq += 1
      loading.value = false
      seriesLoading.value = false
      seriesReadiness.value = null
      seriesError.value = ''
      stepsDirty.value = false
      stepsSaving.value = false
      presentationDirty.value = false
      presentationSaving.value = false
      passedExpanded.value = false
      reportDrawerVisible.value = false
      reportLoading.value = false
      reportSnapshot.value = null
      reportError.value = ''
      return
    }
    readiness.value = null
    seriesReadiness.value = null
    error.value = ''
    seriesError.value = ''
    seriesLoading.value = false
    stepsDirty.value = false
    stepsSaving.value = false
    presentationDirty.value = false
    presentationSaving.value = false
    passedExpanded.value = false
    reportSnapshot.value = null
    reportError.value = ''
    manualReviewNote.value = ''
    orderWorkspace.value = null
    if (!draftId) {
      error.value = '缺少草稿 id，无法执行核对'
      return
    }
    void loadReadiness()
    void loadSeriesReadiness()
    void loadOrderWorkspaceInDrawer()
  },
  { immediate: true }
)
</script>

<style scoped>
.lr-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.lr-header__left,
.lr-header__right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lr-header__title {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.lr-save-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: #909399;
}

.lr-save-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #67c23a;
}

.lr-save-state.is-saving .lr-save-dot {
  background: #e6a23c;
}

.lr-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.lr-context {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid #ebeef5;
  background: #f8f9fb;
  font-size: 12.5px;
}

.lr-context__info,
.lr-context__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.lr-context__strong {
  font-weight: 600;
  color: #303133;
}

.lr-context__sep,
.lr-context__muted {
  color: #909399;
}

.lr-skeleton {
  padding: 8px 0;
}

.lr-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.lr-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.lr-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid #ebeef5;
  border-radius: 10px;
  background: #fff;
}

.lr-card--wrapup {
  gap: 16px;
}

.lr-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.lr-card__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.lr-card__meta {
  font-size: 12px;
  color: #909399;
}

.lr-issues {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lr-issue {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
}

.lr-issue--blocker {
  border: 1px solid #fde2e2;
  background: #fef0f0;
  color: #303133;
}

.lr-issue--blocker .lr-issue__icon {
  color: #f56c6c;
}

.lr-issue--warning {
  border: 1px solid #faecd8;
  background: #fdf6ec;
  color: #303133;
}

.lr-issue--warning .lr-issue__icon {
  color: #e6a23c;
}

.lr-issue__main {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
}

.lr-issue__icon {
  flex-shrink: 0;
  margin-top: 3px;
}

.lr-issue__jump {
  flex-shrink: 0;
  font-weight: 600;
}

.lr-passed-box {
  border: 1px solid #e1f3d8;
  border-radius: 8px;
  background: #f0f9eb;
  overflow: hidden;
}

.lr-passed-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border: none;
  background: transparent;
  cursor: pointer;
  font-size: 12.5px;
}

.lr-passed-toggle__left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  color: #529b2e;
}

.lr-passed-toggle__right {
  color: #909399;
  font-size: 12px;
}

.lr-passed-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 14px;
  padding: 8px 12px 10px;
  border-top: 1px solid #e1f3d8;
  background: #fff;
}

.lr-passed-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: #606266;
}

.is-success {
  color: #67c23a;
}

.is-danger {
  color: #f56c6c;
}

.lr-series-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.lr-series-cell {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #ebeef5;
  background: #fafafa;
}

.lr-series-cell__k {
  font-size: 12px;
  color: #909399;
}

.lr-series-cell__v {
  margin-top: 4px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lr-ai-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid #d9ecff;
  background: #f4f9ff;
}

.lr-ai-bar__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.lr-ai-bar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lr-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lr-field__label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.lr-field__label .is-required,
.lr-review-box__label .is-required {
  color: #f56c6c;
}

.lr-footer {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  text-align: left;
}

.lr-review-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid #f3d19e;
  background: #fdf6ec;
}

.lr-review-box__label {
  font-size: 12.5px;
  font-weight: 600;
  color: #b88230;
}

.lr-footer__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.lr-footer__status {
  font-size: 12.5px;
  color: #909399;
}

.lr-footer__status.is-error {
  color: #f56c6c;
  font-weight: 500;
}

.lr-footer__status.is-warning {
  color: #e6a23c;
  font-weight: 500;
}

.lr-footer__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.wrapup-regen-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wrapup-regen-tip {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #606266;
}

.wrapup-regen-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wrapup-regen-item {
  height: auto;
  margin-right: 0;
  align-items: flex-start;
}

.wrapup-regen-item :deep(.el-checkbox__label) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  white-space: normal;
  line-height: 1.45;
}

.wrapup-regen-item__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.wrapup-regen-item__desc {
  font-size: 12px;
  color: #909399;
}
</style>
