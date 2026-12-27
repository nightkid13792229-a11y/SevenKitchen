/**
 * 制作单 PDF —— 黑白印刷极简大字版（2026-12-26 定稿 v5）
 *
 * 老板定稿规则：
 *   1. 纯黑白灰，不用底纹、不用反白（办公激光打印机不脏纸、不糊字），层级靠字号、字重与线宽。
 *   2. 纸面零手写、零勾选、零签字栏（所有操作在小程序完成，纸面专供远距扫读）。
 *   3. 顶部极简：左上只留食谱名（无版本号）+ 单单时显示狗狗名；右上整合「本锅分装·总净重」与「锅次」方框，绝不重复。
 *   4. 低温慢煮：仅当订单开启低温慢煮时，在顶部显示单行双线粗框（无说明小字）；合锅时对应狗狗行同步挂标。
 *   5. 备注只印人工写的「管理员备注」与「顾客备注」（系统日志已过滤）。
 *   6. 全页统一三列：原料（名称 / 品牌 / 形态）｜ 投用量（全页对齐同一竖列）｜ 处理 / 备料参考。
 *      三组：一、生料 / 二、熟料 / 三、油脂、调味与补剂；无小计、无秤具标注、无采购渠道与冗长规格。
 *   7. 换页自动重复精简页眉与表头，页脚逐页印「第 x 页 / 共 y 页」。
 */

import { Injectable } from '@nestjs/common';
const PDFDocument = require('pdfkit');
import * as path from 'path';
import type {
  PrintTaskDto,
  PrintTaskOrderItemDto,
} from '../../interfaces/dto/production/print-task.dto';
import { splitOrderRemarks } from '../../application/production/print-remark.util';
import {
  groupProductionSheetRows,
  type FormattedProductionSheetRow,
} from '../../application/production/production-sheet-format.util';

type PrintTaskData = PrintTaskDto;
type PackagePlanRow = NonNullable<PrintTaskOrderItemDto['packagePlan']>[number];

const BLACK = '#000000';
const DARK_GRAY = '#444444';
const MUTED_GRAY = '#666666';
const LINE_GRAY = '#cccccc';

@Injectable()
export class PdfGeneratorService {
  private static readonly PAGE_LEFT = 36;
  private static readonly PAGE_RIGHT = 559;
  private static readonly CONTENT_WIDTH = 523;
  private static readonly CONTENT_TOP = 28;
  /** 正文最低可画到哪；再往下就换页（页脚在 800） */
  private static readonly CONTENT_BOTTOM = 782;
  private static readonly FOOTER_Y = 800;

  // 全页统一三列宽度（总宽 523pt）：投用量始终严格对齐在同一竖列
  private static readonly COL_NAME_WIDTH = 250;
  private static readonly COL_AMOUNT_WIDTH = 108;
  private static readonly COL_METHOD_WIDTH = 165;
  private static readonly TABLE_HEADER_HEIGHT = 20;

