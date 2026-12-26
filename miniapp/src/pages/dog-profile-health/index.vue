<template>
  <page-meta :page-style="hasAnyOverlayOpen ? 'overflow: hidden;' : ''" />
  <view class="page" :class="{ 'page--locked': hasAnyOverlayOpen }">
    <!-- 顶部 3 层极简狗狗档案卡（2026-12-15 首屏瘦身定稿）：
         头像 + 名字在左，「分享给医生 ›」收进右上角，底部一行基本信息配右侧「时间线 ›」当页抽屉。 -->
    <view class="hero-card">
      <view class="hero-card__top">
        <picker
          v-if="dogs.length > 1"
          class="hero-card__identity"
          mode="selector"
          :range="dogs"
          range-key="name"
          :value="selectedDogIndex"
          @change="onDogPickerChange"
        >
          <view class="hero-card__identity-inner">
            <image class="hero-card__avatar" :src="dogAvatarSrc" mode="aspectFill" />
            <view class="hero-card__name-block">
              <view class="hero-card__name-row">
                <text class="hero-card__title">{{ form.name || '请选择狗狗' }}</text>
                <text class="hero-card__switch">切换 ▼</text>
              </view>
            </view>
          </view>
        </picker>
        <view v-else class="hero-card__identity">
          <view class="hero-card__identity-inner">
            <image class="hero-card__avatar" :src="dogAvatarSrc" mode="aspectFill" />
            <view class="hero-card__name-block">
              <text class="hero-card__title">{{ form.name || '健康档案' }}</text>
            </view>
          </view>
        </view>

        <view
          v-if="dogId"
          class="hero-card__share-btn"
          @tap="goHealthShare"
        >
          <image class="hero-card__share-icon" src="/static/health-icons/share.png" mode="aspectFit" />
          <text class="hero-card__share-text">分享</text>
        </view>
      </view>

      <view v-if="heroFactsLine || dogId" class="hero-card__foot">
        <text class="hero-card__facts-line">{{ heroFactsLine || '完善资料后将展示基本信息' }}</text>
        <view v-if="dogId" class="hero-card__timeline-btn" @tap="openTimelineDrawer">
          <text class="hero-card__timeline-text">时间线 ›</text>
        </view>
      </view>
    </view>

    <view v-if="loadError" class="state-card">
      <text class="state-card__title">加载失败</text>
      <text class="state-card__desc">{{ loadError }}</text>
      <button class="state-card__button" @tap="loadErrorRetry">重试</button>
    </view>

    <view v-else-if="isLoading && !dogId" class="state-card">
      <text class="state-card__title">正在加载狗狗档案</text>
      <text class="state-card__desc">正在获取可维护健康记录的狗狗列表，请稍候。</text>
    </view>

    <view v-else-if="hasNoDogs" class="state-card">
      <text class="state-card__title">还没有狗狗档案</text>
      <text class="state-card__desc">创建档案后，即可维护看病记录、检查报告、疫苗和体重。</text>
      <button class="state-card__button" @tap="goToDogCreate">创建狗狗档案</button>
    </view>

    <view v-else class="content">
      <view v-if="isProfileLoading" class="state-card">
        <text class="state-card__title">正在加载健康记录</text>
        <text class="state-card__desc">正在切换到所选狗狗，请稍候。</text>
      </view>

      <template v-else-if="dogId">
        <!-- 清爽统一的下划线导航 + 中性浅灰白底板（2026-12-15 定稿：保留「看病 / 体检」，去掉历史总条数，只留待办圆点） -->
        <view class="health-panel">
          <view class="health-tabs">
            <view
              v-for="tab in visibleHealthTabs"
              :key="tab.key"
              class="health-tabs__item"
              :class="{ 'health-tabs__item--active': activeHealthTab === tab.key }"
              @tap="selectHealthTab(tab.key)"
            >
              <text class="health-tabs__label">{{ tab.label }}</text>
              <view
                v-if="(tab.key === 'medical' && currentDogMedicalNeedsAttention) || (tab.key === 'vaccine' && currentDogVaccineNeedsAttention)"
                class="health-tabs__dot"
              />
            </view>
          </view>

          <view class="health-panel__body">
        <HealthRecordsSection
          v-if="isRecordTab"
          ref="recordsSectionRef"
          :dog-id="dogId"
          :dog-name="form.name"
          :visit-kind="activeVisitKind"
          :initial-visit-filter="initialVisitFilter"
          :tab-kind="activeHealthTab"
          embedded
          :active-type="activeRecordType"
          :records="activeRecordList"
          :loading="activeRecordLoading"
          :saving-record-key="savingRecordKey"
          :status-updating-id="statusUpdatingId"
          :last-save-result="lastSaveResult"
          :preferred-expanded-record-identity="preferredExpandedRecordIdentity"
          :preferred-expanded-seq="healthRecordFocusSeq"
          :follow-up-summary="followUpReminderSummary"
          @change-type="activeRecordType = $event"
          @save-record="saveHealthRecord"
          @convert-record="convertHealthRecord"
          @update-status="updateMedicalRecordStatus"
          @delete-record="deleteHealthRecord"
          @dirty-change="hasUnsavedRecordDraft = $event"
          @overlay-change="hasRecordsOverlayOpen = $event"
          @record-patched="onHealthRecordPatched"
          @refresh-reminders="refreshFollowUpReminders"
        />

        <!-- 疫苗（2026-10-15 板块整体重构）：整块交给 VaccineTab
             （下一针 → 免疫计划 → 接种记录 → 录入器/识别确认都在它里面）。
             旧的三个巨型疫苗组件已删除 ——
             模块未上线、没有灰度这回事，新旧并存只会留下两套口径。
             交互与契约见 docs/plans/2026-10-15-vaccine-module-tech-design.md

             ⚠️ 2026-10-16（B4）：挂载条件换成 `shouldMountVaccineSection(...)`
             （= 开关必须是开 + 当前书签是疫苗）。规则本身在 utils/vaccine-feature.ts，
             有单元测试钉着 —— "关掉时一个疫苗请求都不发"就是靠它保证的：
             计划 / 接种记录 / 抗体三个请求都在 VaccineTab 的挂载钩子里发，
             不挂载就一个都出不去 ✓
             书签层已经把它过滤掉了，这里是**第二道**：
             就算哪天有人从别处把当前书签设成 'vaccine'，请求也不会漏出去 ✓ -->
        <view
          v-else-if="activeHealthTab === 'vaccine' && vaccineFeature.failed"
          class="section-card"
        >
          <text class="section-card__title">疫苗板块暂时没打开</text>
          <text class="section-card__desc">刚才没连上开关服务。你的记录还在，不会丢；点下面重试。</text>
          <text class="section-card__retry" @tap="retryVaccineFeature">重试</text>
        </view>

        <template v-else-if="shouldMountVaccineSection(activeHealthTab, vaccineFeature)">
          <!-- ⚠️ v-if="dogId"：必须**拿到狗狗 id 之后**才挂载（2026-10-11 修）✗
               小程序里 props 不会随后续赋值重绑 → 板块永远不取数（老板看到"0 条"就是这个）✓ -->
          <VaccineTab
            v-if="dogId"
            ref="vaccineSectionRef"
            :dog-id="dogId"
            :dog-name="form.name"
            :reminder-template-id="vaccineReminderTemplateId"
            :initial-reminder-quota="currentDogVaccineQuota"
            @records-changed="onVaccineRecordsChanged"
            @go-checkup="selectHealthTab('checkup')"
          />
        </template>

        <WeightManagementSection
          v-else-if="activeHealthTab === 'weight'"
          ref="weightSectionRef"
          external-save
          embedded
          :show-add-entry="weightAddEntryVisible"
          :external-overlay-open="timelineDrawerVisible"
          :dog-id="dogId"
          :dog-profile="weightSectionDogProfile"
          @dirty-change="hasUnsavedSectionDraft = $event"
          @records-changed="onWeightRecordsChanged"
          @overlay-change="hasWeightOverlayOpen = $event"
          @profile-updated="onWeightProfileUpdated"
          @cancel-entry="weightAddEntryVisible = false"
        />
          </view>
        </view>
      </template>

      <!-- ⚠️ 走到这里 = 有狗、但还没选出当前这只（2026-10-10 老板截图报的）。
           原来这里写「先选择狗狗」+「创建狗狗档案」✗ —— 老板看到的是一条
           已经加载了一半的页面（顶部资料还是骨架 ✓）却被告知"先选一只狗"✗，
           像是档案丢了。真实情况只是**这只狗的资料还在读** ✓。
           所以这里改成加载态：老实话少一句，别吓人 ✓。 -->
      <view v-else class="section-card">
        <template v-if="startupStuck">
          <text class="section-card__title">网络好像不太顺</text>
          <text class="state-card__desc">狗狗档案没能读出来（等了 10 秒还没回来）。检查一下网络，再点一次试试。</text>
          <button class="state-card__button" @tap="retryStartup">重新加载</button>
        </template>
        <template v-else>
          <text class="section-card__title">正在读取狗狗档案</text>
          <text class="state-card__desc">马上就好，请稍候。</text>
        </template>
      </view>

    </view>

    <!-- 底部固定栏：任意专注抽屉打开时自动收起，绝不遮挡抽屉底部保存键 -->
    <StickyActionBar
      v-if="!hasAnyOverlayOpen"
      :primary-text="stickyPrimaryText"
      :primary-theme="stickyAddTheme"
      :primary-disabled="isSecondaryActionDisabled"
      :secondary-text="stickySecondaryText"
      :secondary-theme="stickyAddTheme"
      :secondary-disabled="isSecondaryActionDisabled"
      @primary="onStickyPrimary"
      @secondary="onStickySecondary"
    />

    <!-- 当页健康时间线抽屉（原独立 /pages/dog-health/timeline 路由继续保留给外部链接） -->
    <view
      v-if="timelineDrawerVisible"
      class="timeline-mask"
      @tap="timelineDrawerVisible = false"
      @touchmove.stop.prevent=""
    >
      <view class="timeline-sheet" @tap.stop="">
        <view class="timeline-sheet__head">
          <text class="timeline-sheet__title">{{ form.name ? `${form.name}的时间线` : '健康时间线' }}</text>
          <text class="timeline-sheet__close" @tap="timelineDrawerVisible = false">×</text>
        </view>
        <scroll-view scroll-y class="timeline-sheet__scroll">
          <view v-if="visibleTimelineEvents.length === 0" class="timeline-sheet__empty">
            <text class="timeline-sheet__empty-text">还没有健康时间线记录</text>
          </view>
          <view
            v-for="(evt, idx) in visibleTimelineEvents"
            :key="`${evt.type}-${evt.id || idx}`"
            class="timeline-item"
            @tap="onTimelineEventTap(evt)"
          >
            <view class="timeline-item__top">
              <text
                class="timeline-item__tag"
                :class="`timeline-item__tag--${evt.type || 'visit'}`"
              >{{ timelineTypeLabel(evt.type) }}</text>
              <text class="timeline-item__date">{{ evt.date || '' }}</text>
            </view>
            <text class="timeline-item__title">{{ evt.title || '健康记录' }}</text>
            <text v-if="evt.detail" class="timeline-item__detail">{{ evt.detail }}</text>
          </view>
        </scroll-view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
