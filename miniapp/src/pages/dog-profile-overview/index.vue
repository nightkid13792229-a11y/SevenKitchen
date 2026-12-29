<template>
  <view class="page">
    <view v-if="loadError" class="state-card">
      <text class="state-card__title">加载失败</text>
      <text class="state-card__desc">{{ loadError }}</text>
      <button class="state-card__button" @tap="loadDogProfile">重试</button>
    </view>

    <view v-else-if="isLoading && !profile" class="state-card">
      <text class="state-card__title">正在加载档案</text>
      <text class="state-card__desc">正在获取狗狗档案和喂养参数，请稍候。</text>
    </view>

    <view v-else-if="profile" class="content">
      <view id="overview-section-basic" class="section-card section-card--profile">
        <view class="section-card__header">
          <view class="section-card__title-group">
            <text class="section-card__eyebrow">基础信息</text>
            <picker
              v-if="dogList.length > 1 && activeEditSection === ''"
              mode="selector"
              :range="dogSwitchLabels"
              :value="dogSwitchIndex"
              @change="onOverviewDogSwitch"
            >
              <view class="dog-switch-pill">
                <text class="dog-switch-pill__text">切换狗狗 ▾</text>
              </view>
            </picker>
          </view>
          <text class="section-link" @tap="toggleSectionEdit('basic')">
            {{ activeEditSection === 'basic' ? '取消' : '编辑' }}
          </text>
        </view>

        <view class="profile-hero">
          <view
            class="profile-hero__avatar"
            :class="{
              'profile-hero__avatar--editable': activeEditSection === 'basic',
              'profile-hero__avatar--previewable': activeEditSection === '' && hasCustomAvatar,
            }"
            @tap="handleDogAvatarTap"
          >
            <image
              class="profile-hero__avatar-image"
              :src="dogAvatarSrc"
              mode="aspectFill"
              @error="onDogAvatarImageError"
            />
            <view v-if="!hasCustomAvatar" class="profile-hero__avatar-badge">{{ avatarText }}</view>
            <view v-if="activeEditSection === 'basic'" class="profile-hero__avatar-overlay">
              <text class="profile-hero__avatar-action">
                {{ isUploadingAvatar ? '上传中...' : '更换头像' }}
              </text>
            </view>
          </view>

          <view class="profile-hero__copy">
            <view class="profile-hero__name-row">
              <text class="profile-hero__name">{{ form.name || '未命名' }}</text>
              <text
                v-if="genderBadgeText"
                class="profile-hero__gender"
                :class="form.gender === 'FEMALE' ? 'profile-hero__gender--female' : 'profile-hero__gender--male'"
              >{{ genderBadgeText }}</text>
            </view>
            <text class="profile-hero__breed">{{ breedLabel }}</text>
          </view>
        </view>

        <view v-if="activeEditSection === 'basic'" class="editor-card">
          <view class="field-group">
            <text class="field-label">狗狗名字</text>
            <input
              class="field-input"
              type="text"
              placeholder="请输入名字"
              v-model="form.name"
            />
          </view>

          <view class="field-group">
            <text class="field-label">性别</text>
            <view class="chip-row">
              <view
                class="chip chip--gender"
                :class="{ 'chip--gender-male-active': form.gender === 'MALE' }"
                @tap="selectGender('MALE')"
              >
                弟弟
              </view>
              <view
                class="chip chip--gender"
                :class="{ 'chip--gender-female-active': form.gender === 'FEMALE' }"
                @tap="selectGender('FEMALE')"
              >
                妹妹
              </view>
            </view>
          </view>

          <view id="overview-birthday-field" class="field-group">
            <text class="field-label">生日</text>
            <picker mode="date" :value="form.birthday" :end="todayText" @change="form.birthday = $event.detail.value">
              <view class="field-picker">
                {{ form.birthday || '请选择生日' }}
              </view>
            </picker>
          </view>

          <view class="field-group">
            <view class="field-label-row">
              <text class="field-label">当前体重（{{ weightUnitLabel }}）</text>
              <text class="field-link" @tap="goToWeightTrend">记体重趋势 ›</text>
            </view>
            <!-- 单位必须显式显示并可切换：内部一律按公斤存，
                 顾客按「斤」填若不换算，热量会翻倍。 -->
            <view class="weight-input-row">
              <input
                class="field-input weight-input"
                type="digit"
                :value="weightInputText"
                @input="onWeightInput"
              />
              <view class="weight-unit-toggle">
                <text
                  v-for="option in weightUnitOptions"
                  :key="option.value"
                  class="weight-unit-option"
                  :class="{ active: weightUnit === option.value }"
                  @tap="onWeightUnitChange(option.value)"
                >{{ option.label }}</text>
              </view>
            </view>
            <text v-if="weightInputText && !hasValidCurrentWeightKg" class="field-error">
              {{ weightRangeHint }}
            </text>
            <!-- 只显示单位换算回显（= 86 斤）。不做任何「偏大/偏小」判断——
                 系统无法区分填错了还是养的本就是串串/茶杯犬，
                 错误提醒比不提醒更伤信任（2026-09-28 老板决定）。 -->
            <text v-else-if="weightEcho" class="weight-echo">{{ weightEcho }}</text>
          </view>

          <view id="overview-life-stage-section" class="field-group">
            <text class="field-label">生命阶段</text>
            <view class="life-stage-grid">
              <text
                v-for="option in visibleLifeStageOptions"
                :key="option.value"
                class="life-stage-chip"
                :class="{ active: form.lifeStageOverride === option.value }"
                @tap="selectLifeStage(option.value)"
              >{{ option.label }}</text>
            </view>

            <!-- 妊娠期 -->
            <template v-if="form.lifeStageOverride === 'PREGNANCY'">
              <view class="repro-field">
                <text class="repro-field__label">预产期</text>
                <picker mode="date" :value="form.expectedDueDate" @change="onExpectedDueDateChange">
                  <view class="repro-field__value">
                    {{ form.expectedDueDate || '请选择（兽医告知的更准）' }}
                  </view>
                </picker>
              </view>
              <view class="repro-field">
                <text class="repro-field__label">配种日</text>
                <picker mode="date" :value="form.matingDate" :end="todayText" @change="onMatingDateChange">
                  <view class="repro-field__value">
                    {{ form.matingDate || '请选择（不知道预产期时填这个）' }}
                  </view>
                </picker>
              </view>
              <text class="repro-hint">两个填一个就行。犬的孕期约 63 天，系统据此算当前孕周并调整每日能量。</text>
            </template>

            <!-- 哺乳期 -->
            <template v-if="form.lifeStageOverride === 'LACTATION'">
              <view class="repro-field">
                <text class="repro-field__label">分娩日</text>
                <picker mode="date" :value="form.deliveryDate" :end="todayText" @change="onDeliveryDateChange">
                  <view class="repro-field__value">{{ form.deliveryDate || '请选择' }}</view>
                </picker>
              </view>
              <view class="repro-field">
                <text class="repro-field__label">这一窝几只</text>
                <input
                  class="repro-field__input"
                  type="number"
                  :value="form.litterSize"
                  placeholder="例如 4"
                  @input="onLitterSizeInput"
                />
              </view>
              <text class="repro-hint">哺乳期能量随「产后第几周」和「几只小狗」变化很大。</text>
            </template>

            <!-- 繁殖期信息过期提示（2026-09-29，阶段 A5）
                 不做微信主动推送（一次授权只能发一条，攒不够），
                 改为顾客打开档案时就能看到的站内提示。 -->
            <view v-if="reproductionExpiredHint" class="repro-expired">
              <text class="repro-expired__text">{{ reproductionExpiredHint }}</text>
            </view>
          </view>

          <view class="field-group">
            <text class="field-label">品种</text>
            <view v-if="showBreedSearchInput" class="search-field">
              <text class="search-field__icon">🔍</text>
              <input
                class="field-input field-input--search"
                type="text"
                placeholder="搜索品种名称"
                v-model="breedSearchKeyword"
              />
            </view>

            <view v-if="showManualBreedEntry" class="manual-breed">
              <input
                class="field-input"
                type="text"
                placeholder="请输入品种名称，可留空显示混血/其他"
                v-model="form.customBreedName"
              />
              <text class="field-hint">手动填写品种时，需要同时确认体型。</text>
            </view>

            <view v-else class="breed-list">
              <view
                v-for="breed in displayedBreeds"
                :key="breed.id"
                class="breed-chip"
                :class="{ 'breed-chip--active': form.breedId === breed.id && !showManualBreedEntry }"
                @tap="selectBreed(breed)"
              >
                <text class="breed-chip__name">{{ breed.name }}</text>
                <text class="breed-chip__meta">
                  {{ getSizeLabel(breed.sizeCategory) }}{{ breed.averageAdultWeightKg ? ` · 约${formatOverviewBreedWeight(breed.averageAdultWeightKg)}kg` : '' }}
                </text>
              </view>
            </view>

            <text v-if="showBreedSelectionHint" class="field-hint">点击卡片即可选中品种</text>
            <text v-if="showBreedEmptyState" class="field-hint field-hint--warning">
              {{ breedEmptyStateHint }}
              <text
                v-if="showManualBreedEntryAction"
                class="field-inline-link"
                @tap="openManualBreedEntry"
              >
                去手动填写
              </text>
            </text>

            <view v-if="showManualBreedEntry" class="section-inline-action">
              <text class="section-inline-link" @tap="openManualBreedEntry">
                改为选择标准品种
              </text>
            </view>

            <view v-if="showAutoMatchedSizeInfo" class="breed-auto-size">
              <text class="breed-auto-size__text">已自动匹配体型：{{ autoMatchedSizeLabel }}</text>
              <text class="breed-auto-size__link" @tap="enableSizeOverride">手动调整</text>
            </view>
            <text v-if="overviewBreedSizeMismatchHint" class="field-hint field-hint--warning">
              {{ overviewBreedSizeMismatchHint }}
            </text>
          </view>

            <view v-if="showSizeChooser" class="field-group">
              <text class="field-label">体型</text>
              <view class="chip-row chip-row--wrap">
                <view
                  v-for="option in sizeClassChoices"
                :key="option.value"
                class="chip"
                :class="{ 'chip--active': effectiveSizeClass === option.value }"
                @tap="form.sizeClassOverride = option.value"
              >
                {{ option.label }}
              </view>
            </view>

              <view v-if="!showManualBreedEntry && derivedBreedSizeCategory" class="section-inline-action">
                <text class="section-inline-link" @tap="restoreAutoSizeMatch">
                  恢复自动匹配
                </text>
              </view>
            </view>

          <view class="field-group">
            <text class="field-label">是否绝育</text>
            <view class="chip-row">
              <view
                class="chip"
                :class="{ 'chip--active': form.isNeutered === true }"
                @tap="form.isNeutered = true"
              >
                已绝育
              </view>
              <view
                class="chip"
                :class="{ 'chip--active': form.isNeutered === false }"
                @tap="form.isNeutered = false"
              >
                未绝育
              </view>
            </view>
          </view>

          <view class="editor-actions">
            <button class="action-button action-button--ghost" @tap="cancelSectionEdit">
              取消
            </button>
            <button
              class="action-button action-button--primary"
              :loading="savingSection === 'basic'"
              :disabled="savingSection !== ''"
              @tap="saveBasicSection"
            >
              保存基础信息
            </button>
          </view>
        </view>

        <view v-else class="facts-inline">
          <view
            v-for="fact in basicFacts"
            :key="fact.label"
            class="facts-inline__item"
          >
            <text class="facts-inline__value">{{ fact.value }}</text>
          </view>
        </view>
      </view>

      <!-- 外露关键提醒条：体况待确认/需重评、繁殖期已过期直接到主页，一点直达对应编辑位置 -->
      <view
        v-if="activeEditSection === '' && showExposedBcsAlert"
        class="overview-alert-banner"
        :class="{ 'overview-alert-banner--pending': !bcsStatus.confirmed }"
        @tap="openBcsAssessmentFromAlert"
      >
        <view class="overview-alert-banner__copy">
          <text class="overview-alert-banner__title">{{ exposedBcsAlertTitle }}</text>
          <text class="overview-alert-banner__desc">{{ exposedBcsAlertDesc }}</text>
        </view>
        <text class="overview-alert-banner__action">{{ bcsStatus.confirmed ? '去重评 ›' : '去确认 ›' }}</text>
      </view>

      <view
        v-if="activeEditSection === '' && reproductionExpiredHint"
        class="overview-alert-banner overview-alert-banner--warning"
        @tap="openLifeStageFromAlert"
      >
        <view class="overview-alert-banner__copy">
          <text class="overview-alert-banner__title">繁殖期信息需要更新</text>
          <text class="overview-alert-banner__desc">{{ reproductionExpiredHint }}</text>
        </view>
        <text class="overview-alert-banner__action">去更新 ›</text>
      </view>

      <view
        v-if="activeEditSection === '' && dogVaccineAlert"
        class="overview-alert-banner"
        :class="{ 'overview-alert-banner--warning': dogVaccineAlert.urgency === 'OVERDUE' }"
        @tap="goToVaccineProfile"
      >
        <view class="overview-alert-banner__copy">
          <text class="overview-alert-banner__title">{{ dogVaccineAlert.bannerTitle }}</text>
          <text class="overview-alert-banner__desc">{{ dogVaccineAlert.bannerDetail }}</text>
        </view>
        <text class="overview-alert-banner__action">去看看 ›</text>
      </view>

      <view id="overview-section-feeding" class="section-card">
        <view class="section-card__header">
          <view>
            <text class="section-card__title">日常喂养与体态</text>
          </view>
          <text class="section-link" @tap="toggleSectionEdit('feeding')">
            {{ activeEditSection === 'feeding' ? '取消' : '编辑' }}
          </text>
        </view>

        <view v-if="activeEditSection === 'feeding'" class="editor-card">
          <view class="field-group">
            <text class="field-label">每日餐数</text>
            <picker mode="selector" :range="mealsOptions" :value="mealsIndex" @change="onMealsChange">
              <view class="field-picker">
                {{ `${form.mealsPerDay || '2'} 餐/天` }}
              </view>
            </picker>
          </view>

          <view class="field-group">
            <view class="field-label-row">
              <text class="field-label">活动水平</text>
            </view>
            <view class="activity-list">
              <view
                v-for="option in activityLevelOptions"
                :key="option.value"
                class="activity-option"
                :class="{ 'activity-option--active': form.activityLevel === option.value }"
                @tap="selectActivityLevel(option.value)"
              >
                <view class="activity-option__row">
                  <text class="activity-option__title">{{ option.label }}</text>
                  <!-- 多数城市犬都在这一档，未选中时也标出来（与建档页一致） -->
                  <text v-if="option.isCommon" class="activity-option__badge">最常见</text>
                </view>
                <text class="activity-option__desc">{{ option.description }}</text>
              </view>
            </view>
            <!-- 把"这个选择实际影响什么"说清楚（2026-10-01）：
                 现行算法前三档起始热量相同，与其让顾客以为算错了，不如讲明规则 -->
            <text class="activity-note">{{ activityLevelNote }}</text>
          </view>

          <view class="field-group">
            <view class="field-label-row">
              <text class="field-label">零食评估</text>
            </view>
            <view class="chip-row chip-row--wrap">
              <view
                v-for="option in treatLevelOptions"
                :key="option.value"
                class="chip"
                :class="{ 'chip--active': isTreatLevelActive(option.value) }"
                @tap="form.treatLevel = option.value"
              >
                {{ option.label }}
              </view>
            </view>
            <text class="field-hint">按日常喂零食频率选一个最接近的档位即可。</text>
          </view>

          <view id="overview-bcs-section" class="field-group">
            <text class="field-label">体态评估</text>
            <view
              v-if="!bcsStatus.confirmed || bcsStatus.reviewHint"
              class="bcs-status"
              :class="{ 'bcs-status--pending': !bcsStatus.confirmed }"
            >
              <text class="bcs-status__text">{{ bcsStatus.text }}</text>
              <text v-if="bcsStatus.reviewHint" class="bcs-status__hint">{{ bcsStatus.reviewHint }}</text>
            </view>
            <!-- 已有确认结果且本次还没作答时，如实显示当前值：
                 不让顾客以为"我的答案丢了"，也不替他编一组答案 -->
            <text
              v-if="bcsStatus.confirmed && effectiveBcs === null"
              class="bcs-current"
            >当前 {{ form.bcsScore }} 分 · {{ getBcsLabel(Number(form.bcsScore) || 5) }}</text>
            <text class="bcs-banner">回答以下问题，确认狗狗的体态健康！</text>

            <view
              v-for="question in bcsQuestions"
              :key="question.key"
              class="bcs-question"
            >
              <image
                v-if="question.image"
                class="bcs-question__image"
                :src="question.image"
                mode="widthFix"
              />
              <text class="bcs-question__title">{{ question.title }}</text>
              <view class="bcs-question__options">
                <view
                  v-for="option in question.options"
                  :key="option.label"
                  class="bcs-question__option"
                  :class="{ active: bcsAnswers[question.key] === option.bcs }"
                  @tap="selectBcsAnswer(question.key, option.bcs)"
                >{{ option.label }}</view>
              </view>
            </view>

            <view v-if="effectiveBcs !== null" class="bcs-result">
              <text class="bcs-result__score">体况：{{ effectiveBcs }} 分 · {{ bcsResultLabel }}</text>
            </view>
          </view>

          <view class="editor-actions">
            <button class="action-button action-button--ghost" @tap="cancelSectionEdit">
              取消
            </button>
            <button
              class="action-button action-button--primary"
              :loading="savingSection === 'feeding'"
              :disabled="savingSection !== ''"
              @tap="saveFeedingSection"
            >
              保存
            </button>
          </view>
        </view>

        <view v-else class="fact-list">
          <view
            v-for="fact in feedingFacts"
            :key="fact.label"
            class="fact-list__row"
          >
            <text class="fact-list__label">{{ fact.label }}</text>
            <text class="fact-list__value">{{ fact.value }}</text>
          </view>
        </view>
      </view>

      <view class="section-card">
        <view class="section-card__header" @tap="toggleEnergySection">
          <view>
            <text class="section-card__title">热量估算</text>
            <text class="section-card__desc">{{ energySectionDescription }}</text>
          </view>
          <text class="section-link">{{ energyExpanded ? '收起' : '展开' }}</text>
        </view>

        <view v-if="energyExpanded && energySection" class="energy-list">
          <view
            v-for="metric in energySection.metrics"
            :key="metric.label"
            class="energy-card"
            :class="{ 'energy-card--strong': metric.emphasis === 'strong' }"
          >
            <view class="energy-card__main">
              <text class="energy-card__label">{{ metric.label }}</text>
              <text class="energy-card__value">{{ metric.value }}</text>
            </view>
            <text v-if="metric.hint" class="energy-card__hint">{{ metric.hint }}</text>
          </view>

          <view class="note-card">
            <text class="note-card__title">{{ energySection.note.title }}</text>
            <text class="note-card__body">{{ energySection.note.body }}</text>
          </view>
        </view>

        <view
          v-else-if="hasValidCollapsedEnergy"
          class="energy-summary-bar"
          @tap="toggleEnergySection"
        >
          <text class="energy-summary-bar__main">
            每日主食参考约 <text class="energy-summary-bar__kcal">{{ collapsedMainFoodKcalText }}</text>
            <text v-if="calcResult?.energySource === 'PLAN'" class="energy-plan-tag">
              {{
                calcResult?.planMode === 'PUPPY_BODY_CONDITION'
                  ? '幼犬控体态'
                  : calcResult?.planDirection === 'GAIN'
                    ? '增重计划'
                    : '减重计划'
              }}
            </text>
          </text>
          <text class="energy-summary-bar__link">点展开看明细 ›</text>
        </view>

        <view v-else class="empty-card">
          <text class="empty-card__title">还没有可用的热量估算</text>
          <text class="empty-card__desc">先补齐基础信息和喂养参数，再自动生成热量估算结果。</text>
        </view>
      </view>

      <view class="section-card">
        <view class="section-card__header">
          <view>
            <text class="section-card__title">健康管理</text>
          </view>
        </view>

        <!-- 过敏原明细：**能看也能改**（2026-10-04 老板定）。
             健康管理里的「过敏」标签已经下线，过敏录入统一在定制食谱流程；
             这里承担"回头看一眼、顺手补一条/删一条"的职责 ——
             "我的狗到底不能吃什么"是家长最常来确认的一件事。

             注意：过敏是**独立的记录**（有自己的 id），不能只改数组了事 ——
             增删都直接调过敏记录接口，再重新拉一遍，保证与服务端一致。 -->
        <view class="allergy-tags">
          <view class="allergy-tags__head">
            <text class="allergy-tags__label">过敏原</text>
            <text class="allergy-tags__add" @tap="addAllergyFromOverview">+ 添加</text>
          </view>
          <view v-if="allergyItems.length > 0" class="allergy-tags__list">
            <view
              v-for="item in allergyItems"
              :key="item.id || item.allergen"
              class="allergy-tags__item"
            >
              <text>{{ item.allergen }}</text>
              <text
                class="allergy-tags__remove"
                @tap.stop="removeAllergyFromOverview(item)"
              >×</text>
            </view>
          </view>
          <view v-if="healthAllergyFoodsPreview" class="allergy-tags__text">
            <text class="allergy-tags__text-label">定制时补充的忌口</text>
            <text class="allergy-tags__text-value">{{ healthAllergyFoodsPreview }}</text>
          </view>
          <text v-if="allergyItems.length === 0 && !healthAllergyFoodsPreview" class="allergy-tags__empty">
            还没记过敏原。知道对什么过敏就在这里加一条；也可以在定制食谱里拍检测报告自动读。
          </text>
        </view>

        <view class="fact-list">
          <view
            v-for="fact in healthFacts"
            :key="fact.label"
            class="fact-list__row"
          >
            <text class="fact-list__label">{{ fact.label }}</text>
            <text class="fact-list__value">{{ fact.value }}</text>
          </view>
        </view>

        <view v-if="healthPickyPreview" class="section-subcard health-preview-note">
          <text class="health-preview-note__label">挑食提醒</text>
          <text class="health-preview-note__value">{{ healthPickyPreview }}</text>
        </view>

        <!-- 健康档案的唯一入口 -->
        <button class="health-entry-btn" @tap="goToHealthProfile">
          去健康管理
        </button>
      </view>
    </view>

    <DogAvatarCropper
      :visible="showAvatarCropper"
      :source-path="avatarCropSourcePath"
      title="裁切狗狗头像"
      confirm-text="使用头像"
      @close="closeOverviewAvatarCropper"
      @confirm="handleOverviewAvatarCropConfirm"
      @error="showOverviewAvatarCropError"
    />
  </view>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { todayDateText } from '../../utils/date'
