import { describe, expect, it, vi } from 'vitest'
import {
  HEALTH_VISIT_KIND_FIELD,
  buildHealthVisitPayload,
  buildHealthVisitSummary,
  createHealthVisitDraft,
  formatIgnoredScanPagesNote,
  formatTimelineShortcutLatest,
  getHealthTabEmptyHint,
  getHealthVisitFieldConfig,
  getHealthVisitValidationError,
  getMedicalStatusBadge,
  getSelectableMedicalStatusOptions,
  isCheckupImagingOnly,
  resolveMedicalStatusToggle,
  mergeHealthVisitRecords,
  normalizeHealthVisitRecord,
  normalizeMedicationList,
  previewHealthAttachment,
  resolveHealthVisitDate,
  resolveHealthVisitKind,
  summarizeCheckupLabHighlights,
} from './health-records'

/**
 * 「病例」合并板块（2026-10-01）。
 *
 * 病史与体检在界面上合并成一个列表、一张表单，但**底层仍然是两张表**：
 * 这里锁住的就是那层映射 —— 字段怎么对、校验怎么定、保存时发什么。
 */
describe('病例合并 · 列表', () => {
  const medical = (id: string, date: string) => ({ id, visitDate: date, diagnosis: `诊断${id}` })
  const checkup = (id: string, date: string) => ({ id, checkupDate: date, findings: `结论${id}` })

  it('两类记录合成一条列表，按日期从新到旧', () => {
    const merged = mergeHealthVisitRecords(
      [medical('m1', '2026-01-10')],
      [checkup('c1', '2026-03-05')],
    )

    expect(merged.map((record) => record.id)).toEqual(['c1', 'm1'])
  })

  it('同一天里就诊排在体检前面（先看病、后体检更符合直觉）', () => {
    const merged = mergeHealthVisitRecords(
      [medical('m1', '2026-05-01')],
      [checkup('c1', '2026-05-01')],
    )

    expect(merged.map((record) => record.id)).toEqual(['m1', 'c1'])
  })

  it('还没填日期的草稿排在最前面，免得新建的记录跑到列表底部', () => {
    const merged = mergeHealthVisitRecords(
      [medical('m1', '2026-01-10'), { __localId: 'draft', visitDate: '', diagnosis: '' }],
      [],
    )

    expect(merged[0].__localId).toBe('draft')
  })

  it('合并后每条记录都带着自己的归属标记', () => {
    const merged = mergeHealthVisitRecords([medical('m1', '2026-01-10')], [checkup('c1', '2026-01-11')])

    expect(merged.find((record) => record.id === 'm1')?.[HEALTH_VISIT_KIND_FIELD]).toBe('medical')
    expect(merged.find((record) => record.id === 'c1')?.[HEALTH_VISIT_KIND_FIELD]).toBe('checkup')
  })

  it('空输入不炸', () => {
    expect(mergeHealthVisitRecords(null, undefined)).toEqual([])
  })

  it('resolveHealthVisitKind 认不出时按就诊处理（新增记录默认就是就诊）', () => {
    expect(resolveHealthVisitKind({})).toBe('medical')
    expect(resolveHealthVisitKind(null)).toBe('medical')
    expect(resolveHealthVisitKind({ [HEALTH_VISIT_KIND_FIELD]: 'checkup' })).toBe('checkup')
  })
})

