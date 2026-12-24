<template>
  <view class="page">
    <!-- ⚠️ 这一页**不需要登录**（老板第 6 条：医生点开链接不需要登录）。
         所以它不读本地登录态、不跳登录页，失败也只提示"链接可能已失效"。 -->

    <view v-if="isLoading" class="state">
      <text class="state__title">正在打开</text>
      <text class="state__desc">正在读取这份健康摘要，请稍候。</text>
    </view>

    <view v-else-if="isStopped" class="state">
      <text class="state__title">这份分享已停止</text>
      <text class="state__desc">
        主人已经停止了这次分享。如果你需要这些信息，请让主人重新分享一次。
      </text>
    </view>

    <view v-else-if="loadError" class="state">
      <text class="state__title">打不开这个链接</text>
      <text class="state__desc">{{ loadError }}</text>
    </view>

    <template v-else>
      <view class="hero">
        <text class="hero__eyebrow">健康摘要</text>
        <text class="hero__title">{{ snapshot.dogName || '爱犬' }}</text>
        <text v-if="snapshot.dogLine" class="hero__subtitle">{{ snapshot.dogLine }}</text>
        <text class="hero__time">生成于 {{ generatedAtText }}</text>
      </view>

      <!-- 摘要部分：只渲染主人勾选过的分区 -->
      <view v-if="hasSummary" class="block health-card">
        <view v-if="summary.allergies" class="section">
          <text class="section__title">过敏</text>
          <view v-if="summary.allergies.length === 0" class="section__empty">没有已记录的过敏原</view>
          <view v-else class="chips">
            <text v-for="item in summary.allergies" :key="item.allergen" class="chip">
              {{ item.allergen }}
            </text>
          </view>
        </view>

        <view v-if="summary.ongoingConditions" class="section">
          <text class="section__title">还没结束的问题</text>
          <view v-if="summary.ongoingConditions.length === 0" class="section__empty">没有进行中的病史</view>
          <view v-for="item in summary.ongoingConditions" :key="item.id" class="row">
            <text class="row__head">{{ item.date }} · {{ item.status }}{{ item.hospitalName ? ` · ${item.hospitalName}` : '' }}</text>
            <text class="row__title">{{ item.diagnosis }}</text>
            <text v-if="item.chiefComplaint" class="row__detail">症状：{{ item.chiefComplaint }}</text>
            <text v-if="item.vitals" class="row__detail">体征：{{ item.vitals }}</text>
            <text v-if="item.medications && item.medications.length" class="row__detail">用药：{{ item.medications.join('、') }}</text>
            <text
              v-if="item.labSummary && item.labSummary.previewText"
              class="row__detail"
              :class="{ 'row__detail--alert': item.labSummary.abnormalCount > 0 }"
            >{{ item.labSummary.abnormalCount > 0 ? '异常化验：' : '化验：' }}{{ item.labSummary.previewText }}</text>
            <text v-if="item.treatment" class="row__detail">处理：{{ item.treatment }}</text>
            <text v-if="item.followUpDate" class="row__detail">复查日期：{{ item.followUpDate }}</text>
          </view>
        </view>

        <view v-if="summary.recentVisits" class="section">
          <text class="section__title">最近就诊</text>
          <view v-if="summary.recentVisits.length === 0" class="section__empty">没有就诊记录</view>
          <view v-for="item in summary.recentVisits" :key="item.id" class="row">
            <text class="row__head">{{ item.date }}{{ item.status ? ` · ${item.status}` : '' }}{{ item.hospitalName ? ` · ${item.hospitalName}` : '' }}</text>
            <text class="row__title">{{ item.diagnosis }}</text>
            <text v-if="item.chiefComplaint" class="row__detail">症状：{{ item.chiefComplaint }}</text>
            <text v-if="item.vitals" class="row__detail">体征：{{ item.vitals }}</text>
            <text v-if="item.medications && item.medications.length" class="row__detail">用药：{{ item.medications.join('、') }}</text>
            <text
              v-if="item.labSummary && item.labSummary.previewText"
              class="row__detail"
              :class="{ 'row__detail--alert': item.labSummary.abnormalCount > 0 }"
            >{{ item.labSummary.abnormalCount > 0 ? '异常化验：' : '化验：' }}{{ item.labSummary.previewText }}</text>
            <text v-if="item.treatment" class="row__detail">处理：{{ item.treatment }}</text>
          </view>
        </view>

        <view v-if="summary.recentCheckups" class="section">
          <text class="section__title">最近体检</text>
          <view v-if="summary.recentCheckups.length === 0" class="section__empty">没有体检记录</view>
          <view v-for="item in summary.recentCheckups" :key="item.id" class="row">
            <text class="row__head">{{ item.date }}{{ item.hospitalName ? ` · ${item.hospitalName}` : '' }}</text>
            <text class="row__title">{{ item.findings || '未填写检查结论' }}</text>
            <text
              v-if="item.labSummary && item.labSummary.previewText"
              class="row__detail"
              :class="{ 'row__detail--alert': item.labSummary.abnormalCount > 0 }"
            >{{ item.labSummary.abnormalCount > 0 ? '异常化验：' : '化验：' }}{{ item.labSummary.previewText }}</text>
            <text v-if="item.recommendations" class="row__detail">建议：{{ item.recommendations }}</text>
          </view>
        </view>

        <view v-if="summary.vaccines" class="section">
          <text class="section__title">疫苗</text>
          <!-- 过敏史置顶红色警示（P1-1） -->
          <view
            v-if="summary.vaccines.allergyAlerts && summary.vaccines.allergyAlerts.length > 0"
            class="vaccine-allergy-alert"
          >
            <text class="vaccine-allergy-alert__title">重要警示 · 既往疫苗过敏史</text>
            <text
              v-for="alert in summary.vaccines.allergyAlerts"
              :key="`va-${alert.id}`"
              class="vaccine-allergy-alert__text"
            >
              {{ alert.date }} 接种「{{ alert.vaccineName }}」{{ alert.reactionTags?.length ? `出现 ${alert.reactionTags.join('、')}` : '出现严重过敏反应' }}{{ alert.notes ? `（${alert.notes}）` : '' }}
            </text>
          </view>

          <!-- 按类别汇总最新有效记录，永不截断（P1-1） -->
          <view v-if="summary.vaccines.latestByCategory" class="vaccine-summary-grid">
            <view v-if="summary.vaccines.latestByCategory.core" class="vaccine-cat-row vaccine-cat-row--core">
              <text class="vaccine-cat-row__title">核心疫苗（犬瘟、细小、腺病毒）</text>
              <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.core.date }} · {{ summary.vaccines.latestByCategory.core.name }}</text>
            </view>
            <view v-if="summary.vaccines.latestByCategory.rabies" class="vaccine-cat-row vaccine-cat-row--rabies">
              <text class="vaccine-cat-row__title">狂犬疫苗</text>
              <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.rabies.date }} · {{ summary.vaccines.latestByCategory.rabies.name }}</text>
            </view>
            <view v-if="summary.vaccines.latestByCategory.lepto" class="vaccine-cat-row vaccine-cat-row--lepto">
              <text class="vaccine-cat-row__title">钩端螺旋体</text>
              <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.lepto.date }} · {{ summary.vaccines.latestByCategory.lepto.name }}</text>
            </view>
            <view v-if="summary.vaccines.latestByCategory.coreTiter" class="vaccine-cat-row vaccine-cat-row--titer">
              <text class="vaccine-cat-row__title">最近核心抗体（{{ summary.vaccines.latestByCategory.coreTiter.date }}）</text>
              <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.coreTiter.resultLabel }}{{ formatAntigenDetails(summary.vaccines.latestByCategory.coreTiter.antigenDetails) }}</text>
            </view>
          </view>

          <view
            v-if="summary.vaccines.latest.length === 0 && (!summary.vaccines.antibodyTests || summary.vaccines.antibodyTests.length === 0)"
            class="section__empty"
          >没有疫苗记录</view>
          <view
            v-for="item in summary.vaccines.latest"
            :key="item.id"
            class="row"
            :class="{ 'row--danger': item.reactionLevel === 'SEVERE' }"
          >
            <text class="row__head">
              {{ item.date }}{{ item.productVerified === false ? ' · 待核对' : '' }}{{ item.reactionLevel === 'SEVERE' ? ' · 严重过敏' : item.reactionLevel === 'MILD' ? ' · 轻微反应' : '' }}
            </text>
            <text class="row__title">{{ item.name }}</text>
            <text v-if="item.componentLabels && item.componentLabels.length" class="row__detail">
              防护：{{ item.componentLabels.join('、') }}
            </text>
            <text v-if="item.notes" class="row__detail">备注：{{ item.notes }}</text>
          </view>
          <view
            v-for="test in summary.vaccines.antibodyTests || []"
            :key="`ab-${test.id}`"
            class="row"
          >
            <text class="row__head">{{ test.date }} · 抗体检测</text>
            <text class="row__title">{{ test.targetsLabel }}：{{ test.resultLabel }}</text>
            <text v-if="formatAntigenDetails(test.antigenDetails)" class="row__detail">
              分项明细{{ formatAntigenDetails(test.antigenDetails) }}
            </text>
            <text v-else-if="test.valueText" class="row__detail">检测数值：{{ test.valueText }}</text>
          </view>
        </view>

        <view v-if="summary.weight" class="section">
          <text class="section__title">体重</text>
          <view class="weight">
            <text class="weight__value">{{ summary.weight.current }} kg</text>
            <text v-if="summary.weight.recentChangeKg !== null && summary.weight.recentChangeKg !== undefined" class="weight__change">
              较上次 {{ summary.weight.recentChangeKg > 0 ? '+' : '' }}{{ summary.weight.recentChangeKg }} kg
            </text>
          </view>
        </view>

        <view v-if="summary.diet" class="section">
          <text class="section__title">饮食偏好</text>
          <text v-if="summary.diet.preferredFoods" class="row__detail">爱吃：{{ summary.diet.preferredFoods }}</text>
          <text v-if="summary.diet.pickyFoods" class="row__detail">不吃：{{ summary.diet.pickyFoods }}</text>
          <text
            v-if="!summary.diet.preferredFoods && !summary.diet.pickyFoods"
            class="section__empty"
          >没有填写饮食偏好</text>
        </view>

        <view v-if="summary.medicalHistory" class="section">
          <text class="section__title">档案里的病史描述</text>
          <text class="row__detail">{{ summary.medicalHistory }}</text>
        </view>
      </view>

      <!-- 报告原件：走令牌校验的转发地址，停止分享后一起失效 -->
      <view v-if="attachments.length > 0" class="block health-card">
        <text class="block__title">报告原件（{{ attachments.length }}）</text>
        <view class="files">
          <view
            v-for="(item, index) in attachments"
            :key="`${item.name}-${index}`"
            class="file"
            @tap="previewAttachment(index)"
          >
            <text class="file__label">{{ item.label }}</text>
            <text class="file__name">{{ item.name }}</text>
            <text class="file__action">查看</text>
          </view>
        </view>
      </view>

      <view class="footer">
        <text class="footer__text">{{ snapshot.note || '本摘要仅供参考，不构成诊断。' }}</text>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { getBaseUrl } from '../../utils/config'

