ALTER TABLE `ChatbotRateLimit`
  ADD COLUMN `lockedAt` DATETIME(3) NULL;

CREATE TABLE `ChatbotRateLimitEvent` (
  `id` VARCHAR(191) NOT NULL,
  `shop` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `ChatbotRateLimitEvent_shop_createdAt_idx` (`shop`, `createdAt`),
  CONSTRAINT `ChatbotRateLimitEvent_shop_fkey`
    FOREIGN KEY (`shop`) REFERENCES `ChatbotRateLimit` (`shop`)
    ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `ChatbotRateLimitEvent` (`id`, `shop`, `createdAt`)
SELECT UUID(), `rateLimit`.`shop`, `rateLimit`.`windowStartedAt`
FROM `ChatbotRateLimit` AS `rateLimit`
JOIN (
  SELECT 1 AS `sequence`
  UNION ALL SELECT 2
  UNION ALL SELECT 3
  UNION ALL SELECT 4
  UNION ALL SELECT 5
  UNION ALL SELECT 6
  UNION ALL SELECT 7
  UNION ALL SELECT 8
  UNION ALL SELECT 9
  UNION ALL SELECT 10
  UNION ALL SELECT 11
  UNION ALL SELECT 12
  UNION ALL SELECT 13
  UNION ALL SELECT 14
  UNION ALL SELECT 15
  UNION ALL SELECT 16
  UNION ALL SELECT 17
  UNION ALL SELECT 18
  UNION ALL SELECT 19
  UNION ALL SELECT 20
) AS `sequences` ON `sequences`.`sequence` <= LEAST(`rateLimit`.`requestCount`, 20)
WHERE `rateLimit`.`windowStartedAt` >
  CURRENT_TIMESTAMP(3) - INTERVAL 1 HOUR;

UPDATE `ChatbotRateLimit`
SET `lockedAt` = `windowStartedAt`;

ALTER TABLE `ChatbotRateLimit`
  MODIFY COLUMN `lockedAt` DATETIME(3) NOT NULL,
  DROP COLUMN `windowStartedAt`,
  DROP COLUMN `requestCount`;
