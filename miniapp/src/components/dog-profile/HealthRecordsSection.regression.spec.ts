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
    expect(source).toContain(
      "const editorUploadType = computed<HealthRecordType>(() => (\n  editorKind.value === 'checkup' ? 'checkup' : 'medical'\n))",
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
    expect(source).toContain("editorKind.value = lockedKind || (activeVisitFilter.value === 'checkup' ? 'checkup' : (props.visitKind || 'medical'))")
    expect(editor).toContain("const activeKind = ref<'medical' | 'checkup'>(props.kind)")
    expect(editor).toContain('HEALTH_VISIT_DEFAULT_CHECKUP_TYPE')

    // 列表卡片看/改分离：点卡片开详情页，右上角不再裸露删除键；编辑进专属表单
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<!-- 记录详情抽屉'),
    )
    expect(visitBranch).toContain('openRecordDetail(record, index)')
    expect(visitBranch).not.toContain('record-card__delete')
    expect(visitBranch).not.toContain('<input')
    expect(visitBranch).not.toContain('<textarea')
    expect(source).toContain('readOnlyRows(detailRecord, detailIndex)')
    expect(source).toContain('<LabValuesView')
    expect(source).toContain('collapsible')

    // 独立录入/编辑抽屉：显式保存 + 删除收在编辑态底部并二次确认
    expect(editor).toContain('保存')
    expect(editor).toContain('删除')
    expect(editor).toContain("title: '删除记录'")
    expect(editor).toContain('getHealthVisitValidationError(activeKind.value, candidate)')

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

  it('编辑卡两段式顺序清晰（第一屏症状直填 + 附件 + 折叠补充医院诊断用药复诊 + 更多选填自动展开）', () => {
    const editor = readEditor()

    // 两段式极简随手记（2026-12-26 老板定稿）：第一屏狗狗怎么了 + 附件 → 折叠补充医院/诊断/用药/复诊/医嘱；彻底移除当前状态
    const complaintPos = editor.indexOf('狗狗怎么了')
    const hospitalTogglePos = editor.indexOf('去过医院？补充医院、诊断、用药与复诊')
    const diagPos = editor.indexOf('医生诊断')
    const medPos = editor.indexOf('>用药<')
    const followUpPos = editor.indexOf('>复诊日期<')
    const treatmentPos = editor.indexOf('>医嘱<')
    expect(complaintPos).toBeGreaterThan(-1)
    expect(hospitalTogglePos).toBeGreaterThan(complaintPos)
    expect(diagPos).toBeGreaterThan(hospitalTogglePos)
    expect(medPos).toBeGreaterThan(diagPos)
    expect(followUpPos).toBeGreaterThan(medPos)
    expect(treatmentPos).toBeGreaterThan(followUpPos)
    expect(editor).not.toContain('当前状态')

    // 更多选填区在有数据时默认展开，不隐藏已填内容；手动新建默认隐藏化验指标表
    expect(editor).toContain('const hasExtraContent =')
    expect(editor).toContain('extrasOpen.value = hasExtraContent')
    expect(editor).toContain('showLabEditorSection')
    expect(editor).toContain('检查项目')
    expect(editor).toContain('化验指标')
    expect(editor).toContain('体征')
    expect(editor).toContain('补充说明')
    expect(editor).not.toContain('AI 抄录')
  })

  it('记录列表按当前标签归属与类型隔离展示，草稿未点保存不进入列表', () => {
    const source = readSection()
    const editor = readEditor()

    expect(source).toContain('const activeTabKind = computed<HealthRecordType>')
    expect(source).toContain('const visibleRecords = computed(() => draftRecords.value)')
    expect(source).toContain('displayedRecords.length === 0')
    expect(source).not.toContain('stashedDrafts')
    expect(source).not.toContain('stashDraft(')
    // 切换页签时关闭编辑卡并清空队列，避免跨标签泄漏
    expect(source).toContain('editorVisible.value = false')
    expect(source).toContain('scanDraftQueue.value = []')
    expect(editor).toContain("emit('save', candidate, form.id, activeKind.value)")
  })

  it('空态主标题按子筛选与标签准确呈现（V2 去掉冗余空态副文案）', () => {
    const source = readSection()
    const weight = readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/WeightManagementSection.vue'),
      'utf-8',
    )
    const vaccineList = readFileSync(
      resolve(process.cwd(), 'src/components/vaccine/RecordList.vue'),
      'utf-8',
    )

    expect(source).toContain('emptyStateTitle')
    expect(source).not.toContain('health-section__empty-desc')
    expect(vaccineList).toContain('我们还没有你的接种记录')
    expect(vaccineList).toContain('拍照 / 传图识别')
    expect(vaccineList).toContain('记一针 / 补老针')
    expect(weight).toContain('还没有体重记录')
  })

  it('取消人工维护看病状态：列表卡片统一纯白、柔和多色标签、详情支持直接补充资料且顶栏不放删除', () => {
    const source = readSection()
    const editor = readEditor()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.lastIndexOf('<template v-else>'),
    )

    // 取消列表状态徽章与详情内状态切换器
    expect(visitBranch).not.toContain('medicalStatusBadge(record)')
    expect(source).not.toContain('onQuickStatusTap(detailRecord, option.value)')
    expect(editor).not.toContain('当前状态')

    // 柔和区分标签配色 + 详情内直接「补充资料」 + 详情顶栏去除误触删除 + 极简2字动词
    expect(source).toContain('visitCardTagClass(')
    expect(source).toContain('openDetailAddAttachment')
    expect(source).toContain('补充资料')
    expect(source).not.toContain('deleteFromDetail')
    expect(source).toContain('<text>分享</text>')
    expect(source).toContain('<text>复诊</text>')
    expect(source).toContain('shouldShowVisitFilter')
  })

  it('V2「人话」卡片：移除生僻化学指标简写框，保留异常项数概括与正常绿标', () => {
    const source = readSection()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.indexOf('<!-- 记录详情抽屉'),
    )

    expect(visitBranch).not.toContain('visit-card__abnormal-bar')
    expect(visitBranch).toContain('labHighlight(record).abnormalCount > 0')
    expect(visitBranch).toContain('{{ labHighlight(record).abnormalCount }} 项异常')
    expect(visitBranch).toContain('全部正常')
  })

  it('卡片头：显示日期，不再显示序号与「未保存/已保存」自动保存提示', () => {
    const source = readSection()
    const visitBranch = source.slice(
      source.indexOf('<template v-if="isVisitMode">'),
      source.lastIndexOf('<template v-else>'),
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

    const fn = source.match(/async function startScan\([\s\S]*?\n}/)?.[0] || ''
    expect(fn).toContain('scanActive.value = true')
    expect(fn).toContain('if (scanRef.value) {')
    expect(fn).toContain('scanRef.value.startScan?.(sourceType)')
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
    expect(textareas.length).toBeGreaterThanOrEqual(8)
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

    // 5. 正常化验项默认展示绿标「全部正常」，附件数文案无歧义
    expect(section).toContain('labHighlight(record).totalCount > 0')
    expect(section).toContain('全部正常')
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

    expect(section).toContain("docType === 'ALLERGY_REPORT'")
    expect(section).not.toContain('请到「过敏」板块上传')
    expect(scan).toContain('formatIgnoredScanPagesNote(single.ignored)')
    expect(scan).not.toContain('那些请到对应的板块上传')
    expect(utils).toContain('buildAllergyReportSyncPayload')

    // 瑕疵 2：状态点击在保存中/编辑中互不竞态
    expect(section).toContain('function isEditingRecord(record: Record<string, any>): boolean')
    expect(section).toContain('visit-card__status-chip--disabled')
    const quickTapBlock = functionSource(section, 'async function onQuickStatusTap(', '// ── 独立录入 / 编辑卡入口')
    expect(quickTapBlock).toContain('if (hasSavingRecord.value)')
    expect(quickTapBlock).toContain('if (isEditingRecord(record))')
    expect(quickTapBlock).toContain('正在编辑这条记录，请在编辑页改状态')
    const openEditBlock = functionSource(section, 'async function openEditRecord(', 'function closeEditor(')
    expect(openEditBlock).toContain('props.statusUpdatingId && props.statusUpdatingId === record?.id')

    // 瑕疵 3：保存成功后同步清空本次临时上传记录（绝不误删），放弃/切换/卸载只清未落库临时图
    expect(editor).toContain('function clearSessionUploads()')
    expect(editor).toContain('new Set(normalizeHealthAttachmentList(props.record?.attachments))')
    expect(editor).toContain('sessionUploadedUrls.value.filter((url) => !originalUrls.has(url))')
    expect(section).toContain('editorRef.value?.clearSessionUploads?.()')
    expect(section).toContain('editorRef.value?.cleanupSessionUploads?.()')
    expect(section).toContain('expandedRecordKey.value = null')
  })

  it('极简重构质检回归：上传参数顺序、局部补传防清空、样式层叠顺序、视频徽章对比度与弱网分享隔离', () => {
    const section = readSection()
    const editor = readEditor()
    const sharePage = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-health/share.vue'),
      'utf-8',
    )
    const sharedViewer = readFileSync(
      resolve(process.cwd(), 'src/pages/shared-health/index.vue'),
      'utf-8',
    )

    // 1. uploadHealthAttachment 绝不能把 path 作为第 1 参数传给 type
    expect(section).not.toContain('uploadHealthAttachment(path,')
    expect(section).not.toContain('uploadHealthAttachment(tempPath,')
    expect(section).toContain('dogApi.uploadHealthAttachment(uploadType, path')
    expect(section).toContain('dogApi.uploadHealthAttachment(\n                uploadType,\n                tempPath,')

    // 2. 补充资料采用定向局部更新（不把旧 labValues 经由全量 save-record 覆盖清空）
    const addAttBlock = functionSource(section, 'async function openDetailAddAttachment()', 'function visitCardClasses(')
    expect(addAttBlock).toContain('dogApi.healthRecords.checkup.update(')
    expect(addAttBlock).toContain('dogApi.healthRecords.medical.update(')
    expect(addAttBlock).toContain("emit('record-patched'")
    expect(addAttBlock).toContain("resolveHealthAttachmentFileSizeError(fileSize, 'video')")
    expect(addAttBlock).not.toContain("emit('save-record'")

    // 3. CSS 层叠顺序：modifier 必须在 base class 之后，且症状芯片容器支持自动换行
    expect(section.indexOf('.hs-reminder-btn--primary {')).toBeGreaterThan(
      section.indexOf('.hs-reminder-btn {'),
    )
    expect(editor.indexOf('.hve-chip--symptom-on {')).toBeGreaterThan(
      editor.indexOf('.hve-chip {'),
    )
    expect(editor.indexOf('.hve-photo-file--video {')).toBeGreaterThan(
      editor.indexOf('.hve-photo-file {'),
    )
    const chipsStyle = editor.slice(
      editor.indexOf('.hve-chips {'),
      editor.indexOf('.hve-chip {'),
    )
    expect(chipsStyle).toContain('flex-wrap: wrap;')

    // 4. 分享页禁止残留“治疗中/慢性观察”，弱网兜底必须严格匹配当前受众与范围
    expect(sharePage).not.toContain('治疗中、慢性观察')
    expect(sharePage).toContain('findMatchingHistoricalShareToken')
    expect(sharePage).not.toContain('const fallbackToken = shares.value[0]?.token')

    // 5. 转诊单/照护卡视频标签使用浅绿底色配深绿图标，保证高对比度
    const videoBadgeStyle = sharedViewer.slice(
      sharedViewer.indexOf('.gallery-video-badge {'),
      sharedViewer.indexOf('.gallery-video-badge {') + 300,
    )
    expect(videoBadgeStyle).toContain('background: #e6f2ec;')
    expect(videoBadgeStyle).toContain('color: #1e3a2f;')
  })
})
