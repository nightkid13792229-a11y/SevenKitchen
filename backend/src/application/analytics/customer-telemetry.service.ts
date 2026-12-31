import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CUSTOMER_TEST_USER_ID,
  MAX_BATCH_SIZE,
  isStaffPagePath,
  normalizePagePath,
  sanitizeEnvVersion,
  sanitizeEventName,
  sanitizeEventType,
  sanitizeFunnelKey,
  sanitizeProperties,
  sanitizeShortString,
} from './telemetry-contract';

export interface TelemetryEventInput {
  sessionId?: string | null;
  visitorId?: string | null;
  eventType?: string | null;
  eventName?: string | null;
  funnelKey?: string | null;
  stepKey?: string | null;
  pagePath?: string | null;
  prevPagePath?: string | null;
  entryChannel?: string | null;
  envVersion?: string | null;
  appVersion?: string | null;
  durationMs?: number | null;
  recipeId?: string | null;
  dogId?: string | null;
  orderId?: string | null;
  customerTestMode?: boolean | null;
  properties?: Record<string, unknown> | null;
  clientTime?: string | number | null;
}

export interface TelemetryActorContext {
  customerId: string | null;
  tokenRole: string | null;
  clientIp: string | null;
}

export interface IngestBatchResult {
  accepted: number;
  dropped: number;
  rateLimited: boolean;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const IP_WINDOW_MS = 60_000;
const IP_MAX_BATCHES_PER_MIN = 120;
const SESSION_WINDOW_MS = 60_000;
const SESSION_MAX_EVENTS_PER_MIN = 180;
const ROLE_CACHE_TTL_MS = 5 * 60_000;
const MAX_RATE_BUCKETS = 5_000;
const MAX_TAINTED_KEYS = 5_000;

@Injectable()
export class CustomerTelemetryService {
  private readonly logger = new Logger(CustomerTelemetryService.name);
  private readonly ipBuckets = new Map<string, RateBucket>();
  private readonly sessionBuckets = new Map<string, RateBucket>();
  private readonly userInternalCache = new Map<
    string,
    { isInternal: boolean; expiresAt: number }
  >();
  private readonly taintedSessions = new Set<string>();
  private readonly taintedVisitors = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  async ingestBatch(
    rawEvents: TelemetryEventInput[],
    actor: TelemetryActorContext,
  ): Promise<IngestBatchResult> {
    if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
      return { accepted: 0, dropped: 0, rateLimited: false };
    }

    const ipKey = actor.clientIp || 'unknown';
    if (!this.consumeRate(this.ipBuckets, ipKey, 1, IP_WINDOW_MS, IP_MAX_BATCHES_PER_MIN)) {
      return { accepted: 0, dropped: rawEvents.length, rateLimited: true };
    }

    const capped = rawEvents.slice(0, MAX_BATCH_SIZE);
    let dropped = rawEvents.length - capped.length;

    const actorIsInternal = await this.resolveActorIsInternal(
      actor.customerId,
      actor.tokenRole,
    );

    const rows: Prisma.CustomerTelemetryEventCreateManyInput[] = [];
    const sessionsToTaint = new Set<string>();
    const visitorsToTaint = new Set<string>();

    for (const item of capped) {
      if (!item || typeof item !== 'object') {
        dropped += 1;
        continue;
      }

      const sessionId = sanitizeShortString(item.sessionId, 80);
      const visitorId = sanitizeShortString(item.visitorId, 80);
      const eventType = sanitizeEventType(item.eventType);
      const eventName = sanitizeEventName(item.eventName);
      const pagePath = normalizePagePath(item.pagePath);

      if (!sessionId || !eventType || !eventName) {
        dropped += 1;
        continue;
      }

      if (isStaffPagePath(pagePath)) {
        dropped += 1;
        continue;
      }

      if (
        !this.consumeRate(
          this.sessionBuckets,
          sessionId,
          1,
          SESSION_WINDOW_MS,
          SESSION_MAX_EVENTS_PER_MIN,
        )
      ) {
        dropped += 1;
        continue;
      }

      const isInternal =
        actorIsInternal ||
        Boolean(item.customerTestMode) ||
        this.taintedSessions.has(sessionId) ||
        Boolean(visitorId && this.taintedVisitors.has(visitorId));

      if (isInternal) {
        sessionsToTaint.add(sessionId);
        if (visitorId) visitorsToTaint.add(visitorId);
      }

      const durationMs =
        typeof item.durationMs === 'number' &&
        Number.isFinite(item.durationMs) &&
        item.durationMs >= 0
          ? Math.min(Math.round(item.durationMs), 3_600_000)
          : null;

      const parsedClientTime = this.parseClientTime(item.clientTime);
      const sanitizedProps = sanitizeProperties(item.properties);

      rows.push({
        sessionId,
        visitorId,
        customerId: actor.customerId,
        eventType,
        eventName,
        funnelKey: sanitizeFunnelKey(item.funnelKey),
        stepKey: sanitizeShortString(item.stepKey, 60),
        pagePath,
        prevPagePath: normalizePagePath(item.prevPagePath),
        entryChannel: sanitizeShortString(item.entryChannel, 40),
        envVersion: sanitizeEnvVersion(item.envVersion),
        appVersion: sanitizeShortString(item.appVersion, 40),
        durationMs,
        isInternal,
        recipeId: sanitizeShortString(item.recipeId, 64),
        dogId: sanitizeShortString(item.dogId, 64),
        orderId: sanitizeShortString(item.orderId, 64),
        properties:
          sanitizedProps === null
            ? Prisma.JsonNull
            : (sanitizedProps as Prisma.InputJsonValue),
        clientTime: parsedClientTime,
      });
    }

