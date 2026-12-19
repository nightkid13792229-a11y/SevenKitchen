<template>
  <view class="page">
    <view v-if="loading" class="state">
      <text>正在准备盘点…</text>
    </view>

    <view v-else-if="error" class="state">
      <text class="state-title">盘点没开起来</text>
      <text class="state-hint">{{ error }}</text>
      <button class="btn primary" @tap="bootstrap">重试</button>
    </view>

    <view v-else-if="lines.length === 0" class="state">
      <text class="state-title">没有可盘点的原料</text>
      <text class="state-hint">
        这张盘点单是空的。重新开一张试试；如果还是空，说明库存里还没有原料。
      </text>
      <button class="btn primary" @tap="restart">重新开单</button>
      <button class="btn ghost" @tap="onCancel">取消这张草稿</button>
    </view>

    <template v-else>
      <view class="top">
        <view class="top-line">
          <view class="progress-group">
            <text class="progress-text">在用已盘 {{ activeCountedLines }} / {{ activeLinesCount }}</text>
            <text v-if="activeLinesCount !== lines.length" class="progress-sub">
              全部 {{ countedLines }} / {{ lines.length }}
            </text>
          </view>
          <text class="cancel" @tap="onCancel">取消盘点</text>
        </view>
        <view class="bar">
          <view class="bar-fill" :style="{ width: progressPercent + '%' }" />
        </view>
      </view>

      <view class="search">
        <input
          v-model="keyword"
          class="search-input"
          placeholder="搜原料 / 商品"
          confirm-type="search"
        />
      </view>

      <view class="filters scope-filters">
        <view
          v-for="item in scopeFilters"
          :key="item.value"
          class="chip"
          :class="{ active: scopeFilter === item.value }"
          @tap="scopeFilter = item.value"
        >
          {{ item.label }}
        </view>
      </view>

      <view class="filters">
        <view
          v-for="item in filters"
          :key="item.value"
          class="chip"
          :class="{ active: filter === item.value }"
          @tap="filter = item.value"
        >
          {{ item.label }}
        </view>
      </view>

      <view class="filters type-filters">
        <view
          v-for="item in typeFilters"
          :key="item.value"
          class="chip"
          :class="{ active: typeFilter === item.value }"
          @tap="typeFilter = item.value"
        >
          {{ item.label }}
        </view>
      </view>

      <scroll-view scroll-y class="list">
        <view
          v-for="line in visibleLines"
          :key="line.id"
          class="row"
          :class="{
            done: isLineConfirmed(line),
            pending: isLinePending(line),
          }"
        >
          <view class="row-head">
            <view class="head-left">
              <text class="name">{{ line.ingredientName }}</text>
              <text v-if="isLineConfirmed(line)" class="state-badge done">
                ✓ 已盘
              </text>
              <text v-else-if="isLinePending(line)" class="state-badge pending">
                待确认
              </text>
              <text
                v-if="line.ingredientType === 'SUPPLEMENT' && line.supplementRetailEnabled"
                class="retail-tag"
              >
                商城在售
              </text>
            </view>
            <view class="head-right">
              <text v-if="portionCount(line) > 1" class="line-total">
                合计 {{ fmt(lineTotal(line)) }}
              </text>
              <view
                v-if="isAdmin"
                class="proc-toggle"
                :class="{
                  on: line.procurementEnabled,
                  busy: togglingIds.has(line.ingredientId),
                }"
                @tap.stop="onToggleProcurement(line)"
              >
                <text class="proc-toggle-text">
                  {{ line.procurementEnabled ? '用于生产' : '未用于生产' }}
                </text>
                <view class="proc-switch-track">
                  <view class="proc-switch-thumb" />
                </view>
              </view>
              <text
                v-else
                class="proc-readonly"
                :class="{ on: line.procurementEnabled }"
              >
                {{ line.procurementEnabled ? '用于生产' : '未用于生产' }}
              </text>
            </view>
          </view>

          <view
            v-for="(portion, index) in line.portions || []"
            :key="portion.id"
            class="portion-block"
          >
          <view class="portion">
            <text
              class="p-label"
              :class="{ expanded: expanded.has(portion.id) }"
              @tap="toggleLabel(portion)"
            >
              <text v-if="brandOf(line, portion)" class="p-brand">
                {{ brandOf(line, portion) }} ·
              </text>
              {{ portionLabel(line, portion) }}
            </text>
            <input
              class="input"
              :class="{
                confirmed: isPortionConfirmed(portion),
                pending: isPortionPending(portion),
              }"
              type="digit"
              :value="values[portion.id] || ''"
              confirm-type="next"
              placeholder="未盘"
              @input="onPortionInput(portion, $event)"
              @confirm="confirmPortion(portion)"
            />
            <text class="unit-inline">{{ line.stockUnitLabel }}</text>
            <button
              v-if="isPortionPending(portion)"
              class="confirm-btn"
              :disabled="confirmingIds.has(portion.id)"
              @tap.stop="confirmPortion(portion)"
            >
              {{ confirmingIds.has(portion.id) ? '保存中' : '确认' }}
            </button>
            <text
              v-else-if="isPortionConfirmed(portion)"
              class="confirmed-pill"
              @tap.stop="confirmPortion(portion)"
            >
              ✓
            </text>
            <text class="add-one" @tap.stop="addPortion(line, portion)">＋</text>
          </view>

          <view v-if="(line.portions || []).length > 1" class="portion-loc">
            <text class="loc-no">第 {{ index + 1 }} 处</text>
            <text class="loc-text" @tap="setLocation(portion, index)">
              {{ portion.locationLabel || '设置位置（可选）' }}
            </text>
          </view>
          </view>

          <view v-if="!line.portions || line.portions.length === 0" class="portion">
            <text
              class="p-label"
              :class="{ expanded: expanded.has(line.id) }"
              @tap="toggleLabel({ id: line.id } as any)"
            >
              <text v-if="line.brand" class="p-brand">{{ line.brand }} ·</text>
              {{ lineLabel(line) }}
            </text>
            <input
              class="input"
              :class="{
                confirmed: isLineConfirmed(line),
                pending: isLinePending(line),
              }"
              type="digit"
              :value="lineValues[line.id] || ''"
              confirm-type="next"
              placeholder="未盘"
              @input="onLineInput(line, $event)"
              @confirm="confirmLine(line)"
            />
            <text class="unit-inline">{{ line.stockUnitLabel }}</text>
            <button
              v-if="isLinePending(line)"
              class="confirm-btn"
              :disabled="confirmingIds.has(line.id)"
              @tap.stop="confirmLine(line)"
            >
              {{ confirmingIds.has(line.id) ? '保存中' : '确认' }}
            </button>
            <text
              v-else-if="isLineConfirmed(line)"
              class="confirmed-pill"
              @tap.stop="confirmLine(line)"
            >
              ✓
            </text>
            <text class="add-one" @tap.stop="addPortion(line)">＋</text>
          </view>
        </view>

        <view v-if="visibleLines.length === 0" class="state soft">
          <text>{{ keyword ? '没搜到' : '这个筛选下没有原料' }}</text>
        </view>
      </scroll-view>

      <view v-if="saving || savedAt || pendingLinesCount > 0" class="autosave">
        <text v-if="saving">保存中…</text>
        <text v-else-if="pendingLinesCount > 0" class="autosave-pending">
          有 {{ pendingLinesCount }} 项待点「确认」{{ savedAt ? ` · 已自动保存 ${savedAt}` : '' }}
        </text>
        <text v-else>已自动保存 {{ savedAt }}</text>
      </view>
      <view class="bottom">
        <button class="btn primary" :loading="saving" @tap="onNext">
          下一步（核对）
        </button>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { onHide, onLoad, onUnload } from '@dcloudio/uni-app';
