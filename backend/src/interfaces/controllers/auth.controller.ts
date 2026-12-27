/**
 * Auth Controller
 * Handles authentication endpoints
 */

import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBody,
  ApiProperty,
} from '@nestjs/swagger';
import { IsString } from 'class-validator';
import type { AccountMigration, AccountMigrationStatus, Prisma, User } from '@prisma/client';
import { JwtAuthService } from '../auth/jwt.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { WechatService } from '../../infrastructure/wechat/wechat.service';
import {
  BindWechatPhoneRequestDto,
  ConfirmAccountMigrationRequestDto,
  ConfirmPhoneMergeRequestDto,
  StartAccountMigrationRequestDto,
  VerifyMigrationPhoneRequestDto,
  WechatLoginRequestDto,
} from '../dto/auth/wechat-login.dto';
import * as bcrypt from 'bcrypt';
import { AuthGuard, CurrentUser, isDevAuthEnabled } from '../auth';
import type { RequestUser } from '../auth';
import { AdminGuard } from '../guards/role.guard';
import { randomBytes } from 'crypto';

export class LoginRequestDto {
  @ApiProperty({
    description: 'Customer ID',
    example: 'customer-123',
  })
  @IsString()
  customerId!: string;
}

export class LoginResponseDto {
  token!: string;
  customerId!: string;
}

export class AdminLoginRequestDto {
  @ApiProperty({
    description: 'Admin username',
    example: 'admin',
  })
  @IsString()
  username!: string;

  @ApiProperty({
    description: 'Admin password',
    example: 'admin123',
  })
  @IsString()
  password!: string;
}

export class AdminChangePasswordRequestDto {
  @ApiProperty({
    description: 'Current admin password',
    example: 'admin123',
  })
  @IsString()
  currentPassword!: string;

  @ApiProperty({
    description: 'New admin password',
    example: 'new-password-123',
  })
  @IsString()
  newPassword!: string;
}

@ApiTags('Auth')
@Controller('api/v1/auth')
export class AuthController {
  private readonly migrationTokenTtlMs = 15 * 60 * 1000;
  private readonly manualPhoneMigrationTtlMs = 7 * 24 * 60 * 60 * 1000;

  constructor(
    private readonly jwtAuthService: JwtAuthService,
    private readonly prisma: PrismaService,
    private readonly wechatService: WechatService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login and receive JWT token (deprecated, use wechat-login)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        customerId: {
          type: 'string',
          description: 'Customer ID',
          example: 'customer-123',
        },
      },
      required: ['customerId'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'Success' },
        data: {
          type: 'object',
          properties: {
            token: {
              type: 'string',
              example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
            },
            customerId: { type: 'string', example: 'customer-123' },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input - customerId is required',
  })
  async login(@Body() loginRequest: LoginRequestDto): Promise<any> {
    /**
     * ⚠️ 提权后门，仅开发环境可用。
     *
     * 这个接口只要传 customerId 就会签发该用户的 JWT，而且令牌里带的是数据库中的
     * **真实角色** —— 拿到管理员 ID 就等于拿到管理员权限。生产必须关闭。
     *
     * 判断依据见 dev-auth.ts：只认显式的 ALLOW_DEV_AUTH=true（fail-closed），
     * 不用 NODE_ENV，因为主生产服务并没有设置 NODE_ENV。
     *
     * 关闭时故意返回 404（而不是 403），避免暴露"这里有这么个接口"。
     */
    if (!isDevAuthEnabled()) {
      return ApiResponseDto.error(404, 'Not found');
    }

    // Validate customerId
    if (
      !loginRequest.customerId ||
      typeof loginRequest.customerId !== 'string' ||
      loginRequest.customerId.trim() === ''
    ) {
      return ApiResponseDto.error(400, 'customerId is required');
    }

    const userId = loginRequest.customerId.trim();

    // Fetch user role using raw query to avoid enum issues
    const result = await this.prisma.$queryRaw<{ role: string }[]>`
      SELECT role::text as role
      FROM "user"
      WHERE id = ${userId}
    `;

    if (!result || result.length === 0) {
      return ApiResponseDto.error(404, 'User not found');
    }

    const role = result[0].role;

    // Generate JWT token with actual role
    const token = this.jwtAuthService.generateTokenForUser(userId, role);

    return ApiResponseDto.success({
      token,
      customerId: userId,
      role: role,
    });
  }

