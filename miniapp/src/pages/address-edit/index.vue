<template>
  <view class="container">
    <!-- 顶部快捷填表区：仅新增收货地址时显示（微信导入 + 智能粘贴识别） -->
    <view v-if="pageInitialized && !addressId" class="quick-card">
      <button class="btn-wechat-import" @tap="importWechatAddress">
        <view class="wechat-import-left">
          <view class="wechat-badge">微</view>
          <text class="wechat-import-text">一键获取微信收货地址</text>
        </view>
        <text class="wechat-import-arrow">导入 ›</text>
      </button>

      <view class="smart-panel">
        <view class="smart-panel-head">
          <text class="smart-panel-title">智能识别地址</text>
          <view class="smart-panel-links">
            <text
              v-if="previousSnapshot"
              class="smart-link smart-link-undo"
              @tap="undoSmartFill"
            >
              撤回
            </text>
            <text v-if="smartText" class="smart-link" @tap="clearSmartText">清空</text>
          </view>
        </view>

        <textarea
          class="smart-textarea"
          v-model="smartText"
          placeholder="粘贴一整段信息，如：张三 13800138000 上海市浦东新区张杨路88号3栋502"
          :maxlength="300"
        />

        <view class="smart-actions">
          <button class="btn-smart-paste" @tap="pasteAndParse">
            粘贴并识别
          </button>
          <button
            class="btn-smart-run"
            :class="{ 'is-disabled': !smartText.trim() }"
            :disabled="!smartText.trim()"
            @tap="runSmartParse()"
          >
            一键识别
          </button>
        </view>

        <view
          v-if="smartFeedback.type !== 'idle'"
          class="smart-feedback"
          :class="smartFeedback.type === 'ok' ? 'is-ok' : 'is-warn'"
        >
          <text class="smart-feedback-text">{{ smartFeedback.message }}</text>
        </view>
      </view>
    </view>

    <!-- 标准表单区 -->
    <view class="form-section">
      <view class="form-item">
        <text class="label">收货人姓名 <text class="required-mark">*</text></text>
        <view class="input-wrap" :class="fieldStateClass('recipientName')">
          <input
            class="input-inner"
            placeholder="请输入收货人姓名"
            v-model="formData.recipientName"
            @input="clearFieldWarning('recipientName')"
          />
          <text
            v-if="formData.recipientName"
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

      <view class="form-item">
        <view class="label-row">
          <text class="label">手机号 <text class="required-mark">*</text></text>
          <text class="label-hint">自动去空格与横杠</text>
        </view>
        <view class="input-wrap" :class="fieldStateClass('phone')">
          <input
            class="input-inner"
            type="text"
            placeholder="请输入 11 位手机号"
            v-model="formData.phone"
            @input="clearFieldWarning('phone')"
            @blur="onPhoneBlur"
          />
          <text
            v-if="formData.phone"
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

      <view class="form-item">
        <text class="label">所在地区 <text class="required-mark">*</text></text>
        <picker mode="region" :value="regionValue" @change="onRegionChange">
          <view class="picker-input" :class="fieldStateClass('region')">
            <text v-if="regionText" class="selected-text">{{ regionText }}</text>
            <text v-else class="placeholder">请选择省 / 市 / 区</text>
            <text class="arrow">›</text>
          </view>
        </picker>
        <text v-if="fieldErrors.region" class="field-error">
          {{ fieldErrors.region }}
        </text>
      </view>

      <view class="form-item">
        <text class="label">详细地址 <text class="required-mark">*</text></text>
        <view class="textarea-wrap" :class="fieldStateClass('detail')">
          <textarea
            class="textarea-inner"
            placeholder="街道、小区、楼栋、单元及门牌号（冷链配送建议写完整）"
            v-model="formData.detail"
            @input="clearFieldWarning('detail')"
          />
          <text
            v-if="formData.detail"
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

      <view class="form-item default-address-row">
        <view class="default-copy">
          <text class="label">设为默认地址</text>
          <text class="default-sub">下单时优先自动选用此地址</text>
        </view>
        <view class="compact-switch-wrap">
          <switch
            class="compact-switch"
            color="#1e3a2f"
            :checked="formData.isDefault"
            @change="onDefaultChange"
          />
        </view>
      </view>
    </view>

    <view class="privacy-hint">收货信息仅用于顺丰冷链商品配送</view>

    <!-- 底部固定操作栏 -->
    <view class="bottom-bar">
      <button
        v-if="addressId"
        class="btn-delete-bar"
        :class="{ 'is-disabled': saving || deleting }"
        :disabled="saving || deleting"
        @tap="confirmDeleteCurrent"
      >
        {{ deleting ? '删除中...' : '删除' }}
      </button>
      <button
        class="btn"
        :class="{ 'btn-disabled': saving || deleting }"
        :disabled="saving || deleting"
        @tap="save"
      >
        {{ saving ? '保存中...' : '保存收货地址' }}
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, reactive } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import { createFormAbandonTracker, trackTelemetryEvent } from '../../utils/telemetry'
import {
  formatAddressRegionText,
  isValidMainlandPhone,
  normalizePhoneInput,
  parseSmartAddress,
} from '../../utils/address-smart-parse'

