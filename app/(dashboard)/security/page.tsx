import { ShieldCheck } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/layout/page-header";
import { canUseTwoStep } from "@/lib/access/permissions";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { formatDate, istDate } from "@/lib/time";
import { recoveryLeft } from "@/lib/two-step";
import { TwoStepPanel } from "./two-step-panel";

export const metadata = { title: "Sign-in security" };

/** Each admin decides for themselves whether their account needs a code from an authenticator app. */
export default async function SecurityPage() {
  const user = await requireUser();
  const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { twoStepEnabledAt: true, twoStepRecovery: true } });
  const on = row.twoStepEnabledAt !== null;
  const eligible = on || canUseTwoStep(user);

  return (
    <div className="mx-auto max-w-[720px] space-y-6">
      <PageHeader title="Sign-in security" description="Keep your admin account safe, even if someone learns your password." />
      {eligible ? (
        <TwoStepPanel on={on} since={row.twoStepEnabledAt ? formatDate(istDate(row.twoStepEnabledAt)) : null} recoveryLeft={recoveryLeft(row.twoStepRecovery)} />
      ) : (
        <Panel>
          <EmptyState icon={ShieldCheck} title="Your password keeps your account safe">
            Two-step sign-in is for accounts that can see or change other people&apos;s records. Keep your password to yourself and change it if you think someone knows it.
          </EmptyState>
        </Panel>
      )}
    </div>
  );
}
