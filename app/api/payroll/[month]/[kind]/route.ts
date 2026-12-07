import type ExcelJS from "exceljs";
import { bankWorkbook, registerWorkbook } from "@/lib/payroll/exports";
import { payslipPdf } from "@/lib/payroll/payslip-pdf";
import { monthPayslips } from "@/lib/payroll/queries";
import { ecrText, esiWorkbook, lwfWorkbook, ptWorkbook, statutoryWorkbook, tdsWorkbook } from "@/lib/payroll/statutory-exports";
import { prisma } from "@/lib/prisma";
import { exportHeader, fileResponse, XLSX_TYPE } from "@/lib/reports/export";
import { routeUser, scopeEmployeeIds } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { monthDates, monthLabel } from "@/lib/time";
import { monthSchema } from "@/lib/validations/payroll";

export const dynamic = "force-dynamic";

const KINDS = ["register", "bank", "payslips", "ecr", "esi", "pt", "lwf", "tds", "statutory"] as const;

/** Last working day (YYYY-MM-DD) of the people who left, for the ESIC sheet. */
async function exitDates(ids: number[]): Promise<Record<number, string>> {
  const rows = await prisma.employee.findMany({ where: { id: { in: ids }, exitDate: { not: null } }, select: { id: true, exitDate: true } });
  return Object.fromEntries(rows.map((r) => [r.id, r.exitDate!.toISOString().slice(0, 10)]));
}

/**
 * GET /api/payroll/<YYYY-MM>/<kind> (payroll.manage; only people in reach)
 * register = payroll register Excel · bank = bank transfer list Excel · payslips = every payslip as one PDF.
 * Government files: ecr = EPFO ECR 2.0 text · esi = ESIC monthly contribution Excel · pt / lwf / tds =
 * professional tax, labour welfare fund and income tax registers · statutory = challan summary + all registers.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ month: string; kind: string }> }) {
  const res = await routeUser("payroll.manage");
  if ("status" in res) return new Response(res.status === 401 ? "Your session has ended. Sign in again." : "You don't have permission to do that.", { status: res.status });
  const { month, kind } = await params;
  if (!monthSchema.safeParse(month).success || !(KINDS as readonly string[]).includes(kind)) return new Response("Not found", { status: 404 });

  try {
    const reach = await scopeEmployeeIds(res.user);
    const data = await monthPayslips(month, reach);
    if (!data || !data.slips.length) return new Response(`There are no payslips for ${monthLabel(month)}.`, { status: 404 });
    const dates = monthDates(month);
    const draft = data.status === "DRAFT" ? " (draft)" : "";
    const views = data.slips.map((s) => s.view);
    const xlsx = async (wb: ExcelJS.Workbook, name: string) => fileResponse(await wb.xlsx.writeBuffer(), XLSX_TYPE, `${name}_${month}.xlsx`);

    if (kind === "payslips") {
      const header = await exportHeader("Payslip", dates[0]!, dates.at(-1)!);
      const pdf = await payslipPdf(header, views);
      return fileResponse(pdf, "application/pdf", `payslips_${month}.pdf`);
    }
    if (kind === "bank") {
      const header = await exportHeader(`Bank transfer list · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      // Today's bank details (the payment goes out now), falling back to what the payslip printed.
      const wb = bankWorkbook(
        header,
        data.slips.map(({ view, payInfo }) => ({
          name: view.details.name,
          code: view.details.code,
          bankName: payInfo?.bankName ?? view.details.bankName,
          accountNumber: payInfo?.accountNumber ?? view.details.accountNumber,
          ifsc: payInfo?.ifsc ?? view.details.ifsc,
          net: view.net,
        })),
      );
      return xlsx(wb, "bank-transfer");
    }
    if (kind === "ecr") {
      const { text, rows } = ecrText(views);
      if (!rows.length) return new Response(`No one with PF and a UAN on the ${monthLabel(month)} payslips.`, { status: 404 });
      // People left out (no UAN) are listed in the PF sheet of the statutory workbook.
      return fileResponse(Buffer.from(text, "utf8"), "text/plain; charset=utf-8", `pf-ecr_${month}.txt`);
    }
    if (kind === "register") {
      const header = await exportHeader(`Payroll register · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      return xlsx(registerWorkbook(header, views), "payroll-register");
    }

    const rules = await getSetting("statutory");
    const state = rules.defaultState;
    if (kind === "esi") {
      const header = await exportHeader(`ESI · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      return xlsx(esiWorkbook(header, views, month, await exitDates(views.map((v) => v.employeeId))), "esi-contribution");
    }
    if (kind === "pt") {
      const header = await exportHeader(`Professional tax · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      return xlsx(ptWorkbook(header, views, state), "professional-tax");
    }
    if (kind === "lwf") {
      const header = await exportHeader(`Labour welfare fund · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      return xlsx(lwfWorkbook(header, views, state), "labour-welfare-fund");
    }
    if (kind === "tds") {
      const header = await exportHeader(`Income tax (TDS) · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
      return xlsx(tdsWorkbook(header, views), "tds-register");
    }
    const header = await exportHeader(`Government payments · ${monthLabel(month)}${draft}`, dates[0]!, dates.at(-1)!);
    const wb = statutoryWorkbook(header, views, { month, regs: rules.employer, defaultState: state, exits: await exitDates(views.map((v) => v.employeeId)) });
    return xlsx(wb, "statutory");
  } catch (err) {
    console.error("payroll export failed", month, kind, err);
    return new Response("Could not create the file. Try again.", { status: 500 });
  }
}