interface FormData {
  recipientName: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
  isDefault: boolean
}

type FieldKey = 'recipientName' | 'phone' | 'region' | 'detail'

const formData = ref<FormData>({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  isDefault: false,
})

const addressAbandonTracker = createFormAbandonTracker('address_edit', 'auth_address')
onUnload(() => {
  addressAbandonTracker.onLeave()
})

const addressId = ref<string | null>(null)
const pageInitialized = ref(false)
const saving = ref(false)
const deleting = ref(false)

// 页面参数：仅 directSelect=1（如 checkout 弹窗直达）才由本页直接回传选中；
// fromListSelect=1（由 address-list 选址模式点新增进入）通过 storage 交回列表页接力回传
let pageDirectSelect = ''
let pageFromListSelect = ''

// 省市区选择器相关
const regionValue = ref<string[]>([])
const regionText = ref('')

// 智能识别相关状态
const smartText = ref('')
const smartFeedback = reactive<{ type: 'idle' | 'ok' | 'warn'; message: string }>({
  type: 'idle',
  message: '',
})
const previousSnapshot = ref<FormData | null>(null)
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
  formData.value[key] = ''
  clearFieldWarning(key)
}

function onPhoneBlur() {
  if (!formData.value.phone) return
  const normalized = normalizePhoneInput(formData.value.phone)
  formData.value.phone = normalized
  if (normalized && !isValidMainlandPhone(normalized)) {
    fieldErrors.phone = '手机号格式不正确，请输入 11 位手机号'
  } else {
    fieldErrors.phone = ''
  }
}

function onRegionChange(e: any) {
  const value = Array.isArray(e?.detail?.value) ? e.detail.value : []
  regionValue.value = value
  formData.value.province = value[0] || ''
  formData.value.city = value[1] || ''
  formData.value.district = value[2] || ''
  clearFieldWarning('region')
  updateRegionText()
}

function updateRegionText() {
  const { province, city, district } = formData.value
  regionText.value = formatAddressRegionText({ province, city, district })
}

function initRegionValue() {
  const { province, city, district } = formData.value
  if (province || city || district) {
    regionValue.value = [province, city, district]
    updateRegionText()
  } else {
    regionValue.value = []
    regionText.value = ''
  }
}

function consumePrefillIfAny() {
  try {
    const prefill = uni.getStorageSync('address_edit_prefill') as Partial<FormData> | null
    if (!prefill || typeof prefill !== 'object') return
    uni.removeStorageSync('address_edit_prefill')
    formData.value = {
      ...formData.value,
      recipientName: String(prefill.recipientName || ''),
      phone: normalizePhoneInput(String(prefill.phone || '')),
      province: String(prefill.province || ''),
      city: String(prefill.city || ''),
      district: String(prefill.district || ''),
      detail: String(prefill.detail || ''),
    }
    initRegionValue()
    validateForm(false)
  } catch (error) {
    console.warn('Read address prefill failed:', error)
  }
}

onLoad((options: any = {}) => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  const resolvedOptions =
    options && Object.keys(options).length > 0 ? options : currentPage?.options || {}

  addressId.value = resolvedOptions?.id || null
  pageInitialized.value = true

  pageDirectSelect = resolvedOptions?.directSelect || ''
  pageFromListSelect = resolvedOptions?.fromListSelect || ''

  uni.setNavigationBarTitle({
    title: addressId.value ? '编辑收货地址' : '新增收货地址',
  })

  if (addressId.value) {
    loadAddress()
  } else {
    initFirstAddressDefault()
    consumePrefillIfAny()
  }
})

