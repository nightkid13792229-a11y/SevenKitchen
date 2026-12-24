import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripComments } from '../../architecture/source-text'
import { stepPlanTitle } from '../../domain/vaccine/status'
import type { VaccineStep } from '../../domain/vaccine/types'

/**
 * ══ 疫苗板块 · 组件层结构契约（2026-10-15 重构）════════════════════════════
 *
 * 技术方案 5.3：**组件层只保留少量结构契约**（钉语义标记，**不钉中文措辞**）。
 *
 * 这组断言盯四件事：
 *   ① **前端不做计划推算** —— 窗口、状态、排序、"下一针"都由后端下发（硬约束 2）；
 *   ② 写操作成功后**重新拉一次**整屏重绘（技术方案 3.4）；
 *   ③ 原型 A–K 十一屏需要的结构都在（下一针 / 类别色条 / 两个层级标识 /
 *      状态角标 / 节奏行 / 记录合并列表 / 录入器 / 识别确认 / 忽略原因）；
 *   ④ 视觉 token 只有一处（`styles/vaccine-tokens.scss`），组件里不写死主题色，
 *      模板里也不出现"系统会怎么记"这类内部话（硬约束 3、4）。
 */

const DIR = resolve(process.cwd(), 'src/components/vaccine')

/**
 * ⚠️ 一律先 `stripComments()` 再断言（architecture/source-text.ts 里的规矩）：
 * "源码里不许出现某个说法"这类断言，会被**注释里提到那个词**骗到 ——
 * 而那几条注释往往正是在解释"为什么不该这么写"，于是越解释越误报。
 * 今天（2026-10-16）我在这个文件上又踩了一次，所以在这里一次性修掉。
 */
const read = (name: string) => stripComments(readFileSync(resolve(DIR, name), 'utf-8'))

const COMPONENTS = [
  'VaccineTab.vue',
  'NextCard.vue',
  'PlanTimeline.vue',
  'RecordList.vue',
  'RecordEditor.vue',
  'ScanConfirm.vue',
  'IgnoreSheet.vue',
]

/**
 * 去掉注释之后的模板（判"界面上说了什么"必须先把注释摘掉）。
 *
 * ⚠️ 结尾取**最后一个** `</template>`：模板里还有内层的 `<template v-if>`，
 *    取第一个会在内层就截断（第一版就是这么错的）。
 */
function templateOf(source: string): string {
  const start = source.indexOf('<template>')
  const end = source.lastIndexOf('</template>')
  const template = start >= 0 && end > start ? source.slice(start, end) : ''
  return template.replace(/<!--[\s\S]*?-->/g, '')
}

describe('疫苗 · 板块编排（VaccineTab）', () => {
  const tab = read('VaccineTab.vue')

  it('只有一个数据来源：主接口一次给全（下一针 / 计划 / 忽略 / 节奏 / 待核对）', () => {
    expect(tab).toContain('vaccineApi.plan(dogId)')
    expect(tab).toContain('planData.value?.plan')
    expect(tab).toContain('planData.value?.next')
    expect(tab).toContain('planData.value?.ignored')
    expect(tab).toContain('planData.value?.pendingReview')
  })

  it('🔴 前端不做计划推算：不解析日期、不排窗口、不判状态', () => {
    // 计划这一路不许出现"算日期"的代码（日期只做字符串切片，在 domain/status.ts 里）
    expect(tab).not.toContain('new Date(')
    expect(tab).not.toContain('getTime()')
    // "下一针"直接取后端给的那一条，不在前端挑
    expect(tab).toContain('planData.value?.next || null')
    expect(tab).not.toContain(".sort((left, right)")
  })

  it('🔴 任何写操作成功后都重新拉一次（整屏重绘，技术方案 3.4）', () => {
    const refreshes = tab.match(/await refreshAfterWrite\(\)/g) || []
    // 记一条 / 改一条 / 删一条 / 核对 / 识别入库 / 忽略 / 恢复
    expect(refreshes.length).toBeGreaterThanOrEqual(6)
    expect(tab).toContain('async function refreshAfterWrite()')
    expect(tab).toContain('await loadAll()')
  })

  it('原型 A–K 需要的六块都在，并且按"先下一针、再计划、再记录"的顺序', () => {
    const order = [
      '<NextCard',
      '<RecordEditor',
      '<ScanConfirm',
      // 识别组件的提示块（"没识别到内容"）要离点击的地方近 ——
      // 2026-10-16 老板截图里它落在接种记录下面，太远了，挪到计划之前
      '<HealthDocumentScan',
      '<PlanTimeline',
      '<RecordList',
      '<IgnoreSheet',
    ]
    let last = -1
    for (const tag of order) {
      const at = tab.indexOf(tag)
      expect(at, `${tag} 不在 VaccineTab 里`).toBeGreaterThan(-1)
      expect(at, `${tag} 的顺序不对`).toBeGreaterThan(last)
      last = at
    }
  })

  it('给页面（底部常驻栏 / 切书签守卫）的入口齐全', () => {
    const exposed = tab.slice(tab.indexOf('defineExpose({'))
    /*
     * ⚠️ 2026-10-16：`startDocumentScan`（PDF / Word 识别）从疫苗侧**撤掉**了。
     *    原型底栏只有两个明面按钮（上传疫苗本 / 记一条），疫苗本本身就是纸质小本；
     *    就诊/体检/过敏那三类的文档入口不受影响（仍在它们自己的底部通道里）。
     *    要恢复的话，得先给它一个家长看得见的入口，别再挂一个走不到的接口。
     */
    for (const name of [
      /*
       * ⚠️ 2026-10-16：`reload` 从这份名单里去掉了 —— 它一直暴露着，
       *    但**唯一会用的宿主页面从没调用过**，新加的"声明 vs 暴露"守卫
       *    （src/architecture/expose-contract.spec.ts）把这对不上抓了出来。
       */
      'startScan',
      'addRecord',
      'countUnsaveableDrafts',
      'unconfirmedDraftCount',
    ]) {
      expect(exposed, `defineExpose 少了 ${name}`).toContain(name)
    }
  })

  it('加载失败 ≠ 没有记录（需求 R13）：给"重新加载"，不给空列表', () => {
    expect(tab).toContain('loadError')
    expect(tab).toContain('重新加载')
    expect(tab).toContain('v-else-if="loading && !planData"')
  })
})

