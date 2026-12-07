import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

/**
 * Reads what an Android app file (.apk) says about itself, without any Android tools:
 * the version (from the compiled AndroidManifest.xml), whether it is a test (debug) build, and
 * the address it opens (from Capacitor's assets/capacitor.config.json).
 * Used to check uploads in Settings → Mobile app and to tell phones about updates.
 */
export type ApkInfo = {
  appId: string;
  versionCode: number;
  versionName: string;
  debuggable: boolean;
  /** The address the app opens (server.url in capacitor.config.json), or null if not set */
  serverUrl: string | null;
};

export class ApkReadError extends Error {}

// ---- Zip ----------------------------------------------------------------------------------

/**
 * Where the zip's bytes come from: a buffer (uploads, tests) or a file read piece by piece. The app
 * file is 40–110 MB; the website only needs its small index and two entries, so it never loads it
 * whole (loading it in the dev server ran it out of memory).
 */
type ZipSource = { size: number; read(pos: number, len: number): Buffer };

const bufferSource = (b: Buffer): ZipSource => ({ size: b.length, read: (pos, len) => b.subarray(pos, pos + len) });

/** The uncompressed bytes of one file inside the zip, or null if it isn't there. */
function zipEntry(src: ZipSource, wanted: string): Buffer | null {
  // End of central directory: in the last 22 + 64 KB bytes, signature 0x06054b50.
  const tailStart = Math.max(0, src.size - 22 - 0xffff);
  const tail = src.read(tailStart, src.size - tailStart);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ApkReadError("That isn't a valid Android app file (.apk).");
  const count = tail.readUInt16LE(eocd + 10);
  const dir = src.read(tail.readUInt32LE(eocd + 16), tail.readUInt32LE(eocd + 12));
  let p = 0;
  for (let n = 0; n < count && p + 46 <= dir.length; n++) {
    if (dir.readUInt32LE(p) !== 0x02014b50) break;
    const method = dir.readUInt16LE(p + 10);
    const compSize = dir.readUInt32LE(p + 20);
    const nameLen = dir.readUInt16LE(p + 28);
    const extraLen = dir.readUInt16LE(p + 30);
    const commentLen = dir.readUInt16LE(p + 32);
    const local = dir.readUInt32LE(p + 42);
    const name = dir.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === wanted) {
      const header = src.read(local, 30);
      const data = src.read(local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28), compSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new ApkReadError("The app file uses an unknown compression.");
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

// ---- Compiled Android XML (AXML) ------------------------------------------------------------

const RES_STRING_POOL = 0x0001;
const RES_XML_RESOURCE_MAP = 0x0180;
const RES_XML_START_ELEMENT = 0x0102;
const UTF8_FLAG = 0x100;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_BOOLEAN = 0x12;
// android:versionCode, android:versionName, android:debuggable
const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;
const ATTR_DEBUGGABLE = 0x0101000f;

function readStringPool(buf: Buffer, at: number): string[] {
  const count = buf.readUInt32LE(at + 8);
  const flags = buf.readUInt32LE(at + 16);
  const stringsStart = at + buf.readUInt32LE(at + 20);
  const utf8 = (flags & UTF8_FLAG) !== 0;
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    let p = stringsStart + buf.readUInt32LE(at + 28 + i * 4);
    if (utf8) {
      // UTF-16 length (1-2 bytes), then UTF-8 byte length (1-2 bytes), then the bytes.
      p += buf[p]! & 0x80 ? 2 : 1;
      let len = buf[p]!;
      if (len & 0x80) {
        len = ((len & 0x7f) << 8) | buf[p + 1]!;
        p += 2;
      } else p += 1;
      strings.push(buf.toString("utf8", p, p + len));
    } else {
      let len = buf.readUInt16LE(p);
      if (len & 0x8000) {
        len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p + 2);
        p += 4;
      } else p += 2;
      strings.push(buf.toString("utf16le", p, p + len * 2));
    }
  }
  return strings;
}

type Attr = { name: string; resId: number; type: number; data: number; raw: string | null };

function parseManifest(xml: Buffer) {
  let strings: string[] = [];
  let resMap: number[] = [];
  const elements: { name: string; attrs: Attr[] }[] = [];
  let p = xml.readUInt16LE(2); // skip the file header
  while (p + 8 <= xml.length) {
    const type = xml.readUInt16LE(p);
    const headerSize = xml.readUInt16LE(p + 2);
    const size = xml.readUInt32LE(p + 4);
    if (size < 8) break;
    if (type === RES_STRING_POOL) strings = readStringPool(xml, p);
    else if (type === RES_XML_RESOURCE_MAP) {
      resMap = [];
      for (let q = p + headerSize; q < p + size; q += 4) resMap.push(xml.readUInt32LE(q));
    } else if (type === RES_XML_START_ELEMENT) {
      const ext = p + headerSize;
      const name = strings[xml.readUInt32LE(ext + 4)] ?? "";
      const attrStart = xml.readUInt16LE(ext + 8);
      const attrSize = xml.readUInt16LE(ext + 10);
      const attrCount = xml.readUInt16LE(ext + 12);
      const attrs: Attr[] = [];
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        const nameIdx = xml.readUInt32LE(a + 4);
        const rawIdx = xml.readUInt32LE(a + 8);
        attrs.push({
          name: strings[nameIdx] ?? "",
          resId: resMap[nameIdx] ?? 0,
          type: xml[a + 15]!,
          data: xml.readUInt32LE(a + 16),
          raw: rawIdx !== 0xffffffff ? (strings[rawIdx] ?? null) : null,
        });
      }
      elements.push({ name, attrs });
    }
    p += size;
  }
  return { elements, strings };
}

