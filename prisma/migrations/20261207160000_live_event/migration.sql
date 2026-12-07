-- "Something changed" signals for open screens (lib/live.ts). Rows last a few minutes.
CREATE TABLE `LiveEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `topic` VARCHAR(16) NOT NULL,
    `userId` INTEGER NULL,
    `employeeId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LiveEvent_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
