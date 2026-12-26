import { Injectable } from '@nestjs/common';
import { CanvasRenderingContext2D, createCanvas, registerFont } from 'canvas';
import * as fs from 'fs';
import * as path from 'path';
import type { SupplementLabel } from '../application/supplement-shop/supplement-order.service';

/**
 * 补剂分装标签（40×60mm 竖版）图片渲染。
 *
 * 2026-12-19 用户视角改版（老板确认）：
 *   顶部：Setar赛文的食堂（左加粗） / 预分装补剂（右）
 *   ───
 *   核心辨识区：补剂品名（最大加粗） / 黑底反白「每袋 XX」+ 多袋「第 X/Y 袋」 / 原品品牌规格
 *   - - -
 *   安全效期区：有效期至（加粗突出） / 分装日期 / 储存条件 / 订单号 / 关联食谱与饭量规格
 *   ───
 *   底部：分装小样与干燥剂安全提醒（严守底部 4mm 热敏防切边安全区）
 */

// 打印机分辨率：与 label.service.ts 完全一致的换算（精臣 B3S，203dpi）。
const DPI = 203;
const MM_TO_PX = DPI / 25.4; // 1mm ≈ 7.9921px，取整后 1mm = 8px

function mmToPx(mm: number): number {
  return Math.round(mm * MM_TO_PX);
}

/** 标签几何（毫米）。40×60mm 按 8px/mm 正好落在 320×480px。 */
export const SUPPLEMENT_LABEL_LAYOUT = {
  canvas: { widthMm: 40, heightMm: 60 },
  margin: {
    leftMm: 2,
    rightMm: 2,
    /** 底部安全区 4mm：热敏打印机贴纸边缘不可打印区兜底 */
    bottomMm: 4,
  },
} as const;

export type SupplementLabelAlign = 'left' | 'center';

export type SupplementLabelLineKind =
  | 'header'
  | 'titleRow'
  | 'text'
  | 'badgeRow'
  | 'usageBox'
  | 'keyValue'
  | 'divider';

/**
 * 标签上的一行（纯数据，不含绘制逻辑，方便单测直接断言文案与结构）。
 */
export interface SupplementLabelLine {
  kind?: SupplementLabelLineKind;
  /** 要画的文字；分隔线留空 */
  text: string;
  /** header / keyValue / badgeRow 右侧辅助文字 */
  rightText?: string;
  /** usageBox 第二行补充提示（如「含0.5粒整装余量，请按需用添加」） */
  subText?: string;
  fontSizeMm: number;
  bold: boolean;
  align: SupplementLabelAlign;
  /** 相对上一个已画元素基线往下推进的毫米数 */
  advanceMm: number;
  /** 最多占几行（超出自动缩字/截断） */
  maxLines?: number;
  /** 分隔线：贯穿左右边距的横线 */
  divider?: boolean;
  /** 虚线分隔 */
  dashed?: boolean;
}

const FONT_SIZE_MM = {
  header: 2.0,
  productName: 3.5,
  amountBadge: 2.5,
  bagTag: 1.9,
  usageTitle: 2.1,
  usageHint: 1.7,
  source: 1.85,
  expiry: 2.55,
  packedDate: 2.05,
  info: 1.85,
  disclaimer: 1.75,
} as const;

/**
 * 决定「这张标签上该出现哪几行文字与版式」。
 */
