import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CUSTOMER_TEST_USER_ID,
  sanitizeEnvVersion,
} from './telemetry-contract';

export interface AnalyticsQueryRange {
  from: string;
  to: string;
  envVersion?: string;
  entryChannel?: string;
  userType?: 'all' | 'new' | 'returning';
}

export interface FunnelStepMetric {
  stepKey: string;
  label: string;
  source: 'frontend' | 'backend' | 'hybrid';
  immediateUsers: number;
  attributed7dUsers: number;
  stepRateImmediate: number | null;
  overallRateImmediate: number | null;
  overallRate7d: number | null;
}

export interface FunnelMetricSummary {
  funnelKey: string;
  label: string;
  entryUsers: number;
  convertedImmediateUsers: number;
  converted7dUsers: number;
  conversionRateImmediate: number;
  conversionRate7d: number;
  lowSample: boolean;
  steps: FunnelStepMetric[];
}

export interface StepOccurrence {
  actor: string;
  ts: number;
  sessionId: string | null;
}

export interface ChronologicalStepDef {
  stepKey: string;
  label: string;
  source: 'frontend' | 'backend' | 'hybrid';
  occurrences: StepOccurrence[];
}

interface EventRow {
  id: string;
  sessionId: string;
  visitorId: string | null;
  customerId: string | null;
  eventType: string;
  eventName: string;
  funnelKey: string | null;
  stepKey: string | null;
  pagePath: string | null;
  prevPagePath: string | null;
  entryChannel: string | null;
  envVersion: string;
  appVersion: string | null;
  durationMs: number | null;
  recipeId: string | null;
  dogId: string | null;
  orderId: string | null;
  properties: any;
  clientTime: Date | null;
  createdAt: Date;
}

const LOW_SAMPLE_THRESHOLD = 20;
const ATTRIBUTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const BACKEND_SESSION_GRACE_MS = 15 * 60 * 1000;
const CLOCK_TOLERANCE_FRONTEND_MS = 2_000;
const CLOCK_TOLERANCE_BACKEND_MS = 5_000;
const MAX_EVENTS_PER_QUERY = 60_000;

function roundPct(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0) return 0;
  return Math.min(100, Math.round((numerator / denominator) * 1000) / 10);
}

function effectiveTimeMs(ev: Pick<EventRow, 'clientTime' | 'createdAt'>): number {
  const createdMs = ev.createdAt.getTime();
  if (!ev.clientTime) return createdMs;
  const clientMs = ev.clientTime.getTime();
  // 仅当客户端时间与服务端入库时间相差 <= 120s 时采用 clientTime 以保持批内精确时序，避免设备时钟偏移导致跨表时间倒置
  if (Math.abs(clientMs - createdMs) <= 120_000) {
    return clientMs;
  }
  return createdMs;
}

function isRealAnomalyEvent(ev: Pick<EventRow, 'eventType' | 'eventName' | 'properties'>): boolean {
  if (
    ev.eventType === 'SYSTEM_ERROR' ||
    ev.eventType === 'UPLOAD_ERROR' ||
    ev.eventType === 'AUTH_EXPIRED' ||
    ev.eventType === 'FRICTION' ||
    ev.eventType === 'CS_ACTION'
  ) {
    return true;
  }
  if (ev.eventType === 'WECHAT_NATIVE') {
    const res = String(ev.properties?.result || '').toLowerCase();
    return Boolean(res && res !== 'success');
  }
  if (ev.eventType === 'SEARCH_ACTION') {
    return ev.eventName === 'home_search_zero_result';
  }
  if (ev.eventType === 'AI_SCAN') {
    return (
      ev.eventName === 'ai_scan_failed' || ev.eventName === 'ai_scan_abandoned'
    );
  }
  return false;
}

/**
 * 严格时序 × 同人群交集漏斗引擎（纯函数，便于单元测试穷举反例）。
 *
 * 硬性数学不变量：
 * 1. Step 0 仅统计在 [fromMs, toMs] 内进入漏斗的访客（entryUsers）；
 * 2. 第 k 步必须严格是第 k-1 步人群的子集，且发生时间严格单调不减（允许少量时钟容差）；
 * 3. 「即时转化（同会话）」要求全链路在同一 sessionId 内发生（后端真源允许在会话结束后 15 分钟内完成下单/支付）；
 * 4. 「7 日归因」要求每个访客的后续步骤落在该访客进入 Step 0 起往后 7 天内（t_k <= t_0 + 7d）；
 * 5. 必然满足：entryUsers >= step[1] >= ... >= step[K] >= 0，attributed7dUsers >= immediateUsers，转化率恒在 [0%, 100%]。
 */
