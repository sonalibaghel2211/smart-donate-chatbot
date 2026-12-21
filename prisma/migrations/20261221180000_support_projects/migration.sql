-- Every existing conversation came from Smart Donate.
ALTER TABLE `ChatConversation` ADD COLUMN `project` VARCHAR(40) NOT NULL DEFAULT 'smart-donate';
CREATE INDEX `ChatConversation_project_status_updatedAt_idx` ON `ChatConversation`(`project`, `status`, `updatedAt`);
