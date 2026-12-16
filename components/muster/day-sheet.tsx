"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Camera, CircleAlert, CircleCheck, History, Loader2, Lock, MapPin, Pencil, Trash2, TreePalm } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Controller, useForm, type FieldPath } from "react-hook-form";
import { toast } from "sonner";
import { StatusChip } from "@/components/attendance/status-chip";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { deleteMusterDay, getMusterDay, saveMusterDay, type DayDetail } from "@/lib/actions/muster";
import { STATUS_META } from "@/lib/status";
import { formatClock, formatDate, formatDuration, formatHhmm, WEEKDAYS, weekdayOf } from "@/lib/time";
import { cn } from "@/lib/utils";
import { musterEditSchema, OVERRIDE_STATUSES, type MusterEditInput } from "@/lib/validations/muster";

const FLAG_LABEL: Record<string, string> = {
  WORKED_ON_OFF_DAY: "Worked on an off day",
  LATE: "Late",
  EARLY_LEAVE: "Left early",
  IN_PROGRESS: "In progress",
  HALF_DAY_LEAVE: "Half-day leave",
  PERMISSION_USED: "Permission used",
};
const SOURCE_LABEL: Record<string, string> = { WEB: "Punched in the app", IMPORT: "Excel import", MANUAL: "Edited by HR", ARRIVAL: "Arrival notification" };
const ACTION_LABEL: Record<string, string> = { CREATE: "Created", UPDATE: "Edited", BULK_MARK: "Bulk marked", IMPORT: "Imported", UNDO_IMPORT: "Import undone", DELETE: "Day deleted" };
/** Select value for "no branch" (Radix selects can't use an empty value). */
const NO_BRANCH = "none";
const REQUEST_LABEL: Record<string, string> = { LEAVE: "Leave", WFH: "Work from home", PERMISSION: "Permission", ON_DUTY: "On duty", REGULARIZATION: "Regularization" };

function defaults(day: DayDetail): MusterEditInput {
  return {
    employeeId: day.employee.id,
    date: day.date,
    punchIn: day.record?.punchIn ?? "",
    punchOut: day.record?.punchOut ?? "",
    status: day.record?.statusOverride && (OVERRIDE_STATUSES as readonly string[]).includes(day.record.statusOverride) ? (day.record.statusOverride as MusterEditInput["status"]) : "AUTO",
    leaveTypeId: null,
    leaveHalf: "NONE",
    remarks: day.record?.remarks ?? "",
    punchInBranchId: day.record?.punchInBranchId ?? null,
    punchOutBranchId: day.record?.punchOutBranchId ?? null,
    clearLocation: false,
    clearSelfies: false,
    reason: "",
  };
}

