<template>
  <view class="page">
    <view class="hero">
      <text class="title">确认订单</text>
      <text class="sub">{{ dogSummary }} · {{ recipeName }} · 线下收款</text>
    </view>

    <!-- P1-5：代客下单过敏/冲突醒目提醒 -->
    <view v-if="allergyConflictMessage" class="allergy-conflict-card">
      <text class="allergy-conflict-card__title">过敏原冲突提醒</text>
      <text class="allergy-conflict-card__body">{{ allergyConflictMessage }}</text>
    </view>

    <view v-if="portionLoading" class="state">正在按体重算饭量…</view>
    <view v-else-if="portionError" class="state error">{{ portionError }}</view>

    <template v-else>
      <view class="section">
        <view class="section-head">
          <text class="section-title">饭量与分装</text>
          <text class="section-hint" v-if="portion">
            按 {{ portion.dailyIntakeG }}g/天、每天 {{ portion.mealsPerDay }} 餐算
          </text>
        </view>

        <view v-if="daysRaised" class="notice">
          按默认天数算总重不足 {{ minOrderG }}g（后端定价会直接拒绝），已自动改成
          {{ selectedCycleDays }} 天。
        </view>

        <QuickCyclePackagePlan
          ref="packagePlanSection"
          :cycle-days="selectedCycleDays"
          :package-plan="packagePlan"
          :is-custom="isCustomPackagePlan"
          :editor-open="showPackageEditor"
          :summary-text="inlineSummaryText"
          :warnings="packagePlanWarnings"
          @select-cycle="selectCycle"
          @toggle-custom="togglePackageEditor"
          @add-row="addPackagePlanRow"
          @update-row="updatePackagePlanRow"
          @remove-row="removePackagePlanRow"
        />

        <view v-if="validationMessage" class="validation">{{ validationMessage }}</view>

        <view class="field-group">
          <text class="field-label">目标制作日期（可留空）</text>
          <picker mode="date" :value="targetProductionDate" :start="today" @change="onDateChange">
            <view class="picker-box">{{ targetProductionDate || '不指定' }}</view>
          </picker>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">收货地址</text>
          <text class="section-link" @tap="goAddAddress">＋ 新增地址</text>
        </view>
        <view v-if="addresses.length === 0" class="notice warn">
          这位顾客还没有收货地址，鲜食必须填地址才能下单。
        </view>
        <view
          v-for="address in addresses"
          :key="address.id"
          class="address-row"
          :class="{ on: selectedAddressId === address.id }"
          @tap="selectAddress(address.id)"
        >
          <view class="address-radio" :class="{ on: selectedAddressId === address.id }">
            <text v-if="selectedAddressId === address.id" class="address-radio-tick">✓</text>
          </view>
          <view class="address-main">
            <view class="address-name-row">
              <text class="address-name">{{ address.recipientName }}</text>
              <text class="address-phone">{{ formatPhoneDisplay(address.phone) }}</text>
              <text v-if="address.isDefault" class="default-tag">默认</text>
            </view>
            <text class="address-detail">
              {{ formatRegionDisplay(address) }} {{ address.detail }}
            </text>
          </view>
          <text class="address-edit-btn" @tap.stop="goEditAddress(address.id)">编辑</text>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">金额</text>
          <text class="section-hint" v-if="pricingLoading">正在算价…</text>
        </view>
        <view class="amount-row">
          <text class="amount-label">系统报价</text>
          <text class="amount-value">{{ pricing ? `¥${money(pricing.amountTotal)}` : '—' }}</text>
        </view>
        <view class="field-group">
          <text class="field-label">实收金额</text>
          <input
            class="field-input"
            type="digit"
            v-model="actualAmount"
            placeholder="实际收到的钱"
            @input="onActualAmountInput"
          />
        </view>
        <view v-if="adjustNeeded" class="field-group">
          <text class="field-label">差额原因（必填）</text>
          <input class="field-input" v-model="adjustReason" placeholder="例如：老客户抹零 / 补上次的差价" />
        </view>
        <view class="field-group">
          <text class="field-label">内部备注（可留空）</text>
          <input class="field-input" v-model="remark" placeholder="例如：客户微信确认，线下已收款" />
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">收款</text>
        </view>
        <view class="switch-row">
          <view class="switch-copy">
            <text class="switch-label">已收款</text>
            <text class="switch-hint">
              {{ collected ? '下单即记已付款，财务立刻算收入' : '先建成待付款单，之后进订单详情确认收款' }}
            </text>
          </view>
          <switch :checked="collected" color="#1e3a2f" @change="onCollectedChange" />
        </view>
        <view v-if="collected" class="field-group">
          <text class="field-label">收款方式</text>
          <view class="channel-row">
            <text
              v-for="option in OFFLINE_PAYMENT_CHANNEL_OPTIONS"
              :key="option.value"
              class="channel-chip"
              :class="{ active: paymentChannel === option.value }"
              @tap="paymentChannel = option.value"
            >
              {{ option.label }}
            </text>
          </view>
        </view>
        <view v-if="collected" class="field-group">
          <text class="field-label">收到哪个账户</text>
          <!-- 账户会记住上次用的；渠道（微信/支付宝/其他）与账户分开记 -->
          <AccountPicker v-model="paymentAccount" />
        </view>
      </view>

      <view class="notice info">
        无账号顾客没有小程序账号，这单不会给顾客发微信通知；物流和发货时间需要人工告知。
      </view>

      <button class="primary-btn" :disabled="submitting || !canSubmit" @tap="submit">
        {{ submitting ? '创建中…' : `创建订单（¥${pricing ? money(pricing.amountTotal) : '—'}）` }}
      </button>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { dogApi } from '../../api/dogs'
