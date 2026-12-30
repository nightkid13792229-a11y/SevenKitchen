<template>
  <view class="planner-page">
    <!-- ==================== 未登录 / 无档案温和引导 ==================== -->
    <view v-if="!isLoggedIn" class="pl-card pl-guide">
      <SynergyIcon name="scale" color="#1E3A2F" :size="36" />
      <text class="pl-guide__title">登录后按狗狗档案精准算克数</text>
      <text class="pl-guide__desc">
        结合狗狗体态与体重计划，算出每天鲜食、狗粮与零食克数。
      </text>
      <button class="pl-btn pl-btn--pine" @tap="goToLogin">立即登录</button>
    </view>

    <view v-else-if="dogsLoading && dogs.length === 0" class="pl-card pl-state">
      <text class="pl-state__text">正在加载狗狗档案...</text>
    </view>

    <view v-else-if="dogs.length === 0" class="pl-card pl-guide">
      <SynergyIcon name="scale" color="#1E3A2F" :size="36" />
      <text class="pl-guide__title">还没有狗狗档案</text>
      <text class="pl-guide__desc">建档后即可算出每天该盛多少克。</text>
      <button class="pl-btn pl-btn--pine" @tap="goToCreateDog">创建狗狗档案</button>
    </view>

    <template v-else>
      <!-- ==================== 1. 顶部深松绿结论卡（结论前置 · 三样克数一眼看清） ==================== -->
      <view class="pl-hero">
        <view class="pl-hero__top">
          <picker
            mode="selector"
            :range="dogs"
            range-key="name"
            :value="selectedDogIndex >= 0 ? selectedDogIndex : 0"
            @change="onDogPickerChange"
          >
            <view class="pl-dog-pill">
              <text class="pl-dog-pill__name">{{ selectedDog ? selectedDog.name : '选择狗狗' }}</text>
              <text v-if="selectedDog?.currentWeightKg" class="pl-dog-pill__wt">
                {{ selectedDog.currentWeightKg }}kg
              </text>
              <SynergyIcon name="chevron" color="#D5E4DA" :size="18" />
            </view>
          </picker>

          <view class="pl-plan-badge" :class="{ 'pl-plan-badge--active': isPlanApplied }">
            <text class="pl-plan-badge__text">{{ planHeroBadgeText }}</text>
          </view>
        </view>

        <!-- 三大克数结论直出 -->
        <view class="pl-hero__grid">
          <view class="pl-hero__col">
            <text class="pl-hero__col-label">鲜食</text>
            <view class="pl-hero__col-num-row">
              <text class="pl-hero__col-num">{{ feedingMode === 'kibble' ? 0 : plannedFreshDailyG }}</text>
              <text class="pl-hero__col-unit">g</text>
            </view>
            <text class="pl-hero__col-sub">
              {{
                feedingMode === 'kibble'
                  ? '纯狗粮模式'
                  : hasExactFreshDensity
                    ? `${plannedFreshPerMealG}g/顿`
                    : `${plannedFreshPerMealG}g/顿 · 按常规鲜食估算`
              }}
            </text>
          </view>

          <view class="pl-hero__col">
            <text class="pl-hero__col-label">商品狗粮</text>
            <view class="pl-hero__col-num-row">
              <text class="pl-hero__col-num">{{ feedingMode === 'fresh' ? 0 : kibbleDailyG }}</text>
              <text class="pl-hero__col-unit">g</text>
            </view>
            <text class="pl-hero__col-sub">
              {{ feedingMode === 'fresh' ? '纯鲜食模式' : kibbleDailyG > 0 ? `${kibblePerMealG}g/顿` : '待填热量' }}
            </text>
          </view>

          <view class="pl-hero__col">
            <text class="pl-hero__col-label">{{ treatPortion.shortName }}</text>
            <view class="pl-hero__col-num-row">
              <text class="pl-hero__col-num pl-hero__col-num--gold">
                {{ treatPortion.gramsCap > 0 ? `≤${treatPortion.gramsCap}` : '0' }}
              </text>
              <text class="pl-hero__col-unit pl-hero__col-unit--gold">g</text>
            </view>
            <text class="pl-hero__col-sub">{{ Math.round(effectiveTreatKcal) }} kcal</text>
          </view>
        </view>

        <!-- 底部简洁总热量行 + 三色比例条 -->
        <view class="pl-hero__meta">
          <text class="pl-hero__meta-text">
            每日目标 {{ Math.round(grossTargetKcal) }} kcal · {{ safeMealsPerDay }} 顿/天<template v-if="isPlanApplied && baselineDiffText"> · {{ baselineDiffText }}</template>
          </text>
          <text v-if="cloudSyncStateText" class="pl-hero__sync">{{ cloudSyncStateText }}</text>
        </view>

        <view class="pl-bar">
          <view
            v-if="freshSharePercent > 0"
            class="pl-bar__seg pl-bar__seg--fresh"
            :style="{ width: `${freshSharePercent}%` }"
          />
          <view
            v-if="kibbleSharePercent > 0"
            class="pl-bar__seg pl-bar__seg--kibble"
            :style="{ width: `${kibbleSharePercent}%` }"
          />
          <view
            v-if="treatSharePercent > 0"
            class="pl-bar__seg pl-bar__seg--treat"
            :style="{ width: `${treatSharePercent}%` }"
          />
        </view>
      </view>

      <!-- ==================== 2. 正餐搭配卡（混喂 / 纯鲜食 / 纯狗粮） ==================== -->
      <view class="pl-card">
        <view class="pl-card__head">
          <text class="pl-card__title">正餐搭配</text>
          <view class="pl-seg">
            <text
              class="pl-seg__item"
              :class="{ active: feedingMode === 'mixed' }"
              @tap="switchFeedingMode('mixed')"
            >混合喂养</text>
            <text
              class="pl-seg__item"
              :class="{ active: feedingMode === 'fresh' }"
              @tap="switchFeedingMode('fresh')"
            >Setar鲜食</text>
            <text
              class="pl-seg__item"
              :class="{ active: feedingMode === 'kibble' }"
              @tap="switchFeedingMode('kibble')"
            >自有狗粮</text>
          </view>
        </view>

        <!-- 混喂滑块 -->
        <view v-if="feedingMode === 'mixed'" class="pl-split-box">
          <view class="pl-split-box__head">
            <text class="pl-split-box__label">鲜食 {{ mixedFreshPct }}%</text>
            <text class="pl-split-box__label">狗粮 {{ 100 - mixedFreshPct }}%</text>
          </view>
          <slider
            :value="mixedFreshPct"
            min="10"
            max="90"
            step="5"
            activeColor="#1E3A2F"
            backgroundColor="#E5E8E2"
            block-size="20"
            @change="onMixedSliderChange"
            @changing="onMixedSliderChange"
          />
        </view>

        <!-- 鲜食选择（混喂 / 纯鲜食） -->
        <view v-if="feedingMode === 'fresh' || feedingMode === 'mixed'" class="pl-subblock">
          <view class="pl-inline-head" @tap="recipePickerExpanded = !recipePickerExpanded">
            <view class="pl-inline-head__left">
              <text class="pl-inline-label">搭配Setar鲜食</text>
              <text class="pl-inline-val">
                {{ selectedStoreRecipe ? selectedStoreRecipe.name : '请选择食谱' }}
              </text>
            </view>
            <text class="pl-inline-link">{{ recipePickerExpanded ? '收起' : '更换 ›' }}</text>
          </view>

          <view v-if="freshCalcLoading" class="pl-inline-note">正在计算鲜食克重...</view>
          <view v-else-if="freshCalcError" class="pl-inline-note pl-inline-note--warn" @tap="retryFreshFoodCalculation">
            {{ freshCalcError }}，点击重试
          </view>

          <view v-if="recipePickerExpanded" class="pl-recipe-drawer">
            <view v-if="storeRecipesLoading && storeRecipes.length === 0" class="pl-state">
              <text class="pl-state__text">正在加载鲜食食谱...</text>
            </view>
            <view v-else-if="storeRecipesError && storeRecipes.length === 0" class="pl-state">
              <text class="pl-state__text">{{ storeRecipesError }}</text>
              <button class="pl-retry-btn" @tap="loadStoreRecipes">重试</button>
            </view>
            <scroll-view v-else class="pl-recipe-scroll" scroll-y>
              <view class="pl-recipe-list">
                <view
                  v-for="recipe in storeRecipes"
                  :key="recipe.id"
                  class="pl-recipe-item"
                  :class="{ selected: selectedStoreRecipeId === recipe.id }"
                  @tap="selectStoreRecipe(recipe)"
                >
                  <image
                    v-if="recipe.coverImageUrl"
                    class="pl-recipe-item__img"
                    :src="normalizeImageUrl(recipe.coverImageUrl)"
                    mode="aspectFill"
                  />
                  <view v-else class="pl-recipe-item__placeholder">
                    <text>{{ getRecipeInitial(recipe.name) }}</text>
                  </view>
                  <view class="pl-recipe-item__meta">
                    <text class="pl-recipe-item__name">{{ recipe.name }}</text>
                    <text class="pl-recipe-item__kcal">
                      约 {{ formatEnergyPer100g(recipe.energyDensityKcalPerKg) }} kcal/100g
                    </text>
                  </view>
                  <text
                    class="pl-recipe-item__mark"
                    :class="{ active: selectedStoreRecipeId === recipe.id }"
                  >{{ selectedStoreRecipeId === recipe.id ? '已选' : '选择' }}</text>
                </view>
              </view>
            </scroll-view>
          </view>
        </view>

        <!-- 自有狗粮热量（混喂 / 纯狗粮），按包装成分表估算默认折叠 -->
        <view v-if="feedingMode === 'kibble' || feedingMode === 'mixed'" class="pl-subblock">
          <view class="pl-kibble-row">
            <text class="pl-inline-label">狗粮热量</text>
            <view class="pl-kibble-row__right">
              <input
                class="pl-num-input"
                type="digit"
                v-model="foodInfo.energyDensity"
                placeholder="360"
                @input="onKibbleDensityInput"
              />
              <picker
                :range="energyUnits"
                :value="energyUnitIndex"
                @change="onEnergyUnitChange"
              >
                <view class="pl-unit-pill">
                  <text>{{ energyUnits[energyUnitIndex] }}</text>
                </view>
              </picker>
            </view>
          </view>

          <view v-if="kibbleDensityError" class="pl-inline-note pl-inline-note--warn">
            {{ kibbleDensityError }}
          </view>

          <view class="pl-fold-trigger" @tap="toggleAtwaterFold">
            <text class="pl-fold-trigger__text">
              {{ showAtwaterFold ? '收起成分表估算' : '包装袋没写热量？按营养成分表算 ›' }}
            </text>
          </view>

          <view v-if="showAtwaterFold" class="pl-atwater-box">
            <view class="pl-atwater-grid">
              <view class="pl-atwater-cell">
                <text class="pl-atwater-cell__label">粗蛋白%</text>
                <input class="pl-atwater-cell__input" type="digit" v-model="foodInfo.protein" placeholder="28" @input="onAtwaterInput" />
              </view>
              <view class="pl-atwater-cell">
                <text class="pl-atwater-cell__label">粗脂肪%</text>
                <input class="pl-atwater-cell__input" type="digit" v-model="foodInfo.fat" placeholder="14" @input="onAtwaterInput" />
              </view>
              <view class="pl-atwater-cell">
                <text class="pl-atwater-cell__label">水分%</text>
                <input class="pl-atwater-cell__input" type="digit" v-model="foodInfo.moisture" placeholder="10" @input="onAtwaterInput" />
              </view>
              <view class="pl-atwater-cell">
                <text class="pl-atwater-cell__label">粗灰分%</text>
                <input class="pl-atwater-cell__input" type="digit" v-model="foodInfo.ash" placeholder="7" @input="onAtwaterInput" />
              </view>
              <view class="pl-atwater-cell">
                <text class="pl-atwater-cell__label">粗纤维%</text>
                <input class="pl-atwater-cell__input" type="digit" v-model="foodInfo.fiber" placeholder="4" @input="onAtwaterInput" />
              </view>
            </view>
            <view class="pl-atwater-foot">
              <text v-if="atwaterError" class="pl-atwater-foot__err">{{ atwaterError }}</text>
              <text v-else class="pl-atwater-foot__val">
                推算：{{ calculatedEnergy > 0 ? `${Math.round(calculatedEnergy)} kcal/100g` : '填入蛋白和脂肪后推算' }}
              </text>
              <text
                v-if="calculatedEnergy > 0 && !atwaterError"
                class="pl-atwater-foot__apply"
                @tap="applyAtwaterEnergy"
              >填入上方</text>
            </view>
            <text class="pl-atwater-hint">按宠物干粮消化系数（Modified Atwater）推算；未填项默认水分 10% · 灰分 7% · 纤维 4%</text>
          </view>
        </view>

        <!-- 每日餐数 -->
        <view class="pl-subblock pl-meals-row">
          <text class="pl-inline-label">每天喂几顿</text>
          <view class="pl-seg">
            <text
              v-for="m in [1, 2, 3, 4]"
              :key="m"
              class="pl-seg__item"
              :class="{ active: safeMealsPerDay === m }"
              @tap="selectMealsPerDay(m)"
            >{{ m }} 顿</text>
          </view>
        </view>
      </view>

      <!-- ==================== 3. 每日零食额度与 5 类常见零食快捷换算 ==================== -->
      <view class="pl-card">
        <view class="pl-card__head">
          <view class="pl-card__title-row">
            <text class="pl-card__title">每日零食额度</text>
            <text class="pl-help-link" @tap="openTreatGuide">?</text>
          </view>

          <view v-if="!isPuppyBodyConditionPlan" class="pl-seg">
            <text
              v-for="opt in treatPresetOptions"
              :key="opt.key"
              class="pl-seg__item"
              :class="{ active: treatMode === opt.key }"
              @tap="selectTreatPreset(opt.key)"
            >{{ opt.label }}</text>
          </view>
        </view>

        <!-- 幼犬控体态模式：清晰零零食态 -->
        <view v-if="isPuppyBodyConditionPlan" class="pl-puppy-treat-bar">
          <text class="pl-puppy-treat-bar__text">
            幼犬温和控体态期间零食已清零（0g），正餐随生长期足量供应。
          </text>
        </view>

        <template v-else>
          <view v-if="treatMode === 'MANUAL'" class="pl-manual-row">
            <text class="pl-inline-label">手填零食热量</text>
            <view class="pl-kibble-row__right">
              <input
                class="pl-num-input"
                type="digit"
                :value="manualTreatText"
                placeholder="40"
                @input="onManualTreatInput"
              />
              <text class="pl-unit-text">kcal</text>
            </view>
          </view>

          <template v-if="effectiveTreatKcal > 0">
            <view class="pl-chip-grid">
              <view
                v-for="cat in TREAT_PRESET_CATEGORIES"
                :key="cat.key"
                class="pl-chip"
                :class="{ active: treatCategory === cat.key }"
                @tap="selectTreatCategory(cat.key)"
              >
                <text class="pl-chip__text">{{ cat.name }}</text>
              </view>
            </view>

            <view v-if="treatCategory === 'custom'" class="pl-manual-row">
              <text class="pl-inline-label">零食包装热量</text>
              <view class="pl-kibble-row__right">
                <input
                  class="pl-num-input"
                  type="digit"
                  :value="customTreatDensityText"
                  placeholder="380"
                  @input="onCustomTreatDensityInput"
                />
                <text class="pl-unit-text">kcal/100g</text>
              </view>
            </view>

            <view class="pl-treat-result">
              <text class="pl-treat-result__main">
                {{ treatPortion.name }}今日最多 ≤ {{ treatPortion.gramsCap }} g
              </text>
              <text class="pl-treat-result__sub">
                约 {{ Math.round(effectiveTreatKcal) }} kcal · 约 {{ treatPortion.kcalPer100g }} kcal/100g
              </text>
            </view>

            <view v-if="treatPortion.singlePieceAlert" class="pl-soft-tip" @tap="openTreatGuide">
              <text class="pl-soft-tip__text">{{ treatPortion.singlePieceAlert }}</text>
              <text class="pl-soft-tip__link">详情 ›</text>
            </view>
          </template>

          <view v-if="isTreatOverCap" class="pl-warn-box">
            <text class="pl-warn-box__text">
              零食已超过每日总需求的 10%（当前约 {{ treatSharePercent }}%），鲜食订购与 DIY 最多按 10% 上限预扣以保障正餐营养。
            </text>
          </view>
        </template>
      </view>

      <!-- 仅从首页算饭量进入且纯鲜食模式时保留轻入口；体重 tab 进入不放订购推送 -->
      <view
        v-if="entryFrom !== 'weight' && feedingMode === 'fresh' && freshFoodCalc"
        class="pl-bottom-actions"
      >
        <button class="pl-btn pl-btn--pine" @tap="goOrderWithFreshPlan">
          按此方案去订购
        </button>
        <button class="pl-btn pl-btn--outline" @tap="goDetailWithFreshPlan">
          查看食谱详情
        </button>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { onHide, onLoad, onShow } from '@dcloudio/uni-app'
