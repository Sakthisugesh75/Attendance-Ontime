# Attendance Management System

Attendance for a small office (Coimbatore, Tamil Nadu). It replaces the monthly Excel log with one-tap punch in/out, approvals and reports. All business rules run in **India Standard Time**; instants are stored in UTC.

**Stack:** Next.js 15 (App Router, Server Actions), TypeScript (strict), MySQL 8 + Prisma, Auth.js v5, Tailwind CSS v4 + shadcn/ui, Zod, Vitest, Playwright.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Project setup, Prisma schema, migrations, seed, auth + roles | ✅ Done |
| 3 | Punch in/out, `computeDayStatus()`, employee dashboard, PWA | ✅ Done |
| 2 | Employees, shifts, weekly-off policy, leave types, holidays, settings | ✅ Done |
| 4 | Leave / WFH / permission / on-duty / regularization requests + approvals | ✅ Done |
| 5 | Admin dashboard, muster roll, reports, Excel/PDF export, payroll summary | ✅ Done |
| 6 | Excel import with preview, auto-fixes, name matching and undo | ✅ Done |
| 7 | Notifications (bell + email), cron jobs, audit log, command palette | ✅ Done |
| 8 | Polish, more tests | Planned |

Phase 3 was brought forward at the owner's request.

## Run it locally

