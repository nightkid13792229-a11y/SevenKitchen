<template>
  <div class="proposals-workbench">
    <div class="workbench-header">
      <div>
        <h2>原料审核工作台</h2>
        <p class="workbench-subtitle">
          统一审核外部助手、后台录入与健康巡检提交的新增 / 修改提案，确认体检与影响面后正式落库。
        </p>
      </div>
      <div class="header-actions">
        <el-button @click="goBackToIngredients">返回原料库</el-button>
        <el-button :loading="listLoading" @click="loadList()">刷新队列</el-button>
        <el-button type="primary" @click="openCreateProposalDialog">
          新建新增提案
        </el-button>
      </div>
    </div>

    <div class="workbench-body">
      <!-- 左侧队列 -->
      <div class="queue-panel">
        <div class="queue-filters">
          <el-input
            v-model="filters.keyword"
            placeholder="搜索提案标题或批次"
            clearable
            size="small"
            @input="debouncedLoadList"
          />
          <div class="filter-grid">
            <el-select
              v-model="filters.status"
              placeholder="状态"
              clearable
              size="small"
              @change="loadList(1)"
            >
              <el-option label="待审核" value="PENDING_REVIEW" />
              <el-option label="草稿" value="DRAFT" />
              <el-option label="已通过" value="APPROVED" />
              <el-option label="已退回" value="REJECTED" />
              <el-option label="已作废" value="DISCARDED" />
            </el-select>
            <el-select
              v-model="filters.ingredientType"
              placeholder="类型"
              clearable
              size="small"
              @change="loadList(1)"
            >
              <el-option label="食材" value="FOOD" />
              <el-option label="补剂" value="SUPPLEMENT" />
              <el-option label="包材" value="PACKAGING" />
            </el-select>
            <el-select
              v-model="filters.action"
              placeholder="动作"
              clearable
              size="small"
              @change="loadList(1)"
            >
              <el-option label="新增" value="CREATE" />
              <el-option label="修改" value="UPDATE" />
            </el-select>
            <el-select
              v-model="filters.source"
              placeholder="来源"
              clearable
              size="small"
              @change="loadList(1)"
            >
              <el-option label="外部助手" value="EXTERNAL_AGENT" />
              <el-option label="后台录入" value="WEB_ADMIN" />
              <el-option label="健康巡检" value="HEALTH_AUDIT" />
            </el-select>
          </div>
          <el-select
            v-if="batchOptions.length || filters.batchKey"
            v-model="filters.batchKey"
            placeholder="按批次筛选"
            clearable
            size="small"
            style="width: 100%"
            @change="loadList(1)"
          >
            <el-option
              v-for="b in batchOptions"
              :key="b.key"
              :label="b.label"
              :value="b.key"
            />
          </el-select>
          <div class="queue-stats">
            <span>共 {{ total }} 条（待审核 {{ pendingCount }} 条）</span>
            <el-button
              v-if="filters.targetIngredientId"
              link
              type="primary"
              size="small"
              @click="clearTargetIngredientFilter"
            >
              清除原料筛选
            </el-button>
          </div>
        </div>

        <!-- 批量通过操作栏 -->
        <div v-if="selectedPendingIds.length > 0" class="batch-bar">
          <span class="batch-count">已选 {{ selectedPendingIds.length }} 条</span>
          <el-tooltip :disabled="isAdmin" content="需管理员审批" placement="top">
            <span>
              <el-button
                type="success"
                size="small"
                :disabled="!isAdmin"
                :loading="batchApproving"
                @click="handleBatchApprove"
              >
                安全批量通过（已选 {{ selectedPendingIds.length }} 条）
              </el-button>
            </span>
          </el-tooltip>
        </div>

        <div v-loading="listLoading" class="queue-list">
          <el-empty v-if="items.length === 0 && !listLoading" description="暂无符合条件的提案" :image-size="64" />
          <div
            v-for="item in items"
            :key="item.id"
            class="queue-card"
            :class="{ 'is-active': item.id === selectedId }"
            @click="selectProposal(item.id)"
          >
            <div class="queue-card-top">
              <div class="queue-card-tags">
                <el-checkbox
                  v-if="item.status === 'PENDING_REVIEW'"
                  :model-value="selectedPendingIds.includes(item.id)"
                  @click.stop
                  @change="(checked: unknown) => toggleSelectPending(item.id, Boolean(checked))"
                />
                <el-tag :type="PROPOSAL_STATUS_TAG_TYPES[item.status]" size="small">
                  {{ PROPOSAL_STATUS_LABELS[item.status] }}
                </el-tag>
                <el-tag size="small" effect="plain">
                  {{ PROPOSAL_ACTION_LABELS[item.action] }}
                </el-tag>
                <el-tag :type="PROPOSAL_TYPE_TAG_TYPES[item.ingredientType]" size="small" effect="plain">
                  {{ PROPOSAL_TYPE_LABELS[item.ingredientType] }}
                </el-tag>
              </div>
              <span class="queue-time">{{ formatProposalTime(item.updatedAt) }}</span>
            </div>
            <div class="queue-card-title">{{ item.title }}</div>
            <div class="queue-card-foot">
              <span>{{ PROPOSAL_SOURCE_LABELS[item.source] }}</span>
              <span v-if="item.batchTitle || item.batchKey" class="queue-batch">
                {{ item.batchTitle || item.batchKey }}
              </span>
            </div>
          </div>
        </div>

        <div v-if="total > pageSize" class="queue-pagination">
          <el-pagination
            small
            background
            layout="prev, pager, next"
            :total="total"
            :page-size="pageSize"
            :current-page="page"
            @current-change="(p: number) => loadList(p)"
          />
        </div>
      </div>

      <!-- 右侧详情与审核区 -->
      <div class="detail-panel">
        <ProposalDetailPane
          :detail="selectedDetail"
          :loading="detailLoading"
          :action-busy="actionBusy"
          :refreshing-preview="refreshingPreview"
          :reverifying="reverifying"
          :user-role="userRole"
          :current-user-id="currentUserId"
          @approve="handleApprove"
          @reject="handleReject"
          @submit="handleSubmit"
          @discard="handleDiscard"
          @reverify="handleReverify"
          @refresh-preview="handleRefreshPreview"
          @saved-edit="handleSavedEdit"
        />
      </div>
    </div>

    <ProposalCreateDialog
      v-model="createDialogVisible"
      :copy-from-id="dialogCopyFromId"
      :fix-ingredient-id="dialogFixIngredientId"
      :fix-issue-codes="dialogFixIssueCodes"
      @created="handleProposalCreated"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  ingredientProposalApi,
  type ApproveProposalOptions,
  type IngredientProposalDetail,
  type IngredientProposalRecord,
} from '@/api/ingredientProposals'
import { useUserStore } from '@/store/user'
import { toastApiError, isUserCancel } from '@/utils/apiError'
import ProposalCreateDialog from './components/ProposalCreateDialog.vue'
import ProposalDetailPane from './components/ProposalDetailPane.vue'
import {
  PROPOSAL_ACTION_LABELS,
  PROPOSAL_SOURCE_LABELS,
  PROPOSAL_STATUS_LABELS,
  PROPOSAL_STATUS_TAG_TYPES,
  PROPOSAL_TYPE_LABELS,
  PROPOSAL_TYPE_TAG_TYPES,
  formatProposalTime,
  isAdminRole,
} from './components/proposalDisplayHelpers'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const userRole = computed(() => String(userStore.userInfo?.role || ''))
const currentUserId = computed(() =>
  String(userStore.userInfo?.userId || userStore.userInfo?.id || ''),
)
const isAdmin = computed(() => isAdminRole(userRole.value))

