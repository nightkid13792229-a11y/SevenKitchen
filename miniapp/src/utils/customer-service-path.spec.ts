import { describe, expect, it } from 'vitest'
import {
  buildStaffDiySheetPath,
  formatPackagePlanForStaff,
} from './customer-service-path'

function buildDiyCardPath(extra: Record<string, string> = {}) {
  const packagePlan = encodeURIComponent(
    JSON.stringify([
      { packageSpecG: 76, packageCount: 14 },
      { packageSpecG: 152, packageCount: 7 },
    ]),
  )
  const params: Record<string, string> = {
    recipeId: 'recipe-1',
    dogId: 'dog-1',
    perMealG: '76',
    dailyIntakeG: '152',
    packagePlan,
    ...extra,
  }
  const query = Object.entries(params)
    .filter(([, value]) => value !== '')
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
  return `/pages/diy-sheet/index?${query}`
}

describe('customer service DIY sheet card path', () => {
  it('routes the DIY sheet card to the staff read-only page with the customer context', () => {
    expect(buildStaffDiySheetPath(buildDiyCardPath())).toBe(
      'pages/staff-customer-service/diy?recipeId=recipe-1&dogId=dog-1&perMealG=76&dailyIntakeG=152&plan=76x14%2C152x7',
    )
  })

  it('keeps the share token for private recipes', () => {
    expect(buildStaffDiySheetPath(buildDiyCardPath({ shareToken: 'token-1' }))).toContain(
      'shareToken=token-1',
    )
  })

  it('still sends an old bare DIY card to the staff page so it can explain the missing context', () => {
    expect(buildStaffDiySheetPath('/pages/diy-sheet/index')).toBe(
      'pages/staff-customer-service/diy',
    )
  })

  it('does not hijack other pages that also use the customer service button', () => {
    expect(buildStaffDiySheetPath('/pages/orders-list/index')).toBeNull()
    expect(buildStaffDiySheetPath('/pages/recipe-order/index?recipeId=recipe-1')).toBeNull()
    expect(buildStaffDiySheetPath('')).toBeNull()
  })

  it('drops a malformed package plan instead of breaking the card path', () => {
    expect(formatPackagePlanForStaff('not-json')).toBe('')
    expect(
      buildStaffDiySheetPath(
        '/pages/diy-sheet/index?recipeId=recipe-1&dogId=dog-1&packagePlan=not-json',
      ),
    ).toBe('pages/staff-customer-service/diy?recipeId=recipe-1&dogId=dog-1')
  })

  it('drops empty rows from the package plan', () => {
    expect(
      formatPackagePlanForStaff(
        JSON.stringify([
          { packageSpecG: 76, packageCount: 14 },
          { packageSpecG: 0, packageCount: 3 },
          { packageSpecG: 100, packageCount: 0 },
        ]),
      ),
    ).toBe('76x14')
  })
})
