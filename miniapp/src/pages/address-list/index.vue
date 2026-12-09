<template>
  <view class="container">
    <!-- 顶部场景提示条 -->
    <view v-if="addresses.length > 0" class="scene-banner" :class="{ 'is-select': mode === 'select' }">
      <text class="scene-banner-text">
        {{ mode === 'select' ? '点选下方地址即可应用到当前订单' : '默认地址会自动排在第一位' }}
      </text>
      <text class="scene-banner-count">共 {{ addresses.length }} 条</text>
    </view>

    <!-- 地址列表 -->
    <view v-if="addresses.length > 0" class="address-list">
      <view
        v-for="address in addresses"
        :key="address.id"
        class="address-item"
        :class="{ 'is-selected': mode === 'select' && selectedId === address.id }"
        @tap="onAddressTap(address.id)"
      >
        <view class="address-main-row">
          <view v-if="mode === 'select'" class="select-radio" :class="{ checked: selectedId === address.id }">
            <text v-if="selectedId === address.id" class="select-radio-tick">✓</text>
          </view>

          <view class="address-body">
            <view class="address-header">
              <text class="recipient-name">{{ address.recipientName }}</text>
              <text class="phone">{{ formatPhone(address.phone) }}</text>
              <text class="default-tag" v-if="address.isDefault">默认</text>
            </view>
            <view class="address-text">
              <text>{{ formatRegion(address.region) }} {{ address.detail }}</text>
            </view>
          </view>
        </view>

        <view class="address-footer">
          <view
            class="default-toggle"
            :class="{ active: address.isDefault }"
            @tap.stop="onDefaultTap(address)"
          >
            <view class="default-circle" :class="{ active: address.isDefault }">
              <text v-if="address.isDefault" class="default-circle-tick">✓</text>
            </view>
            <text class="default-toggle-text">{{ address.isDefault ? '已设默认' : '设为默认' }}</text>
          </view>

          <view class="footer-actions">
            <text class="action-link" @tap.stop="copyAddress(address)">复制</text>
            <text class="action-link action-edit" @tap.stop="editAddress(address.id)">编辑</text>
            <text class="action-link action-delete" @tap.stop="deleteAddress(address.id)">删除</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 空状态：直接提供微信导入与手动新建 -->
    <view v-else-if="!loading" class="empty-state">
      <view class="empty-badge">
        <view class="empty-pin-head"></view>
        <view class="empty-pin-tail"></view>
      </view>
      <text class="empty-title">还没有收货地址</text>
      <text class="empty-desc">添加收货地址后，鲜食将通过顺丰冷链直达您家</text>
      <view class="empty-actions">
        <button
          class="btn-empty-primary"
          :class="{ 'is-disabled': importingWechat }"
          :disabled="importingWechat"
          @tap="importFromWechatDirect"
        >
          {{ importingWechat ? '导入中...' : '一键导入微信收货地址' }}
        </button>
        <button class="btn-empty-secondary" @tap="addAddress">
          手动填写 / 粘贴识别
        </button>
      </view>
    </view>

    <!-- 底部双入口栏 -->
    <view v-if="addresses.length > 0" class="bottom-bar">
      <button
        class="btn-wechat-quick"
        :class="{ 'is-disabled': importingWechat }"
        :disabled="importingWechat"
        @tap="importFromWechatDirect"
      >
        {{ importingWechat ? '导入中...' : '微信导入' }}
      </button>
      <button class="btn-add" @tap="addAddress">新增收货地址</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import {
  formatAddressRegionText,
  formatCopyAddressText,
  formatPhoneDisplay,
  isValidMainlandPhone,
  normalizePhoneInput,
  sortAddressesDefaultFirst,
} from '../../utils/address-smart-parse'

interface Address {
  id: string
  recipientName: string
  phone: string
  region: {
    province: string
    city: string
    district: string
  }
  detail: string
  isDefault: boolean
}

const addresses = ref<Address[]>([])
const loading = ref(true)
const importingWechat = ref(false)
const mode = ref('manage') // 'manage' or 'select'
const from = ref('')
const orderId = ref('')
const selectedId = ref('')

