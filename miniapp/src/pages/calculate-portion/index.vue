<template>
  <view class="planner-page">
    <!-- ==================== 未登录 / 无档案温和引导 ==================== -->
    <view v-if="!isLoggedIn" class="pl-card pl-guide">
      <SynergyIcon name="scale" color="#1E3A2F" :size="36" />
      <text class="pl-guide__title">登录后按狗狗档案精准计算</text>
      <text class="pl-guide__desc">
        关联狗狗体重、体况与正在执行的体重管理计划，算出每天鲜食、狗粮与零食怎么配。
      </text>
      <button class="pl-btn pl-btn--pine" @tap="goToLogin">立即登录</button>
    </view>

    <view v-else-if="dogsLoading && dogs.length === 0" class="pl-card pl-state">
      <text class="pl-state__text">正在加载狗狗档案...</text>
    </view>

    <view v-else-if="dogs.length === 0" class="pl-card pl-guide">
      <SynergyIcon name="scale" color="#1E3A2F" :size="36" />
      <text class="pl-guide__title">还没有狗狗档案</text>
      <text class="pl-guide__desc">建档后就能按最新体重和体重计划算出每天该喂多少。</text>
      <button class="pl-btn pl-btn--pine" @tap="goToCreateDog">创建狗狗档案</button>
    </view>

    <template v-else>
      <!-- ==================== 1. 顶部深松绿能量总览卡（第 8.5 条） ==================== -->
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
              <SynergyIcon name="chevron" color="#D5E4DA" :size="20" />
            </view>
          </picker>

          <view class="pl-plan-badge" :class="{ 'pl-plan-badge--active': isPlanApplied }">
            <SynergyIcon
              :name="isPlanApplied ? 'check' : 'flame'"
              :color="isPlanApplied ? '#FBF5E8' : '#D5E4DA'"
              :size="20"
            />
            <text class="pl-plan-badge__text">{{ planHeroBadgeText }}</text>
          </view>
        </view>

        <view class="pl-hero__kcal-row">
          <view>
            <text class="pl-hero__label">今日目标总热量</text>
            <view class="pl-hero__num-wrap">
              <text class="pl-hero__num">{{ Math.round(grossTargetKcal) }}</text>
              <text class="pl-hero__unit">kcal/天</text>
            </view>
          </view>

          <view v-if="isPlanApplied && baselineDiffText" class="pl-hero__diff">
            <text class="pl-hero__diff-text">{{ baselineDiffText }}</text>
            <text class="pl-hero__meals">每日 {{ safeMealsPerDay }} 顿</text>
          </view>
          <view v-else class="pl-hero__diff">
            <text class="pl-hero__meals">每日 {{ safeMealsPerDay }} 顿</text>
          </view>
        </view>

        <!-- 三色能量比例条（鲜食 / 狗粮 / 零食） -->
        <view class="pl-bar-wrap">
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
          <view class="pl-legend">
            <view v-if="freshSharePercent > 0" class="pl-legend__item">
              <view class="pl-legend__dot pl-legend__dot--fresh" />
              <text class="pl-legend__text">鲜食 {{ freshSharePercent }}%</text>
            </view>
            <view v-if="kibbleSharePercent > 0" class="pl-legend__item">
              <view class="pl-legend__dot pl-legend__dot--kibble" />
              <text class="pl-legend__text">狗粮 {{ kibbleSharePercent }}%</text>
            </view>
            <view class="pl-legend__item">
              <view class="pl-legend__dot pl-legend__dot--treat" />
              <text class="pl-legend__text">零食 {{ treatSharePercent }}%（{{ Math.round(effectiveTreatKcal) }} kcal）</text>
            </view>
          </view>
        </view>
      </view>

      <!-- ==================== 2. 零食热量预扣 ==================== -->
      <view class="pl-card">
        <view class="pl-card__head">
          <view class="pl-card__title-wrap">
            <SynergyIcon name="treat" color="#A88342" :size="26" />
            <text class="pl-card__title">今日零食预留</text>
          </view>
          <text class="pl-card__sub">正餐可用 {{ Math.round(netFoodKcal) }} kcal</text>
        </view>

        <view class="pl-treat-tabs">
          <view
            v-for="opt in treatPresetOptions"
            :key="opt.key"
            class="pl-treat-tab"
            :class="{ active: treatMode === opt.key }"
            @tap="selectTreatPreset(opt.key)"
          >
            <text class="pl-treat-tab__text">{{ opt.label }}</text>
          </view>
        </view>

        <view v-if="treatMode === 'MANUAL'" class="pl-treat-manual">
          <text class="pl-treat-manual__label">今日零食大约（kcal）</text>
          <input
            class="pl-treat-manual__input"
            type="digit"
            :value="manualTreatText"
            placeholder="例如 40"
            @input="onManualTreatInput"
          />
        </view>

        <view v-if="isTreatOverCap" class="pl-warn-box">
          <SynergyIcon name="alert" color="#B0651A" :size="24" />
          <text class="pl-warn-box__text">
            零食已超过每日总需求的 10%（当前约 {{ treatSharePercent }}%），长期如此容易影响控重速度与正餐营养均衡。
          </text>
        </view>
      </view>

      <!-- ==================== 3. 三模式切换（混合喂养 / 自有狗粮 / Setar鲜食） ==================== -->
      <view class="pl-card">
        <view class="pl-mode-tabs">
          <view
            class="pl-mode-tab"
            :class="{ active: feedingMode === 'mixed' }"
            @tap="switchFeedingMode('mixed')"
          >
            <SynergyIcon
              name="mix"
              :color="feedingMode === 'mixed' ? '#FFFFFF' : '#74796B'"
              :size="24"
            />
            <text class="pl-mode-tab__text">混合喂养</text>
          </view>
          <view
            class="pl-mode-tab"
            :class="{ active: feedingMode === 'kibble' }"
            @tap="switchFeedingMode('kibble')"
          >
            <SynergyIcon
              name="bolt"
              :color="feedingMode === 'kibble' ? '#FFFFFF' : '#74796B'"
              :size="24"
            />
            <text class="pl-mode-tab__text">自有狗粮</text>
          </view>
          <view
            class="pl-mode-tab"
            :class="{ active: feedingMode === 'fresh' }"
            @tap="switchFeedingMode('fresh')"
          >
            <SynergyIcon
              name="chef"
              :color="feedingMode === 'fresh' ? '#FFFFFF' : '#74796B'"
              :size="24"
            />
            <text class="pl-mode-tab__text">Setar鲜食</text>
          </view>
        </view>

        <!-- 混合喂养：鲜食 / 狗粮热量比例滑块 -->
        <view v-if="feedingMode === 'mixed'" class="pl-split-box">
          <view class="pl-split-box__head">
            <text class="pl-split-box__title">正餐搭配比例</text>
            <text class="pl-split-box__val">
              鲜食 {{ mixedFreshPct }}% · 狗粮 {{ 100 - mixedFreshPct }}%
            </text>
          </view>
          <slider
            :value="mixedFreshPct"
            min="10"
            max="90"
            step="5"
            activeColor="#1E3A2F"
            backgroundColor="#E3E7DC"
            block-size="20"
            @change="onMixedSliderChange"
            @changing="onMixedSliderChange"
          />
          <view class="pl-split-box__sub">
            <text>鲜食分配 {{ Math.round(freshFoodKcalBudget) }} kcal</text>
            <text>狗粮分配 {{ Math.round(kibbleKcalBudget) }} kcal</text>
          </view>
        </view>

        <!-- Setar鲜食区块（混合 & 纯鲜食均展示） -->
        <view v-if="feedingMode === 'fresh' || feedingMode === 'mixed'" class="pl-subblock">
          <text class="pl-subblock__title">选择搭配的Setar鲜食</text>
          <view v-if="storeRecipesLoading && storeRecipes.length === 0" class="pl-state">
            <text class="pl-state__text">正在加载本店鲜食食谱...</text>
          </view>
          <view v-else-if="storeRecipesError && storeRecipes.length === 0" class="pl-state">
            <text class="pl-state__text">{{ storeRecipesError }}</text>
            <button class="pl-retry-btn" @tap="loadStoreRecipes">重新加载</button>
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
                <view
                  class="pl-recipe-item__tag"
                  :class="{ active: selectedStoreRecipeId === recipe.id }"
                >
                  <text>{{ selectedStoreRecipeId === recipe.id ? '已选' : '选择' }}</text>
                </view>
              </view>
            </view>
          </scroll-view>
        </view>

        <!-- 自有狗粮输入区块（混合 & 自有狗粮均展示） -->
        <view v-if="feedingMode === 'kibble' || feedingMode === 'mixed'" class="pl-subblock">
          <view class="pl-subblock__head">
            <text class="pl-subblock__title">自有狗粮热量密度</text>
            <view class="pl-sub-tabs">
              <text
                class="pl-sub-tab"
                :class="{ active: inputMode === 'direct' }"
                @tap="switchKibbleInputMode('direct')"
              >直接填热量</text>
              <text
                class="pl-sub-tab"
                :class="{ active: inputMode === 'atwater' }"
                @tap="switchKibbleInputMode('atwater')"
              >营养成分表估算</text>
            </view>
          </view>

          <view v-if="inputMode === 'direct'" class="pl-kibble-inputs">
            <view class="pl-input-row">
              <input
                class="pl-input"
                type="digit"
                v-model="foodInfo.energyDensity"
                placeholder="包装袋标示代谢能（例如 360）"
              />
              <picker
                :range="energyUnits"
                :value="energyUnitIndex"
                @change="onEnergyUnitChange"
              >
                <view class="pl-unit-picker">
                  <text>{{ energyUnits[energyUnitIndex] }}</text>
                  <SynergyIcon name="chevron" color="#74796B" :size="20" />
                </view>
              </picker>
            </view>
          </view>

          <view v-else class="pl-atwater-grid">
            <view class="pl-atwater-row">
              <text class="pl-atwater-row__label">粗蛋白 (%)</text>
              <input class="pl-atwater-row__input" type="digit" v-model="foodInfo.protein" placeholder="28" @input="calculateAtwater" />
            </view>
            <view class="pl-atwater-row">
              <text class="pl-atwater-row__label">粗脂肪 (%)</text>
              <input class="pl-atwater-row__input" type="digit" v-model="foodInfo.fat" placeholder="14" @input="calculateAtwater" />
            </view>
            <view class="pl-atwater-row">
              <text class="pl-atwater-row__label">水分 (%)</text>
              <input class="pl-atwater-row__input" type="digit" v-model="foodInfo.moisture" placeholder="10" @input="calculateAtwater" />
            </view>
            <view class="pl-atwater-row">
              <text class="pl-atwater-row__label">粗灰分 (%)</text>
              <input class="pl-atwater-row__input" type="digit" v-model="foodInfo.ash" placeholder="7" @input="calculateAtwater" />
            </view>
            <view class="pl-atwater-row">
              <text class="pl-atwater-row__label">粗纤维 (%)</text>
              <input class="pl-atwater-row__input" type="digit" v-model="foodInfo.fiber" placeholder="4" @input="calculateAtwater" />
            </view>
            <view class="pl-atwater-summary">
              <text>推算热量密度：{{ calculatedEnergy > 0 ? Math.round(calculatedEnergy) : '--' }} kcal/100g</text>
            </view>
          </view>

          <view class="pl-meals-row">
            <text class="pl-meals-row__label">每天喂食次数</text>
            <view class="pl-meals-row__right">
              <input
                class="pl-meals-input"
                type="number"
                v-model="foodInfo.mealsPerDay"
                placeholder="2"
              />
              <text class="pl-meals-row__unit">顿/天</text>
            </view>
          </view>

          <button class="pl-btn pl-btn--pine pl-calc-btn" @tap="validateKibbleInputs">
            刷新喂食克数
          </button>
        </view>
      </view>

      <!-- ==================== 4. 喂食结果输出卡片 ==================== -->
      <view v-if="selectedDog" class="pl-card pl-result-card">
        <view class="pl-card__head">
          <view class="pl-card__title-wrap">
            <SynergyIcon name="bowl" color="#1E3A2F" :size="28" />
            <text class="pl-card__title">今日喂食清单</text>
          </view>
          <text v-if="freshFoodCalc?.lifeStageLabel" class="pl-stage-tag">
            {{ freshFoodCalc.lifeStageMatched ? `已匹配 ${freshFoodCalc.lifeStageLabel}` : `${freshFoodCalc.lifeStageLabel}版` }}
          </text>
        </view>

        <view v-if="freshCalcLoading" class="pl-state">
          <text class="pl-state__text">正在为 {{ selectedDog.name }} 计算鲜食克重...</text>
        </view>

        <view v-else-if="freshCalcError && feedingMode !== 'kibble'" class="pl-state">
          <text class="pl-state__text">{{ freshCalcError }}</text>
          <button class="pl-retry-btn" @tap="retryFreshFoodCalculation">重新计算</button>
        </view>

        <view v-else class="pl-result-rows">
          <view
            v-if="feedingMode === 'fresh' || feedingMode === 'mixed'"
            class="pl-result-row pl-result-row--fresh"
          >
            <view class="pl-result-row__left">
              <text class="pl-result-row__title">
                Setar鲜食{{ selectedStoreRecipe ? `（${selectedStoreRecipe.name}）` : '' }}
              </text>
              <text class="pl-result-row__sub">
                分配 {{ Math.round(freshFoodKcalBudget) }} kcal · 每天 {{ safeMealsPerDay }} 顿
              </text>
            </view>
            <view class="pl-result-row__right">
              <text class="pl-result-row__grams">{{ plannedFreshDailyG }} g/天</text>
              <text class="pl-result-row__meal">约 {{ plannedFreshPerMealG }} g/顿</text>
            </view>
          </view>

          <view
            v-if="feedingMode === 'kibble' || feedingMode === 'mixed'"
            class="pl-result-row pl-result-row--kibble"
          >
            <view class="pl-result-row__left">
              <text class="pl-result-row__title">自有狗粮</text>
              <text class="pl-result-row__sub">
                {{
                  kibbleKcalPer100g > 0
                    ? `分配 ${Math.round(kibbleKcalBudget)} kcal · ${Math.round(kibbleKcalPer100g)} kcal/100g`
                    : '填写上面狗粮热量后立刻算出克数'
                }}
              </text>
            </view>
            <view class="pl-result-row__right">
              <text class="pl-result-row__grams">
                {{ kibbleDailyG > 0 ? `${kibbleDailyG} g/天` : '-- g' }}
              </text>
              <text class="pl-result-row__meal">
                {{ kibblePerMealG > 0 ? `约 ${kibblePerMealG} g/顿` : '待填入狗粮热量' }}
              </text>
            </view>
          </view>

          <view class="pl-result-row pl-result-row--treat">
            <view class="pl-result-row__left">
              <text class="pl-result-row__title">每日零食预算</text>
              <text class="pl-result-row__sub">已从正餐中预扣，避免额外吃多</text>
            </view>
            <view class="pl-result-row__right">
              <text class="pl-result-row__grams">{{ Math.round(effectiveTreatKcal) }} kcal</text>
              <text class="pl-result-row__meal">约占 {{ treatSharePercent }}%</text>
            </view>
          </view>
        </view>

        <view class="pl-result-foot">
          <text class="pl-result-foot__text">
            按 {{ selectedDog.name }} 当前档案与{{ isPlanApplied ? '体重管理计划' : '日常维持热量' }}推算，建议配合电子秤称量。
          </text>
        </view>

        <!-- 仅从首页算饭量进入、且处于Setar鲜食模式时保留轻入口；体重 tab 进入不放订购推送 -->
        <view
          v-if="entryFrom !== 'weight' && feedingMode === 'fresh' && freshFoodCalc"
          class="pl-result-actions"
        >
          <button class="pl-btn pl-btn--pine" @tap="goOrderWithFreshPlan">
            按此方案去订购
          </button>
          <button class="pl-btn pl-btn--outline" @tap="goDetailWithFreshPlan">
            查看食谱详情
          </button>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import SynergyIcon from '../../components/common/SynergyIcon.vue'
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
  energyDensity?: number
  energyUnit?: string
  protein?: number
  fat?: number
  moisture?: number
  ash?: number
  fiber?: number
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

