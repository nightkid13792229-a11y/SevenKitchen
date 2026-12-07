<template>
  <el-drawer
    v-model="visible"
    :title="drawerTitle"
    :size="hasStructuredSettings ? '700px' : '620px'"
    destroy-on-close
    append-to-body
    :close-on-click-modal="false"
  >
    <div v-loading="loading" class="wrapup-agent-cfg">
      <!-- 1. 模型与生成参数 -->
      <section class="cfg-section">
        <div class="cfg-section__head">
          <h3>{{ hasStructuredSettings ? '模型与生成参数' : '模型与连接' }}</h3>
          <el-tag
            size="small"
            :type="providerForm.enabled ? 'success' : 'info'"
            effect="plain"
          >
            {{ providerForm.enabled ? '独立配置已启用' : '沿用默认配置' }}
          </el-tag>
        </div>

        <el-form label-width="110px" size="default" class="cfg-form">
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
                :max="180000"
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

          <template v-if="hasRationaleSettings">
            <el-form-item label="表达风格">
              <div class="cfg-style-row">
                <el-radio-group
                  :model-value="temperaturePreset"
                  size="small"
                  @update:model-value="applyTemperaturePreset"
                >
                  <el-radio-button value="steady">严谨稳重</el-radio-button>
                  <el-radio-button value="balanced">平衡自然</el-radio-button>
                  <el-radio-button value="warm">温暖灵活</el-radio-button>
                </el-radio-group>
                <el-input-number
                  v-model="rationaleForm.temperature"
                  :min="0.1"
                  :max="1.0"
                  :step="0.05"
                  :precision="2"
                  size="small"
                  controls-position="right"
                  class="cfg-temp-input"
                />
              </div>
            </el-form-item>

            <el-form-item label="深度思考">
              <el-switch v-model="rationaleForm.enableThinking" />
              <span class="cfg-tip">
                默认关闭以保速度；开启后分析更深入，但生成耗时明显增加
              </span>
            </el-form-item>

            <el-form-item label="不合规自动重试">
              <el-input-number
                v-model="rationaleForm.maxRetries"
                :min="0"
                :max="3"
                :step="1"
                controls-position="right"
              />
              <span class="cfg-tip">次（字数不符或命中禁用词时自动带原因重写）</span>
            </el-form-item>
          </template>

          <template v-else-if="hasCopywritingSettings">
            <el-form-item label="表达风格">
              <div class="cfg-style-row">
                <el-radio-group
                  :model-value="copyTemperaturePreset"
                  size="small"
                  @update:model-value="applyCopyTemperaturePreset"
                >
                  <el-radio-button value="steady">严谨平实</el-radio-button>
                  <el-radio-button value="balanced">平衡自然</el-radio-button>
                  <el-radio-button value="warm">灵动生动</el-radio-button>
                </el-radio-group>
                <el-input-number
                  v-model="copywritingForm.temperature"
                  :min="0.1"
                  :max="1.0"
                  :step="0.05"
                  :precision="2"
                  size="small"
                  controls-position="right"
                  class="cfg-temp-input"
                />
              </div>
            </el-form-item>

            <el-form-item label="深度思考">
              <el-switch v-model="copywritingForm.enableThinking" />
              <span class="cfg-tip">默认关闭以保响应速度</span>
            </el-form-item>

            <el-form-item label="不合规自动重试">
              <el-input-number
                v-model="copywritingForm.maxRetries"
                :min="0"
                :max="3"
                :step="1"
                controls-position="right"
              />
              <span class="cfg-tip">次（命中法规禁用词或超字数时自动重写）</span>
            </el-form-item>
          </template>
        </el-form>
      </section>

      <!-- 2. 参考资料范围（设计思路专属） -->
      <section v-if="hasRationaleSettings" class="cfg-section">
        <div class="cfg-section__head">
          <h3>参考资料范围</h3>
          <span class="cfg-head-note">勾选决定本次生成把哪些事实喂给 AI</span>
        </div>

        <div class="cfg-source-grid">
          <label
            v-for="item in DATA_SOURCE_OPTIONS"
            :key="item.key"
            class="cfg-source-card"
            :class="{ 'is-checked': rationaleForm.dataSources[item.key] }"
          >
            <el-checkbox v-model="rationaleForm.dataSources[item.key]">
              <span class="cfg-source-card__title">{{ item.label }}</span>
            </el-checkbox>
            <span class="cfg-source-card__desc">{{ item.desc }}</span>
          </label>
        </div>
      </section>

      <!-- 3. 字数与合规底线（设计思路专属） -->
      <section v-if="hasRationaleSettings" class="cfg-section">
        <div class="cfg-section__head">
          <h3>字数与合规底线</h3>
          <span class="cfg-head-note">命中禁用词或超出字数范围将自动触发重写</span>
        </div>

        <el-form label-width="110px" size="default" class="cfg-form">
          <el-form-item label="字数硬校验">
            <div class="cfg-range-row">
              <el-input-number
                v-model="rationaleForm.minLength"
                :min="50"
                :max="1500"
                :step="10"
                size="small"
                controls-position="right"
              />
              <span class="cfg-range-sep">至</span>
              <el-input-number
                v-model="rationaleForm.maxLength"
                :min="150"
                :max="2000"
                :step="50"
                size="small"
                controls-position="right"
              />
              <span class="cfg-tip">字（上限 2000 字）</span>
            </div>
          </el-form-item>

          <el-form-item label="功效禁用词">
            <div class="cfg-words-box">
              <div class="cfg-words-list">
                <el-tag
                  v-for="word in rationaleForm.forbiddenClaims"
                  :key="word"
                  size="small"
                  type="danger"
                  effect="plain"
                  closable
                  @close="removeWord('forbiddenClaims', word)"
                >
                  {{ word }}
                </el-tag>
                <span
                  v-if="rationaleForm.forbiddenClaims.length === 0"
                  class="cfg-words-empty"
                >暂无禁用词</span>
              </div>
              <div class="cfg-words-add">
                <el-input
                  v-model="newClaimWord"
                  size="small"
                  placeholder="输入功效禁用词，回车添加"
                  maxlength="40"
                  @keyup.enter="addWord('forbiddenClaims')"
                />
                <el-button
                  size="small"
                  @click="addWord('forbiddenClaims')"
                >添加</el-button>
              </div>
            </div>
          </el-form-item>

          <el-form-item label="内部术语屏蔽词">
            <div class="cfg-words-box">
              <div class="cfg-words-list">
                <el-tag
                  v-for="word in rationaleForm.forbiddenInternalTerms"
                  :key="word"
                  size="small"
                  type="warning"
                  effect="plain"
                  closable
                  @close="removeWord('forbiddenInternalTerms', word)"
                >
                  {{ word }}
                </el-tag>
                <span
                  v-if="rationaleForm.forbiddenInternalTerms.length === 0"
                  class="cfg-words-empty"
                >暂无屏蔽词</span>
              </div>
              <div class="cfg-words-add">
                <el-input
                  v-model="newInternalWord"
                  size="small"
                  placeholder="输入内部术语，回车添加"
                  maxlength="40"
                  @keyup.enter="addWord('forbiddenInternalTerms')"
                />
                <el-button
                  size="small"
                  @click="addWord('forbiddenInternalTerms')"
                >添加</el-button>
              </div>
            </div>
          </el-form-item>
        </el-form>
      </section>

      <!-- 3B. 字数与合规底线（产品线文案专属） -->
      <section v-if="hasCopywritingSettings" class="cfg-section">
        <div class="cfg-section__head">
          <h3>字数与合规底线</h3>
          <span class="cfg-head-note">遵守《宠物饲料标签规定》，命中禁用词将自动重写</span>
        </div>

        <el-form label-width="110px" size="default" class="cfg-form">
          <el-form-item label="卖点字数上限">
            <div class="cfg-range-row">
              <el-input-number
                v-model="copywritingForm.sellingPointMaxLength"
                :min="12"
                :max="60"
                :step="2"
                size="small"
                controls-position="right"
              />
              <span class="cfg-tip">字（推荐 24–30 字，卡片一行美观展示）</span>
            </div>
          </el-form-item>

          <el-form-item label="详细说明字数">
            <div class="cfg-range-row">
              <el-input-number
                v-model="copywritingForm.descriptionMinLength"
                :min="40"
                :max="320"
                :step="10"
                size="small"
                controls-position="right"
              />
              <span class="cfg-range-sep">至</span>
              <el-input-number
                v-model="copywritingForm.descriptionMaxLength"
                :min="80"
                :max="400"
                :step="10"
                size="small"
                controls-position="right"
              />
              <span class="cfg-tip">字</span>
            </div>
          </el-form-item>

          <el-form-item label="功效禁用词">
            <div class="cfg-words-box">
              <div class="cfg-words-list">
                <el-tag
                  v-for="word in copywritingForm.forbiddenClaims"
                  :key="word"
                  size="small"
                  type="danger"
                  effect="plain"
                  closable
                  @close="removeCopyWord('forbiddenClaims', word)"
                >
                  {{ word }}
                </el-tag>
                <span
                  v-if="copywritingForm.forbiddenClaims.length === 0"
                  class="cfg-words-empty"
                >暂无禁用词</span>
              </div>
              <div class="cfg-words-add">
                <el-input
                  v-model="newClaimWord"
                  size="small"
                  placeholder="输入功效禁用词，回车添加"
                  maxlength="40"
                  @keyup.enter="addCopyWord('forbiddenClaims')"
                />
                <el-button
                  size="small"
                  @click="addCopyWord('forbiddenClaims')"
                >添加</el-button>
              </div>
            </div>
          </el-form-item>

          <el-form-item label="内部术语屏蔽词">
            <div class="cfg-words-box">
              <div class="cfg-words-list">
                <el-tag
                  v-for="word in copywritingForm.forbiddenInternalTerms"
                  :key="word"
                  size="small"
                  type="warning"
                  effect="plain"
                  closable
                  @close="removeCopyWord('forbiddenInternalTerms', word)"
                >
                  {{ word }}
                </el-tag>
                <span
                  v-if="copywritingForm.forbiddenInternalTerms.length === 0"
                  class="cfg-words-empty"
                >暂无屏蔽词</span>
              </div>
              <div class="cfg-words-add">
                <el-input
                  v-model="newInternalWord"
                  size="small"
                  placeholder="输入内部术语，回车添加"
                  maxlength="40"
                  @keyup.enter="addCopyWord('forbiddenInternalTerms')"
                />
                <el-button
                  size="small"
                  @click="addCopyWord('forbiddenInternalTerms')"
                >添加</el-button>
              </div>
            </div>
          </el-form-item>
        </el-form>
      </section>

      <!-- 4. 写作规范提示词 -->
      <section class="cfg-section">
        <div class="cfg-section__head">
          <div class="cfg-section__title-row">
            <h3>{{ hasStructuredSettings ? '写作规范提示词' : '系统提示词' }}</h3>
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
            :disabled="saving || resetting || !canResetConfig"
            :loading="resetting"
            @click="handleResetPrompt"
          >{{ hasStructuredSettings ? '恢复全部默认配置' : '恢复默认提示词' }}</el-button>
        </div>

        <el-alert
          v-if="promptConfig?.runtimeGuardrailNote"
          type="info"
          :closable="false"
          show-icon
          :title="promptConfig.runtimeGuardrailNote"
          class="cfg-guardrail-alert"
        />

        <el-input
          v-model="promptDraft"
          type="textarea"
          :autosize="{ minRows: 10, maxRows: 24 }"
          maxlength="20000"
          show-word-limit
          placeholder="请输入该 Agent 的写作规范与系统提示词"
        />
      </section>
    </div>

    <template #footer>
      <div class="cfg-footer">
        <el-button :disabled="saving" @click="visible = false">取消</el-button>
        <el-button
          :type="showRegenerate ? 'default' : 'primary'"
          :loading="saving && !regenerateAfterSave"
          :disabled="loading || saving"
          @click="handleSave(false)"
        >{{ showRegenerate ? '仅保存' : '保存' }}</el-button>
        <el-button
          v-if="showRegenerate"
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
  AgentProviderSettings,
  DesignRationaleDataSources,
  DesignRationaleSettings,
  RecipeCopywritingSettings
} from '@/types/nutritionGovernance'

