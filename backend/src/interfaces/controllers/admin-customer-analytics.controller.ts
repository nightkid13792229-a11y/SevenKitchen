import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CustomerAnalyticsQueryService } from '../../application/analytics/customer-analytics-query.service';
import {
  AnalyticsDiagnosisLedgerService,
  type CreateDiagnosisReportInput,
  type UpdateOptimizationItemInput,
} from '../../application/analytics/analytics-diagnosis-ledger.service';
import { CustomerAnalyticsSchedulerService } from '../../application/analytics/customer-analytics-scheduler.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { sanitizeEnvVersion } from '../../application/analytics/telemetry-contract';
import { AuthGuard } from '../auth';
import { AdminGuard } from '../guards/role.guard';
import { ApiResponseDto } from '../dto/common/response.dto';

@ApiTags('AdminCustomerAnalytics')
@ApiBearerAuth()
@Controller('api/v1/admin/analytics/customer')
@UseGuards(AuthGuard, AdminGuard)
export class AdminCustomerAnalyticsController {
  constructor(
    private readonly queryService: CustomerAnalyticsQueryService,
    private readonly ledgerService: AnalyticsDiagnosisLedgerService,
    private readonly schedulerService: CustomerAnalyticsSchedulerService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: '获取十大核心漏斗、卡点排行、企微客服闭环与三通道通知触达总览' })
  async getOverview(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('envVersion') envVersion?: string,
    @Query('entryChannel') entryChannel?: string,
    @Query('userType') userType?: 'all' | 'new' | 'returning',
  ) {
    const data = await this.queryService.getOverview({
      from: from || '',
      to: to || '',
      envVersion,
      entryChannel,
      userType,
    });
    return ApiResponseDto.success(data);
  }

  @Get('sessions')
  @ApiOperation({ summary: '查询异常卡点访客会话列表' })
  async listAnomalySessions(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('envVersion') envVersion?: string,
    @Query('filterType') filterType?: string,
    @Query('funnelKey') funnelKey?: string,
    @Query('pagePath') pagePath?: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.queryService.listAnomalySessions({
      from: from || '',
      to: to || '',
      envVersion,
      filterType,
      funnelKey,
      pagePath,
      limit: limit ? Number(limit) : undefined,
    });
    return ApiResponseDto.success(data);
  }

  @Get('sessions/:sessionId/timeline')
  @ApiOperation({ summary: '获取单个访客会话的完整操作时间线与关联档案/订单' })
  async getSessionTimeline(@Param('sessionId') sessionId: string) {
    const data = await this.queryService.getSessionTimeline(sessionId);
    return ApiResponseDto.success(data);
  }

  @Get('snapshots')
  @ApiOperation({ summary: '查询永久保留的每日漏斗汇总快照趋势' })
  async listDailySnapshots(
    @Query('envVersion') envVersion?: string,
    @Query('days') days?: string,
  ) {
    const take = Math.min(Math.max(Number(days) || 30, 1), 365);
    const items = await this.prisma.customerAnalyticsDailySnapshot.findMany({
      where: { envVersion: sanitizeEnvVersion(envVersion) },
      orderBy: { dateKey: 'desc' },
      take,
    });
    return ApiResponseDto.success({ items: items.reverse() });
  }

  @Get('reports')
  @ApiOperation({ summary: '查询历次 AI 诊断周报列表' })
  async listReports(
    @Query('envVersion') envVersion?: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.ledgerService.listReports({
      envVersion,
      limit: limit ? Number(limit) : undefined,
    });
    return ApiResponseDto.success(data);
  }

  @Get('reports/:id')
  @ApiOperation({ summary: '查询单份 AI 诊断周报详情' })
  async getReport(@Param('id') id: string) {
    const data = await this.ledgerService.getReport(id);
    return ApiResponseDto.success(data);
  }

  @Post('reports')
  @ApiOperation({ summary: '保存 AI 诊断周报并写入跨周优化复盘台账' })
  async createReport(
    @Body() body: CreateDiagnosisReportInput,
    @Req() req: { user?: { userId?: string } },
  ) {
    const data = await this.ledgerService.createReport({
      ...body,
      createdBy: body.createdBy || req.user?.userId || null,
    });
    return ApiResponseDto.success(data);
  }

  @Get('optimization-items')
  @ApiOperation({ summary: '查询跨周优化复盘台账列表' })
  async listOptimizationItems(
    @Query('status') status?: string,
    @Query('funnelKey') funnelKey?: string,
    @Query('limit') limit?: string,
  ) {
    const data = await this.ledgerService.listOptimizationItems({
      status,
      funnelKey,
      limit: limit ? Number(limit) : undefined,
    });
    return ApiResponseDto.success(data);
  }

  @Patch('optimization-items/:id')
  @ApiOperation({ summary: '更新优化台账状态（采纳/已上线/刻意不改/复盘结果）' })
  async updateOptimizationItem(
    @Param('id') id: string,
    @Body() body: UpdateOptimizationItemInput,
  ) {
    const data = await this.ledgerService.updateOptimizationItem(id, body);
    return ApiResponseDto.success(data);
  }

  @Post('maintenance/rollup')
  @ApiOperation({ summary: '手动触发一次每日汇总与 90 天清理（运维/验收用）' })
  async triggerRollup() {
    const data = await this.schedulerService.runDailyMaintenance();
    return ApiResponseDto.success(data);
  }
}
