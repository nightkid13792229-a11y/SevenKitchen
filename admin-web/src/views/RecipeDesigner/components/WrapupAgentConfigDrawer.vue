<template>
  <el-drawer
    v-model="visible"
    :title="drawerTitle"
    size="620px"
    destroy-on-close
    append-to-body
    :close-on-click-modal="false"
  >
    <div v-loading="loading" class="wrapup-agent-cfg">
      <section v-if="inputContextHints.length > 0" class="cfg-section">
        <div class="cfg-section__head">
          <h3>后台自动提供给 AI 的资料</h3>
        </div>
        <ul class="cfg-context-list">
          <li v-for="hint in inputContextHints" :key="hint">{{ hint }}</li>
        </ul>
      </section>

      <section class="cfg-section">
        <div class="cfg-section__head">
          <h3>模型与连接</h3>
          <el-tag
            size="small"
            :type="providerForm.enabled ? 'success' : 'info'"
            effect="plain"
          >
            {{ providerForm.enabled ? '独立配置已启用' : '沿用默认配置' }}
          </el-tag>
        </div>

        <el-form label-width="104px" size="default" class="cfg-form">
          <el-form-item label="启用独立配置">
            <el-switch v-model="providerForm.enabled" />
            <span class="cfg-tip">关闭时自动沿用后台已有默认模型与密钥</span>
          </el-form-item>

          <template v-if="providerForm.enabled">
            <el-form-item label="模型">
              <el-input
                v-model="providerForm.model"
                placeholder="例如：deepseek-flash"
              />
            </el-form-item>

            <el-form-item label="Base URL">
              <el-input
                v-model="providerForm.baseUrl"
                placeholder="https://api.deepseek.com"
              />
            </el-form-item>

            <el-form-item label="API Key">
              <el-input
                v-model="providerForm.apiKey"
                type="password"
                show-password
                autocomplete="new-password"
                :placeholder="apiKeyPlaceholder"
              />
            </el-form-item>

            <el-form-item label="超时毫秒">
              <el-input-number
                v-model="providerForm.requestTimeoutMs"
                :min="5000"
                :max="300000"
                :step="5000"
                controls-position="right"
              />
              <el-button
                class="cfg-test-btn"
                size="small"
                :loading="testing"
                :disabled="saving"
                @click="handleTest"
              >测试连接</el-button>
            </el-form-item>
          </template>
        </el-form>
      </section>

      <section v-if="inputContextHints.length > 0" class="cfg-section">
        <div class="cfg-section__head">
          <h3>后台自动提供给 AI 的资料</h3>
        </div>
        <ul class="cfg-context-list">
          <li v-for="hint in inputContextHints" :key="hint">{{ hint }}</li>
        </ul>
      </section>

      <section class="cfg-section">
        <div class="cfg-section__head">
          <div class="cfg-section__title-row">
            <h3>系统提示词</h3>
            <el-tag
              size="small"
              :type="promptConfig?.isCustomized ? 'warning' : 'info'"
              effect="plain"
            >
              {{ promptConfig?.isCustomized ? '已自定义' : '系统默认' }}
            </el-tag>
          </div>
          <el-button
            size="small"
            text
            type="primary"
            :disabled="saving || resetting || !promptConfig?.isCustomized"
            :loading="resetting"
            @click="handleResetPrompt"
          >恢复默认提示词</el-button>
        </div>

        <el-input
          v-model="promptDraft"
          type="textarea"
          :autosize="{ minRows: 10, maxRows: 24 }"
          maxlength="20000"
          show-word-limit
          placeholder="请输入该 Agent 的系统提示词"
        />
      </section>
    </div>

    <template #footer>
      <div class="cfg-footer">
        <el-button :disabled="saving" @click="visible = false">取消</el-button>
        <el-button
          :loading="saving && !regenerateAfterSave"
          :disabled="loading || saving"
          @click="handleSave(false)"
        >仅保存</el-button>
        <el-button
          type="primary"
          :loading="saving && regenerateAfterSave"
          :disabled="loading || saving"
          @click="handleSave(true)"
        >保存并立即重新生成</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { nutritionGovernanceApi } from '@/api/nutritionGovernance'