export function buildChronologicalFunnel(params: {
  funnelKey: string;
  label: string;
  fromMs: number;
  toMs: number;
  sessionEndMsMap: Map<string, number>;
  stepDefs: ChronologicalStepDef[];
}): FunnelMetricSummary {
  const { funnelKey, label, fromMs, toMs, sessionEndMsMap, stepDefs } = params;

  const firstDef = stepDefs[0];
  if (!firstDef) {
    return {
      funnelKey,
      label,
      entryUsers: 0,
      convertedImmediateUsers: 0,
      converted7dUsers: 0,
      conversionRateImmediate: 0,
      conversionRate7d: 0,
      lowSample: true,
      steps: [],
    };
  }

  // Step 0: 只取查询窗口 [fromMs, toMs] 内进入的访客
  const activeSessions = new Map<
    string,
    { actor: string; prevStepTs: number; sessionEndMs: number }
  >();
  const activeActors7d = new Map<
    string,
    Array<{ entryTs: number; prevStepTs: number }>
  >();

  const step0Sorted = [...firstDef.occurrences].sort((a, b) => a.ts - b.ts);
  for (const occ of step0Sorted) {
    if (occ.ts < fromMs || occ.ts > toMs) continue;

    const sid = occ.sessionId || `backend:${occ.actor}`;
    const existingSession = activeSessions.get(sid);
    if (!existingSession || occ.ts < existingSession.prevStepTs) {
      const sessionEndMs =
        occ.sessionId && sessionEndMsMap.has(occ.sessionId)
          ? Math.max(sessionEndMsMap.get(occ.sessionId)!, occ.ts)
          : occ.ts;
      activeSessions.set(sid, {
        actor: occ.actor,
        prevStepTs: occ.ts,
        sessionEndMs,
      });
    }

    const windows = activeActors7d.get(occ.actor) || [];
    // 同一个访客在短时间内（30 分钟内）重复触发 Step 0 合并到最早起点，避免无谓膨胀
    const lastWin = windows[windows.length - 1];
    if (!lastWin || occ.ts - lastWin.entryTs > 30 * 60_000) {
      windows.push({ entryTs: occ.ts, prevStepTs: occ.ts });
      activeActors7d.set(occ.actor, windows);
    }
  }

  const entryUsers = activeActors7d.size;
  let currentSessions = activeSessions;
  let currentActors7d = activeActors7d;
  let prevImmCount = entryUsers;

  const steps: FunnelStepMetric[] = stepDefs.map((def, idx) => {
    if (idx === 0) {
      return {
        stepKey: def.stepKey,
        label: def.label,
        source: def.source,
        immediateUsers: entryUsers,
        attributed7dUsers: entryUsers,
        stepRateImmediate: entryUsers > 0 ? 100 : 0,
        overallRateImmediate: entryUsers > 0 ? 100 : 0,
        overallRate7d: entryUsers > 0 ? 100 : 0,
      };
    }

    // Group step occurrences by actor, sorted ascending by ts
    const byActor = new Map<string, StepOccurrence[]>();
    for (const occ of def.occurrences) {
      if (!currentActors7d.has(occ.actor)) continue;
      const arr = byActor.get(occ.actor);
      if (arr) arr.push(occ);
      else byActor.set(occ.actor, [occ]);
    }
    for (const arr of byActor.values()) {
      arr.sort((a, b) => a.ts - b.ts);
    }

    // 1. Immediate (same-session) progression
    const nextSessions = new Map<
      string,
      { actor: string; prevStepTs: number; sessionEndMs: number }
    >();
    const immActors = new Set<string>();
    const immUpperBoundMs = toMs + BACKEND_SESSION_GRACE_MS;

    for (const [sid, state] of currentSessions.entries()) {
      const candidates = byActor.get(state.actor);
      if (!candidates) continue;

      let matched: StepOccurrence | null = null;
      for (const occ of candidates) {
        if (occ.sessionId !== null) {
          if (
            occ.sessionId === sid &&
            occ.ts >= state.prevStepTs - CLOCK_TOLERANCE_FRONTEND_MS &&
            occ.ts <= immUpperBoundMs
          ) {
            matched = occ;
            break;
          }
        } else {
          // 后端真源（订单/建档/客服会话等）无 sessionId，限定在同会话时间段 + 15 分钟宽限期内
          if (
            occ.ts >= state.prevStepTs - CLOCK_TOLERANCE_BACKEND_MS &&
            occ.ts <= Math.min(state.sessionEndMs + BACKEND_SESSION_GRACE_MS, immUpperBoundMs)
          ) {
            matched = occ;
            break;
          }
        }
      }

      if (matched) {
        nextSessions.set(sid, {
          actor: state.actor,
          prevStepTs: Math.max(state.prevStepTs, matched.ts),
          sessionEndMs: Math.max(state.sessionEndMs, matched.ts),
        });
        immActors.add(state.actor);
      }
    }
    currentSessions = nextSessions;

    // 2. 7-day attribution progression (per-entry-window monotonic chain)
    const nextActors7d = new Map<
      string,
      Array<{ entryTs: number; prevStepTs: number }>
    >();

    for (const [actor, windows] of currentActors7d.entries()) {
      const candidates = byActor.get(actor);
      if (!candidates) continue;

      const survivedWindows: Array<{ entryTs: number; prevStepTs: number }> = [];
      for (const win of windows) {
        const windowDeadline = win.entryTs + ATTRIBUTION_WINDOW_MS;
        let matched: StepOccurrence | null = null;
        for (const occ of candidates) {
          const tol =
            occ.sessionId === null
              ? CLOCK_TOLERANCE_BACKEND_MS
              : CLOCK_TOLERANCE_FRONTEND_MS;
          if (occ.ts >= win.prevStepTs - tol && occ.ts <= windowDeadline) {
            matched = occ;
            break;
          }
        }
        if (matched) {
          survivedWindows.push({
            entryTs: win.entryTs,
            prevStepTs: Math.max(win.prevStepTs, matched.ts),
          });
        }
      }

      if (survivedWindows.length > 0) {
        nextActors7d.set(actor, survivedWindows);
      }
    }
    currentActors7d = nextActors7d;

    const immediateUsers = immActors.size;
    const attributed7dUsers = Math.max(immediateUsers, currentActors7d.size);
    const stepRateImmediate =
      prevImmCount > 0 ? roundPct(immediateUsers, prevImmCount) : 0;
    prevImmCount = immediateUsers;

    return {
      stepKey: def.stepKey,
      label: def.label,
      source: def.source,
      immediateUsers,
      attributed7dUsers,
      stepRateImmediate,
      overallRateImmediate:
        entryUsers > 0 ? roundPct(immediateUsers, entryUsers) : 0,
      overallRate7d:
        entryUsers > 0 ? roundPct(attributed7dUsers, entryUsers) : 0,
    };
  });

  const lastStep = steps[steps.length - 1];
  const convertedImmediateUsers = lastStep ? lastStep.immediateUsers : 0;
  const converted7dUsers = lastStep ? lastStep.attributed7dUsers : 0;

  return {
    funnelKey,
    label,
    entryUsers,
    convertedImmediateUsers,
    converted7dUsers,
    conversionRateImmediate: roundPct(convertedImmediateUsers, entryUsers),
    conversionRate7d: roundPct(converted7dUsers, entryUsers),
    lowSample: entryUsers < LOW_SAMPLE_THRESHOLD,
    steps,
  };
}

@Injectable()
export class CustomerAnalyticsQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(query: AnalyticsQueryRange) {
    const { fromDate, toDate, attributedEnd } = this.parseRange(
      query.from,
      query.to,
    );
    const fromMs = fromDate.getTime();
    const toMs = toDate.getTime();
    const envVersion = sanitizeEnvVersion(query.envVersion);
    const entryChannel = query.entryChannel?.trim() || undefined;
    const userType = query.userType || 'all';
    const isFilteredCohort =
      envVersion !== 'release' || Boolean(entryChannel) || userType !== 'all';

    // 1. Identify internal user IDs so backend truth tables also exclude staff/admin/test user
    const internalUsers = await this.prisma.user.findMany({
      where: {
        OR: [
          { role: { in: ['STAFF', 'ADMIN'] } },
          { id: CUSTOMER_TEST_USER_ID },
        ],
      },
      select: { id: true },
    });
    const internalUserIds = new Set<string>([
      CUSTOMER_TEST_USER_ID,
      ...internalUsers.map((u) => u.id),
    ]);
    const internalIdList = Array.from(internalUserIds);

    // 2. Load non-internal telemetry events for [fromDate, toDate] + FULL 7d attribution tail (all event types!)
    const [allEventsInWindow, internalExcludedCount, tailEvents] =
      await Promise.all([
        this.prisma.customerTelemetryEvent.findMany({
          where: {
            envVersion,
            isInternal: false,
            createdAt: { gte: fromDate, lte: toDate },
            ...(entryChannel ? { entryChannel } : {}),
          },
          orderBy: { createdAt: 'asc' },
          take: MAX_EVENTS_PER_QUERY,
        }) as Promise<EventRow[]>,
        this.prisma.customerTelemetryEvent.count({
          where: {
            envVersion,
            isInternal: true,
            createdAt: { gte: fromDate, lte: toDate },
          },
        }),
        this.prisma.customerTelemetryEvent.findMany({
          where: {
            envVersion,
            isInternal: false,
            createdAt: { gt: toDate, lte: attributedEnd },
          },
          orderBy: { createdAt: 'asc' },
          take: 30_000,
        }) as Promise<EventRow[]>,
      ]);

    // Build session/visitor -> resolved customerId map BEFORE filtering so anonymous pre-login events resolve to their user
    const sessionCustomerMap = new Map<string, string>();
    const visitorCustomerMap = new Map<string, string>();
    for (const e of [...allEventsInWindow, ...tailEvents]) {
      if (e.customerId) {
        sessionCustomerMap.set(e.sessionId, e.customerId);
        if (e.visitorId) visitorCustomerMap.set(e.visitorId, e.customerId);
      }
    }

    const resolveCustomerId = (e: EventRow): string | null =>
      e.customerId ||
      sessionCustomerMap.get(e.sessionId) ||
      (e.visitorId ? visitorCustomerMap.get(e.visitorId) : undefined) ||
      null;

    const resolveActor = (e: EventRow): string => {
      const cid = resolveCustomerId(e);
      if (cid) return `c:${cid}`;
      if (e.visitorId) return `v:${e.visitorId}`;
      return `s:${e.sessionId}`;
    };

    // Filter new vs returning customer if requested
    let events = allEventsInWindow;
    if (userType !== 'all') {
      const customerIds = Array.from(
        new Set(
          allEventsInWindow
            .map(resolveCustomerId)
            .filter((x): x is string => Boolean(x)),
        ),
      );
      const users = customerIds.length
        ? await this.prisma.user.findMany({
            where: { id: { in: customerIds } },
            select: { id: true, createdAt: true },
          })
        : [];
      const newCustomerSet = new Set(
        users
          .filter((u) => u.createdAt >= fromDate && u.createdAt <= toDate)
          .map((u) => u.id),
      );
      events = allEventsInWindow.filter((e) => {
        const cid = resolveCustomerId(e);
        if (!cid) return userType === 'new';
        const isNew = newCustomerSet.has(cid);
        return userType === 'new' ? isNew : !isNew;
      });
    }

