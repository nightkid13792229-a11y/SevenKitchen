import { NotFoundException } from '@nestjs/common';
import { Address } from '../../../domain/address/address.entity';
import type { AddressRepository } from '../../../domain/address/address.repository';
import { AddressService } from '../address.service';

function makeInMemoryRepo(initial: Address[]): AddressRepository {
  const store = new Map<string, Address>(initial.map((item) => [item.id, item]));
  return {
    async findById(id: string) {
      return store.get(id) ?? null;
    },
    async findByUserId(userId: string) {
      return Array.from(store.values()).filter((item) => item.userId === userId);
    },
    async save(address: Address) {
      store.set(address.id, address);
      return address;
    },
    async delete(id: string) {
      store.delete(id);
    },
  };
}

describe('AddressService', () => {
  const region = {
    province: '上海市',
    city: '上海市',
    district: '浦东新区',
  };

  it('updateAddress 设置 isDefault=true 时自动取消同用户其他默认地址，不影响其他用户', async () => {
    const addr1 = new Address(
      'addr-1',
      'user-1',
      '陈小满',
      '13800138000',
      region,
      '张杨路88号',
      true,
    );
    const addr2 = new Address(
      'addr-2',
      'user-1',
      '林女士',
      '13912345678',
      region,
      '世纪大道100号',
      false,
    );
    const otherUserAddr = new Address(
      'addr-other',
      'user-2',
      '周先生',
      '13688889999',
      region,
      '南京西路100号',
      true,
    );
    const repo = makeInMemoryRepo([addr1, addr2, otherUserAddr]);
    const service = new AddressService(repo);

    const updated = await service.updateAddress('addr-2', {
      detail: '世纪大道200号',
      isDefault: true,
    });

    expect(updated.detail).toBe('世纪大道200号');
    expect(updated.isDefault).toBe(true);
    expect((await repo.findById('addr-1'))?.isDefault).toBe(false);
    expect((await repo.findById('addr-other'))?.isDefault).toBe(true);
  });

  it('updateAddress 不传 isDefault 时保留原有默认状态，传 false 时取消默认', async () => {
    const addr1 = new Address(
      'addr-1',
      'user-1',
      '陈小满',
      '13800138000',
      region,
      '张杨路88号',
      true,
    );
    const repo = makeInMemoryRepo([addr1]);
    const service = new AddressService(repo);

    const keepDefault = await service.updateAddress('addr-1', {
      recipientName: '陈大满',
    });
    expect(keepDefault.recipientName).toBe('陈大满');
    expect(keepDefault.isDefault).toBe(true);

    const unsetDefault = await service.updateAddress('addr-1', {
      isDefault: false,
    });
    expect(unsetDefault.isDefault).toBe(false);
  });

  it('updateAddress 地址不存在时抛 NotFoundException', async () => {
    const repo = makeInMemoryRepo([]);
    const service = new AddressService(repo);

    await expect(
      service.updateAddress('missing-id', { recipientName: '测试' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('传入 expectedUserId 时拦截跨用户的修改、设默认与删除', async () => {
    const addr = new Address(
      'addr-a',
      'user-a',
      '原主人',
      '13800138000',
      region,
      '张杨路88号',
      false,
    );
    const repo = makeInMemoryRepo([addr]);
    const service = new AddressService(repo);

    await expect(
      service.updateAddress('addr-a', { recipientName: '篡改' }, 'user-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.setDefaultAddress('addr-a', 'user-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(service.deleteAddress('addr-a', 'user-b')).rejects.toThrow(
      NotFoundException,
    );

    const untouched = await repo.findById('addr-a');
    expect(untouched?.recipientName).toBe('原主人');
    expect(untouched?.isDefault).toBe(false);
  });
});
