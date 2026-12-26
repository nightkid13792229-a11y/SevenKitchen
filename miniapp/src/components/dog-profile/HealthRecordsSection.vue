<template>
  <view class="health-section" :class="activeTypeMeta.accentClass">
    <view v-if="!embedded" class="health-section__header">
      <view>
        <text class="health-section__title">健康记录</text>
        <text class="health-section__desc">
          按类别整理每一条记录，附件可在查看或编辑时预览。
        </text>
      </view>
      <text class="health-section__count">{{ savedRecordCount }} 条</text>
    </view>

    <view v-if="!embedded" class="record-type-tabs">
      <button
        v-for="type in HEALTH_RECORD_TYPES"
        :key="type"
        class="record-type-tabs__item"
        :class="[
          getHealthRecordTypeMeta(type).accentClass,
          { 'record-type-tabs__item--active': type === currentType },
        ]"
        :disabled="loading || hasUploadingRecords || hasSavingRecord"
        @tap="requestTypeChange(type)"
      >
        {{ getHealthRecordTypeMeta(type).label }}
      </button>
    </view>

    <slot v-if="showTypeExtra" name="type-extra" />

    <!-- 扫描组件常驻挂载、用 class 控制显隐，确保第一次点击即可弹出选择器 -->
    <view
      v-if="isVisitMode && dogId"
      class="scan-entry"
      :class="{ 'scan-entry--hidden': !scanActive }"
    >
      <HealthDocumentScan
        ref="scanRef"
        hide-trigger
        use-light-workbench
        :dog-id="dogId"
        :dog-name="dogName"
        document-type="AUTO"
        :upload-type="scanUploadType"
        :entry-kind="scanEntryKind"
        @scanned="onScanned"
        @workbench-ready="onWorkbenchReady"
        @no-text-ready="onNoTextReady"
        @append-error="onWorkbenchAppendError"
      />
    </view>

    <!-- AI 九分屏专注核对抽屉 -->
    <HealthScanWorkbench
      v-if="isVisitMode"
      :visible="workbenchVisible"
      :dog-name="dogName"
      :source-kind="workbenchSourceKind"
      :raw-groups="workbenchGroups"
      :initial-target-type="workbenchInitialType"
      :page-outcomes="workbenchPageOutcomes"
      :patient-name-mismatch="workbenchNameMismatch"
      :doubt-warnings="workbenchDoubtWarnings"
      :ignored-pages-note="workbenchIgnoredNote"
      :append-error="workbenchAppendError"
      :saving="hasSavingRecord"
      :server-error="editorServerError"
      @save="onWorkbenchSave"
      @discard="onWorkbenchDiscard"
      @append-scan="onWorkbenchAppendScan"
    />

    <!-- 就诊 / 体检九分屏专注编辑抽屉（支持原地互转） -->
    <HealthVisitEditor
      v-if="isVisitMode"
      ref="editorRef"
      :visible="editorVisible"
      :kind="editorKind"
      :record="editorRecord"
      :saving="hasSavingRecord"
      :server-error="editorServerError"
      :upload-type="editorUploadType"
      @save="onEditorSave"
      @convert="onEditorConvert"
      @remove="onEditorRemove"
      @cancel="closeEditor"
      @dirty-change="onEditorDirtyChange"
      @uploading-change="onEditorUploadingChange"
    />

    <!-- 有事置顶、无事隐身：仅当有未过期待复诊/复查或仍在疗程内的在吃药时温和置顶 -->
    <view
      v-if="isVisitMode && hasPendingFollowUpOrMeds"
      class="visit-pending-bar"
      @tap="openReminderManager(null)"
    >
      <view class="visit-pending-bar__dot" />
      <text class="visit-pending-bar__text">{{ pendingBannerSummary }}</text>
      <text class="visit-pending-bar__action">提醒 ›</text>
    </view>

    <!-- 看病 / 检查子筛选胶囊：记录 ≥ 4 条且同时存在看病与检查时才浮现，少记录时保持界面安静 -->
    <view v-if="isVisitMode && shouldShowVisitFilter" class="visit-toolbar">
      <view class="visit-toolbar__pills">
        <text
          v-for="pill in visitFilterPills"
          :key="pill.key"
          class="visit-toolbar__pill"
          :class="{ 'visit-toolbar__pill--active': activeVisitFilter === pill.key }"
          @tap="setVisitFilter(pill.key)"
        >{{ pill.label }}</text>
      </view>
    </view>

    <view
      v-if="displayedRecords.length === 0 && !hideEmptyState && (!isVisitMode || (!editorVisible && !workbenchVisible))"
      class="health-section__empty"
    >
      <text class="health-section__empty-title">
        {{ loading ? '记录加载中' : emptyStateTitle }}
      </text>
    </view>

    <!-- 看病 / 体检「人话」卡片：彻底移除生僻化学指标框，状态纯静态展示防误触 -->
    <template v-if="isVisitMode">
      <view
        v-for="(record, index) in displayedRecords"
        :key="recordKey(record, index)"
        :id="recordAnchorId(record, index)"
        class="visit-card"
        :class="visitCardClasses(record)"
        @tap="openRecordDetail(record, index)"
      >
        <!-- 第 1 层：柔和色类型标签 + 日期 + 医院 + 客观概括标（去掉手动看病状态） -->
        <view class="visit-card__head">
          <view class="visit-card__meta">
            <text
              class="visit-card__kind-tag"
              :class="visitCardTagClass(record)"
            >{{ recordKindOf(record) === 'checkup' ? checkupCardTagLabel(record) : '看病' }}</text>
            <text class="visit-card__date">{{ recordDateText(record, index) }}</text>
            <text v-if="record.hospitalName" class="visit-card__hospital">{{ record.hospitalName }}</text>
          </view>

          <view class="visit-card__right-meta">
            <text
              v-if="recordKindOf(record) === 'checkup' && isImagingOnly(record)"
              class="visit-card__badge visit-card__badge--imaging"
            >仅原件</text>
            <text
              v-else-if="labHighlight(record).abnormalCount > 0"
              class="visit-card__badge visit-card__badge--alert"
            >{{ labHighlight(record).abnormalCount }} 项异常</text>
            <text
              v-else-if="recordKindOf(record) === 'checkup' && labHighlight(record).totalCount > 0"
              class="visit-card__badge visit-card__badge--normal"
            >全部正常</text>
          </view>
        </view>

        <!-- 第 2 层：纯人话标题 + 用药/建议简述（无生僻化学指标框） -->
        <view class="visit-card__body">
          <view
            v-if="recordKindOf(record) === 'checkup' && isImagingOnly(record)"
            class="visit-card__imaging"
          >
            <image
              v-if="firstImageAttachment(record)"
              class="visit-card__imaging-thumb"
              :src="firstImageAttachment(record)"
              mode="aspectFill"
              @tap.stop="previewRecordAttachment(record, firstImageAttachment(record))"
            />
            <view
              v-else
              class="visit-card__imaging-tile"
              @tap.stop="previewRecordAttachment(record, attachmentList(record)[0])"
            >
              <text class="visit-card__imaging-label">检查原件</text>
            </view>
            <text class="visit-card__imaging-desc">{{ imagingOnlyText(record) }}</text>
          </view>

          <template v-else>
            <text class="visit-card__title visit-card__title--clamp">
              {{ recordSummary(record, index).title }}
            </text>

            <text
              v-if="cardPrimaryDetailLine(record, index)"
              class="visit-card__summary visit-card__summary--clamp"
            >{{ cardPrimaryDetailLine(record, index) }}</text>

            <text
              v-if="cardExtraAdviceLine(record, index)"
              class="visit-card__summary visit-card__summary--muted visit-card__summary--clamp"
            >{{ cardExtraAdviceLine(record, index) }}</text>
          </template>
        </view>

        <!-- 第 3 层：极简原件缩略图（多于3张轻标+N，去掉废话文案与重复按钮） + 复诊/复查日 -->
        <view
          v-if="shouldShowCardFooter(record)"
          class="visit-card__foot"
        >
          <view class="visit-card__foot-left">
            <view v-if="attachmentList(record).length > 0" class="visit-card__thumbs-inline">
              <template
                v-for="(att, attIndex) in attachmentList(record).slice(0, 3)"
                :key="`${recordKey(record, index)}-mini-${att}-${attIndex}`"
              >
                <image
                  v-if="isImageAttachment(att)"
                  class="visit-card__mini-thumb"
                  :src="att"
                  mode="aspectFill"
                  @tap.stop="previewRecordAttachment(record, att)"
                />
                <view
                  v-else-if="isVideoAttachment(att)"
                  class="visit-card__mini-file"
                  @tap.stop="previewRecordAttachment(record, att)"
                >
                  <image class="visit-card__mini-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                </view>
                <view
                  v-else
                  class="visit-card__mini-file"
                  @tap.stop="previewRecordAttachment(record, att)"
                >
                  <image class="visit-card__mini-icon" src="/static/health-icons/doc.png" mode="aspectFit" />
                </view>
              </template>
              <view v-if="attachmentList(record).length > 3" class="visit-card__mini-more">
                <text class="visit-card__mini-more-text">+{{ attachmentList(record).length - 3 }}</text>
              </view>
            </view>
            <text
              v-if="record.followUpDate"
              class="visit-card__followup-pill"
            >{{ recordKindOf(record) === 'checkup' ? '复查' : '复诊' }} {{ String(record.followUpDate).slice(5, 10) }}</text>
          </view>
        </view>
      </view>

    <!-- 记录详情抽屉（顶栏仅留编辑与关闭防误触 + 详情内直接「＋ 补充资料」 + 极简底部动作） -->
    <view
      v-if="detailRecord"
      class="hs-modal-mask"
      @tap="closeDetailDrawer"
      @touchmove.stop.prevent=""
    >
      <view class="hs-sheet hs-sheet--detail" @tap.stop="">
        <view class="hs-sheet__head">
          <view class="hs-sheet__title-wrap">
            <text
              class="visit-card__kind-tag"
              :class="visitCardTagClass(detailRecord)"
            >{{ detailKind === 'checkup' ? checkupCardTagLabel(detailRecord) : '看病' }}</text>
            <text class="hs-sheet__date">{{ recordDateText(detailRecord, detailIndex) }}</text>
          </view>
          <view class="hs-sheet__head-actions">
            <text class="hs-sheet__edit-btn" @tap="openEditFromDetail">编辑</text>
            <text class="hs-sheet__close" @tap="closeDetailDrawer">×</text>
          </view>
        </view>

        <scroll-view scroll-y class="hs-sheet__scroll">
          <view class="hs-detail-title-row">
            <text class="visit-card__title">{{ recordExpandedTitle(detailRecord, detailIndex) }}</text>
          </view>

          <view v-if="readOnlyRows(detailRecord, detailIndex).length > 0" class="visit-card__detail-box">
            <view
              v-for="row in readOnlyRows(detailRecord, detailIndex)"
              :key="row.key"
              class="visit-card__detail-row"
              :class="{ 'visit-card__detail-row--block': row.rich === 'lab' }"
            >
              <text class="visit-card__detail-label">
                {{ row.label }}{{ row.rich === 'lab' ? '' : '：' }}
              </text>
              <LabValuesView
                v-if="row.rich === 'lab'"
                :text="row.text"
                :items="detailRecord.labItems"
                collapsible
              />
              <text v-else class="visit-card__detail-value">{{ row.text }}</text>
            </view>
          </view>

          <view class="visit-card__attachments">
            <view class="visit-card__thumbs visit-card__thumbs--lg">
              <template
                v-for="(att, attIndex) in attachmentList(detailRecord)"
                :key="`detail-att-${att}-${attIndex}`"
              >
                <image
                  v-if="isImageAttachment(att)"
                  class="visit-card__thumb-lg"
                  :src="att"
                  mode="aspectFill"
                  @tap.stop="previewRecordAttachment(detailRecord, att)"
                />
                <view
                  v-else-if="isVideoAttachment(att)"
                  class="visit-card__file-lg visit-card__file-lg--video"
                  @tap.stop="previewRecordAttachment(detailRecord, att)"
                >
                  <image class="visit-card__file-lg-icon-img" src="/static/health-icons/video.png" mode="aspectFit" />
                  <text class="visit-card__file-lg-name">症状视频</text>
                </view>
                <view
                  v-else
                  class="visit-card__file-lg"
                  @tap.stop="previewRecordAttachment(detailRecord, att)"
                >
                  <image class="visit-card__file-lg-icon-img" src="/static/health-icons/doc.png" mode="aspectFit" />
                  <text class="visit-card__file-lg-name">{{ attachmentDisplay(att, attIndex).title }}</text>
                </view>
              </template>
              <view
                v-if="detailRecord.id"
                class="visit-card__att-add"
                :class="{ 'visit-card__att-add--busy': detailAddingAttachment }"
                @tap.stop="openDetailAddAttachment"
              >
                <text class="visit-card__att-add-plus">{{ detailAddingAttachment ? '…' : '＋' }}</text>
                <text class="visit-card__att-add-text">{{ detailAddingAttachment ? '上传中' : '补充资料' }}</text>
              </view>
            </view>
          </view>
        </scroll-view>

        <view
          v-if="detailRecord.id || detailKind === 'medical' || detailRecord.followUpDate"
          class="hs-sheet__footer"
        >
          <view
            v-if="detailRecord.id"
            class="hs-sheet__btn hs-sheet__btn--ghost"
            @tap="shareFromDetail"
          >
            <text>分享</text>
          </view>
          <view
            v-if="detailRecord.followUpDate || (detailKind === 'medical' && hasRemindableMeds(detailRecord))"
            class="hs-sheet__btn hs-sheet__btn--ghost"
            @tap="openReminderFromDetail"
          >
            <text>提醒</text>
          </view>
          <view v-if="detailKind === 'medical'" class="hs-sheet__btn hs-sheet__btn--primary" @tap="followUpFromDetail">
            <text>复诊</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 粘贴医生微信文字提取抽屉（已去除输入框上方冗余说明段） -->
    <view
      v-if="pasteModalVisible"
      class="hs-modal-mask"
      @tap="closeWechatPasteModal"
      @touchmove.stop.prevent=""
    >
      <view class="hs-sheet hs-sheet--paste" @tap.stop="">
        <view class="hs-sheet__head">
          <text class="hs-sheet__title">粘贴医生微信文字</text>
          <text class="hs-sheet__close" @tap="closeWechatPasteModal">×</text>
        </view>
        <textarea
          class="hs-paste__textarea"
          :cursor-spacing="120"
          :maxlength="-1"
          :value="pasteText"
          placeholder="粘贴医生微信回复内容"
          @input="onPasteInput"
        />
        <view class="hs-sheet__footer">
          <view class="hs-sheet__btn hs-sheet__btn--ghost" @tap="closeWechatPasteModal">
            <text>取消</text>
          </view>
          <view
            class="hs-sheet__btn hs-sheet__btn--primary"
            :class="{ 'hs-sheet__btn--disabled': extractingText }"
            @tap="submitWechatText"
          >
            <text>{{ extractingText ? '识别中…' : '开始识别' }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 未识别到文字 · 轻抽屉（纯影像/无字医疗原件一步留档） -->
    <view
      v-if="noTextSheetVisible"
      class="hs-modal-mask"
      @tap="cancelNoTextSheet"
      @touchmove.stop.prevent=""
    >
      <view class="hs-sheet hs-sheet--notext" @tap.stop="">
        <view class="hs-sheet__head">
          <text class="hs-sheet__title">未识别到文字</text>
          <text class="hs-sheet__close" @tap="cancelNoTextSheet">×</text>
        </view>
        <text class="hs-notext__desc">
          {{ noTextIsDocument ? '直接将文档作为检查原件保存？' : '直接将图片作为检查原件保存？' }}
        </text>
        <text v-if="noTextIgnoredNote" class="hs-notext__warn">{{ noTextIgnoredNote }}</text>
        <view v-if="noTextPreviews.length > 0" class="hs-notext__thumbs">
          <template v-for="(src, idx) in noTextPreviews" :key="`nt-${idx}`">
            <image v-if="!noTextIsDocument" class="hs-notext__thumb" :src="src" mode="aspectFill" />
            <view v-else class="hs-notext__doc">
              <text class="hs-notext__doc-text">原件 {{ idx + 1 }}</text>
            </view>
          </template>
        </view>
        <view class="hs-notext__chips">
          <text
            v-for="sc in noTextScenarioOptions"
            :key="sc.value"
            class="hs-notext__chip"
            :class="{ 'hs-notext__chip--on': noTextCheckupType === sc.value }"
            @tap="selectNoTextScenario(sc.value)"
          >{{ sc.label }}</text>
        </view>
        <view class="hs-notext__meta-row">
          <picker mode="date" :value="noTextDate" @change="onNoTextDateChange">
            <view class="hs-notext__date-pill">
              <text>{{ noTextDate || '检查日期' }} ›</text>
            </view>
          </picker>
          <input
            class="hs-notext__hospital-input"
            type="text"
            :cursor-spacing="120"
            :value="noTextHospital"
            placeholder="检查医院（选填）"
            @input="onNoTextHospitalInput"
          />
        </view>
        <input
          class="hs-notext__input"
          type="text"
          :cursor-spacing="120"
          :value="noTextNote"
          placeholder="选填：检查部位或说明（如 胸片正侧位）"
          @input="onNoTextNoteInput"
        />
        <view class="hs-sheet__footer">
          <view class="hs-sheet__btn hs-sheet__btn--ghost" @tap="cancelNoTextSheet">
            <text>重选</text>
          </view>
          <view
            class="hs-sheet__btn hs-sheet__btn--primary"
            :class="{ 'hs-sheet__btn--disabled': hasSavingRecord }"
            @tap="saveNoTextAsCheckup"
          >
            <text>{{ noTextIsDocument ? '保存原件' : '保存图片' }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 复诊与用药提醒抽屉（支持复诊+复查 + 疗程日期范围与到期自动停日历） -->
    <view
      v-if="reminderDrawerVisible"
      class="hs-modal-mask"
      @tap="reminderDrawerVisible = false"
      @touchmove.stop.prevent=""
    >
      <view class="hs-sheet hs-sheet--reminder" @tap.stop="">
        <view class="hs-sheet__head">
          <text class="hs-sheet__title">{{ reminderDrawerTitle }}</text>
          <text class="hs-sheet__close" @tap="reminderDrawerVisible = false">×</text>
        </view>

        <scroll-view scroll-y class="hs-sheet__scroll">
          <view v-if="reminderFollowUpItems.length === 0 && reminderMedSchedules.length === 0" class="hs-reminder-empty">
            <text class="hs-reminder-empty__text">当前暂无待提醒的复诊、复查或疗程内用药</text>
          </view>

          <view v-if="reminderFollowUpItems.length > 0" class="hs-reminder-group">
            <text class="hs-reminder-group__title">复诊与复查</text>
            <view
              v-for="fu in reminderFollowUpItems"
              :key="`fu-${fu.kind}-${fu.recordId}`"
              class="hs-reminder-card"
            >
              <view class="hs-reminder-card__top">
                <text class="hs-reminder-card__date">{{ fu.followUpDate }}</text>
                <text class="hs-reminder-card__badge">{{ fu.urgencyText }}</text>
              </view>
              <text class="hs-reminder-card__desc">{{ fu.diagnosis }}{{ fu.hospitalName ? ` · ${fu.hospitalName}` : '' }}</text>
              <view class="hs-reminder-card__actions hs-reminder-card__actions--single">
                <view class="hs-reminder-btn hs-reminder-btn--primary" @tap="onEnableFollowUpReminder(fu)">
                  <text>开启提醒</text>
                </view>
                <text class="hs-reminder-sub-link" @tap="onAddFollowUpCalendar(fu)">写入手机日历 ›</text>
              </view>
            </view>
          </view>

          <view v-if="reminderMedSchedules.length > 0" class="hs-reminder-group">
            <text class="hs-reminder-group__title">疗程内用药</text>
            <view
              v-for="med in reminderMedSchedules"
              :key="med.key"
              class="hs-reminder-med-card"
            >
              <view class="hs-reminder-med-card__top">
                <text class="hs-reminder-med__name">{{ med.name }}</text>
                <picker
                  mode="selector"
                  :range="REMINDER_DAYS_LABELS"
                  :value="reminderDaysIndex(med.days)"
                  @change="onReminderMedDaysChange(med.key, $event)"
                >
                  <text class="hs-reminder-med__course">{{ med.courseLabel }} ▾</text>
                </picker>
              </view>
              <view class="hs-reminder-med-card__slots">
                <picker
                  v-for="(slot, sIdx) in med.times"
                  :key="`${med.key}-slot-${sIdx}`"
                  mode="time"
                  :value="slot"
                  @change="onReminderMedTimeChange(med.key, sIdx, $event)"
                >
                  <view class="hs-reminder-slot-pill">
                    <text class="hs-reminder-slot-pill__text">{{ slot }} ▾</text>
                  </view>
                </picker>
                <view class="hs-reminder-cal-btn" @tap="onAddStructuredMedCalendar(med)">
                  <text>开启提醒</text>
                </view>
              </view>
            </view>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- 保存后不打扰轻提示条（仅新增/改动复诊或用药时出现，6 秒自动消失） -->
    <view v-if="postSavePromptRecord" class="hs-postsave-toast">
      <text class="hs-postsave-toast__text">已保存，需要开启到期提醒吗？</text>
      <text class="hs-postsave-toast__btn" @tap="openReminderFromPostSave">开启</text>
      <text class="hs-postsave-toast__close" @tap="dismissPostSavePrompt">×</text>
    </view>
    </template>

    <!-- 通用分支（保留过敏模板兼容） -->
    <template v-else>
      <view
        v-for="(record, index) in visibleRecords"
        :key="recordKey(record, index)"
        :id="recordAnchorId(record, index)"
        class="record-card health-card"
        :class="{ 'record-card--dirty': isRecordDirty(record, index) }"
      >
        <view class="record-card__header">
          <view class="record-card__header-main" @tap="toggleLegacyExpanded(index)">
            <view class="record-card__meta">
              <text class="record-card__date">{{ recordDateText(record, index) }}</text>
            </view>
            <view class="record-card__summary">
              <view class="record-card__summary-heading">
                <text class="record-card__summary-title">
                  {{ recordSummary(record, index).title }}
                </text>
              </view>
              <text
                v-if="recordSummary(record, index).detail"
                class="record-card__summary-detail"
              >
                {{ recordSummary(record, index).detail }}
              </text>
            </view>
          </view>
          <view class="record-card__header-actions">
            <button
              class="record-card__delete"
              :disabled="loading || hasUploadingRecords || hasSavingRecord || isRecordSaving(record, index)"
              @tap.stop="removeRecord(index)"
            >
              删除
            </button>
            <text class="record-card__toggle" @tap.stop="toggleLegacyExpanded(index)">
              {{ isRecordExpanded(record, index) ? '收起' : '展开' }}
            </text>
          </view>
        </view>

        <view v-if="isRecordExpanded(record, index)" class="record-card__body">
          <view class="field-group">
            <text class="field-label">{{ fieldConfigForRecord(record).primary.label }}</text>
            <picker
              v-if="fieldConfigForRecord(record).primary.options"
              mode="selector"
              :range="fieldOptionLabels(fieldConfigForRecord(record).primary.options)"
              :value="fieldOptionIndex(record, fieldConfigForRecord(record).primary.options, fieldConfigForRecord(record).primary.key)"
              :disabled="hasSavingRecord"
              @change="updateOptionField(index, fieldConfigForRecord(record).primary.key, fieldConfigForRecord(record).primary.options, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readOptionFieldLabel(record, fieldConfigForRecord(record).primary.options, fieldConfigForRecord(record).primary.key) || `请选择${fieldConfigForRecord(record).primary.label}` }}
              </view>
            </picker>
            <input
              v-else
              class="field-input"
              type="text"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${fieldConfigForRecord(record).primary.label}`"
              :value="readField(record, fieldConfigForRecord(record).primary.key)"
              @input="updateTextField(index, fieldConfigForRecord(record).primary.key, $event.detail.value)"
            />
          </view>

          <view v-if="fieldConfigForRecord(record).date" class="field-group">
            <text class="field-label">{{ dateField(record).label }}</text>
            <picker
              mode="date"
              :disabled="hasSavingRecord"
              :value="readField(record, dateField(record).key)"
              @change="updateTextField(index, dateField(record).key, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readField(record, dateField(record).key) || `请选择${dateField(record).label}` }}
              </view>
            </picker>
          </view>

          <view v-if="fieldConfigForRecord(record).secondary" class="field-group">
            <text class="field-label">{{ secondaryField(record).label }}</text>
            <input
              class="field-input"
              type="text"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${secondaryField(record).label}`"
              :value="readField(record, secondaryField(record).key)"
              @input="updateTextField(index, secondaryField(record).key, $event.detail.value)"
            />
          </view>

          <view v-if="fieldConfigForRecord(record).status" class="field-group">
            <text class="field-label">{{ statusField(record).label }}</text>
            <picker
              mode="selector"
              :range="fieldOptionLabels(statusField(record).options)"
              :value="fieldOptionIndex(record, statusField(record).options, statusField(record).key)"
              :disabled="hasSavingRecord"
              @change="updateOptionField(index, statusField(record).key, statusField(record).options, $event.detail.value)"
            >
              <view class="field-picker">
                {{ readOptionFieldLabel(record, statusField(record).options, statusField(record).key) || `请选择${statusField(record).label}` }}
              </view>
            </picker>
          </view>

          <view v-if="fieldConfigForRecord(record).notes" class="field-group">
            <text class="field-label">{{ notesField(record).label }}</text>
            <textarea
              class="field-textarea"
              :disabled="hasSavingRecord"
              :placeholder="`请输入${notesField(record).label}`"
              :value="readField(record, notesField(record).key)"
              @input="updateTextField(index, notesField(record).key, $event.detail.value)"
            />
          </view>

          <view class="record-card__actions">
            <button
              v-if="secondaryActionText(record, index)"
              class="record-card__action record-card__action--ghost"
              :class="{ 'record-card__action--primary-only': embedded }"
              :disabled="hasUploadingRecords || hasSavingRecord || isRecordSaving(record, index)"
              @tap="cancelRecord(index)"
            >
              {{ secondaryActionText(record, index) }}
            </button>
            <button
              v-if="!embedded"
              class="record-card__action record-card__action--primary"
              :class="{
                'record-card__action--primary-only': !secondaryActionText(record, index),
                'record-card__action--disabled': saveButtonDisabled(record, index),
              }"
              :loading="isRecordSaving(record, index)"
              :disabled="saveButtonDisabled(record, index)"
              @tap="saveRecord(index)"
            >
              {{ saveButtonText(record, index) }}
            </button>
          </view>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, ref, watch } from 'vue'