const props = withDefaults(
  defineProps<{
    promptPurpose: string
    providerPurpose: string
    title?: string
    showRegenerate?: boolean
  }>(),
  {
    showRegenerate: true
  }
)

const visible = defineModel<boolean>({ default: false })

const emit = defineEmits<{
  (e: 'saved'): void
  (e: 'saved-and-regenerate'): void
}>()

const DATA_SOURCE_OPTIONS: Array<{
  key: keyof DesignRationaleDataSources
  label: string
  desc: string
}> = [
  {
    key: 'dogAndHealth',
    label: '爱犬档案与健康记录',
    desc: '品种、月龄、体重、体况、过敏明细、病史与最近就诊/体检结论'
  },
  {
    key: 'ownerQuestionnaire',
    label: '本单顾客问卷与备注',
    desc: '体重目标、过敏/忌口/喜好、肠胃与换粮说明（含“其他”补充）'
  },
  {
    key: 'recipeAndNutrition',
    label: '最终配方与实际营养指标',
    desc: '食谱名、食材分类/生熟/占比、中文补剂、实际宏量比例与评估明细'
  },
  {
    key: 'planAndSelection',
    label: '设计方案与选材理由',
    desc: '设计对话确认的方案与选材依据（自动过滤已删食材，避免串味）'
  },
  {
    key: 'otherRecipes',
    label: '同单其他食谱与历史食谱',
    desc: '多份定制时自动写出本份与同单其他餐的蛋白或风味轮换关系'
  },
  {
    key: 'feedingReference',
    label: '每日喂食参考',
    desc: '每日目标热量、餐数与换算参考克数，便于把握整体喂养节奏'
  }
]