// ⚠️ 2026-10-11 教训：这里曾经把 `watch` 弄丢过 ✗ —— 页面里用了 watch() 却没导入，
// 于是 **setup 直接抛 ReferenceError** ✗：页面能渲染（模板还在 ✓），
// 但**所有数据都是空的** ✗、onLoad 之后的请求一个都不发 ✗、
// 连"超时兜底"也不会触发 ✗（老板看到的就是"一直停在正在读取狗狗档案"✗）。
// 所以：这个页面的导入表要和使用情况**对齐** ✓，并有测试钉着 ✓。
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import HealthRecordsSection from '../../components/dog-profile/HealthRecordsSection.vue'
import VaccineTab from '../../components/vaccine/VaccineTab.vue'
import WeightManagementSection from '../../components/dog-profile/WeightManagementSection.vue'
import StickyActionBar from '../../components/dog-profile/StickyActionBar.vue'
import { dogApi } from '../../api/dogs'
import { resolveDogAvatarSrc } from '../../utils/dog-avatar'
import { formatBirthdayDate } from '../../utils/dog-profile-overview'
import { buildHealthHeroFacts } from '../../utils/health-hero'
import { trackDogProfileEvent } from '../../utils/dog-profile-analytics'
import {
  HEALTH_RECORD_TYPES,
  type HealthRecordType,
  buildHealthVisitPayload,
  isFollowUpPendingOnDate,
  isMedicationActiveOnDate,
  mergeHealthVisitRecords,
  normalizeHealthVisitRecord,
  normalizeStructuredMedicationItems,
  buildCrudHealthRecordPayload,
  buildHealthRecordFocusIdentity,
  formatTimelineShortcutLatest,
  getMedicalStatusBadge,
  mergeHealthRecordListWithCachedAttachments,
  normalizeHealthRecordListResponse,
  normalizeSavedHealthRecordResponse,
  removeHealthRecordAttachmentCache,
  removeHealthRecordFromList,
  replaceHealthRecordInList,
  resolveDogHealthSelectionState,
  resolveHealthTabRecordType,
  shouldDiscardDogHealthProfileResponse,
  writeHealthRecordAttachmentCache,
} from '../../utils/health-records'
import { todayDateText } from '../../utils/date'
import {
  fetchFollowUpReminderSummary,
  type FollowUpReminderSummary,
} from '../../utils/followup-reminder'
import { navigateToDogCreate } from '../../utils/dog-profile-entry'
import { scrollPageToSelector } from '../../utils/page-scroll'
import {
  VACCINE_FEATURE_FAILSAFE,
  fetchVaccineFeatureFlag,
  resolveVisibleHealthTabs,
  shouldMountVaccineSection,
  type VaccineFeatureFlag,
} from '../../utils/vaccine-feature'
import {
  fetchVaccineReminderSummaryIfEnabled,
  findDogVaccineReminder,
} from '../../utils/vaccine-reminder'
import type { VaccineReminderSummaryResponse } from '../../domain/vaccine/types'

interface DogProfileSummary {
  id: string
  name: string
}

const dogId = ref('')

const dogs = ref<DogProfileSummary[]>([])
const selectedDogIndex = ref(-1)
const isLoading = ref(false)
/**
 * 页面上印一行版本号（2026-10-11，临时）。
 *
 * 老板："你是不是没有进行代码上传？我看到的页面没有发生任何变化？"
 * —— 上传是成功的 ✓（CLI 每次都回 ✔ upload ✓，而且 02:14 截图里的
 * 「正在读取狗狗档案」就是 10.10.6 才有的文案 ✓），但**微信的"体验版"要手动
 * 指到新版本** ✗、客户端还可能缓存旧包 ✗ —— 于是"到底跑的是哪一版"只能靠猜 ✗。
 * 印在页面上，一眼就能确认 ✓，定位完删 ✓。
 */
const isProfileLoading = ref(false)
/**
 * 启动**卡住了**（2026-10-11 老板报"一直停在正在读取狗狗档案"）。
 *
 * 现场证据：那一会儿服务端**一条日志都没有** ✗ —— 请求根本没发出去/没回来 ✓，
 * 而页面会**一直等** ✗（微信的请求没有我们的超时兜底 ✓）。
 * 这类"静默卡死"最近出现了三次 ✗（记录板块 ✗、加载失败 ✗、这次 ✗），
 * 所以统一加一条底线：**等超过 10 秒就明说 + 给一个重试键** ✓。
 */
const startupStuck = ref(false)
let startupWatchdog: ReturnType<typeof setTimeout> | null = null

function clearStartupWatchdog() {
  if (startupWatchdog) {
    clearTimeout(startupWatchdog)
    startupWatchdog = null
  }
}

/** 重新起表：进入健康管理页、以及顾客点「重新加载」时都调它 ✓ */
function armStartupWatchdog() {
  clearStartupWatchdog()
  startupStuck.value = false
  startupWatchdog = setTimeout(() => {
    // 10 秒还没选出狗、也不是"没有狗" → 就是卡住了 ✓
    if (!dogId.value && !hasNoDogs.value) {
      startupStuck.value = true
    }
  }, 10000)
}

async function retryStartup() {
  armStartupWatchdog()
  await loadDogs()
}
const isSaving = ref(false)
const hasNoDogs = ref(false)

// 有结果了就撤掉看门狗（成功、失败、没有狗都算"有结果" ✓）
watch([dogId, hasNoDogs], ([id, none]) => {
  if (id || none) {
    clearStartupWatchdog()
    startupStuck.value = false
  }
})
const loadError = ref('')
const latestRequestedDogId = ref('')
/**
 * 板块书签（2026-09-30，老板要求）。
 *
 * 板块原先全部平铺在页面上，一屏里挤着病史、体检、疫苗、
 * 饮食偏好、体重管理六套内容，显得杂乱。改成书签：一次只显示一个。
 *
 * 病史/体检复用 HealthRecordsSection（两类记录本来就一次全加载，
 * 切书签不需要重新请求），疫苗/饮食偏好/体重管理各自是独立板块。
 */
/**
 * 板块书签（2026-10-01 改版）。
 *
 * 病史与体检合并成「病例」：在顾客眼里这就是一件事——"带狗去看了一次医生"。
 * 分成两个板块，家长要先判断"这算病史还是体检"才能动手记，是负担。
 *
 * ★ 合并只在界面层：两条记录仍然分别存在 medical_record / checkup_record
 *   两张表里，保存时按记录自己的类型走原接口。
 */
/**
 * 板块书签（2026-10-02 老板定）。
 *
 * 两个变化：
 *   · 「就诊」与「体检」拆成两个标签（原来合并成「病历/检查」）
 *   · **删掉「饮食」标签** —— 老板：饮食偏好跟健康管理关系不大，
 *     只在定制食谱时让顾客填写（定制流程里本来就有"饮食偏好"那一步）。
 *     数据与营养师侧用法完全不变，只是不再从健康管理页编辑。
 *
 * 背景：两类的字段、材料、录入流程差别很大（就诊有症状/诊断/医嘱/用药，
 * 体检有检查结论/化验数据/医生建议）；合在一个列表里既要在卡片上打类型徽标，
 * 又要在表单里放"类型"切换 —— 老板实测时切完以为数据丢了。
 * 拆开之后：每个标签只显示本类记录、只渲染本类字段，**表单里不再需要切换**；
 * 这次就诊里传的化验单，数字也直接落在这条就诊记录里，不再另开一条体检记录。
 */
type HealthTabKey = 'medical' | 'vaccine' | 'weight'

/**
 * 健康管理的 3 个温和合并页签（看病 / 体检 | 疫苗 | 体重）。
 */
const HEALTH_TABS: { key: HealthTabKey; label: string }[] = [
  { key: 'medical', label: '看病 / 检查' },
  { key: 'vaccine', label: '疫苗' },
  { key: 'weight', label: '体重' },
]

/** 走 HealthRecordsSection 合并列表的板块 */
const RECORD_TAB_KEYS: string[] = ['medical']

type HealthEntrySource = 'home' | 'overview' | 'messages' | 'unknown'
const entrySource = ref<HealthEntrySource>('unknown')

const HEALTH_ENTRY_LABELS: Record<HealthEntrySource, string> = {
  home: '返回首页',
  overview: '返回概览',
  messages: '返回消息',
  unknown: '返回',
}

const activeHealthTab = ref<HealthTabKey>('medical')
const initialVisitFilter = ref<'all' | 'medical' | 'checkup'>('all')
const pendingDeepLinkRecordId = ref('')
const pendingInitialTab = ref<HealthTabKey | null>(null)
const HEALTH_TAB_KEYS: readonly HealthTabKey[] = ['medical', 'vaccine', 'weight']

function resolveRequestedHealthTab(rawTab: unknown): HealthTabKey | null {
  const value = String(Array.isArray(rawTab) ? rawTab[0] : rawTab || '').trim()
  if (value === 'checkup') {
    initialVisitFilter.value = 'checkup'
    return 'medical'
  }
  return HEALTH_TAB_KEYS.includes(value as HealthTabKey)
    ? (value as HealthTabKey)
    : null
}

/**
 * 疫苗板块的远程开关（2026-10-16 上线前风险控制 B4）。
 *
 * 初值就是 **关**（fail-safe）：页面第一帧渲染时还没问到后端，
 * 这时候绝不把疫苗书签摆出来 —— 万一后端答的是"关"，书签就不会闪一下再消失 ✓
 * （为什么要这个方向、两个默认值为什么相反，见 utils/vaccine-feature.ts 的文件头。）
 *
 * 问到 `enabled: true` 之后书签才出现；问不到（断网 / 500 / 超时）就一直是关：
 * 家长少一个书签，但**绝不会看到可能算错的接种建议** ✓
 */
const vaccineFeature = ref<VaccineFeatureFlag>({ ...VACCINE_FEATURE_FAILSAFE })

/** 最近一次问开关的时间（onShow 那个节流用的；先占位再发请求，避免连问两次） */
let vaccineFeatureFetchedAt = 0
/** onShow 至少隔这么久才再问一次（老板关掉开关后，顾客切走再回来就能知道） */
const VACCINE_FEATURE_REFRESH_MS = 60 * 1000

/**
 * 真正渲染出来的书签。
 *
 * 开关关掉时**只去掉「疫苗」**：其余书签一个不少、顺序不变 ✓
 * 模板里 `v-for` 用的就是它（不再直接循环 HEALTH_TABS）。
 */
const visibleHealthTabs = computed(() =>
  resolveVisibleHealthTabs(HEALTH_TABS, vaccineFeature.value),
)

/**
 * 问一次开关。**不抛错**（失败 = 按关处理，见 util），所以调用点不用 try/catch。
 *
 * 问的时机有两处：
 *   · onLoad（`force = true`）：和拉狗狗列表同时开始 ——
 *     书签栏要等档案回来才渲染，所以"开关没问到就不显示疫苗"不会拖慢首屏，
 *     也不会先亮出来再灭掉 ✓
 *   · onShow（节流 60 秒）：万一老板在顾客正用着的时候把开关关掉，
 *     顾客切走再回来就会知道（并从上一条 watch 优雅退回第一个书签）✓
 *
 * ⚠️ 每一次"问不到"都按关处理，**哪怕上一次问到的结果是开** ——
 *    断网那一刻正是最不该继续给接种建议的时候 ✓
 */
async function loadVaccineFeatureFlag(force = false) {
  const now = Date.now()
  if (!force && now - vaccineFeatureFetchedAt < VACCINE_FEATURE_REFRESH_MS) {
    return
  }
  // 先占位：onLoad 之后紧跟着的 onShow 不会再问第二遍
  vaccineFeatureFetchedAt = now

  const flag = await fetchVaccineFeatureFlag()
  vaccineFeature.value = flag

  if (pendingInitialTab.value === 'vaccine') {
    if (flag.enabled) {
      switchHealthTab('vaccine')
    }
    pendingInitialTab.value = null
  }

  if (!flag.enabled && flag.notice) {
    console.warn('[VaccineFeature] 疫苗板块已被远程关闭：', flag.notice)
  }
}

