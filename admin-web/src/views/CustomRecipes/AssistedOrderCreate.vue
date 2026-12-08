<template>
  <div class="assisted-order-page">
    <div class="page-header">
      <div>
        <div class="breadcrumb">订单与售后 / 订单中心 / 代客下单</div>
        <h2>代客下单</h2>
        <p class="subtitle">
          左栏填单、右栏常驻狗狗档案与核对清单；份数每次需手动选定，未收款单无需提前选收款方式。
        </p>
      </div>
      <el-button @click="goBack">返回订单中心</el-button>
    </div>

    <el-alert
      v-if="!isAdmin"
      type="warning"
      :closable="false"
      show-icon
      title="代客下单需要管理员权限"
      description="当前账号可以查看页面，但不能创建顾客、狗狗、修改档案或提交订单。请联系管理员操作。"
      class="page-alert"
    />

    <div class="workbench-grid">
      <!-- ==================== 左侧主填单区 ==================== -->
      <div class="workbench-main">
        <!-- 第一步：顾客与狗狗 -->
        <el-card id="sec-identity" shadow="never" class="section-card">
          <template #header>
            <div class="section-header section-header--between">
              <div class="section-header__left">
                <span class="step-badge">1</span>
                <span class="section-title">顾客与狗狗</span>
                <span class="section-hint">选定狗狗后自动收起搜索区并加载健康档案</span>
              </div>
              <div v-if="selectedIdentity" class="section-header__actions">
                <el-button
                  v-if="form.dogId"
                  size="small"
                  plain
                  @click="searchOpen = !searchOpen"
                >
                  {{ searchOpen ? '收起搜索' : '更换顾客 / 狗狗' }}
                </el-button>
                <el-button size="small" link type="info" @click="resetSelection">
                  重新选择
                </el-button>
              </div>
            </div>
          </template>

          <!-- 精炼已选身份条 -->
          <div v-if="selectedIdentity" class="selected-identity">
            <div class="selected-identity__body">
              <div class="selected-identity__row">
                <span class="selected-identity__label">当前顾客</span>
                <span class="selected-identity__name">{{ selectedIdentity.customerName }}</span>
                <span class="selected-identity__phone">{{ selectedIdentity.customerPhone }}</span>
                <el-tag
                  v-if="selectedIdentity.isInternal"
                  size="small"
                  type="danger"
                  effect="dark"
                >
                  {{ INTERNAL_CUSTOMER_ACCOUNT_BADGE }}
                </el-tag>
                <el-tag
                  v-else-if="selectedCustomer?.source === 'GUEST'"
                  size="small"
                  type="warning"
                  effect="plain"
                >
                  代客客户
                </el-tag>
                <el-tag v-else size="small" type="success" effect="plain">真实顾客</el-tag>
              </div>
              <div class="selected-identity__row">
                <template v-if="selectedIdentity.dogId">
                  <span class="selected-identity__label">已选狗狗</span>
                  <span class="selected-identity__name">🐶 {{ selectedIdentity.dogName }}</span>
                  <span class="selected-identity__meta">
                    {{ selectedIdentity.dogBreedName }} · {{ selectedIdentity.dogAgeText }} ·
                    {{ selectedIdentity.dogWeightText }}
                  </span>
                </template>
                <span v-else class="selected-identity__empty">
                  还没有选择狗狗，请在下方选择或新建
                </span>
              </div>
              <div v-if="selectedIdentity.isInternal" class="selected-identity__warn">
                这是内部账号，不是真实顾客，仅用于测试。
              </div>
            </div>
            <div class="identity-actions">
              <el-button
                v-if="selectedIdentity.dogId"
                class="mobile-archive-btn"
                plain
                size="small"
                @click="openDogArchive"
              >
                查看档案
              </el-button>
              <span v-if="selectedIdentity.dogId" class="desktop-archive-tip">
                右侧已展开完整档案 →
              </span>
            </div>
          </div>

          <!-- 搜索区（未选定狗狗时默认展开，选定狗狗后自动收起；点「更换顾客 / 狗狗」可展开） -->
          <div v-show="isSearchAreaVisible" class="search-area">
            <div class="mode-toolbar">
              <el-radio-group v-model="customerMode" @change="handleCustomerModeChange">
                <el-radio-button value="EXISTING">已有账号顾客</el-radio-button>
                <el-radio-button value="GUEST">代客客户（无账号）</el-radio-button>
              </el-radio-group>
            </div>

            <template v-if="customerMode === 'EXISTING'">
              <div class="search-row">
                <el-input
                  v-model="existingKeyword"
                  clearable
                  placeholder="输入姓名、手机号或狗名（输入停顿半秒自动搜索）"
                  class="search-input"
                  @keyup.enter="searchExistingCustomers"
                />
                <el-button
                  type="primary"
                  :loading="existingSearching"
                  @click="searchExistingCustomers"
                >
                  搜索顾客
                </el-button>
                <el-checkbox
                  v-model="includeInternal"
                  :disabled="!isAdmin"
                  @change="handleIncludeInternalChange"
                >
                  包含内部账号（仅管理员）
                </el-checkbox>
              </div>

              <div
                v-if="existingSearched && !existingSearching && existingResults.length === 0"
                class="empty-hint"
              >
                没有匹配的顾客。可以切换到「代客客户（无账号）」新建档案。
              </div>

              <div v-if="existingResults.length > 0" class="result-list">
                <div
                  v-for="card in existingResults"
                  :key="card.customerId"
                  class="customer-option"
                  :class="{ 'customer-option--on': selectedCustomer?.id === card.customerId }"
                >
                  <div class="customer-main">
                    {{ card.name }}
                    <el-tag
                      size="small"
                      :type="card.isInternal ? 'danger' : 'success'"
                      effect="plain"
                    >
                      {{ card.isInternal ? INTERNAL_CUSTOMER_ACCOUNT_BADGE : '真实顾客' }}
                    </el-tag>
                  </div>
                  <div class="customer-meta">
                    手机号：{{ card.phone || '未填写' }} · {{ card.dogs.length }} 只狗
                  </div>
                  <div v-if="card.dogs.length > 0" class="result-dogs">
                    <div
                      v-for="dog in card.dogs"
                      :key="dog.id"
                      class="result-dog"
                      :class="{ 'result-dog--on': form.dogId === dog.id }"
                      @click="selectCustomerDog(card, dog)"
                    >
                      <span class="result-dog__name">🐶 {{ dog.name }}</span>
                      <span class="result-dog__meta">
                        {{ dog.breedName || '品种未填写' }} · {{ dog.ageText }} · {{ dog.weightText }}
                      </span>
                      <el-tag v-if="form.dogId === dog.id" size="small" type="primary">已选择</el-tag>
                    </div>
                  </div>
                  <div v-else class="empty-hint small">这位顾客还没有狗狗档案</div>
                </div>
              </div>
            </template>

            <template v-else>
              <div class="search-row">
                <el-input
                  v-model="guestKeyword"
                  clearable
                  placeholder="姓名 / 手机号 / 微信（停顿半秒自动搜索）"
                  class="search-input"
                  @keyup.enter="searchGuestCustomers"
                />
                <el-button
                  type="primary"
                  :loading="guestSearching"
                  @click="searchGuestCustomers"
                >
                  搜索代客客户
                </el-button>
                <el-button :disabled="!isAdmin" @click="openGuestDialog">新建代客客户</el-button>
              </div>

              <div v-if="guestResults.length > 0" class="result-list">
                <div
                  v-for="item in guestResults"
                  :key="item.id"
                  class="customer-option"
                  :class="{ 'customer-option--on': selectedCustomer?.id === item.id }"
                  @click="selectGuestCustomer(item)"
                >
                  <div class="customer-main">
                    {{ item.name || '未命名顾客' }}
                    <el-tag size="small" type="warning" effect="plain">代客客户</el-tag>
                  </div>
                  <div class="customer-meta">
                    手机号：{{ item.phone || '未填写' }} · {{ item.dogCount }} 只狗
                    <span v-if="item.wechat"> · 微信：{{ item.wechat }}</span>
                  </div>
                </div>
              </div>

              <template v-if="isGuestSelected">
                <div class="owner-banner">
                  <span>当前顾客：{{ ownerSummary }}</span>
                  <el-button
                    type="primary"
                    plain
                    :disabled="!isAdmin"
                    @click="openDogDialog"
                  >
                    新建狗狗档案
                  </el-button>
                </div>

                <div v-loading="dogsLoading" class="dog-area">
                  <el-alert
                    v-if="dogsError"
                    type="error"
                    :title="dogsError"
                    :closable="false"
                    show-icon
                    class="page-alert"
                  >
                    <template #default>
                      <el-button link type="primary" @click="loadDogs">重新加载</el-button>
                    </template>
                  </el-alert>
                  <div v-else-if="dogs.length > 0" class="dog-grid">
                    <div
                      v-for="dog in dogs"
                      :key="dog.id"
                      class="dog-card"
                      :class="{ 'dog-card--on': form.dogId === dog.id }"
                      @click="selectGuestDog(dog)"
                    >
                      <el-avatar :size="48" :src="dog.avatarUrl || undefined" class="dog-avatar">
                        🐶
                      </el-avatar>
                      <div class="dog-body">
                        <div class="dog-name">{{ dog.name }}</div>
                        <div class="dog-meta">
                          {{ dog.breedName || dog.customBreedName || '品种未填写' }} ·
                          {{ ageText(dog.birthday) }} ·
                          {{ weightText(dog.currentWeightKg) }}
                        </div>
                        <div class="dog-owner">主人：{{ ownerSummary }}</div>
                      </div>
                      <el-tag v-if="form.dogId === dog.id" size="small" type="primary">已选择</el-tag>
                    </div>
                  </div>
                  <el-empty
                    v-else
                    description="这位代客客户还没有狗狗，请先新建档案"
                  />
                </div>
              </template>
            </template>
          </div>
        </el-card>

        <!-- 第二步：定制需求 -->
        <el-card id="sec-intake" shadow="never" class="section-card">
          <template #header>
            <div class="section-header section-header--between">
              <div class="section-header__left">
                <span class="step-badge">2</span>
                <span class="section-title">定制需求</span>
                <span class="section-hint">核心项在前，背景项自动联动档案与上次记录</span>
              </div>
              <el-button
                v-if="form.dogId"
                link
                type="primary"
                @click="clearIntakePrefill"
              >
                清空重填
              </el-button>
            </div>
          </template>

          <!-- 未选狗温柔锁定，防止先填一半后选狗被清空 -->
          <div v-if="!form.dogId" class="intake-empty-guard">
            <div class="intake-empty-guard__title">请先在上方选定顾客和狗狗</div>
            <div class="intake-empty-guard__desc">
              选定狗狗后，系统会自动加载它的健康档案过敏信息与上一次定制答卷（份数仍需每次手动选定）。
            </div>
          </div>

          <template v-else>
            <el-alert
              v-if="intakePrefill"
              type="info"
              :closable="false"
              show-icon
              class="intake-prefill"
            >
              <template #title>
                <template v-if="intakePrefill.dateText">
                  已带入 {{ intakePrefill.dateText }} 那一单的定制答案
                </template>
                <template v-else>已带入上次那一单的定制答案</template>
                <span class="intake-prefill__order">（{{ intakePrefill.orderId }}）</span>
              </template>
              <div class="intake-prefill__body">
                <span>
                  份数每次需手动选定，未自动回填<span v-if="intakePrefill.proteinCleared">
                    （上次的自选主蛋白已同步清空，请选好份数后重新确认）</span>；
                  过敏、肠胃这类会变的信息，请跟顾客确认一下。
                </span>
              </div>
            </el-alert>

            <el-alert
              v-if="intakeOptionsError"
              type="error"
              :title="intakeOptionsError"
              :closable="false"
              show-icon
              class="page-alert"
            />

            <!-- 2A：本单核心定制（复购常改） -->
            <div class="intake-block intake-block--core">
              <div class="intake-block__title">本单核心定制（复购常改）</div>

              <div class="core-row">
                <!-- 份数（默认为空，点击选择） -->
                <div id="sec-quantity" class="core-field">
                  <label class="field-label">
                    <span class="required-star">*</span> 定制份数
                  </label>
                  <div class="pill-group">
                    <button
                      v-for="qty in maxQuantity"
                      :key="qty"
                      type="button"
                      class="pill-btn"
                      :class="{ 'pill-btn--active': form.recipeQuantity === qty }"
                      @click="selectQuantity(qty)"
                    >
                      {{ qty }} 份
                    </button>
                  </div>
                  <div class="field-sub-hint">
                    <span v-if="form.recipeQuantity === null" class="warn-text">
                      请先选择份数以获取系统报价
                    </span>
                    <span v-else>1–{{ maxQuantity }} 份，每份独立设计</span>
                    <span v-if="multiRecipeDisabled" class="warn-text">
                      · 多份购买暂未开放，只能下 1 份
                    </span>
                  </div>
                </div>

                <!-- 健康管理方向 -->
                <div id="sec-goal" class="core-field">
                  <label class="field-label">
                    <span class="required-star">*</span> 健康管理方向
                  </label>
                  <div class="pill-group">
                    <button
                      v-for="option in goalOptions"
                      :key="option.code"
                      type="button"
                      class="pill-btn"
                      :class="{ 'pill-btn--active': form.targetGoal === option.code }"
                      @click="form.targetGoal = option.code"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                </div>
              </div>

              <!-- 主蛋白 -->
              <div id="sec-protein" class="core-field">
                <div class="protein-head">
                  <label class="field-label">主蛋白</label>
                  <span class="field-sub-hint">
                    <template v-if="proteinMode === 'DIETITIAN'">
                      不指定主蛋白，交给营养师搭配
                    </template>
                    <template v-else-if="form.recipeQuantity === null">
                      请先选择份数，再选择对应数量的主蛋白
                    </template>
                    <template v-else-if="form.recipeQuantity === 1">
                      下 1 份时点新肉类可直接切换，无需先取消旧选项
                    </template>
                    <template v-else>
                      请选满 {{ form.recipeQuantity }} 种主蛋白（已选
                      {{ form.requestedProteinCodes.length }} 种）
                    </template>
                  </span>
                </div>

                <div class="protein-controls">
                  <el-radio-group v-model="proteinMode" size="small">
                    <el-radio-button value="DIETITIAN">营养师配</el-radio-button>
                    <el-radio-button value="SELF">自己选</el-radio-button>
                  </el-radio-group>

                  <div v-if="proteinMode === 'DIETITIAN'" class="field-sub-hint">
                    <template v-if="form.recipeQuantity === null">
                      由营养师结合狗狗档案与忌口搭配
                    </template>
                    <template v-else>
                      由营养师结合狗狗档案与忌口搭配 {{ form.recipeQuantity }} 种主蛋白
                    </template>
                  </div>

                  <div v-else class="pill-group">
                    <template v-if="form.recipeQuantity === null">
                      <span class="warn-text">请先在上方选择定制份数</span>
                    </template>
                    <template v-else>
                      <button
                        v-for="option in PROTEIN_OPTIONS"
                        :key="option.code"
                        type="button"
                        class="pill-btn"
                        :class="{
                          'pill-btn--active': form.requestedProteinCodes.includes(option.code),
                          'pill-btn--allergen': isProteinOptionAllergic(option.code),
                          'pill-btn--allergen-active':
                            form.requestedProteinCodes.includes(option.code) &&
                            isProteinOptionAllergic(option.code),
                        }"
                        @click="toggleProtein(option.code)"
                      >
                        <span>{{ option.label }}</span>
                        <span
                          v-if="isProteinOptionAllergic(option.code)"
                          class="allergen-chip"
                        >
                          · 过敏
                        </span>
                      </button>
                    </template>
                  </div>
                </div>

                <div
                  v-if="proteinMode === 'SELF' && conflictingProteinLabels.length > 0"
                  class="protein-allergy-alert"
                >
                  ⚠ 注意：你勾选的主蛋白（{{ conflictingProteinLabels.join('、') }}）命中了档案或本单填写的过敏食物，请再次和顾客确认！
                </div>
              </div>
            </div>

            <!-- 2B：健康与喂养背景 -->
            <div class="intake-block">
              <div class="intake-block__title">健康与喂养背景（自动联动档案与上次记录）</div>

              <!-- 食物过敏 -->
              <div id="sec-allergy" class="allergy-panel">
                <div class="allergy-panel__head">
                  <div class="allergy-panel__title-wrap">
                    <label class="field-label">
                      <span class="required-star">*</span> 食物过敏
                    </label>
                    <el-tag
                      size="small"
                      :type="allergySourceBadge.type"
                      effect="plain"
                    >
                      {{ allergySourceBadge.text }}
                    </el-tag>
                  </div>
                  <el-radio-group v-model="form.allergyStatus">
                    <el-radio value="HAS_ALLERGY">有过敏</el-radio>
                    <el-radio value="NO_ALLERGY">没有过敏</el-radio>
                  </el-radio-group>
                </div>

                <div v-if="form.allergyStatus === 'HAS_ALLERGY'" class="allergy-panel__input">
                  <el-input
                    v-model="form.allergyText"
                    type="textarea"
                    :rows="2"
                    maxlength="1000"
                    show-word-limit
                    placeholder="例如：鸡肉、牛肉、鸡蛋；多个用顿号分开（确认收款后会自动同步进狗狗档案）"
                  />
                  <div class="field-sub-hint">
                    无变化可直接跳过；若顾客本次有新增过敏食物，直接补在框里，确认收款后会自动写回狗狗过敏档案。
                  </div>
                </div>

                <!-- 档案无过敏但最近就诊医嘱写了忌口时的快捷提示 -->
                <div v-if="visibleMedicalAvoidHint" class="medical-avoid-hint">
                  <div class="medical-avoid-hint__text">
                    <strong>就诊医嘱提醒（{{ visibleMedicalAvoidHint.date || '最近就诊' }}）：</strong>
                    <span>{{ visibleMedicalAvoidHint.treatment }}</span>
                    <span class="medical-avoid-hint__sub">（做食谱时系统也会自动带入）</span>
                  </div>
                  <el-button
                    link
                    type="primary"
                    size="small"
                    @click="applyMedicalAvoidHint"
                  >
                    一键填入过敏食物
                  </el-button>
                </div>
              </div>

              <div class="background-row">
                <div id="sec-current-food" class="core-field">
                  <label class="field-label">
                    <span class="required-star">*</span> 现在主要喂什么
                  </label>
                  <el-select
                    v-model="form.currentFoodMain"
                    clearable
                    placeholder="请选择"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="option in currentFoodOptions"
                      :key="option.code"
                      :label="option.label"
                      :value="option.code"
                    />
                  </el-select>
                  <el-input
                    v-if="form.currentFoodMain === 'OTHER'"
                    v-model="form.currentFoodOther"
                    maxlength="120"
                    placeholder="请补充现在主要喂的是什么"
                    class="other-input"
                  />
                </div>

                <div id="sec-reasons" class="core-field">
                  <label class="field-label">
                    <span class="required-star">*</span> 定制原因
                  </label>
                  <el-checkbox-group v-model="form.changeReasons">
                    <el-checkbox
                      v-for="option in changeReasonOptions"
                      :key="option.code"
                      :value="option.code"
                    >
                      {{ option.label }}
                    </el-checkbox>
                  </el-checkbox-group>
                </div>
              </div>

              <div class="core-field">
                <label class="field-label">最近肠胃情况</label>
                <el-checkbox-group v-model="form.stomachConditions">
                  <el-checkbox
                    v-for="option in stomachOptions"
                    :key="option.code"
                    :value="option.code"
                  >
                    {{ option.label }}
                  </el-checkbox>
                </el-checkbox-group>
              </div>

              <div class="core-field">
                <label class="field-label">备注（给营养师的补充说明）</label>
                <el-input
                  v-model="form.additionalNotes"
                  type="textarea"
                  :rows="2"
                  maxlength="500"
                  show-word-limit
                  placeholder="例如：换粮、用药、不爱嚼硬的"
                />
              </div>
            </div>
          </template>
        </el-card>

        <!-- 第三步：报价与收款登记 -->
        <el-card id="sec-payment" shadow="never" class="section-card">
          <template #header>
            <div class="section-header">
              <span class="step-badge">3</span>
              <span class="section-title">报价与收款登记</span>
              <span class="section-hint">应付金额只从服务端读取；线下收款只登记，不发起线上支付</span>
            </div>
          </template>

          <div v-loading="quoteLoading" class="quote-area">
            <div v-if="form.recipeQuantity === null" class="empty-hint">
              请先在上方第 2 步选择定制份数，系统将自动计算权威报价。
            </div>
            <el-alert
              v-else-if="quoteError"
              type="error"
              :title="quoteError"
              :closable="false"
              show-icon
            >
              <template #default>
                <el-button link type="primary" @click="refreshQuote">重新获取报价</el-button>
              </template>
            </el-alert>
            <el-descriptions v-else-if="quote" :column="3" border>
              <el-descriptions-item label="原价">
                ¥{{ formatMoney(quote.originalAmount) }}
              </el-descriptions-item>
              <el-descriptions-item label="优惠">
                {{ formatDiscountRate(quote.discountRate) }}
                <span class="muted">（-¥{{ formatMoney(quote.discountAmount) }}）</span>
              </el-descriptions-item>
              <el-descriptions-item label="系统应付">
                <span class="payable">¥{{ formatMoney(quote.payableAmount) }}</span>
              </el-descriptions-item>
            </el-descriptions>
            <div v-else class="empty-hint">正在获取服务端报价…</div>

            <div v-if="isGiftOrder && quote" class="gift-badge-line">
              <el-tag type="success" effect="plain">
                本单赠送{{ form.payment.giftReason ? ` · ${giftReasonLabel}` : '' }}
              </el-tag>
              <span class="muted">实收 ¥0.00（系统报价仅作记录）</span>
            </div>
          </div>

          <el-divider />

          <div class="payment-grid">
            <div class="core-field">
              <label class="field-label">
                <span class="required-star">*</span> 结算方式
              </label>
              <el-radio-group
                v-model="form.payment.isGift"
                @change="onSettlementChange"
              >
                <el-radio :value="false">正常收款</el-radio>
                <el-radio :value="true">赠送（0 元）</el-radio>
              </el-radio-group>
              <div class="field-sub-hint">
                赠送单记 0 元成交，照常占名额、设计、交付、写档案
              </div>
            </div>

            <div v-if="!form.payment.isGift" class="core-field">
              <label class="field-label">
                <span class="required-star">*</span> 收款状态
              </label>
              <el-radio-group
                v-model="form.payment.collected"
                @change="onCollectedChange"
              >
                <el-radio :value="true">已收款</el-radio>
                <el-radio :value="false">未收款（待付款）</el-radio>
              </el-radio-group>
              <div class="field-sub-hint">
                未收款时订单进入待付款，收到钱再到订单中心确认收款
              </div>
            </div>
          </div>

          <!-- 正常收款 & 已收款：展示收款方式、实收金额、流水号、差异原因 -->
          <template v-if="!form.payment.isGift && form.payment.collected">
            <div class="paid-details-grid">
              <div class="core-field">
                <label class="field-label">
                  <span class="required-star">*</span> 收款方式
                </label>
                <el-select v-model="form.payment.channel" style="width: 100%">
                  <el-option
                    v-for="channel in ASSISTED_PAYMENT_CHANNELS"
                    :key="channel.value"
                    :label="channel.label"
                    :value="channel.value"
                  />
                </el-select>
              </div>

              <div class="core-field">
                <label class="field-label">
                  <span class="required-star">*</span> 实收金额（元）
                </label>
                <el-input-number
                  v-model="form.payment.amount"
                  :min="0"
                  :precision="2"
                  :step="1"
                  style="width: 100%"
                  @change="onActualAmountChange"
                />
              </div>

              <div class="core-field">
                <label class="field-label">流水号 / 备注（选填）</label>
                <el-input
                  v-model="form.payment.externalRef"
                  maxlength="100"
                  placeholder="例如：微信/支付宝转账单号"
                />
              </div>
            </div>

            <div v-if="needsOverrideReason" class="override-wrap">
              <label class="field-label field-label--warn">
                <span class="required-star">*</span> 实收与系统应付不一致，请填写差异原因
              </label>
              <el-input
                v-model="form.payment.overrideReason"
                type="textarea"
                :rows="2"
                maxlength="200"
                show-word-limit
                placeholder="例如：老客户抹零优惠"
              />
              <div class="field-warn">
                实收 ¥{{ formatMoney(form.payment.amount) }}，系统应付
                ¥{{ formatMoney(quote?.payableAmount) }}，请填写差异原因。
              </div>
            </div>
          </template>

          <!-- 正常收款 & 未收款：隐藏多余项，只给精简提示 -->
          <div
            v-else-if="!form.payment.isGift && !form.payment.collected"
            class="unpaid-notice"
          >
            <template v-if="quote">
              本单将按系统应付
              <strong>¥{{ formatMoney(quote.payableAmount) }}</strong>
              创建为「待付款」订单；等顾客实际付款后，再到订单中心点「确认收款」时选择收款方式与实收金额即可，这里无需提前填写。
            </template>
            <template v-else>
              本单将创建为「待付款」订单；请先选定定制份数以获取系统应付金额，收款方式与实收金额留待顾客实际付款时再确认。
            </template>
          </div>

          <!-- 赠送单细节 -->
          <div v-else class="gift-details-grid">
            <div class="core-field">
              <label class="field-label">
                <span class="required-star">*</span> 赠送原因
              </label>
              <el-select
                v-model="form.payment.giftReason"
                placeholder="请选择赠送原因"
                style="width: 100%"
              >
                <el-option
                  v-for="option in ASSISTED_GIFT_REASON_OPTIONS"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </div>

            <div class="core-field">
              <label class="field-label">
                <span v-if="form.payment.giftReason === 'OTHER'" class="required-star">*</span>
                补充说明
              </label>
              <el-input
                v-model="form.payment.giftNote"
                maxlength="200"
                placeholder="例如：第三次复购，送一份新口味"
              />
              <div v-if="form.payment.giftReason === 'OTHER'" class="field-warn">
                赠送原因选「其他」时，请写一句说明。
              </div>
            </div>
          </div>
        </el-card>
      </div>

      <!-- ==================== 右侧常驻看板（档案 + 核对与提交） ==================== -->
      <aside class="workbench-aside">
        <DogArchivePanel
          :dog-id="form.dogId"
          :dog-name="selectedIdentity?.dogName || ''"
          :overview="archiveOverview"
          :loading="archiveLoading"
          :load-error="archiveLoadError"
          :can-edit="isAdmin"
          @reload="reloadCurrentArchive"
          @allergy-saved="handleArchiveAllergySaved"
        />

        <!-- 本单核对与提交卡 -->
        <section id="sec-summary" class="summary-card">
          <div class="summary-card__header">
            <span class="summary-card__title">本单核对与提交</span>
            <el-tag
              size="small"
              :type="missingChecklist.length === 0 ? 'success' : 'danger'"
              effect="plain"
            >
              {{ missingChecklist.length === 0 ? '可提交' : `还差 ${missingChecklist.length} 项` }}
            </el-tag>
          </div>

          <div class="summary-card__body">
            <div class="summary-rows">
              <div class="summary-row">
                <span class="summary-row__label">定制对象</span>
                <span class="summary-row__val">{{ summaryDogText }}</span>
              </div>
              <div class="summary-row">
                <span class="summary-row__label">定制份数</span>
                <span class="summary-row__val">{{ summaryQtyText }}</span>
              </div>
              <div class="summary-row">
                <span class="summary-row__label">系统原价</span>
                <span class="summary-row__val">
                  {{ quote ? `¥${formatMoney(quote.originalAmount)}` : '—' }}
                </span>
              </div>
              <div class="summary-row">
                <span class="summary-row__label">多份优惠</span>
                <span class="summary-row__val summary-row__val--muted">
                  {{
                    quote
                      ? `${formatDiscountRate(quote.discountRate)}（-¥${formatMoney(quote.discountAmount)}）`
                      : '—'
                  }}
                </span>
              </div>

              <div class="summary-total">
                <span class="summary-total__label">{{ summaryPayLabel }}</span>
                <span
                  class="summary-total__value"
                  :class="summaryPayValueClass"
                >
                  {{ summaryPayValueText }}
                </span>
              </div>
              <div class="summary-total__sub">{{ summaryPaySubText }}</div>
            </div>

            <!-- 实时缺项提醒（点击平滑定位并高亮对应区块） -->
            <div v-if="missingChecklist.length > 0" class="missing-checklist">
              <div class="missing-checklist__title">
                还差以下必填项（点哪条跳到哪条）：
              </div>
              <div class="missing-checklist__items">
                <button
                  v-for="item in missingChecklist"
                  :key="item.field"
                  type="button"
                  class="missing-chip"
                  @click="scrollToSection(item.sectionId)"
                >
                  {{ item.label }} →
                </button>
              </div>
            </div>

            <el-alert
              v-if="submitError"
              type="error"
              :title="submitError"
              :closable="false"
              show-icon
              class="submit-error"
            />

            <div class="summary-actions">
              <el-button
                type="primary"
                size="large"
                class="submit-btn"
                :loading="submitting"
                :disabled="!canSubmit"
                @click="submitOrder"
              >
                提交代客订单
              </el-button>
              <el-button class="cancel-btn" @click="goBack">取消并返回</el-button>
            </div>
          </div>
        </section>
      </aside>
    </div>

    <!-- 窄屏兜底抽屉（复用 DogArchivePanel） -->
    <DogArchiveDrawer
      v-model="archiveVisible"
      :dog-id="archiveDogId"
      :dog-name="archiveDogName"
      :can-edit="isAdmin"
      @allergy-saved="handleArchiveAllergySaved"
    />

    <!-- 新建代客客户 -->
    <el-dialog v-model="guestDialogVisible" title="新建代客客户" width="480px">
      <el-form ref="guestFormRef" :model="guestForm" :rules="guestRules" label-width="90px">
        <el-form-item label="姓名" prop="name">
          <el-input v-model="guestForm.name" maxlength="50" placeholder="顾客怎么称呼" />
        </el-form-item>
        <el-form-item label="手机号" prop="phone">
          <el-input v-model="guestForm.phone" maxlength="20" placeholder="选填，用于区分同名顾客" />
        </el-form-item>
        <el-form-item label="微信" prop="wechat">
          <el-input v-model="guestForm.wechat" maxlength="100" placeholder="选填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="guestDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="guestSaving" @click="submitGuestCustomer">
          创建并选中
        </el-button>
      </template>
    </el-dialog>

    <!-- 给代客客户新建狗狗（含过敏食物） -->
    <el-dialog v-model="dogDialogVisible" title="新建狗狗档案" width="720px">
      <el-form ref="dogFormRef" :model="dogForm" :rules="dogRules" label-width="110px">
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="名字" prop="name">
              <el-input v-model="dogForm.name" maxlength="30" placeholder="狗狗名字" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="品种" prop="breedId">
              <el-select v-model="dogForm.breedId" filterable placeholder="请选择" style="width: 100%">
                <el-option
                  v-for="breed in breeds"
                  :key="breed.id"
                  :label="breed.name"
                  :value="breed.id"
                />
                <el-option label="混血 / 不确定" :value="MIXED_BREED_VIRTUAL_ID" />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item v-if="dogForm.breedId === MIXED_BREED_VIRTUAL_ID" label="自定义品种">
          <el-input v-model="dogForm.customBreedName" maxlength="50" placeholder="例如：田园犬" />
        </el-form-item>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="生日" prop="birthday">
              <el-date-picker
                v-model="dogForm.birthday"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="选择日期"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="性别" prop="gender">
              <el-radio-group v-model="dogForm.gender">
                <el-radio :value="DogGender.MALE">公</el-radio>
                <el-radio :value="DogGender.FEMALE">母</el-radio>
              </el-radio-group>
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="体重(kg)" prop="currentWeightKg">
              <el-input-number
                v-model="dogForm.currentWeightKg"
                :min="0.1"
                :max="130"
                :precision="1"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="体况评分" prop="bcsScore">
              <el-select v-model="dogForm.bcsScore" style="width: 100%">
                <el-option v-for="score in 9" :key="score" :label="String(score)" :value="score" />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="活动量" prop="activityLevel">
              <el-select v-model="dogForm.activityLevel" style="width: 100%">
                <el-option
                  v-for="(label, value) in ActivityLevelLabels"
                  :key="value"
                  :label="label"
                  :value="value"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="生命阶段" prop="lifeStageOverride">
              <el-select v-model="dogForm.lifeStageOverride" style="width: 100%">
                <el-option
                  v-for="(label, value) in LifeStageLabels"
                  :key="value"
                  :label="label"
                  :value="value"
                />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="体型分类">
              <el-select
                v-model="dogForm.sizeClassOverride"
                clearable
                placeholder="系统自动匹配"
                style="width: 100%"
              >
                <el-option
                  v-for="(label, value) in DogSizeLabels"
                  :key="value"
                  :label="label"
                  :value="value"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="每日餐数">
              <el-input-number v-model="dogForm.mealsPerDay" :min="1" :max="6" :precision="0" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="是否绝育">
              <el-switch v-model="dogForm.isNeutered" />
            </el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="过敏食物">
          <el-input
            v-model="dogForm.allergyFoods"
            type="textarea"
            :rows="2"
            maxlength="500"
            placeholder="选填，例如：鸡肉、牛肉（多个用顿号分开）"
          />
        </el-form-item>
        <el-form-item label="既往病史">
          <el-input v-model="dogForm.medicalHistory" type="textarea" :rows="2" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dogDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="dogSaving" @click="submitGuestDog">
          创建狗狗
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { FormInstance, FormRules } from 'element-plus'
import { customRecipeApi } from '@/api/customRecipe'
import type {
  AssistedPaymentChannel,
  CustomRecipeIntakeOptionSets,
  CustomRecipeQuote,
  GuestCustomerSearchItem,
} from '@/api/customRecipe'
import { dogApi } from '@/api/dogs'
import DogArchiveDrawer from './DogArchiveDrawer.vue'
import DogArchivePanel from './DogArchivePanel.vue'
import {
  ActivityLevel,
  ActivityLevelLabels,
  DogGender,
  DogSizeCategory,
  DogSizeLabels,
  LifeStageLabels,
  LifeStageOverride,
  MIXED_BREED_VIRTUAL_ID,
} from '@/types/dog'
import type { DogBreed, DogProfile } from '@/types/dog'
import { ADMIN_ONLY_TIP, useIsAdmin } from '@/composables/useAdminRole'
import { getApiErrorMessage, toastApiError } from '@/utils/apiError'
import { INTERNAL_CUSTOMER_ACCOUNT_BADGE } from '@/utils/customerRole'
import { parseAllergyText } from '@/utils/customRecipe'
import {
  ASSISTED_GIFT_REASON_OPTIONS,
  ASSISTED_PAYMENT_CHANNELS,
  ASSISTED_TARGET_GOAL_CODES,
  PROTEIN_OPTIONS,
  buildAssistedOrderPayload,
  buildCustomerDogCards,
  buildSelectedIdentity,
  collectAssistedOrderChecklist,
  collectAssistedOrderIssues,
  describeCustomer,
  extractArchiveAllergies,
  extractLatestMedicalAvoidHint,
  findConflictingProteinCodes,
  formatDiscountRate,
  formatDogAge,
  formatDogWeight,
  formatIntakeOrderDate,
  formatMoney,
  getGiftReasonLabel,
  getPaymentValidationError,
  isProteinAllergic,
  mergeAllergyPrefill,
  normalizeLastIntake,
  requiresInternalConfirmation,
  shouldSyncActualAmount,
} from '@/utils/assistedOrder'
import type {
  AllergyPrefillSource,
  AssistedCustomerDogCard,
  AssistedDogSummary,
  AssistedIntakeDraft,
  AssistedOrderFormState,
  ProteinChoiceMode,
} from '@/utils/assistedOrder'

