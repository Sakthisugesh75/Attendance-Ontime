# Database changes · 01 Dec 2026 · Approval flow

This change lets a request be approved in two steps: first the team lead, then an admin. It adds
three empty columns to the requests table, where the team lead's approval is kept while the request
waits for an admin. No existing data changes.

Run it **after** the 30 Nov branches change (`db-changes-2026-11-30-branches.md`).

Choosing who approves each request type needs no database change. That setting is saved like the
other settings, in **Settings → Policies → Approval flow**. Until someone changes it there:
- **Work from home** is approved by an **admin only**.
- **Leave, permission, on duty and punch fixes** work as before: the team lead or an admin approves them.

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Two-step approvals: the team lead's approval is kept while the request waits for an admin.
ALTER TABLE `AttendanceRequest` ADD COLUMN `firstApproverId` INTEGER NULL,
    ADD COLUMN `firstApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `firstComment` VARCHAR(500) NULL;

ALTER TABLE `AttendanceRequest` ADD CONSTRAINT `AttendanceRequest_firstApproverId_fkey` FOREIGN KEY (`firstApproverId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Record the change, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '75fc64f07c6e0615e85de0c084c457c1f6d11865f725b87921d2b829d87eb0fe', NOW(3),
   '20261201100000_two_step_approvals', NULL, NULL, NOW(3), 1);
```

If you deploy with `npx prisma migrate deploy` on the server, skip this file. That command runs
`prisma/migrations/20261201100000_two_step_approvals/migration.sql` by itself.

**Upload the new app code and run this SQL together.** The new code reads these columns, so the
Requests page shows an error until both are in place.

## Check it worked

```sql
SHOW COLUMNS FROM `AttendanceRequest` LIKE 'first%';   -- 3 rows
```

Then open **Settings → Policies** in the app. The **Approval flow** card should list each request
type, with Work from home set to **Admin only**.

## Who counts as an admin, and who as a team lead

Approvers need the **Approve requests** permission. Their role's reach decides which kind of
approver they are:

| Role reaches | Counts as | Examples |
|---|---|---|
| Everyone (scope **All employees**), or the Super Admin | **Admin** | HR / Manager, Super Admin |
| Their team (scope **Team**) | **Team lead** | Team Lead |

A role limited to some branches still counts as an admin for those branches. The Approval flow card
lists the current admins and team leads. To change who is which, go to **Access & roles**.
