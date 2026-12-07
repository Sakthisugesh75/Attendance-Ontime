import type { LucideIcon } from "lucide-react-native";
import { Ban, Briefcase, CircleCheck, CircleDotDashed, CircleX, ClockAlert, Hourglass, House, Moon, PartyPopper, Timer, TreePalm, TriangleAlert, UserX } from "lucide-react-native";
import type { StatusTone } from "./theme";
import type { AttendanceStatus, RequestStatus, RequestType } from "./types";

/** Same labels, codes, icons and palettes as the website (lib/status.ts). Never colour alone. */
export const STATUS_META: Record<AttendanceStatus, { label: string; short: string; icon: LucideIcon; tone: StatusTone | null }> = {
  PRESENT: { label: "Present", short: "P", icon: CircleCheck, tone: "present" },
  LATE: { label: "Late", short: "L", icon: ClockAlert, tone: "late" },
  HALF_DAY: { label: "Half day", short: "H", icon: CircleDotDashed, tone: "halfday" },
  ABSENT: { label: "Absent", short: "A", icon: CircleX, tone: "absent" },
  LEAVE: { label: "Leave", short: "LV", icon: TreePalm, tone: "leave" },
  WFH: { label: "WFH", short: "WFH", icon: House, tone: "present" },
  ON_DUTY: { label: "On duty", short: "OD", icon: Briefcase, tone: "present" },
  PERMISSION: { label: "Permission", short: "PR", icon: Timer, tone: "leave" },
  HOLIDAY: { label: "Holiday", short: "HO", icon: PartyPopper, tone: "holiday" },
  WEEKLY_OFF: { label: "Weekly off", short: "WO", icon: Moon, tone: "weeklyoff" },
  MISSING_PUNCH_OUT: { label: "Missing punch-out", short: "M", icon: TriangleAlert, tone: "absent" },
  NOT_JOINED: { label: "Not joined", short: "", icon: UserX, tone: null },
  EXITED: { label: "Exited", short: "", icon: UserX, tone: null },
};

export const REQUEST_TYPE_META: Record<RequestType, { label: string; tone: StatusTone; art: "palm" | "house" | "hourglass" | "briefcase" | "clipboard" }> = {
  LEAVE: { label: "Leave", tone: "leave", art: "palm" },
  WFH: { label: "Work from home", tone: "present", art: "house" },
  PERMISSION: { label: "Permission", tone: "leave", art: "hourglass" },
  ON_DUTY: { label: "On duty", tone: "present", art: "briefcase" },
  REGULARIZATION: { label: "Punch fix", tone: "holiday", art: "clipboard" },
};

/** Pending is the only dashed outline, so it reads in greyscale. */
export const REQUEST_STATUS_META: Record<RequestStatus, { label: string; icon: LucideIcon; tone: StatusTone | null; dashed?: boolean }> = {
  PENDING: { label: "Pending", icon: Hourglass, tone: "pending", dashed: true },
  APPROVED: { label: "Approved", icon: CircleCheck, tone: "present" },
  REJECTED: { label: "Rejected", icon: CircleX, tone: "absent" },
  CANCELLED: { label: "Cancelled", icon: Ban, tone: null },
  CANCEL_REQUESTED: { label: "Cancellation requested", icon: Hourglass, tone: "pending", dashed: true },
};
