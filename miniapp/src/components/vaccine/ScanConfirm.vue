<template>
  <!-- ══ 识别结果逐条核对 · 底部专注抽屉（2026-12-10 升级）════════════════════
       1. 顶部回显已上传的疫苗本照片缩略图（点图放大对照，不再盲核）
       2. 回显猫本提醒、动物名不一致提醒与日期潦草提示（不再被 deferConfirm 吞掉）
       3. 行内直接提供大白话一键分类与常见苗点选（不再保存失败再跳出重填） -->
  <view v-if="rows.length > 0" class="vk-scan-mask">
    <view class="vk-scan-sheet">
      <view class="vk-scan__head">
        <text class="vk-scan__title">核对识别结果</text>
        <text class="vk-scan__count">{{ rows.length }} 条</text>
      </view>

      <scroll-view class="vk-scan__scroll" scroll-y>
        <!-- 已拍照片缩略图条：随时点图放大核对疫苗本，识别失败/模糊页支持单张重传 -->
        <view v-if="scanPages.length > 0" class="vk-scan__photos-wrap">
          <text class="vk-scan__photos-label">上传的疫苗本（点图放大对照）</text>
          <scroll-view class="vk-scan__photos" scroll-x>
            <view class="vk-scan__photos-row">
              <view
                v-for="(page, pIdx) in scanPages"
                :key="`${page.path || page.index}-${pIdx}`"
                class="vk-scan__photo-card"
                :class="{
                  'vk-scan__photo-card--fail': page.status === 'empty' || page.status === 'error',
                }"
              >
                <view class="vk-scan__photo-box" @tap="previewUploaded(pIdx)">
                  <image
                    v-if="page.path"
                    class="vk-scan__photo"
                    :src="page.path"
                    mode="aspectFill"
                  />
                  <view v-else class="vk-scan__photo vk-scan__photo--doc">
                    <text class="vk-scan__photo-doc-icon">📄</text>
                  </view>
                  <text
                    class="vk-scan__photo-badge"
                    :class="{
                      'vk-scan__photo-badge--ok': page.status === 'ok',
                      'vk-scan__photo-badge--fail': page.status === 'empty' || page.status === 'error',
                    }"
                  >{{ page.status === 'ok' ? '✓' : page.status === 'empty' ? '✗' : '！' }}</text>
                </view>
                <text class="vk-scan__photo-status">
                  {{ page.status === 'ok' ? (page.label || `第${page.index}页`) : page.status === 'empty' ? '没读到字' : '识别失败' }}
                </text>
                <text
                  v-if="page.canRescan && (page.status === 'empty' || page.status === 'error')"
                  class="vk-scan__photo-retry"
                  @tap.stop="onRescanPage(page.index - 1)"
                >重传这一张</text>
              </view>
            </view>
          </scroll-view>
        </view>

        <!-- 异常提示：猫本 / 宠物名不一致 / 扫描警告 -->
        <view v-if="scanMeta?.catBookNotice" class="vk-scan__alert">
          <text class="vk-scan__alert-text">
            看起来像是猫的疫苗本（如妙三多等），请确认是否传错了本子。
          </text>
        </view>
        <view v-if="scanMeta?.patientNameMismatch" class="vk-scan__alert">
          <text class="vk-scan__alert-text">{{ scanMeta.patientNameMismatch }}</text>
        </view>
        <view v-if="scanWarnings.length > 0" class="vk-scan__alert">
          <text class="vk-scan__alert-text">{{ scanWarnings.join('；') }}</text>
        </view>

        <text class="vk-scan__hint">请逐条核对名称与日期，点输入框可直接修改。</text>
        <text v-if="hasCareRow" class="vk-scan__hint">
          带「待核对」的条目请对着本子看一眼：狂犬疫苗必须核对，俗称或不常见的名字点一下大白话选项即可直接保存。
        </text>

        <view
          v-for="(row, index) in rows"
          :key="row.key"
          class="vk-scan__row"
          :class="{
            'vk-scan__row--care': isCare(row),
            'vk-scan__row--error': row.error,
          }"
        >
          <view class="vk-scan__line">
            <view class="vk-scan__field">
              <input
                class="vk-scan__name"
                :value="row.name"
                placeholder="疫苗名称"
                placeholder-class="vk-scan__ph"
                @input="onNameInput(index, $event)"
              />
            </view>
            <text v-if="isCare(row)" class="vk-scan__badge">待核对</text>
            <text class="vk-scan__del" @tap="onRemoveRow(index)">删掉</text>
          </view>

          <picker mode="date" :value="row.date" @change="onDateChange(index, $event)">
            <view class="vk-scan__field vk-scan__field--date">
              <text
                class="vk-scan__date"
                :class="{ 'vk-scan__date--empty': !row.date }"
              >{{ formatFullDate(row.date) || '点这里选日期' }}</text>
            </view>
          </picker>

          <!-- 识别草稿备注（如手写日期潦草 / 只有月份） -->
          <text v-if="row.notes" class="vk-scan__note">提示：{{ row.notes }}</text>

          <!-- 名字在目录里认不出时，直接在行内提供大白话一键分流（免跳出报错） -->
          <view v-if="needsInlineDisambiguation(row)" class="vk-scan__inline-pick">
            <text class="vk-scan__inline-label">点一下它属于哪一种，保存更省心：</text>
            <view class="vk-scan__inline-chips">
              <text
                v-for="preset in disambiguationList"
                :key="preset.id"
                class="vk-scan__inline-chip"
                :class="{ 'vk-scan__inline-chip--on': isRowPresetActive(row, preset.components) }"
                @tap="applyRowPreset(index, preset.components)"
              >{{ preset.title }}</text>
            </view>
          </view>

          <template v-if="isCare(row)">
            <text class="vk-scan__why">{{ row.reason }}</text>
            <view class="vk-scan__acts">
              <text class="vk-scan__act" @tap="verifyRow(index)">我已对照疫苗本核对</text>
            </view>
          </template>

          <view v-if="row.error" class="vk-scan__error">
            <text class="vk-scan__error-text">{{ row.error }}</text>
            <view class="vk-scan__acts">
              <text class="vk-scan__act vk-scan__act--fix" @tap="onFixRow(index)">去补全这一条</text>
            </view>
          </view>
        </view>

        <view class="vk-scan__add" @tap="onAddManual">
          <text class="vk-scan__add-text">＋ 补一条（识别漏掉的）</text>
        </view>
      </scroll-view>

      <view class="vk-scan__footer">
        <text class="vk-scan__btn vk-scan__btn--ghost" @tap="onDiscard">全部不要</text>
        <text
          class="vk-scan__btn vk-scan__btn--primary"
          :class="{ 'vk-scan__btn--disabled': saving }"
          @tap="onSave"
        >{{ saving ? '正在保存…' : '核对好了，保存' }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  VaccineCatalogProduct,
  VaccineDisambiguationPreset,
  VaccineScanMeta,
  VaccineScanRow,
} from '../../domain/vaccine/types'
import {
  VACCINE_DISAMBIGUATION_FALLBACK,
  findCatalogProduct,
  isRabiesName,
  scanRowReview,
} from '../../domain/vaccine/catalog'
import { formatFullDate } from '../../domain/vaccine/status'
import { todayDateText } from '../../utils/date'

