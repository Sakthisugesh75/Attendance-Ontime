import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/audit", () => ({ writeAudit: vi.fn() }));

const { networkOf } = await import("@/lib/credentials");
const { looksLikeImage, MAX_XLSX_UNZIPPED, xlsxTooBig, xlsxUnzippedSize } = await import("@/lib/upload-guards");

describe("networkOf (sign-in limits per network)", () => {
  it("keeps IPv4 addresses as they are", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf(null)).toBe("local");
  });

  it("counts a whole IPv6 /64 as one network", () => {
    expect(networkOf("2001:db8:85a3:12:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:85a3:12::/64");
    expect(networkOf("2001:db8:85a3:12::1")).toBe("2001:db8:85a3:12::/64");
    expect(networkOf("2001:0db8:85a3:0012:0:0:0:2")).toBe("2001:db8:85a3:12::/64");
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::ffff:203.0.113.7")).toBe("::ffff:203.0.113.7");
  });
});

/** A one-file zip whose directory claims `claimed` unzipped bytes. */
function zipClaiming(claimed: number) {
  const name = Buffer.from("xl/a.xml");
  const data = deflateRawSync(Buffer.alloc(16));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(claimed, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(claimed, 24);
  central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, data, central, name, end]);
}

describe("xlsx unzipped size (zip bombs)", () => {
  it("reads a real workbook's size and lets it through", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Sheet1").addRow(["Name", "In", "Out"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const size = xlsxUnzippedSize(buf);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(MAX_XLSX_UNZIPPED);
    expect(xlsxTooBig(buf)).toBeNull();
  });

  it("refuses a small file that claims to unpack to gigabytes", () => {
    expect(xlsxUnzippedSize(zipClaiming(3_000_000_000))).toBe(3_000_000_000);
    expect(xlsxTooBig(zipClaiming(3_000_000_000))).toMatch(/too large/);
    expect(xlsxTooBig(zipClaiming(0xffffffff))).toMatch(/too large/);
  });

  it("leaves files that aren't zips to the Excel reader", () => {
    expect(xlsxUnzippedSize(Buffer.from("not a zip at all, just text"))).toBeNull();
    expect(xlsxTooBig(Buffer.from("not a zip"))).toBeNull();
  });
});

describe("looksLikeImage", () => {
  it("checks the bytes, not the claimed type", () => {
    expect(looksLikeImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]), "jpg")).toBe(true);
    expect(looksLikeImage(Buffer.from("<script>alert(1)</script>"), "jpg")).toBe(false);
    expect(looksLikeImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "png")).toBe(true);
    expect(looksLikeImage(Buffer.from("RIFF0000WEBPVP8 "), "webp")).toBe(true);
    expect(looksLikeImage(Buffer.from("RIFF0000WAVEfmt "), "webp")).toBe(false);
  });
});
