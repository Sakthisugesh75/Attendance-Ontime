/**
 * Packs the app into one file for uploading to a server:  npm run bundle
 * Output: Attendance-private/exports/attendance-deploy.tgz (code only: no node_modules, builds, tests, .env or uploads).
 */
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { privateDir } from "./private-dir.mjs";

// --cpanel: also packs the production build (.next, minus its cache), because shared hosting has
// too little memory to build there. Run through `npm run bundle:cpanel`, which builds first.
const cpanel = process.argv.includes("--cpanel");
const out = path.join(privateDir("exports"), cpanel ? "attendance-cpanel.tgz" : "attendance-deploy.tgz");
// Left out wherever they appear (any folder).
const anywhere = [
  "node_modules", ".next-*", ".env", ".env.local", ".serve.lock", "tsconfig.tsbuildinfo", ".q-tmp.cjs", ".agents", ".claude", "skills-lock.json", ".git",
  // Safety net: no signing key or keystore anywhere in the bundle, whatever folder it sits in.
  "*.keystore", "*.jks", "keystore.properties", "google-services.json",
];
// Left out ONLY at the project's top level. tar matches an unanchored name in every folder: the old
// "./mobile" entry also dropped app/api/mobile and lib/mobile, i.e. the whole phone-app API.
const topLevel = [
  ...(cpanel ? [".next/cache", ".next/trace"] : [".next"]), "test-results", "playwright-report", "storage", "backups", "docs",
  "tests", "CLAUDE.md", "DESIGN.md",
  // The old app shell, and the phone app's source and Android build: the website never uses them (its
  // own build is in downloads/android). They also hold the app's SIGNING KEY, which must never reach a server.
  "mobile", "native-app",
];
const win = process.platform === "win32";
// Windows' bsdtar anchors a pattern with "^"; GNU tar with --anchored (applies to the excludes after it).
const anchored = win ? topLevel.flatMap((p) => ["--exclude", `^./${p}`]) : ["--anchored", ...topLevel.flatMap((p) => ["--exclude", `./${p}`])];
const args = [...(win ? ["--no-fflags", "--no-xattrs"] : []), "-czf", out, ...anywhere.flatMap((e) => ["--exclude", e]), ...anchored, "."];
// Windows: use the built-in bsdtar (GNU tar from Git Bash reads "C:…" as a remote host).
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const res = spawnSync(tar, args, { stdio: "inherit" });
if (res.status !== 0) process.exit(res.status ?? 1);
console.log(`\n✔  ${out}  (${(statSync(out).size / 1024 / 1024).toFixed(1)} MB)`);
console.log(
  cpanel
    ? "   cPanel: upload it with File Manager into the app folder (e.g. ~/attendance) and Extract it there.\n"
    : "   Upload it to the server and unpack:  mkdir -p ~/attendance && tar -xzf attendance-deploy.tgz -C ~/attendance\n",
);
