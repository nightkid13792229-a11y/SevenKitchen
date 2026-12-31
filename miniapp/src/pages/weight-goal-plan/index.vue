<template>
  <view class="plan-page">
    <!-- ==================== 新建计划 ==================== -->
    <template v-if="mode === 'create'">
      <!-- 孕哺期保护态 -->
      <view v-if="reproductionBlocked && !loading" class="card">
        <text class="card__title">孕哺期营养保护中</text>
        <text class="card__desc">怀孕或哺乳期需优先保障母犬与幼崽营养，暂不支持开启增减重计划。</text>
        <button class="btn btn--primary" @tap="goBack">返回</button>
      </view>

      <!-- 增重 / 减重前快速安全确认 -->
      <view v-else-if="showScreening" class="card">
        <text class="card__title">快速安全确认</text>

        <view v-for="q in activeScreeningQuestions" :key="q.key" class="screen-row">
          <text class="screen-row__title">{{ q.title }}</text>
          <view class="screen-row__options">
            <view
              v-for="opt in [{ label: '否', value: false }, { label: '是', value: true }]"
              :key="opt.label"
              class="screen-option"
              :class="{ active: screeningAnswers[q.key] === opt.value }"
              @tap="screeningAnswers[q.key] = opt.value"
            >{{ opt.label }}</view>
          </view>
        </view>

        <view v-if="screeningResult.needsVet" class="alert alert--danger">
          <view class="alert__head">
            <text class="alert__title">建议先带狗狗去兽医看看</text>
            <text class="alert__link" @tap="openGuide('redflags')">原因 ›</text>
          </view>
          <text class="alert__text">
            所选情况可能与健康问题有关，建议先由兽医排查确认后再控重。
          </text>
        </view>

        <view v-else-if="screeningResult.hasChronicCondition" class="alert alert--warm">
          <text class="alert__text">已默认匹配温和档起步；若有特殊处方忌口请遵医嘱。</text>
        </view>

        <button
          class="btn btn--primary"
          :class="{ 'btn--disabled': !screeningComplete || screeningResult.needsVet }"
          :disabled="!screeningComplete || screeningResult.needsVet"
          @tap="submitScreening"
        >{{ screeningComplete ? '下一步' : '请完成上方确认' }}</button>
      </view>

      <!-- 幼犬温和控体态模式确认（不设减重公斤数，正餐动态足量 + 零食清零） -->
      <template v-else-if="suggestion && suggestion.planMode === 'PUPPY_BODY_CONDITION'">
        <view class="card">
          <text class="card__title">幼犬温和控体态</text>
          <view class="fact-grid">
            <view class="fact">
              <text class="fact__label">当前生长体重</text>
              <text class="fact__value">{{ suggestion.currentWeightKg }} kg</text>
            </view>
            <view class="fact">
              <text class="fact__label">目标</text>
              <text class="fact__value">理想体态</text>
            </view>
            <view class="fact">
              <text class="fact__label">正餐热量</text>
              <text class="fact__value">{{ suggestion.currentKcal }} kcal/天</text>
            </view>
            <view class="fact">
              <text class="fact__label">每日零食额度</text>
              <text class="fact__value">0 g</text>
            </view>
          </view>
          <text class="card__desc">
            正餐随成长动态足量供应，仅暂停额外零食，每 14 天摸肋骨复评体态。
          </text>
        </view>

        <button
          class="btn btn--primary"
          :class="{ 'btn--disabled': submitting }"
          :disabled="submitting"
          @tap="submitCreate"
        >
          {{ submitting ? '开启中…' : '开启幼犬体态管理' }}
        </button>
      </template>

      <!-- 常规成犬减重 / 增重方案确认 -->
      <template v-else-if="suggestion">
        <view class="card">
          <view class="card__head">
            <text class="card__title">
              {{ suggestion.direction === 'LOSS' ? '确认减重目标' : '确认增重目标' }}
            </text>
            <text class="card__guide-link" @tap="openGuide('muscle')">计算原理 ›</text>
          </view>

          <!-- 重度肥胖分阶段小目标切换 -->
          <view v-if="suggestion.stagedTargetWeightKg" class="staged-seg">
            <view
              class="staged-seg__item"
              :class="{ active: useStagedGoal }"
              @tap="pickGoalPreset(true)"
            >阶段小目标 (推荐)</view>
            <view
              class="staged-seg__item"
              :class="{ active: !useStagedGoal }"
              @tap="pickGoalPreset(false)"
            >理想体重</view>
          </view>

          <view class="field">
            <text class="field__label">目标体重（{{ unitLabel }}）</text>
            <view class="field__row">
              <input
                class="field__input"
                type="digit"
                :value="targetInputText"
                placeholder="填写目标体重"
                @input="onTargetInput"
              />
              <view class="unit-toggle">
                <view
                  v-for="opt in unitOptions"
                  :key="opt.value"
                  class="unit-option"
                  :class="{ active: unit === opt.value }"
                  @tap="switchUnit(opt.value)"
                >{{ opt.label }}</view>
              </view>
            </view>
            <text v-if="targetDirectionError" class="field__error">{{ targetDirectionError }}</text>
            <text v-else-if="targetEcho" class="field__echo">{{ targetEcho }}</text>
            <text v-if="!targetDirectionError && targetHint" class="field__hint">{{ targetHint }}</text>
          </view>

          <view class="field">
            <text class="field__label">控重力度</text>
            <view class="intensity-options">
              <view
                v-for="level in suggestionIntensities"
                :key="level.key"
                class="intensity-option"
                :class="{
                  active: intensity === level.key,
                  disabled: level.disabled,
                }"
                @tap="pickCreateIntensity(level)"
              >
                <text class="intensity-option__label">{{ level.label }}</text>
                <text class="intensity-option__kcal">{{ level.kcalText }}</text>
              </view>
            </view>
            <text class="field__hint">{{
              isLossDirection
                ? '越温和越容易护住肌肉，所有档位均在安全范围内。'
                : suggestion.isLargeOrGiantPuppy
                  ? '大型/巨型生长期幼犬锁定标准温和增重，保护骨骼发育。'
                  : '档位越高长肉越快，后续会根据称重节奏动态评估。'
            }}</text>
          </view>

          <view class="summary-strip">
            <view class="summary-strip__item">
              <text class="summary-strip__label">当前体重</text>
              <text class="summary-strip__val">{{ suggestion.currentWeightKg }} kg</text>
            </view>
            <view class="summary-strip__item">
              <text class="summary-strip__label">预计达标</text>
              <text class="summary-strip__val">{{ estimatedText }}</text>
            </view>
          </view>
        </view>

        <button
          class="btn btn--primary"
          :class="{ 'btn--disabled': submitting || Boolean(targetDirectionError) }"
          :disabled="submitting || Boolean(targetDirectionError)"
          @tap="submitCreate"
        >
          {{ submitting ? '开启中…' : '开启计划' }}
        </button>
      </template>

      <view v-else-if="!loading" class="card">
        <text class="card__title">当前体态理想</text>
        <text class="card__desc">{{ emptyReason }}</text>
        <button class="btn btn--primary" @tap="goBack">返回</button>
      </view>
    </template>

    <!-- ==================== 调整计划与历史记录 ==================== -->
    <template v-else>
      <template v-if="plan">
        <view class="card">
          <view class="card__head">
            <text class="card__title">
              {{ plan.planMode === 'PUPPY_BODY_CONDITION' ? '幼犬体态管理' : plan.direction === 'LOSS' ? '减重计划' : '增重计划' }}
            </text>
            <text class="badge">{{ statusLabel }}</text>
          </view>

          <view class="fact-grid">
            <view class="fact">
              <text class="fact__label">起始</text>
              <text class="fact__value">{{ plan.startWeightKg }} kg</text>
            </view>
            <view class="fact">
              <text class="fact__label">当前</text>
              <text class="fact__value">{{ plan.currentWeightKg }} kg</text>
            </view>
            <view v-if="plan.planMode !== 'PUPPY_BODY_CONDITION'" class="fact">
              <text class="fact__label">目标</text>
              <text class="fact__value">{{ plan.targetWeightKg }} kg</text>
            </view>
            <view class="fact">
              <text class="fact__label">每日热量</text>
              <text class="fact__value">{{ plan.currentKcal }} kcal</text>
            </view>
          </view>
        </view>

        <view
          v-if="plan.status !== 'MAINTENANCE' && plan.planMode !== 'PUPPY_BODY_CONDITION'"
          class="card"
        >
          <text class="card__title">修改目标体重</text>

          <view class="field">
            <view class="field__row">
              <input
                class="field__input"
                type="digit"
                :value="targetInputText"
                @input="onTargetInput"
              />
              <view class="unit-toggle">
                <view
                  v-for="opt in unitOptions"
                  :key="opt.value"
                  class="unit-option"
                  :class="{ active: unit === opt.value }"
                  @tap="switchUnit(opt.value)"
                >{{ opt.label }}</view>
              </view>
            </view>
            <text v-if="targetDirectionError" class="field__error">{{ targetDirectionError }}</text>
            <text v-else-if="targetEcho" class="field__echo">{{ targetEcho }}</text>
            <text v-if="!targetDirectionError && targetHint" class="field__hint">{{ targetHint }}</text>
          </view>

          <button
            class="btn btn--primary"
            :class="{ 'btn--disabled': submitting || !targetChanged || Boolean(targetDirectionError) }"
            :disabled="submitting || !targetChanged || Boolean(targetDirectionError)"
            @tap="submitTarget"
          >{{ targetChanged ? '保存目标体重' : '目标体重没有变化' }}</button>
        </view>

        <view v-if="plan.planMode !== 'PUPPY_BODY_CONDITION'" class="card">
          <text class="card__title">力度与微调</text>

          <view class="intensity-options">
            <view
              v-for="level in plan.availableIntensities"
              :key="level.key"
              class="intensity-option"
              :class="{
                active: plan.intensity.key === level.key,
                disabled: !level.allowed,
              }"
              @tap="selectAdjustIntensity(level)"
            >
              <text class="intensity-option__label">{{ level.label }}</text>
              <text class="intensity-option__kcal">{{ level.kcal }} kcal</text>
              <text v-if="!level.allowed" class="intensity-option__lock">超边界</text>
            </view>
          </view>

          <view class="finetune-bar">
            <view class="finetune-btn" @tap="nudgePlanKcal(-5)">
              <text class="finetune-btn__text">-5%</text>
            </view>
            <text class="finetune-current">{{ plan.currentKcal }} kcal/天</text>
            <view class="finetune-btn" @tap="nudgePlanKcal(5)">
              <text class="finetune-btn__text">+5%</text>
            </view>
          </view>
        </view>

        <view v-if="adjustments.length > 0" class="card">
          <text class="card__title">调整记录</text>
          <view v-for="item in adjustments" :key="item.id" class="adjust-row">
            <view class="adjust-row__main">
              <text class="adjust-row__reason">{{ reasonLabel(item.reason) }}</text>
              <text class="adjust-row__date">{{ formatDate(item.createdAt) }}</text>
            </view>
            <text class="adjust-row__energy">
              {{ item.energyBefore }} → {{ item.energyAfter }} kcal
            </text>
            <text v-if="item.note" class="adjust-row__note">{{ item.note }}</text>
          </view>
        </view>

        <view class="danger-zone">
          <button class="btn btn--danger" @tap="confirmCancel">终止计划</button>
          <text class="danger-zone__hint">终止后每日能量将恢复为正常维持量，随时可重新制定。</text>
        </view>
      </template>

      <view v-else-if="!loading" class="card">
        <text class="card__title">没有进行中的计划</text>
        <text class="card__desc">可以回到体重管理页重新制定。</text>
        <button class="btn btn--primary" @tap="goBack">返回</button>
      </view>
    </template>

    <view v-if="loading" class="loading">
      <text class="loading__text">加载中…</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { trackTelemetryEvent } from '../../utils/telemetry'
