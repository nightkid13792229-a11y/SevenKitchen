<template>
  <view class="container">
    <!-- 步骤1：选择狗狗 -->
    <view class="section">
      <view class="section-header">
        <view class="step-badge">1</view>
        <text class="section-title">选择狗狗</text>
      </view>

      <!-- 未登录温和引导卡（不弹窗拦截） -->
      <view v-if="!isLoggedIn" class="guide-box">
        <text class="guide-title">登录后按狗狗档案精准计算</text>
        <text class="guide-desc">
          关联狗狗体重、年龄与活动量，自动算出每日所需热量和鲜食克重。
        </text>
        <button class="guide-btn" @tap="goToLogin">立即登录</button>
      </view>

      <!-- 加载狗狗中 -->
      <view v-else-if="dogsLoading && dogs.length === 0" class="inline-state">
        <text class="inline-state-text">正在加载狗狗档案...</text>
      </view>

      <!-- 已登录但无档案 -->
      <view v-else-if="dogs.length === 0" class="guide-box">
        <text class="guide-title">还没有狗狗档案</text>
        <text class="guide-desc">建档后就能按最新体重算出每天该喂多少。</text>
        <button class="guide-btn" @tap="goToCreateDog">创建狗狗档案</button>
      </view>

      <!-- 已有狗狗：选择器 + 档案摘要卡 -->
      <template v-else>
        <picker
          mode="selector"
          :range="dogs"
          range-key="name"
          :value="selectedDogIndex >= 0 ? selectedDogIndex : 0"
          @change="onDogPickerChange"
        >
          <view class="dog-selector">
            <view class="selector-button">
              <text class="selector-text">
                {{ selectedDog ? selectedDog.name : '请选择狗狗' }}
              </text>
              <text class="selector-arrow">切换 ▾</text>
            </view>
          </view>
        </picker>

        <view v-if="selectedDog" class="dog-info-card">
          <view class="dog-name-row">
            <text class="dog-name">{{ selectedDog.name }}</text>
            <text
              v-if="selectedDog.gender"
              class="dog-gender"
              :class="selectedDog.gender === 'MALE' ? 'male' : 'female'"
            >
              {{ selectedDog.gender === 'MALE' ? '♂' : '♀' }}
            </text>
          </view>
          <text class="dog-breed">{{ selectedDog.breedName || '爱犬档案' }}</text>
          <view class="dog-stats">
            <text class="stat-text">{{ selectedDog.currentWeightKg || 0 }}kg</text>
            <text class="stat-dot">·</text>
            <text class="stat-text">{{ calculateAge(selectedDog.birthday) }}</text>
            <text class="stat-dot">·</text>
            <text class="stat-text">{{ selectedDog.isNeutered ? '已绝育' : '未绝育' }}</text>
            <template v-if="selectedDog.mealsPerDay">
              <text class="stat-dot">·</text>
              <text class="stat-text">每天{{ selectedDog.mealsPerDay }}顿</text>
            </template>
          </view>
          <view class="daily-energy">
            <text class="energy-label">每日热量需求</text>
            <text class="energy-value">{{ Math.round(calculateDER()) }} kcal</text>
          </view>
        </view>
      </template>
    </view>

    <!-- 步骤2：选择口粮（默认赛文鲜食，支持切换其他狗粮） -->
    <view class="section">
      <view class="section-header">
        <view class="step-badge">2</view>
        <text class="section-title">选择计算口粮</text>
      </view>

      <view class="source-tabs">
        <view
          :class="['source-tab', { active: foodSource === 'fresh' }]"
          @tap="switchFoodSource('fresh')"
        >
          赛文鲜食
        </view>
        <view
          :class="['source-tab', { active: foodSource === 'other' }]"
          @tap="switchFoodSource('other')"
        >
          其他狗粮
        </view>
      </view>

      <!-- 模式A：直接选择本店鲜食 -->
      <view v-if="foodSource === 'fresh'" class="fresh-mode-panel">
        <text class="panel-hint">
          选一道本店鲜食，自动匹配狗狗生命阶段版本并算出每日鲜食克重。
        </text>

        <view v-if="storeRecipesLoading && storeRecipes.length === 0" class="inline-state">
          <text class="inline-state-text">正在加载本店鲜食食谱...</text>
        </view>

        <view v-else-if="storeRecipesError && storeRecipes.length === 0" class="inline-error">
          <text class="inline-error-text">{{ storeRecipesError }}</text>
          <button class="retry-pill-btn" @tap="loadStoreRecipes">重新加载</button>
        </view>

        <view v-else-if="storeRecipes.length === 0" class="inline-state">
          <text class="inline-state-text">暂无可选的鲜食食谱</text>
        </view>

        <scroll-view v-else class="store-recipe-scroll" scroll-y>
          <view class="store-recipe-list">
            <view
              v-for="recipe in storeRecipes"
              :key="recipe.id"
              :class="['store-recipe-item', { selected: selectedStoreRecipeId === recipe.id }]"
              @tap="selectStoreRecipe(recipe)"
            >
              <image
                v-if="recipe.coverImageUrl"
                class="store-recipe-thumb"
                :src="normalizeImageUrl(recipe.coverImageUrl)"
                mode="aspectFill"
              />
              <view v-else class="store-recipe-thumb-placeholder">
                <text class="thumb-initial">{{ getRecipeInitial(recipe.name) }}</text>
              </view>

              <view class="store-recipe-meta">
                <text class="store-recipe-name">{{ recipe.name }}</text>
                <text class="store-recipe-energy">
                  约 {{ formatEnergyPer100g(recipe.energyDensityKcalPerKg) }} kcal/100g
                </text>
              </view>

              <view
                :class="['store-recipe-check', { active: selectedStoreRecipeId === recipe.id }]"
              >
                <text class="store-recipe-check-text">
                  {{ selectedStoreRecipeId === recipe.id ? '已选' : '选择' }}
                </text>
              </view>
            </view>
          </view>
        </scroll-view>
      </view>

      <!-- 模式B：其他狗粮手动计算 -->
      <view v-else class="other-mode-panel">
        <view class="mode-tabs">
          <view
            :class="['tab', { active: inputMode === 'direct' }]"
            @tap="switchMode('direct')"
          >
            直接输入热量密度
          </view>
          <view
            :class="['tab', { active: inputMode === 'atwater' }]"
            @tap="switchMode('atwater')"
          >
            通过营养成分计算
          </view>
        </view>

        <!-- 直接输入热量密度模式 -->
        <view v-if="inputMode === 'direct'" class="input-group">
          <view class="input-card">
            <view class="input-item">
              <text class="input-label">热量密度值</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.energyDensity"
                placeholder="请输入热量密度值"
              />
            </view>

            <view class="input-item">
              <text class="input-label">单位</text>
              <picker
                :range="energyUnits"
                :value="energyUnitIndex"
                @change="onEnergyUnitChange"
              >
                <view class="picker-button">
                  <text>{{ energyUnits[energyUnitIndex] }}</text>
                  <text class="picker-arrow">▾</text>
                </view>
              </picker>
            </view>
          </view>
        </view>

        <!-- 阿特沃特公式模式 -->
        <view v-if="inputMode === 'atwater'" class="input-group">
          <view class="input-card">
            <view class="input-item">
              <text class="input-label">蛋白质占比 (%)</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.protein"
                placeholder="0"
                @input="calculateAtwater"
              />
            </view>

            <view class="input-item">
              <text class="input-label">脂肪占比 (%)</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.fat"
                placeholder="0"
                @input="calculateAtwater"
              />
            </view>

            <view class="input-item">
              <text class="input-label">水分 (%)</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.moisture"
                placeholder="0"
                @input="calculateAtwater"
              />
            </view>

            <view class="input-item">
              <text class="input-label">灰分 (%)</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.ash"
                placeholder="0"
                @input="calculateAtwater"
              />
            </view>

            <view class="input-item">
              <text class="input-label">纤维 (%)</text>
              <input
                class="input-field"
                type="digit"
                v-model="foodInfo.fiber"
                placeholder="0"
                @input="calculateAtwater"
              />
            </view>

            <view class="input-item readonly">
              <text class="input-label">碳水化合物（自动）</text>
              <input
                class="input-field readonly"
                type="digit"
                :value="calculatedCarbs.toFixed(1)"
                disabled
              />
            </view>

            <view class="input-item readonly">
              <text class="input-label">热量密度（自动）</text>
              <input
                class="input-field readonly"
                type="digit"
                :value="calculatedEnergy.toFixed(0)"
                disabled
              />
              <text class="unit-text">kcal/100g</text>
            </view>
          </view>
        </view>

        <!-- 喂食设置 -->
        <view class="input-group">
          <view class="input-card">
            <view class="input-item">
              <text class="input-label">每天喂食次数</text>
              <input
                class="input-field"
                type="number"
                v-model="foodInfo.mealsPerDay"
                placeholder="默认2次"
              />
              <text class="unit-text">次/天</text>
            </view>
          </view>
        </view>

        <button class="calculate-btn" @tap="calculate">开始计算</button>
      </view>
    </view>

    <!-- 赛文鲜食计算结果与一键订购 -->
    <view v-if="foodSource === 'fresh' && selectedDog && selectedStoreRecipe" class="section">
      <view class="section-header">
        <view class="step-badge step-badge--gold">3</view>
        <text class="section-title">推荐鲜食方案</text>
      </view>

      <view v-if="freshCalcLoading" class="inline-state">
        <text class="inline-state-text">正在为 {{ selectedDog.name }} 计算每日鲜食克重...</text>
      </view>

      <view v-else-if="freshCalcError" class="inline-error">
        <text class="inline-error-text">{{ freshCalcError }}</text>
        <button class="retry-pill-btn" @tap="retryFreshFoodCalculation">重新计算</button>
      </view>

      <view v-else-if="freshFoodCalc" class="result-card">
        <view class="result-top-row">
          <text class="result-recipe-name">{{ freshFoodCalc.recipeName }}</text>
          <text v-if="freshFoodCalc.lifeStageLabel" class="result-stage-tag">
            {{ freshFoodCalc.lifeStageMatched ? `已匹配 ${freshFoodCalc.lifeStageLabel}` : `${freshFoodCalc.lifeStageLabel}版` }}
          </text>
        </view>

        <view class="result-item">
          <text class="result-label">每日推荐鲜食</text>
          <text class="result-value highlight">{{ freshFoodCalc.dailyIntakeG }} g</text>
        </view>

        <view class="result-item">
          <text class="result-label">每顿喂食重量</text>
          <view class="result-value-group">
            <text class="result-value highlight">{{ freshFoodCalc.perMealIntakeG }} g</text>
            <text class="result-inline-note">每天 {{ freshFoodCalc.mealsPerDay }} 顿</text>
          </view>
        </view>

        <view class="result-item result-item--last">
          <text class="result-label">每日食物热量</text>
          <text class="result-value">{{ freshFoodCalc.dailyKcal }} kcal</text>
        </view>

        <view v-if="freshFoodCalc.treatDeduction > 0" class="result-subnote">
          每日总需求 {{ freshFoodCalc.totalDer }} kcal，已扣除零食 {{ freshFoodCalc.treatDeduction }} kcal
        </view>

        <view class="result-tip">
          按 {{ selectedDog.name }} 当前体重档案与所选食谱热量密度自动换算，建议配合电子秤称量。
        </view>

        <view class="result-actions">
          <button class="btn-order-primary" @tap="goOrderWithFreshPlan">
            按此方案去订购
          </button>
          <button class="btn-detail-secondary" @tap="goDetailWithFreshPlan">
            查看食谱详情
          </button>
        </view>
      </view>
    </view>

    <!-- 其他狗粮计算结果 -->
    <view v-if="foodSource === 'other' && result" class="section">
      <view class="section-header">
        <view class="step-badge step-badge--gold">3</view>
        <text class="section-title">计算结果</text>
      </view>

      <view class="result-card">
        <view class="result-item">
          <text class="result-label">每日热量需求</text>
          <text class="result-value">{{ Math.round(result.dailyEnergyNeed) }} kcal</text>
        </view>

        <view class="result-item">
          <text class="result-label">每日狗粮重量</text>
          <text class="result-value highlight">{{ result.dailyFoodWeight.toFixed(0) }} g</text>
        </view>

        <view class="result-item result-item--last">
          <text class="result-label">每顿狗粮重量</text>
          <view class="result-value-group">
            <text class="result-value highlight">{{ result.perMealFoodWeight.toFixed(0) }} g</text>
            <text class="result-inline-note">每天 {{ foodInfo.mealsPerDay || 2 }} 顿</text>
          </view>
        </view>

        <view class="result-tip">
          建议使用电子秤准确称量，换粮或体重变化时请及时重新计算。
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request, getToken } from '../../utils/api'
import { normalizeImageUrl } from '../../utils/config'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { setPendingLoginRedirect } from '../../utils/login-intent'