onMounted(() => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  mode.value = currentPage.options?.mode || 'manage'
  from.value = currentPage.options?.from || ''
  orderId.value = currentPage.options?.orderId || ''
  selectedId.value = currentPage.options?.selectedId || ''

  uni.setNavigationBarTitle({
    title: mode.value === 'select' ? '选择收货地址' : '收货地址',
  })
})

onShow(() => {
  if (mode.value === 'select') {
    const createdId = consumeCreatedAddressId()
    if (createdId) {
      selectedId.value = createdId
      emitSelectionAndBack(createdId)
      return
    }
  }
  loadAddresses()
})

function consumeCreatedAddressId(): string {
  try {
    const id = String(uni.getStorageSync('address_list_created_id') || '')
    if (id) uni.removeStorageSync('address_list_created_id')
    return id
  } catch (error) {
    return ''
  }
}

function formatPhone(phone: string): string {
  return formatPhoneDisplay(phone)
}

function formatRegion(region: Address['region']): string {
  return formatAddressRegionText(region)
}

function loadAddresses() {
  loading.value = true
  uni.showLoading({ title: '加载中...' })

  request({
    url: '/addresses',
    method: 'GET',
  })
    .then((res: any) => {
      if (res.code === 0 && Array.isArray(res.data)) {
        addresses.value = sortAddressesDefaultFirst(res.data)
      }
    })
    .catch((err: any) => {
      console.error('Load addresses error:', err)
    })
    .finally(() => {
      loading.value = false
      uni.hideLoading()
    })
}

function emitSelectionAndBack(addressId: string) {
  const pages = getCurrentPages()
  const prevPage = pages[pages.length - 2]
  if (prevPage) {
    uni.$emit('address-selected', { addressId, from: prevPage.route })
  } else {
    uni.$emit('address-selected', { addressId })
  }
  uni.navigateBack()
}

function onAddressTap(addressId: string) {
  if (mode.value === 'select') {
    selectedId.value = addressId
    emitSelectionAndBack(addressId)
  } else {
    editAddress(addressId)
  }
}

function addAddress() {
  // 选址模式下新建地址：由本页接力回传，避免编辑页越权或重复更新订单
  const query = mode.value === 'select' ? '?fromListSelect=1' : ''
  uni.navigateTo({
    url: `/pages/address-edit/index${query}`,
  })
}

function editAddress(addressId: string) {
  // 编辑已有地址只负责修改并回到列表页，绝不透传 mode=select 以防静默篡改上游订单
  uni.navigateTo({
    url: `/pages/address-edit/index?id=${encodeURIComponent(addressId)}`,
  })
}

function onDefaultTap(address: Address) {
  if (address.isDefault) return
  setDefault(address.id)
}

function setDefault(addressId: string) {
  let loadingShown = true
  uni.showLoading({ title: '设置中...' })

  request({
    url: `/addresses/${addressId}/set-default`,
    method: 'POST',
  })
    .then((res: any) => {
      if (loadingShown) {
        uni.hideLoading()
        loadingShown = false
      }
      if (res.code === 0) {
        uni.showToast({
          title: '已设为默认地址',
          icon: 'success',
        })
        loadAddresses()
      }
    })
    .catch((err: any) => {
      console.error('Set default error:', err)
      if (loadingShown) {
        uni.hideLoading()
        loadingShown = false
      }
      uni.showToast({
        title: '设置失败，请重试',
        icon: 'none',
      })
    })
    .finally(() => {
      if (loadingShown) {
        uni.hideLoading()
      }
    })
}

function copyAddress(address: Address) {
  const text = formatCopyAddressText(address)
  uni.setClipboardData({
    data: text,
    success: () => {
      uni.showToast({
        title: '地址已复制',
        icon: 'success',
      })
    },
  })
}

