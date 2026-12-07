import { payslipPdf } from "@/lib/payroll/payslip-pdf";
import { payslipById } from "@/lib/payroll/queries";
import { exportHeader, fileResponse } from "@/lib/reports/export";
import { hasPermission, routeUser, scopeEmployeeIds } from "@/lib/session";
import { getSetting } from "@/lib/settings";
import { monthDates } from "@/lib/time";

export const dynamic = "force-dynamic";

/**
 * GET /api/payslips/<id>/pdf: one payslip as a PDF.
 * The employee gets their own payslip once the month is locked; payroll.manage gets anyone's in reach (drafts too).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const res = await routeUser();
  if ("status" in res) return new Response("Your session has ended. Sign in again.", { status: res.status });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response("Not found", { status: 404 });

  try {
    const slip = await payslipById(id);
    if (!slip) return new Response("Not found", { status: 404 });
    const user = res.user;
    const own = slip.employeeId === user.employeeId && slip.status === "LOCKED";
    let allowed = own;
    if (!allowed && hasPermission(user, "payroll.manage")) {
      const reach = await scopeEmployeeIds(user);
      allowed = reach === null || reach.includes(slip.employeeId);
    }
    // Same answer whether it doesn't exist or isn't yours.
    if (!allowed) return new Response("Not found", { status: 404 });

    const dates = monthDates(slip.month);
    const [header, rules] = await Promise.all([exportHeader("Payslip", dates[0]!, dates.at(-1)!), getSetting("statutory")]);
    const pdf = await payslipPdf(header, [slip], rules.employer);
    const who = slip.details.code.replace(/[^\w-]+/g, "") || "payslip";
    return fileResponse(pdf, "application/pdf", `payslip_${who}_${slip.month}.pdf`);
  } catch (err) {
    console.error("payslip pdf failed", id, err);
    return new Response("Could not create the file. Try again.", { status: 500 });
  }
}