import SynergyIcon from '../../components/common/SynergyIcon.vue'
import { request, getToken } from '../../utils/api'
import { normalizeImageUrl } from '../../utils/config'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { setPendingLoginRedirect } from '../../utils/login-intent'
import { getWeightSyncSignalKey } from '../../utils/weight-management'
import {
  TREAT_PRESET_CATEGORIES,
  calculateTreatPortionGrams,
  type TreatPresetCategory,
} from '../../utils/feeding-treat-presets'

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

interface SavedFeedingPlannerConfig {
  feedingMode?: 'mixed' | 'fresh' | 'kibble'
  mixedFreshPct?: number
  kibbleEnergyDensity?: number
  kibbleEnergyUnit?: string
  selectedStoreRecipeId?: string | null
  mealsPerDay?: number
  treatMode?: 'NONE' | 'PCT3' | 'PCT5' | 'PCT10' | 'MANUAL'
  manualTreatKcal?: number | null
  treatCategory?: TreatPresetCategory
  customTreatKcalPer100g?: number | null
}

interface EnergyCalculation {
  rer: number
  der: number
  finalFoodKcal: number
  baselineFinalFoodKcal?: number
  baselineGrossKcal?: number
  baselineTreatDeduction?: number
  energySource?: 'PLAN' | 'ALGORITHM'
  planKcal?: number | null
  planMode?: string | null
  planDirection?: 'LOSS' | 'GAIN' | null
  planStatus?: string | null
  treatDeduction: number
  isTreatCapped: boolean
  feedingPlannerConfig?: SavedFeedingPlannerConfig | null
  calcDetails?: {
    treatMode?: string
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
  energyDensityKcalPerKg: number
  dailyKcal: number
  totalDer: number
  treatDeduction: number
  dailyIntakeG: number
  perMealIntakeG: number
  mealsPerDay: number
}

interface FoodInfo {
  energyDensity?: number | string
  energyUnit?: string
  protein?: number | string
  fat?: number | string
  moisture?: number | string
  ash?: number | string
  fiber?: number | string
  mealsPerDay?: number
}

const CALCULATE_PORTION_PATH = '/pages/calculate-portion/index'

const entryFrom = ref<'weight' | 'home' | ''>('')
const requestedDogId = ref('')

const isLoggedIn = ref(Boolean(getToken()))
const dogs = ref<DogProfile[]>([])
const dogsLoading = ref(false)
const selectedDog = ref<DogProfile | null>(null)
const selectedDogIndex = ref<number>(-1)

const feedingMode = ref<'mixed' | 'kibble' | 'fresh'>('mixed')
const inputMode = ref<'direct' | 'atwater'>('direct')
const showAtwaterFold = ref(false)
const recipePickerExpanded = ref(false)
const mixedFreshPct = ref(65)

const treatMode = ref<'NONE' | 'PCT3' | 'PCT10' | 'MANUAL' | 'PROFILE_MODERATE'>('PCT3')
const manualTreatText = ref('30')
const treatCategory = ref<TreatPresetCategory>('freeze_dried')
const customTreatDensityText = ref('380')

const treatPresetOptions: Array<{ key: 'NONE' | 'PCT3' | 'PCT10' | 'MANUAL'; label: string }> = [
  { key: 'NONE', label: '不喂' },
  { key: 'PCT3', label: '少 3%' },
  { key: 'PCT10', label: '10%' },
  { key: 'MANUAL', label: '手填' },
]

const storeRecipes = ref<StoreRecipeSummary[]>([])
const storeRecipesLoading = ref(false)
const storeRecipesError = ref('')
const selectedStoreRecipeId = ref('')

const freshFoodCalc = ref<FreshFoodCalcResult | null>(null)
const freshCalcLoading = ref(false)
const freshCalcError = ref('')
let freshCalcRequestSeq = 0
let hasInitialized = false
let isHydratingConfig = false
let treatDirty = false
let returningFromGuide = false
let pendingSavedRecipeId = ''
let saveConfigTimer: ReturnType<typeof setTimeout> | null = null
let pendingSaveDogId = ''
const cloudSyncStateText = ref('')
const atwaterError = ref('')

const foodInfo = ref<FoodInfo>({
  energyDensity: 360,
  energyUnit: 'kcal/100g',
  protein: undefined,
  fat: undefined,
  moisture: undefined,
  ash: undefined,
  fiber: undefined,
  mealsPerDay: 2,
})

const energyUnits = ['kcal/100g', 'kJ/100g', 'kcal/kg', 'kJ/kg']
const energyUnitIndex = ref<number>(0)
const energyCalculation = ref<EnergyCalculation | null>(null)
const calculatedEnergy = ref<number>(0)

const selectedStoreRecipe = computed<StoreRecipeSummary | null>(() => {
  if (!selectedStoreRecipeId.value) return null
  return storeRecipes.value.find((item) => item.id === selectedStoreRecipeId.value) || null
})

const isPlanApplied = computed(() => energyCalculation.value?.energySource === 'PLAN')

const isPuppyBodyConditionPlan = computed(
  () =>
    energyCalculation.value?.energySource === 'PLAN' &&
    energyCalculation.value?.planMode === 'PUPPY_BODY_CONDITION',
)

const planHeroBadgeText = computed(() => {
  if (!energyCalculation.value) return '档案热量'
  if (energyCalculation.value.energySource === 'PLAN') {
    if (energyCalculation.value.planMode === 'PUPPY_BODY_CONDITION') {
      return '幼犬控体态 · 零零食'
    }
    if (energyCalculation.value.planStatus === 'MAINTENANCE') return '维持巩固中'
    return energyCalculation.value.planDirection === 'GAIN' ? '增重计划生效' : '减重计划生效'
  }
  return '档案日常热量'
})

const grossTargetKcal = computed(() => calculateDER())

const baselineDiffText = computed(() => {
  const ec = energyCalculation.value
  if (!ec || ec.energySource !== 'PLAN' || typeof ec.baselineFinalFoodKcal !== 'number') {
    return ''
  }
  if (ec.planMode === 'PUPPY_BODY_CONDITION') {
    return '正餐足量 · 零零食'
  }
  const baselineGross =
    typeof ec.baselineGrossKcal === 'number' && ec.baselineGrossKcal > 0
      ? ec.baselineGrossKcal
      : ec.baselineFinalFoodKcal + (ec.baselineTreatDeduction ?? ec.treatDeduction ?? 0)
  const diff = Math.round((ec.der || 0) - baselineGross)
  if (diff === 0) return '与原维持持平'
  return `较原维持 ${diff > 0 ? `+${diff}` : diff} kcal`
})

const effectiveTreatKcal = computed(() => {
  if (isPuppyBodyConditionPlan.value) return 0
  const total = grossTargetKcal.value
  if (total <= 0) return 0
  if (treatMode.value === 'NONE') return 0
  if (treatMode.value === 'PCT3') return Math.round(total * 0.03)
  if (treatMode.value === 'PROFILE_MODERATE') return Math.round(total * 0.06)
  if (treatMode.value === 'PCT10') return Math.round(total * 0.1)
  const manual = Number(manualTreatText.value)
  if (!Number.isFinite(manual) || manual <= 0) return 0
  return Math.min(1500, Math.min(manual, total))
})

const treatSharePercent = computed(() => {
  const total = grossTargetKcal.value
  if (total <= 0) return 0
  return Math.min(100, Math.round((effectiveTreatKcal.value / total) * 100))
})

const isTreatOverCap = computed(() => treatSharePercent.value > 10)

const mealTreatDeductionKcal = computed(() => {
  const total = grossTargetKcal.value
  if (total <= 0) return 0
  // 正餐预扣严格执行临床 10% 上限封顶，与鲜食订购、DIY、下单计价 100% 一致
  return Math.min(effectiveTreatKcal.value, Math.round(total * 0.1))
})

const treatPortion = computed(() =>
  calculateTreatPortionGrams({
    treatKcal: effectiveTreatKcal.value,
    category: treatCategory.value,
    customKcalPer100g: Number(customTreatDensityText.value) || 380,
  }),
)

const netFoodKcal = computed(() => Math.max(0, grossTargetKcal.value - mealTreatDeductionKcal.value))

const freshFoodKcalBudget = computed(() => {
  if (feedingMode.value === 'fresh') return netFoodKcal.value
  if (feedingMode.value === 'kibble') return 0
  return (netFoodKcal.value * mixedFreshPct.value) / 100
})

const kibbleKcalBudget = computed(() => {
  if (feedingMode.value === 'kibble') return netFoodKcal.value
  if (feedingMode.value === 'fresh') return 0
  return (netFoodKcal.value * (100 - mixedFreshPct.value)) / 100
})

const freshSharePercent = computed(() => {
  const total = grossTargetKcal.value
  if (total <= 0 || feedingMode.value === 'kibble') return 0
  return Math.round((freshFoodKcalBudget.value / total) * 100)
})

const kibbleSharePercent = computed(() => {
  if (feedingMode.value === 'fresh') return 0
  return Math.max(0, 100 - freshSharePercent.value - treatSharePercent.value)
})

const safeMealsPerDay = computed(() => {
  const raw = Number(foodInfo.value.mealsPerDay)
  if (Number.isFinite(raw) && raw >= 1) return Math.min(6, Math.round(raw))
  return selectedDog.value?.mealsPerDay || 2
})

const kibbleKcalPer100g = computed(() => {
  if (inputMode.value === 'direct') {
    const val = Number(foodInfo.value.energyDensity)
    if (!Number.isFinite(val) || val <= 0) return 0
    return normalizeEnergyDensity(val, foodInfo.value.energyUnit || 'kcal/100g')
  }
  return calculatedEnergy.value > 0 ? calculatedEnergy.value : 0
})

const isKibbleDensityValid = computed(() => {
  const per100g = kibbleKcalPer100g.value
  return per100g >= 50 && per100g <= 900
})

const kibbleDensityError = computed(() => {
  if (feedingMode.value === 'fresh') return ''
  const rawStr = String(foodInfo.value.energyDensity ?? '').trim()
  if (!rawStr) return ''
  const val = Number(rawStr)
  if (!Number.isFinite(val) || val <= 0) return '请输入有效的狗粮热量数字'
  if (kibbleKcalPer100g.value < 50 || kibbleKcalPer100g.value > 900) {
    return '狗粮热量超出常规范围（约 50～900 kcal/100g），请核对数字或单位'
  }
  return ''
})

const kibbleDailyG = computed(() => {
  if (!isKibbleDensityValid.value || kibbleKcalBudget.value <= 0) return 0
  return Math.round((kibbleKcalBudget.value / kibbleKcalPer100g.value) * 100)
})

const kibblePerMealG = computed(() =>
  kibbleDailyG.value > 0 ? Math.round(kibbleDailyG.value / safeMealsPerDay.value) : 0,
)

const hasExactFreshDensity = computed(() =>
  Boolean(
    (freshFoodCalc.value?.energyDensityKcalPerKg && freshFoodCalc.value.energyDensityKcalPerKg > 0) ||
      (selectedStoreRecipe.value?.energyDensityKcalPerKg &&
        selectedStoreRecipe.value.energyDensityKcalPerKg > 0),
  ),
)

const plannedFreshDailyG = computed(() => {
  const calc = freshFoodCalc.value
  if (freshFoodKcalBudget.value <= 0) return 0
  const densityPerKg =
    calc?.energyDensityKcalPerKg ||
    Number(selectedStoreRecipe.value?.energyDensityKcalPerKg) ||
    1450
  if (densityPerKg > 0) {
    return Math.round((freshFoodKcalBudget.value / densityPerKg) * 1000)
  }
  if (calc && calc.dailyKcal > 0 && calc.dailyIntakeG > 0) {
    return Math.round((freshFoodKcalBudget.value / calc.dailyKcal) * calc.dailyIntakeG)
  }
  return calc?.dailyIntakeG || 0
})

const plannedFreshPerMealG = computed(() =>
  plannedFreshDailyG.value > 0
    ? Math.round(plannedFreshDailyG.value / safeMealsPerDay.value)
    : 0,
)

onLoad((options: any) => {
  const dogParam = Array.isArray(options?.dogId) ? options.dogId[0] : options?.dogId
  const fromParam = Array.isArray(options?.from) ? options.from[0] : options?.from
  if (typeof dogParam === 'string' && dogParam) {
    requestedDogId.value = dogParam
  }
  entryFrom.value = fromParam === 'weight' ? 'weight' : fromParam === 'home' ? 'home' : ''
  if (entryFrom.value === 'weight') {
    feedingMode.value = 'mixed'
  }
  uni.setNavigationBarTitle({ title: '每日喂食克数' })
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

onHide(() => {
  void flushCloudSave()
})

onUnmounted(() => {
  void flushCloudSave()
})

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

  isLoggedIn.value = true
  if (!hasInitialized) return
  if (returningFromGuide) {
    returningFromGuide = false
    return
  }
  if (!saveConfigTimer) {
    void loadDogs()
  }
  if (storeRecipes.value.length === 0 && !storeRecipesLoading.value) {
    void loadStoreRecipes()
  }
})

function openTreatGuide(): void {
  returningFromGuide = true
  uni.navigateTo({ url: '/pages/weight-goal-plan/guide?section=treats' })
}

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
    const res = await request({ url: '/dogs', method: 'GET', quiet: true })
    if (res.code === 0 && res.data) {
      const list: DogProfile[] = Array.isArray(res.data) ? res.data : []
      dogs.value = list
      if (list.length > 0) {
        const preferred =
          requestedDogId.value ||
          selectedDog.value?.id ||
          String(uni.getStorageSync('dogId') || '')
        const matchIndex = list.findIndex((dog) => dog.id === preferred)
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
    uni.showToast({ title: '加载狗狗档案失败', icon: 'none' })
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

      if (
        pendingSavedRecipeId &&
        storeRecipes.value.some((r) => r.id === pendingSavedRecipeId)
      ) {
        selectedStoreRecipeId.value = pendingSavedRecipeId
        pendingSavedRecipeId = ''
        if (selectedDog.value) {
          void calculateFreshFoodPortion()
        }
      } else if (!selectedStoreRecipeId.value && storeRecipes.value.length > 0) {
        selectedStoreRecipeId.value = storeRecipes.value[0].id
        if (selectedDog.value && !freshFoodCalc.value) {
          void calculateFreshFoodPortion()
        }
      } else if (selectedDog.value && selectedStoreRecipe.value && !freshFoodCalc.value) {
        void calculateFreshFoodPortion()
      }
    } else {
      storeRecipesError.value = '鲜食列表加载失败'
    }
  } catch {
    storeRecipesError.value = '鲜食列表加载失败'
  } finally {
    storeRecipesLoading.value = false
  }
}

