<template>
  <div class="customer-service-page">
    <div class="page-header">
      <div>
        <h2>客服会话</h2>
        <p>永久保存微信客服真实聊天记录，自动关联顾客、狗狗档案与订单线索，支持随时检索和导出。</p>
      </div>
      <div class="header-actions">
        <el-button type="warning" plain @click="openAiLibrary">AI 客服学习库</el-button>
        <el-button :loading="exporting" @click="handleExportAll">导出聊天记录</el-button>
        <el-button type="success" plain :loading="syncing" @click="handleSyncNow">立即同步</el-button>
        <el-button @click="resetFilters">重置</el-button>
        <el-button type="primary" :loading="loading" @click="loadConversations">刷新</el-button>
      </div>
    </div>

    <el-card class="filter-card" shadow="never">
      <div class="view-mode-bar">
        <el-radio-group v-model="viewMode" @change="search">
          <el-radio-button label="real">真实微信对话</el-radio-button>
          <el-radio-button label="all">全部记录（含小程序入口线索）</el-radio-button>
        </el-radio-group>
      </div>

      <el-form :inline="true" :model="filters" class="filter-form">
        <el-form-item label="关键词">
          <el-input
            v-model="filters.keyword"
            clearable
            placeholder="顾客昵称/手机号/狗狗名/聊天内容"
            class="keyword-input"
            @keyup.enter="search"
          />
        </el-form-item>
        <el-form-item label="状态">
          <el-select v-model="filters.status" clearable placeholder="全部状态" class="filter-control">
            <el-option label="待处理" value="OPEN" />
            <el-option label="处理中" value="IN_PROGRESS" />
            <el-option label="已关闭" value="CLOSED" />
          </el-select>
        </el-form-item>
        <el-form-item label="来源">
          <el-select v-model="filters.sourceType" clearable placeholder="全部来源" class="filter-control">
            <el-option label="订单咨询" value="ORDER" />
            <el-option label="商品咨询" value="PRODUCT" />
            <el-option label="售后咨询" value="AFTERSALE" />
            <el-option label="普通咨询" value="GENERAL" />
          </el-select>
        </el-form-item>
        <el-form-item label="订单号">
          <el-input v-model="filters.orderId" clearable placeholder="输入订单号" class="order-input" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="search">查询</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card class="table-card" shadow="never">
      <el-table
        :data="conversations"
        v-loading="loading"
        stripe
        :empty-text="viewMode === 'real' ? '暂无真实微信对话记录；完成微信客服同步开启后，聊天内容会自动永久保存在这里（也可点上方切换查看小程序入口线索）' : '暂无记录'"
      >
        <el-table-column label="顾客与狗狗" min-width="220">
          <template #default="{ row }">
            <div class="stack">
              <div class="customer-title-row">
                <span class="primary-text">
                  {{ formatCustomerDisplayName(row) }}
                </span>
                <el-tag
                  v-if="row.customerSummary"
                  size="small"
                  type="success"
                  effect="plain"
                >
                  已识别
                </el-tag>
                <el-tag
                  v-else-if="row.isRealChat"
                  size="small"
                  type="info"
                  effect="plain"
                >
                  待关联
                </el-tag>
              </div>
              <span v-if="row.customerSummary?.phone" class="muted-text">
                {{ row.customerSummary.phone }}
              </span>
              <span v-if="row.customerSummary?.dogs?.length" class="dogs-text">
                狗狗：{{ formatDogsText(row.customerSummary.dogs) }}
              </span>
              <span v-else-if="row.externalUserId" class="muted-text">
                访客：{{ row.externalUserId }}
              </span>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="最新消息" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">
            <div class="stack">
              <span class="primary-text">
                {{ latestMessage(row)?.content || row.sourceTitle || '客户咨询' }}
              </span>
              <div class="meta-inline">
                <el-tag size="small" :type="getSourceTagType(row.sourceType)" effect="plain">
                  {{ getSourceText(row.sourceType) }}
                </el-tag>
                <span class="muted-text">共 {{ row.messageCount ?? row.messages?.length ?? 0 }} 条消息</span>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="关联业务" min-width="190">
          <template #default="{ row }">
            <div class="stack">
              <router-link v-if="row.orderId" class="link" :to="resolveOrderLink(row.orderId)">
                订单：{{ row.orderId }}
              </router-link>
              <router-link v-if="row.productId" class="link" to="/recipe-designer">
                商品：{{ row.sourceType === 'PRODUCT' && row.sourceTitle ? row.sourceTitle : row.productId }}
              </router-link>
              <span v-if="!row.orderId && !row.productId" class="muted-text">未关联订单/商品</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="接待人" width="130" show-overflow-tooltip>
          <template #default="{ row }">
            <span>{{ row.assignedStaffId || '未接手' }}</span>
          </template>
        </el-table-column>

        <el-table-column label="状态" width="96">
          <template #default="{ row }">
            <el-tag :type="getStatusTagType(row.status)">
              {{ getStatusText(row.status) }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="最近消息时间" width="165">
          <template #default="{ row }">{{ formatTime(row.lastMessageAt || row.updatedAt) }}</template>
        </el-table-column>

        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" plain @click="openDetail(row.id)">查看对话</el-button>
            <el-button
              v-if="row.status === 'OPEN'"
              size="small"
              type="success"
              :loading="statusUpdatingId === row.id"
              @click="updateStatus(row, 'IN_PROGRESS')"
            >
              接手
            </el-button>
            <el-button
              v-else-if="row.status === 'IN_PROGRESS'"
              size="small"
              type="warning"
              :loading="statusUpdatingId === row.id"
              @click="updateStatus(row, 'CLOSED')"
            >
              关闭
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-wrap">
        <el-pagination
          v-model:current-page="pagination.page"
          v-model:page-size="pagination.pageSize"
          :total="pagination.total"
          :page-sizes="[10, 20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          @size-change="loadConversations"
          @current-change="loadConversations"
        />
      </div>
    </el-card>

    <el-drawer
      v-model="detailVisible"
      title="客服对话详情"
      size="740px"
      :destroy-on-close="true"
    >
      <div v-loading="detailLoading" class="drawer-body">
        <template v-if="currentConversation">
          <div class="detail-section">
            <div class="section-header">
              <div class="section-title">顾客与关联信息</div>
              <div class="detail-actions">
                <el-button
                  size="small"
                  :loading="exporting"
                  @click="handleExportSingle(currentConversation.id)"
                >
                  导出本段对话
                </el-button>
                <el-button
                  v-if="currentConversation.status === 'OPEN'"
                  size="small"
                  type="success"
                  :loading="statusUpdatingId === currentConversation.id"
                  @click="updateStatus(currentConversation, 'IN_PROGRESS')"
                >
                  标记处理中
                </el-button>
                <el-button
                  v-if="currentConversation.status !== 'CLOSED'"
                  size="small"
                  type="warning"
                  :loading="statusUpdatingId === currentConversation.id"
                  @click="updateStatus(currentConversation, 'CLOSED')"
                >
                  关闭会话
                </el-button>
                <el-button
                  v-if="currentConversation.status === 'CLOSED'"
                  size="small"
                  :loading="statusUpdatingId === currentConversation.id"
                  @click="updateStatus(currentConversation, 'OPEN')"
                >
                  重新打开
                </el-button>
              </div>
            </div>

            <el-descriptions :column="2" border size="small">
              <el-descriptions-item label="微信访客">
                {{ currentConversation.wechatProfile?.nickname || currentConversation.externalUserId || '-' }}
              </el-descriptions-item>
              <el-descriptions-item label="系统顾客">
                <template v-if="currentConversation.customerSummary">
                  <span>
                    {{ currentConversation.customerSummary.nickname || '未命名顾客' }}
                    <span v-if="currentConversation.customerSummary.phone">
                      （{{ currentConversation.customerSummary.phone }}）
                    </span>
                  </span>
                </template>
                <span v-else class="muted-text">暂未自动识别</span>
              </el-descriptions-item>
              <el-descriptions-item label="名下狗狗" :span="2">
                <template v-if="currentConversation.customerSummary?.dogs?.length">
                  <div class="dog-tags">
                    <el-tag
                      v-for="dog in currentConversation.customerSummary.dogs"
                      :key="dog.id"
                      size="small"
                      type="success"
                      effect="plain"
                    >
                      {{ dog.name }}
                      <template v-if="dog.breedName"> · {{ dog.breedName }}</template>
                      <template v-if="dog.currentWeightKg"> · {{ dog.currentWeightKg }}kg</template>
                    </el-tag>
                  </div>
                </template>
                <span v-else class="muted-text">-</span>
              </el-descriptions-item>
              <el-descriptions-item label="订单号">
                <router-link
                  v-if="currentConversation.orderId"
                  class="link"
                  :to="resolveOrderLink(currentConversation.orderId)"
                >
                  {{ currentConversation.orderId }}
                </router-link>
                <span v-else>-</span>
              </el-descriptions-item>
              <el-descriptions-item label="接待人 / 状态">
                {{ currentConversation.assignedStaffId || '未接手' }} ·
                {{ getStatusText(currentConversation.status) }}
              </el-descriptions-item>
            </el-descriptions>

            <div v-if="!currentConversation.customerSummary" class="bind-customer-box">
              <span class="bind-label">手动关联小程序顾客（绑一次后同访客永久自动识别）：</span>
              <div class="bind-controls">
                <el-select
                  v-model="selectedCustomerId"
                  filterable
                  remote
                  clearable
                  placeholder="输入手机号、微信昵称或狗狗名搜索"
                  :remote-method="handleSearchCustomers"
                  :loading="searchingCustomers"
                  class="bind-select"
                >
                  <el-option
                    v-for="item in customerOptions"
                    :key="item.id"
                    :label="formatSearchCustomerLabel(item)"
                    :value="item.id"
                  />
                </el-select>
                <el-button
                  type="primary"
                  size="small"
                  :disabled="!selectedCustomerId"
                  :loading="bindingCustomer"
                  @click="handleBindCustomer"
                >
                  确认关联
                </el-button>
              </div>
            </div>
          </div>

          <div class="detail-section">
            <div class="section-header">
              <div class="section-title">
                聊天记录（{{ currentConversation.messages?.length || 0 }} 条）
              </div>
              <el-switch
                v-model="showRawPayload"
                inline-prompt
                active-text="显示技术明细"
                inactive-text="仅看对话"
              />
            </div>

            <el-empty
              v-if="!currentConversation.messages?.length"
              description="暂无消息记录"
            />

            <div v-else class="chat-stream">
              <div
                v-for="message in currentConversation.messages"
                :key="message.id"
                class="chat-row"
                :class="`chat-row--${message.direction.toLowerCase()}`"
              >
                <template v-if="message.direction === 'SYSTEM'">
                  <div class="chat-system-pill">
                    <span>{{ message.content || message.eventType || '系统事件' }}</span>
                    <span class="chat-system-time">{{ formatTime(message.createdAt) }}</span>
                  </div>
                </template>
                <template v-else>
                  <div class="chat-bubble-wrap">
                    <div class="chat-meta">
                      <span>{{ message.direction === 'INBOUND' ? '顾客' : '客服回复' }}</span>
                      <span>{{ formatTime(message.createdAt) }}</span>
                    </div>
                    <div class="chat-bubble">
                      {{ message.content || message.messageType || '消息' }}
                    </div>
                    <pre v-if="showRawPayload" class="raw-payload">{{ formatRawPayload(message.rawPayload) }}</pre>
                  </div>
                </template>
              </div>
            </div>
          </div>
        </template>
      </div>
    </el-drawer>

    <!-- AI 客服学习库抽屉（从真实聊天记录自动提炼语气/FAQ/服务红线） -->
    <el-drawer
      v-model="aiDrawerVisible"
      title="AI 客服学习库"
      size="780px"
      :destroy-on-close="false"
    >
      <div v-loading="aiLoading" class="ai-drawer-body">
        <el-alert
          type="info"
          :closable="false"
          show-icon
          class="ai-alert"
          title="AI 会直接阅读真实同步的微信客服聊天记录，自动总结您的语气风格、高频问答与服务红线。新学出的条目默认待您核对，确认无误后打开右侧开关即刻生效。"
        />

        <div class="ai-summary-bar">
          <div class="ai-summary-metrics">
            <span>真实对话：<b>{{ aiSummary.totalRealConversations }}</b> 段</span>
            <span>有效消息：<b>{{ aiSummary.totalRealMessages }}</b> 条</span>
            <span>已启用规则：<b>{{ aiSummary.enabledCount }}</b> / {{ aiSummary.total }} 条</span>
          </div>
          <div class="ai-summary-actions">
            <el-button
              type="primary"
              :loading="aiLearning"
              @click="handleLearnFromChats"
            >
              一键从真实聊天学习
            </el-button>
            <el-button @click="openKnowledgeEditor()">手工新增一条</el-button>
          </div>
        </div>

        <div class="ai-filter-row">
          <el-radio-group v-model="aiCategoryFilter" size="small" @change="loadAiKnowledge">
            <el-radio-button label="">全部 ({{ aiSummary.total }})</el-radio-button>
            <el-radio-button label="TONE_STYLE">
              老板语气风格 ({{ aiSummary.byCategory.TONE_STYLE }})
            </el-radio-button>
            <el-radio-button label="FAQ">
              高频问答 ({{ aiSummary.byCategory.FAQ }})
            </el-radio-button>
            <el-radio-button label="POLICY_RULE">
              服务红线 ({{ aiSummary.byCategory.POLICY_RULE }})
            </el-radio-button>
          </el-radio-group>
        </div>

        <el-empty
          v-if="aiItems.length === 0"
          description="还没有学习条目，点击上方「一键从真实聊天学习」即可自动提炼"
        />

        <div v-else class="ai-knowledge-list">
          <el-card
            v-for="item in aiItems"
            :key="item.id"
            shadow="never"
            class="ai-knowledge-card"
            :class="{ disabled: !item.enabled }"
          >
            <div class="ai-k-header">
              <div class="ai-k-title-wrap">
                <el-tag size="small" :type="getKnowledgeCategoryTag(item.category)">
                  {{ getKnowledgeCategoryLabel(item.category) }}
                </el-tag>
                <span class="ai-k-title">{{ item.title }}</span>
                <el-tag size="small" type="info" effect="plain">
                  {{ item.sourceType === 'AI_LEARNED' ? 'AI自动学到' : '人工维护' }}
                </el-tag>
              </div>
              <div class="ai-k-ops">
                <el-switch
                  :model-value="item.enabled"
                  size="small"
                  @change="(val: any) => toggleKnowledgeEnabled(item, Boolean(val))"
                />
                <el-button link type="primary" size="small" @click="openKnowledgeEditor(item)">
                  编辑
                </el-button>
                <el-button link type="danger" size="small" @click="handleDeleteKnowledge(item)">
                  删除
                </el-button>
              </div>
            </div>
            <div class="ai-k-content">{{ item.content }}</div>
            <div v-if="item.sourceSummary" class="ai-k-meta">
              {{ item.sourceSummary }} · 更新于 {{ formatTime(item.updatedAt) }}
            </div>
          </el-card>
        </div>
      </div>
    </el-drawer>

    <el-dialog
      v-model="aiEditorVisible"
      :title="aiEditorForm.id ? '编辑学习条目' : '手工新增学习条目'"
      width="520px"
    >
      <el-form label-width="90px">
        <el-form-item label="分类">
          <el-select v-model="aiEditorForm.category" style="width: 100%">
            <el-option label="老板语气风格" value="TONE_STYLE" />
            <el-option label="高频问答（FAQ）" value="FAQ" />
            <el-option label="服务承诺与红线" value="POLICY_RULE" />
          </el-select>
        </el-form-item>
        <el-form-item label="标题">
          <el-input v-model="aiEditorForm.title" placeholder="例如：鲜食解冻加热方法 / 语气称呼习惯" />
        </el-form-item>
        <el-form-item label="内容">
          <el-input
            v-model="aiEditorForm.content"
            type="textarea"
            :rows="5"
            placeholder="填写 AI 回复时需要参考的口径、语气要求或绝对不能突破的红线"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="aiEditorVisible = false">取消</el-button>
        <el-button type="primary" :loading="aiSaving" @click="handleSaveKnowledge">
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  customerServiceApi,
  type AiKnowledgeCategory,
  type AiKnowledgeItem,
  type CustomerSearchOption,
  type CustomerServiceConversation,
  type CustomerServiceDogSummary,
  type CustomerServiceMessage
} from '@/api/customerService'

