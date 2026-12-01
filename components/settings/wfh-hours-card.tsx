"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Clock, Fingerprint } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { saveWfhHours } from "@/lib/actions/settings";
import { formatDuration, formatHhmm, hhmmToMinutes } from "@/lib/time";
import { wfhHoursSchema, type WfhHours } from "@/lib/validations/settings";
import { SaveBar } from "./save-bar";
import { FieldError, SettingsCard, SettingsSection } from "./section";

/**
 * Settings → Policies → WFH working hours. When on, approved WFH days use these times instead of
 * the office shift: people punch in from home, and late, early leaving and short hours are
 * measured against this window.
 */
export function WfhHoursCard({ value }: { value: WfhHours }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const form = useForm<WfhHours>({ resolver: zodResolver(wfhHoursSchema), values: value });
  const { control, register, formState, watch } = form;
  const errors = formState.errors;
  const enabled = watch("enabled");
  const from = watch("start");
  const to = watch("end");
  const span = /^\d\d:\d\d$/.test(from ?? "") && /^\d\d:\d\d$/.test(to ?? "") ? hhmmToMinutes(to) - hhmmToMinutes(from) : 0;

  const onSubmit = form.handleSubmit((v) =>
    start(async () => {
      const res = await saveWfhHours(v);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message);
      form.reset(v);
      router.refresh();
    }),
  );

  return (
    <form id="wfh-hours-form" onSubmit={onSubmit} noValidate>
      <SettingsSection
        title="WFH working hours"
        description="Set the hours people work on an approved work-from-home day. Late arrival, early leaving and short days are then checked against these times instead of the office shift."
      >
        <SettingsCard>
          <label className="flex items-start justify-between gap-4">
            <span className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken">
                <Clock aria-hidden className="size-4 text-ink-3" />
              </span>
              <span>
                <span className="block text-body font-medium">Set WFH working hours</span>
                <span className="block text-caption text-ink-3">
                  {enabled ? "On: WFH days follow the hours below." : "Off: an approved WFH day counts as a worked day, whatever the punches say."}
                </span>
              </span>
            </span>
            <Controller control={control} name="enabled" render={({ field }) => <Switch aria-label="Set WFH working hours" checked={field.value} onCheckedChange={field.onChange} />} />
          </label>

          {enabled && (
            <div className="mt-5 space-y-5 border-t border-line pt-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wfh-start">Starts at</Label>
                  <Input id="wfh-start" type="time" step={300} className="tabular-nums" aria-invalid={!!errors.start} {...register("start")} />
                  <FieldError message={errors.start?.message} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wfh-end">Ends at</Label>
                  <Input id="wfh-end" type="time" step={300} className="tabular-nums" aria-invalid={!!errors.end} {...register("end")} />
                  <FieldError message={errors.end?.message} />
                </div>
              </div>
              {span > 0 && (
                <p className="text-caption text-ink-2 tabular-nums">
                  {formatHhmm(from)} – {formatHhmm(to)} · {formatDuration(span)}. The shift&apos;s grace time and half-day rule still apply, and a full day can&apos;t be longer than
                  this window.
                </p>
              )}

              <label className="flex items-start justify-between gap-4 border-t border-line pt-5">
                <span className="flex gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken">
                    <Fingerprint aria-hidden className="size-4 text-ink-3" />
                  </span>
                  <span>
                    <span className="block text-body font-medium">WFH staff must punch in and out</span>
                    <span className="block text-caption text-ink-3">
                      On: a WFH day with no punch counts as absent once the day is over. Off: no punch still counts as a WFH day.
                    </span>
                  </span>
                </span>
                <Controller
                  control={control}
                  name="requirePunch"
                  render={({ field }) => <Switch aria-label="WFH staff must punch in and out" checked={field.value} onCheckedChange={field.onChange} />}
                />
              </label>
            </div>
          )}
        </SettingsCard>
      </SettingsSection>
      <SaveBar form="wfh-hours-form" show={formState.isDirty} pending={pending} onDiscard={() => form.reset(value)} />
    </form>
  );
}
