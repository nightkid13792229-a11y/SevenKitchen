import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readPage = (path: string) =>
  readFileSync(resolve(__dirname, path), 'utf8');

describe('staff inventory stocktake entry (C5)', () => {
  const page = readPage('staff-inventory/stocktake-create.vue');

  it('is a blind count: no book quantity or variance', () => {
    expect(page).not.toContain('expectedQuantityG');
    expect(page).not.toContain('账面');
    expect(page).not.toContain('差异');
  });

  it('shows progress, autosave and next step', () => {
    expect(page).toContain('已盘');
    expect(page).toContain('未盘');
    expect(page).toContain('自动保存');
    expect(page).toContain('下一步');
    expect(page).not.toContain('存草稿');
  });

  it('uses a numeric keyboard and supports extra count points', () => {
    expect(page).toContain('type="digit"');
    expect(page).toContain('confirm-type="next"');
    expect(page).toContain('newPortions');
    expect(page).toContain('设置位置');
    expect(page).toContain('第 ');
  });

  it('starts from the server draft and falls back to a new stocktake', () => {
    expect(page).toContain('getStocktakeDraft');
    expect(page).toContain('startStocktake');
    expect(page).toContain('previewStocktake');
    expect(page.indexOf('getStocktakeDraft')).toBeLessThan(
      page.indexOf('await startStocktake'),
    );
  });

  it('warns before submitting with uncounted active lines', () => {
    expect(page).toContain('还有 ${skippedActive} 项在用原料没盘');
    expect(page).toContain('previewStocktake(stocktakeId.value, totalSkipped > 0)');
  });

  it('supports scope filter, admin-gated procurement toggle and retail tag', () => {
    expect(page).toContain('生产与在售');
    expect(page).toContain('未启用');
    expect(page).toContain("role === 'ADMIN'");
    expect(page).toContain('toggleIngredientProcurementEnabled');
    expect(page).toContain('商城在售');
    expect(page).toContain('在用已盘');
  });

  it('provides an explicit confirm action with distinct pending and confirmed states', () => {
    expect(page).toContain('confirmPortion');
    expect(page).toContain('confirmLine');
    expect(page).toContain('@confirm="confirmPortion(portion)"');
    expect(page).toContain('@confirm="confirmLine(line)"');
    expect(page).toContain('待确认');
    expect(page).toContain('✓ 已盘');
    expect(page).toContain('还有待确认项');
    expect(page).toContain('confirmedPortions');
    expect(page).toContain('confirmedLines');
    expect(page).toContain('confirmedAt');
    expect(page).toContain('pendingConfirmPortions');
    expect(page).toContain('pendingConfirmLines');
  });

  it('uses the versioned save queue and ignores no-op duplicate input events so confirms are never swallowed', () => {
    expect(page).toContain('createStocktakeSaveQueue');
    expect(page).toContain('saveQueue.markPortionDirty(portion.id, true)');
    expect(page).toContain('saveQueue.markLineDirty(line.id, true)');
    expect(page).toContain('if (nextValue === prevValue) return;');
    expect(page).not.toContain('dirtyPortions.clear()');
    expect(page).not.toContain('pendingConfirmPortions.clear()');
  });

  it('supports admin retail toggle with inline missing-field sheet, close confirmation, and portion deletion', () => {
    expect(page).toContain('toggleIngredientRetailEnabled');
    expect(page).toContain('onToggleRetail');
    expect(page).toContain('确认关闭「商城在售」？');
    expect(page).toContain('补齐上架资料');
    expect(page).toContain('保存并上架');
    expect(page).toContain('removePortion');
    expect(page).toContain('canRemovePortion');
    expect(page).toContain('remove: true');
    expect(page).toContain('+ 新增存放处');
    expect(page).toContain('card-admin-footer');
  });

  it('supports 40x60mm ingredient label printing for SUPPLEMENT and FOOD via subpackage printer', () => {
    expect(page).toContain("import jcPrinter from './utils/jcing-printer'");
    expect(page).not.toContain("from '../../utils/jcing-printer'");
    expect(page).toContain('canPrintLabel');
    expect(page).toContain('打印标签');
    expect(page).toContain('getIngredientLabelImage');
    expect(page).toContain('openLabelPrintSheet');
    expect(page).toContain('handlePrintIngredientLabel');
    expect(page).toContain('stocktakeLabelCanvas');
    expect(page).toContain('到期日');
  });

  it('supports marking food ingredients as non-stocked and hides channel spec on food cards', () => {
    expect(page).toContain('toggleIngredientInventoryTracked');
    expect(page).toContain('onToggleInventoryTracked');
    expect(page).toContain('无需入库');
    expect(page).toContain('需入库');
    expect(page).toContain('NO_STORAGE');
    expect(page).toContain("line.ingredientType !== 'FOOD'");
  });

  it('displays live current stock on tracked ingredient cards for all staff', () => {
    expect(page).toContain('当前库存');
    expect(page).toContain('line.currentStock');
    expect(page).toContain('stock-meta-row');
  });

  it('keeps non-stocked items visible under ALL scope while hiding them under ACTIVE/INACTIVE and TODO/DONE', () => {
    expect(page).toContain("else if (scopeFilter.value === 'ACTIVE')");
    expect(page).toContain("else if (scopeFilter.value === 'INACTIVE')");
    expect(page).toContain('line.inventoryTracked === false || isLineCounted(line)');
  });

  it('separates type tabs, progress segmented control, and labeled scope pills cleanly', () => {
    expect(page).toContain('class="type-tabs"');
    expect(page).toContain('class="seg-control"');
    expect(page).toContain('class="scope-pill"');
    expect(page).toContain('进度');
    expect(page).toContain('范围');
    expect(page).toContain('共 {{ visibleLines.length }} 项');
  });
});