const props = withDefaults(defineProps<{
  drafts: VaccineScanRow[]
  products?: VaccineCatalogProduct[]
  disambiguationPresets?: VaccineDisambiguationPreset[]
  scanMeta?: VaccineScanMeta | null
  saving?: boolean
}>(), {
  products: () => [],
  disambiguationPresets: () => [],
  scanMeta: null,
  saving: false,
})

const hasCareRow = computed(() => (props.drafts || []).some((row) => isCare(row)))

const disambiguationList = computed(() =>
  props.disambiguationPresets && props.disambiguationPresets.length > 0
    ? props.disambiguationPresets
    : VACCINE_DISAMBIGUATION_FALLBACK,
)

interface ScanPageThumb {
  index: number
  path: string
  status: 'ok' | 'empty' | 'error'
  label: string
  canRescan: boolean
}

const scanPages = computed<ScanPageThumb[]>(() => {
  const outcomes = props.scanMeta?.pageOutcomes || []
  if (outcomes.length > 0) {
    return outcomes.map((p, idx) => ({
      index: Number(p.index || idx + 1),
      path: String(p.path || ''),
      status: p.status === 'empty' || p.status === 'error' ? p.status : 'ok',
      label: String(p.label || ''),
      canRescan: Boolean(p.path),
    }))
  }
  const fromRows = new Set<string>()
  for (const row of rows.value) {
    for (const url of row.attachments || []) {
      if (url) fromRows.add(url)
    }
  }
  return [...fromRows].map((url, idx) => ({
    index: idx + 1,
    path: url,
    status: 'ok' as const,
    label: `第${idx + 1}页`,
    canRescan: false,
  }))
})

