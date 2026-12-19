-- 为报销单增加「称重退差/售后退款金额」字段（2026-12-20）
ALTER TABLE "reimbursement"
  ADD COLUMN IF NOT EXISTS "weight_refund_amount" DECIMAL(10, 2);
