-- Multiple branches: offices with their own location, holidays and branch-limited roles.
-- The existing office location and company address become the "Head office" branch, and every
-- employee is placed in it, so nothing changes until more branches are added.

-- CreateTable
CREATE TABLE `Branch` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `code` VARCHAR(20) NULL,
    `address` VARCHAR(500) NOT NULL DEFAULT '',
    `lat` DOUBLE NULL,
    `lng` DOUBLE NULL,
    `radiusMeters` INTEGER NOT NULL DEFAULT 200,
    `isMain` BOOLEAN NOT NULL DEFAULT false,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Branch_name_key`(`name`),
    UNIQUE INDEX `Branch_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EmployeePunchBranch` (
    `employeeId` INTEGER NOT NULL,
    `branchId` INTEGER NOT NULL,

    INDEX `EmployeePunchBranch_branchId_idx`(`branchId`),
    PRIMARY KEY (`employeeId`, `branchId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `HolidayBranch` (
    `holidayId` INTEGER NOT NULL,
    `branchId` INTEGER NOT NULL,

    INDEX `HolidayBranch_branchId_idx`(`branchId`),
    PRIMARY KEY (`holidayId`, `branchId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AccessRoleBranch` (
    `roleId` INTEGER NOT NULL,
    `branchId` INTEGER NOT NULL,

    INDEX `AccessRoleBranch_branchId_idx`(`branchId`),
    PRIMARY KEY (`roleId`, `branchId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable: home branch per employee
ALTER TABLE `Employee` ADD COLUMN `branchId` INTEGER NULL;
CREATE INDEX `Employee_branchId_idx` ON `Employee`(`branchId`);

-- AlterTable: which branch office each punch was made at
ALTER TABLE `AttendanceRecord` ADD COLUMN `punchInBranchId` INTEGER NULL,
    ADD COLUMN `punchOutBranchId` INTEGER NULL;

-- AlterTable: several holidays may share a date (different branches)
CREATE INDEX `Holiday_date_idx` ON `Holiday`(`date`);
DROP INDEX `Holiday_date_key` ON `Holiday`;

-- AddForeignKey
ALTER TABLE `Employee` ADD CONSTRAINT `Employee_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `EmployeePunchBranch` ADD CONSTRAINT `EmployeePunchBranch_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `EmployeePunchBranch` ADD CONSTRAINT `EmployeePunchBranch_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `HolidayBranch` ADD CONSTRAINT `HolidayBranch_holidayId_fkey` FOREIGN KEY (`holidayId`) REFERENCES `Holiday`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `HolidayBranch` ADD CONSTRAINT `HolidayBranch_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `AccessRoleBranch` ADD CONSTRAINT `AccessRoleBranch_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `AccessRole`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `AccessRoleBranch` ADD CONSTRAINT `AccessRoleBranch_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `AttendanceRecord` ADD CONSTRAINT `AttendanceRecord_punchInBranchId_fkey` FOREIGN KEY (`punchInBranchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `AttendanceRecord` ADD CONSTRAINT `AttendanceRecord_punchOutBranchId_fkey` FOREIGN KEY (`punchOutBranchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: the current office becomes "Head office" (location from Settings → Punching, address
-- from Settings → Company), and everyone belongs to it.
INSERT INTO `Branch` (`name`, `address`, `lat`, `lng`, `radiusMeters`, `isMain`, `active`, `createdAt`, `updatedAt`)
VALUES (
    'Head office',
    COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.address')) FROM `CompanySetting` WHERE `key` = 'company'), ''),
    (SELECT JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.lat')) + 0 FROM `CompanySetting` WHERE `key` = 'geofence'),
    (SELECT JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.lng')) + 0 FROM `CompanySetting` WHERE `key` = 'geofence'),
    COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.radiusMeters')) + 0 FROM `CompanySetting` WHERE `key` = 'geofence'), 200),
    true, true, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
);
UPDATE `Employee` SET `branchId` = (SELECT `id` FROM `Branch` WHERE `isMain` = true LIMIT 1);
