import { request } from './api'
import { buildStaffDiySheetPath } from './customer-service-path'
import { trackTelemetryEvent } from './telemetry'

declare const wx: any

export type CustomerServiceSourceType = 'ORDER' | 'PRODUCT' | 'AFTERSALE' | 'REFUND' | 'GENERAL'

export interface CustomerServiceConfig {
  enabled: boolean
  provider: string
  corpId?: string | null
  openKfid?: string | null
  customerServiceUrl?: string | null
  orderCardTitleTemplate: string
  orderCardPathTemplate: string
  productCardTitleTemplate: string
  productCardPathTemplate: string
  defaultCardTitleTemplate: string
  defaultCardPathTemplate: string
  welcomeMessage?: string | null
  orderDetailDeliveryNote?: string | null
  orderDetailAftersaleNote?: string | null
  orderDetailMerchantNote?: string | null
  floatingButtonEnabled: boolean
  floatingButtonText: string
  floatingButtonIconUrl?: string | null
  floatingButtonSize: number
  floatingButtonPosition: string
  floatingButtonBottom: number
  floatingButtonRight: number
  floatingButtonStyle: string
}

export interface CustomerServiceContext {
  sourceType?: CustomerServiceSourceType
  orderId?: string
  orderNo?: string
  productId?: string
  productName?: string
  /** 员工/老板在企业微信点开卡片时的直达页面路径（优先级最高） */
  staffTarget?: string
  title?: string
  path?: string
  imageUrl?: string
}

/**
 * 全站企微客服消息卡片统一封面（2026-12-11 老板定：图 B 品牌墨绿 + 品牌 Logo，5:4）
 * 统一用这一张公网 HTTPS 图，不再按页面混传零散商品图或本地路径，聊天记录整齐如工单。
 */
export const UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL =
  'https://img.sevenkitchen.cloud/customer-service/card-cover-dark-v1.jpg'

export const defaultCustomerServiceConfig: CustomerServiceConfig = {
  enabled: false,
  provider: 'WECHAT_CUSTOMER_SERVICE',
  corpId: null,
  openKfid: null,
  customerServiceUrl: null,
  orderCardTitleTemplate: '订单 {orderNo}',
  orderCardPathTemplate: '/pages/order-detail/index?id={orderId}',
  productCardTitleTemplate: '咨询商品 {productName}',
  productCardPathTemplate: '/pages/recipe-detail/index?recipeId={productId}',
  defaultCardTitleTemplate: 'Setar赛文的食堂 客服咨询',
  defaultCardPathTemplate: '/pages/home/index',
  welcomeMessage: null,
  orderDetailDeliveryNote: null,
  orderDetailAftersaleNote: null,
  orderDetailMerchantNote: null,
  floatingButtonEnabled: true,
  floatingButtonText: '客服',
  floatingButtonIconUrl: null,
  floatingButtonSize: 56,
  floatingButtonPosition: 'RIGHT_BOTTOM',
  floatingButtonBottom: 128,
  floatingButtonRight: 18,
  floatingButtonStyle: 'LIGHT',
}

let configCache: CustomerServiceConfig | null = null
let configLoading: Promise<CustomerServiceConfig> | null = null
const CUSTOMER_SERVICE_PENDING_TARGET_KEY = 'customer_service_pending_target'

function applyTemplate(template: string, values: Record<string, string | undefined>) {
  return Object.entries(values).reduce((result, [key, value]) => {
    return result.split(`{${key}}`).join(value || '')
  }, template)
}

