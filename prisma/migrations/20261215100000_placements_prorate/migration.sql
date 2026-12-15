-- Payslip day counts keep two decimals (25.33 days on a 26-day basis).
ALTER TABLE `Payslip` MODIFY `monthDays` DECIMAL(6, 2) NOT NULL,
    MODIFY `employedDays` DECIMAL(6, 2) NOT NULL,
    MODIFY `payableDays` DECIMAL(6, 2) NOT NULL,
    MODIFY `lopDays` DECIMAL(6, 2) NOT NULL;

-- Leave quota cut to the months left in the joining year (per leave type, on by default).
ALTER TABLE `LeaveType` ADD COLUMN `prorateJoiners` BOOLEAN NOT NULL DEFAULT true;

-- Where someone was (branch / department / designation) from a date on.
CREATE TABLE `EmployeePlacement` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `employeeId` INTEGER NOT NULL,
    `effectiveFrom` DATE NOT NULL,
    `branchId` INTEGER NULL,
    `departmentId` INTEGER NULL,
    `designationId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `EmployeePlacement_employeeId_effectiveFrom_key`(`employeeId`, `effectiveFrom`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `EmployeePlacement` ADD CONSTRAINT `EmployeePlacement_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
