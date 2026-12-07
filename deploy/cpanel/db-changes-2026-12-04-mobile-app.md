# Database changes · 04 Dec 2026 · Mobile app sign-in

This change is for the new Attendance Desk mobile app (Android). It adds one table that records
which phone each person is signed in on. An employee can use the app on **one phone**: signing in
on a second phone is refused until HR clicks **Reset phone** (Access & roles → the person's ⋯ menu,
or their account page). This stops a colleague who knows someone's password from punching for them
from their own phone.

Accounts without an employee record (an owner or admin who never punches) may use several phones.

| Table | New table | What it holds |
|---|---|---|
| `MobileDevice` | new table | One row per phone signed in to the app: its name ("Pixel 7 · Android 15"), app version, last seen time, and a scrambled (hashed) copy of its sign-in token. No password is stored. |

Nothing changes for the website. The table stays empty until someone signs in on the app.

Run it **after** the 04 Dec office Wi-Fi change (`db-changes-2026-12-04-office-network.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- CreateTable
CREATE TABLE `MobileDevice` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `installId` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `platform` VARCHAR(10) NOT NULL,
    `appVersion` VARCHAR(20) NOT NULL DEFAULT '',
    `refreshHash` CHAR(64) NOT NULL,
    `refreshExpiresAt` DATETIME(3) NOT NULL,
    `prevRefreshHash` CHAR(64) NULL,
    `rotatedAt` DATETIME(3) NULL,
    `sessionVersion` INTEGER NOT NULL,
    `pushToken` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `revokedReason` VARCHAR(30) NULL,

    UNIQUE INDEX `MobileDevice_refreshHash_key`(`refreshHash`),
    UNIQUE INDEX `MobileDevice_prevRefreshHash_key`(`prevRefreshHash`),
    INDEX `MobileDevice_userId_revokedAt_idx`(`userId`, `revokedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MobileDevice` ADD CONSTRAINT `MobileDevice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Record the change, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '0adeff65d738d2d8748ca03459410728c7b29e3b32ff6c1bc42409c5b8b0fcae', NOW(3),
   '20261204120000_mobile_devices', NULL, NULL, NOW(3), 1);
```

Upload the new code and run this at the same time. The new code reads this table on every app
request and on the Access & roles pages, so those pages show an error until both are in place.

If you deploy with `npx prisma migrate deploy` on the server, skip this file. That command runs
`prisma/migrations/20261204120000_mobile_devices/` by itself.

## Step 2 · Phone keys (run right after the block above)

Each phone now makes its own signing key inside its secure chip when it signs in. The app signs
every change with it, so a sign-in copied off the phone doesn't work anywhere else. This adds four
columns to the same table: the phone's public key (not secret) and what its security check found.

```sql
-- AlterTable
ALTER TABLE `MobileDevice` ADD COLUMN `publicKey` VARCHAR(200) NULL,
    ADD COLUMN `keyVerified` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `keyLevel` VARCHAR(10) NULL,
    ADD COLUMN `keyNote` VARCHAR(160) NULL;

-- Record the change, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '3071b58249449fc0f43a922093cb7db436e08902f7b10f2af666ce475ad05158', NOW(3),
   '20261204130000_mobile_device_keys', NULL, NULL, NOW(3), 1);
```

With `npx prisma migrate deploy` this runs by itself (`prisma/migrations/20261204130000_mobile_device_keys/`).

## After deploying

1. Check `AUTH_SECRET` is set in the server's environment (it already is if the website signs in).
   The app's sign-in tokens are signed with a key derived from it. Changing it signs every phone out.
2. The site must be on **https**. The app refuses to send passwords over plain http.
3. Phone security check (`.env`, see `.env.example`):
   - `MOBILE_ATTESTATION=report` to start: everyone signs in and HR sees each phone's result on the
     person's account page (Access & roles → the person → **Phone check**). Switch to `require` once
     the results look right: then only the official app on an unmodified phone can sign in.
   - `ANDROID_SIGNING_CERT_SHA256`: the SHA-256 of the app signing key from Play Console → App
     integrity, and of your upload key. Without it the app's signature isn't checked.
   - Google's attestation root certificates must be in `lib/mobile/attestation-roots.ts`. Without them
     every phone shows "not confirmed" and `require` would refuse everyone.
4. `TRUSTED_PROXY_HOPS` must match the hosting: 1 on cPanel, 2 behind Cloudflare as well, 0 with
   nothing in front of Node. A wrong value lets people fake their network address.
