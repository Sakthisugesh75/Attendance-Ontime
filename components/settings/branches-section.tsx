"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, Crosshair, ExternalLink, Loader2, MapPin, MapPinOff, Pencil, Plus, Power, Star, Trash2, Users, Wifi } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { BranchRow } from "@/app/(dashboard)/settings/data";
import { createBranch, decideOfficeNetwork, deleteBranch, setBranchActive, setMainBranch, updateBranch, type BranchResult } from "@/lib/actions/branches";
import { ipInList, networkFor } from "@/lib/office-network";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { branchSchema, type BranchInput } from "@/lib/validations/branches";
import { STATES } from "@/lib/validations/payroll-statutory";
import { ConfirmButton } from "./confirm-button";
import { NumberField, SettingsCard, SettingsSection } from "./section";

/** Settings → Branches: offices with their own location, holidays and (optionally) their own HR. */
export function BranchesSection({ branches, myIp }: { branches: BranchRow[]; /** This request's public address, to add the office Wi-Fi in one tap */ myIp: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<BranchRow | null>(null);
  const [pending, start] = useTransition();
  const edit = (b: BranchRow | null) => {
    setEditing(b);
    setOpen(true);
  };
  const run = (fn: () => Promise<BranchResult>) =>
    start(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(res.message);
        router.refresh();
      } else toast.error(res.error);
    });

  return (
    <SettingsSection
      title="Branches"
      description="Each office or site has its own location for punching and can have its own holidays. Employees belong to one branch; HR can let someone punch at others too. Roles can be limited to some branches in Access & roles."
      aside={
        <Button onClick={() => edit(null)}>
          <Plus /> Add branch
        </Button>
      }
    >
      <SettingsCard className="space-y-0 p-0 sm:p-0">
        <ul className="divide-y divide-line" data-testid="branch-list">
          {branches.map((b) => (
            <li key={b.id} className={cn("space-y-2 px-4 py-4 sm:px-6", !b.active && "bg-sunken/60")} data-testid={`branch-${b.name}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-body font-medium text-ink">
                    {b.name}
                    {b.code && <span className="text-caption font-semibold text-ink-3">{b.code}</span>}
                    {b.isMain && (
                      <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-butter px-2 text-caption font-semibold text-on-butter">
                        <Star aria-hidden className="size-3.5" /> Main
                      </span>
                    )}
                    {!b.active && <span className="inline-flex h-[22px] items-center rounded-full bg-sunken px-2 text-caption font-semibold text-ink-3">Off</span>}
                  </p>
                  {b.address && <p className="mt-0.5 text-caption text-ink-2">{b.address}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => edit(b)} aria-label={`Edit ${b.name}`}>
                    <Pencil /> Edit
                  </Button>
                  {!b.isMain && b.active && (
                    <Button variant="ghost" size="sm" className="max-md:h-11" disabled={pending} onClick={() => run(() => setMainBranch(b.id))}>
                      <Star /> Make main
                    </Button>
                  )}
                  {!b.isMain && (
                    <Button variant="ghost" size="sm" className="max-md:h-11" disabled={pending} onClick={() => run(() => setBranchActive(b.id, !b.active))}>
                      <Power /> {b.active ? "Switch off" : "Switch on"}
                    </Button>
                  )}
                  {!b.isMain && (
                    <ConfirmButton
                      variant="ghost"
                      size="sm"
                      className="text-ink-3 hover:text-danger max-md:h-11"
                      aria-label={`Delete ${b.name}`}
                      title={`Delete ${b.name}?`}
                      description={
                        <>
                          {b.people > 0
                            ? `${b.people} ${b.people === 1 ? "person" : "people"} (and anyone who worked there before) move to ${branches.find((x) => x.isMain)?.name ?? "the main branch"}, and their days are worked out again. `
                            : "Anyone who worked there before moves to the main branch. "}
                          {b.holidays > 0 && `Holidays only for ${b.name} are deleted; shared ones stop covering it. `}
                          Punches made there keep their times; only the branch label is cleared.
                        </>
                      }
                      confirmLabel="Delete branch"
                      action={() => deleteBranch(b.id)}
                      onDone={() => router.refresh()}
                    >
                      <Trash2 />
                    </ConfirmButton>
                  )}
                </div>
              </div>
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-3 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Users aria-hidden className="size-3.5" /> {b.people} {b.people === 1 ? "person" : "people"}
                </span>
                {b.lat !== null && b.lng !== null ? (
                  <a className="inline-flex items-center gap-1 underline-offset-4 hover:text-ink hover:underline" href={`https://www.google.com/maps?q=${b.lat},${b.lng}`} target="_blank" rel="noreferrer">
                    <MapPin aria-hidden className="size-3.5" /> Location set · {b.radiusMeters} m
                  </a>
                ) : b.officeIps ? null : (
                  <span className="inline-flex items-center gap-1 text-ink-2">
                    <MapPinOff aria-hidden className="size-3.5 text-warning" /> No location or office Wi-Fi: punches here aren&apos;t checked
                  </span>
                )}
                {b.officeIps && (
                  <span className="inline-flex items-center gap-1">
                    <Wifi aria-hidden className="size-3.5" /> Office Wi-Fi set
                  </span>
                )}
                {b.state && <span>{STATES[b.state] ?? b.state}</span>}
                {b.holidays > 0 && <span>{b.holidays} branch-only holiday{b.holidays === 1 ? "" : "s"}</span>}
                {b.roles > 0 && <span>{b.roles} role{b.roles === 1 ? "" : "s"} limited to it</span>}
              </p>
              {b.suggestions.map((s) => (
                <div key={s.network} className="flex flex-wrap items-center gap-3 rounded-lg bg-glass px-4 py-3 ring-1 ring-line ring-inset" data-testid="network-suggestion">
                  <Wifi aria-hidden className="size-4 shrink-0 text-ink-2" />
                  <div className="min-w-0 flex-1">
                    <p className="text-body font-medium text-ink">New office network seen</p>
                    <p className="text-caption break-all text-ink-2 tabular-nums">
                      {s.network} · {s.people} people punched inside the office by GPS from it · last {formatDate(s.lastSeen)}
                    </p>
                    <p className="text-caption text-ink-3">Add it if the office&apos;s internet address changed. Ignore it if it isn&apos;t your office Wi-Fi (for example mobile data).</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="mint" disabled={pending} onClick={() => run(() => decideOfficeNetwork(b.id, s.network, "add"))}>
                      Add
                    </Button>
                    <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => decideOfficeNetwork(b.id, s.network, "ignore"))}>
                      Ignore
                    </Button>
                  </div>
                </div>
              ))}
            </li>
          ))}
        </ul>
      </SettingsCard>
      <BranchSheet open={open} onOpenChange={setOpen} branch={editing} myIp={myIp} />
    </SettingsSection>
  );
}