const listLoading = ref(false)
const detailLoading = ref(false)
const actionBusy = ref(false)
const refreshingPreview = ref(false)
const reverifying = ref(false)
const batchApproving = ref(false)

const items = ref<IngredientProposalRecord[]>([])
const total = ref(0)
const pendingCount = ref(0)
const page = ref(1)
const pageSize = ref(30)
const selectedId = ref('')
const selectedDetail = ref<IngredientProposalDetail | null>(null)
const selectedPendingIds = ref<string[]>([])

const createDialogVisible = ref(false)
const dialogCopyFromId = ref<string | null>(null)
const dialogFixIngredientId = ref<string | null>(null)
const dialogFixIssueCodes = ref<string[]>([])

const filters = reactive({
  status: 'PENDING_REVIEW',
  ingredientType: '',
  action: '',
  source: '',
  batchKey: '',
  targetIngredientId: '',
  keyword: '',
})

const batchOptions = computed(() => {
  const map = new Map<string, string>()
  for (const item of items.value) {
    if (item.batchKey && !map.has(item.batchKey)) {
      map.set(item.batchKey, item.batchTitle || item.batchKey)
    }
  }
  if (filters.batchKey && !map.has(filters.batchKey)) {
    map.set(filters.batchKey, filters.batchKey)
  }
  return [...map.entries()].map(([key, label]) => ({ key, label }))
})

