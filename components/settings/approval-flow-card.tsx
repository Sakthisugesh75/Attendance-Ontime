"use client";

import { ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveApprovalFlows } from "@/lib/actions/settings";
import { APPROVAL_FLOWS, FLOW_META, FLOW_TYPES, type ApprovalFlow, type ApprovalFlows } from "@/lib/approval-flow";
import { cn } from "@/lib/utils";
import { REQUEST_TYPE_META } from "@/lib/validations/requests";
import { SaveBar } from "./save-bar";
import { SettingsCard, SettingsSection } from "./section";

/** A short, plain picture of each flow, shown under the choice. */
const STEPS: Record<ApprovalFlow, string[]> = {
  ANY: ["Employee sends", "Team lead or admin decides"],
  ADMIN: ["Employee sends", "Admin decides"],
  TWO_STEP: ["Employee sends", "Team lead approves", "Admin gives final approval"],
  AUTO: ["Employee sends", "Approved straight away"],
};

/**
 * Settings → Policies → Approval flow: who approves each request type. Admins are roles that
 * reach every employee (and the Super Admin); team leads are roles that reach their team.
 */
export function ApprovalFlowCard({ approvals, approvers }: { approvals: ApprovalFlows; approvers: { admins: string[]; leads: string[] } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState<ApprovalFlows>(approvals);
  const dirty = FLOW_TYPES.some((t) => value[t] !== approvals[t]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const res = await saveApprovalFlows(value);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message);
      router.refresh();
    });
  };

  return (
    <form id="approval-flow-form" onSubmit={onSubmit} noValidate>
      <SettingsSection
        title="Approval flow"
        description="Who approves each kind of request. A change applies to new requests and to ones still waiting; decided requests stay as they are."
        aside={
          <div className="grid gap-2 text-caption text-ink-2 sm:grid-cols-2">
            <p className="flex items-start gap-2 rounded-md bg-sunken px-3 py-2">
              <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0 text-ink-3" />
              <span>
                <span className="font-medium text-ink">Admins</span> (roles that see everyone): {approvers.admins.length ? approvers.admins.join(", ") : "none yet"}
              </span>
            </p>
            <p className="flex items-start gap-2 rounded-md bg-sunken px-3 py-2">
              <Users aria-hidden className="mt-px size-3.5 shrink-0 text-ink-3" />
              <span>
                <span className="font-medium text-ink">Team leads</span> (roles that see their team): {approvers.leads.length ? approvers.leads.join(", ") : "none yet"}.{" "}
                <Link href="/access?tab=roles" className="text-ink underline underline-offset-2">
                  Change in Access &amp; roles
                </Link>
              </span>
            </p>
          </div>
        }
      >
        <SettingsCard className="p-0">
          <ul className="divide-y divide-line">
            {FLOW_TYPES.map((t) => {
              const flow = value[t];
              const changed = flow !== approvals[t];
              return (
                <li key={t} className="grid gap-3 px-4 py-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start sm:px-5">
                  <div className="flex items-center gap-2 pt-2.5">
                    <span aria-hidden className={cn("size-2 shrink-0 rounded-full", REQUEST_TYPE_META[t].dot)} />
                    <span id={`flow-${t}`} className="text-body font-medium text-ink">
                      {REQUEST_TYPE_META[t].label}
                    </span>
                    {changed && <span className="text-caption text-ink-3">· changed</span>}
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Select value={flow} onValueChange={(v) => setValue((prev) => ({ ...prev, [t]: v as ApprovalFlow }))}>
                      <SelectTrigger className="w-full sm:w-72" aria-labelledby={`flow-${t}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {APPROVAL_FLOWS.map((f) => (
                          <SelectItem key={f} value={f}>
                            {FLOW_META[f].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <ol aria-label={`${REQUEST_TYPE_META[t].label} steps`} className="flex flex-wrap items-center gap-1.5 text-caption text-ink-2">
                      {STEPS[flow].map((s, i) => (
                        <li key={s} className="flex items-center gap-1.5">
                          {i > 0 && (
                            <span aria-hidden className="text-ink-3">
                              →
                            </span>
                          )}
                          <span className={cn("rounded-full px-2.5 py-0.5 tabular-nums", i === 0 ? "bg-sunken" : "bg-glass ring-1 ring-line ring-inset")}>{s}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="text-caption text-ink-3">{FLOW_META[flow].description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </SettingsCard>
      </SettingsSection>
      <SaveBar form="approval-flow-form" show={dirty} pending={pending} onDiscard={() => setValue(approvals)} />
    </form>
  );
}
