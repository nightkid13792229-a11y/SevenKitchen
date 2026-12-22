<template>
  <view v-if="visible && ingredient" class="mask" @tap="close">
    <view class="sheet" @tap.stop>
      <view class="sheet-head">
        <text class="sheet-title">库存设置</text>
        <text class="close" @tap="close">关闭</text>
      </view>

      <scroll-view scroll-y class="body">
        <view class="block">
          <view class="item-head">
            <text class="item-name">{{ ingredient.name }}</text>
            <text class="type-tag">{{ typeLabel }}</text>
          </view>
          <text class="meta">
            <template v-if="initialTracked">
              当前库存 {{ fmt(ingredient.currentStock) }}{{ ingredient.stockUnitLabel }}
            </template>
            <template v-else>当前状态：无需入库</template>
          </text>
        </view>

        <view class="block">
          <text class="label">是否需要入库</text>
          <view class="chips">
            <view
              class="chip"
              :class="{ active: tracked }"
              @tap="tracked = true"
            >
              需要入库
            </view>
            <view
              class="chip"
              :class="{ active: !tracked, warm: !tracked }"
              @tap="tracked = false"
            >
              无需入库
            </view>
          </view>
          <text v-if="tracked" class="hint">
            纳入库存余额、盘点和低于安全库存时的备货提醒。
          </text>
          <text v-else-if="willClearResidualStock" class="warn">
            保存后会自动清零当前残留库存 {{ fmt(ingredient.currentStock) }}{{ ingredient.stockUnitLabel }}，且不再计入盘点和补货提醒。
          </text>
          <text v-else class="hint">
            当日采买用不完即弃，不计入库存和盘点，也不触发补货提醒。
          </text>
        </view>

        <view v-if="tracked" class="block">
          <text class="label">安全库存（{{ ingredient.stockUnitLabel }}）</text>
          <input
            v-model="safetyStockText"
            class="qty"
            type="digit"
            maxlength="10"
            placeholder="请输入安全库存，可填 0"
          />
          <text class="hint">
            现存 + 在途低于安全库存时会自动提示「该补货」；填 0 表示不设预警下限。
          </text>
        </view>
      </scroll-view>

      <view class="sheet-bottom">
        <button
          class="submit"
          :loading="submitting"
          :disabled="submitting"
          @tap="onSubmit"
        >
          保存设置
        </button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  toggleIngredientInventoryTracked,
  updateIngredientSafetyStock,
  type InventoryHomeItem,
} from '../api/inventory';

const props = defineProps<{
  visible: boolean;
  ingredient: InventoryHomeItem | null;
}>();

const emit = defineEmits<{
  (event: 'close'): void;
  (event: 'saved'): void;
}>();

const tracked = ref(true);
const safetyStockText = ref('');
const submitting = ref(false);

const initialTracked = computed(
  () => props.ingredient?.inventoryTracked !== false,
);

const initialSafetyStock = computed<number | null>(() => {
  if (!props.ingredient || !initialTracked.value) return null;
  const value = props.ingredient.safetyStock;
  return value === null || value === undefined ? null : Number(value);
});

const typeLabel = computed(() => {
  switch (props.ingredient?.type) {
    case 'FOOD':
      return '食材';
    case 'SUPPLEMENT':
      return '补剂';
    case 'PACKAGING':
      return '包材';
    default:
      return '';
  }
});

const willClearResidualStock = computed(
  () =>
    !tracked.value &&
    initialTracked.value &&
    Math.abs(Number(props.ingredient?.currentStock || 0)) > 0.0001,
);

const fmt = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '0';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const syncFromIngredient = () => {
  const item = props.ingredient;
  if (!item) return;
  tracked.value = item.inventoryTracked !== false;
  safetyStockText.value =
    item.inventoryTracked !== false &&
    item.safetyStock !== null &&
    item.safetyStock !== undefined
      ? String(item.safetyStock)
      : '';
  submitting.value = false;
};

watch(
  () => [props.visible, props.ingredient?.id] as const,
  ([visible]) => {
    if (!visible) return;
    syncFromIngredient();
  },
  { immediate: true },
);

const close = () => {
  if (!submitting.value) emit('close');
};