  @Post('wechat-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'WeChat login for customers' })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
  })
  async wechatLogin(@Body() dto: WechatLoginRequestDto): Promise<any> {
    try {
      console.log('=== [WeChat Login] START ===');
      console.log(
        '[WeChat Login] Received code:',
        dto.code?.substring(0, 10) + '...',
      );
      console.log('[WeChat Login] Received userInfo:', dto.userInfo);

      // Get WeChat user info
      const wechatUser = await this.wechatService.code2Session(
        dto.code,
        this.normalizeAppId(dto.appId),
      );
      const appId = wechatUser.appId || this.normalizeAppId(dto.appId) || '';
      console.log('[WeChat Login] Resolved AppID:', appId);
      console.log('[WeChat Login] WeChat openid:', wechatUser.openid);
      console.log('[WeChat Login] WeChat unionid:', wechatUser.unionid);

      // Find or create user
      let user = await this.findUserByWechatIdentity(
        appId,
        wechatUser.openid,
        wechatUser.unionid,
      );

      console.log('[WeChat Login] Found existing user:', !!user);
      if (user) {
        console.log('[WeChat Login] Existing user ID:', user.id);
        console.log('[WeChat Login] Existing user role:', user.role);
      }

      let isNewUser = false;

      if (!user) {
        console.log('[WeChat Login] Creating new user...');
        // Create new user
        // Handle both nickName (WeChat format) and nickname (standard format)
        const userNickname =
          dto.userInfo?.nickName || dto.userInfo?.nickname || '微信用户';
        const userAvatar = dto.userInfo?.avatarUrl;

        user = await this.prisma.user.create({
          data: {
            wechatOpenid: wechatUser.openid,
            wechatUnionid: wechatUser.unionid,
            nickname: userNickname,
            avatarUrl: userAvatar,
            role: 'CUSTOMER',
            status: 'ACTIVE',
            lastLoginAt: new Date(),
          },
        });
        isNewUser = true;
        console.log('[WeChat Login] Created new user ID:', user.id);
        console.log('[WeChat Login] Created new user role:', user.role);
      } else {
        console.log('[WeChat Login] Updating existing user...');
        // Update user info
        const userNickname = dto.userInfo?.nickName || dto.userInfo?.nickname;
        const userAvatar = dto.userInfo?.avatarUrl;

        user = await this.prisma.user.update({
          where: { id: user.id },
          data: {
            nickname: userNickname || user.nickname,
            avatarUrl: userAvatar || user.avatarUrl,
            lastLoginAt: new Date(),
          },
        });
        console.log('[WeChat Login] Updated user ID:', user.id);
        console.log('[WeChat Login] Updated user nickname:', user.nickname);
        console.log('[WeChat Login] Updated user avatarUrl:', user.avatarUrl);
      }

      // Check user status BEFORE mutating identities or backfilling CS conversations
      if (user.status !== 'ACTIVE') {
        console.log('[WeChat Login] User status is not ACTIVE:', user.status);
        return ApiResponseDto.error(403, 'User account is not active');
      }

      user = await this.attachWechatIdentity(user, {
        appId,
        openid: wechatUser.openid,
        unionid: wechatUser.unionid,
        sessionKey: wechatUser.sessionKey,
      });
      if (wechatUser.unionid) {
        await this.backfillCustomerServiceConversationsByUnionid(
          user.id,
          wechatUser.unionid,
        );
      }
      const legacyMigration = await this.buildLegacyMigrationState(user.id);

      // Verify user is actually in database
      const verifyUser = await this.prisma.user.findUnique({
        where: { id: user.id },
      });
      console.log(
        '[WeChat Login] Verification - User exists in DB:',
        !!verifyUser,
      );

      // Generate JWT token
      const token = this.jwtAuthService.generateTokenForUser(
        user.id,
        user.role,
      );

      console.log('[WeChat Login] Generated token for user:', user.id);
      console.log(
        '[WeChat Login] Returning - userId:',
        user.id,
        'role:',
        user.role,
        'isNewUser:',
        isNewUser,
      );
      console.log(
        '[WeChat Login] User object - nickname:',
        user.nickname,
        'avatarUrl:',
        user.avatarUrl,
      );
      console.log('=== [WeChat Login] END ===\n');

      return ApiResponseDto.success({
        token,
        userId: user.id,
        role: user.role,
        isNewUser,
        user: {
          id: user.id,
          nickname: user.nickname || '微信用户',
          avatarUrl: user.avatarUrl,
          role: user.role,
          phone: user.phone,
          phoneBound: !!user.phone,
          legacyMigrationStatus: legacyMigration.status,
          legacyMigrationCompleted: legacyMigration.completed,
          legacyMigration,
        },
        appId,
        phoneBound: !!user.phone,
        legacyMigrationStatus: legacyMigration.status,
        legacyMigrationCompleted: legacyMigration.completed,
      });
    } catch (error: any) {
      console.log('[WeChat Login] ERROR:', error.message);
      console.log('[WeChat Login] ERROR stack:', error.stack);
      return ApiResponseDto.error(500, error.message || 'WeChat login failed');
    }
  }

  @Post('bind-phone')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Bind WeChat authorized phone number' })
  async bindWechatPhone(
    @CurrentUser() requestUser: RequestUser,
    @Body() dto: BindWechatPhoneRequestDto,
  ): Promise<any> {
    try {
      const phoneInfo = await this.wechatService.getPhoneNumber(
        dto.code,
        this.normalizeAppId(dto.appId),
      );
      const phone = phoneInfo.phoneNumber;
      const currentUser = await this.prisma.user.findUnique({
        where: { id: requestUser.userId },
        include: this.userSummaryInclude(),
      });

      if (!currentUser) {
        return ApiResponseDto.error(404, '当前用户不存在');
      }

      // 旧版资料迁移功能已下线：检测到待迁移旧资料时不再暂停绑定、不再提示同步，
      // 直接释放旧账号的手机号占用并完成当前账号绑定（旧资料保持原样，不再同步）。
      const pendingLegacyMigration =
        await this.findLatestPendingMigrationByPhone(phone);
      if (
        pendingLegacyMigration &&
        pendingLegacyMigration.sourceUserId !== currentUser.id
      ) {
        await this.prisma.user.updateMany({
          where: { id: pendingLegacyMigration.sourceUserId, phone },
          data: { phone: null },
        });
        await this.prisma.accountMigration.update({
          where: { id: pendingLegacyMigration.id },
          data: { status: 'CANCELLED' },
        });
      }

      if (currentUser.phone === phone) {
        return ApiResponseDto.success(this.buildBoundResponse(currentUser));
      }

      const existingUser = await this.prisma.user.findUnique({
        where: { phone },
        include: this.userSummaryInclude(),
      });

      if (existingUser && existingUser.id !== currentUser.id) {
        const mergeToken = this.jwtAuthService.generatePhoneMergeToken({
          sourceUserId: currentUser.id,
          targetUserId: existingUser.id,
          phone,
        });

        return ApiResponseDto.success({
          status: 'NEEDS_CONFIRMATION',
          phone: this.maskPhone(phone),
          mergeToken,
          targetUser: this.buildUserSummary(existingUser),
          message: '检测到该手机号已有历史资料，请确认是否同步到当前账号',
        });
      }

      const updatedUser = await this.prisma.user.update({
        where: { id: currentUser.id },
        data: { phone },
        include: this.userSummaryInclude(),
      });

      return ApiResponseDto.success(this.buildBoundResponse(updatedUser));
    } catch (error: any) {
      console.error('[Bind Phone] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '绑定手机号失败');
    }
  }

  @Post('confirm-phone-merge')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Confirm phone-based historical data merge' })
  async confirmPhoneMerge(
    @CurrentUser() requestUser: RequestUser,
    @Body() dto: ConfirmPhoneMergeRequestDto,
  ): Promise<any> {
    try {
      const payload = this.jwtAuthService.validatePhoneMergeToken(
        dto.mergeToken,
      );

      if (payload.sourceUserId !== requestUser.userId) {
        return ApiResponseDto.error(403, '合并确认已失效，请重新绑定手机号');
      }

      const mergedUser = await this.mergeUserAccounts(
        payload.sourceUserId,
        payload.targetUserId,
        payload.phone,
      );
      const token = this.jwtAuthService.generateTokenForUser(
        mergedUser.id,
        mergedUser.role,
      );

      return ApiResponseDto.success({
        status: 'MERGED',
        token,
        userId: mergedUser.id,
        role: mergedUser.role,
        phoneBound: true,
        user: this.buildUserSummary(mergedUser),
      });
    } catch (error: any) {
      console.error('[Confirm Phone Merge] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '同步历史资料失败');
    }
  }

  @Post('migration/start')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create a short-lived account migration token' })
  async startAccountMigration(
    @CurrentUser() requestUser: RequestUser,
    @Body() dto: StartAccountMigrationRequestDto,
  ): Promise<any> {
    try {
      const submittedPhone = this.normalizePhone(dto.phone);
      if (dto.phone && !submittedPhone) {
        return ApiResponseDto.error(400, '请输入正确的手机号');
      }

      const sourceUser = await this.prisma.user.findUnique({
        where: { id: requestUser.userId },
        include: this.userSummaryInclude(),
      });
      if (!sourceUser) {
        return ApiResponseDto.error(403, '旧版账号不可用，请重新登录后再试');
      }

      const currentMigrationState = await this.buildLegacyMigrationState(
        requestUser.userId,
      );
      if (currentMigrationState.completed) {
        return ApiResponseDto.success({
          status: 'CONFIRMED',
          alreadyMigrated: true,
          legacyMigrationCompleted: true,
          legacyMigration: currentMigrationState,
          sourceUser: this.buildUserSummary(sourceUser),
        });
      }
      if (currentMigrationState.noSyncableData) {
        return ApiResponseDto.success({
          status: 'CONFIRMED',
          noSyncableSourceData: true,
          legacyMigrationCompleted: false,
          legacyMigration: currentMigrationState,
          sourceUser: this.buildUserSummary(sourceUser),
          message: '未发现可同步的旧版资料，请直接使用新版小程序',
        });
      }
      if (sourceUser.status !== 'ACTIVE') {
        return ApiResponseDto.error(403, '旧版账号不可用，请重新登录后再试');
      }

      const now = new Date();
      const reusableMigration = await this.prisma.accountMigration.findFirst({
        where: {
          sourceUserId: requestUser.userId,
          status: { in: ['PENDING', 'PHONE_VERIFIED'] },
          expiresAt: { gt: now },
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (reusableMigration) {
        const migration = submittedPhone
          ? await this.prisma.accountMigration.update({
              where: { id: reusableMigration.id },
              data: {
                phone: submittedPhone,
                metadata: {
                  ...((reusableMigration.metadata as Record<string, unknown>) ||
                    {}),
                  sourceAppId: this.normalizeAppId(dto.appId) || null,
                  sourcePhoneSubmitted: true,
                  sourcePhoneSubmittedAt: now.toISOString(),
                },
              },
            })
          : reusableMigration;

        return ApiResponseDto.success({
          status: migration.status,
          migrationToken: migration.token,
          expiresAt: migration.expiresAt,
          phone: migration.phone
            ? this.maskPhone(migration.phone)
            : null,
          phoneVerified: migration.status === 'PHONE_VERIFIED',
          needsConfirmation: migration.status === 'PHONE_VERIFIED',
          sourceUser: this.buildUserSummary(sourceUser),
        });
      }

      await this.prisma.accountMigration.updateMany({
        where: {
          sourceUserId: requestUser.userId,
          status: { in: ['PENDING', 'PHONE_VERIFIED'] },
        },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
        },
      });

      const token = randomBytes(24).toString('hex');
      const expiresAt = new Date(
        now.getTime() +
          (submittedPhone
            ? this.manualPhoneMigrationTtlMs
            : this.migrationTokenTtlMs),
      );
      const migration = await this.prisma.accountMigration.create({
        data: {
          token,
          sourceUserId: requestUser.userId,
          phone: submittedPhone,
          status: 'PENDING',
          expiresAt,
          metadata: {
            sourceAppId: this.normalizeAppId(dto.appId) || null,
            sourcePhoneSubmitted: !!submittedPhone,
            sourcePhoneSubmittedAt: submittedPhone ? now.toISOString() : null,
          },
        },
      });

      return ApiResponseDto.success({
        status: migration.status,
        migrationToken: migration.token,
        expiresAt: migration.expiresAt,
        phone: migration.phone ? this.maskPhone(migration.phone) : null,
        sourceUser: this.buildUserSummary(sourceUser),
      });
    } catch (error: any) {
      console.error('[Account Migration Start] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '创建迁移凭证失败');
    }
  }

  @Post('migration/verify-phone')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary:
      'Verify phone in the new miniapp and prepare account migration confirmation',
  })
  async verifyAccountMigrationPhone(
    @CurrentUser() requestUser: RequestUser,
    @Body() dto: VerifyMigrationPhoneRequestDto,
  ): Promise<any> {
    try {
      const phoneInfo = await this.wechatService.getPhoneNumber(
        dto.code,
        this.normalizeAppId(dto.appId),
      );
      const phone = phoneInfo.phoneNumber;

      const migration = dto.migrationToken
        ? await this.getUsableMigration(dto.migrationToken)
        : await this.findLatestPendingMigrationByPhone(phone);
      if (!migration) {
        return ApiResponseDto.error(
          404,
          '没有找到旧版待迁移资料，请先在旧版小程序填写同一个手机号',
        );
      }
      if (migration.phone && migration.phone !== phone) {
        return ApiResponseDto.error(
          400,
          '新版授权手机号与旧版填写手机号不一致，请返回旧版重新填写',
        );
      }

      const [sourceUser, verifiedUser] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: migration.sourceUserId },
          include: this.userSummaryInclude(),
        }),
        this.prisma.user.findUnique({
          where: { id: requestUser.userId },
          include: this.userSummaryInclude(),
        }),
      ]);

      if (!sourceUser) {
        return ApiResponseDto.error(400, '旧版客户资料不存在，请重新从旧版小程序进入');
      }
      if (!verifiedUser) {
        return ApiResponseDto.error(400, '新版客户账号不存在，请重新登录新版小程序');
      }

      const existingPhoneUser = await this.prisma.user.findUnique({
        where: { phone },
        include: this.userSummaryInclude(),
      });

      const finalTargetUser = existingPhoneUser || verifiedUser;
      const sourceSummary = this.buildUserSummary(sourceUser);
      const verifiedSummary = this.buildUserSummary(verifiedUser);
      const targetSummary = this.buildUserSummary(finalTargetUser);
      const sourceDataCount = this.getSyncableUserDataCount(sourceSummary);
      const baseMigrationMetadata = {
        ...((migration.metadata as Record<string, unknown>) || {}),
        verifiedAppId: this.normalizeAppId(dto.appId) || null,
        phoneMasked: this.maskPhone(phone),
        sourceDataCount,
      };

      if (sourceDataCount <= 0) {
        const updatedMigration = await this.prisma.accountMigration.update({
          where: { id: migration.id },
          data: {
            status: 'CONFIRMED',
            phone,
            verifiedUserId: requestUser.userId,
            targetUserId: finalTargetUser.id,
            verifiedAt: new Date(),
            confirmedAt: new Date(),
            metadata: {
              ...baseMigrationMetadata,
              migrationOutcome: 'NO_LEGACY_DATA',
            },
          },
        });

        return ApiResponseDto.success({
          status: updatedMigration.status,
          migrationToken: updatedMigration.token,
          phone: this.maskPhone(phone),
          sourceUser: sourceSummary,
          verifiedUser: verifiedSummary,
          targetUser: targetSummary,
          sourceDataCount,
          syncableSourceData: false,
          noSyncableSourceData: true,
          needsConfirmation: false,
          migrationOutcome: 'NO_LEGACY_DATA',
          message: '未发现可同步的旧版资料，请直接使用新版小程序',
        });
      }

      if (sourceUser.id === finalTargetUser.id) {
        const updatedMigration = await this.prisma.accountMigration.update({
          where: { id: migration.id },
          data: {
            status: 'CONFIRMED',
            phone,
            verifiedUserId: requestUser.userId,
            targetUserId: finalTargetUser.id,
            verifiedAt: new Date(),
            confirmedAt: new Date(),
            metadata: {
              ...baseMigrationMetadata,
              migrationOutcome: 'ALREADY_LINKED',
            },
          },
        });

        return ApiResponseDto.success({
          status: updatedMigration.status,
          migrationToken: updatedMigration.token,
          phone: this.maskPhone(phone),
          sourceUser: sourceSummary,
          verifiedUser: verifiedSummary,
          targetUser: targetSummary,
          sourceDataCount,
          syncableSourceData: false,
          alreadyLinked: true,
          needsConfirmation: false,
          migrationOutcome: 'ALREADY_LINKED',
          message: '旧版资料已在当前新版账号中，无需重复同步',
        });
      }

      const updatedMigration = await this.prisma.accountMigration.update({
        where: { id: migration.id },
        data: {
          status: 'PHONE_VERIFIED',
          phone,
          verifiedUserId: requestUser.userId,
          targetUserId: finalTargetUser.id,
          verifiedAt: new Date(),
          metadata: baseMigrationMetadata,
        },
      });

      return ApiResponseDto.success({
        status: updatedMigration.status,
        migrationToken: updatedMigration.token,
        phone: this.maskPhone(phone),
        sourceUser: sourceSummary,
        verifiedUser: verifiedSummary,
        targetUser: targetSummary,
        sourceDataCount,
        syncableSourceData: true,
        needsConfirmation: true,
        willMergeVerifiedAccount: finalTargetUser.id !== verifiedUser.id,
      });
    } catch (error: any) {
      console.error('[Account Migration Verify Phone] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '验证手机号失败');
    }
  }

  @Post('migration/confirm')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Confirm account migration after phone verification' })
  async confirmAccountMigration(
    @CurrentUser() requestUser: RequestUser,
    @Body() dto: ConfirmAccountMigrationRequestDto,
  ): Promise<any> {
    try {
      const migration = await this.getUsableMigration(dto.migrationToken, [
        'PHONE_VERIFIED',
      ]);
      if (!migration) {
        return ApiResponseDto.error(404, '迁移凭证不存在或已失效，请重新进入迁移流程');
      }
      if (!migration.phone || !migration.targetUserId) {
        return ApiResponseDto.error(400, '请先完成新版小程序手机号授权');
      }
      if (
        migration.verifiedUserId !== requestUser.userId &&
        migration.targetUserId !== requestUser.userId
      ) {
        return ApiResponseDto.error(403, '当前账号不能确认这次迁移');
      }

      const targetUser = await this.prisma.user.findUnique({
        where: { id: migration.targetUserId },
      });
      if (!targetUser) {
        return ApiResponseDto.error(400, '目标客户账号不存在，请重新进入迁移流程');
      }

      const sourceIds = [
        migration.sourceUserId,
        migration.verifiedUserId,
      ].filter((id): id is string => !!id && id !== migration.targetUserId);
      const uniqueSourceIds = [...new Set(sourceIds)];

      let mergedUser: any = await this.prisma.user.findUnique({
        where: { id: migration.targetUserId },
        include: this.userSummaryInclude(),
      });

      for (const sourceUserId of uniqueSourceIds) {
        mergedUser = await this.mergeUserAccounts(
          sourceUserId,
          migration.targetUserId,
          migration.phone,
        );
      }

      if (uniqueSourceIds.length === 0) {
        mergedUser = await this.prisma.user.update({
          where: { id: migration.targetUserId },
          data: { phone: migration.phone, lastLoginAt: new Date() },
          include: this.userSummaryInclude(),
        });
      }

      await this.prisma.accountMigration.update({
        where: { id: migration.id },
        data: {
          status: 'CONFIRMED',
          confirmedAt: new Date(),
        },
      });

      const token = this.jwtAuthService.generateTokenForUser(
        mergedUser.id,
        mergedUser.role,
      );

      return ApiResponseDto.success({
        status: 'CONFIRMED',
        token,
        userId: mergedUser.id,
        role: mergedUser.role,
        phoneBound: true,
        mergedSourceCount: uniqueSourceIds.length,
        user: this.buildUserSummary(mergedUser),
      });
    } catch (error: any) {
      console.error('[Account Migration Confirm] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '确认迁移失败');
    }
  }

  @Get('migration/status')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get current account migration status' })
  async getAccountMigrationStatus(
    @CurrentUser() requestUser: RequestUser,
    @Query('migrationToken') migrationToken?: string,
  ): Promise<any> {
    try {
      if (!migrationToken) {
        return ApiResponseDto.error(400, 'migrationToken is required');
      }

      const migration = await this.prisma.accountMigration.findUnique({
        where: { token: migrationToken },
      });
      if (!migration) {
        return ApiResponseDto.error(404, '迁移凭证不存在');
      }
      const currentMigration = await this.expireMigrationIfNeeded(migration);

      if (
        currentMigration.status !== 'PENDING' &&
        ![
          currentMigration.sourceUserId,
          currentMigration.verifiedUserId,
          currentMigration.targetUserId,
        ].includes(requestUser.userId)
      ) {
        return ApiResponseDto.error(403, '当前账号不能查看这次迁移');
      }

      const [sourceUser, verifiedUser, targetUser] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: currentMigration.sourceUserId },
          include: this.userSummaryInclude(),
        }),
        currentMigration.verifiedUserId
          ? this.prisma.user.findUnique({
              where: { id: currentMigration.verifiedUserId },
              include: this.userSummaryInclude(),
            })
          : Promise.resolve(null),
        currentMigration.targetUserId
          ? this.prisma.user.findUnique({
              where: { id: currentMigration.targetUserId },
              include: this.userSummaryInclude(),
            })
          : Promise.resolve(null),
      ]);
      const sourceSummary = sourceUser ? this.buildUserSummary(sourceUser) : null;
      const metadata = (currentMigration.metadata as Record<string, unknown> | null) || {};

      return ApiResponseDto.success({
        status: currentMigration.status,
        migrationToken: currentMigration.token,
        expiresAt: currentMigration.expiresAt,
        phone: currentMigration.phone ? this.maskPhone(currentMigration.phone) : null,
        sourceUser: sourceSummary,
        verifiedUser: verifiedUser ? this.buildUserSummary(verifiedUser) : null,
        targetUser: targetUser ? this.buildUserSummary(targetUser) : null,
        sourceDataCount: sourceSummary
          ? this.getSyncableUserDataCount(sourceSummary)
          : Number(metadata.sourceDataCount || 0),
        syncableSourceData:
          currentMigration.status === 'PHONE_VERIFIED' ||
          (sourceSummary ? this.getSyncableUserDataCount(sourceSummary) > 0 : false),
        noSyncableSourceData: metadata.migrationOutcome === 'NO_LEGACY_DATA',
        alreadyLinked: metadata.migrationOutcome === 'ALREADY_LINKED',
        migrationOutcome:
          typeof metadata.migrationOutcome === 'string'
            ? metadata.migrationOutcome
            : undefined,
        needsConfirmation: currentMigration.status === 'PHONE_VERIFIED',
      });
    } catch (error: any) {
      console.error('[Account Migration Status] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '查询迁移状态失败');
    }
  }

  @Get('migration/legacy-status')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get current user legacy migration status' })
  async getLegacyMigrationStatus(
    @CurrentUser() requestUser: RequestUser,
  ): Promise<any> {
    try {
      const migration = await this.buildLegacyMigrationState(requestUser.userId);
      return ApiResponseDto.success(migration);
    } catch (error: any) {
      console.error('[Legacy Migration Status] ERROR:', error);
      return ApiResponseDto.error(500, error.message || '查询旧版迁移状态失败');
    }
  }

  @Post('admin-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Admin login with username and password' })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'Success' },
        data: {
          type: 'object',
          properties: {
            token: { type: 'string' },
            userId: { type: 'string' },
            username: { type: 'string' },
            role: { type: 'string' },
          },
        },
      },
    },
  })
  async adminLogin(@Body() dto: AdminLoginRequestDto): Promise<any> {
    try {
      // Validate input
      if (!dto.username || !dto.password) {
        return ApiResponseDto.error(400, '用户名和密码不能为空');
      }

      // Find user by username (nickname field)
      const user = await this.prisma.user.findFirst({
        where: {
          nickname: dto.username,
          role: { in: ['STAFF', 'ADMIN'] },
        },
      });

      if (!user) {
        return ApiResponseDto.error(401, '用户名或密码错误');
      }

      // Check if password exists
      if (!user.password) {
        return ApiResponseDto.error(401, '该账号未设置密码，请联系管理员');
      }

      // Verify password
      const isPasswordValid = await bcrypt.compare(dto.password, user.password);
      if (!isPasswordValid) {
        return ApiResponseDto.error(401, '用户名或密码错误');
      }

      // Check user status
      if (user.status !== 'ACTIVE') {
        return ApiResponseDto.error(403, '账号已被禁用');
      }

      // Update last login time
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      // Generate JWT token
      const token = this.jwtAuthService.generateTokenForUser(
        user.id,
        user.role,
      );

      return ApiResponseDto.success({
        token,
        userId: user.id,
        username: user.nickname,
        role: user.role,
      });
    } catch (error: any) {
      return ApiResponseDto.error(500, error.message || '登录失败');
    }
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard, AdminGuard)
  @ApiOperation({ summary: 'Change current admin password' })
  @ApiResponse({
    status: 200,
    description: 'Password changed successfully',
  })
  async changeAdminPassword(
    @CurrentUser() currentUser: RequestUser,
    @Body() dto: AdminChangePasswordRequestDto,
  ): Promise<any> {
    try {
      const currentPassword = dto.currentPassword?.trim();
      const newPassword = dto.newPassword?.trim();

      if (!currentPassword || !newPassword) {
        return ApiResponseDto.error(400, '当前密码和新密码不能为空');
      }

      if (newPassword.length < 8 || newPassword.length > 64) {
        return ApiResponseDto.error(400, '新密码长度需为8-64位');
      }

      const user = await this.prisma.user.findUnique({
        where: { id: currentUser.userId },
        select: {
          id: true,
          password: true,
          status: true,
        },
      });

      if (!user) {
        return ApiResponseDto.error(404, '账号不存在');
      }

      if (user.status !== 'ACTIVE') {
        return ApiResponseDto.error(403, '账号已被禁用');
      }

      if (!user.password) {
        return ApiResponseDto.error(
          400,
          '当前账号未设置密码，请先联系管理员初始化密码',
        );
      }

      const isCurrentPasswordValid = await bcrypt.compare(
        currentPassword,
        user.password,
      );
      if (!isCurrentPasswordValid) {
        return ApiResponseDto.error(401, '当前密码错误');
      }

      const isSamePassword = await bcrypt.compare(newPassword, user.password);
      if (isSamePassword) {
        return ApiResponseDto.error(400, '新密码不能与当前密码相同');
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { password: hashedPassword },
      });

      return ApiResponseDto.success({ changed: true });
    } catch (error: any) {
      return ApiResponseDto.error(500, error.message || '修改密码失败');
    }
  }

  private normalizeAppId(appId?: string | null): string | undefined {
    const normalized = appId?.trim();
    return normalized || undefined;
  }

  private isPrimaryApp(appId: string): boolean {
    return appId === this.wechatService.getPrimaryAppId();
  }

  private async expireMigrationIfNeeded(
    migration: AccountMigration,
  ): Promise<AccountMigration> {
    if (
      ['PENDING', 'PHONE_VERIFIED'].includes(migration.status) &&
      migration.expiresAt.getTime() <= Date.now()
    ) {
      return this.prisma.accountMigration.update({
        where: { id: migration.id },
        data: { status: 'EXPIRED' },
      });
    }

    return migration;
  }

  private async getUsableMigration(
    migrationToken: string,
    allowedStatuses: AccountMigrationStatus[] = ['PENDING', 'PHONE_VERIFIED'],
  ): Promise<AccountMigration | null> {
    const token = migrationToken?.trim();
    if (!token) {
      return null;
    }

    const migration = await this.prisma.accountMigration.findUnique({
      where: { token },
    });
    if (!migration) {
      return null;
    }

    const normalized = await this.expireMigrationIfNeeded(migration);
    if (!allowedStatuses.includes(normalized.status)) {
      return null;
    }

    return normalized;
  }

  private async findLatestPendingMigrationByPhone(
    phone: string,
  ): Promise<AccountMigration | null> {
    const migration = await this.prisma.accountMigration.findFirst({
      where: {
        phone,
        status: { in: ['PENDING', 'PHONE_VERIFIED'] },
        expiresAt: { gt: new Date() },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return migration ? this.expireMigrationIfNeeded(migration) : null;
  }

  private async findLatestMigrationForUser(
    userId: string,
  ): Promise<AccountMigration | null> {
    return this.prisma.accountMigration.findFirst({
      where: {
        OR: [
          { sourceUserId: userId },
          { verifiedUserId: userId },
          { targetUserId: userId },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private async buildLegacyMigrationState(userId: string): Promise<{
    status: AccountMigrationStatus | 'NONE';
    completed: boolean;
    noSyncableData: boolean;
    outcome: string | null;
    phone: string | null;
    confirmedAt: Date | null;
    expiresAt: Date | null;
  }> {
    const migration = await this.findLatestMigrationForUser(userId);
    if (!migration) {
      return {
        status: 'NONE',
        completed: false,
        noSyncableData: false,
        outcome: null,
        phone: null,
        confirmedAt: null,
        expiresAt: null,
      };
    }

    const current = await this.expireMigrationIfNeeded(migration);
    const metadata = (current.metadata as Record<string, unknown>) || {};
    const outcome =
      typeof metadata.migrationOutcome === 'string'
        ? metadata.migrationOutcome
        : null;
    return {
      status: current.status,
      completed:
        current.status === 'CONFIRMED' && outcome !== 'NO_LEGACY_DATA',
      noSyncableData:
        current.status === 'CONFIRMED' && outcome === 'NO_LEGACY_DATA',
      outcome,
      phone: current.phone ? this.maskPhone(current.phone) : null,
      confirmedAt: current.confirmedAt,
      expiresAt: current.expiresAt,
    };
  }

  private async findUserByWechatIdentity(
    appId: string,
    openid: string,
    unionid?: string,
  ): Promise<User | null> {
    const identity = await this.prisma.userWechatIdentity.findUnique({
      where: {
        appId_openid: {
          appId,
          openid,
        },
      },
      include: { user: true },
    });

    if (identity?.user) {
      return identity.user;
    }

    const legacyOpenidUser = await this.prisma.user.findUnique({
      where: { wechatOpenid: openid },
    });
    if (legacyOpenidUser) {
      return legacyOpenidUser;
    }

    if (unionid) {
      return this.prisma.user.findUnique({
        where: { wechatUnionid: unionid },
      });
    }

    return null;
  }

  private async attachWechatIdentity(
    user: User,
    input: {
      appId: string;
      openid: string;
      unionid?: string;
      sessionKey?: string;
    },
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      await tx.userWechatIdentity.upsert({
        where: {
          appId_openid: {
            appId: input.appId,
            openid: input.openid,
          },
        },
        create: {
          userId: user.id,
          appId: input.appId,
          openid: input.openid,
          unionid: input.unionid,
          sessionKey: input.sessionKey,
          lastLoginAt: new Date(),
        },
        update: {
          userId: user.id,
          unionid: input.unionid,
          sessionKey: input.sessionKey,
          lastLoginAt: new Date(),
        },
      });

      let shouldRefreshLegacyOpenid =
        this.isPrimaryApp(input.appId) || !user.wechatOpenid;
      if (shouldRefreshLegacyOpenid && input.openid !== user.wechatOpenid) {
        const openidOwner = await tx.user.findUnique({
          where: { wechatOpenid: input.openid },
          select: { id: true },
        });
        if (openidOwner && openidOwner.id !== user.id) {
          shouldRefreshLegacyOpenid = false;
        }
      }

      return tx.user.update({
        where: { id: user.id },
        data: {
          ...(shouldRefreshLegacyOpenid && { wechatOpenid: input.openid }),
          ...(!user.wechatUnionid &&
            input.unionid && { wechatUnionid: input.unionid }),
          lastLoginAt: new Date(),
        },
      });
    });
  }

  @Post('wechat/sync-unionid')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Silently backfill WeChat unionid for already-logged-in miniapp users',
  })
  async syncWechatUnionid(
    @Body() body: { code?: string; appId?: string },
    @CurrentUser() requestUser: RequestUser,
  ) {
    const code = body?.code?.trim();
    if (!code) {
      return ApiResponseDto.success({ synced: false, reason: 'missing_code' });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: requestUser.userId },
    });
    if (!user || user.status !== 'ACTIVE') {
      return ApiResponseDto.success({ synced: false, reason: 'inactive_user' });
    }
    if (user.wechatUnionid) {
      await this.backfillCustomerServiceConversationsByUnionid(
        user.id,
        user.wechatUnionid,
      );
      return ApiResponseDto.success({ synced: true, alreadyBound: true });
    }

    try {
      const wechatUser = await this.wechatService.code2Session(
        code,
        this.normalizeAppId(body?.appId),
      );
      const appId = wechatUser.appId || this.normalizeAppId(body?.appId) || '';
      const unionid = wechatUser.unionid?.trim();
      if (!unionid) {
        return ApiResponseDto.success({
          synced: false,
          reason: 'unionid_unavailable',
        });
      }

      // 安全校验：确认该 openid 确实归属当前用户（或尚未归属其他活跃用户），防止串号
      const existingIdentity = appId
        ? await this.prisma.userWechatIdentity.findUnique({
            where: {
              appId_openid: {
                appId,
                openid: wechatUser.openid,
              },
            },
            include: { user: { select: { id: true, status: true } } },
          })
        : null;
      if (
        existingIdentity &&
        existingIdentity.userId !== user.id &&
        existingIdentity.user?.status === 'ACTIVE'
      ) {
        return ApiResponseDto.success({
          synced: false,
          reason: 'openid_belongs_to_other_user',
        });
      }
      if (
        user.wechatOpenid &&
        user.wechatOpenid !== wechatUser.openid &&
        existingIdentity?.userId !== user.id
      ) {
        return ApiResponseDto.success({
          synced: false,
          reason: 'openid_mismatch',
        });
      }

      // 确认 unionid 没被其他账号占用，避免唯一键冲突
      const existingUnionOwner = await this.prisma.user.findUnique({
        where: { wechatUnionid: unionid },
        select: { id: true },
      });
      if (existingUnionOwner && existingUnionOwner.id !== user.id) {
        return ApiResponseDto.success({
          synced: false,
          reason: 'unionid_already_bound',
        });
      }

      await this.attachWechatIdentity(user, {
        appId,
        openid: wechatUser.openid,
        unionid,
        sessionKey: wechatUser.sessionKey,
      });
      await this.backfillCustomerServiceConversationsByUnionid(user.id, unionid);

      return ApiResponseDto.success({ synced: true, alreadyBound: false });
    } catch (error: any) {
      return ApiResponseDto.success({
        synced: false,
        reason: error?.message || 'sync_failed',
      });
    }
  }

  private async backfillCustomerServiceConversationsByUnionid(
    userId: string,
    unionid: string,
  ) {
    try {
      await this.prisma.customerServiceConversation.updateMany({
        where: {
          customerUnionid: unionid,
          customerId: null,
        },
        data: { customerId: userId },
      });
    } catch {
      // 旁路回填失败不影响登录主流程
    }
  }

  private userSummaryInclude() {
    return {
      _count: {
        select: {
          dogs: true,
          orders: true,
          supplementOrders: true,
          addresses: true,
          diySheets: true,
          favoriteRecipes: true,
          customRecipeOrders: true,
        },
      },
    } as const;
  }

  private buildUserSummary(user: any) {
    return {
      id: user.id,
      nickname: user.nickname || '微信用户',
      avatarUrl: user.avatarUrl,
      role: user.role,
      phone: user.phone,
      phoneBound: !!user.phone,
      dogCount: user._count?.dogs || 0,
      orderCount: user._count?.orders || 0,
      supplementOrderCount: user._count?.supplementOrders || 0,
      addressCount: user._count?.addresses || 0,
      diySheetCount: user._count?.diySheets || 0,
      favoriteRecipeCount: user._count?.favoriteRecipes || 0,
      customRecipeOrderCount: user._count?.customRecipeOrders || 0,
    };
  }

  private getSyncableUserDataCount(summary: any): number {
    return [
      summary.dogCount,
      summary.orderCount,
      summary.addressCount,
      summary.diySheetCount,
      summary.favoriteRecipeCount,
      summary.customRecipeOrderCount,
    ].reduce((total, count) => total + Number(count || 0), 0);
  }

  private buildBoundResponse(user: any) {
    const token = this.jwtAuthService.generateTokenForUser(user.id, user.role);
    return {
      status: 'BOUND',
      token,
      userId: user.id,
      role: user.role,
      phoneBound: true,
      user: this.buildUserSummary(user),
    };
  }

  private maskPhone(phone: string): string {
    if (phone.length !== 11) return phone;
    return phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
  }

  private normalizePhone(phone?: string | null): string | null {
    const normalized = phone?.replace(/\s+/g, '').trim();
    if (!normalized) return null;
    return /^1[3-9]\d{9}$/.test(normalized) ? normalized : null;
  }

  private resolveMergedRole(
    ...roles: Array<User['role'] | string | null | undefined>
  ): User['role'] {
    if (roles.includes('ADMIN')) return 'ADMIN' as User['role'];
    if (roles.includes('STAFF')) return 'STAFF' as User['role'];
    return 'CUSTOMER' as User['role'];
  }

  private async mergeUserAccounts(
    sourceUserId: string,
    targetUserId: string,
    phone: string,
  ): Promise<any> {
    if (sourceUserId === targetUserId) {
      return this.prisma.user.update({
        where: { id: targetUserId },
        data: { phone },
        include: this.userSummaryInclude(),
      });
    }

    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const [sourceUser, targetUser] = await Promise.all([
        tx.user.findUnique({ where: { id: sourceUserId } }),
        tx.user.findUnique({ where: { id: targetUserId } }),
      ]);

      if (!sourceUser || !targetUser) {
        throw new Error('待同步账号不存在，请重新登录后再试');
      }

      const mergedRole = this.resolveMergedRole(
        sourceUser.role,
        targetUser.role,
      );

      const targetFavorites = await tx.favoriteRecipe.findMany({
        where: { userId: targetUserId },
        select: { recipeId: true },
      });
      const targetFavoriteIds = targetFavorites.map((item) => item.recipeId);
      if (targetFavoriteIds.length > 0) {
        await tx.favoriteRecipe.deleteMany({
          where: {
            userId: sourceUserId,
            recipeId: { in: targetFavoriteIds },
          },
        });
      }

      await Promise.all([
        tx.dog.updateMany({
          where: { ownerId: sourceUserId },
          data: { ownerId: targetUserId },
        }),
        tx.address.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.order.updateMany({
          where: { customerId: sourceUserId },
          data: { customerId: targetUserId },
        }),
        tx.orderPricingSnapshot.updateMany({
          where: { customerId: sourceUserId },
          data: { customerId: targetUserId },
        }),
        tx.dIYSheet.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.customRecipeOrder.updateMany({
          where: { customerId: sourceUserId },
          data: { customerId: targetUserId },
        }),
        tx.favoriteRecipe.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.recipeReview.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.feedback.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.feedbackReply.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.feedbackReply.updateMany({
          where: { replyToUserId: sourceUserId },
          data: { replyToUserId: targetUserId },
        }),
        tx.userWechatIdentity.updateMany({
          where: { userId: sourceUserId },
          data: { userId: targetUserId },
        }),
        tx.customerServiceConversation.updateMany({
          where: { customerId: sourceUserId },
          data: { customerId: targetUserId },
        }),
      ]);

      await tx.user.update({
        where: { id: sourceUserId },
        data: {
          phone: null,
          wechatOpenid: null,
          wechatUnionid: null,
          status: 'INACTIVE',
          nickname: sourceUser.nickname
            ? `${sourceUser.nickname}(已合并)`
            : '已合并账号',
        },
      });

      return tx.user.update({
        where: { id: targetUserId },
        data: {
          role: mergedRole,
          phone,
          wechatOpenid: sourceUser.wechatOpenid || targetUser.wechatOpenid,
          wechatUnionid: targetUser.wechatUnionid || sourceUser.wechatUnionid,
          lastLoginAt: new Date(),
        },
        include: this.userSummaryInclude(),
      });
    });
  }
}