function deleteAddress(addressId: string) {
  const target = addresses.value.find((item) => item.id === addressId)
  const summary = target
    ? `${target.recipientName}（${formatRegion(target.region)} ${target.detail}）`
    : '这条地址'
  const extraHint = target?.isDefault ? '\n该地址为当前默认地址，删除后请重新指定默认地址。' : ''

  uni.showModal({
    title: '删除收货地址',
    content: `确定要删除 ${summary} 吗？${extraHint}`,
    confirmText: '确认删除',
    confirmColor: '#b5523b',
    success: (res) => {
      if (res.confirm) {
        let loadingShown = true
        uni.showLoading({ title: '删除中...' })

        request({
          url: `/addresses/${addressId}`,
          method: 'DELETE',
        })
          .then(() => {
            if (loadingShown) {
              uni.hideLoading()
              loadingShown = false
            }
            uni.showToast({
              title: '已删除',
              icon: 'success',
            })
            loadAddresses()
          })
          .catch((err: any) => {
            console.error('[Delete Address] Delete failed:', err)
            if (loadingShown) {
              uni.hideLoading()
              loadingShown = false
            }
            uni.showToast({
              title: '删除失败',
              icon: 'none',
            })
          })
          .finally(() => {
            if (loadingShown) {
              uni.hideLoading()
            }
          })
      }
    },
  })
}

/**
 * 列表页直接一键导入微信收货地址：
 * - 字段完整且手机号合规：直接落库（首条自动设默认），选址模式自动回传选中
 * - 若微信地址信息不完整或为座机号：带入编辑页让顾客核对补全
 */
