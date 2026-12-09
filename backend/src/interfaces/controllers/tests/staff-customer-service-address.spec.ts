import { NotFoundException } from '@nestjs/common';
import { StaffCustomerServiceController } from '../staff-customer-service.controller';

describe('StaffCustomerServiceController customer address endpoints', () => {
  function makeController(overrides?: {
    customer?: any;
    existingAddress?: any;
    updateResult?: any;
    updateError?: Error;
  }) {
    const prisma: any = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides?.customer === undefined
              ? { id: 'cust-1', role: 'CUSTOMER' }
              : overrides.customer,
          ),
      },
      address: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            overrides?.existingAddress === undefined
              ? { id: 'addr-1', userId: 'cust-1' }
              : overrides.existingAddress,
          ),
      },
    };
    const addressService: any = {
      createAddress: jest.fn(),
      updateAddress: overrides?.updateError
        ? jest.fn().mockRejectedValue(overrides.updateError)
        : jest.fn().mockResolvedValue(
            overrides?.updateResult ?? {
              id: 'addr-1',
              userId: 'cust-1',
              recipientName: '陈小满',
              phone: '13800138000',
              region: { province: '上海市', city: '上海市', district: '浦东新区' },
              detail: '张杨路99号',
              isDefault: true,
            },
          ),
    };
    const controller = new StaffCustomerServiceController(
      prisma,
      {} as any,
      addressService,
    );
    return { controller, prisma, addressService };
  }

  it('updateCustomerAddress 阻止跨顾客修改地址与地址不存在', async () => {
    const { controller, addressService } = makeController({
      existingAddress: { id: 'addr-other', userId: 'cust-other' },
    });

    const crossRes = await controller.updateCustomerAddress('cust-1', 'addr-other', {
      recipientName: '陈小满',
      phone: '13800138000',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
    });
    expect(crossRes.code).toBe(404);
    expect(addressService.updateAddress).not.toHaveBeenCalled();

    const missingAddr = makeController({ existingAddress: null });
    const missingRes = await missingAddr.controller.updateCustomerAddress('cust-1', 'addr-404', {
      recipientName: '陈小满',
      phone: '13800138000',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
    });
    expect(missingRes.code).toBe(404);
  });

  it('updateCustomerAddress 校验顾客角色、手机号格式和完整省市区', async () => {
    const nonCustomer = makeController({ customer: { id: 'staff-1', role: 'ADMIN' } });
    const roleRes = await nonCustomer.controller.updateCustomerAddress('staff-1', 'addr-1', {
      recipientName: '陈小满',
      phone: '13800138000',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
    });
    expect(roleRes.code).toBe(404);

    const { controller, addressService } = makeController();

    const badPhone = await controller.updateCustomerAddress('cust-1', 'addr-1', {
      recipientName: '陈小满',
      phone: '12345',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
    });
    expect(badPhone.code).toBe(400);

    const badRegion = await controller.updateCustomerAddress('cust-1', 'addr-1', {
      recipientName: '陈小满',
      phone: '13800138000',
      region: { province: '上海市', city: '上海市', district: '' },
      detail: '张杨路99号',
    });
    expect(badRegion.code).toBe(400);

    const ok = await controller.updateCustomerAddress('cust-1', 'addr-1', {
      recipientName: '陈小满',
      phone: '138-0013-8000',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
      isDefault: true,
    });
    expect(ok.code).toBe(0);
    expect(ok.data?.regionText).toBe('上海市 上海市 浦东新区');
    expect(addressService.updateAddress).toHaveBeenCalledWith(
      'addr-1',
      {
        recipientName: '陈小满',
        phone: '13800138000',
        region: { province: '上海市', city: '上海市', district: '浦东新区' },
        detail: '张杨路99号',
        isDefault: true,
      },
      'cust-1',
    );
  });

  it('updateCustomerAddress 捕获并发删除引发的 NotFoundException 并返回统一 404 JSON', async () => {
    const { controller } = makeController({
      updateError: new NotFoundException('Address not found: addr-1'),
    });

    const res = await controller.updateCustomerAddress('cust-1', 'addr-1', {
      recipientName: '陈小满',
      phone: '13800138000',
      region: { province: '上海市', city: '上海市', district: '浦东新区' },
      detail: '张杨路99号',
    });
    expect(res.code).toBe(404);
  });
});
