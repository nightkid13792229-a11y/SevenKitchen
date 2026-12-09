import type { DIYSheetPackagePlanRow, DIYSheetSummary } from '../../api/diy-sheets'

export interface DogFilterOption {
  key: string
  label: string
  count: number
}

function getValidPackagePlan(sheet: DIYSheetSummary): DIYSheetPackagePlanRow[] {
  if (!Array.isArray(sheet.packagePlan)) return []
  return sheet.packagePlan.filter(
    (row) =>
      row &&
      Number.isFinite(Number(row.packageSpecG)) &&
      Number(row.packageSpecG) > 0 &&
      Number.isFinite(Number(row.packageCount)) &&
      Number(row.packageCount) > 0,
  )
}

export function getSheetBagCount(sheet: DIYSheetSummary): number {
  return getValidPackagePlan(sheet).reduce(
    (sum, row) => sum + Math.floor(Number(row.packageCount)),
    0,
  )
}

export function getSheetTotalWeightG(sheet: DIYSheetSummary): number {
  const rows = getValidPackagePlan(sheet)
  if (rows.length > 0) {
    return rows.reduce(
      (sum, row) => sum + Number(row.packageSpecG) * Number(row.packageCount),
      0,
    )
  }
  const cycleDays = Number(sheet.cycleDays || 0)
  const dailyIntakeG = Number(sheet.dailyIntakeG || 0)
  if (cycleDays > 0 && dailyIntakeG > 0) {
    return Math.round(cycleDays * dailyIntakeG)
  }
  return 0
}

export function formatTotalWeight(totalWeightG: number): string {
  if (!Number.isFinite(totalWeightG) || totalWeightG <= 0) return '—'
  if (totalWeightG >= 1000) {
    const kg = Number((totalWeightG / 1000).toFixed(2))
    return `${kg}kg`
  }
  return `${Math.round(totalWeightG)}g`
}

export function formatPackagePlanSummary(sheet: DIYSheetSummary): string {
  const rows = getValidPackagePlan(sheet)
  if (rows.length === 1) {
    return `${Math.round(Number(rows[0].packageSpecG))}g × ${Math.floor(Number(rows[0].packageCount))}袋`
  }
  if (rows.length === 2) {
    return rows
      .map((row) => `${Math.round(Number(row.packageSpecG))}g×${Math.floor(Number(row.packageCount))}袋`)
      .join(' + ')
  }
  if (rows.length > 2) {
    const head = rows
      .slice(0, 2)
      .map((row) => `${Math.round(Number(row.packageSpecG))}g×${Math.floor(Number(row.packageCount))}袋`)
      .join(' + ')
    return `${head} 等${rows.length}种`
  }
  return getSheetTotalWeightG(sheet) > 0 ? '按原方案制作' : '未设置分装'
}

export function isSheetArchived(sheet: DIYSheetSummary): boolean {
  return Boolean(sheet.snapshotAt || sheet.snapshot)
}

export function formatPurchaseSummary(sheet: DIYSheetSummary): string {
  const list = Array.isArray(sheet.purchaseList) ? sheet.purchaseList : []
  let foodCount = 0
  let suppCount = 0
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'FOOD') {
      foodCount += 1
    } else if (item.type === 'SUPPLEMENT') {
      suppCount += 1
    }
  }
  if (foodCount > 0 && suppCount > 0) {
    return `含 ${foodCount} 种食材 · ${suppCount} 种补剂`
  }
  if (foodCount > 0) {
    return `含 ${foodCount} 种食材`
  }
  if (suppCount > 0) {
    return `含 ${suppCount} 种补剂`
  }
  return '制作单清单'
}

