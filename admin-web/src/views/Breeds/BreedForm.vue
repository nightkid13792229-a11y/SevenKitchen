<template>
  <el-dialog
    :title="isEditMode ? '编辑品种' : '新增品种'"
    :model-value="visible"
    @update:model-value="$emit('update:visible', $event)"
    width="600px"
    :close-on-click-modal="false"
  >
    <el-form
      ref="formRef"
      :model="formData"
      :rules="formRules"
      label-width="120px"
    >
      <el-form-item label="品种名称" prop="name">
        <el-input
          v-model="formData.name"
          placeholder="请输入品种名称，如：金毛、泰迪"
          maxlength="20"
          show-word-limit
        />
      </el-form-item>

      <el-form-item label="搜索别名" prop="aliases">
        <el-select
          v-model="formData.aliases"
          multiple
          filterable
          allow-create
          default-first-option
          :reserve-keyword="false"
          placeholder="输入别名后回车，如：泰迪、泰迪犬"
          style="width: 100%"
        >
          <el-option
            v-for="alias in formData.aliases"
            :key="alias"
            :label="alias"
            :value="alias"
          />
        </el-select>
        <div class="form-tip">
          用户搜索这些词时，也会命中当前品种
        </div>
      </el-form-item>

      <el-form-item label="体型分类" prop="sizeCategory">
        <el-radio-group v-model="formData.sizeCategory">
          <el-radio :value="DogSizeCategory.SMALL">小型</el-radio>
          <el-radio :value="DogSizeCategory.MEDIUM">中型</el-radio>
          <el-radio :value="DogSizeCategory.LARGE">大型</el-radio>
          <el-radio :value="DogSizeCategory.GIANT">巨型</el-radio>
        </el-radio-group>
      </el-form-item>

      <el-form-item label="成长曲线" prop="growthCurveType">
        <el-select v-model="formData.growthCurveType" style="width: 220px">
          <el-option label="标准成长（小型/中型/常规大型）" value="STANDARD" />
          <el-option label="较慢成长（巨型/晚熟大型）" value="SLOW" />
          <el-option label="极慢成长（超巨型）" value="VERY_SLOW" />
        </el-select>
      </el-form-item>

      <el-form-item label="深胸体况换算">
        <el-switch
          v-model="isSighthoundBcs"
          active-text="启用深胸细腰犬换算"
          inactive-text="使用标准体况换算"
        />
        <div class="form-tip">
          灵缇、惠比特、意大利灰狗等天生精瘦犬开启后，理想体态（摸到肋骨）不会被误判为偏瘦
        </div>
      </el-form-item>

      <el-form-item label="成年月龄" prop="adultAgeMonths">
        <el-input-number
          v-model="formData.adultAgeMonths"
          :min="6"
          :max="48"
          controls-position="right"
          style="width: 200px"
        />
        <span style="margin-left: 8px">个月</span>
        <div class="form-tip">
          💡 小型犬通常10-12个月成年，大型犬通常18-24个月成年
        </div>
      </el-form-item>

      <el-form-item label="老年年龄" prop="seniorAgeYears">
        <el-input-number
          v-model="formData.seniorAgeYears"
          :min="5"
          :max="15"
          controls-position="right"
          style="width: 200px"
        />
        <span style="margin-left: 8px">岁</span>
        <div class="form-tip">
          💡 常规参考：小型 11 岁、中型 10 岁、大型 8 岁、巨型 7 岁进入老年期
        </div>
      </el-form-item>

      <el-form-item label="平均成年体重" prop="averageAdultWeightKg">
        <el-input-number
          v-model="formData.averageAdultWeightKg"
          :min="0.5"
          :max="100"
          :step="0.5"
          :precision="1"
          controls-position="right"
          style="width: 200px"
        />
        <span style="margin-left: 8px">kg</span>
        <div class="form-tip">
          💡 用于营养计算的参考值
        </div>
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button @click="handleCancel">取消</el-button>
      <el-button type="primary" @click="handleSubmit" :loading="submitting">
        {{ isEditMode ? '保存' : '创建' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch } from 'vue'
import type { FormInstance, FormRules } from 'element-plus'
import { DogSizeCategory } from '@/types/dog'
import type { BreedForm, DogBreed } from '@/types/breed'

interface Props {
  visible: boolean
  breed?: DogBreed | null
}

interface Emits {
  (e: 'update:visible', value: boolean): void
  (e: 'submit', data: BreedForm): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const SIGHTHOUND_BCS_SCORE_MAP = [4, 5, 6, 7, 9]

const formRef = ref<FormInstance>()
const submitting = ref(false)
const isSighthoundBcs = ref(false)

const SIZE_AGE_DEFAULTS: Record<DogSizeCategory, { adultAgeMonths: number; seniorAgeYears: number }> = {
  [DogSizeCategory.SMALL]: { adultAgeMonths: 10, seniorAgeYears: 11 },
  [DogSizeCategory.MEDIUM]: { adultAgeMonths: 12, seniorAgeYears: 10 },
  [DogSizeCategory.LARGE]: { adultAgeMonths: 18, seniorAgeYears: 8 },
  [DogSizeCategory.GIANT]: { adultAgeMonths: 24, seniorAgeYears: 7 },
}

const formData = reactive<BreedForm>({
  name: '',
  aliases: [],
  sizeCategory: DogSizeCategory.MEDIUM,
  growthCurveType: 'STANDARD',
  adultAgeMonths: 12,
  seniorAgeYears: 10,
  averageAdultWeightKg: 15,
  bcsScoreMap: [],
})

const formRules: FormRules = {
  name: [
    { required: true, message: '请输入品种名称', trigger: 'blur' },
    { min: 2, max: 20, message: '品种名称长度在2-20个字符', trigger: 'blur' }
  ],
  sizeCategory: [
    { required: true, message: '请选择体型分类', trigger: 'change' }
  ],
  adultAgeMonths: [
    { required: true, message: '请输入成年月龄', trigger: 'blur' }
  ],
  seniorAgeYears: [
    { required: true, message: '请输入老年年龄', trigger: 'blur' }
  ],
  averageAdultWeightKg: [
    { required: true, message: '请输入平均体重', trigger: 'blur' }
  ]
}

const isEditMode = computed(() => !!props.breed?.id)

const resetForm = () => {
  formData.id = undefined
  formData.name = ''
  formData.aliases = []
  formData.sizeCategory = DogSizeCategory.MEDIUM
  formData.growthCurveType = 'STANDARD'
  formData.adultAgeMonths = 12
  formData.seniorAgeYears = 10
  formData.averageAdultWeightKg = 15
  formData.bcsScoreMap = []
  isSighthoundBcs.value = false
  formRef.value?.clearValidate()
}

// 新增品种时，切换体型自动同步标准成年月龄与老年年龄，防止漏改造成参数矛盾
watch(
  () => formData.sizeCategory,
  (sizeCategory) => {
    if (isEditMode.value) return
    const preset = SIZE_AGE_DEFAULTS[sizeCategory]
    if (preset) {
      formData.adultAgeMonths = preset.adultAgeMonths
      formData.seniorAgeYears = preset.seniorAgeYears
    }
  },
)

// 监听breed变化，填充表单
watch(
  () => props.breed,
  (breed) => {
    if (breed) {
      formData.id = breed.id
      formData.name = breed.name
      formData.aliases = [...(breed.aliases || [])]
      formData.sizeCategory = breed.sizeCategory as DogSizeCategory
      formData.growthCurveType = breed.growthCurveType || 'STANDARD'
      formData.adultAgeMonths = breed.adultAgeMonths
      formData.seniorAgeYears = breed.seniorAgeYears
      formData.averageAdultWeightKg = breed.averageAdultWeightKg || 20
      formData.bcsScoreMap = Array.isArray(breed.bcsScoreMap) ? [...breed.bcsScoreMap] : []
      isSighthoundBcs.value = formData.bcsScoreMap.length === 5
    } else {
      resetForm()
    }
  },
  { immediate: true }
)

const handleCancel = () => {
  emit('update:visible', false)
  resetForm()
}

const handleSubmit = async () => {
  if (!formRef.value) return

  try {
    await formRef.value.validate()
    emit('submit', {
      ...formData,
      bcsScoreMap: isSighthoundBcs.value ? [...SIGHTHOUND_BCS_SCORE_MAP] : [],
    })
  } catch (error) {
    console.log('表单验证失败:', error)
  }
}
</script>

<style scoped>
.form-tip {
  font-size: 12px;
  color: #909399;
  margin-top: 4px;
}
</style>