const feedingMode = ref<'mixed' | 'kibble' | 'fresh'>('fresh')
const inputMode = ref<'direct' | 'atwater'>('direct')
const mixedFreshPct = ref(50)

const treatMode = ref<'NONE' | 'PCT5' | 'PCT10' | 'MANUAL'>('PCT5')
const manualTreatText = ref('30')
const treatPresetOptions: Array<{ key: 'NONE' | 'PCT5' | 'PCT10' | 'MANUAL'; label: string }> = [
  { key: 'NONE', label: '不喂 0%' },
  { key: 'PCT5', label: '少量 5%' },
  { key: 'PCT10', label: '上限 10%' },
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
    if (energyCalculation.value.planStatus === 'MAINTENANCE') return '维持计划生效'
    return energyCalculation.value.planDirection === 'GAIN' ? '增重计划生效' : '减重计划生效'
  }
  return '档案原热量'
})

const grossTargetKcal = computed(() => calculateDER())

const baselineDiffText = computed(() => {
  const ec = energyCalculation.value
  if (!ec || ec.energySource !== 'PLAN' || typeof ec.baselineFinalFoodKcal !== 'number') {
    return ''
  }
  if (ec.planMode === 'PUPPY_BODY_CONDITION') {
    return '正餐足量 · 零食已清零'
  }
  const baselineGross =
    typeof ec.baselineGrossKcal === 'number' && ec.baselineGrossKcal > 0
      ? ec.baselineGrossKcal
      : ec.baselineFinalFoodKcal + (ec.baselineTreatDeduction ?? ec.treatDeduction ?? 0)
  const diff = Math.round((ec.der || 0) - baselineGross)
  if (diff === 0) return '与原维持量持平'
  return `较原维持 ${diff > 0 ? `+${diff}` : diff} kcal`
})

