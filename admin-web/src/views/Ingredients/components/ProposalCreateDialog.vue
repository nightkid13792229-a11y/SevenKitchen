<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    width="760px"
    top="4vh"
    :close-on-click-modal="false"
    destroy-on-close
    @update:model-value="(val: boolean) => emit('update:modelValue', val)"
  >
    <div v-loading="prefillLoading">
      <el-alert
        v-if="mode === 'FIX' && fixIssueCodes.length"
        type="warning"
        :closable="false"
        show-icon
        class="mb-12"
      >
        <template #title>
          本次修正针对健康巡检发现的 {{ fixIssueCodes.length }} 项问题
        </template>
        <div class="issue-chip-list">
          <el-tag
            v-for="code in fixIssueCodes"
            :key="code"
            size="small"
            type="warning"
            effect="plain"
          >
            {{ getHealthAuditIssueLabel(code) }}
          </el-tag>
        </div>
      </el-alert>

      <el-alert
        v-if="mode === 'COPY' && copySourceName"
        type="info"
        :closable="false"
        show-icon
        class="mb-12"
        :title="`已从「${copySourceName}」带出档案信息，确认无误后将作为新增提案进入审核队列`"
      />

      <el-form label-width="130px" size="default">
        <el-form-item label="提案标题" required>
          <el-input
            v-model="form.title"
            maxlength="200"
            show-word-limit
            placeholder="例如：新增鸡胸肉（带皮）或修正青花鱼合规名称"
          />
        </el-form-item>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="原料类型" required>
              <el-radio-group
                v-model="form.ingredientType"
                :disabled="mode === 'FIX'"
              >
                <el-radio :value="IngredientType.FOOD">食材</el-radio>
                <el-radio :value="IngredientType.SUPPLEMENT">补剂</el-radio>
                <el-radio :value="IngredientType.PACKAGING">包材</el-radio>
              </el-radio-group>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="标准原料名称" :required="mode !== 'FIX'">
              <el-input v-model="form.name" maxlength="80" placeholder="填写原料标准名称" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="基准单位">
              <el-select v-model="form.baseUnit" style="width: 100%" :disabled="mode === 'FIX'">
                <el-option label="克 (G)" value="G" />
                <el-option label="毫升 (ML)" value="ML" />
                <el-option label="个/件 (PCS)" value="PCS" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="品牌">
              <el-input v-model="form.brand" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="规格">
              <el-input v-model="form.productModel" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="采购渠道">
              <el-input v-model="form.purchaseChannel" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="8">
            <el-form-item label="用于采购/生产">
              <el-switch v-model="form.procurementEnabled" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item v-if="form.ingredientType !== IngredientType.PACKAGING" label="用于 DIY 推荐">
              <el-switch v-model="form.diyEnabled" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="需要入库">
              <el-switch v-model="form.inventoryTracked" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="安全库存">
              <el-input-number
                v-model="form.safetyStock"
                :min="0"
                :precision="2"
                :disabled="!form.inventoryTracked"
                style="width: 100%"
                placeholder="可填 0"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12" v-if="form.ingredientType !== IngredientType.FOOD">
            <el-form-item label="采购单位">
              <el-input v-model="form.purchaseUnit" placeholder="如：瓶、盒、箱" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12" v-if="form.ingredientType !== IngredientType.FOOD">
          <el-col :span="12">
            <el-form-item label="换算倍数">
              <el-input-number
                v-model="form.purchaseToBaseRatio"
                :min="0.01"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="当前采购价">
              <el-input-number
                v-model="form.currentPricePerPurchaseUnit"
                :min="0"
                :precision="4"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <!-- 食材专属字段 -->
        <template v-if="form.ingredientType === IngredientType.FOOD">
          <el-divider content-position="left">食材属性</el-divider>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="CFCT 分类">
                <el-select v-model="form.cfct_class" clearable style="width: 100%">
                  <el-option
                    v-for="cls in CFCT_CLASS_OPTIONS"
                    :key="cls"
                    :label="cls"
                    :value="cls"
                  />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="可食部比率(0.1-1)">
                <el-input-number
                  v-model="form.edible_yield_rate"
                  :min="0.1"
                  :max="1"
                  :step="0.05"
                  :precision="2"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>

          <el-form-item
            v-if="mode !== 'FIX' && form.procurementEnabled"
            label="初始采购商品"
          >
            <div class="inline-sku-grid">
              <el-input v-model="initialSku.name" placeholder="采购商品名（选填）" />
              <el-input v-model="initialSku.purchaseUnit" placeholder="采购单位如：袋/kg" />
              <el-input-number
                v-model="initialSku.purchaseToBaseRatio"
                :min="0.01"
                :precision="2"
                placeholder="换算倍数"
              />
              <el-input-number
                v-model="initialSku.currentPurchasePrice"
                :min="0"
                :precision="2"
                placeholder="采购价(元)"
              />
            </div>
            <div class="form-hint">食材开启采购/生产时，需至少配置 1 条采购商品用于初始化成本价。</div>
          </el-form-item>
        </template>

        <!-- 补剂专属字段 -->
        <template v-if="form.ingredientType === IngredientType.SUPPLEMENT">
          <el-divider content-position="left">补剂扩展与商城字段</el-divider>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="物理形态">
                <el-select v-model="form.physicalForm" clearable placeholder="请选择" style="width: 100%">
                  <el-option
                    v-for="(label, code) in PHYSICAL_FORM_LABELS"
                    :key="code"
                    :label="label"
                    :value="code"
                  />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="原厂保质期(月)">
                <el-input-number
                  v-model="form.shelfLifeMonths"
                  :min="1"
                  :max="120"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="开封后效期(天)">
                <el-input-number
                  v-model="form.openedShelfLifeDays"
                  :min="1"
                  :max="3650"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :span="6">
              <el-form-item label="内容物油性">
                <el-switch v-model="form.isOilBased" />
              </el-form-item>
            </el-col>
            <el-col :span="6">
              <el-form-item label="商城上架">
                <el-switch v-model="form.supplementRetailEnabled" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-form-item label="储存条件">
            <el-input
              v-model="form.storageCondition"
              maxlength="200"
              placeholder="例如：避光、密封、阴凉干燥处保存"
            />
          </el-form-item>
        </template>

        <!-- 包材专属字段 -->
        <template v-if="form.ingredientType === IngredientType.PACKAGING">
          <el-divider content-position="left">包材属性</el-divider>
          <el-row :gutter="12">
            <el-col :span="8">
              <el-form-item label="消耗品">
                <el-switch v-model="form.is_consumable" />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="单个重量(克)">
                <el-input-number v-model="form.weightG" :min="0.1" :precision="1" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="最大容量(克)">
                <el-input-number v-model="form.maxCapacityG" :min="1" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>
        </template>

        <!-- 合规标签与过敏原 -->
        <template v-if="form.ingredientType !== IngredientType.PACKAGING">
          <el-divider content-position="left">标签合规与过敏原</el-divider>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="标签类型">
                <el-radio-group v-model="form.label_category">
                  <el-radio value="FEED_MATERIAL">饲料原料</el-radio>
                  <el-radio value="FEED_ADDITIVE">饲料添加剂</el-radio>
                </el-radio-group>
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="名称依据">
                <el-input v-model="form.label_name_source" placeholder="如：饲料原料目录" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-form-item label="标签名称">
            <el-select
              v-model="form.label_names"
              multiple
              filterable
              allow-create
              default-first-option
              :reserve-keyword="false"
              placeholder="输入规范名称后回车"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item label="过敏原标签">
            <el-select
              v-model="form.allergenTagIds"
              multiple
              filterable
              clearable
              placeholder="选择关联的过敏原标签"
              style="width: 100%"
            >
              <el-option
                v-for="tag in allergenOptions"
                :key="tag.id"
                :label="tag.name"
                :value="tag.id"
              />
            </el-select>
          </el-form-item>
        </template>

        <el-divider content-position="left">依据与证据图片</el-divider>
        <el-form-item label="修改/新增说明">
          <el-input
            v-model="form.rationale"
            type="textarea"
            :rows="3"
            maxlength="2000"
            show-word-limit
            placeholder="说明数据来源、核算依据或本次修正的原因"
          />
        </el-form-item>

        <el-form-item label="证据图片">
          <div class="evidence-upload-row">
            <div class="upload-slot">
              <span class="upload-slot-label">正面图</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                @change="(e) => handleUploadImage(e, 'frontImageUrl')"
              />
              <el-image
                v-if="form.frontImageUrl"
                :src="form.frontImageUrl"
                :preview-src-list="[form.frontImageUrl]"
                fit="cover"
                preview-teleported
                class="upload-thumb"
              />
            </div>
            <div class="upload-slot">
              <span class="upload-slot-label">营养标签图</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                @change="(e) => handleUploadImage(e, 'labelImageUrl')"
              />
              <el-image
                v-if="form.labelImageUrl"
                :src="form.labelImageUrl"
                :preview-src-list="[form.labelImageUrl]"
                fit="cover"
                preview-teleported
                class="upload-thumb"
              />
            </div>
          </div>
          <div v-if="uploadingImage" class="form-hint">正在上传图片...</div>
        </el-form-item>

        <el-form-item v-if="mode === 'FIX' && hasNutritionSyncIssue" label="同步主营养档案">
          <el-checkbox v-model="syncPrimaryNutritionOnFix">
            同时将主营养档案数据写入原料主档案，修复同步漂移提醒
          </el-checkbox>
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button :loading="submitting" :disabled="uploadingImage" @click="submit(false)">
        存为草稿
      </el-button>
      <el-button
        type="primary"
        :loading="submitting"
        :disabled="uploadingImage"
        @click="submit(true)"
      >
        提交待审核
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  ingredientProposalApi,
  type CreateIngredientProposalDto,
  type IngredientProposalPayload,
  type IngredientProposalRecord,
} from '@/api/ingredientProposals'
import {
  ingredientWorkbenchApi,
  type AllergenTagOption,
  type IngredientFullProfile,
} from '@/api/ingredientWorkbench'
import { PHYSICAL_FORM_LABELS } from '@/api/supplementShop'
import { CFCT_CLASS_OPTIONS, IngredientType } from '@/types/ingredient'
import { getApiErrorMessage } from '@/utils/apiError'
import { getHealthAuditIssueLabel } from './proposalDisplayHelpers'

