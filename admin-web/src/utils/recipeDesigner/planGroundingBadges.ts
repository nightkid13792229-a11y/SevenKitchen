export type ValueSourceGrade =
  | "SOURCE_EXACT"
  | "SOURCE_DERIVED"
  | "CLINICAL_JUDGMENT"
  | "USER_SPECIFIED";

export type AcademicUrlStatus =
  | "FULL_TEXT"
  | "ABSTRACT_ONLY"
  | "SEARCH_ONLY"
  | "FAILED";

export type QuoteVerificationStatus =
  | "VERIFIED"
  | "UNVERIFIED"
  | "IMAGE_PAGE_SKIPPED"
  | "NOT_APPLICABLE";

export interface PlanItemGroundingFlag {
  section: "constraint" | "nonNutrient";
  key: string;
  label: string;
  valueSourceGrade?: ValueSourceGrade;
  academicReadStatus?: AcademicUrlStatus;
  quoteStatus: QuoteVerificationStatus;
}

export interface PlanAdvisoryNote {
  severity: "WARN" | "INFO";
  targetKey?: string;
  message: string;
}

export interface PlanAdvisoryReview {
  status: "PASSED" | "HAS_NOTES" | "SKIPPED";
  reviewedAt: string;
  latencyMs: number;
  notes: PlanAdvisoryNote[];
}

export interface PlanCitationAuditBase {
  citedCount: number;
  verified: string[];
  unverified: string[];
  checkedAt?: string;
  itemFlags?: PlanItemGroundingFlag[];
  advisoryReview?: PlanAdvisoryReview;
}

export interface PlanCitationAudit extends PlanCitationAuditBase {
  pendingRevisionAudit?: PlanCitationAuditBase;
}

export interface GroundingBadgeSpec {
  label: string;
  tagType: "success" | "primary" | "warning" | "info" | "danger";
}

export function valueSourceGradeBadge(
  grade?: ValueSourceGrade | string | null,
): GroundingBadgeSpec | null {
  switch (grade) {
    case "SOURCE_EXACT":
      return { label: "文献原值", tagType: "success" };
    case "SOURCE_DERIVED":
      return { label: "文献换算", tagType: "primary" };
    case "CLINICAL_JUDGMENT":
      return { label: "临床建议值·待确认", tagType: "warning" };
    case "USER_SPECIFIED":
      return { label: "人工指定", tagType: "info" };
    default:
      return null;
  }
}

export function academicReadStatusBadge(
  status?: AcademicUrlStatus | string | null,
  sourceType?: string | null,
): GroundingBadgeSpec | null {
  if (sourceType && sourceType !== "ACADEMIC_WEB") {
    return null;
  }
  switch (status) {
    case "FULL_TEXT":
      return { label: "已读全文", tagType: "success" };
    case "ABSTRACT_ONLY":
      return { label: "仅读摘要", tagType: "warning" };
    case "SEARCH_ONLY":
      return { label: "仅搜索预览", tagType: "warning" };
    case "FAILED":
      return { label: "读取失败", tagType: "danger" };
    default:
      return null;
  }
}

export function quoteStatusBadge(
  quoteStatus?: QuoteVerificationStatus | string | null,
): GroundingBadgeSpec | null {
  if (quoteStatus === "UNVERIFIED") {
    return { label: "摘录待核对", tagType: "warning" };
  }
  return null;
}

export function findItemGroundingFlag(
  audit: PlanCitationAudit | null | undefined,
  section: "constraint" | "nonNutrient",
  key: string,
): PlanItemGroundingFlag | null {
  if (!audit?.itemFlags || !Array.isArray(audit.itemFlags)) return null;
  const normalizedKey = String(key ?? "").trim();
  if (!normalizedKey) return null;
  return (
    audit.itemFlags.find(
      (flag) => flag.section === section && flag.key === normalizedKey,
    ) ?? null
  );
}

export function getAdvisoryReviewNotes(
  audit: PlanCitationAudit | null | undefined,
): PlanAdvisoryNote[] {
  const notes = audit?.advisoryReview?.notes;
  if (!Array.isArray(notes)) return [];
  return notes.filter(
    (note) =>
      Boolean(note) &&
      typeof note.message === "string" &&
      note.message.trim().length > 0,
  );
}
