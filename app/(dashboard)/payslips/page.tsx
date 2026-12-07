import { ReceiptIndianRupee } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page-header";
import { MyPayslips } from "@/components/payroll/my-payslips";
import { myPayslips } from "@/lib/payroll/queries";
import { requireUser } from "@/lib/session";
import { getSetting } from "@/lib/settings";

export const metadata = { title: "My payslips" };

export default async function PayslipsPage() {
  const user = await requireUser();
  if (!user.employeeId) {
    return (
      <div className="space-y-6">
        <PageHeader title="My payslips" />
        <Panel>
          <EmptyState icon={ReceiptIndianRupee} title="Not linked to an employee record">
            Ask HR to link your sign-in to your employee record to see your payslips.
          </EmptyState>
        </Panel>
      </div>
    );
  }
  // Only months HR has locked; never drafts.
  const [slips, rules] = await Promise.all([myPayslips(user.employeeId), getSetting("statutory")]);
  return <MyPayslips slips={slips} registrations={rules.employer} />;
}