const findAttr = (attrs: Attr[], resId: number, name: string) => attrs.find((a) => a.resId === resId || a.name === name);

export function readApk(apk: Buffer): ApkInfo {
  return readApkFrom(bufferSource(apk));
}

/** Reads an app file on disk without loading it whole. */
export function readApkFile(file: string): ApkInfo {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    return readApkFrom({
      size,
      read: (pos, len) => {
        const out = Buffer.alloc(Math.max(0, Math.min(len, size - pos)));
        let done = 0;
        while (done < out.length) {
          const n = readSync(fd, out, done, out.length - done, pos + done);
          if (!n) break;
          done += n;
        }
        return out.subarray(0, done);
      },
    });
  } finally {
    closeSync(fd);
  }
}

function readApkFrom(apk: ZipSource): ApkInfo {
  if (!(apk.size > 4 && apk.read(0, 4).readUInt32LE(0) === 0x04034b50)) throw new ApkReadError("That isn't an Android app file (.apk).");
  const manifestXml = zipEntry(apk, "AndroidManifest.xml");
  if (!manifestXml) throw new ApkReadError("That isn't an Android app file (no AndroidManifest.xml).");

  const { elements, strings } = parseManifest(manifestXml);
  const manifest = elements.find((e) => e.name === "manifest");
  const application = elements.find((e) => e.name === "application");
  if (!manifest) throw new ApkReadError("Couldn't read the app file's manifest.");

  const pkg = manifest.attrs.find((a) => a.name === "package");
  const code = findAttr(manifest.attrs, ATTR_VERSION_CODE, "versionCode");
  const name = findAttr(manifest.attrs, ATTR_VERSION_NAME, "versionName");
  const debug = application && findAttr(application.attrs, ATTR_DEBUGGABLE, "debuggable");

  const versionCode = code && (code.type === TYPE_INT_DEC || code.type === TYPE_INT_HEX) ? code.data : Number(code?.raw ?? NaN);
  const versionName = name ? (name.raw ?? (name.type === TYPE_STRING ? (strings[name.data] ?? "") : String(name.data))) : "";
  if (!Number.isInteger(versionCode) || versionCode <= 0) throw new ApkReadError("Couldn't read the app's version number.");

  // The native app (native-app/) keeps its site address in assets/app.config (extra.apiUrl);
  // the older Capacitor app in assets/capacitor.config.json (server.url).
  let serverUrl: string | null = null;
  const expo = zipEntry(apk, "assets/app.config");
  const capacitor = zipEntry(apk, "assets/capacitor.config.json");
  try {
    if (expo) serverUrl = (JSON.parse(expo.toString("utf8")) as { extra?: { apiUrl?: string } }).extra?.apiUrl ?? null;
    else if (capacitor) serverUrl = (JSON.parse(capacitor.toString("utf8")) as { server?: { url?: string } }).server?.url ?? null;
  } catch {
    serverUrl = null;
  }

  return {
    appId: pkg?.raw ?? "",
    versionCode,
    versionName: versionName || String(versionCode),
    debuggable: !!debug && debug.type === TYPE_BOOLEAN && debug.data !== 0,
    serverUrl,
  };
}

// ---- Checks --------------------------------------------------------------------------------

/** Must match android.package in native-app/app.config.ts. */
export const APP_ID = "com.attendancedesk.app";

/**
 * Why this app file can't go to staff, or null if it can. allowLocal: the site itself runs on this
 * computer, so a local preview build (talks to localhost over USB) is fine for testing.
 */
export function apkProblem(apk: { appId: string; debuggable: boolean; serverUrl: string | null }, { allowLocal = false }: { allowLocal?: boolean } = {}): string | null {
  if (apk.appId && apk.appId !== APP_ID) return `This is a different app (${apk.appId}), not the Attendance app.`;
  if (apk.debuggable) return "This is a test (debug) build. Build the release app: npm run bundle:android in native-app.";
  let url: URL | null = null;
  try {
    url = apk.serverUrl ? new URL(apk.serverUrl) : null;
  } catch {
    url = null;
  }
  if (!url) return "This app file doesn't say which site it talks to. Rebuild it with npm run bundle:android in native-app.";
  if (allowLocal && /^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/.test(url.hostname)) return null;
  if (url.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.)/.test(url.hostname) || url.hostname.endsWith(".trycloudflare.com")) {
    return `This app opens ${url.origin}, which only works on this computer or for a short time. Rebuild it with your https address (ATTENDANCE_API_URL, npm run bundle:android in native-app).`;
  }
  return null;
}