const loading = ref(false)
const detailLoading = ref(false)
const syncing = ref(false)
const exporting = ref(false)
const statusUpdatingId = ref('')
const detailVisible = ref(false)
const showRawPayload = ref(false)
const viewMode = ref<'real' | 'all'>('real')
const conversations = ref<CustomerServiceConversation[]>([])
const currentConversation = ref<CustomerServiceConversation | null>(null)

const searchingCustomers = ref(false)
const bindingCustomer = ref(false)
const selectedCustomerId = ref('')
const customerOptions = ref<CustomerSearchOption[]>([])

// Phase 3: AI 客服学习库
const aiDrawerVisible = ref(false)
const aiLoading = ref(false)
const aiLearning = ref(false)
const aiSaving = ref(false)
const aiCategoryFilter = ref('')
const aiItems = ref<AiKnowledgeItem[]>([])
const aiSummary = reactive({
  total: 0,
  enabledCount: 0,
  byCategory: {
    TONE_STYLE: 0,
    FAQ: 0,
    POLICY_RULE: 0
  },
  totalRealConversations: 0,
  totalRealMessages: 0
})
const aiEditorVisible = ref(false)
const aiEditorForm = reactive<{
  id: string
  category: AiKnowledgeCategory
  title: string
  content: string
}>({
  id: '',
  category: 'FAQ',
  title: '',
  content: ''
})

