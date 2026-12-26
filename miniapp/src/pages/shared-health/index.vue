<template>
  <view class="page" :class="{ 'page--friend': audienceMode === 'FRIEND' }">
    <!-- 医生与朋友打开链接均无需登录；家长也可在本机点「直接打开给医生看」开启只读诊室模式 -->
    <view v-if="isOwnerPreview" class="preview-banner">
      <text class="preview-banner__text">只读视图 · 可直接递给{{ audienceMode === 'FRIEND' ? '朋友' : '医生' }}看</text>
    </view>

    <view v-if="isLoading" class="state">
      <text class="state__title">正在打开</text>
      <text class="state__desc">正在读取这份健康资料，请稍候。</text>
    </view>

    <view v-else-if="isStopped" class="state">
      <text class="state__title">这份分享已停止</text>
      <text class="state__desc">
        主人已经停止了这次分享。如果你需要这些信息，请让主人重新分享一次。
      </text>
    </view>

    <view v-else-if="loadError" class="state">
      <text class="state__title">打不开这份资料</text>
      <text class="state__desc">{{ loadError }}</text>
    </view>

    <!-- ═══════════════════════════════════════════════════════════════════
         视图 B：给朋友 / 寄养看 · 暖心照护交代卡
         ═══════════════════════════════════════════════════════════════════ -->
    <template v-else-if="audienceMode === 'FRIEND'">
      <view class="hero hero--friend">
        <text class="hero__eyebrow">照护交代卡 · 朋友 / 寄养参考</text>
        <text class="hero__title">{{ snapshot.dogName || '爱犬' }}</text>
        <text v-if="snapshot.dogLine" class="hero__subtitle">{{ snapshot.dogLine }}</text>
        <text v-if="generatedAtText" class="hero__time">整理于 {{ generatedAtText }}</text>
      </view>

      <!-- 1. 饮食与过敏禁忌（绝不能喂） -->
      <view v-if="!isFilesOnly && (summary.allergies || summary.diet)" class="block health-card friend-card">
        <text class="friend-card__step">第一条 · 嘴巴管住（饮食与过敏禁忌）</text>
        <template v-if="summary.allergies">
          <view v-if="summary.allergies.length > 0" class="friend-danger-box">
            <text class="friend-danger-box__title">以下食物/物品过敏，千万不能碰：</text>
            <view class="chips">
              <text v-for="item in summary.allergies" :key="item.allergen" class="chip">
                {{ item.allergen }}
              </text>
            </view>
          </view>
          <text v-else class="friend-safe-line">目前没有已记录的明确食物过敏原（换新零食仍建议先少量试喂）。</text>
        </template>

        <view v-if="summary.diet" class="friend-diet-lines">
          <text v-if="summary.diet.preferredFoods" class="row__detail">平时爱吃：{{ summary.diet.preferredFoods }}</text>
          <text v-if="summary.diet.pickyFoods" class="row__detail">挑食/不吃：{{ summary.diet.pickyFoods }}</text>
        </view>
      </view>

      <!-- 2. 每日喂药与生活照护提醒 -->
      <view
        v-if="!isFilesOnly && (friendHomeMedications.length > 0 || friendOngoingItems.length > 0)"
        class="block health-card friend-card"
      >
        <text class="friend-card__step">第二条 · 按时喂药与近期照看</text>

        <view v-if="friendHomeMedications.length > 0" class="friend-med-list">
          <text class="section__sublabel">日常需要喂的药：</text>
          <view
            v-for="(med, mIdx) in friendHomeMedications"
            :key="`fmed-${med.name}-${mIdx}`"
            class="friend-med-item"
          >
            <text class="friend-med-item__name">{{ med.name }}</text>
            <text class="friend-med-item__usage">{{ formatFriendMedSchedule(med) }}</text>
          </view>
        </view>

        <view v-if="friendOngoingItems.length > 0" class="friend-care-list">
          <text class="section__sublabel">近期身体需要留心：</text>
          <view v-for="cond in friendOngoingItems" :key="cond.id" class="row">
            <text class="row__title">{{ cond.diagnosis || cond.chiefComplaint || cond.title || '日常观察事项' }}</text>
            <text v-if="cond.treatment" class="row__detail">照顾注意：{{ cond.treatment }}</text>
            <text v-if="cond.followUpDate" class="row__detail">计划复查日：{{ cond.followUpDate }}</text>
          </view>
        </view>
      </view>

      <!-- 3. 免疫安心状态、体重与常去医院 -->
      <view v-if="!isFilesOnly && (summary.vaccines || summary.weight || latestKnownHospital)" class="block health-card friend-card">
        <text class="friend-card__step">第三条 · 疫苗状态与应急参考</text>

        <view v-if="latestKnownHospital" class="friend-hosp-line">
          <text class="friend-hosp-line__label">平时常去医院：</text>
          <text class="friend-hosp-line__val">{{ latestKnownHospital }}</text>
        </view>

        <view v-if="summary.weight" class="weight">
          <text class="weight__value">{{ summary.weight.current }} kg</text>
          <text
            v-if="summary.weight.recentChangeKg !== null && summary.weight.recentChangeKg !== undefined"
            class="weight__change"
          >
            较上次 {{ summary.weight.recentChangeKg > 0 ? '+' : '' }}{{ summary.weight.recentChangeKg }} kg
          </text>
        </view>

        <view v-if="summary.vaccines && summary.vaccines.latestByCategory" class="vaccine-summary-grid friend-vac-grid">
          <view v-if="summary.vaccines.latestByCategory.core" class="vaccine-cat-row vaccine-cat-row--core">
            <text class="vaccine-cat-row__title">核心疫苗（犬瘟、细小、腺病毒）</text>
            <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.core.date }} · {{ summary.vaccines.latestByCategory.core.name }}</text>
          </view>
          <view v-if="summary.vaccines.latestByCategory.rabies" class="vaccine-cat-row vaccine-cat-row--rabies">
            <text class="vaccine-cat-row__title">狂犬疫苗</text>
            <text class="vaccine-cat-row__val">{{ summary.vaccines.latestByCategory.rabies.date }} · {{ summary.vaccines.latestByCategory.rabies.name }}</text>
          </view>
        </view>
      </view>

      <!-- 4. 附带的照片/症状视频（如有） -->
      <view v-if="attachments.length > 0" class="block health-card">
        <text class="block__title">附带资料与视频（{{ attachments.length }}）</text>
        <view class="gallery-list">
          <view
            v-for="(att, idx) in attachments"
            :key="`fatt-${idx}`"
            class="gallery-item"
          >
            <view
              v-if="isAttachmentVideo(att)"
              class="file file--video"
              @tap="openAttachmentItem(att)"
            >
              <view class="gallery-video-badge">
                <image class="gallery-badge-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                <text>症状视频</text>
              </view>
              <text class="file__label">{{ att.label }}</text>
              <text class="file__name">{{ att.name }}{{ att.durationSec ? ` · ${att.durationSec}s` : '' }}</text>
              <text class="file__action">播放</text>
            </view>
            <view v-else class="file" @tap="openAttachmentItem(att)">
              <text class="file__label">{{ att.label }}</text>
              <text class="file__name">{{ att.name }}</text>
              <text class="file__action">查看</text>
            </view>
          </view>
        </view>
      </view>

      <view class="footer">
        <text class="footer__text">{{ snapshot.note || '以上信息由主人整理，供日常照护参考。' }}</text>
      </view>
    </template>

    <!-- ═══════════════════════════════════════════════════════════════════
         视图 A：给兽医看 · 临床转诊单（默认）
         ═══════════════════════════════════════════════════════════════════ -->
    <template v-else>
      <view class="hero">
        <view class="hero__badge-row">
          <text class="hero__eyebrow">临床转诊单</text>
          <text class="hero__scope-pill">{{ scopeBadgeText }}</text>
        </view>
        <text class="hero__title">{{ snapshot.dogName || '爱犬' }}</text>
        <text v-if="snapshot.dogLine" class="hero__subtitle">{{ snapshot.dogLine }}</text>
        <text v-if="generatedAtText" class="hero__time">快照生成于 {{ generatedAtText }}</text>
      </view>

      <!-- ① 用药与过敏警示置顶区（过敏原 + 既往严重疫苗反应 + MDR1 等高风险药敏基因） -->
      <view v-if="!isFilesOnly && resolvedSafetyAlerts.length > 0" class="block safety-card">
        <view class="safety-card__head">
          <image class="safety-card__icon" src="/static/health-icons/alert.png" mode="aspectFit" />
          <text class="safety-card__title">用药与过敏警示</text>
        </view>
        <view
          v-for="(alert, aIdx) in resolvedSafetyAlerts"
          :key="`sa-${aIdx}`"
          class="safety-alert-row"
        >
          <text class="safety-alert-row__tag">{{ safetyAlertKindLabel(alert.kind) }}</text>
          <view class="safety-alert-row__body">
            <text class="safety-alert-row__head">{{ alert.title }}</text>
            <text v-if="alert.detail" class="safety-alert-row__detail">{{ alert.detail }}</text>
          </view>
        </view>
      </view>
      <view v-else-if="!isFilesOnly && summary.allergies" class="block safety-calm-bar">
        <text class="safety-calm-bar__text">未记录已知食物/药物过敏原、严重疫苗反应或高风险药敏基因</text>
      </view>

      <!-- ② 当前在吃 / 长期维持用药 -->
      <view v-if="!isFilesOnly && activeMedications.length > 0" class="block active-med-card">
        <text class="active-med-card__title">当前在吃药（{{ activeMedications.length }}）</text>
        <view
          v-for="(med, idx) in activeMedications"
          :key="`amed-${med.name}-${idx}`"
          class="active-med-row"
        >
          <text class="active-med-row__name">{{ med.name }}</text>
          <text class="active-med-row__meta">{{ formatVetActiveMedMeta(med) }}</text>
        </view>
      </view>

      <!-- ③ 顶部原件轻入口（完整转诊单收成轻入口条不挡病程；仅原件模式直接平铺） -->
      <view
        v-if="!isFilesOnly && attachments.length > 0"
        class="block health-card gallery-entry-bar"
        @tap="galleryDrawerOpen = true"
      >
        <view class="gallery-entry-bar__left">
          <image class="gallery-entry-bar__icon" src="/static/health-icons/gallery.png" mode="aspectFit" />
          <text class="gallery-entry-bar__title">查看全部原件、X光片与症状视频 ({{ attachments.length }})</text>
        </view>
        <text class="gallery-entry-bar__action">集中查看 ›</text>
      </view>

      <view v-if="isFilesOnly && attachments.length > 0" class="block health-card">
        <text class="block__title">全部原件、影像与症状视频（{{ attachments.length }}）</text>
        <view class="cat-tabs">
          <text
            v-for="tab in attachmentCategoryTabs"
            :key="tab.key"
            class="cat-tab"
            :class="{ 'cat-tab--on': activeAttachmentTab === tab.key }"
            @tap="activeAttachmentTab = tab.key"
          >{{ tab.label }} ({{ tab.count }})</text>
        </view>

        <view class="gallery-list">
          <view
            v-for="(item, index) in filteredAttachments"
            :key="`${item.url}-${index}`"
            class="gallery-item"
          >
            <view
              v-if="isAttachmentVideo(item)"
              class="file file--video"
              @tap="openAttachmentItem(item)"
            >
              <view class="gallery-video-badge">
                <image class="gallery-badge-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                <text>症状视频</text>
              </view>
              <text class="file__label">{{ item.label }}</text>
              <text class="file__name">{{ item.name }}{{ item.durationSec ? ` · ${item.durationSec}s` : '' }}</text>
              <text class="file__action">全屏播放</text>
            </view>
            <view
              v-else-if="isAttachmentImage(item)"
              class="gallery-img-row"
              @tap="openAttachmentItem(item)"
            >
              <image
                class="gallery-img-row__thumb"
                :src="resolveAttachmentUrl(item)"
                mode="aspectFill"
              />
              <view class="gallery-img-row__info">
                <text class="gallery-img-row__cat">{{ attachmentCategoryBadge(item.category) }}</text>
                <text class="gallery-img-row__label">{{ item.label }}</text>
                <text class="gallery-img-row__hint">点击放大查看高清原图</text>
              </view>
            </view>
            <view
              v-else
              class="file"
              @tap="openAttachmentItem(item)"
            >
              <text class="gallery-doc-badge">{{ (item.fileType || 'DOC').toUpperCase() }}</text>
              <text class="file__label">{{ item.label }}</text>
              <text class="file__action">打开文档</text>
            </view>
          </view>
        </view>
      </view>

      <!-- ④ 完整去重病程与检查时间轴（紧跟警示与吃药之后，医生一屏直达病程主线） -->
      <view v-if="!isFilesOnly && clinicalFeed.length > 0" class="block health-card">
        <view class="feed-head">
          <text class="block__title">病程与检查记录（{{ clinicalFeed.length }}）</text>
          <view class="feed-filters">
            <text
              v-for="fp in feedFilterOptions"
              :key="fp.key"
              class="feed-filter"
              :class="{ 'feed-filter--on': activeFeedFilter === fp.key }"
              @tap="activeFeedFilter = fp.key"
            >{{ fp.label }}</text>
          </view>
        </view>

        <view v-if="filteredClinicalFeed.length === 0" class="section__empty">
          当前筛选下暂无记录
        </view>

        <view
          v-for="item in filteredClinicalFeed"
          :key="`${item.kind}-${item.id}`"
          class="feed-card"
        >
          <view class="feed-card__top">
            <text
              class="feed-card__kind"
              :class="feedCardKindClass(item)"
            >{{ item.kind === 'checkup' ? (item.checkupTypeLabel || '检查') : '看病' }}</text>
            <text class="feed-card__date">{{ item.date }}</text>
            <text v-if="item.hospitalName" class="feed-card__hosp">{{ item.hospitalName }}</text>
            <text class="feed-card__prov">
              {{ item.entrySource === 'REPORT_AI' || item.entrySource === 'MIXED' ? '有原件依据' : '主人记录' }}
            </text>
          </view>

          <text class="feed-card__title">{{ item.title || item.diagnosis || item.findings || '医疗记录' }}</text>

          <text v-if="item.chiefComplaint && item.chiefComplaint !== item.title" class="row__detail">
            主诉症状：{{ item.chiefComplaint }}
          </text>
          <text v-if="item.diagnosis && item.diagnosis !== item.title" class="row__detail">
            医生诊断：{{ item.diagnosis }}
          </text>
          <text v-if="item.findings && item.findings !== item.title" class="row__detail">
            检查结论：{{ item.findings }}
          </text>
          <text v-if="item.vitals" class="row__detail">体征：{{ item.vitals }}</text>
          <text v-if="item.exams" class="row__detail">检查项目：{{ item.exams }}</text>
          <text v-if="formatFeedMedications(item)" class="row__detail">
            用药：{{ formatFeedMedications(item) }}
          </text>
          <text v-if="item.treatment" class="row__detail">处置与医嘱：{{ item.treatment }}</text>
          <text v-if="item.recommendations" class="row__detail">医生建议：{{ item.recommendations }}</text>
          <text v-if="item.notes" class="row__detail">补充说明：{{ item.notes }}</text>
          <text v-if="item.followUpDate" class="row__detail">计划复查日：{{ item.followUpDate }}</text>

          <!-- 专项检查明细（基因检测位点 / 过敏原检测项） -->
          <view v-if="formatSpecialMetaLines(item.specialMeta).length > 0" class="feed-special-box">
            <text
              v-for="(line, sIdx) in formatSpecialMetaLines(item.specialMeta)"
              :key="`fsp-${item.id}-${sIdx}`"
              class="row__detail"
              :class="{ 'row__detail--alert': line.alert }"
            >{{ line.text }}</text>
          </view>

          <!-- 化验摘要 + 一键展开完整化验单（含仪器原始 refRange） -->
          <view v-if="(item.labSummary && item.labSummary.previewText) || (item.labItems && item.labItems.length > 0)" class="feed-lab-box">
            <text
              v-if="item.labSummary && item.labSummary.previewText"
              class="row__detail feed-lab-box__preview"
              :class="{ 'row__detail--alert': item.labSummary.abnormalCount > 0 }"
            >{{ item.labSummary.abnormalCount > 0 ? '异常化验：' : '化验概览：' }}{{ item.labSummary.previewText }}</text>

            <view
              v-if="item.labItems && item.labItems.length > 0"
              class="feed-lab-toggle"
              @tap="toggleFeedLabExpand(item.id)"
            >
              <text class="feed-lab-toggle__text">
                {{
                  isFeedLabExpanded(item.id)
                    ? '收起完整化验单 ▴'
                    : `展开完整化验单（共 ${item.labItems.length} 项，含仪器参考范围）▾`
                }}
              </text>
            </view>

            <view v-if="item.labItems && item.labItems.length > 0 && isFeedLabExpanded(item.id)" class="feed-lab-table">
              <view
                v-for="(lab, lIdx) in item.labItems"
                :key="`flab-${item.id}-${lIdx}`"
                class="feed-lab-row"
                :class="{ 'feed-lab-row--abn': lab.abnormal || Boolean(lab.flag && lab.flag !== '正常' && lab.flag !== '阴性') }"
              >
                <view class="feed-lab-row__left">
                  <text class="feed-lab-row__name">{{ lab.group ? `[${lab.group}] ` : '' }}{{ lab.name }}</text>
                  <text v-if="lab.refRange" class="feed-lab-row__ref">参考范围：{{ lab.refRange }}</text>
                </view>
                <view class="feed-lab-row__right">
                  <text class="feed-lab-row__val">{{ lab.value }}{{ lab.unit ? ` ${lab.unit}` : '' }}</text>
                  <text v-if="lab.flag" class="feed-lab-row__flag">（{{ lab.flag }}）</text>
                </view>
              </view>
            </view>
          </view>

          <!-- 当次记录关联的原件与症状短视频就近内联展示 -->
          <view v-if="item.inlineAttachments && item.inlineAttachments.length > 0" class="feed-inline-atts">
            <view
              v-for="(att, attIdx) in item.inlineAttachments"
              :key="`inl-${item.id}-${attIdx}`"
              class="feed-inline-att"
            >
              <view
                v-if="isAttachmentVideo(att)"
                class="feed-inline-doc feed-inline-doc--video"
                @tap="openAttachmentItem(att)"
              >
                <image class="feed-inline-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                <text class="feed-inline-doc__name">{{ att.label || att.name }}{{ att.durationSec ? ` (${att.durationSec}s)` : '' }}</text>
              </view>
              <view
                v-else-if="isAttachmentImage(att)"
                class="feed-inline-img-wrap"
                @tap="openAttachmentItem(att)"
              >
                <image
                  class="feed-inline-img"
                  :src="resolveAttachmentUrl(att)"
                  mode="aspectFill"
                />
                <text class="feed-inline-img-tag">{{ attachmentCategoryBadge(att.category) }}</text>
              </view>
              <view
                v-else
                class="feed-inline-doc"
                @tap="openAttachmentItem(att)"
              >
                <text class="feed-inline-doc__ext">{{ (att.fileType || 'PDF').toUpperCase() }}</text>
                <text class="feed-inline-doc__name">{{ att.label || att.name }}</text>
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- 兼容历史老分享快照（尚未生成 clinicalFeed 字段时的兜底展示） -->
      <view v-else-if="!isFilesOnly && hasLegacyVisitSummary" class="block health-card">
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
            <text v-if="item.medications && item.medications.length" class="row__detail">用药：{{ item.medications.join('、') }}</text>
            <text
              v-if="item.labSummary && item.labSummary.previewText"
              class="row__detail"
              :class="{ 'row__detail--alert': item.labSummary.abnormalCount > 0 }"
            >{{ item.labSummary.abnormalCount > 0 ? '异常化验：' : '化验：' }}{{ item.labSummary.previewText }}</text>
          </view>
        </view>

        <view v-if="summary.recentCheckups" class="section">
          <text class="section__title">最近检查</text>
          <view v-if="summary.recentCheckups.length === 0" class="section__empty">没有检查记录</view>
          <view v-for="item in summary.recentCheckups" :key="item.id" class="row">
            <text class="row__head">{{ item.date }}{{ item.hospitalName ? ` · ${item.hospitalName}` : '' }}</text>
            <text class="row__title">{{ item.findings || '未填写检查结论' }}</text>
            <text v-if="item.recommendations" class="row__detail">建议：{{ item.recommendations }}</text>
          </view>
        </view>
      </view>

      <!-- ⑤ 免疫接种与抗体检测汇总 -->
      <view v-if="!isFilesOnly && (summary.vaccines || summary.weight || summary.diet || summary.medicalHistory)" class="block health-card">
        <view v-if="summary.vaccines" class="section">
          <text class="section__title">免疫与抗体记录</text>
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
          <text class="section__title">体重记录</text>
          <view class="weight">
            <text class="weight__value">{{ summary.weight.current }} kg</text>
            <text
              v-if="summary.weight.recentChangeKg !== null && summary.weight.recentChangeKg !== undefined"
              class="weight__change"
            >
              较上次 {{ summary.weight.recentChangeKg > 0 ? '+' : '' }}{{ summary.weight.recentChangeKg }} kg
            </text>
          </view>
        </view>

        <view v-if="summary.diet" class="section">
          <text class="section__title">饮食偏好</text>
          <text v-if="summary.diet.preferredFoods" class="row__detail">爱吃：{{ summary.diet.preferredFoods }}</text>
          <text v-if="summary.diet.pickyFoods" class="row__detail">不吃：{{ summary.diet.pickyFoods }}</text>
        </view>

        <view v-if="summary.medicalHistory" class="section">
          <text class="section__title">建档基础病史备注</text>
          <text class="row__detail">{{ summary.medicalHistory }}</text>
        </view>
      </view>

      <view class="footer">
        <text class="footer__text">{{ snapshot.note || '本转诊资料由宠主提供，仅供接诊兽医临床参考。' }}</text>
      </view>

      <!-- 集中查看全部原件、X光片与症状视频轻抽屉 -->
      <view
        v-if="galleryDrawerOpen"
        class="gal-mask"
        @tap="galleryDrawerOpen = false"
        @touchmove.stop.prevent=""
      >
        <view class="gal-sheet" @tap.stop="">
          <view class="gal-sheet__head">
            <text class="gal-sheet__title">全部原件、影像与视频 ({{ attachments.length }})</text>
            <text class="gal-sheet__close" @tap="galleryDrawerOpen = false">×</text>
          </view>
          <view class="gal-sheet__tabs">
            <text
              v-for="tab in attachmentCategoryTabs"
              :key="`dr-${tab.key}`"
              class="cat-tab"
              :class="{ 'cat-tab--on': activeAttachmentTab === tab.key }"
              @tap="activeAttachmentTab = tab.key"
            >{{ tab.label }} ({{ tab.count }})</text>
          </view>
          <scroll-view scroll-y class="gal-sheet__scroll">
            <view class="gallery-list">
              <view
                v-for="(item, index) in filteredAttachments"
                :key="`dr-${item.url}-${index}`"
                class="gallery-item"
              >
                <view
                  v-if="isAttachmentVideo(item)"
                  class="file file--video"
                  @tap="openAttachmentItem(item)"
                >
                  <view class="gallery-video-badge">
                    <image class="gallery-badge-icon" src="/static/health-icons/video.png" mode="aspectFit" />
                    <text>症状视频</text>
                  </view>
                  <text class="file__label">{{ item.label }}</text>
                  <text class="file__name">{{ item.name }}{{ item.durationSec ? ` · ${item.durationSec}s` : '' }}</text>
                  <text class="file__action">全屏播放</text>
                </view>
                <view
                  v-else-if="isAttachmentImage(item)"
                  class="gallery-img-row"
                  @tap="openAttachmentItem(item)"
                >
                  <image
                    class="gallery-img-row__thumb"
                    :src="resolveAttachmentUrl(item)"
                    mode="aspectFill"
                  />
                  <view class="gallery-img-row__info">
                    <text class="gallery-img-row__cat">{{ attachmentCategoryBadge(item.category) }}</text>
                    <text class="gallery-img-row__label">{{ item.label }}</text>
                    <text class="gallery-img-row__hint">点击放大查看高清原图</text>
                  </view>
                </view>
                <view
                  v-else
                  class="file"
                  @tap="openAttachmentItem(item)"
                >
                  <text class="gallery-doc-badge">{{ (item.fileType || 'DOC').toUpperCase() }}</text>
                  <text class="file__label">{{ item.label }}</text>
                  <text class="file__action">打开文档</text>
                </view>
              </view>
            </view>
          </scroll-view>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { getBaseUrl } from '../../utils/config'