  async generateProductionTaskPDF(data: PrintTaskData): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: 'A4',
          margins: { top: 28, bottom: 28, left: 36, right: 36 },
          bufferPages: true,
        });

        const fs = require('fs');
        const fontsPath = this.resolveFontsPath();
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

        doc.registerFont('CN', regularFontPath);
        doc.registerFont('CNB', boldFontPath);
        doc.font('CN');

        const chunks: Buffer[] = [];
        doc.on('data', (chunk: Buffer) => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        let y = this.drawFirstPageHeader(doc, data);
        this.drawIngredientsTable(doc, data, y);
        this.drawFooters(doc, data);

        doc.end();
      } catch (error) {
        reject(error);
      }
    });
  }

  private resolveFontsPath(): string {
    const fs = require('fs');
    const candidates = [
      path.join(__dirname, '../../../assets/fonts'),
      path.join(process.cwd(), 'assets/fonts'),
      path.join(process.cwd(), 'src/assets/fonts'),
    ];

    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (!found) {
      throw new Error(
        `Font directory not found, looked in: ${candidates.join(', ')}`,
      );
    }
    return found;
  }

  // ==================== 页眉与订单区 ====================

  private drawFirstPageHeader(doc: any, data: PrintTaskData): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;
    const top = PdfGeneratorService.CONTENT_TOP;

    const orders = Array.isArray(data.orderItems) ? data.orderItems : [];
    const isSingleOrder = orders.length === 1;
    const stockPlan =
      orders.length === 0 &&
      data.stockPortionPlan &&
      Number(data.stockPortionPlan.packageSpecG) > 0 &&
      Number(data.stockPortionPlan.packageCount) > 0
        ? data.stockPortionPlan
        : null;
    const totalNetWeight = this.computePotNetWeight(data);

    // 右侧两个方框：锅次框 + 分装/总净重框
    const potBoxW = 72;
    const specBoxW = 158;
    const boxGap = 8;
    const boxH = 38;
    const potBoxX = right - potBoxW;
    const specBoxX = potBoxX - boxGap - specBoxW;

    // 1. 左上：食谱名（无版本号）+ 单单时显示狗狗名（备货单显示试吃装备货）
    const titleMaxW = specBoxX - left - 12;
    const recipeTitle = (data.recipeName || '').trim() || '制作单';

    doc.font('CNB').fontSize(17.5).fillColor(BLACK);
    const titleHeight = doc.heightOfString(recipeTitle, {
      width: titleMaxW,
      lineGap: 1,
    });
    doc.text(recipeTitle, left, top, {
      width: titleMaxW,
      lineGap: 1,
    });

    let leftBottomY = top + titleHeight;
    if (isSingleOrder) {
      const dogName = (orders[0].dogName || '').trim() || '-';
      const dogY = leftBottomY + 3;
      doc.font('CN').fontSize(10.5).fillColor(BLACK);
      doc.text('狗狗：', left, dogY, { continued: true, lineBreak: false });
      doc.font('CNB').fontSize(11).fillColor(BLACK);
      doc.text(dogName, { width: titleMaxW - 36, lineBreak: false });
      leftBottomY = dogY + 14;
    } else if (data.isTastingPackTask || stockPlan) {
      const subY = leftBottomY + 3;
      doc.font('CNB').fontSize(10.5).fillColor(DARK_GRAY);
      doc.text('试吃装备货', left, subY, { width: titleMaxW, lineBreak: false });
      leftBottomY = subY + 14;
    }

    // 2. 右上左框：整合分装规格与总净重（无重复）
    const specLabel =
      isSingleOrder || stockPlan
        ? `本锅分装 · 总净重 ${this.formatThousands(totalNetWeight)}g`
        : '本锅总净重';
    const specValue = isSingleOrder
      ? this.getOrderPackagePlanSummary(orders[0]).summary
      : stockPlan
        ? `${stockPlan.packageSpecG}g×${stockPlan.packageCount}袋`
        : `${this.formatThousands(totalNetWeight)}g`;

    doc
      .rect(specBoxX, top, specBoxW, boxH)
      .strokeColor(BLACK)
      .lineWidth(1.2)
      .stroke();
    doc.font('CN').fontSize(7.8).fillColor(DARK_GRAY);
    doc.text(specLabel, specBoxX + 4, top + 5, {
      width: specBoxW - 8,
      align: 'center',
      lineBreak: false,
    });

    const specValueFontSize =
      specValue.length > 14 ? 9.5 : specValue.length > 10 ? 11.5 : 12.5;
    doc.font('CNB').fontSize(specValueFontSize).fillColor(BLACK);
    doc.text(specValue, specBoxX + 4, top + 17, {
      width: specBoxW - 8,
      align: 'center',
      lineBreak: false,
    });

    // 3. 右上右框：锅次
    doc
      .rect(potBoxX, top, potBoxW, boxH)
      .strokeColor(BLACK)
      .lineWidth(1.8)
      .stroke();
    doc.font('CN').fontSize(7.8).fillColor(DARK_GRAY);
    doc.text('锅次', potBoxX + 4, top + 5, {
      width: potBoxW - 8,
      align: 'center',
      lineBreak: false,
    });
    doc.font('CNB').fontSize(12.5).fillColor(BLACK);
    doc.text(
      `第${data.currentPotNumber}/${data.totalPots}锅`,
      potBoxX + 2,
      top + 17,
      { width: potBoxW - 4, align: 'center', lineBreak: false },
    );

    let y = Math.max(leftBottomY, top + boxH) + 6;

    // 4. 低温慢煮醒目双线框（仅含低温慢煮订单时显示，单行精简，无下方说明小字）
    const sousVideCount = orders.filter((o) => Boolean(o.requiresSousVide)).length;
    if (sousVideCount > 0) {
      y = this.drawSousVideBanner(doc, isSingleOrder, sousVideCount, y);
      y += 6;
    }

    // 5. 备注区（单单仅印备注；合锅按狗狗逐行显示分装 + 低温慢煮标 + 备注）
    if (isSingleOrder) {
      const remarks = this.resolveRemarks(orders[0]);
      if (remarks.adminRemark) {
        y = this.drawNote(doc, '管理员备注', remarks.adminRemark, y, false);
        y += 4;
      }
      if (remarks.customerNote) {
        y = this.drawNote(doc, '顾客备注', remarks.customerNote, y, true);
        y += 5;
      }
    } else if (orders.length > 1) {
      for (const order of orders) {
        const blockH = this.measureMultiOrderCardHeight(doc, order);
        if (y + blockH > PdfGeneratorService.CONTENT_BOTTOM) {
          doc.addPage();
          y = this.drawContinuationHeader(doc, data);
        }
        y = this.drawMultiOrderCard(doc, order, y);
        y += 5;
      }
    }

    // 顶部区与正文表之间的 1.6pt 粗分割线
    doc
      .moveTo(left, y)
      .lineTo(right, y)
      .strokeColor(BLACK)
      .lineWidth(1.6)
      .stroke();

    return y + 7;
  }

  private drawContinuationHeader(doc: any, data: PrintTaskData): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;
    const top = PdfGeneratorService.CONTENT_TOP;
    const potBoxW = 68;
    const potBoxH = 20;

    doc.font('CNB').fontSize(12).fillColor(BLACK);
    doc.text(`${(data.recipeName || '').trim()}（续页）`, left, top + 2, {
      width: PdfGeneratorService.CONTENT_WIDTH - potBoxW - 10,
      lineBreak: false,
    });

    doc
      .rect(right - potBoxW, top, potBoxW, potBoxH)
      .strokeColor(BLACK)
      .lineWidth(1.2)
      .stroke();
    doc.font('CNB').fontSize(9.5).fillColor(BLACK);
    doc.text(
      `第${data.currentPotNumber}/${data.totalPots}锅`,
      right - potBoxW,
      top + 4,
      { width: potBoxW, align: 'center', lineBreak: false },
    );

    const lineY = top + potBoxH + 6;
    doc
      .moveTo(left, lineY)
      .lineTo(right, lineY)
      .strokeColor(BLACK)
      .lineWidth(1.2)
      .stroke();

    return lineY + 8;
  }

  private drawSousVideBanner(
    doc: any,
    isSingleOrder: boolean,
    sousVideCount: number,
    y: number,
  ): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const width = PdfGeneratorService.CONTENT_WIDTH;
    const boxH = 24;

    // 外粗线 + 内细线双线框（无底纹无反白）
    doc
      .rect(left, y, width, boxH)
      .strokeColor(BLACK)
      .lineWidth(1.8)
      .stroke();
    doc
      .rect(left + 3, y + 3, width - 6, boxH - 6)
      .strokeColor(BLACK)
      .lineWidth(0.7)
      .stroke();

    const titleText = isSingleOrder
      ? '★ 本单需要【低温慢煮】'
      : `★ 本锅含 ${sousVideCount} 笔【低温慢煮】订单（见下方标注）`;

    doc.font('CNB').fontSize(11.5).fillColor(BLACK);
    doc.text(titleText, left + 12, y + 5, {
      width: width - 92,
      lineBreak: false,
    });

    // 右侧小框「顾客指定」（光学垂直居中微调）
    const tagW = 54;
    const tagH = 14;
    const tagX = left + width - tagW - 10;
    const tagY = y + 5;
    doc
      .rect(tagX, tagY, tagW, tagH)
      .strokeColor(BLACK)
      .lineWidth(0.9)
      .stroke();
    doc.font('CNB').fontSize(8.2).fillColor(BLACK);
    doc.text('顾客指定', tagX, tagY + 1, {
      width: tagW,
      align: 'center',
      lineBreak: false,
    });

    return y + boxH;
  }

  private measureMultiOrderCardHeight(
    doc: any,
    order: PrintTaskOrderItemDto,
  ): number {
    const padX = 8;
    const innerWidth = PdfGeneratorService.CONTENT_WIDTH - padX * 2;
    const remarks = this.resolveRemarks(order);
    let height = 22;
    if (remarks.adminRemark) {
      height +=
        this.measureNoteHeight(
          doc,
          '管理员备注',
          remarks.adminRemark,
          false,
          innerWidth,
        ) + 3;
    }
    if (remarks.customerNote) {
      height +=
        this.measureNoteHeight(
          doc,
          '顾客备注',
          remarks.customerNote,
          true,
          innerWidth,
        ) + 4;
    }
    return height + 6;
  }

  private drawMultiOrderCard(
    doc: any,
    order: PrintTaskOrderItemDto,
    startY: number,
  ): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const width = PdfGeneratorService.CONTENT_WIDTH;
    const padX = 8;
    const innerWidth = width - padX * 2;
    const totalHeight = this.measureMultiOrderCardHeight(doc, order);
    const { totalWeight, summary } = this.getOrderPackagePlanSummary(order);
    const remarks = this.resolveRemarks(order);

    doc
      .rect(left, startY, width, totalHeight)
      .strokeColor(MUTED_GRAY)
      .lineWidth(0.8)
      .stroke();

    let y = startY + 5;
    const dogName = (order.dogName || '').trim() || '-';

    doc.font('CN').fontSize(10).fillColor(BLACK);
    doc.text('狗狗：', left + padX, y, { continued: true, lineBreak: false });
    doc.font('CNB').fontSize(10.5).fillColor(BLACK);
    doc.text(dogName, { lineBreak: false });

    if (order.requiresSousVide) {
      doc.font('CN').fontSize(10);
      const prefixW = doc.widthOfString('狗狗：');
      doc.font('CNB').fontSize(10.5);
      const dogW = doc.widthOfString(dogName);
      const badgeX = left + padX + prefixW + dogW + 8;
      const badgeW = 62;
      const badgeH = 14;
      doc
        .rect(badgeX, y - 0.5, badgeW, badgeH)
        .strokeColor(BLACK)
        .lineWidth(1.2)
        .stroke();
      doc.font('CNB').fontSize(8.5).fillColor(BLACK);
      doc.text('★ 低温慢煮', badgeX, y + 0.4, {
        width: badgeW,
        align: 'center',
        lineBreak: false,
      });
    }

    doc.font('CNB').fontSize(10.5).fillColor(BLACK);
    doc.text(
      `${summary}（${this.formatThousands(totalWeight)}g）`,
      left + padX,
      y,
      { width: innerWidth, align: 'right', lineBreak: false },
    );

    y += 17;

    if (remarks.adminRemark) {
      y = this.drawNote(
        doc,
        '管理员备注',
        remarks.adminRemark,
        y,
        false,
        left + padX,
        innerWidth,
      );
      y += 3;
    }
    if (remarks.customerNote) {
      y = this.drawNote(
        doc,
        '顾客备注',
        remarks.customerNote,
        y,
        true,
        left + padX,
        innerWidth,
      );
    }

    return startY + totalHeight;
  }

  private resolveRemarks(order: PrintTaskOrderItemDto): {
    adminRemark: string;
    customerNote: string;
  } {
    return splitOrderRemarks(order.adminRemark, order.customerNote);
  }

  private measureNoteHeight(
    doc: any,
    label: string,
    text: string,
    boxed: boolean,
    containerWidth = PdfGeneratorService.CONTENT_WIDTH,
  ): number {
    const pad = boxed ? 5 : 0;
    const innerWidth = containerWidth - pad * 2;
    doc.font('CNB').fontSize(9.5);
    const labelWidth = doc.widthOfString(`${label}：`);
    doc.font('CN').fontSize(9.5);
    const textHeight = doc.heightOfString(text, {
      width: Math.max(80, innerWidth - labelWidth - 4),
      lineGap: 1.5,
    });
    return Math.max(15, textHeight + pad * 2 + 2);
  }

  private drawNote(
    doc: any,
    label: string,
    text: string,
    startY: number,
    boxed: boolean,
    startX = PdfGeneratorService.PAGE_LEFT,
    containerWidth = PdfGeneratorService.CONTENT_WIDTH,
  ): number {
    const pad = boxed ? 5 : 0;
    const innerWidth = containerWidth - pad * 2;
    const height = this.measureNoteHeight(
      doc,
      label,
      text,
      boxed,
      containerWidth,
    );

    if (boxed) {
      doc
        .rect(startX, startY, containerWidth, height)
        .strokeColor(BLACK)
        .lineWidth(1)
        .stroke();
    }

    doc.font('CNB').fontSize(9.5).fillColor(BLACK);
    const labelText = `${label}：`;
    const labelWidth = doc.widthOfString(labelText);
    doc.text(labelText, startX + pad, startY + pad + 1, { lineBreak: false });

    doc.font('CN').fontSize(9.5).fillColor(BLACK);
    doc.text(text, startX + pad + labelWidth + 2, startY + pad + 1, {
      width: Math.max(80, innerWidth - labelWidth - 4),
      lineGap: 1.5,
    });

    return startY + height;
  }

  // ==================== 全页统一三列原料表 ====================

  private drawIngredientsTable(
    doc: any,
    data: PrintTaskData,
    startY: number,
  ): void {
    const groups = groupProductionSheetRows(data.parsedIngredients || []);
    let y = this.drawTableHeader(doc, startY);

    groups.forEach((group, groupIndex) => {
      const groupTitle = `${group.title}（${group.rows.length} 项）`;
      const groupHeaderH = groupIndex === 0 ? 22 : 27;

      // 至少保证分组标题 + 第一行一起留在当前页，避免孤立标题落在页底
      const firstRowH =
        group.rows.length > 0 ? this.measureRowHeight(doc, group.rows[0]) : 24;
      if (y + groupHeaderH + firstRowH > PdfGeneratorService.CONTENT_BOTTOM) {
        doc.addPage();
        y = this.drawContinuationHeader(doc, data);
        y = this.drawTableHeader(doc, y);
      }

      y = this.drawGroupHeader(doc, groupTitle, y, groupIndex > 0);

      group.rows.forEach((row) => {
        const rowH = this.measureRowHeight(doc, row);
        if (y + rowH > PdfGeneratorService.CONTENT_BOTTOM) {
          doc.addPage();
          y = this.drawContinuationHeader(doc, data);
          y = this.drawTableHeader(doc, y);
          y = this.drawGroupHeader(doc, `${group.title}（续）`, y, false);
        }
        y = this.drawRow(doc, row, y, rowH);
      });
    });
  }

  private drawTableHeader(doc: any, y: number): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;
    const amountX = left + PdfGeneratorService.COL_NAME_WIDTH;
    const methodX = amountX + PdfGeneratorService.COL_AMOUNT_WIDTH;
    const height = PdfGeneratorService.TABLE_HEADER_HEIGHT;

    doc.font('CNB').fontSize(9.5).fillColor(BLACK);
    doc.text('原料（名称 / 品牌 / 浓度 / 形态）', left + 3, y + 4, {
      width: PdfGeneratorService.COL_NAME_WIDTH - 6,
      lineBreak: false,
    });
    doc.text('投用量', amountX + 4, y + 4, {
      width: PdfGeneratorService.COL_AMOUNT_WIDTH - 10,
      align: 'right',
      lineBreak: false,
    });
    doc.text('处理 / 备料参考', methodX + 8, y + 4, {
      width: PdfGeneratorService.COL_METHOD_WIDTH - 10,
      lineBreak: false,
    });

    doc
      .moveTo(left, y + height)
      .lineTo(right, y + height)
      .strokeColor(BLACK)
      .lineWidth(1.5)
      .stroke();

    return y + height;
  }

  private drawGroupHeader(
    doc: any,
    title: string,
    y: number,
    extraTopSpace: boolean,
  ): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;
    const topPad = extraTopSpace ? 7 : 3;
    const titleY = y + topPad;

    doc.font('CNB').fontSize(10.5).fillColor(BLACK);
    doc.text(title, left + 3, titleY, { lineBreak: false });

    const ruleY = titleY + 15.5;
    doc
      .moveTo(left, ruleY)
      .lineTo(right, ruleY)
      .strokeColor(BLACK)
      .lineWidth(1.2)
      .stroke();

    return ruleY;
  }

  private measureRowHeight(
    doc: any,
    row: FormattedProductionSheetRow,
  ): number {
    const methodWidth = PdfGeneratorService.COL_METHOD_WIDTH - 12;
    doc.font('CN').fontSize(9.5);
    const methodHeight = row.methodText
      ? doc.heightOfString(row.methodText, { width: methodWidth, lineGap: 0.5 })
      : 13;

    // 品牌与形态在单行内自动截断/紧贴，原料名只在极长时折行
    const nameMaxW = PdfGeneratorService.COL_NAME_WIDTH - 10;
    doc.font('CNB').fontSize(10.8);
    const nameHeight = doc.heightOfString(row.displayName, {
      width: nameMaxW,
      lineGap: 0.5,
    });

    const hasMetaSecondLine = Boolean(
      row.unitConcentration || row.autoSwitchedFromName,
    );
    const leftHeight = nameHeight + (hasMetaSecondLine ? 13 : 0);

    return Math.max(21.5, leftHeight + 5.5, methodHeight + 5.5);
  }

  private drawRow(
    doc: any,
    row: FormattedProductionSheetRow,
    y: number,
    height: number,
  ): number {
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;
    const amountX = left + PdfGeneratorService.COL_NAME_WIDTH;
    const methodX = amountX + PdfGeneratorService.COL_AMOUNT_WIDTH;

    // ── 列 1：原料名称 +（可选括号备注 / 品牌 + 形态框）──
    const textY = y + 3.5;
    let cursorX = left + 3;
    const maxNameRight = amountX - 6;

    doc.font('CNB').fontSize(10.8).fillColor(BLACK);
    const nameW = doc.widthOfString(row.displayName);
    if (cursorX + nameW <= maxNameRight) {
      doc.text(row.displayName, cursorX, textY, { lineBreak: false });
      cursorX += nameW;
    } else {
      doc.text(row.displayName, cursorX, textY, {
        width: maxNameRight - cursorX,
        lineGap: 1,
      });
      cursorX = maxNameRight;
    }

    if (row.noteSuffix && cursorX < maxNameRight - 20) {
      const noteText = ` (${row.noteSuffix})`;
      doc.font('CN').fontSize(9).fillColor(DARK_GRAY);
      doc.text(noteText, cursorX, textY + 1.5, { lineBreak: false });
      cursorX += doc.widthOfString(noteText);
    }

    if (row.brand && cursorX < maxNameRight - 24) {
      const brandGap = 6;
      const formReserve = row.formLabel ? 36 : 0;
      const availBrandW = maxNameRight - cursorX - brandGap - formReserve;
      if (availBrandW > 18) {
        doc.font('CN').fontSize(9.2).fillColor(DARK_GRAY);
        const brandW = doc.widthOfString(row.brand);
        const shownBrand =
          brandW <= availBrandW
            ? row.brand
            : this.truncateToWidth(doc, row.brand, availBrandW);
        doc.text(shownBrand, cursorX + brandGap, textY + 1.5, {
          lineBreak: false,
        });
        cursorX += brandGap + doc.widthOfString(shownBrand);
      }
    }

    if (row.formLabel && cursorX < maxNameRight - 20) {
      doc.font('CNB').fontSize(8.2).fillColor(BLACK);
      const pillTextW = doc.widthOfString(row.formLabel);
      const pillW = pillTextW + 8;
      const pillH = 14;
      const pillX = Math.min(cursorX + 6, maxNameRight - pillW);
      const pillY = textY + 0.3;
      doc
        .rect(pillX, pillY, pillW, pillH)
        .strokeColor(BLACK)
        .lineWidth(0.9)
        .stroke();
      doc.text(row.formLabel, pillX, pillY + 1, {
        width: pillW,
        align: 'center',
        lineBreak: false,
      });
    }

    // 补剂第二行：单位浓度 + 自动切换原配方提示（清晰大字，方便一秒找对瓶子）
    if (row.unitConcentration || row.autoSwitchedFromName) {
      const subParts: string[] = [];
      if (row.unitConcentration) {
        subParts.push(`浓度 ${row.unitConcentration}`);
      }
      if (row.autoSwitchedFromName) {
        subParts.push(`原：${row.autoSwitchedFromName}→已切`);
      }
      const subText = subParts.join(' · ');
      doc.font('CN').fontSize(8.5).fillColor(DARK_GRAY);
      doc.text(subText, left + 3, textY + 14.5, {
        width: PdfGeneratorService.COL_NAME_WIDTH - 10,
        lineBreak: false,
      });
    }

    // ── 列 2：投用量（右对齐，严格落在一竖列）──
    const amountRightEdge = methodX - 6;
    doc.font('CNB').fontSize(12).fillColor(BLACK);
    const amountW = doc.widthOfString(row.displayAmount);
    doc.text(row.displayAmount, amountRightEdge - amountW, y + 2.8, {
      lineBreak: false,
    });

    if (row.originalAmountHint) {
      const hintText = `(${row.originalAmountHint})`;
      doc.font('CN').fontSize(8).fillColor(MUTED_GRAY);
      const hintW = doc.widthOfString(hintText);
      const hintX = amountRightEdge - amountW - hintW - 4;
      if (hintX >= amountX + 2) {
        doc.text(hintText, hintX, y + 5.5, { lineBreak: false });
      }
    }

    // ── 列 3：处理 / 备料参考 ──
    if (row.methodText) {
      doc.font('CN').fontSize(9.5).fillColor(BLACK);
      doc.text(row.methodText, methodX + 8, y + 4, {
        width: PdfGeneratorService.COL_METHOD_WIDTH - 12,
        lineGap: 0.5,
      });
    }

    // 行底细灰分隔线（引导视线横向对齐，绝不跳行）
    doc
      .moveTo(left, y + height)
      .lineTo(right, y + height)
      .strokeColor(LINE_GRAY)
      .lineWidth(0.5)
      .stroke();

    return y + height;
  }

  private truncateToWidth(doc: any, text: string, maxWidth: number): string {
    let result = text;
    while (result.length > 1 && doc.widthOfString(`${result}…`) > maxWidth) {
      result = result.slice(0, -1);
    }
    return `${result}…`;
  }

  // ==================== 页脚 ====================

  private drawFooters(doc: any, data: PrintTaskData): void {
    const range = doc.bufferedPageRange();
    const printedAt = this.formatDateTime(new Date().toISOString());
    const totalFoodG = this.computeTotalFoodInputWeight(data);
    const left = PdfGeneratorService.PAGE_LEFT;
    const right = PdfGeneratorService.PAGE_RIGHT;

    for (let pageIndex = 0; pageIndex < range.count; pageIndex += 1) {
      doc.switchToPage(range.start + pageIndex);

      doc
        .moveTo(left, PdfGeneratorService.FOOTER_Y - 7)
        .lineTo(right, PdfGeneratorService.FOOTER_Y - 7)
        .strokeColor(BLACK)
        .lineWidth(1)
        .stroke();

      const pageText = `第 ${pageIndex + 1} 页 / 共 ${range.count} 页`;
      const leftText =
        totalFoodG > 0
          ? `食材总重（含生产损耗）：${this.formatThousands(totalFoodG)}g   ｜   ${pageText}`
          : pageText;

      doc.font('CN').fontSize(8.2).fillColor(DARK_GRAY);
      doc.text(leftText, left, PdfGeneratorService.FOOTER_Y, {
        width: 340,
        lineBreak: false,
      });
      doc.text(`打印于 ${printedAt}`, left, PdfGeneratorService.FOOTER_Y, {
        width: PdfGeneratorService.CONTENT_WIDTH,
        align: 'right',
        lineBreak: false,
      });
    }

    doc.switchToPage(range.start + range.count - 1);
  }

  // ==================== 数值辅助 ====================

  private computePotNetWeight(data: PrintTaskData): number {
    const orders = Array.isArray(data.orderItems) ? data.orderItems : [];
    const fromOrders = orders.reduce(
      (sum, order) => sum + this.getOrderPackagePlanSummary(order).totalWeight,
      0,
    );
    if (fromOrders > 0) return Math.round(fromOrders);
    if (
      data.stockPortionPlan &&
      Number(data.stockPortionPlan.packageSpecG) > 0 &&
      Number(data.stockPortionPlan.packageCount) > 0
    ) {
      return Math.round(
        Number(data.stockPortionPlan.packageSpecG) *
          Number(data.stockPortionPlan.packageCount),
      );
    }
    return Math.round(Number(data.totalProductionG || 0));
  }

  private computeTotalFoodInputWeight(data: PrintTaskData): number {
    const list = Array.isArray(data.parsedIngredients)
      ? data.parsedIngredients
      : [];
    const totalRow = list.find((item) => Boolean(item.isTotalWeight));
    if (totalRow) {
      const parsed = Number.parseFloat(String(totalRow.amount || ''));
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed);
      }
    }
    const sum = list
      .filter(
        (item) =>
          !item.isTotalWeight &&
          String(item.unit || '').trim().toLowerCase() === 'g' &&
          String(item.typeLabel || '').trim() !== '补剂' &&
          !String(item.typeClass || '').toLowerCase().includes('supplement'),
      )
      .reduce((acc, item) => {
        const val = Number.parseFloat(String(item.amount || ''));
        return Number.isFinite(val) && val > 0 ? acc + val : acc;
      }, 0);
    return Math.round(sum);
  }

  private formatThousands(value: number): string {
    if (!Number.isFinite(value)) return '0';
    return Math.round(value).toLocaleString('en-US');
  }

  private getOrderPackagePlanSummary(order: PrintTaskOrderItemDto): {
    totalWeight: number;
    summary: string;
  } {
    const hasPackagePlan =
      Array.isArray(order.packagePlan) && order.packagePlan.length > 0;

    if (hasPackagePlan) {
      const rows = order.packagePlan as PackagePlanRow[];
      return {
        totalWeight: this.getPackagePlanTotalWeight(rows),
        summary: this.formatPackagePlan(rows),
      };
    }

    return {
      totalWeight: Number(order.packageSpecG || 0) * Number(order.packageCount || 0),
      summary: `${order.packageSpecG}g×${order.packageCount}袋`,
    };
  }

  private formatPackagePlan(packagePlan: PackagePlanRow[]): string {
    return packagePlan
      .map((row) => `${row.packageSpecG}g×${row.packageCount}袋`)
      .join('，');
  }

  private getPackagePlanTotalWeight(packagePlan: PackagePlanRow[]): number {
    return packagePlan.reduce(
      (sum, row) => sum + Number(row.packageSpecG || 0) * Number(row.packageCount || 0),
      0,
    );
  }

  private formatDateTime(dateStr: string): string {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '-';
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
  }
}