const filters = reactive({
  keyword: '',
  status: '',
  sourceType: '',
  orderId: ''
})

const pagination = reactive({
  page: 1,
  pageSize: 20,
  total: 0
})

onMounted(loadConversations)

async function loadConversations() {
  loading.value = true
  try {
    const data = await customerServiceApi.listConversations({
      keyword: filters.keyword.trim() || undefined,
      status: filters.status || undefined,
      sourceType: filters.sourceType || undefined,
      orderId: filters.orderId.trim() || undefined,
      onlyRealChat: viewMode.value === 'real',
      page: pagination.page,
      pageSize: pagination.pageSize
    })
    conversations.value = data.items
    pagination.total = data.total
  } catch (error: any) {
    ElMessage.error(error.message || '加载客服会话失败')
  } finally {
    loading.value = false
  }
}

function search() {
  pagination.page = 1
  loadConversations()
}

function resetFilters() {
  filters.keyword = ''
  filters.status = ''
  filters.sourceType = ''
  filters.orderId = ''
  search()
}

async function handleSyncNow() {
  syncing.value = true
  try {
    const res = await customerServiceApi.syncMessages()
    ElMessage.success(
      `同步完成：新增 ${res.syncedMessages} 条消息，自动转人工 ${res.autoAssignedCount} 次`
    )
    await loadConversations()
  } catch (error: any) {
    ElMessage.error(error?.message || '同步失败，请检查客服配置')
  } finally {
    syncing.value = false
  }
}

