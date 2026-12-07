ALTER TABLE `ChatConversation`
  ADD COLUMN `aiRequestToken` VARCHAR(191) NULL,
  ADD COLUMN `aiRequestExpiresAt` DATETIME(3) NULL;

ALTER TABLE `ChatMessage`
  ADD COLUMN `mode` VARCHAR(191) NOT NULL DEFAULT 'AI';

ALTER TABLE `ChatbotRateLimitEvent`
  DROP INDEX `ChatbotRateLimitEvent_shop_createdAt_idx`,
  ADD COLUMN `channel` VARCHAR(191) NOT NULL DEFAULT 'AI',
  ADD INDEX `ChatbotRateLimitEvent_shop_channel_createdAt_idx` (`shop`, `channel`, `createdAt`);
