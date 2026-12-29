import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  PrismaVaccineRecordRepository,
  PrismaCheckupRecordRepository,
  PrismaMedicalRecordRepository,
  PrismaAllergyRecordRepository,
} from '../../infrastructure/repositories/prisma-health.repository';
import {
  VaccineRecordResponseDto,
  VaccineRecordListResponseDto,
} from '../../interfaces/dto/health/vaccine-response.dto';
import {
  CORE_TITER_REVIEW_YEARS,
  VACCINE_KIND_LABELS,
  type VaccineKind,
} from '../../domain/health/vaccine/schedule-table';
import {
  VACCINE_COMPONENT_LABELS,
  classifyRecordKinds,
  classifyVaccineKinds,
  findProductByText,
  inferSingleAntigenComponents,
  kindsOfComponents,
  normalizeVaccineComponent,
  resolveCombinedComponentsFromText,
  type VaccineComponent,
} from '../../domain/health/vaccine/products';
import {
  AntibodyTestResponseDto,
  AntibodyTestListResponseDto,
} from '../../interfaces/dto/health/antibody-test-response.dto';
import { CreateAntibodyTestDto } from '../../interfaces/dto/health/create-antibody-test.dto';
import { UpdateAntibodyTestDto } from '../../interfaces/dto/health/update-antibody-test.dto';
import {
  CheckupRecordResponseDto,
  CheckupRecordListResponseDto,
} from '../../interfaces/dto/health/checkup-response.dto';
import {
  MedicalRecordResponseDto,
  MedicalRecordListResponseDto,
} from '../../interfaces/dto/health/medical-record-response.dto';
import {
  AllergyRecordResponseDto,
  AllergyRecordListResponseDto,
} from '../../interfaces/dto/health/allergy-response.dto';
import { CreateVaccineDto } from '../../interfaces/dto/health/create-vaccine.dto';
import { UpdateVaccineDto } from '../../interfaces/dto/health/update-vaccine.dto';
import { CreateCheckupDto } from '../../interfaces/dto/health/create-checkup.dto';
import { UpdateCheckupDto } from '../../interfaces/dto/health/update-checkup.dto';
import { CreateMedicalRecordDto } from '../../interfaces/dto/health/create-medical-record.dto';
import { UpdateMedicalRecordDto } from '../../interfaces/dto/health/update-medical-record.dto';
import { CreateAllergyDto } from '../../interfaces/dto/health/create-allergy.dto';
import { UpdateAllergyDto } from '../../interfaces/dto/health/update-allergy.dto';
import { PrismaDogRepository } from '../../infrastructure/repositories/prisma-dog.repository';
import { DOG_REPOSITORY } from '../dog/dog.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { Prisma } from '@prisma/client';
import {
  formatStructuredLabItemsToText,
  isCustomOrderPlaceholderMedicalRecord,
  normalizeStructuredLabItems,
  dedupeStructuredLabItems,
  type StructuredLabItem,
} from '../../domain/health/structured-lab';
import {
  deriveMedicationNames,
  formatMedicationSummary,
  normalizeStructuredMedicationItems,
  type StructuredMedicationItem,
} from '../../domain/health/structured-medication';
import {
  deriveAttachmentUrls,
  normalizeStructuredAttachmentItems,
  type HealthAttachmentCategory,
  type StructuredAttachmentItem,
} from '../../domain/health/structured-attachment';
import { ConvertHealthRecordDto } from '../../interfaces/dto/health/convert-health-record.dto';

export { isCustomOrderPlaceholderMedicalRecord };

// Repository tokens
export const VACCINE_RECORD_REPOSITORY = 'VACCINE_RECORD_REPOSITORY';
export const CHECKUP_RECORD_REPOSITORY = 'CHECKUP_RECORD_REPOSITORY';
export const MEDICAL_RECORD_REPOSITORY = 'MEDICAL_RECORD_REPOSITORY';
export const ALLERGY_RECORD_REPOSITORY = 'ALLERGY_RECORD_REPOSITORY';

@Injectable()
export class HealthService {
  constructor(
    @Inject(VACCINE_RECORD_REPOSITORY)
    private readonly vaccineRecordRepo: PrismaVaccineRecordRepository,
    @Inject(CHECKUP_RECORD_REPOSITORY)
    private readonly checkupRecordRepo: PrismaCheckupRecordRepository,
    @Inject(MEDICAL_RECORD_REPOSITORY)
    private readonly medicalRecordRepo: PrismaMedicalRecordRepository,
    @Inject(ALLERGY_RECORD_REPOSITORY)
    private readonly allergyRecordRepo: PrismaAllergyRecordRepository,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepo: PrismaDogRepository,
    private readonly cosService: TencentCosService,
    /**
     * 只用于"删记录时这张图还有没有别人引用"的检查（2026-10-02）。
     * 分享给医生的快照是**永久**的、里面也存着图片地址，
     * 不看一眼就删会把医生那边的报告原件删成裂图。
     */
    private readonly prisma: PrismaService,
  ) {}

  /**
   * 把 COS 地址转成对象 key（去掉域名与查询串，保留完整路径）。
   *
   * 2026-10-02 修：原来用 `split('/').slice(-2)` 只取最后两段 ——
   * 对 `medical-reports/temp/x.jpg` 碰巧对，再深一层（`a/b/c.jpg`）就取错 key，
   * 删除静默失败、文件留在 COS 里。
   */
  private toCosKey(url: string): string {
    const withoutQuery = String(url || '').split('?')[0];
    const withoutHost = withoutQuery.replace(/^https?:\/\/[^/]+\//, '');

    try {
      return decodeURIComponent(withoutHost);
    } catch {
      return withoutHost;
    }
  }

  /**
   * 这个附件还被别处引用着吗？
   *
   * 三种"别处"：
   *   · 另外三条记录表的 attachments
   *   · 其它狗的记录（同一张图理论上可能被重复挂）
   *   · **未撤销的分享快照**（永久链接，删了图医生那边就裂了）
   */
  async isAttachmentStillReferenced(url: string): Promise<boolean> {
    const key = this.toCosKey(url);
    const candidates = Array.from(new Set([url, key].filter(Boolean)));
    const shareCountPromise =
      typeof this.prisma.dogHealthShareToken?.findMany === 'function'
        ? this.prisma.dogHealthShareToken
          .findMany({
            where: {
              revokedAt: null,
            },
            select: { snapshot: true },
          })
            .then((rows) =>
              rows.filter((row) => {
                const snapshot = row?.snapshot as Record<string, unknown> | null;
                const atts = Array.isArray(snapshot?.attachments)
                  ? (snapshot?.attachments as Array<{ sourceUrl?: unknown }>)
                  : [];
                return atts.some(
                  (att) =>
                    typeof att?.sourceUrl === 'string' &&
                    key !== '' &&
                    this.toCosKey(att.sourceUrl) === key,
                );
              }).length,
            )
        : this.prisma.dogHealthShareToken.count({
            where: {
              revokedAt: null,
              OR: [
                {
                  snapshot: {
                    path: ['attachments'],
                    array_contains: [{ sourceUrl: url }],
                  },
                },
                ...(key && key !== url
                  ? [
                      {
                        snapshot: {
                          path: ['attachments'],
                          array_contains: [{ sourceUrl: key }],
                        },
                      },
                    ]
                  : []),
              ],
            },
          });

    const [medical, checkup, allergy, vaccine, antibody, allergyReport, customOrder, shares] =
      await Promise.all([
        this.prisma.medicalRecord.count({
          where: { attachments: { hasSome: candidates } },
        }),
        this.prisma.checkupRecord.count({
          where: { attachments: { hasSome: candidates } },
        }),
        this.prisma.allergyRecord.count({
          where: { attachments: { hasSome: candidates } },
        }),
        this.prisma.vaccineRecord.count({
          where: { attachments: { hasSome: candidates } },
        }),
        this.prisma.antibodyTestRecord?.count
          ? this.prisma.antibodyTestRecord.count({
              where: { attachments: { hasSome: candidates } },
            })
          : Promise.resolve(0),
        (this.prisma as any).allergyReport?.count
          ? (this.prisma as any).allergyReport.count({
              where: { attachments: { hasSome: candidates } },
            })
          : Promise.resolve(0),
        (this.prisma as any).customRecipeAttachment?.count
          ? (this.prisma as any).customRecipeAttachment
              .count({
                where: { fileUrl: { in: candidates } },
              })
              .catch(() => 0)
          : Promise.resolve(0),
        shareCountPromise,
      ]);

    return (
      medical +
        checkup +
        allergy +
        vaccine +
        antibody +
        allergyReport +
        customOrder +
        shares >
      0
    );
  }

  private async purgeRemovedAttachments(
    before: string[] | null | undefined,
    after: string[] | null | undefined,
  ): Promise<void> {
    if (!Array.isArray(before) || before.length === 0 || !Array.isArray(after)) {
      return;
    }
    const nextKeys = new Set(after.map((item) => this.toCosKey(item)));
    const removed = before.filter((item) => !nextKeys.has(this.toCosKey(item)));
    await this.purgeRecordAttachments(removed);
  }

  /**
   * 仅清理健康管理临时/已弃用附件：限制目录白名单并校验无人引用，防止误删有效文件。
   */
  async cleanupUnreferencedHealthAttachments(
    keysOrUrls: string[],
    allowedPrefixes: string[] = [
      'medical-reports/',
      'checkup-reports/',
      'allergy-records/',
      'vaccine-books/',
    ],
  ): Promise<{ deletedCount: number }> {
    const cleaned = Array.from(
      new Set(
        (Array.isArray(keysOrUrls) ? keysOrUrls : [])
          .map((item) => String(item || '').trim())
          .filter(Boolean),
      ),
    );
    let deletedCount = 0;
    for (const raw of cleaned) {
      const key = this.toCosKey(raw);
      if (
        !key ||
        key.includes('..') ||
        !allowedPrefixes.some((prefix) => key.startsWith(prefix))
      ) {
        continue;
      }
      if (await this.isAttachmentStillReferenced(raw)) {
        continue;
      }
      try {
        await this.cosService.deleteImage(key);
        deletedCount += 1;
      } catch (error) {
        console.error('[HealthService] Failed to delete temp COS file:', error);
      }
    }
    return { deletedCount };
  }

  /**
   * 删记录时把它带的附件一并从 COS 清掉（还在被引用的除外）。
   *
   * 删不掉/还被人引用都不该影响"记录已删除"这个结果，所以一律静默处理。
   */
  private async purgeRecordAttachments(
    attachments: string[] | null | undefined,
  ): Promise<void> {
    if (!Array.isArray(attachments) || attachments.length === 0) {
      return;
    }

    for (const fileUrl of attachments) {
      try {
        if (await this.isAttachmentStillReferenced(fileUrl)) {
          console.log(
            `[HealthService] 附件仍被引用，保留 COS 文件: ${fileUrl}`,
          );
          continue;
        }

        await this.cosService.deleteImage(this.toCosKey(fileUrl));
        console.log(`[HealthService] Deleted COS file: ${this.toCosKey(fileUrl)}`);
      } catch (error) {
        // 删不掉不该影响记录删除；服务端还有每日清理任务兜底
        console.error('[HealthService] Failed to delete COS file:', error);
      }
    }
  }

  // ==================== Vaccine Records ====================

  /**
   * 同一天、同一支苗不许记两遍（2026-10-07 老板审计第 3 块定）。
   *
   * 起因：接口层原来**没有任何查重** —— 重复提交（顾客连点两下、扫疫苗本时
   * 网络慢又重试一次）会真的存成两条。实测见过一次库里出现两份一模一样的
   * 接种记录，计划跟着算出一串重复命中的步骤。
   *
   * 界面上的去重只在"扫疫苗本"那一条路上做（isAlreadyRecorded），
   * 手动录入、后台录入、AI 确认后的保存都不经过它 —— 所以这道关放在服务端。
   *
   * 判据是"同一天 + 同一支苗（按名字去掉首尾空格比）"。同一天打两支不同的苗
   * 不受影响；不同天的同一支苗也不受影响。
   */
  private async assertNotDuplicated(
    dogId: string,
    vaccineName: string,
    vaccinationDate: string,
  ) {
    const name = String(vaccineName || '').trim();
    const day = String(vaccinationDate || '').slice(0, 10);
    if (!name || !day) return;

    const existing = await this.vaccineRecordRepo.findByDogId(dogId);
    const duplicated = existing.find(
      (item) =>
        String(item.vaccineName || '').trim() === name &&
        this.toDayText(item.vaccinationDate) === day,
    );
    if (duplicated) {
      throw new BadRequestException('这一针已经记过了（同一天、同一支苗）');
    }
  }

  /** 日期 → YYYY-MM-DD（按本地时区，与界面显示一致） */
  private toDayText(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  /**
   * 接种日期不能晚于今天（2026-10-07 老板审计时定）。
   *
   * 为什么必须拦在入口：计划算法是"有记录就算这一针打过了"，
   * 一条日期填到未来的记录会把"还没打的针"直接标成已完成、提醒随之消失。
   * 实测：把接种日填成 2026-12-01（当天 2026-06-01），
   * 「狂犬疫苗 首针」就变成已完成，第 2 次被推到 2027-11。
   * 常见来源是手写年份写错、拍疫苗本时 OCR 把年份读错。
   *
   * 早于狗狗生日的日期**不在这里拦**（生日本身可能是估的），
   * 交给计划里的"请核对"提示和窗口夹取兜底。
   */
  private assertVaccinationDateNotFuture(dateText?: string | null) {
    this.assertDateNotFuture(dateText, '接种日期不能晚于今天');
  }

  /** 同上，按北京时间当天判断不能晚于今天 */
  private assertDateNotFuture(dateText: string | null | undefined, message: string) {
    if (!dateText) return;
    const normalized = String(dateText).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      const todayBeijing = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      if (normalized > todayBeijing) {
        throw new BadRequestException(message);
      }
      return;
    }
    const date = new Date(dateText);
    if (Number.isNaN(date.getTime())) return;
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);
    if (date.getTime() > endOfToday.getTime()) {
      throw new BadRequestException(message);
    }
  }

