<template>
  <div class="tasting-bag-stock-page">
    <div class="page-header">
      <div>
        <h2>100g 试吃袋库存</h2>
        <p class="page-desc">
          按<strong>单道公开食谱的 100g 试吃袋</strong>统一记账，多款试吃装自动共享库存。
          缺货订单付款后系统会自动生成 {{ autoProduceBags }} 袋「试吃装采购」与「试吃装制作单」，厨房完工后自动入库并把排队订单推至待发货；也可在此手动盘点调整或点击「主动做 {{ autoProduceBags }} 袋」。
        </p>
      </div>
      <div class="header-actions">
        <el-button :loading="loading" @click="loadAll">刷新</el-button>
      </div>
    </div>

    <el-alert
      v-if="errorMessage"
      class="error-alert"
      type="error"
      :closable="false"
      show-icon
      :title="errorMessage"
    />

    <el-card shadow="never" v-loading="loading">
      <template #header>
        <div class="card-header">
          <span>各食谱 100g 试吃袋库存</span>
          <span class="card-sub">共 {{ stocks.length }} 道食谱</span>
        </div>
      </template>

      <el-table :data="stocks" border stripe>
        <el-table-column label="食谱" min-width="260">
          <template #default="{ row }">
            <div class="recipe-cell">
              <div class="thumb-16x9">
                <el-image
                  v-if="row.coverImageUrl"
                  :src="row.coverImageUrl"
                  class="thumb-img"
                  fit="cover"
                />
                <div v-else class="thumb-placeholder">16:9</div>
              </div>
              <div class="recipe-info">
                <div class="recipe-name">{{ row.recipeName }}</div>
                <div class="muted">100g / 袋</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="当前可用（现货）" width="140">
          <template #default="{ row }">
            <span class="stock-num" :class="{ low: row.availableBags <= 0 }">
              {{ row.availableBags }} 袋
            </span>
          </template>
        </el-table-column>

        <el-table-column label="已锁定（待发货）" width="140">
          <template #default="{ row }">
            {{ row.reservedBags }} 袋
          </template>
        </el-table-column>

        <el-table-column label="排队缺口" width="120">
          <template #default="{ row }">
            <el-tag
              v-if="row.pendingOrderBags > 0"
              size="small"
              type="warning"
            >
              缺 {{ row.pendingOrderBags }} 袋
            </el-tag>
            <span v-else class="muted">0</span>
          </template>
        </el-table-column>

        <el-table-column :label="`在途 ${autoProduceBags} 袋制作任务`" min-width="220">
          <template #default="{ row }">
            <template v-if="row.inTransitPlans.length > 0">
              <div
                v-for="plan in row.inTransitPlans"
                :key="plan.id"
                class="transit-row"
              >
                <el-tag size="small" type="info">
                  {{ plan.plannedDate }} · {{ plan.plannedBags }} 袋
                </el-tag>
                <span class="muted">{{ planStatusText(plan.status) }}</span>
              </div>
            </template>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openAdjust(row)">
              盘点调整
            </el-button>
            <el-button
              link
              type="success"
              :loading="producingId === row.recipeId"
              @click="handleProduce(row)"
            >
              主动做 {{ autoProduceBags }} 袋
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never" class="ledger-card" v-loading="loading">
      <template #header>
        <div class="card-header">
          <span>100g 试吃袋出入库流水</span>
          <span class="card-sub">最近 50 条</span>
        </div>
      </template>

      <el-table :data="ledger" border stripe size="small">
        <el-table-column prop="createdAt" label="时间" width="180">
          <template #default="{ row }">
            {{ formatDateTime(row.createdAt) }}
          </template>
        </el-table-column>
        <el-table-column prop="recipeName" label="食谱" min-width="180" />
        <el-table-column label="变动" width="110">
          <template #default="{ row }">
            <span :class="row.delta > 0 ? 'delta-pos' : 'delta-neg'">
              {{ row.delta > 0 ? `+${row.delta}` : row.delta }} 袋
            </span>
          </template>
        </el-table-column>
        <el-table-column label="原因" width="140">
          <template #default="{ row }">
            {{ BAG_LEDGER_REASON_LABELS[row.reason] || row.reason }}
          </template>
        </el-table-column>
        <el-table-column prop="note" label="备注" min-width="220" />
      </el-table>
    </el-card>

    <!-- 盘点调整弹窗 -->
    <el-dialog
      v-model="adjustVisible"
      :title="`盘点调整 · ${adjustTarget?.recipeName || ''}`"
      width="460px"
    >
      <el-form label-width="100px">
        <el-form-item label="当前可用">
          <strong>{{ adjustTarget?.availableBags ?? 0 }} 袋</strong>
        </el-form-item>
        <el-form-item label="调整袋数" required>
          <el-input-number v-model="adjustForm.delta" :step="1" />
          <div class="form-tip">正数为盘盈/手工入库，负数为盘亏/报损</div>
        </el-form-item>
        <el-form-item label="调整原因" required>
          <el-input
            v-model="adjustForm.note"
            maxlength="200"
            placeholder="例如：冷库盘点补录 10 袋"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="adjustVisible = false">取消</el-button>
        <el-button type="primary" :loading="adjusting" @click="submitAdjust">
          确认调整
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  BAG_LEDGER_REASON_LABELS,
  tastingPackApi,
  type RecipeBagLedgerRow,
  type RecipeBagStockRow,
} from '@/api/tastingPack';