async function initFirstAddressDefault() {
  try {
    const res: any = await request({
      url: '/addresses',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    if (res.code === 0 && Array.isArray(res.data) && res.data.length === 0) {
      formData.value.isDefault = true
    }
  } catch (error) {
    console.warn('Init default flag failed:', error)
  }
}

function importWechatAddress() {
  if (typeof uni.chooseAddress !== 'function') {
    uni.showToast({
      title: '当前环境不支持获取微信收货地址',
      icon: 'none',
    })
    return
  }

  uni.chooseAddress({
    success: (res: any) => {
      previousSnapshot.value = { ...formData.value }
      const cleanedPhone = normalizePhoneInput(res.telNumber || '')
      formData.value = {
        ...formData.value,
        recipientName: String(res.userName || '').trim() || formData.value.recipientName,
        phone: cleanedPhone || formData.value.phone,
        province: String(res.provinceName || '').trim(),
        city: String(res.cityName || '').trim(),
        district: String(res.countyName || '').trim(),
        detail: String(res.detailInfo || '').trim(),
      }
      initRegionValue()
      clearAllFieldStates()

      const validAfterImport = validateForm(false)
      trackTelemetryEvent({
        eventType: 'WECHAT_NATIVE',
        eventName: 'wechat_address_import',
        funnelKey: 'auth_address',
        properties: {
          result: 'success',
          complete: validAfterImport,
        },
      })
      if (validAfterImport) {
        uni.showToast({
          title: '已填入微信地址，请核对',
          icon: 'none',
        })
      } else {
        uni.showToast({
          title: '已填入微信地址，请补全标黄项',
          icon: 'none',
        })
      }
    },
    fail: (err: any) => {
      const msg = String(err?.errMsg || '')
      const isCancel = msg.includes('cancel')
      trackTelemetryEvent({
        eventType: 'WECHAT_NATIVE',
        eventName: 'wechat_address_import',
        funnelKey: 'auth_address',
        properties: { result: isCancel ? 'cancel' : 'error' },
      })
      if (isCancel) return
      uni.showToast({
        title: '未能获取微信收货地址，请手动填写',
        icon: 'none',
      })
    },
  })
}

function pasteAndParse() {
  if (typeof uni.getClipboardData !== 'function') {
    uni.showToast({ title: '请直接长按上方输入框粘贴文字', icon: 'none' })
    return
  }
  uni.getClipboardData({
    success: (res: any) => {
      const text = String(res?.data || '').trim()
      if (!text) {
        uni.showToast({ title: '剪贴板里还没有地址文字', icon: 'none' })
        return
      }
      smartText.value = text
      runSmartParse(text)
    },
    fail: () => {
      uni.showToast({ title: '未能读取剪贴板，请手动粘贴后点识别', icon: 'none' })
    },
  })
}

function runSmartParse(overrideText?: string) {
  const source = (overrideText ?? smartText.value).trim()
  if (!source) {
    uni.showToast({ title: '请先粘贴地址文字', icon: 'none' })
    return
  }

  const parsed = parseSmartAddress(source)
  if (parsed.recognizedFields.length === 0) {
    smartFeedback.type = 'warn'
    smartFeedback.message = '未识别到有效地址信息，请检查粘贴内容或手动填写'
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'address_smart_parse',
      funnelKey: 'auth_address',
      properties: { result: 'empty' },
    })
    return
  }

  // 保存覆盖前快照，支持一键撤回
  previousSnapshot.value = { ...formData.value }
  clearAllFieldStates()

  if (parsed.recipientName) {
    formData.value.recipientName = parsed.recipientName
    highlightedOkFields.recipientName = true
  }
  if (parsed.phone) {
    formData.value.phone = parsed.phone
    highlightedOkFields.phone = true
  }
  if (parsed.province && parsed.city && parsed.district) {
    formData.value.province = parsed.province
    formData.value.city = parsed.city
    formData.value.district = parsed.district
    initRegionValue()
    highlightedOkFields.region = true
  }
  if (parsed.detail) {
    formData.value.detail = parsed.detail
    highlightedOkFields.detail = true
  }

  // 针对未拆出的字段，若表单本身仍为空，则精准标出缺项引导补齐
  const missingLabels: string[] = []
  if (!formData.value.recipientName.trim()) {
    fieldErrors.recipientName = '未识别到收货人，请手动填写'
    missingLabels.push('收货人')
  }
  if (!isValidMainlandPhone(formData.value.phone)) {
    fieldErrors.phone = '未识别到 11 位手机号，请手动填写'
    missingLabels.push('手机号')
  }
  if (!formData.value.province || !formData.value.city || !formData.value.district) {
    fieldErrors.region = '原文未写完整省市区，请点此手动选择'
    missingLabels.push('所在地区')
  }
  if (!formData.value.detail.trim()) {
    fieldErrors.detail = '未识别到详细地址，请手动填写'
    missingLabels.push('详细地址')
  }

  if (missingLabels.length === 0) {
    smartFeedback.type = 'ok'
    smartFeedback.message = '已自动拆分并填入全部信息，请核对后保存'
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: 'address_smart_parse',
      funnelKey: 'auth_address',
      properties: { result: 'ok', fieldCount: parsed.recognizedFields.length },
    })
  } else {
    smartFeedback.type = 'warn'
    smartFeedback.message = `已填入部分信息，请手动补齐：${missingLabels.join('、')}`
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'address_smart_parse',
      funnelKey: 'auth_address',
      properties: { result: 'partial', missingCount: missingLabels.length },
    })
  }
}

