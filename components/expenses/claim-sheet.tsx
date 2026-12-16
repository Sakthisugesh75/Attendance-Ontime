"use client";

import { CircleAlert, Loader2, Paperclip, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { DrawerContent, drawerBody, drawerDescription, drawerFooter, drawerHeader, drawerTitle } from "@/components/requests/drawer";
import { EmployeeCombobox, type EntryEmployee } from "@/components/requests/employee-combobox";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { createClaimFor, editClaim, submitClaim } from "@/lib/actions/expenses";
import type { ClaimRow } from "@/lib/expenses";
import { istDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EXPENSE_STATUS_META, formatRupees, RECEIPT_MAX_BYTES } from "@/lib/validations/expenses";

export type ClaimCategory = { id: number; name: string; receiptRequired: boolean; limit: number | null };

type Errors = Partial<Record<"employeeId" | "categoryId" | "expenseDate" | "amount" | "description" | "receipt" | "form", string>>;

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p className="flex items-center gap-1.5 text-caption text-danger">
      <CircleAlert aria-hidden className="size-3.5 shrink-0" />
      {message}
    </p>
  ) : null;
}

/**
 * HR modes (expenses.manage): "create" records a claim for an employee; "edit" changes any field of
 * an existing claim. The category's limit and receipt rule are shown but don't block HR.
 */
export type ClaimAdminMode = { mode: "create"; employees: EntryEmployee[] } | { mode: "edit"; claim: ClaimRow };

