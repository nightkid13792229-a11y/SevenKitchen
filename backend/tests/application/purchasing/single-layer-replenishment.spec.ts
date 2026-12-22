import { PurchaseOrderImportService } from '../../../src/application/purchasing/purchase-order-import.service';
import { resolveSingleLayerLineUnitAndRatio } from '../../../src/domain/purchasing/purchase-unit-guard';

describe('单层原料（补剂/包材）补货换算与确认', () => {
  describe('resolveSingleLayerLineUnitAndRatio', () => {
    it('按档案采购单位（罐/瓶/组/份）乘以 purchaseToBaseRatio', () => {
      expect(
        resolveSingleLayerLineUnitAndRatio({
          lineName: '碳酸钙粉',
          lineUnit: '罐',
          purchaseUnit: '罐',
          purchaseToBaseRatio: 340,
          baseUnit: 'G',
          displayUnit: 'g',
        }),
      ).toEqual({ ok: true, unit: '罐', ratio: 340 });

      expect(
        resolveSingleLayerLineUnitAndRatio({
          lineName: 'NOW 液体维生素E',
          lineUnit: '瓶',
          purchaseUnit: '瓶',
          purchaseToBaseRatio: 900,
          baseUnit: 'PCS',
          displayUnit: '滴',
        }),
      ).toEqual({ ok: true, unit: '瓶', ratio: 900 });
    });

    it('按展示单位或基准单位直接录入时倍数为 1', () => {
      expect(
        resolveSingleLayerLineUnitAndRatio({
          lineName: '产品热敏标签纸40*60mm',
          lineUnit: '张',
          purchaseUnit: '份',
          purchaseToBaseRatio: 260,
          baseUnit: 'PCS',
          displayUnit: '张',
        }),
      ).toEqual({ ok: true, unit: '张', ratio: 1 });
    });

    it('空单位或占位「件」自动跟随档案采购单位', () => {
      expect(
        resolveSingleLayerLineUnitAndRatio({
          lineName: '3号泡沫箱',
          lineUnit: '件',
          purchaseUnit: '组',
          purchaseToBaseRatio: 12,
          baseUnit: 'PCS',
          displayUnit: '个',
        }),
      ).toEqual({ ok: true, unit: '组', ratio: 12 });
    });

    it('不匹配的单位直接拦截', () => {
      const res = resolveSingleLayerLineUnitAndRatio({
        lineName: '3号泡沫箱',
        lineUnit: '箱',
        purchaseUnit: '组',
        purchaseToBaseRatio: 12,
        baseUnit: 'PCS',
        displayUnit: '个',
      });
      expect(res.ok).toBe(false);
    });
  });

  describe('PurchaseOrderImportService.confirm 单层原料', () => {
    it('SUPPLEMENT / PACKAGING 不挂 procurementSkuId 也能确认生成采购记录并算准基准数量', async () => {
      const createdRecords: any[] = [];
      const tx: any = {
        purchaseList: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        purchaseOrderImport: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        ingredient: {
          findUnique: jest.fn(async ({ where }: any) => {
            if (where.id === 'supp-cal') {
              return {
                id: 'supp-cal',
                name: '碳酸钙粉',
                type: 'SUPPLEMENT',
                baseUnit: 'G',
                purchaseUnit: '罐',
                purchaseToBaseRatio: 340,
                unitDisplayLabel: 'g',
                purchaseChannel: 'iHerb',
                productModel: '340g/罐',
                properties: null,
              };
            }
            return {
              id: 'pkg-label',
              name: '产品热敏标签纸40*60mm',
              type: 'PACKAGING',
              baseUnit: 'PCS',
              purchaseUnit: '份',
              purchaseToBaseRatio: 260,
              unitDisplayLabel: '张',
              purchaseChannel: '拼多多',
              productModel: '40*60',
              properties: null,
            };
          }),
        },
        purchaseOrderImportLine: { update: jest.fn().mockResolvedValue({}) },
        purchaseItem: {
          findFirst: jest.fn().mockResolvedValue({ id: 'pi-1' }),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        purchaseRecord: {
          create: jest.fn(async ({ data }: any) => {
            createdRecords.push(data);
            return { id: `rec-${createdRecords.length}`, ...data };
          }),
        },
      };

      const prisma: any = {
        purchaseOrderImport: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'imp-1',
              purchaseListId: 'list-1',
              status: 'DRAFT',
              channel: 'iHerb',
              orderTime: new Date('2026-12-22T09:00:00Z'),
              imageKeys: ['shot-1.png'],
              lines: [
                {
                  id: 'line-1',
                  rawName: 'NOW 碳酸钙粉 340g',
                  spec: '340g/罐',
                  qty: 2,
                  unit: '罐',
                  lineTotal: 166.37,
                  isPersonal: false,
                  ingredientId: 'supp-cal',
                  procurementSkuId: null,
                  purchaseItemId: 'pi-1',
                },
                {
                  id: 'line-2',
                  rawName: '臣咚热敏标签纸 5卷',
                  spec: '40*60 5卷',
                  qty: 650,
                  unit: '张',
                  lineTotal: 29.8,
                  isPersonal: false,
                  ingredientId: 'pkg-label',
                  procurementSkuId: null,
                  purchaseItemId: 'pi-2',
                },
              ],
            },
          ]),
        },
        purchaseList: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'list-1',
            status: 'PENDING',
            isDraft: true,
            startedAt: null,
            reimbursementId: null,
          }),
        },
        ingredient: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'supp-cal', type: 'SUPPLEMENT' },
            { id: 'pkg-label', type: 'PACKAGING' },
          ]),
        },
        systemDictionaryOption: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        $transaction: jest.fn(async (fn: any) => fn(tx)),
      };

      const service = new PurchaseOrderImportService(
        prisma,
        {} as any,
        {} as any,
        { listSet: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
      );

      const res = await service.confirm(['imp-1'], 'user-1');

      expect(res.createdCount).toBe(2);
      expect(createdRecords[0]).toEqual(
        expect.objectContaining({
          ingredientId: 'supp-cal',
          procurementSkuId: null,
          actualQuantity: 2,
          actualPackageSize: 340,
          actualPackageUnit: '罐',
          actualBaseQuantity: 680,
          actualBaseUnit: 'G',
          actualCost: 166.37,
        }),
      );
      expect(createdRecords[1]).toEqual(
        expect.objectContaining({
          ingredientId: 'pkg-label',
          procurementSkuId: null,
          actualQuantity: 650,
          actualPackageSize: 1,
          actualPackageUnit: '张',
          actualBaseQuantity: 650,
          actualBaseUnit: 'PCS',
          actualCost: 29.8,
        }),
      );
    });
  });
});
