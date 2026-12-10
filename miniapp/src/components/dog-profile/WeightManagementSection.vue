<template>
  <view v-if="dogId" class="weight-wrap">
    <!-- ==================== 1. 体重管理计划主卡 ==================== -->
    <view v-if="plan" class="wm-card wm-plan-card" :class="`wm-plan-card--${plan.status.toLowerCase()}`">
      <view class="wm-plan-head">
        <view class="wm-plan-head__left">
          <view class="wm-icon-badge wm-icon-badge--pine">
            <SynergyIcon name="scale" color="#1E3A2F" :size="30" />
          </view>
          <text class="wm-plan-title">
            {{ plan.direction === 'LOSS' ? '减重计划' : '增重计划' }}
          </text>
        </view>
        <view class="wm-status-pill" :class="planStatusPillClass">
          <SynergyIcon
            v-if="plan.status !== 'PAUSED' && plan.isApplied"
            name="check"
            color="#2C6E49"
            :size="22"
          />
          <SynergyIcon
            v-else-if="plan.status === 'PAUSED'"
            name="pause"
            color="#B0651A"
            :size="22"
          />
          <text class="wm-status-pill__text">{{ planCoverageLabel }}</text>
        </view>
      </view>

      <!-- 大体重对照与目标进度 -->
      <view class="wm-hero-weights">
        <view class="wm-hero-weight">
          <text class="wm-hero-weight__label">当前体重</text>
          <view class="wm-hero-weight__val-row">
            <text class="wm-hero-weight__num">{{ formatNum(plan.currentWeightKg) }}</text>
            <text class="wm-hero-weight__unit">kg</text>
            <text class="wm-hero-weight__jin">· {{ currentWeightPair.jinText }}</text>
          </view>
        </view>
        <view class="wm-hero-weight wm-hero-weight--right">
          <text class="wm-hero-weight__label">目标体重</text>
          <view class="wm-hero-weight__val-row wm-hero-weight__val-row--right">
            <text class="wm-hero-weight__target">{{ formatNum(plan.targetWeightKg) }} kg</text>
            <text class="wm-hero-weight__jin">({{ targetWeightPair.jinText }})</text>
          </view>
        </view>
      </view>

      <view class="wm-progress">
        <view class="wm-progress__bar">
          <view class="wm-progress__fill" :style="{ width: `${plan.progressPercent}%` }"></view>
        </view>
        <view class="wm-progress__meta">
          <text class="wm-progress__meta-text">
            {{ plan.direction === 'LOSS' ? '已减' : '已增' }} {{ formatNum(Math.abs(plan.changedKg)) }} kg<template v-if="plan.remainingKg > 0"> · 还差 {{ formatNum(plan.remainingKg) }} kg</template>
          </text>
          <text class="wm-progress__meta-text">{{ rateText }}</text>
        </view>
      </view>

      <!-- 原热量 vs 计划热量 + 热量说明入口 -->
      <view class="wm-kcal-box">
        <view class="wm-kcal-box__main">
          <view class="wm-kcal-box__compare">
            <text class="wm-kcal-box__origin">档案原热量 {{ plan.maintenanceKcal }} kcal</text>
            <text class="wm-kcal-box__arrow">→</text>
            <view class="wm-kcal-box__plan-wrap">
              <text class="wm-kcal-box__plan">{{ plan.currentKcal }}</text>
              <text class="wm-kcal-box__unit">kcal/天</text>
            </view>
            <text class="wm-tier-chip">{{ plan.intensity.label }}</text>
          </view>
          <text class="wm-kcal-box__sub">
            {{ plan.isApplied ? '喂食规划 · DIY · 下单已同步此热量' : '暂未启用覆盖 · 仍按档案原热量计算' }}
          </text>
        </view>
        <view class="wm-explain-btn" @tap="showExplainModal = true">
          <SynergyIcon name="book" color="#1E3A2F" :size="24" />
          <text class="wm-explain-btn__text">热量说明</text>
        </view>
      </view>

      <!-- 第 8.4 / 8.7 条：称重后待确认建议卡（绝不静默改热量） -->
      <view v-if="pendingFeedback" class="wm-pending-card">
        <view class="wm-pending-card__head">
          <view class="wm-pending-card__tag">
            <SynergyIcon name="alert" color="#A88342" :size="24" />
            <text class="wm-pending-card__tag-text">{{ pendingFeedback.tag }}</text>
          </view>
          <text v-if="pendingFeedback.ratePercentPerWeek !== null" class="wm-pending-card__rate">
            近期节奏 {{ pendingFeedback.ratePercentPerWeek > 0 ? '+' : '' }}{{ pendingFeedback.ratePercentPerWeek }}%/周
          </text>
        </view>
        <text class="wm-pending-card__summary">{{ pendingFeedback.summary }}</text>
        <view class="wm-pending-card__actions">
          <button
            class="wm-btn wm-btn--pine wm-btn--sm"
            :disabled="submittingDecision"
            @tap="handleWeighInDecision('ACCEPT')"
          >
            采用建议（{{ pendingFeedback.suggestedKcal }} kcal）
          </button>
          <button
            class="wm-btn wm-btn--outline wm-btn--sm"
            :disabled="submittingDecision"
            @tap="openTierModal(true)"
          >
            自选档位
          </button>
          <button
            class="wm-btn wm-btn--ghost wm-btn--sm"
            :disabled="submittingDecision"
            @tap="handleWeighInDecision('KEEP')"
          >
            保持原值
          </button>
        </view>
      </view>

      <!-- 正向节奏反馈胶囊 -->
      <view
        v-else-if="plan.lastWeighInFeedback && plan.lastWeighInFeedback.assessmentType === 'good'"
        class="wm-good-pill"
      >
        <SynergyIcon name="sparkles" color="#2C6E49" :size="24" />
        <text class="wm-good-pill__text">{{ plan.lastWeighInFeedback.tag }} · 保持当前节奏即可</text>
      </view>

      <!-- 维持期 / 暂停状态说明（保留老板要求的“这不是结束”） -->
      <view v-if="plan.status === 'PAUSED'" class="wm-notice wm-notice--paused">
        <text class="wm-notice__text">
          计划已暂停{{ plan.pausedReason ? `（${plan.pausedReason}）` : '' }}，期间按正常维持量喂。补记一次体重就能恢复。
        </text>
      </view>
      <view v-else-if="plan.status === 'MAINTENANCE'" class="wm-notice wm-notice--maintenance">
        <text class="wm-notice__text">
          已达标，现在进入维持期 —— <text class="wm-notice__strong">这不是结束</text>。每 15 天复称防反弹，满 3 个月自动结项。
        </text>
      </view>

      <view v-if="plan.notes.length > 0" class="wm-notice">
        <text v-for="(note, i) in plan.notes" :key="i" class="wm-notice__text">· {{ note }}</text>
      </view>

      <!-- 第 8.2 / 8.3 条：全站总开关 & 档位微调操作区 -->
      <view class="wm-actions">
        <button
          v-if="plan.status === 'PAUSED'"
          class="wm-btn wm-btn--pine wm-actions__primary"
          @tap="resumePlan"
        >
          <SynergyIcon name="play" color="#FFFFFF" :size="24" />
          <text class="wm-btn__text-light">恢复计划</text>
        </button>
        <button
          v-else-if="!plan.isApplied"
          class="wm-btn wm-btn--pine wm-actions__primary"
          :disabled="togglingApplied"
          @tap="togglePlanApplied(true)"
        >
          <SynergyIcon name="play" color="#FFFFFF" :size="24" />
          <text class="wm-btn__text-light">
            执行{{ plan.direction === 'LOSS' ? '减重' : '增重' }}热量计划
          </text>
        </button>
        <button
          v-else
          class="wm-btn wm-btn--pine-soft wm-actions__primary"
          :disabled="togglingApplied"
          @tap="togglePlanApplied(false)"
        >
          <SynergyIcon name="pause" color="#1E3A2F" :size="24" />
          <text class="wm-btn__text-pine">正在执行 · 暂停</text>
        </button>

        <view class="wm-actions__sub">
          <view class="wm-chip-action" @tap="openTierModal(false)">
            <SynergyIcon name="sliders" color="#1E3A2F" :size="24" />
            <text class="wm-chip-action__text">档位与微调</text>
          </view>
          <view class="wm-chip-action" @tap="goToAdjustPlan">
            <SynergyIcon name="target" color="#1E3A2F" :size="24" />
            <text class="wm-chip-action__text">改目标与记录</text>
          </view>
          <text class="wm-link-danger" @tap="confirmEndPlan">结束计划</text>
        </view>
      </view>

      <!-- 第 8.7 条：计划卡片底部称重提醒条 -->
      <view class="wm-remind-bar" @tap="openReminderModal">
        <view class="wm-remind-bar__left">
          <SynergyIcon name="bell" color="#74796B" :size="24" />
          <text class="wm-remind-bar__text">
            每 {{ plan.weighInCycleDays || 7 }} 天称重提醒 · {{ nextReviewText }}
          </text>
        </view>
        <view class="wm-remind-bar__right">
          <text class="wm-remind-bar__status">
            {{ plan.remindEnabled ? `已开 ${formatHour(plan.remindHour)}` : '去设置' }}
          </text>
          <SynergyIcon name="chevron" color="#74796B" :size="22" />
        </view>
      </view>
    </view>

    <!-- 缺数据时的引导（没有体重或体况分） -->
    <view v-else-if="planBlockedReason" class="wm-card wm-entry-card">
      <view class="wm-entry-head">
        <SynergyIcon name="target" color="#1E3A2F" :size="30" />
        <text class="wm-card__title">设定体重目标</text>
      </view>
      <text class="wm-card__desc">{{ planBlockedReason }}</text>
      <button class="wm-btn wm-btn--pine" @tap="goToOverviewForMissingProfile">
        {{ missingProfileActionLabel }}
      </button>
    </view>

    <!-- 第 8.1 条：BCS 4-5 理想体况直接展示减重/增重双卡选择 -->
    <view v-else-if="isIdealBcs" class="wm-card wm-ideal-card">
      <view class="wm-entry-head">
        <SynergyIcon name="sparkles" color="#2C6E49" :size="30" />
        <view class="wm-entry-head__copy">
          <text class="wm-card__title">当前体况处于理想区间（{{ dogProfile?.bcsScore }}/9）</text>
          <text class="wm-card__desc">可根据需求自主选择减重或增重计划：</text>
        </view>
      </view>
      <view class="wm-dual-grid">
        <view class="wm-dual-box" @tap="goToCreatePlan('LOSS')">
          <text class="wm-dual-box__title">减重计划</text>
          <text class="wm-dual-box__desc">下调每日热量，稳步减脂护肌肉</text>
          <view class="wm-dual-box__cta">
            <text class="wm-dual-box__cta-text">开启减重计划</text>
          </view>
        </view>
        <view class="wm-dual-box" @tap="goToCreatePlan('GAIN')">
          <text class="wm-dual-box__title">增重计划</text>
          <text class="wm-dual-box__desc">先做健康排查，再逐步加餐增重</text>
          <view class="wm-dual-box__cta wm-dual-box__cta--oat">
            <text class="wm-dual-box__cta-text wm-dual-box__cta-text--oat">开启增重计划</text>
          </view>
        </view>
      </view>
    </view>

    <!-- 偏胖 / 偏瘦建议直接开启计划 -->
    <view v-else-if="canOfferPlan" class="wm-card wm-entry-card">
      <view class="wm-entry-head">
        <SynergyIcon name="scale" color="#1E3A2F" :size="30" />
        <view class="wm-entry-head__copy">
          <text class="wm-card__title">
            {{ (dogProfile?.bcsScore ?? 5) >= 6 ? '建议开启减重计划' : '建议开启增重计划' }}
          </text>
          <text class="wm-card__desc">
            根据当前体重和体况，为你计算安全热量与达标周期，并随每次称重自动校对进度。
          </text>
        </view>
      </view>
      <button
        class="wm-btn wm-btn--pine"
        @tap="goToCreatePlan((dogProfile?.bcsScore ?? 5) >= 6 ? 'LOSS' : 'GAIN')"
      >
        {{ (dogProfile?.bcsScore ?? 5) >= 6 ? '开启减重计划' : '开启增重计划' }}
      </button>
    </view>

    <!-- ==================== 2. 控重喂食规划入口卡（第 8.2 / 8.5 条：不放 DIY/下单跳转） ==================== -->
    <view v-if="hasValidWeight" class="wm-card wm-planner-entry" @tap="goToFeedingPlanner">
      <view class="wm-planner-entry__left">
        <view class="wm-icon-badge wm-icon-badge--oat">
          <SynergyIcon name="bowl" color="#A88342" :size="30" />
        </view>
        <view class="wm-planner-entry__copy">
          <text class="wm-planner-entry__title">控重喂食规划</text>
          <text class="wm-planner-entry__desc">
            {{
              plan?.isApplied
                ? `按计划 ${plan.currentKcal} kcal/天，算鲜食、自有狗粮与零食怎么配`
                : '把每日热量拆算成鲜食、自有狗粮与零食的每日克数'
            }}
          </text>
        </view>
      </view>
      <SynergyIcon name="chevron" color="#74796B" :size="26" />
    </view>

    <!-- ==================== 3. 独立可取消 新增 / 编辑体重记录卡片（阶段二） ==================== -->
    <view v-if="editorVisible" class="wm-card wm-editor-card">
      <view class="wm-editor-head">
        <view class="wm-editor-head__title-wrap">
          <SynergyIcon name="edit" color="#1E3A2F" :size="28" />
          <text class="wm-editor-title">{{ editingRecordId ? '修改体重记录' : '记一条体重' }}</text>
        </view>
        <text class="wm-editor-cancel" @tap="cancelEditor">取消</text>
      </view>

      <view class="wm-editor-body">
        <view class="wm-field">
          <text class="wm-field__label">称重日期</text>
          <picker mode="date" :value="formData.recordDate" :end="todayDate" @change="onDateChange">
            <view class="wm-picker-btn">
              <text class="wm-picker-btn__val">{{ formData.recordDate || '请选择日期' }}</text>
              <SynergyIcon name="calendar" color="#74796B" :size="24" />
            </view>
          </picker>
        </view>

        <view class="wm-field">
          <text class="wm-field__label">体重（{{ weightUnitLabel }}）</text>
          <view class="wm-weight-input-row">
            <input
              class="wm-input wm-weight-input"
              type="digit"
              :focus="weightInputFocused"
              :value="weightInputText"
              placeholder="输入体重数字"
              @input="onWeightInput"
            />
            <view class="weight-unit-toggle">
              <text
                v-for="option in weightUnitOptions"
                :key="option.value"
                class="wm-unit-option"
                :class="{ active: weightUnit === option.value }"
                @tap="onWeightUnitChange(option.value)"
              >{{ option.label }}</text>
            </view>
          </view>
          <text v-if="weightEcho" class="wm-field__echo">{{ weightEcho }}</text>
          <text v-if="lastSavedText && !editingRecordId" class="wm-field__saved">
            已记下 {{ lastSavedText }}，见下方「历史记录」
          </text>
        </view>

        <view class="wm-field">
          <text class="wm-field__label">备注（可选）</text>
          <input
            class="wm-input"
            type="text"
            v-model="formData.note"
            placeholder="例如：早起空腹、换粮两周等"
          />
        </view>

        <view class="wm-sync-row">
          <view class="wm-sync-row__copy">
            <text class="wm-sync-row__title">同时更新档案当前体重</text>
            <text class="wm-sync-row__desc">{{ syncOptionDescription }}</text>
          </view>
          <switch
            color="#1E3A2F"
            :checked="syncToProfile"
            @change="onSyncToggle"
          />
        </view>
      </view>

      <button
        class="wm-btn wm-btn--pine"
        :class="{ 'wm-btn--disabled': isSavingRecord }"
        :loading="isSavingRecord"
        :disabled="isSavingRecord"
        @tap="saveRecord"
      >
        {{ isSavingRecord ? '保存中...' : '保存这条体重' }}
      </button>

      <!-- 阶段二要求：删除操作收敛到编辑态底部并弱化置灰 -->
      <view v-if="editingRecordId" class="wm-editor-delete-wrap">
        <text class="wm-editor-delete" @tap="deleteRecord(editingRecordId)">删除这条记录</text>
      </view>
    </view>

    <!-- ==================== 4. 体重趋势图 ==================== -->
    <view v-if="records.length > 0" class="wm-card wm-chart-card">
      <view class="wm-chart-head">
        <text class="wm-card__title">体重趋势</text>
        <text v-if="trendRangeText" class="wm-chart-range">{{ trendRangeText }}</text>
      </view>
      <view class="chart-container">
        <canvas
          canvas-id="weightChart"
          id="weightChart"
          class="chart-canvas"
          :style="{ width: '100%', height: '200px' }"
        ></canvas>
      </view>
    </view>

    <!-- 一条记录都没有 -->
    <view v-if="recordsLoaded && records.length === 0" class="wm-empty">
      <text class="wm-empty__title">还没有体重记录</text>
      <text class="wm-empty__desc">点击下方「记一条体重」，开始追踪变化节奏</text>
    </view>

    <!-- ==================== 5. 历史记录（公斤/斤并排、语义颜色、默认折叠 > 5 条） ==================== -->
    <view v-if="records.length > 0" class="wm-card wm-history-card">
      <view class="wm-history-head">
        <text class="wm-card__title">历史记录</text>
        <text class="wm-history-count">共 {{ records.length }} 条</text>
      </view>

      <view class="wm-record-list">
        <view
          v-for="(record, index) in visibleRecords"
          :key="record.id"
          class="wm-record-row"
          :class="{ 'wm-record-row--first': index === 0 }"
        >
          <view class="wm-record-row__body">
            <view class="wm-record-row__top">
              <text class="wm-record-row__kg">{{ formatNum(record.weightKg) }} kg</text>
              <text class="wm-record-row__jin">{{ formatKgAndJinPair(record.weightKg).jinText }}</text>
              <text
                v-if="deltaBadgeFor(record, index).text"
                class="wm-delta-pill"
                :class="`wm-delta-pill--${deltaBadgeFor(record, index).tone}`"
              >
                {{ deltaBadgeFor(record, index).text }}
              </text>
            </view>
            <view class="wm-record-row__meta">
              <text class="wm-record-row__date">{{ record.recordDate }}</text>
              <text v-if="lastSyncedRecordId === record.id" class="wm-sync-chip">已同步档案</text>
              <text v-if="record.note" class="wm-record-row__note">· {{ record.note }}</text>
            </view>
          </view>
          <text class="wm-record-row__edit" @tap="startEditRecord(record)">编辑</text>
        </view>
      </view>

      <view
        v-if="records.length > RECENT_LIMIT"
        class="wm-history-toggle"
        @tap="historyExpanded = !historyExpanded"
      >
        <text class="wm-history-toggle__text">
          {{ historyExpanded ? '收起记录' : `展开全部 ${records.length} 条记录` }}
        </text>
      </view>
    </view>

    <!-- ==================== 弹窗 1：热量说明 ==================== -->
    <view v-if="showExplainModal && plan" class="wm-modal-mask" @tap="showExplainModal = false">
      <view class="wm-modal" @tap.stop>
        <view class="wm-modal__head">
          <view class="wm-modal__title-wrap">
            <SynergyIcon name="book" color="#1E3A2F" :size="28" />
            <text class="wm-modal__title">{{ plan.status === 'MAINTENANCE' ? '维持期热量说明' : '热量怎么算出来的' }}</text>
          </view>
          <text class="wm-modal__close" @tap="showExplainModal = false">关闭</text>
        </view>
        <view v-if="plan.status === 'MAINTENANCE'" class="wm-explain-rows">
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">为什么需要维持 3 个月</text>
            <text class="wm-explain-row__val wm-explain-row__val--pine">巩固稳重窗口 · 3 个月</text>
            <text class="wm-explain-row__desc">刚达到目标体重时身体代谢与食欲还在适应，需用 3 个月稳定新体态，满期后计划会自动结项并恢复日常维持热量。</text>
          </view>
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">维持期热量如何确定</text>
            <text class="wm-explain-row__val wm-explain-row__val--pine">{{ plan.currentKcal }} kcal/天</text>
            <text class="wm-explain-row__desc">
              {{
                plan.direction === 'LOSS'
                  ? `减重达标后在达标热量基础上温和上浮 10% 阶梯稳重；若维持期继续掉重，会提示再上浮 10% 直至稳住（当前目标体重维持基准）。`
                  : `增重达标后不再继续加餐，而是温和回归新体重 ${plan.targetWeightKg} kg 的正常维持热量，稳住肌肉与体脂。`
              }}
            </text>
          </view>
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">每 15 天复称防反弹</text>
            <text class="wm-explain-row__val">安全护栏 {{ plan.floorKcal }} ~ {{ plan.ceilingKcal }} kcal/天</text>
            <text class="wm-explain-row__desc">维持期每 15 天复称一次：若出现反弹或继续掉重会弹出待确认建议，每次微调都守住安全边界。</text>
          </view>
        </view>
        <view v-else class="wm-explain-rows">
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">档案日常维持热量</text>
            <text class="wm-explain-row__val">{{ plan.maintenanceKcal }} kcal/天</text>
            <text class="wm-explain-row__desc">维持当前体重不动时，每天大约需要的能量。</text>
          </view>
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">当前计划目标热量</text>
            <text class="wm-explain-row__val wm-explain-row__val--pine">{{ plan.currentKcal }} kcal/天</text>
            <text class="wm-explain-row__desc">
              {{
                plan.direction === 'LOSS'
                  ? `以目标体重 ${plan.targetWeightKg} kg 的基础需求为基准，比日常维持温和减少热量，避免快速掉肌肉。`
                  : `在日常维持热量基础上温和加餐，帮助健康长肉不虚胖。`
              }}
            </text>
          </view>
          <view class="wm-explain-row">
            <text class="wm-explain-row__label">安全上下限护栏</text>
            <text class="wm-explain-row__val">{{ plan.floorKcal }} ~ {{ plan.ceilingKcal }} kcal/天</text>
            <text class="wm-explain-row__desc">无论怎么手动微调或系统校准，都会守住这个安全边界。</text>
          </view>
        </view>
      </view>
    </view>

    <!-- ==================== 弹窗 2：档位选择 + ±5% 微调（第 8.3 条） ==================== -->
    <view v-if="showTierModal && plan" class="wm-modal-mask" @tap="showTierModal = false">
      <view class="wm-modal" @tap.stop>
        <view class="wm-modal__head">
          <view class="wm-modal__title-wrap">
            <SynergyIcon name="sliders" color="#1E3A2F" :size="28" />
            <text class="wm-modal__title">档位与 ±5% 微调</text>
          </view>
          <text class="wm-modal__close" @tap="showTierModal = false">关闭</text>
        </view>

        <text class="wm-modal__desc">
          {{
            plan.direction === 'LOSS'
              ? '三个预设档位可随时自由切换；也可以按每次 ±5% 细腻调整，所有设置都在安全范围之内。'
              : '三个增重档位可自由切换；也可以每次 ±5% 微调，找到适合它肠胃的加餐节奏。'
          }}
        </text>

        <view class="wm-tier-grid">
          <view
            v-for="level in plan.availableIntensities"
            :key="level.key"
            class="wm-tier-card"
            :class="{
              active: isTierSelected(level.kcal),
              disabled: !level.allowed,
            }"
            @tap="pickTierKcal(level)"
          >
            <text class="wm-tier-card__name">{{ level.label }}</text>
            <text class="wm-tier-card__kcal">{{ level.kcal }} kcal</text>
          </view>
        </view>

        <view class="wm-nudge-panel">
          <view class="wm-nudge-panel__top">
            <text class="wm-nudge-panel__label">当前设定目标</text>
            <text class="wm-nudge-panel__val">{{ draftKcal }} kcal/天</text>
          </view>
          <view class="wm-nudge-btns">
            <view class="wm-nudge-btn" @tap="nudgeDraft(-5)">
              <text class="wm-nudge-btn__text">-5%</text>
            </view>
            <view class="wm-nudge-bar">
              <view class="wm-nudge-bar__fill" :style="{ width: `${draftKcalPercent}%` }"></view>
            </view>
            <view class="wm-nudge-btn" @tap="nudgeDraft(5)">
              <text class="wm-nudge-btn__text">+5%</text>
            </view>
          </view>
          <text class="wm-nudge-panel__safe">
            安全边界：{{ plan.floorKcal }} ~ {{ plan.ceilingKcal }} kcal/天（档案原维持量 {{ plan.maintenanceKcal }} kcal）
          </text>
        </view>

        <button
          class="wm-btn wm-btn--pine"
          :disabled="submittingKcal"
          @tap="saveTierAndKcal"
        >
          {{ submittingKcal ? '保存中...' : '保存并更新热量' }}
        </button>
      </view>
    </view>

    <!-- ==================== 弹窗 3：周期称重提醒设置（第 8.7 条） ==================== -->
    <view v-if="showReminderModal && plan" class="wm-modal-mask" @tap="showReminderModal = false">
      <view class="wm-modal" @tap.stop>
        <view class="wm-modal__head">
          <view class="wm-modal__title-wrap">
            <SynergyIcon name="bell" color="#1E3A2F" :size="28" />
            <text class="wm-modal__title">设置称重提醒</text>
          </view>
          <text class="wm-modal__close" @tap="showReminderModal = false">关闭</text>
        </view>

        <text class="wm-modal__desc">
          {{
            plan.status === 'MAINTENANCE'
              ? '维持期每 15 天提醒称重一次，防止体重悄悄反弹。连续 8 周未记重时计划会自动暂停保护。'
              : '进行中每 7 天提醒称重一次；满 7 周未称重时会提前预警，连续 8 周未称重自动暂停。'
          }}
        </text>

        <view class="wm-remind-row">
          <text class="wm-remind-row__label">开启定期提醒</text>
          <switch
            color="#1E3A2F"
            :checked="draftRemindEnabled"
            @change="onDraftRemindToggle"
          />
        </view>

        <view v-if="draftRemindEnabled" class="wm-remind-row">
          <text class="wm-remind-row__label">提醒时间</text>
          <picker
            mode="selector"
            :range="hourOptions"
            :value="draftRemindHour"
            @change="onRemindHourChange"
          >
            <view class="wm-picker-inline">
              <text>{{ formatHour(draftRemindHour) }}</text>
              <SynergyIcon name="chevron" color="#74796B" :size="22" />
            </view>
          </picker>
        </view>

        <view class="wm-remind-channels">
          <button
            class="wm-btn wm-btn--pine"
            :disabled="savingReminder"
            @tap="saveReminderSettings"
          >
            {{ savingReminder ? '保存中...' : '保存提醒设置' }}
          </button>

          <button
            class="wm-btn wm-btn--pine-soft"
            @tap="triggerWechatRemindSubscribe"
          >
            <SynergyIcon name="wechat" color="#1E3A2F" :size="26" />
            <text class="wm-btn__text-pine">
              授权微信服务通知（剩余 {{ plan.remindWechatQuota || 0 }} 次）
            </text>
          </button>

          <button
            class="wm-btn wm-btn--outline"
            @tap="syncReminderToPhoneCalendar"
          >
            <SynergyIcon name="calendar" color="#1E3A2F" :size="26" />
            <text class="wm-btn__text-pine">
              {{
                (plan.weighInCycleDays || 7) === 7
                  ? '写入手机系统日历（每周循环）'
                  : `写入手机系统日历（${plan.weighInCycleDays} 天后单次提醒）`
              }}
            </text>
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { getCurrentInstance, ref, computed, watch, onMounted, nextTick } from 'vue'
import SynergyIcon from '../common/SynergyIcon.vue'
import { request } from '../../utils/api'
import { dogApi } from '../../api/dogs'
import { todayDateText } from '../../utils/date'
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
  weightGoalPlanApi,
  getDirectionLabel,
  formatRate,
  daysUntil,
  type WeighInFeedbackView,
  type WeightGoalPlanView,
} from '../../api/weight-goal-plan'
import {
  formatKgAndJinPair,
  formatWeightTrendRange,
  getWeightChartDateTickIndexes,
  getWeightDeltaBadge,
  getWeightSyncSignalKey,
  getWeightSyncValueKey,
  shouldDefaultSyncCurrentWeightRecord,
  formatWeightRecordDateTick,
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

interface FormData {
  recordDate: string
  weightKg: string
  note: string
}

const RECENT_LIMIT = 5

const props = defineProps<{
  dogId: string
  externalSave?: boolean
  embedded?: boolean
  showAddEntry?: boolean
  dogProfile?: {
    dogName?: string
    currentWeightKg?: number | null
    bcsScore?: number | null
  }
}>()

const emit = defineEmits<{
  (event: 'dirty-change', value: boolean): void
  (event: 'records-changed', payload?: { syncedWeightKg?: number | null }): void
  (event: 'cancel-entry'): void
}>()

// ==================== 计划卡片与弹层状态 ====================

const plan = ref<WeightGoalPlanView | null>(null)
const planLoading = ref(false)
const togglingApplied = ref(false)
const submittingDecision = ref(false)
const showExplainModal = ref(false)
const showTierModal = ref(false)
const tierFromPendingDecision = ref(false)
const draftKcal = ref(0)
const submittingKcal = ref(false)

const showReminderModal = ref(false)
const draftRemindEnabled = ref(false)
const draftRemindHour = ref(9)
const savingReminder = ref(false)

const hourOptions = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)

