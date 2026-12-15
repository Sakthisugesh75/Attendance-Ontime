/** Shapes returned by /api/mobile/v1 (mirrors the website's lib types). */

export type AttendanceStatus =
  | "PRESENT"
  | "LATE"
  | "HALF_DAY"
  | "ABSENT"
  | "LEAVE"
  | "WFH"
  | "ON_DUTY"
  | "PERMISSION"
  | "HOLIDAY"
  | "WEEKLY_OFF"
  | "MISSING_PUNCH_OUT"
  | "NOT_JOINED"
  | "EXITED";

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export type OfficeState =
  | { mode: "free"; reason: string; until?: string }
  | { mode: "office"; until: string }
  | { mode: "outside"; checked: boolean };

export interface Module {
  key: "today" | "attendance" | "requests" | "reports" | null;
  href: string;
  label: string;
  section: string;
  native: boolean;
}

export interface Me {
  user: {
    id: number;
    name: string;
    email: string | null;
    phone: string | null;
    username: string | null;
    role: string;
    employeeId: number | null;
    code: string | null;
    designation: string | null;
    department: string | null;
    branch: string | null;
    photoUrl: string | null;
  };
  mustChangePassword: boolean;
  permissions: string[];
  scope: "ALL" | "TEAM" | "SELF";
  writesReports: boolean;
  canApprove: boolean;
  /** Can review the team's daily reports. Missing on older servers. */
  canReviewReports?: boolean;
  /** False: the website is turned off in phone browsers for this role (use those pages on a computer). Missing on older servers = true. */
  phoneWeb?: boolean;
  /** Two-step sign-in (admins). Missing on older servers. */
  twoStep?: { eligible: boolean; on: boolean };
  office: OfficeState;
  modules: Module[];
  company: { name: string; logoUrl: string | null };
  punch: { locationCheck: boolean; selfieRequired: boolean };
  serverTime: string;
}

export interface TodayInfo {
  date: string;
  status: AttendanceStatus | null;
  holiday: string | null;
  weeklyOff: boolean;
  punchInAt: string | null;
  punchOutAt: string | null;
  workedMinutes: number;
  lateMinutes: number;
  /** Minutes since IST midnight */
  shiftStart: number | null;
  shiftEnd: number | null;
  expectedOut: number | null;
  graceMinutes: number;
}

export type Nudge =
  | { kind: "not-in"; date: string; minutesIn: number }
  | { kind: "late"; date: string; minutes: number; at: string }
  | { kind: "still-in"; date: string; minutesOver: number }
  | { kind: "missed-out"; date: string }
  | { kind: "report"; date: string; punchedOut: boolean }
  | { kind: "missed-report"; date: string; count: number };

export interface Today {
  today: TodayInfo;
  stats: {
    avgInMinutes: number | null;
    avgWorkedMinutes: number | null;
    lateCount: number;
    presentDays: number;
    workingDaysSoFar: number;
  };
  punch: {
    locationCheck: boolean;
    selfieRequired: boolean;
    onOfficeNetwork: boolean;
    remoteToday: "WFH" | "ON_DUTY" | null;
    offices: {
      id: number;
      name: string;
      lat: number;
      lng: number;
      radiusMeters: number;
    }[];
  };
  report:
    | { date: string; sent: false }
    | {
        date: string;
        sent: true;
        submittedAt: string;
        taskCount: number;
        hours: number;
        blocked: boolean;
        reviewed: boolean;
      }
    | null;
  nudges: Nudge[];
  notices: {
    id: number;
    title: string;
    body: string;
    link: string | null;
    when: string;
  }[];
  serverTime: string;
}

export interface CalendarDay {
  date: string;
  status: AttendanceStatus | null;
  holiday: string | null;
  weeklyOff: boolean;
  inTime: string | null;
  outTime: string | null;
  workedMinutes: number;
  lateMinutes: number;
  isToday: boolean;
  isFuture: boolean;
}

/** Month counters worked out by the server (the same as on the website). */
export interface MonthTotals {
  present: number;
  late: number;
  absent: number;
  /** Half-day leave counts ½ */
  leave: number;
  worked: number;
  overtime: number;
}

export type RequestType =
  "LEAVE" | "WFH" | "PERMISSION" | "ON_DUTY" | "REGULARIZATION";
export type RequestStatus =
  "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "CANCEL_REQUESTED";

export interface BalanceRow {
  leaveTypeId: number;
  code: string;
  name: string;
  isPaid: boolean;
  allotted: number;
  carriedForward: number;
  used: number;
  pending: number;
  available: number;
  carryLimit: number | null;
}