/** Select value for "no state of its own" (Radix Select can't use an empty value). */
const DEFAULT_STATE = "default";

function BranchSheet({ open, onOpenChange, branch, myIp }: { open: boolean; onOpenChange: (o: boolean) => void; branch: BranchRow | null; myIp: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [locating, setLocating] = useState(false);
  const [formError, setFormError] = useState("");
  const initial = (): BranchInput =>
    branch
      ? { name: branch.name, code: branch.code, address: branch.address, lat: branch.lat ?? undefined, lng: branch.lng ?? undefined, radiusMeters: branch.radiusMeters, state: branch.state ?? null, officeIps: branch.officeIps }
      : { name: "", code: "", address: "", lat: undefined, lng: undefined, radiusMeters: 200, state: null, officeIps: "" };
  const form = useForm<BranchInput>({ resolver: zodResolver(branchSchema), defaultValues: initial() });
  const { register, formState, watch, setValue } = form;
  const errors = formState.errors;
  const lat = Number(watch("lat"));
  const lng = Number(watch("lng"));
  const ips = watch("officeIps") ?? "";
  // IPv4 as it is (the whole office shares it); IPv6 as its /64 (each computer has its own address).
  const myNetwork = networkFor(myIp);
  const ipListed = !!myIp && ipInList(myIp, ips);
  const addMyIp = () => myNetwork && setValue("officeIps", ips.trim() ? `${ips.trim()}\n${myNetwork}` : myNetwork, { shouldDirty: true, shouldValidate: true });
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lng) && watch("lat") !== undefined && watch("lng") !== undefined;

  useEffect(() => {
    if (open) {
      form.reset(initial());
      setFormError("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, branch]);

  const onSubmit = form.handleSubmit((v) =>
    start(async () => {
      setFormError("");
      const res = branch ? await updateBranch(branch.id, v) : await createBranch(v);
      if (!res.ok) {
        if (res.field) form.setError(res.field as FieldPath<BranchInput>, { message: res.error });
        else setFormError(res.error);
        return;
      }
      toast.success(res.message);
      onOpenChange(false);
      router.refresh();
    }),
  );

  const useMyLocation = () => {
    if (!("geolocation" in navigator)) {
      toast.error("This browser can't share its location.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setValue("lat", Number(pos.coords.latitude.toFixed(6)), { shouldDirty: true, shouldValidate: true });
        setValue("lng", Number(pos.coords.longitude.toFixed(6)), { shouldDirty: true, shouldValidate: true });
        toast.success(`Location set (accuracy about ${Math.round(pos.coords.accuracy)} m)`);
      },
      (err) => {
        setLocating(false);
        toast.error(err.code === err.PERMISSION_DENIED ? "Location permission was denied." : "Couldn't get your location. Try again outdoors or enter it by hand.");
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };

  const fieldError = (msg?: string) =>
    msg && (
      <p className="flex items-center gap-1 text-caption text-danger">
        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
        {msg}
      </p>
    );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="gap-0 border-line bg-raised p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[560px]">
        <SheetHeader className="gap-1 border-b border-line px-5 py-4 pr-14 sm:px-6">
          <SheetTitle className="text-title-3 text-ink">{branch ? `Edit ${branch.name}` : "Add branch"}</SheetTitle>
          <SheetDescription className="text-body text-ink-2">The location is used for punching. Changes apply to new punches; past ones aren&apos;t rechecked.</SheetDescription>
        </SheetHeader>
        <form id="branch-form" onSubmit={onSubmit} noValidate className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <div className="space-y-1.5">
              <Label htmlFor="branch-name">Name</Label>
              <Input id="branch-name" placeholder="e.g. Chennai" aria-invalid={!!errors.name} {...register("name")} />
              {fieldError(errors.name?.message)}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-code">Code (optional)</Label>
              <Input id="branch-code" placeholder="CHN" className="uppercase" aria-invalid={!!errors.code} {...register("code")} />
              {fieldError(errors.code?.message)}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="branch-address">Address</Label>
            <Textarea id="branch-address" rows={3} placeholder="Shown on exports and PDFs for this branch's people" aria-invalid={!!errors.address} {...register("address")} />
            {fieldError(errors.address?.message)}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="branch-state">State</Label>
            <Controller
              control={form.control}
              name="state"
              render={({ field }) => (
                <Select value={typeof field.value === "string" && field.value ? field.value : DEFAULT_STATE} onValueChange={(v) => field.onChange(v === DEFAULT_STATE ? null : v)}>
                  <SelectTrigger id="branch-state" className="w-full sm:w-72" aria-invalid={!!errors.state} aria-describedby="branch-state-hint">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_STATE}>Use the company&apos;s default state</SelectItem>
                    {Object.entries(STATES)
                      .sort((a, b) => a[1].localeCompare(b[1]))
                      .map(([code, name]) => (
                        <SelectItem key={code} value={code}>
                          {name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            />
            {fieldError(errors.state?.message)}
            <p id="branch-state-hint" className="text-caption text-ink-3">
              Payroll uses it for professional tax and the Labour Welfare Fund of the people here. The default state is set in Payroll → Setup.
            </p>
          </div>

          <fieldset className="space-y-4 rounded-lg border border-line p-4">
            <legend className="px-1 text-label text-ink">Office location</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField id="branch-lat" label="Latitude" step="any" inputMode="decimal" error={errors.lat?.message} {...register("lat", { valueAsNumber: true })} />
              <NumberField id="branch-lng" label="Longitude" step="any" inputMode="decimal" error={errors.lng?.message} {...register("lng", { valueAsNumber: true })} />
            </div>
            <NumberField id="branch-radius" label="Radius" suffix="m" className="sm:max-w-[calc(50%-0.5rem)]" hint="20 to 5,000 metres" error={errors.radiusMeters?.message} {...register("radiusMeters", { valueAsNumber: true })} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={useMyLocation} disabled={locating}>
                {locating ? <Loader2 className="animate-spin" /> : <Crosshair />}
                Use my current location
              </Button>
              {hasLocation && (
                <Button type="button" variant="ghost" asChild>
                  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer">
                    <ExternalLink /> Check on map
                  </a>
                </Button>
              )}
            </div>
            <p className="text-caption text-ink-3">Stand in the office when using your location; a phone&apos;s GPS is more accurate than a laptop&apos;s. Leave both empty for a site without a fixed office: punches there aren&apos;t location-checked.</p>
          </fieldset>

          <fieldset className="space-y-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-label text-ink">Office Wi-Fi</legend>
            <div className="space-y-1.5">
              <Label htmlFor="branch-ips">Office network addresses (optional)</Label>
              <Textarea id="branch-ips" rows={3} className="tabular-nums" placeholder={"203.0.113.7\n2001:db8:1:2::/64"} aria-invalid={!!errors.officeIps} aria-describedby="branch-ips-hint" {...register("officeIps")} />
              {fieldError(errors.officeIps?.message)}
            </div>
            {myNetwork ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 text-caption break-all text-ink-2 tabular-nums">
                  {ipListed ? "You're on a listed network: " : "Your network right now: "}
                  {myNetwork}
                </span>
                {!ipListed && (
                  <Button type="button" variant="outline" size="sm" onClick={addMyIp}>
                    <Wifi /> Add this network
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-caption text-ink-2">
                {myIp ? "You're opening the app on this computer or inside its own network, so it can't see the office's internet address. " : ""}
                Open the live site from a computer on the office Wi-Fi to add it here.
              </p>
            )}
            <p id="branch-ips-hint" className="text-caption text-ink-3">
              Anyone whose request comes from one of these counts as at this office, with no GPS needed, so desktops and laptops on the office Wi-Fi can punch. One per line: an IPv4 address (203.0.113.7), or an IPv6 network ending in ::/64, which covers every computer in the office. When the office&apos;s address changes, phones that punch inside the office by GPS bring the new one up here as a suggestion.
            </p>
          </fieldset>

          {formError && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {formError}
            </p>
          )}
        </form>
        <SheetFooter className="flex-row justify-end gap-2 border-t border-line bg-raised px-5 py-4 sm:px-6">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="branch-form" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            {branch ? "Save branch" : "Add branch"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