import DogAvatarCropper from '../../components/dog-profile/DogAvatarCropper.vue'
import { dogApi } from '../../api/dogs'
import { isPlaceholderAllergen } from '../../utils/dog-allergy-match'
import { addDogToCache } from '../../utils/dog-cache'
import { trackDogProfileEvent } from '../../utils/dog-profile-analytics'
import {
  buildDogEditPayload,
  getRecommendationDirtyFields,
  shouldAutoPreviewRecommendation,
} from '../../utils/dog-profile-form'
import {
  type DogOverviewCalcResult,
  buildDogOverviewBasicFacts,
  buildDogOverviewEnergySection,
  buildDogOverviewFeedingFacts,
  buildDogOverviewHealthFacts,
  formatBirthdayDate,
  resolveDogBreedLabel,
  resolveDogBreedName,
  resolveDogOverviewTreatLevel,
} from '../../utils/dog-profile-overview'
import {
  ACTIVITY_LEVEL_NOTE,
  getCreateActivityChoices,
} from '../../utils/dog-profile-create-view'
import { filterBreedsByKeyword, normalizeBreedSearchText } from '../../utils/dog-breed-search'
import { getBreedSearchUiState } from '../../utils/dog-breed-ui'
import {
  getBcsLabel,
  BCS_QUESTIONS,
  applyBcsScoreMap,
  resolveBcsFromAnswers,
} from '../../utils/bcs-questionnaire'
import {
  resolveDogAvatarUploadErrorMessage,
  resolveDogAvatarSrc,
} from '../../utils/dog-avatar'
import {
  buildDogHealthStateSnapshot,
  mergeDogHealthStateSnapshot,
  readDogHealthStateSnapshotCache,
  writeDogHealthStateSnapshotCache,
} from '../../utils/health-records'
import {
  getWeightSyncSignalKey,
  getWeightSyncValueKey,
  buildProfileWeightRecordPayload,
  shouldPersistProfileWeightRecord,
} from '../../utils/weight-management'
import {
  MAX_WEIGHT_KG,
  formatWeightForInput,
  getWeightRangeHint,
  getWeightUnitLabel,
  parseWeightInputToKg,
  type WeightUnit,
  formatWeightEcho,
} from '../../utils/weight-unit'
import {
  fetchVaccineReminderSummaryWithFeatureCheck,
  findDogVaccineReminder,
} from '../../utils/vaccine-reminder'
import type { DogVaccineReminderSummary } from '../../domain/vaccine/types'

type EditableSection = '' | 'basic' | 'feeding'