import {
  formatMedicationCompactLabel,
  normalizeSharedSafetyAlerts,
} from '../../utils/health-records'

interface SharedAttachment {
  label: string
  name: string
  url: string
  category?: string
  durationSec?: number
  recordId?: string
  recordLabel?: string
  fileType?: 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx' | 'image' | 'video'
}

const token = ref('')
const isOwnerPreview = ref(false)
const isLoading = ref(true)
const isStopped = ref(false)
const loadError = ref('')
const snapshot = ref<Record<string, any>>({})
const attachments = ref<SharedAttachment[]>([])
const activeAttachmentTab = ref<'ALL' | 'IMAGING' | 'LAB_REPORT' | 'SYMPTOM_VIDEO' | 'DOC'>('ALL')
const activeFeedFilter = ref<'ALL' | 'ACTIVE' | 'MEDICAL' | 'CHECKUP'>('ALL')
const expandedLabFeedIds = ref<Record<string, boolean>>({})

const audienceMode = computed<'VET' | 'FRIEND'>(() =>
  snapshot.value?.audienceMode === 'FRIEND' ? 'FRIEND' : 'VET',
)

const scopeBadgeText = computed(() => {
  const mode = String(snapshot.value?.scopeMode || 'ALL')
  if (mode === 'YEAR_1') return '近 1 年记录'
  if (mode === 'SELECTED') return '指定病程记录'
  return '全部历史病程'
})

