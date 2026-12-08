import type { AgentMessage } from '@/api/recipeDesigner'

/**
 * 会话时间线（2026-11-29）。
 *
 * 方案卡/选材卡以前固定渲染在消息列表末尾，导致旧卡片压在新消息下面。
 * 这里把“提交方案/选材”的摘要消息换成卡片：卡片落在提交它的位置，
 * 之后的新消息自然排在卡片下面。没有摘要消息时退回末尾，保证卡片不丢。
 */
export type AgentTimelineItem =
  | { kind: 'message'; key: string; message: AgentMessage }
  | { kind: 'plan'; key: 'plan-card' }
  | { kind: 'selection'; key: 'selection-card' }

const PLAN_SUMMARY_PREFIX = '【方案待确认】'
const SELECTION_SUMMARY_PREFIX = '【选材待确认】'

export function buildAgentTimeline(input: {
  messages: readonly AgentMessage[]
  planCardVisible: boolean
  selectionCardVisible: boolean
}): AgentTimelineItem[] {
  // 优先用真正提交/修订方案的工具消息做锚点：修订不会补摘要消息，
  // 只看摘要会让卡片停在上一次提交的位置。
  const planAnchorId =
    latestToolId(input.messages, ['propose_plan', 'revise_plan']) ??
    latestSummaryId(input.messages, PLAN_SUMMARY_PREFIX)
  const selectionAnchorId =
    latestToolId(input.messages, ['propose_selection', 'propose_catalog_starter']) ??
    latestSummaryId(input.messages, SELECTION_SUMMARY_PREFIX)
  const items: AgentTimelineItem[] = []
  let planPlaced = false
  let selectionPlaced = false

  for (const message of input.messages) {
    if (message.role === 'TOOL') {
      if (
        !planPlaced &&
        input.planCardVisible &&
        message.id === planAnchorId
      ) {
        items.push({ kind: 'plan', key: 'plan-card' })
        planPlaced = true
      }
      if (
        !selectionPlaced &&
        input.selectionCardVisible &&
        message.id === selectionAnchorId
      ) {
        items.push({ kind: 'selection', key: 'selection-card' })
        selectionPlaced = true
      }
      continue
    }
    const content = String(message.content ?? '')

    if (
      message.role === 'ASSISTANT' &&
      content.startsWith(PLAN_SUMMARY_PREFIX)
    ) {
      if (!planPlaced && input.planCardVisible && message.id === planAnchorId) {
        items.push({ kind: 'plan', key: 'plan-card' })
        planPlaced = true
      }
      continue
    }

    if (
      message.role === 'ASSISTANT' &&
      content.startsWith(SELECTION_SUMMARY_PREFIX)
    ) {
      if (
        !selectionPlaced &&
        input.selectionCardVisible &&
        message.id === selectionAnchorId
      ) {
        items.push({ kind: 'selection', key: 'selection-card' })
        selectionPlaced = true
      }
      continue
    }

    items.push({ kind: 'message', key: message.id, message })
  }

  if (input.planCardVisible && !planPlaced) {
    items.push({ kind: 'plan', key: 'plan-card' })
  }
  if (input.selectionCardVisible && !selectionPlaced) {
    items.push({ kind: 'selection', key: 'selection-card' })
  }
  return items
}

function latestToolId(
  messages: readonly AgentMessage[],
  toolNames: readonly string[],
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (
      message.role === 'TOOL' &&
      message.toolName &&
      toolNames.includes(message.toolName) &&
      toolSucceeded(message)
    ) {
      return message.id
    }
  }
  return null
}

function latestSummaryId(
  messages: readonly AgentMessage[],
  prefix: string,
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (
      message.role === 'ASSISTANT' &&
      String(message.content ?? '').startsWith(prefix)
    ) {
      return message.id
    }
  }
  return null
}

/** 失败的提案/修订不能把卡片挪过去；只认真正成功的工具调用。 */
function toolSucceeded(message: AgentMessage): boolean {
  try {
    return JSON.parse(message.content)?.ok === true
  } catch {
    return false
  }
}