function createEmptyRationaleSettings(): DesignRationaleSettings {
  return {
    temperature: 0.45,
    enableThinking: false,
    maxRetries: 1,
    minLength: 180,
    maxLength: 800,
    forbiddenClaims: [],
    forbiddenInternalTerms: [],
    dataSources: {
      dogAndHealth: true,
      ownerQuestionnaire: true,
      recipeAndNutrition: true,
      planAndSelection: true,
      otherRecipes: true,
      feedingReference: true
    }
  }
}

function createEmptyCopywritingSettings(): RecipeCopywritingSettings {
  return {
    temperature: 0.4,
    enableThinking: false,
    maxRetries: 1,
    sellingPointMaxLength: 30,
    descriptionMinLength: 80,
    descriptionMaxLength: 180,
    forbiddenClaims: [],
    forbiddenInternalTerms: []
  }
}

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const resetting = ref(false)
const regenerateAfterSave = ref(false)

const providerSettings = ref<AgentProviderSettings | null>(null)
const promptConfig = ref<AgentPromptConfig | null>(null)
const promptDraft = ref('')
const rationaleForm = reactive<DesignRationaleSettings>(
  createEmptyRationaleSettings()
)
const copywritingForm = reactive<RecipeCopywritingSettings>(
  createEmptyCopywritingSettings()
)
const newClaimWord = ref('')
const newInternalWord = ref('')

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