const isFilesOnly = computed(() => String(snapshot.value?.contentMode || '').toUpperCase() === 'FILES')
const summary = computed<Record<string, any>>(() => snapshot.value.summary || {})
const activeMedications = computed<Array<Record<string, any>>>(() =>
  Array.isArray(snapshot.value.activeMedications) ? snapshot.value.activeMedications : [],
)
const clinicalFeed = computed<Array<Record<string, any>>>(() =>
  Array.isArray(snapshot.value.clinicalFeed) ? snapshot.value.clinicalFeed : [],
)

const hasLegacyVisitSummary = computed(() => {
  // 新版快照只要下发了 clinicalFeed 数组（即使在近1年范围内为空 []），绝不回退展示老的未筛选 summary
  if (Array.isArray(snapshot.value.clinicalFeed)) return false
  return Boolean(
    summary.value.ongoingConditions ||
      summary.value.recentVisits ||
      summary.value.recentCheckups,
  )
})

const resolvedSafetyAlerts = computed(() => normalizeSharedSafetyAlerts(snapshot.value))

const friendHomeMedications = computed(() =>
  activeMedications.value.filter((med) => med?.mode !== 'IN_CLINIC'),
)

const friendOngoingItems = computed<Array<Record<string, any>>>(() => {
  if (Array.isArray(snapshot.value.clinicalFeed)) {
    return clinicalFeed.value.filter(
      (item) => item.kind === 'medical' && !isFeedItemRecovered(item),
    )
  }
  return Array.isArray(summary.value.ongoingConditions)
    ? summary.value.ongoingConditions
    : []
})