/**
 * 开关被关掉时：此刻正停在疫苗书签上 → **优雅退回第一个书签**。
 *
 * 老板的要求是"不能白屏、不能报错"，所以这里：
 *   · 直接切走（走 switchHealthTab，不走 selectHealthTab）——
 *     开关是**外部**动作，不能被"还有没保存的疫苗记录"那种确认框挡住 ✗，
 *     否则开关就关不干净；
 *   · 落点是当前可见的第一个书签（开关关掉后不可能是疫苗）→ 一定有内容可渲染 ✓
 */
watch(
  () => vaccineFeature.value.enabled,
  (enabled) => {
    // 开关首次确认开启后若首屏因默认关跳过，立刻补拉一次疫苗提醒红点
    if (enabled) {
      if (dogId.value) {
        void refreshVaccineReminderBadge()
      }
      return
    }
    // F10：请求失败时保留书签，页面里给重试；不要把它当成"被关掉"切走
    if (vaccineFeature.value.failed || activeHealthTab.value !== 'vaccine') {
      return
    }

    const fallback = visibleHealthTabs.value[0]
    switchHealthTab(fallback ? fallback.key : 'medical')

    const notice = vaccineFeature.value.notice
    if (notice) {
      // 说清"不是你的问题"：板块被我们临时关了
      uni.showToast({ title: notice, icon: 'none', duration: 2500 })
    }
  },
)

/**
 * 从哪个入口进来的。
 *
 * 首页和爱犬概览页都有健康管理入口，底部按钮不能一律写「返回概览」——
 * 从首页进来的顾客看到「返回概览」是说不通的（老板指出）。
 * 有页面栈时 navigateBack 本来就会回到入口页；这里的来源只用于
 * **按钮文案**，以及页面被 redirect 掉、栈里没有上一页时的兜底返回。
 */

/** 当前书签是否是「记录类」（就诊 / 体检）—— 这两个共用同一个组件 */
const isRecordTab = computed(() => RECORD_TAB_KEYS.includes(activeHealthTab.value))

/**
 * 交给 HealthRecordsSection 的「这条记录属于哪一类」。
 * 就诊/体检各自成标签之后，它就是标签本身。
 */
const activeVisitKind = computed<'medical' | 'checkup'>(() =>
  activeHealthTab.value === 'checkup' ? 'checkup' : 'medical',
)

/**
 * 传给 HealthRecordsSection 的板块标识。
 *
 * 就诊与体检共用同一个列表，走 `'visit'`（合并）模式，逐条按自己的章渲染。
 * （2026-10-04 起过敏已不在这个页面 —— 搬去定制食谱流程。）
 */
const activeRecordType = computed<HealthRecordType | 'visit'>(() =>
  resolveHealthTabRecordType(activeHealthTab.value),
)

/** 传给记录组件的合并列表与加载态（看病 + 体检按日期合并排序） */
const activeRecordList = computed(() => (
  mergeHealthVisitRecords(recordsByType.medical, recordsByType.checkup)
))
const activeRecordLoading = computed(() => (
  loadingByType.medical || loadingByType.checkup
))

function selectHealthTab(key: HealthTabKey) {
  if (key === activeHealthTab.value) {
    return
  }

  if (
    isHealthRecordSaving.value ||
    isSaving.value ||
    vaccineSectionRef.value?.isSaving?.()
  ) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }

  if (isRecordTab.value && recordsSectionRef.value?.isUploading?.()) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }

  const unconfirmed =
    (vaccineSectionRef.value?.unconfirmedDraftCount?.() || 0) +
    (recordsSectionRef.value?.unconfirmedDraftCount?.() || 0)
  if (unconfirmed > 0) {
    uni.showModal({
      title: '识别结果还没确认',
      content: `有 ${unconfirmed} 条识别出来的记录还没确认，现在切走就会丢掉。`,
      confirmText: '留下',
      cancelText: '切走',
      success: ({ confirm }) => {
        if (!confirm) {
          switchHealthTab(key)
        }
      },
    })
    return
  }

  if (isRecordTab.value && hasUnsavedRecordDraft.value) {
    uni.showModal({
      title: '还有记录没保存',
      content: '当前录入卡里有内容还没点「保存这条记录」，现在切走就会丢掉。',
      confirmText: '留下',
      cancelText: '切走',
      success: ({ confirm }) => {
        if (!confirm) {
          switchHealthTab(key)
        }
      },
    })
    return
  }

  const unsaveable = vaccineSectionRef.value?.countUnsaveableDrafts?.() || 0
  if (activeHealthTab.value === 'vaccine' && unsaveable > 0) {
    uni.showModal({
      title: '还有记录没保存',
      content: `有 ${unsaveable} 条疫苗记录填了还没保存，现在切走就会丢掉。`,
      confirmText: '留下',
      cancelText: '切走',
      success: ({ confirm }) => {
        if (!confirm) {
          switchHealthTab(key)
        }
      },
    })
    return
  }

  if (activeHealthTab.value === 'weight' && hasUnsavedSectionDraft.value) {
    uni.showModal({
      title: '还有体重没保存',
      content: '填好的体重或备注还没点「保存这条体重」，现在切走就会丢掉。',
      confirmText: '留下',
      cancelText: '切走',
      success: ({ confirm }) => {
        if (!confirm) {
          switchHealthTab(key)
        }
      },
    })
    return
  }

  switchHealthTab(key)
}

/** 真正切标签（上面的检查通过之后才走这里） */
function switchHealthTab(key: HealthTabKey) {
  if (isRecordTab.value && key !== activeHealthTab.value && !isHealthRecordSaving.value) {
    recordsSectionRef.value?.resetTransientState?.()
  }
  // 换标签就把"新增入口"开关复位：它只在引导选完那一刻打开
  resetAddEntryFlags()
  activeHealthTab.value = key
  // 各板块的未保存状态是各自汇报的，切换时要清掉上一个板块留下的值，
  // 否则新板块明明没改动，底部按钮却亮着
  hasUnsavedSectionDraft.value = false
  hasUnsavedRecordDraft.value = false
  if (dogId.value) {
    void loadHealthTimelineSummary(dogId.value)
  }
}


const timelineExtraCounts = reactive({
  weight: 0,
  vaccine: 0,
})
const timelineEvents = ref<Array<{ id?: string; type?: string; date?: string; title?: string; detail?: string }>>([])
const timelineDrawerVisible = ref(false)
const hasRecordsOverlayOpen = ref(false)
const hasWeightOverlayOpen = ref(false)
const hasAnyOverlayOpen = computed(() => (
  timelineDrawerVisible.value || hasRecordsOverlayOpen.value || hasWeightOverlayOpen.value
))

const recordsByType = reactive<Record<HealthRecordType, Record<string, any>[]>>({
  medical: [],
  checkup: [],
  allergy: [],
})
const loadingByType = reactive<Record<HealthRecordType, boolean>>({
  medical: false,
  checkup: false,
  allergy: false,
})
const savingRecordKey = ref('')
const statusUpdatingId = ref('')
/**
 * 最近一次保存的结果，回传给记录板块（2026-10-03 自动保存）。
 * 自动保存没有按钮可以点，失败必须落在卡片上看得见、点一下能重试 ——
 * 光靠一句两秒就消失的 toast 等于没提示。
 */
const lastSaveResult = ref<{
  key: string
  ok: boolean
  message: string
  at: number
  savedRecord?: Record<string, any>
  savedType?: HealthRecordType
} | null>(null)
const hasUnsavedRecordDraft = ref(false)
const healthRecordFocusSeq = ref(0)
const healthRecordFocusIdentity = reactive<Record<HealthRecordType, string>>({
  medical: '',
  checkup: '',
  allergy: '',
})

/**
 * 「病例」合并页上一次真正保存/删除的是哪一类记录（就诊还是体检）。
 *
 * 合并页本身没有单一类型，但"保存完要把刚存的那条展开"这件事必须知道类型，
 * 否则展开标识取不到值、保存后列表不会定位到那条记录。
 */
const lastVisitRecordType = ref<HealthRecordType>('medical')

/** 传给记录组件的"优先展开标识"：合并页取上一次动过的那一类 */
const preferredExpandedRecordIdentity = computed(() => {
  const type = activeRecordType.value
  return healthRecordFocusIdentity[type === 'visit' ? lastVisitRecordType.value : type]
})
/**
 * 饮食偏好（喜欢吃的 / 不爱吃的）上一次保存的值。
 *
 * 两个字段一起记：上次只存了"不爱吃"，于是「喜欢吃的食材」改完
 * 会被判定成"没有未保存修改"，顾客一点返回就白填。
 */
/**
 * 档案里"已保存的"饮食偏好原值。
 *
 * 2026-10-02 起本页不再编辑饮食偏好（标签已下线），但这两个值仍随档案一起
 * 读取/复位：定制食谱那边还在写、营养师侧与分析还在读，页面只是不再改它。
 */
const savedDietPreferences = reactive({
  preferredFoods: '',
  pickyFoods: '',
})
const isHealthRecordSaving = computed(() => Boolean(savingRecordKey.value))
const isSecondaryActionDisabled = computed(() =>
  isLoading.value || isSaving.value || isHealthRecordSaving.value,
)
const selectedDog = computed(() => (
  selectedDogIndex.value >= 0 ? dogs.value[selectedDogIndex.value] || null : null
))

// 体重管理区块需要的档案信息
const weightSectionDogProfile = computed(() => ({
  dogName: form.name || '',
  currentWeightKg: form.currentWeightKg
    ? Number(form.currentWeightKg)
    : null,
  bcsScore: form.bcsScore ? Number(form.bcsScore) : null,
  bcsScoreConfirmed: Boolean(form.bcsScoreConfirmed),
  bcsScoreMap: Array.isArray(form.bcsScoreMap) ? form.bcsScoreMap : null,
  lifeStageOverride: form.lifeStageOverride || 'NONE',
}))
/**
 * Banner 里的头像。
 *
 * 用与爱犬概览页同一个解析函数：没上传头像时给统一的默认头像，
 * 不在这里各写一份兜底逻辑。
 */
const dogAvatarSrc = computed(() => resolveDogAvatarSrc(form.avatarUrl))

/**
 * Banner 右侧的基本信息（年龄 / 性别 / 品种 / 体重）。
 *
 * 缺哪项不显示哪项 —— 规则在 utils/health-hero.ts 里，有单元测试。
 */
const heroFacts = computed(() => buildHealthHeroFacts(form))
const heroFactsLine = computed(() =>
  heroFacts.value.map((f) => f.value).filter(Boolean).join(' · '),
)

const visibleTimelineEvents = computed(() =>
  timelineEvents.value.filter((evt) => {
    if (evt?.type === 'vaccine' && !vaccineFeature.value.enabled) return false
    return true
  }),
)

const currentDogMedicalNeedsAttention = computed(() => {
  const today = todayDateText()
  for (const r of recordsByType.medical) {
    if (isFollowUpPendingOnDate(r?.followUpDate, today, 'medical', r?.status)) {
      return true
    }
    const medItems = normalizeStructuredMedicationItems(
      r?.medicationItems,
      r?.medications,
      r?.visitDate ? String(r.visitDate).slice(0, 10) : undefined,
    )
    if (
      medItems.some((m) =>
        isMedicationActiveOnDate(m, today, String(r?.visitDate || '').slice(0, 10), r?.status),
      )
    ) {
      return true
    }
  }
  for (const r of recordsByType.checkup) {
    if (isFollowUpPendingOnDate(r?.followUpDate, today, 'checkup')) {
      return true
    }
  }
  return false
})

