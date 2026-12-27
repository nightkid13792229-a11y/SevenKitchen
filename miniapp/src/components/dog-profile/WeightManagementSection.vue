<template>
  <view v-if="dogId" class="wm-wrap">
    <!-- ==================== 卡片 1：核心体重与计划卡（单焦点 · 大留白） ==================== -->
    <view v-if="planLoading && !plan" class="wm-surface wm-hero-card wm-hero-card--loading">
      <view class="wm-skeleton-line wm-skeleton-line--sm" />
      <view class="wm-skeleton-line wm-skeleton-line--lg" />
      <view class="wm-skeleton-line wm-skeleton-line--md" />
    </view>

    <view v-else-if="plan" class="wm-surface wm-hero-card">
      <!-- 顶部状态行 + 右上角唯一低频「管理」入口 -->
      <view class="wm-hero-head">
        <view class="wm-hero-head__left">
          <text class="wm-hero-title">{{ planTitle }}</text>
          <view class="wm-status-dot-wrap" :class="statusToneClass">
            <view class="wm-status-dot" />
            <text class="wm-status-text">{{ planStatusShortLabel }}</text>
          </view>
        </view>
        <view class="wm-hero-head__actions">
          <view class="wm-manage-btn" @tap="openWeightShare()">
            <text class="wm-manage-btn__text">晒成果</text>
          </view>
          <view class="wm-manage-btn" @tap="openManageSheet">
            <text class="wm-manage-btn__text">管理</text>
            <SynergyIcon name="sliders" color="#6E766C" :size="24" />
          </view>
        </view>
      </view>

      <!-- 核心体重数字对照 -->
      <view class="wm-weight-row">
        <view class="wm-weight-col">
          <text class="wm-caption">当前体重</text>
          <view class="wm-weight-main">
            <text class="wm-weight-num">{{ formatNum(plan.currentWeightKg) }}</text>
            <text class="wm-weight-unit">kg</text>
            <text class="wm-weight-jin">{{ currentWeightPair.jinText }}</text>
          </view>
        </view>

        <!-- 右侧目标或操作 -->
        <view v-if="plan.status === 'PAUSED'" class="wm-weight-col wm-weight-col--right">
          <button class="wm-pill-btn wm-pill-btn--pine" @tap="resumePlan">恢复计划</button>
        </view>
        <view v-else-if="isPuppyMode" class="wm-weight-col wm-weight-col--right">
          <text class="wm-caption">目标</text>
          <text class="wm-target-val">理想体态</text>
        </view>
        <view v-else-if="plan.status === 'MAINTENANCE'" class="wm-weight-col wm-weight-col--right">
          <text class="wm-caption">维持热量</text>
          <text class="wm-target-val">{{ plan.currentKcal }} kcal/天</text>
        </view>
        <view v-else class="wm-weight-col wm-weight-col--right">
          <text class="wm-caption">目标 {{ formatNum(plan.targetWeightKg) }} kg</text>
          <text class="wm-target-val">{{ plan.currentKcal }} kcal/天</text>
        </view>
      </view>

      <!-- 进度区：成犬进度条 / 维持期 90 天进度条 / 幼犬 14 天肋骨复评行 -->
      <view v-if="plan.status === 'MAINTENANCE'" class="wm-progress">
        <view class="wm-progress__bar">
          <view class="wm-progress__fill wm-progress__fill--emerald" :style="{ width: `${maintenancePercent}%` }" />
        </view>
        <view class="wm-progress__meta">
          <text class="wm-progress__meta-text">第 {{ plan.daysInMaintenance || 1 }} / 90 天</text>
          <text class="wm-progress__meta-text">防反弹巩固</text>
        </view>
      </view>

      <view
        v-else-if="isPuppyMode && plan.status === 'ACTIVE'"
        class="wm-inline-strip"
        :class="{ 'wm-inline-strip--quiet': !plan.needsBcsRecheck }"
        @tap="openBcsSheet(true)"
      >
        <text class="wm-inline-strip__text">
          {{ plan.needsBcsRecheck ? '已满 14 天，摸肋骨复评一次体态' : puppyNextReviewLabel }}
        </text>
        <text class="wm-inline-strip__cta">
          {{ plan.needsBcsRecheck ? '去复评 ›' : '提前复评 ›' }}
        </text>
      </view>

      <view v-else-if="plan.status === 'ACTIVE'" class="wm-progress">
        <view class="wm-progress__bar">
          <view class="wm-progress__fill" :style="{ width: `${plan.progressPercent}%` }" />
        </view>
        <view class="wm-progress__meta">
          <text class="wm-progress__meta-text">
            {{ progressChangeText }}<template v-if="plan.remainingKg > 0"> · 还差 {{ formatNum(plan.remainingKg) }} kg</template>
          </text>
          <text class="wm-progress__meta-text">{{ plan.progressPercent }}%</text>
        </view>
      </view>

      <!-- 称重后待确认单行轻胶囊（仅触发时出现，零长篇说教） -->
      <view v-if="pendingFeedback" class="wm-pace-pill">
        <view class="wm-pace-pill__left">
          <text class="wm-pace-pill__text">{{ compactPendingLabel }}</text>
          <text class="wm-pace-pill__help" @tap="openWeightGuide('muscle')">?</text>
        </view>
        <view class="wm-pace-pill__actions">
          <text
            class="wm-pace-pill__accept"
            @tap="handleWeighInDecision('ACCEPT')"
          >采用</text>
          <text
            class="wm-pace-pill__keep"
            @tap="handleWeighInDecision('KEEP')"
          >忽略</text>
        </view>
      </view>

      <!-- 累计变化 >=8% 轻复评行 -->
      <view v-else-if="!isPuppyMode && plan.needsBcsRecheck && plan.status === 'ACTIVE'" class="wm-inline-strip" @tap="openBcsSheet(false)">
        <text class="wm-inline-strip__text">体重变化明显，可复评一次体态</text>
        <text class="wm-inline-strip__cta">复评 ›</text>
      </view>

      <!-- 阶段达成 / 目标达成的安静轻提示条（仅达成里程碑时展示，零弹窗打扰） -->
      <view
        v-else-if="milestoneShareBanner"
        class="wm-inline-strip"
        @tap="openWeightShare(milestoneShareBanner.moment)"
      >
        <text class="wm-inline-strip__text">{{ milestoneShareBanner.text }}</text>
        <text class="wm-inline-strip__cta">晒好消息 ›</text>
      </view>

      <!-- 底部单行干净入口：每日喂食换算（消除重复的第二张大卡） -->
      <view v-if="hasValidWeight" class="wm-divider-row" @tap="goToFeedingPlanner">
        <text class="wm-divider-row__label">每日喂食换算</text>
        <view class="wm-divider-row__right">
          <text class="wm-divider-row__val">鲜食 · 狗粮 · 零食克数</text>
          <SynergyIcon name="chevron" color="#9BA298" :size="22" />
        </view>
      </view>
    </view>

    <!-- 无计划态：单张极简体重卡 -->
    <view v-else class="wm-surface wm-hero-card">
      <view v-if="hasValidWeight" class="wm-hero-head">
        <text class="wm-hero-title">体重概览</text>
        <view class="wm-manage-btn" @tap="openWeightShare('DAILY_CHECKIN')">
          <text class="wm-manage-btn__text">晒打卡</text>
        </view>
      </view>
      <view class="wm-weight-row">
        <view class="wm-weight-col">
          <text class="wm-caption">当前体重</text>
          <view v-if="hasValidWeight" class="wm-weight-main">
            <text class="wm-weight-num">{{ formatNum(dogProfile?.currentWeightKg) }}</text>
            <text class="wm-weight-unit">kg</text>
            <text class="wm-weight-jin">{{ formatKgAndJinPair(dogProfile?.currentWeightKg ?? 0).jinText }}</text>
          </view>
          <text v-else class="wm-missing-text">暂未记录</text>
        </view>

        <view class="wm-weight-col wm-weight-col--right">
          <view v-if="isReproductionStage" class="wm-status-dot-wrap wm-status-dot-wrap--amber">
            <view class="wm-status-dot" />
            <text class="wm-status-text">孕哺期保护中</text>
          </view>
          <button
            v-else-if="!hasValidWeight"
            class="wm-pill-btn wm-pill-btn--pine"
            @tap="openWeighSheet()"
          >
            先记体重
          </button>
          <button
            v-else
            class="wm-pill-btn wm-pill-btn--pine"
            @tap="handleStartPlanEntry"
          >
            制定体重计划
          </button>
        </view>
      </view>

      <view v-if="hasValidWeight" class="wm-divider-row" @tap="goToFeedingPlanner">
        <text class="wm-divider-row__label">每日喂食换算</text>
        <view class="wm-divider-row__right">
          <text class="wm-divider-row__val">鲜食 · 狗粮 · 零食克数</text>
          <SynergyIcon name="chevron" color="#9BA298" :size="22" />
        </view>
      </view>
    </view>

    <!-- ==================== 卡片 2：纯净体重趋势卡 ==================== -->
    <view v-if="records.length > 0" class="wm-surface wm-chart-card">
      <view class="wm-section-head">
        <view class="wm-pace-pill__left">
          <text class="wm-section-title">趋势</text>
        </view>
        <view class="wm-hero-head__actions">
          <view class="wm-seg">
            <text
              v-for="opt in chartRangeOptions"
              :key="opt.key"
              class="wm-seg__item"
              :class="{ active: chartRange === opt.key }"
              @tap="switchChartRange(opt.key)"
            >{{ opt.label }}</text>
          </view>
          <view class="wm-manage-btn" @tap="openWeightShare()">
            <text class="wm-manage-btn__text">分享</text>
          </view>
        </view>
      </view>

      <view v-if="!hasAnyModalOpen" class="wm-chart-box">
        <canvas
          canvas-id="weightChart"
          id="weightChart"
          class="wm-chart-canvas"
          :style="{ width: '100%', height: '188px' }"
        />
      </view>
      <view v-else class="wm-chart-placeholder" />
    </view>

    <!-- 空态：极简两行 -->
    <view v-if="recordsLoaded && records.length === 0" class="wm-empty">
      <text class="wm-empty__title">还没有体重记录</text>
      <text class="wm-empty__desc">点击下方「记体重」开始记录</text>
    </view>

    <!-- ==================== 卡片 3：极简历史记录列表 ==================== -->
    <view v-if="records.length > 0" class="wm-surface wm-history-card">
      <view class="wm-section-head">
        <text class="wm-section-title">记录</text>
        <text class="wm-history-count">{{ totalRecordsCount }} 条</text>
      </view>

      <view class="wm-record-list">
        <view
          v-for="(record, index) in visibleRecords"
          :key="record.id"
          class="wm-record-row"
          :class="{ 'wm-record-row--first': index === 0 }"
          @tap="startEditRecord(record)"
        >
          <view class="wm-record-row__left">
            <text class="wm-record-row__date">{{ record.recordDate }}</text>
            <text v-if="record.note" class="wm-record-row__note">{{ record.note }}</text>
          </view>
          <view class="wm-record-row__right">
            <text class="wm-record-row__kg">{{ formatNum(record.weightKg) }} kg</text>
            <text class="wm-record-row__jin">{{ formatKgAndJinPair(record.weightKg).jinText }}</text>
            <text
              v-if="deltaBadgeFor(record, index).text"
              class="wm-record-row__delta"
              :class="`wm-record-row__delta--${deltaBadgeFor(record, index).tone}`"
            >{{ deltaBadgeFor(record, index).text }}</text>
            <SynergyIcon name="chevron" color="#C2C7BF" :size="20" />
          </view>
        </view>
      </view>

      <view
        v-if="records.length > RECENT_LIMIT"
        class="wm-history-toggle"
        @tap="historyExpanded = !historyExpanded"
      >
        <text class="wm-history-toggle__text">
          {{ historyExpanded ? '收起记录' : `展开全部 ${records.length} 条` }}
        </text>
      </view>
    </view>

    <!-- 页面最底部安静的二级科普入口（零打扰，100% 科普藏入二级页） -->
    <view class="wm-guide-entry" @tap="openWeightGuide()">
      <text class="wm-guide-entry__text">科学控重指南 ›</text>
    </view>

    <!-- ==================== 半屏抽屉 1：极简「记体重 / 修改记录」 ==================== -->
    <view v-if="editorVisible && !typoConfirm" class="wm-sheet-mask" @tap="cancelEditor">
      <view class="wm-sheet wm-sheet--scroll" @tap.stop="">
        <view class="wm-sheet__handle" />
        <view class="wm-sheet__head">
          <view class="wm-pace-pill__left">
            <text class="wm-sheet__title">{{ editingRecordId ? '修改体重' : '记体重' }}</text>
            <text class="wm-pace-pill__help" @tap="openWeightGuide('weigh')">?</text>
          </view>
          <view class="wm-sheet__head-right">
            <picker mode="date" :value="formData.recordDate" :end="todayDate" @change="onDateChange">
              <view class="wm-date-pill">
                <text class="wm-date-pill__text">{{ datePillLabel }}</text>
              </view>
            </picker>
            <text class="wm-sheet__close" @tap="cancelEditor">取消</text>
          </view>
        </view>
        <scroll-view scroll-y class="wm-sheet__body">

        <view class="wm-weigh-center">
          <view class="wm-seg weight-unit-toggle">
            <text
              v-for="option in weightUnitOptions"
              :key="option.value"
              class="wm-seg__item"
              :class="{ active: weightUnit === option.value }"
              @tap="onWeightUnitChange(option.value)"
            >{{ option.label }}</text>
          </view>

          <view class="wm-weigh-input-wrap">
            <input
              class="wm-weigh-num-input"
              type="digit"
              :focus="weightInputFocused"
              :value="weightInputText"
              placeholder="0.0"
              @input="onWeightInput"
            />
            <text class="wm-weigh-num-unit">{{ weightUnit === 'KG' ? 'kg' : '斤' }}</text>
          </view>

          <text v-if="weightEcho" class="wm-weigh-echo">{{ weightEcho }}</text>
        </view>

        <input
          class="wm-note-input"
          type="text"
          v-model="formData.note"
          placeholder="添加备注（选填，如空腹）"
        />

        <button
          class="wm-primary-btn"
          :class="{ 'wm-primary-btn--disabled': isSavingRecord }"
          :loading="isSavingRecord"
          :disabled="isSavingRecord"
          @tap="handleSaveRecordTap"
        >
          {{ isSavingRecord ? '保存中...' : '保存' }}
        </button>

        <view v-if="editingRecordId" class="wm-sheet__delete-wrap">
          <text class="wm-sheet__delete" @tap="deleteRecord(editingRecordId)">删除这条记录</text>
        </view>
        </scroll-view>
      </view>
    </view>

    <!-- ==================== 半屏抽屉 1B：斤/公斤输反一键纠偏确认 ==================== -->
    <view v-if="typoConfirm" class="wm-sheet-mask" @tap="typoConfirm = null">
      <view class="wm-sheet" @tap.stop="">
        <view class="wm-sheet__handle" />
        <text class="wm-sheet__title wm-sheet__title--center">确认一下单位？</text>
        <text class="wm-typo-desc">
          {{
            typoConfirm.isLikelyJinAsKg && typoConfirm.suggestedKg
              ? `本次输入 ${typoConfirm.enteredRaw} 公斤（${formatNum(typoConfirm.enteredRaw * 2)} 斤），上次记录为 ${formatNum(typoConfirm.previousWeightKg)} 公斤。`
              : `本次与上次相差约 ${typoConfirm.changePercent}%，请确认数字无误。`
          }}
        </text>
        <view class="wm-typo-actions">
          <button
            v-if="typoConfirm.isLikelyJinAsKg && typoConfirm.suggestedKg"
            class="wm-primary-btn"
            @tap="confirmTypoSuggested"
          >
            记为 {{ typoConfirm.suggestedKg }} 公斤（{{ typoConfirm.enteredRaw }} 斤）
          </button>
          <button
            class="wm-secondary-btn"
            @tap="confirmTypoOriginal"
          >
            确认是 {{ typoConfirm.enteredKg }} 公斤
          </button>
        </view>
      </view>
    </view>

    <!-- ==================== 半屏抽屉 2：统一「管理计划」面板 ==================== -->
    <view v-if="showManageSheet && plan" class="wm-sheet-mask" @tap="closeManageSheet">
      <view class="wm-sheet wm-sheet--scroll" @tap.stop="">
        <view class="wm-sheet__handle" />
        <view class="wm-sheet__head">
          <text class="wm-sheet__title">管理计划</text>
          <text class="wm-sheet__close" @tap="closeManageSheet">关闭</text>
        </view>
        <scroll-view scroll-y class="wm-sheet__body">

        <!-- 非幼犬模式：目标体重与三档/±5%微调 -->
        <view v-if="!isPuppyMode && plan.status !== 'MAINTENANCE'" class="wm-manage-block">
          <view class="wm-manage-row">
            <view>
              <text class="wm-manage-label">目标体重</text>
              <text class="wm-manage-val">{{ formatNum(plan.targetWeightKg) }} kg（{{ targetWeightPair.jinText }}）</text>
            </view>
            <text class="wm-manage-link" @tap="goToAdjustPlan">修改与历史 ›</text>
          </view>
        </view>

        <view v-if="!isPuppyMode" class="wm-manage-block">
          <view class="wm-manage-row">
            <text class="wm-manage-label">每日目标总热量</text>
            <text class="wm-manage-val">{{ draftKcal }} kcal/天</text>
          </view>

          <view class="wm-tier-grid">
            <view
              v-for="level in plan.availableIntensities"
              :key="level.key"
              class="wm-tier-item"
              :class="{ active: isTierSelected(level.kcal), disabled: !level.allowed }"
              @tap="pickTierKcal(level)"
            >
              <text class="wm-tier-item__name">{{ level.label }}</text>
              <text class="wm-tier-item__kcal">{{ level.kcal }}</text>
            </view>
          </view>

          <view class="wm-nudge-row">
            <view class="wm-nudge-btn" @tap="nudgeDraft(-5)">
              <text class="wm-nudge-btn__text">-5%</text>
            </view>
            <text class="wm-nudge-safe">安全范围 {{ plan.floorKcal }} ~ {{ plan.ceilingKcal }}</text>
            <view class="wm-nudge-btn" @tap="nudgeDraft(5)">
              <text class="wm-nudge-btn__text">+5%</text>
            </view>
          </view>

          <button
            v-if="draftKcal !== plan.currentKcal"
            class="wm-primary-btn wm-primary-btn--sm"
            :disabled="submittingKcal"
            @tap="saveTierAndKcal"
          >
            {{ submittingKcal ? '更新中...' : `保存新热量（${draftKcal} kcal/天）` }}
          </button>
        </view>

        <!-- 称重提醒设置 -->
        <view class="wm-manage-block">
          <view class="wm-manage-row">
            <view>
              <text class="wm-manage-label">
                {{ isPuppyMode ? '每 14 天复评提醒' : `每 ${plan.weighInCycleDays || 7} 天称重提醒` }}
              </text>
              <picker
                v-if="draftRemindEnabled"
                mode="selector"
                :range="hourOptions"
                :value="draftRemindHour"
                @change="onRemindHourChange"
              >
                <text class="wm-manage-sub">{{ formatHour(draftRemindHour) }} 提醒 ▾</text>
              </picker>
            </view>
            <switch
              color="#1E3A2F"
              :checked="draftRemindEnabled"
              @change="onDraftRemindToggle"
            />
          </view>

          <view class="wm-remind-mini-actions">
            <text class="wm-remind-mini-btn" @tap="triggerWechatRemindSubscribe">
              微信通知（余 {{ plan.remindWechatQuota || 0 }} 次）
            </text>
            <text class="wm-remind-mini-btn" @tap="syncReminderToPhoneCalendar">
              写入手机日历
            </text>
          </view>
        </view>

        <!-- 暂停计划 & 终止计划（内联二次确认） -->
        <view v-if="!confirmingEnd" class="wm-manage-footer">
          <button
            v-if="plan.status !== 'PAUSED'"
            class="wm-secondary-btn wm-manage-footer__btn"
            :disabled="pausingPlan"
            @tap="handlePausePlan"
          >
            暂停计划
          </button>
          <button
            v-else
            class="wm-primary-btn wm-manage-footer__btn"
            @tap="resumePlanFromSheet"
          >
            恢复计划
          </button>
          <button
            class="wm-danger-soft-btn wm-manage-footer__btn"
            @tap="confirmingEnd = true"
          >
            终止计划
          </button>
        </view>

        <view v-else class="wm-manage-footer">
          <button
            class="wm-secondary-btn wm-manage-footer__btn"
            @tap="confirmingEnd = false"
          >
            暂不终止
          </button>
          <button
            class="wm-danger-btn wm-manage-footer__btn"
            @tap="executeEndPlan"
          >
            确认终止
          </button>
        </view>
        </scroll-view>
      </view>
    </view>

    <!-- ==================== 半屏抽屉 3：当页 30 秒摸肋骨测体态 ==================== -->
    <view v-if="showBcsSheet" class="wm-sheet-mask" @tap="showBcsSheet = false">
      <view class="wm-sheet wm-sheet--scroll" @tap.stop="">
        <view class="wm-sheet__handle" />
        <view class="wm-sheet__head">
          <text class="wm-sheet__title">{{ bcsSheetIsPuppyReview ? '复评肋骨手感' : '摸一摸胸侧肋骨' }}</text>
          <view class="wm-sheet__head-right">
            <text class="wm-sheet__guide-link" @tap="openWeightGuide('bcs')">怎么摸 ›</text>
            <text class="wm-sheet__close" @tap="showBcsSheet = false">关闭</text>
          </view>
        </view>

        <scroll-view scroll-y class="wm-sheet__body">
        <image
          v-if="bcsGuideImage && !bcsImageFailed"
          class="wm-bcs-guide-img"
          :src="bcsGuideImage"
          mode="aspectFit"
          @error="bcsImageFailed = true"
        />

        <view class="wm-bcs-options">
          <view
            v-for="opt in bcsOptions"
            :key="opt.bcs"
            class="wm-bcs-option"
            @tap="handlePickBcsOption(opt.bcs)"
          >
            <text class="wm-bcs-option__label">{{ opt.label }}</text>
            <text class="wm-bcs-option__tag">{{ bcsOptionTag(opt.bcs) }}</text>
          </view>
        </view>
        </scroll-view>
      </view>
    </view>

    <!-- ==================== 半屏抽屉 4：理想体态方向自选 ==================== -->
    <view v-if="showDirectionSheet" class="wm-sheet-mask" @tap="showDirectionSheet = false">
      <view class="wm-sheet" @tap.stop="">
        <view class="wm-sheet__handle" />
        <view class="wm-sheet__head">
          <text class="wm-sheet__title">选择计划方向</text>
          <text class="wm-sheet__close" @tap="showDirectionSheet = false">关闭</text>
        </view>
        <view class="wm-dir-actions">
          <button class="wm-primary-btn" @tap="pickDirectionAndGo('LOSS')">开启减重计划</button>
          <button class="wm-secondary-btn" @tap="pickDirectionAndGo('GAIN')">开启增重计划</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { getCurrentInstance, ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import SynergyIcon from '../common/SynergyIcon.vue'
import { request } from '../../utils/api'
import { dogApi } from '../../api/dogs'
import { todayDateText } from '../../utils/date'
import {
  MAX_WEIGHT_KG,
  formatWeightForInput,
  getWeightRangeHint,
  parseWeightInputToKg,
  type WeightUnit,
  formatWeightEcho,
} from '../../utils/weight-unit'
import {
  BCS_QUESTIONS,
  applyBcsScoreMap,
  getBcsLabel,
} from '../../utils/bcs-questionnaire'
import {
  weightGoalPlanApi,
  getDirectionLabel,
  type WeighInFeedbackView,
  type WeightGoalPlanView,
} from '../../api/weight-goal-plan'
import {
  detectWeightUnitTypo,
  filterWeightRecordsByRange,
  formatKgAndJinPair,
  formatWeightRecordDateTick,
  getWeightChartDateTickIndexes,
  getWeightDeltaBadge,
  getWeightSyncSignalKey,
  getWeightSyncValueKey,
  sampleWeightChartPoints,
  type WeightChartRange,
} from '../../utils/weight-management'
import {
  addWeightCycleToPhoneCalendar,
  requestWeightWechatSubscribe,
} from '../../utils/weight-reminder'

interface WeightRecord {
  id: string
  recordDate: string
  weightKg: number
  note?: string
  syncedToProfile: boolean
}

const RECENT_LIMIT = 5

const props = defineProps<{
  dogId: string
  externalSave?: boolean
  embedded?: boolean
  showAddEntry?: boolean
  externalOverlayOpen?: boolean
  dogProfile?: {
    dogName?: string
    currentWeightKg?: number | null
    bcsScore?: number | null
    bcsScoreConfirmed?: boolean
    bcsScoreMap?: number[] | null
    lifeStageOverride?: string | null
  }
}>()

const emit = defineEmits<{
  (event: 'dirty-change', value: boolean): void
  (event: 'records-changed', payload?: { syncedWeightKg?: number | null }): void
  (event: 'overlay-change', value: boolean): void
  (event: 'profile-updated'): void
  (event: 'cancel-entry'): void
}>()

// ==================== 计划与抽屉状态 ====================

const plan = ref<WeightGoalPlanView | null>(null)
const planLoading = ref(false)
const pausingPlan = ref(false)
const submittingDecision = ref(false)
const showManageSheet = ref(false)
const confirmingEnd = ref(false)
const draftKcal = ref(0)
const submittingKcal = ref(false)

const draftRemindEnabled = ref(false)
const draftRemindHour = ref(9)
const hourOptions = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)