const latestKnownHospital = computed(() => {
  for (const item of clinicalFeed.value) {
    if (item?.hospitalName) return String(item.hospitalName)
  }
  const recent = summary.value.recentVisits || []
  for (const item of recent) {
    if (item?.hospitalName) return String(item.hospitalName)
  }
  return ''
})

const generatedAtText = computed(() => {
  const value = String(snapshot.value.generatedAt || '')
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) {
    return ''
  }
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})

const attachmentCategoryTabs = computed(() => {
  const all = attachments.value
  const countBy = (fn: (att: SharedAttachment) => boolean) => all.filter(fn).length
  return [
    { key: 'ALL' as const, label: '全部', count: all.length },
    { key: 'IMAGING' as const, label: 'X光/B超', count: countBy((a) => a.category === 'IMAGING') },
    { key: 'LAB_REPORT' as const, label: '化验单', count: countBy((a) => a.category === 'LAB_REPORT') },
    { key: 'SYMPTOM_VIDEO' as const, label: '症状视频', count: countBy((a) => isAttachmentVideo(a)) },
    {
      key: 'DOC' as const,
      label: '病历与专项',
      count: countBy(
        (a) =>
          !isAttachmentVideo(a) &&
          a.category !== 'IMAGING' &&
          a.category !== 'LAB_REPORT',
      ),
    },
  ].filter((tab) => tab.key === 'ALL' || tab.count > 0)
})

