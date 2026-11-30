# Attendance Desk: project review and what to build next

30 Nov 2026 · covers the web app (Next.js + MySQL) and the mobile app (`mobile/`, Capacitor).
Every gap below was checked against the code; file paths are given where it helps.

## 1. How the app is put together

One Next.js app does everything: pages, server logic (server actions) and the database (Prisma on MySQL).
The phone app opens the same website inside a native shell, so it gets every feature as soon as the
website is deployed. Access is controlled by **roles** (17 permissions) with a **reach** of everyone,
own team (follows the manager chain) or self.

| # | Module | What it does today | Main users |
|---|---|---|---|
| 1 | **Punching** | Punch in/out on the server's IST clock; office geofence (one location) and optional selfie; one-tap punch from the app's arrival notification | Every employee |
| 2 | **Attendance rules** | Works out each day's status: present, late, half day, absent, leave, holiday, weekly off, WFH, on duty, permission, overtime. Shifts per weekday with grace and thresholds; weekly-off rules by designation / department / shift / company; holidays | Automatic |
| 3 | **Muster roll** | Month grid for HR; edit a day's punches or status with a reason; bulk mark a date; see selfies and map | HR |
| 4 | **Requests** | Leave, WFH, permission (hours), on duty, punch fix; approve / reject / bulk; cancel after approval; leave balances with carry-forward and quotas by designation | Employees, managers, HR |
| 5 | **Excel import** | Bring in the old attendance sheet with a preview, name matching, undo | HR |
| 6 | **Daily work reports** | One report per day (tasks, hours, plan, blockers, custom form fields per designation); reviewer comments; reminders; history in Reports | Employees, reviewers |
| 7 | **Reports and exports** | Monthly summary, late arrivals, leave, overtime, working hours, WFH, payroll summary (payable / LOP days), daily report history; Excel and PDF; old-layout muster sheet | HR, managers |
| 8 | **Expenses** | Claims with receipt; manager then HR approval; mark paid in bulk; category limits by designation | Employees, managers, HR |
| 9 | **Assets** | Register with tags; assign, return, repair, retire; full history; shown on the employee profile | HR / admin |
| 10 | **Employees** | Add, edit, remove (soft), delete (Super Admin); sign-in creation; shift history; profile with calendar, punches, assets | HR |
| 11 | **Access and roles** | Custom roles, scopes, disable / unlock / reset password, sign out everywhere, who is online | Admin |
| 12 | **Sign-in** | Email, mobile number or username; lockout after 5 tries; forgot password by email; forced change on first sign-in | Everyone |
| 13 | **Dashboard** | Employee: punch card, stats, calendar, report and requests. HR: month KPIs, charts, "needs attention", live register | Everyone |
| 14 | **Notifications** | In-app bell plus email; pop-up reminders; announcements; birthday and work-anniversary greetings | Everyone |
| 15 | **Settings** | Company, working week, shifts, leave types, policies, punching, departments, report forms, export letterhead, Android app, backup | Admin |
| 16 | **Audit log and backup** | Who changed what, with before/after; nightly database backup (14 kept), restore with safety copy | Admin |
| 17 | **Mobile app** | Android/iOS shell; location, camera, downloads via share sheet, arrival reminder, self-update, offline page | Everyone |

There are no half-finished screens or TODO comments in the code. The gaps are features that don't exist yet.

## 2. Fix first: problems in what already exists (small jobs)

These affect correctness or security today, and each is small.

| Problem | Why it matters | Where |
|---|---|---|
| Changing or resetting your own password doesn't sign out your other devices | A stolen session stays valid after a password change | `lib/actions/auth.ts` (no `sessionVersion` bump) |
| Old password-reset links stay valid when a new one is sent, and are never cleaned up | Extra valid links in old emails | `lib/actions/auth.ts` |
| **Optional (restricted) holidays count as a day off for everyone** | Payable days and absences come out wrong | `lib/attendance/service.ts` loads all holiday types |
| **A time-limited on-duty request makes the whole day on duty** | Late/early/hours are ignored for that day | `lib/attendance/service.ts:150` |
| **Leave across 31 Dec–1 Jan is charged to the first year only** | The new year's balance is wrong | `applyDecision` in `lib/actions/requests.ts` |
| **New joiners get the full year's leave** (no pro-rating) | Over-generous balances | `lib/leave-allocation.ts` |
| HR marking a day as **Leave** in the muster doesn't pick a leave type or reduce the balance (counted as paid) | Balances and LOP drift from reality | `lib/actions/muster.ts`, `lib/reports/aggregate.ts:10` |
| Punch fixes (regularization) have no limit: any past date, any number per month | Easy to abuse | `lib/requests.ts` |
| Report, muster, expense and daily-report **exports aren't recorded** in the audit log | Can't see who downloaded staff data | `app/api/export/*` |
| An exited employee can still sign in (only punching is blocked) | Former staff keep access | `lib/actions/punch.ts:43` |
| Sign-in rate limit lives in memory (resets on restart, not shared across servers) | Weaker brute-force protection | `lib/rate-limit.ts` |

## 3. Missing features, by priority

Sizes: **S** = a day or two · **M** = about a week · **L** = several weeks.

### Priority 1: what Indian SMEs expect from an attendance app

