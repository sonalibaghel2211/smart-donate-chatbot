-- Add trialUsed tracking for M-1 and tenant indexes for M-9
ALTER TABLE `PlanSubscription`
  ADD COLUMN `trialUsed` BOOLEAN NOT NULL DEFAULT false;

UPDATE `PlanSubscription`
  SET `trialUsed` = true
  WHERE `subscriptionId` IS NOT NULL OR `isLegacy` = true;

CREATE INDEX `Session_shop_idx` ON `Session`(`shop`);
CREATE INDEX `Campaign_shop_idx` ON `Campaign`(`shop`);
CREATE INDEX `PosDonationLog_shop_idx` ON `PosDonationLog`(`shop`);
CREATE INDEX `RecurringDonationLog_shop_idx` ON `RecurringDonationLog`(`shop`);
CREATE INDEX `RoundUpDonationLog_shop_idx` ON `RoundUpDonationLog`(`shop`);
CREATE INDEX `subscription_shop_idx` ON `subscription`(`shop`);
CREATE INDEX `subscription_shop_customerId_idx` ON `subscription`(`shop`, `customerId`);
CREATE INDEX `CustomerSubscription_shop_idx` ON `CustomerSubscription`(`shop`);
CREATE INDEX `CustomerSubscription_shop_customerId_idx` ON `CustomerSubscription`(`shop`, `customerId`);
