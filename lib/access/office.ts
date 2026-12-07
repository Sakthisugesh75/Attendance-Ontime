/**
 * Office-only access (pure rules, no database). A role can be marked "office only": its people
 * get their role's access only while at one of their branch offices. Elsewhere they keep the
 * employee self-service parts (own attendance, requests, reports, profile) and lose the rest.
 */

/** How long a location check at the office counts before the app checks again. */
export const OFFICE_CHECK_MINUTES = 15;

export type OfficeFreeReason = "not-office-only" | "super-admin" | "check-off" | "no-office" | "remote-today" | "exception" | "office-network";

export type OfficeState =
  /** Full access, without needing a location */
  | { mode: "free"; reason: OfficeFreeReason; until?: string }
  /** Full access: a recent check put them at the office */
  | { mode: "office"; until: Date }
  /** Limited: no recent check, or the last check was outside the office */
  | { mode: "outside"; checked: boolean };

export interface OfficeInput {
  officeOnly: boolean;
  isSuperAdmin: boolean;
  /** Settings → Punching → location check switched on */
  checkEnabled: boolean;
  /** At least one of their offices has a location or an office network set */
  hasOfficeLocation: boolean;
  /** This request comes from one of their offices' networks (office Wi-Fi) */
  onOfficeNetwork: boolean;
  /** An approved WFH or on duty covers today */
  remoteToday: boolean;
  /** HR exception: anywhere up to and including this day (YYYY-MM-DD) */
  remoteAllowedUntil: string | null;
  today: string;
  officeOkUntil: Date | null;
  officeCheckedAt: Date | null;
  now: Date;
}

export function officeState(i: OfficeInput): OfficeState {
  if (!i.officeOnly) return { mode: "free", reason: "not-office-only" };
  // Never lock out the people who can undo a mistake here.
  if (i.isSuperAdmin) return { mode: "free", reason: "super-admin" };
  if (!i.checkEnabled) return { mode: "free", reason: "check-off" };
  if (!i.hasOfficeLocation) return { mode: "free", reason: "no-office" };
  if (i.remoteToday) return { mode: "free", reason: "remote-today" };
  if (i.remoteAllowedUntil && i.remoteAllowedUntil >= i.today) return { mode: "free", reason: "exception", until: i.remoteAllowedUntil };
  // On the office Wi-Fi: at the office, no location needed (desktops and laptops have no GPS).
  if (i.onOfficeNetwork) return { mode: "free", reason: "office-network" };
  if (i.officeOkUntil && i.officeOkUntil > i.now) return { mode: "office", until: i.officeOkUntil };
  return { mode: "outside", checked: !!i.officeCheckedAt && i.now.getTime() - i.officeCheckedAt.getTime() < OFFICE_CHECK_MINUTES * 60_000 };
}

/** Whether the app should keep checking the location in the background. */
export const needsLocation = (s: OfficeState) => s.mode === "office" || s.mode === "outside";
