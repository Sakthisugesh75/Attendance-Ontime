# Scheduled jobs on cPanel

The app needs a few jobs to run on a clock. The most important is **close the day**. Every night it
stores each day's final status: absent, holiday, weekly off, and **missing punch-out** for anyone
who punched in but never out. Without it, days stay as they were when the person punched in. A
day with no punch-out then still shows "Present", and absences are never recorded.

## 1. Set the secret

1. In cPanel, open **Setup Node.js App** and edit the app.
2. Add an environment variable `CRON_SECRET` with a long random value of 40 or more letters and
   digits. A password generator works. Keep it private.
3. Click **Save**, then **Restart**.

## 2. Add the cron jobs

1. Open **cPanel → Cron Jobs**.
2. In each command, replace `YOUR-DOMAIN` with your site address and `YOUR-SECRET` with the value
   from step 1.
3. Add one job per row, using **Common Settings → Custom**.

The minute and hour below assume the **server clock is UTC**, which is usual for cPanel hosts. To
check, the time shown at the top of the Cron Jobs page is the server clock. If it shows Indian
time, use the "If the server is on IST" column instead.

| Job | Minute | Hour (UTC) | If the server is on IST | Command |
|---|---|---|---|---|
| Close the day (11:59 PM IST) | `29` | `18` | `59` · `23` | `curl -fsS -m 120 -H "Authorization: Bearer YOUR-SECRET" https://YOUR-DOMAIN/api/cron/close-day >/dev/null` |
| Not punched in alert (10:30 AM IST) | `0` | `5` | `30` · `10` | `curl -fsS -m 120 -H "Authorization: Bearer YOUR-SECRET" https://YOUR-DOMAIN/api/cron/daily-summary >/dev/null` |
| Daily report reminder (6:30 PM IST) | `0` | `13` | `30` · `18` | `curl -fsS -m 120 -H "Authorization: Bearer YOUR-SECRET" https://YOUR-DOMAIN/api/cron/report-reminder >/dev/null` |
| Birthdays & anniversaries (9:00 AM IST) | `30` | `3` | `0` · `9` | `curl -fsS -m 120 -H "Authorization: Bearer YOUR-SECRET" https://YOUR-DOMAIN/api/cron/celebrations >/dev/null` |
| In-app backup (2:30 AM IST) | `0` | `21` | `30` · `2` | `curl -fsS -m 120 -H "Authorization: Bearer YOUR-SECRET" https://YOUR-DOMAIN/api/cron/backup >/dev/null` |

For every row, set Day, Month and Weekday to `*`.

## 3. Fix the days that were never closed

Close-day can be re-run for past dates. Run this once for every day since the app went live. You can
use the cPanel **Terminal**, or any computer with `curl`. Change the dates to your own:

```
curl -H "Authorization: Bearer YOUR-SECRET" "https://YOUR-DOMAIN/api/cron/close-day?date=2026-11-27"
curl -H "Authorization: Bearer YOUR-SECRET" "https://YOUR-DOMAIN/api/cron/close-day?date=2026-11-28"
curl -H "Authorization: Bearer YOUR-SECRET" "https://YOUR-DOMAIN/api/cron/close-day?date=2026-11-30"
```

Each call answers with something like `{"date":"2026-11-28","processed":7,"missingPunchOut":[12]}`.
It also notifies anyone with a missing punch-out for that day. A reply of `Unauthorized` means the
secret in the command doesn't match the one in step 1.

## Check it works

The next morning, open **Muster roll**. Yesterday should show final statuses. Anyone who forgot to
punch out shows **M** (missing punch-out) instead of Present.