import { dogApi } from '../../api/dogs'
import { todayDateText } from '../../utils/date'
import LabValuesView from './LabValuesView.vue'
import HealthDocumentScan from './HealthDocumentScan.vue'
import HealthScanWorkbench from './HealthScanWorkbench.vue'
import HealthVisitEditor from './HealthVisitEditor.vue'
import {
  addFollowUpPhoneCalendar,
  addMedicationScheduleToPhoneCalendar,
} from '../../utils/phone-calendar'
import {
  requestFollowUpSubscribe,
  type FollowUpReminderSummary,
} from '../../utils/followup-reminder'
import {
  HEALTH_RECORD_TYPES,
  HEALTH_VISIT_KIND_FIELD,
  type HealthCheckupTypeOption,
  type HealthRecordType,
  type HealthVisitKind,
  type StructuredMedicationItem,
  buildAllergyReportSyncPayload,
  buildHealthAttachmentDisplayMeta,
  buildHealthRecordFocusIdentity,
  buildHealthRecordSummary,
  buildHealthVisitSummary,
  createHealthRecordDraft,
  defaultMedicationTimesForFreq,
  extractHealthAttachmentKey,
  findHealthRecordFocusIndex,
  formatHealthCheckupTypeLabel,
  formatMedicationCompactLabel,
  getHealthCheckupTypeOptions,
  getHealthRecordTypeMeta,
  getHealthRecordValidationError,
  getHealthTabEmptyHint,
  getHealthTabEmptyTitle,
  getHealthVisitCheckupScenarioOptions,
  getHealthVisitFieldConfig,
  getHealthVisitSectionMeta,
  getMedicalStatusBadge,
  getMedicalStatusOptions,
  getSelectableMedicalStatusOptions,
  isCheckupImagingOnly,
  isFollowUpPendingOnDate,
  isHealthDocumentPreviewType,
  isHealthVideoAttachment,
  isMedicationActiveOnDate,
  normalizeHealthAttachmentList,
  normalizeHealthVisitRecord,
  normalizeStructuredAttachmentItems,
  normalizeStructuredMedicationItems,
  previewHealthAttachment,
  readHealthAttachmentFileSize,
  resolveHealthAttachmentFileSizeError,
  resolveHealthAttachmentSelectionError,
  resolveHealthAttachmentUploadErrorMessage,
  resolveHealthCheckupTypeValue,
  resolveHealthRecordSecondaryActionText,
  resolveHealthVisitKind,
  resolveHealthAttachmentPreviewType,
  resolveHealthVideoDurationError,
  resolveMedicationCourseDates,
  shouldIncludeMedInHomeReminder,
  summarizeCheckupLabHighlights,
} from '../../utils/health-records'
import { SCAN_IMAGE_SIZE_TYPE, prepareScanImages } from '../../utils/scan-image'
import type { LabHighlightSummary } from '../../utils/lab-values'

type FieldConfig = {
  primary: { key: string; label: string; options?: HealthCheckupTypeOption[] }
  date: { key: string; label: string } | null
  secondary: { key: string; label: string } | null
  status?: { key: string; label: string; options: HealthCheckupTypeOption[] } | null
  notes: { key: string; label: string } | null
  veterinarian?: { key: string; label: string } | null
}

const props = withDefaults(defineProps<{
  dogId: string
  visitKind?: 'medical' | 'checkup'
  initialVisitFilter?: 'all' | 'medical' | 'checkup'
  dogName?: string
  activeType?: HealthRecordType | 'visit'
  tabKind?: HealthRecordType
  records?: Record<string, any>[]
  loading?: boolean
  savingRecordKey?: string
  statusUpdatingId?: string
  lastSaveResult?: {
    key: string
    ok: boolean
    message: string
    at: number
    savedRecord?: Record<string, any>
    savedType?: HealthRecordType
  } | null
  preferredExpandedRecordIdentity?: string
  preferredExpandedSeq?: number
  followUpSummary?: FollowUpReminderSummary | null
  modelValue?: Record<string, any>[]
  recordType?: HealthRecordType
  embedded?: boolean
  showTypeExtra?: boolean
  hideEmptyState?: boolean
}>(), {
  activeType: undefined,
  tabKind: undefined,
  initialVisitFilter: 'all',
  followUpSummary: null,
  showTypeExtra: true,
  hideEmptyState: false,
  records: () => [],
  loading: false,
  savingRecordKey: '',
  statusUpdatingId: '',
  lastSaveResult: null,
  preferredExpandedRecordIdentity: '',
  preferredExpandedSeq: 0,
  modelValue: () => [],
  recordType: undefined,
  embedded: false,
})

const emit = defineEmits<{
  (event: 'change-type', value: HealthRecordType): void
  (event: 'save-record', value: {
    type: HealthRecordType
    record: Record<string, any>
    recordKey: string
  }): void
  (event: 'convert-record', value: {
    sourceType: 'medical' | 'checkup'
    sourceId: string
    targetType: 'medical' | 'checkup'
    record: Record<string, any>
    recordKey: string
  }): void
  (event: 'update-status', value: {
    record: Record<string, any>
    status: 'TREATING' | 'CHRONIC' | 'RECOVERED'
  }): void
  (event: 'delete-record', value: { type: HealthRecordType; record: Record<string, any> }): void
  (event: 'record-patched', value: { type: HealthRecordType; record: Record<string, any> }): void
  (event: 'dirty-change', value: boolean): void
  (event: 'overlay-change', value: boolean): void
  (event: 'record-saved', identity: string): void
  (event: 'refresh-reminders'): void
}>()

const componentInstance = getCurrentInstance()?.proxy
const draftRecords = ref<Record<string, any>[]>([])
const savedSnapshots = ref<Record<string, Record<string, any>>>({})
const uploadingKeys = ref<Record<string, boolean>>({})
const expandedRecordKey = ref<string | null>(null)
const lastSyncedType = ref<HealthRecordType | null>(null)
const lastConsumedFocusSeq = ref(0)

// ── 就诊 / 体检统一独立录入/编辑卡状态 ──────────────────────────────────────
const editorVisible = ref(false)
const editorRecord = ref<Record<string, any> | null>(null)
const editorKind = ref<HealthVisitKind>('medical')
const editorDirty = ref(false)
const editorUploading = ref(false)
const editorServerError = ref('')
const pendingEditorSaveKey = ref('')
const pendingDeleteId = ref('')
const scanDraftQueue = ref<Array<{ kind: HealthVisitKind; record: Record<string, any> }>>([])

const editorRef = ref<{
  clearSessionUploads?: () => void
  cleanupSessionUploads?: () => void
} | null>(null)

const scanRef = ref<{
  startScan?: (sourceType?: ('album' | 'camera')[]) => void
  startDocumentScan?: () => void
  startMixedAppend?: (source: 'album' | 'camera' | 'pdf' | 'video') => void
  unconfirmedDraftCount?: () => number
  reset?: () => void
  consumeSession?: () => void
} | null>(null)
const scanActive = ref(false)

