import { createCanvas, loadImage } from 'canvas';
import {
  SupplementLabelService,
  buildSupplementLabelLines,
  type SupplementLabelLine,
} from '../../src/label/supplement-label.service';
import type { SupplementLabel } from '../../src/application/supplement-shop/supplement-order.service';

const DPI = 203;
const MM_TO_PX = DPI / 25.4;
const mmToPx = (mm: number): number => Math.round(mm * MM_TO_PX);

const REAL_DISCLAIMER =
  '分装小样，非直接食用，请按食谱用量添加；内含干燥剂，请勿食用';

function createLabel(
  overrides: Partial<SupplementLabel> = {},
): SupplementLabel {
  return {
    labelId: 'item-kelp#1',
    itemId: 'item-kelp',
    productName: '海藻粉',
    amountText: '23平勺',
    bagIndex: 1,
    bagTotal: 1,
    packedDate: '2026-12-19',
    expiryDate: '2027-06-19',
    batchNo: 'B2612-01',
    storageCondition: '避光、密封、阴凉干燥处保存',
    sourceProduct: 'NOW FOODS · 227g/瓶',
    sourceExpiryDate: '2027-09-18',
    recipeSpecText: '经典牛肉鲜食 · 150g×14袋(共2100g)',
    usageText: '本批需用 23平勺（整袋加入）',
    packerName: '赛文的食堂',
    disclaimer: REAL_DISCLAIMER,
    ...overrides,
  };
}

function textsOf(lines: SupplementLabelLine[]): string[] {
  return lines.filter((line) => !line.divider).map((line) => line.text);
}

/** 扫描非白像素的包围盒，用来断言「没有画出边界」 */
async function measureInk(imageBase64: string) {
  const image = await loadImage(Buffer.from(imageBase64, 'base64'));
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, image.width, image.height).data;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let maxY = -1;
  let inkCount = 0;

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      const luminance =
        (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3;
      if (luminance >= 160) {
        continue;
      }
      inkCount += 1;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  return { width: image.width, height: image.height, minX, minY, maxX, maxY, inkCount };
}

describe('补剂分装标签 · 文案拼装（2026-12-19 改版）', () => {
  it('品名与每袋用量置顶突出，原品规格与关联食谱规格在订单号下方完整呈现', () => {
    const lines = buildSupplementLabelLines(
      createLabel(),
      'SO202612180012',
      '赛文的食堂',
    );

    expect(textsOf(lines)).toEqual([
      '赛文的食堂',
      '海藻粉',
      '每袋 23平勺',
      '原品：NOW FOODS · 227g/瓶',
      '有效期至',
      '分装日期',
      '储存：避光、密封、阴凉干燥处保存',
      '订单：SO202612180012',
      '食谱：经典牛肉鲜食 · 150g×14袋(共2100g)',
      REAL_DISCLAIMER,
    ]);

    expect(lines[0]).toMatchObject({
      kind: 'header',
      text: '赛文的食堂',
      rightText: '预分装补剂',
      bold: true,
    });
    expect(lines[2]).toMatchObject({ text: '海藻粉', bold: true });
    expect(lines[3]).toMatchObject({
      kind: 'badgeRow',
      text: '每袋 23平勺',
      rightText: '',
    });
    const textList = textsOf(lines);
    expect(textList.indexOf('食谱：经典牛肉鲜食 · 150g×14袋(共2100g)')).toBe(
      textList.indexOf('订单：SO202612180012') + 1,
    );
  });

  it('多袋补剂显示「第 X/Y 袋」标号，单袋不显示', () => {
    const single = buildSupplementLabelLines(
      createLabel({ bagIndex: 1, bagTotal: 1 }),
      'SO202612180012',
      '赛文的食堂',
    );
    const singleBadge = single.find((l) => l.kind === 'badgeRow');
    expect(singleBadge?.rightText).toBe('');

    const first = buildSupplementLabelLines(
      createLabel({ bagIndex: 1, bagTotal: 3 }),
      'SO202612180012',
      '赛文的食堂',
    );
    const third = buildSupplementLabelLines(
      createLabel({ bagIndex: 3, bagTotal: 3 }),
      'SO202612180012',
      '赛文的食堂',
    );
    expect(first.find((l) => l.kind === 'badgeRow')?.rightText).toBe('第 1/3 袋');
    expect(third.find((l) => l.kind === 'badgeRow')?.rightText).toBe('第 3/3 袋');
  });

  it('品牌名缺失时居中显示「预分装补剂」，无食谱规格时不留空行', () => {
    const lines = buildSupplementLabelLines(
      createLabel({ recipeSpecText: '' }),
      'SO202612180012',
      '   ',
    );

    expect(lines[0]).toMatchObject({ text: '预分装补剂', align: 'center' });
    expect(textsOf(lines).some((t) => t.startsWith('食谱：'))).toBe(false);
  });

  it('换款且有取整余量时展示「已换款」徽标、「本批需用」框与 [已换款] 原品前缀', () => {
    const lines = buildSupplementLabelLines(
      createLabel({
        productName: '复合B族维生素',
        amountText: '2粒',
        isSubstituted: true,
        actualUsageText: '本批需用：1.5粒',
        actualUsageHint: '含0.5粒整装余量，请按需用添加',
        sourceProduct: 'Jarrow Formulas · B-Right',
      }),
      'SO202612230008',
      '赛文的食堂',
    );

    expect(lines.find((l) => l.kind === 'badgeRow')).toMatchObject({
      text: '每袋 2粒',
      rightText: '已换款',
    });
    expect(lines.find((l) => l.kind === 'usageBox')).toMatchObject({
      text: '本批需用：1.5粒',
      subText: '含0.5粒整装余量，请按需用添加',
    });
    expect(textsOf(lines)).toContain('[已换款] 原品：Jarrow Formulas · B-Right');
  });

  it('实需量与分装量一致时展示单行「整袋加入」提示框', () => {
    const lines = buildSupplementLabelLines(
      createLabel({
        productName: '碳酸钙粉',
        amountText: '4.6g',
        actualUsageText: '本批需用：4.6g（整袋加入）',
        actualUsageHint: '',
      }),
      'SO202612230008',
      '赛文的食堂',
    );

    expect(lines.find((l) => l.kind === 'usageBox')).toMatchObject({
      text: '本批需用：4.6g（整袋加入）',
      subText: undefined,
    });
  });
});