const effectiveTreatKcal = computed(() => {
  const total = grossTargetKcal.value
  if (total <= 0) return 0
  if (treatMode.value === 'NONE') return 0
  if (treatMode.value === 'PCT5') return Math.round(total * 0.05)
  if (treatMode.value === 'PCT10') return Math.round(total * 0.1)
  const manual = Number(manualTreatText.value)
  if (!Number.isFinite(manual) || manual <= 0) return 0
  return Math.min(manual, total)
})

const treatSharePercent = computed(() => {
  const total = grossTargetKcal.value
  if (total <= 0) return 0
  return Math.min(100, Math.round((effectiveTreatKcal.value / total) * 100))
})

const isTreatOverCap = computed(() => treatSharePercent.value > 10)

const netFoodKcal = computed(() => Math.max(0, grossTargetKcal.value - effectiveTreatKcal.value))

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
  if (Number.isFinite(raw) && raw >= 1) return Math.round(raw)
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

const kibbleDailyG = computed(() => {
  if (kibbleKcalPer100g.value <= 0 || kibbleKcalBudget.value <= 0) return 0
  return Math.round((kibbleKcalBudget.value / kibbleKcalPer100g.value) * 100)
})

const kibblePerMealG = computed(() =>
  kibbleDailyG.value > 0 ? Math.round(kibbleDailyG.value / safeMealsPerDay.value) : 0,
)

