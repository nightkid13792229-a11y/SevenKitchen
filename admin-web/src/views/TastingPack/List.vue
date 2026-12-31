<template>
  <div class="tasting-pack-list-page">
    <div class="page-header">
      <div>
        <h2>试吃装商品</h2>
        <p class="page-desc">
          全系统试吃装统一锁定为<strong>每道食谱 2 袋 × 100g</strong>。售价按「目标利润率」自动核算，规则在
          <router-link to="/settings/pricing?tab=tasting">定价设置 → 试吃装</router-link>维护。
        </p>
      </div>
      <div class="header-actions">
        <el-button :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" @click="openCreate">新建试吃装</el-button>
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
      <el-table :data="packs" border stripe>
        <el-table-column label="试吃装商品" min-width="280">
          <template #default="{ row }">
            <div class="pack-cell">
              <div class="cover-16x9-thumb">
                <el-image
                  v-if="row.coverImageUrl"
                  :src="row.coverImageUrl"
                  class="cover-img"
                  fit="cover"
                />
                <div v-else class="cover-placeholder">16:9</div>
              </div>
              <div class="pack-text">
                <div class="pack-name">{{ row.name }}</div>
                <div class="pack-sub">{{ row.subtitle || '—' }}</div>
                <div class="pack-code">编号 {{ row.code }}</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="包含食谱（固定 2 袋 × 100g / 道）" min-width="240">
          <template #default="{ row }">
            <div class="items-cell">
              <el-tag
                v-for="item in row.items"
                :key="item.id"
                size="small"
                class="item-tag"
              >
                {{ item.name }}
              </el-tag>
            </div>
            <div class="muted">
              共 {{ row.totalPacks || row.items.length * (row.bagsPerRecipe || 2) }} 袋 · 总净重 {{ row.totalNetWeightG || row.items.length * (row.bagsPerRecipe || 2) * (row.packSpecG || 100) }}g
            </div>
          </template>
        </el-table-column>

        <el-table-column label="成本 / 包邮价 / 毛利" width="230">
          <template #default="{ row }">
            <template v-if="row.pricingAvailable === false">
              <div class="price-line">
                <el-tag
                  size="small"
                  :type="describePricingUnavailable(row.pricingError).isUnpublished ? 'warning' : 'danger'"
                >
                  {{ describePricingUnavailable(row.pricingError).tagLabel }}
                </el-tag>
              </div>
              <div
                class="muted"
                :style="{ color: describePricingUnavailable(row.pricingError).isUnpublished ? '#e6a23c' : '#f56c6c' }"
              >
                {{ describePricingUnavailable(row.pricingError).helperText }}
              </div>
              <div v-if="row.pricingError" class="muted">
                {{ row.pricingError }}
              </div>
            </template>
            <template v-else>
              <div class="price-line">
                <span class="price">¥{{ row.unitPrice }}</span>
                <el-tag size="small" type="success">包邮</el-tag>
                <el-tag v-if="row.isManualPrice" size="small" type="warning">
                  手动定价
                </el-tag>
              </div>
              <div class="muted">
                成本 ¥{{ row.unitCost }} · 含运费 ¥{{ (row.unitShippingCost ?? 0).toFixed(2) }}
              </div>
              <div class="muted">
                净毛利 ¥{{ row.unitProfit }}（{{ ((row.actualMarginRate ?? 0) * 100).toFixed(1) }}%）
              </div>
            </template>
          </template>
        </el-table-column>

        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag
              :type="
                row.status === 'ACTIVE'
                  ? 'success'
                  : row.status === 'DRAFT'
                    ? 'info'
                    : 'warning'
              "
              size="small"
            >
              {{ PACK_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button link type="primary" @click="copyLink(row)">
              复制链接
            </el-button>
            <el-button
              v-if="row.status !== 'ACTIVE'"
              link
              type="success"
              @click="publish(row)"
            >
              上架
            </el-button>
            <el-button v-else link type="warning" @click="unpublish(row)">
              下架
            </el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-empty v-if="!loading && packs.length === 0" description="还没有试吃装商品">
        <el-button type="primary" @click="openCreate">新建第一个</el-button>
      </el-empty>
    </el-card>

    <!-- ========== 新建 / 编辑 ========== -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑试吃装' : '新建试吃装'"
      width="780px"
      :close-on-click-modal="false"
    >
      <el-form :model="form" label-width="120px">
        <el-form-item label="商品名称" required>
          <el-input
            v-model="form.name"
            maxlength="100"
            show-word-limit
            placeholder="例如：成犬经典 5 味试吃装"
          />
        </el-form-item>

        <el-form-item label="简短描述">
          <el-input
            v-model="form.subtitle"
            maxlength="200"
            show-word-limit
            placeholder="选填，一句话说明适合哪些狗狗"
          />
        </el-form-item>

        <el-form-item label="16:9 封面图">
          <div class="cover-upload-row">
            <el-upload
              :show-file-list="false"
              accept="image/*"
              :http-request="handleCoverUpload"
            >
              <div class="cover-upload-box">
                <el-image
                  v-if="form.coverImageUrl"
                  :src="form.coverImageUrl"
                  class="cover-img"
                  fit="cover"
                />
                <div v-else class="cover-upload-empty">
                  <span>{{ uploadingCover ? '上传中...' : '点击上传 16:9 封面图' }}</span>
                </div>
              </div>
            </el-upload>
            <div class="cover-upload-actions">
              <div class="form-tip-block">
                建议尺寸 750×422（严格 16:9 横图），与全站食谱封面比例一致
              </div>
              <el-button
                v-if="form.coverImageUrl"
                link
                type="danger"
                @click="form.coverImageUrl = ''"
              >
                清除封面
              </el-button>
            </div>
          </div>
        </el-form-item>

        <el-form-item label="包含食谱" required>
          <el-select
            v-model="selectedRecipeIds"
            multiple
            filterable
            placeholder="从已公开（PUBLIC）的食谱中选择 1~12 道"
            style="width: 100%"
          >
            <el-option
              v-for="recipe in recipeOptions"
              :key="recipe.recipeId"
              :label="`${recipe.name}（v${recipe.version}）`"
              :value="recipe.recipeId"
            />
          </el-select>
          <div class="form-tip-block">
            仅展示已公开食谱（不含私有定制与草稿）。全系统固定 <strong>2 袋 × 100g / 道</strong>，当前合计：
            <strong>共 {{ selectedRecipeIds.length * 2 }} 袋 · 总净重 {{ selectedRecipeIds.length * 200 }}g</strong>
          </div>

          <div v-if="selectedRecipeCards.length > 0" class="selected-recipe-grid">
            <div
              v-for="(recipe, idx) in selectedRecipeCards"
              :key="recipe.recipeId"
              class="selected-recipe-card"
            >
              <div class="recipe-card-thumb">
                <el-image
                  v-if="recipe.coverImageUrl"
                  :src="recipe.coverImageUrl"
                  class="cover-img"
                  fit="cover"
                />
                <div v-else class="cover-placeholder">16:9</div>
              </div>
              <div class="recipe-card-info">
                <div class="recipe-card-name">
                  {{ recipe.name }}
                  <el-tag
                    v-if="recipe.isUnavailable"
                    size="small"
                    type="warning"
                    style="margin-left: 4px"
                  >
                    已下架
                  </el-tag>
                </div>
                <div class="recipe-card-spec">2 袋 × 100g</div>
              </div>
              <div class="recipe-card-ops">
                <el-button
                  link
                  size="small"
                  :disabled="idx === 0"
                  @click="moveRecipe(idx, -1)"
                >
                  上移
                </el-button>
                <el-button
                  link
                  size="small"
                  :disabled="idx === selectedRecipeCards.length - 1"
                  @click="moveRecipe(idx, 1)"
                >
                  下移
                </el-button>
              </div>
            </div>
          </div>
        </el-form-item>

        <el-form-item label="实时价格预览">
          <div class="live-quote-box">
            <template v-if="previewLoading">正在按最新成本核算售价...</template>
            <template v-else-if="liveQuote">
              商品成本 <strong>¥{{ liveQuote.unitCost.toFixed(2) }}</strong>
              + 内含运费 <strong>¥{{ (liveQuote.unitShippingCost ?? 0).toFixed(2) }}</strong>
              → 自动核算包邮价
              <strong class="price">¥{{ liveQuote.unitPrice.toFixed(2) }}</strong>
              （单套净毛利 ¥{{ liveQuote.unitProfit.toFixed(2) }}，商品毛利率
              {{ (liveQuote.actualMarginRate * 100).toFixed(1) }}%）
            </template>
            <template v-else>选择食谱后自动显示实时成本与目标利润率售价</template>
          </div>
        </el-form-item>

        <el-form-item label="手动指定售价">
          <el-input-number
            v-model="form.manualPrice"
            :min="1"
            :step="1"
            :precision="2"
            placeholder="留空 = 按目标利润率自动算"
          />
          <el-button
            v-if="form.manualPrice !== null"
            link
            type="primary"
            style="margin-left: 8px"
            @click="form.manualPrice = null"
          >
            恢复自动算价
          </el-button>
          <div class="form-tip-block">
            留空时实时按「定价设置 → 试吃装」含邮费包邮公式核算；填写则固定按此包邮价售卖
          </div>
        </el-form-item>

        <el-form-item label="排序权重">
          <el-input-number v-model="form.sortOrder" :min="0" :step="1" />
          <span class="form-tip">数字越小越靠前</span>
        </el-form-item>
      </el-form>

      <el-alert
        v-if="dialogError"
        type="error"
        :closable="false"
        show-icon
        :title="dialogError"
      />

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox, type UploadRequestOptions } from 'element-plus';
import {
  PACK_STATUS_LABELS,
  tastingPackApi,
  type TastingPackListRow,
  type TastingPackQuote,
} from '@/api/tastingPack';
import { recipeApi } from '@/api/recipes';
import { RecipeStatus, type RecipeSummary } from '@/types/recipe';
import {
  buildSelectedRecipeCards,
  createLatestRequestGuard,
  describePricingUnavailable,
} from './tastingPackHelpers';

const loading = ref(false);
const saving = ref(false);
const uploadingCover = ref(false);
const errorMessage = ref('');
const packs = ref<TastingPackListRow[]>([]);
const recipeOptions = ref<RecipeSummary[]>([]);

const dialogVisible = ref(false);
const dialogError = ref('');
const editingId = ref<string | null>(null);
const selectedRecipeIds = ref<string[]>([]);

const previewLoading = ref(false);
const liveQuote = ref<TastingPackQuote | null>(null);
const previewGuard = createLatestRequestGuard();
const editingSnapshotItems = ref<
  Array<{ recipeId: string; name?: string | null; coverImageUrl?: string | null }>
>([]);

const form = ref({
  name: '',
  subtitle: '',
  coverImageUrl: '',
  manualPrice: null as number | null,
  sortOrder: 0,
});

const recipeById = computed(() => {
  const map = new Map<string, RecipeSummary>();
  for (const r of recipeOptions.value) {
    if (r.recipeId) {
      map.set(r.recipeId, r);
    }
  }
  return map;
});

const snapshotItemsById = computed(() => {
  const map = new Map<string, { name?: string | null; coverImageUrl?: string | null }>();
  for (const item of editingSnapshotItems.value) {
    if (item.recipeId) {
      map.set(item.recipeId, item);
    }
  }
  return map;
});

const selectedRecipeCards = computed(() =>
  buildSelectedRecipeCards({
    selectedRecipeIds: selectedRecipeIds.value,
    publicRecipesById: recipeById.value,
    snapshotItemsById: snapshotItemsById.value,
  }),
);

watch(
  [selectedRecipeIds, () => form.value.manualPrice],
  async ([ids]) => {
    const seq = previewGuard.next();
    if (!dialogVisible.value || ids.length === 0) {
      liveQuote.value = null;
      previewLoading.value = false;
      return;
    }
    previewLoading.value = true;
    try {
      const nextQuote = await tastingPackApi.quotePreview({
        specs: ids.map((recipeId) => ({
          recipeId,
          packageCount: 2,
          packageSpecG: 100,
        })),
        sets: 1,
        manualUnitPrice: form.value.manualPrice,
      });
      if (previewGuard.isLatest(seq)) {
        liveQuote.value = nextQuote;
      }
    } catch {
      if (previewGuard.isLatest(seq)) {
        liveQuote.value = null;
      }
    } finally {
      if (previewGuard.isLatest(seq)) {
        previewLoading.value = false;
      }
    }
  },
  { deep: true },
);

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const [list, recipes] = await Promise.all([
      tastingPackApi.listPacks(),
      recipeApi.list({ status: RecipeStatus.PUBLIC, page: 1, pageSize: 200 }),
    ]);
    packs.value = list.items || [];
    recipeOptions.value = recipes.data || [];
  } catch (error: any) {
    errorMessage.value = error?.message || '读取试吃装商品失败';
  } finally {
    loading.value = false;
  }
}

