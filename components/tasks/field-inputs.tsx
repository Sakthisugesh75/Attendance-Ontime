"use client";

import { CircleAlert } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fieldValueText, type FieldValue, type TaskFieldDef } from "@/lib/validations/tasks";

export type DraftValues = Record<string, FieldValue | "">;

export function FieldError({ message, id }: { message?: string; id?: string }) {
  return message ? (
    <p id={id} className="flex items-center gap-1.5 text-caption text-danger">
      <CircleAlert aria-hidden className="size-3.5 shrink-0" />
      {message}
    </p>
  ) : null;
}

const NONE = "__none";

/** The custom fields of a task type, one input per kind. Errors are keyed "values.<fieldId>". */
export function FieldInputs({
  fields,
  values,
  onChange,
  errors,
  idPrefix,
}: {
  fields: TaskFieldDef[];
  values: DraftValues;
  onChange: (next: DraftValues) => void;
  errors: Partial<Record<string, string>>;
  idPrefix: string;
}) {
  if (!fields.length) return null;
  const set = (id: number, v: FieldValue | "") => onChange({ ...values, [id]: v });
  return (
    <div className="space-y-4">
      {fields.map((f) => {
        const id = `${idPrefix}-f${f.id}`;
        const error = errors[`values.${f.id}`];
        const v = values[f.id] ?? "";
        const label = (
          <Label htmlFor={id}>
            {f.label}
            {f.required ? (
              <>
                <span aria-hidden className="text-danger">
                  {" "}
                  *
                </span>
                <span className="sr-only"> (required)</span>
              </>
            ) : (
              <span className="font-normal text-ink-3"> (optional)</span>
            )}
          </Label>
        );
        if (f.kind === "CHECKBOX")
          return (
            <div key={f.id} className="space-y-1.5">
              <label htmlFor={id} className="flex min-h-11 items-center gap-3 md:min-h-9">
                <Checkbox id={id} checked={v === true} onCheckedChange={(c) => set(f.id, c === true)} aria-invalid={!!error} />
                <span className="text-body text-ink">
                  {f.label}
                  {f.required && <span className="sr-only"> (required)</span>}
                </span>
              </label>
              <FieldError message={error} />
            </div>
          );
        return (
          <div key={f.id} className="space-y-1.5">
            {label}
            {f.kind === "SELECT" ? (
              <Select value={typeof v === "string" && v ? v : NONE} onValueChange={(x) => set(f.id, x === NONE ? "" : x)}>
                <SelectTrigger id={id} className="w-full" aria-invalid={!!error}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{f.required ? "Pick one" : "None"}</SelectItem>
                  {/* An old answer that is no longer a choice still shows */}
                  {typeof v === "string" && v && !f.options.includes(v) && <SelectItem value={v}>{v}</SelectItem>}
                  {f.options.map((o) => (
                    <SelectItem key={o} value={o}>
                      {o}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id={id}
                type={f.kind === "NUMBER" ? "number" : f.kind === "DATE" ? "date" : "text"}
                inputMode={f.kind === "NUMBER" ? "decimal" : undefined}
                maxLength={f.kind === "TEXT" ? 500 : undefined}
                value={typeof v === "boolean" ? "" : String(v)}
                onChange={(e) => set(f.id, e.target.value)}
                className={f.kind === "TEXT" ? undefined : "tabular-nums sm:w-56"}
                aria-invalid={!!error}
              />
            )}
            <FieldError message={error} />
          </div>
        );
      })}
    </div>
  );
}

/** Stored answers → form state (numbers as text for the input). */
export const toDraft = (values: Record<string, FieldValue>): DraftValues =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "number" ? String(v) : v]));

/** "Client: Acme · Hours: 3" for list rows. */
export function fieldSummary(fields: TaskFieldDef[], values: Record<string, FieldValue>, max = 3): string {
  const parts: string[] = [];
  for (const f of fields) {
    const text = fieldValueText(f.kind, values[f.id]);
    if (!text) continue;
    parts.push(f.kind === "CHECKBOX" ? f.label : `${f.label}: ${text}`);
    if (parts.length >= max) break;
  }
  return parts.join(" · ");
}
