<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    width="780px"
    top="4vh"
    :close-on-click-modal="false"
    destroy-on-close
    append-to-body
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
            <el-form-item label="单位展示名">
              <el-input v-model="form.unitDisplayLabel" maxlength="20" placeholder="可选，如：粒、平勺" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="品牌">
              <el-input v-model="form.brand" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="规格">
              <el-input v-model="form.productModel" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="采购渠道">
              <el-input v-model="form.purchaseChannel" maxlength="100" placeholder="可选" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="备注">
              <el-input v-model="form.notes" maxlength="500" placeholder="可选" />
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
          <el-divider content-position="left">食材属性与初始档案</el-divider>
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
              <el-form-item label="可食部比率(%)">
                <el-input-number
                  v-model="form.edibleYieldPercent"
                  :min="10"
                  :max="100"
                  :step="1"
                  :precision="1"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>

          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="主要营养价值">
                <el-input v-model="form.main_nutrients_desc" maxlength="100" placeholder="如：高蛋白、低脂肪" />
              </el-form-item>
            </el-col>
            <el-col :span="12" v-if="form.baseUnit === 'ML'">
              <el-form-item label="密度(g/ml)">
                <el-input-number
                  v-model="form.density_g_per_ml"
                  :min="0.1"
                  :max="10"
                  :step="0.01"
                  :precision="3"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
          </el-row>

          <el-form-item
            v-if="mode !== 'FIX' && form.procurementEnabled"
            label="初始采购商品"
            required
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
            <div class="form-hint">食材开启采购/生产时，需填写有效采购单位、换算倍数与大于 0 的采购价。</div>
          </el-form-item>

          <el-form-item v-if="mode === 'CREATE'" label="初始营养档案">
            <div class="nutrition-bind-box">
              <div class="nutrition-search-row">
                <el-input
                  v-model="nutritionSearchQuery"
                  placeholder="搜索本地营养源记录并绑定（可选）"
                  clearable
                  style="width: 260px"
                  @keyup.enter="searchLocalNutrition"
                />
                <el-select v-model="nutritionSearchState" style="width: 90px">
                  <el-option label="生食" value="RAW" />
                  <el-option label="熟食" value="COOKED" />
                </el-select>
                <el-button :loading="searchingNutrition" @click="searchLocalNutrition">
                  检索
                </el-button>
              </div>
              <el-select
                v-if="nutritionSearchResults.length"
                v-model="selectedSourceRecordId"
                clearable
                placeholder="选择要绑定的本地营养源记录"
                style="width: 100%; margin-top: 8px"
              >
                <el-option
                  v-for="item in nutritionSearchResults"
                  :key="item.sourceRecordId"
                  :label="`${item.foodName} [${item.sourceType} · ${item.preparationState === 'COOKED' ? '熟' : '生'} · 覆盖${item.coveragePercent ?? '-'}%]`"
                  :value="item.sourceRecordId"
                />
              </el-select>
              <el-checkbox
                v-model="createBlankNutritionProfile"
                :disabled="Boolean(selectedSourceRecordId)"
                style="margin-top: 8px"
              >
                自动创建空白手工营养档案（后续再在审核台或营养弹窗补充数值）
              </el-checkbox>
            </div>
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
                <div v-if="!form.label_category" class="form-hint">当前未设置，不选择则保持原样。</div>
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

        <template v-if="form.ingredientType === IngredientType.SUPPLEMENT">
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="每份单位数">
                <el-input-number
                  v-model="form.servingUnitsPerDose"
                  :min="0.01"
                  :precision="2"
                  placeholder="如：1（写入标签证据必填）"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="证据商品名">
                <el-input v-model="form.productName" maxlength="200" placeholder="可选，默认取原料名" />
              </el-form-item>
            </el-col>
          </el-row>
          <el-form-item label="来源链接">
            <el-input v-model="form.productUrl" maxlength="500" placeholder="可选，商品详情页或官网链接" />
          </el-form-item>
        </template>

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
          <div
            v-if="form.ingredientType === IngredientType.SUPPLEMENT && (form.frontImageUrl || form.labelImageUrl) && !form.servingUnitsPerDose"
            class="form-hint"
            style="color: #e6a23c"
          >
            提示：填写「每份单位数（> 0）」后，审核通过时才会写入补剂标签证据表。
          </div>
        </el-form-item>

        <el-form-item v-if="mode === 'FIX' && hasNutritionSyncIssue" label="同步主营养档案">
          <el-checkbox v-model="syncPrimaryNutritionOnFix">
            将当前主营养档案数据同步到原料主档案（不会拆分共享档案）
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
  type IngredientProposalEvidence,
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
import { toastApiError } from '@/utils/apiError'
import { toEdibleYieldPercent, toEdibleYieldRate } from '@/utils/edibleYield'
import { createEmptyIngredientNutritionFormValue } from '@/utils/ingredientNutrition'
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
const copiedTagIds = ref<string[]>([])
const copiedProcurementStrategy = ref<string | undefined>(undefined)
const copiedEquivalenceGroupId = ref<string | null>(null)
const fixSourceProfile = ref<IngredientFullProfile | null>(null)
const fixBaseline = ref<Record<string, any> | null>(null)
const initialAllergenTagIds = ref<string[]>([])
const syncPrimaryNutritionOnFix = ref(false)