type CustomerMode = 'EXISTING' | 'GUEST'
type CustomerSource = 'EXISTING' | 'GUEST'
type UiAllergySource = AllergyPrefillSource | 'MEDICAL_HINT'

interface SelectedCustomer {
  id: string
  name: string
  phone: string | null
  source: CustomerSource
  role: string
  isInternal: boolean
  dogCount: number
}

const route = useRoute()
const router = useRouter()
const isAdmin = useIsAdmin()

const customerMode = ref<CustomerMode>('EXISTING')
const searchOpen = ref(true)
const existingKeyword = ref('')
const guestKeyword = ref('')
const existingResults = ref<AssistedCustomerDogCard[]>([])
const guestResults = ref<GuestCustomerSearchItem[]>([])
const existingSearching = ref(false)
const existingSearched = ref(false)
const guestSearching = ref(false)
const includeInternal = ref(false)
const selectedCustomer = ref<SelectedCustomer | null>(null)
const selectedDog = ref<AssistedDogSummary | null>(null)

const dogs = ref<DogProfile[]>([])
const dogsLoading = ref(false)
const dogsError = ref('')
const breeds = ref<DogBreed[]>([])

const isGuestSelected = computed(() => selectedCustomer.value?.source === 'GUEST')
const ownerSummary = computed(() =>
  describeCustomer(selectedCustomer.value?.name, selectedCustomer.value?.phone),
)
const selectedIdentity = computed(() =>
  selectedCustomer.value
    ? buildSelectedIdentity(selectedCustomer.value, selectedDog.value)
    : null,
)
const isSearchAreaVisible = computed(() => !form.dogId || searchOpen.value)