interface DogProfile {
  id: string
  name: string
  gender?: string
  breedName?: string
  birthday?: string
  currentWeightKg?: number
  isNeutered?: boolean
  mealsPerDay?: number
  der?: number
}

interface EnergyCalculation {
  rer: number
  der: number
  finalFoodKcal: number
  treatDeduction: number
  isTreatCapped: boolean
  calcDetails?: {
    weightKg: number
    ageMonths: number
    sizeClass: string
    lifeStage: string
    stageFactor: number
    bcsMultiplier: number
    isNeutered: boolean
    activityLevel: string
    treatMode: string
    treatLevel?: string
    treatPercentage?: number
  }
}

interface StoreRecipeSummary {
  id: string
  name: string
  coverImageUrl?: string
  energyDensityKcalPerKg?: number
  seriesId?: string
}

interface FreshFoodCalcResult {
  matchedRecipeId: string
  recipeName: string
  lifeStageLabel: string
  lifeStageMatched: boolean
  dailyKcal: number
  totalDer: number
  treatDeduction: number
  dailyIntakeG: number
  perMealIntakeG: number
  mealsPerDay: number
}

interface FoodInfo {
  inputMode: 'direct' | 'atwater'
  energyDensity?: number
  energyUnit?: string
  protein?: number
  fat?: number
  moisture?: number
  ash?: number
  fiber?: number
  mealsPerDay?: number
}