const photoUrls = computed(() =>
  scanPages.value.map((p) => p.path).filter(Boolean),
)

const scanWarnings = computed(() =>
  (props.scanMeta?.warnings || []).filter(Boolean),
)

const emit = defineEmits<{
  (event: 'save', rows: VaccineScanRow[], kept?: VaccineScanRow[]): void
  (event: 'discard'): void
  (event: 'add-manual'): void
  (event: 'fix-row', row: VaccineScanRow, index: number): void
  (event: 'rescan-page', pageIndex: number): void
}>()

const rows = ref<VaccineScanRow[]>([])
const keptKeys = ref<string[]>([])

/**
 * 同步父组件草稿列表时保留当前页面上「尚未保存的其他行」的手工编辑
 * （防止点第 1 行「去补全这一条」保存删掉第 1 行后，把第 2 行刚改好的名称/日期抹回旧值）。
 */
watch(
  () => props.drafts,
  (next) => {
    const existingByKey = new Map(rows.value.map((row) => [row.key, row]))
    const kept = rows.value.filter((row) => keptKeys.value.indexOf(row.key) >= 0)
    const keptOnPage = kept.map((row) => row.key)
    const incoming = (next || [])
      .filter((row) => keptOnPage.indexOf(row.key) < 0)
      .map((row) => {
        const prev = existingByKey.get(row.key)
        if (!prev) return { ...row }
        return {
          ...prev,
          error: row.error,
          attachments: row.attachments ?? prev.attachments,
        }
      })
    rows.value = [...incoming, ...kept.map((row) => ({ ...row }))]
  },
  { immediate: true, deep: true },
)

function isCare(row: VaccineScanRow): boolean {
  return Boolean(row.needsReview) && !row.verified
}

function needsInlineDisambiguation(row: VaccineScanRow): boolean {
  const name = String(row.name || '').trim()
  if (!name) return false
  if (isRabiesName(name, props.products || [])) return false
  return !findCatalogProduct(props.products || [], name)
}

function isRowPresetActive(row: VaccineScanRow, list: string[]): boolean {
  const cur = row.components || []
  if (cur.length !== list.length) return false
  return list.every((c) => cur.includes(c))
}

function applyRowPreset(index: number, components: string[]) {
  const row = rows.value[index]
  if (!row) return
  row.components = [...components]
  row.verified = true
  row.error = ''
}

function previewUploaded(index: number) {
  const target = scanPages.value[index]?.path
  const urls = photoUrls.value
  if (urls.length === 0) return
  uni.previewImage({ urls, current: target || urls[0] })
}

function onRescanPage(pageIndex: number) {
  if (props.saving || pageIndex < 0) return
  emit('rescan-page', pageIndex)
}

function onNameInput(index: number, event: any) {
  const row = rows.value[index]
  if (!row) return
  const nextName = String(event?.detail?.value || '')
  if (nextName === row.name) return
  row.name = nextName
  // 改了疫苗名称后，清空此前手动点选的大白话成分并重新判定是否需要核对，避免张冠李戴
  row.components = undefined
  row.verified = false
  row.error = ''
  const review = scanRowReview(
    { name: row.name, date: row.date },
    props.products || [],
    todayDateText(),
  )
  row.needsReview = review.needsReview
  row.reason = review.reason
}

function onDateChange(index: number, event: any) {
  const row = rows.value[index]
  if (!row) return
  row.date = String(event?.detail?.value || '')
}

function verifyRow(index: number) {
  const row = rows.value[index]
  if (!row) return
  row.verified = true
}

function removeRow(index: number) {
  rows.value.splice(index, 1)
}

async function onRemoveRow(index: number) {
  const row = rows.value[index]
  const name = String(row?.name || '').trim()
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删掉这一条？',
      content: name ? `「${name}」不会保存。` : '这一条不会保存。',
      confirmText: '删除',
      cancelText: '先留着',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return
  removeRow(index)
}

function onFixRow(index: number) {
  const row = rows.value[index]
  if (row) emit('fix-row', row, index)
}

function onAddManual() {
  emit('add-manual')
}

function onDiscard() {
  emit('discard')
}

function missingOf(row: VaccineScanRow): string {
  const hasName = Boolean(String(row.name || '').trim())
  const hasDate = Boolean(String(row.date || '').trim())
  if (hasName && hasDate) return ''
  if (!hasName && !hasDate) return '名称和日期'
  return hasName ? '接种日期' : '疫苗名称'
}