async function handleExportAll() {
  exporting.value = true
  try {
    await customerServiceApi.exportCsv({
      onlyRealChat: viewMode.value === 'real'
    })
    ElMessage.success('聊天记录已开始下载')
  } catch (error: any) {
    ElMessage.error(error?.message || '导出失败')
  } finally {
    exporting.value = false
  }
}

async function handleExportSingle(conversationId: string) {
  exporting.value = true
  try {
    await customerServiceApi.exportCsv({
      conversationId,
      onlyRealChat: false
    })
    ElMessage.success('本段对话已开始下载')
  } catch (error: any) {
    ElMessage.error(error?.message || '导出失败')
  } finally {
    exporting.value = false
  }
}

async function openDetail(id: string) {
  detailVisible.value = true
  detailLoading.value = true
  selectedCustomerId.value = ''
  customerOptions.value = []
  try {
    currentConversation.value = await customerServiceApi.getConversation(id)
  } catch (error: any) {
    ElMessage.error(error.message || '加载客服会话详情失败')
  } finally {
    detailLoading.value = false
  }
}

async function handleSearchCustomers(keyword: string) {
  const trimmed = keyword.trim()
  if (!trimmed) {
    customerOptions.value = []
    return
  }
  searchingCustomers.value = true
  try {
    customerOptions.value = await customerServiceApi.searchCustomers(trimmed)
  } catch {
    customerOptions.value = []
  } finally {
    searchingCustomers.value = false
  }
}

