-- One-time values the mobile app has used (request nonces, sign-in challenges), so a captured request
-- cannot be replayed on another server process or after a restart.
CREATE TABLE `MobileNonce` (
    `nonce` VARCHAR(80) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `MobileNonce_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`nonce`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
