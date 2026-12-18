DROP INDEX `BackgroundJob_type_payloadKey_key` ON `BackgroundJob`;
CREATE UNIQUE INDEX `BackgroundJob_shop_type_payloadKey_key`
    ON `BackgroundJob`(`shop`, `type`, `payloadKey`);
ALTER TABLE `BackgroundJob`
    ADD COLUMN `refundEmailSent` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `refundOrderTagged` BOOLEAN NOT NULL DEFAULT false;