let searchTimer: ReturnType<typeof setTimeout> | undefined
function debouncedLoadList() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void loadList(1)
  }, 250)
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

function notifyBadgeRefresh() {
  window.dispatchEvent(new Event('ingredient-proposals-updated'))
}

function toggleSelectPending(id: string, checked: boolean) {
  const next = new Set(selectedPendingIds.value)
  if (checked) next.add(id)
  else next.delete(id)
  selectedPendingIds.value = [...next]
}

let listRequestSeq = 0
let detailRequestSeq = 0
let suppressNextQueryWatch = false

async function loadList(nextPage = page.value, preferredId?: string) {
  page.value = nextPage
  const reqSeq = ++listRequestSeq
  listLoading.value = true
  try {
    const res = await ingredientProposalApi.list({
      status: filters.status || undefined,
      ingredientType: filters.ingredientType || undefined,
      action: filters.action || undefined,
      source: filters.source || undefined,
      batchKey: filters.batchKey || undefined,
      targetIngredientId: filters.targetIngredientId || undefined,
      keyword: filters.keyword.trim() || undefined,
      page: page.value,
      pageSize: pageSize.value,
    })
    if (reqSeq !== listRequestSeq) return

    items.value = res.items || []
    total.value = res.total || 0
    pendingCount.value = res.pendingCount || 0

    // 当前页被清空但总数仍 > 0 时回退一页
    if (items.value.length === 0 && total.value > 0 && page.value > 1) {
      await loadList(page.value - 1, preferredId)
      return
    }

    // 清理已不在当前页的勾选项
    const pendingSet = new Set(
      items.value.filter((i) => i.status === 'PENDING_REVIEW').map((i) => i.id),
    )
    selectedPendingIds.value = selectedPendingIds.value.filter((id) => pendingSet.has(id))

    const targetId = preferredId || selectedId.value
    if (targetId && items.value.some((i) => i.id === targetId)) {
      await selectProposal(targetId)
    } else if (preferredId) {
      await selectProposal(preferredId)
    } else if (items.value.length > 0 && items.value[0]) {
      await selectProposal(items.value[0].id)
    } else {
      selectedId.value = ''
      selectedDetail.value = null
    }
  } catch (error) {
    if (reqSeq !== listRequestSeq) return
    toastApiError(error, '加载提案队列失败', (msg) => ElMessage.error(msg))
  } finally {
    if (reqSeq === listRequestSeq) {
      listLoading.value = false
    }
  }
}

async function selectProposal(id: string) {
  if (!id) return
  const reqSeq = ++detailRequestSeq
  selectedId.value = id
  detailLoading.value = true
  try {
    const detail = await ingredientProposalApi.getById(id)
    if (reqSeq !== detailRequestSeq || selectedId.value !== id) return
    selectedDetail.value = detail
  } catch (error) {
    if (reqSeq !== detailRequestSeq) return
    toastApiError(error, '加载提案详情失败', (msg) => ElMessage.error(msg))
  } finally {
    if (reqSeq === detailRequestSeq) {
      detailLoading.value = false
    }
  }
}

async function handleApprove(options: ApproveProposalOptions) {
  if (!selectedDetail.value) return
  const currentId = selectedDetail.value.id
  const currentIdx = items.value.findIndex((i) => i.id === currentId)
  const nextPending =
    items.value.find(
      (i, idx) => idx > currentIdx && i.id !== currentId && i.status === 'PENDING_REVIEW',
    ) ||
    items.value.find((i) => i.id !== currentId && i.status === 'PENDING_REVIEW') ||
    null

  actionBusy.value = true
  try {
    const res = await ingredientProposalApi.approve(currentId, options)
    notifyBadgeRefresh()
    ElMessage.success(
      res.resultSummary?.verification?.ok
        ? '已审核通过并落库，全链路回查通过'
        : '已审核通过并落库，部分回查项有提醒',
    )
    await loadList(page.value, nextPending?.id)
  } catch (error) {
    toastApiError(error, '审核通过失败', (msg) => ElMessage.error(msg))
    await selectProposal(currentId)
  } finally {
    actionBusy.value = false
  }
}