const planCoverageLabel = computed(() => {
  if (!plan.value) return ''
  if (plan.value.status === 'PAUSED') return '已暂停'
  if (plan.value.status === 'MAINTENANCE') {
    return plan.value.isApplied ? '维持期 · 已覆盖档案' : '维持期 · 待执行'
  }
  return plan.value.isApplied ? '已覆盖档案' : '待执行'
})

const planStatusPillClass = computed(() => {
  if (!plan.value) return ''
  if (plan.value.status === 'PAUSED') return 'wm-status-pill--paused'
  if (plan.value.isApplied) return 'wm-status-pill--active'
  return 'wm-status-pill--idle'
})

const pendingFeedback = computed<WeighInFeedbackView | null>(() => {
  const pending = plan.value?.pendingAdjustment
  return pending && pending.status === 'pending' ? pending : null
})

const currentWeightPair = computed(() =>
  formatKgAndJinPair(plan.value?.currentWeightKg ?? 0),
)
const targetWeightPair = computed(() =>
  formatKgAndJinPair(plan.value?.targetWeightKg ?? 0),
)

const rateText = computed(() =>
  plan.value ? formatRate(plan.value.lastRatePercentPerWeek) : '',
)

const nextReviewText = computed(() => {
  if (!plan.value?.nextReviewDate) return '随时可记'
  const days = daysUntil(plan.value.nextReviewDate)
  if (days === null) return '随时可记'
  if (days < 0) return '已到称重日'
  if (days === 0) return '今天该称重'
  return `${days} 天后`
})

