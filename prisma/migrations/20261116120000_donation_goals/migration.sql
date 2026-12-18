-- AlterTable
ALTER TABLE `Campaign` ADD COLUMN `targetAmount` DOUBLE NULL DEFAULT 0,
    ADD COLUMN `showGoal` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `PosDonationSettings` ADD COLUMN `targetAmount` DOUBLE NULL DEFAULT 0,
    ADD COLUMN `showGoal` BOOLEAN NOT NULL DEFAULT false;