async function handleBatchApprove() {
  if (!selectedPendingIds.value.length) return
  try {
    await ElMessageBox.confirm(
      `系统将仅对「0 阻断 / 0 提醒 / 0 食谱影响且无并发冲突」的提案执行批量通过，其余会自动跳过并说明原因。确认继续处理选中的 ${selectedPendingIds.value.length} 条吗？`,
      '安全批量通过',
      { type: 'warning', confirmButtonText: '开始批量通过', cancelButtonText: '取消' },
    )
  } catch (err) {
    if (isUserCancel(err)) return
  }

  batchApproving.value = true
  try {
    const res = await ingredientProposalApi.batchApprove(selectedPendingIds.value)
    notifyBadgeRefresh()
    selectedPendingIds.value = []
    if (res.skipped.length === 0) {
      ElMessage.success(`批量通过成功：共 ${res.approved.length} 条`)
    } else {
      const skippedText = res.skipped
        .slice(0, 10)
        .map((s) => `· ${s.id.slice(0, 8)}：${s.reason}`)
        .join('\n')
      await ElMessageBox.alert(
        `已通过 ${res.approved.length} 条，跳过 ${res.skipped.length} 条：\n${skippedText}`,
        '批量审核结果',
        { confirmButtonText: '知道了' },
      )
    }
    await loadList(1)
  } catch (error) {
    toastApiError(error, '批量审核失败', (msg) => ElMessage.error(msg))
  } finally {
    batchApproving.value = false
  }
}

async function handleReject() {
  if (!selectedDetail.value) return
  let reviewNote = ''
  try {
    const res = await ElMessageBox.prompt('请填写退回原因（必填）', '退回修改', {
      confirmButtonText: '确认退回',
      cancelButtonText: '取消',
      inputPlaceholder: '说明需要修改或补充的内容',
      inputValidator: (val: string) =>
        val && val.trim().length > 0 ? true : '退回原因不能为空',
    })
    reviewNote = res.value.trim()
  } catch (err) {
    if (isUserCancel(err)) return
    return
  }

  actionBusy.value = true
  try {
    await ingredientProposalApi.reject(selectedDetail.value.id, reviewNote)
    notifyBadgeRefresh()
    ElMessage.success('已退回修改')
    await loadList(page.value)
  } catch (error) {
    toastApiError(error, '退回失败', (msg) => ElMessage.error(msg))
  } finally {
    actionBusy.value = false
  }
}

async function handleSubmit() {
  if (!selectedDetail.value) return
  actionBusy.value = true
  try {
    await ingredientProposalApi.submit(selectedDetail.value.id)
    notifyBadgeRefresh()
    ElMessage.success('已提交进入待审核')
    await loadList(page.value, selectedDetail.value.id)
  } catch (error) {
    toastApiError(error, '提交失败', (msg) => ElMessage.error(msg))
  } finally {
    actionBusy.value = false
  }
}

async function handleDiscard() {
  if (!selectedDetail.value) return
  try {
    await ElMessageBox.confirm('确定要作废这条提案吗？作废后不可再审核。', '作废确认', {
      type: 'warning',
      confirmButtonText: '确认作废',
      cancelButtonText: '取消',
    })
  } catch (err) {
    if (isUserCancel(err)) return
    return
  }

  actionBusy.value = true
  try {
    await ingredientProposalApi.discard(selectedDetail.value.id)
    notifyBadgeRefresh()
    ElMessage.success('提案已作废')
    await loadList(page.value)
  } catch (error) {
    toastApiError(error, '作废失败', (msg) => ElMessage.error(msg))
  } finally {
    actionBusy.value = false
  }
}

async function handleReverify() {
  if (!selectedDetail.value) return
  reverifying.value = true
  try {
    const updated = await ingredientProposalApi.reverify(selectedDetail.value.id)
    if (selectedDetail.value && selectedDetail.value.id === updated.id) {
      selectedDetail.value = {
        ...selectedDetail.value,
        resultSummary: updated.resultSummary,
        updatedAt: updated.updatedAt,
      }
    }
    ElMessage.success('已完成重新回查')
  } catch (error) {
    toastApiError(error, '重新回查失败', (msg) => ElMessage.error(msg))
  } finally {
    reverifying.value = false
  }
}

async function handleRefreshPreview(options?: ApproveProposalOptions) {
  if (!selectedDetail.value) return
  const targetId = selectedDetail.value.id
  refreshingPreview.value = true
  try {
    const preview = await ingredientProposalApi.preview(targetId, options)
    if (selectedDetail.value?.id === targetId) {
      selectedDetail.value = { ...selectedDetail.value, preview }
    }
    ElMessage.success('体检已刷新')
  } catch (error) {
    toastApiError(error, '刷新体检失败', (msg) => ElMessage.error(msg))
  } finally {
    refreshingPreview.value = false
  }
}

async function handleSavedEdit() {
  if (!selectedDetail.value) return
  await loadList(page.value, selectedDetail.value.id)
}

function openCreateProposalDialog() {
  dialogCopyFromId.value = null
  dialogFixIngredientId.value = null
  dialogFixIssueCodes.value = []
  createDialogVisible.value = true
}

