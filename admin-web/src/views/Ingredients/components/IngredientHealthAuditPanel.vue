<template>
  <div class="health-audit-panel">
    <!-- 顶部概览卡片 -->
    <div class="summary-grid">
      <el-card shadow="never" class="summary-card is-clickable" @click="setSeverityFilter('')">
        <div class="summary-value">{{ summary.total }}</div>
        <div class="summary-label">巡检原料总数</div>
      </el-card>
      <el-card
        shadow="never"
        class="summary-card is-clickable is-error"
        :class="{ 'is-selected': filters.severity === 'ERROR' }"
        @click="setSeverityFilter('ERROR')"
      >
        <div class="summary-value">{{ summary.errorCount }}</div>
        <div class="summary-label">存在阻断问题</div>
      </el-card>
      <el-card
        shadow="never"
        class="summary-card is-clickable is-warn"
        :class="{ 'is-selected': filters.severity === 'WARN' }"
        @click="setSeverityFilter('WARN')"
      >
        <div class="summary-value">{{ summary.warnCount }}</div>
        <div class="summary-label">存在提醒项</div>
      </el-card>
      <el-card
        shadow="never"
        class="summary-card is-clickable is-ok"
        :class="{ 'is-selected': filters.severity === 'OK' }"
        @click="setSeverityFilter('OK')"
      >
        <div class="summary-value">{{ summary.okCount }}</div>
        <div class="summary-label">状态健康</div>
      </el-card>
    </div>

    <!-- 互链导航 -->
    <div class="cross-nav-bar">
      <span class="cross-nav-tip">相关专题核查：</span>
      <el-button link type="primary" @click="goToReadiness">
        FEDIAF 计算就绪度详情
      </el-button>
      <el-divider direction="vertical" />
      <el-button link type="primary" @click="goToSupplementCatalog">
        补剂上架清单
      </el-button>
      <el-divider direction="vertical" />
      <el-button link type="primary" @click="goToProposals">
        进入原料审核台
      </el-button>
    </div>

    <!-- 高频问题分布 -->
    <div v-if="summary.topIssueCodes.length" class="issue-pills-bar">
      <span class="pills-label">高频问题：</span>
      <el-tag
        v-for="item in summary.topIssueCodes"
        :key="item.code"
        class="issue-pill"
        :type="filters.issueCode === item.code ? 'primary' : 'info'"
        :effect="filters.issueCode === item.code ? 'dark' : 'plain'"
        @click="toggleIssueCode(item.code)"
      >
        {{ getHealthAuditIssueLabel(item.code) }}（{{ item.count }}）
      </el-tag>
    </div>

    <!-- 筛选栏 -->
    <div class="filter-bar">
      <el-select
        v-model="filters.type"
        placeholder="原料类型"
        clearable
        style="width: 130px"
        @change="loadAudit(1)"
      >
        <el-option label="食材" value="FOOD" />
        <el-option label="补剂" value="SUPPLEMENT" />
        <el-option label="包材" value="PACKAGING" />
      </el-select>

      <el-select
        v-model="filters.severity"
        placeholder="健康等级"
        clearable
        style="width: 130px"
        @change="loadAudit(1)"
      >
        <el-option label="阻断问题" value="ERROR" />
        <el-option label="有提醒" value="WARN" />
        <el-option label="健康" value="OK" />
      </el-select>

      <el-select
        v-model="filters.issueCode"
        placeholder="问题类别"
        clearable
        filterable
        style="width: 220px"
        @change="loadAudit(1)"
      >
        <el-option
          v-for="item in summary.topIssueCodes"
          :key="item.code"
          :label="`${getHealthAuditIssueLabel(item.code)}（${item.count}）`"
          :value="item.code"
        />
      </el-select>

      <el-switch
        v-model="filters.onlyActive"
        active-text="只看启用中"
        @change="loadAudit(1)"
      />

      <el-input
        v-model="filters.keyword"
        placeholder="搜索原料名称/品牌/规格"
        clearable
        style="width: 240px"
        @input="debouncedLoad"
      />

      <el-button :loading="loading" @click="loadAudit(page)">刷新巡检</el-button>
      <el-button @click="resetFilters">重置</el-button>
    </div>

    <!-- 巡检明细表 -->
    <el-table v-loading="loading" :data="items" border stripe style="width: 100%">
      <el-table-column label="原料名称" min-width="200">
        <template #default="{ row }">
          <div class="ing-name">{{ row.name }}</div>
          <div class="ing-sub">
            {{ row.brand || '无品牌' }} · {{ row.productModel || '无规格' }}
          </div>
        </template>
      </el-table-column>

      <el-table-column label="类型" width="90" align="center">
        <template #default="{ row }">
          <el-tag :type="PROPOSAL_TYPE_TAG_TYPES[row.type]" size="small">
            {{ PROPOSAL_TYPE_LABELS[row.type] || row.type }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column label="健康等级" width="100" align="center">
        <template #default="{ row }">
          <el-tag
            :type="
              row.severity === 'ERROR'
                ? 'danger'
                : row.severity === 'WARN'
                  ? 'warning'
                  : 'success'
            "
            size="small"
          >
            {{ row.severity === 'ERROR' ? '阻断' : row.severity === 'WARN' ? '提醒' : '健康' }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column label="启用状态" width="180">
        <template #default="{ row }">
          <div class="flag-list">
            <el-tag v-if="row.activeFlags.procurementEnabled" size="small" type="success" effect="plain">
              采购/生产
            </el-tag>
            <el-tag v-if="row.activeFlags.diyEnabled" size="small" type="primary" effect="plain">
              DIY推荐
            </el-tag>
            <el-tag v-if="row.activeFlags.supplementRetailEnabled" size="small" type="warning" effect="plain">
              商城上架
            </el-tag>
            <el-tag
              v-if="
                !row.activeFlags.procurementEnabled &&
                !row.activeFlags.diyEnabled &&
                !row.activeFlags.supplementRetailEnabled
              "
              size="small"
              type="info"
              effect="plain"
            >
              未启用
            </el-tag>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="FEDIAF 就绪度" width="120" align="center">
        <template #default="{ row }">
          <el-tag
            v-if="row.readinessLevel"
            size="small"
            :type="READINESS_LEVEL_TAG_TYPES[row.readinessLevel] || 'info'"
          >
            {{ READINESS_LEVEL_LABELS[row.readinessLevel] || row.readinessLevel }}
          </el-tag>
          <span v-else class="muted-text">—</span>
        </template>
      </el-table-column>

      <el-table-column label="问题清单" min-width="300">
        <template #default="{ row }">
          <span v-if="!row.issues.length" class="ok-text">无异常</span>
          <div v-else class="issue-tags">
            <el-tooltip
              v-for="(issue, idx) in row.issues"
              :key="`${issue.code}-${idx}`"
              :content="issue.message"
              placement="top"
            >
              <el-tag
                size="small"
                effect="plain"
                :type="
                  issue.severity === 'ERROR'
                    ? 'danger'
                    : issue.severity === 'WARN'
                      ? 'warning'
                      : 'info'
                "
              >
                {{ getHealthAuditIssueLabel(issue.code) }}
              </el-tag>
            </el-tooltip>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="操作" width="210" fixed="right">
        <template #default="{ row }">
          <el-button
            type="primary"
            size="small"
            link
            @click="createFixProposal(row)"
          >
            生成修正提案
          </el-button>
          <el-button
            size="small"
            link
            @click="emit('edit-ingredient', row.ingredientId)"
          >
            快捷编辑
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <div v-if="total > 0" class="pagination-row">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :page-sizes="[20, 50, 100]"
        :total="total"
        layout="total, sizes, prev, pager, next"
        @size-change="() => loadAudit(1)"
        @current-change="(p: number) => loadAudit(p)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ingredientWorkbenchApi,
  type HealthAuditItem,
  type HealthAuditSummary,
} from '@/api/ingredientWorkbench'
import { toastApiError } from '@/utils/apiError'
import {
  PROPOSAL_TYPE_LABELS,
  PROPOSAL_TYPE_TAG_TYPES,
  READINESS_LEVEL_LABELS,
  READINESS_LEVEL_TAG_TYPES,
  getHealthAuditIssueLabel,
} from './proposalDisplayHelpers'

const emit = defineEmits<{
  (e: 'edit-ingredient', ingredientId: string): void
}>()

const router = useRouter()
const loading = ref(false)
const items = ref<HealthAuditItem[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)

const summary = reactive<HealthAuditSummary>({
  total: 0,
  errorCount: 0,
  warnCount: 0,
  okCount: 0,
  byDomain: {
    COMMON: 0,
    NUTRITION: 0,
    FOOD: 0,
    SUPPLEMENT: 0,
    PACKAGING: 0,
  },
  topIssueCodes: [],
})

const filters = reactive({
  type: '',
  severity: '',
  issueCode: '',
  onlyActive: false,
  keyword: '',
})

let searchTimer: ReturnType<typeof setTimeout> | undefined
function debouncedLoad() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void loadAudit(1)
  }, 250)
}

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

