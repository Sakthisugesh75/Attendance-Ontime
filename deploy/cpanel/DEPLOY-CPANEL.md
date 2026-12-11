# Deploy on cPanel / CloudLinux (Setup Node.js App)

Target: **https://attendance.bharatreselling.com**. The build happens on your PC, because shared hosting
has too little memory to run `next build`. The server only installs packages and runs `app.js`
through Phusion Passenger.

## 0. Build on your PC

```powershell
npm run bundle:cpanel
```

You get two files in `Attendance-private\exports\`:

- `attendance-cpanel.tgz`: code and production build (no `node_modules`, no `.env`)
- `attendance.env.production`: the server `.env`, with `AUTH_SECRET` and `CRON_SECRET` already
  generated. Keep it private.

## 1. Subdomain

cPanel → **Domains** → **Create a new domain** → `attendance.bharatreselling.com`. Untick
"Share document root" so it gets its own folder (for example `~/attendance.bharatreselling.com`).
The app code lives in a **separate** folder (`~/attendance`), not in the document root.

DNS: if bharatreselling.com uses this server's nameservers, the record is created for you.
Otherwise add an `A` record for `attendance` pointing to the server IP.

## 2. MySQL database

cPanel → **Manage My Databases**:

1. Create the database `attendance`. cPanel names it `CPUSER_attendance`.
2. Create the user `attend` with a strong password. cPanel names it `CPUSER_attend`.
3. **Add user to database** → ALL PRIVILEGES.

Fill these three values into `DATABASE_URL` in `attendance.env.production`. If the password contains
`@ : / # ?`, URL-encode them (`@` → `%40`).

## 3. Create the Node.js app

cPanel → **Setup Node.js App** → **Create application**:

| Field | Value |
|---|---|
| Node.js version | **22** (or the highest offered; at least 20.19, which Prisma 7 needs) |
| Application mode | Production |
| Application root | `attendance` |
| Application URL | `attendance.bharatreselling.com` |
| Application startup file | `app.js` |

Click **Create**, then **Stop App** for now. At the top of the page, copy the command
`source /home/CPUSER/nodevenv/attendance/20/bin/activate && cd /home/CPUSER/attendance`.

## 4. Upload the files

cPanel → **File Manager** → open `~/attendance`:

1. Delete the placeholder `app.js` that cPanel created.
2. **Upload** `attendance-cpanel.tgz`, right-click it → **Extract**, then delete the `.tgz`.
3. Upload `attendance.env.production` and **rename it to `.env`**. Tick *Settings → Show hidden
   files* to see it.
4. Create an empty folder named `storage`. Photos, selfies and imports are saved there.

## 5. Install, create tables, add first data

cPanel → **Terminal** (or SSH). Paste the command you copied in step 3, then run:

```bash
npm install                 # also prepares the Prisma client (postinstall: prisma generate)
npx prisma migrate deploy   # creates all tables
npx prisma db seed          # demo company + admin/admin (wipes the database: run once only)
```

If `npm install` gets killed for memory, run `npm install --omit=dev` instead. Then skip the seed and
import an SQL file instead: on your PC, start WAMP and run `npm run export-db`, then import the
`attendance-db-<date>.sql` file in **phpMyAdmin**. Its table names are already Linux-correct.

Back in **Setup Node.js App**, click **Start App** (or **Restart**). Open
https://attendance.bharatreselling.com and sign in with `admin` / `admin`.

## 6. Secure it immediately

- Change the `admin` password, and those of all seeded users (`hr@example.com`, employees). Or remove
  the demo employees and add real ones.
- Settings → Company: set the real name, address and logo.
- **SSL:** cPanel → **SSL/TLS Status** → *Run AutoSSL* for the subdomain. HTTPS is required for
  installing the app on phones, for location and for the camera.

## 7. Scheduled jobs (cron)

cPanel → **Cron Jobs**. First check the server's timezone. The times below are for a **UTC** server
clock, with the IST time in each comment. Replace `SECRET` with `CRON_SECRET` from `.env`.

```
30 3 * * *  curl -fsS -m 120 -H "Authorization: Bearer SECRET" https://attendance.bharatreselling.com/api/cron/celebrations    >/dev/null   # 9:00 AM IST
0 5 * * *   curl -fsS -m 120 -H "Authorization: Bearer SECRET" https://attendance.bharatreselling.com/api/cron/daily-summary   >/dev/null   # 10:30 AM IST
0 13 * * *  curl -fsS -m 120 -H "Authorization: Bearer SECRET" https://attendance.bharatreselling.com/api/cron/report-reminder >/dev/null   # 6:30 PM IST
29 18 * * * curl -fsS -m 120 -H "Authorization: Bearer SECRET" https://attendance.bharatreselling.com/api/cron/close-day       >/dev/null   # 11:59 PM IST
30 0 * * *  curl -fsS -m 120 -H "Authorization: Bearer SECRET" https://attendance.bharatreselling.com/api/cron/tasks           >/dev/null   # 6:00 AM IST
```

If the server clock is IST, use `0 9`, `30 10`, `30 18`, `59 23` and `0 6` instead.

**Recurring tasks** (`/api/cron/tasks`): gives every recurring task due today (every day, a weekday
each week or a day each month), tells the person and moves it on to its next day. Running it twice
on the same day is safe: each recurring task is given once per day. If the job missed some days, it
gives one task (not one per missed day). Recurring tasks whose person has left are paused and their
creator is told.

## Updating later

1. On your PC, run `npm run bundle:cpanel`.
2. Stop the app, then upload the new `.tgz` to `~/attendance` and extract it, overwriting files.
   `.env` and `storage/` are not in the bundle, so they stay untouched.
3. In Terminal, run `npm install` and then `npx prisma migrate deploy`. Do **not** seed again.
4. Restart the app.

## Troubleshooting

- **503 / "Incomplete response":** read `~/attendance/stderr.log` (Passenger log) or the log path
  shown in Setup Node.js App.
- **Prisma "Query engine not found" / wrong OpenSSL:** run `npx prisma generate` in the app's
  virtualenv and restart.
- **Table 'x.User' doesn't exist** after an SQL import: the dump came from WAMP without
  `export-db`. Re-export with `npm run export-db`.
- **Emails fail:** check `SMTP_PASS`, or set `SMTP_HOST=""` to write emails to the log instead.
