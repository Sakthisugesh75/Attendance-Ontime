/**
 * Leave days that reach the muster roll without a leave request (Excel imports, HR changing a day to
 * Leave) carry no leave type. Their remark decides which balance they come out of:
 * "CL" / "casual" → Casual, "SL" / "sick" / "medical" → Sick, "EL" / "earned" / "PL" / "privilege" → Earned,
 * "LOP" / "loss of pay" / "unpaid" → Loss of Pay. Anything else comes out of Casual Leave.
 */

export type RemarkLeaveCode = "CL" | "SL" | "EL" | "LOP";

const RULES: { code: RemarkLeaveCode; pattern: RegExp; name: RegExp }[] = [
  // Loss of pay first: "unpaid sick leave" is unpaid.
  { code: "LOP", pattern: /\b(lop|loss of pay|unpaid|without pay)\b/, name: /loss of pay|unpaid/ },
  { code: "SL", pattern: /\b(sl|sick|medical|fever|ill|hospital)\b/, name: /sick|medical/ },
  { code: "EL", pattern: /\b(el|earned|pl|privilege)\b/, name: /earned|privilege/ },
  { code: "CL", pattern: /\b(cl|casual)\b/, name: /casual/ },
];

/** The leave code a remark names, or null when it names none. */
export function leaveCodeFromRemark(remark: string | null | undefined): RemarkLeaveCode | null {
  const t = (remark ?? "").toLowerCase();
  if (!t.trim()) return null;
  return RULES.find((r) => r.pattern.test(t))?.code ?? null;
}

export type LeaveTypeRef = { id: number; code: string; name: string; isPaid: boolean };

/**
 * The leave type a remark-only leave day comes out of: the type the remark names (by code, then by
 * name), otherwise Casual Leave, otherwise the first paid type. Null only with no leave types at all.
 */
export function leaveTypeForRemark(remark: string | null | undefined, types: LeaveTypeRef[]): number | null {
  const find = (code: RemarkLeaveCode) => {
    const rule = RULES.find((r) => r.code === code)!;
    return types.find((t) => t.code.trim().toUpperCase() === code) ?? types.find((t) => rule.name.test(t.name.toLowerCase()));
  };
  const named = leaveCodeFromRemark(remark);
  return (named && find(named))?.id ?? find("CL")?.id ?? types.find((t) => t.isPaid)?.id ?? types[0]?.id ?? null;
}