const form = reactive<Record<string, any>>({
  id: '',
  name: '',
  avatarUrl: '',
  breedId: '',
  breedName: '',
  customBreedName: '',
  birthday: '',
  gender: 'MALE',
  isNeutered: false,
  currentWeightKg: '',
  bcsScore: 5,
  bcsScoreConfirmed: false,
  bcsScoreMap: null,
  activityLevel: 'LOW',
  lifeStageOverride: 'NONE',
  sizeClassOverride: null,
  mealsPerDay: '2',
  treatInputMode: 'ESTIMATE_LEVEL',
  treatLevel: 'LOW',
  manualTreatKcal: '',
  preferredFoods: '',
  pickyFoods: '',
})

onLoad((options: any) => {
  const value = Array.isArray(options?.dogId) ? options.dogId[0] : options?.dogId
  const from = Array.isArray(options?.from) ? options.from[0] : options?.from
  const recId = Array.isArray(options?.recordId) ? options.recordId[0] : options?.recordId
  const filterParam = Array.isArray(options?.filter) ? options.filter[0] : options?.filter
  if (typeof recId === 'string' && recId.trim()) {
    pendingDeepLinkRecordId.value = recId.trim()
  }
  if (filterParam === 'medical' || filterParam === 'checkup' || filterParam === 'all') {
    initialVisitFilter.value = filterParam
  }
  const requestedTab = resolveRequestedHealthTab(options?.tab)
  if (requestedTab === 'vaccine') {
    pendingInitialTab.value = 'vaccine'
  } else if (requestedTab) {
    activeHealthTab.value = requestedTab
  }
  // 记住从哪进来的：底部按钮的文案与"兜底返回"都要跟着变（老板要求）
  entrySource.value =
    from === 'home' || from === 'overview' || from === 'messages'
      ? from
      : 'unknown'
  /*
   * ⚠️ 看门狗必须挂在这里（2026-10-11 补）。
   * 上一版把它写在 onMounted 里 ✗ —— 而这个**页面**用的是 uni-app 的
   * onLoad / onShow（`onMounted` 那次替换没命中，我也没断言 ✗），
   * 结果看门狗**从来没起过表** ✗：页面卡死时既不报错、也不超时 ✓
   * （老板截图里一直停在"正在读取狗狗档案"就是这个 ✗）。
   */
  armStartupWatchdog()
  void loadDogs(typeof value === 'string' ? value : '')

  /*
   * 疫苗开关（2026-10-16 B4）：和狗狗列表**同时**开始问，不等它 ——
   * 书签栏要等档案回来才渲染，所以这两件事互不拖累 ✓
   * （未登录也要能问：这个接口是公开只读的。）
   */
  void loadVaccineFeatureFlag(true)
})

/**
 * 从建档页返回时本页不会重新挂载：原先 onLoad 只跑一次，
 * 「还没有狗狗档案」的空态会一直留着，用户看不到刚建好的狗。
 */
onShow(() => {
  /**
   * 开关再过一遍（2026-10-16 B4）：老板可能刚刚把疫苗板块关掉。
   * 它自己带 60 秒节流（onLoad 刚问过就不会再问一遍），所以放在最前面不影响下面那段。
   */
  void loadVaccineFeatureFlag()

  /**
   * ⚠️ 2026-10-16 修（E6 端到端跑出来的 bug）：
   *
   * 现象：带 `?dogId=测48` 进这个页面，显示的却是**列表第 1 只狗**。
   *
   * 根因：uni-app 的生命周期是 `onLoad` → `onShow`，两者**紧挨着**执行 ——
   * `onLoad` 里 `loadDogs('测48')` 的请求**还在飞**（列表此时还是空的），
   * 紧接着 `onShow` 看到"列表是空的"就又发了一次**不带 dogId** 的请求 ✗，
   * 后到的那次按"没有偏好"把选中项定到第 0 只，把带 dogId 的那次顶掉 ✗。
   * （E6 实测：给取列表接口打计数补丁，1 毫秒内被调了两次 ✓）
   *
   * 修法：**正在拉的时候别插一脚** —— 让带偏好那次自己跑完。
   * 这一条也顺带保住了原本的用途：从建档页返回时列表是空的，仍然会重拉 ✓
   */
  if (isLoading.value) return

  const pendingTabRaw = uni.getStorageSync('dog_profile_health_pending_tab')
  if (pendingTabRaw) {
    uni.removeStorageSync('dog_profile_health_pending_tab')
    const nextTab = resolveRequestedHealthTab(pendingTabRaw)
    if (nextTab === 'vaccine' && !vaccineFeature.value.enabled) {
      pendingInitialTab.value = 'vaccine'
    } else if (nextTab) {
      switchHealthTab(nextTab)
    }
  }

  const pendingRecRaw = uni.getStorageSync('dog_profile_health_pending_record_id')
  if (pendingRecRaw) {
    uni.removeStorageSync('dog_profile_health_pending_record_id')
    pendingDeepLinkRecordId.value = String(pendingRecRaw).trim()
    tryConsumeDeepLinkRecordFocus()
  }

  if (!dogs.value.length) {
    armStartupWatchdog()
    void loadDogs()
  }

  /*
   * F9：从建档页返回时，生日可能刚填上；疫苗板块不会重新挂载，
   * 这里主动重拉一次计划与记录（没有生日时也能把新记录刷出来）。
   */
  if (dogId.value && activeHealthTab.value === 'vaccine') {
    vaccineSectionRef.value?.reload?.()
  }

  if (dogId.value && activeHealthTab.value === 'weight') {
    weightSectionRef.value?.reload?.()
  }

  if (dogId.value) {
    void loadHealthTimelineSummary(dogId.value)
  }
})

function syncPageLeaveGuard() {
  const api = uni as any
  if (
    hasUnsavedRecordDraft.value ||
    (activeHealthTab.value === 'weight' && hasUnsavedSectionDraft.value)
  ) {
    api.enableAlertBeforeUnload?.({
      message: '当前有未保存的记录，现在离开就会丢掉',
    })
    return
  }
  const unconfirmed =
    (vaccineSectionRef.value?.unconfirmedDraftCount?.() || 0) +
    (recordsSectionRef.value?.unconfirmedDraftCount?.() || 0)
  if (unconfirmed === 0) {
    api.disableAlertBeforeUnload?.()
  }
}

watch(
  [hasUnsavedRecordDraft, hasUnsavedSectionDraft, activeHealthTab],
  () => {
    syncPageLeaveGuard()
  },
)

// 离开页面清掉看门狗、离开拦截，并回收未落库的临时上传附件
onUnload(() => {
  clearStartupWatchdog()
  if (!isHealthRecordSaving.value) {
    recordsSectionRef.value?.resetTransientState?.()
  }
  ;(uni as any).disableAlertBeforeUnload?.()
})

async function loadDogs(preferredDogId = '') {
  isLoading.value = true
  hasNoDogs.value = false
  loadError.value = ''

  try {
    uni.showLoading({ title: '加载中...' })
    const res: any = await dogApi.list()
    if (res.code !== 0 || !Array.isArray(res.data)) {
      throw new Error(res.message || '加载狗狗列表失败')
    }

    dogs.value = res.data
    const selection = resolveDogHealthSelectionState(dogs.value, preferredDogId)

    if (selection.hasNoDogs) {
      dogId.value = ''
      selectedDogIndex.value = -1
      latestRequestedDogId.value = ''
      resetHealthForm()
      hasNoDogs.value = true
      return
    }

    /*
     * ⚠️ 这一步单独包一层（2026-10-11 老板报的现场）：
     * 生产日志里 `GET /dogs` **成功 200** ✓，但紧随其后的"读某只狗档案"请求
     * **从来没发** ✗ —— 说明断在这一步 ✓。以前它出错会和"列表请求失败"
     * 混成一个笼统的提示 ✗，现在分开说清 ✓，并且**立刻让页面说人话** ✓
     * （不再让顾客对着"正在读取"发呆 ✗）。
     */
    try {
      await selectDogByIndex(selection.selectedIndex)
    } catch (selectionError: any) {
      loadError.value = `选中狗狗时出错：${
        String(selectionError?.message || selectionError).slice(0, 120)
      }`
      startupStuck.value = true
      throw selectionError
    }
  } catch (error: any) {
    if (preferredDogId) {
      latestRequestedDogId.value = preferredDogId
      selectedDogIndex.value = -1
      resetHealthForm()
      await Promise.all([
        loadDogProfile(preferredDogId),
        loadAllHealthRecordLists(preferredDogId),
      ])
      return
    }

    loadError.value = error?.message || '加载狗狗列表失败，请稍后重试。'
  } finally {
    isLoading.value = false
    uni.hideLoading()
  }
}

function onDogPickerChange(event: any) {
  const index = Number(event?.detail?.value)
  if (!Number.isInteger(index)) {
    return
  }

  if (
    isSaving.value ||
    isProfileLoading.value ||
    isHealthRecordSaving.value ||
    vaccineSectionRef.value?.isSaving?.() ||
    recordsSectionRef.value?.isUploading?.()
  ) {
    if (recordsSectionRef.value?.isUploading?.()) {
      uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    }
    selectedDogIndex.value = getCurrentDogIndex()
    return
  }

  // 多狗切换前统一拦截所有未保存或未确认的草稿（病历/体检、体重、疫苗识别/录入）
  const hasUnsavedVaccineDraft =
    (vaccineSectionRef.value?.unconfirmedDraftCount?.() || 0) > 0 ||
    (vaccineSectionRef.value?.countUnsaveableDrafts?.() || 0) > 0
  const hasUnconfirmedRecordScan =
    (recordsSectionRef.value?.unconfirmedDraftCount?.() || 0) > 0
  if (
    hasUnsavedRecordDraft.value ||
    hasUnconfirmedRecordScan ||
    (activeHealthTab.value === 'weight' && hasUnsavedSectionDraft.value) ||
    hasUnsavedVaccineDraft
  ) {
    confirmSwitchDogWithUnsavedChanges(index)
    return
  }

  void selectDogByIndex(index)
}

async function selectDogByIndex(index: number) {
  const nextDog = dogs.value[index]
  if (!nextDog?.id) {
    return
  }

  const requestedDogId = nextDog.id
  selectedDogIndex.value = index
  dogId.value = ''
  latestRequestedDogId.value = requestedDogId
  isProfileLoading.value = true
  recordsSectionRef.value?.resetTransientState?.()
  resetHealthForm()
  healthRecordFocusIdentity.medical = ''
  healthRecordFocusIdentity.checkup = ''
  healthRecordFocusIdentity.allergy = ''
  void trackDogProfileEvent('dog_profile_step_viewed', {
    mode: 'edit',
    dogId: requestedDogId,
    moduleName: 'health',
  })
  await Promise.all([
    loadDogProfile(requestedDogId),
    loadAllHealthRecordLists(requestedDogId),
  ])
}

function loadErrorRetry() {
  if (dogId.value) {
    const requestedDogId = dogId.value
    void Promise.all([
      loadDogProfile(requestedDogId),
      loadAllHealthRecordLists(requestedDogId),
    ])
    return
  }

  void loadDogs()
}

function getCurrentDogIndex() {
  const index = dogs.value.findIndex(dog => dog.id === dogId.value)
  return index >= 0 ? index : selectedDogIndex.value
}