const loading = ref(false);
const errorMessage = ref('');
const stocks = ref<RecipeBagStockRow[]>([]);
const ledger = ref<RecipeBagLedgerRow[]>([]);
const producingId = ref<string | null>(null);
const autoProduceBags = ref<number>(40);

const adjustVisible = ref(false);
const adjusting = ref(false);
const adjustTarget = ref<RecipeBagStockRow | null>(null);
const adjustForm = ref({ delta: 0, note: '' });

async function loadAll() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const [stockRes, ledgerRes, configRes] = await Promise.all([
      tastingPackApi.listRecipeBagStocks(),
      tastingPackApi.listRecipeBagLedger({ limit: 50 }),
      tastingPackApi.getConfig().catch(() => null),
    ]);
    stocks.value = stockRes.items || [];
    ledger.value = ledgerRes.items || [];
    if (configRes?.autoProduceBags && configRes.autoProduceBags > 0) {
      autoProduceBags.value = configRes.autoProduceBags;
    }
  } catch (error: any) {
    errorMessage.value = error?.message || '读取 100g 试吃袋库存失败';
  } finally {
    loading.value = false;
  }
}

function openAdjust(row: RecipeBagStockRow) {
  adjustTarget.value = row;
  adjustForm.value = { delta: 0, note: '' };
  adjustVisible.value = true;
}

async function submitAdjust() {
  if (!adjustTarget.value) return;
  if (!adjustForm.value.delta) {
    ElMessage.warning('调整袋数不能为 0');
    return;
  }
  if (!adjustForm.value.note.trim()) {
    ElMessage.warning('请填写调整原因');
    return;
  }
  adjusting.value = true;
  try {
    await tastingPackApi.adjustRecipeBagStock(adjustTarget.value.recipeId, {
      delta: adjustForm.value.delta,
      note: adjustForm.value.note.trim(),
    });
    ElMessage.success('库存已调整');
    adjustVisible.value = false;
    await loadAll();
  } catch (error: any) {
    ElMessage.error(error?.message || '库存调整失败');
  } finally {
    adjusting.value = false;
  }
}

async function handleProduce(row: RecipeBagStockRow) {
  const bags = autoProduceBags.value || 40;
  try {
    await ElMessageBox.confirm(
      `确定为「${row.recipeName}」主动发起 ${bags} 袋（${(bags * 100).toLocaleString()}g）试吃装制作吗？系统将自动合并进当日「试吃装采购」清单，采购完成后自动出厨房制作单。`,
      `主动做 ${bags} 袋`,
      { type: 'info' },
    );
  } catch {
    return;
  }

  producingId.value = row.recipeId;
  try {
    const res = await tastingPackApi.triggerRecipeBagProduction(row.recipeId, {
      bags,
    });
    ElMessage.success(
      `已创建试吃备货单 ${res.planNo}（${res.plannedBags} 袋，预计制作日 ${res.plannedDate}）`,
    );
    await loadAll();
  } catch (error: any) {
    ElMessage.error(error?.message || '触发试吃备货失败');
  } finally {
    producingId.value = null;
  }
}

function planStatusText(status: string): string {
  const map: Record<string, string> = {
    PLANNED: '待采购',
    PURCHASING: '采购中',
    SCHEDULED: '制作中',
    COMPLETED: '已完工',
    STOCKED: '已入库',
  };
  return map[status] || status;
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

onMounted(loadAll);
</script>

<style scoped>
.tasting-bag-stock-page {
  padding: 20px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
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
  max-width: 820px;
}

.error-alert {
  margin-bottom: 12px;
}

.card-header {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-weight: 600;
}

.card-sub,
.muted {
  color: #909399;
  font-size: 12px;
  font-weight: 400;
}

.recipe-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.thumb-16x9 {
  width: 80px;
  aspect-ratio: 16 / 9;
  border-radius: 4px;
  overflow: hidden;
  background: #f5f7fa;
  flex-shrink: 0;
}

.thumb-img {
  width: 100%;
  height: 100%;
  display: block;
}

.thumb-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #c0c4cc;
  font-size: 11px;
}

.recipe-name {
  font-weight: 600;
}

.stock-num {
  font-weight: 600;
  color: #1e3a2f;
}

.stock-num.low {
  color: #d48806;
}

.transit-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.ledger-card {
  margin-top: 16px;
}

.delta-pos {
  color: #2f855a;
  font-weight: 600;
}

.delta-neg {
  color: #c53030;
  font-weight: 600;
}

.form-tip {
  margin-top: 4px;
  color: #909399;
  font-size: 12px;
}
</style>
