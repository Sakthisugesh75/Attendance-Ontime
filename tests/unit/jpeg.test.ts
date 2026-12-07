import { describe, expect, it } from "vitest";
import { isJpegDataUrl, jpegSize } from "@/lib/jpeg";

/** A structurally valid JPEG: SOI, APP0 (padding), SOF0 with the size, SOS, EOI. */
function jpeg(width: number, height: number, opts: { end?: boolean; sof?: boolean } = {}) {
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0, 0x00, 0x82]), Buffer.from("JFIF\0"), Buffer.alloc(0x82 - 2 - 5)]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0, 0x12, 0x34]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, opts.sof === false ? Buffer.alloc(0) : sof, sos, opts.end === false ? Buffer.alloc(0) : Buffer.from([0xff, 0xd9])]);
}
const url = (b: Buffer) => `data:image/jpeg;base64,${b.toString("base64")}`;

describe("selfie photos", () => {
  it("reads a JPEG's size", () => {
    expect(jpegSize(jpeg(480, 640))).toEqual({ width: 480, height: 640 });
  });
  it("accepts a real photo", () => {
    expect(isJpegDataUrl(url(jpeg(480, 640)))).toBe(true);
  });
  it("refuses anything else labelled as a JPEG", () => {
    expect(isJpegDataUrl(url(Buffer.from("hello, this is not an image at all".repeat(10))))).toBe(false);
    expect(isJpegDataUrl(url(jpeg(480, 640, { end: false })))).toBe(false);
    expect(isJpegDataUrl(url(jpeg(480, 640, { sof: false })))).toBe(false);
    expect(isJpegDataUrl(url(jpeg(16, 16)))).toBe(false);
    expect(isJpegDataUrl(url(jpeg(9000, 640)))).toBe(false);
    expect(isJpegDataUrl(`data:image/png;base64,${jpeg(480, 640).toString("base64")}`)).toBe(false);
    expect(isJpegDataUrl("data:image/jpeg;base64,not*base64")).toBe(false);
  });
});