describe('病例合并 · 字段对照表（2026-10-02 精简版）', () => {
  it('就诊：日期 / 症状 / 医生诊断 / 医嘱 / 用药 / 这次做的检查 / 化验数据 / 体征 / 补充说明', () => {
    const config = getHealthVisitFieldConfig('medical')

    expect(config.dateKey).toBe('visitDate')
    expect(config.primaryKey).toBe('diagnosis')
    // 2026-10-02 老板定稿：「医生怎么说」改回专业说法「医生诊断」
    expect(config.primaryLabel).toBe('医生诊断')
    expect(config.complaintKey).toBe('chiefComplaint')
    // 2026-10-02 老板：文案就叫「症状」
    expect(config.complaintLabel).toBe('症状')
    // 「处理与提醒」收窄成「医嘱（回家注意）」—— 它原来装着治疗意见 + 检查清单 + 医嘱
    expect(config.adviceKey).toBe('treatment')
    expect(config.adviceLabel).toBe('医嘱')
    expect(config.medicationKey).toBe('medications')
    // 新增两栏：这次做的检查、体征
    expect(config.examsKey).toBe('exams')
    expect(config.examsLabel).toBe('这次做的检查')
    expect(config.vitalsKey).toBe('vitals')
    expect(config.vitalsLabel).toBe('体征')
    expect(config.labValuesKey).toBe('labValues')
    // 「其它想说的」改名「补充说明」（老板：更专业一点）
    expect(config.notesKey).toBe('notes')
    expect(config.notesLabel).toBe('补充说明')
  })

  it('体检：日期 / 体检类型 / 检查结论 / 医生建议 / 补充说明', () => {
    const config = getHealthVisitFieldConfig('checkup')

    expect(config.dateKey).toBe('checkupDate')
    expect(config.primaryKey).toBe('findings')
    // 体检没有"诊断"：措辞上不能让家长以为体检也能下诊断
    expect(config.primaryLabel).toBe('检查结论')
    expect(config.adviceKey).toBe('recommendations')
    expect(config.adviceLabel).toBe('医生建议')
    // 2026-10-01（第五期）给体检表加了 notes 列，
    // 此前"就诊能写备注、体检不能"说不通
    expect(config.notesKey).toBe('notes')
    // 体检类型从「更多」里提出来（它同时是卡片标题，藏在折叠里会显示错）
    expect(config.checkupTypeKey).toBe('checkupType')
  })

  it('类型独有的字段用 null 表达：症状与用药只给就诊，体检类型只给体检', () => {
    const medical = getHealthVisitFieldConfig('medical')
    const checkup = getHealthVisitFieldConfig('checkup')

    expect(medical.complaintKey).toBe('chiefComplaint')
    expect(medical.medicationKey).toBe('medications')
    expect(medical.checkupTypeKey).toBeNull()
    expect(medical.followUpKey).toBe('followUpDate')

    expect(checkup.complaintKey).toBeNull()
    expect(checkup.medicationKey).toBeNull()
    expect(checkup.checkupTypeKey).toBe('checkupType')
    expect(checkup.followUpKey).toBeNull()
  })

  it('状态不再出现在字段对照表里（老板 2026-10-02：这个字段不要了）', () => {
    const config = getHealthVisitFieldConfig('medical') as Record<string, unknown>

    expect('showsStatus' in config).toBe(false)
    expect(Object.values(config)).not.toContain('status')
  })
})