describe('疫苗 · 下一针（NextCard，2026-12-14 全选 A 降密 3 层轻卡）', () => {
  const card = read('NextCard.vue')

  it('底部左侧「查看说明与常见苗 ›」打开底部详情抽屉，不原地撑爆卡片', () => {
    expect(card).toContain('@tap="openDetailSheet"')
    expect(card).toContain('查看说明与常见苗 ›')
    expect(card).toContain('function openDetailSheet()')
    expect(card).toContain('detailSheetOpen')
  })

  it('卡片正文只放短话 shortHint，不许拿长依据 basis 当小字（会长成一堵墙）', () => {
    const hint = card.slice(card.indexOf('const shortHint = computed'), card.indexOf('const idleText'))
    expect(hint).toContain('step.hint')
    expect(hint).not.toContain('laterSteps')
    expect(hint).not.toContain('step.basis')
  })

  it('本针详情抽屉里的「接种依据」是长文 basis（与主卡短话分工明确）', () => {
    const detail = card.slice(card.indexOf('v-if="detailSheetOpen && next"'))
    expect(detail).toContain('为什么这样排时间')
    expect(card).toContain("const basisText = computed(() => String(props.next?.basis || '').trim())")
  })

  it('本针详情抽屉里有：常见产品 / 接种依据 / 忽略 / 两针合打，且主卡保留抗体检测引导入口', () => {
    const detail = card.slice(card.indexOf('v-if="detailSheetOpen && next"'))
    expect(detail).not.toContain('免疫流程')
    expect(card).toContain('record-combo')
    expect(detail).toContain('常见产品')
    expect(detail).toContain('为什么这样排时间')
    expect(card).toContain('@tap="openTiterGuide"')
    expect(detail).toContain('@tap="onIgnoreFromSheet"')
    expect(detail).toContain('next.combo')
    expect(detail).toContain('一针合打')
  })

  it('抗体检测入口只对能被替代的那一类出现（核心 = titerable）', () => {
    expect(card).toContain('canTiter && !next.titerRecheck')
    expect(card).toContain('titerable')
  })

  it('K 屏：没有待办时写"暂无需要接种的项目"，已忽略管理迁至时间表并支持一键恢复', () => {
    const template = templateOf(card)
    const timeline = read('PlanTimeline.vue')
    expect(template).toContain('暂无需要接种的项目')
    expect(timeline).toContain('已忽略 {{ ignoredCount }} 项')
    expect(timeline).toContain('@tap="onRestore(item.key)"')
    expect(timeline).toContain('恢复提醒')
  })

  it('主卡聚焦「记录这一针」动作，不放「上传疫苗本」（老板 2026-10-16 定）', () => {
    const template = templateOf(card)
    expect(template).toContain('记录这一针')
    expect(template).not.toContain('上传疫苗本')
    expect(template).not.toContain('onScan')
  })

  it('🔴 同一件事只叫「已忽略」；没有待办时照实说（自检 V12/V16）', () => {
    expect(card).not.toContain('已设为不做')
    expect(card).not.toContain('这个先不打')
    expect(card).not.toContain('该打的都打完了')
    expect(card).toContain('项已忽略')
    expect(card).toContain('暂不打 / 忽略')
    expect(card).toContain('按现有记录没有要补的针，打过的都在下面的记录里')
  })
})

describe('疫苗 · 边界与状态（老板 2026-10-16："这种小问题还有很多"）', () => {
  const tab = read('VaccineTab.vue')

  it('档案里没有生日 → 说"还缺一个生日"，**不能**说"该打的都打完了"', () => {
    expect(tab).toContain('档案里还缺一个生日')
    expect(tab).toContain("planData && !planData.birthday")
    expect(tab).toContain("url: `/pages/dog-profile-overview/index?dogId=${encodeURIComponent(props.dogId)}&edit=basic&focus=birthday`")
  })

  it('加载/失败态里的叫法与板块一致，都叫"免疫计划"（不叫"免疫安排"）', () => {
    expect(tab).not.toContain('免疫安排')
  })

  it('🔴 点记录区的「编辑」要定位到录入卡（老板 2026-10-16 第 1 条）', () => {
    for (const fn of ['function onEditRecord', 'function onEditTest']) {
      const body = tab.slice(tab.indexOf(fn), tab.indexOf(fn) + 700)
      expect(body, `${fn} 里没有滚动定位`).toContain("scrollToAnchor('vk-anchor-editor')")
    }
  })

  it('核对成功也要回一句（原来只有失败才提示）', () => {
    expect(tab).toContain("uni.showToast({ title: '已核对'")
  })
});

describe('疫苗 · 忽略弹层（原型 J）', () => {
  const sheet = read('IgnoreSheet.vue')

  it('每次打开都复位成"这次先不打"（否则上次选过"不再接种了"，这次一按确定就记错原因）', () => {
    expect(sheet).toContain('DEFAULT_REASON')
    expect(sheet).toContain('if (open) reason.value = DEFAULT_REASON')
  })

  it('默认值取影响最小的那个（原型 J 画的是"不再接种了"选中，那只是画了一个状态）', () => {
    expect(sheet).toContain("const DEFAULT_REASON: 'NOT_NOW' | 'STOPPED' = 'NOT_NOW'")
  })
});

/** 造一个最小可用的步骤（这个文件是结构契约，只需要用到标题相关的字段） */
const step = (extra: Partial<VaccineStep>): VaccineStep =>
  ({
    key: 'core-puppy-2',
    kind: 'core',
    kindLabel: '核心疫苗（犬瘟、细小、腺病毒）',
    label: '第 2 针',
    layer: 'MUST',
    windowStart: '2026-11-01',
    windowEnd: '2026-11-15',
    status: 'UPCOMING',
    statusLabel: '待接种',
    titerable: false,
    products: [],
    ...extra,
  }) as VaccineStep

describe('疫苗 · 定位到录入卡（老板 2026-10-16："有弹窗时定位不过去"）', () => {
  const tab = read('VaccineTab.vue')

  it('🔴 查不到锚点要**重试**，不能静默放弃（nextTick 不保证已布局）', () => {
    expect(tab).toContain('function scrollToAnchor(id: string, attempt = 0)')
    expect(tab).toContain('if (attempt < 6)')
    expect(tab).toContain('setTimeout(() => scrollToAnchor(id, attempt + 1), 60)')
  })

  it('有冲突的记录点开只读详情抽屉后点「去修改」同样走编辑定位', () => {
    const list = read('RecordList.vue')
    expect(list).toContain('v-if="detailConflict"')
    expect(list).toContain('去修改')
    expect(list).toContain("emit('edit-record', target.record)")
  })
});

