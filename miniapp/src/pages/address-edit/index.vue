<template>
  <view class="container">
    <view class="form-section">
      <button class="btn-wechat-import" type="button" @tap="importWechatAddress">
        一键获取微信收货地址
      </button>

      <view class="form-item">
        <text class="label">收货人姓名 *</text>
        <input class="input" placeholder="请输入收货人姓名" v-model="formData.recipientName" />
      </view>

      <view class="form-item">
        <text class="label">手机号 *</text>
        <input class="input" type="number" placeholder="请输入手机号" v-model="formData.phone" />
      </view>

      <view class="form-item">
        <text class="label">所在地区 *</text>
        <picker
          mode="region"
          :value="regionValue"
          @change="onRegionChange"
        >
          <view class="picker-input">
            <text v-if="regionText" class="selected-text">{{ regionText }}</text>
            <text v-else class="placeholder">请选择省/市/区</text>
            <text class="arrow">▼</text>
          </view>
        </picker>
      </view>

      <view class="form-item">
        <text class="label">详细地址 *</text>
        <textarea class="textarea" placeholder="请输入详细地址" v-model="formData.detail" />
      </view>

      <view class="form-item default-address-row">
        <text class="label">设为默认地址</text>
        <view class="compact-switch-wrap">
          <switch
            class="compact-switch"
            color="#1e3a2f"
            :checked="formData.isDefault"
            @change="onDefaultChange"
          />
        </view>
      </view>

      <view class="privacy-hint">收货信息仅用于商品配送</view>

      <button class="btn" :class="{ 'btn-disabled': saving }" :disabled="saving" @tap="save">{{ saving ? '保存中...' : '保存' }}</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request, getToken } from '../../utils/api'

interface FormData {
  recipientName: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
  isDefault: boolean
}

const formData = ref<FormData>({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  isDefault: false
})

const addressId = ref<string | null>(null)
const saving = ref(false)

// 页面参数（从订单详情页新增地址时传递）
let pageMode = '' // 'select' | 'edit' | ''
let pageFrom = '' // 'order-detail' | ''
let pageOrderId = '' // 订单ID

// 省市区选择器相关
const regionValue = ref<string[]>([]) // picker的值数组 [省, 市, 区]
const regionText = ref('') // 显示文本 "省 市 区"

// 当picker选择变化时
function onRegionChange(e: any) {
  const value = e.detail.value
  regionValue.value = value

  // 更新formData
  formData.value.province = value[0] || ''
  formData.value.city = value[1] || ''
  formData.value.district = value[2] || ''

  // 更新显示文本
  updateRegionText()
}

// 更新地区显示文本
function updateRegionText() {
  const { province, city, district } = formData.value
  const parts = [province, city, district].filter(Boolean)
  regionText.value = parts.join(' ')
}

// 初始化regionValue和regionText（用于编辑已有地址时）
function initRegionValue() {
  const { province, city, district } = formData.value
  if (province || city || district) {
    regionValue.value = [province, city, district]
    updateRegionText()
  }
}

onMounted(() => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  addressId.value = currentPage.options?.id || null

  // 获取页面参数（从订单详情页新增地址时）
  pageMode = currentPage.options?.mode || ''
  pageFrom = currentPage.options?.from || ''
  pageOrderId = currentPage.options?.orderId || ''

  if (addressId.value) {
    loadAddress()
  } else {
    initFirstAddressDefault()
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
      formData.value = {
        ...formData.value,
        recipientName: res.userName || formData.value.recipientName,
        phone: res.telNumber || formData.value.phone,
        province: res.provinceName || '',
        city: res.cityName || '',
        district: res.countyName || '',
        detail: res.detailInfo || '',
      }
      initRegionValue()
    },
    fail: (err: any) => {
      const msg = String(err?.errMsg || '')
      if (msg.includes('cancel')) return
      uni.showToast({
        title: '未能获取微信收货地址，请手动填写',
        icon: 'none',
      })
    },
  })
}

function loadAddress() {
  uni.showLoading({ title: '加载中...' })

  // Note: There's no GET /addresses/:id endpoint
  // Load from list and find the one
  request({
    url: '/addresses',
    method: 'GET'
  }).then((res: any) => {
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
          isDefault: address.isDefault
        }
        // 初始化省市区选择器
        initRegionValue()
      }
    }
  }).catch((err: any) => {
    console.error('Load address error:', err)
  }).finally(() => {
    uni.hideLoading()
  })
}

function onDefaultChange(e: any) {
  formData.value.isDefault = e.detail.value
}