function getCurrentPagePath() {
  const pages = getCurrentPages()
  const page = pages[pages.length - 1] as any
  if (!page?.route) return defaultCustomerServiceConfig.defaultCardPathTemplate

  const options = page.options || {}
  const query = Object.keys(options)
    .filter((key) => options[key] !== undefined && options[key] !== null && options[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(options[key]))}`)
    .join('&')

  return `/${page.route}${query ? `?${query}` : ''}`
}

function normalizeCustomerServiceCardPath(path?: string) {
  const value = String(path || '').trim()
  if (!value) return ''
  return value.replace(/^\/+/, '')
}

function buildCustomerServiceEntryPath(context: CustomerServiceContext) {
  const sourceType = context.sourceType || 'GENERAL'
  let target = ''
  if (context.staffTarget) {
    target = normalizeCustomerServiceCardPath(context.staffTarget)
  } else if (sourceType === 'PRODUCT' && context.productId) {
    target = `pages/staff-customer-service/product?productId=${context.productId}`
  } else if (
    (sourceType === 'ORDER' || sourceType === 'AFTERSALE' || sourceType === 'REFUND') &&
    context.orderId
  ) {
    if (String(context.orderId).startsWith('CR')) {
      target = `pages/staff-customer-service/custom-order?orderId=${encodeURIComponent(context.orderId)}&scene=${sourceType}`
    } else {
      target = `pages/staff-customer-service/order?orderId=${encodeURIComponent(context.orderId)}&scene=${sourceType}`
    }
  } else if (context.path) {
    /**
     * DIY 制作单不能直接把顾客页面丢给客服（2026-12-03）：
     * 顾客页面要食谱/狗狗/克数才能算，卡片只带页面名就会停在「参数错误」。
     * 这里改成员工只读页，把卡片里顾客当时的上下文一并带过去。
     */
    target =
      buildStaffDiySheetPath(context.path) ||
      normalizeCustomerServiceCardPath(context.path)
  }

  const params: Record<string, string | undefined> = {
    type: sourceType,
    orderId: context.orderId,
    productId: context.productId,
    target,
  }

  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')

  return `pages/customer-service-entry/index${query ? `?${query}` : ''}`
}

function buildCustomerServiceTargetUrl(context: CustomerServiceContext, fallbackPath: string) {
  if (
    fallbackPath &&
    (fallbackPath.startsWith('pages/supplement-order-detail') ||
      fallbackPath.startsWith('pages/supplement-aftersale') ||
      fallbackPath.startsWith('pages/tasting-pack'))
  ) {
    return `/${fallbackPath}`
  }

  if (context.sourceType === 'PRODUCT' && context.productId) {
    return `/pages/recipe-detail/index?recipeId=${encodeURIComponent(context.productId)}`
  }

  if (
    (context.sourceType === 'ORDER' || context.sourceType === 'AFTERSALE' || context.sourceType === 'REFUND') &&
    context.orderId
  ) {
    // 定制订单号以 CR 开头，必须进定制订单详情；通用订单页会查不到而空白
    if (String(context.orderId).startsWith('CR')) {
      return `/pages/custom-recipe/order-detail?orderId=${encodeURIComponent(context.orderId)}`
    }
    return `/pages/order-detail/index?id=${encodeURIComponent(context.orderId)}`
  }

  return fallbackPath ? `/${fallbackPath}` : '/pages/home/index'
}

function rememberCustomerServiceTarget(url: string) {
  try {
    uni.setStorageSync(CUSTOMER_SERVICE_PENDING_TARGET_KEY, {
      url,
      createdAt: Date.now(),
      lastHandledAt: 0,
    })
  } catch (error) {
    console.warn('[CustomerService] remember target failed:', error)
  }
}

function hasLoginToken() {
  try {
    return Boolean(uni.getStorageSync('token'))
  } catch (error) {
    return false
  }
}

/**
 * 制作单卡片的完整路径可能很长（分装方案 JSON）。
 * 后端 sourcePath 只有 500 字符，这里去掉最占位的 packagePlan；
 * 完整路径仍然放在 metadata 里，排查时不丢信息。
 */
function compactCustomerServiceSourcePath(path: string) {
  const value = String(path || '')
  const [pagePath, query = ''] = value.split('?')
  if (!query) return value
  const kept = query
    .split('&')
    .filter((pair) => !pair.startsWith('packagePlan='))
  return `${pagePath}${kept.length ? `?${kept.join('&')}` : ''}`
}

function recordCustomerServiceContext(
  context: CustomerServiceContext,
  card: { title: string; path: string; imageUrl?: string },
  targetUrl: string,
) {
  if (!hasLoginToken()) return

  request({
    url: '/customer-service/context',
    method: 'POST',
    quiet: true,
    suppressErrorToast: true,
    data: {
      sourceType: context.sourceType || 'GENERAL',
      sourceTitle: card.title,
      sourcePath: compactCustomerServiceSourcePath(card.path),
      orderId: context.orderId || undefined,
      productId: context.productId || undefined,
      metadata: {
        productName: context.productName || undefined,
        orderNo: context.orderNo || undefined,
        cardPath: card.path,
        cardImageUrl: card.imageUrl || undefined,
        targetUrl,
      },
    },
  } as any).catch((error) => {
    console.warn('[CustomerService] record context failed:', error)
  })
}

export async function getCustomerServiceConfig(force = false): Promise<CustomerServiceConfig> {
  if (!force && configCache) return configCache
  if (!force && configLoading) return configLoading

  configLoading = request<Partial<CustomerServiceConfig>>({
    url: '/platform-config/customer-service',
    method: 'GET',
    quiet: true,
    suppressErrorToast: true,
  } as any)
    .then((res) => {
      const data = res.code === 0 && res.data ? res.data : {}
      configCache = {
        ...defaultCustomerServiceConfig,
        ...data,
      }
      return configCache
    })
    .catch((error) => {
      console.warn('[CustomerService] Load config failed:', error)
      configCache = { ...defaultCustomerServiceConfig }
      return configCache
    })
    .finally(() => {
      configLoading = null
    })

  return configLoading
}

export function buildCustomerServiceCard(
  config: CustomerServiceConfig,
  context: CustomerServiceContext,
) {
  const customTitle = String(context.title || '').trim()
  const customPath = String(context.path || '').trim()
  if (customTitle && customPath) {
    return {
      title: customTitle,
      path: customPath,
      imageUrl: UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL,
    }
  }

  const values = {
    orderId: context.orderId,
    orderNo: context.orderNo || context.orderId,
    productId: context.productId,
    productName: context.productName,
  }

  if (context.sourceType === 'ORDER' || context.sourceType === 'AFTERSALE' || context.sourceType === 'REFUND') {
    return {
      title: customTitle || applyTemplate(config.orderCardTitleTemplate, values),
      path: customPath || applyTemplate(config.orderCardPathTemplate, values),
      imageUrl: UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL,
    }
  }

  if (context.sourceType === 'PRODUCT') {
    return {
      title: customTitle || applyTemplate(config.productCardTitleTemplate, values),
      path: customPath || applyTemplate(config.productCardPathTemplate, values),
      imageUrl: UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL,
    }
  }

  return {
    title: customTitle || applyTemplate(config.defaultCardTitleTemplate, values),
    path: customPath || applyTemplate(config.defaultCardPathTemplate || getCurrentPagePath(), values),
    imageUrl: UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL,
  }
}

export function getFloatingButtonClass(config: CustomerServiceConfig) {
  return [
    'customer-service-float',
    config.floatingButtonPosition === 'LEFT_BOTTOM' ? 'left' : 'right',
    config.floatingButtonStyle === 'DARK' ? 'dark' : 'light',
  ].join(' ')
}

export function openCustomerServiceChat(
  config: CustomerServiceConfig,
  context: CustomerServiceContext = {},
) {
  const card = buildCustomerServiceCard(config, context)
  const cardTargetPath = normalizeCustomerServiceCardPath(card.path)
  const targetUrl = buildCustomerServiceTargetUrl(context, cardTargetPath)
  const sendMessagePath = buildCustomerServiceEntryPath(context) || cardTargetPath

  // 补齐未登录游客售前咨询留痕：无论是否登录，点击客服即记入统一行为流
  trackTelemetryEvent({
    eventType: 'CS_ACTION',
    eventName: 'cs_open_click',
    funnelKey: 'wecom_cs',
    orderId: context.orderId || null,
    recipeId: context.productId || null,
    properties: {
      sourceType: context.sourceType || 'GENERAL',
      loggedIn: hasLoginToken(),
    },
  })

  if (!config.enabled) {
    uni.showModal({
      title: '联系客服',
      content: '客服暂未启用，请稍后再试',
      showCancel: false,
    })
    return
  }

  if (
    config.provider === 'WECHAT_CUSTOMER_SERVICE' &&
    config.corpId &&
    config.customerServiceUrl &&
    typeof wx !== 'undefined' &&
    typeof wx.openCustomerServiceChat === 'function'
  ) {
    rememberCustomerServiceTarget(targetUrl)
    recordCustomerServiceContext(context, card, targetUrl)

    const chatOptions: any = {
      extInfo: {
        url: config.customerServiceUrl,
      },
      corpId: config.corpId,
      showMessageCard: Boolean(card.title && sendMessagePath),
      sendMessageTitle: card.title,
      sendMessagePath,
      success: () => {},
      fail: (error: any) => {
        console.warn('[CustomerService] openCustomerServiceChat failed:', error)
        trackTelemetryEvent({
          eventType: 'CS_ACTION',
          eventName: 'cs_open_failed',
          funnelKey: 'wecom_cs',
          properties: {
            sourceType: context.sourceType || 'GENERAL',
            reason: String(error?.errMsg || 'open_fail').slice(0, 80),
          },
        })
        uni.showModal({
          title: '联系客服失败',
          content: '客服入口暂时无法打开，请稍后再试',
          showCancel: false,
        })
      },
    }

    chatOptions.sendMessageImg = card.imageUrl || UNIFIED_CUSTOMER_SERVICE_CARD_IMAGE_URL

    wx.openCustomerServiceChat(chatOptions)
    return
  }

  if (config.customerServiceUrl) {
    uni.navigateTo({
      url: `/pages/common/webview?url=${encodeURIComponent(config.customerServiceUrl)}&title=${encodeURIComponent(card.title)}`,
    })
    return
  }

  uni.showModal({
    title: '联系客服',
    content: '客服入口未配置，请联系管理员',
    showCancel: false,
  })
}