const draftKcalPercent = computed(() => {
  if (!plan.value) return 50
  const min = plan.value.floorKcal
  const max = plan.value.ceilingKcal
  if (max <= min) return 50
  const pct = ((draftKcal.value - min) / (max - min)) * 100
  return Math.min(100, Math.max(0, Math.round(pct)))
})

const hasValidWeight = computed(() => {
  const weight = props.dogProfile?.currentWeightKg
  return typeof weight === 'number' && weight > 0
})

const planBlockedReason = computed(() => {
  const weight = props.dogProfile?.currentWeightKg
  const bcs = props.dogProfile?.bcsScore
  if (!weight || weight <= 0) {
    return '档案里还没有当前体重，先补上体重才能算方案。'
  }
  if (bcs === null || bcs === undefined || bcs <= 0) {
    return '还没有确认体况评分，请先在爱犬概览确认体况评分，才能判断是偏胖还是偏瘦。'
  }
  return ''
})

const missingProfileActionLabel = computed(() => {
  const weight = props.dogProfile?.currentWeightKg
  if (!weight || weight <= 0) {
    return '去爱犬概览补体重 ›'
  }
  return '去爱犬概览确认体况 ›'
})

const isIdealBcs = computed(() => {
  if (planBlockedReason.value) return false
  const bcs = props.dogProfile?.bcsScore
  return typeof bcs === 'number' && bcs >= 4 && bcs <= 5
})