interface CalculationResult {
  dailyEnergyNeed: number
  dailyFoodWeight: number
  perMealFoodWeight: number
  foodCalories: number
}

const CALCULATE_PORTION_PATH = '/pages/calculate-portion/index'

const isLoggedIn = ref(Boolean(getToken()))
const dogs = ref<DogProfile[]>([])
const dogsLoading = ref(false)
const selectedDog = ref<DogProfile | null>(null)
const selectedDogIndex = ref<number>(-1)

const foodSource = ref<'fresh' | 'other'>('fresh')
const inputMode = ref<'direct' | 'atwater'>('direct')

const storeRecipes = ref<StoreRecipeSummary[]>([])
const storeRecipesLoading = ref(false)
const storeRecipesError = ref('')
const selectedStoreRecipeId = ref('')

const freshFoodCalc = ref<FreshFoodCalcResult | null>(null)
const freshCalcLoading = ref(false)
const freshCalcError = ref('')
let freshCalcRequestSeq = 0
let hasInitialized = false

const foodInfo = ref<FoodInfo>({
  inputMode: 'direct',
  energyDensity: undefined,
  energyUnit: 'kcal/100g',
  protein: undefined,
  fat: undefined,
  moisture: undefined,
  ash: undefined,
  fiber: undefined,
  mealsPerDay: 2,
})

