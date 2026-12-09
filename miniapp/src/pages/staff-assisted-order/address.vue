<template>
  <view class="page">
    <view class="hero">
      <view class="hero-copy">
        <text class="title">{{ isEditMode ? '编辑顾客收货地址' : '代顾客录入地址' }}</text>
        <text class="sub">
          {{ isEditMode ? '修改后会同步更新顾客地址簿，并自动用于当前订单' : '保存后会写入顾客地址簿，并自动选中用于当前订单' }}
        </text>
      </view>
      <text class="hero-tag">客服代单</text>
    </view>

    <!-- 置顶智能粘贴识别主卡片 -->
    <view class="smart-card">
      <view
        v-if="isEditMode && !smartExpanded"
        class="smart-collapsed-row"
        @tap="smartExpanded = true"
      >
        <text class="smart-collapsed-text">粘贴顾客发来的新地址，一键识别覆盖</text>
        <text class="smart-collapsed-toggle">展开 ▾</text>
      </view>

      <template v-else>
        <view class="smart-head">
          <text class="smart-title">智能粘贴识别（自动去聊天口语）</text>
          <view class="smart-links">
            <text v-if="previousSnapshot" class="smart-link is-undo" @tap="undoSmartFill">撤回</text>
            <text v-if="smartText" class="smart-link" @tap="clearSmartText">清空</text>
            <text v-if="isEditMode" class="smart-link" @tap="smartExpanded = false">收起 ▴</text>
          </view>
        </view>

        <textarea
          class="smart-textarea"
          v-model="smartText"
          placeholder="直接把顾客微信发来的整段话粘贴到这里，如：麻烦寄到北京市朝阳区建国路88号 李女士 139xxxx8888"
          :maxlength="300"
        />

        <view class="smart-actions">
          <button class="btn-smart-primary" @tap="pasteAndParse">
            粘贴顾客地址并自动拆分
          </button>
          <button
            class="btn-smart-secondary"
            :class="{ 'is-disabled': !smartText.trim() }"
            :disabled="!smartText.trim()"
            @tap="runSmartParse()"
          >
            拆分
          </button>
        </view>

        <view
          v-if="smartFeedback.type !== 'idle'"
          class="smart-feedback"
          :class="smartFeedback.type === 'ok' ? 'is-ok' : 'is-warn'"
        >
          <text class="smart-feedback-text">{{ smartFeedback.message }}</text>
        </view>
      </template>
    </view>

    <!-- 自动回填核对表单 -->
    <view class="section">
      <view class="field-group">
        <text class="field-label">收货人 <text class="required-mark">*</text></text>
        <view class="input-wrap" :class="fieldStateClass('recipientName')">
          <input
            class="field-input"
            v-model="form.recipientName"
            placeholder="收件人姓名"
            @input="clearFieldWarning('recipientName')"
          />
          <text
            v-if="form.recipientName"
            class="clear-btn"
            @tap="clearFormField('recipientName')"
          >
            ×
          </text>
        </view>
        <text v-if="fieldErrors.recipientName" class="field-error">
          {{ fieldErrors.recipientName }}
        </text>
      </view>

      <view class="field-group">
        <view class="label-row">
          <text class="field-label">手机号 <text class="required-mark">*</text></text>
          <text class="label-hint">自动去空格/横杠/+86</text>
        </view>
        <view class="input-wrap" :class="fieldStateClass('phone')">
          <input
            class="field-input"
            type="text"
            v-model="form.phone"
            placeholder="收件人 11 位手机号"
            @input="clearFieldWarning('phone')"
            @blur="onPhoneBlur"
          />
          <text
            v-if="form.phone"
            class="clear-btn"
            @tap="clearFormField('phone')"
          >
            ×
          </text>
        </view>
        <text v-if="fieldErrors.phone" class="field-error">
          {{ fieldErrors.phone }}
        </text>
      </view>

      <view class="field-group">
        <text class="field-label">省市区 <text class="required-mark">*</text></text>
        <picker mode="region" :value="regionValue" @change="onRegionChange">
          <view class="picker-box" :class="fieldStateClass('region')">
            <text :class="regionText ? 'picker-value' : 'picker-placeholder'">
              {{ regionText || '请选择省 / 市 / 区' }}
            </text>
            <text class="picker-arrow">›</text>
          </view>
        </picker>
        <text v-if="fieldErrors.region" class="field-error">
          {{ fieldErrors.region }}
        </text>
      </view>

      <view class="field-group">
        <text class="field-label">详细地址 <text class="required-mark">*</text></text>
        <view class="textarea-wrap" :class="fieldStateClass('detail')">
          <textarea
            class="field-textarea"
            v-model="form.detail"
            placeholder="街道、小区、楼栋、单元及门牌号"
            @input="clearFieldWarning('detail')"
          />
          <text
            v-if="form.detail"
            class="clear-btn textarea-clear"
            @tap="clearFormField('detail')"
          >
            ×
          </text>
        </view>
        <text v-if="fieldErrors.detail" class="field-error">
          {{ fieldErrors.detail }}
        </text>
      </view>

      <view class="field-group switch-row">
        <view class="switch-copy">
          <text class="field-label">设为顾客默认地址</text>
          <text class="switch-sub">默认不覆盖顾客原有的默认地址</text>
        </view>
        <switch :checked="form.isDefault" color="#1e3a2f" @change="onDefaultChange" />
      </view>
    </view>

    <!-- 底部固定保存栏 -->
    <view class="bottom-bar">
      <button
        class="primary-btn"
        :class="{ 'is-disabled': submitting || loadingExisting }"
        :disabled="submitting || loadingExisting"
        @tap="submit"
      >
        {{
          submitting
            ? '保存中...'
            : isEditMode
              ? '保存修改并选中'
              : '保存并选中该地址'
        }}
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import {
  createCustomerAddress,
  updateCustomerAddress,
} from '../../api/staffAssistedOrder'
import { listStaffCustomerAddresses } from '../../api/orders'
import {
  formatAddressRegionText,
  isValidMainlandPhone,
  normalizePhoneInput,
  parseSmartAddress,
} from '../../utils/address-smart-parse'