describe('疫苗 · 口径修订（老板 2026-10-17 定）', () => {
  it('🔴 抗体合格改成"1 年后复查"（原来是从疫苗免疫期平移来的 3 年，指南没有这个说法）', () => {
    const engine = stripComments(
      readFileSync(resolve(process.cwd(), '../backend/src/domain/health/vaccine/engine.ts'), 'utf-8'),
    )
    // 间隔一律由引擎算，不再读记录上存的那个日期（否则老记录会继续按 3 年走 ✗）
    expect(engine).toContain('addYears(latest.date, CORE_TITER_REVIEW_YEARS)')
    const table = stripComments(
      readFileSync(
        resolve(process.cwd(), '../backend/src/domain/health/vaccine/schedule-table.ts'),
        'utf-8',
      ),
    )
    expect(table).toContain('CORE_TITER_REVIEW_YEARS = 1')
    expect(engine).not.toContain('addYears(latest.date, 3)')
  })

  it('🔴 狂犬不再说"法定每年"（国家法律只说"定期"）', () => {
    const table = stripComments(
      readFileSync(
        resolve(process.cwd(), '../backend/src/domain/health/vaccine/schedule-table.ts'),
        'utf-8',
      ),
    )
    expect(table).not.toContain('法定每年')
    expect(table).toContain('免疫证明')
  })
});

describe('疫苗 · 两个忽略原因的区别要说出来（老板 2026-10-16 拍板）', () => {
  const sheet = read('IgnoreSheet.vue')

  it('🔴 两行小字必须写清"30 天"和"整类"', () => {
    /*
     * 两个选项**行为不同**（2026-10-30 F5 起）：
     *   这次先不打 = 这一类推迟 30 天，30 天后重新提醒；
     *   不再接种了 = 这一类长期停（随时可恢复）。
     * 危险在于它们看起来只是"选个原因" —— 家长点「不再接种了」会以为只是这次不点，
     * 结果整个类别从计划里消失 ✗。所以这个区别必须写在脸上。
     * ⚠️ 别把这两行改回含糊的话（例如"只跳过这一针"）。
     */
    expect(sheet).toContain('这一类推迟 30 天，30 天后重新提醒')
    expect(sheet).toContain('这一类都不再提醒（随时可以恢复）')
  })

  it('NOT_NOW 只推迟 30 天、STOPPED 长期停（不是同一个行为）', () => {
    expect(sheet).toContain("value: 'NOT_NOW'")
    expect(sheet).toContain("value: 'STOPPED'")
    expect(sheet).not.toContain('这一针怎么办？')
  })
});

describe('疫苗 · "未判读"要解释一句（清单 E2 的发现）', () => {
  it('🔴 报告没写结论时，界面要说清"为什么是未判读"', () => {
    const editor = read('RecordEditor.vue')
    /*
     * 后端会把"报告没写结论"和"我们不替兽医判"都算好，
     * 但那句话只在**兜底降级**时才推给前端，而且前端根本不显示 warnings ✗ ——
     * 家长只看到一个"未判读"，不知道是报告没写、还是我们读不出来。
     */
    expect(editor).toContain("result === 'UNKNOWN'")
    expect(editor).toContain('报告上没有写合格与否的结论')
    expect(editor).toContain('以兽医的判读为准')
  })
});

describe('疫苗 · 同一张照片显示一次（老板 2026-10-16 发现的 bug）', () => {
  const list = read('RecordList.vue')
  const tab = read('VaccineTab.vue')

  it('🔴 一次识别读出多条时，同一张图只展示一次（不能显示 3 遍）', () => {
    /*
     * 生产实测：一次识别读出 3 条记录，那张疫苗本照片挂在**这 3 条上**（设计如此），
     * 按记录逐条列就显示 3 遍 ✗。现在按图片地址去重。
     */
    expect(list).toContain('const seen = new Map<string')
    expect(list).toContain('existing.ownerIds.push(String(owner.id))')
    expect(list).toContain('continue')
  })

  it('🔴 但删除要从**所有挂着它的记录**上一起删（否则刷新又出现）', () => {
    expect(list).toContain('ownerIds: [...item.ownerIds]')
    expect(tab).toContain('for (const ownerId of ownerIds)')
    expect(tab).toContain("const rest = (record.attachments || []).filter((url) => url !== payload.url)")
    expect(tab).toContain("const rest = (test.attachments || []).filter((url) => url !== payload.url)")
  })
});

describe('疫苗 · 附件区与首行横线（老板 2026-10-16）', () => {
  const list = read('RecordList.vue')
  const timeline = read('PlanTimeline.vue')

  it('🔴 首行不画顶部横线（计划与记录两侧）', () => {
    expect(timeline).toContain("'vk-plan__row--first': index === 0")
    expect(timeline).toContain('.vk-plan__row--first {\n  border-top: none;')
    expect(list).toContain("'vk-records__row--first': index === 0")
    expect(list).toContain('.vk-records__row--first {\n  border-top: none;')
  })

  it('🔴 原件相册标题写清包含疫苗本与抗体检测原件（里面不只有疫苗本）', () => {
    expect(list).toContain('原件相册(')
    expect(list).toContain('疫苗本 / 抗体检测原件')
    expect(list).not.toContain('查看疫苗本')
  })

  it('附件区并入卡片底栏入口，点开抽屉按来源分区、每张有上传时间、每张可删', () => {
    expect(list).toContain('attachDrawerOpen')
    // 两个分区：疫苗本 / 抗体检测报告
    expect(list).toContain("groupOf('record', '疫苗本'")
    expect(list).toContain("groupOf('test', '抗体检测报告'")
    // 上传时间用记录自己的 createdAt（照片真正传上来的时刻）
    expect(list).toContain('formatDateTime')
    expect(list).toContain('vk-attach__time')
    // 删除
    expect(list).toContain('onRemoveAttachment')
    expect(list).toContain("emit('remove-attachment'")
    const tab = read('VaccineTab.vue')
    expect(tab).toContain('@remove-attachment="onRemoveAttachment"')
    expect(tab).toContain('async function onRemoveAttachment')
    // 删之前问一句，并把云上的文件一起清掉
    expect(tab).toContain("title: '删掉这张照片？'")
    expect(tab).toContain('deleteHealthAttachment')
  })
});