const configLoaded = ref(false)
const config = reactive({
  multiRecipeEnabled: true,
  maxRecipeQuantity: 5,
})

const maxQuantity = computed(() => {
  if (!configLoaded.value) return 5
  const configured = Number(config.maxRecipeQuantity)
  const cap =
    Number.isInteger(configured) && configured >= 1 && configured <= 5
      ? configured
      : 5
  return config.multiRecipeEnabled ? cap : 1
})
const multiRecipeDisabled = computed(
  () => configLoaded.value && !config.multiRecipeEnabled,
)

const form = reactive<AssistedOrderFormState>({
  customerId: '',
  dogId: '',
  targetGoal: '',
  // 老板明确要求：定制食谱份数默认必须为空（null），不自动填 1 份
  recipeQuantity: null,
  requestedProteinCodes: [],
  allergyStatus: '',
  allergyText: '',
  currentFoodMain: '',
  currentFoodOther: '',
  changeReasons: [],
  stomachConditions: [],
  additionalNotes: '',
  payment: {
    collected: true,
    isGift: false,
    giftReason: '',
    giftNote: '',
    channel: 'OFFLINE_WECHAT' as AssistedPaymentChannel,
    amount: null,
    externalRef: '',
    overrideReason: '',
  },
})

const proteinMode = ref<ProteinChoiceMode>('DIETITIAN')