describe('病例合并 · 校验', () => {
  it('必填只剩日期 +（症状 或 医生诊断）至少一个', () => {
    expect(getHealthVisitValidationError('medical', {})).toBe('请选择就诊日期')
    expect(getHealthVisitValidationError('medical', { visitDate: '2026-05-01' }))
      .toBe('请至少填写「症状」或「医生诊断」，或上传报告原件')
    // 只填症状（拿不到诊断）也能存
    expect(getHealthVisitValidationError('medical', { visitDate: '2026-05-01', chiefComplaint: '呕吐' })).toBeNull()
    // 只填诊断也能存
    expect(getHealthVisitValidationError('medical', { visitDate: '2026-05-01', diagnosis: '胃炎' })).toBeNull()
  })

  it('体检也放宽成两个内容字段填一个：检查结论 / 医生建议', () => {
    expect(getHealthVisitValidationError('checkup', { checkupDate: '2026-05-01' }))
      .toBe('请至少填写「检查结论」或「医生建议」，或上传报告原件')
    // 只写了几句医嘱也能存（有的报告只给建议）
    expect(getHealthVisitValidationError('checkup', {
      checkupDate: '2026-05-01',
      recommendations: '半年后复查',
    })).toBeNull()
    // 只写了结论当然也能存
    expect(getHealthVisitValidationError('checkup', {
      checkupDate: '2026-05-01',
      findings: '血常规未见异常',
    })).toBeNull()
  })

  it('用药、医嘱、这次做的检查、体征、补充说明都不拦着保存（想记多少记多少）', () => {
    const record = { visitDate: '2026-05-01', diagnosis: '胃炎' }
    expect(getHealthVisitValidationError('medical', record)).toBeNull()
  })

  it('没写内容但传了原件（X 光片/超声）也能存 —— 日期 + 附件就是一条合法记录', () => {
    expect(getHealthVisitValidationError('checkup', {
      checkupDate: '2026-05-01',
      attachments: ['https://img.sevenkitchen.cloud/medical-reports/temp/x.jpg'],
    })).toBeNull()
    expect(getHealthVisitValidationError('medical', {
      visitDate: '2026-05-01',
      attachments: ['https://img.sevenkitchen.cloud/medical-reports/temp/y.jpg'],
    })).toBeNull()
    // 既没内容又没附件才算缺信息
    expect(getHealthVisitValidationError('checkup', { checkupDate: '2026-05-01' }))
      .toContain('或上传报告原件')
  })

  it('新建的就诊草稿带上「待确认」状态', () => {
    expect(createHealthVisitDraft('medical').status).toBe('PENDING_CONFIRMATION')
  })

  it('新建的体检草稿默认「常规体检」，收进更多也不会卡住保存', () => {
    expect(createHealthVisitDraft('checkup').checkupType).toBe('ROUTINE')
  })
})

describe('病例合并 · 保存载荷', () => {
  it('就诊：发到 medical-record 的字段', () => {
    const payload = buildHealthVisitPayload('medical', {
      visitDate: '2026-05-01',
      diagnosis: '急性胃炎',
      treatment: '禁食 12 小时',
      veterinarian: '张医生',
      chiefComplaint: '呕吐两次',
      medications: '速诺、胃复安',
      notes: '精神尚可',
      attachments: ['a.jpg'],
    })

    expect(payload).toMatchObject({
      visitDate: '2026-05-01',
      diagnosis: '急性胃炎',
      treatment: '禁食 12 小时',
      veterinarian: '张医生',
      chiefComplaint: '呕吐两次',
      medications: ['速诺', '胃复安'],
      notes: '精神尚可',
      attachments: ['a.jpg'],
    })
  })

  it('体检：发到 checkup 的字段名是 findings / recommendations', () => {
    const payload = buildHealthVisitPayload('checkup', {
      checkupDate: '2026-05-01',
      checkupType: 'SENIOR_WELLNESS',
      findings: '血常规未见异常',
      recommendations: '半年后复查',
      veterinarian: '李医生',
      attachments: ['b.jpg'],
    })

    expect(payload).toMatchObject({
      checkupDate: '2026-05-01',
      checkupType: 'SENIOR_WELLNESS',
      findings: '血常规未见异常',
      recommendations: '半年后复查',
      veterinarian: '李医生',
      attachments: ['b.jpg'],
    })
    // 第五期起体检表也有 notes 列，备注照常发
    expect(payload).toHaveProperty('notes')
  })

  it('只填了诊断结果时，chiefComplaint 送空串而不是 null（后端那一栏是必填字符串）', () => {
    const payload = buildHealthVisitPayload('medical', { visitDate: '2026-05-01', diagnosis: '胃炎' })
    expect(payload.chiefComplaint).toBe('')
  })

  it('体检缺类型时兜底成常规体检', () => {
    const payload = buildHealthVisitPayload('checkup', { checkupDate: '2026-05-01' })
    expect(payload.checkupType).toBe('ROUTINE')
  })

  it('非法状态回落到「待确认」，不会把脏值发给后端', () => {
    const payload = buildHealthVisitPayload('medical', {
      visitDate: '2026-05-01',
      diagnosis: '胃炎',
      status: '乱填的',
    })
    expect(payload.status).toBe('PENDING_CONFIRMATION')
  })
})

