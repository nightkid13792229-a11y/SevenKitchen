import { readFileSync } from 'fs';
import { resolve } from 'path';
import * as zlib from 'zlib';
import { PdfGeneratorService } from '../../../src/infrastructure/services/pdf-generator.service';
import {
  classifyProductionSheetGroup,
  formatProductionSheetRow,
  formatSheetAmount,
  groupProductionSheetRows,
} from '../../../src/application/production/production-sheet-format.util';
import type { PrintTaskDto } from '../../../src/interfaces/dto/production/print-task.dto';

const serviceSource = readFileSync(
  resolve(
    __dirname,
    '../../../src/infrastructure/services/pdf-generator.service.ts',
  ),
  'utf8',
);

function countPages(pdf: Buffer): number {
  const raw = pdf.toString('latin1');
  const matches = raw.match(/\/Count\s+(\d+)/g) || [];
  return matches.reduce((max, item) => {
    const value = Number(item.split(/\s+/)[1]);
    return Math.max(max, Number.isFinite(value) ? value : 0);
  }, 0);
}

function contentStreams(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const streams: string[] = [];
  let cursor = 0;

  while (true) {
    const start = raw.indexOf('stream', cursor);
    if (start === -1) break;

    let dataStart = start + 'stream'.length;
    if (raw[dataStart] === '\r') dataStart += 1;
    if (raw[dataStart] === '\n') dataStart += 1;

    const end = raw.indexOf('endstream', dataStart);
    if (end === -1) break;

    const chunk = Buffer.from(raw.slice(dataStart, end), 'latin1');
    try {
      streams.push(zlib.inflateSync(chunk).toString('latin1'));
    } catch {
      // 非 Flate 流跳过
    }
    cursor = end + 'endstream'.length;
  }

  return streams;
}