// 新建食材时的初始营养档案绑定
const nutritionSearchQuery = ref('')
const nutritionSearchState = ref<'RAW' | 'COOKED'>('RAW')
const searchingNutrition = ref(false)
const nutritionSearchResults = ref<any[]>([])
const selectedSourceRecordId = ref('')
const createBlankNutritionProfile = ref(true)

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
  notes: '',
  baseUnit: 'G',
  unitDisplayLabel: '',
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
  edibleYieldPercent: 100,
  main_nutrients_desc: '',
  density_g_per_ml: undefined as number | undefined,
  is_consumable: true,
  physicalForm: '',
  isOilBased: false,
  shelfLifeMonths: undefined as number | undefined,
  openedShelfLifeDays: undefined as number | undefined,
  storageCondition: '',
  label_category: '' as '' | 'FEED_MATERIAL' | 'FEED_ADDITIVE',
  label_names: [] as string[],
  label_name_source: '',
  allergenTagIds: [] as string[],
  rationale: '',
  frontImageUrl: '',
  labelImageUrl: '',
  servingUnitsPerDose: undefined as number | undefined,
  productName: '',
  productUrl: '',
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
  copiedTagIds.value = []
  copiedProcurementStrategy.value = undefined
  copiedEquivalenceGroupId.value = null
  fixSourceProfile.value = null
  fixBaseline.value = null
  initialAllergenTagIds.value = []
  syncPrimaryNutritionOnFix.value = false
  nutritionSearchQuery.value = ''
  nutritionSearchState.value = 'RAW'
  nutritionSearchResults.value = []
  selectedSourceRecordId.value = ''
  createBlankNutritionProfile.value = true

  Object.assign(form, {
    title: '',
    ingredientType: IngredientType.FOOD,
    name: '',
    brand: '',
    productModel: '',
    purchaseChannel: '',
    notes: '',
    baseUnit: 'G',
    unitDisplayLabel: '',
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
    edibleYieldPercent: 100,
    main_nutrients_desc: '',
    density_g_per_ml: undefined,
    is_consumable: true,
    physicalForm: '',
    isOilBased: false,
    shelfLifeMonths: undefined,
    openedShelfLifeDays: undefined,
    storageCondition: '',
    label_category: '',
    label_names: [],
    label_name_source: '',
    allergenTagIds: [],
    rationale: '',
    frontImageUrl: '',
    labelImageUrl: '',
    servingUnitsPerDose: undefined,
    productName: '',
    productUrl: '',
  })

  Object.assign(initialSku, {
    name: '',
    purchaseUnit: 'kg',
    purchaseToBaseRatio: 1000,
    currentPurchasePrice: undefined,
  })
}