const energyUnits = [
  'kcal/100g',
  'kJ/100g',
  'kcal/kg',
  'kJ/kg',
  'kcal/cup',
]
const energyUnitIndex = ref<number>(0)

const result = ref<CalculationResult | null>(null)
const energyCalculation = ref<EnergyCalculation | null>(null)

const calculatedCarbs = ref<number>(0)
const calculatedEnergy = ref<number>(0)

const selectedStoreRecipe = computed<StoreRecipeSummary | null>(() => {
  if (!selectedStoreRecipeId.value) return null
  return (
    storeRecipes.value.find((item) => item.id === selectedStoreRecipeId.value) ||
    null
  )
})

onMounted(async () => {
  hasInitialized = true
  isLoggedIn.value = Boolean(getToken())
  const tasks: Promise<unknown>[] = [loadStoreRecipes()]
  if (isLoggedIn.value) {
    tasks.push(loadDogs())
  }
  await Promise.all(tasks)
})

/**
 * 从登录页或建档页返回时同步最新登录状态与狗狗档案
 */
onShow(() => {
  const loggedInNow = Boolean(getToken())
  if (!loggedInNow) {
    isLoggedIn.value = false
    dogs.value = []
    selectedDog.value = null
    selectedDogIndex.value = -1
    energyCalculation.value = null
    freshFoodCalc.value = null
    return
  }

  const wasLoggedOut = !isLoggedIn.value
  isLoggedIn.value = true

  if (!hasInitialized) return

  if (wasLoggedOut || dogs.value.length === 0 || hasInitialized) {
    void loadDogs()
  }
  if (storeRecipes.value.length === 0 && !storeRecipesLoading.value) {
    void loadStoreRecipes()
  }
})

function goToLogin(): void {
  setPendingLoginRedirect(CALCULATE_PORTION_PATH)
  uni.navigateTo({
    url: `/pages/login/index?redirect=${encodeURIComponent(CALCULATE_PORTION_PATH)}`,
  })
}

function goToCreateDog(): void {
  navigateToDogCreate({ source: 'calculator' })
}

async function loadDogs(): Promise<void> {
  if (!getToken()) return
  dogsLoading.value = true
  try {
    const res = await request({
      url: '/dogs',
      method: 'GET',
      quiet: true,
    })

    if (res.code === 0 && res.data) {
      const list: DogProfile[] = Array.isArray(res.data) ? res.data : []
      dogs.value = list

      if (list.length > 0) {
        const cachedDogId = String(uni.getStorageSync('dogId') || '')
        const currentSelectedId = selectedDog.value?.id || cachedDogId
        const matchIndex = list.findIndex((dog) => dog.id === currentSelectedId)
        await selectDog(matchIndex >= 0 ? matchIndex : 0)
      } else {
        selectedDog.value = null
        selectedDogIndex.value = -1
        energyCalculation.value = null
        freshFoodCalc.value = null
      }
    }
  } catch (err) {
    console.error('[CalculatePortion] Failed to load dogs:', err)
    if (!getToken()) {
      isLoggedIn.value = false
      return
    }
    uni.showToast({
      title: '加载狗狗档案失败',
      icon: 'none',
    })
  } finally {
    dogsLoading.value = false
  }
}

async function loadStoreRecipes(): Promise<void> {
  storeRecipesLoading.value = true
  storeRecipesError.value = ''
  try {
    const res: any = await request({
      url: '/recipes',
      method: 'GET',
      data: { page: 1, pageSize: 50 },
      quiet: true,
      suppressErrorToast: true,
    })

    if (res.code === 0 && res.data) {
      const rawList = Array.isArray(res.data.data)
        ? res.data.data
        : Array.isArray(res.data)
          ? res.data
          : []
      storeRecipes.value = rawList
        .filter((item: any) => Boolean(item?.id && item?.name))
        .map((item: any) => ({
          id: String(item.id),
          name: String(item.name),
          coverImageUrl: item.coverImageUrl || undefined,
          energyDensityKcalPerKg: Number(item.energyDensityKcalPerKg) || 0,
          seriesId: item.seriesId || undefined,
        }))

      if (storeRecipes.value.length > 0) {
        const stillExists = storeRecipes.value.some(
          (item) => item.id === selectedStoreRecipeId.value,
        )
        if (!stillExists) {
          selectedStoreRecipeId.value = storeRecipes.value[0].id
        }
        if (foodSource.value === 'fresh' && selectedDog.value) {
          void calculateFreshFoodPortion()
        }
      }
    } else {
      storeRecipesError.value = '加载本店鲜食失败，请稍后重试'
    }
  } catch (err) {
    console.error('[CalculatePortion] Failed to load store recipes:', err)
    storeRecipesError.value = '网络不太顺畅，暂时无法加载鲜食列表'
  } finally {
    storeRecipesLoading.value = false
  }
}

