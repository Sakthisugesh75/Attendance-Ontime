"use client";

import { ArrowUpRight, CircleAlert, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { getMyProfile, updateMyProfile, type MyProfile } from "@/lib/actions/access";
import { myProfileSchema } from "@/lib/validations/access";

type Field = "name" | "email" | "phone" | "username";
type Values = Record<Field, string>;

/** "My profile" from the account menu: the signed-in person's name and sign-in details. */
export function MyProfileSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [values, setValues] = useState<Values>({ name: "", email: "", phone: "", username: "" });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!open) return;
    let live = true;
    getMyProfile()
      .then((p) => {
        if (!live) return;
        setProfile(p);
        if (p) setValues({ name: p.name, email: p.email, phone: p.phone, username: p.username });
        setErrors({});
        setFormError(p ? "" : "Couldn't load your profile. Close this and try again.");
      })
      .catch(() => live && setFormError("Couldn't load your profile. Close this and try again."));
    return () => {
      live = false;
    };
  }, [open]);

  const set = (k: Field, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const local = myProfileSchema.safeParse(values);
    if (!local.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const i of local.error.issues) {
        const f = i.path[0] as Field;
        if (f && !next[f]) next[f] = i.message;
      }
      return setErrors(next);
    }
    start(async () => {
      setFormError("");
      const res = await updateMyProfile(values);
      if (!res.ok) {
        if (res.field && res.field in values) setErrors({ [res.field]: res.error });
        else setFormError(res.error);
        return;
      }
      toast.success(res.message);
      onOpenChange(false);
      router.refresh();
    });
  };

  const field = (f: Field, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`me-${f}`}>{label}</Label>
      {profile ? (
        <Input
          id={`me-${f}`}
          value={values[f]}
          onChange={(e) => set(f, e.target.value)}
          aria-invalid={!!errors[f]}
          aria-describedby={errors[f] || hint ? `me-${f}-help` : undefined}
          {...props}
        />
      ) : (
        <Skeleton className="h-11 w-full rounded-full md:h-10" />
      )}
      {errors[f] ? (
        <p id={`me-${f}-help`} className="flex items-center gap-1 text-caption text-danger">
          <CircleAlert aria-hidden className="size-3.5 shrink-0" />
          {errors[f]}
        </p>
      ) : hint ? (
        <p id={`me-${f}-help`} className="text-caption text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <SheetContent className="gap-0 border-line bg-raised p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
        <SheetHeader className="gap-1 border-b border-line px-5 py-4 pr-14 sm:px-6">
          <SheetTitle className="text-title-3 text-ink">My profile</SheetTitle>
          <SheetDescription className="text-body text-ink-2">
            Your name shows in the menu, on approvals and in the audit log.
            {profile?.employeeCode ? ` Name, email and mobile also change on your employee record (${profile.employeeCode}).` : ""}
          </SheetDescription>
        </SheetHeader>

        <form id="my-profile-form" onSubmit={submit} noValidate className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {field("name", "Name", { autoComplete: "name" })}
          <fieldset className="space-y-4">
            <legend className="mb-1 text-label font-semibold text-ink">Signs in with</legend>
            <p className="text-caption text-ink-3">At least one of these. Each one works on its own with your password.</p>
            {field("email", "Email", { type: "email", inputMode: "email", autoComplete: "email" })}
            {field("phone", "Mobile number", { type: "tel", inputMode: "numeric", autoComplete: "tel-national", className: "tabular-nums" }, "10 digits, without +91")}
            {field("username", "Username", { autoComplete: "username", autoCapitalize: "none", spellCheck: false }, "Letters, numbers, dots or dashes. Not only digits.")}
          </fieldset>

          {profile?.canManageAccess && (
            <Link
              href={`/access/users/${profile.id}`}
              onClick={() => onOpenChange(false)}
              className="inline-flex items-center gap-1 text-label text-brand-ink underline-offset-4 hover:underline"
            >
              Your role, sign-in and phones <ArrowUpRight aria-hidden className="size-3.5" />
            </Link>
          )}

          {formError && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {formError}
            </p>
          )}
        </form>

        <SheetFooter className="flex-row justify-end gap-2 border-t border-line bg-raised px-5 py-4 sm:px-6">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="my-profile-form" disabled={pending || !profile} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            Save profile
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