import { getStoredUser } from '../../utils/account';
import {
  cancelStocktake,
  getStocktakeDraft,
  previewStocktake,
  saveStocktakeLines,
  startStocktake,
  toggleIngredientProcurementEnabled,
  type InventoryStocktakePortion,
  type StocktakeDraftItem,
} from './api/inventory';

type DraftLine = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType?: string | null;
  stockUnitLabel: string;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  procurementEnabled?: boolean;
  supplementRetailEnabled?: boolean;
  hasPurchaseSpec?: boolean;
  equivalenceGroupId?: string | null;
  equivalenceGroupName?: string | null;
  countedQuantityG: number | null;
  confirmedAt?: string | null;
  isConfirmed?: boolean;
  portions: InventoryStocktakePortion[];
};

const scopeFilters = [
  { value: 'ALL', label: '全部' },
  { value: 'ACTIVE', label: '生产与在售' },
  { value: 'INACTIVE', label: '未启用' },
] as const;

const filters = [
  { value: 'ALL', label: '全部' },
  { value: 'TODO', label: '未盘' },
  { value: 'DONE', label: '已盘' },
] as const;

const typeFilters = [
  { value: 'ALL', label: '全部类型' },
  { value: 'FOOD', label: '食材' },
  { value: 'SUPPLEMENT', label: '补剂' },
  { value: 'PACKAGING', label: '包材' },
] as const;