async function handleProposalCreated(record: IngredientProposalRecord) {
  if (record.status === 'DRAFT' && filters.status === 'PENDING_REVIEW') {
    filters.status = 'DRAFT'
  }
  await loadList(1, record.id)
}

function clearTargetIngredientFilter() {
  filters.targetIngredientId = ''
  if (route.query.targetIngredientId !== undefined) {
    const nextQuery = { ...route.query }
    delete nextQuery.targetIngredientId
    suppressNextQueryWatch = true
    void router.replace({ path: route.path, query: nextQuery })
  }
  void loadList(1)
}

function goBackToIngredients() {
  void router.push('/ingredients')
}

function applyRouteQuery() {
  filters.status =
    typeof route.query.status === 'string' ? route.query.status : 'PENDING_REVIEW'
  filters.batchKey =
    typeof route.query.batchKey === 'string' ? route.query.batchKey : ''
  filters.targetIngredientId =
    typeof route.query.targetIngredientId === 'string'
      ? route.query.targetIngredientId
      : ''

  const preferredId = typeof route.query.id === 'string' ? route.query.id : undefined

  const hasDialogParam = Boolean(
    route.query.fixIngredientId ||
      route.query.copyFrom ||
      route.query.create === '1' ||
      route.query.issueCodes,
  )

  if (typeof route.query.fixIngredientId === 'string' && route.query.fixIngredientId) {
    dialogCopyFromId.value = null
    dialogFixIngredientId.value = route.query.fixIngredientId
    dialogFixIssueCodes.value =
      typeof route.query.issueCodes === 'string' && route.query.issueCodes
        ? route.query.issueCodes.split(',').filter(Boolean)
        : []
    createDialogVisible.value = true
  } else if (typeof route.query.copyFrom === 'string' && route.query.copyFrom) {
    dialogFixIngredientId.value = null
    dialogFixIssueCodes.value = []
    dialogCopyFromId.value = route.query.copyFrom
    createDialogVisible.value = true
  } else if (route.query.create === '1') {
    openCreateProposalDialog()
  }

  if (hasDialogParam) {
    const cleanedQuery = { ...route.query }
    delete cleanedQuery.create
    delete cleanedQuery.copyFrom
    delete cleanedQuery.fixIngredientId
    delete cleanedQuery.issueCodes
    suppressNextQueryWatch = true
    void router.replace({ path: route.path, query: cleanedQuery })
  }

  void loadList(1, preferredId)
}

watch(
  () => route.query,
  () => {
    if (suppressNextQueryWatch) {
      suppressNextQueryWatch = false
      return
    }
    applyRouteQuery()
  },
)

onMounted(() => {
  applyRouteQuery()
})
</script>

<style scoped>
.proposals-workbench {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.workbench-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  background: #fff;
  padding: 16px 20px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.workbench-header h2 {
  margin: 0;
  font-size: 20px;
  color: #303133;
}

.workbench-subtitle {
  margin: 6px 0 0;
  font-size: 13px;
  color: #909399;
}

.header-actions {
  display: flex;
  gap: 10px;
  flex-shrink: 0;
}

.workbench-body {
  display: grid;
  grid-template-columns: 360px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.queue-panel {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 190px);
}

.queue-filters {
  padding: 12px;
  border-bottom: 1px solid #ebeef5;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.filter-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.queue-stats {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: #909399;
}

.batch-bar {
  padding: 8px 12px;
  background: #f0f9eb;
  border-bottom: 1px solid #e1f3d8;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.batch-count {
  font-size: 12px;
  color: #529b2e;
  font-weight: 600;
}

.queue-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.queue-card {
  padding: 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}

.queue-card:hover {
  border-color: #c6e2ff;
  background: #f5f9ff;
}

.queue-card.is-active {
  border-color: #409eff;
  background: #ecf5ff;
}

.queue-card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.queue-card-tags {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.queue-time {
  font-size: 11px;
  color: #909399;
  flex-shrink: 0;
}

.queue-card-title {
  margin-top: 6px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  line-height: 1.4;
}

.queue-card-foot {
  margin-top: 6px;
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #909399;
}

.queue-batch {
  color: #409eff;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue-pagination {
  padding: 8px;
  border-top: 1px solid #ebeef5;
  display: flex;
  justify-content: center;
}

.detail-panel {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 16px;
  min-width: 0;
}

@media (max-width: 1100px) {
  .workbench-body {
    grid-template-columns: 1fr;
  }

  .queue-panel {
    max-height: 360px;
  }
}
</style>