function confirmSwitchDogWithUnsavedChanges(index: number) {
  uni.showModal({
    title: '切换狗狗？',
    content: '当前页面有未保存的修改，切换后会放弃本次修改。',
    confirmText: '继续切换',
    cancelText: '继续编辑',
    success: (res) => {
      if (res.confirm) {
        void selectDogByIndex(index)
        return
      }

      selectedDogIndex.value = getCurrentDogIndex()
    },
    fail: () => {
      selectedDogIndex.value = getCurrentDogIndex()
    },
  })
}

function resetHealthForm() {
  form.id = ''
  form.name = ''
  form.avatarUrl = ''
  form.breedId = ''
  form.breedName = ''
  form.customBreedName = ''
  form.birthday = ''
  form.gender = 'MALE'
  form.isNeutered = false
  form.currentWeightKg = ''
  form.bcsScore = 5
  form.activityLevel = 'LOW'
  form.lifeStageOverride = 'NONE'
  form.sizeClassOverride = null
  form.mealsPerDay = '2'
  form.treatInputMode = 'ESTIMATE_LEVEL'
  form.treatLevel = 'LOW'
  form.manualTreatKcal = ''
  form.preferredFoods = ''
  form.pickyFoods = ''
  savedDietPreferences.preferredFoods = ''
  savedDietPreferences.pickyFoods = ''
  savingRecordKey.value = ''
  hasUnsavedRecordDraft.value = false
  hasUnsavedSectionDraft.value = false
  timelineExtraCounts.weight = 0
  timelineExtraCounts.vaccine = 0
  timelineEvents.value = []
  statusUpdatingId.value = ''
  for (const type of HEALTH_RECORD_TYPES) {
    recordsByType[type] = []
    loadingByType[type] = false
  }
}

async function loadDogProfile(requestedDogId: string, options: { silent?: boolean } = {}) {
  if (!requestedDogId) {
    return
  }

  const silent = Boolean(options.silent)
  latestRequestedDogId.value = requestedDogId
  if (!silent) {
    isProfileLoading.value = true
    loadError.value = ''
  }

  try {
    if (!silent) {
      uni.showLoading({ title: '加载中...' })
    }
    const res: any = await dogApi.detail(requestedDogId)
    if (res.code !== 0 || !res.data?.profile) {
      throw new Error(res.message || '加载狗狗档案失败')
    }

    if (shouldDiscardDogHealthProfileResponse({
      requestedDogId,
      latestRequestedDogId: latestRequestedDogId.value,
    })) {
      return
    }

    dogId.value = requestedDogId
    populateForm(res.data.profile)
  } catch (error: any) {
    if (shouldDiscardDogHealthProfileResponse({
      requestedDogId,
      latestRequestedDogId: latestRequestedDogId.value,
    })) {
      return
    }

    if (!silent) {
      dogId.value = ''
      loadError.value = error?.message || '加载狗狗档案失败，请稍后重试。'
    }
  } finally {
    if (!shouldDiscardDogHealthProfileResponse({
      requestedDogId,
      latestRequestedDogId: latestRequestedDogId.value,
    })) {
      if (!silent) {
        isProfileLoading.value = false
        uni.hideLoading()
      }
    }
  }
}

function populateForm(profile: Record<string, any>) {
  form.id = profile.id || ''
  form.name = profile.name || ''
  form.avatarUrl = profile.avatarUrl || ''
  form.breedId = profile.breedId || ''
  form.breedName = profile.breedName || ''
  form.customBreedName = profile.customBreedName || ''
  form.birthday = formatBirthdayDate(profile.birthday)
  form.gender = profile.gender || 'MALE'
  form.isNeutered = profile.isNeutered ?? false
  form.currentWeightKg = profile.currentWeightKg?.toString() || ''
  form.bcsScore = profile.bcsScore ?? 5
  form.bcsScoreConfirmed = Boolean(profile.bcsScoreConfirmed)
  form.bcsScoreMap = Array.isArray(profile.bcsScoreMap) ? profile.bcsScoreMap : null
  form.activityLevel = profile.activityLevel || 'LOW'
  form.lifeStageOverride = profile.lifeStageOverride || 'NONE'
  form.sizeClassOverride = profile.sizeClassOverride || null
  form.mealsPerDay = (profile.mealsPerDay || 2).toString()
  form.treatInputMode = profile.treatInputMode || 'ESTIMATE_LEVEL'
  form.treatLevel = profile.treatLevel || 'LOW'
  form.manualTreatKcal = profile.manualTreatKcal?.toString() || ''
  form.preferredFoods = typeof profile.preferredFoods === 'string' ? profile.preferredFoods : ''
  form.pickyFoods = typeof profile.pickyFoods === 'string' ? profile.pickyFoods : ''
  savedDietPreferences.preferredFoods = form.preferredFoods
  savedDietPreferences.pickyFoods = form.pickyFoods
}

function recordApiForType(type: HealthRecordType) {
  if (type === 'medical') {
    return dogApi.healthRecords.medical
  }

  if (type === 'checkup') {
    return dogApi.healthRecords.checkup
  }

  return dogApi.healthRecords.allergy
}

/**
 * 按记录类型分派保存（2026-10-01 自查补）。
 *
 * 就诊与体检走两张表、两个接口、两套 payload，过敏又是第三套。
 * 逐个分支写，类型与接口才对得上；运行时行为与原来完全一致。
 */
async function saveByRecordType(
  type: HealthRecordType,
  targetDogId: string,
  recordId: string,
  record: Record<string, any>,
) {
  if (type === 'medical') {
    const payload = buildHealthVisitPayload('medical', record)
    return recordId
      ? dogApi.healthRecords.medical.update(targetDogId, recordId, payload)
      : dogApi.healthRecords.medical.create(targetDogId, payload)
  }

  if (type === 'checkup') {
    const payload = buildHealthVisitPayload('checkup', record)
    return recordId
      ? dogApi.healthRecords.checkup.update(targetDogId, recordId, payload)
      : dogApi.healthRecords.checkup.create(targetDogId, payload)
  }

  const payload = buildCrudHealthRecordPayload('allergy', record)
  return recordId
    ? dogApi.healthRecords.allergy.update(targetDogId, recordId, payload)
    : dogApi.healthRecords.allergy.create(targetDogId, payload)
}

function recordListApiForType(type: HealthRecordType) {
  if (type === 'medical') {
    return dogApi.healthRecords.medical.list
  }

  if (type === 'checkup') {
    return dogApi.healthRecords.checkup.list
  }

  return dogApi.healthRecords.allergy.list
}

function shouldDiscardHealthRecordListResponse(requestedDogId: string) {
  return shouldDiscardDogHealthProfileResponse({
    requestedDogId,
    latestRequestedDogId: latestRequestedDogId.value,
  })
}

async function loadHealthRecordList(type: HealthRecordType, targetDogId = dogId.value) {
  if (!targetDogId) {
    recordsByType[type] = []
    return
  }

  loadingByType[type] = true

  try {
    const res: any = await recordListApiForType(type)(targetDogId)
    if (shouldDiscardHealthRecordListResponse(targetDogId)) {
      return
    }

    if (res.code !== 0) {
      throw new Error(res.message || '加载健康记录失败')
    }

    recordsByType[type] = mergeHealthRecordListWithCachedAttachments(
      targetDogId,
      type,
      // 把"这张表"告诉每条记录：就诊/体检共用一个列表，
      // 没有这个章，体检记录会按就诊记录的样子渲染（2026-10-03 老板实测发现）
      normalizeHealthRecordListResponse(res, type),
    )
  } catch (error: any) {
    if (shouldDiscardHealthRecordListResponse(targetDogId)) {
      return
    }

    recordsByType[type] = []
    uni.showToast({ title: error?.message || '加载健康记录失败', icon: 'none' })
  } finally {
    if (!shouldDiscardHealthRecordListResponse(targetDogId)) {
      loadingByType[type] = false
    }
  }
}

/**
 * 健康管理只加载**就诊 / 体检**两张表。
 *
 * 2026-10-04 起过敏不在这个页面了（搬去定制食谱），
 * 所以不能再拿 HEALTH_RECORD_TYPES 一把梭 —— 那个常量还包含 allergy，
 * 会白发一次请求、还可能把过敏记录塞进这个页面。
 */
const HEALTH_PAGE_RECORD_TYPES: HealthRecordType[] = ['medical', 'checkup']

async function loadHealthTimelineSummary(targetDogId: string) {
  if (!targetDogId) {
    timelineExtraCounts.weight = 0
    timelineExtraCounts.vaccine = 0
    timelineEvents.value = []
    return
  }

  try {
    const res: any = await dogApi.healthTimeline(targetDogId)
    if (shouldDiscardHealthRecordListResponse(targetDogId) || res?.code !== 0) {
      return
    }

    const events = Array.isArray(res?.data?.events)
      ? res.data.events.filter((item: any) => item?.type !== 'allergy')
      : []
    const counts = res?.data?.counts && typeof res.data.counts === 'object' ? res.data.counts : null
    timelineEvents.value = events
    timelineExtraCounts.weight =
      typeof counts?.weight === 'number'
        ? counts.weight
        : events.filter((item: any) => item?.type === 'weight').length
    timelineExtraCounts.vaccine =
      typeof counts?.vaccine === 'number'
        ? counts.vaccine
        : events.filter((item: any) => item?.type === 'vaccine').length
  } catch {
    // 时间线摘要拉取失败不影响各板块正文使用
  }
}

const vaccineReminderSummary = ref<VaccineReminderSummaryResponse | null>(null)
const vaccineReminderTemplateId = computed(() => vaccineReminderSummary.value?.templateId || null)
const currentDogVaccineReminder = computed(() =>
  findDogVaccineReminder(vaccineReminderSummary.value, dogId.value),
)
const currentDogVaccineNeedsAttention = computed(() =>
  Boolean(currentDogVaccineReminder.value?.needsAttention),
)
const currentDogVaccineQuota = computed(() =>
  currentDogVaccineReminder.value?.remainingQuota || 0,
)

async function refreshVaccineReminderBadge() {
  vaccineReminderSummary.value = await fetchVaccineReminderSummaryIfEnabled(
    vaccineFeature.value.enabled,
  )
}

function tryConsumeDeepLinkRecordFocus() {
  const targetId = pendingDeepLinkRecordId.value
  if (!targetId) return
  const medicalHit = recordsByType.medical.find((r) => String(r?.id || '') === targetId)
  const checkupHit = recordsByType.checkup.find((r) => String(r?.id || '') === targetId)
  const found = medicalHit || checkupHit
  if (!found) return
  const kind: HealthRecordType = medicalHit ? 'medical' : 'checkup'
  pendingDeepLinkRecordId.value = ''
  if (activeHealthTab.value !== 'medical') {
    switchHealthTab('medical')
  }
  healthRecordFocusIdentity[kind] = buildHealthRecordFocusIdentity(kind, found)
  lastVisitRecordType.value = kind
  healthRecordFocusSeq.value += 1
}

const followUpReminderSummary = ref<FollowUpReminderSummary | null>(null)

async function refreshFollowUpReminders() {
  followUpReminderSummary.value = await fetchFollowUpReminderSummary()
}

async function loadAllHealthRecordLists(targetDogId: string) {
  await Promise.all([
    ...HEALTH_PAGE_RECORD_TYPES.map(type => loadHealthRecordList(type, targetDogId)),
    loadHealthTimelineSummary(targetDogId),
    refreshVaccineReminderBadge(),
    refreshFollowUpReminders(),
  ])
  tryConsumeDeepLinkRecordFocus()
}

function onVaccineRecordsChanged() {
  if (dogId.value) {
    void loadHealthTimelineSummary(dogId.value)
    void refreshVaccineReminderBadge()
  }
}

