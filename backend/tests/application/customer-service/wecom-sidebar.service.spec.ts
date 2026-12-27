import { createHash } from 'crypto';
import {
  CustomRecipeStatus,
  OrderStatus,
  SupplementOrderStatus,
} from '@prisma/client';
import { WecomKfClient } from '../../../src/application/customer-service/wecom-kf.client';
import { WecomSidebarService } from '../../../src/application/customer-service/wecom-sidebar.service';

describe('WecomSidebarService', () => {
  const buildMocks = () => {
    const prisma: any = {
      customerServiceConfig: {
        upsert: jest.fn().mockResolvedValue({
          id: 'singleton',
          corpId: 'ww243532b907e835d8',
          wecomAgentId: '1000002',
          openKfid: 'wk-test',
          customerServiceSecret: 'sec-test',
        }),
      },
      customerServiceConversation: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        upsert: jest.fn().mockResolvedValue({}),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      accountMigration: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      userWechatIdentity: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      dog: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      dogBreed: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      customRecipeOrder: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      supplementOrder: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      productFunnelEvent: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      dogProfileEvent: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      recipe: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const wecomKfClient = {
      getOAuthUserInfo: jest.fn(),
      getCorpJsapiTicket: jest.fn(),
      getAgentJsapiTicket: jest.fn(),
      signJsapiTicket: new WecomKfClient().signJsapiTicket.bind(new WecomKfClient()),
      batchGetCustomers: jest.fn().mockResolvedValue(new Map()),
      getExternalContact: jest.fn().mockResolvedValue(null),
    } as unknown as WecomKfClient;

    const jwtAuthService = {
      generateTokenForUser: jest.fn().mockReturnValue('signed-staff-jwt'),
      generateScopedToken: jest.fn().mockReturnValue('signed-sidebar-jwt'),
    } as any;

    const customerMessageService = {
      send: jest.fn().mockResolvedValue(true),
    } as any;

    const service = new WecomSidebarService(
      prisma,
      wecomKfClient,
      jwtAuthService,
      customerMessageService,
    );

    return { prisma, wecomKfClient, jwtAuthService, customerMessageService, service };
  };

  it('exchanges WeCom OAuth code for a STAFF token and rejects non-member users', async () => {
    const { wecomKfClient, jwtAuthService, service } = buildMocks();
    (wecomKfClient.getOAuthUserInfo as jest.Mock).mockResolvedValueOnce({
      userId: 'ZhaoChen',
      openId: null,
    });

    const result = await service.exchangeOAuthCode('oauth-code-1');
    expect(result).toEqual({
      token: 'signed-sidebar-jwt',
      wecomUserId: 'ZhaoChen',
      role: 'WECOM_SIDEBAR',
    });
    expect(jwtAuthService.generateScopedToken).toHaveBeenCalledWith(
      'wecom:ZhaoChen',
      'WECOM_SIDEBAR',
      '12h',
    );

    (wecomKfClient.getOAuthUserInfo as jest.Mock).mockResolvedValueOnce({
      userId: null,
      openId: 'external-open-id',
    });
    await expect(service.exchangeOAuthCode('oauth-code-2')).rejects.toThrow(
      '仅限本企业微信成员使用侧边栏工作台',
    );
  });

  it('generates valid SHA-1 signatures for corp and agent JS-SDK tickets stripping URL hash', async () => {
    const { wecomKfClient, service } = buildMocks();
    (wecomKfClient.getCorpJsapiTicket as jest.Mock).mockResolvedValue('corp-ticket-abc');
    (wecomKfClient.getAgentJsapiTicket as jest.Mock).mockResolvedValue('agent-ticket-xyz');

    const res = await service.getJsSdkConfig(
      'https://sevenkitchen.cloud/wecom-sidebar?foo=1#ignored-hash',
    );
    expect(res.corpId).toBe('ww243532b907e835d8');
    expect(res.agentId).toBe('1000002');

    const expectedCorpSig = createHash('sha1')
      .update(
        `jsapi_ticket=corp-ticket-abc&noncestr=${res.corpSignature.nonceStr}&timestamp=${res.corpSignature.timestamp}&url=https://sevenkitchen.cloud/wecom-sidebar?foo=1`,
      )
      .digest('hex');
    const expectedAgentSig = createHash('sha1')
      .update(
        `jsapi_ticket=agent-ticket-xyz&noncestr=${res.agentSignature.nonceStr}&timestamp=${res.agentSignature.timestamp}&url=https://sevenkitchen.cloud/wecom-sidebar?foo=1`,
      )
      .digest('hex');
    expect(res.corpSignature.signature).toBe(expectedCorpSig);
    expect(res.agentSignature.signature).toBe(expectedAgentSig);
  });

  it('matches customer via remote WeCom unionid and aggregates dogs, unified orders, and browsing history', async () => {
    const { prisma, wecomKfClient, service } = buildMocks();
    (wecomKfClient.batchGetCustomers as jest.Mock).mockResolvedValue(
      new Map([
        [
          'wm-ext-1',
          {
            externalUserId: 'wm-ext-1',
            nickname: 'Seven爸爸',
            avatar: 'https://img/avatar.png',
            gender: 1,
            unionid: 'union-123',
          },
        ],
      ]),
    );
    prisma.user.findFirst.mockResolvedValue({ id: 'cust-1' });
    prisma.user.findUnique.mockResolvedValue({
      id: 'cust-1',
      nickname: 'Seven家长',
      phone: '13800001111',
      avatarUrl: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastLoginAt: new Date('2026-12-26T00:00:00Z'),
      isGuest: false,
      guestContactName: null,
      guestContactPhone: null,
      requiresSousVide: true,
      addresses: [
        {
          recipientName: '赵先生',
          phone: '13800001111',
          region: { province: '四川省', city: '成都市', district: '锦江区' },
          detail: '某某路1号',
        },
      ],
    });
    prisma.dog.findMany.mockResolvedValue([
      {
        id: 'dog-1',
        name: 'Seven',
        breedId: 'breed-1',
        customBreedName: null,
        birthday: new Date('2024-06-01T00:00:00Z'),
        gender: 'MALE',
        isNeutered: true,
        currentWeightKg: 10.5,
        bcsScore: 5,
        activityLevel: 'MODERATE',
        mealsPerDay: 2,
        cachedTargetFoodKcal: 620,
        avatarUrl: null,
        allergyFoods: '牛肉',
        pickyFoods: '胡萝卜',
        preferredFoods: '鸡肉',
        medicalHistory: '肠胃敏感',
        internalDesignNote: '优先低脂鸭肉',
        allergyRecords: [
          { id: 'ar-1', allergen: '牛肉', certainty: 'CONFIRMED', notes: '会软便', source: 'OWNER' },
        ],
        weightGoalPlans: [],
        medicalRecords: [],
        checkupRecords: [],
        vaccineRecords: [],
      },
    ]);
    prisma.dogBreed.findMany.mockResolvedValue([{ id: 'breed-1', name: '柯基' }]);
    prisma.order.findMany.mockResolvedValue([
      {
        id: 'ord-1',
        orderNo: 'SK20261220001',
        status: 'SHIPPED',
        type: 'FRESH_FOOD',
        amountTotal: 198,
        trackingNumber: 'SF123456',
        carrierCode: 'SF',
        targetProductionDate: new Date('2026-12-21T00:00:00Z'),
        promisedShippingDate: null,
        aftersaleType: null,
        createdAt: new Date('2026-12-20T08:00:00Z'),
        dog: { name: 'Seven' },
        items: [{ recipeSnapshot: { name: '鸡肉南瓜鲜食' }, quantityG: 1400, packageCount: 7, packageSpecG: 200 }],
      },
    ]);
    prisma.customRecipeOrder.findMany.mockResolvedValue([
      {
        id: 'cro-1',
        orderId: 'CR20261222001',
        targetGoal: 'MAINTAIN',
        status: 'DELIVERED',
        subStage: null,
        amount: 299,
        recipeQuantity: 1,
        scheduledDate: new Date('2026-12-23T00:00:00Z'),
        estimatedDeliveryDate: new Date('2026-12-24T00:00:00Z'),
        createdAt: new Date('2026-12-22T08:00:00Z'),
        dog: { name: 'Seven' },
      },
    ]);
    prisma.productFunnelEvent.findMany.mockResolvedValue([
      {
        id: 'fe-1',
        eventName: 'detail_view',
        step: 'detail',
        recipeId: 'rec-1',
        dogId: 'dog-1',
        orderId: null,
        entrySource: 'home',
        properties: null,
        createdAt: new Date('2026-12-26T10:00:00Z'),
      },
    ]);
    prisma.recipe.findMany.mockResolvedValue([
      { id: 'rec-1', recipeId: 'R001', name: '低脂鸭肉鲜食' },
    ]);

    const res = await service.getCustomerProfile({
      externalUserId: 'wm-ext-1',
      entry: 'single_kf_tools',
    });

    expect(res.matched).toBe(true);
    expect(res.matchedBy).toBe('UNIONID');
    expect(res.customer?.nickname).toBe('Seven家长');
    expect(res.customer?.requiresSousVide).toBe(true);
    expect(res.stats?.paidOrderCount).toBe(2);
    expect(res.stats?.totalSpentYuan).toBe(497);
    expect(res.dogs[0].breedName).toBe('柯基');
    expect(res.dogs[0].allergyRecords[0].allergen).toBe('牛肉');
    expect(res.orders).toHaveLength(2);
    expect(res.orders[0].orderNo).toBe('CR20261222001');
    expect(res.browsingHistory[0].label).toBe('查看了食谱详情「低脂鸭肉鲜食」');
  });

  it('persists manual binding for a WeCom friend externalUserId even without prior KF conversations', async () => {
    const { prisma, service } = buildMocks();
    prisma.user.findUnique.mockResolvedValue({
      id: 'cust-2',
      role: 'CUSTOMER',
      status: 'ACTIVE',
      nickname: '老顾客',
      phone: '13900002222',
      avatarUrl: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastLoginAt: null,
      isGuest: false,
      guestContactName: null,
      guestContactPhone: null,
      requiresSousVide: false,
      addresses: [],
    });
    prisma.customerServiceConversation.updateMany.mockResolvedValue({ count: 0 });
    prisma.customerServiceConversation.findMany.mockResolvedValue([
      {
        id: 'conv-bind',
        customerId: 'cust-2',
        customerUnionid: null,
        metadata: { wechatProfile: { nickname: '微信好友A', avatar: null } },
        messages: [],
      },
    ]);

    const res = await service.bindExternalUserToCustomer({
      externalUserId: 'wm-friend-1',
      customerId: 'cust-2',
      entry: 'single_chat_tools',
      wechatNickname: '微信好友A',
    });

    expect(prisma.customerServiceConversation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_externalConversationId: {
            provider: 'WECHAT_CUSTOMER_SERVICE',
            externalConversationId: 'sidebar-bind:wm-friend-1',
          },
        },
      }),
    );
    expect(res.matched).toBe(true);
    expect(res.customer?.id).toBe('cust-2');
  });

  it('hides inactive merged shell accounts and resolves active target account via former nickname', async () => {
    const { prisma, service } = buildMocks();
    prisma.user.findMany
      .mockResolvedValueOnce([
        {
          id: 'old-shell-1',
          nickname: '小豆包(已合并)',
          guestContactName: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'active-main-1',
          nickname: '微信用户',
          phone: '15910686679',
          avatarUrl: null,
          isGuest: false,
          guestContactName: null,
          guestContactPhone: null,
          dogs: [{ id: 'dog-x', name: '豆包', breedId: 'b1', customBreedName: '比熊' }],
          _count: {
            orders: 0,
            customRecipeOrders: 0,
            supplementOrders: 4,
          },
        },
      ]);
    prisma.accountMigration.findMany.mockResolvedValue([
      { sourceUserId: 'old-shell-1', targetUserId: 'active-main-1' },
    ]);

    const items = await service.searchCustomers('小豆包');
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('active-main-1');
    expect(items[0].phone).toBe('15910686679');
    expect(items[0].totalOrders).toBe(4);
    expect(items[0].formerNicknames).toEqual(['小豆包']);
  });

  it('computes 48h WeCom KF window and sends miniapp recall message', async () => {
    const { prisma, customerMessageService, service } = buildMocks();
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const oneHourAgo = new Date(Date.now() - 1 * 60 * 60 * 1000);
    prisma.customerServiceConversation.findMany.mockResolvedValue([
      {
        id: 'conv-kf',
        customerId: null,
        customerUnionid: null,
        metadata: {},
        messages: [
          { id: 'm2', direction: 'OUTBOUND', messageType: 'text', content: '收到', createdAt: oneHourAgo },
          { id: 'm1', direction: 'INBOUND', messageType: 'text', content: '你好', createdAt: twoHoursAgo },
        ],
      },
    ]);

    const prof = await service.getCustomerProfile({
      externalUserId: 'wm-kf-1',
      entry: 'single_kf_tools',
    });
    expect(prof.kfWindow.isWecomKf).toBe(true);
    expect(prof.kfWindow.expired).toBe(false);
    expect(prof.kfWindow.repliedCountSinceLastInbound).toBe(1);
    expect(prof.kfWindow.remainingReplies).toBe(4);

    prisma.user.findUnique.mockResolvedValue({ id: 'cust-1', status: 'ACTIVE' });
    const recall = await service.sendRecallMessage({
      customerId: 'cust-1',
      title: '订单进展提醒',
      body: '您的定制食谱已更新，方便时可以点进小程序查看哦',
    });
    expect(recall.sent).toBe(true);
    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust-1',
        category: 'SYSTEM',
        title: '订单进展提醒',
      }),
    );
  });

  it('rejects untrusted hosts for JS-SDK signatures and rejects binding non-CUSTOMER or orphaned INACTIVE accounts', async () => {
    const { prisma, service } = buildMocks();
    await expect(
      service.getJsSdkConfig('https://evil.example.com/phish'),
    ).rejects.toThrow('不在可信白名单');

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'admin-1',
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    await expect(
      service.bindExternalUserToCustomer({
        externalUserId: 'wm-x',
        customerId: 'admin-1',
      }),
    ).rejects.toThrow('目标顾客不存在');

    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'dead-1',
      role: 'CUSTOMER',
      status: 'INACTIVE',
    });
    await expect(
      service.bindExternalUserToCustomer({
        externalUserId: 'wm-x',
        customerId: 'dead-1',
      }),
    ).rejects.toThrow('已停用且没有合并后的主账号');
  });

  it('uses only valid Prisma enum statuses when running full order aggregates', async () => {
    const { prisma, service } = buildMocks();
    prisma.user.findUnique.mockResolvedValue({
      id: 'cust-agg',
      nickname: '小豆包',
      phone: '15910686679',
      avatarUrl: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastLoginAt: new Date('2026-12-26T00:00:00Z'),
      isGuest: false,
      guestContactName: null,
      guestContactPhone: null,
      requiresSousVide: false,
      status: 'ACTIVE',
      addresses: [],
    });
    prisma.order.count = jest.fn().mockResolvedValue(2);
    prisma.order.aggregate = jest.fn().mockResolvedValue({
      _count: { _all: 1 },
      _sum: { amountTotal: 188 },
    });
    prisma.customRecipeOrder.count = jest.fn().mockResolvedValue(1);
    prisma.customRecipeOrder.aggregate = jest.fn().mockResolvedValue({
      _count: { _all: 1 },
      _sum: { amount: 299 },
    });
    prisma.supplementOrder.count = jest.fn().mockResolvedValue(4);
    prisma.supplementOrder.aggregate = jest.fn().mockResolvedValue({
      _count: { _all: 4 },
      _sum: { amountTotal: 320 },
    });

    const res = await service.getCustomerProfile({ customerId: 'cust-agg' });
    expect(res.matched).toBe(true);
    expect(res.stats?.totalOrderCount).toBe(7);
    expect(res.stats?.paidOrderCount).toBe(6);
    expect(res.stats?.totalSpentYuan).toBe(807);

    const freshStatuses: string[] =
      prisma.order.aggregate.mock.calls[0][0].where.status.in;
    const customStatuses: string[] =
      prisma.customRecipeOrder.aggregate.mock.calls[0][0].where.status.in;
    const suppStatuses: string[] =
      prisma.supplementOrder.aggregate.mock.calls[0][0].where.status.in;

    expect(freshStatuses.every((s) => Object.values(OrderStatus).includes(s as OrderStatus))).toBe(true);
    expect(customStatuses.every((s) => Object.values(CustomRecipeStatus).includes(s as CustomRecipeStatus))).toBe(true);
    expect(suppStatuses.every((s) => Object.values(SupplementOrderStatus).includes(s as SupplementOrderStatus))).toBe(true);
  });
});