function rowRef(row: VaccineScanRow): string {
  const name = String(row.name || '').trim()
  if (name) return `「${name}」`
  const at = rows.value.indexOf(row)
  return at >= 0 ? `第 ${at + 1} 条` : '有一条'
}

function missingHint(list: VaccineScanRow[]): string {
  if (list.length === 1) return `${rowRef(list[0])}还缺${missingOf(list[0])}，补齐再保存`
  const kinds = list.map((row) => missingOf(row))
  const same = kinds.every((kind) => kind === kinds[0])
  return `还有 ${list.length} 条缺${same ? kinds[0] : '名称或日期'}，补齐再保存`
}

function onSave() {
  if (props.saving) return
  const ready: VaccineScanRow[] = []
  const notReady: VaccineScanRow[] = []
  for (const row of rows.value) {
    if (missingOf(row)) notReady.push(row)
    else ready.push(row)
  }

  for (const row of notReady) {
    row.error = ''
  }
  keptKeys.value = notReady.map((row) => row.key)

  if (ready.length === 0) {
    uni.showToast({ title: missingHint(notReady), icon: 'none' })
    return
  }

  if (notReady.length > 0) {
    uni.showToast({ title: `这 ${notReady.length} 条还没填全，没有保存`, icon: 'none' })
  }

  emit(
    'save',
    ready.map((row) => ({ ...row })),
    notReady.map((row) => ({ ...row })),
  )
}
</script>

<style scoped lang="scss">
@import '../../styles/vaccine-tokens.scss';

.vk-scan-mask {
  position: fixed;
  inset: 0;
  z-index: 950;
  background: $vk-drawer-mask;
  display: flex;
  align-items: flex-end;
}