const filteredAttachments = computed(() => {
  const tab = activeAttachmentTab.value
  if (tab === 'ALL') return attachments.value
  if (tab === 'IMAGING') return attachments.value.filter((a) => a.category === 'IMAGING')
  if (tab === 'LAB_REPORT') return attachments.value.filter((a) => a.category === 'LAB_REPORT')
  if (tab === 'SYMPTOM_VIDEO') return attachments.value.filter((a) => isAttachmentVideo(a))
  return attachments.value.filter(
    (a) => !isAttachmentVideo(a) && a.category !== 'IMAGING' && a.category !== 'LAB_REPORT',
  )
})

const feedFilterOptions = computed(() => [
  { key: 'ALL' as const, label: '全部' },
  { key: 'ACTIVE' as const, label: '近期跟进' },
  { key: 'MEDICAL' as const, label: '看病' },
  { key: 'CHECKUP' as const, label: '检查' },
])

const galleryDrawerOpen = ref(false)

function feedCardKindClass(item: Record<string, any>): string {
  if (item?.kind !== 'checkup') return 'feed-card__kind--medical'
  const raw = String(item?.checkupType || item?.checkupTypeLabel || '').toUpperCase()
  if (raw === 'IMAGING' || raw.includes('X光') || raw.includes('B超') || raw.includes('影像')) {
    return 'feed-card__kind--imaging'
  }
  if (
    raw === 'ALLERGY' ||
    raw === 'GENETIC' ||
    raw.includes('过敏') ||
    raw.includes('基因')
  ) {
    return 'feed-card__kind--special'
  }
  return 'feed-card__kind--checkup'
}

function isFeedItemRecovered(item: Record<string, any> | null | undefined): boolean {
  if (!item) return false
  if (item.statusCode === 'RECOVERED') return true
  if (item.status === 'RECOVERED' || item.status === '已康复') return true
  if (item.kind === 'medical' && item.isOngoing === false) return true
  return false
}

function formatSpecialMetaLines(
  meta: Record<string, any> | null | undefined,
): Array<{ text: string; alert: boolean }> {
  if (!meta || typeof meta !== 'object') return []
  const kind = String(meta.kind || '').toUpperCase()
  const lines: Array<{ text: string; alert: boolean }> = []
  if (kind === 'GENETIC' && Array.isArray(meta.items)) {
    for (const it of meta.items.slice(0, 12)) {
      const name = String(it?.label || it?.gene || '').trim()
      if (!name) continue
      const outcome = String(it?.outcome || it?.riskLevel || '').toUpperCase()
      const rawRes = String(it?.rawResult || it?.genotype || '').trim()
      const note = String(it?.safetyAlert || it?.clinicalNote || '').trim()
      const isAlert = outcome === 'HIGH_RISK' || Boolean(note)
      const statusText =
        rawRes ||
        (outcome === 'HIGH_RISK' ? '高危突变' : outcome === 'CARRIER' ? '携带' : '正常')
      lines.push({
        text: `基因 ${name}：${statusText}${note ? `（${note}）` : ''}`,
        alert: isAlert,
      })
    }
  } else if (kind === 'ALLERGY' && Array.isArray(meta.results)) {
    const positives = meta.results.filter((r: any) =>
      ['STRONG_POSITIVE', 'POSITIVE', 'WEAK_POSITIVE', 'SUSPECTED'].includes(
        String(r?.level || '').toUpperCase(),
      ),
    )
    if (positives.length > 0) {
      lines.push({
        text: `过敏阳性项：${positives
          .slice(0, 10)
          .map((r: any) => r.allergen)
          .filter(Boolean)
          .join('、')}`,
        alert: true,
      })
    }
  }
  return lines
}

const filteredClinicalFeed = computed(() => {
  const f = activeFeedFilter.value
  if (f === 'ALL') return clinicalFeed.value
  if (f === 'MEDICAL') return clinicalFeed.value.filter((item) => item.kind === 'medical')
  if (f === 'CHECKUP') return clinicalFeed.value.filter((item) => item.kind === 'checkup')
  return clinicalFeed.value.filter(
    (item) => item.kind === 'medical' && !isFeedItemRecovered(item),
  )
})