const intakePrefill = ref<{
  orderId: string
  dateText: string
  adjusted: boolean
  proteinCleared: boolean
} | null>(null)

/** 统一请求序号：防止切狗时旧请求（lastIntake / healthOverview）覆盖新狗 */
let intakeRequestSeq = 0
const intakeLoadedForDog = ref('')
let intakeLoadingForDog = ''

/** 右侧常驻狗狗档案状态 */
const archiveOverview = ref<any>(null)
const archiveLoading = ref(false)
const archiveLoadError = ref('')
const allergySource = ref<UiAllergySource>('NONE')

const archiveAllergies = computed(() =>
  extractArchiveAllergies(archiveOverview.value),
)

const activeAllergyTerms = computed(() => {
  const formTerms =
    form.allergyStatus === 'HAS_ALLERGY'
      ? parseAllergyText(form.allergyText)
      : []
  return Array.from(new Set([...archiveAllergies.value, ...formTerms]))
})

const conflictingProteinLabels = computed(() =>
  findConflictingProteinCodes(
    form.requestedProteinCodes,
    activeAllergyTerms.value,
  )
    .map(
      (code) =>
        PROTEIN_OPTIONS.find((option) => option.code === code)?.label || code,
    ),
)

const visibleMedicalAvoidHint = computed(() => {
  if (archiveAllergies.value.length > 0) return null
  return extractLatestMedicalAvoidHint(archiveOverview.value)
})

const allergySourceBadge = computed<{
  text: string
  type: 'primary' | 'success' | 'info' | 'warning'
}>(() => {
  switch (allergySource.value) {
    case 'ARCHIVE':
      return { text: '已从狗狗档案带出', type: 'primary' }
    case 'ARCHIVE_AND_LAST_ORDER':
      return { text: '已合并档案与上次订单', type: 'primary' }
    case 'MEDICAL_HINT':
      return { text: '已从就诊医嘱填入', type: 'warning' }
    case 'LAST_ORDER':
      return { text: '已沿用上次定制单', type: 'info' }
    default:
      return { text: '档案暂无过敏记录', type: 'info' }
  }
})

/** 窄屏兜底抽屉 */
const archiveVisible = ref(false)
const archiveDogId = ref('')
const archiveDogName = ref('')

const intakeOptionSets = ref<CustomRecipeIntakeOptionSets>({})
const intakeOptionsError = ref('')

const goalOptions = computed(() =>
  (intakeOptionSets.value.custom_recipe_goal ?? []).filter((option) =>
    (ASSISTED_TARGET_GOAL_CODES as readonly string[]).includes(option.code),
  ),
)
const currentFoodOptions = computed(
  () => intakeOptionSets.value.custom_recipe_current_food ?? [],
)
const changeReasonOptions = computed(
  () => intakeOptionSets.value.custom_recipe_change_reason ?? [],
)
const stomachOptions = computed(
  () => intakeOptionSets.value.custom_recipe_stomach ?? [],
)

