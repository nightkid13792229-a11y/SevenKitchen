-- AlterEnum
ALTER TYPE "SupplementOrderEventType" ADD VALUE IF NOT EXISTS 'ITEMS_ADJUSTED';

-- AlterTable: supplement_order (manual supplement adjustment & post-shipment price-diff refund)
ALTER TABLE "supplement_order"
  ADD COLUMN IF NOT EXISTS "adjustment_note" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "adjusted_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "adjusted_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "adjusted_amount_total" DECIMAL(10, 2),
  ADD COLUMN IF NOT EXISTS "price_diff_refund_amount" DECIMAL(10, 2),
  ADD COLUMN IF NOT EXISTS "price_diff_subsidy_amount" DECIMAL(10, 2),
  ADD COLUMN IF NOT EXISTS "price_diff_refund_status" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "price_diff_refund_out_no" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "price_diff_refund_id" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "price_diff_refunded_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "price_diff_refund_error" VARCHAR(500);

CREATE UNIQUE INDEX IF NOT EXISTS "supplement_order_price_diff_refund_out_no_key"
  ON "supplement_order"("price_diff_refund_out_no");

-- AlterTable: supplement_order_item (original snapshot & adjustment timestamp)
ALTER TABLE "supplement_order_item"
  ADD COLUMN IF NOT EXISTS "original_item_snapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "adjusted_at" TIMESTAMP(3);