const plannedFreshDailyG = computed(() => {
  const calc = freshFoodCalc.value
  if (!calc || freshFoodKcalBudget.value <= 0) return 0
  if (calc.energyDensityKcalPerKg > 0) {
    return Math.round((freshFoodKcalBudget.value / calc.energyDensityKcalPerKg) * 1000)
  }
  if (calc.dailyKcal > 0 && calc.dailyIntakeG > 0) {
    return Math.round((freshFoodKcalBudget.value / calc.dailyKcal) * calc.dailyIntakeG)
  }
  return calc.dailyIntakeG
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
  uni.setNavigationBarTitle({ title: '控重喂食规划' })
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

      if (!selectedStoreRecipeId.value && storeRecipes.value.length > 0) {
        selectedStoreRecipeId.value = storeRecipes.value[0].id
      }
      if (selectedDog.value && selectedStoreRecipe.value && !freshFoodCalc.value) {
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

async function onDogPickerChange(e: any): Promise<void> {
  const index = Number(e?.detail?.value)
  if (!Number.isFinite(index) || index < 0 || index >= dogs.value.length) return
  await selectDog(index)
}

async function selectDog(index: number): Promise<void> {
  const dog = dogs.value[index]
  if (!dog) return
  selectedDogIndex.value = index
  selectedDog.value = dog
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
      // 幼犬温和控体态模式自动把零食配额置为 0%（不减正餐、只砍零食）
      if (
        res.data.energySource === 'PLAN' &&
        res.data.planMode === 'PUPPY_BODY_CONDITION'
      ) {
        treatMode.value = 'NONE'
      }
    }
  } catch (err) {
    console.error('[CalculatePortion] Failed to load energy calculation:', err)
  }
}

function selectTreatPreset(key: 'NONE' | 'PCT5' | 'PCT10' | 'MANUAL'): void {
  treatMode.value = key
}

function onManualTreatInput(e: any): void {
  manualTreatText.value = String(e?.detail?.value ?? '')
}

function switchFeedingMode(mode: 'mixed' | 'kibble' | 'fresh'): void {
  feedingMode.value = mode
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
      freshCalcError.value = '饭量计算失败，请稍后重试'
    }
  } catch {
    if (requestSeq !== freshCalcRequestSeq) return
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

function switchKibbleInputMode(mode: 'direct' | 'atwater'): void {
  inputMode.value = mode
}

function onEnergyUnitChange(e: any): void {
  energyUnitIndex.value = Number(e?.detail?.value) || 0
  foodInfo.value.energyUnit = energyUnits[energyUnitIndex.value]
}

function calculateAtwater(): void {
  const protein = Number(foodInfo.value.protein) || 0
  const fat = Number(foodInfo.value.fat) || 0
  const moisture = Number(foodInfo.value.moisture) || 0
  const ash = Number(foodInfo.value.ash) || 0
  const fiber = Number(foodInfo.value.fiber) || 0
  const carbs = Math.max(0, 100 - protein - fat - moisture - ash - fiber)
  calculatedEnergy.value = protein * 4 + fat * 9 + carbs * 4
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

function validateKibbleInputs(): void {
  if (!isLoggedIn.value) {
    goToLogin()
    return
  }
  if (!selectedDog.value) {
    uni.showToast({ title: '请先选择狗狗', icon: 'none' })
    return
  }
  const weight = selectedDog.value.currentWeightKg || 0
  if (!Number.isFinite(weight) || weight <= 0) {
    uni.showToast({ title: '当前体重数据异常，请先完善狗狗档案', icon: 'none' })
    return
  }
  const rawMeals = foodInfo.value.mealsPerDay
  const parsedMeals =
    rawMeals === undefined || rawMeals === null || String(rawMeals).trim() === ''
      ? 2
      : Number(rawMeals)
  if (!Number.isFinite(parsedMeals) || parsedMeals < 1) {
    uni.showToast({ title: '请输入每天喂食次数（至少1次）', icon: 'none' })
    return
  }
  if (inputMode.value === 'direct') {
    if (!foodInfo.value.energyDensity || Number(foodInfo.value.energyDensity) <= 0) {
      uni.showToast({ title: '请输入有效的狗粮热量密度', icon: 'none' })
      return
    }
  } else {
    calculateAtwater()
    const total =
      (Number(foodInfo.value.protein) || 0) +
      (Number(foodInfo.value.fat) || 0) +
      (Number(foodInfo.value.moisture) || 0) +
      (Number(foodInfo.value.ash) || 0) +
      (Number(foodInfo.value.fiber) || 0)
    if (total > 100 || calculatedEnergy.value <= 0) {
      uni.showToast({ title: '请核对营养成分占比，总和不能超过 100%', icon: 'none' })
      return
    }
  }
  uni.showToast({ title: '已按最新配比更新喂食克数', icon: 'none' })
}
</script>

<style scoped lang="scss">
.planner-page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 24rpx 24rpx calc(56rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 20rpx;
  box-sizing: border-box;
}

.pl-card {
  background: #ffffff;
  border-radius: 26rpx;
  padding: 26rpx 24rpx;
  border: 1rpx solid #e3e7dc;
}

.pl-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 48rpx 32rpx;
  gap: 14rpx;
}

.pl-guide__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #22241e;
}