export interface RequestRow {
  id: number;
  type: RequestType;
  status: RequestStatus;
  leaveType: { id: number; code: string; name: string } | null;
  fromDate: string;
  toDate: string;
  halfDay: "FIRST" | "SECOND" | null;
  startTime: string | null;
  endTime: string | null;
  days: number | null;
  reason: string;
  hasAttachment: boolean;
  decisionComment: string | null;
  decidedAt: string | null;
  approverName: string | null;
  enteredByName: string | null;
  firstApproverName: string | null;
  firstComment: string | null;
  nextStep: "ANY" | "LEAD" | "ADMIN" | null;
  createdAt: string;
  employee: {
    id: number;
    code: string;
    name: string;
    userId: number | null;
    photo: string | null;
  };
  /** Approvals inbox only: this person can decide it now (missing on older servers) */
  canDecide?: boolean;
  /** Approvals inbox only: who it is waiting for ("Waiting for an admin") */
  waiting?: string | null;
}

export interface RequestFormOptions {
  today: string;
  joiningDate: string;
  exitDate: string | null;
  offDates: Record<string, string>;
  balances: Record<string, BalanceRow[]>;
  caps: {
    wfhPerMonth: number;
    permissionPerMonth: number;
    permissionMaxMinutes: number;
  };
  wfhDaysByMonth: Record<string, number>;
  permissionsByMonth: Record<string, number>;
  punches: Record<string, { in: string | null; out: string | null }>;
}

export interface MyRequests {
  year: number;
  options: RequestFormOptions | null;
  balances: BalanceRow[];
  rows: RequestRow[];
}

export interface RequestDetail {
  request: RequestRow;
  employee: {
    department: string | null;
    designation: string | null;
    joiningDate: string;
  };
  balance: {
    name: string;
    isPaid: boolean;
    available: number;
    after: number;
    year: number;
  } | null;
  days: {
    date: string;
    status: string | null;
    holiday: string | null;
    weeklyOff: boolean;
    in: string | null;
    out: string | null;
  }[];
  overlaps: { id: number; label: string; status: RequestStatus }[];
  cancellationReason: string | null;
  wfhOverCap: boolean;
  permissionsThisMonth: number | null;
  caps: {
    wfhPerMonth: number;
    permissionPerMonth: number;
    permissionMaxMinutes: number;
  };
}

export interface Approvals {
  rows: RequestRow[];
  openCount: number;
  /** Open items this person can decide (null on history tabs; missing on older servers) */
  decidableCount?: number | null;
  level: "ADMIN" | "LEAD";
  currentUserId: number;
  selfEmployeeId: number | null;
}

export type FieldType =
  "text" | "textarea" | "number" | "select" | "yesno" | "date";
export interface FormField {
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  options: string[];
  hint: string;
}
export interface ReportForm {
  id: number | null;
  name: string;
  sections: {
    tasks: boolean;
    summary: { on: boolean; label: string };
    tomorrowPlan: { on: boolean; label: string };
    blockers: { on: boolean; label: string };
  };
  fields: FormField[];
}
export type TaskStatus = "DONE" | "IN_PROGRESS" | "BLOCKED";
export interface Task {
  title: string;
  hours: number | null;
  status: TaskStatus;
}
export type AnswerValue = string | number | boolean | null;
export interface ReportRow {
  id: number;
  date: string;
  tasks: Task[];
  summary: string;
  tomorrowPlan: string;
  blockers: string;
  answers: { id: string; label: string; type: FieldType; value: AnswerValue }[];
  hours: number;
  blocked: boolean;
  submittedAt: string;
  submittedDate: string;
  edited: boolean;
  reviewed: { by: string; at: string; comment: string | null } | null;
}
export interface MyReports {
  today: string;
  form: ReportForm;
  dates: string[];
  reports: ReportRow[];
  hints: Record<
    string,
    {
      status: AttendanceStatus | null;
      label: string | null;
      workedMinutes: number;
      inProgress: boolean;
    } | null
  >;
}

export interface TeamReportRow extends ReportRow {
  employee: {
    id: number;
    code: string;
    name: string;
    department: string | null;
    photo: string | null;
  };
  workedMinutes: number | null;
}
export interface TeamDay {
  date: string;
  rows: TeamReportRow[];
  missing: {
    id: number;
    code: string;
    name: string;
    department: string | null;
    photo: string | null;
    hasLogin: boolean;
    note: string | null;
  }[];
  stats: {
    submitted: number;
    missing: number;
    blocked: number;
    awaitingReview: number;
    notExpected: number;
    notRequired: number;
  };
}
export interface TeamReports {
  today: string;
  day: TeamDay;
  /** Reports still waiting for review on other days */
  otherPending: { count: number; earliest: string } | null;
  currentEmployeeId: number | null;
  isSuperAdmin: boolean;
}
export interface NotificationRow {
  id: number;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export type ApiErrorCode =
  | "unauthorized"
  | "must_change_password"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "rate_limited"
  | "other_device"
  | "locked"
  | "server"
  | "network"
  | "update_required"
  | "two_step"
  | "bad_code";
