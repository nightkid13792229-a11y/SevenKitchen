<template>
  <div class="label-print-page">
    <div class="toolbar no-print">
      <div>
        <h2>分装标签</h2>
        <p class="page-desc">
          订单 <strong>{{ data?.orderNo || '—' }}</strong> ·
          共 <strong>{{ data?.labels.length || 0 }}</strong> 张标签<template v-if="coverLabelCount > 0">（含 <strong>{{ coverLabelCount }}</strong> 张外袋套装封面）</template>。
          点「打印标签」后用浏览器打印，A4 标签纸每页 20 张（5 列 × 4 行，40×60mm）。
        </p>
      </div>
      <div class="toolbar-actions">
        <el-button @click="goBack">返回</el-button>
        <el-button type="primary" :disabled="!data" @click="handlePrint">
          打印标签
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="errorMessage"
      class="no-print"
      type="error"
      :title="errorMessage"
      show-icon
      :closable="false"
    />

    <div v-loading="loading" class="label-sheet">
      <template v-for="label in data?.labels || []" :key="label.labelId">
        <!-- 外袋套装封面贴（每套 1 张，单套与多套统一生成） -->
        <div v-if="label.labelType === 'SET_COVER'" class="label-card label-card-cover">
          <div class="cover-header">
            <span class="cover-brand">{{ data?.brandName }}</span>
            <span class="cover-tag">外袋套装封面</span>
          </div>
          <div class="cover-hero">
            <div class="cover-hero-title">
              {{ (label.setTotal || label.bagTotal || 1) > 1 ? `第 ${label.setIndex || label.bagIndex} / ${label.setTotal || label.bagTotal} 套` : '单套全量' }}
            </div>
            <div class="cover-hero-sub">每次做饭拆用本套全部小袋</div>
          </div>
          <div v-if="label.recipeName" class="cover-recipe">{{ label.recipeName }}</div>
          <div v-if="label.totalWeightG && label.totalWeightG > 0" class="cover-weight">
            本套适配食材：{{ Math.round(label.totalWeightG) }}g（约 {{ (label.totalWeightG / 500).toFixed(1) }} 斤）
          </div>
          <div class="cover-list-title">内含 {{ (label.coverItems || []).length }} 袋补剂：</div>
          <div class="cover-list-grid">
            <div
              v-for="(item, idx) in label.coverItems || []"
              :key="idx"
              class="cover-list-item"
            >
              {{ item.name }} {{ item.amountText }}
            </div>
          </div>
          <div class="cover-footer">
            <span>{{ data?.orderNo }}</span>
            <span class="cover-receiver">{{ data?.receiverName }}</span>
          </div>
        </div>

        <!-- 小袋补剂标签（去除「原品」与「已换款」，统一「分装 / 整袋加入 / 使用」） -->
        <div v-else class="label-card">
          <div class="label-header-row">
            <span class="label-brand">{{ data?.brandName }}</span>
            <span class="label-set-badge">
              {{ label.bagTotal > 1 ? `第 ${label.bagIndex}/${label.bagTotal} 套` : '单套全量' }}
            </span>
          </div>
          <div class="label-name-row">
            <span class="label-name">{{ label.productName }}</span>
            <span v-if="label.physicalFormLabel" class="label-form-badge">
              {{ label.physicalFormLabel }}
            </span>
          </div>
          <div v-if="label.brand || label.sourceProduct" class="label-brand-line">
            品牌：{{ label.brand || label.sourceProduct }}
          </div>
          <div class="label-amount">分装 {{ label.amountText }}</div>
          <div class="label-divider"></div>
          <div class="label-row">
            <span class="label-key">分装日期</span>
            <span class="label-value">{{ label.packedDate }}</span>
          </div>
          <div class="label-row">
            <span class="label-key">有效期至</span>
            <span class="label-value strong">{{ label.expiryDate }}</span>
          </div>
          <div v-if="label.batchNo" class="label-row">
            <span class="label-key">批号</span>
            <span class="label-value">{{ label.batchNo }}</span>
          </div>
          <div class="label-row">
            <span class="label-key">储存</span>
            <span class="label-value">{{ label.storageCondition }}</span>
          </div>
          <div v-if="label.usageText" class="label-row">
            <span class="label-key">用法</span>
            <span class="label-value strong">{{ label.usageText }}</span>
          </div>
          <div v-if="label.recipeSpecText" class="label-row">
            <span class="label-key">适配</span>
            <span class="label-value strong">{{ label.recipeSpecText }}</span>
          </div>
          <div v-if="label.sourceExpiryDate" class="label-row">
            <span class="label-key">原瓶效期</span>
            <span class="label-value">{{ label.sourceExpiryDate }}</span>
          </div>
          <div class="label-row">
            <span class="label-key">订单</span>
            <span class="label-value">
              {{ data?.orderNo }}<template v-if="data?.receiverName"> / {{ data?.receiverName }}</template>
            </span>
          </div>
          <div class="label-disclaimer">{{ label.disclaimer }}</div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { supplementOrderApi, type SupplementOrderLabels } from '@/api/supplementShop';

const route = useRoute();
const router = useRouter();

const loading = ref(false);
const data = ref<SupplementOrderLabels | null>(null);
const errorMessage = ref('');
const coverLabelCount = computed(
  () => (data.value?.labels || []).filter((label) => label.labelType === 'SET_COVER').length,
);

async function load() {
  const orderId = String(route.params.id || '');
  if (!orderId) {
    errorMessage.value = '缺少订单 ID';
    return;
  }

  loading.value = true;
  try {
    data.value = await supplementOrderApi.labels(orderId);
  } catch (error: any) {
    errorMessage.value = error?.message || '标签数据加载失败';
  } finally {
    loading.value = false;
  }
}