function buildData(overrides: Partial<PrintTaskDto> = {}): PrintTaskDto {
  const items: PrintTaskDto['parsedIngredients'] = [
    { name: '羊里脊', standardIngredientName: '羊里脊', amount: '744.50', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '生/去油' },
    { name: '羊心', standardIngredientName: '羊心', amount: '106.36', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '生/去油' },
    { name: '羊肝', standardIngredientName: '羊肝', amount: '42.54', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '生/去油' },
    { name: '秋刀鱼', standardIngredientName: '秋刀鱼', amount: '53.18', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '生' },
    { name: '鸡蛋', standardIngredientName: '鸡蛋', amount: '53.18', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '生/去壳' },
    { name: '小米', standardIngredientName: '小米', amount: '372.25', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟', rawPrepHint: '取生/干货约 130g 煮熟' },
    { name: '紫薯', standardIngredientName: '紫薯', amount: '276.53', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟/去皮' },
    { name: '玉米粒', standardIngredientName: '玉米粒', amount: '106.36', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟' },
    { name: '芹菜', standardIngredientName: '芹菜', amount: '106.36', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟' },
    { name: '白萝卜', standardIngredientName: '白萝卜', amount: '106.36', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟' },
    { name: '冬瓜', standardIngredientName: '冬瓜', amount: '85.09', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '熟/去皮' },
    { name: '葵花籽油', standardIngredientName: '葵花籽油', procurementSkuBrand: '山姆', cfctClass: '油脂类', amount: '3.19', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '充分搅拌' },
    { name: '食用盐', standardIngredientName: '食用盐', cfctClass: '调味品类', amount: '2.13', unit: 'g', typeLabel: '食材', typeClass: 'food', method: '充分搅拌' },
    { name: '食材类原料总重', amount: '2058.03', unit: 'g', typeLabel: '', typeClass: '', isTotalWeight: true },
    { name: '骨粉', standardIngredientName: '骨粉', procurementSkuBrand: 'KAL', physicalForm: 'POWDER', amount: '24.46', unit: 'g', typeLabel: '补剂', typeClass: 'supplement' },
    { name: '碘化钾', standardIngredientName: '碘化钾', procurementSkuBrand: 'NOW FOODS', physicalForm: 'TABLET', amount: '4.25', unit: '片', typeLabel: '补剂', typeClass: 'supplement' },
    { name: '蛋氨酸锌', standardIngredientName: '蛋氨酸锌', procurementSkuBrand: 'NOW Foods', physicalForm: 'CAPSULE', amount: '1.06', unit: '粒', typeLabel: '补剂', typeClass: 'supplement' },
    { name: '维生素E', standardIngredientName: '维生素E', procurementSkuBrand: 'NOW FOODS', physicalForm: 'CAPSULE', procurementSkuProductModel: '200IU/粒', amount: '1.06', unit: '粒', typeLabel: '补剂', typeClass: 'supplement' },
    { name: '胆碱', standardIngredientName: '胆碱', procurementSkuBrand: "NATURE'S WAY", physicalForm: 'TABLET', amount: '3.19', unit: '片', typeLabel: '补剂', typeClass: 'supplement' },
    { name: '甘氨酸锰', standardIngredientName: '甘氨酸锰', procurementSkuBrand: 'SOLGAR', physicalForm: 'TABLET', amount: '0.53', unit: '片', typeLabel: '补剂', typeClass: 'supplement' },
  ];

  return {
    recipeName: '羊肉小米紫薯',
    recipeVersion: '2',
    currentPotNumber: 1,
    totalPots: 1,
    status: 'IN_PROGRESS',
    totalProductionG: 1960,
    createdAt: '2026-12-25T13:43:00+08:00',
    orderItems: [
      {
        orderNo: 'SK20261225-001',
        packageSpecG: 140,
        packageCount: 14,
        packagePlan: [{ packageSpecG: 140, packageCount: 14 }],
        dogName: 'Seven',
        adminRemark: '肉块切细一点',
        customerNote: '顺丰冷链放快递柜',
        requiresSousVide: false,
      },
    ],
    parsedIngredients: items,
    ...overrides,
  };
}

describe('制作单 PDF（v5 极简大字版）：黑白 + 统一三列 + 低温慢煮 + 页码', () => {
  it('生成的 PDF 只有黑白灰，没有任何彩色', async () => {
    const pdf = await new PdfGeneratorService().generateProductionTaskPDF(
      buildData(),
    );

    const colorOperators =
      contentStreams(pdf)
        .join('\n')
        .match(/[\d.]+ [\d.]+ [\d.]+ (?:rg|RG|scn|SCN)/g) || [];

    expect(colorOperators.length).toBeGreaterThan(0);
    for (const operator of colorOperators) {
      const [red, green, blue] = operator.split(' ').map(Number);
      expect(red).toBe(green);
      expect(green).toBe(blue);
    }
  });

  it('真实 19 项原料 + 低温慢煮 + 双备注仍稳稳压在 1 张 A4 纸内', async () => {
    const pdf = await new PdfGeneratorService().generateProductionTaskPDF(
      buildData({
        orderItems: [
          {
            orderNo: 'SK20261225-001',
            packageSpecG: 140,
            packageCount: 14,
            packagePlan: [{ packageSpecG: 140, packageCount: 14 }],
            dogName: 'Seven',
            adminRemark: '肠胃敏感，务必低温慢煮熟透。',
            customerNote: '放门口快递柜即可。',
            requiresSousVide: true,
          },
        ],
      }),
    );

    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(countPages(pdf)).toBe(1);
  });

  it('双单合锅含 1 笔低温慢煮也能在一页内干净渲染', async () => {
    const pdf = await new PdfGeneratorService().generateProductionTaskPDF(
      buildData({
        totalProductionG: 3360,
        orderItems: [
          {
            orderNo: 'SK20261225-001',
            packageSpecG: 140,
            packageCount: 14,
            dogName: 'Seven',
            requiresSousVide: false,
          },
          {
            orderNo: 'SK20261225-008',
            packageSpecG: 100,
            packageCount: 14,
            dogName: '旺财',
            requiresSousVide: true,
            adminRemark: '本单分装后低温慢煮',
          },
        ],
      }),
    );

    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(countPages(pdf)).toBe(1);
  });

  it('原料多时自动分页', async () => {
    const many = Array.from({ length: 45 }, (_, index) => ({
      name: `原料${index}`,
      standardIngredientName: `原料${index}`,
      amount: '123.45',
      unit: 'g',
      typeLabel: '食材',
      typeClass: 'food',
      method: '生/去油',
      isTotalWeight: false,
    }));

    const pdf = await new PdfGeneratorService().generateProductionTaskPDF(
      buildData({ parsedIngredients: many }),
    );

    expect(countPages(pdf)).toBeGreaterThan(1);
  });

  it('三组自动分类、投用量推荐档取整、品牌+形态输出完全符合规范', () => {
    const groups = groupProductionSheetRows(buildData().parsedIngredients);
    expect(groups.map((g) => `${g.title}:${g.rows.length}`)).toEqual([
      '一、生料:5',
      '二、熟料:6',
      '三、油脂、调味与补剂:8',
    ]);

    // 推荐档取整
    expect(formatSheetAmount('744.50', 'g', 'RAW')).toEqual({
      displayAmount: '745g',
      originalAmountHint: '',
    });
    expect(formatSheetAmount('3.19', 'g', 'OIL_SEASONING_SUPPLEMENT')).toEqual({
      displayAmount: '3.2g',
      originalAmountHint: '',
    });
    expect(formatSheetAmount('4.25', '片', 'OIL_SEASONING_SUPPLEMENT')).toEqual({
      displayAmount: '4.25片',
      originalAmountHint: '',
    });
    expect(formatSheetAmount('3.19', '片', 'OIL_SEASONING_SUPPLEMENT')).toEqual({
      displayAmount: '3.25片',
      originalAmountHint: '原3.19',
    });
    expect(formatSheetAmount('0.53', '片', 'OIL_SEASONING_SUPPLEMENT')).toEqual({
      displayAmount: '0.5片',
      originalAmountHint: '原0.53',
    });
    expect(formatSheetAmount('1.06', '粒', 'OIL_SEASONING_SUPPLEMENT')).toEqual({
      displayAmount: '1粒',
      originalAmountHint: '原1.06',
    });

    // 补剂展示：品牌 + 形态 + 自动操作方式（无规格/无渠道）
    const vitE = formatProductionSheetRow({
      name: '维生素E',
      standardIngredientName: '维生素E',
      procurementSkuBrand: 'NOW FOODS',
      procurementSkuPurchaseChannel: 'iHerb',
      procurementSkuProductModel: '200IU/粒，100粒/瓶',
      physicalForm: 'CAPSULE',
      amount: '1.06',
      unit: '粒',
      typeLabel: '补剂',
      typeClass: 'supplement',
    });
    expect(vitE).toMatchObject({
      group: 'OIL_SEASONING_SUPPLEMENT',
      displayName: '维生素E',
      brand: 'NOW FOODS',
      formLabel: '胶囊',
      displayAmount: '1粒',
      originalAmountHint: '原1.06',
      methodText: '剪破挤油拌匀',
    });

    // 生料不展示品牌与形态
    expect(
      classifyProductionSheetGroup({
        name: '葵花籽油',
        amount: '3.19',
        unit: 'g',
        typeLabel: '食材',
        cfctClass: '油脂类',
      }),
    ).toBe('OIL_SEASONING_SUPPLEMENT');
  });

  it('页脚按真实总页数逐页写「第 x 页 / 共 y 页」', () => {
    const service = new PdfGeneratorService() as any;
    const calls: string[] = [];
    const fakeDoc: any = {
      bufferedPageRange: () => ({ start: 0, count: 3 }),
      switchToPage: () => undefined,
      moveTo: () => fakeDoc,
      lineTo: () => fakeDoc,
      strokeColor: () => fakeDoc,
      lineWidth: () => fakeDoc,
      stroke: () => fakeDoc,
      font: () => fakeDoc,
      fontSize: () => fakeDoc,
      fillColor: () => fakeDoc,
      text: (value: string) => {
        calls.push(value);
        return fakeDoc;
      },
    };

    service.drawFooters(fakeDoc, buildData());

    expect(calls.filter((value) => value.includes('第 1 页 / 共 3 页'))).toHaveLength(1);
    expect(calls.filter((value) => value.includes('第 2 页 / 共 3 页'))).toHaveLength(1);
    expect(calls.filter((value) => value.includes('第 3 页 / 共 3 页'))).toHaveLength(1);
    expect(calls.filter((value) => value.startsWith('打印于 '))).toHaveLength(3);
  });

  it('源码层面守住：不上审计日志、不留彩色、无底纹反白、无大/小秤', () => {
    expect(serviceSource).toContain('splitOrderRemarks');
    expect(serviceSource).not.toContain('#58a891');
    expect(serviceSource).not.toContain('#2f8f76');
    expect(serviceSource).not.toContain('大秤');
    expect(serviceSource).not.toContain('小秤');
    expect(serviceSource).toContain('bufferedPageRange');
    expect(serviceSource).toContain('共 ${range.count} 页');
  });
});
