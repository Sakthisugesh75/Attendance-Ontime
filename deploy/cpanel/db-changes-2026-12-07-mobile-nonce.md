# Database changes · 07 Dec 2026 · Phone app security

This change closes gaps found in a security review of the Android app's sign-in.

| Table | Change | Why |
|---|---|---|
| `MobileNonce` | new table | Each signed request from the app and each sign-in challenge works once, even across server restarts or several server processes. A copied request can't be sent again. |

The table only holds short-lived values. Old rows are removed automatically.

Run it **after** the phone browser change (`db-changes-2026-12-07-phone-web.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- One-time values the mobile app has used (request nonces, sign-in challenges)
CREATE TABLE `MobileNonce` (
    `nonce` VARCHAR(80) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,

    INDEX `MobileNonce_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`nonce`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '8e71c76d81b6915de3921eed193a5935a124410351a5bdd638b721df8a8b4a5d', NOW(3),
   '20261207140000_mobile_nonce', NULL, NULL, NOW(3), 1);
```

## Settings in `.env` (cPanel → Setup Node.js App → Environment variables)

| Setting | What to set | Effect |
|---|---|---|
| `ANDROID_SIGNING_CERT_SHA256` | The SHA-256 of the app's signing certificate (Play Console → App integrity, or `keytool -list`) | Once set, the server checks that sign-ins come from the official app **and turns on strict checking by default**: phones whose hardware check fails can't sign in. |
| `MOBILE_ATTESTATION` | Leave empty | Empty = strict when the setting above is set, otherwise "report" (sign-in works, HR sees the phone check result). Set `report` to keep sign-ins working while you check the results first. |
| `MOBILE_REQUIRE_PAYLOAD_HASH` | Leave empty for now; set `on` once everyone has the new app | `on` = file uploads (leave proof, receipts) from older app versions are refused, because their signature doesn't cover the form. |

## After deploying

1. Publish the new app version and ask everyone to update.
2. Check **Access → a user → Activity** for "phone check" notes from a few people's sign-ins.
3. When everyone is on the new app, set `MOBILE_REQUIRE_PAYLOAD_HASH=on` and restart the app.