describe('病例合并 · 用药与摘要', () => {
  it('用药按顿号 / 逗号 / 换行拆成数组', () => {
    expect(normalizeMedicationList('速诺、胃复安')).toEqual(['速诺', '胃复安'])
    expect(normalizeMedicationList('速诺, 胃复安')).toEqual(['速诺', '胃复安'])
    expect(normalizeMedicationList('速诺\n胃复安')).toEqual(['速诺', '胃复安'])
    expect(normalizeMedicationList('')).toEqual([])
    expect(normalizeMedicationList(['速诺'])).toEqual(['速诺'])
  })

  it('接口返回的数组用药在表单里串成一行', () => {
    const record = normalizeHealthVisitRecord('medical', {
      id: 'm1',
      visitDate: '2026-05-01',
      diagnosis: '胃炎',
      medications: ['速诺', '胃复安'],
    })
    expect(record.medications).toBe('速诺、胃复安')
  })

  it('体检记录归一化时 findings 与 notes 各归各位', () => {
    const record = normalizeHealthVisitRecord('checkup', {
      id: 'c1',
      checkupDate: '2026-05-01',
      findings: '未见异常',
      notes: '医生让半年后复查',
    })
    expect(record.findings).toBe('未见异常')
    expect(record.notes).toBe('医生让半年后复查')
  })

  it('摘要标题＝医生诊断，日期与医嘱都不再进摘要（2026-10-02 老板第二次实测）', () => {
    const medical = buildHealthVisitSummary('medical', {
      visitDate: '2026-05-01',
      chiefComplaint: '感觉在家不够活泼了，肚子有点硬，嘴毛有些变红了',
      diagnosis: '急性胃炎',
      treatment: '回家后注意：清淡饮食，按时吃药，定期复查',
    })
    // 标题：诊断（原来放的是主诉，长长一句看不出这条是什么病）
    expect(medical.title).toBe('急性胃炎')
    // 摘要行：日期挪去卡片头部了、医嘱不再重复（老板："信息太多"）
    expect(medical.detail).not.toContain('2026-05-01')
    expect(medical.detail).not.toContain('清淡饮食')

    // 诊断太长（识别把化验数值堆进旧记录）时退回症状，不当数字墙标题
    expect(buildHealthVisitSummary('medical', {
      visitDate: '2026-05-01',
      chiefComplaint: '呕吐两次',
      diagnosis: '血常规\nWBC 10.2 x 10^9/L\nRBC 7.99 x 10^12/L',
    }).title).toBe('呕吐两次')

    // 体检：标题是检查结论
    const checkup = buildHealthVisitSummary('checkup', {
      checkupDate: '2026-05-02',
      findings: '未见异常',
      checkupType: 'ROUTINE',
    })
    expect(checkup.title).toBe('未见异常')
    expect(checkup.detail).not.toContain('2026-05-02')

    // 没填结论时退回"识别出来的体检类型"（例如拍报告识别成老年健康检查）
    expect(buildHealthVisitSummary('checkup', {
      checkupDate: '2026-05-02',
      checkupType: 'SENIOR_WELLNESS',
    }).title).toBe('老年健康检查')
  })

  it('摘要行只说"这条里有什么"：含化验数据 / 含 N 个附件', () => {
    const summary = buildHealthVisitSummary('medical', {
      visitDate: '2026-02-11',
      diagnosis: '胆汁淤积',
      labValues: '生化\nALT 144 U/L（偏高）',
      attachments: ['a.jpg', 'b.jpg'],
    })

    expect(summary.detail).toBe('含化验数据 · 含 2 个附件')
  })

  it('摘要里不再显示状态（状态已不在表单里问，家长也改不了）', () => {
    const medical = buildHealthVisitSummary('medical', {
      visitDate: '2026-05-01',
      chiefComplaint: '呕吐',
      status: 'PENDING_CONFIRMATION',
    })

    expect(medical.detail).not.toContain('待确认')
  })

  it('什么都没填的草稿标题给个中性占位（就诊记录 / 体检记录）', () => {
    expect(buildHealthVisitSummary('medical', {}).title).toBe('就诊记录')
    expect(buildHealthVisitSummary('checkup', {}).title).toBe('体检记录')
  })

  // 2026-10-02 老板把「这条现在的情况」从表单里去掉了（信息太多），
  // 但底层能力保留：库里已有的状态不变，只是界面上不再让家长改。
  it('「已经好了」的底层切换逻辑仍在（表单里已不展示）', () => {
    expect(resolveMedicalStatusToggle({ status: 'PENDING_CONFIRMATION' }).status).toBe('RECOVERED')
    expect(resolveMedicalStatusToggle({ status: 'TREATING' }).status).toBe('RECOVERED')
    expect(resolveMedicalStatusToggle({ status: 'RECOVERED' }).status).toBe('TREATING')
    expect(resolveMedicalStatusToggle(null).status).toBe('RECOVERED')
    // 两句话都要说清后果，不能只写个"已康复"
    expect(resolveMedicalStatusToggle({}).hint).toContain('AI 分析')
    expect(resolveMedicalStatusToggle({ status: 'RECOVERED' }).hint).toContain('不再算进')
  })

  it('日期取值跟着类型走', () => {
    expect(resolveHealthVisitDate({ [HEALTH_VISIT_KIND_FIELD]: 'medical', visitDate: '2026-05-01' })).toBe('2026-05-01')
    expect(resolveHealthVisitDate({ [HEALTH_VISIT_KIND_FIELD]: 'checkup', checkupDate: '2026-05-02' })).toBe('2026-05-02')
  })
})

