// Puts a built Android app into the website, so the download buttons on /app, the sign-in page
// and the dashboard give it straight to staff, and installed apps are offered the update.
// The file goes to downloads/android/ (git-ignored); the deploy bundle (npm run bundle) carries it
// to the server. Nothing to upload in Settings.
//
//   npm run publish:apk                       newest .apk in native-app/dist (npm run bundle:android)
//   npm run publish:apk -- C:/b/app/dist/x.apk  a specific file (e.g. built in the short folder)
//
// The site reads the version from the file and checks it: test builds, other apps and builds that
// talk to a local address (unless the site itself runs on this computer) are not offered to staff;
// Settings → Mobile app shows why.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";

const site = path.resolve(import.meta.dirname, "..");
const target = path.join(site, "downloads", "android", "attendance-desk.apk");

const newest = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith(".apk"))
        .map((f) => path.join(dir, f))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
    : undefined;

const given = process.argv[2] ? path.resolve(process.argv[2]) : null;
const apk = given ?? newest(path.join(site, "native-app", "dist"));
if (!apk || !existsSync(apk)) {
  console.error("No app file found. Build it (npm run bundle:android in native-app), or pass the .apk's path: npm run publish:apk -- path/to/app.apk");
  process.exit(1);
}
const buf = readFileSync(apk);
if (buf.subarray(0, 4).toString("binary") !== "PK\x03\x04") {
  console.error(`${apk} isn't an Android app file (.apk).`);
  process.exit(1);
}

mkdirSync(path.dirname(target), { recursive: true });
// Copy then rename, so a download in progress never gets half a file.
copyFileSync(apk, `${target}.new`);
renameSync(`${target}.new`, target);
console.log(`Published ${apk} (${(buf.length / 1024 / 1024).toFixed(1)} MB). Check it in Settings → Mobile app; deploy the site to put it live.`);
