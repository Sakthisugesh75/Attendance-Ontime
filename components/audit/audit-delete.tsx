"use client";

import { CircleAlert, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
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
import { DatePicker } from "@/components/ui/date-picker";
import { countAuditBefore, deleteAuditBefore, deleteAuditEntries } from "@/lib/actions/audit-log";
import { addDays, formatDate, istDate } from "@/lib/time";

function ErrorLine({ error }: { error: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {error}
    </p>
  );
}

/** Confirms deleting one entry or the ticked ones (Super Admin only). */
export function DeleteEntriesDialog({ ids, onClose, onDeleted }: { ids: number[] | null; onClose: () => void; onDeleted: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const n = ids?.length ?? 0;

  const close = () => {
    setError("");
    onClose();
  };

  const run = () =>
    start(async () => {
      if (!ids) return;
      setError("");
      const res = await deleteAuditEntries(ids);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onDeleted();
      close();
      router.refresh();
    });

  return (
    <AlertDialog open={!!ids} onOpenChange={(o) => !o && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-title-3 text-ink">{n === 1 ? `Delete entry #${ids![0]}?` : `Delete ${n} entries?`}</AlertDialogTitle>
          <AlertDialogDescription className="text-body text-ink-2">
            {n === 1 ? "It's gone for good." : "They're gone for good."} A new entry records that you deleted {n === 1 ? "it" : "them"}, so the clean-up itself stays visible.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ErrorLine error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={pending} aria-busy={pending} onClick={run}>
            {pending && <Loader2 className="animate-spin" />}
            {n === 1 ? "Delete entry" : `Delete ${n} entries`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "Delete entries older than…": everything logged before the picked IST day. */
export function DeleteOlderButton() {
  const router = useRouter();
  const today = istDate();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(() => addDays(today, -365));
  const [count, setCount] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let live = true;
    countAuditBefore(day)
      .then((c) => live && setCount(c))
      .catch(() => live && setCount(null));
    return () => {
      live = false;
    };
  }, [open, day]);

  const run = () =>
    start(async () => {
      setError("");
      const res = await deleteAuditBefore(day);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Trash2 /> Delete old entries
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setError("");
            setCount(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-title-3 text-ink">Delete old audit entries</AlertDialogTitle>
            <AlertDialogDescription className="text-body text-ink-2">
              Everything logged before the day you pick is deleted for good. That day and later stay. A new entry records how many went.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <p className="text-label font-medium text-ink">Delete entries from before</p>
            <DatePicker value={day} onChange={(d) => { setCount(null); setDay(d); }} max={today} label="Delete entries from before" className="w-full justify-start bg-glass" />
            <p className="text-caption text-ink-3" aria-live="polite">
              {count === null ? "Counting…" : count === 0 ? `Nothing was logged before ${formatDate(day)}.` : <><span className="tabular-nums">{count.toLocaleString("en-IN")}</span> {count === 1 ? "entry" : "entries"} will be deleted.</>}
            </p>
          </div>
          <ErrorLine error={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={pending || !count} aria-busy={pending} onClick={run}>
              {pending && <Loader2 className="animate-spin" />}
              {count ? `Delete ${count.toLocaleString("en-IN")} ${count === 1 ? "entry" : "entries"}` : "Delete entries"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