| Feature | Size | Notes |
|---|---|---|
| **Lock a payroll month** (no edits after HR closes it; unlock needs a reason) | M | Today any past day can be edited at any time |
| **Comp-off**: working a holiday or weekly off credits a leave day that expires | M | The app already flags "worked on off day"; it just doesn't credit anything |
| **Late-mark penalty** (e.g. 3 lates = half-day LOP), configurable | S–M | Lates are counted but never affect pay |
| **Leave year April–March** (setting) and monthly accrual | S–M | Fixed to January–December today |
| **Sandwich rule** and per-leave-type limits (notice days, max days in a row) | S–M | |
| **Multi-level approval** (manager → HR, escalation if not decided in N days, deputy when a manager is on leave) | M–L | Today any one approver decides |
| **Push notifications** on the phone (approvals, reminders, announcements) | M | Needs Firebase/APNs and device tokens; also helps App Store approval |
| **Offline punch queue** in the app (records time and GPS, sends when back online, server checks it) | M | Today offline punches are refused |

### Priority 2: complete HR record and employee lifecycle

| Feature | Size | Notes |
|---|---|---|
| **Full employee record**: gender, address, emergency contact, bank, PAN/Aadhaar/UAN/ESIC, employment type, probation and confirmation date, notice period | M | Needed before payroll |
| **Document store** (offer letter, ID proofs, relieving letter) with expiry alerts and access control | L | No document storage today |
| **Self-service profile changes** with HR approval | M | Employees can only change their name today |
| **Onboarding and exit checklists**; exit workflow (resignation → notice → last day → sign-in disabled → asset return → F&F) | L | Exit is a manual status today |
| **Bulk employee import/export** (Excel) | M | |
| **Org chart** | S | Manager links already exist |
| Departments and designations picked from a list (no accidental duplicates from typos) | S | |

### Priority 3: payroll (the biggest missing module)

The app already calculates **payable days, LOP and overtime** (`payrollFigures` in `lib/reports/aggregate.ts`); it doesn't hold salaries or calculate money.

| Feature | Size |
|---|---|
| Salary structure / CTC per employee and a monthly payroll run (earnings, deductions, LOP from attendance) | L |
| Statutory: PF, ESI, Professional Tax (state slabs), TDS; ECR and challan files | L |
| Payslip PDFs, emailed and visible in the app | M |
| Salary advances and loans with EMI deduction | M |
| Expense reimbursement paid through payroll | S |

### Priority 4: operations and scale

| Feature | Size | Notes |
|---|---|---|
| **Multiple branches**: a geofence and holiday list per branch, roles limited to a branch | L | One office location today |
| **Night shifts** crossing midnight | M–L | Shifts must end the same day today |
| **Shift roster / rotation** planner | L | |
| **Breaks / several punches a day** | L | One in and one out per day today |
| **Biometric device integration** (eSSL / ZKTeco log import or push) | L | |
| Overtime approval before it counts for pay | M | |
| Optional holidays the employee chooses (pick N) | M | Also fixes the bug in section 2 |
| "Not punched in" alert per shift start instead of a fixed 10:30 AM, and catch-up if the nightly job is missed | S | |

### Priority 5: work, finance and assets

| Feature | Size |
|---|---|
| Projects and clients with timesheets from daily-report tasks; billable hours report | L |
| Task assignment from manager to employee | M |
| Performance reviews / appraisals / KPIs | L |
| Expenses: amount-based extra approval, mileage and per-diem, trip claims with several lines, monthly caps, GST fields, reminders for stuck claims | M |
| Assets: warranty and AMC dates with reminders, repair log, handover acknowledgement, export, exit clearance | S–M |
| Scheduled report emails (monthly muster / payroll summary to HR) | S |
| Dashboard trends across months, headcount and attrition, expense and asset widgets | M |
| Search across requests, assets and expenses (today: employees and pages) | S |

### Priority 6: security, data and app stores

| Feature | Size |
|---|---|
| Phone OTP for password reset (staff without email) | M |
| Two-step sign-in (OTP / authenticator) for admins; Google / Microsoft sign-in | M |
| Password policy settings (length, expiry, history) | S |
| Offsite, encrypted backups that include uploaded files, with failure alerts | M |
| DPDP Act basics: privacy notice, an employee's data export, retention and clean-up of selfies, notifications and logs | M |
| WhatsApp / SMS notifications; per-person notification preferences; email queue with retries | M |
| Announcements: audience by department or role, acknowledgement, attachments | M |
| iOS App Store release (privacy manifest, push); Play Store build without self-update, plus background-location declaration | M |
| Face match / liveness check on punch selfies; fingerprint or Face ID to open the app | L / S |

## 4. Suggested order

1. **Now (about 1 week):** everything in section 2, plus the payroll-month lock.
2. **Next (2–3 weeks):** comp-off, late-mark penalty, April–March leave year with accrual and pro-rating, sandwich rule, regularization limits, push notifications.
3. **Then (3–4 weeks):** full employee record, documents, exit workflow, multi-level approvals.
4. **Payroll (6–8 weeks):** salary structures, statutory deductions, payslips, loans, reimbursements, built on the payable-days figures that already exist.
5. **As needed:** branches, night shifts and rosters, biometric devices, projects/timesheets, appraisals.
