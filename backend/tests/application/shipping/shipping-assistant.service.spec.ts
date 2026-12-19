import {
  ShippingAssistantService,
  WORKER_LOCK_LEASE_MS,
} from '../../../src/application/shipping/shipping-assistant.service';
import {
  encryptWecomPlaintext,
  sha1Sorted,
} from '../../../src/utils/wecom-crypto.util';

const TEST_CORP_ID = 'ww_test_corp_001';
const TEST_TOKEN = 'testToken1234567890abcdef';
const TEST_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'; // 43 chars

describe('ShippingAssistantService', () => {
  const prevEnv = { ...process.env };
  let prisma: any;
  let service: ShippingAssistantService;

  beforeEach(() => {
    process.env.WECOM_SHIPPING_CORPID = TEST_CORP_ID;
    process.env.WECOM_SHIPPING_AGENTID = '1000004';
    process.env.WECOM_SHIPPING_SECRET = 'dummy-secret';
    process.env.WECOM_SHIPPING_TOKEN = TEST_TOKEN;
    process.env.WECOM_SHIPPING_ENCODING_AES_KEY = TEST_AES_KEY;
    process.env.WECOM_SHIPPING_ALLOWED_USERIDS = 'boss_user';

    prisma = {
      shippingAssistantInboxMessage: {
        create: jest.fn().mockResolvedValue({ id: 'msg-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockImplementation(async ({ where, data }: any) => ({
          id: where?.id ?? 'msg-1',
          ...data,
        })),
      },
      shippingAssistantWorkerHeartbeat: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          id: 'singleton',
          activeLockHolder: null,
          activeLockUntil: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      shippingAssistantBatch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'batch-1',
          ...data,
        })),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'batch-1',
          ...data,
        })),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(prisma)),
    };

    service = new ShippingAssistantService(prisma);
    jest.spyOn(service, 'sendWecomText').mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    jest.restoreAllMocks();
  });

  it('verifies and decrypts WeCom GET echostr challenge', () => {
    const echostr = encryptWecomPlaintext('hello-wecom', TEST_AES_KEY, TEST_CORP_ID);
    const timestamp = '1700000000';
    const nonce = 'nonce1';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, echostr]);

    expect(
      service.verifyWecomCallback({
        msg_signature: sig,
        timestamp,
        nonce,
        echostr,
      }),
    ).toEqual({ ok: true, echo: 'hello-wecom' });

    expect(
      service.verifyWecomCallback({
        msg_signature: 'bad-sig',
        timestamp,
        nonce,
        echostr,
      }),
    ).toEqual({ ok: false, echo: '' });
  });

  it('ignores unauthorized sender without creating inbox row', async () => {
    const plainXml = `<xml><FromUserName><![CDATA[intruder]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[发吧]]></Content><MsgId>m-1</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(plainXml, TEST_AES_KEY, TEST_CORP_ID);
    const timestamp = '1700000000';
    const nonce = 'nonce2';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const res = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(res).toEqual({ ok: true, ignored: true });
    expect(prisma.shippingAssistantInboxMessage.create).not.toHaveBeenCalled();
  });

  it('deduplicates repeated WeCom MsgId (P2002) and saves authorized message', async () => {
    const plainXml = `<xml><FromUserName><![CDATA[boss_user]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[跳过王小白，其他都发]]></Content><MsgId>m-dup</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(plainXml, TEST_AES_KEY, TEST_CORP_ID);
    const timestamp = '1700000000';
    const nonce = 'nonce3';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const first = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(first).toEqual({ ok: true, id: 'msg-1' });

    prisma.shippingAssistantInboxMessage.create.mockRejectedValueOnce({
      code: 'P2002',
    });
    const dup = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(dup).toEqual({ ok: true, duplicate: true });
  });

  it('expires stale/overnight pending messages and sends ONE coalesced notice', async () => {
    prisma.shippingAssistantInboxMessage.updateMany.mockResolvedValueOnce({
      count: 3,
    });
    const now = new Date('2026-12-20T09:00:00+08:00');
    const res = await service.workerPoll({ workerId: 'mac-1', now });
    expect(res.expiredCount).toBe(3);
    expect(service.sendWecomText).toHaveBeenCalledTimes(1);
    expect((service.sendWecomText as jest.Mock).mock.calls[0][0]).toContain(
      '3 条',
    );
  });

  it('respects active lock lease from another worker and allows takeover after expiry', async () => {
    const now = new Date('2026-12-20T18:15:00+08:00');
    prisma.shippingAssistantWorkerHeartbeat.upsert.mockResolvedValueOnce({
      id: 'singleton',
      activeLockHolder: 'other-mac',
      activeLockUntil: new Date(now.getTime() + 60_000),
    });
    const lockedRes = await service.workerPoll({ workerId: 'mac-1', now });
    expect(lockedRes.locked).toBe(true);
    expect(lockedRes.message).toBeNull();

    // After lease expires, claims message and sets new 15-min lease
    prisma.shippingAssistantWorkerHeartbeat.upsert.mockResolvedValueOnce({
      id: 'singleton',
      activeLockHolder: 'other-mac',
      activeLockUntil: new Date(now.getTime() - 1000),
    });
    prisma.shippingAssistantInboxMessage.findFirst.mockResolvedValueOnce({
      id: 'msg-2',
      content: '同意',
    });
    const unlockedRes = await service.workerPoll({ workerId: 'mac-1', now });
    expect(unlockedRes.locked).toBe(false);
    expect(unlockedRes.message?.id).toBe('msg-2');
    const hbUpdate = prisma.shippingAssistantWorkerHeartbeat.update.mock.calls[0][0];
    expect(hbUpdate.data.activeLockUntil.getTime()).toBe(
      now.getTime() + WORKER_LOCK_LEASE_MS,
    );
  });

  it('supersedes older PENDING_CONFIRM batch when creating a new batch', async () => {
    const created = await service.createBatch({
      planSnapshot: { ready: 3 },
      dateKey: '2026-12-20',
    });
    expect(prisma.shippingAssistantBatch.updateMany).toHaveBeenCalledWith({
      where: { dateKey: '2026-12-20', status: 'PENDING_CONFIRM' },
      data: { status: 'SUPERSEDED' },
    });
    expect(created.status).toBe('PENDING_CONFIRM');
  });

  it('ignores @all in allowedUserIds so outbound @all does not block real inbound sender', async () => {
    process.env.WECOM_SHIPPING_ALLOWED_USERIDS = '@all';
    const plainXml = `<xml><FromUserName><![CDATA[real_boss_id]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[测试一下]]></Content><MsgId>m-all-1</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(plainXml, TEST_AES_KEY, TEST_CORP_ID);
    const timestamp = '1700000000';
    const nonce = 'nonce4';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const res = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(res).toEqual({ ok: true, id: 'msg-1' });
    expect(prisma.shippingAssistantInboxMessage.create).toHaveBeenCalledTimes(1);
  });
});