interface Props {
  modelValue: boolean
  copyFromId?: string | null
  fixIngredientId?: string | null
  fixIssueCodes?: string[]
}

const props = withDefaults(defineProps<Props>(), {
  copyFromId: null,
  fixIngredientId: null,
  fixIssueCodes: () => [],
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'created', record: IngredientProposalRecord): void
}>()

const prefillLoading = ref(false)
const submitting = ref(false)
const uploadingImage = ref(false)
const copySourceName = ref('')
const allergenOptions = ref<AllergenTagOption[]>([])
const copiedNutritionProfile = ref<Record<string, any> | null>(null)
const fixSourceProfile = ref<IngredientFullProfile | null>(null)
const initialAllergenTagIds = ref<string[]>([])
const syncPrimaryNutritionOnFix = ref(false)

const mode = computed<'CREATE' | 'COPY' | 'FIX'>(() => {
  if (props.fixIngredientId) return 'FIX'
  if (props.copyFromId) return 'COPY'
  return 'CREATE'
})

const dialogTitle = computed(() => {
  if (mode.value === 'FIX') return '生成健康巡检修正提案'
  if (mode.value === 'COPY') return '复制新增原料提案'
  return '新增原料提案'
})

const hasNutritionSyncIssue = computed(() =>
  props.fixIssueCodes.includes('NUTRITION_SYNC_DRIFT'),
)

