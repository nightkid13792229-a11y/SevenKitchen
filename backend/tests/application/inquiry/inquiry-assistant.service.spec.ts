import { InquiryAssistantService } from '../../../src/application/inquiry/inquiry-assistant.service';
import {
  encryptWecomPlaintext,
  sha1Sorted,
} from '../../../src/utils/wecom-crypto.util';

describe('InquiryAssistantService', () => {
  const CORP_ID = 'wwtestcorpid123456';
  const TOKEN = 'TestInquiryToken2026';
  const AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

  const makePrismaMock = () => {
    const inboxCreate = jest.fn();
    const inboxUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
    const inboxFindFirst = jest.fn();
    const inboxFindUnique = jest.fn();
    const inboxUpdate = jest.fn();
    const hbFindUnique = jest.fn();
    const hbUpsert = jest.fn();
    const hbUpdate = jest.fn();

    const tx = {
      inquiryAssistantInboxMessage: {
        create: inboxCreate,
        updateMany: inboxUpdateMany,
        findFirst: inboxFindFirst,
        findUnique: inboxFindUnique,
        update: inboxUpdate,
      },
      inquiryAssistantWorkerHeartbeat: {
        findUnique: hbFindUnique,
        upsert: hbUpsert,
        update: hbUpdate,
      },
    };

    return {
      ...tx,
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
  };

  beforeEach(() => {
    process.env.WECOM_INQUIRY_CORPID = CORP_ID;
    process.env.WECOM_INQUIRY_AGENTID = '1000005';
    process.env.WECOM_INQUIRY_SECRET = 'test-secret';
    process.env.WECOM_INQUIRY_TOKEN = TOKEN;
    process.env.WECOM_INQUIRY_ENCODING_AES_KEY = AES_KEY;
    process.env.WECOM_INQUIRY_ALLOWED_USERIDS = 'boss_user';
  });

  afterEach(() => {
    delete process.env.WECOM_INQUIRY_CORPID;
    delete process.env.WECOM_INQUIRY_AGENTID;
    delete process.env.WECOM_INQUIRY_SECRET;
    delete process.env.WECOM_INQUIRY_TOKEN;
    delete process.env.WECOM_INQUIRY_ENCODING_AES_KEY;
    delete process.env.WECOM_INQUIRY_ALLOWED_USERIDS;
    jest.restoreAllMocks();
  });

  it('verifies valid WeCom callback URL echo and rejects bad signature', () => {
    const service = new InquiryAssistantService(makePrismaMock() as any);
    const echostr = encryptWecomPlaintext('hello-echo-123', AES_KEY, CORP_ID);
    const timestamp = '1735000000';
    const nonce = 'nonce999';
    const sig = sha1Sorted([TOKEN, timestamp, nonce, echostr]);

    expect(
      service.verifyWecomCallback({
        msg_signature: sig,
        timestamp,
        nonce,
        echostr,
      }),
    ).toEqual({ ok: true, echo: 'hello-echo-123' });

    expect(
      service.verifyWecomCallback({
        msg_signature: 'invalid',
        timestamp,
        nonce,
        echostr,
      }),
    ).toEqual({ ok: false, echo: '' });
  });

  it('decrypts authorized text message, saves to inbox, and ignores unauthorized user', async () => {
    const prisma = makePrismaMock();
    prisma.inquiryAssistantInboxMessage.create.mockResolvedValue({
      id: 'msg-uuid-1',
    });
    prisma.inquiryAssistantWorkerHeartbeat.findUnique.mockResolvedValue(null);

    const service = new InquiryAssistantService(prisma as any);
    jest.spyOn(service, 'sendWecomText').mockResolvedValue(true);

    const innerXml = `<xml><FromUserName><![CDATA[boss_user]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[今天忽略了哪些消息]]></Content><MsgId>90001</MsgId></xml>`;
    const encrypted = encryptWecomPlaintext(innerXml, AES_KEY, CORP_ID);
    const timestamp = '1735000100';
    const nonce = 'nonce1';
    const sig = sha1Sorted([TOKEN, timestamp, nonce, encrypted]);

    const res = await service.handleWecomCallback(
      { msg_signature: sig, timestamp, nonce },
      `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    );
    expect(res).toEqual({ ok: true, id: 'msg-uuid-1' });
    expect(prisma.inquiryAssistantInboxMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          wecomMsgId: '90001',
          fromUserId: 'boss_user',
          content: '今天忽略了哪些消息',
          status: 'PENDING',
        }),
      }),
    );

    // Unauthorized sender is ignored safely
    const unauthXml = `<xml><FromUserName><![CDATA[stranger]]></FromUserName><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[hi]]></Content><MsgId>90002</MsgId></xml>`;
    const enc2 = encryptWecomPlaintext(unauthXml, AES_KEY, CORP_ID);
    const sig2 = sha1Sorted([TOKEN, timestamp, 'nonce2', enc2]);
    const res2 = await service.handleWecomCallback(
      { msg_signature: sig2, timestamp, nonce: 'nonce2' },
      `<xml><Encrypt><![CDATA[${enc2}]]></Encrypt></xml>`,
    );
    expect(res2).toEqual({ ok: true, ignored: true });
    expect(prisma.inquiryAssistantInboxMessage.create).toHaveBeenCalledTimes(1);
  });

  it('claims pending message via workerPoll and releases lock on workerCompleteMessage', async () => {
    const prisma = makePrismaMock();
    const now = new Date('2026-12-24T04:00:00.000Z');
    prisma.inquiryAssistantWorkerHeartbeat.upsert.mockResolvedValue({
      id: 'singleton',
      activeLockHolder: null,
      activeLockUntil: null,
    });
    prisma.inquiryAssistantInboxMessage.findFirst.mockResolvedValue({
      id: 'msg-1',
      content: '查看今天记录',
      fromUserId: 'boss_user',
      status: 'PENDING',
    });
    prisma.inquiryAssistantInboxMessage.update.mockResolvedValue({
      id: 'msg-1',
      content: '查看今天记录',
      fromUserId: 'boss_user',
      status: 'PROCESSING',
    });

    const service = new InquiryAssistantService(prisma as any);
    const sendSpy = jest.spyOn(service, 'sendWecomText').mockResolvedValue(true);

    const poll = await service.workerPoll({
      workerId: 'mac-local',
      hostName: 'mac',
      now,
    });
    expect(poll.online).toBe(true);
    expect(poll.locked).toBe(false);
    expect(poll.message?.id).toBe('msg-1');

    prisma.inquiryAssistantInboxMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      fromUserId: 'boss_user',
      status: 'PROCESSING',
    });
    prisma.inquiryAssistantInboxMessage.update.mockResolvedValue({
      id: 'msg-1',
      status: 'DONE',
      replySummary: '今天共忽略5条抖音更新通知。',
    });
    prisma.inquiryAssistantWorkerHeartbeat.findUnique.mockResolvedValue({
      id: 'singleton',
      activeLockHolder: 'mac-local',
      activeLockMessageId: 'msg-1',
    });

    const done = await service.workerCompleteMessage('msg-1', {
      workerId: 'mac-local',
      status: 'DONE',
      replySummary: '今天共忽略5条抖音更新通知。',
      sendWecomReply: true,
    });
    expect(done.wecomSent).toBe(true);
    expect(sendSpy).toHaveBeenCalledWith('今天共忽略5条抖音更新通知。', 'boss_user');
    expect(prisma.inquiryAssistantWorkerHeartbeat.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          activeLockHolder: null,
          activeLockMessageId: null,
        }),
      }),
    );
  });
});
