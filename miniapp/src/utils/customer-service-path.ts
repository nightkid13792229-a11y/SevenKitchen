/**
 * 客服咨询卡片的“员工视角”路径解析（2026-12-03）。
 *
 * 背景：顾客在 DIY 制作单页面点客服时，微信会把一张“咨询来路卡”发进
 * 客服会话。卡片如果只带 `/pages/diy-sheet/index` 这个页面名，客服点开时
 * 没有食谱/狗狗/克数，页面只会弹「参数错误」。
 *
 * 这里把卡片里顾客页面的完整路径，转成员工只读页的路径，并把分装方案
 * 压成 `76x14,152x7` 这种简单格式（不把 JSON 塞进二次编码的 URL）。
 */

const DIY_SHEET_PAGE_PATH = 'pages/diy-sheet/index'
const STAFF_DIY_SHEET_PAGE_PATH = 'pages/staff-customer-service/diy'

function normalizeCardPath(path?: string) {
  return String(path || '').trim().replace(/^\/+/, '')
}

function decodeParam(value: string) {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    return value
  }
}

function parseCardQuery(query: string): Record<string, string> {
  const result: Record<string, string> = {}
  if (!query) return result

  for (const pair of query.split('&')) {
    if (!pair) continue
    const index = pair.indexOf('=')
    const key = decodeParam(index >= 0 ? pair.slice(0, index) : pair)
    const value = index >= 0 ? decodeParam(pair.slice(index + 1)) : ''
    if (key) result[key] = value
  }

  return result
}

/**
 * 把卡片里的 packagePlan JSON 压成 `每袋克数x袋数` 列表。
 * 解析失败就返回空串，员工页会显示“未带分装方案”，不影响其他信息。
 */
export function formatPackagePlanForStaff(raw?: string): string {
  const value = String(raw || '').trim()
  if (!value) return ''

  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return ''

    return parsed
      .map((item: any) => {
        const spec = Math.round(Number(item?.packageSpecG) || 0)
        const count = Math.round(Number(item?.packageCount) || 0)
        return spec > 0 && count > 0 ? `${spec}x${count}` : ''
      })
      .filter(Boolean)
      .join(',')
  } catch (error) {
    return ''
  }
}

/**
 * 顾客 DIY 制作单卡片的路径 → 员工只读页路径。
 *
 * 非 DIY 制作单页面返回 null，调用方继续沿用原来的跳转规则。
 * 即使是旧卡（只有页面名、没有参数），也返回员工页——至少给客服一句
 * “这张卡没带食谱信息”，而不是停在「参数错误」的空白页上。
 */
export function buildStaffDiySheetPath(cardPath?: string): string | null {
  const normalized = normalizeCardPath(cardPath)
  if (!normalized) return null

  const [pagePath, query = ''] = normalized.split('?')
  if (pagePath !== DIY_SHEET_PAGE_PATH) return null

  const params = parseCardQuery(query)
  const plan = formatPackagePlanForStaff(params.packagePlan)

  const staffParams = [
    ['recipeId', params.recipeId],
    ['dogId', params.dogId],
    ['perMealG', params.perMealG],
    ['dailyIntakeG', params.dailyIntakeG],
    ['plan', plan],
    ['shareToken', params.shareToken],
  ]
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)

  return `${STAFF_DIY_SHEET_PAGE_PATH}${staffParams.length ? `?${staffParams.join('&')}` : ''}`
}