function onDogPickerChange(e: any): void {
  const index = Number(e?.detail?.value)
  if (Number.isFinite(index) && index >= 0 && index < dogs.value.length) {
    requestedDogId.value = dogs.value[index].id
    void selectDog(index)
  }
}

function applySavedPlannerConfig(
  cfg: SavedFeedingPlannerConfig | null | undefined,
  isPuppyZeroTreat: boolean,
  calcData?: EnergyCalculation | null,
): void {
  isHydratingConfig = true
  try {
    if (cfg) {
      feedingMode.value =
        cfg.feedingMode === 'mixed' || cfg.feedingMode === 'fresh' || cfg.feedingMode === 'kibble'
          ? cfg.feedingMode
          : 'mixed'
      mixedFreshPct.value =
        typeof cfg.mixedFreshPct === 'number' && Number.isFinite(cfg.mixedFreshPct)
          ? Math.min(90, Math.max(10, Math.round(cfg.mixedFreshPct)))
          : 65
      foodInfo.value.energyDensity =
        typeof cfg.kibbleEnergyDensity === 'number' && cfg.kibbleEnergyDensity > 0
          ? cfg.kibbleEnergyDensity
          : 360
      const idx = cfg.kibbleEnergyUnit ? energyUnits.indexOf(cfg.kibbleEnergyUnit) : 0
      energyUnitIndex.value = idx >= 0 ? idx : 0
      foodInfo.value.energyUnit = energyUnits[energyUnitIndex.value]
      if (cfg.selectedStoreRecipeId) {
        if (storeRecipes.value.some((r) => r.id === cfg.selectedStoreRecipeId)) {
          selectedStoreRecipeId.value = cfg.selectedStoreRecipeId
          pendingSavedRecipeId = ''
        } else {
          pendingSavedRecipeId = cfg.selectedStoreRecipeId
        }
      }
      foodInfo.value.mealsPerDay =
        typeof cfg.mealsPerDay === 'number' && cfg.mealsPerDay >= 1
          ? Math.min(6, Math.round(cfg.mealsPerDay))
          : (selectedDog.value?.mealsPerDay || 2)
      treatCategory.value = cfg.treatCategory || 'freeze_dried'
      customTreatDensityText.value =
        typeof cfg.customTreatKcalPer100g === 'number' && cfg.customTreatKcalPer100g > 0
          ? String(cfg.customTreatKcalPer100g)
          : '380'
      if (!isPuppyZeroTreat) {
        if (cfg.treatMode === 'NONE') {
          treatMode.value = 'NONE'
        } else if (cfg.treatMode === 'PCT10') {
          treatMode.value = 'PCT10'
        } else if (cfg.treatMode === 'MANUAL') {
          treatMode.value = 'MANUAL'
        } else if (cfg.treatMode === 'PCT5') {
          // 兼容历史保存的 PCT5，不覆写用户原档案
          treatMode.value =
            calcData?.calcDetails?.treatLevel === 'MODERATE' ? 'PROFILE_MODERATE' : 'PCT3'
        } else {
          treatMode.value = 'PCT3'
        }
        manualTreatText.value =
          typeof cfg.manualTreatKcal === 'number' && cfg.manualTreatKcal >= 0
            ? String(cfg.manualTreatKcal)
            : '30'
      }
      treatDirty = false
      cloudSyncStateText.value = '已自动记忆'
    } else {
      // 该狗尚未保存过云端配置：按档案真实零食设置精准还原，绝不强改 3% 或手填千卡
      feedingMode.value = 'mixed'
      mixedFreshPct.value = 65
      foodInfo.value.energyDensity = 360
      energyUnitIndex.value = 0
      foodInfo.value.energyUnit = energyUnits[0]
      foodInfo.value.mealsPerDay = selectedDog.value?.mealsPerDay || 2
      treatCategory.value = 'freeze_dried'
      customTreatDensityText.value = '380'
      pendingSavedRecipeId = ''
      if (!isPuppyZeroTreat) {
        const details = calcData?.calcDetails
        const td = Number(calcData?.treatDeduction || 0)
        if (details?.treatMode === 'EXACT_KCAL') {
          treatMode.value = 'MANUAL'
          manualTreatText.value = td > 0 ? String(Math.round(td)) : '0'
        } else if (details?.treatLevel === 'NONE' || td <= 0) {
          treatMode.value = 'NONE'
          manualTreatText.value = '30'
        } else if (details?.treatLevel === 'HIGH') {
          treatMode.value = 'PCT10'
          manualTreatText.value = String(Math.round(td))
        } else if (details?.treatLevel === 'MODERATE') {
          treatMode.value = 'PROFILE_MODERATE'
          manualTreatText.value = String(Math.round(td))
        } else {
          treatMode.value = 'PCT3'
          manualTreatText.value = td > 0 ? String(Math.round(td)) : '30'
        }
      }
      treatDirty = false
      cloudSyncStateText.value = ''
    }

    if (isPuppyZeroTreat) {
      treatMode.value = 'NONE'
    }
  } finally {
    isHydratingConfig = false
  }
}