type FieldKey = 'recipientName' | 'phone' | 'region' | 'detail'

interface Snapshot {
  recipientName: string
  phone: string
  regionValue: string[]
  detail: string
  isDefault: boolean
}

const customerId = ref('')
const addressId = ref('')
const isEditMode = computed(() => Boolean(addressId.value))
const submitting = ref(false)
const loadingExisting = ref(false)
const regionValue = ref<string[]>([])
const regionText = ref('')

const form = reactive({
  recipientName: '',
  phone: '',
  detail: '',
  // 默认不抢顾客原有的默认地址：建一条新地址不该悄悄改掉他原来的默认
  isDefault: false,
})

const smartExpanded = ref(true)
const smartText = ref('')
const smartFeedback = reactive<{ type: 'idle' | 'ok' | 'warn'; message: string }>({
  type: 'idle',
  message: '',
})
const previousSnapshot = ref<Snapshot | null>(null)
const highlightedOkFields = reactive<Record<FieldKey, boolean>>({
  recipientName: false,
  phone: false,
  region: false,
  detail: false,
})
const fieldErrors = reactive<Record<FieldKey, string>>({
  recipientName: '',
  phone: '',
  region: '',
  detail: '',
})

onLoad((options: any) => {
  customerId.value = decodeURIComponent(String(options?.customerId || ''))
  addressId.value = decodeURIComponent(String(options?.addressId || ''))
  uni.setNavigationBarTitle({
    title: addressId.value ? '编辑顾客收货地址' : '新增收货地址',
  })
  if (!customerId.value) {
    uni.showToast({ title: '缺少顾客信息', icon: 'none' })
    return
  }
  if (addressId.value) {
    smartExpanded.value = false
    void loadExistingAddress()
  }
})

async function loadExistingAddress() {
  loadingExisting.value = true
  let loadingShown = true
  uni.showLoading({ title: '加载地址...' })
  try {
    const response = await listStaffCustomerAddresses(customerId.value)
    const list = Array.isArray(response.data) ? response.data : []
    const target = list.find((item: any) => item.id === addressId.value)
    if (loadingShown) {
      uni.hideLoading()
      loadingShown = false
    }
    if (!target) {
      uni.showToast({ title: '未找到该地址记录', icon: 'none' })
      return
    }
    form.recipientName = String(target.recipientName || '')
    form.phone = String(target.phone || '')
    form.detail = String(target.detail || '')
    form.isDefault = Boolean(target.isDefault)

    // 兼容新地址对象结构与历史字符串/仅 regionText 数据
    const reg = target.region
    if (reg && typeof reg === 'object') {
      const province = String(reg.province || '').trim()
      const city = String(reg.city || '').trim()
      const district = String(reg.district || '').trim()
      if (province || city || district) {
        regionValue.value = [province, city, district]
        regionText.value = formatAddressRegionText({ province, city, district })
      }
    } else if (typeof reg === 'string' && reg.trim()) {
      regionText.value = reg.trim()
      fieldErrors.region = '历史地区格式需重新点选省 / 市 / 区'
    } else if (target.regionText) {
      regionText.value = String(target.regionText).trim()
      fieldErrors.region = '历史地区格式需重新点选省 / 市 / 区'
    }
  } catch (error: any) {
    if (loadingShown) {
      uni.hideLoading()
      loadingShown = false
    }
    uni.showToast({ title: error?.message || '地址加载失败', icon: 'none' })
  } finally {
    loadingExisting.value = false
    if (loadingShown) {
      uni.hideLoading()
    }
  }
}

