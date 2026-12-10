import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function functionSource(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('HealthRecordsSection & HealthVisitEditor regressions', () => {
  const readSection = () =>
    readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthRecordsSection.vue'),
      'utf-8',
    )
  const readEditor = () =>
    readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthVisitEditor.vue'),
      'utf-8',
    )

  it('uses the segmented CRUD event contract instead of profile-array persistence', () => {
    const source = readSection()
    const editor = readEditor()

    expect(source).not.toContain('dogApi.updateHealthRecords')
    expect(source).not.toContain('buildPersistedRecordsForSave')
    expect(source).not.toContain('findSavedRecordFromProfile')
    expect(source).toContain('record-type-tabs')
    expect(source).toContain('getHealthRecordTypeMeta')
    expect(source).toContain('hasDirtyRecords')
    expect(source).toContain('uni.showModal')
    expect(source).toContain('recordKey: key')
    expect(source).not.toContain("emit('record-saved', buildHealthRecordFocusIdentity")
    expect(source).toContain('hasUploadingRecords')
    expect(source).toContain('附件上传中，请稍候')
    expect(editor).toContain('上传中')
    // 附件接口类型：合并模式映射成 'allergy'
    expect(source).toContain(
      "const attachmentApiType = computed<HealthRecordType>(() => (\n  currentType.value === 'visit' ? 'allergy' : currentType.value\n))",
    )
    expect(source).toContain("emit('save-record', {")
    expect(source).toContain("emit('delete-record', {")
    expect(source).toContain("emit('update-status', { record: stripLocalFields(record), status })")
    expect(source).toContain('const hasSavingRecord = computed(() => Boolean(props.savingRecordKey))')
  })

  it('「病例」合并模式与独立录入/编辑卡：看改彻底分离，列表清爽只读', () => {
    const source = readSection()
    const editor = readEditor()

    expect(source).toContain("const isVisitMode = computed(() => (props.activeType as string) === 'visit')")
    expect(source).toContain('function recordKindOf(record: Record<string, any>): HealthRecordType')
    expect(source).toContain('resolveHealthVisitKind(record)')
    expect(source).toContain('<HealthVisitEditor')
    expect(source).toContain("editorKind.value = props.visitKind || 'medical'")
    expect(editor).toContain("const isMedical = props.kind === 'medical'")
    expect(editor).toContain('HEALTH_VISIT_DEFAULT_CHECKUP_TYPE')

    // 列表卡片看/改分离：卡片头只有「编辑」+「查看/收起」，右上角不再裸露删除键
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<template v-else>'),
    )
    expect(visitBranch).toContain('class="visit-card__edit"')
    expect(visitBranch).toContain('class="visit-card__toggle"')
    expect(visitBranch).not.toContain('record-card__delete')
    // 阅读态只渲染有内容的字段，不留空白输入框霸屏
    expect(visitBranch).not.toContain('<input')
    expect(visitBranch).not.toContain('<textarea')
    expect(visitBranch).toContain('readOnlyRows(record, index)')
    expect(visitBranch).toContain('<LabValuesView')
    expect(visitBranch).toContain('collapsible')

    // 独立录入/编辑卡：显式保存 + 删除收在编辑态底部并二次确认
    expect(editor).toContain('保存这条记录')
    expect(editor).toContain('删除这条记录')
    expect(editor).toContain("title: '删除记录'")
    expect(editor).toContain('getHealthVisitValidationError(props.kind, candidate)')

    // 摘要在合并模式下来自 visit 版本的构建函数
    expect(source).toContain('buildHealthVisitSummary(resolveHealthVisitKind(record), record)')
  })

  it('renders uploaded attachments as previewable thumbnail strips and previews all images', () => {
    const source = readSection()
    const editor = readEditor()

    // 收起态微缩略图条 + 展开态大图预览，均支持点图直览全记录图片列表
    expect(source).toContain('visit-card__thumbs-row')
    expect(source).toContain('visit-card__mini-thumb')
    expect(source).toContain('@tap.stop="previewRecordAttachment(record, att)"')
    expect(source).toContain('previewHealthAttachment(url, attachmentList(record))')
    // 编辑卡内支持附件预览与带二次确认的删除
    expect(editor).toContain('removeAttachment')
    expect(editor).toContain("title: '删除这份附件？'")
  })
})