Needs Node 20.19+ (22 recommended) and MySQL 8 (WAMP's MySQL works: `root`, no password).

```bash
npm install
cp .env.example .env          # set DATABASE_URL, AUTH_SECRET (npx auth secret), CRON_SECRET
mysql -uroot -e "CREATE DATABASE attendance_next CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
npx prisma migrate deploy     # create tables
npm run db:seed               # demo data (wipes the database in DATABASE_URL)
npm run prod                  # build + start the fast production server on http://localhost:6001
# npm run dev                 # development mode: only when changing code (each page 1–7 s slower)
```

### Demo sign-ins (seed)

| Role | Username / email | Phone | Password |
|---|---|---|---|
| Super Admin | **admin** (or admin@example.com) | 9876500000 | **admin** |
| HR / Manager | hr@example.com | 9876500001 | Hr@12345 |
| Employee | anitha@example.com (also karthik, meena, praveen, divya) | 98765000xx | Employee@123 |

All people in the seed are fictional. Seeded users skip the forced password change so the demo is quick to try. Users created later by HR get `mustChangePassword` and must set their own password on first sign-in.

## Environment variables

| Name | Purpose |
|---|---|
| `DATABASE_URL` | MySQL connection string |
| `AUTH_SECRET` | Signs session tokens. Generate with `npx auth secret` |
| `AUTH_TRUST_HOST` | `true` behind a proxy / on your own server |
| `APP_URL` | Public URL, used in emails and reset links |
| `CRON_SECRET` | Bearer token required by `/api/cron/*` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Outgoing email. With `SMTP_HOST` empty, emails are printed to the server log (handy in development for reset links) |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build / server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest unit tests (`computeDayStatus`, weekly offs, IST time helpers, geofence) |
| `npm run test:e2e` | Playwright against a production build: punch in → out → history; phone sign-in; lockout; role guards; add employee → temp password → forced change → edit → remove; photo upload. Uses its own `attendance_next_test` database and your installed Chrome |
| `npm run db:seed` | Reset + seed the database in `DATABASE_URL` |

## How attendance is computed

`lib/attendance/compute-status.ts` holds `computeDayStatus()`, a pure function and the only place that decides a day's status. It is fully unit-tested. Its inputs are the punches, employment dates, the holiday, the weekly-off rule in force, the shift timing for that weekday, approved requests and any HR override. The rules, in order:

1. Before joining or after exit, the day is **NOT_JOINED / EXITED**. It never counts as absent or leave.
2. An HR override wins. Approved full-day leave gives **LEAVE**.
3. With no punch: **HOLIDAY**, then **WEEKLY_OFF**, then **WFH / ON_DUTY**. Otherwise **ABSENT** once the day is over (a day still in progress shows "Not punched in").
4. Punched in but never out: **MISSING_PUNCH_OUT** after the day ends.
5. Late means arriving after shift start + grace (default 15 min); late minutes count from the shift start.
   - Worked < 4 h: **ABSENT**. Worked < the day's full-day minimum (8 h; 7 h on the shorter Saturday): **HALF_DAY**.
   - Otherwise **LATE** or **PRESENT**.
   - An approved permission covering the gap gives **PERMISSION**.
   - Overtime is time beyond shift end + 30 min. All work on an off day is overtime.

Weekly offs are dated rules (`WeeklyOffRule`), so changing the Saturday policy never rewrites past months. The seed uses **Sunday + 2nd & 4th Saturday** from 1 Jan 2026. Presets are all working, all off, 1st & 3rd, and 2nd & 4th. Per-day custom off/working dates handle "custom per month".

## Punching

- Times come from the **server clock**; the phone's clock is never used.
- Duplicate punch-ins and punch-out before punch-in are rejected. The `(employeeId, date)` unique index also guards against double taps.
- **Geofence** (setting `geofence`): when enabled, a punch must be within the radius of the office (plus up to 100 m of GPS accuracy). An approved WFH or on-duty for the day skips the check.
- **Selfie** (setting `punch.selfieRequired`): front-camera photo, downscaled to 480 px on the phone, stored under `storage/selfies/`.

## Office-only access

- A role can be marked **Office only** (Access → Roles). Its people get the role's access only while the app places them at one of their branch offices (the same offices and radius as punching). It needs the location check on in Settings → Punching.
- Away from the office they keep the self-service parts: their own attendance, requests (leave, WFH, punch fixes), daily reports and profile. A banner explains why and offers **Check again** and **Ask for WFH**.
- The app re-checks the location every few minutes while it's open; a check at the office lasts 15 minutes. Arriving and leaving are written to the activity log.
- Never restricted: Super Admins, anyone with approved WFH or on duty today, branches without a location, and people HR allows "from anywhere until" a date on their employee record.
- The location comes from the device, so this keeps honest people honest; it is not proof.

### Office Wi-Fi

- A branch can list its office network's public addresses (Settings → Branches → **Office Wi-Fi**, one per line): an IPv4 address or range (`203.0.113.0/29`), or an IPv6 network (`2001:db8:1:2::/64`). With IPv6 every computer has its own, changing address, so the office is matched by its /64. **Add this network** fills in the network you're on now (IPv4 as is, IPv6 as its /64); it isn't offered on localhost or a private network.
- **Keeping it current:** a punch that GPS places inside an office records the network it came from (per branch, person and day, kept 7 days). When 2 or more people show the same unlisted network, admins with Company settings get a bell notification and the branch shows it with **Add** / **Ignore**. Nothing is added automatically.
- A request from one of them counts as at that office: punching needs no GPS, and office-only roles get full access with no background location check. This is how desktops and laptops punch. Phones off the Wi-Fi keep using their location.
- A branch with addresses but no location can only be reached on its Wi-Fi.
- It needs a fixed (static) public address from the office's internet provider, and the right `TRUSTED_PROXY_HOPS` (the address is read from `X-Forwarded-For`). The office address is never sent to employees' browsers.
- Punch audit entries record whether the office was recognised by its network or by location.

## Scheduled jobs

| Route | When (IST) | UTC cron | What |
|---|---|---|---|
| `GET /api/cron/daily-summary` | 10:30 AM daily | `0 5 * * *` | Finds everyone expected today who hasn't punched in (holidays, weekly offs and approved leave / WFH / on duty are excluded) and sends HR and the Super Admin one bell notification + email with the names. Sends nothing when everyone is in. Returns `{ date, expected, punchedIn, notPunchedIn[], notified }` |
| `GET /api/cron/celebrations` | 9:00 AM daily | `30 3 * * *` | Birthday and work-anniversary wishes |
| `GET /api/cron/report-reminder` | 6:30 PM daily | `0 13 * * *` | Reminds people expected to send today's daily report who haven't yet |
| `GET /api/cron/close-day` | 11:59 PM daily | `29 18 * * *` | Stores the final status for everyone employed that day (absent / holiday / weekly off). Flags open punches as **MISSING_PUNCH_OUT** and notifies the employee (with a link to the punch-fix form) and HR. Also finishes exits: people whose last working day has passed become **Exited** and their sign-in is turned off. `?date=YYYY-MM-DD` re-runs a past day |
| `GET /api/cron/backup` | 2:30 AM daily | `0 21 * * *` | Database backup |

Every call needs `Authorization: Bearer $CRON_SECRET`; without it the routes answer `401`. Emails use the branded HTML template in `lib/email-template.ts` (company name from Settings) with a plain-text part. Without `SMTP_HOST` they are printed to the server log.

- **Vercel:** `vercel.json` schedules all five. Vercel sends the `CRON_SECRET` automatically.
- **Linux server** (clock in UTC), `crontab -e`:
  ```
  30 3 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/celebrations
  0 5 * * *   curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/daily-summary
  0 13 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/report-reminder
  29 18 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/close-day
  0 21 * * *  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/backup
  ```
- **Windows (WAMP):** Task Scheduler, from an elevated Command Prompt (times are the PC's local time, IST). `curl.exe` ships with Windows 10+:
  ```bat
  schtasks /Create /SC DAILY /ST 09:00 /TN "Attendance celebrations" /TR "curl.exe -fsS -H \"Authorization: Bearer <secret>\" http://localhost:6001/api/cron/celebrations"
  schtasks /Create /SC DAILY /ST 10:30 /TN "Attendance daily summary" /TR "curl.exe -fsS -H \"Authorization: Bearer <secret>\" http://localhost:6001/api/cron/daily-summary"
  schtasks /Create /SC DAILY /ST 18:30 /TN "Attendance report reminder" /TR "curl.exe -fsS -H \"Authorization: Bearer <secret>\" http://localhost:6001/api/cron/report-reminder"
  schtasks /Create /SC DAILY /ST 23:59 /TN "Attendance close day" /TR "curl.exe -fsS -H \"Authorization: Bearer <secret>\" http://localhost:6001/api/cron/close-day"
  schtasks /Create /SC DAILY /ST 02:30 /TN "Attendance backup" /TR "curl.exe -fsS -H \"Authorization: Bearer <secret>\" http://localhost:6001/api/cron/backup"
  ```
  Run one now with `schtasks /Run /TN "Attendance daily summary"`; remove with `schtasks /Delete /TN "<name>" /F`.

## Phones over the internet (Cloudflare Tunnel)

Phones only allow installing the app, location and the camera on **https**. `npm run tunnel` puts the running app (port 6001) on a secure address with Cloudflare Tunnel, using `Attendance-private\tools\cloudflared\cloudflared.exe` (the private folder next to the project) (or `cloudflared` on the PATH).

1. Start the app: `npm run serve`. In a second window: `npm run tunnel`.
2. **Quick tunnel** (no account): prints a random `https://….trycloudflare.com` address that changes every time it starts. Fine for trying it out.
3. **Fixed address** (recommended for staff): in the Cloudflare dashboard (free account, your domain added to Cloudflare) go to Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared, add a public hostname such as `attendance.yourcompany.com` → `http://localhost:6001`, copy the token into `.env` as `CLOUDFLARE_TUNNEL_TOKEN="…"` and set `APP_URL="https://attendance.yourcompany.com"` (used in email links). `npm run tunnel` then always uses that address.

The PC must stay on with both windows open. Before going public, make sure no account still uses a default password.

## Mobile app (Android + iOS)

### Native app (`native-app/`)

The fully native Android app (Expo / React Native) for the Play Store. It signs in with the same accounts, works on one phone per employee (HR resets it from Access & roles), and punches with slide, fingerprint, location and selfie. It uses the JSON API under `/api/mobile/v1` (`app/api/mobile/v1/`, tokens in `lib/mobile/`), which runs the website's own actions, so every permission and office rule applies. Build and Play Store steps: [native-app/README.md](native-app/README.md). Public privacy policy: `/privacy`.

### Capacitor shell (`mobile/`)

`mobile/` holds the earlier app shell (Capacitor). It opens the deployed site with native location, camera, haptics, downloads through the share sheet and an offline page. Web deploys update it automatically. See [mobile/README.md](mobile/README.md) to build it.

### Browser install (PWA, fallback)

The manifest, icons and service worker are included. On a phone, open the site in Chrome or Safari and choose **Add to Home screen**. Installing requires HTTPS (localhost is exempt). The service worker only runs in production builds. Pages are always loaded live, and an offline page is shown when the network is down.

## Deploy

**AWS (recommended):** step-by-step guide in [deploy/aws/DEPLOY-AWS.md](deploy/aws/DEPLOY-AWS.md) (Lightsail, Docker, automatic https, nightly backups). `npm run bundle` packs the code and `npm run export-db` exports the data with Linux table names.

### Docker Compose

```bash
cp .env.example .env    # set AUTH_SECRET, CRON_SECRET, APP_URL; DATABASE_URL is set by compose
docker compose up -d --build
docker compose exec app npx prisma db seed   # optional demo data
```

The app runs migrations on start and listens on port 6001. Selfies and uploads persist in the `storage` volume.

### Any Node host

```bash
npm ci && npx prisma migrate deploy && npm run build && npm start
```

## Project layout

```
app/(auth)/            login, forgot-password, reset-password
app/(dashboard)/       dashboard, attendance, employees + employees/[id]
app/change-password/   forced on first sign-in
app/api/cron/          scheduled jobs (secret-protected)
app/manifest.ts, app/icons/, public/sw.js, app/offline/   PWA
components/attendance/ punch card, timeline, calendar, team view
components/layout/     sidebar, top bar, notification bell
lib/attendance/        compute-status (pure), weekly-off, service (DB), dashboard view models
lib/actions/           server actions (auth, punch, notifications); each validates with Zod and checks the role
lib/auth.ts            Auth.js: credentials, lockout (5 tries → 15 min), remember-me, live role refresh
proxy.ts               sign-in, forced password change and role gates (pages re-check on the server)
prisma/                schema, migrations, seed
tests/unit, tests/e2e  Vitest and Playwright
```

## Tamil Nadu holidays

The seed's 2026 list covers the holidays named in the brief plus Good Friday. Festival dates that follow the lunar calendar should be checked against the Tamil Nadu Government order for the year. They are editable data, not code.
