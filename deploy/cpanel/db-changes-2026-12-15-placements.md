# Database changes · 15 Dec 2026 · Moves, joiner leave and payslip days

Three small changes, in one block:

| Table | Change | Why |
|---|---|---|
| `Payslip` | `monthDays`, `employedDays`, `payableDays`, `lopDays` keep **two decimals** (were one) | On a 26- or 30-day basis a joiner's days are fractions (25.33). The money was always right; now the days shown match it. |
| `LeaveType` | new column `prorateJoiners` (on for every type) | In the year someone joins, their quota is cut to the months left: joining in July gives half. Joined after the 15th, counting starts the next month. Switch it off per leave type in Settings → Leave types. |
| `EmployeePlacement` | new table | When someone moves branch, department or designation, the move is kept with its date. Days before it keep the old branch's holidays and the old weekly offs, so past months and payslips don't shift. |

Nothing is filled in by this block. A person's first move creates their first two history rows.
Balances already stored for this year change only when you next click **Allocate** for the year.

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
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

-- Record the change, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '9265dfff73e9db43aa9c967b371813fb63ec20b3bb9564ca2ed2492354357b55', NOW(3),
   '20261215100000_placements_prorate', NULL, NULL, NOW(3), 1);
```

Upload the new code and run this at the same time. The new code reads `EmployeePlacement` on every
attendance page, so those pages show an error until both are in place.

If you deploy with `npx prisma migrate deploy` on the server, skip this file. That command runs
`prisma/migrations/20261215100000_placements_prorate/` by itself.

## After deploying

1. Payroll → Monthly run: **Calculate again** for November and December, so the drafts use the new
   rules and the two-decimal days.
2. Settings → Leave types: check **Part quota in the joining year** on each type. It is on for all of
   them; switch it off for any type that should give the full quota in the first year.
3. Settings → Leave types → **Allocate** for 2026, so this year's joiners get their cut quota.
4. When editing someone's branch, department or designation, set **Move takes effect on**. It
   can't fall in a month whose payroll is locked for them.