async function handleCoverUpload(options: UploadRequestOptions) {
  uploadingCover.value = true;
  try {
    const res = await recipeApi.uploadImage(options.file as File);
    form.value.coverImageUrl = res.url;
    ElMessage.success('封面上传成功');
  } catch (error: any) {
    ElMessage.error(error?.message || '封面上传失败');
  } finally {
    uploadingCover.value = false;
  }
}

function moveRecipe(index: number, delta: number) {
  const next = [...selectedRecipeIds.value];
  const target = index + delta;
  if (target < 0 || target >= next.length) return;
  const a = next[index];
  const b = next[target];
  if (a !== undefined && b !== undefined) {
    next[index] = b;
    next[target] = a;
    selectedRecipeIds.value = next;
  }
}

function resetForm() {
  form.value = {
    name: '',
    subtitle: '',
    coverImageUrl: '',
    manualPrice: null,
    sortOrder: 0,
  };
  selectedRecipeIds.value = [];
  editingSnapshotItems.value = [];
  liveQuote.value = null;
  dialogError.value = '';
}

function openCreate() {
  editingId.value = null;
  resetForm();
  dialogVisible.value = true;
}

function openEdit(row: TastingPackListRow) {
  editingId.value = row.id;
  form.value = {
    name: row.name,
    subtitle: row.subtitle || '',
    coverImageUrl: row.coverImageUrl || '',
    manualPrice: row.manualPrice,
    sortOrder: row.sortOrder,
  };
  editingSnapshotItems.value = row.items.map((item) => ({
    recipeId: item.recipeId,
    name: item.name,
    coverImageUrl: (item as any).coverImageUrl || null,
  }));
  selectedRecipeIds.value = row.items.map((item) => item.recipeId);
  dialogError.value = '';
  dialogVisible.value = true;
}

