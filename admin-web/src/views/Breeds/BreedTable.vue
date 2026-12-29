<template>
  <div class="breed-table-section">
    <div class="section-header">
      <h3>系统预定义品种</h3>
      <el-button type="primary" @click="handleCreate" :icon="Plus">
        新增品种
      </el-button>
    </div>

    <!-- Filters -->
    <div class="filter-bar">
      <el-radio-group v-model="sizeFilter" @change="handleFilter">
        <el-radio-button value="">全部</el-radio-button>
        <el-radio-button :value="DogSizeCategory.SMALL">小型</el-radio-button>
        <el-radio-button :value="DogSizeCategory.MEDIUM">中型</el-radio-button>
        <el-radio-button :value="DogSizeCategory.LARGE">大型</el-radio-button>
        <el-radio-button :value="DogSizeCategory.GIANT">巨型</el-radio-button>
      </el-radio-group>

      <el-input
        v-model="searchText"
        placeholder="搜索品种名称/别名/体重"
        clearable
        style="width: 250px"
        @input="handleSearch"
      >
        <template #prefix>
          <el-icon><Search /></el-icon>
        </template>
      </el-input>
    </div>

    <!-- Table -->
    <el-card v-loading="loading" shadow="never">
      <el-table :data="displayData" stripe style="width: 100%">
        <el-table-column prop="name" label="品种名称" width="150" fixed="left" />

        <el-table-column prop="profileCount" label="建档数" width="120" align="center">
          <template #default="{ row }">
            <el-tag type="info" size="small">{{ row.profileCount }} 个档案</el-tag>
          </template>
        </el-table-column>

        <el-table-column prop="aliases" label="搜索别名" min-width="220">
          <template #default="{ row }">
            <div v-if="row.aliases?.length" class="alias-tags">
              <el-tag
                v-for="alias in row.aliases"
                :key="alias"
                size="small"
                effect="plain"
              >
                {{ alias }}
              </el-tag>
            </div>
            <span v-else class="empty-alias">-</span>
          </template>
        </el-table-column>

        <el-table-column prop="sizeCategory" label="体型" width="100" align="center">
          <template #default="{ row }">
            <el-tag :type="getSizeTagType(row.sizeCategory)">
              {{ getSizeLabel(row.sizeCategory) }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column prop="adultAgeMonths" label="成年月龄" width="100" align="center">
          <template #default="{ row }">
            {{ row.adultAgeMonths }}个月
          </template>
        </el-table-column>

        <el-table-column prop="seniorAgeYears" label="老年年龄" width="100" align="center">
          <template #default="{ row }">
            {{ row.seniorAgeYears }}岁
          </template>
        </el-table-column>

        <el-table-column prop="averageAdultWeightKg" label="平均体重" width="110" align="right">
          <template #default="{ row }">
            {{ row.averageAdultWeightKg ? row.averageAdultWeightKg.toFixed(1) + 'kg' : '-' }}
          </template>
        </el-table-column>

        <el-table-column label="体况换算" width="105" align="center">
          <template #default="{ row }">
            <el-tag v-if="row.bcsScoreMap?.length === 5" type="warning" size="small">
              深胸换算
            </el-tag>
            <span v-else class="empty-alias">标准</span>
          </template>
        </el-table-column>

        <el-table-column prop="createdAt" label="创建时间" width="115">
          <template #default="{ row }">
            {{ isSystemBreed(row) ? '系统预设' : formatDate(row.createdAt) }}
          </template>
        </el-table-column>

        <el-table-column label="操作" width="270" fixed="right" align="center">
          <template #default="{ row }">
            <el-button
              type="primary"
              size="small"
              link
              @click="handleManageAliases(row)"
            >
              维护别名
            </el-button>
            <el-divider direction="vertical" />
            <el-button
              type="info"
              size="small"
              link
              @click="handleEdit(row)"
            >
              编辑
            </el-button>
            <el-divider direction="vertical" />
            <el-button
              type="warning"
              size="small"
              link
              @click="handleOpenMergeDialog(row)"
            >
              合并
            </el-button>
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
      <div v-if="filteredData.length > 0" class="pagination-container">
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

      <!-- Empty State -->
      <div v-if="displayData.length === 0 && !loading" class="empty-state">
        <el-empty :description="searchText || sizeFilter ? '未找到匹配的品种' : '暂无品种数据'" />
      </div>
    </el-card>

    <!-- Breed Form Dialog -->
    <BreedFormComponent
      v-model:visible="dialogVisible"
      :breed="currentBreed"
      @submit="handleSubmit"
    />

    <!-- Merge Duplicate Breed Dialog -->
    <el-dialog
      v-model="mergeDialogVisible"
      title="合并重复品种"
      width="520px"
      :close-on-click-modal="false"
    >
      <div v-if="mergeSourceBreed">
        <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 16px">
          将「{{ mergeSourceBreed.name }}」的所有狗狗档案与搜索别名安全合并至目标主品种后，自动删除「{{ mergeSourceBreed.name }}」。
        </el-alert>
        <el-form label-width="100px">
          <el-form-item label="待合并品种">
            <el-tag type="danger">{{ mergeSourceBreed.name }}（{{ mergeSourceBreed.profileCount }} 个档案）</el-tag>
          </el-form-item>
          <el-form-item label="目标主品种">
            <el-select
              v-model="mergeTargetId"
              filterable
              clearable
              placeholder="选择要保留的目标主品种"
              style="width: 100%"
            >
              <el-option
                v-for="item in mergeTargetOptions"
                :key="item.id"
                :label="`${item.name}（${getSizeLabel(item.sizeCategory)}，${item.profileCount} 个档案）`"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
        </el-form>
      </div>
      <template #footer>
        <el-button @click="mergeDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :disabled="!mergeTargetId"
          :loading="mergeSubmitting"
          @click="handleConfirmMerge"
        >
          预览并确认合并
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search } from '@element-plus/icons-vue'
import { DogSizeCategory, DogSizeLabels } from '@/types/dog'
import type { DogBreed, BreedForm } from '@/types/breed'
import { breedApi } from '@/api'
import BreedFormComponent from './BreedForm.vue'

