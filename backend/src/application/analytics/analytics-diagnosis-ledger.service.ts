import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { sanitizeEnvVersion, sanitizeFunnelKey } from './telemetry-contract';

export interface CreateOptimizationItemInput {
  dedupeKey?: string | null;
  funnelKey: string;
  priority?: 'P0' | 'P1' | 'P2';
  category?: string;
  title: string;
  problemSummary: string;
  evidence?: Record<string, unknown> | null;
  proposedAction: string;
  baselineMetrics?: Record<string, unknown> | null;
}

export interface CreateDiagnosisReportInput {
  periodStart: string;
  periodEnd: string;
  envVersion?: string;
  title: string;
  executiveSummary: string;
  reportMarkdown: string;
  metricsSnapshot?: Record<string, unknown> | null;
  previousShipReviews?: Array<Record<string, unknown>> | null;
  source?: string;
  createdBy?: string | null;
  items?: CreateOptimizationItemInput[];
}

export interface UpdateOptimizationItemInput {
  status?: 'OPEN' | 'ADOPTED' | 'SHIPPED' | 'DISMISSED' | 'MONITORING';
  decisionNote?: string | null;
  shippedAt?: string | null;
  shippedAppVersion?: string | null;
  verifiedOutcome?: Record<string, unknown> | null;
}

const VALID_ITEM_STATUSES = new Set([
  'OPEN',
  'ADOPTED',
  'SHIPPED',
  'DISMISSED',
  'MONITORING',
]);

@Injectable()
export class AnalyticsDiagnosisLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async createReport(input: CreateDiagnosisReportInput) {
    const title = String(input.title || '').trim();
    const executiveSummary = String(input.executiveSummary || '').trim();
    const reportMarkdown = String(input.reportMarkdown || '').trim();
    if (!title || !executiveSummary || !reportMarkdown) {
      throw new BadRequestException('title、executiveSummary、reportMarkdown 均为必填');
    }

    const periodStart = new Date(input.periodStart);
    const periodEnd = new Date(input.periodEnd);
    if (
      Number.isNaN(periodStart.getTime()) ||
      Number.isNaN(periodEnd.getTime())
    ) {
      throw new BadRequestException('periodStart / periodEnd 时间格式无效');
    }

    const envVersion = sanitizeEnvVersion(input.envVersion);

    // Fetch existing DISMISSED dedupeKeys so we never re-open dismissed items
    const incomingItems = Array.isArray(input.items)
      ? input.items.slice(0, 8)
      : [];
    const dedupeKeys = incomingItems
      .map((i) => String(i.dedupeKey || '').trim())
      .filter(Boolean);

    const existingByKey = dedupeKeys.length
      ? await this.prisma.analyticsOptimizationItem.findMany({
          where: { dedupeKey: { in: dedupeKeys } },
          orderBy: { createdAt: 'desc' },
        })
      : [];

    const dismissedKeys = new Set(
      existingByKey
        .filter((x) => x.status === 'DISMISSED')
        .map((x) => x.dedupeKey as string),
    );
    const openOrAdoptedKeyMap = new Map(
      existingByKey
        .filter((x) => x.status === 'OPEN' || x.status === 'ADOPTED')
        .map((x) => [x.dedupeKey as string, x]),
    );