const canOfferPlan = computed(() => {
  if (planBlockedReason.value) return false
  const bcs = props.dogProfile?.bcsScore
  return typeof bcs === 'number' && (bcs >= 6 || bcs <= 3)
})

function formatNum(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : String(rounded)
}

function formatHour(hour: number) {
  return `${String(Math.min(23, Math.max(0, Math.round(hour)))).padStart(2, '0')}:00`
}

function goToOverviewForMissingProfile() {
  if (!props.dogId) return
  const weight = props.dogProfile?.currentWeightKg
  const missingWeight = !weight || weight <= 0
  const focus = missingWeight ? 'basic' : 'bcs'
  const edit = missingWeight ? 'basic' : 'feeding'
  uni.navigateTo({
    url: `/pages/dog-profile-overview/index?dogId=${encodeURIComponent(props.dogId)}&edit=${edit}&focus=${focus}`,
  })
}

function goToCreatePlan(direction?: 'LOSS' | 'GAIN') {
  const dirQuery = direction ? `&direction=${direction}` : ''
  uni.navigateTo({
    url: `/pages/weight-goal-plan/index?dogId=${encodeURIComponent(props.dogId)}&mode=create${dirQuery}`,
  })
}

function goToAdjustPlan() {
  uni.navigateTo({
    url: `/pages/weight-goal-plan/index?dogId=${encodeURIComponent(props.dogId)}&mode=adjust`,
  })
}

