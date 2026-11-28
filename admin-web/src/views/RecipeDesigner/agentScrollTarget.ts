import type { AgentTimelineItem } from './agentTimeline'

/**
 * 最新一条 AI 回复的滚动目标（2026-11-29）。
 *
 * 方案卡/选材卡插入消息流后，卡片会紧挨在“方案已更新”这类回复上面。
 * 如果仍把回复滚到顶部，卡片（连同“重新确认方案”按钮）就会被顶出屏幕。
 * 回复紧跟在卡片后面时改为滚到卡片本身。
 */
export type AgentScrollTarget =
  | { type: 'card'; kind: 'plan' | 'selection' }
  | { type: 'message'; id: string }

export function agentScrollTarget(
  timeline: readonly AgentTimelineItem[],
  lastAssistantId: string,
): AgentScrollTarget | null {
  const index = timeline.findIndex(
    (item) => item.kind === 'message' && item.message.id === lastAssistantId,
  )
  if (index === -1) return null

  const previous = timeline[index - 1]
  if (previous && (previous.kind === 'plan' || previous.kind === 'selection')) {
    return { type: 'card', kind: previous.kind }
  }
  return { type: 'message', id: lastAssistantId }
}