const fmtLeft = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} ${n === 1 ? "day" : "days"} left`;

/** Side sheet for one employee-day: punches, status, flags, history, and the edit form. */
export function DaySheet({ target, onClose }: { target: { employeeId: number; date: string } | null; onClose: () => void }) {
  const [day, setDay] = useState<DayDetail | null>(null);
  const [error, setError] = useState("");
  const [loading, startLoad] = useTransition();

  const load = useCallback((t: { employeeId: number; date: string }) => {
    setError("");
    startLoad(async () => {
      const res = await getMusterDay(t.employeeId, t.date);
      if (res.ok) setDay(res.day);
      else setError(res.error);
    });
  }, []);

  useEffect(() => {
    if (target) {
      setDay(null);
      load(target);
    }
  }, [target, load]);

  const title = target ? `${WEEKDAYS[weekdayOf(target.date)]}, ${formatDate(target.date)}` : "";

  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="gap-0 border-line bg-raised p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[560px]">
        <SheetHeader className="gap-1 border-b border-line bg-raised px-5 py-4 pr-14 sm:px-6">
          <p className="text-caption text-ink-3 tabular-nums">{day ? `${day.employee.code}${day.employee.department ? ` · ${day.employee.department}` : ""}` : "Day detail"}</p>
          <SheetTitle className="text-title-3 text-ink">{day?.employee.name ?? (loading ? "Loading…" : "Day")}</SheetTitle>
          <SheetDescription className="text-body text-ink-2 tabular-nums">{title}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto">
          {error && (
            <p role="alert" className="m-5 flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger sm:m-6">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          {!day && !error && <DaySkeleton />}
          {day && <DayBody day={day} onSaved={() => target && load(target)} refreshing={loading} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function DaySkeleton() {
  return (
    <div className="space-y-5 p-5 sm:p-6" aria-busy="true">
      <Skeleton className="h-[22px] w-24 rounded-full bg-sunken" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-4 w-16 rounded-xs bg-sunken" />
            <Skeleton className="h-5 w-20 rounded-xs bg-sunken" />
          </div>
        ))}
      </div>
      <Skeleton className="h-64 rounded-lg bg-sunken" />
    </div>
  );
}

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="mt-1 text-body text-ink">{children}</dd>
    </div>
  );
}

function Punch({ time, location, selfie, label }: { time: string | null; location: { lat: number; lng: number; accuracy: number | null } | null; selfie: string | null; label: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className={cn("font-medium tabular-nums", !time && "text-ink-3")}>{time ? formatHhmm(time) : "—"}</span>
      {location && (
        <a
          href={`https://www.google.com/maps?q=${location.lat},${location.lng}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-6 items-center gap-1 rounded-xs bg-sunken px-1.5 text-caption text-ink-2 hover:text-brand-ink"
          title={`${label} location${location.accuracy ? ` (±${location.accuracy} m)` : ""}`}
        >
          <MapPin className="size-3" /> Map
        </a>
      )}
      {selfie && (
        <a href={selfie} target="_blank" rel="noreferrer" className="inline-flex h-6 items-center gap-1 rounded-xs bg-sunken px-1.5 text-caption text-ink-2 hover:text-brand-ink" title={`${label} selfie`}>
          <Camera className="size-3" /> Selfie
        </a>
      )}
    </span>
  );
}

