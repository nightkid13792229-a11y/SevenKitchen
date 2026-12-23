import { Injectable } from '@nestjs/common';
import { CanvasRenderingContext2D, createCanvas, registerFont } from 'canvas';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 盘点/库房原料找货标签（40×60mm 竖版，精臣 B3S 203dpi）图片渲染。
 *
 * 2026-12-20 老板确认版式 A1（2026-12-23 增补补剂品牌栏）：
 * - 补剂（SUPPLEMENT）：白底超大中文名 + 黑底反白类型胶囊（片剂/粉末/胶囊/液体） + 粗分隔线 + 品牌（有则印，留空自动隐藏） + 规格 + 虚线 + 到期日（机打或留空手写横线）
 * - 食材（FOOD）：仅显示超大居中加粗原料名称，远距离一眼看清
 * - 底部严守 4.5mm 热敏防切边安全区
 */

const DPI = 203;
const MM_TO_PX = DPI / 25.4; // 1mm ≈ 8px

function mmToPx(mm: number): number {
  return Math.round(mm * MM_TO_PX);
}

export const INGREDIENT_LABEL_LAYOUT = {
  widthMm: 40,
  heightMm: 60,
  marginLeftMm: 2.5,
  marginRightMm: 2.5,
  marginTopMm: 3.5,
  safeBottomMm: 4.5,
} as const;

export type IngredientLabelPhysicalForm =
  | 'POWDER'
  | 'TABLET'
  | 'CAPSULE'
  | 'LIQUID';

export interface IngredientLabelInput {
  ingredientName: string;
  ingredientType: 'SUPPLEMENT' | 'FOOD';
  brand?: string | null;
  physicalForm?: IngredientLabelPhysicalForm | null;
  specText?: string | null;
  expiryDate?: string | null;
}

const PHYSICAL_FORM_LABELS: Record<IngredientLabelPhysicalForm, string> = {
  POWDER: '粉末',
  TABLET: '片剂',
  CAPSULE: '胶囊',
  LIQUID: '液体',
};

export function formatPhysicalFormLabel(
  form?: IngredientLabelPhysicalForm | null,
): string | null {
  if (!form) return null;
  return PHYSICAL_FORM_LABELS[form] ?? null;
}

const REGULAR_FONT_FAMILY = 'IngredientLabelChinese';
const BOLD_FONT_FAMILY = 'IngredientLabelChinese-Bold';

@Injectable()
export class IngredientLabelService {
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
   * 渲染 40×60mm 竖版原料标签为 PNG base64（不含 data: 前缀）。
   */
  generateLabelImage(input: IngredientLabelInput): string {
    const width = mmToPx(INGREDIENT_LABEL_LAYOUT.widthMm); // 320
    const height = mmToPx(INGREDIENT_LABEL_LAYOUT.heightMm); // 480
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (input.ingredientType === 'FOOD') {
      this.drawFoodLabel(ctx, width, height, input.ingredientName);
    } else {
      this.drawSupplementLabel(ctx, width, height, input);
    }

    return canvas.toBuffer('image/png').toString('base64');
  }

  /**
   * 食材标签：40×60mm 竖版正中超大加粗原料名称。
   */
  private drawFoodLabel(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    rawName: string,
  ): void {
    const name = (rawName || '').trim() || '食材';
    const marginX = mmToPx(INGREDIENT_LABEL_LAYOUT.marginLeftMm);
    const maxWidth = width - marginX * 2;
    const usableTop = mmToPx(3);
    const usableBottom = height - mmToPx(INGREDIENT_LABEL_LAYOUT.safeBottomMm);
    const usableHeight = usableBottom - usableTop;

    const candidateSizes = [68, 58, 50, 42, 34, 28];
    let chosenSize = 28;
    let chosenLines = [name];

    for (const size of candidateSizes) {
      ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
      const wrapped = this.wrapTextByWidth(ctx, name, maxWidth);
      const lineHeight = Math.round(size * 1.24);
      const totalHeight = wrapped.length * lineHeight;
      if (wrapped.length <= 3 && totalHeight <= usableHeight - 24) {
        chosenSize = size;
        chosenLines = wrapped;
        break;
      }
    }

    ctx.fillStyle = '#000000';
    ctx.font = `bold ${chosenSize}px "${BOLD_FONT_FAMILY}"`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lineHeight = Math.round(chosenSize * 1.24);
    const blockHeight = chosenLines.length * lineHeight;
    const centerY = usableTop + usableHeight / 2;
    const firstCenterY = centerY - blockHeight / 2 + lineHeight / 2;

    chosenLines.forEach((line, idx) => {
      ctx.fillText(line, width / 2, firstCenterY + idx * lineHeight);
    });
  }