function buildCloudSavePayload(): Record<string, any> {
  const densityVal = Number(foodInfo.value.energyDensity)
  const customTreatVal = Number(customTreatDensityText.value)
  const manualKcalVal = Number(manualTreatText.value)
  const payload: Record<string, any> = {
    feedingMode: feedingMode.value,
    mixedFreshPct: mixedFreshPct.value,
    kibbleEnergyUnit: foodInfo.value.energyUnit || 'kcal/100g',
    selectedStoreRecipeId: selectedStoreRecipeId.value || null,
    mealsPerDay: safeMealsPerDay.value,
    treatCategory: treatCategory.value,
    customTreatKcalPer100g:
      Number.isFinite(customTreatVal) && customTreatVal > 0
        ? Math.min(900, Math.max(1, Math.round(customTreatVal)))
        : null,
    syncTreatToProfile: treatDirty && !isPuppyBodyConditionPlan.value,
  }
  if (
    Number.isFinite(densityVal) &&
    densityVal >= 50 &&
    densityVal <= 30000 &&
    isKibbleDensityValid.value
  ) {
    payload.kibbleEnergyDensity = densityVal
  }
  if (treatMode.value !== 'PROFILE_MODERATE') {
    payload.treatMode = treatMode.value
    payload.manualTreatKcal =
      treatMode.value === 'MANUAL' && Number.isFinite(manualKcalVal) && manualKcalVal >= 0
        ? Math.min(1500, Math.round(manualKcalVal))
        : null
  }
  return payload
}

