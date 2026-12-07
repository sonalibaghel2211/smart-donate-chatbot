CREATE TABLE `ChatConversation` (
  `id` VARCHAR(191) NOT NULL,
  `shop` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `ChatConversation_shop_expiresAt_idx` (`shop`, `expiresAt`),
  INDEX `ChatConversation_expiresAt_idx` (`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ChatMessage` (
  `id` VARCHAR(191) NOT NULL,
  `conversationId` VARCHAR(191) NOT NULL,
  `role` VARCHAR(191) NOT NULL,
  `content` TEXT NOT NULL,
  `handoff` BOOLEAN NOT NULL DEFAULT false,
  `suggestedPage` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ChatMessage_conversationId_createdAt_idx` (`conversationId`, `createdAt`),
  CONSTRAINT `ChatMessage_conversationId_fkey`
    FOREIGN KEY (`conversationId`) REFERENCES `ChatConversation` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ChatbotRateLimit` (
  `shop` VARCHAR(191) NOT NULL,
  `windowStartedAt` DATETIME(3) NOT NULL,
  `requestCount` INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (`shop`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