// ── 看病 / 体检合并界面状态（子筛选、详情页、微信提取、核对抽屉、无字图片留档、提醒抽屉） ─
type VisitFilterKey = 'all' | 'medical' | 'checkup'
const activeVisitFilter = ref<VisitFilterKey>(props.initialVisitFilter || 'all')
const detailRecordKey = ref<string | null>(null)
const detailAddingAttachment = ref(false)
const quickVideoUploading = ref(false)
const pasteModalVisible = ref(false)
const pasteText = ref('')
const extractingText = ref(false)

// 未识别到文字 · 轻抽屉（四分桶之纯影像/无字医疗原件保留区）
const noTextSheetVisible = ref(false)
const noTextUrls = ref<string[]>([])
const noTextPreviews = ref<string[]>([])
const noTextIsDocument = ref(false)
const noTextCheckupType = ref('IMAGING')
const noTextDate = ref('')
const noTextHospital = ref('')
const noTextNote = ref('')
const noTextIgnoredNote = ref('')
const pendingNoTextSaveKey = ref('')
const noTextScenarioOptions = getHealthVisitCheckupScenarioOptions()

const workbenchVisible = ref(false)
const workbenchSourceKind = ref<'scan' | 'wechat'>('scan')
const workbenchGroups = ref<{ type: string; drafts: Record<string, any>[] }[]>([])
const workbenchInitialType = ref<'MEDICAL_RECORD' | 'CHECKUP_REPORT'>('MEDICAL_RECORD')
const workbenchPageOutcomes = ref<any[]>([])
const workbenchNameMismatch = ref('')
const workbenchDoubtWarnings = ref<{ kind: string; pages: number[]; message: string }[]>([])
const workbenchIgnoredNote = ref('')
const workbenchAppendError = ref('')
const workbenchUploadedUrls = ref<string[]>([])
const pendingWorkbenchSaveKey = ref('')
const pendingAllergySyncPayload = ref<ReturnType<typeof buildAllergyReportSyncPayload>>(null)

const reminderDrawerVisible = ref(false)
const reminderFocusRecord = ref<Record<string, any> | null>(null)
const reminderMedOverrides = ref<Record<string, { days?: number; times?: string[] }>>({})

// 保存后克制轻提示条（仅新增/改动复诊或用药时出现）
const postSavePromptRecord = ref<Record<string, any> | null>(null)
let postSavePromptTimer: ReturnType<typeof setTimeout> | null = null
const preSaveScheduleSnapshot = ref<{
  followUpDate: string
  medNames: string[]
} | null>(null)

const REMINDER_DAYS_VALUES = [3, 5, 7, 10, 14, 21, 30]
const REMINDER_DAYS_LABELS = ['3天', '5天', '7天', '10天', '14天', '21天', '30天']

const medicalStatusOptions = getSelectableMedicalStatusOptions()

const currentType = computed<HealthRecordType | 'visit'>(
  () => props.activeType || props.recordType || 'medical',
)
const baseType = computed<HealthRecordType>(() => (
  currentType.value === 'visit' ? 'medical' : currentType.value
))
const isVisitMode = computed(() => (props.activeType as string) === 'visit')
const activeTabKind = computed<HealthRecordType>(
  () => props.tabKind || baseType.value,
)
const editorUploadType = computed<HealthRecordType>(() => (
  editorKind.value === 'checkup' ? 'checkup' : 'medical'
))
const scanEntryKind = computed<'medical' | 'checkup'>(() => (
  activeVisitFilter.value === 'checkup' ? 'checkup' : (props.visitKind || 'medical')
))
const scanUploadType = computed<'medical' | 'checkup'>(() => (
  scanEntryKind.value === 'checkup' ? 'checkup' : 'medical'
))

function recordKindOf(record: Record<string, any>): HealthRecordType {
  return isVisitMode.value ? resolveHealthVisitKind(record) : baseType.value
}

const activeTypeMeta = computed(() => (
  isVisitMode.value
    ? getHealthVisitSectionMeta(props.visitKind || 'medical')
    : getHealthRecordTypeMeta(baseType.value)
))
const sourceRecords = computed(() => (
  props.records.length > 0 || !props.modelValue.length ? props.records : props.modelValue
))
const visibleRecords = computed(() => draftRecords.value)
const medicalVisitCount = computed(() =>
  draftRecords.value.filter((record) => recordKindOf(record) === 'medical').length,
)
const checkupVisitCount = computed(() =>
  draftRecords.value.filter((record) => recordKindOf(record) === 'checkup').length,
)
const visitFilterPills = computed(() => [
  { key: 'all' as const, label: `全部 (${draftRecords.value.length})` },
  { key: 'medical' as const, label: `看病 (${medicalVisitCount.value})` },
  { key: 'checkup' as const, label: `检查 (${checkupVisitCount.value})` },
])
const shouldShowVisitFilter = computed(() => (
  draftRecords.value.length >= 4 &&
  medicalVisitCount.value > 0 &&
  checkupVisitCount.value > 0
))
const displayedRecords = computed(() => {
  if (!isVisitMode.value || !shouldShowVisitFilter.value || activeVisitFilter.value === 'all') {
    return draftRecords.value
  }
  return draftRecords.value.filter((record) => recordKindOf(record) === activeVisitFilter.value)
})
const emptyStateTitle = computed(() => {
  if (!isVisitMode.value) return getHealthTabEmptyTitle(activeTabKind.value)
  if (activeVisitFilter.value === 'medical') return '还没有看病记录'
  if (activeVisitFilter.value === 'checkup') return '还没有检查记录'
  return '还没有看病或检查记录'
})
const emptyStateHint = computed(() => {
  if (!isVisitMode.value) return getHealthTabEmptyHint(activeTabKind.value)
  if (activeVisitFilter.value === 'checkup') return getHealthTabEmptyHint('checkup')
  return getHealthTabEmptyHint('medical')
})

const detailIndex = computed(() => {
  if (!detailRecordKey.value) return -1
  return draftRecords.value.findIndex((record, idx) => recordKey(record, idx) === detailRecordKey.value)
})
const detailRecord = computed(() => (
  detailIndex.value >= 0 ? draftRecords.value[detailIndex.value] || null : null
))
const detailKind = computed<HealthRecordType>(() => (
  detailRecord.value ? recordKindOf(detailRecord.value) : 'medical'
))

const savedRecordCount = computed(() => sourceRecords.value.length)
const hasUploadingRecords = computed(() => (
  editorUploading.value ||
  detailAddingAttachment.value ||
  quickVideoUploading.value ||
  Object.values(uploadingKeys.value).some(Boolean)
))
const hasSavingRecord = computed(() => Boolean(props.savingRecordKey))

const hasDirtyRecords = computed(() => {
  if (isVisitMode.value) {
    return (
      (editorVisible.value && editorDirty.value) ||
      workbenchVisible.value ||
      (noTextSheetVisible.value && noTextUrls.value.length > 0)
    )
  }
  return draftRecords.value.some((record, index) => isRecordDirty(record, index))
})

const hasAnySectionOverlay = computed(() => (
  Boolean(detailRecord.value) ||
  editorVisible.value ||
  workbenchVisible.value ||
  pasteModalVisible.value ||
  noTextSheetVisible.value ||
  reminderDrawerVisible.value
))

watch(
  hasDirtyRecords,
  (nextValue) => {
    emit('dirty-change', nextValue)
  },
  { immediate: true },
)

watch(
  hasAnySectionOverlay,
  (nextValue) => {
    emit('overlay-change', nextValue)
  },
  { immediate: true },
)

// 同步外部指定子筛选（例如 ?tab=checkup 兼容跳转）
watch(
  () => props.initialVisitFilter,
  (next) => {
    if (next === 'all' || next === 'medical' || next === 'checkup') {
      activeVisitFilter.value = next
    }
  },
)

// 切换外层页签时关闭临时浮层与清理未提交扫描附件
watch(
  () => [props.visitKind, activeTabKind.value] as const,
  () => {
    editorRef.value?.cleanupSessionUploads?.()
    cleanupNoTextTempUploads()
    editorVisible.value = false
    editorRecord.value = null
    editorDirty.value = false
    editorUploading.value = false
    editorServerError.value = ''
    pendingEditorSaveKey.value = ''
    pendingWorkbenchSaveKey.value = ''
    pendingNoTextSaveKey.value = ''
    pendingDeleteId.value = ''
    scanDraftQueue.value = []
    scanActive.value = false
    workbenchVisible.value = false
    workbenchAppendError.value = ''
    detailRecordKey.value = null
      pasteModalVisible.value = false
    noTextSheetVisible.value = false
    reminderDrawerVisible.value = false
    dismissPostSavePrompt()
    scanRef.value?.reset?.()
    expandedRecordKey.value = null
  },
)

watch(
  () => [currentType.value, sourceRecords.value] as const,
  () => {
    syncDraftRecords(sourceRecords.value)
    if (pendingDeleteId.value) {
      const stillExists = sourceRecords.value.some((item) => item?.id === pendingDeleteId.value)
      if (!stillExists) {
        pendingDeleteId.value = ''
        closeEditor()
      }
    }
  },
  { immediate: true, deep: true },
)

watch(
  () => props.lastSaveResult,
  (result) => {
    if (!result?.key) return

    if (noTextSheetVisible.value && (!pendingNoTextSaveKey.value || result.key === pendingNoTextSaveKey.value)) {
      pendingNoTextSaveKey.value = ''
      if (result.ok) {
        noTextSheetVisible.value = false
        noTextUrls.value = []
        noTextPreviews.value = []
        noTextNote.value = ''
        noTextIgnoredNote.value = ''
        scanRef.value?.consumeSession?.()
      }
      return
    }

    if (workbenchVisible.value && (!pendingWorkbenchSaveKey.value || result.key === pendingWorkbenchSaveKey.value)) {
      if (result.ok) {
        const allergySync = pendingAllergySyncPayload.value
        pendingAllergySyncPayload.value = null
        pendingWorkbenchSaveKey.value = ''
        editorServerError.value = ''
        workbenchVisible.value = false
        workbenchGroups.value = []
        workbenchUploadedUrls.value = []
        workbenchAppendError.value = ''
        scanRef.value?.consumeSession?.()
        if (allergySync && props.dogId) {
          void dogApi.allergyReports.create(props.dogId, allergySync).catch(() => {
            uni.showToast({ title: '检查记录已保存，忌口库同步稍后可在食谱页查看', icon: 'none' })
          })
        }
        maybeShowPostSaveReminderPrompt(result.savedRecord, result.savedType)
      } else {
        pendingAllergySyncPayload.value = null
        pendingWorkbenchSaveKey.value = ''
        editorServerError.value = result.message || '保存失败，请再试一次'
      }
      return
    }

    if (pendingEditorSaveKey.value && result.key !== pendingEditorSaveKey.value) {
      return
    }
    if (!editorVisible.value) return

    if (result.ok) {
      pendingEditorSaveKey.value = ''
      editorServerError.value = ''
      editorRef.value?.clearSessionUploads?.()
      const nextQueued = scanDraftQueue.value[0]
      if (nextQueued) {
        scanDraftQueue.value = scanDraftQueue.value.slice(1)
        editorKind.value = nextQueued.kind
        editorRecord.value = nextQueued.record
        editorVisible.value = true
        return
      }
      closeEditor()
      maybeShowPostSaveReminderPrompt(result.savedRecord, result.savedType)
      return
    }

    pendingEditorSaveKey.value = ''
    editorServerError.value = result.message || '保存失败，请再试一次'
  },
)

watch(
  [() => props.preferredExpandedRecordIdentity, () => props.preferredExpandedSeq],
  ([nextIdentity]) => {
    if (!nextIdentity || editorVisible.value || workbenchVisible.value) return
    focusRecordByIdentity(nextIdentity)
  },
)

function focusRecordByIdentity(
  targetIdentity: string,
  records: Record<string, any>[] = draftRecords.value,
): boolean {
  const index = findHealthRecordFocusIndex(baseType.value, records, targetIdentity)
  if (index < 0) return false
  const target = records[index]
  const key = recordKey(target, index)
  if (isVisitMode.value) {
    // 兼容：回到某条记录时自动保证它在当前子筛选内可见并展开详情
    const kind = recordKindOf(target)
    if (activeVisitFilter.value !== 'all' && activeVisitFilter.value !== kind) {
      activeVisitFilter.value = 'all'
    }
    detailRecordKey.value = key
  } else {
    expandedRecordKey.value = key
  }
  scrollToRecord(index)
  return true
}

function cloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function stripLocalFields(record: Record<string, any>) {
  return Object.fromEntries(
    Object.entries(cloneRecord(record)).filter(([key]) => !key.startsWith('__')),
  )
}

