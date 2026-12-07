ALTER TABLE `ChatConversation`
  ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'AI',
  ADD COLUMN `assignedAgentId` VARCHAR(191) NULL,
  ADD COLUMN `lastCustomerMessageAt` DATETIME(3) NULL,
  ADD COLUMN `lastAgentMessageAt` DATETIME(3) NULL,
  ADD INDEX `ChatConversation_assignedAgentId_idx` (`assignedAgentId`),
  ADD INDEX `ChatConversation_status_assignedAgentId_updatedAt_idx` (`status`, `assignedAgentId`, `updatedAt`);

ALTER TABLE `ChatMessage`
  ADD COLUMN `senderAgentId` VARCHAR(191) NULL,
  ADD INDEX `ChatMessage_senderAgentId_idx` (`senderAgentId`);

CREATE TABLE `SupportAgent` (
  `id` VARCHAR(191) NOT NULL,
  `oidcSubject` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportAgent_oidcSubject_key` (`oidcSubject`),
  UNIQUE INDEX `SupportAgent_email_key` (`email`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupportAgentSession` (
  `id` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportAgentSession_tokenHash_key` (`tokenHash`),
  INDEX `SupportAgentSession_agentId_expiresAt_idx` (`agentId`, `expiresAt`),
  INDEX `SupportAgentSession_expiresAt_idx` (`expiresAt`),
  CONSTRAINT `SupportAgentSession_agentId_fkey`
    FOREIGN KEY (`agentId`) REFERENCES `SupportAgent` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupportAuthState` (
  `id` VARCHAR(191) NOT NULL,
  `stateHash` VARCHAR(191) NOT NULL,
  `pkceVerifier` VARCHAR(191) NOT NULL,
  `nonce` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `consumedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportAuthState_stateHash_key` (`stateHash`),
  INDEX `SupportAuthState_expiresAt_idx` (`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupportConversationRead` (
  `id` VARCHAR(191) NOT NULL,
  `conversationId` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `lastReadAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportConversationRead_conversationId_agentId_key` (`conversationId`, `agentId`),
  INDEX `SupportConversationRead_agentId_lastReadAt_idx` (`agentId`, `lastReadAt`),
  CONSTRAINT `SupportConversationRead_conversationId_fkey`
    FOREIGN KEY (`conversationId`) REFERENCES `ChatConversation` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `SupportConversationRead_agentId_fkey`
    FOREIGN KEY (`agentId`) REFERENCES `SupportAgent` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `ChatConversation`
  ADD CONSTRAINT `ChatConversation_assignedAgentId_fkey`
  FOREIGN KEY (`assignedAgentId`) REFERENCES `SupportAgent` (`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `ChatMessage`
  ADD CONSTRAINT `ChatMessage_senderAgentId_fkey`
  FOREIGN KEY (`senderAgentId`) REFERENCES `SupportAgent` (`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
