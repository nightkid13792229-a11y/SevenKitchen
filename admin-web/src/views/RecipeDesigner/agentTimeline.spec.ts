import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@/api/recipeDesigner'
import { buildAgentTimeline } from './agentTimeline'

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

function tool(
  toolName: string,
  id: string,
  content = '{"ok":true}',
): AgentMessage {
  return { ...message('TOOL', content, id), toolName }
}

describe('AI 设计对话时间线', () => {
  it('方案卡落在提交它的摘要位置，后面的新消息在卡片下面', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '做个低脂的'),
        message('ASSISTANT', '【方案待确认】低脂方案'),
        message('ASSISTANT', '我又补了一句说明'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'message',
      'plan',
      'message',
    ])
  })

  it('选材卡同理，不会被固定到会话最底部', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('ASSISTANT', '【选材待确认】候选清单'),
        message('USER', '把鲭鱼去掉'),
      ],
      planCardVisible: false,
      selectionCardVisible: true,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'selection',
      'message',
    ])
  })

  it('只有最新一条摘要承载卡片，旧摘要仍然隐藏', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('ASSISTANT', '【方案待确认】第一版'),
        message('USER', '脂肪再低一点'),
        message('ASSISTANT', '【方案待确认】第二版'),
        message('ASSISTANT', '这次改好了'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'message',
      'plan',
      'message',
    ])
    expect(
      timeline.filter((item) => item.kind === 'message').map((item) =>
        item.kind === 'message' ? item.message.content : '',
      ),
    ).toEqual(['脂肪再低一点', '这次改好了'])
  })

  it('以真正提交方案的工具消息为锚点，修订后卡片跟着下移', () => {
    const timeline = buildAgentTimeline({
      messages: [
        tool('propose_plan', 'tool-plan-1'),
        message('ASSISTANT', '方案好了'),
        message('USER', '脂肪再低点'),
        tool('revise_plan', 'tool-plan-2'),
        message('ASSISTANT', '方案已更新'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'message',
      'message',
      'plan',
      'message',
    ])
  })

  it('选材重新提交后，卡片落在新的工具消息位置', () => {
    const timeline = buildAgentTimeline({
      messages: [
        tool('propose_selection', 'tool-select-1'),
        message('USER', '把鲭鱼去掉'),
        tool('propose_selection', 'tool-select-2'),
        message('ASSISTANT', '去掉了'),
      ],
      planCardVisible: false,
      selectionCardVisible: true,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'message',
      'selection',
      'message',
    ])
  })

  it('没有摘要消息时退回末尾，不会把卡片弄丢', () => {
    const timeline = buildAgentTimeline({
      messages: [message('USER', '先看看方案')],
      planCardVisible: true,
      selectionCardVisible: true,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'message',
      'plan',
      'selection',
    ])
  })

  it('两张卡同时可见时各在自己的提交位置', () => {
    const timeline = buildAgentTimeline({
      messages: [
        tool('propose_plan', 'tool-plan'),
        message('ASSISTANT', '方案好了'),
        tool('propose_selection', 'tool-select'),
        message('ASSISTANT', '清单好了'),
      ],
      planCardVisible: true,
      selectionCardVisible: true,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'plan',
      'message',
      'selection',
      'message',
    ])
  })

  it('修订工具失败时不把卡片挪到失败的调用上', () => {
    const timeline = buildAgentTimeline({
      messages: [
        tool('propose_plan', 'tool-plan-ok'),
        message('ASSISTANT', '方案好了'),
        tool('revise_plan', 'tool-plan-failed', '{"ok":false}'),
        message('ASSISTANT', '修改没成功'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual([
      'plan',
      'message',
      'message',
    ])
  })

  it('工具消息没有 toolName 时忽略，不当作锚点', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '先看看'),
        message('TOOL', '{"ok":true}', 'tool-no-name'),
      ],
      planCardVisible: true,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual(['message', 'plan'])
  })

  it('卡片不可见时不插入，执行记录也不进时间线', () => {
    const timeline = buildAgentTimeline({
      messages: [
        message('USER', '你好'),
        message('TOOL', '{"ok":true}', 'tool-1'),
        message('ASSISTANT', '【方案待确认】已确认过的旧方案'),
      ],
      planCardVisible: false,
      selectionCardVisible: false,
    })

    expect(timeline.map((item) => item.kind)).toEqual(['message'])
  })
})
