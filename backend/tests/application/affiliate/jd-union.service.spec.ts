import {
  JdPromotionError,
  JdUnionService,
  appendIherbAffiliateParams,
  enrichPurchaseLinkForPublic,
  evaluateTaobaoLinkExpiry,
  extractJdConvertibleUrl,
  formatChinaTimestamp,
  isJdPermanentClickUrl,
  isJdRawItemUrl,
  probeUrlReachability,
  signJdOpenPlatformParams,
} from '../../../src/application/affiliate/jd-union.service';

describe('JdUnionService helpers', () => {
  it('extracts convertible JD URLs from bare links and pasted copy', () => {
    expect(extractJdConvertibleUrl('https://u.jd.com/hrVg20a')).toBe(
      'https://u.jd.com/hrVg20a',
    );
    expect(
      extractJdConvertibleUrl(
        '诺奥B50 推荐下单：https://union-click.jd.com/jdc?e=&p=abc123，限时好价',
      ),
    ).toBe('https://union-click.jd.com/jdc?e=&p=abc123');
    expect(
      extractJdConvertibleUrl('https://jingfen.jd.com/detail/VgDXlT9h.html'),
    ).toBe('https://jingfen.jd.com/detail/VgDXlT9h.html');
    // Plain legacy 京口令 without URL returns null
    expect(
      extractJdConvertibleUrl(
        '14:/！S93UK9rzPnO7Tz7V！ CA3576 ，↷鯨△Doōδng诺奥（NOW）B50',
      ),
    ).toBeNull();
    // Raw item.jd.com SKU URL is not convertible via API
    expect(
      extractJdConvertibleUrl('https://item.jd.com/100242439183.html'),
    ).toBeNull();
    expect(isJdRawItemUrl('https://item.jd.com/100242439183.html')).toBe(true);
    expect(
      isJdPermanentClickUrl('https://union-click.jd.com/jdc?e=&p=test'),
    ).toBe(true);
  });

  it('signs JD routerjson params deterministically with uppercase MD5', () => {
    const sign = signJdOpenPlatformParams(
      {
        b: '2',
        a: '1',
        sign: 'ignored',
      },
      'secret',
    );
    // md5("secreta1b2secret")
    expect(sign).toBe('EF16F26C937CF52AE6F85DF2FD08B24A');
  });

  it('formats China UTC+8 timestamp properly', () => {
    const utcDate = new Date('2026-12-30T16:05:09.000Z');
    expect(formatChinaTimestamp(utcDate)).toBe('2026-12-31 00:05:09');
  });

  it('appends iHerb affiliate params idempotently and ignores non-iHerb URLs', () => {
    expect(
      appendIherbAffiliateParams(
        'https://cn.iherb.com/pr/now-foods-vitamin-e-liquid-1-fl-oz-30-ml/117143',
        'rcode=SEVEN123',
      ),
    ).toBe(
      'https://cn.iherb.com/pr/now-foods-vitamin-e-liquid-1-fl-oz-30-ml/117143?rcode=SEVEN123',
    );

    // Preserves existing query params and does not overwrite an existing rcode
    expect(
      appendIherbAffiliateParams(
        'https://cn.iherb.com/pr/solgar/48611?rcode=CUSTOM&foo=1',
        '?rcode=SEVEN123&utm_source=sk',
      ),
    ).toBe(
      'https://cn.iherb.com/pr/solgar/48611?rcode=CUSTOM&foo=1&utm_source=sk',
    );

    // Non-iHerb URL untouched
    expect(
      appendIherbAffiliateParams('https://u.jd.com/hrVg20a', 'rcode=SEVEN123'),
    ).toBe('https://u.jd.com/hrVg20a');
  });

  it('enriches public purchaseLink for IHERB while leaving JD/TAOBAO intact', () => {
    const iherb = enrichPurchaseLinkForPublic(
      {
        platform: 'IHERB',
        url: 'https://cn.iherb.com/pr/now/117143',
      },
      'rcode=SK888',
    );
    expect(iherb).toEqual({
      platform: 'IHERB',
      url: 'https://cn.iherb.com/pr/now/117143?rcode=SK888',
    });

    const jd = { platform: 'JD', url: 'https://union-click.jd.com/jdc?e=&p=1' };
    expect(enrichPurchaseLinkForPublic(jd, 'rcode=SK888')).toBe(jd);
  });
});

