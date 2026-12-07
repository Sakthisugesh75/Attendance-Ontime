import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { AUDIT_EXPORT_COLUMNS, exportAudit } from "@/components/audit/audit-query";
import { actionLabel, entityLabel } from "@/components/audit/audit-readable";
import { parseAuditParams, toCsv, type AuditParams } from "@/components/audit/audit-utils";
import { writeAudit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { routeUser } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { formatDate, formatTime, istDate } from "@/lib/time";

/**
 * The audit log for the current filters, in plain words: an Excel file by default (readable
 * columns, wrapped "What changed", frozen header and filters), or CSV with `?format=csv`.
 * Needs audit.view (middleware skips /api).
 */
export async function GET(req: NextRequest) {
  const res = await routeUser("audit.view");
  if ("status" in res) return NextResponse.json({ error: res.status === 401 ? "Sign in first." : "Forbidden" }, { status: res.status });
  // Someone who still has to change their password can't use anything else yet.
  if ((await auth())?.user?.mustChangePassword) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const params = parseAuditParams(Object.fromEntries(req.nextUrl.searchParams));
  const csv = req.nextUrl.searchParams.get("format") === "csv";
  const rows = await exportAudit(params);
  const filters = Object.fromEntries(Object.entries(params).filter(([k, v]) => k !== "page" && v !== undefined));
  await writeAudit({ actorId: res.user.id, action: "EXPORT", entity: "AuditLog", after: { rows: rows.length, filters, format: csv ? "csv" : "xlsx" } });

  const name = `audit-log-${istDate()}`;
  const headers = AUDIT_EXPORT_COLUMNS.map((c) => c.header);
  if (csv) {
    // BOM so Excel opens UTF-8 (₹, Tamil names) correctly.
    return new NextResponse("﻿" + toCsv([headers, ...rows]), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" },
    });
  }

  const company = (await getSetting("company")).name;
  const wb = new ExcelJS.Workbook();
  wb.creator = company;
  wb.created = new Date();
  const ws = wb.addWorksheet("Audit log", { pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });

  const grey = { argb: "FF6B685F" };
  ws.getCell(1, 1).value = company;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.getCell(2, 1).value = "Audit log";
  ws.getCell(2, 1).font = { bold: true, size: 12 };
  ws.getCell(3, 1).value = `${await filterLine(params)} · ${rows.length} ${rows.length === 1 ? "entry" : "entries"} · Generated ${formatDate(istDate())}, ${formatTime(new Date())} IST`;
  ws.getCell(3, 1).font = { size: 10, color: grey };
  const H = 5;

  const head = ws.getRow(H);
  AUDIT_EXPORT_COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECE9E1" } };
    cell.border = { bottom: { style: "thin", color: { argb: "FFB5B1A6" } } };
    cell.alignment = { vertical: "middle" };
    ws.getColumn(i + 1).width = c.width;
  });
  const wrapCols = new Set(["What changed", "Reason", "Email"]);
  rows.forEach((r, ri) => {
    const row = ws.getRow(H + 1 + ri);
    r.forEach((v, i) => {
      const cell = row.getCell(i + 1);
      cell.value = v;
      cell.alignment = { vertical: "top", wrapText: wrapCols.has(AUDIT_EXPORT_COLUMNS[i]!.header) };
      if (AUDIT_EXPORT_COLUMNS[i]!.header === "Entry") cell.alignment = { vertical: "top", horizontal: "right" };
    });
    row.border = { bottom: { style: "hair", color: { argb: "FFD9D5CB" } } };
  });
  ws.views = [{ state: "frozen", ySplit: H }];
  ws.autoFilter = { from: { row: H, column: 1 }, to: { row: H, column: AUDIT_EXPORT_COLUMNS.length } };

  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

/** "01 Dec 2026 – 03 Dec 2026 · Person: Rahul · Action: Approved" (or "All dates"). */
async function filterLine(p: AuditParams): Promise<string> {
  const parts = [p.from || p.to ? `${p.from ? formatDate(p.from) : "Start"} – ${p.to ? formatDate(p.to) : "today"}` : "All dates"];
  if (p.actor === "system") parts.push("Person: System");
  else if (p.actor) {
    const u = await prisma.user.findUnique({ where: { id: Number(p.actor) }, select: { name: true, email: true, employee: { select: { fullName: true } } } });
    parts.push(`Person: ${u?.employee?.fullName || u?.name || u?.email || `#${p.actor}`}`);
  }
  if (p.entity) parts.push(`Record: ${entityLabel(p.entity)}`);
  if (p.action) parts.push(`Action: ${actionLabel(p.action)}`);
  if (p.q) parts.push(`Search: ${p.q}`);
  return parts.join(" · ");
}