function fieldStateClass(key: FieldKey) {
  if (fieldErrors[key]) return 'is-error'
  if (highlightedOkFields[key]) return 'is-filled'
  return ''
}

function clearFieldWarning(key: FieldKey) {
  fieldErrors[key] = ''
  highlightedOkFields[key] = false
}

function clearAllFieldStates() {
  ;(['recipientName', 'phone', 'region', 'detail'] as FieldKey[]).forEach((k) => {
    fieldErrors[k] = ''
    highlightedOkFields[k] = false
  })
}

function clearFormField(key: 'recipientName' | 'phone' | 'detail') {
  form[key] = ''
  clearFieldWarning(key)
}

function onPhoneBlur() {
  if (!form.phone) return
  const normalized = normalizePhoneInput(form.phone)
  form.phone = normalized
  if (normalized && !isValidMainlandPhone(normalized)) {
    fieldErrors.phone = '请填写 11 位手机号'
  } else {
    fieldErrors.phone = ''
  }
}

function onRegionChange(event: any) {
  const value = Array.isArray(event?.detail?.value) ? event.detail.value : []
  regionValue.value = value
  regionText.value = formatAddressRegionText({
    province: value[0] || '',
    city: value[1] || '',
    district: value[2] || '',
  })
  clearFieldWarning('region')
}

function onDefaultChange(event: any) {
  form.isDefault = Boolean(event?.detail?.value)
}

function pasteAndParse() {
  if (typeof uni.getClipboardData !== 'function') {
    uni.showToast({ title: '请直接粘贴到上方文本框后点击拆分', icon: 'none' })
    return
  }
  uni.getClipboardData({
    success: (res: any) => {
      const text = String(res?.data || '').trim()
      if (!text) {
        uni.showToast({ title: '剪贴板为空，请先复制顾客地址', icon: 'none' })
        return
      }
      smartText.value = text
      runSmartParse(text)
    },
    fail: () => {
      uni.showToast({ title: '未能读取剪贴板，请手动粘贴后点拆分', icon: 'none' })
    },
  })
}

function runSmartParse(overrideText?: string) {
  const source = (overrideText ?? smartText.value).trim()
  if (!source) {
    uni.showToast({ title: '请先粘贴顾客发来的地址', icon: 'none' })
    return
  }

  const parsed = parseSmartAddress(source)
  if (parsed.recognizedFields.length === 0) {
    smartFeedback.type = 'warn'
    smartFeedback.message = '未识别到有效地址信息，请检查粘贴内容或手动填写'
    return
  }

  previousSnapshot.value = {
    recipientName: form.recipientName,
    phone: form.phone,
    regionValue: [...regionValue.value],
    detail: form.detail,
    isDefault: form.isDefault,
  }
  clearAllFieldStates()

  if (parsed.recipientName) {
    form.recipientName = parsed.recipientName
    highlightedOkFields.recipientName = true
  }
  if (parsed.phone) {
    form.phone = parsed.phone
    highlightedOkFields.phone = true
  }
  if (parsed.province && parsed.city && parsed.district) {
    regionValue.value = [parsed.province, parsed.city, parsed.district]
    regionText.value = formatAddressRegionText({
      province: parsed.province,
      city: parsed.city,
      district: parsed.district,
    })
    highlightedOkFields.region = true
  }
  if (parsed.detail) {
    form.detail = parsed.detail
    highlightedOkFields.detail = true
  }

  const missingLabels: string[] = []
  if (!form.recipientName.trim()) {
    fieldErrors.recipientName = '未识别到收货人，请手动填写'
    missingLabels.push('收货人')
  }
  if (!isValidMainlandPhone(form.phone)) {
    fieldErrors.phone = '未识别到 11 位手机号，请手动填写'
    missingLabels.push('手机号')
  }
  if (!regionValue.value[0] || !regionValue.value[1] || !regionValue.value[2]) {
    fieldErrors.region = '顾客聊天里未写完整省市区，请手动补选'
    missingLabels.push('省市区')
  }
  if (!form.detail.trim()) {
    fieldErrors.detail = '未识别到详细地址，请手动填写'
    missingLabels.push('详细地址')
  }

  if (missingLabels.length === 0) {
    smartFeedback.type = 'ok'
    smartFeedback.message = '已自动拆分并填入全部信息，核对无误即可保存'
  } else {
    smartFeedback.type = 'warn'
    smartFeedback.message = `已填入部分信息，请手动补齐：${missingLabels.join('、')}`
  }
}

