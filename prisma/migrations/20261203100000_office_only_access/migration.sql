-- Office-only access: a switch on roles, an HR exception per employee and the last location check per sign-in.
ALTER TABLE `AccessRole` ADD COLUMN `officeOnly` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `Employee` ADD COLUMN `remoteAllowedUntil` DATE NULL;

ALTER TABLE `User` ADD COLUMN `officeOkUntil` DATETIME(3) NULL,
    ADD COLUMN `officeCheckedAt` DATETIME(3) NULL;