import type {
  AgentPromptConfig,
  AgentProviderSettings
} from '@/types/nutritionGovernance'

const props = defineProps<{
  promptPurpose: string
  providerPurpose: string
  title?: string
}>()

const visible = defineModel<boolean>({ default: false })

const emit = defineEmits<{
  (e: 'saved'): void
  (e: 'saved-and-regenerate'): void
}>()

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const resetting = ref(false)
const regenerateAfterSave = ref(false)

const providerSettings = ref<AgentProviderSettings | null>(null)
const promptConfig = ref<AgentPromptConfig | null>(null)
const promptDraft = ref('')

const providerForm = reactive({
  enabled: false,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-flash',
  reviewModel: 'deepseek-v4-pro',
  apiKey: '',
  maxConcurrency: 1,
  requestTimeoutMs: 60000,
  retryCount: 2
})

const drawerTitle = computed(
  () => props.title || `${promptConfig.value?.label || 'Agent'} 配置调试`
)

const inputContextHints = computed<string[]>(() => {
  if (props.promptPurpose === 'RECIPE_NAMING_ORDER') {
    return [
      '核心食材分组（主蛋白、主碳水、核心蔬果）：已按占比排序并转为通俗肉名，自动剔除内脏、油脂、坚果、食盐与补剂',
      '低脂自动判定：按配方实测脂肪与水分自动给出是否满足「低脂」条件的标记',
      '避重名单：同订单其他食谱（含草稿）、该犬历史定制食谱，以及点「换一批」时刚看过的候选名',
      '硬校验底线：最多 12 字、严禁竖线、自动拦截医疗与调理禁用词；未达低脂标准时自动拦掉「低脂/轻脂」'
    ]
  }
  if (props.promptPurpose === 'RECIPE_NAMING_CATALOG') {
    return [
      '配方原料清单与占比、能量密度、水分、干物质蛋白与脂肪、适用生命阶段',
      '在架产品线避重名单、12 字硬上限与合规禁用词表'
    ]
  }
  return []
})

const apiKeyPlaceholder = computed(() => {
  if (!providerSettings.value?.apiKeyConfigured) {
    return '填写专用 API Key（或保持关闭独立配置以沿用默认）'
  }
  return providerSettings.value.apiKeyLast4
    ? `已配置（尾号 ${providerSettings.value.apiKeyLast4}），留空则保留现有密钥`
    : '已配置，留空则保留现有密钥'
})

async function loadConfig() {
  if (!props.promptPurpose) return
  loading.value = true
  try {
    const [provider, prompt] = await Promise.all([
      nutritionGovernanceApi.getAgentSettings(props.providerPurpose),
      nutritionGovernanceApi.getAgentPrompt(props.promptPurpose)
    ])
    providerSettings.value = provider
    promptConfig.value = prompt
    promptDraft.value = prompt.systemPrompt

    providerForm.enabled = Boolean(provider?.enabled)
    providerForm.baseUrl = provider?.baseUrl || 'https://api.deepseek.com'
    providerForm.model = provider?.model || 'deepseek-flash'
    providerForm.reviewModel = provider?.reviewModel || 'deepseek-v4-pro'
    providerForm.apiKey = ''
    providerForm.maxConcurrency = provider?.maxConcurrency ?? 1
    providerForm.requestTimeoutMs = provider?.requestTimeoutMs ?? 60000
    providerForm.retryCount = provider?.retryCount ?? 2
  } catch (error: any) {
    if (!error?.__apiErrorToasted) {
      ElMessage.error(error?.message || '加载 Agent 配置失败')
    }
  } finally {
    loading.value = false
  }
}