function onDogPickerChange(e: any): void {
  if (dogs.value.length === 0) {
    goToCreateDog()
    return
  }

  const index = Number(e.detail.value)
  if (Number.isFinite(index) && index >= 0 && index < dogs.value.length) {
    void selectDog(index)
  }
}

async function selectDog(index: number): Promise<void> {
  const dog = dogs.value[index]
  if (!dog) return

  selectedDogIndex.value = index
  selectedDog.value = dog
  result.value = null
  energyCalculation.value = null

  if (dog.mealsPerDay && dog.mealsPerDay > 0) {
    foodInfo.value.mealsPerDay = dog.mealsPerDay
  }

  try {
    uni.setStorageSync('dogId', dog.id)
  } catch (err) {
    // ignore storage errors
  }

  await loadEnergyCalculation()

  if (foodSource.value === 'fresh' && selectedStoreRecipe.value) {
    await calculateFreshFoodPortion()
  }
}

async function loadEnergyCalculation(): Promise<void> {
  if (!selectedDog.value) return
  const dogId = selectedDog.value.id

  try {
    const res = await request({
      url: `/dogs/${dogId}/energy-calculation`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })

    if (res.code === 0 && res.data && selectedDog.value?.id === dogId) {
      energyCalculation.value = res.data
    }
  } catch (err) {
    console.error('[CalculatePortion] Failed to load energy calculation:', err)
  }
}

function switchFoodSource(source: 'fresh' | 'other'): void {
  if (foodSource.value === source) return
  foodSource.value = source

  if (source === 'fresh') {
    if (storeRecipes.value.length === 0 && !storeRecipesLoading.value) {
      void loadStoreRecipes()
    } else if (selectedDog.value && selectedStoreRecipe.value && !freshFoodCalc.value) {
      void calculateFreshFoodPortion()
    }
  }
}

function selectStoreRecipe(recipe: StoreRecipeSummary): void {
  selectedStoreRecipeId.value = recipe.id
  if (selectedDog.value) {
    void calculateFreshFoodPortion()
  }
}

async function calculateFreshFoodPortion(): Promise<void> {
  const dog = selectedDog.value
  const recipe = selectedStoreRecipe.value
  if (!dog || !recipe || !getToken()) return

  const requestSeq = ++freshCalcRequestSeq
  freshCalcLoading.value = true
  freshCalcError.value = ''

  try {
    let matchedRecipeId = recipe.id
    let recipeName = recipe.name
    let lifeStageLabel = ''
    let lifeStageMatched = false

    try {
      const detailRes: any = await request({
        url: `/recipes/${recipe.id}`,
        method: 'GET',
        data: { dogId: dog.id },
        quiet: true,
        suppressErrorToast: true,
      })

      if (requestSeq !== freshCalcRequestSeq) return

      if (detailRes?.code === 0 && detailRes.data) {
        matchedRecipeId =
          String(detailRes.data.selectedRecipeId || detailRes.data.id || recipe.id)
        recipeName = String(detailRes.data.name || recipe.name)
        lifeStageLabel = String(detailRes.data.selectedLifeStageLabel || '')
        const matchInfo = detailRes.data.lifeStageMatch
        const matchType = String(matchInfo?.matchType || '').toUpperCase()
        lifeStageMatched = Boolean(
          lifeStageLabel &&
            matchInfo &&
            matchInfo.matched !== false &&
            matchType !== 'MISMATCH' &&
            matchType !== 'UNAVAILABLE' &&
            matchType !== 'LEGACY',
        )
      }
    } catch (detailErr) {
      console.warn('[CalculatePortion] Recipe life-stage match fallback:', detailErr)
    }

    const calcRes: any = await request({
      url: `/dogs/${dog.id}/calc-for-recipe`,
      method: 'POST',
      data: { recipeId: matchedRecipeId },
      quiet: true,
      suppressErrorToast: true,
    })

    if (requestSeq !== freshCalcRequestSeq) return

    if (calcRes?.code === 0 && calcRes.data) {
      const data = calcRes.data
      const mealsPerDay = Number(data.mealsPerDay) || dog.mealsPerDay || 2
      const perMealIntakeG = Math.round(Number(data.perMealIntakeG) || 0)
      const dailyIntakeG =
        Math.round(Number(data.dailyIntakeG) || 0) || perMealIntakeG * mealsPerDay

      freshFoodCalc.value = {
        matchedRecipeId,
        recipeName,
        lifeStageLabel,
        lifeStageMatched,
        dailyKcal: Math.round(Number(data.finalFoodKcal || data.totalDer) || calculateDER()),
        totalDer: Math.round(Number(data.totalDer) || calculateDER()),
        treatDeduction: Math.round(Number(data.treatDeduction) || 0),
        dailyIntakeG,
        perMealIntakeG,
        mealsPerDay,
      }
    } else {
      freshFoodCalc.value = null
      freshCalcError.value = '饭量计算失败，请稍后重试'
    }
  } catch (err) {
    if (requestSeq !== freshCalcRequestSeq) return
    console.error('[CalculatePortion] Failed to calc fresh food portion:', err)
    freshFoodCalc.value = null
    if (!getToken()) {
      isLoggedIn.value = false
      return
    }
    freshCalcError.value = '网络不太顺畅，饭量计算未能完成'
  } finally {
    if (requestSeq === freshCalcRequestSeq) {
      freshCalcLoading.value = false
    }
  }
}

