"use client";

import { CircleAlert, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { TempPasswordDialog } from "@/components/employees/temp-password-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { createLoginUser, updateUserAccount } from "@/lib/actions/access";
import type { RoleOption } from "@/lib/access/queries";
import { loginIdsSchema, userAccountSchema } from "@/lib/validations/access";
import type { ActionActor } from "./user-actions";

/** The account being edited (null = a new sign-in account without an employee record). */
export interface AccountFields {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  username: string | null;
  roleId: number | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  employeeId: number | null;
  code?: string | null;
}

type Field = "name" | "email" | "phone" | "username" | "roleId";
type Values = { name: string; email: string; phone: string; username: string; roleId: string; isActive: boolean };

const initial = (u: AccountFields | null): Values => ({
  name: u?.name ?? "",
  email: u?.email ?? "",
  phone: u?.phone ?? "",
  username: u?.username ?? "",
  roleId: u?.roleId ? String(u.roleId) : "",
  isActive: u?.isActive ?? true,
});

/** Edit every sign-in field of an account, or create a login-only account. */
export function UserAccountSheet({
  open,
  onOpenChange,
  user,
  roles,
  actor,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AccountFields | null;
  roles: RoleOption[];
  actor: ActionActor;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [values, setValues] = useState<Values>(initial(user));
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState("");
  const [temp, setTemp] = useState<{ password: string; name: string } | null>(null);
  const editing = !!user;
  const self = user?.id === actor.id;
  const choices = roles.filter((r) => actor.isSuperAdmin || !r.isSuperAdmin || String(r.id) === values.roleId);
  const picked = roles.find((r) => String(r.id) === values.roleId);
  /** The only active Super Admin: can't be switched off or moved to another role (the server re-checks). */
  const lastOwner = !!user?.isSuperAdmin && user.isActive && (actor.activeSuperAdmins ?? Number.POSITIVE_INFINITY) <= 1;
  const touchesOwner =editing && !!picked && (picked.isSuperAdmin || user!.isSuperAdmin) && picked.id !== user!.roleId;

  // Start from the account's current values each time the sheet opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(initial(user));
      setErrors({});
      setFormError("");
    }
  }

  const set = <K extends keyof Values>(k: K, v: Values[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (k in errors) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const input = { name: values.name, email: values.email, phone: values.phone, username: values.username, roleId: Number(values.roleId) || 0 };
    const local = editing ? userAccountSchema.safeParse({ ...input, isActive: values.isActive }) : loginIdsSchema.safeParse(input);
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
      const res = editing ? await updateUserAccount(user!.id, { ...input, isActive: values.isActive }) : await createLoginUser(input);
      if (!res.ok) {
        if (res.field && ["name", "email", "phone", "username", "roleId"].includes(res.field)) setErrors({ [res.field]: res.error });
        else setFormError(res.error);
        return;
      }
      onOpenChange(false);
      if (res.tempPassword) setTemp({ password: res.tempPassword, name: values.name.trim() });
      else {
        toast.success(res.message);
        router.refresh();
      }
    });
  };

  const err = (f: Field) =>
    errors[f] ? (
      <p id={`acct-${f}-error`} className="flex items-center gap-1 text-caption text-danger">
        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
        {errors[f]}
      </p>
    ) : null;

  const text = (f: Exclude<Field, "roleId">, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`acct-${f}`}>{label}</Label>
      <Input
        id={`acct-${f}`}
        value={values[f]}
        onChange={(e) => set(f, e.target.value)}
        aria-invalid={!!errors[f]}
        aria-describedby={errors[f] ? `acct-${f}-error` : hint ? `acct-${f}-hint` : undefined}
        {...props}
      />
      {errors[f] ? err(f) : hint ? <p id={`acct-${f}-hint`} className="text-caption text-ink-3">{hint}</p> : null}
    </div>
  );

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="gap-0 border-line bg-raised p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
          <SheetHeader className="gap-1 border-b border-line px-5 py-4 pr-14 sm:px-6">
            <SheetTitle className="text-title-3 text-ink">{editing ? (self ? "Edit your account" : `Edit ${user!.name}'s account`) : "New sign-in account"}</SheetTitle>
            <SheetDescription className="text-body text-ink-2">
              {editing
                ? user!.employeeId
                  ? `Name, email and mobile also change on their employee record${user!.code ? ` (${user!.code})` : ""}.`
                  : "This account has no employee record."
                : "For someone who needs to sign in but isn't on the staff list, like an owner or an accountant. You'll get a temporary password to pass on."}
            </SheetDescription>
          </SheetHeader>

          <form id="account-form" onSubmit={submit} noValidate className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
            {text("name", "Name", { autoComplete: "off", autoFocus: !editing })}
            <fieldset className="space-y-4">
              <legend className="mb-1 text-label font-semibold text-ink">Signs in with</legend>
              <p className="text-caption text-ink-3">At least one of these. Each one works on its own with the password.</p>
              {text("email", "Email", { type: "email", inputMode: "email", autoComplete: "off", placeholder: "name@company.com" })}
              {text("phone", "Mobile number", { type: "tel", inputMode: "numeric", autoComplete: "off", placeholder: "98765 43210", className: "tabular-nums" }, "10 digits, without +91")}
              {text("username", "Username", { autoComplete: "off", autoCapitalize: "none", spellCheck: false, placeholder: "e.g. accounts" }, "Letters, numbers, dots or dashes. Not only digits.")}
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="acct-role">Role</Label>
              <Select value={values.roleId} onValueChange={(v) => set("roleId", v)} disabled={lastOwner}>
                <SelectTrigger id="acct-role" className="w-full" aria-invalid={!!errors.roleId}>
                  <SelectValue placeholder="Pick a role" />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {err("roleId")}
              {lastOwner && (
                <p className="text-caption text-ink-3">
                  {self ? "You're" : "They're"} the only active Super Admin, so this account keeps the Super Admin role and stays on. Make someone else a Super Admin first.
                </p>
              )}
              {(touchesOwner || (!editing && picked?.isSuperAdmin)) && (
                <p className="rounded-md bg-st-late-tint px-3 py-2 text-caption text-st-late-fg">
                  {picked?.isSuperAdmin ? "Super Admins can do everything, including managing other admins. Only give this to someone you fully trust." : "This removes their Super Admin access."}
                </p>
              )}
            </div>

            {editing && (
              <label htmlFor="acct-active" className="flex cursor-pointer items-start justify-between gap-4 rounded-lg bg-glass p-3.5">
                <span className="min-w-0">
                  <span className="block text-body font-medium">Can sign in</span>
                  <span className="mt-0.5 block text-caption text-ink-3">
                    {self ? "Off signs you out straight away, and you can't sign back in until another admin turns it on." : "Off signs them out on every device straight away. Their history stays."}
                  </span>
                </span>
                <Switch id="acct-active" checked={values.isActive} onCheckedChange={(v) => set("isActive", v)} disabled={lastOwner} />
              </label>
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
            <Button type="submit" form="account-form" disabled={pending} aria-busy={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {editing ? "Save account" : "Create account"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <TempPasswordDialog
        password={temp?.password ?? null}
        name={temp?.name ?? ""}
        onClose={() => {
          setTemp(null);
          router.refresh();
        }}
      />
    </>
  );
}