const quote = ref<CustomRecipeQuote | null>(null)
const quoteLoading = ref(false)
const quoteError = ref('')
const actualAmountTouched = ref(false)
let quoteRequestSeq = 0

const amountDifference = computed(() => {
  const payable = quote.value?.payableAmount
  const amount = Number(form.payment.amount)
  if (
    payable === null ||
    payable === undefined ||
    form.payment.amount === null ||
    !Number.isFinite(amount)
  ) {
    return null
  }
  return Math.round((amount - payable) * 100) / 100
})
const isGiftOrder = computed(() => form.payment.isGift === true)
const giftReasonLabel = computed(() =>
  getGiftReasonLabel(form.payment.giftReason),
)
const needsOverrideReason = computed(
  () =>
    !isGiftOrder.value &&
    form.payment.collected &&
    amountDifference.value !== null &&
    amountDifference.value !== 0,
)
const paymentValidationError = computed(() =>
  getPaymentValidationError({
    collected: form.payment.collected,
    amount: form.payment.amount,
    payableAmount: quote.value?.payableAmount ?? null,
    overrideReason: form.payment.overrideReason,
    isGift: isGiftOrder.value,
    giftReason: form.payment.giftReason,
    giftNote: form.payment.giftNote,
  }),
)

const missingChecklist = computed(() =>
  collectAssistedOrderChecklist(form, {
    maxQuantity: maxQuantity.value,
    proteinMode: proteinMode.value,
    quotePayable: quote.value?.payableAmount ?? null,
  }),
)

const submitting = ref(false)
const submitError = ref('')
const canSubmit = computed(
  () =>
    isAdmin.value &&
    !submitting.value &&
    !quoteLoading.value &&
    quote.value !== null &&
    missingChecklist.value.length === 0,
)

// ===== 右侧核对摘要展示文案 =====

const summaryDogText = computed(() => {
  if (!selectedIdentity.value) return '尚未选择'
  const dogName = selectedIdentity.value.dogName || '待选狗狗'
  return `${dogName}（${selectedIdentity.value.customerName}）`
})

const summaryQtyText = computed(() => {
  if (form.recipeQuantity === null) return '待选择份数'
  const proteinText =
    proteinMode.value === 'SELF'
      ? form.requestedProteinCodes
          .map(
            (code) =>
              PROTEIN_OPTIONS.find((item) => item.code === code)?.label || code,
          )
          .join('、') || '待选主蛋白'
      : '营养师配'
  return `${form.recipeQuantity} 份（${proteinText}）`
})

const summaryChannelLabel = computed(
  () =>
    ASSISTED_PAYMENT_CHANNELS.find(
      (item) => item.value === form.payment.channel,
    )?.label || '线下收款',
)

const summaryPayLabel = computed(() => {
  if (isGiftOrder.value) return '本单金额（赠送）'
  if (!form.payment.collected) return '待收应付'
  return '本单实收'
})

const summaryPayValueText = computed(() => {
  if (isGiftOrder.value) return '¥0.00'
  if (!form.payment.collected) {
    return quote.value ? `¥${formatMoney(quote.value.payableAmount)}` : '待选份数'
  }
  if (form.payment.amount === null) return '—'
  return `¥${formatMoney(form.payment.amount)}`
})

const summaryPayValueClass = computed(() => {
  if (isGiftOrder.value) return 'summary-total__value--gift'
  if (!form.payment.collected) return 'summary-total__value--pending'
  return 'summary-total__value--paid'
})

const summaryPaySubText = computed(() => {
  if (isGiftOrder.value) return '赠送单 · 系统报价仅作记录'
  if (!form.payment.collected) return '未收款 · 提交后进入待付款'
  return `已收款 · ${summaryChannelLabel.value}`
})

// ===== 顾客与狗狗搜索（含 450ms 防抖） =====

let existingSearchTimer: ReturnType<typeof setTimeout> | null = null
let guestSearchTimer: ReturnType<typeof setTimeout> | null = null
let existingSearchSeq = 0
let guestSearchSeq = 0

async function runExistingSearch(keyword: string) {
  const seq = ++existingSearchSeq
  existingSearching.value = true
  try {
    const result = await customRecipeApi.searchAssistedCustomerDogs(
      keyword,
      includeInternal.value,
    )
    if (seq !== existingSearchSeq) return
    existingResults.value = buildCustomerDogCards(result?.items ?? [])
    existingSearched.value = true
  } catch (error) {
    if (seq !== existingSearchSeq) return
    existingResults.value = []
    existingSearched.value = true
    toastApiError(error, '搜索顾客失败', (message) => ElMessage.error(message))
  } finally {
    if (seq === existingSearchSeq) {
      existingSearching.value = false
    }
  }
}

async function searchExistingCustomers() {
  if (existingSearchTimer) {
    clearTimeout(existingSearchTimer)
    existingSearchTimer = null
  }
  const keyword = existingKeyword.value.trim()
  if (!keyword) {
    existingResults.value = []
    existingSearched.value = false
    ElMessage.warning('请输入姓名、手机号或狗名后再搜索')
    return
  }
  await runExistingSearch(keyword)
}

watch(existingKeyword, (raw) => {
  if (existingSearchTimer) {
    clearTimeout(existingSearchTimer)
    existingSearchTimer = null
  }
  const keyword = raw.trim()
  if (!keyword) {
    existingSearchSeq += 1
    existingResults.value = []
    existingSearched.value = false
    existingSearching.value = false
    return
  }
  existingSearchTimer = setTimeout(() => {
    void runExistingSearch(keyword)
  }, 450)
})

function handleIncludeInternalChange() {
  if (existingKeyword.value.trim()) {
    void searchExistingCustomers()
  }
}

async function searchGuestCustomers() {
  if (guestSearchTimer) {
    clearTimeout(guestSearchTimer)
    guestSearchTimer = null
  }
  const seq = ++guestSearchSeq
  guestSearching.value = true
  try {
    const result = await customRecipeApi.searchGuestCustomers(
      guestKeyword.value.trim() || undefined,
    )
    if (seq !== guestSearchSeq) return
    guestResults.value = result?.items ?? []
  } catch (error) {
    if (seq !== guestSearchSeq) return
    guestResults.value = []
    toastApiError(error, '搜索代客客户失败', (message) => ElMessage.error(message))
  } finally {
    if (seq === guestSearchSeq) {
      guestSearching.value = false
    }
  }
}

watch(guestKeyword, (raw) => {
  if (customerMode.value !== 'GUEST') return
  if (guestSearchTimer) {
    clearTimeout(guestSearchTimer)
    guestSearchTimer = null
  }
  if (!raw.trim()) {
    guestResults.value = []
    return
  }
  guestSearchTimer = setTimeout(() => {
    void searchGuestCustomers()
  }, 450)
})

onBeforeUnmount(() => {
  if (existingSearchTimer) clearTimeout(existingSearchTimer)
  if (guestSearchTimer) clearTimeout(guestSearchTimer)
})

async function selectCustomerDog(
  card: AssistedCustomerDogCard,
  dog: AssistedDogSummary,
) {
  if (requiresInternalConfirmation(card)) {
    try {
      await ElMessageBox.confirm(
        '这是内部账号，不是真实顾客，仅用于测试？',
        '内部账号确认',
        {
          confirmButtonText: '继续（仅用于测试）',
          cancelButtonText: '取消',
          type: 'warning',
        },
      )
    } catch {
      return
    }
  }

  selectedCustomer.value = {
    id: card.customerId,
    name: card.name,
    phone: card.phone,
    source: 'EXISTING',
    role: card.role,
    isInternal: card.isInternal,
    dogCount: card.dogs.length,
  }
  selectedDog.value = { ...dog }
  form.customerId = card.customerId
  const changed = form.dogId !== dog.id
  form.dogId = dog.id
  searchOpen.value = false
  handleDogSelected(dog.id, changed)
}

function selectGuestCustomer(item: GuestCustomerSearchItem) {
  selectedCustomer.value = {
    id: item.id,
    name: item.name || '未命名顾客',
    phone: item.phone || null,
    source: 'GUEST',
    role: 'CUSTOMER',
    isInternal: false,
    dogCount: Number(item.dogCount) || 0,
  }
  selectedDog.value = null
  form.customerId = item.id
  form.dogId = ''
  searchOpen.value = true
  resetIntakeState()
  void loadDogs()
}

function resetSelection() {
  selectedCustomer.value = null
  selectedDog.value = null
  form.customerId = ''
  form.dogId = ''
  dogs.value = []
  dogsError.value = ''
  searchOpen.value = true
  resetIntakeState()
}

function handleCustomerModeChange() {
  const expected: CustomerSource =
    customerMode.value === 'EXISTING' ? 'EXISTING' : 'GUEST'
  if (selectedCustomer.value && selectedCustomer.value.source !== expected) {
    resetSelection()
  }
}

// ===== 代客客户的狗狗 =====

async function loadDogs() {
  const customer = selectedCustomer.value
  if (!customer) {
    dogs.value = []
    return
  }

  dogsLoading.value = true
  dogsError.value = ''
  try {
    const result = await customRecipeApi.listCustomerDogs(customer.id)
    dogs.value = Array.isArray(result?.data) ? result.data : []
    const matched = dogs.value.find((dog) => dog.id === form.dogId)
    if (matched) {
      selectGuestDog(matched)
    } else {
      form.dogId = ''
      selectedDog.value = null
      resetIntakeState()
    }
    customer.dogCount = dogs.value.length
  } catch (error) {
    dogs.value = []
    dogsError.value = getApiErrorMessage(error, '加载狗狗档案失败，请重试')
    toastApiError(error, '加载狗狗档案失败', (message) => ElMessage.error(message))
  } finally {
    dogsLoading.value = false
  }
}

function selectGuestDog(dog: DogProfile) {
  const changed = form.dogId !== dog.id
  selectedDog.value = {
    id: dog.id,
    name: dog.name,
    breedName: dog.breedName || dog.customBreedName || null,
    ageText: formatDogAge(dog.birthday),
    weightText: formatDogWeight(dog.currentWeightKg),
  }
  form.dogId = dog.id
  searchOpen.value = false
  handleDogSelected(dog.id, changed)
}

function ageText(birthday?: string | null) {
  return formatDogAge(birthday)
}

