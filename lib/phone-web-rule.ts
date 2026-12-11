/**
 * Who must use the Android app instead of the website in a phone browser (Settings → Mobile app →
 * Phone browser). Pure, so the settings screen shows the same answer the server enforces.
 *
 * The most specific setting wins: the person's own, else their department's, else their role's
 * switch. Each of the first two is "follow" (null), "app only" (false) or "allowed" (true).
 */
export type PhoneWebChoice = "follow" | "app" | "allow";

export const choiceOf = (v: boolean | null | undefined): PhoneWebChoice => (v === true ? "allow" : v === false ? "app" : "follow");
export const valueOf = (c: PhoneWebChoice): boolean | null => (c === "allow" ? true : c === "app" ? false : null);

export interface PhoneWebInputs {
  /** The role's switch; null when the person has no role (then allowed) */
  role: boolean | null | undefined;
  department: boolean | null | undefined;
  person: boolean | null | undefined;
}

/** Where the answer comes from, for the screen ("App only, from Operations"). */
export function phoneWebSource(x: PhoneWebInputs): "person" | "department" | "role" {
  return x.person != null ? "person" : x.department != null ? "department" : "role";
}

/** May this person use the website in an Android phone's browser? */
export function websiteOnPhoneAllowed(x: PhoneWebInputs): boolean {
  return x.person ?? x.department ?? x.role ?? true;
}
