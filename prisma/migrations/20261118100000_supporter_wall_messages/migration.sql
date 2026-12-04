ALTER TABLE `Donation`
  ADD COLUMN `supporterName` VARCHAR(191) NULL,
  ADD COLUMN `supporterMessage` TEXT NULL,
  ADD COLUMN `isSupporterAnonymous` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `RoundUpDonationLog`
  ADD COLUMN `supporterName` VARCHAR(191) NULL,
  ADD COLUMN `supporterMessage` TEXT NULL,
  ADD COLUMN `isSupporterAnonymous` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `RecurringDonationLog`
  ADD COLUMN `supporterName` VARCHAR(191) NULL,
  ADD COLUMN `supporterMessage` TEXT NULL,
  ADD COLUMN `isSupporterAnonymous` BOOLEAN NOT NULL DEFAULT false;