import { request } from '../../utils/api'
import {
  confirmAllergyModal,
  isPlaceholderAllergen,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
} from '../../utils/dog-allergy-match'
import QuickCyclePackagePlan from '../../components/package-plan/QuickCyclePackagePlan.vue'
import { usePackagePlan } from '../../composables/usePackagePlan'
import {
  listStaffCustomerAddresses,
  type StaffCustomerAddressOption,
} from '../../api/orders'
import {
  createAssistedOrder,
  previewAssistedPricing,
  previewPortion,
  type AssistedOfflinePaymentChannel,
  type AssistedPricing,
  type PortionPreview,
} from '../../api/staffAssistedOrder'
import AccountPicker from '../../components/finance/AccountPicker.vue'
import {
  getLastAccount,
  type FinanceAccountCode,
} from '../../utils/finance-account'
import {
  MIN_ASSISTED_ORDER_G,
  needsAmountAdjustReason,
  resolveDaysUntilMinOrder,
} from '../../utils/assistedOrder'
import {
  formatAddressRegionText,
  formatPhoneDisplay,
} from '../../utils/address-smart-parse'

const customerId = ref('')
const dogId = ref('')
const recipeId = ref('')
const recipeName = ref('')
const ownershipKind = ref('')
const incomingFitWarn = ref('')
const dynamicAllergyWarn = ref('')
const allergyConflictMessage = computed(
  () => dynamicAllergyWarn.value || incomingFitWarn.value,
)

const dogInfo = ref<any>(null)
const dogSummary = computed(() => {
  const dog = dogInfo.value
  if (!dog) return '狗狗'
  const weight = Number(dog.currentWeightKg || 0)
  return weight > 0 ? `${dog.name} · ${weight.toFixed(1)}kg` : dog.name || '狗狗'
})

const portion = ref<PortionPreview | null>(null)
const portionLoading = ref(false)
const portionError = ref('')
const daysRaised = ref(false)
const minOrderG = MIN_ASSISTED_ORDER_G

const addresses = ref<StaffCustomerAddressOption[]>([])
const selectedAddressId = ref('')
/** 刚从"新增地址"页回来时带回来的地址 id，用于自动选中 */
const pendingAddressId = ref('')