describe('阶段一新增纯函数 · 病情状态、体检异常摘要、影像留档、入口与多图预览', () => {
  it('病情状态可选列表与角标映射：待确认不展示角标，三态精确映射', () => {
    const options = getSelectableMedicalStatusOptions()
    expect(options.map((o) => o.value)).toEqual(['TREATING', 'CHRONIC', 'RECOVERED'])
    expect(options.map((o) => o.label)).toEqual(['治疗中', '慢性观察', '已康复'])

    expect(getMedicalStatusBadge('TREATING')).toEqual({
      value: 'TREATING',
      label: '治疗中',
      tone: 'treating',
    })
    expect(getMedicalStatusBadge('CHRONIC')).toEqual({
      value: 'CHRONIC',
      label: '慢性观察',
      tone: 'chronic',
    })
    expect(getMedicalStatusBadge('RECOVERED')).toEqual({
      value: 'RECOVERED',
      label: '已康复',
      tone: 'recovered',
    })
    expect(getMedicalStatusBadge('PENDING_CONFIRMATION')).toBeNull()
    expect(getMedicalStatusBadge('')).toBeNull()
  })

  it('纯影像留档识别：只有附件、没有任何文字结论/化验/建议时判定为影像留档', () => {
    expect(isCheckupImagingOnly({ attachments: ['https://img.example.com/xray.jpg'] })).toBe(true)
    expect(isCheckupImagingOnly({ attachments: ['https://img.example.com/xray.jpg'], notes: '胸片正侧位' })).toBe(true)
    expect(isCheckupImagingOnly({ attachments: ['xray.jpg'], findings: '肺野清晰' })).toBe(false)
    expect(isCheckupImagingOnly({ attachments: ['xray.jpg'], labValues: 'ALT 40 U/L' })).toBe(false)
    expect(isCheckupImagingOnly({ attachments: ['xray.jpg'], recommendations: '半年复查' })).toBe(false)
    expect(isCheckupImagingOnly({ attachments: [] })).toBe(false)
  })

  it('体检化验异常摘要：精确统计异常项数、忽略正常、缩略缩写并限制最多两项预览', () => {
    const summary = summarizeCheckupLabHighlights([
      '生化检查',
      '丙氨酸氨基转移酶(ALT) 144 U/L（偏高）',
      '1.总胆红素(TBIL) 28 umol/L（高）',
      '肌酐(CREA) 72 umol/L（正常）',
      '白蛋白(ALB) 21 g/L（偏低）',
    ].join('\n'))

    expect(summary.totalCount).toBe(4)
    expect(summary.abnormalCount).toBe(3)
    expect(summary.abnormalItems.map((item) => item.shortName)).toEqual(['ALT', 'TBIL', 'ALB'])
    expect(summary.previewText).toContain('ALT')
    expect(summary.previewText).toContain('TBIL')
    expect(summary.previewText).toContain('等 3 项')

    const normalOnly = summarizeCheckupLabHighlights('生化检查\n肌酐(CREA) 72 umol/L（正常）')
    expect(normalOnly.totalCount).toBe(1)
    expect(normalOnly.abnormalCount).toBe(0)
    expect(normalOnly.explicitNormalCount).toBe(1)
    expect(normalOnly.previewText).toBe('')

    // 无任何异常/正常标注的手填化验项：explicitNormalCount 为 0，不应误判成“均在参考范围”
    const unflagged = summarizeCheckupLabHighlights('生化检查\n肌酐 380 umol/L\n尿素氮 18 mmol/L')
    expect(unflagged.totalCount).toBe(2)
    expect(unflagged.abnormalCount).toBe(0)
    expect(unflagged.explicitNormalCount).toBe(0)

    // 兼容报告自带的 ↑ / ↓ 异常箭头；跨报告块时不把第 2 项错归到第 1 个报告块名下
    const crossBlock = summarizeCheckupLabHighlights([
      '血常规',
      '白细胞(WBC) 18.5 10^9/L ↑',
      '生化检查',
      '白蛋白(ALB) 20 g/L ↓',
    ].join('\n'))
    expect(crossBlock.abnormalCount).toBe(2)
    expect(crossBlock.abnormalItems.map((item) => item.flag)).toEqual(['偏高', '偏低'])
    expect(crossBlock.previewText).toContain('WBC')
    expect(crossBlock.previewText).toContain('ALB')
    expect(crossBlock.previewText).not.toContain('血常规：')
  })

  it('正常临床结论（超过 24 字但不含数字堆砌）保留作卡片标题，数字墙才回退', () => {
    const clinical = buildHealthVisitSummary('checkup', {
      findings: '血常规各项基本正常，轻度胆泥淤积建议低脂清淡饮食调理并两周后复查',
      checkupType: 'ROUTINE',
    })
    expect(clinical.title).toContain('血常规各项基本正常')

    const labDump = buildHealthVisitSummary('checkup', {
      findings: '谷丙转氨酶 144 U/L 参考值 10-100 U/L 尿素氮 8.2 mmol/L',
      checkupType: 'SENIOR_WELLNESS',
    })
    expect(labDump.title).toBe('老年健康检查')
  })

  it('健康记录入口最近一条摘要：当年省略年份，关闭疫苗开关时自动过滤疫苗事件，且始终忽略过敏事件', () => {
    const events = [
      { type: 'allergy', date: '2026-12-10', title: '过敏：花生' },
      { type: 'vaccine', date: '2026-12-09', title: '狂犬疫苗加强针' },
      { type: 'checkup', date: '2026-12-01', title: '年度全项体检' },
      { type: 'visit', date: '2025-11-20', title: '急性胃肠炎' },
    ]

    expect(formatTimelineShortcutLatest(events, { vaccineEnabled: true, currentYear: 2026 })).toBe(
      '最近：12-09 疫苗 · 狂犬疫苗加强针',
    )
    expect(formatTimelineShortcutLatest(events, { vaccineEnabled: false, currentYear: 2026 })).toBe(
      '最近：12-01 体检 · 年度全项体检',
    )
    expect(formatTimelineShortcutLatest([events[0]], { vaccineEnabled: true, currentYear: 2026 })).toBe('')
    expect(formatTimelineShortcutLatest([events[3]], { vaccineEnabled: true, currentYear: 2026 })).toBe(
      '最近：2025-11-20 就诊 · 急性胃肠炎',
    )
    expect(formatTimelineShortcutLatest([], { vaccineEnabled: true })).toBe('')
  })

  it('空态引导文案按标签提供（就诊/体检对齐底部「AI 识别…」与「手动记一条」且使用相册选图口径，过敏为空）', () => {
    expect(getHealthTabEmptyHint('medical')).toContain('AI 识别病历')
    expect(getHealthTabEmptyHint('medical')).toContain('手动记一条')
    expect(getHealthTabEmptyHint('medical')).toContain('从相册选图')
    expect(getHealthTabEmptyHint('medical')).not.toContain('上传病历 / 报告')
    expect(getHealthTabEmptyHint('medical')).not.toContain('「记一条」')
    expect(getHealthTabEmptyHint('medical')).not.toContain('拍照')
    expect(getHealthTabEmptyHint('checkup')).toContain('AI 识别报告')
    expect(getHealthTabEmptyHint('checkup')).toContain('手动记一条')
    expect(getHealthTabEmptyHint('checkup')).toContain('从相册选图')
    expect(getHealthTabEmptyHint('checkup')).not.toContain('上传体检报告')
    expect(getHealthTabEmptyHint('checkup')).not.toContain('「记一条」')
    expect(getHealthTabEmptyHint('checkup')).not.toContain('拍照')
    expect(getHealthTabEmptyHint('allergy')).toBe('')
  })

  it('扫描被跳过页提示文案准确区分疫苗本、过敏原检测报告与非医疗资料（不再提「过敏」板块）', () => {
    expect(formatIgnoredScanPagesNote([])).toBe('')
    expect(formatIgnoredScanPagesNote([{ type: 'ALLERGY_REPORT', count: 2 }]))
      .toBe('有 2 张看起来是过敏原检测报告，请在定制食谱流程中上传')
    expect(formatIgnoredScanPagesNote([{ type: 'VACCINE_BOOK', count: 1 }]))
      .toBe('有 1 张看起来是疫苗本，请到「疫苗」板块上传')
    expect(formatIgnoredScanPagesNote([{ type: 'NOT_MEDICAL', count: 1 }]))
      .toBe('有 1 张看起来不是宠物医疗资料，已跳过')
    expect(
      formatIgnoredScanPagesNote([
        { type: 'VACCINE_BOOK', count: 1 },
        { type: 'ALLERGY_REPORT', count: 1 },
        { type: 'NOT_MEDICAL', count: 2 },
      ]),
    ).toBe('有 1 张看起来是疫苗本，请到「疫苗」板块上传；1 张看起来是过敏原检测报告，请在定制食谱流程中上传；2 张看起来不是宠物医疗资料，已跳过')
  })

  it('图片附件直览会过滤非图片地址并传入整组图片用于左右滑动对比', async () => {
    const prevUni = (globalThis as any).uni
    const previewSpy = vi.fn()
    ;(globalThis as any).uni = {
      previewImage: previewSpy,
      showToast: vi.fn(),
    }

    try {
      await previewHealthAttachment('https://img.example.com/2.jpg', [
        'https://img.example.com/1.png',
        'https://img.example.com/report.pdf',
        'https://img.example.com/2.jpg',
      ])

      expect(previewSpy).toHaveBeenCalledWith({
        urls: ['https://img.example.com/1.png', 'https://img.example.com/2.jpg'],
        current: 'https://img.example.com/2.jpg',
      })
    } finally {
      ;(globalThis as any).uni = prevUni
    }
  })
})
