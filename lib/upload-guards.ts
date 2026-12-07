/**
 * Checks on uploaded files before they are opened, shared by the Excel imports, backups and pictures.
 */

/** An attendance or salary sheet never comes close to this once unzipped. */
export const MAX_XLSX_UNZIPPED = 200 * 1024 * 1024;

/**
 * The total unzipped size an .xlsx (a zip file) says it holds, read from the zip's central
 * directory without unpacking anything; null when it isn't a readable zip. A small upload that
 * would unpack to gigabytes (a "zip bomb") is refused before Excel loads it into memory.
 */
export function xlsxUnzippedSize(buf: Buffer): number | null {
  // End of central directory: at the end, after an optional comment of up to 64 KB.
  const min = Math.max(0, buf.length - 22 - 0xffff);
  let end = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const entries = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) return null;
    const size = buf.readUInt32LE(at + 24);
    // 0xFFFFFFFF: a ZIP64 entry over 4 GB. No real sheet has one.
    if (size === 0xffffffff) return Number.POSITIVE_INFINITY;
    total += size;
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return total;
}

/** A message when the workbook would unpack to more than MAX_XLSX_UNZIPPED, else null. */
export function xlsxTooBig(buf: Buffer): string | null {
  const size = xlsxUnzippedSize(buf);
  if (size === null) return null; // not a zip: ExcelJS refuses it with its own message
  return size > MAX_XLSX_UNZIPPED ? "This workbook is too large once opened. Remove unused sheets or rows and try again." : null;
}

/** Whether the bytes really are the picture type the file claims (the browser's type can be anything). */
export function looksLikeImage(buf: Buffer, ext: string): boolean {
  if (ext === "png") return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === "jpg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === "webp") return buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}
