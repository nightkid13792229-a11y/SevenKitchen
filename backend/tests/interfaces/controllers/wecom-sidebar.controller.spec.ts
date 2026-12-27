import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WecomSidebarController } from '../../../src/interfaces/controllers/wecom-sidebar.controller';
import { AuthGuard } from '../../../src/interfaces/auth/auth.guard';
import { ROLES_KEY, StaffGuard } from '../../../src/interfaces/guards/role.guard';

describe('WecomSidebarController security guards & role isolation', () => {
  const protectedMethods: Array<keyof WecomSidebarController> = [
    'getJsSdkConfig',
    'getCustomerProfile',
    'searchCustomers',
    'bindCustomer',
    'sendRecallMessage',
    'generateAiDrafts',
  ];

  it.each(protectedMethods)(
    'protects %s with AuthGuard + StaffGuard and allows ADMIN/STAFF/WECOM_SIDEBAR',
    (methodName) => {
      const handler = WecomSidebarController.prototype[methodName] as any;
      const guards = Reflect.getMetadata('__guards__', handler) || [];
      const roles = Reflect.getMetadata(ROLES_KEY, handler) || [];

      expect(guards).toEqual(expect.arrayContaining([AuthGuard, StaffGuard]));
      expect(roles).toEqual(
        expect.arrayContaining(['ADMIN', 'STAFF', 'WECOM_SIDEBAR']),
      );
    },
  );

  it('prevents WECOM_SIDEBAR scoped token from accessing default StaffGuard routes', () => {
    const reflector = new Reflector();
    const guard = new StaffGuard(reflector);

    class FakeOtherStaffController {
      editOrderPrice() {
        return true;
      }
    }

    const mockContext: any = {
      getHandler: () => FakeOtherStaffController.prototype.editOrderPrice,
      getClass: () => FakeOtherStaffController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'wecom:ZhaoChen', customerId: 'wecom:ZhaoChen', role: 'WECOM_SIDEBAR' },
        }),
      }),
    };

    expect(() => guard.canActivate(mockContext)).toThrow(ForbiddenException);
  });

  it('allows WECOM_SIDEBAR scoped token on WecomSidebarController routes', () => {
    const reflector = new Reflector();
    const guard = new StaffGuard(reflector);

    const mockContext: any = {
      getHandler: () => WecomSidebarController.prototype.bindCustomer,
      getClass: () => WecomSidebarController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'wecom:ZhaoChen', customerId: 'wecom:ZhaoChen', role: 'WECOM_SIDEBAR' },
        }),
      }),
    };

    expect(guard.canActivate(mockContext)).toBe(true);
  });
});