const form = reactive({
  title: '',
  ingredientType: IngredientType.FOOD as IngredientType,
  name: '',
  brand: '',
  productModel: '',
  purchaseChannel: '',
  baseUnit: 'G',
  purchaseUnit: '',
  purchaseToBaseRatio: undefined as number | undefined,
  currentPricePerPurchaseUnit: undefined as number | undefined,
  procurementEnabled: false,
  diyEnabled: false,
  supplementRetailEnabled: false,
  inventoryTracked: true,
  safetyStock: undefined as number | undefined,
  weightG: undefined as number | undefined,
  maxCapacityG: undefined as number | undefined,
  cfct_class: '',
  edible_yield_rate: 1,
  is_consumable: true,
  physicalForm: '',
  isOilBased: false,
  shelfLifeMonths: undefined as number | undefined,
  openedShelfLifeDays: undefined as number | undefined,
  storageCondition: '',
  label_category: 'FEED_MATERIAL' as 'FEED_MATERIAL' | 'FEED_ADDITIVE',
  label_names: [] as string[],
  label_name_source: '',
  allergenTagIds: [] as string[],
  rationale: '',
  frontImageUrl: '',
  labelImageUrl: '',
})

const initialSku = reactive({
  name: '',
  purchaseUnit: 'kg',
  purchaseToBaseRatio: 1000 as number | undefined,
  currentPurchasePrice: undefined as number | undefined,
})