function createLocalKey(record: Record<string, any>, index: number) {
  if (typeof record.__localId === 'string' && record.__localId) {
    return record.__localId
  }
  if (typeof record.id === 'string' && record.id) {
    return record.id
  }
  return `${baseType.value}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDraftRecord(record: Record<string, any>, localId: string) {
  return {
    ...cloneRecord(record),
    __localId: localId,
    attachments: attachmentList(record),
  }
}

function syncDraftRecords(records: Record<string, any>[]) {
  const nextSnapshots: Record<string, Record<string, any>> = {}
  const nextDraftRecords = records.map((record, index) => {
    const localId = createLocalKey(record, index)
    const draftRecord = normalizeDraftRecord(record, localId)
    nextSnapshots[localId] = stripLocalFields(draftRecord)
    return draftRecord
  })

  draftRecords.value = nextDraftRecords
  savedSnapshots.value = nextSnapshots
  lastSyncedType.value = baseType.value

  if (
    !editorVisible.value &&
    Boolean(props.preferredExpandedRecordIdentity) &&
    props.preferredExpandedSeq > lastConsumedFocusSeq.value &&
    focusRecordByIdentity(props.preferredExpandedRecordIdentity, nextDraftRecords)
  ) {
    lastConsumedFocusSeq.value = props.preferredExpandedSeq
    return
  }

  const nextKeys = nextDraftRecords.map((record, index) => recordKey(record, index))
  expandedRecordKey.value = nextKeys.includes(expandedRecordKey.value || '')
    ? expandedRecordKey.value
    : null
}

function recordKey(record: Record<string, any>, index: number) {
  return record.__localId || record.id || `${baseType.value}-${index}`
}

function recordAnchorId(record: Record<string, any>, index: number) {
  const safeKey = String(recordKey(record, index)).replace(/[^A-Za-z0-9_-]/g, '-')
  return `health-record-${baseType.value}-${safeKey}`
}

function attachmentList(record: Record<string, any>): string[] {
  return normalizeHealthAttachmentList(record?.attachments)
}

function attachmentDisplay(url: string, index: number) {
  return buildHealthAttachmentDisplayMeta(url, index)
}

function isImageAttachment(url: string): boolean {
  return resolveHealthAttachmentPreviewType(url) === 'image'
}

function isVideoAttachment(url: string): boolean {
  return isHealthVideoAttachment(url)
}

function checkupCardTagLabel(record: Record<string, any> | null | undefined): string {
  const label = formatHealthCheckupTypeLabel(record?.checkupType)
  return label || '检查'
}

function visitCardTagClass(record: Record<string, any> | null | undefined): string {
  if (recordKindOf(record || {}) !== 'checkup') {
    return 'visit-card__kind-tag--medical'
  }
  const code = resolveHealthCheckupTypeValue(record?.checkupType)
  if (code === 'IMAGING') return 'visit-card__kind-tag--imaging'
  if (code === 'ALLERGY' || code === 'GENETIC') return 'visit-card__kind-tag--special'
  return 'visit-card__kind-tag--checkup'
}

function firstImageAttachment(record: Record<string, any>): string {
  return attachmentList(record).find((url) => isImageAttachment(url)) || ''
}

function previewRecordAttachment(record: Record<string, any>, url: string) {
  if (!url) return
  void previewHealthAttachment(url, attachmentList(record))
}

function isImagingOnly(record: Record<string, any>): boolean {
  return isCheckupImagingOnly(record)
}

function medicalStatusBadge(record: Record<string, any>) {
  return getMedicalStatusBadge(record?.status)
}

function labHighlight(record: Record<string, any>): LabHighlightSummary {
  return summarizeCheckupLabHighlights(record?.labValues, record?.labItems)
}

function setVisitFilter(key: VisitFilterKey) {
  activeVisitFilter.value = key
}

function canFollowUpRecord(record: Record<string, any>): boolean {
  return recordKindOf(record) === 'medical' && record?.status !== 'RECOVERED'
}

function detailMedicationItems(record: Record<string, any>): StructuredMedicationItem[] {
  return normalizeStructuredMedicationItems(
    record?.medicationItems,
    record?.medications,
    record?.visitDate ? String(record.visitDate).slice(0, 10) : undefined,
  )
}

function detailMedications(record: Record<string, any>): string[] {
  return detailMedicationItems(record).map((m) => m.name)
}

function cardPrimaryDetailLine(record: Record<string, any>, index: number): string {
  const kind = recordKindOf(record)
  const title = recordSummary(record, index).title
  if (kind === 'medical') {
    const medItems = detailMedicationItems(record)
    if (medItems.length > 0) {
      const compact = medItems.slice(0, 3).map((m) =>
        m.days ? `${m.name}（${m.days}天）` : m.name,
      )
      return `用药：${compact.join('、')}${medItems.length > 3 ? ` 等${medItems.length}种` : ''}`
    }
    const treatment = String(record?.treatment || '').trim()
    if (treatment) return `医嘱：${treatment}`
    const complaint = String(record?.chiefComplaint || '').trim()
    if (complaint && complaint !== title) return complaint
    return String(record?.notes || '').trim()
  }

  const recText = String(record?.recommendations || '').trim()
  if (recText) return `建议：${recText}`
  return String(record?.notes || '').trim()
}

function cardExtraAdviceLine(record: Record<string, any>, index: number): string {
  const kind = recordKindOf(record)
  if (kind !== 'medical') return ''
  const medItems = detailMedicationItems(record)
  if (medItems.length === 0) return ''
  const treatment = String(record?.treatment || '').trim()
  if (treatment) return `医嘱：${treatment}`
  const title = recordSummary(record, index).title
  const complaint = String(record?.chiefComplaint || '').trim()
  if (complaint && complaint !== title) return complaint
  return ''
}

function cardSecondaryLine(record: Record<string, any>, index: number): string {
  return cardPrimaryDetailLine(record, index)
}

function shouldShowCardFooter(record: Record<string, any>): boolean {
  return Boolean(
    attachmentList(record).length > 0 ||
    record?.followUpDate,
  )
}

// ── 有事置顶、无事隐身 & 精准疗程日历提醒 ──────────────────────────────
const pendingFollowUpsAll = computed(() => {
  const today = todayDateText()
  const list: Array<{
    recordId: string
    kind: 'medical' | 'checkup'
    followUpDate: string
    diagnosis: string
    hospitalName: string
    urgencyText: string
  }> = []

  for (const r of draftRecords.value) {
    const kind = recordKindOf(r) as 'medical' | 'checkup'
    if (!isFollowUpPendingOnDate(r?.followUpDate, today, kind, r?.status)) continue
    const fDate = String(r?.followUpDate || '').slice(0, 10)
    const noun = kind === 'checkup' ? '复查' : '复诊'
    let urgencyText = `待${noun}`
    if (fDate < today) urgencyText = `已过${noun}日`
    else if (fDate === today) urgencyText = `今天${noun}`
    list.push({
      recordId: String(r?.id || r?.__localId || ''),
      kind,
      followUpDate: fDate,
      diagnosis: String(
        kind === 'checkup'
          ? r?.findings || '体检复查'
          : r?.diagnosis || r?.chiefComplaint || '看病复诊',
      ).trim(),
      hospitalName: String(r?.hospitalName || '').trim(),
      urgencyText,
    })
  }

  return list.sort((a, b) => a.followUpDate.localeCompare(b.followUpDate))
})

const reminderFollowUpItems = computed(() => {
  const today = todayDateText()
  const focus = reminderFocusRecord.value
  if (focus) {
    const kind = recordKindOf(focus) as 'medical' | 'checkup'
    const fDate = String(focus?.followUpDate || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fDate)) return []
    const noun = kind === 'checkup' ? '复查' : '复诊'
    return [{
      recordId: String(focus?.id || 'focus'),
      kind,
      followUpDate: fDate,
      diagnosis: String(
        kind === 'checkup'
          ? focus?.findings || '体检复查'
          : focus?.diagnosis || focus?.chiefComplaint || '看病复诊',
      ).trim(),
      hospitalName: String(focus?.hospitalName || '').trim(),
      urgencyText: fDate === today ? `今天${noun}` : fDate < today ? `已过${noun}日` : `待${noun}`,
    }]
  }
  return pendingFollowUpsAll.value
})

interface ReminderMedScheduleItem {
  key: string
  name: string
  mode: string
  freq: 1 | 2 | 3
  days: number
  startDate: string
  endDate: string
  times: string[]
  courseLabel: string
}

function hasRemindableMeds(record: Record<string, any> | null | undefined): boolean {
  if (!record) return false
  return detailMedicationItems(record).some((item) => shouldIncludeMedInHomeReminder(item))
}

function buildActiveMedSchedules(records: Record<string, any>[], ignoreExpiry = false): ReminderMedScheduleItem[] {
  const today = todayDateText()
  const out: ReminderMedScheduleItem[] = []
  const seen = new Set<string>()

  for (const rec of records) {
    if (recordKindOf(rec) !== 'medical') continue
    if (!ignoreExpiry && rec?.status === 'RECOVERED') continue
    const visitDate = String(rec?.visitDate || '').slice(0, 10) || today
    const items = detailMedicationItems(rec)
    for (const item of items) {
      // 院内打针（IN_CLINIC）与按需用药（AS_NEEDED）任何场景都不应进入居家定时提醒与手机日历，避免重复喂药
      if (!shouldIncludeMedInHomeReminder(item)) {
        continue
      }
      if (!ignoreExpiry && !isMedicationActiveOnDate(item, today, visitDate, rec?.status)) {
        continue
      }
      const key = `${rec?.id || 'focus'}:${item.name.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)

      const override = reminderMedOverrides.value[key] || {}
      const mode = String(item.mode || 'DAILY')
      const freq = (item.freq === 1 || item.freq === 2 || item.freq === 3 ? item.freq : 1) as 1 | 2 | 3
      const defaultDays = mode === 'LONG_TERM' ? 30 : 7
      const days = override.days ?? (item.days && item.days > 0 ? item.days : defaultDays)
      const course = resolveMedicationCourseDates(
        { ...item, days },
        item.startDate || visitDate || today,
      )
      const startDate = course.startDate || today
      const endDate = course.endDate || startDate
      const defaultTimes = item.times && item.times.length > 0
        ? item.times
        : defaultMedicationTimesForFreq(freq)
      const times = override.times && override.times.length > 0 ? override.times : defaultTimes
      const courseLabel =
        mode === 'EVERY_OTHER_DAY'
          ? `隔天 1 次 · 共 ${days} 天（${startDate.slice(5)} 至 ${endDate.slice(5)}）`
          : mode === 'LONG_TERM'
            ? `长期维持 · 本轮先设 ${days} 天提醒（${startDate.slice(5)} 至 ${endDate.slice(5)}）`
            : `共 ${days} 天 · ${startDate.slice(5)} 至 ${endDate.slice(5)} 停`

      out.push({
        key,
        name: item.name,
        mode,
        freq,
        days,
        startDate,
        endDate,
        times,
        courseLabel,
      })
    }
  }
  return out
}

const activeMedSchedulesAll = computed(() => buildActiveMedSchedules(draftRecords.value, false))

const reminderMedSchedules = computed(() => (
  reminderFocusRecord.value
    ? buildActiveMedSchedules([reminderFocusRecord.value], true)
    : activeMedSchedulesAll.value
))

const hasPendingFollowUpOrMeds = computed(() => (
  pendingFollowUpsAll.value.length > 0 || activeMedSchedulesAll.value.length > 0
))

const pendingBannerSummary = computed(() => {
  const parts: string[] = []
  const nearest = pendingFollowUpsAll.value[0]
  if (nearest) {
    const noun = nearest.kind === 'checkup' ? '复查' : '复诊'
    parts.push(`${nearest.followUpDate.slice(5)} ${noun}`)
  }
  const medCount = activeMedSchedulesAll.value.length
  if (medCount > 0) {
    parts.push(`${medCount} 种药在吃`)
  }
  return parts.join(' · ')
})

const reminderDrawerTitle = computed(() => (
  reminderFocusRecord.value ? '复诊与用药提醒' : '近期复诊与用药提醒'
))

function openReminderManager(record: Record<string, any> | null) {
  dismissPostSavePrompt()
  reminderFocusRecord.value = record
  reminderDrawerVisible.value = true
}

function dismissPostSavePrompt() {
  if (postSavePromptTimer) {
    clearTimeout(postSavePromptTimer)
    postSavePromptTimer = null
  }
  postSavePromptRecord.value = null
}

function openReminderFromPostSave() {
  const target = postSavePromptRecord.value
  dismissPostSavePrompt()
  openReminderManager(target)
}

function maybeShowPostSaveReminderPrompt(
  savedRecord?: Record<string, any>,
  savedType?: HealthRecordType,
) {
  const prev = preSaveScheduleSnapshot.value
  preSaveScheduleSnapshot.value = null
  if (!savedRecord || (savedType !== 'medical' && savedType !== 'checkup')) return

  const nextFollowUp = String(savedRecord?.followUpDate || '').slice(0, 10)
  const nextMeds = savedType === 'medical' ? detailMedications(savedRecord) : []

  // 普通改字保存静默完成，不强弹提醒抽屉；仅新增/改动复诊或复查日，或新增用药时给轻提示条
  const prevFollowUp = prev?.followUpDate || ''
  const prevMedSet = new Set((prev?.medNames || []).map((n) => n.toLowerCase()))
  const followUpAddedOrChanged = Boolean(nextFollowUp && nextFollowUp !== prevFollowUp)
  const medAdded = nextMeds.some((name) => !prevMedSet.has(name.toLowerCase()))

  if (!followUpAddedOrChanged && !medAdded) return

  dismissPostSavePrompt()
  postSavePromptRecord.value = savedRecord
  postSavePromptTimer = setTimeout(() => {
    postSavePromptRecord.value = null
    postSavePromptTimer = null
  }, 6000)
}

function reminderDaysIndex(days: number): number {
  const idx = REMINDER_DAYS_VALUES.indexOf(days)
  return idx >= 0 ? idx : 2
}

function onReminderMedDaysChange(key: string, event: any) {
  const picked = REMINDER_DAYS_VALUES[Number(event?.detail?.value)]
  if (!picked) return
  const cur = reminderMedOverrides.value[key] || {}
  reminderMedOverrides.value = {
    ...reminderMedOverrides.value,
    [key]: { ...cur, days: picked },
  }
}

function onReminderMedTimeChange(key: string, slotIndex: number, event: any) {
  const nextVal = String(event?.detail?.value || '').trim()
  if (!nextVal) return
  const target = reminderMedSchedules.value.find((m) => m.key === key)
  if (!target) return
  const nextTimes = [...target.times]
  nextTimes[slotIndex] = nextVal
  const cur = reminderMedOverrides.value[key] || {}
  reminderMedOverrides.value = {
    ...reminderMedOverrides.value,
    [key]: { ...cur, times: nextTimes },
  }
}

function onAddFollowUpCalendar(fu: { followUpDate: string; diagnosis: string; hospitalName: string; kind?: 'medical' | 'checkup' }) {
  void addFollowUpPhoneCalendar({
    dogName: props.dogName,
    followUpDate: fu.followUpDate,
    diagnosis: fu.diagnosis,
    hospitalName: fu.hospitalName,
    kind: fu.kind || 'medical',
  })
}

function onAddStructuredMedCalendar(med: ReminderMedScheduleItem) {
  if (med.mode === 'EVERY_OTHER_DAY') {
    uni.showModal({
      title: '隔天用药请手动设置间隔',
      content: `「${med.name}」为隔天 1 次用药。小程序一键写入手机日历目前仅支持每日重复，为避免每天误喂过量，请在手机日历中手动将重复周期设为「每 2 天一次」。`,
      showCancel: false,
      confirmText: '知道了',
    })
    return
  }
  void addMedicationScheduleToPhoneCalendar({
    dogName: props.dogName,
    medicationName: med.name,
    times: med.times,
    days: med.days,
    startDate: med.startDate,
  })
}

function onEnableFollowUpReminder(fu: { followUpDate: string; diagnosis: string; hospitalName: string; kind?: 'medical' | 'checkup' }) {
  const templateId = props.followUpSummary?.templateId || null
  const canUseBeforeDayWechat = Boolean(
    fu.followUpDate && fu.followUpDate.slice(0, 10) > todayDateText(),
  )
  if (templateId && props.dogId && canUseBeforeDayWechat) {
    void requestFollowUpSubscribe({
      dogId: props.dogId,
      templateId,
    }).then((res) => {
      if (res?.accepted) {
        emit('refresh-reminders')
      }
    })
    return
  }
  onAddFollowUpCalendar(fu)
}

