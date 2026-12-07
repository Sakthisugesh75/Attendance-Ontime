import { CircleAlert, CircleCheck, FileSpreadsheet, Hourglass } from "lucide-react";
import { cn } from "@/lib/utils";

const PENDING = "bg-st-pending-tint text-st-pending-fg outline outline-1 -outline-offset-1 outline-dashed outline-st-pending";

/** Draft = waiting (dashed, hourglass) · Locked = final (Present palette, check) · Imported adds a sheet icon. */
export function RunStatusChip({ status, source, className }: { status: "DRAFT" | "LOCKED"; source?: "CALCULATED" | "IMPORTED"; className?: string }) {
  const locked = status === "LOCKED";
  const Icon = source === "IMPORTED" ? FileSpreadsheet : locked ? CircleCheck : Hourglass;
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1 rounded-full pr-2 pl-1.5 text-xs font-semibold whitespace-nowrap", locked ? "bg-st-present-tint text-st-present-fg" : PENDING, className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {locked ? (source === "IMPORTED" ? "Imported · final" : "Locked · final") : source === "IMPORTED" ? "Imported · draft" : "Draft"}
    </span>
  );
}

/** Inline error under a form (DESIGN.md §4: danger-subtle banner with the reason in plain words). */
export function FormError({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex gap-2 rounded-md bg-danger-subtle px-3 py-2.5 text-body text-danger">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** A quiet note box for warnings that are not errors (sunken fill, warning icon). */
export function Note({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex gap-2.5 rounded-lg bg-sunken px-4 py-3 text-body text-ink-2", className)}>
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
