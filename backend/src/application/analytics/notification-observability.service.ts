import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CUSTOMER_TEST_USER_ID,
  inferNotificationScene,
  parseWechatErrorCode,
} from './telemetry-contract';

export interface SubscribeDeliveryObservation {
  openid: string;
  templateId: string;
  targetPage?: string | null;
  success: boolean;
  isMock?: boolean;
  error?: string | null;
  scene?: string | null;
  customerId?: string | null;
  bizType?: string | null;
  bizId?: string | null;
}

export interface InboxDeliveryObservation {
  customerId: string;
  category: string;
  linkType?: string | null;
  linkId?: string | null;
  success: boolean;
}

/**
 * 通知触达与送达观测服务（订阅消息 × 站内消息）。
 * 严守「只观测、不阻断主流程」原则：所有写入异常就地吞掉。
 */
@Injectable()
export class NotificationObservabilityService {
  private readonly logger = new Logger(NotificationObservabilityService.name);

  constructor(private readonly prisma: PrismaService) {}

  async recordSubscribeDelivery(
    input: SubscribeDeliveryObservation,
  ): Promise<void> {
    try {
      const errorCode = parseWechatErrorCode(input.error);
      let status = 'SENT';
      if (input.isMock) {
        status = 'MOCK_SENT';
      } else if (!input.success) {
        status =
          errorCode === '43101' ? 'SKIPPED_UNSUBSCRIBED' : 'FAILED';
      }

      let customerId = input.customerId || null;
      let isInternal = customerId === CUSTOMER_TEST_USER_ID;

      if (!customerId && input.openid) {
        const user = await this.prisma.user
          .findFirst({
            where: { wechatOpenid: input.openid },
            select: { id: true, role: true },
          })
          .catch(() => null);
        if (user) {
          customerId = user.id;
          isInternal =
            user.id === CUSTOMER_TEST_USER_ID ||
            user.role === 'STAFF' ||
            user.role === 'ADMIN';
        }
      } else if (customerId && !isInternal) {
        const user = await this.prisma.user
          .findUnique({
            where: { id: customerId },
            select: { role: true },
          })
          .catch(() => null);
        if (user && (user.role === 'STAFF' || user.role === 'ADMIN')) {
          isInternal = true;
        }
      }

      await this.prisma.notificationDeliveryLog.create({
        data: {
          customerId,
          openid: input.openid ? input.openid.slice(0, 80) : null,
          channel: 'SUBSCRIBE',
          scene: (
            input.scene ||
            inferNotificationScene(input.targetPage, input.templateId)
          ).slice(0, 60),
          templateId: input.templateId ? input.templateId.slice(0, 120) : null,
          targetPage: input.targetPage ? input.targetPage.slice(0, 200) : null,
          bizType: input.bizType ? input.bizType.slice(0, 40) : null,
          bizId: input.bizId ? input.bizId.slice(0, 64) : null,
          status,
          errorCode,
          errorMessage: input.error ? String(input.error).slice(0, 300) : null,
          isInternal,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to record subscribe notification delivery: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async recordInboxDelivery(input: InboxDeliveryObservation): Promise<void> {
    try {
      let isInternal = input.customerId === CUSTOMER_TEST_USER_ID;
      if (!isInternal) {
        const user = await this.prisma.user
          .findUnique({
            where: { id: input.customerId },
            select: { role: true },
          })
          .catch(() => null);
        if (user && (user.role === 'STAFF' || user.role === 'ADMIN')) {
          isInternal = true;
        }
      }

      await this.prisma.notificationDeliveryLog.create({
        data: {
          customerId: input.customerId,
          channel: 'INBOX',
          scene: String(input.category || 'SYSTEM').slice(0, 60),
          bizType: input.linkType ? String(input.linkType).slice(0, 40) : null,
          bizId: input.linkId ? String(input.linkId).slice(0, 64) : null,
          status: input.success ? 'SENT' : 'FAILED',
          isInternal,
        },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to record inbox notification delivery: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