import {
  weightGoalPlanApi,
  getPlanStatusLabel,
  type WeightGoalPlanView,
  type WeightGoalSuggestionView,
  type WeightGoalAdjustmentView,
  type WeightGoalIntensityKey,
  type WeightGoalScreeningQuestion,
} from '../../api/weight-goal-plan'
import {
  formatWeightForInput,
  formatWeightEcho,
  getWeightUnitLabel,
  parseWeightInputToKg,
  type WeightUnit,
} from '../../utils/weight-unit'

const dogId = ref('')
const mode = ref<'create' | 'adjust'>('create')
const requestedDirection = ref<'LOSS' | 'GAIN' | ''>('')
const loading = ref(false)
const submitting = ref(false)
const reproductionBlocked = ref(false)

const suggestion = ref<WeightGoalSuggestionView | null>(null)
const plan = ref<WeightGoalPlanView | null>(null)
const adjustments = ref<WeightGoalAdjustmentView[]>([])

const targetInputText = ref('')
const unit = ref<WeightUnit>('KG')
const unitOptions: Array<{ value: WeightUnit; label: string }> = [
  { value: 'KG', label: '公斤' },
  { value: 'JIN', label: '斤' },
]
const intensity = ref<WeightGoalIntensityKey>('STANDARD')
const targetWeightKg = ref<number | null>(null)
const useStagedGoal = ref(true)