interface Props {
  data: DogBreed[]
  loading: boolean
}

interface Emits {
  (e: 'refresh'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const searchText = ref('')
const sizeFilter = ref<string>('')
const dialogVisible = ref(false)
const currentBreed = ref<DogBreed | null>(null)
const currentPage = ref(1)
const pageSize = ref(10)
const mergeDialogVisible = ref(false)
const mergeSourceBreed = ref<DogBreed | null>(null)
const mergeTargetId = ref('')
const mergeSubmitting = ref(false)

const mergeTargetOptions = computed(() =>
  props.data.filter(item => item.id !== mergeSourceBreed.value?.id),
)

// 计算筛选后的数据
const filteredData = computed(() => {
  let result = [...props.data].sort((left, right) => {
    if (right.profileCount !== left.profileCount) {
      return right.profileCount - left.profileCount
    }

    return left.name.localeCompare(right.name, 'zh-Hans-CN')
  })

  // 按体型筛选
  if (sizeFilter.value) {
    result = result.filter(item => item.sizeCategory === sizeFilter.value)
  }

  // 按搜索文本筛选
  if (searchText.value) {
    const search = searchText.value.toLowerCase()
    result = result.filter(item => {
      const nameMatch = item.name.toLowerCase().includes(search)
      const aliasMatch = (item.aliases || []).some(alias =>
        alias.toLowerCase().includes(search)
      )
      const weightMatch = item.averageAdultWeightKg?.toString().includes(search)
      return nameMatch || aliasMatch || weightMatch
    })
  }

  return result
})

// 计算分页后的数据
const displayData = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  const end = start + pageSize.value
  return filteredData.value.slice(start, end)
})

// 计算总数
const total = computed(() => filteredData.value.length)

// 处理页码变化
const handlePageChange = (page: number) => {
  currentPage.value = page
}

// 处理每页数量变化
const handleSizeChange = (size: number) => {
  pageSize.value = size
  currentPage.value = 1 // 重置到第一页
}

const getSizeTagType = (size: string) => {
  const typeMap: Record<string, any> = {
    SMALL: 'success',
    MEDIUM: 'primary',
    LARGE: 'warning',
    GIANT: 'danger'
  }
  return typeMap[size] || ''
}

const getSizeLabel = (size: string) => {
  return DogSizeLabels[size as DogSizeCategory] || size
}

const formatDate = (dateStr: string) => {
  return dateStr.slice(0, 10)
}

const isSystemBreed = (breed: DogBreed) => {
  // 假设2024年之前创建的是系统预设品种
  return new Date(breed.createdAt).getFullYear() < 2024
}

const handleFilter = () => {
  // 筛选改变时重置到第一页
  currentPage.value = 1
}

const handleSearch = () => {
  // 搜索改变时重置到第一页
  currentPage.value = 1
}

const handleCreate = () => {
  currentBreed.value = null
  dialogVisible.value = true
}

