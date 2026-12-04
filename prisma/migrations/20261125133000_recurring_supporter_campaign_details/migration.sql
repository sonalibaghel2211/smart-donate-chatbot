ALTER TABLE `RecurringDonationLog`
  ADD COLUMN `campaignId` VARCHAR(191) NULL,
  ADD COLUMN `campaignName` VARCHAR(191) NULL,
  ADD COLUMN `campaignCategory` VARCHAR(191) NULL;

CREATE INDEX `RecurringDonationLog_campaignId_idx`
  ON `RecurringDonationLog`(`campaignId`);