const loading = ref(true);
const error = ref('');
const saving = ref(false);
const savedAt = ref('');
const stocktakeId = ref('');
const stocktakeType = ref<'OPENING' | 'ROUTINE'>('ROUTINE');
const lines = ref<DraftLine[]>([]);
const values = ref<Record<string, string>>({});
const lineValues = ref<Record<string, string>>({});
const keyword = ref('');
const isAdmin = getStoredUser()?.role === 'ADMIN';
const scopeFilter = ref<(typeof scopeFilters)[number]['value']>('ALL');
const filter = ref<(typeof filters)[number]['value']>('ALL');
const typeFilter = ref<(typeof typeFilters)[number]['value']>('ALL');
const togglingIds = ref(new Set<string>());
const confirmedPortions = ref(new Set<string>());
const confirmedLines = ref(new Set<string>());
const confirmingIds = ref(new Set<string>());
/** 名称太长时点一下展开（默认单行省略）。 */
const expanded = ref(new Set<string>());
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 只把改动过的点发上去，避免一次全量提交几百个明细点。 */
const dirtyPortions = new Set<string>();
const dirtyLines = new Set<string>();
const pendingConfirmPortions = new Set<string>();
const pendingConfirmLines = new Set<string>();
/** 正在进行的保存；点“下一步”时先等它落地，避免核对到旧数据。 */
let inFlight: Promise<boolean> | null = null;

const isOpening = computed(() => stocktakeType.value === 'OPENING');

const fmt = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const hasPortionValue = (portion: InventoryStocktakePortion) =>
  (values.value[portion.id] || '').trim() !== '';

const isPortionConfirmed = (portion: InventoryStocktakePortion) =>
  hasPortionValue(portion) && confirmedPortions.value.has(portion.id);

const isPortionPending = (portion: InventoryStocktakePortion) =>
  hasPortionValue(portion) && !confirmedPortions.value.has(portion.id);

const hasLineValue = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    return line.portions.some((portion) => hasPortionValue(portion));
  }
  return (lineValues.value[line.id] || '').trim() !== '';
};

const isLineConfirmed = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    const filled = line.portions.filter((portion) => hasPortionValue(portion));
    return (
      filled.length > 0 &&
      filled.every((portion) => confirmedPortions.value.has(portion.id))
    );
  }
  return (
    (lineValues.value[line.id] || '').trim() !== '' &&
    confirmedLines.value.has(line.id)
  );
};

const isLinePending = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    return line.portions.some((portion) => isPortionPending(portion));
  }
  return (
    (lineValues.value[line.id] || '').trim() !== '' &&
    !confirmedLines.value.has(line.id)
  );
};

const isLineCounted = (line: DraftLine) => isLineConfirmed(line);

const pendingLinesCount = computed(
  () => lines.value.filter((line) => isLinePending(line)).length,
);

const isLineActive = (line: DraftLine) =>
  Boolean(
    line.procurementEnabled ||
      (line.ingredientType === 'SUPPLEMENT' && line.supplementRetailEnabled),
  );

const activeLines = computed(() =>
  lines.value.filter((line) => isLineActive(line)),
);

const activeLinesCount = computed(() => activeLines.value.length);

const activeCountedLines = computed(
  () => activeLines.value.filter((line) => isLineCounted(line)).length,
);

const countedLines = computed(
  () => lines.value.filter((line) => isLineCounted(line)).length,
);

const progressPercent = computed(() => {
  if (activeLinesCount.value > 0) {
    return Math.round((activeCountedLines.value / activeLinesCount.value) * 100);
  }
  return lines.value.length
    ? Math.round((countedLines.value / lines.value.length) * 100)
    : 0;
});

const portionCount = (line: DraftLine) => (line.portions || []).length;

const brandOf = (
  line: DraftLine,
  portion?: InventoryStocktakePortion,
) => portion?.brand || line.brand || '';

const joinLabel = (...parts: Array<string | null | undefined>) =>
  parts.filter((part) => !!part && String(part).trim() !== '').join(' · ');

const portionLabel = (line: DraftLine, portion: InventoryStocktakePortion) => {
  const base = portion.procurementSkuName
    ? joinLabel(portion.procurementSkuName, portion.purchaseChannel)
    : lineLabel(line);
  return portion.locationLabel ? joinLabel(base, portion.locationLabel) : base;
};

/** 补剂/包材没有商品层：显示规格 + 采购渠道，不再写“整件”。 */
const lineLabel = (line: DraftLine) => {
  const parts = joinLabel(line.productModel, line.purchaseChannel);
  return parts || '规格 / 渠道未填';
};

const toggleLabel = (item: { id: string }) => {
  const next = new Set(expanded.value);
  if (next.has(item.id)) next.delete(item.id);
  else next.add(item.id);
  expanded.value = next;
};

const lineTotal = (line: DraftLine) =>
  (line.portions || []).reduce(
    (sum, portion) => sum + Number(values.value[portion.id] || 0),
    0,
  );