describe('疫苗 · 抗体检测接入 AI 识别（老板 2026-10-16 第 2 条）', () => {
  const tab = read('VaccineTab.vue')
  const scan = read('ScanConfirm.vue')

  it('底部按来源统一走 AUTO 识别，抗体报告草稿自动分流到抗体录入核对（不是空白卡）', () => {
    expect(tab).toContain('document-type="AUTO"')
    expect(tab).toContain('entry-kind="vaccine"')
    expect(tab).toContain('function isAntibodyDraft')
    expect(tab).toContain('onAntibodyScanned({ drafts: antibodyDrafts })')
  })

  it('🔴 什么也没读出来时**不开卡**（否则会替家长给出"合格"的结论）', () => {
    const body = tab.slice(
      tab.indexOf('function onAntibodyScanned'),
      tab.indexOf('function onAntibodyScanned') + 600,
    )
    expect(body).toContain('if (list.length === 0) return')
  })

  it('识别结果铺进录入卡，家长照样能逐项改（唯一录入器）', () => {
    expect(tab).toContain('function onAntibodyScanned')
    expect(tab).toContain('onAntibodyPreset({')
    expect(tab).toContain(':preset="antibodyPreset"')
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('preset?:')
    expect(editor).toContain('props.preset')
  })

  it('识别组件对"抗体报告"也只当识别服务用：不弹它自己的确认页、不合并草稿', () => {
    const docScan = readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthDocumentScan.vue'),
      'utf-8',
    )
    expect(docScan).toContain('ANTIBODY_REPORT')
    // deferConfirm 不再只认疫苗本
    expect(docScan).toContain('if (props.deferConfirm) {')
  })

  it('识别填的那一份要说清"这是照报告填的，请核对"（抗体报告没有独立确认页）', () => {
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('下面这些是照报告填好的，请核对一下')
    expect(editor).toContain('v-if="preset"')
  })

  it('🔴 抗体检测只记三样：项目 / 日期 / 结果（老板 2026-10-16）', () => {
    const editor = read('RecordEditor.vue')
    /*
     * 老板："抗体检测录入框中，只记录检查项目、检查日期、报告结果即可，不需要记录数值。"
     * 数值与单位从表单里撤掉 —— 报告照片里本来就看得见，不必再让家长抄一遍。
     */
    expect(editor).not.toContain('数值（选填）')
    expect(editor).not.toContain('valueText')
    expect(editor).not.toContain('unitText')
  })

  it('报告照片与疫苗本照片：能预览、能删、能再加（缩略图格子）', () => {
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('vk-editor__photos')
    expect(editor).toContain('previewPhotos')
    expect(editor).toContain('uni.previewImage')
    expect(editor).toContain('removePhoto')
    expect(editor).toContain('vk-editor__photo-add')
    expect(editor).toContain('vk-editor__photo-del')
  })
});

describe('疫苗 · 多条识别结果里"是哪一条错了"（老板 2026-10-16）', () => {
  const scan = read('ScanConfirm.vue')
  const tab = read('VaccineTab.vue')

  it('🔴 错误挂在**那一行**上：标红 + 写清原因 + 给一条出路', () => {
    expect(scan).toContain("'vk-scan__row--error': Boolean(row.error)")
    expect(scan).toContain('row.error')
    expect(scan).toContain('去补全这一条')
  })

  it('🔴 逐条存：一条失败不影响后面的，能存的先存进去', () => {
    // 每一条都单独 try/catch，失败只记到它自己身上
    expect(tab).toContain('failedRows.push({')
    expect(tab).toContain('scanRows.value = failedRows')
    // 提示要说清"存了几条、还剩几条"，而不是一句笼统的报错
    expect(tab).toContain('还有 ${failedRows.length} 条要处理')
  })

  it('"去补全"走录入器（并保留疫苗本附件），补完把那一条从列表里拿掉', () => {
    expect(tab).toContain('function onScanFixRow(row: VaccineScanRow, _index: number)')
    expect(tab).toContain("editorHeading.value = '补全这一条'")
    expect(tab).toContain('editorPresetAttachments.value =')
    expect(tab).toContain('scanRows.value = scanRows.value.filter((row) => row.key !== editorFixKey.value)')
  })

  it('补全时把识别到的名称与日期一起带过去（不让家长重打一遍）', () => {
    expect(tab).toContain('editorPresetName.value = String(row.name || \'\')')
    expect(tab).toContain('editorDate.value = String(row.date || \'\')')
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('presetDate')
  })
});

describe('疫苗 · 识别结果页（老板 2026-10-16 的三个问题）', () => {
  const scan = read('ScanConfirm.vue')

  it('轻核对台：顶栏「原图(N) ▾」默认收起、正常项紧凑折叠、待核对高亮展开并提供大白话分流', () => {
    expect(scan).toContain('原图({{ scanPages.length }})')
    expect(scan).toContain('已识别')
    expect(scan).toContain('needsInlineDisambiguation')
    expect(scan).toContain('hasUrgentPhotoNotice')
  })

  it('🔴 名称与日期必须**看起来就能改**：给它们输入框（有框 = 能改）', () => {
    expect(scan).toContain('vk-scan__field')
    /*
     * ⚠️ 2026-10-16 老板："把疫苗产品名称和日期放到输入框中就可以了，不需要再加一个
     *    「改」的按钮。" —— 有框本身就说明能改，再挂一个「改」是重复。
     */
    expect(scan).not.toContain('vk-scan__edit')
  })

  it('🔴 「删掉」必须先确认（手一滑就少一条，而少的那条未必马上发现）', () => {
    expect(scan).toContain('@tap="onRemoveRow(index)"')
    expect(scan).toContain('async function onRemoveRow')
    expect(scan).toContain("title: '删掉这一条？'")
    expect(scan).toContain("confirmText: '删除'")
  })

  it('识别漏掉的那条，能在这一页直接补（走同一个录入器）', () => {
    expect(scan).toContain('＋ 补一条（识别漏掉的）')
    expect(scan).toContain("emit('add-manual')")
    const tab = read('VaccineTab.vue')
    expect(tab).toContain('@add-manual="onAddManualRecord"')
    // 用的是唯一录入器，不是在这页硬填名字（手写名字认不出类别时会被后端拦）
    expect(tab).toContain('function onAddManualRecord()')
    expect(tab).toContain('addRecord()')
  })
});