.pl-guide__desc {
  font-size: 25rpx;
  line-height: 1.55;
  color: #74796b;
}

.pl-state {
  padding: 28rpx 16rpx;
  text-align: center;
}

.pl-state__text {
  font-size: 25rpx;
  color: #74796b;
}

/* 顶部深松绿能量卡 */
.pl-hero {
  background: linear-gradient(155deg, #1e3a2f 0%, #2b5243 100%);
  border-radius: 28rpx;
  padding: 28rpx 26rpx;
  color: #ffffff;
}

.pl-hero__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.pl-dog-pill {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.14);
}

.pl-dog-pill__name {
  font-size: 25rpx;
  font-weight: 700;
  color: #ffffff;
}

.pl-dog-pill__wt {
  font-size: 22rpx;
  color: #d5e4da;
}

.pl-plan-badge {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.12);
}

.pl-plan-badge--active {
  background: #a88342;
}

.pl-plan-badge__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #ffffff;
}

.pl-hero__kcal-row {
  margin-top: 22rpx;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16rpx;
}

.pl-hero__label {
  display: block;
  font-size: 23rpx;
  color: #c8dacd;
}

.pl-hero__num-wrap {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  margin-top: 4rpx;
}

.pl-hero__num {
  font-size: 56rpx;
  font-weight: 700;
  line-height: 1;
  color: #ffffff;
}