function onWeightRecordsChanged(payload?: { syncedWeightKg?: number | null }) {
  if (!dogId.value) {
    return
  }

  void loadHealthTimelineSummary(dogId.value)
  if (typeof payload?.syncedWeightKg === 'number' && Number.isFinite(payload.syncedWeightKg) && payload.syncedWeightKg > 0) {
    form.currentWeightKg = String(payload.syncedWeightKg)
  }
  // 增删改记录后一律静默刷新档案（保证删除最新记录时顶部体重也自动回退）
  void loadDogProfile(dogId.value, { silent: true })
}

function onWeightProfileUpdated() {
  if (!dogId.value) return
  void loadDogProfile(dogId.value, { silent: true })
}

async function saveHealthRecord({
  type,
  record,
  recordKey,
  auto = false,
}: {
  type: HealthRecordType
  record: Record<string, any>
  recordKey: string
  /** 自动保存：成功不弹提示（否则每改一格都弹一次） */
  auto?: boolean
}) {
  if (!dogId.value) {
    return
  }

  const targetDogId = dogId.value
  const recordId = typeof record.id === 'string' ? record.id : ''
  const nextSavingKey = recordId || recordKey || buildHealthRecordFocusIdentity(type, record)
  savingRecordKey.value = nextSavingKey

  try {
    // 「病例」合并后，一条记录可能是就诊也可能是体检 —— 组件已经把它的
    // 真实类型放在 type 里传上来，按类型分别走原来那两个接口。
    //
    // 这里按类型逐个分支（而不是先算出 payload 再统一调用）：
    // 三个接口的 payload 类型各不相同，写成联合类型会被类型检查拦下，
    // 而"先算 payload 再分派"恰恰丢掉了类型与接口的对应关系。
    const res: any = await saveByRecordType(type, targetDogId, recordId, record)

    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '保存失败')
    }

    if (targetDogId !== dogId.value) {
      return
    }

    const nextRecord = type === 'allergy'
      ? normalizeSavedHealthRecordResponse(res.data, record)
      : normalizeHealthVisitRecord(type, res.data)
    writeHealthRecordAttachmentCache(targetDogId, type, nextRecord)
    recordsByType[type] = replaceHealthRecordInList(recordsByType[type], nextRecord)
    if (
      type === 'medical' &&
      nextRecord.status === 'RECOVERED' &&
      (nextRecord.parentRecordId ||
        recordsByType.medical.some((item) => item?.parentRecordId === nextRecord.id))
    ) {
      void loadHealthRecordList('medical', targetDogId)
    }
    healthRecordFocusIdentity[type] = buildHealthRecordFocusIdentity(type, nextRecord)
    healthRecordFocusSeq.value += 1
    lastVisitRecordType.value = type
    lastSaveResult.value = {
      key: nextSavingKey,
      ok: true,
      message: '',
      at: Date.now(),
      savedRecord: nextRecord,
      savedType: type,
    }
    void loadHealthTimelineSummary(targetDogId)
    if (type === 'medical' || type === 'checkup') {
      void refreshFollowUpReminders()
    }
    if (!auto) {
      uni.showToast({ title: '已保存', icon: 'success' })
    }
  } catch (error: any) {
    const message = error?.message || '保存失败'
    lastSaveResult.value = { key: nextSavingKey, ok: false, message, at: Date.now() }
    uni.showToast({ title: message, icon: 'none' })
  } finally {
    if (savingRecordKey.value === nextSavingKey) {
      savingRecordKey.value = ''
    }
  }
}

async function convertHealthRecord({
  sourceType,
  sourceId,
  targetType,
  record,
  recordKey,
}: {
  sourceType: 'medical' | 'checkup'
  sourceId: string
  targetType: 'medical' | 'checkup'
  record: Record<string, any>
  recordKey: string
}) {
  if (!dogId.value || !sourceId) return
  const targetDogId = dogId.value
  const nextSavingKey = recordKey || sourceId
  savingRecordKey.value = nextSavingKey

  try {
    const payload =
      targetType === 'checkup'
        ? buildHealthVisitPayload('checkup', record)
        : buildHealthVisitPayload('medical', record)
    const res: any = await dogApi.healthRecords.convert(targetDogId, {
      ...payload,
      sourceType,
      sourceId,
      targetType,
    })
    if (res.code !== 0 || !res.data?.record) {
      throw new Error(res.message || '转换记录类型失败')
    }
    if (targetDogId !== dogId.value) return

    const oldRecord = recordsByType[sourceType].find((r) => String(r?.id || '') === sourceId)
    if (oldRecord) {
      removeHealthRecordAttachmentCache(targetDogId, sourceType, oldRecord)
    }
    recordsByType[sourceType] = removeHealthRecordFromList(recordsByType[sourceType], sourceId)

    const nextRecord = normalizeHealthVisitRecord(targetType, res.data.record)
    writeHealthRecordAttachmentCache(targetDogId, targetType, nextRecord)
    recordsByType[targetType] = replaceHealthRecordInList(recordsByType[targetType], nextRecord)
    healthRecordFocusIdentity[targetType] = buildHealthRecordFocusIdentity(targetType, nextRecord)
    healthRecordFocusSeq.value += 1
    lastVisitRecordType.value = targetType
    lastSaveResult.value = {
      key: nextSavingKey,
      ok: true,
      message: '',
      at: Date.now(),
      savedRecord: nextRecord,
      savedType: targetType,
    }
    void loadHealthTimelineSummary(targetDogId)
    void refreshFollowUpReminders()
    const notice = res.data.preservedNotice
    uni.showToast({
      title: notice || '已保存并转换类型',
      icon: notice ? 'none' : 'success',
      duration: notice ? 2800 : 1800,
    })
  } catch (error: any) {
    const message = error?.message || '转换记录类型失败'
    lastSaveResult.value = { key: nextSavingKey, ok: false, message, at: Date.now() }
    uni.showToast({ title: message, icon: 'none' })
  } finally {
    if (savingRecordKey.value === nextSavingKey) {
      savingRecordKey.value = ''
    }
  }
}

async function updateMedicalRecordStatus({
  record,
  status,
}: {
  record: Record<string, any>
  status: 'TREATING' | 'CHRONIC' | 'RECOVERED'
}) {
  if (!dogId.value || !record?.id || statusUpdatingId.value) {
    return
  }

  const targetDogId = dogId.value
  const recordId = String(record.id)
  statusUpdatingId.value = recordId

  try {
    const res: any = await dogApi.healthRecords.medical.update(targetDogId, recordId, { status })
    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '状态更新失败')
    }
    if (targetDogId !== dogId.value) {
      return
    }
    const nextRecord = normalizeHealthVisitRecord('medical', res.data)
    writeHealthRecordAttachmentCache(targetDogId, 'medical', nextRecord)
    recordsByType.medical = replaceHealthRecordInList(recordsByType.medical, nextRecord)
    if (
      status === 'RECOVERED' &&
      (nextRecord.parentRecordId ||
        recordsByType.medical.some((item) => item?.parentRecordId === nextRecord.id))
    ) {
      void loadHealthRecordList('medical', targetDogId)
    }
    const label = getMedicalStatusBadge(status)?.label || '已更新'
    uni.showToast({ title: `已更新状态为「${label}」`, icon: 'none' })
    void loadHealthTimelineSummary(targetDogId)
    void refreshFollowUpReminders()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '状态更新失败', icon: 'none' })
  } finally {
    if (statusUpdatingId.value === recordId) {
      statusUpdatingId.value = ''
    }
  }
}

async function onHealthRecordPatched({
  type,
  record,
}: {
  type: HealthRecordType
  record: Record<string, any>
}) {
  if (!dogId.value || !record?.id) return
  const targetDogId = dogId.value
  const normalized =
    type === 'medical' || type === 'checkup'
      ? normalizeHealthVisitRecord(type, record)
      : record
  writeHealthRecordAttachmentCache(targetDogId, type, normalized)
  recordsByType[type] = replaceHealthRecordInList(recordsByType[type], normalized)
  void loadHealthTimelineSummary(targetDogId)
}

async function deleteHealthRecord({
  type,
  record,
}: {
  type: HealthRecordType
  record: Record<string, any>
}) {
  if (!dogId.value || !record.id) {
    return
  }

  const targetDogId = dogId.value
  const recordId = String(record.id)
  const nextSavingKey = recordId || buildHealthRecordFocusIdentity(type, record)
  savingRecordKey.value = nextSavingKey

  try {
    const res: any = await recordApiForType(type).delete(targetDogId, recordId)
    if (res.code !== 0) {
      throw new Error(res.message || '删除失败')
    }

    if (targetDogId !== dogId.value) {
      return
    }

    removeHealthRecordAttachmentCache(targetDogId, type, record)
    recordsByType[type] = removeHealthRecordFromList(recordsByType[type], recordId)
    void loadHealthTimelineSummary(targetDogId)
    if (type === 'medical' || type === 'checkup') {
      void refreshFollowUpReminders()
    }
    uni.showToast({ title: '已删除', icon: 'success' })
  } catch (error: any) {
    uni.showToast({ title: error?.message || '删除失败', icon: 'none' })
  } finally {
    if (savingRecordKey.value === nextSavingKey) {
      savingRecordKey.value = ''
    }
  }
}

const recordsSectionRef = ref<{
  startScan?: () => void
  startDocumentScan?: () => void
  openScanMenu?: () => void
  openManualMenu?: () => void
  openReminderManager?: () => void
  unconfirmedDraftCount?: () => number
  addRecord?: () => void
  hasUnsavedEditorDraft?: () => boolean
  isUploading?: () => boolean
  resetTransientState?: () => void
} | null>(null)
/**
 * 疫苗板块（2026-10-15 重构）。
 *
 * 页面只认这几个入口，其余（计划、记录、录入器、识别确认、忽略）全在板块内部：
 *   · `startScan`       —— 底部「上传疫苗本」选到"疫苗本"调起的识别通道
 *   · `addAntibodyTest` —— 同一条通道选到"抗体检测报告"：**先识别**，识别出来再开抗体录入卡
 *   · `addRecord`       —— 记一条
 *   · `countUnsaveableDrafts` / `unconfirmedDraftCount` —— 切书签前拦一下
 * 板块的写操作成功后自己**重新拉一次计划接口**整屏重绘（技术方案 3.4），
 * 页面不再牵着它重算。
 *
 * ⚠️ 2026-10-16（自检 V41）：这里原来声明的 `startDocumentScan` **疫苗侧根本没有**
 *    （板块没 expose 它，页面也没人调）✗，而**真正在用的 `addAntibodyTest` 却漏了** ✗
 *    —— 声明要么跟着实际走，要么就是在骗下一个人。以 `VaccineTab` 的 `defineExpose` 为准。
 */
const vaccineSectionRef = ref<{
  startScan?: (sourceType?: ('album' | 'camera')[]) => void
  startDocumentScan?: () => void
  /** 从建档页返回 / 页面重新显示时，重拉计划与记录（F9） */
  reload?: () => void
  /** 兼容保留：直接调起抗体报告扫描或 PDF 文档扫描 */
  addAntibodyTest?: () => void
  startAntibodyDocumentScan?: () => void
  addRecord?: () => void
  countUnsaveableDrafts?: () => number
  unconfirmedDraftCount?: () => number
  isSaving?: () => boolean
} | null>(null)

const weightSectionRef = ref<{
  saveRecord?: () => Promise<void>
  focusInput?: () => void
  reload?: () => void
} | null>(null)

