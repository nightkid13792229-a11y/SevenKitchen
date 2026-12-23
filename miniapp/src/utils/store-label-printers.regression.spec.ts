import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readMiniappFile = (relativePath: string) =>
  readFileSync(resolve(__dirname, '..', relativePath), 'utf8');

describe('store-wide dual label printers regression guards', () => {
  const prodPrinter = readMiniappFile('pages/staff-production/utils/jcing-printer.ts');
  const suppPrinter = readMiniappFile('pages/staff-supplement-orders/utils/jcing-printer.ts');
  const invPrinter = readMiniappFile('pages/staff-inventory/utils/jcing-printer.ts');

  const prodPage = readMiniappFile('pages/staff-production/print-label.vue');
  const suppPage = readMiniappFile('pages/staff-supplement-orders/labels.vue');
  const invPage = readMiniappFile('pages/staff-inventory/stocktake-create.vue');

  it('binds production 70x100mm and supplement/inventory 40x60mm to separate store slots', () => {
    expect(prodPrinter).toContain("const PRINTER_SLOT: LabelPrinterSlotKey = 'production_70x100'");
    expect(suppPrinter).toContain("const PRINTER_SLOT: LabelPrinterSlotKey = 'small_40x60'");
    expect(invPrinter).toContain("const PRINTER_SLOT: LabelPrinterSlotKey = 'small_40x60'");

    expect(prodPage).toContain("const PRINTER_SLOT = 'production_70x100'");
    expect(suppPage).toContain("const PRINTER_SLOT = 'small_40x60'");
    expect(invPage).toContain("const PRINTER_SLOT = 'small_40x60'");
  });

  it('never wipes store printer binding on connection failure and releases conflicting sessions', () => {
    [prodPrinter, suppPrinter, invPrinter].forEach((src) => {
      expect(src).toContain('fetchStoreLabelPrinters');
      expect(src).toContain('releaseOtherPrinterSessions');
      expect(src).toContain('registerActivePrinterSession');
      expect(src).toContain('unregisterActivePrinterSession');
      expect(src).not.toContain('clearSavedPrinter');
    });
  });

  it('auto-releases Bluetooth when exiting any print page or closing stocktake label sheet', () => {
    expect(prodPage).toContain('onUnload(');
    expect(prodPage).toContain('jcPrinter.disconnect()');
    expect(suppPage).toContain('onUnload(');
    expect(suppPage).toContain('jcPrinter.disconnect()');
    expect(invPage).toContain('onUnload(');
    expect(invPage).toContain('closeLabelPrintSheet');
    expect(invPage).toContain('jcPrinter.disconnect()');
  });

  it('supports store-wide custom naming, per-device rename in scan list, and cross-slot rebind protection on all three print pages', () => {
    [prodPrinter, suppPrinter, invPrinter].forEach((src) => {
      expect(src).toContain('dedupeScannedPrinters');
      expect(src).toContain('JC_BUILD_PLATFORM_UNI');
      expect(src).toContain('printImageWithJCSDK');
      expect(src).not.toContain("setBuildPlatform('uniapp')");
    });
    [prodPage, suppPage, invPage].forEach((src) => {
      expect(src).toContain('saveStoreLabelPrinterSlot');
      expect(src).toContain('saveStoreLabelPrinterAlias');
      expect(src).toContain('clearStoreLabelPrinterSlot');
      expect(src).toContain('buildCrossSlotRebindWarning');
      expect(src).toContain('openRenameModal');
      expect(src).toContain('openRenameForPrinter');
      expect(src).toContain('savePrinterAlias');
    });
  });
});
