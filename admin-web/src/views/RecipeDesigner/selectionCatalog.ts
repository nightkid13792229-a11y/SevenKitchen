/**
 * 选材清单成员比较（2026-11-29）。
 *
 * 抽屉运行中每 1.5 秒拉一次会话，`selection` 每次都是新对象。
 * 如果每次都把勾选重置为“全选”，用户刚取消的勾会被刷新回来。
 * 只有清单成员真的变了才重置；成员没变时保留用户当前的勾选。
 */
export function sameSelectionCatalog(
  previous: readonly string[],
  next: readonly string[],
): boolean {
  if (previous.length !== next.length) return false
  const counts = new Map<string, number>()
  for (const name of previous) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  for (const name of next) {
    const count = counts.get(name) ?? 0
    if (count === 0) return false
    counts.set(name, count - 1)
  }
  return true
}
