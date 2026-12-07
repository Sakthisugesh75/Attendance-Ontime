-- Phones signed in to the mobile app (one active phone per employee account).
-- CreateTable
CREATE TABLE `MobileDevice` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `installId` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `platform` VARCHAR(10) NOT NULL,
    `appVersion` VARCHAR(20) NOT NULL DEFAULT '',
    `refreshHash` CHAR(64) NOT NULL,
    `refreshExpiresAt` DATETIME(3) NOT NULL,
    `prevRefreshHash` CHAR(64) NULL,
    `rotatedAt` DATETIME(3) NULL,
    `sessionVersion` INTEGER NOT NULL,
    `pushToken` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `revokedReason` VARCHAR(30) NULL,

    UNIQUE INDEX `MobileDevice_refreshHash_key`(`refreshHash`),
    UNIQUE INDEX `MobileDevice_prevRefreshHash_key`(`prevRefreshHash`),
    INDEX `MobileDevice_userId_revokedAt_idx`(`userId`, `revokedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MobileDevice` ADD CONSTRAINT `MobileDevice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