const visibleLines = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  return lines.value.filter((line) => {
    if (scopeFilter.value === 'ACTIVE' && !isLineActive(line)) {
      return false;
    }
    if (scopeFilter.value === 'INACTIVE' && isLineActive(line)) {
      return false;
    }
    if (typeFilter.value !== 'ALL' && line.ingredientType !== typeFilter.value) {
      return false;
    }
    if (filter.value === 'TODO' && isLineCounted(line)) return false;
    if (filter.value === 'DONE' && !isLineCounted(line)) return false;
    if (!term) return true;
    const haystack = [line.ingredientName]
      .concat((line.portions || []).map((p) => p.procurementSkuName || ''))
      .join(' ')
      .toLowerCase();
    return haystack.includes(term);
  });
});

const hydrate = (draft: StocktakeDraftItem) => {
  if (!draft?.id) throw new Error('盘点单没有生成，请重试');
  stocktakeId.value = draft.id;
  stocktakeType.value = draft.type === 'OPENING' ? 'OPENING' : 'ROUTINE';
  lines.value = (draft.lines || []).map((line: any) => ({
    id: line.id,
    ingredientId: line.ingredientId,
    ingredientName: line.ingredientName,
    ingredientType: line.ingredientType,
    stockUnitLabel: line.stockUnitLabel,
    brand: line.brand,
    productModel: line.productModel,
    purchaseChannel: line.purchaseChannel,
    procurementEnabled: Boolean(line.procurementEnabled),
    supplementRetailEnabled: Boolean(line.supplementRetailEnabled),
    hasPurchaseSpec: line.hasPurchaseSpec ?? true,
    equivalenceGroupId: line.equivalenceGroupId ?? null,
    equivalenceGroupName: line.equivalenceGroupName ?? null,
    countedQuantityG: line.countedQuantityG,
    confirmedAt: line.confirmedAt ?? null,
    isConfirmed: Boolean(line.isConfirmed || line.confirmedAt),
    portions: line.portions || [],
  }));

  const nextValues: Record<string, string> = {};
  const nextLineValues: Record<string, string> = {};
  const nextConfirmedPortions = new Set<string>();
  const nextConfirmedLines = new Set<string>();
  for (const line of lines.value) {
    if (line.portions.length === 0) {
      nextLineValues[line.id] =
        line.countedQuantityG === null ? '' : String(line.countedQuantityG);
      if (line.countedQuantityG !== null && (line.confirmedAt || line.isConfirmed)) {
        nextConfirmedLines.add(line.id);
      }
      continue;
    }
    for (const portion of line.portions) {
      nextValues[portion.id] =
        portion.countedQuantityG === null
          ? ''
          : String(portion.countedQuantityG);
      if (
        portion.countedQuantityG !== null &&
        (portion.confirmedAt || portion.isConfirmed)
      ) {
        nextConfirmedPortions.add(portion.id);
      }
    }
  }
  values.value = nextValues;
  lineValues.value = nextLineValues;
  confirmedPortions.value = nextConfirmedPortions;
  confirmedLines.value = nextConfirmedLines;
  confirmingIds.value = new Set<string>();
  pendingConfirmPortions.clear();
  pendingConfirmLines.clear();
  dirtyPortions.clear();
  dirtyLines.clear();
};

const bootstrap = async () => {
  loading.value = true;
  error.value = '';
  try {
    const wantOpening = stocktakeType.value === 'OPENING';
    let current = await getStocktakeDraft();

    // 想要期初，却拿到一张"日常盘点"的空草稿：取消它，重新开期初单。
    if (wantOpening && current && current.type !== 'OPENING') {
      const hasCounted = (current.lines || []).some(
        (line: any) => line.countedQuantityG !== null,
      );
      if (!hasCounted) {
        try {
          await cancelStocktake(current.id);
        } catch {
          // 草稿可能已被取消
        }
        current = null;
      }
    }

    current = current || (await startStocktake(undefined, stocktakeType.value));
    if (current.lines?.length === 0 && current.id) {
      try {
        await cancelStocktake(current.id);
      } catch {
        // 草稿可能已被取消；继续尝试开新单
      }
      current = await startStocktake(undefined, stocktakeType.value);
    }
    hydrate(current);
  } catch (err: any) {
    error.value = err?.message || '加载失败，请重试';
  } finally {
    loading.value = false;
  }
};

onLoad((options: any) => {
  stocktakeType.value = options?.type === 'OPENING' ? 'OPENING' : 'ROUTINE';
  bootstrap();
});

onHide(() => {
  void flushSave();
});

onUnload(() => {
  void flushSave();
});

const buildPortionPayload = () =>
  lines.value.flatMap((line) =>
    (line.portions || [])
      .filter((portion) => dirtyPortions.has(portion.id))
      .map((portion) => {
      const text = (values.value[portion.id] || '').trim();
      return {
        id: portion.id,
        countedQuantityG: text === '' ? null : Number(text),
        confirmed:
          text !== '' && pendingConfirmPortions.has(portion.id)
            ? true
            : false,
      };
    }),
  );