async function openDetailAddAttachment() {
  const target = detailRecord.value
  if (!target?.id || !props.dogId || detailAddingAttachment.value || hasSavingRecord.value) return
  const kind = detailKind.value === 'checkup' ? 'checkup' : 'medical'
  const uploadType = kind === 'checkup' ? 'checkup' : 'medical'
  const resolvedCheckupType = kind === 'checkup' ? resolveHealthCheckupTypeValue(target.checkupType) : ''
  const defaultCategory =
    kind === 'checkup'
      ? resolvedCheckupType === 'IMAGING'
        ? 'IMAGING'
        : resolvedCheckupType === 'ALLERGY' || resolvedCheckupType === 'GENETIC'
          ? 'SPECIAL_REPORT'
          : 'LAB_REPORT'
      : 'MEDICAL_DOC'
  const MAX_ATTACHMENTS = 30
  const existingUrls = normalizeHealthAttachmentList(target.attachments)
  const remainingSlots = Math.max(0, MAX_ATTACHMENTS - existingUrls.length)
  if (remainingSlots <= 0) {
    uni.showToast({ title: `单条记录最多保存 ${MAX_ATTACHMENTS} 份资料`, icon: 'none' })
    return
  }

  const cleanupUploadedUrls = (urls: string[]) => {
    const keys = urls
      .map((u) => extractHealthAttachmentKey(u))
      .filter((k): k is string => Boolean(k))
    if (keys.length > 0) {
      void dogApi.cleanupTempHealthAttachments(keys).catch(() => {})
    }
  }

  const appendAndPatch = async (
    uploaded: Array<{ url: string; category: string; fileType?: string; durationSec?: number }>,
  ) => {
    if (uploaded.length === 0) return
    const existingItems = normalizeStructuredAttachmentItems(
      target.attachmentItems,
      existingUrls,
      defaultCategory as any,
    )
    const nextUrls = [...existingUrls]
    const nextItems = [...existingItems]
    for (const item of uploaded) {
      if (!nextUrls.includes(item.url)) {
        nextUrls.push(item.url)
        nextItems.push({
          url: item.url,
          category: item.category as any,
          ...(item.fileType ? { fileType: item.fileType as any } : {}),
          ...(item.durationSec ? { durationSec: item.durationSec } : {}),
        })
      }
    }
    const patchPayload = {
      attachments: nextUrls,
      attachmentItems: nextItems,
    }
    const recordId = String(target.id)
    const res: any =
      kind === 'checkup'
        ? await dogApi.healthRecords.checkup.update(props.dogId, recordId, patchPayload as any)
        : await dogApi.healthRecords.medical.update(props.dogId, recordId, patchPayload as any)
    if (res?.code !== 0 || !res?.data) {
      throw new Error(res?.message || '保存失败，请稍后重试')
    }
    emit('record-patched', {
      type: kind,
      record: res.data,
    })
  }

  uni.showActionSheet({
    itemList: ['拍照 / 选照片', '拍症状视频（15秒内）', '从微信聊天选文件'],
    success: async ({ tapIndex }) => {
      if (tapIndex === 0) {
        uni.chooseImage({
          count: Math.min(9, remainingSlots),
          sizeType: [...SCAN_IMAGE_SIZE_TYPE],
          sourceType: ['album', 'camera'],
          success: async (res: any) => {
            const rawPaths = Array.isArray(res?.tempFilePaths) ? res.tempFilePaths : []
            if (rawPaths.length === 0) return
            detailAddingAttachment.value = true
            uni.showLoading({ title: '上传中…', mask: true })
            const uploaded: Array<{ url: string; category: string; fileType?: string }> = []
            try {
              const prepared = await prepareScanImages(rawPaths)
              for (const path of prepared) {
                const fileSize = await readHealthAttachmentFileSize(path)
                const sizeErr = resolveHealthAttachmentFileSizeError(fileSize, 'image')
                if (sizeErr) throw new Error(sizeErr)
                const upRes = await dogApi.uploadHealthAttachment(uploadType, path)
                if (!upRes?.url) {
                  throw new Error('上传失败，请稍后重试')
                }
                uploaded.push({
                  url: String(upRes.url),
                  category: defaultCategory,
                  fileType: 'image',
                })
              }
              await appendAndPatch(uploaded)
              uni.hideLoading()
              uni.showToast({ title: '已补充到记录', icon: 'success' })
            } catch (err: any) {
              cleanupUploadedUrls(uploaded.map((item) => item.url))
              uni.hideLoading()
              uni.showToast({ title: resolveHealthAttachmentUploadErrorMessage(err), icon: 'none' })
            } finally {
              detailAddingAttachment.value = false
            }
          },
        })
        return
      }

      if (tapIndex === 1) {
        uni.chooseVideo({
          sourceType: ['camera', 'album'],
          maxDuration: 15,
          compressed: true,
          success: async (res: any) => {
            const tempPath = String(res?.tempFilePath || '').trim()
            if (!tempPath) return
            const durationSec = Number(res?.duration || 0)
            const durErr = resolveHealthVideoDurationError(durationSec)
            if (durErr) {
              uni.showToast({ title: durErr, icon: 'none' })
              return
            }
            const fileSize = Number(res?.size || 0) || (await readHealthAttachmentFileSize(tempPath))
            const sizeErr = resolveHealthAttachmentFileSizeError(fileSize, 'video')
            if (sizeErr) {
              uni.showToast({ title: sizeErr, icon: 'none' })
              return
            }
            detailAddingAttachment.value = true
            uni.showLoading({ title: '上传视频…', mask: true })
            const uploadedUrls: string[] = []
            try {
              const upRes = await dogApi.uploadHealthAttachment(
                uploadType,
                tempPath,
                ['symptom_clip', 'mp4'].join('.'),
              )
              if (!upRes?.url) {
                throw new Error('视频上传失败，请稍后重试')
              }
              uploadedUrls.push(String(upRes.url))
              await appendAndPatch([{
                url: String(upRes.url),
                category: 'SYMPTOM_VIDEO',
                fileType: 'video',
                durationSec: durationSec > 0 ? Math.max(1, Math.round(durationSec)) : undefined,
              }])
              uni.hideLoading()
              uni.showToast({ title: '视频已补充到记录', icon: 'success' })
            } catch (err: any) {
              cleanupUploadedUrls(uploadedUrls)
              uni.hideLoading()
              uni.showToast({ title: resolveHealthAttachmentUploadErrorMessage(err), icon: 'none' })
            } finally {
              detailAddingAttachment.value = false
            }
          },
        })
        return
      }

      const chooseMsg = (uni as any).chooseMessageFile
      if (typeof chooseMsg !== 'function') {
        uni.showToast({ title: '请在微信客户端使用该功能', icon: 'none' })
        return
      }
      chooseMsg({
        count: Math.min(5, remainingSlots),
        type: 'all',
        success: async (res: any) => {
          const files = Array.isArray(res?.tempFiles) ? res.tempFiles : []
          if (files.length === 0) return
          detailAddingAttachment.value = true
          uni.showLoading({ title: '上传中…', mask: true })
          const uploaded: Array<{ url: string; category: string; fileType?: string; durationSec?: number }> = []
          try {
            for (const f of files) {
              const path = String(f?.path || '').trim()
              const name = String(f?.name || '').trim()
              if (!path) continue
              const previewType = resolveHealthAttachmentPreviewType(name || path)
              const isVid = previewType === 'video' || isHealthVideoAttachment(name || path)
              const selectionKind = isVid ? 'video' : previewType === 'image' ? 'image' : 'document'
              const selErr = resolveHealthAttachmentSelectionError(selectionKind, name || path)
              if (selErr) throw new Error(selErr)
              const size = Number(f?.size || 0) || (await readHealthAttachmentFileSize(path))
              const sizeErr = resolveHealthAttachmentFileSizeError(size, selectionKind)
              if (sizeErr) throw new Error(sizeErr)
              let durationSec: number | undefined
              if (isVid) {
                const info: any = await new Promise((resolve) => {
                  const getInfo = (uni as any).getVideoInfo
                  if (typeof getInfo !== 'function') {
                    resolve(null)
                    return
                  }
                  getInfo({
                    src: path,
                    success: (v: any) => resolve(v),
                    fail: () => resolve(null),
                  })
                })
                const rawDur = Number(info?.duration || 0)
                if (rawDur > 0) {
                  const durErr = resolveHealthVideoDurationError(rawDur)
                  if (durErr) throw new Error(durErr)
                  durationSec = Math.max(1, Math.round(rawDur))
                }
              }
              const upRes = await dogApi.uploadHealthAttachment(
                uploadType,
                path,
                name || undefined,
              )
              if (!upRes?.url) {
                throw new Error('上传失败，请稍后重试')
              }
              const resolvedFileType = isVid
                ? 'video'
                : previewType === 'image'
                  ? 'image'
                  : isHealthDocumentPreviewType(previewType)
                    ? previewType
                    : undefined
              uploaded.push({
                url: String(upRes.url),
                category: isVid ? 'SYMPTOM_VIDEO' : defaultCategory,
                ...(resolvedFileType ? { fileType: resolvedFileType } : {}),
                ...(durationSec ? { durationSec } : {}),
              })
            }
            await appendAndPatch(uploaded)
            uni.hideLoading()
            uni.showToast({ title: '资料已补充到记录', icon: 'success' })
          } catch (err: any) {
            cleanupUploadedUrls(uploaded.map((item) => item.url))
            uni.hideLoading()
            uni.showToast({ title: resolveHealthAttachmentUploadErrorMessage(err), icon: 'none' })
          } finally {
            detailAddingAttachment.value = false
          }
        },
      })
    },
  })
}

function visitCardClasses(record: Record<string, any>): string[] {
  const kind = recordKindOf(record)
  const classes = [`visit-card--${kind}`]
  if (kind === 'medical' && record?.status === 'RECOVERED') {
    classes.push('visit-card--recovered')
  }
  if (kind === 'checkup' && isImagingOnly(record)) {
    classes.push('visit-card--imaging')
  }
  return classes
}

function imagingOnlyText(record: Record<string, any>): string {
  const count = attachmentList(record).length
  const note = String(record?.notes || '').trim()
  const prefix = note ? `${note} · ` : ''
  return `${prefix}已留档 ${count} 份影像原件，未填写文字结论。点缩略图可直接全屏给医生查看。`
}

function attachmentStripLabel(record: Record<string, any>): string {
  const list = attachmentList(record)
  const noun = recordKindOf(record) === 'checkup' ? '报告原件' : '病历原件'
  return list.length > 4 ? `共 ${list.length} 份${noun}` : `${list.length} 份${noun}`
}

function openRecordDetail(record: Record<string, any>, index: number) {
  if (!isVisitMode.value) {
    toggleRecordExpanded(index)
    return
  }
  detailRecordKey.value = recordKey(record, index)
}

function closeDetailDrawer() {
  detailRecordKey.value = null
}

function openEditFromDetail() {
  if (!detailRecord.value) return
  const target = detailRecord.value
  closeDetailDrawer()
  void openEditRecord(target)
}

function openReminderFromDetail() {
  if (!detailRecord.value) return
  const target = detailRecord.value
  closeDetailDrawer()
  openReminderManager(target)
}

function followUpFromDetail() {
  if (!detailRecord.value) return
  const target = detailRecord.value
  closeDetailDrawer()
  void openFollowUpFromRecord(target)
}

function shareFromDetail() {
  if (!detailRecord.value?.id || !props.dogId) return
  const recordId = String(detailRecord.value.id)
  closeDetailDrawer()
  uni.navigateTo({
    url: `/pages/dog-health/share?dogId=${encodeURIComponent(props.dogId)}&name=${encodeURIComponent(props.dogName || '')}&recordId=${encodeURIComponent(recordId)}`,
  })
}

function collapsedDetailText(record: Record<string, any>, index: number): string {
  return cardSecondaryLine(record, index)
}

function recordExpandedTitle(record: Record<string, any>, index: number): string {
  if (recordKindOf(record) === 'checkup' && isImagingOnly(record)) {
    return '影像资料留档'
  }
  return recordSummary(record, index).title
}

function readOnlyRows(
  record: Record<string, any>,
  index: number,
): Array<{ key: string; label: string; text: string; rich?: 'lab' }> {
  const kind = recordKindOf(record)
  const title = recordExpandedTitle(record, index)
  const rows: Array<{ key: string; label: string; text: string; rich?: 'lab' }> = []

  const pushIfFilled = (key: string, label: string, raw: unknown, rich?: 'lab') => {
    const text = Array.isArray(raw)
      ? raw.map((item) => String(item || '').trim()).filter(Boolean).join('、')
      : String(raw ?? '').trim()
    if (!text) return
    rows.push({ key, label, text, rich })
  }

  if (kind === 'medical') {
    pushIfFilled('hospitalName', '就诊医院', record?.hospitalName)
    const diag = String(record?.diagnosis || '').trim()
    if (diag && diag !== title) {
      pushIfFilled('diagnosis', '医生诊断', diag)
    }
    const complaint = String(record?.chiefComplaint || '').trim()
    if (complaint && complaint !== title) {
      pushIfFilled('chiefComplaint', '症状', complaint)
    }
    pushIfFilled('treatment', '医嘱', record?.treatment)
    const medLabels = detailMedicationItems(record).map(formatMedicationCompactLabel)
    pushIfFilled('medications', '用药', medLabels)
    pushIfFilled('exams', '检查项目', record?.exams)
    pushIfFilled('vitals', '体征', record?.vitals)
    pushIfFilled('labValues', '化验数据', record?.labValues, 'lab')
    pushIfFilled('notes', '补充说明', record?.notes)
    pushIfFilled('followUpDate', '复诊日期', String(record?.followUpDate || '').slice(0, 10))
    return rows
  }

  pushIfFilled('hospitalName', '检查医院', record?.hospitalName)
  const checkTypeLabel = formatHealthCheckupTypeLabel(record?.checkupType)
  if (checkTypeLabel && checkTypeLabel !== title) {
    pushIfFilled('checkupTypeLabel', '检查类型', checkTypeLabel)
  }
  const findings = String(record?.findings || '').trim()
  if (findings && findings !== title) {
    pushIfFilled('findings', '检查结论', findings)
  }
  pushIfFilled('recommendations', '医生建议', record?.recommendations)
  pushIfFilled('followUpDate', '复查日期', String(record?.followUpDate || '').slice(0, 10))
  pushIfFilled('labValues', '化验数据', record?.labValues, 'lab')
  pushIfFilled('notes', '补充说明', record?.notes)
  return rows
}

function recordDateText(record: Record<string, any>, index: number): string {
  const kind = isVisitMode.value ? resolveHealthVisitKind(record) : null
  const key = kind
    ? getHealthVisitFieldConfig(kind).dateKey
    : fieldConfigForRecord(record).primary.key === 'recordDate'
      ? 'recordDate'
      : ''
  const visitDate = kind ? String(record?.[key] || '').trim() : ''
  if (visitDate) return visitDate.slice(0, 10)

  const fallback = String(record?.recordDate || record?.date || '').trim()
  if (fallback) return fallback.slice(0, 10)

  return isSavedRecord(record, index) ? '未填日期' : '新记录'
}

function recordSummary(record: Record<string, any>, index: number) {
  const summary = isVisitMode.value
    ? buildHealthVisitSummary(resolveHealthVisitKind(record), record)
    : buildHealthRecordSummary(baseType.value, record)
  if (!isSavedRecord(record, index) && summary.title.startsWith('未填写')) {
    return {
      title: '新记录',
      detail: '点击查看后补充本条记录内容',
    }
  }
  return summary
}

function isRecordExpanded(record: Record<string, any>, index: number) {
  return expandedRecordKey.value === recordKey(record, index)
}

function toggleRecordExpanded(index: number) {
  const record = visibleRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  expandedRecordKey.value = expandedRecordKey.value === key ? null : key
}

function isEditingRecord(record: Record<string, any>): boolean {
  return Boolean(
    editorVisible.value &&
    record?.id &&
    editorRecord.value?.id &&
    String(editorRecord.value.id) === String(record.id),
  )
}

async function onQuickStatusTap(record: Record<string, any>, status: 'TREATING' | 'CHRONIC' | 'RECOVERED') {
  if (!record?.id || props.statusUpdatingId === record.id) return
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (isEditingRecord(record)) {
    uni.showToast({ title: '正在编辑这条记录，请在编辑页改状态', icon: 'none' })
    return
  }
  if (record.status === status) {
      return
  }
  if (status === 'RECOVERED') {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '标记为已痊愈？',
        content: '标记后将同步结束该病历的待复诊与用药提醒。',
        confirmText: '确认痊愈',
        cancelText: '再想想',
        success: (res: any) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      })
    })
    if (!confirmed) return
  }
  emit('update-status', { record: stripLocalFields(record), status })
}

// ── 独立录入 / 编辑卡入口 ────────────────────────────────────────────────
function scrollToAnchor(id: string, attempt = 0) {
  nextTick(() => {
    const query = componentInstance
      ? uni.createSelectorQuery().in(componentInstance)
      : uni.createSelectorQuery()
    query.select(`#${id}`).boundingClientRect()
    query.selectViewport().scrollOffset()
    query.exec((res) => {
      const rect = res && res[0]
      const viewport = res && res[1]
      if (!rect || !viewport) {
        if (attempt < 6) {
          setTimeout(() => scrollToAnchor(id, attempt + 1), 60)
        }
        return
      }
      const top = Math.max(0, rect.top + viewport.scrollTop - 16)
      uni.pageScrollTo({ scrollTop: top, duration: 200 })
    })
  })
}

async function confirmDiscardCurrentEditor(): Promise<boolean> {
  if (!editorVisible.value) return true
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return false
  }
  if (!editorDirty.value) return true
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '放弃未保存的内容？',
      content: '当前录入卡里有内容还没点「保存这条记录」，继续操作会丢掉这些修改。',
      confirmText: '放弃',
      cancelText: '继续编辑',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (confirmed) {
    editorRef.value?.cleanupSessionUploads?.()
  }
  return confirmed
}

async function confirmDiscardWorkbench(): Promise<boolean> {
  if (!workbenchVisible.value) return true
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '放弃当前核对中的识别结果？',
      content: '当前识别结果尚未保存，继续操作将关闭核对台并清理临时原件。',
      confirmText: '确认放弃',
      cancelText: '继续核对',
      confirmColor: '#b42318',
      success: (res: any) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (confirmed) {
    onWorkbenchDiscard()
  }
  return confirmed
}

async function confirmDiscardTransientWork(): Promise<boolean> {
  if (!(await confirmDiscardCurrentEditor())) return false
  if (!(await confirmDiscardWorkbench())) return false
  return true
}

async function openFollowUpFromRecord(sourceRecord: Record<string, any>) {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!(await confirmDiscardTransientWork())) return

  const originDate = String(sourceRecord?.visitDate || '').slice(0, 10)
  const originDiag = String(sourceRecord?.diagnosis || sourceRecord?.chiefComplaint || '').trim()
  const label = [originDate, originDiag].filter(Boolean).join(' · ') || '上次看病记录'
  const rootParentId =
    typeof sourceRecord?.parentRecordId === 'string' && sourceRecord.parentRecordId.trim()
      ? sourceRecord.parentRecordId.trim()
      : typeof sourceRecord?.id === 'string' && sourceRecord.id.trim()
        ? sourceRecord.id.trim()
        : null

  scanDraftQueue.value = []
  pendingDeleteId.value = ''
  editorKind.value = 'medical'
  editorRecord.value = {
    visitDate: todayDateText(),
    hospitalName: sourceRecord?.hospitalName || '',
    diagnosis: originDiag,
    chiefComplaint: sourceRecord?.chiefComplaint || '',
    medications: Array.isArray(sourceRecord?.medications)
      ? sourceRecord.medications.join('、')
      : (sourceRecord?.medications || ''),
    medicationItems: Array.isArray(sourceRecord?.medicationItems)
      ? sourceRecord.medicationItems.map((m: any) => ({ ...m }))
      : undefined,
    status: 'TREATING',
    followUpDate: '',
    attachments: [],
    parentRecordId: rootParentId,
    __followUpFromLabel: label,
  }
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
}

async function addRecord(lockedKind?: 'medical' | 'checkup') {
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }

  if (!isVisitMode.value) {
    const nextRecord = createHealthRecordDraft(baseType.value)
    draftRecords.value.push(nextRecord)
    expandedRecordKey.value = nextRecord.__localId || null
    return
  }

  if (!(await confirmDiscardTransientWork())) return

  scanDraftQueue.value = []
  pendingDeleteId.value = ''
  editorKind.value = lockedKind || (activeVisitFilter.value === 'checkup' ? 'checkup' : (props.visitKind || 'medical'))
  editorRecord.value = null
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
}

async function openManualMenu() {
  // 2026-12-15：左键「手动填写」直开专注编辑抽屉，不再弹三选一中间菜单
  await addRecord()
}