async function save() {
  if (saving.value) return

  const { recipientName, phone, province, city, district, detail } = formData.value

  if (!recipientName || !phone || !province || !city || !district || !detail) {
    uni.showToast({
      title: '请填写完整信息',
      icon: 'none'
    })
    return
  }

  if (!/^1[3-9]\d{9}$/.test(phone)) {
    uni.showToast({
      title: '手机号格式不正确，请输入 11 位手机号',
      icon: 'none'
    })
    return
  }

  saving.value = true
  uni.showLoading({ title: '保存中...' })

  const payload = {
    recipientName,
    phone,
    region: {
      province,
      city,
      district
    },
    detail,
    isDefault: formData.value.isDefault
  }

  try {
    const res: any = addressId.value
      ? await request({
          url: `/addresses/${addressId.value}`,
          method: 'PUT',
          data: payload
        })
      : await request({
          url: '/addresses',
          method: 'POST',
          data: payload
        })

    if (res.code !== 0) {
      throw new Error(res.message || '保存失败')
    }

    const savedAddressId = res.data?.id

    // 如果是从订单详情页的新增地址入口进入
    if (pageMode === 'select' && pageFrom === 'order-detail' && pageOrderId && !addressId.value && savedAddressId) {
      try {
        await request({
          url: `/orders/${pageOrderId}/address`,
          method: 'PUT',
          data: { addressId: savedAddressId }
        })
        uni.navigateBack()
        setTimeout(() => {
          uni.$emit('address-selected', savedAddressId)
        }, 100)
      } catch (err) {
        console.error('Update order address error:', err)
        uni.showToast({
          title: '地址保存成功，但更新订单失败',
          icon: 'none'
        })
        uni.navigateBack()
      }
      return
    }

    if (pageMode === 'select' && savedAddressId) {
      uni.$emit('address-selected', { addressId: savedAddressId })
    }

    uni.showToast({
      title: '保存成功',
      icon: 'success'
    })
    uni.navigateBack()
  } catch (err: any) {
    console.error('Save address error:', err)
    uni.showToast({
      title: err?.message || '保存失败，请重试',
      icon: 'none'
    })
  } finally {
    saving.value = false
    uni.hideLoading()
  }
}
</script>

<style scoped>
.container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 24rpx;
  box-sizing: border-box;
}

.form-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  padding: 30rpx;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.btn-wechat-import {
  width: 100%;
  height: 82rpx;
  line-height: 82rpx;
  margin: 0 0 28rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  border: 1rpx solid #1e3a2f;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 700;
}

.btn-wechat-import::after {
  border: none;
}

.form-item {
  margin-bottom: 28rpx;
}

.default-address-row {
  min-height: 76rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4rpx 0;
}

.default-address-row .label {
  margin-bottom: 0;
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
  transform: scale(0.72);
  transform-origin: right center;
}

.label {
  display: block;
  font-size: 28rpx;
  margin-bottom: 12rpx;
  color: #26261f;
  font-weight: 700;
}

.input {
  width: 100%;
  height: 82rpx;
  background-color: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 14rpx;
  padding: 0 22rpx;
  font-size: 28rpx;
  color: #26261f;
  box-sizing: border-box;
}

/* 省市区选择器样式 */
.picker-input {
  width: 100%;
  height: 82rpx;
  border: 1rpx solid #dde3cd;
  border-radius: 14rpx;
  padding: 0 22rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
  background-color: #f2f4ea;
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
  font-size: 24rpx;
  color: #968f6d;
  margin-left: 10rpx;
}

.textarea {
  width: 100%;
  min-height: 150rpx;
  background-color: #f2f4ea;
  border: 1rpx solid #dde3cd;
  border-radius: 14rpx;
  padding: 20rpx 22rpx;
  font-size: 28rpx;
  color: #26261f;
  box-sizing: border-box;
}

.btn {
  width: 100%;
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
  margin-top: 20rpx;
}

.btn::after {
  border: none;
}

.btn-disabled {
  background: #dfe3d2 !important;
  border-color: transparent !important;
  color: #968f6d !important;
}

/* 隐私协议勾选样式 */
.privacy-agreement {
  display: flex;
  align-items: flex-start;
  margin-top: 40rpx;
  padding: 24rpx;
  background-color: #f2f4ea;
  border-radius: 14rpx;
  border: 1rpx solid #e5e8d4;
}

.checkbox-wrapper {
  margin-right: 16rpx;
  padding-top: 4rpx;
}

.checkbox {
  width: 40rpx;
  height: 40rpx;
  border: 2rpx solid #dde3cd;
  border-radius: 8rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #fbfcf7;
}

.checkbox.checked {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.check-icon {
  color: #f3eddd;
  font-size: 24rpx;
  font-weight: bold;
}

.agreement-text {
  flex: 1;
  font-size: 26rpx;
  color: #26261f;
  line-height: 1.6;
}

.link {
  color: #b08d4f;
  text-decoration: underline;
}

.privacy-hint {
  font-size: 24rpx;
  color: #968f6d;
  text-align: center;
  margin-top: 16rpx;
  margin-bottom: 20rpx;
}
</style>