const buildLinePayload = () =>
  lines.value
    .filter((line) => (line.portions || []).length === 0 && dirtyLines.has(line.id))
    .map((line) => {
      const text = (lineValues.value[line.id] || '').trim();
      return {
        ingredientId: line.ingredientId,
        countedQuantityG: text === '' ? null : Number(text),
        confirmed:
          text !== '' && pendingConfirmLines.has(line.id)
            ? true
            : false,
      };
    });

const tooBigNumber = () =>
  Object.values(values.value).some(
    (text) => text.trim() !== '' && !Number.isFinite(Number(text)),
  ) ||
  Object.values(lineValues.value).some(
    (text) => text.trim() !== '' && !Number.isFinite(Number(text)),
  );

const saveNow = async (): Promise<boolean> => {
  if (inFlight) {
    await inFlight;
  }
  if (!stocktakeId.value) return true;
  if (dirtyPortions.size === 0 && dirtyLines.size === 0) return true;
  if (tooBigNumber()) {
    uni.showToast({ title: '数量只能填数字', icon: 'none' });
    return false;
  }

  const task = (async () => {
    saving.value = true;
    try {
      await saveStocktakeLines(stocktakeId.value, {
        portions: buildPortionPayload(),
        lines: buildLinePayload(),
      });
      dirtyPortions.clear();
      dirtyLines.clear();
      pendingConfirmPortions.clear();
      pendingConfirmLines.clear();
      const now = new Date();
      savedAt.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      return true;
    } catch (err: any) {
      uni.showToast({
        title: err?.message || '没存上，稍后自动重试',
        icon: 'none',
      });
      return false;
    } finally {
      saving.value = false;
      inFlight = null;
    }
  })();

  inFlight = task;
  return task;
};

/** 输入停止 800ms 后自动保存（不是每次按键都发请求）。 */
const scheduleSave = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, 800);
};

const flushSave = async () => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (stocktakeId.value) await saveNow();
};

const onPortionInput = (portion: InventoryStocktakePortion, event: any) => {
  values.value = {
    ...values.value,
    [portion.id]: event?.detail?.value ?? '',
  };
  if (confirmedPortions.value.has(portion.id)) {
    const nextConfirmed = new Set(confirmedPortions.value);
    nextConfirmed.delete(portion.id);
    confirmedPortions.value = nextConfirmed;
  }
  pendingConfirmPortions.delete(portion.id);
  dirtyPortions.add(portion.id);
  scheduleSave();
};

const onLineInput = (line: DraftLine, event: any) => {
  lineValues.value = {
    ...lineValues.value,
    [line.id]: event?.detail?.value ?? '',
  };
  if (confirmedLines.value.has(line.id)) {
    const nextConfirmed = new Set(confirmedLines.value);
    nextConfirmed.delete(line.id);
    confirmedLines.value = nextConfirmed;
  }
  pendingConfirmLines.delete(line.id);
  dirtyLines.add(line.id);
  scheduleSave();
};

const parseValidCount = (raw: string | undefined): number | null => {
  const text = (raw || '').trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
};

const confirmPortion = async (portion: InventoryStocktakePortion) => {
  const parsed = parseValidCount(values.value[portion.id]);
  if (parsed === null) {
    uni.showToast({ title: '请先填写数量', icon: 'none' });
    return;
  }
  if (Number.isNaN(parsed)) {
    uni.showToast({ title: '数量只能填非负数字', icon: 'none' });
    return;
  }
  if (confirmingIds.value.has(portion.id)) return;
  const nextBusy = new Set(confirmingIds.value);
  nextBusy.add(portion.id);
  confirmingIds.value = nextBusy;
  try {
    pendingConfirmPortions.add(portion.id);
    dirtyPortions.add(portion.id);
    await flushSave();
    if (dirtyPortions.has(portion.id)) {
      pendingConfirmPortions.delete(portion.id);
      return;
    }
    const nextConfirmed = new Set(confirmedPortions.value);
    nextConfirmed.add(portion.id);
    confirmedPortions.value = nextConfirmed;
    if (typeof uni.vibrateShort === 'function') {
      uni.vibrateShort({ type: 'light', fail: () => {} });
    }
  } finally {
    const doneBusy = new Set(confirmingIds.value);
    doneBusy.delete(portion.id);
    confirmingIds.value = doneBusy;
  }
};