describe('病历/检查阶段一 · 结构与体验契约', () => {
  const readSection = () =>
    readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthRecordsSection.vue'),
      'utf-8',
    )
  const readEditor = () =>
    readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthVisitEditor.vue'),
      'utf-8',
    )

  it('病历/检查走独立分支，过敏通用分支原样保留在 v-else 里', () => {
    const source = readSection()

    expect(source).toContain('<template v-if="isVisitMode">')
    expect(source).toContain('<template v-else>')
    expect(source).toContain('function fieldConfigForRecord(_record: Record<string, any>): FieldConfig')
    expect(source).toContain('return getFieldConfig(baseType.value)')
  })

  it('编辑卡核心字段与可折叠选填字段顺序清晰（核心直填 + 更多选填自动展开已有内容）', () => {
    const editor = readEditor()

    // 就诊核心顺序：医生诊断 → 症状 → 当前状态（选填） → 医嘱 → 用药
    const medicalCore = editor.slice(
      editor.indexOf('<template v-if="kind === \'medical\'">'),
      editor.indexOf('<template v-else>'),
    )
    const diagPos = medicalCore.indexOf('医生诊断')
    const complaintPos = medicalCore.indexOf('症状')
    const statusPos = medicalCore.indexOf('当前状态（选填）')
    const treatmentPos = medicalCore.indexOf('医嘱')
    const medPos = medicalCore.indexOf('用药')
    expect(diagPos).toBeGreaterThan(-1)
    expect(complaintPos).toBeGreaterThan(diagPos)
    expect(statusPos).toBeGreaterThan(complaintPos)
    expect(treatmentPos).toBeGreaterThan(statusPos)
    expect(medPos).toBeGreaterThan(treatmentPos)

    // 更多选填区在有数据时默认展开，不隐藏已填内容
    expect(editor).toContain('const hasExtraContent =')
    expect(editor).toContain('extrasOpen.value = hasExtraContent')
    expect(editor).toContain('这次做的检查')
    expect(editor).toContain('化验数据')
    expect(editor).toContain('体征')
    expect(editor).toContain('补充说明')
    expect(editor).not.toContain('AI 抄录')
  })

  it('记录列表按当前标签归属与类型隔离展示，草稿未点保存不进入列表', () => {
    const source = readSection()
    const editor = readEditor()

    expect(source).toContain('const activeTabKind = computed<HealthRecordType>')
    expect(source).toContain('const visibleRecords = computed(() => draftRecords.value)')
    expect(source).toContain('v-if="visibleRecords.length === 0 && !hideEmptyState && (!isVisitMode || !editorVisible)"')
    expect(source).not.toContain('stashedDrafts')
    expect(source).not.toContain('stashDraft(')
    // 切换就诊/体检标签时关闭编辑卡并清空队列，避免跨标签泄漏
    expect(source).toContain('editorVisible.value = false')
    expect(source).toContain('scanDraftQueue.value = []')
    expect(editor).toContain("emit('save', candidate, form.id)")
  })

  it('空态主标题按标签取，并为就诊/体检补上温暖的拍照识别/手填引导', () => {
    const source = readSection()
    const weight = readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/WeightManagementSection.vue'),
      'utf-8',
    )
    const vaccineList = readFileSync(
      resolve(process.cwd(), 'src/components/vaccine/RecordList.vue'),
      'utf-8',
    )

    expect(source).toContain('getHealthTabEmptyTitle(activeTabKind)')
    expect(source).toContain('getHealthTabEmptyHint(activeTabKind)')
    expect(source).toContain('health-section__empty-desc')
    expect(vaccineList).toContain('我们还没有你的接种记录')
    expect(vaccineList).toContain('识别疫苗本 / 报告')
    expect(vaccineList).toContain('记一针 / 补老针')
    expect(weight).toContain('还没有体重记录')
  })

  it('就诊增加「病情状态」：查看态与编辑态均可一键切换，已康复卡片弱化降噪', () => {
    const source = readSection()
    const editor = readEditor()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<template v-else>'),
    )

    // 查看态一键切换（治疗中 / 慢性观察 / 已康复），触发 update-status 立即落库
    expect(visitBranch).toContain('visit-card__status-bar')
    expect(visitBranch).toContain('onQuickStatusTap(record, option.value)')
    expect(source).toContain("emit('update-status', { record: stripLocalFields(record), status })")
    // 收起态透出状态角标，已康复添加降噪类
    expect(visitBranch).toContain('medicalStatusBadge(record)')
    expect(source).toContain("if (kind === 'medical' && record?.status === 'RECOVERED')")
    expect(source).toContain("classes.push('visit-card--recovered')")

    // 编辑态选填状态（新建不强迫选择，默认待确认）
    expect(editor).toContain('当前状态（选填）')
    expect(editor).toContain('getSelectableMedicalStatusOptions')
    expect(editor).toContain("form.status = form.status === value ? 'PENDING_CONFIRMATION' : value")
  })

  it('体检收起态透出化验异常项数/范围、异常快览与纯影像留档标识', () => {
    const source = readSection()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<template v-else>'),
    )

    expect(visitBranch).toContain('影像资料留档')
    expect(visitBranch).toContain('labHighlight(record).abnormalCount > 0')
    expect(visitBranch).toContain('{{ labHighlight(record).abnormalCount }} 项指标偏高/偏低')
    expect(visitBranch).toContain('指标均在参考范围')
    expect(visitBranch).toContain('visit-card__abnormal-bar')
    expect(visitBranch).toContain('visit-card__imaging')
  })

  it('卡片头：显示日期，不再显示序号与「未保存/已保存」自动保存提示', () => {
    const source = readSection()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<template v-else>'),
    )

    expect(visitBranch).toContain('recordDateText(record, index)')
    expect(source).not.toContain('class="record-card__index"')
    expect(visitBranch).not.toContain('record-card__unsaved')
    expect(visitBranch).not.toContain('SCHEDULE_AUTO_SAVE')
  })

  it('扫描结果进入独立录入卡（不再先弹类型切换警告），后端扩展字段不丢（veterinarian / followUpDate）', () => {
    const editor = readEditor()
    const utils = readFileSync(resolve(process.cwd(), 'src/utils/health-records.ts'), 'utf-8')

    expect(utils).toContain('veterinarian: normalizeOptionalText(record?.veterinarian)')
    expect(utils).toContain('followUpDate: normalizeOptionalText(record?.followUpDate)')
    expect(utils).toContain('|| HEALTH_VISIT_DEFAULT_CHECKUP_TYPE')
    expect(editor).toContain('followUpDate: form.followUpDate')
    expect(editor).toContain('veterinarian: form.veterinarian')
  })

  it('点一次「从相册选择」就要弹出选择器（扫描组件常驻挂载，不等下一次渲染）', () => {
    const source = readSection()

    expect(source).toContain('v-if="isVisitMode && dogId"')
    expect(source).not.toContain('v-if="isVisitMode && dogId && scanActive"')
    expect(source).toContain("'scan-entry--hidden': !scanActive")
    expect(source).toContain('.scan-entry--hidden {')

    const fn = source.match(/async function startScan\(\)[\s\S]*?\n}/)?.[0] || ''
    expect(fn).toContain('scanActive.value = true')
    expect(fn).toContain('if (scanRef.value) {')
    expect(fn).toContain('scanRef.value.startScan?.()')
  })

  it('真机与边界回归：长文本不截断、自定义组件滚动绑定、状态切换不跳卡、防丢与上传中拦截', () => {
    const section = readSection()
    const editor = readEditor()
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-profile-health/index.vue'),
      'utf-8',
    )

    // 1. 独立编辑卡内所有 <textarea> 都必须显式取消微信默认 140 字截断
    const textareas = editor.match(/<textarea[\s\S]*?\/>/g) || []
    expect(textareas.length).toBeGreaterThanOrEqual(10)
    for (const tag of textareas) {
      expect(tag).toContain(':maxlength="-1"')
    }

    // 2. 自定义组件内滚动查询必须绑定 .in(componentInstance)，且 scrollToRecord 走统一 scrollToAnchor
    expect(section).toContain('const componentInstance = getCurrentInstance()?.proxy')
    expect(section).toContain('uni.createSelectorQuery().in(componentInstance)')
    expect(section).toContain('scrollToAnchor(recordAnchorId(record, index))')

    // 3. 保存后自动展开使用一次性令牌 preferredExpandedSeq；一键切换病情状态不递增该令牌
    expect(section).toContain('props.preferredExpandedSeq > lastConsumedFocusSeq.value')
    expect(page).toContain(':preferred-expanded-seq="healthRecordFocusSeq"')
    const statusUpdateBlock = page.slice(
      page.indexOf('async function updateMedicalRecordStatus('),
      page.indexOf('async function deleteHealthRecord('),
    )
    expect(statusUpdateBlock).not.toContain('healthRecordFocusSeq')
    expect(statusUpdateBlock).not.toContain('healthRecordFocusIdentity')

    // 4. 取消/切换编辑对象前拦截脏数据并回收新上传 COS 附件；切标签清空扫描确认卡与队列
    expect(editor).toContain("title: '放弃未保存的内容？'")
    expect(editor).toContain('cleanupSessionUploads')
    expect(editor).toContain("emit('uploading-change', next)")
    expect(section).toContain('confirmDiscardCurrentEditor')
    expect(section).toContain('scanRef.value?.reset?.()')
    expect(section).toContain('@uploading-change="onEditorUploadingChange"')
    expect(section).toContain('editorUploading.value')

    // 5. 未标注异常的化验项显示中性计数，不误导为"均在参考范围"；附件数文案无歧义
    expect(section).toContain('explicitNormalCount === labHighlight(record).totalCount')
    expect(section).toContain('已录 {{ labHighlight(record).totalCount }} 项化验')
    expect(section).toContain('共 ${list.length} 份${noun}')
    expect(section).toContain("'病历原件'")

    // 6. 页面级防丢（切狗拦截病历扫描、离开页提醒）、左侧按钮禁用态、时间线优先读全量 counts
    expect(page).toContain(':secondary-disabled="isSecondaryActionDisabled"')
    expect(page).toContain('hasUnconfirmedRecordScan')
    expect(page).toContain('enableAlertBeforeUnload')
    expect(page).toContain('res?.data?.counts')
  })

  it('阶段一收口回归：过时过敏提示修正、编辑态与快捷状态防覆盖、临时附件安全清理', () => {
    const section = readSection()
    const editor = readEditor()
    const scan = readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthDocumentScan.vue'),
      'utf-8',
    )
    const utils = readFileSync(
      resolve(process.cwd(), 'src/utils/health-records.ts'),
      'utf-8',
    )

    // 瑕疵 1：不再提示「过敏」板块，统一引导去定制食谱流程上传
    expect(section).toContain('这看起来是过敏原检测报告，请在定制食谱流程中上传')
    expect(section).not.toContain('请到「过敏」板块上传')
    expect(scan).toContain('formatIgnoredScanPagesNote(single.ignored)')
    expect(scan).not.toContain('那些请到对应的板块上传')
    expect(utils).toContain('请在定制食谱流程中上传')

    // 瑕疵 2：正在编辑某条已保存记录时禁用该条卡片的快捷状态点击，且状态更新/保存中互不竞态
    expect(section).toContain('function isEditingRecord(record: Record<string, any>): boolean')
    expect(section).toContain("isEditingRecord(record) ? 'visit-card__status-chip--disabled' : ''")
    expect(section).toContain("isEditingRecord(record) ? '当前状态（编辑中）' : '当前状态'")
    const quickTapBlock = functionSource(section, 'function onQuickStatusTap(', '// ── 独立录入 / 编辑卡入口')
    expect(quickTapBlock).toContain('if (hasSavingRecord.value)')
    expect(quickTapBlock).toContain('if (isEditingRecord(record))')
    expect(quickTapBlock).toContain('正在编辑这条记录，请在上方录入卡里改状态')
    const openEditBlock = functionSource(section, 'async function openEditRecord(', 'function closeEditor(')
    expect(openEditBlock).toContain('props.statusUpdatingId && props.statusUpdatingId === record?.id')

    // 瑕疵 3：保存成功后同步清空本次临时上传记录（绝不误删），放弃/切换/卸载只清未落库临时图
    expect(editor).toContain('function clearSessionUploads()')
    expect(editor).toContain('const originalUrls = new Set(normalizeHealthAttachmentList(props.record?.attachments))')
    expect(editor).toContain('sessionUploadedUrls.value.filter((url) => !originalUrls.has(url))')
    expect(section).toContain('editorRef.value?.clearSessionUploads?.()')
    expect(section).toContain('editorRef.value?.cleanupSessionUploads?.()')
    expect(section).toContain('expandedRecordKey.value = null')
  })
})