const showBcsSheet = ref(false)
const bcsSheetIsPuppyReview = ref(false)
const bcsImageFailed = ref(false)
const bcsOptions = BCS_QUESTIONS[0]?.options || []
const bcsGuideImage = BCS_QUESTIONS[0]?.image || ''

const showDirectionSheet = ref(false)

const chartRange = ref<WeightChartRange>('3m')
const chartRangeOptions: Array<{ key: WeightChartRange; label: string }> = [
  { key: '3m', label: '近3月' },
  { key: '1y', label: '近1年' },
  { key: 'all', label: '全部' },
]

// ==================== 计算属性 ====================

const isPuppyMode = computed(() => plan.value?.planMode === 'PUPPY_BODY_CONDITION')

const isReproductionStage = computed(() => {
  const stage = String(props.dogProfile?.lifeStageOverride || '').toUpperCase()
  return stage === 'PREGNANCY' || stage === 'LACTATION'
})

const planTitle = computed(() => {
  if (!plan.value) return ''
  if (plan.value.status === 'MAINTENANCE') return '稳重巩固期'
  if (isPuppyMode.value) return '幼犬体态管理'
  return plan.value.direction === 'LOSS' ? '减重计划' : '增重计划'
})

const planStatusShortLabel = computed(() => {
  if (!plan.value) return ''
  if (plan.value.status === 'PAUSED') return '已暂停（按日常饭量）'
  if (plan.value.status === 'MAINTENANCE') {
    return `第 ${plan.value.daysInMaintenance || 1} / 90 天`
  }
  if (isPuppyMode.value) return '正餐足量 · 零零食'
  return '生效中'
})