    const allEventsWithTail = [...events, ...tailEvents];

    // Track session end timestamps for backend truth same-session grace window
    const sessionEndMsMap = new Map<string, number>();
    for (const e of allEventsWithTail) {
      const ts = effectiveTimeMs(e);
      const prev = sessionEndMsMap.get(e.sessionId);
      if (prev === undefined || ts > prev) {
        sessionEndMsMap.set(e.sessionId, ts);
      }
    }

    // Cohort customers observed in filtered events (used to isolate trial / entryChannel / userType backend tables)
    const cohortCustomerIds = new Set<string>(
      events
        .map(resolveCustomerId)
        .filter((x): x is string => Boolean(x)),
    );

    // 3. Load backend business truth for the range & 7d attribution window
    const [
      orders,
      customOrders,
      supplementOrders,
      dogsCreated,
      diySheets,
      inboxMessagesAll,
      notifLogsRaw,
      csConversationsAll,
      csFaqKnowledge,
      aftersalesRaw,
      feedbacksRaw,
    ] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          isSelfUse: false,
          customerId: { notIn: internalIdList },
        },
        select: {
          id: true,
          customerId: true,
          type: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.customRecipeOrder.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          orderSource: 'SELF',
          customerId: { notIn: internalIdList },
        },
        select: {
          id: true,
          orderId: true,
          customerId: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.supplementOrder.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          userId: { notIn: internalIdList },
        },
        select: {
          id: true,
          userId: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.dog.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          ownerId: { notIn: internalIdList },
        },
        select: {
          id: true,
          ownerId: true,
          bcsScoreConfirmedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.dIYSheet.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          userId: { notIn: internalIdList },
        },
        select: { id: true, userId: true, createdAt: true },
      }),
      this.prisma.customerMessage.findMany({
        where: {
          createdAt: { gte: fromDate, lte: attributedEnd },
          customerId: { notIn: internalIdList },
        },
        select: {
          id: true,
          customerId: true,
          category: true,
          linkType: true,
          readAt: true,
          createdAt: true,
        },
      }),
      this.prisma.notificationDeliveryLog.findMany({
        where: {
          createdAt: { gte: fromDate, lte: toDate },
          isInternal: false,
        },
        select: {
          channel: true,
          scene: true,
          status: true,
          errorCode: true,
          customerId: true,
        },
      }),
      this.prisma.customerServiceConversation.findMany({
        where: {
          OR: [
            { createdAt: { gte: fromDate, lte: attributedEnd } },
            { lastMessageAt: { gte: fromDate, lte: attributedEnd } },
          ],
          AND: [
            {
              OR: [
                { customerId: null },
                { customerId: { notIn: internalIdList } },
              ],
            },
          ],
        },
        select: {
          id: true,
          customerId: true,
          sourceType: true,
          sourcePath: true,
          status: true,
          lastMessageAt: true,
          createdAt: true,
        },
      }),
      this.prisma.customerServiceAiKnowledge.findMany({
        where: {
          enabled: true,
          category: 'FAQ',
          updatedAt: { gte: fromDate, lte: toDate },
        },
        orderBy: [{ hitCount: 'desc' }, { updatedAt: 'desc' }],
        take: 10,
        select: { title: true, hitCount: true, sourceSummary: true },
      }),
      this.prisma.aftersaleCase.findMany({
        where: {
          createdAt: { gte: fromDate, lte: toDate },
          customerId: { notIn: internalIdList },
        },
        select: { id: true, customerId: true, orderType: true, status: true },
      }),
      this.prisma.feedback.findMany({
        where: {
          createdAt: { gte: fromDate, lte: toDate },
          userId: { notIn: internalIdList },
        },
        select: { id: true, userId: true, type: true, status: true },
      }),
    ]);

    // Scope backend non-funnel summary tables to the active cohort when filtered by trial / entryChannel / userType
    const inCohort = (cid: string | null | undefined): boolean =>
      !isFilteredCohort || Boolean(cid && cohortCustomerIds.has(cid));

    const inboxMessagesInRange = inboxMessagesAll.filter(
      (m) => m.createdAt <= toDate && inCohort(m.customerId),
    );
    const notifLogs = notifLogsRaw.filter((l) => inCohort(l.customerId));
    const csConversationsInRange = csConversationsAll.filter(
      (c) =>
        (c.createdAt >= fromDate && c.createdAt <= toDate) &&
        inCohort(c.customerId),
    );
    const csConversationIdsAll = csConversationsAll.map((c) => c.id);
    const csMessagesAll = csConversationIdsAll.length
      ? await this.prisma.customerServiceMessage.findMany({
          where: {
            conversationId: { in: csConversationIdsAll },
            createdAt: { gte: fromDate, lte: attributedEnd },
          },
          orderBy: { createdAt: 'asc' },
          select: {
            conversationId: true,
            direction: true,
            eventType: true,
            messageType: true,
            createdAt: true,
          },
        })
      : [];

    const inRangeConvIdSet = new Set(csConversationsInRange.map((c) => c.id));
    const csMessagesInRange = csMessagesAll.filter(
      (m) => inRangeConvIdSet.has(m.conversationId) && m.createdAt <= toDate,
    );
    const convById = new Map(csConversationsAll.map((c) => [c.id, c]));

    const aftersales = aftersalesRaw.filter((a) => inCohort(a.customerId));
    const feedbacks = feedbacksRaw.filter((f) => inCohort(f.userId));

    const paidStatuses = new Set([
      'PAID',
      'PURCHASING',
      'IN_PRODUCTION',
      'FREEZING',
      'SHIPPED',
      'COMPLETED',
      'AFTERSALE',
    ]);
    const suppPaidStatuses = new Set([
      'PAID',
      'PACKING',
      'PACKED',
      'SHIPPED',
      'COMPLETED',
      'AFTERSALE',
    ]);
    const customPaidStatuses = new Set([
      'PAID',
      'SCHEDULED',
      'DESIGNING',
      'DELIVERED',
      'COMPLETED',
      'AFTERSALE',
    ]);

    // Helpers to build chronological StepOccurrence arrays
    const feOcc = (
      list: EventRow[],
      pred: (e: EventRow) => boolean,
    ): StepOccurrence[] => {
      const out: StepOccurrence[] = [];
      for (const e of list) {
        if (!pred(e)) continue;
        out.push({
          actor: resolveActor(e),
          ts: effectiveTimeMs(e),
          sessionId: e.sessionId,
        });
      }
      return out;
    };

    const beOcc = <T>(
      rows: T[],
      pred: (r: T) => boolean,
      actorFn: (r: T) => string,
      tsFn: (r: T) => number,
    ): StepOccurrence[] => {
      const out: StepOccurrence[] = [];
      for (const r of rows) {
        if (!pred(r)) continue;
        out.push({ actor: actorFn(r), ts: tsFn(r), sessionId: null });
      }
      return out;
    };

    // Backend truth occurrences (strictly intersected & time-ordered against Step 0 cohort inside buildChronologicalFunnel!)
    const freshOrderCreatedOcc = beOcc(
      orders,
      (o) => o.type === 'FRESH_FOOD',
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const freshOrderPaidOcc = beOcc(
      orders,
      (o) => o.type === 'FRESH_FOOD' && paidStatuses.has(o.status),
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const tastingCreatedOcc = beOcc(
      orders,
      (o) => o.type === 'TASTING_PACK',
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const tastingPaidOcc = beOcc(
      orders,
      (o) => o.type === 'TASTING_PACK' && paidStatuses.has(o.status),
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const customCreatedOcc = beOcc(
      customOrders,
      () => true,
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const customPaidOcc = beOcc(
      customOrders,
      (o) => customPaidStatuses.has(o.status),
      (o) => `c:${o.customerId}`,
      (o) => o.createdAt.getTime(),
    );
    const suppCreatedOcc = beOcc(
      supplementOrders,
      () => true,
      (o) => `c:${o.userId}`,
      (o) => o.createdAt.getTime(),
    );
    const suppPaidOcc = beOcc(
      supplementOrders,
      (o) => suppPaidStatuses.has(o.status),
      (o) => `c:${o.userId}`,
      (o) => o.createdAt.getTime(),
    );
    const dogsSavedOcc = beOcc(
      dogsCreated,
      () => true,
      (d) => `c:${d.ownerId}`,
      (d) => d.createdAt.getTime(),
    );
    const diyCreatedOcc = beOcc(
      diySheets,
      () => true,
      (d) => `c:${d.userId}`,
      (d) => d.createdAt.getTime(),
    );
    const csInboundOcc: StepOccurrence[] = [
      ...beOcc(
        csConversationsAll,
        (c) => Boolean(c.customerId),
        (c) => `c:${c.customerId}`,
        (c) => (c.lastMessageAt || c.createdAt).getTime(),
      ),
      ...csMessagesAll
        .filter((m) => m.direction === 'INBOUND')
        .map((m): StepOccurrence | null => {
          const conv = convById.get(m.conversationId);
          return conv?.customerId
            ? {
                actor: `c:${conv.customerId}`,
                ts: m.createdAt.getTime(),
                sessionId: null,
              }
            : null;
        })
        .filter((x): x is StepOccurrence => Boolean(x)),
    ];
    const inboxReadOcc = beOcc(
      inboxMessagesAll,
      (m) => m.readAt !== null,
      (m) => `c:${m.customerId}`,
      (m) => (m.readAt || m.createdAt).getTime(),
    );

    const build = (
      funnelKey: string,
      funnelLabel: string,
      stepDefs: ChronologicalStepDef[],
    ) =>
      buildChronologicalFunnel({
        funnelKey,
        label: funnelLabel,
        fromMs,
        toMs,
        sessionEndMsMap,
        stepDefs,
      });

    // All 10 Strict Chronological Cohort Funnels
    const funnels: FunnelMetricSummary[] = [
      // 1. Auth, Phone Bind & Address
      build('auth_address', '① 登录 · 绑手机历史合并 · 收货地址', [
        {
          stepKey: 'login_page_view',
          label: '进入登录页',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/login/index' ||
              e.eventName === 'login_view',
          ),
        },
        {
          stepKey: 'login_done',
          label: '微信一键登录成功',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.eventName === 'login_done',
          ),
        },
        {
          stepKey: 'phone_bind_view',
          label: '进入绑定手机号',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/phone-bind/index' ||
              e.eventName === 'phone_bind_view',
          ),
        },
        {
          stepKey: 'phone_bind_done',
          label: '手机号绑定/合并完成',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.eventName === 'phone_bind_succeeded' ||
              e.eventName === 'phone_bind_merge_confirmed',
          ),
        },
        {
          stepKey: 'address_saved',
          label: '收货地址保存成功',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.eventName === 'address_saved',
          ),
        },
      ]),

      // 2. Dog Profile & Energy Calc
      build('dog_profile', '② 狗狗建档与算饭量', [
        {
          stepKey: 'dog_create_view',
          label: '进入建档页',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/dog-create/index' ||
              e.eventName === 'dog_profile_create_started',
          ),
        },
        {
          stepKey: 'dog_calc_succeeded',
          label: '算出推荐饭量',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.eventName === 'dog_profile_calc_succeeded',
          ),
        },
        {
          stepKey: 'dog_created',
          label: '完成建档（后端真源）',
          source: 'hybrid',
          occurrences: [
            ...feOcc(
              allEventsWithTail,
              (e) =>
                e.eventName === 'dog_profile_submit_succeeded' ||
                e.eventName === 'dog_profile_created' ||
                e.eventName === 'dog_created',
            ),
            ...dogsSavedOcc,
          ],
        },
      ]),

      // 3. Home Search/Filter -> Fresh Food Purchase
      build('fresh_food', '③ 首页搜菜筛选 → 成品鲜食购买', [
        {
          stepKey: 'home_view',
          label: '访问首页橱窗',
          source: 'frontend',
          occurrences: feOcc(events, (e) => e.pagePath === 'pages/home/index'),
        },
        {
          stepKey: 'recipe_detail_view',
          label: '查看食谱详情',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/recipe-detail/index' ||
              e.eventName === 'detail_view',
          ),
        },
        {
          stepKey: 'order_config_or_cart',
          label: '选规格订购 / 进购物车',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/recipe-order/index' ||
              e.pagePath === 'pages/fresh-cart/index' ||
              e.eventName === 'tap_buy',
          ),
        },
        {
          stepKey: 'checkout_view',
          label: '进入确认订单结算',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/checkout/index' ||
              e.eventName === 'checkout_view',
          ),
        },
        {
          stepKey: 'fresh_order_created',
          label: '生成鲜食订单（后端真源）',
          source: 'hybrid',
          occurrences: [
            ...feOcc(
              allEventsWithTail,
              (e) =>
                e.eventName === 'order_submitted' ||
                e.eventName === 'order_created',
            ),
            ...freshOrderCreatedOcc,
          ],
        },
        {
          stepKey: 'fresh_order_paid',
          label: '完成鲜食支付（后端真源）',
          source: 'backend',
          occurrences: freshOrderPaidOcc,
        },
      ]),

      // 4. Tasting Pack
      build('tasting_pack', '④ 试吃装破冰购买', [
        {
          stepKey: 'tasting_list_or_detail',
          label: '进入试吃装列表/详情',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/tasting-pack/list' ||
              e.pagePath === 'pages/tasting-pack/index',
          ),
        },
        {
          stepKey: 'tasting_detail_view',
          label: '查看试吃装详情',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.pagePath === 'pages/tasting-pack/index',
          ),
        },
        {
          stepKey: 'tasting_order_created',
          label: '生成试吃装订单（后端真源）',
          source: 'hybrid',
          occurrences: [
            ...feOcc(
              allEventsWithTail,
              (e) => e.eventName === 'tasting_pack_tap_buy',
            ),
            ...tastingCreatedOcc,
          ],
        },
        {
          stepKey: 'tasting_order_paid',
          label: '完成试吃装支付（后端真源）',
          source: 'backend',
          occurrences: tastingPaidOcc,
        },
      ]),

      // 5. Custom Recipe
      build('custom_recipe', '⑤ 定制食谱下单与交付', [
        {
          stepKey: 'custom_entry_view',
          label: '进入食谱定制页',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) => e.pagePath === 'pages/custom-recipe/index',
          ),
        },
        {
          stepKey: 'custom_confirm_view',
          label: '通过门槛进入确认页',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.pagePath === 'pages/custom-recipe/confirm',
          ),
        },
        {
          stepKey: 'custom_order_created',
          label: '提交定制订单（后端真源）',
          source: 'backend',
          occurrences: customCreatedOcc,
        },
        {
          stepKey: 'custom_order_paid',
          label: '完成定制支付（后端真源）',
          source: 'backend',
          occurrences: customPaidOcc,
        },
        {
          stepKey: 'custom_delivery_viewed',
          label: '打开查看交付食谱',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) => e.pagePath === 'pages/custom-recipe/delivery',
          ),
        },
      ]),

      // 6. Supplement & DIY Recommended Product Dual Conversion
      build('supplement_diy', '⑥ DIY 制作单 → 预分装补剂 / 推荐外链', [
        {
          stepKey: 'diy_sheet_view',
          label: '查看 DIY 制作单',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/diy-sheet/index' ||
              e.pagePath === 'pages/recipe-diy/index',
          ),
        },
        {
          stepKey: 'supplement_or_affiliate_click',
          label: '进预分装补剂页 / 点推荐商品外链',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/supplement-order/index' ||
              e.eventName === 'diy_recommended_product_click',
          ),
        },
        {
          stepKey: 'supplement_order_created',
          label: '生成预分装补剂单（后端真源）',
          source: 'hybrid',
          occurrences: [
            ...suppCreatedOcc,
            ...feOcc(
              allEventsWithTail,
              (e) => e.eventName === 'diy_recommended_product_click',
            ),
          ],
        },
        {
          stepKey: 'supplement_order_paid',
          label: '完成补剂支付 / 外链转化',
          source: 'hybrid',
          occurrences: [
            ...suppPaidOcc,
            ...feOcc(
              allEventsWithTail,
              (e) => e.eventName === 'diy_recommended_product_click',
            ),
          ],
        },
      ]),

      // 7. Health, Weight Plan, AI Scan & Share Viral
      build('health_share', '⑦ 健康工具 · AI 识单 · 分享裂变拉新', [
        {
          stepKey: 'health_or_share_landing',
          label: '进入健康/控重/分享落地页',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/shared-health/index' ||
              e.pagePath === 'pages/weight-goal-plan/share-landing' ||
              e.pagePath === 'pages/weight-goal-plan/index' ||
              e.pagePath === 'pages/dog-profile-health/index' ||
              e.pagePath === 'pages/dog-health/timeline',
          ),
        },
        {
          stepKey: 'health_tool_action',
          label: 'AI 识单 / 建控重计划 / 排敏 / 发起分享',
          source: 'hybrid',
          occurrences: [
            ...feOcc(
              allEventsWithTail,
              (e) =>
                e.eventType === 'AI_SCAN' ||
                e.eventType === 'SHARE_ACTION' ||
                e.eventName === 'weight_plan_created' ||
                e.eventName === 'allergy_trial_started',
            ),
            ...diyCreatedOcc,
          ],
        },
        {
          stepKey: 'health_converted_to_order_or_dog',
          label: '7 天内建档或付费成单',
          source: 'backend',
          occurrences: [
            ...dogsSavedOcc,
            ...freshOrderPaidOcc,
            ...tastingPaidOcc,
            ...customPaidOcc,
          ],
        },
      ]),

      // 8. Me Hub, Tasting -> Full Reorder, Fulfillment & Aftersale
      build('me_fulfillment', '⑧ 「我的」枢纽 · 试吃转正装复购 · 履约售后', [
        {
          stepKey: 'me_or_orders_view',
          label: '进入「我的」或订单列表',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.pagePath === 'pages/me/index' ||
              e.pagePath === 'pages/orders-list/index',
          ),
        },
        {
          stepKey: 'order_detail_view',
          label: '进入订单详情 / 物流提醒',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/order-detail/index' ||
              e.pagePath === 'pages/order-shipping-notice/index' ||
              e.pagePath === 'pages/supplement-order-detail/index' ||
              e.pagePath === 'pages/custom-recipe/order-detail' ||
              e.pagePath === 'pages/favorite-recipes/index',
          ),
        },
        {
          stepKey: 'reorder_or_tasting_upgrade_click',
          label: '试吃勾选转正装 / 再次购买 / 收藏回流',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.pagePath === 'pages/tasting-pack/multi-order' ||
              e.eventName === 'tasting_upgrade_fresh' ||
              e.eventName === 'tasting_upgrade_custom' ||
              e.eventName === 'order_buy_again' ||
              e.eventName === 'favorite_recipe_tap',
          ),
        },
        {
          stepKey: 'reorder_paid',
          label: '复购/升级支付成单（后端真源）',
          source: 'backend',
          occurrences: [...freshOrderPaidOcc, ...customPaidOcc],
        },
      ]),

      // 9. WeCom Customer Service Closed Loop
      build('wecom_cs', '⑨ 企业微信客服「去—聊—回—转单」闭环', [
        {
          stepKey: 'cs_open_click',
          label: '点击唤起企微客服（含游客）',
          source: 'frontend',
          occurrences: feOcc(events, (e) => e.eventName === 'cs_open_click'),
        },
        {
          stepKey: 'cs_conversation_started',
          label: '企微会话实际开口（后端真源）',
          source: 'backend',
          occurrences: csInboundOcc,
        },
        {
          stepKey: 'cs_return_to_miniapp',
          label: '从客服回跳小程序',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              e.eventName === 'cs_return_redirect' ||
              e.pagePath === 'pages/customer-service-entry/index' ||
              e.eventType === 'PAGE_VIEW',
          ),
        },
        {
          stepKey: 'cs_converted_paid',
          label: '7 天内支付成单（后端真源）',
          source: 'backend',
          occurrences: [
            ...freshOrderPaidOcc,
            ...tastingPaidOcc,
            ...customPaidOcc,
            ...suppPaidOcc,
          ],
        },
      ]),

      // 10. 3-Channel Notification Observability & Recall
      build('notification', '⑩ 订阅消息 × 站内信 × 手机日历触达召回', [
        {
          stepKey: 'subscribe_prompt_shown',
          label: '触发订阅/日历提醒授权',
          source: 'frontend',
          occurrences: feOcc(
            events,
            (e) =>
              e.eventType === 'NOTIFICATION_AUTH' ||
              e.eventName === 'subscribe_auth_result' ||
              e.eventName === 'phone_calendar_result',
          ),
        },
        {
          stepKey: 'subscribe_allowed',
          label: '顾客点允许授权',
          source: 'frontend',
          occurrences: feOcc(
            allEventsWithTail,
            (e) =>
              (e.eventName === 'subscribe_auth_result' &&
                e.properties?.result === 'accept') ||
              (e.eventName === 'phone_calendar_result' &&
                e.properties?.result === 'success'),
          ),
        },
        {
          stepKey: 'inbox_or_notice_recalled',
          label: '站内信已读 / 点服务通知回流',
          source: 'hybrid',
          occurrences: [
            ...inboxReadOcc,
            ...feOcc(
              allEventsWithTail,
              (e) =>
                e.entryChannel === 'service_notice' ||
                e.eventName === 'inbox_message_open',
            ),
          ],
        },
      ]),
    ];

    // 4. Friction, Error, Slow Page, Search Zero-Result, Exit Page rankings
    const frictions = this.computeFrictionStats(events, resolveActor);

    // 5. Notification 3-channel detailed matrix
    const notificationStats = this.computeNotificationStats(
      events,
      notifLogs,
      inboxMessagesInRange,
    );

    // 6. WeCom CS detailed stats + cross-diagnosis FAQ topics
    const wecomCsStats = this.computeWecomCsStats(
      events,
      csConversationsInRange,
      csMessagesInRange,
      csFaqKnowledge,
    );

    // 7. Top-level KPIs
    const uniqueActors = new Set(events.map(resolveActor));
    const uniqueCustomers = new Set(
      events.map(resolveCustomerId).filter((x): x is string => Boolean(x)),
    );
    const uniqueSessions = new Set(events.map((e) => e.sessionId));

    return {
      range: {
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        envVersion,
        entryChannel: entryChannel || 'all',
        userType,
      },
      kpis: {
        totalEvents: events.length,
        activeVisitors: uniqueActors.size,
        loggedInCustomers: uniqueCustomers.size,
        sessions: uniqueSessions.size,
        internalExcludedEvents: internalExcludedCount,
        apiErrorCount: events.filter((e) => e.eventName === 'api_error').length,
        uploadErrorCount: events.filter((e) => e.eventType === 'UPLOAD_ERROR')
          .length,
        slowPageCount: events.filter(
          (e) =>
            e.eventName === 'api_slow' ||
            ((e.eventName === 'page_ready' || e.eventName === 'page_view') &&
              (e.durationMs || 0) >= 3000),
        ).length,
        authExpiredCount: events.filter((e) => e.eventType === 'AUTH_EXPIRED')
          .length,
        aftersaleCount: aftersales.length,
        feedbackCount: feedbacks.length,
      },
      funnels,
      frictions,
      notificationStats,
      wecomCsStats,
      entryChannelBreakdown: this.computeEntryChannelBreakdown(
        events,
        resolveActor,
      ),
    };
  }

  async listAnomalySessions(params: {
    from: string;
    to: string;
    envVersion?: string;
    filterType?: string;
    funnelKey?: string;
    pagePath?: string;
    limit?: number;
  }) {
    const { fromDate, toDate } = this.parseRange(params.from, params.to);
    const envVersion = sanitizeEnvVersion(params.envVersion);
    const takeLimit = Math.min(Math.max(Number(params.limit) || 30, 1), 100);

    const anomalyWhere: any = {
      envVersion,
      isInternal: false,
      createdAt: { gte: fromDate, lte: toDate },
    };

    if (params.funnelKey) {
      anomalyWhere.funnelKey = params.funnelKey;
    }
    if (params.pagePath) {
      anomalyWhere.pagePath = params.pagePath;
    }
    if (params.filterType === 'error') {
      anomalyWhere.eventType = {
        in: ['SYSTEM_ERROR', 'UPLOAD_ERROR', 'AUTH_EXPIRED'],
      };
    } else if (params.filterType === 'cs') {
      anomalyWhere.eventType = 'CS_ACTION';
    } else if (params.filterType === 'friction') {
      anomalyWhere.eventType = {
        in: ['FRICTION', 'SEARCH_ACTION', 'AI_SCAN', 'WECHAT_NATIVE'],
      };
    } else {
      anomalyWhere.eventType = {
        in: [
          'SYSTEM_ERROR',
          'UPLOAD_ERROR',
          'AUTH_EXPIRED',
          'FRICTION',
          'CS_ACTION',
          'SEARCH_ACTION',
          'AI_SCAN',
          'WECHAT_NATIVE',
        ],
      };
    }

    const rawTriggerEvents = (await this.prisma.customerTelemetryEvent.findMany({
      where: anomalyWhere,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    })) as EventRow[];

    // Strictly drop happy-path WECHAT_NATIVE / SEARCH_ACTION / AI_SCAN events so paying customers are never marked anomalous
    const triggerEvents = rawTriggerEvents.filter(isRealAnomalyEvent);

    const sessionMap = new Map<
      string,
      {
        sessionId: string;
        visitorId: string | null;
        customerId: string | null;
        entryChannel: string | null;
        appVersion: string | null;
        latestAt: Date;
        anomalyCount: number;
        errorCount: number;
        frictionCount: number;
        csClickCount: number;
        pages: Set<string>;
        highlights: string[];
        dogIds: Set<string>;
        orderIds: Set<string>;
      }
    >();

    for (const ev of triggerEvents) {
      let bucket = sessionMap.get(ev.sessionId);
      if (!bucket) {
        bucket = {
          sessionId: ev.sessionId,
          visitorId: ev.visitorId,
          customerId: ev.customerId,
          entryChannel: ev.entryChannel,
          appVersion: ev.appVersion,
          latestAt: ev.createdAt,
          anomalyCount: 0,
          errorCount: 0,
          frictionCount: 0,
          csClickCount: 0,
          pages: new Set<string>(),
          highlights: [],
          dogIds: new Set<string>(),
          orderIds: new Set<string>(),
        };
        sessionMap.set(ev.sessionId, bucket);
      }
      if (!bucket.customerId && ev.customerId) bucket.customerId = ev.customerId;
      if (!bucket.visitorId && ev.visitorId) bucket.visitorId = ev.visitorId;
      if (ev.pagePath) bucket.pages.add(ev.pagePath);
      if (ev.dogId) bucket.dogIds.add(ev.dogId);
      if (ev.orderId) bucket.orderIds.add(ev.orderId);
      bucket.anomalyCount += 1;
      if (
        ev.eventType === 'SYSTEM_ERROR' ||
        ev.eventType === 'UPLOAD_ERROR' ||
        ev.eventType === 'AUTH_EXPIRED'
      ) {
        bucket.errorCount += 1;
      } else if (ev.eventType === 'CS_ACTION') {
        bucket.csClickCount += 1;
      } else {
        bucket.frictionCount += 1;
      }
      if (bucket.highlights.length < 4) {
        const detail =
          ev.properties?.reason ||
          ev.properties?.field ||
          ev.properties?.endpoint ||
          ev.properties?.keyword ||
          ev.properties?.result ||
          '';
        bucket.highlights.push(
          detail
            ? `${ev.eventName}(${String(detail).slice(0, 32)})`
            : ev.eventName,
        );
      }
    }

    const sorted = Array.from(sessionMap.values())
      .sort(
        (a, b) =>
          b.errorCount * 3 +
          b.anomalyCount -
          (a.errorCount * 3 + a.anomalyCount) ||
          b.latestAt.getTime() - a.latestAt.getTime(),
      )
      .slice(0, takeLimit);

    // Hydrate logged-in customer nickname & dog names for admin inspection
    const customerIds = Array.from(
      new Set(
        sorted.map((s) => s.customerId).filter((x): x is string => Boolean(x)),
      ),
    );
    const [customers, dogs] = customerIds.length
      ? await Promise.all([
          this.prisma.user.findMany({
            where: { id: { in: customerIds } },
            select: { id: true, nickname: true },
          }),
          this.prisma.dog.findMany({
            where: { ownerId: { in: customerIds } },
            select: { id: true, ownerId: true, name: true },
            take: 200,
          }),
        ])
      : [[], []];

    const customerMap = new Map(customers.map((c) => [c.id, c]));
    const dogByUser = new Map<string, Array<{ id: string; name: string }>>();
    for (const d of dogs) {
      const arr = dogByUser.get(d.ownerId) || [];
      arr.push({ id: d.id, name: d.name });
      dogByUser.set(d.ownerId, arr);
    }

    return {
      total: sessionMap.size,
      items: sorted.map((s) => ({
        sessionId: s.sessionId,
        visitorId: s.visitorId,
        customerId: s.customerId,
        customerNickname: s.customerId
          ? customerMap.get(s.customerId)?.nickname || '已登录顾客'
          : null,
        dogs: s.customerId ? dogByUser.get(s.customerId) || [] : [],
        orderIds: Array.from(s.orderIds),
        entryChannel: s.entryChannel || 'direct',
        appVersion: s.appVersion,
        latestAt: s.latestAt.toISOString(),
        anomalyCount: s.anomalyCount,
        errorCount: s.errorCount,
        frictionCount: s.frictionCount,
        csClickCount: s.csClickCount,
        pages: Array.from(s.pages),
        highlights: s.highlights,
      })),
    };
  }

  async getSessionTimeline(sessionId: string) {
    // 取最新 300 条再翻转为正序，避免长会话只看到最老的 300 条旧动作
    const latestDesc = (await this.prisma.customerTelemetryEvent.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: 'desc' }],
      take: 300,
    })) as EventRow[];

    if (latestDesc.length === 0) {
      throw new NotFoundException('未找到该访客会话记录');
    }

    const events = latestDesc.reverse().sort((a, b) => effectiveTimeMs(a) - effectiveTimeMs(b));

    const customerId =
      events.find((e) => e.customerId)?.customerId || null;
    const visitorId = events.find((e) => e.visitorId)?.visitorId || null;
    const firstAt = events[0].createdAt;
    const lastAt = events[events.length - 1].createdAt;

    let customerProfile: {
      id: string;
      nickname: string | null;
      dogs: Array<{ id: string; name: string; currentWeightKg: number }>;
      recentOrders: Array<{
        id: string;
        orderNo: string | null;
        type: string;
        status: string;
        createdAt: string;
      }>;
      recentCustomOrders: Array<{
        id: string;
        orderId: string;
        status: string;
        createdAt: string;
      }>;
      recentSupplementOrders: Array<{
        id: string;
        orderNo: string;
        status: string;
        createdAt: string;
      }>;
    } | null = null;

    if (customerId) {
      const windowStart = new Date(firstAt.getTime() - 24 * 60 * 60 * 1000);
      const windowEnd = new Date(lastAt.getTime() + ATTRIBUTION_WINDOW_MS);

      const [user, dogs, orders, customOrders, suppOrders] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: customerId },
          select: { id: true, nickname: true },
        }),
        this.prisma.dog.findMany({
          where: { ownerId: customerId },
          select: { id: true, name: true, currentWeightKg: true },
          take: 10,
        }),
        this.prisma.order.findMany({
          where: {
            customerId,
            isSelfUse: false,
            createdAt: { gte: windowStart, lte: windowEnd },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderNo: true,
            type: true,
            status: true,
            createdAt: true,
          },
        }),
        this.prisma.customRecipeOrder.findMany({
          where: {
            customerId,
            createdAt: { gte: windowStart, lte: windowEnd },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderId: true,
            status: true,
            createdAt: true,
          },
        }),
        this.prisma.supplementOrder.findMany({
          where: {
            userId: customerId,
            createdAt: { gte: windowStart, lte: windowEnd },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderNo: true,
            status: true,
            createdAt: true,
          },
        }),
      ]);

      customerProfile = {
        id: customerId,
        nickname: user?.nickname || '已登录顾客',
        dogs: dogs.map((d) => ({
          id: d.id,
          name: d.name,
          currentWeightKg: Number(d.currentWeightKg || 0),
        })),
        recentOrders: orders.map((o) => ({
          id: o.id,
          orderNo: o.orderNo,
          type: o.type,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
        })),
        recentCustomOrders: customOrders.map((o) => ({
          id: o.id,
          orderId: o.orderId,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
        })),
        recentSupplementOrders: suppOrders.map((o) => ({
          id: o.id,
          orderNo: o.orderNo,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
        })),
      };
    }

    return {
      sessionId,
      visitorId,
      customerId,
      envVersion: events[0].envVersion,
      appVersion: events.find((e) => e.appVersion)?.appVersion || null,
      entryChannel: events.find((e) => e.entryChannel)?.entryChannel || 'direct',
      startedAt: firstAt.toISOString(),
      endedAt: lastAt.toISOString(),
      eventCount: events.length,
      customerProfile,
      events: events.map((e) => ({
        id: e.id,
        time: new Date(effectiveTimeMs(e)).toISOString(),
        eventType: e.eventType,
        eventName: e.eventName,
        funnelKey: e.funnelKey,
        stepKey: e.stepKey,
        pagePath: e.pagePath,
        prevPagePath: e.prevPagePath,
        durationMs: e.durationMs,
        recipeId: e.recipeId,
        dogId: e.dogId,
        orderId: e.orderId,
        properties: e.properties,
      })),
    };
  }

  private computeFrictionStats(
    events: EventRow[],
    resolveActor: (e: EventRow) => string,
  ) {
    const countMap = (
      list: EventRow[],
      keyFn: (e: EventRow) => string | null,
    ) => {
      const m = new Map<
        string,
        { count: number; actors: Set<string>; pagePath: string | null }
      >();
      for (const e of list) {
        const key = keyFn(e);
        if (!key) continue;
        const item = m.get(key) || {
          count: 0,
          actors: new Set<string>(),
          pagePath: e.pagePath,
        };
        item.count += 1;
        item.actors.add(resolveActor(e));
        m.set(key, item);
      }
      return Array.from(m.entries())
        .map(([key, v]) => ({
          key,
          pagePath: v.pagePath,
          count: v.count,
          uniqueUsers: v.actors.size,
        }))
        .sort((a, b) => b.uniqueUsers - a.uniqueUsers || b.count - a.count)
        .slice(0, 12);
    };

    // Last page per session (exit page)
    const lastPageBySession = new Map<
      string,
      { pagePath: string; actor: string }
    >();
    for (const e of events) {
      if (
        e.pagePath &&
        (e.eventType === 'PAGE_VIEW' || e.eventType === 'PAGE_LEAVE')
      ) {
        lastPageBySession.set(e.sessionId, {
          pagePath: e.pagePath,
          actor: resolveActor(e),
        });
      }
    }
    const exitCounts = new Map<
      string,
      { sessions: number; actors: Set<string> }
    >();
    for (const { pagePath, actor } of lastPageBySession.values()) {
      const cur = exitCounts.get(pagePath) || {
        sessions: 0,
        actors: new Set<string>(),
      };
      cur.sessions += 1;
      cur.actors.add(actor);
      exitCounts.set(pagePath, cur);
    }
    const topExitPages = Array.from(exitCounts.entries())
      .map(([pagePath, v]) => ({
        pagePath,
        sessions: v.sessions,
        uniqueUsers: v.actors.size,
      }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 10);

    const searchTotal = events.filter(
      (e) =>
        e.eventName === 'home_search_executed' ||
        e.eventName === 'home_filter_applied',
    ).length;
    const searchZeroTotal = events.filter(
      (e) => e.eventName === 'home_search_zero_result',
    ).length;

    return {
      searchSummary: {
        totalSearches: searchTotal,
        zeroResultSearches: searchZeroTotal,
        zeroResultRate: roundPct(
          searchZeroTotal,
          Math.max(searchTotal, searchZeroTotal),
        ),
      },
      topApiErrors: countMap(
        events.filter((e) => e.eventName === 'api_error'),
        (e) =>
          `${e.properties?.method || 'REQ'} ${e.properties?.endpoint || e.pagePath || 'unknown'} [${e.properties?.statusCode || e.properties?.code || 'ERR'}]`,
      ),
      topUploadErrors: countMap(
        events.filter((e) => e.eventType === 'UPLOAD_ERROR'),
        (e) =>
          `${e.properties?.endpoint || e.pagePath || 'upload'} [${e.properties?.reason || 'fail'}]`,
      ),
      topSlowPages: countMap(
        events.filter(
          (e) =>
            e.eventName === 'api_slow' ||
            ((e.eventName === 'page_ready' || e.eventName === 'page_view') &&
              (e.durationMs || 0) >= 3000),
        ),
        (e) => e.pagePath || String(e.properties?.endpoint || 'unknown'),
      ),
      topFrictionSignals: countMap(
        events.filter((e) => e.eventType === 'FRICTION'),
        (e) => {
          const extra =
            e.properties?.field ||
            e.properties?.alertType ||
            e.properties?.target ||
            e.properties?.reason ||
            '';
          return extra ? `${e.eventName}:${extra}` : e.eventName;
        },
      ),
      topZeroResultSearches: countMap(
        events.filter((e) => e.eventName === 'home_search_zero_result'),
        (e) => String(e.properties?.keyword || '').trim() || null,
      ),
      topWechatNativeFailures: countMap(
        events.filter(
          (e) =>
            e.eventType === 'WECHAT_NATIVE' &&
            e.properties?.result &&
            e.properties?.result !== 'success',
        ),
        (e) => `${e.eventName}:${e.properties?.result}`,
      ),
      topAiScanSignals: countMap(
        events.filter((e) => e.eventType === 'AI_SCAN'),
        (e) => `${e.eventName}:${e.properties?.scanType || 'doc'}`,
      ),
      topExitPages,
    };
  }

  private computeNotificationStats(
    events: EventRow[],
    notifLogs: Array<{
      channel: string;
      scene: string;
      status: string;
      errorCode: string | null;
      customerId: string | null;
    }>,
    inboxMessages: Array<{
      category: string;
      readAt: Date | null;
    }>,
  ) {
    const authEvents = events.filter(
      (e) => e.eventName === 'subscribe_auth_result',
    );
    const authAccept = authEvents.filter(
      (e) => e.properties?.result === 'accept',
    ).length;
    const authReject = authEvents.filter(
      (e) => e.properties?.result === 'reject',
    ).length;
    const authBan = authEvents.filter(
      (e) => e.properties?.result === 'ban',
    ).length;
    const authMainOff = authEvents.filter(
      (e) => e.properties?.result === 'main_switch_off',
    ).length;

    const calEvents = events.filter(
      (e) => e.eventName === 'phone_calendar_result',
    );
    const calSuccess = calEvents.filter(
      (e) => e.properties?.result === 'success',
    ).length;
    const calCancel = calEvents.filter(
      (e) => e.properties?.result === 'cancel',
    ).length;

    const subscribeLogs = notifLogs.filter((l) => l.channel === 'SUBSCRIBE');
    const bySceneMap = new Map<
      string,
      { total: number; sent: number; skippedUnsubscribed: number; failed: number }
    >();
    for (const log of subscribeLogs) {
      const cur = bySceneMap.get(log.scene) || {
        total: 0,
        sent: 0,
        skippedUnsubscribed: 0,
        failed: 0,
      };
      cur.total += 1;
      if (log.status === 'SENT' || log.status === 'MOCK_SENT') cur.sent += 1;
      else if (log.status === 'SKIPPED_UNSUBSCRIBED')
        cur.skippedUnsubscribed += 1;
      else cur.failed += 1;
      bySceneMap.set(log.scene, cur);
    }

    const inboxTotal = inboxMessages.length;
    const inboxRead = inboxMessages.filter((m) => m.readAt !== null).length;

    return {
      frontendSubscribeAuth: {
        total: authEvents.length,
        accept: authAccept,
        reject: authReject,
        ban: authBan,
        mainSwitchOff: authMainOff,
        acceptRate: roundPct(authAccept, authEvents.length),
      },
      phoneCalendarAuth: {
        total: calEvents.length,
        success: calSuccess,
        cancel: calCancel,
        successRate: roundPct(calSuccess, calEvents.length),
      },
      backendSubscribeDelivery: {
        totalAttempted: subscribeLogs.length,
        sent: subscribeLogs.filter(
          (l) => l.status === 'SENT' || l.status === 'MOCK_SENT',
        ).length,
        skippedUnsubscribed: subscribeLogs.filter(
          (l) => l.status === 'SKIPPED_UNSUBSCRIBED',
        ).length,
        failed: subscribeLogs.filter((l) => l.status === 'FAILED').length,
        byScene: Array.from(bySceneMap.entries()).map(([scene, s]) => ({
          scene,
          ...s,
          deliveryRate: roundPct(s.sent, s.total),
        })),
      },
      inboxMessages: {
        totalSent: inboxTotal,
        readCount: inboxRead,
        unreadCount: inboxTotal - inboxRead,
        readRate: roundPct(inboxRead, inboxTotal),
      },
      recallVisits: {
        fromServiceNotice: events.filter(
          (e) => e.entryChannel === 'service_notice',
        ).length,
        fromInboxClick: events.filter(
          (e) => e.eventName === 'inbox_message_open',
        ).length,
      },
    };
  }

  private computeWecomCsStats(
    events: EventRow[],
    conversations: Array<{
      id: string;
      customerId: string | null;
      sourceType: string;
      sourcePath: string | null;
      status: string;
      lastMessageAt: Date | null;
    }>,
    messages: Array<{
      conversationId: string;
      direction: string;
      eventType: string | null;
      messageType: string | null;
      createdAt: Date;
    }>,
    faqKnowledge: Array<{
      title: string;
      hitCount: number;
      sourceSummary: string | null;
    }>,
  ) {
    const csClicks = events.filter((e) => e.eventName === 'cs_open_click');
    const guestClicks = csClicks.filter((e) => !e.customerId).length;
    const clickByPageMap = new Map<string, number>();
    for (const ev of csClicks) {
      const p = ev.pagePath || 'unknown';
      clickByPageMap.set(p, (clickByPageMap.get(p) || 0) + 1);
    }

    const inboundConvIds = new Set(
      messages
        .filter((m) => m.direction === 'INBOUND')
        .map((m) => m.conversationId),
    );
    const friendConvIds = new Set(
      messages
        .filter(
          (m) =>
            m.eventType === 'ADD_WECOM_FRIEND' ||
            (m.messageType === 'msgmenu' && m.direction === 'INBOUND'),
        )
        .map((m) => m.conversationId),
    );
    const friendQrMenuClicks = messages.filter(
      (m) =>
        m.eventType === 'ADD_WECOM_FRIEND' ||
        (m.messageType === 'msgmenu' && m.direction === 'INBOUND'),
    ).length;

    // 仅统计仍未关闭/未结案、未转加企微好友且最后一条是顾客来信（超过 48h 无法再触达）的真实断联风险会话
    const latestMsgByConv = new Map<
      string,
      { direction: string; createdAt: Date }
    >();
    for (const m of messages) {
      const prev = latestMsgByConv.get(m.conversationId);
      if (!prev || m.createdAt > prev.createdAt) {
        latestMsgByConv.set(m.conversationId, {
          direction: m.direction,
          createdAt: m.createdAt,
        });
      }
    }

    const closedStatuses = new Set(['CLOSED', 'RESOLVED', 'ARCHIVED']);
    const now = Date.now();
    const expired48hRisk = conversations.filter((c) => {
      if (closedStatuses.has(String(c.status || '').toUpperCase())) {
        return false;
      }
      if (friendConvIds.has(c.id)) return false;
      const latestMsg = latestMsgByConv.get(c.id);
      if (latestMsg && latestMsg.direction !== 'INBOUND') {
        return false;
      }
      const refTime = latestMsg?.createdAt || c.lastMessageAt;
      if (!refTime) return false;
      return now - refTime.getTime() > 48 * 60 * 60 * 1000;
    }).length;

    const sourceTypeCounts = new Map<string, number>();
    for (const c of conversations) {
      const key = c.sourceType || 'GENERAL';
      sourceTypeCounts.set(key, (sourceTypeCounts.get(key) || 0) + 1);
    }

    return {
      totalClicks: csClicks.length,
      guestPreSalesClicks: guestClicks,
      openFailedCount: events.filter((e) => e.eventName === 'cs_open_failed')
        .length,
      returnRedirectCount: events.filter(
        (e) => e.eventName === 'cs_return_redirect',
      ).length,
      conversationsCreated: conversations.length,
      conversationsWithInboundMessage: inboundConvIds.size,
      addWecomFriendClicks: friendQrMenuClicks,
      expired48hConversations: expired48hRisk,
      topClickPages: Array.from(clickByPageMap.entries())
        .map(([pagePath, count]) => ({ pagePath, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8),
      sourceBreakdown: Array.from(sourceTypeCounts.entries())
        .map(([sourceType, count]) => ({ sourceType, count }))
        .sort((a, b) => b.count - a.count),
      topFaqTopics: faqKnowledge.map((k) => ({
        title: k.title,
        hitCount: k.hitCount,
        sourceSummary: k.sourceSummary,
      })),
    };
  }

  private computeEntryChannelBreakdown(
    events: EventRow[],
    resolveActor: (e: EventRow) => string,
  ) {
    const channelMap = new Map<string, Set<string>>();
    for (const e of events) {
      const ch = e.entryChannel || 'direct';
      const set = channelMap.get(ch) || new Set<string>();
      set.add(resolveActor(e));
      channelMap.set(ch, set);
    }
    return Array.from(channelMap.entries())
      .map(([entryChannel, actors]) => ({
        entryChannel,
        uniqueUsers: actors.size,
      }))
      .sort((a, b) => b.uniqueUsers - a.uniqueUsers);
  }

  private parseRange(from: string, to: string) {
    const now = new Date();
    const defaultFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const fromDate =
      from && !Number.isNaN(Date.parse(from)) ? new Date(from) : defaultFrom;
    const toDate = to && !Number.isNaN(Date.parse(to)) ? new Date(to) : now;
    const attributedEnd = new Date(
      Math.min(toDate.getTime() + ATTRIBUTION_WINDOW_MS, Date.now() + 60_000),
    );
    return { fromDate, toDate, attributedEnd };
  }
}