/**
 * 分享出去的只读页（2026-10-01，第三期）。
 *
 * ⚠️ **不需要登录**（老板第 6 条）：医生不是我们的用户。
 *    安全性靠令牌本身 —— 32 位随机十六进制 + 内容在生成时已定稿，
 *    主人一按"停止分享"这里立刻变成"已停止"。
 *
 * 这一页不走 dogApi：dogApi 的拦截器会在 401 时把用户往登录页带，
 * 而医生根本没有账号，那样只会转圈。
 */
interface SharedAttachment {
  label: string
  name: string
  url: string
  fileType?: 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx' | 'image'
}

const token = ref('')
const isLoading = ref(true)
const isStopped = ref(false)
const loadError = ref('')
const snapshot = ref<Record<string, any>>({})
const attachments = ref<SharedAttachment[]>([])

const summary = computed<Record<string, any>>(() => snapshot.value.summary || {})
const hasSummary = computed(() => Object.keys(summary.value).length > 0)

const generatedAtText = computed(() => {
  const value = String(snapshot.value.generatedAt || '')
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})

onLoad((options: any) => {
  const value = Array.isArray(options?.token) ? options.token[0] : options?.token
  token.value = typeof value === 'string' ? value : ''
  uni.setNavigationBarTitle({ title: '健康摘要' })
  void load()
})

