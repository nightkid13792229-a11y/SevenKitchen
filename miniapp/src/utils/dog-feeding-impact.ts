export type FeedingImpactExplanationType = 'bcs' | 'activity' | 'treat'

export interface BcsChoiceOption {
  value: number
  label: string
  status: string
  detail: string
}

export interface FeedingImpactExplanation {
  title: string
  summary: string
  items: Array<{
    label: string
    detail: string
  }>
}

export function getBcsChoiceOptions(): BcsChoiceOption[] {
  return [
    { value: 1, label: '1分', status: '偏瘦', detail: '体况系数 ×1.4' },
    { value: 2, label: '2分', status: '偏瘦', detail: '体况系数 ×1.4' },
    { value: 3, label: '3分', status: '略瘦', detail: '体况系数 ×1.2' },
    { value: 4, label: '4分', status: '标准', detail: '体况系数 ×1.0' },
    { value: 5, label: '5分', status: '标准', detail: '体况系数 ×1.0' },
    { value: 6, label: '6分', status: '偏胖', detail: '体况系数 ×0.9' },
    { value: 7, label: '7分', status: '偏胖', detail: '体况系数 ×0.8' },
    { value: 8, label: '8分', status: '肥胖', detail: '体况系数 ×0.7' },
    { value: 9, label: '9分', status: '肥胖', detail: '体况系数 ×0.6' },
  ]
}

export function getFeedingImpactExplanation(type: FeedingImpactExplanationType): FeedingImpactExplanation {
  const map: Record<FeedingImpactExplanationType, FeedingImpactExplanation> = {
    bcs: {
      title: 'BCS 如何影响热量',
      summary: 'BCS 会通过体况系数直接乘到总能量需求上。越偏瘦，系数越高；越偏胖，系数越低。',
      items: [
        { label: '1-2分 偏瘦', detail: '按 ×1.4 计算，会明显上调总能量需求。' },
        { label: '3分 略瘦', detail: '按 ×1.2 计算，会适度上调总能量需求。' },
        { label: '4-5分 标准', detail: '按 ×1.0 计算，保持基准热量。' },
        { label: '6分 偏胖', detail: '按 ×0.9 计算，会下调约 10% 的热量。' },
        { label: '7分 偏胖', detail: '按 ×0.8 计算，会下调约 20% 的热量。' },
        { label: '8分 肥胖', detail: '按 ×0.7 计算，会下调约 30% 的热量。' },
        { label: '9分 肥胖', detail: '按 ×0.6 计算，会下调约 40% 的热量。' },
      ],
    },
    activity: {
      title: '活动水平如何影响热量',
      /**
       * 2026-09-27 更正：原文案按 5 档列出了逐级递增的活动系数，
       * 但实测（dog-stage.service.ts / dog-calc.service.ts）**成年犬只分两档**：
       *   休息静养 与 城市日常 走同一档，规律运动 与 高活动 走同一档。
       * 按原文案提问，顾客会以为自己正在做 5 档精细调节 —— 与实际不符。
       * 现在按真实计算口径说明，避免"说明与结果对不上"的信任问题。
       */
      summary: '活动水平通过活动系数影响总能量需求。运动越多，所需热量越高；分档方式随犬只阶段不同。',
      items: [
        { label: '成年犬（最常见）', detail: '实际只分两档：休息静养 / 城市日常 按较低档，规律运动 / 高活动 按较高档。' },
        { label: '工作犬', detail: '按最高档计算，适用于有实际工作任务或高强度训练。' },
        { label: '老年犬', detail: '按 5 档细分计算，档位差异会被完整体现。' },
        { label: '幼犬 / 妊娠哺乳期', detail: '按生命阶段单独计算，不再额外按活动量调整。' },
      ],
    },
    treat: {
      title: '零食如何影响热量',
      summary: '零食热量会先从每日总能量需求中预留出来，因此零食越多，主食热量越少。',
      /**
       * 2026-09-27：选择器已由 4 档精简为 3 档（去掉中间最难区分的「适中」），
       * 这里的解释必须同步 —— 否则顾客会看到"面板讲 4 档、选项只有 3 档"的矛盾。
       * 说明文案也不再逐档重复"剔除零食热量后再计算主食热量"（标题下已统一说明）。
       */
      items: [
        { label: '不给零食', detail: '按 0% 预留，主食可使用全部热量。' },
        { label: '较少零食', detail: '按 3% 预留，适合偶尔给小零食。' },
        { label: '较多零食', detail: '按 10% 预留，也是当前安全上限。' },
      ],
    },
  }

  return map[type]
}