const statusToneClass = computed(() => {
  if (!plan.value) return ''
  if (plan.value.status === 'PAUSED') return 'wm-status-dot-wrap--amber'
  return 'wm-status-dot-wrap--emerald'
})

const maintenancePercent = computed(() => {
  const days = plan.value?.daysInMaintenance || 1
  return Math.min(100, Math.max(4, Math.round((days / 90) * 100)))
})

const pendingFeedback = computed<WeighInFeedbackView | null>(() => {
  const pending = plan.value?.pendingAdjustment
  return pending && pending.status === 'pending' ? pending : null
})

const compactPendingLabel = computed(() => {
  const fb = pendingFeedback.value
  if (!fb) return ''
  if (fb.assessmentType === 'goal_reached') {
    return `已达标，建议转维持 ${fb.suggestedKcal} kcal`
  }
  if (fb.assessmentType === 'loss_fast') {
    return `掉秤偏快，建议调至 ${fb.suggestedKcal} kcal`
  }
  if (fb.assessmentType === 'loss_slow') {
    return `节奏偏慢，建议调至 ${fb.suggestedKcal} kcal`
  }
  return `${fb.tag}，建议 ${fb.suggestedKcal} kcal`
})

const currentWeightPair = computed(() =>
  formatKgAndJinPair(plan.value?.currentWeightKg ?? 0),
)
const targetWeightPair = computed(() =>
  formatKgAndJinPair(plan.value?.targetWeightKg ?? 0),
)

