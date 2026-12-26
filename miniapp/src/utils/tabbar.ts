export function refreshCurrentTabBar(): void {
  try {
    const pages = getCurrentPages()
    const currentPage = pages[pages.length - 1] as any
    const tabBar =
      currentPage?.getTabBar?.() ||
      currentPage?.$scope?.getTabBar?.()

    if (tabBar && typeof tabBar.refresh === 'function') {
      tabBar.refresh()
    }
  } catch (error) {
    console.error('[TabBar] Failed to refresh current tab bar:', error)
  }
}

export function setCurrentTabBarHidden(hidden: boolean): void {
  try {
    const pages = getCurrentPages()
    const currentPage = pages[pages.length - 1] as any
    const tabBar =
      currentPage?.getTabBar?.() ||
      currentPage?.$scope?.getTabBar?.()

    if (tabBar && typeof tabBar.setHidden === 'function') {
      tabBar.setHidden(Boolean(hidden))
    }
  } catch (error) {
    console.error('[TabBar] Failed to update custom tab bar visibility:', error)
  }
}