function buildProviderPayload() {
  const payload: Record<string, any> = {
    enabled: providerForm.enabled,
    baseUrl: providerForm.baseUrl.trim() || 'https://api.deepseek.com',
    model: providerForm.model.trim() || 'deepseek-flash',
    reviewModel: providerForm.reviewModel.trim() || 'deepseek-v4-pro',
    maxConcurrency: providerForm.maxConcurrency,
    requestTimeoutMs: providerForm.requestTimeoutMs,
    retryCount: providerForm.retryCount
  }
  if (providerForm.apiKey.trim()) {
    payload.apiKey = providerForm.apiKey.trim()
  }
  return payload
}

async function handleTest() {
  testing.value = true
  try {
    await nutritionGovernanceApi.updateAgentSettings(
      buildProviderPayload(),
      props.providerPurpose
    )
    const result = await nutritionGovernanceApi.testAgentSettings(
      props.providerPurpose
    )
    if (result?.ok) {
      ElMessage.success(
        result.model ? `连接测试通过（${result.model}）` : '连接测试通过'
      )
    } else {
      ElMessage.warning('连接测试未通过')
    }
  } catch (error: any) {
    if (!error?.__apiErrorToasted) {
      ElMessage.error(error?.message || '连接测试失败')
    }
  } finally {
    testing.value = false
  }
}

async function handleResetPrompt() {
  try {
    await ElMessageBox.confirm(
      '确认恢复为系统默认提示词吗？当前自定义内容会被清除。',
      '恢复默认提示词',
      {
        type: 'warning',
        confirmButtonText: '恢复默认',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  resetting.value = true
  try {
    const reset = await nutritionGovernanceApi.resetAgentPrompt(
      props.promptPurpose
    )
    promptConfig.value = reset
    promptDraft.value = reset.systemPrompt
    ElMessage.success('已恢复系统默认提示词')
  } catch (error: any) {
    if (!error?.__apiErrorToasted) {
      ElMessage.error(error?.message || '恢复默认失败')
    }
  } finally {
    resetting.value = false
  }
}

async function handleSave(triggerRegenerate: boolean) {
  const promptText = promptDraft.value.trim()
  if (!promptText) {
    ElMessage.warning('系统提示词不能为空')
    return
  }

  saving.value = true
  regenerateAfterSave.value = triggerRegenerate
  try {
    // 1. 仅当启用独立配置，或原先已启用现在关闭时，才写入 provider 配置
    const shouldSaveProvider =
      providerForm.enabled || Boolean(providerSettings.value?.enabled)
    if (shouldSaveProvider) {
      providerSettings.value = await nutritionGovernanceApi.updateAgentSettings(
        buildProviderPayload(),
        props.providerPurpose
      )
    }

    // 2. 保存提示词（若与默认一致且原本未自定义，则不必多余建自定义行）
    const defaultPrompt = (promptConfig.value?.defaultSystemPrompt ?? '').trim()
    if (promptText !== defaultPrompt || promptConfig.value?.isCustomized) {
      promptConfig.value = await nutritionGovernanceApi.updateAgentPrompt(
        props.promptPurpose,
        promptText
      )
    }

    ElMessage.success(
      triggerRegenerate ? '配置已保存，正在重新生成…' : '配置已保存'
    )
    visible.value = false
    if (triggerRegenerate) {
      emit('saved-and-regenerate')
    } else {
      emit('saved')
    }
  } catch (error: any) {
    if (!error?.__apiErrorToasted) {
      ElMessage.error(error?.message || '保存配置失败')
    }
  } finally {
    saving.value = false
    regenerateAfterSave.value = false
  }
}

watch(
  () => [visible.value, props.promptPurpose, props.providerPurpose] as const,
  ([open]) => {
    if (open) void loadConfig()
  }
)
</script>

<style scoped>
.wrapup-agent-cfg {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding-bottom: 12px;
}

.cfg-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cfg-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.cfg-section__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cfg-section h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.cfg-tip {
  margin-left: 10px;
  font-size: 12px;
  color: #909399;
}

.cfg-context-list {
  margin: 0;
  padding: 10px 14px 10px 26px;
  background: #f5f7fa;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.7;
  color: #606266;
}

.cfg-test-btn {
  margin-left: 10px;
}

.cfg-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