async function submit() {
  dialogError.value = '';

  if (!form.value.name.trim()) {
    dialogError.value = '请填写商品名称';
    return;
  }
  if (selectedRecipeIds.value.length === 0) {
    dialogError.value = '至少需要选择 1 道公开食谱';
    return;
  }

  const payload = {
    name: form.value.name.trim(),
    subtitle: form.value.subtitle.trim() || null,
    coverImageUrl: form.value.coverImageUrl.trim() || null,
    manualPrice: form.value.manualPrice,
    sortOrder: form.value.sortOrder,
    items: selectedRecipeIds.value.map((recipeId, index) => ({
      recipeId,
      sortOrder: index,
    })),
  };

  saving.value = true;
  try {
    if (editingId.value) {
      await tastingPackApi.updatePack(editingId.value, payload);
      ElMessage.success('已保存');
    } else {
      await tastingPackApi.createPack(payload);
      ElMessage.success('已创建，确认无误后请点击「上架」');
    }
    dialogVisible.value = false;
    await load();
  } catch (error: any) {
    dialogError.value = error?.message || '保存失败';
  } finally {
    saving.value = false;
  }
}

async function publish(row: TastingPackListRow) {
  try {
    await tastingPackApi.publishPack(row.id);
    ElMessage.success(`「${row.name}」已上架`);
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '上架失败');
  }
}