function openWechatPasteModal() {
  pasteText.value = ''
  pasteModalVisible.value = true
}

function closeWechatPasteModal() {
  if (extractingText.value) return
  pasteModalVisible.value = false
}

function onPasteInput(event: any) {
  pasteText.value = String(event?.detail?.value ?? '')
}

function cleanupNoTextTempUploads() {
  const keys = noTextUrls.value
    .map((u) => extractHealthAttachmentKey(u))
    .filter((k): k is string => Boolean(k))
  noTextUrls.value = []
  noTextPreviews.value = []
  if (keys.length > 0) {
    void dogApi.cleanupTempHealthAttachments(keys).catch(() => {})
  }
}

function onNoTextReady(payload: {
  urls: string[]
  previews: string[]
  isDocument: boolean
  note: string
  ignoredNote: string
}) {
  scanActive.value = false
  noTextUrls.value = [...payload.urls]
  noTextPreviews.value = [...payload.previews]
  noTextIsDocument.value = payload.isDocument
  noTextCheckupType.value = payload.isDocument ? 'ROUTINE' : 'IMAGING'
  noTextDate.value = todayDateText()
  noTextHospital.value = ''
  noTextNote.value = payload.note || ''
  noTextIgnoredNote.value = payload.ignoredNote || ''
  noTextSheetVisible.value = true
}

function selectNoTextScenario(val: string) {
  noTextCheckupType.value = val
}

function onNoTextDateChange(event: any) {
  noTextDate.value = String(event?.detail?.value || '')
}

function onNoTextHospitalInput(event: any) {
  noTextHospital.value = String(event?.detail?.value ?? '')
}

function onNoTextNoteInput(event: any) {
  noTextNote.value = String(event?.detail?.value ?? '')
}

function cancelNoTextSheet() {
  if (hasSavingRecord.value) return
  cleanupNoTextTempUploads()
  noTextSheetVisible.value = false
  noTextNote.value = ''
  noTextHospital.value = ''
  noTextIgnoredNote.value = ''
  scanRef.value?.reset?.()
}

function saveNoTextAsCheckup() {
  if (hasSavingRecord.value || noTextUrls.value.length === 0) return
  const chosenType = noTextCheckupType.value || 'IMAGING'
  const cat = chosenType === 'IMAGING' ? 'IMAGING' : 'LAB_REPORT'
  const payload = {
    checkupDate: noTextDate.value || todayDateText(),
    checkupType: chosenType,
    hospitalName: noTextHospital.value.trim(),
    findings: '',
    recommendations: '',
    notes: noTextNote.value.trim(),
    entrySource: 'REPORT_AI',
    attachments: [...noTextUrls.value],
    attachmentItems: noTextUrls.value.map((url) => ({ url, category: cat })),
  }
  const key = `notext-${Date.now()}`
  pendingNoTextSaveKey.value = key
  preSaveScheduleSnapshot.value = { followUpDate: '', medNames: [] }
  emit('save-record', {
    type: 'checkup',
    record: payload,
    recordKey: key,
  })
}

async function submitWechatText() {
  if (extractingText.value) return
  const text = pasteText.value.trim()
  if (text.length < 4) {
    uni.showToast({ title: '请先粘贴医生微信文字内容', icon: 'none' })
    return
  }

  extractingText.value = true
  uni.showLoading({ title: '识别中…', mask: true })
  try {
    const res: any = await dogApi.extractHealthText({ text, documentType: 'AUTO' })
    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '文字提取失败')
    }
    const docType = String(res.data.documentType || '').toUpperCase()
    if (docType === 'VACCINE_BOOK' || docType === 'ANTIBODY_REPORT') {
      throw new Error('这段文字看起来像疫苗/抗体记录，请去「疫苗」板块记录')
    }
    const list = Array.isArray(res.data.drafts) ? res.data.drafts : []
    if (list.length === 0) {
      throw new Error('未从文字中识别到有效看病或检查信息，可改用手动填写')
    }

    pasteModalVisible.value = false
    pasteText.value = ''
    const isCheckupDoc =
      docType === 'CHECKUP_REPORT' ||
      docType === 'ALLERGY_REPORT' ||
      docType === 'GENETIC_REPORT'
    const resolved: 'MEDICAL_RECORD' | 'CHECKUP_REPORT' =
      isCheckupDoc ? 'CHECKUP_REPORT' : 'MEDICAL_RECORD'
    const groupType =
      docType === 'ALLERGY_REPORT' || docType === 'GENETIC_REPORT'
        ? docType
        : resolved
    scanRef.value?.reset?.()
    workbenchSourceKind.value = 'wechat'
    workbenchGroups.value = [{ type: groupType, drafts: list }]
    workbenchInitialType.value = resolved
    workbenchPageOutcomes.value = []
    workbenchNameMismatch.value = ''
    workbenchDoubtWarnings.value = []
    workbenchIgnoredNote.value = ''
    workbenchAppendError.value = ''
    workbenchUploadedUrls.value = []
    editorServerError.value = ''
    workbenchVisible.value = true
  } catch (error: any) {
    uni.showToast({ title: error?.message || '提取失败', icon: 'none', duration: 2800 })
  } finally {
    extractingText.value = false
    uni.hideLoading()
  }
}

function openAddMenu() {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  uni.showActionSheet({
    itemList: [
      '拍单子',
      '拍症状视频（15秒内）',
      '传微信文件',
      '粘医嘱',
      '手动填',
    ],
    success: ({ tapIndex }) => {
      if (tapIndex === 0) {
        void startScan(['album', 'camera'])
      } else if (tapIndex === 1) {
        void quickAddSymptomVideo()
      } else if (tapIndex === 2) {
        void startDocumentScan()
      } else if (tapIndex === 3) {
        openWechatPasteModal()
      } else if (tapIndex === 4) {
        void addRecord()
      }
    },
  })
}

async function quickAddSymptomVideo() {
  if (quickVideoUploading.value || hasUploadingRecords.value) return
  if (!(await confirmDiscardTransientWork())) return
  uni.chooseVideo({
    sourceType: ['camera', 'album'],
    maxDuration: 15,
    compressed: true,
    success: async (res: any) => {
      const tempPath = String(res?.tempFilePath || '').trim()
      if (!tempPath) return
      const durationSec = Number(res?.duration || 0)
      const durErr = resolveHealthVideoDurationError(durationSec)
      if (durErr) {
        uni.showToast({ title: durErr, icon: 'none' })
        return
      }
      const fileSize = Number(res?.size || 0) || (await readHealthAttachmentFileSize(tempPath))
      const sizeErr = resolveHealthAttachmentFileSizeError(fileSize, 'video')
      if (sizeErr) {
        uni.showToast({ title: sizeErr, icon: 'none' })
        return
      }
      quickVideoUploading.value = true
      uni.showLoading({ title: '上传视频…', mask: true })
      try {
        const upRes = await dogApi.uploadHealthAttachment(
          'medical',
          tempPath,
          ['symptom_clip', 'mp4'].join('.'),
        )
        if (!upRes?.url) {
          throw new Error('视频上传失败，请稍后重试')
        }
        const videoUrl = String(upRes.url)
        scanDraftQueue.value = []
        pendingDeleteId.value = ''
        editorKind.value = 'medical'
        editorRecord.value = {
          visitDate: todayDateText(),
          chiefComplaint: '',
          attachments: [videoUrl],
          attachmentItems: [{
            url: videoUrl,
            category: 'SYMPTOM_VIDEO',
            fileType: 'video',
            ...(durationSec > 0 ? { durationSec: Math.max(1, Math.round(durationSec)) } : {}),
          }],
          __sessionUploadedUrls: [videoUrl],
        }
        editorServerError.value = ''
        pendingEditorSaveKey.value = ''
        uni.hideLoading()
        editorVisible.value = true
      } catch (err: any) {
        uni.hideLoading()
        uni.showToast({ title: resolveHealthAttachmentUploadErrorMessage(err), icon: 'none' })
      } finally {
        quickVideoUploading.value = false
      }
    },
  })
}

function openScanMenu() {
  openAddMenu()
}

async function openEditRecord(record: Record<string, any>) {
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (props.statusUpdatingId && props.statusUpdatingId === record?.id) {
    uni.showToast({ title: '状态更新中，请稍候', icon: 'none' })
    return
  }
  if (hasUploadingRecords.value) {
    uni.showToast({ title: '附件上传中，请稍候', icon: 'none' })
    return
  }
  if (editorVisible.value && editorRecord.value?.id && editorRecord.value.id === record?.id) {
    scrollToAnchor('hr-anchor-editor')
    return
  }
  if (!(await confirmDiscardTransientWork())) return

  scanDraftQueue.value = []
  pendingDeleteId.value = ''
  editorKind.value = resolveHealthVisitKind(record)
  editorRecord.value = stripLocalFields(record)
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
}

function closeEditor() {
  editorVisible.value = false
  editorRecord.value = null
  editorDirty.value = false
  editorUploading.value = false
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  pendingDeleteId.value = ''
  scanDraftQueue.value = []
}

function onEditorDirtyChange(dirty: boolean) {
  editorDirty.value = dirty
}

function onEditorUploadingChange(uploading: boolean) {
  editorUploading.value = uploading
}

function onEditorSave(payload: Record<string, any>, recordId: string, kind: 'medical' | 'checkup' = editorKind.value) {
  const prev = editorRecord.value
  preSaveScheduleSnapshot.value = prev?.id
    ? {
        followUpDate: String(prev.followUpDate || '').slice(0, 10),
        medNames: detailMedications(prev),
      }
    : { followUpDate: '', medNames: [] }
  const key = recordId || buildHealthRecordFocusIdentity(kind, payload) || `new-${Date.now()}`
  pendingEditorSaveKey.value = key
  editorServerError.value = ''
  emit('save-record', {
    type: kind,
    record: stripLocalFields(payload),
    recordKey: key,
  })
}

function onEditorConvert(payload: {
  sourceType: 'medical' | 'checkup'
  sourceId: string
  targetType: 'medical' | 'checkup'
  record: Record<string, any>
}) {
  const prev = editorRecord.value
  preSaveScheduleSnapshot.value = prev?.id
    ? {
        followUpDate: String(prev.followUpDate || '').slice(0, 10),
        medNames: detailMedications(prev),
      }
    : { followUpDate: '', medNames: [] }
  const key = `convert-${payload.sourceId}`
  pendingEditorSaveKey.value = key
  editorServerError.value = ''
  emit('convert-record', {
    ...payload,
    record: stripLocalFields(payload.record),
    recordKey: key,
  })
}

function onEditorRemove(record: Record<string, any>) {
  if (!record?.id) {
    closeEditor()
    return
  }
  pendingDeleteId.value = String(record.id)
  emit('delete-record', {
    type: editorKind.value,
    record: stripLocalFields(record),
  })
}

// ── 扫描 / 文档识别 ─────────────────────────────────────────────────────
async function startScan(sourceType: ('album' | 'camera')[] = ['album']) {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!(await confirmDiscardTransientWork())) return
  if (editorVisible.value) closeEditor()
  scanActive.value = true
  if (scanRef.value) {
    scanRef.value.startScan?.(sourceType)
    return
  }
  nextTick(() => scanRef.value?.startScan?.(sourceType))
}

async function startDocumentScan() {
  if (hasSavingRecord.value || hasUploadingRecords.value) {
    uni.showToast({ title: hasUploadingRecords.value ? '附件上传中，请稍候' : '记录保存中，请稍候', icon: 'none' })
    return
  }
  if (!(await confirmDiscardTransientWork())) return
  if (editorVisible.value) closeEditor()
  scanActive.value = true
  if (scanRef.value) {
    scanRef.value.startDocumentScan?.()
    return
  }
  nextTick(() => scanRef.value?.startDocumentScan?.())
}

function onWorkbenchReady(payload: {
  groups: { type: string; drafts: Record<string, any>[] }[]
  resolvedDocumentType: string
  pageOutcomes: any[]
  patientNameMismatch: string
  doubtWarnings: { kind: string; pages: number[]; message: string }[]
  ignoredPagesNote: string
  uploadedUrls: string[]
}) {
  scanActive.value = false
  if (workbenchVisible.value && workbenchGroups.value.length > 0) {
    // 补传场景：将新识别到的分组与原件合并进当前工作台，绝不覆盖微信文字或此前已识别的页
    const existingByType = new Map<string, Record<string, any>[]>()
    for (const g of workbenchGroups.value) {
      const key = String(g.type || '').toUpperCase()
      const list = existingByType.get(key) || []
      list.push(...(Array.isArray(g.drafts) ? g.drafts : []))
      existingByType.set(key, list)
    }
    for (const g of payload.groups || []) {
      const key = String(g.type || '').toUpperCase()
      const list = existingByType.get(key) || []
      list.push(...(Array.isArray(g.drafts) ? g.drafts : []))
      existingByType.set(key, list)
    }
    workbenchGroups.value = Array.from(existingByType.entries()).map(([type, drafts]) => ({
      type,
      drafts,
    }))
    const offset = workbenchPageOutcomes.value.length
    const appendedOutcomes = (payload.pageOutcomes || []).map((item, idx) => ({
      ...item,
      index: offset + idx + 1,
    }))
    workbenchPageOutcomes.value = [...workbenchPageOutcomes.value, ...appendedOutcomes]
    if (payload.patientNameMismatch && !workbenchNameMismatch.value) {
      workbenchNameMismatch.value = payload.patientNameMismatch
    }
    workbenchDoubtWarnings.value = [
      ...workbenchDoubtWarnings.value,
      ...(payload.doubtWarnings || []),
    ]
    if (payload.ignoredPagesNote) {
      workbenchIgnoredNote.value = workbenchIgnoredNote.value
        ? `${workbenchIgnoredNote.value}；${payload.ignoredPagesNote}`
        : payload.ignoredPagesNote
    }
    workbenchUploadedUrls.value = Array.from(
      new Set([...workbenchUploadedUrls.value, ...(payload.uploadedUrls || [])]),
    )
    workbenchAppendError.value = ''
    editorServerError.value = ''
    return
  }

  workbenchSourceKind.value = 'scan'
  workbenchGroups.value = payload.groups
  workbenchInitialType.value =
    payload.resolvedDocumentType === 'CHECKUP_REPORT' ||
    payload.resolvedDocumentType === 'IMAGING' ||
    payload.resolvedDocumentType === 'ALLERGY_REPORT' ||
    payload.resolvedDocumentType === 'GENETIC_REPORT'
      ? 'CHECKUP_REPORT'
      : 'MEDICAL_RECORD'
  workbenchPageOutcomes.value = payload.pageOutcomes
  workbenchNameMismatch.value = payload.patientNameMismatch
  workbenchDoubtWarnings.value = payload.doubtWarnings
  workbenchIgnoredNote.value = payload.ignoredPagesNote
  workbenchAppendError.value = ''
  workbenchUploadedUrls.value = payload.uploadedUrls
  editorServerError.value = ''
  workbenchVisible.value = true
}

function onWorkbenchAppendError(message: string) {
  workbenchAppendError.value = message || '补传未能识别，可重试或继续保存已有内容'
}

function onWorkbenchSave(payload: { kind: 'medical' | 'checkup'; record: Record<string, any> }) {
  preSaveScheduleSnapshot.value = { followUpDate: '', medNames: [] }
  const shouldSyncAllergy = Boolean(payload.record?.__syncAllergyToProfile && props.dogId)
  // 必须等主检查记录落库成功后再同步忌口库，避免主保存失败却污染过敏黑名单
  pendingAllergySyncPayload.value = shouldSyncAllergy
    ? buildAllergyReportSyncPayload(payload.record)
    : null
  const key = buildHealthRecordFocusIdentity(payload.kind, payload.record) || `wb-${Date.now()}`
  pendingWorkbenchSaveKey.value = key
  editorServerError.value = ''
  emit('save-record', {
    type: payload.kind,
    record: stripLocalFields(payload.record),
    recordKey: key,
  })
}

function onWorkbenchDiscard() {
  const keys = workbenchUploadedUrls.value
    .map((u) => extractHealthAttachmentKey(u))
    .filter((k): k is string => Boolean(k))
  if (keys.length > 0) {
    void dogApi.cleanupTempHealthAttachments(keys).catch(() => {})
  }
  workbenchVisible.value = false
  workbenchGroups.value = []
  workbenchUploadedUrls.value = []
  workbenchAppendError.value = ''
  scanRef.value?.reset?.()
}

function onWorkbenchAppendScan(source: 'album' | 'camera' | 'pdf' | 'video') {
  scanRef.value?.startMixedAppend?.(source)
}