function weightText(weight?: number | null) {
  return formatDogWeight(weight)
}

// ===== 份数与主蛋白交互 =====

function selectQuantity(qty: number) {
  if (qty < 1 || qty > maxQuantity.value) return
  form.recipeQuantity = qty
}

function isProteinOptionAllergic(code: string): boolean {
  return isProteinAllergic(code, activeAllergyTerms.value)
}

function toggleProtein(code: string) {
  const qty = form.recipeQuantity
  if (!qty || qty < 1) return

  if (qty === 1) {
    form.requestedProteinCodes = [code]
    return
  }

  const current = form.requestedProteinCodes
  if (current.includes(code)) {
    form.requestedProteinCodes = current.filter((item) => item !== code)
  } else if (current.length < qty) {
    form.requestedProteinCodes = [...current, code]
  } else {
    ElMessage.warning(`当前选择了 ${qty} 份，最多选 ${qty} 种主蛋白；如需更换请先取消一项`)
  }
}

// ===== 上次定制需求 + 狗狗档案并行带入 =====

function resetIntakeFields() {
  form.targetGoal = ''
  form.recipeQuantity = null
  form.requestedProteinCodes = []
  proteinMode.value = 'DIETITIAN'
  form.allergyStatus = ''
  form.allergyText = ''
  form.currentFoodMain = ''
  form.currentFoodOther = ''
  form.changeReasons = []
  form.stomachConditions = []
  form.additionalNotes = ''
  allergySource.value = 'NONE'
}

function resetIntakeState() {
  intakeRequestSeq += 1
  intakePrefill.value = null
  intakeLoadedForDog.value = ''
  intakeLoadingForDog = ''
  archiveOverview.value = null
  archiveLoading.value = false
  archiveLoadError.value = ''
  quote.value = null
  quoteError.value = ''
  resetIntakeFields()
}

function applyIntakeDraft(draft: AssistedIntakeDraft) {
  form.targetGoal = draft.targetGoal
  // 硬规则：绝不自动填充份数
  form.recipeQuantity = null
  form.requestedProteinCodes = []
  proteinMode.value = 'DIETITIAN'
  form.allergyStatus = draft.allergyStatus
  form.allergyText = draft.allergyText
  form.currentFoodMain = draft.currentFoodMain
  form.currentFoodOther = draft.currentFoodOther
  form.changeReasons = [...draft.changeReasons]
  form.stomachConditions = [...draft.stomachConditions]
  form.additionalNotes = draft.additionalNotes
}

async function loadDogContext(dogId: string) {
  const seq = ++intakeRequestSeq
  intakeLoadingForDog = dogId
  archiveLoading.value = true
  archiveLoadError.value = ''
  archiveOverview.value = null

  try {
    const [intakeRes, overviewRes] = await Promise.allSettled([
      customRecipeApi.getDogLastIntake(dogId),
      dogApi.getHealthOverview(dogId, false),
    ])

    // 换狗或重复触发时，旧响应不得覆盖当前狗
    if (seq !== intakeRequestSeq || form.dogId !== dogId) return

    if (overviewRes.status === 'fulfilled') {
      archiveOverview.value = overviewRes.value
      archiveLoadError.value = ''
    } else {
      archiveOverview.value = null
      archiveLoadError.value = getApiErrorMessage(
        overviewRes.reason,
        '加载狗狗档案失败，请重试',
      )
    }

    const intake =
      intakeRes.status === 'fulfilled' ? intakeRes.value?.intake ?? null : null
    intakeLoadedForDog.value = dogId

    let draft: AssistedIntakeDraft | null = null
    if (intake) {
      const foodCodes = currentFoodOptions.value.map((option) => option.code)
      const reasonCodes = changeReasonOptions.value.map((option) => option.code)
      const stomachCodes = stomachOptions.value.map((option) => option.code)
      draft = normalizeLastIntake(intake, {
        maxQuantity: maxQuantity.value,
        allowedCurrentFoods: foodCodes.length ? foodCodes : undefined,
        allowedChangeReasons: reasonCodes.length ? reasonCodes : undefined,
        allowedStomach: stomachCodes.length ? stomachCodes : undefined,
      })
    }

    if (draft) {
      applyIntakeDraft(draft)
      intakePrefill.value = {
        orderId: intake!.orderId,
        dateText: formatIntakeOrderDate(intake!.orderCreatedAt),
        adjusted: draft.proteinCleared,
        proteinCleared: draft.proteinCleared,
      }
    } else {
      intakePrefill.value = null
    }

    // 档案过敏与上次答卷合并（档案过敏优先级永远最高）
    const mergedAllergy = mergeAllergyPrefill(
      extractArchiveAllergies(archiveOverview.value),
      draft,
    )
    form.allergyStatus = mergedAllergy.allergyStatus
    form.allergyText = mergedAllergy.allergyText
    allergySource.value = mergedAllergy.source
  } finally {
    if (seq === intakeRequestSeq) {
      intakeLoadingForDog = ''
      archiveLoading.value = false
    }
  }
}

async function reloadCurrentArchive() {
  const dogId = form.dogId
  if (!dogId) return

  const seq = intakeRequestSeq
  archiveLoading.value = true
  archiveLoadError.value = ''
  try {
    const data = await dogApi.getHealthOverview(dogId, false)
    if (seq !== intakeRequestSeq || form.dogId !== dogId) return
    archiveOverview.value = data
  } catch (error) {
    if (seq !== intakeRequestSeq || form.dogId !== dogId) return
    archiveLoadError.value = getApiErrorMessage(
      error,
      '加载狗狗档案失败，请重试',
    )
  } finally {
    if (seq === intakeRequestSeq && form.dogId === dogId) {
      archiveLoading.value = false
    }
  }
}

function handleArchiveAllergySaved(savedAllergyFoods: string) {
  if (archiveOverview.value?.dog) {
    archiveOverview.value = {
      ...archiveOverview.value,
      dog: {
        ...archiveOverview.value.dog,
        allergyFoods: savedAllergyFoods,
      },
    }
  }
  const archiveTerms = extractArchiveAllergies(archiveOverview.value)
  if (archiveTerms.length > 0) {
    const merged = mergeAllergyPrefill(archiveTerms, {
      allergyStatus: form.allergyStatus,
      allergyText: form.allergyText,
    })
    form.allergyStatus = merged.allergyStatus
    form.allergyText = merged.allergyText
    allergySource.value = 'ARCHIVE'
  }
}

function applyMedicalAvoidHint() {
  const hint = visibleMedicalAvoidHint.value
  if (!hint) return
  form.allergyStatus = 'HAS_ALLERGY'
  form.allergyText = hint.suggestedAllergyText
  allergySource.value = 'MEDICAL_HINT'
}

function handleDogSelected(dogId: string, changed: boolean) {
  if (changed) {
    resetIntakeState()
  } else if (
    intakeLoadedForDog.value === dogId ||
    intakeLoadingForDog === dogId
  ) {
    return
  }
  void loadDogContext(dogId)
}

function clearIntakePrefill() {
  intakeRequestSeq += 1
  intakeLoadedForDog.value = form.dogId
  intakePrefill.value = null
  resetIntakeFields()
}

function openDogArchive() {
  const dog = selectedIdentity.value
  if (!dog?.dogId) return
  archiveDogId.value = dog.dogId
  archiveDogName.value = dog.dogName
  archiveVisible.value = true
}

// ===== 选项字典 / 报价 =====

async function loadConfig() {
  try {
    const data = await customRecipeApi.getConfig()
    config.multiRecipeEnabled = data.multiRecipeEnabled !== false
    config.maxRecipeQuantity = Number(data.maxRecipeQuantity) || 5
    configLoaded.value = true
  } catch {
    configLoaded.value = false
  }
}

async function loadIntakeOptions() {
  try {
    intakeOptionSets.value = await customRecipeApi.getIntakeOptionSets()
    intakeOptionsError.value = ''
  } catch (error) {
    intakeOptionSets.value = {}
    intakeOptionsError.value = getApiErrorMessage(error, '定制选项加载失败，请刷新重试')
  }
}

async function loadBreeds() {
  try {
    breeds.value = await dogApi.getBreeds()
  } catch (error) {
    toastApiError(error, '加载品种失败', (message) => ElMessage.error(message))
  }
}

function applyQuote(next: CustomRecipeQuote) {
  const previousPayable = quote.value?.payableAmount ?? null
  const syncAmount = shouldSyncActualAmount(
    form.payment.amount,
    previousPayable,
    actualAmountTouched.value,
  )
  quote.value = next
  if (syncAmount && !isGiftOrder.value) {
    form.payment.amount = next.payableAmount
  }
}

async function refreshQuote() {
  const rawQty = form.recipeQuantity
  if (rawQty === null || rawQty === undefined) {
    quoteRequestSeq += 1
    quote.value = null
    quoteError.value = ''
    quoteLoading.value = false
    return
  }

  const quantity = Number(rawQty)
  if (!Number.isInteger(quantity) || quantity < 1) {
    quoteRequestSeq += 1
    quote.value = null
    quoteLoading.value = false
    return
  }

  const seq = ++quoteRequestSeq
  quoteLoading.value = true
  quoteError.value = ''
  try {
    const data = await customRecipeApi.getQuote(quantity)
    if (seq !== quoteRequestSeq) return
    applyQuote(data)
  } catch (error) {
    if (seq !== quoteRequestSeq) return
    quote.value = null
    quoteError.value = getApiErrorMessage(error, '获取服务端报价失败，请重试')
    toastApiError(error, '获取服务端报价失败', (message) => ElMessage.error(message))
  } finally {
    if (seq === quoteRequestSeq) {
      quoteLoading.value = false
    }
  }
}

function onActualAmountChange() {
  actualAmountTouched.value = true
}

function onCollectedChange(collected: boolean | string | number | undefined) {
  actualAmountTouched.value = false
  form.payment.externalRef = ''
  form.payment.overrideReason = ''
  if (collected === true) {
    if (!form.payment.channel) {
      form.payment.channel = 'OFFLINE_WECHAT'
    }
    form.payment.amount = quote.value?.payableAmount ?? null
  } else {
    form.payment.amount = quote.value?.payableAmount ?? null
  }
}

function onSettlementChange(value: boolean | string | number | undefined) {
  actualAmountTouched.value = false
  form.payment.externalRef = ''
  form.payment.overrideReason = ''

  if (value === true) {
    form.payment.collected = true
    form.payment.amount = 0
    return
  }

  form.payment.giftReason = ''
  form.payment.giftNote = ''
  form.payment.amount = quote.value?.payableAmount ?? null
}

