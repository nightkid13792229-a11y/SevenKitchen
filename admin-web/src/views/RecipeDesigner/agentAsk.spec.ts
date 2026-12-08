import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@/api/recipeDesigner'
import {
  buildRecommendedAnswers,
  createEmptyAskAnswers,
  extractPlanPendingQuestions,
  formatAskSubmission,
  hasRecommendedOptions,
  isQuestionAnswered,
  parseOptionLabel,
  parsePendingAsk,
} from './agentAsk'

let seq = 0
function msg(
  role: AgentMessage['role'],
  content: string,
  extra: Partial<AgentMessage> = {},
): AgentMessage {
  return {
    id: `m-${++seq}`,
    seq,
    role,
    content,
    createdAt: '2026-12-09T00:00:00.000Z',
    ...extra,
  }
}

describe('agentAsk 多步骤选择题与待确认解析', () => {
  it('解析多步骤 questions 载荷并关联紧随其后的助手消息 id', () => {
    const toolMsg = msg(
      'TOOL',
      JSON.stringify({
        ok: true,
        data: {
          title: '定方案前先确认 2 件事',
          questions: [
            {
              id: 'q1',
              question: '脂肪上限如何控制？',
              options: ['（推荐）≤12% DM', '≤15% DM'],
            },
            {
              id: 'q2',
              question: '需要避开哪些肉类？',
              options: ['鸡肉', '鸭肉', '牛肉'],
              allowMultiple: true,
            },
          ],
        },
      }),
      { toolName: 'ask' },
    )
    const assistantMsg = msg('ASSISTANT', '定方案前先确认 2 件事...')

    const parsed = parsePendingAsk([
      msg('USER', '请给这只狗做营养方案'),
      toolMsg,
      assistantMsg,
    ])

    expect(parsed).not.toBeNull()
    expect(parsed?.title).toBe('定方案前先确认 2 件事')
    expect(parsed?.questions).toHaveLength(2)
    expect(parsed?.assistantMessageId).toBe(assistantMsg.id)
    expect(hasRecommendedOptions(parsed!)).toBe(false)
  })

  it('兼容旧版单题 ask 结构', () => {
    const parsed = parsePendingAsk([
      msg('USER', '做个方案'),
      msg(
        'TOOL',
        JSON.stringify({
          ok: true,
          data: {
            question: '是否沿用上一单方案？',
            options: ['（推荐）直接沿用', '重新生成'],
          },
        }),
        { toolName: 'ask' },
      ),
    ])

    expect(parsed?.questions).toHaveLength(1)
    expect(parsed?.question).toBe('是否沿用上一单方案？')
    expect(hasRecommendedOptions(parsed!)).toBe(true)
    expect(parseOptionLabel('（推荐）直接沿用')).toEqual({
      label: '直接沿用',
      recommended: true,
    })
  })

  it('用户回复后 pendingAsk 自动清空', () => {
    const parsed = parsePendingAsk([
      msg('USER', '做个方案'),
      msg(
        'TOOL',
        JSON.stringify({
          ok: true,
          data: { question: '问题 1', options: ['A', 'B'] },
        }),
        { toolName: 'ask' },
      ),
      msg('USER', '我选 A'),
    ])
    expect(parsed).toBeNull()
  })

  it('正确校验答题状态并拼装提交文本（含自定义输入与全部按推荐）', () => {
    const ask = parsePendingAsk([
      msg(
        'TOOL',
        JSON.stringify({
          ok: true,
          data: {
            questions: [
              {
                id: 'q1',
                question: '控脂力度？',
                options: ['（推荐）严格控脂 ≤12% DM', '温和控脂 ≤15% DM'],
              },
              {
                id: 'q2',
                question: '主蛋白偏好？',
                options: ['（推荐）鸭胸肉', '鸡胸肉'],
              },
            ],
          },
        }),
        { toolName: 'ask' },
      ),
    ])!

    const q1 = ask.questions[0]!
    const q2 = ask.questions[1]!
    const empty = createEmptyAskAnswers(ask)
    expect(isQuestionAnswered(q1, empty.q1)).toBe(false)

    const recommended = buildRecommendedAnswers(ask)
    expect(isQuestionAnswered(q1, recommended.q1)).toBe(true)
    expect(isQuestionAnswered(q2, recommended.q2)).toBe(true)

    recommended.q2 = { selected: [], useOther: true, customText: '兔肉优先' }
    const text = formatAskSubmission(ask, recommended, true)
    expect(text).toContain('最终可确认的营养方案')
    expect(text).toContain('1. 控脂力度？：严格控脂 ≤12% DM')
    expect(text).toContain('2. 主蛋白偏好？：兔肉优先')
  })

  it('识别方案 rationale 中残余的待确认问题，同时忽略「待确认：无」', () => {
    expect(
      extractPlanPendingQuestions(
        '核心判断：\n- 控脂。\n\n待确认：\n1. 是否需要低钠？\n2. 能否接受深海鱼？',
      ),
    ).toEqual(['是否需要低钠？', '能否接受深海鱼？'])

    expect(
      extractPlanPendingQuestions('核心判断：\n- 控脂。\n\n待确认：无'),
    ).toEqual([])
  })
})
