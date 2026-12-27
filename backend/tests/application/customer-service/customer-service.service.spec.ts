import { CustomerServiceService } from '../../../src/application/customer-service/customer-service.service';
import type { WecomKfClient } from '../../../src/application/customer-service/wecom-kf.client';
import { encryptWecomPlaintext, sha1Sorted } from '../../../src/utils/wecom-crypto.util';

describe('CustomerServiceService (WeCom KF Phase 1 Sync)', () => {
  const TEST_CORP_ID = 'ww_test_corp_001';
  const TEST_OPEN_KFID = 'wk_test_kf_001';
  const TEST_TOKEN = 'test_callback_token';
  const TEST_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'; // 43 chars

  let prisma: any;
  let wecomKfClient: jest.Mocked<WecomKfClient>;
  let service: CustomerServiceService;
  let conversationsStore: Map<string, any>;
  let messagesStore: any[];
  let configRow: any;

  beforeEach(() => {
    conversationsStore = new Map();
    messagesStore = [];
    configRow = {
      id: 'singleton',
      enabled: true,
      provider: 'WECHAT_CUSTOMER_SERVICE',
      corpId: TEST_CORP_ID,
      openKfid: TEST_OPEN_KFID,
      customerServiceSecret: 'kf_secret_123',
      token: TEST_TOKEN,
      encodingAesKey: TEST_AES_KEY,
      autoAssignEnabled: true,
      defaultServicerUserId: null,
      welcomeMenuEnabled: true,
      welcomeMenuHead: null,
      welcomeMenuButtonText: null,
      welcomeMenuTail: null,
      friendQrImageUrl: null,
      friendQrReplyText: null,
      syncCursor: null,
      lastSyncedAt: null,
      lastSyncError: null,
    };

    prisma = {
      customerServiceConfig: {
        upsert: jest.fn(async ({ update }: any) => {
          if (update) {
            configRow = { ...configRow, ...update };
          }
          return configRow;
        }),
      },
      customerServiceConversation: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) {
            for (const conv of conversationsStore.values()) {
              if (conv.id === where.id) {
                return {
                  ...conv,
                  messages: messagesStore.filter((m) => m.conversationId === conv.id),
                };
              }
            }
            return null;
          }
          const key = where.provider_externalConversationId?.externalConversationId;
          return conversationsStore.get(key) || null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          for (const conv of conversationsStore.values()) {
            if (
              where.externalUserId &&
              conv.externalUserId === where.externalUserId &&
              conv.customerId
            ) {
              return { customerId: conv.customerId };
            }
          }
          return null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `conv_${conversationsStore.size + 1}`,
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          conversationsStore.set(data.externalConversationId, created);
          return created;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          for (const [key, conv] of conversationsStore.entries()) {
            if (conv.id === where.id) {
              const updated = { ...conv, ...data, updatedAt: new Date() };
              conversationsStore.set(key, updated);
              return updated;
            }
          }
          throw new Error('Conversation not found');
        }),
        updateMany: jest.fn(async () => ({ count: 0 })),
        findMany: jest.fn(async () =>
          Array.from(conversationsStore.values()).map((conv) => ({
            ...conv,
            messages: messagesStore.filter((m) => m.conversationId === conv.id),
            _count: {
              messages: messagesStore.filter((m) => m.conversationId === conv.id).length,
            },
          })),
        ),
        count: jest.fn(async () => conversationsStore.size),
      },
      customerServiceMessage: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            messagesStore.find(
              (m) =>
                m.provider === where.provider &&
                m.providerMessageId === where.providerMessageId,
            ) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const created = {
            id: `msg_${messagesStore.length + 1}`,
            ...data,
          };
          messagesStore.push(created);
          return created;
        }),
      },
      user: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
        findUnique: jest.fn(async () => null),
      },
      userWechatIdentity: {
        findFirst: jest.fn(async () => null),
      },
      order: {
        findUnique: jest.fn(async () => null),
      },
      customRecipeOrder: {
        findUnique: jest.fn(async () => null),
      },
      dogBreed: {
        findMany: jest.fn(async () => []),
      },
    };

    wecomKfClient = {
      getAccessToken: jest.fn(),
      syncMessages: jest.fn(),
      batchGetCustomers: jest.fn(async () => new Map()),
      listServicers: jest.fn(async () => [{ userid: 'boss_wecom_id', status: 0 }]),
      getServiceState: jest.fn(async () => ({ serviceState: 0, servicerUserId: null })),
      transferServiceState: jest.fn(async () => ({ msgCode: 'code_1' })),
      getExternalContact: jest.fn(async () => null),
      sendMsgOnEvent: jest.fn(async () => ({ msgid: 'welcome_msg_1' })),
      sendKfMessage: jest.fn(async () => ({ msgid: 'kf_msg_1', errcode: 0, errmsg: 'ok' })),
      uploadTempImage: jest.fn(async () => 'media_qr_123'),
    } as unknown as jest.Mocked<WecomKfClient>;

    service = new CustomerServiceService(prisma, {} as any, wecomKfClient);
  });

  it('decrypts kf_msg_or_event callback, syncs messages, matches customer by UnionID, and auto-assigns to active receptionist', async () => {
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'cust_001' });

    wecomKfClient.syncMessages.mockResolvedValueOnce({
      nextCursor: 'cursor_after_1',
      hasMore: false,
      msgList: [
        {
          msgid: 'msg_in_1',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_ext_001',
          send_time: 1766500000,
          origin: 3,
          msgtype: 'text',
          text: { content: '我家狗狗 8 公斤吃哪款？' },
        },
        {
          msgid: 'msg_out_1',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_ext_001',
          send_time: 1766500060,
          origin: 5,
          servicer_userid: 'boss_wecom_id',
          msgtype: 'text',
          text: { content: '推荐先从低脂鸡肉开始过渡' },
        },
      ],
    });

    wecomKfClient.batchGetCustomers.mockResolvedValueOnce(
      new Map([
        [
          'wm_ext_001',
          {
            externalUserId: 'wm_ext_001',
            nickname: '豆豆麻麻',
            avatar: 'https://img.example/avatar.jpg',
            gender: 2,
            unionid: 'union_001',
          },
        ],
      ]),
    );

    const innerXml = `<xml><ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName><CreateTime>1766500001</CreateTime><MsgType><![CDATA[event]]></MsgType><Event><![CDATA[kf_msg_or_event]]></Event><Token><![CDATA[cb_token_xyz]]></Token><OpenKfId><![CDATA[${TEST_OPEN_KFID}]]></OpenKfId></xml>`;
    const encrypted = encryptWecomPlaintext(innerXml, TEST_AES_KEY, TEST_CORP_ID);
    const timestamp = '1766500001';
    const nonce = 'nonce123';
    const msgSignature = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);
    const outerXml = `<xml><ToUserName><![CDATA[${TEST_CORP_ID}]]></ToUserName><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`;

    const result: any = await service.ingestWechatCallback(
      { msg_signature: msgSignature, timestamp, nonce },
      outerXml,
      { awaitSync: true },
    );

    expect(result.ok).toBe(true);
    expect(result.eventType).toBe('kf_msg_or_event');
    expect(result.syncResult.ok).toBe(true);
    expect(result.syncResult.syncedMessages).toBe(2);
    expect(result.syncResult.autoAssignedCount).toBe(1);

    // 验证自动转接给企业微信里的唯一接待人
    expect(wecomKfClient.listServicers).toHaveBeenCalledWith(
      { corpId: TEST_CORP_ID, secret: 'kf_secret_123' },
      TEST_OPEN_KFID,
    );
    expect(wecomKfClient.transferServiceState).toHaveBeenCalledWith(
      { corpId: TEST_CORP_ID, secret: 'kf_secret_123' },
      {
        openKfid: TEST_OPEN_KFID,
        externalUserId: 'wm_ext_001',
        serviceState: 3,
        servicerUserId: 'boss_wecom_id',
      },
    );

    // 验证会话已保存客户 ID、UnionID 与微信昵称
    const conv = conversationsStore.get(`${TEST_OPEN_KFID}:wm_ext_001`);
    expect(conv.customerId).toBe('cust_001');
    expect(conv.customerUnionid).toBe('union_001');
    expect(conv.assignedStaffId).toBe('boss_wecom_id');
    expect(conv.status).toBe('IN_PROGRESS');
    expect(conv.metadata.wechatProfile.nickname).toBe('豆豆麻麻');

    // 验证两条消息方向正确
    expect(messagesStore).toHaveLength(2);
    expect(messagesStore[0]).toMatchObject({
      providerMessageId: 'msg_in_1',
      direction: 'INBOUND',
      content: '我家狗狗 8 公斤吃哪款？',
    });
    expect(messagesStore[1]).toMatchObject({
      providerMessageId: 'msg_out_1',
      direction: 'OUTBOUND',
      content: '推荐先从低脂鸡肉开始过渡',
    });

    // 验证游标持久化
    expect(configRow.syncCursor).toContain('cursor_after_1');
    expect(configRow.lastSyncError).toBeNull();
  });

  it('deduplicates repeated msgids and skips auto-assign when already in human state (3)', async () => {
    wecomKfClient.getServiceState.mockResolvedValue({
      serviceState: 3,
      servicerUserId: 'boss_wecom_id',
    });

    const batchPayload = {
      nextCursor: 'cursor_2',
      hasMore: false,
      msgList: [
        {
          msgid: 'msg_dup_1',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_ext_002',
          send_time: 1766500100,
          origin: 3,
          msgtype: 'miniprogram',
          miniprogram: {
            title: '定制订单 CR20261224001',
            pagepath: 'pages/customer-service-entry/index?type=ORDER&orderId=CR20261224001',
          },
        },
      ],
    };

    prisma.customRecipeOrder.findUnique.mockResolvedValue({
      customerId: 'cust_custom_002',
    });

    wecomKfClient.syncMessages.mockResolvedValueOnce(batchPayload);
    const first = await service.syncWechatKfMessages();
    expect(first.syncedMessages).toBe(1);
    expect(first.skippedDuplicates).toBe(0);
    expect(first.autoAssignedCount).toBe(0);
    expect(wecomKfClient.transferServiceState).not.toHaveBeenCalled();

    const conv = conversationsStore.get(`${TEST_OPEN_KFID}:wm_ext_002`);
    expect(conv.orderId).toBe('CR20261224001');
    expect(conv.customerId).toBe('cust_custom_002');
    expect(conv.sourceType).toBe('ORDER');

    // 第二次重复拉到同一条 msgid
    wecomKfClient.syncMessages.mockResolvedValueOnce(batchPayload);
    const second = await service.syncWechatKfMessages({ resetCursor: true });
    expect(second.syncedMessages).toBe(0);
    expect(second.skippedDuplicates).toBe(1);
    expect(messagesStore).toHaveLength(1);
  });

  it('exports UTF-8 BOM CSV with safe escaping for Excel', async () => {
    conversationsStore.set(`${TEST_OPEN_KFID}:wm_ext_003`, {
      id: 'conv_export_1',
      provider: 'WECHAT_CUSTOMER_SERVICE',
      externalConversationId: `${TEST_OPEN_KFID}:wm_ext_003`,
      externalUserId: 'wm_ext_003',
      customerId: 'cust_3',
      orderId: 'ORD_123',
      metadata: { wechatProfile: { nickname: '小白爸' } },
      createdAt: new Date('2026-12-24T01:00:00.000Z'),
    });
    messagesStore.push({
      id: 'm1',
      conversationId: 'conv_export_1',
      direction: 'INBOUND',
      messageType: 'text',
      content: '=SUM(A1), "测试"',
      createdAt: new Date('2026-12-24T01:00:00.000Z'),
    });
    prisma.user.findMany.mockResolvedValueOnce([
      {
        id: 'cust_3',
        nickname: '小白爸小程序',
        phone: '13800138000',
        avatarUrl: null,
        dogs: [{ id: 'd1', name: '小白', breedId: 'b1', customBreedName: '比熊', currentWeightKg: 5.5 }],
      },
    ]);

    const csv = await service.exportConversationsCsv({ onlyRealChat: true });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('小白爸小程序');
    expect(csv).toContain('小白(比熊)');
    // 公式前缀被安全转义，引号正确双写
    expect(csv).toContain(`"'=SUM(A1), ""测试"""`);
  });

  it('rejects unsigned plaintext callbacks and missing Encrypt payloads when encryption is configured (C2)', async () => {
    // 1. 未带签名、未加密的 JSON 伪造请求必须被拒绝
    const forgedNoSig: any = await service.ingestWechatCallback(
      {},
      { ExternalUserId: 'attacker', Content: 'fake message' },
    );
    expect(forgedNoSig.ok).toBe(false);

    // 2. 配置了 encodingAesKey 但仅传明文签名也不允许绕过
    const timestamp = '1766500999';
    const nonce = 'n999';
    const plainSig = sha1Sorted([TEST_TOKEN, timestamp, nonce]);
    const forgedPlain: any = await service.ingestWechatCallback(
      { signature: plainSig, timestamp, nonce },
      { Event: 'kf_msg_or_event', OpenKfId: 'fake' },
    );
    expect(forgedPlain.ok).toBe(false);

    // 3. 未配置 token 和 encodingAesKey 时同样 fail-closed 拒绝
    configRow.token = null;
    configRow.encodingAesKey = null;
    const unconfigured: any = await service.ingestWechatCallback(
      {},
      { ExternalUserId: 'attacker', Content: 'fake' },
    );
    expect(unconfigured.ok).toBe(false);
  });

  it('sends official welcome msgmenu for non-friend enter_session and plain text for existing WeCom friends (Scheme 1A)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    wecomKfClient.getExternalContact
      .mockResolvedValueOnce(null) // new visitor: not yet a friend
      .mockResolvedValueOnce({
        externalUserId: 'wm_old_friend',
        name: '老客户',
        avatar: null,
        gender: 1,
        unionid: 'u_old',
      });

    wecomKfClient.syncMessages.mockResolvedValueOnce({
      nextCursor: 'cursor_welcome_1',
      hasMore: false,
      msgList: [
        {
          msgid: 'evt_enter_new',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_new_visitor',
          send_time: nowSec,
          origin: 4,
          msgtype: 'event',
          event: {
            event_type: 'enter_session',
            open_kfid: TEST_OPEN_KFID,
            external_userid: 'wm_new_visitor',
            welcome_code: 'wcode_new_1',
          },
        },
        {
          msgid: 'evt_enter_old',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_old_friend',
          send_time: nowSec,
          origin: 4,
          msgtype: 'event',
          event: {
            event_type: 'enter_session',
            open_kfid: TEST_OPEN_KFID,
            external_userid: 'wm_old_friend',
            welcome_code: 'wcode_old_1',
          },
        },
        {
          msgid: 'evt_enter_stale',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_stale',
          send_time: nowSec - 60, // > 18s stale
          origin: 4,
          msgtype: 'event',
          event: {
            event_type: 'enter_session',
            open_kfid: TEST_OPEN_KFID,
            external_userid: 'wm_stale',
            welcome_code: 'wcode_stale_1',
          },
        },
      ],
    });

    const res = await service.syncWechatKfMessages();
    expect(res.ok).toBe(true);
    expect(wecomKfClient.sendMsgOnEvent).toHaveBeenCalledTimes(2);
    expect(wecomKfClient.sendMsgOnEvent).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        code: 'wcode_new_1',
        msgtype: 'msgmenu',
        msgmenu: {
          head_content:
            '哈喽，你好呀！我是 Seven 和 Star 的爸爸 🐾 有任何关于鲜食、补剂或定制食谱的问题，直接问我就好～',
          list: [
            {
              type: 'click',
              click: {
                id: 'ADD_WECOM_FRIEND',
                content:
                  '👉 加我企业微信，方便随时聊（这里超过 48 小时会自动关闭对话）',
              },
            },
          ],
        },
      }),
    );
    expect(wecomKfClient.sendMsgOnEvent).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        code: 'wcode_old_1',
        msgtype: 'text',
      }),
    );
    expect(wecomKfClient.transferServiceState).not.toHaveBeenCalled();
  });

  it('auto-sends branded WeCom QR image when customer clicks ADD_WECOM_FRIEND menu button without spurious human transfer', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    wecomKfClient.getServiceState.mockResolvedValue({
      serviceState: 0,
      servicerUserId: null,
    });
    wecomKfClient.syncMessages.mockResolvedValueOnce({
      nextCursor: 'cursor_qr_click_1',
      hasMore: false,
      msgList: [
        {
          msgid: 'msg_click_qr_1',
          open_kfid: TEST_OPEN_KFID,
          external_userid: 'wm_click_1',
          send_time: nowSec,
          origin: 3,
          msgtype: 'text',
          text: {
            content: '添加专属顾问企业微信（随时联系不受 48 小时限制）',
            menu_id: 'ADD_WECOM_FRIEND',
          },
        },
      ],
    });

    const res = await service.syncWechatKfMessages();
    expect(res.ok).toBe(true);
    expect(wecomKfClient.uploadTempImage).toHaveBeenCalledTimes(1);
    expect(wecomKfClient.sendKfMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        toUser: 'wm_click_1',
        openKfid: TEST_OPEN_KFID,
        msgtype: 'image',
        image: { media_id: 'media_qr_123' },
      }),
    );
    // 纯点选二维码菜单时不触发转人工
    expect(wecomKfClient.transferServiceState).not.toHaveBeenCalled();
    expect(
      messagesStore.some(
        (m) => m.direction === 'OUTBOUND' && m.eventType === 'FRIEND_QR_SENT',
      ),
    ).toBe(true);
  });
});