onLoad((options: any) => {
  const previewFlag = Array.isArray(options?.preview) ? options.preview[0] : options?.preview
  if (String(previewFlag || '') === '1') {
    isOwnerPreview.value = true
    loadOwnerPreview()
    return
  }

  const value = Array.isArray(options?.token) ? options.token[0] : options?.token
  token.value = typeof value === 'string' ? value : ''
  const retryFlag = Array.isArray(options?.retry) ? options.retry[0] : options?.retry
  uni.setNavigationBarTitle({ title: '健康资料' })
  if (!token.value && retryFlag === '1') {
    loadError.value = '分享链接生成超时，请让家长在网络稳定后重新发送一次。'
    isLoading.value = false
    return
  }
  void load()
})

function applySnapshotData(data: Record<string, any>) {
  snapshot.value = data || {}
  attachments.value = Array.isArray(data?.attachments) ? data.attachments : []
  const suffix = data?.audienceMode === 'FRIEND' ? '照护交代卡' : '临床转诊单'
  uni.setNavigationBarTitle({
    title: data?.dogName ? `${data.dogName} · ${suffix}` : suffix,
  })
}

function loadOwnerPreview() {
  isLoading.value = true
  loadError.value = ''
  try {
    const cached = uni.getStorageSync('health_share_owner_preview')
    if (!cached || !cached.snapshot) {
      throw new Error('预览已过期，请返回分享页重新打开')
    }
    applySnapshotData(cached.snapshot)
  } catch (error: any) {
    loadError.value = error?.message || '预览读取失败，请返回分享页重试'
  } finally {
    isLoading.value = false
  }
}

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

    applySnapshotData(body.data)
  } catch (error: any) {
    loadError.value = error?.message || '链接可能已失效'
  } finally {
    isLoading.value = false
  }
}

function safetyAlertKindLabel(kind: string): string {
  if (kind === 'GENETIC_RISK') return '基因药敏风险'
  if (kind === 'VACCINE_REACTION') return '疫苗严重反应'
  return '过敏禁忌'
}

function formatVetActiveMedMeta(med: Record<string, any>): string {
  const parts: string[] = []
  if (med.dose) parts.push(`单次 ${med.dose}`)
  if (med.mode === 'LONG_TERM') {
    if (med.freq) parts.push(`每日${med.freq}次`)
    parts.push('长期维持')
  } else if (med.mode === 'EVERY_OTHER_DAY') {
    parts.push('隔天1次')
  } else if (med.mode === 'AS_NEEDED') {
    parts.push('按需使用')
  } else if (med.freq) {
    parts.push(`每日${med.freq}次`)
  }
  if (med.days) parts.push(`疗程${med.days}天`)
  if (med.endDate) parts.push(`至 ${med.endDate}`)
  else if (med.startDate) parts.push(`${med.startDate} 起`)
  return parts.join(' · ') || '疗程内用药'
}

function formatFriendMedSchedule(med: Record<string, any>): string {
  const parts: string[] = []
  if (med.dose) parts.push(`每次喂 ${med.dose}`)
  if (med.mode === 'EVERY_OTHER_DAY') parts.push('隔天喂 1 次')
  else if (med.mode === 'AS_NEEDED') parts.push('出现症状时按医嘱喂')
  else if (med.freq) parts.push(`每天 ${med.freq} 次`)
  if (med.times && Array.isArray(med.times) && med.times.length > 0) {
    parts.push(`时间参考 ${med.times.join(' / ')}`)
  }
  if (med.endDate) parts.push(`喂到 ${med.endDate}`)
  else if (med.mode === 'LONG_TERM') parts.push('每天长期维持')
  return parts.join(' · ') || '按主人交代喂服'
}

function formatFeedMedications(item: Record<string, any>): string {
  if (Array.isArray(item.medicationItems) && item.medicationItems.length > 0) {
    return item.medicationItems
      .map((m: any) => formatMedicationCompactLabel(m))
      .filter(Boolean)
      .join('、')
  }
  if (Array.isArray(item.medications) && item.medications.length > 0) {
    return item.medications.join('、')
  }
  return ''
}

function isFeedLabExpanded(id: string): boolean {
  return Boolean(expandedLabFeedIds.value[id])
}