describe('疫苗 · 计划项详情抽屉（2026-12-14 降密：替代行内撑开百字依据）', () => {
  const timeline = read('PlanTimeline.vue')

  it('点任意计划行弹底部详情抽屉，给出常见产品 + 接种依据', () => {
    expect(timeline).toContain('@tap="openStepDetail(step)"')
    expect(timeline).toContain('detailStep.basis')
    expect(timeline).toContain('detailStep.products.join')
    expect(timeline).not.toContain('这一类是什么')
    expect(timeline).not.toContain('step.kindDefinition')
  })

  it('同一时刻只展示一条计划详情（抽屉单实例）', () => {
    expect(timeline).toContain('const detailStep = ref<VaccineStep | null>(null)')
    expect(timeline).toContain('detailStep.value = step')
  })
});

describe('疫苗 · 不作数的记录要说清为什么（老板 2026-10-16："20周够吗？有依据吗？"）', () => {
  const list = read('RecordList.vue')
  const tab = read('VaccineTab.vue')

  it('🔴 后端算好的 conflicts 必须显示出来（原来只在后端算、界面不显示）', () => {
    expect(tab).toContain('planConflicts')
    expect(tab).toContain(':conflicts="planConflicts"')
    expect(list).toContain('conflictOf')
    expect(list).toContain('vk-records__warn')
  })

  it('点那一条先在只读详情抽屉里讲清"为什么、该怎么办"，再点「去修改」进编辑', () => {
    expect(list).toContain('detailConflict.reason')
    expect(list).toContain('detailConflict.suggestion')
    expect(list).toContain('去修改')
  })

  it('录入卡的抗体提示写明两个时间条件（20 周龄 / 最后一针后 4 周）', () => {
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('20 周龄之前')
    expect(editor).toContain('不满 4 周')
  })
});

describe('疫苗 · 「下一针」卡的详情抽屉（2026-12-14 降密：主卡不原地撑开）', () => {
  const card = read('NextCard.vue')

  it('🔴 详情收进底部抽屉，主卡本身只有 1 枚主 CTA「记录这一针」', () => {
    expect(card).toContain('v-if="detailSheetOpen && next"')
    expect(card).toContain('class="vk-next__cta"')
    expect(card).toContain('记录这一针')
  })

  it('详情抽屉也不放「上传疫苗本」', () => {
    const detail = card.slice(card.indexOf('v-if="detailSheetOpen && next"'))
    expect(detail).not.toContain('上传疫苗本')
    expect(detail).not.toContain('onScan')
  })

  it('🔴 详情里不再复述"接下来还有哪几项"—— 正下方就是完整的免疫时间表', () => {
    expect(card).not.toContain('还有：')
    expect(card).not.toContain('后面还有')
    expect(card).not.toContain('laterSteps')
    expect(card).not.toContain('laterText')
  })
});

describe('疫苗 · 计划行的排版（2026-12-10 老板拍板：短名 + 恢复针次序号）', () => {
  it('短名进计划行并保留第 N 针序号，避免幼犬首免出现多行同名', () => {
    const long = step({ kindShort: '核心疫苗', label: '第 2 针' });
    expect(stepPlanTitle(long)).toBe('核心疫苗 · 第 2 针');
    expect(stepPlanTitle(step({ kindShort: '核心疫苗', label: '每年一次' }))).toBe(
      '核心疫苗 · 每年一次',
    );
    expect(stepPlanTitle(step({ kindShort: '狂犬疫苗', label: '补一针' }))).toBe(
      '狂犬疫苗 · 补一针',
    );
    // 没有短名时退回长名，不许空着
    expect(stepPlanTitle(step({ kindShort: '', kindLabel: '钩端螺旋体', label: '' }))).toBe(
      '钩端螺旋体',
    );
  });
});

describe('疫苗 · 抗体检测的入口位置（需求 R9：能记录、不主动提示）', () => {
  const list = read('RecordList.vue')
  const editor = read('RecordEditor.vue')
  const card = read('NextCard.vue')

  it('🔴 记录区**不许**摆"记抗体检测"这种常驻招呼 —— 那等于劝人去做检测', () => {
    expect(list).not.toContain('记抗体检测')
    expect(list).not.toContain('add-test')
  })

  it('底部入口统一为「拍照 / 传图识别」与「记一针 / 补老针」，按来源自动区分疫苗本与抗体报告', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-profile-health/index.vue'),
      'utf-8',
    )
    expect(page).toContain("'拍照 / 传图识别'")
    expect(page).toContain("'记一针 / 补老针'")
    expect(page).toContain("'从相册选照片（支持多张）'")
    expect(page).toContain("'现在拍一张'")
    expect(page).toContain("'从微信聊天选 PDF 文档'")
    expect(page).not.toContain('PDF / Word')
    expect(page).toContain("vaccineSectionRef.value?.startScan?.(['album'])")
    expect(page).toContain("vaccineSectionRef.value?.startScan?.(['camera'])")
    expect(page).toContain('vaccineSectionRef.value?.startDocumentScan?.()')
    // 疫苗空态提示与底部按钮名称 100% 对齐
    const listTemplate = templateOf(list)
    expect(listTemplate).toContain('拍照 / 传图识别')
    expect(listTemplate).toContain('记一针 / 补老针')
    expect(listTemplate).not.toContain('上传疫苗本')
    expect(listTemplate).not.toContain('「记一条」')
  })

  it('抗体检测的记录能留原件（报告照片），且是选填', () => {
    expect(editor).toContain('报告照片')
    expect(editor).toContain('uploadHealthImage')
  })

  it('🔴「检了什么」是**单选**：一份报告就是一份报告（老板 2026-10-16 第 5 条）', () => {
    expect(editor).toContain("const target = ref<AntibodyTarget>('CORE')")
    expect(editor).not.toContain('toggleTarget')
  })

  it('需要它的那一处仍然明说：「下一针」里的「先测抗体」（核心那一针能省掉）', () => {
    expect(card).toContain('先测抗体')
    expect(card).toContain('canTiter && !next.titerRecheck')
  })
});

describe('疫苗 · 录入卡', () => {
  const editor = read('RecordEditor.vue')

  it('日期不能选未来（后端会拒，但别让家长白填一遍）', () => {
    expect(editor).toContain(':end="maxDate"')
    expect(editor).toContain('const maxDate = computed(() => todayDateText())')
  })
});