const pricing = ref<AssistedPricing | null>(null)
const pricingLoading = ref(false)
const actualAmount = ref('')
/** 员工是否手动改过实收：没改过就跟最新报价走，改过就不再覆盖 */
const amountTouched = ref(false)

/**
 * 收款开关（2026-11-19，设计 §4.1）。
 *
 * 默认开：代客下单当场收钱，勾了就直接落成已付单（`paidAt` = 下单时间），
 * 财务立刻算收入；关掉才留成待付款，避免"漏点确认收款"导致钱消失。
 */
const collected = ref(true)

const OFFLINE_PAYMENT_CHANNEL_OPTIONS: Array<{
  value: AssistedOfflinePaymentChannel
  label: string
}> = [
  { value: 'OFFLINE_WECHAT', label: '微信' },
  { value: 'OFFLINE_ALIPAY', label: '支付宝' },
  { value: 'OTHER', label: '其他' },
]

/** 收款渠道：默认微信，钱都进个人账户，不产生微信手续费 */
const paymentChannel = ref<AssistedOfflinePaymentChannel>('OFFLINE_WECHAT')

/**
 * 收到哪个账户（2026-11-19 账户化，设计文档 §1.2）。
 *
 * 默认带出上次用的账户，选择后 AccountPicker 自己会记住。
 * 提交时是 **body 顶层** `paymentAccount`（不放在 payment 里）：后端先校验
 * 账户再落库，非法值 400、不留半张单；缺省由后端落「我的微信」。
 */
const paymentAccount = ref<FinanceAccountCode>(getLastAccount())

function onCollectedChange(event: any) {
  collected.value = Boolean(event?.detail?.value)
}

const adjustReason = ref('')
const remark = ref('')
const targetProductionDate = ref('')
const submitting = ref(false)
const packagePlanSection = ref<{ commitAll: () => void } | null>(null)

let pricingTimer: any = null

const {
  selectedCycleDays,
  packagePlan,
  showPackageEditor,
  isCustomPackagePlan,
  totalGrams,
  totalPackages,
  normalizedPackagePlan,
  inlineSummaryText,
  validationMessage,
  rebuildPackagePlan,
  togglePackageEditor,
  addPackagePlanRow,
  updatePackagePlanRow,
  removePackagePlanRow,
  getPrimaryPackageSpecG,
} = usePackagePlan({
  dailyIntakeG: () => portion.value?.dailyIntakeG ?? 0,
  mealsPerDay: () => portion.value?.mealsPerDay ?? 2,
  dogId: () => dogId.value,
  perMealG: () => portion.value?.perMealIntakeG ?? 0,
  onPlanChanged: () => schedulePricing(),
})

const packagePlanWarnings = computed(() => {
  const warnings: string[] = []
  if (validationMessage.value) warnings.push(validationMessage.value)
  if (portion.value && totalGrams.value > 0 && totalGrams.value < MIN_ASSISTED_ORDER_G) {
    warnings.push(`当前总重 ${Math.round(totalGrams.value)}g，低于最低订购量 ${MIN_ASSISTED_ORDER_G}g`)
  }
  return warnings
})

const today = computed(() => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
})

const adjustNeeded = computed(() => {
  if (!pricing.value) return false
  if (String(actualAmount.value).trim() === '') return false
  const actual = Number(actualAmount.value)
  if (!Number.isFinite(actual)) return false
  return needsAmountAdjustReason(pricing.value.amountTotal, actual)
})

const canSubmit = computed(
  () => Boolean(pricing.value) && Boolean(selectedAddressId.value) && !validationMessage.value,
)

onLoad((options: any) => {
  customerId.value = String(options?.customerId || '')
  dogId.value = String(options?.dogId || '')
  recipeId.value = String(options?.recipeId || '')
  recipeName.value = decodeURIComponent(String(options?.recipeName || '食谱'))
  ownershipKind.value = String(options?.ownership || '')
  incomingFitWarn.value = options?.fitWarn
    ? decodeURIComponent(String(options.fitWarn))
    : ''
  if (!customerId.value || !dogId.value || !recipeId.value) {
    portionError.value = '缺少顾客、狗狗或食谱信息，请返回重选。'
    return
  }
  void loadDogInfo()
  void loadAllergyConflictCheck()
  void loadPortion()
})