const onSubmit = async () => {
  if (submitting.value || !props.ingredient) return;
  const item = props.ingredient;
  const trackedChanged = tracked.value !== initialTracked.value;
  const trimmedSafety = safetyStockText.value.trim();
  const hasSafetyInput = trimmedSafety !== '';

  let parsedSafetyStock: number | null = null;
  if (tracked.value) {
    if (hasSafetyInput) {
      const numeric = Number(trimmedSafety);
      if (!Number.isFinite(numeric) || numeric < 0) {
        uni.showToast({
          title: '安全库存请输入大于或等于 0 的数字',
          icon: 'none',
        });
        return;
      }
      parsedSafetyStock = Math.round(numeric * 1000) / 1000;
    } else if (!trackedChanged) {
      uni.showToast({
        title: '请输入大于或等于 0 的安全库存',
        icon: 'none',
      });
      return;
    }
  }

  const safetyChanged =
    tracked.value &&
    parsedSafetyStock !== null &&
    (initialSafetyStock.value === null ||
      Math.abs(parsedSafetyStock - initialSafetyStock.value) > 0.0001);

  if (!trackedChanged && !safetyChanged) {
    emit('close');
    return;
  }

  if (willClearResidualStock.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '确认设为无需入库？',
        content: `「${item.name}」当前还有库存 ${fmt(item.currentStock)}${item.stockUnitLabel}，设为无需入库后会自动清零残留库存，且不再计入盘点和补货提醒。`,
        confirmText: '确认设置',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  submitting.value = true;
  let trackedUpdated = false;
  try {
    let clearedStockG = 0;
    let unitLabel = item.stockUnitLabel;
    if (trackedChanged) {
      const result = await toggleIngredientInventoryTracked(item.id, {
        tracked: tracked.value,
      });
      trackedUpdated = true;
      clearedStockG = result.clearedStockG;
      unitLabel = result.stockUnitLabel || unitLabel;
    }

    if (tracked.value && parsedSafetyStock !== null && (trackedChanged || safetyChanged)) {
      const safetyResult = await updateIngredientSafetyStock(item.id, {
        safetyStock: parsedSafetyStock,
      });
      unitLabel = safetyResult.stockUnitLabel || unitLabel;
    }

    let toastTitle = '已保存';
    if (trackedChanged && !tracked.value) {
      toastTitle =
        Math.abs(clearedStockG) > 0.0001
          ? `已设为无需入库并清零 ${fmt(clearedStockG)}${unitLabel}`
          : '已设为无需入库';
    } else if (trackedChanged && tracked.value) {
      toastTitle =
        parsedSafetyStock !== null
          ? `已恢复需入库，安全库存 ${fmt(parsedSafetyStock)}${unitLabel}`
          : '已恢复为需入库';
    } else if (safetyChanged && parsedSafetyStock !== null) {
      toastTitle = `安全库存已设为 ${fmt(parsedSafetyStock)}${unitLabel}`;
    }

    uni.showToast({ title: toastTitle, icon: 'none' });
    emit('saved');
    emit('close');
  } catch (err: any) {
    if (trackedUpdated) {
      emit('saved');
    }
    uni.showToast({ title: err?.message || '保存失败', icon: 'none' });
  } finally {
    submitting.value = false;
  }
};
</script>

<style scoped>
.mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  background: rgba(20, 30, 24, 0.45);
  display: flex;
  align-items: flex-end;
}
.sheet {
  width: 100%;
  max-height: 82vh;
  padding: 20rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  border-radius: 28rpx 28rpx 0 0;
  background: #fbfcf7;
  display: flex;
  flex-direction: column;
}
.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 8rpx;
}
.sheet-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.close {
  font-size: 24rpx;
  color: #7a8a80;
  padding: 8rpx 0 8rpx 16rpx;
}
.body {
  max-height: 60vh;
}
.block {
  padding: 18rpx 0;
  border-bottom: 1rpx solid #e8ede7;
}
.block:last-child {
  border-bottom: none;
}
.item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.item-name {
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.type-tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: #eef2ec;
  color: #4b5b51;
  font-size: 22rpx;
}
.label {
  display: block;
  margin-bottom: 12rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.meta {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #7a8a80;
}
.chips {
  display: flex;
  gap: 14rpx;
}
.chip {
  flex: 1;
  height: 72rpx;
  line-height: 72rpx;
  text-align: center;
  border-radius: 14rpx;
  background: #eef2ec;
  color: #4b5b51;
  font-size: 26rpx;
  font-weight: 500;
}
.chip.active {
  background: #1e3a2f;
  color: #fbfcf7;
}
.chip.active.warm {
  background: #8a5a44;
  color: #fbfcf7;
}
.qty {
  height: 76rpx;
  padding: 0 20rpx;
  border-radius: 14rpx;
  background: #f2f5ef;
  font-size: 30rpx;
  color: #1e3a2f;
}
.hint {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #7a8a80;
  line-height: 1.5;
}
.warn {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #a33a2a;
  line-height: 1.5;
}
.sheet-bottom {
  padding-top: 14rpx;
}
.submit {
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 28rpx;
}
</style>