async function persistCloudSaveForDog(targetDogId: string, payload: Record<string, any>): Promise<void> {
  if (!targetDogId || !getToken()) return
  try {
    const res: any = await request({
      url: `/dogs/${targetDogId}/feeding-planner-config`,
      method: 'PUT',
      data: payload,
      quiet: true,
      suppressErrorToast: true,
    })
    if (res?.code === 0) {
      try {
        uni.setStorageSync(getWeightSyncSignalKey(targetDogId), Date.now())
      } catch {
        // ignore storage errors
      }
      if (selectedDog.value?.id === targetDogId) {
        cloudSyncStateText.value = kibbleDensityError.value ? '' : '已自动记忆'
      }
    } else if (selectedDog.value?.id === targetDogId) {
      cloudSyncStateText.value = ''
    }
  } catch {
    if (selectedDog.value?.id === targetDogId) {
      cloudSyncStateText.value = ''
    }
  }
}

async function flushCloudSave(): Promise<void> {
  if (!saveConfigTimer) return
  clearTimeout(saveConfigTimer)
  saveConfigTimer = null
  const targetDogId = pendingSaveDogId || selectedDog.value?.id || ''
  pendingSaveDogId = ''
  if (!targetDogId || !getToken()) return
  await persistCloudSaveForDog(targetDogId, buildCloudSavePayload())
}