function clearSmartText() {
  smartText.value = ''
  smartFeedback.type = 'idle'
  smartFeedback.message = ''
}

function undoSmartFill() {
  if (!previousSnapshot.value) return
  trackTelemetryEvent({
    eventType: 'FRICTION',
    eventName: 'address_smart_parse',
    funnelKey: 'auth_address',
    properties: { result: 'undo' },
  })
  formData.value = { ...previousSnapshot.value }
  initRegionValue()
  previousSnapshot.value = null
  clearAllFieldStates()
  smartFeedback.type = 'idle'
  smartFeedback.message = ''
  uni.showToast({ title: '已恢复识别前的内容', icon: 'none' })
}

function loadAddress() {
  uni.showLoading({ title: '加载中...' })

  request({
    url: '/addresses',
    method: 'GET',
  })
    .then((res: any) => {
      if (res.code === 0 && res.data) {
        const address = res.data.find((addr: any) => addr.id === addressId.value)
        if (address) {
          formData.value = {
            recipientName: address.recipientName,
            phone: address.phone,
            province: address.region.province,
            city: address.region.city,
            district: address.region.district,
            detail: address.detail,
            isDefault: address.isDefault,
          }
          initRegionValue()
        }
      }
    })
    .catch((err: any) => {
      console.error('Load address error:', err)
    })
    .finally(() => {
      uni.hideLoading()
    })
}

function onDefaultChange(e: any) {
  formData.value.isDefault = Boolean(e?.detail?.value)
}

function validateForm(showToast = true): boolean {
  clearAllFieldStates()

  const recipientName = formData.value.recipientName.trim()
  const phone = normalizePhoneInput(formData.value.phone)
  formData.value.recipientName = recipientName
  formData.value.phone = phone
  const detail = formData.value.detail.trim()
  formData.value.detail = detail

  let firstMsg = ''
  if (!recipientName) {
    fieldErrors.recipientName = '请输入收货人姓名'
    firstMsg = firstMsg || '请输入收货人姓名'
  }
  if (!phone) {
    fieldErrors.phone = '请输入 11 位手机号'
    firstMsg = firstMsg || '请输入手机号'
  } else if (!isValidMainlandPhone(phone)) {
    fieldErrors.phone = '手机号格式不正确，请输入 11 位手机号'
    firstMsg = firstMsg || '手机号格式不正确，请输入 11 位手机号'
  }
  if (!formData.value.province || !formData.value.city || !formData.value.district) {
    fieldErrors.region = '请选择完整的省 / 市 / 区'
    firstMsg = firstMsg || '请选择所在地区'
  }
  if (!detail) {
    fieldErrors.detail = '请填写街道、小区及门牌号'
    firstMsg = firstMsg || '请输入详细地址'
  }

  if (firstMsg) {
    if (showToast) {
      uni.showToast({ title: firstMsg, icon: 'none' })
    }
    return false
  }
  return true
}

