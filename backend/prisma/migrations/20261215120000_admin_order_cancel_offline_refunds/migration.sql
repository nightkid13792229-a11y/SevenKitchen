-- AlterTable
ALTER TABLE "custom_recipe_order" ADD COLUMN "payer_account" VARCHAR(30);

-- AlterTable
ALTER TABLE "supplement_order" ADD COLUMN "payer_account" VARCHAR(30);

-- CreateTable
CREATE TABLE "custom_recipe_offline_refund" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "refunded_at" DATE NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "payer_account" VARCHAR(30),
    "note" VARCHAR(200),
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMP(3),
    "void_reason" VARCHAR(200),

    CONSTRAINT "custom_recipe_offline_refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplement_offline_refund" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "refunded_at" DATE NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "payer_account" VARCHAR(30),
    "note" VARCHAR(200),
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMP(3),
    "void_reason" VARCHAR(200),

    CONSTRAINT "supplement_offline_refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "custom_recipe_offline_refund_order_id_idx" ON "custom_recipe_offline_refund"("order_id");

-- CreateIndex
CREATE INDEX "custom_recipe_offline_refund_refunded_at_idx" ON "custom_recipe_offline_refund"("refunded_at");

-- CreateIndex
CREATE INDEX "supplement_offline_refund_order_id_idx" ON "supplement_offline_refund"("order_id");

-- CreateIndex
CREATE INDEX "supplement_offline_refund_refunded_at_idx" ON "supplement_offline_refund"("refunded_at");

-- AddForeignKey
ALTER TABLE "custom_recipe_offline_refund" ADD CONSTRAINT "custom_recipe_offline_refund_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "custom_recipe_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplement_offline_refund" ADD CONSTRAINT "supplement_offline_refund_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "supplement_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