const confirmLine = async (line: DraftLine) => {
  const parsed = parseValidCount(lineValues.value[line.id]);
  if (parsed === null) {
    uni.showToast({ title: '请先填写数量', icon: 'none' });
    return;
  }
  if (Number.isNaN(parsed)) {
    uni.showToast({ title: '数量只能填非负数字', icon: 'none' });
    return;
  }
  if (confirmingIds.value.has(line.id)) return;
  const nextBusy = new Set(confirmingIds.value);
  nextBusy.add(line.id);
  confirmingIds.value = nextBusy;
  try {
    pendingConfirmLines.add(line.id);
    dirtyLines.add(line.id);
    await flushSave();
    if (dirtyLines.has(line.id)) {
      pendingConfirmLines.delete(line.id);
      return;
    }
    const nextConfirmed = new Set(confirmedLines.value);
    nextConfirmed.add(line.id);
    confirmedLines.value = nextConfirmed;
    if (typeof uni.vibrateShort === 'function') {
      uni.vibrateShort({ type: 'light', fail: () => {} });
    }
  } finally {
    const doneBusy = new Set(confirmingIds.value);
    doneBusy.delete(line.id);
    confirmingIds.value = doneBusy;
  }
};

/** ＋：直接给这个商品再加一处录入，不再弹窗问位置（位置在行下单独设置）。 */
const addPortion = async (
  line: DraftLine,
  portion?: InventoryStocktakePortion,
) => {
  await flushSave();
  try {
    const draft = await saveStocktakeLines(stocktakeId.value, {
      newPortions: [
        {
          lineId: line.id,
          procurementSkuId: portion?.procurementSkuId ?? null,
          locationLabel: null,
        },
      ],
    });
    hydrate(draft as any);
  } catch (err: any) {
    uni.showToast({ title: err?.message || '加不上，稍后再试', icon: 'none' });
  }
};

/** 设置第 N 处的位置（可选，只影响显示与追溯，不影响合计）。 */
const setLocation = async (portion: InventoryStocktakePortion, index: number) => {
  const result = await new Promise<any>((resolve) => {
    uni.showModal({
      title: `第 ${index + 1} 处在哪里`,
      editable: true,
      placeholderText: '例如 冰柜2 / 第二批（可留空）',
      content: portion.locationLabel || '',
      confirmText: '保存',
      success: (res) => resolve(res),
      fail: () => resolve({}),
    });
  });
  if (!result?.confirm) return;

  const text = String(result.content || '').trim();
  await flushSave();
  try {
    const draft = await saveStocktakeLines(stocktakeId.value, {
      portions: [
        {
          id: portion.id,
          countedQuantityG:
            (values.value[portion.id] || '').trim() === ''
              ? null
              : Number(values.value[portion.id]),
          locationLabel: text || null,
        },
      ],
    });
    hydrate(draft as any);
  } catch (err: any) {
    uni.showToast({ title: err?.message || '没存上，稍后重试', icon: 'none' });
  }
};