function confirmDeleteCurrent() {
  if (!addressId.value || deleting.value) return
  const summary = formData.value.recipientName
    ? `${formData.value.recipientName}（${regionText.value} ${formData.value.detail}）`
    : '这条收货地址'

  uni.showModal({
    title: '删除收货地址',
    content: `确定要删除 ${summary} 吗？`,
    confirmText: '确认删除',
    confirmColor: '#b5523b',
    success: async (res) => {
      if (!res.confirm) return
      deleting.value = true
      let loadingShown = true
      uni.showLoading({ title: '删除中...' })
      try {
        await request({
          url: `/addresses/${addressId.value}`,
          method: 'DELETE',
        })
        if (loadingShown) {
          uni.hideLoading()
          loadingShown = false
        }
        uni.showToast({ title: '已删除', icon: 'success' })
        uni.navigateBack()
      } catch (err: any) {
        console.error('Delete address error:', err)
        if (loadingShown) {
          uni.hideLoading()
          loadingShown = false
        }
        uni.showToast({ title: err?.message || '删除失败', icon: 'none' })
      } finally {
        deleting.value = false
        if (loadingShown) {
          uni.hideLoading()
        }
      }
    },
  })
}

async function save() {
  if (saving.value) return
  if (!validateForm(true)) {
    const firstErrField = (Object.keys(fieldErrors) as FieldKey[]).find(
      (k) => Boolean(fieldErrors[k]),
    )
    addressAbandonTracker.touch(firstErrField || 'validation')
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'address_validation_blocked',
      funnelKey: 'auth_address',
      properties: { field: firstErrField || 'unknown' },
    })
    return
  }

  const { recipientName, phone, province, city, district, detail } = formData.value

  saving.value = true
  let loadingShown = true
  uni.showLoading({ title: '保存中...' })

  const payload = {
    recipientName,
    phone,
    region: {
      province,
      city,
      district,
    },
    detail,
    isDefault: formData.value.isDefault,
  }

  try {
    const res: any = addressId.value
      ? await request({
          url: `/addresses/${addressId.value}`,
          method: 'PUT',
          data: payload,
        })
      : await request({
          url: '/addresses',
          method: 'POST',
          data: payload,
        })

    if (res.code !== 0) {
      throw new Error(res.message || '保存失败')
    }

    const savedAddressId = String(res.data?.id || addressId.value || '')
    if (loadingShown) {
      uni.hideLoading()
      loadingShown = false
    }

    // 直达选址模式（如 checkout 弹窗直接点新增/编辑）直接回传选中
    if (pageDirectSelect === '1' && savedAddressId) {
      uni.$emit('address-selected', { addressId: savedAddressId })
    } else if (pageFromListSelect === '1' && !addressId.value && savedAddressId) {
      // 由 address-list 选址模式点新增进入：交给 address-list 在 onShow 时接力回传
      try {
        uni.setStorageSync('address_list_created_id', savedAddressId)
      } catch (error) {
        console.warn('Persist created address id failed:', error)
      }
    }

    addressAbandonTracker.markSubmitted()
    trackTelemetryEvent({
      eventType: 'FUNNEL_STEP',
      eventName: 'address_saved',
      funnelKey: 'auth_address',
      stepKey: 'address_saved',
      properties: { isEdit: Boolean(addressId.value) },
    })

    uni.showToast({
      title: '保存成功',
      icon: 'success',
    })
    uni.navigateBack()
  } catch (err: any) {
    console.error('Save address error:', err)
    if (loadingShown) {
      uni.hideLoading()
      loadingShown = false
    }
    uni.showToast({
      title: err?.message || '保存失败，请重试',
      icon: 'none',
    })
  } finally {
    saving.value = false
    if (loadingShown) {
      uni.hideLoading()
    }
  }
}
</script>