function onScanned(payload: { drafts: Record<string, any>[]; documentType: string }) {
  if (payload.documentType === 'VACCINE_BOOK') {
    scanActive.value = false
    uni.showToast({ title: '这看起来是疫苗本，请到「疫苗」板块上传', icon: 'none', duration: 3000 })
    return
  }

  scanActive.value = false
  const list = Array.isArray(payload.drafts) ? payload.drafts : []
  if (list.length === 0) return

  const normalized = list.map((draft) => {
    const draftType = String(draft?.__documentType || '').toUpperCase()
    const isCheckupSide = draftType
      ? draftType === 'CHECKUP_REPORT' ||
        draftType === 'IMAGING' ||
        draftType === 'ALLERGY_REPORT' ||
        draftType === 'GENETIC_REPORT'
      : payload.documentType === 'CHECKUP_REPORT' ||
        payload.documentType === 'ALLERGY_REPORT' ||
        payload.documentType === 'GENETIC_REPORT'
    const kind: HealthVisitKind = isCheckupSide ? 'checkup' : 'medical'
    return {
      kind,
      record: normalizeHealthVisitRecord(kind, draft),
    }
  })

  const [first, ...rest] = normalized
  scanDraftQueue.value = rest
  editorKind.value = first.kind
  editorRecord.value = first.record
  editorServerError.value = ''
  pendingEditorSaveKey.value = ''
  editorVisible.value = true
  scrollToAnchor('hr-anchor-editor')
  uni.showToast({
    title: '已填入录入卡，核对后点保存',
    icon: 'none',
  })
}

// ── 列表定位与兼容通用（过敏）分支辅助 ──────────────────────────────────
function savedSnapshot(record: Record<string, any>, index: number) {
  return savedSnapshots.value[recordKey(record, index)] || null
}

function isSavedRecord(record: Record<string, any>, index: number) {
  return Boolean(savedSnapshot(record, index))
}

function isRecordDirty(record: Record<string, any>, index: number) {
  const snapshot = savedSnapshot(record, index)
  if (!snapshot) return true
  return JSON.stringify(stripLocalFields(record)) !== JSON.stringify(snapshot)
}

function isRecordSaving(record: Record<string, any>, index: number) {
  if (!props.savingRecordKey) return false
  return [
    recordKey(record, index),
    record.id,
    buildHealthRecordFocusIdentity(recordKindOf(record), record),
  ].some((value) => value === props.savingRecordKey)
}

function scrollToRecord(index: number) {
  const record = visibleRecords.value[index]
  if (!record) return
  scrollToAnchor(recordAnchorId(record, index))
}

function getFieldConfig(type: HealthRecordType): FieldConfig {
  if (type === 'medical') {
    return {
      primary: { key: 'chiefComplaint', label: '症状或疾病' },
      date: { key: 'visitDate', label: '发病日期' },
      secondary: { key: 'diagnosis', label: '诊断结果' },
      status: { key: 'status', label: '状态', options: getMedicalStatusOptions() },
      notes: { key: 'notes', label: '补充说明' },
    }
  }
  if (type === 'checkup') {
    return {
      primary: { key: 'checkupType', label: '检查类型', options: getHealthCheckupTypeOptions() },
      date: { key: 'checkupDate', label: '检查日期' },
      secondary: null,
      status: null,
      notes: { key: 'notes', label: '检查说明' },
    }
  }
  return {
    primary: { key: 'allergen', label: '过敏原' },
    date: null,
    secondary: null,
    status: null,
    notes: { key: 'notes', label: '过敏反应/说明' },
  }
}

function fieldConfigForRecord(_record: Record<string, any>): FieldConfig {
  return getFieldConfig(baseType.value)
}

const EMPTY_FIELD = { key: '', label: '' }
function dateField(record: Record<string, any>) {
  return fieldConfigForRecord(record).date ?? EMPTY_FIELD
}
function secondaryField(record: Record<string, any>) {
  return fieldConfigForRecord(record).secondary ?? EMPTY_FIELD
}
function statusField(record: Record<string, any>) {
  return fieldConfigForRecord(record).status ?? { ...EMPTY_FIELD, options: [] as HealthCheckupTypeOption[] }
}
function notesField(record: Record<string, any>) {
  return fieldConfigForRecord(record).notes ?? EMPTY_FIELD
}

function readField(record: Record<string, any>, key: string) {
  const value = key ? record?.[key] : ''
  return typeof value === 'string' ? value : (value ?? '')
}

function fieldOptionLabels(options?: HealthCheckupTypeOption[] | null) {
  return (options ?? []).map((option) => option.label)
}

function fieldOptionIndex(
  record: Record<string, any>,
  options: HealthCheckupTypeOption[] | null | undefined,
  key: string,
) {
  const currentValue = readField(record, key)
  const matchedIndex = (options ?? []).findIndex(
    (option) => option.value === currentValue || option.label === currentValue,
  )
  return matchedIndex >= 0 ? matchedIndex : 0
}

function readOptionFieldLabel(
  record: Record<string, any>,
  options: HealthCheckupTypeOption[] | null | undefined,
  key: string,
) {
  const currentValue = readField(record, key)
  const matchedOption = (options ?? []).find(
    (option) => option.value === currentValue || option.label === currentValue,
  )
  return matchedOption?.label || formatHealthCheckupTypeLabel(currentValue)
}

function updateOptionField(
  index: number,
  key: string,
  options: HealthCheckupTypeOption[] | null | undefined,
  value: string | number,
) {
  const optionIndex = Number(value)
  const option = Number.isInteger(optionIndex) ? (options ?? [])[optionIndex] : null
  if (!option) return
  updateTextField(index, key, option.value)
}

function updateTextField(index: number, key: string, value: string) {
  const record = draftRecords.value[index]
  if (!record) return
  draftRecords.value[index] = {
    ...record,
    [key]: value,
  }
}

function toggleLegacyExpanded(index: number) {
  toggleRecordExpanded(index)
}

async function requestTypeChange(type: HealthRecordType) {
  if (type === currentType.value) return
  if (hasSavingRecord.value) {
    uni.showToast({ title: '记录保存中，请稍候', icon: 'none' })
    return
  }
  emit('change-type', type)
}

function saveButtonText(record: Record<string, any>, index: number) {
  return isSavedRecord(record, index) && !isRecordDirty(record, index)
    ? '已保存'
    : '保存这一条'
}

function saveButtonDisabled(record: Record<string, any>, index: number) {
  return props.loading ||
    hasSavingRecord.value ||
    hasUploadingRecords.value ||
    isRecordSaving(record, index) ||
    (isSavedRecord(record, index) && !isRecordDirty(record, index))
}

function secondaryActionText(record: Record<string, any>, index: number) {
  return resolveHealthRecordSecondaryActionText(
    isSavedRecord(record, index),
    isRecordDirty(record, index),
  )
}

function saveRecord(index: number): boolean {
  const record = draftRecords.value[index]
  if (!record) return false
  const validationError = getHealthRecordValidationError(baseType.value, record)
  if (validationError) {
    expandedRecordKey.value = recordKey(record, index)
    scrollToRecord(index)
    uni.showToast({ title: validationError, icon: 'none', duration: 2500 })
    return false
  }
  const key = recordKey(record, index)
  emit('save-record', { type: recordKindOf(record), record: stripLocalFields(record), recordKey: key })
  return true
}

function cancelRecord(index: number) {
  const record = draftRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  const snapshot = savedSnapshot(record, index)
  if (!snapshot) {
    draftRecords.value.splice(index, 1)
    if (expandedRecordKey.value === key) expandedRecordKey.value = null
    return
  }
  draftRecords.value[index] = normalizeDraftRecord(snapshot, key)
  expandedRecordKey.value = null
}

async function removeRecord(index: number) {
  const record = draftRecords.value[index]
  if (!record) return
  const key = recordKey(record, index)
  if (!isSavedRecord(record, index)) {
    draftRecords.value.splice(index, 1)
    if (expandedRecordKey.value === key) expandedRecordKey.value = null
    return
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删除记录',
      content: '删除后将无法恢复，确认继续吗？',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    })
  })
  if (!confirmed) return
  emit('delete-record', { type: recordKindOf(record), record: stripLocalFields(record) })
}

defineExpose({
  startScan,
  startDocumentScan,
  openAddMenu,
  openScanMenu,
  openManualMenu,
  openReminderManager: () => openReminderManager(null),
  unconfirmedDraftCount: () => (
    (workbenchVisible.value ? 1 : 0) +
    (noTextSheetVisible.value && noTextUrls.value.length > 0 ? 1 : 0) +
    (scanRef.value?.unconfirmedDraftCount?.() ?? 0)
  ),
  addRecord,
  hasUnsavedEditorDraft: () => (
    (editorVisible.value && editorDirty.value) ||
    workbenchVisible.value ||
    (noTextSheetVisible.value && noTextUrls.value.length > 0)
  ),
  isUploading: () => hasUploadingRecords.value,
  resetTransientState: () => {
    editorRef.value?.cleanupSessionUploads?.()
    cleanupNoTextTempUploads()
    closeEditor()
    if (workbenchVisible.value) {
      onWorkbenchDiscard()
    }
    scanActive.value = false
    scanRef.value?.reset?.()
    expandedRecordKey.value = null
    detailRecordKey.value = null
      pasteModalVisible.value = false
    noTextSheetVisible.value = false
    reminderDrawerVisible.value = false
    dismissPostSavePrompt()
  },
})
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';

.scan-entry--hidden {
  display: none;
}

/* ── 统一纯白卡片（留白克制，靠左上角柔和类型标签区分） ── */
.visit-card {
  background: #ffffff;
  border: 2rpx solid #e6ece2;
  border-radius: 26rpx;
  padding: 24rpx;
  box-shadow: 0 4rpx 16rpx rgba(26, 71, 49, 0.04);
}

.visit-card--recovered {
  background: #ffffff;
  border-color: #e6ece2;
}

.visit-card--checkup {
  background: #ffffff;
  border-color: #e6ece2;
  box-shadow: 0 4rpx 16rpx rgba(26, 71, 49, 0.04);
}

.visit-card--imaging {
  background: #ffffff;
  border-color: #e6ece2;
}