const onToggleProcurement = async (line: DraftLine) => {
  if (!isAdmin || togglingIds.value.has(line.ingredientId)) return;
  const nextEnabled = !line.procurementEnabled;
  const nextSet = new Set(togglingIds.value);
  nextSet.add(line.ingredientId);
  togglingIds.value = nextSet;

  try {
    let result = await toggleIngredientProcurementEnabled(line.ingredientId, {
      enabled: nextEnabled,
    });

    if (!result.updated && result.requiresConfirmation) {
      const reasons: string[] = [];
      if ((result.affectedRecipeCount ?? 0) > 0) {
        const names = (result.affectedRecipeNames || []).join('、');
        const suffix = names ? `（如 ${names}）` : '';
        reasons.push(
          `关掉后有 ${result.affectedRecipeCount} 个食谱${suffix}在生产时将没有可采购的补剂`,
        );
      }
      if (result.hasStockBalance) {
        reasons.push('该原料当前还有库存余额，建议先盘一下（没有就填 0）再关闭');
      }
      const confirmed = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '确认关闭「用于生产」？',
          content: `${reasons.join('；')}。仍要关闭吗？`,
          confirmText: '确认关闭',
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return;

      result = await toggleIngredientProcurementEnabled(line.ingredientId, {
        enabled: nextEnabled,
        confirmForce: true,
      });
    }

    if (result.updated) {
      line.procurementEnabled = result.procurementEnabled;
      if (result.procurementEnabled) {
        if (line.ingredientType === 'SUPPLEMENT' && result.missingPurchaseSpec) {
          uni.showToast({
            title: '已开启用于生产，记得去后台补全采购规格',
            icon: 'none',
          });
        } else {
          uni.showToast({ title: '已开启用于生产', icon: 'none' });
        }
      } else if (
        line.ingredientType === 'SUPPLEMENT' &&
        line.supplementRetailEnabled
      ) {
        uni.showToast({
          title: '已关闭生产，商城在售不受影响',
          icon: 'none',
        });
      } else {
        uni.showToast({ title: '已关闭用于生产', icon: 'none' });
      }
    }
  } catch (err: any) {
    uni.showModal({
      title: '暂时无法切换',
      content: err?.message || '操作失败，请稍后再试',
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    const updatedSet = new Set(togglingIds.value);
    updatedSet.delete(line.ingredientId);
    togglingIds.value = updatedSet;
  }
};

const onNext = async () => {
  if (saving.value) return;
  const filledLinesCount = lines.value.filter((line) => hasLineValue(line)).length;
  if (filledLinesCount === 0) {
    uni.showToast({ title: '先填至少一项实称', icon: 'none' });
    return;
  }
  const pendingCount = pendingLinesCount.value;
  if (pendingCount > 0) {
    const confirmedPending = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '还有待确认项',
        content: `有 ${pendingCount} 项已填数量但未点「确认」，继续将会一并保存并进入核对。继续吗？`,
        confirmText: '保存并继续',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmedPending) return;
  }
  const skippedActive = activeLinesCount.value - activeCountedLines.value;
  const totalSkipped = lines.value.length - filledLinesCount;
  if (skippedActive > 0 && pendingCount === 0 && !isOpening.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '还有未盘项',
        content: `还有 ${skippedActive} 项在用原料没盘，这些不会调整库存。继续吗？`,
        confirmText: '继续',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  const saved = await saveNow();
  if (!saved) {
    uni.showToast({ title: '没保存上，检查网络后重试', icon: 'none' });
    return;
  }
  try {
    await previewStocktake(stocktakeId.value, totalSkipped > 0);
    uni.redirectTo({
      url: `/pages/staff-inventory/stocktake-result?id=${stocktakeId.value}&mode=preview`,
    });
  } catch (err: any) {
    uni.showToast({ title: err?.message || '预览失败', icon: 'none' });
  }
};

const restart = async () => {
  loading.value = true;
  try {
    if (stocktakeId.value) await cancelStocktake(stocktakeId.value);
  } catch {
    // 草稿可能已不存在；继续开新单
  }
  await bootstrap();
};

const onCancel = async () => {
  if (!stocktakeId.value) {
    uni.navigateBack();
    return;
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '取消盘点',
      content: '已填的数字会丢失，库存流水不会有变化。确定取消吗？',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;
  try {
    await cancelStocktake(stocktakeId.value);
    uni.navigateBack();
  } catch (err: any) {
    uni.showToast({ title: err?.message || '取消失败，请重试', icon: 'none' });
  }
};
</script>

<style scoped>
.page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #fbfcf7;
}
.state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 48rpx;
  color: #4b5b51;
  font-size: 26rpx;
}
.state .btn { flex: none; width: 360rpx; }
.state.soft { padding: 40rpx; color: #7a8a80; }
.state-title { font-size: 32rpx; font-weight: 600; color: #1e3a2f; }
.state-hint { text-align: center; line-height: 1.6; }

.top {
  padding: 24rpx 32rpx 16rpx;
  background: #fff;
  border-bottom: 1rpx solid #e8ede7;
}
.top-line { display: flex; align-items: center; justify-content: space-between; }
.progress-group { display: flex; align-items: baseline; gap: 12rpx; }
.progress-text { font-size: 30rpx; font-weight: 600; color: #1e3a2f; }
.progress-sub { font-size: 24rpx; color: #7a8a80; }
.cancel { font-size: 24rpx; color: #8a5a44; padding: 8rpx 0 8rpx 16rpx; }
.bar { margin-top: 14rpx; height: 10rpx; border-radius: 999rpx; background: #eef2ec; overflow: hidden; }
.bar-fill { height: 100%; background: #1e3a2f; transition: width 0.2s ease; }
.hint { display: block; margin-top: 12rpx; font-size: 24rpx; color: #7a8a80; }

.search { margin: 16rpx 24rpx 0; }
.search-input {
  height: 68rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
  font-size: 26rpx;
}
.filters { display: flex; gap: 16rpx; padding: 12rpx 24rpx 4rpx; flex-wrap: wrap; }
.scope-filters { padding-top: 16rpx; }
.scope-filters .chip { background: #fff; border: 1rpx solid #dde5da; }
.scope-filters .chip.active { background: #1e3a2f; border-color: #1e3a2f; color: #fbfcf7; }
.type-filters { padding-top: 6rpx; }
.type-filters .chip { background: #fff; border: 1rpx solid #e8ede7; }
.type-filters .chip.active { background: #1e3a2f; border-color: #1e3a2f; }
.chip {
  height: 56rpx;
  padding: 0 26rpx;
  display: flex;
  align-items: center;
  border-radius: 28rpx;
  background: #f1f4ee;
  color: #4b5b51;
  font-size: 24rpx;
}
.chip.active { background: #1e3a2f; color: #fbfcf7; }

.list { flex: 1; height: 0; padding: 12rpx 24rpx; box-sizing: border-box; }
.row {
  padding: 16rpx 16rpx 8rpx;
  margin-bottom: 10rpx;
  border-radius: 20rpx;
  background: #fff;
  border: 1rpx solid #e8ede7;
  border-left: 8rpx solid transparent;
}
.row.done {
  border-color: #9ec2ad;
  border-left-color: #1e3a2f;
  background: #edf5ee;
}
.row.pending {
  border-color: #e4c788;
  border-left-color: #d49635;
  background: #fffcf4;
}
.row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 8rpx;
}
.head-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
  flex-wrap: wrap;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-shrink: 0;
}
.name { font-size: 28rpx; color: #1e3a2f; font-weight: 500; }
.state-badge {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  font-size: 24rpx;
  font-weight: 500;
  flex-shrink: 0;
}
.state-badge.done {
  background: #d8eadc;
  color: #1e3a2f;
}
.state-badge.pending {
  background: #fdecc8;
  color: #8a5600;
}
.retail-tag {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  font-size: 22rpx;
  background: #fff7e6;
  color: #8a5a18;
  border: 1rpx solid #f0d7a8;
  flex-shrink: 0;
}
.proc-toggle {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 6rpx 8rpx 6rpx 14rpx;
  border-radius: 999rpx;
  background: #f5f6f3;
  border: 1rpx solid #dde5da;
}
.proc-toggle.on {
  background: #e8f2ec;
  border-color: #9ec2ad;
}
.proc-toggle.busy {
  opacity: 0.6;
}
.proc-toggle-text {
  font-size: 22rpx;
  color: #6b7a70;
}
.proc-toggle.on .proc-toggle-text {
  color: #1e3a2f;
  font-weight: 500;
}
.proc-switch-track {
  width: 52rpx;
  height: 30rpx;
  border-radius: 999rpx;
  background: #cbd5cd;
  padding: 3rpx;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}
.proc-toggle.on .proc-switch-track {
  background: #1e3a2f;
  justify-content: flex-end;
}
.proc-switch-thumb {
  width: 24rpx;
  height: 24rpx;
  border-radius: 999rpx;
  background: #fff;
}
.proc-readonly {
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  background: #f5f6f3;
  color: #7a8a80;
}
.proc-readonly.on {
  background: #e8f2ec;
  color: #1e3a2f;
}
.unit-inline {
  flex: 0 0 auto;
  min-width: 30rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.line-total { font-size: 24rpx; color: #4b5b51; }

.portion-block { padding: 2rpx 0; }
.portion { display: flex; align-items: center; gap: 10rpx; padding: 6rpx 0; }
.portion-loc {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 0 0 8rpx 4rpx;
  /* 2026-11-14：22rpx 低于员工端最小字号（24rpx），提一档 */
  font-size: 24rpx;
  color: #7a8a80;
}
.loc-no {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background: #eef2ec;
  color: #5f6f64;
}
.loc-text { color: #1e3a2f; }
.p-label {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #4b5b51;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.4;
}
.p-brand {
  color: #1e3a2f;
  font-weight: 500;
}
.p-label.expanded {
  white-space: normal;
  word-break: break-all;
}
.input {
  width: 128rpx;
  height: 60rpx;
  padding: 0 12rpx;
  border-radius: 12rpx;
  background: #f7f9f5;
  border: 1rpx solid #dde5da;
  font-size: 28rpx;
  text-align: right;
  box-sizing: border-box;
}
.input.pending {
  background: #fff;
  border-color: #d49635;
}
.input.confirmed {
  background: #fff;
  border-color: #7ea88f;
  color: #1e3a2f;
  font-weight: 600;
}
.confirm-btn {
  flex: 0 0 auto;
  height: 60rpx;
  line-height: 60rpx;
  margin: 0;
  padding: 0 18rpx;
  border-radius: 12rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 24rpx;
  font-weight: 500;
}
.confirm-btn::after {
  border: none;
}
.confirm-btn[disabled] {
  opacity: 0.65;
}
.confirmed-pill {
  flex: 0 0 auto;
  width: 52rpx;
  height: 52rpx;
  line-height: 52rpx;
  text-align: center;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 26rpx;
  font-weight: 600;
}
.add-one {
  width: 40rpx;
  height: 60rpx;
  line-height: 60rpx;
  text-align: center;
  font-size: 30rpx;
  color: #1e3a2f;
}
.add {
  margin-top: 4rpx;
  padding: 8rpx 0 6rpx;
  font-size: 24rpx;
  color: #5f6f64;
}

.autosave { text-align: center; font-size: 24rpx; color: #7a8a80; padding: 6rpx 0; }
.autosave-pending { color: #8a5600; font-weight: 500; }
.bottom {
  display: flex;
  gap: 16rpx;
  padding: 10rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1rpx solid #e8ede7;
}
.btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
}
.btn.ghost { background: #f1f4ee; color: #1e3a2f; }
.btn.primary { background: #1e3a2f; color: #fbfcf7; }
</style>