describe('补剂分装标签 · 图片渲染（2026-12-19 改版）', () => {
  it('按 203dpi 渲染 40×60mm（320×480px）PNG，且包含食谱规格后仍严守 4mm 底部安全区', async () => {
    const service = new SupplementLabelService();
    const imageBase64 = service.generateLabelImage(
      createLabel({
        bagIndex: 1,
        bagTotal: 3,
        productName: '鱼油',
        amountText: '25粒',
        sourceProduct: 'NOW FOODS · 200粒/瓶 180mgEPA+120mgDHA/粒',
        recipeSpecText: '经典牛肉鲜食 · 150g×14袋(共2100g)',
      }),
      'SO202612180012',
      '赛文的食堂',
    );

    expect(mmToPx(1)).toBe(8);
    expect(mmToPx(60)).toBe(480);
    expect(mmToPx(40)).toBe(320);
    expect(imageBase64.startsWith('iVBORw0KGgo')).toBe(true);

    const ink = await measureInk(imageBase64);
    expect(ink.width).toBe(320);
    expect(ink.height).toBe(480);
    expect(ink.inkCount).toBeGreaterThan(0);
    // 严守底部 4mm 安全区
    expect(ink.maxY + 1).toBeLessThanOrEqual(mmToPx(56));
    expect(60 - (ink.maxY + 1) / MM_TO_PX).toBeGreaterThanOrEqual(4);
    // 严守左右 2mm 边距
    expect(ink.minX).toBeGreaterThanOrEqual(mmToPx(2) - 1);
    expect(ink.maxX).toBeLessThanOrEqual(mmToPx(38) + 1);
  });

  it('同一补剂多袋渲染出不同袋号的图片', () => {
    const service = new SupplementLabelService();
    const firstBag = service.generateLabelImage(
      createLabel({ labelId: 'item-kelp#1', bagIndex: 1, bagTotal: 3 }),
      'SO202612180012',
      '赛文的食堂',
    );
    const secondBag = service.generateLabelImage(
      createLabel({ labelId: 'item-kelp#2', bagIndex: 2, bagTotal: 3 }),
      'SO202612180012',
      '赛文的食堂',
    );

    expect(secondBag).not.toBe(firstBag);
  });

  it('长品名 + 换款 + 本批需用框 + 长原品规格 + 长食谱名 + 长警示语极端场景仍不越过底部 4mm 安全区', async () => {
    const service = new SupplementLabelService();
    const imageBase64 = service.generateLabelImage(
      createLabel({
        productName: '高浓度复合海洋磷脂深海鱼油软胶囊与南极磷虾油',
        amountText: '2粒',
        isSubstituted: true,
        actualUsageText: '本批需用：1.5粒',
        actualUsageHint: '含0.5粒整装余量，请按需用添加',
        sourceProduct: 'Jarrow Formulas · B-Right Optimized B-Complex 100 veggie capsules 超长规格说明',
        recipeSpecText: '定制老年低脂护肾牛肉三文鱼均衡鲜食 · 120g×10袋+80g×4袋(共1520g)',
        disclaimer:
          '分装小样，非直接食用，请按食谱用量添加；内含干燥剂，请勿食用；请放在儿童与宠物接触不到的地方',
      }),
      'SO202612180012',
      '赛文的食堂',
    );

    const ink = await measureInk(imageBase64);
    expect(ink.inkCount).toBeGreaterThan(0);
    expect(ink.maxY + 1).toBeLessThanOrEqual(mmToPx(56));
  });
});