export function buildSupplementLabelLines(
  label: SupplementLabel,
  orderNo: string,
  brandName: string,
): SupplementLabelLine[] {
  const lines: SupplementLabelLine[] = [];

  // 1. 顶部极简抬头：品牌（左加粗）+ 预分装补剂（右）；无品牌名时居中显示「预分装补剂」
  const brand = (brandName ?? '').trim();
  if (brand) {
    lines.push({
      kind: 'header',
      text: brand,
      rightText: '预分装补剂',
      fontSizeMm: FONT_SIZE_MM.header,
      bold: true,
      align: 'left',
      advanceMm: 3.8,
      maxLines: 1,
    });
  } else {
    lines.push({
      kind: 'text',
      text: '预分装补剂',
      fontSizeMm: FONT_SIZE_MM.header,
      bold: true,
      align: 'center',
      advanceMm: 3.8,
      maxLines: 1,
    });
  }

  // 抬头细分隔线
  lines.push({
    kind: 'divider',
    text: '',
    fontSizeMm: 0,
    bold: false,
    align: 'left',
    advanceMm: 1.5,
    divider: true,
  });

  // 2. 核心视觉区：补剂品名（最大加粗）+ 右侧形态黑框标（片剂 / 粉末 / 胶囊 / 液体）
  const productName = (label.productName ?? '').trim() || '补剂';
  const formLabel = (label.physicalFormLabel ?? '').trim();
  const hasUsageBox = Boolean((label.actualUsageText ?? '').trim());
  /** 超长品名（易折成 2 行）叠加需用框时启用紧凑行距，确保底部干燥剂安全警示不被裁切 */
  const compact = hasUsageBox && productName.length >= 10;

  lines.push({
    kind: formLabel ? 'titleRow' : 'text',
    text: productName,
    ...(formLabel ? { rightText: formLabel } : {}),
    fontSizeMm: productName.length >= 7 ? 3.0 : FONT_SIZE_MM.productName,
    bold: true,
    align: 'left',
    advanceMm: compact ? 3.9 : 4.3,
    maxLines: 2,
  });

  // 2.5 品牌行（2026-12-26 老板确认：预分装标签重点显示原料名称、品牌和形态，不印冗长规格）
  const resolvedBrand =
    (label.brand ?? '').trim() ||
    String(label.sourceProduct ?? '')
      .split(/\s*[·|\/]\s*/)[0]
      .trim();
  if (resolvedBrand) {
    lines.push({
      kind: 'text',
      text: `品牌：${resolvedBrand}`,
      fontSizeMm: FONT_SIZE_MM.source,
      bold: true,
      align: 'left',
      advanceMm: compact ? 2.6 : 2.9,
      maxLines: 1,
    });
  }

  // 3. 分装量反白高亮块 + 多套「第 X/Y 套」/ 单套「单套全量」（标签纸不展示已换款）
  const bagTotal = Math.max(1, Number(label.bagTotal || 1));
  const bagIndex = Math.max(1, Number(label.bagIndex || 1));
  const badgeRightText =
    bagTotal > 1 ? `第 ${bagIndex}/${bagTotal} 套` : '单套全量';
  lines.push({
    kind: 'badgeRow',
    text: `分装 ${label.amountText}`,
    rightText: badgeRightText,
    fontSizeMm: FONT_SIZE_MM.amountBadge,
    bold: true,
    align: 'left',
    advanceMm: compact ? 4.5 : 5.0,
    maxLines: 1,
  });

  // 3.5 单行精简用法框（「整袋加入」或「使用 X」，不再显示「每套使用」及余量长句）
  const actualUsageText = (label.actualUsageText ?? '').trim();
  if (actualUsageText) {
    lines.push({
      kind: 'usageBox',
      text: actualUsageText,
      fontSizeMm: FONT_SIZE_MM.usageTitle,
      bold: true,
      align: 'left',
      advanceMm: compact ? 1.1 : 1.4,
      maxLines: 1,
    });
  }

  // 虚线分隔核心区与效期/溯源区
  lines.push({
    kind: 'divider',
    text: '',
    fontSizeMm: 0,
    bold: false,
    align: 'left',
    advanceMm: compact ? 1.3 : 1.6,
    divider: true,
    dashed: true,
  });

  // 5. 效期与分装日期（有效期至加粗置顶）
  lines.push({
    kind: 'keyValue',
    text: '有效期至',
    rightText: label.expiryDate || '—',
    fontSizeMm: FONT_SIZE_MM.expiry,
    bold: true,
    align: 'left',
    advanceMm: compact ? 3.3 : 3.7,
    maxLines: 1,
  });

  lines.push({
    kind: 'keyValue',
    text: '分装日期',
    rightText: label.packedDate || '—',
    fontSizeMm: FONT_SIZE_MM.packedDate,
    bold: false,
    align: 'left',
    advanceMm: compact ? 2.8 : 3.2,
    maxLines: 1,
  });

  // 6. 储存条件（紧凑排布，不单独占标题行）
  const storage = (label.storageCondition ?? '').trim();
  if (storage) {
    lines.push({
      kind: 'text',
      text: `储存：${storage}`,
      fontSizeMm: FONT_SIZE_MM.info,
      bold: false,
      align: 'left',
      advanceMm: compact ? 2.5 : 2.9,
      maxLines: 2,
    });
  }

  // 7. 订单编号
  lines.push({
    kind: 'text',
    text: `订单：${orderNo}`,
    fontSizeMm: FONT_SIZE_MM.info,
    bold: false,
    align: 'left',
    advanceMm: compact ? 2.5 : 2.9,
    maxLines: 1,
  });

  // 8. 关联食谱与适配食材克重
  const recipeSpec = (label.recipeSpecText ?? '').trim();
  if (recipeSpec) {
    lines.push({
      kind: 'text',
      text: `适配：${recipeSpec}`,
      fontSizeMm: FONT_SIZE_MM.info,
      bold: false,
      align: 'left',
      advanceMm: compact ? 2.5 : 2.9,
      maxLines: 2,
    });
  }

  // 底部安全声明分隔线
  lines.push({
    kind: 'divider',
    text: '',
    fontSizeMm: 0,
    bold: false,
    align: 'left',
    advanceMm: compact ? 1.2 : 1.5,
    divider: true,
  });

  // 9. 安全与干燥剂提醒
  const disclaimer = (label.disclaimer ?? '').trim();
  if (disclaimer) {
    lines.push({
      kind: 'text',
      text: disclaimer,
      fontSizeMm: FONT_SIZE_MM.disclaimer,
      bold: false,
      align: 'left',
      advanceMm: compact ? 2.3 : 2.5,
      maxLines: 2,
    });
  }

  return lines;
}

