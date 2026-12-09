import { describe, expect, it } from 'vitest'
import drawerSource from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'

/**
 * 方案修订后的确认入口（2026-11-21）。
 *
 * 后端已经允许在 SELECT / DESIGN 阶段重新确认方案；前端不能只把确认按钮
 * 限在 PLAN 阶段，否则用户改完方案后找不到“重新确认方案”。
 */
describe('AI 设计对话 · 方案重新确认', () => {
  it('方案未确认时始终显示确认按钮，不只在 PLAN 阶段', () => {
    expect(drawerSource).toContain('v-if="!session.planConfirmedAt"')
    expect(drawerSource).not.toContain(
      "session.phase === 'PLAN' && !session.planConfirmedAt"
    )
  })

  it('在选材/配方阶段显示“重新确认方案”', () => {
    expect(drawerSource).toContain('重新确认方案')
    expect(drawerSource).toContain('方案已修订，待重新确认')
  })

  it('选材确认后不再显示“正在进入配方编辑阶段”的假状态', () => {
    expect(drawerSource).toContain('选材已确认；可在对话里继续调整配方。')
    expect(drawerSource).not.toContain('选材已确认，正在进入配方编辑阶段…')
  })
})

describe('AI 设计对话 · 完成交接', () => {
  it('完成态仅确认配方设计已完成，不再在对话框内推送上线检查与交付操作', () => {
    expect(drawerSource).toContain('配方设计已完成')
    expect(drawerSource).not.toContain('打开上线检查')
    expect(drawerSource).toContain("session?.status === 'COMPLETED'")
  })

  it('把运行状态通知编辑器，并在卸载时清掉自己的定时器', () => {
    expect(drawerSource).toContain('running-changed')
    expect(drawerSource).toContain('onBeforeUnmount')
  })
})

describe('AI 设计对话 · 运行锁', () => {
  /**
   * 2026-11-29 事故：后端循环没退、状态已写成"等你回答"，
   * 抽屉只看 status 就以为结束了，既没有"停止"按钮，发消息又被 409 挡回。
   */
  it('后台还在跑时照样给"停止"入口，不只看会话状态', () => {
    expect(drawerSource).toContain('runActive')
    expect(drawerSource).toContain('status === "RUNNING" || runActive.value')
    expect(drawerSource).toContain('正在收尾 · 可点停止')
  })
})

describe('AI 设计对话 · 第三阶段', () => {
  it('选材卡勾选后一键确认，不再单独保存', () => {
    expect(drawerSource).toContain('selectionChecked')
    expect(drawerSource).toContain('confirmAgentSelection(')
    expect(drawerSource).toContain('确认选材，开始设计')
    expect(drawerSource).toContain('sameSelectionCatalog')
    expect(drawerSource).toContain('!session.planConfirmedAt')
    expect(drawerSource).toContain('running ||')
    expect(drawerSource).not.toContain('保存选中清单')
    expect(drawerSource).not.toContain('selectionDirty')
  })

  it('补剂先提案，人工点加入才写入', () => {
    expect(drawerSource).toContain('补剂提案（待确认）')
    expect(drawerSource).toContain('decideAgentSupplement')
    expect(drawerSource).toContain('加入配方')
    expect(drawerSource).toContain('不加')
  })

  it('补剂提案逐条勾选，只加勾中的项', () => {
    expect(drawerSource).toContain('supplementChecked')
    expect(drawerSource).toContain('toggleSupplementChecked')
    expect(drawerSource).toContain('toggleAllSupplements')
    expect(drawerSource).toContain('supplementChecked.value.length === 0')
  })

  it('数值约束不再显示「未核验」标签和提示条（2026-11-29 撤掉）', () => {
    // 字面比对误报率高、既不阻断也帮不上判断，界面上只保留出处文字。
    expect(drawerSource).not.toContain('未核验')
    expect(drawerSource).not.toContain('unverifiedCitations')
  })

  it('支持撤销本次 AI 运行', () => {
    expect(drawerSource).toContain('撤销本次 AI 运行')
    expect(drawerSource).toContain('revertAgentRun')
  })

  it('并排停靠时同样保留顶部已确认方案快捷栏（含定位到对话），并提供方案修订对比确认与复购无变化拦截', () => {
    expect(drawerSource).toContain('v-if="session?.plan && session?.planConfirmedAt"')
    expect(drawerSource).toContain('locate-confirmed-plan-btn')
    expect(drawerSource).toContain('营养方案修订待确认')
    expect(drawerSource).toContain('确认覆盖更新')
    expect(drawerSource).toContain('取消，保留原方案')
    expect(drawerSource).toContain('检测到档案与订单无实质变化')
    expect(drawerSource).toContain('直接沿用上次方案')
    expect(drawerSource).toContain('仍要重新生成')
    expect(drawerSource).toContain('lastConfirmedOrderPlan?.reviewNote')
    expect(drawerSource).toContain('确认后直接进入食材与宏量配比')
  })

  it('ask 选项变成按钮，发送失败不丢输入', () => {
    expect(drawerSource).toContain('pendingAsk')
    expect(drawerSource).toContain('sendAskOption')
    expect(drawerSource).toContain('optimisticId')
    expect(drawerSource).toContain('input.value = text')
  })

  it('NEEDS_PROFILE 有补档案入口', () => {
    expect(drawerSource).toContain('去补档案')
    expect(drawerSource).toContain('openIngredientProfile')
  })
})

