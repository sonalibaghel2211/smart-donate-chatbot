-- Existing conversations remain valid and start with no review dismissal.
ALTER TABLE `ChatConversation` ADD COLUMN `reviewDismissedAt` DATETIME(3) NULL;
