# Database changes · 05 Dec 2026 · Government payroll rules

This change lets payroll follow the Indian government rules: PF, ESI, professional tax and Labour
Welfare Fund by state, income tax (TDS), bonus and gratuity. Admins can switch each one on or off
and add their own salary parts and company-paid parts.

| Table | Change | Why |
|---|---|---|
| `Branch` | new column `state` | Professional tax and LWF depend on the state the branch is in |
| `PayComponent` | new type `EMPLOYER`; new columns `inWages`, `inEsiWages`, `taxable` | Company-paid parts (insurance, meal card), and which parts count for PF, ESI and income tax |
| `EmployeePayInfo` | new columns for PF, higher PF, voluntary PF, ESI, professional tax, LWF, tax regime, fixed TDS and tax declarations | Each person's choices and exemptions |

Existing data keeps its meaning: Basic is marked as wages, everything else counts for ESI and tax,
and everyone starts with every rule on and the new tax regime.

Run it **after** the payroll and tasks change (`db-changes-2026-12-05-payroll-tasks.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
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

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '3682855472fc314ca3740135e9da62a36de41f60ebc13a14e164de49d8bc50df', NOW(3),
   '20261205150000_payroll_statutory', NULL, NULL, NOW(3), 1);
```

## After deploying

1. **Payroll → Setup → Government rules**: enter the company's PF establishment code, ESI code,
   PAN and TAN, and check each rule's rates against the latest government notifications.
2. **Settings → Branches**: set each branch's state (branches without one use the default state).
3. **Payroll → Salaries**: for anyone exempt (no PF, no ESI) or on the old tax regime, open the
   person and change their government rules and tax declarations.