interface DogProfileDetail {
  id: string
  name?: string
  breedId?: string
  breedName?: string
  customBreedName?: string
  avatarUrl?: string | null
  birthday?: string
  gender?: string
  isNeutered?: boolean
  currentWeightKg?: number
  bcsScore?: number
  activityLevel?: string
  lifeStageOverride?: string
  bcsScoreConfirmed?: boolean
  bcsScoreConfirmedAt?: string | null
  bcsConfirmedWeightKg?: number | null
  matingDate?: string | null
  expectedDueDate?: string | null
  deliveryDate?: string | null
  litterSize?: number | null
  sizeClassOverride?: string | null
  mealsPerDay?: number
  treatInputMode?: string
  treatLevel?: string
  manualTreatKcal?: number
  medicalRecords?: any[]
  checkupRecords?: any[]
  allergyRecords?: any[]
  /** 过敏自由文本（定制页填写，2026-10-19） */
  allergyFoods?: string
  preferredFoods?: string
  pickyFoods?: string
  dirtyFields?: string[]
  [key: string]: any
}

// 能量计算结果的类型直接用工具层那一份。
//
// 这里原先自己又写了一份 `DogCalcResult`：字段虽少几个，但 `calcDetails`
// 写成了 `Record<string, any>`，而工具层要的是有必填字段的
// `DogOverviewCalcDetails` —— 于是"把结果传给工具函数"处处报类型错。
// 两份定义迟早会漂移，索性只留一份。
type DogCalcResult = DogOverviewCalcResult

interface DogBreedItem {
  id: string
  name: string
  aliases?: string[]
  sizeCategory?: string | null
  averageAdultWeightKg?: number | null
  bcsScoreMap?: number[] | null
  isCommon?: boolean
}


const MIXED_BREED_VIRTUAL_ID = '00000000-0000-0000-0000-000000000000'
const mealsOptions = ['1', '2', '3', '4', '5']
const sizeClassChoices = [
  { value: 'SMALL', label: '小型犬' },
  { value: 'MEDIUM', label: '中型犬' },
  { value: 'LARGE', label: '大型犬' },
  { value: 'GIANT', label: '巨型犬' },
]
/**
 * 活动量选项改用与建档页**同一份**共享定义（2026-10-01）。
 *
 * 此前概览页自己写了一份，描述已经开始和建档页不一致
 * （"主要时间休息或医嘱控量" vs "主要时间在休息，或遵医嘱控量"）——
 * 同一个问题在两个页面说法不同，顾客会以为规则变了。
 */
const activityLevelOptions = getCreateActivityChoices()
const activityLevelNote = ACTIVITY_LEVEL_NOTE
/**
 * 零食档位（2026-09-27 与建档页同步精简为 3 档）。
 * 建档页此前已由 4 档改为 3 档，总览页当时漏改，会出现"两个页面选项数不一致"。
 */
const treatLevelOptions = [
  { value: 'NONE', label: '不给零食' },
  { value: 'LOW', label: '较少零食' },
  { value: 'HIGH', label: '较多零食' },
]

/**
 * 某档零食当前是否选中（兼容历史数据）。
 *
 * 库里仍有 MODERATE（适中）的档案，它不属于现有 3 档，
 * 但把它归到「较少」这一档**展示**，顾客不动它时保存值仍是 MODERATE，
 * 不会被这次改版悄悄改写喂养口径。
 */
function isTreatLevelActive(level: string) {
  if (form.treatLevel === level) return true
  return level === 'LOW' && form.treatLevel === 'MODERATE'
}
const sizeLabelMap = Object.fromEntries(sizeClassChoices.map(option => [option.value, option.label]))
const dogId = ref('')
const dogList = ref<DogProfileDetail[]>([])
const profile = ref<DogProfileDetail | null>(null)
const calcResult = ref<DogCalcResult | null>(null)
const persistedCalcResult = ref<DogCalcResult | null>(null)
const breeds = ref<DogBreedItem[]>([])
const hotBreeds = ref<DogBreedItem[]>([])
const isLoading = ref(false)
const loadError = ref('')
const hasLoadedOnce = ref(false)
const activeEditSection = ref<EditableSection>('')
const savingSection = ref<EditableSection>('')
const isHydrating = ref(false)
const isPreviewLoading = ref(false)
const isUploadingAvatar = ref(false)
const showAvatarCropper = ref(false)
const avatarCropSourcePath = ref('')
const avatarLocalPreviewPath = ref('')
const avatarImageFailed = ref(false)
const pendingRouteAction = ref<{ edit?: Exclude<EditableSection, ''>; focus?: string } | null>(null)
const breedSearchKeyword = ref('')
const showManualBreedEntry = ref(false)
const showSizeOverrideEditor = ref(false)
const dogVaccineAlert = ref<DogVaccineReminderSummary | null>(null)
const loadedFields = reactive({
  pickyFoods: true,
})

const form = reactive<Record<string, any>>({
  id: '',
  name: '',
  breedId: '',
  breedName: '',
  customBreedName: '',
  avatarUrl: '',
  birthday: '',
  gender: 'MALE',
  isNeutered: false,
  currentWeightKg: '',
  bcsScore: 5,
  activityLevel: 'LOW',
  lifeStageOverride: 'NONE',
  // 体况确认状态（2026-09-29，阶段 C7/C8）
  bcsScoreConfirmed: false,
  bcsScoreConfirmedAt: null as string | null,
  bcsConfirmedWeightKg: null as number | null,
  /**
   * 该犬种的体况分下限（深胸细腰型犬，如灵缇 = 4），随狗的档案接口下发。
   * 名单与数值都在数据库的犬种表里，小程序不维护。
   */
  bcsScoreMap: null as number[] | null,
  // 繁殖期信息（2026-09-29，阶段 A）
  matingDate: '',
  expectedDueDate: '',
  deliveryDate: '',
  litterSize: '',
  sizeClassOverride: null,
  mealsPerDay: '2',
  treatInputMode: 'ESTIMATE_LEVEL',
  treatLevel: 'LOW',
  manualTreatKcal: '',
  medicalRecords: [],
  checkupRecords: [],
  allergyRecords: [],
  allergyFoods: '',
  preferredFoods: '',
  pickyFoods: '',
  // 活动量/餐数是否亲自选过（定制门槛按此判定，不看"有没有值"；
  // 体况的确认状态在上面的「体况确认状态」一组里）
  activityLevelConfirmed: false,
  mealsPerDayConfirmed: false,
})

let previousRecommendationSnapshot: Record<string, any> = {}
let autoPreviewTimer: ReturnType<typeof setTimeout> | null = null
let previewRequestId = 0
let lastSeenWeightSyncSignal: string | number | null = null

const avatarText = computed(() => {
  const name = String(form.name || '').trim()
  return name ? name.slice(0, 1) : '汪'
})
const hasCustomAvatar = computed(() =>
  Boolean(avatarLocalPreviewPath.value || (String(form.avatarUrl || '').trim() && !avatarImageFailed.value)),
)
const dogAvatarSrc = computed(() => resolveDogAvatarSrc(form.avatarUrl, avatarLocalPreviewPath.value))
const genderBadgeText = computed(() => {
  if (form.gender === 'FEMALE') return '妹妹 ♀'
  if (form.gender === 'MALE') return '弟弟 ♂'
  return ''
})
const dogSwitchLabels = computed(() =>
  dogList.value.map(item => String(item.name || '').trim() || '未命名狗狗'),
)
const dogSwitchIndex = computed(() => {
  const index = dogList.value.findIndex(item => item.id === dogId.value)
  return index >= 0 ? index : 0
})

const breedLabel = computed(() => resolveDogBreedLabel(form, breeds.value))
const derivedBreedSizeCategory = computed(() => breeds.value.find(breed => breed.id === form.breedId)?.sizeCategory || '')
const effectiveSizeClass = computed(() => form.sizeClassOverride || derivedBreedSizeCategory.value || '')
const basicFacts = computed(() => buildDogOverviewBasicFacts(
  form,
  calcResult.value,
  { breedSizeCategory: derivedBreedSizeCategory.value },
))
const feedingFacts = computed(() => buildDogOverviewFeedingFacts(form, calcResult.value))
const healthFacts = computed(() => buildDogOverviewHealthFacts(form))
const healthAllergyFoodsPreview = computed(() => {
  const text = String(form.allergyFoods || '').trim()
  return isPlaceholderAllergen(text) ? '' : text
})
const healthPickyPreview = computed(() => String(form.pickyFoods || '').trim())
/**
 * 过敏原明细（P1-4：过滤 RULED_OUT 已排除记录与无效占位词）。
 */
const allergyItems = computed(() =>
  (form.allergyRecords || [])
    .filter((record: any) => {
      const name = String(record?.allergen || '').trim()
      const certainty = String(record?.certainty || '').toUpperCase()
      return Boolean(name) && certainty !== 'RULED_OUT' && !isPlaceholderAllergen(name)
    })
    .map((record: any) => ({
      id: String(record?.id || ''),
      allergen: String(record?.allergen || '').trim(),
    })),
)
const allergyNames = computed(() => allergyItems.value.map(item => item.allergen))
/**
 * 过敏原的增删（2026-10-04）。
 *
 * 为什么直接调接口而不是改 form 等保存：
 * 过敏是**独立记录**（每条有自己的 id），概览页的"保存"提交的是狗狗档案字段，
 * 不含过敏记录 —— 只改数组的话点了保存也不会落库（这正是过去那个"编辑态是坏的"）。
 */
async function reloadAllergyRecords() {
  if (!dogId.value) return
  try {
    const res: any = await dogApi.healthRecords.allergy.list(dogId.value)
    const records = Array.isArray(res?.data?.records) ? res.data.records : []
    form.allergyRecords = records
  } catch {
    // 拉不到就保持原样，不弹错打断家长
  }
}

