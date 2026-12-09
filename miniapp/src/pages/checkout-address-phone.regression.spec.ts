import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('checkout phone-bind and address UX P0 regressions', () => {
  it('uses clear phone-binding copy instead of quick-login wording and prefers navigateBack', () => {
    const pagesJson = readFileSync(
      resolve(process.cwd(), 'src/pages.json'),
      'utf-8',
    );
    const phoneBind = readFileSync(
      resolve(process.cwd(), 'src/pages/phone-bind/index.vue'),
      'utf-8',
    );
    const account = readFileSync(
      resolve(process.cwd(), 'src/utils/account.ts'),
      'utf-8',
    );

    expect(pagesJson).not.toContain('"navigationBarTitleText": "手机号快捷登录"');
    expect(pagesJson).toContain('"navigationBarTitleText": "绑定手机号"');
    expect(phoneBind).not.toContain('手机号快捷登录');
    expect(phoneBind).toContain('绑定手机号');
    expect(phoneBind).toContain('uni.navigateBack()');
    expect(account).toContain('ensurePhoneBound');
  });

  it('shows current masked phone and change-phone action when user already bound a phone', () => {
    const phoneBind = readFileSync(
      resolve(process.cwd(), 'src/pages/phone-bind/index.vue'),
      'utf-8',
    );
    const accountSettings = readFileSync(
      resolve(process.cwd(), 'src/pages/account-settings/index.vue'),
      'utf-8',
    );

    expect(phoneBind).toContain('当前已绑定');
    expect(phoneBind).toContain('maskedBoundPhone');
    expect(phoneBind).toContain('更换绑定手机号');
    expect(phoneBind).toContain('当前已绑定该手机号');
    expect(phoneBind).toContain('url: "/users/me"');
    expect(accountSettings).toContain('uni.setStorageSync("user", res.data)');
  });

  it('allows edit/default/delete in address-list even when opened in select mode', () => {
    const addressList = readFileSync(
      resolve(process.cwd(), 'src/pages/address-list/index.vue'),
      'utf-8',
    );
    const template = addressList.slice(0, addressList.indexOf('<script setup'));

    expect(template).not.toContain(`v-if="mode === 'manage'"`);
    expect(template).toContain('editAddress(address.id)');
    expect(template).toContain('deleteAddress(address.id)');
  });

  it('supports WeChat address import, non-blocking save, first-address default, and immediate back in address-edit', () => {
    const addressEdit = readFileSync(
      resolve(process.cwd(), 'src/pages/address-edit/index.vue'),
      'utf-8',
    );

    expect(addressEdit).toContain('uni.chooseAddress');
    expect(addressEdit).toContain('一键获取微信收货地址');
    expect(addressEdit).not.toContain('isPrivacyAgreed');
    expect(addressEdit).toContain('initFirstAddressDefault');
    expect(addressEdit).toContain('saving.value');
    expect(addressEdit).not.toContain('}, 1500)');
  });
});