  private toBeijingDateText(value: Date | string | null | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') return value.trim().slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
  }

  private assertFollowUpDateValid(
    visitDateText: string,
    followUpDateText: string | null | undefined,
    errorMessage: string = '复诊日期不能早于就诊日期',
  ): void {
    if (!followUpDateText) return;
    const vDate = String(visitDateText).trim().slice(0, 10);
    const fDate = String(followUpDateText).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(vDate) && /^\d{4}-\d{2}-\d{2}$/.test(fDate)) {
      if (fDate < vDate) {
        throw new BadRequestException(errorMessage);
      }
    }
  }

  private resolveLabFieldsPatch(input: {
    labValues?: string | null;
    labItems?: unknown;
  }): {
    labValues?: string | null;
    labItems?: StructuredLabItem[] | null;
  } {
    if (input.labItems === undefined && input.labValues === undefined) {
      return {};
    }
    const textTrimmed =
      typeof input.labValues === 'string' ? input.labValues.trim() : input.labValues;
    const isExplicitEmptyArray =
      Array.isArray(input.labItems) && input.labItems.length === 0;
    const isExplicitEmptyText = textTrimmed === null || textTrimmed === '';

    if (
      (input.labItems === null && (input.labValues === undefined || isExplicitEmptyText)) ||
      (isExplicitEmptyArray && (input.labValues === undefined || isExplicitEmptyText)) ||
      (isExplicitEmptyText && input.labItems === undefined)
    ) {
      return { labValues: null, labItems: [] };
    }

    const normalizedItems = dedupeStructuredLabItems(
      normalizeStructuredLabItems(input.labItems, textTrimmed ?? undefined),
    );
    const syncedText =
      input.labValues !== undefined
        ? textTrimmed || null
        : normalizedItems.length > 0
          ? formatStructuredLabItemsToText(normalizedItems)
          : null;
    return {
      labValues: syncedText,
      labItems: normalizedItems,
    };
  }

  private resolveMedicationFieldsPatch(input: {
    medications?: string[];
    medicationItems?: unknown;
    existingMedicationItems?: unknown;
    defaultStartDate?: string | null;
  }): {
    medications?: string[];
    medicationItems?: StructuredMedicationItem[] | null;
  } {
    if (input.medicationItems === undefined && input.medications === undefined) {
      return {};
    }
    if (input.medicationItems !== undefined && input.medicationItems !== null) {
      const normalized = normalizeStructuredMedicationItems(
        input.medicationItems,
        undefined,
        input.defaultStartDate,
      );
      return {
        medications: deriveMedicationNames(normalized),
        medicationItems: normalized,
      };
    }
    if (input.medicationItems === null && input.medications === undefined) {
      return {
        medications: [],
        medicationItems: [],
      };
    }
    // 兼容仅传 medications: string[] 的旧端/局部更新：尽量保留已有结构化日程，绝不凭空编造
    const existingList = normalizeStructuredMedicationItems(
      input.existingMedicationItems,
      undefined,
      input.defaultStartDate,
    );
    const existingByName = new Map(
      existingList.map((item) => [item.name.trim().toLowerCase(), item]),
    );
    const names = Array.from(
      new Set(
        (input.medications || [])
          .map((item) => String(item || '').trim())
          .filter(Boolean),
      ),
    );
    const mergedItems: StructuredMedicationItem[] = names.map((name) => {
      const prev = existingByName.get(name.toLowerCase());
      return prev ? { ...prev, name } : { name };
    });
    return {
      medications: names,
      medicationItems: mergedItems,
    };
  }

  private normalizeEntrySource(
    raw: unknown,
    hasAttachments: boolean,
  ): 'OWNER' | 'REPORT_AI' | 'MIXED' {
    const upper = String(raw || '').trim().toUpperCase();
    if (upper === 'REPORT_AI' || upper === 'MIXED' || upper === 'OWNER') {
      return upper;
    }
    return hasAttachments ? 'MIXED' : 'OWNER';
  }

  private assertSafeAttachmentUrls(urls: string[]): void {
    for (const raw of urls) {
      const value = String(raw || '').trim();
      if (!value) continue;
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        throw new BadRequestException('不支持的附件地址');
      }
      const host = parsed.hostname.toLowerCase();
      const isPrivateOrLocal =
        host === 'localhost' ||
        host === '::1' ||
        host === '[::1]' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        /^0\./.test(host);
      if (isPrivateOrLocal || !['https:', 'http:'].includes(parsed.protocol)) {
        throw new BadRequestException('不支持的附件地址');
      }
      if (
        typeof (this.cosService as any)?.hasBucketConfig === 'function' &&
        (this.cosService as any).hasBucketConfig() &&
        typeof (this.cosService as any)?.isOwnedAssetUrl === 'function' &&
        !(this.cosService as any).isOwnedAssetUrl(value)
      ) {
        throw new BadRequestException('不支持的附件地址');
      }
    }
  }

  private resolveAttachmentFieldsPatch(input: {
    attachments?: string[];
    attachmentItems?: unknown;
    existingAttachmentItems?: unknown;
    defaultCategory?: HealthAttachmentCategory;
  }): {
    attachments?: string[];
    attachmentItems?: StructuredAttachmentItem[] | null;
  } {
    if (input.attachmentItems === undefined && input.attachments === undefined) {
      return {};
    }
    const defaultCat = input.defaultCategory || 'OTHER';
    if (input.attachmentItems !== undefined && input.attachmentItems !== null) {
      const normalized = normalizeStructuredAttachmentItems(
        input.attachmentItems,
        input.attachments,
        defaultCat,
      );
      const derivedUrls = deriveAttachmentUrls(normalized);
      this.assertSafeAttachmentUrls(derivedUrls);
      return {
        attachments: derivedUrls,
        attachmentItems: normalized,
      };
    }
    if (input.attachmentItems === null && input.attachments === undefined) {
      return {
        attachments: [],
        attachmentItems: [],
      };
    }
    const urls = Array.from(
      new Set(
        (input.attachments || [])
          .map((u) => String(u || '').trim())
          .filter(Boolean),
      ),
    );
    this.assertSafeAttachmentUrls(urls);
    const keepSet = new Set(urls);
    const merged = normalizeStructuredAttachmentItems(
      input.existingAttachmentItems,
      urls,
      defaultCat,
    ).filter((item) => keepSet.has(item.url));
    return {
      attachments: urls,
      attachmentItems: merged,
    };
  }

  private async validateParentRecordId(
    dogId: string,
    rawParentId: string | null | undefined,
    selfId?: string,
  ): Promise<string | null> {
    const parentId = rawParentId ? String(rawParentId).trim() : '';
    if (!parentId) return null;
    if (selfId && parentId === selfId) {
      throw new BadRequestException('复诊不能关联记录自身');
    }
    if (typeof this.medicalRecordRepo?.findById !== 'function') {
      return parentId;
    }
    const parent = await this.medicalRecordRepo.findById(parentId);
    if (!parent || parent.dogId !== dogId) {
      throw new BadRequestException('关联的初诊记录不存在或不属于当前狗狗');
    }
    if (selfId) {
      let cursor = parent.parentRecordId ? String(parent.parentRecordId).trim() : '';
      const visited = new Set<string>([parentId]);
      let depth = 0;
      while (cursor && depth < 20) {
        if (cursor === selfId || visited.has(cursor)) {
          throw new BadRequestException('复诊关联不能形成循环');
        }
        visited.add(cursor);
        const anc = await this.medicalRecordRepo.findById(cursor);
        if (!anc || anc.dogId !== dogId) break;
        cursor = anc.parentRecordId ? String(anc.parentRecordId).trim() : '';
        depth += 1;
      }
    }
    return parentId;
  }

  /**
   * 复诊标为「已痊愈」时，沿着 parentRecordId 向上自动完结同病程中仍处于「治疗中/未标注」的前序记录
   * （慢性病 CHRONIC 不自动改写，防止误关长期慢性病）。
   */
  private async cascadeRecoveredAncestors(
    dogId: string,
    startParentId: string | null | undefined,
  ): Promise<void> {
    let cursorId = String(startParentId || '').trim();
    if (!cursorId || typeof this.medicalRecordRepo?.findById !== 'function') {
      return;
    }
    const visited = new Set<string>();
    let depth = 0;
    while (cursorId && !visited.has(cursorId) && depth < 10) {
      visited.add(cursorId);
      depth += 1;
      const ancestor = await this.medicalRecordRepo.findById(cursorId);
      if (!ancestor || ancestor.dogId !== dogId) {
        break;
      }
      if (
        (ancestor.status === 'TREATING' ||
          ancestor.status === 'PENDING_CONFIRMATION') &&
        typeof this.medicalRecordRepo.update === 'function'
      ) {
        await this.medicalRecordRepo.update(ancestor.id, {
          status: 'RECOVERED',
        });
      }
      cursorId = String(ancestor.parentRecordId || '').trim();
    }
  }

  private appendUniqueNoteSegments(
    baseNotes: string | null | undefined,
    segments: Array<{ label: string; value: string | null | undefined }>,
  ): { notes: string | null; appendedLabels: string[] } {
    const existing = String(baseNotes || '').trim();
    const additions: string[] = [];
    const appendedLabels: string[] = [];

    for (const seg of segments) {
      const value = String(seg.value || '').trim();
      if (!value) continue;
      const line = `${seg.label}：${value}`;
      if (existing.includes(line) || existing.includes(value)) continue;
      additions.push(line);
      appendedLabels.push(seg.label);
    }

    if (additions.length === 0) {
      return { notes: existing || null, appendedLabels: [] };
    }
    const merged = existing
      ? `${existing}\n${additions.join('\n')}`
      : additions.join('\n');
    return { notes: merged, appendedLabels };
  }

  async createVaccineRecord(
    customerId: string,
    dto: CreateVaccineDto & { dogId: string },
  ): Promise<VaccineRecordResponseDto> {
    await this.verifyDogOwnership(dto.dogId, customerId);
    this.assertVaccinationDateNotFuture(dto.vaccinationDate);
    await this.assertNotDuplicated(dto.dogId, dto.vaccineName, dto.vaccinationDate);

    // 病种是主数据，类别由它推导（2026-10-06）
    const components = this.resolveComponents(
      (dto as { components?: unknown }).components,
      dto.vaccineName,
    );

    const record = await this.vaccineRecordRepo.create({
      dogId: dto.dogId,
      vaccineName: dto.vaccineName,
      vaccinationDate: new Date(dto.vaccinationDate),
      notes: dto.notes ?? null,
      attachments: dto.attachments ?? [],
      components,
      // 类别**一律由后端算**：有成分由成分推，没有则按名字字面判；
      // 两条都判不出 → 不保存（需求 R6：不允许"存了但不影响计划"的记录）
      kinds: this.requireKinds(components, dto.vaccineName),
      // 安全默认值（2026-10-09）：识别出来且我们有理由怀疑的那一针，
      // 小程序显式传 false —— 在顾客点「我已对照本子核对」之前不算进计划 ✓
      productVerified:
        (dto as { productVerified?: boolean }).productVerified ?? true,
      reactionLevel: dto.reactionLevel ?? 'NONE',
      reactionTags:
        dto.reactionLevel === 'SEVERE'
          ? Array.from(new Set((dto.reactionTags ?? []).map((t) => String(t).trim()).filter(Boolean)))
          : [],
    });

    return this.mapVaccineRecordToDto(record);
  }

  async getVaccineRecords(
    dogId: string,
    customerId: string,
  ): Promise<VaccineRecordListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    const records = await this.vaccineRecordRepo.findByDogId(dogId);

    return {
      total: records.length,
      records: records.map((r) => this.mapVaccineRecordToDto(r)),
    };
  }

  async getVaccineRecord(
    id: string,
    customerId: string,
  ): Promise<VaccineRecordResponseDto> {
    const record = await this.vaccineRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Vaccine record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    return this.mapVaccineRecordToDto(record);
  }

  async updateVaccineRecord(
    id: string,
    customerId: string,
    dto: UpdateVaccineDto,
  ): Promise<VaccineRecordResponseDto> {
    const record = await this.vaccineRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Vaccine record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);
    this.assertVaccinationDateNotFuture(dto.vaccinationDate);

    const dtoComponents = (dto as { components?: unknown }).components;

    /**
     * ⚠️ 2026-10-06 老板报的 bug："不管点哪一个分类，都改不动，还是原来的这个分类。"
     *
     * 根因就在下面这个 data 里 —— 原来的字段清单**漏了 kinds**：
     * 前端点分类 → 自动保存 PATCH → 服务端把 kinds 丢掉 → 回读还是旧值
     * → 界面看起来"点了没反应"。字段在 DTO 里明明有（update-vaccine.dto.ts），
     * 只是这一处没往仓储写。创建那条路一直是好的，所以只有"改"会失灵。
     *
     * 注意 undefined 与 null 的区别：undefined = "别动它"，null = "清空"。
     */
    const updated = await this.vaccineRecordRepo.update(id, {
      vaccineName: dto.vaccineName ?? undefined,
      vaccinationDate: dto.vaccinationDate
        ? new Date(dto.vaccinationDate)
        : undefined,
      // notes 前端**每次都带**（空的时候传 null 或空串，用来清空备注），
      // 所以 null / '' 都要照写；只有"整个字段没传"才表示别动它
      notes:
        dto.notes === undefined
          ? undefined
          : String(dto.notes || '').trim() === ''
            ? null
            : dto.notes,
      // 没核对过的（识别出来且我们有理由怀疑的）显式落 false；不传就是 true ✓
      productVerified:
        (dto as { productVerified?: boolean }).productVerified === undefined
          ? undefined
          : (dto as { productVerified?: boolean }).productVerified,
      reactionLevel: dto.reactionLevel,
      reactionTags:
        dto.reactionLevel === 'NONE' || dto.reactionLevel === 'MILD'
          ? []
          : dto.reactionTags === undefined
            ? undefined
            : Array.from(new Set(dto.reactionTags.map((t) => String(t).trim()).filter(Boolean))),
      // 病种/类别：顾客手动改过就以他为准（闭集校验在 resolve* 里）。
      // 不传 = 别动它，不重判 —— 免得改个备注把人家自己选的冲掉。
      // 传了病种就由它重新推导类别（两处必须一起更新，否则会打架）。
      components: this.resolveUpdatedComponents(record, dto, dtoComponents),
      // 类别不接受入参（DTO 里也没有这个字段了）：改了病种或名字就重推一次
      kinds: this.resolveUpdatedKinds(record, dto, dtoComponents),
      // 只有顾客明确传了 attachments 才动它 —— 不传就保持原样，
      // 免得改个备注顺手把原件清空
      attachments: dto.attachments ?? undefined,
    });

    if (dto.attachments !== undefined) {
      await this.purgeRemovedAttachments(record.attachments, updated.attachments);
    }

    return this.mapVaccineRecordToDto(updated);
  }

  async deleteVaccineRecord(id: string, customerId: string): Promise<void> {
    const record = await this.vaccineRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Vaccine record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    // 先删数据库行，再按其余引用情况清理 COS，确保不会因自身引用而永远跳过清理
    await this.vaccineRecordRepo.delete(id);

    await this.purgeRecordAttachments(record.attachments);
  }

  async getUpcomingVaccines(
    dogId: string,
    customerId: string,
    days: number = 30,
  ): Promise<VaccineRecordListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    void days;
    // 2026-10-15：原来按记录上人工填的"下次到期日"查即将到期 —— 那个字段
    // 整个不用了（老板 2026-10-15 定）。疫苗的"下一次"只由免疫计划回答，
    // 而本接口是订阅消息的预留口（不做推送），所以这里如实返回空。
    void this.vaccineRecordRepo;
    return { total: 0, records: [] };
  }

  // ==================== Antibody Tests（2026-10-15 新增，需求 R9）====================

  /** 抗体检测 · 检了什么 → 中文名（界面上显示的就是它） */
  private static readonly ANTIBODY_TARGET_LABELS: Record<string, string> = {
    CORE: '核心三项',
    RABIES: '狂犬',
  };

  /** 抗体检测 · 结论 → 中文名。**我们不设阈值**：合格与否以报告/兽医判定为准 */
  private static readonly ANTIBODY_RESULT_LABELS: Record<string, string> = {
    PASS: '合格',
    FAIL: '不合格',
    UNKNOWN: '请让兽医判读',
  };

  /** 目标闭集（CORE / RABIES），脏值不许进库 —— 它会决定"这一针能不能不打" */
  private resolveAntibodyTargets(explicit: unknown): string[] {
    const given = Array.isArray(explicit) ? explicit : [];
    const normalized = given
      .map((item) => String(item || '').trim().toUpperCase())
      .filter((item) => Object.keys(HealthService.ANTIBODY_TARGET_LABELS).includes(item));
    return Array.from(new Set(normalized));
  }

  /**
   * 下次评估时间：**合格 = 检测日 + CORE_TITER_REVIEW_YEARS（当前 1 年）**。
   *
   * 2026-10-30（四块地基 #1）：复查日**只由这里和引擎共用的常量算一次**；
   * 记录区、免疫计划都读同一个值；不再接受调用方显式传 `nextReviewAt`
   * （旧字段保留只为兼容，传了也会被忽略）。
   *
   * 不合格 / 未判读留空 —— 那两种情况下一针照常按计划打，没有"下次评估"这一说。
   */
  private computeAntibodyNextReviewAt(
    result: string,
    testedAt: string,
    targets: string[] = ['CORE'],
    coreOutcome?: string | null,
  ): Date | null {
    // P1-2：狂犬抗体只作留档（出行/出国用），绝不计算“1 年后复查”
    if (!Array.isArray(targets) || !targets.includes('CORE')) return null;
    // P0-1：核心三项没测全或结论不明时，不生成复查日
    if (coreOutcome === 'PARTIAL_OR_UNKNOWN' || coreOutcome === 'ANY_FAIL') {
      return null;
    }
    const normalized = String(result || '').trim().toUpperCase();
    if (normalized !== 'PASS') return null;
    const base = new Date(testedAt);
    if (Number.isNaN(base.getTime())) return null;
    const next = new Date(base.getTime());
    next.setFullYear(next.getFullYear() + CORE_TITER_REVIEW_YEARS);
    return next;
  }

  async createAntibodyTest(
    customerId: string,
    dto: CreateAntibodyTestDto & { dogId: string },
  ): Promise<AntibodyTestResponseDto> {
    await this.verifyDogOwnership(dto.dogId, customerId);
    this.assertDateNotFuture(dto.testedAt, '检测日期不能晚于今天');

    const targets = this.resolveAntibodyTargets(dto.targets);
    const isCore = targets.includes('CORE');
    const coreOutcome = isCore ? (dto.coreOutcome ?? null) : null;
    let result = String(dto.result || 'UNKNOWN').trim().toUpperCase();
    if (coreOutcome === 'ALL_PASS') result = 'PASS';
    else if (coreOutcome === 'ANY_FAIL') result = 'FAIL';
    else if (coreOutcome === 'PARTIAL_OR_UNKNOWN') result = 'UNKNOWN';

    const record = await this.prisma.antibodyTestRecord.create({
      data: {
        dogId: dto.dogId,
        testedAt: new Date(dto.testedAt),
        targets,
        result: result as 'PASS' | 'FAIL' | 'UNKNOWN',
        coreOutcome,
        antigenDetails: dto.antigenDetails ?? undefined,
        value: dto.value ?? null,
        unit: dto.unit ?? null,
        nextReviewAt: this.computeAntibodyNextReviewAt(
          result,
          dto.testedAt,
          targets,
          coreOutcome,
        ),
        notes: dto.notes ?? null,
        attachments: dto.attachments ?? [],
      },
    });

    return this.mapAntibodyTestToDto(record);
  }

  async getAntibodyTests(
    dogId: string,
    customerId: string,
  ): Promise<AntibodyTestListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    const records = await this.prisma.antibodyTestRecord.findMany({
      where: { dogId },
      orderBy: { testedAt: 'desc' },
    });

    return {
      total: records.length,
      records: records.map((record) => this.mapAntibodyTestToDto(record)),
    };
  }

  async getAntibodyTest(
    id: string,
    customerId: string,
  ): Promise<AntibodyTestResponseDto> {
    const record = await this.prisma.antibodyTestRecord.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundException('Antibody test record not found');
    }
    await this.verifyDogOwnership(record.dogId, customerId);
    return this.mapAntibodyTestToDto(record);
  }

  async updateAntibodyTest(
    id: string,
    customerId: string,
    dto: UpdateAntibodyTestDto,
  ): Promise<AntibodyTestResponseDto> {
    const record = await this.prisma.antibodyTestRecord.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundException('Antibody test record not found');
    }
    await this.verifyDogOwnership(record.dogId, customerId);
    this.assertDateNotFuture(dto.testedAt, '检测日期不能晚于今天');

    /**
     * ⚠️ `undefined` = 别动它（与疫苗记录的改法一致）。
     *
     * 下次评估时间：结果或检测日一变就**重算**（合格才有）。
     * 2026-10-30（#1）：不再接受显式 `nextReviewAt`——复查日只能由
     * `computeAntibodyNextReviewAt` 按共用常量算，避免出现第三个日期。
     */
    const testedAtText =
      dto.testedAt ??
      `${record.testedAt.getFullYear()}-${String(record.testedAt.getMonth() + 1).padStart(2, '0')}-${String(record.testedAt.getDate()).padStart(2, '0')}`;
    const targets =
      dto.targets === undefined
        ? record.targets ?? []
        : this.resolveAntibodyTargets(dto.targets);
    const isCore = targets.includes('CORE');
    const nextCoreOutcome =
      dto.coreOutcome !== undefined
        ? isCore
          ? dto.coreOutcome
          : null
        : isCore
          ? (record as { coreOutcome?: string | null }).coreOutcome ?? null
          : null;
    let result = String(dto.result ?? record.result).trim().toUpperCase();
    if (dto.coreOutcome === 'ALL_PASS') result = 'PASS';
    else if (dto.coreOutcome === 'ANY_FAIL') result = 'FAIL';
    else if (dto.coreOutcome === 'PARTIAL_OR_UNKNOWN') result = 'UNKNOWN';

    const nextReviewAt =
      dto.result !== undefined ||
      dto.testedAt !== undefined ||
      dto.targets !== undefined ||
      dto.coreOutcome !== undefined
        ? this.computeAntibodyNextReviewAt(
            result,
            testedAtText,
            targets,
            nextCoreOutcome,
          )
        : undefined;

    const updated = await this.prisma.antibodyTestRecord.update({
      where: { id },
      data: {
        testedAt: dto.testedAt ? new Date(dto.testedAt) : undefined,
        targets: dto.targets === undefined ? undefined : targets,
        result:
          dto.result === undefined && dto.coreOutcome === undefined
            ? undefined
            : (result as 'PASS' | 'FAIL' | 'UNKNOWN'),
        coreOutcome:
          dto.coreOutcome === undefined && dto.targets === undefined
            ? undefined
            : nextCoreOutcome,
        antigenDetails:
          dto.antigenDetails === undefined
            ? undefined
            : dto.antigenDetails === null
              ? Prisma.DbNull
              : dto.antigenDetails,
        value: dto.value === undefined ? undefined : (dto.value ?? null),
        unit: dto.unit === undefined ? undefined : (dto.unit ?? null),
        nextReviewAt,
        notes: dto.notes === undefined ? undefined : (dto.notes ?? null),
        attachments: dto.attachments ?? undefined,
      },
    });

    if (dto.attachments !== undefined) {
      await this.purgeRemovedAttachments(record.attachments, updated.attachments);
    }

    return this.mapAntibodyTestToDto(updated);
  }

  async deleteAntibodyTest(id: string, customerId: string): Promise<void> {
    const record = await this.prisma.antibodyTestRecord.findUnique({ where: { id } });
    if (!record) {
      throw new NotFoundException('Antibody test record not found');
    }
    await this.verifyDogOwnership(record.dogId, customerId);

    await this.prisma.antibodyTestRecord.delete({ where: { id } });
    await this.purgeRecordAttachments(record.attachments);
  }

  private mapAntibodyTestToDto(record: {
    id: string;
    dogId: string;
    testedAt: Date;
    targets: string[];
    result: string;
    value: string | null;
    unit: string | null;
    coreOutcome?: string | null;
    antigenDetails?: unknown;
    nextReviewAt: Date | null;
    notes: string | null;
    attachments: string[];
    createdAt: Date;
    updatedAt: Date;
  }): AntibodyTestResponseDto {
    const targets = record.targets ?? [];
    const coreOutcome = record.coreOutcome ?? null;
    return plainToInstance(AntibodyTestResponseDto, {
      id: record.id,
      dogId: record.dogId,
      testedAt: record.testedAt,
      targets,
      targetLabels: targets.map(
        (target) => HealthService.ANTIBODY_TARGET_LABELS[target] || target,
      ),
      result: record.result,
      resultLabel:
        HealthService.ANTIBODY_RESULT_LABELS[record.result] || record.result,
      value: record.value,
      unit: record.unit,
      coreOutcome,
      antigenDetails: (record.antigenDetails as Record<string, { result?: string; value?: string }> | null) ?? null,
      /*
       * 2026-10-30（#1）+ 2026-12-25（P1-2）：复查日只对 CORE + 合格（非 PARTIAL_OR_UNKNOWN）计算，
       * 狂犬抗体绝不显示“建议 1 年后复查”。
       */
      nextReviewAt: this.computeAntibodyNextReviewAt(
        record.result,
        this.toDayText(record.testedAt),
        targets,
        coreOutcome,
      ),
      notes: record.notes,
      attachments: record.attachments ?? [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  // ==================== Checkup Records ====================

  async createCheckupRecord(
    customerId: string,
    dto: CreateCheckupDto & { dogId: string },
  ): Promise<CheckupRecordResponseDto> {
    await this.verifyDogOwnership(dto.dogId, customerId);
    this.assertDateNotFuture(dto.checkupDate, '体检日期不能晚于今天');
    this.assertFollowUpDateValid(
      dto.checkupDate,
      dto.followUpDate,
      '复查日期不能早于体检日期',
    );
    const labFields = this.resolveLabFieldsPatch({
      labValues: dto.labValues ?? null,
      labItems: dto.labItems,
    });
    const attFields = this.resolveAttachmentFieldsPatch({
      attachments: dto.attachments ?? [],
      attachmentItems: dto.attachmentItems,
      defaultCategory:
        dto.checkupType === 'IMAGING'
          ? 'IMAGING'
          : dto.checkupType === 'ALLERGY' || dto.checkupType === 'GENETIC'
            ? 'SPECIAL_REPORT'
            : 'LAB_REPORT',
    });
    const finalAttachments = attFields.attachments ?? (dto.attachments || []);

    const record = await this.checkupRecordRepo.create({
      dogId: dto.dogId,
      checkupType: dto.checkupType || 'ROUTINE',
      checkupDate: new Date(dto.checkupDate),
      findings: dto.findings ?? null,
      labValues: labFields.labValues ?? null,
      labItems: labFields.labItems ?? null,
      recommendations: dto.recommendations ?? null,
      followUpDate: dto.followUpDate ? new Date(dto.followUpDate) : null,
      notes: dto.notes ?? null,
      hospitalName: dto.hospitalName ?? null,
      veterinarian: dto.veterinarian ?? null,
      attachments: finalAttachments,
      attachmentItems: attFields.attachmentItems ?? null,
      entrySource: this.normalizeEntrySource(
        dto.entrySource,
        finalAttachments.length > 0,
      ),
      specialMeta: dto.specialMeta ?? null,
    });

    return this.mapCheckupRecordToDto(record);
  }

  async getCheckupRecords(
    dogId: string,
    customerId: string,
  ): Promise<CheckupRecordListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    const records = await this.checkupRecordRepo.findByDogId(dogId);

    return {
      total: records.length,
      records: records.map((r) => this.mapCheckupRecordToDto(r)),
    };
  }

  async getCheckupRecord(
    id: string,
    customerId: string,
  ): Promise<CheckupRecordResponseDto> {
    const record = await this.checkupRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Checkup record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    return this.mapCheckupRecordToDto(record);
  }

  async updateCheckupRecord(
    id: string,
    customerId: string,
    dto: UpdateCheckupDto,
  ): Promise<CheckupRecordResponseDto> {
    const record = await this.checkupRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Checkup record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);
    this.assertDateNotFuture(dto.checkupDate, '体检日期不能晚于今天');
    const nextCheckupDate =
      dto.checkupDate ?? this.toBeijingDateText(record.checkupDate);
    const nextFollowUpDate =
      dto.followUpDate === undefined
        ? this.toBeijingDateText(record.followUpDate)
        : dto.followUpDate;
    this.assertFollowUpDateValid(
      nextCheckupDate,
      nextFollowUpDate,
      '复查日期不能早于体检日期',
    );
    const labFields = this.resolveLabFieldsPatch({
      labValues: dto.labValues,
      labItems: dto.labItems,
    });
    const attFields = this.resolveAttachmentFieldsPatch({
      attachments: dto.attachments,
      attachmentItems: dto.attachmentItems,
      existingAttachmentItems: record.attachmentItems,
      defaultCategory: 'LAB_REPORT',
    });

    const updated = await this.checkupRecordRepo.update(id, {
      checkupType: dto.checkupType ?? undefined,
      checkupDate: dto.checkupDate ? new Date(dto.checkupDate) : undefined,
      findings: dto.findings === undefined ? undefined : dto.findings,
      labValues: labFields.labValues,
      labItems: labFields.labItems,
      recommendations:
        dto.recommendations === undefined ? undefined : dto.recommendations,
      followUpDate:
        dto.followUpDate === undefined
          ? undefined
          : dto.followUpDate
            ? new Date(dto.followUpDate)
            : null,
      notes: dto.notes === undefined ? undefined : dto.notes,
      hospitalName:
        dto.hospitalName === undefined ? undefined : dto.hospitalName,
      veterinarian:
        dto.veterinarian === undefined ? undefined : dto.veterinarian,
      attachments: attFields.attachments ?? (dto.attachments ?? undefined),
      attachmentItems: attFields.attachmentItems,
      entrySource:
        dto.entrySource === undefined
          ? undefined
          : this.normalizeEntrySource(
              dto.entrySource,
              (attFields.attachments ?? record.attachments ?? []).length > 0,
            ),
      specialMeta:
        dto.specialMeta === undefined ? undefined : dto.specialMeta,
    });

    if (dto.attachments !== undefined || dto.attachmentItems !== undefined) {
      await this.purgeRemovedAttachments(record.attachments, updated.attachments);
    }

    return this.mapCheckupRecordToDto(updated);
  }

  async deleteCheckupRecord(id: string, customerId: string): Promise<void> {
    const record = await this.checkupRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Checkup record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    await this.checkupRecordRepo.delete(id);
    await this.purgeRecordAttachments(record.attachments);
  }

  // ==================== Medical Records ====================

  async createMedicalRecord(
    customerId: string,
    dto: CreateMedicalRecordDto & { dogId: string },
  ): Promise<MedicalRecordResponseDto> {
    await this.verifyDogOwnership(dto.dogId, customerId);
    this.assertDateNotFuture(dto.visitDate, '就诊日期不能晚于今天');
    this.assertFollowUpDateValid(dto.visitDate, dto.followUpDate);
    const labFields = this.resolveLabFieldsPatch({
      labValues: dto.labValues ?? null,
      labItems: dto.labItems,
    });
    const medFields = this.resolveMedicationFieldsPatch({
      medications: dto.medications,
      medicationItems: dto.medicationItems,
      defaultStartDate: dto.visitDate,
    });
    const attFields = this.resolveAttachmentFieldsPatch({
      attachments: dto.attachments ?? [],
      attachmentItems: dto.attachmentItems,
      defaultCategory: 'MEDICAL_DOC',
    });
    const finalAttachments = attFields.attachments ?? (dto.attachments || []);
    const finalStatus = dto.status || 'TREATING';
    const parentRecordId = await this.validateParentRecordId(
      dto.dogId,
      dto.parentRecordId,
    );

    const record = await this.medicalRecordRepo.create({
      dogId: dto.dogId,
      visitDate: new Date(dto.visitDate),
      chiefComplaint: dto.chiefComplaint ?? '',
      labValues: labFields.labValues ?? null,
      labItems: labFields.labItems ?? null,
      diagnosis: dto.diagnosis ?? '',
      treatment: dto.treatment ?? null,
      exams: dto.exams ?? null,
      vitals: dto.vitals ?? null,
      medications: medFields.medications ?? [],
      medicationItems: medFields.medicationItems ?? null,
      status: finalStatus,
      followUpDate: dto.followUpDate ? new Date(dto.followUpDate) : null,
      hospitalName: dto.hospitalName ?? null,
      veterinarian: dto.veterinarian ?? null,
      notes: dto.notes ?? null,
      parentRecordId,
      attachments: finalAttachments,
      attachmentItems: attFields.attachmentItems ?? null,
      entrySource: this.normalizeEntrySource(
        dto.entrySource,
        finalAttachments.length > 0,
      ),
    });

    if (finalStatus === 'RECOVERED' && parentRecordId) {
      await this.cascadeRecoveredAncestors(dto.dogId, parentRecordId);
    }

    return this.mapMedicalRecordToDto(record);
  }

  async getMedicalRecords(
    dogId: string,
    customerId: string,
    status?: string,
  ): Promise<MedicalRecordListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    const rawRecords = status
      ? await this.medicalRecordRepo.findByStatus(dogId, status)
      : await this.medicalRecordRepo.findByDogId(dogId);
    // 历史「定制食谱下单占位病历」不污染顾客日常健康记录流
    const records = rawRecords.filter(
      (r) => !isCustomOrderPlaceholderMedicalRecord(r),
    );

    return {
      total: records.length,
      records: records.map((r) => this.mapMedicalRecordToDto(r)),
    };
  }

  async getMedicalRecord(
    id: string,
    customerId: string,
  ): Promise<MedicalRecordResponseDto> {
    const record = await this.medicalRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Medical record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    return this.mapMedicalRecordToDto(record);
  }

  async updateMedicalRecord(
    id: string,
    customerId: string,
    dto: UpdateMedicalRecordDto,
  ): Promise<MedicalRecordResponseDto> {
    const record = await this.medicalRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Medical record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);
    this.assertDateNotFuture(dto.visitDate, '就诊日期不能晚于今天');
    const nextVisitDate =
      dto.visitDate ?? this.toBeijingDateText(record.visitDate);
    const nextFollowUpDate =
      dto.followUpDate === undefined
        ? this.toBeijingDateText(record.followUpDate)
        : dto.followUpDate;
    this.assertFollowUpDateValid(nextVisitDate, nextFollowUpDate);
    const labFields = this.resolveLabFieldsPatch({
      labValues: dto.labValues,
      labItems: dto.labItems,
    });
    const medFields = this.resolveMedicationFieldsPatch({
      medications: dto.medications,
      medicationItems: dto.medicationItems,
      existingMedicationItems: record.medicationItems,
      defaultStartDate: nextVisitDate,
    });
    const attFields = this.resolveAttachmentFieldsPatch({
      attachments: dto.attachments,
      attachmentItems: dto.attachmentItems,
      existingAttachmentItems: record.attachmentItems,
      defaultCategory: 'MEDICAL_DOC',
    });

    const nextParentRecordId =
      dto.parentRecordId === undefined
        ? undefined
        : await this.validateParentRecordId(
            record.dogId,
            dto.parentRecordId,
            id,
          );

    const updated = await this.medicalRecordRepo.update(id, {
      visitDate: dto.visitDate ? new Date(dto.visitDate) : undefined,
      chiefComplaint: dto.chiefComplaint ?? undefined,
      diagnosis: dto.diagnosis ?? undefined,
      // 2026-10-02 修：原来漏了 labValues —— 家长在表单里改化验数据，保存后永远不变
      // 2026-12-10 修：status 此前漏传导致无法更新；同时对未传的可选字段保留 undefined（避免局部更新把原有字段抹空）
      labValues: labFields.labValues,
      labItems: labFields.labItems,
      treatment: dto.treatment === undefined ? undefined : dto.treatment,
      exams: dto.exams === undefined ? undefined : dto.exams,
      vitals: dto.vitals === undefined ? undefined : dto.vitals,
      medications: medFields.medications,
      medicationItems: medFields.medicationItems,
      status: dto.status ?? undefined,
      followUpDate:
        dto.followUpDate === undefined
          ? undefined
          : dto.followUpDate
            ? new Date(dto.followUpDate)
            : null,
      hospitalName:
        dto.hospitalName === undefined ? undefined : dto.hospitalName,
      veterinarian:
        dto.veterinarian === undefined ? undefined : dto.veterinarian,
      notes: dto.notes === undefined ? undefined : dto.notes,
      parentRecordId: nextParentRecordId,
      attachments: attFields.attachments ?? (dto.attachments ?? undefined),
      attachmentItems: attFields.attachmentItems,
      entrySource:
        dto.entrySource === undefined
          ? undefined
          : this.normalizeEntrySource(
              dto.entrySource,
              (attFields.attachments ?? record.attachments ?? []).length > 0,
            ),
    });

    if (dto.status === 'RECOVERED') {
      const targetParentId =
        dto.parentRecordId !== undefined
          ? dto.parentRecordId
          : record.parentRecordId;
      if (targetParentId) {
        await this.cascadeRecoveredAncestors(record.dogId, targetParentId);
      }
    }

    if (dto.attachments !== undefined || dto.attachmentItems !== undefined) {
      await this.purgeRemovedAttachments(record.attachments, updated.attachments);
    }

    return this.mapMedicalRecordToDto(updated);
  }

  async deleteMedicalRecord(id: string, customerId: string): Promise<void> {
    const record = await this.medicalRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Medical record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    if (typeof (this.prisma as any)?.medicalRecord?.updateMany === 'function') {
      await this.prisma.medicalRecord.updateMany({
        where: { dogId: record.dogId, parentRecordId: id },
        data: { parentRecordId: record.parentRecordId ?? null },
      });
    }

    await this.medicalRecordRepo.delete(id);
    await this.purgeRecordAttachments(record.attachments);
  }

  /**
   * 原子「看病 ⇄ 体检」互转（2026-12-15 健康管理优化）。
   *
   * 严格在单次数据库事务中完成：
   *   1. 校验归属权与日期合法性
   *   2. 在目标表创建新记录（看病转体检时把症状/用药/检查/体征带前缀归入 notes，绝不静默丢字）
   *   3. 迁移关联的 FollowUpReminderLog 到新记录（先迁再删旧表，防止 ON DELETE CASCADE 清空日志导致重发）
   *   4. 同步更新 CustomerMessage 中指向旧记录的 MEDICAL_FOLLOWUP 深链防死链
   *   5. 直接删除源表记录（不触发 purgeRecordAttachments 误删保留原件）
   *   6. 事务提交后再按 diff 清理本次编辑中被用户主动删掉的附件
   */
  async convertHealthRecord(
    dogId: string,
    customerId: string,
    dto: ConvertHealthRecordDto,
  ): Promise<{
    sourceType: 'medical' | 'checkup';
    sourceId: string;
    targetType: 'medical' | 'checkup';
    record: MedicalRecordResponseDto | CheckupRecordResponseDto;
    preservedNotice: string | null;
  }> {
    if (dto.sourceType === dto.targetType) {
      throw new BadRequestException('目标记录类型与当前类型相同');
    }

    await this.verifyDogOwnership(dogId, customerId);

    const sourceMedical =
      dto.sourceType === 'medical'
        ? await this.medicalRecordRepo.findById(dto.sourceId)
        : null;
    const sourceCheckup =
      dto.sourceType === 'checkup'
        ? await this.checkupRecordRepo.findById(dto.sourceId)
        : null;
    const source = sourceMedical || sourceCheckup;

    if (!source) {
      throw new NotFoundException('原记录不存在或已被删除');
    }
    if (source.dogId !== dogId) {
      throw new ForbiddenException('Access denied');
    }

    const baseDateText =
      dto.targetType === 'checkup'
        ? dto.checkupDate ||
          dto.visitDate ||
          this.toBeijingDateText(
            sourceMedical ? sourceMedical.visitDate : sourceCheckup!.checkupDate,
          )
        : dto.visitDate ||
          dto.checkupDate ||
          this.toBeijingDateText(
            sourceCheckup ? sourceCheckup.checkupDate : sourceMedical!.visitDate,
          );

    if (!baseDateText) {
      throw new BadRequestException('请提供有效的记录日期');
    }

    this.assertDateNotFuture(
      baseDateText,
      dto.targetType === 'checkup' ? '体检日期不能晚于今天' : '就诊日期不能晚于今天',
    );

    const followUpDateText =
      dto.followUpDate === undefined
        ? this.toBeijingDateText(
            sourceMedical
              ? sourceMedical.followUpDate
              : sourceCheckup?.followUpDate,
          ) || null
        : dto.followUpDate || null;

    this.assertFollowUpDateValid(
      baseDateText,
      followUpDateText,
      dto.targetType === 'checkup'
        ? '复查日期不能早于体检日期'
        : '复诊日期不能早于就诊日期',
    );

    const hasLabInput = dto.labValues !== undefined || dto.labItems !== undefined;
    const labFields = hasLabInput
      ? this.resolveLabFieldsPatch({
          labValues: dto.labValues,
          labItems: dto.labItems,
        })
      : {
          labValues: source.labValues ?? null,
          labItems: Array.isArray(source.labItems)
            ? (source.labItems as StructuredLabItem[])
            : null,
        };

    const defaultConvertCategory: HealthAttachmentCategory =
      dto.targetType === 'medical'
        ? 'MEDICAL_DOC'
        : dto.checkupType === 'IMAGING'
          ? 'IMAGING'
          : dto.checkupType === 'ALLERGY' || dto.checkupType === 'GENETIC'
            ? 'SPECIAL_REPORT'
            : 'LAB_REPORT';
    const hasAttInput =
      dto.attachments !== undefined || dto.attachmentItems !== undefined;
    const attFields = hasAttInput
      ? this.resolveAttachmentFieldsPatch({
          attachments: dto.attachments,
          attachmentItems: dto.attachmentItems,
          existingAttachmentItems: (source as any).attachmentItems,
          defaultCategory: defaultConvertCategory,
        })
      : {
          attachments: source.attachments || [],
          attachmentItems: normalizeStructuredAttachmentItems(
            (source as any).attachmentItems,
            source.attachments || [],
            defaultConvertCategory,
          ),
        };
    const nextAttachments = attFields.attachments ?? (source.attachments || []);
    const nextAttachmentItems = attFields.attachmentItems ?? null;
    const nextEntrySource = this.normalizeEntrySource(
      dto.entrySource ?? (source as any).entrySource,
      nextAttachments.length > 0,
    );

    const sourceKind = dto.sourceType === 'medical' ? 'MEDICAL' : 'CHECKUP';
    const targetKind = dto.targetType === 'medical' ? 'MEDICAL' : 'CHECKUP';

    let preservedNotice: string | null = null;
    let createdRecordDto: MedicalRecordResponseDto | CheckupRecordResponseDto;

    if (dto.targetType === 'checkup') {
      const medItemsForNote = normalizeStructuredMedicationItems(
        dto.medicationItems ?? sourceMedical?.medicationItems,
        dto.medications ?? sourceMedical?.medications,
        baseDateText,
      );
      const medSummary = formatMedicationSummary(medItemsForNote);
      const noteMerge = this.appendUniqueNoteSegments(
        dto.notes !== undefined ? dto.notes : source.notes,
        [
          {
            label: '原症状',
            value: dto.chiefComplaint ?? sourceMedical?.chiefComplaint,
          },
          { label: '原用药', value: medSummary },
          { label: '原检查项', value: dto.exams ?? sourceMedical?.exams },
          { label: '原体征', value: dto.vitals ?? sourceMedical?.vitals },
        ],
      );
      if (noteMerge.appendedLabels.length > 0) {
        preservedNotice = `已将${noteMerge.appendedLabels.join('、')}自动保留至补充说明`;
      }

      const findings =
        dto.findings !== undefined
          ? dto.findings
          : (dto.diagnosis ?? sourceMedical?.diagnosis ?? '').trim() || null;
      const recommendations =
        dto.recommendations !== undefined
          ? dto.recommendations
          : (dto.treatment ?? sourceMedical?.treatment ?? null);
      const nextSpecialMeta =
        dto.specialMeta !== undefined
          ? dto.specialMeta
          : ((sourceCheckup as any)?.specialMeta ?? null);

      const created = await this.prisma.$transaction(async (tx) => {
        const nextRow = await tx.checkupRecord.create({
          data: {
            dogId,
            checkupType: dto.checkupType || 'ROUTINE',
            checkupDate: new Date(baseDateText),
            findings,
            labValues: labFields.labValues ?? null,
            labItems:
              labFields.labItems === undefined
                ? undefined
                : labFields.labItems === null
                  ? Prisma.JsonNull
                  : (labFields.labItems as unknown as Prisma.InputJsonValue),
            recommendations,
            followUpDate: followUpDateText ? new Date(followUpDateText) : null,
            notes: noteMerge.notes,
            hospitalName:
              dto.hospitalName !== undefined
                ? dto.hospitalName
                : (source.hospitalName ?? null),
            veterinarian:
              dto.veterinarian !== undefined
                ? dto.veterinarian
                : (source.veterinarian ?? null),
            attachments: nextAttachments,
            attachmentItems:
              nextAttachmentItems === null
                ? Prisma.JsonNull
                : (nextAttachmentItems as unknown as Prisma.InputJsonValue),
            entrySource: nextEntrySource,
            specialMeta:
              nextSpecialMeta === null
                ? Prisma.JsonNull
                : (nextSpecialMeta as unknown as Prisma.InputJsonValue),
          },
        });

        await tx.followUpReminderLog.updateMany({
          where: {
            dogId,
            OR: [
              { recordKind: sourceKind, recordId: dto.sourceId },
              { medicalRecordId: dto.sourceId },
            ],
          },
          data: {
            recordKind: targetKind,
            recordId: nextRow.id,
            medicalRecordId: null,
            checkupRecordId: nextRow.id,
          },
        });

        await tx.customerMessage.updateMany({
          where: {
            customerId,
            linkType: 'MEDICAL_FOLLOWUP',
            linkId: `${dogId}:${dto.sourceId}`,
          },
          data: {
            linkId: `${dogId}:${nextRow.id}`,
          },
        });

        if (typeof (tx.medicalRecord as any)?.updateMany === 'function') {
          await tx.medicalRecord.updateMany({
            where: { dogId, parentRecordId: dto.sourceId },
            data: { parentRecordId: sourceMedical?.parentRecordId ?? null },
          });
        }

        await tx.medicalRecord.delete({ where: { id: dto.sourceId } });
        return nextRow;
      });

      createdRecordDto = this.mapCheckupRecordToDto(created);
    } else {
      const medFields = this.resolveMedicationFieldsPatch({
        medications: dto.medications ?? [],
        medicationItems: dto.medicationItems,
        defaultStartDate: baseDateText,
      });
      const diagnosis =
        String(
          dto.diagnosis ??
            dto.findings ??
            sourceCheckup?.findings ??
            '检查转看病记录',
        ).trim() || '检查转看病记录';
      const treatment =
        dto.treatment !== undefined
          ? dto.treatment
          : (dto.recommendations ?? sourceCheckup?.recommendations ?? null);
      const nextParentRecordId = await this.validateParentRecordId(
        dogId,
        dto.parentRecordId,
      );
      const finalStatus = dto.status || 'TREATING';

      const created = await this.prisma.$transaction(async (tx) => {
        const nextRow = await tx.medicalRecord.create({
          data: {
            dogId,
            visitDate: new Date(baseDateText),
            chiefComplaint: dto.chiefComplaint ?? '',
            diagnosis,
            labValues: labFields.labValues ?? null,
            labItems:
              labFields.labItems === undefined
                ? undefined
                : labFields.labItems === null
                  ? Prisma.JsonNull
                  : (labFields.labItems as unknown as Prisma.InputJsonValue),
            treatment,
            exams: dto.exams ?? null,
            vitals: dto.vitals ?? null,
            medications: medFields.medications ?? [],
            medicationItems:
              medFields.medicationItems === undefined
                ? undefined
                : medFields.medicationItems === null
                  ? Prisma.JsonNull
                  : (medFields.medicationItems as unknown as Prisma.InputJsonValue),
            status: finalStatus,
            followUpDate: followUpDateText ? new Date(followUpDateText) : null,
            hospitalName:
              dto.hospitalName !== undefined
                ? dto.hospitalName
                : (source.hospitalName ?? null),
            veterinarian:
              dto.veterinarian !== undefined
                ? dto.veterinarian
                : (source.veterinarian ?? null),
            notes:
              dto.notes !== undefined ? dto.notes : (source.notes ?? null),
            parentRecordId: nextParentRecordId,
            attachments: nextAttachments,
            attachmentItems:
              nextAttachmentItems === null
                ? Prisma.JsonNull
                : (nextAttachmentItems as unknown as Prisma.InputJsonValue),
            entrySource: nextEntrySource,
          },
        });

        await tx.followUpReminderLog.updateMany({
          where: {
            dogId,
            OR: [
              { recordKind: sourceKind, recordId: dto.sourceId },
              { checkupRecordId: dto.sourceId },
            ],
          },
          data: {
            recordKind: targetKind,
            recordId: nextRow.id,
            medicalRecordId: nextRow.id,
            checkupRecordId: null,
          },
        });

        await tx.customerMessage.updateMany({
          where: {
            customerId,
            linkType: 'MEDICAL_FOLLOWUP',
            linkId: `${dogId}:${dto.sourceId}`,
          },
          data: {
            linkId: `${dogId}:${nextRow.id}`,
          },
        });

        await tx.checkupRecord.delete({ where: { id: dto.sourceId } });
        return nextRow;
      });

      if (finalStatus === 'RECOVERED' && nextParentRecordId) {
        await this.cascadeRecoveredAncestors(dogId, nextParentRecordId);
      }

      createdRecordDto = this.mapMedicalRecordToDto(created);
    }

    await this.purgeRemovedAttachments(source.attachments, nextAttachments);

    return {
      sourceType: dto.sourceType,
      sourceId: dto.sourceId,
      targetType: dto.targetType,
      record: createdRecordDto,
      preservedNotice,
    };
  }

  // ==================== Allergy Records ====================

  async createAllergyRecord(
    customerId: string,
    dto: CreateAllergyDto & { dogId: string },
  ): Promise<AllergyRecordResponseDto> {
    await this.verifyDogOwnership(dto.dogId, customerId);

    // 过敏原去空白后再校验 —— 数据库上有 CHECK (btrim(allergen) <> '')
    // 与 UNIQUE(dog_id, allergen) 两道约束，这里先给出可读的错误信息，
    // 而不是把 23505 / 23514 这种数据库错误抛给顾客。
    const allergen = String(dto.allergen ?? '').trim();
    if (!allergen) {
      throw new BadRequestException('请填写过敏原');
    }

    const existing = await this.allergyRecordRepo.findByDogId(dto.dogId);
    if (
      existing.some(
        (record: { allergen?: string | null }) =>
          String(record?.allergen ?? '').trim() === allergen,
      )
    ) {
      throw new ConflictException(`档案里已经有「${allergen}」这一条了`);
    }

    const record = await this.allergyRecordRepo.create({
      dogId: dto.dogId,
      allergen,
      notes: dto.notes ?? null,
      certainty: dto.certainty ?? 'SUSPECTED',
      source: dto.source ?? 'OWNER',
      attachments: dto.attachments ?? [],
    });

    return this.mapAllergyRecordToDto(record);
  }

  async getAllergyRecords(
    dogId: string,
    customerId: string,
  ): Promise<AllergyRecordListResponseDto> {
    await this.verifyDogOwnership(dogId, customerId);

    const records = await this.allergyRecordRepo.findByDogId(dogId);

    return {
      total: records.length,
      records: records.map((r) => this.mapAllergyRecordToDto(r)),
    };
  }

  async getAllergyRecord(
    id: string,
    customerId: string,
  ): Promise<AllergyRecordResponseDto> {
    const record = await this.allergyRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Allergy record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    return this.mapAllergyRecordToDto(record);
  }

  async updateAllergyRecord(
    id: string,
    customerId: string,
    dto: UpdateAllergyDto,
  ): Promise<AllergyRecordResponseDto> {
    const record = await this.allergyRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Allergy record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    let allergen = dto.allergen !== undefined ? String(dto.allergen).trim() : undefined;
    if (allergen !== undefined) {
      if (!allergen) {
        throw new BadRequestException('请填写过敏原');
      }
      // 改名时要避开同一只狗下已存在的同名记录（数据库上有唯一约束）
      const siblings = await this.allergyRecordRepo.findByDogId(record.dogId);
      const clash = siblings.some(
        (item: { id: string; allergen?: string | null }) =>
          item.id !== id && String(item?.allergen ?? '').trim() === allergen,
      );
      if (clash) {
        throw new ConflictException(`档案里已经有「${allergen}」这一条了`);
      }
    }

    const updated = await this.allergyRecordRepo.update(id, {
      allergen,
      // ── 2026-10-04 修复 ────────────────────────────────────
      // 改造前这里是 `notes: dto.notes ?? null`：
      // 只改过敏原名称（没传 notes）会把原来的说明**悄悄抹掉**。
      // 现在与其它字段一致，用 `?? undefined` 表示"没传就不动"。
      // 想把备注清空，显式传 null / 空串即可。
      notes: dto.notes ?? undefined,
      certainty: dto.certainty ?? undefined,
      source: dto.source ?? undefined,
      attachments: dto.attachments ?? undefined,
    });

    if (dto.attachments !== undefined) {
      await this.purgeRemovedAttachments(record.attachments, updated.attachments);
    }

    return this.mapAllergyRecordToDto(updated);
  }

  async deleteAllergyRecord(id: string, customerId: string): Promise<void> {
    const record = await this.allergyRecordRepo.findById(id);
    if (!record) {
      throw new NotFoundException('Allergy record not found');
    }

    await this.verifyDogOwnership(record.dogId, customerId);

    await this.allergyRecordRepo.delete(id);
    await this.purgeRecordAttachments(record.attachments);
  }

  // ==================== Helper Methods ====================

  private async verifyDogOwnership(
    dogId: string,
    customerId: string,
  ): Promise<void> {
    const dog = await this.dogRepo.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }
  }

  /**
   * 归属校验的公开入口（2026-10-04 第一期）。
   *
   * 新加的只读接口（如过敏档案）需要同一套校验，
   * 与其各写一遍，不如暴露同一个实现 ——
   * 校验逻辑只有一份，就不会出现"某个接口忘了校验"的漏子。
   */
  async assertDogOwnership(dogId: string, customerId: string): Promise<void> {
    await this.verifyDogOwnership(dogId, customerId);
  }

  /**
   * 这一针**含哪些病种**（2026-10-06 定；2026-10-30 #3 收紧）。
   *
   * 优先级：
   *   ① 调用方显式传的（顾客勾的）——过滤词表外的值、去重；
   *   ② 没传就按名字查产品库（库里有，就用它的真实成分）；
   *   ③ 产品库没有、但名字是**单一病种**（"细小单苗""犬瘟热"）→
   *      推断一个成分建议（cpv/cdv/…）；归类仍是 other，单苗顶不了核心；
   *   ④ 都得不到 → 空数组（未登记成分），**绝不猜**。
   *
   * 第 ③ 条只推断**一个**成分，不推断联苗；两个病种以上一律要求补勾。
   */
  private resolveComponents(
    explicit: unknown,
    vaccineName: string,
  ): VaccineComponent[] {
    const given = Array.isArray(explicit)
      ? explicit
          .map((item) => normalizeVaccineComponent(item))
          .filter((item): item is VaccineComponent => item !== null)
      : [];

    if (given.length > 0) {
      return Array.from(new Set(given));
    }

    const combined = resolveCombinedComponentsFromText(vaccineName);
    if (combined.length > 0) {
      return combined;
    }

    const product = findProductByText(vaccineName);
    if (product) {
      return [...product.components];
    }

    return inferSingleAntigenComponents(vaccineName);
  }

  /**
   * 类别**一律由后端算**（技术方案 1.1.2；2026-10-30 #3 收紧）。
   *
   *   ① `components` 非空（产品库 / 家长勾 / 单病种推断）→ 由成分推导；
   *      单苗只含一种 → `other`，**不再算 core**（V4）。
   *   ② `components` 为空 → 名字只保留狂犬/钩端/可选苗；
   *      单苗/联苗不再按名字判 core。
   *   ③ 两条都不成立 → **抛 400**，请家长补勾「含哪些疫苗」。
   *
   * “归不了类就不保存”仍然成立：认不出、又不补勾的，不存成一条
   * “看起来存了但不影响计划”的记录。
   */
  private requireKinds(
    components: VaccineComponent[],
    vaccineName: string,
  ): string[] {
    if (components.length > 0) {
      /*
       * ⚠️ 这里**不传 `earlySeries`**：那个标记是"这支产品是 4 周龄抢跑苗"
       *    的产品级事实，只在**按产品库推导**时才该说话。
       *    调用方勾了病种就说明他在描述这一针含什么 —— 由病种自己推导
       *    （犬瘟 + 细小两支 = 早期苗，规则本来就在 `kindsOfComponents` 里）。
       *
       *    传了会出事：一支狂犬单苗只要名字里带着"幼犬保"三个字，
       *    勾什么病种都会被压成 core_early（实测）。
       */
      return kindsOfComponents({ components });
    }

    const byName = classifyVaccineKinds(vaccineName);
    if (byName.length > 0) {
      return byName;
    }

    throw new BadRequestException(
      '这支疫苗认不出类别，没法算进接种计划。' +
        '请照疫苗本勾一下它「含哪些疫苗」（例如犬瘟、细小、腺病毒），或者换一个本子上写着的名字。',
    );
  }

  /**
   * 改动时重算类别。
   *
   * 只有"改了病种"或"改了名字"才重算 —— 只改备注不该把人家自己勾的冲掉。
   * 重算规则与新建时一致（`requireKinds`）；名字改成认不出的那种，同样不保存。
   */
  private resolveUpdatedKinds(
    record: { vaccineName: string; components?: unknown; kinds?: unknown },
    dto: UpdateVaccineDto,
    dtoComponents: unknown,
  ): string[] | undefined {
    if (dtoComponents === undefined && dto.vaccineName === undefined) {
      return undefined;
    }

    const name = dto.vaccineName ?? record.vaccineName;
    /*
     * 改名字时**成分也要跟着新名字重算**（新名字查得到产品就用它的成分，
     * 查不到就按名字字面判）—— 否则旧成分会把新名字的归类压回去：
     * 把「宠必威幼犬保」改成「狂犬疫苗」，类别却还是 core_early（实测）。
     */
    const components =
      dtoComponents === undefined
        ? this.resolveComponents(undefined, name)
        : this.resolveComponents(dtoComponents, name);

    return this.requireKinds(components, name);
  }

  /**
   * 改动时重算病种：与 `resolveUpdatedKinds` 一处口径（两者必须一起动，
   * 否则"类别按新名字、成分还是旧的"会在读时又把类别算回去）。
   */
  private resolveUpdatedComponents(
    record: { vaccineName: string; components?: unknown },
    dto: UpdateVaccineDto,
    dtoComponents: unknown,
  ): VaccineComponent[] | undefined {
    if (dtoComponents === undefined && dto.vaccineName === undefined) {
      return undefined;
    }
    const name = dto.vaccineName ?? record.vaccineName;
    return dtoComponents === undefined
      ? this.resolveComponents(undefined, name)
      : this.resolveComponents(dtoComponents, name);
  }

  /** 记录里存着的病种（老记录可能是空数组） */
  private storedComponents(explicit: unknown): VaccineComponent[] {
    const stored = Array.isArray(explicit)
      ? explicit
          .map((item) => normalizeVaccineComponent(item))
          .filter((item): item is VaccineComponent => item !== null)
      : [];
    return Array.from(new Set(stored));
  }

  private mapVaccineRecordToDto(record: any): VaccineRecordResponseDto {
    // 读时规则（技术方案 1.1.2）：成分是空的、而这个名字现在产品库认得出
    // → 按产品库重算一次（产品库变强，老记录跟着变准）
    const resolvedKinds = classifyRecordKinds(record);
    /*
     * 病种：优先用记录自己存的（顾客勾的 / 从产品库带出来的）；
     * 老记录没存过（这一列是后加的）就按名字查一次产品库 —— 兼容路径。
     */
    const stored = Array.isArray(record.components)
      ? record.components
          .map((item: unknown) => normalizeVaccineComponent(item))
          .filter((item: string | null): item is VaccineComponent => item !== null)
      : [];
    const resolvedComponents: VaccineComponent[] =
      stored.length > 0
        ? Array.from(new Set(stored))
        : this.resolveComponents(undefined, record.vaccineName);
    return plainToInstance(VaccineRecordResponseDto, {
      id: record.id,
      dogId: record.dogId,
      vaccineName: record.vaccineName,
      vaccinationDate: record.vaccinationDate,
      notes: record.notes,
      attachments: record.attachments ?? [],
      // 归类结果（2026-10-05）：界面要显示"这条算哪一类"。
      // 优先用**记录自己存的**（顾客选的 / AI 判的）；老记录没存过才按名字推。
      // 分类逻辑在 domain 层，这里只做映射 —— 别在前端重写一套。
      kinds: resolvedKinds,
      kindLabels: resolvedKinds.map(
        (kind) => VACCINE_KIND_LABELS[kind] || kind,
      ),
      // 病种（2026-10-06）：顾客看的是这个，不是类别
      components: resolvedComponents,
      componentLabels: resolvedComponents.map(
        (component) => VACCINE_COMPONENT_LABELS[component] || component,
      ),
      // 核对状态（2026-10-16 补）：小程序靠它判断"待核对"（角标 + 点那一条去核对）。
      // 老记录这一列是后加的、迁移过来可能读到 undefined —— 按现有约定
      // **不是 false 就算 true**（与 prisma-health.repository.ts 同一口径），
      // 别写成 Boolean(...)：那会把 undefined 变成 false，老记录全成"待核对"。
      productVerified: record.productVerified !== false,
      reactionLevel: record.reactionLevel || 'NONE',
      reactionTags: Array.isArray(record.reactionTags) ? record.reactionTags : [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  private mapCheckupRecordToDto(record: any): CheckupRecordResponseDto {
    const storedItems = Array.isArray(record.labItems) ? record.labItems : null;
    const derivedItems =
      storedItems && storedItems.length > 0
        ? storedItems
        : record.labValues
          ? dedupeStructuredLabItems(
              normalizeStructuredLabItems(null, record.labValues),
            )
          : null;
    return plainToInstance(CheckupRecordResponseDto, {
      id: record.id,
      dogId: record.dogId,
      checkupType: record.checkupType,
      checkupDate: record.checkupDate,
      weightKg: record.weightKg,
      bcsScore: record.bcsScore,
      heartRate: record.heartRate,
      temperature: record.temperature,
      findings: record.findings,
      labValues: record.labValues,
      labItems: derivedItems,
      recommendations: record.recommendations,
      followUpDate: record.followUpDate ?? null,
      notes: record.notes,
      hospitalName: record.hospitalName ?? null,
      veterinarian: record.veterinarian,
      attachments: record.attachments ?? [],
      attachmentItems:
        Array.isArray(record.attachmentItems) && record.attachmentItems.length > 0
          ? normalizeStructuredAttachmentItems(
              record.attachmentItems,
              record.attachments,
              'LAB_REPORT',
            )
          : Array.isArray(record.attachments) && record.attachments.length > 0
            ? normalizeStructuredAttachmentItems(
                undefined,
                record.attachments,
                'LAB_REPORT',
              )
            : null,
      entrySource: record.entrySource || 'OWNER',
      specialMeta:
        record.specialMeta && typeof record.specialMeta === 'object'
          ? (record.specialMeta as Record<string, unknown>)
          : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  private mapMedicalRecordToDto(record: any): MedicalRecordResponseDto {
    const storedItems = Array.isArray(record.labItems) ? record.labItems : null;
    const derivedItems =
      storedItems && storedItems.length > 0
        ? storedItems
        : record.labValues
          ? dedupeStructuredLabItems(
              normalizeStructuredLabItems(null, record.labValues),
            )
          : null;
    return plainToInstance(MedicalRecordResponseDto, {
      id: record.id,
      dogId: record.dogId,
      visitDate: record.visitDate,
      chiefComplaint: record.chiefComplaint,
      labValues: record.labValues,
      labItems: derivedItems,
      diagnosis: record.diagnosis,
      treatment: record.treatment,
      exams: record.exams,
      vitals: record.vitals,
      medications: record.medications,
      medicationItems: Array.isArray(record.medicationItems)
        ? normalizeStructuredMedicationItems(
            record.medicationItems,
            undefined,
            this.toBeijingDateText(record.visitDate),
          )
        : Array.isArray(record.medications) && record.medications.length > 0
          ? normalizeStructuredMedicationItems(
              undefined,
              record.medications,
            )
          : null,
      status: record.status,
      followUpDate: record.followUpDate,
      hospitalName: record.hospitalName ?? null,
      veterinarian: record.veterinarian,
      notes: record.notes,
      parentRecordId: record.parentRecordId ?? null,
      entrySource: record.entrySource || 'OWNER',
      attachments: record.attachments || [],
      attachmentItems:
        Array.isArray(record.attachmentItems) && record.attachmentItems.length > 0
          ? normalizeStructuredAttachmentItems(
              record.attachmentItems,
              record.attachments,
              'MEDICAL_DOC',
            )
          : Array.isArray(record.attachments) && record.attachments.length > 0
            ? normalizeStructuredAttachmentItems(
                undefined,
                record.attachments,
                'MEDICAL_DOC',
              )
            : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  private mapAllergyRecordToDto(record: any): AllergyRecordResponseDto {
    return plainToInstance(AllergyRecordResponseDto, {
      id: record.id,
      dogId: record.dogId,
      allergen: record.allergen,
      notes: record.notes,
      certainty: record.certainty ?? 'SUSPECTED',
      source: record.source ?? 'OWNER',
      attachments: record.attachments || [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }
}