function retryFreshFoodCalculation(): void {
  void calculateFreshFoodPortion()
}

function goOrderWithFreshPlan(): void {
  if (!freshFoodCalc.value || !selectedDog.value) return
  const recipeIdParam = encodeURIComponent(freshFoodCalc.value.matchedRecipeId)
  const dogIdParam = encodeURIComponent(selectedDog.value.id)
  uni.navigateTo({
    url: `/pages/recipe-order/index?recipeId=${recipeIdParam}&dogId=${dogIdParam}`,
  })
}

function goDetailWithFreshPlan(): void {
  if (!freshFoodCalc.value || !selectedDog.value) return
  const recipeIdParam = encodeURIComponent(freshFoodCalc.value.matchedRecipeId)
  const dogIdParam = encodeURIComponent(selectedDog.value.id)
  uni.navigateTo({
    url: `/pages/recipe-detail/index?recipeId=${recipeIdParam}&dogId=${dogIdParam}`,
  })
}

function formatEnergyPer100g(energyDensityKcalPerKg?: number): number {
  const val = Number(energyDensityKcalPerKg) || 0
  return val > 0 ? Math.round(val / 10) : 0
}

function getRecipeInitial(name?: string): string {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1) : '鲜'
}

// 切换其他狗粮输入模式
function switchMode(mode: 'direct' | 'atwater'): void {
  inputMode.value = mode
  foodInfo.value.inputMode = mode
  result.value = null
}

function onEnergyUnitChange(e: any): void {
  energyUnitIndex.value = e.detail.value
  foodInfo.value.energyUnit = energyUnits[e.detail.value]
}

function calculateAtwater(): void {
  const protein = Number(foodInfo.value.protein) || 0
  const fat = Number(foodInfo.value.fat) || 0
  const moisture = Number(foodInfo.value.moisture) || 0
  const ash = Number(foodInfo.value.ash) || 0
  const fiber = Number(foodInfo.value.fiber) || 0

  calculatedCarbs.value = Math.max(0, 100 - protein - fat - moisture - ash - fiber)

  const energyPer100g =
    protein * 4 +
    fat * 9 +
    calculatedCarbs.value * 4 +
    fiber * 0

  calculatedEnergy.value = energyPer100g
}

function normalizeEnergyDensity(value: number, unit: string): number {
  const conversions: Record<string, number> = {
    'kcal/100g': 1,
    'kJ/100g': 1 / 4.184,
    'kcal/kg': 1 / 10,
    'kJ/kg': 1 / 41.84,
    'kcal/cup': 1 / 10,
  }

  const factor = conversions[unit] || 1
  return value * factor
}

function calculateDER(): number {
  if (!selectedDog.value) return 0

  if (energyCalculation.value) {
    return energyCalculation.value.der
  }

  if (selectedDog.value.der) {
    return selectedDog.value.der
  }

  const weight = selectedDog.value.currentWeightKg || 0
  if (weight <= 0) return 0

  const rer = 70 * Math.pow(weight, 0.75)
  const multiplier = selectedDog.value.isNeutered ? 1.6 : 1.8
  return Math.round(rer * multiplier)
}

function calculateAge(birthday?: string): string {
  if (!birthday) return '年龄未填'
  const birth = new Date(birthday)
  if (Number.isNaN(birth.getTime())) return '年龄未填'

  const now = new Date()
  const months = Math.max(
    0,
    Math.floor((now.getTime() - birth.getTime()) / (1000 * 60 * 60 * 24 * 30)),
  )

  if (months < 12) {
    return `${months}个月`
  }
  const years = Math.floor(months / 12)
  return `${years}岁`
}

