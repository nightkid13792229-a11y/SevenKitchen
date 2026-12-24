-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "IngredientProposalAction" AS ENUM ('CREATE', 'UPDATE');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "IngredientProposalStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'DISCARDED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "IngredientProposalSource" AS ENUM ('EXTERNAL_AGENT', 'WEB_ADMIN', 'HEALTH_AUDIT');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ingredient_proposal" (
    "id" TEXT NOT NULL,
    "action" "IngredientProposalAction" NOT NULL,
    "ingredient_type" "IngredientType" NOT NULL,
    "target_ingredient_id" TEXT,
    "title" VARCHAR(200) NOT NULL,
    "status" "IngredientProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "source" "IngredientProposalSource" NOT NULL DEFAULT 'WEB_ADMIN',
    "batch_key" VARCHAR(100),
    "batch_title" VARCHAR(200),
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "rationale" TEXT,
    "evidence" JSONB,
    "base_snapshot" JSONB,
    "base_updated_at" TIMESTAMP(3),
    "review_note" TEXT,
    "result_ingredient_id" TEXT,
    "result_summary" JSONB,
    "created_by" TEXT NOT NULL,
    "submitted_by" TEXT,
    "submitted_at" TIMESTAMP(3),
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingredient_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingredient_proposal_status_created_at_idx" ON "ingredient_proposal"("status", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingredient_proposal_ingredient_type_status_idx" ON "ingredient_proposal"("ingredient_type", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingredient_proposal_target_ingredient_id_status_idx" ON "ingredient_proposal"("target_ingredient_id", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingredient_proposal_batch_key_status_idx" ON "ingredient_proposal"("batch_key", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ingredient_proposal_created_by_status_idx" ON "ingredient_proposal"("created_by", "status");
