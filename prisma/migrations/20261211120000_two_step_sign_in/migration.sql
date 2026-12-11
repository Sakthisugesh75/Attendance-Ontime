-- Two-step sign-in (authenticator app) for admin accounts. All empty = off.
ALTER TABLE `User` ADD COLUMN `twoStepSecret` VARCHAR(255) NULL,
    ADD COLUMN `twoStepEnabledAt` DATETIME(3) NULL,
    ADD COLUMN `twoStepLastStep` INTEGER NULL,
    ADD COLUMN `twoStepRecovery` JSON NULL;