const handleEdit = (breed: DogBreed) => {
  currentBreed.value = breed
  dialogVisible.value = true
}

const handleManageAliases = (breed: DogBreed) => {
  currentBreed.value = breed
  dialogVisible.value = true
}

const handleOpenMergeDialog = (breed: DogBreed) => {
  mergeSourceBreed.value = breed
  mergeTargetId.value = ''
  mergeDialogVisible.value = true
}

const handleConfirmMerge = async () => {
  if (!mergeSourceBreed.value || !mergeTargetId.value) return
  mergeSubmitting.value = true
  try {
    const preview = await breedApi.mergeDuplicateBreed(mergeSourceBreed.value.id, {
      targetBreedId: mergeTargetId.value,
      dryRun: true,
    })

    const impactHint =
      (preview.orderedAnomalyCount ?? 0) > 0
        ? `⚠️ 预检提醒：有 ${preview.orderedAnomalyCount} 只曾下单老客将出现生命阶段或热量变化（全部档案阶段变化 ${preview.stageFlipCount ?? 0} 只），请谨慎确认`
        : `• 老客安全预检：生命阶段与每日热量 0 异常跳变`

    await ElMessageBox.confirm(
      `确认将「${preview.sourceBreedName}」合并至「${preview.targetBreedName}」吗？\n\n` +
        `• 将迁移狗狗档案：${preview.affectedDogCount} 只（含曾下单老客 ${preview.orderedDogCount} 只）\n` +
        `${impactHint}\n` +
        `• 合并后别名：${preview.mergedAliases.join('、') || '无'}\n` +
        `• 完成后自动下线「${preview.sourceBreedName}」`,
      '确认合并重复品种',
      {
        type: (preview.orderedAnomalyCount ?? 0) > 0 ? 'error' : 'warning',
        confirmButtonText: '确认合并',
        cancelButtonText: '取消',
      },
    )

    await breedApi.mergeDuplicateBreed(mergeSourceBreed.value.id, {
      targetBreedId: mergeTargetId.value,
      dryRun: false,
    })
    ElMessage.success(`已将「${preview.sourceBreedName}」合并至「${preview.targetBreedName}」`)
    mergeDialogVisible.value = false
    emit('refresh')
  } catch (error: any) {
    if (error !== 'cancel') {
      ElMessage.error(error.message || '合并重复品种失败')
    }
  } finally {
    mergeSubmitting.value = false
  }
}

const handleSubmit = async (data: BreedForm) => {
  try {
    if (data.id) {
      await breedApi.update(data.id, data)
      ElMessage.success('品种更新成功')
    } else {
      await breedApi.create(data)
      ElMessage.success('品种创建成功')
    }
    dialogVisible.value = false
    emit('refresh')
  } catch (error: any) {
    ElMessage.error(error.message || '操作失败')
  }
}

const handleDelete = async (breed: DogBreed) => {
  try {
    // 检查品种使用情况
    const usage = await breedApi.checkUsage(breed.id)

    if (usage.count > 0) {
      // 有狗狗在使用该品种，显示警告
      const dogList = usage.dogs
        .map(d => `- ${d.name} (ID: ${d.id})`)
        .join('\n')

      await ElMessageBox.alert(
        `该品种正在被 ${usage.count} 只狗狗使用，无法删除。\n\n使用该品种的狗狗：\n${dogList}`,
        '无法删除',
        {
          type: 'warning',
          confirmButtonText: '我知道了'
        }
      )
      return
    }

    // 无狗狗使用，显示确认对话框
    await ElMessageBox.confirm(
      `确定要删除品种"${breed.name}"吗？此操作不可恢复。`,
      '确认删除',
      {
        type: 'warning',
        confirmButtonText: '确定删除',
        cancelButtonText: '取消'
      }
    )

    // 用户确认后执行删除
    await breedApi.delete(breed.id)
    ElMessage.success('品种删除成功')
    emit('refresh')
  } catch (error: any) {
    // 用户取消操作不显示错误
    if (error === 'cancel') {
      return
    }
    ElMessage.error(error.message || '删除失败')
  }
}
</script>

<style scoped>
.breed-table-section {
  margin-bottom: 40px;
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.section-header h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #303133;
}

.filter-bar {
  display: flex;
  gap: 16px;
  margin-bottom: 20px;
  align-items: center;
}

.alias-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.empty-alias {
  color: #909399;
}

.pagination-container {
  display: flex;
  justify-content: flex-end;
  margin-top: 20px;
  padding: 16px 0;
}

.empty-state {
  padding: 60px 0;
  text-align: center;
}
</style>