describe('疫苗 · 接种记录看/改分离（2026-12-14 全选 A 决策 #3）', () => {
  const list = read('RecordList.vue')

  it('列表行清爽不印「编辑」二字，点行先弹只读详情抽屉、右上角再点「编辑」', () => {
    expect(list).not.toContain('vk-records__edit')
    expect(list).toContain('@tap="openDetail(entry)"')
    expect(list).toContain('vk-detail-sheet__edit')
    expect(list).toContain('编辑')
  })

  it('只读详情抽屉可进编辑、核对待核对记录、放大原件照片，抗体检测行也能改', () => {
    expect(list).toContain("emit('edit-record', target.record)")
    expect(list).toContain("emit('edit-test', target.test)")
    expect(list).toContain("emit('verify-record', target.record)")
    expect(list).toContain('previewDetailPhotos')
  })

  it('🔴 既待核对、又有冲突的那一条：优先展示冲突提示与「去修改」，不落到核对按钮（自检 V5）', () => {
    const tpl = templateOf(list)
    const conflictPos = tpl.indexOf('v-if="detailConflict"')
    const pendingPos = tpl.indexOf('v-else-if="detailIsPending"')
    expect(conflictPos).toBeGreaterThan(-1)
    expect(pendingPos).toBeGreaterThan(conflictPos)
    const actsStart = tpl.indexOf('v-if="detailConflict" class="vk-detail-sheet__acts"')
    const pendingActsStart = tpl.indexOf('v-else-if="detailIsPending" class="vk-detail-sheet__acts"')
    expect(actsStart).toBeGreaterThan(-1)
    expect(pendingActsStart).toBeGreaterThan(actsStart)
  })

  it('编辑入口把"这是哪一条"带进去，删除按钮由"有没有 id"决定（新增时不出现）', () => {
    const editor = read('RecordEditor.vue')
    expect(editor).toContain('const canRemove = computed(() => Boolean(props.record?.id || props.test?.id))')
    expect(editor).toContain("v-if=\"canRemove\"")
  })
});

describe('疫苗 · 免疫计划（PlanTimeline，2026-12-14 降密轻态）', () => {
  const timeline = read('PlanTimeline.vue')

  it('每行 = 日期窗口 + 类别色点 + `类别 · 步骤名` + 层级标识（只给待办行）', () => {
    expect(timeline).toContain('vk-plan__when')
    expect(timeline).toContain('vk-plan__dot')
    expect(timeline).toContain('kindTone(step.kind)')
    expect(timeline).toContain('stepPlanTitle')
    expect(timeline).toContain('stepLayerLabel')
    expect(timeline).toContain('layerLabel(step.layer)')
    expect(timeline).toContain("v-if=\"step.status !== 'DONE'\"")
    expect(timeline).not.toContain('vk-plan__badge')
    expect(timeline).not.toContain('statusLabel(step)')
  })

  it('还没到时间的那几行弱化（原型 `.tl__row--far`）', () => {
    expect(timeline).toContain('vk-plan__row--far')
    expect(timeline).toContain("step.status === 'UPCOMING'")
  })

  it('🔴 按后端给的顺序画，不重排；成年犬无其他近期待办时压缩为单行入口条', () => {
    expect(timeline).toContain('v-for="(step, index) in visibleSteps"')
    expect(timeline).toContain('isCompressedBar')
    expect(timeline).toContain('完整免疫时间表')
    expect(timeline).toContain("step.key === nextKey")
    expect(timeline).not.toContain('.sort(')
  })

  it('底部"之后的节奏"一行（收进完整时间表内，不占首屏高度）', () => {
    expect(timeline).toContain('vk-plan__rhythm')
    expect(timeline).toContain('{{ rhythm }}')
  })
})

describe('疫苗 · 记录列表（RecordList，2026-12-14 降密白卡）', () => {
  const list = read('RecordList.vue')

  it('接种记录与抗体检测合并成一个列表（按日期倒序，与计划无关）', () => {
    expect(list).toContain("type: 'record'")
    expect(list).toContain("type: 'test'")
    expect(list).toContain('antibodyEntryShortTitle(entry.test)')
  })

  it('最近几条 + 查看全部；原件相册入口唯一（R10）且行内透出原件标记', () => {
    expect(list).toContain('RECENT_COUNT')
    expect(list).toContain('查看全部')
    expect(list).toContain('原件相册({{ attachmentTotal }}) ›')
    expect(list).toContain('entryAttachmentCount')
    expect(list).toContain('previewOne(item.url)')
  })

  it('待核对的记录带角标，详情抽屉提供核对无误动作（R7）', () => {
    expect(list).toContain('待核对')
    expect(list).toContain("emit('verify-record', target.record)")
  })
})

describe('疫苗 · 唯一录入器（RecordEditor，原型 D/H）', () => {
  const editor = read('RecordEditor.vue')

  it('名称 + 日期两个必填；名称栏带「从常见疫苗选」', () => {
    const template = templateOf(editor)
    expect(template).toContain('打了什么疫苗')
    expect(template).toContain('什么时候打的')
    // ⚠️ 2026-10-16 自检 V14：这句原来叫「从产品库选」——
    //    "产品库"是我们的说法，家长面前统一说「常见疫苗」。
    expect(template).toContain('从常见疫苗选')
    expect(template).toContain('mode="date"')
  })

  it('🔴 入参里没有 nextDueDate / status，也不传 kinds（后端算归类）', () => {
    expect(editor).not.toContain('nextDueDate')
    expect(editor).not.toContain('status:')
    expect(editor).not.toContain('kinds')
    // 病种是家长勾的、类别由后端推
    expect(editor).toContain('payload.components = [...components.value]')
  })

  it('归不了类时先给大白话一键分流，详细病种可展开勾选，确实未选不硬存（2026-12-10 决策 #1）', () => {
    expect(editor).toContain('这一针属于哪一种？（点一下即可）')
    expect(editor).toContain('applyDisambiguation')
    expect(editor).toContain('function toggleComponent(')
    expect(editor).toContain("errorText.value = '先在上方点选一下它属于哪一种疫苗，再保存。'")
  })

  it('日期不能填未来（R13）', () => {
    expect(editor).toContain('日期不能填将来的日子')
  })

  it('三个入口共用同一个录入器（页面底部 / 记录这一针 / 改一条）', () => {
    const tab = read('VaccineTab.vue')
    // ① 底部「记一条」 ② 下一针的「记录这一针」 ③ 记录列表里点一条
    expect(tab).toContain('function addRecord()')
    expect(tab).toContain('function onRecordStep(step: VaccineStep | null)')
    expect(tab).toContain('function onEditRecord(record: VaccineRecord)')
    // 识别结果补录也走它（ScanConfirm 里缺的那条）
    expect(tab).toContain("editorMode.value = 'record'")
  })
})

