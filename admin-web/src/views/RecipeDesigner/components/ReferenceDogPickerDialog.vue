<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="480px"
    append-to-body
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <el-select
      v-model="selectedDogId"
      filterable
      remote
      clearable
      :placeholder="placeholder"
      :remote-method="searchDogs"
      :loading="dogLoading"
      style="width: 100%"
    >
      <el-option
        v-for="dog in dogOptions"
        :key="dog.id"
        :label="dogLabel(dog)"
        :value="dog.id"
      />
    </el-select>
    <div v-if="tip" class="form-tip">{{ tip }}</div>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="saving" @click="handleConfirm">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { dogApi } from '@/api/dogs'
import { DogGenderLabels, type DogProfile } from '@/types/dog'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    initialDogId?: string | null
    saving?: boolean
    title?: string
    placeholder?: string
    tip?: string
  }>(),
  {
    initialDogId: null,
    saving: false,
    title: '设置参考爱犬（可选）',
    placeholder: '搜索爱犬姓名或品种；清空保存即解除关联',
    tip: '参考爱犬仅用于换算示例每日喂食克数，不参与产品线配方约束，发布后自动解耦。'
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void
  (e: 'confirm', dogId: string | null): void
}>()

const selectedDogId = ref<string | null>(null)
const dogOptions = ref<DogProfile[]>([])
const dogLoading = ref(false)

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 4) return phone
  return `${digits.slice(0, 3)}****${digits.slice(-4)}`
}

function dogOwnerLabel(dog: DogProfile): string {
  const nickname = dog.ownerNickname?.trim()
  if (nickname && nickname !== '微信用户') return nickname
  const phone = dog.ownerPhone?.trim()
  if (phone) return maskPhone(phone)
  return '客户'
}

function dogAgeText(birthday?: string): string {
  if (!birthday) return ''
  const birth = new Date(birthday)
  const now = new Date()
  if (Number.isNaN(birth.getTime()) || birth > now) return ''
  const months =
    (now.getFullYear() - birth.getFullYear()) * 12 +
    (now.getMonth() - birth.getMonth())
  if (months < 0) return ''
  if (months < 12) return `${months} 个月`
  const years = Math.floor(months / 12)
  const remMonths = months % 12
  return remMonths ? `${years} 岁 ${remMonths} 个月` : `${years} 岁`
}

function dogLabel(dog: DogProfile): string {
  const parts: string[] = [dog.name || '未命名']
  const breed = dog.breedName || dog.customBreedName
  if (breed) parts.push(breed)
  if (dog.gender) parts.push(DogGenderLabels[dog.gender])
  if (dog.currentWeightKg) parts.push(`${dog.currentWeightKg}kg`)
  const ageStr = dogAgeText(dog.birthday)
  if (ageStr) parts.push(ageStr)
  const ownerText = dogOwnerLabel(dog)
  if (ownerText) parts.push(ownerText)
  return parts.filter(Boolean).join(' · ')
}

async function searchDogs(query = '') {
  dogLoading.value = true
  try {
    const res = await dogApi.list({
      search: query.trim() || undefined,
      page: 1,
      pageSize: 50
    })
    dogOptions.value = Array.isArray((res as any)?.data)
      ? (res as any).data
      : Array.isArray(res)
        ? (res as any)
        : []
  } catch {
    dogOptions.value = []
  } finally {
    dogLoading.value = false
  }
}

function handleConfirm() {
  emit('confirm', selectedDogId.value || null)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      selectedDogId.value = props.initialDogId ?? null
      void searchDogs('')
    }
  }
)
</script>

<style scoped>
.form-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}
</style>
