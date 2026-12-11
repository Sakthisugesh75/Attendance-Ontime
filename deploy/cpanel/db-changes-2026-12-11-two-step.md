# Database changes · 11 Dec 2026 · Two-step sign-in for admins

Admins (Super Admins and anyone whose role has at least one permission) can now turn on two-step
sign-in for their own account from the account menu → **Sign-in security**. Once it's on, the
website and the phone app ask for a 6-digit code from an authenticator app after the password.
Each admin decides for themselves. An admin with "Manage access" can only turn it **off** for
someone who lost their phone (Access → ⋯ → Turn off two-step).

| Table | Change | Why |
|---|---|---|
| `User` | new column `twoStepSecret` (text, empty) | The authenticator key, stored encrypted with `AUTH_SECRET` |
| `User` | new column `twoStepEnabledAt` (date and time, empty) | When two-step sign-in was turned on. Empty means it's off. |
| `User` | new column `twoStepLastStep` (number, empty) | The last code used, so the same code can't be used twice |
| `User` | new column `twoStepRecovery` (JSON, empty) | Fingerprints of the unused recovery codes (the codes themselves aren't stored) |

Nothing changes for anyone until they turn it on. All four columns start empty.

Run it **after** `db-changes-2026-12-11-phone-web-people.md`.

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Two-step sign-in (authenticator app) for admin accounts. All empty = off.
ALTER TABLE `User` ADD COLUMN `twoStepSecret` VARCHAR(255) NULL,
    ADD COLUMN `twoStepEnabledAt` DATETIME(3) NULL,
    ADD COLUMN `twoStepLastStep` INTEGER NULL,
    ADD COLUMN `twoStepRecovery` JSON NULL;

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '1f55f70bee07b26c8f246bf3e9f979084fa262f483175d0fa266381fc1b60bc5', NOW(3),
   '20261211120000_two_step_sign_in', NULL, NULL, NOW(3), 1);
```

Run the SQL **before** you start the new website code. The new code reads these columns, and
sign-in would fail without them.

## Keep AUTH_SECRET the same

The authenticator keys are encrypted with `AUTH_SECRET`. If it ever changes, people with two-step
sign-in on can't use their app codes any more: they sign in with a recovery code, or a Super Admin
turns two-step off for them.

## Phone app

Admins with two-step sign-in on need the new app version to sign in on a phone (the old version
only shows a message asking them to update). Phones that are already signed in stay signed in.