function scheduleCloudSave(): void {
  if (isHydratingConfig || !selectedDog.value || !getToken()) return
  const targetDogId = selectedDog.value.id
  pendingSaveDogId = targetDogId
  if (saveConfigTimer) clearTimeout(saveConfigTimer)
  cloudSyncStateText.value = kibbleDensityError.value ? '' : '保存中...'
  saveConfigTimer = setTimeout(() => {
    saveConfigTimer = null
    pendingSaveDogId = ''
    if (!selectedDog.value || selectedDog.value.id !== targetDogId) return
    void persistCloudSaveForDog(targetDogId, buildCloudSavePayload())
  }, 600)
}

async function selectDog(index: number): Promise<void> {
  const dog = dogs.value[index]
  if (!dog) return
  await flushCloudSave()
  const dogChanged = selectedDog.value?.id !== dog.id
  selectedDogIndex.value = index
  selectedDog.value = dog
  if (dogChanged) {
    freshFoodCalc.value = null
    freshCalcError.value = ''
    showAtwaterFold.value = false
    recipePickerExpanded.value = false
  }
  if (dog.mealsPerDay && dog.mealsPerDay > 0) {
    foodInfo.value.mealsPerDay = dog.mealsPerDay
  }
  try {
    uni.setStorageSync('dogId', dog.id)
  } catch {
    // ignore storage errors
  }

  await loadEnergyCalculation()
  if (selectedStoreRecipe.value) {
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
      const isPuppyZero =
        res.data.energySource === 'PLAN' &&
        res.data.planMode === 'PUPPY_BODY_CONDITION'
      applySavedPlannerConfig(res.data.feedingPlannerConfig, isPuppyZero, res.data)
    }
  } catch (err) {
    console.error('[CalculatePortion] Failed to load energy calculation:', err)
  }
}

function selectTreatPreset(key: 'NONE' | 'PCT3' | 'PCT10' | 'MANUAL'): void {
  treatMode.value = key
  treatDirty = true
  scheduleCloudSave()
}

function selectTreatCategory(key: TreatPresetCategory): void {
  treatCategory.value = key
  scheduleCloudSave()
}

function onManualTreatInput(e: any): void {
  manualTreatText.value = String(e?.detail?.value ?? '')
  treatDirty = true
  scheduleCloudSave()
}

function onCustomTreatDensityInput(e: any): void {
  customTreatDensityText.value = String(e?.detail?.value ?? '')
  scheduleCloudSave()
}

function switchFeedingMode(mode: 'mixed' | 'kibble' | 'fresh'): void {
  feedingMode.value = mode
  scheduleCloudSave()
  if ((mode === 'fresh' || mode === 'mixed') && storeRecipes.value.length === 0) {
    void loadStoreRecipes()
  } else if (
    (mode === 'fresh' || mode === 'mixed') &&
    selectedDog.value &&
    selectedStoreRecipe.value &&
    !freshFoodCalc.value
  ) {
    void calculateFreshFoodPortion()
  }
}

function onMixedSliderChange(e: any): void {
  const val = Number(e?.detail?.value)
  if (Number.isFinite(val)) {
    mixedFreshPct.value = Math.min(90, Math.max(10, Math.round(val)))
    scheduleCloudSave()
  }
}

function selectStoreRecipe(recipe: StoreRecipeSummary): void {
  selectedStoreRecipeId.value = recipe.id
  recipePickerExpanded.value = false
  scheduleCloudSave()
  if (selectedDog.value) {
    void calculateFreshFoodPortion()
  }
}

function selectMealsPerDay(meals: number): void {
  foodInfo.value.mealsPerDay = meals
  scheduleCloudSave()
}

function onKibbleDensityInput(): void {
  inputMode.value = 'direct'
  scheduleCloudSave()
}

function toggleAtwaterFold(): void {
  showAtwaterFold.value = !showAtwaterFold.value
}

function onAtwaterInput(): void {
  calculateAtwater()
}