describe('staff inventory stocktake result and records (C6)', () => {
  const result = readPage('staff-inventory/stocktake-result.vue');
  const resultDisplay = readPage(
    'staff-inventory/utils/stocktake-result-display.ts',
  );
  const records = readPage('staff-inventory/stocktake-records.vue');
  const pagesJson = readFileSync(
    resolve(__dirname, '../pages.json'),
    'utf8',
  );

  it('separates auto-applied and pending review lines and reflects final review status', () => {
    expect(result).toContain('buildStocktakeResultGroups');
    expect(result).toContain('getStocktakeLineBadge');
    expect(result).toContain('getStocktakeResultStatusSummary');
    expect(result).toContain("isOpening.value = detail.type === 'OPENING'");
    expect(result).toContain('自动入账');
    expect(result).toContain('未盘');
    expect(result).toContain('提交复核');
    expect(resultDisplay).toContain('待复核');
    expect(resultDisplay).toContain('已复核入账');
    expect(resultDisplay).toContain('期初已入账');
    expect(resultDisplay).toContain('已驳回（未生效）');
  });

  it('does not sum absolute deltas as a number', () => {
    expect(result).not.toContain('totalAbsDeltaG');
  });

  it('records page shows review actions and a restart path', () => {
    expect(records).toContain('待复核');
    expect(records).toContain('通过并入账');
    expect(records).toContain('驳回');
    expect(records).toContain('重新盘点');
    expect(records).toContain("role === 'ADMIN'");
  });

  it('registers both new pages', () => {
    expect(pagesJson).toContain('"path": "stocktake-records"');
    expect(pagesJson).toContain('"path": "stocktake-result"');
  });
});

describe('staff inventory adjustment create (C7)', () => {
  const page = readPage('staff-inventory/components/AdjustmentSheet.vue');

  it('offers the four categories and explains approval', () => {
    expect(page).toContain('内部领用');
    expect(page).toContain('过期报废');
    expect(page).toContain('破损污染');
    expect(page).toContain('其他');
    expect(page).toContain('领用不用批');
    expect(page).toContain('管理员确认');
  });

  it('shows the estimated amount and posts a positive quantity', () => {
    expect(page).toContain('estimatedAmount');
    expect(page).toContain('createInventoryAdjustment');
    expect(page).toContain('quantity: quantity.value');
  });
});