const hasValidWeight = computed(() => {
  const weight = props.dogProfile?.currentWeightKg
  return typeof weight === 'number' && weight > 0
})

function formatNum(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : String(rounded)
}

function formatHour(hour: number) {
  return `${String(Math.min(23, Math.max(0, Math.round(hour)))).padStart(2, '0')}:00`
}

const puppyNextReviewLabel = computed(() => {
  const next = plan.value?.nextReviewDate
  if (!next) return '每 14 天摸肋骨复评一次体态'
  const dt = new Date(next)
  if (Number.isNaN(dt.getTime())) return '每 14 天摸肋骨复评一次体态'
  return `下次肋骨复评：${dt.getMonth() + 1}月${dt.getDate()}日`
})

function bcsOptionTag(rawBcs: number): string {
  const mapped = applyBcsScoreMap(rawBcs, props.dogProfile?.bcsScoreMap, bcsOptions) ?? rawBcs
  if (mapped <= 2) return '过瘦'
  if (mapped === 3) return '偏瘦'
  if (mapped <= 5) return '理想'
  if (mapped === 6) return '微胖'
  if (mapped <= 7) return '偏胖'
  return '明显超重'
}

// ==================== 路由与业务入口 ====================

function handleStartPlanEntry() {
  if (!props.dogProfile?.bcsScoreConfirmed) {
    openBcsSheet(false)
    return
  }
  const bcs = props.dogProfile?.bcsScore ?? 5
  if (bcs >= 6) {
    goToCreatePlan('LOSS')
  } else if (bcs <= 3) {
    goToCreatePlan('GAIN')
  } else {
    showDirectionSheet.value = true
  }
}

function pickDirectionAndGo(direction: 'LOSS' | 'GAIN') {
  showDirectionSheet.value = false
  goToCreatePlan(direction)
}

function goToCreatePlan(direction?: 'LOSS' | 'GAIN') {
  const dirQuery = direction ? `&direction=${direction}` : ''
  uni.navigateTo({
    url: `/pages/weight-goal-plan/index?dogId=${encodeURIComponent(props.dogId)}&mode=create${dirQuery}`,
  })
}

function goToAdjustPlan() {
  closeManageSheet()
  uni.navigateTo({
    url: `/pages/weight-goal-plan/index?dogId=${encodeURIComponent(props.dogId)}&mode=adjust`,
  })
}

function goToFeedingPlanner() {
  uni.navigateTo({
    url: `/pages/calculate-portion/index?dogId=${encodeURIComponent(props.dogId)}&from=weight`,
  })
}

function openWeightGuide(section?: 'bcs' | 'muscle' | 'weigh' | 'treats' | 'redflags') {
  const query = section ? `?section=${section}` : ''
  uni.navigateTo({
    url: `/pages/weight-goal-plan/guide${query}`,
  })
}

const milestoneShareBanner = computed(() => {
  const p = plan.value
  if (!p) return null
  if (p.status === 'MAINTENANCE' || p.goalReached) {
    return {
      moment: 'GOAL_REACHED' as const,
      text: '理想体态已达成，留张纪念卡分享给朋友吧',
    }
  }
  if (p.status === 'ACTIVE' && !isPuppyMode.value) {
    if (p.progressPercent >= 75) {
      return { moment: 'MILESTONE' as const, text: `已完成目标 ${p.progressPercent}%，冲刺阶段达成` }
    }
    if (p.progressPercent >= 50) {
      return { moment: 'MILESTONE' as const, text: `已完成目标 ${p.progressPercent}%，半程达成` }
    }
    if (p.progressPercent >= 25) {
      return { moment: 'MILESTONE' as const, text: `已完成目标 ${p.progressPercent}%，达成第一阶段小目标` }
    }
  }
  return null
})

function openWeightShare(moment?: 'DAILY_CHECKIN' | 'MILESTONE' | 'GOAL_REACHED') {
  if (!props.dogId) return
  const momentQuery = moment ? `&moment=${encodeURIComponent(moment)}` : ''
  uni.navigateTo({
    url: `/pages/weight-goal-plan/share?dogId=${encodeURIComponent(props.dogId)}${momentQuery}`,
  })
}

async function loadPlan() {
  if (!props.dogId) {
    plan.value = null
    return
  }
  planLoading.value = true
  try {
    const res = await weightGoalPlanApi.current(props.dogId)
    plan.value = res.code === 0 ? (res.data ?? null) : null
  } catch {
    plan.value = null
  } finally {
    planLoading.value = false
  }
}

// ==================== 微信订阅续约（严格在点击回调首个 await 前同步调起） ====================

function renewWechatSubscribeIfEnabled() {
  if (!props.dogId || !plan.value?.remindEnabled || !plan.value?.remindTemplateId) {
    return null
  }
  return requestWeightWechatSubscribe({
    dogId: props.dogId,
    templateId: plan.value.remindTemplateId,
    silent: true,
  }).catch(() => ({ accepted: false as const, remainingQuota: undefined }))
}

function applyRenewedQuotaAfterPlanLoad(
  renewTask: Promise<{ accepted: boolean; remainingQuota?: number }> | null,
) {
  if (!renewTask) return
  void renewTask.then((res) => {
    if (res?.accepted && plan.value) {
      if (typeof res.remainingQuota === 'number') {
        plan.value = { ...plan.value, remindWechatQuota: res.remainingQuota }
      } else {
        void loadPlan()
      }
    }
  })
}

function triggerWechatRemindSubscribe() {
  if (!props.dogId) return
  const subscribeTask = requestWeightWechatSubscribe({
    dogId: props.dogId,
    templateId: plan.value?.remindTemplateId,
  })
  void subscribeTask.then((res) => {
    if (res?.accepted) {
      void loadPlan()
    }
  })
}

async function syncReminderToPhoneCalendar() {
  if (!plan.value) return
  await addWeightCycleToPhoneCalendar({
    dogName: props.dogProfile?.dogName || '狗狗',
    directionLabel: isPuppyMode.value ? '幼犬体态管理' : getDirectionLabel(plan.value.direction),
    cycleDays: plan.value.weighInCycleDays || 7,
    hour: draftRemindHour.value,
    nextReviewDate: plan.value.nextReviewDate,
  })
}

// ==================== 管理计划抽屉操作 ====================

function openManageSheet() {
  if (!plan.value) return
  draftKcal.value = plan.value.currentKcal
  draftRemindEnabled.value = Boolean(plan.value.remindEnabled)
  draftRemindHour.value =
    typeof plan.value.remindHour === 'number' ? plan.value.remindHour : 9
  confirmingEnd.value = false
  showManageSheet.value = true
}

function closeManageSheet() {
  showManageSheet.value = false
  confirmingEnd.value = false
}

function isTierSelected(kcal: number) {
  return Math.abs(draftKcal.value - kcal) <= 2
}

function pickTierKcal(level: { key: string; label: string; kcal: number; allowed: boolean }) {
  if (!level.allowed) {
    uni.showToast({ title: '该档位超出安全热量范围', icon: 'none' })
    return
  }
  draftKcal.value = level.kcal
}

function nudgeDraft(deltaPct: number) {
  if (!plan.value) return
  const next = Math.round(draftKcal.value * (1 + deltaPct / 100))
  const clamped = Math.min(Math.max(next, plan.value.floorKcal), plan.value.ceilingKcal)
  if (clamped === draftKcal.value) {
    uni.showToast({
      title: deltaPct < 0 ? '已达安全下限' : '已达安全上限',
      icon: 'none',
    })
    return
  }
  draftKcal.value = clamped
}

async function saveTierAndKcal() {
  if (!props.dogId || !plan.value || submittingKcal.value) return
  submittingKcal.value = true
  try {
    const res = await weightGoalPlanApi.updateCustomKcal(props.dogId, {
      targetKcal: draftKcal.value,
    })
    if (res.code === 0 && res.data) {
      plan.value = res.data
      uni.showToast({ title: '每日目标热量已更新', icon: 'none' })
    } else {
      uni.showToast({ title: res.message || '更新失败', icon: 'none' })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '更新失败', icon: 'none' })
  } finally {
    submittingKcal.value = false
  }
}

async function onDraftRemindToggle(e: any) {
  draftRemindEnabled.value = Boolean(e?.detail?.value)
  await persistReminderSettings()
}