function calculate(): void {
  if (!isLoggedIn.value) {
    goToLogin()
    return
  }

  if (!selectedDog.value) {
    uni.showToast({
      title: '请先选择狗狗',
      icon: 'none',
    })
    return
  }

  if (inputMode.value === 'direct') {
    if (!foodInfo.value.energyDensity || foodInfo.value.energyDensity <= 0) {
      uni.showToast({
        title: '请输入有效的热量密度',
        icon: 'none',
      })
      return
    }
  } else {
    calculateAtwater()

    const protein = Number(foodInfo.value.protein) || 0
    const fat = Number(foodInfo.value.fat) || 0
    const moisture = Number(foodInfo.value.moisture) || 0
    const ash = Number(foodInfo.value.ash) || 0
    const fiber = Number(foodInfo.value.fiber) || 0

    const total = protein + fat + moisture + ash + fiber

    if (total > 100) {
      uni.showToast({
        title: '营养成分总和不能超过100%',
        icon: 'none',
      })
      return
    }

    const hasValidInput = protein > 0 || fat > 0 || moisture > 0 || ash > 0 || fiber > 0

    if (!hasValidInput) {
      uni.showToast({
        title: '请至少填写一项营养成分',
        icon: 'none',
      })
      return
    }

    if (calculatedEnergy.value <= 0) {
      uni.showToast({
        title: '营养成分数据无效，请检查输入',
        icon: 'none',
      })
      return
    }
  }

  const dailyEnergyNeed = calculateDER()
  if (!Number.isFinite(dailyEnergyNeed) || dailyEnergyNeed <= 0) {
    uni.showToast({
      title: '当前体重数据异常，请先完善狗狗档案',
      icon: 'none',
    })
    return
  }

  const rawMealsInput = foodInfo.value.mealsPerDay
  const parsedMeals =
    rawMealsInput === undefined ||
    rawMealsInput === null ||
    String(rawMealsInput).trim() === ''
      ? 2
      : Number(rawMealsInput)
  if (!Number.isFinite(parsedMeals) || parsedMeals < 1) {
    uni.showToast({
      title: '请输入每天喂食次数（至少1次）',
      icon: 'none',
    })
    return
  }
  const mealsPerDay = Math.round(parsedMeals)

  let foodCalories: number
  if (inputMode.value === 'direct') {
    foodCalories = normalizeEnergyDensity(
      foodInfo.value.energyDensity!,
      foodInfo.value.energyUnit!,
    )
  } else {
    foodCalories = calculatedEnergy.value
  }

  const dailyFoodWeight = (dailyEnergyNeed / foodCalories) * 100
  const perMealFoodWeight = dailyFoodWeight / mealsPerDay

  result.value = {
    dailyEnergyNeed,
    dailyFoodWeight,
    perMealFoodWeight,
    foodCalories,
  }
}
</script>

<style scoped>
.container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 24rpx;
  padding-bottom: calc(56rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.section {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  padding: 28rpx 26rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 8rpx 28rpx rgba(30, 46, 36, 0.05);
}

.section-header {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-bottom: 22rpx;
}

.step-badge {
  width: 40rpx;
  height: 40rpx;
  border-radius: 20rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 24rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.step-badge--gold {
  background: #f6efe0;
  border: 1rpx solid #e2cfa6;
  color: #8a6b33;
}

.section-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

/* 温和引导卡（未登录 / 无档案） */
.guide-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding: 36rpx 24rpx;
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 20rpx;
}

.guide-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.guide-desc {
  font-size: 24rpx;
  color: #6b6653;
  text-align: center;
  line-height: 1.6;
}

.guide-btn {
  margin-top: 12rpx;
  padding: 0 44rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #f3eddd;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  border-radius: 999rpx;
}

.guide-btn::after {
  border: none;
}

/* 狗狗选择器 */
.dog-selector {
  margin-bottom: 20rpx;
}

.selector-button {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 16rpx;
  padding: 22rpx 24rpx;
}

.selector-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
}

.selector-arrow {
  font-size: 24rpx;
  color: #6b6653;
}

/* 狗狗信息卡片 */
.dog-info-card {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.35);
  border-radius: 20rpx;
  padding: 26rpx;
  color: #f3eddd;
}

.dog-name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 8rpx;
}

.dog-name {
  font-size: 32rpx;
  font-weight: 700;
  color: #f3eddd;
}

.dog-gender {
  font-size: 28rpx;
  font-weight: 700;
}

.dog-gender.male {
  color: #d8bc85;
}

.dog-gender.female {
  color: #e4b59f;
}

.dog-breed {
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.82);
  margin-bottom: 12rpx;
  display: block;
}

.dog-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10rpx;
}

.stat-text,
.stat-dot {
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.88);
}

.daily-energy {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid rgba(216, 188, 133, 0.28);
}

.energy-label {
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.86);
}

.energy-value {
  font-size: 34rpx;
  font-weight: 700;
  color: #f1dfb6;
}

/* 顶层口粮切换（赛文鲜食 / 其他狗粮） */
.source-tabs {
  display: flex;
  background: #eef2e4;
  border: 1rpx solid #dde3cd;
  border-radius: 999rpx;
  padding: 6rpx;
  margin-bottom: 22rpx;
}

.source-tab {
  flex: 1;
  text-align: center;
  padding: 16rpx 12rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #6b6653;
  border-radius: 999rpx;
}

.source-tab.active {
  background: #1e3a2f;
  color: #f3eddd;
  box-shadow: 0 4rpx 12rpx rgba(30, 58, 47, 0.16);
}

/* 赛文鲜食选择面板 */
.panel-hint {
  display: block;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
  margin-bottom: 18rpx;
}

.inline-state {
  padding: 36rpx 20rpx;
  text-align: center;
}

.inline-state-text {
  font-size: 26rpx;
  color: #6b6653;
}

.inline-error {
  padding: 28rpx 20rpx;
  background: #fdf2ef;
  border: 1rpx solid #efd3cb;
  border-radius: 18rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}

.inline-error-text {
  font-size: 26rpx;
  color: #b4553f;
  text-align: center;
}

.retry-pill-btn {
  height: 64rpx;
  line-height: 64rpx;
  padding: 0 36rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 24rpx;
  font-weight: 600;
}

.retry-pill-btn::after {
  border: none;
}