async function loadAudit(nextPage = page.value) {
  page.value = nextPage
  loading.value = true
  try {
    const res = await ingredientWorkbenchApi.getHealthAudit({
      type: filters.type || undefined,
      severity: filters.severity || undefined,
      issueCode: filters.issueCode || undefined,
      onlyActive: filters.onlyActive || undefined,
      keyword: filters.keyword.trim() || undefined,
      page: page.value,
      pageSize: pageSize.value,
    })
    items.value = res.items || []
    total.value = res.total || 0
    Object.assign(summary, res.summary)
  } catch (error) {
    toastApiError(error, '加载健康巡检结果失败', (msg) => ElMessage.error(msg))
  } finally {
    loading.value = false
  }
}

function setSeverityFilter(severity: string) {
  filters.severity = filters.severity === severity ? '' : severity
  void loadAudit(1)
}

function toggleIssueCode(code: string) {
  filters.issueCode = filters.issueCode === code ? '' : code
  void loadAudit(1)
}

function resetFilters() {
  filters.type = ''
  filters.severity = ''
  filters.issueCode = ''
  filters.onlyActive = false
  filters.keyword = ''
  void loadAudit(1)
}

function createFixProposal(row: HealthAuditItem) {
  const issueCodes = row.issues.map((i) => i.code).join(',')
  void router.push({
    path: '/ingredients/proposals',
    query: {
      fixIngredientId: row.ingredientId,
      ...(issueCodes ? { issueCodes } : {}),
    },
  })
}

