-- Audit I6: Widen sync_cursor to TEXT to avoid JSON cursor truncation
ALTER TABLE "customer_service_config"
  ALTER COLUMN "sync_cursor" TYPE TEXT;