async function handleBindCustomer() {
  if (!currentConversation.value || !selectedCustomerId.value) return
  bindingCustomer.value = true
  try {
    const updated = await customerServiceApi.bindCustomer(
      currentConversation.value.id,
      selectedCustomerId.value
    )
    currentConversation.value = updated
    selectedCustomerId.value = ''
    ElMessage.success('已关联顾客，后续该访客会自动识别')
    await loadConversations()
  } catch (error: any) {
    ElMessage.error(error?.message || '关联顾客失败')
  } finally {
    bindingCustomer.value = false
  }
}

async function updateStatus(
  row: CustomerServiceConversation,
  status: 'OPEN' | 'IN_PROGRESS' | 'CLOSED'
) {
  statusUpdatingId.value = row.id
  try {
    const updated = await customerServiceApi.updateConversationStatus(row.id, status)
    const index = conversations.value.findIndex((item) => item.id === row.id)
    if (index >= 0) {
      const previous = conversations.value[index]
      conversations.value[index] = {
        ...previous,
        ...updated,
        messages: previous?.messages
      }
    }
    if (currentConversation.value?.id === row.id) {
      currentConversation.value = updated
    }
    ElMessage.success('客服会话状态已更新')
  } catch (error: any) {
    ElMessage.error(error.message || '更新客服会话状态失败')
  } finally {
    statusUpdatingId.value = ''
  }
}

