-- AlterTable
ALTER TABLE `EmailSettings` ADD COLUMN `receiptAcknowledgementText` TEXT NULL,
    ADD COLUMN `receiptCancelAcknowledgementText` TEXT NULL,
    ADD COLUMN `receiptFooterNote` TEXT NULL;

-- AlterTable
ALTER TABLE `PlanSubscription` ADD COLUMN `isLegacy` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `legacyBannerDismissed` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `pendingSubscriptionId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE IF NOT EXISTS `WebhookProcessingLock` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `shop` VARCHAR(191) NOT NULL,
    `topic` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `WebhookProcessingLock_orderId_key`(`orderId`),
    INDEX `WebhookProcessingLock_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