function applyAtwaterEnergy(): void {
  if (calculatedEnergy.value <= 0) return
  foodInfo.value.energyDensity = Math.round(calculatedEnergy.value)
  energyUnitIndex.value = 0
  foodInfo.value.energyUnit = 'kcal/100g'
  inputMode.value = 'direct'
  showAtwaterFold.value = false
  scheduleCloudSave()
  uni.showToast({ title: '已填入估算热量', icon: 'none' })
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
    let energyDensityKcalPerKg = Number(recipe.energyDensityKcalPerKg) || 0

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
        matchedRecipeId = String(detailRes.data.selectedRecipeId || detailRes.data.id || recipe.id)
        recipeName = String(detailRes.data.name || recipe.name)
        energyDensityKcalPerKg =
          Number(detailRes.data.energyDensityKcalPerKg) || energyDensityKcalPerKg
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
    } catch {
      // ignore life stage lookup error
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
      const dailyKcal = Math.round(Number(data.finalFoodKcal || data.totalDer) || calculateDER())
      if (energyDensityKcalPerKg <= 0 && dailyIntakeG > 0 && dailyKcal > 0) {
        energyDensityKcalPerKg = Math.round((dailyKcal / dailyIntakeG) * 1000)
      }

      freshFoodCalc.value = {
        matchedRecipeId,
        recipeName,
        lifeStageLabel,
        lifeStageMatched,
        energyDensityKcalPerKg,
        dailyKcal,
        totalDer: Math.round(Number(data.totalDer) || calculateDER()),
        treatDeduction: Math.round(Number(data.treatDeduction) || 0),
        dailyIntakeG,
        perMealIntakeG,
        mealsPerDay,
      }
    } else {
      freshFoodCalc.value = null
      freshCalcError.value = '鲜食克重计算失败'
    }
  } catch {
    if (requestSeq !== freshCalcRequestSeq) return
    freshFoodCalc.value = null
    if (!getToken()) {
      isLoggedIn.value = false
      return
    }
    freshCalcError.value = '网络不太顺畅'
  } finally {
    if (requestSeq === freshCalcRequestSeq) {
      freshCalcLoading.value = false
    }
  }
}

function retryFreshFoodCalculation(): void {
  void calculateFreshFoodPortion()
}

async function goOrderWithFreshPlan(): Promise<void> {
  if (!freshFoodCalc.value || !selectedDog.value) return
  await flushCloudSave()
  const recipeIdParam = encodeURIComponent(freshFoodCalc.value.matchedRecipeId)
  const dogIdParam = encodeURIComponent(selectedDog.value.id)
  uni.navigateTo({
    url: `/pages/recipe-order/index?recipeId=${recipeIdParam}&dogId=${dogIdParam}`,
  })
}

async function goDetailWithFreshPlan(): Promise<void> {
  if (!freshFoodCalc.value || !selectedDog.value) return
  await flushCloudSave()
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

function onEnergyUnitChange(e: any): void {
  const prevUnit = foodInfo.value.energyUnit || energyUnits[energyUnitIndex.value] || 'kcal/100g'
  const nextIndex = Number(e?.detail?.value) || 0
  const nextUnit = energyUnits[nextIndex] || 'kcal/100g'
  const currentVal = Number(foodInfo.value.energyDensity)
  if (prevUnit !== nextUnit && Number.isFinite(currentVal) && currentVal > 0) {
    const kcalPer100g = normalizeEnergyDensity(currentVal, prevUnit)
    foodInfo.value.energyDensity = Math.round(denormalizeEnergyDensity(kcalPer100g, nextUnit))
  }
  energyUnitIndex.value = nextIndex
  foodInfo.value.energyUnit = nextUnit
  scheduleCloudSave()
}

function calculateAtwater(): void {
  const hasProtein = String(foodInfo.value.protein ?? '').trim() !== ''
  const hasFat = String(foodInfo.value.fat ?? '').trim() !== ''
  const protein = Number(foodInfo.value.protein)
  const fat = Number(foodInfo.value.fat)
  if (!hasProtein || !hasFat || !Number.isFinite(protein) || !Number.isFinite(fat) || protein <= 0 || fat <= 0) {
    atwaterError.value = ''
    calculatedEnergy.value = 0
    return
  }
  const hasMoisture = String(foodInfo.value.moisture ?? '').trim() !== ''
  const hasAsh = String(foodInfo.value.ash ?? '').trim() !== ''
  const hasFiber = String(foodInfo.value.fiber ?? '').trim() !== ''
  const moisture = hasMoisture ? Number(foodInfo.value.moisture) || 0 : 10
  const ash = hasAsh ? Number(foodInfo.value.ash) || 0 : 7
  const fiber = hasFiber ? Number(foodInfo.value.fiber) || 0 : 4
  const totalPct = protein + fat + moisture + ash + fiber
  if (totalPct > 100) {
    atwaterError.value = '五项比例合计超过 100%，请核对包装成分表'
    calculatedEnergy.value = 0
    return
  }
  atwaterError.value = ''
  const nfe = Math.max(0, 100 - totalPct)
  // AAFCO / NRC 商业犬粮临床标准：Modified Atwater 系数（3.5 / 8.5 / 3.5）
  calculatedEnergy.value = protein * 3.5 + fat * 8.5 + nfe * 3.5
}

function normalizeEnergyDensity(value: number, unit: string): number {
  const conversions: Record<string, number> = {
    'kcal/100g': 1,
    'kJ/100g': 1 / 4.184,
    'kcal/kg': 1 / 10,
    'kJ/kg': 1 / 41.84,
  }
  return value * (conversions[unit] || 1)
}

function denormalizeEnergyDensity(kcalPer100g: number, unit: string): number {
  const multipliers: Record<string, number> = {
    'kcal/100g': 1,
    'kJ/100g': 4.184,
    'kcal/kg': 10,
    'kJ/kg': 41.84,
  }
  return kcalPer100g * (multipliers[unit] || 1)
}

function calculateDER(): number {
  if (!selectedDog.value) return 0
  if (energyCalculation.value) return energyCalculation.value.der
  if (selectedDog.value.der) return selectedDog.value.der
  const weight = selectedDog.value.currentWeightKg || 0
  if (weight <= 0) return 0
  const rer = 70 * Math.pow(weight, 0.75)
  const multiplier = selectedDog.value.isNeutered ? 1.6 : 1.8
  return Math.round(rer * multiplier)
}
</script>

<style scoped lang="scss">
.planner-page {
  min-height: 100vh;
  background: #f4f5f2;
  padding: 24rpx 28rpx calc(64rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 24rpx;
  box-sizing: border-box;
}

.pl-card {
  background: #ffffff;
  border-radius: 36rpx;
  padding: 32rpx 32rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
  box-shadow: 0 4rpx 22rpx rgba(20, 34, 26, 0.035);
}

.pl-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 56rpx 36rpx;
  gap: 16rpx;
}

.pl-guide__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #18201b;
}

.pl-guide__desc {
  font-size: 25rpx;
  line-height: 1.6;
  color: #6e766c;
}

.pl-state {
  padding: 32rpx 0;
  text-align: center;
}

.pl-state__text {
  font-size: 25rpx;
  color: #8c948a;
}

/* 顶部深松绿结论卡 */
.pl-hero {
  background: #1e3a2f;
  border-radius: 40rpx;
  padding: 34rpx 34rpx 30rpx;
  color: #ffffff;
}

.pl-hero__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.pl-dog-pill {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.14);
}

.pl-dog-pill__name {
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}

.pl-dog-pill__wt {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.72);
}

.pl-plan-badge {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.12);
}

.pl-plan-badge--active {
  background: rgba(231, 200, 136, 0.22);
}

.pl-plan-badge__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #e7c888;
}

.pl-hero__grid {
  margin-top: 30rpx;
  display: flex;
  gap: 16rpx;
}

.pl-hero__col {
  flex: 1;
  min-width: 0;
}

.pl-hero__col-label {
  display: block;
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.7);
}

.pl-hero__col-num-row {
  margin-top: 6rpx;
  display: flex;
  align-items: baseline;
  gap: 4rpx;
}

.pl-hero__col-num {
  font-size: 46rpx;
  font-weight: 700;
  line-height: 1.05;
  color: #ffffff;
}

.pl-hero__col-num--gold {
  color: #e7c888;
}