.pl-hero__unit {
  font-size: 24rpx;
  color: #d5e4da;
}

.pl-hero__diff {
  text-align: right;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.pl-hero__diff-text {
  font-size: 23rpx;
  color: #fbf5e8;
}

.pl-hero__meals {
  font-size: 22rpx;
  color: #c8dacd;
}

/* 三色能量条 */
.pl-bar-wrap {
  margin-top: 22rpx;
}

.pl-bar {
  height: 16rpx;
  border-radius: 999rpx;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.16);
  display: flex;
}

.pl-bar__seg {
  height: 100%;
  transition: width 0.2s ease;
}

.pl-bar__seg--fresh {
  background: #6cc28e;
}

.pl-bar__seg--kibble {
  background: #d8b36a;
}

.pl-bar__seg--treat {
  background: #ee964b;
}

.pl-legend {
  margin-top: 12rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 18rpx;
}

.pl-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
}

.pl-legend__dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
}

.pl-legend__dot--fresh {
  background: #6cc28e;
}

.pl-legend__dot--kibble {
  background: #d8b36a;
}

.pl-legend__dot--treat {
  background: #ee964b;
}

.pl-legend__text {
  font-size: 22rpx;
  color: #e4ede7;
}

/* 卡片头 */
.pl-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.pl-card__title-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.pl-card__title {
  font-size: 29rpx;
  font-weight: 700;
  color: #22241e;
}

