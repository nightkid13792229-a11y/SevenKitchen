/**
 * Health Notification Controller
 * Handles subscription message notifications and reminder summary for health reminders
 */

import {
  BadRequestException,
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  ValidationPipe,
  UsePipes,
  Optional,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiSecurity,
  ApiHeader,
} from '@nestjs/swagger';
import { HealthService } from '../../application/health/health.service';
import { VaccineReminderService } from '../../application/health/vaccine-reminder.service';
import { FollowUpReminderService } from '../../application/health/followup-reminder.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';

@ApiTags('Health Notifications')
@Controller('api/v1/dogs')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class HealthNotificationController {
  constructor(
    private readonly healthService: HealthService,
    private readonly vaccineReminderService: VaccineReminderService,
    @Optional()
    private readonly followUpReminderService?: FollowUpReminderService,
  ) {}

  /**
   * 顾客名下所有狗狗的疫苗提醒摘要（首页横幅、狗狗概览、健康页疫苗红点 + 微信订阅模板 ID）。
   * 注意：静态路由放在 :dogId 路由前面，确保优先匹配。
   */
  @Get('vaccines/reminder-summary')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Get vaccine reminder summary across all dogs of the customer',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'Vaccine reminder summary retrieved successfully',
  })
  async getVaccineReminderSummary(@CurrentUser() user: RequestUser) {
    const data = await this.vaccineReminderService.getCustomerReminderSummary(
      user.customerId,
    );
    return ApiResponseDto.success(data);
  }

  /**
   * 顾客名下所有狗狗的复诊提醒摘要 + 订阅模板 ID。
   * 静态路由放 :dogId 前面，避免被动态参数吃掉。
   */
  @Get('followups/reminder-summary')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get follow-up reminder summary across customer dogs' })
  @ApiSecurity('X-Customer-Id')
  async getFollowUpReminderSummary(@CurrentUser() user: RequestUser) {
    if (!this.followUpReminderService) {
      return ApiResponseDto.success({ templateId: null, items: [] });
    }
    const data = await this.followUpReminderService.getCustomerSummary(
      user.customerId,
    );
    return ApiResponseDto.success(data);
  }

  @Post(':dogId/followups/subscribe-reminder')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Subscribe to follow-up appointment reminders' })
  @ApiSecurity('X-Customer-Id')
  async subscribeFollowUpReminder(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
    @Body()
    body?: {
      templateId?: string;
      accepted?: boolean;
    },
  ) {
    if (!this.followUpReminderService) {
      throw new BadRequestException('复诊订阅服务暂未就绪');
    }
    const result = await this.followUpReminderService.recordSubscription(
      user.customerId,
      dogId,
      {
        templateId: body?.templateId,
        accepted: body?.accepted,
      },
    );
    return ApiResponseDto.success(result);
  }

  @Post(':dogId/vaccines/subscribe-reminder')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Subscribe to vaccine expiration reminders' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'WeChat subscription template ID accepted by user',
        },
        accepted: {
          type: 'boolean',
          description: 'Whether user accepted the subscription prompt',
          default: true,
        },
        vaccineIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Legacy optional vaccine IDs',
        },
        daysBefore: {
          type: 'number',
          description: 'Legacy optional daysBefore',
          default: 7,
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Successfully subscribed to vaccine reminders',
  })
  async subscribeVaccineReminder(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
    @Body()
    body?: {
      templateId?: string;
      accepted?: boolean;
      vaccineIds?: string[];
      daysBefore?: number;
    },
  ) {
    const result = await this.vaccineReminderService.recordSubscription(
      user.customerId,
      dogId,
      {
        templateId: body?.templateId,
        accepted: body?.accepted,
      },
    );
    return ApiResponseDto.success(result);
  }

  @Post(':dogId/vaccines/upcoming/notify')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Evaluate upcoming vaccines for this dog and send due reminders',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiResponse({
    status: 200,
    description: 'Reminder evaluation completed',
  })
  async notifyUpcomingVaccines(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<
    ApiResponseDto<{
      notifiedCount: number;
      sentInApp: number;
      sentWechat: number;
      deduped: number;
    }>
  > {
    const result = await this.vaccineReminderService.runDailyReminders({
      customerId: user.customerId,
      dogId,
    });

    return ApiResponseDto.success({
      notifiedCount: result.sentInApp,
      sentInApp: result.sentInApp,
      sentWechat: result.sentWechat,
      deduped: result.deduped,
    });
  }

  @Get(':dogId/health/export')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Export health data for sharing with veterinarian' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiResponse({
    status: 200,
    description: 'Health data exported successfully',
  })
  async exportHealthData(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const [vaccinesRes, checkupsRes, medicalRecordsRes, allergiesRes] =
      await Promise.all([
        this.healthService.getVaccineRecords(dogId, user.customerId),
        this.healthService.getCheckupRecords(dogId, user.customerId),
        this.healthService.getMedicalRecords(dogId, user.customerId),
        this.healthService.getAllergyRecords(dogId, user.customerId),
      ]);

    return ApiResponseDto.success({
      vaccines: vaccinesRes.records,
      checkups: checkupsRes.records,
      medicalRecords: medicalRecordsRes.records,
      allergies: allergiesRes.records,
      exportDate: new Date().toISOString(),
    });
  }
}