.visit-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.visit-card__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.visit-card__date {
  font-size: 24rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.visit-card--recovered .visit-card__date {
  color: #4a5a4a;
}

.visit-card__badge {
  display: inline-block;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 21rpx;
  font-weight: 700;
  white-space: nowrap;
}

.visit-card__badge--treating {
  background: #fef3c7;
  color: #b45309;
}

.visit-card__badge--chronic {
  background: #ede9fe;
  color: #6d28d9;
}

.visit-card__badge--recovered {
  background: #eef3ef;
  color: #4f6b58;
}

.visit-card__badge--alert {
  background: #fef2eb;
  color: #c1572a;
}

.visit-card__badge--normal {
  background: #e6f2ea;
  color: #0f7b49;
}

.visit-card__badge--neutral {
  background: #edf3f8;
  color: #3d5a6d;
}

.visit-card__badge--imaging {
  background: #eef5fb;
  color: #216d9b;
}

.visit-card__actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.visit-card__edit {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 700;
  color: #0f7b49;
  background: #e6f2ea;
}

.visit-card--checkup .visit-card__edit {
  color: #216d9b;
  background: #e6eff6;
}

.visit-card__toggle {
  font-size: 23rpx;
  font-weight: 600;
  color: #6b7a6b;
}

.visit-card__collapsed,
.visit-card__expanded {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.visit-card__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 1.45;
  color: #1e2923;
  word-break: break-word;
}

.visit-card--recovered .visit-card__title {
  color: #26261f;
}

.visit-card__title--clamp {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.visit-card__summary {
  display: block;
  font-size: 24rpx;
  line-height: 1.55;
  color: #6b6653;
}

.visit-card__summary--clamp {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.visit-card__abnormal-bar {
  padding: 12rpx 18rpx;
  border-radius: 14rpx;
  background: #fffaf6;
  border: 1rpx solid #f5decb;
}

.visit-card__abnormal-text {
  display: block;
  font-size: 23rpx;
  line-height: 1.5;
  font-weight: 600;
  color: #9c4c26;
}

.visit-card__thumbs-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding-top: 8rpx;
  border-top: 1rpx solid #f0f4ef;
}

.visit-card--checkup .visit-card__thumbs-row {
  border-top-color: #eef3f7;
}

.visit-card__thumbs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.visit-card__mini-thumb {
  width: 56rpx;
  height: 56rpx;
  border-radius: 12rpx;
  background: #eef4ef;
  border: 1rpx solid #d4e6db;
}

.visit-card--checkup .visit-card__mini-thumb {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__mini-file {
  width: 56rpx;
  height: 56rpx;
  border-radius: 12rpx;
  background: #eaf4ee;
  border: 1rpx solid #d4e6db;
  display: flex;
  align-items: center;
  justify-content: center;
}

.visit-card--checkup .visit-card__mini-file {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__mini-file-text {
  font-size: 26rpx;
  line-height: 1;
}

.visit-card__thumbs-label {
  font-size: 22rpx;
  font-weight: 600;
  color: #0f7b49;
}

.visit-card--checkup .visit-card__thumbs-label {
  color: #216d9b;
}

/* 纯影像留档收起卡 */
.visit-card__imaging {
  margin-top: 14rpx;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.visit-card__imaging-thumb {
  flex-shrink: 0;
  width: 104rpx;
  height: 104rpx;
  border-radius: 18rpx;
  background: #1e2d38;
  border: 2rpx solid #c8dceb;
}

.visit-card__imaging-tile {
  flex-shrink: 0;
  width: 104rpx;
  height: 104rpx;
  border-radius: 18rpx;
  background: #1e2d38;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4rpx;
}

.visit-card__imaging-icon {
  font-size: 32rpx;
  line-height: 1;
}

.visit-card__imaging-label {
  font-size: 20rpx;
  color: #bfe0f7;
}

.visit-card__imaging-desc {
  flex: 1;
  min-width: 0;
  font-size: 23rpx;
  line-height: 1.55;
  color: #5d6c78;
}

/* 展开阅读态 */
.visit-card__detail-box {
  padding: 20rpx;
  border-radius: 20rpx;
  background: #f7faf7;
  border: 1rpx solid #e6efe8;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.visit-card--checkup .visit-card__detail-box {
  background: #f6f9fc;
  border-color: #e3edf5;
}

.visit-card__detail-row {
  display: flex;
  align-items: flex-start;
  font-size: 24rpx;
  line-height: 1.6;
}

.visit-card__detail-row--block {
  flex-direction: column;
  gap: 8rpx;
  padding-top: 8rpx;
  border-top: 1rpx solid #e7eff5;
}

.visit-card__detail-label {
  flex-shrink: 0;
  font-weight: 600;
  color: #708074;
}

.visit-card--checkup .visit-card__detail-label {
  color: #5f7486;
}

.visit-card__detail-value {
  flex: 1;
  min-width: 0;
  color: #26261f;
  white-space: pre-wrap;
  word-break: break-word;
}

.visit-card__attachments {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding-top: 6rpx;
}

.visit-card__thumbs--lg {
  gap: 14rpx;
}

.visit-card__thumb-lg {
  width: 96rpx;
  height: 96rpx;
  border-radius: 16rpx;
  background: #e9f3ec;
  border: 2rpx solid #cfe2d5;
}

.visit-card--checkup .visit-card__thumb-lg {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__file-lg {
  min-width: 140rpx;
  max-width: 220rpx;
  height: 96rpx;
  padding: 0 16rpx;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #e9f3ec;
  border: 2rpx solid #cfe2d5;
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.visit-card--checkup .visit-card__file-lg {
  background: #e8f2f9;
  border-color: #cfe0ee;
}

.visit-card__file-lg-icon {
  font-size: 28rpx;
  line-height: 1;
}

.visit-card__file-lg-name {
  font-size: 22rpx;
  font-weight: 600;
  color: #0f7b49;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.visit-card--checkup .visit-card__file-lg-name {
  color: #216d9b;
}

.visit-card__thumbs-hint {
  font-size: 22rpx;
  color: #6b7a6b;
}

/* 就诊一键切换状态条 */
.visit-card__status-bar {
  margin-top: 4rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #eef2ec;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.visit-card__status-label {
  flex-shrink: 0;
  font-size: 23rpx;
  color: #6b7a6b;
}

.visit-card__status-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10rpx;
}

.visit-card__status-chip {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 500;
  color: #6b7a6b;
  background: #f2f4ef;
  border: 2rpx solid transparent;
}

.visit-card__status-chip--on-treating {
  background: #fef3c7;
  color: #b45309;
  border-color: rgba(180, 83, 9, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--on-chronic {
  background: #ede9fe;
  color: #6d28d9;
  border-color: rgba(109, 40, 217, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--on-recovered {
  background: #eef3ef;
  color: #4f6b58;
  border-color: rgba(79, 107, 88, 0.28);
  font-weight: 700;
}

.visit-card__status-chip--busy {
  opacity: 0.6;
}

.visit-card__status-chip--disabled {
  opacity: 0.45;
}

/* ── 通用（过敏兼容）分支样式 ────────────────────────────────────────────── */
.record-type-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12rpx;
  margin-top: 24rpx;
  padding: 8rpx;
  border-radius: 24rpx;
  background: rgba(32, 52, 63, 0.06);
}

.record-type-tabs__item {
  margin: 0;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  font-weight: 700;
  color: #526872;
  background: transparent;
}

.record-type-tabs__item::after,
.record-card__delete::after,
.record-card__action::after {
  border: none;
}

.record-type-tabs__item--active {
  color: #fff;
}

.record-type-tabs__item--active.health-records--allergy {
  background: #ad5b2a;
}

.health-records--checkup .health-section__empty {
  background: rgba(33, 109, 155, 0.06);
  border-color: rgba(33, 109, 155, 0.2);
}

.health-records--allergy .health-section__empty {
  background: rgba(173, 91, 42, 0.08);
}

.record-card {
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fffaf6;
  border: 1rpx solid rgba(173, 91, 42, 0.1);
}

.record-card--dirty {
  border-color: rgba(15, 107, 67, 0.22);
}

.record-card__header,
.record-card__actions {
  display: flex;
}

.record-card__actions {
  justify-content: space-between;
  gap: 18rpx;
  margin-top: 24rpx;
}

.record-card__header {
  align-items: flex-start;
  gap: 18rpx;
}

.record-card__header-main {
  flex: 1;
  min-width: 0;
}

.record-card__header-actions,
.record-card__meta {
  display: flex;
  align-items: center;
}

.record-card__header-actions {
  flex-shrink: 0;
  gap: 12rpx;
  flex-direction: column;
  align-items: flex-end;
}

.record-card__date {
  font-size: 24rpx;
  font-weight: 600;
  color: #415a65;
}

.record-card__summary {
  margin-top: 14rpx;
}

.record-card__summary-heading {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.record-card__summary-title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #17313f;
}

.record-card__summary-detail {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #6d808a;
}

.record-card__toggle {
  flex-shrink: 0;
  padding: 8rpx 14rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #5d767f;
  background: rgba(76, 100, 109, 0.08);
}

.record-card__delete {
  padding: 0 18rpx;
  height: 60rpx;
  line-height: 60rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  color: #a63f3f;
  background: rgba(218, 82, 82, 0.08);
}

.record-card__body {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid rgba(15, 107, 67, 0.08);
}

.field-group {
  margin-top: 16rpx;
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background: #f7f9f2;
  border: 1rpx solid rgba(30, 46, 36, 0.05);
}

.field-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #415a65;
}

.field-input,
.field-picker,
.field-textarea {
  display: block;
  margin-top: 10rpx;
  width: 100%;
  box-sizing: border-box;
  border-radius: 20rpx;
  font-size: 26rpx;
  color: #17313f;
  background: #fff;
  border: 1rpx solid rgba(28, 48, 59, 0.08);
}

.field-input {
  height: 92rpx;
  line-height: 92rpx;
  padding: 0 24rpx;
}

.field-picker {
  min-height: 92rpx;
  display: flex;
  align-items: center;
  padding: 18rpx 24rpx;
  line-height: 1.6;
  color: #4e6771;
}

.field-textarea {
  min-height: 180rpx;
  padding: 20rpx 24rpx;
  line-height: 1.7;
}

.record-card__action {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 22rpx;
  font-size: 26rpx;
  font-weight: 700;
}

.record-card__action--ghost {
  color: #4c646d;
  background: rgba(76, 100, 109, 0.1);
}

.record-card__action--primary {
  color: #fff;
  background: linear-gradient(135deg, #c87439 0%, #ad5b2a 100%);
}

.record-card__action--primary-only {
  width: 100%;
}

.record-card__action--disabled {
  opacity: 0.6;
}

/* ── 合并列表顶部筛选胶囊与复诊轻胶囊 ───────────────────────────────────── */
.visit-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 18rpx;
}

.visit-toolbar__pills {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.visit-toolbar__pill {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #56685d;
  background: #edf2ee;
}

.visit-toolbar__pill--active {
  background: #1f6b43;
  color: #ffffff;
}

.visit-toolbar__reminder {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #fff6e8;
  border: 1rpx solid #f3d7aa;
  flex-shrink: 0;
}

.visit-toolbar__reminder-text {
  font-size: 21rpx;
  font-weight: 700;
  color: #b45309;
}

/* ── 卡片内部 3 层轻量布局：柔和低饱和度标签配色 ───────────────────────── */
.visit-card__kind-tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.visit-card__kind-tag--medical {
  background: #fdf1e6;
  color: #9a4a12;
}

.visit-card__kind-tag--checkup {
  background: #ebf3ee;
  color: #1e5a44;
}

.visit-card__kind-tag--imaging {
  background: #ebf2f8;
  color: #28547a;
}

.visit-card__kind-tag--special {
  background: #f3eef8;
  color: #6a3b82;
}

.visit-card__mini-icon {
  width: 30rpx;
  height: 30rpx;
  display: block;
}

.visit-card__mini-more {
  height: 56rpx;
  min-width: 56rpx;
  padding: 0 12rpx;
  border-radius: 12rpx;
  background: #f1f4ee;
  display: flex;
  align-items: center;
  justify-content: center;
}

.visit-card__mini-more-text {
  font-size: 21rpx;
  font-weight: 600;
  color: #5a6b5e;
}

.visit-card__file-lg-icon-img {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}

.visit-card__att-add {
  min-width: 140rpx;
  height: 96rpx;
  padding: 0 18rpx;
  border-radius: 16rpx;
  border: 2rpx dashed #c3d2c6;
  background: #fafbf8;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rpx;
  box-sizing: border-box;
}

.visit-card__att-add--busy {
  opacity: 0.6;
}

.visit-card__att-add-plus {
  font-size: 30rpx;
  line-height: 1;
  color: #1e3a2f;
}

.visit-card__att-add-text {
  font-size: 20rpx;
  font-weight: 600;
  color: #53665a;
}

.visit-card__hospital {
  font-size: 21rpx;
  color: #708176;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 240rpx;
}

.visit-card__right-meta {
  flex-shrink: 0;
}

.visit-card__body {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.visit-card__foot {
  margin-top: 14rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid #edf2ed;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.visit-card--checkup .visit-card__foot {
  border-top-color: #e6f0f8;
}

.visit-card__foot-left {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}

.visit-card__thumbs-inline {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.visit-card__followup-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #fff7e6;
  color: #a65c12;
  font-size: 20rpx;
  font-weight: 600;
}

.visit-card__followup-btn {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: #eaf5ee;
  color: #1b653f;
  font-size: 22rpx;
  font-weight: 700;
  flex-shrink: 0;
}

/* ── 底部抽屉与轻菜单弹窗 ───────────────────────────────────────────────── */
.hs-modal-mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 60;
  background: rgba(15, 28, 22, 0.45);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.hs-sheet {
  width: 100%;
  max-height: 82vh;
  background: #ffffff;
  border-radius: 32rpx 32rpx 0 0;
  padding: 28rpx 26rpx calc(32rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.hs-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding-bottom: 14rpx;
  border-bottom: 1rpx solid #edf2ed;
}

.hs-sheet__title-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.hs-sheet__title {
  font-size: 31rpx;
  font-weight: 800;
  color: #1d352a;
}

.hs-sheet__date {
  font-size: 23rpx;
  color: #6b7d72;
}

.hs-sheet__head-actions {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.hs-sheet__edit-btn {
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
  background: #edf5ef;
  color: #1f6b43;
  font-size: 24rpx;
  font-weight: 700;
}

.hs-sheet__close {
  font-size: 40rpx;
  line-height: 1;
  color: #7e8a82;
  padding: 4rpx 8rpx;
}

.hs-sheet__scroll {
  max-height: 58vh;
}

.hs-sheet__footer {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding-top: 8rpx;
}

.hs-sheet__btn {
  flex: 1;
  height: 82rpx;
  border-radius: 22rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 26rpx;
  font-weight: 700;
}

.hs-sheet__btn--primary {
  background: #1f6b43;
  color: #ffffff;
}

.hs-sheet__btn--ghost {
  background: #eff4f0;
  color: #365242;
}

.hs-sheet__btn--disabled {
  opacity: 0.6;
}

.hs-menu-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.hs-menu-item {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 22rpx 20rpx;
  border-radius: 22rpx;
  background: #f7faf8;
  border: 1rpx solid #e1ebe4;
}

.hs-menu-item--highlight {
  background: #eff8f2;
  border-color: #c5e2cf;
}

.hs-menu-item__icon {
  font-size: 38rpx;
}

.hs-menu-item__copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.hs-menu-item__title {
  font-size: 27rpx;
  font-weight: 700;
  color: #1d352a;
}

.hs-menu-item__desc {
  font-size: 22rpx;
  color: #6b7d72;
}

.hs-menu-item__arrow {
  font-size: 30rpx;
  color: #7c8d82;
}

.hs-paste__hint {
  font-size: 23rpx;
  line-height: 1.5;
  color: #5c6e63;
}

.hs-paste__textarea {
  width: 100%;
  min-height: 240rpx;
  box-sizing: border-box;
  padding: 20rpx;
  border-radius: 20rpx;
  background: #f6f9f7;
  border: 1rpx solid #dbe5de;
  font-size: 26rpx;
  line-height: 1.6;
  color: #1c2e24;
}

.hs-reminder-empty {
  padding: 36rpx 16rpx;
  text-align: center;
}

.hs-reminder-empty__text {
  font-size: 24rpx;
  line-height: 1.6;
  color: #6c7c72;
}

.hs-reminder-group {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-bottom: 22rpx;
}

.hs-reminder-group__title {
  font-size: 24rpx;
  font-weight: 700;
  color: #365041;
}

.hs-reminder-card {
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: #fffaf0;
  border: 1rpx solid #f3dcaf;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.hs-reminder-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.hs-reminder-card__date {
  font-size: 27rpx;
  font-weight: 800;
  color: #8b4c09;
}

.hs-reminder-card__badge {
  font-size: 21rpx;
  font-weight: 700;
  color: #b45309;
  background: #fdecc8;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
}

.hs-reminder-card__desc {
  font-size: 24rpx;
  color: #4f4634;
}

.hs-reminder-card__actions {
  display: flex;
  gap: 12rpx;
  margin-top: 4rpx;
}

.hs-reminder-btn {
  flex: 1;
  padding: 14rpx 12rpx;
  border-radius: 16rpx;
  background: #ffffff;
  border: 1rpx solid #e6cf9e;
  text-align: center;
  font-size: 22rpx;
  font-weight: 700;
  color: #7c470b;
}

.hs-reminder-btn--wx {
  background: #eaf5ee;
  border-color: #c2e0cc;
  color: #1f6b43;
}

.hs-reminder-card__actions--single {
  flex-direction: column;
  align-items: stretch;
  gap: 12rpx;
}

.hs-reminder-btn--primary {
  flex: none;
  width: 100%;
  box-sizing: border-box;
  padding: 18rpx 16rpx;
  background: #1e3a2f;
  color: #ffffff;
  border-color: #1e3a2f;
}

.hs-reminder-sub-link {
  text-align: center;
  font-size: 22rpx;
  color: #6b7a6b;
  padding: 4rpx 0;
}

.hs-reminder-med {
  padding: 16rpx 18rpx;
  border-radius: 18rpx;
  background: #f6f9f7;
  border: 1rpx solid #dce7df;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.hs-reminder-med__name {
  font-size: 25rpx;
  font-weight: 700;
  color: #1f392c;
}

.hs-reminder-med__btns {
  display: flex;
  gap: 10rpx;
}

.hs-reminder-btn-sm {
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  background: #eaf5ee;
  color: #1f6b43;
  font-size: 21rpx;
  font-weight: 700;
}

/* ── 2026-12-15 健康管理体验升级 V2 新增样式 ─────────────────────────── */
.visit-pending-bar {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 22rpx;
  margin-bottom: 14rpx;
  border-radius: 18rpx;
  background: #fff8ed;
  border: 1rpx solid #f3dcba;
}

.visit-pending-bar__dot {
  width: 12rpx;
  height: 12rpx;
  border-radius: 50%;
  background: #d97706;
  flex-shrink: 0;
}

.visit-pending-bar__text {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  font-weight: 600;
  color: #8a4b08;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.visit-pending-bar__action {
  flex: none;
  font-size: 23rpx;
  font-weight: 700;
  color: #b45309;
}

.visit-card__summary--muted {
  color: #6b766e;
}

.visit-card__lab-count-pill {
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: #fef2eb;
  color: #c1572a;
  font-size: 20rpx;
  font-weight: 600;
}

.hs-sheet__del-btn {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #fef2f2;
  color: #b42318;
  font-size: 24rpx;
  font-weight: 600;
}

.hs-detail-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14rpx;
  margin-bottom: 14rpx;
}

.hs-status-trigger {
  flex-shrink: 0;
}

.hs-status-picker {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 14rpx 16rpx;
  margin-bottom: 14rpx;
  border-radius: 16rpx;
  background: #f6f8f6;
}

.visit-card__file-lg-ext {
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: #dcebf5;
  color: #1c5f87;
  font-size: 20rpx;
  font-weight: 700;
}

.hs-notext__desc {
  font-size: 27rpx;
  color: #2b352e;
  line-height: 1.5;
}

.hs-notext__warn {
  font-size: 22rpx;
  color: #a15c07;
  background: #fff8eb;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
}

.hs-notext__thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.hs-notext__thumb,
.hs-notext__doc {
  width: 136rpx;
  height: 136rpx;
  border-radius: 16rpx;
  background: #eef3f0;
}

.hs-notext__doc {
  display: flex;
  align-items: center;
  justify-content: center;
}

.hs-notext__doc-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #2f5340;
}

.hs-notext__input {
  width: 100%;
  height: 78rpx;
  padding: 0 20rpx;
  box-sizing: border-box;
  border-radius: 16rpx;
  background: #f6f8f6;
  border: 1rpx solid #e3eae5;
  font-size: 26rpx;
  color: #1e2722;
}

.visit-card__video-lg {
  width: 320rpx;
  height: 200rpx;
  border-radius: 16rpx;
  background: #141c17;
}

.hs-notext__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-bottom: 16rpx;
}

.hs-notext__chip {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #f3f6f3;
  border: 1rpx solid #dde5df;
  font-size: 23rpx;
  color: #4b594e;
}

.hs-notext__chip--on {
  background: #e9f3fa;
  border-color: #1c6591;
  color: #1c6591;
  font-weight: 600;
}

.hs-notext__meta-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-bottom: 14rpx;
}

.hs-notext__date-pill {
  padding: 14rpx 20rpx;
  border-radius: 14rpx;
  background: #f5f7f5;
  font-size: 25rpx;
  color: #1e2a22;
}

.hs-notext__hospital-input {
  flex: 1;
  height: 68rpx;
  padding: 0 18rpx;
  border-radius: 14rpx;
  background: #f5f7f5;
  font-size: 25rpx;
  color: #1e2a22;
  box-sizing: border-box;
}

.hs-reminder-med-card {
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #f6f9f7;
  border: 1rpx solid #dce7df;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.hs-reminder-med-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.hs-reminder-med__course {
  font-size: 22rpx;
  font-weight: 600;
  color: #1f6b43;
  background: #e8f4ec;
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
  white-space: nowrap;
}

.hs-reminder-med-card__slots {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.hs-reminder-slot-pill {
  padding: 8rpx 16rpx;
  border-radius: 12rpx;
  background: #ffffff;
  border: 1rpx solid #d7e2da;
}

.hs-reminder-slot-pill__text {
  font-size: 23rpx;
  font-weight: 600;
  color: #26382d;
}

.hs-reminder-cal-btn {
  margin-left: auto;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #0f6b43;
  color: #ffffff;
  font-size: 22rpx;
  font-weight: 700;
}

.hs-postsave-toast {
  position: fixed;
  left: 24rpx;
  right: 24rpx;
  bottom: calc(134rpx + env(safe-area-inset-bottom));
  z-index: 45;
  padding: 18rpx 22rpx;
  border-radius: 20rpx;
  background: #1d352a;
  color: #f4f7f4;
  display: flex;
  align-items: center;
  gap: 14rpx;
  box-shadow: 0 12rpx 28rpx rgba(18, 36, 26, 0.22);
}

.hs-postsave-toast__text {
  flex: 1;
  font-size: 24rpx;
  color: #f4f7f4;
}

.hs-postsave-toast__btn {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: #22a065;
  color: #ffffff;
  font-size: 23rpx;
  font-weight: 700;
}

.hs-postsave-toast__close {
  font-size: 32rpx;
  line-height: 1;
  color: rgba(244, 247, 244, 0.72);
  padding: 4rpx 8rpx;
}
</style>