.pl-card__sub {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.pl-treat-tabs {
  display: flex;
  gap: 10rpx;
}

.pl-treat-tab {
  flex: 1;
  text-align: center;
  padding: 14rpx 6rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
  border: 1rpx solid transparent;
}

.pl-treat-tab.active {
  background: #fbf5e8;
  border-color: #a88342;
}

.pl-treat-tab__text {
  font-size: 23rpx;
  font-weight: 600;
  color: #22241e;
}

.pl-treat-manual {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
}

.pl-treat-manual__label {
  font-size: 24rpx;
  color: #4f5448;
}

.pl-treat-manual__input {
  width: 180rpx;
  text-align: right;
  font-size: 28rpx;
  font-weight: 700;
  color: #22241e;
}

.pl-warn-box {
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: #fef5ea;
  display: flex;
  align-items: flex-start;
  gap: 10rpx;
}

.pl-warn-box__text {
  flex: 1;
  font-size: 23rpx;
  line-height: 1.5;
  color: #b0651a;
}

/* 模式 tabs */
.pl-mode-tabs {
  display: flex;
  padding: 6rpx;
  border-radius: 999rpx;
  background: #ecefe6;
  gap: 6rpx;
}

.pl-mode-tab {
  flex: 1;
  height: 70rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.pl-mode-tab.active {
  background: #1e3a2f;
}

.pl-mode-tab__text {
  font-size: 25rpx;
  font-weight: 600;
  color: #74796b;
}

.pl-mode-tab.active .pl-mode-tab__text {
  color: #ffffff;
}

.pl-split-box {
  margin-top: 20rpx;
  padding: 18rpx 18rpx;
  border-radius: 20rpx;
  background: #f3f5ee;
}

.pl-split-box__head,
.pl-split-box__sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 23rpx;
  color: #4f5448;
}

.pl-split-box__val {
  font-weight: 700;
  color: #1e3a2f;
}

.pl-subblock {
  margin-top: 22rpx;
}

.pl-subblock__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.pl-subblock__title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #22241e;
  margin-bottom: 10rpx;
}

