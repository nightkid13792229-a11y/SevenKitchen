-- AlterTable: track refunded order item IDs and per-aftersale-cycle idempotency key on order_refund_record
ALTER TABLE "order_refund_record"
  ADD COLUMN IF NOT EXISTS "order_item_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "aftersale_cycle_key" VARCHAR(120);

CREATE INDEX IF NOT EXISTS "order_refund_record_order_id_aftersale_cycle_key_idx"
  ON "order_refund_record"("order_id", "aftersale_cycle_key");