function resolveOrderLink(orderId: string): string {
  if (orderId.startsWith('CR')) {
    return `/order-center?type=CUSTOM_RECIPE&keyword=${encodeURIComponent(orderId)}`
  }
  return `/orders/${orderId}`
}

function formatCustomerDisplayName(row: CustomerServiceConversation): string {
  if (row.customerSummary?.nickname) return row.customerSummary.nickname
  if (row.wechatProfile?.nickname) return row.wechatProfile.nickname
  if (row.customerId) return `顾客 ${row.customerId.slice(0, 8)}`
  return '微信访客'
}

function formatDogsText(dogs: CustomerServiceDogSummary[]): string {
  return dogs
    .map((dog) => (dog.breedName ? `${dog.name}(${dog.breedName})` : dog.name))
    .join('、')
}

function formatSearchCustomerLabel(item: CustomerSearchOption): string {
  const parts = [
    item.nickname || '未命名顾客',
    item.phone || '',
    item.dogs?.length ? `狗：${item.dogs.map((d) => d.name).join('/')}` : ''
  ].filter(Boolean)
  return parts.join(' · ')
}

function latestMessage(row: CustomerServiceConversation): CustomerServiceMessage | null {
  return row.messages?.[0] || null
}

function getSourceText(sourceType: string): string {
  const sourceMap: Record<string, string> = {
    ORDER: '订单咨询',
    PRODUCT: '商品咨询',
    AFTERSALE: '售后咨询',
    REFUND: '退款咨询',
    GENERAL: '普通咨询'
  }
  return sourceMap[sourceType] || sourceType
}

function getSourceTagType(sourceType: string): 'success' | 'warning' | 'info' | 'danger' {
  if (sourceType === 'ORDER') return 'success'
  if (sourceType === 'AFTERSALE' || sourceType === 'REFUND') return 'warning'
  if (sourceType === 'PRODUCT') return 'info'
  return 'info'
}

function getStatusText(status: string): string {
  const statusMap: Record<string, string> = {
    OPEN: '待处理',
    IN_PROGRESS: '处理中',
    CLOSED: '已关闭'
  }
  return statusMap[status] || status
}

function getStatusTagType(status: string): 'success' | 'warning' | 'info' | 'danger' {
  if (status === 'OPEN') return 'warning'
  if (status === 'IN_PROGRESS') return 'success'
  if (status === 'CLOSED') return 'info'
  return 'info'
}

