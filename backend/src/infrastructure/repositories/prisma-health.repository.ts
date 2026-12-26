import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  VaccineRecordRepository,
  VaccineRecord,
  CheckupRecordRepository,
  CheckupRecord,
  MedicalRecordRepository,
  MedicalRecord,
  AllergyRecordRepository,
  AllergyRecord,
} from '../../domain/health/health.repository';
import { PrismaService } from '../prisma.service';

@Injectable()
export class PrismaVaccineRecordRepository implements VaccineRecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<VaccineRecord | null> {
    const record = await this.prisma.vaccineRecord.findUnique({
      where: { id },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findByDogId(dogId: string): Promise<VaccineRecord[]> {
    const records = await this.prisma.vaccineRecord.findMany({
      where: { dogId },
      orderBy: { vaccinationDate: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async create(
    data: Omit<VaccineRecord, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<VaccineRecord> {
    const record = await this.prisma.vaccineRecord.create({
      data: {
        dogId: data.dogId,
        vaccineName: data.vaccineName,
        vaccinationDate: data.vaccinationDate,
        notes: data.notes,
        attachments: data.attachments,
        kinds: data.kinds,
        components: data.components,
        // 2026-10-09 安全默认值：字段清单漏一个，写库就静默丢掉 ✗
        // （这个仓储是**逐字段映射**的，不是整个 data 透传 —— 实测踩过一次）
        productVerified: data.productVerified,
        reactionLevel: data.reactionLevel ?? 'NONE',
        reactionTags: data.reactionTags ?? [],
      },
    });
    return this.mapToDomain(record);
  }

  async update(
    id: string,
    data: Partial<
      Omit<VaccineRecord, 'id' | 'dogId' | 'createdAt' | 'updatedAt'>
    >,
  ): Promise<VaccineRecord> {
    const record = await this.prisma.vaccineRecord.update({
      where: { id },
      data: {
        vaccineName: data.vaccineName,
        vaccinationDate: data.vaccinationDate,
        notes: data.notes,
        attachments: data.attachments,
        kinds: data.kinds,
        components: data.components,
        // 同上：逐字段映射，漏一个就静默丢掉
        productVerified: data.productVerified,
        reactionLevel: data.reactionLevel,
        reactionTags: data.reactionTags,
      },
    });
    return this.mapToDomain(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.vaccineRecord.delete({
      where: { id },
    });
  }

  private mapToDomain(
    record: Prisma.VaccineRecordGetPayload<{}>,
  ): VaccineRecord {
    return {
      id: record.id,
      dogId: record.dogId,
      vaccineName: record.vaccineName,
      vaccinationDate: record.vaccinationDate,
      notes: record.notes,
      attachments: record.attachments,
      kinds: record.kinds,
      components: record.components ?? [],
      // 2026-10-09 安全默认值：迁移前的行读到 undefined 也算 true ✓
      productVerified: (record as { productVerified?: boolean }).productVerified !== false,
      reactionLevel: (record as { reactionLevel?: string }).reactionLevel || 'NONE',
      reactionTags: Array.isArray((record as { reactionTags?: string[] }).reactionTags)
        ? (record as { reactionTags?: string[] }).reactionTags
        : [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}

@Injectable()
export class PrismaCheckupRecordRepository implements CheckupRecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<CheckupRecord | null> {
    const record = await this.prisma.checkupRecord.findUnique({
      where: { id },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findByDogId(dogId: string): Promise<CheckupRecord[]> {
    const records = await this.prisma.checkupRecord.findMany({
      where: { dogId },
      orderBy: { checkupDate: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async create(
    data: Omit<CheckupRecord, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<CheckupRecord> {
    const record = await this.prisma.checkupRecord.create({
      data: {
        dogId: data.dogId,
        checkupType: data.checkupType,
        checkupDate: data.checkupDate,
        findings: data.findings,
        labValues: data.labValues,
        labItems:
          data.labItems === undefined
            ? undefined
            : data.labItems === null
              ? Prisma.JsonNull
              : (data.labItems as Prisma.InputJsonValue),
        recommendations: data.recommendations,
        followUpDate: data.followUpDate ?? null,
        notes: data.notes,
        hospitalName: data.hospitalName ?? null,
        veterinarian: data.veterinarian,
        attachments: data.attachments,
        attachmentItems:
          data.attachmentItems === undefined
            ? undefined
            : data.attachmentItems === null
              ? Prisma.JsonNull
              : (data.attachmentItems as Prisma.InputJsonValue),
        entrySource: data.entrySource || 'OWNER',
        specialMeta:
          data.specialMeta === undefined
            ? undefined
            : data.specialMeta === null
              ? Prisma.JsonNull
              : (data.specialMeta as Prisma.InputJsonValue),
      },
    });
    return this.mapToDomain(record);
  }

  async update(
    id: string,
    data: Partial<
      Omit<CheckupRecord, 'id' | 'dogId' | 'createdAt' | 'updatedAt'>
    >,
  ): Promise<CheckupRecord> {
    const record = await this.prisma.checkupRecord.update({
      where: { id },
      data: {
        checkupType: data.checkupType,
        checkupDate: data.checkupDate,
        findings: data.findings,
        labValues: data.labValues,
        labItems:
          data.labItems === undefined
            ? undefined
            : data.labItems === null
              ? Prisma.JsonNull
              : (data.labItems as Prisma.InputJsonValue),
        recommendations: data.recommendations,
        followUpDate: data.followUpDate,
        notes: data.notes,
        hospitalName: data.hospitalName,
        veterinarian: data.veterinarian,
        attachments: data.attachments,
        attachmentItems:
          data.attachmentItems === undefined
            ? undefined
            : data.attachmentItems === null
              ? Prisma.JsonNull
              : (data.attachmentItems as Prisma.InputJsonValue),
        entrySource: data.entrySource,
        specialMeta:
          data.specialMeta === undefined
            ? undefined
            : data.specialMeta === null
              ? Prisma.JsonNull
              : (data.specialMeta as Prisma.InputJsonValue),
      },
    });
    return this.mapToDomain(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.checkupRecord.delete({
      where: { id },
    });
  }

  private mapToDomain(
    record: Prisma.CheckupRecordGetPayload<{}>,
  ): CheckupRecord {
    return {
      id: record.id,
      dogId: record.dogId,
      checkupType: record.checkupType,
      checkupDate: record.checkupDate,
      findings: record.findings,
      labValues: record.labValues,
      labItems: (record as { labItems?: unknown }).labItems ?? null,
      recommendations: record.recommendations,
      followUpDate: (record as { followUpDate?: Date | null }).followUpDate ?? null,
      notes: record.notes,
      hospitalName: (record as { hospitalName?: string | null }).hospitalName ?? null,
      veterinarian: record.veterinarian,
      attachments: record.attachments,
      attachmentItems: (record as { attachmentItems?: unknown }).attachmentItems ?? null,
      entrySource: (record as { entrySource?: string }).entrySource || 'OWNER',
      specialMeta: (record as { specialMeta?: unknown }).specialMeta ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}

@Injectable()
export class PrismaMedicalRecordRepository implements MedicalRecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<MedicalRecord | null> {
    const record = await this.prisma.medicalRecord.findUnique({
      where: { id },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findByDogId(dogId: string): Promise<MedicalRecord[]> {
    const records = await this.prisma.medicalRecord.findMany({
      where: { dogId },
      orderBy: { visitDate: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async findByStatus(dogId: string, status: string): Promise<MedicalRecord[]> {
    const records = await this.prisma.medicalRecord.findMany({
      where: {
        dogId,
        status: status as any,
      },
      orderBy: { visitDate: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async create(
    data: Omit<MedicalRecord, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<MedicalRecord> {
    const record = await this.prisma.medicalRecord.create({
      data: {
        dogId: data.dogId,
        visitDate: data.visitDate,
        chiefComplaint: data.chiefComplaint,
        diagnosis: data.diagnosis,
        labValues: data.labValues,
        labItems:
          data.labItems === undefined
            ? undefined
            : data.labItems === null
              ? Prisma.JsonNull
              : (data.labItems as Prisma.InputJsonValue),
        treatment: data.treatment,
        exams: data.exams,
        vitals: data.vitals,
        medications: data.medications,
        medicationItems:
          data.medicationItems === undefined
            ? undefined
            : data.medicationItems === null
              ? Prisma.JsonNull
              : (data.medicationItems as Prisma.InputJsonValue),
        status: data.status,
        followUpDate: data.followUpDate,
        hospitalName: data.hospitalName ?? null,
        veterinarian: data.veterinarian,
        notes: data.notes,
        parentRecordId: data.parentRecordId ?? null,
        attachments: data.attachments || [],
        attachmentItems:
          data.attachmentItems === undefined
            ? undefined
            : data.attachmentItems === null
              ? Prisma.JsonNull
              : (data.attachmentItems as Prisma.InputJsonValue),
        entrySource: data.entrySource || 'OWNER',
      },
    });
    return this.mapToDomain(record);
  }

  async update(
    id: string,
    data: Partial<
      Omit<MedicalRecord, 'id' | 'dogId' | 'createdAt' | 'updatedAt'>
    >,
  ): Promise<MedicalRecord> {
    const record = await this.prisma.medicalRecord.update({
      where: { id },
      data: {
        visitDate: data.visitDate,
        chiefComplaint: data.chiefComplaint,
        diagnosis: data.diagnosis,
        labValues: data.labValues,
        labItems:
          data.labItems === undefined
            ? undefined
            : data.labItems === null
              ? Prisma.JsonNull
              : (data.labItems as Prisma.InputJsonValue),
        treatment: data.treatment,
        exams: data.exams,
        vitals: data.vitals,
        medications: data.medications,
        medicationItems:
          data.medicationItems === undefined
            ? undefined
            : data.medicationItems === null
              ? Prisma.JsonNull
              : (data.medicationItems as Prisma.InputJsonValue),
        status: data.status,
        followUpDate: data.followUpDate,
        hospitalName: data.hospitalName,
        veterinarian: data.veterinarian,
        notes: data.notes,
        parentRecordId: data.parentRecordId,
        attachments: data.attachments,
        attachmentItems:
          data.attachmentItems === undefined
            ? undefined
            : data.attachmentItems === null
              ? Prisma.JsonNull
              : (data.attachmentItems as Prisma.InputJsonValue),
        entrySource: data.entrySource,
      },
    });
    return this.mapToDomain(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.medicalRecord.delete({
      where: { id },
    });
  }

  private mapToDomain(
    record: Prisma.MedicalRecordGetPayload<{}>,
  ): MedicalRecord {
    return {
      id: record.id,
      dogId: record.dogId,
      visitDate: record.visitDate,
      chiefComplaint: record.chiefComplaint,
      diagnosis: record.diagnosis,
      labValues: record.labValues,
      labItems: (record as { labItems?: unknown }).labItems ?? null,
      status: record.status as any,
      treatment: record.treatment,
      exams: record.exams,
      vitals: record.vitals,
      medications: record.medications,
      medicationItems: (record as { medicationItems?: unknown }).medicationItems ?? null,
      followUpDate: record.followUpDate,
      hospitalName: (record as { hospitalName?: string | null }).hospitalName ?? null,
      veterinarian: record.veterinarian,
      notes: record.notes,
      parentRecordId: (record as { parentRecordId?: string | null }).parentRecordId ?? null,
      attachments: record.attachments || [],
      attachmentItems: (record as { attachmentItems?: unknown }).attachmentItems ?? null,
      entrySource: (record as { entrySource?: string }).entrySource || 'OWNER',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}

@Injectable()
export class PrismaAllergyRecordRepository implements AllergyRecordRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<AllergyRecord | null> {
    const record = await this.prisma.allergyRecord.findUnique({
      where: { id },
    });
    return record ? this.mapToDomain(record) : null;
  }

  async findByDogId(dogId: string): Promise<AllergyRecord[]> {
    const records = await this.prisma.allergyRecord.findMany({
      where: { dogId },
      orderBy: { createdAt: 'desc' },
    });
    return records.map((r) => this.mapToDomain(r));
  }

  async create(
    data: Omit<AllergyRecord, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<AllergyRecord> {
    const record = await this.prisma.allergyRecord.create({
      data: {
        dogId: data.dogId,
        allergen: data.allergen,
        notes: data.notes,
        certainty: data.certainty,
        source: data.source,
        attachments: data.attachments,
      },
    });
    return this.mapToDomain(record);
  }

  async update(
    id: string,
    data: Partial<
      Omit<AllergyRecord, 'id' | 'dogId' | 'createdAt' | 'updatedAt'>
    >,
  ): Promise<AllergyRecord> {
    const record = await this.prisma.allergyRecord.update({
      where: { id },
      data: {
        allergen: data.allergen,
        notes: data.notes,
        certainty: data.certainty,
        source: data.source,
        attachments: data.attachments,
      },
    });
    return this.mapToDomain(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.allergyRecord.delete({
      where: { id },
    });
  }

  private mapToDomain(
    record: Prisma.AllergyRecordGetPayload<{}>,
  ): AllergyRecord {
    return {
      id: record.id,
      dogId: record.dogId,
      allergen: record.allergen,
      notes: record.notes,
      certainty: record.certainty,
      source: record.source,
      attachments: record.attachments || [],
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }
}