onShow(() => {
  if (!customerId.value) return
  const created = readCreatedAddressId()
  if (created) {
    pendingAddressId.value = created
  }
  void loadAddresses()
})

function readCreatedAddressId(): string {
  try {
    const id = String(uni.getStorageSync('assisted_address_created') || '')
    if (id) uni.removeStorageSync('assisted_address_created')
    return id
  } catch (error) {
    return ''
  }
}

function money(value: unknown) {
  const num = Number(value || 0)
  return Number.isFinite(num) ? num.toFixed(2) : '0.00'
}

async function loadDogInfo() {
  try {
    const response = await dogApi.detail(dogId.value)
    dogInfo.value = (response as any).data || null
  } catch (error) {
    // 拿不到狗信息不影响下单，顶部就只显示"狗狗"
  }
}

async function loadAllergyConflictCheck() {
  try {
    const [overviewRes, recipeRes] = await Promise.all([
      request<any>({
        url: `/admin/dogs/${encodeURIComponent(dogId.value)}/health-overview`,
        method: 'GET',
        data: { includeAnalysis: '0' },
        quiet: true,
        suppressErrorToast: true,
      }),
      request<any>({
        url: `/recipes/${encodeURIComponent(recipeId.value)}`,
        method: 'GET',
        quiet: true,
        suppressErrorToast: true,
      }),
    ])
    const records = Array.isArray(overviewRes?.data?.allergies)
      ? overviewRes.data.allergies
      : []
    const rawFoods = String(overviewRes?.data?.dog?.allergyFoods || '').trim()
    const entries = records
      .filter((r: any) => String(r?.certainty || '').toUpperCase() !== 'RULED_OUT')
      .map((r: any) => ({
        allergen: String(r?.allergen || '').trim(),
        certainty: String(r?.certainty || 'SUSPECTED').toUpperCase(),
      }))
      .filter((r: any) => Boolean(r.allergen) && !isPlaceholderAllergen(r.allergen))
    if (rawFoods) {
      for (const part of rawFoods.split(/[,，、;；\n\r]+/)) {
        const clean = part.trim()
        if (clean && !isPlaceholderAllergen(clean)) {
          entries.push({ allergen: clean, certainty: 'SUSPECTED' })
        }
      }
    }
    const profile = normalizeDogAllergenProfile({
      allergens: entries,
      avoidedIngredientNames: [],
      confirmedIngredientNames: [],
      hasAnyAllergen: entries.length > 0,
    })
    const rawItems = Array.isArray(recipeRes?.data?.items)
      ? recipeRes.data.items
      : []
    const ingredientNames = rawItems
      .map((it: any) =>
        String(it?.ingredient?.name || it?.ingredientName || it?.name || '').trim(),
      )
      .filter(Boolean)
    const match = matchRecipeAllergens(ingredientNames, profile)
    if (match.hasMatch) {
      dynamicAllergyWarn.value = `「${recipeName.value}」含该犬过敏食材：${match.matchedIngredients.join('、')}`
    }
  } catch {
    // 核查失败不阻断代客下单
  }
}

async function loadPortion() {
  portionLoading.value = true
  portionError.value = ''
  try {
    const response = await previewPortion(dogId.value, recipeId.value, 7)
    portion.value = (response.data as any) || null
    if (!portion.value) {
      portionError.value = '算不出这只狗的饭量，请检查档案里的体重。'
      return
    }
    ensureMinOrderDays(7)
    void loadAddresses()
    schedulePricing(0)
  } catch (error: any) {
    portionError.value = error?.message || '饭量计算失败'
  } finally {
    portionLoading.value = false
  }
}