function resetForm() {
  copySourceName.value = ''
  copiedNutritionProfile.value = null
  fixSourceProfile.value = null
  initialAllergenTagIds.value = []
  syncPrimaryNutritionOnFix.value = false

  Object.assign(form, {
    title: '',
    ingredientType: IngredientType.FOOD,
    name: '',
    brand: '',
    productModel: '',
    purchaseChannel: '',
    baseUnit: 'G',
    purchaseUnit: '',
    purchaseToBaseRatio: undefined,
    currentPricePerPurchaseUnit: undefined,
    procurementEnabled: false,
    diyEnabled: false,
    supplementRetailEnabled: false,
    inventoryTracked: true,
    safetyStock: undefined,
    weightG: undefined,
    maxCapacityG: undefined,
    cfct_class: '',
    edible_yield_rate: 1,
    is_consumable: true,
    physicalForm: '',
    isOilBased: false,
    shelfLifeMonths: undefined,
    openedShelfLifeDays: undefined,
    storageCondition: '',
    label_category: 'FEED_MATERIAL',
    label_names: [],
    label_name_source: '',
    allergenTagIds: [],
    rationale: '',
    frontImageUrl: '',
    labelImageUrl: '',
  })

  Object.assign(initialSku, {
    name: '',
    purchaseUnit: 'kg',
    purchaseToBaseRatio: 1000,
    currentPurchasePrice: undefined,
  })
}

