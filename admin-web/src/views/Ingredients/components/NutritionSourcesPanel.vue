<template>
  <div class="nutrition-sources-panel">
    <!-- USDA 手工按 FDC ID 入库 -->
    <el-card shadow="never" class="source-card">
      <template #header>
        <div class="card-header">
          <span>USDA 手工按 FDC ID 导入</span>
          <span class="card-hint">仅导入标准来源词条至本地营养源库，后续可由提案或档案编辑引用</span>
        </div>
      </template>

      <div class="usda-import-bar">
        <el-input
          v-model="fdcId"
          placeholder="输入 USDA FDC ID（例如：171705）"
          clearable
          style="width: 300px"
          @keyup.enter="handleImportUsda"
        />
        <el-tooltip :disabled="isAdmin" content="需管理员权限" placement="top">
          <span>
            <el-button
              type="primary"
              :disabled="!fdcId.trim() || !isAdmin"
              :loading="importing"
              @click="handleImportUsda"
            >
              导入 USDA 营养源
            </el-button>
          </span>
        </el-tooltip>
      </div>

      <el-alert
        v-if="lastImportedRecord"
        type="success"
        :closable="true"
        show-icon
        class="import-result"
        title="已导入 USDA 营养源记录"
        @close="lastImportedRecord = null"
      >
        <div class="import-result-detail">
          <span><strong>名称：</strong>{{ lastImportedRecord.foodName || lastImportedRecord.foodNameEn || '未命名' }}</span>
          <span v-if="lastImportedRecord.foodNameEn"><strong>英文名：</strong>{{ lastImportedRecord.foodNameEn }}</span>
          <span><strong>来源编号：</strong>{{ lastImportedRecord.sourceKey || '—' }}</span>
          <span><strong>记录 ID：</strong>{{ lastImportedRecord.id }}</span>
        </div>
      </el-alert>

      <el-divider content-position="left">查询本地营养源库</el-divider>

      <div class="local-search-bar">
        <el-input
          v-model="searchQuery"
          placeholder="输入中文或英文关键词检查本地营养源库是否已有记录"
          clearable
          style="width: 340px"
          @keyup.enter="handleLocalSearch"
        />
        <el-radio-group v-model="searchState" size="default">
          <el-radio-button value="RAW">生食</el-radio-button>
          <el-radio-button value="COOKED">熟食</el-radio-button>
        </el-radio-group>
        <el-button
          :disabled="!searchQuery.trim()"
          :loading="searching"
          @click="handleLocalSearch"
        >
          检索本地营养源
        </el-button>
      </div>

      <el-table
        v-if="searchResults.length > 0"
        :data="searchResults"
        border
        size="small"
        style="width: 100%; margin-top: 12px"
      >
        <el-table-column label="名称" min-width="220">
          <template #default="{ row }">
            <div>{{ row.foodName || row.foodNameEn || '—' }}</div>
            <div v-if="row.foodNameEn && row.foodName" class="sub-text">{{ row.foodNameEn }}</div>
          </template>
        </el-table-column>
        <el-table-column label="来源库" width="120">
          <template #default="{ row }">
            <el-tag size="small" type="info" effect="plain">
              {{ row.sourceType || row.dataSource || '—' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态与覆盖率" width="180">
          <template #default="{ row }">
            <el-tag size="small" :type="row.preparationState === 'COOKED' ? 'warning' : 'success'" effect="plain">
              {{ row.preparationState === 'COOKED' ? '熟食' : row.preparationState === 'RAW' ? '生食' : '—' }}
            </el-tag>
            <span v-if="row.coveragePercent !== undefined && row.coveragePercent !== null" style="margin-left: 6px">
              {{ row.coveragePercent }}%
            </span>
            <span v-if="row.cookingMethod" class="sub-text" style="margin-left: 6px">
              {{ row.cookingMethod }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="记录 ID" min-width="200">
          <template #default="{ row }">
            <span class="mono-id">{{ row.sourceRecordId || row.id || row.recordId || '—' }}</span>
          </template>
        </el-table-column>
      </el-table>
      <div v-else-if="hasSearched && !searching" class="empty-search-tip">
        未在本地营养源库检索到匹配记录
      </div>
    </el-card>

    <!-- CFCT 原始营养源入库 -->
    <CfctSourceReviewPanel />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { nutritionGovernanceApi } from '@/api/nutritionGovernance'
import { ingredientWorkbenchApi } from '@/api/ingredientWorkbench'
import type { NutritionSourceRecord } from '@/types/nutritionGovernance'
import { useUserStore } from '@/store/user'
import { toastApiError } from '@/utils/apiError'
import CfctSourceReviewPanel from './CfctSourceReviewPanel.vue'

const userStore = useUserStore()
const isAdmin = computed(() => String(userStore.userInfo?.role || '').toUpperCase() === 'ADMIN')

const fdcId = ref('')
const importing = ref(false)
const lastImportedRecord = ref<NutritionSourceRecord | null>(null)

const searchQuery = ref('')
const searchState = ref<'RAW' | 'COOKED'>('RAW')
const searching = ref(false)
const hasSearched = ref(false)
const searchResults = ref<any[]>([])

async function handleImportUsda() {
  const nextFdcId = fdcId.value.trim()
  if (!nextFdcId || !isAdmin.value) return

  importing.value = true
  try {
    const record = await nutritionGovernanceApi.importUsdaSource(nextFdcId)
    lastImportedRecord.value = record
    fdcId.value = ''
    ElMessage.success('USDA 营养源已导入')
  } catch (error) {
    toastApiError(error, 'USDA 营养源导入失败', (msg) => ElMessage.error(msg))
  } finally {
    importing.value = false
  }
}

async function handleLocalSearch() {
  const query = searchQuery.value.trim()
  if (!query) return

  searching.value = true
  hasSearched.value = true
  try {
    const result = await ingredientWorkbenchApi.searchNutritionSources({
      mode: 'ranked',
      name: query,
      state: searchState.value,
      limit: 10,
    })
    if (Array.isArray(result)) {
      searchResults.value = result
    } else if (Array.isArray(result?.candidates)) {
      searchResults.value = result.candidates
    } else if (Array.isArray(result?.items)) {
      searchResults.value = result.items
    } else {
      searchResults.value = []
    }
  } catch (error) {
    toastApiError(error, '检索本地营养源失败', (msg) => ElMessage.error(msg))
    searchResults.value = []
  } finally {
    searching.value = false
  }
}
</script>

<style scoped>
.nutrition-sources-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.source-card {
  border: 1px solid #ebeef5;
}

.card-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-weight: 600;
}

.card-hint {
  font-size: 12px;
  font-weight: 400;
  color: #909399;
}

.usda-import-bar,
.local-search-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.import-result {
  margin-top: 12px;
}

.import-result-detail {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 13px;
}

.sub-text {
  font-size: 12px;
  color: #909399;
}

.mono-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  color: #606266;
}

.empty-search-tip {
  margin-top: 10px;
  font-size: 13px;
  color: #909399;
}
</style>