async function loadAddresses() {
  try {
    const prevSelectedId = selectedAddressId.value
    const fromCreatedOrEdited = Boolean(pendingAddressId.value)
    const response = await listStaffCustomerAddresses(customerId.value)
    addresses.value = Array.isArray(response.data) ? response.data : []
    if (pendingAddressId.value) {
      // 刚从"新增/编辑地址"回来：一定选这一条，别让员工以为已经换了、实际还发去旧地址。
      const found = addresses.value.find((item) => item.id === pendingAddressId.value)
      if (found) selectedAddressId.value = found.id
      pendingAddressId.value = ''
    }
    if (!selectedAddressId.value) {
      const preferred =
        addresses.value.find((item) => item.isDefault) || addresses.value[0]
      selectedAddressId.value = preferred?.id || ''
    }
    // 刚新增/编辑过地址或选中地址发生变化时，立即按新省市区重算冷链运费与总报价
    if (
      portion.value &&
      (fromCreatedOrEdited || selectedAddressId.value !== prevSelectedId)
    ) {
      schedulePricing(0)
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '地址加载失败', icon: 'none' })
  }
}

function onActualAmountInput() {
  amountTouched.value = true
}

function selectAddress(addressId: string) {
  if (selectedAddressId.value === addressId) return
  selectedAddressId.value = addressId
  if (portion.value) {
    schedulePricing(0)
  }
}

function onDateChange(event: any) {
  targetProductionDate.value = String(event?.detail?.value || '')
}

/**
 * 天数变了就按"真实分装总重"复核最低订购量。
 *
 * 不能只按 `daily × days` 估：每袋克数要按餐次取整，3 餐时估够 1000g、
 * 实际拆出来可能只有 990g，后端定价照样 400。
 */
function ensureMinOrderDays(startDays: number) {
  const result = resolveDaysUntilMinOrder(
    startDays,
    (days) => {
      selectedCycleDays.value = days
      rebuildPackagePlan()
      return Math.round(Number(totalGrams.value) || 0)
    },
    MIN_ASSISTED_ORDER_G,
  )
  selectedCycleDays.value = result.days
  rebuildPackagePlan()
  daysRaised.value = result.raised
  return result
}

function selectCycle(days: number) {
  if (isCustomPackagePlan.value) return
  const result = ensureMinOrderDays(days)
  if (result.raised) {
    uni.showToast({
      title: `不足 ${MIN_ASSISTED_ORDER_G}g，已改成 ${result.days} 天`,
      icon: 'none',
    })
  }
  schedulePricing(0)
}

function buildItems() {
  const quantityG = Math.round(Number(totalGrams.value) || 0)
  const packageCount = Math.max(1, Number(totalPackages.value) || 1)
  // ⚠️ 必须把分装计划传进去：这个函数体第一句就是 [...plan]，
  // 不传参直接抛 TypeError，报价和提交会一起挂掉。
  const packageSpecG = Number(getPrimaryPackageSpecG(normalizedPackagePlan.value)) || 0
  return [
    {
      recipeId: recipeId.value,
      quantityG,
      packageCount,
      packageSpecG,
      packagePlan: normalizedPackagePlan.value,
      cycleDays: selectedCycleDays.value,
      dailyIntakeG: portion.value?.dailyIntakeG,
    },
  ]
}

function schedulePricing(delay = 300) {
  if (pricingTimer) clearTimeout(pricingTimer)
  pricingTimer = setTimeout(() => {
    void runPricing()
  }, delay)
}

async function runPricing() {
  if (!customerId.value || !dogId.value || !portion.value) return
  if (validationMessage.value) return
  pricingLoading.value = true
  try {
    const response = await previewAssistedPricing({
      customerId: customerId.value,
      dogId: dogId.value,
      addressId: selectedAddressId.value || undefined,
      items: buildItems(),
    })
    pricing.value = (response.data as any) || null
    if (pricing.value && !amountTouched.value) {
      actualAmount.value = money(pricing.value.amountTotal)
    }
  } catch (error: any) {
    pricing.value = null
    uni.showToast({ title: error?.message || '算价失败', icon: 'none' })
  } finally {
    pricingLoading.value = false
  }
}

function formatRegionDisplay(address: StaffCustomerAddressOption) {
  if ((address as any)?.region) {
    return formatAddressRegionText((address as any).region)
  }
  return address.regionText || ''
}