function importFromWechatDirect() {
  if (importingWechat.value) return
  if (typeof uni.chooseAddress !== 'function') {
    uni.showToast({
      title: '当前环境不支持获取微信收货地址',
      icon: 'none',
    })
    return
  }

  uni.chooseAddress({
    success: async (res: any) => {
      const recipientName = String(res.userName || '').trim()
      const phone = normalizePhoneInput(res.telNumber || '')
      const province = String(res.provinceName || '').trim()
      const city = String(res.cityName || '').trim()
      const district = String(res.countyName || '').trim()
      const detail = String(res.detailInfo || '').trim()

      // 若信息有缺失或非 11 位手机号，预填进编辑页让顾客核对修改
      if (!recipientName || !isValidMainlandPhone(phone) || !province || !city || !district || !detail) {
        try {
          uni.setStorageSync('address_edit_prefill', {
            recipientName,
            phone,
            province,
            city,
            district,
            detail,
          })
        } catch (error) {
          console.warn('Save prefill failed:', error)
        }
        uni.showToast({
          title: '部分信息需核对，请在编辑页确认',
          icon: 'none',
        })
        addAddress()
        return
      }

      importingWechat.value = true
      let loadingShown = true
      uni.showLoading({ title: '保存微信地址...' })
      try {
        const createRes: any = await request({
          url: '/addresses',
          method: 'POST',
          data: {
            recipientName,
            phone,
            region: { province, city, district },
            detail,
            isDefault: addresses.value.length === 0,
          },
        })

        if (createRes.code !== 0 || !createRes.data?.id) {
          throw new Error(createRes.message || '保存失败')
        }

        const savedId = String(createRes.data.id)
        if (loadingShown) {
          uni.hideLoading()
          loadingShown = false
        }

        // 选址模式统一回传 address-selected，由上游页（订单详情/下单页）执行唯一一次更新
        if (mode.value === 'select') {
          emitSelectionAndBack(savedId)
          return
        }

        uni.showToast({ title: '已导入微信地址', icon: 'success' })
        loadAddresses()
      } catch (err: any) {
        console.error('Direct WeChat import failed:', err)
        if (loadingShown) {
          uni.hideLoading()
          loadingShown = false
        }
        uni.showToast({
          title: err?.message || '导入失败，请手动新增',
          icon: 'none',
        })
      } finally {
        importingWechat.value = false
        if (loadingShown) {
          uni.hideLoading()
        }
      }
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
</script>

<style scoped>
.container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 24rpx calc(164rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.scene-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14rpx 22rpx;
  margin-bottom: 18rpx;
  border-radius: 16rpx;
  background-color: transparent;
}

.scene-banner.is-select {
  background-color: #e6ecd9;
  border: 1rpx solid #d4dcc0;
}

.scene-banner-text {
  font-size: 24rpx;
  color: #575343;
}

.scene-banner.is-select .scene-banner-text {
  color: #1e3a2f;
  font-weight: 600;
}

.scene-banner-count {
  font-size: 24rpx;
  color: #8a846b;
  flex-shrink: 0;
  margin-left: 16rpx;
}

.address-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.address-item {
  background-color: #fbfcf7;
  border: 2rpx solid #e5e8d4;
  padding: 26rpx 26rpx 22rpx;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.address-item.is-selected {
  background-color: #f4f8f1;
  border-color: #1e3a2f;
  box-shadow: 0 10rpx 26rpx rgba(30, 58, 47, 0.1);
}

.address-main-row {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
}

.select-radio {
  width: 38rpx;
  height: 38rpx;
  border-radius: 50%;
  border: 3rpx solid #c8d0b4;
  background-color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 6rpx;
  box-sizing: border-box;
}

.select-radio.checked {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.select-radio-tick {
  font-size: 22rpx;
  color: #f3eddd;
  font-weight: 700;
  line-height: 1;
}

.address-body {
  flex: 1;
  min-width: 0;
}

.address-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14rpx;
  margin-bottom: 10rpx;
}

.recipient-name {
  font-size: 31rpx;
  font-weight: 700;
  color: #26261f;
}

.phone {
  font-size: 26rpx;
  color: #6b6653;
  letter-spacing: 0.5rpx;
}

.default-tag {
  font-size: 20rpx;
  font-weight: 600;
  color: #8a6b33;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  line-height: 1.2;
}

.address-text {
  font-size: 26rpx;
  color: #575343;
  line-height: 1.55;
  word-break: break-all;
}

.address-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 20rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #eef1e2;
}

.default-toggle {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
  padding: 6rpx 4rpx;
}

.default-circle {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  border: 2rpx solid #bfc7ab;
  background-color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}

.default-circle.active {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.default-circle-tick {
  font-size: 18rpx;
  color: #f3eddd;
  font-weight: 700;
  line-height: 1;
}

.default-toggle-text {
  font-size: 24rpx;
  color: #6b6653;
}

.default-toggle.active .default-toggle-text {
  color: #1e3a2f;
  font-weight: 600;
}

.footer-actions {
  display: flex;
  align-items: center;
  gap: 28rpx;
}

.action-link {
  font-size: 25rpx;
  color: #6b6653;
  padding: 6rpx 4rpx;
}

.action-edit {
  color: #1e3a2f;
  font-weight: 600;
}

.action-delete {
  color: #b5523b;
}

/* 空状态 */
.empty-state {
  margin-top: 90rpx;
  padding: 68rpx 40rpx;
  border-radius: 28rpx;
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.04);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.empty-badge {
  width: 112rpx;
  height: 112rpx;
  border-radius: 32rpx;
  background-color: #eef2e4;
  border: 1rpx solid #d4dcc0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  margin-bottom: 28rpx;
}

.empty-pin-head {
  width: 38rpx;
  height: 38rpx;
  border-radius: 50%;
  border: 6rpx solid #1e3a2f;
  box-sizing: border-box;
}

.empty-pin-tail {
  width: 0;
  height: 0;
  margin-top: -4rpx;
  border-left: 12rpx solid transparent;
  border-right: 12rpx solid transparent;
  border-top: 16rpx solid #1e3a2f;
}

.empty-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
  margin-bottom: 12rpx;
}

.empty-desc {
  font-size: 25rpx;
  color: #6b6653;
  line-height: 1.55;
  margin-bottom: 40rpx;
}

.empty-actions {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.btn-empty-primary,
.btn-empty-secondary {
  width: 100%;
  height: 86rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
  box-sizing: border-box;
  margin: 0;
}

.btn-empty-primary::after,
.btn-empty-secondary::after {
  border: none;
}

.btn-empty-primary {
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
}

.btn-empty-primary.is-disabled {
  background: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.btn-empty-secondary {
  background-color: #eef2e4;
  border: 1rpx solid #d4dcc0;
  color: #1e3a2f;
}

/* 底部固定双入口栏 */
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

.btn-wechat-quick {
  height: 88rpx;
  padding: 0 32rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background-color: #eef2e4;
  border: 1rpx solid #cfd8b9;
  color: #1e3a2f;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
  flex-shrink: 0;
  margin: 0;
}

.btn-wechat-quick.is-disabled {
  background-color: #dfe3d2;
  border-color: transparent;
  color: #968f6d;
}

.btn-wechat-quick::after {
  border: none;
}

.btn-add {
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

.btn-add::after {
  border: none;
}
</style>
