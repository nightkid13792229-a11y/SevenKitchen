export const DIY_SHEET_FOOD_RECOMMENDATION_LABEL = '产品'
export const DIY_SHEET_SUPPLEMENT_RECOMMENDATION_LABEL = '产品'
export const DIY_SHEET_SPEC_MODAL_TITLE = '选择商品'
export const DIY_SHEET_PURCHASE_LABEL = '已选商品'
export const DIY_SHEET_RECOMMENDATION_ENTRY_TEXT = '点击查看'

export const JD_MINI_PROGRAM_APP_ID = 'wx91d27dbf599dff74'
export const JD_UNION_PROXY_PATH_PREFIX = 'pages/union/proxy/proxy?spreadUrl='

export type PurchaseLinkLike = {
  platform?: string | null
  url?: string | null
  jdClickUrl?: string | null
  healthStatus?: string | null
} | null | undefined

export interface JdMiniProgramLaunchTarget {
  appId: string
  path: string
  spreadUrl: string
}

interface SpecRecommendedPurchaseChannelDisplayInput {
  ingredientType?: string | null
  purchaseLink: PurchaseLinkLike
  purchaseChannel?: string | null
}

const PURCHASE_LINK_PLATFORM_LABELS: Record<string, string> = {
  TAOBAO: '淘宝/天猫',
  JD: '京东',
  PINDUODUO: '拼多多',
  IHERB: 'iHerb',
  OTHER: '其他小程序',
  WEBVIEW: '网页链接'
}

const PURCHASE_TIP_BY_PLATFORM: Record<string, string> = {
  TAOBAO: '已复制淘宝/天猫商品链接',
  JD: '已复制京东商品链接',
  PINDUODUO: '已复制拼多多商品链接',
  IHERB: '已复制 iHerb 商品链接',
  OTHER: '已复制商品链接',
  WEBVIEW: '已复制商品链接'
}

export function formatRecommendationActionLabel(count?: number): string {
  if (!count || count < 1) {
    return ''
  }

  if (count === 1) {
    return '查看商品 〉'
  }

  return `可更换 ${count}项 〉`
}

/**
 * 补剂「产品」列的小徽章文案（三态）。
 *
 * 2026-11-13 补齐「只有 1 个候选」这一态：以前只在 ≥2 时给「换一个」，
 * 单个候选直接留空 → 徽章不渲染 → 顾客没有任何入口能看商品详情。
 * 而绝大多数补剂就是这一态（没有等价组、也没有食谱级备选时，候选只有原料自己）。
 *
 * 0 个候选：不显示（仅生产用补剂，没有可看的商品，也不该弹空窗）；
 * 1 个候选：查看商品 〉（进去看品牌/规格/图/购买渠道，能「去购买」）；
 * ≥2 个候选：换一个（词短，补剂列只有四等分宽，长文案会挤到隔壁格）。
 */
export function formatSupplementChoiceLabel(count?: number): string {
  if (!count || count < 1) {
    return ''
  }

  return count === 1 ? '查看商品 〉' : '换一个'
}

export function formatSelectedProductDisplayText(product?: any, fallbackName?: string | null): string {
  const parts = [product?.brand, product?.productModel]
    .map(value => String(value || '').trim())
    .filter(value => value && value !== '-')

  if (parts.length > 0) {
    return parts.join(' / ')
  }

  const productName = String(product?.name || '').trim()
  const fallback = String(fallbackName || '').trim()
  if (productName && productName !== '-' && productName !== fallback) {
    return productName
  }

  return '-'
}

export function formatFoodSelectedProductDisplayText(
  recommendedProduct?: any,
  fallbackIngredient?: string | { name?: string | null } | null
): string {
  if (!recommendedProduct) {
    return '-'
  }

  const fallbackName = typeof fallbackIngredient === 'string'
    ? fallbackIngredient
    : fallbackIngredient?.name

  return formatSelectedProductDisplayText(recommendedProduct, fallbackName)
}

export function getPurchaseLinkPlatformLabel(purchaseLink: PurchaseLinkLike): string {
  const platform = purchaseLink?.platform?.trim().toUpperCase()
  return platform ? PURCHASE_LINK_PLATFORM_LABELS[platform] || '' : ''
}

export function getRecommendedPurchaseChannelDisplay(
  purchaseLink: PurchaseLinkLike,
  purchaseChannel?: string | null
): string {
  return getPurchaseLinkPlatformLabel(purchaseLink) || purchaseChannel?.trim() || ''
}

export function getPurchaseTipByPlatform(platform?: string | null): string {
  const normalizedPlatform = platform?.trim().toUpperCase()
  return normalizedPlatform
    ? PURCHASE_TIP_BY_PLATFORM[normalizedPlatform] || '已复制商品链接'
    : '已复制商品链接'
}

/**
 * 解析京东联盟推广链接对应的小程序直跳目标（跳转到「京东购物」官方小程序）。
 * 仅当链接为标准京东推广网址（union-click.jd.com / u.jd.com / jingfen.jd.com）时返回直跳参数；
 * 旧版纯文本京口令、淘宝淘口令、iHerb 链接等一律返回 null，继续走复制剪贴板。
 */
export function resolveJdMiniProgramLaunch(
  purchaseLink: PurchaseLinkLike,
): JdMiniProgramLaunchTarget | null {
  if (!purchaseLink || typeof purchaseLink !== 'object') {
    return null
  }
  const platform = String(purchaseLink.platform || '').trim().toUpperCase()
  const rawCandidate = String(
    purchaseLink.jdClickUrl || purchaseLink.url || '',
  ).trim()
  if (!rawCandidate) {
    return null
  }
  const isJdPromotionUrl =
    /^https?:\/\/(?:union-click\.jd\.com|u\.jd\.com|jingfen\.jd\.com)\//i.test(
      rawCandidate,
    )
  if (!isJdPromotionUrl) {
    return null
  }
  if (platform && platform !== 'JD' && platform !== 'WEBVIEW') {
    return null
  }
  return {
    appId: JD_MINI_PROGRAM_APP_ID,
    path: `${JD_UNION_PROXY_PATH_PREFIX}${encodeURIComponent(rawCandidate)}`,
    spreadUrl: rawCandidate,
  }
}

export function getRecommendationEntryDisplayText(hasRecommendationDetail: boolean): string {
  return hasRecommendationDetail ? DIY_SHEET_RECOMMENDATION_ENTRY_TEXT : '-'
}

export function getSpecRecommendedPurchaseChannelDisplay({
  ingredientType,
  purchaseLink,
  purchaseChannel
}: SpecRecommendedPurchaseChannelDisplayInput): string {
  return ingredientType?.trim().toUpperCase() === 'SUPPLEMENT'
    ? getRecommendedPurchaseChannelDisplay(purchaseLink, purchaseChannel)
    : purchaseChannel?.trim() || ''
}
