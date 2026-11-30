# Database changes · 30 Nov 2026 · Multiple branches

Adds **branches** (offices with their own location, holidays and address) and lets roles be limited
to branches. Run this **after** the 28 Nov change (`db-changes-2026-11-28.md`).

What it does to existing data:
- Creates one branch, **Head office**, from today's office location (Settings → Punching) and the
  company address (Settings → Company), and puts **every employee** in it. Nothing changes for
  staff until more branches are added.
- Holidays can now share a date when they're for different branches (the one-holiday-per-date rule
  is replaced by a check in the app). Existing holidays stay as they are, for every branch.

**Take a backup first** (Settings → Backup → Download, or phpMyAdmin → Export).

## Run in phpMyAdmin

cPanel → **phpMyAdmin** → the attendance database → **SQL** tab → paste all of the block below → **Go**.
Keep the capitals exactly as written: Linux hosting treats table names as case-sensitive.
The data step works on both MySQL and MariaDB.

```sql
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

-- Record it as applied, so `npx prisma migrate deploy` won't try to run it again
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '8a57172152701bddf29b6b7ea8fcb86b9fe8c2c555c658c0f6fc88d01d647ed8', NOW(3),
   '20261130120000_branches', NULL, NULL, NOW(3), 1);
```

If you deploy with `npx prisma migrate deploy` on the server instead, skip this file: that command
runs `prisma/migrations/20261130120000_branches/migration.sql` by itself.

## Check it worked

```sql
SELECT `id`, `name`, `isMain`, `lat`, `lng`, `radiusMeters` FROM `Branch`;
SELECT COUNT(*) AS `without_branch` FROM `Employee` WHERE `branchId` IS NULL;   -- should be 0
```

Then open **Settings → Branches** in the app: Head office should be there, marked **Main**, with
"Location set" if an office location was saved before.
