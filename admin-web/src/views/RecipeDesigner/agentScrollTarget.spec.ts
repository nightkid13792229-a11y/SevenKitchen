import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@/api/recipeDesigner'
import { buildAgentTimeline } from './agentTimeline'
import { agentScrollTarget } from './agentScrollTarget'

let seq = 0
function message(
  role: AgentMessage['role'],
  content: string,
  id = `m-${++seq}`,
): AgentMessage {
  return {
    id,
    seq,
    role,
    content,
    createdAt: '2026-11-29T00:00:00.000Z',
  }
}

function tool(toolName: string, id: string): AgentMessage {
  return { ...message('TOOL', '{"ok":true}', id), toolName }
}

describe('AI 对话滚动目标', () => {
  it('最新回复紧跟在方案卡后面时，滚到方案卡而不是滚过它', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '改一下方案', 'u-1'),
        tool('revise_plan', 'tool-1'),
        message('ASSISTANT', '方案已按你的要求更新', 'a-1'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(agentScrollTarget(timeline, 'a-1')).toEqual({
      type: 'card',
      kind: 'plan',
    })
  })

  it('最新回复紧跟在选材卡后面时，滚到选材卡', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '去掉鲭鱼', 'u-2'),
        tool('propose_selection', 'tool-2'),
        message('ASSISTANT', '去掉了', 'a-2'),
      ],
      planCardVisible: false,
      selectionCardVisible: true,
    })

    expect(agentScrollTarget(timeline, 'a-2')).toEqual({
      type: 'card',
      kind: 'selection',
    })
  })

  it('普通回复仍滚到回复本身', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '你好', 'u-3'),
        message('ASSISTANT', '在的', 'a-3'),
      ],
      planCardVisible: false,
      selectionCardVisible: false,
    })

    expect(agentScrollTarget(timeline, 'a-3')).toEqual({
      type: 'message',
      id: 'a-3',
    })
  })

  it('卡片和回复之间隔了一条消息时，不强行滚回卡片', () => {
    const timeline = buildAgentTimeline({
      messages: [
        tool('propose_plan', 'tool-3'),
        message('USER', '继续', 'u-4'),
        message('ASSISTANT', '好的', 'a-4'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(agentScrollTarget(timeline, 'a-4')).toEqual({
      type: 'message',
      id: 'a-4',
    })
  })

  it('找不到这条回复时返回 null', () => {
    const timeline = buildAgentTimeline({
      messages: [message('USER', '你好', 'u-5')],
      planCardVisible: false,
      selectionCardVisible: false,
    })

    expect(agentScrollTarget(timeline, 'missing')).toBeNull()
  })
})
