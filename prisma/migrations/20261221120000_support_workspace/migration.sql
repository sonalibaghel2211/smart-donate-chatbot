ALTER TABLE `ChatConversation` ADD COLUMN `priority` VARCHAR(191) NOT NULL DEFAULT 'NORMAL';

CREATE TABLE `SupportInternalNote` (
  `id` VARCHAR(191) NOT NULL,
  `conversationId` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `text` TEXT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `SupportInternalNote_conversationId_createdAt_idx`(`conversationId`, `createdAt`),
  INDEX `SupportInternalNote_agentId_idx`(`agentId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupportSavedReply` (
  `id` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `title` VARCHAR(100) NOT NULL,
  `text` TEXT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `SupportSavedReply_agentId_idx`(`agentId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `SupportInternalNote` ADD CONSTRAINT `SupportInternalNote_conversationId_fkey` FOREIGN KEY (`conversationId`) REFERENCES `ChatConversation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SupportInternalNote` ADD CONSTRAINT `SupportInternalNote_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `SupportAgent`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SupportSavedReply` ADD CONSTRAINT `SupportSavedReply_agentId_fkey` FOREIGN KEY (`agentId`) REFERENCES `SupportAgent`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `ChatConversation` ADD COLUMN `lastUnansweredAlertAt` DATETIME(3) NULL;
