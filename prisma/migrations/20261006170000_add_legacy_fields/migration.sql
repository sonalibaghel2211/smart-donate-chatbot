-- AlterTable
ALTER TABLE `PlanSubscription` ADD COLUMN `isLegacy` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `legacyBannerDismissed` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `pendingSubscriptionId` VARCHAR(191) NULL;
