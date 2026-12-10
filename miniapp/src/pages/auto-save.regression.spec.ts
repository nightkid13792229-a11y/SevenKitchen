import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 实时保存（2026-10-03 老板定）。
 *
 * 老板："无论是 AI 识别自动录入表单，还是手动填入表单，都改成实时保存。
 * 这样就可以把最下面的保存按钮直接删掉。"
 *
 * 自动保存把"忘记点保存"这类丢失消灭了，但它自己也带来两个必须守住的口子：
 *   ① **缺信息的草稿不能硬存**（会往库里灌半条记录）—— 必须在卡片上说清"还差什么"；
 *   ② **改完马上切走**不能丢最后几个字 —— 切标签、隐藏、卸载时必须立刻落库。
 * 这组测试锁的就是这两条，外加"保存按钮真的没了"。
 */
describe('实时保存 · 契约', () => {
  const read = (path: string) =>
    readFileSync(resolve(process.cwd(), path), 'utf-8')

  const page = () => read('src/pages/dog-profile-health/index.vue')
  const records = () => read('src/components/dog-profile/HealthRecordsSection.vue')
  const editor = () => read('src/components/dog-profile/HealthVisitEditor.vue')
  const weight = () => read('src/components/dog-profile/WeightManagementSection.vue')

  it('底部保存按钮已删除，四个板块统一由卡片内显式保存（左次「手动记一条」/ 右主「AI 识别…」）', () => {
    const source = page()

    expect(source).not.toContain("computed(() => '保存')")
    expect(source).not.toContain('stickyPrimaryDisabled')
    expect(source).toContain(':primary-text="stickyPrimaryText"')
    expect(source).toContain(':secondary-text="stickySecondaryText"')
    // 按钮主题跟随当前标签
    expect(source).toContain(':primary-theme="stickyAddTheme"')
    expect(source).toContain(':secondary-theme="stickyAddTheme"')
  })

  it('切标签时统一拦截所有未保存或未确认内容（取消自动延迟保存，避免未填完被静默落库）', () => {
    const source = page()

    expect(source).not.toContain('function flushActiveTabAutoSaves()')
    expect(source).not.toContain('recordsSectionRef.value?.flushAutoSaves?.()')
    expect(source).toContain('onUnload(')
    const tabSwitch = source.slice(
      source.indexOf('function selectHealthTab('),
      source.indexOf('function switchHealthTab('),
    )
    expect(tabSwitch).toContain('unconfirmedDraftCount?.()')
    expect(tabSwitch).toContain('hasUnsavedRecordDraft.value')
    expect(tabSwitch).toContain('还有记录没保存')
    expect(tabSwitch).toContain('还有体重没保存')
    expect(source).not.toContain('weightSectionRef.value?.flushAutoSaves?.()')
    expect(source).not.toContain('vaccineSectionRef.value?.flushAutoSaves?.()')
  })

  it('就诊/体检（阶段一）：取消停顿自动保存，统一为独立录入/编辑卡显式点「保存这条记录」', () => {
    const section = records()
    const visitEditor = editor()

    expect(section).not.toContain('const AUTO_SAVE_DELAY_MS')
    expect(section).not.toContain('function scheduleAutoSave(')
    expect(section).not.toContain('function flushAutoSaves(')
    expect(visitEditor).not.toContain('AUTO_SAVE_DELAY_MS')
    expect(visitEditor).toContain('保存这条记录')
    // 校验仍使用统一规则，缺必填时只提示、不硬存
    expect(visitEditor).toContain('getHealthVisitValidationError(props.kind, candidate)')
    expect(visitEditor).toContain("emit('save', candidate, form.id)")
  })

  it('AI 识别确认后填入独立录入卡核对，核对后点保存', () => {
    const source = records()

    const scanned = source.slice(
      source.indexOf('function onScanned('),
      source.indexOf('function onScanned(') + 2000,
    )
    expect(scanned).toContain('editorVisible.value = true')
    expect(scanned).toContain('scanDraftQueue.value = rest')
    expect(scanned).toContain("title: '已填入录入卡，核对后点保存'")
  })

  /*
   * ⚠️ 「疫苗：只有疫苗名 + 接种日期齐了才存」那一条**改成反向断言**（2026-10-15）。
   *
   * 它原来是**钉住一个坏行为**：录入卡改成"边填边自动保存"，于是缺信息时要在
   * 卡片上写"还差疫苗名称，填完自动保存"。老板 2026-10-15 定稿的新版反过来了：
   *   · 录入器只有**两个必填（名称 + 日期）**，由家长点「保存」；
   *   · 缺必填时**不派发保存**，在卡片上写清还差什么；
   *   · 名称归不了类时**不硬存**（需求 R6）。
   * 所以现在要盯的是"不自动保存、缺什么说什么"，而不是自动保存的提示文案。
   */
  it('疫苗：保存是家长点的那一下（没有延迟自动保存），缺什么就说什么', () => {
    const source = read(
      'src/components/vaccine/RecordEditor.vue',
    )

    // 没有"1.2 秒后自动落库"这套东西
    expect(source).not.toContain('AUTO_SAVE_DELAY_MS')
    expect(source).not.toContain('function scheduleAutoSave(')
    // 缺必填 → 只写提示，不派发保存
    expect(source).toContain("errorText.value = '写一下打了什么疫苗，比如\"六联\"'")
    expect(source).toContain("errorText.value = isRecordMode.value ? '选一下接种日期' : '选一下检测日期'")
    expect(source).toContain('日期不能填将来的日子')
    // 认不出、又没勾病种 → 不保存并说明原因（需求 R6）
    /*
     * ⚠️ 2026-10-16 自检 V24：原来钉的那句"这个名字看不出含什么疫苗，先勾一下它含哪些；
     *    确实不知道就问一下医生。"是**提示与报错一字不差**地说两遍，而且"医生"应为兽医。
     *    现在提示留在勾选块里（改成兽医），报错只说缺什么、下一步做什么。
     */
    expect(source).toContain("errorText.value = '先在上方点选一下它属于哪一种疫苗，再保存。'")
    // 保存键就是那一个
    expect(source).toContain("{{ saving ? '保存中…' : '保存' }}")
  })

  it('删除附件要先确认（老板：不然很容易误删）', () => {
    const source = editor()

    const remove = source.slice(
      source.indexOf('async function removeAttachment('),
      source.indexOf('async function removeAttachment(') + 1200,
    )
    expect(remove).toContain('uni.showModal({')
    expect(remove).toContain("title: '删除这份附件？'")
    expect(remove).toContain("confirmText: '删除'")
    expect(remove).toContain("cancelText: '先不删'")
    // 没确认就直接 return，绝不先删后问
    expect(remove).toContain('if (!confirmed) return')
  })

  it('底部双明面按钮按标签换色，且动作跟着标签走', () => {
    const source = page()

    expect(source).toContain('const stickyAddTheme = computed<')
    expect(source).toContain("if (activeHealthTab.value === 'checkup') return 'checkup'")
    expect(source).toContain("if (activeHealthTab.value === 'vaccine') return 'vaccine'")
    expect(source).toContain("if (activeHealthTab.value === 'weight') return 'weight'")
    expect(source).toContain(':primary-theme="stickyAddTheme"')
    expect(source).toContain(':secondary-theme="stickyAddTheme"')
    // 动作也按标签分派
    expect(source).toContain('recordsSectionRef.value?.openScanMenu?.()')
    expect(source).toContain('recordsSectionRef.value?.openManualMenu?.()')
    expect(source).toContain('vaccineSectionRef.value?.startScan?.()')
    expect(source).toContain('weightSectionRef.value?.focusInput?.()')
    // 体检与看病在统一板块内按锁定的 kind 打开对应编辑表单（不含跨类切换与体检类型栏位）
    const recordsSection = records()
    const visitEditor = editor()
    expect(recordsSection).toContain('editorKind.value = lockedKind ||')
    expect(recordsSection).toContain(':kind="editorKind"')
    expect(visitEditor).toContain("const isMedical = props.kind === 'medical'")
  })

  it('「健康时间线」+「分享给医生」轻量并排，「健康分析」入口保持隐藏', () => {
    const source = page()

    expect(source).toContain('class="health-shortcuts-row"')
    expect(source).toContain('class="health-entry health-entry--records health-entry--compact"')
    expect(source).toContain('class="health-entry health-entry--share"')
    expect(source).toContain('class="health-entry__badge"')
    expect(source).not.toContain('health-entry--analysis')
    expect(source).not.toContain('class="health-entries"')
    // 暖白底 + 淡金描边，不再使用重深绿整块铺底
    const styles = source.slice(source.indexOf('.health-entry {'))
    expect(styles).toContain('background: #fbfcf7;')
    expect(styles).toContain('border: 2rpx solid rgba(176, 141, 79, 0.36);')
    expect(styles).not.toContain('background: linear-gradient(135deg, #2f6b52 0%, #3d8464 100%)')
    // 页面/接口都还在，只是入口不露出
    expect(source).toContain('function goHealthAnalysis()')
  })

  it('附件上传一次能选多张（老板实测：原来只能一张一张传）', () => {
    const source = editor()

    expect(source).toContain('const MAX_ATTACHMENT_PICK = 9')
    expect(source).toContain('function chooseImageFiles()')
    expect(source).toContain('function choosePdfFiles()')
    // 两个选择器都用多选额度，不再写死 count: 1
    const pickers = source.slice(
      source.indexOf('function chooseImageFiles()'),
      source.indexOf('function onSaveTap('),
    )
    expect(pickers).not.toContain('count: 1,')
    expect(pickers).toContain('count: MAX_ATTACHMENT_PICK')
    // 逐个上传并显示进度；不合格的挑出来说清原因，不因为一张坏图全丢
    expect(source).toContain('上传中 ${position + 1}/${accepted.length}')
    expect(source).toContain('rejected.push')
  })

  it('体重趋势图：画布必须带上组件实例，否则只会剩一块白框（老板实测）', () => {
    const source = weight()

    // 画布在自定义组件里 → createCanvasContext 少传实例就找不到画布，draw() 静默失败
    expect(source).toContain('uni.createCanvasContext(\'weightChart\', componentInstance)')
    expect(source).toContain('const componentInstance = getCurrentInstance()?.proxy')
    // 节点就绪要等一次渲染：画一次 + 重试
    expect(source).toContain('function drawChartWithRetry()')
  })

  it('体重：保存成功后准确回显实际补录日期（不被 reset 成今天覆盖）', () => {
    const source = weight()

    expect(source).toContain('const savedRecordDate = formData.value.recordDate')
    expect(source).toContain('lastSavedText.value = `${newWeight} kg · ${savedRecordDate}`')
    expect(source).toContain('已记下 {{ lastSavedText }}，见下方「历史记录」')
  })

  it('体重：新增与编辑共用独立可取消卡片，关闭时不渲染空卡片', () => {
    const source = weight()

    expect(source).toContain('v-if="editorVisible" class="wm-card wm-editor-card"')
  })

  it('体重：去掉失焦静默提交，改为卡片内显式「保存这条体重」按钮', () => {
    const source = weight()

    expect(source).not.toContain('@blur="onWeightInputBlur"')
    expect(source).not.toContain('function onWeightInputBlur(')
    expect(source).toContain('保存这条体重')
    expect(source).toContain('todayDateText()')
  })
})