async function loadPrefill() {
  resetForm()
  prefillLoading.value = true
  try {
    allergenOptions.value = await ingredientWorkbenchApi
      .listAllergens({ silent: true })
      .catch(() => [])

    const targetId = props.fixIngredientId || props.copyFromId
    if (!targetId) return

    const profile = await ingredientWorkbenchApi.getFullProfile(targetId)
    const ing = profile.ingredient
    const propsJson = (ing.properties || {}) as Record<string, any>
    const existingAllergenIds = (profile.allergens || []).map((a) => a.allergenTagId)

    form.ingredientType = (ing.type || IngredientType.FOOD) as IngredientType
    form.brand = ing.brand || ''
    form.productModel = ing.productModel || ''
    form.purchaseChannel = ing.purchaseChannel || ''
    form.baseUnit = ing.baseUnit || 'G'
    form.purchaseUnit = ing.purchaseUnit || ''
    form.purchaseToBaseRatio = ing.purchaseToBaseRatio ?? undefined
    form.currentPricePerPurchaseUnit =
      ing.type === IngredientType.FOOD
        ? undefined
        : ing.currentPricePerPurchaseUnit ?? undefined
    form.procurementEnabled = Boolean(ing.procurementEnabled)
    form.diyEnabled = Boolean(ing.diyEnabled)
    form.supplementRetailEnabled = Boolean(ing.supplementRetailEnabled)
    form.inventoryTracked = ing.inventoryTracked !== false
    form.safetyStock = ing.safetyStock ?? undefined
    form.weightG = ing.weightG ?? undefined
    form.maxCapacityG = ing.maxCapacityG ?? undefined
    form.cfct_class = propsJson.cfct_class || ''
    form.edible_yield_rate = Number(propsJson.edible_yield_rate ?? 1)
    form.is_consumable = propsJson.is_consumable !== false
    form.physicalForm = ing.physicalForm || ''
    form.isOilBased = Boolean(ing.isOilBased)
    form.shelfLifeMonths = ing.shelfLifeMonths ?? undefined
    form.openedShelfLifeDays = ing.openedShelfLifeDays ?? undefined
    form.storageCondition = ing.storageCondition || ''
    form.label_category =
      propsJson.label_category === 'FEED_ADDITIVE' ? 'FEED_ADDITIVE' : 'FEED_MATERIAL'
    form.label_names = Array.isArray(propsJson.label_names) ? [...propsJson.label_names] : []
    form.label_name_source = propsJson.label_name_source || ''
    form.allergenTagIds = [...existingAllergenIds]
    initialAllergenTagIds.value = [...existingAllergenIds]

    if (mode.value === 'COPY') {
      copySourceName.value = ing.name || ''
      form.name = `${ing.name || ''}（副本）`
      form.title = `复制新增：${ing.name || ''}`
      copiedNutritionProfile.value = ing.nutritionProfile
        ? JSON.parse(JSON.stringify(ing.nutritionProfile))
        : null
    } else if (mode.value === 'FIX') {
      fixSourceProfile.value = profile
      form.name = ing.name || ''
      const issueText = props.fixIssueCodes.map(getHealthAuditIssueLabel).join('、')
      form.title = `巡检修正：${ing.name || ''}${issueText ? `（${issueText.slice(0, 40)}）` : ''}`
      form.rationale = issueText ? `健康巡检发现问题：${issueText}` : ''
      syncPrimaryNutritionOnFix.value = props.fixIssueCodes.includes('NUTRITION_SYNC_DRIFT')
    }
  } catch (error) {
    ElMessage.error(getApiErrorMessage(error, '加载预填数据失败'))
  } finally {
    prefillLoading.value = false
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      void loadPrefill()
    }
  },
  { immediate: true },
)

async function handleUploadImage(event: Event, field: 'frontImageUrl' | 'labelImageUrl') {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  uploadingImage.value = true
  try {
    const uploaded = await ingredientProposalApi.uploadImage(file)
    form[field] = uploaded.url
    ElMessage.success('图片上传成功')
  } catch (error) {
    ElMessage.error(getApiErrorMessage(error, '图片上传失败'))
  } finally {
    uploadingImage.value = false
    input.value = ''
  }
}

