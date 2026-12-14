/**
 * Dates and times as the website shows them, always in India time (IST, UTC+5:30, no DST), worked
 * out by hand so it never depends on the phone's time zone setting: "06 Nov 2026", "09:42 AM".
 */
const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const ist = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS);
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-11-06" for an instant, in IST */
export function istYmd(d: Date = new Date()): string {
  const x = ist(d);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

/** Minutes since IST midnight */
export function istMinutesNow(d: Date = new Date()): number {
  const x = ist(d);
  return x.getUTCHours() * 60 + x.getUTCMinutes() + x.getUTCSeconds() / 60;
}

/** "09:42 AM" from minutes since midnight */
export function clock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${pad(h % 12 || 12)}:${pad(m % 60)} ${h < 12 ? "AM" : "PM"}`;
}

/** "09:42 AM" from an ISO instant */
export const timeOf = (iso: string | null | undefined) =>
  iso ? clock(istMinutesNow(new Date(iso))) : "";

/** "09:30" (24h, stored form) → "09:30 AM" */
export const hhmmLabel = (hhmm: string | null | undefined) =>
  hhmm ? clock(Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) : "";

/** "06 Nov 2026" */
export function dateLabel(ymd: string): string {
  return `${ymd.slice(8, 10)} ${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;
}

/** "Fri, 06 Nov" */
export function shortDate(ymd: string): string {
  return `${WEEKDAYS[weekday(ymd)]!.slice(0, 3)}, ${ymd.slice(8, 10)} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;
}

/** "Friday, 06 Nov 2026" */
export const longDate = (ymd: string) =>
  `${WEEKDAYS[weekday(ymd)]}, ${dateLabel(ymd)}`;

/** "November 2026" */
export const monthLabel = (month: string) =>
  `${MONTHS_LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

export const weekday = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).getUTCDay();

export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function addMonths(month: string, n: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

/** "6h 18m", "45m" */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${pad(m % 60)}m` : `${m}m`;
}

/** "14 – 16 Jan 2027", or one date */
export function dateRange(from: string, to: string): string {
  if (from === to) return dateLabel(from);
  if (from.slice(0, 7) === to.slice(0, 7))
    return `${from.slice(8, 10)} – ${dateLabel(to)}`;
  return `${dateLabel(from)} – ${dateLabel(to)}`;
}

/** "Good morning" by IST hour */
export function greeting(d: Date = new Date()): string {
  const h = Math.floor(istMinutesNow(d) / 60);
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** "1.2 km", "840 m" */
/** Approvals counts in plain words: only what the person can decide counts as theirs. */
export function approvalsLine(
  open: number,
  decidable: number | null | undefined,
): string {
  if (!open) return "Nothing waiting";
  if (decidable == null) return `${open} waiting for a decision`; // older server: no per-row rights
  const others = open - decidable;
  if (!decidable) return `${others} waiting for an admin`;
  return others > 0
    ? `${decidable} waiting for you · ${others} with an admin`
    : `${decidable} waiting for you`;
}

export const meters = (m: number) =>
  m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;

/** Straight-line distance in metres (haversine). */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