const REGULAR_FONT_FAMILY = 'SupplementChinese';
const BOLD_FONT_FAMILY = 'SupplementChinese-Bold';
const DESCENT_RATIO = 0.25;
const WRAPPED_LINE_HEIGHT_RATIO = 1.22;

@Injectable()
export class SupplementLabelService {
  constructor() {
    const distFontsPath = path.join(__dirname, '../../assets/fonts');
    const srcFontsPath = path.join(__dirname, '../../src/assets/fonts');
    const fontsPath = fs.existsSync(distFontsPath)
      ? distFontsPath
      : srcFontsPath;

    const regularFontPath = path.join(
      fontsPath,
      'SourceHanSansSC-Regular.otf',
    );
    const boldFontPath = path.join(fontsPath, 'SourceHanSansSC-Bold.otf');

    if (!fs.existsSync(regularFontPath)) {
      throw new Error(`Font file not found: ${regularFontPath}`);
    }
    if (!fs.existsSync(boldFontPath)) {
      throw new Error(`Font file not found: ${boldFontPath}`);
    }

    registerFont(regularFontPath, { family: REGULAR_FONT_FAMILY });
    registerFont(boldFontPath, { family: BOLD_FONT_FAMILY });
  }

  /**
   * 把一张补剂标签渲染成 PNG base64（不含 data: 前缀），交给小程序端上传打印。
   */
  generateLabelImage(
    label: SupplementLabel,
    orderNo: string,
    brandName: string,
    receiverName = '',
  ): string {
    if (label.labelType === 'SET_COVER') {
      return this.generateSetCoverLabelImage(
        label,
        orderNo,
        brandName,
        receiverName,
      );
    }

    const width = mmToPx(SUPPLEMENT_LABEL_LAYOUT.canvas.widthMm);
    const height = mmToPx(SUPPLEMENT_LABEL_LAYOUT.canvas.heightMm);

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000000';

    const contentLeft = mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.leftMm);
    const contentRight =
      width - mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.rightMm);
    const contentWidth = contentRight - contentLeft;
    const safeBottomY =
      height - mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.bottomMm);

    const lines = buildSupplementLabelLines(label, orderNo, brandName);
    let baselineY = 0;

    lines.forEach((line) => {
      const advancePx = mmToPx(line.advanceMm);
      const firstBaselineY = baselineY + advancePx;

      if (line.divider || line.kind === 'divider') {
        if (firstBaselineY <= safeBottomY) {
          this.drawDividerLine(
            ctx,
            firstBaselineY,
            contentLeft,
            contentRight,
            Boolean(line.dashed),
          );
          baselineY = firstBaselineY;
        }
        return;
      }

      if (line.kind === 'header') {
        const fontPx = mmToPx(line.fontSizeMm);
        const descentPx = Math.ceil(fontPx * DESCENT_RATIO);
        if (firstBaselineY + descentPx > safeBottomY) return;
        ctx.fillStyle = '#000000';
        ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
        ctx.textAlign = 'left';
        ctx.fillText(line.text, contentLeft, firstBaselineY);

        if (line.rightText) {
          ctx.font = `${fontPx}px "${REGULAR_FONT_FAMILY}"`;
          ctx.textAlign = 'right';
          ctx.fillText(line.rightText, contentRight, firstBaselineY);
        }
        baselineY = firstBaselineY;
        return;
      }

      if (line.kind === 'titleRow') {
        const formTag = (line.rightText || '').trim();
        const formFontPx = mmToPx(2.0);
        const formPadX = mmToPx(1.2);
        const formHeight = mmToPx(3.6);
        let formBoxW = 0;
        if (formTag) {
          ctx.font = `bold ${formFontPx}px "${BOLD_FONT_FAMILY}"`;
          formBoxW = Math.ceil(ctx.measureText(formTag).width) + formPadX * 2;
        }

        const gapPx = formTag ? mmToPx(1.2) : 0;
        const maxTitleW = contentWidth - formBoxW - gapPx;
        let fontPx = mmToPx(line.fontSizeMm);
        const minFontPx = Math.max(12, Math.floor(fontPx * 0.65));
        ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
        let wrapped = this.wrapTextByWidth(ctx, line.text, maxTitleW);
        while (wrapped.length > (line.maxLines ?? 2) && fontPx > minFontPx) {
          fontPx -= 1;
          ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
          wrapped = this.wrapTextByWidth(ctx, line.text, maxTitleW);
        }
        const renderedLines = wrapped.slice(0, line.maxLines ?? 2);
        const lineHeightPx = Math.round(fontPx * WRAPPED_LINE_HEIGHT_RATIO);
        const descentPx = Math.ceil(fontPx * DESCENT_RATIO);
        const lastBaselineY =
          firstBaselineY + (renderedLines.length - 1) * lineHeightPx;
        if (lastBaselineY + descentPx > safeBottomY) return;

        ctx.fillStyle = '#000000';
        ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
        ctx.textAlign = 'left';
        renderedLines.forEach((seg, idx) => {
          ctx.fillText(seg, contentLeft, firstBaselineY + idx * lineHeightPx);
        });

        if (formTag) {
          const boxLeft = contentRight - formBoxW;
          const boxTop = firstBaselineY - formHeight + mmToPx(0.6);
          this.drawRoundedRect(
            ctx,
            boxLeft,
            boxTop,
            formBoxW,
            formHeight,
            mmToPx(0.5),
          );
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          ctx.fillStyle = '#000000';
          ctx.font = `bold ${formFontPx}px "${BOLD_FONT_FAMILY}"`;
          ctx.textAlign = 'center';
          const tagBaseline =
            boxTop + Math.round((formHeight + formFontPx * 0.72) / 2);
          ctx.fillText(formTag, boxLeft + formBoxW / 2, tagBaseline);
        }

        baselineY = lastBaselineY;
        return;
      }

      if (line.kind === 'badgeRow') {
        const badgeHeight = mmToPx(4.4);
        const badgeTop = firstBaselineY - badgeHeight + mmToPx(0.7);
        const badgeBottom = badgeTop + badgeHeight;
        if (badgeBottom > safeBottomY) return;

        let fontPx = mmToPx(line.fontSizeMm);
        ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
        const padX = mmToPx(1.5);
        const rightTag = (line.rightText || '').trim();
        const rightFontPx = mmToPx(FONT_SIZE_MM.bagTag);
        let rightBoxWidth = 0;
        if (rightTag) {
          ctx.font = `bold ${rightFontPx}px "${BOLD_FONT_FAMILY}"`;
          rightBoxWidth = Math.ceil(ctx.measureText(rightTag).width) + mmToPx(2.2);
        }

        const gapPx = rightTag ? mmToPx(1.2) : 0;
        const maxBadgeWidth = contentWidth - rightBoxWidth - gapPx;
        ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
        let textWidth = Math.ceil(ctx.measureText(line.text).width);
        const minFontPx = Math.max(12, Math.floor(fontPx * 0.65));
        while (textWidth + padX * 2 > maxBadgeWidth && fontPx > minFontPx) {
          fontPx -= 1;
          ctx.font = `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`;
          textWidth = Math.ceil(ctx.measureText(line.text).width);
        }

        const badgeWidth = Math.min(maxBadgeWidth, textWidth + padX * 2);
        // 黑底反白胶囊块（热敏打印机纯黑打印极清晰）
        this.drawRoundedRect(
          ctx,
          contentLeft,
          badgeTop,
          badgeWidth,
          badgeHeight,
          mmToPx(0.8),
        );
        ctx.fillStyle = '#000000';
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        const badgeTextBaseline =
          badgeTop + Math.round((badgeHeight + fontPx * 0.72) / 2);
        ctx.fillText(
          line.text,
          contentLeft + badgeWidth / 2,
          badgeTextBaseline,
        );

        // 右侧多袋框标（第 X/Y 袋）
        if (rightTag) {
          const tagHeight = mmToPx(3.6);
          const tagTop = badgeTop + Math.round((badgeHeight - tagHeight) / 2);
          const tagLeft = contentRight - rightBoxWidth;
          this.drawRoundedRect(
            ctx,
            tagLeft,
            tagTop,
            rightBoxWidth,
            tagHeight,
            mmToPx(0.6),
          );
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = '#000000';
          ctx.font = `bold ${rightFontPx}px "${BOLD_FONT_FAMILY}"`;
          ctx.textAlign = 'center';
          const tagTextBaseline =
            tagTop + Math.round((tagHeight + rightFontPx * 0.72) / 2);
          ctx.fillText(
            rightTag,
            tagLeft + rightBoxWidth / 2,
            tagTextBaseline,
          );
        }

        ctx.fillStyle = '#000000';
        baselineY = badgeBottom;
        return;
      }

      if (line.kind === 'usageBox') {
        const hasSub = Boolean((line.subText || '').trim());
        const boxHeight = mmToPx(hasSub ? 6.2 : 3.8);
        const boxTop = baselineY + mmToPx(line.advanceMm);
        const boxBottom = boxTop + boxHeight;
        if (boxBottom > safeBottomY) return;

        const padX = mmToPx(1.2);
        const innerMaxWidth = contentWidth - padX * 2;
        this.drawRoundedRect(
          ctx,
          contentLeft,
          boxTop,
          contentWidth,
          boxHeight,
          mmToPx(0.7),
        );
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = hasSub ? 1.5 : 1;
        ctx.stroke();

        // 主行：本批需用：1.5粒
        let titleFontPx = mmToPx(line.fontSizeMm);
        ctx.fillStyle = '#000000';
        ctx.font = `bold ${titleFontPx}px "${BOLD_FONT_FAMILY}"`;
        const minTitlePx = Math.max(10, Math.floor(titleFontPx * 0.68));
        while (
          ctx.measureText(line.text).width > innerMaxWidth &&
          titleFontPx > minTitlePx
        ) {
          titleFontPx -= 1;
          ctx.font = `bold ${titleFontPx}px "${BOLD_FONT_FAMILY}"`;
        }
        ctx.textAlign = 'left';
        const titleBaselineY = hasSub
          ? boxTop + mmToPx(2.6)
          : boxTop + Math.round((boxHeight + titleFontPx * 0.72) / 2);
        ctx.fillText(line.text, contentLeft + padX, titleBaselineY);

        // 副行：含0.5粒整装余量，请按需用添加
        if (hasSub && line.subText) {
          let subFontPx = mmToPx(FONT_SIZE_MM.usageHint);
          ctx.font = `${subFontPx}px "${REGULAR_FONT_FAMILY}"`;
          const minSubPx = Math.max(9, Math.floor(subFontPx * 0.68));
          while (
            ctx.measureText(line.subText).width > innerMaxWidth &&
            subFontPx > minSubPx
          ) {
            subFontPx -= 1;
            ctx.font = `${subFontPx}px "${REGULAR_FONT_FAMILY}"`;
          }
          const subBaselineY = boxTop + mmToPx(5.2);
          ctx.fillText(line.subText, contentLeft + padX, subBaselineY);
        }

        baselineY = boxBottom;
        return;
      }

      if (line.kind === 'keyValue') {
        const fontPx = mmToPx(line.fontSizeMm);
        const descentPx = Math.ceil(fontPx * DESCENT_RATIO);
        if (firstBaselineY + descentPx > safeBottomY) return;
        ctx.fillStyle = '#000000';
        ctx.font = line.bold
          ? `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`
          : `${fontPx}px "${REGULAR_FONT_FAMILY}"`;
        ctx.textAlign = 'left';
        ctx.fillText(line.text, contentLeft, firstBaselineY);

        if (line.rightText) {
          ctx.textAlign = 'right';
          ctx.fillText(line.rightText, contentRight, firstBaselineY);
        }
        baselineY = firstBaselineY;
        return;
      }

      // 普通/长文本（自动换行 + 超限缩字/省略号截断，严守安全区）
      let fontPx = mmToPx(line.fontSizeMm);
      ctx.fillStyle = '#000000';
      ctx.font = line.bold
        ? `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`
        : `${fontPx}px "${REGULAR_FONT_FAMILY}"`;
      ctx.textAlign = line.align === 'center' ? 'center' : 'left';
      const textX = line.align === 'center' ? width / 2 : contentLeft;

      let descentPx = Math.ceil(fontPx * DESCENT_RATIO);
      let wrappedAdvancePx = Math.max(
        fontPx + 2,
        Math.ceil(fontPx * WRAPPED_LINE_HEIGHT_RATIO),
      );
      let segments = this.wrapTextByWidth(ctx, line.text, contentWidth);
      const maxLineLimit = line.maxLines ?? 4;

      const fits = () =>
        segments.length <= maxLineLimit &&
        firstBaselineY +
          (segments.length - 1) * wrappedAdvancePx +
          descentPx <=
          safeBottomY;

      const minFontPx = Math.max(10, Math.floor(mmToPx(line.fontSizeMm) * 0.62));
      while (!fits() && fontPx > minFontPx) {
        fontPx = Math.max(minFontPx, Math.floor(fontPx * 0.9));
        ctx.font = line.bold
          ? `bold ${fontPx}px "${BOLD_FONT_FAMILY}"`
          : `${fontPx}px "${REGULAR_FONT_FAMILY}"`;
        descentPx = Math.ceil(fontPx * DESCENT_RATIO);
        wrappedAdvancePx = Math.max(
          fontPx + 2,
          Math.ceil(fontPx * WRAPPED_LINE_HEIGHT_RATIO),
        );
        segments = this.wrapTextByWidth(ctx, line.text, contentWidth);
      }

      if (!fits()) {
        const byHeight = Math.max(
          1,
          Math.floor(
            (safeBottomY - firstBaselineY - descentPx) /
              Math.max(1, wrappedAdvancePx),
          ) + 1,
        );
        const maxSegments = Math.min(maxLineLimit, byHeight);
        if (segments.length > maxSegments) {
          segments = segments.slice(0, maxSegments);
          const last = segments[segments.length - 1];
          segments[segments.length - 1] =
            last.length > 1 ? `${last.slice(0, -1)}…` : '…';
        }
      }

      segments.forEach((segment, index) => {
        const segmentBaselineY = firstBaselineY + index * wrappedAdvancePx;
        if (segmentBaselineY + descentPx > safeBottomY) return;
        ctx.fillText(segment, textX, segmentBaselineY);
        baselineY = segmentBaselineY;
      });
    });

    const buffer = canvas.toBuffer('image/png');
    return buffer.toString('base64');
  }

  /**
   * 渲染多套订单的外层自封袋「套装封面贴」（40×60mm 竖版，严守底部 4mm 安全区）。
   */
  private generateSetCoverLabelImage(
    label: SupplementLabel,
    orderNo: string,
    brandName: string,
    receiverName = '',
  ): string {
    const width = mmToPx(SUPPLEMENT_LABEL_LAYOUT.canvas.widthMm);
    const height = mmToPx(SUPPLEMENT_LABEL_LAYOUT.canvas.heightMm);

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000000';

    const contentLeft = mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.leftMm);
    const contentRight =
      width - mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.rightMm);
    const contentWidth = contentRight - contentLeft;
    const safeBottomY =
      height - mmToPx(SUPPLEMENT_LABEL_LAYOUT.margin.bottomMm);

    // 1. 抬头：品牌（左加粗）+ 外袋套装封面（右加粗）
    const headerFontPx = mmToPx(FONT_SIZE_MM.header);
    const headerBaselineY = mmToPx(3.8);
    const brand = (brandName || '').trim();
    ctx.font = `bold ${headerFontPx}px "${BOLD_FONT_FAMILY}"`;
    if (brand) {
      ctx.textAlign = 'left';
      ctx.fillText(brand, contentLeft, headerBaselineY);
      ctx.textAlign = 'right';
      ctx.fillText('外袋套装封面', contentRight, headerBaselineY);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText('外袋套装封面', width / 2, headerBaselineY);
    }
    this.drawDividerLine(ctx, mmToPx(5.3), contentLeft, contentRight, false);

    // 2. 黑底反白大号套次块
    const setIndex = Math.max(1, Number(label.setIndex || label.bagIndex || 1));
    const setTotal = Math.max(1, Number(label.setTotal || label.bagTotal || 1));
    const heroTop = mmToPx(7.0);
    const heroHeight = mmToPx(10.0);
    this.drawRoundedRect(
      ctx,
      contentLeft,
      heroTop,
      contentWidth,
      heroHeight,
      mmToPx(1.0),
    );
    ctx.fillStyle = '#000000';
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    const heroTitlePx = mmToPx(3.5);
    ctx.font = `bold ${heroTitlePx}px "${BOLD_FONT_FAMILY}"`;
    ctx.textAlign = 'center';
    ctx.fillText(
      setTotal > 1 ? `第 ${setIndex} / ${setTotal} 套` : '单套全量',
      width / 2,
      heroTop + mmToPx(5.2),
    );

    const heroSubPx = mmToPx(1.75);
    ctx.font = `${heroSubPx}px "${REGULAR_FONT_FAMILY}"`;
    ctx.fillText(
      '每次做饭拆用本套全部小袋',
      width / 2,
      heroTop + mmToPx(8.5),
    );

    ctx.fillStyle = '#000000';
    let cursorY = heroTop + heroHeight;

    // 3. 食谱名
    const recipeName = (label.recipeName || '').trim();
    if (recipeName) {
      let recipeFontPx = mmToPx(2.35);
      ctx.font = `bold ${recipeFontPx}px "${BOLD_FONT_FAMILY}"`;
      ctx.textAlign = 'left';
      while (
        ctx.measureText(recipeName).width > contentWidth &&
        recipeFontPx > mmToPx(1.8)
      ) {
        recipeFontPx -= 1;
        ctx.font = `bold ${recipeFontPx}px "${BOLD_FONT_FAMILY}"`;
      }
      const recipeText = this.wrapTextByWidth(ctx, recipeName, contentWidth)[0];
      cursorY += mmToPx(3.7);
      ctx.fillText(recipeText, contentLeft, cursorY);
    }

    // 4. 适配食材克重框
    const totalWeightG = Number(label.totalWeightG || 0);
    if (Number.isFinite(totalWeightG) && totalWeightG > 0) {
      const boxTop = cursorY + mmToPx(1.6);
      const boxHeight = mmToPx(4.8);
      this.drawRoundedRect(
        ctx,
        contentLeft,
        boxTop,
        contentWidth,
        boxHeight,
        mmToPx(0.7),
      );
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const jin = (totalWeightG / 500).toFixed(1);
      const weightLine = `本套适配食材：${Math.round(totalWeightG)}g（约 ${jin} 斤）`;
      let weightFontPx = mmToPx(2.0);
      const padX = mmToPx(1.2);
      ctx.font = `bold ${weightFontPx}px "${BOLD_FONT_FAMILY}"`;
      while (
        ctx.measureText(weightLine).width > contentWidth - padX * 2 &&
        weightFontPx > 10
      ) {
        weightFontPx -= 1;
        ctx.font = `bold ${weightFontPx}px "${BOLD_FONT_FAMILY}"`;
      }
      ctx.textAlign = 'left';
      ctx.fillText(
        weightLine,
        contentLeft + padX,
        boxTop + Math.round((boxHeight + weightFontPx * 0.72) / 2),
      );
      cursorY = boxTop + boxHeight;
    }

    // 底部预留：分隔线 + 订单/收件人（严格在 4mm 安全区内）
    const footerBaselineY = safeBottomY - mmToPx(0.6);
    const footerLineY = footerBaselineY - mmToPx(3.2);
    this.drawDividerLine(ctx, footerLineY, contentLeft, contentRight, false);

    const footerFontPx = mmToPx(1.75);
    const orderNoText = (orderNo || '').trim();
    ctx.font = `${footerFontPx}px "${REGULAR_FONT_FAMILY}"`;
    ctx.textAlign = 'left';
    ctx.fillText(orderNoText, contentLeft, footerBaselineY);
    const receiverTrimmed = (receiverName || '').trim();
    if (receiverTrimmed) {
      const orderNoWidth = orderNoText ? ctx.measureText(orderNoText).width : 0;
      const minGap = orderNoText ? mmToPx(1.5) : 0;
      const maxReceiverWidth = Math.max(0, contentWidth - orderNoWidth - minGap);
      if (maxReceiverWidth >= footerFontPx) {
        ctx.font = `bold ${footerFontPx}px "${BOLD_FONT_FAMILY}"`;
        let baseReceiver = receiverTrimmed;
        let displayReceiver = baseReceiver;
        while (
          ctx.measureText(displayReceiver).width > maxReceiverWidth &&
          baseReceiver.length > 1
        ) {
          baseReceiver = baseReceiver.slice(0, -1);
          displayReceiver = `${baseReceiver}…`;
        }
        ctx.textAlign = 'right';
        ctx.fillText(displayReceiver, contentRight, footerBaselineY);
      }
    }

    // 5. 内含补剂双列清单（2026-12-24 老板确认去掉勾选框）
    const items = label.coverItems || [];
    if (items.length > 0) {
      cursorY += mmToPx(3.3);
      ctx.font = `bold ${mmToPx(1.9)}px "${BOLD_FONT_FAMILY}"`;
      ctx.textAlign = 'left';
      ctx.fillText(
        `内含 ${items.length} 袋补剂：`,
        contentLeft,
        cursorY,
      );

      const listTop = cursorY + mmToPx(1.5);
      const listBottom = footerLineY - mmToPx(1.4);
      const availH = Math.max(mmToPx(4), listBottom - listTop);
      const colGap = mmToPx(1.5);
      const colWidth = (contentWidth - colGap) / 2;
      const rows = Math.ceil(items.length / 2);
      const rowStep = Math.min(mmToPx(3.2), Math.max(mmToPx(2.15), Math.floor(availH / Math.max(1, rows))));
      const itemFontPx = Math.max(
        10,
        Math.min(mmToPx(1.75), Math.floor(rowStep * 0.72)),
      );
      const maxVisibleRows = Math.max(1, Math.floor(availH / rowStep));
      const maxVisibleItems = maxVisibleRows * 2;

      ctx.font = `${itemFontPx}px "${REGULAR_FONT_FAMILY}"`;
      ctx.textAlign = 'left';

      items.slice(0, maxVisibleItems).forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = contentLeft + col * (colWidth + colGap);
        const y = listTop + row * rowStep + itemFontPx;
        if (y + Math.ceil(itemFontPx * DESCENT_RATIO) > listBottom) return;

        let text = `${item.name} ${item.amountText}`;
        if (idx === maxVisibleItems - 1 && items.length > maxVisibleItems) {
          text = `等共 ${items.length} 袋`;
        }
        while (ctx.measureText(text).width > colWidth && text.length > 2) {
          text = `${text.slice(0, -2)}…`;
        }
        ctx.fillText(text, x, y);
      });
    }

    const buffer = canvas.toBuffer('image/png');
    return buffer.toString('base64');
  }

  private drawRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  private drawDividerLine(
    ctx: CanvasRenderingContext2D,
    y: number,
    left: number,
    right: number,
    dashed = false,
  ): void {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    if (dashed) {
      ctx.setLineDash([4, 3]);
    }
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 词元感知 + 避头点换行（2026-12-20 审核优化）：
   *   1. 英文词/数字+单位（如 2100g、Optimized、150g）作为一个整体不拆断（单 token 超宽时才按字符折）；
   *   2. 避头标点（，。；：、)）,.;:·）绝不落在新行行首，避免出现「；内含干燥剂」或「，340g/罐」的孤立符号。
   */
  private wrapTextByWidth(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
  ): string[] {
    const NO_LINE_START = new Set([
      '，', '。', '；', '：', '、', '）', '】', '》', '！', '？',
      ',', '.', ';', ':', ')', ']', '!', '?', '·',
    ]);
    // 切分成原子词元：连续 ASCII 字母/数字/小数点/斜杠归为一体，其余逐字符
    const rawTokens = text.match(/[A-Za-z0-9]+(?:[./-][A-Za-z0-9]+)*|./g) ?? [];
    // 将行首禁忌标点附着到前一个词元，防止其独立落到下一行开头
    const tokens: string[] = [];
    for (const tok of rawTokens) {
      if (NO_LINE_START.has(tok) && tokens.length > 0) {
        tokens[tokens.length - 1] += tok;
      } else {
        tokens.push(tok);
      }
    }

    const lines: string[] = [];
    let currentLine = '';

    for (const token of tokens) {
      const candidate = currentLine + token;
      if (!currentLine) {
        if (ctx.measureText(token).width <= maxWidth) {
          currentLine = token;
        } else {
          // 单个超长词元才降级逐字符折行
          for (const ch of Array.from(token)) {
            if (currentLine && ctx.measureText(currentLine + ch).width > maxWidth) {
              lines.push(currentLine);
              currentLine = ch;
            } else {
              currentLine += ch;
            }
          }
        }
        continue;
      }

      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else {
        lines.push(currentLine.trimEnd());
        const trimmedTok = token.trimStart();
        if (ctx.measureText(trimmedTok).width <= maxWidth) {
          currentLine = trimmedTok;
        } else {
          currentLine = '';
          for (const ch of Array.from(trimmedTok)) {
            if (currentLine && ctx.measureText(currentLine + ch).width > maxWidth) {
              lines.push(currentLine);
              currentLine = ch;
            } else {
              currentLine += ch;
            }
          }
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine.trimEnd());
    }

    return lines.length > 0 ? lines : [''];
  }
}