function buildPayload(): IngredientProposalPayload {
  const properties: Record<string, any> = {}
  if (form.ingredientType === IngredientType.FOOD) {
    if (form.cfct_class) properties.cfct_class = form.cfct_class
    properties.edible_yield_rate = form.edible_yield_rate
  } else if (form.ingredientType === IngredientType.PACKAGING) {
    properties.is_consumable = form.is_consumable
  }

  if (form.ingredientType !== IngredientType.PACKAGING) {
    properties.label_category = form.label_category
    properties.label_names = [...form.label_names]
    if (form.label_name_source.trim()) {
      properties.label_name_source = form.label_name_source.trim()
    }
  }

  if (mode.value === 'FIX' && fixSourceProfile.value) {
    const ing = fixSourceProfile.value.ingredient
    const oldProps = (ing.properties || {}) as Record<string, any>
    const patch: IngredientProposalPayload = {}

    if (form.name.trim() && form.name.trim() !== ing.name) patch.name = form.name.trim()
    if ((form.brand.trim() || null) !== (ing.brand || null)) patch.brand = form.brand.trim() || null
    if ((form.productModel.trim() || null) !== (ing.productModel || null)) {
      patch.productModel = form.productModel.trim() || null
    }
    if ((form.purchaseChannel.trim() || null) !== (ing.purchaseChannel || null)) {
      patch.purchaseChannel = form.purchaseChannel.trim() || null
    }
    if (form.procurementEnabled !== Boolean(ing.procurementEnabled)) {
      patch.procurementEnabled = form.procurementEnabled
    }
    if (form.diyEnabled !== Boolean(ing.diyEnabled)) {
      patch.diyEnabled = form.diyEnabled
    }
    if (form.inventoryTracked !== (ing.inventoryTracked !== false)) {
      patch.inventoryTracked = form.inventoryTracked
    }
    if (form.inventoryTracked && (form.safetyStock ?? null) !== (ing.safetyStock ?? null)) {
      patch.safetyStock = form.safetyStock ?? null
    }
    if (form.ingredientType !== IngredientType.FOOD) {
      if ((form.purchaseUnit.trim() || null) !== (ing.purchaseUnit || null)) {
        patch.purchaseUnit = form.purchaseUnit.trim() || null
      }
      if ((form.purchaseToBaseRatio ?? null) !== (ing.purchaseToBaseRatio ?? null)) {
        patch.purchaseToBaseRatio = form.purchaseToBaseRatio ?? null
      }
      if (
        form.currentPricePerPurchaseUnit !== undefined &&
        form.currentPricePerPurchaseUnit !== (ing.currentPricePerPurchaseUnit ?? null)
      ) {
        patch.currentPricePerPurchaseUnit = form.currentPricePerPurchaseUnit
      }
    }
    if (form.ingredientType === IngredientType.SUPPLEMENT) {
      if ((form.physicalForm || null) !== (ing.physicalForm || null)) {
        patch.physicalForm = form.physicalForm || null
      }
      if (form.isOilBased !== Boolean(ing.isOilBased)) {
        patch.isOilBased = form.isOilBased
      }
      if ((form.shelfLifeMonths ?? null) !== (ing.shelfLifeMonths ?? null)) {
        patch.shelfLifeMonths = form.shelfLifeMonths ?? null
      }
      if ((form.openedShelfLifeDays ?? null) !== (ing.openedShelfLifeDays ?? null)) {
        patch.openedShelfLifeDays = form.openedShelfLifeDays ?? null
      }
      if ((form.storageCondition.trim() || null) !== (ing.storageCondition || null)) {
        patch.storageCondition = form.storageCondition.trim() || null
      }
      if (form.supplementRetailEnabled !== Boolean(ing.supplementRetailEnabled)) {
        patch.supplementRetailEnabled = form.supplementRetailEnabled
      }
    }
    if (form.ingredientType === IngredientType.PACKAGING) {
      if ((form.weightG ?? null) !== (ing.weightG ?? null)) patch.weightG = form.weightG ?? null
      if ((form.maxCapacityG ?? null) !== (ing.maxCapacityG ?? null)) {
        patch.maxCapacityG = form.maxCapacityG ?? null
      }
    }

    const changedProps: Record<string, any> = {}
    for (const [k, v] of Object.entries(properties)) {
      if (JSON.stringify(v) !== JSON.stringify(oldProps[k])) {
        changedProps[k] = v
      }
    }
    if (Object.keys(changedProps).length > 0) {
      patch.properties = changedProps
    }

    const prevAllergens = [...initialAllergenTagIds.value].sort()
    const nextAllergens = [...form.allergenTagIds].sort()
    if (JSON.stringify(prevAllergens) !== JSON.stringify(nextAllergens)) {
      patch.allergenTagOps = { set: nextAllergens }
    }

    if (syncPrimaryNutritionOnFix.value) {
      const primary = fixSourceProfile.value.nutritionProfiles.items.find((m) => m.isPrimary)
      if (primary?.nutritionFood?.nutritionData) {
        patch.nutritionProfileOps = {
          upsert: [
            {
              nutritionFoodId: primary.nutritionFoodId,
              isPrimary: true,
              nutritionData: primary.nutritionFood.nutritionData,
            },
          ],
        }
      }
    }

    return patch
  }

  const payload: IngredientProposalPayload = {
    name: form.name.trim(),
    brand: form.brand.trim() || null,
    productModel: form.productModel.trim() || null,
    purchaseChannel: form.purchaseChannel.trim() || null,
    baseUnit: form.baseUnit,
    procurementEnabled: form.procurementEnabled,
    diyEnabled: form.diyEnabled,
    supplementRetailEnabled:
      form.ingredientType === IngredientType.SUPPLEMENT ? form.supplementRetailEnabled : false,
    inventoryTracked: form.inventoryTracked,
    safetyStock: form.inventoryTracked ? (form.safetyStock ?? null) : null,
    properties,
  }

  if (form.ingredientType !== IngredientType.FOOD) {
    payload.purchaseUnit = form.purchaseUnit.trim() || null
    payload.purchaseToBaseRatio = form.purchaseToBaseRatio ?? null
    payload.currentPricePerPurchaseUnit = form.currentPricePerPurchaseUnit ?? null
  } else if (
    form.procurementEnabled &&
    initialSku.currentPurchasePrice !== undefined &&
    initialSku.purchaseUnit.trim() &&
    initialSku.purchaseToBaseRatio
  ) {
    payload.procurementSkuOps = {
      upsert: [
        {
          name: initialSku.name.trim() || `${form.name.trim()} 采购商品`,
          purchaseUnit: initialSku.purchaseUnit.trim(),
          purchaseToBaseRatio: initialSku.purchaseToBaseRatio,
          currentPurchasePrice: initialSku.currentPurchasePrice,
          isDefault: true,
          isActive: true,
        },
      ],
    }
  }

  if (form.ingredientType === IngredientType.SUPPLEMENT) {
    payload.physicalForm = form.physicalForm || null
    payload.isOilBased = form.isOilBased
    payload.shelfLifeMonths = form.shelfLifeMonths ?? null
    payload.openedShelfLifeDays = form.openedShelfLifeDays ?? null
    payload.storageCondition = form.storageCondition.trim() || null
  }

  if (form.ingredientType === IngredientType.PACKAGING) {
    payload.weightG = form.weightG ?? null
    payload.maxCapacityG = form.maxCapacityG ?? null
  }

  if (form.ingredientType !== IngredientType.PACKAGING && form.allergenTagIds.length > 0) {
    payload.allergenTagOps = { set: [...form.allergenTagIds] }
  }

  if (mode.value === 'COPY' && copiedNutritionProfile.value) {
    payload.nutritionProfileOps = {
      upsert: [
        {
          name: `${form.name.trim()} 营养档案`,
          dataSource: 'MANUAL',
          isPrimary: true,
          nutritionData: copiedNutritionProfile.value,
        },
      ],
    }
  }

  return payload
}