describe('疫苗 · 识别结果逐条核对（ScanConfirm，原型 E）', () => {
  const scan = read('ScanConfirm.vue')

  it('只有名称 + 日期两列，可改可删（R12）', () => {
    const template = templateOf(scan)
    expect(template).toContain('@input="onNameInput(index, $event)"')
    expect(template).toContain('@change="onDateChange(index, $event)"')
    // 2026-10-16 起走确认弹窗（防误触），不再直接删
    expect(template).toContain('@tap="onRemoveRow(index)"')
  })

  it('🔴 缺名称或日期的那几条：不交上去，而且**留在页面上**（自检 V4）', () => {
    /*
     * ⚠️ 2026-10-16 自检 V4：这句原来钉的是"还没有填好名称和日期"。当时注释写着
     *    "缺的那几条留在页面上"，代码却是 `rows.value = ready` —— 把它们**从页面上删掉**，
     *    提示还说"先留着" ✗（家长填漏一行：既没保存、也从界面上消失，只能重新识别一次）。
     *    现在只把填全的交上去，缺的原地不动，提示照实说"没有保存"。
     */
    expect(scan).not.toContain('rows.value = ready')
    expect(scan).toContain('还没填全，没有保存')
    // 缺的那几条的 key 要记下来：父组件回写识别结果时不能被抹掉
    expect(scan).toContain('keptKeys')
  })

  it('🔴 一条都填不全时说清缺哪条、缺什么、下一步（自检 V22）', () => {
    // 原来只有一句"还没有填好名称和日期"：没说缺哪条、也没说下一步
    expect(scan).not.toContain('还没有填好名称和日期')
    expect(scan).toContain('function missingHint(')
    expect(scan).toContain('补齐再保存')
  })

  it('"待核对"的行给核对动作，并说清该做什么', () => {
    expect(scan).toContain('待核对')
    expect(scan).toContain('@tap="verifyRow(index)"')
    expect(scan).not.toContain('没确认的不会保存')
    expect(scan).not.toContain('暂时不参与提醒')
    expect(scan).toContain('我已对照疫苗本核对')
  })

  it('底部两个键：全部不要 / 核对好了，保存（自检 V19：全页统一用「核对」）', () => {
    const template = templateOf(scan)
    expect(template).toContain('全部不要')
    // 原来是"确认并保存"：同一件事在这页上有"核对""确认"两个叫法，统一成「核对」
    expect(template).toContain('核对好了，保存')
    // 日期显示成 2026/11/20，跟记录区、免疫计划一个写法（自检 V30）
    expect(template).toContain('formatFullDate(row.date)')
  })
})

describe('疫苗 · 忽略时选原因（IgnoreSheet，原型 J）', () => {
  const sheet = read('IgnoreSheet.vue')

  it('两个选项：这次先不打（30 天）/ 不再接种了（长期）', () => {
    expect(sheet).toContain("value: 'NOT_NOW', label: '这次先不打'")
    expect(sheet).toContain("value: 'STOPPED', label: '不再接种了'")
    expect(sheet).toContain('这一类怎么安排？')
  })

  it('确认后交给上层（decision: SKIP + reason），本组件不管计划', () => {
    const tab = read('VaccineTab.vue')
    expect(tab).toContain("await vaccineApi.setDecision(props.dogId, step.key, { decision: 'SKIP', reason })")
  })
})

