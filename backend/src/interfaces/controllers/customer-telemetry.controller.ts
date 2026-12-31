import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CustomerTelemetryService,
  type TelemetryEventInput,
} from '../../application/analytics/customer-telemetry.service';
import { JwtAuthService } from '../auth';
import { ApiResponseDto } from '../dto/common/response.dto';

interface TelemetryRequestLike {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

@ApiTags('CustomerTelemetry')
@Controller('api/v1/analytics/telemetry')
export class CustomerTelemetryController {
  constructor(
    private readonly telemetryService: CustomerTelemetryService,
    private readonly jwtAuthService: JwtAuthService,
  ) {}

  @Post('batch')
  @ApiOperation({
    summary: '批量上报顾客行为与卡点事件（允许匿名，带限流与白名单，绝不阻断主流程）',
  })
  async ingestBatch(
    @Body() body: { events?: TelemetryEventInput[] },
    @Req() request: TelemetryRequestLike,
  ) {
    const events = Array.isArray(body?.events) ? body.events : [];
    const { customerId, role } = this.tryResolveAuth(request);
    const clientIp = this.extractClientIp(request);

    const result = await this.telemetryService.ingestBatch(events, {
      customerId,
      tokenRole: role,
      clientIp,
    });

    return ApiResponseDto.success({ ok: true, ...result });
  }

  private tryResolveAuth(request: TelemetryRequestLike): {
    customerId: string | null;
    role: string | null;
  } {
    const authHeader = request?.headers?.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
      return { customerId: null, role: null };
    }
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) return { customerId: null, role: null };

    try {
      const payload = this.jwtAuthService.validateToken(match[1]);
      return {
        customerId: payload.customerId || payload.userId || null,
        role: payload.role || null,
      };
    } catch {
      return { customerId: null, role: null };
    }
  }

  private extractClientIp(request: TelemetryRequestLike): string | null {
    // 优先信任反向代理（Nginx）写入的 X-Real-IP，或 X-Forwarded-For 最右端（防客户端伪造左侧头绕过限流）
    const realIp = request?.headers?.['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
    const forwarded = request?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      const parts = forwarded
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
    return request?.ip || request?.socket?.remoteAddress || null;
  }
}