async function load() {
  if (!token.value) {
    loadError.value = '链接不完整，请让主人重新分享一次。'
    isLoading.value = false
    return
  }

  isLoading.value = true
  loadError.value = ''

  try {
    const url = `${getBaseUrl().replace(/\/+$/, '')}/shared-health/${encodeURIComponent(token.value)}`
    const response = await new Promise<any>((resolve, reject) => {
      uni.request({
        url,
        method: 'GET',
        // 不建登录态：这是给医生的公开页
        header: { 'Content-Type': 'application/json' },
        success: resolve,
        fail: reject,
      })
    })

    if (response?.statusCode === 410) {
      isStopped.value = true
      return
    }

    const body = response?.data
    if (response?.statusCode !== 200 || !body || body.code !== 0 || !body.data) {
      throw new Error(body?.message || '链接可能已失效')
    }

    snapshot.value = body.data
    attachments.value = Array.isArray(body.data.attachments)
      ? body.data.attachments
      : []
    uni.setNavigationBarTitle({
      title: body.data.dogName ? `${body.data.dogName} · 健康摘要` : '健康摘要',
    })
  } catch (error: any) {
    loadError.value = error?.message || '链接可能已失效'
  } finally {
    isLoading.value = false
  }
}

function formatAntigenDetails(details: Record<string, { result?: string; value?: string }> | null | undefined): string {
  if (!details || typeof details !== 'object') return ''
  const parts: string[] = []
  for (const [key, label] of [
    ['cdv', '犬瘟'],
    ['cpv', '细小'],
    ['cav', '腺病毒'],
  ] as const) {
    const entry = details[key]
    if (!entry || (!entry.value && !entry.result)) continue
    const res = entry.result === 'PASS' ? '合格' : entry.result === 'FAIL' ? '不合格' : ''
    parts.push(`${label}${res ? `（${res}）` : ''}${entry.value ? ` ${entry.value}` : ''}`)
  }
  return parts.length > 0 ? `：${parts.join(' · ')}` : ''
}