watch(
  () => form.recipeQuantity,
  (nextQty) => {
    if (nextQty === null || nextQty === undefined) {
      form.requestedProteinCodes = []
    } else if (
      proteinMode.value === 'SELF' &&
      form.requestedProteinCodes.length > nextQty
    ) {
      // 份数从多改少（如 3 → 1）时自动裁剪超出的主蛋白，不残留非法提交态
      form.requestedProteinCodes = form.requestedProteinCodes.slice(0, nextQty)
    }
    void refreshQuote()
  },
)

watch(maxQuantity, (max) => {
  if (form.recipeQuantity !== null && form.recipeQuantity > max) {
    form.recipeQuantity = max
  }
  if (
    proteinMode.value === 'SELF' &&
    form.recipeQuantity !== null &&
    form.requestedProteinCodes.length !== form.recipeQuantity
  ) {
    form.requestedProteinCodes = form.requestedProteinCodes.slice(
      0,
      form.recipeQuantity,
    )
  }
})

// ===== 缺项定位跳转 + 高亮脉冲 =====

function scrollToSection(sectionId: string) {
  const el = document.getElementById(sectionId)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.add('target-pulse')
  setTimeout(() => el.classList.remove('target-pulse'), 1400)
}

// ===== 新建代客客户 =====

const guestDialogVisible = ref(false)
const guestSaving = ref(false)
const guestFormRef = ref<FormInstance>()
const guestForm = reactive({ name: '', phone: '', wechat: '' })
const guestRules: FormRules = {
  name: [{ required: true, message: '请填写代客客户姓名', trigger: 'blur' }],
}

function openGuestDialog() {
  if (!isAdmin.value) {
    ElMessage.warning(ADMIN_ONLY_TIP)
    return
  }
  guestForm.name = ''
  guestForm.phone = ''
  guestForm.wechat = ''
  guestDialogVisible.value = true
}

async function submitGuestCustomer() {
  if (!guestFormRef.value) return
  try {
    await guestFormRef.value.validate()
  } catch {
    return
  }

  guestSaving.value = true
  try {
    const name = guestForm.name.trim()
    const result = await customRecipeApi.createGuestCustomer({
      name,
      phone: guestForm.phone.trim() || undefined,
      wechat: guestForm.wechat.trim() || undefined,
    })
    const item: GuestCustomerSearchItem = {
      id: result.customerId,
      name,
      phone: guestForm.phone.trim() || null,
      wechat: guestForm.wechat.trim() || null,
      dogCount: 0,
    }
    guestResults.value = [item, ...guestResults.value]
    selectedCustomer.value = {
      id: item.id,
      name: item.name,
      phone: item.phone ?? null,
      source: 'GUEST',
      role: 'CUSTOMER',
      isInternal: false,
      dogCount: 0,
    }
    selectedDog.value = null
    form.customerId = item.id
    form.dogId = ''
    dogs.value = []
    searchOpen.value = true
    resetIntakeState()
    guestDialogVisible.value = false
    ElMessage.success('代客客户已创建，请继续新建或选择狗狗')
  } catch (error) {
    toastApiError(error, '新建代客客户失败', (message) => ElMessage.error(message))
  } finally {
    guestSaving.value = false
  }
}

// ===== 给代客客户建狗（含过敏食物） =====

const dogDialogVisible = ref(false)
const dogSaving = ref(false)
const dogFormRef = ref<FormInstance>()
const dogForm = reactive({
  name: '',
  breedId: '',
  customBreedName: '',
  birthday: '',
  gender: DogGender.MALE,
  isNeutered: false,
  currentWeightKg: 10,
  bcsScore: 5,
  activityLevel: ActivityLevel.NORMAL,
  lifeStageOverride: LifeStageOverride.NONE,
  sizeClassOverride: null as DogSizeCategory | null,
  mealsPerDay: 2,
  allergyFoods: '',
  medicalHistory: '',
})
const dogRules: FormRules = {
  name: [{ required: true, message: '请填写狗狗名字', trigger: 'blur' }],
  breedId: [{ required: true, message: '请选择品种', trigger: 'change' }],
  birthday: [{ required: true, message: '请选择生日', trigger: 'change' }],
  currentWeightKg: [{ required: true, message: '请填写体重', trigger: 'blur' }],
  bcsScore: [{ required: true, message: '请选择体况评分', trigger: 'change' }],
}

function openDogDialog() {
  if (!selectedCustomer.value || selectedCustomer.value.source !== 'GUEST') {
    ElMessage.warning('只有代客客户才能代建狗狗档案')
    return
  }
  if (!isAdmin.value) {
    ElMessage.warning(ADMIN_ONLY_TIP)
    return
  }
  dogForm.name = ''
  dogForm.breedId = ''
  dogForm.customBreedName = ''
  dogForm.birthday = ''
  dogForm.gender = DogGender.MALE
  dogForm.isNeutered = false
  dogForm.currentWeightKg = 10
  dogForm.bcsScore = 5
  dogForm.activityLevel = ActivityLevel.NORMAL
  dogForm.lifeStageOverride = LifeStageOverride.NONE
  dogForm.sizeClassOverride = null
  dogForm.mealsPerDay = 2
  dogForm.allergyFoods = ''
  dogForm.medicalHistory = ''
  dogDialogVisible.value = true
}

async function submitGuestDog() {
  const customer = selectedCustomer.value
  if (!customer || customer.source !== 'GUEST') {
    ElMessage.warning('请先选择一个代客客户')
    return
  }
  if (!dogFormRef.value) return
  try {
    await dogFormRef.value.validate()
  } catch {
    return
  }

  dogSaving.value = true
  try {
    const result = await customRecipeApi.createGuestDog(customer.id, {
      name: dogForm.name.trim(),
      breedId: dogForm.breedId,
      customBreedName: dogForm.customBreedName.trim() || null,
      birthday: dogForm.birthday,
      gender: dogForm.gender,
      isNeutered: dogForm.isNeutered,
      currentWeightKg: Number(dogForm.currentWeightKg),
      bcsScore: Number(dogForm.bcsScore),
      activityLevel: dogForm.activityLevel,
      lifeStageOverride: dogForm.lifeStageOverride,
      sizeClassOverride: dogForm.sizeClassOverride,
      mealsPerDay: Number(dogForm.mealsPerDay),
      allergyFoods: dogForm.allergyFoods.trim() || null,
      medicalHistory: dogForm.medicalHistory.trim() || null,
    })
    dogDialogVisible.value = false
    await loadDogs()
    const created = dogs.value.find((dog) => dog.id === result.dogId)
    if (created) {
      selectGuestDog(created)
    }
    ElMessage.success('狗狗档案已创建，已自动选中')
  } catch (error) {
    toastApiError(error, '新建狗狗失败', (message) => ElMessage.error(message))
  } finally {
    dogSaving.value = false
  }
}

// ===== URL 带参直达预选（?customerId=...&dogId=...） =====

async function preselectFromQuery(customerId: string, dogId: string) {
  try {
    const result = await customRecipeApi.listCustomerDogs(customerId)
    const customerDogs = Array.isArray(result?.data) ? result.data : []
    const matchedDog = customerDogs.find((dog) => dog.id === dogId)
    if (!matchedDog) {
      ElMessage.warning('未找到指定的顾客或狗狗档案，请手动搜索选择')
      searchOpen.value = true
      return
    }

    let customerName = String(matchedDog.ownerNickname || '').trim() || '未命名顾客'
    let customerPhone: string | null = matchedDog.ownerPhone ?? null
    let role = 'CUSTOMER'
    let isInternal = false
    let source: CustomerSource = 'EXISTING'

    // 若是无手机号顾客或需要辨别内部账号，轻量补齐一次角色/代客信息（失败不阻塞预选）
    if (customerName !== '未命名顾客') {
      try {
        const searchRes = await customRecipeApi.searchAssistedCustomerDogs(
          customerName,
          true,
        )
        const card = (searchRes?.items ?? []).find(
          (item) => item.id === customerId,
        )
        if (card) {
          customerName = String(card.name || '').trim() || customerName
          customerPhone = card.phone ?? customerPhone
          role = card.role || 'CUSTOMER'
          isInternal = card.isInternal === true
        } else if (!customerPhone) {
          const guestRes = await customRecipeApi.searchGuestCustomers(
            customerName,
          )
          const guest = (guestRes?.items ?? []).find(
            (item) => item.id === customerId,
          )
          if (guest) {
            source = 'GUEST'
            customerName = guest.name || customerName
            customerPhone = guest.phone ?? null
          }
        }
      } catch {
        // 辅助识别失败不影响直接选中狗狗
      }
    }

    selectedCustomer.value = {
      id: customerId,
      name: customerName,
      phone: customerPhone,
      source,
      role,
      isInternal,
      dogCount: customerDogs.length,
    }
    selectedDog.value = {
      id: matchedDog.id,
      name: matchedDog.name,
      breedName: matchedDog.breedName || matchedDog.customBreedName || null,
      ageText: formatDogAge(matchedDog.birthday),
      weightText: formatDogWeight(matchedDog.currentWeightKg),
    }
    if (source === 'GUEST') {
      customerMode.value = 'GUEST'
      dogs.value = customerDogs
    }
    form.customerId = customerId
    form.dogId = matchedDog.id
    searchOpen.value = false
    handleDogSelected(matchedDog.id, true)
  } catch {
    ElMessage.warning('未能带入指定的顾客或狗狗档案，请手动搜索选择')
    searchOpen.value = true
  }
}

// ===== 提交 =====

