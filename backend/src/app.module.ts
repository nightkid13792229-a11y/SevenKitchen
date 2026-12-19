import { Module, OnModuleInit, Inject } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { DogsController } from './interfaces/controllers/dogs.controller';
import { RecipesController } from './interfaces/controllers/recipes.controller';
import { HealthController } from './interfaces/controllers/health.controller';
import { OrdersController } from './interfaces/controllers/orders.controller';
import { AddressesController } from './interfaces/controllers/addresses.controller';
import { AuthController } from './interfaces/controllers/auth.controller';
import { AdminController } from './interfaces/controllers/admin.controller';
import { AdminFinanceController } from './interfaces/controllers/admin-finance.controller';
import { ShippingController } from './interfaces/controllers/shipping.controller';
import { UsersController } from './interfaces/controllers/users.controller';
import { StaffKitchenController } from './interfaces/controllers/staff-kitchen.controller';
import { StaffShippingController } from './interfaces/controllers/staff-shipping.controller';
import { HealthRecordsController } from './interfaces/controllers/health-records.controller';
import { HealthNotificationController } from './interfaces/controllers/health-notification.controller';
import { HealthUploadController } from './interfaces/controllers/health-upload.controller';
import { SensitiveMediaController } from './interfaces/controllers/sensitive-media.controller';
import { HealthTimelineController } from './interfaces/controllers/health-timeline.controller';
import { HealthShareController } from './interfaces/controllers/health-share.controller';
import { SharedHealthController } from './interfaces/controllers/shared-health.controller';
import { VaccinePlanController } from './interfaces/controllers/vaccine-plan.controller';
import { DietPreferenceController } from './interfaces/controllers/diet-preference.controller';
import { AllergenVocabularyController } from './interfaces/controllers/allergen-vocabulary.controller';
import { AllergyReportController } from './interfaces/controllers/allergy-report.controller';
import { AllergyTrialController } from './interfaces/controllers/allergy-trial.controller';
import { HealthAnalysisController } from './interfaces/controllers/health-analysis.controller';
import { StaffDogHealthController } from './interfaces/controllers/staff-dog-health.controller';
import {
  GlobalConfigController,
  PublicGlobalConfigController,
} from './interfaces/controllers/global-config.controller';
import { ShippingTemplateController } from './interfaces/controllers/shipping-template.controller';
import { DIYSheetsController } from './interfaces/controllers/diy-sheets.controller';
import { StaffProductionPhotosController } from './interfaces/controllers/staff-production-photos.controller';
import { AftersalePhotosController } from './interfaces/controllers/aftersale-photos.controller';
import { FavoritesController } from './interfaces/controllers/favorites.controller';
import { StaffWorkbenchController } from './interfaces/controllers/staff-workbench.controller';
import { StaffPurchasingController } from './interfaces/controllers/staff-purchasing.controller';
import { StaffInventoryController } from './interfaces/controllers/staff-inventory.controller';
import { AdminPurchasingController } from './interfaces/controllers/admin-purchasing.controller';
import { StaffProductionController } from './interfaces/controllers/staff-production.controller';
import { CustomRecipeController, PublicCustomRecipeConfigController } from './interfaces/controllers/custom-recipe/custom-recipe.controller';
import { AdminCustomRecipeController } from './interfaces/controllers/custom-recipe/admin-custom-recipe.controller';
import { OrderDesignSubmitController } from './interfaces/controllers/custom-recipe/order-design-submit.controller';
import { AdminGuestCustomerController } from './interfaces/controllers/custom-recipe/admin-guest-customer.controller';
import { PlatformOptionsController } from './interfaces/controllers/platform-options.controller';
import { CustomerMessageController } from './interfaces/controllers/customer-message.controller';
import { CustomerMessageService } from './application/message/customer-message.service';
import { AdminPlatformOptionsController } from './interfaces/controllers/admin-platform-options.controller';
import { PlatformOptionsService } from './application/platform-options/platform-options.service';
import { RecipeTaxonomyService } from './application/recipe-taxonomy/recipe-taxonomy.service';
import { RecipeNamingService } from './application/recipe-designer/recipe-naming.service';
import { AdminRecipeTaxonomyController } from './interfaces/controllers/admin-recipe-taxonomy.controller';
import { AdminRecipeSeriesCoverController } from './interfaces/controllers/admin-recipe-series-cover.controller';
import { CustomRecipeViewService } from './application/custom-recipe/custom-recipe-view.service';
import { OrderDesignSubmitService } from './application/custom-recipe/order-design-submit.service';
import { CustomRecipeDeliveryService } from './application/custom-recipe/custom-recipe-delivery.service';
import { CustomRecipeAftersaleService } from './application/custom-recipe/custom-recipe-aftersale.service';
import { CustomRecipeRefundService } from './application/custom-recipe/custom-recipe-refund.service';
import { CustomRecipeSchedulerService } from './application/scheduler/custom-recipe-scheduler.service';
import { SharedPhotosController } from './interfaces/controllers/shared-photos.controller';
import { CustomRecipeService } from './application/custom-recipe/custom-recipe.service';
import { CustomRecipeConfigService } from './application/custom-recipe/custom-recipe-config.service';
import { CustomRecipePricingService } from './application/custom-recipe/custom-recipe-pricing.service';
import { GuestCustomerService } from './application/custom-recipe/guest-customer.service';
import { AssistedOrderService } from './application/custom-recipe/assisted-order.service';
import { FinanceFeeRateService } from './application/finance/finance-fee-rate.service';
import { FinanceSummaryService } from './application/finance/finance-summary.service';
import { FinanceIncomeService } from './application/finance/finance-income.service';
import { FinanceExpenseService } from './application/finance/finance-expense.service';
import { FinanceEntriesService } from './application/finance/finance-entries.service';
import { FinanceManualEntryService } from './application/finance/finance-manual-entry.service';
import { ExpenseBillService } from './application/finance/expense-bill.service';
import { ExpenseTemplateService } from './application/finance/expense-template.service';
import { FinanceCategoryService } from './application/finance/finance-category.service';
import { FinanceSchedulerService } from './application/scheduler/finance-scheduler.service';
import { OrderSchedulerService } from './application/scheduler/order-scheduler.service';
import { SupplementSchedulerService } from './application/scheduler/supplement-scheduler.service';
import { VaccineReminderSchedulerService } from './application/scheduler/vaccine-reminder-scheduler.service';
import { FollowUpReminderSchedulerService } from './application/scheduler/followup-reminder-scheduler.service';
import { VaccineReminderService } from './application/health/vaccine-reminder.service';
import { WeightGoalReminderSchedulerService } from './application/scheduler/weight-goal-reminder-scheduler.service';
import { WeightGoalReminderService } from './application/health/weight-goal-reminder.service';
import { FollowUpReminderService } from './application/health/followup-reminder.service';
import { LabelModule } from './label/label.module';
import {
  DogService,
  DOG_REPOSITORY,
  RECIPE_REPOSITORY,
  PRISMA_SERVICE,
} from './application/dog/dog.service';
import { InMemoryDogRepository } from './infrastructure/repositories/in-memory-dog.repository';
import { PrismaDogRepository } from './infrastructure/repositories/prisma-dog.repository';
import { InMemoryRecipeRepository } from './infrastructure/repositories/in-memory-recipe.repository';
import { PrismaRecipeRepository } from './infrastructure/repositories/prisma-recipe.repository';
import { InMemoryOrderRepository } from './infrastructure/repositories/in-memory-order.repository';
import { FileBackedOrderRepository } from './infrastructure/repositories/file-backed-order.repository';
import { PrismaOrderRepository } from './infrastructure/repositories/prisma-order.repository';
import { PrismaService } from './infrastructure/prisma.service';
import { IngredientPreparationHistoryService } from './application/recipe/ingredient-preparation-history.service';
import { RecipeService } from './application/recipe/recipe.service';
import { CoverImageService } from './application/recipe/cover-image.service';
import { AiCoverPreviewService } from './application/recipe-designer/ai-cover-preview.service';
import { RecipeCoverSettingsService } from './application/recipe-designer/recipe-cover-settings.service';
import { RecipeCoverConfigController } from './interfaces/controllers/recipe-cover-config.controller';
import { AiCoverPreviewController } from './interfaces/controllers/ai-cover-preview.controller';
import { DesignRecipeCoverImageService } from './application/recipe-designer/design-recipe-cover-image.service';
import { DesignRecipeCoverController } from './interfaces/controllers/design-recipe-cover.controller';
import { CoverReferenceService } from './application/recipe-designer/cover-reference.service';
import { CoverTrashService } from './application/recipe-designer/cover-trash.service';
import { RecipeCoverConfigService } from './application/recipe-designer/recipe-cover-config.service';
import { RecipeCoverImageService } from './application/recipe-designer/recipe-cover-image.service';
import { RecipeCoverQualityService } from './application/recipe-designer/recipe-cover-quality.service';
import { RecipeCoverVisualBriefService } from './application/recipe-designer/recipe-cover-visual-brief.service';
import { SeriesCoverImageService } from './application/recipe-designer/series-cover-image.service';
import { InMemoryAddressRepository } from './infrastructure/repositories/in-memory-address.repository';
import { PrismaAddressRepository } from './infrastructure/repositories/prisma-address.repository';
import { RECIPE_REPOSITORY_TOKEN } from './interfaces/controllers/recipes.controller';
import {
  OrderService,
  ORDER_REPOSITORY,
} from './application/order/order.service';
import { OrderSummaryService } from './application/order/order-summary.service';
import {
  AddressService,
  ADDRESS_REPOSITORY,
} from './application/address/address.service';
import { DiySheetService } from './application/recipe/diy-sheet.service';
import { DIYSheetStorageService } from './application/diy-sheet/diy-sheet-storage.service';
import { JwtAuthService } from './interfaces/auth/jwt.service';
import { AuthGuard } from './interfaces/auth/auth.guard';
import {
  IngredientService,
  INGREDIENT_REPOSITORY,
} from './application/ingredient/ingredient.service';
import { IngredientPricingService } from './application/ingredient/ingredient-pricing.service';
import { IngredientPriceAnchorService } from './application/ingredient/ingredient-price-anchor.service';
import { OrderProcurementDisclosureService } from './application/order/order-procurement-disclosure.service';
import { OrderOfflineRefundService } from './application/order/order-offline-refund.service';
import { LabelIngredientInfoService } from './application/ingredient/label-ingredient-info.service';
import { PrismaIngredientRepository } from './infrastructure/repositories/prisma-ingredient.repository';
// import { InMemoryIngredientRepository } from './infrastructure/repositories/in-memory-ingredient.repository'; // NOTE: Currently unused
// import { Ingredient } from './domain/ingredient'; // NOTE: Currently unused (seed disabled)
// import { IngredientType, BaseUnit, SupplementCategoryType } from './domain/ingredient/enums'; // NOTE: Currently unused (seed disabled)
// import { randomUUID } from 'crypto'; // NOTE: Currently unused (seed disabled)
import { GlobalConfigService } from './application/config/global-config.service';
import { PricingService } from './domain/pricing/pricing.service';
import { ShippingFeeService } from './domain/shipping/shipping-fee.service';
import { ShippingService } from './application/shipping/shipping.service';
import {
  CANONICAL_SHIPPING_TEMPLATE_ID,
  seedCanonicalShippingTemplate,
} from './application/shipping/shipping-template-seed';
import { ShippingFulfillmentService } from './application/shipping/shipping-fulfillment.service';
import { WechatShippingUploadService } from './application/shipping/wechat-shipping-upload.service';
import { ShippingNotificationService } from './application/shipping/shipping-notification.service';
import { OrderShipmentService } from './application/shipping/order-shipment.service';
import { ShippingAssistantService } from './application/shipping/shipping-assistant.service';
import { InMemoryShippingTemplateRepository } from './infrastructure/repositories/in-memory-shipping-template.repository';
import { PrismaShippingTemplateRepository } from './infrastructure/repositories/prisma-shipping-template.repository';
import { SHIPPING_TEMPLATE_REPOSITORY } from './application/shipping/shipping.service.tokens';
import type { ShippingTemplate } from './domain/shipping/shipping-fee.service';
import {
  ProductionService,
  PRODUCTION_BATCH_REPOSITORY,
} from './application/production/production.service';
import { ProductionCostSettlementService } from './application/production/production-cost-settlement.service';
import { PRODUCTION_COST_SETTLEMENT_SERVICE } from './application/production/production-cost-settlement.tokens';
import { PrismaProductionRepository } from './infrastructure/repositories/prisma-production.repository';
import { KitchenService } from './application/kitchen/kitchen.service';
import {
  InventoryService,
  INVENTORY_REPOSITORY,
} from './application/inventory/inventory.service';
import { PrismaInventoryRepository } from './infrastructure/repositories/prisma-inventory.repository';
import { InventoryHomeService } from './application/inventory/inventory-home.service';
import { PackagingConsumptionService } from './application/inventory/packaging-consumption.service';
import { PrismaOrderStatusHistoryRepository } from './infrastructure/repositories/prisma-order-status-history.repository';
import { ORDER_STATUS_HISTORY_REPOSITORY } from './application/order/order.service.tokens';
import { PrismaDogBreedRepository } from './infrastructure/repositories/prisma-dog-breed.repository';
import { DOG_BREED_REPOSITORY } from './application/dog/dog.service';
import {
  IngredientTagService,
  INGREDIENT_TAG_REPOSITORY,
} from './application/ingredient-tag/ingredient-tag.service';
import { PrismaIngredientTagRepository } from './infrastructure/repositories/prisma-ingredient-tag.repository';
import { TencentCosService } from './infrastructure/services/tencent-cos.service';
import { MiniProgramCodeService } from './application/wechat/mini-program-code.service';
import { ImageOptimizationService } from './infrastructure/services/image-optimization.service';
import { PdfGeneratorService } from './infrastructure/services/pdf-generator.service';
import { WechatModule } from './infrastructure/wechat/wechat.module';
import { WeightRecordService } from './application/weight-record/weight-record.service';
import { PrismaWeightRecordRepository } from './infrastructure/repositories/prisma-weight-record.repository';
import {
  HealthService,
  VACCINE_RECORD_REPOSITORY,
  CHECKUP_RECORD_REPOSITORY,
  MEDICAL_RECORD_REPOSITORY,
  ALLERGY_RECORD_REPOSITORY,
} from './application/health/health.service';
import { HealthTimelineService } from './application/health/health-timeline.service';
import { HealthShareService } from './application/health/health-share.service';
import { VaccinePlanService } from './application/health/vaccine-plan.service';
import { DietPreferenceService } from './application/health/diet-preference.service';
import { AllergenVocabularyService } from './application/health/allergen-vocabulary.service';
import { AllergyReportService } from './application/health/allergy-report.service';
import { AllergyTrialService } from './application/health/allergy-trial.service';
import { HealthAnalysisService } from './application/health/health-analysis.service';
import { StaffDogHealthService } from './application/health/staff-dog-health.service';
import {
  PrismaVaccineRecordRepository,
  PrismaCheckupRecordRepository,
  PrismaMedicalRecordRepository,
  PrismaAllergyRecordRepository,
} from './infrastructure/repositories/prisma-health.repository';
import { PackagingService } from './domain/packaging/packaging.service';
import { PrismaOrderPricingSnapshotRepository } from './infrastructure/repositories/prisma-order-pricing-snapshot.repository';
import type { IOrderPricingSnapshotRepository } from './domain/order-pricing-snapshot/order-pricing-snapshot.repository.interface';
import {
  PurchasingService,
  ReimbursementService,
  ReplenishmentService,
  PURCHASE_LIST_REPOSITORY,
  REIMBURSEMENT_REPOSITORY,
  PURCHASE_RECORD_REPOSITORY,
} from './application/purchasing';
import { TASTING_PACK_AUTO_PROD_PORT } from './application/purchasing/purchasing.service';
import { PrismaPurchaseListRepository } from './infrastructure/repositories/prisma-purchase-list.repository';
import { PrismaReimbursementRepository } from './infrastructure/repositories/prisma-reimbursement.repository';
import { PrismaPurchaseRecordRepository } from './infrastructure/repositories/prisma-purchase-record.repository';
import { StaffProductionService } from './application/production/kitchen.service';
import { NutritionFoodController } from './interfaces/controllers/nutrition-food.controller';
import { NutritionFoodService } from './application/nutrition-food/nutrition-food.service';
import { NutritionGovernanceController } from './interfaces/controllers/nutrition-governance.controller';
import { NutritionGovernanceService } from './application/nutrition-governance/nutrition-governance.service';
import { IngredientCreationController } from './interfaces/controllers/ingredient-creation.controller';
import { SupplementDraftController } from './interfaces/controllers/supplement-draft.controller';
import { IngredientCatalogController } from './interfaces/controllers/ingredient-catalog.controller';
import { SupplementAgentController } from './interfaces/controllers/supplement-agent.controller';
import { SupplementLabelIntakeService } from './application/ingredient-creation/supplement-label-intake.service';
import { SupplementLabelVisionService } from './application/ingredient-creation/supplement-label-vision.service';
import { IngredientCreationAuditService } from './application/ingredient-creation/ingredient-creation-audit.service';
import { IngredientCreationCandidateService } from './application/ingredient-creation/ingredient-creation-candidate.service';
import { IngredientCreationAuthorizeService } from './application/ingredient-creation/ingredient-creation-authorize.service';
import { IngredientCheckRunService } from './application/ingredient-creation/ingredient-check-run.service';
import { IngredientSearchPlanService } from './application/ingredient-creation/ingredient-search-plan.service';
import { IngredientSkillService } from './application/ingredient-creation/ingredient-skill.service';
import { IngredientCreationCheckService } from './application/ingredient-creation/ingredient-creation-check.service';
import { IngredientCreationCommitService } from './application/ingredient-creation/ingredient-creation-commit.service';
import { FoodDirectCreationService } from './application/ingredient-creation/food-direct-creation.service';
import { SupplementIngredientService } from './application/ingredient-creation/supplement-ingredient.service';
import { SupplementDraftService } from './application/ingredient-creation/supplement-draft.service';
import { SupplementDraftAiService } from './application/ingredient-creation/supplement-draft-ai.service';
import { SupplementDraftReviewService } from './application/ingredient-creation/supplement-draft-review.service';
import { SupplementFinalizeService } from './application/ingredient-creation/supplement-finalize.service';
import { SupplementVerificationService } from './application/ingredient-creation/supplement-verification.service';
import { SupplementLinkPreviewService } from './application/ingredient-creation/supplement-link-preview.service';
import { FeedAdditiveCatalogService } from './domain/ingredient/feed-additive-catalog.service';
import { FeedMaterialCatalogService } from './domain/ingredient/feed-material-catalog.service';
import { IngredientCreationIntakeService } from './application/ingredient-creation/ingredient-creation-intake.service';
import { IngredientNameClassifierService } from './application/ingredient-creation/ingredient-name-classifier.service';
import { IngredientDraftAgentService } from './application/ingredient-creation/ingredient-draft-agent.service';
import { IngredientCreationToolsService } from './application/ingredient-creation/ingredient-creation-tools.service';
import { IngredientCreationMergeService } from './application/ingredient-creation/ingredient-creation-merge.service';
import { IngredientCreationOnlineService } from './application/ingredient-creation/ingredient-creation-online.service';
import { SearchGovernanceController } from './interfaces/controllers/search-governance.controller';
import { SearchGovernanceService } from './application/search-governance/search-governance.service';
import { AgentPromptConfigService } from './application/nutrition-governance/agent-prompt-config.service';
import { AgentProviderConfigService } from './application/nutrition-governance/agent-provider-config.service';
import { TrustedNutritionWebSearchService } from './application/nutrition-governance/trusted-nutrition-web-search.service';
import {
  DisabledLabelRecognitionProvider,
  LABEL_RECOGNITION_PROVIDER,
} from './application/nutrition-governance/label-recognition.provider';
import {
  createNutritionCandidateReviewProvider,
  NUTRITION_CANDIDATE_REVIEW_PROVIDER,
} from './application/nutrition-governance/nutrition-candidate-review.provider';
import { RecommendedProductController } from './interfaces/controllers/recommended-product.controller';
import { ProcurementSkuController } from './interfaces/controllers/procurement-sku.controller';
import { AdminProcurementSkuListController } from './interfaces/controllers/admin-procurement-sku-list.controller';
import { RecommendedProductService } from './application/ingredient/recommended-product.service';
import { ReviewsController } from './interfaces/controllers/reviews.controller';
import { FeedbackController } from './interfaces/controllers/feedback.controller';
import { DogProfileAnalyticsService } from './application/analytics/dog-profile-analytics.service';
import { ProductFunnelAnalyticsService } from './application/analytics/product-funnel-analytics.service';
import { DogProfileAnalyticsController } from './interfaces/controllers/dog-profile-analytics.controller';
import { ProductFunnelAnalyticsController } from './interfaces/controllers/product-funnel-analytics.controller';
import { AdminDogProfileAnalyticsController } from './interfaces/controllers/admin-dog-profile-analytics.controller';
import { WeightGoalPlanService } from './application/weight-goal-plan/weight-goal-plan.service';
import { WeightGoalPlanController } from './interfaces/controllers/weight-goal-plan.controller';
import { AdminWeightGoalPlanController } from './interfaces/controllers/admin-weight-goal-plan.controller';
import { ProcurementSkuService } from './application/ingredient/procurement-sku.service';
import { IngredientCostHistoryService } from './application/ingredient/ingredient-cost-history.service';
import {
  ProcurementSkuDraftService,
  PROCUREMENT_SKU_DRAFT_MODEL,
} from './application/purchasing/procurement-sku-draft.service';
import {
  WAYBILL_RECEIPT_MODEL,
  WaybillReceiptService,
} from './application/shipping/waybill-receipt.service';
import { WaybillReceiptGuardService } from './application/shipping/waybill-receipt-guard.service';
import {
  PurchaseOrderImportService,
  PURCHASE_ORDER_IMPORT_MODEL,
} from './application/purchasing/purchase-order-import.service';
import {
  ReimbursementReviewService,
  REIMBURSEMENT_REVIEW_MODEL,
} from './application/purchasing/reimbursement-review.service';
import { ProcurementSkuDraftQuotaService } from './application/purchasing/procurement-sku-draft-quota.service';
import { callDeepSeekJson } from './application/recipe-designer/deepseek-chat';
import { AdminSupplementShopController } from './interfaces/controllers/admin-supplement-shop.controller';
import { AdminSupplementEquivalenceController } from './interfaces/controllers/admin-supplement-equivalence.controller';
import { TastingPackConfigService } from './application/tasting-pack/tasting-pack-config.service';
import { TastingPackPricingService } from './application/tasting-pack/tasting-pack-pricing.service';
import { TastingPackService, TASTING_PACK_SHIPPING_ESTIMATOR } from './application/tasting-pack/tasting-pack.service';
import { TastingPackStockService } from './application/tasting-pack/tasting-pack-stock.service';
import { TastingPackProductionService, TASTING_PACK_PURCHASING_PORT } from './application/tasting-pack/tasting-pack-production.service';
import { TastingRecipeBagStockService } from './application/tasting-pack/tasting-recipe-bag-stock.service';
import { TastingPackAutoProductionService } from './application/tasting-pack/tasting-pack-auto-production.service';
import {
  AdminTastingPackController,
  PublicTastingPackController,
} from './interfaces/controllers/tasting-pack.controller';
import { SupplementCatalogService } from './application/supplement-shop/supplement-catalog.service';
import { SupplementShopConfigService } from './application/supplement-shop/supplement-shop-config.service';
import { SupplementDosageService } from './application/supplement-shop/supplement-dosage.service';
import { SupplementEquivalenceService } from './application/supplement-shop/supplement-equivalence.service';
import { SupplementPlanService } from './application/supplement-shop/supplement-plan.service';
import { SupplementEquivalenceRecommendService } from './application/supplement-shop/supplement-equivalence-recommend.service';
import { SupplementPricingService } from './application/supplement-shop/supplement-pricing.service';
import { BusinessCalendarService } from './application/supplement-shop/business-calendar.service';
import { SupplementSchedulingService } from './application/supplement-shop/supplement-scheduling.service';
import { SupplementInventoryService } from './application/supplement-shop/supplement-inventory.service';
import { SupplementSnapshotService } from './application/supplement-shop/supplement-snapshot.service';
import { SupplementAftersaleService } from './application/supplement-shop/supplement-aftersale.service';
import { SupplementPackagingService } from './application/supplement-shop/supplement-packaging.service';
import { SupplementNotificationService } from './application/supplement-shop/supplement-notification.service';
import { OrderCenterService } from './application/order-center/order-center.service';
import { SupplementDashboardService } from './application/supplement-shop/supplement-dashboard.service';
import { SupplementOrderService } from './application/supplement-shop/supplement-order.service';
import { SupplementOrderAdjustmentService } from './application/supplement-shop/supplement-order-adjustment.service';
import { SupplementsController } from './interfaces/controllers/supplements.controller';
import { SupplementOrdersController } from './interfaces/controllers/supplement-orders.controller';
import { SupplementAftersalesController } from './interfaces/controllers/supplement-aftersales.controller';
import { OrderCenterController } from './interfaces/controllers/order-center.controller';
import {
  AdminShippingAssistantController,
  ShippingAssistantWecomController,
} from './interfaces/controllers/shipping-assistant.controller';
import { SupplementDashboardController } from './interfaces/controllers/supplement-dashboard.controller';
import { IngredientSuggestionsController } from './interfaces/controllers/ingredient-suggestions.controller';
import { NutritionCalculationController } from './interfaces/controllers/nutrition-calculation.controller';
import { IngredientBatchReplaceController } from './interfaces/controllers/ingredient-batch-replace.controller';
import { IngredientBatchReplaceService } from './application/ingredient/ingredient-batch-replace.service';
import { NutritionStandardController } from './interfaces/controllers/nutrition-standard.controller';
import { RecipeDesignerController } from './interfaces/controllers/recipe-designer.controller';
import { RecipeAgentController } from './interfaces/controllers/recipe-agent.controller';
import { FediafTargetSelectorService } from './application/nutrition-calculation/fediaf-target-selector.service';
import { IngredientReadinessService } from './application/nutrition-calculation/ingredient-readiness.service';
import { NutrientMappingAuditService } from './application/nutrition-calculation/nutrient-mapping-audit.service';
import { NutritionUnitNormalizerService } from './application/nutrition-calculation/nutrition-unit-normalizer.service';
import { NutritionStandardService } from './application/nutrition-standard/nutrition-standard.service';
import { IngredientCreationDraftService } from './application/ingredient-creation/ingredient-creation-draft.service';
import { RecipeDesignerService } from './application/recipe-designer/recipe-designer.service';
import { RecipeAgentService } from './application/recipe-designer/agent/recipe-agent.service';
import { AcademicWebSearchService } from './application/recipe-designer/agent/academic-web-search.service';
import { PlanAdvisoryReviewerService } from './application/recipe-designer/agent/plan-advisory-reviewer.service';
import { RecipeDesignRationaleService } from './application/recipe-designer/recipe-design-rationale.service';
import { RecipeProductionStepsService } from './application/recipe-designer/recipe-production-steps.service';
import { RecipeOrderWrapupService } from './application/recipe-designer/recipe-order-wrapup.service';
import { RecipeCatalogWrapupService } from './application/recipe-designer/recipe-catalog-wrapup.service';
import { SupplementTargetService } from './application/recipe-designer/supplement-target.service';
import { OrderRecipeDesignService } from './application/recipe-designer/order-recipe-design.service';
import { OrderRecipeTemplateService } from './application/recipe-designer/order-recipe-template.service';
import { RecipeCopywritingService } from './application/recipe-designer/recipe-copywriting.service';
import { KnowledgeCatalogService } from './application/knowledge-v3/knowledge-catalog.service';
import { KnowledgeFindService } from './application/knowledge-v3/knowledge-find.service';
import { KnowledgeGatewayService } from './application/knowledge-v3/knowledge-gateway.service';
import { KnowledgeReadService } from './application/knowledge-v3/knowledge-read.service';
import { PageImageService } from './application/knowledge-v3/page-image.service';
import {
  SupplementLabelExtractionService,
  SUPPLEMENT_LABEL_OCR_PROVIDER,
  TencentCloudSupplementLabelOcrProvider,
} from './application/recipe-designer/supplement-label-extraction.service';
import {
  HealthReportExtractionService,
  HEALTH_REPORT_OCR_PROVIDER,
} from './application/health/health-report-extraction.service';
import { HealthExtractionQuotaService } from './application/health/health-extraction-quota.service';
import {
  FEDIAF_TARGET_PROVIDER,
  PrismaFediafTargetProvider,
} from './application/recipe-designer/fediaf-target-provider';
import {
  PlatformConfigController,
  PublicPlatformConfigController,
} from './interfaces/controllers/platform-config.controller';
import { PlatformConfigService } from './application/platform-config/platform-config.service';
import {
  AdminCustomerServiceController,
  CustomerServiceController,
} from './interfaces/controllers/customer-service.controller';
import { StaffCustomerServiceController } from './interfaces/controllers/staff-customer-service.controller';
import { CustomerServiceService } from './application/customer-service/customer-service.service';
import {
  AdminWechatRefundController,
  WechatPayController,
} from './interfaces/controllers/payments/wechat-pay.controller';
import { WechatPaymentService } from './application/payment/wechat-payment.service';
import { loadEnvConfig } from './utils/env-config';