    if (rows.length === 0) {
      return { accepted: 0, dropped, rateLimited: false };
    }

    try {
      await this.prisma.customerTelemetryEvent.createMany({ data: rows });

      // Retroactively taint earlier anonymous events of any session/visitor identified as internal/staff/test-mode
      if (sessionsToTaint.size > 0 || visitorsToTaint.size > 0) {
        const sessionList = Array.from(sessionsToTaint);
        const visitorList = Array.from(visitorsToTaint);
        for (const sid of sessionList) {
          this.addToBoundedSet(this.taintedSessions, sid, MAX_TAINTED_KEYS);
        }
        for (const vid of visitorList) {
          this.addToBoundedSet(this.taintedVisitors, vid, MAX_TAINTED_KEYS);
        }
        const orClauses: Prisma.CustomerTelemetryEventWhereInput[] = [];
        if (sessionList.length > 0) {
          orClauses.push({ sessionId: { in: sessionList } });
        }
        if (visitorList.length > 0) {
          orClauses.push({ visitorId: { in: visitorList } });
        }
        await this.prisma.customerTelemetryEvent
          .updateMany({
            where: {
              isInternal: false,
              OR: orClauses,
            },
            data: { isInternal: true },
          })
          .catch(() => undefined);
      }

      return { accepted: rows.length, dropped, rateLimited: false };
    } catch (error) {
      this.logger.warn(
        `Failed to persist telemetry batch (${rows.length} events): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { accepted: 0, dropped: rawEvents.length, rateLimited: false };
    }
  }

  /**
   * 兼容尚未升级的老版本小程序：旧埋点接口写入原表的同时，静默镜像一份到统一事件表。
   */
  async mirrorLegacyEvent(input: {
    sessionId?: string | null;
    customerId?: string | null;
    eventName: string;
    funnelKey: string;
    stepKey?: string | null;
    recipeId?: string | null;
    dogId?: string | null;
    orderId?: string | null;
    entryChannel?: string | null;
    properties?: Record<string, unknown> | null;
  }): Promise<void> {
    const sid =
      sanitizeShortString(input.sessionId, 80) ||
      (input.customerId ? `legacy_${input.customerId.slice(0, 32)}` : 'legacy_anon');
    await this.ingestBatch(
      [
        {
          sessionId: sid,
          eventType: 'FUNNEL_STEP',
          eventName: input.eventName,
          funnelKey: input.funnelKey,
          stepKey: input.stepKey ?? null,
          entryChannel: input.entryChannel ?? null,
          recipeId: input.recipeId ?? null,
          dogId: input.dogId ?? null,
          orderId: input.orderId ?? null,
          properties: input.properties ?? null,
          envVersion: 'release',
        },
      ],
      {
        customerId: input.customerId ?? null,
        tokenRole: null,
        clientIp: 'legacy_mirror',
      },
    ).catch(() => undefined);
  }

  async resolveActorIsInternal(
    customerId: string | null,
    tokenRole: string | null,
  ): Promise<boolean> {
    if (tokenRole && (tokenRole === 'STAFF' || tokenRole === 'ADMIN')) {
      return true;
    }
    if (!customerId) return false;
    if (customerId === CUSTOMER_TEST_USER_ID) return true;

    const now = Date.now();
    const cached = this.userInternalCache.get(customerId);
    if (cached && cached.expiresAt > now) {
      return cached.isInternal;
    }

    try {
      const user = await this.prisma.user.findUnique({
        where: { id: customerId },
        select: { role: true },
      });
      const isInternal =
        user?.role === 'STAFF' || user?.role === 'ADMIN';
      this.userInternalCache.set(customerId, {
        isInternal,
        expiresAt: now + ROLE_CACHE_TTL_MS,
      });
      if (this.userInternalCache.size > 4000) {
        this.userInternalCache.clear();
      }
      return isInternal;
    } catch {
      return false;
    }
  }

  private consumeRate(
    store: Map<string, RateBucket>,
    key: string,
    delta: number,
    windowMs: number,
    limit: number,
  ): boolean {
    const now = Date.now();
    const existing = store.get(key);
    if (existing && existing.resetAt > now) {
      if (existing.count + delta > limit) {
        return false;
      }
      existing.count += delta;
      return true;
    }

    if (existing) {
      store.delete(key);
    }

    // O(1) amortized FIFO eviction when map reaches capacity (never O(N) full scan on flood)
    while (store.size >= MAX_RATE_BUCKETS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }

    store.set(key, { count: delta, resetAt: now + windowMs });
    return delta <= limit;
  }

  private addToBoundedSet(target: Set<string>, value: string, maxSize: number) {
    if (target.has(value)) {
      target.delete(value);
    } else if (target.size >= maxSize) {
      const oldest = target.values().next().value;
      if (oldest !== undefined) target.delete(oldest);
    }
    target.add(value);
  }

  private parseClientTime(raw?: string | number | null): Date | null {
    if (raw === undefined || raw === null) return null;
    const ms =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string'
          ? Date.parse(raw)
          : NaN;
    if (!Number.isFinite(ms)) return null;
    const now = Date.now();
    // Guard against wildly skewed client clocks (> 24h drift)
    if (Math.abs(now - ms) > 24 * 60 * 60 * 1000) return null;
    return new Date(ms);
  }
}
