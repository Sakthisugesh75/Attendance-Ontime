/**
 * Reads a JPEG's frame size from its bytes (no dependencies; unit-tested), so a "selfie" has to be
 * a real JPEG photo, not any bytes labelled image/jpeg.
 */
export function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 125 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  // A complete file ends with the end-of-image marker (some encoders pad a few bytes after it).
  if (!buf.subarray(Math.max(0, buf.length - 16)).includes(Buffer.from([0xff, 0xd9]))) return null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1]!;
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2; // markers without a length
      continue;
    }
    // Image data or the end before any frame header: not a usable photo.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = buf.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > buf.length) return null;
    // Start-of-frame (SOF0–SOF15, except DHT, JPG and DAC): precision, height, width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8) return null;
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      return width && height ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

const PREFIX = "data:image/jpeg;base64,";

/** True for a data URL holding a real JPEG between 64 and 4096 pixels a side. */
export function isJpegDataUrl(value: string): boolean {
  if (!value.startsWith(PREFIX)) return false;
  const base64 = value.slice(PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return false;
  const size = jpegSize(Buffer.from(base64, "base64"));
  return !!size && size.width >= 64 && size.height >= 64 && size.width <= 4096 && size.height <= 4096;
}