// Load environment variables before module-level Prisma validation runs.
loadEnvConfig();

// Compute if Prisma is enabled based on repo switches
const isPrismaEnabled = (): boolean => {
  // Check explicit 'prisma' settings
  if (
    process.env.ORDER_REPO === 'prisma' ||
    process.env.ADDRESS_REPO === 'prisma' ||
    process.env.DOG_REPO === 'prisma' ||
    process.env.RECIPE_REPO === 'prisma' ||
    process.env.SHIPPING_REPO === 'prisma' ||
    process.env.PRODUCTION_REPO === 'prisma' ||
    process.env.INVENTORY_REPO === 'prisma'
  ) {
    return true;
  }
  // Check defaults: PRODUCTION_REPO and INVENTORY_REPO default to 'prisma' when undefined
  const productionMode = process.env.PRODUCTION_REPO ?? 'prisma';
  const inventoryMode = process.env.INVENTORY_REPO ?? 'prisma';
  return productionMode === 'prisma' || inventoryMode === 'prisma';
};

// Validate DATABASE_URL when Prisma is enabled
const validatePrismaConfig = (): void => {
  if (isPrismaEnabled()) {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl || dbUrl.trim().length === 0) {
      throw new Error(
        'DATABASE_URL is required when Prisma repo mode is enabled. ' +
          'Please set DATABASE_URL environment variable (e.g., DATABASE_URL=postgres://user:pass@host:port/db)',
      );
    }
  }
};