.pl-hero__col-unit {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.8);
}

.pl-hero__col-unit--gold {
  color: #e7c888;
}

.pl-hero__col-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 21rpx;
  color: rgba(255, 255, 255, 0.62);
}

.pl-hero__meta {
  margin-top: 26rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.pl-hero__meta-text {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.72);
}

.pl-hero__sync {
  font-size: 21rpx;
  color: rgba(231, 200, 136, 0.9);
  flex-shrink: 0;
}

.pl-bar {
  margin-top: 14rpx;
  height: 10rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
  display: flex;
}

.pl-bar__seg {
  height: 100%;
}

.pl-bar__seg--fresh {
  background: #67b98f;
}

.pl-bar__seg--kibble {
  background: #d8e5dd;
}

.pl-bar__seg--treat {
  background: #e7c888;
}

/* 卡片头部 & 分段控件 */
.pl-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.pl-card__title-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.pl-card__title {
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
  white-space: nowrap;
  flex-shrink: 0;
}

.pl-help-link {
  width: 34rpx;
  height: 34rpx;
  line-height: 34rpx;
  text-align: center;
  border-radius: 999rpx;
  background: #eef0ec;
  color: #6e766c;
  font-size: 22rpx;
  font-weight: 700;
}

.pl-seg {
  display: inline-flex;
  padding: 4rpx;
  border-radius: 18rpx;
  background: #eef0ec;
}

.pl-seg__item {
  padding: 8rpx 18rpx;
  border-radius: 14rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e766c;
  white-space: nowrap;
  flex-shrink: 0;
}

.pl-seg__item.active {
  background: #ffffff;
  color: #18201b;
  box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.06);
}

.pl-split-box {
  margin-top: 24rpx;
}

.pl-split-box__head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6rpx;
}

.pl-split-box__label {
  font-size: 23rpx;
  font-weight: 600;
  color: #6e766c;
}

.pl-subblock {
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 1rpx solid #f0f2ee;
}

.pl-inline-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.pl-inline-head__left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.pl-inline-label {
  font-size: 24rpx;
  color: #6e766c;
}

.pl-inline-val {
  font-size: 27rpx;
  font-weight: 600;
  color: #18201b;
}

.pl-inline-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
  flex-shrink: 0;
}

.pl-inline-note {
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.pl-inline-note--warn {
  color: #b94f3a;
}

.pl-recipe-drawer {
  margin-top: 16rpx;
}

.pl-recipe-scroll {
  max-height: 360rpx;
}

.pl-recipe-list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.pl-recipe-item {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 16rpx;
  border-radius: 20rpx;
  background: #f7f8f6;
}

.pl-recipe-item.selected {
  background: #ebf2ee;
}

.pl-recipe-item__img,
.pl-recipe-item__placeholder {
  display: block;
  width: 112rpx;
  height: 63rpx;
  aspect-ratio: 16 / 9;
  border-radius: 14rpx;
  flex-shrink: 0;
}

.pl-recipe-item__placeholder {
  background: #dfe7e1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 700;
}

.pl-recipe-item__meta {
  flex: 1;
  min-width: 0;
}

.pl-recipe-item__name {
  display: block;
  font-size: 25rpx;
  font-weight: 600;
  color: #18201b;
}

.pl-recipe-item__kcal {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.pl-recipe-item__mark {
  font-size: 22rpx;
  font-weight: 600;
  color: #8c948a;
  flex-shrink: 0;
}

.pl-recipe-item__mark.active {
  color: #1e3a2f;
}

.pl-kibble-row,
.pl-manual-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.pl-manual-row {
  margin-top: 22rpx;
}

.pl-kibble-row__right {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.pl-num-input {
  width: 144rpx;
  height: 68rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: #f4f5f2;
  text-align: right;
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.pl-unit-pill {
  padding: 12rpx 18rpx;
  border-radius: 16rpx;
  background: #f4f5f2;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e766c;
  white-space: nowrap;
  flex-shrink: 0;
}

.pl-unit-text {
  font-size: 23rpx;
  color: #6e766c;
}

.pl-fold-trigger {
  margin-top: 16rpx;
}

.pl-fold-trigger__text {
  font-size: 23rpx;
  color: #8c948a;
}

.pl-atwater-box {
  margin-top: 16rpx;
  padding: 20rpx;
  border-radius: 22rpx;
  background: #f7f8f6;
}

.pl-atwater-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.pl-atwater-cell {
  width: calc(33.33% - 8rpx);
  background: #ffffff;
  border-radius: 14rpx;
  padding: 12rpx 14rpx;
  box-sizing: border-box;
}

.pl-atwater-cell__label {
  display: block;
  font-size: 20rpx;
  color: #8c948a;
}

.pl-atwater-cell__input {
  margin-top: 6rpx;
  font-size: 26rpx;
  font-weight: 700;
  color: #18201b;
}

.pl-atwater-foot {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pl-atwater-foot__val {
  font-size: 23rpx;
  font-weight: 600;
  color: #18201b;
}

.pl-atwater-foot__err {
  font-size: 22rpx;
  font-weight: 600;
  color: #b94f3a;
}

.pl-atwater-foot__apply {
  font-size: 23rpx;
  font-weight: 700;
  color: #1e3a2f;
  white-space: nowrap;
  flex-shrink: 0;
}

.pl-atwater-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  line-height: 1.5;
  color: #8c948a;
}

.pl-meals-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

/* 零食 5 类芯片与换算结论 */
.pl-puppy-treat-bar {
  margin-top: 20rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: #f4f7f5;
}

.pl-puppy-treat-bar__text {
  font-size: 24rpx;
  line-height: 1.5;
  color: #1e3a2f;
}

.pl-chip-grid {
  margin-top: 22rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.pl-chip {
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  background: #f4f5f2;
}

.pl-chip.active {
  background: #1e3a2f;
}

.pl-chip__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #5c645b;
}

.pl-chip.active .pl-chip__text {
  color: #ffffff;
}

.pl-treat-result {
  margin-top: 24rpx;
  padding: 22rpx 24rpx;
  border-radius: 22rpx;
  background: #f7f8f6;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.pl-treat-result__main {
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.pl-treat-result__sub {
  font-size: 22rpx;
  color: #8c948a;
}

.pl-soft-tip {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #fdf6ec;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.pl-soft-tip__text {
  flex: 1;
  font-size: 22rpx;
  line-height: 1.5;
  color: #94621b;
}

.pl-soft-tip__link {
  font-size: 22rpx;
  font-weight: 700;
  color: #94621b;
  flex-shrink: 0;
}

.pl-warn-box {
  margin-top: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #fdf3f1;
}

.pl-warn-box__text {
  font-size: 22rpx;
  line-height: 1.5;
  color: #b94f3a;
}

.pl-bottom-actions {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.pl-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 26rpx;
  font-size: 28rpx;
  font-weight: 600;
  margin: 0;
}

.pl-btn::after,
.pl-retry-btn::after {
  border: none;
}

.pl-btn--pine {
  background: #1e3a2f;
  color: #ffffff;
}

.pl-btn--outline {
  background: #ffffff;
  color: #1e3a2f;
  border: 1rpx solid rgba(30, 58, 47, 0.2);
}

.pl-retry-btn {
  margin-top: 12rpx;
  display: inline-block;
  padding: 0 32rpx;
  height: 64rpx;
  line-height: 64rpx;
  border-radius: 999rpx;
  background: #eef0ec;
  color: #18201b;
  font-size: 24rpx;
}
</style>