async function submit(submitForReview: boolean) {
  if (!form.title.trim()) {
    ElMessage.warning('请填写提案标题')
    return
  }
  if (mode.value !== 'FIX' && !form.name.trim()) {
    ElMessage.warning('请填写标准原料名称')
    return
  }

  const dto: CreateIngredientProposalDto = {
    action: mode.value === 'FIX' ? 'UPDATE' : 'CREATE',
    ingredientType: form.ingredientType,
    targetIngredientId: mode.value === 'FIX' ? props.fixIngredientId : null,
    title: form.title.trim(),
    source: mode.value === 'FIX' ? 'HEALTH_AUDIT' : 'WEB_ADMIN',
    payload: buildPayload(),
    rationale: form.rationale.trim() || null,
    evidence:
      form.frontImageUrl || form.labelImageUrl
        ? {
            frontImageUrl: form.frontImageUrl || null,
            labelImageUrl: form.labelImageUrl || null,
          }
        : null,
    submitForReview,
  }

  submitting.value = true
  try {
    const created = await ingredientProposalApi.create(dto)
    window.dispatchEvent(new Event('ingredient-proposals-updated'))
    ElMessage.success(submitForReview ? '已提交待审核提案' : '已保存草稿提案')
    emit('created', created)
    emit('update:modelValue', false)
  } catch (error) {
    ElMessage.error(getApiErrorMessage(error, '创建提案失败'))
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.mb-12 {
  margin-bottom: 12px;
}

.issue-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.inline-sku-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}

.form-hint {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
}

.evidence-upload-row {
  display: flex;
  gap: 20px;
  flex-wrap: wrap;
}

.upload-slot {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.upload-slot-label {
  font-size: 12px;
  color: #606266;
}

.upload-thumb {
  width: 96px;
  height: 96px;
  border-radius: 6px;
  border: 1px solid #dcdfe6;
}
</style>
