<template>
  <div class="tasting-pack-config-page">
    <div class="page-header">
      <div>
        <h2>试吃装定价与履约设置</h2>
        <p class="page-desc">
          试吃装全系统固定为<strong>每道食谱 2 袋 × 100g</strong>，与鲜食采用同一套「目标利润率」算价体系，单套冷链运费按实际成本并入包邮价（不参与利润率加成），顾客端统一展示「顺丰冷链包邮」。
          基础人工时薪、间接成本与包材单价复用
          <router-link to="/global-config">全局配置</router-link>。
        </p>
      </div>
      <div class="header-actions">
        <el-button :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">
          保存配置
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="saveError"
      class="save-error"
      type="error"
      :closable="false"
      show-icon
      :title="`保存失败：${saveError}`"
    />

    <el-card shadow="never" v-loading="loading">
      <el-form :model="form" label-width="180px">
        <el-divider content-position="left">总开关</el-divider>
        <el-form-item label="开启试吃装">
          <el-switch v-model="form.enabled" />
          <span class="form-tip">
            开启且至少有 1 款已上架商品时，小程序首页常驻展示试吃装入口（0 库存也照常接单并自动排产）
          </span>
        </el-form-item>

        <el-divider content-position="left">目标利润率定价</el-divider>
        <el-form-item label="试吃装目标利润率">
          <el-input-number
            v-model="targetMarginPercent"
            :min="0"
            :max="70"
            :step="1"
            :precision="1"
            style="width: 180px"
          />
          <span class="unit-suffix">%</span>
          <span class="form-tip">
            范围 0% ~ 70%，默认 25%。仅作用于商品成本，内含运费按实际成本实加不加成
          </span>
        </el-form-item>

        <el-form-item label="售价取整方式">
          <el-select v-model="form.priceRoundingMode" style="width: 260px">
            <el-option
              v-for="(label, code) in ROUNDING_MODE_LABELS"
              :key="code"
              :label="label"
              :value="code"
            />
          </el-select>
          <span class="form-tip">
            向上进位取整，确保实际毛利率不低于设定目标利润率
          </span>
        </el-form-item>

        <div class="formula-card">
          <div class="formula-title">算价公式说明（含邮费包邮一口价）</div>
          <div class="formula-main">
            商品包邮价 = 单套商品成本 ÷ (1 − 目标利润率) + 单套冷链运费
          </div>
          <ol class="formula-steps">
            <li>
              <strong>第 1 步 · 算单套商品成本</strong>：所选每道食谱各 2 袋 × 100g（200g）的原料/补剂成本 + 各食谱分摊人工 + 制造间接费用 + 100g 真空袋/标签 + 整套合算 1 次的冷链泡沫箱与冰袋；
            </li>
            <li>
              <strong>第 2 步 · 叠加商品目标利润率与冷链运费</strong>：用单套商品成本除以 (1 − {{ targetMarginPercent }}%)，再加上 1 套含包材毛重对应的顺丰冷链参考运费（邮费实加、不加成利润率），再按「{{ ROUNDING_MODE_LABELS[form.priceRoundingMode] }}」向上进位；
            </li>
            <li>
              <strong>第 3 步 · 顾客端统一包邮</strong>：对外展示含邮费的一口价并标注「顺丰冷链包邮」，结算页不再单独列出运费金额。
            </li>
          </ol>
        </div>

        <el-divider content-position="left">智能发货与缺货自动排产</el-divider>
        <el-form-item label="当日发货截单时间">
          <el-time-select
            v-model="form.dailyCutoffTime"
            start="09:00"
            step="00:30"
            end="23:30"
            style="width: 180px"
          />
          <span class="form-tip">
            全现货时：上海时间早于该时刻付款当天发，晚于或等于次日发（默认 18:00）
          </span>
        </el-form-item>

        <el-form-item label="缺货自动制作袋数">
          <el-input-number
            v-model="form.autoProduceBags"
            :min="1"
            :max="500"
            :step="10"
            style="width: 180px"
          />
          <span class="unit-suffix">袋 / 食谱（每袋 100g）</span>
          <span class="form-tip">
            某道食谱 100g 试吃袋库存不足时，自动生成 {{ form.autoProduceBags }} 袋（{{ form.autoProduceBags * 100 }}g）试吃装采购与制作单
          </span>
        </el-form-item>

        <el-form-item label="成品冷冻保质期">
          <el-input-number
            v-model="form.shelfLifeMonths"
            :min="1"
            :max="24"
            :step="1"
            style="width: 180px"
          />
          <span class="unit-suffix">个月（-18℃ 冷冻）</span>
          <span class="form-tip">
            用于厨房打印 100g 试吃袋热敏产品标签时标注保质期
          </span>
        </el-form-item>
      </el-form>
    </el-card>

    <!-- ============ 实时验算卡片 ============ -->
    <el-card shadow="never" class="quote-card">
      <template #header>
        <div class="card-header">
          <span>实时定价验算</span>
          <span class="card-header-desc">
            任选几道公开食谱（默认每道 2 袋 × 100g），按上方参数即时验算四项成本与最终售价
          </span>
        </div>
      </template>

      <div class="quote-picker">
        <el-select
          v-model="previewRecipeIds"
          multiple
          filterable
          placeholder="选择 1~12 道公开食谱进行验算"
          style="flex: 1"
        >
          <el-option
            v-for="recipe in recipeOptions"
            :key="recipe.recipeId"
            :label="`${recipe.name}（v${recipe.version}）`"
            :value="recipe.recipeId"
          />
        </el-select>
        <el-button type="primary" :loading="quoting" @click="handleQuote">
          实时验算
        </el-button>
      </div>

      <el-alert
        v-if="quoteError"
        class="quote-error"
        type="error"
        :closable="false"
        show-icon
        :title="quoteError"
      />

      <div v-if="quote" class="quote-result">
        <div class="quote-metrics">
          <div class="metric">
            <div class="metric-label">单套商品成本</div>
            <div class="metric-value">¥{{ quote.unitCost.toFixed(2) }}</div>
          </div>
          <div class="metric">
            <div class="metric-label">内含冷链运费（1 套）</div>
            <div class="metric-value">¥{{ (quote.unitShippingCost ?? 0).toFixed(2) }}</div>
          </div>
          <div class="metric">
            <div class="metric-label">进位前理论包邮价</div>
            <div class="metric-value">¥{{ quote.rawUnitPrice.toFixed(2) }}</div>
          </div>
          <div class="metric">
            <div class="metric-label">最终包邮售价</div>
            <div class="metric-value primary">¥{{ quote.unitPrice.toFixed(2) }}</div>
          </div>
          <div class="metric">
            <div class="metric-label">单套净毛利</div>
            <div class="metric-value">
              ¥{{ quote.unitProfit.toFixed(2) }}
              <span class="metric-sub">
                （商品毛利率 {{ (quote.actualMarginRate * 100).toFixed(1) }}%）
              </span>
            </div>
          </div>
        </div>

        <el-descriptions :column="4" size="small" border>
          <el-descriptions-item label="原料与补剂">
            ¥{{ quote.costBreakdown.costIngredients.toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="包材（袋/签/合箱）">
            ¥{{ quote.costBreakdown.costPackaging.toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="人工分摊">
            ¥{{ quote.costBreakdown.costLabor.toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="制造间接费用">
            ¥{{ quote.costBreakdown.costOverhead.toFixed(2) }}
          </el-descriptions-item>
        </el-descriptions>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ROUNDING_MODE_LABELS,
  tastingPackApi,
  type TastingPackConfig,
  type TastingPackQuote,
} from '@/api/tastingPack';
import { recipeApi } from '@/api/recipes';
import { RecipeStatus, type RecipeSummary } from '@/types/recipe';

const loading = ref(false);
const saving = ref(false);
const saveError = ref('');

const quoting = ref(false);
const quoteError = ref('');
const quote = ref<TastingPackQuote | null>(null);

const recipeOptions = ref<RecipeSummary[]>([]);
const previewRecipeIds = ref<string[]>([]);

const form = ref<TastingPackConfig>({
  enabled: false,
  targetMargin: 0.25,
  priceRoundingMode: 'CEIL_TO_1',
  dailyCutoffTime: '18:00',
  autoProduceBags: 40,
  shelfLifeMonths: 6,
  updatedAt: null,
});

const targetMarginPercent = computed({
  get: () => Math.round((form.value.targetMargin ?? 0.25) * 1000) / 10,
  set: (val: number) => {
    const safe = Number.isFinite(val) ? Math.max(0, Math.min(70, val)) : 25;
    form.value.targetMargin = Math.round(safe * 100) / 10000;
  },
});

async function load() {
  loading.value = true;
  try {
    const [config, recipes] = await Promise.all([
      tastingPackApi.getConfig(),
      recipeApi.list({ status: RecipeStatus.PUBLIC, page: 1, pageSize: 200 }),
    ]);
    form.value = config;
    recipeOptions.value = recipes.data || [];
    if (previewRecipeIds.value.length === 0 && recipeOptions.value.length > 0) {
      previewRecipeIds.value = recipeOptions.value
        .map((r) => r.recipeId)
        .filter((id): id is string => Boolean(id))
        .slice(0, 5);
    }
  } catch (error: any) {
    ElMessage.error(error?.message || '读取试吃装配置失败');
  } finally {
    loading.value = false;
  }
}

async function handleSave() {
  saving.value = true;
  saveError.value = '';
  try {
    form.value = await tastingPackApi.updateConfig({
      enabled: form.value.enabled,
      targetMargin: form.value.targetMargin,
      priceRoundingMode: form.value.priceRoundingMode,
      dailyCutoffTime: form.value.dailyCutoffTime,
      autoProduceBags: form.value.autoProduceBags,
      shelfLifeMonths: form.value.shelfLifeMonths,
    });
    ElMessage.success('已保存，顾客端下一次报价即刻生效');
  } catch (error: any) {
    saveError.value = error?.message || '未知错误';
  } finally {
    saving.value = false;
  }
}

async function handleQuote() {
  quoteError.value = '';
  if (previewRecipeIds.value.length === 0) {
    quoteError.value = '请先选择至少 1 道公开食谱';
    return;
  }
  quoting.value = true;
  try {
    quote.value = await tastingPackApi.quotePreview({
      specs: previewRecipeIds.value.map((recipeId) => ({
        recipeId,
        packageCount: 2,
        packageSpecG: 100,
      })),
      sets: 1,
      targetMargin: form.value.targetMargin,
      priceRoundingMode: form.value.priceRoundingMode,
    });
  } catch (error: any) {
    quoteError.value = error?.message || '验算失败';
  } finally {
    quoting.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.tasting-pack-config-page {
  padding: 20px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  gap: 16px;
}

.page-header h2 {
  margin: 0 0 6px;
  font-size: 20px;
}

.page-desc {
  margin: 0;
  color: #666;
  font-size: 13px;
  line-height: 1.7;
  max-width: 800px;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.save-error,
.quote-error {
  margin-bottom: 12px;
}

.unit-suffix {
  margin-left: 8px;
  color: #303133;
  font-size: 13px;
}

.form-tip {
  margin-left: 12px;
  color: #909399;
  font-size: 12px;
}

.formula-card {
  margin: 12px 0 20px 180px;
  padding: 14px 16px;
  background: #f8faf9;
  border: 1px solid #dce6e0;
  border-radius: 8px;
  max-width: 720px;
}

.formula-title {
  font-weight: 600;
  font-size: 13px;
  color: #1e3a2f;
  margin-bottom: 6px;
}

.formula-main {
  font-size: 15px;
  font-weight: 700;
  color: #1e3a2f;
  margin-bottom: 8px;
}

.formula-steps {
  margin: 0;
  padding-left: 18px;
  color: #555;
  font-size: 12px;
  line-height: 1.7;
}

.quote-card {
  margin-top: 16px;
}

.card-header {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.card-header-desc {
  color: #909399;
  font-size: 12px;
}

.quote-picker {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}

.quote-result {
  margin-top: 12px;
}

.quote-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
}

.metric {
  min-width: 150px;
  padding: 10px 14px;
  background: #f7f8fa;
  border-radius: 6px;
}

.metric-label {
  color: #888;
  font-size: 12px;
}

.metric-value {
  margin-top: 4px;
  font-size: 18px;
  font-weight: 600;
}

.metric-value.primary {
  color: #1e3a2f;
}

.metric-sub {
  font-size: 12px;
  font-weight: 400;
  color: #666;
}
</style>
