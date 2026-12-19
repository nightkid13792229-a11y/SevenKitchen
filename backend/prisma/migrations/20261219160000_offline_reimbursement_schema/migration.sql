-- 线下现买一站式报销：新增独立采购单类型与报销单防重/备注字段
ALTER TYPE "PurchaseListKind" ADD VALUE IF NOT EXISTS 'OFFLINE_REIMBURSEMENT';

ALTER TABLE "reimbursement"
  ADD COLUMN IF NOT EXISTS "receipt_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "notes" VARCHAR(300),
  ADD COLUMN IF NOT EXISTS "client_request_id" VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS "reimbursement_client_request_id_key"
  ON "reimbursement"("client_request_id");