.store-recipe-scroll {
  max-height: 520rpx;
}

.store-recipe-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.store-recipe-item {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 16rpx 18rpx;
  background: #f2f4ea;
  border: 2rpx solid #dde3cd;
  border-radius: 18rpx;
}

.store-recipe-item.selected {
  background: #eef4ec;
  border-color: #1e3a2f;
}

.store-recipe-thumb {
  width: 84rpx;
  height: 84rpx;
  border-radius: 14rpx;
  background: #e5e8d4;
  flex-shrink: 0;
}

.store-recipe-thumb-placeholder {
  width: 84rpx;
  height: 84rpx;
  border-radius: 14rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.thumb-initial {
  font-size: 32rpx;
  font-weight: 700;
  color: #f3eddd;
}

.store-recipe-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.store-recipe-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
  line-height: 1.35;
}

.store-recipe-energy {
  font-size: 22rpx;
  color: #6b6653;
}

.store-recipe-check {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid #dde3cd;
  flex-shrink: 0;
}

.store-recipe-check.active {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.store-recipe-check-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #6b6653;
}

.store-recipe-check.active .store-recipe-check-text {
  color: #f3eddd;
}

/* 其他狗粮子模式切换 */
.mode-tabs {
  display: flex;
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 14rpx;
  padding: 6rpx;
  margin-bottom: 20rpx;
}

.tab {
  flex: 1;
  text-align: center;
  padding: 14rpx 12rpx;
  font-size: 24rpx;
  color: #6b6653;
  border-radius: 10rpx;
}

.tab.active {
  background: #fbfcf7;
  color: #1e3a2f;
  font-weight: 700;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.08);
}

/* 输入组 */
.input-group {
  margin-bottom: 20rpx;
}

.input-card {
  background: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 18rpx;
  padding: 20rpx;
}

.input-item {
  display: flex;
  align-items: center;
  margin-bottom: 18rpx;
}

.input-item:last-child {
  margin-bottom: 0;
}

.input-label {
  font-size: 26rpx;
  color: #6b6653;
  width: 230rpx;
  flex-shrink: 0;
}

.input-field {
  flex: 1;
  background: #fbfcf7;
  border: 1rpx solid #dde3cd;
  border-radius: 12rpx;
  padding: 16rpx 20rpx;
  font-size: 28rpx;
  color: #26261f;
}

.input-field.readonly {
  background: #e9ede0;
  color: #6b6653;
}

.picker-button {
  flex: 1;
  background: #fbfcf7;
  border: 1rpx solid #dde3cd;
  border-radius: 12rpx;
  padding: 16rpx 20rpx;
  font-size: 28rpx;
  color: #26261f;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.picker-arrow {
  font-size: 24rpx;
  color: #8c8670;
}

.unit-text {
  font-size: 24rpx;
  color: #8c8670;
  margin-left: 12rpx;
}

/* 计算按钮 */
.calculate-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.55);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 30rpx;
  font-weight: 700;
  margin-top: 8rpx;
}

.calculate-btn::after {
  border: none;
}

/* 结果卡片（柔和香槟金底，高对比度易读） */
.result-card {
  background: linear-gradient(160deg, #fdf8ee 0%, #f6efe0 100%);
  border: 1rpx solid #e2cfa6;
  border-radius: 20rpx;
  padding: 28rpx 26rpx;
}

.result-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12rpx;
  padding-bottom: 20rpx;
  margin-bottom: 20rpx;
  border-bottom: 1rpx solid rgba(176, 141, 79, 0.25);
}

.result-recipe-name {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.result-stage-tag {
  font-size: 22rpx;
  font-weight: 600;
  color: #8a6b33;
  background: #fbfcf7;
  border: 1rpx solid #e2cfa6;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
}

.result-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20rpx;
  padding-bottom: 20rpx;
  border-bottom: 1rpx solid rgba(176, 141, 79, 0.2);
}

.result-item--last {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: none;
}

.result-label {
  font-size: 26rpx;
  color: #5b5645;
}

.result-value-group {
  display: flex;
  align-items: baseline;
  gap: 10rpx;
}

.result-value {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.result-value.highlight {
  font-size: 40rpx;
  color: #b4553f;
}

.result-inline-note {
  font-size: 22rpx;
  color: #8a6b33;
}

.result-subnote {
  margin-top: 16rpx;
  font-size: 22rpx;
  color: #8a6b33;
  line-height: 1.5;
}

.result-tip {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.6;
  margin-top: 20rpx;
  padding: 16rpx 18rpx;
  background: rgba(251, 252, 247, 0.82);
  border: 1rpx solid rgba(226, 207, 166, 0.7);
  border-radius: 14rpx;
}

.result-actions {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-top: 24rpx;
}

.btn-order-primary {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.6);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 30rpx;
  font-weight: 700;
}

.btn-order-primary::after {
  border: none;
}

.btn-detail-secondary {
  width: 100%;
  height: 78rpx;
  line-height: 78rpx;
  background: #fbfcf7;
  border: 1rpx solid #dde3cd;
  color: #1e3a2f;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
}

.btn-detail-secondary::after {
  border: none;
}
</style>