function goAddAddress() {
  uni.navigateTo({
    url: `/pages/staff-assisted-order/address?customerId=${encodeURIComponent(customerId.value)}`,
  })
}

function goEditAddress(addressId: string) {
  uni.navigateTo({
    url: `/pages/staff-assisted-order/address?customerId=${encodeURIComponent(customerId.value)}&addressId=${encodeURIComponent(addressId)}`,
  })
}

async function submit() {
  if (submitting.value) return
  packagePlanSection.value?.commitAll?.()

  if (!selectedAddressId.value) {
    uni.showToast({ title: '请选择收货地址', icon: 'none' })
    return
  }
  if (validationMessage.value) {
    uni.showToast({ title: validationMessage.value, icon: 'none' })
    return
  }
  if (String(actualAmount.value).trim() === '') {
    uni.showToast({ title: '请填实收金额', icon: 'none' })
    return
  }
  const actual = Number(actualAmount.value)
  if (!Number.isFinite(actual) || actual < 0) {
    uni.showToast({ title: '请填正确的实收金额', icon: 'none' })
    return
  }
  if (adjustNeeded.value && !adjustReason.value.trim()) {
    uni.showToast({ title: '实收与报价不一致，请填差额原因', icon: 'none' })
    return
  }

  // P1-5：代客下单存在过敏/忌口冲突时，提交前弹出二次确认弹窗
  if (allergyConflictMessage.value) {
    const ok = await confirmAllergyModal({
      title: '过敏原确认',
      content: `${allergyConflictMessage.value}。请确认已与顾客沟通无误，继续创建订单吗？`,
      confirmText: '确认创建',
      cancelText: '返回调整',
    })
    if (!ok) return
  }

  submitting.value = true
  try {
    const response = await createAssistedOrder({
      customerId: customerId.value,
      dogId: dogId.value,
      addressId: selectedAddressId.value,
      targetProductionDate: targetProductionDate.value || null,
      actualAmount: actual,
      // 关掉「已收款」时显式传 false；打开时带渠道，后端直接落成已付单
      collected: collected.value,
      paymentChannel: collected.value ? paymentChannel.value : undefined,
      // 已收款才记账户：没收到钱就谈不上「收到哪个账户」
      paymentAccount: collected.value ? paymentAccount.value : undefined,
      amountAdjustReason: adjustReason.value.trim() || undefined,
      remark: remark.value.trim() || undefined,
      recipeSource: ownershipKind.value || undefined,
      items: buildItems(),
    })
    const orderId = (response.data as any)?.id
    uni.showToast({ title: '订单已创建', icon: 'success' })
    if (orderId) {
      setTimeout(() => {
        uni.redirectTo({ url: `/pages/staff-orders/detail?id=${encodeURIComponent(orderId)}` })
      }, 600)
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '创建失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.page { min-height: 100vh; background: #eef2e4; padding: 24rpx 24rpx 220rpx; box-sizing: border-box; color: #26261f; }
.hero { padding: 8rpx 4rpx 20rpx; }
.title { display: block; font-size: 38rpx; font-weight: 800; color: #1e3a2f; }
.sub { display: block; margin-top: 8rpx; font-size: 23rpx; color: #6b6653; }
.state { padding: 80rpx 24rpx; text-align: center; color: #6b6653; font-size: 26rpx; }
.state.error { color: #b4553f; }

.section { background: #fff; border: 1rpx solid #e5e8d4; border-radius: 12rpx; padding: 24rpx; margin-bottom: 18rpx; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16rpx; margin-bottom: 14rpx; }
.section-title { font-size: 30rpx; font-weight: 800; color: #1e3a2f; }
.section-hint { font-size: 22rpx; color: #6b6653; }
.section-link { font-size: 24rpx; color: #2b5040; font-weight: 700; }

.notice { padding: 14rpx 16rpx; border-radius: 8rpx; font-size: 22rpx; line-height: 1.6; margin-bottom: 14rpx; background: #fff8e8; border: 1rpx solid #f0e0bb; color: #8a6a2f; }
.notice.warn { background: #fdf2ef; border-color: #f2d3c9; color: #b4553f; }
.notice.info { margin-top: 6rpx; background: #eef3fa; border-color: #d6e2f2; color: #2f5f9e; }
.validation { margin-top: 10rpx; font-size: 22rpx; color: #b4553f; }

.field-group { margin-top: 16rpx; }
.field-label { display: block; margin-bottom: 8rpx; font-size: 24rpx; font-weight: 700; }
.field-input, .picker-box { width: 100%; height: 84rpx; padding: 0 20rpx; border: 1rpx solid #e5e8d4; border-radius: 8rpx; background: #fbfcf7; box-sizing: border-box; font-size: 28rpx; }
.picker-box { line-height: 84rpx; }

.address-row { display: flex; align-items: center; gap: 16rpx; padding: 20rpx; margin-top: 12rpx; border: 2rpx solid #e8ecd8; border-radius: 14rpx; background: #fbfcf7; }
.address-row.on { border-color: #1e3a2f; background: #f2f7f3; }
.address-radio { width: 34rpx; height: 34rpx; border-radius: 50%; border: 2rpx solid #c8d0b4; background: #fff; display: flex; align-items: center; justify-content: center; flex: none; box-sizing: border-box; }
.address-radio.on { border-color: #1e3a2f; background: #1e3a2f; }
.address-radio-tick { font-size: 20rpx; color: #f3eddd; font-weight: 700; line-height: 1; }
.address-main { flex: 1; min-width: 0; }
.address-name-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10rpx; }
.address-name { font-size: 27rpx; font-weight: 700; color: #26261f; }
.address-phone { font-size: 24rpx; color: #6b6653; }
.default-tag { padding: 2rpx 10rpx; border-radius: 999rpx; background: #f6efe0; border: 1rpx solid rgba(176, 141, 79, 0.4); color: #8a6b33; font-size: 20rpx; font-weight: 600; }
.address-detail { display: block; margin-top: 6rpx; font-size: 23rpx; color: #575343; line-height: 1.5; }
.address-edit-btn { flex: none; padding: 10rpx 18rpx; border-radius: 10rpx; background: #eef2e4; color: #1e3a2f; font-size: 23rpx; font-weight: 600; }

.amount-row { display: flex; align-items: baseline; justify-content: space-between; padding: 12rpx 0; }
.amount-label { font-size: 26rpx; color: #6b6653; }
.amount-value { font-size: 40rpx; font-weight: 800; color: #1e3a2f; }

.switch-row { display: flex; align-items: center; gap: 16rpx; }
.switch-copy { flex: 1; min-width: 0; }
.switch-label { display: block; font-size: 28rpx; font-weight: 700; color: #26261f; }
.switch-hint { display: block; margin-top: 6rpx; font-size: 22rpx; color: #6b6653; line-height: 1.5; }
.channel-row { display: flex; flex-wrap: wrap; gap: 12rpx; }
.channel-chip { padding: 10rpx 26rpx; border: 1rpx solid #dfe4d4; border-radius: 999rpx; background: #fbfcf7; font-size: 24rpx; color: #5a6560; }
.channel-chip.active { border-color: #1e3a2f; background: #e8f1ec; color: #1e3a2f; font-weight: 700; }

.primary-btn { position: fixed; left: 0; right: 0; bottom: 0; margin: 0; height: 100rpx; line-height: 100rpx; border-radius: 0; background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%); color: #f3eddd; font-size: 30rpx; font-weight: 800; }
.allergy-conflict-card { margin-bottom: 18rpx; padding: 18rpx 20rpx; border-radius: 12rpx; background: #fbf4f1; border: 1rpx solid #e7cfc6; display: flex; flex-direction: column; gap: 6rpx; }
.allergy-conflict-card__title { font-size: 25rpx; font-weight: 700; color: #9c4531; }
.allergy-conflict-card__body { font-size: 23rpx; color: #6b6653; line-height: 1.5; }
</style>