<style scoped>
.container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 24rpx calc(168rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

/* 顶部快捷填表区 */
.quick-card {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  padding: 22rpx;
  margin-bottom: 20rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.btn-wechat-import {
  width: 100%;
  height: 82rpx;
  padding: 0 24rpx;
  margin: 0;
  background-color: #eef2e4;
  color: #1e3a2f;
  border: 1rpx solid rgba(30, 58, 47, 0.28);
  border-radius: 18rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
}

.btn-wechat-import::after {
  border: none;
}

.wechat-import-left {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.wechat-badge {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 22rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wechat-import-text {
  font-size: 27rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wechat-import-arrow {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.smart-panel {
  margin-top: 18rpx;
  padding: 20rpx;
  border-radius: 18rpx;
  background-color: #f4f6ec;
  border: 1rpx solid #dce3ca;
}

.smart-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.smart-panel-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.smart-panel-links {
  display: flex;
  align-items: center;
  gap: 22rpx;
}

.smart-link {
  font-size: 24rpx;
  color: #6b6653;
}

.smart-link-undo {
  color: #8a6b33;
  font-weight: 600;
}

.smart-textarea {
  width: 100%;
  height: 124rpx;
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background-color: #ffffff;
  border: 1rpx solid #dde3cd;
  font-size: 25rpx;
  line-height: 1.5;
  color: #26261f;
  box-sizing: border-box;
}

.smart-actions {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.btn-smart-paste,
.btn-smart-run {
  height: 68rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999rpx;
  font-size: 25rpx;
  font-weight: 600;
  margin: 0;
  box-sizing: border-box;
}

.btn-smart-paste::after,
.btn-smart-run::after {
  border: none;
}

.btn-smart-paste {
  flex: 1;
  background-color: #eef2e4;
  border: 1rpx solid #cfd8b9;
  color: #1e3a2f;
}

.btn-smart-run {
  padding: 0 34rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  color: #f3eddd;
  border: 1rpx solid rgba(216, 188, 133, 0.45);
}

.btn-smart-run.is-disabled {
  background: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.smart-feedback {
  margin-top: 14rpx;
  padding: 14rpx 18rpx;
  border-radius: 12rpx;
}

.smart-feedback.is-ok {
  background-color: #e6f2ea;
  border: 1rpx solid #b7d9c2;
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
  color: #1e5638;
}

.smart-feedback.is-warn .smart-feedback-text {
  color: #8a5d19;
}

/* 表单卡片 */
.form-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  padding: 28rpx 28rpx 16rpx;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.form-item {
  margin-bottom: 26rpx;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.label-row .label {
  margin-bottom: 0;
}

.label-hint {
  font-size: 22rpx;
  color: #968f6d;
}

.label {
  display: block;
  font-size: 27rpx;
  margin-bottom: 12rpx;
  color: #26261f;
  font-weight: 700;
}

.required-mark {
  color: #b5523b;
}

.input-wrap,
.picker-input,
.textarea-wrap {
  width: 100%;
  background-color: #f2f4ea;
  border: 2rpx solid #dde3cd;
  border-radius: 14rpx;
  box-sizing: border-box;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.input-wrap.is-filled,
.picker-input.is-filled,
.textarea-wrap.is-filled {
  background-color: #eef5ef;
  border-color: #7ca88c;
}

.input-wrap.is-error,
.picker-input.is-error,
.textarea-wrap.is-error {
  background-color: #fdf8ee;
  border-color: #d98245;
}

.input-wrap {
  height: 84rpx;
  padding: 0 18rpx 0 22rpx;
  display: flex;
  align-items: center;
}

.input-inner {
  flex: 1;
  height: 100%;
  font-size: 28rpx;
  color: #26261f;
}

.clear-btn {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  color: #968f6d;
  font-size: 32rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.picker-input {
  height: 84rpx;
  padding: 0 22rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.selected-text {
  flex: 1;
  font-size: 28rpx;
  color: #26261f;
}

.picker-input .placeholder {
  flex: 1;
  font-size: 28rpx;
  color: #968f6d;
}

.arrow {
  font-size: 32rpx;
  color: #968f6d;
  margin-left: 10rpx;
  line-height: 1;
}

.textarea-wrap {
  position: relative;
  padding: 18rpx 52rpx 18rpx 22rpx;
}

.textarea-inner {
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

.default-address-row {
  margin-top: 8rpx;
  margin-bottom: 10rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eef1e2;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.default-copy {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.default-address-row .label {
  margin-bottom: 0;
}

.default-sub {
  font-size: 22rpx;
  color: #968f6d;
}

.compact-switch-wrap {
  width: 88rpx;
  height: 52rpx;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  overflow: visible;
}

.compact-switch {
  transform: scale(0.76);
  transform-origin: right center;
}

.privacy-hint {
  font-size: 23rpx;
  color: #968f6d;
  text-align: center;
  margin-top: 20rpx;
}

/* 底部固定栏 */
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
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.btn-delete-bar {
  height: 88rpx;
  padding: 0 36rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999rpx;
  background-color: #fbf3f1;
  border: 1rpx solid #e3c6be;
  color: #b5523b;
  font-size: 28rpx;
  font-weight: 600;
  flex-shrink: 0;
  margin: 0;
}

.btn-delete-bar.is-disabled {
  background-color: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.btn-delete-bar::after {
  border: none;
}

.btn {
  flex: 1;
  height: 88rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 30rpx;
  font-weight: 600;
  margin: 0;
}

.btn::after {
  border: none;
}

.btn-disabled {
  background: #dfe3d2 !important;
  border-color: transparent !important;
  color: #968f6d !important;
}
</style>