// Call validation at module load time
validatePrismaConfig();

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'dev-secret-key-change-in-production',
      signOptions: {
        expiresIn: (process.env.JWT_EXPIRES_IN || '7d') as any,
      },
    }),
    ScheduleModule.forRoot(),
    WechatModule,
    LabelModule,
  ],
  controllers: [
    DesignRecipeCoverController,
    AiCoverPreviewController,
    RecipeCoverConfigController,
    CustomerMessageController,
    PlatformOptionsController,
    AdminPlatformOptionsController,
    AdminRecipeTaxonomyController,
    AdminRecipeSeriesCoverController,
    DogsController,
    RecipesController,
    HealthController,
    OrdersController,
    AddressesController,
    AuthController,
    /**
     * ⚠️ 路由顺序：StaffDogHealthController 必须排在 AdminController 之前。
     *
     * AdminController 的 `GET api/v1/admin/dogs/:id`（看某只狗的详情）是**通配**的，
     * Express 按注册顺序匹配 —— 谁先注册谁先拿到请求。
     * 而本控制器有 `GET api/v1/admin/dogs/health-updates`（最近改过健康记录的狗，
     * 食谱设计器打开时用它弹"顾客改了健康信息、请营养师复核"的提醒）。
     * 一旦 AdminController 排在前面，health-updates 会被当成一个狗 ID，
     * 详情接口查不到这只"狗"，返回 code 404「Dog not found」——
     * 前端把它当业务错误弹红条，食谱设计器一进去就报 "Dog not found"（2026-10-06 定位）。
     *
     * 同理：以后往 `api/v1/admin/dogs/<字面量>` 加新接口，都要排在这里。
     */
    StaffDogHealthController,
    AdminController,
    AdminFinanceController,
    ShippingController,
    StaffKitchenController,
    StaffShippingController,
    StaffPurchasingController,
    StaffInventoryController,
    AdminPurchasingController,
    UsersController,
    HealthRecordsController,
    HealthNotificationController,
    HealthTimelineController,
    HealthShareController,
    SharedHealthController,
    VaccinePlanController,
    DietPreferenceController,
    AllergenVocabularyController,
    AllergyReportController,
    AllergyTrialController,
    HealthAnalysisController,
    HealthUploadController,
    SensitiveMediaController,
    GlobalConfigController,
    PublicGlobalConfigController,
    ShippingTemplateController,
    DIYSheetsController,
    StaffProductionPhotosController,
    AftersalePhotosController,
    FavoritesController,
    StaffWorkbenchController,
    StaffProductionController,
    CustomRecipeController,
    PublicCustomRecipeConfigController,
    AdminCustomRecipeController,
    OrderDesignSubmitController,
    AdminGuestCustomerController,
    SharedPhotosController,
    NutritionFoodController,
    NutritionGovernanceController,
    IngredientCreationController,
    SupplementDraftController,
    IngredientCatalogController,
    SupplementAgentController,
    SearchGovernanceController,
    RecommendedProductController,
    ReviewsController,
    FeedbackController,
    ProcurementSkuController,
    AdminProcurementSkuListController,
    AdminSupplementShopController,
    AdminSupplementEquivalenceController,
    AdminTastingPackController,
    PublicTastingPackController,
    SupplementsController,
    SupplementOrdersController,
    SupplementAftersalesController,
    OrderCenterController,
    ShippingAssistantWecomController,
    AdminShippingAssistantController,
    SupplementDashboardController,
    IngredientSuggestionsController,
    NutritionCalculationController,
    IngredientBatchReplaceController,
    NutritionStandardController,
    RecipeDesignerController,
    RecipeAgentController,
    PlatformConfigController,
    PublicPlatformConfigController,
    CustomerServiceController,
    AdminCustomerServiceController,
    StaffCustomerServiceController,
    WechatPayController,
    AdminWechatRefundController,
    ...(isPrismaEnabled()
      ? [
          DogProfileAnalyticsController,
          AdminDogProfileAnalyticsController,
          ProductFunnelAnalyticsController,
          WeightGoalPlanController,
          AdminWeightGoalPlanController,
        ]
      : []),
  ],
  providers: [
    CustomerMessageService,
    PlatformOptionsService,
    RecipeTaxonomyService,
    RecipeNamingService,
    CustomRecipeViewService,
    CustomRecipeDeliveryService,
    OrderDesignSubmitService,
    CustomRecipeAftersaleService,
    CustomRecipeRefundService,
    CustomRecipeSchedulerService,
    DogService,
    {
      provide: DOG_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode =
          process.env.DOG_REPO ?? (isPrismaEnabled() ? 'prisma' : 'memory');
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaDogRepository(prismaService);
        }
        return new InMemoryDogRepository();
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: RECIPE_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode = process.env.RECIPE_REPO ?? 'memory';
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaRecipeRepository(prismaService);
        }
        return new InMemoryRecipeRepository();
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: RECIPE_REPOSITORY_TOKEN,
      useExisting: RECIPE_REPOSITORY, // Use same instance as RECIPE_REPOSITORY
    },
    // PrismaService: only provide when Prisma is enabled
    ...(isPrismaEnabled()
      ? [
          {
            provide: PrismaService,
            useFactory: () => {
              console.log({
                prismaEnabled: true,
                hasDatabaseUrl: !!process.env.DATABASE_URL,
              });
              return new PrismaService();
            },
          },
          {
            provide: PRISMA_SERVICE,
            useExisting: PrismaService,
          },
        ]
      : []),
    OrderService,
    OrderSummaryService,
    RecipeService,
    IngredientPreparationHistoryService,
    CoverImageService,
    CoverReferenceService,
    CoverTrashService,
    AiCoverPreviewService,
    RecipeCoverSettingsService,
    DesignRecipeCoverImageService,
    RecipeCoverConfigService,
    RecipeCoverImageService,
    RecipeCoverQualityService,
    RecipeCoverVisualBriefService,
    SeriesCoverImageService,
    AddressService,
    {
      provide: ADDRESS_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode = process.env.ADDRESS_REPO ?? 'memory';
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaAddressRepository(prismaService);
        }
        return new InMemoryAddressRepository();
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    DiySheetService,
    DIYSheetStorageService,
    JwtAuthService,
    AuthGuard,
    IngredientService,
    IngredientPricingService,
    IngredientPriceAnchorService,
    OrderProcurementDisclosureService,
    OrderOfflineRefundService,
    LabelIngredientInfoService,
    {
      provide: INGREDIENT_REPOSITORY,
      useClass: PrismaIngredientRepository,
    },
    IngredientTagService,
    {
      provide: INGREDIENT_TAG_REPOSITORY,
      useClass: PrismaIngredientTagRepository,
    },
    TencentCosService,
    MiniProgramCodeService,
    ImageOptimizationService,
    PdfGeneratorService,
    GlobalConfigService,
    PricingService,
    PackagingService,
    ShippingFeeService,
    ShippingService,
    PrismaShippingTemplateRepository,
    {
      provide: SHIPPING_TEMPLATE_REPOSITORY,
      useExisting: PrismaShippingTemplateRepository,
    },
    {
      provide: ORDER_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode = process.env.ORDER_REPO ?? 'prisma'; // Default to Prisma for database persistence
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaOrderRepository(prismaService);
        }

        if (
          mode === 'file' ||
          (process.env.NODE_ENV === 'development' && mode !== 'memory')
        ) {
          return new FileBackedOrderRepository();
        }

        return new InMemoryOrderRepository();
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Phase 8.10: Production Service
    ProductionService,
    ProductionCostSettlementService,
    {
      provide: PRODUCTION_COST_SETTLEMENT_SERVICE,
      useExisting: ProductionCostSettlementService,
    },
    // Phase 8.12: Kitchen Service
    KitchenService,
    // Phase 8.13: Inventory Service
    InventoryService,
    InventoryHomeService,
    PackagingConsumptionService,
    // Phase 8.14: Shipping Fulfillment Service
    ShippingFulfillmentService,
    WechatShippingUploadService,
    ShippingNotificationService,
    OrderShipmentService,
    ShippingAssistantService,
    {
      provide: PRODUCTION_BATCH_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode = process.env.PRODUCTION_REPO ?? 'prisma'; // Default to Prisma for production
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaProductionRepository(prismaService);
        }
        // For MVP, only Prisma is supported
        throw new Error(
          'Production repository only supports Prisma mode. Set PRODUCTION_REPO=prisma and ensure DATABASE_URL is set.',
        );
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Phase 8.13: Inventory Repository
    {
      provide: INVENTORY_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        const mode = process.env.INVENTORY_REPO ?? 'prisma'; // Default to Prisma
        if (mode === 'prisma') {
          if (!prismaService) {
            throw new Error(
              'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
            );
          }
          return new PrismaInventoryRepository(prismaService);
        }
        throw new Error(
          'Inventory repository only supports Prisma mode. Set INVENTORY_REPO=prisma and ensure DATABASE_URL is set.',
        );
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Phase 8.18: Order Status History Repository
    // Always available when Prisma is enabled (required for audit trail)
    {
      provide: ORDER_STATUS_HISTORY_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaOrderStatusHistoryRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Phase 4.1: Dog Breed Repository
    {
      provide: DOG_BREED_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaDogBreedRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Weight Record Service and Repository
    WeightRecordService,
    {
      provide: 'PrismaWeightRecordRepository',
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaWeightRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: 'PrismaDogRepository',
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        const {
          PrismaDogRepository,
        } = require('./infrastructure/repositories/prisma-dog.repository');
        return new PrismaDogRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Health Records Service and Repositories
    HealthService,
    HealthTimelineService,
    HealthShareService,
    VaccinePlanService,
    VaccineReminderService,
    WeightGoalReminderService,
    FollowUpReminderService,
    DietPreferenceService,
    AllergenVocabularyService,
    AllergyReportService,
    AllergyTrialService,
    HealthAnalysisService,
    StaffDogHealthService,
    {
      provide: VACCINE_RECORD_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaVaccineRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: CHECKUP_RECORD_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaCheckupRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: MEDICAL_RECORD_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaMedicalRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: ALLERGY_RECORD_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaAllergyRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Pricing Snapshot Repository (for order creation security)
    {
      provide: 'IOrderPricingSnapshotRepository',
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled via repo switches.',
          );
        }
        return new PrismaOrderPricingSnapshotRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Order Scheduler Service
    OrderSchedulerService,
    FinanceSchedulerService,
    // Phase 1: Purchasing Management Services
    PurchasingService,
    ReimbursementService,
    ReplenishmentService,
    ExpenseBillService,
    ExpenseTemplateService,
    FinanceFeeRateService,
    FinanceSummaryService,
    FinanceIncomeService,
    FinanceExpenseService,
    FinanceEntriesService,
    FinanceManualEntryService,
    FinanceCategoryService,
    // Phase 2: Staff Production Management Service
    StaffProductionService,
    ProductionService,
    {
      provide: PURCHASE_LIST_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled.',
          );
        }
        return new PrismaPurchaseListRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: REIMBURSEMENT_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled.',
          );
        }
        return new PrismaReimbursementRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    {
      provide: PURCHASE_RECORD_REPOSITORY,
      useFactory: (prismaService?: PrismaService) => {
        if (!prismaService) {
          throw new Error(
            'PrismaService is not available. Ensure Prisma is enabled.',
          );
        }
        return new PrismaPurchaseRecordRepository(prismaService);
      },
      inject: isPrismaEnabled() ? [PrismaService] : [],
    },
    // Custom Recipe Service
    CustomRecipeService,
    CustomRecipeConfigService,
    CustomRecipePricingService,
    // 代客客户（无账号顾客）：建客户 / 建狗 / 搜索
    GuestCustomerService,
    // 代客下单（2026-10-21 Task 3）：复用报价/排期/订单表，线下收款只登记
    AssistedOrderService,
    // Nutrition Food Service (Recipe Designer)
    NutritionFoodService,
    SupplementLabelExtractionService,
    RecipeCopywritingService,
    // 知识库 v3：4 个数据服务 + 3 个动作的边界（本任务只注册，不接 Agent）
    KnowledgeCatalogService,
    KnowledgeFindService,
    KnowledgeReadService,
    PageImageService,
    KnowledgeGatewayService,
    {
      provide: SUPPLEMENT_LABEL_OCR_PROVIDER,
      useClass: TencentCloudSupplementLabelOcrProvider,
    },
    // 过敏原检测报告识别（AI）：OCR 复用与补剂包装识别同一个腾讯云实现
    // —— 它就是一次通用文字识别，没必要为此再写第二遍密钥与签名逻辑。
    HealthReportExtractionService,
    {
      provide: HEALTH_REPORT_OCR_PROVIDER,
      useClass: TencentCloudSupplementLabelOcrProvider,
    },
    // 识别的每日上限 + 计数（2026-10-16 B5）。
    // 它读 global_config.health_extraction_daily_limit（后台可改、即时生效），
    // 把用量写进 health_extraction_daily_usage。
    HealthExtractionQuotaService,
    AgentPromptConfigService,
    AgentProviderConfigService,
    TrustedNutritionWebSearchService,
    NutritionGovernanceService,
    SearchGovernanceService,
    {
      provide: LABEL_RECOGNITION_PROVIDER,
      useClass: DisabledLabelRecognitionProvider,
    },
    {
      provide: NUTRITION_CANDIDATE_REVIEW_PROVIDER,
      useFactory: createNutritionCandidateReviewProvider,
    },
    // Recommended Product Service
    RecommendedProductService,
    DogProfileAnalyticsService,
    ProductFunnelAnalyticsService,
    WeightGoalPlanService,
    ProcurementSkuService,
    IngredientCostHistoryService,
    ProcurementSkuDraftQuotaService,
    ProcurementSkuDraftService,
    {
      provide: PROCUREMENT_SKU_DRAFT_MODEL,
      useValue: { callDeepSeekJson },
    },
    PurchaseOrderImportService,
    {
      provide: PURCHASE_ORDER_IMPORT_MODEL,
      useValue: { callDeepSeekJson },
    },
    ReimbursementReviewService,
    {
      provide: REIMBURSEMENT_REVIEW_MODEL,
      useValue: { callDeepSeekJson },
    },
    // 快递存根识别（2026-11-10）：模型配置与采购识别**共用同一份**
    WaybillReceiptService,
    WaybillReceiptGuardService,
    {
      provide: WAYBILL_RECEIPT_MODEL,
      useValue: { callDeepSeekJson },
    },
    SupplementCatalogService,
    SupplementShopConfigService,
    SupplementDosageService,
    SupplementEquivalenceService,
    SupplementPlanService,
    SupplementEquivalenceRecommendService,
    TastingPackConfigService,
    TastingPackPricingService,
    TastingRecipeBagStockService,
    {
      provide: TASTING_PACK_SHIPPING_ESTIMATOR,
      useExisting: TastingRecipeBagStockService,
    },
    TastingPackAutoProductionService,
    {
      // 用 ModuleRef 延迟解析 TastingPackAutoProductionService，
      // 打破 PurchasingService -> TASTING_PACK_AUTO_PROD_PORT -> TastingPackAutoProductionService -> TASTING_PACK_PURCHASING_PORT -> PurchasingService 的 NestJS 构造期循环依赖
      provide: TASTING_PACK_AUTO_PROD_PORT,
      inject: [ModuleRef],
      useFactory: (moduleRef: ModuleRef) => ({
        onTastingPurchaseListCompleted: (
          purchaseListId: string,
          operatorId?: string | null,
        ) =>
          moduleRef
            .get(TastingPackAutoProductionService, { strict: false })
            .onTastingPurchaseListCompleted(purchaseListId, operatorId),
        onStockUnitCompleted: (params: {
          productionBatchId: string;
          productionUnitId: string;
          recipeId: string;
          actualBags: number;
          productionPlanId?: string | null;
          operatorId?: string | null;
        }) =>
          moduleRef
            .get(TastingPackAutoProductionService, { strict: false })
            .onStockUnitCompleted(params),
      }),
    },
    TastingPackService,
    TastingPackStockService,
    TastingPackProductionService,
    {
      // 备货单生成采购清单时复用真实的采购服务（见令牌处的说明）
      provide: TASTING_PACK_PURCHASING_PORT,
      useExisting: PurchasingService,
    },
    SupplementPricingService,
    BusinessCalendarService,
    SupplementInventoryService,
    SupplementSnapshotService,
    SupplementAftersaleService,
    SupplementPackagingService,
    SupplementNotificationService,
    OrderCenterService,
    SupplementDashboardService,
    SupplementSchedulingService,
    SupplementSchedulerService,
    VaccineReminderSchedulerService,
    WeightGoalReminderSchedulerService,
    FollowUpReminderSchedulerService,
    SupplementOrderService,
    SupplementOrderAdjustmentService,
    NutrientMappingAuditService,
    IngredientReadinessService,
    IngredientCreationDraftService,
    IngredientCreationAuditService,
    IngredientCreationCandidateService,
    IngredientCreationOnlineService,
    IngredientCreationMergeService,
    IngredientCreationCheckService,
    IngredientCheckRunService,
    IngredientSearchPlanService,
    IngredientSkillService,
    IngredientCreationAuthorizeService,
    IngredientCreationCommitService,
    FoodDirectCreationService,
    SupplementIngredientService,
    SupplementLinkPreviewService,
    FeedAdditiveCatalogService,
    FeedMaterialCatalogService,
    SupplementLabelIntakeService,
    SupplementLabelVisionService,
    SupplementDraftService,
    SupplementDraftAiService,
    SupplementDraftReviewService,
    SupplementFinalizeService,
    SupplementVerificationService,
    IngredientCreationIntakeService,
    IngredientNameClassifierService,
    IngredientDraftAgentService,
    IngredientCreationToolsService,
    FediafTargetSelectorService,
    NutritionUnitNormalizerService,
    IngredientBatchReplaceService,
    NutritionStandardService,
    RecipeDesignerService,
    RecipeAgentService,
    AcademicWebSearchService,
    PlanAdvisoryReviewerService,
    RecipeDesignRationaleService,
    RecipeProductionStepsService,
    RecipeOrderWrapupService,
    RecipeCatalogWrapupService,
    SupplementTargetService,
    OrderRecipeDesignService,
    OrderRecipeTemplateService,
    {
      provide: FEDIAF_TARGET_PROVIDER,
      useClass: PrismaFediafTargetProvider,
    },
    PlatformConfigService,
    CustomerServiceService,
    WechatPaymentService,
  ],
})
export class AppModule implements OnModuleInit {
  constructor(
    @Inject(SHIPPING_TEMPLATE_REPOSITORY)
    private readonly shippingTemplateRepository: InMemoryShippingTemplateRepository,
  ) {}

  async onModuleInit() {
    // ✅ 方案B: 禁用自动seed数据，允许用户完全控制原料和配方
    // Phase 5: Seed ingredients first
    // await this.seedIngredients();

    // Phase 6: Seed shipping template
    await this.seedShippingTemplate();

    // ✅ 禁用配方自动seed（依赖被禁用的原料seed）
    // 如需启用配方seed，请先启用原料seed
    return; // 跳过配方seed
  }

  /**
   * Seed canonical shipping template for MVP
   * Phase 6: Shipping Fee Domain
   * Fixed UUID v4 for idempotent seeding
   */
  private async seedShippingTemplate(): Promise<void> {
    const result = await seedCanonicalShippingTemplate(
      this.shippingTemplateRepository,
    );

    if (result === 'seeded') {
      console.log(
        `[Seed] Seeded shipping template: Default CN Template (id=${CANONICAL_SHIPPING_TEMPLATE_ID})`,
      );
      return;
    }

    console.log('[Seed] 已有运费模板，跳过内置模板播种');
  }
}
