"use client";

import { CircleCheck, FileSpreadsheet, Loader2, RotateCcw, TriangleAlert, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import * as T from "@/components/reports/table-styles";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { previewSalaryImport, saveSalaryImport, uploadSalarySheet, type ImportPreview } from "@/lib/actions/payroll";
import type { StoredSheet } from "@/lib/payroll/import";
import { guessColumns, type Cell, type ImportComponent } from "@/lib/payroll/import-map";
import { rupees } from "@/lib/payroll/types";
import { istDate, monthLabel } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ROLE_LABEL, type ColumnMap } from "@/lib/validations/payroll";
import { FormError, Note } from "./bits";

const FIXED_ROLES = ["ignore", "code", "name", "payable", "lop", "gross", "net", "newEarning", "newDeduction"] as const;
const toValue = (c: ColumnMap) => (c.role === "component" ? `c:${c.componentId}` : c.role);
const fromValue = (v: string): ColumnMap => (v.startsWith("c:") ? { role: "component", componentId: Number(v.slice(2)) } : { role: v as ColumnMap["role"], componentId: null });
const text = (c: Cell) => (c === null ? "" : String(c));

function lastMonth() {
  const d = new Date(`${istDate().slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

export function ImportPanel({ components }: { components: ImportComponent[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [upload, setUpload] = useState<StoredSheet | null>(null);
  const [sheet, setSheet] = useState(0);
  const [headerRow, setHeaderRow] = useState(1);
  const [columns, setColumns] = useState<ColumnMap[]>([]);
  const [month, setMonth] = useState(lastMonth());
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [setSalary, setSetSalary] = useState(false);
  const [replace, setReplace] = useState(false);

  const s = upload?.sheets[sheet];
  const headers = useMemo(() => (s ? (s.top[headerRow - 1] ?? []) : []), [s, headerRow]);
  const sample = s?.top[headerRow] ?? [];

  const reset = () => {
    setUpload(null);
    setPreview(null);
    setPicks({});
    setError("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const chooseSheet = (u: StoredSheet, index: number, row?: number) => {
    const sh = u.sheets[index]!;
    const r = row ?? sh.headerRow;
    setSheet(index);
    setHeaderRow(r);
    setColumns(row === undefined ? sh.columns : guessColumns(sh.top[r - 1] ?? [], components));
    setPreview(null);
    setPicks({});
  };

  const input = (p = picks) => ({ token: upload!.token, sheet, headerRow, month, columns, picks: p });

  const check = (p = picks) =>
    start(async () => {
      setError("");
      const res = await previewSalaryImport(input(p));
      if (!res.ok) return setError(res.error);
      setPreview(res.data);
      setReplace(false);
    });

  const save = () =>
    start(async () => {
      setError("");
      const res = await saveSalaryImport(input(), { replaceDraft: replace, setSalary });
      if (!res.ok) return setError(res.error);
      toast.success(res.message);
      reset();
      router.push(month === istDate().slice(0, 7) ? "/payroll" : `/payroll?month=${month}`);
    });

  const matched = preview ? preview.rows.filter((r) => r.employeeId !== null && !r.duplicate) : [];
  const unmatched = preview ? preview.rows.filter((r) => r.employeeId === null) : [];
  const blocked = preview?.existing?.status === "LOCKED";

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl bg-surface p-5 shadow-card sm:p-6">
        <div>
          <h3 className="text-title-3 text-ink">Import an old salary sheet</h3>
          <p className="mt-0.5 text-body text-ink-2">
            Kept payroll in Excel? Upload a month&apos;s sheet to get payslips, the register and reports for it. The month is saved as final and employees can see their payslip.
          </p>
        </div>
        {!upload ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const file = fileRef.current?.files?.[0];
              if (!file) return setError("Choose an Excel file.");
              const form = new FormData();
              form.set("file", file);
              start(async () => {
                setError("");
                const res = await uploadSalarySheet(form);
                if (!res.ok) return setError(res.error);
                setUpload(res.data);
                const first = Math.max(0, res.data.sheets.findIndex((x) => x.rowCount > 1));
                chooseSheet(res.data, first);
              });
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="sheet-file">Excel file (.xlsx, up to 5 MB)</Label>
              <Input id="sheet-file" ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="w-full sm:w-80" />
            </div>
            <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Loader2 className="animate-spin" /> : <Upload />} Upload
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 text-body text-ink">
              <FileSpreadsheet aria-hidden className="size-4 text-ink-3" /> {upload.fileName}
            </span>
            <Button variant="ghost" size="sm" onClick={reset} disabled={pending}>
              <RotateCcw /> Use another file
            </Button>
          </div>
        )}
        {!preview && <FormError>{error}</FormError>}
      </section>

      {upload && s && (
        <section className="space-y-4 rounded-xl bg-surface p-5 shadow-card sm:p-6">
          <h3 className="text-title-3 text-ink">What is in each column</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            {upload.sheets.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="imp-sheet">Sheet</Label>
                <Select value={String(sheet)} onValueChange={(v) => chooseSheet(upload, Number(v))}>
                  <SelectTrigger id="imp-sheet" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {upload.sheets.map((x) => (
                      <SelectItem key={x.index} value={String(x.index)}>
                        {x.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="imp-header">Header row</Label>
              <Select value={String(headerRow)} onValueChange={(v) => chooseSheet(upload, sheet, Number(v))}>
                <SelectTrigger id="imp-header" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {s.top.map((row, i) => (
                    <SelectItem key={i} value={String(i + 1)}>
                      <span className="tabular-nums">Row {i + 1}</span>
                      <span className="ml-2 max-w-60 truncate text-ink-3">{row.filter((c) => c !== null).slice(0, 4).map(text).join(" · ") || "(empty)"}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="imp-month">Salary month</Label>
              <Input
                id="imp-month"
                type="month"
                value={month}
                max={istDate().slice(0, 7)}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setPreview(null);
                }}
                className="tabular-nums"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-line">
            <Table>
              <TableHeader>
                <TableRow className={T.headRow}>
                  <TableHead className={T.th}>Column in the sheet</TableHead>
                  <TableHead className={T.th}>First row</TableHead>
                  <TableHead className={T.th}>Use as</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {headers.map((h, i) => (
                  <TableRow key={i} className={T.row}>
                    <TableCell className={cn(T.td, "py-2 font-medium text-ink")}>{text(h) || <span className={T.empty}>Column {i + 1}</span>}</TableCell>
                    <TableCell className={cn(T.td, "max-w-40 truncate py-2 tabular-nums")}>{text(sample[i] ?? null) || <span className={T.empty}>—</span>}</TableCell>
                    <TableCell className={cn(T.td, "py-2")}>
                      <Select
                        value={toValue(columns[i] ?? { role: "ignore", componentId: null })}
                        onValueChange={(v) => {
                          setColumns((cs) => headers.map((_, j) => (j === i ? fromValue(v) : (cs[j] ?? { role: "ignore", componentId: null }))));
                          setPreview(null);
                        }}
                      >
                        <SelectTrigger aria-label={`Use column ${text(h) || i + 1} as`} className="w-full sm:w-60">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FIXED_ROLES.slice(0, 7).map((r) => (
                            <SelectItem key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </SelectItem>
                          ))}
                          {components.map((c) => (
                            <SelectItem key={c.id} value={`c:${c.id}`}>
                              {c.name} ({c.kind === "EARNING" ? "earning" : "deduction"})
                            </SelectItem>
                          ))}
                          <SelectItem value="newEarning">{ROLE_LABEL.newEarning}: a new salary part</SelectItem>
                          <SelectItem value="newDeduction">{ROLE_LABEL.newDeduction}: a new salary part</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-caption text-ink-3">Total columns (total deductions) can stay on Ignore: they are added up from the parts.</p>
            <Button variant="outline" onClick={() => check()} disabled={pending} aria-busy={pending || undefined}>
              {pending && !preview ? <Loader2 className="animate-spin" /> : <CircleCheck />} Check the rows
            </Button>
          </div>
          {!preview && error && <FormError>{error}</FormError>}
        </section>
      )}

      {preview && (
        <section className={T.tablePanel}>
          <div className={cn(T.toolbar, "justify-between")}>
            <div>
              <h3 className="text-title-3 text-ink">{monthLabel(preview.month)}: check before saving</h3>
              <p className="text-caption text-ink-3 tabular-nums">
                {matched.length} matched · {unmatched.length} not matched{preview.rows.some((r) => r.duplicate) ? ` · ${preview.rows.filter((r) => r.duplicate).length} repeated` : ""} · gross {rupees(preview.totals.gross)} · net{" "}
                {rupees(preview.totals.net)}
              </p>
            </div>
          </div>
          <div className="max-h-[480px] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow className={T.headRow}>
                  <TableHead className={cn(T.th, "text-right")}>Row</TableHead>
                  <TableHead className={T.th}>In the sheet</TableHead>
                  <TableHead className={T.th}>Employee</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Gross</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Deductions</TableHead>
                  <TableHead className={cn(T.th, "text-right")}>Net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.rows.map((r) => (
                  <TableRow key={r.rowNumber} className={T.row}>
                    <TableCell className={cn(T.td, T.num, "py-2")}>{r.rowNumber}</TableCell>
                    <TableCell className={cn(T.td, "py-2")}>
                      <span className="block text-ink">{r.name ?? "—"}</span>
                      <span className="block text-caption text-ink-3 tabular-nums">{r.code}</span>
                      {r.warnings.map((w) => (
                        <span key={w} className="mt-0.5 flex items-center gap-1 text-caption text-ink-2">
                          <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" /> {w}
                        </span>
                      ))}
                    </TableCell>
                    <TableCell className={cn(T.td, "py-2")}>
                      {r.duplicate ? (
                        <span className="text-danger">Same person as an earlier row: skipped</span>
                      ) : r.employee && r.matchedBy !== "pick" ? (
                        <span>
                          {r.employee.name} <span className="text-caption text-ink-3 tabular-nums">{r.employee.code}</span>
                        </span>
                      ) : (
                        <Select
                          value={r.employeeId ? String(r.employeeId) : "none"}
                          onValueChange={(v) => {
                            const next = { ...picks };
                            if (v === "none") delete next[String(r.rowNumber)];
                            else next[String(r.rowNumber)] = Number(v);
                            setPicks(next);
                            check(next);
                          }}
                        >
                          <SelectTrigger aria-label={`Employee for row ${r.rowNumber}`} className={cn("w-full sm:w-56", !r.employeeId && "border-danger")}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Not matched: skip</SelectItem>
                            {preview.people.map((p) => (
                              <SelectItem key={p.id} value={String(p.id)}>
                                {p.name} · {p.code}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </TableCell>
                    <TableCell className={cn(T.td, T.num, "py-2")}>{rupees(r.gross)}</TableCell>
                    <TableCell className={cn(T.td, T.num, "py-2")}>{rupees(r.deductions)}</TableCell>
                    <TableCell className={cn(T.td, T.num, "py-2 font-medium text-ink")}>{rupees(r.net)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="space-y-4 border-t border-line p-4 sm:p-5">
            {blocked && <Note>{monthLabel(preview.month)} is already locked. Unlock it and delete the draft on the Monthly run tab first if this sheet should replace it.</Note>}
            {preview.existing?.status === "DRAFT" && (
              <label className="flex items-start gap-3">
                <Checkbox checked={replace} onCheckedChange={(c) => setReplace(c === true)} className="mt-0.5" />
                <span className="text-body text-ink-2">
                  Replace the draft for {monthLabel(preview.month)} ({preview.existing.count} payslips). Its adjustments are lost.
                </span>
              </label>
            )}
            {preview.newParts.length > 0 && <p className="text-body text-ink-2">New salary parts will be added: {preview.newParts.join(", ")}.</p>}
            <label className="flex items-start gap-3">
              <Checkbox checked={setSalary} onCheckedChange={(c) => setSetSalary(c === true)} className="mt-0.5" />
              <span className="text-body text-ink-2">
                Use these amounts as each person&apos;s salary from {monthLabel(preview.month)}. Amounts in the sheet are after loss of pay, so review them under Salaries afterwards.
              </span>
            </label>
            <FormError>{error}</FormError>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setPreview(null)} disabled={pending}>
                Back to columns
              </Button>
              <Button onClick={save} disabled={pending || blocked || !matched.length || (preview.existing?.status === "DRAFT" && !replace)} aria-busy={pending || undefined}>
                {pending && <Loader2 className="animate-spin" />}
                Save {matched.length} payslip{matched.length === 1 ? "" : "s"}
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
