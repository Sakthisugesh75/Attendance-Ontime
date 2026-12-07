# Database changes · 07 Dec 2026 · Days off inside a leave (sandwich rule)

This change fixes how weekly offs and holidays inside a leave are counted, and lets each leave type
choose its own rule.

**The fix.** The leave balance never counted weekly offs or holidays, but attendance marked them as
leave. For unpaid leave, payroll then took them as loss of pay: Friday to Monday unpaid leave took
2 days from the balance and 4 days of pay. Now a weekly off or holiday inside a leave stays a weekly
off or holiday everywhere (attendance, muster roll, reports and payroll), unless the leave type
says otherwise.

**The new setting** (Settings → Leave types → edit a type → "Weekly offs and holidays inside a
leave"): two switches, both off by default.

- Count weekly offs between leave days
- Count holidays between leave days

When on, days off **between** two leave days of the same request count as leave in the balance,
attendance and payroll (the "sandwich" rule). Days off at the start or end of a leave never count.
Each request keeps the rule it was made under, so changing a type later never rewrites past leave.

| Table | Change |
|---|---|
| `LeaveType` | new columns `sandwichWeeklyOffs`, `sandwichHolidays` (off) |
| `AttendanceRequest` | new columns `sandwichWeeklyOffs`, `sandwichHolidays` (off): the rule a request was made under |

Locked payroll months don't change. A payroll month that isn't locked shows the corrected figures
the next time it's calculated.

Run it **after** the phone browser change (`db-changes-2026-12-07-phone-web.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Sandwich rule per leave type (off by default), and a copy on each request so a later change never rewrites past leave.
ALTER TABLE `LeaveType` ADD COLUMN `sandwichWeeklyOffs` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `sandwichHolidays` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `AttendanceRequest` ADD COLUMN `sandwichWeeklyOffs` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `sandwichHolidays` BOOLEAN NOT NULL DEFAULT false;

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), 'd8656fc3a12cd84ed3a0c673b84ddd1ac655b14e55fd3cde0300ee195b3453d0', NOW(3),
   '20261207120000_leave_sandwich', NULL, NULL, NOW(3), 1);
```

## After deploying

1. **Settings → Leave types**: if your company follows the sandwich rule for some types (for
   example Loss of Pay or Casual Leave), edit each one and switch on the days to count.
2. **Payroll**: recalculate any month that isn't locked yet, so it picks up the corrected days.
