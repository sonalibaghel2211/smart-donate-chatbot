ALTER TABLE `Donation`
  ADD COLUMN `supporterWallConsent` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `RoundUpDonationLog`
  ADD COLUMN `supporterWallConsent` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `RecurringDonationLog`
  ADD COLUMN `supporterWallConsent` BOOLEAN NOT NULL DEFAULT false;

UPDATE `Donation`
SET `supporterWallConsent` = true
WHERE (`supporterName` IS NOT NULL AND `supporterName` <> '')
   OR (`supporterMessage` IS NOT NULL AND `supporterMessage` <> '');

UPDATE `RoundUpDonationLog`
SET `supporterWallConsent` = true
WHERE (`supporterName` IS NOT NULL AND `supporterName` <> '')
   OR (`supporterMessage` IS NOT NULL AND `supporterMessage` <> '');

UPDATE `RecurringDonationLog`
SET `supporterWallConsent` = true
WHERE (`supporterName` IS NOT NULL AND `supporterName` <> '')
   OR (`supporterMessage` IS NOT NULL AND `supporterMessage` <> '');
