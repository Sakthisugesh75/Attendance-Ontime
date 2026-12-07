# Database changes · 05 Dec 2026 · Payroll, payslips and tasks

This change adds two new parts of Attendance Desk:

- **Payroll and payslips**: salary parts (Basic, HRA, PF, ESI…), each person's salary and bank
  details, the monthly payroll run, payslips, and old Excel salary sheets imported as past months.
- **Tasks**: tasks given to people, with stages, task types, priorities, extra fields, comments,
  history and recurring tasks, all set up by the admin.

| Table | New table | What it holds |
|---|---|---|
| `PayComponent` | new table | The salary parts the admin sets up and how each is worked out |
| `SalaryStructure`, `SalaryLine` | new tables | Each person's monthly salary from a date on (a raise adds a new one; past months keep theirs) |
| `EmployeePayInfo` | new table | Bank account, IFSC, PAN, UAN and ESI number for payslips and the bank list |
| `PayrollRun`, `Payslip` | new tables | One row per month, and each person's payslip for it (a fixed copy, so later changes never rewrite a past payslip) |
| `TaskStage`, `TaskType`, `TaskPriority`, `TaskField` | new tables | How tasks are set up |
| `Task`, `TaskActivity`, `TaskRecurrence` | new tables | The tasks, their comments and history, and tasks that repeat |

Nothing existing changes. The tables stay empty until someone uses the new pages.