describe('AI 设计对话 · 营养方案排版', () => {
  it('数值约束和非数值约束分开列，非数值约束在理由前面', () => {
    expect(drawerSource).toContain('数值约束（')
    expect(drawerSource).toContain('非数值约束（')
    expect(drawerSource).toContain('agent-plan__section-title')
    expect(drawerSource.indexOf('非数值约束（')).toBeLessThan(
      drawerSource.indexOf('agent-plan__rationale'),
    )
  })

  it('理由按段落排版，不再是一坨文本', () => {
    expect(drawerSource).toContain('agent-plan__rationale-text')
    expect(drawerSource).toContain('white-space: pre-wrap')
    expect(drawerSource).toContain('line-height: 1.8')
  })
})

describe('AI 设计对话 · 长理由折叠', () => {
  it('理由按真实渲染高度决定是否折叠，不再按 600 字门槛', () => {
    // 旧实现：折叠高度 180px，但展开按钮只在字数 > 600 时出现，
    // 160 字左右的长理由被永久裁掉一半。
    expect(drawerSource).toContain('rationaleExpanded')
    expect(drawerSource).toContain('rationaleOverflow')
    expect(drawerSource).toContain('measureRationale')
    expect(drawerSource).toContain('展开全文')
    expect(drawerSource).toContain('is-collapsed')
    expect(drawerSource).not.toContain('planRationale.length > 600')
  })

  it('换方案时重新量高度并收起', () => {
    expect(drawerSource).toContain('watch(planRationale')
    expect(drawerSource).toContain('window.addEventListener("resize"')
    expect(drawerSource).toContain('window.removeEventListener("resize"')
  })
})

describe('AI 设计对话 · 方案卡单位展示（2026-11-29）', () => {
  it('单位枚举翻成中文口径，范围补单位', () => {
    expect(drawerSource).toContain('planUnitLabel(item.unit)')
    expect(drawerSource).toContain('formatPlanRange(')
    expect(drawerSource).toContain('item.nutrientUnit')
    expect(drawerSource).toContain('planUnitHint(item.unit)')
  })

  it('不再直接渲染英文枚举和裸数值', () => {
    expect(drawerSource).not.toContain('{{ item.unit }}')
    expect(drawerSource).not.toContain('formatRange(item.min, item.max)')
  })
})

describe('AI 设计对话 · 精简方案卡片（2026-12-07）', () => {
  it('不再渲染冗余的“继续讨论”按钮与固定科普说明文字', () => {
    expect(drawerSource).not.toContain('继续讨论')
    expect(drawerSource).not.toContain("startDiscussion('plan')")
    expect(drawerSource).not.toContain('只列疾病特异性、或比通用标准更严的项')
  })
})

describe('AI 设计对话 · 卡片按提交位置排列（2026-11-29）', () => {
  it('方案卡和选材卡插在提交它的消息位置，不再固定在最底部', () => {
    expect(drawerSource).toContain('buildAgentTimeline')
    expect(drawerSource).toContain("item.kind === 'plan'")
    expect(drawerSource).toContain("item.kind === 'selection'")
    expect(drawerSource.indexOf("item.kind === 'plan'")).toBeLessThan(
      drawerSource.indexOf('agent-tool-log'),
    )
    expect(drawerSource.indexOf("item.kind === 'selection'")).toBeLessThan(
      drawerSource.indexOf('agent-tool-log'),
    )
    expect(drawerSource).toContain('agentScrollTarget')
    expect(drawerSource).toContain('scrollToCard')
  })
})