const showScreening = ref(false)
const gainScreeningQuestions = ref<WeightGoalScreeningQuestion[]>([])
const lossScreeningQuestions = ref<WeightGoalScreeningQuestion[]>([])
const screeningAnswers = ref<Record<string, boolean>>({})

const unitLabel = computed(() => getWeightUnitLabel(unit.value))
const statusLabel = computed(() =>
  plan.value ? getPlanStatusLabel(plan.value.status) : '',
)

const isLossDirection = computed(() => suggestion.value?.direction === 'LOSS')

const activeScreeningQuestions = computed(() =>
  isLossDirection.value ? lossScreeningQuestions.value : gainScreeningQuestions.value,
)

const targetEcho = computed(() =>
  targetWeightKg.value ? formatWeightEcho(targetWeightKg.value, unit.value) : '',
)

const targetDirectionError = computed(() => {
  const base = mode.value === 'create' ? suggestion.value : plan.value
  if (!base || !targetWeightKg.value) return ''
  if (base.planMode === 'PUPPY_BODY_CONDITION') return ''
  if (base.direction === 'LOSS' && targetWeightKg.value >= base.currentWeightKg) {
    return `减重目标需低于当前体重（${base.currentWeightKg} kg）`
  }
  if (base.direction === 'GAIN' && targetWeightKg.value <= base.currentWeightKg) {
    return `增重目标需高于当前体重（${base.currentWeightKg} kg）`
  }
  return ''
})