function DayBody({ day, onSaved, refreshing }: { day: DayDetail; onSaved: () => void; refreshing: boolean }) {
  const r = day.record;
  // The correction form opens on demand; after a save the section shows what was saved, with Edit to change it again.
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const off = day.holiday ?? (day.weeklyOff ? "Weekly off" : null);
  return (
    <div className={cn("space-y-6 px-5 py-5 transition-opacity duration-[180ms] sm:px-6", refreshing && "opacity-70")} aria-busy={refreshing || undefined}>
      <section aria-label="Day detail" className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip status={day.status} />
          {r?.statusOverride && <span className="text-caption text-ink-3">Set by HR</span>}
          {off && <span className="inline-flex h-[22px] items-center rounded-full bg-sunken px-2 text-caption text-ink-2">{off}</span>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-lg border border-line bg-surface p-4 sm:grid-cols-3">
          <Fact label="Punch in">
            <Punch time={r?.punchIn ?? null} location={r?.inLocation ?? null} selfie={r?.inSelfie ?? null} label="Punch-in" />
          </Fact>
          <Fact label="Punch out">
            <Punch time={r?.punchOut ?? null} location={r?.outLocation ?? null} selfie={r?.outSelfie ?? null} label="Punch-out" />
          </Fact>
          <Fact label="Shift">
            <span className="whitespace-nowrap tabular-nums">{day.shift ? `${formatClock(day.shift.start)} – ${formatClock(day.shift.end)}` : "No timing"}</span>
          </Fact>
          <Fact label="Worked">
            <span className="tabular-nums">{day.workedMinutes ? formatDuration(day.workedMinutes) : "—"}</span>
          </Fact>
          <Fact label="Late / early">
            <span className="tabular-nums">
              {day.lateMinutes ? formatDuration(day.lateMinutes) : "—"} / {day.earlyLeaveMinutes ? formatDuration(day.earlyLeaveMinutes) : "—"}
            </span>
          </Fact>
          <Fact label="Overtime">
            <span className="tabular-nums">{day.overtimeMinutes ? formatDuration(day.overtimeMinutes) : "—"}</span>
          </Fact>
          <Fact label="Source" className="col-span-2 sm:col-span-3">
            {r ? (
              <span>
                {SOURCE_LABEL[r.source] ?? r.source} <span className="text-ink-3 tabular-nums">· updated {r.updated}</span>
              </span>
            ) : (
              <span className="text-ink-3">No record yet</span>
            )}
          </Fact>
          {day.flags.length > 0 && (
            <Fact label="Flags" className="col-span-2 sm:col-span-3">
              <span className="flex flex-wrap gap-1.5">
                {day.flags.map((f) => (
                  <span key={f} className="inline-flex h-6 items-center rounded-xs border border-line bg-sunken px-2 text-caption text-ink-2">
                    {FLAG_LABEL[f] ?? f}
                  </span>
                ))}
              </span>
            </Fact>
          )}
          {day.requests.length > 0 && (
            <Fact label="Approved requests" className="col-span-2 sm:col-span-3">
              <ul className="space-y-0.5">
                {day.requests.map((q, i) => (
                  <li key={i}>
                    {REQUEST_LABEL[q.type] ?? q.type}
                    {q.detail && <span className="text-ink-3"> · {q.detail}</span>}
                  </li>
                ))}
              </ul>
            </Fact>
          )}
          {r?.remarks && (
            <Fact label="Remarks" className="col-span-2 sm:col-span-3">
              {r.remarks}
            </Fact>
          )}
        </dl>
      </section>

      <section aria-labelledby="edit-day" className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 id="edit-day" className="text-title-3 text-ink">
            Correct this day
          </h3>
          {!day.editBlock && !editing && (
            <span className="flex flex-wrap justify-end gap-2">
              {r && (
                <DeleteDayButton
                  day={day}
                  onDeleted={(message) => {
                    setSaved(message);
                    onSaved();
                  }}
                />
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSaved(null);
                  setEditing(true);
                }}
              >
                <Pencil /> Edit
              </Button>
            </span>
          )}
        </div>
        {day.editBlock ? (
          <p className="mt-2 flex items-center gap-2 text-body text-ink-2">
            <Lock aria-hidden className="size-4 shrink-0 text-ink-3" /> {day.editBlock}
          </p>
        ) : editing ? (
          <EditForm
            day={day}
            onCancel={() => setEditing(false)}
            onSaved={(message) => {
              setEditing(false);
              setSaved(message);
              onSaved();
            }}
          />
        ) : (
          <CurrentSettings day={day} saved={saved} />
        )}
      </section>

      <section aria-labelledby="day-history">
        <h3 id="day-history" className="flex items-center gap-2 text-title-3 text-ink">
          <History aria-hidden className="size-4 text-ink-3" /> History
        </h3>
        {day.audit.length === 0 ? (
          <p className="mt-2 text-body text-ink-2">No changes recorded for this day.</p>
        ) : (
          <ol className="mt-3 space-y-4 border-l border-line pl-4">
            {day.audit.map((a) => (
              <li key={a.id} className="relative text-body text-ink">
                <span aria-hidden className="absolute top-1.5 -left-[21px] size-2 rounded-full bg-ink-3 ring-2 ring-raised" />
                <p>
                  <span className="font-medium">{ACTION_LABEL[a.action] ?? a.action}</span> by {a.actor}
                  <span className="text-caption text-ink-3 tabular-nums"> · {a.when}</span>
                </p>
                {a.changes.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-caption text-ink-2 tabular-nums">
                    {a.changes.map((c) => (
                      <li key={c.field}>
                        <span className="text-ink-3">{c.field}:</span> <span className="line-through decoration-ink-3">{c.before}</span> →{" "}
                        <span className="font-semibold text-ink">{c.after}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {a.reason && <p className="mt-1.5 rounded-xs bg-sunken px-2 py-1 text-caption text-ink-2">“{a.reason}”</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/** What HR has set for this day, shown until Edit is pressed; after a save it leads with the confirmation. */
function CurrentSettings({ day, saved }: { day: DayDetail; saved: string | null }) {
  const r = day.record;
  const override = r?.statusOverride && r.statusOverride in STATUS_META ? STATUS_META[r.statusOverride as keyof typeof STATUS_META].label : null;
  return (
    <div className="mt-3 space-y-3">
      {saved && (
        <p role="status" className="flex items-start gap-2 rounded-md bg-st-present-tint px-3 py-2.5 text-body text-st-present-fg">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {saved}. <span className="font-medium">Status is now {STATUS_META[day.status as keyof typeof STATUS_META]?.label ?? "updated"}</span>; the change is in the history below.
          </span>
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-body">
        <div>
          <dt className="text-caption text-ink-3">Status</dt>
          <dd className="mt-0.5 text-ink">{override ? `${override} (set by HR)` : "Automatic"}</dd>
        </div>
        <div>
          <dt className="text-caption text-ink-3">Punches</dt>
          <dd className="mt-0.5 text-ink tabular-nums">
            {r?.punchIn || r?.punchOut ? `${r.punchIn ? formatHhmm(r.punchIn) : "No punch in"} – ${r.punchOut ? formatHhmm(r.punchOut) : "no punch out"}` : "None"}
          </dd>
        </div>
        {r?.remarks && (
          <div className="col-span-2">
            <dt className="text-caption text-ink-3">Remarks</dt>
            <dd className="mt-0.5 text-ink">{r.remarks}</dd>
          </div>
        )}
      </dl>
      {!saved && <p className="text-caption text-ink-3">Press Edit to change the punches, status or remarks. Every change needs a reason and is kept in the history.</p>}
    </div>
  );
}

/** Deletes the stored record for the day after a confirmation; the day is then worked out again. */
function DeleteDayButton({ day, onDeleted }: { day: DayDetail; onDeleted: (message: string) => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const run = () =>
    start(async () => {
      setError("");
      const res = await deleteMusterDay({ employeeId: day.employee.id, date: day.date, reason: reason.trim() || undefined });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setOpen(false);
      setReason("");
      router.refresh();
      onDeleted(res.message);
    });

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={() => setOpen(true)}>
        <Trash2 /> Delete day
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(o) => {
          if (pending) return;
          setOpen(o);
          if (!o) setError("");
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-title-3 text-ink">Delete this day for {day.employee.name}?</AlertDialogTitle>
            <AlertDialogDescription className="text-body text-ink-2">
              The punches, any status set by hand, remarks, locations and selfies for {formatDate(day.date)} are removed. The day is then worked out again as if nobody had punched, so a
              working day shows as absent. Approved requests are not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="delete-day-reason">
              Reason <span className="font-normal text-ink-3">(optional)</span>
            </Label>
            <Textarea id="delete-day-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Punched on the wrong person's phone" />
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={run} disabled={pending} aria-busy={pending || undefined}>
              {pending && <Loader2 className="animate-spin" />}
              Delete day
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EditForm({ day, onSaved, onCancel }: { day: DayDetail; onSaved: (message: string) => void; onCancel: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [formError, setFormError] = useState("");
  const form = useForm<MusterEditInput>({ resolver: zodResolver(musterEditSchema), defaultValues: defaults(day) });
  const { register, control, formState, watch } = form;
  const errors = formState.errors;
  const status = watch("status");
  const onLeave = status === "LEAVE";
  const overLeave = day.onLeave && status !== "AUTO" && status !== "LEAVE";
  const hasLocation = !!(day.record?.inLocation || day.record?.outLocation);
  const hasSelfie = !!(day.record?.inSelfie || day.record?.outSelfie);

  useEffect(() => {
    form.reset(defaults(day));
    setFormError("");
  }, [day, form]);

  const onSubmit = form.handleSubmit((values) =>
    start(async () => {
      setFormError("");
      const res = await saveMusterDay(values);
      if (!res.ok) {
        if (res.field && res.field in values) form.setError(res.field as FieldPath<MusterEditInput>, { message: res.error });
        else setFormError(res.error);
        return;
      }
      toast.success(res.message);
      router.refresh();
      onSaved(res.message);
    }),
  );

  const err = (msg?: string) =>
    msg ? (
      <p className="flex items-center gap-1 text-caption text-danger">
        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
        {msg}
      </p>
    ) : null;

  return (
    <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="punchIn">Punch in (IST)</Label>
          <Input id="punchIn" type="time" aria-invalid={!!errors.punchIn} {...register("punchIn")} />
          {err(errors.punchIn?.message)}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="punchOut">Punch out (IST)</Label>
          <Input id="punchOut" type="time" aria-invalid={!!errors.punchOut} {...register("punchOut")} />
          {err(errors.punchOut?.message)}
        </div>
      </div>
      {day.branches.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {(["punchInBranchId", "punchOutBranchId"] as const).map((name) => (
            <div key={name} className="space-y-1.5">
              <Label htmlFor={name}>{name === "punchInBranchId" ? "Punch-in branch" : "Punch-out branch"}</Label>
              <Controller
                control={control}
                name={name}
                render={({ field }) => (
                  <Select value={field.value ? String(field.value) : NO_BRANCH} onValueChange={(v) => field.onChange(v === NO_BRANCH ? null : Number(v))}>
                    <SelectTrigger id={name} className="w-full" aria-invalid={!!errors[name]}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_BRANCH}>No branch (home or on duty)</SelectItem>
                      {day.branches.map((b) => (
                        <SelectItem key={b.id} value={String(b.id)}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              {err(errors[name]?.message)}
            </div>
          ))}
        </div>
      )}
      {(hasLocation || hasSelfie) && (
        <div className="space-y-1 rounded-lg border border-line p-3">
          {hasLocation && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-body text-ink md:min-h-9">
              <Controller control={control} name="clearLocation" render={({ field }) => <Checkbox checked={!!field.value} onCheckedChange={(v) => field.onChange(v === true)} />} />
              Clear the punch locations
            </label>
          )}
          {hasSelfie && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-body text-ink md:min-h-9">
              <Controller control={control} name="clearSelfies" render={({ field }) => <Checkbox checked={!!field.value} onCheckedChange={(v) => field.onChange(v === true)} />} />
              Delete the punch selfies
            </label>
          )}
          <p className="text-caption text-ink-3">For details captured by mistake. They can&apos;t be brought back.</p>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="status">Status</Label>
        <Controller
          control={control}
          name="status"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="status" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AUTO">Automatic (from punches, leave and holidays)</SelectItem>
                {OVERRIDE_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    <span className={cn("size-2 rounded-full", STATUS_META[s].dot)} /> {STATUS_META[s].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {overLeave && (
          <p className="flex items-start gap-1.5 text-caption text-ink-2">
            <TreePalm aria-hidden className="mt-0.5 size-3.5 shrink-0 text-st-leave" />
            An approved leave covers this day. The status you pick wins, but the leave stays on record and in the balance; cancel it under Requests to give the day back.
          </p>
        )}
      </div>
      {onLeave && (
        <div className="grid gap-3 rounded-lg bg-sunken p-3 sm:grid-cols-[1fr_9rem]">
          <div className="space-y-1.5">
            <Label htmlFor="leaveTypeId">Leave type</Label>
            <Controller
              control={control}
              name="leaveTypeId"
              render={({ field }) => (
                <Select value={field.value ? String(field.value) : ""} onValueChange={(v) => field.onChange(Number(v))}>
                  <SelectTrigger id="leaveTypeId" className="w-full" aria-invalid={!!errors.leaveTypeId}>
                    <SelectValue placeholder="Pick a leave type" />
                  </SelectTrigger>
                  <SelectContent>
                    {day.leaveTypes.map((t) => (
                      <SelectItem key={t.id} value={String(t.id)}>
                        {t.name} <span className="text-ink-3 tabular-nums">· {t.isPaid ? fmtLeft(t.available) : "unpaid"}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {err(errors.leaveTypeId?.message)}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="leaveHalf">Length</Label>
            <Controller
              control={control}
              name="leaveHalf"
              render={({ field }) => (
                <Select value={field.value ?? "NONE"} onValueChange={field.onChange}>
                  <SelectTrigger id="leaveHalf" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Full day</SelectItem>
                    <SelectItem value="FIRST">First half</SelectItem>
                    <SelectItem value="SECOND">Second half</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          <p className="text-caption text-ink-3 sm:col-span-2">Recorded as an approved leave: it comes out of this leave type&apos;s balance, and unpaid leave is loss of pay.</p>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="remarks">Remarks</Label>
        <Textarea id="remarks" rows={2} placeholder="Shown on the muster and in exports" {...register("remarks")} />
        {err(errors.remarks?.message)}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reason">Reason for the change</Label>
        <Textarea id="reason" rows={2} placeholder="e.g. Biometric was down; confirmed with the manager" aria-invalid={!!errors.reason} {...register("reason")} />
        {err(errors.reason?.message)}
        <p className="text-caption text-ink-3">Required. Saved in the history with who changed what.</p>
      </div>
      {formError && (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {formError}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending} className="h-11 w-full sm:h-10 sm:w-auto">
          Cancel
        </Button>
        <Button type="submit" disabled={pending} aria-busy={pending || undefined} className="h-11 w-full sm:h-10 sm:w-auto">
          {pending && <Loader2 className="animate-spin" />}
          Save change
        </Button>
      </div>
    </form>
  );
}