describe('AI 设计对话 · 选材硬边界与一键确认（2026-11-29）', () => {
  it('提醒只统计勾选中的不可用食材，取消勾选立即消失', () => {
    expect(drawerSource).toContain('unavailableCheckedSelectionItems.length')
    expect(drawerSource).toContain('项勾选的食材未匹配或营养档案不全')
    expect(drawerSource).toContain('不能进入配方编辑')
  })

  it('行内保留新增原料/去补档案入口，删掉底部其他按钮和手工添加', () => {
    expect(drawerSource).toContain('新增原料')
    expect(drawerSource).toContain('去补档案')
    expect(drawerSource).toContain('openIngredientCreation')
    expect(drawerSource).toContain('openIngredientProfile')
    expect(drawerSource).not.toContain('重新匹配库外食材')
    expect(drawerSource).not.toContain('manualSelectionName')
    expect(drawerSource).not.toContain('让 AI 判断并加入')
    expect(drawerSource).not.toContain('askModelToMatch')
  })

  it('补档后要求重新提交清单，不是只口头核对', () => {
    expect(drawerSource).toContain('重新提交清单')
  })

  it('不再显示 CFCT 15 类覆盖表和食材类型列', () => {
    expect(drawerSource).not.toContain('CFCT 15 类覆盖')
    expect(drawerSource).not.toContain('cfctCoverage')
    expect(drawerSource).not.toContain('食材类型')
  })
})

describe('AI 设计对话 · 滚动与执行记录', () => {
  it('运行中轮询不强行拉到底部，用户在看上面时保持位置', () => {
    expect(drawerSource).toContain('@scroll="handleScroll"')
    expect(drawerSource).toContain('stickToBottom')
    expect(drawerSource).toContain('isNearBottom')
    expect(drawerSource).toContain('previousScrollTop')
    expect(drawerSource).toContain('scrollToBottom(true)')
  })

  it('工具调用收进一个可展开的执行记录，不再每个占一行', () => {
    expect(drawerSource).toContain('const toolMessages = computed')
    expect(drawerSource).toContain('agent-tool-log')
    expect(drawerSource).toContain('执行记录 ·')
    expect(drawerSource).not.toContain('<details class="agent-tool">')
  })
})

describe('AI 设计对话 · 沿用本单已确认的两组约束', () => {
  it('没生成方案也能看到沿用入口，点一下直接落方案', () => {
    expect(drawerSource).toContain('data-agent-inherit')
    expect(drawerSource).toContain('沿用这两组约束')
    expect(drawerSource).toContain('inheritAgentPlan')
  })

  it('沿用后方案卡标明来源，避免误以为是自己这份推出来的', () => {
    expect(drawerSource).toContain('data-agent-plan-inherit')
    expect(drawerSource).toContain('两组约束沿用自《')
  })

  it('抽屉打开和切换草稿时重新取可沿用的方案', () => {
    expect(drawerSource).toContain('loadInheritablePlan')
    expect(drawerSource).toContain('getInheritablePlan')
  })
})

describe('AI 设计对话 · 多步骤待确认选择器与确认按钮拦阻（2026-12-09）', () => {
  it('存在未回答的 ask 或方案内仍有待确认问题时隐藏「确认方案，开始配比」按钮', () => {
    expect(drawerSource).toContain('planConfirmBlockedReason')
    expect(drawerSource).toContain('data-agent-plan-pending-block')
    expect(drawerSource).toContain('extractPlanPendingQuestions')
    expect(drawerSource).toContain('整理成选择题确认')
  })

  it('提供多步骤选择题卡片，支持逐题切换、推荐标签、自定义输入与一次提交', () => {
    expect(drawerSource).toContain('data-agent-ask-stepper')
    expect(drawerSource).toContain('askStepIndex')
    expect(drawerSource).toContain('其他 / 补充说明')
    expect(drawerSource).toContain('全部按推荐')
    expect(drawerSource).toContain('提交回答，生成方案')
    expect(drawerSource).toContain('submitAskAnswers')
  })

  it('running 必须在 immediate watch(pendingAsk) 之前初始化，避免渲染阶段 TDZ 白屏', () => {
    const runningIndex = drawerSource.indexOf('const running = computed(')
    const pendingAskIndex = drawerSource.indexOf('const pendingAsk = computed')
    const watchPendingAskIndex = drawerSource.indexOf('watch(\n  pendingAsk,')
    expect(runningIndex).toBeGreaterThan(-1)
    expect(pendingAskIndex).toBeGreaterThan(runningIndex)
    expect(watchPendingAskIndex).toBeGreaterThan(pendingAskIndex)
  })
})
