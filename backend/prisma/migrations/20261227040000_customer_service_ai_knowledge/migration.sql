-- Phase 3: Customer Service AI Knowledge & Tone Learning Library
CREATE TABLE IF NOT EXISTS "customer_service_ai_knowledge" (
  "id" TEXT NOT NULL,
  "category" VARCHAR(40) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "content" TEXT NOT NULL,
  "source_type" VARCHAR(30) NOT NULL DEFAULT 'AI_LEARNED',
  "source_summary" VARCHAR(300),
  "hit_count" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_service_ai_knowledge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "customer_service_ai_knowledge_category_enabled_idx"
  ON "customer_service_ai_knowledge"("category", "enabled");

CREATE INDEX IF NOT EXISTS "customer_service_ai_knowledge_updated_at_idx"
  ON "customer_service_ai_knowledge"("updated_at");
