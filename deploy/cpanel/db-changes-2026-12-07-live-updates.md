# Database changes · 07 Dec 2026 · Live updates and push notifications

Open pages and the phone app now update by themselves within a few seconds when something changes:
a punch, a new or decided request, a notification. Phones also get push notifications once
Firebase is set up (below).

| Table | Change | Why |
|---|---|---|
| `LiveEvent` | new table | Short "something changed" signals that open pages pick up. Rows are removed automatically after 10 minutes. |

Run it **after** the phone app security change (`db-changes-2026-12-07-mobile-nonce.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- "Something changed" signals for open screens. Rows last a few minutes.
CREATE TABLE `LiveEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `topic` VARCHAR(16) NOT NULL,
    `userId` INTEGER NULL,
    `employeeId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LiveEvent_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Tell the app this change is done
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), 'eccda2dccf6c86a6d57ed1314a83f9c748257b9cb9ee5c09dcdc24003cb739e1', NOW(3),
   '20261207160000_live_event', NULL, NULL, NOW(3), 1);
```

## Check that live updates reach the browser

Live updates use one long-lived connection per open page (`/api/live`, and `/api/mobile/v1/live`
for the app). Some shared hosts hold such answers back until they end. To check after deploying:
open the dashboard in two browsers, punch in from one, and watch the other update within about
5 seconds. If it only updates after a minute, the host is buffering: the pages then fall back to
refreshing every minute, and the host's support can switch off buffering for the Node app
(LiteSpeed: "no-buffer" for `text/event-stream`; Apache: `mod_deflate` off for it).

## Push notifications (optional, free)

1. Go to the Firebase console (console.firebase.google.com) and create a project. Google Analytics isn't needed.
2. **Add an Android app** with the package name `com.attendancedesk.app` (or your `APP_ID`). Download
   **google-services.json** and put it in `native-app/` before building the app. It's kept out of git.
3. **Project settings → Service accounts → Generate new private key.** Upload that JSON file to the
   server **outside** `public_html`, for example `/home/<user>/firebase-service-account.json`.
4. In cPanel → Setup Node.js App → Environment variables, set `FIREBASE_SERVICE_ACCOUNT` to that
   path, then restart the app.
5. Build and publish the new app version. The app asks each person once whether to allow notifications.

Every notification from the bell then also arrives on the person's phone, while they're signed in
there. Set `PUSH_PREVIEW=hidden` if names and reasons shouldn't show on locked screens. The texts
then pass through Google only as "You have a new notification".

## App version check

`MOBILE_MIN_APP_BUILD` asks older apps to update. Set it to `4` once the new app (1.0.2, build 4)
is published: apps 1.0.1 and older are then asked to update, so everyone gets live updates, push
and the security fixes. Leave it empty until the new app is available for download.