async function previewAttachment(index: number) {
  const item = attachments.value[index]
  if (!item) {
    return
  }

  const buildFullUrl = (att: any) =>
    `${getBaseUrl().replace(/\/+$/, '')}${String(att.url || '').replace(/^\/api\/v1/, '')}`
  const url = buildFullUrl(item)
  const cleanName = String(item.name || '').split('?')[0].split('#')[0].toLowerCase()
  const rawType = String(item.fileType || '').toLowerCase()
  const docFileType = (['pdf', 'doc', 'docx', 'xls', 'xlsx'] as const).find(
    (ext) => rawType === ext || cleanName.endsWith(`.${ext}`),
  )

  if (docFileType) {
    try {
      uni.showLoading({ title: '正在打开文档...' })
      const downloadRes: any = await new Promise((resolve, reject) => {
        uni.downloadFile({
          url,
          success: resolve,
          fail: reject,
        })
      })
      if (downloadRes?.statusCode !== 200 || !downloadRes?.tempFilePath) {
        throw new Error('文档下载失败')
      }
      await new Promise((resolve, reject) => {
        uni.openDocument({
          filePath: downloadRes.tempFilePath,
          fileType: docFileType,
          showMenu: true,
          success: resolve,
          fail: reject,
        })
      })
    } catch (error: any) {
      uni.showToast({ title: error?.message || '文档打开失败，请稍后重试', icon: 'none' })
    } finally {
      uni.hideLoading()
    }
    return
  }

  const imageUrls = attachments.value
    .filter((att) => {
      const t = String(att?.fileType || '').toLowerCase()
      const n = String(att?.name || '').split('?')[0].split('#')[0].toLowerCase()
      return !['pdf', 'doc', 'docx', 'xls', 'xlsx'].some((ext) => t === ext || n.endsWith(`.${ext}`))
    })
    .map(buildFullUrl)
  uni.previewImage({
    urls: imageUrls.length > 0 ? imageUrls : [url],
    current: url,
  })
}
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';

