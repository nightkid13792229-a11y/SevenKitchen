-- Add created_at and (is_internal, created_at) indexes on notification_delivery_log
-- for 90-day retention cleanup and non-internal range queries.
CREATE INDEX IF NOT EXISTS "notification_delivery_log_created_at_idx" ON "notification_delivery_log"("created_at");
CREATE INDEX IF NOT EXISTS "notification_delivery_log_is_internal_created_at_idx" ON "notification_delivery_log"("is_internal", "created_at");