.pl-sub-tabs {
  display: flex;
  gap: 12rpx;
}

.pl-sub-tab {
  font-size: 23rpx;
  color: #74796b;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #f3f5ee;
}

.pl-sub-tab.active {
  color: #1e3a2f;
  background: #eaf2ee;
  font-weight: 600;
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
  gap: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 18rpx;
  background: #f8faf6;
  border: 1rpx solid transparent;
}

.pl-recipe-item.selected {
  background: #eaf2ee;
  border-color: #1e3a2f;
}

.pl-recipe-item__img,
.pl-recipe-item__placeholder {
  width: 76rpx;
  height: 76rpx;
  border-radius: 14rpx;
  flex-shrink: 0;
}

.pl-recipe-item__placeholder {
  background: #dde5dc;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.pl-recipe-item__meta {
  flex: 1;
  min-width: 0;
}

.pl-recipe-item__name {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #22241e;
}

.pl-recipe-item__kcal {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #74796b;
}

.pl-recipe-item__tag {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #ffffff;
  font-size: 22rpx;
  color: #74796b;
}

.pl-recipe-item__tag.active {
  background: #1e3a2f;
  color: #ffffff;
  font-weight: 600;
}

.pl-input-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.pl-input {
  flex: 1;
  background: #f3f5ee;
  border-radius: 16rpx;
  padding: 16rpx 20rpx;
  font-size: 27rpx;
  color: #22241e;
}

.pl-unit-picker {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.pl-atwater-grid {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.pl-atwater-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: #f3f5ee;
}

.pl-atwater-row__label {
  font-size: 24rpx;
  color: #4f5448;
}

.pl-atwater-row__input {
  width: 160rpx;
  text-align: right;
  font-size: 26rpx;
  color: #22241e;
}

.pl-atwater-summary {
  padding: 10rpx 16rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.pl-meals-row {
  margin-top: 14rpx;
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pl-meals-row__label {
  font-size: 25rpx;
  color: #4f5448;
}

.pl-meals-row__right {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.pl-meals-input {
  width: 90rpx;
  text-align: right;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.pl-meals-row__unit {
  font-size: 24rpx;
  color: #74796b;
}

.pl-calc-btn {
  margin-top: 16rpx;
  width: 100%;
}

/* 结果卡 */
.pl-stage-tag {
  font-size: 22rpx;
  font-weight: 600;
  color: #2c6e49;
  background: #eaf5ee;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
}

.pl-result-rows {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.pl-result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx 18rpx;
  border-radius: 18rpx;
  background: #f3f5ee;
}

.pl-result-row--fresh {
  background: #eaf2ee;
}

.pl-result-row--kibble {
  background: #fbf5e8;
}

.pl-result-row__left {
  flex: 1;
  min-width: 0;
}

.pl-result-row__title {
  display: block;
  font-size: 27rpx;
  font-weight: 700;
  color: #22241e;
}

.pl-result-row__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #74796b;
}

.pl-result-row__right {
  text-align: right;
  flex-shrink: 0;
}

.pl-result-row__grams {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.pl-result-row__meal {
  display: block;
  margin-top: 2rpx;
  font-size: 22rpx;
  color: #74796b;
}

.pl-result-foot {
  margin-top: 14rpx;
}

.pl-result-foot__text {
  font-size: 22rpx;
  line-height: 1.5;
  color: #74796b;
}

.pl-result-actions {
  margin-top: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.pl-btn {
  width: 100%;
  height: 82rpx;
  line-height: 82rpx;
  border-radius: 999rpx;
  font-size: 27rpx;
  font-weight: 600;
  text-align: center;
  border: none;
}

.pl-btn::after {
  border: none;
}

.pl-btn--pine {
  background: #1e3a2f;
  color: #ffffff;
}

.pl-btn--outline {
  background: #ffffff;
  color: #1e3a2f;
  border: 1rpx solid #cbd5cc;
}

.pl-retry-btn {
  margin-top: 12rpx;
  display: inline-flex;
  padding: 0 24rpx;
  height: 60rpx;
  line-height: 60rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  background: #eaf2ee;
  color: #1e3a2f;
  border: none;
}
</style>
