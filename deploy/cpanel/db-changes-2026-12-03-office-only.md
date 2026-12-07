# Database changes · 03 Dec 2026 · Office-only access

This change adds the **Office only** switch for roles. People with an office-only role get their
role's full access only at their branch office. Elsewhere they can still see their own attendance,
ask for leave or WFH, fix a punch and write reports. Approved WFH or on duty frees the whole day.

It adds four empty columns. No existing data changes, and nobody is restricted until someone turns
**Office only** on for a role (Access → Roles) and the location check is on (Settings → Punching).

| Table | New column | What it holds |
|---|---|---|
| `AccessRole` | `officeOnly` | The role's Office only switch (off for every existing role) |
| `Employee` | `remoteAllowedUntil` | HR's exception: "Allow from anywhere until" this day |
| `User` | `officeOkUntil` | The last location check put them at the office until this time |
| `User` | `officeCheckedAt` | When the app last checked their location |

Run it **after** the 01 Dec approval-flow change (`db-changes-2026-12-01-approval-flow.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Office-only access: a switch on roles, an HR exception per employee and the last location check per sign-in.
ALTER TABLE `AccessRole` ADD COLUMN `officeOnly` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `Employee` ADD COLUMN `remoteAllowedUntil` DATE NULL;

ALTER TABLE `User` ADD COLUMN `officeOkUntil` DATETIME(3) NULL,
    ADD COLUMN `officeCheckedAt` DATETIME(3) NULL;

-- Record the change, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), 'b8735df671f39e0a32b55e82ccf6d0cfa8c1041d6d44774e4f166727c51668f9', NOW(3),
   '20261203100000_office_only_access', NULL, NULL, NOW(3), 1);
```

Upload the new code and run this at the same time: the new code reads these columns on every page,
so the site shows an error until both are in place.

If you deploy with `npx prisma migrate deploy` on the server, skip this file. That command runs
`prisma/migrations/20261203100000_office_only_access/migration.sql` by itself.