  /**
   * 补剂标签（版式 A1）：原料名称 + 类型黑胶囊 + 粗线 + 品牌（可选） + 规格 + 虚线 + 到期日。
   */
  private drawSupplementLabel(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    input: IngredientLabelInput,
  ): void {
    const marginLeft = mmToPx(INGREDIENT_LABEL_LAYOUT.marginLeftMm); // 20
    const marginRight = mmToPx(INGREDIENT_LABEL_LAYOUT.marginRightMm); // 20
    const maxWidth = width - marginLeft - marginRight; // 280
    const safeBottomY = height - mmToPx(INGREDIENT_LABEL_LAYOUT.safeBottomMm); // 444

    const name = (input.ingredientName || '').trim() || '补剂';
    const brand = (input.brand || '').trim();
    const formLabel = formatPhysicalFormLabel(input.physicalForm);
    const specText = (input.specText || '').trim() || '—';
    const expiryDate = (input.expiryDate || '').trim();

    // ── 1. 顶部：超大原料名称 ──
    const nameCandidates =
      name.length <= 3 ? [52, 44, 36] : name.length <= 5 ? [44, 38, 32] : [36, 30, 26];
    let nameSize = nameCandidates[nameCandidates.length - 1];
    let nameLines = [name];

    for (const size of nameCandidates) {
      ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
      const wrapped = this.wrapTextByWidth(ctx, name, maxWidth);
      if (wrapped.length <= 2) {
        nameSize = size;
        nameLines = wrapped;
        break;
      }
    }
    if (nameLines.length > 2) {
      nameLines = nameLines.slice(0, 2);
      const last = nameLines[1];
      nameLines[1] = last.length > 1 ? `${last.slice(0, -1)}…` : '…';
    }

    ctx.fillStyle = '#000000';
    ctx.font = `bold ${nameSize}px "${BOLD_FONT_FAMILY}"`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    let cursorY = mmToPx(INGREDIENT_LABEL_LAYOUT.marginTopMm); // 28
    const nameLineHeight = Math.round(nameSize * 1.18);
    nameLines.forEach((segment, idx) => {
      ctx.fillText(segment, marginLeft, cursorY + idx * nameLineHeight);
    });
    cursorY += nameLines.length * nameLineHeight + 12;

    // ── 2. 类型黑底反白胶囊（片剂 / 粉末 / 胶囊 / 液体）──
    if (formLabel) {
      const badgeFontSize = 19;
      ctx.font = `bold ${badgeFontSize}px "${BOLD_FONT_FAMILY}"`;
      const textWidth = ctx.measureText(formLabel).width;
      const padX = 14;
      const padY = 6;
      const badgeW = Math.ceil(textWidth + padX * 2);
      const badgeH = badgeFontSize + padY * 2;

      ctx.fillStyle = '#000000';
      this.drawRoundedRect(ctx, marginLeft, cursorY, badgeW, badgeH, 7);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formLabel, marginLeft + padX, cursorY + badgeH / 2 + 1);
      cursorY += badgeH + 18;
    } else {
      cursorY += 8;
    }

    // ── 3. 粗黑分隔线 ──
    this.drawLine(ctx, cursorY, marginLeft, width - marginRight, 2.5, false);
    cursorY += 16;

    // ── 底部固定区规划（到期日始终对齐在底部安全区上方）──
    const expiryAreaHeight = 78; // 标题 + 日期/手写线
    const dashedLineY = safeBottomY - expiryAreaHeight - 14;

