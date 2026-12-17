<template>
  <div class="dogs-list-page">
    <!-- Header -->
    <div class="page-header">
      <div v-if="activeTab === 'dogs'" class="header-actions">
        <el-button type="primary" @click="handleCreate">
          <el-icon><Plus /></el-icon>
          新增档案
        </el-button>
      </div>
    </div>

    <el-tabs v-model="activeTab" class="dogs-tabs" @tab-change="syncTab">
      <el-tab-pane label="档案列表" name="dogs">
        <!-- Filters -->
        <div class="filter-bar">
      <el-input
        v-model="searchText"
        placeholder="搜索姓名 / ID"
        clearable
        style="width: 200px"
        @input="handleSearch"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>

      <el-select
        v-model="filterBreed"
        placeholder="筛选品种"
        clearable
        style="width: 200px"
        @change="handleFilter"
      >
        <el-option
          v-for="breed in breeds"
          :key="breed.id"
          :label="breed.name"
          :value="breed.id"
        />
      </el-select>
    </div>

    <!-- Table -->
    <el-table
      :data="tableData"
      v-loading="loading"
      stripe
      style="width: 100%"
    >
      <el-table-column prop="name" label="姓名" width="120" />

      <el-table-column prop="breedName" label="品种" width="150">
        <template #default="{ row }">
          {{ row.customBreedName || row.breedName }}
        </template>
      </el-table-column>

      <el-table-column prop="gender" label="性别" width="80" align="center">
        <template #default="{ row }">
          <span :class="`gender-${row.gender.toLowerCase()}`">
            {{ row.gender === 'MALE' ? '♂' : '♀' }}
          </span>
        </template>
      </el-table-column>

      <el-table-column prop="currentWeightKg" label="体重" width="100" align="right">
        <template #default="{ row }">
          {{ row.currentWeightKg.toFixed(1) }} kg
        </template>
      </el-table-column>

      <el-table-column prop="birthday" label="年龄" width="100">
        <template #default="{ row }">
          {{ calculateAge(row.birthday) }}
        </template>
      </el-table-column>

      <el-table-column prop="bcsScore" label="BCS" width="80" align="center">
        <template #default="{ row }">
          <el-tag
            :type="getBCSType(row.bcsScore)"
            size="small"
          >
            {{ row.bcsScore }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column prop="activityLevel" label="活动水平" width="100" align="center">
        <template #default="{ row }">
          <el-tag :type="getActivityLevelType(row.activityLevel)" size="small">
            {{ getActivityLevelLabel(row.activityLevel) }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column prop="lifeStageOverride" label="生命阶段" width="100" align="center">
        <template #default="{ row }">
          <el-tag :type="getLifeStageType(row.lifeStageOverride)" size="small">
            {{ getLifeStageLabel(row.lifeStageOverride) }}
          </el-tag>
        </template>
      </el-table-column>

      <el-table-column prop="ownerId" label="客户 ID" width="120">
        <template #default="{ row }">
          <el-tooltip :content="row.ownerId" placement="top">
            <span class="id-text">{{ row.ownerId.slice(0, 8) }}...</span>
          </el-tooltip>
        </template>
      </el-table-column>

      <el-table-column prop="createdAt" label="创建时间" width="120">
        <template #default="{ row }">
          {{ row.createdAt ? formatDate(row.createdAt) : '-' }}
        </template>
      </el-table-column>

      <el-table-column label="操作" width="430" fixed="right" align="center">
        <template #default="{ row }">
          <el-button
            type="primary"
            size="small"
            link
            @click="handleView(row)"
          >
            详情
          </el-button>
          <el-divider direction="vertical" />
          <el-button
            type="primary"
            size="small"
            link
            @click="handleEdit(row)"
          >
            编辑
          </el-button>
          <el-divider direction="vertical" />
          <!-- 营养师端 · 健康档案（2026-10-01，第八期） -->
          <el-button
            type="success"
            size="small"
            link
            @click="handleHealth(row)"
          >
            健康档案
          </el-button>
          <template v-if="isAdmin && row.ownerId && row.id">
            <el-divider direction="vertical" />
            <el-button
              type="warning"
              size="small"
              link
              @click="handleAssistedOrder(row)"
            >
              代客下单
            </el-button>
            <el-divider direction="vertical" />
            <el-button
              type="primary"
              size="small"
              link
              @click="openTransferDialog(row)"
            >
              过户
            </el-button>
          </template>
          <el-divider direction="vertical" />
          <el-button
            type="danger"
            size="small"
            link
            @click="handleDelete(row)"
          >
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- Pagination -->
    <div class="pagination-wrapper">
      <el-pagination
        v-model:current-page="currentPage"
        v-model:page-size="pageSize"
        :page-sizes="[10, 20, 50, 100]"
        :total="total"
        layout="total, sizes, prev, pager, next, jumper"
        @size-change="handleSizeChange"
        @current-change="handlePageChange"
      />
        </div>
      </el-tab-pane>

      <el-tab-pane label="品种" name="breeds" lazy>
        <div class="embedded-section">
          <Breeds />
        </div>
      </el-tab-pane>
    </el-tabs>

    <el-dialog
      v-model="transferDialogVisible"
      title="更换归属客户（过户）"
      width="460px"
      destroy-on-close
    >
      <div v-if="transferDog" class="transfer-dialog-body">
        <p class="transfer-tip">
          当前狗狗：<strong>{{ transferDog.name }}</strong>（原客户 ID：{{ transferDog.ownerId.slice(0, 8) }}...）
        </p>
        <p class="transfer-note">
          仅迁移这只狗狗及仅属于它的订单和私密食谱，不影响原账号下其它狗狗。
        </p>
        <el-form label-position="top">
          <el-form-item label="目标代客客户">
            <el-select
              v-model="transferTargetOwnerId"
              filterable
              remote
              clearable
              placeholder="输入姓名、手机号或微信号搜索代客客户"
              :remote-method="searchTransferCustomers"
              :loading="transferCustomerLoading"
              style="width: 100%"
            >
              <el-option
                v-for="item in transferCustomerOptions"
                :key="item.id"
                :label="formatGuestCustomerOption(item)"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
        </el-form>
      </div>
      <template #footer>
        <el-button :disabled="transferSubmitting" @click="transferDialogVisible = false">
          取消
        </el-button>
        <el-button
          type="primary"
          :loading="transferSubmitting"
          :disabled="!transferTargetOwnerId"
          @click="confirmTransferOwner"
        >
          确认过户
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search } from '@element-plus/icons-vue'
import { dogApi } from '@/api/dogs'
import { customRecipeApi, type GuestCustomerSearchItem } from '@/api/customRecipe'
import { useIsAdmin } from '@/composables/useAdminRole'
import type { DogProfile, DogBreed } from '@/types/dog'
import { calculateAge, ActivityLevelLabels, LifeStageLabels } from '@/types/dog'
import { ActivityLevel, LifeStageOverride } from '@/types/dog'
import Breeds from '@/views/Breeds/index.vue'

const router = useRouter()
const route = useRoute()
const isAdmin = useIsAdmin()

const activeTab = ref<'dogs' | 'breeds'>(route.query.tab === 'breeds' ? 'breeds' : 'dogs')

function syncTab(name: string | number) {
  const next = name === 'breeds' ? 'breeds' : 'dogs'
  const query = { ...route.query }
  if (next === 'breeds') {
    query.tab = 'breeds'
  } else {
    delete query.tab
  }
  router.replace({ path: '/dogs', query })
}

watch(
  () => route.query.tab,
  (value) => {
    activeTab.value = value === 'breeds' ? 'breeds' : 'dogs'
  },
)

// Data
const loading = ref(false)
const tableData = ref<DogProfile[]>([])
const breeds = ref<DogBreed[]>([])
const total = ref(0)
const currentPage = ref(1)
const pageSize = ref(20)
const searchText = ref('')
const filterBreed = ref<string>('')

// Methods
const loadData = async () => {
  loading.value = true
  try {
    const params: any = {
      page: currentPage.value,
      pageSize: pageSize.value
    }
    if (searchText.value) {
      params.search = searchText.value
    }
    if (filterBreed.value) {
      params.breedId = filterBreed.value
    }

    const response = await dogApi.list(params)
    tableData.value = response.data
    total.value = response.total
  } catch (error: any) {
    ElMessage.error(error.message || '加载失败')
  } finally {
    loading.value = false
  }
}

const loadBreeds = async () => {
  try {
    breeds.value = await dogApi.getBreeds()
  } catch (error: any) {
    console.error('Failed to load breeds:', error)
  }
}

const handleSearch = () => {
  currentPage.value = 1
  loadData()
}

const handleFilter = () => {
  currentPage.value = 1
  loadData()
}

const handlePageChange = () => {
  loadData()
}

const handleSizeChange = () => {
  currentPage.value = 1
  loadData()
}

const handleCreate = () => {
  router.push('/dogs/create')
}

const handleView = (row: DogProfile) => {
  router.push(`/dogs/${row.id}`)
}

const handleEdit = (row: DogProfile) => {
  router.push(`/dogs/${row.id}/edit`)
}

/** 营养师端 · 某只狗的完整健康档案（第八期） */
const handleHealth = (row: DogProfile) => {
  router.push(`/dogs/${row.id}/health`)
}

/** 管理员代客下单快捷入口 */
const handleAssistedOrder = (row: DogProfile) => {
  if (!row.ownerId || !row.id) return
  router.push({
    path: '/custom-recipes/assisted-order',
    query: { customerId: row.ownerId, dogId: row.id },
  })
}

const transferDialogVisible = ref(false)
const transferDog = ref<DogProfile | null>(null)
const transferTargetOwnerId = ref('')
const transferCustomerOptions = ref<GuestCustomerSearchItem[]>([])
const transferCustomerLoading = ref(false)
const transferSubmitting = ref(false)

function formatGuestCustomerOption(item: GuestCustomerSearchItem): string {
  return [item.name, item.phone, item.wechat].filter(Boolean).join(' · ')
}

async function searchTransferCustomers(keyword: string) {
  transferCustomerLoading.value = true
  try {
    const res = await customRecipeApi.searchGuestCustomers(keyword.trim() || undefined)
    transferCustomerOptions.value = Array.isArray(res?.items) ? res.items : []
  } catch {
    transferCustomerOptions.value = []
  } finally {
    transferCustomerLoading.value = false
  }
}

function openTransferDialog(row: DogProfile) {
  transferDog.value = row
  transferTargetOwnerId.value = ''
  transferDialogVisible.value = true
  void searchTransferCustomers('')
}

async function confirmTransferOwner() {
  const dog = transferDog.value
  const targetOwnerId = transferTargetOwnerId.value.trim()
  if (!dog || !targetOwnerId || transferSubmitting.value) return
  transferSubmitting.value = true
  try {
    const res = await dogApi.transferOwner(dog.id, targetOwnerId)
    const migratedOrders =
      Number(res?.transferredOrdersCount ?? 0) +
      Number(res?.transferredCustomOrdersCount ?? 0)
    ElMessage.success(
      `已将「${dog.name}」过户给目标客户（同步迁移 ${migratedOrders} 笔订单）`,
    )
    transferDialogVisible.value = false
    loadData()
  } catch (error: any) {
    ElMessage.error(error?.message || '过户失败，请重试')
  } finally {
    transferSubmitting.value = false
  }
}

const handleDelete = async (row: DogProfile) => {
  try {
    await ElMessageBox.confirm(
      `确定要删除狗狗档案"${row.name}"吗？此操作不可恢复。`,
      '确认删除',
      {
        type: 'warning',
        confirmButtonText: '确定删除',
        cancelButtonText: '取消'
      }
    )

    await dogApi.delete(row.id)
    ElMessage.success('档案删除成功')

    // Reload data
    if (tableData.value.length === 1 && currentPage.value > 1) {
      currentPage.value -= 1
    }
    loadData()
  } catch (error: any) {
    // 用户取消操作不显示错误
    if (error === 'cancel') {
      return
    }
    ElMessage.error(error.message || '删除失败')
  }
}

const formatDate = (dateStr: string) => {
  return dateStr.slice(0, 10)
}

const getBCSType = (score: number) => {
  if (score <= 3) return 'info'
  if (score <= 5) return 'success'
  return 'warning'
}

const getActivityLevelLabel = (level: string) => {
  return ActivityLevelLabels[level as ActivityLevel] || level
}

const getActivityLevelType = (level: string) => {
  const typeMap: Record<string, any> = {
    [ActivityLevel.RESTING]: 'info',
    [ActivityLevel.LOW]: 'info',
    [ActivityLevel.NORMAL]: 'success',
    [ActivityLevel.HIGH]: 'warning',
    [ActivityLevel.WORKING]: 'danger'
  }
  return typeMap[level] || 'info'
}

const getLifeStageLabel = (stage: string) => {
  if (stage === LifeStageOverride.NONE) return '自动'
  return LifeStageLabels[stage as LifeStageOverride] || stage
}

const getLifeStageType = (stage: string) => {
  const typeMap: Record<string, any> = {
    [LifeStageOverride.NONE]: 'info',
    [LifeStageOverride.PUPPY]: 'success',
    [LifeStageOverride.ADULT]: 'primary',
    [LifeStageOverride.SENIOR]: 'warning',
    [LifeStageOverride.PREGNANCY]: 'danger',
    [LifeStageOverride.LACTATION]: 'danger'
  }
  return typeMap[stage] || 'info'
}

// Lifecycle
onMounted(() => {
  loadData()
  loadBreeds()
})
</script>

<style scoped>
.dogs-list-page {
  padding: 20px;
}

.page-header {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  margin-bottom: 20px;
}

.page-header h2 {
  margin: 0;
  font-size: 20px;
  color: #303133;
}

.header-actions {
  display: flex;
  gap: 12px;
  align-items: center;
}

.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 20px;
}

.id-text {
  color: #606266;
  font-size: 12px;
  cursor: help;
}

.gender-male {
  color: #409eff;
  font-weight: bold;
}

.gender-female {
  color: #f56c6c;
  font-weight: bold;
}

.pagination-wrapper {
  display: flex;
  justify-content: center;
  margin-top: 20px;
}

.transfer-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.transfer-tip {
  margin: 0;
  font-size: 13px;
  color: #303133;
}

.transfer-note {
  margin: 0 0 8px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}
</style>
