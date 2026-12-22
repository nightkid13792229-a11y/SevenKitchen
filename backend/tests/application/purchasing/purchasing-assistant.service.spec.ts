import {
  PurchasingAssistantService,
  PURCHASING_WORKER_LOCK_LEASE_MS,
} from '../../../src/application/purchasing/purchasing-assistant.service';
import {
  encryptWecomPlaintext,
  sha1Sorted,
} from '../../../src/utils/wecom-crypto.util';

const TEST_CORP_ID = 'ww_test_corp_001';
const TEST_TOKEN = 'purchasingToken1234567890';
const TEST_AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'; // 43 chars

describe('PurchasingAssistantService', () => {
  const prevEnv = { ...process.env };
  let prisma: any;
  let service: PurchasingAssistantService;

  beforeEach(() => {
    process.env.WECOM_PURCHASING_CORPID = TEST_CORP_ID;
    process.env.WECOM_PURCHASING_AGENTID = '1000003';
    process.env.WECOM_PURCHASING_SECRET = 'dummy-secret';
    process.env.WECOM_PURCHASING_TOKEN = TEST_TOKEN;
    process.env.WECOM_PURCHASING_ENCODING_AES_KEY = TEST_AES_KEY;
    process.env.WECOM_PURCHASING_ALLOWED_USERIDS = 'boss_user';

    prisma = {
      purchasingAssistantInboxMessage: {
        create: jest.fn().mockResolvedValue({ id: 'pmsg-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockImplementation(async ({ where, data }: any) => ({
          id: where?.id ?? 'pmsg-1',
          ...data,
        })),
      },
      purchasingAssistantWorkerHeartbeat: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({
          id: 'singleton',
          activeLockHolder: null,
          activeLockUntil: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<any>) => fn(prisma)),
    };

    service = new PurchasingAssistantService(prisma);
    jest.spyOn(service, 'sendWecomText').mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    jest.restoreAllMocks();
  });

  it('verifies and decrypts WeCom GET echostr challenge', () => {
    const echostr = encryptWecomPlaintext(
      'hello-purchasing',
      TEST_AES_KEY,
      TEST_CORP_ID,
    );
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
    ).toEqual({ ok: true, echo: 'hello-purchasing' });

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
    const plainXml = `<xml><FromUserName><![CDATA[intruder]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[入库]]></Content><MsgId>pm-1</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(
      plainXml,
      TEST_AES_KEY,
      TEST_CORP_ID,
    );
    const timestamp = '1700000000';
    const nonce = 'nonce2';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const res = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(res).toEqual({ ok: true, ignored: true });
    expect(
      prisma.purchasingAssistantInboxMessage.create,
    ).not.toHaveBeenCalled();
  });

  it('deduplicates repeated WeCom MsgId (P2002) and saves authorized message', async () => {
    const plainXml = `<xml><FromUserName><![CDATA[boss_user]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[3号箱到了，12个全好，入库]]></Content><MsgId>pm-dup</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(
      plainXml,
      TEST_AES_KEY,
      TEST_CORP_ID,
    );
    const timestamp = '1700000000';
    const nonce = 'nonce3';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const first = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(first).toEqual({ ok: true, id: 'pmsg-1' });

    prisma.purchasingAssistantInboxMessage.create.mockRejectedValueOnce({
      code: 'P2002',
    });
    const dup = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(dup).toEqual({ ok: true, duplicate: true });
  });

  it('expires stale/overnight pending messages and sends ONE coalesced notice', async () => {
    prisma.purchasingAssistantInboxMessage.updateMany.mockResolvedValueOnce({
      count: 2,
    });
    const now = new Date('2026-12-23T09:00:00+08:00');
    const res = await service.workerPoll({ workerId: 'mac-local', now });
    expect(res.expiredCount).toBe(2);
    expect(service.sendWecomText).toHaveBeenCalledTimes(1);
    expect((service.sendWecomText as jest.Mock).mock.calls[0][0]).toContain(
      '2 条',
    );
  });

  it('respects active lock lease from another worker and claims after expiry', async () => {
    const now = new Date('2026-12-23T09:15:00+08:00');
    prisma.purchasingAssistantWorkerHeartbeat.upsert.mockResolvedValueOnce({
      id: 'singleton',
      activeLockHolder: 'other-mac',
      activeLockUntil: new Date(now.getTime() + 60_000),
    });
    const lockedRes = await service.workerPoll({ workerId: 'mac-local', now });
    expect(lockedRes.locked).toBe(true);
    expect(lockedRes.message).toBeNull();

    prisma.purchasingAssistantWorkerHeartbeat.upsert.mockResolvedValueOnce({
      id: 'singleton',
      activeLockHolder: 'other-mac',
      activeLockUntil: new Date(now.getTime() - 1000),
    });
    prisma.purchasingAssistantInboxMessage.findFirst.mockResolvedValueOnce({
      id: 'pmsg-2',
      content: '盒马付完了',
    });
    const unlockedRes = await service.workerPoll({
      workerId: 'mac-local',
      now,
    });
    expect(unlockedRes.locked).toBe(false);
    expect(unlockedRes.message?.id).toBe('pmsg-2');
    const hbUpdate =
      prisma.purchasingAssistantWorkerHeartbeat.update.mock.calls[0][0];
    expect(hbUpdate.data.activeLockUntil.getTime()).toBe(
      now.getTime() + PURCHASING_WORKER_LOCK_LEASE_MS,
    );
  });

  it('completes message, releases lock, and sends WeCom reply when requested', async () => {
    prisma.purchasingAssistantInboxMessage.findUnique.mockResolvedValueOnce({
      id: 'pmsg-2',
      fromUserId: 'boss_user',
      status: 'PROCESSING',
    });
    prisma.purchasingAssistantWorkerHeartbeat.findUnique.mockResolvedValueOnce({
      id: 'singleton',
      activeLockHolder: 'mac-local',
      activeLockMessageId: 'pmsg-2',
    });

    const result = await service.workerCompleteMessage('pmsg-2', {
      workerId: 'mac-local',
      status: 'DONE',
      replySummary: '3号箱12个已确认入库，当前余额12个。',
      sendWecomReply: true,
    });
    expect(result.wecomSent).toBe(true);
    expect(
      prisma.purchasingAssistantWorkerHeartbeat.update,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          activeLockHolder: null,
          activeLockMessageId: null,
        }),
      }),
    );
    expect(service.sendWecomText).toHaveBeenCalledWith(
      '3号箱12个已确认入库，当前余额12个。',
      'boss_user',
    );
  });

  it('ignores @all in allowedUserIds so outbound @all does not block real inbound sender', async () => {
    process.env.WECOM_PURCHASING_ALLOWED_USERIDS = '@all';
    const plainXml = `<xml><FromUserName><![CDATA[real_boss_id]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[查一下在途快递]]></Content><MsgId>pm-all-1</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(
      plainXml,
      TEST_AES_KEY,
      TEST_CORP_ID,
    );
    const timestamp = '1700000000';
    const nonce = 'nonce4';
    const sig = sha1Sorted([TEST_TOKEN, timestamp, nonce, encrypted]);

    const res = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(res).toEqual({ ok: true, id: 'pmsg-1' });
    expect(prisma.purchasingAssistantInboxMessage.create).toHaveBeenCalledTimes(
      1,
    );
  });
});