describe('JdUnionService API & health check', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.JD_UNION_APP_KEY = 'test-key';
    process.env.JD_UNION_APP_SECRET = 'test-secret';
    process.env.JD_UNION_SITE_ID = '4112371726';
    delete process.env.JD_UNION_POSITION_ID;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('converts a JD u.jd.com short link to a permanent clickURL', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        jd_union_open_promotion_common_get_responce: {
          code: '0',
          getResult: JSON.stringify({
            code: 200,
            message: 'success',
            data: {
              clickURL: 'https://union-click.jd.com/jdc?e=&p=PERMANENT',
            },
          }),
        },
      }),
    } as any);

    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    const result = await service.convertPromotionUrl('https://u.jd.com/hrVg20a');
    expect(result.clickUrl).toBe(
      'https://union-click.jd.com/jdc?e=&p=PERMANENT',
    );
    expect(result.sourceUrl).toBe('https://u.jd.com/hrVg20a');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('classifies off-shelf JD items as OFF_SHELF JdPromotionError', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        jd_union_open_promotion_common_get_responce: {
          code: '0',
          getResult: JSON.stringify({
            code: 2001104,
            message: '商品不在推广中',
          }),
        },
      }),
    } as any);

    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    await expect(
      service.convertPromotionUrl('https://union-click.jd.com/jdc?e=&p=DEAD'),
    ).rejects.toMatchObject({
      name: 'JdPromotionError',
      healthStatus: 'OFF_SHELF',
    });
  });

  it('checks all DIY JD links and persists OK, OFF_SHELF, and LEGACY_JKL statuses', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jd_union_open_promotion_common_get_responce: {
            code: '0',
            getResult: JSON.stringify({
              code: 200,
              message: 'success',
              data: {
                clickURL: 'https://union-click.jd.com/jdc?e=&p=FRESH',
              },
            }),
          },
        }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jd_union_open_promotion_common_get_responce: {
            code: '0',
            getResult: JSON.stringify({
              code: 2001104,
              message: '商品不在推广中',
            }),
          },
        }),
      } as any);

    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-ok',
            name: 'B族维生素',
            brand: 'NOW',
            productModel: 'B-50',
            properties: {
              image_url: 'https://img.sevenkitchen.cloud/1.jpg',
              purchase_link: {
                platform: 'JD',
                url: 'https://u.jd.com/hrVg20a',
              },
            },
          },
          {
            id: 'ing-off',
            name: '骨粉',
            brand: 'KAL',
            productModel: '250片',
            properties: {
              purchase_link: {
                platform: 'JD',
                url: 'https://union-click.jd.com/jdc?e=&p=OLD_DEAD',
              },
            },
          },
          {
            id: 'ing-legacy',
            name: '柠檬酸镁',
            brand: 'NOW',
            productModel: '120粒',
            properties: {
              purchase_link: {
                platform: 'JD',
                url: '17:/诺奥柠檬酸镁！U66bU5y0k0szXuSL！ CA1565',
              },
            },
          },
          {
            id: 'ing-tb',
            name: '鱼肝油',
            brand: 'NOW',
            productModel: '250粒',
            properties: {
              purchase_link: {
                platform: 'TAOBAO',
                url: '98￥ HU287 Zjh06I9AUuY￥ https://m.tb.cn/h.QaMU2vz',
              },
            },
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const service = new JdUnionService(prisma);
    const summary = await service.checkAllJdLinksHealth({ spacingMs: 0 });

    expect(summary.totalJdLinks).toBe(3);
    expect(summary.okCount).toBe(1);
    expect(summary.offShelfCount).toBe(1);
    expect(summary.legacyJklCount).toBe(1);
    expect(summary.errorCount).toBe(0);
    expect(prisma.ingredient.update).toHaveBeenCalledTimes(3);

    // Preserved image_url and upgraded url to permanent clickURL for ing-ok
    expect(prisma.ingredient.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'ing-ok' },
      data: {
        properties: {
          image_url: 'https://img.sevenkitchen.cloud/1.jpg',
          purchase_link: expect.objectContaining({
            platform: 'JD',
            url: 'https://union-click.jd.com/jdc?e=&p=FRESH',
            sourceUrl: 'https://u.jd.com/hrVg20a',
            healthStatus: 'OK',
          }),
        },
      },
    });

    // Preserved existing url while flagging OFF_SHELF for ing-off
    expect(prisma.ingredient.update.mock.calls[1][0]).toMatchObject({
      where: { id: 'ing-off' },
      data: {
        properties: {
          purchase_link: expect.objectContaining({
            platform: 'JD',
            url: 'https://union-click.jd.com/jdc?e=&p=OLD_DEAD',
            healthStatus: 'OFF_SHELF',
            healthMessage: '商品不在推广中',
          }),
        },
      },
    });

    // Flagged legacy 京口令 without deleting it
    expect(prisma.ingredient.update.mock.calls[2][0]).toMatchObject({
      where: { id: 'ing-legacy' },
      data: {
        properties: {
          purchase_link: expect.objectContaining({
            platform: 'JD',
            healthStatus: 'LEGACY_JKL',
          }),
        },
      },
    });
  });

  it('rejects raw item.jd.com SKU URLs with helpful Chinese guidance', async () => {
    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    await expect(
      service.convertPromotionUrl('https://item.jd.com/100242439183.html'),
    ).rejects.toThrow(JdPromotionError);
  });

  it('evaluates Taobao 淘口令 expiry across OK, EXPIRING_SOON, and EXPIRED buckets', () => {
    const now = new Date('2027-01-31T00:00:00.000Z');

    // 10 days old -> OK
    expect(
      evaluateTaobaoLinkExpiry(
        { platform: 'TAOBAO', updatedAt: '2027-01-21T00:00:00.000Z' },
        null,
        now,
      ),
    ).toMatchObject({ healthStatus: 'OK', ageDays: 10 });

    // 26 days old -> EXPIRING_SOON (warn at 25)
    expect(
      evaluateTaobaoLinkExpiry(
        { platform: 'TAOBAO', updatedAt: '2027-01-05T00:00:00.000Z' },
        null,
        now,
      ),
    ).toMatchObject({ healthStatus: 'EXPIRING_SOON', ageDays: 26 });

    // 31 days old via ingredient.updatedAt fallback -> EXPIRED
    expect(
      evaluateTaobaoLinkExpiry(
        { platform: 'TAOBAO', url: '58￥ abc ￥ https://m.tb.cn/h.xxx' },
        new Date('2026-12-31T00:00:00.000Z'),
        now,
      ),
    ).toMatchObject({ healthStatus: 'EXPIRED', ageDays: 31 });
  });

  it('probes URL reachability with HEAD->GET fallback and distinguishes 404 vs anti-bot 403', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        status: 405,
        headers: { get: () => null },
      } as any)
      .mockResolvedValueOnce({
        status: 200,
        headers: { get: () => 'image/jpeg' },
      } as any);
    const imgOk = await probeUrlReachability(
      'https://img.sevenkitchen.cloud/1.jpg',
      { expectImage: true },
    );
    expect(imgOk).toMatchObject({ status: 'OK', httpStatus: 200 });

    global.fetch = jest.fn().mockResolvedValue({
      status: 404,
      headers: { get: () => 'text/html' },
    } as any);
    const off = await probeUrlReachability('https://cn.iherb.com/pr/dead/999');
    expect(off).toMatchObject({ status: 'OFF_SHELF', httpStatus: 404 });

    global.fetch = jest.fn().mockResolvedValue({
      status: 403,
      headers: { get: () => 'text/html' },
    } as any);
    const blocked = await probeUrlReachability('https://cn.iherb.com/pr/cf/493');
    expect(blocked).toMatchObject({ status: 'CHECK_BLOCKED', httpStatus: 403 });
  });

  it('runs unified Stage 1 patrol across JD, Taobao, iHerb, and supplement/food images', async () => {
    const now = new Date('2027-01-27T00:00:00.000Z');
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      if (url.includes('cn.iherb.com/pr/dead')) {
        return { status: 404, headers: { get: () => 'text/html' } };
      }
      if (url.includes('cn.iherb.com/pr/blocked')) {
        return { status: 403, headers: { get: () => 'text/html' } };
      }
      if (url.includes('broken.jpg')) {
        return { status: 404, headers: { get: () => 'text/html' } };
      }
      return { status: 200, headers: { get: () => 'image/png' } };
    });

    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-jd',
            name: 'B族维生素',
            brand: 'NOW',
            productModel: 'B-50',
            updatedAt: new Date('2027-01-01T00:00:00.000Z'),
            recommendedProducts: [],
            properties: {
              image_url: 'https://img.sevenkitchen.cloud/ok.png',
              purchase_link: {
                platform: 'JD',
                url: 'https://union-click.jd.com/jdc?e=&p=OK',
                healthStatus: 'OK',
              },
            },
          },
          {
            id: 'ing-tb-warn',
            name: '鱼肝油',
            brand: 'NOW',
            productModel: '250粒',
            updatedAt: new Date('2027-01-01T00:00:00.000Z'),
            recommendedProducts: [],
            properties: {
              image_url: 'https://img.sevenkitchen.cloud/broken.jpg',
              purchase_link: {
                platform: 'TAOBAO',
                url: '98￥ xxx ￥ https://m.tb.cn/h.abc',
                updatedAt: '2027-01-01T00:00:00.000Z',
              },
            },
          },
          {
            id: 'ing-ih-dead',
            name: '骨粉',
            brand: 'NOW',
            productModel: '454g',
            updatedAt: new Date('2027-01-01T00:00:00.000Z'),
            recommendedProducts: [],
            properties: {
              image_url: 'https://img.sevenkitchen.cloud/ok2.png',
              purchase_link: {
                platform: 'IHERB',
                url: 'https://cn.iherb.com/pr/dead/493',
              },
            },
          },
          {
            id: 'ing-ih-cf',
            name: '胆碱',
            brand: "NATURE'S WAY",
            productModel: '500mg',
            updatedAt: new Date('2027-01-01T00:00:00.000Z'),
            recommendedProducts: [],
            properties: {
              image_url: '',
              purchase_link: {
                platform: 'IHERB',
                url: 'https://cn.iherb.com/pr/blocked/40460',
              },
            },
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
      recommendedProduct: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'fp-1',
            name: '牡蛎肉',
            brand: '盒马',
            imageUrl: 'https://img.sevenkitchen.cloud/food-ok.png',
          },
        ]),
      },
    };

    const service = new JdUnionService(prisma);
    const report = await service.runFullDiyAffiliatePatrol({
      checkJd: false,
      checkIherb: true,
      checkImages: true,
      spacingMs: 0,
      now,
    });

    expect(report.totalDiySupplements).toBe(4);
    expect(report.jd.okCount).toBe(1);
    expect(report.taobao.expiringSoonCount).toBe(1);
    expect(report.iherb.offShelfCount).toBe(1);
    expect(report.iherb.checkBlockedCount).toBe(1);
    expect(report.images.totalChecked).toBe(5);
    expect(report.images.okCount).toBe(3);
    expect(report.images.missingCount).toBe(1);
    expect(report.images.brokenCount).toBe(1);
    expect(report.upgradeCandidates.taobaoCount).toBe(1);
    expect(report.upgradeCandidates.iherbCount).toBe(2);
    // 1 Taobao expiring + 1 iHerb offShelf + 1 missing image + 1 broken image (CHECK_BLOCKED is NOT counted as action required)
    expect(report.actionRequiredCount).toBe(4);
  });
});
