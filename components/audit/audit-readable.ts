/**
 * Plain-language text for audit entries, for the Excel export (pure, unit-tested). The database
 * keeps the exact codes and JSON; these only change how they read: "PUNCH_OUT" → "Punch out",
 * {"officeIps":""} → {"officeIps":"…"} → "Office Wi-Fi addresses: (empty) → 2001:db8::/64".
 */
import { jsonEqual } from "@/components/audit/audit-utils";
import { formatDate, formatTime, istDate } from "@/lib/time";

const ACTIONS: Record<string, string> = {
  CREATE: "Created",
  UPDATE: "Changed",
  DELETE: "Deleted",
  LOGIN: "Signed in",
  LOGOUT: "Signed out",
  LOGIN_FAILED: "Sign-in failed",
  APPROVE: "Approved",
  REJECT: "Rejected",
  CANCEL: "Cancelled",
  EXPORT: "Exported",
  PUNCH_IN: "Punched in",
  PUNCH_OUT: "Punched out",
  IMPORT_UPLOAD: "Uploaded an import file",
  IMPORT_COMMIT: "Imported",
  PASSWORD_CHANGED: "Changed password",
  PASSWORD_RESET: "Reset password",
  OFFICE_ARRIVED: "Arrived at the office",
  OFFICE_LEFT: "Left the office",
  OFFICE_REFUSED: "Blocked a fake location",
  EXIT_COMPLETED: "Exit completed",
  IMPORT_UNDO: "Undid an import",
  APPROVE_STEP: "Approved (first step)",
  CANCEL_REQUEST: "Asked to cancel",
  BULK_MARK: "Marked attendance in bulk",
  REGULARIZE: "Fixed a punch",
  PASSWORD_RESET_BY_ADMIN: "Reset someone's password",
  PASSWORD_RESET_REQUESTED: "Asked for a password reset",
  SIGN_OUT_EVERYWHERE: "Signed out everywhere",
  ROLE_CHANGE: "Changed role",
  ROLE_CREATE: "Created a role",
  ROLE_UPDATE: "Changed a role",
  ROLE_DELETE: "Deleted a role",
  USER_DISABLE: "Turned sign-in off",
  USER_ENABLE: "Turned sign-in on",
  USER_ROLE: "Changed role",
  USER_UNLOCK: "Unlocked sign-in",
  LOCKED: "Sign-in locked",
  BACKUP_DOWNLOAD: "Downloaded a backup",
  APP_UPLOAD: "Uploaded the app",
  APP_REMOVE: "Removed the app",
  PHOTO: "Changed photo",
  LOGO: "Changed logo",
  PAY: "Paid",
  RETURN: "Returned",
  REMIND: "Sent a reminder",
  MOBILE_PHONE_RESET: "Reset someone's phone",
  MOBILE_DEVICE_REMOVE: "Removed someone's phone",
  MOBILE_DEVICE_DELETE: "Deleted a phone record",
  USER_CREATE: "Created a sign-in account",
  USER_UPDATE: "Edited a sign-in account",
  USER_DELETE: "Deleted a sign-in account",
  AUDIT_DELETE: "Deleted audit log entries",
  TWO_STEP_ON: "Turned on two-step sign-in",
  TWO_STEP_OFF: "Turned off two-step sign-in",
  TWO_STEP_RECOVERY_CODES: "Made new recovery codes",
  TWO_STEP_RESET_BY_ADMIN: "Turned off someone's two-step sign-in",
  PUNCH_REFUSED: "Punch refused",
  PAYROLL_CALCULATE: "Calculated payroll",
  PAYROLL_LOCK: "Locked payroll",
  PAYROLL_UNLOCK: "Unlocked payroll",
  PAYROLL_IMPORT: "Imported a salary sheet",
  PAYSLIP_ADJUST: "Adjusted a payslip",
  TASK_ASSIGN: "Gave a task",
  TASK_STAGE: "Moved a task",
  TASK_COMMENT: "Commented on a task",
  RESET: "Reset to defaults",
};

const ENTITIES: Record<string, string> = {
  User: "Sign-in account",
  AttendanceRecord: "Attendance",
  AttendanceRequest: "Request",
  ImportBatch: "Excel import",
  AuditLog: "Audit log",
  AccessRole: "Role",
  ReportTemplate: "Report form",
  MobileApp: "Mobile app",
  Setting: "Settings",
  MobileDevice: "Phone (mobile app)",
  PayComponent: "Salary part",
  SalaryStructure: "Salary",
  EmployeePayInfo: "Bank and PF details",
  PayrollRun: "Payroll",
  Payslip: "Payslip",
  PayrollRules: "Government payroll rules",
  Task: "Task",
  TaskStage: "Task stage",
  TaskType: "Task type",
  TaskPriority: "Task priority",
  TaskField: "Task field",
  TaskRecurrence: "Recurring task",
};