function goToFeedingPlanner() {
  uni.navigateTo({
    url: `/pages/calculate-portion/index?dogId=${encodeURIComponent(props.dogId)}&from=weight`,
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

async function togglePlanApplied(applied: boolean) {
  if (!props.dogId || togglingApplied.value) return
  // 微信硬规则：点击回调内先同步调起订阅授权（不能放在 await 之后）
  const renewTask = applied ? renewWechatSubscribeIfEnabled() : null
  togglingApplied.value = true
  try {
    const res = await weightGoalPlanApi.setApplied(props.dogId, applied)
    if (res.code === 0 && res.data) {
      plan.value = res.data
      applyRenewedQuotaAfterPlanLoad(renewTask)
      uni.showToast({
        title: applied ? '已启用计划热量覆盖全站' : '已暂停覆盖，暂按原热量喂养',
        icon: 'none',
      })
    } else {
      uni.showToast({ title: res.message || '切换失败', icon: 'none' })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '切换失败', icon: 'none' })
  } finally {
    togglingApplied.value = false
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
        title: decision === 'ACCEPT' ? '已采用新热量方案' : '已保持原热量继续观察',
        icon: 'none',
      })
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '处理失败', icon: 'none' })
  } finally {
    submittingDecision.value = false
  }
}

function openTierModal(fromDecision = false) {
  if (!plan.value) return
  tierFromPendingDecision.value = fromDecision
  draftKcal.value = plan.value.pendingAdjustment?.status === 'pending' && fromDecision
    ? plan.value.pendingAdjustment.suggestedKcal
    : plan.value.currentKcal
  showTierModal.value = true
}

function isTierSelected(kcal: number) {
  return Math.abs(draftKcal.value - kcal) <= 2
}

