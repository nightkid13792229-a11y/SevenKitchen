-- Unified Customer Telemetry, Notification Observability, Daily Rollup & AI Diagnosis Ledger

CREATE TABLE IF NOT EXISTS "customer_telemetry_event" (
  "id" TEXT NOT NULL,
  "session_id" VARCHAR(80) NOT NULL,
  "visitor_id" VARCHAR(80),
  "customer_id" VARCHAR(64),
  "event_type" VARCHAR(40) NOT NULL,
  "event_name" VARCHAR(80) NOT NULL,
  "funnel_key" VARCHAR(40),
  "step_key" VARCHAR(60),
  "page_path" VARCHAR(180),
  "prev_page_path" VARCHAR(180),
  "entry_channel" VARCHAR(40),
  "env_version" VARCHAR(20) NOT NULL DEFAULT 'release',
  "app_version" VARCHAR(40),
  "duration_ms" INTEGER,
  "is_internal" BOOLEAN NOT NULL DEFAULT false,
  "recipe_id" VARCHAR(64),
  "dog_id" VARCHAR(64),
  "order_id" VARCHAR(64),
  "properties" JSONB,
  "client_time" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_telemetry_event_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "customer_telemetry_event_env_version_is_internal_created_at_idx"
  ON "customer_telemetry_event"("env_version", "is_internal", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_session_id_created_at_idx"
  ON "customer_telemetry_event"("session_id", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_visitor_id_created_at_idx"
  ON "customer_telemetry_event"("visitor_id", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_customer_id_created_at_idx"
  ON "customer_telemetry_event"("customer_id", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_event_type_created_at_idx"
  ON "customer_telemetry_event"("event_type", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_event_name_created_at_idx"
  ON "customer_telemetry_event"("event_name", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_funnel_key_created_at_idx"
  ON "customer_telemetry_event"("funnel_key", "created_at");
CREATE INDEX IF NOT EXISTS "customer_telemetry_event_page_path_created_at_idx"
  ON "customer_telemetry_event"("page_path", "created_at");

CREATE TABLE IF NOT EXISTS "notification_delivery_log" (
  "id" TEXT NOT NULL,
  "customer_id" VARCHAR(64),
  "openid" VARCHAR(80),
  "channel" VARCHAR(20) NOT NULL,
  "scene" VARCHAR(60) NOT NULL,
  "template_id" VARCHAR(120),
  "target_page" VARCHAR(200),
  "biz_type" VARCHAR(40),
  "biz_id" VARCHAR(64),
  "status" VARCHAR(30) NOT NULL,
  "error_code" VARCHAR(32),
  "error_message" VARCHAR(300),
  "is_internal" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_delivery_log_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "notification_delivery_log_channel_status_created_at_idx"
  ON "notification_delivery_log"("channel", "status", "created_at");
CREATE INDEX IF NOT EXISTS "notification_delivery_log_scene_created_at_idx"
  ON "notification_delivery_log"("scene", "created_at");
CREATE INDEX IF NOT EXISTS "notification_delivery_log_customer_id_created_at_idx"
  ON "notification_delivery_log"("customer_id", "created_at");

CREATE TABLE IF NOT EXISTS "customer_analytics_daily_snapshot" (
  "id" TEXT NOT NULL,
  "date_key" VARCHAR(10) NOT NULL,
  "env_version" VARCHAR(20) NOT NULL DEFAULT 'release',
  "summary" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_analytics_daily_snapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "customer_analytics_daily_snapshot_date_key_env_version_key"
  ON "customer_analytics_daily_snapshot"("date_key", "env_version");
CREATE INDEX IF NOT EXISTS "customer_analytics_daily_snapshot_env_version_date_key_idx"
  ON "customer_analytics_daily_snapshot"("env_version", "date_key");

CREATE TABLE IF NOT EXISTS "analytics_diagnosis_report" (
  "id" TEXT NOT NULL,
  "period_start" TIMESTAMP(3) NOT NULL,
  "period_end" TIMESTAMP(3) NOT NULL,
  "env_version" VARCHAR(20) NOT NULL DEFAULT 'release',
  "title" VARCHAR(200) NOT NULL,
  "executive_summary" TEXT NOT NULL,
  "report_markdown" TEXT NOT NULL,
  "metrics_snapshot" JSONB,
  "previous_ship_reviews" JSONB,
  "source" VARCHAR(30) NOT NULL DEFAULT 'EXTERNAL_AGENT',
  "created_by" VARCHAR(64),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_diagnosis_report_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "analytics_diagnosis_report_env_version_created_at_idx"
  ON "analytics_diagnosis_report"("env_version", "created_at");

CREATE TABLE IF NOT EXISTS "analytics_optimization_item" (
  "id" TEXT NOT NULL,
  "report_id" TEXT,
  "dedupe_key" VARCHAR(120),
  "funnel_key" VARCHAR(40) NOT NULL,
  "priority" VARCHAR(10) NOT NULL DEFAULT 'P1',
  "category" VARCHAR(30) NOT NULL DEFAULT 'EXPERIENCE',
  "title" VARCHAR(200) NOT NULL,
  "problem_summary" TEXT NOT NULL,
  "evidence" JSONB,
  "proposed_action" TEXT NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
  "decision_note" TEXT,
  "shipped_at" TIMESTAMP(3),
  "shipped_app_version" VARCHAR(40),
  "baseline_metrics" JSONB,
  "verified_outcome" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_optimization_item_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "analytics_optimization_item_report_id_fkey"
    FOREIGN KEY ("report_id") REFERENCES "analytics_diagnosis_report"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "analytics_optimization_item_status_priority_created_at_idx"
  ON "analytics_optimization_item"("status", "priority", "created_at");
CREATE INDEX IF NOT EXISTS "analytics_optimization_item_funnel_key_status_idx"
  ON "analytics_optimization_item"("funnel_key", "status");
CREATE INDEX IF NOT EXISTS "analytics_optimization_item_dedupe_key_idx"
  ON "analytics_optimization_item"("dedupe_key");
