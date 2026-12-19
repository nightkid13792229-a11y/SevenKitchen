jest.mock('uuid', () => ({
  v4: () => '00000000-0000-4000-8000-000000000001',
}));

import { matchOrderLines } from '../purchase-order-match';
import { parseOrderDraft } from '../purchase-order-parse';
import { buildOrderImportSystemPrompt } from '../order-import-prompt';
import { PURCHASE_UNIT_SEED } from '../purchase-unit-catalog';
import { PurchasingService } from '../purchasing.service';
import { ReimbursementService } from '../reimbursement.service';
import {
  PurchaseItem,
  PurchaseList,
  PurchaseListKind,
  PurchaseListStatus,
} from '../../../domain/purchasing';
import type {
  ListItemCandidate,
  ParsedOrderLine,
} from '../purchase-order-import.types';

const channels = [
  { code: '盒马鲜生', label: '盒马鲜生', aliases: ['盒马', 'Freshippo'] },
];

describe('采购与报销流程专项修复（2026-12-20）', () => {
  describe('1. 订单识别匹配：单位一致与品种差异校验', () => {
    it('切片南瓜（截图按份、旧档案按块）应拦在草稿阶段，不标成已匹配', () => {
      const candidates: ListItemCandidate[] = [
        {
          purchaseItemId: 'pi-pumpkin',
          ingredientId: 'ing-pumpkin',
          ingredientName: '南瓜',
          skus: [
            {
              id: 'sku-pumpkin-piece',
              name: '切片南瓜',
              productModel: '500g',
              printedText: '500g/块',
              purchaseChannel: '盒马鲜生',
              purchaseToBaseRatio: 500,
              purchaseUnit: '块',
            },
          ],
        },
      ];
      const lines: ParsedOrderLine[] = [
        {
          rawName: '盒马日日鲜 切片南瓜 约500g',
          spec: '约500g/份',
          qty: 1,
          unit: '份',
          unitPrice: 1.39,
          lineTotal: 1.39,
        },
      ];

      const [matched] = matchOrderLines(lines, candidates, '盒马鲜生', channels);
      expect(matched.ingredientId).toBe('ing-pumpkin');
      expect(matched.procurementSkuId).toBeNull();
      expect(matched.needsNewSku).toBe(true);
      expect(matched.reason).toContain('块');
      expect(matched.reason).toContain('份');
    });

    it('西瓜红蜜薯 不应强行错配到同重量的 板栗红薯，应标记需新建商品', () => {
      const candidates: ListItemCandidate[] = [
        {
          purchaseItemId: 'pi-sp',
          ingredientId: 'ing-sp',
          ingredientName: '红薯',
          skus: [
            {
              id: 'sku-chestnut-sp',
              name: '盒宜 板栗红薯500g(宜煮)',
              productModel: '500g',
              printedText: '500g',
              purchaseChannel: '盒马鲜生',
              purchaseToBaseRatio: 500,
              purchaseUnit: '份',
            },
          ],
        },
      ];
      const lines: ParsedOrderLine[] = [
        {
          rawName: '西瓜红蜜薯 约500g',
          spec: '约500g/份',
          qty: 1,
          unit: '份',
          unitPrice: 4.99,
          lineTotal: 4.99,
        },
      ];

      const [matched] = matchOrderLines(
        lines,
        candidates,
        '盒马鲜生',
        channels,
        [],
        [{ lineIndex: 0, ingredientId: 'ing-sp' }],
      );
      expect(matched.ingredientId).toBe('ing-sp');
      expect(matched.procurementSkuId).toBeNull();
      expect(matched.needsNewSku).toBe(true);
      expect(matched.reason).toContain('品种不同');
    });

    it('名称、单位、规格都一致的常规商品（如鲜香菇/牛嫩肉）继续正常高置信度匹配', () => {
      const candidates: ListItemCandidate[] = [
        {
          purchaseItemId: 'pi-mush',
          ingredientId: 'ing-mush',
          ingredientName: '鲜香菇',
          skus: [
            {
              id: 'sku-mush',
              name: '鲜香菇',
              productModel: '150g',
              printedText: '鲜香菇150g/份',
              purchaseChannel: '盒马鲜生',
              purchaseToBaseRatio: 150,
              purchaseUnit: '份',
            },
          ],
        },
      ];
      const lines: ParsedOrderLine[] = [
        {
          rawName: '鲜香菇 约150g',
          spec: '150g',
          qty: 6,
          unit: '份',
          unitPrice: 2.39,
          lineTotal: 14.34,
        },
      ];

      const [matched] = matchOrderLines(lines, candidates, '盒马鲜生', channels);
      expect(matched.procurementSkuId).toBe('sku-mush');
      expect(matched.needsNewSku).toBe(false);
      expect(matched.confidence).toBe('HIGH');
    });
  });

  describe('2. 称重退差：提示词与解析器自动扣减行级退差', () => {
    it('提示词包含 weightRefund 字段说明', () => {
      const prompt = buildOrderImportSystemPrompt({
        channels,
        units: PURCHASE_UNIT_SEED,
      });
      expect(prompt).toContain('"weightRefund"');
      expect(prompt).toContain('补差退款');
    });

    it('解析器自动扣除每行 weightRefund 并汇总整单退差，同时保持原小计自检一致', () => {
      const draft = parseOrderDraft(
        {
          channel: '盒马鲜生',
          orderNo: '5127472011219019402',
          subtotal: 237.1,
          packagingFee: 1,
          paid: 238.1,
          items: [
            {
              name: '鲜香菇 约150g',
              spec: '150g',
              qty: 6,
              unit: '份',
              unitPrice: 2.39,
              lineTotal: 14.34,
              weightRefund: 1.85,
            },
            {
              name: '盒马日日鲜 生菜 约450g',
              spec: '450g/份',
              qty: 1,
              unit: '份',
              unitPrice: 4.99,
              lineTotal: 4.99,
              weightRefund: 0.15,
            },
            {
              name: '鲜 国产谷饲黄牛牛嫩肉 400g',
              spec: '400g/包',
              qty: 6,
              unit: '包',
              unitPrice: 33.9,
              lineTotal: 203.4,
            },
            { name: '西葫芦 约750g', qty: 1, unit: '份', unitPrice: 7.99, lineTotal: 7.99 },
            { name: '盒马日日鲜 切片南瓜 约500g', qty: 1, unit: '份', unitPrice: 1.39, lineTotal: 1.39 },
            { name: '西瓜红蜜薯 约500g', qty: 1, unit: '份', unitPrice: 4.99, lineTotal: 4.99 },
          ],
          weightAdjustment: { exists: true, amount: 2 },
          incomplete: false,
        },
        channels,
      );

      expect(draft.items[0].lineTotal).toBe(12.49);
      expect(draft.items[0].unitPrice).toBe(2.08);
      expect(draft.items[0].weightRefund).toBe(1.85);
      expect(draft.items[1].lineTotal).toBe(4.84);
      expect(draft.items[1].unitPrice).toBe(4.84);
      expect(draft.lineSum).toBe(235.1);
      expect(draft.weightAdjustment).toEqual({ exists: true, amount: 2 });
      expect(draft.amountsConsistent).toBe(true);
    });
  });

  describe('3. 采购清单：其余待采项一键标无需采购', () => {
    it('自动开始采购并批量标记所有未录记录且有缺口的原料', async () => {
      const itemBought = new PurchaseItem({
        id: 'item-1',
        purchaseListId: 'list-1',
        ingredientId: 'ing-1',
        ingredientName: '鲜香菇',
        type: 'FOOD',
        quantityNeeded: 0.789,
        purchaseShortageQuantity: 0.789,
        quantityUnit: 'kg',
        estimatedCost: 14,
      });
      const itemUnbought = new PurchaseItem({
        id: 'item-2',
        purchaseListId: 'list-1',
        ingredientId: 'ing-2',
        ingredientName: '鸭胸',
        type: 'FOOD',
        quantityNeeded: 1.9,
        purchaseShortageQuantity: 1.9,
        quantityUnit: 'kg',
        estimatedCost: 40,
      });
      const itemCovered = new PurchaseItem({
        id: 'item-3',
        purchaseListId: 'list-1',
        ingredientId: 'ing-3',
        ingredientName: '小米',
        type: 'FOOD',
        quantityNeeded: 0,
        purchaseShortageQuantity: 0,
        quantityUnit: 'kg',
        estimatedCost: 0,
      });
      const list = new PurchaseList({
        id: 'list-1',
        targetDate: new Date('2026-12-18'),
        kind: PurchaseListKind.ORDER_DEMAND,
        status: PurchaseListStatus.PENDING,
        totalEstimatedCost: 54,
        itemCount: 3,
        createdById: 'user-1',
        sourceOrderIds: ['ord-1'],
        items: [itemBought, itemUnbought, itemCovered],
      });

      const listRepo = {
        findById: jest.fn().mockResolvedValue(list),
        save: jest.fn().mockImplementation(async (l) => l),
      };
      const recordRepo = {
        findByPurchaseListId: jest
          .fn()
          .mockResolvedValue([{ id: 'rec-1', purchaseItemId: 'item-1' }]),
      };

      const service = new (PurchasingService as any)(
        {},
        {},
        {},
        {},
        {},
        {},
        listRepo,
        recordRepo,
        {},
        {},
      );

      const res = await service.batchMarkRemainingItemsNoPurchase(
        'list-1',
        { reason: '厨房实物库存充足' },
        'user-1',
      );

      expect(res.markedCount).toBe(1);
      expect(list.startedAt).toBeInstanceOf(Date);
      expect(itemBought.noPurchaseNeeded).toBe(false);
      expect(itemUnbought.noPurchaseNeeded).toBe(true);
      expect(itemUnbought.noPurchaseReason).toBe('厨房实物库存充足');
      expect(itemCovered.noPurchaseNeeded).toBe(false);
    });
  });

  describe('4. 报销单：称重退差金额净额核对', () => {
    it('凭证 ¥238.10 减 称重退差 ¥2.00 等于 报销 ¥236.10，差额为 0 且不报错', async () => {
      const completedList = new PurchaseList({
        id: 'list-dec18',
        targetDate: new Date('2026-12-18'),
        kind: PurchaseListKind.ORDER_DEMAND,
        status: PurchaseListStatus.COMPLETED,
        totalEstimatedCost: 235.1,
        totalActualCost: 235.1,
        itemCount: 1,
        createdById: 'user-1',
        sourceOrderIds: ['ord-1'],
        items: [
          new PurchaseItem({
            id: 'item-dec18-1',
            purchaseListId: 'list-dec18',
            ingredientId: 'ing-1',
            ingredientName: '牛霖',
            type: 'FOOD',
            quantityNeeded: 2.245,
            purchaseShortageQuantity: 2.245,
            quantityUnit: 'kg',
            estimatedCost: 235.1,
          }),
        ],
      });

      const reimbursementRepository = {
        findClaimNumbersByPrefix: jest.fn().mockResolvedValue([]),
        save: jest.fn().mockImplementation(async (r) => r),
      };
      const purchaseListRepository = {
        findById: jest.fn().mockResolvedValue(completedList),
      };
      const txMock = {
        user: { findUnique: jest.fn().mockResolvedValue({ nickname: '老板' }) },
        reimbursementReviewEvent: { create: jest.fn().mockResolvedValue({}) },
      };
      const prisma = {
        ...txMock,
        $transaction: jest.fn(async (cb: any) => cb(txMock)),
      };

      const service = new (ReimbursementService as any)(
        reimbursementRepository,
        purchaseListRepository,
        {},
        {
          syncPendingChangesForReimbursement: jest.fn().mockResolvedValue([]),
          autoApproveEligibleChangesForReimbursement: jest.fn().mockResolvedValue([]),
        },
        {
          getAllowedReceiptKeys: jest.fn().mockResolvedValue(new Set(['k1'])),
        },
        prisma,
      );

      const saved = await service.submitReimbursement(
        {
          purchaseListIds: ['list-dec18'],
          receiptUrls: ['https://example.com/refund.jpg'],
          receiptKeys: ['k1'],
          platformShippingFee: 0,
          platformPackagingFee: 1,
          totalActualCost: 236.1,
          voucherAmount: 238.1,
          weightRefundAmount: 2.0,
        },
        'user-1',
      );

      expect(saved.voucherAmount).toBe(238.1);
      expect(saved.weightRefundAmount).toBe(2);
      expect(saved.differenceAmount).toBe(0);

      await expect(
        service.submitReimbursement(
          {
            purchaseListIds: ['list-dec18'],
            receiptUrls: ['https://example.com/refund.jpg'],
            receiptKeys: ['k1'],
            platformShippingFee: 0,
            platformPackagingFee: 1,
            totalActualCost: 236.1,
            voucherAmount: 238.1,
            weightRefundAmount: 3.0,
          },
          'user-1',
        ),
      ).rejects.toThrow('不能超过扣除退差后的凭证净额');
    });
  });
});