function pickTierKcal(level: { key: string; label: string; kcal: number; allowed: boolean }) {
  if (!level.allowed) {
    uni.showToast({
      title: '该档位已超出当前计划的安全热量边界，请选其它档位或用 ±5% 微调',
      icon: 'none',
    })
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
      title: deltaPct < 0 ? '已达到安全下限' : '已达到安全上限',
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
    const res = tierFromPendingDecision.value
      ? await weightGoalPlanApi.resolveWeighInDecision(props.dogId, {
          decision: 'FINETUNE',
          targetKcal: draftKcal.value,
        })
      : await weightGoalPlanApi.updateCustomKcal(props.dogId, {
          targetKcal: draftKcal.value,
        })
    if (res.code === 0 && res.data) {
      plan.value = res.data
      showTierModal.value = false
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

function openReminderModal() {
  if (!plan.value) return
  draftRemindEnabled.value = Boolean(plan.value.remindEnabled)
  draftRemindHour.value =
    typeof plan.value.remindHour === 'number' ? plan.value.remindHour : 9
  showReminderModal.value = true
}

function onDraftRemindToggle(e: any) {
  draftRemindEnabled.value = Boolean(e?.detail?.value)
}

function onRemindHourChange(e: any) {
  const idx = Number(e?.detail?.value)
  if (Number.isFinite(idx) && idx >= 0 && idx <= 23) {
    draftRemindHour.value = idx
  }
}

async function saveReminderSettings() {
  if (!props.dogId || savingReminder.value) return
  savingReminder.value = true
  try {
    const res = await weightGoalPlanApi.updateReminder(props.dogId, {
      enabled: draftRemindEnabled.value,
      hour: draftRemindHour.value,
    })
    if (res.code === 0 && res.data) {
      plan.value = res.data
      uni.showToast({
        title: draftRemindEnabled.value
          ? `已开启 · 每 ${plan.value.weighInCycleDays} 天 ${formatHour(draftRemindHour.value)} 提醒`
          : '已关闭定期称重提醒',
        icon: 'none',
      })
      showReminderModal.value = false
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || '保存失败', icon: 'none' })
  } finally {
    savingReminder.value = false
  }
}

async function triggerWechatRemindSubscribe() {
  if (!props.dogId) return
  const res = await requestWeightWechatSubscribe({
    dogId: props.dogId,
    templateId: plan.value?.remindTemplateId,
  })
  if (res.accepted) {
    await loadPlan()
  }
}

async function syncReminderToPhoneCalendar() {
  if (!plan.value) return
  await addWeightCycleToPhoneCalendar({
    dogName: props.dogProfile?.dogName || '狗狗',
    directionLabel: getDirectionLabel(plan.value.direction),
    cycleDays: plan.value.weighInCycleDays || 7,
    hour: draftRemindHour.value,
    nextReviewDate: plan.value.nextReviewDate,
  })
}

function confirmEndPlan() {
  uni.showModal({
    title: '结束计划',
    content: '结束后每日能量会立刻恢复成正常维持量。确定要结束吗？',
    confirmText: '结束',
    confirmColor: '#B94F3A',
    success: async (res) => {
      if (!res.confirm) return
      try {
        const result = await weightGoalPlanApi.end(props.dogId)
        if (result.code === 0) {
          uni.showToast({ title: '计划已结束', icon: 'none' })
          await loadPlan()
        } else {
          uni.showToast({ title: result.message || '操作失败', icon: 'none' })
        }
      } catch (error: any) {
        uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
      }
    },
  })
}

async function resumePlan() {
  const renewTask = renewWechatSubscribeIfEnabled()
  try {
    const result = await weightGoalPlanApi.resume(props.dogId)
    if (result.code === 0) {
      uni.showToast({ title: '计划已恢复', icon: 'none' })
      plan.value = result.data ?? null
      applyRenewedQuotaAfterPlanLoad(renewTask)
    } else {
      uni.showToast({ title: result.message || '操作失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '操作失败', icon: 'none' })
  }
}

// ==================== 体重记录（新增 / 编辑 / 删除 / 列表折叠） ====================

const weightUnit = ref<WeightUnit>('KG')
const weightUnitOptions: Array<{ value: WeightUnit; label: string }> = [
  { value: 'KG', label: '公斤' },
  { value: 'JIN', label: '斤' },
]
const weightInputText = ref('')
const lastSavedText = ref('')
const componentInstance = getCurrentInstance()?.proxy as any
const weightInputFocused = ref(false)
const weightUnitLabel = computed(() => getWeightUnitLabel(weightUnit.value))

const records = ref<WeightRecord[]>([])
const recordsLoaded = ref(false)
const isSavingRecord = ref(false)
const syncToProfile = ref(false)
const syncToProfileTouched = ref(false)

const editingRecordId = ref<string | null>(null)
const localEditorOpen = ref(false)
const historyExpanded = ref(false)

const editorVisible = computed(() => Boolean(props.showAddEntry || localEditorOpen.value))

const visibleRecords = computed(() =>
  historyExpanded.value ? records.value : records.value.slice(0, RECENT_LIMIT),
)

const trendRangeText = computed(() =>
  formatWeightTrendRange(records.value.map((r) => r.weightKg)),
)

const todayDate = computed(() => todayDateText())

const formData = ref<FormData>({
  recordDate: todayDateText(),
  weightKg: '',
  note: '',
})

const lastSyncedRecordId = computed(() => {
  const syncedRecords = records.value.filter((r) => r.syncedToProfile)
  return syncedRecords.length > 0 ? syncedRecords[0].id : null
})

const syncOptionDescription = computed(() => {
  const latestRecordDate = records.value[0]?.recordDate || ''
  if (latestRecordDate && formData.value.recordDate < latestRecordDate) {
    return '补录较早日期时，建议先只保存历史记录。'
  }
  return '开启后会把这次记录同步为档案里的当前体重。'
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
      syncToProfileTouched.value = false
      syncToProfile.value = resolveDefaultSyncToProfile()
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
  lastSavedText.value = ''
  syncToProfileTouched.value = false
  syncToProfile.value = resolveDefaultSyncToProfile()
}

function focusWeightInput() {
  editingRecordId.value = null
  localEditorOpen.value = true
  weightInputFocused.value = true
}

function reload() {
  void Promise.all([loadRecords(), loadPlan()])
}

defineExpose({ saveRecord, focusInput: focusWeightInput, reload })

function onWeightInput(event: any) {
  const raw = String(event?.detail?.value ?? '')
  weightInputText.value = raw
  formData.value.weightKg = parseWeightInputToKg(raw, weightUnit.value)
  if (lastSavedText.value) {
    lastSavedText.value = ''
  }
}

function onWeightUnitChange(unit: WeightUnit) {
  if (unit === weightUnit.value) return
  formData.value.weightKg = parseWeightInputToKg(weightInputText.value, weightUnit.value)
  weightUnit.value = unit
  weightInputText.value = formatWeightForInput(formData.value.weightKg, weightUnit.value)
}

function onDateChange(e: any) {
  formData.value.recordDate = e.detail.value
  if (!syncToProfileTouched.value) {
    syncToProfile.value = resolveDefaultSyncToProfile()
  }
}

function onSyncToggle(e: any) {
  syncToProfileTouched.value = true
  syncToProfile.value = !!e.detail.value
}

function resolveDefaultSyncToProfile() {
  const currentWeight = props.dogProfile?.currentWeightKg ?? null
  const newWeight = parseFloat(formData.value.weightKg || '')
  const latestRecordDate = records.value[0]?.recordDate || null

  return shouldDefaultSyncCurrentWeightRecord({
    currentWeightKg: currentWeight,
    newWeightKg: newWeight,
    recordDate: formData.value.recordDate,
    latestRecordDate,
  })
}

function startEditRecord(record: WeightRecord) {
  editingRecordId.value = record.id
  localEditorOpen.value = true
  formData.value.recordDate = record.recordDate
  formData.value.weightKg = String(record.weightKg)
  weightInputText.value = formatWeightForInput(record.weightKg, weightUnit.value)
  formData.value.note = record.note || ''
  syncToProfileTouched.value = true
  syncToProfile.value = Boolean(record.syncedToProfile)
  weightInputFocused.value = true
}

function cancelEditor() {
  editingRecordId.value = null
  localEditorOpen.value = false
  formData.value.weightKg = ''
  weightInputText.value = ''
  formData.value.note = ''
  formData.value.recordDate = todayDateText()
  syncToProfileTouched.value = false
  syncToProfile.value = resolveDefaultSyncToProfile()
  emit('cancel-entry')
}

async function loadRecords() {
  if (!props.dogId) return

  try {
    const res = await request({
      url: `/dogs/${props.dogId}/weight-records`,
      method: 'GET',
    })

    if (res.code === 0 && res.data) {
      records.value = res.data.records || []
      if (!syncToProfileTouched.value) {
        syncToProfile.value = resolveDefaultSyncToProfile()
      }

      if (records.value.length > 0) {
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

async function saveRecord() {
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

  const newWeight = parsedWeight
  const syncRequested = syncToProfile.value
  // 在首个 await 前同步续约一次微信订阅消息配额（静默失败不阻断保存）
  const renewTask = renewWechatSubscribeIfEnabled()
  isSavingRecord.value = true
  try {
    const res: any = editingRecordId.value
      ? await dogApi.updateWeightRecord(editingRecordId.value, {
          recordDate: formData.value.recordDate,
          weightKg: newWeight,
          note: formData.value.note || '',
          syncedToProfile: syncRequested,
        })
      : await dogApi.createWeightRecord(props.dogId, {
          recordDate: formData.value.recordDate,
          weightKg: newWeight,
          note: formData.value.note || undefined,
          syncedToProfile: syncRequested,
        })

    if (res.code === 0) {
      if (syncRequested) {
        uni.setStorageSync(getWeightSyncSignalKey(props.dogId), Date.now())
        uni.setStorageSync(getWeightSyncValueKey(props.dogId), newWeight)
      }

      const savedRecordDate = formData.value.recordDate
      const wasEdit = Boolean(editingRecordId.value)
      await Promise.all([loadRecords(), loadPlan()])
      applyRenewedQuotaAfterPlanLoad(renewTask)
      cancelEditor()
      lastSavedText.value = `${newWeight} kg · ${savedRecordDate}`
      emit('records-changed', { syncedWeightKg: syncRequested ? newWeight : null })

      const feedback = res.data?.planFeedback as WeighInFeedbackView | null | undefined
      if (feedback?.assessmentType === 'good') {
        uni.showToast({ title: feedback.tag || '体重变化节奏理想', icon: 'none' })
      } else {
        uni.showToast({
          title: wasEdit ? '已更新这条记录' : syncRequested ? '已保存并同步到档案' : '已保存记录',
          icon: 'success',
        })
      }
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
    title: '删除这条体重记录',
    content: '确定要删除这条记录吗？如有正在进行的体重计划，也会一并重新校对。',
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
  return getWeightDeltaBadge(record.weightKg, prev.weightKg, plan.value?.direction ?? null)
}

function drawChartWithRetry() {
  const delays = [0, 220, 600]
  delays.forEach((delay) => {
    setTimeout(() => {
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
  const canvasWidth = Math.floor(screenWidth * 0.86)
  const canvasHeight = 200
  const padding = { left: 20, right: 30, top: 20, bottom: 18 }

  const chartData = records.value.slice(0, 10).reverse()
  if (chartData.length === 0) return

  const weights = chartData.map((r) => r.weightKg)
  const maxWeight = Math.max(...weights) + 1
  const minWeight = Math.max(0, Math.min(...weights) - 1)
  const weightRange = Math.max(0.5, maxWeight - minWeight)

  ctx.setStrokeStyle('#E6EAE4')
  ctx.setLineWidth(1)
  ctx.beginPath()
  ctx.moveTo(padding.left, padding.top)
  ctx.lineTo(padding.left, canvasHeight - padding.bottom)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(padding.left, canvasHeight - padding.bottom)
  ctx.lineTo(canvasWidth - padding.right, canvasHeight - padding.bottom)
  ctx.stroke()

  // 阶段二设计：青绿 #0e6f78
  ctx.setStrokeStyle('#0e6f78')
  ctx.setFillStyle('#0e6f78')
  ctx.setLineWidth(2)

  const chartWidth = canvasWidth - padding.left - padding.right
  const chartHeight = canvasHeight - padding.top - padding.bottom

  const points = chartData.map((record, index) => {
    const x = padding.left + (index / (chartData.length - 1 || 1)) * chartWidth
    const y =
      canvasHeight -
      padding.bottom -
      ((record.weightKg - minWeight) / weightRange) * chartHeight
    return { x, y, weight: record.weightKg, recordDate: record.recordDate }
  })

  ctx.beginPath()
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y)
    else ctx.lineTo(point.x, point.y)
  })
  ctx.stroke()

  points.forEach((point) => {
    ctx.beginPath()
    ctx.arc(point.x, point.y, 4, 0, 2 * Math.PI)
    ctx.fill()

    ctx.setFontSize(11)
    const text = point.weight.toFixed(1)
    const textWidth = text.length * 6
    let textX = point.x - textWidth / 2
    if (textX < padding.left) textX = padding.left
    if (textX + textWidth > canvasWidth - padding.right) {
      textX = canvasWidth - padding.right - textWidth
    }
    ctx.fillText(text, textX, point.y - 10)
  })

  ctx.setFillStyle('#74796B')
  ctx.setFontSize(10)
  const tickIndexes = new Set(getWeightChartDateTickIndexes(points.length))
  points.forEach((point, index) => {
    if (!tickIndexes.has(index)) return
    const text = formatWeightRecordDateTick(point.recordDate)
    const textWidth = text.length * 5
    let textX = point.x - textWidth / 2
    if (textX < padding.left) textX = padding.left
    if (textX + textWidth > canvasWidth - padding.right) {
      textX = canvasWidth - padding.right - textWidth
    }
    ctx.fillText(text, textX, canvasHeight - 3)
  })

  ctx.draw()
}
</script>

<style scoped lang="scss">
.weight-wrap {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.wm-card {
  background: #ffffff;
  border-radius: 26rpx;
  padding: 26rpx 24rpx;
  border: 1rpx solid #e3e7dc;
}

.wm-card__title {
  font-size: 30rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-card__desc {
  display: block;
  margin-top: 8rpx;
  font-size: 25rpx;
  line-height: 1.55;
  color: #74796b;
}

.wm-plan-card {
  background: linear-gradient(180deg, #fafcf8 0%, #ffffff 100%);
  border: 1rpx solid #d4e0d8;
}

.wm-plan-card--paused {
  border-color: #ead7b0;
  background: #fffdf9;
}

.wm-plan-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-plan-head__left {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.wm-icon-badge {
  width: 56rpx;
  height: 56rpx;
  border-radius: 16rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wm-icon-badge--pine {
  background: #eaf2ee;
}

.wm-icon-badge--oat {
  background: #fbf5e8;
}

.wm-plan-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: #e9ece0;
}

.wm-status-pill--active {
  background: #eaf5ee;
}

.wm-status-pill--paused {
  background: #fef5ea;
}

.wm-status-pill__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #22241e;
}

.wm-status-pill--active .wm-status-pill__text {
  color: #2c6e49;
}

.wm-status-pill--paused .wm-status-pill__text {
  color: #b0651a;
}

.wm-hero-weights {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-top: 22rpx;
  gap: 16rpx;
}

.wm-hero-weight__label {
  display: block;
  font-size: 22rpx;
  color: #74796b;
  margin-bottom: 4rpx;
}

.wm-hero-weight__val-row {
  display: flex;
  align-items: baseline;
  gap: 6rpx;
}

.wm-hero-weight__val-row--right {
  justify-content: flex-end;
}

.wm-hero-weight__num {
  font-size: 46rpx;
  font-weight: 700;
  color: #1e3a2f;
  line-height: 1.05;
}

.wm-hero-weight__unit {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-hero-weight__jin {
  font-size: 24rpx;
  color: #74796b;
}

.wm-hero-weight--right {
  text-align: right;
}

.wm-hero-weight__target {
  font-size: 28rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-progress {
  margin-top: 16rpx;
}

.wm-progress__bar {
  height: 12rpx;
  border-radius: 999rpx;
  background: #e9ece0;
  overflow: hidden;
}

.wm-progress__fill {
  height: 100%;
  border-radius: 999rpx;
  background: #1e3a2f;
  transition: width 0.25s ease;
}

.wm-progress__meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10rpx;
  gap: 12rpx;
}

.wm-progress__meta-text {
  font-size: 23rpx;
  color: #74796b;
}

.wm-kcal-box {
  margin-top: 20rpx;
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: #f3f5ee;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.wm-kcal-box__main {
  flex: 1;
  min-width: 0;
}

.wm-kcal-box__compare {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8rpx;
}

.wm-kcal-box__origin {
  font-size: 23rpx;
  color: #74796b;
}

.wm-kcal-box__arrow {
  font-size: 22rpx;
  color: #a1a698;
}

.wm-kcal-box__plan-wrap {
  display: inline-flex;
  align-items: baseline;
  gap: 4rpx;
}

.wm-kcal-box__plan {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-kcal-box__unit {
  font-size: 22rpx;
  color: #1e3a2f;
}

.wm-tier-chip {
  font-size: 21rpx;
  font-weight: 600;
  color: #a88342;
  background: #fbf5e8;
  border: 1rpx solid #ead7b0;
  border-radius: 999rpx;
  padding: 2rpx 12rpx;
}

.wm-kcal-box__sub {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #74796b;
}

.wm-explain-btn {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 10rpx 16rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #d4e0d8;
  flex-shrink: 0;
}

.wm-explain-btn__text {
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-pending-card {
  margin-top: 18rpx;
  padding: 20rpx;
  border-radius: 20rpx;
  background: #fbf5e8;
  border: 1rpx solid #ead7b0;
}

.wm-pending-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.wm-pending-card__tag {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #ead7b0;
}

.wm-pending-card__tag-text {
  font-size: 22rpx;
  font-weight: 600;
  color: #a88342;
}

.wm-pending-card__rate {
  font-size: 22rpx;
  color: #74796b;
}

.wm-pending-card__title {
  display: block;
  margin-top: 12rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-pending-card__summary {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  line-height: 1.55;
  color: #5b5e52;
}

.wm-pending-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}

.wm-good-pill {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 12rpx 16rpx;
  border-radius: 16rpx;
  background: #eaf5ee;
}

.wm-good-pill__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #2c6e49;
}

.wm-notice {
  margin-top: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
}

.wm-notice--paused {
  background: #fef5ea;
}

.wm-notice--maintenance {
  background: #eaf2ee;
}

.wm-notice__text {
  display: block;
  font-size: 23rpx;
  line-height: 1.55;
  color: #4f5448;
}

.wm-notice__strong {
  font-weight: 700;
  color: #1e3a2f;
}

.wm-actions {
  margin-top: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.wm-actions__primary {
  width: 100%;
}

.wm-actions__sub {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.wm-chip-action {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 18rpx;
  border-radius: 999rpx;
  background: #f3f5ee;
}

.wm-chip-action__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-link-danger {
  margin-left: auto;
  font-size: 23rpx;
  color: #a1a698;
  padding: 8rpx 6rpx;
}

.wm-remind-bar {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #ecefe6;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-remind-bar__left,
.wm-remind-bar__right {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.wm-remind-bar__text {
  font-size: 23rpx;
  color: #74796b;
}

.wm-remind-bar__status {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.wm-entry-head {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  margin-bottom: 16rpx;
}

.wm-entry-head__copy {
  flex: 1;
}

.wm-dual-grid {
  display: flex;
  gap: 16rpx;
  margin-top: 8rpx;
}

.wm-dual-box {
  flex: 1;
  min-width: 0;
  padding: 20rpx 18rpx;
  border-radius: 20rpx;
  background: #f3f5ee;
  border: 1rpx solid #e3e7dc;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.wm-dual-box__title {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-dual-box__desc {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  line-height: 1.5;
  color: #74796b;
}

.wm-dual-box__cta {
  margin-top: 18rpx;
  padding: 10rpx 14rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  text-align: center;
}

.wm-dual-box__cta--oat {
  background: #fbf5e8;
  border: 1rpx solid #ead7b0;
}

.wm-dual-box__cta-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #ffffff;
}

.wm-dual-box__cta-text--oat {
  color: #a88342;
}

.wm-planner-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx 24rpx;
}

.wm-planner-entry__left {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.wm-planner-entry__copy {
  flex: 1;
  min-width: 0;
}

.wm-planner-entry__title {
  display: block;
  font-size: 29rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-planner-entry__desc {
  display: block;
  margin-top: 4rpx;
  font-size: 23rpx;
  color: #74796b;
}

.wm-editor-card {
  background: #fafcf8;
  border: 1rpx solid #c8dacd;
}

.wm-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.wm-editor-head__title-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.wm-editor-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-editor-cancel {
  font-size: 26rpx;
  color: #74796b;
  padding: 6rpx 12rpx;
}

.wm-editor-body {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  margin-bottom: 20rpx;
}

.wm-field__label {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #4f5448;
  margin-bottom: 8rpx;
}

.wm-picker-btn {
  background: #ffffff;
  border: 1rpx solid #dde2d5;
  border-radius: 16rpx;
  padding: 16rpx 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wm-picker-btn__val {
  font-size: 27rpx;
  color: #22241e;
}

.wm-weight-input-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.wm-input {
  flex: 1;
  background: #ffffff;
  border: 1rpx solid #dde2d5;
  border-radius: 16rpx;
  padding: 16rpx 20rpx;
  font-size: 28rpx;
  color: #22241e;
}

.weight-unit-toggle {
  display: flex;
  padding: 4rpx;
  background: #ecefe6;
  border-radius: 999rpx;
}

.wm-unit-option {
  padding: 10rpx 18rpx;
  font-size: 24rpx;
  color: #74796b;
  border-radius: 999rpx;
}

.wm-unit-option.active {
  background: #1e3a2f;
  color: #ffffff;
  font-weight: 600;
}

.wm-field__echo {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #74796b;
}

.wm-field__saved {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #2c6e49;
}

.wm-sync-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 14rpx 16rpx;
  border-radius: 16rpx;
  background: #f3f5ee;
}

.wm-sync-row__copy {
  flex: 1;
}

.wm-sync-row__title {
  display: block;
  font-size: 25rpx;
  font-weight: 600;
  color: #22241e;
}

.wm-sync-row__desc {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #74796b;
}

.wm-editor-delete-wrap {
  margin-top: 18rpx;
  text-align: center;
}

.wm-editor-delete {
  font-size: 24rpx;
  color: #a1a698;
  padding: 8rpx 16rpx;
}

.wm-chart-head,
.wm-history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.wm-chart-range,
.wm-history-count {
  font-size: 23rpx;
  color: #74796b;
}

.chart-container {
  width: 100%;
  min-height: 200px;
}

.wm-empty {
  padding: 44rpx 24rpx;
  text-align: center;
}

.wm-empty__title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: #74796b;
}

.wm-empty__desc {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #a1a698;
}

.wm-record-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx 4rpx;
  border-top: 1rpx solid #ecefe6;
}

.wm-record-row--first {
  border-top: none;
}

.wm-record-row__body {
  flex: 1;
  min-width: 0;
}

.wm-record-row__top {
  display: flex;
  align-items: baseline;
  gap: 10rpx;
  flex-wrap: wrap;
}

.wm-record-row__kg {
  font-size: 30rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-record-row__jin {
  font-size: 24rpx;
  color: #74796b;
}

.wm-delta-pill {
  font-size: 21rpx;
  font-weight: 600;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
}

.wm-delta-pill--good {
  color: #2c6e49;
  background: #eaf5ee;
}

.wm-delta-pill--warn {
  color: #b0651a;
  background: #fef5ea;
}

.wm-delta-pill--alert {
  color: #b94f3a;
  background: #fdeeea;
}

.wm-delta-pill--neutral {
  color: #74796b;
  background: #e9ece0;
}

.wm-record-row__meta {
  margin-top: 6rpx;
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
}

.wm-record-row__date,
.wm-record-row__note {
  font-size: 23rpx;
  color: #74796b;
}

.wm-sync-chip {
  font-size: 20rpx;
  color: #2c6e49;
  background: #eaf5ee;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
}

.wm-record-row__edit {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
  padding: 8rpx 12rpx;
}

.wm-history-toggle {
  margin-top: 8rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #ecefe6;
  text-align: center;
}

.wm-history-toggle__text {
  font-size: 25rpx;
  font-weight: 600;
  color: #1e3a2f;
}

/* 按钮体系 */
.wm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  border-radius: 999rpx;
  font-size: 27rpx;
  font-weight: 600;
  padding: 0 28rpx;
  height: 82rpx;
  line-height: 82rpx;
  border: none;
}

.wm-btn::after {
  border: none;
}

.wm-btn--sm {
  height: 64rpx;
  line-height: 64rpx;
  font-size: 24rpx;
  padding: 0 20rpx;
}

.wm-btn--pine {
  background: #1e3a2f;
  color: #ffffff;
}

.wm-btn--pine-soft {
  background: #eaf2ee;
  color: #1e3a2f;
}

.wm-btn--outline {
  background: #ffffff;
  color: #1e3a2f;
  border: 1rpx solid #cbd5cc;
}

.wm-btn--ghost {
  background: transparent;
  color: #74796b;
}

.wm-btn--disabled {
  opacity: 0.55;
}

.wm-btn__text-light {
  color: #ffffff;
  font-size: 27rpx;
  font-weight: 600;
}

.wm-btn__text-pine {
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 600;
}

/* 底部抽屉弹窗 */
.wm-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: rgba(20, 26, 22, 0.45);
  display: flex;
  align-items: flex-end;
}

.wm-modal {
  width: 100%;
  background: #ffffff;
  border-radius: 32rpx 32rpx 0 0;
  padding: 30rpx 28rpx calc(36rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  max-height: 82vh;
  overflow-y: auto;
}

.wm-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.wm-modal__title-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.wm-modal__title {
  font-size: 32rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-modal__close {
  font-size: 26rpx;
  color: #74796b;
  padding: 6rpx 12rpx;
}

.wm-modal__desc {
  display: block;
  font-size: 24rpx;
  line-height: 1.55;
  color: #74796b;
  margin-bottom: 20rpx;
}

.wm-explain-rows {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.wm-explain-row {
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #f3f5ee;
}

.wm-explain-row__label {
  display: block;
  font-size: 23rpx;
  color: #74796b;
}

.wm-explain-row__val {
  display: block;
  margin-top: 4rpx;
  font-size: 30rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-explain-row__val--pine {
  color: #1e3a2f;
}

.wm-explain-row__desc {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  line-height: 1.5;
  color: #4f5448;
}

.wm-tier-grid {
  display: flex;
  gap: 14rpx;
  margin-bottom: 20rpx;
}

.wm-tier-card {
  flex: 1;
  padding: 18rpx 12rpx;
  border-radius: 18rpx;
  background: #f3f5ee;
  border: 2rpx solid transparent;
  text-align: center;
}

.wm-tier-card.active {
  background: #eaf2ee;
  border-color: #1e3a2f;
}

.wm-tier-card.disabled {
  opacity: 0.45;
}

.wm-tier-card__name {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #22241e;
}

.wm-tier-card__kcal {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #74796b;
}

.wm-nudge-panel {
  padding: 20rpx;
  border-radius: 20rpx;
  background: #f3f5ee;
  margin-bottom: 22rpx;
}

.wm-nudge-panel__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.wm-nudge-panel__label {
  font-size: 25rpx;
  color: #4f5448;
}

.wm-nudge-panel__val {
  font-size: 34rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-nudge-btns {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.wm-nudge-btn {
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #ffffff;
  border: 1rpx solid #cbd5cc;
}

.wm-nudge-btn__text {
  font-size: 25rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-nudge-bar {
  flex: 1;
  height: 10rpx;
  border-radius: 999rpx;
  background: #dde2d5;
  overflow: hidden;
}

.wm-nudge-bar__fill {
  height: 100%;
  background: #1e3a2f;
}

.wm-nudge-panel__safe {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: #74796b;
}

.wm-remind-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  background: #f3f5ee;
  margin-bottom: 14rpx;
}

.wm-remind-row__label {
  font-size: 27rpx;
  font-weight: 600;
  color: #22241e;
}

.wm-picker-inline {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.wm-remind-channels {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-top: 20rpx;
}
</style>