async function onRemindHourChange(e: any) {
  const idx = Number(e?.detail?.value)
  if (Number.isFinite(idx) && idx >= 0 && idx <= 23) {
    draftRemindHour.value = idx
    await persistReminderSettings()
  }
}

async function persistReminderSettings() {
  if (!props.dogId) return
  try {
    const res = await weightGoalPlanApi.updateReminder(props.dogId, {
      enabled: draftRemindEnabled.value,
      hour: draftRemindHour.value,
    })
    if (res.code === 0 && res.data) {
      plan.value = res.data
    }
  } catch {
    uni.showToast({ title: '提醒设置保存失败', icon: 'none' })
  }
}

async function handlePausePlan() {
  if (!props.dogId || pausingPlan.value) return
  pausingPlan.value = true
  try {
    const res = await weightGoalPlanApi.pause(props.dogId)
    if (res.code === 0 && res.data) {
      plan.value = res.data
      closeManageSheet()
      uni.showToast({ title: '计划已暂停，已恢复日常饭量', icon: 'none' })
    } else {
      uni.showToast({ title: res.message || '暂停失败', icon: 'none' })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '暂停失败', icon: 'none' })
  } finally {
    pausingPlan.value = false
  }
}

async function resumePlanFromSheet() {
  closeManageSheet()
  await resumePlan()
}

const resumingPlan = ref(false)
const endingPlan = ref(false)