describe('staff inventory home (C8)', () => {
  const page = readPage('staff-inventory/index.vue');
  const drawer = readPage('staff-inventory/components/InventoryDrawer.vue');
  const settingSheet = readPage(
    'staff-inventory/components/IngredientStockSettingSheet.vue',
  );

  it('shows freshness, warning, search, type filters, and status filters including untracked', () => {
    expect(page).toContain('截至');
    expect(page).toContain('上次盘点');
    expect(page).toContain('备货提醒');
    expect(page).toContain('安全库存');
    expect(page).toContain('食材');
    expect(page).toContain('补剂');
    expect(page).toContain('包材');
    expect(page).toContain('该补货');
    expect(page).toContain('无安全线');
    expect(page).toContain('无需入库');
    expect(page).toContain('全部');
    expect(page).toContain('搜原料 / 渠道 / 规格');
    expect(page).not.toContain('没设安全线');
    expect(page).not.toContain('快用完');
  });

  it('supports editing ingredient safety stock and inventory tracked status via setting sheet', () => {
    expect(page).toContain('IngredientStockSettingSheet');
    expect(page).toContain('库存设置');
    expect(page).toContain('openSetting');
    expect(settingSheet).toContain('是否需要入库');
    expect(settingSheet).toContain('需要入库');
    expect(settingSheet).toContain('无需入库');
    expect(settingSheet).toContain('安全库存');
    expect(settingSheet).toContain('toggleIngredientInventoryTracked');
    expect(settingSheet).toContain('updateIngredientSafetyStock');
    expect(settingSheet).toContain('确认设为无需入库？');
  });

  it('shows last movement, negative-stock flag and both actions', () => {
    expect(page).toContain('lastMovement');
    expect(page).toContain('数量为负');
    expect(page).toContain('看流水');
    expect(page).toContain('去补货');
  });

  it('sends users straight to the replenishment page (no needs drawer)', () => {
    expect(page).toContain('goReplenishPage');
    expect(page).toContain('/pages/staff-purchasing/replenishment/index');
    expect(page).not.toContain("openDrawer('needs')");
    expect(drawer).toContain('最近流水');
  });

  it('has no in-page big title', () => {
    expect(page).not.toContain('<h1');
    expect(page).not.toContain('class="page-title"');
  });
});

describe('staff inventory in-transit display (D5)', () => {
  const page = readPage('staff-inventory/index.vue');
  const drawer = readPage('staff-inventory/components/InventoryDrawer.vue');

  it('shows in-transit and remaining shortage separately', () => {
    expect(page).toContain('在途');
    expect(page).toContain('还差');
    expect(page).toContain('已覆盖');
    expect(drawer).toContain('在途');
    expect(drawer).toContain('还差');
  });

  it('uses the net shortage for the estimated cost', () => {
    expect(page).toContain('netShortageEstimatedCost');
    expect(page).not.toContain('建议补 {{ fmt(item.suggestedPurchaseQuantity) }}');
  });
});

describe('staff inventory replenishment entry (2026-11-10)', () => {
  const page = readPage('staff-inventory/index.vue');

  it('opens the new replenishment page instead of the legacy plan page', () => {
    expect(page).toContain('/pages/staff-purchasing/replenishment/index');
    expect(page).not.toContain('stock-create?ingredientId=');
  });
});

describe('staff inventory stocktake entry (final)', () => {
  const page = readPage('staff-inventory/index.vue');
  const records = readPage('staff-inventory/stocktake-records.vue');

  it('has a visible stocktake entry on home and records', () => {
    expect(page).toContain('goStocktake');
    expect(page).toContain('盘点');
    expect(records).toContain('goStart');
    expect(records).toContain('盘点');
  });
});

describe('inventory API unwraps the response envelope (2026-11-11)', () => {
  const api = readPage('staff-inventory/api/inventory.ts');

  it('returns data instead of { code, data, message }', () => {
    expect(api).toContain('function requestData');
    expect(api).toContain('response.data as T');
    expect(api).not.toContain('return request<');
  });
});
