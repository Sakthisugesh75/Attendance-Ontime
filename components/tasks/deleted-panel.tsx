"use client";

import { Loader2, RotateCcw, Search, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/page-header";
import * as T from "@/components/reports/table-styles";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { purgeTask, restoreTask } from "@/lib/actions/tasks";
import type { DeletedTaskRow } from "@/lib/tasks/queries";
import { formatDate, formatTime, istDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { StageChip } from "./task-chips";

const when = (iso: string) => `${formatDate(istDate(new Date(iso)))}, ${formatTime(iso)}`;

/** Task admins: deleted tasks, with Restore and Delete for good. */
export function DeletedPanel({ rows, q: initialQ }: { rows: DeletedTaskRow[]; q?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [purging, setPurging] = useState<DeletedTaskRow | null>(null);
  const [q, setQ] = useState(initialQ ?? "");

  useEffect(() => {
    if (q === (initialQ ?? "")) return;
    const t = window.setTimeout(() => {
      const next = new URLSearchParams(searchParams.toString());
      if (q.trim()) next.set("q", q.trim());
      else next.delete("q");
      router.replace(`${pathname}?${next}`, { scroll: false });
    }, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const restore = (r: DeletedTaskRow) => {
    setBusyId(r.id);
    start(async () => {
      const res = await restoreTask(r.id);
      setBusyId(null);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.message);
      router.refresh();
    });
  };

  return (
    <section className={T.tablePanel}>
      <div className={T.toolbar}>
        <div className={T.searchBox}>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by title" className="pl-9" aria-label="Search deleted tasks by title" />
        </div>
        <p className="text-caption text-ink-3">Restore puts a task back as it was. Delete for good also removes its comments and history.</p>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Trash2} art="thumbs" title={q ? "No deleted tasks match" : "No deleted tasks"}>
          {q ? "Try another title." : "Tasks people delete show up here, so they can be brought back."}
        </EmptyState>
      ) : (
        <>
          <Table className="hidden md:table">
            <TableHeader>
              <TableRow className={T.headRow}>
                <TableHead className={T.th}>Task</TableHead>
                <TableHead className={T.th}>Stage</TableHead>
                <TableHead className={T.th}>Who does it</TableHead>
                <TableHead className={T.th}>Deleted</TableHead>
                <TableHead className={cn(T.th, "w-56")}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className={T.row}>
                  <TableCell className={cn(T.td, "max-w-96")}>
                    <span className="block truncate font-medium text-ink">{r.title}</span>
                    <span className="block truncate text-caption text-ink-3">Given by {r.createdByName}</span>
                  </TableCell>
                  <TableCell className={T.td}>
                    <StageChip stage={r.stage} />
                  </TableCell>
                  <TableCell className={T.td}>
                    <span className="block text-ink">{r.assignee.name}</span>
                    <span className="block text-caption text-ink-3 tabular-nums">{r.assignee.code}</span>
                  </TableCell>
                  <TableCell className={cn(T.td, "tabular-nums")}>
                    <span className="block">{when(r.deletedAt)}</span>
                    {r.deletedBy && <span className="block text-caption text-ink-3">by {r.deletedBy}</span>}
                  </TableCell>
                  <TableCell className={cn(T.td, "py-2 text-right whitespace-nowrap")}>
                    <Actions r={r} busy={pending && busyId === r.id} disabled={pending} onRestore={() => restore(r)} onPurge={() => setPurging(r)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ul className="divide-y divide-line md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="space-y-2 px-4 py-3">
                <p className="text-body font-medium break-words text-ink">{r.title}</p>
                <p className="text-caption text-ink-3 tabular-nums">
                  {r.assignee.name} · deleted {when(r.deletedAt)}
                  {r.deletedBy ? ` by ${r.deletedBy}` : ""}
                </p>
                <Actions r={r} busy={pending && busyId === r.id} disabled={pending} onRestore={() => restore(r)} onPurge={() => setPurging(r)} />
              </li>
            ))}
          </ul>
          <div className={T.footer}>
            <span>
              <span className="tabular-nums">{rows.length}</span> deleted task{rows.length === 1 ? "" : "s"}
            </span>
          </div>
        </>
      )}
      <PurgeDialog task={purging} onClose={() => setPurging(null)} />
    </section>
  );
}

function Actions({ r, busy, disabled, onRestore, onPurge }: { r: DeletedTaskRow; busy: boolean; disabled: boolean; onRestore: () => void; onPurge: () => void }) {
  return (
    <span className="inline-flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={onRestore} disabled={disabled} aria-busy={busy || undefined} aria-label={`Restore ${r.title}`}>
        {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
      </Button>
      <Button variant="ghost" size="sm" className="text-danger" onClick={onPurge} disabled={disabled} aria-label={`Delete ${r.title} for good`}>
        <Trash2 /> Delete for good
      </Button>
    </span>
  );
}

function PurgeDialog({ task, onClose }: { task: DeletedTaskRow | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const go = () =>
    task &&
    start(async () => {
      setError("");
      const res = await purgeTask(task.id, reason);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setReason("");
      onClose();
      router.refresh();
    });
  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && !pending && (setError(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        {task && (
          <>
            <DialogHeader>
              <DialogTitle className="text-title-3 text-ink">Delete &ldquo;{task.title}&rdquo; for good?</DialogTitle>
              <DialogDescription className="text-body text-ink-2">The task, its comments and its history are removed and can&apos;t be restored. The audit log keeps a copy.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="purge-reason">Reason (optional)</Label>
              <Textarea id="purge-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Kept in the audit log" />
            </div>
            {error && (
              <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={go} disabled={pending} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                Delete for good
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
