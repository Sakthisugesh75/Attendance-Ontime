"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Camera, MapPin } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { savePunching } from "@/lib/actions/settings";
import { punchingFormSchema, type PunchingFormInput } from "@/lib/validations/settings";
import { SaveBar } from "./save-bar";
import { SettingsCard, SettingsSection } from "./section";

type Values = { geofence: { enabled: boolean; lat: number; lng: number; radiusMeters: number }; punch: { selfieRequired: boolean } };

export function PunchingSection({ values }: { values: Values }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const form = useForm<PunchingFormInput>({ resolver: zodResolver(punchingFormSchema), values });
  const { control, formState, watch } = form;
  const enabled = watch("geofence.enabled");

  const onSubmit = form.handleSubmit((v) =>
    start(async () => {
      const res = await savePunching(v);
      if (!res.ok) {
        if (res.field) form.setError(res.field as FieldPath<PunchingFormInput>, { message: res.error });
        else toast.error(res.error);
        return;
      }
      toast.success(res.message);
      form.reset(v);
      router.refresh();
    }),
  );

  return (
    <form id="punching-form" onSubmit={onSubmit} noValidate className="space-y-8">
      <SettingsSection
        title="Location check"
        description="When on, punches must come from within the radius of a branch office the person may punch at (plus up to 100 m of GPS accuracy). Approved WFH and on-duty days skip the check."
      >
        <SettingsCard>
          <label className="flex items-start justify-between gap-4">
            <span className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken">
                <MapPin className="size-4 text-ink-3" />
              </span>
              <span>
                <span className="block text-body font-medium">Restrict punching to the office</span>
                <span className="block text-caption text-ink-3">{enabled ? "On: punches away from the allowed branch offices are refused." : "Off: staff can punch from anywhere."}</span>
              </span>
            </span>
            <Controller control={control} name="geofence.enabled" render={({ field }) => <Switch aria-label="Restrict punching to the office" checked={field.value} onCheckedChange={field.onChange} />} />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <p className="min-w-0 flex-1 text-body text-ink-2">Each branch has its own office location and radius. People punch at their own branch, or at the other branches HR allows them.</p>
            <Button type="button" variant="outline" asChild>
              <Link href="/settings?tab=branches" scroll={false}>
                <MapPin /> Branch locations
              </Link>
            </Button>
          </div>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Selfie" description="Ask for a front-camera photo with every punch. Photos are downscaled on the phone and visible only to HR and the employee.">
        <SettingsCard>
          <label className="flex items-start justify-between gap-4">
            <span className="flex gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sunken">
                <Camera className="size-4 text-ink-3" />
              </span>
              <span>
                <span className="block text-body font-medium">Selfie required to punch</span>
                <span className="block text-caption text-ink-3">Applies to punch in and punch out.</span>
              </span>
            </span>
            <Controller control={control} name="punch.selfieRequired" render={({ field }) => <Switch aria-label="Selfie required to punch" checked={field.value} onCheckedChange={field.onChange} />} />
          </label>
        </SettingsCard>
      </SettingsSection>
      <SaveBar form="punching-form" show={formState.isDirty} pending={pending} onDiscard={() => form.reset(values)} />
    </form>
  );
}
