"use client";

import { Info, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import type { PhoneWebRole } from "@/app/(dashboard)/settings/data";
import { savePhoneWeb } from "@/lib/actions/settings";
import { SettingsCard, SettingsSection } from "./section";

/**
 * Settings → Mobile app → Phone browser: one switch per role. Off = people with that role can't
 * use the website in a browser on an Android phone and are sent to the app instead.
 */
export function PhoneWebCard({ roles, isSuperAdmin }: { roles: PhoneWebRole[]; isSuperAdmin: boolean }) {
  const [state, setState] = useState(() => Object.fromEntries(roles.map((r) => [r.id, r.phoneWeb])) as Record<number, boolean>);
  const [busy, setBusy] = useState<number | null>(null);
  const [, start] = useTransition();
  const appOnly = roles.filter((r) => !state[r.id]).length;

  const change = (role: PhoneWebRole, allowed: boolean) => {
    setBusy(role.id);
    setState((s) => ({ ...s, [role.id]: allowed }));
    start(async () => {
      const res = await savePhoneWeb(role.id, allowed);
      setBusy(null);
      if (res.ok) toast.success(res.message);
      else {
        setState((s) => ({ ...s, [role.id]: !allowed }));
        toast.error(res.error);
      }
    });
  };

  return (
    <SettingsSection
      title="Phone browser"
      description="Choose who must use the app on an Android phone. With the website turned off for a role, its people can't sign in to the website in a phone browser, and anyone already signed in there is asked to use the app."
    >
      <SettingsCard>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-label text-ink">Website in a phone browser</p>
          <p className="text-caption text-ink-3 tabular-nums">{appOnly === 0 ? "Allowed for every role" : `App only for ${appOnly} of ${roles.length} roles`}</p>
        </div>

        <ul className="divide-y divide-line overflow-hidden rounded-lg bg-glass ring-1 ring-line ring-inset">
          {roles.map((r) => {
            const allowed = state[r.id] ?? true;
            const locked = r.systemKey === "SUPER_ADMIN" && !isSuperAdmin;
            const id = `phone-web-${r.id}`;
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <label htmlFor={id} className="block truncate text-body font-medium text-ink">
                    {r.name}
                  </label>
                  <p className="text-caption text-ink-3 tabular-nums">
                    {r.people === 1 ? "1 person" : `${r.people} people`} · {allowed ? "Website or app" : "App only on phones"}
                    {locked && " · only a Super Admin can change this"}
                  </p>
                </div>
                {busy === r.id && <Loader2 aria-hidden className="size-4 animate-spin text-ink-3" />}
                <span aria-hidden className="hidden text-caption text-ink-2 sm:inline">
                  {allowed ? "Allowed" : "App only"}
                </span>
                <Switch id={id} checked={allowed} disabled={locked || busy === r.id} aria-busy={busy === r.id} onCheckedChange={(v) => change(r, v)} />
              </li>
            );
          })}
        </ul>

        <p className="flex items-start gap-2 text-caption text-ink-3">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Computers, tablets and iPhones are not affected (there is no iPhone app yet). Android phones are caught in &ldquo;Desktop site&rdquo; mode too. This stops everyday
            use; someone with technical skills could still get around it.
          </span>
        </p>
      </SettingsCard>
    </SettingsSection>
  );
}
