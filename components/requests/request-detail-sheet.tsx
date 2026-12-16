"use client";

import { Ban, Check, CircleAlert, CircleCheck, CircleX, ClipboardPen, Hourglass, Loader2, Pencil, RotateCcw, Trash2, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { StatusChip } from "@/components/attendance/status-chip";
import { EmployeeAvatar } from "@/components/employees/employee-avatar";
import { Button } from "@/components/ui/button";
import { showMoment } from "@/components/moments/moment-host";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { decideRequests, deleteRequest, loadEditOptions, loadRequestDetail, reopenRequest, revokeRequest, type EditOptions } from "@/lib/actions/requests";
import { decisionMoment } from "@/lib/moments";
import type { RequestDetail, RequestRow } from "@/lib/requests";
import type { AttendanceStatus } from "@prisma/client";
import { formatDate, WEEKDAYS, weekdayOf } from "@/lib/time";
import { canDecideStep, isFirstStepApproval, waitingLabel, type ApproverLevel } from "@/lib/approval-flow";
import { cn } from "@/lib/utils";
import { fmtNum, formatMinutes, minutesBetween, REQUEST_STATUS_META } from "@/lib/validations/requests";
import { AttachmentLink, requestWhen } from "./request-meta";
import { RequestSheet } from "./request-sheet";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "./drawer";
import { RequestStatusChip, RequestTypeChip } from "./request-chips";

/** Approver's view of one request: who, what, balance impact, the attendance on those days, decide. */
export function RequestDetailSheet({
  id,
  onClose,
  currentUserId,
  isSuperAdmin,
  level,
}: {
  id: number | null;
  onClose: () => void;
  currentUserId: number;
  isSuperAdmin: boolean;
  level: ApproverLevel;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [comment, setComment] = useState("");
  const [commentError, setCommentError] = useState("");
  const [pending, start] = useTransition();
  const [deciding, setDeciding] = useState<"APPROVE" | "REJECT" | null>(null);
  const [moreReason, setMoreReason] = useState(false);
  // Admin changes: edit (in the request sheet), cancel an approved one, reopen, delete.
  const [canManage, setCanManage] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<EditOptions | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [confirm, setConfirm] = useState<ManageAction | null>(null);

  useEffect(() => {
    if (id === null) return;
    let live = true;
    setDetail(null);
    setLoadError("");
    setComment("");
    setCommentError("");
    setMoreReason(false);
    setCanManage(false);
    loadRequestDetail(id).then((res) => {
      if (!live) return;
      if (res.ok) {
        setDetail(res.detail);
        setCanManage(res.canManage);
      } else setLoadError(res.error);
    });
    return () => {
      live = false;
    };
  }, [id, reloadKey]);

  const startEdit = async () => {
    if (!detail) return;
    setLoadingEdit(true);
    const res = await loadEditOptions(detail.request.id);
    setLoadingEdit(false);
    if (!res.ok) return void toast.error(res.error);
    setEditing(res);
  };

  const r = detail?.request;
  const open = r ? r.status === "PENDING" || r.status === "CANCEL_REQUESTED" : false;
  const own = !!r && r.employee.userId === currentUserId && !isSuperAdmin;
  const cancelling = r?.status === "CANCEL_REQUESTED";
  // Their turn under the approval flow; a team lead's approval of a two-step request forwards it.
  const decidable = open && !own && !!r && canDecideStep(r.nextStep, level);
  const forwards = !!r && isFirstStepApproval(r.nextStep, level);

  const decide = (decision: "APPROVE" | "REJECT") =>
    start(async () => {
      if (!r) return;
      setCommentError("");
      if (decision === "REJECT" && comment.trim().length < 3) {
        setCommentError("Add a comment saying why.");
        return;
      }
      setDeciding(decision);
      const res = await decideRequests({ ids: [r.id], decision, comment });
      setDeciding(null);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const m = decisionMoment(decision === "APPROVE", r.employee.name.split(" ")[0]);
      showMoment(cancelling ? { ...m, title: decision === "APPROVE" ? "Cancellation approved" : "Cancellation declined" } : { ...m, title: res.message });
      onClose();
      router.refresh();
    });

  const longReason = !!r && (r.reason.length > 220 || r.reason.split("\n").length > 3);
  const DecidedIcon = r ? DECIDED_ICON[r.status] : CircleCheck;

  return (
    <>
    <Sheet open={id !== null && !editing} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent aria-busy={!detail && !loadError}>
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={drawerTitle}>{r ? `${r.leaveType?.name ?? REQUEST_LABEL[r.type]} request` : "Request"}</SheetTitle>
          <SheetDescription className={drawerDescription}>{r ? `#${r.id} · ${r.enteredByName ? "entered" : "sent"} ${formatDate(r.createdAt)}` : "Loading…"}</SheetDescription>
        </SheetHeader>

        <div className={cn(drawerBody, "space-y-6")}>
          {loadError ? (
            <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {loadError}
            </p>
          ) : !detail || !r ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/2 rounded-xs" />
                  <Skeleton className="h-3 w-1/3 rounded-xs" />
                </div>
              </div>
              <Skeleton className="h-6 w-2/3 rounded-xs" />
              <Skeleton className="h-20 w-full rounded-xs" />
              <Skeleton className="h-40 w-full rounded-xs" />
            </div>
          ) : (
            <>
              {/* Leave request card (DESIGN.md §4.5) */}
              <section className="space-y-4 rounded-lg border border-line bg-surface p-4">
                <div className="flex items-start gap-3">
                  <EmployeeAvatar name={r.employee.name} photo={r.employee.photo} className="size-10" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium text-ink">{r.employee.name}</p>
                    <p className="truncate text-caption text-ink-3">
                      <span className="tabular-nums [font-feature-settings:'zero']">{r.employee.code}</span>
                      {[detail.employee.designation, detail.employee.department].filter(Boolean).map((x) => ` · ${x}`)}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <RequestTypeChip type={r.type} label={r.leaveType?.name} />
                  <RequestStatusChip status={r.status} />
                </div>

                <div>
                  <p className="text-title-3 text-ink tabular-nums">{requestWhen(r)}</p>
                  {detail.balance &&
                    (detail.balance.isPaid ? (
                      <p className="mt-0.5 text-body text-ink-2 tabular-nums">
                        {detail.balance.name} balance {fmtNum(detail.balance.available)} →{" "}
                        <span className={cn("font-semibold text-ink", detail.balance.after < 0 && "text-danger")}>{fmtNum(detail.balance.after)}</span>
                        <span className="text-ink-3"> · {detail.balance.year}</span>
                      </p>
                    ) : (
                      <p className="mt-0.5 text-body text-ink-2">{detail.balance.name} is unpaid. No balance is used.</p>
                    ))}
                  {detail.balance?.isPaid && detail.balance.after < 0 && open && !cancelling && (
                    <p className="mt-1 flex gap-1.5 text-caption text-danger">
                      <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
                      Not enough balance. Approving will fail; ask them to apply as Loss of Pay.
                    </p>
                  )}
                  {r.type === "PERMISSION" && r.startTime && r.endTime && (
                    <p className="mt-1 text-caption text-ink-3 tabular-nums">
                      {formatMinutes(minutesBetween(r.startTime, r.endTime))} (limit {formatMinutes(detail.caps.permissionMaxMinutes)}) · {detail.permissionsThisMonth ?? 0} other permission
                      {detail.permissionsThisMonth === 1 ? "" : "s"} this month (limit {detail.caps.permissionPerMonth})
                    </p>
                  )}
                </div>

                <figure>
                  <figcaption className="text-caption text-ink-3">{r.type === "ON_DUTY" ? "Purpose" : "Reason"}</figcaption>
                  <blockquote className={cn("mt-1 border-l-2 border-line-strong pl-3 text-body whitespace-pre-line text-ink-2", longReason && !moreReason && "line-clamp-3")}>{r.reason}</blockquote>
                  {longReason && (
                    <button type="button" onClick={() => setMoreReason((m) => !m)} className="mt-1 pl-3 text-caption text-brand-ink hover:underline focus-visible:underline focus-visible:outline-none">
                      {moreReason ? "Less" : "More"}
                    </button>
                  )}
                </figure>

                {(r.hasAttachment || r.enteredByName) && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {r.hasAttachment && <AttachmentLink id={r.id} />}
                    {r.enteredByName && (
                      <p className="flex items-center gap-1.5 text-caption text-ink-3">
                        <ClipboardPen aria-hidden className="size-3.5" />
                        Entered by {r.enteredByName} on {r.employee.name}&rsquo;s behalf
                      </p>
                    )}
                  </div>
                )}

                {cancelling && (
                  <div className="rounded-md border border-dashed border-st-pending bg-st-pending-tint px-3 py-2.5 text-st-pending-fg">
                    <p className="flex items-center gap-1.5 text-label">
                      <Hourglass aria-hidden className="size-3.5" />
                      Cancellation requested
                    </p>
                    <p className="mt-1 text-body">{detail.cancellationReason ?? "No reason given."}</p>
                    <p className="mt-1 text-caption">Approving the cancellation removes the request{r.type === "LEAVE" ? " and returns the days to the balance" : ""}.</p>
                  </div>
                )}

                {(detail.wfhOverCap || detail.overlaps.length > 0) && (
                  <div className="space-y-2 rounded-md bg-st-late-tint px-3 py-2.5 text-st-late-fg">
                    {detail.wfhOverCap && (
                      <p className="flex gap-1.5 text-body">
                        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                        Goes past the WFH limit of {detail.caps.wfhPerMonth} days a month.
                      </p>
                    )}
                    {detail.overlaps.length > 0 && (
                      <div>
                        <p className="flex items-center gap-1.5 text-label">
                          <TriangleAlert aria-hidden className="size-4 shrink-0" />
                          Other requests on these dates
                        </p>
                        <ul className="mt-1.5 space-y-1.5 pl-5.5">
                          {detail.overlaps.map((o) => (
                            <li key={o.id} className="flex items-center justify-between gap-2 text-body tabular-nums">
                              <span className="min-w-0 truncate">{o.label}</span>
                              <RequestStatusChip status={o.status} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Decided: one collapsed outcome line */}
              {!open && (r.decisionComment || r.decidedAt) && (
                <section className="rounded-lg border border-line bg-surface px-4 py-3">
                  <p className="flex items-start gap-2 text-body text-ink">
                    <DecidedIcon aria-hidden className={cn("mt-0.5 size-4 shrink-0", DECIDED_TONE[r.status])} />
                    <span className="min-w-0 tabular-nums">
                      <span className="font-medium">{REQUEST_STATUS_META[r.status].label}</span>
                      {r.approverName ? ` by ${r.approverName}` : ""}
                      {r.decidedAt && <span className="text-ink-3"> · {r.decidedAt}</span>}
                    </span>
                  </p>
                  {r.decisionComment && <p className="mt-1.5 border-l-2 border-line pl-3 text-body text-ink-2">{r.decisionComment}</p>}
                </section>
              )}

              <section>
                <h3 className="text-label text-ink">Attendance on these days</h3>
                <ul className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
                  {detail.days.map((d) => (
                    <li key={d.date} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-body">
                      <span className="min-w-0 text-ink tabular-nums">
                        {formatDate(d.date).slice(0, 6)} <span className="text-caption text-ink-3">{WEEKDAYS[weekdayOf(d.date)]!.slice(0, 3)}</span>
                      </span>
                      <span className="ml-auto text-caption text-ink-3 tabular-nums">{d.in ? `${d.in} – ${d.out ?? "…"}` : ""}</span>
                      <StatusChip status={d.status as AttendanceStatus | null} label={d.holiday && d.status === "HOLIDAY" ? d.holiday : d.status ? undefined : "Upcoming"} />
                    </li>
                  ))}
                </ul>
              </section>

              {open && r.firstApproverName && (
                <section className="rounded-lg border border-line bg-surface px-4 py-3">
                  <p className="flex items-start gap-2 text-body text-ink">
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-st-present-fg" />
                    <span>
                      <span className="font-medium">Approved by {r.firstApproverName}</span> <span className="text-ink-3">· team lead, step 1 of 2</span>
                    </span>
                  </p>
                  {r.firstComment && <p className="mt-1.5 border-l-2 border-line pl-3 text-body text-ink-2">{r.firstComment}</p>}
                </section>
              )}

              {open && !own && !decidable && (
                <p className="flex gap-2 rounded-md bg-sunken px-3 py-2.5 text-body text-ink-2">
                  <Hourglass aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
                  {waitingLabel(r.nextStep, r.firstApproverName) ?? "Waiting for an admin"}. Only an admin can make this decision.
                </p>
              )}

              {decidable && (
                <div className="space-y-1.5">
                  <Label htmlFor="decision-comment" className="text-label text-ink">
                    Comment <span className="font-normal text-ink-3">(needed to reject)</span>
                  </Label>
                  <Textarea
                    id="decision-comment"
                    rows={2}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Shown to the employee"
                    aria-invalid={!!commentError}
                    aria-describedby={commentError ? "decision-comment-error" : undefined}
                    className="text-m-body md:text-body"
                  />
                  {commentError && (
                    <p id="decision-comment-error" className="flex items-center gap-1.5 text-caption text-danger">
                      <CircleAlert aria-hidden className="size-3.5 shrink-0" />
                      {commentError}
                    </p>
                  )}
                </div>
              )}
              {open && own && <p className="rounded-md bg-sunken px-3 py-2.5 text-body text-ink-2">This is your own request. Another approver has to decide it.</p>}

              {canManage && (
                <section aria-labelledby="manage-title" className="space-y-2 border-t border-line pt-4">
                  <h3 id="manage-title" className="text-label text-ink">
                    Change this request
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" className="max-md:h-11" onClick={startEdit} disabled={loadingEdit || pending} aria-busy={loadingEdit || undefined}>
                      {loadingEdit ? <Loader2 className="animate-spin" /> : <Pencil />}
                      Edit
                    </Button>
                    {(r.status === "APPROVED" || r.status === "CANCEL_REQUESTED") && (
                      <Button variant="outline" size="sm" className="max-md:h-11" onClick={() => setConfirm("revoke")} disabled={pending}>
                        <Ban /> Cancel request
                      </Button>
                    )}
                    {(r.status === "REJECTED" || r.status === "CANCELLED") && (
                      <Button variant="outline" size="sm" className="max-md:h-11" onClick={() => setConfirm("reopen")} disabled={pending}>
                        <RotateCcw /> Reopen
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="text-danger hover:text-danger max-md:h-11" onClick={() => setConfirm("delete")} disabled={pending}>
                      <Trash2 /> Delete
                    </Button>
                  </div>
                  <p className="text-caption text-ink-3">Every change is kept in the audit log and the employee is told.</p>
                </section>
              )}
            </>
          )}
        </div>

        {decidable && (
          <SheetFooter className={drawerFooter}>
            <Button variant="outline" className="text-danger hover:text-danger max-md:h-12 max-md:flex-1" onClick={() => decide("REJECT")} disabled={pending} aria-busy={deciding === "REJECT"}>
              {deciding === "REJECT" ? <Loader2 className="animate-spin" /> : <X />}
              {cancelling ? "Keep approved" : "Reject"}
            </Button>
            <Button variant="mint" className="max-md:h-12 max-md:flex-1" onClick={() => decide("APPROVE")} disabled={pending} aria-busy={deciding === "APPROVE"}>
              {deciding === "APPROVE" ? <Loader2 className="animate-spin" /> : <Check />}
              {cancelling ? "Approve cancellation" : forwards ? "Approve and send to admin" : "Approve"}
            </Button>
          </SheetFooter>
        )}
      </DrawerContent>
    </Sheet>

    {editing && r && (
      <RequestSheet
        open
        onOpenChange={(o) => !o && setEditing(null)}
        options={editing.options}
        edit={{
          id: r.id,
          values: editing.values,
          employeeName: editing.employee.name,
          statusLabel: REQUEST_STATUS_META[editing.status].label,
          approved: editing.status === "APPROVED" || editing.status === "CANCEL_REQUESTED",
          holdsDates: editing.status === "PENDING" || editing.status === "APPROVED" || editing.status === "CANCEL_REQUESTED",
          hasAttachment: editing.hasAttachment,
          onSaved: () => setReloadKey((k) => k + 1),
        }}
      />
    )}

    {r && (
      <ManageDialog
        action={confirm}
        request={r}
        onOpenChange={(o) => !o && setConfirm(null)}
        onDone={(action) => {
          setConfirm(null);
          if (action === "delete") onClose();
          else setReloadKey((k) => k + 1);
          router.refresh();
        }}
      />
    )}
    </>
  );
}

type ManageAction = "revoke" | "reopen" | "delete";

const MANAGE_COPY: Record<ManageAction, { title: string; body: (r: RequestRow) => string; button: string }> = {
  revoke: {
    title: "Cancel this approved request?",
    body: (r) =>
      r.type === "LEAVE"
        ? "The leave days go back to the balance and the attendance for those days is worked out again."
        : r.type === "REGULARIZATION"
          ? "The punch fix is taken back: the day's punches return to what they were before it, and the day is worked out again."
          : "The attendance for those days is worked out again without it.",
    button: "Cancel request",
  },
  reopen: {
    title: "Reopen this request?",
    body: () => "It goes back to pending and waits for a decision again. Dates, balance and limits are checked as for a new request.",
    button: "Reopen",
  },
  delete: {
    title: "Delete this request for good?",
    body: (r) =>
      `It disappears from every list and can't be brought back.${r.status === "APPROVED" || r.status === "CANCEL_REQUESTED" ? " It's approved, so its effect is taken back first (leave days returned, punch fix undone)." : ""}`,
    button: "Delete",
  },
};

/** Confirms an admin change, with an optional note that goes to the audit log and the employee. */
function ManageDialog({ action, request, onOpenChange, onDone }: { action: ManageAction | null; request: RequestRow; onOpenChange: (o: boolean) => void; onDone: (a: ManageAction) => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const copy = action ? MANAGE_COPY[action] : null;

  useEffect(() => {
    setNote("");
    setError("");
  }, [action]);

  const run = () =>
    start(async () => {
      if (!action) return;
      setError("");
      const fn = action === "revoke" ? revokeRequest : action === "reopen" ? reopenRequest : deleteRequest;
      const res = await fn(request.id, note);
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      if (res.warning) toast.warning(res.warning);
      onDone(action);
    });

  return (
    <Dialog open={!!action} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-[440px]">
        {copy && (
          <>
            <DialogHeader>
              <DialogTitle className="text-title-3 text-ink">{copy.title}</DialogTitle>
              <DialogDescription className="text-body text-ink-2">
                {request.employee.name} · {requestWhen(request)}. {copy.body(request)}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="manage-note">
                Note <span className="font-normal text-ink-3">(optional)</span>
              </Label>
              <Textarea id="manage-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Kept in the audit log and sent to the employee" />
            </div>
            {error && (
              <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Keep as it is
              </Button>
              <Button variant={action === "reopen" ? "default" : "destructive"} onClick={run} disabled={pending} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                {copy.button}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const DECIDED_ICON = { PENDING: Hourglass, CANCEL_REQUESTED: Hourglass, APPROVED: CircleCheck, REJECTED: CircleX, CANCELLED: Ban } as const;
const DECIDED_TONE = { PENDING: "text-st-pending", CANCEL_REQUESTED: "text-st-pending", APPROVED: "text-st-present", REJECTED: "text-st-absent", CANCELLED: "text-ink-3" } as const;

const REQUEST_LABEL = { LEAVE: "Leave", WFH: "WFH", PERMISSION: "Permission", ON_DUTY: "On-duty", REGULARIZATION: "Regularization" } as const;