function toggleFeedLabExpand(id: string) {
  expandedLabFeedIds.value = {
    ...expandedLabFeedIds.value,
    [id]: !expandedLabFeedIds.value[id],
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

function resolveAttachmentUrl(att: SharedAttachment | Record<string, any>): string {
  const raw = String(att?.url || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  return `${getBaseUrl().replace(/\/+$/, '')}${raw.replace(/^\/api\/v1/, '')}`
}

function isAttachmentVideo(att: SharedAttachment | Record<string, any>): boolean {
  if (String(att?.fileType || '').toLowerCase() === 'video') return true
  if (String(att?.category || '').toUpperCase() === 'SYMPTOM_VIDEO') return true
  const target = `${att?.name || ''} ${att?.url || ''}`.split('?')[0].toLowerCase()
  return /\.(mp4|mov|m4v|webm)\b/.test(target)
}

function isAttachmentImage(att: SharedAttachment | Record<string, any>): boolean {
  if (isAttachmentVideo(att)) return false
  const ft = String(att?.fileType || '').toLowerCase()
  if (ft === 'image') return true
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx'].includes(ft)) return false
  const cleanName = String(att?.name || att?.url || '').split('?')[0].split('#')[0].toLowerCase()
  return !['pdf', 'doc', 'docx', 'xls', 'xlsx'].some((ext) => cleanName.endsWith(`.${ext}`))
}

function attachmentCategoryBadge(category?: string): string {
  const upper = String(category || '').toUpperCase()
  if (upper === 'IMAGING') return 'X光/B超'
  if (upper === 'LAB_REPORT') return '化验单'
  if (upper === 'SPECIAL_REPORT') return '专项报告'
  if (upper === 'SYMPTOM_VIDEO') return '症状视频'
  if (upper === 'MEDICAL_DOC') return '病历处方'
  return '医疗原件'
}

async function openAttachmentItem(item: SharedAttachment | Record<string, any>) {
  if (!item) return
  const url = resolveAttachmentUrl(item)
  if (!url) return

  if (isAttachmentVideo(item)) {
    const previewMedia = (uni as any).previewMedia
    if (typeof previewMedia === 'function') {
      previewMedia({
        sources: [{ url, type: 'video' }],
        current: 0,
      })
      return
    }
    uni.showToast({ title: '请在微信客户端中点击播放症状视频', icon: 'none' })
    return
  }

  const cleanName = String(item.name || item.url || '').split('?')[0].split('#')[0].toLowerCase()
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

  const allImageUrls = attachments.value
    .filter((att) => isAttachmentImage(att))
    .map((att) => resolveAttachmentUrl(att))
    .filter(Boolean)

  uni.previewImage({
    urls: allImageUrls.includes(url) ? allImageUrls : [url],
    current: url,
  })
}
</script>

<style scoped lang="scss">
@import '../../styles/health-section.scss';

.page {
  min-height: 100vh;
  padding: 22rpx 24rpx calc(56rpx + env(safe-area-inset-bottom));
  background: #f2f5f1;
}

.page--friend {
  background: #f8f4ec;
}

.preview-banner {
  margin-bottom: 18rpx;
  padding: 14rpx 20rpx;
  border-radius: 16rpx;
  background: #e3f1e8;
  border: 1rpx solid #b7d8c4;
}

.preview-banner__text {
  display: block;
  font-size: 22rpx;
  font-weight: 600;
  color: #165436;
  text-align: center;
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
  padding: 30rpx 32rpx;
  border-radius: 26rpx;
  color: #f3eddd;
  background: linear-gradient(150deg, #214537 0%, #152d24 100%);
  box-shadow: 0 16rpx 34rpx rgba(21, 45, 36, 0.18);
}

.hero--friend {
  background: linear-gradient(150deg, #7f512c 0%, #5b381d 100%);
  box-shadow: 0 16rpx 34rpx rgba(91, 56, 29, 0.18);
}

.hero__badge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.hero__eyebrow {
  font-size: 22rpx;
  letter-spacing: 0.1em;
  color: #e0c58e;
  font-weight: 600;
}

.hero__scope-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  background: rgba(255, 255, 255, 0.14);
  color: #f4eedf;
}

.hero__title {
  display: block;
  margin-top: 12rpx;
  font-size: 42rpx;
  font-weight: 800;
}

.hero__subtitle {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: rgba(243, 237, 221, 0.88);
}

.hero__time {
  display: block;
  margin-top: 12rpx;
  font-size: 21rpx;
  color: rgba(243, 237, 221, 0.56);
}

.block {
  margin-top: 22rpx;
}

.block__title {
  display: block;
  font-size: 30rpx;
  font-weight: 700;
  color: #1c352a;
}

/* 医疗安全红线置顶卡 */
.safety-card {
  padding: 24rpx 26rpx;
  border-radius: 24rpx;
  background: #fef2f1;
  border: 2rpx solid #d94a3d;
}

.safety-card__title {
  display: block;
  font-size: 27rpx;
  font-weight: 800;
  color: #a9281d;
}

.safety-alert-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid rgba(217, 74, 61, 0.18);
}

.safety-alert-row__tag {
  flex: none;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: #d94a3d;
  color: #ffffff;
  font-size: 20rpx;
  font-weight: 700;
}

.safety-alert-row__body {
  flex: 1;
  min-width: 0;
}

.safety-alert-row__head {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #5b1812;
  line-height: 1.45;
}

.safety-alert-row__detail {
  display: block;
  margin-top: 4rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #7c2c24;
}

.safety-calm-bar {
  padding: 18rpx 22rpx;
  border-radius: 18rpx;
  background: #ebf4ee;
  border: 1rpx solid #c8dfd0;
}

.safety-calm-bar__text {
  font-size: 23rpx;
  color: #26593e;
  font-weight: 600;
}

/* 当前在吃药物卡 */
.active-med-card {
  padding: 24rpx 26rpx;
  border-radius: 24rpx;
  background: #fff9ee;
  border: 2rpx solid #e7b971;
}

.active-med-card__title {
  display: block;
  font-size: 27rpx;
  font-weight: 700;
  color: #8a4d0e;
}

.active-med-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid rgba(231, 185, 113, 0.35);
}

.active-med-row__name {
  font-size: 27rpx;
  font-weight: 700;
  color: #3a2610;
}

.active-med-row__meta {
  font-size: 23rpx;
  color: #7e5220;
}

/* 原件分类速览夹 */
.cat-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 16rpx;
}

.cat-tab {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  background: #eff3ed;
  color: #4f5e53;
}

.cat-tab--on {
  background: #1c4734;
  color: #ffffff;
  font-weight: 600;
}

.gallery-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 18rpx;
}

.gallery-item {
  width: 100%;
}

.gallery-video-caption {
  display: block;
  margin-bottom: 8rpx;
  font-size: 23rpx;
  font-weight: 600;
  color: #2b3a30;
}

.att-video {
  width: 100%;
  height: 360rpx;
  border-radius: 18rpx;
  background: #141c17;
}

.att-video--inline {
  width: 360rpx;
  height: 220rpx;
}

.gallery-img-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 14rpx;
  border-radius: 18rpx;
  background: #f7f9f4;
  border: 1rpx solid #e3e8dd;
}

.gallery-img-row__thumb {
  flex: none;
  width: 120rpx;
  height: 120rpx;
  border-radius: 12rpx;
  background: #e9eee6;
}

.gallery-img-row__info {
  flex: 1;
  min-width: 0;
}

.gallery-img-row__cat {
  display: inline-block;
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  font-size: 20rpx;
  font-weight: 600;
  background: #e2efe7;
  color: #185839;
}

.gallery-img-row__label {
  display: block;
  margin-top: 6rpx;
  font-size: 25rpx;
  font-weight: 600;
  color: #222c25;
}

.gallery-img-row__hint {
  display: block;
  margin-top: 4rpx;
  font-size: 21rpx;
  color: #7c877d;
}

.gallery-doc-badge {
  flex: none;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  background: #dcebf5;
  color: #1c5f87;
  font-size: 20rpx;
  font-weight: 700;
}