    const report = await this.prisma.analyticsDiagnosisReport.create({
      data: {
        periodStart,
        periodEnd,
        envVersion,
        title: title.slice(0, 200),
        executiveSummary,
        reportMarkdown,
        metricsSnapshot: input.metricsSnapshot
          ? (input.metricsSnapshot as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        previousShipReviews: input.previousShipReviews
          ? (input.previousShipReviews as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        source: String(input.source || 'EXTERNAL_AGENT').slice(0, 30),
        createdBy: input.createdBy || null,
      },
    });

    const createdItems = [];
    const skippedDismissedKeys: string[] = [];

    for (const item of incomingItems) {
      const dedupeKey = String(item.dedupeKey || '').trim().slice(0, 120) || null;
      if (dedupeKey && dismissedKeys.has(dedupeKey)) {
        skippedDismissedKeys.push(dedupeKey);
        continue;
      }

      const funnelKey = sanitizeFunnelKey(item.funnelKey) || 'fresh_food';
      const priority =
        item.priority === 'P0' || item.priority === 'P2' ? item.priority : 'P1';

      // If an identical OPEN/ADOPTED item already exists, update its evidence without detaching it from its original report
      if (dedupeKey && openOrAdoptedKeyMap.has(dedupeKey)) {
        const existing = openOrAdoptedKeyMap.get(dedupeKey)!;
        const mergedEvidence: Record<string, unknown> = {
          ...(existing.evidence && typeof existing.evidence === 'object' && !Array.isArray(existing.evidence)
            ? (existing.evidence as Record<string, unknown>)
            : {}),
          ...(item.evidence && typeof item.evidence === 'object'
            ? item.evidence
            : {}),
          lastSeenReportId: report.id,
        };
        const updated = await this.prisma.analyticsOptimizationItem.update({
          where: { id: existing.id },
          data: {
            priority,
            title: String(item.title || existing.title).slice(0, 200),
            problemSummary: String(
              item.problemSummary || existing.problemSummary,
            ),
            proposedAction: String(
              item.proposedAction || existing.proposedAction,
            ),
            evidence: mergedEvidence as Prisma.InputJsonValue,
            baselineMetrics: item.baselineMetrics
              ? (item.baselineMetrics as Prisma.InputJsonValue)
              : undefined,
          },
        });
        createdItems.push(updated);
        continue;
      }

      const created = await this.prisma.analyticsOptimizationItem.create({
        data: {
          reportId: report.id,
          dedupeKey,
          funnelKey,
          priority,
          category: String(item.category || 'EXPERIENCE').slice(0, 30),
          title: String(item.title || '待优化事项').slice(0, 200),
          problemSummary: String(item.problemSummary || ''),
          evidence: item.evidence
            ? (item.evidence as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          proposedAction: String(item.proposedAction || ''),
          baselineMetrics: item.baselineMetrics
            ? (item.baselineMetrics as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          status: 'OPEN',
        },
      });
      createdItems.push(created);
    }

    return {
      report,
      items: createdItems,
      skippedDismissedKeys,
    };
  }

  async listReports(params: { envVersion?: string; limit?: number }) {
    const take = Math.min(Math.max(Number(params.limit) || 20, 1), 100);
    const where = params.envVersion
      ? { envVersion: sanitizeEnvVersion(params.envVersion) }
      : {};

    const items = await this.prisma.analyticsDiagnosisReport.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        items: {
          orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });
    return { items };
  }

  async getReport(id: string) {
    const report = await this.prisma.analyticsDiagnosisReport.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }],
        },
      },
    });
    if (!report) {
      throw new NotFoundException('诊断报告不存在');
    }
    return report;
  }

  async listOptimizationItems(params: {
    status?: string;
    funnelKey?: string;
    limit?: number;
  }) {
    const take = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
    const where: Prisma.AnalyticsOptimizationItemWhereInput = {};
    if (params.status && VALID_ITEM_STATUSES.has(params.status)) {
      where.status = params.status;
    }
    if (params.funnelKey) {
      where.funnelKey = params.funnelKey;
    }

    const items = await this.prisma.analyticsOptimizationItem.findMany({
      where,
      orderBy: [{ status: 'asc' }, { priority: 'asc' }, { updatedAt: 'desc' }],
      take,
    });
    return { items };
  }

  async updateOptimizationItem(id: string, input: UpdateOptimizationItemInput) {
    const existing = await this.prisma.analyticsOptimizationItem.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('优化台账记录不存在');
    }

    if (input.status && !VALID_ITEM_STATUSES.has(input.status)) {
      throw new BadRequestException(`无效状态: ${input.status}`);
    }

    const data: Prisma.AnalyticsOptimizationItemUpdateInput = {};
    if (input.status !== undefined) {
      data.status = input.status;
      if (input.status === 'SHIPPED' && !existing.shippedAt && !input.shippedAt) {
        data.shippedAt = new Date();
      }
    }
    if (input.decisionNote !== undefined) {
      data.decisionNote = input.decisionNote;
    }
    if (input.shippedAt !== undefined) {
      if (!input.shippedAt) {
        data.shippedAt = null;
      } else {
        const parsedShipped = new Date(input.shippedAt);
        if (Number.isNaN(parsedShipped.getTime())) {
          throw new BadRequestException('shippedAt 时间格式无效');
        }
        data.shippedAt = parsedShipped;
      }
    }
    if (input.shippedAppVersion !== undefined) {
      data.shippedAppVersion = input.shippedAppVersion
        ? String(input.shippedAppVersion).slice(0, 40)
        : null;
    }
    if (input.verifiedOutcome !== undefined) {
      data.verifiedOutcome = input.verifiedOutcome
        ? (input.verifiedOutcome as Prisma.InputJsonValue)
        : Prisma.JsonNull;
    }

    return this.prisma.analyticsOptimizationItem.update({
      where: { id },
      data,
    });
  }
}