.page {
  min-height: 100vh;
  padding: 24rpx 24rpx calc(48rpx + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, #f0f3e9 0%, #f2f4ea 100%);
}

.state {
  margin-top: 80rpx;
  padding: 48rpx 32rpx;
  text-align: center;
  background: #fbfcf7;
  border-radius: 28rpx;
  box-shadow: 0 12rpx 32rpx rgba(30, 46, 36, 0.06);
}

.state__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.state__desc {
  display: block;
  margin-top: 14rpx;
  font-size: 25rpx;
  line-height: 1.7;
  color: #6b6653;
}

.hero {
  padding: 32rpx;
  border-radius: 28rpx;
  color: #f3eddd;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  box-shadow: 0 18rpx 36rpx rgba(27, 92, 64, 0.18);
}

.hero__eyebrow {
  display: block;
  font-size: 22rpx;
  letter-spacing: 0.12em;
  color: #d8bc85;
}

.hero__title {
  display: block;
  margin-top: 14rpx;
  font-size: 40rpx;
  font-weight: 800;
}

.hero__subtitle {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: rgba(243, 237, 221, 0.72);
}

.hero__time {
  display: block;
  margin-top: 12rpx;
  font-size: 21rpx;
  color: rgba(243, 237, 221, 0.5);
}

.block {
  margin-top: 24rpx;
}

.block__title {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.section {
  margin-top: 24rpx;
}

.section:first-child {
  margin-top: 0;
}

.section__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.section__empty {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #8a968a;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 14rpx;
}

.chip {
  font-size: 26rpx;
  line-height: 1;
  padding: 14rpx 20rpx;
  border-radius: 999rpx;
  background: #fbe9e5;
  color: #a5311f;
  font-weight: 600;
}

.row {
  margin-top: 18rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #eef1e8;
}

.row__head {
  display: block;
  font-size: 23rpx;
  color: #6b6653;
}

.row__title {
  display: block;
  margin-top: 8rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
  line-height: 1.4;
}

.row__detail {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.notice {
  margin-top: 14rpx;
  padding: 16rpx 20rpx;
  border-radius: 14rpx;
  font-size: 24rpx;
  color: #8a6f3d;
  background: #f6efe0;
  border: 1rpx solid #e6d7b8;
}

.notice--danger {
  color: #a5311f;
  background: #fbe9e5;
  border-color: #f0c4ba;
}

.row__detail--alert {
  color: #b45309;
  font-weight: 600;
}

.weight {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  margin-top: 12rpx;
}

.weight__value {
  font-size: 44rpx;
  font-weight: 800;
  color: #0e6f78;
}

.weight__change {
  font-size: 24rpx;
  color: #6b6653;
}

.files {
  margin-top: 16rpx;
}

.file {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 16rpx;
  padding: 20rpx;
  border-radius: 16rpx;
  background: #f7f9f1;
  border: 1rpx solid #e3e6d4;
}

.file__label {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #26261f;
}

.file__name {
  flex-shrink: 0;
  font-size: 22rpx;
  color: #8a968a;
}

.file__action {
  flex-shrink: 0;
  font-size: 26rpx;
  color: var(--health-accent, #1e3a2f);
}

.footer {
  margin-top: 32rpx;
  padding: 0 8rpx;
}

.footer__text {
  font-size: 22rpx;
  line-height: 1.6;
  color: #8a968a;
}

.vaccine-allergy-alert {
  margin-bottom: 18rpx;
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: #fbeceb;
  border: 2rpx solid #c94a3d;
}

.vaccine-allergy-alert__title {
  display: block;
  font-size: 24rpx;
  font-weight: 800;
  color: #b4453a;
}

.vaccine-allergy-alert__text {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.5;
  color: #6f2c25;
}

.vaccine-summary-grid {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  margin-bottom: 18rpx;
}

.vaccine-cat-row {
  padding: 14rpx 18rpx;
  border-radius: 12rpx;
  border-left: 6rpx solid #0f7b49;
  background: #f5faf6;
}

.vaccine-cat-row--rabies {
  border-left-color: #9a5a2c;
  background: #faf7f3;
}

.vaccine-cat-row--lepto {
  border-left-color: #0d6e7a;
  background: #f2f8f9;
}

.vaccine-cat-row--titer {
  border-left-color: #c98a1a;
  background: #fffdf8;
}

.vaccine-cat-row__title {
  display: block;
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.vaccine-cat-row__val {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #5a6b60;
}

.row--danger {
  background: rgba(251, 236, 235, 0.55);
  border-radius: 12rpx;
  padding: 14rpx 16rpx;
}
</style>
