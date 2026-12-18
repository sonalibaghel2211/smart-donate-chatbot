ALTER TABLE `SupportAgentSession`
  ADD COLUMN `mobileFamilyId` VARCHAR(191) NULL,
  ADD INDEX `SupportAgentSession_mobileFamilyId_idx` (`mobileFamilyId`);

CREATE TABLE `SupportMobileRefreshToken` (
  `id` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `familyId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `revokedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportMobileRefreshToken_tokenHash_key` (`tokenHash`),
  INDEX `SupportMobileRefreshToken_agentId_idx` (`agentId`),
  INDEX `SupportMobileRefreshToken_familyId_idx` (`familyId`),
  INDEX `SupportMobileRefreshToken_expiresAt_idx` (`expiresAt`),
  CONSTRAINT `SupportMobileRefreshToken_agentId_fkey`
    FOREIGN KEY (`agentId`) REFERENCES `SupportAgent` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SupportDevice` (
  `id` VARCHAR(191) NOT NULL,
  `agentId` VARCHAR(191) NOT NULL,
  `mobileFamilyId` VARCHAR(191) NOT NULL,
  `fcmToken` VARCHAR(512) COLLATE utf8mb4_bin NOT NULL,
  `platform` VARCHAR(191) NOT NULL DEFAULT 'android',
  `appVersion` VARCHAR(32) NULL,
  `deviceName` VARCHAR(191) NULL,
  `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `SupportDevice_fcmToken_key` (`fcmToken`),
  INDEX `SupportDevice_agentId_idx` (`agentId`),
  INDEX `SupportDevice_mobileFamilyId_idx` (`mobileFamilyId`),
  CONSTRAINT `SupportDevice_agentId_fkey`
    FOREIGN KEY (`agentId`) REFERENCES `SupportAgent` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