function goToReadiness() {
  void router.push({ path: '/nutrition-standards', query: { tab: 'readiness' } })
}

function goToSupplementCatalog() {
  void router.push({
    path: '/supplement-shop',
    query: { tab: 'products', sub: 'catalog' },
  })
}

function goToProposals() {
  void router.push({ path: '/ingredients/proposals' })
}

defineExpose({
  refresh: () => loadAudit(page.value),
})

onMounted(() => {
  void loadAudit(1)
})
</script>

<style scoped>
.health-audit-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.summary-card {
  text-align: center;
  border: 1px solid #ebeef5;
}

.summary-card.is-clickable {
  cursor: pointer;
}

.summary-card.is-selected {
  border-color: #409eff;
  background: #f5f9ff;
}

.summary-value {
  font-size: 26px;
  font-weight: 600;
  color: #303133;
}

.summary-card.is-error .summary-value {
  color: #f56c6c;
}

.summary-card.is-warn .summary-value {
  color: #e6a23c;
}

.summary-card.is-ok .summary-value {
  color: #67c23a;
}

.summary-label {
  margin-top: 4px;
  font-size: 13px;
  color: #909399;
}

.cross-nav-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: #f5f7fa;
  border-radius: 6px;
  font-size: 13px;
}

.cross-nav-tip {
  color: #606266;
}

.issue-pills-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.pills-label {
  font-size: 13px;
  color: #606266;
}

.issue-pill {
  cursor: pointer;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.ing-name {
  font-weight: 600;
  color: #303133;
}

.ing-sub {
  font-size: 12px;
  color: #909399;
}

.flag-list,
.issue-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.muted-text {
  color: #909399;
}

.ok-text {
  color: #67c23a;
  font-size: 13px;
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
}

@media (max-width: 960px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
