-- Government payroll rules: a state per branch (professional tax, Labour Welfare Fund), wage flags on
-- salary parts, employer-paid parts, and per-person PF / ESI / PT / LWF / tax-regime settings.
-- Only new columns and one new enum value; existing data keeps its meaning.

ALTER TABLE `Branch` ADD COLUMN `state` VARCHAR(5) NULL;

ALTER TABLE `PayComponent`
    MODIFY `kind` ENUM('EARNING', 'DEDUCTION', 'EMPLOYER') NOT NULL,
    ADD COLUMN `inWages` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `inEsiWages` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `taxable` BOOLEAN NOT NULL DEFAULT true;

-- Basic is "wages" under the Labour Codes (the base for PF, bonus and gratuity).
UPDATE `PayComponent` SET `inWages` = true WHERE `isBasic` = true;

ALTER TABLE `EmployeePayInfo`
    ADD COLUMN `pfEnabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `pfFullWage` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `vpfPercent` DECIMAL(5, 2) NULL,
    ADD COLUMN `esiEnabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `ptEnabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `lwfEnabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `taxRegime` ENUM('NEW', 'OLD') NOT NULL DEFAULT 'NEW',
    ADD COLUMN `tdsMonthly` DECIMAL(12, 2) NULL,
    ADD COLUMN `declarations` JSON NULL;
