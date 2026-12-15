-- AlterTable
ALTER TABLE "order" ADD COLUMN     "is_self_use" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "custom_recipe_order" ADD COLUMN     "is_self_use" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "order_is_self_use_idx" ON "order"("is_self_use");

-- CreateIndex
CREATE INDEX "custom_recipe_order_is_self_use_idx" ON "custom_recipe_order"("is_self_use");