/* 完整病程时间轴 */
.feed-head {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.feed-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.feed-filter {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  background: #eff3ed;
  color: #516054;
}

.feed-filter--on {
  background: #1c4734;
  color: #ffffff;
  font-weight: 600;
}

.feed-card {
  margin-top: 22rpx;
  padding-top: 22rpx;
  border-top: 1rpx solid #e8ede4;
}

.feed-card__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.feed-card__kind {
  padding: 3rpx 12rpx;
  border-radius: 8rpx;
  font-size: 21rpx;
  font-weight: 700;
  background: #e4f2ea;
  color: #145a38;
}

.feed-card__kind--checkup {
  background: #e4eff8;
  color: #195d8a;
}

.feed-card__date {
  font-size: 24rpx;
  font-weight: 700;
  color: #2c3830;
}

.feed-card__hosp {
  font-size: 22rpx;
  color: #6b766c;
}

.feed-card__status {
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
}

.feed-card__status--active {
  background: #fff0e5;
  color: #b54708;
}

.feed-card__status--recovered {
  background: #ecfdf3;
  color: #176b41;
}

.feed-card__prov {
  margin-left: auto;
  font-size: 20rpx;
  color: #7c877d;
}

.feed-card__title {
  display: block;
  margin-top: 10rpx;
  font-size: 30rpx;
  font-weight: 700;
  color: #1e2821;
  line-height: 1.4;
}

.feed-lab-box {
  margin-top: 12rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: #f6f8f4;
  border: 1rpx solid #e3e8df;
}

.feed-lab-box__preview {
  margin-top: 0;
}

.feed-lab-toggle {
  margin-top: 10rpx;
  padding-top: 10rpx;
  border-top: 1rpx dashed #d8e0d4;
}

.feed-lab-toggle__text {
  font-size: 23rpx;
  font-weight: 600;
  color: #1a5b3c;
}

.feed-lab-table {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.feed-lab-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  padding: 10rpx 12rpx;
  border-radius: 10rpx;
  background: #ffffff;
}

.feed-lab-row--abn {
  background: #fff6f0;
}

.feed-lab-row__left {
  flex: 1;
  min-width: 0;
}

.feed-lab-row__name {
  display: block;
  font-size: 23rpx;
  color: #263129;
  font-weight: 600;
}

.feed-lab-row__ref {
  display: block;
  margin-top: 2rpx;
  font-size: 20rpx;
  color: #7d887e;
}

.feed-lab-row__right {
  flex: none;
  text-align: right;
}

.feed-lab-row__val {
  font-size: 24rpx;
  font-weight: 700;
  color: #1e2821;
}

.feed-lab-row__flag {
  font-size: 22rpx;
  font-weight: 600;
  color: #c24b18;
}

.feed-inline-atts {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 14rpx;
}

.feed-inline-img-wrap {
  position: relative;
  width: 156rpx;
  height: 156rpx;
  border-radius: 14rpx;
  overflow: hidden;
  background: #e9eee8;
}

.feed-inline-img {
  width: 156rpx;
  height: 156rpx;
}

.feed-inline-img-tag {
  position: absolute;
  left: 8rpx;
  bottom: 8rpx;
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  font-size: 18rpx;
  background: rgba(20, 32, 24, 0.72);
  color: #ffffff;
}

.feed-inline-doc {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background: #f3f7fa;
  border: 1rpx solid #d6e4ef;
}

.feed-inline-doc__ext {
  font-size: 20rpx;
  font-weight: 700;
  color: #1c5f87;
}

.feed-inline-doc__name {
  font-size: 23rpx;
  color: #273742;
}

/* 朋友照护交代卡专属样式 */
.friend-card__step {
  display: block;
  font-size: 28rpx;
  font-weight: 800;
  color: #653c1b;
  margin-bottom: 14rpx;
}

.friend-danger-box {
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #fef1ef;
  border: 1rpx solid #efc1ba;
}

.friend-danger-box__title {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #9e2a1f;
}

.friend-safe-line {
  display: block;
  font-size: 24rpx;
  color: #3f5b47;
  line-height: 1.5;
}

.friend-diet-lines {
  margin-top: 12rpx;
}

.friend-med-list {
  margin-top: 8rpx;
}

.section__sublabel {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #4f3a27;
  margin-bottom: 10rpx;
}

.friend-med-item {
  padding: 16rpx 18rpx;
  margin-bottom: 10rpx;
  border-radius: 14rpx;
  background: #fdf7ee;
  border: 1rpx solid #ecd8bc;
}

.friend-med-item__name {
  display: block;
  font-size: 27rpx;
  font-weight: 700;
  color: #332313;
}

.friend-med-item__usage {
  display: block;
  margin-top: 4rpx;
  font-size: 23rpx;
  color: #714c28;
}

.friend-care-list {
  margin-top: 14rpx;
}

.friend-hosp-line {
  display: flex;
  align-items: baseline;
  gap: 8rpx;
  margin-bottom: 14rpx;
}

.friend-hosp-line__label {
  font-size: 24rpx;
  color: #7a6856;
}

.friend-hosp-line__val {
  font-size: 26rpx;
  font-weight: 700;
  color: #332415;
}

.friend-vac-grid {
  margin-top: 14rpx;
}

/* 通用分区样式 */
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
  margin-top: 12rpx;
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
  margin-top: 16rpx;
  padding-top: 16rpx;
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
  line-height: 1.55;
  color: #575447;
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
  font-size: 42rpx;
  font-weight: 800;
  color: #0e6f78;
}

.weight__change {
  font-size: 24rpx;
  color: #6b6653;
}

.file {
  display: flex;
  align-items: center;
  gap: 16rpx;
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
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.footer {
  margin-top: 30rpx;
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
  margin-top: 14rpx;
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

.file--video {
  background: #eef5f2;
  border: 1rpx solid #c8dfd4;
}

.gallery-video-badge {
  display: inline-flex;
  align-items: center;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #1e3a2f;
  background: #e6f2ec;
  border: 1rpx solid #c4dfd1;
}

.feed-special-box {
  margin-top: 8rpx;
  padding: 10rpx 14rpx;
  border-radius: 12rpx;
  background: #f5f7f5;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.feed-inline-doc--video {
  background: #e9f3ee;
  border-color: #bcd9cb;
}

.safety-card__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
  margin-bottom: 14rpx;
}

.safety-card__icon {
  width: 30rpx;
  height: 30rpx;
  flex-shrink: 0;
}

.safety-card__head .safety-card__title {
  margin-bottom: 0;
}

.gallery-badge-icon {
  width: 24rpx;
  height: 24rpx;
  margin-right: 6rpx;
}

.feed-inline-icon {
  width: 26rpx;
  height: 26rpx;
  flex-shrink: 0;
}

.gallery-entry-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 22rpx 24rpx;
}

.gallery-entry-bar__left {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
  flex: 1;
}

.gallery-entry-bar__icon {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}

.gallery-entry-bar__title {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.gallery-entry-bar__action {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e5a44;
  flex-shrink: 0;
}

.feed-card__kind--medical {
  background: #fdf1e6;
  color: #9a4a12;
}

.feed-card__kind--checkup {
  background: #ebf3ee;
  color: #1e5a44;
}

.feed-card__kind--imaging {
  background: #ebf2f8;
  color: #28547a;
}

.feed-card__kind--special {
  background: #f3eef8;
  color: #6a3b82;
}

.gal-mask {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(18, 28, 22, 0.48);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.gal-sheet {
  background: #f8faf6;
  border-radius: 28rpx 28rpx 0 0;
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: env(safe-area-inset-bottom);
}

.gal-sheet__head {
  padding: 26rpx 28rpx 18rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #ffffff;
  border-bottom: 1rpx solid #e6ece2;
}

.gal-sheet__title {
  font-size: 29rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.gal-sheet__close {
  font-size: 40rpx;
  line-height: 1;
  color: #7c8a7e;
  padding: 0 8rpx;
}

.gal-sheet__tabs {
  padding: 16rpx 24rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  background: #ffffff;
  border-bottom: 1rpx solid #edf2ea;
}

.gal-sheet__scroll {
  padding: 20rpx 24rpx 32rpx;
  max-height: 66vh;
  box-sizing: border-box;
}
</style>