function formatTime(timeStr?: string | null): string {
  if (!timeStr) return '-'
  return new Date(timeStr).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatRawPayload(payload?: Record<string, unknown> | null): string {
  if (!payload) return '{}'
  return JSON.stringify(payload, null, 2)
}

function openAiLibrary() {
  aiDrawerVisible.value = true
  void loadAiKnowledge()
}

async function loadAiKnowledge() {
  aiLoading.value = true
  try {
    const res = await customerServiceApi.listAiKnowledge(
      aiCategoryFilter.value || undefined
    )
    aiItems.value = res.items || []
    Object.assign(aiSummary, res.summary)
  } catch (error: any) {
    ElMessage.error(error?.message || '加载 AI 学习库失败')
  } finally {
    aiLoading.value = false
  }
}

async function handleLearnFromChats() {
  aiLearning.value = true
  try {
    const res = await customerServiceApi.learnAiKnowledge()
    ElMessage.success(res.tip || `学习完成：新增 ${res.createdCount} 条，更新 ${res.updatedCount} 条`)
    await loadAiKnowledge()
  } catch (error: any) {
    ElMessage.error(error?.message || 'AI 学习失败，请确认已同步真实聊天并已启用 AI 模型配置')
  } finally {
    aiLearning.value = false
  }
}

function openKnowledgeEditor(item?: AiKnowledgeItem) {
  aiEditorForm.id = item?.id || ''
  aiEditorForm.category = item?.category || 'FAQ'
  aiEditorForm.title = item?.title || ''
  aiEditorForm.content = item?.content || ''
  aiEditorVisible.value = true
}

async function handleSaveKnowledge() {
  if (!aiEditorForm.title.trim() || !aiEditorForm.content.trim()) {
    ElMessage.warning('请填写标题和内容')
    return
  }
  aiSaving.value = true
  try {
    if (aiEditorForm.id) {
      await customerServiceApi.updateAiKnowledge(aiEditorForm.id, {
        category: aiEditorForm.category,
        title: aiEditorForm.title.trim(),
        content: aiEditorForm.content.trim()
      })
      ElMessage.success('学习条目已更新')
    } else {
      await customerServiceApi.createAiKnowledge({
        category: aiEditorForm.category,
        title: aiEditorForm.title.trim(),
        content: aiEditorForm.content.trim()
      })
      ElMessage.success('学习条目已新增')
    }
    aiEditorVisible.value = false
    await loadAiKnowledge()
  } catch (error: any) {
    ElMessage.error(error?.message || '保存失败')
  } finally {
    aiSaving.value = false
  }
}

async function toggleKnowledgeEnabled(item: AiKnowledgeItem, enabled: boolean) {
  try {
    await customerServiceApi.updateAiKnowledge(item.id, { enabled })
    if (item.enabled !== enabled) {
      item.enabled = enabled
      aiSummary.enabledCount = Math.max(
        0,
        aiSummary.enabledCount + (enabled ? 1 : -1)
      )
    }
  } catch (error: any) {
    ElMessage.error(error?.message || '切换状态失败')
  }
}

async function handleDeleteKnowledge(item: AiKnowledgeItem) {
  try {
    await ElMessageBox.confirm(`确定删除「${item.title}」吗？`, '删除学习条目', {
      type: 'warning'
    })
  } catch {
    return
  }
  try {
    await customerServiceApi.deleteAiKnowledge(item.id)
    ElMessage.success('已删除')
    await loadAiKnowledge()
  } catch (error: any) {
    ElMessage.error(error?.message || '删除失败')
  }
}

function getKnowledgeCategoryLabel(category: AiKnowledgeCategory): string {
  if (category === 'TONE_STYLE') return '语气风格'
  if (category === 'POLICY_RULE') return '服务红线'
  return '高频问答'
}

function getKnowledgeCategoryTag(
  category: AiKnowledgeCategory
): 'warning' | 'danger' | 'success' {
  if (category === 'TONE_STYLE') return 'warning'
  if (category === 'POLICY_RULE') return 'danger'
  return 'success'
}
</script>

<style scoped lang="scss">
.customer-service-page {
  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 18px;

    h2 {
      margin: 0 0 6px;
      color: #1f2937;
      font-size: 22px;
    }

    p {
      margin: 0;
      color: #667085;
      font-size: 14px;
    }
  }

  .header-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .filter-card,
  .table-card {
    border-radius: 8px;
  }

  .filter-card {
    margin-bottom: 16px;
  }

  .view-mode-bar {
    margin-bottom: 14px;
  }

  .filter-form {
    margin-bottom: -18px;
  }

  .keyword-input {
    width: 240px;
  }

  .filter-control {
    width: 140px;
  }

  .order-input {
    width: 200px;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 4px;
    line-height: 1.4;
  }

  .customer-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .meta-inline {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .primary-text {
    color: #1f2937;
    font-weight: 500;
  }

  .muted-text {
    color: #667085;
    font-size: 12px;
  }

  .dogs-text {
    color: #1e3a2f;
    font-size: 12px;
  }

  .link {
    color: #1677ff;
    font-weight: 600;
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }

  .pagination-wrap {
    display: flex;
    justify-content: flex-end;
    padding-top: 16px;
  }

  .drawer-body {
    min-height: 200px;
  }

  .detail-section {
    margin-bottom: 22px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }

  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .section-title {
    color: #1f2937;
    font-size: 15px;
    font-weight: 700;
  }

  .dog-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .bind-customer-box {
    margin-top: 12px;
    padding: 12px 14px;
    border: 1px dashed #d1d5db;
    border-radius: 8px;
    background: #f9fafb;
  }

  .bind-label {
    display: block;
    margin-bottom: 8px;
    color: #4b5563;
    font-size: 13px;
  }

  .bind-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .bind-select {
    flex: 1;
  }

  .chat-stream {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 14px;
    border: 1px solid #e5e7eb;
    border-radius: 10px;
    background: #f8fafc;
    max-height: 58vh;
    overflow-y: auto;
  }

  .chat-row {
    display: flex;
  }

  .chat-row--inbound {
    justify-content: flex-start;

    .chat-bubble {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      color: #1f2937;
    }
  }

  .chat-row--outbound {
    justify-content: flex-end;

    .chat-meta {
      justify-content: flex-end;
    }

    .chat-bubble {
      background: #dcfce7;
      border: 1px solid #bbf7d0;
      color: #14532d;
    }
  }

  .chat-row--system {
    justify-content: center;
  }

  .chat-system-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    border-radius: 999px;
    background: #e5e7eb;
    color: #4b5563;
    font-size: 12px;
  }

  .chat-system-time {
    color: #6b7280;
    font-size: 11px;
  }

  .chat-bubble-wrap {
    max-width: 82%;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .chat-meta {
    display: flex;
    gap: 8px;
    font-size: 12px;
    color: #6b7280;
  }

  .chat-bubble {
    padding: 10px 14px;
    border-radius: 10px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .raw-payload {
    max-height: 180px;
    margin: 6px 0 0;
    padding: 8px;
    overflow: auto;
    border-radius: 6px;
    background: #111827;
    color: #d1d5db;
    font-size: 11px;
    line-height: 1.45;
  }
}
.ai-alert {
  margin-bottom: 14px;
}

.ai-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  background: #f9fafb;
  border-radius: 8px;
  margin-bottom: 14px;
}

.ai-summary-metrics {
  display: flex;
  gap: 16px;
  font-size: 13px;
  color: #4b5563;

  b {
    color: #111827;
  }
}

.ai-summary-actions {
  display: flex;
  gap: 8px;
}

.ai-filter-row {
  margin-bottom: 14px;
}

.ai-knowledge-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-knowledge-card {
  border-radius: 8px;

  &.disabled {
    opacity: 0.58;
  }
}

.ai-k-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}

.ai-k-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.ai-k-title {
  font-weight: 600;
  color: #111827;
  font-size: 14px;
}

.ai-k-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.ai-k-content {
  font-size: 13px;
  color: #374151;
  line-height: 1.6;
  white-space: pre-wrap;
}

.ai-k-meta {
  margin-top: 8px;
  font-size: 12px;
  color: #9ca3af;
}
</style>