async function searchLocalNutrition() {
  const q = nutritionSearchQuery.value.trim()
  if (!q) return
  searchingNutrition.value = true
  try {
    const res = await ingredientWorkbenchApi.searchNutritionSources({
      mode: 'ranked',
      name: q,
      state: nutritionSearchState.value,
      limit: 10,
    })
    nutritionSearchResults.value = Array.isArray(res?.candidates) ? res.candidates : []
    if (!nutritionSearchResults.value.length) {
      ElMessage.info('未找到匹配的本地营养源记录')
    }
  } catch (error) {
    toastApiError(error, '检索营养源失败', (msg) => ElMessage.error(msg))
  } finally {
    searchingNutrition.value = false
  }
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
    form.notes = ing.notes || ''
    form.baseUnit = ing.baseUnit || 'G'
    form.unitDisplayLabel = ing.unitDisplayLabel || ''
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
    form.edibleYieldPercent =
      propsJson.edible_yield_rate !== undefined && propsJson.edible_yield_rate !== null
        ? (toEdibleYieldPercent(Number(propsJson.edible_yield_rate)) ?? 100)
        : 100
    form.main_nutrients_desc = propsJson.main_nutrients_desc || ''
    form.density_g_per_ml =
      propsJson.density_g_per_ml !== undefined && propsJson.density_g_per_ml !== null
        ? Number(propsJson.density_g_per_ml)
        : undefined
    form.is_consumable = propsJson.is_consumable !== false
    form.physicalForm = ing.physicalForm || ''
    form.isOilBased = Boolean(ing.isOilBased)
    form.shelfLifeMonths = ing.shelfLifeMonths ?? undefined
    form.openedShelfLifeDays = ing.openedShelfLifeDays ?? undefined
    form.storageCondition = ing.storageCondition || ''
    form.label_category =
      propsJson.label_category === 'FEED_ADDITIVE' ||
      propsJson.label_category === 'FEED_MATERIAL'
        ? propsJson.label_category
        : ''
    form.label_names = Array.isArray(propsJson.label_names) ? [...propsJson.label_names] : []
    form.label_name_source = propsJson.label_name_source || ''
    form.allergenTagIds = [...existingAllergenIds]
    initialAllergenTagIds.value = [...existingAllergenIds]

    const latestEv = profile.associations?.latestEvidence
    if (latestEv) {
      form.frontImageUrl = latestEv.frontImageUrl || ''
      form.labelImageUrl = latestEv.labelImageUrl || ''
      form.servingUnitsPerDose =
        latestEv.servingUnitsPerDose !== null && latestEv.servingUnitsPerDose !== undefined
          ? Number(latestEv.servingUnitsPerDose)
          : undefined
      form.productName = latestEv.productName || ''
      form.productUrl = latestEv.productUrl || ''
    }

    if (mode.value === 'COPY') {
      copySourceName.value = ing.name || ''
      form.name = `${ing.name || ''}（副本）`
      form.title = `复制新增：${ing.name || ''}`
      copiedTagIds.value = (profile.tags || []).map((t) => t.id)
      copiedProcurementStrategy.value = ing.procurementStrategy || undefined
      copiedEquivalenceGroupId.value = ing.equivalenceGroupId || null

      const primaryFood = profile.nutritionProfiles?.items?.find((m) => m.isPrimary)
      const sourceNutrition =
        primaryFood?.nutritionFood?.nutritionData || ing.nutritionProfile || null
      copiedNutritionProfile.value = sourceNutrition
        ? JSON.parse(JSON.stringify(sourceNutrition))
        : null

      if (form.ingredientType === IngredientType.FOOD) {
        const skus = profile.associations?.procurementSkus || []
        const defaultSku =
          skus.find((s: any) => s.isDefault && s.isActive) ||
          skus.find((s: any) => s.isActive) ||
          skus[0]
        if (defaultSku) {
          initialSku.name = defaultSku.name || ''
          initialSku.purchaseUnit = defaultSku.purchaseUnit || 'kg'
          initialSku.purchaseToBaseRatio = defaultSku.purchaseToBaseRatio ?? 1000
          initialSku.currentPurchasePrice =
            defaultSku.currentPurchasePrice !== undefined
              ? Number(defaultSku.currentPurchasePrice)
              : undefined
        }
      }
    } else if (mode.value === 'FIX') {
      fixSourceProfile.value = profile
      form.name = ing.name || ''
      const issueText = props.fixIssueCodes.map(getHealthAuditIssueLabel).join('、')
      form.title = `巡检修正：${ing.name || ''}${issueText ? `（${issueText.slice(0, 40)}）` : ''}`
      form.rationale = issueText ? `健康巡检发现问题：${issueText}` : ''
      syncPrimaryNutritionOnFix.value = props.fixIssueCodes.includes('NUTRITION_SYNC_DRIFT')

      // 记录预填基线快照，buildPayload 只对用户真正改过的字段生成 diff
      fixBaseline.value = JSON.parse(
        JSON.stringify({
          name: form.name,
          brand: form.brand,
          productModel: form.productModel,
          purchaseChannel: form.purchaseChannel,
          notes: form.notes,
          unitDisplayLabel: form.unitDisplayLabel,
          purchaseUnit: form.purchaseUnit,
          purchaseToBaseRatio: form.purchaseToBaseRatio ?? null,
          currentPricePerPurchaseUnit: form.currentPricePerPurchaseUnit ?? null,
          procurementEnabled: form.procurementEnabled,
          diyEnabled: form.diyEnabled,
          supplementRetailEnabled: form.supplementRetailEnabled,
          inventoryTracked: form.inventoryTracked,
          safetyStock: form.safetyStock ?? null,
          weightG: form.weightG ?? null,
          maxCapacityG: form.maxCapacityG ?? null,
          cfct_class: form.cfct_class,
          edibleYieldPercent: form.edibleYieldPercent,
          main_nutrients_desc: form.main_nutrients_desc,
          density_g_per_ml: form.density_g_per_ml ?? null,
          is_consumable: form.is_consumable,
          physicalForm: form.physicalForm,
          isOilBased: form.isOilBased,
          shelfLifeMonths: form.shelfLifeMonths ?? null,
          openedShelfLifeDays: form.openedShelfLifeDays ?? null,
          storageCondition: form.storageCondition,
          label_category: form.label_category,
          label_names: [...form.label_names],
          label_name_source: form.label_name_source,
        }),
      )
    }
  } catch (error) {
    toastApiError(error, '加载预填数据失败', (msg) => ElMessage.error(msg))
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
    toastApiError(error, '图片上传失败', (msg) => ElMessage.error(msg))
  } finally {
    uploadingImage.value = false
    input.value = ''
  }
}

