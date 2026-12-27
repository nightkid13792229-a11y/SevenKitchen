import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { WeightGoalPlanService } from '../../application/weight-goal-plan/weight-goal-plan.service';
import { WeightAchievementShareService } from '../../application/weight-goal-plan/weight-achievement-share.service';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';
import { ApiResponseDto } from '../dto/common/response.dto';
// 被 @Body() 装饰的参数类型必须用 import type —— 开了 isolatedModules +
// emitDecoratorMetadata 时，值导入会被要求提供运行时元数据，而这些是纯接口。
import type {
  CreateWeightGoalPlanDto,
  PauseWeightGoalPlanDto,
  PuppyBcsReviewDto,
  RecordWeightReminderSubscribeDto,
  ResolveWeighInDecisionDto,
  UpdateWeightGoalAppliedDto,
  UpdateWeightGoalIntensityDto,
  UpdateWeightGoalKcalDto,
  UpdateWeightGoalReminderDto,
  UpdateWeightGoalTargetDto,
} from '../dto/weight-goal-plan/weight-goal-plan.dto';
import { WeightGoalDirection } from '../../domain/dog/enums';
import {
  WEIGHT_GAIN_SCREENING_QUESTIONS,
  WEIGHT_LOSS_SCREENING_QUESTIONS,
} from '../../domain/dog/weight-goal-plan';

/**
 * 只认 LOSS / GAIN 两个值（大小学都收），别的当没传 ——
 * 认不出来的取值不该悄悄变成"按减重给"。
 */
function normalizeForcedDirection(
  value: unknown,
): WeightGoalDirection | null {
  const key = String(value ?? '').trim().toUpperCase();
  if (key === 'LOSS') return WeightGoalDirection.LOSS;
  if (key === 'GAIN') return WeightGoalDirection.GAIN;
  return null;
}

/**
 * 体重管理计划（阶段 B）
 *
 * 路径挂在狗狗下：一只狗同时只有一个未结束的计划，所以不需要计划 id 作为路径参数。
 * 顾客身份一律取自 `@CurrentUser()`，**绝不从 body/query 取 customerId**
 * —— 全局 ValidationPipe 没开 whitelist，从请求里取归属会被伪造。
 */
@ApiTags('WeightGoalPlan')
@Controller('api/v1/dogs/:dogId/weight-goal-plan')
@UseGuards(AuthGuard)
@ApiSecurity('X-Customer-Id')
export class WeightGoalPlanController {
  constructor(
    private readonly planService: WeightGoalPlanService,
    private readonly shareService: WeightAchievementShareService,
  ) {}

  @Get('suggestion')
  @ApiOperation({ summary: '系统建议方案（不落库，供「新建计划」第 1 步展示）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiQuery({
    name: 'direction',
    required: false,
    enum: ['LOSS', 'GAIN'],
    description:
      '顾客坚持要的方向（可选）。只在体况理想、系统本来不给建议时生效；' +
      '偏胖/偏瘦的狗仍按系统方向走，避免给偏胖的狗建增重计划。',
  })
  async getSuggestion(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
    @Query('direction') direction?: string,
  ) {
    const [suggestion, reproductionBlocked] = await Promise.all([
      this.planService.getSuggestion(
        user.customerId,
        dogId,
        normalizeForcedDirection(direction),
      ),
      this.planService.isReproductionStage(user.customerId, dogId),
    ]);

    return ApiResponseDto.success({
      suggestion,
      reproductionBlocked,
      // 增重方向与减重方向的临床快筛题清单均由后端统一下发
      screeningQuestions: WEIGHT_GAIN_SCREENING_QUESTIONS.map((q) => ({
        key: q.key,
        title: q.title,
      })),
      lossScreeningQuestions: WEIGHT_LOSS_SCREENING_QUESTIONS.map((q) => ({
        key: q.key,
        title: q.title,
        isDangerSignal: q.isDangerSignal,
      })),
    });
  }

