# Database changes · 07 Dec 2026 · App only on phones

This change lets HR and the admin choose, role by role, who must use the Android app on a phone
instead of the website in a phone browser.

| Table | Change | Why |
|---|---|---|
| `AccessRole` | new column `phoneWeb` (on for every role) | Off = people with the role can't use the website in a browser on an Android phone |
| `AccessRole` | the built-in HR role gets the new permission `mobile.manage` ("Phone app rules") | So HR can change the switch, not only the Super Admin |

Nothing changes for anyone until a role is switched to "App only". Computers, tablets and iPhones
are never affected.

Run it **after** the government payroll rules change (`db-changes-2026-12-05-payroll-statutory.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Phone browser access: a switch on roles. Off = on an Android phone, use the app (no website sign-in).
ALTER TABLE `AccessRole` ADD COLUMN `phoneWeb` BOOLEAN NOT NULL DEFAULT true;

-- "Phone app rules" (mobile.manage): the built-in HR role may choose which roles must use the app on a phone.
UPDATE `AccessRole` SET `permissions` = JSON_ARRAY_APPEND(`permissions`, '$', 'mobile.manage') WHERE `systemKey` = 'HR' AND NOT JSON_CONTAINS(`permissions`, '"mobile.manage"');

-- Tell the app these changes are done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), 'b4ec4b43c7a4830499edba8582a906dc01344d8d65eb9aa5df5dee5e7230ca94', NOW(3),
   '20261207100000_phone_web_access', NULL, NULL, NOW(3), 1),
  (UUID(), 'cfca45ed6192c65fd583cc765b6338f3bf818fc7901ccf9e3f7dc33f26b3f1d7', NOW(3),
   '20261207100100_phone_web_hr_permission', NULL, NULL, NOW(3), 1);
```

## After deploying

1. **Settings → Mobile app → Phone browser**: switch off "Website in a phone browser" for each
   role that should use the app on phones (for example Employee).
2. Make sure those people have the app first: the download link is on the same page.
3. Anyone already signed in to the website on an Android phone is sent to the app page on their
   next click, with a button to sign out of the website there.