const targetHint = computed(() => {
  const base = mode.value === 'create' ? suggestion.value : plan.value
  if (!base || !targetWeightKg.value) return ''
  const current = base.currentWeightKg
  const diff = Math.abs(targetWeightKg.value - current) / current
  if (diff > 0.3) {
    return '这个目标与当前体重相差超过 30%，建议确认后再继续。'
  }
  if (diff < 0.05) {
    return '这个目标与当前体重只差不到 5%，变化较小。'
  }
  return ''
})

const isTargetMatchingSuggestion = computed(() => {
  if (!suggestion.value || !targetWeightKg.value) return true
  return Math.abs(targetWeightKg.value - suggestion.value.targetWeightKg) < 0.05
})

const estimatedText = computed(() => {
  const sug = suggestion.value
  if (!sug) return '—'
  if (
    targetWeightKg.value &&
    sug.currentWeightKg > 0 &&
    sug.targetRatePercentPerWeek > 0 &&
    !isTargetMatchingSuggestion.value
  ) {
    const kgToChange = Math.abs(sug.currentWeightKg - targetWeightKg.value)
    const weeklyKg = sug.currentWeightKg * (sug.targetRatePercentPerWeek / 100)
    if (kgToChange > 0 && weeklyKg > 0) {
      const weeks = Math.max(1, Math.ceil(kgToChange / weeklyKg))
      const estDate = new Date(Date.now() + weeks * 7 * 24 * 60 * 60 * 1000)
      return formatDate(estDate.toISOString())
    }
  }
  const date = sug.estimatedGoalDate
  if (!date) return '—'
  return formatDate(date)
})