async function unpublish(row: TastingPackListRow) {
  try {
    await tastingPackApi.unpublishPack(row.id);
    ElMessage.success(`「${row.name}」已下架`);
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '下架失败');
  }
}

async function remove(row: TastingPackListRow) {
  try {
    await ElMessageBox.confirm(
      `确定删除「${row.name}」吗？有历史记录的商品请改为下架。`,
      '删除确认',
      { type: 'warning' },
    );
  } catch {
    return;
  }

  try {
    await tastingPackApi.removePack(row.id);
    ElMessage.success('已删除');
    await load();
  } catch (error: any) {
    ElMessage.error(error?.message || '删除失败');
  }
}

async function copyLink(row: TastingPackListRow) {
  const path = `pages/tasting-pack/index?packId=${row.code}`;
  try {
    await navigator.clipboard.writeText(path);
    ElMessage.success('小程序页面路径已复制');
  } catch {
    ElMessageBox.alert(path, '小程序页面路径', { type: 'info' });
  }
}

onMounted(load);
</script>

<style scoped>
.tasting-pack-list-page {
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
  max-width: 820px;
  color: #666;
  font-size: 13px;
  line-height: 1.7;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.error-alert {
  margin-bottom: 12px;
}

.pack-cell {
  display: flex;
  gap: 12px;
  align-items: center;
}

.cover-16x9-thumb {
  width: 96px;
  aspect-ratio: 16 / 9;
  border-radius: 6px;
  overflow: hidden;
  background: #f5f7fa;
  flex-shrink: 0;
}

.cover-img {
  width: 100%;
  height: 100%;
  display: block;
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #c0c4cc;
  font-size: 11px;
}

.pack-name {
  font-weight: 600;
}

.pack-sub,
.pack-code,
.muted {
  color: #909399;
  font-size: 12px;
}

.items-cell {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 4px;
}

.price-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.price {
  font-weight: 600;
  color: #1e3a2f;
}

.cover-upload-row {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}

.cover-upload-box {
  width: 240px;
  aspect-ratio: 16 / 9;
  border: 1px dashed #dcdfe6;
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
  background: #fafafa;
}

.cover-upload-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #909399;
  font-size: 13px;
}

.selected-recipe-grid {
  width: 100%;
  margin-top: 10px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.selected-recipe-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #fafafa;
}

.recipe-card-thumb {
  width: 72px;
  aspect-ratio: 16 / 9;
  border-radius: 4px;
  overflow: hidden;
  background: #f0f2f5;
  flex-shrink: 0;
}

.recipe-card-info {
  flex: 1;
  min-width: 0;
}

.recipe-card-name {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recipe-card-spec {
  font-size: 11px;
  color: #909399;
}

.recipe-card-ops {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.live-quote-box {
  width: 100%;
  padding: 10px 14px;
  background: #f8faf9;
  border: 1px solid #dce6e0;
  border-radius: 6px;
  font-size: 13px;
  color: #303133;
}

.form-tip {
  margin-left: 10px;
  color: #909399;
  font-size: 12px;
}

.form-tip-block {
  margin-top: 4px;
  color: #909399;
  font-size: 12px;
  line-height: 1.5;
}
</style>