    // ── 4. 中部：品牌（有则印，留空自动隐藏）+ 规格 ──
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (brand) {
      ctx.font = `bold 15px "${BOLD_FONT_FAMILY}"`;
      ctx.fillText('品牌', marginLeft, cursorY);
      cursorY += 22;

      let brandSize = 16;
      let brandLines = [brand];
      let matchedBrand = false;

      // 优先单行清晰展示，常见中英文品牌（如 NOW FOODS / Nordic Naturals）一行放得下
      for (const size of [22, 20, 18]) {
        ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
        const wrapped = this.wrapTextByWidth(ctx, brand, maxWidth);
        if (wrapped.length === 1) {
          brandSize = size;
          brandLines = wrapped;
          matchedBrand = true;
          break;
        }
      }
      // 较长品牌名回退到最多两行
      if (!matchedBrand) {
        for (const size of [20, 18, 16]) {
          ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
          const wrapped = this.wrapTextByWidth(ctx, brand, maxWidth);
          if (wrapped.length <= 2) {
            brandSize = size;
            brandLines = wrapped;
            matchedBrand = true;
            break;
          }
        }
      }
      if (!matchedBrand) {
        ctx.font = `bold ${brandSize}px "${BOLD_FONT_FAMILY}"`;
        brandLines = this.wrapTextByWidth(ctx, brand, maxWidth).slice(0, 2);
        const last = brandLines[brandLines.length - 1];
        brandLines[brandLines.length - 1] =
          last.length > 1 ? `${last.slice(0, -1)}…` : '…';
      }

      ctx.font = `bold ${brandSize}px "${BOLD_FONT_FAMILY}"`;
      const brandLineH = Math.round(brandSize * 1.25);
      brandLines.forEach((segment, idx) => {
        ctx.fillText(segment, marginLeft, cursorY + idx * brandLineH);
      });
      cursorY += brandLines.length * brandLineH + 14;
    }

    ctx.font = `bold 15px "${BOLD_FONT_FAMILY}"`;
    ctx.fillText('规格', marginLeft, cursorY);
    cursorY += brand ? 22 : 24;

    const specAvailableHeight = Math.max(36, dashedLineY - cursorY - 10);
    const specSizes = [22, 20, 18, 16];
    let specSize = 16;
    let specLines = [specText];

    for (const size of specSizes) {
      ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
      const wrapped = this.wrapTextByWidth(ctx, specText, maxWidth);
      const lineH = Math.round(size * 1.28);
      if (wrapped.length * lineH <= specAvailableHeight) {
        specSize = size;
        specLines = wrapped;
        break;
      }
    }

    ctx.font = `bold ${specSize}px "${BOLD_FONT_FAMILY}"`;
    const specLineH = Math.round(specSize * 1.28);
    const maxSpecLines = Math.max(1, Math.floor(specAvailableHeight / specLineH));
    if (specLines.length > maxSpecLines) {
      specLines = specLines.slice(0, maxSpecLines);
      const last = specLines[specLines.length - 1];
      specLines[specLines.length - 1] =
        last.length > 1 ? `${last.slice(0, -1)}…` : '…';
    }

    specLines.forEach((segment, idx) => {
      ctx.fillText(segment, marginLeft, cursorY + idx * specLineH);
    });

    // ── 5. 虚线分隔 ──
    this.drawLine(ctx, dashedLineY, marginLeft, width - marginRight, 1.5, true);

    // ── 6. 底部：到期日（机打或留空手写横线）──
    const expiryTitleY = dashedLineY + 14;
    ctx.fillStyle = '#000000';
    ctx.font = `bold 15px "${BOLD_FONT_FAMILY}"`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('到期日', marginLeft, expiryTitleY);

    if (expiryDate) {
      const expirySizes = [30, 26, 22];
      let chosenExpirySize = 22;
      for (const size of expirySizes) {
        ctx.font = `bold ${size}px "${BOLD_FONT_FAMILY}"`;
        if (ctx.measureText(expiryDate).width <= maxWidth) {
          chosenExpirySize = size;
          break;
        }
      }
      ctx.font = `bold ${chosenExpirySize}px "${BOLD_FONT_FAMILY}"`;
      ctx.fillText(expiryDate, marginLeft, expiryTitleY + 26);
    } else {
      // 留空手写横线：方便拿记号笔在瓶子上直接写效期
      const writeLineY = safeBottomY - 12;
      this.drawLine(ctx, writeLineY, marginLeft, width - marginRight, 2.5, false);
    }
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

  private drawLine(
    ctx: CanvasRenderingContext2D,
    y: number,
    left: number,
    right: number,
    lineWidth: number,
    dashed: boolean,
  ): void {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = lineWidth;
    if (dashed) {
      ctx.setLineDash([6, 4]);
    }
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.restore();
  }

  private wrapTextByWidth(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
  ): string[] {
    const NO_LINE_START = new Set([
      '，', '。', '；', '：', '、', '）', '】', '》', '！', '？',
      ',', '.', ';', ':', ')', ']', '!', '?', '·',
    ]);
    const rawTokens = text.match(/[A-Za-z0-9]+(?:[./-][A-Za-z0-9]+)*|./g) ?? [];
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