const suggestionIntensities = computed(() => {
  if (!suggestion.value) return []
  const sug = suggestion.value
  const isLoss = sug.direction === 'LOSS'
  const lockGainStandard = !isLoss && Boolean(sug.isLargeOrGiantPuppy)
  const clampKcal = (raw: number) =>
    Math.min(sug.ceilingKcal, Math.max(sug.floorKcal, Math.round(raw)))
  const showExactKcal = isTargetMatchingSuggestion.value

  return isLoss
    ? [
        {
          key: 'STANDARD',
          label: '标准',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal)} kcal` : '推荐节奏',
          disabled: false,
        },
        {
          key: 'GENTLE',
          label: '温和',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal * 1.1)} kcal` : '温和护肌',
          disabled: false,
        },
        {
          key: 'GENTLER',
          label: '更温和',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal * 1.2)} kcal` : '舒缓过渡',
          disabled: false,
        },
      ]
    : [
        {
          key: 'STANDARD',
          label: '标准',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal)} kcal` : '平稳增重',
          disabled: false,
        },
        {
          key: 'GENTLE',
          label: '加快',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal * 1.09)} kcal` : '略快增重',
          disabled: lockGainStandard,
        },
        {
          key: 'GENTLER',
          label: '更快',
          kcalText: showExactKcal ? `${clampKcal(sug.currentKcal * 1.18)} kcal` : '积极增重',
          disabled: lockGainStandard,
        },
      ]
})

const screeningComplete = computed(() =>
  activeScreeningQuestions.value.every((q) => screeningAnswers.value[q.key] !== undefined),
)

const screeningResult = computed(() => {
  const gainDangerKeys = ['losing_weight', 'poor_appetite', 'vomiting_diarrhea']
  const lossDangerKeys = ['sudden_bloating', 'lethargy_hairloss']
  const dangerKeys = isLossDirection.value ? lossDangerKeys : gainDangerKeys
  const hit = activeScreeningQuestions.value.filter(
    (q) => dangerKeys.includes(q.key) && screeningAnswers.value[q.key] === true,
  )
  return {
    needsVet: hit.length > 0,
    dangerReasons: hit.map((q) => q.title),
    hasChronicCondition:
      isLossDirection.value && screeningAnswers.value.chronic_condition === true,
  }
})

const targetChanged = computed(() => {
  if (!plan.value || !targetWeightKg.value) return false
  return Math.abs(targetWeightKg.value - plan.value.targetWeightKg) > 0.01
})

const emptyReason = ref('当前体况属于理想区间，保持当前喂养节奏即可。')

onLoad(async (options: any) => {
  dogId.value = options?.dogId || ''
  mode.value = options?.mode === 'adjust' ? 'adjust' : 'create'
  const direction = String(options?.direction || '').toUpperCase()
  requestedDirection.value = direction === 'LOSS' || direction === 'GAIN' ? direction : ''
  if (!dogId.value) {
    uni.showToast({ title: '缺少狗狗信息', icon: 'none' })
    return
  }

  loading.value = true
  try {
    if (mode.value === 'create') {
      await loadSuggestion()
    } else {
      await loadPlan()
      await loadAdjustments()
    }
  } finally {
    loading.value = false
  }
})

async function loadSuggestion() {
  const res = await weightGoalPlanApi.suggestion(
    dogId.value,
    requestedDirection.value || undefined,
  )
  if (res.code !== 0) {
    uni.showToast({ title: res.message || '读取失败', icon: 'none' })
    return
  }
  reproductionBlocked.value = Boolean(res.data?.reproductionBlocked)
  if (reproductionBlocked.value) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'weight_plan_reproduction_blocked',
      funnelKey: 'health_share',
      dogId: dogId.value || null,
      properties: { reason: 'reproduction_stage' },
    })
  }
  suggestion.value = res.data?.suggestion ?? null
  gainScreeningQuestions.value = res.data?.screeningQuestions ?? []
  lossScreeningQuestions.value = res.data?.lossScreeningQuestions ?? []

  if (!suggestion.value) {
    return
  }

  // 重度肥胖默认选中第一阶段小目标
  useStagedGoal.value = Boolean(suggestion.value.stagedTargetWeightKg)
  const initialTarget =
    suggestion.value.stagedTargetWeightKg ?? suggestion.value.targetWeightKg
  targetWeightKg.value = initialTarget
  targetInputText.value = formatWeightForInput(initialTarget, unit.value)
  intensity.value = suggestion.value.recommendedIntensityKey || 'STANDARD'

  if (suggestion.value.planMode === 'PUPPY_BODY_CONDITION') {
    showScreening.value = false
  } else if (suggestion.value.direction === 'GAIN' && gainScreeningQuestions.value.length > 0) {
    showScreening.value = true
  } else if (suggestion.value.direction === 'LOSS' && lossScreeningQuestions.value.length > 0) {
    // 减重快筛默认全选“否”，家长按需勾选异常项，10 秒即可通过
    const defaults: Record<string, boolean> = {}
    lossScreeningQuestions.value.forEach((q) => {
      defaults[q.key] = false
    })
    screeningAnswers.value = defaults
    showScreening.value = true
  }
}

async function loadPlan() {
  const res = await weightGoalPlanApi.current(dogId.value)
  plan.value = res.code === 0 ? (res.data ?? null) : null
  if (plan.value) {
    targetWeightKg.value = plan.value.targetWeightKg
    targetInputText.value = formatWeightForInput(plan.value.targetWeightKg, unit.value)
  }
}

async function loadAdjustments() {
  const res = await weightGoalPlanApi.adjustments(dogId.value)
  adjustments.value = res.code === 0 ? (res.data ?? []) : []
}

function toPositiveKgNumber(kgText: string): number | null {
  if (!kgText) return null
  const parsed = Number(kgText)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function openGuide(section: 'bcs' | 'muscle' | 'weigh' | 'treats' | 'redflags') {
  uni.navigateTo({ url: `/pages/weight-goal-plan/guide?section=${section}` })
}

function goBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack()
    return
  }
  uni.redirectTo({
    url: dogId.value
      ? `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId.value)}&tab=weight`
      : '/pages/home/index',
  })
}

function pickGoalPreset(staged: boolean) {
  if (!suggestion.value) return
  useStagedGoal.value = staged
  const next = staged
    ? (suggestion.value.stagedTargetWeightKg ?? suggestion.value.targetWeightKg)
    : suggestion.value.targetWeightKg
  targetWeightKg.value = next
  targetInputText.value = formatWeightForInput(next, unit.value)
}

function pickCreateIntensity(level: { key: string; disabled: boolean }) {
  if (level.disabled) {
    uni.showToast({ title: '大型/巨型幼犬锁定标准温和档护骨骼', icon: 'none' })
    return
  }
  intensity.value = level.key as WeightGoalIntensityKey
}

function onTargetInput(event: any) {
  const raw = String(event?.detail?.value ?? '')
  targetInputText.value = raw
  targetWeightKg.value = toPositiveKgNumber(parseWeightInputToKg(raw, unit.value))
}

function switchUnit(next: WeightUnit) {
  if (next === unit.value) return
  const kg = parseWeightInputToKg(targetInputText.value, unit.value)
  unit.value = next
  targetWeightKg.value = toPositiveKgNumber(kg)
  targetInputText.value = kg ? formatWeightForInput(kg, next) : ''
}

function selectAdjustIntensity(level: { key: string; allowed: boolean }) {
  if (!level.allowed) {
    uni.showToast({
      title: '该档位超出安全热量范围，请选其它档位或用 ±5% 微调',
      icon: 'none',
    })
    return
  }
  void submitIntensity(level.key as WeightGoalIntensityKey)
}

async function nudgePlanKcal(stepDeltaPct: number) {
  try {
    const res = await weightGoalPlanApi.updateCustomKcal(dogId.value, { stepDeltaPct })
    if (res.code === 0 && res.data) {
      plan.value = res.data
      uni.showToast({ title: `已微调至 ${res.data.currentKcal} kcal`, icon: 'none' })
      await loadAdjustments()
    } else {
      uni.showToast({ title: res.message || '微调失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '微调失败', icon: 'none' })
  }
}

function submitScreening() {
  if (screeningResult.value.needsVet) {
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'weight_plan_vet_blocked',
      funnelKey: 'health_share',
      dogId: dogId.value || null,
      properties: { reason: 'needs_vet_screening' },
    })
    uni.showModal({
      title: '建议先就医',
      content: '当前情况建议先带狗狗去兽医排查，确认健康后再制定计划。',
      showCancel: false,
      confirmText: '我知道了',
    })
    return
  }
  if (screeningResult.value.hasChronicCondition) {
    intensity.value = 'GENTLE'
  }
  showScreening.value = false
}

async function submitCreate() {
  if (submitting.value || targetDirectionError.value) return
  const isPuppyMode = suggestion.value?.planMode === 'PUPPY_BODY_CONDITION'
  if (!isPuppyMode && (!targetWeightKg.value || targetWeightKg.value <= 0)) {
    uni.showToast({ title: '请填写有效的目标体重', icon: 'none' })
    return
  }

  submitting.value = true
  try {
    const res = await weightGoalPlanApi.create(dogId.value, {
      direction:
        requestedDirection.value ||
        suggestion.value?.direction ||
        undefined,
      targetWeightKg: isPuppyMode ? undefined : targetWeightKg.value ?? undefined,
      intensity: intensity.value,
      screening: screeningAnswers.value,
    })
    if (res.code === 0) {
      trackTelemetryEvent({
        eventType: 'FUNNEL_STEP',
        eventName: 'weight_plan_created',
        funnelKey: 'health_share',
        dogId: dogId.value || null,
        properties: {
          direction: requestedDirection.value || suggestion.value?.direction || null,
          intensity: intensity.value,
          isPuppyMode,
        },
      })
      uni.showToast({ title: '计划已开启', icon: 'none' })
      setTimeout(() => uni.navigateBack(), 700)
    } else {
      uni.showToast({ title: res.message || '开启失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '开启失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function submitTarget() {
  if (submitting.value || !targetWeightKg.value || targetDirectionError.value) return
  submitting.value = true
  try {
    const res = await weightGoalPlanApi.updateTarget(dogId.value, targetWeightKg.value)
    if (res.code === 0) {
      plan.value = res.data ?? null
      uni.showToast({ title: '目标体重已更新', icon: 'none' })
      await loadAdjustments()
    } else {
      uni.showToast({ title: res.message || '保存失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

async function submitIntensity(key: WeightGoalIntensityKey) {
  try {
    const res = await weightGoalPlanApi.updateIntensity(dogId.value, key)
    if (res.code === 0) {
      plan.value = res.data ?? null
      uni.showToast({ title: '力度已调整', icon: 'none' })
      await loadAdjustments()
    } else {
      uni.showToast({ title: res.message || '调整失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '调整失败', icon: 'none' })
  }
}

function confirmCancel() {
  if (submitting.value) return
  uni.showModal({
    title: '终止当前计划？',
    content: '终止后每日能量将恢复为正常维持量，随时可重新制定。',
    cancelText: '暂不终止',
    confirmText: '确认终止',
    confirmColor: '#B94F3A',
    success: async (res) => {
      if (!res.confirm || submitting.value) return
      submitting.value = true
      try {
        const shouldComplete =
          plan.value?.status === 'MAINTENANCE' || Boolean(plan.value?.goalReached)
        const result = shouldComplete
          ? await weightGoalPlanApi.end(dogId.value)
          : await weightGoalPlanApi.cancel(dogId.value)
        if (result.code === 0) {
          uni.showToast({ title: shouldComplete ? '计划已完成' : '计划已终止', icon: 'none' })
          setTimeout(() => uni.navigateBack(), 700)
        } else {
          uni.showToast({ title: result.message || '操作失败', icon: 'none' })
        }
      } catch (error: any) {
        uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
      } finally {
        submitting.value = false
      }
    },
  })
}

function formatDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

function reasonLabel(reason: string) {
  const isGain = plan.value?.direction === 'GAIN'
  const map: Record<string, string> = {
    RATE_TOO_SLOW: isGain ? '增得偏慢，系统提高每日热量' : '减得偏慢，系统加大力度',
    RATE_TOO_FAST: isGain ? '增得偏快，系统放缓热量增量' : '减得偏快，系统放缓力度',
    MANUAL: '你手动调整',
    MANUAL_FINETUNE: '你微调了每日热量',
    RESUMED: '恢复或开启计划覆盖',
    GOAL_REACHED: '达标，转入维持期',
    MAINTENANCE_UNDERSHOOT: isGain ? '维持期体重偏低，热量上调' : '维持期仍在掉重，热量上调',
    MAINTENANCE_REBOUND: isGain ? '维持期体重略有回落，热量回调' : '维持期体重略有回升，温和下调防反弹',
    FLOOR_REACHED: '已到安全边界，不再调整',
  }
  return map[reason] || reason
}
</script>

<style scoped>
.plan-page {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
  padding: 28rpx;
  padding-bottom: 64rpx;
  background: #f4f5f2;
  min-height: 100vh;
}

.card {
  padding: 34rpx;
  border-radius: 36rpx;
  background: #ffffff;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
}

.card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.card__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #18201b;
}

.card__guide-link {
  font-size: 23rpx;
  color: #8c948a;
}

.alert__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.alert__link {
  font-size: 23rpx;
  font-weight: 600;
  color: #b94f3a;
}

.card__desc {
  display: block;
  margin-top: 14rpx;
  font-size: 25rpx;
  line-height: 1.6;
  color: #6e766c;
}

.badge {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  background: #eef4ea;
  color: #1e3a2f;
}

.staged-seg {
  margin-top: 24rpx;
  padding: 4rpx;
  border-radius: 20rpx;
  background: #eef0ec;
  display: flex;
}

.staged-seg__item {
  flex: 1;
  text-align: center;
  padding: 14rpx 12rpx;
  border-radius: 16rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e766c;
}

.staged-seg__item.active {
  background: #ffffff;
  color: #18201b;
}

.fact-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
  margin-top: 22rpx;
}

.fact {
  flex: 1 1 42%;
  padding: 20rpx;
  border-radius: 20rpx;
  background: #f7f8f6;
}

.fact__label {
  display: block;
  font-size: 22rpx;
  color: #8c948a;
}

.fact__value {
  display: block;
  margin-top: 6rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.screen-row {
  padding: 24rpx 0;
  border-top: 1rpx solid #f0f2ee;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.screen-row:first-of-type {
  margin-top: 16rpx;
  border-top: none;
}

.screen-row__title {
  flex: 1;
  font-size: 25rpx;
  line-height: 1.5;
  color: #18201b;
}

.screen-row__options {
  display: flex;
  padding: 4rpx;
  border-radius: 18rpx;
  background: #eef0ec;
  flex-shrink: 0;
}

.screen-option {
  padding: 10rpx 24rpx;
  border-radius: 14rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e766c;
}

.screen-option.active {
  background: #ffffff;
  color: #18201b;
}

.alert {
  margin-top: 16rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
}

.alert--danger {
  background: #fdf3f1;
}

.alert--warm {
  background: #f7f5ee;
}

.alert__title {
  display: block;
  font-size: 25rpx;
  font-weight: 700;
  color: #b94f3a;
}

.alert__text {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #6e5a3b;
}

.alert--danger .alert__text {
  color: #9e4533;
}

.field {
  margin-top: 26rpx;
}

.field__label {
  display: block;
  font-size: 24rpx;
  color: #6e766c;
  margin-bottom: 12rpx;
}

.field__row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.field__input {
  flex: 1;
  height: 84rpx;
  padding: 0 24rpx;
  border-radius: 22rpx;
  background: #f4f5f2;
  font-size: 32rpx;
  font-weight: 700;
  color: #18201b;
}

.unit-toggle {
  display: flex;
  padding: 4rpx;
  border-radius: 18rpx;
  background: #eef0ec;
}

.unit-option {
  padding: 14rpx 24rpx;
  border-radius: 14rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #6e766c;
}

.unit-option.active {
  background: #ffffff;
  color: #18201b;
}

.field__echo {
  display: block;
  margin-top: 10rpx;
  font-size: 23rpx;
  color: #2a7b53;
}

.field__error {
  display: block;
  margin-top: 10rpx;
  font-size: 23rpx;
  font-weight: 600;
  color: #b94f3a;
}

.field__hint {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  line-height: 1.5;
  color: #8c948a;
}

.intensity-options {
  display: flex;
  gap: 14rpx;
  margin-top: 12rpx;
}

.intensity-option {
  flex: 1;
  padding: 20rpx 12rpx;
  border-radius: 20rpx;
  background: #f7f8f6;
  text-align: center;
}

.intensity-option.active {
  background: #1e3a2f;
}

.intensity-option.disabled {
  opacity: 0.45;
}

.intensity-option__label {
  display: block;
  font-size: 25rpx;
  font-weight: 600;
  color: #18201b;
}

.intensity-option__kcal {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.intensity-option__lock {
  display: block;
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #b94f3a;
}

.intensity-option.active .intensity-option__label,
.intensity-option.active .intensity-option__kcal {
  color: #ffffff;
}

.summary-strip {
  margin-top: 26rpx;
  padding-top: 22rpx;
  border-top: 1rpx solid #f0f2ee;
  display: flex;
  justify-content: space-between;
}

.summary-strip__item {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.summary-strip__label {
  font-size: 22rpx;
  color: #8c948a;
}

.summary-strip__val {
  font-size: 26rpx;
  font-weight: 700;
  color: #18201b;
}

.finetune-bar {
  margin-top: 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12rpx 16rpx;
  border-radius: 20rpx;
  background: #f7f8f6;
}

.finetune-btn {
  padding: 12rpx 28rpx;
  border-radius: 16rpx;
  background: #ffffff;
}

.finetune-btn__text {
  font-size: 24rpx;
  font-weight: 700;
  color: #18201b;
}

.finetune-current {
  font-size: 26rpx;
  font-weight: 700;
  color: #18201b;
}

.adjust-row {
  padding: 20rpx 0;
  border-top: 1rpx solid #f0f2ee;
}

.adjust-row:first-of-type {
  margin-top: 14rpx;
  border-top: none;
}

.adjust-row__main {
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
}

.adjust-row__reason {
  font-size: 25rpx;
  font-weight: 600;
  color: #18201b;
}

.adjust-row__date {
  font-size: 22rpx;
  color: #9ba298;
}

.adjust-row__energy {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  color: #1e3a2f;
}

.adjust-row__note {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 26rpx;
  font-size: 28rpx;
  font-weight: 600;
  margin-top: 20rpx;
}

.btn::after {
  border: none;
}

.btn--primary {
  background: #1e3a2f;
  color: #ffffff;
}

.btn--disabled {
  opacity: 0.45;
}

.btn--danger {
  background: #fdf3f1;
  color: #b94f3a;
}

.danger-zone {
  text-align: center;
}

.danger-zone__hint {
  display: block;
  margin-top: 14rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.loading {
  padding: 60rpx;
  text-align: center;
}

.loading__text {
  font-size: 26rpx;
  color: #8c948a;
}
</style>