function clearSmartText() {
  smartText.value = ''
  smartFeedback.type = 'idle'
  smartFeedback.message = ''
}

function undoSmartFill() {
  if (!previousSnapshot.value) return
  const snap = previousSnapshot.value
  form.recipientName = snap.recipientName
  form.phone = snap.phone
  form.detail = snap.detail
  form.isDefault = snap.isDefault
  regionValue.value = [...snap.regionValue]
  regionText.value = snap.regionValue.length
    ? formatAddressRegionText({
        province: snap.regionValue[0] || '',
        city: snap.regionValue[1] || '',
        district: snap.regionValue[2] || '',
      })
    : ''
  previousSnapshot.value = null
  clearAllFieldStates()
  smartFeedback.type = 'idle'
  smartFeedback.message = ''
  uni.showToast({ title: '已恢复识别前的内容', icon: 'none' })
}

async function submit() {
  if (submitting.value || loadingExisting.value) return
  clearAllFieldStates()

  const recipientName = form.recipientName.trim()
  const phone = normalizePhoneInput(form.phone)
  const detail = form.detail.trim()
  form.recipientName = recipientName
  form.phone = phone
  form.detail = detail

  let firstMsg = ''
  if (!recipientName) {
    fieldErrors.recipientName = '请填收货人'
    firstMsg = firstMsg || '请填收货人'
  }
  if (!isValidMainlandPhone(phone)) {
    fieldErrors.phone = '请填 11 位手机号'
    firstMsg = firstMsg || '请填 11 位手机号'
  }
  if (!regionValue.value[0] || !regionValue.value[1] || !regionValue.value[2]) {
    fieldErrors.region = '请选择完整的省市区'
    firstMsg = firstMsg || '请选择省市区'
  }
  if (!detail) {
    fieldErrors.detail = '请填详细地址'
    firstMsg = firstMsg || '请填详细地址'
  }
  if (firstMsg) {
    uni.showToast({ title: firstMsg, icon: 'none' })
    return
  }

  submitting.value = true
  try {
    const payload = {
      recipientName,
      phone,
      region: {
        province: regionValue.value[0] || '',
        city: regionValue.value[1] || '',
        district: regionValue.value[2] || '',
      },
      detail,
      isDefault: form.isDefault,
    }

    const response = isEditMode.value
      ? await updateCustomerAddress(customerId.value, addressId.value, payload)
      : await createCustomerAddress(customerId.value, payload)

    // 地址建好/改好后直接返回；确认页在 onShow 里重新拉一次地址列表并自动选中这一条
    const savedId = String((response.data as any)?.id || addressId.value || '')
    if (savedId) {
      uni.setStorageSync('assisted_address_created', savedId)
    }
    uni.showToast({
      title: isEditMode.value ? '地址已更新' : '地址已保存',
      icon: 'success',
    })
    setTimeout(() => uni.navigateBack(), 350)
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f0f3e9;
  padding: 20rpx 24rpx calc(168rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  color: #26261f;
}

.hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 6rpx 6rpx 20rpx;
}

.hero-copy {
  flex: 1;
  min-width: 0;
}

.title {
  display: block;
  font-size: 36rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.sub {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.45;
}

.hero-tag {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background-color: #eef2e4;
  border: 1rpx solid #d4dcc0;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 700;
  flex-shrink: 0;
}

/* 置顶智能识别卡片 */
.smart-card {
  background-color: #eef4ea;
  border: 2rpx solid rgba(30, 58, 47, 0.28);
  border-radius: 24rpx;
  padding: 22rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 22rpx rgba(30, 46, 36, 0.05);
}

.smart-collapsed-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6rpx 4rpx;
}

.smart-collapsed-text {
  font-size: 25rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.smart-collapsed-toggle {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 700;
}

.smart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.smart-title {
  font-size: 26rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.smart-links {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.smart-link {
  font-size: 24rpx;
  color: #6b6653;
}

.smart-link.is-undo {
  color: #8a6b33;
  font-weight: 600;
}

.smart-textarea {
  width: 100%;
  height: 128rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
  border: 1rpx solid #cdd8be;
  font-size: 25rpx;
  line-height: 1.5;
  color: #26261f;
  box-sizing: border-box;
}

.smart-actions {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.btn-smart-primary,
.btn-smart-secondary {
  height: 74rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999rpx;
  font-size: 26rpx;
  font-weight: 700;
  margin: 0;
  box-sizing: border-box;
}

.btn-smart-primary::after,
.btn-smart-secondary::after {
  border: none;
}

.btn-smart-primary {
  flex: 1;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
}

.btn-smart-secondary {
  padding: 0 32rpx;
  background-color: #fbfcf7;
  border: 1rpx solid #cfd8b9;
  color: #1e3a2f;
}

.btn-smart-secondary.is-disabled {
  background-color: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.smart-feedback {
  margin-top: 14rpx;
  padding: 14rpx 18rpx;
  border-radius: 12rpx;
}

.smart-feedback.is-ok {
  background-color: #dff0e4;
  border: 1rpx solid #aed4ba;
}

.smart-feedback.is-warn {
  background-color: #fdf3de;
  border: 1rpx solid #e8cf95;
}

.smart-feedback-text {
  font-size: 23rpx;
  line-height: 1.45;
}

.smart-feedback.is-ok .smart-feedback-text {
  color: #1c5234;
}

.smart-feedback.is-warn .smart-feedback-text {
  color: #8a5d19;
}

/* 表单卡片 */
.section {
  background: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  padding: 26rpx 26rpx 12rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.field-group {
  margin-bottom: 24rpx;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
}

.label-row .field-label {
  margin-bottom: 0;
}

.label-hint {
  font-size: 22rpx;
  color: #968f6d;
}

.field-label {
  display: block;
  margin-bottom: 10rpx;
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.required-mark {
  color: #b5523b;
}

.input-wrap,
.picker-box,
.textarea-wrap {
  width: 100%;
  border: 2rpx solid #dde3cd;
  border-radius: 14rpx;
  background: #f2f4ea;
  box-sizing: border-box;
}

.input-wrap.is-filled,
.picker-box.is-filled,
.textarea-wrap.is-filled {
  background: #eef5ef;
  border-color: #7ca88c;
}

.input-wrap.is-error,
.picker-box.is-error,
.textarea-wrap.is-error {
  background: #fdf8ee;
  border-color: #d98245;
}

.input-wrap {
  height: 84rpx;
  padding: 0 18rpx 0 22rpx;
  display: flex;
  align-items: center;
}

.field-input {
  flex: 1;
  height: 100%;
  font-size: 28rpx;
  color: #26261f;
}

.clear-btn {
  width: 44rpx;
  height: 44rpx;
  color: #968f6d;
  font-size: 32rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.picker-box {
  height: 84rpx;
  padding: 0 22rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.picker-value {
  font-size: 28rpx;
  color: #26261f;
}

.picker-placeholder {
  font-size: 28rpx;
  color: #968f6d;
}

.picker-arrow {
  font-size: 32rpx;
  color: #968f6d;
  line-height: 1;
}

.textarea-wrap {
  position: relative;
  padding: 18rpx 52rpx 18rpx 22rpx;
}

.field-textarea {
  width: 100%;
  height: 136rpx;
  font-size: 28rpx;
  line-height: 1.5;
  color: #26261f;
}

.textarea-clear {
  position: absolute;
  top: 14rpx;
  right: 12rpx;
}

.field-error {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #b5523b;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 18rpx;
  margin-bottom: 12rpx;
  border-top: 1rpx solid #eef1e2;
}

.switch-copy {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.switch-row .field-label {
  margin-bottom: 0;
}

.switch-sub {
  font-size: 22rpx;
  color: #968f6d;
}

/* 底部固定保存栏 */
.bottom-bar {
  position: fixed;
  z-index: 20;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #e5e8d4;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.06);
}

.primary-btn {
  width: 100%;
  height: 88rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  font-size: 30rpx;
  font-weight: 700;
  margin: 0;
}

.primary-btn.is-disabled {
  background: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.primary-btn::after {
  border: none;
}
</style>
