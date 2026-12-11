# Database changes · 11 Dec 2026 · Phone browser rule per department and per person

Settings → Mobile app → Phone browser can now set "app only on phones" per role, per department
and per person. A person's own setting wins over their department's, which wins over their role's.

| Table | Change | Why |
|---|---|---|
| `Department` | new column `phoneWeb` (empty, yes or no) | The department's phone browser setting. Empty means each person's role decides. |
| `Employee` | new column `phoneWeb` (empty, yes or no) | One person's own setting. Empty means their department, then their role, decides. |

Nothing changes for anyone until you set a department or a person. Both columns start empty.

Run it **after** the 07 Dec changes (`db-changes-2026-12-07-mobile-nonce.md` and
`db-changes-2026-12-07-live-updates.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Phone browser rule per department and per person (empty = follow the department, then the role).
ALTER TABLE `Department` ADD COLUMN `phoneWeb` BOOLEAN NULL;
ALTER TABLE `Employee` ADD COLUMN `phoneWeb` BOOLEAN NULL;

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '6e633012630695cd2f7132f79755bacf93ab8fee473bd08903382d60944674d7', NOW(3),
   '20261211100000_phone_web_people', NULL, NULL, NOW(3), 1);
```

Run the SQL **before** you start the new website code. The new code reads these columns, and
sign-in would fail without them.