async function resumePlan() {
  if (resumingPlan.value) return
  resumingPlan.value = true
  const renewTask = renewWechatSubscribeIfEnabled()
  try {
    const result = await weightGoalPlanApi.resume(props.dogId)
    if (result.code === 0) {
      plan.value = result.data ?? null
      applyRenewedQuotaAfterPlanLoad(renewTask)
      uni.showToast({ title: '计划已恢复生效', icon: 'none' })
    } else {
      uni.showToast({ title: result.message || '恢复失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '恢复失败', icon: 'none' })
  } finally {
    resumingPlan.value = false
  }
}

async function executeEndPlan() {
  if (!props.dogId || !plan.value || endingPlan.value) return
  endingPlan.value = true
  try {
    const shouldComplete =
      plan.value.status === 'MAINTENANCE' || plan.value.goalReached
    const result = shouldComplete
      ? await weightGoalPlanApi.end(props.dogId)
      : await weightGoalPlanApi.cancel(props.dogId)
    if (result.code === 0) {
      closeManageSheet()
      uni.showToast({ title: '计划已终止，已恢复日常饭量', icon: 'none' })
      await loadPlan()
    } else {
      uni.showToast({ title: result.message || '操作失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
  } finally {
    endingPlan.value = false
  }
}

async function handleWeighInDecision(decision: 'ACCEPT' | 'KEEP') {
  if (!props.dogId || submittingDecision.value) return
  submittingDecision.value = true
  try {
    const res = await weightGoalPlanApi.resolveWeighInDecision(props.dogId, { decision })
    if (res.code === 0 && res.data) {
      plan.value = res.data
      uni.showToast({
        title: decision === 'ACCEPT' ? '已采用新热量方案' : '已保持当前热量',
        icon: 'none',
      })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '处理失败', icon: 'none' })
  } finally {
    submittingDecision.value = false
  }
}

// ==================== 当页 30 秒摸肋骨测体态抽屉 ====================

function openBcsSheet(isPuppyReview: boolean) {
  bcsSheetIsPuppyReview.value = isPuppyReview
  bcsImageFailed.value = false
  showBcsSheet.value = true
}

async function handlePickBcsOption(rawBcs: number) {
  if (!props.dogId) return
  const mappedBcs =
    applyBcsScoreMap(rawBcs, props.dogProfile?.bcsScoreMap, bcsOptions) ?? rawBcs
  showBcsSheet.value = false

  try {
    if (bcsSheetIsPuppyReview.value && isPuppyMode.value) {
      const res = await weightGoalPlanApi.completePuppyBcsReview(props.dogId, mappedBcs)
      emit('profile-updated')
      await loadPlan()
      if (res.code === 0 && res.data?.completed) {
        uni.showToast({ title: '已回到理想体态，控体态达标', icon: 'success' })
      } else {
        uni.showToast({ title: `已记录复评：${getBcsLabel(mappedBcs)}`, icon: 'none' })
      }
      return
    }

    await dogApi.update(props.dogId, {
      bcsScore: mappedBcs,
      bcsScoreConfirmed: true,
    })
    emit('profile-updated')

    if (plan.value) {
      await loadPlan()
      const currentPlan = plan.value
      const reachedIdealAdult =
        currentPlan &&
        currentPlan.planMode !== 'PUPPY_BODY_CONDITION' &&
        currentPlan.status === 'ACTIVE' &&
        ((currentPlan.direction === 'LOSS' && mappedBcs <= 5) ||
          (currentPlan.direction === 'GAIN' && mappedBcs >= 4))
      if (reachedIdealAdult) {
        uni.showModal({
          title: '体态已回到理想状态',
          content: `当前体重 ${formatNum(currentPlan.currentWeightKg)} kg 已摸到理想肋骨手感，可把目标体重调整为当前体重并转入维持巩固。`,
          cancelText: '继续原计划',
          confirmText: '去调目标',
          success: (modalRes) => {
            if (modalRes.confirm) {
              goToAdjustPlan()
            }
          },
        })
      } else {
        uni.showToast({ title: `已更新体态：${getBcsLabel(mappedBcs)}`, icon: 'none' })
      }
      return
    }

    if (mappedBcs >= 6) {
      goToCreatePlan('LOSS')
    } else if (mappedBcs <= 3) {
      goToCreatePlan('GAIN')
    } else {
      uni.showToast({ title: '体态理想，如需控重可再次点制定计划', icon: 'none' })
    }
  } catch {
    uni.showToast({ title: '体态保存失败，请重试', icon: 'none' })
  }
}

// ==================== 极简「记体重」抽屉与单位防呆 ====================

const weightUnit = ref<WeightUnit>('KG')
const weightUnitOptions: Array<{ value: WeightUnit; label: string }> = [
  { value: 'KG', label: '公斤' },
  { value: 'JIN', label: '斤' },
]
const weightInputText = ref('')
const componentInstance = getCurrentInstance()?.proxy as any
const weightInputFocused = ref(false)

const records = ref<WeightRecord[]>([])
const totalRecordsCount = ref(0)
const recordsLoaded = ref(false)
const isSavingRecord = ref(false)

const editingRecordId = ref<string | null>(null)
const localEditorOpen = ref(false)
const historyExpanded = ref(false)

const typoConfirm = ref<{
  isLikelyJinAsKg: boolean
  suggestedKg: number | null
  changePercent: number
  enteredRaw: number
  enteredKg: number
  previousWeightKg: number
} | null>(null)

const editorVisible = computed(() => Boolean(props.showAddEntry || localEditorOpen.value))

const progressChangeText = computed(() => {
  if (!plan.value) return ''
  const raw = Number(plan.value.changedKg || 0)
  const absText = formatNum(Math.abs(raw))
  if (raw < 0) {
    return plan.value.direction === 'LOSS' ? `较起始上升 ${absText} kg` : `较起始下降 ${absText} kg`
  }
  return `${plan.value.direction === 'LOSS' ? '已减' : '已增'} ${absText} kg`
})

const hasAnyModalOpen = computed(() =>
  Boolean(
    editorVisible.value ||
      showManageSheet.value ||
      showBcsSheet.value ||
      showDirectionSheet.value ||
      typoConfirm.value ||
      props.externalOverlayOpen,
  ),
)

watch(hasAnyModalOpen, (open) => {
  emit('overlay-change', open)
  if (!open && records.value.length > 0) {
    void nextTick().then(() => drawChartWithRetry())
  }
})

const visibleRecords = computed(() =>
  historyExpanded.value ? records.value : records.value.slice(0, RECENT_LIMIT),
)

const todayDate = computed(() => todayDateText())

const formData = ref({
  recordDate: todayDateText(),
  weightKg: '',
  note: '',
})

const datePillLabel = computed(() => {
  if (!formData.value.recordDate || formData.value.recordDate === todayDate.value) {
    return '今天 ▾'
  }
  return `${formData.value.recordDate.slice(5)} ▾`
})

const weightEcho = computed(() =>
  formData.value.weightKg
    ? formatWeightEcho(formData.value.weightKg, weightUnit.value)
    : '',
)

const hasPendingWeightInput = computed(() =>
  Boolean(
    editorVisible.value &&
      (String(weightInputText.value || '').trim() || String(formData.value.note || '').trim()),
  ),
)

watch(hasPendingWeightInput, (value) => emit('dirty-change', value), { immediate: true })

watch(
  () => props.showAddEntry,
  (visible) => {
    if (visible && !editingRecordId.value) {
      formData.value.recordDate = todayDateText()
      formData.value.weightKg = ''
      weightInputText.value = ''
      formData.value.note = ''
      weightInputFocused.value = true
    }
  },
)

watch(
  () => props.dogId,
  (nextDogId, prevDogId) => {
    if (nextDogId && nextDogId !== prevDogId) {
      resetForDog()
      void loadRecords()
      void loadPlan()
    }
  },
)

onMounted(() => {
  if (props.dogId) {
    void loadRecords()
    void loadPlan()
  }
})

onUnmounted(() => {
  emit('overlay-change', false)
})

function resetForDog() {
  records.value = []
  plan.value = null
  editingRecordId.value = null
  localEditorOpen.value = false
  historyExpanded.value = false
  formData.value.weightKg = ''
  weightInputText.value = ''
  formData.value.note = ''
  formData.value.recordDate = todayDateText()
}

function openWeighSheet() {
  editingRecordId.value = null
  formData.value.recordDate = todayDateText()
  formData.value.weightKg = ''
  weightInputText.value = ''
  formData.value.note = ''
  localEditorOpen.value = true
  weightInputFocused.value = true
}

function focusWeightInput() {
  openWeighSheet()
}

function reload() {
  void Promise.all([loadRecords(), loadPlan()])
}

defineExpose({ saveRecord: handleSaveRecordTap, focusInput: focusWeightInput, reload })

function onWeightInput(event: any) {
  const raw = String(event?.detail?.value ?? '')
  weightInputText.value = raw
  formData.value.weightKg = parseWeightInputToKg(raw, weightUnit.value)
}

function onWeightUnitChange(unit: WeightUnit) {
  if (unit === weightUnit.value) return
  formData.value.weightKg = parseWeightInputToKg(weightInputText.value, weightUnit.value)
  weightUnit.value = unit
  weightInputText.value = formatWeightForInput(formData.value.weightKg, weightUnit.value)
}

function onDateChange(e: any) {
  formData.value.recordDate = e.detail.value
}

function startEditRecord(record: WeightRecord) {
  editingRecordId.value = record.id
  localEditorOpen.value = true
  formData.value.recordDate = record.recordDate
  formData.value.weightKg = String(record.weightKg)
  weightInputText.value = formatWeightForInput(record.weightKg, weightUnit.value)
  formData.value.note = record.note || ''
  weightInputFocused.value = true
}

function cancelEditor() {
  editingRecordId.value = null
  localEditorOpen.value = false
  weightInputFocused.value = false
  formData.value.weightKg = ''
  weightInputText.value = ''
  formData.value.note = ''
  formData.value.recordDate = todayDateText()
  emit('cancel-entry')
}

async function loadRecords() {
  if (!props.dogId) return
  try {
    const res = await request({
      url: `/dogs/${props.dogId}/weight-records?limit=200`,
      method: 'GET',
    })
    if (res.code === 0 && res.data) {
      records.value = res.data.records || []
      totalRecordsCount.value =
        typeof res.data.total === 'number' ? res.data.total : records.value.length
      if (records.value.length > 0 && !hasAnyModalOpen.value) {
        await nextTick()
        drawChartWithRetry()
      }
    }
  } catch (err) {
    console.error('[WeightManagementSection] Failed to load records:', err)
  } finally {
    recordsLoaded.value = true
  }
}

async function handleSaveRecordTap() {
  if (isSavingRecord.value) return
  if (!props.dogId) {
    uni.showToast({ title: '请先选择狗狗', icon: 'none' })
    return
  }

  const parsedWeight = parseFloat(formData.value.weightKg || '')
  if (!Number.isFinite(parsedWeight) || parsedWeight <= 0 || parsedWeight > MAX_WEIGHT_KG) {
    uni.showToast({ title: getWeightRangeHint(weightUnit.value), icon: 'none' })
    return
  }

  // 防呆检测：新建记录时对比最近有效体重（> 15% 或疑似斤输成公斤）
  const baselineKg = records.value[0]?.weightKg ?? props.dogProfile?.currentWeightKg ?? null
  const rawInputVal = parseFloat(weightInputText.value || '')
  if (!editingRecordId.value && baselineKg && Number.isFinite(rawInputVal)) {
    const warning = detectWeightUnitTypo({
      inputValue: rawInputVal,
      unit: weightUnit.value,
      previousWeightKg: baselineKg,
    })
    if (warning) {
      typoConfirm.value = {
        ...warning,
        enteredRaw: rawInputVal,
        enteredKg: parsedWeight,
        previousWeightKg: baselineKg,
      }
      return
    }
  }

  await persistWeightRecord(parsedWeight)
}

async function confirmTypoSuggested() {
  const suggested = typoConfirm.value?.suggestedKg
  typoConfirm.value = null
  if (suggested && suggested > 0) {
    await persistWeightRecord(suggested)
  }
}

async function confirmTypoOriginal() {
  const enteredKg = typoConfirm.value?.enteredKg
  typoConfirm.value = null
  if (enteredKg && enteredKg > 0) {
    await persistWeightRecord(enteredKg)
  }
}

async function persistWeightRecord(weightKg: number) {
  const latestOtherDate =
    (editingRecordId.value
      ? records.value.find((r) => r.id !== editingRecordId.value)?.recordDate
      : records.value[0]?.recordDate) || ''
  const isLatest = !latestOtherDate || formData.value.recordDate >= latestOtherDate
  const renewTask = renewWechatSubscribeIfEnabled()

  isSavingRecord.value = true
  try {
    const res: any = editingRecordId.value
      ? await dogApi.updateWeightRecord(editingRecordId.value, {
          recordDate: formData.value.recordDate,
          weightKg,
          note: formData.value.note || '',
          syncedToProfile: isLatest,
        })
      : await dogApi.createWeightRecord(props.dogId, {
          recordDate: formData.value.recordDate,
          weightKg,
          note: formData.value.note || undefined,
          syncedToProfile: isLatest,
        })

    if (res.code === 0) {
      if (isLatest) {
        uni.setStorageSync(getWeightSyncSignalKey(props.dogId), Date.now())
        uni.setStorageSync(getWeightSyncValueKey(props.dogId), weightKg)
      }
      const wasEdit = Boolean(editingRecordId.value)
      await Promise.all([loadRecords(), loadPlan()])
      applyRenewedQuotaAfterPlanLoad(renewTask)
      cancelEditor()
      emit('records-changed', { syncedWeightKg: isLatest ? weightKg : null })

      const feedback = res.data?.planFeedback as WeighInFeedbackView | null | undefined
      if (feedback?.assessmentType === 'good') {
        uni.showToast({ title: feedback.tag || '节奏理想', icon: 'none' })
      } else if (feedback?.assessmentType === 'acute_drop_alert') {
        uni.showToast({ title: feedback.tag || '短期下降较多，请留意状态', icon: 'none' })
      } else {
        uni.showToast({ title: wasEdit ? '已更新' : '已记录', icon: 'success' })
      }
    } else {
      uni.showToast({ title: res?.message || '保存失败', icon: 'none' })
    }
  } catch (err) {
    console.error('[WeightManagementSection] Failed to save record:', err)
    uni.showToast({ title: '保存失败', icon: 'none' })
  } finally {
    isSavingRecord.value = false
  }
}

function deleteRecord(recordId: string) {
  uni.showModal({
    title: '删除这条体重记录？',
    content: '删除后会自动对齐最新体重与计划进度。',
    confirmText: '确认删除',
    confirmColor: '#B94F3A',
    success: async (res) => {
      if (!res.confirm) return
      try {
        await request({
          url: `/dogs/weight-records/${recordId}`,
          method: 'DELETE',
        })
        cancelEditor()
        await Promise.all([loadRecords(), loadPlan()])
        emit('records-changed', { syncedWeightKg: null })
        uni.showToast({ title: '已删除', icon: 'success' })
      } catch (err) {
        console.error('[WeightManagementSection] Failed to delete record:', err)
        uni.showToast({ title: '删除失败', icon: 'none' })
      }
    },
  })
}

function deltaBadgeFor(record: WeightRecord, index: number) {
  if (index === records.value.length - 1) {
    return { text: '', tone: 'neutral' as const }
  }
  const prev = records.value[index + 1]
  return getWeightDeltaBadge(
    record.weightKg,
    prev.weightKg,
    isPuppyMode.value ? null : (plan.value?.direction ?? null),
  )
}

function switchChartRange(range: WeightChartRange) {
  if (chartRange.value === range) return
  chartRange.value = range
  void nextTick().then(() => drawChartWithRetry())
}

function drawChartWithRetry() {
  if (hasAnyModalOpen.value) return
  const delays = [0, 200]
  delays.forEach((delay) => {
    setTimeout(() => {
      if (hasAnyModalOpen.value) return
      try {
        drawChart()
      } catch (error) {
        console.error('[WeightManagementSection] 趋势图绘制失败:', error)
      }
    }, delay)
  })
}

function drawChart() {
  const ctx = uni.createCanvasContext('weightChart', componentInstance)
  // @ts-ignore
  const windowInfo = uni.getWindowInfo?.() || uni.getSystemInfoSync?.()
  const screenWidth = windowInfo?.windowWidth || 375
  const canvasWidth = Math.floor(screenWidth * 0.84)
  const canvasHeight = 188
  const padding = { left: 16, right: 20, top: 24, bottom: 22 }

  const filtered = filterWeightRecordsByRange(records.value, chartRange.value)
  const chartData = sampleWeightChartPoints([...filtered].reverse(), 24)
  if (chartData.length === 0) return

  const weights = chartData.map((r) => r.weightKg)
  const showTarget =
    Boolean(plan.value) &&
    !isPuppyMode.value &&
    plan.value!.status !== 'PAUSED' &&
    plan.value!.targetWeightKg > 0
  const targetKg = showTarget ? plan.value!.targetWeightKg : null

  const dataMin = Math.min(...weights)
  const dataMax = Math.max(...weights)
  const dataSpan = Math.max(0.4, dataMax - dataMin)
  const padY = Math.max(0.3, dataSpan * 0.25)

  // 若目标体重离当前区间不太远，画入真实坐标系；太远时在底部贴边标注，避免把折线压扁
  const targetInRange =
    targetKg !== null &&
    targetKg >= dataMin - dataSpan * 2.5 &&
    targetKg <= dataMax + dataSpan * 2.5

  const minWeight = Math.max(
    0,
    Math.min(dataMin, targetInRange && targetKg !== null ? targetKg : dataMin) - padY,
  )
  const maxWeight =
    Math.max(dataMax, targetInRange && targetKg !== null ? targetKg : dataMax) + padY
  const weightRange = Math.max(0.4, maxWeight - minWeight)

  const chartWidth = canvasWidth - padding.left - padding.right
  const chartHeight = canvasHeight - padding.top - padding.bottom
  const mapY = (w: number) =>
    canvasHeight - padding.bottom - ((w - minWeight) / weightRange) * chartHeight

  // 柔和底线
  ctx.setStrokeStyle('#EAECE7')
  ctx.setLineWidth(1)
  ctx.beginPath()
  ctx.moveTo(padding.left, canvasHeight - padding.bottom)
  ctx.lineTo(canvasWidth - padding.right, canvasHeight - padding.bottom)
  ctx.stroke()

  // 目标体重虚线（超视口时按方向贴顶或贴底，避免增重目标错画在底部）
  if (showTarget && targetKg !== null) {
    const isAboveViewport = !targetInRange && targetKg > dataMax
    const ty = targetInRange
      ? mapY(targetKg)
      : isAboveViewport
        ? padding.top + 8
        : canvasHeight - padding.bottom - 2
    ctx.setStrokeStyle('#2A7B53')
    ctx.setLineWidth(1)
    if (typeof (ctx as any).setLineDash === 'function') {
      ;(ctx as any).setLineDash([4, 4])
    }
    ctx.beginPath()
    ctx.moveTo(padding.left, ty)
    ctx.lineTo(canvasWidth - padding.right, ty)
    ctx.stroke()
    if (typeof (ctx as any).setLineDash === 'function') {
      ;(ctx as any).setLineDash([])
    }
    ctx.setFillStyle('#2A7B53')
    ctx.setFontSize(10)
    const label = targetInRange
      ? `目标 ${formatNum(targetKg)}`
      : isAboveViewport
        ? `目标 ${formatNum(targetKg)} ↑`
        : `目标 ${formatNum(targetKg)} ↓`
    const labelY = isAboveViewport ? ty + 12 : ty - 5
    ctx.fillText(label, padding.left + 2, labelY)
  }

  // 按真实日期跨度映射 X 轴
  const timestamps = chartData.map((r) => new Date(r.recordDate).getTime())
  const minTs = Math.min(...timestamps)
  const maxTs = Math.max(...timestamps)
  const tsSpan = maxTs - minTs

  const points = chartData.map((record, index) => {
    const ratio =
      chartData.length === 1
        ? 0.5
        : tsSpan > 0
          ? (timestamps[index] - minTs) / tsSpan
          : index / (chartData.length - 1)
    const x = padding.left + ratio * chartWidth
    const y = mapY(record.weightKg)
    return { x, y, weight: record.weightKg, recordDate: record.recordDate }
  })

  // 平滑三次贝塞尔曲线
  ctx.setStrokeStyle('#1E3A2F')
  ctx.setLineWidth(2.2)
  ctx.beginPath()
  points.forEach((point, index) => {
    if (index === 0) {
      ctx.moveTo(point.x, point.y)
    } else {
      const prev = points[index - 1]
      const cx = (prev.x + point.x) / 2
      ctx.bezierCurveTo(cx, prev.y, cx, point.y, point.x, point.y)
    }
  })
  ctx.stroke()

  // 首尾节点数字标注（克制不拥挤）
  points.forEach((point, index) => {
    const isLast = index === points.length - 1
    const isFirst = index === 0
    ctx.beginPath()
    ctx.setFillStyle(isLast ? '#1E3A2F' : '#FFFFFF')
    ctx.setStrokeStyle('#1E3A2F')
    ctx.setLineWidth(2)
    ctx.arc(point.x, point.y, isLast ? 4.2 : 2.8, 0, 2 * Math.PI)
    ctx.fill()
    ctx.stroke()

    if (isFirst || isLast) {
      ctx.setFillStyle('#18201B')
      ctx.setFontSize(11)
      const text = point.weight.toFixed(1)
      const textWidth = text.length * 6
      let textX = point.x - textWidth / 2
      if (textX < padding.left) textX = padding.left
      if (textX + textWidth > canvasWidth - padding.right) {
        textX = canvasWidth - padding.right - textWidth
      }
      ctx.fillText(text, textX, point.y - 9)
    }
  })

  // 底部日期刻度
  ctx.setFillStyle('#9BA298')
  ctx.setFontSize(10)
  const tickIndexes = new Set(getWeightChartDateTickIndexes(points.length))
  points.forEach((point, index) => {
    if (!tickIndexes.has(index)) return
    const text = formatWeightRecordDateTick(point.recordDate)
    const textWidth = text.length * 5.2
    let textX = point.x - textWidth / 2
    if (textX < padding.left) textX = padding.left
    if (textX + textWidth > canvasWidth - padding.right) {
      textX = canvasWidth - padding.right - textWidth
    }
    ctx.fillText(text, textX, canvasHeight - 5)
  })

  ctx.draw()
}
</script>

<style scoped lang="scss">
.wm-wrap {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.wm-surface {
  background: #ffffff;
  border-radius: 36rpx;
  padding: 36rpx 34rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
  box-shadow: 0 4rpx 24rpx rgba(20, 34, 26, 0.035);
}

.wm-hero-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 28rpx;
}

.wm-hero-card--loading {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.wm-skeleton-line {
  border-radius: 14rpx;
  background: #eff1ed;
}

.wm-skeleton-line--sm {
  width: 36%;
  height: 28rpx;
}

.wm-skeleton-line--lg {
  width: 62%;
  height: 60rpx;
}

.wm-skeleton-line--md {
  width: 100%;
  height: 24rpx;
}

.wm-inline-strip--quiet {
  background: #f7f8f6;
}

.wm-inline-strip--quiet .wm-inline-strip__text {
  color: #6e766c;
}

.wm-inline-strip--quiet .wm-inline-strip__cta {
  color: #6e766c;
  font-weight: 600;
}

.wm-hero-head__left {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.wm-hero-head__actions {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-shrink: 0;
}

.wm-hero-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-status-dot-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
}

.wm-status-dot {
  width: 10rpx;
  height: 10rpx;
  border-radius: 50%;
  background: #2a7b53;
}

.wm-status-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #2a7b53;
}

.wm-status-dot-wrap--amber .wm-status-dot {
  background: #b0651a;
}

.wm-status-dot-wrap--amber .wm-status-text {
  color: #b0651a;
}

.wm-manage-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 8rpx 12rpx;
}

.wm-manage-btn__text {
  font-size: 24rpx;
  font-weight: 500;
  color: #6e766c;
}

.wm-weight-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-weight-col {
  display: flex;
  flex-direction: column;
}

.wm-weight-col--right {
  align-items: flex-end;
  text-align: right;
}

.wm-caption {
  font-size: 23rpx;
  color: #8c948a;
}

.wm-weight-main {
  margin-top: 6rpx;
  display: flex;
  align-items: baseline;
  gap: 6rpx;
}

.wm-weight-num {
  font-size: 62rpx;
  font-weight: 700;
  line-height: 1;
  color: #18201b;
}

.wm-weight-unit {
  font-size: 28rpx;
  font-weight: 600;
  color: #18201b;
}

.wm-weight-jin {
  margin-left: 8rpx;
  font-size: 24rpx;
  color: #9ba298;
}

.wm-missing-text {
  margin-top: 10rpx;
  font-size: 32rpx;
  font-weight: 600;
  color: #8c948a;
}

.wm-target-val {
  margin-top: 8rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-pill-btn {
  margin: 0;
  padding: 0 32rpx;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 999rpx;
  font-size: 25rpx;
  font-weight: 600;
}

.wm-pill-btn::after {
  border: none;
}

.wm-pill-btn--pine {
  background: #1e3a2f;
  color: #ffffff;
}

.wm-progress {
  margin-top: 28rpx;
}

.wm-progress__bar {
  height: 10rpx;
  border-radius: 999rpx;
  background: #eceee9;
  overflow: hidden;
}

.wm-progress__fill {
  height: 100%;
  border-radius: 999rpx;
  background: #1e3a2f;
}

.wm-progress__fill--emerald {
  background: #2a7b53;
}

.wm-progress__meta {
  margin-top: 12rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-progress__meta-text {
  font-size: 22rpx;
  color: #8c948a;
}

.wm-pace-pill {
  margin-top: 24rpx;
  padding: 18rpx 22rpx;
  border-radius: 20rpx;
  background: #fdf5f2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-pace-pill__left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.wm-pace-pill__text {
  font-size: 23rpx;
  font-weight: 600;
  color: #b94f3a;
}

.wm-pace-pill__help {
  width: 30rpx;
  height: 30rpx;
  line-height: 30rpx;
  text-align: center;
  border-radius: 999rpx;
  background: rgba(185, 79, 58, 0.14);
  color: #b94f3a;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.wm-pace-pill__actions {
  display: flex;
  align-items: center;
  gap: 18rpx;
  flex-shrink: 0;
}

.wm-pace-pill__accept {
  padding: 8rpx 20rpx;
  border-radius: 14rpx;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 22rpx;
  font-weight: 600;
}

.wm-pace-pill__keep {
  font-size: 22rpx;
  color: #9ba298;
}

.wm-inline-strip {
  margin-top: 24rpx;
  padding: 18rpx 24rpx;
  border-radius: 20rpx;
  background: #f4f7f5;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-inline-strip__text {
  font-size: 23rpx;
  font-weight: 500;
  color: #1e3a2f;
}

.wm-inline-strip__cta {
  font-size: 23rpx;
  font-weight: 700;
  color: #2a7b53;
}

.wm-divider-row {
  margin-top: 28rpx;
  padding-top: 26rpx;
  border-top: 1rpx solid #f0f2ee;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-divider-row__label {
  font-size: 24rpx;
  color: #6e766c;
}

.wm-divider-row__right {
  display: flex;
  align-items: center;
  gap: 6rpx;
}

.wm-divider-row__val {
  font-size: 24rpx;
  font-weight: 600;
  color: #18201b;
}

/* 卡片 2 & 3 */
.wm-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.wm-section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-seg {
  display: inline-flex;
  padding: 4rpx;
  border-radius: 18rpx;
  background: #eef0ec;
}

.wm-seg__item {
  padding: 8rpx 20rpx;
  border-radius: 14rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #6e766c;
}

.wm-seg__item.active {
  background: #ffffff;
  color: #18201b;
  box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.06);
}

.wm-chart-box {
  width: 100%;
  height: 188px;
}

.wm-chart-canvas {
  display: block;
}

.wm-chart-placeholder {
  height: 188px;
}

.wm-history-count {
  font-size: 23rpx;
  color: #9ba298;
}

.wm-record-list {
  display: flex;
  flex-direction: column;
}

.wm-record-row {
  padding: 24rpx 0;
  border-top: 1rpx solid #f2f4f0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-record-row--first {
  border-top: none;
}

.wm-record-row__left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.wm-record-row__date {
  font-size: 25rpx;
  color: #6e766c;
}

.wm-record-row__note {
  font-size: 22rpx;
  color: #9ba298;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.wm-record-row__right {
  display: flex;
  align-items: baseline;
  gap: 14rpx;
  flex-shrink: 0;
}

.wm-record-row__kg {
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-record-row__jin {
  font-size: 23rpx;
  color: #9ba298;
}

.wm-record-row__delta {
  font-size: 22rpx;
  font-weight: 600;
}

.wm-record-row__delta--good {
  color: #2a7b53;
}

.wm-record-row__delta--warn {
  color: #b0651a;
}

.wm-record-row__delta--alert {
  color: #b94f3a;
}

.wm-record-row__delta--neutral {
  color: #9ba298;
}

.wm-history-toggle {
  padding-top: 18rpx;
  text-align: center;
}

.wm-history-toggle__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #6e766c;
}

.wm-empty {
  padding: 56rpx 24rpx;
  text-align: center;
}

.wm-empty__title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: #18201b;
}

.wm-empty__desc {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #8c948a;
}

/* ==================== 半屏抽屉统一规范 ==================== */
.wm-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: rgba(18, 24, 20, 0.44);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.wm-sheet {
  background: #ffffff;
  border-radius: 44rpx 44rpx 0 0;
  padding: 20rpx 36rpx calc(48rpx + env(safe-area-inset-bottom));
  max-height: 84vh;
  overflow-y: auto;
}

.wm-sheet--scroll {
  display: flex;
  flex-direction: column;
  max-height: 84vh;
  overflow: hidden;
}

.wm-sheet__body {
  flex: 1;
  max-height: 68vh;
}

.wm-sheet__handle {
  width: 68rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: #dfe3dc;
  margin: 0 auto 24rpx;
}

.wm-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 28rpx;
}

.wm-sheet__head-right {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.wm-sheet__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-sheet__title--center {
  display: block;
  text-align: center;
  margin-bottom: 16rpx;
}

.wm-sheet__close {
  font-size: 26rpx;
  color: #8c948a;
}

.wm-sheet__guide-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-guide-entry {
  padding: 12rpx 0 24rpx;
  text-align: center;
}

.wm-guide-entry__text {
  font-size: 23rpx;
  color: #9ba298;
}

.wm-date-pill {
  padding: 8rpx 22rpx;
  border-radius: 999rpx;
  background: #f2f4f0;
}

.wm-date-pill__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #18201b;
}

.wm-weigh-center {
  padding: 24rpx 0 32rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.wm-weigh-input-wrap {
  margin-top: 32rpx;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 10rpx;
  border-bottom: 3rpx solid #1e3a2f;
  padding-bottom: 8rpx;
}

.wm-weigh-num-input {
  width: 240rpx;
  height: 88rpx;
  font-size: 68rpx;
  font-weight: 700;
  text-align: center;
  color: #18201b;
}

.wm-weigh-num-unit {
  font-size: 28rpx;
  font-weight: 600;
  color: #6e766c;
}

.wm-weigh-echo {
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #8c948a;
}

.wm-note-input {
  width: 100%;
  height: 84rpx;
  padding: 0 26rpx;
  border-radius: 22rpx;
  background: #f4f5f2;
  font-size: 26rpx;
  color: #18201b;
  box-sizing: border-box;
  margin-bottom: 28rpx;
}

.wm-primary-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 26rpx;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 28rpx;
  font-weight: 600;
  margin: 0;
}

.wm-primary-btn::after,
.wm-secondary-btn::after,
.wm-danger-soft-btn::after,
.wm-danger-btn::after {
  border: none;
}

.wm-primary-btn--disabled {
  opacity: 0.55;
}

.wm-primary-btn--sm {
  height: 76rpx;
  line-height: 76rpx;
  font-size: 25rpx;
  margin-top: 18rpx;
}

.wm-secondary-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 24rpx;
  background: #f2f4f0;
  color: #18201b;
  font-size: 26rpx;
  font-weight: 600;
  margin: 0;
}

.wm-danger-soft-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 24rpx;
  background: #fdf3f1;
  color: #b94f3a;
  font-size: 26rpx;
  font-weight: 600;
  margin: 0;
}

.wm-danger-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 24rpx;
  background: #b94f3a;
  color: #ffffff;
  font-size: 26rpx;
  font-weight: 600;
  margin: 0;
}