function buildPayload(): IngredientProposalPayload {
  if (mode.value === 'FIX' && fixSourceProfile.value && fixBaseline.value) {
    const base = fixBaseline.value
    const patch: IngredientProposalPayload = {}

    if (form.name.trim() !== base.name.trim()) patch.name = form.name.trim()
    if (form.brand.trim() !== base.brand.trim()) patch.brand = form.brand.trim() || null
    if (form.productModel.trim() !== base.productModel.trim()) {
      patch.productModel = form.productModel.trim() || null
    }
    if (form.purchaseChannel.trim() !== base.purchaseChannel.trim()) {
      patch.purchaseChannel = form.purchaseChannel.trim() || null
    }
    if (form.notes.trim() !== base.notes.trim()) patch.notes = form.notes.trim() || null
    if (form.unitDisplayLabel.trim() !== base.unitDisplayLabel.trim()) {
      patch.unitDisplayLabel = form.unitDisplayLabel.trim() || null
    }
    if (form.procurementEnabled !== base.procurementEnabled) {
      patch.procurementEnabled = form.procurementEnabled
    }
    if (form.diyEnabled !== base.diyEnabled) {
      patch.diyEnabled = form.diyEnabled
    }
    if (form.inventoryTracked !== base.inventoryTracked) {
      patch.inventoryTracked = form.inventoryTracked
    }
    if (form.inventoryTracked && (form.safetyStock ?? null) !== base.safetyStock) {
      patch.safetyStock = form.safetyStock ?? null
    }

    if (form.ingredientType !== IngredientType.FOOD) {
      if (form.purchaseUnit.trim() !== base.purchaseUnit.trim()) {
        patch.purchaseUnit = form.purchaseUnit.trim() || null
      }
      if ((form.purchaseToBaseRatio ?? null) !== base.purchaseToBaseRatio) {
        patch.purchaseToBaseRatio = form.purchaseToBaseRatio ?? null
      }
      if ((form.currentPricePerPurchaseUnit ?? null) !== base.currentPricePerPurchaseUnit) {
        patch.currentPricePerPurchaseUnit = form.currentPricePerPurchaseUnit ?? null
      }
    }

    if (form.ingredientType === IngredientType.SUPPLEMENT) {
      if (form.physicalForm !== base.physicalForm) {
        patch.physicalForm = form.physicalForm || null
      }
      if (form.isOilBased !== base.isOilBased) patch.isOilBased = form.isOilBased
      if ((form.shelfLifeMonths ?? null) !== base.shelfLifeMonths) {
        patch.shelfLifeMonths = form.shelfLifeMonths ?? null
      }
      if ((form.openedShelfLifeDays ?? null) !== base.openedShelfLifeDays) {
        patch.openedShelfLifeDays = form.openedShelfLifeDays ?? null
      }
      if (form.storageCondition.trim() !== base.storageCondition.trim()) {
        patch.storageCondition = form.storageCondition.trim() || null
      }
      if (form.supplementRetailEnabled !== base.supplementRetailEnabled) {
        patch.supplementRetailEnabled = form.supplementRetailEnabled
      }
    }

    if (form.ingredientType === IngredientType.PACKAGING) {
      if ((form.weightG ?? null) !== base.weightG) patch.weightG = form.weightG ?? null
      if ((form.maxCapacityG ?? null) !== base.maxCapacityG) {
        patch.maxCapacityG = form.maxCapacityG ?? null
      }
    }

    const changedProps: Record<string, any> = {}
    if (form.ingredientType === IngredientType.FOOD) {
      if (form.cfct_class !== base.cfct_class) changedProps.cfct_class = form.cfct_class || null
      if (form.edibleYieldPercent !== base.edibleYieldPercent) {
        changedProps.edible_yield_rate = toEdibleYieldRate(form.edibleYieldPercent)
      }
      if (form.main_nutrients_desc.trim() !== base.main_nutrients_desc.trim()) {
        changedProps.main_nutrients_desc = form.main_nutrients_desc.trim()
      }
      if (form.baseUnit === 'ML' && (form.density_g_per_ml ?? null) !== base.density_g_per_ml) {
        changedProps.density_g_per_ml = form.density_g_per_ml ?? null
      }
    } else if (form.ingredientType === IngredientType.PACKAGING) {
      if (form.is_consumable !== base.is_consumable) {
        changedProps.is_consumable = form.is_consumable
      }
    }

    if (form.ingredientType !== IngredientType.PACKAGING) {
      if (form.label_category !== base.label_category && form.label_category) {
        changedProps.label_category = form.label_category
      }
      if (JSON.stringify(form.label_names) !== JSON.stringify(base.label_names)) {
        changedProps.label_names = [...form.label_names]
      }
      if (form.label_name_source.trim() !== base.label_name_source.trim()) {
        changedProps.label_name_source = form.label_name_source.trim() || null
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
      if (primary) {
        // 仅传 nutritionFoodId + isPrimary，不传 nutritionData，避免预览误报拆分共享档案
        patch.nutritionProfileOps = {
          upsert: [
            {
              nutritionFoodId: primary.nutritionFoodId,
              isPrimary: true,
            },
          ],
        }
      }
    }

    return patch
  }

  const properties: Record<string, any> = {}
  if (form.ingredientType === IngredientType.FOOD) {
    if (form.cfct_class) properties.cfct_class = form.cfct_class
    properties.edible_yield_rate = toEdibleYieldRate(form.edibleYieldPercent)
    if (form.main_nutrients_desc.trim()) {
      properties.main_nutrients_desc = form.main_nutrients_desc.trim()
    }
    if (form.baseUnit === 'ML' && form.density_g_per_ml) {
      properties.density_g_per_ml = form.density_g_per_ml
    }
  } else if (form.ingredientType === IngredientType.PACKAGING) {
    properties.is_consumable = form.is_consumable
  }

  if (form.ingredientType !== IngredientType.PACKAGING) {
    if (form.label_category) properties.label_category = form.label_category
    if (form.label_names.length > 0) properties.label_names = [...form.label_names]
    if (form.label_name_source.trim()) {
      properties.label_name_source = form.label_name_source.trim()
    }
  }

  const payload: IngredientProposalPayload = {
    name: form.name.trim(),
    brand: form.brand.trim() || null,
    productModel: form.productModel.trim() || null,
    purchaseChannel: form.purchaseChannel.trim() || null,
    notes: form.notes.trim() || null,
    baseUnit: form.baseUnit,
    unitDisplayLabel: form.unitDisplayLabel.trim() || null,
    procurementStrategy: copiedProcurementStrategy.value,
    procurementEnabled: form.procurementEnabled,
    diyEnabled: form.diyEnabled,
    supplementRetailEnabled:
      form.ingredientType === IngredientType.SUPPLEMENT ? form.supplementRetailEnabled : false,
    inventoryTracked: form.inventoryTracked,
    safetyStock: form.inventoryTracked ? (form.safetyStock ?? null) : null,
    properties,
  }

  if (copiedTagIds.value.length > 0) {
    payload.tagOps = { set: [...copiedTagIds.value] }
  }

  if (form.ingredientType !== IngredientType.FOOD) {
    payload.purchaseUnit = form.purchaseUnit.trim() || null
    payload.purchaseToBaseRatio = form.purchaseToBaseRatio ?? null
    payload.currentPricePerPurchaseUnit = form.currentPricePerPurchaseUnit ?? null
  } else if (form.procurementEnabled) {
    payload.procurementSkuOps = {
      upsert: [
        {
          name: initialSku.name.trim() || `${form.name.trim()} 采购商品`,
          purchaseUnit: initialSku.purchaseUnit.trim(),
          purchaseToBaseRatio: Number(initialSku.purchaseToBaseRatio),
          currentPurchasePrice: Number(initialSku.currentPurchasePrice),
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
    if (copiedEquivalenceGroupId.value) {
      payload.equivalenceGroupId = copiedEquivalenceGroupId.value
    }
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
  } else if (mode.value === 'CREATE' && form.ingredientType === IngredientType.FOOD) {
    if (selectedSourceRecordId.value) {
      payload.nutritionProfileOps = {
        upsert: [
          {
            name: `${form.name.trim()} 营养档案`,
            sourceRecordId: selectedSourceRecordId.value,
            isPrimary: true,
          },
        ],
      }
    } else if (createBlankNutritionProfile.value) {
      payload.nutritionProfileOps = {
        upsert: [
          {
            name: `${form.name.trim()} 手工空白档案`,
            dataSource: 'MANUAL',
            isPrimary: true,
            nutritionData: createEmptyIngredientNutritionFormValue(),
          },
        ],
      }
    }
  }

  return payload
}

function buildEvidence(): IngredientProposalEvidence | null {
  const hasAny = Boolean(
    form.frontImageUrl ||
      form.labelImageUrl ||
      form.servingUnitsPerDose ||
      form.productName.trim() ||
      form.productUrl.trim(),
  )
  if (!hasAny) return null
  return {
    frontImageUrl: form.frontImageUrl || null,
    labelImageUrl: form.labelImageUrl || null,
    servingUnitsPerDose: form.servingUnitsPerDose ?? null,
    productName: form.productName.trim() || null,
    productUrl: form.productUrl.trim() || null,
  }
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
  if (mode.value !== 'FIX' && form.ingredientType === IngredientType.FOOD && form.procurementEnabled) {
    if (
      !initialSku.purchaseUnit.trim() ||
      !initialSku.purchaseToBaseRatio ||
      initialSku.purchaseToBaseRatio <= 0 ||
      initialSku.currentPurchasePrice === undefined ||
      initialSku.currentPurchasePrice <= 0
    ) {
      ElMessage.warning('食材开启采购/生产时，请填写完整的采购单位、换算倍数和大于 0 的采购价')
      return
    }
  }

  const dto: CreateIngredientProposalDto = {
    action: mode.value === 'FIX' ? 'UPDATE' : 'CREATE',
    ingredientType: form.ingredientType,
    targetIngredientId: mode.value === 'FIX' ? props.fixIngredientId : null,
    title: form.title.trim(),
    source: mode.value === 'FIX' ? 'HEALTH_AUDIT' : 'WEB_ADMIN',
    payload: buildPayload(),
    rationale: form.rationale.trim() || null,
    evidence: buildEvidence(),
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
    toastApiError(error, '创建提案失败', (msg) => ElMessage.error(msg))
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

.nutrition-bind-box {
  width: 100%;
  display: flex;
  flex-direction: column;
}

.nutrition-search-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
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
