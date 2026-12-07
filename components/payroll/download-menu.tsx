"use client";

import { Banknote, ChevronDown, Download, FileSpreadsheet, FileText, Landmark, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { PayslipView } from "@/lib/payroll/types";
import { monthLabel } from "@/lib/time";

type Format = "Excel" | "PDF" | "Text";

interface FileItem {
  kind: string;
  title: string;
  hint: string;
  format: Format;
  icon: LucideIcon;
  /** Line codes the file is about: the item shows only when a payslip has one of them */
  codes?: string[];
}

const RECORDS: FileItem[] = [
  { kind: "register", title: "Payroll register", hint: "Everyone's pay, part by part, with totals", format: "Excel", icon: FileSpreadsheet },
  { kind: "bank", title: "Bank transfer list", hint: "Net pay with account number and IFSC", format: "Excel", icon: Banknote },
  { kind: "payslips", title: "All payslips", hint: "One page per person, ready to print", format: "PDF", icon: FileText },
];

const GOVERNMENT: FileItem[] = [
  { kind: "statutory", title: "Challan summary", hint: "What to pay each body, with every register", format: "Excel", icon: Landmark, codes: ["PF", "VPF", "EPS", "EPF_ER", "ESI", "ESI_ER", "PT", "LWF", "LWF_ER", "TDS"] },
  { kind: "ecr", title: "PF ECR", hint: "Upload file for the EPFO portal", format: "Text", icon: FileText, codes: ["PF", "VPF", "EPS", "EPF_ER"] },
  { kind: "esi", title: "ESI contribution", hint: "Upload sheet for the ESIC portal", format: "Excel", icon: FileSpreadsheet, codes: ["ESI", "ESI_ER"] },
  { kind: "pt", title: "Professional tax register", hint: "By state, with state totals", format: "Excel", icon: FileSpreadsheet, codes: ["PT"] },
  { kind: "lwf", title: "Labour welfare fund register", hint: "Employee and company shares", format: "Excel", icon: FileSpreadsheet, codes: ["LWF", "LWF_ER"] },
  { kind: "tds", title: "Income tax (TDS) register", hint: "PAN, regime and tax for each person", format: "Excel", icon: FileSpreadsheet, codes: ["TDS"] },
];

function Item({ month, f }: { month: string; f: FileItem }) {
  const Icon = f.icon;
  return (
    <DropdownMenuItem asChild className="gap-3 rounded-lg px-2 py-2 focus:bg-sunken">
      <a href={`/api/payroll/${month}/${f.kind}`} download>
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-glass text-ink-2 ring-1 ring-line">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium text-ink">{f.title}</span>
          <span className="block truncate text-caption text-ink-3">{f.hint}</span>
        </span>
        <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-ink-2">{f.format}</span>
      </a>
    </DropdownMenuItem>
  );
}

/**
 * Monthly run → Download: the month's files in two groups, each with what it's for and its format.
 * Government files show only when the month has something under them (no empty LWF register).
 */
export function DownloadMenu({ month, slips }: { month: string; slips: PayslipView[] }) {
  const codes = new Set(slips.flatMap((p) => p.lines.filter((l) => l.amount > 0).map((l) => l.code.toUpperCase())));
  const gov = GOVERNMENT.filter((f) => !f.codes || f.codes.some((c) => codes.has(c)));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          <Download /> Download <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[min(80vh,560px)] w-[min(92vw,380px)] overflow-y-auto rounded-xl p-1.5">
        <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-caption font-medium text-ink-3">Files for {monthLabel(month)}</DropdownMenuLabel>
        <DropdownMenuGroup>
          {RECORDS.map((f) => (
            <Item key={f.kind} month={month} f={f} />
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="my-1.5" />
        <DropdownMenuLabel className="px-2 pt-1 pb-1 text-caption font-medium text-ink-3">Government files</DropdownMenuLabel>
        {gov.length ? (
          <DropdownMenuGroup>
            {gov.map((f) => (
              <Item key={f.kind} month={month} f={f} />
            ))}
          </DropdownMenuGroup>
        ) : (
          <p className="px-2 pb-2 text-caption text-ink-3">Nothing to pay to the government this month.</p>
        )}
        {gov.length > 0 && gov.length < GOVERNMENT.length && <p className="px-2 pt-1 pb-1.5 text-caption text-ink-3">Files with nothing this month are left out.</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