/** 疫苗/体重板块自己的未保存状态（就诊/体检复用 hasUnsavedRecordDraft） */
const hasUnsavedSectionDraft = ref(false)

/*
 * ⚠️ 这里原来用 `onErrorCaptured` 兜子板块的错误 ✗ —— 2026-10-11 撤掉：
 * 小程序的 Vue 运行时**不支持它** ✗，调用会抛错 ✓，
 * 而 setup 中途抛错会把**后面声明的状态全部废掉** ✗（页面于是"半死不活"：
 * 模板能渲染、但数据全是空的 → 看起来就是"一直停在正在读取"✗）。
 * 分页级的错误改由各处自己的 try/catch 兜（见 loadDogs / loadDogProfile ✓），
 * 记录板块自己的失败也已经有常驻提示 + 重试 ✓。
 */
const childSectionError = ref('')
/**
 * 各板块的"新增块"开关（2026-10-03）。
 *
 * 底部「新增记录」会先问一句"传照片还是自己填"，选完再把对应的录入块打开：
 *   · 就诊 / 体检 → 两个选项（上传图片 AI 识别 / 手动填写）
 *   · 体重                       → 没有 AI 识别这回事，直接打开输入块落光标
 * 所以这些开关只在"选了手动填写"之后才打开 —— 标签页本身仍是"看结果 + 改已有"。
 */
// 疫苗板块那个"新增开关"已删除（2026-10-04）。
// 它原来的唯一作用，是让疫苗板块内的新增按钮在顾客选完"手动加一条"之后出现。
// 那个按钮已经下线了 —— 老板提问："在记录板块中有一个新增按钮，在最下方
// 还有一个新增记录的按钮呢？不是重复了吗？" 是重复。现在点底部「新增记录」
// 直接调起板块的 addRecord()，不需要中间开关。
// 体重板块还留着这个开关（它的输入块由页面自己持有）。
const weightAddEntryVisible = ref(false)

function resetAddEntryFlags() {
  weightAddEntryVisible.value = false
}

/**
 * 底部「新增记录」：先让顾客选"上传图片让 AI 识别"还是"自己手动填写"，
 * 再走当前标签对应的通道（2026-10-03 老板定）。
 *
 * 老板原话："板块内的手动填写确实是多余的，应该还是点击新增记录之后，
 * 让用户自己选择，是上传图片让 AI 识别，还是自己手动填写表单。"
 * 所以：**不再有 5 个分类的引导面板**（那个多余），只保留这一次二选一。
 * 体重没有 AI 识别这条路，就直接落光标，不弹选择。
 */
function onAddRecordTap() {
  if (activeHealthTab.value === 'vaccine') {
    onVaccineAddTap()
    return
  }

  if (activeHealthTab.value === 'weight') {
    weightAddEntryVisible.value = true
    nextTick(() => weightSectionRef.value?.focusInput?.())
    return
  }

  // 看病 / 体检合并页：点左侧「手动填写」直接打开专注编辑抽屉（无三选一中间菜单）
  recordsSectionRef.value?.addRecord?.()
}

/**
 * 次按钮就是「返回」。六个板块现在都能从底部保存，主按钮位被占满了，
 * 所以返回统一放在次按钮上，不再随书签变来变去。
 */
/**
 * 底部左侧那个按钮的文案。
 *
 * 2026-10-03 起**文案就是「新增记录」**，点它按当前标签直接走那个通道
 * （就诊/体检/疫苗 → 调起相册让 AI 识别；体重 → 打开输入块落光标），
 * 不再先弹"你要记什么"。没有选狗狗时这个位置退化成返回。
 */
/**
 * 底部「新增记录」的颜色＝当前标签的颜色（2026-10-03 老板："每个标签页下方的
 * 新增记录，都应该是该标签页对应的色块"）—— 与书签、内容区底色同一套色，
 * 顾客一眼能对上"我在哪一块、点下去会记到哪一类"。
 */
const stickyAddTheme = computed<'visit' | 'checkup' | 'vaccine' | 'weight'>(() => {
  if (activeHealthTab.value === 'checkup') return 'checkup'
  if (activeHealthTab.value === 'vaccine') return 'vaccine'
  if (activeHealthTab.value === 'weight') return 'weight'
  return 'visit'
})

/**
 * 底部固定栏主按钮（右侧 · 主题实心）：
 *   · 没选狗 → 返回
 *   · 就诊 → 「AI 识别病历」
 *   · 体检 → 「AI 识别报告」
 *   · 疫苗 → 「AI 识别疫苗本」
 *   · 体重 → 「新增记录」
 */
const stickyPrimaryText = computed(() => {
  if (!selectedDog.value) {
    return HEALTH_ENTRY_LABELS[entrySource.value]
  }
  if (activeHealthTab.value === 'medical') return '＋ 记录'
  if (activeHealthTab.value === 'vaccine') return '拍照 / 传图识别'
  return '记体重'
})

const stickySecondaryText = computed(() => {
  if (!selectedDog.value || activeHealthTab.value === 'weight' || activeHealthTab.value === 'medical') {
    return ''
  }
  if (activeHealthTab.value === 'vaccine') {
    return '记一针 / 补老针'
  }
  return '手动填写'
})

function onStickyPrimary() {
  if (!selectedDog.value) {
    goBack()
    return
  }

  if (activeHealthTab.value === 'weight') {
    onAddRecordTap()
    return
  }

  if (activeHealthTab.value === 'vaccine') {
    uni.showActionSheet({
      itemList: [
        '从相册选照片（支持多张）',
        '现在拍一张',
        '从微信聊天选 PDF 文档',
      ],
      success: ({ tapIndex }) => {
        if (tapIndex === 0) {
          vaccineSectionRef.value?.startScan?.(['album'])
          return
        }
        if (tapIndex === 1) {
          vaccineSectionRef.value?.startScan?.(['camera'])
          return
        }
        vaccineSectionRef.value?.startDocumentScan?.()
      },
    })
    return
  }

  recordsSectionRef.value?.openAddMenu?.()
}

/**
 * 疫苗页的「手动记一条」= 直接开录入卡（技术方案 3.x / 原型 D 屏）。
 */
function onVaccineAddTap() {
  vaccineSectionRef.value?.addRecord?.()
}

function onStickySecondary() {
  // 左侧「手动记一条」：直接按当前标签打开手动录入卡（就诊/体检/疫苗各有对应通道）
  if (selectedDog.value) {
    onAddRecordTap()
    return
  }

  goBack()
}

function goBack() {
  if (isHealthRecordSaving.value) {
    return
  }

  if (getCurrentPages().length > 1) {
    uni.navigateBack()
    return
  }

  // 栈里没有上一页时的兜底：按入口来源回，而不是一律回概览
  if (entrySource.value === 'home') {
    uni.redirectTo({ url: '/pages/home/index' })
    return
  }

  if (entrySource.value === 'messages') {
    uni.redirectTo({ url: '/pages/messages/index' })
    return
  }

  if (!dogId.value) {
    uni.redirectTo({ url: '/pages/home/index' })
    return
  }

  uni.redirectTo({
    url: `/pages/dog-profile-overview/index?dogId=${encodeURIComponent(dogId.value)}`,
  })
}

function retryVaccineFeature() {
  void loadVaccineFeatureFlag(true)
}

function openTimelineDrawer() {
  if (!dogId.value) return
  void loadHealthTimelineSummary(dogId.value)
  timelineDrawerVisible.value = true
}

function timelineTypeLabel(type?: string): string {
  if (type === 'checkup') return '检查'
  if (type === 'vaccine') return '疫苗'
  if (type === 'weight') return '体重'
  return '看病'
}

function onTimelineEventTap(evt: { id?: string; type?: string }) {
  timelineDrawerVisible.value = false
  if (evt?.type === 'vaccine' && vaccineFeature.value.enabled) {
    selectHealthTab('vaccine')
    return
  }
  if (evt?.type === 'weight') {
    selectHealthTab('weight')
    return
  }
  if (evt?.id) {
    pendingDeepLinkRecordId.value = String(evt.id)
    tryConsumeDeepLinkRecordFocus()
  }
}

function goHealthTimeline() {
  openTimelineDrawer()
}

function goHealthShare() {
  if (!dogId.value) {
    return
  }
  const dogNameParam = encodeURIComponent(form.name || '')
  uni.navigateTo({
    url: `/pages/dog-health/share?dogId=${encodeURIComponent(dogId.value)}&name=${dogNameParam}`,
  })
}

function tabRecordCount(key: HealthTabKey): number {
  if (key === 'medical') {
    return (recordsByType.medical?.length || 0) + (recordsByType.checkup?.length || 0)
  }
  if (key === 'vaccine') return timelineExtraCounts.vaccine || 0
  return timelineExtraCounts.weight || 0
}

/** 时间线入口上的小字：按当前可见全部板块精确汇总，避免漏掉疫苗和体重 */
const totalHealthRecordCount = computed(() => (
  (recordsByType.medical?.length || 0) +
  (recordsByType.checkup?.length || 0) +
  timelineExtraCounts.weight +
  (vaccineFeature.value.enabled ? timelineExtraCounts.vaccine : 0)
))

const visitShortcutHint = computed(() => (
  totalHealthRecordCount.value > 0 ? `${totalHealthRecordCount.value} 条` : '暂无记录'
))

const visitShortcutSubtitle = computed(() => {
  if (totalHealthRecordCount.value > 0) {
    const latestText = formatTimelineShortcutLatest(timelineEvents.value, {
      vaccineEnabled: vaccineFeature.value.enabled,
    })
    if (latestText) {
      return latestText
    }
  }
  return vaccineFeature.value.enabled
    ? '看病、检查、疫苗、体重都在这里'
    : '看病、检查、体重都在这里'
})

/**
 * AI 健康分析（2026-10-01，第七期）。
 *
 * 顾客侧已开放（2026-10-02：知识库 189 条兽医全数通过，生产开了 HEALTH_ANALYSIS=customer）。
 * 若后端开关关闭，页面会如实说明原因，不做假入口。
 */
/**
 * 健康分析（第七期）。
 *
 * ⚠️ 入口暂时隐藏（2026-10-03 老板定）：页面、接口、知识库门禁都还在，
 *    只是健康管理页不再露出入口。要恢复就在 Banner 那块再加一个入口。
 */
function goHealthAnalysis() {
  if (!dogId.value) {
    return
  }
  uni.navigateTo({
    url: `/pages/dog-health/analysis?dogId=${encodeURIComponent(dogId.value)}`,
  })
}

function goToDogCreate() {
  // 2026-09-21：由 redirectTo 改为 navigateTo。
  // 原先 redirectTo 会把健康管理页从页面栈里替换掉，建档完成后无法回到这里；
  // 现在保留本页，建档成功 navigateBack 回来即可直接维护健康记录。
  navigateToDogCreate({ source: 'health' })
}
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';
.page {
  min-height: 100vh;
  padding: 20rpx 24rpx calc(140rpx + env(safe-area-inset-bottom));
  background: #f5f6f4;
}

.page--locked {
  height: 100vh;
  overflow: hidden;
}

.hero-card {
  padding: 26rpx 28rpx 22rpx;
  border-radius: 26rpx;
  color: #f3eddd;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  box-shadow: 0 12rpx 28rpx rgba(27, 92, 64, 0.14);
}

.hero-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.hero-card__share-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.92);
  border: 1rpx solid rgba(243, 237, 221, 0.36);
}

.hero-card__share-icon {
  width: 24rpx;
  height: 24rpx;
  display: block;
}

.hero-card__share-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
  white-space: nowrap;
}