const FIELDS: Record<string, string> = {
  officeIps: "Office Wi-Fi addresses",
  ignoredIps: "Ignored networks",
  radiusMeters: "Radius (m)",
  lat: "Latitude",
  lng: "Longitude",
  at: "Time",
  ip: "IP address",
  via: "How",
  signedOutOtherDevices: "Signed out other devices",
  isActive: "Can sign in",
  isMain: "Main branch",
  // Government payroll rules (Payroll → Setup)
  pf: "Provident fund (PF)",
  esi: "ESI",
  pt: "Professional tax",
  lwf: "Labour Welfare Fund",
  tds: "Income tax (TDS)",
  defaultState: "Default state",
  wageCeiling: "PF wage ceiling",
  epsRate: "Pension (EPS) rate",
  edliRate: "EDLI rate",
  pfCode: "PF establishment code",
  esiCode: "ESI employer code",
  pan: "PAN",
  tan: "TAN",
  ptNumber: "Professional tax number",
  limit80C: "80C limit",
  NEW: "New regime",
  OLD: "Old regime",
};

/** "camelCase" / "SNAKE_CASE" → "Sentence case". */
export function humanize(code: string): string {
  const words = code
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : code;
}

export const actionLabel = (action: string) => ACTIONS[action] ?? humanize(action);
export const entityLabel = (entity: string) => ENTITIES[entity] ?? humanize(entity);
export const fieldLabel = (key: string) => FIELDS[key] ?? humanize(key);

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** One value as plain text: dates in IST, Yes/No, lists joined, nothing as "(empty)". */
export function valueText(v: unknown): string {
  if (v === undefined || v === null || v === "") return "(empty)";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") {
    if (ISO_INSTANT.test(v)) {
      const d = new Date(v);
      if (!Number.isNaN(d.getTime())) return `${formatDate(istDate(d))}, ${formatTime(d)}`;
    }
    if (YMD.test(v)) return formatDate(v);
    // Status codes (APPROVED, MISSING_PUNCH_OUT) as words.
    if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/.test(v) && v.length > 2) return humanize(v);
    // Lists stored one per line (office addresses) read better on one line.
    return v.includes("\n") ? v.split(/\r?\n/).filter(Boolean).join(", ") : v;
  }
  if (Array.isArray(v)) return v.length ? v.map(valueText).join(", ") : "(none)";
  if (typeof v === "object") {
    const parts = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${fieldLabel(k)} ${valueText(x)}`);
    return parts.length ? parts.join(", ") : "(empty)";
  }
  return String(v);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * What an entry changed, one line per field:
 * - changed: "Field: before → after"
 * - only after (created, punched, …): "Field: value"
 * - only before (deleted): "Field: value (removed)"
 * Unchanged fields are left out.
 */
export function changesText(before: unknown, after: unknown): string {
  const b = before ?? undefined;
  const a = after ?? undefined;
  if (b === undefined && a === undefined) return "";
  if (!(b === undefined || isObj(b)) || !(a === undefined || isObj(a))) {
    if (b === undefined) return valueText(a);
    if (a === undefined) return `${valueText(b)} (removed)`;
    return `${valueText(b)} → ${valueText(a)}`;
  }
  const bo = b ?? {};
  const ao = a ?? {};
  const lines: string[] = [];
  for (const key of [...new Set([...Object.keys(bo), ...Object.keys(ao)])]) {
    const hasB = key in bo;
    const hasA = key in ao;
    if (hasB && hasA && jsonEqual(bo[key], ao[key])) continue;
    const label = fieldLabel(key);
    if (b === undefined || !hasB) {
      // A new record: leave out the fields it was created without.
      if (ao[key] === null || ao[key] === "" || ao[key] === undefined) continue;
      lines.push(`${label}: ${valueText(ao[key])}`);
    }
    else if (a === undefined || !hasA) lines.push(`${label}: ${valueText(bo[key])} (removed)`);
    else lines.push(`${label}: ${valueText(bo[key])} → ${valueText(ao[key])}`);
  }
  return lines.join("\n");
}
