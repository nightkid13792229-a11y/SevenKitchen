jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from '../../../src/interfaces/controllers/admin.controller';
import { AdminGuard } from '../../../src/interfaces/guards/role.guard';
import { AuthGuard } from '../../../src/interfaces/auth/auth.guard';
import { PrismaOrderRepository } from '../../../src/infrastructure/repositories/prisma-order.repository';
import { OrderService } from '../../../src/application/order/order.service';
import { Order } from '../../../src/domain/order/order.entity';
import { OrderItem } from '../../../src/domain/order/order-item.entity';
import { OrderStatus, OrderType } from '../../../src/domain';
import { PdfGeneratorService } from '../../../src/infrastructure/services/pdf-generator.service';

function makeOrder(customerId: string, requiresSousVide = false): Order {
  const item = new OrderItem(
    'item-1',
    'order-1',
    'dog-1',
    { name: '羊肉小米紫薯', version: 2, items: [] } as any,
    1960,
    14,
    140,
    null,
    140,
  );
  const order = new Order(
    'order-1',
    customerId,
    OrderStatus.PAID,
    OrderType.FRESH_FOOD,
    new Date('2026-12-27T00:00:00Z'),
    new Date('2026-12-27T00:00:00Z'),
    null,
    180,
    15,
    195,
    [item],
  );
  order.requiresSousVide = requiresSousVide;
  return order;
}

describe('低温慢煮全链路：顾客偏好继承 + 管理员权限收口 + 订单覆写 + 备货单打印', () => {
  it('新建订单时自动继承顾客档案的 requiresSousVide=true', async () => {
    let createdOrderPayload: any = null;
    const savedRecord = {
      id: 'order-1',
      orderNo: 'SK20261227-001',
      customerId: 'cust-sv',
      dogId: 'dog-1',
      addressId: null,
      status: OrderStatus.PAID,
      type: OrderType.FRESH_FOOD,
      createdAt: new Date('2026-12-27T00:00:00Z'),
      targetProductionDate: new Date('2026-12-27T00:00:00Z'),
      originalTargetProductionDate: null,
      amountProduct: 180,
      amountShipping: 15,
      amountTotal: 195,
      totalAmount: 195,
      requiresSousVide: true,
      items: [
        {
          id: 'item-1',
          orderId: 'order-1',
          dogId: 'dog-1',
          recipeSnapshot: { name: '羊肉小米紫薯', version: 2, items: [] },
          quantityG: 1960,
          packageCount: 14,
          packageSpecG: 140,
          dailyIntakeG: 140,
          customRequirements: null,
        },
      ],
      dog: { id: 'dog-1', name: 'Seven' },
      address: null,
    };

    const tx = {
      orderSequence: {
        upsert: jest.fn().mockResolvedValue({ dateKey: '20261227', lastSeq: 1 }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ requiresSousVide: true }),
      },
      order: {
        create: jest.fn().mockImplementation(async (args) => {
          createdOrderPayload = args.data;
          return savedRecord;
        }),
      },
      orderItem: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const prismaMock: any = {
      order: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(savedRecord),
      },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(tx)),
    };

    const repo = new PrismaOrderRepository(prismaMock);
    const order = makeOrder('cust-sv', false);
    const result = await repo.save(order);

    expect(tx.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'cust-sv' },
      select: { requiresSousVide: true },
    });
    expect(createdOrderPayload.requiresSousVide).toBe(true);
    expect(result.requiresSousVide).toBe(true);
  });

  it('OrderService.updateRequiresSousVide 可按单覆写并保存', async () => {
    const existing = makeOrder('cust-1', false);
    const orderRepo: any = {
      findById: jest.fn().mockResolvedValue(existing),
      save: jest.fn().mockImplementation(async (o: Order) => o),
    };

    const service = new (OrderService as any)(orderRepo);
    const updated = await service.updateRequiresSousVide('order-1', true);

    expect(updated.requiresSousVide).toBe(true);
    expect(orderRepo.save).toHaveBeenCalledWith(existing);
  });

  it('订单级低温慢煮开关接口受 AuthGuard + AdminGuard 保护（拦截普通员工）', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController.prototype.updateOrderSousVide,
    );
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));

    const userGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController.prototype.updateUser,
    );
    expect(userGuards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('AdminController.updateUser 可更新并返回 requiresSousVide', async () => {
    const prismaMock: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          role: 'CUSTOMER',
          status: 'ACTIVE',
        }),
        update: jest.fn().mockResolvedValue({
          id: 'cust-1',
          phone: '13800138000',
          nickname: '七',
          role: 'CUSTOMER',
          status: 'ACTIVE',
          requiresSousVide: true,
          lastLoginAt: null,
          createdAt: new Date('2026-12-27T00:00:00Z'),
        }),
      },
    };
    const controller = Object.create(AdminController.prototype);
    controller.prisma = prismaMock;

    const res = await controller.updateUser('cust-1', {
      requiresSousVide: true,
    });

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'cust-1' },
      data: { requiresSousVide: true },
    });
    expect(res.data).toMatchObject({
      id: 'cust-1',
      requiresSousVide: true,
    });
  });

  it('试吃装备货生产单（无订单但带 stockPortionPlan）能正常渲染 1 页 PDF', async () => {
    const pdf = await new PdfGeneratorService().generateProductionTaskPDF({
      recipeName: '羊肉小米紫薯',
      recipeVersion: '2',
      currentPotNumber: 1,
      totalPots: 1,
      status: 'PENDING',
      totalProductionG: 4000,
      createdAt: '2026-12-27T00:00:00+08:00',
      isTastingPackTask: true,
      stockPortionPlan: { packageSpecG: 100, packageCount: 40 },
      orderItems: [],
      parsedIngredients: [
        {
          name: '羊里脊',
          standardIngredientName: '羊里脊',
          amount: '1800',
          unit: 'g',
          typeLabel: '食材',
          typeClass: 'food',
          method: '生/去油',
        },
      ],
    });

    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