.vk-scan-sheet {
  width: 100%;
  max-height: 90vh;
  background: $vk-card-bg;
  border-radius: 32rpx 32rpx 0 0;
  padding: 26rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.vk-scan__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.vk-scan__title {
  font-size: $vk-font-card-title;
  font-weight: 700;
  color: $vk-text-strong;
}

.vk-scan__count {
  margin-left: auto;
  font-size: $vk-font-sub;
  color: $vk-text-faint;
}

.vk-scan__scroll {
  max-height: 68vh;
}

.vk-scan__photos-wrap {
  margin-bottom: 14rpx;
}

.vk-scan__photos-label {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  margin-bottom: 8rpx;
}

.vk-scan__photos {
  width: 100%;
  white-space: nowrap;
}

.vk-scan__photos-row {
  display: inline-flex;
  gap: 12rpx;
  align-items: flex-start;
}

.vk-scan__photo-card {
  width: 132rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
  padding: 8rpx;
  border-radius: 16rpx;
  border: 1px solid $vk-card-border;
  background: $vk-card-bg;
  flex-shrink: 0;
}

.vk-scan__photo-card--fail {
  border-color: $vk-danger;
  background: $vk-over-bg;
}

.vk-scan__photo-box {
  position: relative;
  width: 112rpx;
  height: 112rpx;
}

.vk-scan__photo {
  width: 112rpx;
  height: 112rpx;
  border-radius: 14rpx;
  background: $vk-page-bg;
  flex-shrink: 0;
}

.vk-scan__photo--doc {
  display: flex;
  align-items: center;
  justify-content: center;
}

.vk-scan__photo-doc-icon {
  font-size: 40rpx;
}

.vk-scan__photo-badge {
  position: absolute;
  top: 6rpx;
  right: 6rpx;
  min-width: 30rpx;
  height: 30rpx;
  line-height: 30rpx;
  text-align: center;
  border-radius: 999rpx;
  font-size: 18rpx;
  font-weight: 700;
  color: $vk-white;
  background: $vk-text-faint;
}

.vk-scan__photo-badge--ok {
  background: $vk-brand;
}

.vk-scan__photo-badge--fail {
  background: $vk-danger;
}

.vk-scan__photo-status {
  width: 100%;
  text-align: center;
  font-size: 19rpx;
  color: $vk-text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vk-scan__photo-retry {
  font-size: 20rpx;
  font-weight: 700;
  color: $vk-danger;
  padding: 4rpx 10rpx;
  border-radius: 999rpx;
  background: $vk-card-bg;
  border: 1px solid $vk-danger;
}

.vk-scan__alert {
  padding: 12rpx 16rpx;
  border-radius: 16rpx;
  background: $vk-amber-bg;
  border: 1px solid $vk-amber-border;
  margin-bottom: 12rpx;
}

.vk-scan__alert-text {
  font-size: $vk-font-badge;
  color: $vk-amber-fg;
  line-height: 1.5;
}

.vk-scan__hint {
  display: block;
  font-size: $vk-font-sub;
  line-height: 1.55;
  color: $vk-text-muted;
  margin-bottom: 12rpx;
}

.vk-scan__row {
  border: 1px solid $vk-card-border;
  border-radius: 22rpx;
  padding: 18rpx;
  margin-bottom: 14rpx;
}

.vk-scan__row--care {
  border-color: $vk-care-border;
  background: $vk-care-bg;
}

.vk-scan__row--error {
  border-color: $vk-danger;
  background: $vk-over-bg;
}

.vk-scan__line {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.vk-scan__field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
  border: 1px solid $vk-field-border;
  border-radius: 14rpx;
  background: $vk-white;
  padding: 10rpx 14rpx;
}

.vk-scan__field--date {
  margin-top: 10rpx;
}

.vk-scan__name {
  flex: 1;
  min-width: 0;
  font-size: $vk-font-title;
  font-weight: 700;
  color: $vk-text;
}

.vk-scan__ph,
.vk-scan__date--empty {
  color: $vk-placeholder;
  font-weight: 400;
}

.vk-scan__badge {
  @include vk-badge($vk-check-bg, $vk-check-fg);
}

.vk-scan__del {
  font-size: $vk-font-sub;
  color: $vk-text-faint;
  padding-left: 8rpx;
}

.vk-scan__date {
  font-size: $vk-font-body;
  color: $vk-text;
}

.vk-scan__note {
  display: block;
  margin-top: 8rpx;
  font-size: $vk-font-badge;
  color: $vk-amber-fg;
  line-height: 1.45;
}

.vk-scan__inline-pick {
  margin-top: 12rpx;
  padding: 12rpx 14rpx;
  border-radius: 16rpx;
  background: $vk-page-bg;
}

.vk-scan__inline-label {
  display: block;
  font-size: $vk-font-badge;
  color: $vk-text-muted;
  margin-bottom: 8rpx;
}

.vk-scan__inline-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
}

.vk-scan__inline-chip {
  padding: 8rpx 14rpx;
  border-radius: $vk-chip-radius;
  background: $vk-white;
  border: 1px solid $vk-field-border;
  font-size: $vk-font-badge;
  color: $vk-text-body;
}

.vk-scan__inline-chip--on {
  background: $vk-due-bg;
  border-color: $vk-brand;
  color: $vk-brand;
  font-weight: 600;
}

.vk-scan__why {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-warning;
  line-height: 1.5;
  margin-top: 10rpx;
}

.vk-scan__error {
  margin-top: 8rpx;
}

.vk-scan__error-text {
  display: block;
  font-size: $vk-font-sub;
  color: $vk-danger;
  line-height: 1.5;
}

.vk-scan__acts {
  display: flex;
  margin-top: 12rpx;
}

.vk-scan__act {
  flex: 1;
  text-align: center;
  line-height: 64rpx;
  height: 64rpx;
  border-radius: 16rpx;
  border: 1px solid $vk-brand;
  color: $vk-brand;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-scan__act--fix {
  border-color: $vk-danger;
  color: $vk-danger;
}

.vk-scan__add {
  margin: 10rpx 0 4rpx;
  text-align: center;
  line-height: 70rpx;
  border: 1px dashed $vk-field-border;
  border-radius: 16rpx;
  color: $vk-brand;
  font-size: $vk-font-body;
}

.vk-scan__add-text {
  font-size: $vk-font-body;
}

.vk-scan__footer {
  display: flex;
  gap: 16rpx;
  margin-top: 16rpx;
  padding-top: 12rpx;
  border-top: 1px solid $vk-line;
}

.vk-scan__btn {
  flex: 1;
  text-align: center;
  line-height: 76rpx;
  height: 76rpx;
  border-radius: 20rpx;
  font-size: $vk-font-button;
  font-weight: 600;
}

.vk-scan__btn--ghost {
  background: $vk-ghost-bg;
  color: $vk-ghost-fg;
}

.vk-scan__btn--primary {
  background: $vk-brand;
  color: $vk-white;
}

.vk-scan__btn--disabled {
  opacity: 0.6;
}
</style>