/** New expense claim: category, date, amount, what it was for and the receipt. */
export function ClaimSheet({ open, onOpenChange, categories, admin }: { open: boolean; onOpenChange: (o: boolean) => void; categories: ClaimCategory[]; admin?: ClaimAdminMode }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState(istDate());
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [employeeId, setEmployeeId] = useState<number | null>(null);
  const [approveNow, setApproveNow] = useState(true);
  const [note, setNote] = useState("");
  const [removeExisting, setRemoveExisting] = useState(false);
  const editing = admin?.mode === "edit" ? admin.claim : null;

  useEffect(() => {
    if (open) {
      setCategoryId(editing ? String(editing.categoryId) : "");
      setDate(editing ? editing.expenseDate : istDate());
      setAmount(editing ? String(editing.amount) : "");
      setDescription(editing ? editing.description : "");
      setReceipt(null);
      setErrors({});
      setEmployeeId(null);
      setApproveNow(true);
      setNote("");
      setRemoveExisting(false);
    }
  }, [open, editing]);

  // An edited claim keeps its category in the list even if it has been turned off since.
  const options = editing && !categories.some((c) => c.id === editing.categoryId) ? [...categories, { id: editing.categoryId, name: editing.category, receiptRequired: false, limit: null }] : categories;
  const category = options.find((c) => String(c.id) === categoryId);
  const amountNum = Number(amount);
  const overLimit = !!category && category.limit !== null && amountNum > category.limit;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (admin?.mode === "create" && !employeeId) next.employeeId = "Pick the employee";
    if (!categoryId) next.categoryId = "Pick a category";
    if (!date) next.expenseDate = "Pick the date of the expense";
    if (!(amountNum > 0)) next.amount = "Enter the amount";
    else if (overLimit && !admin) next.amount = `${category!.name} claims are limited to ${formatRupees(category!.limit!)} each`;
    if (description.trim().length < 3) next.description = "Say what it was for";
    if (category?.receiptRequired && !receipt && !admin) next.receipt = `${category.name} claims need a receipt`;
    setErrors(next);
    if (Object.keys(next).length) return;

    const form = new FormData();
    form.set("categoryId", categoryId);
    form.set("expenseDate", date);
    form.set("amount", amount);
    form.set("description", description);
    if (receipt) form.set("receipt", receipt);
    if (admin) form.set("note", note);
    if (admin?.mode === "create") {
      form.set("employeeId", String(employeeId));
      form.set("approve", approveNow ? "1" : "0");
    }
    if (editing) {
      form.set("id", String(editing.id));
      if (removeExisting) form.set("removeReceipt", "1");
    }
    start(async () => {
      const res = admin?.mode === "create" ? await createClaimFor(form) : editing ? await editClaim(form) : await submitClaim(form);
      if (!res.ok) {
        const key = (res.field && ["employeeId", "categoryId", "expenseDate", "amount", "description", "receipt"].includes(res.field) ? res.field : "form") as keyof Errors;
        return setErrors({ [key]: res.error });
      }
      toast.success(res.message);
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DrawerContent size="form">
        <SheetHeader className={drawerHeader}>
          <SheetTitle className={drawerTitle}>{editing ? "Edit expense claim" : admin ? "Record a claim for an employee" : "New expense claim"}</SheetTitle>
          <SheetDescription className={drawerDescription}>
            {editing
              ? `${editing.employee.name} · ${EXPENSE_STATUS_META[editing.status].label}. The status stays as it is.`
              : admin
                ? "For a bill handed to HR. It skips the manager step."
                : "Your reporting manager approves it first, then HR, and HR marks it paid."}
          </SheetDescription>
        </SheetHeader>
        <form id="claim-form" onSubmit={submit} noValidate className={cn(drawerBody, "space-y-5")}>
          {admin?.mode === "create" && (
            <div className="space-y-1.5">
              <Label htmlFor="claim-employee">Employee</Label>
              <EmployeeCombobox id="claim-employee" employees={admin.employees} value={employeeId} onChange={setEmployeeId} invalid={!!errors.employeeId} />
              <FieldError message={errors.employeeId} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="claim-category">Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="claim-category" className="w-full" aria-invalid={!!errors.categoryId}>
                <SelectValue placeholder="Pick a category" />
              </SelectTrigger>
              <SelectContent>
                {options.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                    {c.limit !== null && <span className="text-ink-3 tabular-nums"> · up to {formatRupees(c.limit)}</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError message={errors.categoryId} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="claim-date">Date of expense</Label>
              <Input id="claim-date" type="date" max={istDate()} value={date} onChange={(e) => setDate(e.target.value)} className="tabular-nums" aria-invalid={!!errors.expenseDate} />
              <FieldError message={errors.expenseDate} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claim-amount">Amount</Label>
              <div className="relative">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-ink-3">
                  ₹
                </span>
                <Input
                  id="claim-amount"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="pl-8 tabular-nums"
                  aria-invalid={!!errors.amount || overLimit}
                />
              </div>
              {errors.amount ? (
                <FieldError message={errors.amount} />
              ) : category?.limit != null ? (
                <p className={cn("text-caption tabular-nums", overLimit ? (admin ? "text-st-late-fg" : "text-danger") : "text-ink-3")}>
                  Limit {formatRupees(category.limit)} per claim{overLimit && admin ? " · over the limit, allowed for HR" : ""}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="claim-description">What was it for?</Label>
            <Textarea
              id="claim-description"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Auto fare to the client office in Peelamedu and back"
              aria-invalid={!!errors.description}
            />
            <FieldError message={errors.description} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="claim-receipt-button">Receipt{admin || (category && !category.receiptRequired) ? " (optional)" : ""}</Label>
            {editing?.hasReceipt && !receipt && (
              <div className="flex items-center gap-2 rounded-full border border-line bg-glass py-1 pr-1 pl-3">
                <Paperclip aria-hidden className="size-4 shrink-0 text-ink-3" />
                <span className={cn("min-w-0 flex-1 truncate text-body", removeExisting ? "text-ink-3 line-through" : "text-ink")}>Current receipt</span>
                {removeExisting ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setRemoveExisting(false)}>
                    Keep it
                  </Button>
                ) : (
                  <>
                    <a href={`/api/expenses/${editing.id}/receipt`} target="_blank" rel="noreferrer" className="text-caption text-brand-ink hover:underline">
                      View
                    </a>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove the current receipt" onClick={() => setRemoveExisting(true)}>
                      <X />
                    </Button>
                  </>
                )}
              </div>
            )}
            {receipt ? (
              <div className="flex items-center gap-2 rounded-full border border-line bg-glass py-1 pr-1 pl-3">
                <Paperclip aria-hidden className="size-4 shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1 truncate text-body text-ink">{receipt.name}</span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove receipt" onClick={() => setReceipt(null)}>
                  <X />
                </Button>
              </div>
            ) : (
              <Button id="claim-receipt-button" type="button" variant="outline" onClick={() => fileInput.current?.click()}>
                <Paperclip /> {editing?.hasReceipt ? "Replace receipt" : "Attach receipt"}
              </Button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (f.size > RECEIPT_MAX_BYTES) return setErrors((x) => ({ ...x, receipt: "The receipt must be 5 MB or smaller" }));
                setErrors((x) => ({ ...x, receipt: undefined }));
                setReceipt(f);
              }}
            />
            {errors.receipt ? <FieldError message={errors.receipt} /> : <p className="text-caption text-ink-3">A photo or PDF of the bill, up to 5 MB.</p>}
          </div>

          {admin?.mode === "create" && (
            <label htmlFor="claim-approve-now" className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-surface px-4 py-3 transition-colors has-data-[state=checked]:border-brand has-data-[state=checked]:bg-brand-subtle">
              <Checkbox id="claim-approve-now" className="mt-0.5" checked={approveNow} onCheckedChange={(c) => setApproveNow(c === true)} />
              <span className="min-w-0 text-body">
                <span className="block font-medium text-ink">Approve now</span>
                <span className="block text-caption text-ink-2">{approveNow ? "It's ready to pay straight away." : "It waits in Approvals for HR."}</span>
              </span>
            </label>
          )}

          {admin && (
            <div className="space-y-1.5">
              <Label htmlFor="claim-note">
                Note for the record <span className="font-normal text-ink-3">(optional)</span>
              </Label>
              <Textarea id="claim-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Kept in the audit log" />
            </div>
          )}

          {errors.form && (
            <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {errors.form}
            </p>
          )}
        </form>
        <SheetFooter className={drawerFooter}>
          <Button type="button" variant="outline" className="max-md:h-12 max-md:flex-1" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form="claim-form" className="max-md:h-12 max-md:flex-1" disabled={pending} aria-busy={pending || undefined}>
            {pending && <Loader2 className="animate-spin" />}
            {editing ? "Save changes" : admin ? (approveNow ? "Record & approve" : "Record claim") : "Submit claim"}
          </Button>
        </SheetFooter>
      </DrawerContent>
    </Sheet>
  );
}