.wm-sheet__delete-wrap {
  margin-top: 26rpx;
  text-align: center;
}

.wm-sheet__delete {
  font-size: 24rpx;
  color: #9ba298;
}

.wm-typo-desc {
  display: block;
  text-align: center;
  font-size: 26rpx;
  line-height: 1.6;
  color: #6e766c;
  margin-bottom: 32rpx;
}

.wm-typo-actions,
.wm-dir-actions {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

/* 管理计划抽屉块 */
.wm-manage-block {
  padding: 26rpx;
  border-radius: 26rpx;
  background: #f7f8f6;
  margin-bottom: 20rpx;
}

.wm-manage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-manage-label {
  display: block;
  font-size: 24rpx;
  color: #6e766c;
}

.wm-manage-val {
  display: block;
  margin-top: 4rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-manage-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  color: #8c948a;
}

.wm-manage-link {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-tier-grid {
  margin-top: 20rpx;
  display: flex;
  gap: 14rpx;
}

.wm-tier-item {
  flex: 1;
  padding: 16rpx 10rpx;
  border-radius: 18rpx;
  background: #ffffff;
  text-align: center;
}

.wm-tier-item.active {
  background: #1e3a2f;
}

.wm-tier-item.disabled {
  opacity: 0.45;
}

.wm-tier-item__name {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #18201b;
}

.wm-tier-item__kcal {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #8c948a;
}

.wm-tier-item.active .wm-tier-item__name,
.wm-tier-item.active .wm-tier-item__kcal {
  color: #ffffff;
}

.wm-nudge-row {
  margin-top: 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}

.wm-nudge-btn {
  padding: 12rpx 24rpx;
  border-radius: 16rpx;
  background: #ffffff;
}

.wm-nudge-btn__text {
  font-size: 24rpx;
  font-weight: 700;
  color: #18201b;
}

.wm-nudge-safe {
  font-size: 22rpx;
  color: #9ba298;
}

.wm-remind-mini-actions {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #ebede8;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-remind-mini-btn {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-manage-footer {
  margin-top: 12rpx;
  display: flex;
  gap: 18rpx;
}

.wm-manage-footer__btn {
  flex: 1;
}

/* 摸肋骨体态抽屉 */
.wm-bcs-guide-img {
  width: 100%;
  height: 220rpx;
  border-radius: 20rpx;
  margin-bottom: 20rpx;
  background: #f7f8f6;
}

.wm-bcs-options {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.wm-bcs-option {
  padding: 24rpx 28rpx;
  border-radius: 22rpx;
  background: #f7f8f6;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-bcs-option__label {
  font-size: 26rpx;
  font-weight: 600;
  color: #18201b;
}

.wm-bcs-option__tag {
  font-size: 23rpx;
  font-weight: 500;
  color: #6e766c;
  flex-shrink: 0;
}
</style>