async function submitOrder() {
  submitError.value = ''
  if (!isAdmin.value) {
    submitError.value = ADMIN_ONLY_TIP
    ElMessage.warning(ADMIN_ONLY_TIP)
    return
  }

  const checklist = missingChecklist.value
  const issues = collectAssistedOrderIssues(form, {
    maxQuantity: maxQuantity.value,
    proteinMode: proteinMode.value,
    quotePayable: quote.value?.payableAmount ?? null,
  })
  if (issues.length > 0) {
    submitError.value = issues.join('；')
    ElMessage.error(issues[0])
    if (checklist[0]) {
      scrollToSection(checklist[0].sectionId)
    }
    return
  }

  if (!quote.value) {
    submitError.value = '请先获取服务端报价'
    scrollToSection('sec-quantity')
    return
  }

  if (paymentValidationError.value) {
    submitError.value = paymentValidationError.value
    ElMessage.error(paymentValidationError.value)
    scrollToSection('sec-payment')
    return
  }

  submitting.value = true
  try {
    const payload = buildAssistedOrderPayload(form, {
      proteinMode: proteinMode.value,
      quotePayable: quote.value.payableAmount,
    })
    const result = await customRecipeApi.createAssistedOrder(payload)
    const orderId = String(result?.orderId || result?.id || '').trim()
    if (!orderId) {
      throw new Error('订单已创建但未返回订单号，请到订单中心核对')
    }
    ElMessage.success(`代客订单 ${orderId} 已创建`)
    router.replace(
      `/order-center?type=CUSTOM_RECIPE&orderId=${encodeURIComponent(orderId)}`,
    )
  } catch (error) {
    submitError.value = getApiErrorMessage(error, '代客下单失败，请重试')
    toastApiError(error, '代客下单失败', (message) => ElMessage.error(message))
  } finally {
    submitting.value = false
  }
}

function goBack() {
  router.push('/order-center?type=CUSTOM_RECIPE')
}

onMounted(async () => {
  await Promise.allSettled([loadConfig(), loadIntakeOptions(), loadBreeds()])

  const qCustomerId = String(route.query.customerId || '').trim()
  const qDogId = String(route.query.dogId || '').trim()
  if (qCustomerId && qDogId) {
    await preselectFromQuery(qCustomerId, qDogId)
  }
})
</script>

<style scoped>
.assisted-order-page {
  padding: 16px;
  max-width: 1440px;
  margin: 0 auto;
}

.breadcrumb {
  font-size: 12px;
  color: #909399;
  margin-bottom: 4px;
}

.page-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.page-header h2 {
  margin: 0;
  font-size: 20px;
  color: #303133;
}

.subtitle {
  margin: 4px 0 0;
  color: #909399;
  font-size: 13px;
  line-height: 1.5;
}

.page-alert {
  margin-bottom: 12px;
}

.workbench-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(340px, 1fr);
  gap: 20px;
  align-items: start;
}

.workbench-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.workbench-aside {
  position: sticky;
  top: 16px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

@media (max-width: 1099px) {
  .workbench-grid {
    grid-template-columns: 1fr;
  }
  .workbench-aside {
    position: static;
  }
}

.section-card {
  border-radius: 10px;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-header--between {
  justify-content: space-between;
  flex-wrap: wrap;
}

.section-header__left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.section-header__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.step-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #409eff;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.section-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.section-hint {
  color: #909399;
  font-size: 12px;
}

.selected-identity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid #b3d8ff;
  background: #ecf5ff;
  border-radius: 8px;
  padding: 10px 14px;
}

.selected-identity__body {
  flex: 1;
  min-width: 0;
}

.selected-identity__row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  line-height: 1.75;
}

.selected-identity__label {
  color: #909399;
  font-size: 12px;
}

.selected-identity__name {
  color: #303133;
  font-weight: 600;
  font-size: 14px;
}

.selected-identity__phone,
.selected-identity__meta {
  color: #606266;
  font-size: 12px;
}

.selected-identity__empty {
  color: #e6a23c;
  font-size: 13px;
}

.selected-identity__warn {
  color: #f56c6c;
  font-size: 12px;
  margin-top: 2px;
}

.identity-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.desktop-archive-tip {
  font-size: 12px;
  color: #409eff;
  font-weight: 500;
}

.mobile-archive-btn {
  display: none;
}

@media (max-width: 1099px) {
  .desktop-archive-tip {
    display: none;
  }
  .mobile-archive-btn {
    display: inline-flex;
  }
}

.search-area {
  margin-top: 12px;
}

.mode-toolbar {
  margin-bottom: 10px;
}

.search-row {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}

.search-input {
  flex: 1;
  min-width: 240px;
}

.result-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
  margin-top: 12px;
}

.customer-option {
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  padding: 10px 12px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.customer-option:hover {
  border-color: #409eff;
}

.customer-option--on {
  border-color: #409eff;
  background: #ecf5ff;
}

.customer-main {
  font-weight: 600;
  color: #303133;
  display: flex;
  align-items: center;
  gap: 8px;
}

.customer-meta {
  color: #606266;
  font-size: 12px;
  margin-top: 4px;
  line-height: 1.5;
}

.result-dogs {
  margin-top: 10px;
  display: grid;
  gap: 8px;
}

.result-dog {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 8px 10px;
  background: #fff;
  transition: border-color 0.15s, background 0.15s;
}

.result-dog:hover {
  border-color: #409eff;
  background: #f5f9ff;
}

.result-dog--on {
  border-color: #409eff;
  background: #d9ecff;
}

.result-dog__name {
  font-weight: 600;
  color: #303133;
}

.result-dog__meta {
  color: #606266;
  font-size: 12px;
}

.empty-hint {
  color: #909399;
  font-size: 13px;
  padding: 8px 0;
}

.empty-hint.small {
  padding: 6px 0;
  font-size: 12px;
}

.owner-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: #f5f7fa;
  border-radius: 6px;
  padding: 10px 12px;
  margin: 12px 0;
  color: #303133;
  font-size: 13px;
}

.dog-area {
  min-height: 80px;
}

.dog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
}

.dog-card {
  display: flex;
  align-items: center;
  gap: 12px;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  padding: 10px 12px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.dog-card:hover {
  border-color: #409eff;
}

.dog-card--on {
  border-color: #409eff;
  background: #ecf5ff;
}

.dog-avatar {
  background: #f0f2f5;
  flex-shrink: 0;
}

.dog-body {
  flex: 1;
  min-width: 0;
}

.dog-name {
  font-weight: 600;
  color: #303133;
}

.dog-meta,
.dog-owner {
  color: #606266;
  font-size: 12px;
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dog-owner {
  color: #909399;
}

/* 第二步：未选狗温柔锁与分层 */
.intake-empty-guard {
  padding: 28px 16px;
  text-align: center;
}

.intake-empty-guard__title {
  font-size: 14px;
  font-weight: 600;
  color: #606266;
}

.intake-empty-guard__desc {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

.intake-prefill {
  margin-bottom: 16px;
}

.intake-prefill__order {
  color: #909399;
  font-weight: 400;
}

.intake-prefill__body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: #606266;
}

.intake-block {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.intake-block--core {
  padding-bottom: 16px;
  margin-bottom: 16px;
  border-bottom: 1px solid #ebeef5;
}

.intake-block__title {
  font-size: 12px;
  font-weight: 600;
  color: #909399;
}

.core-row,
.background-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 720px) {
  .core-row,
  .background-row {
    grid-template-columns: 1fr;
  }
}

.core-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.field-label--warn {
  color: #e6a23c;
}

.required-star {
  color: #f56c6c;
  margin-right: 2px;
}

.field-sub-hint {
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}

.warn-text {
  color: #e6a23c;
  font-size: 12px;
}

.pill-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 8px;
  border: 1px solid #dcdfe6;
  background: #f5f7fa;
  color: #303133;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pill-btn:hover {
  border-color: #409eff;
}

.pill-btn--active {
  background: #409eff;
  border-color: #409eff;
  color: #fff;
}

.pill-btn--allergen {
  border-color: #f56c6c;
  background: #fef0f0;
  color: #c45656;
}

.pill-btn--allergen-active {
  background: #f56c6c;
  border-color: #f56c6c;
  color: #fff;
}

.allergen-chip {
  font-size: 11px;
  font-weight: 600;
}

.protein-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.protein-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.protein-allergy-alert {
  padding: 6px 10px;
  border-radius: 6px;
  background: #fef0f0;
  border: 1px solid #fde2e2;
  color: #f56c6c;
  font-size: 12px;
  font-weight: 600;
}

.allergy-panel {
  border: 1px solid #ebeef5;
  background: #fafafa;
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.allergy-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.allergy-panel__title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.allergy-panel__input {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.medical-avoid-hint {
  border: 1px solid #f3d19e;
  background: #fdf6ec;
  border-radius: 6px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12px;
  color: #b88230;
}

.medical-avoid-hint__sub {
  color: #909399;
}

.other-input {
  margin-top: 6px;
}

/* 第三步：收款 */
.quote-area {
  min-height: 44px;
}

.payable {
  color: #f56c6c;
  font-size: 18px;
  font-weight: 600;
}

.gift-badge-line {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.muted {
  color: #909399;
  font-size: 12px;
}

.payment-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.paid-details-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid #ebeef5;
}

.gift-details-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid #ebeef5;
}

@media (max-width: 720px) {
  .payment-grid,
  .paid-details-grid,
  .gift-details-grid {
    grid-template-columns: 1fr;
  }
}

.override-wrap {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-warn {
  color: #e6a23c;
  font-size: 12px;
}

.unpaid-notice {
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: 8px;
  background: #f5f7fa;
  border: 1px solid #ebeef5;
  font-size: 12px;
  line-height: 1.6;
  color: #606266;
}

/* 右侧：本单核对与提交 */
.summary-card {
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 10px;
  overflow: hidden;
}

.summary-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid #ebeef5;
}

.summary-card__title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.summary-card__body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.summary-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}

.summary-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.summary-row__label {
  color: #909399;
}

.summary-row__val {
  font-weight: 500;
  color: #303133;
  text-align: right;
}

.summary-row__val--muted {
  color: #909399;
  font-weight: 400;
}

.summary-total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding-top: 10px;
  border-top: 1px solid #ebeef5;
}

.summary-total__label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.summary-total__value {
  font-size: 18px;
  font-weight: 700;
}

.summary-total__value--paid {
  color: #f56c6c;
}

.summary-total__value--pending {
  color: #e6a23c;
}

.summary-total__value--gift {
  color: #67c23a;
}

.summary-total__sub {
  text-align: right;
  font-size: 11px;
  color: #909399;
}

.missing-checklist {
  border: 1px solid #fde2e2;
  background: #fef0f0;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.missing-checklist__title {
  font-size: 12px;
  font-weight: 600;
  color: #f56c6c;
}

.missing-checklist__items {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.missing-chip {
  font-size: 12px;
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid #f56c6c;
  background: #fff;
  color: #f56c6c;
  cursor: pointer;
}

.missing-chip:hover {
  background: #f56c6c;
  color: #fff;
}

.submit-error {
  margin-bottom: 0;
}

.summary-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.submit-btn,
.cancel-btn {
  width: 100%;
  margin-left: 0 !important;
}

.target-pulse {
  outline: 2px solid #e6a23c;
  outline-offset: 2px;
  transition: outline-color 0.3s ease;
}
</style>