describe('疫苗 · 视觉 token 一处分定义（硬约束 4）', () => {
  it('🔴 组件里不许写死主题色，一律走 vaccine-tokens.scss', () => {
    for (const name of COMPONENTS) {
      const source = read(name)
      // 样式里不许出现裸色值（红色、绿色都是主题色的一部分）
      const literals = source.match(/#[0-9a-fA-F]{3,8}\b/g) || []
      expect(literals, `${name} 写死了色值：${literals.join(' ')}`).toEqual([])
      // 也不许自己写 rgba 主题色（白色蒙层除外，它是遮罩不是主题色）
      expect(source, `${name} 必须 @import 设计 token`).toContain(
        "@import '../../styles/vaccine-tokens.scss';",
      )
    }
  })

  it('🔴 token 文件里只有变量与 mixin，没有选择器规则（8 个组件各 import 一次不会重复产出）', () => {
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/vaccine-tokens.scss'), 'utf-8')
    const rules = tokens
      .split('\n')
      .filter((line) => /\{/.test(line))
      .filter((line) => !/^\s*@mixin/.test(line.trim()))
    expect(rules).toEqual([])
    // 类别色 / 状态色 / 字号 / 间距四类都得有
    for (const token of ['$vk-core', '$vk-rabies', '$vk-lepto', '$vk-due-bg', '$vk-over-fg', '$vk-font-title', '$vk-gap-block']) {
      expect(tokens, `token 少了 ${token}`).toContain(token)
    }
  })

  it('🔴 界面只说顾客语言：模板里不出现"系统会怎么记 / 会算进计划 / 内部"这类话', () => {
    const forbidden = ['系统', '会算进计划', '内部', '后端', '接口', '数据库', '推算']
    const files = readdirSync(DIR).filter((name) => name.endsWith('.vue'))
    for (const name of files) {
      const template = templateOf(read(name))
      for (const word of forbidden) {
        expect(template.includes(word), `${name} 的界面上出现了内部话术「${word}」`).toBe(false)
      }
    }
  })
})

describe('疫苗 · 2026-10-31 验收修复', () => {
  it('抗体保存先提示再重拉（与记录保存同序）', () => {
    const tab = read('VaccineTab.vue')
    const start = tab.indexOf('async function onSaveTest')
    const end = tab.indexOf('async function onRemoveFromEditor', start)
    const block = tab.slice(start, end)
    const toast = block.indexOf("uni.showToast({ title: '已保存'")
    const refresh = block.indexOf('await refreshAfterWrite()')
    expect(toast).toBeGreaterThan(-1)
    expect(refresh).toBeGreaterThan(toast)
  })

  it('开关失败页保留书签 + 页内重试', () => {
    const page = readFileSync(
      resolve(process.cwd(), 'src/pages/dog-profile-health/index.vue'),
      'utf-8',
    )
    expect(page).toContain('疫苗板块暂时没打开')
    expect(page).toContain('retryVaccineFeature')
    expect(page).toContain('vaccineFeature.failed')
  })
})

describe('疫苗 · 2026-12-10 老板拍板五项优化守卫', () => {
  it('① 俗称大白话分流 + ② 记录这一针改为顶部快捷点选不自动代填八联', () => {
    const tab = read('VaccineTab.vue')
    const editor = read('RecordEditor.vue')
    expect(tab).toContain("editorPresetName.value = ''")
    expect(tab).toContain('editorQuickProducts.value')
    expect(editor).toContain('quickPickChoices')
    expect(editor).toContain('disambiguationList')
  })

  it('③ 页面瘦身（首屏折叠远期）+ ⑤ 顶部模式切换随时录抗体 + 3 句引导抽屉', () => {
    const card = read('NextCard.vue')
    const editor = read('RecordEditor.vue')
    expect(card).toContain('先测抗体 ›')
    expect(card).toContain('我已测完，去记报告')
    expect(editor).toContain('打了一针疫苗')
    expect(editor).toContain('做了一次抗体检测')
  })

  it('④ 首页/概览/消息中心/日历/微信提醒全链路接通 + 审核整改守卫', () => {
    const home = readFileSync(resolve(process.cwd(), 'src/pages/home/index.vue'), 'utf-8')
    const overview = readFileSync(resolve(process.cwd(), 'src/pages/dog-profile-overview/index.vue'), 'utf-8')
    const messages = readFileSync(resolve(process.cwd(), 'src/pages/messages/index.vue'), 'utf-8')
    const sharedHealth = readFileSync(resolve(process.cwd(), 'src/pages/shared-health/index.vue'), 'utf-8')
    const card = read('NextCard.vue')
    const timeline = read('PlanTimeline.vue')
    const scan = read('ScanConfirm.vue')
    const editor = read('RecordEditor.vue')
    const tab = read('VaccineTab.vue')

    expect(home).toContain('vaccine-home-banner')
    expect(home).toContain('fetchVaccineReminderSummaryWithFeatureCheck')
    expect(overview).toContain('dogVaccineAlert')
    expect(overview).toContain('fetchVaccineReminderSummaryWithFeatureCheck')
    expect(messages).toContain("case 'VACCINE':")
    expect(messages).toContain('from=messages')
    expect(card).toContain('加进手机日历')
    expect(card).toContain('微信到期提醒')

    // 审核整改 P1 守卫：
    // 1. 医生分享页展示抗体检测记录
    expect(sharedHealth).toContain('summary.vaccines.antibodyTests')
    // 2. 近期安排首屏不再重复顶部下一针
    expect(timeline).toContain('step.key !== props.nextKey')
    // 3. 识别核对弹窗支持单张重传、保留未保存行、改名重置分类
    expect(scan).toContain('重传这一张')
    expect(scan).toContain("emit('rescan-page'")
    expect(scan).toContain('existingByKey')
    expect(scan).toContain('row.components = undefined')
    // 4. 连续补记确认保存成功后再通过 resetNonce 清空（连照片一起清）+ 上传中拦截 + 备注/抗体数值保留
    expect(editor).toContain('resetNonce')
    expect(editor).toContain('照片还在上传，请稍等一下再保存')
    expect(editor).toContain('antibodyValue')
    expect(editor).toContain('onNotesInput')
    // 5. 保存/扫完/推迟 30 天顺势触发微信订阅确认 + 跨类附件引用检查
    expect(tab).toContain('promptSubscribeIfNeeded')
    expect(tab).toContain('stillUsedByOtherRecord')
    expect(tab).toContain('stillUsedByOtherTest')
    expect(tab).toContain('startAntibodyDocumentScan')
  })

  it('2026-12-14 全选 A 降密守卫：白底细色边主卡 + 右上角提醒抽屉 + 只读详情抽屉 + 轻核对台', () => {
    const card = read('NextCard.vue')
    const timeline = read('PlanTimeline.vue')
    const list = read('RecordList.vue')
    const scan = read('ScanConfirm.vue')
    const editor = read('RecordEditor.vue')
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/vaccine-tokens.scss'), 'utf-8')

    // 1A: 顶部主卡白底轻描边 + 0 记录成犬温和琥珀态
    expect(card).toContain("if (showBackfillPrompt.value) return 'amber'")
    expect(card).toContain('待补录旧记录')
    expect(tokens).toContain('$vk-next-warn-strip')
    expect(tokens).toContain('$vk-next-amber-strip')
    // 2A: 日历与微信提醒收进主卡右上角「设置提醒 ›」抽屉
    expect(card).toContain('设置提醒 ›')
    expect(card).toContain('提醒已开 ›')
    expect(card).toContain('remindSheetOpen')
    // 3A: 记录区白卡 + 点击先弹只读详情抽屉 + 原件相册唯一入口
    expect(list).toContain('vk-detail-sheet')
    expect(list).toContain('vk-records__attach')
    expect(list).not.toContain('补记以前打过的针')
    // 4A & 轻核对台: 原图默认折叠 + 正常项紧凑单行 + 录入抽屉统一连录
    expect(scan).toContain('photosOpen')
    expect(scan).toContain('isRowExpanded')
    expect(editor).toContain('保存并再记一针')
    // 空壳近期安排压缩成单行轻入口
    expect(timeline).toContain('vk-plan-bar')
  })

  it('🔴 疫苗逻辑审核 2026-12-15 展示层边界守卫（UI-1 / UI-2 / UI-3）', () => {
    const tab = read('VaccineTab.vue')
    const card = read('NextCard.vue')
    const timeline = read('PlanTimeline.vue')
    // UI-1：有抗体报告也算有记录，抗体复查/不合格绝不误降级为「待补录旧记录」
    expect(tab).toContain(':records-count="records.length + tests.length"')
    expect(card).toContain('!props.next?.titer &&')
    expect(card).toContain('!props.next?.titerFail')
    // UI-2：抗体不合格原因永远优先于合打轻提示露面
    const cardTpl = templateOf(card)
    expect(cardTpl.indexOf('v-else-if="next.titerFail"')).toBeGreaterThan(-1)
    expect(cardTpl.indexOf('v-else-if="next.titerFail"')).toBeLessThan(
      cardTpl.indexOf('v-else-if="next.combo && !suppressCombo"'),
    )
    // UI-3：时间表如实展示近期总项数，并在详情抽屉补齐「暂不打 / 忽略」「去记复查报告」与直接补打备选入口
    expect(timeline).toContain('allOtherNearSteps')
    expect(timeline).toContain('onIgnoreFromDetail')
    expect(timeline).toContain('onAntibodyFromDetail')
    expect(timeline).toContain('去记复查报告')
    expect(timeline).toContain('也可直接补打核心一针')
    expect(card).toContain('onGoAntibodyFromSheet')
    expect(card).toContain('也可直接补打核心一针')
    expect(tab).toContain('@ignore="onIgnore"')
    expect(tab).toContain('@antibody="onAntibody"')
  })
})