/**
 * 识别结果的"可追溯"（2026-10-03 老板的两个问题）。
 *
 * 老板："我们能搞清楚具体是哪一张图片未被识别吗？可以搞清楚到底是哪些项目名称被遮挡吗？"
 * 答：前者靠逐张状态（缩略图 + ✓/✗/！），后者靠"提示里点名到具体项目/行 + 页号前缀"。
 */
describe('识别结果可追溯 · 契约', () => {
  const scan = () =>
    readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthDocumentScan.vue'),
      'utf-8',
    )

  it('逐张记录识别结果，并在确认卡片上露出来（哪张没识别一眼看到）', () => {
    const source = scan()

    expect(source).toContain("status: 'ok' | 'empty' | 'failed'")
    expect(source).toContain('pageOutcomes.value = pageResults')
    expect(source).toContain('v-for="page in pageOutcomes"')
    // 三态文案
    expect(source).toContain('✗ 没读到内容')
    expect(source).toContain('！没识别成功')
    // 点缩略图能放大看原图
    expect(source).toContain('uni.previewImage({ urls, current: path })')
  })

  it('提示带上"第 N 张"，家长才知道去核对哪一张', () => {
    const source = scan()

    // 每张自己的提示都带张号，并且就摆在缩略图那一排的正下方
    expect(source).toContain('第 {{ item.index }} 张：{{ item.text }}')
    expect(source).toContain('class="pages__warnings"')
    expect(source).toContain('const pageWarnings = computed')
    // 点提示能放大对应的那张原图（一边看图一边核这句话）
    expect(source).toContain('@tap="previewPage(item.path)"')

    expect(source).toContain('没能识别（共 ${failed} 张）')
    // 不再只说"有一张没能识别"
    expect(source).not.toContain('有 ${failed} 张没能识别，可以单独再试或手工补充')
  })

  it('提示词要求点名到具体项目/行，不许写笼统的"部分项目被遮挡"', () => {
    const prompt = readFileSync(
      resolve(process.cwd(), '../backend/src/application/health/health-report-extraction.service.ts'),
      'utf-8',
    )

    expect(prompt).toContain('必须点名到具体项目/行与位置')
    expect(prompt).toContain('不许写"有部分项目名称被遮挡"这种笼统说法')
    // 漏行也要防（定性结果也要逐行抄出，不许漏行）
    expect(prompt).toContain('逐行读完，不许漏行')
    expect(prompt).toContain('定性结果（阳性/阴性/+++）也要逐行抄出')
  })
})
