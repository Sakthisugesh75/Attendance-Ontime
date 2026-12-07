// Builds the signed Play Store bundle (.aab) and an installable .apk, locally (no Expo account).
//
//   1. Once: make the upload key   node scripts/build-android.mjs --make-key
//      (keep native-app/upload.keystore and keystore.properties safe and private: losing them
//       means asking Google to reset the upload key)
//   2. Each release:               ATTENDANCE_API_URL=https://your-site VERSION_CODE=2 npm run bundle:android
//
// Output: native-app/dist/attendance-desk-<version>-<code>.aab and .apk
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const propsFile = path.join(root, "keystore.properties");
const keystore = path.join(root, "upload.keystore");
const win = process.platform === "win32";
const javaHome = process.env.JAVA_HOME ?? (win ? "C:/Program Files/Android/Android Studio/jbr" : undefined);
const androidHome = process.env.ANDROID_HOME ?? (win ? path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk") : undefined);

if (process.argv.includes("--make-key")) {
  if (existsSync(keystore)) throw new Error("upload.keystore already exists. Keep using it.");
  const password = randomBytes(18).toString("base64url");
  execFileSync(path.join(javaHome ?? "", "bin", win ? "keytool.exe" : "keytool"), [
    "-genkeypair", "-v", "-keystore", keystore, "-alias", "upload", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
    "-storepass", password, "-keypass", password, "-dname", `CN=${process.env.APP_NAME ?? "Attendance Desk"}`,
  ], { stdio: "inherit" });
  writeFileSync(propsFile, `storeFile=upload.keystore\nstorePassword=${password}\nkeyAlias=upload\nkeyPassword=${password}\n`);
  console.log("\nMade upload.keystore and keystore.properties. Back both up somewhere private (not in git).");
  process.exit(0);
}

const api = process.env.ATTENDANCE_API_URL ?? "";
if (!/^https:\/\//.test(api)) throw new Error("Set ATTENDANCE_API_URL to the website's https address, e.g. https://attendance.example.com");
if (!existsSync(propsFile)) throw new Error("No keystore.properties. Run: node scripts/build-android.mjs --make-key");
const props = Object.fromEntries(readFileSync(propsFile, "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: androidHome,
  NODE_ENV: "production",
  ANDROID_UPLOAD_STORE_FILE: path.resolve(root, props.storeFile),
  ANDROID_UPLOAD_STORE_PASSWORD: props.storePassword,
  ANDROID_UPLOAD_KEY_ALIAS: props.keyAlias,
  ANDROID_UPLOAD_KEY_PASSWORD: props.keyPassword,
};
const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, env, stdio: "inherit", shell: win });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// CMake/ninja on Windows break past 260 characters; native modules nest deep under android/.
if (win && root.length > 30) {
  throw new Error(`Build from a short path (now ${root}). Copy it first, e.g. robocopy "${root}" C:/b/app /MIR /XD "${root}/android" "${root}/.expo" "${root}/dist", then run this again from C:/b/app (keystore.properties and upload.keystore come along).`);
}

run("npx", ["expo", "prebuild", "--platform", "android", "--clean", "--no-install"]);
// Full path: Windows shells may not look in the current folder (NoDefaultCurrentDirectoryInExePath).
const gradlew = path.join(root, "android", win ? "gradlew.bat" : "gradlew");
run(win ? `"${gradlew}"` : gradlew, ["bundleRelease", "assembleRelease", "--console=plain"], path.join(root, "android"));

const version = process.env.APP_VERSION ?? "1.0.0";
const code = process.env.VERSION_CODE ?? "1";
const dist = path.join(root, "dist");
mkdirSync(dist, { recursive: true });
const name = `attendance-desk-${version}-${code}`;
copyFileSync(path.join(root, "android/app/build/outputs/bundle/release/app-release.aab"), path.join(dist, `${name}.aab`));
copyFileSync(path.join(root, "android/app/build/outputs/apk/release/app-release.apk"), path.join(dist, `${name}.apk`));
console.log(`\nDone: dist/${name}.aab (upload to Play Console) and dist/${name}.apk (install directly).`);

// Put the .apk into the website so its download buttons offer it (SITE_DIR when building from a
// short copy such as C:/b/app; otherwise the website folder this app sits in).
const site = process.env.SITE_DIR ? path.resolve(process.env.SITE_DIR) : path.resolve(root, "..");
const publish = path.join(site, "scripts", "publish-apk.mjs");
// Quoted: the shell splits "C:\Program Files\nodejs\node.exe" at the space otherwise.
if (existsSync(publish)) run(`"${process.execPath}"`, [`"${publish}"`, `"${path.join(dist, `${name}.apk`)}"`], site);
else console.log(`To offer it on the website: npm run publish:apk -- "${path.join(dist, `${name}.apk`)}" in the website folder (or set SITE_DIR).`);