function addAllergyFromOverview() {
  if (!dogId.value) return

  uni.showModal({
    title: '添加过敏原',
    editable: true,
    placeholderText: '例如：鸡肉',
    success: async (res: any) => {
      if (!res?.confirm) return
      const allergen = String(res.content || '').trim()
      if (!allergen) {
        uni.showToast({ title: '请填写过敏原', icon: 'none' })
        return
      }
      if (allergyNames.value.includes(allergen)) {
        uni.showToast({ title: '这一条已经有了', icon: 'none' })
        return
      }

      uni.showLoading({ title: '保存中…', mask: true })
      try {
        const created: any = await dogApi.healthRecords.allergy.create(dogId.value, {
          allergen,
          notes: '',
          attachments: [],
        })
        if (created?.code !== 0) {
          throw new Error(created?.message || '添加失败')
        }
        await reloadAllergyRecords()
        uni.showToast({ title: `已记下「${allergen}」`, icon: 'none' })
      } catch (error: any) {
        uni.showToast({ title: error?.message || '添加失败，请重试', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

function removeAllergyFromOverview(target: { id?: string; allergen?: string } | number) {
  const records = form.allergyRecords || []
  const record = typeof target === 'number'
    ? records[target]
    : records.find((item: any) =>
        (target?.id && item?.id === target.id) ||
        (target?.allergen && String(item?.allergen || '').trim() === target.allergen),
      )
  const allergen = String(record?.allergen || '').trim()
  if (!dogId.value || !record?.id) return

  uni.showModal({
    title: '删除这条过敏原？',
    content: `删除后档案里就不再有「${allergen}」，食谱推荐也不会再据此避雷。`,
    confirmText: '删除',
    cancelText: '先不删',
    confirmColor: '#b42318',
    success: async (res: any) => {
      if (!res?.confirm) return

      uni.showLoading({ title: '删除中…', mask: true })
      try {
        const removed: any = await dogApi.healthRecords.allergy.delete(dogId.value, record.id)
        if (removed?.code !== 0) {
          throw new Error(removed?.message || '删除失败')
        }
        await reloadAllergyRecords()
        uni.showToast({ title: '已删除', icon: 'success' })
      } catch (error: any) {
        uni.showToast({ title: error?.message || '删除失败，请重试', icon: 'none' })
      } finally {
        uni.hideLoading()
      }
    },
  })
}

const energySection = computed(() => buildDogOverviewEnergySection(form, calcResult.value))
const hasValidCollapsedEnergy = computed(() => {
  const raw = calcResult.value?.finalFoodKcal
  return Boolean(
    energySection.value &&
    typeof raw === 'number' &&
    Number.isFinite(raw) &&
    raw > 0,
  )
})
const collapsedMainFoodKcalText = computed(() => {
  const raw = calcResult.value?.finalFoodKcal
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return `${Math.round(raw)} kcal`
  }

  return ''
})
const isMixedBreed = computed(() => form.breedId === MIXED_BREED_VIRTUAL_ID)
const parsedCurrentWeightKg = computed(() => {
  const trimmed = typeof form.currentWeightKg === 'string' ? form.currentWeightKg.trim() : ''
  if (!trimmed) {
    return null
  }

  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_WEIGHT_KG ? parsed : null
})
const hasValidCurrentWeightKg = computed(() => parsedCurrentWeightKg.value !== null)

// ========== 体重单位（公斤 / 斤）==========
// form.currentWeightKg 内部**始终是公斤**，单位只影响输入框展示。
// 原先标签写死了「（kg）」但没有换算入口，习惯按斤报体重的顾客会把 25 斤填成 25，
// 热量与报价直接翻倍。
const weightUnit = ref<WeightUnit>('KG')
const weightUnitOptions: Array<{ value: WeightUnit; label: string }> = [
  { value: 'KG', label: '公斤' },
  { value: 'JIN', label: '斤' },
]
// 单独存输入框的原始文本，避免换算把顾客正在输入的按键序列打断（如 "12." 丢小数点）
const weightInputText = ref('')
const weightUnitLabel = computed(() => getWeightUnitLabel(weightUnit.value))
const weightRangeHint = computed(() => getWeightRangeHint(weightUnit.value))

const syncWeightInputFromForm = () => {
  weightInputText.value = formatWeightForInput(
    form.currentWeightKg,
    weightUnit.value,
  )
}

const onWeightInput = (event: any) => {
  const raw = String(event?.detail?.value ?? '')
  weightInputText.value = raw
  form.currentWeightKg = parseWeightInputToKg(raw, weightUnit.value)
}

const onWeightUnitChange = (unit: WeightUnit) => {
  if (unit === weightUnit.value) return
  // 先把当前输入按旧单位固化成公斤，再按新单位重新展示
  form.currentWeightKg = parseWeightInputToKg(
    weightInputText.value,
    weightUnit.value,
  )
  weightUnit.value = unit
  syncWeightInputFromForm()
}
/**
 * 体重双向单位回显（2026-09-28）：只做客观换算，不做任何合理性判断。
 * 见 miniapp/src/utils/weight-unit.ts 的 formatWeightEcho 说明。
 */
const weightEcho = computed(() =>
  hasValidCurrentWeightKg.value
    ? formatWeightEcho(parsedCurrentWeightKg.value, weightUnit.value)
    : '',
)

// ========== 体重单位结束 ==========

// ========== 生命阶段与繁殖期信息（2026-09-29，阶段 A） ==========

const todayText = computed(() => todayDateText())

const lifeStageOptions = [
  { value: 'NONE', label: '自动判断' },
  { value: 'ADULT', label: '成年期' },
  { value: 'SENIOR', label: '老年期' },
  { value: 'PREGNANCY', label: '妊娠期' },
  { value: 'LACTATION', label: '哺乳期' },
]

const visibleLifeStageOptions = computed(() =>
  form.gender === 'MALE'
    ? lifeStageOptions.filter(option => option.value !== 'PREGNANCY' && option.value !== 'LACTATION')
    : lifeStageOptions,
)

function selectGender(gender: 'MALE' | 'FEMALE') {
  form.gender = gender
  if (gender === 'MALE' && (form.lifeStageOverride === 'PREGNANCY' || form.lifeStageOverride === 'LACTATION')) {
    form.lifeStageOverride = 'NONE'
    form.matingDate = ''
    form.expectedDueDate = ''
    form.deliveryDate = ''
    form.litterSize = ''
  }
}

function selectLifeStage(stage: string) {
  form.lifeStageOverride = stage
}

function toDateInputValue(value?: string | null): string {
  return formatBirthdayDate(value)
}

/**
 * 繁殖期信息过期提示（阶段 A5）
 *
 * 与后端 energy-v2 的两个有效期保持一致：
 *   · 哺乳超过 8 周（犬通常已断奶）→ 后端已自动按成犬计算
 *   · 预产期过去 14 天以上 → 后端已自动按成犬计算
 * 这里只负责把事实告诉顾客，推动他更新档案。
 */
const reproductionExpiredHint = computed(() => {
  const todayUtc = new Date(`${todayText.value}T00:00:00.000Z`)

  if (form.lifeStageOverride === 'LACTATION' && form.deliveryDate) {
    const deliveryDateText = formatBirthdayDate(form.deliveryDate)
    if (deliveryDateText) {
      const delivery = new Date(`${deliveryDateText}T00:00:00.000Z`)
      const weeks = (todayUtc.getTime() - delivery.getTime()) / (7 * 86400000)
      if (weeks > 8) {
        return '分娩已超过 8 周（通常已断奶），系统已改按成犬计算每日能量。建议把生命阶段改回「自动判断」。'
      }
    }
  }

  if (form.lifeStageOverride === 'PREGNANCY' && form.expectedDueDate) {
    const dueDateText = formatBirthdayDate(form.expectedDueDate)
    if (dueDateText) {
      const due = new Date(`${dueDateText}T00:00:00.000Z`)
      const days = (todayUtc.getTime() - due.getTime()) / 86400000
      if (days > 14) {
        return '预产期已过两周以上，系统已改按成犬计算每日能量。如果已经生产，请更新为「哺乳期」并填写分娩日与窝仔数。'
      }
    }
  }

  return ''
})

/**
 * 体况确认状态与重评提醒（阶段 C7/C8）
 *
 * 两条重评规则（与老板确认的口径一致）：
 *   1. 距上次确认超过 **3 个月**
 *   2. 当前体重相对**确认时的体重**变化 **≥5%**
 * 未确认过 → 提示去确认（新算法靠体况分换算理想体重，未确认会影响准确度）。
 */
const bcsStatus = computed(() => {
  const confirmed = Boolean(form.bcsScoreConfirmed)
  const confirmedAtRaw = form.bcsScoreConfirmedAt
  const confirmedWeight = form.bcsConfirmedWeightKg
  const now = Date.now()
  const MONTH = 30.4375 * 86400000

  if (!confirmed) {
    return {
      confirmed: false,
      text: `体况分 ${form.bcsScore}（默认值，未确认）`,
      reviewHint: '还没确认过体况。新算法会用体况分推算目标体重，建议做一次「摸肋骨」确认。',
    }
  }

  let reviewHint = ''
  if (confirmedAtRaw) {
    const at = new Date(confirmedAtRaw)
    if (!Number.isNaN(at.getTime()) && now - at.getTime() > 3 * MONTH) {
      reviewHint = '上次确认体况已经超过 3 个月，建议重新摸一下肋骨确认。'
    }
  }

  if (!reviewHint && typeof confirmedWeight === 'number' && confirmedWeight > 0) {
    const current = Number(form.currentWeightKg)
    if (Number.isFinite(current) && current > 0) {
      const change = Math.abs(current - confirmedWeight) / confirmedWeight
      if (change >= 0.05) {
        reviewHint = `体重相对上次确认时（${confirmedWeight} kg）变化了 ${Math.round(change * 100)}%，建议重新评估体况。`
      }
    }
  }

  return {
    confirmed: true,
    text: `体况分 ${form.bcsScore}（已确认）`,
    reviewHint,
  }
})

const showExposedBcsAlert = computed(() =>
  Boolean(!bcsStatus.value.confirmed || bcsStatus.value.reviewHint),
)
const exposedBcsAlertTitle = computed(() =>
  bcsStatus.value.confirmed ? '建议重新评估体况' : '体况还没确认过',
)
const exposedBcsAlertDesc = computed(() =>
  bcsStatus.value.confirmed
    ? bcsStatus.value.reviewHint
    : '摸摸肋骨花 10 秒确认，每日饭量会算得更准',
)

function resolveFocusAnchorSelector(focus: string | undefined, edit: Exclude<EditableSection, ''>) {
  if (focus === 'birthday') return SECTION_ANCHORS.birthday
  if (focus === 'bcs') return SECTION_ANCHORS.bcs
  if (focus === 'life-stage') return SECTION_ANCHORS.lifeStage
  return SECTION_ANCHORS[edit]
}

async function openBcsAssessmentFromAlert() {
  if (activeEditSection.value !== 'feeding') {
    toggleSectionEdit('feeding')
  }
  await nextTick()
  void scrollToSection(SECTION_ANCHORS.bcs)
}

async function openLifeStageFromAlert() {
  if (activeEditSection.value !== 'basic') {
    toggleSectionEdit('basic')
  }
  await nextTick()
  void scrollToSection(SECTION_ANCHORS.lifeStage)
}

async function applyPendingRouteAction() {
  const pending = pendingRouteAction.value
  if (!pending?.edit) {
    return
  }

  pendingRouteAction.value = null
  if (activeEditSection.value !== pending.edit) {
    toggleSectionEdit(pending.edit)
  }
  await nextTick()
  void scrollToSection(resolveFocusAnchorSelector(pending.focus, pending.edit))
}

const onExpectedDueDateChange = (e: any) => {
  form.expectedDueDate = e.detail.value
}
const onMatingDateChange = (e: any) => {
  form.matingDate = e.detail.value
}
const onDeliveryDateChange = (e: any) => {
  form.deliveryDate = e.detail.value
}
const onLitterSizeInput = (e: any) => {
  form.litterSize = String(e?.detail?.value ?? '')
}

// ========== 生命阶段与繁殖期信息结束 ==========
const canPreview = computed(() => Boolean(
  form.breedId &&
  form.birthday &&
  form.gender &&
  hasValidCurrentWeightKg.value &&
  effectiveSizeClass.value,
))
const mealsIndex = computed(() => Math.max(0, mealsOptions.indexOf(form.mealsPerDay || '2')))
const filteredBreeds = computed(() => filterBreedsByKeyword(breeds.value, breedSearchKeyword.value).slice(0, 12))
const hasBreedKeyword = computed(() => normalizeBreedSearchText(breedSearchKeyword.value).length > 0)
const displayedBreeds = computed(() => {
  if (showManualBreedEntry.value) {
    return []
  }

  return hasBreedKeyword.value ? filteredBreeds.value : hotBreeds.value
})
const selectedStandardBreedName = computed(() => {
  if (!form.breedId || form.breedId === MIXED_BREED_VIRTUAL_ID) {
    return ''
  }

  return resolveDogBreedName({
    breedId: form.breedId,
    breedName: form.breedName,
    customBreedName: '',
  }, breeds.value)
})
const hasSelectedStandardBreed = computed(() => (
  !showManualBreedEntry.value &&
  Boolean(selectedStandardBreedName.value) &&
  normalizeBreedSearchText(selectedStandardBreedName.value) === normalizeBreedSearchText(breedSearchKeyword.value)
))
const breedUiState = computed(() => getBreedSearchUiState(filteredBreeds.value.length, {
  hasKeyword: hasBreedKeyword.value,
  isManualEntry: showManualBreedEntry.value,
  hasSelectedStandardBreed: hasSelectedStandardBreed.value,
}))
const showBreedSelectionHint = computed(() => hasBreedKeyword.value && breedUiState.value.showSelectionHint)
const showBreedSearchInput = computed(() => breedUiState.value.showSearchInput)
const showBreedEmptyState = computed(() => hasBreedKeyword.value && filteredBreeds.value.length === 0 && !showManualBreedEntry.value)

function formatOverviewBreedWeight(weightKg?: number | null): string {
  if (!weightKg || !Number.isFinite(weightKg) || weightKg <= 0) return ''
  return Number.isInteger(weightKg) ? String(weightKg) : weightKg.toFixed(1).replace(/\.0$/, '')
}

let overviewBreedMissTimer: ReturnType<typeof setTimeout> | null = null
const overviewReportedMissKeywords = new Set<string>()
watch(
  [breedSearchKeyword, () => filteredBreeds.value.length, () => breeds.value.length],
  ([keyword, matchCount, totalCount]) => {
    if (overviewBreedMissTimer) {
      clearTimeout(overviewBreedMissTimer)
      overviewBreedMissTimer = null
    }
    const trimmed = String(keyword || '').trim()
    const normalized = normalizeBreedSearchText(trimmed)
    if (
      totalCount === 0 ||
      matchCount > 0 ||
      normalized.length < 2 ||
      overviewReportedMissKeywords.has(normalized)
    ) {
      return
    }
    overviewBreedMissTimer = setTimeout(() => {
      overviewReportedMissKeywords.add(normalized)
      dogApi.recordBreedSearchMiss?.(trimmed)?.catch?.(() => {})
    }, 1200)
  },
)
const showManualBreedEntryAction = computed(() => breedUiState.value.showManualEntryAction)
const breedEmptyStateHint = computed(() => breedUiState.value.emptyStateHint)
const needsStandardSizeFallback = computed(() => (
  !showManualBreedEntry.value &&
  Boolean(form.breedId) &&
  form.breedId !== MIXED_BREED_VIRTUAL_ID &&
  !derivedBreedSizeCategory.value
))
const hasManualSizeOverride = computed(() => (
  !showManualBreedEntry.value &&
  Boolean(form.breedId) &&
  form.breedId !== MIXED_BREED_VIRTUAL_ID &&
  Boolean(derivedBreedSizeCategory.value) &&
  Boolean(form.sizeClassOverride) &&
  form.sizeClassOverride !== derivedBreedSizeCategory.value
))
const showSizeChooser = computed(() => (
  showManualBreedEntry.value ||
  showSizeOverrideEditor.value ||
  hasManualSizeOverride.value ||
  needsStandardSizeFallback.value
))
const showAutoMatchedSizeInfo = computed(() => (
  !showManualBreedEntry.value &&
  Boolean(form.breedId) &&
  form.breedId !== MIXED_BREED_VIRTUAL_ID &&
  Boolean(autoMatchedSizeLabel.value) &&
  !showSizeChooser.value
))
const overviewBreedSizeMismatchHint = computed(() => {
  if (!showAutoMatchedSizeInfo.value || hasManualSizeOverride.value) {
    return ''
  }
  const weightKg = Number(form.currentWeightKg)
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    return ''
  }
  const birth = form.birthday ? new Date(String(form.birthday).replace(/-/g, '/')) : null
  if (!birth || Number.isNaN(birth.getTime())) {
    return ''
  }
  const ageMonths = (Date.now() - birth.getTime()) / (30.4375 * 86400000)
  if (ageMonths < 12) {
    return ''
  }
  const cat = derivedBreedSizeCategory.value
  if ((cat === 'LARGE' || cat === 'GIANT') && weightKg <= 10) {
    return `当前品种默认为${getSizeLabel(cat)}，若实际体型偏小，可点击上方「手动调整」或更换对应小型品种`
  }
  if (cat === 'SMALL' && weightKg >= 20) {
    return '当前品种默认为小型犬，若实际体型偏大，可点击上方「手动调整」或更换对应体型品种'
  }
  return ''
})
const autoMatchedSizeLabel = computed(() => getSizeLabel(derivedBreedSizeCategory.value || ''))
const hasProfileDirtyRecommendation = computed(() => shouldAutoPreviewRecommendation(profile.value?.dirtyFields || []))
/**
 * 「热量估算」默认收起（老板要求）。
 *
 * 这一页的主线是"看档案、改参数"，热量数值是参考信息 ——
 * 一进来就铺开三张卡会把页面撑得很长。顾客想看时点一下标题即可。
 */
const energyExpanded = ref(false)

function toggleEnergySection() {
  energyExpanded.value = !energyExpanded.value
}

const energySectionDescription = computed(() => {
  if (isPreviewLoading.value) {
    return '正在根据当前参数实时更新热量估算。'
  }

  if (activeEditSection.value === 'basic' || activeEditSection.value === 'feeding') {
    return '热量数值会随着当前编辑内容自动重算。'
  }

  if (hasProfileDirtyRecommendation.value) {
    return '当前档案有影响热量计算的变更，进入编辑后会自动重算。'
  }

  return '首次喂养参考值，可结合体重和体态变化动态调整。'
})

onLoad((options: any) => {
  const value = Array.isArray(options?.dogId) ? options.dogId[0] : options?.dogId
  const rawEdit = Array.isArray(options?.edit) ? options.edit[0] : options?.edit
  const rawFocus = Array.isArray(options?.focus) ? options.focus[0] : options?.focus
  if (rawEdit === 'basic' || rawEdit === 'feeding') {
    pendingRouteAction.value = {
      edit: rawEdit,
      focus: typeof rawFocus === 'string' ? rawFocus : undefined,
    }
  }
  if (value) {
    dogId.value = value
    lastSeenWeightSyncSignal = uni.getStorageSync(getWeightSyncSignalKey(dogId.value)) || null
    void loadDogList()
    void loadDogProfile()
    void loadBreeds()
    void loadHotBreeds()
    return
  }

  loadError.value = '缺少狗狗ID，无法打开爱犬概览。'
})

onShow(() => {
  if (dogId.value) {
    void trackDogProfileEvent('dog_profile_step_viewed', {
      mode: 'edit',
      dogId: dogId.value,
      stepName: 'overview',
    })
  }

  if (dogId.value) {
    const latestSignal = uni.getStorageSync(getWeightSyncSignalKey(dogId.value)) || null
    if (latestSignal && latestSignal !== lastSeenWeightSyncSignal) {
      lastSeenWeightSyncSignal = latestSignal

      if (activeEditSection.value === 'basic') {
        const syncedWeightValue = uni.getStorageSync(getWeightSyncValueKey(dogId.value))
        const syncedWeight = Number(syncedWeightValue)
        if (Number.isFinite(syncedWeight) && syncedWeight > 0 && syncedWeight <= MAX_WEIGHT_KG) {
          isHydrating.value = true
          form.currentWeightKg = syncedWeight.toString()
          // 从「健康管理」页同步回来的体重是公斤，输入框显示文本要按当前单位重建
          syncWeightInputFromForm()
          if (profile.value) {
            profile.value.currentWeightKg = syncedWeight
          }
          previousRecommendationSnapshot = cloneDeep(getRecommendationSnapshot())
          isHydrating.value = false
          queuePreview(true)
          return
        }
      }

      if (hasLoadedOnce.value) {
        void loadDogProfile()
      }
      return
    }
  }

  if (hasLoadedOnce.value && dogId.value && !activeEditSection.value) {
    void loadDogList()
    void loadDogProfile()
  }
})

watch(
  () => JSON.stringify(getRecommendationSnapshot()),
  () => {
    if (isHydrating.value) {
      return
    }

    if (activeEditSection.value !== 'basic' && activeEditSection.value !== 'feeding') {
      return
    }

    const nextSnapshot = getRecommendationSnapshot()
    const dirtyFields = getRecommendationDirtyFields(previousRecommendationSnapshot, nextSnapshot)
    previousRecommendationSnapshot = cloneDeep(nextSnapshot)

    if (!shouldAutoPreviewRecommendation(dirtyFields)) {
      return
    }

    queuePreview(true)
  },
)

watch(
  () => [
    JSON.stringify(form.medicalRecords),
    JSON.stringify(form.checkupRecords),
    JSON.stringify(form.allergyRecords),
  ],
  () => {
    if (!dogId.value) {
      return
    }

    writeDogHealthStateSnapshotCache(
      dogId.value,
      buildDogHealthStateSnapshot({
        medicalRecords: form.medicalRecords,
        checkupRecords: form.checkupRecords,
        allergyRecords: form.allergyRecords,
        pickyFoods: profile.value?.pickyFoods || form.pickyFoods,
      }),
    )
  },
)

async function loadBreeds() {
  try {
    const res: any = await dogApi.breeds()
    if (res.code === 0 && Array.isArray(res.data)) {
      breeds.value = res.data

      if (form.breedId && !form.customBreedName && !form.breedName) {
        const resolvedBreedName = resolveDogBreedName(form, breeds.value)
        if (resolvedBreedName) {
          form.breedName = resolvedBreedName
          if (!breedSearchKeyword.value) {
            breedSearchKeyword.value = resolvedBreedName
          }
        }
      }
    }
  } catch {
    // Breed metadata only improves the editing experience; overview still works without it.
  }
}

async function loadHotBreeds() {
  try {
    const res: any = await dogApi.hotBreeds()
    if (res.code === 0 && Array.isArray(res.data)) {
      hotBreeds.value = res.data
      return
    }

    throw new Error(res.message || 'Failed to load hot breeds')
  } catch {
    hotBreeds.value = []
  }
}

async function loadDogList() {
  try {
    const res: any = await dogApi.list()
    if (res?.code === 0 && Array.isArray(res.data)) {
      dogList.value = res.data
    }
  } catch {
    // Multi-dog switching is additive; overview still works for single dog.
  }
}

async function onOverviewDogSwitch(event: any) {
  const index = Number(event?.detail?.value)
  const targetDog = dogList.value[index]
  if (!targetDog?.id || targetDog.id === dogId.value) {
    return
  }

  if (autoPreviewTimer) {
    clearTimeout(autoPreviewTimer)
    autoPreviewTimer = null
  }
  activeEditSection.value = ''
  bcsAnswers.value = {}
  avatarLocalPreviewPath.value = ''
  avatarImageFailed.value = false
  dogId.value = targetDog.id
  uni.setStorageSync('dogId', targetDog.id)
  lastSeenWeightSyncSignal = uni.getStorageSync(getWeightSyncSignalKey(targetDog.id)) || null
  await loadDogProfile()
}

async function loadDogProfile() {
  if (!dogId.value) {
    loadError.value = '缺少狗狗ID，无法打开爱犬概览。'
    return
  }

  isLoading.value = true
  loadError.value = ''

  try {
    const res: any = await dogApi.detail(dogId.value)

    if (res.code === 0 && res.data?.profile) {
      applyServerState(res.data.profile, res.data.calcResult || null)
      hasLoadedOnce.value = true
      void loadDogVaccineAlert(dogId.value)
      await applyPendingRouteAction()
      return
    }

    throw new Error(res.message || '加载狗狗档案失败')
  } catch (error: any) {
    loadError.value = error?.message || '加载狗狗档案失败，请稍后重试。'
  } finally {
    isLoading.value = false
    uni.stopPullDownRefresh?.()
  }
}

function applyServerState(nextProfile: DogProfileDetail, nextCalcResult: DogCalcResult | null) {
  profile.value = cloneDeep(nextProfile)
  persistedCalcResult.value = cloneDeep(nextCalcResult)
  calcResult.value = cloneDeep(nextCalcResult)
  populateForm(nextProfile)
}

function populateForm(nextProfile: DogProfileDetail) {
  isHydrating.value = true
  loadedFields.pickyFoods = Object.prototype.hasOwnProperty.call(nextProfile, 'pickyFoods')
  const cachedHealthState = readDogHealthStateSnapshotCache(dogId.value || nextProfile.id || '')
  const mergedHealthState = mergeDogHealthStateSnapshot(
    cachedHealthState || buildDogHealthStateSnapshot(form),
    nextProfile,
  )

  const resolvedBreedName = resolveDogBreedName(nextProfile, breeds.value)

  form.id = nextProfile.id || ''
  form.name = nextProfile.name || ''
  form.breedId = nextProfile.breedId || ''
  form.breedName = nextProfile.customBreedName ? '' : resolvedBreedName
  form.customBreedName = nextProfile.customBreedName || ''
  form.avatarUrl = nextProfile.avatarUrl || ''
  avatarImageFailed.value = false
  form.birthday = formatBirthdayDate(nextProfile.birthday)
  form.gender = nextProfile.gender || 'MALE'
  form.isNeutered = nextProfile.isNeutered ?? false
  form.currentWeightKg = nextProfile.currentWeightKg?.toString() || ''
  // 体重是按公斤回填的，输入框显示文本要按当前单位重建一次
  syncWeightInputFromForm()
  form.bcsScore = nextProfile.bcsScore ?? 5
  form.activityLevel = nextProfile.activityLevel || 'LOW'
  // 回填已有的确认状态：本次未重新点选时，不能把它当成"刚确认"
  form.bcsScoreConfirmed = Boolean(nextProfile.bcsScoreConfirmed)
  form.activityLevelConfirmed = Boolean(nextProfile.activityLevelConfirmed)
  form.mealsPerDayConfirmed = Boolean(nextProfile.mealsPerDayConfirmed)
  form.lifeStageOverride = nextProfile.lifeStageOverride || 'NONE'
  form.bcsScoreMap = nextProfile.bcsScoreMap ?? null
  form.bcsScoreConfirmedAt = nextProfile.bcsScoreConfirmedAt ?? null
  form.bcsConfirmedWeightKg = nextProfile.bcsConfirmedWeightKg ?? null
  form.matingDate = toDateInputValue(nextProfile.matingDate)
  form.expectedDueDate = toDateInputValue(nextProfile.expectedDueDate)
  form.deliveryDate = toDateInputValue(nextProfile.deliveryDate)
  form.litterSize =
    nextProfile.litterSize === null || nextProfile.litterSize === undefined
      ? ''
      : String(nextProfile.litterSize)
  form.sizeClassOverride = nextProfile.sizeClassOverride || null
  form.mealsPerDay = (nextProfile.mealsPerDay || 2).toString()
  form.treatInputMode = 'ESTIMATE_LEVEL'
  form.treatLevel = resolveDogOverviewTreatLevel(nextProfile, calcResult.value) || nextProfile.treatLevel || 'LOW'
  form.manualTreatKcal = ''
  form.medicalRecords = cloneDeep(mergedHealthState.medicalRecords)
  form.checkupRecords = cloneDeep(mergedHealthState.checkupRecords)
  form.allergyRecords = cloneDeep(mergedHealthState.allergyRecords)
  form.allergyFoods = String(nextProfile.allergyFoods || '')
  form.preferredFoods = String(nextProfile.preferredFoods || '')
  form.pickyFoods = mergedHealthState.pickyFoods
  bcsAnswers.value = {}
  breedSearchKeyword.value = form.customBreedName || form.breedName || ''
  showManualBreedEntry.value = form.breedId === MIXED_BREED_VIRTUAL_ID
  showSizeOverrideEditor.value = false
  previousRecommendationSnapshot = cloneDeep(getRecommendationSnapshot())
  isHydrating.value = false

  writeDogHealthStateSnapshotCache(
    dogId.value || nextProfile.id || '',
    mergedHealthState,
  )
}

function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function getRecommendationSnapshot() {
  return {
    breedId: form.breedId,
    birthday: form.birthday,
    gender: form.gender,
    isNeutered: form.isNeutered,
    currentWeightKg: form.currentWeightKg,
    bcsScore: form.bcsScore,
    activityLevel: form.activityLevel,
    lifeStageOverride: form.lifeStageOverride,
    matingDate: form.matingDate || null,
    expectedDueDate: form.expectedDueDate || null,
    deliveryDate: form.deliveryDate || null,
    litterSize: form.litterSize ? Number(form.litterSize) : null,
    sizeClassOverride: effectiveSizeClass.value,
    mealsPerDay: form.mealsPerDay,
    treatInputMode: 'ESTIMATE_LEVEL',
    treatLevel: form.treatLevel,
    manualTreatKcal: '',
  }
}

function toggleSectionEdit(section: Exclude<EditableSection, ''>) {
  if (activeEditSection.value === section) {
    cancelSectionEdit()
    return
  }

  bcsAnswers.value = {}
  if (profile.value) {
    applyServerState(profile.value, persistedCalcResult.value)
  }

  activeEditSection.value = section
  resetFeedingAssistPanels()

  // 后台「狗档案转化分析」的「打开编辑模块」指标此前恒为 0 —— 前端从未上报过。
  void trackDogProfileEvent('dog_profile_edit_module_opened', {
    mode: 'edit',
    dogId: dogId.value,
    moduleName: section,
  })

  if ((section === 'basic' || section === 'feeding') && !calcResult.value && canPreview.value) {
    queuePreview(false)
  }
}

function cancelSectionEdit() {
  bcsAnswers.value = {}
  if (profile.value) {
    applyServerState(profile.value, persistedCalcResult.value)
  }

  activeEditSection.value = ''
  resetFeedingAssistPanels()
}

function selectBreed(breed: DogBreedItem) {
  showManualBreedEntry.value = false
  form.breedId = breed.id
  form.breedName = breed.name
  form.customBreedName = ''
  breedSearchKeyword.value = breed.name
  form.sizeClassOverride = breed.sizeCategory || form.sizeClassOverride || 'MEDIUM'
  form.bcsScoreMap = Array.isArray(breed.bcsScoreMap) && breed.bcsScoreMap.length > 0 ? breed.bcsScoreMap : null
  showSizeOverrideEditor.value = !breed.sizeCategory
}

function openManualBreedEntry() {
  showManualBreedEntry.value = !showManualBreedEntry.value
  if (showManualBreedEntry.value) {
    showSizeOverrideEditor.value = false
    const manualBreedKeyword = normalizeBreedSearchText(breedSearchKeyword.value)
    form.breedId = MIXED_BREED_VIRTUAL_ID
    form.breedName = ''
    form.bcsScoreMap = null
    form.customBreedName = form.customBreedName?.trim() || breedSearchKeyword.value.trim()
    breedSearchKeyword.value = manualBreedKeyword ? breedSearchKeyword.value.trim() : form.customBreedName || ''
    if (!form.sizeClassOverride) {
      form.sizeClassOverride = 'MEDIUM'
    }
    return
  }

  const nextKeyword = form.customBreedName?.trim() || ''
  if (form.breedId === MIXED_BREED_VIRTUAL_ID) {
    form.breedId = ''
    form.sizeClassOverride = null
  }
  form.customBreedName = ''
  breedSearchKeyword.value = nextKeyword
}

function enableSizeOverride() {
  showSizeOverrideEditor.value = true
  if (!form.sizeClassOverride) {
    form.sizeClassOverride = derivedBreedSizeCategory.value || 'MEDIUM'
  }
}

function restoreAutoSizeMatch() {
  form.sizeClassOverride = derivedBreedSizeCategory.value || 'MEDIUM'
  showSizeOverrideEditor.value = false
}

function openOverviewAvatarCropper(filePath: string) {
  avatarCropSourcePath.value = filePath
  showAvatarCropper.value = true
}

function closeOverviewAvatarCropper() {
  showAvatarCropper.value = false
  avatarCropSourcePath.value = ''
}

function showOverviewAvatarCropError(message: string) {
  uni.showToast({
    title: message || '裁切失败，请重试',
    icon: 'none',
  })
}

function onDogAvatarImageError() {
  if (avatarLocalPreviewPath.value) {
    avatarLocalPreviewPath.value = ''
    return
  }

  avatarImageFailed.value = true
}

async function handleDogAvatarTap() {
  if (activeEditSection.value !== 'basic') {
    if (hasCustomAvatar.value && dogAvatarSrc.value) {
      uni.previewImage({
        urls: [dogAvatarSrc.value],
        current: dogAvatarSrc.value,
      })
    }
    return
  }

  if (!dogId.value || isUploadingAvatar.value) {
    return
  }

  try {
    const res = await uni.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
    })

    const filePath = res.tempFilePaths?.[0]
    if (!filePath) {
      return
    }

    openOverviewAvatarCropper(filePath)
  } catch (error: any) {
    if (String(error?.errMsg || '').includes('cancel')) {
      return
    }

    uni.showToast({
      title: error?.message || '选择头像失败',
      icon: 'none',
    })
  }
}

async function handleOverviewAvatarCropConfirm(croppedFilePath: string) {
  avatarLocalPreviewPath.value = croppedFilePath
  closeOverviewAvatarCropper()
  await uploadDogAvatar(croppedFilePath)
}

async function uploadDogAvatar(filePath: string) {
  if (!dogId.value) {
    return
  }

  isUploadingAvatar.value = true

  try {
    uni.showLoading({ title: '上传中...' })
    const avatarUrl = await dogApi.uploadAvatar(dogId.value, filePath)

    avatarLocalPreviewPath.value = ''
    form.avatarUrl = avatarUrl
    if (profile.value) {
      profile.value.avatarUrl = avatarUrl
      addDogToCache({
        ...profile.value,
        // 缓存结构要求 name 是字符串（列表要显示它）；详情里 name 是可选的，
        // 给个空串兜底，避免"改了头像反而把这只狗从缓存里挤掉"
        name: profile.value.name || '',
        avatarUrl,
      })
    }

    uni.hideLoading()
    uni.showToast({
      title: '头像已更新',
      icon: 'success',
    })
  } catch (error: any) {
    avatarLocalPreviewPath.value = ''
    uni.hideLoading()
    uni.showToast({
      title: resolveDogAvatarUploadErrorMessage(error),
      icon: 'none',
    })
  } finally {
    isUploadingAvatar.value = false
  }
}

function getSizeLabel(value?: string | null) {
  if (!value) {
    return '未识别体型'
  }

  return sizeLabelMap[value] || value
}

// ========== 体况引导（与建档页同一套动作题库） ==========
const bcsAnswers = ref<Record<string, number>>({})

const bcsQuestions = BCS_QUESTIONS

const bcsResult = computed(() =>
  resolveBcsFromAnswers({ answers: bcsAnswers.value, questions: bcsQuestions }),
)

/**
 * 该犬种的体况分下限（深胸细腰型犬，如灵缇）。
 * 名单与数值来自数据库犬种表，随狗的档案接口下发。
 */
const bcsScoreMap = computed(() => form.bcsScoreMap ?? null)

/** 最终生效的体况分 = 算出的分与犬种下限取较大者（展示与保存必须是同一个数） */
const effectiveBcs = computed(() =>
  applyBcsScoreMap(bcsResult.value.bcs, bcsScoreMap.value, bcsQuestions[0].options),
)

const bcsResultLabel = computed(() =>
  effectiveBcs.value === null ? '' : getBcsLabel(effectiveBcs.value),
)

/** 顾客点某一题的某个选项 */
function selectBcsAnswer(questionKey: string, bcs: number) {
  bcsAnswers.value = { ...bcsAnswers.value, [questionKey]: bcs }
  const result = resolveBcsFromAnswers({
    answers: bcsAnswers.value,
    questions: bcsQuestions,
  })
  if (result.bcs !== null) {
    // 算出来了 → 按犬种下限修正后写进表单，并标记「顾客亲自确认过」
    form.bcsScore = applyBcsScoreMap(result.bcs, bcsScoreMap.value, bcsQuestions[0].options) ?? result.bcs
    form.bcsScoreConfirmed = true
  }
}

// ========== 体况引导结束 ==========

function selectActivityLevel(value: string) {
  form.activityLevel = value
  form.activityLevelConfirmed = true
}

function onMealsChange(event: any) {
  form.mealsPerDay = mealsOptions[event.detail.value] || '2'
  form.mealsPerDayConfirmed = true
}

function resetFeedingAssistPanels() {
  // 热量影响的折叠面板已下线（老板要求全部删掉），这里暂时没有需要重置的东西。
  // 保留函数是因为调用点（进入/退出编辑态）未来可能还要清其他辅助状态。
}

function queuePreview(silent: boolean) {
  if (autoPreviewTimer) {
    clearTimeout(autoPreviewTimer)
  }

  autoPreviewTimer = setTimeout(() => {
    void previewRecommendation({ silent })
  }, 350)
}

async function previewRecommendation(options: { silent: boolean }) {
  if (!canPreview.value) {
    if (!options.silent) {
      if (!form.breedId) {
        uni.showToast({ title: '请先选择品种', icon: 'none' })
        return false
      }

      if (!form.birthday) {
        uni.showToast({ title: '请先选择生日', icon: 'none' })
        return false
      }

      if (!hasValidCurrentWeightKg.value) {
        uni.showToast({ title: '请先填写有效体重', icon: 'none' })
        return false
      }

      if (!effectiveSizeClass.value) {
        uni.showToast({ title: '请先选择体型', icon: 'none' })
      }
    }

    return false
  }

  const requestId = ++previewRequestId
  isPreviewLoading.value = true

  try {
    const litterSizeValue = form.litterSize ? Number(String(form.litterSize).trim()) : null
    const validLitterSize =
      Number.isInteger(litterSizeValue) && (litterSizeValue as number) >= 1 && (litterSizeValue as number) <= 12
        ? litterSizeValue
        : null

    const res: any = await dogApi.preview({
      breedId: form.breedId,
      customBreedName: form.breedId === MIXED_BREED_VIRTUAL_ID ? (form.customBreedName || undefined) : undefined,
      birthday: new Date(form.birthday).toISOString(),
      gender: form.gender,
      isNeutered: form.isNeutered,
      currentWeightKg: parsedCurrentWeightKg.value,
      bcsScore: Number(form.bcsScore) || 5,
      activityLevel: form.activityLevel,
      lifeStageOverride: form.lifeStageOverride,
      matingDate:
        form.lifeStageOverride === 'PREGNANCY' && form.matingDate
          ? new Date(form.matingDate).toISOString()
          : null,
      expectedDueDate:
        form.lifeStageOverride === 'PREGNANCY' && form.expectedDueDate
          ? new Date(form.expectedDueDate).toISOString()
          : null,
      deliveryDate:
        form.lifeStageOverride === 'LACTATION' && form.deliveryDate
          ? new Date(form.deliveryDate).toISOString()
          : null,
      litterSize:
        form.lifeStageOverride === 'LACTATION'
          ? validLitterSize
          : null,
      sizeClassOverride: effectiveSizeClass.value || null,
      mealsPerDay: parseInt(form.mealsPerDay, 10) || 2,
      treatInputMode: 'ESTIMATE_LEVEL',
      treatLevel: form.treatLevel,
      manualTreatKcal: undefined,
    })

    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '刷新建议失败')
    }

    if (requestId !== previewRequestId) {
      return false
    }

    calcResult.value = res.data
    return true
  } catch (error: any) {
    if (requestId === previewRequestId && !options.silent) {
      uni.showToast({ title: error?.message || '刷新建议失败', icon: 'none' })
    }
    return false
  } finally {
    if (requestId === previewRequestId) {
      isPreviewLoading.value = false
    }
  }
}

async function saveBasicSection() {
  if (!dogId.value) {
    return
  }

  if (!form.name.trim()) {
    uni.showToast({ title: '请先填写狗狗名字', icon: 'none' })
    return
  }

  if (!form.birthday) {
    uni.showToast({ title: '请选择生日', icon: 'none' })
    return
  }

  if (form.birthday > todayText.value) {
    uni.showToast({ title: '生日不能晚于今天', icon: 'none' })
    return
  }

  if (form.lifeStageOverride === 'PREGNANCY' && form.matingDate && form.matingDate > todayText.value) {
    uni.showToast({ title: '配种日不能晚于今天', icon: 'none' })
    return
  }

  if (form.lifeStageOverride === 'LACTATION') {
    if (form.deliveryDate && form.deliveryDate > todayText.value) {
      uni.showToast({ title: '分娩日不能晚于今天', icon: 'none' })
      return
    }

    if (form.litterSize !== '') {
      const parsedLitter = Number(String(form.litterSize).trim())
      if (!Number.isInteger(parsedLitter) || parsedLitter < 1 || parsedLitter > 12) {
        uni.showToast({ title: '窝仔数请填写 1 到 12 的整数', icon: 'none' })
        return
      }
    }
  }

  if (!hasValidCurrentWeightKg.value) {
    uni.showToast({ title: '请先填写有效体重', icon: 'none' })
    return
  }

  if (!form.breedId) {
    uni.showToast({ title: '请先选择品种', icon: 'none' })
    return
  }

  if (!effectiveSizeClass.value) {
    uni.showToast({ title: '请先确认体型', icon: 'none' })
    return
  }

  await saveSection('basic')
}

async function saveFeedingSection() {
  if (!dogId.value) {
    return
  }

  await saveSection('feeding')
}

async function saveSection(section: Exclude<EditableSection, ''>) {
  if (!dogId.value) {
    return
  }

  savingSection.value = section
  const previousWeightKg = profile.value?.currentWeightKg ?? null

  try {
    uni.showLoading({ title: '保存中...' })
    const payload = buildDogEditPayload(form, section)

    if (section === 'basic') {
      if (form.breedId === MIXED_BREED_VIRTUAL_ID) {
        payload.sizeClassOverride = effectiveSizeClass.value || null
        payload.breedId = MIXED_BREED_VIRTUAL_ID
        payload.customBreedName = form.customBreedName?.trim() || null
      } else {
        payload.sizeClassOverride = hasManualSizeOverride.value ? effectiveSizeClass.value || null : null
        payload.customBreedName = null
      }
    }

    const res: any = await dogApi.update(dogId.value, payload)
    if (res.code !== 0 || !res.data?.profile) {
      throw new Error(res.message || '保存失败')
    }

    let successMessage = '已保存'
    if (
      section === 'basic' &&
      shouldPersistProfileWeightRecord({
        previousWeightKg,
        nextWeightKg: res.data.profile.currentWeightKg ?? null,
      })
    ) {
      try {
        await dogApi.createWeightRecord(
          dogId.value,
          buildProfileWeightRecordPayload({
            recordDate: todayDateText(),
            weightKg: Number(res.data.profile.currentWeightKg),
          }),
        )
      } catch (historyError) {
        console.error('[DogProfileOverview] Failed to persist weight history:', historyError)
        successMessage = '基础信息已保存，体重历史未记录'
      }
    }

    if (section === 'basic') {
      addDogToCache({
        ...res.data.profile,
        name: res.data.profile.name || '',
      })
      const listIndex = dogList.value.findIndex(item => item.id === res.data.profile.id)
      if (listIndex >= 0) {
        dogList.value[listIndex] = { ...dogList.value[listIndex], ...res.data.profile }
      }
    }

    applyServerState(res.data.profile, res.data.calcResult || calcResult.value)
    activeEditSection.value = ''
    uni.hideLoading()
    uni.showToast({ title: successMessage, icon: successMessage === '已保存' ? 'success' : 'none' })

    // 保存后把页面带回刚编辑的那个板块（老板要求）。
    // 退出编辑态会让内容变矮，浏览器/小程序的滚动位置会漂 ——
    // 不主动滚回去，顾客会觉得"点完保存页面跳走了"。
    if (section === 'feeding') {
      void scrollToSection(SECTION_ANCHORS.feeding)
    } else if (section === 'basic') {
      void scrollToSection(SECTION_ANCHORS.basic)
    }
  } catch (error: any) {
    uni.hideLoading()
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    savingSection.value = ''
  }
}

/**
 * 板块锚点：保存后滚回该板块用。
 *
 * 小程序里 `uni.pageScrollTo` 需要绝对 scrollTop，
 * 所以先量出锚点距文档顶部的距离再滚。
 */
const SECTION_ANCHORS = {
  basic: '#overview-section-basic',
  birthday: '#overview-birthday-field',
  lifeStage: '#overview-life-stage-section',
  feeding: '#overview-section-feeding',
  bcs: '#overview-bcs-section',
} as const

function scrollToSection(selector: string) {
  return new Promise<void>((resolve) => {
    uni
      .createSelectorQuery()
      .select(selector)
      .boundingClientRect()
      .selectViewport()
      // uni 的类型声明把 scrollOffset 的回调写成必填（同样用法的 boundingClientRect
      // 却是可选），而"链式 + exec"的写法是官方支持的。显式传 undefined 与不传
      // 参数在运行时完全等价，这样既不改行为，也不用给整条链加断言。
      .scrollOffset(undefined as unknown as (result: unknown) => void)
      .exec((res: any[]) => {
        const rect = res?.[0]
        const viewport = res?.[1]
        if (!rect || !viewport) {
          resolve()
          return
        }
        const top = Math.max(0, (viewport.scrollTop || 0) + (rect.top || 0) - 8)
        uni.pageScrollTo({ scrollTop: top, duration: 200, complete: () => resolve() })
      })
  })
}

function goToHealthProfile() {
  if (!dogId.value) {
    return
  }

  uni.navigateTo({
    url: `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId.value)}&from=overview`,
  })
}

async function loadDogVaccineAlert(targetDogId: string) {
  const summary = await fetchVaccineReminderSummaryWithFeatureCheck()
  const item = findDogVaccineReminder(summary, targetDogId)
  dogVaccineAlert.value = item?.needsAttention ? item : null
}

function goToVaccineProfile() {
  if (!dogId.value) {
    return
  }
  uni.navigateTo({
    url: `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId.value)}&from=overview&tab=vaccine`,
  })
}

function goToWeightTrend() {
  if (!dogId.value) {
    return
  }

  uni.navigateTo({
    url: `/pages/dog-profile-health/index?dogId=${encodeURIComponent(dogId.value)}&from=overview&tab=weight`,
  })
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background:
    radial-gradient(circle at top right, rgba(176, 141, 79, 0.14), transparent 26%),
    linear-gradient(180deg, #f0f3e9 0%, #f2f4ea 100%);
}

.content {
  padding: 24rpx 24rpx calc(64rpx + env(safe-area-inset-bottom));
}

.section-card,
.state-card {
  border-radius: 32rpx;
  background: #fbfcf7;
  box-shadow: 0 12rpx 32rpx rgba(30, 46, 36, 0.06);
}

.section-card {
  padding: 28rpx;
}

.section-card + .section-card {
  margin-top: 20rpx;
}

.section-card--profile {
  background: linear-gradient(180deg, #fbfcf7 0%, #fbfcf7 52%);
  border: 1rpx solid rgba(176, 141, 79, 0.14);
}

.section-card__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20rpx;
}

.section-card__eyebrow {
  display: block;
  font-size: 22rpx;
  letter-spacing: 0.12em;
  color: #1e3a2f;
  text-transform: uppercase;
}

.section-card__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.section-card__desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.section-link {
  flex-shrink: 0;
  padding: 10rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
  background: rgba(176, 141, 79, 0.1);
}

.profile-hero {
  margin-top: 20rpx;
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.profile-hero__avatar {
  position: relative;
  width: 112rpx;
  height: 112rpx;
  flex-shrink: 0;
  border-radius: 30rpx;
  overflow: hidden;
  background: linear-gradient(135deg, #eef2e4 0%, #eef2e4 100%);
}

.profile-hero__avatar--editable {
  cursor: pointer;
}

.profile-hero__avatar-image {
  width: 100%;
  height: 100%;
}

.profile-hero__avatar-badge {
  position: absolute;
  right: 8rpx;
  bottom: 8rpx;
  min-width: 38rpx;
  height: 38rpx;
  padding: 0 10rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20rpx;
  font-weight: 700;
  color: #f3eddd;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
}

.profile-hero__avatar-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 10rpx 0;
  background: rgba(9, 25, 31, 0.48);
  display: flex;
  justify-content: center;
  align-items: center;
}

.profile-hero__avatar-action {
  font-size: 20rpx;
  font-weight: 600;
  color: #f3eddd;
}

.profile-hero__copy {
  flex: 1;
  min-width: 0;
}

.profile-hero__name {
  display: block;
  font-size: 44rpx;
  line-height: 1.15;
  font-weight: 800;
  color: #26261f;
}

.profile-hero__breed {
  display: block;
  margin-top: 8rpx;
  font-size: 26rpx;
  line-height: 1.5;
  color: #6b6653;
}

.facts-inline {
  margin-top: 20rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.facts-inline__item {
  display: inline-flex;
  align-items: center;
  padding: 14rpx 20rpx;
  border-radius: 999rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(24, 49, 63, 0.06);
}

.facts-inline__value {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.editor-card {
  margin-top: 22rpx;
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(24, 49, 63, 0.06);
}

.editor-card--health {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.field-group + .field-group {
  margin-top: 20rpx;
}

.field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.field-label-actions {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

/* 体重：输入框 + 单位切换（公斤/斤）。
   内部一律按公斤存，这里只负责让顾客按自己的习惯填、且单位始终可见。 */
.weight-input-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.weight-input {
  flex: 1 1 auto;
  min-width: 0;
}

.weight-unit-toggle {
  display: flex;
  flex: 0 0 auto;
  padding: 3rpx;
  background: #eef3ea;
  border: 1rpx solid #e3e6d4;
  border-radius: 999rpx;
}

.weight-unit-option {
  /* 收紧凑一些：切换器越窄，输入框越宽，灰字才不会被切掉 */
  padding: 0 14rpx;
  height: 52rpx;
  line-height: 52rpx;
  font-size: 23rpx;
  color: #6b6653;
  border-radius: 999rpx;
}

.weight-unit-option.active {
  color: #f6efe0;
  background: linear-gradient(135deg, #1e3a2f 0%, #24493a 100%);
}

.field-label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #6b6653;
}

.field-text-link {
  flex-shrink: 0;
  font-size: 22rpx;
  line-height: 1.4;
  font-weight: 600;
  color: #6b6653;
}

.field-link {
  flex-shrink: 0;
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 700;
  color: #1e3a2f;
  background: rgba(176, 141, 79, 0.1);
}

.field-input,
.field-picker,
.field-textarea {
  margin-top: 10rpx;
  display: block;
  width: 100%;
  box-sizing: border-box;
  border-radius: 22rpx;
  font-size: 28rpx;
  color: #26261f;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

.field-input {
  height: 92rpx;
  line-height: 92rpx;
  padding: 0 24rpx;
}

.search-field {
  position: relative;
  margin-top: 10rpx;
}

.search-field__icon {
  position: absolute;
  left: 24rpx;
  top: 50%;
  transform: translateY(-50%);
  font-size: 28rpx;
  line-height: 1;
  z-index: 1;
}

.field-input--search {
  margin-top: 0;
  padding-left: 68rpx;
}

.field-picker {
  min-height: 92rpx;
  padding: 18rpx 24rpx;
  display: flex;
  align-items: center;
  line-height: 1.6;
}

.field-textarea {
  min-height: 180rpx;
  padding: 20rpx 24rpx;
  line-height: 1.7;
}

.field-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  line-height: 1.7;
  color: #6b6653;
}

.field-hint--warning,
.weight-echo {
  color: #6b7a70;
  font-size: 24rpx;
}

.field-error {
  color: #8a6b33;
}

.field-inline-link {
  margin-left: 6rpx;
  font-weight: 600;
  color: #1e3a2f;
}






.info-panel {
  margin-top: 14rpx;
  padding: 20rpx;
  border-radius: 22rpx;
  background: rgba(15, 122, 77, 0.05);
  border: 1rpx solid rgba(15, 122, 77, 0.1);
}


.info-panel__title {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.info-panel__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
}

.info-panel__close {
  flex-shrink: 0;
  font-size: 22rpx;
  line-height: 1.4;
  font-weight: 600;
  color: #6b6653;
}

.info-panel__summary {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  line-height: 1.7;
  color: #6b6653;
}

.info-panel__item + .info-panel__item {
  margin-top: 12rpx;
}

.info-panel__item {
  margin-top: 14rpx;
}

.info-panel__item-label {
  display: block;
  font-size: 22rpx;
  font-weight: 700;
  color: #26261f;
}

.info-panel__item-detail {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  line-height: 1.7;
  color: #6b6653;
}




.chip-row {
  margin-top: 10rpx;
  display: flex;
  gap: 12rpx;
}

.chip-row--wrap {
  flex-wrap: wrap;
}

.chip {
  padding: 16rpx 22rpx;
  border-radius: 18rpx;
  font-size: 24rpx;
  color: #6b6653;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

.chip--active {
  color: #1e3a2f;
  font-weight: 700;
  background: rgba(176, 141, 79, 0.08);
  border-color: rgba(176, 141, 79, 0.28);
}

.chip--gender-male-active {
  color: #b08d4f;
  font-weight: 700;
  background: rgba(35, 108, 229, 0.1);
  border-color: rgba(35, 108, 229, 0.28);
}

.chip--gender-female-active {
  color: #c48f77;
  font-weight: 700;
  background: rgba(216, 79, 139, 0.12);
  border-color: rgba(216, 79, 139, 0.28);
}

.breed-list {
  margin-top: 14rpx;
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.breed-chip {
  min-width: calc(50% - 6rpx);
  box-sizing: border-box;
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

.breed-chip--active {
  border-color: rgba(176, 141, 79, 0.28);
  background: rgba(176, 141, 79, 0.08);
}

.breed-chip__name {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.breed-chip__meta {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #6b6653;
}

.section-inline-action {
  margin-top: 12rpx;
}

.section-inline-link {
  display: inline-block;
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.manual-breed {
  margin-top: 14rpx;
}

.breed-auto-size {
  margin-top: 10rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.breed-auto-size__text {
  flex: 1;
  min-width: 0;
  font-size: 22rpx;
  line-height: 1.7;
  color: #6b6653;
}

.breed-auto-size__link {
  flex-shrink: 0;
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.fact-list {
  margin-top: 18rpx;
}

.fact-list__row {
  padding: 18rpx 0;
  display: flex;
  gap: 20rpx;
  justify-content: space-between;
  align-items: flex-start;
  border-bottom: 1rpx solid rgba(24, 49, 63, 0.06);
}

.fact-list__row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.fact-list__label {
  flex: 0 0 180rpx;
  font-size: 24rpx;
  color: #6b6653;
}

.fact-list__value {
  flex: 1;
  text-align: right;
  font-size: 26rpx;
  line-height: 1.6;
  font-weight: 700;
  color: #26261f;
}

.activity-list {
  margin-top: 10rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.activity-option {
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

/*
 * 最常见的档位（城市日常）：**只加角标，不动边框与底色**（与建档页一致）。
 * 改边框/底色会让它看起来像"已经选中了"，与真正的选中态分不清。
 */
.activity-option__row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.activity-option__badge {
  flex: none;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
  color: #ffffff;
  background: rgba(30, 46, 36, 0.55);
}

.activity-option--active {
  border-color: rgba(176, 141, 79, 0.28);
  background: rgba(176, 141, 79, 0.08);
}

.activity-option__title {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.activity-note {
  display: block;
  margin-top: 16rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #8a968a;
}

.activity-option__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  line-height: 1.7;
  color: #6b6653;
}

.energy-list {
  margin-top: 20rpx;
}

.energy-card + .energy-card,
.energy-card + .note-card {
  margin-top: 14rpx;
}

.energy-card {
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(24, 49, 63, 0.08);
}

.energy-card--strong {
  background: linear-gradient(180deg, rgba(176, 141, 79, 0.1) 0%, rgba(176, 141, 79, 0.04) 100%);
  border-color: rgba(176, 141, 79, 0.24);
  box-shadow: 0 14rpx 28rpx rgba(176, 141, 79, 0.08);
}

.energy-card__main {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20rpx;
}

.energy-card__label {
  flex: 1;
  font-size: 24rpx;
  color: #6b6653;
}

.energy-card__value {
  flex-shrink: 0;
  text-align: right;
  font-size: 34rpx;
  line-height: 1.2;
  font-weight: 800;
  color: #26261f;
}

.energy-card--strong .energy-card__value {
  font-size: 40rpx;
  color: #1e3a2f;
}

.energy-card__hint {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  line-height: 1.5;
  color: #6b6653;
}

.note-card {
  padding: 24rpx;
  border-radius: 24rpx;
  background: rgba(255, 184, 0, 0.08);
  border: 1rpx solid rgba(255, 184, 0, 0.2);
}

.note-card__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #8a6b33;
}

.note-card__body {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #8a6b33;
}

.empty-card {
  margin-top: 20rpx;
  padding: 28rpx 24rpx;
  border-radius: 24rpx;
  background: rgba(176, 141, 79, 0.05);
}

.empty-card__title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.empty-card__desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.section-subcard {
  padding: 24rpx;
  border-radius: 24rpx;
  background: #fbfcf7;
  border: 1rpx solid rgba(30, 46, 36, 0.08);
}

.health-preview-note {
  margin-top: 18rpx;
}

.health-preview-note__label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #6b6653;
}

.health-preview-note__value {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  line-height: 1.7;
  color: #26261f;
}

/* 过敏原明细：只读态直接列出"对什么过敏"，而不是只给一个条数 */
.allergy-tags {
  margin-top: 18rpx;
}

/* 标签行 + 右侧「+ 添加」（2026-10-04：从只读改成能增删） */
.allergy-tags__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.allergy-tags__label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #6b6653;
}

.allergy-tags__add {
  font-size: 24rpx;
  color: #0f6b43;
}

.allergy-tags__empty {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #8a8f83;
}

/* 定制页 / 档案里的过敏自由文本（2026-10-19） */
.allergy-tags__text {
  margin-top: 10rpx;
  padding: 14rpx 18rpx;
  background: #f7f9f1;
  border: 1rpx solid #e3e6d4;
  border-radius: 12rpx;
}

.allergy-tags__text-label {
  display: block;
  font-size: 22rpx;
  color: #8a8f83;
}

.allergy-tags__text-value {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  line-height: 1.6;
  color: #26261f;
  white-space: pre-wrap;
}

.allergy-tags__remove {
  margin-left: 10rpx;
  font-size: 24rpx;
  color: #a8622a;
}

.allergy-tags__list {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
}

.allergy-tags__item {
  display: flex;
  align-items: center;
  padding: 8rpx 20rpx;
  font-size: 24rpx;
  color: #8a4b2a;
  background: #fbeee2;
  border: 1rpx solid #e8cdb4;
  border-radius: 999rpx;
}

/* 健康档案入口：概览页内嵌编辑器已移除，这里是唯一入口，要显眼 */
.health-entry-btn {
  margin-top: 24rpx;
  height: 80rpx;
  line-height: 80rpx;
  font-size: 27rpx;
  font-weight: 600;
  color: #f6efe0;
  background: linear-gradient(135deg, #1e3a2f 0%, #24493a 100%);
  border: 1rpx solid #d8bc85;
  border-radius: 999rpx;
}

.health-entry-btn::after {
  border: none;
}

.section-card__title-group {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-wrap: wrap;
}

.dog-switch-pill {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #eef4ea;
  border: 1rpx solid rgba(30, 58, 47, 0.16);
}

.dog-switch-pill__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.profile-hero__avatar--previewable {
  cursor: pointer;
}

.profile-hero__name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}

.profile-hero__gender {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 700;
}

.profile-hero__gender--male {
  color: #1e3a2f;
  background: #e6f0ea;
  border: 1rpx solid rgba(30, 58, 47, 0.2);
}

.profile-hero__gender--female {
  color: #9e4b3c;
  background: #fbeee8;
  border: 1rpx solid rgba(180, 85, 63, 0.24);
}

.overview-alert-banner {
  margin-top: 20rpx;
  padding: 22rpx 26rpx;
  border-radius: 28rpx;
  background: #fdf6ec;
  border: 1rpx solid #e8c68d;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.overview-alert-banner--pending {
  background: #fdf3ee;
  border-color: #eab9a5;
}

.overview-alert-banner--warning {
  background: #fff7eb;
  border-color: #e2b878;
}

.overview-alert-banner__copy {
  flex: 1;
  min-width: 0;
}

.overview-alert-banner__title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #7c5318;
}

.overview-alert-banner__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #6b6653;
}

.overview-alert-banner__action {
  flex-shrink: 0;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #f6efe0;
  font-size: 22rpx;
  font-weight: 700;
}

.energy-summary-bar {
  margin-top: 18rpx;
  padding: 20rpx 24rpx;
  border-radius: 22rpx;
  background: #f5f8ef;
  border: 1rpx solid rgba(30, 58, 47, 0.14);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.energy-summary-bar__main {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.energy-summary-bar__kcal {
  font-weight: 800;
  color: #1e3a2f;
}

.energy-plan-tag {
  margin-left: 10rpx;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background: #eaf2ee;
  color: #1e3a2f;
  font-size: 20rpx;
  font-weight: 600;
}

.energy-summary-bar__link {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 600;
  color: #0f7b49;
}

.field-help {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: #6b6653;
}

.editor-actions {
  margin-top: 24rpx;
  display: flex;
  gap: 16rpx;
}

.editor-actions--inline {
  margin-top: 8rpx;
}

.action-button {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 20rpx;
  font-size: 28rpx;
  font-weight: 700;
}

.action-button::after {
  border: none;
}

.action-button--ghost {
  color: #1e3a2f;
  background: rgba(176, 141, 79, 0.08);
}

.action-button--primary {
  color: #f3eddd;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
}

.state-card {
  margin: 24rpx;
  padding: 36rpx 28rpx;
  text-align: center;
}

.state-card__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.state-card__desc {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #6b6653;
}

.state-card__button {
  margin-top: 24rpx;
  width: 220rpx;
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

/* ===== 生命阶段与繁殖期信息（2026-09-29，阶段 A） ===== */
.life-stage-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 12rpx;
}

.life-stage-chip {
  padding: 12rpx 24rpx;
  border: 1rpx solid #d8ded2;
  border-radius: 999rpx;
  font-size: 26rpx;
  color: #46564d;
}

.life-stage-chip.active {
  border-color: #1e3a2f;
  background-color: #eef4ea;
  color: #1e3a2f;
  font-weight: bold;
}

.repro-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 0;
  border-bottom: 1rpx solid #eef1ea;
}

.repro-field__label {
  font-size: 28rpx;
  color: #33413a;
}

.repro-field__value,
.repro-field__input {
  min-width: 300rpx;
  text-align: right;
  font-size: 28rpx;
  color: #1e3a2f;
}

.repro-hint {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #6b7a70;
  line-height: 1.5;
}

.repro-expired {
  margin-top: 16rpx;
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #fdf3ee;
}

.repro-expired__text {
  font-size: 24rpx;
  color: #b4553f;
  line-height: 1.6;
}

/* ===== 体况确认状态（2026-09-29，阶段 C7/C8） ===== */
.bcs-current {
  display: block;
  margin-top: 12rpx;
  font-size: 28rpx;
  color: #1f6b43;
  font-weight: 600;
}

.bcs-banner {
  display: block;
  margin-top: 8rpx;
  font-size: 26rpx;
  color: #46564d;
  line-height: 1.6;
}

.bcs-question {
  margin-top: 24rpx;
}

.bcs-question__image {
  display: block;
  width: 100%;
  margin-bottom: 16rpx;
  border-radius: 16rpx;
}

.bcs-question__title {
  display: block;
  font-size: 28rpx;
  color: #2f3a34;
  font-weight: 600;
  line-height: 1.5;
}

.bcs-question__options {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 16rpx;
}

.bcs-question__option {
  padding: 14rpx 26rpx;
  border: 2rpx solid #dfe6e1;
  border-radius: 999rpx;
  font-size: 26rpx;
  color: #46564d;
  background: #ffffff;
}

.bcs-question__option.active {
  border-color: #2f8f5b;
  background: #e8f5ee;
  color: #1f6b43;
  font-weight: 600;
}

.bcs-result {
  margin-top: 24rpx;
}

.bcs-result__score {
  font-size: 28rpx;
  color: #1f6b43;
  font-weight: 600;
}

.bcs-status {
  margin: 16rpx 0;
  padding: 18rpx 20rpx;
  border-radius: 12rpx;
  background-color: #eef4ea;
}

.bcs-status--pending {
  background-color: #fdf3ee;
}

.bcs-status__text {
  display: block;
  font-size: 26rpx;
  color: #1e3a2f;
  font-weight: bold;
}

.bcs-status__hint {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #6b7a70;
  line-height: 1.5;
}
</style>