const hasRationaleSettings = computed(
  () =>
    props.promptPurpose === 'RECIPE_DESIGN_RATIONALE' &&
    Boolean(promptConfig.value?.settings)
)

const hasCopywritingSettings = computed(
  () =>
    props.promptPurpose === 'RECIPE_COPYWRITING' &&
    Boolean(promptConfig.value?.settings)
)

const hasStructuredSettings = computed(
  () => hasRationaleSettings.value || hasCopywritingSettings.value
)

const drawerTitle = computed(
  () => props.title || `${promptConfig.value?.label || 'Agent'} 配置调试`
)

const temperaturePreset = computed(() => {
  const t = rationaleForm.temperature
  if (Math.abs(t - 0.3) < 0.03) return 'steady'
  if (Math.abs(t - 0.45) < 0.03) return 'balanced'
  if (Math.abs(t - 0.7) < 0.03) return 'warm'
  return ''
})

function applyTemperaturePreset(preset: string | number | boolean | undefined) {
  if (preset === 'steady') rationaleForm.temperature = 0.3
  else if (preset === 'balanced') rationaleForm.temperature = 0.45
  else if (preset === 'warm') rationaleForm.temperature = 0.7
}

const copyTemperaturePreset = computed(() => {
  const t = copywritingForm.temperature
  if (Math.abs(t - 0.25) < 0.03) return 'steady'
  if (Math.abs(t - 0.4) < 0.03) return 'balanced'
  if (Math.abs(t - 0.65) < 0.03) return 'warm'
  return ''
})

function applyCopyTemperaturePreset(preset: string | number | boolean | undefined) {
  if (preset === 'steady') copywritingForm.temperature = 0.25
  else if (preset === 'balanced') copywritingForm.temperature = 0.4
  else if (preset === 'warm') copywritingForm.temperature = 0.65
}

function hydrateCopywritingForm(
  settings: RecipeCopywritingSettings | null | undefined
) {
  const next = settings ?? createEmptyCopywritingSettings()
  copywritingForm.temperature = next.temperature
  copywritingForm.enableThinking = Boolean(next.enableThinking)
  copywritingForm.maxRetries = next.maxRetries
  copywritingForm.sellingPointMaxLength = next.sellingPointMaxLength
  copywritingForm.descriptionMinLength = next.descriptionMinLength
  copywritingForm.descriptionMaxLength = next.descriptionMaxLength
  copywritingForm.forbiddenClaims = [...(next.forbiddenClaims ?? [])]
  copywritingForm.forbiddenInternalTerms = [
    ...(next.forbiddenInternalTerms ?? [])
  ]
}

