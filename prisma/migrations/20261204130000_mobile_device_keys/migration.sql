-- The phone's hardware key (signs every token refresh and change) and what its certificate showed.
-- AlterTable
ALTER TABLE `MobileDevice` ADD COLUMN `publicKey` VARCHAR(200) NULL,
    ADD COLUMN `keyVerified` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `keyLevel` VARCHAR(10) NULL,
    ADD COLUMN `keyNote` VARCHAR(160) NULL;