async function handlePrint() {
  if (!data.value || data.value.labels.length === 0) {
    ElMessage.warning('没有可打印的标签');
    return;
  }
  const orderId = String(route.params.id);
  const labelIds = data.value.labels.map((label) => label.labelId);
  const onAfterPrint = async () => {
    window.removeEventListener('afterprint', onAfterPrint);
    try {
      await supplementOrderApi.recordLabelsPrinted(orderId, labelIds);
    } catch {
      // 留痕失败不影响已经打印的纸
    }
  };
  window.addEventListener('afterprint', onAfterPrint);
  window.print();
}

function goBack() {
  // 补剂订单已并入订单中心：打完标签回到补剂筛选，不用自己重新找。
  router.push({ path: '/order-center', query: { type: 'SUPPLEMENT' } });
}

onMounted(load);
</script>

<style scoped>
.label-print-page {
  padding: 20px;
}

.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}

.toolbar h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
}

.page-desc {
  margin: 8px 0 0;
  font-size: 13px;
  color: #909399;
  max-width: 720px;
}

.toolbar-actions {
  display: flex;
  gap: 12px;
  flex-shrink: 0;
}

.label-sheet {
  display: flex;
  flex-wrap: wrap;
  gap: 6mm;
  padding: 4mm;
  background: #f5f6f8;
  border-radius: 8px;
  min-height: 120px;
}

/* 40mm × 60mm 竖版单张标签，A4 每页 5 列 × 4 行 */
.label-card {
  width: 40mm;
  height: 60mm;
  box-sizing: border-box;
  padding: 2mm 2.5mm;
  background: #ffffff;
  border: 0.2mm dashed #c0c4cc;
  overflow: hidden;
  font-family: 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #000000;
  display: flex;
  flex-direction: column;
}

.label-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1mm;
}

.label-brand {
  font-size: 6pt;
  color: #606266;
  letter-spacing: 0.2pt;
}

.label-set-badge {
  font-size: 6pt;
  font-weight: 700;
  color: #000000;
}

.label-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1mm;
  margin-top: 0.5mm;
}

.label-name {
  font-size: 10.5pt;
  font-weight: 700;
  line-height: 1.15;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.label-form-badge {
  font-size: 6.5pt;
  font-weight: 700;
  border: 0.25mm solid #000000;
  padding: 0.2mm 1mm;
  line-height: 1.1;
  flex-shrink: 0;
}

.label-brand-line {
  font-size: 7pt;
  font-weight: 700;
  color: #111111;
  line-height: 1.2;
  margin-top: 0.4mm;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.label-amount {
  font-size: 11.5pt;
  font-weight: 700;
  line-height: 1.1;
  margin-top: 0.4mm;
}

.label-card-cover {
  border-color: #1e3a2f;
}

.cover-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 6pt;
  font-weight: 700;
  padding-bottom: 0.6mm;
  border-bottom: 0.2mm solid #000000;
}

.cover-hero {
  margin-top: 1.2mm;
  background: #000000;
  color: #ffffff;
  text-align: center;
  padding: 1.4mm 1mm;
  border-radius: 0.8mm;
}

.cover-hero-title {
  font-size: 11pt;
  font-weight: 700;
  line-height: 1.1;
}

.cover-hero-sub {
  font-size: 5.5pt;
  margin-top: 0.4mm;
}

.cover-recipe {
  margin-top: 1.2mm;
  font-size: 7.5pt;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cover-weight {
  margin-top: 0.8mm;
  padding: 0.8mm 1mm;
  border: 0.25mm solid #000000;
  border-radius: 0.6mm;
  font-size: 6pt;
  font-weight: 700;
}

.cover-list-title {
  margin-top: 1mm;
  font-size: 6pt;
  font-weight: 700;
}

.cover-list-grid {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 0.5mm 1mm;
  margin-top: 0.6mm;
  font-size: 5.5pt;
  line-height: 1.25;
}

.cover-list-item {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cover-footer {
  flex-shrink: 0;
  margin-top: auto;
  padding-top: 0.6mm;
  border-top: 0.2mm solid #000000;
  display: flex;
  justify-content: space-between;
  gap: 1.5mm;
  font-size: 5.8pt;
}

.cover-receiver {
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 16mm;
}

.label-divider {
  height: 0.2mm;
  background: #000000;
  margin: 1mm 0 0.8mm;
}

.label-row {
  display: flex;
  font-size: 6.5pt;
  line-height: 1.35;
}

.label-key {
  width: 12mm;
  flex-shrink: 0;
  color: #303133;
}

.label-value {
  flex: 1;
  color: #000000;
  word-break: break-all;
}

.label-value.strong {
  font-weight: 700;
}

.label-disclaimer {
  margin-top: auto;
  font-size: 6pt;
  color: #303133;
  border-top: 0.2mm solid #dcdfe6;
  padding-top: 0.6mm;
}
</style>

<!-- 打印规则用非 scoped 样式，才能隐藏后台的侧边栏与操作按钮 -->
<style>
@media print {
  @page {
    size: A4;
    margin: 5mm;
  }

  body,
  html {
    background: #ffffff !important;
  }

  .no-print,
  .el-aside,
  .el-header,
  .el-menu,
  .el-breadcrumb {
    display: none !important;
  }

  .el-main {
    padding: 0 !important;
    overflow: visible !important;
  }

  .label-print-page {
    padding: 0 !important;
  }

  .label-sheet {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    padding: 0;
    background: transparent;
    border-radius: 0;
    min-height: 0;
  }

  .label-card {
    /* 40×60mm 精确尺寸，网格对齐 A4 标签纸 */
    width: 40mm;
    height: 60mm;
    border: none;
    page-break-inside: avoid;
    break-inside: avoid;
  }
}
</style>
