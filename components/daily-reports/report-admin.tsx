"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { drawerBody, drawerFooter } from "@/components/requests/drawer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetFooter } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { deleteDailyReport, editDailyReportFor, reopenDailyReport } from "@/lib/actions/daily-reports";
import type { TeamReportRow } from "@/lib/daily-reports";
import { formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { MAX_TASKS, TASK_STATUS_META, TASK_STATUSES, type TaskStatus } from "@/lib/validations/daily-reports";
import type { AnswerValue } from "@/lib/validations/report-forms";

type TaskDraft = { key: number; title: string; hours: string; status: TaskStatus };

/**
 * A reviewer edits someone's report for them: tasks, summary, plan, blockers and the custom
 * answers. Renders the drawer's body and footer. The review (if any) stays as it is.
 */
export function ReportEditForm({ report, onCancel, onSaved }: { report: TeamReportRow; onCancel: () => void; onSaved: () => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [tasks, setTasks] = useState<TaskDraft[]>(() => report.tasks.map((t, i) => ({ key: i, title: t.title, hours: t.hours === null ? "" : String(t.hours), status: t.status })));
  const [nextKey, setNextKey] = useState(report.tasks.length);
  const [summary, setSummary] = useState(report.summary);
  const [tomorrowPlan, setTomorrowPlan] = useState(report.tomorrowPlan);
  const [blockers, setBlockers] = useState(report.blockers);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => Object.fromEntries(report.answers.map((a) => [a.id, a.value])));
  const [reason, setReason] = useState("");
  const setTask = (key: number, patch: Partial<TaskDraft>) => setTasks((list) => list.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError("");
      const res = await editDailyReportFor({
        id: report.id,
        tasks: tasks.map((t) => ({ title: t.title.trim(), hours: t.hours === "" ? null : Number(t.hours), status: t.status })),
        summary,
        tomorrowPlan,
        blockers,
        answers: report.answers.map((a) => ({ id: a.id, value: answers[a.id] ?? null })),
        reason,
      });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      onSaved();
    });
  };

  return (
    <>
      <form id="report-edit" onSubmit={save} noValidate className={cn(drawerBody, "space-y-5")}>
        <p className="rounded-md bg-sunken px-3 py-2.5 text-body text-ink-2">
          You&apos;re changing {report.employee.name}&apos;s report for {formatDate(report.date)}. The change is kept in the audit log{report.reviewed ? " and the review stays as it is" : ""}.
        </p>

        <fieldset className="space-y-2">
          <legend className="text-label text-ink">Tasks</legend>
          {tasks.map((t, i) => (
            <div key={t.key} className="space-y-2 rounded-lg bg-glass p-3">
              <div className="flex items-start gap-2">
                <Textarea aria-label={`Task ${i + 1}`} rows={2} maxLength={1000} value={t.title} onChange={(e) => setTask(t.key, { title: e.target.value })} className="min-w-0 flex-1" />
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove task ${i + 1}`} onClick={() => setTasks((list) => list.filter((x) => x.key !== t.key))}>
                  <X />
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Input aria-label={`Task ${i + 1}: hours`} type="number" inputMode="decimal" min={0} max={24} step="0.25" placeholder="Hours" value={t.hours} onChange={(e) => setTask(t.key, { hours: e.target.value })} className="w-28 tabular-nums" />
                <Select value={t.status} onValueChange={(v) => setTask(t.key, { status: v as TaskStatus })}>
                  <SelectTrigger aria-label={`Task ${i + 1}: status`} className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TASK_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {TASK_STATUS_META[s].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ))}
          {!tasks.length && <p className="text-body text-ink-3">No tasks.</p>}
          {tasks.length < MAX_TASKS && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-3"
              onClick={() => {
                setTasks((list) => [...list, { key: nextKey, title: "", hours: "", status: "DONE" }]);
                setNextKey((k) => k + 1);
              }}
            >
              <Plus /> Add a task
            </Button>
          )}
        </fieldset>

        <TextField id="re-summary" label="Summary" value={summary} onChange={setSummary} max={2000} />
        {report.answers.map((a) => (
          <div key={a.id} className="space-y-1.5">
            <Label htmlFor={`re-a-${a.id}`}>{a.label}</Label>
            {a.type === "yesno" ? (
              <Select value={answers[a.id] === null || answers[a.id] === undefined ? "none" : answers[a.id] ? "yes" : "no"} onValueChange={(v) => setAnswers((s) => ({ ...s, [a.id]: v === "none" ? null : v === "yes" }))}>
                <SelectTrigger id={`re-a-${a.id}`} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="yes">Yes</SelectItem>
                  <SelectItem value="no">No</SelectItem>
                  <SelectItem value="none">No answer</SelectItem>
                </SelectContent>
              </Select>
            ) : a.type === "textarea" ? (
              <Textarea id={`re-a-${a.id}`} rows={3} maxLength={2000} value={String(answers[a.id] ?? "")} onChange={(e) => setAnswers((s) => ({ ...s, [a.id]: e.target.value }))} />
            ) : (
              <Input
                id={`re-a-${a.id}`}
                type={a.type === "number" ? "number" : a.type === "date" ? "date" : "text"}
                inputMode={a.type === "number" ? "decimal" : undefined}
                maxLength={2000}
                value={String(answers[a.id] ?? "")}
                onChange={(e) => setAnswers((s) => ({ ...s, [a.id]: e.target.value }))}
                className={cn((a.type === "number" || a.type === "date") && "tabular-nums")}
              />
            )}
          </div>
        ))}
        <TextField id="re-plan" label="Tomorrow" value={tomorrowPlan} onChange={setTomorrowPlan} max={1000} />
        <TextField id="re-blockers" label="Blockers" value={blockers} onChange={setBlockers} max={1000} />
        <TextField id="re-reason" label="Reason (optional)" value={reason} onChange={setReason} max={500} placeholder="Kept in the audit log" />
        {error && (
          <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
            {error}
          </p>
        )}
      </form>
      <SheetFooter className={drawerFooter}>
        <Button type="button" variant="outline" className="max-md:h-12 max-md:flex-1" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" form="report-edit" className="max-md:h-12 max-md:flex-1" disabled={pending} aria-busy={pending || undefined}>
          {pending && <Loader2 className="animate-spin" />}
          Save report
        </Button>
      </SheetFooter>
    </>
  );
}

function TextField({ id, label, value, onChange, max, placeholder }: { id: string; label: string; value: string; onChange: (v: string) => void; max: number; placeholder?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={3} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

/** Confirms reopening (taking the review off) or deleting a report, with an optional reason. */
export function ReportActionDialog({ kind, report, onClose, onDone }: { kind: "reopen" | "delete" | null; report: TeamReportRow; onClose: () => void; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const go = () =>
    start(async () => {
      setError("");
      const res = kind === "delete" ? await deleteDailyReport({ id: report.id, reason }) : await reopenDailyReport({ id: report.id, reason });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      setReason("");
      onDone();
    });
  const day = formatDate(report.date);
  return (
    <Dialog open={!!kind} onOpenChange={(o) => !o && !pending && (setError(""), onClose())}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="text-title-3 text-ink">{kind === "delete" ? `Delete ${report.employee.name}'s report for ${day}?` : `Reopen ${report.employee.name}'s report?`}</DialogTitle>
          <DialogDescription className="text-body text-ink-2">
            {kind === "delete"
              ? "The report is removed for good, and the day shows as not sent. Its content is kept in the audit log."
              : `The review${report.reviewed?.comment ? " and its comment are" : " is"} taken off, so the report waits for review again. ${report.employee.name} is told and can change it if the day is still open for reports.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="report-action-reason">Reason (optional)</Label>
          <Textarea id="report-action-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Kept in the audit log" />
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
          <Button variant={kind === "delete" ? "destructive" : "default"} onClick={go} disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            {kind === "delete" ? "Delete report" : "Reopen report"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
