-- Add optional scheduling to campaigns and retain campaign attribution for
-- Round-Up donations. Deleting a campaign preserves the Round-Up donation log.
ALTER TABLE `Campaign`
  ADD COLUMN `startDate` DATETIME(3) NULL,
  ADD COLUMN `endDate` DATETIME(3) NULL;

ALTER TABLE `RoundUpDonationLog`
  ADD COLUMN `campaignId` VARCHAR(191) NULL,
  ADD INDEX `RoundUpDonationLog_campaignId_idx` (`campaignId`),
  ADD CONSTRAINT `RoundUpDonationLog_campaignId_fkey`
    FOREIGN KEY (`campaignId`) REFERENCES `Campaign` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;