export function formatSheetDateLabel(
  sheet: DIYSheetSummary,
  now?: Date,
): string {
  const referenceDate = now ?? new Date()
  const archived = isSheetArchived(sheet)
  const rawDate = archived
    ? sheet.snapshotAt || sheet.updatedAt || sheet.createdAt
    : sheet.updatedAt || sheet.createdAt
  if (!rawDate) return ''

  const parsed = new Date(rawDate)
  if (Number.isNaN(parsed.getTime())) return ''

  const year = parsed.getFullYear()
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  const day = String(parsed.getDate()).padStart(2, '0')
  const prefix = archived ? '下单于' : '保存于'
  if (year === referenceDate.getFullYear()) {
    return `${prefix} ${month}-${day}`
  }
  return `${prefix} ${year}-${month}-${day}`
}

export function getDogFilterKey(sheet: DIYSheetSummary): string {
  return String(sheet.dogId || sheet.dogName || '').trim()
}

export function buildDogFilterOptions(sheets: DIYSheetSummary[]): DogFilterOption[] {
  const counts = new Map<string, { label: string; count: number }>()
  for (const sheet of sheets) {
    const key = getDogFilterKey(sheet)
    if (!key) continue
    const label = String(sheet.dogName || '').trim() || '爱犬'
    const current = counts.get(key)
    if (current) {
      current.count += 1
    } else {
      counts.set(key, { label, count: 1 })
    }
  }
  if (counts.size < 2) return []
  const options: DogFilterOption[] = [
    { key: 'all', label: '全部', count: sheets.length },
  ]
  counts.forEach((entry, key) => {
    options.push({
      key,
      label: entry.label,
      count: entry.count,
    })
  })
  return options
}

export function filterSheetsByDog(
  sheets: DIYSheetSummary[],
  activeDogKey: string,
): DIYSheetSummary[] {
  if (!activeDogKey || activeDogKey === 'all') return sheets
  return sheets.filter((sheet) => getDogFilterKey(sheet) === activeDogKey)
}

export function getRecipeInitial(name?: string | null): string {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1) : '食'
}

export function buildDiySheetDetailUrl(sheet: DIYSheetSummary): string {
  const packagePlan = Array.isArray(sheet.packagePlan) ? sheet.packagePlan : []
  const hasPackagePlan = packagePlan.length > 0
  const serializedPlan = JSON.stringify(packagePlan)
  const query = [
    `sheetId=${encodeURIComponent(sheet.id)}`,
    `recipeId=${encodeURIComponent(sheet.recipeId)}`,
    `dogId=${encodeURIComponent(sheet.dogId)}`,
    `perMealG=${encodeURIComponent(String(sheet.perMealG))}`,
    `dailyIntakeG=${encodeURIComponent(String(sheet.dailyIntakeG))}`,
    `packagePlan=${encodeURIComponent(serializedPlan)}`,
  ]
  if (!hasPackagePlan && sheet.cycleDays) {
    query.push(`cycleDays=${encodeURIComponent(String(sheet.cycleDays))}`)
  }
  return `/pages/diy-sheet/index?${query.join('&')}`
}

export function buildAdjustPortionUrl(sheet: DIYSheetSummary): string {
  const query = [
    `recipeId=${encodeURIComponent(sheet.recipeId)}`,
    `dogId=${encodeURIComponent(sheet.dogId)}`,
  ]
  return `/pages/recipe-diy/index?${query.join('&')}`
}

export function buildDeleteConfirmContent(sheet: DIYSheetSummary): string {
  const dogName = String(sheet.dogName || '').trim() || '爱犬'
  const recipeName = String(sheet.recipeName || '').trim() || '该食谱'
  const planSummary = formatPackagePlanSummary(sheet)
  const titlePart =
    planSummary && planSummary !== '未设置分装'
      ? `「${dogName} · ${recipeName}（${planSummary}）」`
      : `「${dogName} · ${recipeName}」`
  const tail = isSheetArchived(sheet)
    ? '该制作单已关联补剂订单存档，删除仅移出列表，不影响已提交的补剂订单。'
    : '删除后不可恢复，如需再次使用可重新从食谱生成。'
  return `确定删除${titlePart}吗？${tail}`
}
