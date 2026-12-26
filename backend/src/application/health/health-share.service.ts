import {
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { AllergyReportService } from './allergy-report.service';
import {
  HEALTH_ATTACHMENT_CATEGORY_LABELS,
  normalizeStructuredAttachmentItems,
  resolveHealthAttachmentFileType,
  type HealthAttachmentCategory,
  type HealthAttachmentFileType,
} from '../../domain/health/structured-attachment';
import {
  dedupeStructuredLabItems,
  normalizeStructuredLabItems,
  summarizeStructuredLabItems,
  type LabSummaryResult,
  type StructuredLabItem,
} from '../../domain/health/structured-lab';
import {
  normalizeStructuredMedicationItems,
  type StructuredMedicationItem,
} from '../../domain/health/structured-medication';
import {
  HealthTimelineService,
  formatCheckupType,
  formatMedicalStatus,
  toDateText,
} from './health-timeline.service';
import { isCustomOrderPlaceholderMedicalRecord } from './health.service';

/** 分享形态 */
export type HealthShareContentMode = 'SUMMARY' | 'FILES' | 'BOTH';

/** 受众视图模式：临床转诊单（给兽医） vs 照护交代卡（给朋友/寄养） */
export type HealthShareAudienceMode = 'VET' | 'FRIEND';

/** 记录时间/范围筛选：全部历史 / 近1年 / 指定某几条记录 */
export type HealthShareScopeMode = 'ALL' | 'YEAR_1' | 'SELECTED';

/** 可以逐项开关的摘要分区（默认全给，顾客自己取消） */
export const HEALTH_SHARE_SECTIONS = [
  'allergies',
  'ongoing',
  'visits',
  'checkups',
  'vaccines',
  'weight',
  'diet',
  'history',
] as const;

export type HealthShareSection = (typeof HEALTH_SHARE_SECTIONS)[number];

export const HEALTH_SHARE_SECTION_LABELS: Record<HealthShareSection, string> = {
  allergies: '过敏与忌口',
  ongoing: '进行中与慢性问题',
  visits: '看病履历',
  checkups: '检查履历',
  vaccines: '疫苗与抗体',
  weight: '体重变化',
  diet: '饮食偏好',
  history: '既往病史备注',
};

export type HealthShareAttachmentFileType = HealthAttachmentFileType;

export interface HealthShareAttachment {
  /** 所属分区（用于严格隔离不该泄露的附件） */
  section?: HealthShareSection;
  /** 关联记录 ID（用于将原件缩略图/视频精准挂回对应那次看病或检查卡片） */
  recordId?: string;
  /** 原件语义分类（病历处方 / 化验报告 / X光B超 / 专项报告 / 症状视频） */
  category?: HealthAttachmentCategory;
  categoryLabel?: string;
  /** 展示用：来自哪条记录 */
  label: string;
  /** 展示用：文件名/标签 */
  name: string;
  /** 文件类型（image | pdf | doc | docx | xls | xlsx | video） */
  fileType?: HealthShareAttachmentFileType;
  /** 短视频时长（秒） */
  durationSec?: number;
  /** ⚠️ 真实地址**不下发给公开前端**，由 attachment 接口按令牌转发 */
  sourceUrl: string;
}

export interface SharedClinicalFeedItem {
  id: string;
  kind: 'medical' | 'checkup';
  date: string;
  title: string;
  hospitalName?: string;
  entrySource: 'REPORT_AI' | 'MIXED' | 'OWNER';
  isOngoing: boolean;
  status?: string;
  statusLabel?: string;
  statusCode?: string;
  checkupTypeCode?: string;
  checkupTypeLabel?: string;
  chiefComplaint?: string;
  diagnosis?: string;
  treatment?: string;
  exams?: string;
  vitals?: string;
  medications?: string[];
  medicationItems?: StructuredMedicationItem[];
  findings?: string;
  recommendations?: string;
  followUpDate?: string | null;
  notes?: string;
  labValues?: string;
  labItems?: StructuredLabItem[];
  labSummary?: LabSummaryResult;
  specialMeta?: Record<string, unknown> | null;
  /** 对应 snapshot.attachments 中的下标数组（下发时映射为无直链的 inlineAttachments） */
  attachmentIndexes: number[];
}

export interface SharedGeneticAlert {
  recordId: string;
  date: string;
  gene: string;
  label: string;
  outcome: string;
  rawResult?: string;
  safetyAlert?: string;
}

export interface SharedActiveMedication {
  recordId: string;
  visitDate: string;
  diagnosis: string;
  name: string;
  mode: string;
  dose?: string;
  freq?: number;
  days?: number;
  startDate?: string;
  endDate?: string;
  times?: string[];
}

export interface SharedSafetyAlerts {
  foodAllergies: Array<{ allergen: string; certainty?: string; notes?: string }>;
  vaccineReactions: Array<{
    id: string;
    date: string;
    vaccineName: string;
    reactionTags: string[];
    notes: string;
  }>;
  geneticAlerts: SharedGeneticAlert[];
}

export function resolveShareAttachmentFileType(
  url: string,
  explicitType?: string,
): HealthShareAttachmentFileType {
  return resolveHealthAttachmentFileType(url, explicitType);
}

function buildShareAttachmentDisplayName(
  prefix: string,
  index: number,
  fileType: HealthShareAttachmentFileType,
  customLabel?: string | null,
): string {
  const cleanedLabel = String(customLabel || '').trim();
  if (cleanedLabel) {
    if (fileType !== 'image' && fileType !== 'video' && !cleanedLabel.toLowerCase().endsWith(`.${fileType}`)) {
      return `${cleanedLabel}.${fileType}`;
    }
    return cleanedLabel;
  }
  const base = `${prefix} ${index + 1}`;
  if (fileType === 'image' || fileType === 'video') return base;
  return `${base}.${fileType}`;
}

export interface HealthShareSnapshot {
  dogName: string;
  dogLine: string;
  dogMeta?: {
    breedName?: string | null;
    gender?: string;
    isNeutered?: boolean;
    ageText?: string;
    currentWeightKg?: number;
    recentChangeKg?: number | null;
  };
  contentMode: HealthShareContentMode;
  audienceMode?: HealthShareAudienceMode;
  scopeMode?: HealthShareScopeMode;
  /** 生成时就只包含顾客勾选的分区 */
  summary: Record<string, unknown>;
  /** 取消 5 条硬截断、去重串联后的全量临床看病与检查时间轴 */
  clinicalFeed?: SharedClinicalFeedItem[];
  /** 首屏置顶的医疗安全红线（过敏 / 疫苗严重反应 / 基因用药禁忌） */
  safetyAlerts?: SharedSafetyAlerts;
  /** 当前在吃或长期维持的药物清单（院内单次打针已自动排除） */
  activeMedications?: SharedActiveMedication[];
  attachments: HealthShareAttachment[];
  generatedAt: string;
  /** 给医生/朋友看的一句话说明 */
  note: string;
}

export interface CreateHealthShareOptions {
  contentMode?: string;
  /** 不传 = 全部（医疗信息默认全给） */
  sections?: string[];
  /** VET = 临床转诊单（默认），FRIEND = 朋友/寄养照护交代卡 */
  audienceMode?: string;
  /** ALL = 全部历史（默认），YEAR_1 = 近1年，SELECTED = 指定记录 */
  scopeMode?: string;
  /** scopeMode = SELECTED 时指定的看病/检查记录 ID 列表 */
  selectedRecordIds?: string[];
}

const TOKEN_BYTES = 16; // 32 位十六进制

export function normalizeAudienceMode(value: unknown): HealthShareAudienceMode {
  return String(value || '').trim().toUpperCase() === 'FRIEND' ? 'FRIEND' : 'VET';
}

export function normalizeScopeMode(value: unknown): HealthShareScopeMode {
  const key = String(value || '').trim().toUpperCase();
  if (key === 'YEAR_1' || key === 'SELECTED') return key;
  return 'ALL';
}

@Injectable()
export class HealthShareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timelineService: HealthTimelineService,
    @Optional() private readonly cosService?: TencentCosService,
    @Optional() private readonly allergyReportService?: AllergyReportService,
  ) {}

  /** 生成一份分享（快照 + 令牌） */
  async createShare(
    customerId: string,
    dogId: string,
    options: CreateHealthShareOptions = {},
  ) {
    await this.requireOwnedDog(customerId, dogId);

    const { snapshot, contentMode, audienceMode, scopeMode, sections } =
      await this.composeShareSnapshot(customerId, dogId, options);

    const token = randomBytes(TOKEN_BYTES).toString('hex');
    const record = await this.prisma.dogHealthShareToken.create({
      data: {
        dogId,
        token,
        snapshot: snapshot as unknown as object,
        contentMode,
        createdBy: customerId,
      },
    });

    return {
      token: record.token,
      contentMode: record.contentMode,
      audienceMode,
      scopeMode,
      createdAt: record.createdAt,
      attachmentCount: snapshot.attachments.length,
      recordCount: snapshot.clinicalFeed?.length ?? 0,
      includedSections: sections,
    };
  }

  /**
   * 就地刷新尚未撤销的草稿/分享令牌快照（支撑小程序分享页切换模式后一键直拉微信转发面板）。
   */
  async updateShare(
    customerId: string,
    dogId: string,
    token: string,
    options: CreateHealthShareOptions = {},
  ) {
    await this.requireOwnedDog(customerId, dogId);

    const existing = await this.prisma.dogHealthShareToken.findFirst({
      where: { dogId, token, revokedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Share not found');
    }

    const { snapshot, contentMode, audienceMode, scopeMode, sections } =
      await this.composeShareSnapshot(customerId, dogId, options);

    if (typeof (this.prisma.dogHealthShareToken as any)?.updateMany === 'function') {
      const updated = await this.prisma.dogHealthShareToken.updateMany({
        where: { id: existing.id, dogId, revokedAt: null },
        data: {
          snapshot: snapshot as unknown as object,
          contentMode,
        },
      });
      if (!updated || updated.count === 0) {
        throw new NotFoundException('Share not found');
      }
    } else {
      await this.prisma.dogHealthShareToken.update({
        where: { id: existing.id },
        data: {
          snapshot: snapshot as unknown as object,
          contentMode,
        },
      });
    }

    return {
      token,
      contentMode,
      audienceMode,
      scopeMode,
      attachmentCount: snapshot.attachments.length,
      recordCount: snapshot.clinicalFeed?.length ?? 0,
      includedSections: sections,
    };
  }

  /**
   * 本机当面递手机给医生/朋友看（主人鉴权态直读预览，不额外产生持久外部分享链接）。
   */
  async previewShare(
    customerId: string,
    dogId: string,
    options: CreateHealthShareOptions = {},
  ) {
    await this.requireOwnedDog(customerId, dogId);
    const { snapshot } = await this.composeShareSnapshot(
      customerId,
      dogId,
      options,
    );
    return this.formatPublicSharePayload(snapshot, null);
  }

  private async composeShareSnapshot(
    customerId: string,
    dogId: string,
    options: CreateHealthShareOptions = {},
  ) {
    const contentMode = normalizeContentMode(options.contentMode);
    const audienceMode = normalizeAudienceMode(options.audienceMode);
    const rawSelectedIds = Array.isArray(options.selectedRecordIds)
      ? Array.from(
          new Set(
            options.selectedRecordIds
              .map((id) => String(id || '').trim())
              .filter(Boolean),
          ),
        )
      : [];
    const scopeMode: HealthShareScopeMode =
      normalizeScopeMode(options.scopeMode) === 'SELECTED' &&
      rawSelectedIds.length > 0
        ? 'SELECTED'
        : normalizeScopeMode(options.scopeMode) === 'YEAR_1'
          ? 'YEAR_1'
          : 'ALL';

    const sections = normalizeSections(options.sections);
    const summary = await this.timelineService.getVisitSummary(
      customerId,
      dogId,
    );

    const includeFiles = contentMode === 'FILES' || contentMode === 'BOTH';
    const clinicalData = await this.collectClinicalFeedAndAttachments({
      dogId,
      sections,
      includeFiles,
      scopeMode,
      selectedRecordIds: rawSelectedIds,
      summary,
    });

    const scopedSummary =
      scopeMode === 'ALL'
        ? summary
        : (() => {
            const allowedIds = new Set(
              clinicalData.clinicalFeed.map((item) => String(item.id)),
            );
            return {
              ...summary,
              ongoingConditions: Array.isArray(summary?.ongoingConditions)
                ? summary.ongoingConditions.filter((item: any) =>
                    allowedIds.has(String(item?.id || '')),
                  )
                : [],
              recentVisits: Array.isArray(summary?.recentVisits)
                ? summary.recentVisits.filter((item: any) =>
                    allowedIds.has(String(item?.id || '')),
                  )
                : [],
              recentCheckups: Array.isArray(summary?.recentCheckups)
                ? summary.recentCheckups.filter((item: any) =>
                    allowedIds.has(String(item?.id || '')),
                  )
                : [],
            };
          })();

    const snapshot = buildSnapshot({
      summary: scopedSummary,
      contentMode,
      audienceMode,
      scopeMode,
      sections,
      attachments: includeFiles ? clinicalData.attachments : [],
      clinicalFeed: clinicalData.clinicalFeed,
      safetyAlerts: clinicalData.safetyAlerts,
      activeMedications: clinicalData.activeMedications,
    });

    return {
      snapshot,
      contentMode,
      audienceMode,
      scopeMode,
      sections,
    };
  }

  /** 这只狗还没被停止分享的记录 */
  async listShares(customerId: string, dogId: string) {
    await this.requireOwnedDog(customerId, dogId);

    const records = await this.prisma.dogHealthShareToken.findMany({
      where: { dogId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => {
      const snapshot = record.snapshot as unknown as HealthShareSnapshot;
      return {
        token: record.token,
        contentMode: record.contentMode,
        audienceMode: snapshot?.audienceMode || 'VET',
        scopeMode: snapshot?.scopeMode || 'ALL',
        createdAt: record.createdAt,
        attachmentCount: Array.isArray(snapshot?.attachments)
          ? snapshot.attachments.length
          : 0,
        recordCount: Array.isArray(snapshot?.clinicalFeed)
          ? snapshot.clinicalFeed.length
          : undefined,
      };
    });
  }

  /** 停止分享：写 revokedAt，链接与附件立刻失效 */
  async revokeShare(customerId: string, dogId: string, token: string) {
    await this.requireOwnedDog(customerId, dogId);

    const record = await this.prisma.dogHealthShareToken.findFirst({
      where: { dogId, token },
    });
    if (!record) {
      throw new NotFoundException('Share not found');
    }

    if (!record.revokedAt) {
      await this.prisma.dogHealthShareToken.update({
        where: { id: record.id },
        data: { revokedAt: new Date() },
      });
    }

    return { token, revoked: true };
  }

  /**
   * 医生/朋友侧读取（**不需要登录**）。
   *
   * 附件的真实地址在这里被彻底剥掉，换成走本服务转发的相对路径。
   */
  async getPublicShare(token: string) {
    const record = await this.findActiveShare(token);
    const snapshot = record.snapshot as unknown as HealthShareSnapshot;
    return this.formatPublicSharePayload(snapshot, token);
  }

  private formatPublicSharePayload(
    snapshot: HealthShareSnapshot | null | undefined,
    token: string | null,
  ) {
    const rawAttachments = Array.isArray(snapshot?.attachments)
      ? snapshot!.attachments
      : [];

    const mappedAttachments = rawAttachments.map((attachment, index) => {
      const fileType =
        attachment.fileType ||
        resolveShareAttachmentFileType(attachment.sourceUrl);
      const category: HealthAttachmentCategory =
        attachment.category ||
        (fileType === 'video' ? 'SYMPTOM_VIDEO' : 'OTHER');
      const resolvedPreviewUrl = (() => {
        if (token) return `/api/v1/shared-health/${token}/attachment/${index}`;
        const rawSource = String(attachment.sourceUrl || '').trim();
        if (
          rawSource &&
          typeof this.cosService?.getSensitiveMediaUrl === 'function' &&
          (!/^https?:\/\//i.test(rawSource) ||
            (typeof this.cosService?.isOwnedAssetUrl === 'function' &&
              this.cosService.isOwnedAssetUrl(rawSource)))
        ) {
          return this.cosService.getSensitiveMediaUrl(rawSource, 3600) || rawSource;
        }
        return rawSource;
      })();

      return {
        index,
        section: attachment.section,
        recordId: attachment.recordId,
        category,
        categoryLabel:
          attachment.categoryLabel ||
          HEALTH_ATTACHMENT_CATEGORY_LABELS[category] ||
          '检查原件',
        label: attachment.label,
        name: attachment.name,
        fileType,
        ...(attachment.durationSec ? { durationSec: attachment.durationSec } : {}),
        // token 存在时一律走令牌校验转发地址，绝不泄露 COS 直链；
        // token 为 null 仅限主人在自己手机上本机鉴权预览（私有 COS key 同样通过短期代理签发）
        url: resolvedPreviewUrl,
      };
    });

    const clinicalFeed = Array.isArray(snapshot?.clinicalFeed)
      ? snapshot!.clinicalFeed.map((item) => {
          const idxs = Array.isArray(item.attachmentIndexes)
            ? item.attachmentIndexes
            : [];
          const inlineAttachments = idxs
            .map((idx) => mappedAttachments[idx])
            .filter(Boolean)
            .map((att) => ({
              ...att,
              recordLabel: att.label,
              label: att.name,
            }));
          const { attachmentIndexes: _unused, ...rest } = item;
          return {
            ...rest,
            inlineAttachments,
          };
        })
      : undefined;

    return {
      dogName: snapshot?.dogName || '',
      dogLine: snapshot?.dogLine || '',
      ...(snapshot?.dogMeta ? { dogMeta: snapshot.dogMeta } : {}),
      contentMode: snapshot?.contentMode || 'SUMMARY',
      audienceMode: snapshot?.audienceMode || 'VET',
      scopeMode: snapshot?.scopeMode || 'ALL',
      summary: snapshot?.summary || {},
      ...(clinicalFeed !== undefined ? { clinicalFeed } : {}),
      ...(snapshot?.safetyAlerts ? { safetyAlerts: snapshot.safetyAlerts } : {}),
      ...(snapshot?.activeMedications
        ? { activeMedications: snapshot.activeMedications }
        : {}),
      generatedAt: snapshot?.generatedAt || '',
      note: snapshot?.note || '',
      attachments: mappedAttachments,
    };
  }

  /** 取某个附件的真实地址（仅供转发接口内部使用） */
  async resolveAttachmentSource(
    token: string,
    index: number,
  ): Promise<HealthShareAttachment> {
    const record = await this.findActiveShare(token);
    const snapshot = record.snapshot as unknown as HealthShareSnapshot;
    const attachments = Array.isArray(snapshot?.attachments)
      ? snapshot.attachments
      : [];

    if (!Number.isInteger(index) || index < 0 || index >= attachments.length) {
      throw new NotFoundException('Attachment not found');
    }

    const attachment = attachments[index];
    const rawSource = String(attachment.sourceUrl || '').trim();
    const isPrivateOrRawKey =
      rawSource &&
      (!/^https?:\/\//i.test(rawSource) ||
        rawSource.includes('custom-recipe-sensitive-attachments/') ||
        rawSource.includes('purchase-order-screenshots/') ||
        rawSource.includes('/api/v1/media/sensitive/'));
    if (
      isPrivateOrRawKey &&
      typeof this.cosService?.getSignedUrl === 'function'
    ) {
      const signedUrl = await this.cosService.getSignedUrl(rawSource, 300);
      if (signedUrl) {
        return {
          ...attachment,
          sourceUrl: signedUrl,
        };
      }
    }

    return attachment;
  }

  private async findActiveShare(token: string) {
    const record = await this.prisma.dogHealthShareToken.findUnique({
      where: { token },
    });

    if (!record) {
      throw new NotFoundException('Share link not found');
    }
    if (record.revokedAt) {
      throw new GoneException('This share has been stopped');
    }

    return record;
  }

  /**
   * 聚合完整临床时间轴、置顶安全红线、当前在吃药与严格按分区/记录隔离的原件列表。
   */
  private async collectClinicalFeedAndAttachments(input: {
    dogId: string;
    sections: HealthShareSection[];
    includeFiles: boolean;
    scopeMode: HealthShareScopeMode;
    selectedRecordIds: string[];
    summary: any;
  }): Promise<{
    attachments: HealthShareAttachment[];
    clinicalFeed: SharedClinicalFeedItem[];
    safetyAlerts: SharedSafetyAlerts;
    activeMedications: SharedActiveMedication[];
  }> {
    const {
      dogId,
      sections,
      includeFiles,
      scopeMode,
      selectedRecordIds,
      summary,
    } = input;
    const picked = new Set<HealthShareSection>(sections);
    const isSelectedScope =
      scopeMode === 'SELECTED' && selectedRecordIds.length > 0;
    const selectedIdSet = new Set(selectedRecordIds);

    const needMedical = picked.has('visits') || picked.has('ongoing');
    const needCheckups = picked.has('checkups');
    const needVaccines = !isSelectedScope && includeFiles && picked.has('vaccines');
    const needAllergies = !isSelectedScope && includeFiles && picked.has('allergies');

    const [
      rawMedical,
      rawCheckups,
      vaccines,
      antibodyTests,
      allergyRecords,
      allergyReports,
    ] = await Promise.all([
      needMedical && this.prisma.medicalRecord?.findMany
        ? this.prisma.medicalRecord.findMany({
            where: { dogId },
            orderBy: { visitDate: 'desc' },
          })
        : Promise.resolve([]),
      needCheckups && this.prisma.checkupRecord?.findMany
        ? this.prisma.checkupRecord.findMany({
            where: { dogId },
            orderBy: { checkupDate: 'desc' },
          })
        : Promise.resolve([]),
      needVaccines && this.prisma.vaccineRecord?.findMany
        ? this.prisma.vaccineRecord.findMany({
            where: { dogId },
            orderBy: { vaccinationDate: 'desc' },
          })
        : Promise.resolve([]),
      needVaccines && this.prisma.antibodyTestRecord?.findMany
        ? this.prisma.antibodyTestRecord.findMany({
            where: { dogId },
            orderBy: { testedAt: 'desc' },
          })
        : Promise.resolve([]),
      needAllergies && this.prisma.allergyRecord?.findMany
        ? this.prisma.allergyRecord.findMany({
            where: { dogId },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      needAllergies && (this.prisma as any).allergyReport?.findMany
        ? (this.prisma as any).allergyReport.findMany({
            where: { dogId },
            orderBy: [{ testDate: 'desc' }, { createdAt: 'desc' }],
          })
        : Promise.resolve([]),
    ]);

    const todayText = toDateText(new Date());
    const year1Cutoff = (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 365);
      return toDateText(d);
    })();

    /**
     * 客观活跃度判定（2026-12-26 去人工状态管理升级）：
     * 家长几乎不会在狗狗病好后手动把记录改成「已痊愈」，因此改按客观事实判断：
     *   1. 明确标为 CHRONIC 的慢性病 → 活跃
     *   2. 有未过期的复诊日期（>= 今天）→ 活跃
     *   3. 有仍在疗程内或长期维持（LONG_TERM）的非院内打针用药 → 活跃
     * 其余旧看病记录即便默认 status=TREATING，也自动归入平静历史病历。
     */
    const isMedicalRecordCurrentlyActive = (record: any): boolean => {
      const st = String(record?.status || '').toUpperCase();
      if (st === 'RECOVERED') return false;
      if (st === 'CHRONIC') return true;
      const followUp = record?.followUpDate ? toDateText(record.followUpDate) : '';
      if (followUp && followUp >= todayText) return true;
      const vDate = toDateText(record?.visitDate);
      const meds = normalizeStructuredMedicationItems(
        record?.medicationItems,
        record?.medications,
        vDate || undefined,
      );
      for (const med of meds) {
        if (med.mode === 'IN_CLINIC') continue;
        if (med.mode === 'LONG_TERM') return true;
        const start = med.startDate || vDate;
        if (start && med.days && med.days > 0) {
          const startMs = Date.parse(`${start}T00:00:00Z`);
          const todayMs = Date.parse(`${todayText}T00:00:00Z`);
          if (Number.isFinite(startMs) && Number.isFinite(todayMs)) {
            const endMs = startMs + (med.days - 1) * 86400000;
            if (todayMs <= endMs) return true;
          }
        }
      }
      return false;
    };

    const filteredMedical = (rawMedical as any[]).filter((record) => {
      if (isCustomOrderPlaceholderMedicalRecord(record)) return false;
      const isOngoing = isMedicalRecordCurrentlyActive(record);
      if (!picked.has('visits') && picked.has('ongoing') && !isOngoing) {
        return false;
      }
      if (isSelectedScope) {
        return selectedIdSet.has(String(record.id));
      }
      if (scopeMode === 'YEAR_1') {
        const d = toDateText(record.visitDate);
        return isOngoing || !d || d >= year1Cutoff;
      }
      return true;
    });

    const filteredCheckups = (rawCheckups as any[]).filter((record) => {
      if (isSelectedScope) {
        return selectedIdSet.has(String(record.id));
      }
      if (scopeMode === 'YEAR_1') {
        const d = toDateText(record.checkupDate);
        const isGenetic =
          String(record.checkupType || '').toUpperCase() === 'GENETIC';
        return isGenetic || !d || d >= year1Cutoff;
      }
      return true;
    });

    const attachments: HealthShareAttachment[] = [];

    // 合并看病与检查为单一无重复时间轴（日期倒序，同日看病在前）
    const combinedEntries: Array<
      | { kind: 'medical'; date: string; record: any }
      | { kind: 'checkup'; date: string; record: any }
    > = [
      ...filteredMedical.map((record) => ({
        kind: 'medical' as const,
        date: toDateText(record.visitDate),
        record,
      })),
      ...filteredCheckups.map((record) => ({
        kind: 'checkup' as const,
        date: toDateText(record.checkupDate),
        record,
      })),
    ].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (a.kind === 'medical' ? 0 : 1) - (b.kind === 'medical' ? 0 : 1);
    });

    const clinicalFeed: SharedClinicalFeedItem[] = [];

    for (const entry of combinedEntries) {
      if (entry.kind === 'medical') {
        const r = entry.record;
        const attItems = normalizeStructuredAttachmentItems(
          r.attachmentItems,
          r.attachments,
          'MEDICAL_DOC',
        );
        const attIdxs: number[] = [];
        if (includeFiles) {
          attItems.forEach((att, index) => {
            const fileType = resolveShareAttachmentFileType(
              att.url,
              att.fileType,
            );
            const titleText =
              r.diagnosis || r.chiefComplaint || '看病记录';
            attIdxs.push(attachments.length);
            attachments.push({
              section: 'visits',
              recordId: r.id,
              category: att.category,
              categoryLabel:
                HEALTH_ATTACHMENT_CATEGORY_LABELS[att.category] || '病历/处方',
              label: `看病 ${entry.date} · ${titleText}`,
              name: buildShareAttachmentDisplayName(
                HEALTH_ATTACHMENT_CATEGORY_LABELS[att.category] || '病历报告',
                index,
                fileType,
                att.label,
              ),
              fileType,
              ...(att.durationSec ? { durationSec: att.durationSec } : {}),
              sourceUrl: att.url,
            });
          });
        }

        const labItems = dedupeStructuredLabItems(
          normalizeStructuredLabItems(r.labItems, r.labValues),
        );
        const labSummary = summarizeStructuredLabItems(labItems, r.labValues);
        const medicationItems = normalizeStructuredMedicationItems(
          r.medicationItems,
          r.medications,
          entry.date || undefined,
        );
        const statusCode = String(r.status || 'TREATING');
        const isOngoing = isMedicalRecordCurrentlyActive(r);
        const entrySource: 'REPORT_AI' | 'MIXED' | 'OWNER' =
          r.entrySource === 'REPORT_AI' || r.entrySource === 'MIXED'
            ? r.entrySource
            : attItems.length > 0
              ? 'MIXED'
              : 'OWNER';

        const statusLabel = formatMedicalStatus(statusCode);
        clinicalFeed.push({
          id: String(r.id),
          kind: 'medical',
          date: entry.date,
          title: String(r.diagnosis || r.chiefComplaint || '看病记录').trim(),
          ...(r.hospitalName ? { hospitalName: String(r.hospitalName) } : {}),
          entrySource,
          isOngoing,
          statusCode,
          status: statusLabel,
          statusLabel,
          chiefComplaint: String(r.chiefComplaint || ''),
          diagnosis: String(r.diagnosis || ''),
          treatment: String(r.treatment || ''),
          exams: String(r.exams || ''),
          vitals: String(r.vitals || ''),
          medications: medicationItems.map((m) => m.name),
          medicationItems,
          followUpDate: r.followUpDate ? toDateText(r.followUpDate) : null,
          notes: String(r.notes || ''),
          labValues: String(r.labValues || ''),
          labItems,
          labSummary,
          attachmentIndexes: attIdxs,
        });
      } else {
        const r = entry.record;
        const typeUpper = String(r.checkupType || 'ROUTINE').toUpperCase();
        const defaultCat: HealthAttachmentCategory =
          typeUpper === 'IMAGING'
            ? 'IMAGING'
            : typeUpper === 'ALLERGY' || typeUpper === 'GENETIC'
              ? 'SPECIAL_REPORT'
              : 'LAB_REPORT';
        const attItems = normalizeStructuredAttachmentItems(
          r.attachmentItems,
          r.attachments,
          defaultCat,
        );
        const attIdxs: number[] = [];
        const typeLabel = formatCheckupType(typeUpper);

        if (includeFiles) {
          attItems.forEach((att, index) => {
            const fileType = resolveShareAttachmentFileType(
              att.url,
              att.fileType,
            );
            const titleText = r.findings || typeLabel || '检查记录';
            attIdxs.push(attachments.length);
            attachments.push({
              section: 'checkups',
              recordId: r.id,
              category: att.category,
              categoryLabel:
                HEALTH_ATTACHMENT_CATEGORY_LABELS[att.category] || '检查报告',
              label: `检查 ${entry.date} · ${titleText}`,
              name: buildShareAttachmentDisplayName(
                HEALTH_ATTACHMENT_CATEGORY_LABELS[att.category] || '检查报告',
                index,
                fileType,
                att.label,
              ),
              fileType,
              ...(att.durationSec ? { durationSec: att.durationSec } : {}),
              sourceUrl: att.url,
            });
          });
        }

        const labItems = dedupeStructuredLabItems(
          normalizeStructuredLabItems(r.labItems, r.labValues),
        );
        const labSummary = summarizeStructuredLabItems(labItems, r.labValues);
        const entrySource: 'REPORT_AI' | 'MIXED' | 'OWNER' =
          r.entrySource === 'REPORT_AI' || r.entrySource === 'MIXED'
            ? r.entrySource
            : attItems.length > 0
              ? 'MIXED'
              : 'OWNER';

        clinicalFeed.push({
          id: String(r.id),
          kind: 'checkup',
          date: entry.date,
          title: String(r.findings || typeLabel || '检查记录').trim(),
          ...(r.hospitalName ? { hospitalName: String(r.hospitalName) } : {}),
          entrySource,
          isOngoing: false,
          checkupTypeCode: typeUpper,
          checkupTypeLabel: typeLabel,
          findings: String(r.findings || ''),
          recommendations: String(r.recommendations || ''),
          followUpDate: r.followUpDate ? toDateText(r.followUpDate) : null,
          notes: String(r.notes || ''),
          labValues: String(r.labValues || ''),
          labItems,
          labSummary,
          specialMeta:
            r.specialMeta && typeof r.specialMeta === 'object'
              ? (r.specialMeta as Record<string, unknown>)
              : null,
          attachmentIndexes: attIdxs,
        });
      }
    }

    // 其余板块（疫苗 / 抗体 / 过敏报告）的原件收集（非单条记录精确分享模式下按勾选附加）
    if (includeFiles && !isSelectedScope) {
      for (const record of vaccines as any[]) {
        (record.attachments || []).forEach((url: string, index: number) => {
          const fileType = resolveShareAttachmentFileType(url);
          attachments.push({
            section: 'vaccines',
            category: 'SPECIAL_REPORT',
            categoryLabel: '疫苗本',
            label: `疫苗 ${toDateText(record.vaccinationDate)} · ${record.vaccineName || '疫苗记录'}`,
            name: buildShareAttachmentDisplayName('疫苗本', index, fileType),
            fileType,
            sourceUrl: url,
          });
        });
      }

      for (const record of antibodyTests as any[]) {
        const targets = Array.isArray(record.targets) ? record.targets : [];
        const targetText =
          targets.includes('CORE') && targets.includes('RABIES')
            ? '核心 + 狂犬'
            : targets.includes('RABIES')
              ? '狂犬抗体'
              : '核心三项';
        (record.attachments || []).forEach((url: string, index: number) => {
          const fileType = resolveShareAttachmentFileType(url);
          attachments.push({
            section: 'vaccines',
            category: 'SPECIAL_REPORT',
            categoryLabel: '抗体报告',
            label: `抗体检测 ${toDateText(record.testedAt)} · ${targetText}`,
            name: buildShareAttachmentDisplayName('检测报告', index, fileType),
            fileType,
            sourceUrl: url,
          });
        });
      }

      const seenAllergyUrls = new Set<string>();
      for (const report of allergyReports as any[]) {
        const rawReportAttachments = Array.isArray(report.attachments)
          ? report.attachments
          : [];
        const resolvedReportKeys =
          typeof this.allergyReportService?.resolveStoredAttachmentKeys === 'function'
            ? await this.allergyReportService.resolveStoredAttachmentKeys(
                rawReportAttachments,
                report.sourceKey,
              )
            : rawReportAttachments;
        resolvedReportKeys.forEach((url: string, index: number) => {
          if (!url || seenAllergyUrls.has(url)) return;
          seenAllergyUrls.add(url);
          const fileType = resolveShareAttachmentFileType(url);
          attachments.push({
            section: 'allergies',
            category: 'SPECIAL_REPORT',
            categoryLabel: '过敏报告',
            label: `过敏检测 ${report.testDate ? toDateText(report.testDate) : ''} · ${report.institution || report.summary || '过敏报告'}`.trim(),
            name: buildShareAttachmentDisplayName('过敏报告', index, fileType),
            fileType,
            sourceUrl: url,
          });
        });
      }
      for (const record of allergyRecords as any[]) {
        (record.attachments || []).forEach((url: string, index: number) => {
          if (!url || seenAllergyUrls.has(url)) return;
          seenAllergyUrls.add(url);
          const fileType = resolveShareAttachmentFileType(url);
          attachments.push({
            section: 'allergies',
            category: 'SPECIAL_REPORT',
            categoryLabel: '过敏原件',
            label: `过敏 ${record.allergen || '记录'}`,
            name: buildShareAttachmentDisplayName('过敏原件', index, fileType),
            fileType,
            sourceUrl: url,
          });
        });
      }
    }

    // 首屏置顶安全红线（严格只从顾客勾选的板块派生，绝不越权泄露）
    const foodAllergies =
      picked.has('allergies') && Array.isArray(summary?.allergies)
        ? summary.allergies
            .filter((a: any) => String(a?.certainty || '').toUpperCase() !== 'RULED_OUT')
            .map((a: any) => ({
              allergen: String(a.allergen || ''),
              ...(a.certainty ? { certainty: String(a.certainty) } : {}),
              ...(a.notes ? { notes: String(a.notes) } : {}),
            }))
            .filter((a: any) => Boolean(a.allergen))
        : [];

    const vaccineReactions =
      picked.has('vaccines') && Array.isArray(summary?.vaccines?.allergyAlerts)
        ? summary.vaccines.allergyAlerts
        : [];

    const geneticAlerts: SharedGeneticAlert[] = [];
    if (picked.has('checkups')) {
      // 基因用药高危（如 MDR1）即使用户选了“近1年”，只要勾选了检查分区也从全量基因检查中提取守护生命底线（SELECTED 单条分享除外）
      const geneticSource = isSelectedScope ? filteredCheckups : (rawCheckups as any[]);
      for (const chk of geneticSource) {
        const meta = chk?.specialMeta;
        const items = Array.isArray(meta?.items) ? meta.items : [];
        for (const item of items) {
          const outcome = String(
            item?.outcome || item?.riskLevel || '',
          ).toUpperCase();
          const noteText = String(
            item?.safetyAlert || item?.clinicalNote || '',
          ).trim();
          if (outcome === 'HIGH_RISK' || Boolean(noteText)) {
            geneticAlerts.push({
              recordId: String(chk.id),
              date: toDateText(chk.checkupDate),
              gene: String(item.gene || item.label || '基因警示'),
              label: String(item.label || item.gene || '基因突变警示'),
              outcome: outcome || 'HIGH_RISK',
              ...(item.rawResult || item.genotype
                ? { rawResult: String(item.rawResult || item.genotype) }
                : {}),
              ...(noteText
                ? { safetyAlert: noteText }
                : chk.recommendations
                  ? { safetyAlert: String(chk.recommendations) }
                  : {}),
            });
          }
        }
      }
    }

    // 当前在吃或长期维持的药物清单（排除 RECOVERED 与院内单次打针 IN_CLINIC）
    const activeMedications: SharedActiveMedication[] = [];
    if (needMedical) {
      const today = toDateText(new Date());
      const seenMedNames = new Set<string>();
      for (const rec of filteredMedical) {
        const st = String(rec.status || 'TREATING');
        if (st === 'RECOVERED') continue;
        const vDate = toDateText(rec.visitDate);
        const meds = normalizeStructuredMedicationItems(
          rec.medicationItems,
          rec.medications,
          vDate || undefined,
        );
        for (const med of meds) {
          if (med.mode === 'IN_CLINIC') continue;
          const isActive = (() => {
            if (med.mode === 'LONG_TERM') return true;
            const start = med.startDate || vDate;
            if (start && med.days && med.days > 0) {
              const startMs = Date.parse(`${start}T00:00:00Z`);
              const todayMs = Date.parse(`${today}T00:00:00Z`);
              if (Number.isFinite(startMs) && Number.isFinite(todayMs)) {
                const endMs = startMs + (med.days - 1) * 86400000;
                return todayMs <= endMs;
              }
            }
            if (st === 'CHRONIC') return true;
            if (vDate) {
              const elapsed = Math.round(
                (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${vDate}T00:00:00Z`)) /
                  86400000,
              );
              return elapsed <= 14;
            }
            return true;
          })();
          if (!isActive) continue;
          const dedupeKey = med.name.trim().toLowerCase();
          if (seenMedNames.has(dedupeKey)) continue;
          seenMedNames.add(dedupeKey);
          const medStartDate = med.startDate || vDate || undefined;
          const medEndDate = (() => {
            if (!medStartDate || !med.days || med.days <= 0) return undefined;
            const startMs = Date.parse(`${medStartDate}T00:00:00Z`);
            if (!Number.isFinite(startMs)) return undefined;
            return toDateText(new Date(startMs + (med.days - 1) * 86400000));
          })();
          activeMedications.push({
            recordId: String(rec.id),
            visitDate: vDate,
            diagnosis: String(rec.diagnosis || rec.chiefComplaint || '看病用药'),
            name: med.name,
            mode: med.mode || 'DAILY',
            ...(med.dose ? { dose: med.dose } : {}),
            ...(med.freq ? { freq: med.freq } : {}),
            ...(med.days ? { days: med.days } : {}),
            ...(medStartDate ? { startDate: medStartDate } : {}),
            ...(medEndDate ? { endDate: medEndDate } : {}),
            ...(med.times && med.times.length > 0 ? { times: med.times } : {}),
          });
        }
      }
    }

    return {
      attachments,
      clinicalFeed,
      safetyAlerts: {
        foodAllergies,
        vaccineReactions,
        geneticAlerts,
      },
      activeMedications,
    };
  }

  private async requireOwnedDog(customerId: string, dogId: string) {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } });
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }
    return dog;
  }
}

// ---------------------------------------------------------------------------
// 纯函数，便于单测
// ---------------------------------------------------------------------------

export function normalizeContentMode(value: unknown): HealthShareContentMode {
  const key = String(value || '').trim().toUpperCase();
  if (key === 'FILES' || key === 'BOTH' || key === 'SUMMARY') {
    return key;
  }
  return 'BOTH';
}

export function normalizeSections(value: unknown): HealthShareSection[] {
  if (!Array.isArray(value)) {
    return [...HEALTH_SHARE_SECTIONS];
  }

  const allowed = new Set<string>(HEALTH_SHARE_SECTIONS);
  const picked = value
    .map((item) => String(item || '').trim())
    .filter((item) => allowed.has(item)) as HealthShareSection[];

  return picked.length > 0 ? picked : [...HEALTH_SHARE_SECTIONS];
}

export function buildSnapshot(input: {
  summary: any;
  contentMode: HealthShareContentMode;
  audienceMode?: HealthShareAudienceMode;
  scopeMode?: HealthShareScopeMode;
  sections: HealthShareSection[];
  attachments?: HealthShareAttachment[];
  clinicalFeed?: SharedClinicalFeedItem[];
  safetyAlerts?: SharedSafetyAlerts;
  activeMedications?: SharedActiveMedication[];
}): HealthShareSnapshot {
  const { summary, contentMode, sections } = input;
  const audienceMode = input.audienceMode || 'VET';
  const scopeMode = input.scopeMode || 'ALL';
  const picked = new Set<string>(sections);
  const summaryOut: Record<string, unknown> = {};

  if (contentMode !== 'FILES') {
    if (picked.has('allergies')) summaryOut.allergies = summary.allergies ?? [];
    if (picked.has('ongoing'))
      summaryOut.ongoingConditions = summary.ongoingConditions ?? [];
    if (picked.has('visits'))
      summaryOut.recentVisits = summary.recentVisits ?? [];
    if (picked.has('checkups'))
      summaryOut.recentCheckups = summary.recentCheckups ?? [];
    if (picked.has('vaccines'))
      summaryOut.vaccines = summary.vaccines ?? { latest: [], upcoming: [] };
    if (picked.has('weight')) summaryOut.weight = summary.weight ?? {};
    if (picked.has('diet')) summaryOut.diet = summary.diet ?? {};
    if (picked.has('history'))
      summaryOut.medicalHistory = summary.medicalHistory ?? '';
  }

  const attachments =
    contentMode === 'FILES' || contentMode === 'BOTH'
      ? input.attachments || []
      : [];

  const dog = summary?.dog || {};
  const genderWithNeuter =
    dog.gender && typeof dog.isNeutered === 'boolean'
      ? `${dog.gender}（${dog.isNeutered ? '已绝育' : '未绝育'}）`
      : dog.gender;

  const dogMeta =
    dog && Object.keys(dog).length > 0
      ? {
          breedName: dog.breedName ?? null,
          gender: dog.gender,
          ...(typeof dog.isNeutered === 'boolean'
            ? { isNeutered: dog.isNeutered }
            : {}),
          ageText: dog.ageText,
          ...(picked.has('weight') && typeof dog.currentWeightKg === 'number'
            ? {
                currentWeightKg: dog.currentWeightKg,
                recentChangeKg: summary?.weight?.recentChangeKg ?? null,
              }
            : {}),
        }
      : undefined;

  return {
    dogName: String(dog.name || ''),
    dogLine: [dog.breedName, genderWithNeuter, dog.ageText]
      .filter(Boolean)
      .join(' · '),
    ...(dogMeta ? { dogMeta } : {}),
    contentMode,
    audienceMode,
    scopeMode,
    summary: summaryOut,
    ...(input.clinicalFeed !== undefined
      ? {
          clinicalFeed:
            contentMode === 'FILES'
              ? []
              : contentMode === 'SUMMARY'
                ? input.clinicalFeed.map((item) => ({
                    ...item,
                    attachmentIndexes: [],
                  }))
                : input.clinicalFeed,
        }
      : {}),
    ...(contentMode !== 'FILES' && input.safetyAlerts !== undefined
      ? { safetyAlerts: input.safetyAlerts }
      : {}),
    ...(contentMode !== 'FILES' && input.activeMedications !== undefined
      ? { activeMedications: input.activeMedications }
      : {}),
    attachments,
    generatedAt: new Date().toISOString(),
    note:
      audienceMode === 'FRIEND'
        ? '本卡片由主人整理，方便家人朋友或寄养照护了解近况，不构成医疗诊断。'
        : '本摘要由主人自己记录的内容整理而成，仅供就诊时参考，不构成诊断。',
  };
}