  @Get()
  @ApiOperation({ summary: '查当前计划与进度' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async getCurrent(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.getCurrentPlan(user.customerId, dogId);
    return ApiResponseDto.success(plan);
  }

  @Get('adjustments')
  @ApiOperation({ summary: '计划的调整历史（每次自动/手动调整一条）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async getAdjustments(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const adjustments = await this.planService.getAdjustments(user.customerId, dogId);
    return ApiResponseDto.success(adjustments);
  }

  @Post()
  @ApiOperation({ summary: '新建计划' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiBody({ type: Object })
  @ApiResponse({ status: 201, description: '计划已建立' })
  async create(
    @Param('dogId') dogId: string,
    @Body() dto: CreateWeightGoalPlanDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.createPlan(user.customerId, dogId, dto);
    return ApiResponseDto.success(plan);
  }

  @Put('target')
  @ApiOperation({ summary: '改目标体重（完全自由可调，偏离过大只提示不拦）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async updateTarget(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateWeightGoalTargetDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.updateTargetWeight(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Put('intensity')
  @ApiOperation({ summary: '改力度（安全范围内自由切换档位）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async updateIntensity(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateWeightGoalIntensityDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.updateIntensity(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Put('applied')
  @ApiOperation({ summary: '总开关：开启或暂停计划热量全站覆盖（第 8.2 条）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async setApplied(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateWeightGoalAppliedDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.setApplied(
      user.customerId,
      dogId,
      Boolean(dto?.applied),
    );
    return ApiResponseDto.success(plan);
  }

  @Put('kcal')
  @ApiOperation({ summary: '调整档位或 ±5% 微调目标热量（第 8.3 条）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async updateCustomKcal(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateWeightGoalKcalDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.updateCustomKcal(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Post('weigh-in-decision')
  @ApiOperation({ summary: '称重后确认热量调整建议（采用 / 自选 / 保持原值，第 8.4 条）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async resolveWeighInDecision(
    @Param('dogId') dogId: string,
    @Body() dto: ResolveWeighInDecisionDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.resolveWeighInDecision(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Put('reminder')
  @ApiOperation({ summary: '设置周期称重提醒开关与整点小时（第 8.7 条）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async updateReminder(
    @Param('dogId') dogId: string,
    @Body() dto: UpdateWeightGoalReminderDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.updateReminderSettings(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Post('reminder/subscribe')
  @ApiOperation({ summary: '记录称重微信订阅消息一次授权结果' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async recordWechatSubscribe(
    @Param('dogId') dogId: string,
    @Body() dto: RecordWeightReminderSubscribeDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.recordWechatSubscribe(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(plan);
  }

  @Put('pause')
  @ApiOperation({ summary: '手动暂停计划（恢复日常维持饭量并暂停提醒）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async pause(
    @Param('dogId') dogId: string,
    @Body() dto: PauseWeightGoalPlanDto,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.pausePlan(user.customerId, dogId, dto);
    return ApiResponseDto.success(plan);
  }

  @Post('puppy-bcs-review')
  @ApiOperation({ summary: '幼犬温和控体态 14 天肋骨触诊复评' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async completePuppyBcsReview(
    @Param('dogId') dogId: string,
    @Body() dto: PuppyBcsReviewDto,
    @CurrentUser() user: RequestUser,
  ) {
    const result = await this.planService.completePuppyBcsReview(
      user.customerId,
      dogId,
      dto,
    );
    return ApiResponseDto.success(result);
  }

  @Put('resume')
  @ApiOperation({ summary: '从暂停恢复（孕哺结束、或补称了体重）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async resume(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const plan = await this.planService.resumePlan(user.customerId, dogId);
    return ApiResponseDto.success(plan);
  }

  @Delete()
  @ApiOperation({ summary: '结束计划（能量立即恢复默认维持量）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async end(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.planService.finishPlan(user.customerId, dogId, 'END');
    return ApiResponseDto.success({ ended: true });
  }

  @Delete('cancel')
  @ApiOperation({ summary: '取消计划（中途放弃，可重新新建）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async cancel(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.planService.finishPlan(user.customerId, dogId, 'CANCEL');
    return ApiResponseDto.success({ cancelled: true });
  }

  @Post('share')
  @ApiOperation({ summary: '创建脱敏的体重成果公开分享快照与小程序码（物理隔离医疗隐私）' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async createAchievementShare(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
    @Body() body?: { momentType?: string },
  ) {
    const share = await this.shareService.createShare(user.customerId, dogId, {
      momentType: body?.momentType,
    });
    return ApiResponseDto.success(share);
  }

  @Delete('share')
  @ApiOperation({ summary: '一键停止该狗狗所有已发出的体重成果公开分享链接' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async revokeAllAchievementShares(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const result = await this.shareService.revokeAllSharesForDog(user.customerId, dogId);
    return ApiResponseDto.success(result);
  }

  @Delete('share/:token')
  @ApiOperation({ summary: '停止指定的体重成果公开分享链接' })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiParam({ name: 'token', description: 'Share Token' })
  async revokeAchievementShare(
    @Param('dogId') dogId: string,
    @Param('token') token: string,
    @CurrentUser() user: RequestUser,
  ) {
    await this.shareService.revokeShare(user.customerId, dogId, token);
    return ApiResponseDto.success({ revoked: true });
  }
}