.hero-card__foot {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid rgba(243, 237, 221, 0.16);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.hero-card__facts-line {
  flex: 1;
  min-width: 0;
  font-size: 23rpx;
  color: rgba(243, 237, 221, 0.84);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hero-card__timeline-btn {
  flex: none;
  padding: 4rpx 8rpx;
}

.hero-card__timeline-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #e6d4a8;
  white-space: nowrap;
}

.hero-card__identity {
  flex: 1;
  min-width: 0;
}

.hero-card__identity-inner {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.hero-card__avatar {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  background: rgba(243, 237, 221, 0.14);
  border: 2rpx solid rgba(216, 188, 133, 0.55);
}

.hero-card__name-block {
  /*
   * ⚠️ 只写 min-width: 0 不够（2026-10-09 老板报的 bug：名字太长会压到右侧信息上）。
   * 原因：这一块在 flex 行里没有"可收缩"的约束，它按**内容宽度**撑开 ✗，
   * 于是里面的名字不会触发省略号，直接盖到右边的年龄/性别/品种/体重上。
   * 三件事一起做才有效：flex: 1（占满可用宽度）+ min-width: 0（允许收缩）+ overflow: hidden。
   */
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.hero-card__title {
  display: block;
  /* 省略号真正生效的关键：这一行的 align-items 是 flex-start，
     标题按内容宽度排 —— 不封顶就不会收缩（2026-10-09 修）*/
  max-width: 100%;
  font-size: 42rpx;
  font-weight: 800;
  /* 名字过长时省略，不要把右边的信息挤没了 */
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 右侧基本信息：**一行两个**（年龄 性别 / 品种 体重），两行排完 */
.hero-card__facts {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  width: 356rpx;
  row-gap: 10rpx;
}

/*
 * 两列的宽度不一样：
 *   第一列放 年龄 / 品种（品种名可能很长，多给一点），
 *   第二列放 性别 / 体重（都很短）。
 * 用 flex + 固定百分比而不是 grid —— 小程序的 WXSS 对 grid 支持不齐，
 * flex 到处都能跑。
 */
.hero-card__fact {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  width: 56%;
  min-width: 0;
}

.hero-card__fact:nth-child(2n) {
  width: 44%;
}

.hero-card__fact-label {
  flex: none;
  font-size: 22rpx;
  color: rgba(243, 237, 221, 0.62);
}

.hero-card__fact-value {
  min-width: 0;
  font-size: 24rpx;
  font-weight: 700;
  color: #f3eddd;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.content,
.state-card {
  margin-top: 24rpx;
}

.content {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.section-card,
.state-card {
  padding: 30rpx;
  border-radius: 30rpx;
  background: #fbfcf7;
  box-shadow: 0 12rpx 32rpx rgba(30, 46, 36, 0.06);
}

.section-card__title,
.state-card__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.section-card__desc {
  display: block;
  margin-top: 10rpx;
  font-size: 23rpx;
  line-height: 1.6;
  color: #6b6653;
}

.section-card__retry {
  display: inline-block;
  margin-top: 20rpx;
  font-size: 26rpx;
  font-weight: 700;
  color: #3f6b4f;
}

/*
 * 名称与「切换」**上下排**（2026-10-01）。
 * 并排的话，多只狗时"名字 + 切换 ▼"要抢同一行的宽度，
 * 名字稍长就被压成省略号；上下排之后名字独占一行，切换是一行小字提示。
 */
.hero-card__name-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6rpx;
}

.hero-card__switch {
  flex: none;
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.82);
  border-bottom: 1rpx solid rgba(255, 255, 255, 0.5);
}

/*
 * 书签 + 板块 = **一张卡**。
 *
 * 之前书签是一张独立的胶囊，板块又是一张独立的卡，中间还留着间距 ——
 * 两者看着是两件事（老板说"有割裂感"）。现在书签是这张卡的头部，
 * 板块是它的内容区，内部各板块不再自己画卡。
 */
/*
 * 主题色的**单一来源**：板块内所有按钮都取这个变量。
 *
 * 子组件（记录/疫苗/过敏/体重）与父页面之间是**样式隔离**的 ——
 * 父页面的选择器进不去，但 CSS 自定义属性是**继承**的，能穿过组件边界。
 * 所以这里定义变量、子组件用 var(--health-accent, 原色) 兜底，
 * 两边都不用互相知道对方的存在。
 */
.health-panel {
  --health-accent: #0f6b43;
  --health-accent-soft: #e6f2ea;
  border-radius: 24rpx;
  background: transparent;
}

.health-tabs {
  display: flex;
  align-items: center;
  background: #ffffff;
  border-radius: 20rpx;
  padding: 0 12rpx;
  border-bottom: 1rpx solid #ecefe9;
  box-shadow: 0 4rpx 16rpx rgba(24, 38, 30, 0.03);
}

.health-tabs__item {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  padding: 24rpx 0 22rpx;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6rpx;
  color: #6b726c;
}

.health-tabs__label {
  font-size: 28rpx;
  font-weight: 500;
  text-align: center;
}

.health-tabs__dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #e05a2b;
  margin-left: 2rpx;
  flex-shrink: 0;
}

.health-tabs__item--active {
  color: #0f6b43;
}

.health-tabs__item--active .health-tabs__label {
  font-weight: 700;
}

.health-tabs__item--active::after {
  content: '';
  position: absolute;
  left: 24%;
  right: 24%;
  bottom: 0;
  height: 5rpx;
  border-radius: 999rpx;
  background: #0f6b43;
}

.health-panel__body {
  padding-top: 20rpx;
  background: transparent;
}

/* 当页健康时间线抽屉 */
.timeline-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(18, 28, 22, 0.48);
  display: flex;
  align-items: flex-end;
}

.timeline-sheet {
  width: 100%;
  max-height: 82vh;
  background: #ffffff;
  border-radius: 28rpx 28rpx 0 0;
  display: flex;
  flex-direction: column;
  padding-bottom: env(safe-area-inset-bottom);
}

.timeline-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28rpx 32rpx 20rpx;
  border-bottom: 1rpx solid #eff2ee;
}

.timeline-sheet__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1c241e;
}

.timeline-sheet__close {
  font-size: 40rpx;
  line-height: 1;
  color: #7c857e;
  padding: 4rpx 12rpx;
}

.timeline-sheet__scroll {
  flex: 1;
  max-height: 68vh;
  padding: 20rpx 28rpx 32rpx;
  box-sizing: border-box;
}

.timeline-sheet__empty {
  padding: 64rpx 24rpx;
  text-align: center;
}

.timeline-sheet__empty-text {
  font-size: 26rpx;
  color: #7c857e;
}

.timeline-item {
  padding: 22rpx 24rpx;
  margin-bottom: 16rpx;
  border-radius: 20rpx;
  background: #f8faf8;
  border: 1rpx solid #eaefe9;
}

.timeline-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.timeline-item__tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 21rpx;
  font-weight: 700;
  color: #0f6b43;
  background: #e6f2ea;
}

.timeline-item__tag--checkup {
  color: #1d648f;
  background: #e8f2f9;
}

.timeline-item__tag--vaccine {
  color: #0f6b43;
  background: #e6f2ea;
}

.timeline-item__tag--weight {
  color: #0e6f78;
  background: #e4f1f2;
}

.timeline-item__date {
  font-size: 23rpx;
  color: #6d766f;
}

.timeline-item__title {
  display: block;
  margin-top: 10rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #1f2722;
}

.timeline-item__detail {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #5d6760;
}

/*
 * 两个独立入口（健康记录 / 健康分析）。
 *
 * 与五个板块分开：它们在板块卡**外面**，各自一张小卡、各自一个颜色，
 * 左侧一道粗色条，一眼能区分"这是入口"而不是"这是记录类型"。
 */
/* 「健康记录」入口卡：暖白底 + 淡金描边，展示总条数与最近一条摘要，点它进时间线 */
.health-entry {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 22rpx 24rpx;
  border-radius: 22rpx;
  background: #fbfcf7;
  border: 2rpx solid rgba(176, 141, 79, 0.36);
  box-shadow: 0 10rpx 28rpx rgba(30, 58, 47, 0.06);
}

.health-entry__icon {
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: 18rpx;
  background: #f5efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
}

.health-entry__cal {
  position: relative;
  width: 38rpx;
  height: 36rpx;
  padding: 5rpx 4rpx 4rpx;
  box-sizing: border-box;
  border-radius: 8rpx;
  border: 3rpx solid #8c6a2f;
  background: #fbfcf7;
}

.health-entry__cal-pins {
  position: absolute;
  top: -7rpx;
  left: 6rpx;
  right: 6rpx;
  display: flex;
  justify-content: space-between;
}

.health-entry__cal-pin {
  width: 4rpx;
  height: 8rpx;
  border-radius: 2rpx;
  background: #8c6a2f;
}

.health-entry__cal-bar {
  height: 6rpx;
  border-radius: 2rpx;
  background: rgba(176, 141, 79, 0.35);
}

.health-entry__cal-dots {
  display: flex;
  justify-content: space-between;
  margin-top: 6rpx;
  padding: 0 2rpx;
}

.health-entry__cal-dot {
  width: 6rpx;
  height: 6rpx;
  border-radius: 50%;
  background: #8c6a2f;
}

.health-entry__cal-dot:last-child {
  background: #0f6b43;
}

.health-entry__copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.health-entry__head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
}

.health-entry__title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e2e24;
}

.health-entry__badge {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #f5efe0;
  color: #7c5c22;
  font-size: 21rpx;
  font-weight: 600;
}

.health-entry__hint {
  font-size: 22rpx;
  line-height: 1.4;
  color: #5b6a5f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.health-entry__arrow {
  flex: none;
  font-size: 24rpx;
  font-weight: 600;
  color: #8c6a2f;
  white-space: nowrap;
}

/*
 * 内容区里的板块现在自己是扁平的（见 src/styles/health-section.scss），
 * 不再需要在这里用 :deep() 去掉它们的卡片外观 ——
 * 而且微信小程序的自定义组件有样式隔离，:deep() 本来也穿不进去。
 */

.state-card__desc {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.state-card__button {
  margin-top: 24rpx;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 20rpx;
  color: #f3eddd;
  font-size: 28rpx;
  font-weight: 700;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
}

.state-card__button::after {
  border: none;
}

.field-group + .field-group {
  margin-top: 24rpx;
}

.field-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #6b6653;
}

.field-help {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #6b6653;
}

.field-textarea {
  margin-top: 10rpx;
  width: 100%;
  min-height: 180rpx;
  box-sizing: border-box;
  padding: 22rpx 24rpx;
  border-radius: 22rpx;
  font-size: 28rpx;
  color: #26261f;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

/* 子板块崩了要看得见（2026-10-10） */
.section-error {
  margin: 16rpx 24rpx;
  padding: 18rpx 20rpx;
  border-radius: 12rpx;
  background: #fdeeed;
  border: 1rpx solid #e8b4ae;
}
.section-error__title {
  font-size: 26rpx;
  font-weight: 600;
  color: #c0392b;
}
.health-shortcuts-row {
  display: flex;
  align-items: stretch;
  gap: 14rpx;
}

.health-entry--compact {
  flex: 1.45;
  min-width: 0;
}

.health-entry--share {
  flex: 1;
  min-width: 0;
  padding: 20rpx 22rpx;
  border-radius: 26rpx;
  background: #edf5ef;
  border: 2rpx solid #cfe2d5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
}

.health-entry__title--share {
  font-size: 26rpx;
  color: #1c643f;
}

.health-entry__arrow--share {
  color: #1c643f;
}

.section-error__detail {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #a05a52;
  word-break: break-all;
}
</style>
