<template>
  <view class="container">
    <view class="address-list">
      <view
        v-for="address in addresses"
        :key="address.id"
        class="address-item"
        @tap="onAddressTap(address.id)"
      >
        <view class="address-content">
          <view class="address-header">
            <text class="recipient-name">{{ address.recipientName }}</text>
            <text class="phone">{{ address.phone }}</text>
            <text class="default-tag" v-if="address.isDefault">默认</text>
          </view>
          <view class="address-text">
            <text>{{ address.region.province }} {{ address.region.city }} {{ address.region.district }} {{ address.detail }}</text>
          </view>
          <view class="address-footer">
            <view class="footer-left">
              <button
                class="btn-small btn-edit"
                @tap.stop="editAddress(address.id)"
              >
                编辑
              </button>
              <button
                v-if="!address.isDefault"
                class="btn-small btn-default"
                @tap.stop="setDefault(address.id)"
              >
                设为默认地址
              </button>
            </view>
            <button
              class="btn-small btn-delete"
              @tap.stop="deleteAddress(address.id)"
            >
              删除
            </button>
          </view>
        </view>
      </view>
      <view v-if="addresses.length === 0" class="empty-state">
        <text>暂无地址</text>
      </view>
    </view>

    <view class="bottom-bar">
      <button class="btn-add" @tap="addAddress">新增地址</button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { request } from '../../utils/api'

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
const mode = ref('manage') // 'manage' or 'select'
const from = ref('')
const orderId = ref('')

onMounted(() => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  mode.value = currentPage.options?.mode || 'manage'
  from.value = currentPage.options?.from || ''
  orderId.value = currentPage.options?.orderId || ''
})

onShow(() => {
  loadAddresses()
})

function loadAddresses() {
  uni.showLoading({ title: '加载中...' })
  
  request({
    url: '/addresses',
    method: 'GET'
  }).then((res: any) => {
    if (res.code === 0 && res.data) {
      addresses.value = res.data
    }
  }).catch((err: any) => {
    console.error('Load addresses error:', err)
  }).finally(() => {
    uni.hideLoading()
  })
}

function onAddressTap(addressId: string) {
  if (mode.value === 'select') {
    // Select mode: return to previous page (checkout)
    const pages = getCurrentPages()
    const prevPage = pages[pages.length - 2]
    if (prevPage) {
      const prevPageRoute = prevPage.route
      console.log('[AddressList] Previous page:', prevPageRoute)

      // Send event to previous page
      uni.$emit('address-selected', { addressId, from: prevPageRoute })
      uni.navigateBack()
    } else {
      uni.navigateBack()
    }
  } else {
    // Manage mode: edit address
    uni.navigateTo({
      url: `/pages/address-edit/index?id=${addressId}`
    })
  }
}

function addAddress() {
  // 从订单详情页进入时，把订单上下文透传给新增地址页，保存后自动绑定订单
  const params = [
    mode.value === 'select' ? 'mode=select' : '',
    from.value ? `from=${from.value}` : '',
    orderId.value ? `orderId=${orderId.value}` : '',
  ]
    .filter(Boolean)
    .join('&')

  uni.navigateTo({
    url: `/pages/address-edit/index${params ? `?${params}` : ''}`
  })
}

function setDefault(addressId: string) {
  uni.showLoading({ title: '设置中...' })

  request({
    url: `/addresses/${addressId}/set-default`,
    method: 'POST'
  }).then((res: any) => {
    if (res.code === 0) {
      uni.showToast({
        title: '设置成功',
        icon: 'success'
      })
      loadAddresses()
    }
  }).catch((err: any) => {
    console.error('Set default error:', err)
  }).finally(() => {
    uni.hideLoading()
  })
}

function editAddress(addressId: string) {
  uni.navigateTo({
    url: `/pages/address-edit/index?id=${addressId}`
  })
}

function deleteAddress(addressId: string) {
  console.log('[Delete Address] Starting delete for address:', addressId)

  uni.showModal({
    title: '确认删除',
    content: '确定要删除这个地址吗？',
    success: (res) => {
      if (res.confirm) {
        uni.showLoading({ title: '删除中...' })

        console.log('[Delete Address] Sending DELETE request to:', `/addresses/${addressId}`)

        request({
          url: `/addresses/${addressId}`,
          method: 'DELETE'
        }).then((result: any) => {
          console.log('[Delete Address] Delete success:', result)
          // DELETE 204 No Content 没有响应体，直接处理成功
          uni.showToast({
            title: '删除成功',
            icon: 'success'
          })
          loadAddresses()
        }).catch((err: any) => {
          console.error('[Delete Address] Delete failed:', err)
          console.error('[Delete Address] Error details:', {
            message: err?.message,
            stack: err?.stack,
            name: err?.name
          })
          uni.showToast({
            title: '删除失败',
            icon: 'none'
          })
        }).finally(() => {
          uni.hideLoading()
        })
      }
    }
  })
}
</script>

<style scoped>
.container {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 24rpx;
  padding-bottom: calc(156rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.address-list {
  padding: 4rpx 0;
}

.address-item {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  padding: 28rpx;
  margin-bottom: 20rpx;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
}

.address-content {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.address-header {
  display: flex;
  align-items: center;
  margin-bottom: 4rpx;
}

.recipient-name {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
  margin-right: 18rpx;
}

.phone {
  font-size: 26rpx;
  color: #6b6653;
  margin-right: 16rpx;
}

.default-tag {
  font-size: 20rpx;
  font-weight: 600;
  color: #8a6b33;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
}

.address-text {
  font-size: 26rpx;
  color: #6b6653;
  line-height: 1.55;
}

.address-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 16rpx;
  border-top: 1rpx solid #eef1e2;
}

.footer-left {
  display: flex;
  gap: 14rpx;
  flex-shrink: 0;
}

.btn-small {
  font-size: 24rpx;
  font-weight: 600;
  border-radius: 999rpx;
  border: none;
  outline: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  box-sizing: border-box;
  overflow: visible;
}

.btn-small::after {
  border: none;
}

.btn-default {
  background-color: #f6efe0;
  color: #8a6b33;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
  padding: 12rpx 22rpx;
}

.btn-edit {
  background-color: #eef2e4;
  color: #1e3a2f;
  border: 1rpx solid #d4dcc0;
  padding: 12rpx 22rpx;
}

.btn-delete {
  color: #968f6d;
  padding: 12rpx 8rpx;
  background-color: transparent;
}

.empty-state {
  text-align: center;
  padding: 140rpx 0;
  color: #968f6d;
  font-size: 28rpx;
}

.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #e5e8d4;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.06);
}

.btn-add {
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
}

.btn-add::after {
  border: none;
}
</style>


