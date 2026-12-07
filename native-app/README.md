# Attendance Desk · Android app

The native app for Attendance Desk (Expo SDK 58 / React Native, TypeScript). It talks only to the
website's API under `/api/mobile/v1`, so every rule of the website applies unchanged: roles,
team and branch reach, office-only access, office Wi-Fi, approvals and the server clock.

What it does natively: sign-in, fingerprint unlock, the Today card with slide-to-punch (fingerprint,
location, mock-location check, selfie), my attendance, requests (all five types, with attachments),
approvals, daily reports, notifications and password change. HR pages (employees, muster, reports,
settings…) open on the website in the browser.

## Security model

- **One phone per employee.** Sign-in registers the phone (its Android ID). Another phone is refused
  until HR clicks **Reset phone** (Access & roles → ⋯ on the person, or their account page).
  Signing out keeps the phone registered, so a password handed to a colleague doesn't move the account.
- **Tokens:** a 15-minute access token (in memory) and a 60-day refresh token in the Android Keystore
  (`expo-secure-store`), rotated on every use.
  A password change, "sign out everywhere" or disabled sign-in ends the app session on its next call.
- **The phone's own key** (`modules/device-key`): each sign-in makes a new P-256 key inside the phone's
  StrongBox chip or secure area; it can't be copied out. Every token refresh and every change (punch,
  request, approval, report…) is signed with it, so tokens copied to another device or a script are
  useless, and a token used without the phone's signature signs that phone out and is logged.
  The key's hardware certificate (key attestation, for the server's one-time challenge) shows the server
  whether it is really in secure hardware, made by the official app, on a phone with a locked
  bootloader (not rooted). HR sees the result on the person's account; `MOBILE_ATTESTATION=require`
  refuses phones that fail (see `.env.example`).
- **Punch:** slide → fingerprint (when the phone has one) → location (only when the company checks it
  and the phone isn't on the office Wi-Fi) → selfie (if the company asks) → the server decides.
  Locations from mock-location apps are refused and logged.
- Release builds talk https only; `allowBackup` is off; no analytics or third-party SDKs.

## Run it on a phone or emulator (development)

```bash
cd native-app
npm install
# The website running locally on port 6001; the emulator reaches your computer at 10.0.2.2
ATTENDANCE_API_URL=http://10.0.2.2:6001 npx expo run:android
```

A real phone on the same Wi-Fi: use your computer's address, e.g. `http://192.168.1.20:6001`.
A phone on USB debugging: `adb reverse tcp:6001 tcp:6001` and `adb reverse tcp:8081 tcp:8081`, then use
`http://localhost:6001`.
Checks: `npm run typecheck`, `npx expo lint`.

**Windows: build from a short folder.** Native builds fail with "path too long" (CMake/ninja, 260
characters) from a deep folder. A `subst` drive doesn't help (Node resolves it back to the real path
and Gradle then refuses the mixed roots). Copy the app to a short real folder and build there; Metro
can keep running from the project folder:

```powershell
$s = "E:\WAMP\www\Attendance-Ontime\native-app"   # full paths: a bare /XD name also skips folders inside node_modules
robocopy $s C:\b\app /MIR /XD "$s\android" "$s\.expo" "$s\dist"
cd C:\b\app; npx expo prebuild --platform android --clean --no-install
cd android; .\gradlew.bat assembleDebug -PreactNativeArchitectures=arm64-v8a
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

**Feel the real speed (local preview).** A debug build runs unminified JavaScript from Metro and the
website's `next dev` compiles each route on first use, so both feel far slower than the real thing.
For a true test, serve the website's production build (`npx next build && npx next start -p 6007`,
then `adb reverse tcp:6005 tcp:6007`) and build a release APK pointed at
`ATTENDANCE_API_URL=http://localhost:6005` (`gradlew assembleRelease` in the short folder). Plain http
is allowed in a release build only for `localhost`, `127.0.0.1` or `10.0.2.2` (this computer over USB
or the emulator); without an upload key it is signed with the debug key, so it installs over the debug
app. Code changes then need a rebuild (no Metro).

## Build for the Play Store (no Expo account needed)

Needs Android Studio's JDK and SDK (found automatically on Windows).

```bash
cd native-app
node scripts/build-android.mjs --make-key        # once: makes upload.keystore + keystore.properties
ATTENDANCE_API_URL=https://attendance.example.com APP_VERSION=1.0.0 VERSION_CODE=1 npm run bundle:android
```

Output in `native-app/dist/`: the `.aab` for Play Console and an `.apk` for direct installs.
The `.apk` is also put into the website (`downloads/android/`, set `SITE_DIR` to the website folder
when building from a short copy), so the **Download the Android app** buttons on the sign-in page,
the dashboard and `/app` offer it straight away; deploy the website to put it live. To add an
`.apk` by hand: `npm run publish:apk -- path/to/app.apk` in the website folder.
**Back up `upload.keystore` and `keystore.properties` privately** (they are git-ignored). Raise
`VERSION_CODE` by one for every upload. Optional: `APP_ID` (default `com.attendancedesk.app`,
can't change after the first upload) and `APP_NAME`.

## Play Console checklist

- **App category:** Business. **Contains ads:** No. **Target audience:** 18+ (workplace app).
- **Privacy policy URL:** `https://<your-site>/privacy` (public page on the website).
- **App access:** give Google a test login (an employee account on your site) and say the phone
  must be reset by HR after their review so the real employee can use it.
- **Permissions:** location (fine, while in use: confirm the person is at the office when punching),
  camera (punch selfie when the company asks), biometric (unlock and confirm punches). No background location.
- **Data safety form:**

| Data type | Collected | Shared | Why | Optional |
|---|---|---|---|---|
| Name, email, phone, user IDs | Yes | No | App functionality, account management | No |
| Precise location | Yes | No | App functionality (punch at the office) | Yes (needed only when the company checks location) |
| Photos (selfie) | Yes | No | App functionality (punch proof) | Yes (only if the company asks) |
| Files (request attachments) | Yes | No | App functionality | Yes |
| Other user content (reports, request reasons) | Yes | No | App functionality | No |
| App activity (punches, sign-ins) | Yes | No | App functionality, security | No |
| Device or other IDs (Android ID) | Yes | No | Security (one phone per person) | No |

  Data is encrypted in transit: **Yes**. Users can request deletion: **Yes** (through their HR team).

## Not yet included

- Push notifications (needs a Firebase project): the app shows notifications when opened.
- iOS build (needs a Mac or Expo's cloud build).