function snapshotCopywritingForm(): RecipeCopywritingSettings {
  return {
    temperature: Number(copywritingForm.temperature),
    enableThinking: Boolean(copywritingForm.enableThinking),
    maxRetries: Number(copywritingForm.maxRetries),
    sellingPointMaxLength: Number(copywritingForm.sellingPointMaxLength),
    descriptionMinLength: Number(copywritingForm.descriptionMinLength),
    descriptionMaxLength: Number(copywritingForm.descriptionMaxLength),
    forbiddenClaims: [...copywritingForm.forbiddenClaims],
    forbiddenInternalTerms: [...copywritingForm.forbiddenInternalTerms]
  }
}

function addCopyWord(target: 'forbiddenClaims' | 'forbiddenInternalTerms') {
  const inputRef = target === 'forbiddenClaims' ? newClaimWord : newInternalWord
  const raw = inputRef.value.trim()
  if (!raw) return
  const parts = raw
    .split(/[、,，\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  const list = copywritingForm[target]
  for (const word of parts) {
    if (!list.includes(word) && list.length < 120) {
      list.push(word)
    }
  }
  inputRef.value = ''
}

function removeCopyWord(
  target: 'forbiddenClaims' | 'forbiddenInternalTerms',
  word: string
) {
  copywritingForm[target] = copywritingForm[target].filter(
    (item) => item !== word
  )
}

function hydrateRationaleForm(settings: DesignRationaleSettings | null | undefined) {
  const next = settings ?? createEmptyRationaleSettings()
  rationaleForm.temperature = next.temperature
  rationaleForm.enableThinking = Boolean(next.enableThinking)
  rationaleForm.maxRetries = next.maxRetries
  rationaleForm.minLength = next.minLength
  rationaleForm.maxLength = next.maxLength
  rationaleForm.forbiddenClaims = [...(next.forbiddenClaims ?? [])]
  rationaleForm.forbiddenInternalTerms = [...(next.forbiddenInternalTerms ?? [])]
  rationaleForm.dataSources = {
    dogAndHealth: Boolean(next.dataSources?.dogAndHealth ?? true),
    ownerQuestionnaire: Boolean(next.dataSources?.ownerQuestionnaire ?? true),
    recipeAndNutrition: Boolean(next.dataSources?.recipeAndNutrition ?? true),
    planAndSelection: Boolean(next.dataSources?.planAndSelection ?? true),
    otherRecipes: Boolean(next.dataSources?.otherRecipes ?? true),
    feedingReference: Boolean(next.dataSources?.feedingReference ?? true)
  }
}

function snapshotRationaleForm(): DesignRationaleSettings {
  return {
    temperature: Number(rationaleForm.temperature),
    enableThinking: Boolean(rationaleForm.enableThinking),
    maxRetries: Number(rationaleForm.maxRetries),
    minLength: Number(rationaleForm.minLength),
    maxLength: Number(rationaleForm.maxLength),
    forbiddenClaims: [...rationaleForm.forbiddenClaims],
    forbiddenInternalTerms: [...rationaleForm.forbiddenInternalTerms],
    dataSources: { ...rationaleForm.dataSources }
  }
}

const isRationaleSettingsDirtyFromDefault = computed(() => {
  if (!hasRationaleSettings.value || !promptConfig.value?.defaultSettings) {
    return false
  }
  return (
    JSON.stringify(snapshotRationaleForm()) !==
    JSON.stringify(promptConfig.value.defaultSettings)
  )
})

const isCopywritingSettingsDirtyFromDefault = computed(() => {
  if (!hasCopywritingSettings.value || !promptConfig.value?.defaultSettings) {
    return false
  }
  return (
    JSON.stringify(snapshotCopywritingForm()) !==
    JSON.stringify(promptConfig.value.defaultSettings)
  )
})

const canResetConfig = computed(() => {
  if (promptConfig.value?.isCustomized) return true
  const defaultPrompt = (promptConfig.value?.defaultSystemPrompt ?? '').trim()
  if (promptDraft.value.trim() !== defaultPrompt) return true
  return (
    isRationaleSettingsDirtyFromDefault.value ||
    isCopywritingSettingsDirtyFromDefault.value
  )
})

const apiKeyPlaceholder = computed(() => {
  if (!providerSettings.value?.apiKeyConfigured) {
    return '填写专用 API Key（或保持关闭独立配置以沿用默认）'
  }
  return providerSettings.value.apiKeyLast4
    ? `已配置（尾号 ${providerSettings.value.apiKeyLast4}），留空则保留现有密钥`
    : '已配置，留空则保留现有密钥'
})

function addWord(target: 'forbiddenClaims' | 'forbiddenInternalTerms') {
  const inputRef = target === 'forbiddenClaims' ? newClaimWord : newInternalWord
  const raw = inputRef.value.trim()
  if (!raw) return
  const parts = raw
    .split(/[、,，\n]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  const list = rationaleForm[target]
  for (const word of parts) {
    if (!list.includes(word) && list.length < 100) {
      list.push(word)
    }
  }
  inputRef.value = ''
}

function removeWord(
  target: 'forbiddenClaims' | 'forbiddenInternalTerms',
  word: string
) {
  rationaleForm[target] = rationaleForm[target].filter((item) => item !== word)
}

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
    if (props.promptPurpose === 'RECIPE_COPYWRITING') {
      hydrateCopywritingForm(prompt.settings as RecipeCopywritingSettings | null)
    } else {
      hydrateRationaleForm(prompt.settings as DesignRationaleSettings | null)
    }
    newClaimWord.value = ''
    newInternalWord.value = ''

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
      hasStructuredSettings.value
        ? '确认恢复全部默认配置吗？自定义提示词、参数、字数范围和词表都会恢复为系统默认。'
        : '确认恢复为系统默认提示词吗？当前自定义内容会被清除。',
      hasStructuredSettings.value ? '恢复全部默认配置' : '恢复默认提示词',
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
    if (props.promptPurpose === 'RECIPE_COPYWRITING') {
      hydrateCopywritingForm(reset.settings as RecipeCopywritingSettings | null)
    } else {
      hydrateRationaleForm(reset.settings as DesignRationaleSettings | null)
    }
    ElMessage.success(
      hasStructuredSettings.value ? '已恢复全部默认配置' : '已恢复系统默认提示词'
    )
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
    ElMessage.warning('写作规范提示词不能为空')
    return
  }
  if (
    hasRationaleSettings.value &&
    rationaleForm.maxLength < rationaleForm.minLength + 50
  ) {
    ElMessage.warning('最多字数至少要大于最少字数 50 字')
    return
  }
  if (
    hasCopywritingSettings.value &&
    copywritingForm.descriptionMaxLength < copywritingForm.descriptionMinLength + 40
  ) {
    ElMessage.warning('详细说明最多字数至少要大于最少字数 40 字')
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

    // 2. 保存提示词与结构化配置
    const defaultPrompt = (promptConfig.value?.defaultSystemPrompt ?? '').trim()
    const shouldSavePromptOrSettings =
      promptText !== defaultPrompt ||
      isRationaleSettingsDirtyFromDefault.value ||
      isCopywritingSettingsDirtyFromDefault.value ||
      Boolean(promptConfig.value?.isCustomized)
    if (shouldSavePromptOrSettings) {
      const settingsPayload = hasRationaleSettings.value
        ? (snapshotRationaleForm() as unknown as Record<string, unknown>)
        : hasCopywritingSettings.value
          ? (snapshotCopywritingForm() as unknown as Record<string, unknown>)
          : undefined
      promptConfig.value = await nutritionGovernanceApi.updateAgentPrompt(
        props.promptPurpose,
        promptText,
        settingsPayload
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
  gap: 22px;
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

.cfg-head-note {
  font-size: 12px;
  color: #909399;
}

.cfg-tip {
  margin-left: 10px;
  font-size: 12px;
  color: #909399;
}

.cfg-test-btn {
  margin-left: 10px;
}

.cfg-style-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.cfg-temp-input {
  width: 96px;
}

.cfg-source-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.cfg-source-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafafa;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}

.cfg-source-card.is-checked {
  border-color: #c6e2ff;
  background: #f4f9ff;
}

.cfg-source-card__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.cfg-source-card__desc {
  padding-left: 22px;
  font-size: 12px;
  line-height: 1.5;
  color: #606266;
}

.cfg-range-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.cfg-range-sep {
  font-size: 13px;
  color: #606266;
}

.cfg-words-box {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cfg-words-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  min-height: 36px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #fafafa;
}

.cfg-words-empty {
  font-size: 12px;
  color: #909399;
  line-height: 24px;
}

.cfg-words-add {
  display: flex;
  gap: 8px;
}

.cfg-guardrail-alert {
  padding: 8px 12px;
}

.cfg-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