Run it **after** the 04 Dec mobile app changes (`db-changes-2026-12-04-mobile-app.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Payroll (salary parts, salary setups, pay details, monthly runs, payslips) and tasks (stages, types,
-- priorities, custom fields, tasks, history, recurring tasks). Only new tables; nothing existing changes.

CREATE TABLE `PayComponent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(60) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `kind` ENUM('EARNING', 'DEDUCTION') NOT NULL,
    `calc` ENUM('FIXED', 'PERCENT', 'SLAB') NOT NULL DEFAULT 'FIXED',
    `percent` DECIMAL(6, 3) NULL,
    `percentOf` ENUM('BASIC', 'GROSS') NULL,
    `maxAmount` DECIMAL(12, 2) NULL,
    `grossLimit` DECIMAL(12, 2) NULL,
    `slabs` JSON NULL,
    `prorate` BOOLEAN NOT NULL DEFAULT true,
    `isBasic` BOOLEAN NOT NULL DEFAULT false,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PayComponent_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SalaryStructure` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employeeId` INTEGER NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `note` VARCHAR(200) NULL,
    `createdById` INTEGER NULL,
    `createdByName` VARCHAR(150) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SalaryStructure_employeeId_effectiveFrom_key`(`employeeId`, `effectiveFrom`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SalaryLine` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `structureId` INTEGER NOT NULL,
    `componentId` INTEGER NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,

    UNIQUE INDEX `SalaryLine_structureId_componentId_key`(`structureId`, `componentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `EmployeePayInfo` (
    `employeeId` INTEGER NOT NULL,
    `bankName` VARCHAR(100) NULL,
    `accountNumber` VARCHAR(30) NULL,
    `ifsc` VARCHAR(15) NULL,
    `pan` VARCHAR(10) NULL,
    `uan` VARCHAR(20) NULL,
    `esiNumber` VARCHAR(20) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`employeeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PayrollRun` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `month` CHAR(7) NOT NULL,
    `status` ENUM('DRAFT', 'LOCKED') NOT NULL DEFAULT 'DRAFT',
    `source` ENUM('CALCULATED', 'IMPORTED') NOT NULL DEFAULT 'CALCULATED',
    `calculatedAt` DATETIME(3) NULL,
    `lockedAt` DATETIME(3) NULL,
    `lockedById` INTEGER NULL,
    `lockedByName` VARCHAR(150) NULL,
    `note` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PayrollRun_month_key`(`month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Payslip` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `runId` INTEGER NOT NULL,
    `employeeId` INTEGER NOT NULL,
    `monthDays` DECIMAL(5, 1) NOT NULL,
    `employedDays` DECIMAL(5, 1) NOT NULL,
    `payableDays` DECIMAL(5, 1) NOT NULL,
    `lopDays` DECIMAL(5, 1) NOT NULL,
    `overtimeHours` DECIMAL(7, 2) NOT NULL DEFAULT 0,
    `gross` DECIMAL(12, 2) NOT NULL,
    `deductions` DECIMAL(12, 2) NOT NULL,
    `net` DECIMAL(12, 2) NOT NULL,
    `lines` JSON NOT NULL,
    `adjustments` JSON NULL,
    `details` JSON NOT NULL,
    `source` ENUM('CALCULATED', 'IMPORTED') NOT NULL DEFAULT 'CALCULATED',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Payslip_employeeId_idx`(`employeeId`),
    UNIQUE INDEX `Payslip_runId_employeeId_key`(`runId`, `employeeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskStage` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(40) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isDone` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TaskStage_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskType` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(60) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TaskType_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskPriority` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(30) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `dueInDays` INTEGER NULL,
    `tone` VARCHAR(12) NOT NULL DEFAULT 'weeklyoff',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TaskPriority_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskField` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `typeId` INTEGER NULL,
    `label` VARCHAR(60) NOT NULL,
    `kind` ENUM('TEXT', 'NUMBER', 'DATE', 'SELECT', 'CHECKBOX') NOT NULL,
    `options` JSON NULL,
    `required` BOOLEAN NOT NULL DEFAULT false,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Task` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `typeId` INTEGER NULL,
    `priorityId` INTEGER NULL,
    `stageId` INTEGER NOT NULL,
    `assigneeId` INTEGER NOT NULL,
    `createdById` INTEGER NULL,
    `createdByName` VARCHAR(150) NOT NULL,
    `dueDate` DATE NULL,
    `completedAt` DATETIME(3) NULL,
    `values` JSON NULL,
    `recurrenceId` INTEGER NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Task_assigneeId_stageId_idx`(`assigneeId`, `stageId`),
    INDEX `Task_createdById_idx`(`createdById`),
    INDEX `Task_dueDate_idx`(`dueDate`),
    INDEX `Task_deletedAt_idx`(`deletedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskActivity` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `taskId` INTEGER NOT NULL,
    `kind` ENUM('CREATED', 'COMMENT', 'STAGE', 'ASSIGNEE', 'EDIT') NOT NULL,
    `actorId` INTEGER NULL,
    `actorName` VARCHAR(150) NOT NULL,
    `body` VARCHAR(2000) NULL,
    `meta` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `TaskActivity_taskId_createdAt_idx`(`taskId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `TaskRecurrence` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `typeId` INTEGER NULL,
    `priorityId` INTEGER NULL,
    `assigneeId` INTEGER NOT NULL,
    `frequency` ENUM('DAILY', 'WEEKLY', 'MONTHLY') NOT NULL,
    `weekday` INTEGER NULL,
    `dayOfMonth` INTEGER NULL,
    `dueInDays` INTEGER NULL,
    `values` JSON NULL,
    `nextOn` DATE NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdById` INTEGER NULL,
    `createdByName` VARCHAR(150) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TaskRecurrence_isActive_nextOn_idx`(`isActive`, `nextOn`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `SalaryStructure` ADD CONSTRAINT `SalaryStructure_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalaryLine` ADD CONSTRAINT `SalaryLine_structureId_fkey` FOREIGN KEY (`structureId`) REFERENCES `SalaryStructure`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SalaryLine` ADD CONSTRAINT `SalaryLine_componentId_fkey` FOREIGN KEY (`componentId`) REFERENCES `PayComponent`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EmployeePayInfo` ADD CONSTRAINT `EmployeePayInfo_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payslip` ADD CONSTRAINT `Payslip_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `PayrollRun`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payslip` ADD CONSTRAINT `Payslip_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TaskField` ADD CONSTRAINT `TaskField_typeId_fkey` FOREIGN KEY (`typeId`) REFERENCES `TaskType`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Task` ADD CONSTRAINT `Task_typeId_fkey` FOREIGN KEY (`typeId`) REFERENCES `TaskType`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Task` ADD CONSTRAINT `Task_priorityId_fkey` FOREIGN KEY (`priorityId`) REFERENCES `TaskPriority`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Task` ADD CONSTRAINT `Task_stageId_fkey` FOREIGN KEY (`stageId`) REFERENCES `TaskStage`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Task` ADD CONSTRAINT `Task_assigneeId_fkey` FOREIGN KEY (`assigneeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Task` ADD CONSTRAINT `Task_recurrenceId_fkey` FOREIGN KEY (`recurrenceId`) REFERENCES `TaskRecurrence`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TaskActivity` ADD CONSTRAINT `TaskActivity_taskId_fkey` FOREIGN KEY (`taskId`) REFERENCES `Task`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TaskRecurrence` ADD CONSTRAINT `TaskRecurrence_typeId_fkey` FOREIGN KEY (`typeId`) REFERENCES `TaskType`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TaskRecurrence` ADD CONSTRAINT `TaskRecurrence_priorityId_fkey` FOREIGN KEY (`priorityId`) REFERENCES `TaskPriority`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TaskRecurrence` ADD CONSTRAINT `TaskRecurrence_assigneeId_fkey` FOREIGN KEY (`assigneeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '86cb94679a36b4ed50a75ce4029f583ecb7b8942f6fb35e5b920cf76b03c329c', NOW(3),
   '20261205100000_payroll_and_tasks', NULL, NULL, NOW(3), 1);
```

## After deploying

1. **Give the new permissions** (Access & roles → edit a role): *Run payroll* to whoever runs
   salaries, and *Assign tasks to their team*, *Assign tasks to anyone* or *Set up tasks* as
   needed. Super Admins have them all already. Everyone sees their own payslips and tasks.
2. **Add the recurring-task job** (cPanel → Cron Jobs), once a day early in the morning, like the
   other jobs: see "Cron jobs" in `DEPLOY-CPANEL.md`.
